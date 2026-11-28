import { cashOutput, designAvailable } from './ai-value.mjs';
import { buildingSpec, fitsSite } from './buildings.mjs';
import { siegePoints, OCCUPATION_PER_DAMAGE, TICK_MS, worldDistance } from './rules.mjs';
import { dispatchQuote, FIELD_RADIUS, territoryOwner } from './territory.mjs';
import { affordableSend, cityFire, sendCount } from './ai-field.mjs';
import { preference } from './ai-random.mjs';

// Opportunity cost of taking a site with no soldiers present or inbound.
export function settlementCost(ctx, site) {
  const v = ctx.values, forecast = ctx.budget.forecast();
  const income = cashOutput(buildingSpec(site,ctx.s)) * v.expectedEfficiency(site,v.horizon);
  const burden = Math.max(0,ctx.budget.nextFee(site) - income);
  const freeFlow = forecast.flow;
  const shortfall = Math.min(burden, Math.max(0, v.spendingRate - freeFlow + burden));
  const objective = site === ctx.waypoint || ctx.strategic(site);
  const newRoute = ctx.gateway[site.id] > 0;
  // Leave enough working cash for marches and scheduled salvos. Credit a
  // stockpile for the part of that bill that recurring income cannot cover.
  const workingFlow = freeFlow - v.campaignRate;
  const canCarry = workingFlow >= burden || forecast.endCash >=
    v.reserve + (v.campaignRate + burden) * v.horizon;
  const resource = v.depositValue(site) + ctx.supplyStake[site.id] * v.cashWeight;
  // A specific offensive waypoint can be worth taking at a loss. Opening an
  // unused approach is less urgent when we cannot finance the next march.
  const unavailable = burden > 0 && !canCarry && !objective &&
    resource <= (burden - workingFlow) * v.horizon * v.cashWeight;
  if (unavailable) return Infinity;
  return shortfall * v.horizon * v.cashWeight * (objective || newRoute ? .25 : 1);
}

// Compare neutral sites by what owning and developing them would produce.
export function expansion(ctx, propose) {
  const { s, player, values: v, row } = ctx;
  // An undeveloped site only adds the options we cannot already exercise
  // on safe, owned land. Do not credit the same unbuilt facility on every march.
  const available = new Map();
  for (const [kind,b] of v.designs) {
    let best = 0;
    for (const h of ctx.home) if (!h.building && h.phase === 'idle' && fitsSite(h,b))
      best = Math.max(best, v.projectGain(h,b,buildingSpec(h,s),b.cost));
    available.set(kind,best);
  }
  for (const n of s.nodes) {
    if (n.owner !== null || n.troops[player] || ctx.traffic[n.id].some(f => f.player === player)) continue;
    const old = buildingSpec(n,s), fee = ctx.budget.nextFee(n);
    const holding = v.projectGain(n,old,null,0,fee);
    let opportunity = 0;
    for (const [kind,b] of v.designs) {
      if (kind === n.building || !fitsSite(n,b) || !designAvailable(s,player,kind)) continue;
      const delay = ctx.budget.fundingDelay(b.cost);
      if (delay > v.horizon * 0.5) continue;
      const gain = v.projectGain(n,b,old,b.cost,0,delay) - available.get(kind);
      opportunity = Math.max(opportunity,gain);
    }
    const income = holding + opportunity * 0.72;
    const rivalArrival = Math.min(Infinity,...ctx.rivals.filter(r => r.troops[r.owner] > 0).map(r => ctx.travel[r.id][n.id]));
    const tactical = (n.resource === 'horses' ? v.depositValue(n) : 0) +
      ctx.supplyStake[n.id] * v.cashWeight + Math.min(12,ctx.gateway[n.id] * 4);
    for (const from of ctx.home) {
      const eta = ctx.travel[from.id][n.id];
      if (!Number.isFinite(eta) || ctx.spare[from.id] <= 0) continue;
      const hostile = ctx.opposition(ctx.at(n, eta));
      const pace = 0.75 + 0.5 * preference(s.seed, player, 'occupation pace ' + n.id);
      const power = Math.max(0.01, ctx.soldier.power * OCCUPATION_PER_DAMAGE);
      const timeBudget = v.horizon * (row.land <= 1 ? 0.12 : 0.18) * pace;
      const force = Math.max(1, Math.ceil(siegePoints(n) / (timeBudget * power) + hostile * 1.4));
      // Compare a cheap claim with sending its repair and holding force on
      // the first march. This matters most for contested deposits and passes.
      const frontier = Number.isFinite(rivalArrival) && rivalArrival <= eta + timeBudget * 1000 / TICK_MS;
      const crew = Math.ceil(n.maxCapture / Math.max(1,v.horizon * 0.1));
      const desired = Math.ceil(Math.max(force * (frontier ? 1.8 : 1.35),
        frontier ? ctx.pressure[n.id] * 0.65 : 0, opportunity > 0 ? crew + force : 0));
      const columns = new Set([Math.min(force,ctx.spare[from.id]),
        Math.min(desired, Math.ceil(ctx.spare[from.id] * 0.65))]);
      for (const size of columns) {
        const order = affordableSend(ctx, sendCount(from, player, n, size));
        if (!order) continue;
        const {count, cost} = dispatchQuote(s, player, from, n, order.percent);
        if (count <= hostile) continue;
        const time = eta * TICK_MS / 1000 + siegePoints(n) / ((count - hostile) * power);
        const risk = Math.max(0, ctx.pressure[n.id] - count) * 0.5;
        const contested = Math.min(1, (time * 1000 / TICK_MS) / Math.max(1,rivalArrival)) *
          Math.max(0, 1 - rivalArrival * TICK_MS / 1000 / (v.horizon * 0.5));
        const denial = contested * (Math.max(0,v.outputValue(n,old)) + tactical);
        const repairs = Math.min(crew,count - hostile) / Math.max(1,crew);
        const gain = (income + tactical + denial) * Math.max(0, 1 - time / v.horizon) -
          cost * v.cashWeight - risk + repairs * Math.min(12,opportunity * 0.28) -
          Math.max(0,count - force) * (frontier ? 0.06 : 0.22);
        if (gain > 0) propose(45 + 78 * Math.log1p(gain / 48), order);
      }
    }
  }
}

