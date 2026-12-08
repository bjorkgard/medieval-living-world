// Rare random village events: the scheduler, each event started on demand, and the visitors they bring.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSimulation, DAY, SEASON } from '../src/sim/sim.js';
import { YEAR, HERDS, stageOf } from '../src/sim/defs.js';
import { EVENT_GAP, EVENT_MIN_GAP, EVENT_LIMIT, EVENT_KINDS } from '../src/sim/events.js';
import { mulberry32 } from '../src/core/rng.js';
import { spawnStock } from '../src/sim/animals.js';
import { task, work, go, updateVillager } from '../src/sim/villagers.js';
import { abortTask } from '../src/sim/sim.js';

// Jump the clock to a season and part of the day without running the days between.
function at(sim, season, frac) {
  sim.t = YEAR + season * SEASON + DAY * 2 + DAY * frac;
  sim.lastDay = sim.dayIndex(); sim.lastSeason = sim.seasonIndex(); sim.lastYear = sim.year();
  sim.world.lastDay = sim.lastDay; sim.world.lastSeason = sim.lastSeason; // no world day or season turn either
  sim.nextEventT = Infinity; // only the event the test starts
}

// A small finished village: farm with live fields, hives, chapel, houses, 10 adults and 3 children.
function village(seed = 42) {
  const sim = createSimulation(seed).villages[0];
  const put = (type) => {
    const p = sim.findPlot(type);
    const b = sim.addBuilding(type, p.x, p.z, p.rot, 5);
    if (b.model === 'farm') { sim.planFields(b); sim.makeFieldsLive(b); }
    return b;
  };
  for (const type of ['farm', 'hives', 'chapel', 'house', 'house', 'house']) put(type);
  const { x, z } = sim.site;
  for (let i = 0; i < 13; i++) sim.spawnVillager(x + (i % 5) * 1.5 - 3, z + Math.floor(i / 5) * 1.5 + 2, i % 2 === 0, i < 10 ? undefined : 1.2);
  sim.rehouse();
  return sim;
}

// The village plus finished yards (their starting herds spawn on completion) and, where the shore allows, a dock.
function farmyard(seed = 42, types = ['coop', 'sty', 'byre', 'pen', 'stable']) {
  const sim = village(seed);
  for (const type of types) {
    const p = sim.findPlot(type);
    if (!p) continue;
    const b = sim.addBuilding(type, p.x, p.z, p.rot, 4);
    if (b.model === 'dock') sim.planPier(b);
    sim.addWork(b, 1e9);
  }
  return sim;
}
const inYard = (sim, a) => {
  const y = sim.byId(a.yard), dx = a.x - y.x, dz = a.z - y.z, c = Math.cos(y.rot), s = Math.sin(y.rot);
  return Math.abs(dx * c - dz * s) <= y.w / 2 && Math.abs(dx * s + dz * c) <= y.d / 2;
};
const herds = (sim) => JSON.stringify(sim.buildings.filter((b) => HERDS[b.model]).map((b) => [b.type, b.herd, sim.livestock.filter((a) => a.yard === b.id).length]));
const inWater = (sim, v) => { const k = sim.terrain.cellOf(v.x, v.z); return !!sim.terrain.water[k] && !(sim.bridgeH[k] === sim.bridgeH[k]); };

const stuck = (sim) => sim.villagers.filter((v) => v.ev || v.task?.event).map((v) => v.name);

// Runs the started event to its end; checks every tick that visitors stay out of the village's numbers.
function play(sim, kind, each = () => {}) {
  const e = sim.event;
  assert.equal(e?.kind, kind, `${kind} started`);
  const pop = sim.villagers.length, stock = sim.livestock.length, seen = { visitors: 0, phases: new Set(), pulled: new Set(), loads: new Set(), tools: new Set(), anims: new Set() };
  let t = 0;
  while (sim.event === e) {
    sim.world.update(0.1); t += 0.1;
    seen.phases.add(e.phase);
    seen.visitors = Math.max(seen.visitors, sim.visitors.length);
    for (const v of sim.villagers) if (v.ev) { seen.pulled.add(v.id); if (v.load) seen.loads.add(v.load); if (v.tool) seen.tools.add(v.tool); }
    for (const p of sim.visitors) seen.anims.add(p.anim);
    each();
    assert.ok(sim.visitors.every((p) => !sim.villagers.includes(p)), 'a visitor among the villagers');
    assert.ok((e.beasts || []).every((a) => !sim.livestock.includes(a)), 'an event animal among the livestock');
    assert.ok(sim.livestock.length <= stock, 'livestock grew during the event');
    assert.equal(sim.snapshot().population, sim.villagers.length);
    assert.ok(t < (e.limit ?? EVENT_LIMIT[kind]) + 1, `${kind} still running after ${t.toFixed(0)} s`);
  }
  assert.ok(!sim.lastEvent.timedOut, `${kind} ran into its time limit (${(e.limit ?? EVENT_LIMIT[kind]).toFixed(0)} s) in phase ${sim.lastEvent.phase}`);
  assert.equal(sim.villagers.length, pop, 'nobody born or lost to the event');
  assert.deepEqual(stuck(sim), [], 'villagers left in an event task');
  assert.equal(sim.visitors.length, 0, 'visitors gone');
  return { ...seen, t, e };
}

test('events: a comet at nightfall draws the villagers still outdoors to the centre, then fades by dawn', () => {
  const sim = village();
  at(sim, 1, 0.8);
  sim.world.update(0.1); // everyone heads home: they are outdoors until they reach the door
  assert.ok(sim.startEvent('comet'));
  assert.ok(!sim.startEvent('minstrel'), 'one event at a time');
  const r = play(sim, 'comet');
  assert.ok(r.pulled.size > 0, 'villagers gathered');
  assert.ok(r.t > DAY * 0.3, `comet lasted ${r.t.toFixed(0)} s`);
});

