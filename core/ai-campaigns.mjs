import { preference } from './ai-random.mjs';
import { buildingSpec } from './buildings.mjs';
import { siegePoints, OCCUPATION_PER_DAMAGE, TICK_MS } from './rules.mjs';
import { dispatchQuote, marchPrice } from './territory.mjs';
import { productiveSeconds, sitePointRate } from './ai-economy.mjs';
import { cashOutput, recruits } from './ai-value.mjs';
import { productionPercent } from './economy.mjs';
import { affordableSend, cityFire, sendCount } from './ai-field.mjs';
import { reserveDistricts } from './ai-fronts.mjs';

export function defense(ctx, propose) {
  const { s, home, player, travel, at, opposition, traffic, spare } = ctx;
  for (const target of home) {
    const threats = traffic[target.id].filter((f) => f.player !== player);
    const first = Math.min(95, ...threats.map((f) => f.first));
    const threat = opposition(at(target, first + 18));
    const spec = buildingSpec(target, s),
      critical = ctx.strategic(target);
    if (!threat) {
      if (!(target.isolated || (critical && target.capture > 0.5))) continue;
      const gap = ctx.guardGoal[target.id] - at(target, 80)[player];
      if (gap < 7) continue;
      for (const from of home)
        if (
          from !== target &&
          spare[from.id] >= 8 &&
          from.phase === 'idle' &&
          Number.isFinite(travel[from.id][target.id])
        )
          propose(
            48 - travel[from.id][target.id] * 0.14,
            sendCount(from, player, target, Math.min(gap, spare[from.id])),
          );
      continue;
    }
    const standing = target.troops[player];
    const guns = cityFire(s, target, player);
    // A wall buys travel time. Guns and soldiers can finish a small column on their own.
    const siegeTime = (10 * siegePoints(target)) / Math.max(1, threat - standing * 0.55);
    const contact = target.phase === 'idle' ? first : 0;
    const deadline = contact + Math.min(120, siegeTime + Math.min(60, (70 * standing) / threat));
    const enemy = opposition(at(target, deadline));
    const holding = Math.max(
      0,
      Math.sqrt(Math.max(0, enemy ** 2 - 2 * guns * siegePoints(target))) - guns * 2,
    );
    const need = Math.ceil(holding * 1.15 + 1 - at(target, deadline)[player]);
    if (need <= 0) continue;
    const options = [];
    for (const from of home) {
      if (from === target || spare[from.id] < 3 || travel[from.id][target.id] > deadline) continue;
      const route = ctx.movement.route(from,target,spare[from.id]);
      if (route.ticks <= deadline && route.lost < spare[from.id]) options.push({from,route});
    }
    const available = options.reduce((sum,{from,route}) => sum + spare[from.id] - route.lost, 0);
    // A trickle into a lost outpost only feeds the attacker. Assemble a counterattack.
    if (available < need * (critical ? 0.48 : 0.84)) {
      // Save a trapped garrison when even all timely relief would be crushed.
      // A small lead or a shortage of march gold alone does not warrant retreat.
      if (ctx.level.coordination > 1 && standing >= 5 && holding > (at(target,deadline)[player] + available) * 1.55) {
        for (const refuge of s.nodes) {
          if (refuge === target || !Number.isFinite(travel[target.id][refuge.id])) continue;
          // The last garrison can rebuild on uncontested ground.
          if (refuge.owner !== player && (refuge.owner !== null || home.length > 1)) continue;
          const eta = travel[target.id][refuge.id];
          if (opposition(at(refuge,eta + 24)) > at(refuge,eta + 24)[player] * 0.8) continue;
          const quote = dispatchQuote(s,player,target,refuge,100);
          const lost = ctx.movement.directLoss(target,refuge,standing);
          if (lost >= standing / 3 || quote.cost > ctx.row.gold) continue;
          const stake = refuge.owner === player ? Math.min(12,ctx.values.outputValue(refuge,buildingSpec(refuge,s)) * 0.16) : 0;
          propose(90 + Math.min(27,standing * 0.8) + stake - eta * 0.20 - lost * 2 - quote.cost * ctx.values.cashWeight,
            sendCount(target,player,refuge,standing));
        }
      }
      continue;
    }
    for (const {from:n,route} of options) {
      const count = Math.min(spare[n.id], Math.ceil(need + 3 + route.lost)),
        eta = route.ticks;
      const priority =
        (critical ? 125 : spec.gold || spec.missile ? 96 : 62) +
        Math.min(20, count * 0.6) -
        eta * 0.15 -
        Math.max(0, eta - contact) * 0.2;
      propose(priority, sendCount(n, player, target, count));
    }
  }
  // An uncovered producer can be reinforced before the enemy orders a raid.
  // Move only the shortfall, and only from outside its current response area.
  for (const {town,enemy,needed,deadline,covering} of reserveDistricts(ctx)) {
    const gap = Math.ceil(needed-covering);
    if (gap < 6) continue;
    for (const from of home) {
      if (from.phase !== 'idle' || spare[from.id] < 6 || travel[from.id][town.id]+ctx.level.interval <= deadline) continue;
      if (travel[from.id][town.id] > Math.min(ctx.values.horizon*1000/TICK_MS,3*deadline)) continue;
      const order = affordableSend(ctx,sendCount(from,player,town,Math.min(gap,spare[from.id])));
      if (!order) continue;
      const {count,cost} = dispatchQuote(s,player,from,town,order.percent);
      if (count < 6 || cost > ctx.row.gold-ctx.values.reserve) continue;
      const route = ctx.movement.route(from,town,count);
      const gain = Math.min(gap,count-route.lost);
      const likelihood = Math.min(1,ctx.pressure[town.id]/Math.max(1,enemy.troops[enemy.owner]));
      const stake = ctx.strategic(town) ? 25 : 12;
      propose(46 + (stake+Math.min(44,gain))*likelihood - route.ticks*.09,order);
    }
  }
}

