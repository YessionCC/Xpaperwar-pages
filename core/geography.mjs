import { largeRegions } from './large-maps.mjs';
import { MAPS } from './maps.mjs';

// Geography is drawn once for the complete atlas. All positions in the atlas are normalized.
export const regions = {
  ...largeRegions,
  sanchuan: {
    seed: 967,
    // The northern stream and the river from the west meet downstream of the fortress.
    river: [
      [0.82, -0.06],
      [0.73, 0.09],
      [0.75, 0.19],
      [0.66, 0.28],
      [0.68, 0.38],
      [0.61, 0.43],
      [0.55, 0.49],
      [0.53, 0.56],
      [0.47, 0.61],
      [0.49, 0.68],
      [0.44, 0.76],
      [0.49, 0.85],
      [0.47, 0.91],
      [0.54, 1.08],
    ],
    tributaries: [
      [
        [-0.06, 0.4],
        [0.1, 0.34],
        [0.18, 0.37],
        [0.24, 0.34],
        [0.29, 0.41],
        [0.36, 0.43],
        [0.39, 0.48],
        [0.46, 0.48],
        [0.5, 0.54],
        [0.53, 0.56],
      ],
      [
        [0.47, -0.06],
        [0.48, 0.1],
        [0.44, 0.19],
        [0.49, 0.29],
        [0.46, 0.36],
        [0.5, 0.41],
        [0.5, 0.45],
        [0.55, 0.49],
      ],
    ],
    ridges: [
      [0.2, 0.17, 0.18, 0.07, -0.4],
      [0.39, 0.3, 0.11, 0.05, 0.57],
      [0.16, 0.65, 0.19, 0.07, 0.68],
      [0.7, 0.62, 0.14, 0.07, -0.5],
      [0.89, 0.33, 0.16, 0.06, 0.57],
      [0.39, 0.91, 0.17, 0.06, -0.63],
    ],
    woods: [
      [0.13, 0.29],
      [0.29, 0.56],
      [0.21, 0.8],
      [0.35, 0.72],
      [0.56, 0.37],
      [0.66, 0.79],
      [0.82, 0.71],
      [0.64, 0.14],
      [0.83, 0.46],
      [0.08, 0.51],
    ],
  },
  yunling: {
    seed: 305,
    river: [
      [0.69, -0.08],
      [0.66, 0.06],
      [0.59, 0.16],
      [0.62, 0.24],
      [0.61, 0.32],
      [0.55, 0.38],
      [0.535, 0.45],
      [0.46, 0.52],
      [0.465, 0.6],
      [0.415, 0.68],
      [0.43, 0.75],
      [0.39, 0.86],
      [0.31, 1.08],
    ],
    tributaries: [
      [
        [1.04, 0.3],
        [0.92, 0.32],
        [0.86, 0.36],
        [0.77, 0.32],
        [0.7, 0.37],
        [0.64, 0.35],
        [0.55, 0.38],
      ],
    ],
    ridges: [
      [0.24, 0.21, 0.19, 0.09, -0.54],
      [0.77, 0.72, 0.2, 0.1, -0.38],
      [0.98, 0.03, 0.14, 0.09, -0.38],
      [0.13, 1.01, 0.13, 0.12, 0.4],
    ],
    woods: [
      [0.05, 0.37],
      [0.37, 0.13],
      [0.33, 0.68],
      [0.21, 0.8],
      [0.7, 0.22],
      [0.68, 0.55],
      [0.88, 0.91],
      [0.05, 0.84],
    ],
  },
  shuanghe: {
    seed: 538,
    river: [
      [0.23, -0.07],
      [0.26, 0.08],
      [0.34, 0.17],
      [0.35, 0.27],
      [0.42, 0.35],
      [0.395, 0.44],
      [0.47, 0.52],
      [0.49, 0.58],
      [0.56, 0.63],
      [0.6, 0.73],
      [0.58, 0.82],
      [0.68, 1.08],
    ],
    tributaries: [
      [
        [0.95, -0.08],
        [0.88, 0.05],
        [0.89, 0.16],
        [0.795, 0.26],
        [0.79, 0.34],
        [0.66, 0.43],
        [0.63, 0.55],
        [0.56, 0.63],
      ],
      [
        [-0.06, 0.67],
        [0.12, 0.62],
        [0.19, 0.67],
        [0.29, 0.6],
        [0.39, 0.61],
        [0.47, 0.52],
      ],
    ],
    ridges: [
      [0.12, 0.28, 0.14, 0.09, 0.75],
      [0.6, 0.17, 0.16, 0.08, -0.72],
      [0.86, 0.75, 0.15, 0.08, -0.48],
      [0.3, 0.89, 0.15, 0.08, 0.53],
    ],
    woods: [
      [0.3, 0.48],
      [0.07, 0.12],
      [0.6, 0.4],
      [0.81, 0.48],
      [0.91, 0.9],
      [0.51, 0.86],
      [0.14, 0.8],
      [0.76, 0.08],
    ],
  },
  shimen: {
    seed: 172,
    river: [
      [-0.08, 0.82],
      [0.08, 0.76],
      [0.16, 0.67],
      [0.26, 0.69],
      [0.29, 0.58],
      [0.39, 0.55],
      [0.44, 0.46],
      [0.54, 0.47],
      [0.58, 0.38],
      [0.72, 0.34],
      [0.75, 0.27],
      [0.87, 0.25],
      [0.94, 0.13],
      [1.06, 0.1],
    ],
    tributaries: [
      [
        [0.42, -0.06],
        [0.4, 0.1],
        [0.46, 0.18],
        [0.43, 0.31],
        [0.47, 0.37],
        [0.44, 0.46],
      ],
    ],
    ridges: [
      [0.27, 0.3, 0.2, 0.07, -0.37],
      [0.68, 0.64, 0.23, 0.09, -0.42],
      [0.84, 0.89, 0.16, 0.07, -0.23],
      [0.05, 0.46, 0.11, 0.07, -0.42],
    ],
    woods: [
      [0.06, 0.22],
      [0.36, 0.09],
      [0.32, 0.84],
      [0.58, 0.81],
      [0.81, 0.06],
      [0.84, 0.42],
      [0.95, 0.68],
    ],
  },
};

