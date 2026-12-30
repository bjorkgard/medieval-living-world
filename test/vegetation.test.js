// Tree LOD (brief 05): full-detail trees only within NEAR_IN m of the camera or FOCUS_IN m (x and z) of the view
// target, a low-poly copy of every other tree, hysteresis out to NEAR_OUT / FOCUS_OUT; only full-detail trees inside the
// light's shadow box cast shadows; flowers, bushes and small rocks only round the camera. Runs the view without a renderer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createSimulation } from '../src/sim/sim.js';
import { TREE_BIRCH, TREE_OAK } from '../src/world/worldgen.js';
import { VegetationView, NEAR_IN, NEAR_OUT, FOCUS_IN, FOCUS_OUT, SMALL_R } from '../src/render/vegetation.js';

const sim = createSimulation(12345);
const veg = new VegetationView(new THREE.Scene(), sim);
const cam = new THREE.Vector3(), target = new THREE.Vector3();
const look = (x, z, up, tx = x, tz = z, light) => {
  cam.set(x, Math.max(0, sim.terrain.heightAt(x, z)) + up, z);
  target.set(tx, Math.max(0, sim.terrain.heightAt(tx, tz)), tz);
  veg.update(0.016, target, cam, light);
};
const dist = (tr) => cam.distanceTo(new THREE.Vector3(tr.x, sim.terrain.heightAt(tr.x, tr.z), tr.z));
const square = (tr) => Math.max(Math.abs(tr.x - target.x), Math.abs(tr.z - target.z)); // the focus square's half-size at the tree
const zero = (a, i) => a[i * 16 + 5] === 0; // y scale: 0 only for a hidden tree
const same = (a, i, b, j) => a.slice(i * 16, i * 16 + 16).every((v, k) => v === b[j * 16 + k]);

function check() {
  let near = 0;
  for (const tr of sim.trees) {
    const f = veg.forest[tr.type], d = dist(tr);
    if (d < 120 || square(tr) < 75) assert.ok(tr.near, `tree ${tr.id} at ${d.toFixed(1)} m / ${square(tr).toFixed(1)} m is not full detail`);
    if (d > NEAR_OUT && square(tr) > FOCUS_OUT) assert.ok(!tr.near, `tree ${tr.id} at ${d.toFixed(1)} m is full detail`);
    if (tr.near) {
      near++;
      assert.ok(tr.nearSlot < f.crown.count);
      assert.ok(same(f.crown.instanceMatrix.array, tr.nearSlot, veg.mat, tr.id), 'near slot holds the tree');
    } else assert.ok(tr.farSlot < f.farCrown.count && same(f.farCrown.instanceMatrix.array, tr.farSlot, veg.mat, tr.id), 'far slot holds the tree');
  }
  assert.equal(veg.forest.reduce((s, f) => s + f.crown.count, 0), near);
  // the low-poly meshes draw only the far trees: no hidden slot left for a near one
  assert.equal(veg.forest.reduce((s, f) => s + f.farCrown.count, 0), sim.trees.length - near);
  for (const f of veg.forest) if (f.farTrunk) assert.equal(f.farTrunk.count, f.farCrown.count);
  return near;
}

test('trees near the camera are full detail, all others low-poly', () => {
  look(sim.site.x, sim.site.z, 30);
  assert.ok(check() > 100);
  assert.ok(NEAR_IN >= 120);
});

test('a camera far above the map draws full detail only round the view target', () => {
  look(0, 0, 400);
  const near = check();
  assert.ok(near > 0 && near === sim.trees.filter((tr) => tr.near && square(tr) <= FOCUS_OUT).length);
  assert.ok(FOCUS_IN >= 75);
});

test('the focus square keeps a tree on its side between FOCUS_IN and FOCUS_OUT, and moves with the target', () => {
  look(0, 0, 400);
  const before = new Map(sim.trees.map((tr) => [tr, tr.near]));
  look(0, 0, 400, 6, 0); // target under the rebuild step: nothing changes
  for (const tr of sim.trees) assert.equal(tr.near, before.get(tr));
  look(0, 0, 400, 30, 20);
  check();
  let kept = 0;
  for (const tr of sim.trees) {
    const s = square(tr);
    if (s > FOCUS_IN && s < FOCUS_OUT) { assert.equal(tr.near, before.get(tr), `tree ${tr.id} at ${s.toFixed(1)} m flipped`); kept++; }
  }
  assert.ok(kept > 0);
});

