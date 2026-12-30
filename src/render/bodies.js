// Body shapes: people (lofted rings around the limbs, clothes with folds) and animals (parts melted together with
// distance formulas), each one smooth skin over a skeleton. A shape is built once, on first use, and shared: paint()
// gives a figure its own colours over the shared points. Also the dyes and the cloth, fur and skin material.
import * as THREE from 'three';
import { clamp, smoothstep } from '../core/rng.js';

const { sin, cos, abs, sqrt, exp, max, min, round, hypot, PI } = Math;

// ------------- skeletons -------------
// [name, parent, x, y, z] rest offsets, feet at y 0, facing +z.
export const BONES = [
  ['pelvis', null, 0, 0.86, 0], ['chest', 'pelvis', 0, 0.1, 0], ['head', 'chest', 0, 0.56, 0],
  ['thighL', 'pelvis', -0.1, 0, 0], ['kneeL', 'thighL', 0, -0.42, 0], ['footL', 'kneeL', 0, -0.4, 0],
  ['thighR', 'pelvis', 0.1, 0, 0], ['kneeR', 'thighR', 0, -0.42, 0], ['footR', 'kneeR', 0, -0.4, 0],
  ['armL', 'chest', -0.22, 0.48, 0], ['elbowL', 'armL', 0, -0.29, 0],
  ['armR', 'chest', 0.22, 0.48, 0], ['elbowR', 'armR', 0, -0.29, 0],
];
const BI = Object.fromEntries(BONES.map((b, i) => [b[0], i]));
const SHOULDER = 0.22;

// How far ahead of the hip a walking foot is (1 = heel strike, -1 = push-off): even while it is planted (sin q falling
// from 1 to -1), so it does not slide, and a smooth swing forward that meets it at the same pace.
export function stride(q) {
  const u = (((q - PI / 2) / PI) % 2 + 2) % 2;
  if (u < 1) return 1 - 2 * u;
  const t = u - 1;
  return -(2 * t ** 3 - 3 * t * t + 1) - 2 * (t ** 3 - 2 * t * t + t) + (3 * t * t - 2 * t ** 3) - 2 * (t ** 3 - t * t);
}

// ------------- colours and material -------------
// What a vertex is made of; the paint maps each to [r, g, b, a], a = how woven or furry it is (1 cloth, 0 skin).
export const SLOT = { skin: 0, hair: 1, cloth: 2, hose: 3, shoe: 4, sole: 5, leather: 6, linen: 7, hat: 8, metal: 9, eye: 10, lip: 11, straw: 12, white: 13 };
// Madder, woad, weld, the greens of weld over woad, walnut, and undyed wool from cream to grey.
export const DYES = [0x7c564b, 0x8e6c5f, 0x5a636b, 0x767d81, 0x96885d, 0x827858, 0x666a52, 0x777961, 0x615447, 0x7a6a5a, 0xa69c8a, 0x76726e];
const _c = new THREE.Color(), _hsl = {};
// A colour as a plant dye would give it: barely saturated, neither glaring nor
// near black (the film pass adds contrast and colour back).
export function dull(hex) {
  _c.set(hex).getHSL(_hsl, THREE.SRGBColorSpace);
  const cold = _hsl.h > 0.5 && _hsl.h < 0.8 ? 0.4 : 1; // sky light turns blues bluer
  return _c.setHSL(_hsl.h, min(_hsl.s * 0.35, 0.15) * cold, clamp(_hsl.l, 0.28, 0.48), THREE.SRGBColorSpace).getHex();
}
export const rgba = (hex, a) => { _c.set(hex); return [_c.r, _c.g, _c.b, a]; };

// Weave (threads near by, uneven dye and wear from afar), fur and skin in one program, drawn in the rest pose's own
// space so the pattern stays on the body as it moves.
export const BODY = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 });
BODY.customProgramCacheKey = () => 'body';
BODY.onBeforeCompile = (sh) => {
  sh.vertexShader = ('varying vec3 vRest; varying vec3 vRestN;\n' + sh.vertexShader)
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRest = position; vRestN = normal;');
  sh.fragmentShader = (/* glsl */ `varying vec3 vRest; varying vec3 vRestN;
    float bHash(vec3 p) { p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
    float bNoise(vec3 p) {
      vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
      return mix(mix(mix(bHash(i), bHash(i + vec3(1, 0, 0)), f.x), mix(bHash(i + vec3(0, 1, 0)), bHash(i + vec3(1, 1, 0)), f.x), f.y),
        mix(mix(bHash(i + vec3(0, 0, 1)), bHash(i + vec3(1, 0, 1)), f.x), mix(bHash(i + vec3(0, 1, 1)), bHash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
    }\n` + sh.fragmentShader)
    .replace('#include <color_fragment>', /* glsl */ `#include <color_fragment>
      float bWoven = 1.0;
      #ifdef USE_COLOR_ALPHA
        bWoven = vColor.a;
        float bPx = length(fwidth(vRest)); // metres of body per pixel: a pattern fades before it would shimmer
        float bCloth = smoothstep(0.7, 1.0, bWoven), bFur = smoothstep(0.2, 0.5, bWoven) * (1.0 - bCloth);
        vec2 bT = vec2(abs(vRestN.x) > abs(vRestN.z) ? vRest.z : vRest.x, vRest.y) * 100.0;
        float bWeave = sin(bT.x * 6.2832) * sin(bT.y * 6.2832) * smoothstep(0.007, 0.003, bPx);
        float bSlub = (bNoise(vRest * vec3(150.0, 22.0, 150.0)) - 0.5) * smoothstep(0.012, 0.004, bPx);
        float bDye = bNoise(vRest * 9.0) - 0.5;
        float bHair = (bNoise(vRest * vec3(110.0, 60.0, 26.0)) - 0.5) * smoothstep(0.02, 0.006, bPx);
        diffuseColor.rgb *= 1.0 + bCloth * (0.16 * bWeave + 0.4 * bSlub + 0.3 * bDye) + bFur * (0.6 * bHair + 0.25 * bDye);
      #endif`)
    .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(0.55, 0.93, bWoven);');
};

// A figure's own geometry: the shape's points, colour(slot, x, y, z, ny) for each. Free it with unpaint().
export function paint(shape, colour) {
  const n = shape.slot.length, col = new Float32Array(n * 4), { pos, nor, shade, slot } = shape;
  for (let i = 0; i < n; i++) {
    const c = colour(slot[i], pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2], nor[i * 3 + 1]), k = shade[i];
    col[i * 4] = c[0] * k; col[i * 4 + 1] = c[1] * k; col[i * 4 + 2] = c[2] * k; col[i * 4 + 3] = c[3];
  }
  const g = new THREE.BufferGeometry();
  g.setIndex(shape.index);
  for (const k in shape.shared) g.setAttribute(k, shape.shared[k]);
  g.setAttribute('color', new THREE.BufferAttribute(col, 4));
  if (shape.morph) { Object.assign(g.morphAttributes, shape.morph); g.morphTargetsRelative = true; }
  return g;
}
// dispose() drops the buffers of every attribute it finds, so the shared ones are taken out first.
export function unpaint(g) {
  g.setIndex(null);
  for (const k of ['position', 'normal', 'skinIndex', 'skinWeight']) g.deleteAttribute(k);
  g.dispose();
}

const newShape = () => ({ pos: [], idx: [], si: [], sw: [], slot: [], shade: [] });
// w: [bone, weight, bone, weight, ...], any sum
function vertex(S, x, y, z, slot, shade, w) {
  S.pos.push(x, y, z); S.slot.push(slot); S.shade.push(shade);
  let sum = 0;
  for (let i = 1; i < w.length; i += 2) sum += w[i];
  for (let i = 0; i < 8; i += 2) { S.si.push(w[i] ?? 0); S.sw.push((w[i + 1] ?? 0) / sum); }
}
function finish(S) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(S.pos, 3));
  g.setIndex(S.idx);
  g.computeVertexNormals();
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(S.si, 4));
  g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(S.sw, 4));
  return { ...S, nor: g.attributes.normal.array, index: g.index, shared: { ...g.attributes } };
}
// Triangles between rows of n points; rows run away from the viewer's top, points turn from +z to +x.
function skinRows(S, base, rows, n) {
  for (let i = 0; i < rows - 1; i++) for (let j = 0; j < n; j++) {
    const a = base + i * n + j, c = base + i * n + ((j + 1) % n), b = a + n, d = c + n;
    S.idx.push(a, b, c, c, b, d);
  }
}

