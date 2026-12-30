// Trees grown from one skeleton per species: bent, tapered boughs with leaf cards at their ends (near), the same
// skeleton drawn as a picture on two crossed cards with a leaf puff per limb (far), and the pictures themselves.
import * as THREE from 'three';
import { mulberry32 } from '../core/rng.js';

const UP = new THREE.Vector3(0, 1, 0), TURN = 2.39996; // golden angle: boughs never line up
const PINE_CARD = 9.4; // m across
const V = (x, y, z) => new THREE.Vector3(x, y, z);

// Colours are linear; a leaf picture multiplies the leaf colour, the bark scan only varies the wood colour.
const LOOK = [
  { leaf: [0.086, 0.126, 0.080], wood: [0.19, 0.135, 0.095], twig: [0.15, 0.11, 0.08] },
  { leaf: [0.208, 0.252, 0.120], wood: [0.62, 0.60, 0.55], twig: [0.13, 0.095, 0.08] },
  { leaf: [0.204, 0.246, 0.122], wood: [0.24, 0.19, 0.145], twig: [0.15, 0.115, 0.085] },
];

// ---------------- skeleton ----------------
// A bough: n bent pieces from p along dir, thinning from r0 to r1; lift turns it up (or down) along its length.
function bough(rng, p, dir, len, r0, r1, n, bend, lift = 0) {
  const d = dir.clone().normalize(), pts = [p.clone()], r = [r0];
  for (let i = 1; i <= n; i++) {
    d.add(V((rng() - 0.5) * bend, (rng() - 0.5) * bend + lift / n, (rng() - 0.5) * bend)).normalize();
    pts.push(pts[i - 1].clone().addScaledVector(d, len / n));
    r.push(r0 + (r1 - r0) * (i / n));
  }
  return { pts, r, dir: d };
}
function along(b, t) {
  const f = t * (b.pts.length - 1), i = Math.min(b.pts.length - 2, Math.floor(f));
  return b.pts[i].clone().lerp(b.pts[i + 1], f - i);
}
// dir tilted away by tilt rad, turned round it by turn rad
function fork(dir, tilt, turn) {
  const side = V(0, 0, 1).cross(dir);
  if (side.lengthSq() < 0.01) side.set(1, 0, 0);
  return dir.clone().applyAxisAngle(side.normalize(), tilt).applyAxisAngle(dir, turn);
}

// { boughs: [{ pts, r, sides, twig }], sprigs: [{ p, dir, size, limb }] }: a sprig is a clump of leaves on a twig
function growOak(rng) {
  const boughs = [], sprigs = [], add = (b, sides, twig) => (boughs.push({ ...b, sides, twig }), b);
  const trunk = add(bough(rng, V(0, -0.1, 0), UP, 4.3, 0.42, 0.24, 6, 0.2), 8, false);
  trunk.r[0] *= 1.4;
  for (let i = 0; i < 7; i++) {
    const top = i === 6, a = i * TURN + rng() * 0.5;
    const limb = add(bough(rng, along(trunk, top ? 1 : 0.62 + i * 0.07), fork(UP, top ? 0.1 : 1.15 - i * 0.1, a), top ? 2.7 : 3.1 + rng() * 0.7, 0.19, 0.07, 4, 0.5, 0.35), 5, false);
    for (let j = 0; j < 4; j++) {
      const sub = add(bough(rng, along(limb, 0.4 + j * 0.2), fork(limb.dir, j === 3 ? 0.2 : 0.8, a + j * TURN), 1.25 + rng() * 0.5, 0.065, 0.028, 2, 0.5, 0.2), 4, true);
      for (let k = 0; k < 3; k++) {
        const twig = add(bough(rng, along(sub, 0.45 + k * 0.27), fork(sub.dir, k === 2 ? 0.2 : 0.85, k * TURN + j), 0.7, 0.024, 0.008, 1, 0.4, 0.1), 3, true);
        sprigs.push({ p: along(twig, 0.25), dir: twig.dir, size: 1.25 + rng() * 0.35, limb: i * 2 + (j >> 1) });
      }
    }
  }
  return { boughs, sprigs };
}

