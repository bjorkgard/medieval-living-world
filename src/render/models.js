// Procedural building models. Each model returns six stage groups
// (0 stakes, 1 foundation, 2 frame, 3 walls, 4 roof, 5 details) + construction props + effect anchors.
import * as THREE from 'three';
import { Kit, MATS, mat4 } from './kit.js';
import { mulberry32 } from '../core/rng.js';

const TIMBER = 0x8a7060, WOOD = 0xb89a78;
const PITCH = 0.85; // ~49 degrees, steep Nordic roofs

function kits() {
  return [new Kit(), new Kit(), new Kit(), new Kit(), new Kit(), new Kit(), new Kit()]; // 6 = props
}

function stakes(K, w, d) {
  for (const [x, z] of [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]]) K.box(MATS.planks, 0.08, 0.9, 0.08, x, 0.45, z, { color: 0xd0b090 });
  const c = 0xf0ead8;
  K.box(MATS.plain, w, 0.02, 0.02, 0, 0.7, d / 2, { color: c });
  K.box(MATS.plain, w, 0.02, 0.02, 0, 0.7, -d / 2, { color: c });
  K.box(MATS.plain, 0.02, 0.02, d, w / 2, 0.7, 0, { color: c });
  K.box(MATS.plain, 0.02, 0.02, d, -w / 2, 0.7, 0, { color: c });
}

function props(K, w, d, rng) {
  // stacked planks and a stone heap beside the site
  const px = -w / 2 - 1.6, pz = d / 2 + 0.4;
  for (let i = 0; i < 5; i++) K.box(MATS.planks, 2.2, 0.08, 0.26, px, 0.06 + i * 0.09, pz + (i % 2) * 0.05, { color: 0xffffff, ts: 1 });
  for (let i = 0; i < 7; i++) K.ball(MATS.stone, 0.22 + rng() * 0.12, px + (rng() - 0.5) * 1.2, 0.15, pz - 1.4 + (rng() - 0.5) * 0.8, { detail: 0 });
  // simple scaffolding poles
  for (const [x, z] of [[-w / 2 - 0.7, d / 2 + 0.7], [w / 2 + 0.7, d / 2 + 0.7], [w / 2 + 0.7, -d / 2 - 0.7], [-w / 2 - 0.7, -d / 2 - 0.7]]) {
    K.cyl(MATS.timber, 0.06, 0.07, 4.4, 5, x, 2.2, z, { color: 0xc8b090 });
  }
  K.box(MATS.planks, w + 1.6, 0.06, 0.5, 0, 1.6, d / 2 + 0.7, { color: 0xe0c8a0, ts: 1 });
  K.box(MATS.planks, w + 1.6, 0.06, 0.5, 0, 1.6, -d / 2 - 0.7, { color: 0xe0c8a0, ts: 1 });
}

function plinth(K, w, d, h = 0.45) {
  K.box(MATS.stone, w + 0.3, h + 1.4, d + 0.3, 0, h / 2 - 0.7, 0, { color: 0xd8d0c4, ts: 2 });
}

// Half-timbered storey: timber skeleton in F (frame kit), plaster infill + openings in W.
function storey(F, W, w, d, H, y0, o, rng) {
  const t = 0.2, pro = 0.06;
  const tint = o.plaster ?? 0xffffff;
  W.box(MATS.plaster, w - 0.04, H, d - 0.04, 0, y0 + H / 2, 0, { color: tint, ts: 2.5 });
  const beam = (bw, bh, bd, x, y, z, rot = {}) => F.box(MATS.timber, bw, bh, bd, x, y, z, { ts: 1.2, color: TIMBER, rotUV: bh > bw && bh > bd, ...rot });
  for (const sz of [1, -1]) {
    const z = sz * (d / 2 + pro - t / 2 + 0.03);
    beam(w + 0.1, t, t, 0, y0 + t / 2, z);
    beam(w + 0.1, t, t, 0, y0 + H - t / 2, z);
    beam(w, t * 0.8, t * 0.8, 0, y0 + H * 0.48, z);
  }
  for (const sx of [1, -1]) {
    const x = sx * (w / 2 + pro - t / 2 + 0.03);
    beam(t, t, d + 0.1, x, y0 + t / 2, 0);
    beam(t, t, d + 0.1, x, y0 + H - t / 2, 0);
    beam(t * 0.8, t * 0.8, d, x, y0 + H * 0.48, 0);
  }
  // posts
  const nx = Math.max(2, Math.round(w / 1.5));
  for (let i = 0; i <= nx; i++) {
    const x = -w / 2 + (i / nx) * w;
    for (const sz of [1, -1]) beam(t, H, t, x, y0 + H / 2, sz * (d / 2 + pro - t / 2 + 0.03));
  }
  const nz = Math.max(2, Math.round(d / 1.5));
  for (let i = 1; i < nz; i++) {
    const z = -d / 2 + (i / nz) * d;
    for (const sx of [1, -1]) beam(t, H, t, sx * (w / 2 + pro - t / 2 + 0.03), y0 + H / 2, z);
  }
  // diagonal braces in the end bays (the classic look)
  const bayW = w / nx;
  const bl = Math.hypot(bayW, H * 0.48);
  const ba = Math.atan2(bayW, H * 0.48);
  for (const sz of [1, -1]) {
    const z = sz * (d / 2 + pro - t / 2 + 0.03);
    beam(t * 0.7, bl, t * 0.7, -w / 2 + bayW / 2, y0 + H * 0.24, z, { rz: -ba });
    beam(t * 0.7, bl, t * 0.7, w / 2 - bayW / 2, y0 + H * 0.24, z, { rz: ba });
    if (o.crossBraces) {
      beam(t * 0.6, bl, t * 0.6, -w / 2 + bayW * 1.5, y0 + H * 0.74, z, { rz: ba });
      beam(t * 0.6, bl, t * 0.6, w / 2 - bayW * 1.5, y0 + H * 0.74, z, { rz: -ba });
    }
  }
  const bayD = d / nz;
  const bl2 = Math.hypot(bayD, H * 0.48), ba2 = Math.atan2(bayD, H * 0.48);
  for (const sx of [1, -1]) {
    const x = sx * (w / 2 + pro - t / 2 + 0.03);
    beam(t * 0.7, bl2, t * 0.7, x, y0 + H * 0.24, -d / 2 + bayD / 2, { rx: ba2 });
    beam(t * 0.7, bl2, t * 0.7, x, y0 + H * 0.24, d / 2 - bayD / 2, { rx: -ba2 });
  }
  // windows
  const winMat = () => (rng() < 0.7 ? MATS.window : MATS.windowDim);
  const shutter = o.shutter ?? 0x6a8a5a;
  const windowAt = (x, y, z, facing) => {
    const sx = facing === 'x' ? 0.1 : 0.72, sz = facing === 'x' ? 0.72 : 0.1;
    W.box(winMat(), sx, 0.62, sz, x, y, z, { ts: 1 });
    // mullion cross
    F.box(MATS.timber, facing === 'x' ? 0.13 : 0.06, 0.62, facing === 'x' ? 0.06 : 0.13, x, y, z, { color: TIMBER, ts: 1 });
    F.box(MATS.timber, facing === 'x' ? 0.13 : 0.74, 0.06, facing === 'x' ? 0.74 : 0.13, x, y, z, { color: TIMBER, ts: 1 });
    F.box(MATS.timber, facing === 'x' ? 0.18 : 0.9, 0.08, facing === 'x' ? 0.9 : 0.18, x, y - 0.36, z, { color: TIMBER, ts: 1 });
    // open shutters
    for (const s of [-1, 1]) {
      if (facing === 'x') F.box(MATS.planks, 0.04, 0.64, 0.36, x + Math.sign(x) * 0.12, y, z + s * 0.56, { color: shutter, ts: 1, ry: s * 0.4 });
      else F.box(MATS.planks, 0.36, 0.64, 0.04, x + s * 0.56, y, z + Math.sign(z) * 0.12, { color: shutter, ts: 1, ry: -s * 0.4 });
    }
    if (o.flowers && rng() < 0.6 && facing !== 'x') {
      W.box(MATS.planks, 0.8, 0.14, 0.2, x, y - 0.46, z + Math.sign(z) * 0.14, { color: 0x9a7050, ts: 1 });
      for (let i = 0; i < 5; i++) W.ball(MATS.plain, 0.07, x - 0.3 + i * 0.15, y - 0.34, z + Math.sign(z) * 0.15, { color: [0xd83030, 0xf0c020, 0xe060a0][i % 3], detail: 0 });
    }
  };
  const winY = y0 + H * 0.62;
  const slots = Math.max(1, nx - 1);
  for (let i = 0; i < slots; i++) {
    const x = -w / 2 + bayW * (i + 1.5) - bayW / 2;
    if (o.door !== undefined && Math.abs(x - o.door) < 1.0) continue;
    if (rng() < 0.8) windowAt(x, winY, d / 2 + 0.05, 'z');
    if (rng() < 0.6) windowAt(x, winY, -d / 2 - 0.05, 'z');
  }
  if (rng() < 0.7) windowAt(w / 2 + 0.05, winY, 0, 'x');
  if (rng() < 0.5) windowAt(-w / 2 - 0.05, winY, 0, 'x');
}

function door(F, W, x, y0, z, h = 1.95, wd = 1.0, col = 0xa07a58) {
  W.box(MATS.planks, wd, h, 0.12, x, y0 + h / 2, z, { color: col, ts: 1.2 });
  F.box(MATS.timber, wd + 0.3, 0.18, 0.2, x, y0 + h + 0.09, z + 0.02, { color: TIMBER, ts: 1 });
  F.box(MATS.timber, 0.15, h, 0.2, x - wd / 2 - 0.07, y0 + h / 2, z + 0.02, { color: TIMBER, ts: 1 });
  F.box(MATS.timber, 0.15, h, 0.2, x + wd / 2 + 0.07, y0 + h / 2, z + 0.02, { color: TIMBER, ts: 1 });
  W.box(MATS.iron, 0.06, 0.06, 0.06, x + wd * 0.3, y0 + 1.0, z + 0.08, { color: 0x333333 });
  // threshold step
  F.box(MATS.stone, wd + 0.5, 0.2, 0.6, x, y0 - 0.1, z + 0.35, { color: 0xc0b8a8, ts: 1 });
}

function gableRoof(K, mat, w, d, yEave, o = {}) {
  const over = o.over ?? 0.55, eave = o.eave ?? 0.6;
  const tanp = Math.tan(o.pitch ?? PITCH);
  const span = d + eave * 2;
  const rise = (span / 2) * tanp;
  const base = yEave - eave * tanp; // slab underside meets the wall top
  const thick = mat === MATS.thatch ? 0.38 : 0.16;
  K.roof(mat, w + over * 2, span, rise, thick, 0, base, 0, { color: o.color ?? 0xffffff, ts: mat === MATS.thatch ? 2.2 : 1.6 });
  if (mat === MATS.thatch) {
    K.cyl(MATS.thatch, 0.34, 0.34, w + over * 2 + 0.1, 8, 0, base + rise + 0.26, 0, { rz: Math.PI / 2, color: 0xb09060, ts: 1.5 });
  } else {
    K.box(MATS.timber, w + over * 2 + 0.1, 0.16, 0.3, 0, base + rise + 0.14, 0, { color: 0x6a5040, ts: 1 });
  }
  return (d / 2) * tanp; // gable height above the eave line
}

function gables(F, W, w, d, y, rise, tint = 0xffffff, mat = MATS.plaster) {
  for (const s of [1, -1]) {
    W.gable(mat, d, rise, 0.12, s * (w / 2 - 0.02), y, 0, { color: tint, ts: 2.5 });
    if (mat === MATS.plaster) {
      // gable timbers: king post + collar
      F.box(MATS.timber, 0.2, rise * 0.9, 0.2, s * (w / 2 + 0.06), y + rise * 0.45, 0, { color: TIMBER, ts: 1, rotUV: true });
      F.box(MATS.timber, 0.2, 0.18, d * 0.5, s * (w / 2 + 0.06), y + rise * 0.5, 0, { color: TIMBER, ts: 1 });
    }
  }
}

function chimney(K, x, z, yBase, top) {
  const h = top - yBase;
  K.box(MATS.stone, 0.75, h, 0.75, x, yBase + h / 2, z, { color: 0xc8beb0, ts: 1.5 });
  K.box(MATS.stone, 0.95, 0.18, 0.95, x, top, z, { color: 0xb0a898, ts: 1.5 });
  return [x, top + 0.3, z];
}

function barrel(K, x, y, z, s = 1) {
  K.cyl(MATS.planks, 0.3 * s, 0.26 * s, 0.75 * s, 10, x, y + 0.375 * s, z, { color: 0xa07850, ts: 1 });
  K.cyl(MATS.iron, 0.31 * s, 0.31 * s, 0.05 * s, 10, x, y + 0.2 * s, z, { color: 0x404040 });
  K.cyl(MATS.iron, 0.31 * s, 0.31 * s, 0.05 * s, 10, x, y + 0.6 * s, z, { color: 0x404040 });
}
function crate(K, x, y, z, s = 0.6, ry = 0) {
  K.box(MATS.planks, s, s, s, x, y + s / 2, z, { color: 0xc0a080, ts: 1, ry });
}
function woodpile(K, x, z, len, rng, ry = 0) {
  const c = Math.cos(ry), s = Math.sin(ry);
  for (let r = 0; r < 3; r++)
    for (let i = 0; i < 5 - r; i++) {
      const lx = (i - (4 - r) / 2) * 0.24, ly = 0.13 + r * 0.21;
      K.cyl(MATS.timber, 0.11, 0.11, len, 6, x + lx * c, ly, z - lx * s, { rx: Math.PI / 2, ry, color: 0xd0b090 + Math.floor(rng() * 3) * 0x000808, ts: 1 });
    }
}

