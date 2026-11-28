// Values are expressed in expected soldiers over a short planning horizon.
// Production, construction, upkeep and weapon effects come from the same tables
// as the authority. Only strategic preferences and the lookahead are AI parameters.
import { cityFire } from './ai-field.mjs';
import { routeBlocker } from './geography.mjs';
import { coveringStations, missileLane } from './ai-artillery.mjs';
import { laneFieldTiming } from './ai-movement.mjs';
import { reinforcementRoutes } from './ai-satellite-defense.mjs';
import { researchPlanner } from './ai-research.mjs';
import { fieldOpportunity, fundedFieldValue, strategicPlanner } from './ai-advanced-works.mjs';
import { technologyForBuilding, hasTechnology } from './technology.mjs';
import { batteryPlanner } from './ai-batteries.mjs';
import { productiveSeconds, sitePointRate } from './ai-economy.mjs';
import { buildingSpec, fitsSite, maxLevel } from './buildings.mjs';
import { landShare, upkeepChange, productionPercent } from './economy.mjs';
import { dispatchQuote, marchPrice, FIELD_RADIUS, ISOLATION_DAMAGE, territoryOwner } from './territory.mjs';
import { blastBudget, departureDelay, routeDistance, WORLD_ASPECT } from './ranged.mjs';
import { BASE_REPAIR_PER_SECOND, REPAIR_PER_GUARD, OCCUPATION_PER_DAMAGE, SOLDIER, TICK_MS, missileRestriction, siegePoints, worldDistance } from './rules.mjs';
import { preference } from './ai-random.mjs';

const perSecond = 1000 / TICK_MS;
const limit = (value, min, max) => Math.min(max, Math.max(min, value));
export const cashOutput = spec => (spec.goldTicks ? spec.gold * perSecond / spec.goldTicks : 0) - (spec.incomeDiversion ?? 0);
export const recruits = spec => spec.troopTicks ? perSecond / spec.troopTicks : 0;
const research = spec => spec.researchTicks ? perSecond / spec.researchTicks : 0;

export function designAvailable(state, player, kind) {
  const tech = technologyForBuilding(state,kind);
  return !tech || hasTechnology(state,player,tech);
}

export function planningHorizon(seed, player) {
  return 52 * (0.84 + 0.32 * preference(seed, player, 'investment horizon'));
}

