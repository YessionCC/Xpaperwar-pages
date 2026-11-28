import { TECHNOLOGIES, doctrineModifiers, hasTechnology } from './technology.mjs';
import { buildingSpec, buildingTable } from './buildings.mjs';
import { landFees, landShare } from './economy.mjs';
import { BASE_REPAIR_PER_SECOND, OCCUPATION_PER_DAMAGE, REPAIR_PER_GUARD, TICK_MS, siegePoints } from './rules.mjs';
import { ISOLATION_DAMAGE, territoryOwner } from './territory.mjs';

const tickSeconds = TICK_MS / 1000;

// Change in site points if the currently visible soldiers stay. A wall takes
// damage before the city does. Repairs work in the opposite order.
export function sitePointRate(n, guards = n.troops[n.owner] ?? 0, state) {
  const isolation = n.isolated ? ISOLATION_DAMAGE : 0;
  if (n.phase === 'battle') return -isolation;
  if (n.phase === 'capture' && n.claimant != null) {
    const power = n.units[n.claimant].reduce((sum, u) => sum + u.power, 0);
    return -isolation - power * OCCUPATION_PER_DAMAGE;
  }
  const net = (n.baseRepair ?? BASE_REPAIR_PER_SECOND) + guards * (n.guardRepair ?? REPAIR_PER_GUARD) - isolation;
  return net > 0 ? net * (doctrineModifiers(state,n.owner)?.repair ?? 1) : net;
}

// Integrate the changing production fraction. The result is the equivalent
// number of seconds at full output, capped at both zero and full durability.
export function productiveSeconds(n, rate, seconds) {
  const start = 1 - n.captureValue / n.maxCapture;
  if (!rate || !seconds) return start * seconds;
  const afterWall = rate < 0 ? Math.max(0, seconds - (n.wallHP ?? 0) / -rate) : seconds;
  const points = rate > 0 ? n.captureValue : n.maxCapture - n.captureValue;
  const ramp = Math.min(afterWall, points / Math.abs(rate));
  return start * seconds + rate / n.maxCapture * ramp * (afterWall - ramp / 2);
}

// Isolating a satellite reduces its output only as its city points decay.
// A wall or a large repairing garrison can make a raid on its anchor pointless.
export function satelliteSupply(s, player, rows, horizon) {
  const stake = s.nodes.map(() => 0);
  const works = s.nodes.filter(n => n.satellite && n.owner != null && n.building);
  if (!works.length) return stake;
  const table = buildingTable(s);
  // Use the territory rules to identify a unique controlling native site,
  // including a neutral or hostile site that could reconnect our own facility.
  const geometry = {...s, nodes:s.nodes.filter(n => !n.satellite).map(n => ({...n, owner:n.id}))};
  const troopPrice = table.barracks.cost * table.barracks.troopTicks * tickSeconds / horizon;
  for (const n of works) {
    const anchor = territoryOwner(geometry,n);
    if (anchor == null || (n.owner !== player && s.nodes[anchor].owner !== n.owner)) continue;
    const supplied = sitePointRate({...n,isolated:false},undefined,s);
    const active = productiveSeconds(n,supplied,horizon);
    const isolated = productiveSeconds(n,sitePointRate({...n,isolated:true},undefined,s),horizon);
    const b = buildingSpec(n,s), faction = rows[n.owner];
    const gold = b.goldTicks ? (active - isolated) * b.gold / (b.goldTicks * tickSeconds) : 0;
    const recruits = b.troopTicks && faction.army < faction.capacity ?
      (active - isolated) / (b.troopTicks * tickSeconds) : 0;
    let research = 0;
    if (b.researchTicks) {
      const cost = Object.values(TECHNOLOGIES).reduce((sum,tech) =>
        sum + (hasTechnology(s,n.owner,tech.id) ? 0 : (table[tech.id]?.unlockCost ?? tech.cost ?? 0)), 0);
      const need = Math.max(0,cost - faction.research);
      const period = b.researchTicks * tickSeconds;
      const other = Math.max(0,faction.researchRate - (1 - n.capture) / period) * horizon;
      const remaining = Math.max(0,need - other);
      if (need) research = b.cost * (Math.min(remaining,active/period) - Math.min(remaining,isolated/period)) / need;
      if (faction.researchUpkeep > 0 && faction.grossResearchRate - (1 - n.capture)/period < faction.researchUpkeep)
        research += b.cost * (active-isolated) / horizon;
    }
    stake[anchor] += gold + recruits * troopPrice + research;
  }
  return stake;
}

// Project uncontested arrivals in order. A late reinforcement contributes
// only after the earlier soldiers have worked through their part of the siege.
function claimTime(n, waves) {
  let points = siegePoints(n), time = 0, rate = 0;
  for (const {seconds,power} of waves.sort((a,b) => a.seconds - b.seconds)) {
    const work = rate * (seconds - time);
    if (rate > 0 && work >= points) return time + points / rate;
    points -= work;
    time = seconds;
    rate += power;
  }
  return rate > 0 ? time + points / rate : Infinity;
}

