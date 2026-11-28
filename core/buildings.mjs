import { hasTechnology } from './technology.mjs';

// Intervals are simulation ticks. A null cost marks a map feature that cannot be built.
export const BUILDINGS = Object.freeze({
  empty: {
    name: '空地', cost: null, capacity: 6, capture: 48,
    troopTicks: 140, goldTicks: 0, gold: 0, shotTicks: 0, shotDamage: 0,
  },
  capital: {
    name: '主城', cost: null, capacity: 64, capture: 85,
    troopTicks: 18, goldTicks: 50, gold: 10, shotTicks: 12, shotDamage: 100,
  },
  stronghold: {
    name: '城塞', cost: null, capacity: 32, capture: 68,
    troopTicks: 30, goldTicks: 0, gold: 0, shotTicks: 20, shotDamage: 100,
  },
  outpost: {
    name: '前哨', cost: 24, capacity: 18, capture: 66,
    troopTicks: 42, goldTicks: 0, gold: 0, shotTicks: 20, shotDamage: 100,
  },
  fortress: {
    name: '要塞', cost: 48, capacity: 24, capture: 120,
    troopTicks: 50, goldTicks: 0, gold: 0, shotTicks: 0,
    intercept: { range: 0.46, flight: 2, interval: 3, damage: 50 },
  },
  airDefense: {
    name: '反导系统', cost: 42, capacity: 12, capture: 75,
    troopTicks: 0, goldTicks: 0, gold: 0, shotTicks: 0, shotDamage: 0,
    shield: { range: 0.46, interval: 24, speed: 0.8, lifetime: 20 },
  },
  smallAirDefense: {
    name: '小型反导站', satelliteOnly: true, cost: 32, capacity: 8, capture: 52,
    troopTicks: 0, goldTicks: 0, gold: 0, shotTicks: 0,
    shield: { range: 0.29, interval: 30, speed: 0.8, lifetime: 16 },
  },
  laboratory: {
    name: '研究所', cost: 26, capacity: 8, capture: 48,
    troopTicks: 0, goldTicks: 0, gold: 0, shotTicks: 0,
    researchTicks: 30, incomeDiversion: 0.30,
  },
  missileBase: {
    name: '导弹发射基地', cost: 46, capacity: 12, capture: 70,
    troopTicks: 0, goldTicks: 0, gold: 0, shotTicks: 0, unlockCost: 4,
    missile: { range: 0.9, interval: 42, flight: 22, cost: 5, fraction: 0.7, minGarrison: 6, siege: 40 },
  },
  strategicSilo: {
    name: '洲际导弹基地', cost: 165, capacity: 12, capture: 100, goldUpkeep: 1.8,
    troopTicks: 0, goldTicks: 0, gold: 0, shotTicks: 0,
    strategic: { cost: 95, interval: 320, minFlight: 65, speed: .23, radius: .58,
      fraction: .94, minGarrison: 18, siege: 150 },
  },
  fluxBase: {
    name: '电磁牵制基地', cost: 68, capacity: 14, capture: 85,
    troopTicks: 0, goldTicks: 0, gold: 0, shotTicks: 0,
    field: { range: .49, speedFactor: .35, goldPerSecond: 2.6, researchPerSecond: .8 },
  },
  smallFluxBase: {
    name: '小型电磁牵制站', satelliteOnly: true, cost: 39, capacity: 7, capture: 52,
    troopTicks: 0, goldTicks: 0, gold: 0, shotTicks: 0,
    field: { range: .32, speedFactor: .47, goldPerSecond: 1.45, researchPerSecond: .45 },
  },
  market: {
    name: '经济区', cost: 40, capacity: 8, capture: 52,
    goldTicks: 50, gold: 7, troopTicks: 0, shotTicks: 0,
  },
  silverMine: {
    name: '银矿', resource: 'silver', cost: 44, capacity: 8, capture: 54,
    goldTicks: 50, gold: 9, troopTicks: 0, shotTicks: 0,
  },
  smallFort: {
    name: '小型要塞', satelliteOnly: true, cost: 30, capacity: 14, capture: 78,
    goldTicks: 0, gold: 0, troopTicks: 75, shotTicks: 0,
    intercept: { range: 0.32, flight: 2, interval: 4, damage: 50 },
  },
  smallLab: {
    name: '小型研究所', satelliteOnly: true, cost: 20, capacity: 5, capture: 36,
    goldTicks: 0, gold: 0, troopTicks: 0, shotTicks: 0, researchTicks: 50, incomeDiversion: 0.22,
  },
  smallMarket: {
    name: '小型经济区', satelliteOnly: true, cost: 22, capacity: 8, capture: 38,
    goldTicks: 50, gold: 6, troopTicks: 0, shotTicks: 0,
  },
  barracks: {
    name: '兵营', cost: 40, capacity: 28, capture: 56,
    troopTicks: 19, goldTicks: 0, gold: 0, shotTicks: 0, shotDamage: 0,
  },
});