test('events: a giant turnip is pulled out by a line of villagers and feeds the village', () => {
  const sim = village();
  at(sim, 1, 0.2);
  const food = sim.res.food;
  assert.ok(sim.startEvent('turnip'));
  const r = play(sim, 'turnip');
  for (const ph of ['grow', 'farmer', 'line', 'pull', 'cheer']) assert.ok(r.phases.has(ph), `phase ${ph} seen: ${[...r.phases]}`);
  assert.ok(r.pulled.size >= 4, `pullers ${r.pulled.size}`);
  assert.ok(sim.res.food > food + 20, `food ${food} -> ${sim.res.food}`);
});

test('events: no giant turnip in winter or without fields', () => {
  const sim = village();
  at(sim, 3, 0.2);
  assert.ok(!sim.startEvent('turnip'), 'winter');
  at(sim, 1, 0.2);
  for (const f of sim.fields) f.live = false;
  assert.ok(!sim.startEvent('turnip'), 'no field');
});

test('events: pilgrims walk in, pray at the chapel, bless the fields and leave', () => {
  const sim = village();
  at(sim, 1, 0.3);
  const growth = sim.fields.map((f) => { f.state = 'growing'; f.growth = 0.2; return 0.2; });
  assert.ok(sim.startEvent('pilgrims'));
  const r = play(sim, 'pilgrims');
  assert.ok(r.visitors >= 3 && r.visitors <= 5, `monks ${r.visitors}`);
  for (const ph of ['in', 'pray', 'bless', 'out']) assert.ok(r.phases.has(ph), `phase ${ph} seen: ${[...r.phases]}`);
  assert.ok(sim.fields.some((f, i) => f.growth > growth[i] + 0.1), 'fields blessed');
});

test('events: a minstrel plays in the centre, children dance round him and adults listen', () => {
  const sim = village();
  at(sim, 1, 0.3);
  assert.ok(sim.startEvent('minstrel'));
  const kids = sim.villagers.filter((v) => v.age < 2.5).map((v) => v.id);
  const r = play(sim, 'minstrel');
  assert.equal(r.visitors, 1);
  assert.ok(r.phases.has('play'));
  assert.ok(kids.every((id) => r.pulled.has(id)), 'every child followed');
  assert.ok(r.pulled.size > kids.length, 'adults listened');
});

test('events: a bee swarm chases a villager into the water, then flies home to the hives', () => {
  const sim = village();
  at(sim, 0, 0.3);
  assert.ok(sim.startEvent('bees'));
  const e = sim.event;
  const r = play(sim, 'bees');
  assert.ok(r.phases.has('chase') && r.phases.has('home'), `phases ${[...r.phases]}`);
  assert.ok(e.route === 'loop' || r.phases.has('swim'), `route ${e.route}`);
  const hives = sim.complete('hives');
  assert.ok(Math.hypot(e.bx - hives.x, e.bz - hives.z) < 2, 'swarm back at the hives');
});

test('events: no bee swarm without hives or in autumn', () => {
  const sim = village();
  at(sim, 2, 0.3);
  assert.ok(!sim.startEvent('bees'), 'autumn');
  at(sim, 0, 0.3);
  sim.buildings = sim.buildings.filter((b) => b.type !== 'hives');
  assert.ok(!sim.startEvent('bees'), 'no hives');
});

test('events: the scheduler draws no main dice, so a village plays exactly as before until its first event', () => {
  const a = createSimulation(42).villages[0], b = createSimulation(42).villages[0];
  b.nextEventT = Infinity;
  while (a.t < a.nextEventT - 0.2) { a.world.update(0.1); b.world.update(0.1); }
  assert.ok(a.t > EVENT_MIN_GAP, `first event roll at ${a.t.toFixed(0)} s`);
  assert.deepEqual(a.snapshot(), b.snapshot());
  assert.equal(a.rng(), b.rng(), 'main dice in step');
});

test('events: random events fire rarely, one at a time, at least the minimum gap apart', () => {
  const sim = createSimulation(1).villages[0];
  const runs = [];
  let cur = null;
  for (let i = 0; i < 9000 / 0.1; i++) {
    sim.world.update(0.1);
    if (sim.event !== cur) {
      if (cur) runs[runs.length - 1].end = sim.t;
      if (sim.event) runs.push({ kind: sim.event.kind, start: sim.t });
      cur = sim.event;
    }
    assert.deepEqual(stuck(sim).filter(() => !sim.event), [], 'villagers left in an event task');
  }
  assert.ok(runs.length >= 1 && runs.length <= 9000 / EVENT_MIN_GAP, `events in 9000 s: ${runs.length} ${runs.map((r) => r.kind)}`);
  for (let i = 1; i < runs.length; i++) assert.ok(runs[i].start - runs[i - 1].end >= EVENT_MIN_GAP, `gap ${(runs[i].start - runs[i - 1].end).toFixed(0)} s before ${runs[i].kind}`);
});

test('events: gaps between random events average two seasons and are never under one', () => {
  const sim = createSimulation(7).villages[0];
  const gaps = Array.from({ length: 4000 }, () => sim.eventGap());
  const mean = gaps.reduce((a, b) => a + b, 0) / gaps.length;
  assert.equal(EVENT_GAP, SEASON * 2);
  assert.equal(EVENT_MIN_GAP, SEASON);
  assert.ok(Math.min(...gaps) >= SEASON, 'a gap under one season');
  assert.ok(mean > SEASON * 1.9 && mean < SEASON * 2.1, `mean gap ${(mean / SEASON).toFixed(2)} seasons`);
});

test('events: an escaped pig or cow runs through the village, is chased, caught and led back to its yard', () => {
  for (const types of [['sty'], ['byre']]) {
    const sim = farmyard(42, types);
    at(sim, 1, 0.3);
    const before = herds(sim);
    assert.ok(sim.startEvent('escape'), `escape from ${types}`);
    const e = sim.event, a = e.beast;
    assert.equal(a.kind, HERDS[types[0]].kind);
    const r = play(sim, 'escape');
    for (const ph of ['chase', 'corner', 'lead']) assert.ok(r.phases.has(ph), `phase ${ph} seen: ${[...r.phases]}`);
    assert.ok(r.pulled.size >= 3, `chasers ${r.pulled.size}`);
    assert.ok(e.dives > 0, 'nobody dived for it');
    assert.equal(herds(sim), before, 'herd counts changed');
    assert.ok(sim.livestock.includes(a) && !a.rider && !a.out && inYard(sim, a), 'animal back in its yard');
  }
});

