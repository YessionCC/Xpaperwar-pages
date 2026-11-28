// Permanent designs use banked points. A faction can instead assign part of
// its live research output to one ongoing program.
import { buildingSpec, buildingTable } from './buildings.mjs';
import { productionPercent } from './economy.mjs';

export const TECH_CATEGORIES = Object.freeze({buildings:'建筑', defense:'防御', upgrades:'升级', buffs:'增益'});
export const DOCTRINE_WARMUP_TICKS = 80;
const ticksPerSecond = 10;
const catalog = [
  {id:'missileBase', name:'导弹工程', tier:1, category:'buildings', cost:4, description:'解锁导弹发射基地。建设和每次发射另付金币。'},
  {id:'airDefense', name:'反导工程', tier:1, category:'defense', cost:3, description:'解锁普通反导系统和卫星小型反导站。可在航路中段拦截来弹。'},
  {id:'fluxBase', name:'电磁牵制', tier:3, category:'defense', cost:32, requiresAny:['airDefense'], description:'解锁普通地块的电磁牵制基地和卫星小型牵制站。敌军行经作用范围时减速，同时消耗金币与科研点。可手动关闭。'},
  {id:'strategicSilo', name:'洲际导弹工程', experimental:true, tier:4, category:'buildings', cost:84, requiresAny:['arsenalEngineering'], description:'解锁洲际导弹基地。逐发指定全图目标，弹着点周围的敌军与城防按距离受损。弹速慢，反导无法选中。基地日常维护和每发弹药分别计费。'},
  {id:'reinforcedWalls', name:'复合城墙', tier:1, category:'defense', cost:12, description:'允许将已有城墙加固到二级，满耐久从 140 提高到 260。每处单独施工。'},
  {id:'civicEngineering', name:'专业化设施', tier:2, category:'upgrades', cost:24, description:'经济区、研究所及其卫星型可升四级，产出约为一级的 3.75 倍。二级银矿和兵营产出约为一级的 1.8 倍。每处单独投资。'},
  {id:'turretNetwork', name:'炮塔协同', tier:2, category:'defense', cost:24, requiresAny:['reinforcedWalls','airDefense'], description:'有炮位的建筑可再建一座炮塔，普通建筑最多两座，主城最多四座。'},
  {id:'arsenalEngineering', name:'尖端军械', tier:3, category:'buildings', cost:36, requiresAny:['missileBase','airDefense'], description:'允许将导弹基地、要塞、反导站及其卫星型逐座升到二级。要塞覆盖更远、射击更快；反导缩短间隔并提高追击速度；导弹发射更快、对城墙伤害更高，每发军费也更高。'},
  {id:'capitalEngineering', name:'高级城建', tier:3, category:'upgrades', cost:42, requiresAny:['civicEngineering','turretNetwork'], description:'开放四级主城，额外提高征兵速度、收入和守军容量，扩大城防拦截半径。每城单独升级。'},
  {id:'drill', name:'精训编制', tier:1, category:'buffs', upkeep:0.25, effects:{hp:1.08,power:1.12}, description:'新招募士兵的生命提高 8%、战斗力提高 12%（取整）。已完成训练的士兵保留能力。'},
  {id:'logistics', name:'行军后勤', tier:1, category:'buffs', upkeep:0.20, effects:{march:0.85}, description:'派兵费用降低 15%，每次至少支付 1 金。适合连续增援或多路进攻。'},
  {id:'fieldRepair', name:'战地工程', tier:1, category:'buffs', upkeep:0.20, effects:{repair:1.25}, description:'己方据点的正向修复速度提高 25%，先修地块，再修城墙。'},
  {id:'breakthrough', name:'突破动员', experimental:true, tier:3, category:'buffs', upkeep:0.95, requiresAny:['capitalEngineering','arsenalEngineering'], effects:{hp:1.30,power:1.38,march:0.72}, description:'新招募士兵的生命提高 30%、战斗力提高 38%（取整），派兵费用降低 28%。训练过的部队保留能力，持续供给才能继续征募精兵。'},
  {id:'synthesis', name:'合成铸造', experimental:true, tier:3, category:'buffs', upkeep:0.80, requiresAny:['civicEngineering'], description:'按己方科研总产出，每 1 点/秒额外合成 2.4 金/秒，最高 4 金/秒。研究所受损会减产，供给不足会停炉。'},
];
export const TECHNOLOGIES = Object.freeze(Object.fromEntries(catalog.map(t => [t.id,Object.freeze(t)])));