function growBirch(rng) {
  const boughs = [], sprigs = [], add = (b, sides, twig) => (boughs.push({ ...b, sides, twig }), b);
  const trunk = add(bough(rng, V(0, -0.1, 0), UP, 8.1, 0.17, 0.03, 9, 0.11, 0.1), 7, false);
  trunk.r[0] *= 1.3;
  for (let i = 0; i < 12; i++) {
    const t = i / 11, a = i * TURN + rng() * 0.4;
    const limb = add(bough(rng, along(trunk, 0.4 + t * 0.55), fork(UP, 0.95 - t * 0.45, a), 2.1 - t * 1.0 + rng() * 0.3, 0.05 - t * 0.02, 0.016, 3, 0.35, 0.1), 4, true);
    for (let j = 0; j < 3; j++) {
      const twig = add(bough(rng, along(limb, 0.45 + j * 0.27), fork(limb.dir, j === 2 ? 0.2 : 0.8, j * TURN + i), 0.9, 0.016, 0.006, 2, 0.4, -0.7), 3, true);
      sprigs.push({ p: along(twig, 0.1), dir: twig.dir, size: 1.05 + rng() * 0.3, limb: i });
      if (j) sprigs.push({ p: along(twig, 0.6), dir: twig.dir.clone().lerp(UP, 0.3).normalize(), size: 0.9 + rng() * 0.3, limb: i });
    }
  }
  return { boughs, sprigs };
}

// Rings of drooping branches, each branch one sprig; r and y of the ring give the far tree its skirts.
function growPine(rng) {
  const boughs = [], sprigs = [], RINGS = 13;
  const trunk = bough(rng, V(0, -0.1, 0), UP, 8.7, 0.24, 0.02, 7, 0.05);
  trunk.r[0] *= 1.3;
  boughs.push({ ...trunk, sides: 7, twig: false });
  for (let i = 0; i < RINGS; i++) {
    const t = i / (RINGS - 1), n = Math.round(9 - t * 5), len = 2.4 * (1 - t) ** 0.85 + 0.4;
    for (let j = 0; j < n; j++) {
      const a = i * 1.3 + (j / n) * Math.PI * 2 + rng() * 0.4, L = len * (0.8 + rng() * 0.35);
      const b = bough(rng, along(trunk, 0.15 + t * 0.83 + rng() * 0.03 * (1 - t)), V(Math.cos(a), 0.12 + t * 0.7, Math.sin(a)), L, 0.035, 0.008, 2, 0.15, -0.55);
      boughs.push({ ...b, sides: 3, twig: true });
      sprigs.push({ p: b.pts[0], mid: b.pts[1], end: b.pts[2].clone().addScaledVector(b.dir, 0.15), size: 0.6 + L * 0.5, limb: i });
    }
  }
  return { boughs, sprigs };
}

// ---------------- geometry ----------------
class Build {
  constructor() { this.a = { position: [], normal: [], color: [], uv: [], aPivot: [] }; this.index = []; this.n = 0; }
  vert(p, n, c, u, v, pivot) {
    this.a.position.push(p.x, p.y, p.z); this.a.normal.push(n.x, n.y, n.z); this.a.color.push(...c); this.a.uv.push(u, v);
    if (pivot) this.a.aPivot.push(pivot.x, pivot.y, pivot.z);
    return this.n++;
  }
  quad(a, b, c, d) { this.index.push(a, b, c, a, c, d); }
  done() {
    const g = new THREE.BufferGeometry();
    for (const [k, v] of Object.entries(this.a)) if (v.length) g.setAttribute(k, new THREE.Float32BufferAttribute(v, k === 'uv' ? 2 : 3));
    return g.setIndex(this.index);
  }
}

