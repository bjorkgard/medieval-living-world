// Geometry kit: accumulate primitive parts, merge per material into few draw calls.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { patch, G } from './env.js';

export let MATS = null;

export function initMaterials(tex) {
  const std = (o) => new THREE.MeshStandardMaterial({ roughness: 0.92, metalness: 0, vertexColors: true, ...o });
  MATS = {
    plaster: patch(std({ map: tex.plaster }), { wet: true }),
    timber: patch(std({ map: tex.timber, roughness: 0.85 }), { snow: true, snowMin: '0.8', wet: true }),
    planks: patch(std({ map: tex.planks }), { snow: true, snowMin: '0.75', wet: true }),
    thatch: patch(std({ map: tex.thatch, roughness: 1 }), { snow: true, snowMin: '0.2', wet: true }),
    shingle: patch(std({ map: tex.shingles, roughness: 0.9 }), { snow: true, snowMin: '0.2', wet: true }),
    stone: patch(std({ map: tex.stone, roughness: 0.95 }), { snow: true, snowMin: '0.7', wet: true }),
    plain: patch(std({}), { snow: true, snowMin: '0.8' }),
    cloth: std({ map: tex.cloth, side: THREE.DoubleSide, roughness: 1 }),
    fabric: std({ side: THREE.DoubleSide, roughness: 1 }),
    iron: std({ roughness: 0.5, metalness: 0.6 }),
    window: new THREE.MeshStandardMaterial({ color: 0x3a4652, emissive: 0xffa040, emissiveIntensity: 0, roughness: 0.15, metalness: 0.4 }),
    windowDim: new THREE.MeshStandardMaterial({ color: 0x323c46, emissive: 0xff9030, emissiveIntensity: 0, roughness: 0.15, metalness: 0.4 }),
    glow: new THREE.MeshStandardMaterial({ color: 0x401000, emissive: 0xff5a10, emissiveIntensity: 2, roughness: 1 }),
    beacon: new THREE.MeshStandardMaterial({ color: 0x2a1a10, emissive: 0xff7a20, emissiveIntensity: 0, roughness: 1 }), // a lighthouse fire, lit by night
    water: new THREE.MeshStandardMaterial({ color: 0x2a4a55, roughness: 0.1 }),
  };
  return MATS;
}

export function updateMaterials(night, t) {
  MATS.window.emissiveIntensity = night * 2.4;
  MATS.windowDim.emissiveIntensity = night * 1.2 + Math.sin(t * 7) * 0.05 * night;
  MATS.glow.emissiveIntensity = 2.2 + Math.sin(t * 9) * 0.4 + Math.sin(t * 23) * 0.2;
  MATS.beacon.emissiveIntensity = night * (2.6 + Math.sin(t * 8) * 0.4);
  void G;
}

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _s = new THREE.Vector3(1, 1, 1), _p = new THREE.Vector3();
export function mat4(x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
  _e.set(rx, ry, rz, 'YXZ');
  _q.setFromEuler(_e);
  _p.set(x, y, z);
  _s.set(sx, sy, sz);
  return _m.clone().compose(_p, _q, _s);
}

