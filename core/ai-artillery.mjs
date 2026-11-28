import { copyBattleState } from './copy-state.mjs';
import { buildingSpec } from './buildings.mjs';
import { missileLift, missilePoint, pursue } from './air-defense.mjs';
import { blastBudget, departureDelay, earliestArrival, routeDistance, worldDistance } from './ranged.mjs';
import {
  advanceBattlefield,
  missileRestriction,
  OCCUPATION_PER_DAMAGE,
  siegePoints,
  TICK_MS,
  travelTicks,
} from './rules.mjs';

import { affordableSend, cityFire, sendCount } from './ai-field.mjs';
import { dispatchQuote } from './territory.mjs';

// Estimate from visible launch positions and cooldowns. An interceptor must acquire
// the missile inside its circle, then reach a later point before impact or expiry.
function missileCourse(s, missile, first) {
  const duration = missile.impact - first;
  const steps = Math.max(1, Math.min(96, Math.ceil(duration * 4)));
  const dt = duration / steps;
  const points = Array.from({ length: steps + 1 }, (_, i) => missilePoint(s,missile,first + i*dt));
  return {first,dt,points};
}
function canCatch(s, site, shield, course, ready, chasing) {
  const {first,dt,points} = course;
  const source = {x:chasing?.x ?? site.x, y:chasing?.y ?? site.y};
  let expires = chasing?.expires ?? null;
  for (let i=0;i<points.length-1;i++) {
    const tick = first + i*dt;
    if (expires === null) {
      if (tick < ready || worldDistance(s,site,points[i]) > shield.range) continue;
      expires = tick + shield.lifetime;
    }
    if (tick >= expires) break;
    if (pursue(s,source,points[i+1],shield.speed * dt * TICK_MS/1000)) return true;
  }
  return false;
}
export function coveringStations(s, stations, missile) {
  if (missile.kind === 'strategic' || !stations.length) return [];
  const course = missileCourse(s,missile,Math.max(s.tick,missile.start));
  return stations.filter(({site,shield}) => {
    if (site.owner === missile.player) return false;
    const chasing = s.interceptors.find(q => q.target === missile.id && q.node === site.id && q.ended === null);
    return canCatch(s,site,shield,course,site.nextShotTick,chasing);
  });
}

// A construction decision tests many plots against the same unobstructed flight.
// Only the geometry persists between decisions. Crews, funding and current salvos change.
const flightLanes = new WeakMap();
export function missileLane(s, from, to, flight) {
  let lanes = flightLanes.get(s);
  if (!lanes) flightLanes.set(s,lanes = new Map());
  const key = [from.x,from.y,to.x,to.y,flight,s.distanceScale.x,s.distanceScale.y].join('/');
  if (lanes.has(key)) return lanes.get(key);
  const shot = {from:from.id,to:to.id,start:0,impact:flight};
  const lift = missileLift(worldDistance(s,from,to));
  const profiles = new WeakMap();
  let course;
  function intercepts(site, shield) {
    let profile = profiles.get(shield);
    if (!profile || profile.range !== shield.range || profile.speed !== shield.speed || profile.lifetime !== shield.lifetime) {
      profile = {range:shield.range,speed:shield.speed,lifetime:shield.lifetime,sites:new WeakMap()};
      profiles.set(shield,profile);
    }
    const known = profile.sites.get(site);
    if (known && known.x === site.x && known.y === site.y) return known.hit;
    let hit = false;
    if (routeDistance(s,site,from,to) <= shield.range + lift) {
      course ??= missileCourse(s,shot,0);
      hit = canCatch(s,site,shield,course,0,null);
    }
    profile.sites.set(site,{x:site.x,y:site.y,hit});
    return hit;
  }
  lanes.set(key,intercepts);
  return intercepts;
}

