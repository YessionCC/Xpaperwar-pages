// Coordinates and time are the same map units and ticks used by the game board.
import { buildingSpec } from './buildings.mjs';
import { worldDistance, REFERENCE_PIXELS_PER_UNIT } from './ranged.mjs';

export function missileLift(distance) {
  return Math.min(64 / REFERENCE_PIXELS_PER_UNIT, distance * 0.19);
}

export function missilePoint(s, m, tick) {
  const a = s.nodes[m.from], b = s.nodes[m.to];
  const t = Math.max(0, Math.min(1, (tick - m.start) / (m.impact - m.start)));
  return { x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t - 4 * t * (1 - t) * missileLift(worldDistance(s,a,b)) / s.distanceScale.y };
}

const FADE_TICKS = 6;
const CONTACT = 0.012;

export function pursue(s, position, target, step) {
  const distance = worldDistance(s,position,target);
  const fraction = distance ? Math.min(1,step/distance) : 1;
  position.x += (target.x-position.x)*fraction;
  position.y += (target.y-position.y)*fraction;
  return distance <= step+CONTACT;
}

function finish(q, tick, hit) {
  q.ended = tick;
  q.hit = hit;
  q.trail.push({ x: q.x, y: q.y, tick });
}

export function updateAirDefense(s, secondsPerTick) {
  s.interceptors = s.interceptors.filter(q => q.ended === null || s.tick < q.ended + FADE_TICKS);
  const flying = s.missiles.filter(m => m.kind !== 'strategic' && !m.cancelled && m.start < s.tick && m.impact >= s.tick);
  if (!flying.length && !s.interceptors.some(q => q.ended === null)) return;
  const stations = s.nodes.filter(n => n.owner !== null && buildingSpec(n,s).shield);
  // Sample between logical frames so fast sprites crossing a range boundary can be picked up.
  const dt = .25;
  for (let t = s.tick - 1; t < s.tick; t += dt) {
    const points = new Map();
    for (const m of flying) if (!m.cancelled) points.set(m.id, missilePoint(s,m,t));
    const claimed = new Set(s.interceptors.filter(q => q.ended === null).map(q => q.target));
    for (const n of stations) {
      if (t < n.nextShotTick) continue;
      const shield = buildingSpec(n,s).shield;
      let best = null;
      for (const m of flying) {
        if (!points.has(m.id) || m.player === n.owner || worldDistance(s,n,points.get(m.id)) > shield.range) continue;
        // Spread fire over a salvo before doubling up on one missile.
        if (!best || Number(claimed.has(m.id)) < Number(claimed.has(best.id)) ||
            (claimed.has(m.id) === claimed.has(best.id) && m.impact < best.impact)) best = m;
      }
      if (!best) continue;
      s.interceptors.push({ id: s.nextShot++, node: n.id, player: n.owner, target: best.id,
        start: t, expires: t + shield.lifetime, speed: shield.speed, ended: null, hit: false,
        x: n.x, y: n.y, trail: [{ x: n.x, y: n.y, tick: t }] });
      claimed.add(best.id);
      n.lastIntercept = t;
      n.nextShotTick = t + shield.interval;
    }
    for (const m of flying) if (!m.cancelled) points.set(m.id, missilePoint(s,m,t + dt));
    for (const q of s.interceptors) {
      if (q.ended !== null) continue;
      const pos = points.get(q.target), source = s.nodes[q.node];
      if (!pos || source.owner !== q.player || !buildingSpec(source,s).shield || t >= q.expires) {
        finish(q,t,false);
        continue;
      }
      const step = q.speed * secondsPerTick * dt;
      if (pursue(s,q,pos,step)) {
        const m = flying.find(m => m.id === q.target);
        m.cancelled = true;
        m.interceptedAt = t + dt;
        points.delete(m.id);
        finish(q,t + dt,true);
      } else if (t + dt >= q.expires) finish(q,t + dt,false);
      else if (t + dt === s.tick) {
        q.trail.push({ x: q.x, y: q.y, tick: s.tick });
        if (q.trail.length > 10) q.trail.shift();
      }
    }
  }
}
