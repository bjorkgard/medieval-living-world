// Articulated low-poly villagers (walk / work animations, carried loads, tools), deer, sheep and boats.
import * as THREE from 'three';
import { mulberry32 } from '../core/rng.js';
import { Kit, MATS } from './kit.js';
import { DAY } from '../sim/defs.js';

const BODY = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 });

const TUNICS = [0x7a3b2e, 0x3f5a7a, 0x5a6b3a, 0x8a6a3a, 0x6a4a6a, 0x3a5a5a, 0x9a8a6a, 0x4a4a4a, 0x7a5a3a, 0x2f4f3f];
const DRESSES = [0x8a3a3a, 0x3a4a7a, 0x6a7a4a, 0x7a5a7a, 0x9a7a4a, 0x4a6a7a];
const SKIN = [0xf0c8a0, 0xe0b090, 0xd8a880, 0xf4d0b0];
const HAIR = [0x3a2a1a, 0x6a4a2a, 0xb08a4a, 0xd0b070, 0x2a2018, 0x8a5a30];
const JOB_TUNIC = { smith: 0x3a3a3a, farmer: 0x8a7a4a, woodcutter: 0x4a6a3a, fisher: 0x3a5a7a, hunter: 0x5a4a2a };

function geo(fn) {
  const K = new Kit();
  fn(K);
  const g = K.build();
  const gg = g.children.map((c) => c.geometry);
  return gg.length === 1 ? gg[0] : gg[0];
}

function makeFigure(v) {
  const rng = mulberry32(Math.floor(v.look * 1e9));
  const skin = SKIN[Math.floor(rng() * SKIN.length)];
  const hair = HAIR[Math.floor(rng() * HAIR.length)];
  const tunic = v.female ? DRESSES[Math.floor(rng() * DRESSES.length)] : TUNICS[Math.floor(rng() * TUNICS.length)];
  const hose = [0x4a3a2a, 0x3a3a3a, 0x5a4a3a, 0x6a5a4a][Math.floor(rng() * 4)];
  const P = MATS.plain;
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  const mesh = (g) => { const m = new THREE.Mesh(g, BODY); m.castShadow = true; return m; };
  const torso = geo((K) => {
    if (v.female) {
      K.cyl(P, 0.17, 0.34, 0.95, 8, 0, 0.82, 0, { color: tunic });
      K.cyl(P, 0.16, 0.18, 0.35, 8, 0, 1.36, 0, { color: tunic });
      K.box(P, 0.36, 0.3, 0.02, 0, 1.0, 0.19, { color: 0xe8e0d0, rx: -0.12 }); // apron
    } else {
      K.cyl(P, 0.18, 0.24, 0.62, 8, 0, 1.2, 0, { color: tunic });
      K.cyl(P, 0.245, 0.25, 0.09, 8, 0, 0.93, 0, { color: 0x3a2a1a }); // belt
      K.box(P, 0.08, 0.05, 0.04, 0.0, 0.93, 0.24, { color: 0xb09050 });
    }
    K.cyl(P, 0.06, 0.07, 0.1, 6, 0, 1.55, 0, { color: skin });
    K.ball(P, 0.13, 0, 1.7, 0, { color: skin, detail: 1 });
    K.ball(P, 0.025, 0.05, 1.71, 0.12, { color: 0x202020, detail: 0 });
    K.ball(P, 0.025, -0.05, 1.71, 0.12, { color: 0x202020, detail: 0 });
    const style = rng();
    if (v.female) {
      if (style < 0.5) K.ball(P, 0.145, 0, 1.74, -0.02, { color: 0xf0ece0, sy: 0.95, detail: 1 }); // headscarf
      else { K.ball(P, 0.14, 0, 1.75, -0.03, { color: hair, detail: 1 }); K.cyl(P, 0.04, 0.03, 0.4, 5, 0, 1.5, -0.14, { color: hair, rx: 0.2 }); }
    } else if (style < 0.35) {
      K.cyl(P, 0.3, 0.3, 0.03, 10, 0, 1.8, 0, { color: 0xd8c080 }); // straw hat
      K.cyl(P, 0.12, 0.15, 0.14, 8, 0, 1.86, 0, { color: 0xd8c080 });
    } else if (style < 0.65) {
      K.cone(P, 0.17, 0.32, 7, 0, 1.86, -0.03, { color: [0x6a2a2a, 0x2a4a2a, 0x4a3a2a][Math.floor(rng() * 3)], rx: -0.35 }); // hood
      K.cyl(P, 0.22, 0.26, 0.12, 8, 0, 1.5, 0, { color: 0x5a3a2a });
    } else {
      K.ball(P, 0.135, 0, 1.74, -0.02, { color: hair, detail: 1, sy: 0.9 });
      if (rng() < 0.5) K.cone(P, 0.08, 0.14, 6, 0, 1.58, 0.09, { color: hair, rx: Math.PI }); // beard
    }
  });
  body.add(mesh(torso));
  const limb = (len, w, col, end) => geo((K) => {
    K.box(P, w, len, w, 0, -len / 2, 0, { color: col });
    if (end) K.ball(P, w * 0.62, 0, -len, end === 'shoe' ? 0.04 : 0, { color: end === 'shoe' ? 0x3a2818 : skin, detail: 0, sz: end === 'shoe' ? 1.6 : 1 });
  });
  const legGeo = limb(0.82, 0.12, v.female ? 0x5a4a3a : hose, 'shoe');
  const armGeo = limb(0.58, 0.1, tunic, 'hand');
  const legL = new THREE.Group(), legR = new THREE.Group(), armL = new THREE.Group(), armR = new THREE.Group();
  legL.position.set(-0.1, 0.86, 0); legR.position.set(0.1, 0.86, 0);
  armL.position.set(-0.26, 1.44, 0); armR.position.set(0.26, 1.44, 0);
  const limb2 = (g) => { const m = mesh(g); m.castShadow = false; return m; }; // limbs skip the shadow pass (draw-call budget)
  legL.add(limb2(legGeo)); legR.add(limb2(legGeo));
  armL.add(limb2(armGeo)); armR.add(limb2(armGeo));
  body.add(legL, legR, armL, armR);
  const hand = new THREE.Group();
  hand.position.set(0, -0.58, 0.02);
  armR.add(hand);
  const back = new THREE.Group();
  back.position.set(0, 1.45, 0);
  body.add(back);
  return { root, body, legL, legR, armL, armR, hand, back, phase: rng() * 6, tool: null, load: null, toolObj: null, loadObj: null, last: [v.x, v.z] };
}

