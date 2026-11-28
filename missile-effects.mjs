import { missileLift } from './core/air-defense.mjs';
import { REFERENCE_PIXELS_PER_UNIT } from './core/ranged.mjs';
// Paint in local map coordinates. Every phase is derived from the playback clock,
// including particle positions, so pausing or replaying a snapshot freezes the effect.
const circle = 2 * Math.PI;
const clamp = value => Math.max(0, Math.min(1, value));
const easeOut = t => 1 - (1 - t) ** 3;
const stamps = new Map();

function glow(c, key, x, y, radius, stops) {
  if (radius <= 0) return;
  if (!stamps.has(key)) {
    const img = document.createElement('canvas');
    img.width = img.height = 96;
    const ctx = img.getContext('2d');
    const g = ctx.createRadialGradient(48, 48, 0, 48, 48, 48);
    for (const [position, color] of stops) g.addColorStop(position, color);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 96, 96);
    stamps.set(key, img);
  }
  c.drawImage(stamps.get(key), x - radius, y - radius, 2 * radius, 2 * radius);
}

const fire = [[0, '#ffffdf'], [0.16, '#fff5b9'], [0.37, '#ffc367ec'],
  [0.61, '#ff78359c'], [0.83, '#df482b35'], [1, '#d1401600']];
const dust = [[0, '#575749c4'], [0.45, '#757163a6'], [0.8, '#9c907645'], [1, '#b6a78d00']];

export function drawStrategicFlight(c, a, b, t, scale, color, reducedMotion) {
  const dx = b.x-a.x, dy = b.y-a.y, length = Math.hypot(dx,dy);
  const lift = Math.min(108 * scale, length * .26);
  const x = u => a.x + dx * u;
  const y = u => a.y + dy * u - 4 * lift * u * (1-u);
  const tail = Math.max(0,t-Math.min(.32,235 * scale / Math.max(length,1)));
  const ink = Math.max(.92,scale*1.18);
  c.save();
  c.lineCap = 'round';
  // A quadratic segment follows the same arc as the nose, even over long routes.
  function plume(start,width,stops) {
    if (start >= t) return;
    const middle = (start+t)/2;
    const paint = c.createLinearGradient(x(start),y(start),x(t),y(t));
    for (const [at,tint] of stops) paint.addColorStop(at,tint);
    c.strokeStyle=paint; c.lineWidth=width*ink;
    c.beginPath();
    c.moveTo(x(start),y(start));
    c.quadraticCurveTo(x(middle),2*y(middle)-(y(start)+y(t))*.5,x(t),y(t));
    c.stroke();
  }
  plume(tail,8,[[0,color+'00'],[.56,color+'21'],[1,color+'a3']]);
  plume(tail+(t-tail)*.12,3,[[0,color+'00'],[.68,color+'ab'],[1,'#ffebba']]);
  c.translate(x(t),y(t));
  c.rotate(Math.atan2(dy-4*lift*(1-2*t),dx));
  c.scale(ink,ink);
  c.globalAlpha = .9;
  glow(c,'strategic-plume-'+color,-12,0,20,[[0,'#fff9d1'],[.26,color],[.6,color+'65'],[1,color+'00']]);
  const flame = reducedMotion ? 20 : 20+4*Math.sin(t*107);
  c.fillStyle = '#fff2b5';
  c.beginPath(); c.moveTo(-9,-2.8); c.lineTo(-flame,0); c.lineTo(-9,2.8); c.fill();
  c.globalAlpha = 1;
  c.fillStyle = color;
  c.strokeStyle = '#152524';
  c.lineWidth = 1.3;
  c.beginPath();
  c.moveTo(16,0); c.lineTo(6,-3.5); c.lineTo(-5,-3.6); c.lineTo(-12,-7);
  c.lineTo(-10,-2.3); c.lineTo(-10,2.3); c.lineTo(-12,7); c.lineTo(-5,3.6);
  c.lineTo(6,3.5); c.closePath(); c.fill(); c.stroke();
  c.strokeStyle = '#fff6ce';
  c.beginPath(); c.moveTo(-4,-2.6); c.lineTo(5,-2.6); c.lineTo(12,-.6); c.stroke();
  c.restore();
}

