// Articulated low-poly villagers (walk / work animations, carried loads, tools), deer, livestock and boats.
import * as THREE from 'three';
import { mulberry32 } from '../core/rng.js';
import { Kit, MATS } from './kit.js';
import { perVillage } from './pervillage.js';
import { DAY } from '../sim/defs.js';
import { SWING_ROPE, SEESAW_ARM, swingAngle, seesawTilt } from './models.js';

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

// Skeleton as [name, parent, x, y, z] rest offsets. The whole body is one skinned mesh (one draw call).
const BONES = [
  ['pelvis', null, 0, 0.86, 0], ['chest', 'pelvis', 0, 0.1, 0], ['head', 'chest', 0, 0.56, 0],
  ['thighL', 'pelvis', -0.1, 0, 0], ['kneeL', 'thighL', 0, -0.42, 0], ['footL', 'kneeL', 0, -0.4, 0],
  ['thighR', 'pelvis', 0.1, 0, 0], ['kneeR', 'thighR', 0, -0.42, 0], ['footR', 'kneeR', 0, -0.4, 0],
  ['armL', 'chest', -0.26, 0.48, 0], ['elbowL', 'armL', 0, -0.29, 0],
  ['armR', 'chest', 0.26, 0.48, 0], ['elbowR', 'armR', 0, -0.29, 0],
];
const BI = Object.fromEntries(BONES.map((b, i) => [b[0], i]));

// Rigid skinning: every vertex of a part follows exactly one bone.
function skinTo(g, i) {
  const n = g.attributes.position.count, idx = new Uint16Array(n * 4), w = new Float32Array(n * 4);
  for (let k = 0; k < n; k++) { idx[k * 4] = i; w[k * 4] = 1; }
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(idx, 4));
  g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(w, 4));
}

// Children are small, teens nearly grown.
export const ageScale = (a) => (a >= 4 ? 1 : a >= 2.5 ? 0.8 + (0.15 * (a - 2.5)) / 1.5 : 0.55 + (0.2 * Math.max(0, a - 0.5)) / 2);