// ------------- tools and loads (shared geometry) -------------
let TOOLS = null, LOADS = null;
function initProps() {
  const P = MATS.plain;
  const g = (fn) => { const m = new THREE.Mesh(geo(fn), BODY); m.castShadow = true; return m; };
  TOOLS = {
    axe: () => g((K) => { K.cyl(P, 0.025, 0.025, 0.8, 5, 0, -0.1, 0.0, { color: 0x8a6a4a, rx: Math.PI / 2 }); K.box(P, 0.04, 0.16, 0.2, 0, -0.1, 0.42, { color: 0x8a8a90 }); }),
    hammer: () => g((K) => { K.cyl(P, 0.022, 0.022, 0.45, 5, 0, 0, 0.18, { color: 0x8a6a4a, rx: Math.PI / 2 }); K.box(P, 0.09, 0.09, 0.18, 0, 0, 0.4, { color: 0x6a6a70, rx: 0, ry: Math.PI / 2 }); }),
    pick: () => g((K) => { K.cyl(P, 0.025, 0.025, 0.85, 5, 0, -0.1, 0.0, { color: 0x8a6a4a, rx: Math.PI / 2 }); K.box(P, 0.04, 0.5, 0.05, 0, -0.1, 0.42, { color: 0x7a7a80, rx: 0.2 }); }),
    saw: () => g((K) => { K.box(P, 0.02, 0.16, 1.0, 0, -0.05, 0.4, { color: 0xb0b0b8 }); K.box(P, 0.05, 0.22, 0.06, 0, 0, -0.08, { color: 0x8a6a4a }); }),
    hoe: () => g((K) => { K.cyl(P, 0.02, 0.02, 1.4, 5, 0, 0, 0.3, { color: 0x8a6a4a, rx: Math.PI / 2 }); K.box(P, 0.2, 0.03, 0.14, 0, -0.06, 1.0, { color: 0x6a6a70 }); }),
    scythe: () => g((K) => { K.cyl(P, 0.02, 0.02, 1.5, 5, 0, 0, 0.3, { color: 0x8a6a4a, rx: Math.PI / 2 }); K.box(P, 0.7, 0.02, 0.08, -0.3, -0.03, 1.05, { color: 0xb0b0b8, ry: 0.3 }); }),
    bow: () => g((K) => { K.cyl(P, 0.015, 0.02, 1.3, 5, 0, 0, 0.1, { color: 0x6a4a2a, rz: 0 }); K.cyl(P, 0.004, 0.004, 1.25, 3, 0.0, 0, 0.0, { color: 0xe0e0d0 }); }),
    rod: () => g((K) => { K.cyl(P, 0.012, 0.025, 2.4, 5, 0, 0.35, 1.1, { color: 0x8a6a4a, rx: Math.PI / 2 - 0.5 }); }),
    staff: () => g((K) => { K.cyl(P, 0.025, 0.03, 1.7, 5, 0, 0.3, 0.05, { color: 0x7a5a3a }); }),
  };
  LOADS = {
    log: () => g((K) => K.cyl(P, 0.16, 0.18, 2.2, 7, 0, 0.12, 0, { rx: Math.PI / 2, ry: 0.2, color: 0x8a6a4a })),
    planks: () => g((K) => { for (let i = 0; i < 3; i++) K.box(P, 0.24, 0.05, 2.0, 0, 0.1 + i * 0.055, 0.1, { color: 0xd8b890 }); }),
    stone: () => g((K) => K.box(P, 0.4, 0.3, 0.3, 0, -0.62, 0.38, { color: 0x9a958c })),
    ore: () => g((K) => K.ball(P, 0.22, 0, -0.6, 0.38, { color: 0x5a4a4a, detail: 0 })),
    fish: () => g((K) => { K.cyl(P, 0.2, 0.17, 0.28, 8, 0, -0.62, 0.36, { color: 0x9a7a50 }); for (let i = 0; i < 3; i++) K.ball(P, 0.06, -0.08 + i * 0.08, -0.45, 0.36, { color: 0xa0b0b8, sz: 2.5, detail: 0 }); }),
    sack: () => g((K) => K.ball(P, 0.28, 0, -0.05, -0.28, { color: 0xc8b088, sy: 1.2, detail: 1 })),
    carcass: () => g((K) => { K.ball(P, 0.3, 0, 0.12, 0, { sx: 2.4, color: 0x8a5a3a, detail: 1 }); K.ball(P, 0.12, 0.75, 0.15, 0, { color: 0x7a4a2a, detail: 0 }); }),
  };
}

