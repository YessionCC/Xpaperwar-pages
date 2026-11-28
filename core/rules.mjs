// The authority owns this state and calls step exactly once per simulation tick.
// State and commands use ordinary JSON values so the same rules run on a server.
import { productionPercent, landShare, landFees } from './economy.mjs';
import { advanceFields } from './flux-fields.mjs';
import { updateAirDefense } from './air-defense.mjs';
import { MAPS } from './maps.mjs';
import { BUILDINGS, buildingSpec, buildingTable, captureThreshold, maxLevel, upgradeCost, DEFENSES, fitsSite, turretLimit, wallLevel, wallMaxHP } from './buildings.mjs';
import { applyResearchCommand, doctrineEffect, doctrineModifiers, doctrineUpkeep, hasTechnology, settleResearchFlow, syncDoctrines, synthesisIncome, technologyForBuilding } from './technology.mjs';
import { routeBlocker } from './geography.mjs';
import { worldDistance, departureDelay, interceptColumns, interceptImpact, blastGarrison } from './ranged.mjs';
import { dispatchQuote, SATELLITE_COST, ISOLATION_DAMAGE, placementIssue, territoryOwner } from './territory.mjs';
export { MAPS, BUILDINGS, worldDistance, departureDelay };
export const TICK_MS = 100;
export const PROTOCOL_VERSION = 25;
export const STARTING_GOLD = 78;
export const STARTING_ARMY = 36;
export const FACTIONS = ['青锋军', '赤岩军', '金沙军', '紫霄军', '苍岚军', '绯羽军'];
export const SOLDIER = Object.freeze({ hp: 150, power: 15 });
const SECONDS_PER_TICK = TICK_MS / 1000;
export const DRAW = -1;
export const OCCUPATION_PER_DAMAGE = 0.1;
export const BASE_REPAIR_PER_SECOND = 0.2;
export const REPAIR_PER_GUARD = 0.15;

export function remainingPoints(node) {
  return node.maxCapture - node.captureValue;
}

export function siegePoints(node) {
  return remainingPoints(node) + (node.wallHP ?? 0);
}

function damageSite(n, points) {
  const absorbed = Math.min(n.wallHP ?? 0, points);
  if (absorbed) n.wallHP = Math.max(0, Number((n.wallHP - absorbed).toFixed(6)));
  setCaptureDamage(n, n.captureValue + points - absorbed);
}

export function repairPerSecond(node, state) {
  if (node.phase !== 'idle') return 0;
  const guards = node.owner === null ? 0 : node.troops[node.owner];
  const net = (node.baseRepair ?? BASE_REPAIR_PER_SECOND) + guards * (node.guardRepair ?? REPAIR_PER_GUARD)
    - (node.isolated ? ISOLATION_DAMAGE : 0);
  if (net > 0 && !node.captureValue && (node.wallHP == null || node.wallHP >= wallMaxHP(node))) return 0;
  if (net < 0 && siegePoints(node) <= 0) return 0;
  return net > 0 ? net * (doctrineModifiers(state,node.owner)?.repair ?? 1) : net;
}

export function setCaptureDamage(node, damage) {
  node.captureValue = Math.max(0, Math.min(node.maxCapture, Math.round(damage * 1e6) / 1e6));
  node.capture = node.captureValue / node.maxCapture;
}

export function recruit(state, player) {
  state.players[player].recruited++;
  const soldier = state.players[player].soldier ?? SOLDIER;
  const unit = { id: state.nextUnit++, ...soldier };
  const training = doctrineModifiers(state,player);
  if (training?.power) {
    unit.trained = true;
    if (doctrineEffect(state,player,'breakthrough')) unit.breakthrough = true;
    unit.hp = Math.round(soldier.hp * training.hp);
    unit.power = Math.round(soldier.power * training.power);
  }
  return unit;
}

function log(state, text, march) {
  const event = {tick:state.tick,text};
  if (march) event.march = march;
  state.events.push(event);
  if (state.events.length > 40) state.events.shift();
}

function makeSite(state, source, owner, building, soldiers) {
  const spec = buildingTable(state)[building ?? 'empty'];
  return {
    ...source,
    capitalOf: source.capitalOf ?? null,
    originalBuilding: building ?? 'empty',
    owner,
    building,
    units: state.players.map((p) =>
      p.id === owner ? Array.from({ length: soldiers }, () => recruit(state, owner)) : [],
    ),
    troops: state.players.map((p) => (p.id === owner ? soldiers : 0)),
    battleHP: null,
    captureValue: 0,
    maxCapture: captureThreshold(source, spec),
    productionTicks: 0,
    workRemainder: 0,
    level: 1, wallHP: null, turretReady: [], nextInterceptTick: 0,
    nextShotTick: 0,
    missileTarget: null,
    lastIntercept: null,
    capturedAt: null,
    capture: 0,
    claimant: null,
    abandonedAt: null,
    abandonedBy: null,
    phase: 'idle',
  };
}

