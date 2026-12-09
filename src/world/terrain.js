// Pure heightmap + cell data (no three.js): shared by the simulation and the renderer.
import { createNoise2D } from 'simplex-noise';
import { clamp, lerp, smoothstep } from '../core/rng.js';

export const SIZE = 1024; // metres per side
export const N = 512; // cells per side (sim / road grid)
export const CELL = SIZE / N; // 2 m
export const HALF = SIZE / 2;
export const VN = N + 1; // height vertices per side

export const WATER_NONE = 0, WATER_DEEP = 1, WATER_RIVER = 2;

function fbm(noise, x, z, oct) {
  let a = 1, f = 1, s = 0, n = 0;
  for (let o = 0; o < oct; o++) {
    s += a * noise(x * f, z * f);
    n += a;
    a *= 0.5;
    f *= 2.03;
  }
  return s / n;
}

export class Terrain {
  constructor(rng) {
    this.nA = createNoise2D(rng);
    this.nB = createNoise2D(rng);
    this.nC = createNoise2D(rng);
    this.nD = createNoise2D(rng);
    const a = rng() * Math.PI * 2;
    this.oceanDir = [Math.cos(a), Math.sin(a)];
    this.coastDist = 250 + rng() * 70;
    this.heights = new Float32Array(VN * VN);
    for (let j = 0; j < VN; j++)
      for (let i = 0; i < VN; i++) this.heights[j * VN + i] = this.baseHeight(i * CELL - HALF, j * CELL - HALF);
    this.lakes = [];
    this.river = [];
    this.makeLakes(rng);
    this.makeRiver(rng);
    this.computeCells();
  }

  // Signed distance (m) from the coastline, >0 on land.
  coastD(x, z) {
    const s = x * this.oceanDir[0] + z * this.oceanDir[1];
    const wob = this.nD(x / 160, z / 160) * 28 + this.nD(x / 45, z / 45) * 5;
    return this.coastDist + wob - s;
  }

  baseHeight(x, z) {
    const d = this.coastD(x, z);
    // mountains rise inland, but only where the broad massif noise allows: the far interior keeps lowland valleys
    const inland = smoothstep(0, 280, d) * smoothstep(-0.25, 0.45, this.nD(x / 420 + 5.2, z / 420 - 1.7));
    const hills = fbm(this.nA, x / 170, z / 170, 5) * 0.5 + 0.5;
    const ridge = 1 - Math.abs(fbm(this.nB, x / 130, z / 130, 4));
    const meadow = smoothstep(0.15, 0.6, this.nC(x / 260 + 9.1, z / 260 - 3.7) * 0.5 + 0.5);
    const detail = fbm(this.nC, x / 28, z / 28, 3);
    let h = 2.2 + hills * lerp(12, 5, meadow) + inland * inland * ridge * ridge * 34 + detail * 0.7;
    const shore = smoothstep(-30, 45, d);
    return lerp(-7 - Math.max(0, -d) * 0.03, h, shore);
  }

  forestAt(x, z) {
    return fbm(this.nC, x / 105 + 11.3, z / 105 - 4.1, 4) + 0.18 * this.nA(x / 33, z / 33) + 0.08;
  }

  makeLakes(rng) {
    const count = 3 + Math.floor(rng() * 4);
    for (let tries = 0; tries < 800 && this.lakes.length < count; tries++) {
      const x = (rng() - 0.5) * (SIZE - 132), z = (rng() - 0.5) * (SIZE - 132);
      const r = 16 + rng() * 18;
      if (this.coastD(x, z) < 90 + r) continue;
      if (this.lakes.some((l) => Math.hypot(l.x - x, l.z - z) < (l.r + r) * 2.6)) continue;
      this.lakes.push({ x, z, r });
    }
    for (const l of this.lakes) {
      const R = l.r * 2.6;
      this.forVerts(l.x - R, l.z - R, l.x + R, l.z + R, (idx, x, z) => {
        const dw = Math.hypot(x - l.x, z - l.z) + this.nD(x / 18, z / 18) * l.r * 0.28;
        let h = this.heights[idx];
        const rim = 1 - smoothstep(l.r, l.r * 2.5, dw);
        h = lerp(h, Math.min(h, 0.7 + Math.max(0, dw - l.r) * 0.2), rim);
        const L = 1 - smoothstep(l.r * 0.55, l.r * 1.05, dw);
        this.heights[idx] = lerp(h, -2.6, L);
      });
    }
  }