export function randomSource(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
    return (seed >>> 0) / 4294967296;
  };
}

function catmull(a, b, c, d, t) {
  return b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
}

function riverSamples(vertices, width, height) {
  const points = [];
  for (let i = 0; i < vertices.length - 1; i++) {
    const a = vertices[Math.max(0, i - 1)],
      b = vertices[i];
    const c = vertices[i + 1],
      d = vertices[Math.min(vertices.length - 1, i + 2)];
    for (let n = 0; n < 20; n++) {
      const t = n / 20;
      points.push([
        catmull(a[0], b[0], c[0], d[0], t) * width,
        catmull(a[1], b[1], c[1], d[1], t) * height,
      ]);
    }
  }
  points.push([vertices.at(-1)[0] * width, vertices.at(-1)[1] * height]);
  return points;
}

function peak(x, y, size, random) {
  const height = size * (0.8 + random() * 0.4),
    half = size * (0.65 + random() * 0.5);
  const top = [x + (0.15 - random() * 0.3) * size, y - height];
  const left = [x - half, y],
    right = [x + half, y + height * 0.06];
  const saddle = [x - half * 0.48, y - height * 0.41];
  const shoulder = [top[0] + half * 0.57, y - height * 0.42];
  const ridge = [
    top,
    [top[0] - half * 0.11, y - height * 0.78],
    [x + half * 0.08, y - height * 0.59],
    [x - half * 0.07, y - height * 0.38],
    [x + half * 0.13, y - height * 0.14],
  ];
  const shape = [
    left,
    [x - half * 0.76, y - height * 0.2],
    saddle,
    top,
    shoulder,
    [x + half * 0.63, y - height * 0.32],
    right,
  ];
  return { x, y, height, half, top, right, shoulder, ridge, shape };
}

export const ATLAS_WIDTH = 1024,
  ATLAS_HEIGHT = 640;
// Survey lines identify where the cartographer places a bridge or mountain pass.
const crossings = {
  yunling: [
    [0, 8],
    [5, 6],
  ],
  shuanghe: [
    [0, 3],
    [3, 4],
    [0, 2],
    [5, 7],
    [1, 3],
    [4, 6],
  ],
  shimen: [
    [2, 4],
    [4, 5],
    [5, 6],
    [7, 8],
    [2, 3],
  ],
  sanchuan: [
    [0, 1],
    [2, 1],
    [3, 1],
    [10, 1],
    [4, 5],
    [3, 18],
  ],
};
const atlasCache = new Map();

function bounds(polygon) {
  const xs = polygon.map((p) => p[0]),
    ys = polygon.map((p) => p[1]);
  return {
    minX: Math.min(...xs),
    maxX: Math.max(...xs),
    minY: Math.min(...ys),
    maxY: Math.max(...ys),
  };
}

