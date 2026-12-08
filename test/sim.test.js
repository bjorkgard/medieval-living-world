// Headless check of the village simulation (no WebGL): runs the pure sim modules
// for the sim-time equivalent of 15 real minutes at 5x speed (builds are slow enough to watch).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSimulation, SEASON, DAY, abortTask } from '../src/sim/sim.js';
import { updateVillager, crewPoint } from '../src/sim/villagers.js';
import { TRADE_CAP, SHOP_CAP, YEAR, JOB_LABEL, HERDS, stageOf } from '../src/sim/defs.js';
import { spawnStock } from '../src/sim/animals.js';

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
  for (const r of ['food', 'meat', 'grain', 'hides', 'leather', 'wool', 'cloth', 'ale', 'honey']) assert.equal(typeof w.resources[r], 'number', r);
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
const GOODS = ['meat', 'grain', 'hides', 'leather', 'wool', 'cloth', 'ale', 'honey'];
const LIVESTOCK = { coop: 'hen', sty: 'pig', byre: 'cow' };
// An animal is inside its enclosure when its local coordinates fall within the footprint.
function inside(sim, a) {
  const b = sim.byId(a.pen);
  if (!b) return false;
  const c = Math.cos(b.rot), s = Math.sin(b.rot), dx = a.x - b.x, dz = a.z - b.z;
  return Math.abs(dx * c - dz * s) <= b.w / 2 && Math.abs(dx * s + dz * c) <= b.d / 2;
}
const TRADE_SEEDS = [1, 2024]; // 2024: a boxed-in builder once leaked bookings and froze every project
const TRADE_SECONDS = 12000;

// One 12000 s run per seed, shared by the trade tests below.
const tradeRuns = new Map();
function tradeRun(seed) {
  if (tradeRuns.has(seed)) return tradeRuns.get(seed);
  const sim = createSimulation(seed);
  const r = { sim, stockTicks: { butcher: 0, bakery: 0 }, made: { leather: 0, cloth: 0, ale: 0 }, slaughtered: 0, penEmpty: false, max: {}, popAt9000: 0, kinds: new Set(), outside: [] };
  const penSheep = new Map();
  const waiting = new Map(); // building id -> seconds a stage waited on leather/cloth
  const dt = 0.1;
  for (let i = 1; i <= TRADE_SECONDS / dt; i++) {
    const before = { ...sim.res };
    sim.update(dt);
    if (i === 9000 / dt) r.popAt9000 = sim.villagers.length;
    for (const k of Object.keys(r.made)) if (sim.res[k] > before[k]) r.made[k]++;
    for (const k of GOODS) r.max[k] = Math.max(r.max[k] ?? 0, sim.res[k]);
    for (const k of Object.keys(r.stockTicks)) if (sim.complete(k)?.stock > 0) r.stockTicks[k]++;
    for (const pen of sim.completeAll('pen')) {
      const prev = penSheep.get(pen.id);
      if (prev !== undefined && pen.herd < prev) { r.slaughtered++; if (pen.herd <= 0) r.penEmpty = true; }
      penSheep.set(pen.id, pen.herd);
    }
    if (i % 50 === 0) for (const a of sim.livestock) { r.kinds.add(a.kind); if (!inside(sim, a)) r.outside.push(`${a.kind} ${a.id} at t=${sim.t.toFixed(0)}`); }
    for (const b of sim.buildings) {
      if (b.stage >= 5) { waiting.delete(b.id); continue; }
      const wants = sim.stageNeeds(b).some(([res, n]) => (res === 'leather' || res === 'cloth') && (b.delivered[res] || 0) < n);
      if (wants) waiting.set(b.id, (waiting.get(b.id) || 0) + dt);
    }
  }
  r.worstWait = Math.max(0, ...waiting.values());
  tradeRuns.set(seed, r);
  return r;
}

