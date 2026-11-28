import { MIN_STACKED_FIELD_SPEED } from './core/flux-fields.mjs';
import {
  LocalSession, DRAW,
  MAPS,
  BUILDINGS,
  TICK_MS,
  canDispatch,
  missileRestriction,
  strategicLaunchRestriction,
  factionStats,
  FACTIONS,
} from './core/game.mjs';
import { dispatchQuote, placementIssue, SATELLITE_COST } from './core/territory.mjs';
import { maxLevel, buildingSpec } from './core/buildings.mjs';
import { TECHNOLOGIES } from './core/technology.mjs';
import { landShare, upkeepChange, UPKEEP_START, LAND_UPKEEP, UPKEEP_STEP, OVER_SHARE_STEP, MAX_SITE_UPKEEP } from './core/economy.mjs';
import { AI_LEVELS } from './core/ai.mjs';
import { commandStyle } from './core/ai-personality.mjs';
import { routeBlocker } from './core/geography.mjs';
import { localBattlefield, factionCounts } from './core/maps.mjs';
import { OnlineSession, matchmaker } from './core/online.mjs';
import { LocalPlanner } from './local-planner.mjs';
import { Playback } from './playback.mjs';
import { Overview } from './overview.mjs';
import { Board, colors, CAPTURE_PULSE_MS } from './board.mjs';
import { drawTerrain } from './terrain.mjs';
import { operatingStatus, showBuildChoices, showSiteInfo, showImprovements } from './site-panel.mjs';
import { showWatchSetup } from './watch-panel.mjs';
import { showTestPanel } from './test-panel.mjs';
import { showResearch } from './research-panel.mjs';
import { icon, castle } from './icons.mjs';
const $ = (id) => document.getElementById(id);
document.querySelectorAll('i[data-icon]').forEach((el) => (el.innerHTML = icon(el.dataset.icon)));
const pad = (n) => String(n).padStart(2, '0');
function clock(ticks) {
  const s = Math.floor((ticks * TICK_MS) / 1000);
  return pad(Math.floor(s / 60)) + ':' + pad(s % 60);
}
$('difficulty').replaceChildren(...Object.entries(AI_LEVELS).map(([key, level]) =>
  new Option(level.label + '难度', key, key === 'medium', key === 'medium')));
let current = new LocalSession('sanchuan'),
  selected = 0,
  percent = 50,
  running = false,
  paused = false,
  feedback = '',
  sound = false,
  audio = null,
  acc = 0;
let displayedArt = '',
  seenEvent = null,
  lastTime = performance.now();
