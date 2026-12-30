// Shapes and materials of the undergrowth: bushes of leaf cards, ferns, reeds, flowers, broken rocks and wheat.
import * as THREE from 'three';
import { mergeVertices, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { G, depthFor, patch } from './env.js';
import { scan } from './scans.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const TURN = 2.39996;

// Triangles with free attributes; vert() fills position, normal and color, extra the rest.
class Build {
  constructor() { this.a = { position: [], normal: [], color: [] }; this.index = []; this.n = 0; }
  vert(p, n, c, extra = {}) {
    this.a.position.push(p.x, p.y, p.z); this.a.normal.push(n.x, n.y, n.z); this.a.color.push(...c);
    for (const k in extra) (this.a[k] ||= []).push(...extra[k]);
    return this.n++;
  }
  // A ribbon along pts, w(t) wide, facing face; shade(t) gives its colour. Lit from above like the ground it stands on.
  ribbon(pts, w, face, shade, extra) {
    let last = null;
    pts.forEach((p, i) => {
      const t = i / (pts.length - 1), h = w(t), row = (h > 0 ? [-h, h] : [0]).map((s) => this.vert(p.clone().addScaledVector(face, s), V(p.x * 0.3, 1, p.z * 0.3).normalize(), shade(t), extra?.(p)));
      if (last) for (const tri of row.length === 2 ? [[last[0], last[1], row[1]], [last[0], row[1], row[0]]] : [[last[0], last[1], row[0]]]) this.index.push(...tri);
      last = row;
    });
  }
  // A thin rod (or, fattened by r, a spindle) along pts.
  rod(pts, r, sides, shade, extra) {
    let last = null;
    pts.forEach((p, i) => {
      const t = i / (pts.length - 1), d = pts[Math.min(i + 1, pts.length - 1)].clone().sub(pts[Math.max(0, i - 1)]).normalize();
      const x = V(0.3, 0, 1).cross(d).normalize(), z = d.clone().cross(x), row = [];
      for (let k = 0; k < sides; k++) {
        const n = x.clone().multiplyScalar(Math.cos((k / sides) * 6.2832)).addScaledVector(z, -Math.sin((k / sides) * 6.2832));
        row.push(this.vert(p.clone().addScaledVector(n, r(t)), n, shade(t), extra?.(p)));
      }
      if (last) for (let k = 0; k < sides; k++) { const q = (k + 1) % sides; this.index.push(last[k], last[q], row[q], last[k], row[q], row[k]); }
      last = row;
    });
  }
  done() {
    const g = new THREE.BufferGeometry();
    for (const k in this.a) g.setAttribute(k, new THREE.Float32BufferAttribute(this.a[k], k === 'uv' ? 2 : 3));
    return g.setIndex(this.index);
  }
}
const grey = (c, k) => c.map((v) => v * k);
// a line from p towards dir, bending over by droop m along its length
const arc = (p, dir, len, droop, n) => Array.from({ length: n + 1 }, (_, i) => p.clone().addScaledVector(dir, (len * i) / n).add(V(0, -droop * (i / n) ** 2, 0)));

// ---------------- bushes ----------------
// Stems fanning out of one root with crossed leaf cards (the birch's pictures, trees.js) along them.
export function bushShapes(rng) {
  const leaf = new Build(), twig = new Build(), mid = V(0, 0.45, 0);
  for (let i = 0; i < 11; i++) {
    const a = i * TURN + rng() * 0.6, up = i < 4 ? 1.6 : 0.55 + rng() * 0.5, dir = V(Math.cos(a), up, Math.sin(a)).normalize();
    const stem = arc(V(Math.cos(a) * 0.06, -0.05, Math.sin(a) * 0.06), dir, 0.72 + rng() * 0.34, 0.12, 3);
    twig.rod(stem, (t) => 0.014 * (1 - t * 0.75), 3, () => [0.13, 0.095, 0.07]);
    for (const at of [1, 2, 3]) {
      const p = stem[at], side = dir.clone().add(V(rng() - 0.5, rng() * 0.3, rng() - 0.5).multiplyScalar(1.7)).normalize(), size = 0.46 + rng() * 0.16;
      twig.rod([p, p.clone().addScaledVector(side, size * 0.75)], (t) => 0.006 * (1 - t * 0.6), 3, () => [0.13, 0.095, 0.07]);
      const across = V(rng() - 0.5, rng() - 0.5, rng() - 0.5).cross(side).normalize();
      for (const w of [across, side.clone().cross(across).normalize()]) {
        const cell = rng() < 0.5 ? 0 : 0.5, ids = [[-1, 0], [1, 0], [1, 1], [-1, 1]].map(([s, t]) => {
          const q = p.clone().addScaledVector(w, s * size * 0.5).addScaledVector(side, t * size), n = q.clone().sub(mid).add(V(0, 0.25, 0)).normalize();
          const deep = 0.42 + 0.58 * Math.min(1, q.distanceTo(V(0, 0.15, 0)) / 0.95); // dark inside
          return leaf.vert(q, n, grey([0.128, 0.170, 0.076], deep), { uv: [cell + (0.5 + s * 0.5) / 2, (1 - t) / 2], aPivot: p.toArray() });
        });
        leaf.index.push(ids[0], ids[1], ids[2], ids[0], ids[2], ids[3]);
      }
    }
  }
  return { leaves: leaf.done(), twigs: twig.done() };
}
export function bushMaterials(picture) {
  const move = { vary: true, wind: 0.04 };
  return {
    leaves: patch(new THREE.MeshLambertMaterial({ vertexColors: true, map: picture, alphaTest: 0.5, alphaToCoverage: true, side: THREE.DoubleSide }),
      { leaf: true, autumn: ['#8c5a3b', '#a08450'], spring: true, snow: true, snowMin: '0.3', crown: 0.75, ...move }),
    twigs: patch(new THREE.MeshLambertMaterial({ vertexColors: true }), { snow: true, snowMin: '0.5', ...move }),
    depth: depthFor({ leaf: true, ...move }),
  };
}

// ---------------- ferns, reeds, flowers ----------------
// A rosette of arching fronds, each a row of narrowing leaflets on both sides of its rib.
export function fernShape(rng) {
  const B = new Build(), at = () => ({ aPivot: [0, 0, 0] });
  for (let i = 0; i < 9; i++) {
    const a = i * TURN + rng() * 0.4, len = 0.55 + rng() * 0.3, out = V(Math.cos(a), 0, Math.sin(a)), across = V(-out.z, 0, out.x), k = 0.75 + rng() * 0.45;
    const rib = arc(V(0, 0, 0), out.clone().setY(0.95).normalize(), len, 0.42 + rng() * 0.15, 11);
    for (let j = 2; j <= 11; j++) for (const s of [-1, 1]) {
      const p = rib[j], back = rib[j - 1], t = j / 11, w = 0.17 * Math.sin(Math.PI * (0.16 + 0.8 * t)) * (len / 0.7);
      const tip = p.clone().addScaledVector(across, s * w).addScaledVector(out, w * 0.35).add(V(0, -w * 0.25, 0)), n = V(out.x * 0.3, 1, out.z * 0.3).normalize(), c = grey([0.098, 0.150, 0.048], k * (0.45 + 0.7 * t));
      B.index.push(B.vert(back, n, grey(c, 0.7), at()), B.vert(p, n, c, at()), B.vert(tip, n, grey(c, 1.15), at()));
    }
  }
  return B.done();
}
export const fernMaterial = () => patch(new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }),
  { leaf: true, autumn: ['#8a5f38', '#7a5532'], spring: true, crown: 0.75, wind: 0.05 });

