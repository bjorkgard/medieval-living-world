// Horse carts between villages (phase 4): a market village sends its surplus where another village is short, and
// the carts' wear makes a road between them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSimulation, Village, DAY, ROAD_WEAR } from '../src/sim/sim.js';
import { updateVillager } from '../src/sim/villagers.js';
import { CART_CAP } from '../src/sim/trade.js';
import { pickSite, pickEntry } from '../src/world/worldgen.js';
import { mulberry32 } from '../src/core/rng.js';
import { HALF } from '../src/world/terrain.js';

const SEED = 12345;
const GOODS = ['food', 'grain', 'planks', 'stone', 'tools', 'cloth', 'ale'];

// A complete building, built through its last stage so its animals arrive as in a game.
function finish(v, type) {
  const p = v.findPlot(type);
  assert.ok(p, `room for a ${type}`);
  const b = v.addBuilding(type, p.x, p.z, p.rot, 4);
  v.addWork(b, 1e9);
  return b;
}

// Village 0 with a market and a stable, and a second village (a fresh camp) 350+ m away that village 0 can reach.
function twoVillages(receiverMarket = false) {
  const w = createSimulation(SEED), a = w.villages[0];
  const rng = mulberry32(7);
  let site = null;
  for (let i = 0; i < 4 && !site; i++) {
    const s = pickSite(w.terrain, rng, HALF - 40, (x, z) => Math.hypot(x - a.center.x, z - a.center.z) >= 350 + i * 40);
    if (s && w.findPath(a.center.x, a.center.z, s.x, s.z)) site = s;
  }
  assert.ok(site, 'a reachable second site');
  site.y = w.terrain.heightAt(site.x, site.z);
  const b = new Village(w, { index: 1, name: w.names[1], seed: SEED + 1, site, entry: pickEntry(w.terrain, site, true) });
  w.villages.push(b);
  for (const t of ['market', 'stable']) finish(a, t);
  if (receiverMarket) finish(b, 'market');
  // a rich sender, a poor receiver
  Object.assign(a.res, { food: 400, planks: 200, stone: 200, tools: 20, grain: 12 });
  Object.assign(b.res, { food: 4, planks: 0, stone: 0, tools: 0, grain: 0 });
  return { w, a, b };
}

const sum = (a, b) => Object.fromEntries(GOODS.map((k) => [k, a.res[k] + b.res[k]]));
const units = (o) => Object.values(o).reduce((s, n) => s + n, 0);
const horses = (v) => v.livestock.filter((x) => x.kind === 'horse');

// Moves only the carter (and the clock), so nothing else eats, makes or uses goods. Returns the steps taken.
function drive(w, a, trip, onStep = () => {}) {
  const v = trip.carter;
  let i = 0;
  for (; i < 200000 && a.cart === trip; i++) {
    w.t += 0.1;
    if (w.dayIndex() !== w.lastDay) { w.lastDay = w.dayIndex(); w.roads.decay(); }
    updateVillager(a, v, 0.1);
    onStep(i);
  }
  return i;
}

test('a cart takes the surplus to the poorer village and comes home; no goods made or lost', () => {
  const { w, a, b } = twoVillages();
  const total0 = sum(a, b), a0 = { ...a.res }, b0 = { ...b.res };
  const trip = a.sendCart(true);
  assert.ok(trip, 'a cart sets off');
  assert.equal(trip.to, b);
  const load = { ...trip.load };
  assert.ok(units(load) > 0 && units(load) <= CART_CAP, `load ${JSON.stringify(load)}`);
  for (const k in load) assert.equal(a.res[k], a0[k] - load[k], `sender gave ${k}`);
  const s0 = sum(a, b);
  for (const k of GOODS) assert.equal(s0[k] + (load[k] || 0), total0[k], `${k} on its way`);
  const carter = trip.carter, horse = trip.horse;
  assert.equal(carter.cart, trip.id);
  assert.equal(horse.rider, carter.id);
  let arrived = false, inTransit = null, sawCart = false;
  drive(w, a, trip, () => {
    if (horse.out === 'cart') sawCart = true;
    if (!arrived && trip.phase === 'back') {
      arrived = true;
      for (const k in load) assert.equal(b.res[k], b0[k] + load[k], `receiver got ${k}`);
      inTransit = units(trip.back);
    }
  });
  assert.ok(arrived, 'the cart arrived');
  assert.equal(inTransit, 0, 'no return load from a village without a market');
  assert.ok(sawCart, 'the horse was hitched to the cart');
  assert.equal(a.cart, null, 'the trip is over');
  assert.equal(carter.cart, 0, 'the carter is home');
  assert.equal(carter.mount, null);
  assert.ok(!horse.out && !horse.rider, 'horse back in the stable');
  assert.deepEqual(sum(a, b), total0, 'goods conserved over the round trip');
  assert.ok(a.log.some((e) => /cart sets off for/.test(e.msg) && e.msg.includes(b.name)));
  assert.ok(a.log.some((e) => /arrives in/.test(e.msg)));
  assert.ok(a.log.some((e) => /is home again/.test(e.msg)));
  assert.ok(b.log.some((e) => e.msg.includes(a.name) && /cart/.test(e.msg)), 'the receiver logs the arrival');
});

