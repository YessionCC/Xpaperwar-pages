import { BUILDINGS, maxLevel, buildingSpec, DEFENSES, fitsSite, maxTurretSlots, buildingTable, captureThreshold, wallLevel } from './buildings.mjs';
import { BASE_REPAIR_PER_SECOND, REPAIR_PER_GUARD, FACTIONS, SOLDIER, missileAbortsAt, missileTargetIssue, recruit, remainingPoints, resetWeapon, setCaptureDamage, syncBuildingOperations } from './rules.mjs';

const numeric = (key, label, value, min = 0, max = 1e9, step = 1) =>
  ({ key, label, value, min, max, step });
const choice = (key, label, value, options) => ({ key, label, value, options });
const testTechs = [['unlocked','missileBase'],['strategicUnlocked','strategicSilo'],['fieldUnlocked','fluxBase']];

// Values in the editor use seconds and percentages. The simulation uses ticks and fractions.
const parameters = [
  ['cost', '建造费用（金）'], ['unlockCost', '解锁费用（科研币）'],
  ['capacity', '兵力上限贡献'], ['capture', '攻城满值', 1],
  ['troopTicks', '产兵间隔（秒）', 0, 0.1, 10], ['gold', '每次产金'],
  ['goldTicks', '产金间隔（秒）', 0, 0.1, 10], ['shotDamage', '城防每发伤害'],
  ['shotTicks', '城防射击间隔（秒）', 0, 0.1, 10],
  ['researchTicks', '科研产出间隔（秒）', 0, 0.1, 10],
  ['incomeDiversion', '科研占用产金（每秒）', 0, 0.01],
  ['intercept.range', '拦截半径', 0, 0.01], ['intercept.damage', '拦截每发伤害'],
  ['intercept.interval', '拦截间隔（秒）', 0.1, 0.1, 10],
  ['intercept.flight', '子弹飞行（秒）', 0.1, 0.1, 10],
  ['shield.range', '反导范围', 0, 0.01], ['shield.interval', '反导发射间隔（秒）', 0.1, 0.1, 10],
  ['shield.speed', '拦截弹每秒移动距离', 0, 0.01], ['shield.lifetime', '最长追击时间（秒）', 0.1, 0.1, 10],
  ['missile.range', '导弹射程', 0, 0.01], ['missile.cost', '每枚导弹费用（金）'],
  ['missile.interval', '导弹发射间隔（秒）', 0.1, 0.1, 10],
  ['missile.flight', '导弹飞行（秒）', 0.1, 0.1, 10],
  ['missile.fraction', '敌方驻军伤亡比例（%）', 0, 0.1, 0.01, 100],
  ['missile.minGarrison', '杀伤计算最低兵数'], ['missile.siege', '空城每发损失点数'],
  ['goldUpkeep', '基地维护（金/秒）', 0, .01],
  ['strategic.cost', '洲际导弹每发费用（金）', 1], ['strategic.interval', '单发整备（秒）', .1, .1, 10],
  ['strategic.speed', '洲际导弹飞行速度', .01, .01], ['strategic.minFlight', '最短飞行时间（秒）', .1, .1, 10],
  ['strategic.radius', '洲际导弹爆炸半径', .01, .01], ['strategic.fraction', '爆心驻军杀伤（%）', 0, .1, .01, 100],
  ['strategic.minGarrison', '爆心杀伤计算最低兵数'], ['strategic.siege', '爆心空城损失点数'],
  ['field.range', '牵制半径', .01, .01], ['field.speedFactor', '受牵制行军速度（%）', 1, 1, .01, 100],
  ['field.goldPerSecond', '牵制用金（每秒）', 0, .01], ['field.researchPerSecond', '牵制用研（每秒）', 0, .01],
];
function parameterSlot(spec, key) {
  const [name, prop] = key.split('.');
  return prop ? [spec[name], prop] : [spec, name];
}
export function testFields(s, section, id) {
  if (section === 'faction') {
    const p = s.players[id], soldier = p.soldier ?? SOLDIER;
    return [numeric('gold', '金币', p.gold), numeric('research', '科研币', p.research),
      numeric('hp', '士兵满血生命', soldier.hp, 1), numeric('power', '每兵战斗力', soldier.power),
      ...testTechs.map(([key,kind]) => choice(key, (kind === 'missileBase' ? '导弹基地' : BUILDINGS[kind].name) + '科技',
        Number(p.unlocks.includes(kind)), [[0,'未解锁'],[1,'已解锁']]))];
  }
  if (section === 'site') {
    const n = s.nodes[id];
    return [choice('owner', '归属', n.owner ?? -1, [[-1,'中立'], ...s.players.map(p => [p.id,FACTIONS[p.faction]])]),
      choice('building', '地块建筑', n.building ?? 'empty', Object.entries(BUILDINGS).filter(([k,v]) => k === 'empty' || fitsSite(n,v)).map(([k,v]) => [k,v.name])),
      numeric('level', '建筑等级', n.level, 1, Math.max(...Object.keys(BUILDINGS).map(kind => maxLevel(kind)))),
      numeric('wallLevel', '城墙等级', wallLevel(n) || 1, 1, 2),
      numeric('wallHP', '城墙点数（−1 表示未建）', n.wallHP ?? -1, -1, DEFENSES.wall.upgradedHP, 'any'),
      numeric('turrets', '炮塔数量', n.turretReady.length, 0, maxTurretSlots('capital')),
      numeric('max', '地块满值', n.maxCapture, 1), numeric('points', '当前地块点数', remainingPoints(n), 0, 1e9, 'any'),
      numeric('baseRepair', '自然修复（点/秒）', n.baseRepair ?? BASE_REPAIR_PER_SECOND, 0, 1e6, 0.01),
      numeric('guardRepair', '每兵修复（点/秒）', n.guardRepair ?? REPAIR_PER_GUARD, 0, 1e6, 0.01),
      ...s.players.map(p => numeric('troops' + p.id, FACTIONS[p.faction] + '驻军', n.troops[p.id], 0, 10000))];
  }
  if (section === 'building') {
    const spec = buildingTable(s)[id];
    return parameters.flatMap(([key,label,min=0,step=1,scale=1,max=1e9]) => {
      const [obj,prop] = parameterSlot(spec,key);
      if (obj?.[prop] == null || (key === 'shotTicks' && spec.shotDamage == null)) return [];
      return [numeric(key, label, Number((obj[prop] / scale).toFixed(6)), min, max, step)];
    });
  }
  throw Error('未知测试项目');
}

