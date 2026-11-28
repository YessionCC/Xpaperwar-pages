// Predict exposure of the actual marching column. A fort can fire only on moving
// soldiers, after its cooldown and early enough for its shot to arrive before landing.
import { departureDelay, marchElapsed, WORLD_ASPECT } from './ranged.mjs';
import { buildingTable, buildingSpec } from './buildings.mjs';
import { marchPrice } from './territory.mjs';
import { TICK_MS } from './rules.mjs';
import { combinedFieldSpeed, fieldFundingIssue } from './flux-fields.mjs';

function inRange(s, from, to, fort, radius) {
  const width = WORLD_ASPECT * s.distanceScale.x,
    height = s.distanceScale.y;
  const dx = (to.x - from.x) * width,
    dy = (to.y - from.y) * height;
  const x = (fort.x - from.x) * width,
    y = (fort.y - from.y) * height;
  const length2 = dx * dx + dy * dy;
  if (!length2) return null;
  const center = (x * dx + y * dy) / length2;
  const perpendicular2 = (x - center * dx) ** 2 + (y - center * dy) ** 2;
  if (perpendicular2 >= radius * radius) return null;
  const half = Math.sqrt((radius * radius - perpendicular2) / length2);
  const entry = Math.max(0, center - half),
    exit = Math.min(1, center + half);
  return entry < exit ? [entry, exit] : null;
}

// Cash and research credits are prepaid fractions shared by a faction's emitters.
export function fundedFields(s) {
  const table = buildingTable(s), seconds = TICK_MS / 1000;
  return s.nodes.filter(n => {
    if (n.owner == null || n.fieldEnabled === false || !table[n.building]?.field) return false;
    const field = buildingSpec(n,s).field, p = s.players[n.owner];
    return field.range > 0 && field.speedFactor > 0 && field.speedFactor < 1 &&
      !fieldFundingIssue(p,field.goldPerSecond*seconds,field.researchPerSecond*seconds);
  });
}

export function emitterPriority(a,b) {
  return a.field.speedFactor-b.field.speedFactor || a.id-b.id;
}

// Emitters arrive in activation order. The same faction has one shared budget
// for this tick. A proposed station is priced over its operating window later.
export function forecastFieldStack(s, stations) {
  let speed = 1;
  const active = [], seconds = TICK_MS/1000;
  for (const station of stations) {
    const {field,owner} = station, next = combinedFieldSpeed(speed,field.speedFactor);
    if (next >= speed) continue;
    if (!station.proposed && active.length) {
      const p = s.players[owner];
      let gold = field.goldPerSecond, research = field.researchPerSecond;
      for (const other of active) if (other.owner === owner) {
        gold += other.field.goldPerSecond;
        research += other.field.researchPerSecond;
      }
      if (fieldFundingIssue(p,seconds*gold,seconds*research)) continue;
    }
    speed = next;
    active.push(station);
  }
  return {speed,active};
}

const clearRoute = [{from:0,to:1,speed:1,active:[],stations:[]}];

// Each constant-speed stretch supplies both the route planner and the
// construction planner with the same hostile stations and interception times.
export function fieldTravelClock(s, fields = fundedFields(s)) {
  if (!fields.length) return null;
  const emitters = fields.map(n => ({n,id:n.id,owner:n.owner,field:buildingSpec(n,s).field})).sort(emitterPriority);
  const emitterIds = new Set(fields.map(n => n.id));
  const cache = new Map();
  function segments(player,a,b,excludedSiteId=null) {
    const route = (player * s.nodes.length + a.id) * s.nodes.length + b.id;
    const key = emitterIds.has(excludedSiteId) ? route+'/'+excludedSiteId : route;
    if (cache.has(key)) return cache.get(key);
    const spans = [], edges = [0,1];
    for (const station of emitters) {
      if (station.owner === player || station.id === excludedSiteId) continue;
      const span = inRange(s,a,b,station.n,station.field.range);
      if (!span) continue;
      edges.push(...span);
      spans.push({from:span[0],to:span[1],station});
    }
    if (!spans.length) {
      cache.set(key,clearRoute);
      return clearRoute;
    }
    edges.sort((x,y) => x-y);
    const parts = [];
    for (let i=1; i<edges.length; i++) {
      const from = edges[i-1], to = edges[i];
      if (from === to) continue;
      const stations = spans.filter(span => span.from <= from && span.to >= to).map(span => span.station);
      parts.push({from,to,stations,...forecastFieldStack(s,stations)});
    }
    cache.set(key,parts);
    return parts;
  }
  function clock(player,a,b,fraction=1,excludedSiteId=null) {
    let time = fraction;
    for (const part of segments(player,a,b,excludedSiteId)) {
      if (part.from >= fraction) break;
      time += (Math.min(fraction,part.to)-part.from)*(1/part.speed-1);
    }
    return time;
  }
  clock.segments = segments;
  return clock;
}