// Long bent leaves and a few stalks with a brown head.
export function reedShape(rng) {
  const B = new Build();
  for (let i = 0; i < 13; i++) {
    const a = i * TURN + rng(), r = 0.05 + rng() * 0.28, out = V(Math.cos(a), 0, Math.sin(a)), face = V(Math.cos(a * 3), 0, Math.sin(a * 3)), k = 0.75 + rng() * 0.5;
    const line = arc(out.clone().multiplyScalar(r).setY(-0.5), out.clone().multiplyScalar(0.12 + rng() * 0.2).setY(1).normalize(), 1.45 + rng() * 0.65, rng() * 0.45, 4).map((p, j) => p.addScaledVector(out, 0.03 * j * j * rng()));
    B.ribbon(line, (t) => 0.013 * (1 - t ** 3), face, (t) => grey([0.150, 0.185, 0.072], k * (0.35 + 0.85 * t)));
    if (i % 4) continue;
    const foot = out.clone().multiplyScalar(r * 0.7).setY(-0.5), stalk = arc(foot, V(out.x * 0.07, 1, out.z * 0.07).normalize(), 1.95 + rng() * 0.3, 0, 2);
    B.rod(stalk, () => 0.005, 3, (t) => grey([0.15, 0.15, 0.07], 0.5 + 0.5 * t));
    const [, , top] = stalk, d = top.clone().sub(foot).normalize(), body = [0, 0.02, 0.15, 0.17].map((h) => top.clone().addScaledVector(d, h - 0.26));
    B.rod(body, (t) => (t === 0 || t === 1 ? 0.004 : 0.014), 6, () => [0.085, 0.055, 0.034]);
  }
  return B.done();
}
// Reeds wither in autumn and stand as straw until spring: dry replaces the shared autumn amount.
export function reedMaterial(dry) {
  const mat = patch(new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }), { autumn: ['#a08a5c', '#8c764c'], crown: 0.75, wind: 0.05 });
  const base = mat.onBeforeCompile;
  mat.onBeforeCompile = (sh) => { base(sh); sh.uniforms.uAutumn = dry; };
  mat.customProgramCacheKey = () => 'reed';
  return mat;
}

