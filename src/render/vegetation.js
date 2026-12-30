// Instanced forests (pine/birch/oak: full detail near the camera and round the view target, low-poly beyond), stumps,
// felled logs, bushes, ferns, reeds, rocks, flowers, grass (grass.js) and a far-forest band to the horizon.
import * as THREE from 'three';
import { TREE_PINE, TREE_BIRCH, TREE_OAK } from '../world/worldgen.js';
import { HALF, SIZE } from '../world/terrain.js';
import { mulberry32 } from '../core/rng.js';
import { patch, depthFor, G } from './env.js';
import { Grass } from './grass.js';
import { scan } from './scans.js';
import { makeTrees } from './trees.js';
import { bushMaterials, bushShapes, fernMaterial, fernShape, flowerMaterial, flowerShape, reedMaterial, reedShape, rockMaterial, rockShape } from './undergrowth.js';

const AREA = (SIZE / 512) ** 2; // rocks and undergrowth keep their density per m² from the 512 m map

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

const TYPES = [TREE_PINE, TREE_BIRCH, TREE_OAK];

export class VegetationView {
  constructor(scene, sim) {
    this.scene = scene;
    this.sim = sim;
    const rng = mulberry32(sim.seed ^ 0x5eed);
    const trees = makeTrees(mulberry32(sim.seed ^ 0x7ee5));
    const scanned = { vertexColors: true, roughness: 0.95, map: scan('bark_brown_02', 'diff'), normalMap: scan('bark_brown_02', 'nor') };
    const bark = patch(new THREE.MeshStandardMaterial(scanned), { snow: true, snowMin: '0.6', bark: true }); // stumps and logs
    const wind = [0.012, 0.02, 0.02], foliage = [
      { snow: true, snowMin: '0.25' }, { leaf: true, autumn: ['#b89a5c', '#a5834c'], spring: true }, { leaf: true, autumn: ['#8f6347', '#75503b'], spring: true },
    ];
    const cut = { alphaTest: 0.5, alphaToCoverage: true, side: THREE.DoubleSide }; // edges are smoothed by the 4x MSAA target
    const leafMat = (type, far, puff = far && type !== 0) => patch(new THREE.MeshLambertMaterial({ vertexColors: true, map: trees[type].leaves, ...cut }), { ...foliage[type], crown: type === 0 && far ? '0.98' : '0.75', vary: true, wind: wind[type], puff });
    // the wood and leaf material of a type's near or far trees
    const mats = (type, far) => {
      const { bare, bark: own } = trees[type];
      const wood = { snow: true, snowMin: '0.6', vary: true, wind: wind[type] };
      return [
        far ? patch(new THREE.MeshStandardMaterial({ map: bare, roughness: 0.95, ...cut }), { ...wood, twigs: true })
          : own ? patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, map: own }), wood)
            : patch(new THREE.MeshStandardMaterial(scanned), { ...wood, bark: true }),
        leafMat(type, far),
      ];
    };

    // per type: full-detail trunk + crown for the trees near the camera or target (packed from slot 0 on each re-sort,
    // shadow casters first) and a low-poly copy of the far ones (f.far: the tree in each slot; a tree going near hands
    // its slot to the last one, so no hidden slot is drawn); trunk and crown share one matrix buffer
    const counts = [0, 0, 0];
    for (const tr of sim.trees) { tr.farSlot = counts[tr.type]++; tr.near = false; }
    this.forest = TYPES.map((type) => {
      const n = counts[type], tree = trees[type];
      const pair = (trunkGeo, crownGeo, [woodMat, crownMat]) => {
        const crown = new THREE.InstancedMesh(crownGeo, crownMat, n), trunk = new THREE.InstancedMesh(trunkGeo, woodMat, n);
        trunk.instanceMatrix = crown.instanceMatrix;
        for (const m of [trunk, crown]) { m.frustumCulled = false; m.receiveShadow = true; scene.add(m); }
        return [trunk, crown];
      };
      const [trunk, crown] = pair(tree.trunk, tree.crown, mats(type, false)), [farTrunk, farCrown] = pair(tree.farTrunk, tree.farCrown, mats(type, true));
      trunk.count = crown.count = 0;
      trunk.castShadow = crown.castShadow = true;
      // the shadow pass takes picture and alpha test from each mesh's own material
      crown.customDepthMaterial = depthFor({ leaf: type !== 0, vary: true, wind: wind[type] });
      trunk.customDepthMaterial = depthFor({ vary: true, wind: wind[type] });
      const f = { trunk, crown, farTrunk, farCrown, far: [], near: 0, casters: 0 };
      for (const m of [trunk, crown]) { m.onBeforeShadow = () => { m.count = f.casters; }; m.onAfterShadow = () => { m.count = f.near; }; }
      return f;
    });
    this.horizon = [trees[TREE_PINE].card, leafMat(TREE_PINE, false, true)]; // for makeFarForest; made last, so three draws it last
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

    // stumps & felled logs (pooled): bark round the side (a cylinder's first 48 vertices), pale cut ends
    const stumpGeo = colorize(new THREE.CylinderGeometry(0.24, 0.3, 0.45, 8).translate(0, 0.2, 0), (c, x, y, z, i) => (i < 48 ? c.setRGB(0.24, 0.19, 0.145) : c.setRGB(0.62, 0.5, 0.35)));
    this.stumps = new THREE.InstancedMesh(stumpGeo, bark, 4000);
    this.stumps.count = 0;
    this.stumps.castShadow = this.stumps.receiveShadow = true;
    this.stumps.frustumCulled = false;
    scene.add(this.stumps);
    const logGeo = colorize(new THREE.CylinderGeometry(0.2, 0.26, 1, 8).rotateZ(Math.PI / 2), (c, x, y, z, i) => (i < 48 ? c.setRGB(0.24, 0.19, 0.145) : c.setRGB(0.62, 0.5, 0.35)));
    this.logs = new THREE.InstancedMesh(logGeo, bark, 400);
    this.logs.count = 0;
    this.logs.castShadow = true;
    this.logs.frustumCulled = false;
    scene.add(this.logs);
    this.rebuildPools();

    this.makeRocks(scene, rng);
    this.makeBushes(scene, rng, trees[TREE_BIRCH].leaves);
    this.makeFerns(scene, rng);
    this.makeReeds(scene, rng);
    this.makeFlowers(scene, rng);
    this.grass = new Grass(scene, sim, rng);
    this.grassUniforms = this.grass.uniforms; // main.js sets the season's colours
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
      f.farTrunk.count = f.far.length;
      const b = f.farCrown.instanceMatrix;
      b.clearUpdateRanges(); b.needsUpdate = true; this.dirtyBufs.delete(b);
    }
    // nearest first: leaves hide the many layers behind them before those are shaded
    this.nearList = next.sort((a, b) => (a.x - p.x) ** 2 + (a.z - p.z) ** 2 - (b.x - p.x) ** 2 - (b.z - p.z) ** 2);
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

  rings() { return [this.bushRing, this.fernRing, this.reedRing, this.flowerRing, this.rockRing]; }

  // Undergrowth and rocks keep every matrix (and colour) and copy into their mesh only those within SMALL_R of
  // p, plus the ones big enough to see from afar (always: entries drawn at any distance).
  ring(mesh, list, always = () => false) {
    mesh.frustumCulled = false;
    const all = list.map((e, i) => i), big = all.filter((i) => always(list[i])), small = all.filter((i) => !always(list[i]));
    return { mesh, list, big, small, all: mesh.instanceMatrix.array.slice(), col: mesh.instanceColor?.array.slice(), cells: bucket(small, (i) => list[i]) };
  }

  placeRing(r, p) {
    const a = r.mesh.instanceMatrix.array, c = r.mesh.instanceColor?.array, { terrain: T, reserved } = this.sim;
    let n = 0;
    const put = (i, near) => {
      const k = i * 16;
      if (r.all[k + 5] === 0 || (near && Math.hypot(r.all[k + 12] - p.x, r.all[k + 13] - p.y, r.all[k + 14] - p.z) > SMALL_R)) return; // cleared or out of reach
      if (near && reserved[T.cellOf(r.all[k + 12], r.all[k + 14])] === 1) return; // on a field
      a.set(r.all.subarray(k, k + 16), n * 16);
      if (c) c.set(r.col.subarray(i * 3, i * 3 + 3), n * 3);
      n++;
    };
    for (const i of r.big) put(i, false);
    within(r.cells, p.x, p.z, SMALL_R, (j) => put(r.small[j], true));
    r.mesh.count = n;
    if (r.twin) r.twin.count = n;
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
    const list = [];
    const T = this.sim.terrain;
    for (const q of this.sim.quarries) for (const r of q.rocks) list.push([r.x, r.z, r.s, r.rot, r.tilt]);
    for (let i = 0; i < 900 * AREA; i++) {
      const x = (rng() - 0.5) * (SIZE - 12), z = (rng() - 0.5) * (SIZE - 12);
      const k = T.cellOf(x, z);
      if (k < 0 || T.water[k] || T.cellH[k] < 0.4) continue;
      if (rng() > 0.25 + T.slope[k] * 0.5) continue;
      if (Math.hypot(x - this.sim.site.x, z - this.sim.site.z) < 30) continue;
      const s = 0.25 + rng() * rng() * 1.4;
      list.push([x, z, s, rng() * 6.28, rng()]);
      for (let j = rng() * 4; j > 1; j--) { // rubble round it
        const a = rng() * 6.28, d = s * (1 + rng() * 1.6);
        list.push([x + Math.cos(a) * d, z + Math.sin(a) * d, s * (0.12 + rng() * 0.25), rng() * 6.28, rng()]);
      }
    }
    const mesh = new THREE.InstancedMesh(rockShape(rng), rockMaterial(), list.length);
    const M = new THREE.Matrix4();
    list.forEach(([x, z, s, r, t], i) => {
      // any side up, so one shape gives many stones; sunk by a third to a half
      M.compose(new THREE.Vector3(x, T.heightAt(x, z) - s * (s > 1 ? 0.12 : 0.1 + t * 0.35), z), new THREE.Quaternion().setFromEuler(new THREE.Euler(t * 40, r, r * 3)), new THREE.Vector3(s, s * (0.85 + t * 0.3), s * 1.05));
      mesh.setMatrixAt(i, M);
    });
    mesh.castShadow = mesh.receiveShadow = true;
    this.rockList = list;
    this.rocks = mesh;
    this.rockRing = this.ring(mesh, list, (e) => e[2] > 1);
    scene.add(mesh);
  }

  makeBushes(scene, rng, picture) {
    const T = this.sim.terrain, list = [], shape = bushShapes(rng), mats = bushMaterials(picture);
    for (let i = 0; i < 9000 * AREA && list.length < 2600 * AREA; i++) {
      const x = (rng() - 0.5) * (SIZE - 6), z = (rng() - 0.5) * (SIZE - 6);
      const k = T.cellOf(x, z);
      if (k < 0 || T.water[k] || T.cellH[k] < 0.8 || T.slope[k] > 1.4) continue;
      const f = T.forest[k];
      if (f < -0.12 || (f > 0.2 && rng() < 0.7)) continue;
      if (Math.hypot(x - this.sim.site.x, z - this.sim.site.z) < 26) continue;
      list.push([x, z, 0.7 + rng() * 0.9, rng() * 6.28]);
    }
    this.bushList = list;
    this.bushes = this.placeList(shape.leaves, mats.leaves, list, true, scene);
    this.bushes.customDepthMaterial = mats.depth;
    this.bushTwigs = new THREE.InstancedMesh(shape.twigs, mats.twigs, list.length);
    this.bushTwigs.instanceMatrix = this.bushes.instanceMatrix;
    this.bushTwigs.frustumCulled = false;
    this.bushTwigs.receiveShadow = true;
    scene.add(this.bushTwigs);
    this.bushRing = this.ring(this.bushes, list);
    this.bushRing.twin = this.bushTwigs; // drawn with the same matrices
    this.bushTwigs.count = this.bushes.count;
  }

  // in patches under the outer trees
  makeFerns(scene, rng) {
    const T = this.sim.terrain, list = [];
    for (let i = 0; i < 9000 * AREA; i++) {
      const x = (rng() - 0.5) * (SIZE - 12), z = (rng() - 0.5) * (SIZE - 12), k = T.cellOf(x, z), f = T.forest[k];
      if (k < 0 || T.water[k] || T.cellH[k] < 1.2 || T.slope[k] > 1.2 || f < -0.02 || f > 0.3 || T.nA(x / 14, z / 14) < 0.1) continue;
      if (Math.hypot(x - this.sim.site.x, z - this.sim.site.z) < 26) continue;
      list.push([x, z, 0.6 + rng() * 0.7, rng() * 6.28]);
    }
    this.fernRing = this.ring(this.placeList(fernShape(rng), fernMaterial(), list, false, scene), list);
  }

  // in beds at the edge of lakes and the river, not by the sea
  makeReeds(scene, rng) {
    const T = this.sim.terrain, list = [];
    for (let k = 0; k < T.water.length; k++) {
      if (T.waterDist[k] > 1 || Math.abs(T.cellH[k]) > 0.9) continue;
      const [cx, cz] = T.cellCenter(k);
      if (T.coastD(cx, cz) < 40 || T.nA(cx / 22, cz / 22) < 0.05 || Math.hypot(cx - this.sim.site.x, cz - this.sim.site.z) < 20) continue;
      for (let j = 0; j < 5; j++) {
        const x = cx + (rng() - 0.5) * 2.4, z = cz + (rng() - 0.5) * 2.4, h = T.heightAt(x, z);
        if (h > -0.5 && h < 0.22 && T.waterDist[T.cellOf(x, z)] <= 2) list.push([x, z, 0.65 + rng() * 0.4, rng() * 6.28]);
      }
    }
    this.reedDry = { value: 0 };
    this.reedList = list;
    this.reedRing = this.ring(this.placeList(reedShape(rng), reedMaterial(this.reedDry), list, true, scene), list);
  }

  // drifts of one kind each: ox-eye daisy, buttercup, knapweed, clover, cornflower
  makeFlowers(scene, rng) {
    const T = this.sim.terrain, list = [];
    const palette = [[0.62, 0.61, 0.55], [0.58, 0.43, 0.06], [0.27, 0.11, 0.25], [0.44, 0.24, 0.29], [0.14, 0.18, 0.42]];
    for (let i = 0; i < 40000 * AREA && list.length < 18000 * AREA; i++) {
      const cx = (rng() - 0.5) * (SIZE - 24), cz = (rng() - 0.5) * (SIZE - 24);
      const k = T.cellOf(cx, cz);
      if (k < 0 || T.water[k] || T.cellH[k] < 1.6 || T.forest[k] > -0.03 || T.slope[k] > 1) continue;
      const kind = palette[Math.floor(rng() ** 1.4 * palette.length)], wide = 1 + rng() * 2.5;
      for (let j = 6 + rng() * 20; j > 0; j--) {
        const a = rng() * 6.28, d = wide * rng(), x = cx + Math.cos(a) * d * 1.5, z = cz + Math.sin(a) * d, dim = 0.8 + rng() * 0.3;
        if (T.heightAt(x, z) > 1.4) list.push([x, z, 0.8 + rng() * 0.5, rng() * 6, kind.map((v) => v * dim)]);
      }
    }
    this.flowerList = list;
    this.flowers = this.placeList(flowerShape(rng), flowerMaterial(), list, false, scene);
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
    for (const r of this.rings()) {
      r.list.forEach((e, i) => {
        if (r === this.rockRing && e[2] > 1) return;
        if (e[0] > x0 && e[0] < x1 && e[1] > z0 && e[1] < z1) { r.all.set(HIDE, i * 16); this.lodAt = null; } // re-placed next update
      });
    }
  }

  makeFarForest(scene, rng) {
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
    const mesh = new THREE.InstancedMesh(...this.horizon, list.length);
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
      for (const r of this.rings()) this.placeRing(r, camPos);
    } else if (pk.lit !== !!light || (light && (pk.at.distanceTo(light.target.position) > PACK_STEP || pk.dir.dot(dir) < Math.cos(PACK_TURN)))) this.packNear(light);
    for (const b of this.dirtyBufs) {
      if (b.updateRanges.length > 32) b.clearUpdateRanges(); // many trees at once: one whole upload
      b.needsUpdate = true;
    }
    this.dirtyBufs.clear();
    if (pools) this.rebuildPools();
    this.reedDry.value = Math.max(G.uAutumn.value, 1 - G.uLeaf.value);
    this.grass.update(dt, camTarget, camPos, this.grassDirty);
    this.grassDirty = false;
  }
}