// ------------- animals and boats -------------
function makeDeer(d) {
  const P = MATS.plain;
  const root = new THREE.Group();
  const col = d.stag ? 0x8a5a34 : 0x9a6a40;
  const bodyG = geo((K) => {
    K.ball(P, 0.42, 0, 1.05, 0, { sz: 1.7, sy: 0.85, color: col, detail: 1 });
    K.cyl(P, 0.11, 0.16, 0.6, 6, 0, 1.4, 0.62, { rx: 0.7, color: col });
    K.ball(P, 0.16, 0, 1.68, 0.82, { sz: 1.6, color: col, detail: 1 });
    K.ball(P, 0.05, 0, 1.64, 1.05, { color: 0x202020, detail: 0 });
    K.cone(P, 0.06, 0.2, 4, 0.1, 1.86, 0.72, { color: col, rz: -0.5 });
    K.cone(P, 0.06, 0.2, 4, -0.1, 1.86, 0.72, { color: col, rz: 0.5 });
    K.ball(P, 0.1, 0, 1.15, -0.7, { color: 0xf0ece0, detail: 0 });
    if (d.stag) for (const s of [-1, 1]) {
      K.cyl(P, 0.02, 0.03, 0.55, 4, s * 0.14, 2.05, 0.74, { rz: -s * 0.4, color: 0xd8c8a8 });
      K.cyl(P, 0.015, 0.02, 0.25, 4, s * 0.26, 2.2, 0.85, { rz: -s * 0.2, rx: 0.5, color: 0xd8c8a8 });
      K.cyl(P, 0.015, 0.02, 0.25, 4, s * 0.22, 2.1, 0.62, { rz: -s * 0.3, rx: -0.6, color: 0xd8c8a8 });
    }
  });
  const body = new THREE.Mesh(bodyG, BODY);
  body.castShadow = true;
  root.add(body);
  const legG = geo((K) => K.box(P, 0.08, 0.85, 0.08, 0, -0.42, 0, { color: 0x6a4a30 }));
  const legs = [];
  for (const [x, z] of [[-0.15, 0.45], [0.15, 0.45], [-0.15, -0.45], [0.15, -0.45]]) {
    const L = new THREE.Group();
    L.position.set(x, 0.88, z);
    const m = new THREE.Mesh(legG, BODY);
    m.castShadow = true;
    L.add(m);
    root.add(L);
    legs.push(L);
  }
  return { root, body, legs, phase: Math.random() * 6 };
}

