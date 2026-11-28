import { buildingSpec } from './buildings.mjs';

// World-space ranges use the same metric as march duration, independent of screen size.
export const WORLD_ASPECT = 1.55;
export const REFERENCE_PIXELS_PER_UNIT = 620;
const ORBIT_GAP = 6.5, ORBIT_LANE_STEP = 0.72, MARCH_LANE_STEP = 2.9;

export function worldDistance(s, a, b) {
  return Math.hypot((a.x - b.x) * WORLD_ASPECT * s.distanceScale.x, (a.y - b.y) * s.distanceScale.y);
}

export function routeDistance(s, site, a, b) {
  const dx = (b.x - a.x) * WORLD_ASPECT * s.distanceScale.x, dy = (b.y - a.y) * s.distanceScale.y;
  const x = (site.x - a.x) * WORLD_ASPECT * s.distanceScale.x, y = (site.y - a.y) * s.distanceScale.y;
  const t = Math.max(0, Math.min(1, (x * dx + y * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(x - t * dx, y - t * dy);
}

export function departureDelay(rank) {
  return Math.floor(rank / 3) * 0.55;
}

// Slowdown is recorded on individual marching soldiers. The timestamp allows
// rendering between snapshots and predicting a fort round without moving the authority.
export function marchElapsed(fleet, rank, unitId, tick, unit) {
  const elapsed = tick - fleet.start - departureDelay(rank);
  if (!fleet.dispersed) return elapsed;
  unit ??= fleet.units.find(u => u.id === unitId);
  return elapsed - (unit?.marchDelay ?? 0) -
    (unit?.marchSlow == null ? 0 : (tick - unit.marchTick) * (1 - unit.marchSlow));
}

export function earliestArrival(fleet, index) {
  return fleet.start + departureDelay(fleet.ranks[index]) + fleet.duration + (fleet.units[index].marchDelay ?? 0);
}

export function siteRadius(node) {
  if (node.satellite) return 15;
  if (node.capitalOf !== null) return 31;
  return node.building === 'stronghold' ? 27 : 21;
}

export function orbit(node, unitId, tick, scale, orbitDelay = 0) {
  const lane = (unitId * 17) % 11;
  const angle = unitId * 2.3999632297 + (node.atlasId ?? node.id) * 0.91 +
    (tick - orbitDelay) * (0.028 + (unitId % 5) * 0.0017) * (unitId % 3 ? 1 : -1);
  const distance = (siteRadius(node) + ORBIT_GAP + lane * ORBIT_LANE_STEP) * scale;
  return { x: Math.cos(angle) * distance, y: Math.sin(angle) * distance };
}

// Return the same individual position for targeting, impact and fractional display ticks.
export function marchPosition(s, fleet, rank, unitId, tick, unit, elapsed) {
  const from = s.nodes[fleet.from], to = s.nodes[fleet.to];
  unit ??= fleet.units.find(u => u.id === unitId);
  elapsed ??= marchElapsed(fleet,rank,unitId,tick,unit);
  const launch = fleet.start + departureDelay(rank);
  const t = Math.max(0, Math.min(1, elapsed / fleet.duration));
  const width = WORLD_ASPECT * s.distanceScale.x, height = s.distanceScale.y;
  const dx = (to.x - from.x) * width, dy = (to.y - from.y) * height;
  const length = Math.hypot(dx, dy) || 1;
  // Keep the point where this soldier joins the garrison fixed throughout
  // the march. A later arrival must not turn the road underneath the soldier.
  const start = orbit(from, unitId, Math.min(tick, launch), 1, unit?.orbitDelay);
  const end = orbit(to, unitId, launch + Math.max(fleet.duration, elapsed), 1, unit?.orbitDelay);
  const spread = ((rank % 7) - 3) * MARCH_LANE_STEP * Math.sin(Math.PI * t);
  const x = start.x * (1 - t) ** 6 + end.x * t ** 6 - dy / length * spread;
  const y = start.y * (1 - t) ** 6 + end.y * t ** 6 + dx / length * spread;
  return {
    x: from.x + (to.x - from.x) * t + x / (width * REFERENCE_PIXELS_PER_UNIT),
    y: from.y + (to.y - from.y) * t + y / (height * REFERENCE_PIXELS_PER_UNIT),
  };
}

export function interceptColumns(s, node, spec) {
  const clock = node.building === 'capital' ? 'nextInterceptTick' : 'nextShotTick';
  if (s.tick < node[clock] || !s.fleets.length) return;
  const impact = s.tick + spec.flight;
  // All forts decide before this tick's impacts. Include rounds due now as well.
  const incomingDamage = new Map();
  for (const shot of s.shots) {
    if (shot.fleetId === undefined || shot.impact < s.tick || shot.impact > impact) continue;
    const source = s.nodes[shot.node];
    if (source.owner !== shot.player || !buildingSpec(source, s).intercept) continue;
    incomingDamage.set(shot.unitId, (incomingDamage.get(shot.unitId) ?? 0) + shot.damage);
  }
  let target = null;
  for (const fleet of s.fleets) {
    if (fleet.player === node.owner) continue;
    // The two orbit offsets have weights (1-t)^6 and t^6 whose sum is at most
    // one. Add the widest march lane and round up a pixel before rejecting a route.
    const from = s.nodes[fleet.from], to = s.nodes[fleet.to];
    const orbitRadius = Math.max(siteRadius(from), siteRadius(to)) + ORBIT_GAP + 10 * ORBIT_LANE_STEP;
    const margin = Math.ceil(orbitRadius + 3 * MARCH_LANE_STEP) / REFERENCE_PIXELS_PER_UNIT;
    if (routeDistance(s, node, from, to) > spec.range + margin) continue;
    for (let i = 0; i < fleet.units.length; i++) {
      const rank = fleet.ranks[i], unitId = fleet.units[i].id;
      const elapsed = marchElapsed(fleet, rank, unitId, s.tick, fleet.units[i]);
      if (elapsed <= 0 || elapsed + spec.flight >= fleet.duration) continue;
      const remainingHP = fleet.units[i].hp - (incomingDamage.get(unitId) ?? 0);
      if (remainingHP <= 0) continue;
      const position = marchPosition(s, fleet, rank, unitId, s.tick, fleet.units[i], elapsed);
      const distance = worldDistance(s, node, position);
      if (distance > spec.range) continue;
      const rounds = Math.ceil(remainingHP / spec.damage);
      if (!target || rounds < target.rounds || (rounds === target.rounds && distance < target.distance))
        target = { fleet, rank, unit: fleet.units[i], rounds, distance };
    }
  }
  if (!target) return;
  const { fleet, rank, unit } = target;
  s.shots.push({
    id: s.nextShot++, node: node.id, player: node.owner, target: fleet.player,
    fleetId: fleet.id, unitId:unit.id, start: s.tick, impact, until: impact + 5,
    end: marchPosition(s, fleet, rank, unit.id, impact, unit), damage: spec.damage, hit: false,
  });
  node.lastIntercept = s.tick;
  node[clock] = s.tick + spec.interval;
}

export function interceptImpact(s, shot) {
  const node = s.nodes[shot.node];
  if (node.owner !== shot.player || !buildingSpec(node, s).intercept) return;
  const fleet = s.fleets.find(f => f.id === shot.fleetId && f.player === shot.target);
  if (!fleet) return;
  const i = fleet.units.findIndex(unit => unit.id === shot.unitId);
  if (i < 0) return; // Already killed or safely stationed at the destination.
  const unit = fleet.units[i];
  shot.hit = true;
  shot.end = marchPosition(s, fleet, fleet.ranks[i], unit.id, s.tick, unit);
  unit.hp = Math.max(0, unit.hp - shot.damage);
  if (!unit.hp) {
    shot.lethal = true;
    fleet.units.splice(i, 1);
    fleet.ranks.splice(i, 1);
    fleet.count--;
    s.players[fleet.player].casualties++;
  }
}

export function blastBudget(total, { fraction, minGarrison = 0 }, remainder = 0.5) {
  if (!total) return { kills:0, remainder, overflow:1 };
  const strength = Math.max(total,minGarrison) * fraction;
  const exact = Math.min(total,strength) + (remainder ?? 0.5);
  const kills = Math.floor(exact);
  return { kills, remainder:exact - kills, overflow:strength > total ? (strength - total)/strength : 0 };
}

// Largest remainders with a running rounding balance. A small faction gets its
// share over repeated salvos, and each strike removes exactly the allocated total.
// Return the share of this warhead still available for the walls.
export function blastGarrison(s, node, missile) {
  const { player } = missile;
  const counts = node.troops.map((count, id) => id === player ? 0 : count);
  const total = counts.reduce((sum, count) => sum + count, 0);
  if (!total) return 1;
  const blast = blastBudget(total,missile,node.blastRemainder);
  const budget = blast.kills;
  node.blastRemainder = blast.remainder;
  const debt = node.blastBalance ?? counts.map(() => 0);
  const quotas = counts.map((v, i) => v ? budget * v / total + debt[i] : 0);
  const losses = counts.map(() => 0);
  for (let k = 0; k < budget; k++) {
    let best = -1;
    for (let j = 0; j < counts.length; j++) {
      const i = ((node.blastTie ?? 0) + j) % counts.length;
      if (losses[i] >= counts[i]) continue;
      if (best < 0 || quotas[i] - losses[i] > quotas[best] - losses[best]) best = i;
    }
    losses[best]++;
    node.blastTie = (best + 1) % counts.length;
  }
  node.blastBalance = quotas.map((q, i) => {
    if (i === player) return debt[i];
    return counts[i] > losses[i] ? q - losses[i] : 0;
  });
  losses.forEach((lost, i) => {
    if (!lost) return;
    node.units[i].splice(0, lost);
    node.troops[i] -= lost;
    s.players[i].casualties += lost;
  });
  return blast.overflow;
}