// ---------------------------------------------------------------- models
function house(b, rng) {
  const K = kits();
  const w = b.w, d = b.d;
  const two = b.variant > 0.55;
  const thatched = b.variant < 0.8;
  const H = 2.5, y0 = 0.45;
  const tints = [0xffffff, 0xf6ead0, 0xf0e0c8, 0xfff4e0, 0xe8e4dc];
  const tint = tints[Math.floor(rng() * tints.length)];
  const shutter = [0x5f7f4f, 0x4f6a8a, 0x8a4a3a, 0x7a6a40][Math.floor(rng() * 4)];
  stakes(K[0], w, d);
  plinth(K[1], w, d, y0);
  const doorX = (rng() - 0.5) * (w * 0.3);
  storey(K[2], K[3], w, d, H, y0, { plaster: tint, door: doorX, shutter, flowers: true }, rng);
  door(K[2], K[3], doorX, y0, d / 2 + 0.07);
  let top = y0 + H;
  let ww = w, dd = d;
  if (two) {
    ww = w + 0.5; dd = d + 0.5;
    // jetty: joist ends under the overhang
    for (let i = 0; i < Math.round(ww / 0.7); i++) K[2].box(MATS.timber, 0.14, 0.18, dd + 0.1, -ww / 2 + 0.35 + i * 0.7, top + 0.09, 0, { color: TIMBER, ts: 1 });
    storey(K[2], K[3], ww, dd, H * 0.95, top + 0.18, { plaster: tint, shutter, crossBraces: true }, rng);
    top += 0.18 + H * 0.95;
  }
  const roofMat = thatched ? MATS.thatch : MATS.shingle;
  const rise = gableRoof(K[4], roofMat, ww, dd, top, { color: thatched ? 0xffffff : 0xffffff });
  gables(K[2], K[3], ww, dd, top, rise, tint);
  const cx = (rng() < 0.5 ? -1 : 1) * (ww / 2 - 1.0);
  const smoke = chimney(K[4], cx, 0.4, top - 0.6, top + rise * 0.75 + 0.9);
  // details
  woodpile(K[5], -w / 2 - 0.45, -0.6, 1.6, rng, Math.PI / 2);
  if (rng() < 0.6) barrel(K[5], w / 2 + 0.55, 0, d / 2 - 0.5);
  if (rng() < 0.5) K[5].box(MATS.planks, 1.4, 0.08, 0.35, doorX + 1.6, 0.45, d / 2 + 0.55, { color: 0xb09070, ts: 1 });
  props(K[6], w, d, rng);
  return { K, smoke: [smoke], lights: [[doorX + 0.75, y0 + 2.1, d / 2 + 0.3]] };
}

// ---------------------------------------------------------------- family life
// A view of kit K that places every part at a local offset and turn (annexes of a family house).
function placed(K, x, z, ry = 0) {
  const T = mat4(x, 0, z, 0, ry, 0);
  const P = Object.create(K);
  P.add = (mat, g, color, m) => K.add(mat, g, color, m ? T.clone().multiply(m) : T);
  return P;
}

// Colours and roof of a family house from its variant, so its extensions match it.
function familyLook(h) {
  const k = Math.floor(h.variant * 9973);
  return {
    tint: [0xffffff, 0xf6ead0, 0xf0e0c8, 0xfff4e0, 0xe8e4dc, 0xf4dcc8][k % 6],
    shutter: [0x5f7f4f, 0x4f6a8a, 0x8a4a3a, 0x7a6a40, 0x6a4a6a][k % 5],
    roof: k % 7 < 4 ? MATS.thatch : MATS.shingle,
    porch: k % 3 === 0,
    shed: k % 4 === 1,
  };
}
const FH = 2.5, FY = 0.45; // family house storey height and floor
const storeyTop = (n) => FY + FH + (n - 1) * (0.18 + FH * 0.95);

// One-storey annex (long or wing extension) centred on the part's local spot; a wing turns its ridge across the house.
function annex(K, p, look, rng) {
  const wing = p.kind === 'wing';
  const S = K.map((k) => placed(k, p.lx, p.lz, wing ? Math.PI / 2 : 0));
  const aw = wing ? p.d : p.w, ad = wing ? p.w : p.d, H = FH * 0.9;
  plinth(S[1], aw, ad, FY);
  storey(S[2], S[3], aw, ad, H, FY, { plaster: look.tint, shutter: look.shutter, flowers: true }, rng);
  const rise = gableRoof(S[4], look.roof, aw, ad, FY + H, { over: 0.3 });
  gables(S[2], S[3], aw, ad, FY + H, rise, look.tint);
  return S;
}

// Family house: level 1 looks vary (porch, woodshed, roof, colours); each growth step adds a storey, a longer end or a wing.
function family(b, rng) {
  const K = kits();
  const w = b.w, d = b.d, look = familyLook(b);
  const parts = b.parts || [];
  const storeys = 1 + parts.filter((p) => p.kind === 'tall').length;
  stakes(K[0], w, d);
  plinth(K[1], w, d, FY);
  const doorX = (rng() - 0.5) * (w * 0.3);
  storey(K[2], K[3], w, d, FH, FY, { plaster: look.tint, door: doorX, shutter: look.shutter, flowers: true }, rng);
  door(K[2], K[3], doorX, FY, d / 2 + 0.07);
  let ww = w, dd = d;
  for (let n = 1; n < storeys; n++) {
    const y = storeyTop(n);
    ww += 0.5; dd += 0.5; // each storey jetties out a little
    for (let i = 0; i < Math.round(ww / 0.7); i++) K[2].box(MATS.timber, 0.14, 0.18, dd + 0.1, -ww / 2 + 0.35 + i * 0.7, y + 0.09, 0, { color: TIMBER, ts: 1 });
    storey(K[2], K[3], ww, dd, FH * 0.95, y + 0.18, { plaster: look.tint, shutter: look.shutter, crossBraces: n === 1 }, rng);
  }
  const top = storeyTop(storeys);
  const rise = gableRoof(K[4], look.roof, ww, dd, top);
  gables(K[2], K[3], ww, dd, top, rise, look.tint);
  const smoke = chimney(K[4], (rng() < 0.5 ? -1 : 1) * (ww / 2 - 1.0), 0.4, top - 0.6, top + rise * 0.75 + 0.9);
  for (const p of parts) if (p.kind !== 'tall') annex(K, p, look, rng);
  if (look.porch) {
    for (const s of [-1, 1]) K[2].box(MATS.timber, 0.16, 2.2, 0.16, doorX + s * 0.9, FY + 1.1, d / 2 + 1.3, { color: TIMBER, ts: 1 });
    const P = placed(K[4], doorX, d / 2 + 0.9, Math.PI / 2);
    gableRoof(P, look.roof, 1.3, 2.0, FY + 2.2, { over: 0.1, eave: 0.2 });
  }
  if (look.shed && !parts.some((p) => p.kind === 'long')) {
    const sx = (doorX > 0 ? -1 : 1) * (w / 2 + 0.9);
    K[5].box(MATS.planks, 1.6, 1.6, d * 0.6, sx, 0.8, -d * 0.1, { color: 0x9a7a5a, ts: 1 });
    K[5].box(MATS.planks, 1.9, 0.08, d * 0.6 + 0.3, sx, 1.7, -d * 0.1, { rz: -Math.sign(sx) * 0.3, color: 0x8a6a4a, ts: 1 });
  } else woodpile(K[5], -w / 2 - 0.45, -0.6, 1.6, rng, Math.PI / 2);
  if (rng() < 0.6) barrel(K[5], w / 2 + 0.55, 0, d / 2 - 0.5);
  props(K[6], w, d, rng);
  return { K, smoke: [smoke], lights: [[doorX + 0.75, FY + 2.1, d / 2 + 0.3]] };
}

// Extension under construction: an annex rising in stages, or scaffolding up to the roof for an extra storey.
function extension(b, rng, sim) {
  const K = kits();
  const h = sim && sim.byId(b.of);
  const look = familyLook(h || b);
  if (b.part.kind === 'tall') {
    const top = storeyTop(1 + (h ? h.parts.filter((p) => p.kind === 'tall').length : 0));
    for (const [x, z] of [[-b.w / 2 - 0.8, b.d / 2 + 0.8], [b.w / 2 + 0.8, b.d / 2 + 0.8], [b.w / 2 + 0.8, -b.d / 2 - 0.8], [-b.w / 2 - 0.8, -b.d / 2 - 0.8]]) {
      K[0].cyl(MATS.timber, 0.07, 0.08, top + 3, 5, x, (top + 3) / 2, z, { color: 0xc8b090 });
    }
    for (let i = 1; i <= 4; i++) for (const s of [1, -1]) K[i].box(MATS.planks, b.w + 1.8, 0.06, 0.5, 0, top - 1.6 + i * 0.9, s * (b.d / 2 + 0.8), { color: 0xe0c8a0, ts: 1 });
  } else {
    stakes(K[0], b.w, b.d);
    annex(K, { ...b.part, lx: 0, lz: 0 }, look, rng);
  }
  props(K[6], b.w, b.d, rng);
  return { K };
}

// The playfield's swing and seesaw move by sim time, so a child riding them (render/villagers.js) keeps in step.
export const SWING_ROPE = 1.85, SEESAW_ARM = 1.2; // rope length below the bar; pivot to the seat end a child uses
export const swingAngle = (t) => 0.5 * Math.sin(t * 2.2);
export const seesawTilt = (t) => 0.18 * Math.sin(t * 1.7);

// Playfield: swing, seesaw and sandbox at the spots children use (sim/villagers.js playTask).
function playfield(b, rng) {
  const K = kits();
  const w = b.w, d = b.d;
  stakes(K[0], w, d);
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * Math.PI * 2;
    if (Math.abs(a - Math.PI / 2) < 0.3) continue; // gap toward the village
    K[2].cyl(MATS.timber, 0.05, 0.06, 0.7, 5, Math.cos(a) * w / 2, 0.35, Math.sin(a) * d / 2, { color: 0xb09070 });
  }
  // swing at (-2.6, -1)
  for (const s of [-1, 1]) for (const t of [-1, 1]) K[2].box(MATS.timber, 0.12, 2.5, 0.12, -2.6 + s * 0.9, 1.2, -1 + t * 0.35, { rx: t * 0.25, color: 0x8a6a4a, ts: 1 });
  K[3].box(MATS.timber, 2.0, 0.14, 0.14, -2.6, 2.4, -1, { color: 0x8a6a4a, ts: 1 });
  // ropes and seat hang from the bar (separate, animated)
  const SW = new Kit();
  for (const s of [-1, 1]) SW.box(MATS.plain, 0.02, SWING_ROPE, 0.02, s * 0.25, -SWING_ROPE / 2, 0, { color: 0xd8c8a0 });
  SW.box(MATS.planks, 0.6, 0.05, 0.25, 0, -SWING_ROPE, 0, { color: 0xa07850, ts: 1 });
  const swing = new THREE.Group();
  swing.add(SW.build());
  swing.position.set(-2.6, 2.4, -1);
  // seesaw at (1.6, -1.6): the plank tilts on its block (separate, animated)
  K[3].box(MATS.timber, 0.3, 0.4, 0.3, 1.6, 0.2, -1.6, { color: 0x6a4a30, ts: 1 });
  const SS = new Kit();
  SS.box(MATS.planks, 3.2, 0.08, 0.3, 0, 0, 0, { color: 0xc0a080, ts: 1 });
  for (const s of [-1, 1]) SS.box(MATS.timber, 0.06, 0.3, 0.06, s * (SEESAW_ARM - 0.25), 0.15, 0, { color: 0x6a4a30, ts: 1 }); // handles
  const seesaw = new THREE.Group();
  seesaw.add(SS.build());
  seesaw.position.set(1.6, 0.45, -1.6);
  seesaw.rotation.z = 0.15;
  // sandbox at (2, 1.8)
  for (const [x, z, sx, sz] of [[2, 1.0, 1.8, 0.1], [2, 2.6, 1.8, 0.1], [1.1, 1.8, 0.1, 1.7], [2.9, 1.8, 0.1, 1.7]]) K[4].box(MATS.planks, sx, 0.25, sz, x, 0.12, z, { color: 0xb09070, ts: 1 });
  K[5].box(MATS.plain, 1.7, 0.12, 1.5, 2, 0.08, 1.8, { color: 0xe8d8a8 });
  props(K[6], w, d, rng);
  return { K, swing, seesaw };
}

// Graveyard: a low fence and one headstone per grave (sim/family.js die places them).
function graveyard(b, rng) {
  const K = kits();
  const w = b.w, d = b.d;
  const post = (x, z) => K[5].cyl(MATS.timber, 0.06, 0.07, 1.0, 5, x, 0.5, z, { color: 0x8a7060 });
  for (let i = 0; i <= 8; i++) { const x = -w / 2 + (i / 8) * w; post(x, -d / 2); if (Math.abs(x) > 0.8) post(x, d / 2); }
  for (let i = 1; i < 6; i++) for (const s of [-1, 1]) post(s * w / 2, -d / 2 + (i / 6) * d);
  for (const s of [-1, 1]) K[5].box(MATS.timber, w, 0.06, 0.06, 0, 0.75, s * d / 2, { color: 0x8a7060 });
  for (const s of [-1, 1]) K[5].box(MATS.timber, 0.06, 0.06, d, s * w / 2, 0.75, 0, { color: 0x8a7060 });
  for (const g of b.graves || []) {
    const lean = (rng() - 0.5) * 0.12;
    K[5].box(MATS.stone, 0.5, 0.6, 0.12, g.lx, 0.3, g.lz, { color: 0xb8b0a4, rz: lean, ts: 1 });
    K[5].cyl(MATS.stone, 0.25, 0.25, 0.12, 10, g.lx, 0.6, g.lz, { rx: Math.PI / 2, color: 0xb8b0a4, ts: 1 });
    K[5].box(MATS.plain, 0.4, 0.04, 1.0, g.lx, 0.02, g.lz + 0.65, { color: 0x6a5a40 }); // the grave mound
  }
  return { K };
}