function riverBand(vertices, width, main) {
  const middle = riverSamples(vertices, ATLAS_WIDTH, ATLAS_HEIGHT);
  const bank = (side) =>
    middle.map(([x, y], i) => {
      // Smooth the bank normal through tight bends to keep both banks ordered.
      const prev = middle[Math.max(0, i - 6)],
        next = middle[Math.min(i + 6, middle.length - 1)];
      const dx = next[0] - prev[0],
        dy = next[1] - prev[1];
      const ripple =
        0.77 + 0.2 * Math.sin(i * 0.083) + 0.1 * Math.cos(i * 0.26) + 0.035 * Math.sin(i * 1.4);
      const amount = (width * ripple * side) / Math.hypot(dx, dy);
      return [x - dy * amount, y + dx * amount];
    });
  const left = bank(-1),
    right = bank(1);
  const cells = [];
  for (let i = 1; i < middle.length; i++) {
    const polygon = [left[i - 1], left[i], right[i], right[i - 1]];
    cells.push({ polygon, ...bounds(polygon) });
  }
  return { middle, left, right, main, cells };
}

function atlasPoint(node) {
  return [node.x * ATLAS_WIDTH, node.y * ATLAS_HEIGHT];
}

function overlaps(a, b) {
  return a.minX <= b.maxX && a.maxX >= b.minX && a.minY <= b.maxY && a.maxY >= b.minY;
}

// Clip a segment against a convex river cell or bridge deck. The returned bounds
// are distances along the segment, expressed as fractions of its total length.
function clip(a, b, polygon) {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  let low = 0,
    high = 1;
  const [p, q, r] = polygon;
  const winding = Math.sign((q[0] - p[0]) * (r[1] - q[1]) - (q[1] - p[1]) * (r[0] - q[0]));
  if (!winding) return null;
  for (let i = 0; i < polygon.length; i++) {
    const start = polygon[i],
      end = polygon[(i + 1) % polygon.length];
    const ex = end[0] - start[0],
      ey = end[1] - start[1];
    const offset = winding * (ex * (a[1] - start[1]) - ey * (a[0] - start[0]));
    const slope = winding * (ex * dy - ey * dx);
    if (Math.abs(slope) < 1e-9) {
      if (offset < 0) return null;
    } else if (slope > 0) low = Math.max(low, -offset / slope);
    else high = Math.min(high, -offset / slope);
    if (high < low) return null;
  }
  return [low, high];
}

function mergeSpans(spans) {
  const merged = [];
  for (const span of spans.sort((a, b) => a[0] - b[0])) {
    const last = merged.at(-1);
    if (last && span[0] <= last[1] + 1e-8) last[1] = Math.max(last[1], span[1]);
    else merged.push(span);
  }
  return merged;
}

// Between successive shore vertices each water interval is a trapezoid.
// Pair the shoreline intersections across that strip, including bays in a
// concave coast. The resulting convex cells use the same tests as rivers.
function surveySea(landmasses) {
  if (!landmasses.length) return [];
  const west = Math.min(0,...landmasses.map(land => land.minX));
  const east = Math.max(ATLAS_WIDTH,...landmasses.map(land => land.maxX));
  const levels = new Set([0,ATLAS_HEIGHT]), edges = [];
  for (const {shape} of landmasses) {
    for (let i = 0; i < shape.length; i++) {
      const a = shape[i], b = shape[(i+1) % shape.length];
      levels.add(a[1]);
      if (a[1] !== b[1]) edges.push(a[1] < b[1] ? [a,b] : [b,a]);
    }
  }
  const rows = [...levels].sort((a,b) => a-b), cells = [];
  for (let i = 1; i < rows.length; i++) {
    const top = rows[i-1], bottom = rows[i];
    const shores = [];
    for (const [[ax,ay],[bx,by]] of edges) {
      if (ay > top || by < bottom) continue;
      const xAt = y => y === by ? bx : ax + (bx-ax) * (y-ay) / (by-ay);
      shores.push([xAt(top),xAt(bottom)]);
    }
    shores.sort((a,b) => (a[0]+a[1]) - (b[0]+b[1]));
    shores.unshift([west,west]);
    shores.push([east,east]);
    for (let j = 0; j < shores.length; j += 2) {
      const [lt,lb] = shores[j], [rt,rb] = shores[j+1];
      // At a cape the upper or lower side can collapse to a point.
      const polygon = [[lt,top]];
      if (rt > lt) polygon.push([rt,top]);
      polygon.push([rb,bottom]);
      if (rb > lb) polygon.push([lb,bottom]);
      if (polygon.length >= 3) cells.push({polygon, ...bounds(polygon), sea:true});
    }
  }
  return cells;
}