export function createGame(mapId = MAPS[0].id, seed = 0) {
  const map = typeof mapId === 'object' ? mapId : MAPS.find((m) => m.id === mapId);
  if (!map) throw new RangeError('地图不存在');
  const factions = Math.max(...map.nodes.map((n) => n.capitalOf ?? -1)) + 1;
  const players = Array.from({ length: factions }, (_, id) => ({
    id,
    faction: id,
    gold: STARTING_GOLD,
    casualties: 0,
    recruited: 0,
    income: 0,
    expenseRemainder: 0,
    eliminatedAt: null,
    research: 0,
    unlocks: [],
    doctrine: null,
    activeDoctrine: null,
  }));
  const state = { nextUnit: 1, players };
  const nodes = map.nodes.map(source => makeSite(state, source, source.capitalOf ?? null,
    source.capitalOf != null ? 'capital' : source.building ?? null, STARTING_ARMY));
  return {
    ...state,
    version: PROTOCOL_VERSION,
    seed: seed >>> 0,
    tick: 0,
    mapId: map.id,
    contest: map.contest ?? null,
    distanceScale: map.viewScale ?? { x: 1, y: 1 },
    players,
    nodes,
    fleets: [],
    shots: [],
    missiles: [],
    interceptors: [],
    events: [],
    winner: null,
    nextFleet: 1,
    nextShot: 1,
  };
}

export function travelTicks(s, a, b) {
  const distance = worldDistance(s, a, b);
  return Math.max(5, Math.round(distance * 74));
}

function isNode(s, id) {
  return Number.isInteger(id) && id >= 0 && id < s.nodes.length;
}

export function canDispatch(node, player) {
  return node.units[player].length > 0;
}

export function buildRestriction(s, player, node, building, previous = null) {
  const table = buildingTable(s);
  if (!isNode(s, node) || !Object.hasOwn(table, building) || !Number.isFinite(table[building].cost))
    return '无法建造此建筑';
  const n = s.nodes[node];
  if (s.winner !== null) return '战局已结束';
  if (n.owner !== player) return '需先占领此地';
  if (n.building !== previous) return '建筑已变化';
  if (!fitsSite(n, table[building])) return '地块类型不符';
  if (n.building === building) return '当前建筑';
  if (n.phase !== 'idle' || n.troops.some((count, i) => i !== player && count > 0))
    return '交战期间无法建造';
  const tech = technologyForBuilding(s,building);
  if (tech && !hasTechnology(s,player,tech)) return '需要科研解锁';
  if (s.players[player].gold < table[building].cost) return '金币不足';
  return '';
}

export function improvement(s, player, id, item) {
  if (!isNode(s, id) || !['upgrade', 'wall', 'turret'].includes(item))
    return { count: 0, cost: null, reason: '项目不可用' };
  const n = s.nodes[id];
  const level = n?.level ?? 1;
  const count = item === 'upgrade' ? level : item === 'wall' ? wallLevel(n) : n.turretReady.length;
  let cost = item === 'upgrade' ? upgradeCost(n, s) : DEFENSES[item]?.cost;
  if (item === 'wall' && count > 0) cost = DEFENSES.wall.upgradeCost;
  if (item === 'turret') cost += (count ?? 0) * DEFENSES.turret.nextSlotCost;
  let reason = '';
  if (s.winner !== null) reason = '战局已结束';
  else if (n.owner !== player) reason = '需先占领此地';
  else if (item === 'upgrade' && maxLevel(n.building) === 1) reason = '该建筑无法升级';
  else if (item === 'upgrade' && level >= maxLevel(n.building)) reason = '已达最高等级';
  else if (item === 'upgrade' && level >= maxLevel(n.building,s,player)) reason = '需要科研解锁';
  else if (item === 'wall' && count >= 2) reason = '已达最高等级';
  else if (item === 'wall' && count === 1 && !hasTechnology(s,player,'reinforcedWalls')) reason = '需要科研解锁';
  else if (item === 'turret' && count >= turretLimit(n.building,n.satellite,s,player)) {
    const extraSlot = count > 0 && count === turretLimit(n.building,n.satellite);
    reason = extraSlot ? '需要科研解锁' : '炮塔位已满';
  }
  else if (n.phase !== 'idle' || n.troops.some((v,i) => i !== player && v)) reason = '交战期间无法施工';
  else if (s.players[player].gold < cost) reason = '金币不足';
  return { count, cost, reason };
}

export function missileTargetIssue(target, player) {
  if (target.owner === player)
    return target.troops.some((count,i) => i !== player && count > 0) ? '' : '己方地块没有入侵驻军';
  return siegePoints(target) > 0 ? '' : '地块点数已归零';
}

function strategicTargetIssue(target, player) {
  if (target.troops.some((count, id) => id !== player && count > 0)) return '';
  if (target.owner === null) return '中立地块没有敌军';
  return missileTargetIssue(target, player);
}

export function missileAbortsAt(m, target) {
  if (m.defensive !== (target.owner === m.player)) return true;
  return !!(m.kind === 'strategic' ? strategicTargetIssue(target, m.player) : missileTargetIssue(target, m.player));
}