function tent() {
  const K = kits();
  const L = 3.2, W = 2.6, H = 2.0;
  const a = Math.atan2(H, W / 2), s = Math.hypot(H, W / 2);
  for (const sg of [1, -1]) K[5].box(MATS.fabric, L, 0.04, s, 0, H / 2, sg * W / 4, { rx: sg * (Math.PI / 2 - a) * 1, color: 0xd8c8a0 });
  K[5].cyl(MATS.timber, 0.05, 0.05, L + 0.6, 5, 0, H, 0, { rz: Math.PI / 2, color: 0xa08060 });
  for (const x of [-L / 2 - 0.2, L / 2 + 0.2]) K[5].cyl(MATS.timber, 0.05, 0.05, H + 0.1, 5, x, H / 2, 0, { color: 0xa08060 });
  K[5].box(MATS.fabric, 0.8, 0.15, 1.6, 0.6, 0.08, 0, { color: 0x6a4a3a });
  barrel(K[5], -L / 2 - 0.6, 0, 1.2, 0.9);
  crate(K[5], -L / 2 - 0.5, 0, -1.1, 0.55, 0.3);
  return { K };
}

function stockpile(b, rng) {
  const K = kits();
  const w = b.w, d = b.d;
  for (let i = 0; i <= 6; i++) {
    const x = -w / 2 + (i / 6) * w;
    K[5].cyl(MATS.timber, 0.07, 0.08, 1.0, 5, x, 0.5, -d / 2, { color: 0xb09070 });
  }
  K[5].box(MATS.timber, w, 0.08, 0.08, 0, 0.8, -d / 2, { color: 0xb09070 });
  K[5].box(MATS.timber, w, 0.08, 0.08, 0, 0.45, -d / 2, { color: 0xb09070 });
  // small lean-to shelter at the back
  for (const x of [-w / 2 + 0.3, -w / 2 + 2.6]) for (const z of [-d / 2 + 0.3, -d / 2 + 2.0]) K[5].cyl(MATS.timber, 0.07, 0.08, 2.1, 5, x, 1.05, z, { color: 0xb09070 });
  K[5].box(MATS.planks, 2.8, 0.08, 2.4, -w / 2 + 1.45, 2.05, -d / 2 + 1.15, { rx: -0.15, color: 0xc0a080, ts: 1 });
  crate(K[5], -w / 2 + 0.9, 0, -d / 2 + 0.9, 0.6, 0.2);
  crate(K[5], -w / 2 + 1.6, 0, -d / 2 + 0.8, 0.5, -0.3);
  barrel(K[5], -w / 2 + 2.2, 0, -d / 2 + 1.5);
  void rng;
  return { K, piles: true };
}

function sawpit(b, rng) {
  const K = kits();
  const w = b.w, d = b.d;
  stakes(K[0], w, d);
  K[1].box(MATS.planks, 4.2, 0.3, 1.2, 0, 0.0, 0, { color: 0x403020, ts: 1 });
  // trestles
  for (const x of [-1.4, 1.4]) {
    for (const s of [-1, 1]) K[2].box(MATS.timber, 0.12, 1.5, 0.12, x, 0.7, s * 0.35, { rx: s * 0.25, color: 0xb09070, ts: 1 });
    K[2].box(MATS.timber, 0.16, 0.16, 1.0, x, 1.35, 0, { color: 0xb09070, ts: 1 });
  }
  K[3].cyl(MATS.timber, 0.25, 0.27, 4.4, 9, 0, 1.6, 0, { rz: Math.PI / 2, color: 0xc0a070 });
  // lean-to roof
  for (const [x, z, h] of [[-w / 2 + 0.2, -d / 2 + 0.2, 2.9], [w / 2 - 0.2, -d / 2 + 0.2, 2.9], [-w / 2 + 0.2, d / 2 - 0.2, 2.3], [w / 2 - 0.2, d / 2 - 0.2, 2.3]]) K[2].cyl(MATS.timber, 0.08, 0.09, h, 6, x, h / 2, z, { color: 0xb09070 });
  K[4].box(MATS.shingle, w + 0.4, 0.12, d + 0.4, 0, 2.65, 0, { rx: 0.14, ts: 1.6 });
  woodpile(K[5], w / 2 + 0.8, 0, 2.2, rng, 0);
  K[5].box(MATS.planks, 1.8, 0.4, 0.5, -w / 2 - 0.7, 0.2, 0.8, { color: 0xffffff, ts: 1 });
  props(K[6], w, d, rng);
  return { K, piles: true };
}

function sawmill(b, rng, sim) {
  const K = kits();
  const w = b.w, d = b.d;
  stakes(K[0], w, d);
  plinth(K[1], w, d, 0.35);
  const H = 3.2;
  for (let i = 0; i <= 4; i++) for (const s of [-1, 1]) K[2].box(MATS.timber, 0.25, H, 0.25, -w / 2 + (i / 4) * w, 0.35 + H / 2, s * d / 2, { color: TIMBER, ts: 1 });
  K[2].box(MATS.timber, w + 0.3, 0.25, 0.25, 0, 0.35 + H, d / 2, { color: TIMBER, ts: 1 });
  K[2].box(MATS.timber, w + 0.3, 0.25, 0.25, 0, 0.35 + H, -d / 2, { color: TIMBER, ts: 1 });
  K[3].box(MATS.planks, w, H, 0.12, 0, 0.35 + H / 2, -d / 2, { color: 0x9a6a50, ts: 2 });
  K[3].box(MATS.planks, 0.12, H, d, -w / 2, 0.35 + H / 2, 0, { color: 0x9a6a50, ts: 2 });
  // saw frame + carriage
  K[3].box(MATS.timber, 0.2, 2.6, 0.2, 0.8, 1.6, -0.6, { color: TIMBER, ts: 1 });
  K[3].box(MATS.timber, 0.2, 2.6, 0.2, 0.8, 1.6, 0.6, { color: TIMBER, ts: 1 });
  K[3].box(MATS.timber, 0.2, 0.2, 1.4, 0.8, 2.9, 0, { color: TIMBER, ts: 1 });
  K[3].box(MATS.planks, w - 1.2, 0.2, 0.8, 0.4, 0.9, 0, { color: 0xb09070, ts: 1 });
  K[3].cyl(MATS.timber, 0.28, 0.3, 4.2, 9, -0.5, 1.3, 0, { rz: Math.PI / 2, color: 0xc0a070 });
  const rise = gableRoof(K[4], MATS.shingle, w, d, 0.35 + H, { pitch: 0.6 });
  gables(K[2], K[4], w, d, 0.35 + H, rise, 0x9a6a50, MATS.planks);
  woodpile(K[5], -w / 2 - 1.0, 1.0, 3, rng, 0);
  woodpile(K[5], -w / 2 - 1.0, -1.4, 3, rng, 0);
  for (let i = 0; i < 6; i++) K[5].box(MATS.planks, 3, 0.08, 1.0, w / 2 + 1.4, 0.05 + i * 0.09, 0.5, { color: 0xffffff, ts: 1, ry: Math.PI / 2 });
  props(K[6], w, d, rng);
  // waterwheel if water close
  let wheel = null;
  const T = sim.terrain;
  const k = T.cellOf(b.x, b.z);
  if (k >= 0 && T.waterDist[k] < 9) {
    wheel = new THREE.Group();
    const WK = new Kit();
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      WK.box(MATS.planks, 0.5, 0.06, 1.0, Math.cos(a) * 1.7, Math.sin(a) * 1.7, 0, { rz: a, color: 0x9a7a5a, ts: 1 });
      WK.box(MATS.timber, 0.08, 1.7, 0.08, Math.cos(a) * 0.85, Math.sin(a) * 0.85, 0.4, { rz: a - Math.PI / 2, color: TIMBER, ts: 1 });
      WK.box(MATS.timber, 0.08, 1.7, 0.08, Math.cos(a) * 0.85, Math.sin(a) * 0.85, -0.4, { rz: a - Math.PI / 2, color: TIMBER, ts: 1 });
    }
    WK.cyl(MATS.timber, 0.25, 0.25, 1.2, 8, 0, 0, 0, { rx: Math.PI / 2, color: TIMBER });
    wheel.add(WK.build());
    wheel.position.set(w / 2 + 0.9, 1.1, 0);
    wheel.rotation.y = Math.PI / 2;
  }
  return { K, piles: true, wheel, smoke: [] };
}

function dock(b, rng) {
  const K = kits();
  const w = b.w, d = b.d;
  stakes(K[0], w, d);
  plinth(K[1], w, d, 0.3);
  const H = 2.3;
  for (const [x, z] of [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]]) K[2].box(MATS.timber, 0.2, H, 0.2, x, 0.3 + H / 2, z, { color: TIMBER, ts: 1 });
  K[3].box(MATS.planks, w, H, d, 0, 0.3 + H / 2, 0, { color: 0x8a6a50, ts: 2 });
  door(K[2], K[3], 0, 0.3, d / 2 + 0.07, 1.8, 0.9);
  K[3].box(MATS.windowDim, 0.6, 0.5, 0.1, w / 2 - 1.1, 1.8, d / 2 + 0.05);
  const rise = gableRoof(K[4], MATS.shingle, w, d, 0.3 + H, { pitch: 0.75 });
  gables(K[2], K[4], w, d, 0.3 + H, rise, 0x8a6a50, MATS.planks);
  // pier into the water (behind the hut, -z)
  const L = b.pierLen || 8;
  const deckY = (b.deck ?? 0.6) - b.y;
  for (let s = 0; s <= L; s += 2) for (const x of [-0.9, 0.9]) K[1].cyl(MATS.timber, 0.12, 0.13, 3.5, 6, x, deckY - 1.6, -d / 2 - s, { color: 0x6a5040 });
  K[3].box(MATS.planks, 2.1, 0.12, L + 0.6, 0, deckY, -d / 2 - L / 2, { color: 0xb09878, ts: 1, ry: 0, rotUV: true });
  // net drying rack + barrels
  for (const x of [-w / 2 - 1.2, -w / 2 - 3.4]) K[5].cyl(MATS.timber, 0.05, 0.05, 2, 5, x, 1, 1.0, { color: 0x9a7a5a });
  K[5].box(MATS.fabric, 2.2, 1.3, 0.02, -w / 2 - 2.3, 1.2, 1.0, { color: 0x6a6050 });
  barrel(K[5], w / 2 + 0.6, 0, 0.8);
  barrel(K[5], w / 2 + 0.5, 0, -0.2, 0.85);
  crate(K[5], 0.6, deckY - 0.0, -d / 2 - L + 1.2, 0.5, 0.4);
  props(K[6], w, d, rng);
  return { K, smoke: [], lights: [[0.9, deckY + 1.6, -d / 2 - L + 0.3]] };
}

function farm(b, rng) {
  const K = kits();
  const w = b.w, d = b.d;
  stakes(K[0], w, d);
  plinth(K[1], w, d, 0.35);
  const H = 3.4;
  const red = 0x9a3a2a;
  for (let i = 0; i <= 5; i++) for (const s of [-1, 1]) K[2].box(MATS.timber, 0.25, H, 0.25, -w / 2 + (i / 5) * w, 0.35 + H / 2, s * (d / 2 + 0.05), { color: 0x6a5040, ts: 1 });
  K[3].box(MATS.planks, w, H, d, 0, 0.35 + H / 2, 0, { color: red, ts: 2 });
  // big barn doors (ajar) with white trim
  K[3].box(MATS.planks, 1.6, 2.8, 0.1, -0.85, 0.35 + 1.4, d / 2 + 0.2, { color: 0x7a2e22, ts: 1.5, ry: -0.35 });
  K[3].box(MATS.planks, 1.6, 2.8, 0.1, 0.85, 0.35 + 1.4, d / 2 + 0.06, { color: 0x7a2e22, ts: 1.5 });
  K[2].box(MATS.plain, 3.6, 0.15, 0.16, 0, 0.35 + 2.9, d / 2 + 0.08, { color: 0xf0ece0 });
  for (const s of [-1, 1]) K[2].box(MATS.plain, 0.15, 2.9, 0.16, s * 1.75, 0.35 + 1.45, d / 2 + 0.08, { color: 0xf0ece0 });
  for (const s of [-1, 1]) for (const z of [-d / 4, d / 4]) K[2].box(MATS.plain, 0.15, H, 0.15, s * (w / 2 + 0.05), 0.35 + H / 2, z, { color: 0xf0ece0 });
  K[3].box(MATS.windowDim, 0.7, 0.6, 0.1, w / 2 - 1.5, 2.6, d / 2 + 0.05);
  const rise = gableRoof(K[4], MATS.thatch, w, d, 0.35 + H, { pitch: 0.9 });
  gables(K[2], K[3], w, d, 0.35 + H, rise, red, MATS.planks);
  // hay stack, cart, fence bits
  K[5].ball(MATS.thatch, 1.3, -w / 2 - 2.2, 0.9, 1.0, { sy: 1.1, color: 0xe0c070 });
  K[5].cone(MATS.thatch, 1.25, 1.1, 10, -w / 2 - 2.2, 2.4, 1.0, { color: 0xd0b060 });
  // cart
  K[5].box(MATS.planks, 2.2, 0.12, 1.2, w / 2 + 2, 0.75, 1.2, { color: 0xb09070, ts: 1 });
  for (const s of [-1, 1]) K[5].box(MATS.planks, 2.2, 0.4, 0.06, w / 2 + 2, 0.95, 1.2 + s * 0.6, { color: 0xa08060, ts: 1 });
  for (const s of [-1, 1]) K[5].cyl(MATS.timber, 0.45, 0.45, 0.1, 10, w / 2 + 2, 0.45, 1.2 + s * 0.72, { rx: Math.PI / 2, color: 0x6a5040 });
  K[5].box(MATS.timber, 1.6, 0.08, 0.08, w / 2 + 3.8, 0.6, 1.2, { color: 0x8a7060, rz: 0.25, ts: 1 });
  barrel(K[5], -w / 2 + 0.6, 0, d / 2 + 0.6);
  props(K[6], w, d, rng);
  return { K, smoke: [], piles: 'food' };
}

