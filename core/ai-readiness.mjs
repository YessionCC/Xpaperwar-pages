import { buildingSpec, DEFENSES } from './buildings.mjs';
import { improvement, siegePoints, OCCUPATION_PER_DAMAGE, SOLDIER, TICK_MS } from './rules.mjs';
import { cityFire } from './ai-field.mjs';
import { dispatchQuote } from './territory.mjs';

// Estimate the strongest available column per rival; two enemies can use different approaches.
function nearbyThreat(ctx, n, exclude) {
  const perFaction = ctx.s.players.map(() => 0);
  for (const r of ctx.rivals) {
    if (r === exclude || r === n || r.phase !== 'idle') continue;
    const eta = ctx.travel[r.id][n.id],
      ready = ctx.forces[r.id][r.owner];
    if (eta > 100 || ready < 6) continue;
    const threat = Math.max(0, ready - 3) * Math.max(0, 1 - eta / 145);
    perFaction[r.owner] = Math.max(perFaction[r.owner], threat);
  }
  perFaction.sort((a, b) => b - a);
  return perFaction[0] + (perFaction[1] ?? 0) * 0.35;
}

// Estimate how much of a plausible assault the *additional* wall or gun
// would stop. A fully screened rear capital needs neither research nor works.
export function advancedDefenseGain(ctx,n,item) {
  const waves = ctx.traffic[n.id].filter(f => f.player !== ctx.player);
  const arriving = waves.reduce((sum,f) => sum + f.count,0);
  const pressure = Math.max(ctx.pressure[n.id],arriving);
  if (!pressure || n.phase !== 'idle') return 0;
  const guards = waves.length ? ctx.at(n,Math.min(...waves.map(f => f.eta)))[ctx.player] :
    Math.min(ctx.guardGoal[n.id],ctx.at(n,30)[ctx.player]);
  const fire = cityFire(ctx.s,n), points = siegePoints(n);
  const power = Math.max(.01,ctx.soldier.power), hp = ctx.soldier.hp;
  const held = (guns,barrier) => Math.sqrt(guards**2 + 2*guns*(guards*hp/power + barrier/(power*OCCUPATION_PER_DAMAGE)));
  const current = held(fire,points);
  if (pressure < current*.8) return 0;
  const enemyHP = Math.max(1,...ctx.rows.filter(r => r.id !== ctx.player).map(r => (r.soldier ?? SOLDIER).hp));
  const extra = item === 'wall' ? held(fire,points + DEFENSES.wall.upgradedHP-DEFENSES.wall.hp) :
    held(fire + 1000/TICK_MS/DEFENSES.turret.interval*Math.min(1,DEFENSES.turret.damage/enemyHP),points);
  const relief = Math.min(1, Math.max(0,(pressure*1.25-current) / Math.max(1,extra-current)));
  const survival = Math.min(1,(extra+Math.max(3,ctx.row.army*.12)) / pressure);
  return (extra-current) * relief * survival * (arriving ? 1 : .7);
}

export function prepareDefense(ctx, propose) {
  if (!ctx.level.forecasts) return;
  const { s, player, home } = ctx;
  for (const n of home) {
    if (n.phase !== 'idle' || !n.building || n.satellite) continue;
    const spec = buildingSpec(n, s);
    const loss = Math.min(24, ctx.values.worth(n, spec) * 0.35) + (ctx.row.land === 1 ? 8 : 0);
    const inbound = ctx.traffic[n.id].filter((f) => f.player !== player).reduce((sum, f) => sum + f.count, 0);
    const hostile = Math.max(inbound, nearbyThreat(ctx, n) * 0.85);
    if (hostile < 10 || (ctx.row.gold < ctx.marchReserve + Math.min(DEFENSES.wall.cost, DEFENSES.turret.cost) && !inbound)) continue;
    const g = cityFire(s, n),
      guards = ctx.at(n, 42)[player] * (inbound ? 1 : 0.56);
    const points = siegePoints(n);
    const held = (fire, points) => Math.sqrt(guards * guards + 2 * fire * (10 * guards + points));
    const gap = hostile - held(g, points);
    if (gap < -5) continue;
    for (const item of ['turret', 'wall']) {
      const { count, cost, reason } = improvement(s, player, n.id, item);
      if (reason || (!inbound && ctx.row.gold - cost < ctx.marchReserve)) continue;
      const incomingHP = Math.max(...ctx.rows.filter(r => r.id !== player).map(r => (r.soldier ?? ctx.soldier).hp));
      const improved =
        item === 'turret'
          ? held(g + 10 / DEFENSES.turret.interval * Math.min(1, DEFENSES.turret.damage / incomingHP), points)
          : held(g, points + (count ? DEFENSES.wall.upgradedHP-DEFENSES.wall.hp : DEFENSES.wall.hp));
      const gain = improved - held(g, points);
      if (gain < 3 || (inbound && improved + Math.max(4, ctx.row.army * 0.18) < inbound)) continue;
      const score =
        48 +
        loss +
        Math.min(27, Math.max(0, gap)) +
        Math.min(22, gain * 0.78) +
        (inbound ? 13 : 0) -
        4 * count;
      propose(score, { type: 'improve', node: n.id, item, existing: count });
    }
  }
}

