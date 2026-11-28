import { buildingSpec, DEFENSES, fitsSite } from './buildings.mjs';
import { productionPercent } from './economy.mjs';
import { routeDistance, worldDistance } from './ranged.mjs';
import { OCCUPATION_PER_DAMAGE, siegePoints, TICK_MS } from './rules.mjs';

const perSecond = 1000 / TICK_MS;

export function batteryPlanner(ctx, horizon, reserve, armyWeight, cashWeight) {
  const { s, row, player, home } = ctx;
  const batteries = home.filter(n => buildingSpec(n,s).missile);
  const screens = ctx.stations.filter(({site}) => site.owner !== player);
  // Price the same firing positions for both commissioning and research. Troops
  // already marching are committed to their destination and no longer at source.
  const fronts = s.nodes.map(target => {
    const friendly = target.owner === player;
    const arriving = ctx.traffic[target.id].filter(f => f.eta <= horizon * perSecond);
    const incoming = arriving.filter(f => f.player !== player).reduce((sum,f) => sum + f.count,0);
    const enemies = ctx.opposition(target.troops) + incoming;
    const support = target.troops[player] + arriving.filter(f => f.player === player).reduce((sum,f) => sum + f.count,0);
    const contested = friendly || support > 0;
    const exposed = enemies > 0 && home.some(h => h !== target && ctx.travel[target.id][h.id] < 100 &&
      enemies > h.troops[player] + Math.max(6,row.army * 0.15));
    let priority = target === ctx.focus || target.capitalOf != null ? 1.2 : 1;
    if (exposed) priority = 1.35;
    if (contested) priority = 1.5;
    const building = buildingSpec(target,s);
    // Only an occupied enemy recruiting site can refill a depleted garrison.
    const reinforcements = friendly || target.owner == null ? 0 :
      (building.troopTicks ? perSecond / building.troopTicks : 0) * horizon * productionPercent(target) / 100 * 0.45;
    const guns = (building.shotTicks ? perSecond / building.shotTicks * Math.min(1,building.shotDamage / ctx.soldier.hp) : 0) +
      (target.turretReady?.length ?? 0) * perSecond / DEFENSES.turret.interval * Math.min(1,DEFENSES.turret.damage / ctx.soldier.hp);
    const siege = !friendly && (support || target === ctx.focus) ? Math.min(0.3,guns /
      (Math.max(6,support,ctx.waveGoal || 0) * Math.max(0.01,ctx.soldier.power * OCCUPATION_PER_DAMAGE))) : 0;
    return {target, enemies, reinforcements, priority, siege};
  }).filter(f => f.enemies || f.reinforcements || f.siege);
  const batteryCache = new Map();
  const batterySites = home.filter(h => h.phase === 'idle');
  function batteryValue(n, spec) {
    let cache = batteryCache.get(spec);
    if (!cache) batteryCache.set(spec,cache = new Map());
    if (cache.has(n)) return cache.get(n);
    const w = spec.missile;
    const existing = n.id != null && n.owner === player && buildingSpec(n,s).missile;
    const cash = row.gold + row.goldRate * horizon - reserve - (existing ? 0 : spec.cost);
    const rounds = Math.min(5, Math.floor(horizon * perSecond / w.interval),
      w.cost > 0 ? Math.floor(cash / w.cost) : Infinity);
    const opportunities = [];
    if (rounds <= 0) return 0;
    for (const {target,enemies,reinforcements,priority,siege} of fronts) {
      if (target.id === n.id || worldDistance(s,n,target) > w.range) continue;
      const otherGuns = batteries.filter(h => h.id !== n.id && h !== target &&
        worldDistance(s,h,target) <= buildingSpec(h,s).missile.range).length;
      const screensOnRoute = screens.filter(({site,shield}) => routeDistance(s,site,n,target) <=
        Math.min(shield.range, shield.speed * Math.min(w.flight,shield.lifetime) / perSecond)).length;
      // An existing gun already covers this garrison. A second can still open
      // another front, or concentrate enough shots to occupy an interceptor.
      let coverage = otherGuns > screensOnRoute ? 0.22 : 1;
      if (screensOnRoute > otherGuns) {
        const canPair = screensOnRoute === otherGuns + 1 && cash >= spec.cost + 2 * w.cost &&
          batterySites.some(h => fitsSite(h,spec) && h.id !== n.id && h !== target && !buildingSpec(h,s).missile &&
            worldDistance(s,h,target) <= w.range);
        coverage = canPair ? 0.5 : 0.08;
      }
      const salvos = [];
      let guards = enemies, points = siegePoints(target);
      for (let i = 0; i < Math.min(3,rounds); i++) {
        if (i) guards += reinforcements * 0.5;
        const strength = Math.max(w.minGarrison,guards) * w.fraction;
        const kills = Math.min(guards,strength);
        const overflow = guards > 0 ? Math.max(0,1 - guards / Math.max(0.01,strength)) : 1;
        const damage = Math.min(points,w.siege * overflow);
        salvos.push(((kills * priority + damage * siege) * coverage * armyWeight -
          w.cost * cashWeight) * (1 - 0.15 * i));
        guards -= kills;
        points -= damage;
      }
      opportunities.push(salvos);
    }
    let value = 0;
    for (let round = 0; round < rounds; round++) {
      let best;
      for (const salvos of opportunities) if (salvos[0] > (best?.[0] ?? 0)) best = salvos;
      if (!best) break;
      value += best.shift();
    }
    cache.set(n,value);
    return value;
  }
  return {batterySites,batteryValue};
}
