// Harbors, trade ships and lighthouses (phase 5): sea-side villages build a harbor whose ship carries goods to other
// harbor villages over the sea, and a lighthouse once they have a harbor.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSimulation, Village, DAY } from '../src/sim/sim.js';
import { updateVillager } from '../src/sim/villagers.js';
import { SHIP_CAP } from '../src/sim/trade.js';
import { pickSite, pickEntry } from '../src/world/worldgen.js';
import { mulberry32 } from '../src/core/rng.js';
import { N, HALF, WATER_DEEP } from '../src/world/terrain.js';

const GOODS = ['food', 'grain', 'planks', 'stone', 'tools', 'cloth', 'ale'];
const sum = (vs) => Object.fromEntries(GOODS.map((k) => [k, vs.reduce((s, v) => s + v.res[k], 0)]));
const units = (o) => Object.values(o).reduce((s, n) => s + n, 0);

// Sea within r metres of (x, z).
function seaNear(T, x, z, r) {
  for (let dz = -r; dz <= r; dz += 4) for (let dx = -r; dx <= r; dx += 4) {
    if (dx * dx + dz * dz > r * r) continue;
    const k = T.cellOf(x + dx, z + dz);
    if (k >= 0 && T.sea[k]) return true;
  }
  return false;
}

// A complete building, built through its last stage (reach: plot radius, for a camp too small to reach the shore).
function finish(v, type, reach) {
  const p = v.findPlot(type, undefined, reach);
  assert.ok(p, `room for a ${type}`);
  const b = v.addBuilding(type, p.x, p.z, p.rot, 4);
  if (b.model === 'harbor') v.planPier(b, true);
  v.addWork(b, 1e9);
  return b;
}

// Village 0 of seed 2024 (59 m from the sea) and a second camp on the coast 350+ m away, both with a complete harbor.
function twoHarbors(seed = 2024) {
  const w = createSimulation(seed), a = w.villages[0], T = w.terrain;
  const rng = mulberry32(7);
  const site = pickSite(T, rng, HALF - 40, (x, z) => Math.hypot(x - a.center.x, z - a.center.z) >= 350 && seaNear(T, x, z, 70));
  assert.ok(site, 'a second coastal site');
  site.y = T.heightAt(site.x, site.z);
  const b = new Village(w, { index: 1, name: w.names[1], seed: seed + 1, site, entry: pickEntry(T, site, true) });
  w.villages.push(b);
  for (const v of [a, b]) finish(v, 'harbor', 150);
  Object.assign(a.res, { food: 400, planks: 200, stone: 200, tools: 20, grain: 12 });
  Object.assign(b.res, { food: 4, planks: 0, stone: 0, tools: 0, grain: 0 });
  return { w, a, b };
}

// Moves only the crew, the ship and the clock, so nothing else eats, makes or uses goods. Returns the steps taken.
function sail(w, a, trip, onStep = () => {}) {
  let i = 0;
  for (; i < 200000 && a.voyage === trip; i++) {
    w.t += 0.1;
    for (const v of trip.crew) if (a.villagers.includes(v)) updateVillager(a, v, 0.1);
    a.sailShip(0.1);
    onStep(i);
  }
  for (let j = 0; j < 2000 && trip.crew.some((v) => v.task); j++) for (const v of trip.crew) if (v.task) updateVillager(a, v, 0.1);
  return i;
}

test('the sea mask holds the open sea, not lakes or the river', () => {
  for (const seed of [12345, 2024, 3]) {
    const T = createSimulation(seed).terrain;
    let n = 0;
    for (let k = 0; k < N * N; k++) if (T.sea[k]) { n++; assert.equal(T.water[k], WATER_DEEP, `sea cell ${k} is deep water`); }
    assert.ok(n > N * N * 0.1, `seed ${seed}: sea on ${n} cells`);
    for (const l of T.lakes) {
      const k = T.cellOf(l.x, l.z);
      assert.equal(T.water[k], WATER_DEEP, 'the lake centre is deep water');
      assert.equal(T.sea[k], 0, `seed ${seed}: lake at ${l.x | 0},${l.z | 0} is not sea`);
    }
    for (const [x, z] of T.river.slice(5, -30)) {
      const k = T.cellOf(x, z);
      if (k >= 0 && T.coastD(x, z) > 20) assert.equal(T.sea[k], 0, 'river cells are not sea');
    }
    for (let k = 0; k < N * N; k++) if (T.seaNav[k]) assert.equal(T.sea[k], 1);
  }
});

