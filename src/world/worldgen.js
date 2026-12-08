// Pure world generation on top of the terrain: trees, quarries, settlement site, entry road.
import { Terrain, N, CELL, HALF, SIZE } from './terrain.js';
import { smoothstep, clamp } from '../core/rng.js';

export const TREE_PINE = 0, TREE_BIRCH = 1, TREE_OAK = 2;
export const BUCKET = 16; // metres per tree spatial bucket
export const BN = SIZE / BUCKET;

export function generateWorld(rng) {
  const terrain = new Terrain(rng);
  const site = pickSite(terrain, rng, HALF / 2) || { x: 0, z: 0, y: terrain.heightAt(0, 0) };
  const trees = placeTrees(terrain, rng, site);
  const quarries = placeQuarries(terrain, rng, site);
  const entry = pickEntry(terrain, site);
  return { terrain, site, trees, quarries, entry, buckets: bucketTrees(trees) };
}

// A flat, dry spot near water with forest around it, within R of the map centre; ok(x, z) can rule spots out.
// null when nothing fits.
export function pickSite(t, rng, R, ok = () => true) {
  let best = null, bestScore = -Infinity;
  for (let pass = 0; pass < 3 && !best; pass++) {
    const relax = pass * 0.6;
    for (let z = -R; z <= R; z += 6)
      for (let x = -R; x <= R; x += 6) {
        if (!ok(x, z)) continue;
        const k = t.cellOf(x, z);
        const h = t.cellH[k];
        if (h < 1.2 || h > 14 + relax * 10) continue;
        const wd = t.waterDist[k] * CELL;
        if (wd < 12 - relax * 4 || wd > 48 + relax * 30) continue;
        let lo = Infinity, hi = -Infinity, forestNear = 0, forestHere = 0, samples = 0;
        for (let dz = -12; dz <= 12; dz += 3)
          for (let dx = -12; dx <= 12; dx += 3) {
            const hh = t.heightAt(x + dx, z + dz);
            lo = Math.min(lo, hh); hi = Math.max(hi, hh);
            if (t.forestAt(x + dx, z + dz) > 0.05) forestHere++;
          }
        if (hi - lo > 2.6 + relax * 2) continue;
        for (let a = 0; a < 16; a++) {
          const ang = (a / 16) * Math.PI * 2;
          for (const r of [28, 45, 65]) {
            samples++;
            if (t.forestAt(x + Math.cos(ang) * r, z + Math.sin(ang) * r) > 0.05) forestNear++;
          }
        }
        const fn = forestNear / samples;
        if (fn < 0.15 - relax * 0.1) continue;
        const score = fn * 3 - forestHere * 0.05 - (hi - lo) * 0.6 - Math.abs(wd - 24) * 0.03 - Math.hypot(x, z) * 0.006 + rng() * 0.4;
        if (score > bestScore) { bestScore = score; best = { x, z }; }
      }
  }
  if (best) best.y = t.heightAt(best.x, best.z);
  return best;
}

function placeTrees(t, rng, site) {
  const trees = [];
  const step = 3.3;
  for (let z = -HALF + 2; z < HALF - 2; z += step)
    for (let x = -HALF + 2; x < HALF - 2; x += step) {
      const px = x + (rng() - 0.5) * step * 0.9, pz = z + (rng() - 0.5) * step * 0.9;
      const k = t.cellOf(px, pz);
      if (k < 0) continue;
      const h = t.cellH[k];
      if (h < 0.9 || t.slope[k] > 1.7 || t.waterDist[k] < 2) continue;
      const f = t.forestAt(px, pz);
      const dSite = Math.hypot(px - site.x, pz - site.z);
      let p = smoothstep(-0.02, 0.22, f) * 0.88 + 0.012;
      p *= smoothstep(18, 34, dSite);
      if (rng() > p) continue;
      const pinePref = clamp(0.3 + (h - 9) * 0.04 + t.nB(px / 85, pz / 85) * 0.55, 0, 1);
      let type;
      if (rng() < pinePref) type = TREE_PINE;
      else type = t.nD(px / 60 + 3, pz / 60) > 0 ? TREE_BIRCH : TREE_OAK;
      trees.push({
        id: trees.length, x: px, z: pz, type,
        scale: 0.75 + rng() * 0.55, rot: rng() * Math.PI * 2,
        state: 'standing', growth: 1, stump: false, reservedBy: 0, fallDir: 0, stateT: 0,
      });
    }
  return trees;
}