test('events: nothing escapes without a sty or byre', () => {
  const sim = farmyard(42, ['coop', 'pen']);
  at(sim, 1, 0.3);
  assert.ok(!sim.startEvent('escape'));
});

test('events: a wolf sneaks up to the sheep pen at night and villagers with torches chase it into the forest', () => {
  const sim = farmyard(42, ['pen']);
  const pen = sim.complete('pen');
  at(sim, 1, 0.3);
  assert.ok(!sim.startEvent('wolf'), 'no wolf by day');
  at(sim, 1, 0.8);
  const before = herds(sim);
  assert.ok(sim.startEvent('wolf'));
  const e = sim.event;
  const r = play(sim, 'wolf');
  for (const ph of ['sneak', 'lurk', 'flee']) assert.ok(r.phases.has(ph), `phase ${ph} seen: ${[...r.phases]}`);
  assert.ok(r.pulled.size >= 2, `defenders ${r.pulled.size}`);
  assert.ok(e.torches > 0, 'no torch carried');
  assert.equal(herds(sim), before, `a sheep taken from a herd of ${pen.herd} at the keep number`);
  // a herd above the keep number: now and then one sheep is taken, never more, never below the keep number
  spawnStock(sim, pen, 8 - pen.herd);
  let lost = 0;
  for (let i = 0; i < 12; i++) {
    at(sim, 1, 0.8);
    const n = pen.herd;
    assert.ok(sim.startEvent('wolf'), `wolf ${i}`);
    play(sim, 'wolf');
    assert.ok(n - pen.herd <= 1 && pen.herd >= HERDS.pen.keep, `herd ${n} -> ${pen.herd}`);
    assert.equal(sim.livestock.filter((a) => a.yard === pen.id).length, pen.herd);
    lost += n - pen.herd;
  }
  assert.ok(lost <= 2, `sheep lost ${lost}`);
});

test('events: the tax collector rides in, takes a small bounded levy and rides off; some hide a hen or a sack first', () => {
  const sim = farmyard(42, ['coop']);
  at(sim, 1, 0.3);
  Object.assign(sim.res, { food: 200, grain: 10, planks: 30 });
  const res = { ...sim.res };
  assert.ok(sim.startEvent('tax'));
  const e = sim.event;
  const r = play(sim, 'tax');
  assert.equal(r.visitors, 1);
  for (const ph of ['in', 'collect', 'out']) assert.ok(r.phases.has(ph), `phase ${ph} seen: ${[...r.phases]}`);
  assert.ok(r.loads.has('hen') || r.loads.has('sack'), `loads ${[...r.loads]}`);
  for (const k of ['food', 'grain', 'planks']) {
    assert.ok(e.levy[k] >= 0 && e.levy[k] <= Math.ceil(res[k] * 0.05), `${k} levy ${e.levy[k]} of ${res[k]}`);
  }
  assert.ok(e.levy.food > 0, 'nothing taken');
  // a poor village: nothing below the floor is taken
  at(sim, 1, 0.3);
  Object.assign(sim.res, { food: sim.villagers.length * 2, grain: 1, planks: 2 });
  assert.ok(sim.startEvent('tax'));
  const e2 = sim.event;
  play(sim, 'tax');
  assert.deepEqual(e2.levy, { food: 0, grain: 0, planks: 0 });
});

test('events: a knight errant stops in the centre, his horse bolts, villagers catch it and he rides on', () => {
  const sim = farmyard(42, ['stable']);
  at(sim, 1, 0.3);
  const before = herds(sim);
  assert.ok(sim.startEvent('knight'));
  const e = sim.event;
  const r = play(sim, 'knight');
  assert.equal(r.visitors, 1);
  for (const ph of ['in', 'chase', 'lead', 'mount', 'out']) assert.ok(r.phases.has(ph), `phase ${ph} seen: ${[...r.phases]}`);
  assert.ok(r.pulled.size >= 3, `chasers ${r.pulled.size}`);
  assert.ok(!sim.livestock.includes(e.beast), 'the knight\'s horse in the livestock');
  assert.equal(herds(sim), before, 'stable horses changed');
});

test('events: no event starts on a wedding day before the feast is over; one still running when it begins ends there', () => {
  const sim = village();
  at(sim, 1, 0.3);
  sim.wedding = { a: sim.villagers[0].id, b: sim.villagers[1].id, day: sim.dayIndex() };
  assert.ok(!sim.startEvent('minstrel'), 'event before the feast');
  sim.wedding.day--; // yesterday's: no feast today
  assert.ok(sim.startEvent('minstrel'));
  const e = sim.event;
  sim.wedding.day++; // announced while the minstrel plays
  let pulled = [];
  while (sim.event === e) { pulled = sim.villagers.filter((v) => v.ev); sim.world.update(0.1); }
  assert.equal(e.cut, 'wedding');
  assert.ok(pulled.length >= 2, `pulled ${pulled.length}`);
  assert.ok(sim.dayFrac() > 0.42 && sim.dayFrac() < 0.45, `ended at ${sim.dayFrac().toFixed(3)}`);
  assert.deepEqual(stuck(sim), []);
  sim.world.update(0.1);
  const c = sim.campfire, feast = (v) => v.task?.actions[0]?.k === 'go' && Math.hypot(v.task.actions[0].x - c.x, v.task.actions[0].z - c.z) < 8;
  assert.deepEqual(pulled.filter((v) => !feast(v)).map((v) => v.name), [], 'pulled villagers not on their way to the feast');
});

