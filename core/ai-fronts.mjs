import { cityFire } from './ai-field.mjs';
import { buildingSpec } from './buildings.mjs';
import { siegePoints, TICK_MS, OCCUPATION_PER_DAMAGE } from './rules.mjs';
import { marchPrice } from './territory.mjs';

// Rebuild this estimate for each observation. Multiple production towns can
// share a mobile reserve if the same troops can reach each before it falls.
const reserves = new WeakMap();
export function reserveDistricts(ctx) {
  if (reserves.has(ctx)) return reserves.get(ctx);
  const {s,player,row,travel} = ctx;
  const districts = [];
  reserves.set(ctx,districts);
  if (ctx.home.length < 2 || row.army < 20) return districts;
  const tickSeconds = TICK_MS/1000;
  for (const town of ctx.home) {
    const spec = buildingSpec(town,s);
    if (town.phase !== 'idle' || ctx.traffic[town.id].some(f => f.player !== player) ||
        !spec.goldTicks && !spec.researchTicks && town.building !== 'capital') continue;
    if (ctx.pressure[town.id] < 8) continue;
    let threat = 0, enemy, eta;
    for (const rival of ctx.rivals) {
      if (rival.phase !== 'idle' || rival.troops[rival.owner] < 8) continue;
      const trip = travel[rival.id][town.id], ready = rival.troops[rival.owner]-3;
      const credible = ready*Math.max(0,1-trip/120);
      if (credible <= threat) continue;
      const side = ctx.rows[rival.owner], fare = marchPrice(s,rival.owner,rival,town,ready);
      const strength = credible*Math.min(1,(side.gold+Math.max(0,side.goldRate)*trip*tickSeconds)/Math.max(1,fare));
      if (strength > threat) { threat=strength; enemy=rival; eta=trip; }
    }
    if (threat < 8) continue;
    const siege = siegePoints(town)/Math.max(.01,ctx.soldier.power*OCCUPATION_PER_DAMAGE);
    const guns = cityFire(s,town), fire = guns*ctx.soldier.hp/Math.max(.01,ctx.soldier.power);
    const needed = Math.sqrt(Math.max(0,threat**2+fire**2-2*guns*siege))-fire;
    if (needed < 5) continue;
    const deadline = eta + siege/(threat*tickSeconds);
    const available = new Map();
    let covering = 0;
    for (const n of ctx.home) {
      if (n !== town && (n.phase !== 'idle' || travel[n.id][town.id]+ctx.level.interval > deadline)) continue;
      const ready = n === town ? ctx.at(n,deadline)[player] : ctx.spare[n.id];
      if (ready <= 0) continue;
      const fare = n === town ? 0 : marchPrice(s,player,n,town,ready);
      const strength = fare ? ready*Math.min(1,(row.gold+Math.max(0,row.goldRate)*eta*tickSeconds)/fare) : ready;
      available.set(n.id,strength);
      covering += strength;
    }
    if (covering - Math.max(0,...available.values()) >= needed) continue;
    districts.push({town,enemy,needed,deadline,available,covering});
  }
  return districts;
}

function reserveExposure(ctx,source,destination,count,eta) {
  let loss = 0;
  for (const d of reserveDistricts(ctx)) {
    if (destination === d.enemy || destination === d.town) continue;
    if (destination.owner === ctx.player && destination.phase === 'idle' &&
        eta+ctx.level.interval+ctx.travel[destination.id][d.town.id] <= d.deadline) continue;
    const assigned = d.available.get(source.id) ?? 0;
    const remaining = d.covering - Math.min(count,assigned);
    const shortfall = Math.max(0,Math.min(d.needed,d.covering)-remaining);
    loss = Math.max(loss,shortfall);
  }
  return Math.min(48,loss*2);
}

// Coordinate against marches actually visible on the board. The next order
// can be reconsidered as soon as the incoming column, target or threat changes.
export function marchCoordination(ctx, source, destination, count, eta, goal) {
  const {player,traffic,focus,commitment} = ctx;
  const friendly = destination.owner === player;
  const incoming = traffic[destination.id];
  if (friendly) {
    if (destination.phase !== 'idle' || incoming.some(f => f.player !== player)) return 0;
    const returning = traffic[source.id].some(f => f.player === player && f.from === destination.id);
    if (returning) return -Infinity;
    const inTransit = incoming.filter(f => f.player === player && f.from === source.id)
      .reduce((sum,f) => sum + f.count,0);
    if (inTransit && count < Math.min(12,Math.max(4,inTransit * 0.45))) return -Infinity;
  }
  if (!friendly && destination === goal && destination.owner != null) {
    const lead = incoming.filter(f => f.player === player && f.count >= count * 0.5 &&
      f.eta > eta + ctx.level.interval).reduce((first,f) => Math.min(first,f.eta),Infinity);
    if (Number.isFinite(lead)) {
      const line = ctx.at(destination,eta);
      const defenders = ctx.opposition(line);
      const fire = cityFire(ctx.s,destination,player);
      const losses = (lead - eta) * TICK_MS / 1000 * (fire + defenders * ctx.soldier.power / ctx.soldier.hp);
      if (line[player] + count < defenders + fire && losses >= Math.max(3,count * 0.4)) return -Infinity;
    }
  }
  const cover = reserveExposure(ctx,source,destination,count,eta);
  if (!focus || !commitment) return -cover;
  if (goal === focus) return commitment * 0.4-cover;
  // A nearby deposit or a pass that opens the route remains a useful second objective.
  if (goal.owner == null && (goal.resource || goal.building || goal === ctx.waypoint || ctx.gateway[goal.id])) return -cover;
  // A rear garrison on an unrelated front is free to fight its own battle.
  if (friendly || (source !== ctx.stage && ctx.travel[source.id][focus.id] > eta + ctx.level.interval * 2)) return -cover;
  return -Math.min(commitment,count)-cover;
}