function makeFigure(v) {
  const rng = mulberry32(Math.floor(v.look * 1e9));
  const skin = SKIN[Math.floor(rng() * SKIN.length)];
  const hair0 = HAIR[Math.floor(rng() * HAIR.length)];
  const hair = v.elder ? 0xc8c4bc : hair0; // elders go grey
  const tunic0 = v.female ? DRESSES[Math.floor(rng() * DRESSES.length)] : TUNICS[Math.floor(rng() * TUNICS.length)];
  const tunic = v.dress ?? tunic0; // a visitor's own colour (events.js)
  const long = v.female || v.robe; // a dress, or a monk's robe
  const hose = [0x4a3a2a, 0x3a3a3a, 0x5a4a3a, 0x6a5a4a][Math.floor(rng() * 4)];
  const P = MATS.plain;
  const root = new THREE.Group();
  // parts are modelled at their rest-pose position, then bound to the bone named in on()
  const body = geo((K) => {
    const on = (bone, fn) => { const n0 = K.parts.get(P)?.length || 0; fn(); for (const g of K.parts.get(P).slice(n0)) skinTo(g, BI[bone]); };
    on('pelvis', () => {
      if (v.robe) {
        K.cyl(P, 0.17, 0.34, 0.95, 8, 0, 0.82, 0, { color: tunic });
        K.cyl(P, 0.2, 0.21, 0.05, 8, 0, 1.02, 0, { color: 0xd8c8a0 }); // rope belt
      } else if (v.female) {
        K.cyl(P, 0.17, 0.34, 0.95, 8, 0, 0.82, 0, { color: tunic });
        K.box(P, 0.36, 0.3, 0.02, 0, 1.0, 0.19, { color: 0xe8e0d0, rx: -0.12 }); // apron
      } else {
        K.cyl(P, 0.245, 0.25, 0.09, 8, 0, 0.93, 0, { color: 0x3a2a1a }); // belt
        K.box(P, 0.08, 0.05, 0.04, 0.0, 0.93, 0.24, { color: 0xb09050 });
      }
    });
    on('chest', () => {
      if (long) K.cyl(P, 0.16, 0.18, 0.35, 8, 0, 1.36, 0, { color: tunic });
      else K.cyl(P, 0.18, 0.24, 0.62, 8, 0, 1.2, 0, { color: tunic });
    });
    on('head', () => {
      K.cyl(P, 0.06, 0.07, 0.1, 6, 0, 1.55, 0, { color: skin });
      K.ball(P, 0.13, 0, 1.7, 0, { color: skin, detail: 1 });
      K.ball(P, 0.025, 0.05, 1.71, 0.12, { color: 0x202020, detail: 0 });
      K.ball(P, 0.025, -0.05, 1.71, 0.12, { color: 0x202020, detail: 0 });
      const style = rng();
      if (v.robe || v.hood) { // a monk's cowl, or a visitor's hood (the robber's dark one, Robin's green)
        K.cone(P, 0.17, 0.32, 7, 0, 1.86, -0.03, { color: v.hood ?? tunic, rx: -0.35 });
        K.cyl(P, 0.22, 0.26, 0.12, 8, 0, 1.5, 0, { color: v.hood ?? tunic });
      } else if (v.kind === 'minstrel') {
        K.cyl(P, 0.15, 0.14, 0.12, 8, 0, 1.84, 0, { color: 0x2a6a3a }); // cap with a feather
        K.cone(P, 0.03, 0.4, 4, 0.1, 1.98, -0.12, { color: 0xf0e8d0, rz: -0.7 });
        K.ball(P, 0.135, 0, 1.74, -0.02, { color: hair, detail: 1, sy: 0.9 });
      } else if (v.female) {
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
    const legC = long ? 0x5a4a3a : hose;
    for (const [s, side] of [[-1, 'L'], [1, 'R']]) {
      // segments overlap slightly so bent joints show no gap
      on('thigh' + side, () => K.box(P, 0.12, 0.44, 0.12, s * 0.1, 0.64, 0, { color: legC }));
      on('knee' + side, () => K.box(P, 0.11, 0.44, 0.11, s * 0.1, 0.26, 0, { color: legC }));
      on('foot' + side, () => K.ball(P, 0.0744, s * 0.1, 0.04, 0.04, { color: 0x3a2818, detail: 0, sz: 1.6 }));
      on('arm' + side, () => K.box(P, 0.1, 0.31, 0.1, s * 0.26, 1.29, 0, { color: tunic }));
      on('elbow' + side, () => {
        K.box(P, 0.09, 0.31, 0.09, s * 0.26, 1.01, 0, { color: tunic });
        K.ball(P, 0.062, s * 0.26, 0.86, 0, { color: skin, detail: 0 });
      });
    }
  });
  const bones = BONES.map(([, , x, y, z]) => { const b = new THREE.Bone(); b.position.set(x, y, z); return b; });
  BONES.forEach(([, p], i) => (p ? bones[BI[p]] : root).add(bones[i]));
  root.updateMatrixWorld(true);
  const mesh = new THREE.SkinnedMesh(body, BODY);
  mesh.castShadow = true; // one caster per villager, as before (torso cast, limbs did not)
  mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 1, 0), 1.7); // posed limbs reach past the rest pose
  root.add(mesh);
  mesh.bind(new THREE.Skeleton(bones));
  const f = Object.fromEntries(BONES.map((b, i) => [b[0], bones[i]]));
  const hand = new THREE.Group();
  hand.position.set(0, -0.29, 0.02);
  f.elbowR.add(hand);
  const back = new THREE.Group(), front = new THREE.Group();
  front.position.set(0, 0.66, 0); // front loads hang 0.62 below this, at hand height
  f.chest.add(back, front);
  const phase = rng() * 6;
  const vary = { cad: 0.9 + rng() * 0.2, stride: 0.9 + rng() * 0.2, arm: 0.8 + rng() * 0.4, lean: rng() * 0.06 - 0.01 + (v.elder ? 0.2 : 0) }; // elders stoop
  return { ...f, elder: !!v.elder, body: mesh, root, hand, back, front, phase, vary, seed: rng() * 100, sp: 0, tgt: {}, pose: null, key: '', ease: 1, tool: null, load: null, toolObj: null, loadObj: null, last: [v.x, v.z] };
}

// ------------- tools and loads (shared geometry) -------------
let TOOLS = null, LOADS = null;
const FRONT = new Set(['stone', 'ore', 'fish', 'meat', 'loaves', 'basket', 'lute', 'hen', 'bucket']); // loads held in both hands at hip height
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
    torch: () => g((K) => { K.cyl(P, 0.025, 0.03, 0.8, 5, 0, 0.3, 0.05, { color: 0x6a4a2a }); K.cone(P, 0.08, 0.28, 5, 0, 0.82, 0.05, { color: 0xffa030 }); }),
  };
  LOADS = {
    log: () => g((K) => K.cyl(P, 0.16, 0.18, 2.2, 7, 0, 0.12, 0, { rx: Math.PI / 2, ry: 0.2, color: 0x8a6a4a })),
    planks: () => g((K) => { for (let i = 0; i < 3; i++) K.box(P, 0.24, 0.05, 2.0, 0, 0.1 + i * 0.055, 0.1, { color: 0xd8b890 }); }),
    stone: () => g((K) => K.box(P, 0.4, 0.3, 0.3, 0, -0.62, 0.38, { color: 0x9a958c })),
    ore: () => g((K) => K.ball(P, 0.22, 0, -0.6, 0.38, { color: 0x5a4a4a, detail: 0 })),
    fish: () => g((K) => { K.cyl(P, 0.2, 0.17, 0.28, 8, 0, -0.62, 0.36, { color: 0x9a7a50 }); for (let i = 0; i < 3; i++) K.ball(P, 0.06, -0.08 + i * 0.08, -0.45, 0.36, { color: 0xa0b0b8, sz: 2.5, detail: 0 }); }),
    sack: () => g((K) => K.ball(P, 0.28, 0, -0.05, -0.28, { color: 0xc8b088, sy: 1.2, detail: 1 })),
    carcass: () => g((K) => { K.ball(P, 0.3, 0, 0.12, 0, { sx: 2.4, color: 0x8a5a3a, detail: 1 }); K.ball(P, 0.12, 0.75, 0.15, 0, { color: 0x7a4a2a, detail: 0 }); }),
    meat: () => g((K) => { K.box(P, 0.5, 0.06, 0.34, 0, -0.66, 0.36, { color: 0xa08060 }); for (let i = 0; i < 3; i++) K.ball(P, 0.1, -0.14 + i * 0.14, -0.58, 0.36, { sx: 1.4, color: i === 1 ? 0xe8d0c0 : 0xa83a32, detail: 0 }); }),
    loaves: () => g((K) => { K.cyl(P, 0.24, 0.18, 0.16, 8, 0, -0.66, 0.36, { color: 0x9a7a50 }); for (let i = 0; i < 3; i++) K.ball(P, 0.1, -0.12 + i * 0.12, -0.54, 0.36, { sz: 1.5, color: 0xc88a40, detail: 1 }); }),
    hen: () => g((K) => { K.ball(P, 0.15, 0, -0.55, 0.38, { sz: 1.3, color: 0xa0582a, detail: 1 }); K.ball(P, 0.08, 0, -0.42, 0.52, { color: 0xa0582a, detail: 1 }); K.box(P, 0.03, 0.06, 0.07, 0, -0.33, 0.52, { color: 0xc02020 }); }), // clutched to the chest
    basket: () => g((K) => { K.cyl(P, 0.2, 0.15, 0.22, 8, 0, -0.64, 0.36, { color: 0xb09060 }); K.cyl(P, 0.012, 0.012, 0.42, 3, 0, -0.42, 0.36, { rz: Math.PI / 2, color: 0x8a6a4a }); K.ball(P, 0.09, 0.05, -0.52, 0.36, { color: 0xc88a40, detail: 0 }); K.ball(P, 0.08, -0.07, -0.52, 0.38, { color: 0xa83a32, detail: 0 }); }),
    hides: () => g((K) => K.cyl(P, 0.15, 0.15, 1.1, 7, 0, 0.12, 0, { rx: Math.PI / 2, ry: 0.2, color: 0x7a5236 })),
    cloth: () => g((K) => { K.cyl(P, 0.13, 0.13, 1.2, 8, 0, 0.12, 0, { rx: Math.PI / 2, ry: 0.2, color: 0xe8dcc0 }); K.cyl(P, 0.135, 0.135, 0.1, 8, 0, 0.12, 0.2, { rx: Math.PI / 2, ry: 0.2, color: 0x4a6a9a }); }),
    lute: () => g((K) => {
      K.ball(P, 0.19, 0.06, -0.5, 0.3, { sz: 0.45, color: 0xa86a32, detail: 1 });
      K.ball(P, 0.04, 0.06, -0.5, 0.36, { color: 0x3a2414, detail: 0 }); // sound hole
      K.box(P, 0.05, 0.5, 0.03, -0.16, -0.3, 0.3, { rz: 1.0, color: 0x6a4424 }); // neck
      K.box(P, 0.07, 0.12, 0.04, -0.38, -0.15, 0.3, { rz: 1.4, color: 0x4a2c18 }); // pegbox
    }),
    bucket: () => g((K) => { K.cyl(P, 0.16, 0.12, 0.26, 8, 0, -0.66, 0.38, { color: 0x8a6a44 }); K.cyl(P, 0.165, 0.165, 0.03, 8, 0, -0.58, 0.38, { color: 0x404040 }); }),
    keg: () => g((K) => { K.cyl(P, 0.22, 0.19, 0.48, 9, 0, -0.05, -0.28, { color: 0xa07850 }); for (const y of [-0.2, 0.1]) K.cyl(P, 0.225, 0.225, 0.04, 9, 0, y, -0.28, { color: 0x404040 }); }),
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
  const g = geo((K) => {
    const r = s.young ? 0.22 : 0.34;
    for (let i = 0; i < 5; i++) K.ball(P, r, (i % 2 - 0.5) * r * 0.6, 0.6 + (i % 3) * 0.05, (i - 2) * r * 0.35, { color: 0xf0ece0, detail: 1 });
    K.ball(P, r * 0.45, 0, 0.66, r * 1.35, { sz: 1.3, color: 0x2a2420, detail: 1 });
    for (const [x, z] of [[-0.12, 0.18], [0.12, 0.18], [-0.12, -0.18], [0.12, -0.18]]) K.box(P, 0.06, 0.45, 0.06, x * (s.young ? 0.7 : 1), 0.22, z * (s.young ? 0.7 : 1), { color: 0x2a2420 });
  });
  return animal(g);
}

function animal(g, scale = 1) {
  const root = new THREE.Group();
  const m = new THREE.Mesh(g, BODY);
  m.castShadow = true;
  m.scale.setScalar(scale);
  root.add(m);
  return { root, body: m, phase: Math.random() * 6 };
}

const HEN_COLS = [0xf4efe4, 0xa0582a, 0x2a2622, 0xc88a48];
function makeHen(s) {
  const P = MATS.plain, col = HEN_COLS[s.id % HEN_COLS.length];
  return animal(geo((K) => {
    K.ball(P, 0.16, 0, 0.3, 0, { sz: 1.3, color: col, detail: 1 });
    K.ball(P, 0.09, 0, 0.46, 0.15, { color: col, detail: 1 });
    K.box(P, 0.03, 0.07, 0.08, 0, 0.56, 0.15, { color: 0xc02020 }); // comb
    K.cone(P, 0.025, 0.07, 4, 0, 0.45, 0.25, { rx: Math.PI / 2, color: 0xe0a030 }); // beak
    K.box(P, 0.1, 0.12, 0.05, 0, 0.38, -0.2, { rx: -0.6, color: col }); // tail
    for (const x of [-0.05, 0.05]) K.box(P, 0.02, 0.16, 0.02, x, 0.08, 0, { color: 0xe0a030 });
  }), s.young ? 0.6 : 1);
}