test('events: a bee swarm cut off by its time limit never leaves its victim in the water', () => {
  for (const seed of [42, 1, 5, 7, 31337]) {
    const sim = village(seed);
    at(sim, 0, 0.3);
    assert.ok(sim.startEvent('bees'));
    const e = sim.event;
    if (e.route !== 'water') continue;
    const v = sim.villager(e.victim);
    while (sim.event === e && !(e.swimming && inWater(sim, v))) sim.world.update(0.1);
    assert.ok(inWater(sim, v), 'victim swimming');
    e.t = EVENT_LIMIT.bees;
    sim.world.update(0.1);
    assert.equal(sim.event, null);
    assert.ok(e.timedOut);
    assert.ok(!inWater(sim, v), 'victim left in the water');
    assert.deepEqual(stuck(sim), []);
    return;
  }
  assert.fail('no seed with a water route');
});

test('events: pilgrims whose fields die before the blessing still finish and leave', () => {
  const sim = village();
  at(sim, 1, 0.3);
  assert.ok(sim.startEvent('pilgrims'));
  const e = sim.event;
  while (sim.event === e && e.phase !== 'bless') sim.world.update(0.1);
  assert.equal(e.phase, 'bless');
  for (const f of sim.fields) f.live = false;
  for (const p of sim.visitors) { p.task = null; p.at = null; }
  play(sim, 'pilgrims');
});

test('events: a mounted villager and one in a boat pulled into an event are let off; horse and boat stay sound', () => {
  const sim = farmyard(42, ['sty', 'stable', 'dock']);
  const stable = sim.complete('stable'), dock = sim.complete('dock');
  assert.ok(dock, 'dock built');
  at(sim, 1, 0.3);
  assert.ok(sim.startEvent('escape'));
  const e = sim.event;
  const [rider, fisher, soft] = sim.villagers.filter((v) => !v.ev && stageOf(v.age) === 'adult');
  const horses = sim.livestock.filter((a) => a.yard === stable.id);
  const mount = (v, h) => { v.mount = h; h.rider = v.id; h.out = 'ride'; v.task = task([go(v.x + 30, v.z), work(5, 'idle')]); };
  mount(rider, horses[0]);
  mount(soft, horses[1]);
  const boat = sim.boats.find((b) => b.dock === dock.id);
  Object.assign(fisher, { inBoat: boat.id, x: boat.x, z: boat.z, task: task([work(60, 'fish')]) });
  boat.user = fisher.id;
  sim.pullIn(rider, e);
  sim.pullIn(fisher, e);
  sim.pullIn(soft, e, true);
  assert.ok(!rider.mount && !horses[0].rider && !horses[0].out && inYard(sim, horses[0]), 'horse sent home');
  assert.ok(!fisher.inBoat && !inWater(sim, fisher), 'fisher on the pier');
  assert.ok(soft.mount === horses[1] && soft.task && !soft.task.event, 'a soft pull lets the rider finish');
  play(sim, 'escape');
  assert.ok(sim.villagers.every((v) => !v.inBoat || v.id !== fisher.id));
});

test('snapshot exposes the running event', () => {
  const sim = village();
  assert.equal(sim.snapshot().event, null);
  at(sim, 1, 0.3);
  sim.startEvent('minstrel');
  assert.deepEqual(sim.snapshot().event, { kind: 'minstrel', phase: sim.event.phase });
});

test('events: the scheduler picks fairly among the kinds that can happen here, whatever the hour when it fires', () => {
  const seen = {};
  for (let salt = 1; salt <= 60; salt++) {
    const sim = farmyard(42);
    for (let i = 0; i < 3; i++) sim.spawnVillager(sim.site.x, sim.site.z + 6 + i, i % 2 === 0); // over the minimum population
    at(sim, 1, 0.5); // summer afternoon: only bees and the escape are within their hours now
    sim.erng = mulberry32(salt);
    sim.nextEventT = sim.t;
    for (let i = 0; i < 3 * DAY / 0.1 && !sim.event; i++) { sim.t += 0.1; sim.updateEvent(0); }
    assert.ok(sim.event, `salt ${salt}: nothing started in 3 days`);
    seen[sim.event.kind] = (seen[sim.event.kind] || 0) + 1;
  }
  assert.deepEqual(Object.keys(seen).sort(), [...EVENT_KINDS].sort(), `kinds picked ${JSON.stringify(seen)}`);
});

// ---------------------------------------------------------------- phase 03: lost child, fire, carried notes
const housed = (sim) => sim.villagers.filter((v) => sim.byId(v.home)?.stage === 5).length;

test('events: a child lost in the forest is searched for by the village and the finder brings it home', () => {
  const sim = village();
  at(sim, 1, 0.52);
  assert.ok(sim.startEvent('lost'));
  const e = sim.event, kid = sim.villager(e.child);
  assert.ok(['child', 'teen'].includes(stageOf(kid.age)), `lost: ${stageOf(kid.age)}`);
  const r = play(sim, 'lost');
  for (const ph of ['wander', 'lost', 'search', 'home', 'reunion']) assert.ok(r.phases.has(ph), `phase ${ph} seen: ${[...r.phases]}`);
  assert.ok(e.finder && e.finder !== kid.id, 'nobody found the child');
  assert.ok(r.pulled.size >= 5, `searchers ${r.pulled.size}`);
  const fan = [...e.fan.values()];
  const spread = Math.max(...fan.flatMap((a) => fan.map((b) => Math.hypot(a[0] - b[0], a[1] - b[1]))));
  assert.ok(fan.length >= 4 && spread > 30, `searchers fanned out ${fan.length} over ${spread.toFixed(0)} m`);
  assert.ok(e.far > 25, `child only ${e.far.toFixed(0)} m from home`);
  assert.ok(Math.hypot(kid.x - e.home[0], kid.z - e.home[1]) < 5, 'child home');
});

