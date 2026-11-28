import { SoldierRaster } from './soldier-raster.mjs';
import { TerritoryLayer } from './territory-layer.mjs';
import { drawTerrain } from './terrain.mjs';
import { drawMissileFlight, drawMissileImpact, drawStrategicFlight, drawStrategicImpact } from './missile-effects.mjs';
import { castle } from './icons.mjs';
import { FACTIONS, TICK_MS, canDispatch } from './core/game.mjs';
import { dispatchQuote, placementIssue, RESOURCES } from './core/territory.mjs';
import { routeBlocker } from './core/geography.mjs';
import { wallMaxHP, buildingSpec } from './core/buildings.mjs';
import { trainingCounts } from './core/technology.mjs';
import { missileRestriction, strategicLaunchRestriction } from './core/rules.mjs';
import { WORLD_ASPECT, REFERENCE_PIXELS_PER_UNIT, siteRadius as radius, orbit } from './core/ranged.mjs';
import { MAPS } from './core/maps.mjs';
import { displayedMarch, marchTransitions } from './march-playback.mjs';

export const colors = ['#89edc7', '#ff9979', '#ddbc7a', '#b49fee', '#86ccff', '#f4a1c6'];
export const CAPTURE_PULSE_MS = 800;
const neutral = '#c0caac';
const tau = 2 * Math.PI;
const north = -Math.PI / 2;
const buildingImages = new Map();
const unitImages = colors.map(() => ({}));
let slowMark;
function drawSlowMark(c,x,y,size) {
  if (!slowMark) {
    slowMark = document.createElement('canvas');
    slowMark.width = 28;
    slowMark.height = 24;
    const p = slowMark.getContext('2d');
    p.lineCap = p.lineJoin = 'round';
    p.beginPath();
    p.moveTo(4,4); p.lineTo(13,11); p.lineTo(22,4);
    p.moveTo(4,12); p.lineTo(13,19); p.lineTo(22,12);
    p.strokeStyle = '#17353c'; p.lineWidth = 7; p.stroke();
    p.strokeStyle = '#bfefff'; p.lineWidth = 3; p.stroke();
  }
  const width = Math.max(13, Math.min(22, 15 * size));
  const height = width * slowMark.height / slowMark.width;
  c.drawImage(slowMark, x - width / 2, y - height - 3 * size, width, height);
}
const namedLandmarks = new Set(['stronghold', 'fortress', 'silverMine', 'market']);
const clamp = (value) => Math.max(0, Math.min(1, value));
const mix = (a, b, t) => a + (b - a) * t;
// Limit memory for the cached, pannable atlas on high-density mobile screens.
function pixelRatio(width, height, dpr) {
  return Math.min(dpr, 4096 / Math.max(width, height), Math.sqrt(6_000_000 / (width * height)));
}

const strength = (soldiers) => soldiers.reduce((hp, unit) => hp + unit.hp, 0);

function turretOffset(node, slot, scale) {
  const angle = [Math.PI * .93, Math.PI * .07, north, Math.PI / 2][slot];
  const edge = (radius(node) - 11) * scale;
  return { x: edge * Math.cos(angle), y: edge * Math.sin(angle), angle };
}

// A faceted plinth and raised twin barrels keep the turret readable at map scale.
function drawTurret(c, mount, color, aim, kick) {
  c.save();
  c.translate(mount.x, mount.y);
  c.lineWidth = 1.3;
  c.strokeStyle = '#101b19';
  c.fillStyle = '#263534';
  c.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = (i + .5) * tau / 8;
    const x = 5.8 * Math.cos(a), y = 5.8 * Math.sin(a);
    if (!i) c.moveTo(x, y); else c.lineTo(x, y);
  }
  c.closePath(); c.fill(); c.stroke();
  c.strokeStyle = color;
  c.lineWidth = 1.1;
  c.stroke();
  c.rotate(aim);
  for (const y of [-2.3, 1]) {
    c.fillStyle = '#101b19';
    c.fillRect(1 - kick, y - .65, 6.2, 2.6);
    c.fillStyle = color;
    c.fillRect(1.5 - kick, y, 5.2, 1.3);
  }
  c.fillStyle = color;
  c.beginPath();
  c.roundRect(-3.8,-3.5,7.4,7,2);
  c.fill(); c.strokeStyle = '#172622'; c.stroke();
  c.fillStyle = '#eef5df';
  c.fillRect(-2.2,-2,2.4,1.1);
  c.restore();
}

function buildingImage(owner, kind, level, pixels) {
  const key = owner + '/' + kind + '/' + level;
  let art = buildingImages.get(key);
  if (!art) {
    const image = new Image();
    image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(castle(owner, kind, level));
    art = { image, sprite: null };
    buildingImages.set(key, art);
  }
  if (!art.image.complete || !art.image.naturalWidth) return null;
  // Drawing an SVG into the battlefield rerasterizes its paths at every frame.
  // Keep one bitmap per design and faction; reuse it through small zoom changes.
  if (!art.sprite || pixels > art.sprite.width || pixels * 4 < art.sprite.width) {
    const size = 2 ** Math.ceil(Math.log2(Math.max(1, pixels)));
    const sprite = document.createElement('canvas');
    sprite.width = sprite.height = size;
    sprite.getContext('2d').drawImage(art.image, 0, 0, size, size);
    art.sprite = sprite;
  }
  return art.sprite;
}