// Three stems of one plant, each with a head of petals. Petals are pure white: they alone take the instance colour.
export function flowerShape(rng) {
  const B = new Build(), green = [0.085, 0.120, 0.042];
  for (let i = 0; i < 3; i++) {
    const a = i * TURN + rng(), r = 0.03 + rng() * 0.13, foot = V(Math.cos(a) * r, 0, Math.sin(a) * r), lean = V(Math.cos(a) * 0.25, 1, Math.sin(a) * 0.25).normalize();
    const line = arc(foot, lean, 0.28 + rng() * 0.16, 0.01, 2), top = line[2], n = lean.clone().add(V(rng() - 0.5, 0, rng() - 0.5).multiplyScalar(0.7)).normalize();
    B.ribbon(line, () => 0.0035, V(-Math.sin(a), 0, Math.cos(a)), (t) => grey(green, 0.5 + 0.5 * t));
    B.ribbon(arc(line[0], V(Math.cos(a + 2), 0.9, Math.sin(a + 2)).normalize(), 0.11, 0.03, 2), (t) => 0.009 * Math.sin(Math.PI * (0.15 + 0.85 * t)) * (t < 1), V(-Math.sin(a + 2), 0, Math.cos(a + 2)), (t) => grey(green, 0.6 + 0.4 * t));
    const x = V(0, 0, 1).cross(n).normalize(), z = n.clone().cross(x), P = 7, size = 0.024 + rng() * 0.009;
    const at = (ang, d, up) => top.clone().addScaledVector(x, Math.cos(ang) * d).addScaledVector(z, Math.sin(ang) * d).addScaledVector(n, up);
    for (let k = 0; k < P; k++) {
      const b = (k / P) * 6.2832 + rng() * 0.2, ids = [[b, 0.15, 0], [b - 0.34, 0.72, 0.004], [b, 1, 0.001], [b + 0.34, 0.72, 0.004]].map(([ang, d, up]) => B.vert(at(ang, d * size, up), n, [1, 1, 1]));
      B.index.push(ids[0], ids[1], ids[2], ids[0], ids[2], ids[3]);
    }
    const eye = B.vert(at(0, 0, 0.007), n, [0.30, 0.20, 0.035]), ring = [0, 1, 2, 3, 4].map((k) => B.vert(at(k * 1.2566, size * 0.3, 0.003), n, [0.22, 0.14, 0.025]));
    for (let k = 0; k < 5; k++) B.index.push(eye, ring[k], ring[(k + 1) % 5]);
  }
  return B.done();
}
export function flowerMaterial() {
  const mat = patch(new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }), { crown: 0.75, wind: 0.12 }), base = mat.onBeforeCompile;
  mat.customProgramCacheKey = () => 'flower';
  mat.onBeforeCompile = (sh) => {
    base(sh);
    Object.assign(sh.uniforms, { uBloom: G.uSpring });
    sh.vertexShader = 'uniform float uBloom, uSnow;\n' + sh.vertexShader
      .replace('#include <color_vertex>', 'vColor = vec4(color.r == 1.0 ? instanceColor : color, 1.0);')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n transformed *= clamp(uBloom * 1.4 - uSnow, 0.0, 1.0);');
  };
  return mat;
}

