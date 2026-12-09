// Hover tooltips (hover-tooltips brief 01): villager activity text, building text and the building hit test. Pure, no DOM.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { villagerTip, buildingTip, inRect } from '../src/ui/tooltip.js';
import { work, go } from '../src/sim/villagers.js';

const village = (buildings = [], villagers = []) => ({ buildings, villagers, byId: (id) => buildings.find((b) => b.id === id) });
const folk = (o) => ({ id: 1, name: 'Alice', age: 6, job: 'woodcutter', visible: true, anim: 'idle', load: null, carry: null, task: null, ...o });
const doing = (a, o = {}) => folk({ task: { actions: [a], i: 0 }, anim: a.anim || 'walk', ...o });

test('villager tip: name and job-prefixed activity', () => {
  const t = villagerTip(doing(work(5, 'chop', 'axe')), village());
  assert.equal(t.title, 'Alice');
  assert.deepEqual(t.lines, ['Woodcutter · felling a tree']);
});

test('villager activity covers carrying, sleep, walking, play and generic work', () => {
  const stock = { id: 9, label: 'House' };
  const line = (v, vil = village([stock])) => villagerTip(v, vil).lines[0];
  assert.equal(line(doing(go(1, 1), { job: 'sawyer', load: 'planks', carry: { res: 'planks', n: 2, to: 9 } })), 'Sawyer · carrying planks to the house');
  assert.equal(line(doing(go(1, 1), { load: 'log', carry: { res: 'logs', n: 2 } })), 'Woodcutter · carrying logs');
  assert.equal(line(doing({ k: 'sleep' }, { visible: false })), 'Woodcutter · asleep at home');
  assert.equal(line(doing(go(1, 1))), 'Woodcutter · walking');
  assert.equal(line(doing({ k: 'chase', id: 2, t: 2 }, { age: 1, job: 'child', anim: 'run' })), 'playing');
  assert.equal(line(doing(go(1, 1), { age: 1, job: 'child' })), 'walking');
  assert.equal(line(doing(work(3.5, 'hammer', 'hammer'), { job: 'builder' })), 'Builder · building');
  assert.equal(line(doing(work(6, 'kneel'), { job: 'baker' })), 'Baker · baking bread');
  assert.equal(line(doing(work(5, 'pray'), { job: 'farmer' })), 'Farmer · praying');
  assert.equal(line(folk({ job: 'elder' })), 'Elder · resting');
});

test('building tip: label, stage, produce and residents', () => {
  const vil = village([], [folk({ home: 5 }), folk({ id: 2, name: 'John', home: 5 }), folk({ id: 3, name: 'Hugh', home: 6 })]);
  assert.deepEqual(buildingTip({ id: 4, type: 'sawpit', model: 'sawpit', label: 'Sawpit', stage: 3 }, vil), { title: 'Sawpit', lines: ['Under construction — walls', 'Produces: planks'] });
  assert.deepEqual(buildingTip({ id: 4, type: 'farm2', model: 'farm', label: 'Farm and barn', stage: 5 }, vil), { title: 'Farm and barn', lines: ['Produces: grain'] });
  assert.deepEqual(buildingTip({ id: 5, type: 'house', model: 'house', label: 'House', stage: 5 }, vil), { title: 'House', lines: ['Home of Alice, John'] });
  assert.deepEqual(buildingTip({ id: 7, type: 'tent', model: 'tent', label: 'Tent', stage: 5 }, vil), { title: 'Tent', lines: ['Empty'] });
  assert.deepEqual(buildingTip({ id: 8, type: 'chapel', model: 'chapel', label: 'Chapel', stage: 0 }, vil), { title: 'Chapel', lines: ['Under construction — staked'] });
});

test('inRect tests a point against the rotated footprint', () => {
  const b = { x: 10, z: -4, rot: Math.PI / 2, w: 8, d: 2 }; // turned a quarter: 8 m runs along z, 2 m along x
  assert.ok(inRect(b, 10, -4));
  assert.ok(inRect(b, 10.9, -4 + 3.9));
  assert.ok(!inRect(b, 10 + 3.9, -4), 'outside the short side');
  assert.ok(!inRect({ ...b, w: 0, d: 0 }, 10, -4), 'rings (no footprint) never hit');
});