export function strategicReadiness(s, player, base) {
  const weapon = buildingSpec(base, s).strategic;
  if (!weapon || base.owner !== player || !s.players[player] || s.winner !== null) return '发射基地不可用';
  const tech = technologyForBuilding(s, base.building);
  if (tech && !hasTechnology(s, player, tech)) return '需要科研解锁';
  if (base.operationPaused) return '维护费不足，基地停摆';
  if (s.tick < base.nextShotTick) return '洲际导弹装填中';
  if (s.players[player].gold < weapon.cost) return '单发军费不足';
  return '';
}

export function strategicLaunchRestriction(s, player, source, dest) {
  if (!isNode(s, source) || !isNode(s, dest)) return '请选择地块';
  if (source === dest) return '基地不能轰炸自身';
  return strategicReadiness(s, player, s.nodes[source]) || strategicTargetIssue(s.nodes[dest], player);
}

export function missileRestriction(s, player, source, dest) {
  if (!isNode(s, source) || !isNode(s, dest)) return '请选择地块';
  if (source === dest) return '基地不能轰炸自身';
  const base = s.nodes[source], target = s.nodes[dest], weapon = buildingSpec(base, s).missile;
  if (!weapon || base.owner !== player || s.winner !== null) return '发射基地不可用';
  const reason = missileTargetIssue(target, player);
  if (reason) return reason;
  if (worldDistance(s, base, target) > weapon.range) return '目标超出射程';
  return '';
}

export function applyCommand(s, player, cmd) {
  if (s.winner !== null || !Number.isInteger(player) || !s.players[player] || s.players[player].eliminatedAt != null || !cmd) return false;
  if (cmd.type === 'toggleField') {
    if (!isNode(s,cmd.node) || typeof cmd.enabled !== 'boolean') return false;
    const n = s.nodes[cmd.node];
    if (n.owner !== player || !buildingSpec(n,s).field || (n.fieldEnabled !== false) === cmd.enabled) return false;
    n.fieldEnabled = cmd.enabled;
    if (!cmd.enabled) {
      n.fieldActive = false;
      delete n.fieldUnfunded;
    }
    return true;
  }
  if (cmd.type === 'abandon') {
    if (!isNode(s, cmd.node) || s.nodes[cmd.node].owner !== player) return false;
    const node = s.nodes[cmd.node];
    releaseSite(s, node);
    syncBuildingOperations(s);
    log(s, FACTIONS[player] + '放弃' + node.name);
    return true;
  }
  if (cmd.type === 'found') {
    if (s.players[player].gold < SATELLITE_COST || placementIssue(s, player, cmd)) return false;
    const id = s.nodes.length;
    const source = { id, x: cmd.x, y: cmd.y, capitalOf: null, satellite: true, isolated: false,
      capturePoints: 36, name: '卫星镇 ' + (1 + s.nodes.filter(n => n.satellite).length) };
    s.nodes.push(makeSite(s, source, player, null, 0));
    s.players[player].gold -= SATELLITE_COST;
    syncBuildingOperations(s);
    log(s, FACTIONS[player] + '建立' + source.name);
    return true;
  }
  if (cmd.type === 'improve') {
    const { cost, count, reason } = improvement(s, player, cmd.node, cmd.item);
    if (reason || cmd.existing !== count) return false;
    const n = s.nodes[cmd.node];
    s.players[player].gold -= cost;
    if (cmd.item === 'upgrade') {
      const before = buildingSpec(n, s);
      n.level++;
      n.maxCapture += buildingSpec(n, s).capture - before.capture;
      setCaptureDamage(n, n.maxCapture * n.capture);
      log(s, n.name + '升至 ' + n.level + ' 级');
    } else {
      if (cmd.item === 'wall') {
        const fraction = count ? n.wallHP / wallMaxHP(n) : 1;
        n.wallLevel = count + 1;
        n.wallHP = fraction * (count ? DEFENSES.wall.upgradedHP : DEFENSES.wall.hp);
      } else n.turretReady.push(s.tick);
      log(s, n.name + (cmd.item === 'wall' && count ? '城墙升至 2 级' : '建成' + DEFENSES[cmd.item].name));
    }
    syncBuildingOperations(s);
    return true;
  }
  if (cmd.type === 'unlock' || cmd.type === 'doctrine') return applyResearchCommand(s,player,cmd,FACTIONS[player]);
  if (cmd.type === 'launchStrategic') {
    if (strategicLaunchRestriction(s, player, cmd.from, cmd.to)) return false;
    const base = s.nodes[cmd.from], target = s.nodes[cmd.to], weapon = buildingSpec(base, s).strategic;
    const flight = Math.max(weapon.minFlight, Math.ceil(worldDistance(s, base, target) / (weapon.speed * SECONDS_PER_TICK)));
    const impact = s.tick + flight;
    s.players[player].gold -= weapon.cost;
    base.nextShotTick = s.tick + weapon.interval;
    s.missiles.push({id:s.nextShot++, kind:'strategic', from:base.id, to:target.id, player,
      start:s.tick, impact, until:impact+24, defensive:target.owner === player,
      blastRadius:weapon.radius, fraction:weapon.fraction, minGarrison:weapon.minGarrison, siege:weapon.siege});
    syncBuildingOperations(s);
    log(s, base.name + '向' + target.name + '发射洲际导弹，花费 ' + weapon.cost + ' 金');
    return true;
  }
  if (cmd.type === 'target') {
    if (!isNode(s, cmd.from)) return false;
    const base = s.nodes[cmd.from];
    if (!buildingSpec(base, s).missile || base.owner !== player) return false;
    if (cmd.to !== null && missileRestriction(s, player, cmd.from, cmd.to)) return false;
    base.missileTarget = cmd.to;
    return true;
  }
  if (cmd.type === 'build' || cmd.type === 'replace') {
    const previous = cmd.type === 'replace' ? cmd.previous : null;
    if (cmd.type === 'replace' && typeof previous !== 'string') return false;
    if (buildRestriction(s, player, cmd.node, cmd.building, previous)) return false;
    const n = s.nodes[cmd.node], spec = buildingTable(s)[cmd.building];
    s.players[player].gold -= spec.cost;
    resetWeapon(s, n);
    n.building = cmd.building;
    n.level = 1;
    n.turretReady.splice(turretLimit(n.building,n.satellite,s,player));
    n.maxCapture = captureThreshold(n, spec);
    setCaptureDamage(n, n.capture * n.maxCapture);
    n.productionTicks = 0;
    n.workRemainder = 0;
    syncBuildingOperations(s);
    log(s, n.name + (previous ? '改建为' : '建成') + spec.name);
    return true;
  }
  if (
    cmd.type !== 'send' ||
    !isNode(s, cmd.from) ||
    !isNode(s, cmd.to) ||
    cmd.from === cmd.to ||
    !Number.isInteger(cmd.percent) ||
    cmd.percent < 1 ||
    cmd.percent > 100
  )
    return false;
  const from = s.nodes[cmd.from],
    to = s.nodes[cmd.to];
  if (routeBlocker(s.mapId, from, to) || !canDispatch(from, player)) return false;
  const { count, cost } = dispatchQuote(s, player, from, to, cmd.percent);
  if (s.players[player].gold < cost) return false;
  s.players[player].gold -= cost;
  const units = from.units[player].splice(0, count);
  from.troops[player] = from.units[player].length;
  if (from.battleHP) from.battleHP[player] -= health(units);
  if (from.claimant === player && !canDispatch(from, player)) from.claimant = null;
  if (from.phase !== 'idle' && !from.troops.some((v, id) => id !== from.owner && v > 0)) {
    from.phase = 'idle';
    from.battleHP = null;
  }
  s.fleets.push({
    id: s.nextFleet++,
    player,
    from: from.id,
    to: to.id,
    count,
    units,
    ranks: units.map((_, i) => i),
    arrived: 0,
    start: s.tick,
    duration: travelTicks(s, from, to),
  });
  syncBuildingOperations(s);
  log(s, from.name + '向' + to.name + '派遣 ' + count + ' 兵，花费 ' + cost + ' 金',
    {player,from:from.id,to:to.id,toOwner:to.owner,count});
  return true;
}

