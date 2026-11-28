// Price research against the purchases and campaigns it would actually enable.
import { buildingSpec, DEFENSES, fitsSite, maxLevel, turretLimit, upgradeCost, upgradeTechnology, wallLevel, wallMaxHP } from './buildings.mjs';
import { productiveSeconds, sitePointRate } from './ai-economy.mjs';
import { settlementPockets } from './ai-development.mjs';
import { SATELLITE_COST } from './territory.mjs';
import { landShare, upkeepChange } from './economy.mjs';
import { advancedDefenseGain } from './ai-readiness.mjs';
import { fundedFieldValue } from './ai-advanced-works.mjs';
import { DOCTRINE_WARMUP_TICKS, TECHNOLOGIES, hasTechnology, synthesisIncome, technologyStatus } from './technology.mjs';
import { TICK_MS } from './rules.mjs';

const perSecond = 1000 / TICK_MS;
const periodRate = ticks => ticks ? perSecond / ticks : 0;
const cashRate = b => b.gold * periodRate(b.goldTicks) - (b.incomeDiversion ?? 0);

export function researchPlanner(ctx, values, missileValue, shieldProtection, timelyInterception) {
  const {s, row, player, home, table} = ctx;
  const {horizon,investmentHorizon,recruitmentHorizon,defenseValue,financeGain,cashWeight,armyWeight,marchSpending,reserve} = values;
  const budget = Math.max(0,row.gold - reserve + Math.max(0,row.goldRate) * horizon);
  const enemyArmy = Math.max(0,...ctx.rows.filter(r => r.id !== player).map(r => r.army));
  const attrition = row.casualties / Math.max(horizon,s.tick / perSecond);
  const recruiting = home.reduce((sum,n) => sum + periodRate(buildingSpec(n,s).troopTicks) * (1-n.capture),0);
  const recruits = Math.min(recruiting * horizon, Math.max(0,row.capacity-row.army) +
    Math.min(row.army,enemyArmy) * 0.28 + attrition * horizon);
  const deployed = s.fleets.filter(f => f.player === player).length;
  const programs = {};
  for (const design of Object.values(TECHNOLOGIES).filter(t => t.upkeep)) {
    const {hp=1,power=1,march=1} = design.effects ?? {};
    const trained = Math.sqrt(hp * power) - 1;
    programs[design.id] = recruits * trained * armyWeight +
      marchSpending * horizon * (1-march) * cashWeight * Math.min(1.5,0.4 + deployed * 0.4);
  }
  let urgentShield = 0;
  const payoffs = {missileBase:missileValue, airDefense:0, reinforcedWalls:0, turretNetwork:0};
  const upgrades = [];
  const unfundedFields = [];
  for (const n of home) {
    const now = buildingSpec(n,s);
    if (n.phase === 'idle') {
      for (const id of ['strategicSilo','fluxBase']) {
        const spec = id === 'fluxBase' && n.satellite ? table.smallFluxBase : table[id];
        if (!spec || hasTechnology(s,player,id) || !fitsSite(n,spec) || spec.cost > budget) continue;
        if (spec.field && !row.research && !row.grossResearchRate) {
          if (!n.isolated && !n.troops.some((count,i) => count && i !== player)) unfundedFields.push({n,spec,now});
          continue;
        }
        const value = defenseValue(n,spec);
        if (value <= 0) continue;
        const displaced = Math.max(0,cashRate(now))*cashWeight + periodRate(now.troopTicks)*armyWeight;
        const payoff = value - displaced*horizon + financeGain(-(spec.goldUpkeep ?? 0),spec.cost,0,1);
        payoffs[id] = Math.max(payoffs[id] ?? 0,payoff);
      }
    }
    const pressure = Math.max(ctx.pressure[n.id],ctx.traffic[n.id].reduce((sum,f) => sum + (f.player !== player ? f.count : 0),0));
    if (n.phase === 'idle' && (n.captureValue || n.wallHP != null && n.wallHP < wallMaxHP(n))) {
      const repair = Math.max(0,sitePointRate(n));
      const extra = productiveSeconds(n,repair*TECHNOLOGIES.fieldRepair.effects.repair,horizon) - productiveSeconds(n,repair,horizon);
      const missing = n.captureValue + (n.wallHP == null ? 0 : wallMaxHP(n) - n.wallHP);
      const contact = Math.min(horizon,...ctx.traffic[n.id].filter(f => f.player !== player)
        .map(f => Math.max(0,f.eta) / perSecond));
      const repairWindow = repair * contact;
      const extraHP = Math.max(0,Math.min(missing,repairWindow*TECHNOLOGIES.fieldRepair.effects.repair)-Math.min(missing,repairWindow));
      programs.fieldRepair += extra * (Math.max(0,cashRate(now))*cashWeight + periodRate(now.troopTicks)*armyWeight) +
        Math.min(pressure*0.3,extraHP*0.18) * armyWeight;
    }

    // Rank the locked tier by what this particular town would gain from it.
    const kind = n.building, tier = maxLevel(kind);
    const tech = upgradeTechnology(kind,tier), level = n.level ?? 1;
    if (tech && level < tier && !hasTechnology(s,player,tech)) {
      let bill = 0;
      for (let l=level;l<tier;l++) bill += upgradeCost({...n,level:l},s);
      const next = buildingSpec(n,s,tier), prior = buildingSpec(n,s,tier-1);
      const recruitGain = Math.max(0,periodRate(next.troopTicks) - periodRate(prior.troopTicks));
      const extraResearch = Math.max(0,periodRate(next.researchTicks) - periodRate(prior.researchTicks));
      const price = upgradeCost({...n,level:tier-1},s);
      const fundingTime = Math.max(0,bill - Math.max(0,row.gold-reserve)) / Math.max(.01,row.goldRate);
      if (bill <= budget && fundingTime < horizon) {
        const guns = defenseValue(n,next) - defenseValue(n,prior);
        const gain = guns + financeGain(cashRate(next)-cashRate(prior),price,fundingTime,1) +
          recruitGain * recruitmentHorizon * armyWeight + Math.max(0,next.capacity-prior.capacity) * 0.25 +
          extraResearch * investmentHorizon * (row.research < TECHNOLOGIES.capitalEngineering.cost ? 1 : 0.25) +
          Math.min(pressure * .35,(next.capture-prior.capture) * .13);
        if (gain > 0) upgrades.push({tech,bill, value:gain * (1 - fundingTime/horizon) * (1 - n.capture)/(tier-level)});
      }
    }
    // A frontier works may need two construction orders. Quote the missing
    // basic work and its delay before valuing the extra advanced defense.
    if (pressure && n.phase === 'idle') {
      const arrivals = ctx.traffic[n.id].filter(f => f.player !== player);
      const lead = Math.min(Infinity,...arrivals.map(f => f.first));
      const defendedWorks = Math.min(0.65,(ctx.supplyStake[n.id] +
        periodRate(now.researchTicks)*horizon) / Math.max(1,table.barracks.cost));
      const walls = wallLevel(n);
      if (walls < 2) {
        const bill = DEFENSES.wall.upgradeCost + (walls ? 0 : DEFENSES.wall.cost);
        if (budget >= bill && (walls || lead > 2*ctx.level.interval)) {
          const site = walls ? n : {...n,wallHP:DEFENSES.wall.hp,wallLevel:1};
          const saved = advancedDefenseGain(ctx,site,'wall') * (walls ? 1 : .65);
          payoffs.reinforcedWalls = Math.max(payoffs.reinforcedWalls,
            (2.5+defendedWorks)*saved*armyWeight - bill*cashWeight);
        }
      }
      const slots = turretLimit(kind,n.satellite);
      const remaining = slots - n.turretReady.length;
      if (slots && remaining >= 0 && remaining <= 1 && (!remaining || lead > 2*ctx.level.interval)) {
        const next = DEFENSES.turret.cost + slots * DEFENSES.turret.nextSlotCost;
        const bill = next + (remaining ? next-DEFENSES.turret.nextSlotCost : 0);
        if (budget >= bill) {
          const site = remaining ? {...n,turretReady:[...n.turretReady,s.tick]} : n;
          const saved = advancedDefenseGain(ctx,site,'turret') * (remaining ? .65 : 1);
          payoffs.turretNetwork = Math.max(payoffs.turretNetwork,
            (2.5+defendedWorks)*saved*armyWeight - bill*cashWeight);
        }
      }
    }

    if (shieldProtection && !hasTechnology(s,player,'airDefense')) {
      const shield = n.satellite ? table.smallAirDefense : table.airDefense;
      if (!shield?.shield || !fitsSite(n,shield) || shield.cost > budget) continue;
      const screen = shieldProtection(n,shield.shield,ctx.level.interval);
      if (row.gold >= shield.cost && n.phase === 'idle' && !n.troops.some((count,id) => count && id !== player))
        urgentShield = Math.max(urgentShield,timelyInterception(n,shield.shield,ctx.level.interval)*armyWeight);
      // A shield on this plot displaces its production and costs real coins.
      const displaced = (Math.max(0,cashRate(now)) * cashWeight + periodRate(now.troopTicks)*armyWeight) * horizon;
      const gain = (screen.total + screen.imminent) * armyWeight - shield.cost * cashWeight - displaced;
      payoffs.airDefense = Math.max(payoffs.airDefense,gain);
    }
  }
  // A compact faction may have no disposable plot: price commissioning a new
  // satellite as well as replacing a working facility, including both turns.
  const smallShield = table.smallAirDefense;
  if (shieldProtection && smallShield && !hasTechnology(s,player,'airDefense')) {
    const cost = SATELLITE_COST + smallShield.cost;
    const delay = Math.max(2 * ctx.level.interval/perSecond,
      (cost + reserve - row.gold) / Math.max(.01,row.goldRate));
    if (delay < horizon/2) {
      const upkeep = upkeepChange(row,landShare(s),true);
      const price = -financeGain(-upkeep,cost,delay,1);
      for (const plot of settlementPockets(ctx)) {
        if (!plot.reachable || s.nodes[plot.center].phase !== 'idle') continue;
        const protection = shieldProtection(plot.point,smallShield.shield,delay * perSecond);
        payoffs.airDefense = Math.max(payoffs.airDefense,
          protection.total * armyWeight * (1 - delay/horizon) - price);
      }
    }
  }
  // A common design can modernize several works. Only include the next
  // installations while the faction can actually pay their combined bills.
  const committed = {};
  for (const {tech,bill,value} of upgrades.sort((a,b) => b.value / b.bill - a.value / a.bill)) {
    const spent = committed[tech] ?? 0;
    if (spent + bill > budget) continue;
    payoffs[tech] = (payoffs[tech] ?? 0) + value * (spent ? 0.65 : 1);
    committed[tech] = spent + bill;
  }
  const permanent = Object.values(TECHNOLOGIES).filter(t => t.cost != null);
  const costs = Object.fromEntries(permanent.map(t => [t.id,technologyStatus(s,player,t.id,row).cost]));
  // Shortest viable route through the alternatives. A free design in a
  // custom match, like a design bought earlier, satisfies its descendants.
  const paths = new Map();
  function pathTo(id) {
    if (!paths.has(id)) {
      const prerequisites = TECHNOLOGIES[id].requiresAny ?? [];
      const options = prerequisites.map(pathTo);
      const cheapest = options.sort((a,b) => a.cost-b.cost || (payoffs[b.first] ?? 0)-(payoffs[a.first] ?? 0))[0];
      const route = hasTechnology(s,player,id) || costs[id] === 0 ? [] : [...(cheapest?.route ?? []),id];
      const cost = route.reduce((sum,step) => sum + costs[step],0);
      paths.set(id,{route,cost,first:route[0]});
    }
    return paths.get(id);
  }
  const gross = row.grossResearchRate ?? row.researchRate;
  function programValue(id,flow) {
    if (id !== 'synthesis') return programs[id];
    const baseline = {cash:row.gold,flow:row.goldRate - (row.syntheticGoldRate ?? 0)};
    return Math.max(0,financeGain(synthesisIncome(flow),0,0,horizon/investmentHorizon,baseline));
  }
  programs.synthesis = programValue('synthesis',gross);
  const doctrinePaths = {};
  for (const t of Object.values(TECHNOLOGIES).filter(t => t.upkeep)) {
    const paths = (t.requiresAny ?? []).map(pathTo).sort((a,b) => a.cost-b.cost);
    const route = paths[0];
    doctrinePaths[t.id] = route;
    if (route?.cost && gross >= t.upkeep) {
      const advanced = route.route.at(-1);
      const ordinary = Math.max(0,...Object.entries(programs)
        .filter(([id]) => !TECHNOLOGIES[id].requiresAny && gross >= TECHNOLOGIES[id].upkeep).map(([,value]) => value));
      payoffs[advanced] = (payoffs[advanced] ?? 0) + Math.max(0,programs[t.id]-ordinary);
    }
  }
  const projects = Object.entries(payoffs).filter(([id,gain]) => gain > 0 && pathTo(id).cost > 0)
    .map(([id,value]) => ({id,value,...pathTo(id),window:TECHNOLOGIES[id].tier === 1 ? horizon : investmentHorizon*1.4}));
  function projected(p,stock,flow,cost = p.cost) {
    const missing = Math.max(0,cost-stock);
    if (!missing) return p.value;
    if (!(flow > 0)) return 0;
    const wait = missing / flow;
    // A slow first laboratory still advances a lasting design. Discount
    // by the wait so a stronger economy can compare that investment with
    // another barracks, even when the route takes several campaigns.
    return p.value * p.window / (p.window + wait);
  }
  // Fund the best branch first. The next useful project can also earn a
  // return, but only once the first branch's points have been paid.
  function availableValue(stock,flow,exclude) {
    let best = 0;
    for (const p of projects) {
      if (exclude && p.route.includes(exclude)) continue;
      const first = projected(p,stock,flow);
      if (!first) continue;
      let second = 0;
      for (const q of projects) {
        if (q === p || p.route.includes(q.id) || exclude && q.route.includes(exclude)) continue;
        const remaining = q.route.reduce((sum,id) => sum + (p.route.includes(id) ? 0 : costs[id]),0);
        second = Math.max(second,projected(q,stock,flow,p.cost+remaining));
      }
      best = Math.max(best,first + second*0.55);
    }
    return best;
  }
  function doctrineValue(flow) {
    let best = 0;
    for (const id of Object.keys(programs)) {
      const value = programValue(id,flow);
      const t = TECHNOLOGIES[id], path = doctrinePaths[id];
      const wait = path?.cost > row.research ? (path.cost-row.research)/Math.max(.001,flow) : 0;
      const attainable = Math.max(0,1-wait/investmentHorizon);
      const supplied = flow+1e-9 >= t.upkeep ? 1 : path && flow>0 ? .35*(flow/t.upkeep)**2 : 0;
      best = Math.max(best,value*attainable*supplied);
    }
    return best;
  }
  const outputValues = new Map();
  function output(gross) {
    if (!outputValues.has(gross)) {
      // Banking all output accelerates a design. Staffing a program gives
      // its benefits now while the remaining research can still accumulate.
      const banking = availableValue(row.research,gross);
      let best = banking;
      for (const id of Object.keys(programs)) {
        const value = programValue(id,gross);
        const t = TECHNOLOGIES[id];
        if (doctrinePaths[id]?.cost || gross+1e-9 < t.upkeep) continue;
        best = Math.max(best,value + availableValue(row.research,Math.max(0,gross-t.upkeep)));
      }
      outputValues.set(gross,Math.max(1.25*best,1.25*banking + doctrineValue(gross)*.45));
    }
    return outputValues.get(gross);
  }
  let futureFields;
  const cheapestField = unfundedFields.reduce((cost,site) => Math.min(cost,site.spec.cost),Infinity);
  function firstLabField(rate,labSite) {
    if (!unfundedFields.length || !labSite) return 0;
    const lab = labSite.satellite ? table.smallLab : table.laboratory;
    if (!lab?.researchTicks) return 0;
    const labCost = lab.cost + (labSite.id == null && labSite.satellite ? SATELLITE_COST : 0);
    if (labCost + cheapestField > budget) return 0;
    // A lab cannot slow today's passing army. Keep only positions with
    // recurring traffic, pricing their geometry once for all candidate labs.
    futureFields ??= unfundedFields.map(({n,spec,now}) => {
      const opportunity = values.futureField(n,spec);
      const displaced = Math.max(0,cashRate(now))*cashWeight+periodRate(now.troopTicks)*armyWeight;
      const cost = opportunity ? displaced*horizon+defenseValue(n,now)-financeGain(0,spec.cost,0,1) : 0;
      return {n,spec,now,opportunity,cost};
    }).filter(site => site.opportunity);
    if (!futureFields.length) return 0;
    const lostIncome = labSite.owner === player ? cashRate(buildingSpec(labSite,s)) : 0;
    const labFlow = row.goldRate - lostIncome + cashRate(lab);
    const route = pathTo('fluxBase'), wait = route.cost/rate;
    let best = 0;
    for (const {n,spec,now,opportunity,cost} of futureFields) {
      if (n.id === labSite.id || labCost+spec.cost > budget) continue;
      const cash = row.gold-reserve-labCost-spec.cost+labFlow*wait;
      const flow = labFlow-cashRate(now);
      if (cash < 0) continue;
      // Spending the last point on the blueprint leaves nothing in the
      // bank. Only the new lab's subsequent output can power the crossing.
      const field = fundedFieldValue(opportunity,cash+flow*horizon,rate*horizon,cashWeight);
      best = Math.max(best,field-cost);
    }
    return projected({cost:route.cost,value:best,window:investmentHorizon*1.4},0,rate);
  }
  function researchBenefit(rate,otherRate,labSite) {
    if (!(rate > 0)) return 0;
    const funded = output(otherRate+rate);
    const field = unfundedFields.length ? 1.25*firstLabField(rate,labSite) : 0;
    return Math.max(0,Math.max(funded,field) - output(otherRate));
  }
  return {projects,programs,availableValue,projected,researchBenefit,urgentShield};
}