// Compare the output restored at the destination with production left behind.
export function repairEconomy(ctx, propose) {
  const { s, player, values:v } = ctx;
  for (const target of ctx.home) {
    if (!ctx.repairGoal[target.id] || ctx.traffic[target.id].some(f => f.player !== player)) continue;
    const spec = buildingSpec(target,s);
    const income = Math.max(0,cashOutput(spec));
    const recruitRate = recruits(spec);
    const inbound = ctx.traffic[target.id].reduce((sum,f) => sum + f.count, 0);
    const guards = target.troops[player] + inbound;
    const gap = ctx.repairGoal[target.id] - guards;
    if (gap <= 0) continue;
    const baseline = sitePointRate(target,guards,s);
    for (const from of ctx.home) {
      if (from === target || from.phase !== 'idle' || !ctx.spare[from.id] || !Number.isFinite(ctx.travel[from.id][target.id])) continue;
      if (!income && (from === ctx.stage || ctx.traffic[from.id].some(f => f.player !== player))) continue;
      const count = Math.min(gap,ctx.spare[from.id]);
      const order = affordableSend(ctx,sendCount(from,player,target,count));
      if (!order) continue;
      const quote = dispatchQuote(s,player,from,target,order.percent);
      if (!income && ctx.incomePlan && ctx.row.gold - quote.cost < ctx.incomePlan.cost) continue;
      const trip = ctx.movement.route(from,target,quote.count);
      if (trip.first !== target || trip.lost > 0) continue;
      const duration = v.horizon - trip.ticks * TICK_MS / 1000;
      if (duration <= 0) continue;
      const atArrival = {...target,captureValue:Math.min(target.maxCapture,Math.max(0,
        target.captureValue - baseline * trip.ticks * TICK_MS / 1000))};
      const restored = productiveSeconds(atArrival,sitePointRate(target,guards + quote.count,s),duration) -
        productiveSeconds(atArrival,baseline,duration);
      const source = buildingSpec(from,s);
      const lost = productiveSeconds(from,sitePointRate(from,undefined,s),v.horizon) -
        productiveSeconds(from,sitePointRate(from,from.troops[player] - quote.count,s),v.horizon);
      const vacancies = Math.max(0,ctx.row.capacity - ctx.row.army) +
        duration * ctx.row.casualties / Math.max(v.horizon,s.tick * TICK_MS / 1000);
      const added = Math.min(vacancies,restored * recruitRate);
      const missed = Math.min(vacancies,lost * recruits(source));
      const gain = (income * restored - Math.max(0,cashOutput(source)) * lost - quote.cost) * v.cashWeight +
        (added - missed) * v.armyWeight;
      // A trickle that cannot give the army even one extra recruit is better
      // kept together. Units already on the operation's staging site stay there.
      if (!income && gain <= Math.max(1,quote.count * .4) * v.armyWeight) continue;
      if (gain > 0) propose(42 + 55 * Math.log1p(gain/24),order);
    }
  }
}

