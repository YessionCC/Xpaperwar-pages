import { buildingTable, buildingSpec, captureThreshold, maxLevel, maxTurretSlots, DEFENSES } from './core/buildings.mjs';
import { FACTIONS } from './core/rules.mjs';
import { applyTestValues, testFields } from './core/test-mode.mjs';

function element(tag, text, cls) {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  if (cls) el.className = cls;
  return el;
}

export function showTestPanel(body, session, selected, switched, changed, exit) {
  const state = session.state, table = buildingTable(state);
  const sections = { faction: '阵营', site: '地块', building: '建筑参数' };
  const selection = { faction: session.controlledPlayer, site: selected, building: state.nodes[selected].building ?? 'empty' };
  let section = 'faction';
  const root = element('div', undefined, 'test-panel');
  const seatField = element('label', undefined, 'field');
  const seat = element('select');
  seat.setAttribute('aria-label', '操控阵营');
  seat.replaceChildren(...state.players.map(p => new Option(FACTIONS[p.faction],p.id)));
  seat.value = String(session.controlledPlayer);
  seatField.append(element('span','操控阵营'), seat);
  seat.onchange = () => {
    if (!session.controlTestFaction(Number(seat.value))) return;
    if (section === 'faction') {
      for (const p of state.players) select.options[p.id].textContent = factionLabel(p);
    }
    switched();
  };
  function factionLabel(p) {
    return FACTIONS[p.faction] + (p.id === session.controlledPlayer ? '（我方）' : '');
  }
  const tabs = element('div', undefined, 'test-tabs');
  tabs.setAttribute('role', 'group');
  tabs.setAttribute('aria-label', '编辑项目');
  const form = element('form');
  const subject = element('label', undefined, 'field');
  const select = element('select');
  const selectLabel = element('span');
  subject.append(selectLabel, select);
  const fields = element('div', undefined, 'test-fields');
  const actions = element('div', undefined, 'actions');
  const apply = element('button', '应用修改', 'primary');
  apply.type = 'submit';
  const leave = element('button', '还原并退出测试');
  leave.type = 'button';
  leave.onclick = exit;
  const message = element('p', '', 'test-message');
  message.setAttribute('role','status');
  actions.append(leave, apply);
  form.append(subject, fields, actions, message);
  root.append(seatField, element('p','切换立即生效。接管过的阵营保留已有命令并自动防守，关闭面板可继续测试。'), tabs, form);
  body.append(root);

  const tabButtons = {};
  for (const [key,name] of Object.entries(sections)) {
    const b = element('button',name);
    b.type = 'button';
    b.onclick = () => { if (section !== key) { section = key; renderSubject(); } };
    tabs.append(b);
    tabButtons[key] = b;
  }
  function renderSubject() {
    const opts = section === 'faction' ? state.players.map(p => [p.id, factionLabel(p)])
      : section === 'site' ? state.nodes.map(n => [n.id,n.name])
      : Object.entries(table).map(([kind,spec]) => [kind,spec.name]);
    selectLabel.textContent = {faction:'编辑阵营', site:'选择地块', building:'选择建筑类型'}[section];
    select.replaceChildren(...opts.map(([value,name]) => new Option(name,value)));
    select.value = String(selection[section]);
    for (const [key,b] of Object.entries(tabButtons)) b.setAttribute('aria-pressed', String(key === section));
    renderFields();
  }

  function renderFields() {
    fields.replaceChildren();
    message.textContent = section === 'building' ? '参数对本局所有同类建筑生效。' :
      section === 'faction' ? '士兵属性同时作用于驻军、行军部队和新兵。' : '';
    const id = selection[section], schema = testFields(state, section, id);
    for (const f of schema) {
      const label = element('label', f.label);
      const input = element(f.options ? 'select' : 'input');
      input.name = f.key;
      input.setAttribute('aria-label', f.label);
      if (f.options) input.replaceChildren(...f.options.map(([v,name]) => new Option(name,v)));
      else {
        input.type = 'number';
        input.required = true;
        input.min = f.min; input.max = f.max; input.step = f.step;
      }
      input.value = f.value;
      label.append(input);
      fields.append(label);
    }
    if (section === 'site') {
      const { building, level, turrets, max, points, wallLevel, wallHP } = form.elements;
      function limits() {
        level.max = maxLevel(building.value);
        level.disabled = Number(level.max) === 1;
        level.value = Math.min(Number(level.max), Number(level.value));
        turrets.max = maxTurretSlots(building.value,state.nodes[id].satellite);
        turrets.value = Math.min(Number(turrets.max), Number(turrets.value));
      }
      limits();
      wallLevel.onchange = () => {
        wallHP.max = Number(wallLevel.value) === 2 ? DEFENSES.wall.upgradedHP : DEFENSES.wall.hp;
        wallHP.value = Math.min(Number(wallHP.max), Number(wallHP.value));
      };
      wallLevel.onchange();
      let priorLevel = Number(level.value);
      function resize(next) {
        points.value = Math.round(next * Math.min(1, Number(points.value) / (Number(max.value) || 1)) * 1e6) / 1e6;
        max.value = next;
      }
      building.onchange = () => {
        level.value = priorLevel = 1;
        limits();
        resize(captureThreshold(state.nodes[id], table[building.value]));
      };
      level.onchange = () => {
        const next = Number(level.value);
        if (!level.checkValidity()) return;
        const node = { ...state.nodes[id], building:building.value };
        resize(Number(max.value) + buildingSpec(node,state,next).capture - buildingSpec(node,state,priorLevel).capture);
        priorLevel = next;
      };
    }
    form.onsubmit = e => {
      e.preventDefault();
      const values = Object.fromEntries(schema.map(f => {
        const input = form.elements.namedItem(f.key);
        return [f.key, typeof f.value === 'number' ? Number(input.value) : input.value];
      }));
      try {
        applyTestValues(state, section, id, values);
        changed();
        message.textContent = '已应用到测试战局。';
      } catch (err) { message.textContent = err.message; }
    };
  }
  select.onchange = () => {
    selection[section] = section === 'building' ? select.value : Number(select.value);
    renderFields();
  };
  renderSubject();
}