function health(units) {
  return units.reduce((total, unit) => total + unit.hp, 0);
}

function strength(units) {
  return units.reduce((sum, soldier) => sum + soldier.power, 0);
}

// Damage is focused down the defending line. Wounds travel with a surviving soldier.
function damageLine(state, node, player, damage) {
  const line = node.units[player];
  let dead = 0;
  while (damage > 0 && dead < line.length) {
    const soldier = line[dead];
    const hit = Math.min(soldier.hp, damage);
    soldier.hp = Math.round((soldier.hp - hit) * 1e6) / 1e6;
    damage -= hit;
    if (soldier.hp > 0) break;
    dead++;
  }
  if (dead) {
    line.splice(0, dead);
    state.players[player].casualties += dead;
    node.troops[player] = line.length;
  }
}

function impact(state, shot) {
  if (shot.fleetId !== undefined) return interceptImpact(state, shot);
  const node = state.nodes[shot.node],
    line = node.units[shot.target];
  const index = line.findIndex((u) => u.id === shot.unitId);
  shot.hit = index >= 0 && node.owner === shot.player && (shot.slot === undefined || shot.slot < node.turretReady.length);
  if (!shot.hit) return;
  const unit = line[index];
  unit.hp = Math.max(0, unit.hp - shot.damage);
  if (unit.hp === 0) {
    line.splice(index, 1);
    node.troops[shot.target] = line.length;
    state.players[shot.target].casualties++;
  }
}

function updateContest(n) {
  const present = n.troops.map((count, id) => count ? id : null).filter(id => id !== null);
  const invader = present.find(id => id !== n.owner);
  n.phase = present.length > 1 ? 'battle' : invader !== undefined ? 'capture' : 'idle';
  n.claimant = n.phase === 'capture' ? invader : null;
  n.battleHP = n.phase === 'battle' ? n.units.map(health) : null;
}