const board = new Board($('board'), () => current);
const planner = new LocalPlanner();
const overview = new Overview($('mini'), board, colors);
let playback = new Playback();
let resultDismissed = false, finishElapsed = 0, lastSoundTick = null, blastNoise;
let inspected = null, refreshSitePanel = null, refreshResearch = null;
$('researchOpen').onclick = openResearch;
function dismissSiteMenu() {
  inspected = board.inspected = null;
  board.flight = null;
  $('siteMenu').hidden = true;
}
function endAim() {
  board.placing = false;
  board.placementPointer = null;
  $('foundSite').setAttribute('aria-pressed', 'false');
  board.aim = board.aimHover = board.aimTarget = null;
  $('board').classList.remove('aiming');
  $('aimNotice').hidden = true;
  $('confirmStrategic').hidden = true;
}
function setTerritory(shown) {
  board.showTerritory = shown;
  $('territoryToggle').setAttribute('aria-pressed',String(shown));
  if ($('legend').lastElementChild) $('legend').lastElementChild.textContent = shown ? '野区' : '中立';
}
$('territoryToggle').onclick = () => {
  endAim();
  setTerritory(!board.showTerritory);
};
$('foundSite').onclick = () => {
  const active = board.placing;
  endAim();
  if (active || current.spectator || paused || current.state.winner !== null) return;
  dismissSiteMenu();
  setTerritory(false);
  board.placing = true;
  $('foundSite').setAttribute('aria-pressed','true');
  $('board').classList.add('aiming');
  $('aimNotice').hidden = false;
  $('stopBombard').hidden = true;
  setText('aimText', '卫星地块 · ' + SATELLITE_COST + ' 金　点绿色区域建造，斜纹为禁建区');
};
let founding = false;
async function foundSite(point) {
  const session = current;
  if (founding) return;
  const issue = placementIssue(session.state, session.controlledPlayer, point);
  if (issue || session.state.players[session.controlledPlayer].gold < SATELLITE_COST) {
    setText('aimText', issue || '金币不足，建立卫星地块需要 ' + SATELLITE_COST + ' 金');
    return;
  }
  founding = true;
  try {
    const accepted = await session.send({type:'found', ...point});
    if (session !== current || !board.placing) return;
    if (!accepted) { setText('aimText','位置或资金已变化，请重新选址'); return; }
    if (!(session instanceof OnlineSession)) recordLocal();
    endAim();
    const site = session.state.nodes.find(n => n.satellite && n.x === point.x && n.y === point.y);
    if (site) inspect(site.id);
    if (!running) start();
    update();
  } catch {
    if (session === current) setText('aimText','未收到建造回执，请重试');
  } finally { founding = false; }
}
function beginAim() {
  const base = current.state.nodes[inspected];
  if (base?.owner !== current.controlledPlayer) return;
  const spec = buildingSpec(base,current.state);
  if (!spec.missile && !spec.strategic) return;
  dismissSiteMenu();
  board.aim = base.id;
  board.aimTarget = null;
  $('board').classList.add('aiming');
  $('aimNotice').hidden = false;
  if (spec.strategic) updateStrategicAim(current.state,base,spec.strategic);
  else {
    const status = operatingStatus(current.state,base,spec);
    setText('aimText', '选择射程内的其他地块，可支援遇袭的友城' + (status ? ' · ' + status : ''));
  }
  $('stopBombard').hidden = !!spec.strategic || base.missileTarget == null;
}
let launching = false;
function updateStrategicAim(s,base,weapon) {
  const target = s.nodes[board.aimTarget];
  const reason = target ? strategicLaunchRestriction(s,current.controlledPlayer,base.id,target.id) : '';
  const status = reason && reason !== '洲际导弹装填中' ? reason : operatingStatus(s,base);
  const prompt = target ? '伤害由爆心向外衰减' : '点选全图目标预览波及范围';
  setText('aimText', '洲际打击 · ' + (target ? target.name : '每发 ' + weapon.cost + ' 金') + ' · ' +
    (status === '可发射' ? prompt : status));
  $('confirmStrategic').hidden = !target;
  $('confirmStrategic').disabled = launching || !!reason;
  setText('confirmStrategic','发射一枚 · ' + weapon.cost + ' 金');
}
async function launchStrategic() {
  const session = current, from = board.aim, to = board.aimTarget;
  if (launching || from == null || to == null || strategicLaunchRestriction(session.state,session.controlledPlayer,from,to)) return;
  launching = true;
  $('confirmStrategic').disabled = true;
  try {
    const accepted = await session.send({type:'launchStrategic',from,to});
    if (session !== current || board.aim !== from) return;
    if (!accepted) { setText('aimText','发射条件已变化，请重新检查目标与资金'); return; }
    if (!(session instanceof OnlineSession)) recordLocal();
    endAim();
    if (!running) start();
    tone(310);
    feedbackText('已向' + session.state.nodes[to].name + '发射一枚洲际导弹。');
  } catch {
    if (session === current && from === board.aim) setText('aimText','未收到发射回执，请检查连接');
  } finally { launching = false; }
}
async function targetSite(id) {
  const session = current, from = board.aim;
  if (from === null) return;
  const base = session.state.nodes[from], weapon = buildingSpec(base,session.state).strategic;
  if (weapon) {
    board.aimTarget = id;
    updateStrategicAim(session.state,base,weapon);
    return;
  }
  const reason = id === null ? '' : missileRestriction(session.state, session.controlledPlayer, from, id);
  if (reason) { setText('aimText', reason); return; }
  try {
    const accepted = await session.send({ type: 'target', from, to: id });
    if (session !== current || from !== board.aim) return;
    if (!accepted) { setText('aimText', '目标状态已变化，请重新选择'); return; }
    if (!(session instanceof OnlineSession)) recordLocal();
    endAim();
    if (id !== null && !running) start();
    tone(580);
    const status = operatingStatus(session.state,session.state.nodes[from]);
    feedbackText(id === null ? '基地已停止发射。' : '已锁定' + session.state.nodes[id].name +
      (status ? ' · ' + status : '。'));
  } catch {
    if (session === current && from === board.aim) setText('aimText', '未收到指令回执，请重试');
  }
}
$('siteLaunch').onclick = beginAim;
$('confirmStrategic').onclick = launchStrategic;
$('stopBombard').onclick = () => targetSite(null);
$('cancelAim').onclick = endAim;
function recordLocal() {
  playback.pushLocal(current.state);
}
recordLocal();
function tone(hz = 480) {
  if (!sound || !audio) return;
  const osc = audio.createOscillator(),
    gain = audio.createGain();
  osc.type = 'sine';
  osc.frequency.value = hz;
  gain.gain.setValueAtTime(0.045, audio.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + 0.13);
  osc.connect(gain);
  gain.connect(audio.destination);
  osc.start();
  osc.stop(audio.currentTime + 0.14);
}
function playImpactSound() {
  const t = audio.currentTime;
  const bass = audio.createOscillator(), gain = audio.createGain();
  bass.frequency.setValueAtTime(145, t);
  bass.frequency.exponentialRampToValueAtTime(39, t + 0.32);
  gain.gain.setValueAtTime(0.001, t);
  gain.gain.exponentialRampToValueAtTime(0.16, t + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.001, t + 0.42);
  bass.connect(gain).connect(audio.destination);
  bass.start(t);
  bass.stop(t + 0.43);

  if (!blastNoise) {
    blastNoise = audio.createBuffer(1, Math.ceil(audio.sampleRate * 0.32), audio.sampleRate);
    const data = blastNoise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = (2 * Math.random() - 1) * (1 - i / data.length) ** 3;
  }
  const noise = audio.createBufferSource(), lowpass = audio.createBiquadFilter(), level = audio.createGain();
  noise.buffer = blastNoise;
  lowpass.frequency.setValueAtTime(1750, t);
  lowpass.frequency.exponentialRampToValueAtTime(190, t + 0.29);
  level.gain.value = 0.13;
  noise.connect(lowpass).connect(level).connect(audio.destination);
  noise.start(t);
}
function feedbackText(text) {
  feedback = text;
  update();
}
function start() {
  running = true;
  paused = false;
  lastTime = performance.now();
}
function reset(mapId) {
  $('gameMenu').open = false;
  $('modeLabel').textContent = 'PVE 演习';
  $('systemStatus').textContent = '单人战役';
  const rivals = mapId === current.state.mapId ? Number($('rivals').value) : undefined;
  current = new LocalSession(localBattlefield(mapId, rivals), undefined, $('difficulty').value);
  playback = new Playback();
  recordLocal();
  selected = 0;
  releaseGesture();
  paused = false;
  running = false;
  feedback = '';
  seenEvent = null;
  board.drag = null;
  acc = 0;
  rebuild();
  update();
}
let savedExercise = null, watchOptions = null, watchedFaction = 0;
function startWatching(options) {
  if (!(current instanceof LocalSession) || lobby || current.originalState) return;
  if (!current.spectator) savedExercise = { session: current, playback, running, paused, selected, acc, feedback };
  watchOptions = options;
  current = LocalSession.exhibition(localBattlefield(options.mapId, options.rivals), options.levels);
  selected = current.state.contest ?? 0;
  watchedFaction = 0;
  playback = new Playback();
  recordLocal();
  acc = 0;
  seenEvent = null;
  feedback = '';
  close();
  releaseGesture();
  start();
  rebuild();
  if (current.state.nodes.length >= 60) board.fitMap();
  else board.glideTo(current.state.nodes[selected]);
  update();
}
function configureWatch() {
  modal('AI 观战');
  showWatchSetup($('modalBody'), current.spectator ? watchOptions :
    { mapId: current.state.mapId, rivals: Number($('rivals').value), levels: [] }, startWatching);
}
function leaveWatch() {
  const saved = savedExercise;
  if (!saved) return;
  ({ session: current, playback, running, paused, selected, acc, feedback } = saved);
  savedExercise = null;
  seenEvent = null;
  $('gameMenu').open = false;
  lastTime = performance.now();
  rebuild();
  board.glideTo(current.state.nodes[selected]);
  update();
}
$('leaveWatch').onclick = leaveWatch;
$('watchNav').onclick = () => current.spectator ? leaveWatch() : configureWatch();
$('watchFaction').onchange = () => {
  watchedFaction = Number($('watchFaction').value);
  dismissSiteMenu();
  const home = homeNode();
  if (home) { selected = home.id; board.glideTo(home); }
  update();
};
function rebuild() {
  planner.reset();
  touches.clear();
  pinching = false;
  lastSoundTick = null;
  resultDismissed = false;
  finishElapsed = 0;
  endAim();
  dismissSiteMenu();
  const m = MAPS.find((map) => map.id === current.state.mapId);
  $('mapName').textContent = m.name;
  document.title = m.name + ' · 纸上战场';
  delete $('breakdown').dataset.roster;
  const players = current.state.players;
  const counts = factionCounts(m);
  $('rivals').replaceChildren(...counts.map(n => new Option((n - 1) + ' 家对手', n - 1)));
  $('rivals').value = players.length - 1;
  $('rivals').hidden = counts.length === 1;
  $('modeLabel').textContent =
    (current.spectator ? 'AI 观战' : current instanceof OnlineSession ? 'PVP' : current.originalState ? '测试 · ' + FACTIONS[players[current.controlledPlayer].faction] : 'PVE') +
    { 2: ' · 双方对抗', 3: ' · 三方混战', 4: ' · 四方混战', 5: ' · 五方混战', 6: ' · 六方混战' }[players.length] +
    (current instanceof LocalSession && !current.spectator ? ' · ' + AI_LEVELS[current.difficulty].label : '');
  const watching = !!current.spectator;
  $('testMode').hidden = watching || !(current instanceof LocalSession);
  $('watchNav').querySelector('span').textContent = watching ? '返回单人战局' : 'AI 观战';
  $('watchControls').hidden = !watching;
  $('leaveWatch').hidden = !watching;
  $('orders').hidden = $('objective').hidden = $('onlineNav').hidden = watching;
  $('board').setAttribute('aria-label', (watching ? '拖动平移视野，轻点查看地块' : '从有己方士兵的地块拖至目标地块派兵') + '，滚轮或双指缩放');
  if (!(current instanceof OnlineSession)) setText('systemStatus', watching ? '本地 AI 观战' : '单人战役');
  if (watching) {
    $('watchFaction').replaceChildren(...players.map(p => new Option(
      [FACTIONS[p.faction], commandStyle(current.state.seed,p.id), AI_LEVELS[current.seatLevels[p.id]].label + '难度'].join(' · '), p.id)));
    $('watchFaction').value = watchedFaction;
  }
  document.querySelectorAll('.resources [role="group"]').forEach((el,i) => {
    const label = (watching ? '观察阵营' : '我方') + ['兵力','金钱','科研点'][i];
    el.setAttribute('aria-label', label);
    el.title = label + ['与每秒产兵','与每秒净现金流','与每秒净科研流'][i];
  });
  $('homeView').title = watching ? '定位观察阵营主城' : '回到己方主城';
  $('homeView').setAttribute('aria-label', $('homeView').title);
  $('legend').replaceChildren(
    ...[...players.map((p, i) => (i === current.controlledPlayer && !current.spectator ? '我方' : FACTIONS[p.faction])), board.showTerritory ? '野区' : '中立'].map(
      (name, i) => {
        const item = document.createElement('span');
        item.textContent = name;
        item.style.setProperty(
          '--faction',
          colors[i] && i < players.length ? colors[i] : '#b8c2aa',
        );
        return item;
      },
    ),
  );
  $('foundSite').hidden = watching;
  rebuildLocations();
}
function rebuildLocations() {
  $('locations').replaceChildren(
    ...current.state.nodes.map((n) => {
      const button = document.createElement('button');
      button.textContent = n.name;
      button.onclick = () => board.placing ? foundSite({x:n.x,y:n.y}) : board.aim === null ? inspect(n.id) : targetSite(n.id);
      return button;
    }),
  );
}
function setText(id, value) {
  const el = $(id),
    text = String(value);
  if (el.textContent !== text) el.textContent = text;
}
function update() {
  const s = current.state,
    n = s.nodes[selected],
    owner = n.owner,
    team = owner === null ? '中立' : owner === current.controlledPlayer && !current.spectator ? '我方' : FACTIONS[s.players[owner].faction];
  if (board.drag && (s.winner !== null || !canDispatch(s.nodes[board.drag.from], current.controlledPlayer)))
    releaseGesture();
  if ($('locations').childElementCount !== s.nodes.length) rebuildLocations();
  if (board.placing && (s.winner !== null || s.players[current.controlledPlayer].eliminatedAt != null)) endAim();
  const stats = factionStats(s),
    mine = stats[current.spectator ? watchedFaction : current.controlledPlayer];
  $('opening').hidden = running || current instanceof OnlineSession || !!current.originalState;
  $('watchNav').hidden = current instanceof OnlineSession || !!lobby || !!current.originalState;
  setText('gold', mine.gold);
  setText('research', mine.research);
  setText('researchRate', formatRate(mine.researchRate));
  const program = TECHNOLOGIES[mine.activeDoctrine];
  const researchButton = $('researchOpen');
  researchButton.title = program ? '科研中心 · ' + program.name + '运行中' : '打开科研中心';
  researchButton.classList.toggle('experimental',!!program?.experimental);
  if ($('modal').open) refreshResearch?.(s,mine.id,mine);
  const site = s.nodes[inspected], launcher = s.nodes[board.aim];
  const canOrder = !current.spectator && s.players[current.controlledPlayer].eliminatedAt == null && s.winner === null;
  $('foundSite').disabled = !canOrder;
  $('siteBuild').hidden = !canOrder;
  $('siteAbandon').hidden = !canOrder || site?.owner !== current.controlledPlayer;
  if (!current.spectator) setText('objectiveText', mine.eliminatedAt != null ? '我方已出局 · 可继续观战' : '夺尽敌地，歼灭敌军');
  $('siteUpgrade').hidden = current.spectator || site?.owner !== current.controlledPlayer || maxLevel(site.building) === 1;
  $('siteDefense').hidden = current.spectator || site?.owner !== current.controlledPlayer;
  const spec = site && buildingSpec(site,s);
  $('siteLaunch').hidden = !canOrder || site?.owner !== current.controlledPlayer || !(spec.missile || spec.strategic);
  if (!$('siteLaunch').hidden) $('siteLaunch').title = operatingStatus(s,site,spec) || '选择轰炸目标';
  $('siteField').hidden = !canOrder || site?.owner !== current.controlledPlayer || !spec.field;
  if (spec?.field && !$('siteField').hidden) {
    const enabled = site.fieldEnabled !== false;
    const label = enabled ? '停用' : '启用';
    const button = $('siteField');
    button.querySelector('span').textContent = label;
    button.setAttribute('aria-pressed',String(enabled));
    button.title = label + '电磁牵制 · ' + operatingStatus(s,site,spec);
    button.setAttribute('aria-label',button.title);
  }
  if (board.aim !== null) {
    const firing = launcher && buildingSpec(launcher,s);
    if (launcher?.owner !== current.controlledPlayer || !(firing.missile || firing.strategic) || !canOrder) endAim();
    else if (firing.strategic) updateStrategicAim(s,launcher,firing.strategic);
    else $('stopBombard').hidden = launcher.missileTarget == null;
  }
  setText('army', mine.army);
  setText('capacity', mine.capacity);
  $('army').closest('.military').classList.toggle('at-capacity', mine.army >= mine.capacity);
  setText('armyRate', formatRate(mine.troopRate));
  setText('goldRate', formatRate(mine.goldRate));
  if ($('modal').open) refreshSitePanel?.(s);
  if ($('modal').open && $('statRows')) updateStats(stats);
  setText('time', clock(s.tick));
  setText('nodeName', n.name);
  setText(
    'nodeTeam',
    team + (n.building ? ' · ' + BUILDINGS[n.building].name + (maxLevel(n.building) > 1 ? ' ' + n.level + ' 级' : '') : n.owner === null ? '' : ' · 空地'),
  );
  $('nodeTeam').style.color = colors[owner] || '#c1c7ac';
  setText(
    'nodeTroops',
    n.troops.reduce((a, b) => a + b, 0),
  );
  const art = team + n.building + n.level;
  if (displayedArt !== art) {
    $('buildingArt').innerHTML = castle(owner, n.building || 'empty', n.level);
    displayedArt = art;
  }
  const event = s.events.at(-1);
  if (event && (event.tick !== seenEvent?.tick || event.text !== seenEvent?.text)) {
    feedback = '';
    seenEvent = event;
  }
  setText(
    'logText',
    feedback ||
      event?.text ||
      (running
        ? '战役开始，夺取敌方全部地块并消灭所有敌兵。'
        : '拖动空地平移视野，从有我军的地块拖出派兵。'),
  );
  setText('logTime', clock(event?.tick || 0));
  const online = current instanceof OnlineSession;
  $('battleNav').classList.toggle('active', !online);
  $('onlineNav').classList.toggle('active', online);
  const resetLabel = current.spectator ? '重新观战' : online ? '管理联机房间' : '重新开始';
  $('reset').setAttribute('aria-label', resetLabel);
  if ($('reset').lastChild.textContent !== resetLabel)
    $('reset').lastChild.textContent = resetLabel;
  const mapAction = $('changeMap').lastChild;
  const mapLabel = current.spectator ? '观战设置' : online ? '房间详情' : '切换地图';
  if (mapAction.textContent !== mapLabel) mapAction.textContent = mapLabel;
  const breakdown = $('breakdown');
  breakdown.hidden = n.phase !== 'battle';
  if (!breakdown.hidden) {
    const active = n.troops.map((count, id) => ({ count, id })).filter((p) => p.count);
    const key = active.map((p) => p.id + '-' + p.count).join(',');
    if (breakdown.dataset.roster !== key) {
      breakdown.dataset.roster = key;
      breakdown.replaceChildren(
        ...active.map(({ id, count }) => {
          const span = document.createElement('span');
          span.style.color = colors[id];
          span.textContent = (id === current.controlledPlayer && !current.spectator ? '我方' : FACTIONS[s.players[id].faction]) + ' ' + count;
          return span;
        }),
      );
    }
  }
  const locked = s.winner !== null;
  if (locked) {
    dismissSiteMenu();
    if (refreshSitePanel && $('modal').open) close();
  }
  $('pause').disabled = locked || current instanceof OnlineSession;
  const p = paused || !running ? 'play' : 'pause';
  if ($('pause').dataset.icon !== p) {
    $('pause').innerHTML = icon(p);
    $('pause').dataset.icon = p;
  }
  $('pause').setAttribute('aria-label', paused ? '继续战役' : running ? '暂停战役' : '开始战斗');
  if (!locked) $('cover').hidden = !paused;
  if (locked || paused) {
    const winner = locked && s.winner !== DRAW ? FACTIONS[s.players[s.winner].faction] : '';
    const victory = !current.spectator && s.winner === current.controlledPlayer;
    setText('coverTitle', !locked ? '战役已暂停' : s.winner === DRAW ? '战役平局' :
      current.spectator ? winner + '获胜' : victory ? '战役胜利' : '战役落败');
    setText('coverText', !locked ? '部队和战场时钟已暂停。' : s.winner === DRAW ? '各方同时失去全部地块与士兵。' :
      (victory ? '我方' : winner) + '获胜，其余势力已失去全部地块与士兵。');
    setText(
      'resume',
      locked ? (current instanceof OnlineSession ? '返回演习' : '再来一局') : '继续战斗',
    );
  }
}
async function send(from, to) {
  if (paused || current.state.winner !== null) return;
  const session = current;
  const blocked = routeBlocker(session.state.mapId, session.state.nodes[from], session.state.nodes[to]);
  if (blocked) { feedbackText(blocked + '阻挡行军，请经其他地块中转。'); return; }
  const {cost} = dispatchQuote(session.state,session.controlledPlayer,session.state.nodes[from],session.state.nodes[to],percent);
  if (session.state.players[session.controlledPlayer].gold < cost) { feedbackText('调兵需要 ' + cost + ' 金，当前现金不足。'); return; }
  let accepted;
  try {
    accepted = await session.send({ type: 'send', from, to, percent });
  } catch {
    feedbackText('指令回执中断，请检查连接。');
    return;
  }
  if (session !== current) return;
  if (accepted) {
    if (!(session instanceof OnlineSession)) recordLocal();
    if (!running) start();
    tone();
    if (inspected === null) selected = to;
    update();
  } else {
    feedbackText('驻军、行军路线或可用现金已变化。');
  }
}
function inspect(id) {
  if (paused || current.state.winner !== null) return;
  dismissSiteMenu();
  inspected = board.inspected = selected = id;
  board.glideTo(current.state.nodes[id]);
  feedbackText('已查看' + current.state.nodes[id].name + '。');
}
function xy(e) {
  const b = $('board').getBoundingClientRect();
  return { x: e.clientX - b.left, y: e.clientY - b.top };
}
let press = null;
const touches = new Map();
let pinching = false;
function pinchGesture() {
  const [a, b] = touches.values();
  return { center: { x: (a.x+b.x)/2, y: (a.y+b.y)/2 }, distance: Math.hypot(b.x-a.x, b.y-a.y) };
}
$('board').addEventListener('wheel', e => {
  e.preventDefault();
  if (!e.deltaY || pinching) return;
  dismissSiteMenu();
  const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? board.canvas.clientHeight : 1;
  const pixels = Math.max(-600, Math.min(600, e.deltaY * unit));
  board.zoomAt(xy(e), Math.exp(-pixels * .0025));
  if (board.drag) Object.assign(board.drag, xy(e));
  if (board.aim !== null) { const p = xy(e); board.aimHover = board.hit(p.x, p.y); }
}, { passive: false });
function releaseGesture() {
  press = null;
  board.drag = null;
  $('board').classList.remove('panning', 'dispatching');
}
$('board').onpointerdown = (e) => {
  if (e.button !== 0 || paused || current.state.winner !== null) return;
  const p = xy(e);
  if (e.pointerType === 'touch') {
    touches.set(e.pointerId, p);
    $('board').setPointerCapture(e.pointerId);
    if (touches.size > 1) {
      pinching = true;
      dismissSiteMenu();
      releaseGesture();
      return;
    }
  }
  if (!e.isPrimary || pinching) return;
  dismissSiteMenu();
  const id = board.hit(p.x, p.y);
  press = { id, origin: p, last: p, pointer: e.pointerId, moved: false };
  $('board').setPointerCapture(e.pointerId);
  if (!current.spectator && !board.placing && board.aim === null && id !== null && canDispatch(current.state.nodes[id], current.controlledPlayer))
    board.drag = { from: id, percent, ...p, moved: false };
};
$('board').onpointermove = (e) => {
  const p = xy(e);
  if (touches.has(e.pointerId)) {
    const before = touches.size >= 2 ? pinchGesture() : null;
    touches.set(e.pointerId, p);
    if (pinching) {
      if (before) {
        const next = pinchGesture();
        if (before.distance > 2 && next.distance > 2)
          board.zoomAt(before.center, next.distance / before.distance, next.center);
      }
      return;
    }
  }
  if (board.placing) board.placementPointer = p;
  if (board.aim !== null) board.aimHover = board.hit(p.x, p.y);
  if (!press || e.pointerId !== press.pointer) return;
  if (!press.moved && Math.hypot(p.x - press.origin.x, p.y - press.origin.y) < 5) return;
  press.moved = true;
  if (board.drag) {
    Object.assign(board.drag, p, { moved: true });
    selected = press.id;
    $('board').classList.add('dispatching');
  } else {
    board.panBy(p.x - press.last.x, p.y - press.last.y);
    $('board').classList.add('panning');
  }
  press.last = p;
};
function finishPinch(e) {
  if (!touches.delete(e.pointerId)) return false;
  const consumed = pinching;
  if (!touches.size) pinching = false;
  return consumed;
}
$('board').onpointerup = (e) => {
  if (finishPinch(e)) return;
  if (!press || e.pointerId !== press.pointer) return;
  const p = xy(e);
  const destination = board.dropTarget(p.x, p.y);
  if (board.placing && !press.moved) foundSite(board.worldPoint(p));
  else if (destination !== null) send(press.id, destination);
  else if (!press.moved) {
    const hit = board.hit(p.x, p.y);
    if (hit !== null && hit === press.id) board.aim === null ? inspect(hit) : targetSite(hit);
  }
  releaseGesture();
};
$('board').onpointerleave = () => { board.placementPointer = board.aimHover = null; };
$('board').onpointercancel = $('board').onlostpointercapture = e => {
  finishPinch(e);
  if (press?.pointer === e.pointerId) releaseGesture();
};
function homeNode() {
  const id = current.spectator ? watchedFaction : current.controlledPlayer;
  return (
    current.state.nodes.find((n) => n.owner === id && n.capitalOf !== null) ??
    current.state.nodes.find((n) => n.owner === id) ??
    current.state.nodes.find((n) => n.troops[id]) ??
    current.state.nodes[current.state.fleets.find(f => f.player === id)?.to] ??
    current.state.nodes.find((n) => n.capitalOf === id)
  );
}
$('fitView').onclick = () => { dismissSiteMenu(); board.fitMap(); };
$('homeView').onclick = () => {
  dismissSiteMenu();
  board.focus(homeNode());
};
$('mini').addEventListener('pointerdown', dismissSiteMenu);
$('difficulty').onchange = $('rivals').onchange = () => {
  if (!running && !(current instanceof OnlineSession)) reset(current.state.mapId);
};
$('ratios').onclick = (e) => {
  if (e.target.tagName !== 'BUTTON') return;
  percent = parseInt(e.target.textContent, 10);
  for (const b of $('ratios').children) {
    b.classList.toggle('chosen', b === e.target);
    b.setAttribute('aria-pressed', String(b === e.target));
  }
  tone(350);
};
function openSitePanel(mode) {
  if (inspected === null) return;
  const id = inspected, session = current, body = $('modalBody');
  const titles = { build: '建造', info: '基本信息', upgrade: '建筑升级', defense: '地块防御' };
  modal(session.state.nodes[id].name + ' · ' + titles[mode]);
  async function submit(order) {
    try {
      const accepted = await session.send(order);
      if (current !== session) return;
      if (!accepted) { feedbackText('施工条件已变化，请查看当前地块。'); return; }
      if (!(session instanceof OnlineSession)) recordLocal();
      tone(720);
      if (order.type === 'improve') { update(); return; }
      if (refreshSitePanel === panel && $('modal').open) close();
      feedbackText(session.state.nodes[id].name + '已建成' + BUILDINGS[order.building].name + '。');
    } catch {
      if (current === session) feedbackText('未收到指令回执，请检查连接。');
    }
  }
  const panel = mode === 'build' ? showBuildChoices(body, session.state.nodes[id], session.state, session.controlledPlayer, submit)
    : mode === 'info' ? showSiteInfo(body, id, session.spectator ? watchedFaction : session.controlledPlayer)
    : showImprovements(body, id, mode, session.controlledPlayer, submit);
  refreshSitePanel = panel;
  panel(session.state);
}
function openResearch() {
  const session = current;
  modal('科研中心');
  $('modal').classList.add('research-modal');
  async function submit(order) {
    if (session !== current || session.spectator || session.state.winner !== null ||
        session.state.players[session.controlledPlayer].eliminatedAt != null) return false;
    const accepted = await session.send(order);
    if (session !== current || !accepted) return false;
    if (!(session instanceof OnlineSession)) recordLocal();
    tone(680);
    update();
    return true;
  }
  refreshResearch = showResearch($('modalBody'),!!session.spectator,submit);
  refreshResearch(session.state,session.spectator ? watchedFaction : session.controlledPlayer);
  $('modalBody').querySelector('[role="tab"][aria-selected="true"]').focus();
}
async function abandonSite() {
  const session = current, node = inspected;
  if (node == null || session.spectator) return;
  try {
    const accepted = await session.send({ type: 'abandon', node });
    if (session !== current) return;
    if (!accepted) { feedbackText('地块状态已变化。'); return; }
    if (!(session instanceof OnlineSession)) recordLocal();
    if (!running) start();
    update();
    const site = session.state.nodes[node];
    feedbackText(site.name + '已归野。' + (site.troops[session.controlledPlayer] ? '留守部队将按通常规则争夺此地。' : ''));
  } catch { if (session === current) feedbackText('未收到指令回执，请检查连接。'); }
}
$('siteAbandon').onclick = abandonSite;
$('siteField').onclick = async () => {
  const session = current, node = inspected, site = session.state.nodes[node];
  if (!site || site.owner !== session.controlledPlayer || !buildingSpec(site,session.state).field) return;
  const enabled = site.fieldEnabled === false, button = $('siteField');
  button.disabled = true;
  try {
    const accepted = await session.send({type:'toggleField',node,enabled});
    if (current !== session) return;
    if (!accepted) { feedbackText('地块状态已变化。'); return; }
    if (!(session instanceof OnlineSession)) recordLocal();
    feedbackText(site.name + (enabled ? '电磁牵制已待命。' : '已关闭牵制场。'));
    update();
  } catch { if (current === session) feedbackText('未收到开关回执，请检查连接。'); }
  finally { button.disabled = false; }
};
$('siteBuild').onclick = () => openSitePanel('build');
$('siteInfo').onclick = () => openSitePanel('info');
$('siteUpgrade').onclick = () => openSitePanel('upgrade');
$('siteDefense').onclick = () => openSitePanel('defense');
function pause() {
  if (current.state.winner !== null || current instanceof OnlineSession) return;
  if (!running || paused) start();
  else paused = true;
  endAim();
  dismissSiteMenu();
  releaseGesture();
  update();
}
$('pause').onclick = pause;
$('resume').onclick = async () => {
  if (current.state.winner !== null) {
    if (current instanceof OnlineSession) await exitOnline();
    else if (current.spectator) startWatching(watchOptions);
    else reset(current.state.mapId);
  } else pause();
};
function modal(title) {
  refreshSitePanel = null;
  refreshResearch = null;
  $('modal').classList.remove('research-modal');
  $('modalBody').classList.remove('research-panel');
  endAim();
  dismissSiteMenu();
  $('gameMenu').open = false;
  $('modalTitle').textContent = title;
  $('modalBody').replaceChildren();
  releaseGesture();
  if (!$('modal').open) $('modal').showModal();
}
let preTestClock;
$('testMode').onclick = () => {
  const session = current;
  if (!(session instanceof LocalSession)) return;
  if (!session.originalState) {
    preTestClock = { running, paused, acc, selected };
    session.enterTest();
    playback = new Playback();
    recordLocal();
    rebuild();
    update();
  }
  modal('测试模式');
  showTestPanel($('modalBody'), session, selected, () => {
    rebuild();
    const home = homeNode();
    if (home) { selected = home.id; board.glideTo(home); }
    feedback = '';
    update();
  }, () => {
    playback = new Playback();
    recordLocal();
    update();
  }, () => {
    session.exitTest();
    ({ running, paused, acc, selected } = preTestClock);
    playback = new Playback();
    recordLocal();
    close();
    seenEvent = null;
    feedback = '';
    rebuild();
    board.glideTo(session.state.nodes[selected]);
    update();
  });
};
const formatRate = (rate) => (rate >= 0 ? '+' : '') + Number(rate.toFixed(2)) + '/秒';
const statFields = [
  ['当前总兵力', 'army'],
  ['兵力上限', 'capacity'],
  ['驻军', 'stationed'],
  ['行军部队', 'moving'],
  ['兵力产速', 'troopRate'],
  ['累计阵亡', 'casualties'],
  ['金钱', 'gold'],
  ['净现金流', 'goldRate'],
  ['总产金', 'grossGoldRate'],
  ['其中合成铸造', 'syntheticGoldRate'],
  ['领地维护 / 秒', 'upkeep'],
  ['其中扩张附加费 / 秒', 'administration'],
  ['科研经费 / 秒', 'diversion'],
  ['基地维护 / 秒', 'operatingUpkeep'],
  ['电磁牵制用金 / 秒', 'fieldGoldRate'],
  ['累计产金', 'income'],
  ['科研点', 'research'],
  ['科研产出 / 秒', 'grossResearchRate'],
  ['增益占用 / 秒', 'researchUpkeep'],
  ['电磁牵制用研 / 秒', 'fieldResearchRate'],
  ['净科研流', 'researchRate'],
  ['领地', 'land'],
  ['主城', 'capitals'],
];
function updateStats(rows) {
  const share = landShare(current.state);
  const row = rows[current.spectator ? watchedFaction : current.controlledPlayer];
  const feeStatus = row.nativeSites < UPKEEP_START ? '领地维护全免' : '领地维护计费中';
  const schedule = current.state.winner === null
    ? feeStatus + ' · 再占一块普通地增加 ' + Number(upkeepChange(row,share).toFixed(3)) + ' 金/秒'
    : '战局已结束';
  setText('landSchedule','普通地块 ' + row.nativeSites + ' 块 · ' + schedule +
    ' · 原生地块分界 ' + Number(share.toFixed(2)) + ' 块 / 势力');
  const labels = $('statRows').querySelectorAll('tr');
  statFields.forEach(([, key], i) => {
    rows.forEach((row, id) => {
      const cell = labels[i].cells[id + 1],
        value = key.endsWith('Rate') ? formatRate(row[key]) : String(Number(row[key].toFixed(2)));
      if (cell.textContent !== value) cell.textContent = value;
    });
  });
}
$('stats').onclick = () => {
  modal('全局战况');
  const rows = factionStats(current.state);
  const note = document.createElement('p');
  note.id = 'landSchedule';
  $('modalBody').append(note);
  const table = document.createElement('table');
  table.className = 'stats-table';
  const head = table.createTHead().insertRow();

  ['指标', ...rows.map((row, i) => (i === current.controlledPlayer && !current.spectator ? '我方 · ' : '') + FACTIONS[row.faction])].forEach(
    (label) => {
      const th = document.createElement('th');
      th.scope = 'col';
      th.textContent = label;
      if (head.cells.length) th.style.color = colors[head.cells.length - 1];
      head.append(th);
    },
  );
  const body = table.createTBody();
  body.id = 'statRows';
  for (const [label] of statFields) {
    const tr = body.insertRow(),
      th = document.createElement('th');
    th.scope = 'row';
    th.textContent = label;
    tr.append(th);
    for (const _ of rows) tr.insertCell();
  }
  $('modalBody').append(table);
  updateStats(rows);
};
document.addEventListener('pointerdown', (e) => {
  if (!$('gameMenu').contains(e.target)) $('gameMenu').open = false;
  if (inspected !== null && e.target !== $('board') && !$('siteMenu').contains(e.target)) dismissSiteMenu();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    endAim();
    dismissSiteMenu();
    $('gameMenu').open = false;
  }
});
$('modal').addEventListener('close', () => {
  if (!$('modal').open) { refreshSitePanel = null; refreshResearch = null; }
});
function close() {
  $('modal').close();
  lastTime = performance.now();
}
$('close').onclick = close;
// Require both ends of the gesture on the backdrop. Scrolling or dragging out of a
// panel must not dismiss it, and the closing tap must never reach the battlefield.
function dismissOnBackdrop(surface, dismiss) {
  let outside = false;
  surface.addEventListener('pointerdown', e => { outside = e.isPrimary && e.button === 0 && e.target === surface; });
  surface.addEventListener('pointerup', e => {
    outside &&= document.elementFromPoint(e.clientX,e.clientY) === surface;
  });
  surface.addEventListener('pointercancel', () => { outside = false; });
  surface.addEventListener('click', e => {
    if (outside && e.target === surface) { e.stopPropagation(); dismiss(); }
    outside = false;
  });
}
dismissOnBackdrop($('modal'), close);
dismissOnBackdrop($('cover'), () => {
  if (current.state.winner !== null) { resultDismissed = true; $('cover').hidden = true; }
  else if (paused) pause();
});
function confirmMap(id) {
  if (current.spectator) { configureWatch(); return; }
  const name = MAPS.find((m) => m.id === id).name;
  if (!running || current.state.winner !== null) {
    if ($('modal').open) close();
    reset(id);
    return;
  }
  modal(id === current.state.mapId ? '重新开始战役' : '进入' + name);
  $('modalBody').innerHTML =
    '<p>当前战局将结束，各方将在' +
    name +
    '重新集结。</p><div class="actions"><button id="stay">返回战局</button><button class="primary" id="go">开始新战局</button></div>';
  $('stay').onclick = close;
  $('go').onclick = () => {
    close();
    reset(id);
  };
}
function maps() {
  if (current instanceof OnlineSession) {
    showRoom();
    return;
  }
  modal('战役地图');
  MAPS.forEach((m, i) => {
    const b = document.createElement('button');
    b.className = 'mapchoice';
    const counts = factionCounts(m);
    const seats = counts.length > 1 ? counts[0] + '–' + counts.at(-1) + ' 方对决'
      : m.factions === 2 ? '双方对抗' : m.factions + ' 方对决';
    b.innerHTML =
      '<canvas width="170" height="100"></canvas><span><strong>' +
      m.name +
      '</strong><small>' +
      m.nodes.length +
      ' 个地块 · ' +
      seats +
      '</small>' + (m.strategy ? '<small>' + m.strategy + '</small>' : '') + '</span><span class="idx">' +
      (m.id === current.state.mapId ? '当前' : String(i + 1).padStart(2, '0')) +
      '</span>';
    $('modalBody').append(b);
    drawTerrain(b.querySelector('canvas').getContext('2d'), 170, 100, m.id);
    b.onclick = () => (m.id === current.state.mapId ? close() : confirmMap(m.id));
  });
}
$('changeMap').onclick = () => current.spectator ? configureWatch() : maps();
$('onlineNav').onclick = showRoom;
$('battleNav').onclick = () => {
  if ($('modal').open) close();
  $('chart').scrollIntoView({ block: 'nearest' });
};
$('reset').onclick = () =>
  current instanceof OnlineSession ? showRoom() : confirmMap(current.state.mapId);