function editFaction(s, p, values) {
  const previous = p.soldier ?? SOLDIER;
  if (values.hp !== previous.hp || values.power !== previous.power) {
    const groups = [...s.nodes.map(n => n.units[p.id]), ...s.fleets.filter(f => f.player === p.id).map(f => f.units)];
    for (const line of groups) for (const u of line) {
      if (values.hp !== previous.hp) u.hp = Math.max(0.000001, Number((u.hp * values.hp / previous.hp).toFixed(6)));
      if (values.power !== previous.power)
        u.power = previous.power ? Number((u.power * values.power / previous.power).toFixed(6)) : values.power;
    }
    for (const n of s.nodes) if (n.battleHP) n.battleHP[p.id] *= values.hp / previous.hp;
    p.soldier = { hp: values.hp, power: values.power };
  }
  p.gold = values.gold;
  p.research = values.research;
  for (const [key,kind] of testTechs) {
    if (values[key] && !p.unlocks.includes(kind)) p.unlocks.push(kind);
    else if (!values[key] && p.unlocks.includes(kind)) p.unlocks = p.unlocks.filter(id => id !== kind);
  }
}

function editSite(s, n, v) {
  const owner = v.owner < 0 ? null : v.owner, building = v.building === 'empty' ? null : v.building;
  const oldOwner = n.owner;
  const replaced = owner !== n.owner || building !== n.building;
  const resized = n.troops.some((num,i) => num !== v['troops' + i]);
  if (v.points > v.max) throw Error('当前点数不能超过地块满值');
  if (v.wallHP < 0 && v.wallHP !== -1) throw Error('未建城墙请填 −1');
  if (v.wallLevel === 1 && v.wallHP > DEFENSES.wall.hp) throw Error('当前城墙点数超过本级满值');
  if (replaced) {
    resetWeapon(s, n);
    s.shots = s.shots.filter(shot => shot.node !== n.id || shot.impact <= s.tick);
    n.owner = owner;
    n.abandonedAt = n.abandonedBy = null;
    n.building = building;
    n.productionTicks = 0;
    n.workRemainder = 0;
    n.capturedAt = null;
  }
  n.level = Math.min(v.level, maxLevel(building));
  n.wallHP = v.wallHP < 0 ? null : v.wallHP;
  n.wallLevel = n.wallHP == null ? 0 : v.wallLevel;
  const slots = Math.min(v.turrets, maxTurretSlots(building,n.satellite));
  n.turretReady.splice(slots);
  while (n.turretReady.length < slots) n.turretReady.push(s.tick);
  n.maxCapture = v.max;
  setCaptureDamage(n, v.max - v.points);
  n.baseRepair = v.baseRepair;
  n.guardRepair = v.guardRepair;
  if (resized || replaced) {
    for (const p of s.players) {
      const line = n.units[p.id], count = v['troops' + p.id];
      if (line.length > count) {
        p.recruited -= line.length - count;
        line.length = count;
      }
      while (line.length < count) line.push(recruit(s, p.id));
      n.troops[p.id] = count;
    }
    const armies = s.players.filter(p => n.troops[p.id]);
    const hostile = armies.find(p => p.id !== owner);
    n.phase = armies.length > 1 ? 'battle' : hostile ? 'capture' : 'idle';
    n.claimant = n.phase === 'capture' ? hostile.id : null;
    n.battleHP = n.phase === 'battle' ? n.units.map(line => line.reduce((hp,u) => hp + u.hp, 0)) : null;
  }
  for (const base of s.nodes) if (base.missileTarget === n.id &&
      ((oldOwner === base.owner) !== (owner === base.owner) || missileTargetIssue(n, base.owner)))
    base.missileTarget = null;
  for (const m of s.missiles) if (m.to === n.id && m.impact > s.tick && missileAbortsAt(m, n))
    m.cancelled = true;
}