// ------------- lofts -------------
const spline = (a, b, c, d, t) => b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
const bend = (v, e) => (e === 1 ? v : Math.sign(v) * abs(v) ** e);
// A skin over level rings, top to bottom. keys: [y, centre x, centre z, half width, half depth]; o.w(x, y, z) = bone
// weights; o.slot and o.shade take (turn from the front -PI..PI, y); o.out(turn, y, row 0..1) moves the skin outward;
// o.square(y) flattens the front and back of the ring (0 oval .. 1).
function loft(S, L, keys, turn, o) {
  const n = max(4, round(turn * L.seg)), rows = max(2, round((keys.length - 1) * (o.fine ? L.rows * o.fine : L.rows))) + 1, base = S.slot.length;
  const val = (f, s) => (typeof f === 'function' ? f : () => f ?? s);
  const slot = val(o.slot, 0), shade = val(o.shade, 1), out = val(o.out, 0), square = val(o.square, 0), k = [];
  for (let i = 0; i < rows; i++) {
    const u = (i / (rows - 1)) * (keys.length - 1), a = min(keys.length - 2, Math.floor(u)), t = u - a;
    for (let c = 0; c < 5; c++) k[c] = spline(keys[max(0, a - 1)][c], keys[a][c], keys[a + 1][c], keys[min(keys.length - 1, a + 2)][c], t);
    for (let j = 0; j < n; j++) {
      const th = (j / n) * PI * 2, q = th > PI ? th - PI * 2 : th, d = out(q, k[0], i / (rows - 1));
      const e = 1 - 0.3 * square(k[0]), x = k[1] + bend(sin(th), e) * max(0.0005, k[3] + d), z = k[2] + bend(cos(th), e) * max(0.0005, k[4] + d);
      vertex(S, x, k[0], z, slot(q, k[0]), shade(q, k[0]), o.w(x, k[0], z));
    }
  }
  skinRows(S, base, rows, n);
}
// A round-ended rod through pts [x, y, z, radius]; o.flat squashes it across.
function rod(S, L, pts, turn, o) {
  const n = max(4, round(turn * L.seg)), base = S.slot.length, m = pts.length, flat = o.flat ?? 1;
  const rows = [], dir = (a, b) => { const v = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], l = hypot(...v) || 1; return v.map((e) => e / l); };
  for (let i = 0; i < m; i++) {
    const T = dir(pts[max(0, i - 1)], pts[min(m - 1, i + 1)]), p = pts[i];
    if (!i) for (const a of [PI / 2, PI / 4]) rows.push([p, T, -sin(a), cos(a)]);
    rows.push([p, T, 0, 1]);
    if (i === m - 1) for (const a of [PI / 4, PI / 2]) rows.push([p, T, sin(a), cos(a)]);
  }
  const all = dir(pts[0], pts[m - 1]), up = abs(all[0]) < 0.8 ? [1, 0, 0] : [0, 0, 1];
  for (const [p, T, along, r] of rows) {
    let A = [up[1] * T[2] - up[2] * T[1], up[2] * T[0] - up[0] * T[2], up[0] * T[1] - up[1] * T[0]];
    const l = hypot(...A); A = A.map((e) => e / l);
    const B = [A[1] * T[2] - A[2] * T[1], A[2] * T[0] - A[0] * T[2], A[0] * T[1] - A[1] * T[0]];
    for (let j = 0; j < n; j++) {
      const th = (j / n) * PI * 2, a = cos(th) * r * p[3] * flat, b = sin(th) * r * p[3], c = along * p[3];
      const x = p[0] + A[0] * a + B[0] * b + T[0] * c, y = p[1] + A[1] * a + B[1] * b + T[1] * c, z = p[2] + A[2] * a + B[2] * b + T[2] * c;
      vertex(S, x, y, z, o.slot, o.shade ?? 1, typeof o.w === 'function' ? o.w(x, y, z) : o.w);
    }
  }
  skinRows(S, base, rows.length, n);
}
const ball = (S, L, x, y, z, r, turn, o) => rod(S, L, [[x, y + 1e-4, z, r], [x, y - 1e-4, z, r]], turn, o);

// The front of the skirt in linen: its own triangles on copies of the skirt's points, so the edge stays sharp, it
// bends exactly as the skirt does (nothing pokes through, sitting or riding) and it is there at every detail level.
function apron(S) {
  const copies = new Map();
  const linen = (i) => {
    if (!copies.has(i)) {
      copies.set(i, S.slot.length);
      S.pos.push(...S.pos.slice(i * 3, i * 3 + 3)); S.si.push(...S.si.slice(i * 4, i * 4 + 4)); S.sw.push(...S.sw.slice(i * 4, i * 4 + 4));
      S.slot.push(SLOT.linen); S.shade.push(S.shade[i]);
    }
    return copies.get(i);
  };
  for (let t = 0; t < S.idx.length; t += 3) {
    const tri = S.idx.slice(t, t + 3);
    // every corner inside, so both halves of a quad agree and the edges run straight along the rows and columns
    const inside = (i) => S.pos[i * 3 + 1] > 0.3 && S.pos[i * 3 + 1] < 1.17 && abs(Math.atan2(S.pos[i * 3], S.pos[i * 3 + 2])) < 0.8;
    if (tri.every(inside)) tri.forEach((i, k) => { S.idx[t + k] = linen(i); });
  }
}

// ------------- people -------------
const LODS = [{ seg: 0.8, rows: 1.5 }, { seg: 0.42, rows: 1 }, { seg: 0.16, rows: 0.5 }];
const bell = (x, s) => exp(-(x * x) / (s * s));
const on = (bone) => { const w = [BI[bone], 1]; return () => w; };
// Cloth folds: ridges of uneven width around the body.
const folds = (q, s = 0) => 0.55 * sin(5 * q + 1 + s) + 0.4 * sin(8 * q + 2.3 - s) + 0.3 * sin(13 * q + 0.7 + 2 * s);

// Trunk and skirt: chest over pelvis; below the hips each half follows its thigh, and below the knees the shin, so a
// skirt swings with the stride, spreads over a saddle and falls over the lap.
function trunk(x, y) {
  if (y > 0.92) { const c = smoothstep(0.93, 1.08, y); return [BI.chest, c, BI.pelvis, 1 - c]; }
  const leg = 0.94 * (1 - smoothstep(0.5, 0.92, y)), R = smoothstep(-0.11, 0.11, x), kn = 0.9 * (1 - smoothstep(0.24, 0.5, y));
  const all = [BI.pelvis, 1 - leg, BI.thighL, leg * (1 - R) * (1 - kn), BI.thighR, leg * R * (1 - kn), BI.kneeL, leg * (1 - R) * kn, BI.kneeR, leg * R * kn];
  if (y < 0.5) return all.slice(2);
  return all.slice(0, 6);
}

const TUNIC = [[1.545, 0, -0.012, 0.055, 0.058], [1.53, 0, -0.012, 0.074, 0.073], [1.513, 0, -0.014, 0.112, 0.081], [1.488, 0, -0.012, 0.166, 0.088], [1.455, 0, -0.01, 0.212, 0.096], [1.42, 0, -0.006, 0.224, 0.107],
  [1.37, 0, 0, 0.21, 0.12], [1.27, 0, 0.004, 0.186, 0.126], [1.15, 0, 0.004, 0.172, 0.12], [1.05, 0, 0.004, 0.17, 0.122], [0.985, 0, 0, 0.158, 0.113], [0.93, 0, 0, 0.174, 0.128],
  [0.84, 0, 0, 0.194, 0.148], [0.74, 0, 0, 0.212, 0.164], [0.63, 0, 0, 0.23, 0.18], [0.575, 0, 0, 0.238, 0.187], [0.565, 0, 0, 0.226, 0.176], [0.6, 0, 0, 0.2, 0.15], [0.72, 0, 0, 0.1, 0.08]];
const DRESS = [[1.52, 0, -0.012, 0.062, 0.062], [1.51, 0, -0.012, 0.1, 0.077], [1.485, 0, -0.012, 0.152, 0.086], [1.452, 0, -0.01, 0.198, 0.093], [1.415, 0, -0.006, 0.21, 0.105],
  [1.37, 0, 0.004, 0.194, 0.116], [1.29, 0, 0.018, 0.172, 0.13], [1.2, 0, 0.012, 0.152, 0.114], [1.09, 0, 0, 0.138, 0.1], [1.0, 0, -0.004, 0.158, 0.12], [0.9, 0, -0.008, 0.188, 0.152],
  [0.75, 0, 0, 0.212, 0.182], [0.55, 0, 0, 0.24, 0.215], [0.32, 0, 0, 0.272, 0.25], [0.11, 0, 0, 0.3, 0.28], [0.095, 0, 0, 0.288, 0.268], [0.14, 0, 0, 0.25, 0.23], [0.4, 0, 0, 0.12, 0.1]];

const HEAD = [[1.845, 0, -0.012, 0.004, 0.004], [1.84, 0, -0.012, 0.03, 0.036], [1.82, 0, -0.01, 0.056, 0.068], [1.785, 0, -0.008, 0.072, 0.092], [1.75, 0, -0.006, 0.077, 0.1], [1.715, 0, -0.005, 0.077, 0.1],
  [1.68, 0, -0.002, 0.073, 0.097], [1.65, 0, 0.004, 0.067, 0.09], [1.625, 0, 0.012, 0.059, 0.081], [1.6, 0, 0.022, 0.047, 0.066], [1.585, 0, 0.012, 0.045, 0.054], [1.56, 0, -0.012, 0.05, 0.053], [1.5, 0, -0.012, 0.058, 0.058], [1.46, 0, -0.012, 0.062, 0.06]];
