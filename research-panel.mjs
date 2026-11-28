import { TECHNOLOGIES, TECH_CATEGORIES, DOCTRINE_WARMUP_TICKS, meetsPrerequisite, researchEconomy, synthesisIncome, technologyStatus } from './core/technology.mjs';
import { FACTIONS, TICK_MS } from './core/rules.mjs';
import { icon } from './icons.mjs';

const projects = Object.values(TECHNOLOGIES).sort((a,b) => a.tier - b.tier);
const tierNames = ['','基础','专业','尖端'];
const rate = value => (value >= 0 ? '+' : '−') + Number(Math.abs(value).toFixed(2)) + '/秒';
const pretty = value => Number(value.toFixed(2));
const labels = {owned:'已研发', active:'运行中', paused:'供给不足', warming:'预备中'};
const categoryIcons = {buildings:'build', defense:'shield', upgrades:'chevrons', buffs:'activity'};
const warmupSeconds = DOCTRINE_WARMUP_TICKS * TICK_MS / 1000;

function element(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}
function write(el,text) {
  if (el.textContent !== text) el.textContent = text;
}
function price(info) {
  return info.upkeep ? pretty(info.upkeep) + ' 点/秒' : info.cost + ' 点';
}

export function showResearch(body, readOnly, submit) {
  body.classList.add('research-panel');
  const summary = element('div','research-budget');
  const balances = ['科研点','科研产出','科研支出','净科研流'].map(label => {
    const cell = element('div'), value = element('strong');
    cell.append(element('small',null,label),value);
    summary.append(cell);
    return value;
  });
  const tabs = element('div','research-tabs');
  tabs.setAttribute('role','tablist');
  tabs.setAttribute('aria-label','科研分类');
  const section = element('div','research-projects');
  section.setAttribute('role','tabpanel');
  section.id = 'researchProjects';
  const note = element('p','research-note');
  const message = element('p','research-result');
  message.setAttribute('role','status');
  body.append(summary,tabs,note,section,message);
  const categories = Object.keys(TECH_CATEGORIES);
  const tabButtons = new Map(), cards = [];
  let category = categories[0];
  let latest, seat, currentRow, funding, pending = false;

  function selectCategory(next) {
    category = next;
    for (const [key,b] of tabButtons) {
      b.setAttribute('aria-selected',String(key === category));
      b.tabIndex = key === category ? 0 : -1;
    }
    section.setAttribute('aria-labelledby','researchTab-' + category);
    for (const card of cards) card.root.hidden = card.project.category !== category;
    if (latest) refresh(latest,seat,currentRow);
  }
  for (const key of categories) {
    const tab = element('button');
    tab.id = 'researchTab-' + key;
    tab.setAttribute('role','tab');
    tab.setAttribute('aria-controls',section.id);
    const glyph = element('i');
    glyph.setAttribute('aria-hidden','true');
    glyph.innerHTML = icon(categoryIcons[key]);
    tab.append(glyph,document.createTextNode(TECH_CATEGORIES[key]));
    tab.onclick = () => selectCategory(key);
    tab.onkeydown = e => {
      const index = categories.indexOf(key);
      const next = {ArrowRight:(index + 1) % categories.length, ArrowLeft:(index + categories.length - 1) % categories.length,
        Home:0, End:categories.length - 1}[e.key];
      if (next === undefined) return;
      e.preventDefault();
      selectCategory(categories[next]);
      tabButtons.get(categories[next]).focus();
    };
    tabs.append(tab);
    tabButtons.set(key,tab);
  }
  for (const project of projects) {
    const root = element('article','research-project');
    root.id = 'researchProject-' + project.id;
    root.dataset.tier = project.tier;
    const text = element('div'), heading = element('h3'), cost = element('span','research-price');
    const tier = element('span','research-tier',project.experimental ? '黑科技' : tierNames[project.tier]);
    heading.tabIndex = -1;
    heading.append(tier,document.createTextNode(project.name),cost);
    const status = element('small','research-condition');
    text.append(heading,element('p',null,project.description));
    if (project.requiresAny?.length) {
      const prerequisites = element('div','research-prerequisites');
      prerequisites.append(document.createTextNode('前置 '));
      project.requiresAny.forEach((id,index) => {
        const required = TECHNOLOGIES[id];
        const link = element('button',null,required.name);
        link.type = 'button';
        link.setAttribute('aria-label','查看前置项目「' + required.name + '」');
        link.onclick = () => {
          selectCategory(required.category);
          const target = document.getElementById('researchProject-' + id);
          target.querySelector('h3').focus({preventScroll:true});
          target.scrollIntoView({block:'nearest'});
        };
        if (index) prerequisites.append(document.createTextNode(' 或 '));
        prerequisites.append(link);
      });
      text.append(prerequisites);
    }
    text.append(status);
    const action = element('button','primary');
    action.onclick = async () => {
      if (pending || action.disabled || !latest || readOnly) return;
      const current = technologyStatus(latest,seat,project.id,currentRow);
      const selected = funding.selected === project.id && !!project.upkeep;
      if (!selected && current.state !== 'available') return;
      pending = true;
      write(message,'');
      refresh(latest,seat,currentRow);
      try {
        const order = project.upkeep ? {type:'doctrine',tech:selected ? null : project.id} : {type:'unlock',tech:project.id};
        const accepted = await submit(order);
        write(message,accepted ? (project.upkeep ? (selected ? '已停用' : '已选用') : '已研发') + '「' + project.name + '」。' :
          '条件已发生变化，请查看项目状态。');
      } catch {
        write(message,'未收到指令回执，请检查连接。');
      } finally {
        pending = false;
        if (message.isConnected) refresh(latest,seat,currentRow);
      }
    };
    root.append(text,action);
    section.append(root);
    cards.push({root,project,cost,status,action});
  }
  selectCategory(category);

  function refresh(s,player,row) {
    latest = s;
    seat = player;
    currentRow = row;
    funding = researchEconomy(s,player,row);
    const p = s.players[player];
    const locked = readOnly || p.eliminatedAt != null || s.winner !== null;
    const fieldUse = funding.fieldUpkeep ?? 0;
    const amounts = [p.research + '',pretty(funding.gross) + '/秒',pretty(funding.upkeep + fieldUse) + '/秒',rate(funding.net)];
    balances[2].parentElement.title = '科研增益 ' + pretty(funding.upkeep) + ' 点/秒，电磁牵制 ' + pretty(fieldUse) + ' 点/秒';
    balances.forEach((value,i) => write(value,amounts[i]));
    const who = readOnly ? '观战 · ' + FACTIONS[p.faction] + '。' : '';
    const selectedName = TECHNOLOGIES[funding.selected]?.name;
    const instruction = category === 'buffs' ? (selectedName ? '当前方案「' + selectedName + '」。' : '') +
      '一次可运行一项增益，可随时切换或停用。连续供给 ' + warmupSeconds +
      ' 秒后生效，科研不足时自动暂停。' : '';
    write(note,who + instruction);
    note.hidden = !(who || instruction);
    for (const {root,project,cost,status,action} of cards) {
      if (root.hidden) continue;
      const info = technologyStatus(s,player,project.id,row);
      const selected = funding.selected === project.id && !!project.upkeep;
      root.dataset.state = info.state;
      write(cost,price(info));
      let reason = info.state === 'warming' ? '预备中 · ' + Math.ceil(funding.readyIn) + ' 秒后生效' :
        info.state === 'owned' ? '' : info.reason;
      const eligible = meetsPrerequisite(s,player,project.id);
      if (!eligible && info.state === 'locked' && s.winner == null && p.eliminatedAt == null) reason = '前置未完成';
      if (info.state === 'locked' && info.cost > p.research && funding.net > 0 && eligible && s.winner == null && p.eliminatedAt == null) {
        const seconds = Math.ceil((info.cost - p.research) / funding.net);
        const minutes = Math.floor(seconds / 60), remainder = seconds % 60;
        reason += ' · 按当前净产出约 ' + (minutes ? minutes + ' 分' : '') + (remainder ? remainder + ' 秒' : '');
      }
      if (project.id === 'synthesis' && (info.state === 'active' || info.state === 'available'))
        reason = (info.state === 'active' ? '正在铸造' : '按当前科研供给') + ' · +' + pretty(synthesisIncome(funding.gross)) + ' 金/秒';
      write(status,reason);
      status.hidden = !reason;
      const verb = project.upkeep ? selected ? '停用' : selectedName ? '切换' : '启用' : '研发';
      const label = locked ? labels[info.state] ?? (info.state === 'available' ? (project.upkeep ? '可启用' : '可研发') : '条件未满足') :
        selected ? verb : info.state === 'owned' ? labels.owned : verb;
      write(action,label);
      action.disabled = locked || pending || (!selected && info.state !== 'available');
      action.setAttribute('aria-label',label + ' · ' + project.name);
    }
  }
  return refresh;
}