$('help').onclick = () => {
  if (current.spectator) {
    modal('观战指南');
    $('modalBody').innerHTML = '<p>所有阵营由 AI 指挥。拖动战场或点击小地图平移视野。滚轮或双指缩放可切换全图和局部，轻点地块查看驻军与建筑。</p><p>下方切换观察阵营和倍速，顶栏显示所选阵营的资源。左侧科研中心可以查看该阵营的研发与增益方案。点统计图标可比较各方实力。打开游戏菜单可重新配置对局，或返回进入观战前的单人战局。</p>';
    return;
  }
  modal('操作指南');
  $('modalBody').innerHTML =
    `<p>标为“我方”的阵营颜色代表你控制的地块。敌方势力失去全部地块与士兵才会出局，在途士兵也计入。最后存续的一方获胜。</p><ul><li>按住有我方士兵的地块，拖到目标城出现亮圈时松开。交战、攻城和占领期间都能按当前比例撤兵或转攻。轻点地块，镜头将移到地块中心；从环形菜单选“信息”查看数值，或选“建造”选择建筑。拖空地平移视野，点小地图定位。鼠标滚轮以指针为中心缩放，横屏触屏用双指捏合，缩到最小可看全图。跨屏派兵时，保持按住并拖到画面边缘移图，再拖到目标城松手。单人演习首次派兵即启动时钟，联机席位就绪后自动开始。</li><li>调兵按实际人数和地图距离收费，拖到目标时可预览费用。普通地块不足 ${UPKEEP_START} 块时，所有领地免维护费。持有第 ${UPKEEP_START} 块后，全境开始计费，每块基础维护为每秒 ${LAND_UPKEEP} 金。卫星不计入这 ${UPKEEP_START} 块。每多持有一处原生地块，新地块的每秒维护比上一处多 ${UPKEEP_STEP} 金。超过地图原生地块数除以开局势力数后，每多一处递增 ${OVER_SHARE_STEP} 金，单块最高 ${MAX_SITE_UPKEEP} 金。卫星只付基础维护，也不计入分界。占马场可节省四分之一行军费，银脉能建高产银矿。顶栏的折叠地图图标可切换各方势力，点纹为野区。左侧“卫星地块”打开选址图，绿色可建，斜纹禁建。卫星不扩展势力，失去腹地后每秒损耗 1.5 点，非交战时修复可抵消损耗，默认 9 名驻军可抵消损耗并开始修复。</li><li>出兵比例决定留守和远征的人数。向己方地块增援，向空地派兵即可开始占领。</li><li>敌军到达后，分色圆环标记各方投入的生命值，亮弧随受伤缩短，增援抵达后计入战斗。扫清敌军后，存活士兵按战斗力累积点数。士兵轨道内的色环代表地块点数。交战时点数冻结，只有敌军时扣点，归零即易主。新驻军从零开始修复，驻军越多修复越快；无人时缓慢自然恢复。</li><li>一级主城每 5 秒产 10 金，每 1.8 秒增加 1 兵。产金、产兵和科研按城池本体的剩余点数比例结算。驻军交战和城墙受击时继续生产。刚占下的城池从零产能开始，随修复恢复至满产。己方空地也缓慢产兵。顶栏显示当前兵力与全军上限，行军部队也计入总数。满员时全军停产兵，金币照常生产。研究所、经济区及其卫星版本可升三级，研发“专业化设施”后可升四级，银矿和兵营也可升二级。点击己方地块的“弃城”可立即归野，留守部队会自动争夺此地，也可随时拖走。升级主城可提高产出、兵力上限与城防。三级主城能拦截附近行军敌兵，研发“高级城建”后可升四级。点“防御”可造城墙与炮塔。研发“复合城墙”或“炮塔协同”后，可逐城加固城墙或扩充炮位。敌军先破墙再攻城，炮塔只射击已经抵达的敌兵。</li><li>山脉、无桥河段和海域会截断直线行军。过河或登岛须沿桥面行军，遇山可在沿途地块中转。要塞会拦截射程内正在行军的敌兵。</li><li>普通和卫星研究所都需要科研经费。缺钱时暂停研究，到款后从已有进度继续。左侧“科研中心”分为建筑、防御、升级和增益。科研点可永久解锁设计，持续提供科研流可运行一项增益，切换方案需要重新预备。专业化设施可以接“合成铸造”，把后方研究所的产出转成军费。走“尖端军械”或“高级城建”可以接“突破动员”，提前征募精兵，集中出击。攻打研究所会削弱供给。建造菜单仅列已解锁的设施。研发“导弹工程”即可建设导弹发射基地，建成后点“发射”并选择圈内目标。普通基地缺少弹药费时保留目标，钱够后自动开火。导弹只打击发射方以外的驻军，己方步兵可以同步进攻。基地可支援其他有敌军驻留的己方地块，城墙和建筑免伤。轰炸其他地块时，清除敌军后的余力先扣城墙再扣城池。步兵才能夺地。研发“反导工程”即可建设反导系统，自动追击进入圆形射程的敌方常规导弹。卫星地块可建小型反导系统，造价较低、守护半径较小。拦截弹追击超时会消散。</li><li>洲际导弹工程解锁全图单发打击。在洲际导弹基地点“发射”，点选地块预览爆区，再确认支付弹药费。基地缺维护费时暂停整备，恢复供给后继续装填。冲击伤害从爆心向外衰减。</li><li>电磁牵制基地使范围内的敌方行军士兵减速。蓝色双折标记表示部队正在受牵制。多个敌对场重叠时，剩余速度相乘，最低为原速的 ${Math.round(MIN_STACKED_FIELD_SPEED * 100)}%。每个实际参与减速的基地分别消耗现金流和科研流，任一资源不足就暂停牵制。可在地块菜单关闭。卫星地块可建小型牵制站。</li><li>空格键暂停或继续战斗。全局战况会实时更新。本地打开指南或地图会暂停，联机战役由服务器持续推进。</li></ul>`;
};
$('logOpen').onclick = () => {
  modal('战场日志');
  const list = document.createElement('div');
  list.className = 'history';
  for (const e of [...current.state.events]
    .reverse()
    .concat({ tick: 0, text: '部队已就位，夺取敌方全部地块并消灭所有敌兵。' })) {
    const p = document.createElement('p'),
      time = document.createElement('time');
    time.textContent = clock(e.tick);
    p.append(time, document.createTextNode(e.text));
    list.append(p);
  }
  $('modalBody').append(list);
};
function soundUI() {
  $('sound').innerHTML = icon(sound ? 'sound' : 'mute');
  $('sound').setAttribute('aria-label', sound ? '关闭音效' : '开启音效');
}
$('sound').onclick = async () => {
  try {
    if (!audio) audio = new (window.AudioContext || window.webkitAudioContext)();
    if (audio.state === 'suspended') await audio.resume();
    sound = !sound;
    tone();
    soundUI();
  } catch {
    feedbackText('当前浏览器未提供音效输出。');
  }
};
$('full').onclick = async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch {
    feedbackText('当前浏览器不支持全屏显示。');
  }
};
document.addEventListener('keydown', (e) => {
  if (
    e.code === 'Space' &&
    !$('modal').open &&
    !['BUTTON', 'INPUT', 'SELECT'].includes(document.activeElement.tagName)
  ) {
    e.preventDefault();
    pause();
  }
});
document.addEventListener('visibilitychange', () => {
  lastTime = performance.now();
  acc = 0;
});
const portraitScreen = matchMedia('(orientation: portrait) and (max-width: 900px)');
let artTime = 0;
function frame(t) {
  const elapsed = Math.min(350, Math.max(0, t - lastTime));
  lastTime = t;
  const online = current instanceof OnlineSession;
  const statsOpen = $('modal').open && !!$('statRows');
  const menuPaused = $('modal').open && !statsOpen && !refreshSitePanel && !refreshResearch;
  const portrait = portraitScreen.matches;
  const localPlaying =
    running &&
    !paused &&
    !menuPaused &&
    !portrait &&
    !document.hidden &&
    current.state.winner === null;
  if (!online && localPlaying) {
    acc += elapsed * (current.spectator ? Number($('watchSpeed').value) : 1);
    let advanced = false;
    while (acc >= TICK_MS && current.state.winner === null) {
      if (!planner.prepare(current, playback.frames.at(-1))) {
        acc = TICK_MS;
        break;
      }
      current.tick(planner.job?.orders);
      recordLocal();
      acc -= TICK_MS;
      advanced = true;
    }
    if (current.state.winner === null) planner.prepare(current, playback.frames.at(-1));
    if (advanced) update();
  }
  if (
    !document.hidden &&
    (online || (!paused && !menuPaused && !portrait && current.state.winner === null))
  )
    artTime += elapsed;
  const view = online
    ? playback.online(elapsed)
    : playback.sample(
        current.state.winner !== null ? current.state.tick : current.state.tick - 1 + acc / TICK_MS,
      );
  if (board.drag?.moved && !menuPaused && !paused) {
    const drag = board.drag,
      edge = 28;
    const shift = (p, limit) =>
      Math.min(1, Math.max(0, 1 - p / edge)) - Math.min(1, Math.max(0, 1 - (limit - p) / edge));
    const dx = shift(drag.x, board.w) * elapsed * 0.55,
      dy = shift(drag.y, board.h) * elapsed * 0.55;
    if (dx || dy) board.panBy(dx, dy);
  }
  board.advanceCamera(t);
  if (inspected !== null && !board.flight && $('siteMenu').hidden) {
    $('siteMenu').hidden = false;
    if ($('locations').contains(document.activeElement)) $(current.spectator ? 'siteInfo' : 'siteBuild').focus();
  }
  // Finish the capture pulse on the display clock after the winning simulation tick freezes.
  if (view.next.winner !== null && view.tick >= view.next.tick) {
    finishElapsed = Math.min(CAPTURE_PULSE_MS, finishElapsed + elapsed);
    $('cover').hidden = resultDismissed || finishElapsed < CAPTURE_PULSE_MS;
  }
  board.render(artTime, view.tick, view.previous, view.next, view.blend, finishElapsed);
  if (sound && audio?.state === 'running' && !document.hidden && lastSoundTick !== null &&
      view.tick > lastSoundTick && view.tick - lastSoundTick <= 4 &&
      view.next.missiles.some(m => !m.cancelled && m.impact <= view.tick && m.impact > lastSoundTick))
    playImpactSound();
  lastSoundTick = view.tick;
  overview.draw(view.blend >= 1 ? view.next : view.previous);
  requestAnimationFrame(frame);
}