function makePig(s) {
  const P = MATS.plain, pink = 0xe8a8a0;
  return animal(geo((K) => {
    K.ball(P, 0.3, 0, 0.42, 0, { sz: 1.6, sy: 0.9, color: pink, detail: 1 });
    K.ball(P, 0.17, 0, 0.46, 0.45, { color: pink, detail: 1 });
    K.cyl(P, 0.08, 0.09, 0.1, 8, 0, 0.42, 0.62, { rx: Math.PI / 2, color: 0xd88880 }); // snout
    for (const x of [-0.1, 0.1]) K.cone(P, 0.06, 0.12, 4, x, 0.62, 0.42, { rx: 0.4, color: pink }); // ears
    for (const [x, z] of [[-0.13, 0.22], [0.13, 0.22], [-0.13, -0.22], [0.13, -0.22]]) K.box(P, 0.08, 0.2, 0.08, x, 0.1, z, { color: 0xd89890 });
  }), s.young ? 0.55 : 1);
}

const COW_SCALE = 1.15; // shoulder ~1.45 m: clearly bigger than sheep and pigs, about a horse's height
function makeCow(s) {
  const P = MATS.plain, base = s.id % 2 ? 0xf0ece4 : 0x8a5a3a, spot = s.id % 2 ? 0x2a2420 : 0xf0ece4;
  return animal(geo((K) => {
    K.box(P, 0.62, 0.6, 1.3, 0, 0.95, 0, { color: base });
    K.box(P, 0.64, 0.3, 0.4, 0, 1.05, 0.15, { color: spot });
    K.box(P, 0.64, 0.25, 0.3, 0, 0.9, -0.4, { color: spot });
    K.box(P, 0.36, 0.38, 0.42, 0, 1.05, 0.82, { rx: 0.3, color: base }); // head
    K.box(P, 0.3, 0.2, 0.12, 0, 0.92, 1.03, { rx: 0.3, color: 0xe0b0a0 }); // muzzle
    for (const x of [-1, 1]) K.cone(P, 0.04, 0.2, 4, x * 0.2, 1.3, 0.78, { rz: -x * 1.0, color: 0xe8e0c8 }); // horns
    K.ball(P, 0.12, 0, 0.62, -0.25, { color: 0xe8b0a8, detail: 0 }); // udder
    for (const [x, z] of [[-0.22, 0.5], [0.22, 0.5], [-0.22, -0.5], [0.22, -0.5]]) K.box(P, 0.13, 0.66, 0.13, x, 0.33, z, { color: base });
    K.box(P, 0.05, 0.6, 0.05, 0, 0.85, -0.68, { rx: 0.15, color: base }); // tail
  }), (s.young ? 0.55 : 1) * COW_SCALE);
}
// Horse: legs swing on their own hinges (walk in the paddock, faster gait under a rider); the saddle shows while it is
// out, a tethering post while it waits at a work spot.
const HORSE_COLS = [0x9a5a30, 0x7a4626, 0xb0703a, 0x8a5032, 0xa86a40]; // chestnut and bay shades; mane and tail darker
export const SADDLE = 1.5; // rider's pelvis height above the ground
const CART_SEAT = 1.12, WHEEL_R = 0.55; // carter's pelvis height on the cart bench; cart wheel radius
function makeHorse(s) {
  const P = MATS.plain, col = HORSE_COLS[s.id % HORSE_COLS.length], dark = 0x2a2018;
  const r = animal(geo((K) => {
    K.box(P, 0.5, 0.55, 1.5, 0, 1.2, 0, { color: col });
    K.box(P, 0.3, 0.75, 0.35, 0, 1.6, 0.75, { rx: -0.5, color: col }); // neck
    K.box(P, 0.24, 0.26, 0.6, 0, 1.95, 1.05, { rx: 0.5, color: col }); // head
    K.box(P, 0.06, 0.6, 0.3, 0, 1.75, 0.65, { rx: -0.5, color: dark }); // mane
    for (const x of [-0.07, 0.07]) K.cone(P, 0.04, 0.14, 4, x, 2.2, 0.88, { color: col });
    K.box(P, 0.1, 0.7, 0.12, 0, 1.0, -0.82, { rx: 0.25, color: dark }); // tail
  }), s.young ? 0.6 : 1);
  const legG = geo((K) => K.box(P, 0.12, 0.95, 0.12, 0, -0.47, 0, { color: col }));
  r.legs = [];
  for (const [x, z] of [[-0.16, 0.6], [0.16, 0.6], [-0.16, -0.6], [0.16, -0.6]]) {
    const L = new THREE.Group();
    L.position.set(x, 0.95, z);
    L.add(new THREE.Mesh(legG, BODY));
    r.body.add(L);
    r.legs.push(L);
  }
  r.saddle = new THREE.Mesh(geo((K) => {
    K.box(P, 0.56, 0.1, 0.55, 0, 1.5, 0.05, { color: 0x5a3020 });
    K.box(P, 0.6, 0.02, 0.7, 0, 1.46, 0.05, { color: 0xa83a32 }); // saddle cloth
  }), BODY);
  r.tether = new THREE.Mesh(geo((K) => {
    K.cyl(P, 0.06, 0.07, 1.1, 5, 0, 0.55, 1.7, { color: 0x8a6a4a });
    K.cyl(P, 0.012, 0.012, 0.8, 3, 0, 1.3, 1.35, { rx: 1.0, color: 0xc0b090 }); // rope to the halter
  }), BODY);
  r.body.add(r.saddle, r.tether);
  if (!s.young) r.cart = makeCart(r);
  return r;
}

// A two-wheeled cart behind a horse (shafts to its shoulders, the carter's bench at the front, villagers.js AHEAD.cart
// 1.9 m back), shown while the horse is out with it (trade.js); sacks and crates on the bed while it carries goods.
function makeCart(r) {
  const P = MATS.plain, wood = 0x9a7a54, dark = 0x6a5040;
  const cart = new THREE.Group();
  cart.add(new THREE.Mesh(geo((K) => {
    for (const x of [-0.42, 0.42]) K.box(P, 0.07, 0.07, 2.7, x, 0.98, -0.8, { rx: 0.05, color: dark }); // shafts
    K.box(P, 1.4, 0.1, 1.9, 0, 0.78, -3.0, { color: wood }); // bed
    for (const x of [-0.7, 0.7]) K.box(P, 0.06, 0.32, 1.9, x, 0.98, -3.0, { color: 0x8a6a48 }); // side boards
    K.box(P, 1.4, 0.32, 0.06, 0, 0.98, -3.95, { color: 0x8a6a48 }); // tailboard
    K.box(P, 1.3, 0.08, 0.38, 0, 1.02, -1.98, { color: dark }); // bench
    for (const x of [-0.5, 0.5]) K.box(P, 0.08, 0.3, 0.08, x, 0.86, -1.98, { color: dark });
    K.box(P, 1.5, 0.06, 0.06, 0, 0.55, -3.0, { color: dark }); // axle
  }), BODY));
  r.wheels = [-0.82, 0.82].map((x) => {
    const w = new THREE.Mesh(geo((K) => {
      K.cyl(P, WHEEL_R, WHEEL_R, 0.07, 12, 0, 0, 0, { rz: Math.PI / 2, color: dark });
      for (let i = 0; i < 3; i++) K.box(P, 0.05, WHEEL_R * 1.9, 0.05, 0, 0, 0, { rx: (i * Math.PI) / 3, color: 0xb09070 }); // spokes
    }), BODY);
    w.position.set(x, WHEEL_R, -3.0);
    cart.add(w);
    return w;
  });
  r.goods = new THREE.Mesh(geo((K) => {
    for (const [x, z] of [[-0.35, -2.5], [0.3, -2.7], [-0.25, -3.5]]) K.ball(P, 0.3, x, 1.08, z, { sy: 0.8, color: 0xc8b088, detail: 1 }); // sacks
    for (const [x, z] of [[0.3, -3.4], [0.05, -3.0]]) K.box(P, 0.5, 0.42, 0.5, x, 1.05, z, { color: 0x9a7a50 }); // crates
  }), BODY);
  cart.add(r.goods);
  cart.traverse((o) => { o.castShadow = true; });
  r.body.add(cart);
  return cart;
}

