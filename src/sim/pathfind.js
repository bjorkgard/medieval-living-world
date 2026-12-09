// A* on the N x N cell grid. Cost comes from the sim (terrain, buildings, roads).
import { N, CELL, HALF } from '../world/terrain.js';

const NN = N * N;
const DIRS = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, 1.4142], [1, -1, 1.4142], [-1, 1, 1.4142], [-1, -1, 1.4142]];

export class Pathfinder {
  constructor(costFn) {
    this.cost = costFn; // (k) => cost multiplier, Infinity = blocked
    this.g = new Float32Array(NN);
    this.from = new Int32Array(NN);
    this.seen = new Uint32Array(NN);
    this.closed = new Uint32Array(NN);
    this.stamp = 0;
    this.heapK = new Int32Array(NN * 2);
    this.heapF = new Float32Array(NN * 2);
  }

  find(sx, sz, tx, tz, maxExpand = NN * 0.92) { // may flood nearly the whole map (60000 cells on the 256 grid)
    const ci = (x) => Math.min(N - 1, Math.max(0, Math.floor((x + HALF) / CELL)));
    let s = ci(sz) * N + ci(sx);
    let t = ci(tz) * N + ci(tx);
    if (!isFinite(this.cost(s))) s = this.nearestOpen(s);
    if (s < 0) return null;
    if (!isFinite(this.cost(t))) t = this.nearestOpen(t);
    if (t < 0) return null;
    const stamp = ++this.stamp;
    const ti = t % N, tj = (t / N) | 0;
    const h = (k) => {
      const dx = Math.abs((k % N) - ti), dz = Math.abs(((k / N) | 0) - tj);
      return (Math.max(dx, dz) + 0.4142 * Math.min(dx, dz)) * 0.62;
    };
    let size = 0;
    const HK = this.heapK, HF = this.heapF;
    const push = (k, f) => {
      let i = size++;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (HF[p] <= f) break;
        HK[i] = HK[p]; HF[i] = HF[p]; i = p;
      }
      HK[i] = k; HF[i] = f;
    };
    const pop = () => {
      const top = HK[0];
      const lk = HK[--size], lf = HF[size];
      let i = 0;
      for (;;) {
        let c = i * 2 + 1;
        if (c >= size) break;
        if (c + 1 < size && HF[c + 1] < HF[c]) c++;
        if (HF[c] >= lf) break;
        HK[i] = HK[c]; HF[i] = HF[c]; i = c;
      }
      HK[i] = lk; HF[i] = lf;
      return top;
    };
    this.g[s] = 0; this.seen[s] = stamp; this.from[s] = -1;
    push(s, h(s));
    let expanded = 0, found = false;
    while (size > 0) {
      const k = pop();
      if (this.closed[k] === stamp) continue;
      this.closed[k] = stamp;
      if (k === t) { found = true; break; }
      if (++expanded > maxExpand || size > NN * 2 - 16) break;
      const i = k % N, j = (k / N) | 0, gk = this.g[k];
      for (const [di, dj, dl] of DIRS) {
        const ni = i + di, nj = j + dj;
        if (ni < 0 || nj < 0 || ni >= N || nj >= N) continue;
        const nk = nj * N + ni;
        if (this.closed[nk] === stamp) continue;
        const c = this.cost(nk);
        if (!isFinite(c)) continue;
        if (dl > 1 && (!isFinite(this.cost(j * N + ni)) || !isFinite(this.cost(nj * N + i)))) continue; // no corner cutting
        const ng = gk + c * dl;
        if (this.seen[nk] !== stamp || ng < this.g[nk]) {
          this.seen[nk] = stamp; this.g[nk] = ng; this.from[nk] = k;
          push(nk, ng + h(nk));
        }
      }
    }
    if (!found) return null;
    const cells = [];
    for (let k = t; k !== -1; k = this.from[k]) cells.push(k);
    cells.reverse();
    return cells;
  }

  nearestOpen(k) {
    const i0 = k % N, j0 = (k / N) | 0;
    for (let r = 1; r < 6; r++)
      for (let dj = -r; dj <= r; dj++)
        for (let di = -r; di <= r; di++) {
          const i = i0 + di, j = j0 + dj;
          if (i < 0 || j < 0 || i >= N || j >= N) continue;
          if (isFinite(this.cost(j * N + i))) return j * N + i;
        }
    return -1;
  }
}
