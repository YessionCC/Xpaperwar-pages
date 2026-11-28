import { ATLAS_WIDTH, ATLAS_HEIGHT, geography, randomSource, regions, terrainUnder } from './core/geography.mjs';

// Ink and paper for each landscape; faction colors are independent of the terrain.
const defaultInk = {
  paper: ['#1b3028', '#20372b', '#182c26'], contours: ['#91aa782f', '#90a77c1c'],
  rock: ['#26372c', '#192d25', '#8a9a7080', '#9aa7816b'], water: ['#23504d', '#204841'],
};
const inks = {
  daoyuchongtu: { paper: ['#313e30','#3c4a36','#2d3c32'], contours: ['#b6bf9242','#b2b88f25'],
    rock: ['#515749','#323e38','#b6bca194','#c8cdaf8a'], water: ['#244b5b','#193c4b'] },
  xialuxiangfeng: { paper: ['#333b2c', '#3e4531', '#2c382d'], contours: ['#b2bd9d45','#a6b18e26'],
    rock: ['#454d48','#2c3737','#bfc5ac9c','#bac6aa86'], water: defaultInk.water },
  shizijin: { paper: ['#303a2c', '#3e4634', '#28362d'], contours: ['#b7b58b38','#a5b18d22'],
    rock: ['#484b3d','#30392f','#b7b89b8b','#c2c4a77c'], water: ['#2c6876','#285d67'] },
  sanshuiwan: { paper: ['#273a31', '#364335', '#223732'], contours: ['#a5b38d38','#a3b48f20'],
    rock: ['#454b3e','#2b3832','#b5b7a18b','#bdc6a880'], water: ['#286778','#275a67'] },
  chaoxi: { paper: ['#243733', '#304139', '#1f3234'], contours: ['#a6b49335','#9caf9c20'],
    rock: ['#3e4740','#273632','#adb9a085','#b3c1ac78'], water: ['#286272','#235263'] },
  yinji: { paper: ['#292f39', '#39403f', '#252d30'], contours: ['#b4b4a644','#abada329'],
    rock: ['#505254','#32373c','#d1c8b19c','#cccac28a'], water: ['#335659','#2a494c'] },
  changfeng: { paper: ['#313b29', '#40482e', '#2c3627'], contours: ['#b5b8803a','#acb18222'],
    rock: ['#46503b','#2e372b','#b3ba8c8c','#bac4997a'], water: ['#345d57','#2f524e'] },
  beiling: { paper: ['#24342f', '#2d3e35', '#1a2c29'], contours: ['#aabd9738','#b5c1a41d'],
    rock: ['#3a4940','#24342f','#bcc6a78b','#c7d2b183'], water: ['#285458','#294a48'] },
  cangjiang: { paper: ['#20382f', '#2b4234', '#1c3531'], contours: ['#9fae7d32','#96a98620'],
    rock: ['#354430','#23392e','#9fab7a80','#abb88d70'], water: ['#235665','#214f56'] },
  chisha: { paper: ['#423a2c', '#4b4531', '#35382d'], contours: ['#c6a47846','#c3aa7928'],
    rock: ['#514534','#372f2b','#c4a48399','#c7ad8387'], water: ['#325657','#2c4b49'] },
};

function stroke(ctx, vertices, color, weight) {
  ctx.beginPath();
  for (let i = 0; i < vertices.length; i++) {
    if (i === 0) ctx.moveTo(...vertices[i]);
    else ctx.lineTo(...vertices[i]);
  }
  ctx.strokeStyle = color;
  ctx.lineWidth = weight;
  ctx.stroke();
}

function elevation(x, y, ridges) {
  const warpX = x + 0.013 * Math.sin(y * 34 + x * 9) + 0.004 * Math.sin(65 * x - 57 * y);
  const warpY = y + 0.017 * Math.sin(x * 32 - y * 13) + 0.006 * Math.cos(66 * y + 34 * x);
  let z =
    0.14 * Math.sin(13 * x + 7 * y) +
    0.1 * Math.cos(14 * y - 8 * x) +
    0.04 * Math.sin(25 * y + 18 * x);
  for (const [cx, cy, rx, ry, tilt] of ridges) {
    const dx = warpX - cx,
      dy = warpY - cy;
    const u = (dx * Math.cos(tilt) + dy * Math.sin(tilt)) / rx;
    const v = (dy * Math.cos(tilt) - dx * Math.sin(tilt)) / ry;
    z += 1.85 * Math.exp(-u * u - v * v) + 0.3 * Math.exp(-u * u * 0.32 - v * v * 0.24);
  }
  return z;
}