function well(b, rng) {
  const K = kits();
  stakes(K[0], 2.6, 2.6);
  K[1].cyl(MATS.stone, 1.0, 1.05, 0.3, 14, 0, 0.0, 0, { color: 0xb8b0a0, ts: 1 });
  K[2].cyl(MATS.timber, 0.07, 0.08, 2.3, 6, -0.95, 1.15, 0, { color: TIMBER });
  K[2].cyl(MATS.timber, 0.07, 0.08, 2.3, 6, 0.95, 1.15, 0, { color: TIMBER });
  K[3].cyl(MATS.stone, 0.95, 1.0, 0.9, 14, 0, 0.45, 0, { color: 0xd0c8b8, ts: 1, open: true });
  K[3].cyl(MATS.stone, 0.8, 0.8, 0.9, 14, 0, 0.45, 0, { color: 0xa09888, ts: 1, open: true });
  K[3].cyl(MATS.water, 0.8, 0.8, 0.05, 14, 0, 0.5, 0, { color: 0x203840 });
  K[3].cyl(MATS.stone, 1.02, 1.02, 0.1, 14, 0, 0.92, 0, { color: 0xc0b8a8, ts: 1 });
  K[3].cyl(MATS.timber, 0.1, 0.1, 2.1, 8, 0, 1.75, 0, { rz: Math.PI / 2, color: 0x9a7a5a });
  gableRoof(K[4], MATS.shingle, 2.0, 1.4, 2.25, { pitch: 0.75, over: 0.2, eave: 0.25 });
  K[5].cyl(MATS.planks, 0.18, 0.15, 0.3, 8, 0.3, 1.2, 0, { color: 0x8a6a4a });
  K[5].cyl(MATS.plain, 0.01, 0.01, 0.45, 3, 0.3, 1.5, 0, { color: 0xc0b090 });
  barrel(K[5], 1.3, 0, 0.6, 0.7);
  void rng;
  return { K };
}

function smithy(b, rng) {
  const K = kits();
  const w = b.w, d = b.d;
  stakes(K[0], w, d);
  plinth(K[1], w, d, 0.3);
  const H = 2.6;
  for (const [x, z] of [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2], [0, d / 2], [0, -d / 2]]) K[2].box(MATS.timber, 0.26, H, 0.26, x, 0.3 + H / 2, z, { color: TIMBER, ts: 1 });
  K[2].box(MATS.timber, w + 0.3, 0.24, 0.24, 0, 0.3 + H, d / 2, { color: TIMBER, ts: 1 });
  K[2].box(MATS.timber, w + 0.3, 0.24, 0.24, 0, 0.3 + H, -d / 2, { color: TIMBER, ts: 1 });
  // stone back + side walls, front open
  K[3].box(MATS.stone, w, H, 0.4, 0, 0.3 + H / 2, -d / 2 + 0.2, { color: 0xd0c8b8, ts: 2 });
  K[3].box(MATS.stone, 0.4, H, d, -w / 2 + 0.2, 0.3 + H / 2, 0, { color: 0xd0c8b8, ts: 2 });
  K[3].box(MATS.stone, 0.4, 1.2, d, w / 2 - 0.2, 0.9, 0, { color: 0xd0c8b8, ts: 2 });
  // forge
  const fx = -w / 2 + 1.4, fz = -d / 2 + 1.2;
  K[3].box(MATS.stone, 1.8, 0.95, 1.5, fx, 0.3 + 0.48, fz, { color: 0xb0a898, ts: 1 });
  K[3].box(MATS.glow, 1.0, 0.1, 0.8, fx, 0.3 + 1.0, fz + 0.1);
  K[3].box(MATS.stone, 1.4, 1.4, 1.0, fx, 0.3 + 1.7, fz - 0.25, { color: 0xb0a898, ts: 1 });
  // anvil on a stump
  const ax = w * 0.18, az = 0.2;
  K[3].cyl(MATS.timber, 0.3, 0.32, 0.55, 8, ax, 0.3 + 0.27, az, { color: 0x9a7a5a });
  K[3].box(MATS.iron, 0.6, 0.18, 0.25, ax, 0.3 + 0.64, az, { color: 0x3a3a3e });
  K[3].box(MATS.iron, 0.3, 0.14, 0.18, ax - 0.4, 0.3 + 0.68, az, { color: 0x3a3a3e });
  // bellows + quench barrel + tool rack
  K[3].box(MATS.fabric, 0.9, 0.3, 0.6, fx + 1.3, 0.3 + 0.9, fz + 0.2, { color: 0x5a3a2a, rz: 0.2 });
  barrel(K[3], w / 2 - 1.0, 0.3, -d / 2 + 0.9, 0.9);
  K[3].box(MATS.planks, 1.6, 1.0, 0.06, 0.6, 0.3 + 1.5, -d / 2 + 0.43, { color: 0x8a6a50, ts: 1 });
  for (let i = 0; i < 5; i++) K[3].box(MATS.iron, 0.05, 0.5, 0.05, 0.0 + i * 0.3, 0.3 + 1.5, -d / 2 + 0.5, { color: 0x404040 });
  const rise = gableRoof(K[4], MATS.shingle, w, d, 0.3 + H, { pitch: 0.65 });
  gables(K[2], K[4], w, d, 0.3 + H, rise, 0x8a6a50, MATS.planks);
  const sm = chimney(K[4], fx, fz - 0.25, 0.3 + 2.4, 0.3 + H + rise + 1.0);
  K[5].box(MATS.planks, 0.9, 0.6, 0.06, w / 2 + 0.3, 2.2, d / 2 + 0.3, { color: 0x6a4a30, ts: 1 });
  K[5].box(MATS.iron, 0.4, 0.4, 0.04, w / 2 + 0.3, 2.2, d / 2 + 0.34, { color: 0x202020 });
  woodpile(K[5], w / 2 + 0.6, -0.8, 1.6, rng, Math.PI / 2);
  props(K[6], w, d, rng);
  return { K, smoke: [sm], sparks: [[fx, 0.3 + 1.15, fz + 0.1], [ax, 0.3 + 0.8, az]], forge: [fx, 0.3 + 1.4, fz + 0.4], lights: [[fx, 0.3 + 1.6, fz + 0.6]] };
}

function pen(b, rng) {
  const K = kits();
  const w = b.w, d = b.d;
  stakes(K[0], w, d);
  const post = (x, z) => K[2].cyl(MATS.timber, 0.07, 0.08, 1.25, 5, x, 0.6, z, { color: 0xa08060 });
  const per = [];
  for (let i = 0; i <= Math.round(w / 1.6); i++) per.push([-w / 2 + (i / Math.round(w / 1.6)) * w, -d / 2], [-w / 2 + (i / Math.round(w / 1.6)) * w, d / 2]);
  for (let i = 1; i < Math.round(d / 1.6); i++) per.push([-w / 2, -d / 2 + (i / Math.round(d / 1.6)) * d], [w / 2, -d / 2 + (i / Math.round(d / 1.6)) * d]);
  for (const [x, z] of per) post(x, z);
  for (const y of [0.45, 0.95]) {
    K[3].box(MATS.timber, w, 0.07, 0.07, 0, y, -d / 2, { color: 0xb09070, ts: 1 });
    K[3].box(MATS.timber, w / 2 - 0.8, 0.07, 0.07, -w / 4 - 0.4, y, d / 2, { color: 0xb09070, ts: 1 });
    K[3].box(MATS.timber, w / 2 - 0.8, 0.07, 0.07, w / 4 + 0.4, y, d / 2, { color: 0xb09070, ts: 1 });
    K[3].box(MATS.timber, 0.07, 0.07, d, -w / 2, y, 0, { color: 0xb09070, ts: 1 });
    K[3].box(MATS.timber, 0.07, 0.07, d, w / 2, y, 0, { color: 0xb09070, ts: 1 });
  }
  // shelter in the back corner
  for (const [x, z, h] of [[-w / 2 + 0.3, -d / 2 + 0.3, 2.2], [-w / 2 + 3.3, -d / 2 + 0.3, 2.2], [-w / 2 + 0.3, -d / 2 + 2.6, 1.8], [-w / 2 + 3.3, -d / 2 + 2.6, 1.8]]) K[2].cyl(MATS.timber, 0.07, 0.08, h, 5, x, h / 2, z, { color: 0xa08060 });
  K[4].box(MATS.thatch, 3.8, 0.25, 2.9, -w / 2 + 1.8, 2.05, -d / 2 + 1.45, { rx: 0.15, ts: 2 });
  K[5].box(MATS.planks, 1.8, 0.35, 0.5, w / 2 - 1.5, 0.18, -d / 2 + 1, { color: 0x9a7a5a, ts: 1 });
  K[5].ball(MATS.thatch, 0.6, -w / 2 + 1.5, 0.3, -d / 2 + 1.4, { sy: 0.6, color: 0xe0c070 });
  void rng;
  return { K };
}

function chapel(b, rng) {
  const K = kits();
  const w = b.w, d = b.d;
  stakes(K[0], w, d);
  plinth(K[1], w, d, 0.4);
  const H = 3.0, tar = 0x6a4a36;
  for (const [x, z] of [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]]) K[2].box(MATS.timber, 0.3, H, 0.3, x, 0.4 + H / 2, z, { color: 0x4a3426, ts: 1 });
  K[3].box(MATS.planks, w, H, d, 0, 0.4 + H / 2, 0, { color: tar, ts: 1.5 });
  door(K[2], K[3], 0, 0.4, d / 2 + 0.07, 2.2, 1.2, 0x5a3a28);
  for (const x of [-w / 2 + 1.3, w / 2 - 1.3]) for (const s of [1, -1]) K[3].box(MATS.window, 0.45, 1.1, 0.1, x, 2.4, s * (d / 2 + 0.05));
  const rise = gableRoof(K[4], MATS.shingle, w, d, 0.4 + H, { pitch: 1.0, color: 0xd0c0b0 });
  gables(K[2], K[4], w, d, 0.4 + H, rise, tar, MATS.planks);
  // bell turret on the ridge
  const ty = 0.4 + H + rise;
  K[4].box(MATS.planks, 1.1, 1.3, 1.1, w / 2 - 1.2, ty + 0.3, 0, { color: tar, ts: 1 });
  K[4].cone(MATS.shingle, 0.95, 1.8, 4, w / 2 - 1.2, ty + 1.85, 0, { ry: Math.PI / 4, color: 0xc0b0a0 });
  K[5].box(MATS.iron, 0.06, 0.8, 0.06, w / 2 - 1.2, ty + 3.1, 0, { color: 0x222222 });
  K[5].box(MATS.iron, 0.4, 0.06, 0.06, w / 2 - 1.2, ty + 3.2, 0, { color: 0x222222 });
  K[5].box(MATS.iron, 0.06, 0.8, 0.06, -w / 2 - 0.05, 0.4 + H + rise * 0.6, 0, { color: 0x222222 });
  // little graveyard crosses
  for (let i = 0; i < 4; i++) {
    const x = -w / 2 - 1.5 - (i % 2) * 1.2, z = -1.5 + Math.floor(i / 2) * 1.6;
    K[5].box(MATS.timber, 0.08, 0.8, 0.08, x, 0.4, z, { color: 0x8a7060 });
    K[5].box(MATS.timber, 0.4, 0.08, 0.08, x, 0.6, z, { color: 0x8a7060 });
  }
  props(K[6], w, d, rng);
  return { K, lights: [[0.9, 2.6, d / 2 + 0.3]] };
}

