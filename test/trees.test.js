// Grown trees: leaves sit on the wood, the far copy fills the same space as the near one, and pictures keep their
// cover down the mipmaps.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { mulberry32 } from '../src/core/rng.js';
import { makeTrees, coverMips, levelCells } from '../src/render/trees.js';
import { scan } from '../src/render/scans.js';

const NAMES = ['pine', 'birch', 'oak'], trees = makeTrees(mulberry32(1));
const box = (g) => new THREE.Box3().setFromBufferAttribute(g.attributes.position);

test('leaves shrink onto the wood: every leaf pivot of a birch or oak lies on a twig', () => {
  for (const t of trees.slice(1)) {
    const wood = t.trunk.attributes.position, pivot = t.crown.attributes.aPivot, a = new THREE.Vector3(), b = new THREE.Vector3();
    for (let i = 0; i < pivot.count; i += 4) {
      a.fromBufferAttribute(pivot, i);
      let d = Infinity;
      for (let k = 0; k < wood.count; k++) d = Math.min(d, a.distanceTo(b.fromBufferAttribute(wood, k)));
      assert.ok(d < 0.5, `leaves ${d.toFixed(2)} m off the wood`);
    }
  }
});

test('the far crown fills the same space as the near one', () => {
  trees.forEach((t, i) => {
    const near = box(t.crown), far = box(t.farCrown);
    for (const [end, k] of [['max', 'y'], ['min', 'y'], ['max', 'x'], ['min', 'x']]) assert.ok(Math.abs(near[end][k] - far[end][k]) < 0.9, `${NAMES[i]} ${end}.${k}: ${near[end][k].toFixed(2)} near, ${far[end][k].toFixed(2)} far`);
  });
});

test('no broken numbers in any tree geometry', () => {
  for (const t of trees) for (const g of [t.trunk, t.crown, t.farTrunk, t.farCrown, t.card]) if (g) {
    for (const a of Object.values(g.attributes)) assert.ok(a.array.every(Number.isFinite));
    assert.ok(Math.max(...g.index.array) < g.attributes.position.count);
  }
});

test('mipmaps keep the share of solid pixels', () => {
  const N = 256, px = new Uint8Array(N * N * 4), rng = mulberry32(3); // leaf-sized slanted strokes, 2 to 5 px wide
  for (let i = 0; i < 260; i++) {
    const x = rng() * N, y = rng() * N, a = rng() * 6.28, w = 1 + rng() * 1.5;
    for (let t = 0; t < 24; t += 0.5) for (let s = -w; s <= w; s += 0.5) {
      const X = Math.round(x + Math.cos(a) * t - Math.sin(a) * s), Y = Math.round(y + Math.sin(a) * t + Math.cos(a) * s);
      if (X >= 0 && Y >= 0 && X < N && Y < N) px[(Y * N + X) * 4 + 3] = 255;
    }
  }
  const share = ({ data }) => { let n = 0; for (let i = 3; i < data.length; i += 4) n += data[i] > 127; return n / (data.length / 4); };
  const mips = coverMips(px, N, N), base = share(mips[0]);
  assert.ok(base > 0.2 && base < 0.7);
  for (const m of mips.slice(0, 6)) assert.ok(Math.abs(share(m) - base) < 0.06, `${m.width} px: ${share(m).toFixed(2)} of ${base.toFixed(2)}`);
  assert.deepEqual([mips.at(-1).width, mips.at(-1).height], [1, 1]);
});

test('a scan is one shared tiling texture, only its colour map in sRGB', () => {
  const diff = scan('bark_brown_02', 'diff');
  assert.equal(diff, scan('bark_brown_02', 'diff'));
  assert.equal(diff.wrapS, THREE.RepeatWrapping);
  assert.equal(diff.colorSpace, THREE.SRGBColorSpace);
  assert.equal(scan('bark_brown_02', 'nor').colorSpace, THREE.NoColorSpace);
});

test('near wood shows its outside: faces turn the way their normals point, or the sun lights the wrong side', () => {
  trees.forEach((t, i) => {
    const { index, attributes: { position, normal } } = t.trunk, [a, b, c, n, m] = Array.from({ length: 5 }, () => new THREE.Vector3());
    let wrong = 0;
    for (let k = 0; k < index.count; k += 3) {
      const q = [0, 1, 2].map((j) => index.getX(k + j));
      [a, b, c].forEach((v, j) => v.fromBufferAttribute(position, q[j]));
      n.set(0, 0, 0);
      for (const j of q) n.add(m.fromBufferAttribute(normal, j));
      if (b.sub(a).cross(c.sub(a)).dot(n) < 0) wrong++;
    }
    assert.ok(wrong < index.count / 3 * 0.05, `${NAMES[i]}: ${wrong} of ${index.count / 3} faces inside out`); // end caps lean either way
  });
});

test('snow lies evenly on a far pine: its whole crown leans at one slope, without upright tops', () => {
  const n = trees[0].farCrown.attributes.normal, y = Array.from({ length: n.count }, (_, i) => n.getY(i));
  assert.ok(Math.max(...y) - Math.min(...y) < 0.01, `normal.y ${Math.min(...y)} to ${Math.max(...y)}`);
});

test('the far cells of a leaf sheet get the mean colour of the near ones', () => {
  const N = 64, px = new Uint8Array(N * N * 4), rng = mulberry32(5), lin = (v) => new THREE.Color().setRGB(v / 255, 0, 0, THREE.SRGBColorSpace).r;
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const k = y < N / 2 ? 1 : x < N / 2 ? 0.7 : 0.5, v = 130 + rng() * 90; // far cells darker, as overlapping leaves make them
    px.set([v * k * 0.9, v * k, v * k * 0.8, rng() < 0.6 ? 255 : 0], (y * N + x) * 4);
  }
  levelCells(px, N);
  const mean = (x0, y0, w, k) => { let s = 0, n = 0; for (let y = y0; y < y0 + N / 2; y++) for (let x = x0; x < x0 + w; x++) { const i = (y * N + x) * 4; if (px[i + 3]) { s += lin(px[i + k]); n++; } } return s / n; };
  for (const x0 of [0, N / 2]) for (let k = 0; k < 3; k++) {
    const near = mean(0, 0, N, k), far = mean(x0, N / 2, N / 2, k);
    assert.ok(Math.abs(far / near - 1) < 0.02, `channel ${k}: ${near.toFixed(3)} near, ${far.toFixed(3)} far`);
  }
});