test('events: a lost child nobody finds walks home by itself', () => {
  const sim = village();
  at(sim, 1, 0.52);
  assert.ok(sim.startEvent('lost'));
  const e = sim.event, kid = sim.villager(e.child);
  while (sim.event === e && e.phase !== 'search') sim.world.update(0.1);
  sim.world.update(0.1);
  for (const v of sim.villagers) if (v.ev === e.id && v.id !== kid.id) { v.ev = 0; abortTask(sim, v); } // the searchers give up
  play(sim, 'lost');
  assert.ok(!e.finder, 'found by nobody');
  assert.ok(Math.hypot(kid.x - e.home[0], kid.z - e.home[1]) < 5, 'child walked home');
});

test('events: a search that runs into the night carries torches', () => {
  const sim = village();
  at(sim, 1, 0.69);
  assert.ok(sim.startEvent('lost'));
  const e = sim.event;
  let torches = 0;
  while (sim.event === e) { sim.world.update(0.1); if (sim.isNight() && e.phase === 'search') torches += sim.villagers.filter((v) => v.tool === 'torch').length; }
  assert.ok(torches > 0, 'no torch in the night search');
  assert.ok(!e.timedOut);
  assert.deepEqual(stuck(sim), []);
});

test('events: no lost child without a child or teen in the village', () => {
  const sim = village();
  at(sim, 1, 0.55);
  for (const v of sim.villagers) if (v.age < 4) v.age = 5;
  assert.ok(!sim.startEvent('lost'));
});

// A fire on the first building the event dice pick that passes want(b); salts the dice until one does.
function fire(make, want = () => true) {
  for (let salt = 1; salt < 80; salt++) {
    const sim = make();
    at(sim, 1, 0.35);
    sim.erng = mulberry32(salt);
    if (!sim.startEvent('fire')) continue;
    const b = sim.byId(sim.event.b);
    if (want(b, sim)) return { sim, e: sim.event, b };
  }
  assert.fail('no fire on a wanted building');
}
const rain = (sim) => Object.assign(sim.weather, { kind: 'rain', cloud: 0.85, precip: 1, target: { cloud: 0.85, precip: 1 }, timer: DAY * 9 });
function withWell(seed = 42) {
  const sim = village(seed);
  const p = sim.findPlot('well');
  sim.addBuilding('well', p.x, p.z, p.rot, 5);
  return sim;
}

test('events: a fire put out in time leaves the building standing; builders repair it and it works again', () => {
  const { sim, e, b } = fire(withWell, (bb) => bb.type === 'house' && bb.occupants.length);
  const occ = [...b.occupants];
  const r = play(sim, 'fire');
  for (const ph of ['burn', 'line', 'douse']) assert.ok(r.phases.has(ph), `phase ${ph} seen: ${[...r.phases]}`);
  assert.equal(e.outcome, 'saved');
  assert.ok(e.buckets > 0 && r.loads.has('bucket'), `buckets ${e.buckets}`);
  assert.ok(r.pulled.size >= 4, `bucket line ${r.pulled.size}`);
  assert.equal(b.stage, 4, 'needs a repair');
  assert.equal(b.fire, 'repair');
  for (let i = 0; i < DAY * 4 / 0.1 && b.stage < 5; i++) sim.world.update(0.1);
  assert.equal(b.stage, 5, 'repaired');
  assert.ok(!b.fire);
  assert.deepEqual(b.occupants, occ, 'residents kept their home');
});

test('events: a fire not put out in time leaves a ruin that is rebuilt from the ground; residents are housed meanwhile', () => {
  const { sim, e, b } = fire(withWell, (bb) => bb.type === 'house' && bb.occupants.length);
  rain(sim); // rain and a full bucket line would put any other fire out
  e.fierce = true; // too fierce to put out: the forced loss (tests, smoke event:fire@ruin)
  const occ = [...b.occupants], before = housed(sim);
  const r = play(sim, 'fire');
  assert.ok(r.phases.has('burn'));
  assert.equal(e.outcome, 'lost');
  assert.equal(b.stage, 0, 'ruin');
  assert.equal(b.fire, 'ruin');
  assert.deepEqual(b.occupants, []);
  assert.ok(occ.every((id) => sim.villager(id).home !== b.id), 'residents still in the ruin');
  Object.assign(sim.res, { stone: 60, planks: 60, logs: 40, food: 400 });
  for (let i = 0; i < DAY * 30 / 0.1 && b.stage < 5; i++) sim.world.update(0.1);
  assert.equal(b.stage, 5, `rebuilt (stage ${b.stage})`);
  assert.ok(!b.fire);
  assert.ok(occ.every((id) => sim.villager(id).home === b.id), 'residents back home');
  assert.ok(housed(sim) >= before, `housed ${before} -> ${housed(sim)}`);
});

test('events: fire never takes a tent, stockpile, well or animal yard, and no animal is harmed', () => {
  const seen = new Set();
  for (let salt = 1; salt <= 10; salt++) {
    const sim = farmyard(42);
    const p = sim.findPlot('well');
    sim.addBuilding('well', p.x, p.z, p.rot, 5);
    at(sim, 1, 0.35);
    sim.erng = mulberry32(salt);
    const before = herds(sim);
    assert.ok(sim.startEvent('fire'));
    const e = sim.event, b = sim.byId(e.b);
    seen.add(b.type);
    assert.ok(!['tent', 'stockpile', 'well', 'coop', 'sty', 'byre', 'pen', 'stable'].includes(b.type), `fire on the ${b.type}`);
    if (salt % 2) e.fierce = true;
    play(sim, 'fire');
    assert.equal(herds(sim), before, 'herds changed');
    assert.ok(sim.livestock.every((a) => !a.yard || inYard(sim, a) || a.out), 'an animal left its yard');
  }
  assert.ok(seen.size >= 2, `fires on ${[...seen]}`);
});