export function strategicValues(ctx) {
  const { s, row, player, table, home, rows, rivals } = ctx;
  const designs = Object.entries(table).filter(([, b]) => Number.isFinite(b.cost));
  const builders = designs.filter(([, b]) => recruits(b) > 0);
  const markets = designs.filter(([, b]) => cashOutput(b) > 0);
  const lockedGuns = designs.filter(([kind,b]) => b.missile && !designAvailable(s,player,kind));
  const other = rows.filter(r => r.id !== player);
  const enemyArmy = Math.max(1, ...other.map(r => r.army));
  const hostileHP = Math.max(1, ...other.filter(r => r.army || r.land).map(r => (r.soldier ?? SOLDIER).hp));
  const median = list => list.length ? list.sort((a,b) => a-b)[Math.floor(list.length / 2)] : 0;
  const horizon = planningHorizon(s.seed,player);
  const armyWeight = limit(Math.sqrt(enemyArmy / Math.max(1, row.army)), 0.75, 1.55);
  const reserve = Math.max(1, ...home.filter(n => n.troops[player]).map(n => {
    const routes = s.nodes.filter(t => t !== n && Number.isFinite(ctx.travel[n.id][t.id]));
    return median(routes.map(t => dispatchQuote(s, player, n, t, 50).cost));
  }));
  const batteryBill = home.reduce((sum, n) => {
    const w = buildingSpec(n, s).missile;
    return sum + (w && n.missileTarget != null ? w.cost * perSecond / w.interval : 0);
  }, 0);
  const fund = median(designs.filter(([kind,b]) => !(b.field || b.strategic) ||
    designAvailable(s,player,kind)).map(([,b]) => b.cost)) || reserve;
  const demand = reserve + fund + horizon * batteryBill;
  const expectedCash = Math.max(0, row.gold + row.goldRate * horizon);
  const conversion = Math.max(0.1, ...builders.map(([, b]) => recruits(b) * horizon / Math.max(1, b.cost)));
  const fundingRatio = demand / Math.max(fund / 2, expectedCash);
  // Beyond the cost of the next investments and campaign, another coin
  // buys little. A wealthy seat can turn even a high-tier market into recruits.
  const cashWeight = limit(conversion * (0.025 + 1.85 * fundingRatio), 0.015, 3);
  const strategic = strategicPlanner(ctx,horizon,reserve,armyWeight,cashWeight);
  // A site pays for many campaigns. Budget for marches and successive projects
  // during that lifetime, without treating future income as cash we have now.
  const investmentHorizon = horizon * (1.85 + 0.35 * preference(s.seed, player, 'development'));
  const fieldArmies = Math.max(0,...other.map(r => r.army));
  const militaryDemand = Math.min(1,fieldArmies / Math.max(1,row.army + row.troopRate * horizon * 0.45));
  const recruitmentHorizon = horizon + militaryDemand * (investmentHorizon - horizon);
  const marchBudget = Math.max(reserve, ...s.fleets.filter(f => f.player === player)
    .map(f => marchPrice(s, player, s.nodes[f.from], s.nodes[f.to], f.units.length)));
  const buildingSlots = home.filter(n => n.phase === 'idle' && (!n.building || (n.level ?? 1) < maxLevel(n.building,s,player))).length;
  const marchSpending = marchBudget * 3 / horizon;
  const projectBudget = fund * (1 + Math.min(2, buildingSlots)) / horizon;
  const campaignRate = marchSpending + batteryBill;
  const spendingRate = campaignRate + projectBudget;
  const buffer = Math.max(1, fund + marchBudget);
  function purchasingPower(balance) {
    // A treasury short of the next investment or relief column has a higher
    // marginal value for cash. Beyond that, additional money has diminishing use.
    if (balance <= buffer) return balance * conversion;
    const stock = balance / buffer;
    const surplus = 0.72 * Math.log(stock) + 0.28 * 2 * (Math.sqrt(stock) - 1);
    return buffer * conversion * (1 + surplus);
  }
  function financeGain(deltaFlow, cost, delay, horizonScale, budget) {
    const duration = Math.max(0, investmentHorizon * horizonScale - delay);
    const flow = budget?.flow ?? row.goldRate;
    const balance = (budget?.cash ?? row.gold) + delay * flow;
    const baseline = flow - spendingRate;
    const difference = (t) => {
      const stock = balance + baseline * t;
      return purchasingPower(stock + deltaFlow * t - cost) - purchasingPower(stock);
    };
    return 0.10 * difference(0) + 0.20 * difference(duration / 2) + 0.70 * difference(duration);
  }
  const share = landShare(s);
  const nativeSaving = -upkeepChange(row,share,false,-1);
  const satelliteSaving = -upkeepChange(row,share,true,-1);
  const releaseSaving = n => n.satellite ? satelliteSaving : nativeSaving;
  const hostileBases = rivals.filter(n => buildingSpec(n, s).missile);
  const { batterySites, batteryValue } = batteryPlanner(ctx,horizon,reserve,armyWeight,cashWeight);
  // A lab cannot help before the next impact. Keep the value of saving the
  // threatened garrison available to immediate relief, evacuation or a shield.
  const threatenedSites = new Set(s.missiles.filter(m => m.player !== player && !m.cancelled &&
    m.impact > s.tick).map(m => m.to));
  for (const base of hostileBases) {
    const weapon = buildingSpec(base,s).missile;
    if (base.missileTarget != null && base.nextShotTick <= s.tick + ctx.level.interval &&
        rows[base.owner].gold >= weapon.cost) threatenedSites.add(base.missileTarget);
  }
  const urgentGuards = Math.max(0,...Array.from(threatenedSites,id => s.nodes[id].troops[player]));
  const missileValue = lockedGuns.reduce((best, [, b]) => {
    const siteValues = batterySites.filter(n => fitsSite(n,b)).map(n => {
      const old = buildingSpec(n,s);
      const displaced = recruits(old) * armyWeight + Math.max(0,cashOutput(old)) * cashWeight;
      return batteryValue(n,b) - displaced * horizon;
    });
    const purchase = (b.cost * cashWeight - financeGain(0,b.cost,0,1)) / 2;
    const payoff = Math.max(0,...siteValues) - purchase - urgentGuards * armyWeight;
    return Math.max(best,payoff);
  }, 0);
  // Compare the work produced over the investment period, including the time
  // a captured city spends repairing from zero with the expected garrison.
  const availableGuards = Math.max(0,...ctx.spare);
  function expectedEfficiency(n,duration) {
    if (n.id == null) return 1; // A newly founded satellite starts intact.
    if (n.owner === player) return productiveSeconds(n, sitePointRate(n,undefined,s), duration) / duration;
    const work = Math.max(0.01,ctx.soldier.power * OCCUPATION_PER_DAMAGE);
    const column = Math.min(availableGuards,Math.ceil(n.maxCapture / (8 * work)));
    const guards = Math.max(column,ctx.at(n,duration * perSecond,true)[player]);
    const loss = n.satellite && territoryOwner(s,n) !== player ? ISOLATION_DAMAGE : 0;
    const repair = (n.baseRepair ?? BASE_REPAIR_PER_SECOND) + guards * (n.guardRepair ?? REPAIR_PER_GUARD) - loss;
    if (repair <= 0) return 0;
    const seconds = Math.min(duration,n.maxCapture / repair);
    return seconds * repair / n.maxCapture * (1-seconds / (2*duration));
  }
  function outputValue(n, b, duration = horizon) {
    const current = buildingSpec(n, s);
    const mine = n.owner === player, efficiency = expectedEfficiency(n,horizon);
    const free = Math.max(0, row.capacity - row.army - (mine ? current.capacity : 0));
    const attrition = row.casualties / Math.max(horizon,s.tick / perSecond);
    const expectedLosses = Math.min(enemyArmy,row.army) * 0.28 + attrition * duration;
    const trained = Math.min(recruits(b) * duration * expectedEfficiency(n,duration), free + b.capacity + expectedLosses);
    const extraCapacity = Math.min(b.capacity, Math.max(0, row.troopRate * duration + expectedLosses - free));
    const existingRate = Math.max(0, (row.grossResearchRate ?? row.researchRate) - (mine && n.id != null ? research(current) * productionPercent(n) / 100 : 0));
    return trained * armyWeight + extraCapacity * 0.15 + cashOutput(b) * horizon * efficiency * cashWeight +
      science.researchBenefit(research(b) * efficiency, existingRate,n);
  }
  // A forecasted lane contributes only as many hits as the gun can land on
  // moving units during the crossing. Price the same lane before and after founding.
  const lanes = [];
  // A hostile relay may look empty immediately after sending its garrison.
  // Its largest visible assault identifies one destination for the next wave.
  const activeDestinations = new Map(), transfers = new Map();
  const forward = new Set(s.fleets.filter(f => f.player === player && s.nodes[f.to].owner !== player).map(f => f.from));
  const engaged = s.nodes.map(n => n.troops[player] > 0 || ctx.traffic[n.id].some(f => f.player === player));
  const fronts = s.nodes.filter(n => (n.owner === player && (!n.satellite || forward.has(n.id))) ||
    (n.owner !== player && (engaged[n.id] || n === ctx.waypoint && n.owner == null)));
  for (const f of s.fleets) {
    if (f.player === player) continue;
    const to = s.nodes[f.to];
    const contested = to.owner === player || engaged[to.id];
    if (contested && s.nodes[f.from].owner === f.player && f.count > (activeDestinations.get(f.from)?.count ?? 0))
      activeDestinations.set(f.from,{target:to,count:f.count});
    if (s.nodes[f.from].owner === f.player && to.owner === f.player && f.count > (transfers.get(f.from)?.count ?? 0))
      transfers.set(f.from,f);
    lanes.push({from:s.nodes[f.from],to,player:f.player,fleet:f,count:f.count,ticks:f.duration,
      first:f.start + departureDelay(f.ranks[0]) - s.tick,
      last:f.start + departureDelay(f.ranks.at(-1)) - s.tick, live:true, waves:1,
      // A casualty on an approaching assault also spares our defenders a fight.
      stake:contested ? 1.5 : 0.35});
  }
  // Between arrivals, a recently repeated road still indicates where this
  // reserve is headed. The old troops are evidence, never extra targets.
  const repeated = new Map(), recentRoutes = new Map();
  for (const event of s.events) {
    const m = event.march;
    if (!m || m.player === player) continue;
    const from = s.nodes[m.from], to = s.nodes[m.to];
    if (!from || !to || from.owner !== m.player || to.owner !== m.toOwner ||
        (from.capturedAt ?? -1) > event.tick || (to.capturedAt ?? -1) > event.tick) continue;
    const leg = ctx.travel[from.id][to.id], age = s.tick - event.tick;
    if (!Number.isFinite(leg) || age > Math.min(horizon*perSecond*.5,2*leg + ctx.level.interval)) continue;
    const key = from.id+'/'+to.id;
    const road = repeated.get(key) ?? {from:from.id,to:to.id,count:0,trips:0,first:event.tick};
    road.count += m.count;
    road.trips++;
    road.last = event.tick;
    repeated.set(key,road);
    if (road.trips >= 2 && road.count >= 6) recentRoutes.set(from.id,road);
    else recentRoutes.delete(from.id);
  }
  for (const [origin,r] of recentRoutes) {
    r.count /= r.trips;
    const to = s.nodes[r.to];
    if (activeDestinations.has(origin) || transfers.has(origin)) continue;
    if (to.owner === player || engaged[to.id]) activeDestinations.set(origin,{target:to,count:r.count});
    else if (to.owner === s.nodes[origin].owner) transfers.set(origin,r);
  }
  const routes = reinforcementRoutes(ctx,fronts,activeDestinations,transfers,engaged);
  for (const from of rivals) {
    // A reserve can reinforce its own disputed town, or counterattack an
    // approaching column on neutral land. Count its troops only once.
    const stationed = from.troops[from.owner];
    const attackers = from.troops.reduce((sum,count,id) => sum + (id === from.owner ? 0 : count),0) +
      ctx.traffic[from.id].reduce((sum,column) => sum + (column.player === from.owner ? 0 : column.count),0);
    const active = activeDestinations.get(from.id);
    const incoming = ctx.traffic[from.id].filter(f => f.player === from.owner).reduce((sum,f) => sum + f.count,0);
    // Inbound friendly troops and local recruits replenish the relay. Spread
    // that one pool over future waves; the crossing already in flight is separate.
    const mobile = Math.max(0,stationed + incoming - attackers);
    const route = routes.get(from.id);
    if (!route) continue;
    const {target,committed} = route, ticks = route.duration;
    const recent = recentRoutes.get(from.id);
    const regular = recent?.to === route.steps[0].id;
    const fighting = target.troops[player] > 0 && (target.owner === from.owner || target.troops[from.owner] > 0);
    const duration = (fighting || regular) && committed ? (horizon + investmentHorizon) / 2 : horizon;
    const replacements = recruits(buildingSpec(from,s)) * duration * productionPercent(from) / 100;
    // An emptied producer can keep feeding a fight that has already reached
    // the objective. Its first marching column is counted above, never again.
    const reserve = Math.max(0,rows[from.owner].capacity - rows[from.owner].army);
    const future = mobile ? replacements : Math.min(replacements,reserve);
    if (!mobile && !((fighting || regular) && committed && future >= 1)) continue;
    const nextWave = regular ? recent.count : (Math.max(mobile,active?.count ?? 0) || target.troops[player]);
    const count = Math.min(mobile + future, Math.max(1, nextWave));
    // In a multi-sided match a distant uncommitted reserve can instead
    // fight its nearer neighbour. Do not build a new gun for every such army.
    const otherFront = Math.min(Infinity,...rivals.filter(n => n.owner !== from.owner && !n.satellite)
      .map(n => ctx.travel[from.id][n.id]));
    const share = committed ? 1 : Math.min(1,otherFront / Math.max(1,ticks));
    const cadence = regular ? (recent.last - recent.first) / (recent.trips-1) : 2 * ticks;
    let waves = Math.min((mobile + future) / count, duration * perSecond / Math.max(ctx.level.interval,cadence));
    if (regular) {
      const fare = marchPrice(s,from.owner,from,route.steps[0],Math.ceil(count));
      const cash = rows[from.owner].gold + Math.max(0,rows[from.owner].goldRate) * duration;
      waves = Math.min(waves,cash / Math.max(1,fare));
    }
    const group = route.steps.length > 1 ? {count,covered:0,byFort:new Map()} : null;
    let origin = from, elapsed = 0;
    for (const stop of route.steps) {
      const leg = ctx.travel[origin.id][stop.id];
      lanes.push({from:origin,to:stop,player:from.owner,count,ticks:leg,first:0,last:departureDelay(count-1),group,
        waves:waves * share * (committed ? 0.8 : 0.45) * Math.max(0,1 - elapsed / (horizon * perSecond)),
        stake:committed ? 1.5 : 1});
      elapsed += leg + ctx.level.interval;
      origin = stop;
    }
  }
  const width = WORLD_ASPECT * s.distanceScale.x, height = s.distanceScale.y;
  function laneLoss(n, gun, lane, ready = 0, exclude = null) {
    const x = (n.x - lane.from.x) * width, y = (n.y - lane.from.y) * height;
    const along = x * lane.ux + y * lane.uy;
    const offset = x * lane.uy - y * lane.ux;
    const chord = gun.range * gun.range - offset * offset;
    if (chord <= 0) return 0;
    const reach = Math.sqrt(chord);
    const entry = Math.max(0,(along-reach)/lane.length), exit = Math.min(1,(along+reach)/lane.length);
    if (exit <= entry) return 0;
    const clock = laneFieldTiming(ctx,lane,exclude);
    const first = clock.timeAt(entry), last = Math.min(clock.duration-gun.flight,clock.timeAt(exit));
    if (last <= first) return 0;
    const window = clock.last + last - Math.max(lane.live ? ready : 0, clock.first + first);
    return Math.min(lane.count, Math.max(0,window) / gun.interval * gun.damage / hostileHP);
  }
  const forts = home.map(n => ({n,gun:buildingSpec(n,s).intercept})).filter(f => f.gun?.damage);
  const fieldSites = new Set(ctx.fields.map(n => n.id));
  function measureGuns(lane,exclude) {
    lane.covered = 0;
    lane.byFort = new Map();
    for (const {n,gun} of forts) {
      const loss = laneLoss(n,gun,lane,0,exclude);
      lane.byFort.set(n.id,loss);
      lane.covered += loss;
      if (lane.group) {
        lane.group.covered += loss;
        lane.group.byFort.set(n.id,(lane.group.byFort.get(n.id) ?? 0) + loss);
      }
    }
  }
  for (const lane of lanes) {
    const dx = (lane.to.x - lane.from.x) * width, dy = (lane.to.y - lane.from.y) * height;
    lane.length = Math.max(0.01,Math.hypot(dx,dy));
    lane.ux = dx / lane.length;
    lane.uy = dy / lane.length;
    measureGuns(lane,null);
  }
  // Only committed assaults can put an actual producer at stake. Estimate
  // how much a few intercepted troops change the chance of holding or taking it,
  // after the garrison, city fire, reinforcements and existing guns.
  // The first volley after the incoming column reaches a friendly battery is
  // at stake only if the battery already has a valid, funded firing order.
  function retainedSalvo(base, weapon, arrival) {
    if (!weapon || base.owner !== player || base.missileTarget == null ||
        missileRestriction(s,player,base.id,base.missileTarget)) return 0;
    const target = s.nodes[base.missileTarget];
    const ready = Math.max(s.tick + 1,base.nextShotTick);
    const earlier = Math.max(0,Math.ceil((s.tick + arrival - ready) / weapon.interval));
    const start = ready + earlier * weapon.interval, impact = start + weapon.flight;
    if (impact - s.tick > horizon * perSecond || row.gold < (earlier + 1) * weapon.cost) return 0;
    const shot = {player,from:base.id,to:target.id,start,impact};
    if (coveringStations(s,ctx.stations,shot).length) return 0;
    let targets = ctx.at(target,impact-s.tick,true).reduce((sum,count,id) => sum + (id === player ? 0 : count),0);
    for (const flying of s.missiles) if (!flying.cancelled && flying.player === player && flying.to === target.id &&
        flying.impact > s.tick && flying.impact < impact) targets -= blastBudget(targets,flying).kills;
    for (let i = 0; i < earlier && targets; i++) targets -= blastBudget(targets,weapon).kills;
    return Math.max(0,blastBudget(targets,weapon).kills - weapon.cost * cashWeight / armyWeight);
  }
  const threatened = new Map();
  for (const lane of lanes) {
    const n = lane.to;
    const attacking = n.owner !== player;
    if (!lane.live || (attacking && (n.owner !== lane.player || !engaged[n.id]))) continue;
    let defense = threatened.get(n.id);
    if (!defense) {
      const latest = Math.max(...ctx.traffic[n.id].filter(f => f.player !== player).map(f => f.last));
      const line = ctx.at(n,latest);
      const enemy = ctx.opposition(line), fire = cityFire(s,n);
      const attack = attacking ? line[player] : enemy, defenders = attacking ? enemy : line[player];
      const holding = Math.sqrt(defenders ** 2 + 2 * fire * siegePoints(n) /
        Math.max(0.01,ctx.soldier.power * OCCUPATION_PER_DAMAGE)) + fire * ctx.soldier.hp / ctx.soldier.power;
      const spec = buildingSpec(n,s);
      const output = recruits(spec) + Math.max(0,cashOutput(spec)) * cashWeight / armyWeight;
      defense = {margin:attacking ? attack-holding : holding-attack,spread:Math.max(1,Math.sqrt(attack)),
        stake:output * productiveSeconds(n,sitePointRate(n,undefined,s),horizon) + retainedSalvo(n,spec.missile,latest),covered:0,byFort:new Map()};
      threatened.set(n.id,defense);
    }
    lane.defense = defense;
    creditDefense(lane);
  }
  function creditDefense(lane) {
    const defense = lane.defense;
    defense.covered += Math.min(lane.count,lane.covered);
    for (const [id,loss] of lane.byFort) {
      const unique = Math.min(lane.count,lane.covered) - Math.min(lane.count,lane.covered-loss);
      defense.byFort.set(id,(defense.byFort.get(id) ?? 0) + unique);
    }
  }
  const unpoweredRoads = new Map();
  function roadsWithout(site) {
    if (!fieldSites.has(site.id)) return lanes;
    if (unpoweredRoads.has(site.id)) return unpoweredRoads.get(site.id);
    // Estimate the existing battery's hits with this emitter removed before
    // assigning its extra firing time to a decision to keep or replace it.
    const pools = new Map();
    function withoutCoverage(pool) {
      if (!pool) return null;
      if (!pools.has(pool)) pools.set(pool,{...pool,covered:0,byFort:new Map()});
      return pools.get(pool);
    }
    const roads = lanes.map(lane => {
      const road = {...lane,group:withoutCoverage(lane.group),defense:withoutCoverage(lane.defense)};
      measureGuns(road,site.id);
      if (road.defense) creditDefense(road);
      return road;
    });
    unpoweredRoads.set(site.id,roads);
    return roads;
  }
  const lanesByAnchor = new Map();
  function laneCoverage(n, gun, ready = 0, anchor) {
    if (!gun?.range || !gun.damage) return 0;
    // Every proposed satellite is inside its parent town's territory radius.
    // Only nearby routes can enter the firing circle of any plot at that town.
    let possible = roadsWithout(n);
    if (anchor) {
      let byRange = lanesByAnchor.get(anchor.id);
      if (!byRange) lanesByAnchor.set(anchor.id,byRange = new Map());
      if (!byRange.has(gun.range)) byRange.set(gun.range, lanes.filter(lane => lane.length <= .01 ||
        routeDistance(s,anchor,lane.from,lane.to) <= FIELD_RADIUS + Math.abs(gun.range)));
      possible = byRange.get(gun.range);
    }
    let pressure = 0;
    let spent, relief;
    for (const lane of possible) {
      // Replacing the gun at this site removes its old coverage. Every
      // other fort can still hit this column before it reaches the front.
      const column = lane.group ?? lane;
      const prior = lane.group ? spent?.get(column) ?? 0 : 0;
      const survivors = column.count - column.covered + (column.byFort.get(n.id) ?? 0) - prior;
      if (survivors <= 0) continue;
      const stopped = Math.min(survivors,laneLoss(n,gun,lane,ready,fieldSites.has(n.id) ? n.id : null));
      if (!stopped) continue;
      if (lane.group) (spent ??= new Map()).set(column,prior + stopped);
      if (lane.defense?.stake) {
        relief ??= new Map();
        relief.set(lane.defense,(relief.get(lane.defense) ?? 0) + stopped);
      }
      pressure += stopped * lane.waves * lane.stake;
    }
    let protectedOutput = 0;
    for (const [defense,stopped] of relief ?? []) {
      const margin = defense.margin + defense.covered - (defense.byFort.get(n.id) ?? 0);
      const before = limit(0.5 + margin / (2 * defense.spread),0,1);
      const after = limit(0.5 + (margin + stopped) / (2 * defense.spread),0,1);
      protectedOutput += (after-before) * defense.stake;
    }
    return Math.min(pressure, horizon * perSecond / gun.interval * gun.damage / hostileHP) + protectedOutput;
  }
  // Construction on an empty satellite takes another decision. Check the
  // real flight and acquisition window before crediting relief for this salvo.
  const undefended = s.missiles.filter(m => m.kind !== 'strategic' && !m.cancelled && m.impact > s.tick &&
    m.player !== player &&
    !coveringStations(s,ctx.stations.filter(({site}) => site.owner === player),m).length);
  function timelyInterception(n, shield, ready = 0) {
    let saved = 0;
    for (const m of undefended) {
      if (m.impact <= s.tick+ready) continue;
      const site = {...n,owner:player,nextShotTick:s.tick+ready};
      if (coveringStations(s,[{site,shield}],m).length) {
        const guards = ctx.at(s.nodes[m.to],m.impact-s.tick,true)[player];
        // A two-order response commits another strategic turn before it can
        // protect the army. Give it only the remaining fraction of the deadline's urgency.
        const margin = (m.impact-s.tick-ready) / (m.impact-s.tick);
        saved = Math.max(saved,margin*Math.min(guards,m.fraction*Math.max(m.minGarrison,guards)));
      }
    }
    return saved;
  }
  // A station can screen troops headed to a contested town as well as a home
  // garrison. Only already committed troops can increase the projected target.
  const screens = ctx.stations.filter(({site}) => site.owner === player);
  const launchers = hostileBases.map(site => ({site,weapon:buildingSpec(site,s).missile,planned:false}));
  if (!designAvailable(s,player,'airDefense')) {
    const base = table.missileBase;
    for (const enemy of other) {
      if (enemy.gold < base.cost + base.missile.cost || !hasTechnology(s,enemy.id,'missileBase') ||
          hostileBases.some(n => n.owner === enemy.id)) continue;
      // A visible weapons design and a funded buildable plot make a credible
      // research lead. Never commission a station on this evidence alone.
      let best, exposed = 0;
      for (const site of rivals) {
        if (site.owner !== enemy.id || site.satellite || site.phase !== 'idle' ||
            (site.building && site.building !== 'laboratory')) continue;
        const risk = Math.max(0,...home.filter(h => worldDistance(s,h,site) <= base.missile.range)
          .map(h => ctx.at(h,base.missile.flight,true)[player]));
        if (risk > exposed) { best = site; exposed = risk; }
      }
      if (best) launchers.push({site:best,weapon:base.missile,planned:true});
    }
  }
  const lab = table.laboratory;
  const scienceCost = research(lab) && (row.research < 10 || row.researchUpkeep) ?
    (lab.cost / horizon + (lab.incomeDiversion ?? 0)) / research(lab) : 0;
  const stationWork = new Map();
  const missileThreats = launchers.map(({site:launcher,weapon:w,planned}) => {
    const enemy = rows[launcher.owner];
    const rounds = Math.min(horizon*perSecond/w.interval,
      (enemy.gold - (planned ? table.missileBase.cost : 0) + Math.max(0,enemy.goldRate)*horizon) / Math.max(.01,w.cost));
    const launch = Math.max(s.tick+1,launcher.nextShotTick);
    const lanes = [];
    for (const h of s.nodes) {
      if (h === launcher || worldDistance(s,h,launcher) > w.range) continue;
      const active = s.missiles.find(m => m.from === launcher.id && m.to === h.id && !m.cancelled && m.impact > s.tick);
      const impact = active?.impact ?? launch + w.flight;
      const lineup = ctx.at(h,impact-s.tick,true);
      const guards = lineup[player];
      const coverCity = h.owner === player && siegePoints(h) > 0;
      if (!guards && !coverCity && !ctx.traffic[h.id].some(f => f.player === player)) continue;
      const targets = lineup.reduce((sum,count,id) => sum + (id === launcher.owner ? 0 : count),0);
      const blast = blastBudget(targets,w,h.blastRemainder);
      const kills = guards * blast.kills / Math.max(1,targets);
      const firing = launcher.missileTarget === h.id && enemy.gold >= w.cost;
      // A funded battery reloads while a relief column is still arriving.
      // Price the next two waves too, subtracting casualties already credited.
      let exposed = kills, lost = blast.kills, ownLost = kills;
      const salvoCount = rounds + Number(Boolean(active));
      for (let salvo=1;salvo<3 && salvo<salvoCount;salvo++) {
        const next = ctx.at(h,impact-s.tick + salvo*w.interval,true);
        const enemies = next.reduce((sum,count,id) => sum + (id === launcher.owner ? 0 : count),0) - lost;
        const survivors = Math.max(0,next[player] - ownLost);
        const budget = blastBudget(Math.max(0,enemies),w);
        const share = budget.kills * survivors / Math.max(1,enemies);
        exposed += share * Math.min(1,salvoCount-salvo) * (firing || active ? .85 : .70)**salvo;
        ownLost += share;
        lost += budget.kills;
      }
      let lostOutput = 0;
      if (coverCity && (active || firing) && blast.overflow > 0) {
        const damage = w.siege * blast.overflow;
        const wall = h.wallHP ?? 0;
        const struck = {...h,wallHP:Math.max(0,wall-damage),
          captureValue:Math.min(h.maxCapture,h.captureValue + Math.max(0,damage-wall))};
        const repair = sitePointRate(h,Math.max(0,guards-kills),s);
        const seconds = productiveSeconds(h,repair,horizon) - productiveSeconds(struck,repair,horizon);
        const b = buildingSpec(h,s);
        lostOutput = Math.max(0,seconds) * ((Math.max(0,cashOutput(b)) + research(b)*scienceCost) * cashWeight/armyWeight +
          (row.army < row.capacity ? recruits(b) : 0));
      }
      if (!exposed && !lostOutput) continue;
      const intercepts = missileLane(s,launcher,h,w.flight);
      const backing = screens.filter(({site,shield}) => intercepts(site,shield));
      if (active || firing) for (const {site} of backing) {
        let locks = stationWork.get(site);
        if (!locks) stationWork.set(site,locks = new Map());
        locks.set(launcher,1/w.interval);
      }
      lanes.push({target:h,intercepts,backing,kills,exposed,lostOutput,impact:active?.impact,firing});
    }
    return {launcher,w,rounds,launch,lanes,planned};
  });
  const occupationLanes = new Map();
  function occupationRisk(source,target,landed,travel) {
    if (!hostileBases.length || !landed || target.owner === player || target.owner == null) return 0;
    const opposition = ctx.opposition(ctx.at(target,travel,true));
    const friendly = ctx.at(target,travel,true)[player];
    const after = Math.sqrt(Math.max(0,(friendly+landed)**2-opposition**2));
    if (after<1) return 0;
    const before = Math.sqrt(Math.max(0,friendly**2-opposition**2));
    if (!occupationLanes.has(target)) {
      const routes = [];
      for (const {launcher,w,lanes,planned} of missileThreats) {
        if (planned || launcher===target || worldDistance(s,launcher,target)>w.range) continue;
        const crosses = missileLane(s,launcher,target,w.flight);
        const stations = screens.filter(({site,shield}) => crosses(site,shield));
        const alternatives = lanes.filter(lane => lane.target!==target && !lane.backing.length);
        routes.push({launcher,w,stations,alternatives});
      }
      occupationLanes.set(target,routes);
    }
    const routes = occupationLanes.get(target);
    if (!routes.length) return 0;
    const work = siegePoints(target) / Math.max(.01,ctx.soldier.power*OCCUPATION_PER_DAMAGE);
    const capture = s.tick + travel + work/after*perSecond;
    const salvos = [];
    for (const {launcher,w,stations,alternatives} of routes) {
      const start = Math.max(capture+ctx.level.interval,launcher.nextShotTick), impact=start+w.flight;
      // A reload that arrives after the first counterattack cannot decide it.
      if (impact > capture+120) continue;
      const enemy = rows[launcher.owner];
      const budget = enemy.gold + enemy.goldRate * (start-s.tick)/perSecond;
      if (budget < w.cost) continue;
      let alternative = 0;
      for (const lane of alternatives) {
        const kills = lane.target===source ? blastBudget(Math.max(0,source.troops[player]-landed),w).kills : lane.kills;
        alternative = Math.max(alternative,kills);
      }
      salvos.push({launcher,w,stations,alternative,start,impact,budget});
    }
    salvos.sort((a,b) => a.start-b.start || a.stations.length-b.stations.length);
    const stationReady = new Map(), spent = new Map();
    let lost=0;
    for (const {launcher,w,stations,alternative,start,impact,budget} of salvos) {
      const bill = (spent.get(launcher.owner) ?? 0)+w.cost;
      if (bill>budget) continue;
      const kills=blastBudget(Math.max(0,after-lost),w,target.blastRemainder).kills;
      const marginal=Math.max(0,kills-Math.max(alternative,blastBudget(before,w,target.blastRemainder).kills));
      if (!marginal) continue;
      spent.set(launcher.owner,bill);
      const shield=stations.find(({site}) => (stationReady.get(site.id) ?? site.nextShotTick) <= start);
      if (shield) stationReady.set(shield.site.id,impact+shield.shield.interval);
      else lost+=marginal;
    }
    if (!lost) return 0;
    const response = Math.ceil(capture-s.tick)+75;
    const arrivals = ctx.at(target,response,true);
    const untilArrival = ctx.at(target,travel,true);
    const friendlyRelief = arrivals[player]-untilArrival[player];
    const incoming = Math.max(0,ctx.opposition(arrivals)-ctx.opposition(untilArrival));
    const counter = ctx.counterforce[target.id]*.72 + incoming;
    if (after+friendlyRelief-lost >= counter || after+friendlyRelief < counter) return 0;
    let nearby = 0;
    for (const h of home) {
      const time = ctx.travel[h.id][target.id];
      const ready = ctx.spare[h.id]-(h === source ? landed : 0);
      if (ready <= 0 || time >= 45 || marchPrice(s,player,h,target,ready) > row.gold) continue;
      nearby = Math.max(nearby,ready*(1-time/45));
    }
    // The shot matters to control only if it changes whether the garrison
    // and its available relief can hold against an actual counterattack.
    const shortfall = counter-(after+friendlyRelief+nearby-lost);
    return Math.min(30,Math.max(0,shortfall)*1.5);
  }
  function shieldProtection(n, shield, ready = 0, researchOnly = false) {
    let total = 0, imminent = 0;
    if (!shield?.speed || !shield.lifetime) return {total,imminent};
    for (const {launcher,w,rounds,launch,lanes,planned} of missileThreats) {
      if (planned && !researchOnly) continue;
      let deterrence = 0, active = 0, urgent = 0;
      for (const lane of lanes) {
        if (!lane.intercepts(n,shield)) continue;
        let existingRate = 0;
        for (const station of lane.backing) {
          if (station.site.id === n.id) continue;
          let available = 1 / station.shield.interval;
          for (const [battery,rate] of stationWork.get(station.site) ?? []) {
            if (battery !== launcher) available -= rate;
          }
          existingRate += Math.max(0,available);
        }
        const chance = Math.min(1,w.interval / shield.interval) * Math.max(.12,1 - existingRate*w.interval);
        const lives = chance * lane.kills;
        deterrence = Math.max(deterrence,chance * Math.max(lane.exposed * Math.min(1,rounds), lane.kills * Math.min(1.5,rounds)));
        const inFlight = lane.impact > s.tick + ready;
        if (!inFlight && !lane.firing) continue;
        active = Math.max(active,lives * Math.min(inFlight ? 3 : 2,rounds + Number(inFlight)) + chance*lane.lostOutput);
        if (inFlight || launch <= s.tick + ctx.level.interval)
          urgent = Math.max(urgent,lives + chance*lane.lostOutput);
      }
      // A single launcher cannot bombard all its prospective targets at once.
      total += Math.max(deterrence,active) * (planned ? .4 : 1);
      imminent += urgent;
    }
    return {total,imminent};
  }
  let recurringFieldLanes;
  function futureField(n,spec) {
    recurringFieldLanes ??= lanes.filter(lane => !lane.live);
    return fieldOpportunity(ctx,n,spec.field,recurringFieldLanes,forts,armyWeight,0,horizon);
  }
  function defenseValue(n, b, delay = 0) {
    if (b.strategic) return strategic.siteValue(n);
    if (b.field) {
      if (row.research < 1 && row.grossResearchRate <= row.researchUpkeep || row.gold < 1 && row.goldRate <= 0) return 0;
      const opportunity = fieldOpportunity(ctx,n,b.field,roadsWithout(n),forts,armyWeight,delay * perSecond,horizon);
      return fundedFieldValue(opportunity,row.gold + Math.max(0,row.goldRate)*horizon,
        row.research + Math.max(0,row.grossResearchRate-row.researchUpkeep)*horizon,cashWeight);
    }
    const inbound = (ctx.traffic[n.id] ?? []).filter(f => f.player !== player).reduce((sum,f) => sum + f.count, 0);
    const threat = Math.max(inbound, (ctx.pressure[n.id] ?? 0) * 0.5);
    let value = b.shotTicks ? Math.min(threat, b.shotDamage / hostileHP * perSecond / b.shotTicks * horizon * 0.35) : 0;
    if (b.intercept) {
      // Only the hostile traffic this site can still intercept earns the satellite preference.
      const coverage = laneCoverage(n,b.intercept,delay * perSecond);
      value += n.satellite ? coverage * 1.40 : coverage;
    }
    if (b.shield) {
      const cover = shieldProtection(n,b.shield,delay * perSecond).total;
      value += n.satellite ? cover * 1.25 : cover;
    }
    if (b.missile) return value * armyWeight + batteryValue(n,b);
    return value * armyWeight;
  }
  const worth = (n, b) => outputValue(n, b) + defenseValue(n, b);
  // Compare a second, affordable work on an actual vacant plot. Only the
  // extra hits on the shared road belong to the first construction decision.
  const pairedRoads = new WeakMap();
  const vacant = home.filter(n => !n.building && !n.isolated && n.phase === 'idle' &&
    !n.troops.some((count,id) => count && id !== player));
  function pairedDefense(site,spec,price,delay) {
    const gunFirst = spec === table.smallFort;
    if ((!gunFirst && !spec.field) || !vacant.length || !designAvailable(s,player,'fluxBase') ||
        site.id != null && (site.owner !== player || site.building) ||
        row.research < 1 && row.grossResearchRate <= row.researchUpkeep) return 0;
    let best = 0;
    for (const partner of vacant) {
      if (partner.id === site.id || (!gunFirst && !partner.satellite)) continue;
      const fieldSite = gunFirst ? partner : site, gunSite = gunFirst ? site : partner;
      const emitter = gunFirst ? (partner.satellite ? table.smallFluxBase : table.fluxBase) : spec;
      const gun = table.smallFort.intercept;
      if (worldDistance(s,fieldSite,gunSite) >= emitter.field.range + gun.range) continue;
      const secondCost = gunFirst ? emitter.cost : table.smallFort.cost;
      const total = price + secondCost;
      const ready = Math.max(delay+ctx.level.interval/perSecond,ctx.budget.fundingDelay(total+reserve));
      if (ready >= horizon || ctx.traffic[partner.id].some(f => f.player !== player && f.first <= ready*perSecond)) continue;
      if (!pairedRoads.has(gunSite)) {
        const roads = [];
        for (const lane of lanes) {
          if (lane.group || lane.stake <= 1) continue;
          const hits = laneLoss(gunSite,gun,lane);
          if (hits <= 0 || lane.covered + hits >= lane.count) continue;
          roads.push({...lane,covered:lane.covered+hits, defense:null});
        }
        pairedRoads.set(gunSite,{roads, guns:[...forts,{n:gunSite,gun}]});
      }
      const {roads,guns} = pairedRoads.get(gunSite);
      if (!roads.length) continue;
      const cash = row.gold+Math.max(0,row.goldRate)*horizon-total;
      const points = row.research+Math.max(0,row.grossResearchRate-row.researchUpkeep)*horizon;
      const value = layout => fundedFieldValue(
        fieldOpportunity(ctx,fieldSite,emitter.field,roads,layout,armyWeight,ready*perSecond,horizon),
        cash,points,cashWeight);
      const gain = value(guns)-value(forts)-secondCost*cashWeight;
      best = Math.max(best,gain*(1-ready/horizon));
    }
    // A future wave or our ability to finance the second order can change.
    return best*.5;
  }
  // A deposit is valuable only for the extra output it makes possible above
  // unrestricted alternatives, net of commissioning cost.
  function depositValue(n) {
    if (n.resource === 'horses') return home.some(h => h !== n && h.resource === 'horses') ? 0 : marchSpending * investmentHorizon * 0.25 * cashWeight;
    if (!n.resource) return 0;
    let special = 0, ordinary = 0;
    for (const [, b] of markets) if (fitsSite(n, b)) {
      const net = (cashOutput(b) * horizon - b.cost) * cashWeight;
      if (b.resource) special = Math.max(special, net);
      else ordinary = Math.max(ordinary, net);
    }
    return Math.max(0, special - ordinary);
  }
  // An intact production district can pay another campaign's bills after
  // a frontier workshop would already have needed troops to relieve it.
  // A second works is especially sustainable where a single reserve can
  // defend both. Count the extension for the incumbent facility as well.
  const rearSupport = new Map();
  function localSupporters(site) {
    const nearby = [];
    for (const n of home) {
      if (n.id === site.id) continue;
      const distance = worldDistance(s,n,site);
      if (distance >= .43 || (site.id != null ? !Number.isFinite(ctx.travel[n.id][site.id]) : routeBlocker(s.mapId,n,site))) continue;
      nearby.push({id:n.id, proximity:Math.min(1,(.43-distance)/.16)});
    }
    return nearby;
  }
  function civilianSupport(site, plot) {
    if (site.isolated) return 0;
    if (rearSupport.has(site)) return rearSupport.get(site);
    const nearestEnemy = plot?.enemyDistance ?? Math.min(1,...rivals.map(r => worldDistance(s,r,site)));
    const depth = limit((nearestEnemy-.36)/.42,0,1);
    let support = 0;
    if (depth) {
      const anchors = [], producers = [];
      if (!site.satellite && site.owner === player && site.phase === 'idle' &&
          !ctx.traffic[site.id].some(f => f.player !== player)) {
        const guards = ctx.forces[site.id][player] + (buildingSpec(site,s).shotTicks ? 5 : 0);
        anchors.push({id:site.id,strength:Math.min(1,guards/(5+ctx.pressure[site.id]))});
      }
      // Plot geometry lasts until settlementPockets refreshes the layout. Get
      // the live garrison, production and combat phase from this decision.
      const nearby = plot ? (plot.supporters ??= localSupporters(site)) : localSupporters(site);
      for (const {id,proximity} of nearby) {
        const n = s.nodes[id];
        if (n.phase !== 'idle' || n.isolated || ctx.traffic[id].some(f => f.player !== player)) continue;
        const coverage = proximity * productionPercent(n)/100;
        const b = buildingSpec(n,s);
        if (!n.satellite) {
          const guards = ctx.forces[n.id][player] + (b.shotTicks ? 5 : 0);
          anchors.push({id,strength:coverage * Math.min(1,guards/(5+ctx.pressure[n.id]))});
        }
        if (b.goldTicks || b.researchTicks) producers.push({id,coverage});
      }
      // The productive neighbor and the anchor must be separate sites.
      // Keep the best two producers in case the first supplies the garrison.
      producers.sort((a,b) => b.coverage-a.coverage);
      for (const anchor of anchors) {
        const neighbor = producers[0]?.id === anchor.id ? producers[1] : producers[0];
        support = Math.max(support,depth*anchor.strength*(.35+.65*(neighbor?.coverage ?? 0)));
      }
    }
    rearSupport.set(site,support);
    return support;
  }
  function projectGain(n, spec, old, price, fee = 0, delay = 0, budget) {
    const efficiency = expectedEfficiency(n,horizon);
    const change = cashOutput(spec) - (old ? cashOutput(old) : 0);
    const income = change * expectedEfficiency(n,investmentHorizon);
    const military = outputValue(n,spec,recruitmentHorizon) - (old ? outputValue(n,old,recruitmentHorizon) : 0) - change * efficiency * horizon * cashWeight;
    let protection = defenseValue(n, spec, delay) - (old ? defenseValue(n, old, delay) : 0) +
      pairedDefense(n,spec,price,delay);
    // Prefer the independently firing fort when both blueprints compete.
    // A vacant satellite projection has no id; a captured building is already paid for.
    if (protection > 0 && (old || n.id == null) && designAvailable(s,player,'fluxBase')) {
      if (spec === table.fortress || spec === table.smallFort) protection *= 1.06;
      else if (spec === table.fluxBase || spec === table.smallFluxBase) {
        const range = spec.field.range;
        const layered = ctx.fields.some(station => station.owner === player && station.id !== n.id &&
          worldDistance(s,n,station) <= .48*(range+buildingSpec(station,s).field.range));
        // Overlapping slow fields earn their normal value when a fort can
        // use the extra time. A second field on its own needs a better return.
        const supported = layered && forts.some(({n:fort,gun}) => fort.id !== n.id &&
          (fort.building === 'fortress' || fort.building === 'smallFort') &&
          worldDistance(s,n,fort) < range+gun.range);
        protection *= layered && !supported ? .82 : .93;
      }
    }
    const defenders = n.id == null ? 0 : ctx.at(n, 40)[player];
    const exposure = Math.min(1, (ctx.pressure[n.id] ?? 0) / Math.max(1, defenders + n.maxCapture / s.nodes.length));
    const hold = 1 - exposure * 0.22;
    const civil = spec.goldTicks || spec.researchTicks || old?.goldTicks || old?.researchTicks;
    const backing = civil ? civilianSupport(n) : 0;
    const baseResearch = Math.max(0,row.grossResearchRate - (n.owner === player && old ? research(old)*productionPercent(n)/100 : 0));
    const scienceChange = backing && (spec.researchTicks || old?.researchTicks) ?
      science.researchBenefit(research(spec)*efficiency,baseResearch,n) -
        science.researchBenefit(old ? research(old)*efficiency : 0,baseResearch,n) : 0;
    return (military * hold + protection + backing * scienceChange * .20) * Math.max(0, 1 - delay / horizon) +
      financeGain(income - fee - (spec.goldUpkeep ?? 0) + (old?.goldUpkeep ?? 0),price,delay,hold + backing*.50,budget);
  }
  const science = researchPlanner(ctx,{horizon,investmentHorizon,recruitmentHorizon,defenseValue,futureField,financeGain,armyWeight,cashWeight,marchSpending,reserve},missileValue,launchers.length ? (n,shield,ready) => shieldProtection(n,shield,ready,true) : null,timelyInterception);
  return { horizon, investmentHorizon, armyWeight, cashWeight, campaignRate, spendingRate, fund, reserve, science, strategic, occupationRisk, worth,
    outputValue, defenseValue, laneCoverage, shieldProtection, timelyInterception, projectGain, civilianSupport, depositValue, releaseSaving, designs, expectedEfficiency };
}