const face = (q, y) => 0.027 * bell(q, 0.17) * (y > 1.677 ? smoothstep(1.74, 1.677, y) : smoothstep(1.655, 1.677, y))
  + 0.006 * bell(q, 0.6) * bell(y - 1.742, 0.013) - 0.012 * bell(abs(q) - 0.37, 0.17) * bell(y - 1.714, 0.015)
  + 0.006 * bell(q, 0.26) * bell(y - 1.637, 0.01) + 0.009 * bell(q, 0.4) * bell(y - 1.602, 0.014) + 0.005 * bell(abs(q) - 0.65, 0.3) * bell(y - 1.68, 0.024);
// Hair, scarf and hood are shells just outside the head that dive under the skin inside a face opening.
const opening = (q, y, side, top, low = 0) => smoothstep(side + 0.12, side - 0.12, abs(q)) * smoothstep(top + 0.012, top - 0.012, y) * smoothstep(low - 0.012, low + 0.012, y);
const shell = (d, rows = 11) => [[HEAD[0][0] + d + 0.002, 0, HEAD[0][2], 0.001, 0.001], ...HEAD.slice(0, rows).map(([y, x, z, a, b], i) => [y + d * (i < 3 ? 1 : 0), x, z - d * 0.2, a + d, b + d])];

function topping(S, L, top, beard, near) {
  const { hair, linen, hat, straw, white } = SLOT, head = on('head');
  const under = top !== 'scarf' && top !== 'hood';
  if (under) loft(S, L, shell(0.014), 34, { slot: hair, w: head, shade: (q, y) => 0.85 + 0.2 * sin(q * 23 + 5 * sin(y * 30)) * near + 1.2 * max(0, y - 1.72),
    out: (q, y) => 0.004 * sin(q * 9) * sin(y * 60 + q * 3) - 0.045 * opening(q, y, 1.12, 1.782 - 0.05 * q * q) });
  if (beard) loft(S, L, [[1.672, 0, 0.004, 0.07, 0.094], [1.65, 0, 0.008, 0.073, 0.1], [1.62, 0, 0.016, 0.07, 0.098], [1.59, 0, 0.026, 0.06, 0.086], [1.56, 0, 0.04, 0.046, 0.062], [1.535, 0, 0.055, 0.026, 0.034], [1.525, 0, 0.06, 0.002, 0.002]], 28,
    { slot: hair, w: head, shade: (q) => 0.9 + 0.2 * sin(q * 19) * near, out: (q, y) => -0.05 * smoothstep(1.25, 1.5, abs(q)) - 0.02 * bell(q, 0.26) * bell(y - 1.638, 0.009) + 0.003 * sin(q * 15) });
  if (top === 'braid') rod(S, L, [[0, 1.64, -0.1, 0.034], [0, 1.58, -0.125, 0.03], [0.004, 1.5, -0.135, 0.032], [-0.003, 1.42, -0.14, 0.026], [0.004, 1.34, -0.14, 0.03], [-0.003, 1.26, -0.138, 0.023], [0, 1.2, -0.134, 0.026], [0, 1.16, -0.132, 0.01]], 9,
    { slot: hair, shade: 0.85, w: (x, y) => { const c = smoothstep(1.62, 1.45, y); return [BI.head, 1 - c, BI.chest, c]; } });
  if (top === 'scarf') loft(S, L, [...shell(0.022, 9), [1.585, 0, 0, 0.076, 0.09], [1.55, 0, -0.008, 0.084, 0.092], [1.515, 0, -0.01, 0.112, 0.108], [1.485, 0, -0.008, 0.152, 0.126], [1.462, 0, -0.006, 0.178, 0.134], [1.456, 0, -0.006, 0.166, 0.124]], 36,
    { slot: linen, shade: (q, y) => 0.9 + 0.1 * folds(q) * near, w: (x, y) => { const c = smoothstep(1.6, 1.5, y); return [BI.head, 1 - c, BI.chest, c]; },
      out: (q, y) => 0.012 * folds(q) * smoothstep(1.62, 1.48, y) - 0.06 * opening(q, y, 0.88, 1.79, 1.592) });
  if (top === 'straw') loft(S, L, [[1.902, 0, -0.01, 0.002, 0.002], [1.9, 0, -0.01, 0.055, 0.06], [1.885, 0, -0.01, 0.084, 0.092], [1.84, 0, -0.01, 0.093, 0.103], [1.806, 0, -0.01, 0.098, 0.108], [1.8, 0, -0.01, 0.13, 0.14], [1.792, 0, -0.01, 0.2, 0.21], [1.776, 0, -0.01, 0.258, 0.268],
    [1.768, 0, -0.01, 0.258, 0.268], [1.784, 0, -0.01, 0.2, 0.21], [1.79, 0, -0.01, 0.1, 0.11]], 34,
  { slot: straw, w: head, shade: (q, y) => (y < 1.812 && y > 1.8 ? 0.5 : 0.9 + 0.1 * sin(y * 900)), out: (q, y) => 0.012 * sin(2 * q + 0.6) * smoothstep(1.8, 1.77, y) });
  if (top === 'hood') {
    loft(S, L, [[1.895, 0, -0.07, 0.004, 0.004], [1.885, 0, -0.055, 0.04, 0.06], [1.85, 0, -0.03, 0.078, 0.104], [1.8, 0, -0.012, 0.1, 0.13], [1.74, 0, -0.004, 0.106, 0.134], [1.68, 0, 0, 0.102, 0.128], [1.63, 0, 0.002, 0.094, 0.116], [1.59, 0, 0, 0.09, 0.102], [1.55, 0, -0.006, 0.102, 0.1],
      [1.515, 0, -0.01, 0.15, 0.118], [1.48, 0, -0.01, 0.212, 0.138], [1.43, 0, -0.006, 0.262, 0.156], [1.375, 0, 0, 0.284, 0.17], [1.366, 0, 0, 0.272, 0.16], [1.42, 0, 0, 0.2, 0.12]], 40,
    { slot: hat, shade: (q, y) => 0.88 + 0.14 * folds(q) * near * smoothstep(1.6, 1.45, y), w: (x, y) => { const c = smoothstep(1.62, 1.5, y); return [BI.head, 1 - c, BI.chest, c]; },
      out: (q, y) => 0.012 * folds(q, 1) * smoothstep(1.56, 1.4, y) - 0.085 * opening(q, y, 0.78, 1.81, 1.6) });
    if (L !== LODS[2]) rod(S, L, [[0, 1.87, -0.1, 0.04], [0, 1.83, -0.155, 0.032], [0, 1.74, -0.185, 0.024], [0, 1.64, -0.19, 0.016]], 9, { slot: hat, shade: 0.85, w: [BI.head, 1] }); // the hood's tail
  }
  if (top === 'cap') {
    loft(S, L, [[1.895, 0, -0.015, 0.002, 0.002], [1.89, 0, -0.015, 0.06, 0.07], [1.868, 0.01, -0.015, 0.106, 0.118], [1.835, 0.012, -0.012, 0.114, 0.126], [1.81, 0, -0.01, 0.096, 0.114], [1.79, 0, -0.01, 0.092, 0.112], [1.785, 0, -0.01, 0.08, 0.1]], 28,
      { slot: hat, w: head, shade: (q) => 0.9 + 0.1 * folds(q) * near, out: (q, y) => 0.006 * folds(q) * bell(y - 1.84, 0.03) });
    rod(S, L, [[0.1, 1.8, 0.02, 0.008], [0.125, 1.9, -0.03, 0.022], [0.14, 1.99, -0.12, 0.024], [0.13, 2.04, -0.21, 0.006]], 7, { slot: white, flat: 0.25, w: [BI.head, 1] }); // feather
  }
}