function tavern(b, rng) {
  const K = kits();
  const w = b.w, d = b.d;
  const H = 2.6, y0 = 0.5;
  const tint = 0xf4e6c8;
  stakes(K[0], w, d);
  plinth(K[1], w, d, y0);
  const doorX = -w * 0.18;
  storey(K[2], K[3], w, d, H, y0, { plaster: tint, door: doorX, shutter: 0x7a3a2a, flowers: true }, rng);
  door(K[2], K[3], doorX, y0, d / 2 + 0.07, 2.0, 1.3, 0x7a4a2a);
  const ww = w + 0.6, dd = d + 0.6, y1 = y0 + H + 0.2;
  for (let i = 0; i < Math.round(ww / 0.7); i++) K[2].box(MATS.timber, 0.15, 0.2, dd + 0.1, -ww / 2 + 0.35 + i * 0.7, y0 + H + 0.1, 0, { color: TIMBER, ts: 1 });
  storey(K[2], K[3], ww, dd, H, y1, { plaster: tint, shutter: 0x7a3a2a, crossBraces: true, flowers: true }, rng);
  const top = y1 + H;
  const rise = gableRoof(K[4], MATS.shingle, ww, dd, top, { pitch: 0.9, color: 0xe8d8c8 });
  gables(K[2], K[3], ww, dd, top, rise, tint);
  // dormer-ish chimneys
  const s1 = chimney(K[4], -ww / 2 + 1.2, -0.6, top - 0.5, top + rise * 0.8 + 1.0);
  const s2 = chimney(K[4], ww / 2 - 1.6, 0.5, top - 0.5, top + rise * 0.7 + 1.0);
  // sign bracket
  K[5].box(MATS.iron, 1.3, 0.06, 0.06, doorX + 1.4, y0 + 2.75, d / 2 + 0.65, { color: 0x222222, ry: Math.PI / 2 });
  // benches, table, barrels, lantern
  K[5].box(MATS.planks, 2.4, 0.1, 0.9, w / 2 - 2.2, 0.85, d / 2 + 1.6, { color: 0xa08060, ts: 1 });
  for (const s of [-1, 1]) K[5].box(MATS.planks, 2.4, 0.08, 0.35, w / 2 - 2.2, 0.48, d / 2 + 1.6 + s * 0.75, { color: 0xa08060, ts: 1 });
  for (const x of [-1, 1]) K[5].box(MATS.timber, 0.1, 0.8, 0.6, w / 2 - 2.2 + x, 0.4, d / 2 + 1.6, { color: 0x7a6050, ts: 1 });
  barrel(K[5], -w / 2 + 0.5, 0, d / 2 + 0.7);
  barrel(K[5], -w / 2 + 1.2, 0, d / 2 + 0.8, 0.9);
  barrel(K[5], -w / 2 + 0.85, 0.72, d / 2 + 0.75, 0.85);
  K[5].box(MATS.window, 0.18, 0.28, 0.18, doorX - 0.95, y0 + 2.2, d / 2 + 0.25);
  props(K[6], w, d, rng);
  // hanging sign: separate animated object
  const sign = new THREE.Group();
  const SK = new Kit();
  SK.box(MATS.planks, 0.06, 0.75, 1.0, 0, -0.55, 0, { color: 0x6a4428, ts: 1 });
  SK.cyl(MATS.iron, 0.012, 0.012, 0.25, 3, 0, -0.1, 0.4, { color: 0x222222 });
  SK.cyl(MATS.iron, 0.012, 0.012, 0.25, 3, 0, -0.1, -0.4, { color: 0x222222 });
  // painted tankard on the sign
  SK.cyl(MATS.plain, 0.15, 0.13, 0.32, 8, 0.05, -0.55, 0, { rz: Math.PI / 2, color: 0xe0b040 });
  SK.cyl(MATS.plain, 0.15, 0.13, 0.32, 8, -0.05, -0.55, 0, { rz: Math.PI / 2, color: 0xe0b040 });
  sign.add(SK.build());
  sign.position.set(doorX + 1.95, y0 + 2.75, d / 2 + 0.65);
  return { K, smoke: [s1, s2], sign, lights: [[doorX - 0.95, y0 + 2.2, d / 2 + 0.4]] };
}

function market(b, rng) {
  const K = kits();
  const w = b.w, d = b.d;
  stakes(K[0], w, d);
  // stone market cross in the middle
  K[1].box(MATS.stone, 1.8, 0.4, 1.8, 0, 0.2, 0, { color: 0xc8c0b0, ts: 1 });
  K[1].box(MATS.stone, 1.2, 0.35, 1.2, 0, 0.55, 0, { color: 0xc8c0b0, ts: 1 });
  K[2].box(MATS.stone, 0.4, 3.2, 0.4, 0, 2.2, 0, { color: 0xd0c8b8, ts: 1 });
  K[2].box(MATS.stone, 1.2, 0.3, 0.3, 0, 3.2, 0, { color: 0xd0c8b8, ts: 1 });
  const colors = [0xc03028, 0x2848a0, 0x2a7a3a, 0xd0a020, 0x8a2a7a, 0xc06020];
  const goods = [0xd03020, 0x60a030, 0xe0c040, 0x8a5a30, 0xd08040, 0xa0a8b0];
  const n = 6;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + 0.3;
    const r = 5.5;
    const cx = Math.cos(a) * r, cz = Math.sin(a) * r;
    const ry = -a + Math.PI / 2;
    const c = Math.cos(ry), s = Math.sin(ry);
    const P = (lx, lz) => [cx + lx * c + lz * s, cz - lx * s + lz * c];
    for (const [lx, lz, h] of [[-1.2, -0.7, 2.4], [1.2, -0.7, 2.4], [-1.2, 0.8, 2.0], [1.2, 0.8, 2.0]]) {
      const [x, z] = P(lx, lz);
      K[2].cyl(MATS.timber, 0.06, 0.07, h, 5, x, h / 2, z, { color: 0x9a7a5a });
    }
    const [tx, tz] = P(0, 0.55);
    K[3].box(MATS.planks, 2.5, 0.85, 0.6, tx, 0.42, tz, { ry, color: 0xb09070, ts: 1 });
    const [ax, az] = P(0, 0.1);
    K[4].box(MATS.cloth, 2.8, 0.04, 2.0, ax, 2.25, az, { ry, rx: -0.2, color: colors[i % colors.length], ts: 1.2 });
    for (let g = 0; g < 4; g++) {
      const [gx, gz] = P(-0.8 + g * 0.55, 0.55);
      if (g % 2) crate(K[5], gx, 0.85, gz, 0.4, ry);
      else for (let k = 0; k < 4; k++) K[5].ball(MATS.plain, 0.09, gx + (rng() - 0.5) * 0.3, 0.95 + (k > 2 ? 0.1 : 0), gz + (rng() - 0.5) * 0.25, { color: goods[(i + g) % goods.length], detail: 0 });
    }
    const [bx, bz] = P(1.6, -0.3);
    barrel(K[5], bx, 0, bz, 0.8);
  }
  return { K, lights: [[0, 3.6, 0.3]] };
}

function church(b, rng) {
  const K = kits();
  const w = b.w, d = b.d;
  stakes(K[0], w, d);
  plinth(K[1], w, d, 0.5);
  const H = 6.5, y0 = 0.5;
  const tw = 5.2, tx = -w / 2 + tw / 2; // tower at the west end
  // scaffolding as "frame" for stone buildings
  for (let i = 0; i <= 6; i++) for (const s of [-1, 1]) K[2].cyl(MATS.timber, 0.06, 0.07, H + 1, 5, -w / 2 + (i / 6) * w, (H + 1) / 2, s * (d / 2 + 0.7), { color: 0xc8b090 });
  K[3].box(MATS.stone, w - tw, H, d, tw / 2, y0 + H / 2, 0, { color: 0xe8e0d0, ts: 2.5 });
  // buttresses
  for (let i = 0; i <= 4; i++) for (const s of [-1, 1]) K[3].box(MATS.stone, 0.6, H * 0.8, 0.8, -w / 2 + tw + (i / 4) * (w - tw - 0.3), y0 + H * 0.4, s * (d / 2 + 0.35), { color: 0xd8d0c0, ts: 2 });
  // lancet windows
  for (let i = 0; i < 4; i++) for (const s of [-1, 1]) {
    const x = -w / 2 + tw + 1.4 + i * ((w - tw - 2) / 3.5);
    K[3].box(MATS.window, 0.6, 2.2, 0.12, x, y0 + H * 0.55, s * (d / 2 + 0.03));
    K[3].cone(MATS.window, 0.3, 0.5, 4, x, y0 + H * 0.55 + 1.35, s * (d / 2 + 0.03), { ry: Math.PI / 4 });
  }
  // east rose window
  K[3].cyl(MATS.window, 0.8, 0.8, 0.12, 12, w / 2 + 0.02, y0 + H * 0.7, 0, { rz: Math.PI / 2 });
  // tower
  const TH = 15;
  K[3].box(MATS.stone, tw, TH, tw, tx, y0 + TH / 2, 0, { color: 0xe0d8c8, ts: 2.5 });
  for (const s of [-1, 1]) {
    K[3].box(MATS.windowDim, 0.7, 1.6, 0.12, tx, y0 + TH - 2.0, s * (tw / 2 + 0.03));
    K[3].box(MATS.windowDim, 0.12, 1.6, 0.7, tx + s * (tw / 2 + 0.03), y0 + TH - 2.0, 0);
  }
  K[3].box(MATS.stone, tw + 0.3, 0.3, tw + 0.3, tx, y0 + TH, 0, { color: 0xc8c0b0, ts: 2 });
  // portal
  K[3].box(MATS.planks, 1.5, 2.6, 0.15, tx, y0 + 1.3, tw / 2 + 0.05, { color: 0x6a4428, ts: 1 });
  K[3].box(MATS.stone, 2.1, 0.4, 0.3, tx, y0 + 2.8, tw / 2 + 0.1, { color: 0xc0b8a8, ts: 1 });
  const rise = gableRoof(K[4], MATS.shingle, w - tw, d, y0 + H, { pitch: 1.0, color: 0x9a9aa8, over: 0.3 });
  void rise;
  for (const c of K[4].parts.get(MATS.shingle) || []) c.translate(tw / 2, 0, 0);
  for (const c of K[4].parts.get(MATS.timber) || []) c.translate(tw / 2, 0, 0);
  K[4].gable(MATS.stone, d, (d / 2) * Math.tan(1.0), 0.3, w / 2 - 0.1, y0 + H, 0, { color: 0xe8e0d0, ts: 2.5 });
  K[4].cone(MATS.shingle, tw * 0.78, 8, 4, tx, y0 + TH + 4.1, 0, { ry: Math.PI / 4, color: 0x8a9098 });
  K[5].box(MATS.iron, 0.1, 1.4, 0.1, tx, y0 + TH + 8.7, 0, { color: 0xc0a040 });
  K[5].box(MATS.iron, 0.7, 0.1, 0.1, tx, y0 + TH + 8.9, 0, { color: 0xc0a040 });
  for (let i = 0; i < 6; i++) {
    const x = w / 2 + 1.5 + (i % 3) * 1.3, z = -2 + Math.floor(i / 3) * 2.2;
    K[5].box(MATS.stone, 0.5, 0.8, 0.15, x, 0.4, z, { color: 0xb0aaa0, ts: 1 });
  }
  props(K[6], w, d, rng);
  return { K, lights: [[tx + 1.1, y0 + 2.4, tw / 2 + 0.4], [tx - 1.1, y0 + 2.4, tw / 2 + 0.4]] };
}

function mill(b, rng) {
  const K = kits();
  stakes(K[0], 6, 6);
  K[1].cyl(MATS.stone, 2.9, 3.1, 1.6, 14, 0, -0.2, 0, { color: 0xc8c0b0, ts: 2 });
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    K[2].cyl(MATS.timber, 0.08, 0.1, 8.5, 5, Math.cos(a) * 2.4, 4.2, Math.sin(a) * 2.4, { color: 0xc8b090, rz: Math.cos(a) * 0.06, rx: -Math.sin(a) * 0.06 });
  }
  K[3].cyl(MATS.plaster, 1.95, 2.7, 8, 14, 0, 4.6, 0, { color: 0xf2ece0, ts: 2.5 });
  K[3].box(MATS.planks, 1.0, 1.9, 0.12, 0, 1.55, 2.62, { color: 0x7a5030, ts: 1, rx: -0.09 });
  K[3].box(MATS.window, 0.45, 0.6, 0.1, 0, 5.2, 2.33, { rx: -0.09 });
  K[3].box(MATS.windowDim, 0.45, 0.6, 0.1, 0, 3.7, -2.45, { rx: 0.09 });
  K[3].box(MATS.planks, 2.6, 0.12, 1.2, 0, 3.0, 2.9, { color: 0xa08060, ts: 1 });
  K[4].cone(MATS.shingle, 2.35, 2.8, 14, 0, 8.6 + 1.4, 0, { color: 0xd0c0b0 });
  K[4].cyl(MATS.timber, 0.16, 0.2, 2.0, 8, 0, 9.0, 2.1, { rx: Math.PI / 2 - 0.1, color: TIMBER });
  // sails (animated group)
  const sails = new THREE.Group();
  const SK = new Kit();
  SK.cyl(MATS.timber, 0.3, 0.3, 0.5, 8, 0, 0, 0, { rx: Math.PI / 2, color: 0x6a5040 });
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2;
    const c = Math.cos(a), s = Math.sin(a);
    SK.box(MATS.timber, 0.16, 7.4, 0.14, s * 3.7, c * 3.7, 0, { rz: -a, color: 0x8a7060, ts: 1 });
    // lattice + cloth
    const off = 0.55;
    for (let k = 1; k <= 7; k++) {
      const r = k * 0.95;
      SK.box(MATS.timber, 1.3, 0.05, 0.05, s * r + c * off, c * r - s * off, 0.02, { rz: -a, color: 0xa08868, ts: 1 });
    }
    SK.box(MATS.fabric, 1.1, 6.2, 0.02, s * 4.1 + c * off, c * 4.1 - s * off, 0.05, { rz: -a, color: 0xf0e8d8 });
  }
  sails.add(SK.build());
  sails.position.set(0, 9.0, 3.05);
  K[5].box(MATS.fabric, 0.9, 0.5, 0.06, -0.9, 0.25, 3.2, { color: 0xd8c8a0 });
  K[5].box(MATS.fabric, 0.8, 0.5, 0.6, 1.2, 0.25, 3.0, { color: 0xd8c8a0, ry: 0.4 });
  props(K[6], 6, 6, rng);
  return { K, sails };
}