// Each mark is a single soldier. Bake the soft light into a shared sprite once.
function soldierImage(faction, unit, slowed = false) {
  const kind = unit.breakthrough ? 'breakthrough' : unit.trained ? 'drilled' : 'regular';
  const key = slowed ? kind + '-slowed' : kind;
  const sprites = unitImages[faction];
  if (sprites[key]) return sprites[key];
  const image = document.createElement('canvas');
  image.width = image.height = 32;
  const ctx = image.getContext('2d');
  const color = colors[faction];
  const glow = ctx.createRadialGradient(16, 16, 0, 16, 16, 16);
  glow.addColorStop(0, '#f8fff1');
  glow.addColorStop(0.11, '#ecffea');
  glow.addColorStop(0.26, color);
  glow.addColorStop(0.4, color + 'a0');
  glow.addColorStop(0.66, color + '30');
  glow.addColorStop(1, color + '00');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, 32, 32);
  if (kind !== 'regular') {
    ctx.beginPath();
    if (kind === 'breakthrough') {
      ctx.moveTo(16, 3); ctx.lineTo(25, 16); ctx.lineTo(16, 29); ctx.lineTo(7, 16);
      ctx.closePath();
    } else {
      ctx.arc(16, 16, 6.5, 0, tau);
    }
    ctx.fillStyle = color;
    ctx.fill();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.24)';
    ctx.fill();
  }
  if (slowed) {
    ctx.beginPath();
    ctx.moveTo(19, 22); ctx.lineTo(24, 26); ctx.lineTo(29, 22);
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#17353c'; ctx.lineWidth = 5; ctx.stroke();
    ctx.strokeStyle = '#bfefff'; ctx.lineWidth = 2.5; ctx.stroke();
  }
  sprites[key] = image;
  return image;
}

function arc(ctx, r, start, end, color, width) {
  if (end <= start) return;
  ctx.beginPath();
  ctx.arc(0, 0, r, start, end);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
}

function printRoutes(ctx, nodes, w, h, mapId) {
  const dist = (a, b) => Math.hypot((a.x - b.x) * 1.45, a.y - b.y);
  ctx.save();
  ctx.lineWidth = 1;
  ctx.strokeStyle = '#bbceaa48';
  ctx.setLineDash([2, 6]);
  ctx.beginPath();
  for (const a of nodes) {
    for (const b of nodes.slice(a.id + 1)) {
      const length = dist(a, b);
      if (
        length > 0.46 || routeBlocker(mapId, a, b) ||
        nodes.some((n) => n !== a && n !== b && Math.max(dist(a, n), dist(n, b)) < length * 0.88)
      )
        continue;
      ctx.moveTo(a.x * w, a.y * h);
      ctx.lineTo(b.x * w, b.y * h);
    }
  }
  ctx.stroke();
  ctx.restore();
}

const terrainNames = {
  yunling: ['云 岭 山 脉', '云 水 河'],
  shuanghe: ['北 岸 高 地', '双 河'],
  shimen: ['石 门 山 脉', '飞 泉 溪'],
  sanchuan: ['北 屏 山', '三 川 口'],
};

export class Board {
  constructor(canvas, session) {
    this.canvas = canvas;
    this.c = canvas.getContext('2d');
    this.session = session;
    this.drag = null;
    this.aim = this.aimHover = this.aimTarget = null;
    this.showTerritory = false;
    this.territory = new TerritoryLayer();
    this.reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
    this.cache = '';
    this.orbitOffset = 0;
    // The terrain is painted at world size once. Panning moves this clipped layer
    // with the same origin used by force positions and hit testing.
    const clip = document.createElement('div');
    clip.setAttribute('aria-hidden', 'true');
    clip.style.cssText = 'position:absolute;inset:0;overflow:hidden;pointer-events:none';
    this.paper = document.createElement('canvas');
    this.paper.style.cssText = 'display:block;transform-origin:0 0';
    clip.append(this.paper);
    canvas.before(clip);
  }

  syncCamera() {
    const session = this.session(),
      state = session.state;
    const newMap = this.mapId !== state.mapId || (this.cameraSession !== session && this.cameraState !== state);
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    if (!w || !h) return;
    if (newMap || w !== this.w || h !== this.h) {
      const center = newMap ? null : {
        x: this.left + 0.5 / this.scaleX, y: this.top + 0.5 / this.scaleY,
      };
      this.mapId = state.mapId;
      const map = MAPS.find((m) => m.id === state.mapId);
      const relativeZoom = newMap ? null : this.pixelsPerUnit / this.fitDensity;
      this.w = w;
      this.h = h;
      this.worldWidth = WORLD_ASPECT * state.distanceScale.x;
      this.worldHeight = state.distanceScale.y;
      const sideGutter = Math.min(20, w * .025);
      const endGutter = h >= 430 ? Math.min(72, h * .10) : h * .04;
      // Leave room for the HUD when the complete atlas is on screen.
      this.fitDensity = Math.min((w-2*sideGutter) / this.worldWidth, (h-2*endGutter) / this.worldHeight);
      this.tacticalDensity = Math.max(this.fitDensity, Math.min(
        w * (map?.viewScale?.x ?? 1.3) / this.worldWidth,
        h * (map?.viewScale?.y ?? 1.25) / this.worldHeight,
      ));
      this.maxDensity = this.tacticalDensity * 2;
      this.setDensity(relativeZoom === null ? this.tacticalDensity : relativeZoom * this.fitDensity);
      if (center) {
        const target = this.flight?.to ?? state.nodes[this.inspected];
        if (target) {
          this.flight = null;
          this.setDensity(this.focusDensity(target));
          this.centerAt(target.x, target.y);
        } else this.centerAt(center.x, center.y);
      }
    }
    if (newMap) {
      const map = MAPS.find(m => m.id === state.mapId);
      const home = state.nodes.find((n) => n.capitalOf === session.controlledPlayer) ?? state.nodes[0];
      const objective = map?.contest != null ? state.nodes[map.contest] : null;
      this.flight = null;
      // Open over the home sector, keeping as much of the sheet on screen as possible.
      const initialCenter = (v, scale) => scale <= 1 ? .5 : Math.max(0.5 / scale, Math.min(1 - 0.5 / scale, v));
      this.centerAt(initialCenter(objective ? (home.x + objective.x) / 2 : home.x, this.scaleX),
        initialCenter(home.y, this.scaleY));
    }
    this.cameraSession = session;
    this.cameraState = state;
  }

