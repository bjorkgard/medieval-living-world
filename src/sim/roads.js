// Footstep wear grid: frequently walked cells become path -> dirt road -> cobbled street.
import { N } from '../world/terrain.js';

export const PATH_WEAR = 8, ROAD_WEAR = 45, COBBLE_WEAR = 160;

export class Roads {
  constructor() {
    this.wear = new Float32Array(N * N);
    this.cobble = new Uint8Array(N * N); // 1 = paved (set when the town can afford it)
    this.version = 0;
  }
  step(k, n = 1) {
    if (k < 0) return;
    this.wear[k] = Math.min(400, this.wear[k] + n);
    this.version++;
  }
  // Road speed/cost factor in [0,1]: 0 = untouched grass, 1 = proper road.
  level(k) {
    if (this.cobble[k]) return 1;
    const w = this.wear[k];
    return w <= PATH_WEAR * 0.5 ? 0 : Math.min(1, w / ROAD_WEAR);
  }
  // Once a world day: grass slowly reclaims unused paths.
  decay() {
    const W = this.wear;
    for (let k = 0; k < W.length; k++) if (W[k] > 0) W[k] = Math.max(0, W[k] * 0.993 - 0.02);
    this.version++;
  }
  // Once a village day, after the decay, in a village that can afford it: its busy streets get paved.
  pave(isInTown) {
    const W = this.wear;
    for (let k = 0; k < W.length; k++) if (!this.cobble[k] && W[k] >= COBBLE_WEAR && isInTown(k)) this.cobble[k] = 1;
    this.version++;
  }
  count() {
    let c = 0;
    for (let k = 0; k < this.wear.length; k++) if (this.wear[k] >= PATH_WEAR || this.cobble[k]) c++;
    return c;
  }
}