function editBuilding(s, kind, values) {
  const spec = s.testBuildings[kind], oldMax = spec.capture;
  const cooldown = () => spec.shield?.interval ?? spec.intercept?.interval ?? spec.missile?.interval ?? spec.strategic?.interval ?? spec.shotTicks;
  const oldCooldown = cooldown();
  for (const [key, , , , scale = 1] of parameters) {
    if (!Object.hasOwn(values,key)) continue;
    const [obj,prop] = parameterSlot(spec,key);
    obj[prop] = Number((values[key] * scale).toFixed(6));
  }
  for (const n of s.nodes) if ((n.building ?? 'empty') === kind) {
    if (cooldown() < oldCooldown) n.nextShotTick = Math.min(n.nextShotTick, s.tick + cooldown());
    if (spec.capture !== oldMax) {
      n.maxCapture = captureThreshold(n, spec) + buildingSpec(n, s).capture - spec.capture;
      setCaptureDamage(n, n.maxCapture * n.capture);
    }
  }
}

// The editor belongs to the local session. Network commands only enter applyCommand.
export function applyTestValues(s, section, id, values) {
  if (!s.testBuildings) throw Error('请先进入测试模式');
  const checked = {};
  for (const f of testFields(s, section, id)) {
    const val = values[f.key];
    if (f.options) {
      if (!f.options.some(([value]) => value === val)) throw Error('请选择' + f.label);
    } else if (!Number.isFinite(val) || val < f.min || val > f.max ||
        (f.step !== 'any' && Math.abs(val / f.step - Math.round(val / f.step)) > 1e-5)) {
      throw Error(f.label + '超出可用范围');
    }
    checked[f.key] = val;
  }
  if (section === 'site') editSite(s, s.nodes[id], checked);
  else if (section === 'faction') editFaction(s, s.players[id], checked);
  else editBuilding(s, id, checked);
  syncBuildingOperations(s);
}