test('a receiver with a market sends its own surplus back; goods conserved', () => {
  const { w, a, b } = twoVillages(true);
  a.res.tools = 0; b.res.tools = 20; // the receiver has tools to spare, the sender none
  const total0 = sum(a, b);
  const trip = a.sendCart(true);
  assert.ok(trip);
  let back = null;
  drive(w, a, trip, () => { if (!back && trip.phase === 'back') back = { ...trip.back }; });
  assert.ok(back && units(back) > 0, `a return load: ${JSON.stringify(back)}`);
  assert.deepEqual(sum(a, b), total0);
});

test('one cart at a time, never without a free horse, never with nothing wanted', () => {
  const { a } = twoVillages();
  assert.ok(a.sendCart(true));
  assert.equal(a.sendCart(true), null, 'a second cart while one is out');
  const { a: a2 } = twoVillages();
  for (const h of horses(a2)) h.rider = -1;
  assert.equal(a2.sendCart(true), null, 'no free horse');
  const { a: a3, b: b3 } = twoVillages();
  Object.assign(b3.res, { food: 900, planks: 900, stone: 900, tools: 90, grain: 12, cloth: 12, ale: 12 });
  assert.equal(a3.sendCart(true), null, 'nothing the receiver is short of');
});

test('a cart whose way is blocked turns back and returns its goods', () => {
  const { w, a, b } = twoVillages();
  const total0 = sum(a, b), a0 = { ...a.res };
  const trip = a.sendCart(true);
  w.findPath = () => null; // no way anywhere
  drive(w, a, trip);
  assert.equal(a.cart, null);
  assert.equal(trip.carter.cart, 0);
  assert.ok(!trip.horse.out && !trip.horse.rider);
  assert.deepEqual(sum(a, b), total0);
  for (const k of GOODS) assert.equal(a.res[k], a0[k], `${k} back home`);
  assert.ok(a.log.some((e) => /turns back/.test(e.msg)));
});

// A third village c, reachable from a, with b (from twoVillages) made unreachable: b is the poorer, so the better target.
function threeVillages() {
  const { w, a, b } = twoVillages();
  const rng = mulberry32(99), far = (s, o) => Math.hypot(s.x - o.center.x, s.z - o.center.z) >= 350;
  let site = null;
  for (let i = 0; i < 6 && !site; i++) {
    const s = pickSite(w.terrain, rng, HALF - 40, (x, z) => far({ x, z }, a) && far({ x, z }, b));
    if (s && w.findPath(a.center.x, a.center.z, s.x, s.z)) site = s;
  }
  assert.ok(site, 'a reachable third site');
  site.y = w.terrain.heightAt(site.x, site.z);
  const c = new Village(w, { index: 2, name: w.names[2], seed: SEED + 2, site, entry: pickEntry(w.terrain, site, true) });
  w.villages.push(c);
  Object.assign(c.res, { food: 60, planks: 20, stone: 20, tools: 2, grain: 0 });
  const find = w.findPath.bind(w);
  w.findPath = (x0, z0, x1, z1) => (Math.hypot(x1 - b.center.x, z1 - b.center.z) < 150 ? null : find(x0, z0, x1, z1));
  return { w, a, b, c };
}

test('a cart turned back on the way out leaves that village alone for six days', () => {
  const { w, a, b, c } = threeVillages();
  const trip = a.sendCart(true);
  assert.ok(trip.to === b, 'b is the better target first');
  let mark = null; // when the cart turned back
  drive(w, a, trip, () => { if (mark === null && a.noWay?.has(b)) mark = w.t; });
  assert.ok(mark !== null, 'the cart turned back');
  assert.ok(a.log.some((e) => /turns back/.test(e.msg)));
  Object.assign(a.res, { food: 400, planks: 200, stone: 200 });
  Object.assign(c.res, { food: 4, planks: 0, stone: 0, tools: 0 }); // c is short too
  w.t = mark + DAY * 5.9;
  const t1 = a.sendCart(true);
  assert.ok(t1, 'a cart goes out while b is skipped');
  assert.ok(t1.to === c, 'the cart goes to c, not b');
  drive(w, a, t1);
  assert.ok(a.cart === null && !a.log.some((e) => /finds no way home/.test(e.msg)), 'the cart to c got home');
  w.t = mark + DAY * 6 + 1;
  Object.assign(a.res, { food: 400, planks: 200, stone: 200 });
  assert.ok(a.sendCart(true)?.to === b, 'b is tried again after six days');
});

