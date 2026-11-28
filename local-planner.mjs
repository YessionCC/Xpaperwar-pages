import { aiTurn } from './core/ai.mjs';
import { MAPS } from './core/maps.mjs';

// Think ahead one tick while the main thread draws and accepts input. A command
// at the same tick replaces its display snapshot and invalidates the old plan.
export class LocalPlanner {
  reset() {
    this.worker?.terminate();
    this.worker = this.job = null;
    this.session = null;
  }

  prepare(session, snapshot) {
    if (this.session !== session) {
      this.reset();
      this.session = session;
      this.background = MAPS.find(m => m.id === session.state.mapId)?.nodes.length >= 60;
    }
    if (!this.background || this.disabled || session.originalState || typeof Worker === 'undefined') return true;
    if (this.job?.snapshot === snapshot) return !!this.job.orders;
    // Coalesce rapid player commands instead of backlogging obsolete snapshots.
    if (this.job && !this.job.orders) return false;
    const job = this.job = { snapshot };
    const { state, bots, difficulty, seatLevels } = session;
    if (!bots.some(id => aiTurn(state, id, seatLevels?.[id] ?? difficulty))) {
      job.orders = [];
      return true;
    }
    const fallback = () => { this.reset(); this.disabled = true; };
    try {
      this.worker ??= new Worker(new URL('./ai-worker.mjs', import.meta.url), { type: 'module' });
      const worker = this.worker;
      worker.onmessage = e => { job.orders = e.data; };
      worker.onerror = worker.onmessageerror = () => { if (this.worker === worker) fallback(); };
      this.worker.postMessage({ state, bots, difficulty, seatLevels });
    } catch {
      fallback();
      return true;
    }
    return false;
  }
}