function releaseSite(s, n) {
  const previous = n.owner;
  resetWeapon(s, n);
  n.owner = null;
  n.abandonedAt = s.tick;
  n.abandonedBy = previous;
  n.capturedAt = null;
  n.productionTicks = n.workRemainder = 0;
  n.isolated = false;
  for (const base of s.nodes)
    if (base.missileTarget === n.id && base.owner === previous) base.missileTarget = null;
  for (const m of s.missiles)
    if (m.to === n.id && m.defensive && m.impact >= s.tick) m.cancelled = true;
  updateContest(n);
}

function resolveNode(s, n) {
  const invader = s.players.find(p => p.id !== n.owner && n.units[p.id].length > 0)?.id;
  if (invader === undefined) {
    n.phase = 'idle';
    n.claimant = null;
    n.battleHP = null;
    const repair = repairPerSecond(n,s) * SECONDS_PER_TICK;
    if (repair < 0) damageSite(n, -repair);
    else if (repair > 0) {
      const city = Math.min(n.captureValue, repair);
      setCaptureDamage(n, n.captureValue - city);
      if (n.wallHP != null) n.wallHP = Math.min(wallMaxHP(n), n.wallHP + repair - city);
    }
    return;
  }
  const building = buildingSpec(n, s);
  const armies = s.players.filter((p) => n.units[p.id].length > 0).map((p) => p.id);
  if (
    n.owner !== null &&
    building.shotTicks > 0 &&
    s.tick >= n.nextShotTick
  ) {
    const target = armies
      .filter((p) => p !== n.owner)
      .reduce((a, b) => (n.troops[b] > n.troops[a] ? b : a));
    const line = n.units[target];
    const unit = line[line.length - 1]; // The garrison focuses the rear of the attacking line.
    s.shots.push({
      id: s.nextShot++,
      node: n.id,
      player: n.owner,
      target,
      unitId: unit.id,
      ...(unit.orbitDelay ? {orbitDelay:unit.orbitDelay} : {}),
      start: s.tick,
      impact: s.tick + 4,
      until: s.tick + 9,
      damage: building.shotDamage,
      hit: false,
    });
    n.nextShotTick = s.tick + building.shotTicks;
  }
  if (n.owner !== null && n.turretReady.length) {
    // Reserve damage already in flight so independent emplacements can divide their fire.
    const reserved = new Map();
    for (const shot of s.shots) if (shot.node === n.id && shot.fleetId === undefined &&
        shot.player === n.owner && shot.impact > s.tick)
      reserved.set(shot.unitId, (reserved.get(shot.unitId) ?? 0) + shot.damage);
    const gun = DEFENSES.turret;
    for (let slot = 0; slot < n.turretReady.length; slot++) {
      if (s.tick < n.turretReady[slot]) continue;
      let target, unit, hp = Infinity;
      for (const id of armies) {
        if (id === n.owner) continue;
        for (const u of n.units[id]) {
          const left = u.hp - (reserved.get(u.id) ?? 0);
          if (left > 0 && left < hp) { target = id; unit = u; hp = left; }
        }
      }
      if (!unit) break;
      reserved.set(unit.id, (reserved.get(unit.id) ?? 0) + gun.damage);
      s.shots.push({ id: s.nextShot++, node: n.id, slot, player: n.owner, target, unitId: unit.id,
        ...(unit.orbitDelay ? {orbitDelay:unit.orbitDelay} : {}),
        start: s.tick, impact: s.tick + gun.flight, until: s.tick + gun.flight + 5, hit: false, damage: gun.damage });
      n.turretReady[slot] = s.tick + gun.interval;
    }
  }
  if (n.claimant !== null && !n.units[n.claimant].length) n.claimant = null;
  if (n.isolated) damageSite(n, ISOLATION_DAMAGE * SECONDS_PER_TICK);
  if (armies.length > 1) {
    n.battleHP ??= n.units.map(health);
    n.phase = 'battle';
    // Read all strengths before applying losses. Each soldier commits one damage budget per tick,
    // split across hostile factions in proportion to the opposing headcount.
    const count = n.troops.reduce((a, b) => a + b, 0);
    const incoming = n.troops.map(() => 0);
    for (const attacker of armies) {
      const damage = strength(n.units[attacker]) * SECONDS_PER_TICK;
      for (const defender of armies) {
        if (attacker !== defender)
          incoming[defender] += (damage * n.troops[defender]) / (count - n.troops[attacker]);
      }
    }
    for (const defender of armies) damageLine(s, n, defender, incoming[defender]);
    return;
  }
  n.battleHP = null;
  const work = strength(n.units[invader]) * SECONDS_PER_TICK;
  n.phase = 'capture';
  n.claimant = invader;
  damageSite(n, work * OCCUPATION_PER_DAMAGE);
  if (siegePoints(n) > 0) return;
  for (const base of s.nodes) if (base.missileTarget === n.id &&
      (base.owner === n.owner || base.owner === invader)) base.missileTarget = null;
  resetWeapon(s, n);
  n.owner = invader;
  n.abandonedAt = n.abandonedBy = null;
  n.capturedAt = s.tick;
  n.productionTicks = 0;
  n.workRemainder = 0;
  log(s, n.name + '已被' + FACTIONS[invader] + '占领');
  // A takeover leaves zero points. The new garrison starts repairing on the next tick.
  n.phase = 'idle';
  n.claimant = null;
}

