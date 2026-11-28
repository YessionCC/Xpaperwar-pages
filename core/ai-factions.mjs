import { marchPrice } from './territory.mjs';
import { siegePoints, TICK_MS } from './rules.mjs';

const fraction = value => Math.max(0,Math.min(1,value));

// Each observer prices the same public marches from its own side of the front.
// All estimates expire with this decision, including a neighbour's value as a buffer.
export function factionInterests(s, player, rows, forces, traffic, travel) {
  const alive = rows.filter(r => r.eliminatedAt == null && (r.army || r.land));
  if (alive.length < 3 || !rows[player].land) return null;
  const matrix = () => rows.map(() => new Float64Array(rows.length));
  const deployed = matrix(), recent = matrix(), reach = matrix();
  const counter = new Float64Array(s.nodes.length);
  const activeOrigins = new Float64Array(s.nodes.length);
  const army = new Float64Array(rows.length);
  for (const n of s.nodes) {
    const owner = n.owner;
    for (const side of alive) {
      const troops = forces[n.id][side.id];
      army[side.id] += troops;
      if (owner != null && owner !== side.id) deployed[side.id][owner] += troops;
    }
    for (const f of traffic[n.id]) {
      const troops = f.count*f.strength;
      army[f.player] += troops;
      if (owner != null && owner !== f.player) deployed[f.player][owner] += troops;
      if (owner === player && f.player !== player && s.nodes[f.from].owner === f.player)
        activeOrigins[f.from] += troops;
    }
  }
  const power = rows.map(r => army[r.id] + Math.min(Math.max(0,r.capacity-r.army),35*r.troopRate) +
    3*r.nativeSites + Math.min(30,6*Math.max(0,r.goldRate)) + Math.min(15,7*r.grossResearchRate) +
    Math.min(16,.7*Math.sqrt(Math.max(0,r.gold))));
  // A column may appear in the order log as well as at its destination.
  // Count the larger estimate when measuring an attack.
  for (const e of s.events) {
    const m = e.march, age = s.tick-e.tick;
    if (!m || m.toOwner == null || m.player === m.toOwner || age >= 300) continue;
    const force = m.count*(1-age/300);
    recent[m.player][m.toOwner] += force;
    if (m.toOwner === player) {
      if (s.nodes[m.from]?.owner === m.player) counter[m.from] += force;
      if (s.nodes[m.to]?.owner === m.player) counter[m.to] += force;
    }
  }
  for (const m of s.missiles) {
    if (m.cancelled || m.defensive || m.impact < s.tick) continue;
    const n = s.nodes[m.to];
    if (n.owner == null || n.owner === m.player) continue;
    const force = 4 + Math.min(30,m.fraction*n.troops[n.owner]+m.siege*.12);
    recent[m.player][n.owner] += force;
    if (n.owner === player && s.nodes[m.from].owner === m.player) counter[m.from] += force;
  }
  const advantage = (stronger,weaker) =>
    fraction((power[stronger]-1.12*power[weaker])/Math.max(22,.75*power[weaker]));
  // A large garrison beyond a mountain or an unbridged channel exerts no
  // immediate pressure. Only price the strongest affordable approach per pair.
  for (const from of s.nodes) {
    const a = from.owner;
    if (a == null || a === player || from.phase !== 'idle' || !advantage(a,player)) continue;
    const count = from.troops[a]-4;
    if (count < 6) continue;
    const strength = forces[from.id][a]*count/from.troops[a];
    for (const to of s.nodes) {
      const b = to.owner, ticks = travel[from.id][to.id];
      if (b == null || a === b || ticks >= 120) continue;
      const nearby = strength*(1-ticks/120);
      if (nearby <= reach[a][b]) continue;
      const fare = marchPrice(s,a,from,to,count);
      const cash = rows[a].gold + Math.max(0,rows[a].goldRate)*ticks*TICK_MS/1000;
      reach[a][b] = Math.max(reach[a][b],nearby*fraction(cash/Math.max(1,fare)));
    }
  }
  const scale = army.map(strength => Math.max(12,Math.min(48,.21*strength)));
  const attack = deployed.map((row,a) => row.map((amount,b) =>
    fraction((Math.max(amount,.8*recent[a][b])-2)/scale[b])));
  const exposed = (a,b) => fraction(reach[a][b]/scale[b]);
  const stance = new Float64Array(rows.length);
  for (const {id: rival} of alive) {
    if (rival === player) continue;
    let away = 0, buffer = 0, commonPressure = 0;
    for (const {id: third} of alive) {
      if (third === rival || third === player) continue;
      away += deployed[rival][third];
      const danger = advantage(third,player);
      if (!danger) continue;
      const common = Math.min(danger,advantage(third,rival));
      const here = attack[third][player], there = Math.max(attack[third][rival],attack[rival][third]);
      const canContain = fraction(army[rival]/Math.max(15,.42*army[third]));
      const ourBorder = exposed(third,player), theirBorder = exposed(third,rival);
      const sharedFront = Math.max(here*(.60+.40*Math.max(there,theirBorder)),
        there*(.32+.68*Math.max(here,ourBorder)), .42*canContain*ourBorder*theirBorder);
      // Starting another war also ties down our own army when the neighbour
      // is strong enough to contest the invader on its own.
      buffer = Math.max(buffer,common*sharedFront,danger*here*.72);
      commonPressure = Math.max(commonPressure,common*here*there);
    }
    const direct = attack[rival][player], flank = fraction(away/Math.max(12,.42*army[rival]));
    const leading = advantage(rival,player), border = exposed(rival,player);
    const pressure = direct*.32 + leading*(.14*border + .80*direct + flank*(.40+.50*border));
    // A direct attack reduces restraint. Two smaller powers trading blows
    // can still both gain by diverting their next offensive to their common rival.
    stance[rival] = fraction(pressure) - buffer*(1-direct) - .75*commonPressure*direct;
  }
  const sites = s.nodes.map(n => {
    if (n.owner === player) return 0;
    // Capturing land affects the owner; fighting at a third party's crossing
    // also affects the factions whose columns have actually arrived or are near.
    const line = forces[n.id].slice();
    for (const f of traffic[n.id]) if (f.eta <= 65) line[f.player] += f.count*f.strength;
    const holding = n.owner == null ? 0 : 12;
    let weight = holding, value = holding*(stance[n.owner] ?? 0), claimant = null;
    for (const {id} of alive) {
      if (id === player) continue;
      weight += line[id];
      value += stance[id]*line[id];
      if (id !== n.owner && line[id] > (line[claimant] ?? 0)) claimant = id;
    }
    let interest = weight ? value/weight : 0;
    if (n.owner == null) return interest;
    const owner = stance[n.owner];
    // Marching into a neighbour's town fights its garrison. An incoming army
    // of the common rival doesn't turn that neighbour's town into a free flank.
    if (claimant != null && owner < 0 && stance[claimant] > owner) {
      const fighting = forces[n.id][claimant];
      const overrun = fraction((fighting-line[n.owner]-.5*Math.sqrt(siegePoints(n)))/Math.max(8,fighting));
      interest = owner + overrun*(interest-owner);
    } else if (claimant != null && owner > 0 && stance[claimant] < interest) {
      // Arriving behind a neighbour who can already take the city would
      // start a battle with its army and relieve the side we meant to check.
      const opposition = weight-holding-line[claimant]+line[player];
      const margin = line[claimant]-opposition-Math.sqrt(siegePoints(n))*.5-3*n.turretReady.length;
      const takeover = fraction(margin/Math.max(8,line[claimant]*.5));
      interest += takeover*(stance[claimant]-interest);
    }
    // Price a counterattack on the origin of a raid or on a town it just took.
    const counterattack = fraction(Math.max(counter[n.id],activeOrigins[n.id])/scale[player]);
    return interest + counterattack*(Math.max(interest,.6)-interest);
  });
  return {stance,sites};
}

