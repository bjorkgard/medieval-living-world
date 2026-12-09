// Village founding on the 1024 m map: settlers leave a grown village, walk to a far site and make camp there.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSimulation, Village, DAY, SEASON } from '../src/sim/sim.js';
import { SIZE } from '../src/world/terrain.js';

const SEED = 12345;
const run = (w, days) => { for (let i = 0; i < Math.round((days * DAY) / 0.1); i++) w.update(0.1); };

// Grows village 0 for 60 days and on until its store can spare the settlers' kit, forces a founding and runs until
// the settlers have made camp.
function founded() {
  const w = createSimulation(SEED), v0 = w.villages[0];
  run(w, 60);
  let party = null;
  for (let d = 0; d < 60 && !(party = w.found()); d++) run(w, 1);
  assert.ok(party, 'a founding party set out');
  const members = [...party.members];
  let before = v0.villagers.length;
  for (let i = 0; i < (30 * DAY) / 0.1 && w.villages.length < 2; i++) { before = v0.villagers.length; w.update(0.1); }
  return { w, v0, members, before };
}

test('the map is 1024 m', () => {
  assert.equal(SIZE, 1024);
});

test('a forced founding makes a second working village far from the first', () => {
  const { w, v0, members, before } = founded();
  assert.equal(w.villages.length, 2);
  const v1 = w.villages[1];
  assert.ok(v1 instanceof Village);
  assert.ok(Math.hypot(v1.center.x - v0.center.x, v1.center.z - v0.center.z) >= 350, 'at least 350 m from village 0');
  assert.ok(v1.stockpile && v1.buildings.includes(v1.stockpile), 'a stockpile');
  const tent = v1.buildings.find((b) => b.type === 'tent');
  assert.ok(tent, 'a tent');
  assert.ok(members.length >= 2);
  for (const id of members) {
    const v = v1.villagers.find((x) => x.id === id);
    assert.ok(v, `settler ${id} lives in the new village`);
    assert.ok(v1.byId(v.home), `settler ${id} has a home there`);
    assert.ok(!v0.villagers.some((x) => x.id === id), `settler ${id} left village 0`);
  }
  assert.equal(v0.villagers.length, before - members.length, 'parent population dropped by the settler count');
  assert.ok(v1.name && v1.name !== v0.name, 'the new village has its own name');
  assert.notEqual(v1.seed, v0.seed);
  assert.notEqual(v1.rng, v0.rng);
  assert.ok(v1.log.some((e) => e.msg.startsWith(`${v1.name}: `)), 'its log lines carry its name');
  assert.ok(v0.log.some((e) => e.msg.includes(v1.name)), 'the parent logs the founding');
  run(w, 20);
  assert.ok(v1.buildings.some((b) => b.stage === 5 && !b.initial), 'village 1 built at least one more building');
  assert.ok(v0.villagers.length > 0 && v1.villagers.length > 0, 'both villages alive');
});

test('with 2 villages road wear decays once a day and the harsh winter is rolled once a season', () => {
  const { w } = founded();
  assert.equal(w.villages.length, 2);
  let decays = 0, rolls = 0;
  const decay = w.roads.decay.bind(w.roads);
  w.roads.decay = () => { decays++; decay(); };
  const roll = w.newSeason.bind(w);
  w.newSeason = (s) => { rolls++; roll(s); };
  const d0 = w.dayIndex(), s0 = Math.floor(w.t / SEASON);
  run(w, 12);
  assert.equal(decays, w.dayIndex() - d0);
  assert.equal(rolls, Math.floor(w.t / SEASON) - s0);
  assert.ok(rolls >= 1);
});

test('deer belong to the world, a village handle cannot tick the world', () => {
  const { w } = founded();
  const ids = w.deer.map((d) => d.id);
  assert.equal(new Set(ids).size, ids.length, 'unique deer ids');
  assert.equal(w.villages[1].deer, w.deer);
  assert.equal(w.villages[0].update, undefined);
});

// Forces a party out of the largest village; calls to findPath that end near its site go through `block`.
function party(block) {
  const w = createSimulation(SEED), v0 = w.villages[0];
  run(w, 60);
  let p = null;
  for (let d = 0; d < 60 && !(p = w.found()); d++) run(w, 1);
  assert.ok(p, 'a founding party set out');
  const find = w.findPath.bind(w);
  w.findPath = (x0, z0, x1, z1) => (Math.hypot(x1 - p.site.x, z1 - p.site.z) < 10 && block() ? null : find(x0, z0, x1, z1));
  return { w, v0, p };
}

test('a party that cannot reach its site gives up and goes home', () => {
  const { w, v0, p } = party(() => true);
  const members = [...p.members], res = { ...p.res };
  let before;
  const abandon = w.abandonParty.bind(w);
  let aborted = 0; // the members are between walks when it ends, so give one a live task to see it cleared
  w.abandonParty = (q, ms) => { ms[0].task = { onAbort: () => aborted++ }; return abandon(q, ms); };
  for (let i = 0; i < (5 * DAY) / 0.1 && w.parties.includes(p); i++) {
    before = { ...v0.res };
    w.update(0.1);
  }
  assert.ok(!w.parties.includes(p), 'the party is gone');
  assert.equal(w.villages.length, 1, 'no village founded');
  for (const id of members) {
    const v = v0.villagers.find((x) => x.id === id);
    assert.ok(v && !v.settle, `member ${id} is an ordinary villager`);
  }
  v0.rehouse();
  for (const id of members) assert.ok(v0.byId(v0.villagers.find((x) => x.id === id).home), `member ${id} has a home`);
  assert.ok(Math.abs(v0.res.food - (before.food + res.food)) < 5, 'food back');
  assert.equal(v0.res.tools, before.tools + res.tools, 'tools back');
  assert.equal(v0.res.planks, before.planks + res.planks, 'planks back');
  assert.equal(aborted, 1, 'the walk was aborted');
  assert.ok(v0.log.some((e) => /turn back: there is no way through/.test(e.msg)), 'the log says so');
});

test('a party with a reachable site still founds its village', () => {
  const { w, v0 } = party(() => false);
  for (let i = 0; i < (30 * DAY) / 0.1 && w.villages.length < 2; i++) w.update(0.1);
  assert.equal(w.villages.length, 2);
  assert.ok(!v0.log.some((e) => /turn back/.test(e.msg)), 'no abandon line');
});

test('fewer than 5 failed walks do not end a party', () => {
  let n = 0;
  const { w, v0 } = party(() => n++ < 4);
  for (let i = 0; i < (30 * DAY) / 0.1 && w.villages.length < 2; i++) w.update(0.1);
  assert.ok(n > 4, 'the walks failed 4 times');
  assert.equal(w.villages.length, 2);
  assert.ok(!v0.log.some((e) => /turn back/.test(e.msg)), 'no abandon line');
});