function keep(b, rng) {
  const K = kits();
  const w = b.w, d = b.d;
  stakes(K[0], w, d);
  K[1].box(MATS.stone, w + 0.6, 3.0, d + 0.6, 0, 0.0, 0, { color: 0xb8b0a0, ts: 2.5 });
  const T = 9.5, TH = 16;
  for (let i = 0; i <= 5; i++) for (const s of [-1, 1]) {
    K[2].cyl(MATS.timber, 0.07, 0.08, TH, 5, -T / 2 - 0.8 + (i / 5) * (T + 1.6), TH / 2, s * (T / 2 + 0.8), { color: 0xc8b090 });
    K[2].cyl(MATS.timber, 0.07, 0.08, TH, 5, s * (T / 2 + 0.8), TH / 2, -T / 2 - 0.8 + (i / 5) * (T + 1.6), { color: 0xc8b090 });
  }
  K[3].box(MATS.stone, T, TH, T, 0, 1.5 + TH / 2, 0, { color: 0xd8d0c0, ts: 3 });
  // corner turrets
  const tops = [];
  for (const [x, z] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    K[3].cyl(MATS.stone, 1.3, 1.5, TH + 3, 12, x * T / 2, 1.5 + (TH + 3) / 2, z * T / 2, { color: 0xd0c8b8, ts: 2.5 });
    tops.push([x * T / 2, 1.5 + TH + 3, z * T / 2]);
  }
  // windows / arrow slits
  for (let f = 0; f < 3; f++) for (const s of [-1, 1]) {
    K[3].box(f === 2 ? MATS.window : MATS.windowDim, 0.3, 1.0, 0.12, s * 2, 5 + f * 4, T / 2 + 0.03);
    K[3].box(MATS.windowDim, 0.12, 1.0, 0.3, s * (T / 2 + 0.03), 5 + f * 4, s * 1.5);
    K[3].box(MATS.windowDim, 0.3, 1.0, 0.12, s * 2, 5 + f * 4, -T / 2 - 0.03);
  }
  // gate + stairs
  K[3].box(MATS.planks, 1.6, 2.6, 0.2, 0, 3.0, T / 2 + 0.05, { color: 0x5a3a24, ts: 1 });
  for (let i = 0; i < 5; i++) K[3].box(MATS.stone, 2.4, 0.3, 0.5, 0, 0.15 + i * 0.3, T / 2 + 2.6 - i * 0.5, { color: 0xc0b8a8, ts: 1 });
  // crenellations
  for (let i = 0; i < 8; i++) for (const s of [-1, 1]) {
    const p = -T / 2 + 0.6 + i * ((T - 1.2) / 7);
    K[4].box(MATS.stone, 0.6, 0.8, 0.5, p, 1.5 + TH + 0.4, s * (T / 2 - 0.2), { color: 0xd0c8b8, ts: 1 });
    K[4].box(MATS.stone, 0.5, 0.8, 0.6, s * (T / 2 - 0.2), 1.5 + TH + 0.4, p, { color: 0xd0c8b8, ts: 1 });
  }
  for (const [x, y, z] of tops) K[4].cone(MATS.shingle, 1.75, 3.2, 12, x, y + 1.6, z, { color: 0x7a8090 });
  K[4].box(MATS.stone, T - 0.4, 0.3, T - 0.4, 0, 1.5 + TH, 0, { color: 0xb0a898, ts: 2 });
  // flag pole
  K[5].cyl(MATS.timber, 0.06, 0.08, 5, 6, 0, 1.5 + TH + 2.5, 0, { color: 0x6a5040 });
  const flag = new THREE.Group();
  const FK = new Kit();
  FK.box(MATS.fabric, 2.2, 1.3, 0.03, 1.1, 0, 0, { color: 0x2050a0 });
  FK.box(MATS.fabric, 2.2, 0.28, 0.035, 1.1, 0, 0, { color: 0xe0b020 });
  FK.box(MATS.fabric, 0.28, 1.3, 0.035, 0.75, 0, 0, { color: 0xe0b020 });
  flag.add(FK.build());
  flag.position.set(0.06, 1.5 + TH + 4.3, 0);
  props(K[6], w, d, rng);
  return { K, flag, lights: [[1.3, 4.0, T / 2 + 0.5], [-1.3, 4.0, T / 2 + 0.5]], smoke: [[T / 2 - 0.5, 1.5 + TH + 0.5, -T / 2 + 0.5]] };
}

function bridge(b) {
  const K = kits();
  const L = b.d, W = 3.0;
  const deck = b.deck - b.y; // relative (0)
  for (let s = -L / 2 + 1; s <= L / 2 - 1; s += 3) for (const x of [-W / 2 + 0.2, W / 2 - 0.2]) K[1].cyl(MATS.timber, 0.15, 0.17, 3.6, 6, x, deck - 1.9, s, { color: 0x5a4030 });
  for (const x of [-W / 2 + 0.2, 0, W / 2 - 0.2]) K[2].box(MATS.timber, 0.25, 0.3, L + 0.6, x, deck - 0.2, 0, { color: TIMBER, ts: 1.5 });
  K[3].box(MATS.planks, W, 0.12, L + 1.0, 0, deck, 0, { color: 0xc0a888, ts: 1.2, rotUV: true });
  for (const x of [-W / 2, W / 2]) {
    for (let s = -L / 2; s <= L / 2; s += 1.5) K[4].box(MATS.timber, 0.12, 1.0, 0.12, x, deck + 0.5, s, { color: TIMBER, ts: 1 });
    K[4].box(MATS.timber, 0.12, 0.12, L + 0.2, x, deck + 1.0, 0, { color: TIMBER, ts: 1.5 });
  }
  return { K, lights: [] };
}

// ---------------------------------------------------------------- trades
// Shop front shared by the butcher and the bakery: counter at x = w * 0.22 (sim/villagers.js counterSpots), awning, posts.
function shopFront(K, w, d, y0, awning) {
  const cx = w * 0.22, cz = d / 2 + 1.0;
  K[3].box(MATS.planks, 2.4, 1.0, 0.55, cx, 0.5, cz, { color: 0x8a6448, ts: 1 });
  K[3].box(MATS.planks, 2.6, 0.08, 0.7, cx, 1.04, cz, { color: 0xc0a080, ts: 1 });
  for (const s of [-1, 1]) K[2].cyl(MATS.timber, 0.07, 0.08, 2.5, 6, cx + s * 1.35, 1.25, d / 2 + 1.55, { color: TIMBER });
  K[4].box(MATS.cloth, 3.0, 0.04, 1.7, cx, y0 + 2.15, d / 2 + 0.8, { rx: 0.28, color: awning, ts: 1.2 });
  return [cx, cz];
}

function butcher(b, rng) {
  const K = kits();
  const w = b.w, d = b.d, H = 2.5, y0 = 0.45;
  stakes(K[0], w, d);
  plinth(K[1], w, d, y0);
  const doorX = -w * 0.25;
  storey(K[2], K[3], w, d, H, y0, { plaster: 0xf6ece4, door: doorX, shutter: 0x8a3a30 }, rng);
  door(K[2], K[3], doorX, y0, d / 2 + 0.07);
  const rise = gableRoof(K[4], MATS.shingle, w, d, y0 + H, { color: 0xd8c8b8 });
  gables(K[2], K[3], w, d, y0 + H, rise, 0xf6ece4);
  const [cx, cz] = shopFront(K, w, d, y0, 0xb03a32);
  // meat on the counter and hams hanging from a rail under the awning
  for (let i = 0; i < 4; i++) K[5].ball(MATS.plain, 0.13, cx - 0.8 + i * 0.5, 1.15, cz, { sx: 1.5, color: i % 2 ? 0xc04a40 : 0xe8c8b8, detail: 0 });
  K[5].box(MATS.timber, 2.6, 0.06, 0.06, cx, 2.25, d / 2 + 1.35, { color: 0x6a5040, ts: 1 });
  for (let i = 0; i < 4; i++) {
    const x = cx - 0.9 + i * 0.6;
    K[5].cyl(MATS.iron, 0.01, 0.01, 0.2, 3, x, 2.12, d / 2 + 1.35, { color: 0x303030 });
    K[5].ball(MATS.plain, 0.15, x, 1.85, d / 2 + 1.35, { sy: 1.7, color: 0xa8443a, detail: 1 });
  }
  // chopping block with a cleaver (the butcher works here, sim/villagers.js butcherTask)
  const bx = -w / 2 - 1.0, bz = d / 2 - 1.0;
  K[5].cyl(MATS.timber, 0.36, 0.4, 0.75, 9, bx, 0.37, bz, { color: 0x9a7a5a });
  K[5].box(MATS.iron, 0.04, 0.16, 0.3, bx + 0.1, 0.84, bz, { color: 0x9a9aa0, rz: 0.3 });
  barrel(K[5], w / 2 + 0.55, 0, -d / 2 + 0.8);
  crate(K[5], w / 2 + 0.5, 0, -d / 2 + 1.8, 0.55, 0.3);
  props(K[6], w, d, rng);
  return { K, lights: [[doorX + 0.75, y0 + 2.1, d / 2 + 0.3]] };
}

function bakery(b, rng) {
  const K = kits();
  const w = b.w, d = b.d, H = 2.6, y0 = 0.45, tint = 0xf8ecd0;
  stakes(K[0], w, d);
  plinth(K[1], w, d, y0);
  const doorX = -w * 0.18;
  storey(K[2], K[3], w, d, H, y0, { plaster: tint, door: doorX, shutter: 0x5a7a9a, flowers: true }, rng);
  door(K[2], K[3], doorX, y0, d / 2 + 0.07);
  const rise = gableRoof(K[4], MATS.thatch, w, d, y0 + H);
  gables(K[2], K[3], w, d, y0 + H, rise, tint);
  const [cx, cz] = shopFront(K, w, d, y0, 0xd8b048);
  for (let i = 0; i < 5; i++) K[5].ball(MATS.plain, 0.12, cx - 0.9 + i * 0.45, 1.16, cz + (i % 2) * 0.12, { sz: 1.6, color: 0xc88a40, detail: 1 });
  K[5].cyl(MATS.plain, 0.2, 0.2, 0.08, 10, cx + 0.95, 1.12, cz - 0.1, { color: 0xd8a050 });
  // domed bread oven against the west gable, its chimney smokes while baking (b.active)
  const ox = -w / 2 - 0.95, oz = -0.4;
  K[1].box(MATS.stone, 1.6, 0.8, 1.8, ox, 0.4, oz, { color: 0xc8beb0, ts: 1 });
  K[3].ball(MATS.stone, 0.8, ox, 0.8, oz, { sy: 0.75, color: 0xd0c0a8 });
  K[3].box(MATS.glow, 0.45, 0.3, 0.06, ox, 1.0, oz + 0.78);
  const sm = chimney(K[4], ox, oz - 0.5, 0.9, y0 + H + rise * 0.5 + 0.8);
  const sm2 = chimney(K[4], w / 2 - 1.2, 0.3, y0 + H - 0.6, y0 + H + rise * 0.7 + 0.8);
  woodpile(K[5], ox, oz - 1.6, 1.4, rng, 0);
  K[5].box(MATS.planks, 1.6, 0.06, 0.25, ox - 0.1, 1.25, oz + 1.0, { color: 0xb09070, ts: 1, rx: -0.6 }); // bread peel
  for (let i = 0; i < 3; i++) K[5].ball(MATS.fabric, 0.22, w / 2 + 0.5, 0.22, -d / 2 + 0.6 + i * 0.5, { sy: 1.2, color: 0xd8c8a0, detail: 1 }); // flour sacks
  props(K[6], w, d, rng);
  return { K, smoke: [sm, sm2], lights: [[doorX + 0.75, y0 + 2.1, d / 2 + 0.3]] };
}

function tannery(b, rng) {
  const K = kits();
  const w = b.w, d = b.d, H = 2.6;
  stakes(K[0], w, d);
  plinth(K[1], w, d, 0.3);
  // open shed: posts, plank back wall, hides drying on racks inside
  for (let i = 0; i <= 3; i++) for (const s of [-1, 1]) K[2].box(MATS.timber, 0.24, H, 0.24, -w / 2 + (i / 3) * w, 0.3 + H / 2, s * d / 2, { color: TIMBER, ts: 1 });
  for (const s of [-1, 1]) K[2].box(MATS.timber, w + 0.3, 0.22, 0.22, 0, 0.3 + H, s * d / 2, { color: TIMBER, ts: 1 });
  K[3].box(MATS.planks, w, H, 0.12, 0, 0.3 + H / 2, -d / 2, { color: 0x7a5a40, ts: 2 });
  K[3].box(MATS.planks, 0.12, H, d, -w / 2, 0.3 + H / 2, 0, { color: 0x7a5a40, ts: 2 });
  for (let i = 0; i < 3; i++) {
    const x = -w / 2 + 1.6 + i * 1.9;
    for (const s of [-1, 1]) K[3].box(MATS.timber, 0.1, 2.0, 0.1, x + s * 0.7, 0.3 + 1.0, -0.6, { color: 0x9a7a5a, ts: 1 });
    K[3].box(MATS.timber, 1.6, 0.1, 0.1, x, 0.3 + 2.0, -0.6, { color: 0x9a7a5a, ts: 1 });
    K[3].box(MATS.fabric, 1.2, 1.4, 0.04, x, 0.3 + 1.25, -0.6, { color: [0x8a5a36, 0x7a4a2a, 0x9a6a44][i] });
  }
  const rise = gableRoof(K[4], MATS.shingle, w, d, 0.3 + H, { pitch: 0.55 });
  gables(K[2], K[4], w, d, 0.3 + H, rise, 0x7a5a40, MATS.planks);
  // soaking vats in the yard (the tanner kneels at the middle one, sim/villagers.js tannerTask)
  for (const [z, c] of [[-1.3, 0x5a4a2a], [0, 0x6a5a3a], [1.3, 0x4a4030]]) {
    K[5].cyl(MATS.planks, 0.55, 0.5, 0.7, 12, w / 2 + 1.2, 0.35, z, { color: 0x8a6448, ts: 1, open: true });
    K[5].cyl(MATS.iron, 0.56, 0.56, 0.05, 12, w / 2 + 1.2, 0.55, z, { color: 0x404040 });
    K[5].cyl(MATS.plain, 0.5, 0.5, 0.04, 12, w / 2 + 1.2, 0.6, z, { color: c });
  }
  // a hide stretched on a frame in the front yard
  const fx = -w * 0.15, fz = d / 2 + 1.1;
  for (const s of [-1, 1]) K[5].box(MATS.timber, 0.1, 1.9, 0.1, fx + s * 0.8, 0.95, fz, { color: 0x9a7a5a, ts: 1 });
  for (const y of [0.35, 1.75]) K[5].box(MATS.timber, 1.8, 0.08, 0.08, fx, y, fz, { color: 0x9a7a5a, ts: 1 });
  K[5].box(MATS.fabric, 1.3, 1.2, 0.04, fx, 1.05, fz, { color: 0x9a6a44 });
  barrel(K[5], -w / 2 - 0.6, 0, d / 2 - 0.5);
  crate(K[5], -w / 2 - 0.6, 0, d / 2 - 1.4, 0.55, 0.2);
  props(K[6], w, d, rng);
  return { K, smoke: [] };
}

