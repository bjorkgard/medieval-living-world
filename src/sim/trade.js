// Horse carts between villages: a village with a market and a stable sends a cart with its surplus to the village
// most short of it, and fetches back what that village has to spare if it has a market too. Roads between villages
// come only from the carts' wear (villagers.js CART_WEAR). Methods mixed into Village (sim.js), like family.js.
// Trade ships: a village with a harbor sends its ship, crewed by two of its adults, to another harbor village by sea
// (World.seaRoute) on the same cargo rules with a larger hold; it always brings a return load (the receiver has a harbor).
import { DAY, TRADE_CAP, AGE, stageOf } from './defs.js';
import { abortTask, cartTask, crewTask, freeHorse, away } from './villagers.js';

export const CART_CAP = 24; // units a cart carries
export const SHIP_CAP = 48; // units a trade ship carries
const SHIP_GAP = DAY * 3; // at least this long from one sailing to the next
const SAIL_SPEED = 8; // m/s, about 3x walking
const FURL_AT = 20; // m from the berth the sail comes in (2.5 s at SAIL_SPEED), so it is furled on mooring
const SHIP_REST = 12; // seconds the ship lies at the other harbor
const BOARD_MAX = DAY * 2; // a crew not aboard by then (lost its way to the quay): the voyage is off
const MIN_LOAD = 6; // a cart does not set off for less
const CART_GAP = DAY * 2; // at least this long from one cart's departure to the next
const SET_OFF = [0.25, 0.55]; // part of the day (dayFrac) a cart sets off in
// Per head of the village: below WANT it is short; above KEEP x WANT it has a surplus to send (sawyers and quarriers
// stop at 60, so planks and stone are wanted lightly or a big village never has any spare). FLOOR: a small camp still
// wants this much (its first buildings need planks and stone whatever its size).
const WANT = { food: 1.5, grain: 0.1, planks: 0.25, stone: 0.25, tools: 0.1, cloth: 0.05, ale: 0.1 };
const FLOOR = { food: 20, grain: 0, planks: 12, stone: 10, tools: 2, cloth: 0, ale: 0 };
const KEEP = 2;
const CAPPED = new Set(['grain', 'cloth', 'ale']); // trade goods held to TRADE_CAP in a store (villagers.js spill)

const want = (v, k) => Math.max(FLOOR[k], WANT[k] * v.villagers.length);
// What to send from `from` to `to`: each good `to` is short of and `from` has spare, the most wanted (by share of
// its want) first, whole units, up to cap. {} when there is nothing.
function cargo(from, to, cap) {
  const out = {};
  const short = Object.keys(WANT).map((k) => {
    const room = CAPPED.has(k) ? TRADE_CAP - to.res[k] : Infinity;
    return [k, Math.min(want(to, k) - to.res[k], room), Math.floor(from.res[k] - KEEP * want(from, k))];
  }).filter(([, need, spare]) => need >= 1 && spare >= 1).sort((a, b) => b[1] / want(to, b[0]) - a[1] / want(to, a[0]));
  for (const [k, need, spare] of short) {
    const n = Math.min(Math.ceil(need), spare, cap);
    if (n < 1) continue;
    out[k] = n;
    cap -= n;
  }
  return out;
}
const units = (o) => Object.values(o).reduce((s, n) => s + n, 0);
const listGoods = (o) => {
  const parts = Object.entries(o).filter(([, n]) => n > 0).map(([k, n]) => `${n} ${k}`);
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0] || 'nothing';
};
// Into a store as a normal delivery: what does not fit under TRADE_CAP stays out (the caller keeps it).
function unload(v, goods) {
  for (const k in goods) {
    const n = CAPPED.has(k) ? Math.min(goods[k], Math.max(0, TRADE_CAP - v.res[k])) : goods[k];
    v.res[k] += n;
    goods[k] -= n;
  }
}
// A trip's goods into the home store at its end; over the cap grain is eaten (as spill does), cloth and ale dropped.
function landHome(v, trip) {
  for (const g of [trip.load, trip.back]) {
    unload(v, g);
    for (const k in g) if (g[k] > 0 && k === 'grain') v.res.food += g[k];
  }
}
const turn = (from, to, k) => {
  let d = to - from;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return from + d * k;
};