// carried note: funerals are protected like weddings
test('events: no event starts on a funeral morning before the funeral; one still running when it begins ends there', () => {
  const sim = village();
  at(sim, 1, 0.25);
  const spot = [sim.site.x + 6, sim.site.z + 6];
  sim.funeral = { day: sim.dayIndex(), at: spot, guests: new Set() };
  assert.ok(!sim.startEvent('minstrel'), 'event before the funeral');
  sim.funeral.day--; // yesterday's
  assert.ok(sim.startEvent('minstrel'));
  const e = sim.event;
  const guests = sim.villagers.filter((v) => v.ev === e.id).map((v) => v.id);
  assert.ok(guests.length >= 2);
  sim.funeral = { day: sim.dayIndex(), at: spot, guests: new Set(guests) }; // someone died in the night
  while (sim.event === e) sim.world.update(0.1);
  assert.equal(e.cut, 'funeral');
  assert.ok(sim.dayFrac() > 0.3 && sim.dayFrac() < 0.33, `ended at ${sim.dayFrac().toFixed(3)}`);
  sim.world.update(0.1);
  assert.deepEqual([...sim.funeral.guests].map((id) => sim.villager(id).name), [], 'guests not at the funeral');
});

// carried note: the butcher rechecks the animal before he takes it
test('events: the butcher never takes an animal that broke out while he walked to it', () => {
  const sim = createSimulation(7).villages[0];
  sim.villagers.length = 0;
  sim.t = Math.floor(sim.t / DAY) * DAY + DAY * 0.6;
  sim.nextEventT = Infinity;
  const v = sim.spawnVillager(sim.site.x, sim.site.z, false);
  v.job = 'butcher';
  const s = sim.findPlot('butcher');
  sim.addBuilding('butcher', s.x, s.z, s.rot, 5).stock = 0;
  const p = sim.findPlot('sty');
  const sty = sim.addBuilding('sty', p.x, p.z, p.rot, 4);
  sim.addWork(sty, 1e9);
  spawnStock(sim, sty, 3);
  updateVillager(sim, v, 0.1);
  const face = v.task.actions.find((a) => a.k === 'work')?.face;
  const pig = face && sim.livestock.find((a) => a.x === face[0] && a.z === face[1]);
  assert.ok(pig, 'butcher on his way to a pig');
  Object.assign(pig, { rider: 99999, out: 'loose' }); // it breaks out (events.js escape)
  const herd = sty.herd;
  for (let i = 0; i < 600 && v.task; i++) updateVillager(sim, v, 0.1);
  assert.ok(sim.livestock.includes(pig), 'the runaway was slaughtered');
  assert.equal(sty.herd, herd);
});

// carried note: the runaway is let go inside its yard
test('events: an escaped animal is let go inside its yard', () => {
  const out = [];
  for (const seed of [42, 1, 5, 7, 31337]) for (const types of [['sty'], ['byre']]) {
    const sim = farmyard(seed, types);
    at(sim, 1, 0.3);
    if (!sim.startEvent('escape')) continue;
    const a = sim.event.beast;
    play(sim, 'escape');
    if (!inYard(sim, a)) out.push(`${seed} ${types}`);
  }
  assert.deepEqual(out, [], 'let go outside its yard');
});

// carried note: pilgrims timed out in grown villages, where chapel and fields lie far from the road in
test('events: pilgrims in a spread-out village (chapel and fields far from the road) finish their round', () => {
  const sim = createSimulation(42).villages[0];
  const c = sim.site, en = sim.entry, a0 = Math.atan2(en.x - c.x, en.z - c.z);
  const far = (type, a) => {
    for (let r = 75; r < 120; r += 3) for (let da = 0; da < 1.2; da += 0.1) for (const sg of [1, -1]) {
      const ang = a + sg * da, x = c.x + Math.sin(ang) * r, z = c.z + Math.cos(ang) * r;
      if (sim.plotCheck(type, x, z, 0) && sim.findPath(c.x, c.z, x, z + 6)) return sim.addBuilding(type, x, z, 0, 5);
    }
    return null;
  };
  const chapel = far('chapel', a0 - 1.3), farm = far('farm', a0 + 1.3); // on either side of the road in, far out
  assert.ok(chapel && farm, 'far plots');
  sim.planFields(farm); sim.makeFieldsLive(farm);
  for (let i = 0; i < 6; i++) sim.spawnVillager(c.x + i, c.z + 2, i % 2 === 0);
  at(sim, 1, 0.3);
  assert.ok(sim.startEvent('pilgrims'));
  const r = play(sim, 'pilgrims');
  for (const ph of ['in', 'pray', 'bless', 'out']) assert.ok(r.phases.has(ph), `phase ${ph} seen: ${[...r.phases]}`);
  assert.ok(r.t > EVENT_LIMIT.pilgrims, `round took ${r.t.toFixed(0)} s, within the old ${EVENT_LIMIT.pilgrims.toFixed(0)} s limit`);
});

// ---------------------------------------------------------------- phase 04: robber, Robin Hood, phase 03 leftovers
function robbed(seed = 42) {
  const sim = village(seed);
  const p = sim.findPlot('bakery');
  const shop = sim.addBuilding('bakery', p.x, p.z, p.rot, 5);
  shop.stock = 10;
  at(sim, 1, 0.42);
  for (const v of sim.villagers) v.shopDay = sim.dayIndex(); // nobody buys at the counter this evening (nor at night)
  return { sim, shop };
}

test('events: a robber sneaks in at dusk and steals; villagers chase him with torches, catch him, take the goods back and lock him in the stocks', () => {
  const { sim, shop } = robbed();
  assert.ok(sim.startEvent('robber'));
  const e = sim.event, robber = sim.visitors[0];
  assert.equal(robber.kind, 'robber');
  let restocked = null; // the counter the moment the goods are back (by day the shoppers empty it again)
  const r = play(sim, 'robber', () => { if (e.loot?.back && restocked === null) restocked = shop.stock; });
  for (const ph of ['sneak', 'steal', 'chase', 'corner', 'lead', 'stocks']) assert.ok(r.phases.has(ph), `phase ${ph} seen: ${[...r.phases]}`);
  assert.ok(e.loot.n > 0 && e.loot.n <= 6 && e.loot.from === shop.id, `loot ${JSON.stringify(e.loot)}`);
  assert.equal(e.loot.back, e.loot.n, 'goods not returned');
  assert.equal(restocked, 10, 'shop counter not restocked');
  assert.ok(r.pulled.size >= 3, `chasers ${r.pulled.size}`);
  assert.ok(r.tools.has('torch'), 'no torch in the night chase');
  const s = sim.pillory;
  assert.ok(s && s.p === robber, 'robber not in the stocks');
  assert.ok(!sim.villagers.includes(robber) && !sim.visitors.includes(robber));
  assert.ok(Math.hypot(robber.x - s.x, robber.z - s.z) < 0.5);
  assert.ok(s.until - sim.t >= DAY * 2 - 1 && s.until - sim.t <= DAY * 3, `in the stocks for ${((s.until - sim.t) / DAY).toFixed(2)} days`);
  assert.ok(!sim.startEvent('robber'), 'a second robber while the stocks are taken');
});

