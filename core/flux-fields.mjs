import { buildingSpec, buildingTable } from './buildings.mjs';
import { departureDelay, marchPosition, routeDistance, siteRadius, worldDistance, WORLD_ASPECT, REFERENCE_PIXELS_PER_UNIT } from './ranged.mjs';

export const MIN_STACKED_FIELD_SPEED = .20;

// A custom single emitter may already be slower than the overlap floor.
export function combinedFieldSpeed(current, factor) {
  return Math.min(current, factor, Math.max(MIN_STACKED_FIELD_SPEED,current * factor));
}

export function fieldFundingIssue(player, cash, science) {
  const lowGold = player.gold < Math.ceil(cash - (player.fieldGoldCredit ?? 0) - 1e-9);
  const lowScience = (player.research ?? 0) < Math.ceil(science - (player.fieldResearchCredit ?? 0) - 1e-9);
  return lowGold ? (lowScience ? 'both' : 'gold') : lowScience ? 'research' : null;
}

// Buy fractional operating time in whole points. Both balances are checked
// together, and unused fractions carry over when the switch is off.
function pay(player, source) {
  const cash = source.cash - (player.fieldGoldCredit ?? 0);
  const science = source.science - (player.fieldResearchCredit ?? 0);
  const coins = Math.max(0, Math.ceil(cash - 1e-9));
  const points = Math.max(0, Math.ceil(science - 1e-9));
  player.gold -= coins;
  player.research = (player.research ?? 0) - points;
  player.fieldGoldCredit = Math.max(0, coins - cash);
  player.fieldResearchCredit = Math.max(0, points - science);
}

// An editor-sized circle can fit inside a single step. Traverse just the
// covered portions of that step, charging a layer only if the soldier reaches it.
function crossSmallField(s, nearby, start, end, layer) {
  const sx = WORLD_ASPECT * s.distanceScale.x, sy = s.distanceScale.y;
  const dx = (end.x-start.x)*sx, dy = (end.y-start.y)*sy, length2 = dx*dx+dy*dy;
  const cuts = [0,1], spans = [];
  for (const source of nearby) {
    const x = (source.node.x-start.x)*sx, y = (source.node.y-start.y)*sy, r = source.field.range;
    const along = length2 ? (x*dx+y*dy)/length2 : 0;
    const half2 = r*r-(x-along*dx)**2-(y-along*dy)**2;
    if (half2 <= 0) continue;
    const half = length2 ? Math.sqrt(half2/length2) : Infinity;
    const enter = Math.max(0,along-half), exit = Math.min(1,along+half);
    if (enter >= exit) continue;
    spans.push({source,enter,exit});
    if (enter > 0) cuts.push(enter);
    if (exit < 1) cuts.push(exit);
  }
  cuts.sort((a,b) => a-b);
  let time = 1, delay = 0;
  for (let i=1; i<cuts.length && time>1e-10; i++) {
    const a = cuts[i-1], b = cuts[i];
    if (a === b) continue;
    let speed = 1;
    for (const span of spans) {
      if (span.enter <= a && span.exit >= b) speed = layer(span.source,speed);
      if (speed <= MIN_STACKED_FIELD_SPEED) break;
    }
    if (speed === 0) return Math.max(0,1-delay-time);
    const dt = Math.min(time,(b-a)/speed);
    delay += dt*(1-speed);
    time -= dt;
  }
  return Math.max(0,1-delay);
}

function walkFields(s, emitters, layer, mode) {
  const commit = mode === 'advance';
  for (const fleet of s.fleets) {
    if (!emitters.length && !fleet.dispersed) continue;
    const from = s.nodes[fleet.from], to = s.nodes[fleet.to];
    const margin = (Math.max(siteRadius(from),siteRadius(to)) + 24) / REFERENCE_PIXELS_PER_UNIT;
    const nearby = emitters.filter(e => e.node.owner !== fleet.player &&
      routeDistance(s,e.node,from,to) <= e.field.range + margin);
    if (!nearby.length && !fleet.dispersed) continue;
    // Bound one step on the march curve, including the two sixth-power
    // endpoint offsets and the sinusoidal spread. Normal circles are wider.
    const maxStep = (worldDistance(s,from,to) + 6*margin + 30/REFERENCE_PIXELS_PER_UNIT)/fleet.duration;
    const narrow = nearby.filter(e => e.field.range <= maxStep);
    const sx = WORLD_ASPECT * s.distanceScale.x, sy = s.distanceScale.y;
    const dx = (to.x - from.x) * sx, dy = (to.y - from.y) * sy;
    // A soldier's orbit and lane offset together fit inside margin. Points
    // on either side of this boundary band have a known membership.
    const bands = nearby.map(source => ({
      source, x: (source.node.x - from.x) * sx, y: (source.node.y - from.y) * sy,
      outside: (source.field.range + margin) ** 2,
      inside: Math.max(0, source.field.range - margin) ** 2,
    }));
    for (let i = 0; i < fleet.units.length; i++) {
      const unit = fleet.units[i], rank = fleet.ranks[i];
      const launch = fleet.start + departureDelay(rank), begin = Math.max(s.tick - 1, launch);
      if (begin >= s.tick) continue;
      if (commit && unit.marchSlow != null) {
        delete unit.marchSlow;
        delete unit.marchTick;
      }
      if (!nearby.length) continue;
      // Use the position actually reached. A full-speed trial midpoint can
      // jump into a second circle while the first still holds the soldier outside.
      const elapsed = begin-launch-(unit.marchDelay ?? 0);
      const t = Math.max(0, Math.min(1, elapsed / fleet.duration));
      let position = narrow.length ? marchPosition(s,fleet,rank,unit.id,begin,unit,elapsed) : null;
      let speed = 1;
      if (narrow.length && narrow.some(e => worldDistance(s,e.node,position) <= e.field.range+maxStep)) {
        if (mode === 'contacts') return false;
        const end = marchPosition(s,fleet,rank,unit.id,s.tick,unit,elapsed+s.tick-begin);
        speed = crossSmallField(s,nearby,position,end,layer);
      } else {
        const x = t * dx, y = t * dy;
        for (const band of bands) {
          const d2 = (band.x - x) ** 2 + (band.y - y) ** 2;
          if (d2 > band.outside) continue;
          const e = band.source;
          if (d2 >= band.inside) {
            position ??= marchPosition(s,fleet,rank,unit.id,begin,unit,elapsed);
            if (worldDistance(s,e.node,position) > e.field.range) continue;
          }
          speed = layer(e,speed,unit);
          if (speed <= MIN_STACKED_FIELD_SPEED) break;
        }
      }
      if (commit && speed < 1) {
        unit.marchDelay = (unit.marchDelay ?? 0) + (1 - speed) * (s.tick - begin);
        unit.marchSlow = speed;
        unit.marchTick = s.tick;
        fleet.dispersed = true;
      }
    }
  }
  return true;
}