  setDensity(value) {
    this.pixelsPerUnit = Math.max(this.fitDensity, Math.min(this.maxDensity, value));
    this.scaleX = this.worldWidth * this.pixelsPerUnit / this.w;
    this.scaleY = this.worldHeight * this.pixelsPerUnit / this.h;
  }

  centerLimit(scale) {
    // Lock the full sheet to the center at fit, then progressively allow the
    // player to center a border city (and its radial menu) at tactical zoom.
    const range = Math.max(this.tacticalDensity - this.fitDensity, this.fitDensity * .25);
    const freedom = clamp((this.pixelsPerUnit - this.fitDensity) / range);
    return Math.min(.5, .5 / scale) * (1 - freedom);
  }

  centerAt(x, y) {
    const bx = this.centerLimit(this.scaleX), by = this.centerLimit(this.scaleY);
    this.left = Math.max(bx, Math.min(1 - bx, x)) - .5 / this.scaleX;
    this.top = Math.max(by, Math.min(1 - by, y)) - .5 / this.scaleY;
    this.movePaper();
  }

  movePaper() {
    const x = -this.left * this.w * this.scaleX;
    const y = -this.top * this.h * this.scaleY;
    this.paper.style.transform = `translate3d(${x}px,${y}px,0) scale(${this.pixelsPerUnit / this.tacticalDensity})`;
  }

  zoomAt(anchor, factor, destination = anchor) {
    this.syncCamera();
    if (!this.w || !Number.isFinite(factor) || factor <= 0) return;
    this.flight = null;
    const world = this.worldPoint(anchor);
    this.setDensity(this.pixelsPerUnit * factor);
    this.centerAt(world.x + (.5 - destination.x / this.w) / this.scaleX,
      world.y + (.5 - destination.y / this.h) / this.scaleY);
  }

  fitMap() {
    this.syncCamera();
    this.flight = null;
    this.setDensity(this.fitDensity);
    this.centerAt(.5, .5);
  }

  focusDensity(point) {
    const bx = this.centerLimit(this.scaleX), by = this.centerLimit(this.scaleY);
    return point.x < bx || point.x > 1-bx || point.y < by || point.y > 1-by
      ? Math.max(this.tacticalDensity, this.fitDensity * 1.25) : this.pixelsPerUnit;
  }

  viewport() {
    this.syncCamera();
    return { x: this.left, y: this.top, width: 1 / this.scaleX, height: 1 / this.scaleY };
  }

  glideTo(point) {
    this.syncCamera();
    const x = this.left + 0.5 / this.scaleX, y = this.top + 0.5 / this.scaleY;
    this.flight = { x, y, fromZoom: this.pixelsPerUnit, toZoom: this.focusDensity(point), to: point, start: performance.now(),
      duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 360 };
  }

  advanceCamera(now) {
    if (!this.flight) return;
    const { x, y, to, start, duration, fromZoom, toZoom } = this.flight;
    const t = duration ? clamp((now - start) / duration) : 1;
    const eased = t * t * (3 - 2 * t);
    this.setDensity(mix(fromZoom, toZoom, eased));
    this.centerAt(mix(x, to.x, eased), mix(y, to.y, eased));
    if (t === 1) this.flight = null;
  }

  focus(point) {
    this.flight = null;
    this.syncCamera();
    this.setDensity(this.focusDensity(point));
    this.centerAt(point.x, point.y);
  }

  panBy(dx, dy) {
    this.flight = null;
    this.syncCamera();
    if (!this.w || !this.h) return;
    this.centerAt(
      this.left + (0.5 - dx / this.w) / this.scaleX,
      this.top + (0.5 - dy / this.h) / this.scaleY,
    );
  }

  point(node) {
    return {
      x: (node.x - this.left) * this.scaleX * this.w,
      y: (node.y - this.top) * this.scaleY * this.h,
    };
  }

  worldPoint(p) {
    return { x: this.left + p.x / (this.w*this.scaleX), y: this.top + p.y / (this.h*this.scaleY) };
  }

  drawTerritory(s) {
    const player = this.session().controlledPlayer;
    this.territory.update(s,this,colors,this.placing,player);
    const c = this.c, origin = this.point({x:0,y:0});
    c.drawImage(this.territory.canvas,origin.x,origin.y,this.w*this.scaleX,this.h*this.scaleY);
    if (!this.placing || !this.placementPointer) return;
    const p = this.placementPointer, valid = !placementIssue(s,player,this.worldPoint(p));
    c.save();
    c.translate(p.x,p.y);
    arc(c,15*this.size(),0,tau,valid ? '#c8ffe0' : '#ffb195',2);
    c.restore();
  }

  size() {
    return this.pixelsPerUnit / REFERENCE_PIXELS_PER_UNIT;
  }

  overviewDetail() {
    return this.size() < .68 && this.pixelsPerUnit < this.tacticalDensity * .78;
  }

  hit(x, y) {
    this.syncCamera();
    if (x < 0 || x >= this.w || y < 0 || y >= this.h) return null;
    let best = Infinity,
      target = null;
    const minimum = this.overviewDetail() ? 9 : 21;
    for (const n of this.session().state.nodes) {
      const p = this.point(n);
      const d = Math.hypot(p.x - x, p.y - y);
      if (d < best && d < Math.max(minimum, (radius(n) + 10) * this.size())) {
        best = d;
        target = n.id;
      }
    }
    return target;
  }

  dropTarget(x, y) {
    const s = this.session().state;
    if (!this.drag?.moved || s.winner !== null || !canDispatch(s.nodes[this.drag.from], this.session().controlledPlayer)) return null;
    const id = this.hit(x, y);
    return id === this.drag.from ? null : id;
  }