test('events: passers-by throw mud at the robber in the stocks and go back to their day; he is let go, slinks off and the stocks go', () => {
  const { sim } = robbed();
  assert.ok(sim.startEvent('robber'));
  play(sim, 'robber');
  const s = sim.pillory, robber = s.p, pop = sim.villagers.length;
  assert.equal(sim.event, null, 'the stocks hold up the scheduler');
  const throwers = new Set(), back = new Set();
  let released = false;
  for (let i = 0; i < DAY * 4 / 0.1 && sim.pillory; i++) {
    sim.world.update(0.1);
    if (s.phase === 'free') released = true;
    assert.equal(sim.snapshot().population, sim.villagers.length);
    assert.ok(!sim.villagers.includes(robber), 'robber counted');
    for (const v of sim.villagers) {
      if (v.task?.mud) { throwers.add(v.id); back.delete(v.id); }
      else if (throwers.has(v.id) && (v.task || v.wait > 0)) back.add(v.id);
    }
  }
  assert.equal(sim.pillory, null, 'stocks still up');
  assert.ok(released);
  assert.ok(s.hits > 0 && s.dirt > 0, `mud thrown ${s.hits}, dirt ${s.dirt}`);
  assert.ok(throwers.size > 0);
  assert.deepEqual([...throwers].filter((id) => !back.has(id)), [], 'mud throwers who never went back to their day');
  assert.ok(Math.hypot(robber.x - s.lair[0], robber.z - s.lair[1]) < 2, 'robber did not reach the forest');
  assert.equal(sim.villagers.length, pop);
  assert.deepEqual(stuck(sim), []);
  assert.ok(sim.villagers.every((v) => !v.task?.mud));
});

test('events: a robber event cut off mid-chase still ends with him caught, the goods back and him in the stocks', () => {
  const { sim, shop } = robbed();
  assert.ok(sim.startEvent('robber'));
  const e = sim.event;
  while (sim.event === e && e.phase !== 'chase') sim.world.update(0.1);
  assert.equal(e.phase, 'chase');
  assert.ok(shop.stock < 10, 'nothing stolen');
  e.t = EVENT_LIMIT.robber;
  sim.world.update(0.1);
  assert.equal(sim.event, null);
  assert.equal(shop.stock, 10, 'goods not returned');
  assert.ok(sim.pillory?.p.kind === 'robber', 'robber not in the stocks');
  assert.deepEqual(stuck(sim), []);
  for (let i = 0; i < DAY * 4 / 0.1 && sim.pillory; i++) sim.world.update(0.1);
  assert.equal(sim.pillory, null);
});

test('events: Robin Hood and his men bring gifts; the village feasts and dances with them to the lute; then they walk back into the forest', () => {
  const sim = village();
  at(sim, 1, 0.25);
  assert.ok(sim.startEvent('robin'));
  const e = sim.event;
  assert.ok(sim.visitors.length >= 5 && sim.visitors.length <= 7, `band of ${sim.visitors.length}`);
  assert.equal(sim.visitors[0].kind, 'robin');
  let before = { ...sim.res };
  while (sim.event === e && e.phase === 'in') { before = { ...sim.res }; sim.world.update(0.1); }
  assert.equal(e.phase, 'feast');
  for (const k of ['grain', 'hides', 'cloth']) assert.equal(sim.res[k] - before[k], e.gifts[k], `${k} gift credited`);
  assert.ok(Math.abs(sim.res.food - before.food - e.gifts.food) < 3, `food ${before.food} -> ${sim.res.food}, gift ${e.gifts.food}`);
  assert.ok(e.gifts.food >= 20 && e.gifts.food <= 60 && ['grain', 'hides', 'cloth'].every((k) => e.gifts[k] > 0 && e.gifts[k] <= 10), `gifts ${JSON.stringify(e.gifts)}`);
  const r = play(sim, 'robin');
  for (const ph of ['feast', 'out']) assert.ok(r.phases.has(ph), `phase ${ph} seen: ${[...r.phases]}`);
  assert.ok(r.pulled.size >= 8, `feasters ${r.pulled.size}`);
  assert.ok(r.anims.has('lute') && r.anims.has('dance'), `band ${[...r.anims]}`);
});

test('events: no Robin Hood in winter; he gives way to a wedding or a funeral', () => {
  const sim = village();
  at(sim, 3, 0.25);
  assert.ok(!sim.startEvent('robin'), 'winter');
  for (const cut of ['wedding', 'funeral']) {
    at(sim, 1, 0.25);
    assert.ok(sim.startEvent('robin'), cut);
    const e = sim.event;
    sim[cut] = cut === 'wedding' ? { a: sim.villagers[0].id, b: sim.villagers[1].id, day: sim.dayIndex() } : { day: sim.dayIndex(), at: [sim.site.x + 6, sim.site.z + 6], guests: new Set() };
    while (sim.event === e) sim.world.update(0.1);
    assert.equal(e.cut, cut);
    assert.equal(sim.visitors.length, 0, 'band left behind');
    assert.deepEqual(stuck(sim), []);
    sim[cut] = null;
  }
});

