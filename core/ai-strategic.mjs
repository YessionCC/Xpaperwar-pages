import { buildingSpec } from './buildings.mjs';
import { productiveSeconds, sitePointRate } from './ai-economy.mjs';
import { assaultNeed, barragePressure, strategicAssault } from './ai-artillery.mjs';
import { projectFront } from './ai-forecast.mjs';
import { blastBudget, worldDistance } from './ranged.mjs';
import { advanceBattlefield, missileAbortsAt, siegePoints, strategicLaunchRestriction, TICK_MS } from './rules.mjs';
import { hasTechnology } from './technology.mjs';
import { marchPrice } from './territory.mjs';

const perSecond = 1000 / TICK_MS;

export function strategicPlanner(ctx, horizon, reserve, armyWeight, cashWeight) {
  const {s, player, row, table, home} = ctx;
  const silo = table.strategicSilo, weapon = silo?.strategic;
  const existing = home.filter(n => buildingSpec(n,s).strategic);
  const flying = s.missiles.filter(m => m.kind === 'strategic' && m.player === player &&
    !m.cancelled && m.impact > s.tick);
  const cache = new Map();
  let clusters, possibleShots;

  function targetClusters() {
    if (clusters) return clusters;
    // An unoccupied rear district can be worth shelling. Damage reduces its
    // actual production until repaired, including at sites beside the aim point.
    const sites = s.nodes.filter(n => n.owner != null && n.owner !== player ||
      n.troops.some((count,id) => id !== player && count) || ctx.traffic[n.id].some(f => f.player !== player));
    // Price a rival's disrupted income in troops it could have trained. Our
    // surplus cash does not make their markets worthless.
    const troopPerCoin = table.barracks.troopTicks ?
      perSecond / table.barracks.troopTicks * horizon / Math.max(1,table.barracks.cost) : 0;
    const data = sites.map(n => {
      const b = buildingSpec(n,s);
      const faction = ctx.rows[n.owner];
      const recruitRate = b.troopTicks ? perSecond / b.troopTicks : 0;
      const enemyCashWeight = faction ? troopPerCoin / (1 + faction.gold / Math.max(1,silo.cost)) : 0;
      const money = b.goldTicks ? b.gold * perSecond / b.goldTicks * enemyCashWeight : 0;
      const science = b.researchTicks ? perSecond / b.researchTicks *
        (table.laboratory.cost / horizon + table.laboratory.incomeDiversion) *
        table.laboratory.researchTicks / perSecond * enemyCashWeight : 0;
      return {n,recruitRate,civilRate:money + science};
    });
    clusters = sites.filter(n => (n.owner != null && n.owner !== player && siegePoints(n)>0) ||
      n.troops.some((count,id) => id !== player && count)).map(target => {
      const nearby = [];
      for (const site of data) {
        const falloff = 1 - worldDistance(s, target, site.n) / weapon.radius;
        if (falloff > 0) nearby.push({ n: site.n, recruitRate: site.recruitRate, civilRate: site.civilRate, falloff });
      }
      return {target, nearby};
    });
    return clusters;
  }

  // The defender sees the whole flight. An idle garrison with a funded
  // retreat to its own land is a much less reliable kill than a pinned one.
  function mobileDefenders(site,center,flight,counts) {
    let escaped = 0;
    for (const defender of s.players) {
      if (defender.id === player || !site.troops[defender.id]) continue;
      const pinned = Math.max(site.troops[player],counts[player]);
      const free = Math.max(0,Math.min(site.troops[defender.id],counts[defender.id])-pinned);
      if (free < 8) continue;
      let fare = Infinity;
      for (const h of s.nodes) {
        if (h.owner !== defender.id || h === site || h.phase !== 'idle' ||
            !Number.isFinite(ctx.travel[site.id][h.id]) ||
            worldDistance(s,center,h) < weapon.radius*.85) continue;
        fare = Math.min(fare,marchPrice(s,defender.id,site,h,free));
      }
      const funds = defender.gold + Math.max(0,ctx.rows[defender.id].goldRate)*flight/perSecond;
      escaped += free*Math.min(1,funds/Math.max(1,fare));
    }
    return escaped;
  }

  function localHit(site,counts,falloff) {
    const guards = counts.reduce((total,n,id) => total+(id === player ? 0 : n),0);
    const blast = blastBudget(guards,{...weapon,fraction:weapon.fraction*falloff},site.blastRemainder);
    const damage = site.owner != null && site.owner !== player ?
      Math.min(siegePoints(site),weapon.siege*falloff*(1+blast.overflow)/2) : 0;
    const cityDamage = Math.min(site.maxCapture-site.captureValue,Math.max(0,damage-(site.wallHP ?? 0)));
    return {guards,kills:blast.kills,damage,cityDamage};
  }

  function productionLoss(site,counts,hit,location,relief) {
    if (site.owner == null || site.owner === player || !hit.cityDamage) return 0;
    const survivors = counts[site.owner]*(1-hit.kills/Math.max(1,hit.guards));
    const repair = sitePointRate(site,survivors,s);
    const struck = {...site,captureValue:site.captureValue+hit.cityDamage};
    let damagedWork = productiveSeconds(struck,repair,horizon);
    if (relief) {
      const {crew,seconds} = relief;
      const later = {...struck,captureValue:Math.max(0,struck.captureValue-seconds*repair)};
      damagedWork = Math.max(damagedWork,productiveSeconds(struck,repair,seconds) +
        productiveSeconds(later,sitePointRate(later,survivors+crew,s),horizon-seconds));
    }
    const lostWork = Math.max(0, productiveSeconds(site,repair,horizon)-damagedWork);
    const enemy = ctx.rows[site.owner];
    const capacity = Math.max(0,enemy.capacity-enemy.army)+hit.kills+
      enemy.casualties*horizon/Math.max(horizon,s.tick/perSecond);
    return lostWork*location.civilRate + Math.min(lostWork*location.recruitRate,capacity)*armyWeight;
  }

  // Nearby troops can restore income long before the planning horizon ends.
  // Split the reserve across the damaged district and price its march.
  function repairRelief(site,share,flight) {
    if (site.phase !== 'idle' || site.owner == null || site.owner === player) return;
    const defender = ctx.rows[site.owner];
    let best;
    for (const g of s.nodes) {
      if (g === site || g.owner !== site.owner || g.phase !== 'idle') continue;
      const seconds = (ctx.travel[g.id][site.id]+ctx.level.interval)/perSecond;
      const crew = Math.floor(Math.max(0,g.troops[site.owner]-5)/share);
      if (seconds >= horizon || crew < 1) continue;
      const fare = marchPrice(s,site.owner,g,site,crew)*share;
      if (fare > defender.gold+Math.max(0,defender.goldRate)*(flight/perSecond+seconds)) continue;
      if (!best || crew*(horizon-seconds)>best.crew*(horizon-best.seconds)) best={crew,seconds};
    }
    return best;
  }

  // A cheap estimate also serves research and construction. Only a completed
  // launcher about to spend real ammunition runs the battlefield forecast.
  function candidates(source) {
    const options = [];
    for (const {target,nearby} of targetClusters()) {
      if (target === source || source && flying.some(m => m.to === target.id)) continue;
      const flight = source ? Math.max(weapon.minFlight,Math.ceil(worldDistance(s,source,target)*perSecond/weapon.speed)) :
        weapon.minFlight;
      let gain = -weapon.cost*cashWeight, opening = 0;
      for (const location of nearby) {
        const {n,falloff} = location, counts = ctx.at(n,flight,true);
        const hit = localHit(n,counts,falloff);
        gain += hit.kills*armyWeight+productionLoss(n,counts,hit,location);
        if (!source || (!hit.kills && !hit.damage)) continue;
        const front = barragePressure(ctx,n);
        const approach = counts[player] || home.some(h => ctx.spare[h.id] >= 5 && ctx.travel[h.id][n.id] <= flight+45);
        if (approach || front) {
          const leverage = hit.kills + hit.damage/3;
          opening = Math.max(opening, Math.min(70, leverage) + front * Math.min(1, leverage/18));
        }
      }
      if (gain+opening>0) options.push({target,nearby,flight,gain,opening});
    }
    return options.sort((a,b) => b.gain-a.gain);
  }

  function openingAt(site,location,hit,front) {
    const {n,falloff} = location;
    if (falloff < .12 || (!hit.kills && !hit.damage)) return null;
    if (!hit.guards && !location.civilRate && !site.wallHP && !site.turretReady.length &&
        !buildingSpec(site,s).intercept && !ctx.counterforce[n.id]) return null;
    const own = ctx.lineStrength(site.units[player]);
    const opposition = ctx.opposition(site.units.map(ctx.lineStrength));
    const after = opposition*(1-hit.kills/Math.max(1,hit.guards));
    const power = Math.min(60,(location.recruitRate+location.civilRate)*horizon) +
      (n.capitalOf != null ? 18 : ctx.strategic(n) ? 12 : 4);
    const friendly = site.owner === player;
    if (friendly && own >= opposition * 1.15) return null;
    const points = siegePoints(site);
    const before = friendly ? Math.ceil(opposition*1.15) : assaultNeed(ctx,front,site,opposition,points);
    const required = friendly ? Math.ceil(after*1.15) : assaultNeed(ctx,front,site,after,Math.max(0,points-hit.damage));
    if (before <= required) return null;
    const reduction = before-required;
    const gateway = Math.min(50, 8*ctx.gateway[n.id]);
    const stake = (Math.min(72,14+power+Math.min(16,ctx.supplyStake[n.id])) + gateway +
      1.2*barragePressure(ctx,n))*reduction/before*(1+.20*(ctx.factions?.sites[n.id] ?? 0));
    const spared = Math.min(reduction,hit.kills+hit.damage/5);
    return {n,own,before,required,stake,spared,upper:(stake+spared*.55)*armyWeight};
  }

  function assaultValue(opening,impact,budget) {
    const {n,own,before,required,stake,spared} = opening;
    const plan = strategicAssault(ctx,n,impact,required,budget,{surviving:own});
    if (!plan) return null;
    const wait = ctx.budget.fundingDelay(weapon.cost+Math.max(reserve,plan.fee));
    if (wait > horizon/2) return null;
    const unassisted = strategicAssault(ctx,n,impact,before,budget+weapon.cost,{surviving:own});
    // A costly, technically winnable attack can still tie up the entire front.
    // Credit the share of its reinforcements that the shot frees for other towns.
    let leverage = 1;
    if (unassisted) {
      const extra = unassisted.required - unassisted.committed;
      leverage = extra > 0 ? .25 + .75*Math.min(1,(unassisted.required - plan.required)/extra) : .15;
    }
    const timing = 1/(1+Math.max(0,plan.eta-impact)/80+wait/horizon);
    const value = (leverage*stake + Math.min(plan.strength,spared)*.55)*armyWeight*timing -
      plan.fee*cashWeight;
    return value > 0 ? {value,fee:plan.fee} : null;
  }
  function strike(source) {
    if (!weapon) return null;
    if (!source) return (possibleShots ??= candidates())[0] ?? null;
    if (cache.has(source)) return cache.get(source);
    const ranked = candidates(source);
    if (!ranked.length) return null;
    const fronts = ranked.filter(option => option.opening>0).sort((a,b) => b.opening-a.opening);
    const choices = [...new Set([...ranked.slice(0,6),...fronts.slice(0,8)])].sort((a,b) => a.flight-b.flight);
    const relevant = new Set(choices.flatMap(c => c.nearby.map(({n}) => n.id)));
    relevant.add(source.id);
    const threatened = new Set(s.fleets.map(f => f.to));
    for (const n of s.nodes) if (n.missileTarget != null) threatened.add(n.missileTarget);
    for (const m of s.missiles) if (!m.cancelled && m.impact>s.tick) {
      threatened.add(m.to);
      if (m.kind === 'strategic') for (const id of relevant)
        if (worldDistance(s,s.nodes[id],s.nodes[m.to])<m.blastRadius) threatened.add(id);
    }
    const contested = [...relevant].filter(id => threatened.has(id) || s.nodes[id].phase !== 'idle' || s.nodes[id].isolated);
    const {region:front,localId} = contested.length ? projectFront(s,contested) : {};
    const observed = n => front?.nodes[localId.get(n.id)] ?? n;
    if (front) front.players[player].gold = Math.max(0,front.players[player].gold-weapon.cost);
    const live = new Set(choices);
    // Compare an affordable rear shot with a joint attack after the next
    // paydays. strategicOrders saves the actual fares before it launches.
    const budget = Math.max(reserve,row.gold-weapon.cost) + Math.max(0,row.goldRate)*6;
    // A frontline capture takes effect immediately. Discount lost production
    // after the launcher could already have fired its next round.
    const beforeReload = Math.min(1, weapon.interval/(perSecond*horizon));
    // Damage to a remote rival also benefits the other surviving factions.
    // A local battle matters directly, as does weakening the only opponent.
    const rivals = ctx.rows.filter(r => r.id !== player && (r.land || r.army));
    const strength = r => r.army + horizon*r.troopRate + r.nativeSites;
    const combined = rivals.reduce((sum,r) => sum+strength(r),0);
    const share = ctx.rows.map(r => rivals.length === 1 && r === rivals[0] ? 1 :
      Math.min(1,strength(r)/Math.max(1,combined)));
    const evaluated = [];
    for (const choice of choices) {
      const {target,nearby,flight} = choice;
      // All candidate aim points share one advancing, no-new-orders forecast.
      // A center which turns friendly even briefly cancels the entire missile.
      const until = s.tick+Math.min(flight,180);
      while (front && front.tick < until && live.size) {
        advanceBattlefield(front);
        if (observed(source).owner !== player || observed(source).building !== source.building) {
          live.clear();
          break;
        }
        for (const other of live) {
          const aim = observed(other.target);
          if (missileAbortsAt({kind:'strategic',player,defensive:other.target.owner===player},aim)) live.delete(other);
        }
      }
      if (!live.delete(choice)) continue;
      let damage = 0, districtGain = 0;
      const openings = [];
      for (const location of nearby) {
        const {n,falloff} = location, site = observed(n), counts = site.troops;
        const hit = localHit(site,counts,falloff);
        if (!hit.kills && !hit.cityDamage && !hit.damage) continue;
        // If part of the garrison can simply walk away, credit disruption and
        // the genuine cost of escaping, not a full liquidation every reload.
        const mobile = hit.kills ? mobileDefenders(n,target,flight,counts) : 0;
        const interests = ctx.factions?.stance;
        const soldiers = interests && site.owner !== player ? counts.reduce((sum,count,id) =>
          sum + count*interests[id],0)/Math.max(1,hit.guards) : 0;
        const reliable = hit.kills*(1-.80*mobile/Math.max(1,hit.guards))*(1+.30*soldiers);
        const relief = hit.cityDamage ? repairRelief(n,nearby.length,flight) : null;
        const enemy = ctx.rows[site.owner];
        const purchasing = enemy ? (silo.cost+enemy.gold)/(silo.cost+enemy.gold+Math.max(0,enemy.goldRate)*horizon) : 1;
        const disruption = productionLoss(site,counts,hit,location,relief)*purchasing*beforeReload*
          (1+.30*(interests?.[site.owner] ?? 0));
        const contact = Math.min(1, barragePressure(ctx,n)/32);
        const opponents = counts.reduce((sum,count,id) => sum + (id === player ? 0 : count*share[id]),0);
        const denial = reliable*armyWeight*Math.max(contact,opponents/Math.max(1,hit.guards)) +
          disruption*Math.max(contact,share[site.owner] ?? 0);
        damage += denial;
        // Our columns can exploit the rest of the damage in the blast area
        // only if they can actually reach and win at least one of its towns.
        districtGain += reliable*armyWeight + disruption - denial;
        const opening = openingAt(site,location,hit,front ?? s);
        if (opening) openings.push(opening);
      }
      const discount = Math.min(1,180/flight);
      const upper = (damage+districtGain+Math.max(0,...openings.map(o => o.upper)))*discount-weapon.cost*cashWeight;
      evaluated.push({target,flight,damage,discount,upper,openings,districtGain,sequence:evaluated.length});
    }
    // The optimistic bound assumes free, instant marches and a decisive
    // capture. Skip the multi-source plan when even that upper bound loses.
    let best = null, bestSequence = Infinity;
    for (const option of evaluated.sort((a,b) => b.upper-a.upper)) {
      if (option.upper < (best?.gain ?? 0)) break;
      let benefit = 0, objective = null, escortCost = 0;
      for (const opening of option.openings) {
        if (opening.upper+option.districtGain <= benefit) continue;
        const support = assaultValue(opening,s.tick+option.flight,budget);
        if (support && support.value+option.districtGain > benefit) {
          benefit = support.value+option.districtGain;
          objective = opening.n;
          escortCost = support.fee;
        }
      }
      const gain = (option.damage+benefit)*option.discount-weapon.cost*cashWeight;
      if (gain>0 && (gain>(best?.gain ?? 0) || gain===best?.gain && option.sequence<bestSequence)) {
        best = {target:option.target,gain,objective,escortCost};
        bestSequence = option.sequence;
      }
    }
    cache.set(source,best);
    return best;
  }
  function siteValue(n) {
    if (!weapon || n.satellite) return 0;
    const here = existing.includes(n);
    const remaining = row.gold - reserve - (here ? 0 : silo.cost);
    const flow = row.goldRate - (here ? 0 : silo.goldUpkeep);
    const window = horizon + weapon.interval/perSecond;
    const rounds = Math.min(1 + horizon*perSecond/weapon.interval,(remaining + flow*window)/weapon.cost);
    if (rounds < 1 || remaining < weapon.cost && flow <= 0) return 0;
    const options = possibleShots ??= candidates(), best = options[0];
    if (!best) return 0;
    // Distinct clusters survive the first shot. Do not charge the same units
    // twice when deciding whether a whole missile installation will pay back.
    const other = options.find(o => worldDistance(s,o.target,best.target) >= weapon.radius);
    const gains = best.gain + Math.min(1,rounds-1)*(other?.gain ?? 0);
    const risk = Math.min(.7,(ctx.pressure[n.id] ?? 0) / (20 + (n.troops?.[player] ?? 0)));
    const transit = Math.max(weapon.minFlight/perSecond,worldDistance(s,n,best.target)/weapon.speed);
    return gains * (1-risk) / (1+transit/horizon) * (existing.some(site => site !== n) ? .15 : 1);
  }
  return {strike,siteValue};
}