  background(s) {
    const w = this.canvas.clientWidth,
      h = this.canvas.clientHeight;
    if (!w || !h) return false;
    this.syncCamera();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const key = [w, h, dpr, s.mapId, s.players.length].join('/');
    if (this.cache === key) return true;
    this.cache = key;
    this.w = w;
    this.h = h;
    const foregroundRatio = pixelRatio(w, h, dpr);
    this.canvas.width = Math.round(w * foregroundRatio);
    this.canvas.height = Math.round(h * foregroundRatio);
    this.c.setTransform(this.canvas.width / w, 0, 0, this.canvas.height / h, 0, 0);

    const worldW = this.worldWidth * this.tacticalDensity,
      worldH = this.worldHeight * this.tacticalDensity;
    const terrainRatio = pixelRatio(worldW, worldH, dpr);
    this.paper.width = Math.round(worldW * terrainRatio);
    this.paper.height = Math.round(worldH * terrainRatio);
    this.paper.style.width = worldW + 'px';
    this.paper.style.height = worldH + 'px';
    this.movePaper();
    const g = this.paper.getContext('2d');
    g.setTransform(this.paper.width / worldW, 0, 0, this.paper.height / worldH, 0, 0);
    drawTerrain(g, worldW, worldH, s.mapId);
    printRoutes(g, s.nodes.filter(n => !n.satellite), worldW, worldH, s.mapId);
    const names = terrainNames[s.mapId];
    if (names) {
      const landLabel = (name, x, y, angle) => {
        g.save();
        g.translate(x * worldW, y * worldH);
        g.rotate(angle);
        g.font = 'italic ' + Math.round(12 * this.tacticalDensity / REFERENCE_PIXELS_PER_UNIT) + 'px serif';
        g.textAlign = 'center';
        g.fillStyle = '#b3c2a682';
        g.fillText(name, 0, 0);
        g.restore();
      };
      landLabel(names[0], 0.24, 0.14, -0.13);
      landLabel(names[1], 0.54, 0.8, -0.45);
    }
    return true;
  }

  render(artTime, tick, before, after, blend = 1, finishElapsed = 0) {
    after ??= this.session().state;
    before ??= after;
    tick ??= after.tick;
    const s = blend >= 1 ? after : before;
    if (!this.background(s)) return;
    if (tick === 0 && !s.fleets.length) this.orbitOffset = artTime / TICK_MS;
    const c = this.c,
      scale = this.size();
    this.zoomChanged = this.lastDrawSize !== scale;
    this.lastDrawSize = scale;
    c.clearRect(0, 0, this.w, this.h);
    if (this.placing || this.showTerritory) this.drawTerritory(this.placing ? this.session().state : s);
    this.drawRanges(s, tick);
    if (this.drag?.moved) this.drawOrder(this.session().state);
    // Cull by the whole label/ring footprint; a site just beyond an edge can
    // still have orbiting troops or a siege readout inside the viewport.
    const margin = 90 * scale;
    const visible = s.nodes.filter((n) => {
      const p = this.point(n);
      return p.x >= -margin && p.x <= this.w + margin && p.y >= -margin && p.y <= this.h + margin;
    });
    for (const n of visible) {
      if (n.capturedAt != null) {
        const age = (tick - n.capturedAt) * TICK_MS + finishElapsed;
        if (age >= 0 && age < CAPTURE_PULSE_MS)
          this.drawCapturePulse(n, scale, age / CAPTURE_PULSE_MS);
      }
      const previous = before.nodes[n.id] ?? n, next = after.nodes[n.id] ?? n;
      const remaining = blend >= 1 ? 1 - next.capture : mix(
        1 - previous.capture, previous.owner === next.owner ? 1 - next.capture : 0, blend,
      );
      const wall = n.wallHP == null ? null : mix(previous.wallHP ?? n.wallHP, next.wallHP ?? n.wallHP, blend);
      this.drawSite(n, scale, remaining, wall, s.shots, tick);
    }
    // A remote command can begin between snapshots. Release its actual soldiers
    // from their previous orbits at the recorded launch instead of snapping the column ahead.
    const newOrders =
      s === after
        ? []
        : after.fleets.filter(
            (f) =>
              f.start >= before.tick &&
              f.start <= tick &&
              !before.fleets.some((old) => old.id === f.id),
          );
    const released = newOrders.length
      ? new Set(newOrders.flatMap((f) => f.units.map((u) => u.id)))
      : null;
    for (const n of visible) this.drawGarrison(n, tick, scale, released);
    // Between network snapshots a column may still contain a confirmed casualty.
    const fallen = new Set(after.shots.filter(shot => shot.lethal && shot.impact <= tick).map(shot => shot.unitId));
    const tracks = s === after ? null : marchTransitions(before, after);
    for (const fleet of newOrders) this.drawFleet(after, fleet, tick, scale, fallen, tracks);
    // A soldier may have arrived and already left again between two reports.
    const hidden = released ? new Set([...fallen,...released]) : fallen;
    for (const fleet of s.fleets) this.drawFleet(s, fleet, tick, scale, hidden, tracks);
    for (const n of s.nodes) {
      if ((this.session().spectator || n.owner === this.session().controlledPlayer) && n.missileTarget !== null)
        this.reticle(s.nodes[n.missileTarget], colors[n.owner], scale);
    }
    const aimAt = this.aimTarget ?? this.aimHover;
    if (this.aim != null && s.nodes[aimAt] && s.nodes[this.aim]) {
      const base = s.nodes[this.aim], weapon = buildingSpec(base,s).strategic;
      const check = weapon ? strategicLaunchRestriction : missileRestriction;
      const tint = check(s,this.session().controlledPlayer,this.aim,aimAt) ? '#ff977e' : '#f4e4a0';
      if (weapon) {
        const p = this.point(s.nodes[aimAt]);
        c.save();
        c.beginPath(); c.arc(p.x,p.y,weapon.radius*this.pixelsPerUnit,0,tau);
        c.fillStyle=tint+'12'; c.fill();
        c.strokeStyle=tint+'ba'; c.lineWidth=1.4; c.setLineDash([8,5]); c.stroke();
        c.restore();
      }
      this.reticle(s.nodes[aimAt],tint,scale);
    }
    const shotIds = new Set();
    for (const state of before === after ? [after] : [after, before]) {
      for (const m of state.missiles) {
        if (shotIds.has(m.id)) continue;
        shotIds.add(m.id);
        if ((!m.cancelled || tick < m.interceptedAt) && tick >= m.start && tick < m.until) this.drawMissile(state, m, tick, scale);
      }
      for (const q of state.interceptors) {
        if (shotIds.has(q.id)) continue;
        shotIds.add(q.id);
        if (tick >= q.start) this.drawInterceptor(q, tick, scale);
      }
      for (const shot of state.shots) {
        if (!shotIds.has(shot.id) && tick >= shot.start && tick < shot.until) {
          this.drawShot(state.nodes[shot.node], shot, tick, scale, state, fallen, tracks);
          shotIds.add(shot.id);
        }
      }
    }
    for (const n of visible)
      this.drawReadout(n, before.nodes[n.id] ?? n, after.nodes[n.id] ?? n, blend, scale, s.players);
  }

