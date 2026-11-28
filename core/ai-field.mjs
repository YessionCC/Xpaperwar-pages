import { operatingBudget, satelliteSupply } from './ai-economy.mjs';
import { landShare, productionPercent, upkeepChange } from './economy.mjs';
import { strategicValues, cashOutput, planningHorizon } from './ai-value.mjs';
import { routeBlocker } from './geography.mjs';
import { TECHNOLOGIES, hasTechnology } from './technology.mjs';
import { fundedFields, fieldTravelClock, marchPlanner } from './ai-movement.mjs';
import { factionInterests } from './ai-factions.mjs';
import { earliestArrival, marchElapsed } from './ranged.mjs';
import { dispatchQuote, marchPrice, ISOLATION_DAMAGE } from './territory.mjs';
import { buildingTable, buildingSpec, DEFENSES } from './buildings.mjs';
import { BASE_REPAIR_PER_SECOND, REPAIR_PER_GUARD, OCCUPATION_PER_DAMAGE, TICK_MS, departureDelay, factionStats, siegePoints, SOLDIER, travelTicks, worldDistance } from './rules.mjs';

const routes = new WeakMap();
function navigation(s) {
  const result = routes.get(s) ?? { direct: [] };
  const { direct } = result;
  // Native sites never move. A newly founded satellite adds one row and column.
  for (let i = direct.length; i < s.nodes.length; i++) {
    const site = s.nodes[i], row = [];
    for (let j = 0; j < i; j++) {
      const other = s.nodes[j];
      const time = routeBlocker(s.mapId, site, other) ? Infinity : travelTicks(s, site, other);
      row[j] = direct[j][i] = time;
    }
    row[i] = 0;
    direct.push(row);
  }
  routes.set(s, result);
  return result;
}

export function nextStrategyTick(tick, player, level) {
  const first = level.forecasts ? (player * 3) % level.interval : level.first;
  return first + Math.max(0, Math.ceil((tick - first) / level.interval)) * level.interval;
}