function woodGeo({ boughs }, look) {
  const B = new Build();
  for (const { pts, r, sides, twig } of boughs) {
    const col = twig ? look.twig : look.wood, turns = Math.max(1, Math.round(r[0] * 4.5));
    const rows = [];
    let len = 0;
    pts.forEach((p, i) => {
      const d = pts[Math.min(i + 1, pts.length - 1)].clone().sub(pts[Math.max(0, i - 1)]).normalize();
      const x = V(0, 0, 1).cross(d).normalize(), z = d.clone().cross(x);
      if (i) len += p.distanceTo(pts[i - 1]);
      const row = [];
      for (let k = 0; k <= sides; k++) {
        const a = (k / sides) * Math.PI * 2, n = x.clone().multiplyScalar(Math.cos(a)).addScaledVector(z, -Math.sin(a));
        row.push(B.vert(p.clone().addScaledVector(n, r[i]), n, col, (k / sides) * turns, len / 1.6));
      }
      rows.push(row);
    });
    for (let i = 1; i < rows.length; i++) for (let k = 0; k < sides; k++) B.quad(rows[i - 1][k + 1], rows[i - 1][k], rows[i][k], rows[i][k + 1]);
    if (r.at(-1) > 0.02) for (let k = 2; k < sides; k++) B.index.push(rows.at(-1)[0], rows.at(-1)[k], rows.at(-1)[k - 1]); // closed end
  }
  return B.done();
}

// The crown as one volume: normals point out from its middle, leaves deep inside and low down are darker.
function crownShade(sprigs, look) {
  const box = new THREE.Box3();
  for (const s of sprigs) box.expandByPoint(s.end ?? s.p.clone().addScaledVector(s.dir, s.size * 0.7));
  const mid = box.getCenter(V()), half = box.getSize(V()).multiplyScalar(0.5);
  const out = (p) => p.clone().sub(mid).divide(half);
  return {
    normal: (p) => { const q = out(p); q.y += 0.25; return q.normalize(); },
    colour: (p, k = 1) => { const q = out(p), s = k * (0.56 + 0.44 * Math.min(1, q.length()) ** 1.5) * (0.92 + 0.16 * q.y); return look.leaf.map((c) => c * s); },
  };
}

// a leaf picture's cell (0-3) of the 2 x 2 sheet: u across, v from the top
const cellUV = (cell, u, v) => [((cell & 1) + u) / 2, ((cell >> 1) + v) / 2];

// a pine branch lies flat at any height: it catches light and snow from above
const boughUp = (n, y = 1.1) => n.setY(0).normalize().setY(y).normalize();

function leafGeo({ sprigs }, look, rng) {
  const B = new Build(), S = crownShade(sprigs, look);
  for (const { p, dir, size, end, mid } of sprigs) {
    const k = 0.85 + rng() * 0.3, cell = rng() < 0.5 ? 0 : 1;
    if (end) {
      // a pine branch: a bent ridge, the picture folded down on both sides of it so it shows from the side too
      const across = end.clone().sub(p).cross(UP).normalize(), rows = [p, mid, end].map((c, i) => [-1, 0, 1].map((s) => {
        const q = c.clone().addScaledVector(across, s * size * 0.4), dark = 0.5 + 0.5 * (i / 2);
        if (s) q.y -= size * 0.32;
        return B.vert(q, boughUp(S.normal(q)), S.colour(q, k * dark), ...cellUV(cell, 0.5 + s * 0.5, 1 - i / 2));
      }));
      for (let i = 1; i < 3; i++) for (let s = 0; s < 2; s++) B.quad(rows[i - 1][s], rows[i - 1][s + 1], rows[i][s + 1], rows[i][s]);
      continue;
    }
    for (let j = 0; j < 2; j++) {
      const axis = dir.clone().add(V(rng() - 0.5, rng() - 0.5, rng() - 0.5).multiplyScalar(j ? 1.6 : 0.6)).normalize();
      const across = fork(axis, Math.PI / 2, rng() * 6.28 + j * 1.57);
      const c = [[-1, 0], [1, 0], [1, 1], [-1, 1]].map(([s, t]) => {
        const q = p.clone().addScaledVector(across, s * size * 0.5).addScaledVector(axis, t * size);
        return B.vert(q, S.normal(q), S.colour(q, k), ...cellUV((cell + j) & 1, 0.5 + s * 0.5, 1 - t), p);
      });
      B.quad(...c);
    }
  }
  return B.done();
}