export function researchOrders(ctx, propose) {
  const {s,player,row,values:v} = ctx;
  const plan = v.science, gross = row.grossResearchRate ?? row.researchRate;
  let nextWorth = 0;
  for (const p of plan.projects) {
    const id = p.first, status = technologyStatus(s,player,id,row);
    if (status.state !== 'available') continue;
    const lost = plan.availableValue(row.research,gross,id) - plan.availableValue(row.research-status.cost,gross,id);
    const gain = plan.projected(p,row.research,gross) - lost;
    if (gain <= status.cost*.35) continue;
    const order = id === 'missileBase' ? {type:'unlock',building:id} : {type:'unlock',tech:id};
    propose(79 + Math.min(65,gain) + (id === 'airDefense' ? Math.min(45,plan.urgentShield) : 0),order);
    nextWorth = Math.max(nextWorth,gain);
  }
  const selected = row.doctrine;
  const noUpkeep = plan.availableValue(row.research,gross);
  let bestValue = 0, choice = null, current = 0;
  for (const [id,benefit] of Object.entries(plan.programs)) {
    const cost = TECHNOLOGIES[id].upkeep;
    if (cost > gross + 1e-9 || (id !== selected && technologyStatus(s,player,id,row).state !== 'available')) continue;
    const delayed = noUpkeep - plan.availableValue(row.research, Math.max(0,gross-cost));
    // Changing a staffed program entails commissioning another one. Prefer
    // keeping it through small local fluctuations in traffic and repairs.
    const payoff = benefit * (selected === id ? 1 : Math.max(0,1 - DOCTRINE_WARMUP_TICKS / (perSecond * v.horizon))) - delayed;
    if (selected === id) current = payoff;
    if (payoff > bestValue) { bestValue = payoff; choice = id; }
  }
  if (choice && choice !== selected && bestValue > Math.max(1,current*1.25) && !nextWorth)
    propose(74 + Math.min(35,bestValue),{type:'doctrine',tech:choice});
  else if (!choice && selected && gross >= TECHNOLOGIES[selected].upkeep && current <= 0)
    propose(81 + Math.min(30,-current),{type:'doctrine',tech:null});
}
