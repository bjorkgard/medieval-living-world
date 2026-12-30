// Scanned surfaces: canvas looks until a material's scans are in, then the scans, laid the way the real thing is built.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { scan } from '../src/render/scans.js';
import { initMaterials, updateMaterials, Kit, MATS } from '../src/render/kit.js';

const canvas = () => new THREE.Texture();
const tex = Object.fromEntries(['thatch', 'plaster', 'timber', 'planks', 'stone', 'shingles', 'shinglesNor', 'cloth'].map((k) => [k, canvas()]));
initMaterials(tex);

test('a material keeps its canvas until all its scans have loaded, then swaps', () => {
  const arrive = (map) => { const t = scan('thatch_roof_angled', map); t.image = { width: 1, height: 1 }; t.needsUpdate = true; };
  updateMaterials(0, 0);
  assert.equal(MATS.thatch.map, tex.thatch);
  arrive('diff'); arrive('nor');
  updateMaterials(0, 0);
  assert.equal(MATS.thatch.map, tex.thatch, 'arm missing: still the canvas');
  arrive('arm');
  updateMaterials(0, 0);
  assert.equal(MATS.thatch.map, scan('thatch_roof_angled', 'diff'));
  assert.equal(MATS.thatch.normalMap, scan('thatch_roof_angled', 'nor'));
  assert.equal(MATS.planks.map, tex.planks, 'other materials wait for their own');
});

// The direction in which the texture's v (the way boards and straw run in the scans) grows on the faces towards `facing`.
function grain(geo, facing) {
  const { position: p, normal: n, uv } = geo.attributes, out = new THREE.Vector3();
  const [a, e1, e2, N] = [0, 0, 0, 0].map(() => new THREE.Vector3());
  for (let i = 0; i < p.count; i += 3) {
    if (N.fromBufferAttribute(n, i).dot(facing) < 0.6) continue;
    a.fromBufferAttribute(p, i);
    e1.fromBufferAttribute(p, i + 1).sub(a);
    e2.fromBufferAttribute(p, i + 2).sub(a);
    const v1 = uv.getY(i + 1) - uv.getY(i), v2 = uv.getY(i + 2) - uv.getY(i);
    out.add(e2.cross(N).multiplyScalar(v1).add(N.clone().cross(e1).multiplyScalar(v2)));
  }
  return out.normalize();
}
const UP = new THREE.Vector3(0, 1, 0), FRONT = new THREE.Vector3(0, 0, 1);
const main = (v) => ['x', 'y', 'z'].reduce((m, k) => (Math.abs(v[k]) > Math.abs(v[m]) ? k : m));

test('boards stand on walls, lie along benches, cross a deck; beams run lengthwise', () => {
  const K = new Kit();
  assert.equal(main(grain(K.box(MATS.planks, 8, 2.6, 0.12, 0, 0, 0), FRONT)), 'y');
  assert.equal(main(grain(K.box(MATS.planks, 2.2, 0.08, 0.3, 0, 0, 0), UP)), 'x');
  assert.equal(main(grain(K.box(MATS.planks, 0.3, 0.08, 2.2, 0, 0, 0), UP)), 'z');
  assert.equal(main(grain(K.box(MATS.planks, 2, 0.12, 9, 0, 0, 0, { rotUV: true }), UP)), 'x');
  assert.equal(main(grain(K.box(MATS.timber, 5, 0.2, 0.2, 0, 0, 0), FRONT)), 'x');
  assert.equal(main(grain(K.box(MATS.timber, 0.2, 2.5, 0.2, 0, 0, 0), FRONT)), 'y');
});

test('thatch runs up the slope the same way round on both sides of a roof', () => {
  const K = new Kit();
  K.roof(MATS.thatch, 8, 6, 3, 0.38, 0, 0, 0);
  const [front, back] = K.parts.get(MATS.thatch).map((g) => grain(g, UP));
  assert.ok(front.y > 0.5 && front.z < 0, 'front slope: v grows towards the ridge');
  assert.ok(back.y > 0.5 && back.z > 0, 'back slope: v grows towards the ridge');
});