export function strategicOrders(ctx, propose, save) {
  const {s,row,player,values} = ctx;
  if (!hasTechnology(s,player,'strategicSilo')) return;
  for (const n of ctx.home) {
    const w = buildingSpec(n,s).strategic;
    if (!w) continue;
    const reload = (n.nextShotTick-s.tick)/perSecond;
    if (reload > 0 || ctx.budget.fundingDelay(w.cost+values.reserve) > values.horizon/2) continue;
    const shot = values.strategic.strike(n);
    if (!shot || shot.gain < Math.max(shot.objective ? 10 : 18,w.cost*values.cashWeight*.25)) continue;
    const round = w.cost+Math.max(values.reserve,shot.escortCost);
    const wait = ctx.budget.fundingDelay(round);
    if (wait > values.horizon/2) continue;
    const order = {type:'launchStrategic',from:n.id,to:shot.target.id};
    // A raid competes with assembling the army and taking its next crossing.
    // Give a funded joint attack the short-lived priority of a combat order.
    const spareRounds = Math.max(0,(row.gold-values.reserve)/Math.max(1,w.cost)-3);
    const raidCeiling = 100 + Math.min(106,24*spareRounds);
    const score = shot.objective ? 100 + Math.min(160,shot.gain) :
      54 + Math.min(raidCeiling,shot.gain*.7);
    if (wait<=0 && !strategicLaunchRestriction(s,player,n.id,shot.target.id)) propose(score,order);
    else if (save && row.gold < round) save(score/(1+wait/(values.horizon*.5)),round,order);
  }
}