function makeSheep(s) {
  const P = MATS.plain;
  const root = new THREE.Group();
  const g = geo((K) => {
    const r = s.lamb ? 0.22 : 0.34;
    for (let i = 0; i < 5; i++) K.ball(P, r, (i % 2 - 0.5) * r * 0.6, 0.6 + (i % 3) * 0.05, (i - 2) * r * 0.35, { color: 0xf0ece0, detail: 1 });
    K.ball(P, r * 0.45, 0, 0.66, r * 1.35, { sz: 1.3, color: 0x2a2420, detail: 1 });
    for (const [x, z] of [[-0.12, 0.18], [0.12, 0.18], [-0.12, -0.18], [0.12, -0.18]]) K.box(P, 0.06, 0.45, 0.06, x * (s.lamb ? 0.7 : 1), 0.22, z * (s.lamb ? 0.7 : 1), { color: 0x2a2420 });
  });
  const m = new THREE.Mesh(g, BODY);
  m.castShadow = true;
  root.add(m);
  return { root, body: m, phase: Math.random() * 6 };
}

function makeBoat() {
  const K = new Kit();
  K.box(MATS.planks, 1.2, 0.12, 3.4, 0, 0.05, 0, { color: 0x8a6a4a, ts: 1 });
  for (const s of [-1, 1]) K.box(MATS.planks, 0.08, 0.45, 3.4, s * 0.62, 0.28, 0, { rz: s * 0.25, color: 0x9a7a5a, ts: 1 });
  K.cone(MATS.planks, 0.66, 0.9, 4, 0, 0.28, 2.1, { rx: Math.PI / 2, ry: Math.PI / 4, color: 0x9a7a5a, ts: 1 });
  K.box(MATS.planks, 1.2, 0.45, 0.08, 0, 0.28, -1.7, { color: 0x9a7a5a, ts: 1 });
  K.box(MATS.planks, 1.2, 0.06, 0.3, 0, 0.35, -0.2, { color: 0xb09070, ts: 1 });
  K.box(MATS.fabric, 0.5, 0.2, 0.4, 0, 0.25, 1.1, { color: 0x6a6050 });
  const g = K.build();
  const root = new THREE.Group();
  root.add(g);
  const oars = [];
  for (const s of [-1, 1]) {
    const o = new THREE.Group();
    o.position.set(s * 0.6, 0.5, -0.1);
    const OK = new Kit();
    OK.cyl(MATS.timber, 0.03, 0.03, 2.2, 5, s * 1.0, 0, 0, { rz: Math.PI / 2, color: 0xa08060 });
    OK.box(MATS.planks, 0.5, 0.02, 0.16, s * 1.9, 0, 0, { color: 0xa08060, ts: 1 });
    o.add(OK.build());
    root.add(o);
    oars.push(o);
  }
  return { root, oars };
}

export class VillagersView {
  constructor(scene, sim) {
    this.scene = scene;
    this.sim = sim;
    initProps();
    this.figs = new Map();
    this.deer = new Map();
    this.sheep = new Map();
    this.boats = new Map();
    this.camPos = new THREE.Vector3();
  }

  setProp(f, kind, name) {
    const objKey = kind + 'Obj';
    if (f[kind] === name) return;
    if (f[objKey]) f[objKey].parent.remove(f[objKey]);
    f[objKey] = null;
    f[kind] = name;
    if (!name) return;
    const make = (kind === 'tool' ? TOOLS : LOADS)[name];
    if (!make) return;
    const o = make();
    f[objKey] = o;
    if (kind === 'tool') f.hand.add(o);
    else if (name === 'stone' || name === 'ore' || name === 'fish') f.armR.add(o);
    else f.back.add(o);
  }

