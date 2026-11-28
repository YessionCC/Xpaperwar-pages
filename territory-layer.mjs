import { geography, ATLAS_WIDTH, ATLAS_HEIGHT } from './core/geography.mjs';
import { WORLD_ASPECT } from './core/ranged.mjs';
import { FIELD_RADIUS, SATELLITE_FOOTPRINT, siteClearance } from './core/territory.mjs';

// All paths use the same isotropic world coordinates as marching and influence.
// A site's cell is its influence disk clipped at each neighbour's perpendicular bisector.
function clipAtBisector(vertices, site, other) {
  const dx = other.x - site.x,
    dy = other.y - site.y;
  const mx = (other.x + site.x) / 2,
    my = (other.y + site.y) / 2;
  const side = ([x, y]) => (x - mx) * dx + (y - my) * dy;
  const clipped = [];
  let a = vertices.at(-1),
    da = side(a);
  for (const b of vertices) {
    const db = side(b);
    if (da < 0 !== db < 0) {
      const t = da / (da - db);
      clipped.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
    if (db <= 0) clipped.push(b);
    a = b;
    da = db;
  }
  return clipped;
}

function addPolygon(path, points, hole = false) {
  if (points.length < 3) return;
  // Consistent winding makes overlapping obstacles a union under the nonzero rule.
  const area = points.reduce((sum, [x, y], i) => {
    const [nx, ny] = points[(i + 1) % points.length];
    return sum + x * ny - y * nx;
  }, 0);
  const ordered = (hole ? area > 0 : area < 0) ? points.slice().reverse() : points;
  path.moveTo(...ordered[0]);
  for (let i = 1; i < ordered.length; i++) path.lineTo(...ordered[i]);
  path.closePath();
}

function cells(s, width, height, resolution) {
  const sites = s.nodes
    .filter((n) => !n.satellite)
    .map((n) => ({ id: n.id, x: n.x * width, y: n.y * height }));
  // Keep the arc's chord error below 0.2 backing pixels, even on a retina display.
  const steps = Math.max(48, Math.ceil(Math.PI / Math.acos(1 - 0.2 / (FIELD_RADIUS * resolution))));
  return sites.map((site) => {
    let points = Array.from({ length: steps }, (_, i) => {
      const a = (i * 2 * Math.PI) / steps;
      return [site.x + FIELD_RADIUS * Math.cos(a), site.y + FIELD_RADIUS * Math.sin(a)];
    });
    const neighbours = sites.filter(
      (n) => n !== site && Math.hypot(n.x - site.x, n.y - site.y) <= 2 * FIELD_RADIUS,
    );
    for (const other of neighbours) if (points.length) points = clipAtBisector(points, site, other);
    const fill = new Path2D();
    addPolygon(fill, points);
    // Shared edges of allied cells disappear into a single continuous front.
    const edges = points.map((a, i) => {
      const b = points[(i + 1) % points.length],
        mx = (a[0] + b[0]) / 2,
        my = (a[1] + b[1]) / 2;
      const neighbour = neighbours.find(
        (n) =>
          Math.abs((mx - (site.x + n.x) / 2) * (n.x - site.x) + (my - (site.y + n.y) / 2) * (n.y - site.y)) <
          1e-10,
      );
      return { a, b, neighbour: neighbour?.id };
    });
    return { id: site.id, fill, edges };
  });
}

function obstaclePaths(s, width, height) {
  const terrain = new Path2D(),
    clearance = new Path2D(),
    atlas = geography(s.mapId);
  const r = SATELLITE_FOOTPRINT;
  // Sweeping the square footprint along each polygon edge also handles concave peaks.
  function expand(a, b) {
    let [x, y] = a,
      [u, v] = b;
    if (u < x) {
      [x, u] = [u, x];
      [y, v] = [v, y];
    }
    const h = v >= y ? r : -r;
    addPolygon(clearance, [
      [x - r, y - h],
      [x + r, y - h],
      [u + r, v - h],
      [u + r, v + h],
      [u - r, v + h],
      [x - r, y + h],
    ]);
  }
  const world = (points) => points.map(([x, y]) => [(x * width) / ATLAS_WIDTH, (y * height) / ATLAS_HEIGHT]);
  function obstacle(points) {
    addPolygon(terrain, points);
    points.forEach((a, i) => expand(a, points[(i + 1) % points.length]));
  }
  if (atlas?.landmasses?.length) {
    // The sea fills the sheet up to each coastline. A satellite needs its
    // whole square footprint ashore, including at concave coves.
    terrain.rect(0, 0, width, height);
    for (const land of atlas.landmasses) {
      const shore = world(land.shape);
      addPolygon(terrain, shore, true);
      shore.forEach((a, i) => expand(a, shore[(i + 1) % shore.length]));
    }
  }
  for (const mountain of atlas?.mountains ?? []) obstacle(world(mountain.shape));
  for (const river of atlas?.rivers ?? []) {
    for (const cell of river.cells) addPolygon(terrain, world(cell.polygon));
    // Only external banks need expanding. Cells include every water pixel, including bridges.
    const banks = world([...river.left, ...river.right.slice().reverse()]);
    banks.forEach((a, i) => expand(a, banks[(i + 1) % banks.length]));
  }
  clearance.addPath(terrain);
  clearance.rect(0, 0, r, height);
  clearance.rect(width - r, 0, r, height);
  clearance.rect(0, 0, width, r);
  clearance.rect(0, height - r, width, r);
  return { terrain, clearance };
}

function texture(ctx, spacing, pixelsPerUnit, hatch) {
  const tile = document.createElement('canvas');
  tile.width = tile.height = spacing;
  const pen = tile.getContext('2d');
  if (hatch) {
    pen.strokeStyle = '#fac79b9c';
    pen.beginPath();
    for (const x of [-spacing, 0, spacing]) {
      pen.moveTo(x, spacing);
      pen.lineTo(x + spacing, 0);
    }
    pen.stroke();
  } else {
    pen.fillStyle = '#dfdac33b';
    pen.fillRect(spacing >> 1, spacing >> 1, 1.5, 1.5);
  }
  const pattern = ctx.createPattern(tile, 'repeat');
  pattern.setTransform(new DOMMatrix().scale(1 / pixelsPerUnit));
  return pattern;
}

export class TerritoryLayer {
  constructor() {
    this.canvas = document.createElement('canvas');
  }

  update(s, board, colors, placing, player) {
    const width = WORLD_ASPECT * s.distanceScale.x,
      height = s.distanceScale.y;
    const pw = board.paper.width,
      ph = board.paper.height;
    const natives = s.nodes.filter((n) => !n.satellite);
    const geometry = [pw, ph, width, height, s.mapId, ...natives.flatMap((n) => [n.id, n.x, n.y])].join('/');
    if (this.geometry !== geometry) {
      this.geometry = geometry;
      this.key = '';
      this.canvas.width = pw;
      this.canvas.height = ph;
      this.cells = cells(s, width, height, pw / width);
      Object.assign(this, obstaclePaths(s, width, height));
    }
    const key = [
      geometry,
      placing ? player : 'all',
      ...natives.map((n) => n.owner),
      ...(placing ? s.nodes.filter((n) => n.satellite).flatMap((n) => [n.x, n.y]) : []),
    ].join('|');
    if (this.key === key) return;
    this.key = key;
    const ctx = this.canvas.getContext('2d');
    ctx.setTransform(pw / width, 0, 0, ph / height, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = placing ? '#0d171879' : '#a6a29632';
    ctx.fillRect(0, 0, width, height);
    const wild = texture(ctx, 9, board.tacticalDensity, false);
    if (!placing) {
      ctx.fillStyle = wild;
      ctx.fillRect(0, 0, width, height);
    }
    const fields = s.players.map(() => new Path2D()),
      borders = s.players.map(() => new Path2D());
    for (const cell of this.cells) {
      const owner = s.nodes[cell.id].owner;
      if (owner === null || (placing && owner !== player)) continue;
      fields[owner].addPath(cell.fill);
      for (const { a, b, neighbour } of cell.edges)
        if (s.nodes[neighbour]?.owner !== owner) {
          borders[owner].moveTo(...a);
          borders[owner].lineTo(...b);
        }
    }
    for (const { id } of s.players) {
      if (placing && id !== player) continue;
      ctx.save();
      ctx.clip(fields[id]);
      ctx.clearRect(0, 0, width, height);
      ctx.fillStyle = placing ? '#6de3ac58' : colors[id] + '60';
      ctx.fillRect(0, 0, width, height);
      ctx.strokeStyle = placing ? '#bef3ca' : colors[id] + 'df';
      ctx.lineWidth = 2.8 / board.tacticalDensity;
      ctx.stroke(borders[id]);
      if (placing) {
        const forbidden = new Path2D(this.clearance);
        for (const n of s.nodes) {
          const r = siteClearance(n),
            x = n.x * width,
            y = n.y * height;
          forbidden.moveTo(x + r, y);
          forbidden.arc(x, y, r, 0, Math.PI * 2);
          forbidden.closePath();
        }
        ctx.clip(forbidden);
        ctx.clearRect(0, 0, width, height);
        ctx.fillStyle = '#80574273';
        ctx.fillRect(0, 0, width, height);
        ctx.fillStyle = texture(ctx, 8, board.tacticalDensity, true);
        ctx.fillRect(0, 0, width, height);
      }
      ctx.restore();
    }
    if (!placing) {
      ctx.save();
      ctx.clip(this.terrain);
      ctx.clearRect(0, 0, width, height);
      ctx.fillStyle = '#a6a29632';
      ctx.fillRect(0, 0, width, height);
      ctx.fillStyle = wild;
      ctx.fillRect(0, 0, width, height);
      ctx.restore();
    }
  }
}