  drawRanges(s, tick) {
    const c = this.c;
    for (const n of s.nodes) {
      const spec = buildingSpec(n, s), aim = this.aim === n.id && spec.missile;
      if (spec.field && n.owner != null && (n.fieldEnabled !== false || this.inspected === n.id)) {
        const p = this.point(n), r = spec.field.range*this.pixelsPerUnit;
        if (p.x+r < 0 || p.x-r > this.w || p.y+r < 0 || p.y-r > this.h) continue;
        const tint = colors[n.owner], selected = this.inspected === n.id;
        c.save();
        c.beginPath(); c.arc(p.x,p.y,r,0,tau);
        if (n.fieldActive || selected) {
          c.fillStyle = tint + (n.fieldActive ? '0e' : '06'); c.fill();
        }
        c.strokeStyle = tint + (n.fieldActive ? '76' : selected ? '54' : '29');
        c.lineWidth = n.fieldActive ? 1.5 : 1;
        if (n.fieldActive && !this.reducedMotion?.matches) c.lineDashOffset = -(tick % 45) / 5;
        c.setLineDash([3,6]); c.stroke(); c.restore();
      }
      const flash = n.lastIntercept === null ? 0 : clamp(1 - (tick - n.lastIntercept) / 12);
      const weapon = spec.shield ?? spec.intercept;
      const inspecting = this.inspected === n.id && weapon;
      if (!aim && !inspecting && !(flash && weapon)) continue;
      const range = aim ? spec.missile.range : weapon.range, p = this.point(n);
      c.save();
      c.beginPath();
      c.arc(p.x, p.y, range * this.pixelsPerUnit, 0, tau);
      c.fillStyle = c.strokeStyle = colors[n.owner] || neutral;
      c.globalAlpha = aim ? 0.09 : 0.18 * flash;
      c.fill();
      c.globalAlpha = aim ? 0.85 : Math.max(inspecting ? 0.45 : 0, 0.7 * flash);
      c.lineWidth = aim ? 1.7 : 2;
      if (aim) c.setLineDash([8, 5]);
      c.stroke();
      c.restore();
    }
  }

  reticle(n, color, scale) {
    const c = this.c, p = this.point(n), r = (radius(n) + 17) * scale;
    c.save();
    c.translate(p.x, p.y);
    c.strokeStyle = color;
    c.lineWidth = 2;
    for (let i = 0; i < 4; i++) {
      c.rotate(tau / 4);
      c.beginPath();
      c.arc(0, 0, r, -0.22, 0.22);
      c.moveTo(r - 4, 0);
      c.lineTo(r + 5, 0);
      c.stroke();
    }
    c.restore();
  }

  drawMissile(s, m, tick, scale) {
    const b = this.point(s.nodes[m.to]);
    const strategic = m.kind === 'strategic';
    if (tick < m.impact) {
      const a = this.point(s.nodes[m.from]);
      const t = clamp((tick - m.start) / (m.impact - m.start));
      if (strategic) drawStrategicFlight(this.c,a,b,t,scale,colors[m.player],this.reducedMotion.matches);
      else drawMissileFlight(this.c, a, b, t, scale, colors[m.player]);
    } else {
      const reach = strategic ? m.blastRadius*this.pixelsPerUnit : 0;
      const margin = Math.max(90 * scale,reach);
      if (b.x < -margin || b.x > this.w + margin || b.y < -margin || b.y > this.h + margin) return;
      const t = clamp((tick - m.impact) / (m.until - m.impact));
      if (strategic) drawStrategicImpact(this.c,b,t,reach,scale,colors[m.player],m.id,this.reducedMotion.matches);
      else drawMissileImpact(this.c, b, t, scale, colors[m.player], m.id, this.reducedMotion.matches);
    }
  }

  drawInterceptor(q, tick, scale) {
    const age = q.ended === null ? 0 : Math.max(0, tick - q.ended);
    if (age >= 6) return;
    const trail = q.trail;
    const points = trail.filter(p => p.tick <= tick && p.tick >= tick - 4 - age);
    const next = trail.find(p => p.tick > tick), last = points.at(-1);
    if (next && last) {
      const t = (tick - last.tick) / (next.tick - last.tick);
      points.push({ x: mix(last.x,next.x,t), y: mix(last.y,next.y,t) });
    }
    if (!points.length) return;
    const c = this.c, head = this.point(points.at(-1));
    c.save();
    c.lineCap = 'round';
    const alpha = 1 - age / 6;
    c.lineWidth = 2.8 * scale;
    c.strokeStyle = colors[q.player];
    for (let i = 1; i < points.length; i++) {
      const a = this.point(points[i-1]), b = this.point(points[i]);
      c.globalAlpha = alpha * i / points.length;
      c.beginPath(); c.moveTo(a.x,a.y); c.lineTo(b.x,b.y); c.stroke();
    }
    c.globalAlpha = alpha;
    c.translate(head.x,head.y);
    c.fillStyle = '#efffff';
    c.beginPath(); c.arc(0,0,2.6 * scale,0,tau); c.fill();
    if (q.hit && tick >= q.ended) {
      arc(c,(4 + 3 * age) * scale,0,tau,colors[q.player],2 * scale);
      for (let i = 0; i < 6; i++) {
        c.rotate(tau/6);
        c.fillRect((5 + age*2)*scale,-scale,4*scale,2*scale);
      }
    }
    c.restore();
  }