// Far crown of birch and oak: a camera-facing puff per limb or half limb (env.js puff turns it; here it lies in the xy plane).
const FULL = 1.15; // the leaves one sees sit further out, so lighter, than the middle of their limb
function puffGeo({ sprigs }, look) {
  const B = new Build(), S = crownShade(sprigs, look), limbs = new Map();
  for (const s of sprigs) { if (!limbs.has(s.limb)) limbs.set(s.limb, []); limbs.get(s.limb).push(s); }
  for (const [i, list] of limbs) {
    const tips = list.map((s) => s.p.clone().addScaledVector(s.dir, s.size * 0.5));
    const mid = tips.reduce((a, b) => a.add(b), V(0, 0, 0)).divideScalar(tips.length);
    const r = Math.sqrt(tips.reduce((a, t) => a + t.distanceToSquared(mid), 0) / tips.length) + list[0].size * 0.36, flip = i % 2 ? -1 : 1;
    const c = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) =>
      B.vert(V(mid.x + x * r, mid.y + y * r, mid.z), S.normal(mid), S.colour(mid, FULL), ...cellUV(2, 0.5 + x * flip * 0.5, 0.5 - y * 0.5), mid));
    B.quad(...c);
  }
  return B.done();
}

// Far pine: a skirt per second ring, the ring of branches seen from above draped over a cone.
function skirtGeo({ sprigs }, look) {
  // near by, wood shows between the branches, and so do the branches of the other side, lit the other way: hence the
  // mixed colour, and normals that stand steeper than a branch's
  const seen = { leaf: look.leaf.map((c, i) => c * 0.75 + look.twig[i] * 0.25) }, SLOPE = 1.8;
  const B = new Build(), S = crownShade(sprigs, seen), SIDES = 6;
  for (let i = 0; i < 13; i += 2) {
    const ring = sprigs.filter((s) => s.limb === i || s.limb === i + 1);
    const low = ring.filter((s) => s.limb === i), r = i === 12 ? 0.5 : low.reduce((a, s) => a + Math.hypot(s.end.x, s.end.z), 0) / low.length * 1.22;
    const y0 = low.reduce((a, s) => a + s.end.y, 0) / low.length - r * 0.16, y1 = Math.max(...ring.map((s) => s.p.y)) + 0.5;
    const row = [];
    const at = (k) => { const a = (k / SIDES) * Math.PI * 2 + i; return V(Math.cos(a), 0, Math.sin(a)); };
    for (let k = 0; k <= SIDES; k++) {
      const d = at(k), q = V(d.x * r, y0, d.z * r);
      row.push(B.vert(q, boughUp(d, SLOPE), S.colour(q, 0.67), ...cellUV(2, 0.5 + d.x * 0.5, 0.5 + d.z * 0.5)));
    }
    // a top of its own for each side, leaning as the rim does: one shared top points straight up, a white cap on a green rim
    for (let k = 0; k < SIDES; k++) B.index.push(B.vert(V(0, y1, 0), boughUp(at(k + 0.5), SLOPE), S.colour(V(r * 0.5, y1, 0), 0.4), ...cellUV(2, 0.5, 0.5)), row[k + 1], row[k]);
  }
  return B.done();
}

