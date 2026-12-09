// World / Village split: one world, one village to start with, and a seed plays out the same every time.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSimulation, World, Village, DAY } from '../src/sim/sim.js';

test('the world starts with exactly one village', () => {
  const w = createSimulation(12345);
  assert.ok(w instanceof World);
  assert.equal(w.villages.length, 1);
  assert.ok(w.villages[0] instanceof Village);
  assert.equal(w.villages[0].world, w);
});

// Numbers re-recorded for the 1024 m map (brief 03): createSimulation(12345), 3 days at dt 0.1. The map, site, entry,
// trees, quarries and deer are new; the first 3 days of the camp play out as they did on the 512 m map.
test('seed 12345 plays out as recorded for 3 days', () => {
  const w = createSimulation(12345), v = w.villages[0];
  assert.deepEqual([w.site.x, w.site.z, w.entry.x, w.entry.z], [68, 128, 508, 127]);
  assert.deepEqual([w.trees.length, w.quarries.length, w.deer.length, v.name], [22672, 16, 45, 'Stonehurst']);
  for (let i = 0; i < Math.round((3 * DAY) / 0.1); i++) w.update(0.1);
  assert.equal(v.villagers.length, 2);
  assert.deepEqual(v.buildings.map((b) => b.type), ['tent', 'stockpile', 'sawpit']);
  assert.deepEqual(v.res, {
    logs: 2, planks: 8, stone: 6, food: 55.199999999999996, iron: 0, tools: 4, meat: 0, grain: 0, hides: 0, leather: 0, wool: 0, cloth: 0, ale: 0, honey: 0,
  });
});