// Ox: a heavy grey beast with a yoke, grey so it never reads as a (white or brown) cow; the plough behind it shows while it is at the plough (it walks 2.4 ahead of the farmer).
function makeOx(s) {
  const P = MATS.plain, base = s.id % 2 ? 0x6e6a64 : 0x8c8780;
  const r = animal(geo((K) => {
    K.box(P, 0.75, 0.75, 1.5, 0, 1.05, 0, { color: base });
    K.box(P, 0.42, 0.45, 0.48, 0, 1.15, 0.95, { rx: 0.3, color: base }); // head
    K.box(P, 0.34, 0.22, 0.14, 0, 1.0, 1.18, { rx: 0.3, color: 0x2e2c2a }); // muzzle
    for (const x of [-1, 1]) K.cone(P, 0.05, 0.4, 4, x * 0.32, 1.42, 0.9, { rz: -x * 1.3, color: 0xe8e0c8 }); // horns
    for (const [x, z] of [[-0.26, 0.55], [0.26, 0.55], [-0.26, -0.55], [0.26, -0.55]]) K.box(P, 0.16, 0.7, 0.16, x, 0.35, z, { color: base });
    K.box(P, 0.05, 0.65, 0.05, 0, 0.9, -0.78, { rx: 0.15, color: base }); // tail
    K.box(P, 1.1, 0.12, 0.14, 0, 1.5, 0.62, { color: 0x8a6a4a }); // yoke
  }));
  r.plough = new THREE.Mesh(geo((K) => {
    const wood = { color: 0x8a6a4a };
    for (const x of [-0.38, 0.38]) K.box(P, 0.06, 0.06, 2.0, x, 1.0, -0.4, { rx: 0.25, ...wood }); // traces from the yoke
    K.box(P, 0.12, 0.12, 1.0, 0, 0.45, -1.7, { rx: 0.2, ...wood }); // beam
    K.box(P, 0.08, 0.3, 0.5, 0, 0.12, -1.95, { rx: -0.5, color: 0x606060 }); // share
    for (const x of [-0.18, 0.18]) K.box(P, 0.05, 0.05, 0.9, x, 0.55, -2.15, { rx: -0.9, ...wood }); // handles back to the farmer
  }), BODY);
  r.body.add(r.plough);
  return r;
}
// Wolf (events.js): lean, grey-brown, long snout, pricked ears and a low brush of a tail.
function makeWolf() {
  const P = MATS.plain, fur = 0x6a6258, dark = 0x3a342e;
  return animal(geo((K) => {
    K.box(P, 0.32, 0.36, 1.0, 0, 0.66, 0, { color: fur });
    K.box(P, 0.28, 0.3, 0.32, 0, 0.82, 0.6, { rx: -0.2, color: fur }); // head
    K.box(P, 0.14, 0.13, 0.28, 0, 0.74, 0.86, { color: dark }); // snout
    for (const x of [-0.08, 0.08]) K.cone(P, 0.05, 0.14, 4, x, 1.02, 0.56, { color: dark });
    K.box(P, 0.1, 0.1, 0.55, 0, 0.6, -0.68, { rx: 0.6, color: dark }); // tail
    for (const [x, z] of [[-0.1, 0.36], [0.1, 0.36], [-0.1, -0.36], [0.1, -0.36]]) K.box(P, 0.08, 0.5, 0.08, x, 0.25, z, { color: fur });
  }));
}
const MAKE = { sheep: makeSheep, hen: makeHen, pig: makePig, cow: makeCow, horse: makeHorse, ox: makeOx, wolf: makeWolf };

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

// A cog, the harbor's trade ship (sim/trade.js): a closed clinker hull (four strakes a side, each lapped outside the
// one below) whose sheer rises to a raised, tapered bow and stern, a deck, a castle at the stern, one mast and yard,
// and a square sail that hangs from the yard and is scaled up to set it (furled in port). Two draw calls (one in the
// shadow pass). Bow along +z.
const SHIP_DECK = 1.25, YARD_Y = 10.5;
const HULL_Z = [-6.2, 7.8], HULL_B = 2.05; // stern and stem post at the sheer, half beam
const HULL_RAKE = 0.8; // the keel's length over the sheer's: stem and sternpost lean out as they rise
const ROW_H = [0, 0.16, 0.42, 0.7, 1], ROW_W = [0, 0.72, 0.94, 1, 1.03]; // a section's rows: height and width fractions
// Station t (0 stern .. 1 bow): keel and sheer heights (both curve up to the ends) and half beam (0 at the posts).
function hullStation(t) {
  const u = 2 * t - 1;
  return { u, lo: -0.5 + 1.1 * Math.abs(u) ** 3, hi: 2.1 + 1.5 * u * u + 0.3 * Math.max(0, u) ** 2, w: HULL_B * Math.max(0, 1 - Math.abs(u) ** 1.9) ** 0.8 };
}
// z at station st, f of the way up from keel to sheer
const hullZ = (st, f) => (HULL_Z[0] + HULL_Z[1]) / 2 + (st.u * (HULL_Z[1] - HULL_Z[0]) / 2) * (HULL_RAKE + (1 - HULL_RAKE) * f);
function hullRow(st, j, side, lap = 0) {
  return [side * (st.w * ROW_W[j] + (j ? lap : 0)), st.lo + (st.hi - st.lo) * ROW_H[j], hullZ(st, ROW_H[j])];
}
// Triangles of quads a-b-c-d, wound to face along hint (an outward direction).
function quads(out, list) {
  for (const [a, b, c, d, hint] of list) {
    const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    const tris = n[0] * hint[0] + n[1] * hint[1] + n[2] * hint[2] >= 0 ? [a, b, c, a, c, d] : [a, c, b, a, d, c];
    for (const p of tris) out.push(...p);
  }
}
function shipGeo(pos) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  const uv = [];
  for (let i = 0; i < pos.length; i += 3) uv.push(pos[i + 2] / 1.5, pos[i + 1] / 1.5);
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return g;
}
function makeShip() {
  const K = new Kit(), P = MATS.planks, S = 14;
  const st = Array.from({ length: S + 1 }, (_, i) => hullStation(i / S));
  // each strake outside (lapped 5 cm over the one below) and inside (5% in, meeting the outside at the sheer)
  for (let j = 0; j < 4; j++) {
    const outer = [], inner = [];
    for (let i = 0; i < S; i++)
      for (const side of [-1, 1]) {
        const [p, q] = [st[i], st[i + 1]];
        const a = hullRow(p, j, side, 0.05), b = hullRow(q, j, side, 0.05), c = hullRow(q, j + 1, side), d = hullRow(p, j + 1, side);
        const hint = [side, (a[1] + c[1]) / 2 - 1.4, 0];
        quads(outer, [[a, b, c, d, hint]]);
        if (j) quads(outer, [[a, b, hullRow(q, j, side), hullRow(p, j, side), [side, -1, 0]]]); // the lap's lower lip
        const inset = (r, k) => (k === 4 ? r : [r[0] * 0.95, r[1] + 0.04, r[2]]);
        // inner rows unlapped, so each inner strake meets the one below (lapped rows left a see-through seam)
        quads(inner, [[inset(hullRow(p, j, side), j), inset(hullRow(q, j, side), j), inset(c, j + 1), inset(d, j + 1), hint.map((h) => -h)]]);
      }
    K.add(P, shipGeo(outer), j % 2 ? 0xb08a62 : 0x9a7450);
    K.add(P, shipGeo(inner), 0x8a6848);
  }
  // deck: across the hull at deck height
  const deck = [];
  const deckF = (p) => (SHIP_DECK - p.lo) / (p.hi - p.lo);
  const halfAt = (p) => {
    const f = deckF(p);
    let j = 0;
    while (j < 3 && ROW_H[j + 1] < f) j++;
    const k = Math.min(1, Math.max(0, (f - ROW_H[j]) / (ROW_H[j + 1] - ROW_H[j])));
    return p.w * (ROW_W[j] + (ROW_W[j + 1] - ROW_W[j]) * k) * 0.95;
  };
  for (let i = 0; i < S; i++) {
    const [p, q] = [st[i], st[i + 1]], wp = halfAt(p), wq = halfAt(q), zp = hullZ(p, deckF(p)), zq = hullZ(q, deckF(q));
    quads(deck, [[[-wp, SHIP_DECK, zp], [wp, SHIP_DECK, zp], [wq, SHIP_DECK, zq], [-wq, SHIP_DECK, zq], [0, 1, 0]]]);
  }
  K.add(P, shipGeo(deck), 0xb09070);
  // stern castle overhanging the sternpost (clear of the helmsman at -3.2, sim/villagers.js), with its rails
  const cw = halfAt(hullStation(0.14)) * 2 - 0.1;
  K.box(P, cw, 1.6, 1.6, 0, SHIP_DECK + 0.8, -4.4, { color: 0xb08a64, ts: 1.5 });
  for (const s of [-1, 1]) K.box(P, 0.1, 0.6, 1.6, s * (cw / 2 - 0.05), SHIP_DECK + 1.9, -4.4, { color: 0x6a4a34, ts: 1 });
  K.box(P, cw, 0.6, 0.1, 0, SHIP_DECK + 1.9, -5.15, { color: 0x6a4a34, ts: 1 });
  K.cyl(P, 0.14, 0.2, YARD_Y + 0.8, 8, 0, (YARD_Y + 0.8) / 2 + 0.3, 0.6, { color: 0x6a5040 }); // mast
  K.cyl(P, 0.09, 0.09, 7.4, 6, 0, YARD_Y, 0.75, { rz: Math.PI / 2, color: 0x6a5040 }); // yard
  for (let i = 0; i < 3; i++) K.box(P, 0.7, 0.5, 0.7, -0.8 + i * 0.8, SHIP_DECK + 0.25, 1.8 - (i % 2) * 0.8, { color: 0x9a7a50, ts: 1 }); // cargo
  const root = new THREE.Group();
  root.add(K.build());
  const SK = new Kit();
  SK.box(MATS.fabric, 6.8, 6.2, 0.06, 0, -3.1, 0, { color: 0xe8dcc0 });
  SK.box(MATS.fabric, 6.82, 1.2, 0.07, 0, -3.1, 0, { color: 0x9a3a2a }); // a red band
  const sail = SK.build();
  sail.children[0].castShadow = false; // keeps the ship to one shadow-pass call
  sail.position.set(0, YARD_Y - 0.1, 0.9);
  root.add(sail);
  return { root, sail };
}

