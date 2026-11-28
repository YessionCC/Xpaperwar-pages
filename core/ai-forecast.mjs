import { copyBattleState } from './copy-state.mjs';
import { routeDistance, worldDistance, siteRadius, REFERENCE_PIXELS_PER_UNIT } from './ranged.mjs';
import { FIELD_RADIUS } from './territory.mjs';
import { buildingSpec } from './buildings.mjs';
import { advanceBattlefield, applyCommand, siegePoints } from './rules.mjs';

// Simulate only the relevant front using the real movement, combat, fire and
// capture rules. Remote economies and unannounced orders are outside this horizon.
export function projectFront(state, ids) {
  const targetIds = new Set(ids);
  const incoming = state.fleets.filter((f) => targetIds.has(f.to));
  const approaches = [...new Set([...ids.slice(1), ...incoming.map((f) => f.from)])];
  const routes = new Map();
  function includeRoute(from, to) {
    const key = from * state.nodes.length + to;
    if (routes.has(key)) return;
    const a = state.nodes[from], b = state.nodes[to];
    const margin = (Math.max(siteRadius(a), siteRadius(b)) + 24) / REFERENCE_PIXELS_PER_UNIT;
    routes.set(key, {a, b, margin});
  }
  for (const from of ids.slice(1)) includeRoute(from, ids[0]);
  for (const f of incoming) includeRoute(f.from, f.to);
  const columns = [...routes.values()];
  const rangedSites = state.nodes.filter((n) => {
    if (n.owner === null) return false;
    const site = buildingSpec(n,state);
    if (targetIds.has(n.missileTarget) || site.shield || (state.players[n.owner].doctrine && site.researchTicks)) return true;
    const range = Math.max(site.intercept?.range ?? 0, n.fieldEnabled === false ? 0 : site.field?.range ?? 0);
    return range > 0 && columns.some(({a, b, margin}) => routeDistance(state, n, a, b) <= range + margin);
  });
  const shotsInRange = state.missiles.filter(m => !m.cancelled && m.impact >= state.tick &&
    (targetIds.has(m.to) || (m.kind === 'strategic' &&
      ids.some(id => worldDistance(state, state.nodes[id], state.nodes[m.to]) < m.blastRadius))));
  const sites = [
    ...new Set([
      ...ids,
      ...approaches,
      ...rangedSites.map((n) => n.id),
      ...shotsInRange.flatMap(m => [m.from, m.to]),
    ]),
  ];
  // March discounts and isolated-site repairs depend on territory beyond this front.
  const satellites = sites.map((id) => state.nodes[id]).filter((n) => n.satellite);
  for (const n of state.nodes)
    if (
      !sites.includes(n.id) &&
      (n.resource === 'horses' ||
        (!n.satellite && satellites.some((site) => worldDistance(state, site, n) <= FIELD_RADIUS)))
    )
      sites.push(n.id);
  const localId = new Map(sites.map((id, i) => [id, i]));
  const region = copyBattleState({
    tick: state.tick,
    testBuildings: state.testBuildings,
    nativeSiteCount: state.nativeSiteCount ?? state.nodes.filter(n => !n.satellite).length,
    mapId: state.mapId,
    distanceScale: state.distanceScale,
    winner: null,
    players: state.players,
    nodes: sites.map((id) => state.nodes[id]),
    fleets: incoming,
    shots: state.shots.filter((shot) => localId.has(shot.node)),
    interceptors: state.interceptors.filter((q) => localId.has(q.node)),
    missiles: state.missiles.filter((m) => localId.has(m.from) && localId.has(m.to)),
    events: [],
    nextFleet: state.nextFleet,
    nextShot: state.nextShot,
    nextUnit: state.nextUnit,
  });
  for (const n of region.nodes) {
    n.atlasId = n.id;
    n.id = localId.get(n.id);
    n.missileTarget = localId.get(n.missileTarget) ?? null;
  }
  for (const m of region.missiles) {
    m.from = localId.get(m.from);
    m.to = localId.get(m.to);
  }
  for (const f of region.fleets) {
    f.from = localId.get(f.from);
    f.to = localId.get(f.to);
  }
  for (const q of region.interceptors) q.node = localId.get(q.node);
  for (const shot of region.shots) shot.node = localId.get(shot.node);
  return { region, localId };
}

export function forecastAssault(ctx, order, support) {
  const { s, player, travel } = ctx;
  const target = s.nodes[order.to];
  const horizon = Math.min(180, travel[order.from][target.id] + 82);
  // Give the holder one plausible response: its largest useful nearby relief column.
  let reply = null,
    best = 0;
  for (const n of ctx.rivals) {
    if (n === target || n.owner !== target.owner || n.phase !== 'idle') continue;
    const eta = travel[n.id][target.id];
    const score = Math.max(0, n.troops[n.owner] - 5) * (1 - eta / horizon);
    if (score > best) {
      best = score;
      reply = n;
    }
  }
  const ids = [target.id, order.from, ...support.map((o) => o.from)];
  if (reply) ids.push(reply.id);
  const { region, localId } = projectFront(s, ids);
  // Compare against holding position through the very same arrivals and hostile
  // response. A site that would hold or fall anyway earns no ownership credit.
  function simulate(front, attack) {
    const goal = front.nodes[0];
    const issue = (id, o) => applyCommand(front, id, { ...o, from: localId.get(o.from), to: 0 });
    if (attack) issue(player, order);
    const casualties = front.players.map(p => p.casualties);
    for (let t = 1; t <= horizon; t++) {
      if (reply && t === 10) issue(reply.owner, { type:'send', from:reply.id, percent:65 });
      const i = t / ctx.level.interval - 1;
      if (attack && Number.isInteger(i) && support[i]) issue(player,support[i]);
      advanceBattlefield(front);
    }
    const arrivals = front.fleets.filter(f => f.player === player && f.to === 0).reduce((sum,f) => sum + f.count,0);
    const friendly = goal.troops[player] + arrivals;
    const enemy = Math.max(0, ...goal.troops.filter((_,id) => id !== player));
    const losses = front.players[player].casualties - casualties[player];
    const kills = front.players.reduce((sum,p) => sum + (p.id === player ? 0 : p.casualties - casualties[p.id]),0);
    return { owner:goal.owner, points:siegePoints(goal), friendly, enemy, losses, kills };
  }
  const hold = simulate(copyBattleState(region),false);
  const attack = simulate(region,true);
  const gained = Number(attack.owner === player) - Number(hold.owner === player);
  const left = Math.max(1, target.maxCapture + (target.wallHP ?? 0));
  const progress = (hold.points - attack.points) / left * (target.owner === player ? -1 : 1);
  const destroyed = attack.kills - hold.kills;
  const lost = attack.losses - hold.losses;
  const exchange = Math.max(-35,Math.min(22, (destroyed - lost) * 1.3));
  // A wiped column with few kills is an opening for the holder to counter.
  // Lasting siege damage can still justify the trade if another wave can follow.
  if (!attack.friendly && lost > 0 && !gained && destroyed < lost) {
    if (lost >= 5 && destroyed < lost * 0.65 && (progress < 0.25 || ctx.row.army - lost < lost)) return -Infinity;
    return -40 + exchange;
  }
  if (gained < 0) return -55;
  if (hold.owner === player && attack.owner === player && hold.friendly >= hold.enemy && !destroyed)
    return -16 + exchange;
  return Math.max(-65,Math.min(34, gained * 25 + exchange + Math.max(-10,Math.min(10,progress * 11))));
}