  drawOrder(s) {
    const c = this.c;
    const p = this.point(s.nodes[this.drag.from]);
    const id = this.dropTarget(this.drag.x, this.drag.y);
    const blocked = id !== null && routeBlocker(s.mapId, s.nodes[this.drag.from], s.nodes[id]);
    const end = id === null ? this.drag : this.point(s.nodes[id]);
    c.save();
    c.beginPath();
    c.moveTo(p.x, p.y);
    c.lineTo(end.x, end.y);
    c.setLineDash([6, 5]);
    c.strokeStyle = blocked ? '#f39983' : colors[this.session().controlledPlayer];
    c.lineWidth = 1.6;
    c.stroke();
    if (id !== null) {
      c.translate(end.x, end.y);
      c.setLineDash([]);
      const r = (radius(s.nodes[id]) + 23) * this.size();
      arc(c, r, 0, tau, '#20352b', 5);
      arc(c, r, 0, tau, blocked ? '#f39983' : '#fff0ac', 2.6);
      {
        const player = this.session().controlledPlayer;
        const from = s.nodes[this.drag.from];
        const {count,cost} = dispatchQuote(s,player,from,s.nodes[id],this.drag.percent ?? 50);
        // Dispatch takes the first count soldiers from this garrison, in order.
        const {drilled,breakthrough} = trainingCounts(from.units[player],count);
        const label = blocked ? blocked + '阻挡' : count + ' 兵' + (drilled ? ' · 精训 ' + drilled : '') +
          (breakthrough ? ' · 突破 ' + breakthrough : '') +
          ' · ' + cost + ' 金' + (s.players[player].gold < cost ? ' · 不足' : '');
        c.fillStyle = '#ffd5bc';
        c.font = 'bold 13px sans-serif';
        c.textAlign = 'center';
        c.strokeStyle = '#1b3026'; c.lineWidth = 4;
        const margin = c.measureText(label).width / 2 + 4;
        const x = Math.max(margin, Math.min(this.w - margin, end.x)) - end.x;
        const y = Math.max(16 - end.y, -r - 6);
        c.strokeText(label, x, y);
        c.fillText(label, x, y);
      }
    }
    c.restore();
  }

  drawSite(n, scale, remaining, wall, shots, tick) {
    const c = this.c,
      p = this.point(n),
      r = radius(n);
    const color = colors[n.owner] || neutral;
    c.save();
    c.translate(p.x, p.y);
    c.scale(scale, scale);
    if (n.owner !== null) {
      const halo = c.createRadialGradient(0, 0, r * 0.65, 0, 0, r * 2.5);
      halo.addColorStop(0, color + '35');
      halo.addColorStop(1, color + '00');
      c.fillStyle = halo;
      c.fillRect(-r * 2.5, -r * 2.5, r * 5, r * 5);
    }
    c.beginPath();
    c.arc(0, 0, r, 0, tau);
    c.fillStyle = ['#253e32', '#49372d', '#47402c', '#3b3247', '#293e4d', '#4b3240'][n.owner] ?? '#293a2e';
    c.fill();
    arc(c, r + 1, 0, tau, '#16281ed9', 3.8);
    arc(c, r + 1, north, north + tau * clamp(remaining), color, 2.4);
    if (this.drag?.moved && n.id === this.drag.from) {
      for (let j = 0; j < 4; j++) {
        const a = (j * tau) / 4 + 0.59;
        arc(c, r + 17, a, a + 0.36, color, 1.6);
      }
    }
    const d = n.building ? r * 1.95 : r * 1.7;
    const im = buildingImage(n.owner, n.building || 'empty', n.level, d * scale * this.canvas.width / this.w);
    if (im) c.drawImage(im, -d / 2, -d * 0.55, d, d);
    if (wall != null) {
      const end = north + tau * clamp(wall / wallMaxHP(n));
      arc(c, r - 3.6, 0, tau, '#0e201bcc', 3.7);
      arc(c, r - 3.6, north, end, '#bba981', 2.3);
      const spacing = tau / Math.round(r * .85);
      for (let a = north; a < end; a += spacing)
        arc(c, r - 3.6, a, Math.min(end, a + spacing * .55), '#f0ddb1', 3.7);
    }
    for (let slot = 0; slot < n.turretReady.length; slot++) {
      const mount = turretOffset(n, slot, 1);
      const fired = shots.findLast(shot => shot.node === n.id && shot.slot === slot && shot.player === n.owner && shot.start <= tick);
      const enemy = fired && orbit(n, fired.unitId, fired.impact, 1, fired.orbitDelay);
      const aim = enemy ? Math.atan2(enemy.y - mount.y, enemy.x - mount.x) : mount.angle;
      drawTurret(c, mount, color, aim, fired ? Math.max(0, 1 - (tick - fired.start) / 3) * 1.8 : 0);
    }
    c.restore();
  }

