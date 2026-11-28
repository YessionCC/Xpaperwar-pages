import { MIN_STACKED_FIELD_SPEED } from './core/flux-fields.mjs';
import { maxLevel, DEFENSES, fitsSite, turretLimit, wallLevel, wallMaxHP, buildingTable, buildingSpec, buildOrder, captureThreshold, captureLabel } from './core/buildings.mjs';
import { hasTechnology, technologyForBuilding, trainingCounts } from './core/technology.mjs';
import { buildRestriction, improvement, remainingPoints, repairPerSecond, strategicReadiness, FACTIONS, TICK_MS } from './core/game.mjs';
import { castle, icon } from './icons.mjs';

import { productionPercent } from './core/economy.mjs';
import { RESOURCES } from './core/territory.mjs';

const seconds = (ticks) => (ticks * TICK_MS) / 1000;
const recruitment = (spec) => spec.troopTicks ? '每 ' + seconds(spec.troopTicks) + ' 秒 1 兵' : '无';
const fire = (spec) => spec.shotTicks
  ? '每 ' + seconds(spec.shotTicks) + ' 秒造成 ' + spec.shotDamage + ' 伤害' : '无';
function ability(spec) {
  if (spec.strategic) {
    const w = spec.strategic;
    return '基地维护 ' + spec.goldUpkeep + ' 金/秒。全图手动单发，每枚 ' + w.cost + ' 金，整备 ' +
      seconds(w.interval) + ' 秒。飞行至少 ' + seconds(w.minFlight) + ' 秒，反导无法锁定。爆心杀伤 ' +
      Math.round(w.fraction * 100) + '% 敌方驻军，空城削减 ' + w.siege + ' 点。半径 ' + w.radius + ' 内伤害随距离衰减。';
  }
  if (spec.field) {
    const f = spec.field;
    return '半径 ' + f.range + ' 内敌军行军速度降至 ' + Math.round(f.speedFactor * 100) + '%。牵制时每秒消耗 ' +
      f.goldPerSecond + ' 金、' + f.researchPerSecond + ' 科研点，待命免费。重叠区域的剩余速度相乘，叠加下限为原速的 ' +
      Math.round(MIN_STACKED_FIELD_SPEED*100) + '%。';
  }
  if (spec.shield) return '在半径 ' + spec.shield.range + ' 内自动追击敌方常规导弹，每 ' +
    seconds(spec.shield.interval) + ' 秒最多发射一枚，追击 ' + seconds(spec.shield.lifetime) + ' 秒后失效';
  if (spec.intercept) return (spec.shotTicks ? '城防' + fire(spec) + '。行军拦截' : '') + '每 ' + seconds(spec.intercept.interval) + ' 秒发射一弹，优先击杀射程内一击可击倒的行军敌兵，命中造成 ' + spec.intercept.damage + ' 伤害';
  if (spec.researchTicks) return '每 ' + seconds(spec.researchTicks) + ' 秒产 1 科研点，产金速度 −' + spec.incomeDiversion + '/秒';
  if (spec.missile) return '每 ' + seconds(spec.missile.interval) + ' 秒发射一枚，每枚 ' + spec.missile.cost + ' 金。友军免伤，敌军杀伤比例 ' +
    Math.round(spec.missile.fraction * 100) + '%，至少按 ' + spec.missile.minGarrison + ' 名敌兵计算。支援己方地块时仅杀伤敌兵。轰炸其他地块时，清场余力先扣城墙再扣城池，空城每发削减 ' + spec.missile.siege + ' 点';
  return fire(spec);
}
const phases = { idle: '平静', battle: '交战' };

