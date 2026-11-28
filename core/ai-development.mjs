import { routeBlocker } from './geography.mjs';
import { departureDelay, WORLD_ASPECT } from './ranged.mjs';
import { FIELD_RADIUS, ISOLATION_DAMAGE, marchPrice, placementIssue, SATELLITE_COST, territoryOwner } from './territory.mjs';
import { buildingSpec, turretLimit } from './buildings.mjs';
import { BASE_REPAIR_PER_SECOND, improvement, OCCUPATION_PER_DAMAGE, siegePoints, TICK_MS, travelTicks, worldDistance } from './rules.mjs';
import { fortMarketOption, incomeRecoveryBenefit, offerProject, passingColumnValue, upgradePotential } from './ai-investment.mjs';
import { cashOutput, designAvailable } from './ai-value.mjs';
import { cityFire } from './ai-field.mjs';
import { advancedDefenseGain } from './ai-readiness.mjs';

export function fortify(ctx, propose) {
  const { s, player, home, traffic, pressure } = ctx;
  for (const n of home) {
    const inbound = traffic[n.id].reduce((sum, f) => sum + (f.player !== player ? f.count : 0), 0);
    // Between waves, spend only if a reachable enemy column could actually
    // breach the existing garrison and guns. Ready soldiers can sortie,
    // so count just the local reserve the campaign intends to leave here.
    if (!inbound) {
      const guards = Math.min(ctx.at(n, 30)[player], ctx.guardGoal[n.id]);
      const fire = cityFire(s,n);
      const power = Math.max(0.01,ctx.soldier.power);
      const resistance = Math.sqrt(guards ** 2 + 2 * fire * (guards * ctx.soldier.hp / power +
        siegePoints(n) / (power * OCCUPATION_PER_DAMAGE)));
      if (pressure[n.id] < resistance + 3) continue;
    }
    for (const item of ['wall', 'turret']) {
      const { count, cost, reason } = improvement(s, player, n.id, item);
      if (reason) continue;
      if (inbound) {
        const contact = Math.min(...traffic[n.id].filter((f) => f.player !== player).map((f) => f.eta));
        const waiting = ctx.at(n, contact + 14)[player];
        if (waiting > inbound * 1.15) continue;
        if (
          item === 'wall' &&
          !cityFire(s, n) &&
          !waiting &&
          !home.some(
            (h) => h !== n && ctx.spare[h.id] >= inbound * 0.65 && ctx.travel[h.id][n.id] < contact + 100,
          )
        )
          continue;
      }
      if (!inbound && ctx.cashFlow <= 0 && ctx.row.gold < ctx.values.reserve + ctx.values.fund) continue;
      if (
        inbound < Math.max(12, n.troops[player]) &&
        s.players[player].gold - cost < ctx.values.reserve
      )
        continue;
      if (!inbound && (pressure[n.id] < 8 || !ctx.strategic(n))) continue;
      if (!inbound && s.players[player].gold - cost < ctx.values.reserve) continue;
      const advanced = item === 'wall' ? count === 1 : count === turretLimit(n.building,n.satellite);
      const additional = advanced ? advancedDefenseGain(ctx,n,item) * ctx.values.armyWeight : 0;
      const priority = (item === 'turret' && !count ? 44 : 29) + Math.min(27, pressure[n.id]) +
        Math.min(35, inbound) + Math.min(12, ctx.values.outputValue(n, buildingSpec(n,s)) * 0.12) -
        (item === 'turret' && !advanced ? 5 * count : 0) + Math.min(50,additional*2.5) - cost * ctx.values.cashWeight * 0.15;
      propose(priority, { type: 'improve', node: n.id, item, existing: count });
    }
  }
}

