import { aiCommand } from './core/ai.mjs';

// The worker's lifetime is one match. Retain the object identity for geometry
// caches while replacing every authoritative field before each decision.
const state = {};
self.onmessage = ({ data }) => {
  Object.assign(state, data.state);
  const orders = data.bots.map(id => aiCommand(state, id, data.seatLevels?.[id] ?? data.difficulty));
  self.postMessage(orders);
};
