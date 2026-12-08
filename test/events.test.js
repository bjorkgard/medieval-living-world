// Rare random village events: the scheduler, each event started on demand, and the visitors they bring.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSimulation, DAY, SEASON } from '../src/sim/sim.js';
import { YEAR } from '../src/sim/defs.js';
import { EVENT_MIN_GAP, EVENT_LIMIT } from '../src/sim/events.js';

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

const stuck = (sim) => sim.villagers.filter((v) => v.ev || v.task?.event).map((v) => v.name);

// Runs the started event to its end; checks every tick that visitors stay out of the village's numbers.
function play(sim, kind) {
  const e = sim.event;
  assert.equal(e?.kind, kind, `${kind} started`);
  const pop = sim.villagers.length, seen = { visitors: 0, phases: new Set(), pulled: new Set() };
  let t = 0;
  while (sim.event === e) {
    sim.update(0.1); t += 0.1;
    seen.phases.add(e.phase);
    seen.visitors = Math.max(seen.visitors, sim.visitors.length);
    for (const v of sim.villagers) if (v.ev) seen.pulled.add(v.id);
    assert.ok(sim.visitors.every((p) => !sim.villagers.includes(p)), 'a visitor among the villagers');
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
  assert.ok(runs.length >= 3 && runs.length <= 40, `events in 9000 s: ${runs.length} ${runs.map((r) => r.kind)}`);
  for (let i = 1; i < runs.length; i++) assert.ok(runs[i].start - runs[i - 1].end >= EVENT_MIN_GAP, `gap ${(runs[i].start - runs[i - 1].end).toFixed(0)} s before ${runs[i].kind}`);
});

test('snapshot exposes the running event', () => {
  const sim = village();
  assert.equal(sim.snapshot().event, null);
  at(sim, 1, 0.3);
  sim.startEvent('minstrel');
  assert.deepEqual(sim.snapshot().event, { kind: 'minstrel', phase: sim.event.phase });
});