export function hasTechnology(s, player, id) {
  const faction = s?.players[player];
  if (!faction || !Object.hasOwn(TECHNOLOGIES,id)) return false;
  return !!faction.unlocks?.includes(id) || buildingTable(s)[id]?.unlockCost === 0;
}

export function meetsPrerequisite(s, player, id) {
  const options = TECHNOLOGIES[id]?.requiresAny;
  return !options || options.some(key => hasTechnology(s,player,key));
}

export function synthesisIncome(gross) {
  return Math.min(4,Math.max(0,gross) * 2.4);
}

export function technologyForBuilding(s, kind) {
  if (kind === 'smallAirDefense') kind = 'airDefense';
  if (kind === 'smallFluxBase') kind = 'fluxBase';
  if (kind !== 'airDefense' && kind !== 'missileBase' && kind !== 'fluxBase' && kind !== 'strategicSilo') return null;
  return (buildingTable(s)[kind]?.unlockCost ?? TECHNOLOGIES[kind].cost) > 0 ? kind : null;
}

function grossOutput(s, player) {
  if (s.winner != null) return 0;
  let gross = 0;
  for (const n of s.nodes) {
    if (n.owner !== player || n.operationPaused || !buildingTable(s)[n.building]?.researchTicks) continue;
    const b = buildingSpec(n,s);
    gross += (productionPercent(n) / 100) * ticksPerSecond / b.researchTicks;
  }
  return gross;
}

function program(id) {
  return typeof id === 'string' && Object.hasOwn(TECHNOLOGIES,id) && TECHNOLOGIES[id].upkeep ? TECHNOLOGIES[id] : null;
}
export function doctrineEffect(s, player, id) {
  return s?.players[player]?.activeDoctrine === id;
}

export function doctrineModifiers(s, player) {
  return TECHNOLOGIES[s?.players[player]?.activeDoctrine]?.effects;
}

export function trainingCounts(units, count = units.length) {
  let drilled = 0, breakthrough = 0;
  const length = Math.min(count,units.length);
  for (let i = 0; i < length; i++) {
    if (units[i].breakthrough) breakthrough++;
    else if (units[i].trained) drilled++;
  }
  return {drilled,breakthrough};
}

export function doctrineUpkeep(s, player) {
  const p = s.players[player];
  return p?.doctrineReadyAt != null && s.winner == null ? program(p.doctrine)?.upkeep ?? 0 : 0;
}

export function syncDoctrines(s) {
  for (const p of s.players) {
    if (!p.doctrine) continue;
    const t = program(p.doctrine);
    const funded = t && meetsPrerequisite(s,p.id,t.id) && p.eliminatedAt == null && grossOutput(s,p.id) + 1e-9 >= t.upkeep;
    if (!funded) {
      p.doctrineReadyAt = null;
      p.activeDoctrine = null;
      continue;
    }
    p.doctrineReadyAt ??= s.tick + DOCTRINE_WARMUP_TICKS;
    p.activeDoctrine = s.tick >= p.doctrineReadyAt ? t.id : null;
  }
}

// Like gold, science is paid in whole points. Keep the fraction, including
// across a switch or an income pulse, so toggling never clears a bill.
export function settleResearchFlow(s, row, dt) {
  const p = s.players[row.id];
  const due = (p.researchExpenseRemainder ?? 0) + (row.researchUpkeep ?? 0) * dt;
  if (!due) return;
  const paid = Math.min(p.research, Math.floor(due + 1e-9));
  p.research -= paid;
  p.researchExpenseRemainder = Math.max(0,due - paid);
}

