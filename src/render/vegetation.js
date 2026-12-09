// Instanced forests (pine/birch/oak: full detail near the camera and round the view target, low-poly beyond), stumps,
// felled logs, bushes, rocks, flowers, grass tufts around the camera and a far-forest band to the horizon.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { TREE_PINE, TREE_BIRCH, TREE_OAK } from '../world/worldgen.js';
import { HALF, N, SIZE } from '../world/terrain.js';
import { mulberry32, hash2 } from '../core/rng.js';
import { patch, depthFor, G } from './env.js';

const AREA = (SIZE / 512) ** 2; // rocks, bushes and flowers keep their density per m² from the 512 m map

// Tree LOD: full detail within NEAR_IN m of the camera or FOCUS_IN m (in x and z) of the view target, kept out to
// NEAR_OUT / FOCUS_OUT (hysteresis), a low-poly copy beyond. Re-sorted when the camera or the target has moved STEP m,
// so NEAR_IN carries STEP on top of the 120 m and FOCUS_IN on top of the 75 m (the shadow camera's half-size) that
// must never change.
const STEP = 8;
export const NEAR_IN = 120 + STEP, NEAR_OUT = 145;
export const FOCUS_IN = 75 + STEP, FOCUS_OUT = 95;
// Only full-detail trees inside the light's shadow box (light space) cast shadows: those outside it draw nothing into
// the shadow map. The box grows by CAST_PAD m for a crown's reach and by CAST_UP m more on the side a tree leans into
// in light space (its height); re-packed when the target moves PACK_STEP m or the light turns PACK_TURN rad.
const CAST_PAD = 12, CAST_UP = 12, PACK_STEP = 2, PACK_TURN = 0.01;
export const SMALL_R = 110; // flowers, bushes and small rocks are drawn only this near the camera
const HIDE = new THREE.Matrix4().makeScale(0, 0, 0).elements;

// Indices of points bucketed on a GRID m grid, so a re-sort only visits what lies near the camera.
const GRID = 64, GN = SIZE / GRID;
const cellOf = (v) => Math.min(GN - 1, Math.max(0, Math.floor((v + HALF) / GRID)));
function bucket(list, xz) {
  const b = Array.from({ length: GN * GN }, () => []);
  list.forEach((e, i) => { const [x, z] = xz(e); b[cellOf(z) * GN + cellOf(x)].push(i); });
  return b;
}
function within(b, x, z, r, fn) {
  for (let j = cellOf(z - r), j1 = cellOf(z + r); j <= j1; j++)
    for (let i = cellOf(x - r), i1 = cellOf(x + r); i <= i1; i++) for (const k of b[j * GN + i]) fn(k);
}

// Whether a tree based at (x, y, z) can draw into light's shadow map: its base inside the shadow camera's box (in light
// space, see CAST_PAD). Mirrors the light's shadow camera, which looks from light.position at its target. Takes the
// tree's own position, not its matrix: a gone tree's matrix is zeroed, so a regrown one would read as the origin.
function shadowBox(light) {
  const o = light.target.position, d = new THREE.Vector3().subVectors(light.position, o).normalize(), sc = light.shadow.camera;
  const ax = new THREE.Vector3(0, 1, 0).cross(d).normalize(), ay = d.clone().cross(ax);
  return (px, py, pz) => {
    const x = px - o.x, y = py - o.y, z = pz - o.z;
    const u = x * ax.x + y * ax.y + z * ax.z, v = x * ay.x + y * ay.y + z * ay.z;
    return u > sc.left - CAST_PAD && u < sc.right + CAST_PAD && v > sc.bottom - CAST_PAD - CAST_UP && v < sc.top + CAST_PAD;
  };
}

function colorize(geo, fn) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const p = g.attributes.position;
  const col = new Float32Array(p.count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    fn(c, p.getX(i), p.getY(i), p.getZ(i), i);
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}
function jitter(geo, rng, amt) {
  const p = geo.attributes.position;
  const map = new Map();
  for (let i = 0; i < p.count; i++) {
    const key = `${p.getX(i).toFixed(3)},${p.getY(i).toFixed(3)},${p.getZ(i).toFixed(3)}`;
    if (!map.has(key)) map.set(key, [(rng() - 0.5) * amt, (rng() - 0.5) * amt, (rng() - 0.5) * amt]);
    const [a, b, c] = map.get(key);
    p.setXYZ(i, p.getX(i) + a, p.getY(i) + b, p.getZ(i) + c);
  }
  return geo;
}
function withPivot(geo, px, py, pz) {
  const n = geo.attributes.position.count;
  const a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = px; a[i * 3 + 1] = py; a[i * 3 + 2] = pz; }
  geo.setAttribute('aPivot', new THREE.BufferAttribute(a, 3));
  return geo;
}
function clean(g) {
  for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'color', 'aPivot'].includes(k)) g.deleteAttribute(k);
  return g;
}