// Legal pockets change when land or ownership changes. Cache geometry only;
// money, armies, coverage and the value of a facility are evaluated live.
const plots = new WeakMap();
const offsets = [];
for (const [radius, steps, shift] of [[0.22,12,0], [FIELD_RADIUS * 0.91,32,0.5], [0.18,24,0.5], [0.265,32,0.25]]) {
  for (let i = 0; i < steps; i++) {
    const angle = 2 * Math.PI * (i + shift) / steps;
    const dx = Math.cos(angle) * radius, dy = Math.sin(angle) * radius;
    offsets.push({dx,dy,cell:Math.round(dx / 0.11) + '/' + Math.round(dy / 0.11)});
  }
}
export function settlementPockets(ctx) {
  const { s, player } = ctx;
  const layout = s.nodes.map(n => [n.x,n.y,n.owner,n.satellite ? 1 : 0].join(',')).join('/');
  let cached = plots.get(s);
  if (!cached) {
    cached = {anchors:new Map(), seats:new Map()};
    plots.set(s,cached);
  }
  if (cached.layout !== layout) {
    cached.layout = layout;
    cached.seats.clear();
  }
  if (cached.seats.has(player)) return cached.seats.get(player);
  const options = [];
  for (const center of ctx.home.filter(n => !n.satellite)) {
    // Only nearby flags or new town footprints can change this anchor's legal
    // plots. Preserve both passability and destination lookups across distant captures.
    const neighborhood = s.nodes.filter(n => worldDistance(s,n,center) < 2 * FIELD_RADIUS)
      .map(n => [n.x,n.y,n.satellite ? 'town' : n.owner].join(',')).join('/');
    let anchor = cached.anchors.get(center.id);
    if (anchor?.neighborhood !== neighborhood) {
      anchor = {neighborhood, plots:[]};
      cached.anchors.set(center.id,anchor);
      for (const {dx,dy,cell} of offsets) {
        const point = {x:center.x + dx / (WORLD_ASPECT * s.distanceScale.x), y:center.y + dy / s.distanceScale.y};
        if (placementIssue(s,player,point)) continue;
        anchor.plots.push({center:center.id, point, cell, reachable:!routeBlocker(s.mapId,center,point),
          firstLeg:travelTicks(s,center,point), exits:new Map()});
      }
    }
    const sectors = new Map();
    const nearbyRivals = ctx.rivals.filter(n => worldDistance(s,n,center) < 1 + FIELD_RADIUS);
    for (const plot of anchor.plots) {
      let enemyDistance = 1;
      plot.border = [];
      for (const rival of nearbyRivals) {
        const distance = worldDistance(s,rival,plot.point);
        enemyDistance = Math.min(enemyDistance,distance);
        if (distance < 2 * FIELD_RADIUS) plot.border.push({id:rival.id,distance});
      }
      // Once outside the immediate frontier a longer detour buys no extra
      // security. Prefer the plot we can actually reinforce from this town.
      plot.safety = Math.min(0.65,enemyDistance) + (plot.reachable ? 0.15 : 0) - plot.firstLeg * 0.004;
      plot.enemyDistance = enemyDistance;
      plot.supporters = undefined;
      plot.facility = false;
      // Nearby plots cover similar marching lanes. Keep the safest per patch
      // for facilities, but examine every legal exit for narrow bridges.
      if (!sectors.has(plot.cell) || sectors.get(plot.cell).safety < plot.safety) sectors.set(plot.cell,plot);
      options.push(plot);
    }
    for (const plot of sectors.values()) plot.facility = true;
  }
  cached.seats.set(player,options);
  return options;
}

function roadTime(state,plot,destination) {
  if (!plot.exits.has(destination.id)) plot.exits.set(destination.id,
    routeBlocker(state.mapId,plot.point,destination) ? Infinity : travelTicks(state,plot.point,destination));
  return plot.exits.get(destination.id);
}

