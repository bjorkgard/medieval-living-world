// Headless check of the village simulation (no WebGL): runs the pure sim modules
// for the sim-time equivalent of 15 real minutes at 5x speed (builds are slow enough to watch).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSimulation, SEASON, DAY, abortTask } from '../src/sim/sim.js';
import { updateVillager, crewPoint } from '../src/sim/villagers.js';

const SIM_SECONDS = 15 * 60 * 5; // 15 min real time at 5x
const SEEDS = [1, 42, 1337, 2024, 90210, 777];

for (const seed of SEEDS) {
  test(`seed ${seed}: village grows within 15 min at 5x`, () => {
    const sim = createSimulation(seed);
    const startSeason = sim.snapshot().season;
    const seasons = new Set([startSeason]);
    const dt = 0.1;
    for (let t = 0; t < SIM_SECONDS; t += dt) {
      sim.update(dt);
      if (Math.round(t / dt) % 50 === 0) seasons.add(sim.snapshot().season);
    }
    const w = sim.snapshot();
    const built = w.buildings.filter((b) => b.stage === 'complete' && !b.initial);
    assert.ok(seasons.size >= 2, `season change observed (${[...seasons]})`);
    assert.ok(built.length >= 4, `>=4 buildings completed, got ${built.length}: ${built.map((b) => b.type)}`);
    assert.ok(w.population >= 6, `>=6 villagers, got ${w.population}`);
    assert.ok(w.felledTrees > 0, `trees felled, got ${w.felledTrees}`);
    assert.ok(w.roadCells >= 20, `worn path cells, got ${w.roadCells}`);
    assert.ok(w.year >= 1000 && typeof w.season === 'string');
    assert.ok(SIM_SECONDS > SEASON);
  });
}

test('snapshot shape matches window.__world contract', () => {
  const w = createSimulation(5).snapshot();
  for (const k of ['year', 'season', 'population', 'buildings', 'felledTrees', 'roadCells']) assert.ok(k in w, k);
  assert.ok(Array.isArray(w.buildings));
  for (const b of w.buildings) assert.ok(typeof b.type === 'string' && typeof b.stage === 'string');
  for (const r of ['food', 'meat', 'grain', 'hides', 'leather', 'wool', 'cloth', 'ale']) assert.equal(typeof w.resources[r], 'number', r);
});

// ---------------------------------------------------------------- construction crews
const CREW_MAX = 10;
const WORK_ANIMS = new Set(['hammer', 'pick']);

// A house at `stage` with its materials delivered, and n builders already standing on their crew spots.
function crewSite(n, stage = 1, seed = 7) {
  const sim = createSimulation(seed);
  const p = sim.findPlot('house');
  const b = sim.addBuilding('house', p.x, p.z, p.rot, stage);
  for (const [r, k] of sim.stageNeeds(b)) b.delivered[r] = k;
  sim.villagers.length = 0;
  for (let i = 0; i < n; i++) {
    const [x, z] = crewPoint(sim, b, i);
    sim.spawnVillager(x, z, false).job = 'builder';
  }
  return { sim, b };
}
// Villager-only ticks: no planner/assignJobs, so jobs and the clock (daytime) stay fixed.
const tickVillagers = (sim, dt) => { for (const v of sim.villagers) updateVillager(sim, v, dt); };

// Sim-seconds for n builders to finish one stage.
function stageTime(n) {
  const { sim, b } = crewSite(n);
  const dt = 0.01, stage = b.stage;
  let t = 0;
  while (b.stage === stage) {
    tickVillagers(sim, dt); t += dt;
    assert.ok(t < 600, 'stage never finished');
    // tick 1 plans and arrives, tick 2 works
    if (t > 0.015 && t < 0.05) assert.ok(sim.villagers.every((v) => WORK_ANIMS.has(v.anim)), 'all builders working at once');
  }
  return t;
}

test('crew: a building never has more than 10 crew members', () => {
  const sim = createSimulation(42);
  const e = sim.entry;
  for (let i = 0; i < 40; i++) sim.spawnVillager(e.x + (i % 7) - 3, e.z + Math.floor(i / 7) - 3, i % 2 === 0);
  let maxSeen = 0;
  for (let t = 0; t < 900; t += 0.1) {
    sim.update(0.1);
    for (const b of sim.buildings) {
      assert.ok(b.crew.size <= CREW_MAX, `${b.type} crew ${b.crew.size} at t=${t.toFixed(1)}`);
      maxSeen = Math.max(maxSeen, b.crew.size);
    }
  }
  assert.equal(maxSeen, CREW_MAX, 'a full crew formed at least once');
});

test('crew: N builders finish a stage ~N times faster than one', () => {
  const t1 = stageTime(1);
  for (const n of [4, 10]) {
    const speedup = t1 / stageTime(n);
    assert.ok(Math.abs(speedup - n) < n * 0.1, `${n} builders: ${speedup.toFixed(2)}x faster than one`);
  }
});

test('crew: builders skip unreachable crew spots instead of retrying them forever', () => {
  // seed 90210: the nearest free farm spot had no path, so every builder stalled on it
  const sim = createSimulation(90210);
  for (let t = 0; t < 6000; t += 0.1) sim.update(0.1);
  const built = sim.buildings.filter((b) => b.stage === 5 && !b.initial).length;
  assert.ok(built >= 10, `>=10 buildings by 6000 s, got ${built}`);
});