export function factionMarchValue(ctx, destination, objective, count, eta) {
  const views = ctx.factions;
  if (!views) return 0;
  if (destination === objective && destination.owner === ctx.player) {
    const line = ctx.at(destination,Math.max(45,eta));
    const short = Math.max(0,1.12*ctx.opposition(line)-line[ctx.player]);
    if (!short) return 0;
    const pressure = line.reduce((sum,n,id) => sum + n*Math.max(0,views.stance[id]),0);
    return 24*fraction(pressure/Math.max(8,ctx.opposition(line)))*fraction(short/Math.max(5,count));
  }
  let interest = views.sites[objective.id];
  if (objective !== destination)
    interest = interest*.55 + views.sites[destination.id]*.45;
  if (interest >= 0) return interest*(12 + 17*fraction(count/Math.max(6,Math.min(26,ctx.row.army*.13))));
  const line = ctx.at(objective,Math.min(120,eta));
  const opposing = objective.owner == null ? ctx.opposition(line) : line[objective.owner]+.5*ctx.counterforce[objective.id];
  const attrition = fraction(Math.min(count,opposing)/Math.max(6,ctx.row.army*.10));
  const commitment = fraction(count/Math.max(10,ctx.row.army*.28));
  return interest*(38 + 32*commitment + 32*attrition)/(1+.65*line[ctx.player]/Math.max(8,count));
}