export function drawStrategicImpact(c, center, t, reach, scale, color, id, reducedMotion) {
  const wave = easeOut(clamp(t/.70)), angle = id * 2.399963;
  c.save();
  c.translate(center.x,center.y);
  const radius = Math.max(1,reach * wave);
  if (t < .7) {
    c.globalAlpha = (1-t/.7)**1.25 * (reducedMotion ? .42 : .87);
    const wash = [[0,color+'00'],[.63,color+'0a'],[.91,color+'2b'],[.97,color+'50'],[1,color+'00']];
    glow(c,'strategic-front-'+color,0,0,radius,wash);
    c.strokeStyle=color;
    c.lineWidth=Math.max(1,(5-3*wave)*scale);
    c.beginPath(); c.arc(0,0,radius,0,circle); c.stroke();
    c.strokeStyle='#fff0bf';
    c.lineWidth=Math.max(.7,1.6 * scale);
    c.beginPath(); c.arc(0,0,radius*.94,0,circle); c.stroke();
  }
  if (!reducedMotion) {
    const progress = easeOut(t);
    for (let i=0;i<16;i++) {
      const a = angle+i*2.399963;
      const distance = reach*(.16+(i*13%31)/90)*progress;
      const r = Math.min(48*scale,reach*.18) * (.45+.85*progress);
      c.globalAlpha = Math.sin(Math.PI*t)*(.74-.016*i);
      glow(c,'dust',Math.cos(a)*distance,Math.sin(a)*distance-16*scale*t,r,dust);
    }
    if (t < .56) {
      const age=t/.56, bloom=Math.sin(Math.PI*age);
      for (let i=0;i<8;i++) {
        const a=angle+i*2.399963, spread=reach*(.07+(i*7%13)/100)*easeOut(age);
        const size=Math.min(reach*.24,75*scale)*bloom;
        c.globalAlpha=bloom*(1-age)*.9;
        glow(c,'fire',Math.cos(a)*spread,Math.sin(a)*spread-10*scale*age,size,fire);
      }
    }
    if (t<.56) {
      const spark = t/.56;
      c.globalAlpha = (1-spark)**1.35;
      c.strokeStyle = '#ffe4a5';
      c.lineWidth = Math.max(.8,1.7*scale);
      c.beginPath();
      for (let i=0;i<24;i++) {
        const a=angle+i*2.399963, dist=reach*(.24+(i*17%40)/100)*easeOut(spark);
        const trail=(1-spark)*12*scale, fall=20*scale*spark*spark;
        c.moveTo(Math.cos(a)*(dist-trail),Math.sin(a)*(dist-trail)+fall);
        c.lineTo(Math.cos(a)*dist,Math.sin(a)*dist+fall);
      }
      c.stroke();
    }
  }
  c.restore();
  // The ordinary impact provides a familiar hot core inside the wider blast.
  drawMissileImpact(c,center,clamp(t*1.2),scale*(reducedMotion ? 1 : 1.35),color,id,reducedMotion);
}

// A separate sharp nose helps distinguish the missile from the orbiting soldiers.
export function drawMissileFlight(c, a, b, t, scale, color) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const pixels = REFERENCE_PIXELS_PER_UNIT * scale;
  const lift = missileLift(Math.hypot(dx, dy) / pixels) * pixels;
  const x = u => a.x + dx * u;
  const y = u => a.y + dy * u - 4 * u * (1 - u) * lift;
  const tail = Math.max(0, t - 0.22);
  c.save();
  c.lineCap = 'round';
  for (let i = 0; i < 6; i++) {
    const u = tail + (t - tail) * i / 6, v = tail + (t - tail) * (i + 1) / 6;
    c.globalAlpha = 0.16 + i * 0.125;
    c.strokeStyle = i < 3 ? color : '#ffb954';
    c.lineWidth = (1.3 + i * 0.62) * scale;
    c.beginPath();
    c.moveTo(x(u), y(u));
    c.lineTo(x(v), y(v));
    c.stroke();
  }
  c.globalAlpha = 1;
  c.translate(x(t), y(t));
  c.rotate(Math.atan2(dy - 4 * lift * (1 - 2 * t), dx));
  c.scale(scale, scale);
  glow(c, 'fire', -5, 0, 12, fire);
  c.fillStyle = '#fff5ca';
  c.beginPath();
  c.moveTo(6, 0);
  c.lineTo(-4, -2.5);
  c.lineTo(-3, 2.5);
  c.closePath();
  c.fill();
  c.restore();
}