// ------------- villager poses -------------
// A pose is a flat set of joint targets. Leg and torso angles are relative to vertical (pose() splits
// the hip hinge out); arm angles are relative to the chest; tp = tool pitch relative to the chest.
const NEUTRAL = {
  hy: 0, hr: 0, px: 0, sit: 0, br: 0, cx: 0, cy: 0, cr: 0, nx: 0, ny: 0,
  tl: 0, tr: 0, tlz: -0.03, trz: 0.03, kl: 0.05, kr: 0.05, fl: 0, fr: 0,
  al: 0.04, ar: 0.04, alz: -0.1, arz: 0.1, el: -0.2, er: -0.2, tp: 0,
};
const smooth = (x) => x * x * (3 - 2 * x);
const wrap = (a) => a - Math.PI * 2 * Math.round(a / (Math.PI * 2));
const hash = (n) => { const s = Math.sin(n * 127.1) * 43758.5453; return s - Math.floor(s); };
// swing knee flex (peaks early swing, straight at heel strike) plus a small loading flex after it
const knee = (q, A) => (0.3 + 1.4 * A) * Math.max(0, Math.cos(q + 0.3)) + 0.12 * Math.max(0, Math.sin(2 * q - Math.PI));
// toe up at heel strike, toe down at push-off
const roll = (s) => -0.25 * Math.max(0, s) ** 3 + 0.45 * Math.max(0, -s) ** 3;
const ext = (t, k, z) => Math.cos(z) * (0.42 * Math.cos(t) + 0.4 * Math.cos(t + k)); // hip-to-ankle height

function gait(T, q, A, arm, sp) {
  const s = Math.sin(q), c = Math.cos(q);
  T.tl = -A * s; T.tr = A * s;
  T.kl = knee(q, A); T.kr = knee(q + Math.PI, A);
  T.fl = roll(s); T.fr = roll(-s);
  T.hy = 0.3 * A * s; T.cy = -1.3 * T.hy; // shoulders counter-rotate against the hips
  T.hr = 0.1 * A * c; T.cr = -0.6 * T.hr; T.px = 0.06 * A * c; // weight over the stance leg
  T.cx += 0.04 + 0.03 * sp;
  T.al = 0.9 * A * arm * s; T.ar = -T.al;
  T.el = -0.25 - 0.6 * Math.max(0, -T.al); T.er = -0.25 - 0.6 * Math.max(0, -T.ar);
  T.nx = -0.05;
}

function idle(T, t, seed) {
  const w = Math.sin(t * 0.35 + seed), b = Math.sin(t * 1.7);
  T.br = b; T.px = 0.035 * w; T.hr = 0.05 * w; T.cr = -0.03 * w;
  T.kl = 0.05 + 0.18 * Math.max(0, w); T.kr = 0.05 + 0.18 * Math.max(0, -w);
  T.tl = -0.06 * Math.max(0, w); T.tr = -0.06 * Math.max(0, -w);
  T.al = T.ar = 0.03 * b;
  const h = hash(Math.floor(t / 2.7 + seed)); // occasional glance, held for a few seconds
  T.ny = h > 0.55 ? (h - 0.775) * 3 : 0; T.nx = 0.04 * Math.sin(t * 0.5 + seed);
}

function carryPose(T, load) {
  T.kl += 0.08; T.kr += 0.08;
  if (load === 'log' || load === 'planks' || load === 'hides' || load === 'cloth') { T.ar = -2.6; T.arz = 0.2; T.er = -1.2; T.al *= 0.5; T.cr += 0.1; T.cx += 0.06; }
  else if (FRONT.has(load)) { T.al = T.ar = -0.4; T.alz = 0.25; T.arz = -0.25; T.el = T.er = -0.8; T.cx -= 0.08; T.nx += 0.1; }
  else if (load === 'sack' || load === 'keg') { T.al = T.ar = -2.2; T.alz = -0.15; T.arz = 0.15; T.el = T.er = -1.7; T.cx += 0.15; }
  else if (load === 'carcass') { T.al = T.ar = -2.3; T.alz = -0.35; T.arz = 0.35; T.el = T.er = -1.1; T.cx += 0.12; }
}

function pose(f, P) {
  const hx = P.cx * 0.4; // the pelvis takes part of any lean (hip hinge); legs compensate below
  const stand = 0.04 + Math.max(ext(P.tl, P.kl, P.tlz), ext(P.tr, P.kr, P.trz)); // stance foot stays on the ground
  f.pelvis.position.set(P.px, stand + (0.31 - stand) * P.sit, 0);
  f.pelvis.rotation.set(hx, P.hy, P.hr);
  f.chest.position.y = 0.1 + P.br * 0.008;
  f.chest.rotation.set(P.cx - hx - P.br * 0.015, P.cy, P.cr);
  f.head.rotation.set(P.nx - P.cx * 0.5, P.ny, -P.cr * 0.6);
  f.thighL.rotation.set(P.tl - hx, 0, P.tlz); f.thighR.rotation.set(P.tr - hx, 0, P.trz);
  f.kneeL.rotation.x = P.kl; f.kneeR.rotation.x = P.kr;
  f.footL.rotation.x = P.fl - P.tl - P.kl; f.footR.rotation.x = P.fr - P.tr - P.kr;
  f.armL.rotation.set(P.al, 0, P.alz); f.armR.rotation.set(P.ar, 0, P.arz);
  f.elbowL.rotation.x = P.el; f.elbowR.rotation.x = P.er;
  f.hand.rotation.x = P.tp - P.ar - P.er;
}

// where back loads sit on the chest bone (log/planks on the right shoulder, carcass across the shoulders)
const BACK = { log: [0.34, 0.5, 0], planks: [0.32, 0.5, 0], hides: [0.32, 0.5, 0], cloth: [0.32, 0.5, 0], carcass: [0, 0.52, -0.3] };

class VillageFolk {
  constructor(scene, sim) {
    this.scene = scene;
    this.sim = sim;
    initProps();
    this.figs = new Map();
    this.deer = new Map();
    this.stock = new Map();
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
    else if (FRONT.has(name)) f.front.add(o);
    else { f.back.add(o); f.back.position.fromArray(BACK[name] || [0, 0.49, 0]); }
  }

