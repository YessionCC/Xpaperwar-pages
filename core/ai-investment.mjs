import { buildOrder, buildingSpec, fitsSite, maxLevel, turretLimit, upgradeCost } from './buildings.mjs';
import { buildRestriction, improvement, OCCUPATION_PER_DAMAGE, siegePoints, TICK_MS } from './rules.mjs';
import { SATELLITE_COST } from './territory.mjs';
import { cityFire } from './ai-field.mjs';
import { cashOutput, designAvailable, recruits } from './ai-value.mjs';
import { productionPercent } from './economy.mjs';

// Coins available for other projects after this facility has repaid its price.
export function incomeRecoveryBenefit(ctx, cost, delay, incomeGain) {
  if (incomeGain <= 0) return 0;
  const v = ctx.values;
  const shortfall = Math.max(0, v.spendingRate - ctx.budget.forecast().flow);
  const surplusTime = Math.max(0, v.investmentHorizon - delay - cost / incomeGain);
  return Math.min(shortfall, incomeGain) * surplusTime;
}

// A market can still earn after the next payday; a marching column that
// passes the gun site in the meantime cannot be intercepted retroactively.
export function passingColumnValue(ctx,site,spec,cost,delay) {
  if (!site.satellite || !spec.intercept) return 0;
  const v = ctx.values, tickSeconds = TICK_MS / 1000;
  const nextProject = ctx.budget.fundingDelay(cost + v.fund);
  const later = Math.min(v.horizon, Math.max(delay + ctx.level.interval*tickSeconds,nextProject));
  if (later <= delay) return 0;
  const now = v.laneCoverage(site,spec.intercept,delay/tickSeconds);
  const after = v.laneCoverage(site,spec.intercept,later/tickSeconds);
  return Math.max(0,now-after)*v.armyWeight;
}

// A gun need only occupy this plot through the current campaign. Afterwards
// the owner can still pay to establish a level-one market here. Credit that
// option only up to the fighting this position can actually support.
export function fortMarketOption(ctx,site,spec,delay) {
  if (!site.satellite || !spec.intercept) return 0;
  const v = ctx.values, market = ctx.table.smallMarket;
  const coverage = v.laneCoverage(site,spec.intercept,delay * 1000 / TICK_MS);
  if (!coverage) return 0;
  const later = v.projectGain(site,market,spec,market.cost,0,v.horizon);
  return Math.min(coverage*v.armyWeight, Math.max(0,later) * 0.5);
}

// Compare founding and construction on the same scale. A command is proposed
// only when the treasury covers it. A profitable affordable-soon project can
// instead compete with discretionary spending for the money it needs.
export function offerProject(ctx, propose, save, order, cost, gain, delay, urgency = 0) {
  const v = ctx.values;
  gain -= Math.max(0, v.reserve - Math.max(0, ctx.row.gold + ctx.cashFlow * delay - cost)) * v.cashWeight;
  if (gain <= 0) return;
  // Favor getting a profitable satellite into service when spending choices are close.
  const opensSatellite = order.type === 'found' || (order.type === 'build' && ctx.s.nodes[order.node].satellite);
  const weightedGain = opensSatellite ? gain * 1.05 : gain;
  const score = 48 + 78 * Math.log1p(weightedGain / 48) + urgency;
  if (!delay) propose(score, order);
  else if (save) save(score / (1 + delay / (v.horizon * 0.5)), cost, order);
}

// Native construction and a new satellite buy the same option to upgrade.
// Forecast its marginal return after the first purchase has changed cash flow.
export function upgradePotential(ctx, node, spec, committed, flow, delay) {
  const top = maxLevel(node.building,ctx.s,ctx.player);
  if (node.level >= top) return 0;
  const {s,row,values:v} = ctx;
  let bill = 0, best = 0;
  const cash = row.gold + delay*row.goldRate - committed;
  const turnSeconds = ctx.level.interval * TICK_MS/1000;
  // A first lab can be the down payment on a staffed research program.
  // Compare attainable tiers separately, pricing every intervening upgrade.
  const last = spec.researchTicks ? top : node.level + 1;
  for (let level=node.level+1; level<=last; level++) {
    bill += upgradeCost({...node,level:level-1},s);
    const shortfall = Math.max(0,bill-cash);
    const wait = Math.max((level-node.level-1)*turnSeconds,shortfall ? shortfall/Math.max(.001,flow) : 0);
    if (delay+wait >= v.horizon) break;
    const next = buildingSpec(node,s,level);
    const gain = v.projectGain(node,next,spec,bill,0,delay+wait,{cash:row.gold-committed,flow});
    best = Math.max(best,gain * .36 * (1-(delay+wait)/v.horizon));
  }
  return best;
}