test('a cart that fails on the way home does not mark its village unreachable', () => {
  const { w, a, b } = twoVillages();
  const trip = a.sendCart(true);
  drive(w, a, trip, () => { if (trip.phase === 'back') w.findPath = () => null; });
  assert.ok(a.log.some((e) => /finds no way home/.test(e.msg)));
  Object.assign(a.res, { food: 400, planks: 200, stone: 200 });
  assert.ok(a.sendCart(true)?.to === b, 'b is still a target');
});

test('carters are away: no events, weddings or job counts', () => {
  const { a } = twoVillages();
  const trip = a.sendCart(true);
  const v = trip.carter, job = v.job;
  a.assignJobs();
  assert.equal(v.job, job, 'jobs are handed out without the carter');
  assert.ok(a.villagers.includes(v), 'still a villager of the sender');
  assert.ok(!a.pickSettlers()?.includes(v), 'never picked as a settler while away');
});

test('after many round trips a dirt road joins the two villages', () => {
  const { w, a, b } = twoVillages();
  const N_TRIPS = 14;
  for (let n = 0; n < N_TRIPS; n++) {
    Object.assign(a.res, { food: 400, planks: 200, stone: 200 });
    Object.assign(b.res, { food: 4, planks: 0, stone: 0 });
    const trip = a.sendCart(true);
    assert.ok(trip, `trip ${n}`);
    drive(w, a, trip);
  }
  const stable = a.complete('stable'), dest = b.complete('market') || b.stockpile;
  const [sx, sz] = a.doorOf(stable), [tx, tz] = b.doorOf(dest);
  const cells = w.pf.find(sx, sz, tx, tz);
  assert.ok(cells && cells.length > 100, 'a long route');
  const road = cells.filter((k) => w.roads.wear[k] >= ROAD_WEAR).length;
  console.log(`road after ${N_TRIPS} round trips: ${road} of ${cells.length} route cells at ROAD_WEAR`);
  assert.ok(road >= cells.length * 0.8, `road on ${road} of ${cells.length} cells (${((road / cells.length) * 100).toFixed(0)}%)`);
});

// Natural play: villages grow, found others, build markets and trade on their own.
for (const seed of [12345, 2024]) {
  test(`long run seed ${seed}: carts run without errors, stuck carters or lost horses`, () => {
    const w = createSimulation(seed);
    const trips = new Set(), started = new Map(), problems = [];
    const DAYS = 330;
    for (let i = 0; i < (DAYS * DAY) / 0.1; i++) {
      w.update(0.1);
      if (i % 50) continue;
      for (const v of w.villages) {
        for (const k in v.res) if (!Number.isFinite(v.res[k]) || v.res[k] < -1e-9) problems.push(`${v.name} ${k}=${v.res[k]} t=${w.t | 0}`);
        if (v.cart) {
          trips.add(v.cart);
          if (!started.has(v.cart)) started.set(v.cart, w.t);
          if (w.t - started.get(v.cart) > DAY * 15) problems.push(`${v.name} cart out since ${started.get(v.cart) | 0} t=${w.t | 0}`);
          if (!v.villagers.includes(v.cart.carter)) problems.push(`${v.name} carter gone`);
        }
        const carters = v.villagers.filter((x) => x.cart);
        if (carters.length > (v.cart ? 1 : 0)) problems.push(`${v.name} ${carters.length} carters t=${w.t | 0}`);
        const stable = v.complete('stable');
        if (stable) {
          const hs = v.livestock.filter((x) => x.yard === stable.id && x.kind === 'horse');
          if (hs.length !== stable.herd) problems.push(`${v.name} horses ${hs.length} herd ${stable.herd}`);
          const riders = hs.filter((x) => x.rider).map((x) => x.rider);
          if (new Set(riders).size !== riders.length) problems.push(`${v.name} a villager on two horses`);
          for (const h of hs) if (h.out === 'cart' && !(v.cart && v.cart.horse === h)) problems.push(`${v.name} stray cart horse ${h.id}`);
        }
      }
      if (problems.length > 5) break;
    }
    assert.deepEqual(problems.slice(0, 5), []);
    console.log(`seed ${seed}: ${w.villages.length} villages, ${trips.size} cart trips, markets ${w.villages.filter((v) => v.complete('market')).length}`);
  });
}