const people = new Map();
// kind: tunic (to the knee, over hose), dress (kirtle and apron) or robe (monk); top: hair, braid, scarf, straw, hood
// or cap; lod 0 near, 1 middle, 2 far.
export function personShape(kind, top, beard, lod) {
  const key = kind + top + beard + lod;
  if (people.has(key)) return people.get(key);
  const S = newShape(), L = LODS[lod], near = lod ? 0 : 1, P = SLOT, long = kind !== 'tunic', wide = kind === 'robe';
  // folds deepen toward the hem; cloth bunches over the belt
  const waist = long ? 1.09 : 0.985, hem = long ? 0.1 : 0.57, depth = (long ? 0.03 : 0.022) * (lod === 2 ? 0 : 1);
  loft(S, L, long ? DRESS : TUNIC, 60, {
    slot: P.cloth, w: trunk, square: (y) => smoothstep(1.1, 1.35, y) * smoothstep(1.53, 1.5, y), // flat across the shoulder blades
    out: (q, y) => depth * folds(q, 0.4 * sin(y * 5)) * smoothstep(waist, hem, y) + near * (0.006 * folds(q, 2 + y * 9) * bell(y - waist - 0.07, 0.07) + 0.004 * sin(y * 34 + 5 * q) * bell(y - 1.3, 0.1)) + (wide ? 0.012 : 0),
    // light on the ridges, dark in the folds, dust and wet at the hem
    shade: (q, y) => (0.92 + 0.28 * near * folds(q, 0.4 * sin(y * 5)) * smoothstep(waist, hem, y)) * (1 - 0.3 * smoothstep(hem + 0.16, hem, y)),
  });
  if (kind === 'dress') { // apron, tied at the waist
    apron(S);
    loft(S, L, [[1.1, 0, 0, 0.145, 0.108], [1.075, 0, 0, 0.15, 0.113], [1.05, 0, 0, 0.152, 0.116]], 30, { slot: P.linen, w: trunk, out: 0.003, shade: 0.85 });
  } else {
    const y = waist, r = long ? [0.15, 0.114] : [0.166, 0.121];
    loft(S, L, [[y + 0.026, 0, 0, r[0] - 0.012, r[1] - 0.012], [y + 0.022, 0, 0, r[0] + 0.004, r[1] + 0.004], [y - 0.022, 0, 0, r[0] + 0.006, r[1] + 0.006], [y - 0.026, 0, 0, r[0] - 0.012, r[1] - 0.012]], 30, { slot: wide ? P.linen : P.leather, w: trunk });
    if (!lod && !wide) {
      ball(S, L, 0, y, r[1] + 0.008, 0.024, 8, { slot: P.metal, flat: 0.4, w: trunk(0, y) });
      loft(S, L, [[y - 0.01, -0.145, 0.09, 0.02, 0.012], [y - 0.03, -0.145, 0.1, 0.045, 0.026], [y - 0.1, -0.147, 0.105, 0.05, 0.034], [y - 0.13, -0.147, 0.1, 0.02, 0.012]], 14, { slot: P.leather, shade: 1.25, w: trunk }); // purse
    }
    if (!lod && wide) rod(S, L, [[0.05, y, 0.13, 0.013], [0.055, y - 0.25, 0.155, 0.012], [0.055, y - 0.42, 0.185, 0.02]], 6, { slot: P.linen, w: trunk }); // the cord's end
  }

  loft(S, L, HEAD, 34, { slot: (q, y) => (abs(q) < 0.32 && abs(y - 1.637) < 0.009 && near ? P.lip : P.skin), w: (x, y) => { const c = smoothstep(1.56, 1.48, y); return [BI.head, 1 - c, BI.chest, c]; }, fine: near ? 1.6 : 1, out: face,
    shade: (q, y) => 1 - 0.22 * bell(abs(q) - 0.37, 0.2) * bell(y - 1.722, 0.018) - 0.25 * smoothstep(1.61, 1.57, y) });
  if (!lod) for (const s of [-1, 1]) {
    ball(S, L, s * 0.034, 1.713, 0.0835, 0.0125, 8, { slot: P.eye, w: [BI.head, 1] });
    ball(S, L, s * 0.079, 1.69, -0.008, 0.021, 8, { slot: P.skin, shade: 0.9, flat: 1.1, w: [BI.head, 1] });
    rod(S, L, [[s * 0.018, 1.738, 0.0985, 0.005], [s * 0.052, 1.738, 0.083, 0.004]], 5, { slot: P.hair, shade: 0.8, w: [BI.head, 1] });
  }
  topping(S, L, top, beard, near);

  for (const [s, side] of [[-1, 'L'], [1, 'R']]) {
    const thigh = BI['thigh' + side], kneeB = BI['knee' + side], arm = BI['arm' + side], elbow = BI['elbow' + side], foot = BI['foot' + side];
    const legW = (x, y) => { const k = smoothstep(0.51, 0.37, y); return [thigh, 1 - k, kneeB, k]; };
    loft(S, L, [[0.9, 0.09, 0, 0.02, 0.02], [0.88, 0.095, 0, 0.078, 0.082], [0.78, 0.097, 0, 0.083, 0.088], [0.64, 0.1, 0.002, 0.07, 0.076], [0.51, 0.1, 0.004, 0.056, 0.061], [0.44, 0.1, 0.005, 0.053, 0.059], [0.37, 0.1, -0.006, 0.05, 0.056],
      [0.29, 0.101, -0.012, 0.052, 0.057], [0.19, 0.1, -0.01, 0.042, 0.045], [0.1, 0.1, -0.006, 0.034, 0.037], [0.07, 0.1, -0.006, 0.03, 0.03]].slice(long ? 4 : 0).map((k) => [k[0], s * k[1], k[2], k[3], k[4]]), 16,
    { slot: P.hose, w: legW, shade: (q, y) => 1 - 0.3 * smoothstep(0.35, 0.1, y), out: (q, y) => near * (0.004 * sin(y * 95 + 2 * sin(q)) * (bell(y - 0.44, 0.07) + bell(y - 0.13, 0.05))) });
    const footW = (x, y) => { const k = smoothstep(0.16, 0.1, y); return [foot, k, kneeB, 1 - k]; };
    const toe = (q, y) => -0.013 * bell(abs(q) - 0.75, 0.45) * smoothstep(0.08, 0.05, y); // the sides narrow toward the toe
    loft(S, L, [[0.165, 0, -0.012, 0.043, 0.046], [0.16, 0, -0.012, 0.05, 0.053], [0.12, 0, -0.012, 0.045, 0.05], [0.09, 0, -0.002, 0.044, 0.064], [0.065, 0, 0.022, 0.046, 0.094], [0.04, 0, 0.038, 0.049, 0.118], [0.02, 0, 0.042, 0.049, 0.126]].map((k) => [k[0], s * 0.102, k[2], k[3], k[4]]), 18, { slot: P.shoe, w: footW, out: toe });
    loft(S, L, [[0.024, 0, 0.042, 0.04, 0.115], [0.022, 0, 0.042, 0.055, 0.133], [0.003, 0, 0.042, 0.055, 0.133], [0, 0, 0.042, 0.045, 0.12], [0, 0, 0.042, 0.002, 0.002]].map((k) => [k[0], s * 0.102, k[2], k[3], k[4]]), 18, { slot: P.sole, w: footW, out: toe });
    const w = wide ? 0.03 : 0, armW = (x, y) => { const k = smoothstep(1.21, 1.09, y); return [arm, 1 - k, elbow, k]; };
    // the shoulder is a ball about its joint, so it stays seated in the trunk however far the arm swings
    loft(S, L, [[1.485, -0.012, 0, 0.004, 0.004], [1.48, -0.01, 0, 0.024, 0.032], [1.46, -0.006, 0, 0.044, 0.053], [1.425, 0, 0, 0.055, 0.064], [1.36, 0, 0, 0.055, 0.063], [1.26, 0, 0, 0.051, 0.056], [1.15, 0, 0, 0.047, 0.05], [1.05, 0, 0.002, 0.044 + w * 0.6, 0.047 + w],
      [0.96, 0, 0.005, 0.039 + w, 0.041 + w * 1.6], [0.93, 0, 0.006, 0.04 + w, 0.042 + w * 1.7], [0.926, 0, 0.006, 0.033 + w, 0.035 + w * 1.6], [0.96, 0, 0.006, 0.024, 0.026]].map((k) => [k[0], s * (SHOULDER + k[1]), k[2], k[3], k[4]]), 16,
    { slot: P.cloth, w: armW, shade: (q, y) => 0.96 - 0.15 * smoothstep(0.98, 0.93, y), out: (q, y) => near * 0.0045 * sin(y * 85 + 3 * sin(q + 1)) * (bell(y - 1.15, 0.08) + 0.8 * bell(y - 0.98, 0.05) + 0.4 * bell(y - 1.38, 0.05)) });
    const hand = [elbow, 1];
    // a loosely closed hand, its grip where the tools sit
    loft(S, L, [[0.97, 0, 0.006, 0.024, 0.027], [0.925, 0, 0.008, 0.023, 0.028], [0.895, 0, 0.012, 0.025, 0.039], [0.862, 0, 0.018, 0.029, 0.045], [0.832, s * -0.006, 0.02, 0.03, 0.042], [0.81, s * -0.012, 0.02, 0.022, 0.034], [0.803, s * -0.013, 0.02, 0.004, 0.006]].map((k) => [k[0], s * SHOULDER + k[1], k[2], k[3], k[4]]), 12,
      { slot: P.skin, w: () => hand, shade: (q, y) => 1 - 0.1 * near * (y < 0.85 ? 0.5 + 0.5 * cos(q * 8) : 0) });
    if (lod < 2) rod(S, L, [[s * (SHOULDER - 0.008), 0.888, 0.045, 0.013], [s * (SHOULDER - 0.014), 0.85, 0.068, 0.0125], [s * (SHOULDER - 0.026), 0.826, 0.066, 0.01]], 7, { slot: P.skin, w: hand });
  }
  const shape = finish(S);
  people.set(key, shape);
  return shape;
}