// Count independent shots that can occupy the same interceptors during one reload.
// Two ready batteries can open a salvo even if neither has fired its first shot yet.
function canOverload(ctx, base, target, shot, screens) {
  const { s, player, home } = ctx;
  const window = Math.min(...screens.map(({ shield }) => shield.interval), shot.impact - shot.start);
  const sharesScreen = (m) =>
    coveringStations(s, screens, m).length > 0 ||
    s.interceptors.some(
      (q) => q.target === m.id && q.ended === null && screens.some(({ site }) => site.id === q.node),
    );
  const flying = s.missiles.filter(
    (m) =>
      m.player === player &&
      !m.cancelled &&
      m.impact > s.tick &&
      m.to === target.id &&
      Math.abs(m.impact - shot.impact) < window &&
      sharesScreen(m),
  );
  let arrivals = 1 + flying.length,
    cash = s.players[player].gold - buildingSpec(base, s).missile.cost;
  if (arrivals > screens.length) return true;
  for (const other of home) {
    const gun = buildingSpec(other, s).missile;
    if (
      !gun ||
      other === base ||
      cash < gun.cost ||
      (other.missileTarget !== null && other.missileTarget !== target.id) ||
      missileRestriction(s, player, other.id, target.id)
    )
      continue;
    const start = Math.max(other.missileTarget === null ? s.tick + 2 : s.tick + 1, other.nextShotTick);
    const partner = { from: other.id, to: target.id, player, start, impact: start + gun.flight };
    if (Math.abs(partner.impact - shot.impact) >= window || !sharesScreen(partner)) continue;
    cash -= gun.cost;
    if (++arrivals > screens.length) return true;
  }
  return false;
}

// Project only public orders. Existing marches, combat, paid shots, ownership
// changes and interceptions resolve with the same clock as a real match.
// Omitting one launcher's lock measures what its next shot would add.
function fireForecast(ctx) {
  const byLauncher = new Map();
  return (ticks, omit = null) => {
    // Keep the exact simulation bounded for edited flight times. Beyond the
    // horizon use the last projected position and discount the distant shot.
    ticks = Math.min(ticks, 180);
    let entry = byLauncher.get(omit);
    if (!entry || entry.elapsed > ticks) {
      const state = copyBattleState(ctx.s);
      state.events = [];
      if (omit !== null) state.nodes[omit].missileTarget = null;
      entry = { state, elapsed: 0 };
      byLauncher.set(omit, entry);
    }
    while (entry.elapsed < ticks) {
      advanceBattlefield(entry.state);
      entry.elapsed++;
    }
    return entry.state;
  };
}

export function assaultNeed(ctx, projected, site, defenders, points) {
  const power = Math.max(0.01, ctx.soldier.power);
  const work = power * OCCUPATION_PER_DAMAGE;
  const guns = cityFire(projected, site, ctx.player);
  const timeUnderFire = (defenders * ctx.soldier.hp) / power + points / work;
  return Math.max(
    1,
    Math.ceil(1.15 * Math.sqrt(defenders ** 2 + 2 * guns * timeUnderFire)),
    Math.ceil(points / (work * 8)),
  );
}

// Value the fronts where this faction is fighting or has troops in position.
// Recent attacks identify a contested road between waves. Those troops are
// never counted as available for the next march.
export function barragePressure(ctx, target) {
  if (!ctx.barragePressure) {
    const {s, player} = ctx;
    const recent = new Float64Array(s.nodes.length);
    for (const event of s.events) {
      const march = event.march, age = s.tick - event.tick;
      if (age >= 160 || !march || march.player === march.toOwner) continue;
      if (march.player === player || march.toOwner === player)
        recent[march.to] += march.count * (1 - age/160);
    }
    ctx.barragePressure = s.nodes.map(n => {
      const line = ctx.at(n, 90), hostile = ctx.opposition(line);
      const enemyTown = n.owner != null && n.owner !== player;
      if (!enemyTown && !hostile) return 0;
      const works = enemyTown ? Math.sqrt(siegePoints(n)) + (buildingSpec(n,s).intercept ? 8 : 0) : 0;
      const resistance = hostile + works + Math.min(25, ctx.counterforce[n.id] * .45);
      const engaged = Math.min(resistance, line[player] + Math.min(35, recent[n.id] * .5));
      let staged = 0;
      for (const h of ctx.home) {
        if (h === n || h.phase !== 'idle' || !ctx.spare[h.id]) continue;
        const proximity = Math.max(0, 1 - ctx.travel[h.id][n.id]/85);
        staged = Math.max(staged, ctx.spare[h.id] * proximity);
      }
      const front = Math.min(resistance, engaged + staged * .8);
      return Math.min(100, front + Math.min(24, engaged * .6) +
        (n === ctx.waypoint ? Math.min(20, front * .5) : 0));
    });
  }
  return ctx.barragePressure[target.id];
}