function waterSpans(a, b, route, cells) {
  const spans = [];
  for (const cell of cells) {
    if (!overlaps(route, cell)) continue;
    const span = clip(a, b, cell.polygon);
    if (span) spans.push(span);
  }
  return mergeSpans(spans);
}

function surveyBridge(a, b, low, high) {
  const dx = b[0] - a[0],
    dy = b[1] - a[1];
  const length = Math.hypot(dx, dy);
  const at = (t) => [a[0] + t * dx, a[1] + t * dy];
  const center = at((low + high) / 2);
  const ends = [at(low - 4 / length), at(high + 4 / length)];
  const halfWidth = 6;
  const nx = (-dy * halfWidth) / length,
    ny = (dx * halfWidth) / length;
  const [[ax, ay], [bx, by]] = ends;
  const polygon = [
    [ax + nx, ay + ny],
    [ax - nx, ay - ny],
    [bx - nx, by - ny],
    [bx + nx, by + ny],
  ];
  return { center, ends, halfWidth, polygon, ...bounds(polygon) };
}

export function geography(mapId) {
  if (atlasCache.has(mapId)) return atlasCache.get(mapId);
  const region = regions[mapId];
  if (!region) return null;
  const rivers = (region.tributaries ?? []).map(vertices => riverBand(vertices, region.tributaryWidth ?? 4, false));
  if (region.river) rivers.push(riverBand(region.river, 10, true));
  function atlasPolygon(vertices) {
    const shape = vertices.map(([x, y]) => [x * ATLAS_WIDTH, y * ATLAS_HEIGHT]);
    // One winding lets adjoining and overlapping slabs share a single relief mask.
    const area = shape.reduce((sum, [x, y], i) => {
      const [u, v] = shape[(i + 1) % shape.length];
      return sum + x * v - y * u;
    }, 0);
    if (area < 0) shape.reverse();
    return { shape, ...bounds(shape) };
  }
  const landmasses = (region.landmasses ?? []).map(atlasPolygon);
  const seaCells = surveySea(landmasses);
  const waterCells = [...seaCells,...rivers.flatMap(r => r.cells)];
  const mountainBarriers = (region.mountainBarriers ?? []).map(atlasPolygon);
  const map = MAPS.find((m) => m.id === mapId);
  const roads = (map.crossings ?? crossings[mapId]).map((pair) => pair.map((id) => atlasPoint(map.nodes[id])));
  const bridges = roads.flatMap(([a, b]) =>
    waterSpans(a, b, bounds([a, b]), waterCells).map(([lo, hi]) => surveyBridge(a, b, lo, hi)),
  );
  const water = rivers.flatMap((r) => r.middle);
  const peaks = [],
    random = randomSource(region.seed);
  function addPeak(x, y, size) {
    const mountain = peak(x, y, size, random);
    const box = bounds(mountain.shape);
    if (seaCells.some(cell => touchesBox(box,cell))) return;
    if (
      water.some(
        ([px, py]) =>
          px > box.minX - 8 && px < box.maxX + 8 && py > box.minY - 8 && py < box.maxY + 8,
      )
    )
      return;
    if (
      map.nodes.some(
        (n) =>
          n.x * ATLAS_WIDTH > box.minX - 17 &&
          n.x * ATLAS_WIDTH < box.maxX + 17 &&
          n.y * ATLAS_HEIGHT > box.minY - 17 &&
          n.y * ATLAS_HEIGHT < box.maxY + 17,
      )
    )
      return;
    if (roads.some(([a, b]) => hits(a, b, bounds([a, b]), box, mountain.shape))) return;
    peaks.push({ ...mountain, ...box });
  }
  for (const [cx, cy, rx, , tilt] of region.ridges) {
    for (let i = 0; i < 12; i++) {
      const t = (i - 5.5) / 6;
      const x = (cx + (t + 0.055 * (random() - 0.5)) * rx * 0.86) * ATLAS_WIDTH;
      const y = (cy + Math.sin(tilt) * t * rx * 0.86 + (0.5 - random()) * 0.034) * ATLAS_HEIGHT;
      const size = (12 + 13 * (1 - Math.abs(t))) * (1 + random() * 0.6);
      addPeak(x, y, size);
      if (i % 3 !== 0)
        addPeak(
          x + size * (random() - 0.38),
          y + size * (0.33 + random() * 0.25),
          size * (0.37 + random() * 0.22),
        );
    }
  }
  peaks.sort((a, b) => a.y - b.y);
  const routeLimit = Math.max(2048, map.nodes.length * (map.nodes.length - 1) / 2 + 2048);
  const mountains = mountainBarriers.length ? [...mountainBarriers, ...peaks] : peaks;
  const atlas = { rivers, landmasses, waterCells, bridges, peaks, mountainBarriers, mountains, routes: new Map(), routeLimit };
  atlasCache.set(mapId, atlas);
  return atlas;
}