// ------------- animals -------------
// Skeleton: body, neck, four upper legs and four lower legs, in the order left front, right front, left hind, right
// hind (hens: two legs, on the front pair). ANIMAL[kind]: where the joints are, and the parts: smooth solids melted
// into one body. Parts are given for the right half and mirrored; b = the bone they follow.
const B = { body: 0, neck: 1, front: 2, hind: 4, shin: 6, hock: 8 };
const COAT = 0, POINT = 1, HORN = 2, DARK = 3, MANE = 4, PALE = 5, RED = 6, WOOD = 7;
const cap = (b, s, k, A, Z, ra, rb) => ({ b, s, k, x: A[0], y: A[1], z: A[2], dx: Z[0] - A[0], dy: Z[1] - A[1], dz: Z[2] - A[2], l2: (Z[0] - A[0]) ** 2 + (Z[1] - A[1]) ** 2 + (Z[2] - A[2]) ** 2, ra, dr: rb - ra });
const egg = (b, s, k, C, R) => ({ b, s, k, x: C[0], y: C[1], z: C[2], rx: R[0], ry: R[1], rz: R[2], egg: true });
function dist(p, x, y, z) {
  const X = x - p.x, Y = y - p.y, Z = z - p.z;
  if (p.egg) {
    const a = X / p.rx, b = Y / p.ry, c = Z / p.rz, k = sqrt(a * a + b * b + c * c), g = sqrt((a / p.rx) ** 2 + (b / p.ry) ** 2 + (c / p.rz) ** 2);
    return g < 1e-9 ? -min(p.rx, p.ry, p.rz) : (k * (k - 1)) / g;
  }
  const h = clamp((X * p.dx + Y * p.dy + Z * p.dz) / p.l2, 0, 1), a = X - p.dx * h, b = Y - p.dy * h, c = Z - p.dz * h;
  return sqrt(a * a + b * b + c * c) - p.ra - p.dr * h;
}
// A leg from hip through knee and pastern to the hoof.
const leg = (up, low, hip, mid, foot, r, hoof, s = POINT) => [
  cap(up, COAT, 0.09, hip, mid, r[0], r[1]), cap(low, s, 0.03, mid, [foot[0], foot[1] + hoof * 2.2, foot[2]], r[1] * 1.04, r[2]),
  egg(low, s, 0.02, mid, [r[1] * 1.12, r[1] * 1.5, r[1] * 1.2]), cap(low, DARK, 0.012, [foot[0], hoof * 1.5, foot[2]], [foot[0], hoof * 0.72, foot[2] + hoof * 0.5], hoof * 0.72, hoof * 0.95)];