export function buildingTable(state) {
  return state?.testBuildings ?? BUILDINGS;
}

export const CAPITAL_LEVELS = [
  { cost: 0, capacity: 0, capture: 0, gold: 0, cadence: 1, damage: 0 },
  { cost: 38, capacity: 18, capture: 25, gold: 5, cadence: 0.8, damage: 20 },
  { cost: 80, capacity: 38, capture: 60, gold: 8, cadence: 0.65, damage: 40 },
  { cost: 110, capacity: 68, capture: 100, gold: 15, cadence: 0.49, damage: 70, tech: 'capitalEngineering' },
];
// Civil facilities share output multipliers. Small facilities keep their own
// base yields and construction costs, including edits made in a test match.
const CIVIL_LEVELS = [
  { costFactor: 0, output: 1, capacity: 1, capture: 1 },
  { costFactor: 0.85, output: 1.55, capacity: 1.25, capture: 1.15 },
  { costFactor: 1.35, output: 2.25, capacity: 1.5, capture: 1.35 },
  { costFactor: 1.60, output: 3.75, capacity: 1.7, capture: 1.5, tech: 'civicEngineering' },
];
const RESEARCH_LEVELS = [
  CIVIL_LEVELS[0], { ...CIVIL_LEVELS[1], costFactor: 0.38 }, { ...CIVIL_LEVELS[2], costFactor: 0.52 },
  { ...CIVIL_LEVELS[3], costFactor: 0.85 },
];
const ADVANCED_FACILITY_LEVELS = [CIVIL_LEVELS[0],
  { costFactor: 1.05, output: 1.8, capacity: 1.4, capture: 1.3, tech: 'civicEngineering' }];
const ARSENAL_LEVELS = [CIVIL_LEVELS[0],
  { costFactor: 1.05, output: 1, capacity: 1.2, capture: 1.25, tech: 'arsenalEngineering' }];
const levelsByKind = { capital: CAPITAL_LEVELS, laboratory: RESEARCH_LEVELS, smallLab: RESEARCH_LEVELS,
  market: CIVIL_LEVELS, smallMarket: CIVIL_LEVELS, silverMine: ADVANCED_FACILITY_LEVELS, barracks: ADVANCED_FACILITY_LEVELS,
  fortress: ARSENAL_LEVELS, smallFort: ARSENAL_LEVELS, missileBase: ARSENAL_LEVELS,
  airDefense: ARSENAL_LEVELS, smallAirDefense: ARSENAL_LEVELS };
export function upgradeTechnology(kind, nextLevel) {
  return levelsByKind[kind]?.[nextLevel - 1]?.tech ?? null;
}
export function maxLevel(kind, state, player) {
  const highest = levelsByKind[kind]?.length ?? 1;
  const tech = upgradeTechnology(kind, highest);
  return tech && state && player != null && !hasTechnology(state,player,tech) ? highest - 1 : highest;
}
export function upgradeCost(node, state) {
  const tier = levelsByKind[node.building]?.[node.level ?? 1];
  if (!tier) return null;
  return tier.cost ?? Math.round(buildingTable(state)[node.building].cost * tier.costFactor);
}
export const DEFENSES = {
  wall: { name: '城墙', cost: 32, hp: 140, upgradeCost: 36, upgradedHP: 260 },
  turret: { name: '防御炮塔', cost: 32, nextSlotCost: 14, damage: 100, interval: 5, flight: 3 },
};
export function fitsSite(node, spec) {
  return !!spec.satelliteOnly === !!node.satellite && (!spec.resource || node.resource === spec.resource);
}
export function wallLevel(node) {
  return node.wallHP == null ? 0 : node.wallLevel === 2 ? 2 : 1;
}
export function wallMaxHP(node) {
  return wallLevel(node) === 2 ? DEFENSES.wall.upgradedHP : DEFENSES.wall.hp;
}
export function turretLimit(kind, satellite = false, state, player) {
  if (satellite || !kind || kind === 'empty') return 0;
  const base = kind === 'capital' ? 3 : 1;
  return base + Number(!!state && player != null && hasTechnology(state,player,'turretNetwork'));
}
export function maxTurretSlots(kind, satellite = false) {
  const base = turretLimit(kind,satellite);
  return base ? base + 1 : 0;
}