// Resolve all losses and changes of ownership before sharing recruitment slots among sites.
function produce(s, n, rows) {
  if (n.owner === null) return;
  if (n.operationPaused) {
    // A deadline equal to this tick still had one tick left before the clock advanced.
    if (n.nextShotTick >= s.tick && buildingSpec(n,s).strategic) n.nextShotTick++;
    return;
  }
  const percent = productionPercent(n);
  if (percent === 0) return;
  const work = (n.workRemainder ?? 0) + percent;
  // Carry fractions across combat and repairs, including non-integer percentages.
  if (work < 100 - 1e-9) {
    n.workRemainder = work;
    return;
  }
  n.workRemainder = Math.max(0, work - 100);
  n.productionTicks++;
  const building = buildingSpec(n, s), row = rows[n.owner];
  if (building.troopTicks && n.productionTicks % building.troopTicks === 0 && row.army < row.capacity) {
    row.army++;
    const unit = recruit(s, n.owner);
    n.units[n.owner].push(unit);
    n.troops[n.owner]++;
    if (n.battleHP) n.battleHP[n.owner] += unit.hp;
    else if (n.phase === 'capture') updateContest(n);
  }
  if (building.researchTicks && n.productionTicks % building.researchTicks === 0) s.players[n.owner].research++;
  if (building.goldTicks && n.productionTicks % building.goldTicks === 0) {
    s.players[n.owner].gold += building.gold;
    s.players[n.owner].income += building.gold;
  }
}

export function factionStats(state) {
  const rows = state.players.map(p => Object.assign({}, p, {
    stationed: 0,
    moving: 0,
    army: 0,
    capacity: 0,
    troopRate: 0,
    goldRate: 0,
    grossGoldRate: 0,
    syntheticGoldRate: 0,
    diversion: 0,
    operatingUpkeep: 0,
    fieldGoldRate: 0,
    fieldResearchRate: 0,
    upkeep: 0,
    researchRate: 0,
    grossResearchRate: 0,
    researchUpkeep: 0,
    land: 0,
    nativeSites: 0,
    administration: 0,
    capitals: 0,
  }));
  for (const n of state.nodes) {
    n.troops.forEach((count, id) => (rows[id].stationed += count));
    if (n.owner === null) continue;
    const row = rows[n.owner];
    row.land++;
    if (!n.satellite) row.nativeSites++;
    if (n.capitalOf !== null) row.capitals++;
    const spec = buildingSpec(n, state);
    row.capacity += spec.capacity;
    if (state.winner !== null || n.operationPaused) continue;
    const efficiency = productionPercent(n) / 100;
    row.operatingUpkeep += spec.goldUpkeep ?? 0;
    if (spec.field && n.fieldActive) {
      row.fieldGoldRate += spec.field.goldPerSecond;
      row.fieldResearchRate += spec.field.researchPerSecond;
    }
    if (spec.troopTicks) row.troopRate += efficiency / (spec.troopTicks * SECONDS_PER_TICK);
    row.diversion += (spec.incomeDiversion ?? 0) * efficiency;
    if (spec.researchTicks) row.grossResearchRate += efficiency / (spec.researchTicks * SECONDS_PER_TICK);
    if (spec.goldTicks) row.grossGoldRate += efficiency * spec.gold / (spec.goldTicks * SECONDS_PER_TICK);
  }
  for (const f of state.fleets) rows[f.player].moving += f.units.length;
  const share = landShare(state);
  for (const r of rows) {
    if (state.winner === null)
      Object.assign(r, landFees(r.nativeSites, r.land - r.nativeSites, share));
    r.researchUpkeep = state.winner === null ? doctrineUpkeep(state,r.id) : 0;
    r.researchRate = r.grossResearchRate - r.researchUpkeep - r.fieldResearchRate;
    if (state.winner === null && doctrineEffect(state,r.id,'synthesis')) {
      r.syntheticGoldRate = synthesisIncome(r.grossResearchRate);
      r.grossGoldRate += r.syntheticGoldRate;
    }
    r.goldRate = r.grossGoldRate - r.diversion - r.upkeep - r.operatingUpkeep - r.fieldGoldRate;
    r.army = r.moving + r.stationed;
    if (r.army >= r.capacity) r.troopRate = 0;
  }
  return rows;
}

