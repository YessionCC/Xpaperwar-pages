import { terrainUnder } from './geography.mjs';
import { WORLD_ASPECT, worldDistance } from './ranged.mjs';
import { doctrineModifiers } from './technology.mjs';

export { LAND_UPKEEP } from './economy.mjs';

export const FIELD_RADIUS = 0.34;
export const SATELLITE_FOOTPRINT = 0.025;
export const siteClearance = n => n.satellite ? 0.14 : 0.16;
export const SATELLITE_COST = 28;
export const ISOLATION_DAMAGE = 1.5;

export const MARCH_FACTOR = 0.45;
export const RESOURCES = {
  horses: { name: '马场', mark: '马', description: '控制期间全军行军费用降低 25%，多处马场不叠加。' },
  silver: { name: '银脉', mark: '银', description: '可在此修建高产银矿，具体产量见建造面板。' },
};

export function marchPrice(s, player, from, to, count) {
  const factor = s.nodes.some(n => n.owner === player && n.resource === 'horses') ? 0.75 : 1;
  const logistics = doctrineModifiers(s,player)?.march ?? 1;
  const cost = Math.ceil(count * worldDistance(s, from, to) * MARCH_FACTOR * factor * logistics);
  return count > 0 && logistics < 1 ? Math.max(1,cost) : cost;
}
export function dispatchQuote(s, player, from, to, percent) {
  const count = Math.max(1, Math.floor(from.troops[player] * percent / 100));
  return { count, cost: marchPrice(s, player, from, to, count) };
}

// Each native site's strength decreases with distance. Neutral sites contest the
// field too. Exact ties between different factions belong to the wilderness.
function nearestOwner(s, point, releasedSite) {
  let best = FIELD_RADIUS ** 2, owner = null;
  for (const n of s.nodes) {
    if (n.satellite) continue;
    const dx = (n.x-point.x)*WORLD_ASPECT*s.distanceScale.x, dy = (n.y-point.y)*s.distanceScale.y;
    const distance = dx*dx + dy*dy;
    const faction = n.id === releasedSite ? null : n.owner;
    if (distance < best - 1e-12) { best = distance; owner = faction; }
    else if (Math.abs(distance-best) <= 1e-12 && owner !== faction) owner = null;
  }
  return owner;
}
export function territoryOwner(s, point, releasedSite) {
  return terrainUnder(s.mapId, point.x, point.y) ? null : nearestOwner(s, point, releasedSite);
}
export function placementIssue(s, player, point) {
  const {x,y} = point;
  const rx = SATELLITE_FOOTPRINT / (WORLD_ASPECT*s.distanceScale.x), ry = SATELLITE_FOOTPRINT / s.distanceScale.y;
  if (!Number.isFinite(x) || !Number.isFinite(y) || x < rx || x > 1-rx || y < ry || y > 1-ry)
    return '超出地图边界';
  if (nearestOwner(s, point) !== player) return '己方势力范围之外';
  if (terrainUnder(s.mapId,x,y,rx,ry)) return '山河禁止建造';
  for (const n of s.nodes)
    if (worldDistance(s, point, n) < siteClearance(n)) return '与现有地块过近';
  return '';
}