const ANIMAL = {
  deer: { cell: 0.042, graze: [0.4, 0.4, 1.68, 0.78], hip: [[0.11, 0.95, 0.42], [0.11, 0.98, -0.44]], knee: [[0.11, 0.5, 0.43], [0.12, 0.52, -0.55]], neck: [1.18, 0.48], len: 0.88,
    parts: [egg(B.body, COAT, 0, [0, 1.07, -0.02], [0.19, 0.225, 0.56]), egg(B.body, COAT, 0.12, [0, 1.07, 0.4], [0.17, 0.25, 0.25]), egg(B.body, COAT, 0.12, [0, 1.12, -0.42], [0.175, 0.21, 0.24]),
      cap(B.neck, COAT, 0.14, [0, 1.16, 0.5], [0, 1.6, 0.72], 0.135, 0.075), egg(B.neck, COAT, 0.05, [0, 1.68, 0.78], [0.078, 0.085, 0.12]), cap(B.neck, COAT, 0.05, [0, 1.67, 0.82], [0, 1.6, 1.02], 0.062, 0.036), egg(B.neck, DARK, 0.01, [0, 1.61, 1.045], [0.026, 0.022, 0.018]),
      egg(B.body, PALE, 0.03, [0, 1.13, -0.63], [0.1, 0.13, 0.05]),
      ...leg(B.front, B.shin, [0.1, 0.98, 0.42], [0.11, 0.5, 0.43], [0.11, 0, 0.42], [0.085, 0.034, 0.024], 0.034), ...leg(B.hind, B.hock, [0.1, 1.0, -0.42], [0.12, 0.52, -0.55], [0.12, 0, -0.5], [0.125, 0.036, 0.025], 0.034)],
    rods: [[B.body, PALE, 0.6, [0, 1.24, -0.62, 0.035], [0, 1.12, -0.7, 0.03]], [B.neck, COAT, 0.3, [0.06, 1.74, 0.72, 0.03], [0.14, 1.79, 0.69, 0.05], [0.21, 1.82, 0.67, 0.014]], [B.neck, DARK, 1, [0.066, 1.69, 0.85, 0.016], [0.066, 1.6899, 0.85, 0.016]]] },
  sheep: { cell: 0.036, hip: [[0.11, 0.4, 0.22], [0.11, 0.4, -0.24]], knee: [[0.11, 0.22, 0.22], [0.11, 0.24, -0.27]], neck: [0.68, 0.28], len: 0.4, wool: 0.03,
    parts: [egg(B.body, COAT, 0, [0, 0.6, -0.02], [0.25, 0.235, 0.41]), egg(B.body, COAT, 0.1, [0, 0.62, 0.22], [0.2, 0.22, 0.2]), egg(B.body, COAT, 0.1, [0, 0.62, -0.25], [0.21, 0.21, 0.2]), cap(B.neck, COAT, 0.1, [0, 0.68, 0.32], [0, 0.82, 0.45], 0.15, 0.1),
      egg(B.neck, COAT, 0.03, [0, 0.93, 0.46], [0.07, 0.05, 0.08]), egg(B.neck, POINT, 0.02, [0, 0.87, 0.52], [0.066, 0.078, 0.1]), cap(B.neck, POINT, 0.04, [0, 0.85, 0.55], [0, 0.77, 0.67], 0.055, 0.036),
      ...leg(B.front, B.shin, [0.11, 0.42, 0.22], [0.11, 0.22, 0.22], [0.11, 0, 0.22], [0.06, 0.032, 0.024], 0.03), ...leg(B.hind, B.hock, [0.11, 0.42, -0.23], [0.11, 0.24, -0.27], [0.11, 0, -0.25], [0.08, 0.034, 0.024], 0.03)],
    rods: [[B.neck, POINT, 0.35, [0.055, 0.905, 0.49, 0.022], [0.115, 0.89, 0.475, 0.034], [0.165, 0.855, 0.47, 0.012]], [B.body, COAT, 1, [0, 0.72, -0.42, 0.04], [0, 0.56, -0.46, 0.035], [0, 0.44, -0.46, 0.02]], [B.neck, DARK, 1, [0.055, 0.875, 0.585, 0.013], [0.055, 0.8749, 0.585, 0.013]]] },
  hen: { cell: 0.0185, hip: [[0.05, 0.2, 0.01], [0, 0.2, 0]], knee: [[0.05, 0.1, -0.01], [0, 0.1, 0]], neck: [0.36, 0.1], len: 0.2, wool: 0.006,
    parts: [egg(B.body, COAT, 0, [0, 0.29, 0], [0.105, 0.115, 0.165]), egg(B.body, COAT, 0.05, [0, 0.3, 0.09], [0.085, 0.1, 0.09]), cap(B.body, COAT, 0.05, [0, 0.33, -0.12], [0, 0.44, -0.24], 0.06, 0.028), cap(B.body, MANE, 0.02, [0, 0.4, -0.2], [0, 0.5, -0.27], 0.03, 0.018),
      egg(B.body, COAT, 0.012, [0.085, 0.31, -0.02], [0.035, 0.07, 0.12]), cap(B.neck, COAT, 0.05, [0, 0.36, 0.11], [0, 0.47, 0.16], 0.062, 0.034), egg(B.neck, COAT, 0.02, [0, 0.495, 0.17], [0.034, 0.036, 0.042]), cap(B.front, COAT, 0.03, [0.05, 0.24, 0], [0.05, 0.17, 0], 0.045, 0.025)],
    rods: [[B.front, HORN, 1, [0.05, 0.17, 0, 0.012], [0.05, 0.1, -0.012, 0.01]], [B.shin, HORN, 1, [0.05, 0.1, -0.012, 0.01], [0.05, 0.012, 0, 0.01]], [B.shin, HORN, 1, [0.05, 0.01, -0.03, 0.007], [0.05, 0.01, 0.05, 0.008]], [B.shin, HORN, 1, [0.05, 0.01, 0, 0.008], [0.075, 0.009, 0.04, 0.006]], [B.shin, HORN, 1, [0.05, 0.01, 0, 0.008], [0.028, 0.009, 0.04, 0.006]],
      [B.neck, HORN, 1, [0, 0.492, 0.2, 0.015], [0, 0.482, 0.238, 0.004]], [B.neck, RED, 0.35, [0, 0.53, 0.2, 0.012], [0, 0.55, 0.175, 0.02], [0, 0.54, 0.14, 0.01]], [B.neck, RED, 0.5, [0, 0.47, 0.2, 0.012], [0, 0.445, 0.2, 0.013]], [B.neck, DARK, 1, [0.03, 0.502, 0.185, 0.007], [0.03, 0.5019, 0.185, 0.007]]] },
  pig: { cell: 0.04, hip: [[0.12, 0.3, 0.25], [0.12, 0.3, -0.27]], knee: [[0.12, 0.16, 0.25], [0.12, 0.17, -0.3]], neck: [0.46, 0.32], len: 0.32,
    parts: [egg(B.body, COAT, 0, [0, 0.43, -0.03], [0.225, 0.22, 0.45]), egg(B.body, COAT, 0.1, [0, 0.45, 0.24], [0.2, 0.22, 0.2]), egg(B.body, COAT, 0.1, [0, 0.44, -0.27], [0.21, 0.21, 0.2]), cap(B.neck, COAT, 0.1, [0, 0.46, 0.36], [0, 0.45, 0.5], 0.17, 0.115), cap(B.neck, COAT, 0.05, [0, 0.42, 0.52], [0, 0.37, 0.67], 0.085, 0.055), egg(B.neck, PALE, 0.012, [0, 0.37, 0.71], [0.058, 0.054, 0.024]),
      ...leg(B.front, B.shin, [0.12, 0.34, 0.25], [0.12, 0.16, 0.25], [0.12, 0, 0.25], [0.085, 0.042, 0.032], 0.036, COAT), ...leg(B.hind, B.hock, [0.12, 0.36, -0.26], [0.12, 0.17, -0.3], [0.12, 0, -0.27], [0.12, 0.045, 0.032], 0.036, COAT)],
    rods: [[B.neck, COAT, 0.3, [0.075, 0.53, 0.45, 0.035], [0.105, 0.585, 0.49, 0.055], [0.11, 0.565, 0.57, 0.016]], [B.body, COAT, 1, [0, 0.52, -0.46, 0.016], [0.03, 0.55, -0.51, 0.012], [0.02, 0.5, -0.54, 0.01], [-0.015, 0.52, -0.55, 0.008], [0, 0.56, -0.57, 0.006]], [B.neck, DARK, 1, [0.08, 0.475, 0.575, 0.012], [0.08, 0.4749, 0.575, 0.012]]] },
  cow: { cell: 0.055, hip: [[0.17, 0.82, 0.46], [0.18, 0.88, -0.48]], knee: [[0.17, 0.42, 0.47], [0.18, 0.46, -0.6]], neck: [1.08, 0.55], len: 0.85,
    parts: [egg(B.body, COAT, 0, [0, 0.94, -0.04], [0.325, 0.345, 0.7]), egg(B.body, COAT, 0.14, [0, 0.99, 0.42], [0.24, 0.31, 0.28]), egg(B.body, COAT, 0.12, [0, 1.08, -0.5], [0.25, 0.2, 0.24]), cap(B.body, COAT, 0.1, [0, 1.2, 0.4], [0, 1.2, -0.55], 0.07, 0.06),
      cap(B.neck, COAT, 0.16, [0, 1.05, 0.56], [0, 1.22, 0.86], 0.18, 0.12), cap(B.neck, COAT, 0.08, [0, 0.8, 0.58], [0, 1.04, 0.84], 0.05, 0.04), egg(B.neck, COAT, 0.06, [0, 1.25, 0.95], [0.135, 0.13, 0.15]), cap(B.neck, COAT, 0.06, [0, 1.19, 1.02], [0, 0.99, 1.24], 0.115, 0.082), egg(B.neck, PALE, 0.03, [0, 0.965, 1.275], [0.092, 0.07, 0.056]),
      egg(B.body, PALE, 0.05, [0, 0.66, -0.3], [0.12, 0.1, 0.15]),
      ...leg(B.front, B.shin, [0.16, 0.86, 0.45], [0.17, 0.42, 0.47], [0.17, 0, 0.46], [0.12, 0.062, 0.043], 0.06, COAT), ...leg(B.hind, B.hock, [0.16, 0.95, -0.47], [0.18, 0.46, -0.6], [0.18, 0, -0.54], [0.18, 0.062, 0.044], 0.06, COAT)],
    rods: [[B.neck, COAT, 0.35, [0.1, 1.27, 0.9, 0.035], [0.2, 1.28, 0.87, 0.052], [0.29, 1.24, 0.86, 0.016]], [B.neck, HORN, 1, [0.09, 1.35, 0.95, 0.03], [0.2, 1.38, 0.98, 0.025], [0.27, 1.43, 1.05, 0.016], [0.265, 1.47, 1.1, 0.005]], [B.body, COAT, 1, [0, 1.2, -0.68, 0.032], [0, 1.08, -0.78, 0.024], [0, 0.75, -0.79, 0.018]], [B.body, MANE, 1, [0, 0.75, -0.79, 0.022], [0, 0.6, -0.795, 0.042], [0, 0.48, -0.79, 0.012]],
      [B.neck, DARK, 1, [0.122, 1.25, 1.06, 0.02], [0.122, 1.2499, 1.06, 0.02]], [B.body, PALE, 1, [0.05, 0.6, -0.27, 0.018], [0.05, 0.53, -0.27, 0.014]]] },
  horse: { cell: 0.055, graze: [0.35, 0.4, 1.8, 1.03], hip: [[0.15, 0.95, 0.55], [0.16, 1.0, -0.52]], knee: [[0.15, 0.52, 0.56], [0.16, 0.55, -0.68]], neck: [1.3, 0.6], len: 0.95,
    parts: [egg(B.body, COAT, 0, [0, 1.16, 0], [0.245, 0.265, 0.7]), egg(B.body, COAT, 0.14, [0, 1.15, 0.48], [0.215, 0.29, 0.28]), egg(B.body, COAT, 0.14, [0, 1.2, -0.5], [0.24, 0.255, 0.28]), cap(B.neck, COAT, 0.2, [0, 1.2, 0.58], [0, 1.72, 0.95], 0.22, 0.115), cap(B.neck, COAT, 0.1, [0, 1.42, 0.56], [0, 1.84, 0.9], 0.12, 0.075),
      egg(B.neck, COAT, 0.06, [0, 1.8, 1.03], [0.098, 0.13, 0.15]), cap(B.neck, COAT, 0.06, [0, 1.79, 1.08], [0, 1.47, 1.33], 0.1, 0.06), egg(B.neck, POINT, 0.03, [0, 1.435, 1.36], [0.062, 0.062, 0.064]),
      ...leg(B.front, B.shin, [0.14, 1.02, 0.53], [0.15, 0.52, 0.56], [0.15, 0, 0.55], [0.13, 0.063, 0.043], 0.066), ...leg(B.hind, B.hock, [0.14, 1.08, -0.5], [0.16, 0.55, -0.68], [0.16, 0, -0.62], [0.2, 0.068, 0.044], 0.066)],
    rods: [[B.neck, COAT, 0.5, [0.05, 1.9, 0.98, 0.026], [0.062, 1.98, 0.99, 0.032], [0.06, 2.06, 1.02, 0.008]], [B.neck, MANE, 0.45, [0, 1.96, 1.02, 0.03], [0, 1.93, 0.9, 0.07], [0, 1.8, 0.77, 0.09], [0, 1.65, 0.64, 0.09], [0, 1.5, 0.5, 0.065], [0, 1.43, 0.4, 0.02]], [B.neck, MANE, 0.4, [0, 1.95, 1.02, 0.03], [0, 1.86, 1.16, 0.036], [0, 1.75, 1.21, 0.01]],
      [B.body, MANE, 1, [0, 1.36, -0.74, 0.04], [0, 1.26, -0.86, 0.06], [0, 0.98, -0.93, 0.072], [0, 0.7, -0.93, 0.05], [0, 0.55, -0.92, 0.012]], [B.neck, DARK, 1, [0.092, 1.81, 1.12, 0.021], [0.092, 1.8099, 1.12, 0.021]]] },
  ox: { cell: 0.06, hip: [[0.21, 0.88, 0.5], [0.21, 0.94, -0.52]], knee: [[0.21, 0.44, 0.52], [0.21, 0.48, -0.66]], neck: [1.18, 0.62], len: 0.9,
    parts: [egg(B.body, COAT, 0, [0, 1.05, -0.02], [0.36, 0.37, 0.78]), egg(B.body, COAT, 0.16, [0, 1.1, 0.48], [0.31, 0.37, 0.32]), egg(B.body, COAT, 0.14, [0, 1.16, -0.54], [0.3, 0.25, 0.27]), egg(B.body, COAT, 0.12, [0, 1.36, 0.4], [0.13, 0.1, 0.22]),
      cap(B.neck, COAT, 0.18, [0, 1.16, 0.62], [0, 1.26, 0.96], 0.23, 0.16), cap(B.neck, COAT, 0.1, [0, 0.82, 0.64], [0, 1.05, 0.94], 0.07, 0.05), egg(B.neck, COAT, 0.07, [0, 1.28, 1.04], [0.145, 0.14, 0.15]), cap(B.neck, COAT, 0.07, [0, 1.22, 1.1], [0, 1.03, 1.3], 0.12, 0.09), egg(B.neck, POINT, 0.03, [0, 1.01, 1.345], [0.1, 0.076, 0.055]),
      ...leg(B.front, B.shin, [0.2, 0.92, 0.5], [0.21, 0.44, 0.52], [0.21, 0, 0.51], [0.15, 0.08, 0.056], 0.076, COAT), ...leg(B.hind, B.hock, [0.19, 1.02, -0.52], [0.21, 0.48, -0.66], [0.21, 0, -0.6], [0.21, 0.08, 0.056], 0.076, COAT)],
    rods: [[B.neck, COAT, 0.35, [0.13, 1.3, 1.0, 0.04], [0.25, 1.29, 0.97, 0.058], [0.35, 1.24, 0.96, 0.018]], [B.neck, HORN, 1, [0.11, 1.38, 1.02, 0.042], [0.28, 1.42, 1.04, 0.035], [0.41, 1.52, 1.1, 0.024], [0.43, 1.66, 1.16, 0.006]], [B.body, COAT, 1, [0, 1.32, -0.76, 0.036], [0, 1.16, -0.87, 0.028], [0, 0.8, -0.88, 0.02]], [B.body, MANE, 1, [0, 0.8, -0.88, 0.024], [0, 0.63, -0.885, 0.048], [0, 0.5, -0.88, 0.014]], [B.neck, WOOD, 1, [0.01, 1.47, 0.66, 0.055], [0.3, 1.46, 0.66, 0.06], [0.56, 1.42, 0.66, 0.045]], [B.neck, DARK, 1, [0.138, 1.28, 1.13, 0.022], [0.138, 1.2799, 1.13, 0.022]]] },
  wolf: { cell: 0.036, hip: [[0.08, 0.56, 0.32], [0.08, 0.58, -0.34]], knee: [[0.085, 0.3, 0.32], [0.09, 0.3, -0.45]], neck: [0.76, 0.4], len: 0.55, wool: 0.02,
    parts: [egg(B.body, COAT, 0, [0, 0.65, 0], [0.145, 0.17, 0.46]), egg(B.body, COAT, 0.1, [0, 0.64, 0.29], [0.155, 0.21, 0.21]), egg(B.body, COAT, 0.1, [0, 0.67, -0.33], [0.115, 0.14, 0.17]), cap(B.neck, COAT, 0.12, [0, 0.7, 0.36], [0, 0.84, 0.54], 0.185, 0.13), egg(B.neck, COAT, 0.04, [0, 0.9, 0.62], [0.1, 0.088, 0.1]), cap(B.neck, COAT, 0.05, [0, 0.875, 0.67], [0, 0.835, 0.83], 0.064, 0.042), egg(B.neck, DARK, 0.008, [0, 0.853, 0.872], [0.022, 0.019, 0.015]),
      cap(B.body, COAT, 0.06, [0, 0.7, -0.46], [0, 0.54, -0.62], 0.06, 0.085), cap(B.body, COAT, 0.05, [0, 0.54, -0.62], [0, 0.32, -0.7], 0.085, 0.04),
      ...leg(B.front, B.shin, [0.08, 0.6, 0.32], [0.085, 0.3, 0.32], [0.085, 0, 0.32], [0.065, 0.034, 0.026], 0.034, PALE), ...leg(B.hind, B.hock, [0.075, 0.62, -0.33], [0.09, 0.3, -0.45], [0.09, 0, -0.4], [0.095, 0.035, 0.026], 0.034, PALE)],
    rods: [[B.neck, COAT, 0.45, [0.05, 0.94, 0.6, 0.045], [0.062, 1.0, 0.6, 0.036], [0.068, 1.06, 0.605, 0.006]], [B.neck, DARK, 1, [0.058, 0.915, 0.7, 0.013], [0.058, 0.9149, 0.7, 0.013]]] },
};
ANIMAL.stag = { ...ANIMAL.deer, of: 'deer', rods: [ // the deer's own body, with antlers
  [[0.04, 1.75, 0.75, 0.02], [0.14, 1.95, 0.66, 0.018], [0.25, 2.12, 0.66, 0.015], [0.27, 2.32, 0.76, 0.006]], [[0.06, 1.8, 0.73, 0.014], [0.09, 1.86, 0.86, 0.012], [0.11, 1.96, 0.92, 0.005]], [[0.2, 2.03, 0.65, 0.013], [0.19, 2.14, 0.77, 0.005]], [[0.26, 2.17, 0.68, 0.013], [0.34, 2.3, 0.62, 0.005]]].map((p) => [B.neck, HORN, 1, ...p]) };

