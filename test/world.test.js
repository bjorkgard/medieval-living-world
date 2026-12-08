// World / Village split: one world, one village, and the same seed plays out as it did before the split.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSimulation, World, Village, DAY } from '../src/sim/sim.js';

test('the world holds exactly one village', () => {
  const w = createSimulation(12345);
  assert.ok(w instanceof World);
  assert.equal(w.villages.length, 1);
  assert.ok(w.villages[0] instanceof Village);
  assert.equal(w.villages[0].world, w);
});

// Numbers recorded from main at 7a15797 (before the split): createSimulation(12345), 3 days at dt 0.1.
test('seed 12345 plays out as before the split for 3 days', () => {
  const w = createSimulation(12345), v = w.villages[0];
  for (let i = 0; i < Math.round((3 * DAY) / 0.1); i++) w.update(0.1);
  assert.equal(v.villagers.length, 2);
  assert.deepEqual(v.buildings.map((b) => b.type), ['tent', 'stockpile', 'sawpit']);
  assert.deepEqual(v.res, {
    logs: 2, planks: 8, stone: 6, food: 55.199999999999996, iron: 0, tools: 4, meat: 0, grain: 0, hides: 0, leather: 0, wool: 0, cloth: 0, ale: 0, honey: 0,
  });
});