// Estimate losses already under way before our column arrives. In a multi-sided
// battle each army divides its fire among enemies, including the other rivals.
function approachLineup(ctx, target, horizon) {
  const { at, level } = ctx;
  if (level.coordination === 1) return at(target, horizon);
  const start = at(target, 0),
    end = at(target, horizon);
  if (end.filter((v) => v > 0).length < 2) return end;
  const strength = start.slice();
  let counted = start,
    elapsed = 0;
  for (let k = 1; k <= 4; k++) {
    const t = (horizon * k) / 4,
      after = at(target, t);
    const active = strength.map((v, id) => Math.max(0, v + (after[id] - counted[id]) * 0.5));
    const total = active.reduce((sum, v) => sum + v, 0);
    for (let id = 0; id < strength.length; id++) {
      let hits = 0;
      for (let j = 0; j < active.length; j++)
        if (j !== id && total > active[j]) hits += (active[j] * active[id]) / (total - active[j]);
      strength[id] = Math.max(0, strength[id] + after[id] - counted[id] - hits * (t - elapsed) * (TICK_MS / 1000) * ctx.soldier.power / ctx.soldier.hp);
    }
    counted = after;
    elapsed = t;
  }
  return strength;
}

// Each reserve can receive its order only on a later decision. A coalition
// that needs every column should give the longer direct journeys a head start.
function launchOrder(ctx,target,orders,required) {
  if (orders.length < 2) return orders;
  const columns = orders.map(order => {
    const source = ctx.s.nodes[order.from];
    const {count} = dispatchQuote(ctx.s,ctx.player,source,target,order.percent);
    const route = ctx.movement.route(source,target,count);
    return {order,route,landed:count-route.lost};
  });
  const first = columns[0];
  if (ctx.at(target,first.route.ticks)[ctx.player]+first.landed >= required) return orders;
  // An indirect march must pay for and finish its relay before it can lead.
  if (columns.some(c => c.route.first !== target)) return [];
  columns.sort((a,b) => b.route.ticks - a.route.ticks);
  return columns.map(c => c.order);
}