function weaver(b, rng) {
  const K = kits();
  const w = b.w, d = b.d, H = 2.4, y0 = 0.4, tint = 0xf0e6d8;
  stakes(K[0], w, d);
  plinth(K[1], w, d, y0);
  const doorX = w * 0.25;
  storey(K[2], K[3], w, d, H, y0, { plaster: tint, door: doorX, shutter: 0x7a5a8a, flowers: true }, rng);
  door(K[2], K[3], doorX, y0, d / 2 + 0.07);
  const rise = gableRoof(K[4], MATS.thatch, w, d, y0 + H);
  gables(K[2], K[3], w, d, y0 + H, rise, tint);
  const sm = chimney(K[4], -w / 2 + 1.0, -0.4, y0 + H - 0.6, y0 + H + rise * 0.7 + 0.8);
  // loom on a covered porch (the weaver sits at it, sim/villagers.js weaverTask)
  const lx = -w * 0.2, lz = d / 2 + 0.8;
  for (const [x, z, h] of [[lx - 1.3, d / 2 + 1.9, 2.3], [lx + 1.3, d / 2 + 1.9, 2.3]]) K[2].cyl(MATS.timber, 0.07, 0.08, h, 6, x, h / 2, z, { color: TIMBER });
  K[4].box(MATS.shingle, 3.0, 0.1, 2.2, lx, y0 + 2.0, d / 2 + 1.0, { rx: 0.22, ts: 1.6 });
  for (const s of [-1, 1]) K[3].box(MATS.timber, 0.1, 1.6, 0.1, lx + s * 0.7, 0.8, lz, { color: 0x8a6a4a, ts: 1 });
  K[3].box(MATS.timber, 1.6, 0.1, 0.12, lx, 1.6, lz, { color: 0x8a6a4a, ts: 1 });
  K[3].box(MATS.timber, 1.5, 0.08, 0.5, lx, 0.75, lz + 0.1, { color: 0x8a6a4a, ts: 1 });
  K[3].box(MATS.cloth, 1.3, 0.8, 0.02, lx, 1.15, lz, { color: 0xe8dcc0, ts: 1 });
  K[3].box(MATS.cloth, 1.3, 0.25, 0.03, lx, 0.85, lz + 0.02, { color: 0x4a6a9a, ts: 1 });
  K[5].box(MATS.planks, 0.9, 0.08, 0.3, lx, 0.45, lz + 0.75, { color: 0xa08060, ts: 1 });
  // bolts of dyed cloth and a wool basket
  for (let i = 0; i < 3; i++) K[5].cyl(MATS.plain, 0.14, 0.14, 0.9, 8, w / 2 + 0.45, 0.15 + i * 0.27, -0.6, { rx: Math.PI / 2, color: [0x4a6a9a, 0xa83a32, 0x6a8a4a][i] });
  K[5].cyl(MATS.planks, 0.35, 0.28, 0.35, 10, w / 2 + 0.5, 0.18, 0.6, { color: 0xb09060, ts: 1 });
  K[5].ball(MATS.plain, 0.3, w / 2 + 0.5, 0.38, 0.6, { sy: 0.6, color: 0xf0ece0, detail: 1 });
  props(K[6], w, d, rng);
  return { K, smoke: [sm], lights: [[doorX - 0.75, y0 + 2.0, d / 2 + 0.3]] };
}

function brewery(b, rng) {
  const K = kits();
  const w = b.w, d = b.d, H = 2.8, y0 = 0.5;
  stakes(K[0], w, d);
  plinth(K[1], w, d, y0);
  // stone ground floor, half-timbered loft
  K[3].box(MATS.stone, w, 1.4, d, 0, y0 + 0.7, 0, { color: 0xd0c8b8, ts: 2 });
  storey(K[2], K[3], w, d, H - 1.4, y0 + 1.4, { plaster: 0xf0e4cc, shutter: 0x6a4a30 }, rng);
  door(K[2], K[3], -w * 0.2, y0, d / 2 + 0.07, 2.1, 1.4, 0x6a4428);
  const rise = gableRoof(K[4], MATS.shingle, w, d, y0 + H, { pitch: 0.8, color: 0xd0c0b0 });
  gables(K[2], K[3], w, d, y0 + H, rise, 0xf0e4cc);
  // brew kettle over a fire on the east side (the brewer stirs it, sim/villagers.js brewerTask)
  const kx = w / 2 + 1.1;
  K[1].box(MATS.stone, 1.4, 0.5, 1.4, kx, 0.25, 0, { color: 0xb8b0a0, ts: 1 });
  K[3].box(MATS.glow, 0.6, 0.12, 0.06, kx, 0.3, 0.71);
  K[3].cyl(MATS.iron, 0.6, 0.5, 0.8, 12, kx, 0.9, 0, { color: 0xb06a3a });
  const sm = chimney(K[4], w / 2 - 0.6, 0, y0 + 1.0, y0 + H + rise * 0.6 + 1.0);
  // big barrels along the west wall and a stacked rack of casks
  for (let i = 0; i < 3; i++) barrel(K[5], -w / 2 - 0.9, 0, -d / 2 + 1.0 + i * 1.6, 1.9);
  for (let i = 0; i < 3; i++) K[5].cyl(MATS.planks, 0.3, 0.3, 0.7, 10, -w * 0.05 + i * 0.65, 0.3, d / 2 + 0.75, { rx: Math.PI / 2, color: 0xa07850, ts: 1 });
  K[5].cyl(MATS.planks, 0.3, 0.3, 0.7, 10, -w * 0.05 + 0.32, 0.82, d / 2 + 0.75, { rx: Math.PI / 2, color: 0xa07850, ts: 1 });
  for (let i = 0; i < 3; i++) K[5].ball(MATS.fabric, 0.22, w / 2 + 0.5, 0.22, -d / 2 + 0.6 + i * 0.5, { sy: 1.2, color: 0xd8c8a0, detail: 1 }); // malt sacks
  props(K[6], w, d, rng);
  return { K, smoke: [sm], lights: [[-w * 0.2 + 0.95, y0 + 2.2, d / 2 + 0.3]] };
}

// Post-and-rail fence round a w x d enclosure, with a gate gap in the front (+z) side where doorOf() stands.
function fence(P, R, w, d, h, rails, gap = 1.6) {
  const post = (x, z) => P.cyl(MATS.timber, 0.07, 0.08, h, 5, x, h / 2, z, { color: 0xa08060 });
  const n = Math.max(2, Math.round(w / 1.6)), m = Math.max(2, Math.round(d / 1.6));
  for (let i = 0; i <= n; i++) {
    const x = -w / 2 + (i / n) * w;
    post(x, -d / 2);
    if (Math.abs(x) >= gap / 2) post(x, d / 2);
  }
  for (let i = 1; i < m; i++) for (const x of [-w / 2, w / 2]) post(x, -d / 2 + (i / m) * d);
  const side = w / 2 - gap / 2, c = { color: 0xb09070, ts: 1 };
  for (const y of rails) {
    R.box(MATS.timber, w, 0.07, 0.07, 0, y, -d / 2, c);
    for (const sx of [-1, 1]) R.box(MATS.timber, side, 0.07, 0.07, sx * (gap / 2 + side / 2), y, d / 2, c);
    for (const sx of [-1, 1]) R.box(MATS.timber, 0.07, 0.07, d, sx * w / 2, y, 0, c);
  }
}

function trough(K, x, z, len, ry = 0) {
  K.box(MATS.planks, len, 0.3, 0.5, x, 0.15, z, { color: 0x8a6a4a, ts: 1, ry });
  K.box(MATS.plain, len - 0.15, 0.04, 0.35, x, 0.29, z, { color: 0x5a6a70, ry });
}

// Hen coop: a hen house on legs with a ramp, in a small wattle-fenced run.
function coop(b, rng) {
  const K = kits();
  const w = b.w, d = b.d;
  stakes(K[0], w, d);
  fence(K[2], K[3], w, d, 0.9, [0.3, 0.6], 1.2);
  const hx = -w / 2 + 1.5, hz = -d / 2 + 1.0;
  for (const [x, z] of [[-1, -0.6], [1, -0.6], [-1, 0.6], [1, 0.6]]) K[2].box(MATS.timber, 0.12, 0.6, 0.12, hx + x, 0.3, hz + z, { color: 0x8a7060 });
  K[3].box(MATS.planks, 2.2, 1.0, 1.4, hx, 1.1, hz, { color: 0xb08a60, ts: 1 });
  K[3].box(MATS.planks, 0.35, 0.4, 0.06, hx + 0.5, 0.85, hz + 0.72, { color: 0x3a2a1a });
  K[3].box(MATS.planks, 0.4, 0.04, 1.3, hx + 0.5, 0.35, hz + 1.25, { rx: -0.5, color: 0xa08060, ts: 1 }); // ramp
  K[4].roof(MATS.thatch, 2.7, 1.9, 0.7, 0.2, hx, 1.55, hz, { ts: 2 });
  trough(K[5], w / 2 - 1.3, d / 2 - 0.9, 1.2);
  for (let i = 0; i < 6; i++) K[5].ball(MATS.plain, 0.05, (rng() - 0.3) * w * 0.6, 0.03, (rng() - 0.5) * d * 0.6, { color: 0xd8c070, detail: 0 }); // spilt grain
  return { K };
}

// Pigsty: low plank walls round a muddy yard, a lean-to at the back and a trough.
function sty(b, rng) {
  const K = kits();
  const w = b.w, d = b.d, h = 0.85, gap = 1.3, c = { color: 0x8a6a48, ts: 1 };
  stakes(K[0], w, d);
  K[1].box(MATS.plain, w - 0.3, 0.04, d - 0.3, 0, 0.02, 0, { color: 0x5a4430 }); // mud
  for (let i = 0; i < 5; i++) K[1].ball(MATS.plain, 0.4 + rng() * 0.4, (rng() - 0.5) * w * 0.6, -0.12, (rng() - 0.5) * d * 0.5, { sy: 0.3, color: 0x4a3828, detail: 1 });
  for (const [x, z] of [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2], [-gap / 2, d / 2], [gap / 2, d / 2]]) K[2].box(MATS.timber, 0.15, h + 0.15, 0.15, x, (h + 0.15) / 2, z, { color: 0x6a5040 });
  const side = w / 2 - gap / 2;
  K[3].box(MATS.planks, w, h, 0.08, 0, h / 2, -d / 2, c);
  for (const sx of [-1, 1]) K[3].box(MATS.planks, 0.08, h, d, sx * w / 2, h / 2, 0, c);
  for (const sx of [-1, 1]) K[3].box(MATS.planks, side, h, 0.08, sx * (gap / 2 + side / 2), h / 2, d / 2, c);
  // lean-to over the back third
  for (const x of [-w / 2 + 0.3, 0, w / 2 - 0.3]) K[2].box(MATS.timber, 0.12, 1.4, 0.12, x, 0.7, -d / 2 + 1.6, { color: 0x8a7060 });
  K[4].box(MATS.thatch, w + 0.4, 0.25, 2.2, 0, 1.6, -d / 2 + 0.9, { rx: -0.25, ts: 2 });
  trough(K[5], w / 2 - 1.2, d / 2 - 0.7, 1.4);
  K[5].ball(MATS.thatch, 0.5, -w / 2 + 1.0, 0.2, -d / 2 + 0.8, { sy: 0.5, color: 0xd0b060 });
  return { K };
}

// Byre and pasture: a fenced grazing field with a thatched cow shed in the back corner, a trough and hay.
function byre(b, rng) {
  const K = kits();
  const w = b.w, d = b.d;
  stakes(K[0], w, d);
  fence(K[2], K[3], w, d, 1.3, [0.5, 1.0]);
  const sw = 5, sd = 3.2, H = 2.2, sx = w / 2 - sw / 2 - 0.4, sz = -d / 2 + sd / 2 + 0.4;
  K[1].box(MATS.stone, sw + 0.2, 0.3, sd + 0.2, sx, 0.1, sz, { color: 0xb8b0a0, ts: 1.5 });
  for (const [x, z] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) K[2].box(MATS.timber, 0.2, H, 0.2, sx + x * sw / 2, 0.25 + H / 2, sz + z * sd / 2, { color: 0x6a5040, ts: 1 });
  K[3].box(MATS.planks, sw, H, 0.1, sx, 0.25 + H / 2, sz - sd / 2, { color: 0x8a6448, ts: 1.5 });
  for (const s of [-1, 1]) K[3].box(MATS.planks, 0.1, H, sd, sx + s * sw / 2, 0.25 + H / 2, sz, { color: 0x8a6448, ts: 1.5 });
  // front open to the pasture, half boarded
  K[3].box(MATS.planks, sw * 0.35, H, 0.1, sx - sw * 0.325, 0.25 + H / 2, sz + sd / 2, { color: 0x8a6448, ts: 1.5 });
  K[4].roof(MATS.thatch, sw + 0.8, sd + 1.0, 1.3, 0.35, sx, 0.25 + H - 0.3, sz, { ts: 2.2 });
  K[4].cyl(MATS.thatch, 0.3, 0.3, sw + 0.9, 8, sx, 0.25 + H + 1.2, sz, { rz: Math.PI / 2, color: 0xb09060, ts: 1.5 });
  trough(K[5], -w / 2 + 2, d / 2 - 1.5, 2.2, Math.PI / 2);
  for (let i = 0; i < 2; i++) K[5].cyl(MATS.thatch, 0.55, 0.55, 0.9, 10, -w / 2 + 1.4 + i * 1.3, 0.55, -d / 2 + 1.2, { rx: Math.PI / 2, color: 0xd8c070, ts: 1 }); // hay bales
  void rng;
  return { K };
}

