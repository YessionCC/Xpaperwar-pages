import { largeBattlefields } from './large-maps.mjs';

function battlefield(id, name, entries, options = {}) {
  const nodes = entries.map(([name, x, y, capitalOf, building, capturePoints], id) => ({
    id,
    name,
    x,
    y,
    capitalOf: capitalOf ?? null,
    ...(building ? { building } : {}),
    ...(capturePoints ? { capturePoints } : {}),
  }));
  const deposits = {
    yunling: { horses: [4], silver: [3, 7] },
    shuanghe: { horses: [4], silver: [2, 6] },
    shimen: { horses: [4], silver: [2, 7] },
    sanchuan: { horses: [1], silver: [4, 12, 17] },
  };
  for (const [resource, ids] of Object.entries(options.deposits ?? deposits[id]))
    for (const index of ids) nodes[index].resource = resource;
  const factions = Math.max(...nodes.map((n) => n.capitalOf ?? -1)) + 1;
  return { id, name, nodes, factions, ...options };
}

export const MAPS = [
  battlefield('yunling', '云岭河谷', [
    ['西境城', 0.15, 0.55, 0],
    ['松风关', 0.29, 0.26],
    ['苇洲', 0.36, 0.52],
    ['白石渡', 0.29, 0.76],
    ['中津', 0.5, 0.5],
    ['雁回岭', 0.71, 0.24],
    ['鹿鸣台', 0.64, 0.48],
    ['南溪口', 0.71, 0.74],
    ['东境城', 0.85, 0.45, 1],
  ]),
  battlefield('shuanghe', '双河渡口', [
    ['临川城', 0.13, 0.55, 0],
    ['柳堤', 0.29, 0.23],
    ['青芦浦', 0.3, 0.67],
    ['北津', 0.49, 0.3],
    ['双河渡', 0.51, 0.69],
    ['南津', 0.69, 0.34],
    ['鹭洲', 0.73, 0.76],
    ['望潮城', 0.87, 0.47, 1],
  ]),
  battlefield('shimen', '石门峡', [
    ['西陵城', 0.17, 0.64, 0, null, 95],
    ['云栈', 0.23, 0.31],
    ['石鼓', 0.37, 0.47],
    ['飞泉', 0.45, 0.76],
    ['鹰嘴关', 0.49, 0.19],
    ['天门', 0.59, 0.52],
    ['旧烽台', 0.72, 0.71],
    ['赤壁', 0.72, 0.28],
    ['东阙城', 0.86, 0.42, 1, null, 95],
  ]),
  battlefield(
    'sanchuan',
    '三川会战',
    [
      ['青崖城', 0.37, 0.53, 0],
      ['三川城', 0.5, 0.5, null, 'stronghold', 80],
      ['赤岭城', 0.575, 0.325, 1],
      ['金沙城', 0.565, 0.695, 2],
      ['芦花渡', 0.2, 0.45],
      ['望北关', 0.275, 0.23],
      ['乌木津', 0.18, 0.73],
      ['西原', 0.09, 0.49],
      ['寒鸦岭', 0.1, 0.2],
      ['青石驿', 0.35, 0.81],
      ['松溪', 0.415, 0.25],
      ['北垣', 0.49, 0.12],
      ['鹰首峰', 0.68, 0.16],
      ['枫林口', 0.79, 0.32],
      ['东津', 0.715, 0.46],
      ['远山关', 0.9, 0.49],
      ['荻湾', 0.8, 0.69],
      ['沙陂', 0.68, 0.84],
      ['南泽', 0.47, 0.9],
      ['临海台', 0.9, 0.845],
      ['白沙滩', 0.15, 0.91],
    ],
    { viewScale: { x: 1.9, y: 1.65 }, contest: 1, fourthCapital: 10,
      fourthOutpost: { id: 5, y: 0.205, resource: 'silver' } },
  ),
  ...largeBattlefields.map(({ id, name, entries, ...options }) =>
    battlefield(id, name, entries, { seats: [2, 3, 4, 5, 6], ...options })),
];

// Capital sites are numbered clockwise around the rim. Short-handed games use
// separated starts and return the other potential capitals to ordinary neutral land.
const perimeterSeats = {
  2: [0, 3], 3: [0, 2, 4], 4: [0, 2, 3, 5], 5: [0, 1, 2, 3, 4],
};

export function factionCounts(map) {
  return map.seats ?? (map.fourthCapital !== undefined ? [3, 4] : [map.factions]);
}

export function battlefieldForSeats(mapId, count) {
  const map = MAPS.find((m) => m.id === mapId);
  if (!map) throw new RangeError('地图不存在');
  if (count == null || count === map.factions) return map;
  if (!factionCounts(map).includes(count)) throw new RangeError('该地图不支持这个参战人数');
  if (map.seats) {
    const seats = perimeterSeats[count];
    return { ...map, factions: count, nodes: map.nodes.map(n => {
      if (n.capitalOf === null) return n;
      const id = seats.indexOf(n.capitalOf);
      return { ...n, capitalOf: id < 0 ? null : id };
    }) };
  }
  return {
    ...map,
    factions: 4,
    nodes: map.nodes.map((n) => {
      if (n.id === map.fourthCapital) return { ...n, capitalOf: 3, name: '紫云城' };
      if (n.id === map.fourthOutpost?.id) return { ...n, ...map.fourthOutpost };
      return n;
    }),
  };
}

export function localBattlefield(mapId, rivals) {
  const map = MAPS.find(m => m.id === mapId);
  const count = rivals + 1;
  return battlefieldForSeats(mapId, map && factionCounts(map).includes(count) ? count : undefined);
}