export function resetWeapon(s, node) {
  delete node.operationPaused;
  delete node.fieldUnfunded;
  delete node.fieldActive;
  delete node.fieldEnabled;
  node.missileTarget = node.lastIntercept = null;
  node.nextShotTick = node.nextInterceptTick = s.tick;
  node.turretReady.fill(s.tick);
  s.shots = s.shots.filter(shot => shot.node !== node.id || shot.impact <= s.tick);
  s.interceptors = s.interceptors.filter(q => q.node !== node.id || q.ended != null);
  for (const missile of s.missiles) if (missile.from === node.id && missile.impact >= s.tick) missile.cancelled = true;
}

// Allocate the next interval of paid work from one treasury per faction.
// Land fees and the fraction already owed are reserved before authorizing
// work. Production and the eventual whole-coin debit use the same selection.
export function syncBuildingOperations(s) {
  const table = buildingTable(s);
  let funds, anyPaused = false;
  for (const n of s.nodes) {
    const base = table[n.building];
    if (n.owner == null || !(base?.incomeDiversion || base?.goldUpkeep)) {
      if (n.operationPaused) delete n.operationPaused;
      continue;
    }
    if (!funds) {
      const native = s.players.map(() => 0), satellites = s.players.map(() => 0);
      for (const site of s.nodes) {
        if (site.owner != null) (site.satellite ? satellites : native)[site.owner]++;
      }
      const share = landShare(s);
      funds = s.players.map(p => p.gold - (p.expenseRemainder ?? 0) -
        landFees(native[p.id],satellites[p.id],share).upkeep * SECONDS_PER_TICK);
    }
    const spec = buildingSpec(n,s);
    const cost = ((spec.goldUpkeep ?? 0) + (spec.incomeDiversion ?? 0)*productionPercent(n)/100) * SECONDS_PER_TICK;
    if (cost > 0 && funds[n.owner]+1e-9 < cost) {
      n.operationPaused = true;
      anyPaused = true;
    } else {
      funds[n.owner] -= cost;
      if (n.operationPaused) delete n.operationPaused;
    }
  }
  syncDoctrines(s);
  return anyPaused;
}

function strategicImpact(s, m, center) {
  for (const site of s.nodes) {
    const falloff = 1 - worldDistance(s, center, site) / m.blastRadius;
    if (falloff <= 0) continue;
    const overflow = blastGarrison(s, site, {player:m.player, fraction:m.fraction * falloff, minGarrison:m.minGarrison});
    // Half of the local blast always reaches enemy fortifications. The rest
    // reaches them if the garrison cannot absorb its share.
    if (site.owner !== null && site.owner !== m.player) damageSite(site, m.siege * falloff * (1 + overflow) / 2);
    updateContest(site);
  }
}

function resolveMissiles(s) {
  s.missiles = s.missiles.filter(m => m.until > s.tick);
  for (const m of s.missiles) {
    const target = s.nodes[m.to];
    if (m.cancelled || m.impact < s.tick) continue;
    if (m.from === m.to || missileAbortsAt(m, target)) m.cancelled = true;
  }
  updateAirDefense(s, SECONDS_PER_TICK);
  let struck = false;
  for (const m of s.missiles) {
    if (m.cancelled || m.impact !== s.tick) continue;
    const target = s.nodes[m.to];
    if (missileAbortsAt(m, target)) { m.cancelled = true; continue; }
    if (m.kind === 'strategic') strategicImpact(s, m, target);
    else {
      const overflow = blastGarrison(s, target, m);
      if (!m.defensive && overflow > 0) damageSite(target, m.siege * overflow);
    }
    struck = true;
  }
  if (struck) for (const m of s.missiles) {
    if (!m.cancelled && m.impact > s.tick && missileAbortsAt(m, s.nodes[m.to])) m.cancelled = true;
  }
  for (const base of s.nodes) {
    if (base.missileTarget === null) continue;
    if (missileRestriction(s, base.owner, base.id, base.missileTarget)) { base.missileTarget = null; continue; }
    const weapon = buildingSpec(base, s).missile, p = s.players[base.owner];
    if (base.operationPaused || s.tick < base.nextShotTick || p.gold < weapon.cost) continue;
    p.gold -= weapon.cost;
    base.nextShotTick = s.tick + weapon.interval;
    s.missiles.push({ id: s.nextShot++, from: base.id, to: base.missileTarget, player: base.owner,
      start: s.tick, impact: s.tick + weapon.flight, until: s.tick + weapon.flight + 5,
      defensive: s.nodes[base.missileTarget].owner === base.owner,
      fraction: weapon.fraction, minGarrison: weapon.minGarrison, siege: weapon.siege });
  }
}

// Adjudicate on the entire battlefield after simultaneous damage, before any
// recruitment pulse. A cropped tactical forecast never declares an elimination.
function adjudicate(s, rows) {
  let changed = false;
  for (const row of rows) {
    if (row.land || row.army || row.eliminatedAt != null) continue;
    s.players[row.id].eliminatedAt = s.tick;
    log(s, FACTIONS[row.id] + '失去全部领地与士兵');
    changed = true;
  }
  if (changed) {
    const alive = rows.filter(r => (r.land || r.army) && r.eliminatedAt == null);
    if (alive.length <= 1) {
      s.winner = alive[0]?.id ?? DRAW;
      log(s, alive.length ? FACTIONS[s.winner] + '获胜，敌对势力已全部出局' : '各方同时失去全部领地与士兵，战役平局');
    }
  }
  return changed;
}