// Losing this city must leave a legal connection between its friendly neighbours.
// Search only the marches allowed by the terrain.
function isRelay(ctx, site) {
  const neighbours = ctx.home.filter(n => n !== site && Number.isFinite(ctx.travel[n.id][site.id]));
  if (neighbours.length < 2) return false;
  const seen = new Set([neighbours[0]]);
  for (const from of seen) for (const to of ctx.home)
    if (to !== site && !seen.has(to) && Number.isFinite(ctx.travel[from.id][to.id])) seen.add(to);
  return neighbours.some(n => !seen.has(n));
}

export function territoryOrders(ctx, propose) {
  const { s, player, values: v, row } = ctx;
  if (row.land <= 1 || row.goldRate > 0 || ctx.incomePlan) return;
  const {flow,endCash} = ctx.budget.forecast();
  if (flow >= 0 || endCash > v.reserve || row.gold > v.reserve + v.fund) return;
  for (const n of ctx.home) {
    if (n.phase !== 'idle' || ctx.strategic(n) || ctx.gateway[n.id] || ctx.traffic[n.id].length) continue;
    const fee = v.releaseSaving(n), spec = buildingSpec(n,s);
    // Price the actual cash shortfall. Shedding a plot to eliminate a
    // 0.02/s deficit is worth at most 0.02/s of emergency relief.
    const relief = Math.min(fee,-flow) * v.horizon * v.cashWeight;
    const keep = v.worth(n,spec) + v.depositValue(n) + n.turretReady.length * v.fund * v.cashWeight;
    // A weakly held frontier can be a cheap forward base for a nearby rival.
    // Price the troops they can project here while the plot is still neutral.
    const pressure = ctx.pressure[n.id], barrier = siegePoints(n);
    const pace = pressure * ctx.soldier.power * OCCUPATION_PER_DAMAGE;
    const exposed = pace > 0 ? Math.max(0, 1 - barrier / (pace * v.horizon)) : 0;
    const denial = Math.min(pressure,row.army) * exposed * v.armyWeight;
    const gain = relief - keep - denial;
    if (!(gain > 0) || isRelay(ctx,n)) continue;
    if (!n.satellite && ctx.home.some(t => t.satellite && !t.isolated &&
      worldDistance(s,t,n) <= FIELD_RADIUS && territoryOwner(s,t,n.id) !== player)) continue;
    const score = 54 + Math.min(50, gain);
    if (!n.troops[player]) {
      propose(score, {type:'abandon',node:n.id});
      continue;
    }
    const havens = ctx.home.filter(h => h !== n && h.phase === 'idle' && Number.isFinite(ctx.travel[n.id][h.id]))
      .sort((a,b) => ctx.travel[n.id][a.id] - ctx.travel[n.id][b.id]);
    for (const to of havens) {
      const count = n.troops[player], cost = dispatchQuote(s,player,n,to,100).cost;
      if (cost > row.gold || cost * v.cashWeight >= gain) break;
      if (ctx.movement.directLoss(n,to,count) > 0) continue;
      propose(score - cost * v.cashWeight, {type:'send',from:n.id,to:to.id,percent:100});
      break;
    }
  }
}