// ---------------- rocks ----------------
// A lump cut by random planes into broken faces, their edges chipped; about 1 m in radius, uv in metres.
export function rockShape(rng) {
  let g = mergeVertices(new THREE.IcosahedronGeometry(1, 5).deleteAttribute('normal').deleteAttribute('uv'), 1e-3);
  const p = g.attributes.position, q = V(0, 0, 0), cuts = Array.from({ length: 17 }, (_, i) => {
    const y = 1 - (2 * (i + 0.5)) / 17, r = Math.sqrt(1 - y * y);
    return [V(Math.cos(i * TURN) * r, y, Math.sin(i * TURN) * r).add(V(rng() - 0.5, rng() - 0.5, rng() - 0.5).multiplyScalar(0.7)).normalize(), 0.58 + rng() * 0.3];
  });
  const chips = Array.from({ length: 9 }, () => [V(rng() - 0.5, rng() - 0.5, rng() - 0.5).normalize().multiplyScalar(4 + rng() * 14), rng() * 6.28]);
  for (let i = 0; i < p.count; i++) {
    q.fromBufferAttribute(p, i).multiplyScalar(1.02);
    for (const [n, d] of cuts) { const over = q.dot(n) - d; if (over > 0) q.addScaledVector(n, -over); }
    let bump = 0;
    for (const [w, o] of chips) bump += Math.sin(q.dot(w) + o) / w.length();
    q.multiplyScalar(1 + bump * 0.13);
    p.setXYZ(i, q.x * 1.12, q.y * 0.86, q.z);
  }
  g = toCreasedNormals(g, 0.75);
  const pos = g.attributes.position, uv = new Float32Array(pos.count * 2), col = new Float32Array(pos.count * 3), a = V(0, 0, 0), b = V(0, 0, 0), c = V(0, 0, 0);
  for (let i = 0; i < pos.count; i += 3) { // each face is papered from the side it faces
    a.fromBufferAttribute(pos, i); b.fromBufferAttribute(pos, i + 1); c.fromBufferAttribute(pos, i + 2);
    const n = b.clone().sub(a).cross(c.clone().sub(a)), [u, v] = Math.abs(n.y) > Math.max(Math.abs(n.x), Math.abs(n.z)) ? ['x', 'z'] : Math.abs(n.x) > Math.abs(n.z) ? ['z', 'y'] : ['x', 'y'];
    [a, b, c].forEach((e, k) => {
      uv.set([e[u], e[v]], (i + k) * 2);
      const s = 0.82 + 0.3 * Math.min(1, e.length());
      col.set([0.255 * s, 0.245 * s, 0.225 * s], (i + k) * 3);
    });
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}
export function rockMaterial() {
  const mat = patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.93, map: scan('rock_face_03', 'diff'), normalMap: scan('rock_face_03', 'nor') }), { snow: true, snowMin: '0.4' });
  const base = mat.onBeforeCompile;
  mat.customProgramCacheKey = () => 'rock';
  mat.onBeforeCompile = (sh) => {
    base(sh);
    // the scan is 2.2 m wide on a stone of any size, and each stone shows another part of it
    sh.vertexShader = sh.vertexShader.replace('#include <uv_vertex>', `#include <uv_vertex>
      vMapUv = vNormalMapUv = uv * length(instanceMatrix[0].xyz) / 2.2 + fract(instanceMatrix[3].xz * 0.37);`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <map_fragment>', `vec4 lwRock = texture2D(map, vMapUv); // alpha 0: not loaded yet
        diffuseColor.rgb *= mix(vec3(1.0), mix(vec3(dot(lwRock.rgb, vec3(1.5, 3.5, 1.2))), lwRock.rgb / vec3(0.232, 0.146, 0.084), 0.45), lwRock.a);`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        float lwPatch = lwNoise(lwWP.xz * 1.7) * 0.6 + lwNoise(lwWP.xz * 7.0 + lwWP.y * 5.0) * 0.4;
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.20, 0.205, 0.165), smoothstep(0.62, 0.75, lwNoise(lwWP.xy * 5.0 + lwWP.z * 5.0)) * 0.35); // lichen
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.070, 0.086, 0.028) * (0.6 + 0.8 * lwPatch), smoothstep(0.62, 0.95, lwWN.y * 0.7 + lwPatch * 0.55) * (0.35 + 0.6 * lwIH)); // moss on top`)
      .replace('#include <normal_fragment_maps>', THREE.ShaderChunk.normal_fragment_maps.replace('vec3 mapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;',
        'vec4 lwNor = texture2D(normalMap, vNormalMapUv); vec3 mapN = mix(vec3(0.0, 0.0, 1.0), lwNor.xyz * 2.0 - 1.0, lwNor.a);'));
  };
  return mat;
}