function landColumn(f, tick) {
  const elapsed = tick - f.start - f.duration;
  if (!f.dispersed) {
    let count = 0;
    while (count < f.ranks.length && departureDelay(f.ranks[count]) <= elapsed) count++;
    f.ranks.splice(0,count);
    return f.units.splice(0,count);
  }
  // Soldiers along opposite edges of a field can overtake one another.
  const arriving = [];
  let remaining = 0;
  for (let i = 0; i < f.units.length; i++) {
    const unit = f.units[i], rank = f.ranks[i];
    if (elapsed < departureDelay(rank) + (unit.marchDelay ?? 0)) {
      f.units[remaining] = unit;
      f.ranks[remaining++] = rank;
    } else {
      if (unit.marchDelay != null) {
        // Join at the end of this route, then orbit at the ordinary speed.
        unit.orbitDelay = (unit.orbitDelay ?? 0) + unit.marchDelay;
        delete unit.marchDelay;
        delete unit.marchSlow;
        delete unit.marchTick;
      }
      arriving.push(unit);
    }
  }
  f.units.length = f.ranks.length = remaining;
  return arriving;
}

export function advanceBattlefield(s, fullMatch = false) {
  s.tick++;
  s.shots = s.shots.filter((shot) => shot.until > s.tick);
  advanceFields(s, SECONDS_PER_TICK);
  for (const f of s.fleets) {
    if (!f.count || s.tick < f.start + departureDelay(f.ranks[0]) + f.duration) continue;
    const destination = s.nodes[f.to];
    const arriving = landColumn(f,s.tick);
    if (!arriving.length) continue;
    if (destination.battleHP) destination.battleHP[f.player] += health(arriving);
    for (const unit of arriving) destination.units[f.player].push(unit);
    destination.troops[f.player] += arriving.length;
    f.arrived += arriving.length;
    f.count = f.units.length;
  }
  for (const n of s.nodes) {
    const spec = buildingSpec(n, s);
    if (n.owner !== null && spec.intercept) interceptColumns(s, n, spec.intercept);
  }
  for (const shot of s.shots) if (shot.impact === s.tick) impact(s, shot);
  s.fleets = s.fleets.filter((f) => f.count > 0);
  for (const n of s.nodes) if (!n.satellite) resolveNode(s, n);
  for (const n of s.nodes) if (n.satellite) {
    const field = territoryOwner(s, n);
    n.isolated = n.owner !== null && n.owner !== field;
    resolveNode(s, n);
    n.isolated = n.owner !== null && n.owner !== field;
  }
  resolveMissiles(s);
  const anyPaused = syncBuildingOperations(s);
  let rows = factionStats(s);
  if (fullMatch && adjudicate(s, rows)) {
    if (s.winner !== null) return;
    rows = factionStats(s);
  }
  for (const n of s.nodes) produce(s, n, rows);
  let fundingChanged = false;
  for (const row of rows) {
    const p = s.players[row.id];
    if (row.syntheticGoldRate) {
      const accrued = (p.synthesisRemainder ?? 0) + row.syntheticGoldRate * SECONDS_PER_TICK;
      const coins = Math.floor(accrued + 1e-9);
      p.synthesisRemainder = Math.max(0,accrued - coins);
      p.gold += coins;
      p.income += coins;
    }
    settleResearchFlow(s,row,SECONDS_PER_TICK);
    const operations = (row.diversion + row.operatingUpkeep) * SECONDS_PER_TICK;
    const due = (p.expenseRemainder ?? 0) + operations + row.upkeep * SECONDS_PER_TICK;
    const whole = Math.floor(due + 1e-9);
    const paid = Math.min(p.gold,whole);
    p.gold -= paid;
    // Land fees stop at an empty treasury. A fraction of a coin for work
    // already delivered still has to be paid, even if the last coin was
    // spent on a march or ammunition before the next settlement.
    const owedForWork = Math.max(0,(p.operatingExpenseRemainder ?? 0) + operations - paid);
    if (owedForWork > 1e-9) p.operatingExpenseRemainder = owedForWork;
    else if (p.operatingExpenseRemainder) delete p.operatingExpenseRemainder;
    p.expenseRemainder = Math.max(0, due - whole, owedForWork);
    // Commands and the UI see the next interval's availability immediately
    // when settlement uses the last funds or a payday can restart a site.
    const available = p.gold - p.expenseRemainder;
    if ((operations > 0 && available + 1e-9 < operations + row.upkeep * SECONDS_PER_TICK) ||
        (anyPaused && available > row.gold - (row.expenseRemainder ?? 0) + 1e-9)) fundingChanged = true;
  }
  if (fundingChanged) syncBuildingOperations(s);
}

export function step(s) {
  if (s.winner !== null) return s;
  advanceBattlefield(s, true);
  return s;
}