function bucketTrees(trees) {
  const b = Array.from({ length: BN * BN }, () => []);
  for (const tr of trees) b[bucketOf(tr.x, tr.z)].push(tr);
  return b;
}
export function bucketOf(x, z) {
  const i = clamp(Math.floor((x + HALF) / BUCKET), 0, BN - 1), j = clamp(Math.floor((z + HALF) / BUCKET), 0, BN - 1);
  return j * BN + i;
}

function placeQuarries(t, rng, site) {
  const cands = [];
  for (let i = 0; i < 1400; i++) {
    const a = rng() * Math.PI * 2, r = 35 + rng() * 95;
    const x = site.x + Math.cos(a) * r, z = site.z + Math.sin(a) * r;
    const k = t.cellOf(x, z);
    if (k < 0 || t.water[k] || t.waterDist[k] < 3) continue;
    const h = t.cellH[k];
    cands.push({ x, z, s: t.slope[k] * 1.5 + (h - site.y) * 0.1 - r * 0.012 + rng() * 0.5 });
  }
  cands.sort((a, b) => b.s - a.s);
  // the rest of the map gets quarries too, for villages founded later: one per steep spot, well apart
  const far = [];
  for (let i = 0; i < 6000; i++) {
    const x = (rng() - 0.5) * (SIZE - 40), z = (rng() - 0.5) * (SIZE - 40);
    const k = t.cellOf(x, z);
    if (k < 0 || t.water[k] || t.waterDist[k] < 3 || Math.hypot(x - site.x, z - site.z) < 200) continue;
    far.push({ x, z, s: t.slope[k] * 1.5 + t.cellH[k] * 0.05 + rng() * 0.5 });
  }
  far.sort((a, b) => b.s - a.s);
  const out = [];
  const take = (list, max, gap) => {
    for (const c of list) {
      if (out.length >= max) break;
      if (out.some((q) => Math.hypot(q.x - c.x, q.z - c.z) < gap)) continue;
      const rocks = [];
      const n = 5 + Math.floor(rng() * 5);
      for (let i = 0; i < n; i++) {
        const a = rng() * Math.PI * 2, r = rng() * 4.5;
        rocks.push({ x: c.x + Math.cos(a) * r, z: c.z + Math.sin(a) * r, s: 1.2 + rng() * 2.4, rot: rng() * 6.28, tilt: rng() });
      }
      out.push({ id: out.length, x: c.x, z: c.z, rocks });
    }
  };
  take(cands, 4, 40); // the site's own four
  take(far, 4 * (SIZE / 512) ** 2, 140); // the map's: as many per 512 m square as the site has
  return out;
}

// Where road arrivals come from: an edge point at a fair walk from the site, or the nearest one (later villages).
export function pickEntry(t, site, nearest = false) {
  let best = null, bestScore = -Infinity;
  const E = HALF - 4;
  for (let s = 0; s < 128; s++) {
    const u = (s / 32) % 1, side = Math.floor(s / 32);
    const v = -E + u * 2 * E;
    const [x, z] = [[v, -E], [E, v], [v, E], [-E, v]][side];
    const k = t.cellOf(x, z);
    if (k < 0 || t.water[k] || t.cellH[k] < 1 || t.slope[k] > 1.2) continue;
    const d = Math.hypot(x - site.x, z - site.z);
    const score = nearest ? -d : Math.min(150, t.coastD(x, z)) * 0.02 - t.cellH[k] * 0.15 - Math.abs(d - 210) * 0.02;
    if (score > bestScore) { bestScore = score; best = { x, z }; }
  }
  return best || { x: site.x, z: site.z - 150 };
}

export { N, CELL, HALF, SIZE };