// ---------------- tree geometries ----------------
function pineGeos(rng) {
  const trunk = colorize(new THREE.CylinderGeometry(0.13, 0.26, 3.2, 6).translate(0, 1.6, 0), (c, x, y) => c.setRGB(0.30 + y * 0.02, 0.2, 0.13));
  const tiers = [[1.5, 2.25, 3.3], [3.0, 1.8, 2.9], [4.4, 1.35, 2.5], [5.7, 0.9, 2.1], [6.8, 0.5, 1.6]];
  const parts = tiers.map(([y, r, h], i) => {
    const g = jitter(new THREE.ConeGeometry(r, h, 9, 2).translate(0, y + h / 2, 0), rng, 0.28);
    g.computeVertexNormals();
    return colorize(g, (c, x, yy, z) => {
      const t = (yy - y) / h;
      const shade = 0.55 + t * 0.55 + i * 0.04;
      c.setRGB(0.10 * shade, 0.26 * shade, 0.13 * shade);
    });
  });
  const crown = mergeGeometries(parts.map(clean));
  return { trunk: clean(trunk), crown };
}

function birchGeos(rng) {
  const tr = new THREE.CylinderGeometry(0.1, 0.17, 7.5, 7, 10).translate(0, 3.75, 0);
  const marks = [];
  for (let i = 0; i < 12; i++) marks.push([rng() * 7, rng() * 6.28]);
  const trunk = colorize(tr, (c, x, y, z) => {
    const a = Math.atan2(z, x);
    const dark = marks.some(([my, ma]) => Math.abs(y - my) < 0.12 && Math.abs(Math.sin((a - ma) / 2)) < 0.4) || y < 0.4;
    if (dark) c.setRGB(0.12, 0.11, 0.1); else c.setRGB(0.86, 0.85, 0.8);
  });
  const branches = [];
  const pivots = [];
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + rng() * 0.6, y = 3.4 + i * 0.6, L = 1.6 + rng() * 0.8;
    const b = new THREE.CylinderGeometry(0.03, 0.06, L, 4).translate(0, L / 2, 0);
    b.rotateZ(-0.75 - rng() * 0.3);
    b.rotateY(a);
    b.translate(0, y, 0);
    branches.push(colorize(b, (c) => c.setRGB(0.35, 0.3, 0.27)));
    const tip = new THREE.Vector3(0, L, 0).applyAxisAngle(new THREE.Vector3(0, 0, 1), -0.75).applyAxisAngle(new THREE.Vector3(0, 1, 0), a);
    pivots.push([tip.x, y + tip.y, tip.z]);
  }
  pivots.push([0, 7.3, 0]);
  const blobs = pivots.map(([px, py, pz], i) => {
    const r = i === pivots.length - 1 ? 1.2 : 1.0 + rng() * 0.35;
    const g = jitter(new THREE.IcosahedronGeometry(r, 1), rng, 0.3).scale(1, 1.35, 1).translate(px * 0.9, py + 0.4, pz * 0.9);
    g.computeVertexNormals();
    return withPivot(colorize(g, (c, x, y) => { const s = 0.65 + (y - py) * 0.18 + rng() * 0.12; c.setRGB(0.36 * s, 0.58 * s, 0.2 * s); }), px, py, pz);
  });
  return { trunk: mergeGeometries([trunk, ...branches].map(clean)), crown: mergeGeometries(blobs.map(clean)) };
}

function oakGeos(rng) {
  const parts = [colorize(new THREE.CylinderGeometry(0.28, 0.48, 4.0, 8).translate(0, 2.0, 0), (c, x, y) => c.setRGB(0.27 - y * 0.01, 0.2, 0.14))];
  const pivots = [];
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + rng() * 0.5, L = 2.4 + rng() * 0.9, tilt = 0.6 + rng() * 0.35;
    const b = new THREE.CylinderGeometry(0.09, 0.2, L, 5).translate(0, L / 2, 0);
    b.rotateZ(-tilt);
    b.rotateY(a);
    b.translate(0, 3.4, 0);
    parts.push(colorize(b, (c) => c.setRGB(0.26, 0.2, 0.14)));
    const tip = new THREE.Vector3(0, L, 0).applyAxisAngle(new THREE.Vector3(0, 0, 1), -tilt).applyAxisAngle(new THREE.Vector3(0, 1, 0), a);
    pivots.push([tip.x, 3.4 + tip.y, tip.z]);
  }
  pivots.push([0, 6.2, 0], [0.6, 5.2, -0.4]);
  const blobs = pivots.map(([px, py, pz], i) => {
    const r = 1.55 + rng() * 0.6 + (i === 5 ? 0.4 : 0);
    const g = jitter(new THREE.IcosahedronGeometry(r, 1), rng, 0.45).scale(1.1, 0.85, 1.1).translate(px, py + 0.5, pz);
    g.computeVertexNormals();
    return withPivot(colorize(g, (c, x, y) => { const s = 0.6 + (y - py) * 0.16 + rng() * 0.1; c.setRGB(0.2 * s, 0.38 * s, 0.12 * s); }), px, py, pz);
  });
  return { trunk: mergeGeometries(parts.map(clean)), crown: mergeGeometries(blobs.map(clean)) };
}