  animate(f, v, dt, moving, speed) {
    const t = v.animT;
    f.phase += dt * (moving ? speed * 3.4 : 0);
    const s = Math.sin(f.phase);
    let la = 0, ra = 0, ll = 0, rl = 0, bob = 0, lean = 0, laz = 0.08, raz = -0.08, by = 0, ry = 0;
    if (moving) {
      ll = s * 0.55; rl = -s * 0.55; la = -s * 0.45; ra = s * 0.45; bob = Math.abs(Math.cos(f.phase)) * 0.05; lean = 0.06;
    }
    const sp = this.sim;
    void sp;
    switch (v.anim) {
      case 'chop': case 'pick': {
        const c = (t * 1.1) % 1, sw = c < 0.6 ? -2.6 * (c / 0.6) : -2.6 + 3.4 * ((c - 0.6) / 0.4);
        la = ra = Math.max(-2.6, Math.min(0.6, sw)); laz = 0.25; raz = -0.25; lean = c > 0.6 ? 0.25 : -0.05;
        break;
      }
      case 'hammer': { const c = (t * 1.8) % 1; ra = c < 0.5 ? -2.2 * c * 2 : -2.2 + 2.6 * (c - 0.5) * 2; la = -0.6; lean = 0.15; break; }
      case 'saw': { const c = Math.sin(t * 6); ra = -1.2 + c * 0.45; la = -1.1 + c * 0.45; lean = 0.2 + c * 0.08; break; }
      case 'hoe': if (!moving) { const c = Math.sin(t * 3); la = ra = -0.9 + c * 0.6; lean = 0.25; } else { la = ra = -0.7 + s * 0.3; lean = 0.2; } break;
      case 'sow': ra = -0.6 + Math.max(0, Math.sin(t * 4)) * -0.8; raz = -0.6 - Math.max(0, Math.sin(t * 4)) * 0.7; break;
      case 'harvest': { const c = Math.sin(t * 3.2); la = ra = -0.9; laz = 0.3 + c * 0.6; raz = -0.3 + c * 0.6; ry = c * 0.4; lean = 0.2; break; }
      case 'fish': ra = -1.0; la = -0.7; by = -0.55; ll = rl = -1.45; break;
      case 'row': { const c = Math.sin(t * 4.5); la = ra = -1.3 + c * 0.6; lean = c * 0.25; by = -0.55; ll = rl = -1.45; break; }
      case 'aim': la = -1.55; laz = 0.05; ra = -1.5; raz = 0.4; ry = -0.6; break;
      case 'kneel': by = -0.4; ll = -1.5; rl = 0.3; lean = 0.35; la = ra = -0.9; break;
      case 'tend': if (!moving) { ra = -0.4 + Math.sin(t * 1.5) * 0.1; } break;
      case 'talk': ra = -0.3 + Math.max(0, Math.sin(t * 2.3)) * -0.9; ry = Math.sin(t * 0.7) * 0.3; break;
      case 'dance': { const c = Math.sin(t * 7); bob = Math.abs(c) * 0.25; la = -2.6 + c * 0.4; ra = -2.6 - c * 0.4; ll = c * 0.4; rl = -c * 0.4; ry = t * 2; break; }
      case 'wave': ra = -2.8; raz = -0.3 + Math.sin(t * 9) * 0.35; break;
      default: if (!moving) { la = Math.sin(t * 1.3) * 0.04; ra = -la; } break;
    }
    if (v.load && v.anim === 'walk' || (v.load && moving)) {
      if (v.load === 'log' || v.load === 'planks') { ra = -2.6; raz = -0.2; }
      else if (v.load === 'stone' || v.load === 'ore' || v.load === 'fish') { ra = -0.8; la = -0.8; laz = 0.25; raz = -0.25; }
      else if (v.load === 'carcass') { la = ra = -2.6; laz = 0.3; raz = -0.3; }
      else if (v.load === 'sack') { ra = la = -2.4; raz = -0.1; laz = 0.1; }
    }
    f.legL.rotation.x = ll; f.legR.rotation.x = rl;
    f.armL.rotation.x = la; f.armR.rotation.x = ra;
    f.armL.rotation.z = laz; f.armR.rotation.z = raz;
    f.body.position.y = bob + by;
    f.body.rotation.x = lean;
    f.body.rotation.y = ry;
    // carried things sit on the right shoulder / back
    f.back.rotation.set(0, 0, 0);
    if (f.loadObj && (v.load === 'log' || v.load === 'planks')) f.back.position.set(0.22, 0.12, 0);
    else if (f.loadObj && v.load === 'carcass') { f.back.position.set(0, 0.15, -0.05); f.back.rotation.y = Math.PI / 2; }
    else f.back.position.set(0, 0.0, 0);
  }