const _c = new THREE.Color();
export class Kit {
  constructor() {
    this.parts = new Map();
  }
  add(mat, geo, color = 0xffffff, m = null) {
    let g = geo.index ? geo.toNonIndexed() : geo.clone();
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    if (!g.attributes.normal) g.computeVertexNormals();
    if (m) g.applyMatrix4(m);
    _c.set(color);
    const n = g.attributes.position.count;
    const col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { col[i * 3] = _c.r; col[i * 3 + 1] = _c.g; col[i * 3 + 2] = _c.b; }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.morphAttributes = {};
    if (!this.parts.has(mat)) this.parts.set(mat, []);
    this.parts.get(mat).push(g);
    return g;
  }
  // Box with UVs scaled to metres (texScale metres per texture repeat).
  box(mat, w, h, d, x, y, z, o = {}) {
    const g = new THREE.BoxGeometry(w, h, d);
    const ts = o.ts || 2;
    const uv = g.attributes.uv;
    const du = [d, d, w, w, w, w], dv = [h, h, d, d, h, h];
    for (let f = 0; f < 6; f++)
      for (let i = 0; i < 4; i++) {
        const k = f * 4 + i;
        let u = uv.getX(k) * du[f] / ts, v = uv.getY(k) * dv[f] / ts;
        if (o.rotUV) [u, v] = [v, u];
        uv.setXY(k, u + (o.uo || 0), v + (o.vo || 0));
      }
    return this.add(mat, g, o.color ?? 0xffffff, mat4(x, y, z, o.rx || 0, o.ry || 0, o.rz || 0));
  }
  cyl(mat, rt, rb, h, seg, x, y, z, o = {}) {
    const g = new THREE.CylinderGeometry(rt, rb, h, seg, 1, !!o.open);
    const ts = o.ts || 2;
    const uv = g.attributes.uv;
    const circ = Math.PI * 2 * Math.max(rt, rb);
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * circ / ts, uv.getY(i) * h / ts);
    return this.add(mat, g, o.color ?? 0xffffff, mat4(x, y, z, o.rx || 0, o.ry || 0, o.rz || 0));
  }
  cone(mat, r, h, seg, x, y, z, o = {}) {
    const g = new THREE.ConeGeometry(r, h, seg, 1);
    const uv = g.attributes.uv, ts = o.ts || 2;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * Math.PI * 2 * r / ts, uv.getY(i) * h / ts);
    return this.add(mat, g, o.color ?? 0xffffff, mat4(x, y, z, o.rx || 0, o.ry || 0, o.rz || 0));
  }
  ball(mat, r, x, y, z, o = {}) {
    const g = new THREE.IcosahedronGeometry(r, o.detail ?? 1);
    return this.add(mat, g, o.color ?? 0xffffff, mat4(x, y, z, o.rx || 0, o.ry || 0, o.rz || 0, o.sx || 1, o.sy || 1, o.sz || 1));
  }
  // Triangular prism (gable end): base width w along z, height h, thickness t along x.
  gable(mat, w, h, t, x, y, z, o = {}) {
    const s = new THREE.Shape();
    s.moveTo(-w / 2, 0);
    s.lineTo(w / 2, 0);
    s.lineTo(0, h);
    s.closePath();
    const g = new THREE.ExtrudeGeometry(s, { depth: t, bevelEnabled: false });
    g.translate(0, 0, -t / 2);
    g.rotateY(Math.PI / 2);
    const uv = g.attributes.uv, ts = o.ts || 2;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) / ts, uv.getY(i) / ts);
    return this.add(mat, g, o.color ?? 0xffffff, mat4(x, y, z, 0, o.ry || 0, 0));
  }
  // Gable roof: ridge along x. w = length incl. overhang, span = building depth + eaves, rise = ridge height above eaves.
  roof(mat, w, span, rise, thick, x, y, z, o = {}) {
    const half = span / 2;
    const slope = Math.hypot(half, rise);
    const a = Math.atan2(rise, half);
    for (const sg of [1, -1]) {
      const cz = z + sg * (half / 2), cy = y + rise / 2;
      // offset along slab normal so the underside sits on the eave line
      const nz = sg * Math.sin(a) * thick / 2, ny = Math.cos(a) * thick / 2;
      this.box(mat, w, thick, slope + thick * 0.6, x, cy + ny, cz + nz, { rx: sg * a, ts: o.ts || 2, color: o.color, ry: 0 });
    }
    return { slope, a };
  }
  build(name = '') {
    const grp = new THREE.Group();
    grp.name = name;
    for (const [mat, list] of this.parts) {
      const geo = mergeGeometries(list, false);
      for (const g of list) g.dispose();
      geo.computeBoundingSphere();
      const mesh = new THREE.Mesh(geo, mat);
      mesh.castShadow = !(mat === MATS.window || mat === MATS.windowDim || mat === MATS.glow || mat === MATS.beacon);
      mesh.receiveShadow = true;
      grp.add(mesh);
    }
    this.parts.clear();
    return grp;
  }
}