// Low-poly stand-ins past NEAR_IN (12-24 triangles): the same outline and colours. Crowns pivot on their centre so
// leaves fall in winter; birch and oak keep a bare trunk with three branches (one two-sided triangle each, inside the
// crown while it is in leaf), a pine's trunk is hidden under its crown.
function lowGeos() {
  const green = (r, g, b, y0, h) => (c, x, y) => { const s = 0.6 + ((y - y0) / h) * 0.5; c.setRGB(r * s, g * s, b * s); };
  const pine = mergeGeometries([[1.5, 2.25, 3.8], [4.2, 1.5, 4.2]].map(([y, r, h]) => clean(colorize(new THREE.ConeGeometry(r, h, 6, 1, true).translate(0, y + h / 2, 0), green(0.10, 0.26, 0.13, 1.5, 7)))));
  const blob = (sx, sy, y, col) => withPivot(clean(colorize(new THREE.SphereGeometry(1, 6, 2).scale(sx, sy, sx).translate(0, y, 0), col)), 0, y, 0);
  const trunk = (r0, r1, h, col, y, L, w, tilt, bcol) => {
    const parts = [colorize(new THREE.CylinderGeometry(r0, r1, h, 3, 1, true).translate(0, h / 2, 0), col)];
    for (let i = 0; i < 3; i++) {
      // a 2-segment open cone is one flat triangle with both faces, turned to face across the branch
      const b = colorize(new THREE.ConeGeometry(w, L, 2, 1, true).rotateY(Math.PI / 2).translate(0, L / 2, 0).rotateZ(-tilt).rotateY((i / 3) * Math.PI * 2 + 0.4).translate(0, y + i * 0.5, 0), bcol);
      b.computeVertexNormals();
      parts.push(b);
    }
    return mergeGeometries(parts.map(clean));
  };
  return [
    { crown: pine },
    { crown: blob(1.9, 2.9, 6.4, green(0.36, 0.58, 0.2, 3.5, 5.8)), trunk: trunk(0.1, 0.17, 7.5, (c, x, y) => (y < 0.4 ? c.setRGB(0.12, 0.11, 0.1) : c.setRGB(0.86, 0.85, 0.8)), 3.8, 2.4, 0.16, 0.6, (c) => c.setRGB(0.35, 0.3, 0.27)) },
    { crown: blob(4.0, 2.8, 6.0, green(0.2, 0.38, 0.12, 3.2, 5.6)), trunk: trunk(0.28, 0.48, 4.0, (c) => c.setRGB(0.26, 0.2, 0.14), 3.3, 3.2, 0.3, 0.85, (c) => c.setRGB(0.26, 0.2, 0.14)) },
  ];
}

const TYPES = [TREE_PINE, TREE_BIRCH, TREE_OAK];

