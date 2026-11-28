// Value late-game works from visible cities, columns and the faction's budget.
import { WORLD_ASPECT } from './ranged.mjs';
import { emitterPriority, forecastFieldStack, laneFieldTiming } from './ai-movement.mjs';
import { SOLDIER, TICK_MS } from './rules.mjs';

const perSecond = 1000 / TICK_MS;

export { strategicPlanner, strategicOrders } from './ai-strategic.mjs';

// Distances along a marching route at which a circular field or gun can act.
function coveredLeg(s, site, range, lane) {
  const x = (site.x-lane.from.x) * s.distanceScale.x * WORLD_ASPECT;
  const y = (site.y-lane.from.y) * s.distanceScale.y;
  const along = x*lane.ux + y*lane.uy, offset = x*lane.uy - y*lane.ux;
  const chord = range**2-offset**2;
  if (chord <= 0) return null;
  const reach = Math.sqrt(chord);
  const begin = Math.max(0,along-reach), end = Math.min(lane.length,along+reach);
  return end>begin ? {begin,end} : null;
}

const batteryLayouts = new WeakMap();
function fireWindows(ctx, forts, lane) {
  let batteriesOnLane = batteryLayouts.get(forts);
  if (!batteriesOnLane) batteryLayouts.set(forts,batteriesOnLane = new WeakMap());
  if (batteriesOnLane.has(lane)) return batteriesOnLane.get(lane);
  const hp = (ctx.s.players[lane.player ?? lane.from.owner]?.soldier ?? SOLDIER).hp;
  const windows = [];
  for (const {n,gun} of forts) {
    const leg = coveredLeg(ctx.s,n,gun.range,lane);
    if (leg) windows.push({...leg,id:n.id,rate:perSecond/gun.interval*Math.min(1,gun.damage/hp)});
  }
  batteriesOnLane.set(lane,windows);
  return windows;
}

function recordOperation(ledger,station,from,to) {
  let windows = ledger.get(station);
  if (!windows) ledger.set(station,windows=[]);
  windows.push([from,to]);
}

// Billing applies once per station even when many soldiers are in range.
function tallyOperation(ledger,totals,waves,horizon) {
  for (const [station,windows] of ledger) {
    let end = 0, ticks = 0;
    for (const [from,to] of windows.sort((a,b) => a[0]-b[0])) {
      ticks += Math.max(0, Math.min(horizon*perSecond,to) - Math.max(end,from));
      end = Math.max(end,to);
    }
    totals.set(station,(totals.get(station) ?? 0) + ticks*waves/perSecond);
  }
}