// Far wood: the skeleton's picture from the front and from the side, on two crossed cards. Each is cut into a narrow
// trunk strip and the branches above it, which fold up on their pivot while the leaves hide them (env.js twigs).
const BARE = 4.9; // half the width of the picture in m; it stands 2 x BARE m high
function bareGeo({ boughs }, pine) {
  const B = new Build(), [trunk, ...rest] = boughs, box = new THREE.Box3();
  for (const b of rest) box.expandByPoint(b.pts[0]).expandByPoint(b.pts.at(-1));
  const w = trunk.r[0] + 0.25, low = pine ? 3 : box.min.y, card = (ax, i, w0, w1, y0, y1, pivot) => {
    const n = V(ax.z, 0, ax.x); // env.js lights it as round wood
    B.quad(...[[w0, y0], [w1, y0], [w1, y1], [w0, y1]].map(([x, y]) => {
      const p = ax.clone().multiplyScalar(x).setY(y);
      return B.vert(p, n, [1, 1, 1], (i + 0.5 + (x / BARE) * 0.5) / 2, 1 - (y + 0.1) / (2 * BARE), pivot ?? p);
    }));
  };
  for (const [i, k] of ['x', 'z'].entries()) {
    const ax = V(+(k === 'x'), 0, +(k === 'z'));
    card(ax, i, -w, w, -0.1, low);
    if (!pine) card(ax, i, Math.max(-BARE, box.min[k] - 0.1), Math.min(BARE, box.max[k] + 0.1), low, box.max.y + 0.1, V(0, 5, 0));
  }
  return B.done();
}

// A whole far-off pine: its side view on one camera-facing card.
function pineCard(look) {
  const B = new Build(), mid = V(0, PINE_CARD / 2, 0);
  B.quad(...[[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) =>
    B.vert(V(x * PINE_CARD / 2, (y + 1) * PINE_CARD / 2, 0), V(0, 0.8, 0), look.leaf.map((c) => c * 0.8), ...cellUV(3, 0.5 + x * 0.5, 0.5 - y * 0.5), mid)));
  return B.done();
}

// ---------------- pictures ----------------
const LIN = Float32Array.from({ length: 256 }, (_, i) => new THREE.Color(0, 0, 0).setRGB(i / 255, 0, 0, THREE.SRGBColorSpace).r);
const byte = (v) => Math.round(255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055));
// Gives cells 2 and 3 of a leaf sheet (N pixels square) the mean colour of cells 0 and 1: near and far leaves share one
// leaf colour, one autumn and one snow, all of which multiply or read the picture.
export function levelCells(px, N) {
  const H = N / 2;
  const mean = (x0, y0, w) => {
    const m = [0, 0, 0, 0];
    for (let y = y0; y < y0 + H; y++) for (let x = x0; x < x0 + w; x++) { const i = (y * N + x) * 4, a = px[i + 3]; for (let k = 0; k < 3; k++) m[k] += LIN[px[i + k]] * a; m[3] += a; }
    return m.map((v) => v / Math.max(1, m[3]));
  };
  const want = mean(0, 0, N);
  for (const x0 of [0, H]) for (let pass = 0; pass < 4; pass++) { // more than once: the brightest pixels clip
    const m = mean(x0, H, H), map = [0, 1, 2].map((k) => Uint8Array.from(LIN, (v) => byte(Math.min(1, v * want[k] / Math.max(1e-4, m[k])))));
    for (let y = H; y < N; y++) for (let x = x0; x < x0 + H; x++) { const i = (y * N + x) * 4; for (let k = 0; k < 3; k++) px[i + k] = map[k][px[i + k]]; }
  }
}