// Quote the entire follow-up, including an intermediate friendly stop and
// staggered orders from independent garrisons. Rebuild it from visible orders
// on every decision so losing a road or a reserve can cancel the operation.
export function strategicAssault(ctx,target,impact,breach,budget,{ready=false,projected,surviving}={}) {
  const {s,player} = ctx, remaining = Math.max(0,impact-s.tick);
  const window = Math.max(60,ctx.level.interval*2), deadline = impact+window;
  if (deadline <= s.tick) return null;
  const atImpact = ctx.at(target,remaining);
  const local = projected ? ctx.lineStrength(projected.nodes[target.id].units[player]) : surviving ??
    Math.max(0,atImpact[player]-Math.min(atImpact[player],ctx.opposition(atImpact)) *
      Math.min(1,remaining*TICK_MS/1000*ctx.soldier.power/ctx.soldier.hp));
  const later = ctx.at(target,deadline-s.tick);
  const committed = local + Math.max(0,later[player]-atImpact[player]);
  const counter = Math.max(0,ctx.opposition(later)-ctx.opposition(atImpact)) +
    (target.owner !== player ? ctx.counterforce[target.id]*.72 : 0);
  const guard = Math.min(8,Math.ceil(Math.sqrt(target.maxCapture)/2));
  const required = Math.ceil(Math.hypot(breach,counter) + (target.owner !== player ? guard : 0));
  const missing = Math.max(0,required-committed);
  if (!missing) return {order:null,nextOrder:null,fee:0,strength:committed,committed,required,score:0,
    eta:impact,depart:s.tick,columns:[]};
  const candidates = [];
  for (const from of ctx.home) {
    const spare = Math.floor(ctx.spare[from.id]);
    if (from === target || spare <= 0 || from.phase !== 'idle') continue;
    // A relay can bypass a blocked direct road, but even an unobstructed
    // straight march must be able to arrive before the breach closes.
    if (s.tick+travelTicks(s,from,target)>deadline) continue;
    const strength = ctx.forces[from.id][player]/Math.max(1,from.troops[player]);
    const need = Math.min(spare,Math.ceil(missing*1.2/Math.max(.01,strength)));
    const approach = ctx.movement.route(from,target,need);
    if (!Number.isFinite(approach.ticks) || s.tick+approach.ticks > deadline) continue;
    // An indirect route can avoid fire. Include the extra men needed to
    // absorb expected losses and the fare for every leg, not just the first.
    const wanted = Math.min(spare,need+Math.ceil(approach.lost));
    const order = affordableSend(ctx,sendCount(from,player,approach.first,wanted),budget);
    if (!order) continue;
    let count = dispatchQuote(s,player,from,approach.first,order.percent).count;
    if (count > spare) {
      order.percent = Math.floor(100*spare/from.troops[player]);
      if (!order.percent) continue;
      count = dispatchQuote(s,player,from,approach.first,order.percent).count;
    }
    const route = ctx.movement.route(from,target,count);
    if (!Number.isFinite(route.ticks) || route.fee > budget || route.lost >= count) continue;
    order.to = route.first.id;
    const travel = Math.ceil(route.ticks+departureDelay(count-1));
    const depart = Math.max(s.tick,impact-Math.ceil(route.ticks));
    const eta = depart+travel;
    if (eta > deadline) continue;
    // The next leg of a relay must still be orderable while the missile is
    // visible. A second column already bound for the relay cannot be reused.
    if (route.first !== target && (ctx.traffic[route.first.id].some(f => f.player === player) ||
        depart+ctx.travel[from.id][route.first.id]+ctx.level.interval > impact+20)) continue;
    candidates.push({from:from.id,count,order,fee:route.fee,lands:(count-route.lost)*strength,
      loss:route.lost,depart,eta});
  }
  let best = null;
  function consider(columns) {
    const lead = columns[0];
    let fee=0, landed=0, loss=0, eta=impact, next=s.tick;
    for (const column of columns) {
      const start = Math.max(next,column.depart);
      eta = Math.max(eta,start-column.depart+column.eta);
      fee += column.fee; landed += column.lands; loss += column.loss;
      next = start+ctx.level.interval;
    }
    if (fee > budget || eta > deadline || landed < missing) return;
    const score = 145 + Math.min(30,missing*.65) + (ctx.strategic(target) ? 8 : 0) -
      .55*(eta-impact) - loss - fee*(ctx.values?.cashWeight ?? 1) - .08*(landed-missing);
    if (best && score <= best.score) return;
    best = {order:ready && lead.depart>s.tick ? null : lead.order,nextOrder:lead.order,fee,
      strength:committed+landed,committed,required,score,eta,depart:lead.depart,
      columns:columns.map(c=>c.from),assignments:columns.map(c=>({source:c.from,count:c.count}))};
  }
  for (const c of candidates) consider([c]);
  if (ctx.level.coordination>1) {
    const partial = candidates.filter(c => c.lands<missing).sort((a,b) => a.depart-b.depart || a.eta-b.eta);
    for (let i=0; i<partial.length; i++)
      for (let j=i+1; j<partial.length; j++) consider([partial[i],partial[j]]);
    // Late fronts often distribute their reserves among several small towns.
    // Try larger groups only when a pair cannot do the job within the window.
    if (!best && partial.length >= 3) {
      const strongest = [...partial].sort((a,b) => b.lands-a.lands || a.fee-b.fee);
      const limit = Math.min(strongest.length, 4, 1+Math.floor(window/ctx.level.interval));
      for (let size=3; size<=limit && !best; size++)
        consider(strongest.slice(0,size).sort((a,b) => a.depart-b.depart || a.eta-b.eta));
    }
  }
  return best;
}