  drawGarrison(n, tick, size, released) {
    const c = this.c,
      center = this.point(n),
      diameter = 10 * size;
    const sx = this.canvas.width / this.w, sy = this.canvas.height / this.h;
    let raster;
    if (!this.zoomChanged && diameter * Math.max(sx, sy) <= 12 && n.troops.some(count => count >= 70)) {
      raster = this.garrisonRaster ??= new SoldierRaster();
      // Include the outermost orbit lane and the full sprite.
      const reach = (radius(n) + 20) * size;
      raster.begin(center.x - reach, center.y - reach, center.x + reach, center.y + reach, diameter, sx, sy);
    }
    for (let faction = 0; faction < n.units.length; faction++) {
      if (!n.units[faction].length) continue;
      for (const u of n.units[faction]) {
        if (released?.has(u.id)) continue;
        const offset = orbit(n, u.id, tick, size, u.orbitDelay);
        if (this.orbitOffset && tick < 5) {
          const idle = orbit(n, u.id, tick + this.orbitOffset, size, u.orbitDelay);
          offset.x = mix(idle.x, offset.x, tick / 5);
          offset.y = mix(idle.y, offset.y, tick / 5);
        }
        if (raster) {
          raster.add(soldierImage(faction, u), center.x + offset.x, center.y + offset.y);
          continue;
        }
        c.drawImage(
          soldierImage(faction, u),
          center.x + offset.x - diameter / 2,
          center.y + offset.y - diameter / 2,
          diameter,
          diameter,
        );
      }
    }
    raster?.draw(c);
  }

  drawFleet(s, fleet, tick, size, fallen, tracks) {
    const from = s.nodes[fleet.from],
      to = s.nodes[fleet.to];
    const a = this.point(from),
      b = this.point(to);
    const margin = 70 * size;
    if (
      Math.max(a.x, b.x) < -margin ||
      Math.min(a.x, b.x) > this.w + margin ||
      Math.max(a.y, b.y) < -margin ||
      Math.min(a.y, b.y) > this.h + margin
    )
      return;
    const dx = b.x - a.x,
      dy = b.y - a.y,
      length = Math.hypot(dx, dy) || 1;
    const diameter = size * 11;
    const c = this.c;
    let raster;
    const sx = this.canvas.width / this.w, sy = this.canvas.height / this.h;
    if (!this.zoomChanged && diameter * Math.max(sx, sy) <= 12 && fleet.units.length >= 40) {
      const left = Math.min(a.x, b.x) - margin, top = Math.min(a.y, b.y) - margin;
      const right = Math.max(a.x, b.x) + margin, bottom = Math.max(a.y, b.y) + margin;
      const area = (right - left) * (bottom - top) * sx * sy;
      if (area <= Math.min(65536, 100 * fleet.units.length)) {
        raster = this.columnRaster ??= new SoldierRaster();
        raster.begin(left, top, right, bottom, diameter, sx, sy);
      }
    }
    let markedX, markedY;
    c.beginPath();
    // Each soldier follows its simulation departure and arrival ticks. Offset
    // the center of each lane across the route to keep a formation legible.
    for (let i = 0; i < fleet.units.length; i++) {
      const unit = fleet.units[i],
        rank = fleet.ranks[i];
      if (fallen.has(unit.id)) continue;
      const point = displayedMarch(s, fleet, rank, unit, tick, tracks);
      const { elapsed, speed } = point;
      const { x, y } = this.point(point);
      const moving = elapsed > 0 && elapsed < fleet.duration;
      const slowed = moving && speed < 1 - 1e-9;
      if (moving) {
        const progress = elapsed / fleet.duration;
        const tail =
          Math.min(7 * size, (length / fleet.duration) * 0.8) * Math.sin(Math.PI * progress) *
          speed;
        c.moveTo(x - (dx / length) * tail, y - (dy / length) * tail);
        c.lineTo(x, y);
      }
      const sprite = soldierImage(fleet.player, unit, slowed);
      if (raster) raster.add(sprite, x, y);
      else c.drawImage(sprite, x - diameter / 2, y - diameter / 2, diameter, diameter);
      // Anchor the shared symbol above the formation so it leaves faction colors visible.
      // Each slowed soldier also carries the smaller mark in its cached sprite.
      if (slowed && (markedY === undefined || y < markedY) && x >= 0 && x <= this.w && y >= 0 && y <= this.h) {
        markedX = x;
        markedY = y;
      }
    }
    raster?.draw(c);
    c.strokeStyle = colors[fleet.player] + '63';
    c.lineWidth = 1.5 * size;
    c.stroke();
    if (markedX !== undefined) drawSlowMark(c, markedX, markedY, size);
  }

  drawCapturePulse(node, scale, progress) {
    const c = this.c, p = this.point(node);
    const color = colors[node.owner];
    const reach = radius(node) + 5 + 42 * (1 - (1 - progress) ** 2);
    c.save();
    c.translate(p.x, p.y);
    c.scale(scale, scale);
    c.globalAlpha = (1 - progress) ** 2;
    c.beginPath();
    c.arc(0, 0, reach, 0, tau);
    c.fillStyle = color + '45';
    c.fill();
    arc(c, reach, 0, tau, color, 3 - 1.5 * progress);
    c.restore();
  }