// Reconstruct launch times from each surviving soldier's observed position.
// A real column may have spent part of the trip in a field that has since
// been switched off or replaced. Only its remaining route changes.
export function laneFieldTiming(ctx,lane,excludedSiteId=null) {
  const {fieldClock,s} = ctx, player = lane.player ?? lane.from.owner;
  const parts = fieldClock?.segments(player,lane.from,lane.to,excludedSiteId) ?? clearRoute;
  lane.fieldTimings ??= new Map();
  if (lane.fieldTimings.has(parts)) return lane.fieldTimings.get(parts);
  const timeAt = fraction => lane.ticks*(fieldClock?.(player,lane.from,lane.to,fraction,excludedSiteId) ?? fraction);
  let first = lane.first, last = lane.last;
  const f = lane.fleet;
  if (f && (fieldClock || f.dispersed)) {
    first = Infinity; last = -Infinity;
    for (let i=0; i<f.units.length; i++) {
      const unit = f.units[i], rank = f.ranks[i];
      const progress = Math.max(0,Math.min(1,marchElapsed(f,rank,unit.id,s.tick,unit)/lane.ticks));
      const departure = Math.max(0,f.start+departureDelay(rank)-s.tick) - timeAt(progress);
      first = Math.min(first,departure);
      last = Math.max(last,departure);
    }
  }
  const clock = {first,last,timeAt,duration:timeAt(1),parts};
  lane.fieldTimings.set(parts,clock);
  return clock;
}