test('a harbor is never placed on a lake or river shore', () => {
  for (const seed of [12345, 2024, 3]) {
    const w = createSimulation(seed), T = w.terrain;
    for (const l of T.lakes) {
      // a camp on the lake shore: a fishing hut fits, a harbor does not
      const site = { x: l.x + l.r * 1.6, z: l.z, y: T.heightAt(l.x + l.r * 1.6, l.z) };
      const v = new Village(w, { index: w.villages.length, name: 'Lakeby', seed: 99, site, entry: pickEntry(T, site, true) });
      w.villages.push(v);
      const p = v.findPlot('harbor', undefined, 60);
      if (p) assert.ok(seaNear(T, p.x, p.z, 30), `seed ${seed}: a harbor by lake ${l.x | 0},${l.z | 0} must face the sea`);
      for (const k of v.shoreCells(v.center, 400, true)) {
        const [x, z] = T.cellCenter(k), g = v.waterGrad(x, z);
        let sea = 0;
        for (let s = 8; s <= 26; s += 3) { const kk = T.cellOf(x + g[0] * s, z + g[1] * s); if (kk >= 0 && T.sea[kk]) sea++; }
        assert.ok(sea >= 5, 'a harbor shore cell faces the sea');
      }
    }
    const a = w.villages[0];
    const p = a.findPlot('harbor', undefined, 150);
    if (p) {
      const b = a.addBuilding('harbor', p.x, p.z, p.rot, 0);
      a.planPier(b, true);
      for (const [x, z] of b.berths) assert.equal(T.sea[T.cellOf(x, z)], 1, 'the berth is on the sea');
    }
  }
});

// A camp on each sea shore cell (a sample) within 40 m of the map edge, its harbor plot within 40 m: every harbor
// placed keeps its quay end on the map and its berths on open sea (seaNav) at least 10 m inside the edge.
test('a harbor near the map edge keeps its quay and berths on the map and open sea', () => {
  let plots = 0;
  for (const seed of [2024, 12345, 3, 7, 1]) {
    const w = createSimulation(seed), T = w.terrain;
    const edge = w.villages[0].shoreCells({ x: 0, z: 0 }, HALF * 1.5, true)
      .filter((k) => Math.max(...T.cellCenter(k).map(Math.abs)) > HALF - 40);
    for (let i = 0; i < edge.length; i += Math.max(1, Math.floor(edge.length / 12))) {
      const [x, z] = T.cellCenter(edge[i]), site = { x, z, y: T.heightAt(x, z) };
      const v = new Village(w, { index: w.villages.length, name: 'Edgeby', seed: seed + i, site, entry: pickEntry(T, site, true) });
      w.villages.push(v);
      const p = v.findPlot('harbor', undefined, 40);
      if (!p) continue;
      const b = v.addBuilding('harbor', p.x, p.z, p.rot, 0);
      v.planPier(b, true);
      plots++;
      assert.ok(T.cellOf(...b.pierEnd) >= 0, `seed ${seed}: quay end ${b.pierEnd.map((u) => u | 0)} on the map`);
      for (const [bx, bz] of b.berths) {
        const k = T.cellOf(bx, bz);
        assert.ok(k >= 0 && T.seaNav[k], `seed ${seed}: berth ${bx | 0},${bz | 0} on open sea`);
        assert.ok(Math.max(Math.abs(bx), Math.abs(bz)) <= HALF - 10, `seed ${seed}: berth ${bx | 0},${bz | 0} 10 m inside the edge`);
      }
    }
  }
  assert.ok(plots >= 10, `${plots} harbor plots near the edge`);
});