// Normal matches share one rule table. Test matches edit their table in place.
const standardSpecs = Object.fromEntries(Object.keys(BUILDINGS).map(kind => [
  kind, (levelsByKind[kind] ?? [null]).map((_, i) => levelSpec(kind, BUILDINGS, i + 1)),
]));

export function buildingSpec(node, state, level = node.level ?? 1) {
  const kind = node.building ?? 'empty';
  if (!state?.testBuildings) return standardSpecs[kind]?.[level - 1] ?? BUILDINGS[kind];
  return levelSpec(kind, state.testBuildings, level);
}

function levelSpec(kind, table, level) {
  const base = table[kind], tier = levelsByKind[kind]?.[level - 1];
  if (!tier || level === 1) return base;
  if (kind !== 'capital') {
    const spec = { ...base, capacity: Math.round(base.capacity * tier.capacity),
      capture: Math.round(base.capture * tier.capture) };
    if (base.goldTicks) spec.gold = Math.round(base.gold * tier.output);
    if (base.troopTicks) spec.troopTicks = Math.max(1, Math.round(base.troopTicks / tier.output));
    if (base.researchTicks) {
      spec.researchTicks = Math.max(1, Math.round(base.researchTicks / tier.output));
      spec.incomeDiversion = Number(((base.incomeDiversion ?? 0) * (1 + (tier.output - 1) / 2)).toFixed(2));
    }
    if (tier.tech === 'arsenalEngineering') {
      if (base.intercept) spec.intercept = {...base.intercept, range:base.intercept.range * 1.15,
        interval:Math.max(1,Math.round(base.intercept.interval * 0.70))};
      if (base.shield) spec.shield = {...base.shield, range:base.shield.range * 1.12,
        interval:Math.max(1,Math.round(base.shield.interval * 0.65)), speed:base.shield.speed * 1.25};
      if (base.missile) spec.missile = {...base.missile, range:base.missile.range * 1.10,
        interval:Math.max(1,Math.round(base.missile.interval * 0.78)), siege:base.missile.siege * 1.4,
        cost:Math.ceil(base.missile.cost * 1.20)};
    }
    return spec;
  }
  const bonus = CAPITAL_LEVELS[level - 1];
  const cadence = ticks => ticks && Math.max(1, Math.round(ticks * bonus.cadence));
  const spec = { ...base, capacity: base.capacity + bonus.capacity, capture: base.capture + bonus.capture,
    gold: base.gold + bonus.gold, troopTicks: cadence(base.troopTicks),
    shotTicks: cadence(base.shotTicks), shotDamage: base.shotDamage + bonus.damage };
  if (level >= 3)
    spec.intercept = { ...table.fortress.intercept, range: table.fortress.intercept.range * (level >= 4 ? 0.85 : 0.65) };
  return spec;
}

export function captureLabel(node) {
  return node.owner !== null && node.building ? '攻城' : '占领';
}

export function captureThreshold(node, spec = buildingSpec(node)) {
  // Map-specific points describe the original structure. Rebuilding replaces its defenses.
  const original = node.capitalOf != null ? 'capital' : node.originalBuilding;
  return node.capturePoints && (!original || (BUILDINGS[original]?.name === spec.name && BUILDINGS[original].capture === spec.capture)) ? node.capturePoints : spec.capture;
}

export function buildOrder(node, kind) {
  return node.building
    ? { type: 'replace', node: node.id, previous: node.building, building: kind }
    : { type: 'build', node: node.id, building: kind };
}