export function observe(s, player, level) {
  const travel = navigation(s).direct;
  const fields = fundedFields(s), fieldClock = fieldTravelClock(s,fields);
  const traffic = s.nodes.map(() => []);
  const soldier = s.players[player].soldier ?? SOLDIER;
  const strength = u => Math.sqrt((u.hp * u.power) / (soldier.hp * Math.max(0.01, soldier.power)));
  const lineStrength = units => units.reduce((sum, u) => sum + strength(u), 0);
  for (const f of s.fleets) {
    let times;
    if (fieldClock || f.dispersed) {
      const from = s.nodes[f.from], to = s.nodes[f.to], full = fieldClock?.(f.player,from,to) ?? 1;
      times = f.units.map((u,i) => {
        const elapsed = marchElapsed(f,f.ranks[i],u.id,s.tick,u);
        const fraction = Math.max(0,Math.min(1,elapsed/f.duration));
        const extra = full - (fieldClock?.(f.player,from,to,fraction) ?? fraction) - (1-fraction);
        return earliestArrival(f,i) - s.tick + extra * f.duration;
      }).sort((a,b) => a-b);
    }
    const arrival = (i) => times?.[i] ?? (f.start + f.duration + departureDelay(f.ranks[i]) - s.tick);
    traffic[f.to].push({
      from: f.from,
      player: f.player,
      count: f.count,
      strength: lineStrength(f.units) / f.count,
      siegePower: f.units.reduce((total,unit) => total + unit.power, 0) * OCCUPATION_PER_DAMAGE,
      ranks: f.ranks,
      times,
      base: f.start + f.duration - s.tick,
      first: arrival(0),
      eta: arrival(f.count >> 1),
      last: arrival(f.count - 1),
    });
  }
  const forces = s.nodes.map(n => n.units.map(lineStrength));
  const home = s.nodes.filter((n) => n.owner === player);
  const rivals = s.nodes.filter((n) => n.owner !== null && n.owner !== player);
  const pressure = s.nodes.map((n) =>
    rivals.reduce(
      (max, other) =>
        Math.max(max, forces[other.id][other.owner] * Math.max(0, 1 - travel[other.id][n.id] / 130)),
      0,
    ),
  );
  function at(n, horizon, headcount = false) {
    const lineup = headcount ? n.troops.slice() : forces[n.id].slice();
    for (const f of traffic[n.id]) {
      const weight = headcount ? 1 : f.strength;
      if (f.last <= horizon) lineup[f.player] += f.count * weight;
      else if (f.first <= horizon) {
        let lo = 0,
          hi = f.count;
        while (lo < hi) {
          const mid = (lo + hi) >> 1;
          if ((f.times?.[mid] ?? f.base + departureDelay(f.ranks[mid])) <= horizon) lo = mid + 1;
          else hi = mid;
        }
        lineup[f.player] += lo * weight;
      }
    }
    return lineup;
  }
  function opposition(lineup) {
    const others = lineup.filter((_, i) => i !== player).sort((a, b) => b - a);
    // Mutually hostile armies inflict casualties on each other.
    return others[0] + others.slice(1).reduce((sum, v) => sum + v * 0.35, 0);
  }
  // Recently taken capitals have almost no points. Keep a nearby army from
  // immediately retaking one after our attacking column moves on.
  const rows = factionStats(s),
    row = rows[player],
    table = buildingTable(s);
  const factions = factionInterests(s,player,rows,forces,traffic,travel);
  const horizon = planningHorizon(s.seed,player);
  const supplyStake = satelliteSupply(s,player,rows,horizon);
  const share = landShare(s);
  const pendingScience = rows.map(faction => Object.values(TECHNOLOGIES).reduce((total,t) => total +
    (t.cost && !hasTechnology(s,faction.id,t.id) ? table[t.id]?.unlockCost ?? t.cost : 0),0) > faction.research);
  function labShare(n,b) {
    if (!b.researchTicks) return 0;
    const faction = rows[n.owner];
    if (!faction || (!pendingScience[n.owner] && !faction.doctrine)) return 0;
    const output = 1000 / TICK_MS / b.researchTicks;
    return output / Math.max(output,faction.grossResearchRate);
  }
  // A raid can close an income gap even if we cannot repair and operate
  // the captured site immediately. Count the upkeep its former owner saves.
  const economicRaid = s.nodes.map(n => {
    if (n.owner == null || n.owner === player) return 0;
    const owner = rows[n.owner];
    const lead = owner.goldRate - row.goldRate;
    const spec = buildingSpec(n,s), efficiency = productionPercent(n) / 100;
    const income = cashOutput(spec) * efficiency;
    // Cutting the working lab that keeps a rival's program supplied can
    // remove an advantage even when their treasury is smaller than ours.
    const flow = spec.researchTicks ? (1000 / TICK_MS) / spec.researchTicks * efficiency : 0;
    const suspended = owner.activeDoctrine && flow > 0 && owner.grossResearchRate-flow+1e-9 < owner.researchUpkeep;
    const researchRaid = (suspended ? 15 : owner.grossResearchRate > row.grossResearchRate ? 7 : 0) * labShare(n,spec) * efficiency;
    if (lead <= 0 || income <= 0) return researchRaid;
    const net = income + upkeepChange(owner,share,n.satellite,-1);
    const deniedGold = Math.max(0,Math.min(lead,net)) * horizon;
    return researchRaid + 24 * Math.min(1,deniedGold / Math.max(1,table.barracks.cost));
  });
  const baseProduction = s.players.map(() => 0);
  for (const n of s.nodes) if (n.owner != null) {
    const b = buildingSpec(n,s);
    if (b.troopTicks) baseProduction[n.owner] += 1 / b.troopTicks;
  }
  const strategic = n => {
    if (n.owner == null) return false;
    const b = buildingSpec(n,s), faction = rows[n.owner];
    return faction.land === 1 || b.missile || (faction.doctrine && labShare(n,b) >= 0.4) || supplyStake[n.id] >= Math.max(10,faction.grossGoldRate * horizon * 0.2) ||
      (b.goldTicks && cashOutput(b) > 0 &&
      cashOutput(b) >= faction.grossGoldRate * 0.4) || (b.troopTicks && 1 / b.troopTicks >= baseProduction[n.owner] * 0.4);
  };
  const hostileTraffic = (n) => traffic[n.id].filter((f) => f.player !== player);
  // Allocate repair crews by the city's share of recruitment or income.
  const repairGoal = s.nodes.map(n => {
    if (n.owner !== player || n.phase !== 'idle' || !n.captureValue) return 0;
    const spec = buildingSpec(n,s);
    const income = Math.max(0,cashOutput(spec));
    const recruitment = n.building && spec.troopTicks ? 1 / spec.troopTicks : 0;
    const rate = n.guardRepair ?? REPAIR_PER_GUARD;
    const science = labShare(n,spec);
    if ((!income && !recruitment && !science) || rate <= 0) return 0;
    const natural = (n.baseRepair ?? BASE_REPAIR_PER_SECOND) - (n.isolated ? ISOLATION_DAMAGE : 0);
    const needed = Math.ceil((n.captureValue / horizon - natural) / rate);
    const share = Math.max(science,income ? income / Math.max(income,row.grossGoldRate) : 0,
      recruitment ? recruitment / baseProduction[player] : 0);
    return Math.max(0,Math.min(needed, Math.ceil(row.army * share * .25)));
  });
  const guardGoal = s.nodes.map((n) => {
    const spec = buildingSpec(n, s);
    if (n.satellite && n.isolated && n.building && siegePoints(n) < n.maxCapture * 0.6) {
      const needed = Math.ceil((ISOLATION_DAMAGE - (n.baseRepair ?? BASE_REPAIR_PER_SECOND)) / (n.guardRepair ?? REPAIR_PER_GUARD));
      if (Number.isFinite(needed) && needed < row.army / 3) return Math.max(0,needed);
    }
    // A newly occupied supplier has almost no siege points. Keep a field
    // garrison until the site repairs or an approaching friendly column arrives.
    const critical = strategic(n);
    if (!critical && n.owner === player && n.capturedAt != null && n.capture > 0 && (n.resource || n.building)) {
      const useful = n.resource || spec.troopTicks || spec.goldTicks || spec.intercept || spec.missile ||
        (spec.shield && rivals.some(r => buildingSpec(r,s).missile)) ||
        spec.researchTicks;
      if (!useful) return 1;
      const gun = cityFire(s,n);
      const enemy = pressure[n.id];
      const holding = Math.sqrt(Math.max(0,enemy ** 2 - 2 * gun * siegePoints(n) /
        Math.max(0.01,soldier.power * OCCUPATION_PER_DAMAGE))) - gun * soldier.hp / Math.max(.01,soldier.power);
      const relief = at(n,30)[player] - forces[n.id][player];
      const need = Math.ceil(holding * n.capture * .58 - relief);
      return Math.max(1,Math.min(need,Math.ceil(row.army * .20)));
    }
    if (!critical)
      return n.owner === player && (spec.missile || spec.gold)
        ? Math.min(8, Math.ceil(pressure[n.id] * 0.2))
        : 1;
    const guns = cityFire(s,n) * 2 + (spec.intercept ? spec.intercept.damage / soldier.hp * 10 / spec.intercept.interval : 0);
    const relief = home
      .filter((h) => h !== n && travel[h.id][n.id] <= 35)
      .reduce((max, h) => Math.max(max, forces[h.id][player] * 0.25), 0);
    return Math.max(3, Math.ceil(3 + pressure[n.id] * (0.43 + n.capture * 0.34) - guns - relief));
  });
  const spare = s.nodes.map((n) => {
    if (n.owner !== player) return 0;
    let reserve = Math.max(guardGoal[n.id],repairGoal[n.id]);
    // Check each hostile wave when it lands. Later friendly relief cannot cover an earlier landing.
    for (const horizon of [0, ...hostileTraffic(n).flatMap((f) => [f.eta, f.last])]) {
      const lineup = at(n, horizon);
      const relief = lineup[player] - forces[n.id][player];
      reserve = Math.max(reserve, Math.ceil(opposition(lineup) * 1.15 - relief));
    }
    return Math.max(0, n.troops[player] - reserve);
  });
  // A field army may split during a siege or disengage when incoming defenders outmatch it.
  for (const n of s.nodes) {
    if (n.owner === player || !n.troops[player]) continue;
    const lineup = at(n, 25),
      enemies = opposition(lineup);
    const holding =
      enemies >= lineup[player] * 1.45
        ? 0
        : Math.ceil(enemies * 1.5 + siegePoints(n) / Math.max(0.01, 3 * soldier.power * OCCUPATION_PER_DAMAGE) + cityFire(s,n,player) * 4 + 2);
    spare[n.id] = Math.max(0, n.troops[player] - holding);
  }
  const stations = s.nodes
    .filter((n) => n.owner !== null && buildingSpec(n, s).shield)
    .map((site) => ({ site, shield: buildingSpec(site, s).shield }));
  const interceptors = rivals
    .map((n) => ({ n, gun: buildingSpec(n, s).intercept }))
    .filter((entry) => entry.gun);
  const movement = marchPlanner(s,player,travel,interceptors,home,row,soldier,level.interval,traffic,fieldClock);
  const approachesToRival = rivals.map(r => home.reduce(
    (count, h) => count + Number(Number.isFinite(travel[h.id][r.id])), 0));
  const gateway = s.nodes.map(n => rivals.reduce((count,r,i) =>
    count + Number(Number.isFinite(travel[n.id][r.id]) &&
      approachesToRival[i] === (n.owner === player ? 1 : 0)), 0));
  const cashFlow = row.goldRate, treasury = row.gold;
  const objectives = rivals.length ? rivals : s.nodes.filter(n => n.owner !== player &&
    (n.troops.some((count,id) => id !== player && count) || traffic[n.id].some(f => f.player !== player)));
  function pathsTo(dest, land, hold, transferTicks = 4) {
    const times = s.nodes.map((n) => travel[n.id][dest.id]);
    const next = times.map((eta) => (Number.isFinite(eta) ? dest.id : null));
    const done = new Set();
    for (;;) {
      let via = null;
      for (const n of land)
        if (!done.has(n.id) && Number.isFinite(times[n.id]) && (!via || times[n.id] < times[via.id])) via = n;
      if (!via) break;
      done.add(via.id);
      for (const n of land) {
        const eta = times[via.id] + travel[n.id][via.id] + hold[via.id] + transferTicks;
        if (eta < times[n.id]) {
          times[n.id] = eta;
          next[n.id] = via.id;
        }
      }
    }
    return { times, next };
  }
  const open = s.nodes.map(() => 0);
  const controlDelay = s.nodes.map((n) =>
    n.owner === player
      ? 0
      : Math.ceil(
          8 +
            siegePoints(n) * 0.3 +
            opposition(at(n, 45)) * 1.85 +
            cityFire(s, n, player) * 12 +
            (n.owner !== null ? 12 : 0),
        ),
  );
  // One forward search from all held sites supplies every distant objective.
  // The cost of an intermediate stop includes its projected capture and transfer.
  let approaches;
  function approachesFromHome() {
    const distance = s.nodes.map(n => n.owner === player ? 0 : Infinity);
    const waypoint = s.nodes.map(() => null);
    const visited = new Uint8Array(s.nodes.length);
    for (;;) {
      let via = -1, best = Infinity;
      for (let i = 0; i < distance.length; i++)
        if (!visited[i] && distance[i] < best) { best = distance[i]; via = i; }
      if (via < 0) break;
      visited[via] = 1;
      const depart = best + (s.nodes[via].owner === player ? 0 : controlDelay[via] + 4);
      for (const n of s.nodes) {
        const time = depart + travel[via][n.id];
        if (time < distance[n.id]) {
          distance[n.id] = time;
          waypoint[n.id] = waypoint[via] ?? n;
        }
      }
    }
    return { distance, waypoint };
  }
  function approach(target) {
    let direct = Infinity;
    for (const h of home) direct = Math.min(direct, travel[h.id][target.id]);
    if (Number.isFinite(direct) || s.tick < level.campaignTick || !row.army || !treasury)
      return { distance: direct, waypoint: target };
    approaches ??= approachesFromHome();
    return { distance: approaches.distance[target.id], waypoint: approaches.waypoint[target.id] };
  }
  const routesToTargets = new Map(objectives.map(n => [n.id, approach(n)]));
  // After a flag changes hands its fortifications have to recover. Estimate
  // the nearest rival's affordable counterattack during that first repair.
  const fieldReserves = rivals.filter(r => r.phase === 'idle' && r.troops[r.owner] > 5).map(r => {
    const enemy = r.owner;
    const incoming = traffic[r.id].reduce((sum,f) => sum + (f.player !== enemy ? f.count : 0),0);
    const free = Math.max(0,r.troops[enemy]-Math.max(5,incoming));
    return {r,free,strength:forces[r.id][enemy]/r.troops[enemy]};
  });
  const counterforce = s.nodes.map(n => {
    let best = 0;
    if (n.owner === null || n.owner === player || home.length < 2) return best;
    for (const {r,free,strength} of fieldReserves) {
      if (r === n || r.owner !== n.owner) continue;
      const eta = travel[r.id][n.id];
      const timely = Math.max(0,1-eta/125);
      const force = free*strength*timely;
      if (force <= best) continue;
      const faction = rows[r.owner];
      const fare = marchPrice(s,r.owner,r,n,free);
      const available = faction.gold + Math.max(0,faction.goldRate)*eta*TICK_MS/1000;
      best = Math.max(best,force*Math.min(1,available/Math.max(1,fare)));
    }
    return best;
  });
  // Discount an expensive third-front siege when a rival's growing army can
  // be checked by taking an exposed source of income or reinforcements.
  const contenders = rows.filter(r => r.eliminatedAt == null);
  const armyInThirtySeconds = rows.map(r =>
    r.army + Math.min(Math.max(0, r.capacity - r.army), 30 * r.troopRate));
  const pressureOnLeader = rows.map(r => {
    if (contenders.length < 3 || r.id === player) return 0;
    const runnerUp = Math.max(1, ...contenders.filter(other => other.id !== r.id)
      .map(other => armyInThirtySeconds[other.id]));
    return Math.max(0, Math.min(16, 30 * (armyInThirtySeconds[r.id] / runnerUp - 1)));
  });
  const commitments = new Map();
  const objectiveValue = (n) => {
    const { distance } = routesToTargets.get(n.id);
    const oppositionNow = opposition(at(n, 50));
    const guns = cityFire(s, n, player);
    const siegeWork = siegePoints(n) / Math.max(0.01, soldier.power * OCCUPATION_PER_DAMAGE);
    const forceNeeded = Math.sqrt(oppositionNow ** 2 + 2 * guns *
      (siegeWork + oppositionNow * soldier.hp / Math.max(0.01, soldier.power)));
    const available = home.reduce((sum,h) => sum + (travel[h.id][n.id] <= 100 ? spare[h.id] : 0),0);
    const opportunity = Math.max(0,1 - (forceNeeded / Math.max(1,available)) ** 2);
    // A committed column can still need a second wave. Give it a common
    // objective only while reachable reserves could change the outcome.
    const marching = traffic[n.id].filter(f => f.player === player).reduce((sum,f) => sum + f.count * f.strength,0);
    const engaged = forces[n.id][player] + marching;
    const salvo = s.missiles.find(m => m.player === player && m.to === n.id && !m.defensive &&
      !m.cancelled && m.impact > s.tick);
    const softened = salvo ? Math.max(0,oppositionNow * (1 - salvo.fraction)) : oppositionNow;
    const afterSalvo = salvo ? Math.sqrt(softened ** 2 + 2 * guns *
      (siegeWork + softened * soldier.hp / Math.max(0.01,soldier.power))) : forceNeeded;
    const required = Math.hypot(afterSalvo,counterforce[n.id]*.72) * 1.15 + 5;
    const gap = Math.max(0,required - engaged);
    const fireSupport = Math.max(0,forceNeeded - afterSalvo);
    const front = Math.min(32,(engaged + fireSupport) * 1.25,gap * 2,available * 1.25) *
      Math.min(1,(engaged + available) / required);
    if (front > 0 && engaged + available >= required) commitments.set(n.id,front);
    const leaderAsset = n.owner != null && strategic(n) ? pressureOnLeader[n.owner] : 0;
    const interest = factions?.sites[n.id] ?? 0;
    const balance = interest >= 0 ? interest*(6+18*opportunity) : interest*(engaged ? 12 : 36);
    const otherWar = n.troops.some((v, id) => v > 0 && id !== n.owner && id !== player);
    return (
      (n.owner != null && rows[n.owner].land === 1 ? 15 : 0) +
      Math.min(18,supplyStake[n.id] * 0.5) +
      (commitments.get(n.id) ?? 0) + economicRaid[n.id] * opportunity +
      Math.min(25, Math.max(0, cashOutput(buildingSpec(n, s))) * 5 + (buildingSpec(n, s).troopTicks ? 140 / buildingSpec(n, s).troopTicks : 0)) +
      (otherWar ? 12*(1+Math.min(0,interest)) : 0) -
      distance * 0.22 -
      Math.hypot(forceNeeded,counterforce[n.id]*.72) * 0.3 + leaderAsset + balance -
      Math.sqrt(siegePoints(n)) * 0.7
    );
  };
  let focus = null, bestObjective = -Infinity;
  for (const n of objectives) {
    const value = objectiveValue(n);
    if (!focus || value > bestObjective) { focus = n; bestObjective = value; }
  }
  let stage = null,
    stageValue = -Infinity,
    waveGoal = 0;
  const waypoint = focus && routesToTargets.get(focus.id).waypoint;
  if (waypoint) {
    // A defended breach needs a much deeper reserve than an undefended flag.
    const gun = cityFire(s, waypoint, player);
    const defenders = opposition(at(waypoint, 55));
    const siege = Math.sqrt(defenders ** 2 + 2 * gun * (10 * defenders + siegePoints(waypoint)));
    waveGoal = Math.ceil(1.35 * Math.hypot(siege, counterforce[waypoint.id]*.72) + 18);
    for (const n of home) {
      const eta = travel[n.id][waypoint.id];
      if (!Number.isFinite(eta) || n.phase !== 'idle') continue;
      const exposed = movement.directLoss(n,waypoint,spare[n.id]);
      const supply = home.reduce(
        (sum, h) =>
          sum +
          (h !== n && Number.isFinite(travel[h.id][n.id])
            ? Math.min(18, spare[h.id]) * Math.max(0, 1 - travel[h.id][n.id] / 120)
            : 0),
        0,
      );
      const inbound = traffic[n.id].reduce((sum,f) => sum + (f.player === player && f.eta <= 100 ? f.count : 0),0);
      const assembled = Math.max(0,spare[n.id] + inbound - exposed);
      const value =
        -eta * 0.5 - exposed * 0.25 + Math.min(waveGoal,assembled) * 0.35 + Math.min(55, supply) * 0.15;
      if (value > stageValue) {
        stageValue = value;
        stage = n;
      }
    }
  }
  const rally = stage && pathsTo(stage, home, open);
  const ctx = {
    s,
    player,
    soldier,
    level,
    factions,
    rows,
    row,
    table,
    cashFlow,
    focus,
    commitment: commitments.get(focus?.id) ?? 0,
    waypoint,
    stage,
    rally,
    relayTimes: target => pathsTo(target, home, open, level.interval).times,
    waveGoal,
    gateway,
    supplyStake,
    economicRaid,
    stations,
    fields,
    fieldClock,
    movement,
    counterforce,
    home,
    rivals,
    travel,
    at,
    opposition,
    traffic,
    forces,
    lineStrength,
    pressure,
    spare,
    guardGoal,
    repairGoal,
    strategic,
  };
  ctx.values = strategicValues(ctx);
  ctx.budget = operatingBudget(ctx, ctx.values.horizon, nextStrategyTick(s.tick+1,player,level) - s.tick);
  ctx.marchReserve = ctx.values.reserve;
  ctx.desiredFlow = (ctx.values.fund + ctx.values.reserve) / ctx.values.horizon +
    home.reduce((sum, n) => {
      const w = buildingSpec(n,s).missile;
      return sum + (n.missileTarget != null && w ? 10 * w.cost / w.interval : 0);
    }, 0);
  return ctx;
}