  drawReadout(n, previous, next, blend, scale, players) {
    const c = this.c,
      p = this.point(n),
      r = radius(n),
      color = colors[n.owner] || neutral;
    c.save();
    c.translate(p.x, p.y);
    c.scale(scale, scale);
    if (n.phase === 'battle') {
      const ring = r + 24;
      arc(c, ring, 0, tau, '#16281ed9', 4.6);
      let start = north;
      const committed = n.units.map((_, id) =>
        mix(
          previous.battleHP?.[id] ?? strength(previous.units[id]),
          next.battleHP?.[id] ?? previous.battleHP?.[id] ?? strength(next.units[id]),
          blend,
        ),
      );
      const total = committed.reduce((sum, hp) => sum + hp, 0);
      for (let id = 0; id < committed.length && total > 0; id++) {
        const hp = mix(strength(previous.units[id]), strength(next.units[id]), blend);
        const end = start + (tau * committed[id]) / total;
        // A faction keeps its sector of the ring as losses darken it. Equal forces
        // trading damage therefore show progress even when their balance stays equal.
        arc(c, ring, start + 0.015, end - 0.015, colors[id] + '47', 3.7);
        arc(
          c,
          ring,
          start + 0.015,
          Math.min(end, start + (tau * hp) / total) - 0.015,
          colors[id],
          3.7,
        );
        start = end;
      }
      if (!this.overviewDetail()) this.drawBattleCounts(n, players, -ring - 8);
    }
    if (this.overviewDetail()) {
      const label = n.capitalOf !== null || namedLandmarks.has(n.originalBuilding ?? n.building) || n.id === this.inspected
        ? n.name : n.resource ? RESOURCES[n.resource].mark : '';
      if (label) {
        // Label fixed landmarks at map scale even if their occupants rebuild them.
        c.setTransform(this.canvas.width / this.w, 0, 0, this.canvas.height / this.h, 0, 0);
        c.font = '600 ' + (this.h < 430 ? 9 : 10) + 'px sans-serif';
        c.textAlign = 'center';
        c.lineJoin = 'round';
        c.lineWidth = 2.5;
        c.strokeStyle = '#1a271f';
        const y = p.y + (r + 10) * scale + 9;
        c.strokeText(label, p.x, y);
        c.fillStyle = color;
        c.fillText(label, p.x, y);
      }
      c.restore();
      return;
    }
    const count = String(n.troops.reduce((a, b) => a + b, 0));
    c.font = 'bold 12px monospace';
    const width = Math.max(18, c.measureText(count).width + 8);
    c.textAlign = 'center';
    c.fillStyle = n.owner === null ? '#40513e' : color;
    c.beginPath();
    c.roundRect(-width / 2, r - 17, width, 14, 3);
    c.fill();
    c.fillStyle = n.owner === null ? '#e3ead7' : '#182a20';
    c.fillText(count, 0, r - 6);
    const textY = r + (n.phase !== 'idle' ? 36 : n.owner === null ? 24 : 31);
    c.font = (n.capitalOf !== null ? 'bold 15px' : '13px') + ' sans-serif';
    c.lineJoin = 'round';
    c.lineWidth = 4;
    c.strokeStyle = '#203128';
    const label = n.name + (n.resource ? ' · ' + RESOURCES[n.resource].mark : '') + (n.isolated ? ' · 孤立' : '');
    c.strokeText(label, 0, textY);
    c.fillStyle = n.owner === null ? '#d5dfca' : color;
    c.fillText(label, 0, textY);
    c.restore();
  }

  drawBattleCounts(node, players, y) {
    const c = this.c;
    c.font = 'bold 12px sans-serif';
    const groups = node.troops.flatMap((count, id) => {
      if (!count) return [];
      const tag = id === this.session().controlledPlayer && !this.session().spectator ? '我' : (FACTIONS[players[id].faction]?.[0] ?? String(id + 1));
      const label = tag + ' ' + count;
      return [{ id, label, width: c.measureText(label).width + 8 }];
    });
    const width = groups.reduce((sum, group) => sum + group.width, 0);
    let x = -width / 2;
    c.fillStyle = '#17291fec';
    c.beginPath();
    c.roundRect(x - 2, y - 12, width + 4, 16, 4);
    c.fill();
    c.textAlign = 'left';
    for (const group of groups) {
      c.fillStyle = colors[group.id];
      c.fillText(group.label, x + 4, y);
      x += group.width;
    }
  }

  drawShot(node, shot, tick, scale, state, fallen, tracks) {
    const c = this.c,
      center = this.point(node);
    let end = shot.end && this.point(shot.end);
    if (end && shot.hit && !shot.lethal && tick > shot.impact) {
      if (fallen.has(shot.unitId)) return;
      const fleet = state.fleets.find(f => f.id === shot.fleetId);
      const i = fleet?.units.findIndex(u => u.id === shot.unitId) ?? -1;
      if (i < 0) return;
      end = this.point(displayedMarch(state, fleet, fleet.ranks[i], fleet.units[i], tick, tracks));
    }
    const target = end ? { x: end.x - center.x, y: end.y - center.y }
      : orbit(node, shot.unitId, shot.impact, scale, shot.orbitDelay);
    const progress = clamp((tick - shot.start) / Math.max(1, shot.impact - shot.start));
    const muzzle = shot.slot === undefined ? { x: 0, y: 0 } : turretOffset(node, shot.slot, scale);
    if (shot.slot !== undefined) {
      const aim = Math.atan2(target.y - muzzle.y, target.x - muzzle.x);
      muzzle.x += 6 * scale * Math.cos(aim);
      muzzle.y += 6 * scale * Math.sin(aim);
    }
    const x = center.x + mix(muzzle.x, target.x, progress),
      y = center.y + mix(muzzle.y, target.y, progress);
    c.save();
    if (tick < shot.impact) {
      const tail = Math.max(0, progress - 0.24);
      c.beginPath();
      c.moveTo(center.x + mix(muzzle.x, target.x, tail), center.y + mix(muzzle.y, target.y, tail));
      c.lineTo(x, y);
      c.strokeStyle = end || shot.slot !== undefined ? colors[shot.player] : '#ffca78';
      c.lineWidth = Math.max(1.4, (end ? 2.8 : 1.7) * scale);
      c.stroke();
      c.fillStyle = '#fff2b6';
      c.beginPath();
      c.arc(x, y, Math.max(1.6, (end ? 3 : 2.2) * scale), 0, tau);
      c.fill();
    } else if (shot.hit !== false) {
      const fade = clamp((tick - shot.impact) / Math.max(1, shot.until - shot.impact));
      c.translate(x, y);
      c.globalAlpha = (1 - fade) ** 2;
      arc(c, (2 + 8 * fade) * scale, 0, tau, '#ffdc88', 1.65 * scale);
    }
    c.restore();
  }
}
