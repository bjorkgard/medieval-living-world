// Headless check of the village simulation (no WebGL): runs the pure sim modules
// for the sim-time equivalent of 5 real minutes at 5x speed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSimulation, SEASON } from '../src/sim/sim.js';

const SIM_SECONDS = 5 * 60 * 5; // 5 min real time at 5x
const SEEDS = [1, 42, 1337, 2024, 90210, 777];

for (const seed of SEEDS) {
  test(`seed ${seed}: village grows within 5 min at 5x`, () => {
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
});