// ---------------- wheat ----------------
// A clump of bent stalks 1 high (the instance stretches it to its growth), each with two leaves and a nodding ear.
// aEar: the point an ear grows out of; other vertices carry their own place, so that growing leaves them alone.
export function wheatShape(rng) {
  const B = new Build(), own = (p) => ({ aEar: p.toArray() });
  for (let i = 0; i < 11; i++) {
    const a = i * TURN + rng(), r = 0.05 + 0.24 * Math.sqrt(rng()), out = V(Math.cos(a), 0, Math.sin(a)), h = 0.78 + rng() * 0.16, k = 0.82 + rng() * 0.36;
    const line = arc(out.clone().multiplyScalar(r), out.clone().multiplyScalar(0.1 + rng() * 0.14).setY(1).normalize(), h, 0, 3).map((p, j) => p.addScaledVector(out, 0.012 * j * j));
    B.ribbon(line, () => 0.0055, V(Math.cos(a * 2.7), 0, Math.sin(a * 2.7)), (t) => grey([1, 1, 1], k * (0.4 + 0.55 * t)), own);
    for (const [j, turn] of [[0, a * 1.9], [1, a * 1.9 + 2.6]]) {
      const way = V(Math.cos(turn), 1.3, Math.sin(turn)).normalize();
      B.ribbon(arc(line[j], way, 0.42, 0.16, 2), (t) => 0.0095 * (1 - t), V(-way.z, 0, way.x).normalize(), (t) => grey([0.9, 0.95, 0.9], k * (0.45 + 0.4 * t)), own);
    }
    const top = line[3], nod = out.clone().multiplyScalar(0.55 + rng() * 0.5).setY(0.8).normalize();
    B.rod(arc(top, nod, 0.125, 0.035, 3), (t) => [0.003, 0.0125, 0.010, 0.001][Math.round(t * 3)], 3, (t) => grey([1.12, 1.05, 0.95], k * (0.75 + 0.3 * t)), () => ({ aEar: top.toArray() }));
  }
  const g = B.done(), n = g.attributes.normal;
  for (let i = 0; i < n.count; i++) n.setXYZ(i, n.getX(i) * 0.5, n.getY(i) * 0.5 + 0.7, n.getZ(i) * 0.5);
  g.normalizeNormals();
  return g;
}
export function wheatMaterial() {
  const mat = patch(new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }), { crown: 0.75, wind: 0.13 }), base = mat.onBeforeCompile;
  mat.customProgramCacheKey = () => 'wheat';
  mat.onBeforeCompile = (sh) => {
    base(sh);
    sh.vertexShader = 'attribute vec3 aEar;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      transformed = mix(aEar, transformed, smoothstep(0.5, 0.85, length(instanceMatrix[1].xyz)));`); // ears swell from about half height
  };
  return mat;
}