// Use every reachable occupied site as a possible relay. The first order is
// always a real, legal march. Re-evaluate once the next landing becomes visible.
const relayCache = new WeakMap();
function routes(ctx, target) {
  // These times depend on terrain, relay delay and the available sites, not on ownership.
  let cache = relayCache.get(ctx.travel);
  if (cache?.length !== ctx.travel.length) {
    cache = { length: ctx.travel.length, routes: new Map() };
    relayCache.set(ctx.travel, cache);
  }
  const key = target.id + '/' + ctx.level.interval;
  if (cache.routes.has(key)) return cache.routes.get(key);
  const distance = ctx.travel.map(row => row[target.id]);
  const next = distance.map((d, id) => id !== target.id && Number.isFinite(d) ? target.id : null);
  const done = new Set();
  for (;;) {
    let via;
    for (const n of ctx.s.nodes)
      if (!done.has(n.id) && Number.isFinite(distance[n.id]) && (!via || distance[n.id] < distance[via.id])) via = n;
    if (!via) break;
    done.add(via.id);
    for (const n of ctx.s.nodes) {
      const time = ctx.travel[n.id][via.id] + distance[via.id] + ctx.level.interval;
      if (time < distance[n.id]) { distance[n.id] = time; next[n.id] = via.id; }
    }
  }
  const result = { distance, next };
  cache.routes.set(key, result);
  return result;
}