// Compare troops that can actually reach this front, after leaving a home guard,
// crossing fort fire, paying for the march, and crediting already ordered relief.
function escortColumns(ctx, target, projected, impact, required, budget, window, ready) {
  const { s, player } = ctx,
    site = projected.nodes[target.id];
  const columns = [], reserves = [];
  for (const from of ctx.home) {
    const available = ctx.spare[from.id],
      eta = ctx.travel[from.id][target.id];
    if (from === target || available <= 0 || !Number.isFinite(eta) || s.tick + eta > impact + window)
      continue;
    const landAt = Math.max(projected.tick, s.tick + eta);
    const inbound = projected.fleets
      .filter(
        (f) =>
          f.to === site.id &&
          f.player === player &&
          earliestArrival(f,f.count >> 1) <= landAt + ctx.level.interval,
      )
      .reduce((sum, f) => sum + ctx.lineStrength(f.units), 0);
    const missing = required - ctx.lineStrength(site.units[player]) - inbound;
    if (missing <= 0) continue;
    const strength = ctx.forces[from.id][player] / Math.max(1, from.troops[player]);
    const count = Math.min(
      available,
      Math.ceil(
        (missing * 1.4) / Math.max(0.01, strength) + ctx.movement.directLoss(from, target, available),
      ),
    );
    const order = affordableSend(ctx, sendCount(from, player, target, count), budget);
    if (!order) continue;
    const quote = dispatchQuote(s, player, from, target, order.percent);
    const route = ctx.movement.route(from, target, quote.count);
    if (route.first !== target || route.lost > quote.count / 2 || route.fee > budget) continue;
    const delay = Math.abs(s.tick + route.ticks - impact);
    const score = 123 + Math.min(12, missing) - delay * 0.2 - route.lost - quote.cost * ctx.values.cashWeight;
    const lands = (quote.count - route.lost) * strength;
    const tooEarly = s.tick + route.ticks + Math.max(2, departureDelay(quote.count - 1)) < impact &&
      target.troops.some((v, id) => v && id !== player);
    if (lands >= missing) {
      if (!ready || !tooEarly) columns.push({order,score});
    } else if (ctx.level.coordination > 1) {
      reserves.push({order,score,lands,missing,fee:route.fee,travel:route.ticks,tooEarly});
    }
  }
  if (columns.length || reserves.length < 2) return columns;
  // Two garrisons can exploit the same breach. Price both marches, leave the
  // longer leg first, and account for the fighting before the second arrives.
  const casualties = cityFire(projected,site,player) + ctx.opposition(site.units.map(ctx.lineStrength)) *
    ctx.soldier.power / ctx.soldier.hp;
  for (const lead of reserves) {
    if (ready && lead.tooEarly) continue;
    for (const wing of reserves) {
      if (wing === lead || wing.travel > lead.travel || lead.fee + wing.fee > budget) continue;
      const first = Math.max(impact,s.tick + lead.travel);
      const second = Math.max(impact,s.tick + ctx.level.interval + wing.travel);
      if (Math.max(first,second) > impact + window) continue;
      const losses = Math.ceil(Math.abs(first-second) * TICK_MS/1000 * casualties);
      if (losses >= Math.min(lead.lands,wing.lands) ||
          lead.lands + wing.lands - losses < Math.max(lead.missing,wing.missing)) continue;
      columns.push({order:lead.order,score:lead.score - losses - wing.fee*ctx.values.cashWeight});
      break;
    }
  }
  return columns;
}