// Only constrained budgets need a planning pass. Resolve actual contacts,
// including crossings of tiny circles, before the first column can spend funds
// needed by a stronger field on a different road.
function choosePoweredFields(s, emitters) {
  const totals = new Map();
  let competition = false;
  for (const source of emitters) {
    const owner = s.players[source.node.owner];
    source.denied = fieldFundingIssue(owner,source.cash,source.science);
    if (source.denied) continue;
    const total = totals.get(owner) ?? {cash:0,science:0};
    total.cash += source.cash;
    total.science += source.science;
    totals.set(owner,total);
    if (fieldFundingIssue(owner,total.cash,total.science)) competition = true;
  }
  if (!competition) return;
  function reserve(source, budgets) {
    const owner = s.players[source.node.owner];
    const budget = budgets.get(owner) ?? {cash:0,science:0};
    const cash = budget.cash+source.cash, science = budget.science+source.science;
    source.denied = fieldFundingIssue(owner,cash,science);
    if (source.denied) return false;
    budgets.set(owner,{cash,science});
    return true;
  }

  // Normally a soldier's actual position determines all its layers for this
  // tick. Gather memberships once; a station beyond a soldier's floor can
  // still earn a place by helping a different soldier.
  const contacts = new Map();
  const ordinary = walkFields(s,emitters,(source,speed,unit) => {
    if (!source.denied) {
      if (!contacts.has(source)) contacts.set(source,[]);
      contacts.get(source).push(unit);
    }
    return speed;
  },'contacts');
  if (ordinary) {
    const budgets = new Map(), speeds = new Map();
    for (const source of emitters) {
      const targets = contacts.get(source);
      const factor = source.field.speedFactor;
      if (!targets?.some(u => combinedFieldSpeed(speeds.get(u) ?? 1,factor) < (speeds.get(u) ?? 1))) continue;
      if (!reserve(source,budgets)) continue;
      for (const unit of targets) speeds.set(unit,combinedFieldSpeed(speeds.get(unit) ?? 1,factor));
    }
    return;
  }

  // With a sub-step custom circle, paying for an upstream field changes
  // whether the soldier reaches the next one. Recheck the actual traversal
  // whenever a layer must drop out.
  for (;;) {
    const demand = new Set();
    walkFields(s,emitters,(source,speed) => {
      if (source.denied) return speed;
      const combined = combinedFieldSpeed(speed,source.field.speedFactor);
      if (combined < speed) demand.add(source);
      return combined;
    },'preview');
    const budgets = new Map();
    if (!emitters.some(source => demand.has(source) && !reserve(source,budgets))) return;
  }
}

export function advanceFields(s, seconds) {
  const emitters = [], table = buildingTable(s);
  for (const node of s.nodes) {
    if (node.fieldActive) node.fieldActive = false;
    if (node.fieldUnfunded) delete node.fieldUnfunded;
    if (node.owner == null || node.fieldEnabled === false || !table[node.building]?.field) continue;
    const field = buildingSpec(node,s).field;
    if (field.speedFactor >= 0 && field.speedFactor < 1 && field.range > 0)
      emitters.push({node,field,cash:field.goldPerSecond*seconds,science:field.researchPerSecond*seconds});
  }
  if (!s.fleets.length) return;
  emitters.sort((a,b) => a.field.speedFactor - b.field.speedFactor || a.node.id - b.node.id);
  choosePoweredFields(s,emitters);
  walkFields(s,emitters,(source,speed) => {
    const combined = combinedFieldSpeed(speed,source.field.speedFactor);
    if (combined >= speed) return speed;
    if (source.denied) {
      source.node.fieldUnfunded = source.denied;
      return speed;
    }
    if (!source.node.fieldActive) {
      pay(s.players[source.node.owner],source);
      source.node.fieldActive = true;
    }
    return combined;
  },'advance');
}