export function pursuit(ctx, propose) {
  const { s, player, rows, row, values: v } = ctx;
  for (const rival of rows) {
    if (rival.id === player || rival.eliminatedAt != null) continue;
    const superior = row.army > rival.army * 1.8 && row.land >= rival.land;
    const vulnerable = superior || !rival.land || !rival.army || (rival.land <= 2 && rival.army < row.army * 0.6);
    if (!vulnerable) continue;
    for (const target of s.nodes) {
      const dest = target.owner === rival.id;
      const fleeing = target.troops[rival.id] + ctx.traffic[target.id].filter(f => f.player === rival.id).reduce((sum, f) => sum + f.count, 0);
      if (!dest && (!fleeing || (rival.land && target.owner !== player))) continue;
      // If our single landed column already has the combat and siege in hand, leave it there.
      const path = routes(ctx, target);
      for (const n of s.nodes) {
        if (n === target || !n.troops[player] || path.next[n.id] == null) continue;
        const hop = s.nodes[path.next[n.id]];
        const enemy = ctx.opposition(ctx.at(target, Math.min(path.distance[n.id] + 18, 180)));
        const ourEffective = ctx.at(target, path.distance[n.id] + 18)[player];
        const guns = dest ? cityFire(s, target, player) : 0;
        const hp = ctx.soldier.hp, power = Math.max(0.01, ctx.soldier.power);
        const barrier = dest ? siegePoints(target) / (power * OCCUPATION_PER_DAMAGE) : 0;
        const counter = dest && rival.land > 1 ? ctx.counterforce[target.id]*.72 : 0;
        const necessary = Math.max(1, Math.ceil(Math.sqrt(enemy * enemy + counter*counter + 2 * guns * (enemy * hp / power + barrier)) * 1.22),
          dest ? Math.ceil(barrier / (v.horizon * 0.22)) : 0);
        if (ourEffective >= necessary) continue;
        if (hop !== target && ctx.traffic[hop.id].some(f => f.player === player)) continue;
        const holding = n.owner !== player && row.land && rival.land && n.phase !== 'idle';
        const defending = n.owner === player && row.land > 1 && (ctx.traffic[n.id].some(f => f.player !== player) ||
          rival.land > 1 && ctx.strategic(n));
        const lastCity = dest && rival.land === 1 && hop === target;
        const recovering = n.owner === player && n.capturedAt != null && n.capture > 0 &&
          (n.building || n.resource) && rival.land && !lastCity;
        const free = holding || defending ? ctx.spare[n.id] : recovering ?
          Math.max(ctx.spare[n.id], Math.floor(n.troops[player] * .65)) : n.troops[player];
        if (free <= 0) continue;
        const relief = dest && superior ? ctx.pressure[target.id] * 0.55 : 0;
        const column = Math.max((necessary - ourEffective + relief) * 1.4, superior && dest ? free * 0.52 : 1);
        const order = affordableSend(ctx, sendCount(n, player, hop, Math.min(free, Math.ceil(column))));
        if (!order) continue;
        const quote = dispatchQuote(s, player, n, hop, order.percent);
        // Pursue with troops already committed. A siege needing a second
        // origin is evaluated in campaigns and breach with that order's fare.
        if (ourEffective + quote.count < necessary * 0.85) continue;
        // A relay march supports a later operation. It has not intercepted
        // any fugitives or removed an enemy producer yet.
        const direct = hop === target;
        const crossing = direct ? ctx.movement.directLoss(n,target,quote.count) : 0;
        const landed = quote.count - crossing;
        const decisive = direct && ourEffective + landed >= necessary && landed > 0;
        const fraction = Math.min(1, landed / Math.max(1,necessary - ourEffective));
        const imminent = Math.max(fleeing / Math.max(1, rival.army), dest ? 1 / Math.max(1, rival.land) : 0);
        const support = hop === target ? [] : undefined;
        // An army lead does not make every satellite a knockout blow. Let
        // a sweeping attack compete on the income and route it really denies.
        const offensive = rival.land === 1 ? 126 : 89 +
          (target === ctx.waypoint ? 12 : 0) + Math.min(12,ctx.supplyStake[target.id]*.4);
        const score = (!rival.land ? 147 : superior ? offensive : rival.army ? 95 : 115) + 15 * imminent + (decisive ? 16 * fraction : -12) +
          (dest ? Math.min(18, v.outputValue(target, buildingSpec(target,s)) * 0.25) : 0) -
          Math.max(0, necessary - ourEffective - quote.count) * 1.4 - path.distance[n.id] * 0.13 - quote.cost * v.cashWeight -
          (hop === target ? 0 : Math.min(24, (path.distance[n.id] - ctx.travel[n.id][hop.id]) * 0.28));
        propose(score, order, support, rival, target);
      }
    }
  }
  if (row.land) return;
  for (const n of s.nodes) {
    if (!n.troops[player]) continue;
    // Keep a field army on a winnable siege. If doomed, flee to an affordable
    // site with no hostile fire and resume normal production after capture.
    const hostile = ctx.opposition(ctx.at(n, 45));
    const gun = cityFire(s,n,player), friendly = ctx.forces[n.id][player];
    const siege = siegePoints(n) / Math.max(0.01, friendly * ctx.soldier.power * OCCUPATION_PER_DAMAGE);
    if (friendly > hostile + gun * siege) continue;
    for (const to of s.nodes) {
      if (to === n || !Number.isFinite(ctx.travel[n.id][to.id]) || cityFire(s,to,player) > 0) continue;
      const order = affordableSend(ctx, { type: 'send', from: n.id, to: to.id, percent: 100 });
      if (!order) continue;
      const rival = ctx.opposition(ctx.at(to,ctx.travel[n.id][to.id]));
      if (rival >= n.troops[player] * order.percent / 100) continue;
      propose(139 + Math.min(12, v.outputValue(to, buildingSpec(to,s)) * 0.2) - ctx.travel[n.id][to.id] * 0.25 -
        siegePoints(to) / Math.max(1, friendly) - rival, order);
    }
  }
}