test('only full-detail trees inside the shadow box cast shadows', () => {
  // as the sky sets it: a low sun from the south-west, the light 200 m out, a +-75 m shadow camera on the target
  const light = new THREE.DirectionalLight();
  const sc = light.shadow.camera;
  sc.left = -75; sc.right = 75; sc.top = 75; sc.bottom = -75;
  const tx = sim.site.x, tz = sim.site.z, ty = Math.max(0, sim.terrain.heightAt(tx, tz));
  light.target.position.set(tx, ty, tz);
  light.position.set(tx - 120, ty + 70, tz + 140);
  look(tx + 60, tz + 40, 30, tx, tz, light);
  check();
  sc.position.copy(light.position);
  sc.lookAt(light.target.position);
  sc.updateMatrixWorld();
  const v = new THREE.Vector3();
  let inBox = 0, out = 0;
  for (const tr of sim.trees) {
    if (!tr.near || tr.state !== 'standing') continue;
    const f = veg.forest[tr.type], cast = tr.nearSlot < f.casters;
    v.set(tr.x, sim.terrain.heightAt(tr.x, tr.z), tr.z).applyMatrix4(sc.matrixWorldInverse);
    if (Math.abs(v.x) < 75 && Math.abs(v.y) < 75) { assert.ok(cast, `tree ${tr.id} in the shadow box casts no shadow`); inBox++; }
    if (Math.abs(v.x) > 100 || Math.abs(v.y) > 100) { assert.ok(!cast, `tree ${tr.id} far outside the shadow box casts`); out++; }
  }
  assert.ok(inBox > 100 && out > 0, `${inBox} in, ${out} out`);
  // the shadow pass draws the casters only, the main pass every full-detail tree
  const f = veg.forest[TREE_BIRCH], n = f.crown.count;
  assert.ok(f.casters > 0 && f.casters < n);
  for (const m of [f.trunk, f.crown]) {
    m.onBeforeShadow();
    assert.equal(m.count, f.casters);
    m.onAfterShadow();
    assert.equal(m.count, n);
  }
  look(tx + 60, tz + 40, 30, tx, tz); // no light: every full-detail tree casts
  for (const g of veg.forest) assert.equal(g.casters, g.crown.count);
});

test('a leafless low-poly birch or oak keeps branches, not a bare post', () => {
  for (const type of [TREE_BIRCH, TREE_OAK]) {
    const g = veg.forest[type].farTrunk.geometry, p = g.attributes.position, pivot = g.attributes.aPivot;
    g.computeBoundingBox();
    const tris = g.index.count / 3;
    assert.ok(tris <= 12, `${tris} triangles`);
    assert.ok(g.boundingBox.max.x - g.boundingBox.min.x > 2, 'branches reach out from the trunk');
    // the branch cards fold up on their pivot while the tree is in leaf, the trunk never does
    const folds = Array.from({ length: p.count }, (_, i) => new THREE.Vector3().fromBufferAttribute(p, i).distanceTo(new THREE.Vector3().fromBufferAttribute(pivot, i)) > 0.01);
    assert.ok(folds.includes(true) && folds.includes(false));
  }
});

test('every tree crown, near, far or beyond the map, is a cut-out picture', () => {
  const crowns = [...veg.forest.flatMap((f) => [f.crown, f.farCrown]), { geometry: veg.horizon[0], material: veg.horizon[1] }];
  for (const { geometry, material } of crowns) assert.ok(geometry.attributes.uv && material.map && material.alphaTest > 0 && material.alphaToCoverage);
  for (const f of veg.forest) for (const m of [f.trunk, f.crown]) assert.ok(m.customDepthMaterial, 'shadows move with the tree');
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
  veg.update(0.016, target, cam);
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
  veg.update(0.016, target, cam);
  for (const mesh of [veg.flowers, veg.bushes, veg.rocks]) assert.equal(inside(mesh), mesh === veg.rocks ? big : 0);
});