export function campaigns(ctx, propose) {
  const { s, player, rivals, travel, traffic, at, opposition, spare } = ctx;
  for (const target of s.nodes) {
    if (target.owner === player) continue;
    const spec = buildingSpec(target, s);
    const march = (from, count = spare[from.id]) => ctx.movement.route(from,target,count);
    const routeLoss = (from, count) => march(from,count).lost;
    const sources = s.nodes.filter(
      (n) => n !== target && spare[n.id] >= 4 && Number.isFinite(travel[n.id][target.id]),
    );
    if (!sources.length) continue;
    // Do not nominate a four-man detachment as the lead for a large assault just because it is closer.
    const capital = target.owner !== null && (ctx.rows[target.owner].land === 1 || target === ctx.focus),
      defended = target.owner !== null;
    const roughNeed = Math.max(8, opposition(at(target, 45)) * 1.25 + (capital ? 19 : defended ? 11 : 4));
    const approach = (n) =>
      march(n).ticks * 0.32 +
      routeLoss(n) * 1.4 -
      Math.min(roughNeed, spare[n.id]) * (defended ? 0.95 : 0.45);
    sources.sort((a, b) => approach(a) - approach(b));

    const from = sources[0],
      eta = march(from).ticks;
    const lineup = approachLineup(ctx, target, eta + 12),
      friendly = lineup[player];
    const defenders = opposition(lineup);
    const gun = cityFire(s, target, player);
    const power = Math.max(0.01, ctx.soldier.power);
    const recruits =
      defended &&
      spec.troopTicks &&
      ctx.rows[target.owner].army < ctx.rows[target.owner].capacity
        ? (eta / spec.troopTicks) * (productionPercent(target) / 100)
        : 0;
    const nearby = defended
      ? rivals.reduce(
          (max, n) =>
            n === target || n.owner !== target.owner
              ? max
              : Math.max(
                  max,
                  Math.max(0, ctx.forces[n.id][n.owner] - 5) *
                    Math.max(0, 1 - travel[n.id][target.id] / (eta + 38)) *
                    0.38,
                ),
          0,
        )
      : 0;
    const relief = ctx.home.length >= 2 ? Math.min(nearby,ctx.counterforce[target.id]) : nearby;
    const oppositionForce = defenders + recruits + relief;
    const points = siegePoints(target);
    // With concentrated fire, force squared predicts surviving strength. During
    // siege each gun removes a fixed number per second while the survivors do work.
    const breachForce = Math.sqrt(oppositionForce ** 2 + 2 * gun *
      (oppositionForce * ctx.soldier.hp / power + points / (power * OCCUPATION_PER_DAMAGE)));
    // A ruined site can flip again before its guns or works recover. Leave
    // survivors against the part of a nearby reserve not already in relief.
    const counter = Math.max(0,ctx.counterforce[target.id]*.72 - relief);
    const required = Math.ceil(Math.hypot(breachForce,counter) * 1.12 + (capital ? 4 : 3));
    if (
      friendly >= required + 2 ||
      (!defended &&
        !defenders &&
        (target.troops[player] || traffic[target.id].some((f) => f.player === player)))
    )
      continue;
    let support = [];
    let available = friendly,
      totalCost = 0,
      lead;
    const bridgeGuard =
      target === ctx.waypoint && target !== ctx.focus
        ? Math.ceil(Math.min(25, ctx.pressure[target.id] * 0.7))
        : 0;
    const goal =
      bridgeGuard +
      (defended || defenders
        ? Math.ceil(required * 1.22) + (capital ? 16 : 6)
        : Math.max(
            6,
            Math.ceil(
              points / (power * OCCUPATION_PER_DAMAGE * (target.building || ctx.values.depositValue(target) > 0 ? 5 : 7)),
            ),
          ));
    for (const n of sources) {
      if (support.length + Number(!!lead) >= ctx.level.coordination || march(n).ticks > eta + 48)
        continue;
      const commitment = !defended && !defenders ? 0.76 + preference(s.seed, player, 'column ' + target.id) * 0.44 : 1;
      const count = Math.min(spare[n.id], Math.max(4, Math.ceil(goal * commitment - available + routeLoss(n))));
      const order = affordableSend(
        ctx,
        sendCount(n, player, target, count),
        s.players[player].gold - totalCost,
      );
      if (!order) continue;
      const q = dispatchQuote(s, player, n, target, order.percent);
      const path = march(n,q.count);
      if ((lead && path.first !== target) || totalCost + path.fee > s.players[player].gold) continue;
      totalCost += path.fee;
      available += q.count - path.lost;
      if (lead) support.push(order);
      else lead = order;
      if (available >= goal) break;
    }
    if (!lead || available < required || available <= friendly) continue;
    // When several origins are indispensable, give the longer direct leg a
    // head start. The shorter column can then join it without fighting alone.
    if (support.length && defended) [lead,...support] = launchOrder(ctx,target,[lead,...support],required);
    if (!lead) continue;
    const captureTime = points / Math.max(1, available - defenders * 0.7);
    const committed = friendly >= 4;
    const valuable = Math.min(31, ctx.values.worth(target, spec) * 0.32);
    // Taking a producing site removes its owner's output immediately. Ruined
    // holdings offer little denial even when rebuilding one could pay off later.
    const trainRate = spec.troopTicks ? 1000 / (TICK_MS * spec.troopTicks) : 0;
    const denial = defended ? productionPercent(target) / 100 *
      (Math.max(0, cashOutput(spec)) * ctx.values.cashWeight + trainRate * ctx.values.armyWeight) : 0;
    const incomeNeed = ctx.desiredFlow - ctx.cashFlow;
    const resourceValue = Math.min(29, ctx.values.depositValue(target));
    const remoteRisk =
      !capital && !defended ? Math.max(0, ctx.pressure[target.id] * 0.22 - available) * 0.75 : 0;
    const ready = Math.min(1, ctx.row.army / Math.max(1, ctx.waveGoal) * 0.85);
    const onFront = capital && target === ctx.focus;
    const leadership = defended && ctx.rows[target.owner].land === 1 ? 10 : 0;
    const score =
      (capital ? 102 : defended ? 52 : 45) +
      valuable +
      resourceValue +
      (onFront ? 6 : target === ctx.waypoint ? 27 * ready : 0) +
      leadership + Math.min(32, denial * 18) + ctx.economicRaid[target.id] +
      (committed ? 15 : 0) -
      eta * 0.18 -
      captureTime * 0.52 -
      defenders * 0.14 +
      Math.min(10, ctx.gateway[target.id] * 6) -
      remoteRisk -
      routeLoss(from) * 0.8 -
      support.length * 2 -
      (!defended && !target.resource && !target.building && incomeNeed > 1 && ctx.home.length >= 3 ? 18 : 0);
    propose(score, lead, support, undefined, target);
    // On the expert seat, test a concentrated wave as a second option. The same
    // coalition can fail piecemeal yet win if its first column survives the guns.
    if (capital && ctx.level.forecasts && spare[lead.from] >= 8) {
      const mass = affordableSend(ctx, sendCount(s.nodes[lead.from], player, target, spare[lead.from]));
      if (mass && mass.percent > lead.percent + 4) propose(score + 2, mass, support, undefined, target);
    }
  }
}