// An approaching army can take a production investment before it pays off.
// Include the new garrison, guns and friendly columns already on their way.
function investmentAtRisk(ctx, site, spec, waves, freeCapacity) {
  if (spec.shotTicks || spec.intercept || spec.shield || spec.missile) return 0;
  const tickSeconds = TICK_MS / 1000;
  const power = Math.max(0.01, ctx.soldier.power);
  const siegePower = power * OCCUPATION_PER_DAMAGE;
  const efficiency = productionPercent(site) / 100;
  const points = (site.wallHP ?? 0) + spec.capture * efficiency;
  const fire = cityFire(ctx.s, site);
  let risk = 0;
  for (const wave of waves) {
    const arrivals = ctx.at(site, wave.last);
    const enemy = ctx.opposition(arrivals);
    if (enemy <= arrivals[ctx.player]) continue;
    const siegeSeconds = points / ((enemy - arrivals[ctx.player]) * siegePower);
    const deadline = wave.last + siegeSeconds / tickSeconds;
    const recruits = spec.troopTicks ? Math.min(freeCapacity, deadline / spec.troopTicks * efficiency) : 0;
    const guards = ctx.at(site, deadline)[ctx.player] + recruits;
    const held = Math.sqrt(guards ** 2 + 2 * fire * (guards * ctx.soldier.hp / power + points / siegePower));
    const shortfall = Math.min(1, Math.max(0, 2 * (enemy - held) / enemy));
    risk = Math.max(risk, shortfall * Math.max(0, 1 - deadline * tickSeconds / ctx.values.horizon));
  }
  return risk;
}

export function investment(ctx, propose, save) {
  const { s, player, home, row, values: v } = ctx;
  const expansions = new Map(), conversions = [];
  for (const n of home) {
    if (n.phase !== 'idle' || n.troops.some((count, id) => id !== player && count)) continue;
    const old = buildingSpec(n, s);
    const attacks = ctx.traffic[n.id].filter(f => f.player !== player);
    function evaluate(spec, cost, order) {
      const delay = ctx.budget.fundingDelay(cost);
      const additionalIncome = cashOutput(spec) - cashOutput(old);
      if (delay > v.horizon * (additionalIncome > 0 ? 1 : 0.5)) return;
      const newFlow = row.goldRate + (cashOutput(spec) - cashOutput(old)) * productionPercent(n) / 100;
      if (cashOutput(old) > 0 && cashOutput(spec) < cashOutput(old) && newFlow <= 0 &&
          row.gold - cost + newFlow * v.horizon < v.fund + v.reserve) return;
      let gain = v.projectGain(n, spec, old, cost, 0, delay) + fortMarketOption(ctx,n,spec,delay);
      if (order.item === 'upgrade' && !delay && (n.level >= 2 || ['silverMine','barracks'].includes(n.building))) {
        // A developed holding with a campaign already funded can serve another
        // recruiting cycle. Discount that continuation if the site is exposed,
        // the treasury is committed elsewhere, or new troops would hit the cap.
        const surplus = Math.min(1,Math.max(0,(row.gold-cost-v.reserve-v.fund)/Math.max(1,cost)));
        const capacity = Math.max(0,row.capacity - row.army + spec.capacity-old.capacity) +
          Math.min(row.army,row.casualties) * 0.25;
        const recruitsGained = Math.min(capacity,Math.max(0,recruits(spec)-recruits(old))*v.investmentHorizon);
        const neededIncome = Math.min(Math.max(0,additionalIncome),Math.max(0,v.spendingRate-row.goldRate));
        const extension = recruitsGained * v.armyWeight + neededIncome * v.investmentHorizon * v.cashWeight;
        gain += surplus * extension * v.expectedEfficiency(n,v.investmentHorizon) / (1+ctx.pressure[n.id]/50);
      }
      if (order.type === 'replace') {
        const slotsLost = Math.max(0, n.turretReady.length - turretLimit(order.building, n.satellite, s, player));
        gain -= slotsLost * v.fund * v.cashWeight;
        if (!Number.isFinite(old.cost) && n.building) gain -= Math.max(0, v.worth(n, old)) * 0.14;
      }
      if (gain <= 0 && !spec.researchTicks) return;
      const nextNode = { ...n, building: order.type === 'improve' ? n.building : order.building,
        level: order.type === 'improve' ? n.level + 1 : 1 };
      gain += upgradePotential(ctx,nextNode,spec,cost,newFlow,delay);
      if (gain <= 0) return;
      if (attacks.length) {
        const freeCapacity = Math.max(0, row.capacity - row.army + spec.capacity - old.capacity);
        const retained = turretLimit(nextNode.building, n.satellite, s, player);
        if (nextNode.turretReady.length > retained) nextNode.turretReady = nextNode.turretReady.slice(0, retained);
        gain -= investmentAtRisk(ctx, nextNode, spec, attacks, freeCapacity) * (gain + cost * v.cashWeight);
        if (gain <= 0) return;
      }
      const incomeGain = additionalIncome * v.expectedEfficiency(n,v.investmentHorizon);
      const need = Math.max(0, v.spendingRate - ctx.budget.forecast().flow);
      const relief = Math.max(0, Math.min(need, incomeGain));
      if (relief && gain > 0) {
        const benefit = incomeRecoveryBenefit(ctx,cost,delay,incomeGain);
        if (benefit > (ctx.incomePlan?.benefit ?? 0)) ctx.incomePlan = {cost,benefit,delay,income:incomeGain};
      }
      const protection = spec.shield && !delay ? (v.shieldProtection(n,spec.shield).imminent + 1.5*v.timelyInterception(n,spec.shield)) * v.armyWeight : 0;
      const crossing = passingColumnValue(ctx,n,spec,cost,delay);
      // A funded two-stage project can finish now. Price a diversion by how
      // much current cash it ties up and cap that preference at the real gain.
      const finishing = !n.building && n.satellite && !n.isolated && n.capturedAt == null ?
        Math.min(gain, SATELLITE_COST * v.cashWeight) : 0;
      const urgency = protection + crossing + finishing + Math.min(gain,relief * v.horizon * v.cashWeight);
      // Compare raising output on another plot with tearing down a developed
      // supplier for the same output now. A gun required on this road cannot
      // be substituted by a workshop on an empty plot somewhere else.
      const kind = spec.goldTicks ? 'gold' : spec.researchTicks ? 'research' :
        spec.troopTicks && !spec.intercept && !spec.shotTicks ? 'recruits' : null;
      if (kind && order.type === 'replace' && n.level > 1 && (old.goldTicks || old.researchTicks || old.troopTicks)) {
        conversions.push({n,old,kind,order,cost,gain,delay,urgency});
        return;
      }
      if (kind && order.type !== 'replace') {
        const options = expansions.get(kind) ?? [];
        if (!expansions.has(kind)) expansions.set(kind,options);
        options.push({n,gain,delay});
      }
      offerProject(ctx, propose, save, order, cost, gain, delay, urgency);
    }
    const tier = improvement(s, player, n.id, 'upgrade');
    if (!tier.reason || tier.reason === '金币不足') evaluate(buildingSpec(n, s, n.level + 1), tier.cost,
      { type: 'improve', node: n.id, item: 'upgrade', existing: n.level });
    for (const [kind, b] of v.designs) {
      if (!fitsSite(n, b) || kind === n.building) continue;
      const reason = buildRestriction(s, player, n.id, kind, n.building);
      if (!reason || reason === '金币不足') evaluate(b, b.cost, buildOrder(n, kind));
    }
  }
  for (const {n,old,kind,order,cost,gain,delay,urgency} of conversions) {
    // If the extra capacity can be commissioned elsewhere, we retain the
    // option to use the incumbent's upgraded output in the next campaign.
    // Bound its value by the actual upgrade bill and by productive demand.
    let alternative = 0;
    for (const option of expansions.get(kind) ?? []) {
      if (option.n === n) continue;
      const lead = Math.max(0,option.delay-delay);
      alternative = Math.max(alternative,option.gain * Math.max(0,1 - lead/v.horizon));
    }
    let retained = 0;
    if (alternative > 0) {
      const base = buildingSpec(n,s,1);
      const marginal = v.outputValue(n,old) - v.outputValue(n,base);
      let rebuild = 0;
      for (let level=1;level<n.level;level++) rebuild += upgradeCost({...n,level},s);
      retained = Math.max(0,Math.min(marginal,rebuild*v.cashWeight,alternative));
    }
    const net = gain - retained;
    offerProject(ctx,propose,save,order,cost,net,delay,Math.min(urgency,Math.max(0,net)));
  }
}