// Mipmaps that keep the share of pixels past half alpha, so a crown does not thin out with distance; with keep off, plain
// averages. px: RGBA bytes.
export function coverMips(px, w, h, keep = true) {
  const sum = [0, 0, 0];
  let n = 0, solid = 0;
  for (let i = 0; i < px.length; i += 4) if (px[i + 3] > 127) { sum[0] += px[i]; sum[1] += px[i + 1]; sum[2] += px[i + 2]; solid++; }
  for (let i = 0; i < px.length; i += 4) if (px[i + 3] === 0) for (let k = 0; k < 3; k++) px[i + k] = sum[k] / Math.max(1, solid); // no dark rims
  const share = solid / (w * h), out = [{ data: px, width: w, height: h }];
  for (let raw = px; w > 1 || h > 1;) {
    const W = Math.max(1, w >> 1), H = Math.max(1, h >> 1), next = new Uint8Array(W * H * 4), count = new Uint32Array(256);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let k = 0; k < 4; k++) {
        const j = (Math.min(h - 1, y * 2 + (k >> 1)) * w + Math.min(w - 1, x * 2 + (k & 1))) * 4, q = raw[j + 3] + 0.01;
        r += raw[j] * q; g += raw[j + 1] * q; b += raw[j + 2] * q; a += q;
      }
      const o = (y * W + x) * 4;
      next[o] = r / a; next[o + 1] = g / a; next[o + 2] = b / a; next[o + 3] = Math.round(a / 4);
      count[next[o + 3]]++;
    }
    const want = share * W * H; // the alpha t that this many pixels reach becomes the new half
    let t = 255;
    for (n = count[255]; t > 1 && n < want; n += count[--t]);
    if (t < 255 && n - want > want - n + count[t]) t++;
    const data = next.slice();
    if (keep) for (let i = 3; i < data.length; i += 4) data[i] = Math.min(255, (next[i] * 128) / t);
    out.push({ data, width: W, height: H });
    raw = next; w = W; h = H;
  }
  return out;
}

// A w x h picture drawn by draw(context), as a cut-out texture; leaves: a leaf sheet. Outside a browser: an empty texture.
function picture(w, h, draw, leaves = false) {
  if (typeof document === 'undefined') return new THREE.Texture();
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true });
  draw(g);
  const px = new Uint8Array(g.getImageData(0, 0, w, h).data.buffer), t = new THREE.DataTexture(px, w, h);
  if (leaves) levelCells(px, w);
  t.mipmaps = coverMips(px, w, h, leaves);
  t.colorSpace = THREE.SRGBColorSpace;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

const CELL = 512;
const rgb = (r, g, b) => `rgb(${r | 0},${g | 0},${b | 0})`;

function drawLeaf(g, x, y, ang, len, oak, rng) {
  const k = 190 + rng() * 65, warm = 0.86 + rng() * 0.14, N = 28, side = [];
  for (let i = 0; i <= N; i++) {
    const t = i / N;
    side.push([t * len, len * (oak ? 0.27 * Math.sin(Math.PI * t ** 0.75) * (1 + 0.24 * Math.sin(t * 25 - 1)) : 0.34 * Math.sin(Math.PI * t ** 0.62))]);
  }
  g.save();
  g.translate(x, y); g.rotate(ang);
  for (const s of [1, -1]) { // two halves, one in the shade of the fold
    const q = k * (s > 0 ? 1 : 0.84), f = g.createLinearGradient(0, 0, len, 0);
    f.addColorStop(0, rgb(q * 0.8, q * 0.84, q * 0.8)); f.addColorStop(1, rgb(q, q, q * warm));
    g.fillStyle = f;
    g.beginPath(); g.moveTo(0, 0);
    for (const [a, b] of side) g.lineTo(a, b * s);
    g.closePath(); g.fill();
  }
  g.strokeStyle = 'rgba(255,255,235,0.4)';
  g.lineWidth = len * 0.022;
  g.beginPath(); g.moveTo(0, 0); g.lineTo(len * 0.95, 0); g.stroke();
  g.lineWidth = len * 0.01;
  g.beginPath();
  for (let t = 0.15; t < 0.8; t += 0.13) for (const s of [1, -1]) { g.moveTo(t * len, 0); g.lineTo((t + 0.14) * len, s * len * 0.2 * Math.sin(Math.PI * t)); }
  g.stroke();
  g.restore();
}

