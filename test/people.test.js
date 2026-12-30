// Bodies: shared shapes with per-figure colours, planted feet, dull dyes. Quality step-down: when and in what order.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { personShape, animalShape, paint, unpaint, stride, DYES, dull } from '../src/render/bodies.js';
import { initMaterials } from '../src/render/kit.js';
import { VillagersView } from '../src/render/villagers.js';
import { judge, ladder, UNJUDGED } from '../src/render/look.js';

const run = (q, frames, ms, steps = 5, hidden = false) => {
  for (let i = 0; i < frames; i++) q = judge(q, ms, steps, hidden);
  return q;
};

test('slow frames step down once per 90, after the first 3 s, and never back up', () => {
  let q = run(UNJUDGED, 60, 50); // 3 s of warming up
  q = run(q, 88, 40);
  assert.equal(q.step, 0);
  q = run(q, 2, 40);
  assert.equal(q.step, 1);
  assert.equal(run(q, 89, 36).step, 1);
  q = run(q, 90, 36);
  assert.equal(q.step, 2);
  assert.equal(run(q, 1000, 16.7).step, 2);
  for (const ms of [33, 30, 27, 25]) q = run(q, 90, ms);
  assert.equal(q.step, 5, 'stops at the last step');
});

test('two steps in a row that did not make frames 5 % faster end the stepping for good', () => {
  const warm = run(UNJUDGED, 180, 16.7); // warmed up, no window begun
  const stuck = run(warm, 5000, 33.4); // a 30 Hz screen
  assert.equal(stuck.step, 2);
  assert.equal(run(stuck, 1000, 60).step, 2, 'not even when it gets slower');
  let q = warm;
  for (const ms of [50, 49, 40, 39, 39, 39]) q = run(q, 90, ms); // one useless step, a useful one, then two useless
  assert.equal(q.step, 4);
});

test('45 per second and faster is left alone; single hitches and a hidden tab do not count', () => {
  const warm = run(UNJUDGED, 200, 16.7);
  assert.equal(run(warm, 1000, 22).step, 0);
  let q = warm;
  for (let i = 0; i < 500; i++) q = run(run(q, 1, 400), 1, 16.7);
  assert.equal(q.step, 0);
  assert.equal(run(warm, 1000, 100, 5, true).step, 0);
});

test('a machine under 4 per second still steps down', () => {
  assert.ok(run(UNJUDGED, 200, 400).step > 0);
});

test('the ladder: pixel ratio 1.5, 1.25, small shadow map, half the shade samples, pixel ratio 1; no step that changes nothing', () => {
  assert.deepEqual(ladder(2), [{ ratio: 1.5 }, { ratio: 1.25 }, { shadow: 2048 }, { shade: 0.5 }, { ratio: 1 }]);
  assert.deepEqual(ladder(1), [{ shadow: 2048 }, { shade: 0.5 }]);
});

test('a planted foot moves back evenly, so it stays put under a walker of even speed', () => {
  for (let q = Math.PI / 2; q < 1.5 * Math.PI - 0.1; q += 0.1) assert.ok(Math.abs((stride(q + 0.1) - stride(q)) / 0.1 + 2 / Math.PI) < 1e-9);
  for (let q = 0; q < 7; q += 0.01) assert.ok(Math.abs(stride(q + 0.01) - stride(q)) < 0.03, 'no jump');
});

const check = (s, min, max) => {
  const n = s.pos.length / 3;
  assert.ok(n > min && n < max, `${n} vertices`);
  assert.ok(s.pos.every(Number.isFinite) && s.nor.every(Number.isFinite));
  for (let i = 0; i < n; i++) assert.ok(Math.abs(s.sw[i * 4] + s.sw[i * 4 + 1] + s.sw[i * 4 + 2] + s.sw[i * 4 + 3] - 1) < 1e-3, 'bone weights add up');
};

test('people: shapes are shared, colours are each figure\'s own, far shapes are light', () => {
  for (const kind of ['tunic', 'dress', 'robe']) for (const top of ['hair', 'braid', 'scarf', 'straw', 'hood', 'cap']) {
    check(personShape(kind, top, true, 0), 1500, 6000);
    check(personShape(kind, top, true, 2), 50, 500);
  }
  const s = personShape('tunic', 'hair', false, 0), a = paint(s, () => [1, 0, 0, 1]), b = paint(s, () => [0, 1, 0, 1]);
  assert.equal(s, personShape('tunic', 'hair', false, 0));
  assert.equal(a.attributes.position, b.attributes.position);
  assert.notEqual(a.attributes.color, b.attributes.color);
});

test('unpaint frees a figure\'s own colour buffer, never the shared ones', () => {
  const s = personShape('dress', 'braid', false, 1), a = paint(s, () => [1, 0, 0, 1]), b = paint(s, () => [0, 1, 0, 1]);
  let freed; // what three's renderer would drop on dispose: the index and attributes still on the geometry
  a.addEventListener('dispose', () => { freed = [a.index, ...Object.keys(a.attributes)]; });
  unpaint(a);
  assert.deepEqual(freed, [null, 'color']);
  assert.equal(b.index, s.index);
  for (const k in s.shared) assert.equal(b.attributes[k], s.shared[k], k);
});

