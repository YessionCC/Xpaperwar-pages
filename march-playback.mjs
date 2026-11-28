import { departureDelay, marchElapsed, marchPosition } from './core/ranged.mjs';

const intervals = new WeakMap();

// A confirmed delay is cumulative. Its change across the interval tells us
// how much each soldier really moved, even if several field edges were crossed.
export function marchTransitions(before, after) {
  if (before === after || before.tick >= after.tick) return null;
  let cache = intervals.get(before);
  if (!cache) intervals.set(before, cache = new WeakMap());
  if (cache.has(after)) return cache.get(after);
  let tracks = null;
  // In a sparse report an entire encounter can occur after the first frame,
  // leaving only the soldier's confirmed orbit phase at the destination.
  if (before.fleets.some(f => f.dispersed) || after.fleets.some(f => f.dispersed) ||
      (before.fleets.length && (after.tick-before.tick > 1 || after.nodes.some(n => n.fieldActive)))) {
    tracks = trackDispersed(before, after);
  }
  cache.set(after, tracks);
  return tracks;
}

function trackDispersed(before, after) {
  const tracks = new Map();
  const previous = new Map(before.fleets.map(f => [f.id, f]));
  const next = new Map(after.fleets.map(f => [f.id, f]));
  const deaths = new Map(after.shots.filter(s => s.lethal && s.impact > before.tick).map(s => [s.unitId,s]));
  const newOrders = after.fleets.filter(f => !previous.has(f.id));
  const onward = new Map();
  for (const f of newOrders) {
    for (const unit of f.units) onward.set(unit.id, {from:f.from, unit});
  }
  for (const fleet of [...before.fleets,...newOrders]) {
    const old = previous.get(fleet.id), newer = next.get(fleet.id);
    const landing = old && (!newer || newer.arrived > old.arrived);
    if (!old?.dispersed && !newer?.dispersed && !landing) continue;
    const nextUnits = new Map(newer?.units.map(u => [u.id, u]));
    const soldiers = new Map();
    let arrived;
    for (let i = 0; i < fleet.units.length; i++) {
      const unit = fleet.units[i], rank = fleet.ranks[i], later = nextUnits.get(unit.id);
      if (unit.marchDelay == null && later?.marchDelay == null && !deaths.has(unit.id) && (later || !landing)) continue;
      const launch = fleet.start + departureDelay(rank);
      const begin = Math.max(before.tick, launch);
      const span = after.tick - begin;
      if (span <= 0) continue;
      const oldDelay = old ? unit.marchDelay ?? 0 : 0;
      const elapsed = begin - launch - oldDelay;
      if (later) {
        const addedDelay = (later.marchDelay ?? 0) - oldDelay;
        if (!addedDelay && unit.marchSlow == null && later.marchSlow == null) continue;
        const speed = Math.max(0, Math.min(1, 1 - addedDelay / span));
        soldiers.set(unit.id, {begin, elapsed, speed});
        continue;
      }
      const shot = deaths.get(unit.id);
      if (shot?.end && shot.fleetId === fleet.id && shot.impact > begin) {
        const start = marchPosition(before,fleet,rank,unit.id,begin,unit,elapsed);
        soldiers.set(unit.id, {begin, elapsed, speed:unit.marchSlow ?? 1, start, shot});
        continue;
      }
      // Landing transfers this march's delay into the soldier's orbit phase.
      // The confirmed arrival splits slowed travel from full-speed orbit.
      arrived ??= new Map(after.nodes[fleet.to].units[fleet.player].map(u => [u.id,u]));
      const dispatched = onward.get(unit.id);
      const garrison = dispatched?.from === fleet.to ? dispatched.unit : arrived.get(unit.id);
      if (!garrison) continue;
      const delay = (garrison.orbitDelay ?? 0) - (unit.orbitDelay ?? 0);
      if (delay <= 0) continue;
      const arrival = launch + fleet.duration + delay;
      if (arrival > begin && arrival <= after.tick + 1e-8) {
        soldiers.set(unit.id, {begin, elapsed, speed:(fleet.duration - elapsed) / (arrival - begin), arrival});
      }
    }
    if (soldiers.size) tracks.set(fleet.id,soldiers);
  }
  return tracks;
}

export function displayedMarch(state, fleet, rank, unit, tick, tracks) {
  const track = tracks?.get(fleet.id)?.get(unit.id);
  const moving = track && tick >= track.begin;
  let elapsed;
  if (!track) {
    elapsed = marchElapsed(fleet,rank,unit.id,tick,unit);
  } else if (!moving) {
    elapsed = tick - fleet.start - departureDelay(rank);
  } else if (track.arrival != null && tick >= track.arrival) {
    elapsed = fleet.duration + tick - track.arrival;
  } else {
    elapsed = track.elapsed + (tick - track.begin) * track.speed;
  }
  let point;
  if (moving && track.shot) {
    const blend = Math.min(1,(tick - track.begin) / (track.shot.impact - track.begin));
    point = {
      x: track.start.x + (track.shot.end.x - track.start.x) * blend,
      y: track.start.y + (track.shot.end.y - track.start.y) * blend,
    };
  } else {
    point = marchPosition(state,fleet,rank,unit.id,tick,unit,elapsed);
  }
  point.elapsed = elapsed;
  point.speed = moving ? track.speed : unit.marchSlow ?? 1;
  return point;
}
