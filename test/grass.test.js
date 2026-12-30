// Ground cover and water: where grass, reeds and bushes may stand, what they are built of, and that smoke shows over water.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createSimulation } from '../src/sim/sim.js';
import { VegetationView } from '../src/render/vegetation.js';
import { cover, tuftGeometry } from '../src/render/grass.js';
import { FieldsView } from '../src/render/fields.js';
import { TerrainView } from '../src/render/terrain.js';
import { WaterView } from '../src/render/water.js';
import { Effects } from '../src/render/effects.js';

const sim = createSimulation(12345), T = sim.terrain;
const veg = new VegetationView(new THREE.Scene(), sim);
const cells = Array.from(T.water, (_, k) => k);

test('no grass under water, on built ground, fields, roads or beaches; more of it at the forest edge', () => {
  const open = cells.find((k) => !T.water[k] && T.cellH[k] > 4 && T.forest[k] < -0.3 && T.waterDist[k] > 8);
  const edge = cells.find((k) => !T.water[k] && T.cellH[k] > 4 && Math.abs(T.forest[k]) < 0.03 && T.waterDist[k] > 8);
  const wood = cells.find((k) => !T.water[k] && T.cellH[k] > 4 && T.forest[k] > 0.3 && T.waterDist[k] > 8);
  assert.ok(cover(sim, open).keep > 0.5 && cover(sim, open).bare === 0);
  assert.ok(cover(sim, edge).keep > cover(sim, open).keep && cover(sim, wood).keep < cover(sim, open).keep / 2);
  assert.equal(cover(sim, cells.find((k) => T.water[k])).keep, 0);
  for (const [grid, v] of [[sim.occ, 7], [sim.reserved, 1]]) {
    const was = grid[open];
    grid[open] = v;
    assert.equal(cover(sim, open).keep, 0);
    grid[open] = was;
  }
  for (const [grid, v] of [[sim.roads.wear, 30], [sim.roads.cobble, 1]]) {
    const was = grid[open];
    grid[open] = v;
    assert.ok(cover(sim, open).bare > 0.4);
    grid[open] = was;
  }
  // the ground a tuft needs lies higher by the sea than by a lake
  const sea = cells.find((k) => T.sea[k]), lake = T.cellOf(T.lakes[1].x, T.lakes[1].z);
  assert.ok(cover(sim, sea).low > cover(sim, lake).low);
});

test('a tuft is 5-9 bent blades of 15-45 cm whose normals point up, darker at the root', () => {
  const g = tuftGeometry(() => 0.5), p = g.attributes.position, n = g.attributes.normal, b = g.attributes.aBlade;
  let top = 0, tips = 0, bent = 0;
  for (let i = 0; i < p.count; i++) {
    top = Math.max(top, p.getY(i));
    assert.ok(n.getY(i) > 0.6, 'a blade is lit like the ground');
    if (b.getX(i) === 1) { tips++; bent = Math.max(bent, Math.hypot(p.getX(i), p.getZ(i))); }
  }
  assert.ok(tips >= 5 && tips <= 10, `${tips} tips`);
  assert.ok(top > 0.15 && top <= 0.45 && bent > 0.05);
});

test('bushes are cut-out leaf cards, rocks carry the scan and are not flat shaded, flowers have petals', () => {
  assert.ok(veg.bushes.material.map && veg.bushes.material.alphaTest > 0 && veg.bushes.geometry.attributes.aPivot);
  assert.ok(veg.bushes.customDepthMaterial, 'shadows lose their leaves too');
  assert.equal(veg.bushTwigs.count, veg.bushes.count);
  assert.ok(veg.rocks.material.map && veg.rocks.material.normalMap && !veg.rocks.material.flatShading && veg.rocks.geometry.attributes.uv);
  const c = veg.flowers.geometry.attributes.color, white = Array.from({ length: c.count }, (_, i) => c.getX(i)).filter((r) => r === 1).length;
  assert.ok(white > 0 && white < c.count, 'only the petals take the colour of the flower');
});

test('reeds stand at the edge of lakes and the river, never by the sea', () => {
  assert.ok(veg.reedList.length > 100);
  for (const [x, z] of veg.reedList) {
    assert.ok(T.waterDist[T.cellOf(x, z)] <= 2 && T.coastD(x, z) > 30);
    assert.ok(Math.abs(T.heightAt(x, z)) < 0.6);
  }
});

test('a field hides the bushes and flowers that stood on it', () => {
  const cam = new THREE.Vector3(sim.site.x, 30, sim.site.z), M = new THREE.Matrix4(), at = new THREE.Vector3();
  veg.update(0.016, cam, cam);
  veg.flowers.getMatrixAt(0, M);
  const k = T.cellOf(at.setFromMatrixPosition(M).x, at.z), was = sim.reserved[k], n = veg.flowers.count;
  sim.reserved[k] = 1;
  veg.lodAt = null;
  veg.update(0.016, cam, cam);
  assert.ok(veg.flowers.count < n);
  sim.reserved[k] = was;
});

test('wheat has bent stalks with ears, and is found by the camera once it has grown', () => {
  const s = createSimulation(12345), f = { id: 1, x: s.site.x + 40, z: s.site.z, rot: 0, w: 16, d: 11, state: 'plowed', growth: 0, row: 0, rows: 5, live: true };
  s.villages[0].fields.push(f);
  const v = new FieldsView(new THREE.Scene(), s);
  v.update();
  const { crops } = v.views.get(1);
  assert.equal(crops.count, 0);
  if (crops.boundingSphere === null) crops.computeBoundingSphere(); // as the first frame drawn does
  f.state = 'ripe';
  v.update();
  assert.ok(crops.count > 400);
  assert.ok(crops.boundingSphere === null || crops.boundingSphere.containsPoint(new THREE.Vector3(f.x, s.terrain.heightAt(f.x, f.z), f.z)));
  const g = v.cropGeo;
  g.computeBoundingBox();
  assert.ok(g.attributes.aEar && g.index.count / 3 > 60);
  assert.ok(g.boundingBox.max.x - g.boundingBox.min.x > 0.3, 'a clump, not a cone');
});

test('smoke, rain and glows are drawn over the water, and the sea is open where a lake is sheltered', () => {
  const air = new THREE.Scene(), water = new WaterView(air, new TerrainView(new THREE.Scene(), sim).heightTex);
  const under = air.children.map((m) => m.renderOrder);
  new Effects(new THREE.Scene(), { smoke: null, soft: null }, sim, null, air);
  assert.ok(air.children.length > under.length + 5);
  for (const m of air.children.slice(under.length)) assert.ok(m.renderOrder > Math.max(...under));
  for (const o of under) assert.ok(o > -1, 'after the haze quad of look.js');
  const { data, width: W } = water.uniforms.uOpen.value.image, open = (x, z) => data[Math.floor((z + 512) / 1024 * W) * W + Math.floor((x + 512) / 1024 * W)] / 255;
  for (const l of T.lakes) assert.ok(open(l.x, l.z) < 0.35, `lake ${open(l.x, l.z)}`);
  const [ox, oz] = T.oceanDir;
  assert.ok(open(ox * 480, oz * 480) > 0.6);
});