function mountainRelief(ctx, width, height, barriers, field, cols, rows, ink, seed) {
  ctx.save();
  ctx.beginPath();
  for (const { shape } of barriers) {
    const [first, ...rest] = shape;
    ctx.moveTo(first[0] * width / ATLAS_WIDTH, first[1] * height / ATLAS_HEIGHT);
    for (const [x, y] of rest) ctx.lineTo(x * width / ATLAS_WIDTH, y * height / ATLAS_HEIGHT);
    ctx.closePath();
  }
  ctx.clip();
  const sx = width / cols, sy = height / rows, stride = cols + 1;
  // Interpolate a wash from the same elevation samples used for the contours.
  // Lower slopes show more of the underlying paper. Higher faces catch light from the northwest.
  const wash = document.createElement('canvas');
  wash.width = cols;
  wash.height = rows;
  const pen = wash.getContext('2d'), pixels = pen.createImageData(cols, rows);
  const rock = Number.parseInt(ink.rock[0].slice(1), 16);
  const red = rock >> 16, green = (rock >> 8) & 255, blue = rock & 255;
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const k = j * stride + i, z = field[k];
      const slope = .6 * (field[k+1] - z) / sx + .8 * (field[k+stride] - z) / sy;
      const light = Math.max(-1, Math.min(1, 18 * slope));
      const altitude = Math.max(0, Math.min(1, z / 2.8));
      const p = 4 * (j * cols + i);
      pixels.data[p] = red + 20 * light;
      pixels.data[p+1] = green + 18 * light;
      pixels.data[p+2] = blue + 15 * light;
      pixels.data[p+3] = 40 + 150 * altitude;
    }
  }
  pen.putImageData(pixels, 0, 0);
  ctx.drawImage(wash, 0, 0, width, height);

  // Scatter short, downhill pen strokes on the shaded faces.
  const random = randomSource(seed);
  ctx.beginPath();
  for (let j = 1; j < rows; j++) {
    for (let i = 1; i < cols; i += 1 + Math.floor(random() * 3)) {
      const k = j * stride + i;
      const dx = (field[k+1] - field[k-1]) / sx, dy = (field[k+stride] - field[k-stride]) / sy;
      if (dx + dy > -.018) continue;
      const slope = Math.hypot(dx, dy), length = Math.min(6.5, 1.5 + 42 * slope) * (.7 + random() * .5);
      const x = (i + random() - .5) * sx, y = (j + random() - .5) * sy;
      ctx.moveTo(x, y);
      ctx.lineTo(x - dx / slope * length, y - dy / slope * length);
    }
  }
  ctx.strokeStyle = ink.rock[1];
  ctx.globalAlpha *= .58;
  ctx.lineWidth = .9;
  ctx.stroke();
  ctx.restore();
}

function contours(ctx, width, height, region, ink, barriers) {
  const cols = Math.ceil(width / 6),
    rows = Math.ceil(height / 6);
  const sx = width / cols,
    sy = height / rows,
    stride = cols + 1;
  const field = new Float32Array(stride * (rows + 1));
  for (let j = 0; j <= rows; j++) {
    for (let i = 0; i <= cols; i++)
      field[j * stride + i] = elevation(i / cols, j / rows, region.ridges);
  }
  if (barriers.length) mountainRelief(ctx, width, height, barriers, field, cols, rows, ink, region.seed);
  // Interpolate each crossed edge of a grid cell to form continuous contour lines.
  for (let level = 0; level < 28; level++) {
    const z = -0.18 + level * 0.079;
    ctx.beginPath();
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        const idx = j * stride + i;
        const a = field[idx],
          b = field[idx + 1],
          c = field[idx + stride + 1],
          d = field[idx + stride];
        if (Math.min(a, b, c, d) >= z || Math.max(a, b, c, d) < z) continue;
        const x = i * sx,
          y = j * sy;
        const points = [];
        if (a < z !== b < z) points.push([x + (sx * (z - a)) / (b - a), y]);
        if (b < z !== c < z) points.push([x + sx, y + (sy * (z - b)) / (c - b)]);
        if (c < z !== d < z) points.push([x + (sx * (z - d)) / (c - d), y + sy]);
        if (d < z !== a < z) points.push([x, y + (sy * (z - a)) / (d - a)]);
        for (let p = 1; p < points.length; p += 2) {
          ctx.moveTo(...points[p - 1]);
          ctx.lineTo(...points[p]);
        }
      }
    }
    ctx.strokeStyle = ink.contours[level % 5 === 0 ? 0 : 1];
    ctx.lineWidth = level % 5 === 0 ? 1 : 0.72;
    ctx.stroke();
  }
}