export function researchEconomy(s, player, row) {
  const p = s.players[player];
  const gross = row?.grossResearchRate ?? grossOutput(s,player);
  const selected = p?.doctrine ?? null, plan = program(selected);
  const supplied = !!plan && meetsPrerequisite(s,player,selected) && s.winner == null && p.eliminatedAt == null && gross + 1e-9 >= plan.upkeep;
  const upkeep = supplied ? plan.upkeep : 0;
  const fieldUpkeep = row?.fieldResearchRate ?? (s.winner == null ? s.nodes.reduce((sum,n) =>
    sum + (n.owner === player && n.fieldActive ? buildingSpec(n,s).field?.researchPerSecond ?? 0 : 0),0) : 0);
  const active = supplied && p.activeDoctrine === selected ? selected : null;
  const readyIn = supplied && !active ? Math.max(0,(p.doctrineReadyAt ?? s.tick + DOCTRINE_WARMUP_TICKS) - s.tick) / ticksPerSecond : 0;
  return {gross, upkeep, fieldUpkeep, net:gross - upkeep - fieldUpkeep, selected, active, supplied, readyIn};
}

export function technologyStatus(s, player, id, row) {
  const p = s.players[player];
  if (!p || typeof id !== 'string' || !Object.hasOwn(TECHNOLOGIES,id))
    return {state:'locked',reason:'研究项目不存在',cost:0,upkeep:0};
  const t = TECHNOLOGIES[id];
  const cost = t.cost == null ? 0 : buildingTable(s)[id]?.unlockCost ?? t.cost;
  const details = {cost,upkeep:t.upkeep ?? 0};
  if (t.cost != null && (hasTechnology(s,player,id) || cost === 0))
    return {...details,state:'owned',reason:'已解锁'};
  if (s.winner != null || p.eliminatedAt != null) return {...details,state:'locked',reason:'本阵营已结束对局'};
  if (!meetsPrerequisite(s,player,id)) {
    const choices = t.requiresAny.map(key => TECHNOLOGIES[key].name);
    return {...details,state:'locked',reason:'需先研发' + choices.join('或')};
  }
  if (t.cost != null) {
    return p.research >= cost ? {...details,state:'available',reason:''} :
      {...details,state:'locked',reason:'还需 ' + (cost-p.research) + ' 科研点'};
  }
  const flow = researchEconomy(s,player,row);
  if (flow.selected === id) {
    if (!flow.supplied) return {...details,state:'paused',reason:'科研产出不足，恢复供给后自动预备'};
    if (flow.active) return {...details,state:'active',reason:'正在运行'};
    return {...details,state:'warming',readyIn:flow.readyIn,reason:'预备中'};
  }
  return flow.gross + 1e-9 >= t.upkeep ? {...details,state:'available',reason:''} :
    {...details,state:'locked',reason:'需要科研总产出达到 ' + t.upkeep + '/秒'};
}

export function applyResearchCommand(s, player, cmd, factionName = '阵营 ' + (player+1)) {
  const p = s.players[player];
  if (!p || p.eliminatedAt != null || s.winner != null || !cmd) return false;
  let message;
  if (cmd.type === 'unlock') {
    const id = cmd.tech ?? cmd.building;
    const status = technologyStatus(s,player,id);
    if (status.state !== 'available' || !status.cost) return false;
    p.research -= status.cost;
    (p.unlocks ??= []).push(id);
    message = '解锁「' + TECHNOLOGIES[id].name + '」';
  } else if (cmd.type === 'doctrine') {
    const id = cmd.tech;
    if (id === (p.doctrine ?? null)) return false;
    if (id !== null && (!program(id) || technologyStatus(s,player,id).state !== 'available')) return false;
    message = id === null ? '停止「' + TECHNOLOGIES[p.doctrine].name + '」' : '开始预备「' + TECHNOLOGIES[id].name + '」';
    p.doctrine = id;
    p.activeDoctrine = null;
    p.doctrineReadyAt = null;
    syncDoctrines(s);
  } else return false;
  s.events.push({tick:s.tick,text:factionName + message});
  if (s.events.length > 40) s.events.shift();
  return true;
}