function supportStrategicImpact(ctx,shot,front,propose) {
  const {s,player} = ctx, center = s.nodes[shot.to];
  const left = Math.max(0,shot.impact-s.tick);
  let best;
  for (const target of s.nodes) {
    const falloff = 1-worldDistance(s,center,target)/shot.blastRadius;
    if (falloff<=0) continue;
    const site = front?.nodes[target.id] ?? target;
    const friendly = site.owner === player;
    if (friendly && !ctx.opposition(ctx.at(target,left+60))) continue;
    if (target.owner == null && target !== center && !barragePressure(ctx,target)) continue;
    const line = ctx.at(target,left);
    let defenders = ctx.opposition(line), points = siegePoints(site);
    if (front) defenders = ctx.opposition(site.units.map(ctx.lineStrength));
    else {
      const enemy = ctx.at(target,left,true).reduce((sum,n,id)=>sum+(id===player ? 0 : n),0);
      const blast = blastBudget(enemy,{...shot,fraction:shot.fraction*falloff},site.blastRemainder);
      defenders *= Math.max(0,1-blast.kills/Math.max(1,enemy));
      if (!friendly && site.owner != null) points = Math.max(0,points-shot.siege*falloff*(1+blast.overflow)/2);
    }
    const required = friendly ? Math.ceil(defenders) : assaultNeed(ctx,front??s,site,defenders,points);
    const plan = strategicAssault(ctx,target,shot.impact,required,ctx.row.gold,{ready:true,projected:front});
    if (!plan) continue;
    // Existing attackers may be the very force the missile will rescue.
    // Keep the troops needed at impact while letting surplus troops withdraw.
    const present = target.troops[player];
    if (front && left > 0 && present && target.owner !== player && site.troops[player]) {
      const atImpact = new Set(site.units[player].map(unit => unit.id));
      const survivors = target.units[player].filter(unit => atImpact.has(unit.id));
      const surplus = Math.max(0, plan.strength-plan.required);
      if (ctx.lineStrength(survivors) > surplus) {
        const keep = present - Math.floor(surplus * present / ctx.forces[target.id][player]);
        ctx.barrageHolds ??= new Map();
        ctx.barrageHolds.set(target.id,Math.max(keep,ctx.barrageHolds.get(target.id) ?? 0));
      }
    }
    if (!plan.nextOrder) continue;
    const spec = buildingSpec(target,s);
    const asset = Math.min(22,(ctx.economicRaid[target.id] ?? 0) +
      (spec.intercept || spec.missile || spec.strategic ? 10 : 0) + (spec.researchTicks ? 6 : 0));
    const score = plan.score+asset+Math.min(45,barragePressure(ctx,target)*falloff)+
      Math.min(12,ctx.opposition(line)*falloff*.3);
    if (!best || score>best.score) best = {...plan,score,target};
  }
  if (!best) return;
  if (!ctx.barragePlan || best.score>ctx.barragePlan.score) ctx.barragePlan=best;
  if (best.order) propose(best.score,best.order);
}