export function exposure(ctx, order) {
  if (order.type !== 'send') return 0;
  const { s, player } = ctx,
    from = s.nodes[order.from],
    to = s.nodes[order.to];
  let delta = 0;
  // Moving to another friendly city can also strip the garrison. Charge
  // only for defenders or repair crews that the departure actually removes.
  if (from.owner === player && from.phase === 'idle' && from.capturedAt != null &&
      from.capture > 0 && (from.building || from.resource)) {
    const wanted = Math.max(ctx.guardGoal[from.id],ctx.repairGoal[from.id]);
    const stationed = ctx.at(from,30,true)[player];
    const sent = dispatchQuote(s,player,from,to,order.percent).count;
    const depleted = Math.max(0,Math.min(wanted,stationed) - Math.max(0,stationed - sent));
    const risk = Math.min(1,ctx.pressure[from.id] / Math.max(1,stationed));
    const relief = ctx.at(from,60);
    const evacuating = to.owner === player &&
      ctx.opposition(relief) > relief[player] * 1.55 + cityFire(s,from) * 6;
    const finish = to.owner != null && to.owner !== player && ctx.rows[to.owner].land === 1 &&
      ctx.rows[to.owner].army < sent * 0.85;
    if (!evacuating && !finish) delta -= depleted * from.capture * (0.75 + 2 * risk);
  }
  // Price the siege the field army would leave behind. In particular, the
  // leading group of a marching column can step off just before taking a site.
  if (ctx.level.forecasts && from.owner !== player && ctx.row.land && from.phase !== 'idle') {
    const sent = dispatchQuote(s, player, from, to, order.percent).count;
    const line = ctx.at(from, 20);
    const defenders = ctx.opposition(line);
    const fire = cityFire(s, from, player);
    const barrier = siegePoints(from) / Math.max(0.01, ctx.soldier.power * OCCUPATION_PER_DAMAGE);
    const required = Math.sqrt(defenders ** 2 + 2 * fire * (barrier + defenders * ctx.soldier.hp / Math.max(0.01,ctx.soldier.power)));
    const surviving = Math.sqrt(Math.max(0, line[player] ** 2 - required ** 2));
    if (surviving > 0) {
      const remaining = Math.max(0,line[player] - sent * ctx.forces[from.id][player] / from.troops[player]);
      const after = Math.sqrt(Math.max(0,remaining ** 2 - required ** 2));
      const deadline = 12;
      const capture = force => force > 0 ? Math.max(0,1 - barrier / (force * deadline)) : 0;
      const stake = 32 + Math.min(23,ctx.values.outputValue(from,buildingSpec(from,s)) * 0.35);
      delta -= stake * (capture(surviving) - capture(after));
    }
  }
  if (from.owner === player && (from.phase !== 'idle' || ctx.traffic[from.id].some(f => f.player !== player))) {
    // Once enemies have landed they no longer appear among nearby marching
    // threats. Price a sortie against those troops as well as relief in transit.
    const line = ctx.at(from,40);
    const enemy = ctx.opposition(line);
    const sent = dispatchQuote(s,player,from,to,order.percent).count;
    const departure = sent * ctx.forces[from.id][player] / from.troops[player];
    const fire = cityFire(s,from), power = Math.max(0.01,ctx.soldier.power);
    const hold = army => Math.sqrt(army ** 2 + 2 * fire * (army * ctx.soldier.hp / power +
      siegePoints(from) / (power * OCCUPATION_PER_DAMAGE)));
    const before = hold(line[player]), after = hold(Math.max(0,line[player] - departure));
    const newDeficit = Math.min(before,enemy * 1.12) - Math.min(after,enemy * 1.12);
    const stake = ctx.strategic(from) ? 65 : 36;
    if (before >= enemy * 0.85) delta -= stake * Math.min(1,newDeficit / Math.max(4,enemy * 0.4));
  }
  if (ctx.level.forecasts && from.owner === player && ctx.strategic(from) && to.owner !== player) {
    const expected = nearbyThreat(ctx, from, to) * 0.8;
    const sent = dispatchQuote(s, player, from, to, order.percent).count;
    const troops = Math.max(
      0,
      ctx.at(from, 50)[player] - (ctx.forces[from.id][player] * sent) / from.troops[player],
    );
    const g = cityFire(s, from);
    const held = Math.sqrt(troops * troops + 2 * g * (10 * troops + siegePoints(from)));
    delta -= Math.min(42, Math.max(0, expected - held) * 2);
  }
  // A sortie can also spend the only army able to relieve another valuable
  // site. Price the actual lost relief, accounting for guns and other columns.
  if (ctx.level.coordination > 1) {
    const sent = dispatchQuote(s, player, from, to, order.percent).count;
    let opportunity = 0;
    // Orders in flight are public even for commanders without combat forecasts.
    // Keep the last available relief column when an enemy is already marching.
    ctx.reliefSites ??= ctx.home.filter(h => ctx.traffic[h.id].some(f => f.player !== player));
    for (const h of ctx.reliefSites) {
      if (h === from || h === to) continue;
      const eta = Math.min(...ctx.traffic[h.id].filter(f => f.player !== player).map(f => f.eta));
      const enemy = ctx.opposition(ctx.at(h,eta + ctx.level.interval));
      const power = Math.max(0.01,ctx.soldier.power * OCCUPATION_PER_DAMAGE);
      const siegeSeconds = siegePoints(h) / (Math.max(1,enemy) * power);
      const deadline = eta + siegeSeconds * 1000 / TICK_MS;
      if (ctx.travel[from.id][h.id] > deadline) continue;
      if (to.owner === player && ctx.travel[from.id][to.id] + ctx.level.interval +
          ctx.travel[to.id][h.id] <= deadline) continue;
      const otherGuards = ctx.at(h,deadline)[player] + cityFire(s,h) * siegeSeconds +
        ctx.home.filter(n => n !== from && n !== h && ctx.travel[n.id][h.id] <= deadline)
          .reduce((sum,n) => sum + ctx.spare[n.id],0);
      const required = Math.max(0, enemy * 1.1 - otherGuards);
      const diverted = Math.max(0, Math.min(required, from.troops[player]) - Math.max(0, from.troops[player] - sent));
      const stake = Math.min(2, 0.6 + ctx.values.outputValue(h,buildingSpec(h,s)) / 40);
      opportunity = Math.max(opportunity, diverted * stake);
    }
    delta -= opportunity;
  }
  if (!ctx.level.forecasts || to.owner == null || to.owner === player || s.players.length === 2) return delta;
  const contenders =
    ctx.traffic[to.id]
      .filter((f) => f.player !== player && f.player !== to.owner)
      .reduce((sum, f) => sum + f.count, 0) +
    to.troops.reduce((sum, n, id) => sum + (id !== player && id !== to.owner ? n : 0), 0);
  const enemy = ctx.rows[to.owner];
  const total = Math.max(1, ...ctx.rows.filter(r => r.id !== to.owner).map(r => r.army));
  delta += Math.min(8, Math.max(0, enemy.army / total - 1) * 8) + Math.min(10, contenders * 0.35);
  return delta;
}