export function cityFire(s, n, attacker) {
  const hp = attacker == null ? Math.max(1,...s.players.filter(p => p.id !== n.owner && p.eliminatedAt == null).map(p => (p.soldier ?? SOLDIER).hp)) :
    (s.players[attacker]?.soldier ?? SOLDIER).hp;
  if (n.owner === null) return 0;
  const spec = buildingSpec(n, s);
  return (
    (spec.shotTicks ? ((1000 / TICK_MS) / spec.shotTicks) * Math.min(1, spec.shotDamage / hp) : 0) +
    ((n.turretReady.length * (1000 / TICK_MS)) / DEFENSES.turret.interval) *
      Math.min(1, DEFENSES.turret.damage / hp)
  );
}

export function sendCount(n, player, to, count) {
  const percent = Math.min(100, Math.ceil((100 * count) / n.troops[player]));
  return { type: 'send', from: n.id, to: to.id, percent };
}

export function marchCost(s, player, order) {
  return dispatchQuote(s, player, s.nodes[order.from], s.nodes[order.to], order.percent).cost;
}

export function affordableSend(ctx, order, budget = ctx.row.gold) {
  const { s, player } = ctx;
  if (marchCost(s, player, order) <= budget) return order;
  let lo = 0,
    hi = order.percent;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (marchCost(s, player, { ...order, percent: mid }) <= budget) lo = mid;
    else hi = mid - 1;
  }
  return lo ? { ...order, percent: lo } : null;
}