export function missileOrders(ctx, propose, _save, reaction = null) {
  const { s, player, home, traffic, stations } = ctx;
  const p = s.players[player];
  const forecast = fireForecast(ctx);
  const friendlyShots = s.missiles.filter(
    (m) => m.player === player && (!m.defensive || m.kind === 'strategic') && !m.cancelled,
  );
  if (!reaction || reaction.escort) {
    const supported = new Set();
    for (const shot of [...friendlyShots].sort((a, b) => a.impact - b.impact)) {
      if (shot.kind === 'strategic') {
        const left = shot.impact-s.tick;
        const front = left<=0 ? s : left<=180 ? forecast(left) : null;
        if (!front || front.missiles.some(m => m.id===shot.id && !m.cancelled))
          supportStrategicImpact(ctx,shot,front,propose);
        continue;
      }
      if (shot.impact - s.tick > 180 || supported.has(shot.to)) continue;
      const front = shot.impact <= s.tick ? s : forecast(shot.impact - s.tick);
      if (!front.missiles.some(m => m.id === shot.id && !m.cancelled)) continue;
      const target = s.nodes[shot.to], site = front.nodes[target.id];
      if (site.owner === player || site.owner !== target.owner) continue;
      supported.add(target.id);
      const window = buildingSpec(s.nodes[shot.from],s).missile?.interval ?? ctx.level.interval;
      const required = assaultNeed(ctx,front,site,ctx.opposition(site.units.map(ctx.lineStrength)),siegePoints(site));
      for (const {score,order} of escortColumns(ctx,target,front,shot.impact,required,p.gold,window,true))
        propose(score,order);
    }
  }
  const salvoTargets = new Set();
  if (reaction?.escort && stations.length)
    for (const m of friendlyShots)
      if (m.start === s.tick && coveringStations(s, stations, m).length) salvoTargets.add(m.to);
  for (const base of home) {
    const weapon = buildingSpec(base, s).missile,
      lock = base.missileTarget;
    const joinSalvo = lock == null && salvoTargets.size && base.nextShotTick <= s.tick + 1;
    if (
      !weapon ||
      p.gold < weapon.cost ||
      (reaction && !joinSalvo && (lock == null || base.nextShotTick > s.tick + 1))
    )
      continue;
    const start = Math.max(s.tick + 1, base.nextShotTick);
    // An active launcher gets a fire-control decision immediately before
    // reloading. Keep the intervening strategic turn available for the army.
    if (start > s.tick + ctx.level.interval || (lock != null && start > s.tick + 1)) continue;
    const impact = start + weapon.flight;
    let future;
    function value(n) {
      if (missileRestriction(s, player, base.id, n.id)) return 0;
      const friendly = n.owner === player;
      const moving = traffic[n.id].some(
        (f) => f.player === player && f.first <= impact - s.tick + weapon.interval,
      );
      const enemiesHere =
        n.troops.some((v, id) => v && id !== player) || traffic[n.id].some((f) => f.player !== player);
      const hardPoint = !friendly && n.wallHP > 0 && cityFire(s, n, player) > 0;
      if (!enemiesHere && !n.troops[player] && !moving && !hardPoint) return 0;
      if (future === undefined) future = forecast(impact - s.tick, lock == null ? null : base.id);
      const site = future.nodes[n.id];
      if (
        (site.owner === player) !== friendly ||
        (site.capturedAt != null && site.capturedAt > s.tick) ||
        (!friendly && siegePoints(site) <= 0)
      )
        return 0;
      const enemies = site.troops.reduce((sum, v, id) => sum + (id === player ? 0 : v), 0);
      let supporting =
        !friendly &&
        (site.troops[player] > 0 ||
          future.fleets.some(
            (f) =>
              f.to === n.id &&
              f.player === player &&
              earliestArrival(f,0) <= impact + weapon.interval,
          ));
      const blast = blastBudget(enemies, weapon, site.blastRemainder);
      if (!friendly && !supporting && (enemies || hardPoint)) {
        const defenders = ctx.opposition(site.units.map(ctx.lineStrength));
        const weakened = enemies ? (defenders * (enemies - blast.kills)) / enemies : 0;
        const points = Math.max(0, siegePoints(site) - weapon.siege * blast.overflow);
        const needed = assaultNeed(ctx, future, site, weakened, points);
        supporting =
          escortColumns(ctx, n, future, impact, needed, p.gold - weapon.cost, weapon.interval, false).length >
          0;
      }
      if (!supporting && !friendly) {
        if (!enemies || site.troops.filter((v, id) => v > 0 && id !== player).length > 1) return 0;
      }
      const structural = supporting ? Math.min(siegePoints(site), weapon.siege * blast.overflow) : 0;
      if (!blast.kills && !structural) return 0;
      const shot = { from: base.id, to: n.id, player, start, impact };
      const screens = coveringStations(s, stations, shot);
      if (screens.length && !canOverload(ctx, base, n, shot, screens)) return 0;
      const scarce =
        p.gold - weapon.cost < ctx.marchReserve &&
        ctx.cashFlow < (weapon.cost * 1000) / (TICK_MS * weapon.interval);
      if (scarce && !friendly && !supporting) return 0;
      const bill = weapon.cost * ctx.values.cashWeight * (scarce ? 2 : 1);
      const critical = ctx.strategic(n);
      if (friendly) {
        const underPressure =
          enemies > site.troops[player] && (site.phase !== 'idle' || !site.troops[player]);
        return Math.max(0, blast.kills * (critical ? 5.5 : 4) * (underPressure ? 1.25 : 1) - bill);
      }
      const attack = supporting ? 2.8 : 0;
      const salvo = friendlyShots.some((m) => m.to === n.id && m.impact > s.tick && Math.abs(m.impact - impact) < weapon.interval);
      const completion = salvo && screens.length ? blast.kills : 0;
      const confidence = Math.min(1, (future.tick - s.tick) / (impact - s.tick));
      const interests = ctx.factions?.stance;
      const military = interests ? site.troops.reduce((sum,count,id) => sum+count*interests[id],0)/Math.max(1,enemies) : 0;
      const weight = site.troops[player] || moving ? .12 : .35;
      return Math.max(
        0,
        (blast.kills * (2.4 + attack + (critical ? 0.6 : 0)) * (1+weight*military) +
          structural * .85 * (1+weight*(interests?.[site.owner] ?? 0)) + completion) * confidence - bill,
      );
    }
    const current = lock == null ? 0 : value(s.nodes[lock]);
    let best = null,
      score = current;
    for (const n of s.nodes) {
      if (n.id === lock || (joinSalvo && !salvoTargets.has(n.id))) continue;
      const benefit = value(n);
      if (benefit > score) {
        best = n;
        score = benefit;
      }
    }
    if (best && score >= 6 && score > current * 1.15)
      propose(76 + (76 * score) / (score + 30), { type: 'target', from: base.id, to: best.id });
    else if (lock != null && current < 6)
      propose(start <= s.tick + 1 ? 164 : 113, { type: 'target', from: base.id, to: null });
  }
}