  makeRiver(rng) {
    const l = this.lakes[0];
    if (!l) return;
    const desired = Math.atan2(this.oceanDir[1], this.oceanDir[0]);
    let x = l.x, z = l.z;
    const pts = [[x, z]];
    const off = rng() * 100;
    for (let s = 0; s < 440; s++) {
      const ang = desired + this.nB(s * 0.035 + off, 5.3) * 1.15;
      x += Math.cos(ang) * 4;
      z += Math.sin(ang) * 4;
      pts.push([x, z]);
      if (this.coastD(x, z) < -18 || Math.abs(x) > HALF + 10 || Math.abs(z) > HALF + 10) break;
    }
    this.river = pts;
    const n = pts.length;
    this.riverWidth = (t) => 4.5 + 5 * t;
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    for (const [px, pz] of pts) { x0 = Math.min(x0, px); z0 = Math.min(z0, pz); x1 = Math.max(x1, px); z1 = Math.max(z1, pz); }
    const M = 55;
    this.forVerts(x0 - M, z0 - M, x1 + M, z1 + M, (idx, vx, vz) => {
      const { d, t } = this.riverDist(vx, vz);
      if (d > M) return;
      const hw = this.riverWidth(t) / 2;
      let h = this.heights[idx];
      const v = 1 - smoothstep(hw, hw + 48, d);
      h = lerp(h, Math.min(h, 0.8 + Math.max(0, d - hw) * 0.2), v);
      const c = 1 - smoothstep(hw - 1, hw + 2.2, d);
      this.heights[idx] = lerp(h, -1.3 - 0.5 * t, c);
    });
    void n;
  }

  // Distance to the river polyline and normalized position along it.
  riverDist(x, z) {
    const p = this.river;
    let best = Infinity, bt = 0, bi = 0;
    for (let i = 0; i < p.length - 1; i++) {
      const ax = p[i][0], az = p[i][1], bx = p[i + 1][0], bz = p[i + 1][1];
      const dx = bx - ax, dz = bz - az;
      const L2 = dx * dx + dz * dz;
      let u = ((x - ax) * dx + (z - az) * dz) / L2;
      u = clamp(u, 0, 1);
      const ex = ax + dx * u - x, ez = az + dz * u - z;
      const d2 = ex * ex + ez * ez;
      if (d2 < best) { best = d2; bt = (i + u) / (p.length - 1); bi = i; }
    }
    return { d: Math.sqrt(best), t: bt, seg: bi };
  }

  riverDirAt(x, z) {
    const { seg } = this.riverDist(x, z);
    const a = this.river[seg], b = this.river[seg + 1];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
  }