function river(ctx, band, random, ink) {
  const { middle, left, right, main } = band;
  const polygon = [...left, ...right.slice().reverse()];
  ctx.beginPath();
  ctx.moveTo(...polygon[0]);
  for (let i = 1; i < polygon.length; i++) ctx.lineTo(...polygon[i]);
  ctx.closePath();
  ctx.strokeStyle = '#6d9d8552';
  ctx.lineWidth = 4;
  ctx.stroke();
  ctx.fillStyle = ink.water[main ? 0 : 1];
  ctx.fill();
  stroke(ctx, left, '#81b4a166', 0.85);
  stroke(ctx, right, '#518d7c99', 1);
  for (const side of [-1, 1]) {
    const edge = side < 0 ? left : right;
    const interior = middle.map(([x, y], i) => [
      x + 0.63 * (edge[i][0] - x),
      y + 0.63 * (edge[i][1] - y),
    ]);
    for (let i = 1; i < interior.length - 8; i += 15 + Math.floor(random() * 11)) {
      stroke(ctx, interior.slice(i, i + 4 + Math.floor(random() * 7)), '#92cbb02c', 0.8);
    }
  }
}

function sea(ctx, landmasses, random, ink) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(0,0,ATLAS_WIDTH,ATLAS_HEIGHT);
  for (const {shape} of landmasses) {
    ctx.moveTo(...shape[0]);
    for (let i = 1; i < shape.length; i++) ctx.lineTo(...shape[i]);
    ctx.closePath();
  }
  ctx.clip('evenodd');
  const wash = ctx.createLinearGradient(0,0,ATLAS_WIDTH,ATLAS_HEIGHT);
  wash.addColorStop(0,ink.water[0]);
  wash.addColorStop(1,ink.water[1]);
  ctx.fillStyle = wash;
  ctx.fillRect(0,0,ATLAS_WIDTH,ATLAS_HEIGHT);
  // Short groups of engraved swells share the sea's clip with the coastal shelf.
  ctx.beginPath();
  for (let i = 0; i < 1050; i++) {
    const x = random()*ATLAS_WIDTH, y = random()*ATLAS_HEIGHT, length = 3 + 6*random();
    ctx.moveTo(x,y);
    ctx.quadraticCurveTo(x+length*.5,y-1.7,x+length,y-.4);
    if (i%3 === 0) {
      ctx.moveTo(x+length+1,y-.4);
      ctx.quadraticCurveTo(x+length*1.4,y-1.5,x+length*1.8,y-.2);
    }
  }
  ctx.strokeStyle = '#9dc4c029';
  ctx.lineWidth = .75;
  ctx.stroke();
  for (const {shape} of landmasses) {
    const coast = [...shape,shape[0]];
    stroke(ctx,coast,'#648e8f3d',16);
    stroke(ctx,coast,'#88aaa253',7);
    stroke(ctx,coast,'#c4c9aeb0',2.4);
  }
  ctx.restore();
}

function peak(ctx, mountain, random, ink) {
  const { x, y, height, half, top, right, shoulder, ridge, shape } = mountain;
  ctx.beginPath();
  ctx.moveTo(...shape[0]);
  for (let i = 1; i < shape.length; i++) ctx.lineTo(...shape[i]);
  ctx.closePath();
  ctx.fillStyle = ink.rock[0];
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(...top);
  ctx.lineTo(...shoulder);
  ctx.lineTo(...right);
  for (const p of ridge.slice(1).reverse()) ctx.lineTo(...p);
  ctx.closePath();
  ctx.fillStyle = ink.rock[1];
  ctx.fill();
  stroke(ctx, shape, ink.rock[2], 1);
  stroke(ctx, ridge, ink.rock[3], 0.8);
  for (let j = 1; j <= 4; j++) {
    const t = j / 6;
    const start = [top[0] + (shoulder[0] - top[0]) * t, y - height + height * 0.57 * t];
    stroke(
      ctx,
      [
        start,
        [start[0] + half * 0.12, start[1] + height * 0.2],
        [start[0] + half * (0.17 + random() * 0.1), start[1] + height * (0.28 + random() * 0.14)],
      ],
      '#80916e51',
      0.65,
    );
  }
  stroke(
    ctx,
    [
      [x - half * 0.63, y - height * 0.12],
      [x - half * 0.36, y - height * 0.31],
      [x - half * 0.3, y - height * 0.28],
      [x - half * 0.23, y - height * 0.37],
    ],
    '#9caa7d63',
    0.75,
  );
}

function drawBridge(ctx, bridge) {
  const [a, b] = bridge.ends;
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
  ctx.save();
  ctx.translate(...bridge.center);
  ctx.rotate(Math.atan2(b[1] - a[1], b[0] - a[0]));
  const half = bridge.halfWidth;
  ctx.fillStyle = '#827d58';
  ctx.fillRect(-length / 2, -half, length, half * 2);
  for (let x = -length / 2 + 2; x < length / 2; x += 3.8)
    stroke(
      ctx,
      [
        [x, -half],
        [x, half],
      ],
      '#4e513e',
      0.9,
    );
  for (const y of [-half, half])
    stroke(
      ctx,
      [
        [-length / 2 - 1, y],
        [length / 2 + 1, y],
      ],
      '#d6ca93',
      1.8,
    );
  ctx.restore();
}

