import { prepareDefense, exposure } from './ai-readiness.mjs';
import { researchOrders } from './ai-research.mjs';
import { investment, pendingInvestment } from './ai-investment.mjs';
import { improvement, TICK_MS, travelTicks } from './rules.mjs';
import { dispatchQuote, SATELLITE_COST } from './territory.mjs';
import { buildingSpec } from './buildings.mjs';
import { affordableSend, cityFire, marchCost, nextStrategyTick, observe } from './ai-field.mjs';
import { breach, campaigns, defense, fieldOrders, regroup, repairEconomy } from './ai-campaigns.mjs';
import { fortify, satelliteSites } from './ai-development.mjs';
import { missileOrders, evadeSalvo, waitForBarrage } from './ai-artillery.mjs';
import { strategicOrders } from './ai-advanced-works.mjs';
import { marchCoordination } from './ai-fronts.mjs';
import { factionMarchValue } from './ai-factions.mjs';
import { forecastAssault } from './ai-forecast.mjs';
import { expansion, pursuit, settlementCost, territoryOrders } from './ai-objectives.mjs';
import { preference } from './ai-random.mjs';
import { commandStyle, stylePreference } from './ai-personality.mjs';

export const AI_LEVELS = Object.freeze({
  low: { label: '低', interval: 52, first: 95, campaignTick: 420, forecasts: 0, coordination: 1, variation: 0.20 },
  medium: { label: '中', interval: 30, first: 55, campaignTick: 180, forecasts: 0, coordination: 2, variation: 0.15 },
  high: { label: '高', interval: 5, first: 0, campaignTick: 0, forecasts: 2, coordination: Infinity, variation: 0.10 },
});

// On a developed battlefield each seat is managing several columns. Allow
// routine orders between fronts to keep up with recruitment and arrivals.
const developedLevels = {
  low: { ...AI_LEVELS.low, interval: 26 },
  medium: { ...AI_LEVELS.medium, interval: 15 },
};
function currentLevel(s, difficulty) {
  const level = AI_LEVELS[difficulty] ?? AI_LEVELS.medium;
  if (level.forecasts) return level;
  const largeArmies = s.players.some(p => p.recruited - p.casualties >= 100);
  return largeArmies ? developedLevels[difficulty] ?? developedLevels.medium : level;
}

const strategies = [pursuit, prepareDefense, evadeSalvo, defense, missileOrders, strategicOrders, researchOrders,
  investment, repairEconomy, territoryOrders, expansion, breach, satelliteSites, campaigns, fortify, fieldOrders, regroup];

export function aiTurn(s, player, difficulty) {
  const level = currentLevel(s,difficulty);
  if (s.winner !== null || !s.players[player] || s.players[player].eliminatedAt != null) return null;
  if (s.tick === 0 || nextStrategyTick(s.tick,player,level) === s.tick) return 'strategy';
  // Weapons can reload or need an escort in between strategic decisions.
  const escort = s.missiles.some(m => {
    if (m.player!==player || m.cancelled) return false;
    if (m.kind==='strategic') {
      // The best ground objective can be beside the aim point. Give its
      // columns opportunities to move during flight and at the actual breach.
      const until = m.impact-s.tick;
      return s.tick===m.start+1 || until===0 || until%Math.min(10,level.interval)===0;
    }
    return !m.defensive && m.impact>s.tick && (m.start===s.tick || s.nodes.some(n =>
      n.owner===player && n.troops[player] && travelTicks(s,n,s.nodes[m.to])===m.impact-s.tick));
  });
  if (escort) return 'escort';
  const due = s.nodes.some(n => n.owner === player && n.missileTarget != null && n.nextShotTick <= s.tick+1 &&
    s.players[player].gold >= buildingSpec(n,s).missile?.cost);
  return due ? 'artillery' : null;
}