test('a ship sails the surplus to the other harbor and back; goods conserved, crew home', () => {
  const { w, a, b } = twoHarbors();
  assert.ok(a.ship && b.ship, 'each harbor has its ship');
  const total0 = sum([a, b]), a0 = { ...a.res }, b0 = { ...b.res };
  const trip = a.sendShip(true);
  assert.ok(trip, 'a ship sets off');
  assert.equal(trip.to, b);
  const load = { ...trip.load };
  assert.ok(units(load) > 0 && units(load) <= SHIP_CAP, `load ${JSON.stringify(load)}`);
  assert.ok(units(load) > 24, 'a larger hold than a cart');
  for (const k in load) assert.equal(a.res[k], a0[k] - load[k], `sender gave ${k}`);
  assert.equal(trip.crew.length, 2);
  for (const v of trip.crew) assert.equal(v.ship, trip.id, 'crew is away');
  let arrived = false, atSea = false, maxD = 0, sailSet = 0;
  const [hx, hz] = a.ship.home;
  sail(w, a, trip, () => {
    const s = a.ship;
    assert.ok(Number.isFinite(s.x) && Number.isFinite(s.z) && Number.isFinite(s.heading));
    if (trip.phase === 'out' || trip.phase === 'back') {
      atSea = true;
      sailSet = Math.max(sailSet, s.sail);
      const k = w.terrain.cellOf(s.x, s.z);
      assert.equal(w.terrain.sea[k], 1, `the ship stays on the sea (${s.x | 0},${s.z | 0})`);
    }
    maxD = Math.max(maxD, Math.hypot(s.x - hx, s.z - hz));
    if (trip.phase === 'rest') assert.ok(s.sail < 0.1, `sail furled in port (${s.sail.toFixed(2)})`);
    if (!arrived && trip.phase === 'rest') {
      arrived = true;
      for (const k in load) assert.equal(b.res[k], b0[k] + load[k], `receiver got ${k}`);
    }
  });
  assert.ok(atSea && arrived, 'sailed and arrived');
  assert.ok(sailSet > 0.9, 'sail set at sea');
  assert.ok(maxD > 300, `went ${maxD | 0} m out`);
  assert.equal(a.voyage, null, 'the voyage is over');
  assert.ok(Math.hypot(a.ship.x - hx, a.ship.z - hz) < 0.01, 'moored at home');
  assert.ok(a.ship.sail < 0.1, `sail furled at home (${a.ship.sail.toFixed(2)})`);
  for (const v of trip.crew) {
    assert.equal(v.ship, 0, `${v.name} is home`);
    assert.ok(a.villagers.includes(v));
    assert.ok(v.visible && !v.aboard);
    assert.ok(Math.hypot(v.x - a.ship.x, v.z - a.ship.z) < 40, 'ashore by the harbor');
  }
  assert.deepEqual(sum([a, b]), total0, 'goods conserved over the round trip');
  assert.ok(a.log.some((e) => /ship sails for/.test(e.msg) && e.msg.includes(b.name)));
  assert.ok(a.log.some((e) => /ship arrives in/.test(e.msg)));
  assert.ok(a.log.some((e) => /ship is home again/.test(e.msg)));
  assert.ok(b.log.some((e) => e.msg.includes(a.name) && /ship/.test(e.msg)), 'the receiver logs the arrival');
});

test('no sea route: no departure, nothing taken', () => {
  const { w, a } = twoHarbors();
  const a0 = { ...a.res };
  w.seaRoute = () => null;
  assert.equal(a.sendShip(true), null);
  assert.deepEqual(a.res, a0);
  assert.equal(a.voyage, null);
  assert.ok(a.villagers.every((v) => !v.ship));
});

test('crew are away: out of job counts and settler picks', () => {
  const { a } = twoHarbors();
  while (a.villagers.length < 6) a.spawnVillager(a.center.x, a.center.z, a.villagers.length % 2 === 0);
  const trip = a.sendShip(true);
  assert.ok(trip);
  const jobs = trip.crew.map((v) => v.job);
  a.assignJobs();
  assert.deepEqual(trip.crew.map((v) => v.job), jobs);
  for (const v of trip.crew) assert.ok(!a.pickSettlers()?.includes(v));
  assert.equal(a.sendShip(true), null, 'one voyage at a time');
});