export function operatingStatus(state, node, spec = buildingSpec(node,state)) {
  if (node.owner == null || state.winner != null) return '';
  if (spec.strategic) {
    const reason = strategicReadiness(state,node.owner,node);
    return reason === '洲际导弹装填中' ? '剩余整备 ' + Math.ceil(seconds(node.nextShotTick-state.tick)) + ' 秒' :
      reason || '可发射';
  }
  if (node.operationPaused) return spec.researchTicks ? '科研经费不足，研究暂停' : '维护费不足，停摆中';
  if (spec.field) {
    if (node.fieldEnabled === false) return '已关闭';
    if (node.fieldActive) return '正在牵制';
    const shortage = {gold:'资金不足', research:'科研点不足', both:'资金和科研点不足'}[node.fieldUnfunded];
    return shortage ? '牵制暂停 · ' + shortage : '待命中';
  }
  if (spec.missile && state.players[node.owner].gold < spec.missile.cost)
    return '弹药费不足，还差 ' + (spec.missile.cost-state.players[node.owner].gold) + ' 金';
  return '';
}

function efficiencyLabel(node, state) {
  if (node.owner === null) return '无归属';
  if (state.winner !== null) return '停产';
  if (node.operationPaused) return '0% · 停摆中';
  const percent = productionPercent(node);
  if (percent > 0 && percent < 0.1) return '<0.1%';
  if (percent > 99.9 && percent < 100) return '>99.9%';
  return Number(percent.toFixed(1)) + '%';
}

export function showSiteInfo(body, id, player) {
  const list = document.createElement('dl');
  list.className = 'site-facts';
  const fields = ['建筑', '归属', '局势', '驻军总数', '剩余点数 / 满值', '净修复速度',
    '兵力上限贡献', '生产效率', '基础产兵', '基础产金', '城墙点数', '炮塔 / 槽位', '武器 / 科研', '当地资源', '地块类型'];
  const values = fields.map((name) => {
    const label = document.createElement('dt'), value = document.createElement('dd');
    label.textContent = name;
    list.append(label, value);
    return value;
  });
  body.append(list);
  return (state) => {
    const node = state.nodes[id], spec = buildingSpec(node, state);
    const repair = repairPerSecond(node,state);
    const total = node.troops.reduce((sum, count) => sum + count, 0);
    let garrison = total + ' 人';
    if (node.owner === player) {
      const {drilled,breakthrough} = trainingCounts(node.units[player]);
      if (drilled || breakthrough) garrison += ' · ' + (total !== node.troops[player] ? '守方' : '') +
        [drilled && drilled + ' 名精训兵',breakthrough && breakthrough + ' 名突破兵'].filter(Boolean).join('、');
    }
    const status = operatingStatus(state,node,spec);
    const facts = [spec.name + (maxLevel(node.building) > 1 ? ' · '+ node.level +' 级' : ''), node.owner === null ? '中立' : FACTIONS[state.players[node.owner].faction],
      node.phase === 'capture' ? captureLabel(node) : repair < 0 ? '孤立损耗' : repair > 0 ? '修复中' : phases[node.phase], garrison,
      Number(remainingPoints(node).toFixed(1)) + ' / ' + node.maxCapture,
      Number(repair.toFixed(2)) + ' 点/秒',
      spec.capacity, efficiencyLabel(node, state), recruitment(spec), spec.goldTicks ? '每 ' + seconds(spec.goldTicks) + ' 秒 ' + spec.gold + ' 金' : '无',
      node.wallHP == null ? '未建' : wallLevel(node) + ' 级 · ' + Number(node.wallHP.toFixed(1)) + ' / ' + wallMaxHP(node),
      node.turretReady.length + ' / ' + Math.max(node.turretReady.length,turretLimit(node.building,node.satellite,state,node.owner)), ability(spec) +
      (spec.missile && node.missileTarget != null ? ' · 锁定' + state.nodes[node.missileTarget].name : '') +
      (status ? ' · ' + status : ''),
      node.resource ? RESOURCES[node.resource].name + ' · ' + RESOURCES[node.resource].description : '无',
      node.satellite ? '卫星地块 · ' + (node.isolated ? '孤立，每秒损耗 1.5 点，可由驻军修复抵消' : '位于己方势力内') : '普通地块'];
    facts.forEach((fact, i) => {
      if (values[i].textContent !== String(fact)) values[i].textContent = fact;
    });
  };
}

