// A lighthouse fire's halo is drawn in a fog-free glow pool so it reads from across the map; lantern glows stay fogged.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createSimulation } from '../src/sim/sim.js';
import { Effects } from '../src/render/effects.js';

test('beacon glow is unfogged, lantern glow is fogged', () => {
  const sim = createSimulation(12345);
  const tex = { soft: new THREE.Texture(), smoke: new THREE.Texture() };
  const fx = new Effects(new THREE.Scene(), tex, sim, null);
  fx.addBeacon([300, 20, 0], { id: 1 });
  fx.addLight([0, 3, 0], 0xffc070, 'lantern', { id: 2 });
  const ctx = { night: 1, weather: 'clear', wind: { speed: 0, dir: 0 }, camTarget: new THREE.Vector3(), cam: new THREE.Vector3(0, 10, 0),
    home: new THREE.Vector3(), season: 0, seasonFrac: 0, snow: 0 };
  fx.update(0.016, 0.016, 1, ctx);
  const pools = [fx.glow, fx.beaconGlow];
  const lit = pools.filter((p) => p.alpha.some((a) => a > 0));
  assert.equal(lit.length, 2);
  assert.equal(fx.beaconGlow.mat.fog, false);
  assert.equal(fx.glow.mat.fog, true);
  assert.equal(fx.beaconGlow.alpha.filter((a) => a > 0).length, 1);
  assert.equal(fx.glow.alpha.filter((a) => a > 0).length, 1);
  assert.equal(fx.beaconGlow.pos[0], 300);
  assert.equal(fx.glow.pos[0], 0);
});