const h3 = (x, y, z) => { let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(z, 1440670441)) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
export function noise(x, y, z) {
  const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z), s = (t) => t * t * (3 - 2 * t), u = s(x - i), v = s(y - j), w = s(z - k), m = (a, b, t) => a + (b - a) * t;
  const L = (c) => m(m(h3(i, j, c), h3(i + 1, j, c), u), m(h3(i, j + 1, c), h3(i + 1, j + 1, c), u), v);
  return m(L(k), L(k + 1), w);
}

const EDGES = [];
for (let a = 0; a < 8; a++) for (const b of [1, 2, 4]) if (!(a & b)) EDGES.push([a, a | b]);
// The skin of a distance formula f (negative inside, the same left and right) on a grid of `cell` metres: one point per
// crossed cell, pulled onto the surface. put(x, y, z) makes a left vertex, twin(n) the mirror image of vertex n.
function sculpt(S, f, lo, hi, cell, put, twin) {
  const [X, Y, Z] = [0, 1, 2].map((a) => 2 * Math.ceil((hi[a] - lo[a]) / cell / 2) + 1), H = (X - 1) / 2, XY = X * Y, V = new Float32Array(XY * Z), id = new Int32Array(XY * Z).fill(-1);
  const N = 4, far = N * cell * 1.3; // blocks far from the surface get one sample
  const left = -H * cell;
  for (let K = 0; K < Z; K += N) for (let J = 0; J < Y; J += N) for (let I = 0; I <= H; I += N) {
    const m = f(left + (I + 1.5) * cell, lo[1] + (J + 1.5) * cell, lo[2] + (K + 1.5) * cell), skip = abs(m) > far;
    for (let k = K; k < min(K + N, Z); k++) for (let j = J; j < min(J + N, Y); j++) for (let i = I; i < min(I + N, H + 1); i++) {
      const o = X * j + XY * k;
      V[o + i] = V[o + X - 1 - i] = skip ? m : f(left + i * cell, lo[1] + j * cell, lo[2] + k * cell);
    }
  }
  const off = [0, 1, 2, 3, 4, 5, 6, 7].map((c) => (c & 1) + X * ((c >> 1) & 1) + XY * (c >> 2)), e = cell * 0.3;
  for (let k = 0; k < Z - 1; k++) for (let j = 0; j < Y - 1; j++) for (let i = 0; i < X - 1; i++) {
    const o = i + X * j + XY * k, s = V[o] < 0;
    let c = 1;
    while (c < 8 && V[o + off[c]] < 0 === s) c++;
    if (c === 8) continue;
    id[o] = S.slot.length;
    if (i >= H) { twin(id[o + X - 2 - 2 * i]); continue; }
    let x = 0, y = 0, z = 0, n = 0;
    for (const [a, b] of EDGES) {
      const p = V[o + off[a]], q = V[o + off[b]];
      if (p < 0 === q < 0) continue;
      const t = p / (p - q), d = b - a;
      x += (a & 1) + (d === 1 ? t : 0); y += ((a >> 1) & 1) + (d === 2 ? t : 0); z += (a >> 2) + (d === 4 ? t : 0); n++;
    }
    x = left + (i + x / n) * cell; y = lo[1] + (j + y / n) * cell; z = lo[2] + (k + z / n) * cell;
    const d = f(x, y, z), gx = f(x + e, y, z) - d, gy = f(x, y + e, z) - d, gz = f(x, y, z + e) - d, m = clamp(d, -cell / 2, cell / 2) / (hypot(gx, gy, gz) || 1);
    put(x - gx * m, y - gy * m, z - gz * m);
  }
  const quad = (a, b, c, d, out) => (out ? S.idx.push(a, b, c, a, c, d) : S.idx.push(a, c, b, a, d, c));
  for (let k = 1; k < Z - 1; k++) for (let j = 1; j < Y - 1; j++) for (let i = 1; i < X - 1; i++) {
    const o = i + X * j + XY * k, s = V[o] < 0;
    if (s !== V[o + 1] < 0) quad(id[o - X - XY], id[o - XY], id[o], id[o - X], s);
    if (s !== V[o + X] < 0) quad(id[o - 1 - XY], id[o - 1], id[o], id[o - XY], s);
    if (s !== V[o + XY] < 0) quad(id[o - 1 - X], id[o - X], id[o], id[o - 1], s);
  }
}