// Stable and paddock: a fenced paddock with a plank stable of three stalls in the back corner, a hitching rail,
// a trough and hay.
function stable(b, rng) {
  const K = kits();
  const w = b.w, d = b.d;
  stakes(K[0], w, d);
  fence(K[2], K[3], w, d, 1.4, [0.55, 1.1]);
  const sw = 6, sd = 3.4, H = 2.4, sx = -w / 2 + sw / 2 + 0.4, sz = -d / 2 + sd / 2 + 0.4;
  K[1].box(MATS.stone, sw + 0.2, 0.3, sd + 0.2, sx, 0.1, sz, { color: 0xb8b0a0, ts: 1.5 });
  for (const [x, z] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) K[2].box(MATS.timber, 0.2, H, 0.2, sx + x * sw / 2, 0.25 + H / 2, sz + z * sd / 2, { color: 0x5a4030, ts: 1 });
  K[3].box(MATS.planks, sw, H, 0.1, sx, 0.25 + H / 2, sz - sd / 2, { color: 0x7a5a40, ts: 1.5 });
  for (const s of [-1, 1]) K[3].box(MATS.planks, 0.1, H, sd, sx + s * sw / 2, 0.25 + H / 2, sz, { color: 0x7a5a40, ts: 1.5 });
  // stall partitions and half doors along the open front
  for (const i of [-1, 1]) K[3].box(MATS.planks, 0.08, 1.3, sd - 0.2, sx + i * sw / 6, 0.25 + 0.65, sz, { color: 0x8a6448, ts: 1 });
  for (const i of [-1, 0, 1]) K[3].box(MATS.planks, sw / 3 - 0.3, 1.1, 0.08, sx + i * sw / 3, 0.25 + 0.55, sz + sd / 2, { color: 0x8a6448, ts: 1 });
  K[4].roof(MATS.thatch, sw + 0.8, sd + 1.0, 1.3, 0.35, sx, 0.25 + H - 0.3, sz, { ts: 2.2 });
  // hitching rail by the gate, trough along the side fence, hay by the stable
  for (const x of [1.6, 3.6]) K[5].cyl(MATS.timber, 0.07, 0.08, 1.0, 5, x, 0.5, d / 2 - 0.8, { color: 0x8a6a4a });
  K[5].cyl(MATS.timber, 0.05, 0.05, 2.2, 5, 2.6, 0.95, d / 2 - 0.8, { rz: Math.PI / 2, color: 0x9a7a5a });
  trough(K[5], w / 2 - 1.0, 0, 2.2, Math.PI / 2);
  for (let i = 0; i < 2; i++) K[5].cyl(MATS.thatch, 0.55, 0.55, 0.9, 10, sx + sw / 2 + 0.9, 0.55, -d / 2 + 1.0 + i * 1.2, { color: 0xd8c070, ts: 1 });
  void rng;
  return { K };
}

// Beehives: coiled straw skeps with straw caps on a bench, flowers in front; bees fly while complete (buildings.js).
export const HIVE_SKEPS = [-1.5, 0, 1.5]; // skep positions along x, where the bees circle
function hives(b, rng) {
  const K = kits();
  const w = b.w, d = b.d, straw = 0xd8b868;
  stakes(K[0], w, d);
  for (const x of [-w / 2 + 0.3, w / 2 - 0.3]) for (const z of [-0.4, 0.4]) K[2].box(MATS.timber, 0.1, 0.5, 0.1, x, 0.25, z, { color: 0x8a7060 });
  K[2].box(MATS.planks, w - 0.2, 0.08, 1.1, 0, 0.52, 0, { color: 0xa08060, ts: 1 });
  for (const x of HIVE_SKEPS) {
    // coils narrowing upward, each a slightly different straw shade
    for (let i = 0; i < 5; i++) K[3].cyl(MATS.plain, 0.4 - i * 0.07, 0.42 - i * 0.07, 0.15, 12, x, 0.64 + i * 0.14, 0, { color: i % 2 ? straw : 0xc8a858 });
    K[3].box(MATS.plain, 0.14, 0.08, 0.06, x, 0.62, 0.4, { color: 0x2a1a10 }); // entrance
    K[4].cone(MATS.thatch, 0.3, 0.45, 8, x, 1.48, 0, { color: 0xc0a060, ts: 1 }); // straw hackle against the rain
  }
  const cols = [0xd04848, 0xe0d050, 0x8a60c0, 0xf0f0f0];
  for (let i = 0; i < 14; i++) K[5].ball(MATS.plain, 0.08, (rng() - 0.5) * w, 0.2, d / 2 - 0.2 + rng() * 0.8, { color: cols[i % cols.length], detail: 0 });
  const BK = new Kit();
  BK.ball(MATS.plain, 0.08, 0, 0, 0, { sz: 1.4, color: 0xe0b020, detail: 0 });
  const bee = BK.build().children[0];
  const bees = new THREE.Group();
  for (let i = 0; i < 14; i++) bees.add(i ? bee.clone() : bee);
  return { K, bees };
}

// Harbor: a plank warehouse shed on the shore and a broad timber quay out to deep water (planPier, sim.js), with
// bollards along its edges, crates and barrels, and a timber crane at the quay's root. The trade ship is drawn apart
// (villagers.js), moored at berths[0].
function harbor(b, rng) {
  const K = kits();
  const w = b.w, d = b.d, H = 2.8;
  stakes(K[0], w, d);
  plinth(K[1], w, d, 0.35);
  for (const [x, z] of [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2], [0, -d / 2], [0, d / 2]]) K[2].box(MATS.timber, 0.24, H, 0.24, x, 0.35 + H / 2, z, { color: TIMBER, ts: 1 });
  K[3].box(MATS.planks, w, H, d, 0, 0.35 + H / 2, 0, { color: 0x7a5a40, ts: 2 });
  door(K[2], K[3], -w / 4, 0.35, d / 2 + 0.07, 2.2, 1.6, 0x6a4a30);
  door(K[2], K[3], w / 4, 0.35, -d / 2 - 0.07, 2.2, 1.6, 0x6a4a30);
  const rise = gableRoof(K[4], MATS.shingle, w, d, 0.35 + H, { pitch: 0.7 });
  gables(K[2], K[4], w, d, 0.35 + H, rise, 0x7a5a40, MATS.planks);
  // quay: piles each side, stringers, a 4 m deck
  const L = b.pierLen || 12, deckY = (b.deck ?? 0.6) - b.y, Q = 4;
  for (let s = 0; s <= L; s += 2.5) for (const x of [-Q / 2 + 0.2, Q / 2 - 0.2]) K[1].cyl(MATS.timber, 0.16, 0.18, 5, 6, x, deckY - 2.4, -d / 2 - s, { color: 0x5a4030 });
  for (const x of [-Q / 2 + 0.2, 0, Q / 2 - 0.2]) K[2].box(MATS.timber, 0.22, 0.25, L + 0.4, x, deckY - 0.2, -d / 2 - L / 2, { color: TIMBER, ts: 1.5 });
  K[3].box(MATS.planks, Q, 0.14, L + 0.6, 0, deckY, -d / 2 - L / 2, { color: 0xb09878, ts: 1, rotUV: true });
  // bollards along both edges, crates, barrels and sacks on the quay
  for (let s = 3; s <= L; s += 4) for (const x of [-Q / 2 + 0.25, Q / 2 - 0.25]) K[5].cyl(MATS.timber, 0.14, 0.17, 0.5, 7, x, deckY + 0.3, -d / 2 - s, { color: 0x4a3828 });
  for (let i = 0; i < 4; i++) crate(K[5], -Q / 2 + 0.7 + (i % 2) * 0.7, deckY + 0.07 + Math.floor(i / 2) * 0.6, -d / 2 - 2 - (i % 2) * 0.2, 0.6, rng() * 0.3);
  barrel(K[5], Q / 2 - 0.6, deckY + 0.07, -d / 2 - 1.5, 0.9);
  barrel(K[5], Q / 2 - 0.6, deckY + 0.07, -d / 2 - 2.4, 0.9);
  barrel(K[5], Q / 2 - 0.7, deckY + 0.07, -d / 2 - L + 1.5, 0.8);
  // crane: a post halfway out the quay, a jib slanting up and out over the water beside it, a rope with a sling of
  // sacks. The jib's axis (rz then ry) runs along J from the post top.
  const cx = -Q / 2 + 0.4, cz = -d / 2 - Math.max(0.8, L * 0.5), top = deckY + 5, J = [-Math.sin(1.05) * Math.cos(-1.2), Math.cos(1.05), Math.sin(1.05) * Math.sin(-1.2)];
  K[5].cyl(MATS.timber, 0.2, 0.24, 5.5, 8, cx, deckY + 2.75, cz, { color: 0x6a5040 });
  K[5].cyl(MATS.timber, 0.12, 0.14, 5, 6, cx + J[0] * 2.5, top + J[1] * 2.5, cz + J[2] * 2.5, { rz: 1.05, ry: -1.2, color: 0x7a6048 });
  const [tx, ty, tz] = [cx + J[0] * 5, top + J[1] * 5, cz + J[2] * 5];
  K[5].cyl(MATS.plain, 0.025, 0.025, 2.8, 4, tx, ty - 1.4, tz, { color: 0xc0b090 });
  K[5].ball(MATS.fabric, 0.35, tx, ty - 3.1, tz, { color: 0xb8a070, sy: 0.8 });
  props(K[6], w, d, rng);
  return { K, smoke: [], lights: [[Q / 2 - 0.3, deckY + 1.6, -d / 2 - L + 0.4], [-w / 4 + 1.1, 2.6, d / 2 + 0.3]] };
}

// Lighthouse: a tapering round stone tower with a door and slit windows, a stone gallery with a parapet near the top,
// four piers holding a stone cap over a brazier; the brazier's fire burns from dusk to dawn (beacon, effects.js). All
// stone but the fire: two draw calls once complete.
const LH = 15; // tower height to the gallery
function lighthouse(b, rng) {
  const K = kits();
  stakes(K[0], 4.4, 4.4);
  K[1].cyl(MATS.stone, 2.7, 2.9, 1.6, 16, 0, -0.2, 0, { color: 0xb8b0a0, ts: 2 });
  for (const [x, z] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) K[6].cyl(MATS.timber, 0.08, 0.09, LH + 2, 5, x * 3, (LH + 2) / 2, z * 3, { color: 0xc8b090 });
  K[2].cyl(MATS.stone, 2.0, 2.25, LH * 0.45, 16, 0, 0.6 + (LH * 0.45) / 2, 0, { color: 0xd8d0c0, ts: 2.5 });
  K[3].cyl(MATS.stone, 1.6, 2.0, LH * 0.55, 16, 0, 0.6 + LH * 0.45 + (LH * 0.55) / 2, 0, { color: 0xe0d8c8, ts: 2.5 });
  const r = (y) => (y < 0.6 + LH * 0.45 ? 2.25 - ((y - 0.6) / (LH * 0.45)) * 0.25 : 2.0 - ((y - 0.6 - LH * 0.45) / (LH * 0.55)) * 0.4); // tower radius
  for (const y of [4.5, 0.6 + LH * 0.45 + 1, 0.6 + LH * 0.45 + 4.5]) K[3].box(MATS.stone, 0.22, 0.9, 0.3, 0, y, -r(y), { color: 0x2a2420, ts: 1 });
  K[3].box(MATS.stone, 1.0, 2.0, 0.25, 0, 1.6, r(1.6), { color: 0x5a3a24, ts: 1 });
  const top = 0.6 + LH;
  K[4].cyl(MATS.stone, 2.5, 2.1, 0.45, 16, 0, top, 0, { color: 0xc8c0b0, ts: 1.5 });
  K[4].cyl(MATS.stone, 2.45, 2.45, 0.9, 16, 0, top + 0.65, 0, { color: 0xd0c8b8, ts: 1.5, open: true });
  for (const [x, z] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) K[4].box(MATS.stone, 0.22, 2.4, 0.22, x * 1.0, top + 1.4, z * 1.0, { color: 0x5a4030, ts: 1 });
  K[4].cyl(MATS.stone, 1.75, 1.75, 0.25, 12, 0, top + 2.7, 0, { color: 0xb0a898, ts: 1.5 });
  K[4].cone(MATS.stone, 1.6, 1.4, 12, 0, top + 3.5, 0, { color: 0x9a9488, ts: 1.5 });
  K[5].cyl(MATS.stone, 0.75, 0.4, 0.55, 10, 0, top + 0.5, 0, { color: 0x3a3430, ts: 1 });
  K[5].ball(MATS.beacon, 0.55, 0, top + 0.75, 0, { sy: 0.5, detail: 0 });
  props(K[6], 4.4, 4.4, rng);
  return { K, beacon: [0, top + 0.9, 0] };
}

const MODELS = { house, family, extension, playfield, graveyard, tent, stockpile, sawpit, sawmill, dock, farm, well, smithy, pen, chapel, tavern, market, church, mill, keep, bridge, butcher, bakery, tannery, weaver, brewery, coop, sty, byre, hives, stable, harbor, lighthouse };

export function buildModel(b, sim) {
  const rng = mulberry32(Math.floor(b.variant * 1e9) + b.id);
  const f = MODELS[b.model];
  if (!f) return null;
  const out = f(b, rng, sim);
  out.groups = out.K.map((k, i) => k.build(`stage${i}`));
  delete out.K;
  return out;
}
