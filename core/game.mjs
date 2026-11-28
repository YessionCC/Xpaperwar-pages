import { createGame, applyCommand, advanceBattlefield, BUILDINGS, step } from './rules.mjs';
import { newMatchSeed } from './ai-random.mjs';
import { aiCommand } from './ai.mjs';

export * from './rules.mjs';
export { aiCommand } from './ai.mjs';

// UI contract: read state, send a local player's order, tick the local clock.
// A remote adapter can replace state from authoritative snapshots and forward send.
export class LocalSession {
  constructor(mapId, bots, difficulty = 'medium', seed = newMatchSeed()) {
    this.state = createGame(mapId, seed);
    this.controlledPlayer = 0;
    this.difficulty = difficulty;
    this.bots = bots ?? this.state.players.slice(1).map((p) => p.id);
  }
  static exhibition(map, levels, seed) {
    const session = new LocalSession(map, undefined, 'medium', seed);
    session.spectator = true;
    session.bots = session.state.players.map(p => p.id);
    session.seatLevels = session.bots.map(id => levels[id] ?? 'high');
    return session;
  }
  send(command) {
    if (this.spectator) return false;
    return applyCommand(this.state, this.controlledPlayer, command);
  }
  enterTest() {
    if (this.spectator || this.originalState) return;
    this.originalState = this.state;
    this.testManualSeats = new Set([this.controlledPlayer]);
    this.state = structuredClone(this.state);
    this.state.testBuildings = structuredClone(BUILDINGS);
    this.state.winner = null;
    for (const p of this.state.players) p.eliminatedAt = null;
  }
  controlTestFaction(id) {
    if (!this.originalState || !Number.isInteger(id) || !this.state.players[id]) return false;
    this.controlledPlayer = id;
    this.testManualSeats.add(id);
    return true;
  }
  exitTest() {
    if (!this.originalState) return;
    this.state = this.originalState;
    this.originalState = null;
    this.controlledPlayer = 0;
    this.testManualSeats = null;
  }
  tick(plannedOrders) {
    const bots = this.testManualSeats ? this.bots.filter(id => !this.testManualSeats.has(id)) : this.bots;
    const orders = plannedOrders ?? bots.map(id => aiCommand(this.state, id, this.seatLevels?.[id] ?? this.difficulty));
    orders.forEach((order, i) => {
      if (order) applyCommand(this.state, bots[i], order);
    });
    if (this.originalState) {
      advanceBattlefield(this.state);
      return this.state;
    }
    return step(this.state);
  }
}
