// Connect enemy production sites to plausible fronts through their own land.
// Direct routes are preferred. A visible forward convoy can identify an
// intermediate staging point even when the direct road is passable.
export function reinforcementRoutes(ctx, fronts, assaults, transfers, engaged) {
  const {s,player,rivals,travel,traffic,level} = ctx;
  const routes = new Map();
  const clans = new Map();
  for (const from of rivals) {
    if (!clans.has(from.owner)) clans.set(from.owner,[]);
    clans.get(from.owner).push(from);
    const active = assaults.get(from.id);
    if (active) {
      routes.set(from.id,{steps:[active.target],target:active.target,duration:travel[from.id][active.target.id],committed:true,active:true});
      continue;
    }
    let target, best = Infinity, committed = false;
    for (const n of fronts) {
      if (n === from || (n.owner !== player && n.owner != null && n.owner !== from.owner &&
        !n.troops[from.owner] && !traffic[n.id].some(f => f.player === from.owner))) continue;
      const contested = n.owner !== player && engaged[n.id] || n.phase !== 'idle' ||
        traffic[n.id].some(f => f.player === from.owner);
      const score = travel[from.id][n.id] / (contested ? 1.5 : 1);
      if (score < best) { target=n; best=score; committed=contested; }
    }
    if (target) routes.set(from.id,{steps:[target],target,duration:travel[from.id][target.id],committed});
  }
  for (const sites of clans.values()) {
    // The fastest finished route is permanent: all travel and transfer times
    // are positive. Do not relay through occupied or visibly overrun towns.
    const done = new Set();
    for (;;) {
      let via, route;
      for (const n of sites) {
        const r = routes.get(n.id);
        if (r && !done.has(n.id) && (!route || r.duration < route.duration)) { via=n; route=r; }
      }
      if (!via) break;
      done.add(via.id);
      if (via.phase !== 'idle' || via.troops.some((qty,id) => qty && id !== via.owner)) continue;
      for (const from of sites) {
        if (done.has(from.id) || !Number.isFinite(travel[from.id][via.id]) || assaults.has(from.id)) continue;
        const duration = travel[from.id][via.id] + level.interval + route.duration;
        if (duration >= (routes.get(from.id)?.duration ?? Infinity) || route.target === from) continue;
        routes.set(from.id,{steps:[via,...route.steps],target:route.target,duration,committed:route.committed});
      }
    }
    // A visible transfer to the attacking front describes its real two legs.
    // Do not assume a retreat away from the objective will turn around again.
    for (const from of sites) {
      const convoy = transfers.get(from.id);
      if (!convoy || assaults.has(from.id)) continue;
      const via = s.nodes[convoy.to], route = routes.get(via.id);
      if (!route || route.steps.includes(from) || route.target === from || via.phase !== 'idle') continue;
      if (!route.active && route.duration >= travel[from.id][route.target.id]) continue;
      routes.set(from.id,{steps:[via,...route.steps],target:route.target,
        duration:travel[from.id][via.id] + level.interval + route.duration,committed:route.committed});
    }
  }
  return routes;
}