export function operatingBudget(ctx, horizon, nextDecision) {
  const {s, player, row, home, traffic} = ctx;
  const share = landShare(s);
  const claims = [];
  for (const n of s.nodes) {
    if (n.owner !== null || n.troops.some((count,id) => count && id !== player) ||
        traffic[n.id].some(f => f.player !== player)) continue;
    const inbound = traffic[n.id];
    if (!n.troops[player] && !inbound.length) continue;
    const standing = n.units[player].reduce((sum,u) => sum + u.power, 0);
    const waves = [{seconds:0, power:standing * OCCUPATION_PER_DAMAGE},
      ...inbound.map(f => ({seconds:Math.max(0,f.eta) * tickSeconds, power:f.siegePower}))];
    const start = claimTime(n,waves);
    if (start <= horizon) claims.push({n,start});
  }
  let native = row.nativeSites, small = row.land - native, committed = row.upkeep;
  for (const claim of claims.sort((a,b) => a.start - b.start)) {
    if (claim.n.satellite) small++;
    else native++;
    const bill = landFees(native,small,share).upkeep;
    claim.fee = bill - committed;
    committed = bill;
  }
  const pending = new Set(claims.map(c => c.n.id));
  const nextNative = landFees(native + 1,small,share).upkeep - committed;
  const nextSmall = landFees(native,small + 1,share).upkeep - committed;
  let projection;
  function forecast() {
    if (projection) return projection;
    const sources = home.map(n => ({n,b:buildingSpec(n,s),rate:sitePointRate(n,undefined,s),start:0}))
      .filter(({b}) => b.goldTicks || b.incomeDiversion);
    for (const {n,start} of claims) {
      const b = buildingSpec(n,s);
      if (!b.goldTicks && !b.incomeDiversion) continue;
      const guards = ctx.at(n,start/tickSeconds,true)[player];
      const taken = {...n, owner:player, phase:'idle', captureValue:n.maxCapture,
        isolated:n.satellite && territoryOwner(s,n) !== player, productionTicks:0, workRemainder:0};
      sources.push({n:taken,b,rate:sitePointRate(taken,guards,s),start});
    }
    const balances = [{seconds:0, gold:row.gold}];
    let peak = row.gold, cash = row.gold, paid = 0, earned = 0, cursor = 0;
    const synthesis = row.syntheticGoldRate ?? 0;
    const operating = (row.operatingUpkeep ?? 0) + (row.fieldGoldRate ?? 0);
    let flow = synthesis - committed - operating;
    for (const {n,b,rate,start} of sources) {
      const seconds = horizon - start;
      const efficiency = productiveSeconds(n,rate,seconds+1) - productiveSeconds(n,rate,seconds);
      flow += efficiency * ((b.goldTicks ? b.gold / (b.goldTicks * tickSeconds) : 0) - (b.incomeDiversion ?? 0));
    }
    function advance(tick) {
      const seconds = tick * tickSeconds;
      let gross = Math.floor((s.players[player].synthesisRemainder ?? 0) + synthesis * seconds + 1e-9);
      let expenses = (s.players[player].expenseRemainder ?? 0) + (row.upkeep + operating) * seconds;
      for (const claim of claims) expenses += claim.fee * Math.max(0,seconds - claim.start);
      for (const {n,b,rate,start} of sources) {
        const work = productiveSeconds(n,rate,Math.max(0,seconds-start));
        if (b.goldTicks) {
          const phase = n.productionTicks % b.goldTicks + (n.workRemainder ?? 0) / 100;
          gross += Math.floor((phase + work / tickSeconds + 1e-8) / b.goldTicks) * b.gold;
        }
        expenses += work * (b.incomeDiversion ?? 0);
      }
      const bill = Math.floor(expenses + 1e-9);
      // At zero gold, upkeep paid before a payday cannot become debt after
      // that payday. Resolve the ordering only when it can affect the result.
      if (tick - cursor > 1 && cash < bill - paid && gross > earned) {
        advance(Math.floor((cursor + tick) / 2));
        advance(tick);
        return;
      }
      cash = Math.max(0, cash + (gross - earned) - (bill - paid));
      cursor = tick;
      paid = bill;
      earned = gross;
    }
    const ticks = Math.ceil(horizon / tickSeconds);
    for (let t = nextDecision; t <= ticks; t += ctx.level.interval) {
      advance(t);
      if (cash > peak) { balances.push({seconds:t * tickSeconds,gold:cash}); peak = cash; }
    }
    if (cursor < ticks) advance(ticks);
    projection = {balances, endCash:cash, flow};
    return projection;
  }
  return {
    forecast,
    fundingDelay(cost) {
      if (cost <= row.gold) return 0;
      return forecast().balances.find(b => b.gold >= cost)?.seconds ?? Infinity;
    },
    nextFee: n => pending.has(n.id) ? 0 : n.satellite ? nextSmall : nextNative,
  };
}
