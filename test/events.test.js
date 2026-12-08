// Rare random village events: the scheduler, each event started on demand, and the visitors they bring.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSimulation, DAY, SEASON } from '../src/sim/sim.js';
import { YEAR, HERDS, stageOf } from '../src/sim/defs.js';
import { EVENT_GAP, EVENT_MIN_GAP, EVENT_LIMIT, EVENT_KINDS } from '../src/sim/events.js';
import { mulberry32 } from '../src/core/rng.js';
import { spawnStock } from '../src/sim/animals.js';
import { task, work, go } from '../src/sim/villagers.js';

// Jump the clock to a season and part of the day without running the days between.
function at(sim, season, frac) {
  sim.t = YEAR + season * SEASON + DAY * 2 + DAY * frac;
  sim.lastDay = sim.dayIndex(); sim.lastSeason = sim.seasonIndex(); sim.lastYear = sim.year();
  sim.nextEventT = Infinity; // only the event the test starts
}

// A small finished village: farm with live fields, hives, chapel, houses, 10 adults and 3 children.
function village(seed = 42) {
  const sim = createSimulation(seed);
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
function play(sim, kind) {
  const e = sim.event;
  assert.equal(e?.kind, kind, `${kind} started`);
  const pop = sim.villagers.length, stock = sim.livestock.length, seen = { visitors: 0, phases: new Set(), pulled: new Set(), loads: new Set() };
  let t = 0;
  while (sim.event === e) {
    sim.update(0.1); t += 0.1;
    seen.phases.add(e.phase);
    seen.visitors = Math.max(seen.visitors, sim.visitors.length);
    for (const v of sim.villagers) if (v.ev) { seen.pulled.add(v.id); if (v.load) seen.loads.add(v.load); }
    assert.ok(sim.visitors.every((p) => !sim.villagers.includes(p)), 'a visitor among the villagers');
    assert.ok((e.beasts || []).every((a) => !sim.livestock.includes(a)), 'an event animal among the livestock');
    assert.ok(sim.livestock.length <= stock, 'livestock grew during the event');
    assert.equal(sim.snapshot().population, sim.villagers.length);
    assert.ok(t < EVENT_LIMIT[kind] + 1, `${kind} still running after ${t.toFixed(0)} s`);
  }
  assert.ok(!sim.lastEvent.timedOut, `${kind} ran into its time limit (${EVENT_LIMIT[kind]} s) in phase ${sim.lastEvent.phase}`);
  assert.equal(sim.villagers.length, pop, 'nobody born or lost to the event');
  assert.deepEqual(stuck(sim), [], 'villagers left in an event task');
  assert.equal(sim.visitors.length, 0, 'visitors gone');
  return { ...seen, t, e };
}

test('events: a comet at nightfall draws the villagers still outdoors to the centre, then fades by dawn', () => {
  const sim = village();
  at(sim, 1, 0.8);
  sim.update(0.1); // everyone heads home: they are outdoors until they reach the door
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
  const a = createSimulation(42), b = createSimulation(42);
  b.nextEventT = Infinity;
  while (a.t < a.nextEventT - 0.2) { a.update(0.1); b.update(0.1); }
  assert.ok(a.t > EVENT_MIN_GAP, `first event roll at ${a.t.toFixed(0)} s`);
  assert.deepEqual(a.snapshot(), b.snapshot());
  assert.equal(a.rng(), b.rng(), 'main dice in step');
});

test('events: random events fire rarely, one at a time, at least the minimum gap apart', () => {
  const sim = createSimulation(1);
  const runs = [];
  let cur = null;
  for (let i = 0; i < 9000 / 0.1; i++) {
    sim.update(0.1);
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
  const sim = createSimulation(7);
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
  while (sim.event === e) { pulled = sim.villagers.filter((v) => v.ev); sim.update(0.1); }
  assert.equal(e.cut, 'wedding');
  assert.ok(pulled.length >= 2, `pulled ${pulled.length}`);
  assert.ok(sim.dayFrac() > 0.42 && sim.dayFrac() < 0.45, `ended at ${sim.dayFrac().toFixed(3)}`);
  assert.deepEqual(stuck(sim), []);
  sim.update(0.1);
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
    while (sim.event === e && !(e.swimming && inWater(sim, v))) sim.update(0.1);
    assert.ok(inWater(sim, v), 'victim swimming');
    e.t = EVENT_LIMIT.bees;
    sim.update(0.1);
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
  while (sim.event === e && e.phase !== 'bless') sim.update(0.1);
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
