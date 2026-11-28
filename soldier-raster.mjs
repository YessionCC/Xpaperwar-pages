// Reuse the ordinary soldier sprites at the current zoom. Eight subpixel
// positions per axis keep the maximum displacement below 1/16 device pixel.
const PHASES = 8;

function sampleSprite(sprite, width, height) {
  const tileWidth = Math.ceil(width) + 1;
  const tileHeight = Math.ceil(height) + 1;
  const canvas = document.createElement('canvas');
  canvas.width = tileWidth * PHASES;
  canvas.height = tileHeight * PHASES;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  for (let y = 0; y < PHASES; y++) {
    for (let x = 0; x < PHASES; x++) {
      ctx.drawImage(sprite, x * tileWidth + x / PHASES, y * tileHeight + y / PHASES, width, height);
    }
  }

  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  for (let i = 0; i < pixels.length; i += 4) {
    const alpha = pixels[i + 3] / 255;
    pixels[i] *= alpha;
    pixels[i + 1] *= alpha;
    pixels[i + 2] *= alpha;
  }
  return { pixels, stride: canvas.width * 4, tileWidth, tileHeight };
}

// At atlas zoom dense formations cover few device pixels. Composite their
// sprites in the original order, then submit one bounded tile to the board.
export class SoldierRaster {
  constructor() {
    this.canvas = document.createElement('canvas');
    this.ctx = this.canvas.getContext('2d');
  }

  begin(left, top, right, bottom, diameter, sx, sy) {
    const width = diameter * sx, height = diameter * sy;
    if (width !== this.width || height !== this.height) {
      this.width = width;
      this.height = height;
      this.sprites = new WeakMap();
    }
    this.sx = sx;
    this.sy = sy;
    this.left = Math.floor(left * sx) - 2;
    this.top = Math.floor(top * sy) - 2;
    const w = Math.ceil(right * sx) - this.left + 2;
    const h = Math.ceil(bottom * sy) - this.top + 2;
    if (this.image?.width === w && this.image.height === h) {
      this.image.data.fill(0);
    } else {
      this.canvas.width = w;
      this.canvas.height = h;
      this.image = this.ctx.createImageData(w, h);
    }
  }

  add(sprite, x, y) {
    let sample = this.sprites.get(sprite);
    if (!sample) {
      sample = sampleSprite(sprite, this.width, this.height);
      this.sprites.set(sprite, sample);
    }
    const qx = Math.round((x * this.sx - this.left - this.width / 2) * PHASES);
    const qy = Math.round((y * this.sy - this.top - this.height / 2) * PHASES);
    const { pixels, stride, tileWidth, tileHeight } = sample;
    const source = (qy % PHASES) * tileHeight * stride + (qx % PHASES) * tileWidth * 4;
    const dest = (Math.floor(qy / PHASES) * this.image.width + Math.floor(qx / PHASES)) * 4;
    const out = this.image.data;
    for (let row = 0; row < tileHeight; row++) {
      let i = source + row * stride;
      let j = dest + row * this.image.width * 4;
      for (let col = 0; col < tileWidth; col++, i += 4, j += 4) {
        const alpha = pixels[i + 3];
        if (!alpha) continue;
        const keep = (255 - alpha) / 255;
        out[j] = pixels[i] + out[j] * keep;
        out[j + 1] = pixels[i + 1] + out[j + 1] * keep;
        out[j + 2] = pixels[i + 2] + out[j + 2] * keep;
        out[j + 3] = alpha + out[j + 3] * keep;
      }
    }
  }

  draw(ctx) {
    // Canvas ImageData takes straight alpha. Keep premultiplied colors until
    // all overlapping soldiers in this formation have been composited.
    const pixels = this.image.data;
    for (let i = 0; i < pixels.length; i += 4) {
      const alpha = pixels[i + 3];
      if (!alpha || alpha === 255) continue;
      const scale = 255 / alpha;
      pixels[i] *= scale;
      pixels[i + 1] *= scale;
      pixels[i + 2] *= scale;
    }
    this.ctx.putImageData(this.image, 0, 0);
    ctx.drawImage(this.canvas, this.left / this.sx, this.top / this.sy,
      this.image.width / this.sx, this.image.height / this.sy);
  }
}