// about 30 leaves on a forked twig, its foot at the bottom middle of the cell
function drawLeaves(g, oak, rng) {
  const foot = [CELL / 2, CELL - 4], leaves = [];
  g.strokeStyle = rgb(120, 95, 75); g.lineCap = 'round';
  for (const [i, a] of [-0.8, 0.75, -0.42, 0.36, -0.04].entries()) {
    const from = [foot[0], foot[1] - CELL * [0.08, 0.16, 0.3, 0.38, 0][i]], L = CELL * [0.5, 0.5, 0.46, 0.4, 0.78][i], tip = [from[0] + Math.sin(a) * L, from[1] - Math.cos(a) * L];
    g.lineWidth = i < 4 ? 4 : 6; g.beginPath(); g.moveTo(...from); g.lineTo(...tip); g.stroke();
    const n = i < 4 ? 6 : 7;
    for (let k = 0; k < n; k++) {
      const t = 0.32 + (0.68 * k) / (n - 1), s = k === n - 1 ? 0 : k % 2 ? 1 : -1;
      leaves.push([from[0] + (tip[0] - from[0]) * t, from[1] + (tip[1] - from[1]) * t, a - Math.PI / 2 + s * (0.7 + rng() * 0.5)]);
    }
  }
  for (const [x, y, a] of leaves.sort(() => rng() - 0.5)) drawLeaf(g, x, y, a, CELL * (oak ? 0.2 : 0.165) * (0.85 + rng() * 0.3), oak, rng);
}

function drawNeedles(g, rng) {
  const x0 = CELL / 2, needles = (x, y, a, L) => {
    for (let d = 0; d < L; d += 5) for (const s of [1, -1]) {
      const k = 130 + rng() * 115, b = a + s * (0.5 + rng() * 0.45), l = 24 + rng() * 14, px = x + Math.sin(a) * d, py = y - Math.cos(a) * d;
      g.strokeStyle = rgb(k * 0.95, k, k * 0.9); g.lineWidth = 3.6;
      g.beginPath(); g.moveTo(px, py); g.lineTo(px + Math.sin(b) * l, py - Math.cos(b) * l); g.stroke();
    }
  };
  g.lineCap = 'round';
  g.strokeStyle = rgb(150, 105, 80); g.lineWidth = 8;
  g.beginPath(); g.moveTo(x0, CELL); g.lineTo(x0, 40); g.stroke();
  for (let i = 0; i < 9; i++) for (const s of [-1, 1]) {
    const t = i / 8, y = CELL - 20 - t * (CELL - 110) - rng() * 16, L = (CELL * 0.46 * (1 - t * 0.72)) * (0.72 + rng() * 0.28);
    needles(x0, y, s * (1.0 - t * 0.35), L);
  }
  needles(x0, 90, 0, 62);
}

// The leaf sheet: cells 0 and 1 are sprigs, cell 2 the far picture made of them (a puff, or a ring of pine branches),
// cell 3 a whole pine from the side.
function leafSheet(type, { sprigs }, rng) {
  return picture(CELL * 2, CELL * 2, (g) => {
    for (let i = 0; i < 2; i++) {
      g.save(); g.translate(i * CELL, 0);
      g.beginPath(); g.rect(2, 2, CELL - 4, CELL - 4); g.clip();
      if (type === 0) drawNeedles(g, rng); else drawLeaves(g, type === 2, rng);
      g.restore();
    }
    g.save(); g.translate(CELL / 2, CELL * 1.5);
    g.beginPath(); g.rect(2 - CELL / 2, 2 - CELL / 2, CELL - 4, CELL - 4); g.clip();
    const n = type === 0 ? 14 : 28, order = Array.from({ length: n }, (_, i) => i);
    if (type) order.sort(() => rng() - 0.5); // overlap at random, not from the middle out
    for (const i of order) {
      const a = type === 0 ? (i / 7) * Math.PI * 2 + (i > 6 ? 0.45 : 0) + rng() * 0.15 : i * TURN, d = type === 0 ? 0 : CELL * 0.37 * Math.sqrt(i / n) * (0.7 + rng() * 0.3);
      const s = type === 0 ? CELL * (0.5 - (i > 6 ? 0.1 : 0)) : CELL * (0.21 + rng() * 0.09);
      g.save(); g.rotate(a); g.translate(0, -d); if (type) g.rotate(rng() * 1.6 - 0.8);
      g.drawImage(g.canvas, (i % 2) * CELL, 0, CELL, CELL, -s * 0.5, -s * (type === 0 ? 1 : 0.7), s, s);
      g.restore();
      g.globalCompositeOperation = 'source-atop'; // what lies below gets darker
      g.fillStyle = `rgba(0,0,0,0.02)`; g.fillRect(-CELL / 2, -CELL / 2, CELL, CELL);
      g.globalCompositeOperation = 'source-over';
    }
    g.restore();
    if (type) return;
    const PX = CELL / PINE_CARD, at = (p) => [CELL * 1.5 + p.x * PX, CELL * 2 - 4 - p.y * PX];
    g.strokeStyle = rgb(150, 105, 80); g.lineWidth = 0.4 * PX;
    g.beginPath(); g.moveTo(...at(V(0, 0, 0))); g.lineTo(...at(V(0, 7, 0))); g.stroke();
    for (const { p, end, size } of [...sprigs].sort((a, b) => a.end.z - b.end.z)) {
      const [x0, y0] = at(p), [x1, y1] = at(end), L = Math.max(Math.hypot(x1 - x0, y1 - y0), size * 0.6 * PX), w = size * 0.8 * PX;
      g.save(); g.translate(x0, y0); g.rotate(Math.atan2(x1 - x0, y0 - y1));
      g.drawImage(g.canvas, 0, 0, CELL, CELL, -w / 2, -L, w, L);
      g.restore();
    }
  }, true);
}