// Price the delay that another expense would cause to a promising development
// on a site our troops are about to take. It can be any eligible facility.
export function pendingInvestment(ctx) {
  const {s, row, player, values:v} = ctx;
  let best;
  for (const n of s.nodes) {
    if (n.owner !== null) continue;
    const inbound = ctx.traffic[n.id].filter(f => f.player === player);
    const column = n.troops[player] + inbound.reduce((sum,f) => sum + f.count, 0);
    if (!column || ctx.opposition(ctx.at(n,60)) >= column * 0.65) continue;
    const eta = n.troops[player] ? 0 : Math.min(...inbound.map(f => f.eta)) * TICK_MS / 1000;
    const delay = Math.max(0,eta) + siegePoints(n) / Math.max(0.01, column * ctx.soldier.power * OCCUPATION_PER_DAMAGE);
    if (delay >= v.horizon / 2) continue;
    const old = buildingSpec(n,s);
    for (const [kind,b] of v.designs) {
      if (!fitsSite(n,b) || n.building === kind || !designAvailable(s,player,kind)) continue;
      const gain = v.projectGain(n,b,old,b.cost,0,delay);
      const yieldRate = Math.max(0, (gain + b.cost * v.cashWeight) / (v.investmentHorizon - delay),
        (cashOutput(b) - cashOutput(old)) * v.cashWeight);
      if (gain > 0 && gain > (best?.gain ?? 0)) best = {cost:b.cost,delay,yieldRate,gain};
    }
  }
  return best;
}