  update(dt, camera) {
    const sim = this.sim;
    this.camPos.copy(camera.position);
    const seen = new Set();
    for (const v of sim.villagers) {
      seen.add(v.id);
      let f = this.figs.get(v.id);
      if (!f) {
        f = makeFigure(v);
        this.scene.add(f.root);
        this.figs.set(v.id, f);
      }
      const far = this.camPos.distanceToSquared(f.root.position) > 200 * 200;
      f.root.visible = v.visible && !far;
      if (!f.root.visible) continue;
      const moved = Math.hypot(v.x - f.last[0], v.z - f.last[1]);
      f.last[0] = v.x; f.last[1] = v.z;
      const moving = moved > 0.002 && !v.inBoat;
      const speed = dt > 0 ? moved / dt : 0;
      const y = v.inBoat ? 0.35 : sim.groundY(v.x, v.z);
      f.root.position.set(v.x, y, v.z);
      f.root.rotation.y = v.heading;
      this.setProp(f, 'tool', v.tool || (v.task && v.task.tool && v.anim !== 'walk' ? v.task.tool : null));
      this.setProp(f, 'load', v.load);
      this.animate(f, v, dt, moving, Math.min(3, speed / 2.2));
    }
    for (const [id, f] of this.figs) if (!seen.has(id)) { this.scene.remove(f.root); this.figs.delete(id); }

    for (const d of sim.deer) {
      let r = this.deer.get(d.id);
      if (!r) { r = makeDeer(d); this.scene.add(r.root); this.deer.set(d.id, r); }
      r.root.visible = d.state !== 'gone' && sim.villagers.length >= 0;
      if (!r.root.visible) continue;
      const y = sim.terrain.heightAt(d.x, d.z);
      r.root.position.set(d.x, y, d.z);
      r.root.rotation.y = d.heading;
      if (d.state === 'dead') { r.root.rotation.z = Math.PI / 2; r.root.position.y = y + 0.35; continue; }
      r.root.rotation.z = 0;
      if (d.moving) {
        r.phase += dt * (d.run > 0 ? 14 : 6);
        r.legs.forEach((L, i) => { L.rotation.x = Math.sin(r.phase + (i % 2 ? Math.PI : 0) + (i > 1 ? 1.2 : 0)) * (d.run > 0 ? 0.8 : 0.45); });
        r.body.rotation.x = 0;
      } else {
        r.legs.forEach((L) => { L.rotation.x = 0; });
        r.body.rotation.x = Math.sin(sim.t * 0.5 + r.phase) > 0.3 ? 0.25 : 0; // graze
      }
    }
    for (const s of sim.sheep) {
      let r = this.sheep.get(s.id);
      if (!r) { r = makeSheep(s); this.scene.add(r.root); this.sheep.set(s.id, r); }
      const y = sim.terrain.heightAt(s.x, s.z);
      r.root.position.set(s.x, y + (s.moving ? Math.abs(Math.sin(sim.t * 8 + r.phase)) * 0.05 : 0), s.z);
      r.root.rotation.y = s.heading;
      r.body.rotation.x = !s.moving && Math.sin(sim.t * 0.4 + r.phase) > 0 ? 0.18 : 0;
    }
    for (const b of sim.boats) {
      let r = this.boats.get(b.id);
      if (!r) { r = makeBoat(); this.scene.add(r.root); this.boats.set(b.id, r); }
      const t = sim.t;
      r.root.position.set(b.x, 0.05 + Math.sin(t * 1.3 + b.id) * 0.06, b.z);
      r.root.rotation.set(Math.sin(t * 1.1 + b.id) * 0.04, b.heading, Math.sin(t * 0.9 + b.id) * 0.05);
      const row = b.rowing ? Math.sin(t * 4.5) : 0;
      r.oars.forEach((o, i) => { o.rotation.y = row * 0.6 * (i ? -1 : 1); o.rotation.z = (b.rowing ? Math.cos(t * 4.5) * 0.2 : 0.15) * (i ? -1 : 1); });
    }
    void DAY;
  }
}