let lobby = null,
  joining = false,
  lobbyTimer = 0;
const storageKey = 'paperwar.room.v1';
function saveTicket(ticket) {
  try {
    if (ticket) sessionStorage.setItem(storageKey, JSON.stringify(ticket));
    else sessionStorage.removeItem(storageKey);
  } catch {}
}
function roomStatus(text) {
  const el = $('roomStatus');
  if (el) el.textContent = text;
}
function dismissLobby() {
  clearTimeout(lobbyTimer);
  lobby = null;
  saveTicket(null);
}
async function exitOnline() {
  const old = lobby || current;
  if (!(old instanceof OnlineSession)) return;
  const id = current.state.mapId;
  dismissLobby();
  if ($('modal').open) close();
  if (current === old) reset(id);
  else $('systemStatus').textContent = '单人战役';
  try {
    await old.leave();
  } catch {
    feedbackText('已离开本地席位，服务器将在连接超时后清理房间。');
  }
}
function showRoom() {
  modal('联机对战');
  if (lobby) {
    const waiting = lobby.status === 'waiting';
    $('modalBody').innerHTML =
      '<p id="roomStatus"></p><p>战役地图　<span id="waitingMap">' +
      (MAPS.find((m) => m.id === lobby.state?.mapId)?.name || $('mapName').textContent) +
      '</span></p><div class="room-code"><span>房间号</span><strong>' +
      lobby.ticket.id +
      '</strong></div><div class="actions"><button id="leaveRoom">' +
      (waiting ? '取消等待' : '退出战役') +
      '</button><button class="primary" id="backRoom">返回地图</button></div>';
    roomStatus(
      waiting
        ? lobby.ticket.mode === 'queue'
          ? '正在匹配同一地图上的玩家……'
          : '等待好友加入。分享房间号即可入座。'
        : '各方已就位，服务器正在推进战局。',
    );
    $('leaveRoom').onclick = () => {
      if (waiting || current.state.winner !== null) {
        exitOnline();
        return;
      }
      modal('退出联机战役');
      $('modalBody').innerHTML =
        '<p>退出后本局对战将结束。</p><div class="actions"><button id="stayRoom">继续对战</button><button class="primary" id="exitRoom">退出战役</button></div>';
      $('exitRoom').onclick = exitOnline;
      $('stayRoom').onclick = close;
    };
    $('backRoom').onclick = close;
    return;
  }
  $('modalBody').innerHTML =
    '<p>邀请好友，或匹配相同地图和人数的玩家。席位坐满即开战。</p><label class="field">对战地图<select id="roomMap" aria-describedby="roomStrategy"></select></label><small id="roomStrategy" class="map-strategy"></small><label class="field">参战人数<select id="roomSeats"></select></label><div class="net-actions"><button class="primary" id="queue">快速匹配</button><button id="privateRoom">创建好友房间</button></div><form id="joinForm"><label class="field">加入好友房间<input id="joinCode" maxlength="6" pattern="[a-fA-F0-9]{6}" required autocomplete="off" placeholder="输入 6 位房间号" aria-label="房间号"></label><button>加入房间</button></form><p id="roomStatus" role="status"></p>';
  for (const m of MAPS)
    $('roomMap').add(
      new Option(m.name, m.id, false, m.id === current.state.mapId),
    );
  const updateRoomSeats = (preferred) => {
    const map = MAPS.find(m => m.id === $('roomMap').value);
    $('roomStrategy').textContent = map.strategy ?? '';
    $('roomStrategy').hidden = !map.strategy;
    const counts = factionCounts(map);
    $('roomSeats').replaceChildren(...counts.map(n => new Option(n + ' 人', n)));
    $('roomSeats').value = counts.includes(preferred) ? preferred : map.factions;
    $('roomSeats').parentElement.hidden = counts.length === 1;
  };
  $('roomMap').onchange = () => updateRoomSeats();
  updateRoomSeats(current.state.players.length);
  const enter = async (mode) => {
    if (joining || lobby) return;
    joining = true;
    roomStatus('正在连接服务器……');
    try {
      const ticket = await matchmaker.enter(mode, $('roomMap').value, $('joinCode').value, Number($('roomSeats').value));
      ticket.mode = mode;
      attach(ticket);
    } catch (e) {
      roomStatus(e.status ? e.message : '连接失败，请稍后重试。');
    } finally {
      joining = false;
    }
  };
  $('queue').onclick = () => enter('queue');
  $('privateRoom').onclick = () => enter('private');
  $('joinForm').onsubmit = (e) => {
    e.preventDefault();
    enter('join');
  };
}
function attach(ticket) {
  lobby = new OnlineSession(ticket);
  lobby.playback = new Playback();
  const view = lobby.playback;
  lobby.onSnapshot = (state) => view.push(state);
  saveTicket(ticket);
  if ($('modal').open) showRoom();
  poll(lobby);
}
async function poll(session) {
  if (session !== lobby) return;
  try {
    await session.refresh();
    if (session !== lobby) return;
    if (session.status === 'waiting' && $('waitingMap'))
      $('waitingMap').textContent = MAPS.find((m) => m.id === session.state.mapId).name;
    if (session.status === 'closed') {
      const id = current.state.mapId;
      dismissLobby();
      if ($('modal').open) close();
      if (current === session) reset(id);
      feedbackText('联机战役已结束，对手已退出或连接超时。');
      return;
    }
    if (session.status === 'playing' || session.status === 'finished') {
      if (current !== session) {
        current = session;
        playback = session.playback;
        selected = session.state.nodes.find((n) => n.capitalOf === 0).id;
        releaseGesture();
        paused = false;
        running = true;
        feedback = '';
        seenEvent = null;
        if ($('modal').open) close();
        rebuild();
      }
      $('systemStatus').textContent = '联机战役 · 房间 ' + session.ticket.id;
      update();
    } else {
      const seats = session.seated + ' / ' + session.state.players.length + ' 人';
      if ($('waitingMap'))
        roomStatus((session.ticket.mode === 'queue' ? '正在匹配' : '等待好友加入') + ' · ' + seats);
      $('systemStatus').textContent =
        (session.ticket.mode === 'queue' ? '匹配中' : '等待好友') +
        ' · ' +
        seats +
        ' · ' +
        session.ticket.id;
    }
  } catch (e) {
    if (session !== lobby) return;
    if ([403, 404].includes(e.status)) {
      const id = current.state.mapId;
      dismissLobby();
      if (current === session) reset(id);
      if ($('modal').open) close();
      feedbackText('房间已过期，已返回本地演习。');
      $('systemStatus').textContent = '单人战役';
      return;
    }
    $('systemStatus').textContent = '连接中断，正在重试……';
    roomStatus('连接中断，正在重试……');
  }
  if (session === lobby)
    lobbyTimer = setTimeout(() => poll(session), session.status === 'waiting' ? 700 : 250);
}
function restoreRoom() {
  let ticket;
  try {
    ticket = JSON.parse(sessionStorage.getItem(storageKey));
  } catch {}
  if (ticket?.id && ticket?.token) attach(ticket);
}
rebuild();
soundUI();
update();
requestAnimationFrame(frame);
restoreRoom();