export function fieldOpportunity(ctx, n, field, lanes, forts, armyWeight, ready, horizon) {
  const {s, player} = ctx;
  if (!field || field.speedFactor <= 0 || field.speedFactor >= 1) return null;
  const candidate = {id:n.id ?? Infinity,owner:player,field,proposed:true};
  const liveBefore = new Map(), liveAfter = new Map(), before = new Map(), after = new Map();
  let benefit = 0;
  for (const lane of lanes) {
    if (lane.to.owner !== player && !lane.live && !lane.group && lane.stake <= 1) continue;
    const leg = coveredLeg(s,n,field.range,lane);
    if (!leg) continue;
    const {parts,timeAt,first,last} = laneFieldTiming(ctx,lane,n.id);
    const oldWindows = lane.live ? liveBefore : new Map(), newWindows = lane.live ? liveAfter : new Map();
    let delay = 0, extraHits = 0;
    for (const part of parts) {
      const begin = Math.max(part.from,leg.begin/lane.length), end = Math.min(part.to,leg.end/lane.length);
      if (end <= begin) continue;
      const entry = timeAt(begin), priorExit = entry + (end-begin)*lane.ticks/part.speed;
      const passed = lane.live ? Math.max(0,ready-last-entry-delay*perSecond)*part.speed/lane.ticks : 0;
      const available = begin + passed;
      if (available >= end) continue;
      const combined = forecastFieldStack(s,[...part.stations,candidate].sort(emitterPriority));
      if (!combined.active.includes(candidate)) continue;
      const additional = (end-available)*lane.ticks/perSecond*(1/combined.speed-1/part.speed);
      const open = lane.live ? Math.max(ready,first+entry) : entry;
      const close = (lane.live ? last : 0) + priorExit;
      for (const station of part.active) if (station.owner === player)
        recordOperation(oldWindows,station,open,close);
      for (const station of combined.active) if (station.owner === player)
        recordOperation(newWindows,station,Math.max(lane.live ? ready : 0,first+entry+delay*perSecond),
          close+(delay+additional)*perSecond);
      delay += additional;
      if (additional <= 0) continue;
      for (const gun of fireWindows(ctx,forts,lane)) {
        if (gun.id === n.id) continue;
        const underFire = Math.max(0,Math.min(end,gun.end/lane.length)-Math.max(available,gun.begin/lane.length));
        extraHits += additional*underFire/(end-available)*gun.rate;
      }
    }
    if (!lane.live) {
      tallyOperation(oldWindows,before,lane.waves,horizon);
      tallyOperation(newWindows,after,lane.waves,horizon);
    }
    if (!delay) continue;
    const column = lane.group ?? lane;
    const survivors = Math.max(0,column.count-column.covered+(column.byFort.get(n.id) ?? 0));
    const lost = Math.min(survivors,extraHits);
    // Even without a fort, tying down a column on its approach buys time
    // for fighting at the objective and for relief already travelling there.
    const atRisk = lane.to.owner === player || lane.stake > 1;
    const arrival = last+timeAt(1);
    let relief = 0;
    if (atRisk && lane.live && ctx.traffic[lane.to.id].some(f => f.player === player)) {
      relief = Math.max(0,ctx.at(lane.to,arrival+delay*perSecond)[player]-ctx.at(lane.to,arrival)[player]);
    }
    const engaged = atRisk ? Math.min(lane.count,ctx.forces[lane.to.id][player] + relief) : 0;
    const power = Math.min(survivors-lost,relief + delay*(.12*engaged + .06*survivors));
    const weight = lane.waves * lane.stake;
    benefit += (lost+power)*weight;
    const defense = lane.defense;
    if (defense?.stake && lost+relief>0) {
      const margin = defense.margin + defense.covered - (defense.byFort.get(n.id) ?? 0);
      const chance = edge => Math.min(1,Math.max(0,.5 + edge/(2*defense.spread)));
      benefit += (chance(margin+lost+relief)-chance(margin))*defense.stake;
    }
  }
  tallyOperation(liveBefore,before,1,horizon);
  tallyOperation(liveAfter,after,1,horizon);
  const seconds = Math.min(horizon,after.get(candidate) ?? 0);
  if (!seconds || !benefit) return null;
  // An additional field can keep an existing station firing for longer, or
  // displace it at the speed floor. Charge the faction for the net change.
  let gold = 0, research = 0;
  for (const station of new Set([...after.keys(),...before.keys()])) {
    const change = Math.min(horizon,after.get(station) ?? 0)-Math.min(horizon,before.get(station) ?? 0);
    gold += change*station.field.goldPerSecond;
    research += change*station.field.researchPerSecond;
  }
  return {seconds,gold:Math.max(0,gold),research:Math.max(0,research),benefit:benefit*armyWeight};
}

export function fundedFieldValue(opportunity,cash,research,cashWeight) {
  if (!opportunity || cash <= 0 || research <= 0) return 0;
  const {gold,benefit} = opportunity, points = opportunity.research;
  const funded = Math.min(1,cash/Math.max(.01,gold),research/Math.max(.01,points));
  return funded*Math.max(0,benefit-gold*cashWeight-points/(1+research*.05));
}
