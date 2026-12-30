// Syncs sim buildings to staged 3D models; palisade / stone wall rings; resource piles; campfire.
import * as THREE from 'three';
import { buildModel, swingAngle, seesawTilt, HIVE_SKEPS } from './models.js';
import { Kit, MATS } from './kit.js';
import { perVillage } from './pervillage.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const _v = new THREE.Vector3();
const ANIMATED = ['sign', 'sails', 'wheel', 'flag', 'swing', 'seesaw', 'bees']; // model parts that move on their own, shown once complete
const riding = (sim, anim) => sim.villagers.some((v) => v.anim === anim && v.visible);
let CHAR = null; // a burnt ruin's blackened timber and stone
const charMat = () => (CHAR ||= new THREE.MeshStandardMaterial({ color: 0x1e1915, roughness: 1 }));

class VillageBuildings {
  constructor(scene, sim, effects, vegetation) {
    this.scene = scene;
    this.sim = sim;
    this.effects = effects;
    this.vegetation = vegetation;
    this.views = new Map();
    this.makeCampfire();
    this.makePiles();
  }

  makeCampfire() {
    const c = this.sim.campfire;
    const K = new Kit();
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2;
      K.ball(MATS.rock, 0.22, Math.cos(a) * 0.75, 0.1, Math.sin(a) * 0.75, { detail: 0, color: 0xb0a898, sy: 0.7 });
    }
    for (let i = 0; i < 4; i++) K.cyl(MATS.timber, 0.07, 0.08, 1.0, 5, 0, 0.25, 0, { rz: 1.1, ry: (i / 4) * Math.PI * 2, color: 0x6a4a30 });
    K.box(MATS.glow, 0.5, 0.06, 0.5, 0, 0.05, 0);
    // log benches
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2 + 0.4;
      K.cyl(MATS.timber, 0.2, 0.2, 1.8, 7, Math.cos(a) * 2.4, 0.2, Math.sin(a) * 2.4, { rx: Math.PI / 2, ry: -a, color: 0xa08060 });
    }
    const g = K.build('campfire');
    g.position.set(c.x, this.sim.terrain.heightAt(c.x, c.z), c.z);
    this.scene.add(g);
    this.campfire = g;
    this.effects.addFire([c.x, g.position.y + 0.2, c.z]);
    this.effects.addLight([c.x, g.position.y + 1.0, c.z], 0xff8a3a, 'fire');
  }

  makePiles() {
    const sackGeo = new THREE.IcosahedronGeometry(0.28, 1).scale(1, 0.75, 1);
    const mk = (geo, mat, n) => {
      const m = new THREE.InstancedMesh(geo, mat, n);
      m.count = 0;
      m.castShadow = m.receiveShadow = true;
      m.frustumCulled = false;
      this.scene.add(m);
      return m;
    };
    const K = new Kit();
    K.cyl(MATS.timber, 0.17, 0.19, 2.4, 7, 0, 0, 0, { rz: Math.PI / 2, color: 0xc8b090 });
    K.box(MATS.planks, 2.2, 0.07, 0.25, 0, 0, 0, { color: 0xffffff });
    K.ball(MATS.rock, 0.28, 0, 0, 0, { detail: 1, sy: 0.8 });
    const kit = (mat, n) => mk(K.parts.get(mat)[0], mat, n);
    this.piles = {
      logs: kit(MATS.timber, 24),
      planks: kit(MATS.planks, 40),
      stone: kit(MATS.rock, 40),
      food: mk(sackGeo, new THREE.MeshStandardMaterial({ color: 0xa8977a, roughness: 0.9 }), 16),
    };
    this.pileT = 0;
  }

  updatePiles() {
    const sim = this.sim, M = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(1, 1, 1);
    const place = (mesh, b, n, fn) => {
      n = Math.min(n, mesh.instanceMatrix.count);
      const c = Math.cos(b.rot), sn = Math.sin(b.rot);
      for (let i = 0; i < n; i++) {
        const [lx, ly, lz, ry] = fn(i);
        const x = b.x + lx * c + lz * sn, z = b.z - lx * sn + lz * c;
        q.setFromAxisAngle(_v.set(0, 1, 0), b.rot + ry);
        M.compose(_v.set(x, b.y + ly, z), q, s);
        mesh.setMatrixAt(i, M);
      }
      mesh.count = n;
      mesh.instanceMatrix.needsUpdate = true;
    };
    const wood = sim.sinkOf('logs');
    const sp = sim.stockpile;
    const ox = wood === sp ? 1.2 : (wood.w / 2 + 1.4);
    place(this.piles.logs, wood, Math.ceil(sim.res.logs / 2), (i) => {
      const row = Math.floor(i / 6), k = i % 6;
      return [ox + (k - row * 0.5) * 0.38 - 1, 0.2 + row * 0.33, -0.4, Math.PI / 2];
    });
    place(this.piles.planks, wood, Math.ceil(sim.res.planks / 2), (i) => {
      const st = Math.floor(i / 14), k = i % 14;
      return [ox - 0.5 + st * 0.0, 0.04 + k * 0.075, 1.2 + st * 0.6, Math.PI / 2 + (k % 2) * 0.03];
    });
    place(this.piles.stone, sp, Math.ceil(sim.res.stone / 2), (i) => {
      const a = i * 2.4, r = 0.25 + Math.sqrt(i) * 0.22;
      return [sp.w / 2 - 1.4 + Math.cos(a) * r, 0.2 + Math.max(0, 0.9 - r) * 0.5, sp.d / 2 - 1.6 + Math.sin(a) * r, a];
    });
    const fb = sim.sinkOf('food');
    place(this.piles.food, fb, Math.ceil(sim.res.food / 8), (i) => {
      const k = i % 6, row = Math.floor(i / 6);
      return fb === sp ? [-1.5 + k * 0.55, 0.2 + row * 0.38, 1.6, k] : [fb.w / 2 + 0.8, 0.2 + row * 0.38, -fb.d / 2 + 0.6 + k * 0.55, k];
    });
  }

  makeRing(b) {
    const segs = b.ring.segs;
    const group = new THREE.Group();
    const stone = b.type === 'stonewall';
    let geo, mat;
    if (!stone) {
      const K = new Kit();
      K.cyl(MATS.timber, 0.17, 0.2, 3.4, 7, 0, 1.4, 0, { color: 0xb09070, ts: 1 });
      K.cone(MATS.timber, 0.17, 0.5, 7, 0, 3.35, 0, { color: 0xd0b090, ts: 1 });
      const g = K.build();
      geo = g.children[0].geometry; mat = g.children[0].material;
    } else {
      const K = new Kit();
      K.box(MATS.stone, 2.4, 4.2, 1.3, 0, 1.6, 0, { color: 0xd8d0c0, ts: 2.5 });
      for (const x of [-0.8, 0.4]) K.box(MATS.stone, 0.6, 0.7, 1.3, x, 4.05, 0, { color: 0xd0c8b8, ts: 1 });
      K.box(MATS.stone, 2.4, 0.25, 0.4, 0, 3.6, -0.5, { color: 0xc0b8a8, ts: 1 });
      const g = K.build();
      geo = g.children[0].geometry; mat = g.children[0].material;
    }
    const per = stone ? 1 : 2;
    const inst = new THREE.InstancedMesh(geo, mat, segs.length * per);
    inst.castShadow = inst.receiveShadow = true;
    const M = new THREE.Matrix4(), q = new THREE.Quaternion();
    const T = this.sim.terrain;
    let n = 0;
    const order = [];
    segs.forEach((s, i) => {
      if (s.gate) return;
      const tan = s.a + Math.PI / 2;
      for (let j = 0; j < per; j++) {
        const off = per === 1 ? 0 : (j - 0.5) * 1.1;
        const x = s.x + Math.cos(tan) * off, z = s.z + Math.sin(tan) * off;
        q.setFromAxisAngle(_v.set(0, 1, 0), -tan + (stone ? 0 : (j * 0.3)));
        const tilt = stone ? 1 : 1 + ((i * 7 + j * 3) % 5) * 0.04;
        M.compose(_v.set(x, T.heightAt(x, z) - (stone ? 0.3 : 0.2), z), q, new THREE.Vector3(1, tilt, 1));
        inst.setMatrixAt(n++, M);
        order.push(i);
      }
    });
    inst.count = 0;
    group.add(inst);
    // gate towers where a gate run starts/ends
    const TK = new Kit();
    for (let i = 0; i < segs.length; i++) {
      const s = segs[i], nx = segs[(i + 1) % segs.length];
      if (s.gate === nx.gate) continue;
      const g = s.gate ? nx : s;
      const y = T.heightAt(g.x, g.z);
      if (stone) {
        TK.cyl(MATS.stone, 1.7, 1.9, 7.5, 12, g.x, y + 3.2, g.z, { color: 0xd8d0c0, ts: 2.5 });
        TK.cone(MATS.shingle, 2.3, 3.0, 12, g.x, y + 8.4, g.z, { color: 0x7a8090 });
      } else {
        for (const [dx, dz] of [[-0.9, -0.9], [0.9, -0.9], [0.9, 0.9], [-0.9, 0.9]]) TK.cyl(MATS.timber, 0.15, 0.17, 5.5, 6, g.x + dx, y + 2.6, g.z + dz, { color: 0x9a7a5a });
        TK.box(MATS.planks, 2.6, 0.14, 2.6, g.x, y + 4.2, g.z, { color: 0xb09070, ts: 1 });
        TK.box(MATS.planks, 2.6, 1.0, 0.1, g.x, y + 4.75, g.z + 1.25, { color: 0xa08060, ts: 1 });
        TK.box(MATS.planks, 2.6, 1.0, 0.1, g.x, y + 4.75, g.z - 1.25, { color: 0xa08060, ts: 1 });
        TK.cone(MATS.shingle, 2.1, 1.8, 4, g.x, y + 6.2, g.z, { ry: Math.PI / 4 });
      }
    }
    const towers = TK.parts.size ? TK.build() : new THREE.Group();
    towers.visible = false;
    group.add(towers);
    this.scene.add(group);
    return { group, inst, total: n, towers, ring: true };
  }

  create(b) {
    if (b.ring) return this.makeRing(b);
    const m = buildModel(b, this.sim);
    if (!m) return null;
    const root = new THREE.Group();
    root.position.set(b.x, b.y, b.z);
    root.rotation.y = b.rot;
    for (const g of m.groups) root.add(g);
    for (const k of ANIMATED) if (m[k]) root.add(m[k]);
    this.scene.add(root);
    root.updateMatrixWorld(true);
    const toWorld = (p) => root.localToWorld(_v.set(...p)).toArray();
    const view = { root, m, stage: -1, anchors: false };
    view.world = {
      smoke: (m.smoke || []).map(toWorld),
      sparks: (m.sparks || []).map(toWorld),
      lights: (m.lights || []).map(toWorld),
      beacon: m.beacon && toWorld(m.beacon),
    };
    const r = Math.hypot(b.w, b.d) / 2 + 1;
    this.vegetation.clearArea(b.x - r, b.z - r, b.x + r, b.z + r);
    this.vegetation.grassDirty = true;
    return view;
  }

  setStage(view, b) {
    const st = b.stage;
    if (view.ring) {
      view.stage = st;
      return;
    }
    if (b.fire === 'ruin') { this.charred(view, st); return; }
    const g = view.m.groups;
    if (view.merged) return;
    g[0].visible = st <= 1;
    for (let i = 1; i <= 5; i++) g[i].visible = st >= i;
    g[6].visible = st < 5;
    for (const k of ANIMATED) if (view.m[k]) view.m[k].visible = st >= 5;
    if (st >= 5 && !view.merged) this.mergeFinished(view);
    if (st >= 5 && !view.anchors) {
      view.anchors = true;
      for (const p of view.world.smoke) this.effects.addSmoke(p, b);
      for (const p of view.world.sparks) this.effects.addSparks(p, b);
      for (const p of view.world.lights) this.effects.addLight(p, b.model === 'smithy' ? 0xff6a20 : 0xffb060, b.model === 'smithy' ? 'forge' : 'lantern', b);
      if (view.world.beacon) this.effects.addBeacon(view.world.beacon, b);
    }
    view.stage = st;
  }

  // A burnt-out ruin (sim events.js fire): blackened foundation, frame and walls, no roof, until it is rebuilt (the sim
  // bumps b.rev then, so the view is made anew); the scaffold props show once the rebuild is under way.
  charred(view, st) {
    const g = view.m.groups;
    g.forEach((grp, i) => { grp.visible = (i >= 1 && i <= 3) || (i === 6 && st > 0); });
    if (!view.charred) {
      view.charred = true;
      for (let i = 1; i <= 3; i++) g[i].traverse((o) => { if (o.isMesh) o.material = charMat(); });
    }
    for (const k of ANIMATED) if (view.m[k]) view.m[k].visible = false;
    view.stage = st;
  }

  // Completed buildings: fold the five stage groups into one mesh per material (fewer draw calls).
  mergeFinished(view) {
    view.merged = true;
    const g = view.m.groups;
    const byMat = new Map();
    for (let i = 1; i <= 5; i++) for (const mesh of g[i].children) {
      if (!byMat.has(mesh.material)) byMat.set(mesh.material, []);
      byMat.get(mesh.material).push(mesh.geometry);
    }
    const out = new THREE.Group();
    for (const [mat, geos] of byMat) {
      const geo = geos.length > 1 ? mergeGeometries(geos, false) : geos[0];
      const mesh = new THREE.Mesh(geo, mat);
      mesh.castShadow = g[1].children.concat(g[2].children, g[3].children, g[4].children, g[5].children).some((m) => m.material === mat && m.castShadow);
      mesh.receiveShadow = true;
      out.add(mesh);
    }
    for (let i = 0; i <= 6; i++) {
      view.root.remove(g[i]);
      if (geosOwned(g[i], byMat)) continue;
      g[i].traverse((o) => o.geometry && o.geometry.dispose());
    }
    view.root.add(out);
    view.m.groups = [out];
  }

  dispose(id, v) {
    const root = v.root || v.group;
    this.scene.remove(root);
    // geometry is per-building (Kit clones); materials are shared MATS, so keep them
    root.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.isInstancedMesh) o.dispose(); });
    this.effects.removeOwner(id);
    this.views.delete(id);
  }

  // The small tent teens pitch on a hike, there while the camp lasts.
  updateHikeTent() {
    const h = this.sim.hike;
    const id = h && h.pitched ? h.id : 0;
    if (this.tentId === id) return;
    if (this.tent) {
      this.scene.remove(this.tent);
      this.tent.traverse((o) => o.geometry && o.geometry.dispose());
      this.tent = null;
    }
    this.tentId = id;
    if (!id) return;
    const m = buildModel({ model: 'tent', variant: 0.5, id, w: 4, d: 4 }, this.sim);
    const root = new THREE.Group();
    for (const g of m.groups) root.add(g);
    root.scale.setScalar(0.65);
    root.position.set(h.x, this.sim.terrain.heightAt(h.x, h.z), h.z);
    root.rotation.y = h.rot;
    this.scene.add(root);
    this.tent = root;
  }

  update(dt, time) {
    const sim = this.sim;
    const seen = new Set();
    for (const b of sim.buildings) {
      seen.add(b.id);
      let v = this.views.get(b.id);
      // a family house that grew or a graveyard with a new headstone is rebuilt
      if (v && v.rev !== (b.rev || 0)) { this.dispose(b.id, v); v = null; }
      if (!v) {
        v = this.create(b);
        if (!v) continue;
        v.rev = b.rev || 0;
        this.views.set(b.id, v);
      }
      if (v.ring) {
        const frac = Math.min(1, (b.stage + (b.stage < 5 ? b.work / sim.workNeeded(b) : 0)) / 5);
        v.inst.count = Math.floor(v.total * frac);
        v.towers.visible = b.stage >= 4;
        continue;
      }
      if (v.stage !== b.stage) this.setStage(v, b);
      const m = v.m;
      if (m.sails && b.stage >= 5) m.sails.rotation.z -= dt * (0.6 + sim.wind * 1.4);
      if (m.wheel && b.stage >= 5) m.wheel.rotation.z -= dt * 0.9;
      if (m.sign) m.sign.rotation.x = Math.sin(time * 1.3) * 0.12 * (0.5 + sim.wind);
      if (m.flag) m.flag.rotation.y = Math.sin(time * 2.1) * 0.25 * (0.4 + sim.wind) + 0.2;
      // swing and seesaw move only while a child rides them, and settle when left
      if (m.swing) m.swing.rotation.x = riding(sim, 'swing') ? swingAngle(sim.t) : m.swing.rotation.x * Math.exp(-dt * 1.5);
      if (m.seesaw && riding(sim, 'seesaw')) m.seesaw.rotation.z = seesawTilt(sim.t);
      // bees circle the skeps by day, outside winter
      if (m.bees) m.bees.visible = b.stage >= 5 && sim.seasonIndex() !== 3 && !sim.isNight();
      if (m.bees?.visible) m.bees.children.forEach((o, i) => {
        const a = time * (1.6 + (i % 4) * 0.5) + i * 2.1, r = 0.4 + (i % 3) * 0.3;
        o.position.set(HIVE_SKEPS[i % 3] + Math.cos(a) * r, 1.1 + Math.sin(time * 3 + i) * 0.35, 0.9 + Math.sin(a * 1.3) * r);
      });
    }
    for (const [id, v] of this.views) if (!seen.has(id)) this.dispose(id, v);
    this.updateHikeTent();
    this.pileT -= dt;
    if (this.pileT <= 0) { this.pileT = 0.4; this.updatePiles(); }
  }
}

export { mergeGeometries };

function geosOwned(group, byMat) {
  // stage groups 1..5 hand their geometry to the merged mesh only when it was used as-is (single geometry)
  for (const list of byMat.values()) if (list.length === 1 && group.children.some((m) => m.geometry === list[0])) return true;
  return false;
}

// One per village, made by the world view as villages appear.
export const BuildingsView = perVillage(VillageBuildings);
