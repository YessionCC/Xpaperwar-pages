import { DRAW, PROTOCOL_VERSION } from './rules.mjs';

// Commands are idempotent within a seat. Keep exactly one request in flight
// so a retry cannot overtake the next dispatch.
export async function request(url, options = {}) {
  const controller = new AbortController(),
    timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(url, { ...options, signal: controller.signal, cache: 'no-store' });
    const data = await res.json();
    if (!res.ok)
      throw Object.assign(new Error(data.error || '房间请求失败'), { status: res.status });
    return data;
  } finally {
    clearTimeout(timeout);
  }
}
export const matchmaker = {
  enter(mode, mapId, code = '', factions) {
    return request('/api/rooms', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode, mapId, code, factions }),
    });
  },
};
function localView(state, player) {
  if (!player) return state;
  // Preserve faction identity in player.faction while rendering this seat in slot zero.
  const order = [player, ...state.players.map((p) => p.id).filter((id) => id !== player)];
  const slots = new Map(order.map((id, slot) => [id, slot]));
  const local = (id) => (id === null ? null : slots.get(id));
  const reorder = (values) => order.map((id) => values[id]);
  return {
    ...state,
    winner: state.winner === DRAW ? DRAW : local(state.winner),
    players: reorder(state.players).map((p, id) => ({ ...p, id })),
    nodes: state.nodes.map((n) => ({
      ...n,
      owner: local(n.owner),
      capitalOf: local(n.capitalOf),
      claimant: local(n.claimant),
      abandonedBy: local(n.abandonedBy ?? null),
      troops: reorder(n.troops),
      units: reorder(n.units),
      blastBalance: n.blastBalance && reorder(n.blastBalance),
      battleHP: n.battleHP ? reorder(n.battleHP) : null,
    })),
    fleets: state.fleets.map((f) => ({ ...f, player: local(f.player) })),
    interceptors: state.interceptors.map(q => ({ ...q, player: local(q.player) })),
    missiles: state.missiles.map(m => ({ ...m, player: local(m.player) })),
    shots: state.shots.map((s) => ({ ...s, player: local(s.player), target: local(s.target) })),
  };
}
export class OnlineSession {
  constructor(ticket) {
    this.ticket = ticket;
    this.controlledPlayer = 0; // The remote seat is always slot zero in localView.
    this.url = '/api/rooms/' + ticket.id;
    this.headers = { Authorization: 'Bearer ' + ticket.token, 'Content-Type': 'application/json' };
    this.revision = -1;
    this.sequence = 0;
    this.queue = Promise.resolve();
    this.status = 'waiting';
    this.state = null;
    this.closed = false;
  }
  accept(frame) {
    if (frame.version !== PROTOCOL_VERSION) throw Error('对战协议版本不一致');
    if (frame.revision >= this.revision && !this.closed) {
      this.sequence = Math.max(this.sequence, frame.sequence);
      this.revision = frame.revision;
      this.state = localView(frame.state, this.ticket.player);
      this.status = frame.status;
      this.seated = frame.seated;
      this.onSnapshot?.(this.state);
    }
  }
  async refresh() {
    this.accept(await request(this.url, { headers: this.headers }));
  }
  send(command) {
    const job = this.queue.then(async () => {
      if (this.closed || this.status !== 'playing') return false;
      const transmit = async () => {
        const frame = await request(this.url + '/commands', this.pending);
        this.accept(frame);
        this.pending = null;
        return frame.accepted;
      };
      // Resolve an earlier ambiguous response before allocating a new sequence.
      if (this.pending) await transmit();
      this.pending = {
        method: 'POST',
        headers: this.headers,
        body: JSON.stringify({ sequence: ++this.sequence, command }),
      };
      try {
        return await transmit();
      } catch (error) {
        if (error.status) throw error;
        return transmit();
      }
    });
    this.queue = job.catch(() => {});
    return job;
  }
  async leave() {
    this.closed = true;
    await request(this.url, { method: 'DELETE', headers: this.headers });
  }
}