function barePicture({ boughs }, look, birch) {
  const PX = 512 / (2 * BARE), css = (c) => new THREE.Color(...c).getStyle();
  return picture(1024, 512, (g) => {
    g.lineCap = 'round';
    for (const [i, ax] of ['x', 'z'].entries()) for (const { pts, r, twig } of boughs) {
      const at = (p) => [(i + 0.5) * 512 + p[ax] * PX, 512 - (p.y + 0.1) * PX];
      g.strokeStyle = css(twig ? look.twig : look.wood);
      for (let k = 1; k < pts.length; k++) {
        g.lineWidth = (r[k - 1] + r[k]) * PX; // twigs under a pixel come out faint, as the near ones do
        g.beginPath(); g.moveTo(...at(pts[k - 1])); g.lineTo(...at(pts[k])); g.stroke();
      }
      if (birch && !twig) {
        const rng = mulberry32(7);
        g.fillStyle = css([0.05, 0.045, 0.04]);
        for (let k = 0; k < 40; k++) { const [x, y] = at(along({ pts }, k / 40)); g.fillRect(x - 9 + rng() * 10, y, 4 + rng() * 5, 1.5); }
      }
    }
  });
}

// Birch bark: near white with dark dashes across, tiling (multiplies the wood colour).
function birchBark(rng) {
  const t = picture(256, 512, (g) => {
    g.fillStyle = rgb(250, 248, 242); g.fillRect(0, 0, 256, 512);
    for (let i = 0; i < 90; i++) {
      const w = 12 + rng() * 60, h = 1.5 + rng() * 3.5, x = rng() * 256, y = 6 + rng() * 500, big = i < 9;
      g.fillStyle = `rgba(35,30,27,${0.35 + rng() * 0.55})`;
      for (const dx of [0, -256]) { g.beginPath(); g.ellipse(x + dx, y, big ? w * 0.7 : w / 2, big ? h * 2.4 : h / 2, 0, 0, 7); g.fill(); }
    }
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

// Per tree type (pine, birch, oak): near { trunk, crown } and far { farTrunk, farCrown } geometry, the leaf sheet and
// the far wood picture; card is the pine beyond the map; bark is the birch's own (pine and oak take the scan).
export function makeTrees(rng) {
  return [growPine, growBirch, growOak].map((grow, type) => {
    const tree = grow(rng), look = LOOK[type];
    return {
      trunk: woodGeo(tree, look), crown: leafGeo(tree, look, rng),
      farTrunk: bareGeo(tree, type === 0), farCrown: type === 0 ? skirtGeo(tree, look) : puffGeo(tree, look),
      leaves: leafSheet(type, tree, rng), card: type === 0 ? pineCard(look) : null, bare: barePicture(tree, look, type === 1), bark: type === 1 ? birchBark(rng) : null,
    };
  });
}