export function marchPlanner(s, player, travel, forts, home, row, soldier, interval, traffic, fieldClock) {
  const windows = new Map(),
    plans = new Map(),
    health = new Map();
  const relays = home.filter(
    (n) =>
      n.phase === 'idle' &&
      !n.troops.some((v, i) => v && i !== player) &&
      !traffic[n.id].some((f) => f.player !== player),
  );
  const replacement = Math.min(70, Math.max(8, 1000 / TICK_MS / Math.max(0.01, row.troopRate)));
  const timeAt = (a,b,fraction) => travel[a.id][b.id] * (fieldClock ? fieldClock(player,a,b,fraction) : fraction);

  const times = new Map();
  function duration(a, b) {
    if (!fieldClock) return travel[a.id][b.id];
    const key = a.id * s.nodes.length + b.id;
    if (!times.has(key)) times.set(key, timeAt(a, b, 1));
    return times.get(key);
  }

  function coverage(a, b) {
    const key = a.id * s.nodes.length + b.id;
    if (!windows.has(key)) {
      const full = duration(a, b),
        hits = [];
      if (Number.isFinite(full))
        for (const { n, gun } of forts) {
          if (gun.range <= 0 || gun.damage <= 0) continue;
          const range = inRange(s, a, b, n, gun.range);
          if (!range) continue;
          const entry = Math.max(1, Math.ceil(timeAt(a,b,range[0])));
          const exit = Math.min(full - gun.flight - 1, Math.floor(timeAt(a,b,range[1])));
          if (exit < entry) continue;
          const ready = (n.building === 'capital' ? n.nextInterceptTick : n.nextShotTick) - s.tick;
          hits.push({ entry, exit, ready, gun });
        }
      windows.set(key, hits);
    }
    return windows.get(key);
  }
  function columnHP(n, count) {
    if (!health.has(n.id)) {
      const prefix = [0];
      for (const u of n.units[player]) prefix.push(prefix.at(-1) + u.hp);
      health.set(n.id, prefix);
    }
    const sum = health.get(n.id),
      actual = Math.min(count, sum.length - 1);
    return (sum[actual] + (count - actual) * soldier.hp) / Math.max(1, count);
  }
  function losses(a, b, count, hp, delay = 0) {
    if (!forts.length || !count) return 0;
    let casualties = 0;
    for (const { entry, exit, ready, gun } of coverage(a, b)) {
      const begin = Math.max(entry, ready - delay),
        end = exit + departureDelay(count - 1);
      if (end < begin) continue;
      const shots = 1 + Math.floor((end - begin) / Math.max(1, gun.interval));
      casualties += shots / Math.max(1, Math.ceil(hp / gun.damage));
    }
    return Math.min(count, casualties);
  }
  // Every relay costs at least one order interval. Ignore fields, losses
  // and the wait for the column's tail to get a lower bound for all sizes.
  // Keep the original discovery order when comparing competitive routes.
  const boundsByTarget = new Map();
  function travelBounds(to) {
    if (boundsByTarget.has(to.id)) return boundsByTarget.get(to.id);
    const distance = travel.map(row => row[to.id]);
    const pending = new Set(relays);
    pending.delete(to);
    while (pending.size) {
      let next, shortest = Infinity;
      for (const site of pending) {
        if (distance[site.id] < shortest) {
          next = site;
          shortest = distance[site.id];
        }
      }
      if (!next) break;
      pending.delete(next);
      for (let i = 0; i < distance.length; i++)
        distance[i] = Math.min(distance[i], travel[i][next.id] + interval + shortest);
    }
    boundsByTarget.set(to.id, distance);
    return distance;
  }

  const relayExits = [];
  function route(from, to, count) {
    let byCount = plans.get(count);
    if (!byCount) plans.set(count, byCount = new Map());
    const key = from.id * s.nodes.length + to.id;
    if (byCount.has(key)) return byCount.get(key);
    const directTime = duration(from, to);
    const exposed = forts.length && coverage(from, to).length;
    const hp = forts.length ? columnHP(from, count) : soldier.hp;
    const directLoss = exposed ? losses(from, to, count, hp) : 0;
    const direct = {
      first: to,
      ticks: directTime,
      lost: directLoss,
      fee: marchPrice(s, player, from, to, count),
    };
    if (directTime === travel[from.id][to.id] && Number.isFinite(directTime) && !directLoss) {
      byCount.set(key, direct);
      return direct;
    }
    const minimum = travelBounds(to);
    if (!Number.isFinite(minimum[from.id])) {
      byCount.set(key, direct);
      return direct;
    }
    const riskCost = replacement + 110 / Math.max(1, count);
    const best = [];
    best[from.id] = { first: from, ticks: 0, lost: 0, fee: 0, weight: 0 };
    const discovered = [from], visited = new Uint8Array(s.nodes.length);
    let chosen = direct,
      bound = directTime + directLoss * riskCost;
    for (;;) {
      let via, label;
      for (const site of discovered) {
        const option = best[site.id];
        if (!visited[site.id] && option.weight < bound && (!label || option.weight < label.weight)) {
          via = site;
          label = option;
        }
      }
      if (!via) break;
      visited[via.id] = 1;
      const alive = Math.max(1, Math.round(count - label.lost));
      const wait = via === from ? 0 : interval + Math.ceil(departureDelay(alive - 1));
      const start = label.ticks + wait;
      const earliestWeight = start + label.lost * riskCost;
      const cash = row.gold + (Math.max(0, row.goldRate) * start * TICK_MS) / 1000;
      const exits = relayExits[via.id] ??= relays.filter(n => n !== via && Number.isFinite(travel[via.id][n.id]));
      for (let i = 0; i <= exits.length; i++) {
        const dest = i === exits.length ? to : exits[i];
        const leg = travel[via.id][dest.id];
        if (visited[dest.id] || !Number.isFinite(leg + minimum[dest.id])) continue;
        if (earliestWeight + leg + minimum[dest.id] > bound + 1e-8) continue;
        const lost = Math.min(count, label.lost + losses(via, dest, alive, hp, start));
        if (lost >= count) continue;
        const ticks = start + duration(via, dest),
          weight = ticks + lost * riskCost;
        if (weight >= bound || weight >= (best[dest.id]?.weight ?? Infinity)) continue;
        const fee = label.fee + marchPrice(s, player, via, dest, alive);
        if (fee > cash) continue;
        const candidate = { first: via === from ? dest : label.first, ticks, lost, fee, weight };
        if (dest === to) {
          chosen = candidate;
          bound = weight;
        } else {
          if (!best[dest.id]) discovered.push(dest);
          best[dest.id] = candidate;
        }
      }
    }
    byCount.set(key, chosen);
    return chosen;
  }
  return { route, directLoss: (a, b, count) => (forts.length ? losses(a, b, count, columnHP(a, count)) : 0) };
}