// A new landing can shorten a supply route around a mountain or river.
// Compare with the best existing friendly relays, on real passable segments.
function relayValue(ctx, pockets) {
  const target = ctx.focus;
  if (!target) return pockets.map(() => 0);
  const {s,values:v} = ctx;
  const costs = ctx.relayTimes(target);
  return pockets.map(plot => {
    const {point,center,reachable,firstLeg} = plot;
    // With an open direct road, adding a stop cannot shorten the march.
    const troops = ctx.spare[center];
    if (!reachable || !troops || Number.isFinite(ctx.travel[center][target.id])) return 0;
    const existing = Math.min(costs[center],v.horizon * 1000 / TICK_MS);
    const onward = roadTime(s,plot,target);
    const transfer = firstLeg + ctx.level.interval + departureDelay(troops - 1);
    if (transfer + onward >= existing) return 0;
    const firstBill = SATELLITE_COST + marchPrice(s,ctx.player,s.nodes[center],point,troops);
    const secondBill = firstBill + marchPrice(s,ctx.player,point,target,troops);
    const departure = ctx.budget.fundingDelay(firstBill) * 1000 / TICK_MS;
    const funded = ctx.budget.fundingDelay(secondBill) * 1000 / TICK_MS;
    const crossing = Math.max(departure + transfer,funded) + onward;
    const fraction = Math.max(0,1 - crossing / Math.max(1,existing));
    return fraction * troops * v.armyWeight;
  });
}

// Land and its facility are two separate orders. Prepay the site only when
// an upcoming income pulse can finish the project and still fund a relief march.
function settlementSchedule(ctx, spec, fee) {
  const cost = SATELLITE_COST + spec.cost;
  const wait = ctx.budget.fundingDelay(cost);
  const turn = ctx.level.interval * TICK_MS / 1000;
  if (!Number.isFinite(wait)) return {start:wait, ready:wait};
  if (!wait) return {start:0, ready:turn};
  const reserve = ctx.values.reserve;
  const safeCash = ctx.row.gold - SATELLITE_COST >= reserve;
  const funded = ctx.budget.fundingDelay(cost + Math.ceil(wait * fee) + reserve);
  // Beyond the next income cycle the treasury can still be needed elsewhere.
  const nextIncome = ctx.budget.forecast().balances[1]?.seconds ?? 0;
  if (safeCash && funded <= Math.max(turn,nextIncome) && funded < ctx.values.horizon * .25)
    return {start:0, ready:Math.max(turn,funded)};
  return {start:wait, ready:wait + turn};
}

// A contested empty plot cannot start construction. If the enemy can reach
// it before the building payday, check whether our spare force can get there
// first without spending the coins needed to start the facility.
function exposedBeforePayday(ctx, plot, cost, ready) {
  const {s,player} = ctx;
  const ticks = ready * 1000 / TICK_MS;
  const guards = [];
  const raiders = [];
  for (const n of s.nodes) {
    const road = roadTime(s,plot,n);
    if (road > ticks) continue;
    const defenders = ctx.spare[n.id];
    if (defenders > 0) guards.push({n,road,count:defenders});
    for (const p of s.players) {
      const count = n.troops[p.id];
      if (p.id === player || !count || p.gold < marchPrice(s,p.id,n,plot.point,1)) continue;
      // Even a smaller first wave can interrupt construction before the
      // rest of the column arrives.
      raiders.push({road,count});
    }
  }
  return raiders.some(({road,count}) => !guards.some(g => g.road <= road && g.count >= count &&
    ctx.budget.fundingDelay(cost + marchPrice(s,player,g.n,plot.point,count)) <= ready));
}