export function showBuildChoices(body, node, initialState, player, submit) {
  const table = buildingTable(initialState);
  const balance = document.createElement('p');
  const choices = document.createElement('div');
  body.append(balance,choices);
  let pending = false, latestState;
  const buttons = [];
  for (const [kind, spec] of Object.entries(table)) {
    if (!Number.isFinite(spec.cost) || !fitsSite(node,spec)) continue;
    const item = document.createElement('div');
    item.className = 'build-choice';
    item.innerHTML = castle(player, kind) +
      '<div><strong></strong><small></small></div><button class="primary"></button>';
    item.querySelector('strong').textContent = spec.name + ' · ' + spec.cost + ' 金';
    item.querySelector('small').textContent =
      recruitment(spec) + ' · 上限 ' + spec.capacity + ' · 攻城所需 ' + captureThreshold(node, spec) + ' 点 · ' +
      (spec.goldTicks ? '每 ' + seconds(spec.goldTicks) + ' 秒产 ' + spec.gold + ' 金' : spec.shield || spec.intercept || spec.missile || spec.strategic || spec.field || spec.researchTicks ? ability(spec) : spec.shotTicks ? '可射击' : '无射击');
    const button = item.querySelector('button');
    button.onclick = async () => {
      if (pending) return;
      pending = true;
      for (const entry of buttons) entry.button.disabled = true;
      try {
        await submit(buildOrder(latestState.nodes[node.id], kind));
      } finally {
        pending = false;
        refresh(latestState);
      }
    };
    buttons.push({ kind, button, item });
  }
  function refresh(state) {
    latestState = state;
    const current = state.nodes[node.id];
    const action = current.building ? '替换' : '建造';
    balance.textContent = '可用金币　' + state.players[player].gold;
    if (current.building && current.owner === player) {
      balance.textContent += ' · 当前为' + buildingSpec(current, state).name + '，替换按全价收费，旧建筑不返还金币。';
      if (current.building === 'capital') {
        balance.textContent += '改建后失去主城等级与原有产出。';
        const keep = turretLimit('market',false,state,player);
        if (current.turretReady.length > keep) balance.textContent += '最多保留 ' + keep + ' 座炮塔。';
      }
    }
    const visible = buttons.filter(({kind}) => {
      const required = technologyForBuilding(state,kind);
      return !required || hasTechnology(state,player,required);
    });
    if (visible.length !== choices.childElementCount || visible.some(({item},i) => choices.children[i] !== item))
      choices.replaceChildren(...visible.map(entry => entry.item));
    for (const { kind, button } of visible) {
      const reason = buildRestriction(state, player, node.id, kind, current.building);
      button.textContent = reason ? (reason === '金币不足' ? action + ' · 金币不足' : reason) : action;
      button.disabled = !!reason || pending;
      button.setAttribute('aria-label', table[kind].name + '，' + button.textContent);
    }
  }
  return refresh;
}

