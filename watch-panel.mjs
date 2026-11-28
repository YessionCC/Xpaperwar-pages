import { FACTIONS } from './core/rules.mjs';
import { MAPS, factionCounts } from './core/maps.mjs';
import { AI_LEVELS } from './core/ai.mjs';

export function showWatchSetup(body, initial, start) {
  const form = document.createElement('form');
  form.className = 'watch-setup';
  const levels = [...initial.levels];
  function selectField(parent, label, entries, value) {
    const field = document.createElement('label'), select = document.createElement('select');
    field.className = 'field';
    select.setAttribute('aria-label', label);
    field.append(document.createTextNode(label), select);
    select.replaceChildren(...entries.map(([id,name]) => new Option(name,id)));
    select.value = String(value);
    parent.append(field);
    return select;
  }
  const map = selectField(form, '地图', MAPS.map(m => [m.id,m.name]), initial.mapId);
  const mapStrategy = document.createElement('small');
  mapStrategy.className = 'map-strategy';
  mapStrategy.id = 'watchMapStrategy';
  map.setAttribute('aria-describedby', mapStrategy.id);
  form.append(mapStrategy);
  const count = selectField(form, '参战阵营', [], '');
  function updateCounts(preferred) {
    const selected = MAPS.find(m => m.id === map.value), counts = factionCounts(selected);
    mapStrategy.textContent = selected.strategy ?? '';
    mapStrategy.hidden = !selected.strategy;
    count.replaceChildren(...counts.map(n => new Option(n + ' 方', n)));
    count.value = counts.includes(preferred) ? preferred : selected.factions;
    count.parentElement.hidden = counts.length === 1;
    updateSeats();
  }
  const seats = document.createElement('div');
  seats.className = 'watch-seats';
  form.append(seats);
  function updateSeats() {
    seats.replaceChildren();
    for (let i = 0; i < Number(count.value); i++) {
      levels[i] ??= 'high';
      const field = selectField(seats, FACTIONS[i], Object.entries(AI_LEVELS).map(([k,v]) => [k,v.label + '难度']), levels[i]);
      field.onchange = () => { levels[i] = field.value; };
    }
  }
  map.onchange = () => updateCounts();
  count.onchange = updateSeats;
  updateCounts(initial.rivals + 1);
  const launch = document.createElement('button');
  launch.className = 'primary';
  launch.textContent = '开始观战';
  form.append(launch);
  form.onsubmit = event => {
    event.preventDefault();
    start({ mapId: map.value, rivals: Number(count.value) - 1, levels: [...levels] });
  };
  body.append(form);
}