// Hold a fresh assault briefly when a paid, unscreened shot will remove the
// defenders. A relief column already fighting on that site may need help now.
export function waitForBarrage(ctx, target, count, travel, source) {
  const { s, player } = ctx;
  if (target.owner === player || target.troops[player] || !s.missiles.length) return false;
  const enemies = ctx.opposition(ctx.at(target, travel));
  for (const m of s.missiles) {
    if (m.player !== player || m.cancelled || !m.fraction) continue;
    const early = m.impact - s.tick - travel;
    if (early <= 0) continue;
    if (m.kind === 'strategic' && m.to === target.id) {
      // The garrison can evacuate on the very turn we march. Even when the
      // tail arrives late, the head of a large column can flip the aim point,
      // cancelling a paid shot and its damage to the surrounding district.
      let damage = 0;
      for (let rank=0; rank<count; rank++) {
        const ticks = early-departureDelay(rank);
        if (ticks <= 0) break;
        damage += ticks * (source?.units[player][rank]?.power ?? ctx.soldier.power);
      }
      if (damage * OCCUPATION_PER_DAMAGE * TICK_MS/1000 >= siegePoints(target) &&
          (enemies || s.nodes.some(n => n !== target && n.owner != null && n.owner !== player &&
            worldDistance(s,n,target) < m.blastRadius && (siegePoints(n)>0 || n.troops[n.owner])))) return true;
    }
    if (!enemies) continue;
    const falloff = m.kind === 'strategic' ? 1-worldDistance(s,s.nodes[m.to],target)/m.blastRadius :
      Number(!m.defensive && m.to===target.id);
    if (falloff<=0) continue;
    if (early <= Math.max(2, departureDelay(count - 1)) || early > (ctx.values.horizon * 1000) / TICK_MS)
      continue;
    const damage = (enemies * ctx.soldier.power * early * TICK_MS) / (1000 * ctx.soldier.hp);
    if (
      Math.min(damage, enemies * m.fraction * falloff) > Math.max(1, count * 0.18) &&
      !coveringStations(s, ctx.stations, m).length
    )
      return true;
  }
  return false;
}