for (const seed of TRADE_SEEDS) {
  test(`trades seed ${seed}: all five trade buildings are built`, () => {
    const { sim } = tradeRun(seed);
    for (const type of TRADES) assert.ok(sim.complete(type), `${type} built`);
  });

  test(`trades seed ${seed}: population keeps growing to 12000 s`, () => {
    const { sim, popAt9000 } = tradeRun(seed);
    const pop = sim.villagers.length;
    assert.ok(pop >= 40, `>=40 villagers at 12000 s, got ${pop}`);
    assert.ok(pop > popAt9000, `population grew after 9000 s (${popAt9000} -> ${pop})`);
  });

  test(`trades seed ${seed}: material bookings match what builders carry`, () => {
    const { sim } = tradeRun(seed);
    for (const b of sim.buildings) {
      for (const [res, n] of Object.entries(b.inTransit)) {
        const carried = sim.villagers.filter((v) => v.carry?.to === b.id && v.carry.res === res).reduce((a, v) => a + v.carry.n, 0);
        assert.equal(n, carried, `${b.type} ${res} booked ${n}, carried ${carried}`);
      }
    }
  });

  test(`trades seed ${seed}: shops get stock and sell food`, () => {
    const { sim, stockTicks } = tradeRun(seed);
    assert.ok(stockTicks.butcher > 0 && stockTicks.bakery > 0, `stock ticks ${JSON.stringify(stockTicks)}`);
    assert.ok(sim.sales > 0, `food bought at the shops, got ${sim.sales}`);
  });

  test(`trades seed ${seed}: the butcher slaughters sheep but never empties a pen`, () => {
    const { slaughtered, penEmpty } = tradeRun(seed);
    assert.ok(slaughtered > 0, 'a sheep was slaughtered');
    assert.ok(!penEmpty, 'pens never emptied');
  });

  test(`trades seed ${seed}: leather, cloth and ale are produced`, () => {
    const { made } = tradeRun(seed);
    assert.ok(made.leather > 0 && made.cloth > 0 && made.ale > 0, `production ticks ${JSON.stringify(made)}`);
  });

  test(`trades seed ${seed}: no stage waits on leather or cloth for 2 seasons`, () => {
    const { worstWait } = tradeRun(seed);
    assert.ok(worstWait < SEASON * 2, `worst wait ${worstWait.toFixed(0)} s`);
  });

  test(`family seed ${seed}: couples marry, children are born and get a playfield, and none of them work`, () => {
    const { sim } = tradeRun(seed);
    assert.ok(sim.villagers.some((v) => v.spouse), 'a married couple');
    const kids = sim.villagers.filter((v) => v.parents);
    assert.ok(kids.length > 0, 'children born in the village');
    assert.ok(sim.complete('playfield'), 'playfield built');
    for (const v of sim.villagers) if (stageOf(v.age) !== 'adult') assert.ok(!JOB_LABEL[v.job], `${stageOf(v.age)} works as ${v.job}`);
  });

  test(`livestock seed ${seed}: coop, sty, byre and hives are built`, () => {
    const { sim } = tradeRun(seed);
    for (const type of ['coop', 'sty', 'byre', 'hives']) assert.ok(sim.complete(type), `${type} built`);
  });

  test(`livestock seed ${seed}: hens, pigs and cows spawn and stay inside their enclosures`, () => {
    const { kinds, outside } = tradeRun(seed);
    for (const kind of Object.values(LIVESTOCK)) assert.ok(kinds.has(kind), `${kind} seen, got ${[...kinds]}`);
    assert.deepEqual(outside.slice(0, 5), [], 'animals outside their enclosure');
  });

  test(`livestock seed ${seed}: eggs, milk, honey, pork, beef and hides are produced`, () => {
    const { sim } = tradeRun(seed);
    for (const k of ['eggs', 'milk', 'honey', 'pork', 'beef', 'hides']) assert.ok(sim.made[k] > 0, `${k} made: ${JSON.stringify(sim.made)}`);
  });

  test(`trades seed ${seed}: trade goods stay bounded`, () => {
    const { max } = tradeRun(seed);
    for (const k of GOODS) assert.ok(max[k] <= TRADE_CAP, `${k} peaked at ${max[k].toFixed(1)}`);
  });
}

test('trades: the smith keeps his place in a big village with every trade', () => {
  const sim = createSimulation(3);
  const { x, z } = sim.site;
  for (const [i, type] of ['smithy', 'sawmill', 'butcher', 'bakery', 'tannery', 'weaver', 'brewery'].entries()) sim.addBuilding(type, x + 40 + i * 15, z + 40, 0, 5);
  for (let i = 0; i < 4; i++) sim.addBuilding('house', x - 40 - i * 12, z - 40, 0, 0);
  for (let i = 0; i < 8; i++) sim.fields.push({ live: true }); // farmers fill the food quota
  while (sim.villagers.length < 38) sim.spawnVillager(x, z, false);
  sim.assignJobs();
  const n = (job) => sim.villagers.filter((v) => v.job === job).length;
  assert.equal(n('smith'), 1, 'one smith');
  for (const job of ['tanner', 'weaver', 'brewer', 'butcher', 'baker']) assert.ok(n(job) >= 1, `${job} staffed`);
});