export function regroup(ctx, propose) {
  const { s, player, home, spare, focus, stage, rally, waveGoal, row } = ctx;
  if (!stage || !focus) return;
  const minimum = Math.max(8, Math.min(18, Math.ceil(row.army * 0.065)));
  for (const from of home) {
    if (from === stage || spare[from.id] < minimum || rally.next[from.id] === null) continue;
    const to = s.nodes[rally.next[from.id]];
    // Include reinforcements that will already be there by this contingent's
    // arrival, even when terrain makes the march longer than a nearby relief.
    const eta = rally.times[from.id] + ctx.level.interval;
    const gathering = ctx.at(stage,eta)[player];
    const count = Math.min(spare[from.id], Math.ceil(waveGoal + ctx.guardGoal[stage.id] - gathering));
    if (count < minimum || (to !== stage && to.phase !== 'idle')) continue;
    const priority =
      31 + Math.min(15, count * 0.45) + (Number.isFinite(ctx.travel[from.id][ctx.waypoint.id]) ? 0 : 9);
    let coordination = 0;
    // Rally distant recruits before paying for another approach to the capital.
    if (
      ctx.s.tick >= ctx.level.campaignTick &&
      gathering < waveGoal &&
      count >= 10 &&
      row.gold >= ctx.marchReserve + 7 &&
      ctx.travel[from.id][ctx.waypoint.id] > ctx.travel[stage.id][ctx.waypoint.id] + 18
    ) {
      coordination = 18 + Math.min(14, count * 0.4);
    }
    const order = affordableSend(ctx,sendCount(from, player, to, count));
    if (!order) continue;
    const quote = dispatchQuote(s,player,from,to,order.percent);
    const mobile = Math.max(0,gathering - ctx.guardGoal[stage.id]);
    const airborne = ctx.at(ctx.waypoint,eta + ctx.travel[stage.id][ctx.waypoint.id])[player];
    const needed = Math.max(0,waveGoal - airborne);
    if (ctx.waypoint.owner != null && ctx.waypoint.owner !== player && mobile < needed &&
        !ctx.traffic[stage.id].some(f => f.player !== player)) {
      const assembled = mobile + Math.max(0,quote.count-ctx.movement.directLoss(from,to,quote.count));
      let fare = marchPrice(s,player,stage,ctx.waypoint,Math.ceil(Math.min(needed,assembled)));
      for (let leg = from; leg !== stage;) {
        const next = s.nodes[rally.next[leg.id]];
        fare += marchPrice(s,player,leg,next,quote.count);
        leg = next;
      }
      // Both legs need funding. Value the part of the assault made possible
      // by this transfer, with a smaller return if another convoy is needed.
      const ready = Math.min(1,assembled/needed);
      if (ctx.budget.fundingDelay(fare) <= eta*TICK_MS/1000) {
        const advance = ready**2 - (mobile/needed)**2;
        coordination += advance * (ctx.strategic(ctx.waypoint) ? 38 : 24) / (1 + eta/150);
      }
    }
    propose(priority + coordination,order);
  }
}