// leftover b: a lost child whose search a funeral cuts off walks home
test('events: a lost child whose search is cut off by a funeral walks home', () => {
  const sim = village();
  at(sim, 1, 0.52);
  assert.ok(sim.startEvent('lost'));
  const e = sim.event, kid = sim.villager(e.child);
  while (sim.event === e && e.phase !== 'search') sim.world.update(0.1);
  sim.world.update(0.1);
  for (const v of sim.villagers) if (v.ev === e.id && v.id !== kid.id) { v.ev = 0; abortTask(sim, v); } // nobody finds the child
  sim.funeral = { day: sim.dayIndex() + (sim.dayFrac() > 0.3 ? 1 : 0), at: [sim.site.x + 6, sim.site.z + 6], guests: new Set() };
  while (sim.event === e) sim.world.update(0.1);
  assert.equal(e.cut, 'funeral');
  assert.ok(Math.hypot(kid.x - e.home[0], kid.z - e.home[1]) > 20, 'child already home');
  sim.world.update(0.1);
  const g = kid.task?.actions[0];
  assert.ok(g?.k === 'go' && Math.hypot(g.x - e.home[0], g.z - e.home[1]) < 3, 'child not on the way home');
  let d = Infinity;
  for (let i = 0; i < 900; i++) { sim.world.update(0.1); d = Math.min(d, Math.hypot(kid.x - e.home[0], kid.z - e.home[1])); }
  assert.ok(d < 3, `child got within ${d.toFixed(1)} m of home`);
});

// ---------------------------------------------------------------- phase 04 rework: the robber by night, small fixes
// The robbed village at noon; the robber starts at the first moment his kind allows (as the scheduler would).
function robberStarts(seed) {
  const { sim, shop } = robbed(seed);
  at(sim, 1, 0.3);
  for (const v of sim.villagers) v.shopDay = sim.dayIndex();
  for (let i = 0; i < DAY / 0.1 && !sim.startEvent('robber'); i++) sim.world.update(0.1);
  assert.equal(sim.event?.kind, 'robber', `seed ${seed}: no robber all day`);
  return { sim, shop, e: sim.event };
}
const dark = (f) => f > 0.74 || f < 0.23; // dusk (torches lit) or night

test('events: the robber steals at dusk or night and is caught and put in the stocks before dawn, on several seeds', () => {
  for (const seed of [42, 1, 5, 7, 11, 2024]) {
    const { sim, e } = robberStarts(seed);
    const when = {};
    play(sim, 'robber', () => {
      if (e.loot && when.steal === undefined) when.steal = sim.dayFrac();
      if (e.catcher && when.catch === undefined) when.catch = sim.dayFrac();
      if (e.phase === 'stocks' && when.lock === undefined) when.lock = sim.dayFrac();
    });
    const at3 = JSON.stringify(when, (k, f) => (typeof f === 'number' ? +f.toFixed(3) : f));
    assert.ok(when.steal !== undefined && dark(when.steal), `seed ${seed}: theft not in the dark ${at3}`);
    assert.ok(when.catch !== undefined && sim.world.isNight.call({ dayFrac: () => when.catch }), `seed ${seed}: caught outside the night ${at3}`);
    assert.ok(when.lock !== undefined && sim.world.isNight.call({ dayFrac: () => when.lock }), `seed ${seed}: locked in the stocks outside the night ${at3}`);
  }
});

test('events: a robber whose walk to the door fails part-way goes on to the door; he does not wait out his lurk again', () => {
  const { sim, e } = robberStarts(42);
  const p = sim.visitors[0];
  while (sim.event === e && !(p.anim === 'walk' && !e.loot)) sim.world.update(0.1);
  for (let i = 0; i < 20; i++) sim.world.update(0.1); // well on his way
  assert.ok(p.anim === 'walk' && !e.loot, `not walking to the door: ${p.anim} ${e.phase}`);
  p.task = null; p.wait = 1.5; // what updateVisitor does on a failed walk
  let knelt = false;
  while (sim.event === e && !e.loot) { sim.world.update(0.1); if (p.anim === 'kneel' && e.phase !== 'steal') knelt = true; }
  assert.ok(!knelt, 'he crouched to lurk again');
  assert.ok(e.loot && dark(sim.dayFrac()) && sim.dayFrac() < 0.9, `theft at ${sim.dayFrac().toFixed(3)}, not at nightfall`);
});

test('events: a robber cut off by a wedding or a funeral before he steals is not put in the stocks; he slinks back into the forest', () => {
  for (const cut of ['wedding', 'funeral']) {
    const { sim, e, shop } = robberStarts(42);
    sim[cut] = cut === 'wedding' ? { a: sim.villagers[0].id, b: sim.villagers[1].id, day: sim.dayIndex() } : { day: sim.dayIndex(), at: [sim.site.x + 6, sim.site.z + 6], guests: new Set() };
    while (sim.event === e) sim.world.update(0.1);
    assert.equal(e.cut, cut);
    assert.equal(e.loot, null, 'he stole before the cut');
    assert.equal(shop.stock, 10);
    assert.ok(!sim.pillory || sim.pillory.phase !== 'locked', `${cut}: robber locked in the stocks without a theft`);
    const robber = sim.pillory?.p;
    for (let i = 0; i < DAY / 0.1 && sim.pillory; i++) { sim.world.update(0.1); assert.ok(sim.pillory?.phase !== 'locked'); }
    assert.equal(sim.pillory, null, 'robber still about');
    if (robber) assert.ok(Math.hypot(robber.x - e.lair[0], robber.z - e.lair[1]) < 2, 'robber did not reach the forest');
    assert.deepEqual(stuck(sim), []);
    sim[cut] = null;
  }
});

test('events: Robin Hood with the trade stores full gives food only and says so', () => {
  const sim = village();
  at(sim, 1, 0.25);
  for (const k of ['grain', 'hides', 'cloth']) sim.res[k] = 12;
  assert.ok(sim.startEvent('robin'));
  const e = sim.event;
  while (sim.event === e && e.phase === 'in') sim.world.update(0.1);
  const msg = sim.log.map((l) => l.msg).find((m) => m.startsWith('Robin Hood gives'));
  assert.equal(msg, `Robin Hood gives the village ${e.gifts.food} food. A feast!`);
});