test('builders: a delivery aborted before pickup releases its booking', () => {
  const sim = createSimulation(7);
  const p = sim.findPlot('house');
  const b = sim.addBuilding('house', p.x, p.z, p.rot, 1); // stage 1 needs planks
  sim.villagers.length = 0;
  const v = sim.spawnVillager(...crewPoint(sim, b, 0).slice(0, 2), false);
  v.job = 'builder';
  const planks = sim.res.planks;
  sim.findPath = () => null; // boxed in: the walk to the stockpile fails at once
  updateVillager(sim, v, 0.1);
  assert.equal(v.task, null, 'task aborted');
  assert.equal(b.inTransit.planks || 0, 0, 'booking released');
  assert.equal(sim.res.planks, planks, 'planks back in the store');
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

// One villager on a fixed job at midday; only villagers tick, so the clock stays put.
function lone(seed, job) {
  const sim = createSimulation(seed);
  sim.villagers.length = 0;
  sim.t = Math.floor(sim.t / DAY) * DAY + DAY * 0.6;
  const v = sim.spawnVillager(sim.site.x, sim.site.z, false);
  v.job = job;
  return { sim, v };
}

test('trades: a walled-in work spot does not stop the tanner', () => {
  // seed 5: a church staked beside the tannery shut in the vat spot, so the keep waited on leather forever
  const { sim, v } = lone(7, 'tanner');
  const p = sim.findPlot('tannery');
  const b = sim.addBuilding('tannery', p.x, p.z, p.rot, 5);
  const [sx, sz] = sim.toWorld(b, b.w / 2 + 1.2, 1.3); // the vat spot in tannerTask
  const k = sim.terrain.cellOf(sx, sz);
  for (const dk of [-257, -256, -255, -1, 1, 255, 256, 257]) sim.occ[k + dk] = b.id;
  sim.occ[k] = 0;
  assert.equal(sim.findPath(...sim.doorOf(b), sx, sz), null, 'vat spot is unreachable');
  [v.x, v.z] = sim.doorOf(b);
  sim.res.hides = 3;
  for (let i = 0; i < 1200 && !sim.res.leather; i++) updateVillager(sim, v, 0.1);
  assert.ok(sim.res.leather >= 1, `leather made, got ${sim.res.leather}`);
});

test('trades: a hunter who drops his carcass returns it to the food store', () => {
  const { sim, v } = lone(7, 'hunter');
  for (let i = 0; i < 20000 && v.load !== 'carcass'; i++) updateVillager(sim, v, 0.05);
  assert.equal(v.load, 'carcass', 'the hunter picked up a carcass');
  const food = sim.res.food;
  abortTask(sim, v);
  assert.equal(sim.res.food, food + 7);
});

test('trades: an aborted purchase never pushes shop stock above SHOP_CAP', () => {
  const { sim, v } = lone(7, 'none');
  const p = sim.findPlot('butcher');
  const shop = sim.addBuilding('butcher', p.x, p.z, p.rot, 5);
  v.home = sim.buildings.find((b) => b.type === 'tent').id; // errands need a home
  shop.stock = 10;
  for (let i = 0; i < 20000 && shop.stock === 10; i++) { v.shopDay = -1; updateVillager(sim, v, 0.05); } // re-roll the daily errand
  const booked = 10 - shop.stock;
  assert.ok(booked > 0, 'a purchase was booked');
  shop.stock = SHOP_CAP; // the butcher filled the counter meanwhile
  const food = sim.res.food;
  abortTask(sim, v);
  assert.equal(shop.stock, SHOP_CAP, 'stock stays at the cap');
  assert.equal(sim.res.food, food + booked, 'the rest goes to the food store');
});

test('livestock: honey goes into the food store without a brewery, and the brewer brews it into ale with one', () => {
  const { sim, v } = lone(7, 'herder');
  const p = sim.findPlot('hives');
  const hives = sim.addBuilding('hives', p.x, p.z, p.rot, 5);
  [v.x, v.z] = sim.doorOf(hives);
  const food = sim.res.food;
  for (let i = 0; i < 2000 && !sim.made.honey; i++) updateVillager(sim, v, 0.1);
  assert.ok(sim.made.honey > 0, 'honey taken');
  assert.equal(sim.res.food, food + sim.made.honey, 'all of it went into the food store');
  assert.equal(sim.res.honey, 0);
  const q = sim.findPlot('brewery');
  sim.addBuilding('brewery', q.x, q.z, q.rot, 5);
  Object.assign(sim.res, { honey: 3, grain: 0, ale: 0 });
  v.job = 'brewer'; abortTask(sim, v);
  for (let i = 0; i < 4000 && !sim.res.ale; i++) updateVillager(sim, v, 0.1);
  assert.ok(sim.res.ale > 0 && sim.res.honey < 3, `ale ${sim.res.ale} from honey ${sim.res.honey}`);
});

test('livestock: the butcher takes a cow above the keep number for beef and hides, never below it', () => {
  const { sim, v } = lone(7, 'butcher');
  const s = sim.findPlot('butcher');
  sim.addBuilding('butcher', s.x, s.z, s.rot, 5).stock = 0;
  const p = sim.findPlot('byre');
  const byre = sim.addBuilding('byre', p.x, p.z, p.rot, 4);
  sim.addWork(byre, 1e9); // completes and brings the starting herd
  assert.equal(sim.livestock.filter((a) => a.pen === byre.id && a.kind === 'cow').length, HERDS.byre.start, 'cows spawned');
  const keep = HERDS.byre.keep;
  spawnStock(sim, byre, keep - byre.herd);
  for (let i = 0; i < 3000; i++) updateVillager(sim, v, 0.1);
  assert.equal(byre.herd, keep, 'no cow taken at the keep number');
  spawnStock(sim, byre, 2);
  sim.res.meat = 0;
  for (let i = 0; i < 6000 && byre.herd > keep; i++) updateVillager(sim, v, 0.1);
  assert.equal(byre.herd, keep, 'cows above the keep number slaughtered');
  assert.ok(sim.made.beef >= 9 && sim.made.hides >= 2, JSON.stringify(sim.made));
});

test('builders: when every bed is taken, a house is served before older projects', () => {
  const { sim, v } = lone(7, 'builder');
  const { x, z } = sim.site;
  const shop = sim.addBuilding('butcher', x + 40, z + 40, 0, 0);
  const house = sim.addBuilding('house', x - 40, z - 40, 0, 0);
  sim.spawnVillager(x, z, true); // two villagers fill the tent
  assert.ok(sim.homeCapacity() <= sim.villagers.length, 'beds are full');
  updateVillager(sim, v, 0.1);
  assert.equal(shop.inTransit.stone, 2, 'no sawpit yet: the oldest project goes first'); // the sawpit needs a plank to finish
  abortTask(sim, v);
  sim.addBuilding('sawpit', x, z + 40, 0, 5);
  updateVillager(sim, v, 0.1);
  assert.equal(house.inTransit.stone, 2, 'stone booked for the house');
  assert.equal(shop.inTransit.stone || 0, 0, 'none for the older shop');
});

test('planner: a house starts even when trade projects fill every slot while beds are full', () => {
  const sim = createSimulation(7);
  const { x, z } = sim.site;
  sim.addBuilding('sawpit', x, z + 40, 0, 5);
  sim.addBuilding('butcher', x + 40, z + 40, 0, 0); // the only project slot at 2 villagers
  sim.planner();
  assert.equal(sim.buildings.filter((b) => b.type === 'house').length, 1, 'a house was started');
  sim.planner();
  assert.equal(sim.buildings.filter((b) => b.stage < 5).length, 2, 'only the one house goes over the limit');
});

test('trades: baking never pushes shop stock above SHOP_CAP', () => {
  const { sim, v } = lone(7, 'baker');
  const { x, z } = sim.site;
  sim.addBuilding('farm', x - 40, z + 40, 0, 5);
  sim.addBuilding('mill', x + 40, z - 40, 0, 5);
  const p = sim.findPlot('bakery');
  const shop = sim.addBuilding('bakery', p.x, p.z, p.rot, 5);
  shop.stock = SHOP_CAP - 1;
  sim.res.grain = 12;
  for (let i = 0; i < 4000 && shop.stock === SHOP_CAP - 1; i++) updateVillager(sim, v, 0.05);
  assert.equal(shop.stock, SHOP_CAP, 'the counter filled up to the cap');
  assert.equal(sim.res.grain, 11, 'only the grain that fits was taken');
});

test('builders: a new project gets its materials while an older site has room in its crew', () => {
  const { sim, v } = lone(7, 'builder');
  const { x, z } = sim.site;
  const old = sim.addBuilding('house', x + 40, z + 40, 0, 1);
  for (const [r, k] of sim.stageNeeds(old)) old.delivered[r] = k; // ready for crew work
  const young = sim.addBuilding('butcher', x - 40, z - 40, 0, 0);
  updateVillager(sim, v, 0.1);
  assert.equal(young.inTransit.stone, 2, 'stone booked for the new project');
  assert.equal(old.crew.size, 0, 'the delivery comes before crew work');
});

test('builders: an unstaffed site gets a worker before an older site fills its crew', () => {
  const { sim, v } = lone(7, 'builder');
  const { x, z } = sim.site;
  const old = sim.addBuilding('house', x + 40, z + 40, 0, 1);
  const young = sim.addBuilding('house', x - 40, z - 40, 0, 1);
  for (const b of [old, young]) for (const [r, k] of sim.stageNeeds(b)) b.delivered[r] = k;
  old.crew.set(-1, 0); // someone already works the older site
  updateVillager(sim, v, 0.1);
  assert.ok(young.crew.has(v.id), 'joined the unstaffed site');
});

test('food: an empty store is topped up from meat, grain and shop stock before the village goes hungry', () => {
  const sim = createSimulation(7);
  const { x, z } = sim.site;
  const shop = sim.addBuilding('bakery', x + 40, z + 40, 0, 5);
  shop.stock = 30;
  Object.assign(sim.res, { food: 0, meat: 1, grain: 0.5 }); // two villagers eat 1.6 a day
  sim.daily();
  assert.equal(sim.hunger, false, 'not hungry while the counter has bread');
  assert.equal(sim.res.meat + sim.res.grain, 0, 'raw meat and grain went first');
  assert.ok(shop.stock < 30, 'the rest came from the counter');
});

// ---------------------------------------------------------------- family life
// A village of n adults (alternating men and women) beside the camp; only the calls each test makes run.
function village(n, seed = 7) {
  const sim = createSimulation(seed);
  const { x, z } = sim.site;
  while (sim.villagers.length < n) sim.spawnVillager(x + (sim.villagers.length % 5), z + 2, sim.villagers.length % 2 === 1);
  return sim;
}
// A completed family house for a married couple, both moved in.
function familyHome(sim, variant = 0.5) {
  const [a, b] = sim.villagers.filter((v) => !v.female).slice(0, 1).concat(sim.villagers.filter((v) => v.female).slice(0, 1));
  a.spouse = b.id; b.spouse = a.id;
  const p = sim.findPlot('family');
  const h = sim.addBuilding('family', p.x, p.z, p.rot, 5, { owners: [a.id, b.id], variant });
  for (const v of [a, b]) {
    const old = sim.byId(v.home);
    if (old) old.occupants = old.occupants.filter((id) => id !== v.id);
    h.occupants.push(v.id); v.home = h.id; v.familyHome = h.id;
  }
  return { a, b, h };
}

test('family: villagers age through baby, child, teen, adult and elder; only adults take jobs', () => {
  const sim = village(8);
  for (const v of sim.villagers) assert.ok(v.age >= 4 && v.age <= 10, `adult spawn age ${v.age}`);
  const [baby, child, teen, elder] = sim.villagers.slice(4);
  baby.age = 0.4995; child.age = 1; teen.age = 3; elder.age = 14;
  assert.deepEqual([baby, child, teen, elder, sim.villagers[0]].map((v) => stageOf(v.age)), ['baby', 'child', 'teen', 'elder', 'adult']);
  const age0 = sim.villagers[0].age;
  for (let i = 0; i < 20; i++) sim.update(0.1);
  assert.ok(Math.abs(sim.villagers[0].age - age0 - 2 / YEAR) < 1e-6, 'age advances by dt / YEAR');
  assert.equal(stageOf(baby.age), 'child', 'the baby grew into a child');
  const p = sim.findPlot('house');
  sim.addBuilding('house', p.x, p.z, p.rot, 0); // a project, so builders are wanted
  sim.assignJobs();
  for (const v of [child, teen, elder]) assert.ok(!JOB_LABEL[v.job], `${stageOf(v.age)} has no job (${v.job})`);
  for (const v of sim.villagers.slice(0, 4)) assert.ok(JOB_LABEL[v.job], `adult has a job (${v.job})`);
  for (let i = 0; i < 600; i++) sim.update(0.1);
  for (const b of sim.buildings) for (const id of b.crew.keys()) assert.ok(![child, teen, elder].some((v) => v.id === id), 'no child or elder in a crew');
});

test('family: marriage needs 10 villagers, links spouses and plans their family house', () => {
  const small = village(9);
  small.matchmake(1);
  assert.ok(small.villagers.every((v) => !v.spouse), 'no marriage below 10 villagers');
  const sim = village(10);
  sim.matchmake(1);
  const wed = sim.villagers.filter((v) => v.spouse);
  assert.equal(wed.length, 2, 'one couple');
  const [a, b] = wed;
  assert.ok(a.spouse === b.id && b.spouse === a.id && a.female !== b.female, 'spouses linked, man and woman');
  assert.ok(sim.log.some((e) => e.msg.includes('fallen in love')), 'love logged');
  assert.ok(sim.wedding && [sim.wedding.a, sim.wedding.b].includes(a.id), 'wedding feast set');
  const homes = [a.home, b.home];
  sim.planner();
  const site = sim.buildings.find((x) => x.type === 'family');
  assert.ok(site && site.stage < 5, 'family house project started');
  assert.deepEqual([...site.owners].sort(), [a.id, b.id].sort(), 'owned by the couple');
  assert.deepEqual([a.home, b.home], homes, 'they keep their homes until it is done');
  site.stage = 4;
  sim.addWork(site, 1e6);
  assert.ok(a.home === site.id && b.home === site.id && site.occupants.length === 2, 'both move in on completion');
});

test('family: a pregnancy ends in a child living in the parents\' house', () => {
  const sim = village(10);
  const { a, b, h } = familyHome(sim);
  sim.conceive(1);
  assert.ok(b.pregnant, 'the wife is expecting');
  assert.ok(b.pregnant.due - sim.t > SEASON * 0.8, 'birth about a season later');
  const n = sim.villagers.length;
  b.pregnant.due = sim.t;
  sim.deliver();
  assert.equal(sim.villagers.length, n + 1, 'one more villager');
  const kid = sim.villagers[n];
  assert.equal(kid.age, 0);
  assert.equal(kid.home, h.id);
  assert.ok(h.occupants.includes(kid.id), 'listed in the house');
  assert.deepEqual(kid.parents, [b.id, a.id]);
  assert.ok(!b.pregnant, 'no longer expecting');
  assert.ok(sim.log.some((e) => e.msg.includes(kid.name)), 'birth logged');
});

test('family: a crowded family house is extended to the next level with more room', () => {
  const sim = village(10);
  const { a, b, h } = familyHome(sim);
  assert.equal(h.level, 1);
  const cap1 = sim.capOf(h);
  for (let i = 0; i < 3; i++) {
    const k = sim.spawnVillager(h.x, h.z, i % 2 === 0);
    k.age = 1; k.parents = [b.id, a.id]; k.home = h.id; h.occupants.push(k.id);
  }
  assert.ok(h.occupants.length > cap1, 'over capacity');
  sim.planner();
  const ext = sim.buildings.find((x) => x.type === 'extension' && x.of === h.id);
  assert.ok(ext, 'extension queued');
  ext.stage = 4;
  sim.addWork(ext, 1e6);
  assert.equal(h.level, 2);
  assert.ok(sim.capOf(h) > cap1, `capacity grew ${cap1} -> ${sim.capOf(h)}`);
  assert.ok(!sim.buildings.includes(ext), 'extension merged into the house');
  assert.equal(h.parts.length, 1);
});

test('family: houses grow in at least three shapes, and a blocked footprint grows taller', () => {
  const sim = village(10);
  const kinds = new Set();
  for (const variant of [0.1, 0.5, 0.9]) {
    const p = sim.findPlot('family');
    const h = sim.addBuilding('family', p.x, p.z, p.rot, 5, { variant });
    kinds.add(sim.planExtension(h).part.kind);
  }
  assert.ok(kinds.size >= 3, `growth shapes ${[...kinds]}`);
  const p = sim.findPlot('family');
  const h = sim.addBuilding('family', p.x, p.z, p.rot, 5, { variant: 0.5 });
  assert.notEqual(h.shape, 'tall');
  for (const k of sim.rectCells(h.x, h.z, h.rot, h.w + 14, h.d + 14)) if (k >= 0 && !sim.occ[k]) sim.occ[k] = 999;
  assert.equal(sim.planExtension(h).part.kind, 'tall', 'boxed in: an extra storey instead');
});

test('family: an old villager dies, leaves a widow, a free bed and a headstone', () => {
  const sim = village(4);
  const [a, b] = sim.villagers;
  a.spouse = b.id; b.spouse = a.id;
  a.age = 18.2;
  const home = sim.byId(a.home);
  sim.mortality();
  assert.ok(!sim.villagers.includes(a), 'removed');
  assert.ok(!home.occupants.includes(a.id), 'bed freed');
  assert.ok(b.widowed && !b.spouse, 'spouse widowed');
  const yard = sim.buildings.find((x) => x.type === 'graveyard');
  assert.ok(yard, 'graveyard made on the first death');
  assert.equal(yard.graves.length, 1);
  assert.equal(yard.graves[0].name, a.name);
  assert.ok(sim.log.some((e) => e.msg.includes(a.name)), 'death logged');
  sim.t = sim.funeral.day * DAY + DAY * 0.35; // the funeral morning
  const [gx, gz] = sim.funeral.at;
  let near = false;
  for (let i = 0; i < 3000 && !near; i++) { updateVillager(sim, b, 0.05); near = b.anim === 'idle' && Math.hypot(b.x - gx, b.z - gz) < 4; }
  assert.ok(near, 'the widow stands at the grave');
});

test('family: a family house keeps room to grow, so long and wing extensions still fit in a crowded village', () => {
  const sim = village(10);
  const houses = [];
  for (const variant of [0.4, 0.6, 0.7, 0.9]) { // long, long, wing, wing
    const p = sim.findPlot('family', variant);
    houses.push(sim.addBuilding('family', p.x, p.z, p.rot, 5, { variant }));
  }
  for (let i = 0; i < 25; i++) { const p = sim.findPlot('house'); if (p) sim.addBuilding('house', p.x, p.z, p.rot, 5); }
  for (const h of houses) for (let n = 1; n <= 2; n++) {
    const ext = sim.planExtension(h);
    assert.equal(ext.part.kind, h.shape, `growth step ${n} of a ${h.shape} house`);
    ext.stage = 4;
    sim.addWork(ext, 1e6);
  }
  for (const h of houses) {
    const [p, q] = h.parts;
    assert.ok(Math.abs(p.lx - q.lx) >= (p.w + q.w) / 2 || Math.abs(p.lz - q.lz) >= (p.d + q.d) / 2, `the ${h.shape} parts do not overlap`);
    assert.equal(new Set(h.cells).size, h.cells.length, `the ${h.shape} house lists each cell once`);
  }
});

test('family: a couple keeps having children and their house grows to the third level', () => {
  const sim = village(10);
  const { b, h } = familyHome(sim);
  sim.res.food = 1000;
  let day = 0;
  for (; day < 100 && h.level < 3; day++) {
    sim.t += DAY;
    sim.deliver();
    sim.conceive();
    sim.planFamilies();
    const ext = sim.buildings.find((x) => x.type === 'extension' && x.of === h.id);
    if (ext) { ext.stage = 4; sim.addWork(ext, 1e6); }
  }
  assert.equal(h.level, 3, `level ${h.level} after ${day} days, ${b.kids || 0} children`);
  assert.ok(b.kids >= 4, `${b.kids} children`);
  assert.ok(sim.capOf(h) >= h.occupants.length, 'everyone has a bed');
});

test('family: children at the playfield swing, seesaw, dig or run, never sit as if fishing', () => {
  const sim = village(10);
  const p = sim.findPlot('playfield');
  sim.addBuilding('playfield', p.x, p.z, p.rot, 5);
  const kids = sim.villagers.slice(2, 6);
  for (const k of kids) k.age = 1.5;
  sim.t = sim.dayIndex() * DAY + DAY * 0.3; // morning, no feast
  const anims = new Set();
  for (let i = 0; i < 6000; i++) for (const k of kids) { updateVillager(sim, k, 0.05); anims.add(k.anim); }
  assert.ok(!anims.has('fish'), `anims ${[...anims]}`);
  for (const a of ['swing', 'seesaw', 'run']) assert.ok(anims.has(a), `${a} seen (${[...anims]})`);
});

test('family: teens never camp in winter, and a hike is home before winter starts', () => {
  const sim = village(12);
  for (const v of sim.villagers.slice(2, 6)) v.age = 3;
  sim.frng = () => 0; // every day rolls a hike
  const starts = [];
  for (let day = 0; day < 4 * 9; day++) {
    sim.t = day * DAY + DAY * 0.3;
    sim.hike = null;
    for (const v of sim.villagers) v.hike = 0;
    sim.planHike();
    if (sim.hike) starts.push({ t: sim.t, until: sim.hike.until });
  }
  const winter = (x) => Math.floor(x / SEASON) % 4 === 3;
  assert.ok(starts.length > 20, `hikes planned outside winter: ${starts.length}`);
  for (const h of starts) assert.ok(!winter(h.t) && !winter(h.until), `hike at day ${h.t / DAY | 0} runs into winter`);
});

test('a sawyer at a boxed-in sawmill gives up for the day instead of re-searching the map every task', () => {
  const sim = village(4);
  const p = sim.findPlot('sawmill');
  const b = sim.addBuilding('sawmill', p.x, p.z, p.rot, 5);
  const [sx, sz] = sim.toWorld(b, b.w * 0.15, b.d / 2 + 0.6);
  const [dx, dz] = sim.doorOf(b);
  // wall the front of the sawmill (saw spot and door) into a closed pocket
  const mx = (sx + dx) / 2, mz = (sz + dz) / 2;
  for (let k = 0; k < sim.occ.length; k++) {
    const [x, z] = sim.terrain.cellCenter(k);
    const d = Math.max(Math.abs(x - mx), Math.abs(z - mz));
    if (d > 6 && d < 10 && sim.occ[k] === 0) sim.occ[k] = 99999;
  }
  assert.equal(sim.findPath(sim.site.x, sim.site.z, sx, sz), null, 'saw spot unreachable');
  assert.equal(sim.findPath(sim.site.x, sim.site.z, dx, dz), null, 'door unreachable');
  const v = sim.villagers[0];
  v.job = 'sawyer';
  sim.res.logs = 50; sim.res.planks = 0;
  let fails = 0;
  const find = sim.findPath.bind(sim);
  sim.findPath = (...a) => { const r = find(...a); if (!r) fails++; return r; };
  sim.t = sim.dayIndex() * DAY + DAY * 0.3;
  for (let t = 0; t < DAY * 0.3; t += 0.1) updateVillager(sim, v, 0.1);
  assert.equal(sim.res.logs, 50, 'no logs taken for a saw nobody can reach');
  assert.ok(fails <= 2, `failed path searches in a morning: ${fails}`);
});

test('trades: a tanner whose vat spot and door are both walled in never starts the job', () => {
  const { sim, v } = lone(7, 'tanner');
  const p = sim.findPlot('tannery');
  const b = sim.addBuilding('tannery', p.x, p.z, p.rot, 5);
  const [sx, sz] = sim.toWorld(b, b.w / 2 + 1.2, 1.3);
  const [dx, dz] = sim.doorOf(b);
  // wall the vat spot and the door into a closed pocket
  const mx = (sx + dx) / 2, mz = (sz + dz) / 2;
  for (let k = 0; k < sim.occ.length; k++) {
    const [x, z] = sim.terrain.cellCenter(k);
    const d = Math.max(Math.abs(x - mx), Math.abs(z - mz));
    if (d > 6 && d < 10 && sim.occ[k] === 0) sim.occ[k] = 99999;
  }
  assert.equal(sim.findPath(sim.site.x, sim.site.z, sx, sz), null, 'vat spot unreachable');
  assert.equal(sim.findPath(sim.site.x, sim.site.z, dx, dz), null, 'door unreachable');
  [v.x, v.z] = [sim.site.x, sim.site.z];
  // the old code took hides, failed the walk and refunded them in the same tick, retrying every few seconds
  let hides = 3, taken = 0;
  Object.defineProperty(sim.res, 'hides', { get: () => hides, set: (n) => { if (n < hides) taken++; hides = n; } });
  sim.t = sim.dayIndex() * DAY + DAY * 0.3;
  for (let t = 0; t < DAY * 0.3; t += 0.1) updateVillager(sim, v, 0.1);
  assert.equal(taken, 0, 'no hides taken for a vat nobody can reach');
});
