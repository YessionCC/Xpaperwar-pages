import { TICK_MS } from './core/game.mjs';

// Local battle state is a tree of plain records, arrays and scalar values.
// Copy mutable children while keeping the efficient shallow copy for soldier records.
function copyLocalFrame(value) {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(copyLocalFrame);
  const copy = { ...value };
  for (const key in copy) {
    const field = copy[key];
    if (field !== null && typeof field === 'object') copy[key] = copyLocalFrame(field);
  }
  return copy;
}

// Keep confirmed impact effects in display snapshots after the simulation discards the round.
const MISSILE_AFTERGLOW_TICKS = 12;
function withImpactEffects(state, previous) {
  if (!state.missiles?.length && !previous?.missiles?.length) return state;
  const missiles = (state.missiles ?? []).map(m => ({ ...m, until: Math.max(m.until ?? 0,m.impact + MISSILE_AFTERGLOW_TICKS) }));
  const present = new Set(missiles.map(m => m.id));
  for (const m of previous?.missiles ?? []) {
    if (!m.cancelled && m.impact <= previous.tick && state.tick < m.until && !present.has(m.id))
      missiles.push(m);
  }
  return { ...state, missiles };
}

// Keep immutable simulation snapshots. The display clock runs every animation frame;
// it never advances combat, predicts casualties, or moves past a confirmed snapshot.
export class Playback {
  constructor() {
    this.frames = [];
    this.position = null;
    this.buffering = true;
  }
  pushLocal(state) {
    // At an exact tick boundary sample() can also reference the preceding tick.
    this.push(copyLocalFrame(state), 3);
  }
  push(state, capacity = 12) {
    const last = this.frames.at(-1);
    if (last && last.tick > state.tick) return;
    // After a disconnection the missing battle cannot be reconstructed from two endpoints.
    // Resume on the new confirmed state and rebuild the short interpolation window.
    if (last && state.tick - last.tick > 12) {
      this.frames.length = 0;
      this.position = state.tick;
      this.buffering = true;
    }
    state = withImpactEffects(state, this.frames.at(-1));
    if (last?.tick === state.tick) this.frames.pop();
    this.frames.push(state);
    if (this.frames.length > capacity) this.frames.splice(0, this.frames.length - capacity);
  }
  sample(tick) {
    const first = this.frames[0],
      latest = this.frames.at(-1);
    tick = Math.max(first.tick, Math.min(latest.tick, tick));
    const index = this.frames.findIndex((f) => f.tick >= tick);
    const next = this.frames[index],
      previous = this.frames[Math.max(0, index - 1)];
    const blend =
      next.tick === previous.tick ? 1 : (tick - previous.tick) / (next.tick - previous.tick);
    return { tick, previous, next, blend };
  }
  online(elapsed) {
    const latest = this.frames.at(-1),
      first = this.frames[0];
    this.position = Math.max(this.position ?? first.tick, first.tick);
    const buffered = latest.tick - this.position;
    // Playout holds a few ticks for network jitter. A stalled connection rebuffers once.
    if (buffered >= 3 || latest.winner !== null) this.buffering = false;
    if (!this.buffering) {
      const speed = Math.max(0.86, Math.min(1.25, 1 + (buffered - 3.5) * 0.06));
      this.position = Math.min(latest.tick, this.position + (elapsed / TICK_MS) * speed);
      if (this.position === latest.tick && latest.winner === null) this.buffering = true;
    }
    return this.sample(this.position);
  }
}