function pine(ctx, x, y, s) {
  ctx.fillStyle = '#263e30';
  ctx.strokeStyle = '#8296716c';
  ctx.lineWidth = 0.75;
  ctx.beginPath();
  ctx.moveTo(x, y - s);
  for (const [dx, dy] of [
    [-0.2, -0.56],
    [-0.11, -0.59],
    [-0.29, -0.28],
    [-0.15, -0.31],
    [-0.34, -0.04],
    [-0.05, -0.09],
    [0, 0],
    [0.33, -0.07],
    [0.17, -0.34],
    [0.28, -0.29],
    [0.11, -0.58],
    [0.2, -0.55],
    [0, -1],
  ])
    ctx.lineTo(x + s * dx, y + s * dy);
  ctx.fill();
  ctx.stroke();
  stroke(
    ctx,
    [
      [x, y - s * 0.26],
      [x, y + s * 0.08],
    ],
    '#95a37d6e',
    0.7,
  );
}

export function drawTerrain(ctx, width, height, mapId = 'yunling') {
  if (width <= 0 || height <= 0) return;
  const region = regions[mapId] ?? regions.yunling;
  const ink = inks[mapId] ?? defaultInk;
  const atlas = geography(mapId) ?? geography('yunling');
  const random = randomSource(region.seed);
  const scale = Math.min(width, height) / 640;
  const w = width / scale,
    h = height / scale;
  ctx.save();
  ctx.scale(scale, scale);
  ctx.beginPath();
  ctx.rect(0, 0, w, h);
  ctx.clip();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  const base = ctx.createLinearGradient(0, 0, w, h);
  base.addColorStop(0, ink.paper[0]);
  base.addColorStop(0.54, ink.paper[1]);
  base.addColorStop(1, ink.paper[2]);
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, w, h);
  contours(ctx, w, h, region, ink, atlas.mountainBarriers);
  // The fine print grain is stable through play and across device resolutions.
  for (let i = 0; i < Math.min(34000, (w * h) / 26); i++) {
    ctx.fillStyle = i % 3 === 0 ? '#d1d2a011' : '#030f1318';
    ctx.fillRect(random() * w, random() * h, random() * 1.5 + 0.5, 0.85);
  }
  ctx.save();
  ctx.scale(w / ATLAS_WIDTH, h / ATLAS_HEIGHT);
  if (atlas.landmasses.length) sea(ctx,atlas.landmasses,random,ink);
  for (const band of atlas.rivers) river(ctx, band, random, ink);
  for (const mountain of atlas.peaks) peak(ctx, mountain, random, ink);
  for (const bridge of atlas.bridges) drawBridge(ctx, bridge);
  ctx.restore();
  const water = atlas.rivers.flatMap((b) =>
    b.middle.map(([x, y]) => [(x * w) / ATLAS_WIDTH, (y * h) / ATLAS_HEIGHT]),
  );
  const nearWater = (x, y, r) => water.some(([a, b]) => Math.abs(x - a) < r && Math.abs(y - b) < r);
  const trees = [];
  for (const [cx, cy] of region.woods) {
    for (let i = 0; i < 42; i++) {
      const theta = random() * Math.PI * 2,
        r = Math.sqrt(random());
      const px = cx * w + Math.cos(theta) * r * 52;
      const py = cy * h + Math.sin(theta) * r * 25 + (px - cx * w) * 0.19;
      if (
        !nearWater(px, py, 14) &&
        (!atlas.landmasses.length || !terrainUnder(mapId,px/w,(py-5)/h,4.5/w,6/h)) &&
        !trees.some(([x, y]) => Math.abs(px - x) < 4 && Math.abs(py - y) < 3.5)
      )
        trees.push([px, py, 4.6 + random() * 5.8]);
    }
  }
  trees.sort((a, b) => a[1] - b[1]);
  for (const p of trees) pine(ctx, ...p);
  ctx.beginPath();
  for (let x = 25; x < w; x += 69) {
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
  }
  for (let y = 24; y < h; y += 69) {
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
  }
  ctx.strokeStyle = '#a8c2a111';
  ctx.lineWidth = 0.8;
  ctx.stroke();
  ctx.beginPath();
  for (let x = 25; x < w; x += 138)
    for (let y = 24; y < h; y += 138) {
      ctx.moveTo(x - 2.7, y);
      ctx.lineTo(x + 2.7, y);
      ctx.moveTo(x, y - 2.7);
      ctx.lineTo(x, y + 2.7);
    }
  ctx.strokeStyle = '#b5c2a343';
  ctx.lineWidth = 0.8;
  ctx.stroke();
  ctx.restore();
}