export function evadeSalvo(ctx, propose) {
  const { s, player, travel, home, stations } = ctx;
  const threats = [];
  const threatenedSites = new Set();
  for (const m of s.missiles) {
    if (m.player === player || m.cancelled || m.impact <= s.tick) continue;
    threatenedSites.add(m.to);
    if (m.kind !== 'strategic') {
      threats.push(m);
      continue;
    }
    const center = s.nodes[m.to];
    for (const site of s.nodes) {
      const weight = 1 - worldDistance(s,center,site) / m.blastRadius;
      if (weight <= 0) continue;
      if (weight > .15) threatenedSites.add(site.id);
      if (site.troops[player]) threats.push({...m,to:site.id,fraction:m.fraction * weight});
    }
  }
  // On slower seats a visible, funded lock can launch and hit before the next
  // decision. Include it only while changing this order can still save the army.
  for (const base of ctx.rivals) {
    if (base.missileTarget == null || !s.nodes[base.missileTarget].troops[player]) continue;
    const gun = buildingSpec(base, s).missile;
    if (!gun || s.players[base.owner].gold < gun.cost) continue;
    const start = Math.max(s.tick + 1, base.nextShotTick);
    if (start + gun.flight > s.tick + ctx.level.interval ||
        missileRestriction(s,base.owner,base.id,base.missileTarget)) continue;
    threats.push({ ...gun, from: base.id, to: base.missileTarget, player: base.owner,
      start, impact: start + gun.flight });
    threatenedSites.add(base.missileTarget);
  }
  for (const m of threats) {
    const n = s.nodes[m.to],
      count = n.troops[player];
    const expectedLoss = Math.min(count, Math.max(count, m.minGarrison) * m.fraction);
    if (expectedLoss < 3 || coveringStations(s, stations, m).length) continue;
    const line = ctx.at(n, m.impact - s.tick + 12),
      enemy = ctx.opposition(line);
    // Hold enough soldiers to delay a takeover until reinforcements can return.
    const reserve = n.owner === player ? Math.max(0, Math.ceil(enemy * 1.15 - line[player] + count)) : 0;
    const leaving = count - reserve;
    if (
      leaving < 8 ||
      (n.owner !== player && n.phase === 'capture' && siegePoints(n) < count * (m.impact - s.tick) * 0.1)
    )
      continue;
    let safe = null, bestCost = Infinity, saved = 0;
    const launcher = s.nodes[m.from], weapon = buildingSpec(launcher,s).missile;
    for (const h of home) {
      const eta = travel[n.id][h.id];
      if (h === n || h.phase !== 'idle' || !Number.isFinite(eta) || threatenedSites.has(h.id)) continue;
      const order = affordableSend(ctx,sendCount(n,player,h,leaving));
      if (!order) continue;
      const quote = dispatchQuote(s,player,n,h,order.percent);
      const arriving = ctx.at(h,eta);
      const followup = weapon && launcher.owner === m.player &&
        worldDistance(s,launcher,h) <= weapon.range && ctx.rows[m.player].gold +
        Math.max(0,ctx.rows[m.player].goldRate) * (eta + weapon.interval) * TICK_MS/1000 >= weapon.cost;
      let exposed = 0;
      if (followup) {
        const start = Math.max(s.tick + eta,launcher.nextShotTick);
        const next = {from:launcher.id,to:h.id,player:m.player,start,impact:start+weapon.flight};
        if (!coveringStations(s,stations,next).length) exposed = quote.count * weapon.fraction;
      }
      // A short hop can put the same column under the same battery again.
      // Compare that exposure with money, hostile ground fire and time away.
      const crossingLoss = ctx.movement.directLoss(n,h,quote.count);
      const survivors = Math.min(expectedLoss, quote.count * m.fraction) - crossingLoss;
      if (survivors <= 0) continue;
      const losses = crossingLoss + (leaving-quote.count) * m.fraction;
      const danger = Math.max(0,ctx.opposition(arriving) - arriving[player]);
      const cost = eta * 0.09 + quote.cost * ctx.values.cashWeight +
        (losses + danger + exposed * 0.45) * ctx.values.armyWeight;
      if (cost < bestCost) { bestCost = cost; safe = order; saved = survivors; }
    }
    const fractionAtRisk = saved / Math.max(1,ctx.row.army);
    // A slow seat may get only one chance to move between launch and impact.
    const urgent = m.impact - m.start <= 2 * ctx.level.interval &&
      m.impact <= s.tick + ctx.level.interval && fractionAtRisk >= 0.4;
    if (safe) {
      if (urgent && (!ctx.lastEvacuation || ctx.lastEvacuation.saved < saved))
        ctx.lastEvacuation = {from:n.id,saved};
      propose(81 + Math.min(38, saved) + (urgent ? 72 * ctx.values.armyWeight * fractionAtRisk : 0), safe);
    }
  }
}