export function showImprovements(body, id, mode, player, submit) {
  const balance = document.createElement('p');
  body.append(balance);
  let latest, pending = false;
  const items = mode === 'upgrade' ? ['upgrade'] : ['wall', 'turret'];
  const rows = items.map(item => {
    const row = document.createElement('div');
    row.className = 'build-choice';
    row.innerHTML = '<span class="defense-art"></span><div><strong></strong><small></small></div><button class="primary"></button>';
    const art = row.firstElementChild, button = row.querySelector('button');
    if (item !== 'upgrade') art.innerHTML = icon(item === 'wall' ? 'shield' : 'turret');
    button.onclick = async () => {
      if (pending) return;
      const { count, reason } = improvement(latest, player, id, item);
      if (reason) return;
      pending = true;
      refresh(latest);
      try { await submit({ type: 'improve', node: id, item, existing: count }); }
      finally { pending = false; refresh(latest); }
    };
    body.append(row);
    return { item, art, title: row.querySelector('strong'), detail: row.querySelector('small'), button };
  });
  let artKey;
  function refresh(state) {
    latest = state;
    const n = state.nodes[id];
    balance.textContent = '可用金币　' + state.players[player].gold;
    for (const { item, art, title, detail, button } of rows) {
      const { count, cost, reason } = improvement(state, player, id, item);
      if (item === 'upgrade') {
        const current = buildingSpec(n, state);
        const ceiling = maxLevel(n.building,state,player);
        const max = n.level >= ceiling, level = max ? n.level : n.level + 1;
        const next = buildingSpec(n, state, level);
        const compare = (a,b) => max ? String(a) : a + ' → ' + b;
        const key = n.owner + '/' + n.building + '/' + level;
        if (artKey !== key) { art.innerHTML = castle(n.owner, n.building, level); artKey = key; }
        title.textContent = current.name + '　' + compare(n.level, level) + ' 级';
        const facts = ['兵力上限 ' + compare(current.capacity, next.capacity),
          '城池点数 ' + compare(n.maxCapture, n.maxCapture + next.capture - current.capture)];
        if (current.goldTicks) facts.push('每 ' + seconds(current.goldTicks) + ' 秒产金 ' + compare(current.gold, next.gold));
        if (current.researchTicks) facts.push('每点科研用时 ' + compare(seconds(current.researchTicks), seconds(next.researchTicks)) + ' 秒',
          '科研经费 ' + compare(current.incomeDiversion, next.incomeDiversion) + ' 金/秒');
        if (current.troopTicks) facts.push('产兵间隔 ' + compare(seconds(current.troopTicks), seconds(next.troopTicks)) + ' 秒');
        if (current.shotTicks) facts.push('城防每发 ' + compare(current.shotDamage, next.shotDamage) + ' 伤害');
        const reach = r => Number(r.toFixed(3));
        const weapon = spec => spec.missile ?? spec.shield ?? spec.intercept;
        const previousWeapon = weapon(current), nextWeapon = weapon(next);
        if (nextWeapon) {
          const radius = next.missile ? '导弹射程' : next.shield ? '反导半径' : '行军拦截半径';
          facts.push(radius + ' ' + compare(reach(previousWeapon?.range ?? 0),reach(nextWeapon.range)),
            '射击间隔 ' + (previousWeapon ? compare(seconds(previousWeapon.interval),seconds(nextWeapon.interval)) : seconds(nextWeapon.interval)) + ' 秒');
          if (next.intercept) facts.push('拦截伤害 ' + compare(current.intercept?.damage ?? 0,next.intercept.damage));
          if (next.missile) facts.push('攻城伤害 ' + compare(current.missile.siege,next.missile.siege),
            '弹药费 ' + compare(current.missile.cost,next.missile.cost) + ' 金/发');
        }
        detail.textContent = '当前科技上限 ' + ceiling + ' 级 · ' + facts.join(' · ');
      } else if (item === 'wall') {
        title.textContent = '城墙　' + (n.wallHP == null ? '未建' : wallLevel(n) + ' 级 · ' + Number(n.wallHP.toFixed(1)) + ' / ' + wallMaxHP(n));
        const ceiling = hasTechnology(state,player,'reinforcedWalls') ? 2 : 1;
        detail.textContent = '当前科技上限 ' + ceiling + ' 级 · 一级 ' + DEFENSES.wall.hp + ' 点' +
          (ceiling === 2 || wallLevel(n) === 2 ? '，二级 ' + DEFENSES.wall.upgradedHP + ' 点' : '') + '。敌军与攻城导弹优先破墙。';
      } else {
        title.textContent = '防御炮塔　' + count + ' / ' + Math.max(count,turretLimit(n.building,n.satellite,state,player));
        detail.textContent = '每座每 ' + seconds(DEFENSES.turret.interval) + ' 秒向已抵达的敌兵开火，命中造成 ' + DEFENSES.turret.damage + ' 伤害。';
      }
      const action = (item === 'upgrade' || item === 'wall' && count ? '升级' : '建造') + ' · ' + cost + ' 金';
      button.textContent = reason === '金币不足' ? cost + ' 金 · 金币不足' : reason || action;
      button.disabled = !!reason || pending;
      button.setAttribute('aria-label', (DEFENSES[item]?.name ?? buildingSpec(n, state).name) + '，' + button.textContent);
    }
  }
  return refresh;
}