const herd = new Map(), sideOf = (b, x) => (b < 2 ? b : b + (x > 0 ? 1 : 0));
export function animalShape(kind) {
  if (herd.has(kind)) return herd.get(kind);
  const { of, rods } = ANIMAL[kind], S = newShape();
  if (of) { const o = animalShape(of); for (const k in S) S[k] = o[k].slice(); } else melt(S, ANIMAL[kind]);
  for (const [b, s, flat, ...pts] of rods) for (const m of pts[0][0] === 0 ? [1] : [1, -1])
    rod(S, LODS[0], pts.map(([x, y, z, r]) => [x * m, y, z, r]), 8, { slot: s, flat, w: [sideOf(b, m), 1] });
  const shape = finish(S);
  if (ANIMAL[kind].graze) shape.morph = stretch(shape, ANIMAL[kind]);
  herd.set(kind, shape);
  return shape;
}
// The grazing morph: turning at its base alone, a deer's or horse's neck ends far above the grass. So it also grows
// longer (by `more` metres) and the head lifts its nose (by `lift`), about the head's middle [y, z].
function stretch({ pos, nor, si, sw }, { neck: [ny, nz], graze: [more, lift, hy, hz] }) {
  const move = new Float32Array(pos.length), turn = new Float32Array(pos.length), len = hypot(hy - ny, hz - nz), uy = (hy - ny) / len, uz = (hz - nz) / len, c = cos(lift), s = sin(lift);
  for (let i = 0; i < pos.length / 3; i++) {
    let w = 0;
    for (let k = i * 4; k < i * 4 + 4; k++) if (si[k] === B.neck) w += sw[k];
    const y = pos[i * 3 + 1], z = pos[i * 3 + 2], t = w * smoothstep(0.1 * len, 0.75 * len, (y - ny) * uy + (z - nz) * uz);
    const ry = y - hy, rz = z - hz, a = nor[i * 3 + 1], b = nor[i * 3 + 2];
    move[i * 3 + 1] = t * (ry * c + rz * s - ry + more * uy); move[i * 3 + 2] = t * (rz * c - ry * s - rz + more * uz);
    turn[i * 3 + 1] = t * (a * c + b * s - a); turn[i * 3 + 2] = t * (b * c - a * s - b);
  }
  return { position: [new THREE.BufferAttribute(move, 3)], normal: [new THREE.BufferAttribute(turn, 3)] };
}
// The parts melted into one skin, each point following the bones of the parts nearest to it.
function melt(S, { cell, parts, knee, neck, wool = 0 }) {
  const lo = [0, 9, 9], hi = [0, 0, 0];
  for (const p of parts) {
    const r = p.egg ? [p.rx, p.ry, p.rz] : Array(3).fill(max(p.ra, p.ra + p.dr)), a = [p.x, p.y, p.z], z = p.egg ? a : [p.x + p.dx, p.y + p.dy, p.z + p.dz];
    for (let i = 0; i < 3; i++) { lo[i] = min(lo[i], a[i] - r[i], z[i] - r[i]); hi[i] = max(hi[i], a[i] + r[i], z[i] + r[i]); }
  }
  lo[0] = -hi[0];
  const pad = cell * 2 + wool;
  const f = (x, y, z) => {
    const ax = abs(x);
    let d = dist(parts[0], ax, y, z);
    for (let i = 1; i < parts.length; i++) {
      const p = parts[i], q = dist(p, ax, y, z), h = clamp(0.5 + (0.5 * (d - q)) / p.k, 0, 1);
      d += (q - d) * h - p.k * h * (1 - h);
    }
    // curls of wool, tufts of fur and feather: over the coat, not the face and shanks
    if (wool && d < 0.1 && d > -0.1 && y > knee[0][1] + 0.08) d -= wool * (noise(ax * 0.33 / wool, y * 0.33 / wool, z * 0.24 / wool) - 0.5) * smoothstep(neck[1] + 0.22, neck[1] + 0.12, z);
    return d;
  };
  const w = new Float64Array(10);
  sculpt(S, f, lo.map((v) => v - pad), hi.map((v) => v + pad), cell, (x, y, z) => {
    w.fill(0);
    let slot = 0, near = 9;
    for (const p of parts) {
      const d = dist(p, abs(x), y, z);
      w[p.b] = max(w[p.b], 1 / (max(d, 0) + 0.02) ** 3); // the nearest part of each bone pulls most
      if (d < near) { near = d; slot = p.s; }
    }
    const best = [];
    for (let i = 0; i < 4; i++) { const b = w.indexOf(max(...w)); if (w[b] > 0) best.push(b, w[b]); w[b] = 0; }
    vertex(S, x, y, z, slot, 1, best);
  }, (n) => {
    S.pos.push(-S.pos[n * 3], S.pos[n * 3 + 1], S.pos[n * 3 + 2]); S.slot.push(S.slot[n]); S.shade.push(1);
    for (let i = n * 4; i < n * 4 + 4; i++) { S.si.push(S.si[i] < 2 ? S.si[i] : S.si[i] + 1); S.sw.push(S.sw[i]); } // left bones are even
  });
}
// The kind's skeleton: bones in the order above, their joints from ANIMAL. Returns { bones, neck, legs, shins, len }.
export function animalBones(kind) {
  const { hip, knee, neck, len } = ANIMAL[kind], two = kind === 'hen';
  const bone = (x, y, z, parent) => { const b = new THREE.Bone(); b.position.set(x, y, z); parent?.add(b); return b; };
  const root = bone(0, 0, 0), throat = bone(0, neck[0], neck[1], root), legs = [], shins = [];
  for (const i of [0, 1]) for (const s of [-1, 1]) legs.push(bone(s * hip[i][0], hip[i][1], hip[i][2], root));
  for (const i of [0, 1]) for (const s of [0, 1]) shins.push(bone(0, knee[i][1] - hip[i][1], knee[i][2] - hip[i][2], legs[i * 2 + s]));
  return { bones: [root, throat, ...legs, ...shins], neck: throat, legs: two ? legs.slice(0, 2) : legs, shins, len };
}

// Coat colours per kind; one is picked by the animal's id: [coat, belly, points (shanks, muzzle), mane or tail end].
const COATS = {
  deer: [[0x6e5340, 0xa08f7b, 0x554437, 0x554437], [0x644b3b, 0x948471, 0x483a30, 0x483a30], [0x7a614a, 0xa89985, 0x5e4c3d, 0x5e4c3d]],
  sheep: [[0xb4ad9f, 0x979082, 0x38322e, 0xb4ad9f], [0xc0baad, 0xa39b8c, 0xa29886, 0xc0baad], [0xa39b8a, 0x877f70, 0x2c2825, 0xa39b8a], [0x594e45, 0x50463e, 0x282421, 0x594e45]],
  hen: [[0x7a543d, 0x917156, 0xad8d56, 0x2f2620], [0xc0bbad, 0xccc7bb, 0xad8d56, 0xa49d8e], [0x38322e, 0x47403b, 0x90815d, 0x1d1a18], [0x9a7f5d, 0xb09a7a, 0xad8d56, 0x534030]],
  pig: [[0xa78e83, 0xb7a297, 0x9d7f77, 0xa78e83], [0x937b6e, 0xa8958a, 0x8d6f67, 0x937b6e], [0x64554b, 0x85756a, 0x776155, 0x64554b]],
  cow: [[0x684b38, 0x927c66, 0xa79287, 0x433126], [0xa49d91, 0xb0a99d, 0xa18d84, 0x575049], [0x523f33, 0x7d6957, 0x948176, 0x352920], [0x8d7053, 0xae997f, 0xa79287, 0x604b39]],
  horse: [[0x6d4c38, 0x876b54, 0x352924, 0x221c1a], [0x543c2e, 0x725b4b, 0x29211d, 0x1c1815], [0x7e5d45, 0x997e64, 0x644b3b, 0x917b60], [0x6c6862, 0x88847d, 0x3d3a39, 0x45423f], [0x725743, 0x8f7661, 0x3c312d, 0x27201c]],
  ox: [[0x7a766f, 0x938e85, 0x34302e, 0x44413d], [0x605c56, 0x7b766f, 0x2b2827, 0x373330]],
  wolf: [[0x5c564f, 0x948c80, 0x33302d, 0x2e2b28]],
};
COATS.stag = COATS.deer;
const PALES = { deer: 0xd0c4ae, stag: 0xd0c4ae, pig: 0x90706a, cow: 0x94827a, wolf: 0x9a8e7c };
const frac = (n) => { const s = sin(n * 127.1) * 43758.5453; return s - Math.floor(s); };
// colour(slot, x, y, z, ny) of one animal, for paint(): paler under the belly, patched if the kind is, its own shade.
export function coat(kind, id) {
  const fur = 0.65, bright = 0.86 + 0.28 * frac(id + 0.3), set = COATS[kind][Math.floor(frac(id * 1.7) * COATS[kind].length)].map((c) => rgba(c, fur));
  const [base, belly, point, mane] = set, spots = (kind === 'cow' && frac(id * 3.1) < 0.75) || (kind === 'pig' && frac(id * 3.1) < 0.4), spot = rgba(kind === 'pig' ? 0x3e342e : 0xb4a996, fur);
  const pale = rgba(PALES[kind] ?? 0xb0a490, 0.4), flat = { [HORN]: rgba(kind === 'hen' ? 0xa07a3c : 0xa89c82, 0.1), [DARK]: rgba(0x1c1815, 0.05), [RED]: rgba(0x9c3a2c, 0.15), [WOOD]: rgba(0x6e563c, 0.1) };
  const saddle = kind === 'wolf' ? 0.6 : 0; // a dark back
  const { len } = ANIMAL[kind], out = [0, 0, 0, fur], mix = (a, b, t) => { for (let i = 0; i < 3; i++) out[i] = (a[i] + (b[i] - a[i]) * t) * bright; return out; };
  return (slot, x, y, z, ny) => {
    if (flat[slot]) return flat[slot];
    if (slot === PALE) return pale;
    if (slot === POINT) return mix(point, base, kind === 'sheep' || kind === 'hen' ? 0 : 0.8 * smoothstep(len * 0.35, len * 0.6, y));
    if (slot === MANE) return mix(mane, mane, 0);
    if (spots && noise(x * 2.4 + id * 5.3, y * 2.4 + 9, z * 1.9 + id) > 0.52) return mix(spot, spot, 0);
    if (saddle && z < -0.6) return mix(base, mane, smoothstep(0.55, 0.35, y)); // the tip of the tail
    if (saddle && ny > 0.3) return mix(base, mane, saddle * smoothstep(0.3, 0.9, ny) * smoothstep(0.7, 0.4, z));
    const under = smoothstep(0.1, -0.75, ny) * smoothstep(len * 0.6, len * 0.8, y);
    return mix(base, belly, max(under, 0.25 * noise(x * 9, y * 9, z * 9)));
  };
}