test('crew: a full crew needs about 10 s per house stage, so the work can be watched', () => {
  const t = stageTime(CREW_MAX);
  assert.ok(t >= 8 && t <= 11.5, `full crew finished house stage 1 in ${t.toFixed(2)} s`);
});

test('crew: slots are released after abort and after completion', () => {
  const { sim, b } = crewSite(3, 4);
  tickVillagers(sim, 0.05);
  assert.equal(b.crew.size, 3, 'all three builders joined the crew');
  abortTask(sim, sim.villagers[0]);
  assert.equal(b.crew.size, 2, 'aborted builder left the crew');
  let t = 0;
  while (b.stage < 5) { tickVillagers(sim, 0.05); t += 0.05; assert.ok(t < 600, 'never completed'); }
  assert.equal(b.crew.size, 0, 'crew empty on completion');
  for (let i = 0; i < 200; i++) tickVillagers(sim, 0.05);
  assert.equal(b.crew.size, 0, 'nobody rejoins a complete building');
});

// ---------------------------------------------------------------- food trades
const TRADES = ['butcher', 'bakery', 'tannery', 'weaver', 'brewery'];
const TRADE_SEED = 1, TRADE_SECONDS = 12000;

test('trades: butcher, bakery, tannery, weaver and brewery are built and work', () => {
  const sim = createSimulation(TRADE_SEED);
  const seen = { butcherStock: 0, bakeryStock: 0, leather: 0, cloth: 0, ale: 0 };
  const penSheep = new Map();
  let slaughtered = 0, penEmpty = false;
  const waiting = new Map(); // building id -> seconds a stage waited on leather/cloth
  const dt = 0.1;
  for (let t = 0; t < TRADE_SECONDS; t += dt) {
    const leather = sim.res.leather, cloth = sim.res.cloth, ale = sim.res.ale;
    sim.update(dt);
    if (sim.res.leather > leather) seen.leather++;
    if (sim.res.cloth > cloth) seen.cloth++;
    if (sim.res.ale > ale) seen.ale++;
    const bu = sim.complete('butcher'), ba = sim.complete('bakery');
    if (bu && bu.stock > 0) seen.butcherStock++;
    if (ba && ba.stock > 0) seen.bakeryStock++;
    for (const pen of sim.completeAll('pen')) {
      const before = penSheep.get(pen.id);
      if (before !== undefined && pen.sheep < before) { slaughtered++; if (pen.sheep <= 0) penEmpty = true; }
      penSheep.set(pen.id, pen.sheep);
    }
    for (const b of sim.buildings) {
      if (b.stage >= 5) { waiting.delete(b.id); continue; }
      const wants = sim.stageNeeds(b).some(([r, n]) => (r === 'leather' || r === 'cloth') && (b.delivered[r] || 0) < n);
      if (wants) waiting.set(b.id, (waiting.get(b.id) || 0) + dt);
    }
  }
  for (const type of TRADES) assert.ok(sim.complete(type), `${type} built`);
  assert.ok(seen.butcherStock > 0, 'butcher shop had stock');
  assert.ok(seen.bakeryStock > 0, 'bakery had stock');
  assert.ok(sim.sales > 0, `food bought at the shops, got ${sim.sales}`);
  assert.ok(slaughtered > 0, 'a sheep was slaughtered');
  assert.ok(!penEmpty, 'pens never emptied');
  assert.ok(seen.leather > 0 && seen.cloth > 0 && seen.ale > 0, `leather ${seen.leather}, cloth ${seen.cloth}, ale ${seen.ale} production ticks`);
  const worst = Math.max(0, ...waiting.values());
  assert.ok(worst < SEASON * 2, `no stage waits on leather/cloth for 2 seasons, worst ${worst.toFixed(0)} s`);
});

test('trades: leather and cloth are only required once their producer is complete', () => {
  const sim = createSimulation(3);
  const keep = sim.addBuilding('keep', sim.site.x + 60, sim.site.z, 0, 2);
  const church = sim.addBuilding('church', sim.site.x - 60, sim.site.z, 0, 3);
  const has = (b, r) => sim.stageNeeds(b).some(([x]) => x === r);
  assert.ok(!has(keep, 'leather') && !has(church, 'cloth'), 'no leather/cloth without tannery/weaver');
  sim.addBuilding('tannery', sim.site.x, sim.site.z + 60, 0, 5);
  sim.addBuilding('weaver', sim.site.x, sim.site.z - 60, 0, 5);
  assert.ok(has(keep, 'leather') && has(church, 'cloth'), 'leather/cloth needed once producers stand');
});

test('trades: buying at a shop moves its stock into the food store', () => {
  const sim = createSimulation(7);
  const p = sim.findPlot('butcher');
  const shop = sim.addBuilding('butcher', p.x, p.z, p.rot, 5);
  shop.stock = 10;
  sim.villagers.length = 1;
  const v = sim.villagers[0];
  v.job = 'none';
  sim.t = Math.floor(sim.t / DAY) * DAY + DAY * 0.6; // afternoon
  const food0 = sim.res.food;
  for (let i = 0; i < 20000 && !sim.sales; i++) updateVillager(sim, v, 0.05);
  assert.ok(sim.sales > 0, 'a purchase happened');
  assert.equal(shop.stock, 10 - sim.sales, 'stock went down by the amount sold');
  assert.equal(sim.res.food, food0 + sim.sales, 'food store went up by the same amount');
});
