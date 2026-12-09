// Horse carts between villages: a village with a market and a stable sends a cart with its surplus to the village
// most short of it, and fetches back what that village has to spare if it has a market too. Roads between villages
// come only from the carts' wear (villagers.js CART_WEAR). Methods mixed into Village (sim.js), like family.js.
import { DAY, TRADE_CAP, AGE, stageOf } from './defs.js';
import { abortTask, cartTask, freeHorse, away } from './villagers.js';

export const CART_CAP = 24; // units a cart carries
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
      if (o === this) continue;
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
    const ok = (v) => stageOf(v.age) === 'adult' && v.age < AGE.ELDER - 0.5 && !away(v) && !v.hike && !v.ev && !v.inBoat && !v.mount && !v.arriving;
    const c = this.villagers.filter(ok);
    return c.find((v) => v.job !== 'builder') || c[0] || null;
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
    for (const g of [trip.load, trip.back]) {
      unload(this, g);
      for (const k in g) if (g[k] > 0 && k === 'grain') this.res.food += g[k]; // over the cap: eaten, as spill does
    }
    trip.horse.cargo = 0;
    trip.carter.cart = 0;
    this.cart = null;
    if (!failed || trip.phase === 'home') this.addLog(`${this.name}'s cart is home again.`);
    else if (trip.phase === 'out') this.addLog(`${this.name}'s cart turns back: there is no way through to ${trip.to.name}.`);
    else this.addLog(`${this.name}'s cart finds no way home from ${trip.to.name}; its goods are carried in by hand.`);
  },
};
