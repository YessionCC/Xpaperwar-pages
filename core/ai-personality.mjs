import { buildingSpec } from './buildings.mjs';
import { preference } from './ai-random.mjs';

const styles = ['战魂型', '经营型', '游击型'];

// The same seat keeps its preferences throughout a match and its replay.
// Rotate the order as well as the first style so no starting position owns one.
export function commandStyle(seed, player) {
  const first = Math.floor(preference(seed,0,'command styles') * styles.length);
  const step = preference(seed,0,'seat order') < 0.5 ? 1 : 2;
  return styles[(first + player * step) % styles.length];
}

// A small preference between viable alternatives. Legality, affordability,
// emergency orders and the assault forecast are handled by the common planner.
export function stylePreference(style, ctx, order) {
  const {s,player} = ctx;
  if (order.type === 'send') {
    const target = s.nodes[order.to];
    const defending = target.owner === player;
    if (style === '战魂型') {
      if (defending) return target === ctx.stage ? 1 : 0;
      return target.owner != null && (target === ctx.focus || ctx.traffic[target.id].some(f => f.player === player)) ? 1 : 0;
    }
    if (style === '游击型' && !defending && target.owner != null) {
      const spec = buildingSpec(target,s);
      const asset = target.resource || spec.goldTicks || spec.missile;
      const count = Math.floor(s.nodes[order.from].troops[player] * order.percent / 100);
      return asset && count > 2 * ctx.opposition(ctx.at(target,ctx.travel[order.from][target.id])) ? 1 : 0;
    }
    return style === '经营型' && defending && ctx.repairGoal[target.id] > target.troops[player] ? 1 : 0;
  }
  if (order.type !== 'build' && order.type !== 'replace' && order.type !== 'improve') return 0;
  const node = s.nodes[order.node];
  if (order.type === 'improve' && order.item !== 'upgrade') return 0;
  const spec = order.building ? ctx.table[order.building] : buildingSpec(node,s,node.level+1);
  if (style === '经营型') return spec.goldTicks || spec.researchTicks ? 1 : 0;
  if (style === '战魂型') return spec.troopTicks || spec.missile ? 1 : 0;
  return spec.intercept && node.satellite ? 1 : 0;
}