  animate(f, v, dt, moving, speed) {
    const t = v.animT, T = f.tgt, V = f.vary;
    const carry = v.load && (moving || v.anim === 'walk' || v.anim === 'idle');
    f.sp += (speed - f.sp) * (1 - Math.exp(-4 * dt));
    const sp = f.sp;
    // heavier load: shorter, slower stride
    const A = Math.min(0.7, 0.2 + 0.3 * sp) * V.stride * (carry ? 0.75 : 1);
    if (moving) f.phase += dt * (3.6 + 1.8 * sp) * V.cad * (carry ? 0.85 : 1);
    const s = Math.sin(f.phase);
    Object.assign(T, NEUTRAL);
    T.cx = 0.03 + V.lean;
    if (moving) gait(T, f.phase, A, V.arm, sp);
    else idle(T, t, f.seed);
    switch (v.mount?.out === 'ride' ? 'ride' : v.mount?.out === 'cart' ? 'drive' : v.anim) {
      case 'chop': case 'pick': {
        // u: 0 = impact, 1 = wound up overhead; slow wind-up, fast strike, held follow-through
        const c = (t * 1.1) % 1;
        const u = c < 0.55 ? smooth(c / 0.55) : c < 0.68 ? 1 - smooth((c - 0.55) / 0.13) : 0;
        const dip = c >= 0.6 && c < 0.9 ? Math.sin(((c - 0.6) / 0.3) * Math.PI) : 0;
        T.al = T.ar = -0.6 - 2.1 * u; T.el = T.er = -0.15 - 0.55 * u; T.alz = 0.25; T.arz = -0.25;
        T.tp = 0.6 - 3.9 * u;
        T.cx = 0.35 - 0.5 * u + 0.1 * dip; T.cy = 0.2 * u - 0.05; T.nx = 0.25 * (1 - u);
        T.tl = -0.25 - 0.3 * dip; T.tr = 0.2 - 0.2 * dip; T.kl = 0.2 + 0.7 * dip; T.kr = 0.1 + 0.5 * dip;
        T.tlz = -0.12; T.trz = 0.12;
        break;
      }
      case 'hammer': {
        const c = (t * 1.8) % 1;
        const u = c < 0.6 ? smooth(c / 0.6) : c < 0.75 ? 1 - smooth((c - 0.6) / 0.15) : 0;
        T.ar = -0.9 - 0.3 * u; T.er = -0.4 - 1.6 * u; T.arz = 0.15; T.tp = 0.5 - 3.1 * u; // forearm drives the blow
        T.al = -0.7; T.el = -0.9; T.alz = 0.2;
        T.cx = 0.3 - 0.05 * u; T.cy = -0.15 + 0.1 * u; T.nx = 0.35;
        T.tl = -0.15; T.tr = 0.1; T.kl = T.kr = 0.15 + 0.1 * (1 - u); T.tlz = -0.1; T.trz = 0.1;
        break;
      }
      case 'saw': {
        const c = Math.sin(t * 6); // +1 = push stroke
        T.ar = -0.7 - 0.35 * c; T.er = -1.3 + 0.7 * c; T.tp = 0.25;
        T.al = -0.8; T.el = -0.5; T.alz = 0.15;
        T.cx = 0.35 + 0.08 * c; T.cy = -0.25 + 0.12 * c; T.hy = -0.1; T.nx = 0.4;
        T.tl = -0.35; T.kl = 0.45; T.tr = 0.25; T.kr = 0.1 + 0.1 * c;
        break;
      }
      case 'hoe':
        if (!moving) {
          const c = Math.sin(t * 3);
          T.al = T.ar = -0.9 + c * 0.6; T.el = T.er = -0.5 + 0.3 * c; T.alz = 0.2; T.arz = -0.2; T.tp = 0.1 + 0.7 * c;
          T.cx = 0.3 + 0.12 * c; T.nx = 0.3; T.tl = -0.2; T.tr = 0.1; T.kl = T.kr = 0.2 + 0.15 * Math.max(0, c);
        } else { T.al = T.ar = -0.7 + s * 0.3; T.el = T.er = -0.4; T.alz = 0.2; T.arz = -0.2; T.tp = 0.5; T.cx = 0.2; }
        break;
      case 'sow': {
        const k = Math.max(0, Math.sin(t * 4));
        T.ar = -0.6 - 0.8 * k; T.arz = -0.6 - 0.7 * k; T.er = -0.6 + 0.4 * k;
        T.al = -0.35; T.el = -1.3; T.alz = 0.15; // seed bag at the hip
        T.cy = 0.15 - 0.35 * k; T.ny = -0.3 * k; T.nx += 0.15;
        break;
      }
      case 'harvest': {
        const c = Math.sin(t * 3.2);
        T.al = T.ar = -0.9; T.el = T.er = -0.35; T.alz = 0.3 + c * 0.6; T.arz = -0.3 + c * 0.6; T.tp = 0.45;
        T.cy = c * 0.45; T.hy = c * 0.15; T.px = -0.03 * c; T.cx = 0.3; T.nx = 0.3; T.ny = -c * 0.2;
        T.tl = T.tr = -0.15; T.kl = T.kr = 0.35; T.tlz = -0.12; T.trz = 0.12;
        break;
      }
      case 'fish': {
        const twitch = Math.sin(t * 0.8) > 0.93 ? 1 : 0;
        T.sit = 1; T.tl = T.tr = -1.9; T.kl = T.kr = 1.9; T.tlz = -0.15; T.trz = 0.15;
        T.ar = -1.0; T.er = -0.6; T.al = -0.8; T.el = -0.7; T.alz = 0.25; T.tp = -0.15 * twitch;
        T.cx = 0.15; T.nx = 0.15; T.br = Math.sin(t * 1.7);
        break;
      }
      case 'row': {
        const c = Math.sin(t * 4.5); // -1 = reach forward, +1 = end of the pull
        T.sit = 1; T.tl = T.tr = -1.9; T.kl = T.kr = 1.75 - 0.25 * c; T.tlz = -0.15; T.trz = 0.15;
        T.al = T.ar = -1.3 + c * 0.6; T.el = T.er = -0.78 - c * 0.62; T.alz = 0.1; T.arz = -0.1;
        T.cx = 0.05 - 0.3 * c; T.nx = -0.1;
        break;
      }
      case 'aim':
        // side-on stance; bow arm swung out to point down the heading, draw hand back at the chest
        T.hy = -0.6; T.cy = -0.3; T.ny = 0.9; T.cx = 0.02 * Math.sin(t * 1.3);
        T.ar = -1.55; T.arz = 0.9; T.er = -0.05; T.tp = 0;
        T.al = -1.45; T.alz = 0.5; T.el = -1.7;
        T.tlz = -0.15; T.trz = 0.15; T.kl = T.kr = 0.12; T.tl = T.tr = 0;
        break;
      case 'kneel': {
        const c = Math.sin(t * 2.5);
        T.tl = -1.4; T.kl = 1.5; T.tr = 0.05; T.kr = 1.55; T.fr = 1.0;
        T.cx = 0.35; T.nx = 0.4; T.tp = 0.6;
        T.al = T.ar = -0.9 + 0.12 * c; T.el = T.er = -0.5 + 0.1 * Math.sin(t * 2.5 + 1); T.alz = 0.15; T.arz = -0.15;
        break;
      }
      case 'tend': if (!moving) { T.ar = -0.5 + Math.sin(t * 1.5) * 0.08; T.er = -0.9; T.arz = 0.15; T.tp = 0; T.cr -= 0.05; } break;
      case 'talk': {
        const g = Math.max(0, Math.sin(t * 2.3)), g2 = Math.max(0, Math.sin(t * 1.7 + 2));
        T.ar = -0.3 - 0.6 * g; T.er = -0.5 - 0.7 * g; T.arz = 0.15 + 0.2 * g;
        T.al = -0.2 - 0.4 * g2; T.el = -0.4 - 0.6 * g2;
        T.ny = Math.sin(t * 0.7) * 0.3; T.nx = 0.06 * Math.sin(t * 3.1); T.cy = 0.1 * Math.sin(t * 0.7);
        break;
      }
      case 'dance': {
        const c = Math.sin(t * 7);
        T.kl = 0.3 + 0.3 * Math.abs(c) + 0.5 * Math.max(0, c); T.kr = 0.3 + 0.3 * Math.abs(c) + 0.5 * Math.max(0, -c);
        T.tl = -0.3 * Math.max(0, c); T.tr = -0.3 * Math.max(0, -c);
        T.al = -2.6 + c * 0.4; T.ar = -2.6 - c * 0.4; T.el = T.er = -0.3 - 0.2 * c;
        T.hy = t * 2; T.cy = 0.2 * c; T.cr = 0.1 * c; T.ny = -0.1 * c;
        break;
      }
      case 'run': // tag: elbows bent, arms pumping, leaning into it
        if (moving) { T.al *= 1.6; T.ar *= 1.6; T.el = T.er = -1.4; T.cx += 0.2; }
        break;
      case 'swing': { // sitting on the seat, hands on the ropes, legs pumping with the swing
        const c = swingAngle(this.sim.t) * 2;
        T.sit = 1; T.tl = T.tr = -1.5; T.kl = T.kr = 1.0 - 0.6 * c; T.tlz = -0.08; T.trz = 0.08;
        T.al = T.ar = -2.5; T.el = T.er = -0.25; T.alz = 0.1; T.arz = -0.1; T.cx = -0.15 * c;
        break;
      }
      case 'seesaw': { // astride the plank end, hands on the handle
        const c = seesawTilt(this.sim.t) / 0.18;
        T.sit = 1; T.tl = T.tr = -1.4; T.kl = T.kr = 1.3 + 0.3 * c; T.tlz = -0.25; T.trz = 0.25;
        T.al = T.ar = -1.1; T.el = T.er = -0.6; T.alz = 0.15; T.arz = -0.15; T.cx = 0.1 - 0.1 * c;
        break;
      }
      case 'ride': { // astride the saddle, reins in both hands, rising with the trot
        const c = moving ? Math.abs(Math.sin(f.phase * 2)) : 0;
        Object.assign(T, { sit: 1, tl: -1.35, tr: -1.35, tlz: -0.42, trz: 0.42, kl: 1.5, kr: 1.5, fl: 0, fr: 0, hy: 0, cy: 0, hr: 0, cr: 0, px: 0 });
        T.al = T.ar = -0.75; T.el = T.er = -0.9; T.alz = 0.12; T.arz = -0.12;
        T.cx = 0.12 + 0.06 * c; T.nx = -0.05; T.br = 0;
        break;
      }
      case 'drive': // on the cart bench, feet on the front board, reins in both hands
        Object.assign(T, { sit: 1, tl: -1.45, tr: -1.45, tlz: -0.1, trz: 0.1, kl: 1.25, kr: 1.25, fl: 0, fr: 0, hy: 0, cy: 0, hr: 0, cr: 0, px: 0 });
        T.al = T.ar = -0.85; T.el = T.er = -0.7; T.alz = 0.12; T.arz = -0.12;
        T.cx = 0.1 + (moving ? 0.03 * Math.sin(t * 9) : 0); T.nx = -0.05; T.br = 0;
        break;
      case 'plow': // hands on the plough handles, leaning into the furrow
        T.al = T.ar = -0.5; T.el = T.er = -0.3; T.alz = 0.25; T.arz = -0.25; T.cx += 0.25; T.nx = 0.2;
        break;
      case 'lookup': { // a comet: head back, now and then pointing up at it
        T.nx = -0.75; T.cx = -0.08;
        if (hash(Math.floor(t / 3.1 + f.seed)) > 0.55) { T.ar = -2.5; T.arz = 0.15; T.er = -0.1; }
        break;
      }
      case 'pull': { // heaving on the turnip: leaning back, arms out front, tugging in time
        const c = Math.sin(t * 3);
        T.cx = -0.4 + 0.1 * c; T.nx = 0.2;
        T.al = T.ar = -1.35 + 0.1 * c; T.el = T.er = -0.15; T.alz = 0.12; T.arz = -0.12;
        T.tl = -0.5; T.kl = 0.45; T.tr = 0.35; T.kr = 0.25 + 0.1 * c; T.tlz = -0.1; T.trz = 0.1;
        break;
      }
      case 'pray': // kneeling, palms together, head bowed
        T.tl = -1.4; T.kl = 1.5; T.tr = 0.05; T.kr = 1.55; T.fr = 1.0;
        T.al = T.ar = -0.85; T.alz = 0.35; T.arz = -0.35; T.el = T.er = -1.7;
        T.cx = 0.1; T.nx = 0.45; T.br *= 0.3;
        break;
      case 'bless': { // a monk raises his hand over the field
        const c = Math.sin(t * 1.5);
        T.ar = -2.5 + 0.25 * c; T.arz = 0.2 * c; T.er = -0.2;
        T.al = -0.6; T.el = -1.3; T.alz = 0.15; T.nx = -0.1;
        break;
      }
      case 'lute': { // strumming at the hip, the other hand on the neck, swaying to the tune
        const c = Math.sin(t * 11);
        T.ar = -0.45 + 0.12 * c; T.er = -0.9; T.arz = -0.35;
        T.al = -1.1; T.alz = 0.55; T.el = -1.3;
        T.cy = 0.12 * Math.sin(t * 2); T.nx = 0.1 * Math.sin(t * 4); T.ny = 0.2 * Math.sin(t * 0.9);
        T.kl = 0.05 + 0.12 * Math.max(0, Math.sin(t * 4)); // tapping a foot
        break;
      }
      case 'swim': { // only head and shoulders above the water (ride() sinks the figure)
        const c = Math.sin(t * 4);
        T.al = -2.4 + 0.8 * c; T.ar = -2.4 - 0.8 * c; T.alz = -0.4; T.arz = 0.4; T.el = T.er = -0.3;
        T.tl = 0.3 * Math.sin(t * 6); T.tr = -T.tl; T.cx = 0.35;
        break;
      }
      case 'fall': // a dive that missed: flat out (ride() tips the whole figure forward), arms reaching ahead
        T.al = T.ar = -2.9; T.alz = 0.15; T.arz = -0.15; T.el = T.er = -0.1; T.nx = -0.7; T.tl = T.tr = 0.15; T.kl = T.kr = 0.3; T.cx = 0;
        break;
      case 'pass': { // a bucket line: swinging the bucket on to the next one, turning from side to side
        const c = Math.sin(t * 4);
        T.al = T.ar = -0.9 + 0.25 * c; T.alz = 0.25; T.arz = -0.25; T.el = T.er = -0.6;
        T.cy = 0.6 * c; T.cx = 0.15; T.kl = T.kr = 0.2;
        break;
      }
      case 'throw': { // a handful of mud: wound back over the shoulder, then flung forward
        const c = Math.sin(t * 7);
        T.ar = -2.1 + 1.0 * c; T.er = -0.7 + 0.5 * c; T.arz = 0.15;
        T.al = -0.5; T.el = -0.5; T.cy = -0.35 * c; T.cx = 0.08 + 0.12 * c; T.kl = 0.25;
        break;
      }
      case 'stocks': { // locked in the pillory: bent at the waist, head and hands through the board
        const c = Math.sin(t * 0.8);
        T.cx = 1.2; T.nx = -0.55 + 0.08 * c; T.ny = 0.25 * Math.sin(t * 0.37);
        T.al = T.ar = -0.4; T.alz = -1.3; T.arz = 1.3; T.el = T.er = -0.3;
        T.kl = T.kr = 0.2; T.tl = T.tr = -0.1; T.hy = 0;
        break;
      }
      case 'wave':
        T.ar = -2.8; T.arz = -0.3 + Math.sin(t * 9) * 0.35; T.er = -0.35 + 0.25 * Math.sin(t * 9 + 0.6);
        T.cr += 0.06; T.px -= 0.03; T.ny = 0.15; T.cx -= 0.04;
        break;
      default: break;
    }
    if (carry) carryPose(T, v.load);
    // blend: a new anim/load eases in slowly, then joints track the cycle tightly
    const key = v.anim + (v.load || '');
    if (key !== f.key) { f.key = key; f.ease = 0; }
    f.ease = Math.min(1, f.ease + dt * 2);
    const P = f.pose || (f.pose = { ...T }); // first frame only: start in pose
    const a = 1 - Math.exp(-(4 + 16 * f.ease * f.ease) * dt);
    for (const k in T) P[k] += (k === 'hy' ? wrap(T[k] - P[k]) : T[k] - P[k]) * a; // hy wraps: dance spins
    pose(f, P);
  }