export const TradeLife = {
  // Planner tick: a cart sets off by day, one at a time, CART_GAP apart.
  planCart() {
    if (this.cart || this.t - this.cartT < CART_GAP) return;
    const f = this.dayFrac();
    if (f < SET_OFF[0] || f > SET_OFF[1]) return;
    if (!this.sendCart()) this.cartT = this.t - CART_GAP + DAY * 0.25; // nothing to send or no one to go: look again later today
  },

  // A cart to the village most short of what this one has spare: the trip, or null (no market, stable, free horse,
  // carter, or nothing wanted). force: now, whatever the hour or the last cart (dev hook, tests).
  sendCart(force = false) {
    if (this.cart || (!force && this.t - this.cartT < CART_GAP)) return null;
    const stable = this.complete('stable'), horse = stable && this.complete('market') && freeHorse(this, stable);
    if (!horse) return null;
    let to = null, load = null;
    for (const o of this.world.villages) {
      if (o === this || this.noWay?.get(o) > this.t) continue;
      const c = cargo(this, o, CART_CAP);
      if (units(c) > (load ? units(load) : 0)) { to = o; load = c; }
    }
    const carter = load && units(load) >= MIN_LOAD && this.pickCarter();
    if (!carter) return null;
    for (const k in load) this.res[k] -= load[k];
    abortTask(this, carter);
    carter.wait = 0;
    const trip = { id: this.nextId++, from: this, to, carter, horse, stable, load, back: {}, phase: 'out', t0: this.t };
    carter.cart = trip.id;
    horse.cargo = units(load);
    carter.task = cartTask(this, carter, trip);
    this.cart = trip;
    this.cartT = this.t;
    this.addLog(`${this.name}'s cart sets off for ${to.name} with ${listGoods(load)}.`);
    return trip;
  },

  // An adult at home and free, builders last (they leave a site short-handed).
  pickCarter() {
    return this.pickCrew(1)?.[0] || null;
  },
  // n such adults, or null; at: the nearest to it first (a ship's crew, so it is soon aboard).
  pickCrew(n, at = null) {
    const ok = (v) => stageOf(v.age) === 'adult' && v.age < AGE.ELDER - 0.5 && !away(v) && !v.hike && !v.ev && !v.inBoat && !v.mount && !v.arriving;
    const c = this.villagers.filter(ok);
    if (at) c.sort((a, b) => Math.hypot(a.x - at.x, a.z - at.z) - Math.hypot(b.x - at.x, b.z - at.z));
    const out = [...c.filter((v) => v.job !== 'builder'), ...c.filter((v) => v.job === 'builder')].slice(0, n);
    return out.length === n ? out : null;
  },

  // At the receiver's depot: unload, then load what it can spare that this village lacks (only from a market).
  cartArrive(trip) {
    const { to } = trip, sent = { ...trip.load };
    unload(to, trip.load);
    for (const k in sent) sent[k] -= trip.load[k];
    if (to.complete('market')) {
      trip.back = cargo(to, this, CART_CAP - units(trip.load));
      for (const k in trip.back) to.res[k] -= trip.back[k];
    }
    trip.phase = 'back';
    trip.horse.cargo = units(trip.load) + units(trip.back);
    this.addLog(`${this.name}'s cart arrives in ${to.name}.`);
    to.addLog(`A cart from ${this.name} arrives with ${listGoods(sent)}${units(trip.back) ? `, and takes back ${listGoods(trip.back)}` : ''}.`);
  },

  // Home (or turned back): what is on the cart goes into this village's store; the carter is free again.
  // phase 'home': past the own depot, only the horse still to put back.
  cartHome(trip, failed = false) {
    landHome(this, trip);
    trip.horse.cargo = 0;
    trip.carter.cart = 0;
    this.cart = null;
    if (!failed || trip.phase === 'home') this.addLog(`${this.name}'s cart is home again.`);
    else if (trip.phase === 'out') {
      (this.noWay ||= new Map()).set(trip.to, this.t + DAY * 6); // don't pick a village the cart could not reach again at once
      this.addLog(`${this.name}'s cart turns back: there is no way through to ${trip.to.name}.`);
    }
    else this.addLog(`${this.name}'s cart finds no way home from ${trip.to.name}; its goods are carried in by hand.`);
  },

  // Planner tick: the ship sails by day, SHIP_GAP apart.
  planShip() {
    if (!this.ship || this.voyage || this.t - this.shipT < SHIP_GAP) return;
    const f = this.dayFrac();
    if (f < SET_OFF[0] || f > SET_OFF[1]) return;
    if (!this.sendShip()) this.shipT = this.t - SHIP_GAP + DAY * 0.25; // nothing wanted, no crew or no way: later today
  },

  // The ship to the harbor village most short of what this one has spare that it can reach by sea: the voyage, or
  // null (no harbor or ship in port, no crew, nothing wanted, no sea route). force: now, whatever the hour or gap.
  sendShip(force = false) {
    const harbor = this.complete('harbor');
    if (!harbor || !this.ship || this.voyage || (!force && this.t - this.shipT < SHIP_GAP)) return null;
    const offers = this.world.villages.filter((o) => o !== this && o.complete('harbor'))
      .map((o) => [o, cargo(this, o, SHIP_CAP)]).filter(([, c]) => units(c) >= MIN_LOAD).sort((x, y) => units(y[1]) - units(x[1]));
    const crew = offers.length && this.pickCrew(2, harbor);
    if (!crew) return null;
    for (const [to, load] of offers) {
      const route = this.seaRoute(this.ship.home, to.complete('harbor').berths[1]);
      if (!route) continue;
      for (const k in load) this.res[k] -= load[k];
      const trip = { id: this.nextId++, from: this, to, crew, harbor, load, back: {}, phase: 'board', route, aboard: new Set(), t0: this.t };
      this.voyage = trip;
      this.shipT = this.t;
      for (const v of crew) {
        abortTask(this, v);
        v.wait = 0;
        v.ship = trip.id;
        v.task = crewTask(this, v, trip);
      }
      this.addLog(`${this.name}'s ship sails for ${to.name} with ${listGoods(load)}.`);
      return trip;
    }
    return null;
  },

  // Each step (Village.step): the crew boards at the quay, the ship sails the route with its sail set, lies at the
  // other harbor a while and sails home; in port the sail is furled and the bow swings to the berth's heading.
  sailShip(dt) {
    const s = this.ship, trip = this.voyage;
    if (!s) return;
    const sailing = !!trip && (trip.phase === 'out' || trip.phase === 'back');
    const end = sailing && trip.path.at(-1), set = sailing && Math.hypot(end[0] - s.x, end[1] - s.z) > FURL_AT;
    s.sail += ((set ? 1 : 0) - s.sail) * Math.min(1, dt * (set ? 0.6 : 2)); // furled before it moors
    if (trip?.phase === 'board') {
      const crew = trip.crew.filter((v) => this.villagers.includes(v));
      if (crew.length && crew.every((v) => trip.aboard.has(v.id))) Object.assign(trip, { phase: 'out', path: trip.route, pi: 1 });
      else if (!crew.length || this.t - trip.t0 > BOARD_MAX) this.shipHome(trip, true);
    } else if (trip?.phase === 'rest' && this.t >= trip.until) Object.assign(trip, { phase: 'back', path: [...trip.route].reverse(), pi: 1 });
    if (!sailing) {
      s.heading = turn(s.heading, trip?.phase === 'rest' ? trip.to.ship?.home[2] ?? s.heading : s.home[2], Math.min(1, dt * 0.4));
      return;
    }
    const p = trip.path;
    let d = SAIL_SPEED * dt;
    while (d > 0 && trip.pi < p.length) {
      const [tx, tz] = p[trip.pi], dx = tx - s.x, dz = tz - s.z, L = Math.hypot(dx, dz);
      if (L <= d) { s.x = tx; s.z = tz; d -= L; trip.pi++; continue; }
      s.x += (dx / L) * d; s.z += (dz / L) * d;
      s.heading = turn(s.heading, Math.atan2(dx, dz), Math.min(1, dt * 1.5));
      d = 0;
    }
    if (trip.pi < p.length) return;
    if (trip.phase === 'out') this.shipArrive(trip);
    else this.shipHome(trip);
  },

  // At the other harbor: unload, then take on what it can spare that this village lacks.
  shipArrive(trip) {
    const { to } = trip, sent = { ...trip.load };
    unload(to, trip.load);
    for (const k in sent) sent[k] -= trip.load[k];
    if (to.complete('market') || to.complete('harbor')) {
      trip.back = cargo(to, this, SHIP_CAP - units(trip.load));
      for (const k in trip.back) to.res[k] -= trip.back[k];
    }
    Object.assign(trip, { phase: 'rest', until: this.t + SHIP_REST });
    this.addLog(`${this.name}'s ship arrives in ${to.name}.`);
    to.addLog(`A ship from ${this.name} arrives with ${listGoods(sent)}${units(trip.back) ? `, and takes on ${listGoods(trip.back)}` : ''}.`);
  },

  // Moored at home again (or the voyage called off before it sailed): the goods go into the store, the crew ashore.
  shipHome(trip, failed = false) {
    landHome(this, trip);
    [this.ship.x, this.ship.z] = this.ship.home;
    trip.phase = 'done';
    for (const v of trip.crew) v.ship = 0;
    this.voyage = null;
    this.addLog(failed ? `${this.name}'s ship stays in port: its crew never came aboard.` : `${this.name}'s ship is home again.`);
  },
};