export function satelliteSites(ctx, propose, save) {
  const { s, player, home, values:v } = ctx;
  const missileThreat = ctx.rivals.some(n => buildingSpec(n,s).missile);
  const facilities = v.designs.filter(([kind,b]) => b.satelliteOnly &&
    (!b.shield || missileThreat) && designAvailable(s,player,kind) &&
    ctx.budget.fundingDelay(SATELLITE_COST+b.cost) < v.horizon * 0.5);
  const readyToMarch = ctx.focus && ctx.row.gold >= SATELLITE_COST && home.some(n =>
    !n.satellite && ctx.spare[n.id] && !Number.isFinite(ctx.travel[n.id][ctx.focus.id]));
  if (!facilities.length && !readyToMarch) return;
  const empty = home.filter(n => n.satellite && !n.building && !n.isolated && n.phase === 'idle');
  const pockets = settlementPockets(ctx).filter(p => s.nodes[p.center].phase === 'idle');
  if (!pockets.length) return;
  const relays = relayValue(ctx,pockets);
  const fee = ctx.budget.nextFee({satellite:true});
  // A passable staging post can pay for itself before a facility is affordable.
  // Once it exists, relayTimes includes it when considering another settlement.
  if (readyToMarch) {
    const best = relays.indexOf(Math.max(...relays));
    if (relays[best] > 0) {
      const gain = relays[best] - (SATELLITE_COST + fee * v.horizon) * v.cashWeight;
      offerProject(ctx,propose,save,{type:'found',...pockets[best].point},SATELLITE_COST,gain,0);
    }
  }
  const risk = new Map(), rescue = new Map();
  for (const center of home) {
    if (center.satellite) continue;
    const arrivals = ctx.at(center,45);
    const threat = Math.max(ctx.opposition(arrivals),ctx.pressure[center.id] * 0.65);
    const relief = Math.max(0,...home.filter(n => n !== center && ctx.travel[n.id][center.id] <= 45)
      .map(n => ctx.spare[n.id]));
    const guards = arrivals[player] + relief + cityFire(s,center) * 2;
    risk.set(center.id,threat ? Math.max(0,1 - guards / threat) : 0);
    rescue.set(center.id,ctx.spare[center.id] + relief);
  }
  // A stable native anchor does not by itself protect an undefended town
  // on the enemy side of a ridge. Check nearby raiders on passable roads.
  const gunsPlanned = facilities.some(([,b]) => b.intercept || b.shield || b.field);
  // A protected workshop and a gun overlooking a column can occupy opposite
  // edges of the same patch. A gun must examine the firing positions too.
  const raidRisk = pockets.map((p,i) => {
    if (!p.facility && !relays[i] && !gunsPlanned) return 0;
    let raid = 0;
    for (const {id,distance} of p.border) {
      const rival = s.nodes[id];
      const column = rival.troops[rival.owner] * 0.6;
      if (!column || rival.phase !== 'idle') continue;
      const help = p.reachable ? rescue.get(p.center) : 0;
      if (help >= column || !Number.isFinite(roadTime(s,p,rival))) continue;
      raid = Math.max(raid,(1 - help / column) * (1 - distance / (2 * FIELD_RADIUS)));
    }
    return raid;
  });
  for (const [kind,spec] of facilities) {
    const cost = SATELLITE_COST + spec.cost;
    const {start,ready} = settlementSchedule(ctx,spec,fee);
    let best, bestValue = -Infinity, transit = 0, exposure = 0;
    // An isolated gun still covers the road until the satellite decays.
    // Civil production declines along with the remaining site points.
    const lifetime = spec.capture / Math.max(0.01,ISOLATION_DAMAGE - BASE_REPAIR_PER_SECOND);
    const horizon = spec.intercept ? v.horizon : v.investmentHorizon;
    const operating = Math.min(horizon,lifetime);
    const lostWork = 1 - operating / horizon * (spec.intercept ? 1 : 1 - operating / (2 * lifetime));

    for (const [i,pocket] of pockets.entries()) {
      if (!pocket.facility && !relays[i] && !spec.intercept && !spec.shield && !spec.field) continue;
      let loss = risk.get(pocket.center);
      if (loss) {
        pocket.backed ??= territoryOwner(s,pocket.point,pocket.center) === player;
        loss = pocket.backed ? 0 : loss * lostWork;
      }
      loss = Math.max(loss,raidRisk[i]);
      const coverage = spec.intercept ? v.laneCoverage(pocket.point,spec.intercept,ready * 1000 / TICK_MS,s.nodes[pocket.center]) * v.armyWeight :
        spec.shield ? v.shieldProtection(pocket.point,spec.shield,ready * 1000 / TICK_MS).total * v.armyWeight :
        spec.field ? v.defenseValue(pocket.point,spec,ready) : 0;
      if ((spec.shield || spec.field) && !coverage) continue;
      // A frontier position must cover traffic or connect a real supply route.
      // A cut-off recruiting post cannot deliver its recruits to our native army.
      if (spec.intercept && !pocket.reachable && !coverage && !relays[i]) continue;
      const neighbor = pocket.facility && (spec.goldTicks || spec.researchTicks) ?
        v.civilianSupport(pocket.town ??= {...pocket.point,satellite:true},pocket) : 0;
      const value = pocket.safety + 1.5*neighbor + (relays[i] + coverage) * (1-loss) - loss * cost * v.cashWeight;
      if (value > bestValue) { best = pocket; bestValue = value; transit = relays[i]; exposure = loss; }
    }
    if (!best) continue;
    const projection = { ...best.point, satellite:true, building:kind, level:1, owner:null, maxCapture:spec.capture };
    let gain = transit + v.projectGain(projection,spec,null,cost,fee,ready) + fortMarketOption(ctx,projection,spec,ready) +
      upgradePotential(ctx,projection,spec,cost,ctx.cashFlow + cashOutput(spec) - fee,ready);
    gain -= exposure * Math.max(0,gain + cost * v.cashWeight);
    // An existing empty plot owns the same option to upgrade the facility.
    const buildDelay = ctx.budget.fundingDelay(spec.cost);
    if (empty.some(n => {
      const here = v.projectGain(n,spec,buildingSpec(n,s),spec.cost,0,buildDelay) + fortMarketOption(ctx,n,spec,buildDelay) +
        upgradePotential(ctx,{...n,building:kind},spec,spec.cost,ctx.cashFlow + cashOutput(spec),buildDelay);
      if (here >= gain) return true;
      // A sound, safe vacant plot can start the same civilian business now.
      // Buy another location first only if it contributes something different.
      const guards = n.troops[player] + Math.max(0,...home.filter(h => h !== n && ctx.travel[h.id][n.id] <= 45)
        .map(h => ctx.spare[h.id]));
      return here > 0 && !transit && !spec.intercept && !spec.shield && !spec.field && ctx.pressure[n.id] <= guards &&
        !ctx.traffic[n.id].some(f => f.player !== player) && v.expectedEfficiency(n,v.horizon) >= 0.9;
    })) continue;
    const order = {type:'found',...best.point};
    const income = Math.max(0,cashOutput(spec) - fee) * (1 - exposure);
    const need = Math.max(0,v.spendingRate - ctx.budget.forecast().flow);
    const benefit = incomeRecoveryBenefit(ctx,cost,ready,income);
    if (gain > 0 && benefit > (ctx.incomePlan?.benefit ?? 0))
      ctx.incomePlan = {order,cost,benefit,delay:ready,income};
    // Compare the operating income with the same cash shortfall used to
    // assess a market on a native plot. The quoted gain already includes land.
    const quoted = start === 0 && ctx.row.gold < cost ? SATELLITE_COST : cost;
    const exposed = start === 0 && ctx.row.gold < cost && exposedBeforePayday(ctx,best,cost,ready);
    const interception = spec.shield ? v.timelyInterception(best.point,spec.shield,ready * 1000 / TICK_MS) : 0;
    const crossing = passingColumnValue(ctx,projection,spec,cost,ready) * (1-exposure);
    offerProject(ctx,propose,save,order,exposed ? cost : quoted,gain,exposed ? ready : start,
      interception * v.armyWeight + crossing + Math.min(Math.max(0,gain), Math.min(need,income) * v.horizon * v.cashWeight));
  }
}