  // A figure's body geometry and skeleton are its own; tools and loads are shared, so they stay.
  dropFigure(f) {
    this.scene.remove(f.root);
    f.body.geometry.dispose();
    f.body.skeleton.dispose();
  }

  // A child on the swing or seesaw rides it (models.js playfield): seat height and the swing's sweep.
  ride(f, v, scale) {
    const p = f.root.position, sit = 0.31 * scale; // pelvis height when sitting (pose sit = 1)
    if (v.anim === 'swing') {
      const a = swingAngle(this.sim.t), out = -SWING_ROPE * Math.sin(a);
      p.x += Math.sin(v.heading) * out; p.z += Math.cos(v.heading) * out;
      p.y += 2.4 - SWING_ROPE * Math.cos(a) + 0.03 - sit;
    } else if (v.anim === 'seesaw') p.y += 0.49 - SEESAW_ARM * Math.sin(seesawTilt(this.sim.t)) - sit;
    else if (v.mount?.out === 'ride') p.y += SADDLE - sit; // on horseback: the horse is drawn under the rider
    else if (v.mount?.out === 'cart') p.y += CART_SEAT - sit; // on the bench of the cart the horse pulls
    else if (v.anim === 'swim') p.y = -1.3 * scale; // head and shoulders above the water (surface at y 0)
    else if (v.anim === 'fall') p.y += 0.15 * scale;
  }

