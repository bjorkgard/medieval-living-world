// Tree LOD (brief 05): full-detail trees only within NEAR_IN m of the camera, a low-poly copy of every other tree,
// hysteresis out to NEAR_OUT; flowers, bushes and small rocks only round the camera. Runs the view without a renderer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createSimulation } from '../src/sim/sim.js';
import { VegetationView, NEAR_IN, NEAR_OUT, SMALL_R } from '../src/render/vegetation.js';

const sim = createSimulation(12345);
const veg = new VegetationView(new THREE.Scene(), sim);
const cam = new THREE.Vector3();
const look = (x, z, up) => {
  cam.set(x, Math.max(0, sim.terrain.heightAt(x, z)) + up, z);
  veg.update(0.016, new THREE.Vector3(x, 0, z), cam);
};
const dist = (tr) => cam.distanceTo(new THREE.Vector3(tr.x, sim.terrain.heightAt(tr.x, tr.z), tr.z));
const zero = (a, i) => a[i * 16 + 5] === 0; // y scale: 0 only for a hidden tree
const same = (a, i, b, j) => a.slice(i * 16, i * 16 + 16).every((v, k) => v === b[j * 16 + k]);

function check() {
  let near = 0;
  for (const tr of sim.trees) {
    const f = veg.forest[tr.type], d = dist(tr);
    if (d < 120) assert.ok(tr.near, `tree ${tr.id} at ${d.toFixed(1)} m is not full detail`);
    if (d > NEAR_OUT) assert.ok(!tr.near, `tree ${tr.id} at ${d.toFixed(1)} m is full detail`);
    if (tr.near) {
      near++;
      assert.ok(tr.nearSlot < f.crown.count);
      assert.ok(same(f.crown.instanceMatrix.array, tr.nearSlot, veg.mat, tr.id), 'near slot holds the tree');
      assert.ok(zero(f.farCrown.instanceMatrix.array, tr.farSlot), 'near tree hidden from the low-poly mesh');
    } else assert.ok(same(f.farCrown.instanceMatrix.array, tr.farSlot, veg.mat, tr.id), 'far slot holds the tree');
  }
  assert.equal(veg.forest.reduce((s, f) => s + f.crown.count, 0), near);
  return near;
}

test('trees near the camera are full detail, all others low-poly', () => {
  look(sim.site.x, sim.site.z, 30);
  assert.ok(check() > 100);
  assert.ok(NEAR_IN >= 120);
});

test('a camera far above the map draws no full-detail tree', () => {
  look(0, 0, 400);
  assert.equal(check(), 0);
});

test('LOD keeps a tree on its side between NEAR_IN and NEAR_OUT, and moves with the camera', () => {
  look(sim.site.x, sim.site.z, 30);
  const before = new Map(sim.trees.map((tr) => [tr, tr.near]));
  look(sim.site.x + 6, sim.site.z, 30); // under the rebuild step: nothing changes
  for (const tr of sim.trees) assert.equal(tr.near, before.get(tr));
  look(sim.site.x + 60, sim.site.z + 40, 30);
  check();
  let kept = 0;
  for (const tr of sim.trees) {
    const d = dist(tr);
    if (d > NEAR_IN && d < NEAR_OUT) { assert.equal(tr.near, before.get(tr), `tree ${tr.id} at ${d.toFixed(1)} m flipped`); kept++; }
  }
  assert.ok(kept > 0);
});

test('a felled tree updates whichever mesh draws it', () => {
  look(sim.site.x, sim.site.z, 30);
  const near = sim.trees.find((tr) => tr.near && tr.state === 'standing'), far = sim.trees.find((tr) => !tr.near && tr.state === 'standing');
  for (const tr of [near, far]) {
    tr.state = 'gone';
    sim.dirtyTrees.add(tr.id);
  }
  veg.update(0.016, new THREE.Vector3(), cam);
  assert.ok(zero(veg.forest[near.type].crown.instanceMatrix.array, near.nearSlot));
  assert.ok(zero(veg.forest[far.type].farCrown.instanceMatrix.array, far.farSlot));
  check();
});

test('flowers, bushes and small rocks are drawn only round the camera', () => {
  look(sim.site.x, sim.site.z, 30);
  for (const [list, mesh] of [[veg.flowerList, veg.flowers], [veg.bushList, veg.bushes]]) {
    assert.ok(mesh.count > 0 && mesh.count < list.length / 4, `${mesh.count} of ${list.length}`);
    const M = new THREE.Matrix4(), p = new THREE.Vector3();
    for (let i = 0; i < mesh.count; i++) {
      p.setFromMatrixPosition((mesh.getMatrixAt(i, M), M));
      assert.ok(Math.hypot(p.x - cam.x, p.z - cam.z) < SMALL_R + 10);
    }
  }
  // rocks: the small ones round the camera, every big one (quarries) anywhere
  const big = veg.rockList.filter((e) => e[2] > 1).length, M = new THREE.Matrix4(), p = new THREE.Vector3();
  let drawnBig = 0;
  for (let i = 0; i < veg.rocks.count; i++) {
    p.setFromMatrixPosition((veg.rocks.getMatrixAt(i, M), M));
    const e = veg.rockList.find((r) => Math.abs(r[0] - p.x) < 1e-3 && Math.abs(r[1] - p.z) < 1e-3);
    if (e[2] > 1) drawnBig++;
    else assert.ok(Math.hypot(p.x - cam.x, p.z - cam.z) < SMALL_R + 10);
  }
  assert.ok(big > 0 && drawnBig === big && veg.rocks.count < veg.rockList.length);
});

test('clearing an area hides its small vegetation and keeps big rocks', () => {
  look(sim.site.x, sim.site.z, 30);
  const x = cam.x, z = cam.z, inBox = (e) => Math.abs(e[0] - x) < 40 && Math.abs(e[1] - z) < 40;
  const big = veg.rockList.filter((e) => e[2] > 1 && inBox(e)).length;
  const M = new THREE.Matrix4(), p = new THREE.Vector3();
  const inside = (mesh) => {
    let n = 0;
    for (let i = 0; i < mesh.count; i++) if (inBox(p.setFromMatrixPosition((mesh.getMatrixAt(i, M), M)).toArray([]).filter((_, k) => k !== 1))) n++;
    return n;
  };
  assert.ok(inside(veg.flowers) + inside(veg.bushes) > 0, 'nothing to clear');
  veg.clearArea(x - 40, z - 40, x + 40, z + 40);
  veg.update(0.016, new THREE.Vector3(x, 0, z), cam);
  for (const mesh of [veg.flowers, veg.bushes, veg.rocks]) assert.equal(inside(mesh), mesh === veg.rocks ? big : 0);
});