export function fieldOrders(ctx, propose) {
  const { s, player, home, travel, at, opposition } = ctx;
  for (const n of s.nodes) {
    const soldiers = n.troops[player];
    if (!soldiers || n.owner === player) continue;
    const line = at(n, 28),
      danger = opposition(line);
    const safe = home
      .filter((h) => Number.isFinite(travel[n.id][h.id]))
      .sort((a, b) => travel[n.id][a.id] - travel[n.id][b.id])[0];
    if (safe && danger > line[player] * 1.65 && n.phase === 'battle')
      propose(66 + Math.min(18, soldiers), sendCount(n, player, safe, soldiers));
    // A field army can divert directly from a siege to rescue a capital, or seize an exposed one.
    for (const city of s.nodes) {
      if (city === n || !ctx.strategic(city) || !Number.isFinite(travel[n.id][city.id])) continue;
      const arrivals = at(city, travel[n.id][city.id]);
      const enemy = opposition(arrivals);
      if (city.owner === player) {
        const deficit = Math.ceil(enemy * 1.15 - arrivals[player]);
        if (
          deficit >= 5 &&
          soldiers >= Math.min(12, deficit * 0.7) &&
          (n.owner !== null || danger > soldiers * 0.7 || !ctx.traffic[n.id].some((f) => f.player === player))
        )
          propose(
            120 - travel[n.id][city.id] * 0.23,
            sendCount(n, player, city, Math.min(soldiers, deficit + 2)),
          );
      } else if (
        soldiers >= 6 &&
        enemy + 5 < soldiers &&
        (danger > line[player] || !home.length) &&
        siegePoints(city) < soldiers * 5
      ) {
        propose(84 - travel[n.id][city.id] * 0.2, sendCount(n, player, city, soldiers));
      }
    }
  }
}

export function breach(ctx, propose) {
  if (ctx.s.tick < ctx.level.campaignTick) return;
  const { s, player, travel } = ctx;
  for (const target of ctx.rivals.filter(n => n === ctx.focus || ctx.rows[n.owner].land === 1)) {
    const defenders = ctx.opposition(ctx.at(target, 40));
    const sources = s.nodes
      .filter((n) => n !== target && n.troops[player] >= 8 && Number.isFinite(travel[n.id][target.id]))
      .map((n) => {
        const endangered = n.owner === player && (ctx.traffic[n.id].some((f) => f.player !== player) ||
          ctx.rows[target.owner].land > 1 && (ctx.strategic(n) || n.capture > .25));
        const reserve = endangered
          ? Math.max(0, n.troops[player] - ctx.spare[n.id])
          : n.owner !== player
            ? 0
            : !ctx.strategic(n)
              ? 1
              : Math.min(10, Math.ceil(ctx.pressure[n.id] * 0.22));
        const count = n.troops[player] - reserve;
        const crossing = ctx.movement.route(n,target,count);
        return { n, count, value: Math.min(count - crossing.lost, defenders + 45) - crossing.ticks * 0.16 };
      })
      .filter((o) => o.count >= 6)
      .sort((a, b) => b.value - a.value);
    if (!sources.length) continue;
    const src = sources[0].n,
      eta = travel[src.id][target.id];
    const friendly = ctx.at(target, eta + 12)[player];
    const aim =
      1.3 * Math.sqrt(defenders ** 2 + (ctx.counterforce[target.id]*.72) ** 2 +
        2 * cityFire(s, target, player) * (defenders * ctx.soldier.hp / Math.max(0.01, ctx.soldier.power) + siegePoints(target) / Math.max(0.01, ctx.soldier.power * OCCUPATION_PER_DAMAGE))) + 8;
    if (friendly >= aim) continue;
    let total = friendly,
      budget = s.players[player].gold;
    const orders = [];
    for (const { n, count } of sources) {
      if (travel[n.id][target.id] > eta + 43) continue;
      const order = affordableSend(ctx, sendCount(n, player, target, count), budget);
      if (!order) continue;
      const quote = dispatchQuote(s, player, n, target, order.percent);
      if (quote.count < 4) continue;
      orders.push(order);
      total += quote.count - ctx.movement.route(n,target,quote.count).lost;
      budget -= quote.cost;
      if (total >= aim * 1.25 || orders.length >= Math.min(4, ctx.level.coordination)) break;
    }
    if (orders.length && total >= aim * (ctx.level.forecasts ? 0.8 : 1.12)) {
      const [lead,...support] = launchOrder(ctx,target,orders,aim);
      if (!lead) continue;
      propose(
        95 + Math.min(19, (total - aim) * 0.5) + (target === ctx.focus ? 5 : 0) - eta * 0.07,
        lead,
        support,
      );
    }
  }
}
