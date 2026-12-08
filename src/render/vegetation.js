// Instanced forests (pine/birch/oak, chunked for culling), stumps, felled logs, bushes, rocks,
// flowers, grass tufts around the camera and a far-forest band to the horizon.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { TREE_PINE, TREE_BIRCH, TREE_OAK } from '../world/worldgen.js';
import { HALF, N, SIZE } from '../world/terrain.js';
import { mulberry32, hash2 } from '../core/rng.js';
import { patch, depthFor, G } from './env.js';

const CH = 128; // chunk size (m)
const CN = SIZE / CH;
const AREA = (SIZE / 512) ** 2; // rocks, bushes and flowers keep their density per m² from the 512 m map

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

    // chunked instancing
    this.chunks = [];
    const counts = new Map();
    for (const tr of sim.trees) {
      tr.chunk = this.chunkOf(tr.x, tr.z);
      const key = tr.chunk * 3 + tr.type;
      tr.slot = counts.get(key) || 0;
      counts.set(key, tr.slot + 1);
    }
    this.meshes = new Map();
    for (const [key, n] of counts) {
      const type = key % 3;
      const trunk = new THREE.InstancedMesh(this.geos[type].trunk, bark, n);
      const crown = new THREE.InstancedMesh(this.geos[type].crown, this.crownMats[type], n);
      crown.customDepthMaterial = this.crownDepth[type];
      for (const m of [trunk, crown]) { m.castShadow = true; m.receiveShadow = true; scene.add(m); }
      this.meshes.set(key, { trunk, crown });
    }
    this.dirtyMeshes = new Set();
    this.falling = new Set();
    for (const tr of sim.trees) this.setTree(tr);
    for (const { trunk, crown } of this.meshes.values()) {
      for (const m of [trunk, crown]) {
        m.computeBoundingSphere();
        m.boundingSphere.radius += 12;
        m.instanceMatrix.needsUpdate = true;
      }
    }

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

  chunkOf(x, z) {
    const i = Math.min(CN - 1, Math.max(0, Math.floor((x + HALF) / CH))), j = Math.min(CN - 1, Math.max(0, Math.floor((z + HALF) / CH)));
    return j * CN + i;
  }

  setTree(tr, now = 0) {
    const m = this.meshes.get(tr.chunk * 3 + tr.type);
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
    m.trunk.setMatrixAt(tr.slot, M);
    m.crown.setMatrixAt(tr.slot, M);
    this.dirtyMeshes.add(m);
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
    const M = new THREE.Matrix4().makeScale(0, 0, 0);
    for (const [list, mesh] of [[this.bushList, this.bushes], [this.flowerList, this.flowers], [this.rockList, this.rocks]]) {
      let hit = false;
      list.forEach((e, i) => {
        if (mesh === this.rocks && e[2] > 1) return;
        if (e[0] > x0 && e[0] < x1 && e[1] > z0 && e[1] < z1) { mesh.setMatrixAt(i, M); hit = true; }
      });
      if (hit) mesh.instanceMatrix.needsUpdate = true;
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
    const g = colorize(new THREE.ConeGeometry(2.6, 9, 6).translate(0, 4.5, 0), (c, x, y) => c.setRGB(0.07 + y * 0.006, 0.17 + y * 0.012, 0.09));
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

  update(dt, camTarget) {
    const sim = this.sim;
    let pools = false;
    if (sim.dirtyTrees.size) {
      for (const id of sim.dirtyTrees) this.setTree(sim.trees[id], sim.t);
      sim.dirtyTrees.clear();
      pools = true;
    }
    for (const tr of this.falling) this.setTree(tr, sim.t);
    for (const m of this.dirtyMeshes) { m.trunk.instanceMatrix.needsUpdate = true; m.crown.instanceMatrix.needsUpdate = true; }
    this.dirtyMeshes.clear();
    if (pools) this.rebuildPools();
    if (!this.grassCenter || Math.hypot(camTarget.x - this.grassCenter.x, camTarget.z - this.grassCenter.z) > 10 || this.grassDirty) {
      this.grassCenter = { x: camTarget.x, z: camTarget.z };
      this.grassDirty = false;
      this.placeGrass(camTarget.x, camTarget.z);
    }
    void N;
  }
}