  forVerts(x0, z0, x1, z1, fn) {
    const i0 = clamp(Math.floor((x0 + HALF) / CELL), 0, N), i1 = clamp(Math.ceil((x1 + HALF) / CELL), 0, N);
    const j0 = clamp(Math.floor((z0 + HALF) / CELL), 0, N), j1 = clamp(Math.ceil((z1 + HALF) / CELL), 0, N);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) fn(j * VN + i, i * CELL - HALF, j * CELL - HALF);
  }

  computeCells() {
    const NN = N * N;
    this.cellH = new Float32Array(NN);
    this.slope = new Float32Array(NN);
    this.water = new Uint8Array(NN);
    this.forest = new Float32Array(NN);
    const H = this.heights;
    for (let j = 0; j < N; j++)
      for (let i = 0; i < N; i++) {
        const a = H[j * VN + i], b = H[j * VN + i + 1], c = H[(j + 1) * VN + i], d = H[(j + 1) * VN + i + 1];
        const k = j * N + i;
        this.cellH[k] = (a + b + c + d) / 4;
        this.slope[k] = Math.max(a, b, c, d) - Math.min(a, b, c, d);
        const [x, z] = this.cellCenter(k);
        this.forest[k] = this.forestAt(x, z);
      }
    for (let k = 0; k < NN; k++) {
      if (this.cellH[k] > -0.1) continue;
      const [x, z] = this.cellCenter(k);
      let river = false;
      if (this.river.length) {
        const { d, t } = this.riverDist(x, z);
        river = d < this.riverWidth(t) / 2 + 2.5 && !this.lakes.some((l) => Math.hypot(x - l.x, z - l.z) < l.r * 1.15) && this.coastD(x, z) > 6;
      }
      this.water[k] = river ? WATER_RIVER : WATER_DEEP;
    }
    this.computeWaterDist();
    this.computeSea();
  }

  // sea: deep water joined to the map edge (lakes and the river are not). seaNav: sea cells whose 8 neighbours are
  // sea too, where a ship may sail (a cell's clearance from the shore).
  computeSea() {
    const NN = N * N, sea = new Uint8Array(NN), q = new Int32Array(NN);
    let tail = 0;
    for (let k = 0; k < NN; k++) {
      const i = k % N, j = (k / N) | 0;
      if ((i === 0 || j === 0 || i === N - 1 || j === N - 1) && this.water[k] === WATER_DEEP) { sea[k] = 1; q[tail++] = k; }
    }
    for (let head = 0; head < tail; head++) {
      const k = q[head], i = k % N, j = (k / N) | 0;
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const ni = i + di, nj = j + dj, nk = nj * N + ni;
        if (ni < 0 || nj < 0 || ni >= N || nj >= N || sea[nk] || this.water[nk] !== WATER_DEEP) continue;
        sea[nk] = 1;
        q[tail++] = nk;
      }
    }
    const nav = new Uint8Array(NN);
    for (let j = 1; j < N - 1; j++)
      for (let i = 1; i < N - 1; i++) {
        let ok = 1;
        for (let dj = -1; dj <= 1 && ok; dj++) for (let di = -1; di <= 1 && ok; di++) ok = sea[(j + dj) * N + i + di];
        nav[j * N + i] = ok;
      }
    this.sea = sea;
    this.seaNav = nav;
  }

  // Chessboard distance (cells) to the nearest water cell, capped at 255.
  computeWaterDist() {
    const NN = N * N;
    const dist = new Uint8Array(NN).fill(255);
    const q = new Int32Array(NN);
    let head = 0, tail = 0;
    for (let k = 0; k < NN; k++) if (this.water[k]) { dist[k] = 0; q[tail++] = k; }
    while (head < tail) {
      const k = q[head++];
      const i = k % N, j = (k / N) | 0, d = dist[k] + 1;
      if (d > 254) continue;
      for (let dj = -1; dj <= 1; dj++)
        for (let di = -1; di <= 1; di++) {
          const ni = i + di, nj = j + dj;
          if (ni < 0 || nj < 0 || ni >= N || nj >= N) continue;
          const nk = nj * N + ni;
          if (dist[nk] > d) { dist[nk] = d; q[tail++] = nk; }
        }
    }
    this.waterDist = dist;
  }

  cellCenter(k) {
    return [(k % N + 0.5) * CELL - HALF, (((k / N) | 0) + 0.5) * CELL - HALF];
  }
  cellOf(x, z) {
    const i = Math.floor((x + HALF) / CELL), j = Math.floor((z + HALF) / CELL);
    if (i < 0 || j < 0 || i >= N || j >= N) return -1;
    return j * N + i;
  }

  heightAt(x, z) {
    const fx = (x + HALF) / CELL, fz = (z + HALF) / CELL;
    if (fx < 0 || fz < 0 || fx >= N || fz >= N) return this.baseHeight(x, z);
    const i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j;
    const H = this.heights;
    const a = H[j * VN + i], b = H[j * VN + i + 1], c = H[(j + 1) * VN + i], d = H[(j + 1) * VN + i + 1];
    return lerp(lerp(a, b, u), lerp(c, d, u), v);
  }

  // Level the ground under a footprint (list of cells). Returns the touched bbox in metres.
  flatten(cells, level) {
    const verts = new Map();
    for (const k of cells) {
      const i = k % N, j = (k / N) | 0;
      for (const [di, dj] of [[0, 0], [1, 0], [0, 1], [1, 1]]) verts.set((j + dj) * VN + i + di, 1);
    }
    // feather one ring of vertices around the footprint
    const ring = new Map();
    for (const v of verts.keys()) {
      const i = v % VN, j = (v / VN) | 0;
      for (let dj = -2; dj <= 2; dj++)
        for (let di = -2; di <= 2; di++) {
          const ni = i + di, nj = j + dj;
          if (ni < 0 || nj < 0 || ni >= VN || nj >= VN) continue;
          const nv = nj * VN + ni;
          if (!verts.has(nv)) ring.set(nv, Math.max(ring.get(nv) || 0, Math.max(Math.abs(di), Math.abs(dj)) === 1 ? 0.6 : 0.25));
        }
    }
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    const apply = (v, w) => {
      this.heights[v] = lerp(this.heights[v], level, w);
      const x = (v % VN) * CELL - HALF, z = ((v / VN) | 0) * CELL - HALF;
      x0 = Math.min(x0, x); z0 = Math.min(z0, z); x1 = Math.max(x1, x); z1 = Math.max(z1, z);
    };
    for (const v of verts.keys()) apply(v, 1);
    for (const [v, w] of ring) apply(v, w);
    // refresh cell heights/slopes in the bbox
    const i0 = clamp(Math.floor((x0 + HALF) / CELL) - 1, 0, N - 1), i1 = clamp(Math.ceil((x1 + HALF) / CELL), 0, N - 1);
    const j0 = clamp(Math.floor((z0 + HALF) / CELL) - 1, 0, N - 1), j1 = clamp(Math.ceil((z1 + HALF) / CELL), 0, N - 1);
    const H = this.heights;
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        const a = H[j * VN + i], b = H[j * VN + i + 1], c = H[(j + 1) * VN + i], d = H[(j + 1) * VN + i + 1];
        this.cellH[j * N + i] = (a + b + c + d) / 4;
        this.slope[j * N + i] = Math.max(a, b, c, d) - Math.min(a, b, c, d);
      }
    return { x0, z0, x1, z1 };
  }
}