test('a lighthouse is planned only after the harbor is complete, near it', () => {
  const w = createSimulation(2024), a = w.villages[0];
  while (a.villagers.length < 40) a.spawnVillager(a.center.x, a.center.z, a.villagers.length % 2 === 0);
  const asked = [];
  const start = a.startProject.bind(a);
  a.startProject = (t) => { asked.push(t); return false; };
  for (const b of a.buildings) if (b.stage < 5) b.stage = 5;
  a.planner();
  assert.ok(!asked.includes('lighthouse'), 'no lighthouse without a harbor');
  assert.ok(asked.includes('harbor'), 'a sea village plans a harbor');
  a.startProject = start;
  const h = finish(a, 'harbor');
  asked.length = 0;
  a.startProject = (t) => { asked.push(t); return false; };
  a.planner();
  assert.ok(asked.includes('lighthouse'), 'a lighthouse once the harbor stands');
  a.startProject = start;
  const l = finish(a, 'lighthouse');
  assert.ok(Math.hypot(l.x - h.x, l.z - h.z) <= 85, `within ~80 m of the harbor (${Math.hypot(l.x - h.x, l.z - h.z) | 0} m)`);
});

// Natural play on seeds with sea villages: no exceptions, NaN, lost crews or voyages that never end. A founded camp
// takes a year or more to reach the harbor's 25 villagers, so each village with sea shore within 150 m gets its harbor
// built the day it is there (once); the ships then sail on their own.
for (const seed of [2024, 3, 7]) {
  test(`long run seed ${seed}: 400 days of ships without errors or stuck crews`, () => {
    const w = createSimulation(seed);
    const voyages = new Set(), landed = new Set(), started = new Map(), problems = [], tried = new Set();
    const DAYS = 400;
    for (let i = 0; i < (DAYS * DAY) / 0.1; i++) {
      w.update(0.1);
      for (const v of w.villages) if (v.ship && w.terrain.cellOf(v.ship.x, v.ship.z) < 0) problems.push(`${v.name} ship off the map at ${v.ship.x | 0},${v.ship.z | 0} t=${w.t | 0}`);
      if (problems.length > 5) break;
      if (i % 50) continue;
      for (const v of w.villages) {
        if (!tried.has(v)) { tried.add(v); if (!v.buildings.some((b) => b.type === 'harbor') && v.findPlot('harbor', undefined, 150)) finish(v, 'harbor', 150); }
        if (v.voyage?.phase === 'rest') landed.add(v.voyage);
        for (const k in v.res) if (!Number.isFinite(v.res[k]) || v.res[k] < -1e-9) problems.push(`${v.name} ${k}=${v.res[k]} t=${w.t | 0}`);
        const s = v.ship;
        if (s && !(Number.isFinite(s.x) && Number.isFinite(s.z) && Number.isFinite(s.heading) && Number.isFinite(s.sail))) problems.push(`${v.name} ship NaN`);
        if (v.voyage) {
          voyages.add(v.voyage);
          if (!started.has(v.voyage)) started.set(v.voyage, w.t);
          if (w.t - started.get(v.voyage) > DAY * 15) problems.push(`${v.name} ship out since ${started.get(v.voyage) | 0} t=${w.t | 0}`);
        }
        const crew = v.villagers.filter((x) => x.ship);
        if (crew.length > (v.voyage ? 2 : 0)) problems.push(`${v.name} ${crew.length} crew t=${w.t | 0}`);
      }
      if (problems.length > 5) break;
    }
    assert.deepEqual(problems.slice(0, 5), []);
    const harbors = w.villages.filter((v) => v.complete('harbor')).length;
    console.log(`seed ${seed}: ${w.villages.length} villages, harbors ${harbors}, lighthouses ${w.villages.filter((v) => v.complete('lighthouse')).length}, voyages ${voyages.size}, arrived ${landed.size}`);
    if (harbors >= 2) assert.ok(landed.size > 0, 'ships sailed between the harbors');
  });
}