export function drawMissileImpact(c, center, t, scale, color, id, reducedMotion) {
  const phase = (id * 2.399963) % circle;
  c.save();
  c.translate(center.x, center.y);
  c.scale(scale, scale);
  const wave = clamp(t / 0.64);
  const reach = reducedMotion ? 48 : 80;

  // The pressure front expands quickly and sheds its bright rim before the dust settles.
  if (wave < 1) {
    const radius = 7 + reach * easeOut(wave);
    c.globalAlpha = (1 - wave) ** 1.3;
    c.beginPath();
    c.arc(0, 0, radius, 0, circle);
    c.strokeStyle = color;
    c.lineWidth = 5 * (1 - wave) + 1;
    c.stroke();
    c.beginPath();
    c.arc(0, 0, radius + 2, 0, circle);
    c.strokeStyle = '#fff1c9';
    c.lineWidth = 1.4;
    c.stroke();
  }

  if (!reducedMotion) {
    const drift = easeOut(t);
    for (let i = 0; i < 9; i++) {
      const a = phase + i * 2.399963;
      const spread = (17 + (i * 7 % 19)) * drift;
      const size = (10 + (i % 4) * 2) * (0.45 + drift);
      c.globalAlpha = 0.70 * clamp(t * 9) * (1 - t) ** 1.5;
      glow(c, 'dust', Math.cos(a) * spread, Math.sin(a) * spread * 0.8 - 15 * t, size, dust);
    }
    const sparks = clamp(t / 0.68);
    if (sparks < 1) {
      c.globalAlpha = (1 - sparks) ** 1.3;
      c.strokeStyle = '#ffd080';
      c.lineWidth = 1.8;
      c.beginPath();
      for (let i = 0; i < 14; i++) {
        const a = phase + i * 2.399963;
        const r = 4 + (34 + i * 19 % 43) * easeOut(sparks);
        const length = 2 + 9 * (1 - sparks);
        const fall = 14 * sparks ** 2;
        c.moveTo(Math.cos(a) * (r - length), Math.sin(a) * (r - length) + fall);
        c.lineTo(Math.cos(a) * r, Math.sin(a) * r + fall);
      }
      c.stroke();
    }
  }

  // A few overlapping fire lobes break up the outline before the smoke takes over.
  c.globalCompositeOperation = 'lighter';
  if (!reducedMotion && t < 0.36) {
    for (let i = 0; i < 5; i++) {
      const age = clamp((t - i * 0.014) / 0.29);
      if (age <= 0 || age >= 1) continue;
      const a = phase + i * 2.399963;
      const distance = (12 + i * 3) * easeOut(age);
      c.globalAlpha = 0.77 * Math.sin(Math.PI * age) * (1 - age);
      glow(c, 'fire', Math.cos(a) * distance, Math.sin(a) * distance - 5 * age,
        9 + 14 * Math.sin(Math.PI * age), fire);
    }
  }
  const burn = clamp(t / 0.42);
  if (burn < 1) {
    c.globalAlpha = (1 - burn) ** 1.4 * (reducedMotion ? 0.6 : 1);
    glow(c, 'fire', 0, 0, 22 + 39 * Math.sin(Math.PI * burn), fire);
  }
  c.restore();
}