export function aiCommand(s, player = 1, difficulty = 'medium') {
  const turn = aiTurn(s, player, difficulty);
  if (!turn) return null;
  const level = currentLevel(s,difficulty);
  if (turn !== 'strategy') {
    let best = null;
    missileOrders(observe(s,player,level),(score,order) => {
      if (!best || score > best.score) best = {score,order};
    },undefined,{escort: turn === 'escort'});
    return best?.order ?? null;
  }
  const ctx = observe(s, player, level);
  const personality = commandStyle(s.seed,player);
  const choices = new Map();
  const plan = pendingInvestment(ctx);
  const proposals = [];
  let savings;
  for (const strategy of strategies) strategy(ctx,
    (score, order, support, rival, objective) => proposals.push({score, order, support, strategy, rival, objective}),
    (score, cost, project) => { if (!savings || score > savings.score) savings = {score, cost, project}; });
  const settlementCosts = new Map();
  function consider({score, order, support, strategy, rival, objective}) {
    if ((order.type === 'replace' || order.type === 'abandon') &&
        s.missiles.some(m => m.from === order.node && m.player === player && !m.cancelled && m.impact > s.tick)) return;
    // Commissioning a works instead of withdrawing on the last decision
    // before impact spends lives as well as coins. A shield or a sortie
    // from this site can still avoid that bill.
    const evacuation = ctx.lastEvacuation;
    if (evacuation && !(order.type === 'send' && order.from === evacuation.from)) {
      const shield = ctx.table[order.building]?.shield;
      const shelter = shield && order.node != null && ctx.values.timelyInterception(s.nodes[order.node],shield);
      if (!shelter) score -= evacuation.saved * ctx.values.armyWeight;
    }
    const site = order.type === 'send' ? s.nodes[order.to] : null;
    const routingSurvivors = rival?.land === 0;
    const settlement = site && site.owner !== player && ctx.row.land && !routingSurvivors &&
      !site.troops.some(Boolean) && !ctx.traffic[site.id].length;
    if (settlement) {
      if (!settlementCosts.has(site.id)) settlementCosts.set(site.id, settlementCost(ctx,site));
      const penalty = settlementCosts.get(site.id);
      if (!Number.isFinite(penalty)) return;
      score -= penalty;
    }
    if (order.type === 'send') {
      const affordable = affordableSend(ctx, order);
      if (!affordable) return;
      score -= 18 * (1 - affordable.percent / order.percent);
      order = affordable;
      const source = s.nodes[order.from];
      if (!ctx.row.land && source.phase === 'capture' &&
          !ctx.opposition(ctx.at(source, 40)) && cityFire(s,source,player) === 0 && strategy !== evadeSalvo) return;
      const goal = s.nodes[order.to], count = dispatchQuote(s,player,source,goal,order.percent).count;
      const holding = ctx.barrageHolds?.get(source.id);
      if (holding && source.troops[player]-count < holding && strategy !== evadeSalvo &&
          strategy !== defense && strategy !== prepareDefense) return;
      const path = ctx.movement.route(source,goal,count);
      if (!Number.isFinite(path.ticks)) return;
      if (path.lost > 0) {
        const fraction = path.lost / count, landed = count - Math.floor(path.lost);
        if (landed < 1) return;
        if (fraction >= 0.55) {
          const troops = ctx.at(goal,path.ticks), enemies = ctx.opposition(troops);
          const objective = ctx.strategic(goal) && (goal.owner !== player || enemies > 0);
          if (!objective || landed + troops[player] <= enemies) return;
        }
        score -= path.lost * ctx.values.armyWeight * 1.5 + 45 * fraction;
      }
      if (path.first === goal && strategy !== evadeSalvo && waitForBarrage(ctx,goal,count,path.ticks,source)) return;
      if (path.first !== goal) {
        if (ctx.traffic[path.first.id].some(f => f.player === player)) return;
        order = affordableSend(ctx,{...order,to:path.first.id});
        if (!order) return;
        support = undefined;
        score -= 6 + Math.max(0,path.ticks - ctx.travel[source.id][goal.id]) * 0.15;
      }
      const relief = site?.owner === player && (site.phase !== 'idle' || ctx.traffic[site.id].some(f => f.player !== player));
      const destination = s.nodes[order.to];
      const dispatched = destination === goal ? count : dispatchQuote(s,player,source,destination,order.percent).count;
      if (ctx.factions && strategy !== evadeSalvo && strategy !== missileOrders) {
        if (relief || destination.owner !== player || objective && objective !== destination)
          score += factionMarchValue(ctx,destination,relief ? destination : objective ?? goal,dispatched,path.ticks);
      }
      if (ctx.row.land && !relief && strategy !== evadeSalvo && strategy !== missileOrders &&
          strategy !== territoryOrders && !(rival && rival.land <= 1) &&
          !(goal.owner != null && goal.owner !== player && ctx.rows[goal.owner].land === 1)) {
        score += marchCoordination(ctx,source,destination,dispatched,path.ticks,goal);
        if (!Number.isFinite(score)) return;
      }
      if (path.first === goal && goal.owner !== player && strategy !== evadeSalvo)
        score -= ctx.values.occupationRisk(source,goal,Math.max(0,count-path.lost),path.ticks);
      score += exposure(ctx, order);
      const cost = marchCost(s, player, order);
      score -= cost * ctx.values.cashWeight * (ctx.row.gold - cost < ctx.values.reserve ? 1.1 : 0.32);
    }
    const price = order.type === 'launchStrategic' ? buildingSpec(s.nodes[order.from],s).strategic.cost :
      order.type === 'found' ? SATELLITE_COST : order.type === 'improve' ? improvement(s,player,order.node,order.item).cost :
      order.building && order.type !== 'unlock' ? ctx.table[order.building].cost : order.type === 'send' ? marchCost(s,player,order) : 0;
    const threatened = order.type === 'improve' ? s.nodes[order.node] : site;
    const immediateThreat = threatened?.owner === player && (threatened.phase !== 'idle' ||
      ctx.traffic[threatened.id].some(f => f.player !== player));
    const urgent = !ctx.row.land || strategy === evadeSalvo || (strategy === missileOrders && order.type === 'send') ||
      (rival && rival.land <= 1) || (immediateThreat && (ctx.strategic(threatened) || ctx.gateway[threatened.id]));
    const barrage = ctx.barragePlan;
    if (barrage && !urgent && strategy !== defense && score < barrage.score) {
      const cashAtDeparture = ctx.row.gold + Math.max(0,ctx.row.goldRate)*(barrage.depart-s.tick)*TICK_MS/1000;
      if (price>0 && cashAtDeparture-price<barrage.fee) return;
      if (site && site!==barrage.target && order.to!==barrage.nextOrder.to) {
        const assigned = barrage.assignments.find(a => a.source===order.from);
        if (assigned && ctx.spare[order.from]-dispatchQuote(s,player,s.nodes[order.from],site,order.percent).count<assigned.count)
          return;
      }
    }
    // Save for the best near-term project. A succession of cheap marches
    // can otherwise consume each payday and postpone it indefinitely.
    if (savings && !urgent && price > 0 && ctx.row.gold - price < savings.cost && score < savings.score) {
      const planned = savings.project;
      const settlementOrFort = planned?.type === 'found' || ['smallFort','fortress'].includes(planned?.building);
      if (!settlementOrFort || !site || (site.owner === player && !immediateThreat)) return;
      const delay = ctx.budget.fundingDelay(savings.cost + price) - ctx.budget.fundingDelay(savings.cost);
      if (!Number.isFinite(delay) || delay > 0) return;
    }
    if (ctx.incomePlan && price > 0 && !urgent && strategy !== investment && strategy !== repairEconomy && order !== ctx.incomePlan.order) {
      const recovery = ctx.incomePlan;
      const delay = ctx.budget.fundingDelay(recovery.cost + price);
      const lostTime = Math.max(0, Math.min(ctx.values.horizon,delay) - recovery.delay);
      const strategicMarch = site && (site === ctx.waypoint || site.owner != null && ctx.rows[site.owner].land === 1);
      const missedIncome = recovery.income * lostTime;
      // If a discretionary march costs less than the income lost by missing
      // the construction payday, bank the coins until the project is funded.
      if (!strategicMarch && missedIncome >= price) return;
      score -= missedIncome * ctx.values.cashWeight * (strategicMarch ? .45 : 1);
      // Preserve the last affordable payday for an income project. A threatened
      // city or a decisive assault can still spend the reserve.
      if (!strategicMarch && !Number.isFinite(delay) && recovery.delay < ctx.values.horizon / 2) return;
    }
    if (plan && !urgent) {
      const cost = price;
      const funds = ctx.row.gold + plan.delay * ctx.cashFlow;
      const shortfall = Math.max(0, plan.cost - (funds - cost)) - Math.max(0, plan.cost - funds);
      const delay = Math.min(ctx.values.horizon - plan.delay, shortfall / Math.max(0.01, ctx.cashFlow));
      const lostValue = Math.min(plan.gain, plan.yieldRate * delay) * 1.5;
      if (lostValue > 0 && score - lostValue < 48) return;
      score -= lostValue;
    }
    if (!(score > 0)) return;
    const key = JSON.stringify(order);
    const policy = order.type === 'send' ? 'march' : order.building ?? order.tech ?? order.item ?? order.type;
    const style = preference(s.seed, player, policy);
    const variation = preference(s.seed, player, key + '/' + Math.floor(s.tick / 100));
    score *= 1 + level.variation * (style + variation - 1);
    if (!urgent && !immediateThreat && strategy !== defense && strategy !== missileOrders)
      score += Math.min(7, score * 0.07) * stylePreference(personality,ctx,order);
    if ((choices.get(key)?.score ?? 0) < score) choices.set(key, { score, order, support });
  }
  for (const proposal of proposals) consider(proposal);
  const ranked = [...choices.values()].sort((a,b) => b.score - a.score);
  if (!level.forecasts) return ranked[0]?.order ?? null;
  let best = null, bestScore = 0, simulated = 0;
  for (const { score, order, support } of ranked) {
    if (score + 34 <= bestScore) break;
    let adjusted = score;
    if (support && (s.nodes[order.to].owner !== null || ctx.opposition(ctx.at(s.nodes[order.to], 60)) > 0)) {
      if (simulated >= level.forecasts) continue;
      adjusted += forecastAssault(ctx, order, support);
      simulated++;
    }
    if (adjusted > bestScore) { bestScore = adjusted; best = order; }
  }
  return best;
}