  update(dt, camera) {
    const sim = this.sim;
    this.camPos.copy(camera.position);
    const seen = new Set();
    for (const v of sim.villagers.concat(sim.visitors, sim.pillory ? [sim.pillory.p] : [])) { // visitors (events.js) and a robber in the stocks are drawn like villagers
      seen.add(v.id);
      let f = this.figs.get(v.id);
      if (f && f.elder !== !!v.elder) { this.dropFigure(f); f = null; } // grown old: grey and stooped
      if (!f) {
        f = makeFigure(v);
        this.scene.add(f.root);
        this.figs.set(v.id, f);
      }
      // position first: the distance cull must use where the villager is now, not where the figure was last drawn
      const y = v.inBoat ? 0.35 : v.aboard ? SHIP_DECK : sim.groundY(v.x, v.z);
      f.root.position.set(v.x, y, v.z);
      const scale = ageScale(v.age);
      f.root.scale.setScalar(scale);
      this.ride(f, v, scale);
      const far = this.camPos.distanceToSquared(f.root.position) > 200 * 200;
      f.root.visible = v.visible && !far;
      if (!f.root.visible) continue;
      const moved = Math.hypot(v.x - f.last[0], v.z - f.last[1]);
      f.last[0] = v.x; f.last[1] = v.z;
      const moving = moved > 0.002 && !v.inBoat && !v.aboard;
      const speed = dt > 0 ? moved / dt : 0;
      f.root.rotation.set(v.anim === 'fall' ? 1.4 : 0, v.heading, 0, 'YXZ'); // a dive tips the figure on its face
      this.setProp(f, 'tool', v.tool || (v.task && v.task.tool && v.anim !== 'walk' ? v.task.tool : null));
      this.setProp(f, 'load', v.load);
      this.animate(f, v, dt, moving, Math.min(3, speed / 2.2));
    }
    for (const [id, f] of this.figs) if (!seen.has(id)) { this.dropFigure(f); this.figs.delete(id); }

    for (const d of sim === sim.world.villages[0] ? sim.deer : []) { // the deer are the world's: the first village's view draws them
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
    const flock = new Set();
    for (const s of sim.event?.beasts ? sim.livestock.concat(sim.event.beasts) : sim.livestock) { // + a wolf, a visitor's horse (events.js)
      flock.add(s.id);
      let r = this.stock.get(s.id);
      if (r && r.young !== s.young) { this.scene.remove(r.root); r.root.traverse((o) => o.geometry?.dispose()); r = null; } // grown up: redrawn full size
      if (!r) { r = MAKE[s.kind](s); this.scene.add(r.root); this.stock.set(s.id, r); r.last = [s.x, s.z]; r.young = s.young; }
      // out with a villager (ridden, at the plough) the sim moves it with him; judge movement from its position
      const moved = Math.hypot(s.x - r.last[0], s.z - r.last[1]);
      const moving = s.out ? moved > 0.002 : s.moving;
      r.last[0] = s.x; r.last[1] = s.z;
      const y = sim.groundY(s.x, s.z);
      r.root.position.set(s.x, y + (moving ? Math.abs(Math.sin(sim.t * 8 + r.phase)) * 0.05 : 0), s.z);
      r.root.rotation.y = s.heading;
      // standing still: hens peck in quick dips, the others graze head down now and then (not while out working)
      r.body.rotation.x = moving || s.out ? 0 : s.kind === 'hen' ? Math.max(0, Math.sin(sim.t * 9 + r.phase * 3)) * 0.5 * (Math.sin(sim.t * 0.7 + r.phase) > 0) : Math.sin(sim.t * 0.4 + r.phase) > 0 ? 0.18 : 0;
      if (r.legs) {
        const ridden = s.out === 'ride' || s.out === 'cart';
        if (moving) r.phase += dt * (ridden ? 15 : 6);
        r.legs.forEach((L, i) => { L.rotation.x = moving ? Math.sin(r.phase + (i % 2 ? Math.PI : 0) + (i > 1 ? 1.2 : 0)) * (ridden ? 0.7 : 0.4) : 0; });
        r.saddle.visible = !!s.out && s.out !== 'cart';
        r.tether.visible = s.out === 'tether';
      }
      if (r.cart) {
        r.cart.visible = s.out === 'cart';
        r.goods.visible = s.cargo > 0;
        if (s.out === 'cart') for (const w of r.wheels) w.rotation.x += moved / WHEEL_R;
      }
      if (r.plough) r.plough.visible = s.out === 'plow';
    }
    for (const [id, r] of this.stock) if (!flock.has(id)) { this.scene.remove(r.root); r.body.geometry.dispose(); this.stock.delete(id); } // slaughtered
    for (const b of sim.boats) {
      let r = this.boats.get(b.id);
      if (!r) { r = makeBoat(); this.scene.add(r.root); this.boats.set(b.id, r); }
      const t = sim.t;
      r.root.position.set(b.x, 0.05 + Math.sin(t * 1.3 + b.id) * 0.06, b.z);
      r.root.rotation.set(Math.sin(t * 1.1 + b.id) * 0.04, b.heading, Math.sin(t * 0.9 + b.id) * 0.05);
      const row = b.rowing ? Math.sin(t * 4.5) : 0;
      r.oars.forEach((o, i) => { o.rotation.y = row * 0.6 * (i ? -1 : 1); o.rotation.z = (b.rowing ? Math.cos(t * 4.5) * 0.2 : 0.15) * (i ? -1 : 1); });
    }
    const sh = sim.ship;
    if (sh) {
      const r = this.ship || (this.ship = makeShip());
      if (!r.root.parent) this.scene.add(r.root);
      const t = sim.t;
      r.root.position.set(sh.x, Math.sin(t * 0.9 + sh.id) * 0.12 - 0.15, sh.z);
      r.root.rotation.set(Math.sin(t * 0.7 + sh.id) * 0.02 + sh.sail * 0.02, sh.heading, Math.sin(t * 0.55 + sh.id) * 0.035 * (1 + sh.sail), 'YXZ');
      r.sail.scale.y = 0.08 + 0.92 * sh.sail; // furled to the yard in port
      r.sail.rotation.x = -0.12 * sh.sail * (0.5 + sim.wind); // filled by the wind
    }
    void DAY;
  }
}

// One per village, made by the world view as villages appear.
export const VillagersView = perVillage(VillageFolk);