function crosses(a, b, c, d) {
  const side = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  return (
    Math.max(a[0], b[0]) >= Math.min(c[0], d[0]) &&
    Math.min(a[0], b[0]) <= Math.max(c[0], d[0]) &&
    Math.max(a[1], b[1]) >= Math.min(c[1], d[1]) &&
    Math.min(a[1], b[1]) <= Math.max(c[1], d[1]) &&
    side(a, b, c) * side(a, b, d) <= 0 &&
    side(c, d, a) * side(c, d, b) <= 0
  );
}

function hits(a, b, route, obstacle, polygon) {
  if (!overlaps(route, obstacle)) return false;
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const p = polygon[i],
      q = polygon[j];
    if (crosses(a, b, p, q)) return true;
    if (
      p[1] > a[1] !== q[1] > a[1] &&
      a[0] < ((q[0] - p[0]) * (a[1] - p[1])) / (q[1] - p[1]) + p[0]
    )
      inside = !inside;
  }
  return inside;
}

function touchesBox(box, obstacle) {
  if (!overlaps(box,obstacle)) return false;
  const polygon = obstacle.shape ?? obstacle.polygon;
  const {minX,maxX,minY,maxY} = box;
  if (polygon.some(([x,y]) => x >= minX && x <= maxX && y >= minY && y <= maxY)) return true;
  const corners = [[minX,minY],[maxX,minY],[maxX,maxY],[minX,maxY]];
  return corners.some((p,i) => hits(p,corners[(i+1)%4],box,obstacle,polygon));
}

export function routeBlocker(mapId, from, to) {
  const atlas = geography(mapId);
  if (!atlas) return null;
  const forward = from.x < to.x || (from.x === to.x && from.y <= to.y);
  const key = (forward ? [from.x, from.y, to.x, to.y] : [to.x, to.y, from.x, from.y]).join(',');
  if (atlas.routes.has(key)) return atlas.routes.get(key);
  const a = atlasPoint(from), b = atlasPoint(to);
  const route = bounds([a, b]);
  let obstacle = null;
  if (atlas.mountains.some((m) => hits(a, b, route, m, m.shape))) obstacle = '山脉';
  else {
    let decks;
    for (const cell of atlas.waterCells) {
      if (!overlaps(route,cell)) continue;
      const span = clip(a,b,cell.polygon);
      if (!span) continue;
      decks ??= mergeSpans(
        atlas.bridges
          .filter((bridge) => overlaps(route, bridge))
          .map((bridge) => clip(a, b, bridge.polygon))
          .filter(Boolean),
      );
      if (!decks.some(([start,end]) => span[0] >= start - 1e-8 && span[1] <= end + 1e-8)) {
        obstacle = cell.sea ? '海域' : '河流';
        break;
      }
    }
  }
  if (atlas.routes.size >= atlas.routeLimit) atlas.routes.clear();
  atlas.routes.set(key, obstacle);
  return obstacle;
}

// Index atlas polygons once. Test the complete rectangular footprint of a new site.
const terrainBins = new Map();
export function terrainUnder(mapId, x, y, rx = 0, ry = 0) {
  const atlas = geography(mapId);
  if (!atlas) return false;
  let bins = terrainBins.get(mapId);
  if (!bins) {
    bins = new Map();
    for (const obstacle of [...atlas.mountains, ...atlas.waterCells]) {
      for (let i = Math.floor(obstacle.minX / 32); i <= Math.floor(obstacle.maxX / 32); i++)
        for (let j = Math.floor(obstacle.minY / 32); j <= Math.floor(obstacle.maxY / 32); j++) {
          const key = i + ',' + j;
          if (!bins.has(key)) bins.set(key, []);
          bins.get(key).push(obstacle);
        }
    }
    terrainBins.set(mapId, bins);
  }
  const a = [(x-rx)*ATLAS_WIDTH, (y-ry)*ATLAS_HEIGHT], b = [(x+rx)*ATLAS_WIDTH, (y+ry)*ATLAS_HEIGHT];
  const box = bounds([a,b]);
  for (let i = Math.floor(a[0]/32); i <= Math.floor(b[0]/32); i++)
    for (let j = Math.floor(a[1]/32); j <= Math.floor(b[1]/32); j++)
      for (const obstacle of bins.get(i + ',' + j) ?? [])
        if (touchesBox(box,obstacle)) return true;
  return false;
}