test('animals: every kind has a body on the ground', () => {
  for (const kind of ['deer', 'stag', 'sheep', 'hen', 'pig', 'cow', 'horse', 'ox', 'wolf']) {
    const s = animalShape(kind);
    check(s, 300, 6000);
    let low = 1;
    for (let i = 1; i < s.pos.length; i += 3) low = Math.min(low, s.pos[i]);
    assert.ok(Math.abs(low) < 0.04, `${kind} stands at ${low}`);
  }
});

test('clothes are dull plant dyes, also a visitor\'s own bright colour', () => {
  for (const c of [...DYES, dull(0xb8322a), dull(0x2c3a5a)]) {
    const [r, g, b] = new THREE.Color(c).convertLinearToSRGB().toArray(), hi = Math.max(r, g, b);
    assert.ok(1 - Math.min(r, g, b) / hi <= 0.45, `${c.toString(16)} is too bright`);
  }
});

test('a grazing horse, deer and stag reach the grass with their mouths, clear of their forelegs', () => {
  initMaterials({});
  const beasts = [['horse', false], ['deer', false], ['deer', true]];
  for (const [kind, stag] of beasts) {
    const a = { id: 1, kind, stag, state: 'alive', x: 0, z: 0, heading: 0, moving: false };
    const sim = { villagers: [], visitors: [], livestock: kind === 'horse' ? [a] : [], boats: [], deer: kind === 'horse' ? [] : [a], t: 0, groundY: () => 0, terrain: { heightAt: () => 0 } };
    const world = { villages: [sim] };
    sim.world = world;
    const scene = new THREE.Scene(), view = new VillagersView(scene, world), camera = { position: new THREE.Vector3(0, 5, 9) };
    let body;
    view.update(1 / 60, camera);
    scene.traverse((o) => { if (o.isSkinnedMesh) body = o; });
    const p = new THREE.Vector3(), shape = animalShape(stag ? 'stag' : kind);
    // on to a moment at which this beast's own clock says "graze", then let the head come down
    while (body.morphTargetInfluences[0] < 0.5 && sim.t < 40) { sim.t += 0.25; view.update(1, camera); }
    for (let i = 0; i < 300; i++) view.update(1 / 60, camera);
    scene.updateMatrixWorld(true);
    body.skeleton.update();
    const head = [], legs = [];
    let low = 9;
    for (let i = 0; i < shape.slot.length; i++) {
      let neck = 0, fore = 0;
      for (let k = i * 4; k < i * 4 + 4; k++) { if (shape.si[k] === 1) neck += shape.sw[k]; if ([2, 3, 6, 7].includes(shape.si[k])) fore += shape.sw[k]; }
      if (!(neck > 0.9 && shape.pos[i * 3 + 2] > (kind === 'horse' ? 1 : 0.75)) && !(fore > 0.7 && shape.pos[i * 3 + 1] < 0.9)) continue;
      body.getVertexPosition(i, p).applyMatrix4(body.matrixWorld);
      if (fore > 0.7) legs.push(p.clone());
      else if (shape.slot[i] !== 2) { if (p.y < low) low = p.y; head.push(p.clone()); } // slot 2: antlers
    }
    assert.ok(low > -0.05 && low < 0.05, `${kind} ${stag} mouth at ${low.toFixed(2)}`);
    for (const h of head) for (const l of legs) assert.ok(h.distanceTo(l) > 0.03, `${kind} head on a foreleg`);
  }
});

test('a walker\'s planted foot does not slide, and two walkers are out of step', () => {
  initMaterials({});
  const at = (look, age) => ({ id: look, look, age, female: false, visible: true, x: 0, z: 0, heading: 0, anim: 'walk', animT: 0 });
  for (const age of [8, 1]) for (const speed of [1.2, 2.2, 2.9]) {
    const folk = [at(0.3, age), at(0.7, age)];
    const sim = { villagers: folk, visitors: [], livestock: [], boats: [], deer: [], t: 0, groundY: () => 0 };
    const world = { villages: [sim] };
    sim.world = world;
    const scene = new THREE.Scene(), view = new VillagersView(scene, world), p = new THREE.Vector3(), camera = { position: new THREE.Vector3(0, 5, 9) };
    const feet = [];
    let slip = 0, n = 0, apart = 0;
    for (let i = 0; i < 400; i++) {
      for (const v of folk) { v.z += speed / 60; v.animT += 1 / 60; }
      view.update(1 / 60, camera);
      scene.updateMatrixWorld(true);
      const now = [];
      scene.traverse((o) => { if (/^foot/.test(o.name)) now.push(o.getWorldPosition(p).clone()); });
      if (i > 100) {
        now.forEach((f, j) => { if (f.y < now[j ^ 1].y - 0.03) { slip += Math.abs(f.z - feet[j].z) * 60; n++; } }); // the lower foot of the two is planted
        assert.ok(now.every((f) => f.y > 0.01), 'no foot under the ground');
      }
      if (i < 8) apart = Math.max(apart, Math.abs(now[0].z - now[2].z)); // at once: later their own stride lengths drift them apart
      now.forEach((f, j) => { feet[j] = f; });
    }
    assert.ok(slip / n < 0.12 * speed, `age ${age} at ${speed} m/s: planted feet slide ${(slip / n).toFixed(2)} m/s`);
    assert.ok(apart > 0.02, 'in step');
  }
});