export class VegetationView {
  constructor(scene, sim) {
    this.scene = scene;
    this.sim = sim;
    const rng = mulberry32(sim.seed ^ 0x5eed);
    this.geos = [pineGeos(rng), birchGeos(rng), oakGeos(rng)];
    const bark = patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 }), { snow: true, snowMin: '0.6' });
    const pineMat = patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }), { snow: true, snowMin: '0.25', wind: 0.012 });
    const leafOpts = (aut) => ({ leaf: true, wind: 0.02, autumn: aut, spring: true });
    const birchO = leafOpts(['#e8b830', '#d99a22']), oakO = leafOpts(['#c8561c', '#9c3a16']);
    this.crownMats = [pineMat, patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }), birchO), patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }), oakO)];
    this.crownDepth = [depthFor({ wind: 0.012 }), depthFor(birchO), depthFor(oakO)];
    this.barkMat = bark;

    // per type: full-detail trunk + crown for the trees near the camera or target (packed from slot 0 on each re-sort,
    // shadow casters first) and a low-poly copy of the far ones (f.far: the tree in each slot; a tree going near hands
    // its slot to the last one, so no hidden slot is drawn); trunk and crown share one matrix buffer
    const counts = [0, 0, 0];
    for (const tr of sim.trees) { tr.farSlot = counts[tr.type]++; tr.near = false; }
    const lows = lowGeos();
    this.forest = TYPES.map((type) => {
      const n = counts[type], mats = [bark, this.crownMats[type]];
      const pair = (trunkGeo, crownGeo) => {
        const crown = new THREE.InstancedMesh(crownGeo, mats[1], n), trunk = trunkGeo && new THREE.InstancedMesh(trunkGeo, mats[0], n);
        if (trunk) trunk.instanceMatrix = crown.instanceMatrix;
        for (const m of [trunk, crown]) if (m) { m.frustumCulled = false; m.receiveShadow = true; scene.add(m); }
        return [trunk, crown];
      };
      const [trunk, crown] = pair(this.geos[type].trunk, this.geos[type].crown), [farTrunk, farCrown] = pair(lows[type].trunk, lows[type].crown);
      trunk.count = crown.count = 0;
      trunk.castShadow = crown.castShadow = true;
      crown.customDepthMaterial = this.crownDepth[type];
      const f = { trunk, crown, farTrunk, farCrown, far: [], near: 0, casters: 0 };
      for (const m of [trunk, crown]) { m.onBeforeShadow = () => { m.count = f.casters; }; m.onAfterShadow = () => { m.count = f.near; }; }
      return f;
    });
    this.mat = new Float32Array(sim.trees.length * 16); // every tree's matrix, copied into whichever mesh draws it
    this.treeCells = bucket(sim.trees, (tr) => [tr.x, tr.z]);
    this.nearList = [];
    this.lodStamp = 0;
    this.lodAt = null; // camera position at the last re-sort
    this.lodTarget = new THREE.Vector3(); // view target at the last re-sort
    this.pack = { lit: false, at: new THREE.Vector3(), dir: new THREE.Vector3() }; // the light at the last pack
    this.dirtyBufs = new Set();
    this.falling = new Set();
    for (const tr of sim.trees) this.forest[tr.type].far[tr.farSlot] = tr;
    for (const tr of sim.trees) this.setTree(tr);

    // stumps & felled logs (pooled)
    const stumpGeo = colorize(new THREE.CylinderGeometry(0.24, 0.3, 0.45, 8).translate(0, 0.2, 0), (c, x, y) => (y > 0.4 ? c.setRGB(0.78, 0.62, 0.42) : c.setRGB(0.3, 0.22, 0.15)));
    this.stumps = new THREE.InstancedMesh(stumpGeo, bark, 4000);
    this.stumps.count = 0;
    this.stumps.castShadow = this.stumps.receiveShadow = true;
    this.stumps.frustumCulled = false;
    scene.add(this.stumps);
    const logGeo = colorize(new THREE.CylinderGeometry(0.2, 0.26, 1, 8).rotateZ(Math.PI / 2), (c, x) => (Math.abs(x) > 0.49 ? c.setRGB(0.8, 0.64, 0.42) : c.setRGB(0.35, 0.26, 0.18)));
    this.logs = new THREE.InstancedMesh(logGeo, bark, 400);
    this.logs.count = 0;
    this.logs.castShadow = true;
    this.logs.frustumCulled = false;
    scene.add(this.logs);
    this.rebuildPools();

    this.makeRocks(scene, rng);
    this.makeBushes(scene, rng);
    this.makeFlowers(scene, rng);
    this.makeGrass(scene);
    this.makeFarForest(scene, rng);
  }

  setTree(tr, now = 0) {
    const M = new THREE.Matrix4();
    const y = this.sim.terrain.heightAt(tr.x, tr.z) - 0.15;
    if (tr.state === 'standing' || tr.state === 'sapling') {
      const s = tr.scale * (tr.state === 'sapling' ? 0.12 + 0.88 * tr.growth : 1);
      M.compose(new THREE.Vector3(tr.x, y, tr.z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), tr.rot), new THREE.Vector3(s, s, s));
      this.falling.delete(tr);
    } else if (tr.state === 'falling') {
      const t = Math.min(1, Math.max(0, (now - tr.stateT) / 1.6));
      const ang = Math.min(Math.PI / 2 - 0.08, t * t * (Math.PI / 2)) + (t >= 1 ? Math.sin(now * 20) * 0 : 0);
      const axis = new THREE.Vector3(Math.cos(tr.fallDir), 0, -Math.sin(tr.fallDir));
      const q = new THREE.Quaternion().setFromAxisAngle(axis, ang).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), tr.rot));
      M.compose(new THREE.Vector3(tr.x, y, tr.z), q, new THREE.Vector3(tr.scale, tr.scale, tr.scale));
      this.falling.add(tr);
    } else {
      M.makeScale(0, 0, 0);
      this.falling.delete(tr);
    }
    M.toArray(this.mat, tr.id * 16);
    const f = this.forest[tr.type], buf = (tr.near ? f.crown : f.farCrown).instanceMatrix, slot = tr.near ? tr.nearSlot : tr.farSlot;
    M.toArray(buf.array, slot * 16);
    buf.addUpdateRange(slot * 16, 16);
    this.dirtyBufs.add(buf);
  }

  // Re-sort trees into full detail / low-poly round camera position p and view target t (only trees within NEAR_OUT
  // of p or FOCUS_OUT of t can be near), then pack the full-detail ones for light.
  sortTrees(p, t, light) {
    const T = this.sim.terrain, trees = this.sim.trees, stamp = ++this.lodStamp, next = [];
    const take = (i) => {
      const tr = trees[i];
      if (tr.lod === stamp) return; // inside both the camera's and the target's range
      if (Math.hypot(tr.x - p.x, T.heightAt(tr.x, tr.z) - p.y, tr.z - p.z) < (tr.near ? NEAR_OUT : NEAR_IN)
        || Math.max(Math.abs(tr.x - t.x), Math.abs(tr.z - t.z)) < (tr.near ? FOCUS_OUT : FOCUS_IN)) { tr.lod = stamp; next.push(tr); }
    };
    within(this.treeCells, p.x, p.z, NEAR_OUT, take);
    within(this.treeCells, t.x, t.z, FOCUS_OUT, take);
    const put = (tr, s) => { tr.farSlot = s; this.forest[tr.type].far[s] = tr; this.forest[tr.type].farCrown.instanceMatrix.array.set(this.mat.subarray(tr.id * 16, tr.id * 16 + 16), s * 16); };
    for (const tr of this.nearList) if (tr.lod !== stamp) { tr.near = false; put(tr, this.forest[tr.type].far.length); }
    for (const tr of next) {
      if (tr.near) continue;
      tr.near = true;
      const far = this.forest[tr.type].far, last = far.pop();
      if (last !== tr) put(last, tr.farSlot);
    }
    for (const f of this.forest) {
      f.farCrown.count = f.far.length;
      if (f.farTrunk) f.farTrunk.count = f.far.length;
      const b = f.farCrown.instanceMatrix;
      b.clearUpdateRanges(); b.needsUpdate = true; this.dirtyBufs.delete(b);
    }
    this.nearList = next;
    this.packNear(light);
  }

  // Copy the full-detail trees into their meshes, those that can cast a shadow for light first (all of them without
  // one): the shadow pass draws only the first f.casters instances, the main pass all f.near.
  packNear(light) {
    const cast = light ? shadowBox(light) : () => true, k = [0, 0, 0];
    for (const tr of this.nearList) if ((tr.cast = cast(tr.x, this.sim.terrain.heightAt(tr.x, tr.z), tr.z))) k[tr.type]++;
    const n = [0, 0, 0], m = [...k];
    for (const tr of this.nearList) {
      tr.nearSlot = tr.cast ? n[tr.type]++ : m[tr.type]++;
      this.forest[tr.type].crown.instanceMatrix.array.set(this.mat.subarray(tr.id * 16, tr.id * 16 + 16), tr.nearSlot * 16);
    }
    this.forest.forEach((f, type) => {
      f.trunk.count = f.crown.count = f.near = m[type];
      f.casters = k[type];
      const b = f.crown.instanceMatrix;
      b.clearUpdateRanges();
      if (f.near) { b.addUpdateRange(0, f.near * 16); b.needsUpdate = true; } // only the used slots
      this.dirtyBufs.delete(b);
    });
    this.pack.lit = !!light;
    if (light) { this.pack.at.copy(light.target.position); this.pack.dir.subVectors(light.position, light.target.position).normalize(); }
  }

  // Flowers, bushes and rocks keep every matrix (and colour) and copy into their mesh only those within SMALL_R of
  // p, plus the ones big enough to see from afar (always: entries drawn at any distance).
  ring(mesh, list, always = () => false) {
    mesh.frustumCulled = false;
    const all = list.map((e, i) => i), big = all.filter((i) => always(list[i])), small = all.filter((i) => !always(list[i]));
    return { mesh, list, big, small, all: mesh.instanceMatrix.array.slice(), col: mesh.instanceColor?.array.slice(), cells: bucket(small, (i) => list[i]) };
  }

  placeRing(r, p) {
    const a = r.mesh.instanceMatrix.array, c = r.mesh.instanceColor?.array;
    let n = 0;
    const put = (i, near) => {
      const k = i * 16;
      if (r.all[k + 5] === 0 || (near && Math.hypot(r.all[k + 12] - p.x, r.all[k + 13] - p.y, r.all[k + 14] - p.z) > SMALL_R)) return; // cleared or out of reach
      a.set(r.all.subarray(k, k + 16), n * 16);
      if (c) c.set(r.col.subarray(i * 3, i * 3 + 3), n * 3);
      n++;
    };
    for (const i of r.big) put(i, false);
    within(r.cells, p.x, p.z, SMALL_R, (j) => put(r.small[j], true));
    r.mesh.count = n;
    r.mesh.instanceMatrix.needsUpdate = true;
    if (c) r.mesh.instanceColor.needsUpdate = true;
  }

  rebuildPools() {
    const M = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
    let s = 0, l = 0;
    const T = this.sim.terrain;
    for (const tr of this.sim.trees) {
      if (tr.stump && s < this.stumps.instanceMatrix.count) {
        const x = tr.stumpX ?? tr.x, z = tr.stumpZ ?? tr.z;
        const sc = tr.scale * 0.9;
        M.compose(new THREE.Vector3(x, T.heightAt(x, z) - 0.05, z), q.setFromAxisAngle(up, tr.rot), new THREE.Vector3(sc, 1, sc));
        this.stumps.setMatrixAt(s++, M);
      }
      if (tr.state === 'log' && l < 400) {
        const len = 6.4 * tr.scale;
        const dx = Math.sin(tr.fallDir), dz = Math.cos(tr.fallDir);
        const x = tr.x + dx * len * 0.5, z = tr.z + dz * len * 0.5;
        const y = (T.heightAt(tr.x, tr.z) + T.heightAt(tr.x + dx * len, tr.z + dz * len)) / 2 + 0.22;
        M.compose(new THREE.Vector3(x, y, z), q.setFromAxisAngle(up, tr.fallDir - Math.PI / 2), new THREE.Vector3(len, tr.scale, tr.scale));
        this.logs.setMatrixAt(l++, M);
      }
    }
    this.stumps.count = s;
    this.logs.count = l;
    this.stumps.instanceMatrix.needsUpdate = true;
    this.logs.instanceMatrix.needsUpdate = true;
  }

  makeRocks(scene, rng) {
    const geo = jitter(new THREE.IcosahedronGeometry(1, 1), rng, 0.45);
    geo.scale(1, 0.62, 1);
    geo.computeVertexNormals();
    const g = colorize(geo, (c, x, y) => {
      const t = 0.5 + rng() * 0.12;
      if (y > 0.35) c.setRGB(0.32, 0.38, 0.22); else c.setRGB(t, t * 0.97, t * 0.92);
    });
    const mat = patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, flatShading: true }), { snow: true, snowMin: '0.4' });
    const list = [];
    const T = this.sim.terrain;
    for (const q of this.sim.quarries) for (const r of q.rocks) list.push([r.x, r.z, r.s, r.rot, r.tilt]);
    for (let i = 0; i < 900 * AREA; i++) {
      const x = (rng() - 0.5) * (SIZE - 12), z = (rng() - 0.5) * (SIZE - 12);
      const k = T.cellOf(x, z);
      if (k < 0 || T.water[k] || T.cellH[k] < 0.4) continue;
      if (rng() > 0.25 + T.slope[k] * 0.5) continue;
      if (Math.hypot(x - this.sim.site.x, z - this.sim.site.z) < 30) continue;
      list.push([x, z, 0.25 + rng() * rng() * 1.4, rng() * 6.28, rng()]);
    }
    const mesh = new THREE.InstancedMesh(g, mat, list.length);
    const M = new THREE.Matrix4();
    list.forEach(([x, z, s, r, t], i) => {
      M.compose(new THREE.Vector3(x, T.heightAt(x, z) - s * 0.2, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(t * 0.3, r, t * 0.2)), new THREE.Vector3(s, s * (0.8 + t * 0.4), s * 1.1));
      mesh.setMatrixAt(i, M);
    });
    mesh.castShadow = mesh.receiveShadow = true;
    this.rockList = list;
    this.rocks = mesh;
    this.rockRing = this.ring(mesh, list, (e) => e[2] > 1);
    scene.add(mesh);
  }

  makeBushes(scene, rng) {
    const blobs = [];
    for (let i = 0; i < 4; i++) {
      const r = 0.5 + rng() * 0.35, px = (rng() - 0.5) * 1.1, pz = (rng() - 0.5) * 1.1;
      const g = jitter(new THREE.IcosahedronGeometry(r, 0), rng, 0.25).translate(px, r * 0.75, pz);
      g.computeVertexNormals();
      blobs.push(clean(colorize(g, (c, x, y) => { const s = 0.55 + y * 0.35; c.setRGB(0.2 * s, 0.4 * s, 0.13 * s); })));
    }
    const geo = mergeGeometries(blobs);
    const mat = patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }), { wind: 0.04, autumn: ['#b04a1a', '#c89028'], spring: true, snow: true, snowMin: '0.3' });
    const T = this.sim.terrain, list = [];
    for (let i = 0; i < 9000 * AREA && list.length < 2600 * AREA; i++) {
      const x = (rng() - 0.5) * (SIZE - 6), z = (rng() - 0.5) * (SIZE - 6);
      const k = T.cellOf(x, z);
      if (k < 0 || T.water[k] || T.cellH[k] < 0.8 || T.slope[k] > 1.4) continue;
      const f = T.forest[k];
      if (f < -0.12 || (f > 0.2 && rng() < 0.7)) continue;
      if (Math.hypot(x - this.sim.site.x, z - this.sim.site.z) < 26) continue;
      list.push([x, z, 0.6 + rng() * 0.8, rng() * 6.28]);
    }
    this.bushList = list;
    this.bushes = this.placeList(geo, mat, list, true, scene);
    this.bushRing = this.ring(this.bushes, list);
  }

  makeFlowers(scene, rng) {
    const stem = new THREE.CylinderGeometry(0.012, 0.012, 0.32, 3).translate(0, 0.16, 0);
    const head = new THREE.IcosahedronGeometry(0.07, 0).translate(0, 0.34, 0);
    const geo = mergeGeometries([clean(colorize(stem, (c) => c.setRGB(0.25, 0.45, 0.15))), clean(colorize(head, (c) => c.setRGB(1, 1, 1)))]);
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 });
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uBloom = G.uSpring;
      sh.uniforms.uSnow = G.uSnow;
      sh.vertexShader = 'uniform float uBloom; uniform float uSnow;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n transformed *= clamp(uBloom * 1.4 - uSnow, 0.0, 1.0);');
    };
    const T = this.sim.terrain, list = [];
    const palette = [[1, 0.85, 0.2], [1, 1, 0.95], [0.75, 0.4, 0.9], [0.95, 0.25, 0.2], [0.35, 0.5, 1]];
    for (let i = 0; i < 40000 * AREA && list.length < 9000 * AREA; i++) {
      const cx = (rng() - 0.5) * (SIZE - 12), cz = (rng() - 0.5) * (SIZE - 12);
      const k = T.cellOf(cx, cz);
      if (k < 0 || T.water[k] || T.cellH[k] < 1 || T.forest[k] > -0.03 || T.slope[k] > 1) continue;
      const col = palette[Math.floor(rng() * palette.length)];
      for (let j = 0; j < 6; j++) list.push([cx + (rng() - 0.5) * 3, cz + (rng() - 0.5) * 3, 0.8 + rng() * 0.6, rng() * 6, col]);
    }
    this.flowerList = list;
    this.flowers = this.placeList(geo, mat, list, false, scene);
    this.flowerRing = this.ring(this.flowers, list);
  }

  placeList(geo, mat, list, shadow, scene) {
    const mesh = new THREE.InstancedMesh(geo, mat, list.length);
    const M = new THREE.Matrix4(), T = this.sim.terrain, col = new THREE.Color();
    list.forEach(([x, z, s, r, c], i) => {
      M.compose(new THREE.Vector3(x, T.heightAt(x, z) - 0.05, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), r), new THREE.Vector3(s, s, s));
      mesh.setMatrixAt(i, M);
      if (c) mesh.setColorAt(i, col.setRGB(...c));
    });
    mesh.castShadow = shadow;
    mesh.receiveShadow = true;
    scene.add(mesh);
    return mesh;
  }

  // hide small vegetation under a new building / field
  clearArea(x0, z0, x1, z1) {
    for (const r of [this.bushRing, this.flowerRing, this.rockRing]) {
      r.list.forEach((e, i) => {
        if (r === this.rockRing && e[2] > 1) return;
        if (e[0] > x0 && e[0] < x1 && e[1] > z0 && e[1] < z1) { r.all.set(HIDE, i * 16); this.lodAt = null; } // re-placed next update
      });
    }
  }

  makeGrass(scene) {
    const blades = [];
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2, h = 0.32 + (i % 3) * 0.1;
      const g = new THREE.BufferGeometry();
      const lean = 0.12;
      g.setAttribute('position', new THREE.Float32BufferAttribute([
        -0.035, 0, 0, 0.035, 0, 0, Math.cos(a) * lean, h, Math.sin(a) * lean,
      ], 3));
      g.rotateY(a);
      g.translate(Math.cos(a) * 0.07, 0, Math.sin(a) * 0.07);
      g.computeVertexNormals();
      const nrm = g.attributes.normal;
      for (let k = 0; k < 3; k++) nrm.setXYZ(k, 0, 1, 0);
      blades.push(colorize(g, (c, x, y) => c.setRGB(y / 0.6, 0, 0)));
    }
    const geo = mergeGeometries(blades.map(clean));
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.9 });
    this.grassUniforms = { uGrassA: { value: new THREE.Vector3() }, uGrassB: { value: new THREE.Vector3() } };
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, this.grassUniforms, { uTime: G.uTime, uWind: G.uWind, uSnow: G.uSnow });
      sh.vertexShader = 'uniform float uTime; uniform float uWind; uniform float uSnow;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
        vec3 ip = instanceMatrix[3].xyz;
        float sw = sin(uTime * 2.2 + ip.x * 0.35 + ip.z * 0.27) * (0.3 + uWind) * 0.12 * position.y / 0.5;
        transformed.x += sw; transformed.z += sw * 0.5;
        transformed.y *= 1.0 - smoothstep(0.2, 0.7, uSnow);`);
      sh.fragmentShader = 'uniform vec3 uGrassA; uniform vec3 uGrassB;\n' + sh.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
        diffuseColor.rgb = mix((uGrassA + uGrassB) * 0.42, uGrassB * 1.2, vColor.r);`);
    };
    this.grass = new THREE.InstancedMesh(geo, mat, 22000);
    this.grass.count = 0;
    this.grass.frustumCulled = false;
    this.grass.receiveShadow = true;
    scene.add(this.grass);
    this.grassCenter = null;
  }

  placeGrass(cx, cz) {
    const sim = this.sim, T = sim.terrain, M = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), s = new THREE.Vector3();
    const R = 58, step = 0.8;
    let n = 0;
    const gx0 = Math.floor((cx - R) / step), gx1 = Math.floor((cx + R) / step), gz0 = Math.floor((cz - R) / step), gz1 = Math.floor((cz + R) / step);
    for (let gz = gz0; gz <= gz1 && n < 22000; gz++)
      for (let gx = gx0; gx <= gx1 && n < 22000; gx++) {
        const h0 = hash2(gx, gz, 11);
        const x = (gx + hash2(gx, gz, 3)) * step, z = (gz + hash2(gx, gz, 5)) * step;
        const d = Math.hypot(x - cx, z - cz);
        if (d > R) continue;
        const k = T.cellOf(x, z);
        if (k < 0 || T.water[k] || sim.occ[k] || sim.reserved[k] === 1 || T.slope[k] > 1.3) continue;
        const h = T.heightAt(x, z);
        if (h < 0.9) continue;
        if (sim.roads.wear[k] > 5 || sim.roads.cobble[k]) continue;
        const dens = (T.forest[k] > 0.1 ? 0.25 : 0.62) * (1 - Math.max(0, d - R * 0.7) / (R * 0.3));
        if (h0 > dens) continue;
        const sc = 0.7 + hash2(gx, gz, 7) * 0.8;
        M.compose(s.set(x, h - 0.03, z), q.setFromAxisAngle(up, hash2(gx, gz, 9) * 6.28), new THREE.Vector3(sc, sc, sc));
        this.grass.setMatrixAt(n++, M);
      }
    this.grass.count = n;
    this.grass.instanceMatrix.needsUpdate = true;
  }

  makeFarForest(scene, rng) {
    const g = colorize(new THREE.ConeGeometry(2.6, 9, 6, 1, true).translate(0, 4.5, 0), (c, x, y) => c.setRGB(0.07 + y * 0.006, 0.17 + y * 0.012, 0.09));
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
    const T = this.sim.terrain, list = [];
    for (let i = 0; i < 60000 && list.length < 16000; i++) {
      const x = (rng() - 0.5) * (SIZE + 1200), z = (rng() - 0.5) * (SIZE + 1200); // a 600 m band round the map
      if (Math.abs(x) < HALF && Math.abs(z) < HALF) continue;
      const f = T.forestAt(x, z) + 0.1;
      if (f < 0.08) continue;
      const far = Math.max(Math.abs(x), Math.abs(z));
      const h = T.baseHeight(x, z) * (1 + Math.max(0, far - HALF - 144) / 600);
      if (h < 1.2) continue;
      list.push([x, z, h, 0.8 + rng() * 0.6]);
    }
    const mesh = new THREE.InstancedMesh(g, mat, list.length);
    const M = new THREE.Matrix4();
    list.forEach(([x, z, h, s], i) => { M.compose(new THREE.Vector3(x, h - 0.3, z), new THREE.Quaternion(), new THREE.Vector3(s, s * (0.9 + (i % 5) * 0.08), s)); mesh.setMatrixAt(i, M); });
    scene.add(mesh);
  }

  // light: the shadow-casting DirectionalLight (sky.light); without one every full-detail tree casts a shadow
  update(dt, camTarget, camPos, light) {
    const sim = this.sim;
    let pools = false;
    if (sim.dirtyTrees.size) {
      for (const id of sim.dirtyTrees) this.setTree(sim.trees[id], sim.t);
      sim.dirtyTrees.clear();
      pools = true;
    }
    for (const tr of this.falling) this.setTree(tr, sim.t);
    const pk = this.pack, dir = light && new THREE.Vector3().subVectors(light.position, light.target.position).normalize();
    if (!this.lodAt || this.lodAt.distanceTo(camPos) > STEP || this.lodTarget.distanceTo(camTarget) > STEP) {
      (this.lodAt ??= new THREE.Vector3()).copy(camPos);
      this.lodTarget.copy(camTarget);
      this.sortTrees(camPos, camTarget, light);
      this.placeRing(this.bushRing, camPos);
      this.placeRing(this.flowerRing, camPos);
      this.placeRing(this.rockRing, camPos);
    } else if (pk.lit !== !!light || (light && (pk.at.distanceTo(light.target.position) > PACK_STEP || pk.dir.dot(dir) < Math.cos(PACK_TURN)))) this.packNear(light);
    for (const b of this.dirtyBufs) {
      if (b.updateRanges.length > 32) b.clearUpdateRanges(); // many trees at once: one whole upload
      b.needsUpdate = true;
    }
    this.dirtyBufs.clear();
    if (pools) this.rebuildPools();
    if (!this.grassCenter || Math.hypot(camTarget.x - this.grassCenter.x, camTarget.z - this.grassCenter.z) > 10 || this.grassDirty) {
      this.grassCenter = { x: camTarget.x, z: camTarget.z };
      this.grassDirty = false;
      this.placeGrass(camTarget.x, camTarget.z);
    }
    void N;
  }
}
