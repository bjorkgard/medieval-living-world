// Agent-based village simulation. Pure JS (no three.js) so it runs headless in tests.
import { mulberry32, hash2, clamp, pick } from '../core/rng.js';
import { generateWorld, pickSite, pickEntry, bucketOf, BUCKET, BN } from '../world/worldgen.js';
import { N, CELL, HALF, WATER_DEEP, WATER_RIVER } from '../world/terrain.js';
import { Roads, ROAD_WEAR } from './roads.js';
import { Pathfinder } from './pathfind.js';
import {
  DEFS, STAGES, DAY, DAYS_PER_SEASON, SEASON, YEAR, START_YEAR, SEASONS, HOME_TYPES, MILESTONES, NAMES_M, NAMES_F, PRODUCER,
  AGE, MAX_POP, HERDS, YIELD, OXEN, VILLAGE_NAMES, stageOf,
} from './defs.js';
import { updateVillager, abortTask, away } from './villagers.js';
import { initAnimals, initDeer, updateDeer, updateAnimals, spawnStock } from './animals.js';
import { FamilyLife } from './family.js';
import { EventLife } from './events.js';
import { TradeLife } from './trade.js';

export { SEASON, DAY, YEAR, SEASONS, STAGES };
const NN = N * N;
const STAGE_WORK = [1, 1.2, 1.5, 1.3, 0.6];
// builder-seconds multiplier so work can be watched: house work 4 * mean STAGE_WORK 1.12 * 20 / 3 builders = ~30 s per stage
const BUILD_PACE = 20;
const ROAD_SHY = 0.1; // each child or wife in the village makes a road arrival this much rarer
const FEED_FIRST_POP = 10; // workers before a hungry village puts food jobs ahead of building
const FOUND_POP = Math.ceil(MAX_POP * 0.9); // villagers before a village sends settlers out to found another
const MAX_VILLAGES = 4;
const FOUND_DIST = 350; // metres from every village centre to a new village's site
const KEEP_POP = 2; // villagers a village keeps when settlers leave
// what settlers take from their village's store: food till the first hunt, planks for the sawpit's own (it cannot
// finish without one, and a new camp has no other way to planks)
const KIT = { food: 40, tools: 2, planks: 6 };
// Failed walks toward the site (all members together) before a party turns back: one or two are bad luck, five is no road.
const SETTLE_FAILS = 5;
const BRIDGE_R = 200; // a village bridges river crossings this near its centre (and nearer it than any other village)
const SHIP_EDGE = 10; // metres a berth keeps inside the map edge: the trade ship is ~14 m long

export function createSimulation(seed) {
  return new World(seed);
}

const listNames = (vs) => (vs.length > 1 ? `${vs.slice(0, -1).map((v) => v.name).join(', ')} and ${vs[vs.length - 1].name}` : vs[0].name);

// The map and what every village shares: time, terrain, trees, weather, the cell grids, the road net and the ids.
// site and entry are where worldgen put the first camp and its road.
export class World {
  constructor(seed) {
    this.seed = seed;
    this.rng = mulberry32(seed);
    const w = generateWorld(this.rng);
    Object.assign(this, w);
    this.t = DAY * 0.28;
    this.roads = new Roads();
    this.occ = new Int32Array(NN);
    this.reserved = new Uint8Array(NN); // 1 field, 2 pen, 3 wall ring
    this.room = new Int32Array(NN); // id of the family house whose growth room this cell is kept for
    this.bridgeH = new Float32Array(NN).fill(NaN);
    this.extraCost = new Float32Array(NN);
    this.pf = new Pathfinder((k) => this.costAt(k));
    this.noPath = new Map(); // start cell * NN + target cell -> sim time until which findPath refuses it
    this.nextId = 1;
    this.dirtyTrees = new Set();
    this.terrainDirty = [];
    this.snow = 0;
    this.weather = { kind: 'clear', cloud: 0.25, precip: 0, target: { cloud: 0.25, precip: 0 }, timer: DAY * 0.8 };
    this.wind = 0.4;
    this.harsh = false;
    this.lastDay = this.dayIndex();
    this.lastSeason = this.seasonIndex();
    this.parties = []; // settlers on their way to found a village: { id, from, members, site, name, res, arrived }
    // village names in a seeded order, so each village's is its own and the same seed names them alike
    const nrng = mulberry32(seed ^ 0x6c8e9cf5);
    this.names = VILLAGE_NAMES.map((n) => [nrng(), n]).sort((a, b) => a[0] - b[0]).map(([, n]) => n);
    // the first village draws from the world's own stream (weather and its rolls interleave on it)
    this.villages = [new Village(this, { index: 0, name: this.names[0], seed, rng: this.rng, site: this.site, entry: this.entry })];
    initDeer(this);
  }

  // World day and season turns, village plans and calendar turns, then the weather, then everything that moves:
  // the order the rng is drawn in. Founding parties that have all arrived make camp last.
  update(dt) {
    this.t += dt;
    const day = this.dayIndex();
    if (day !== this.lastDay) { this.lastDay = day; this.roads.decay(); }
    const s = this.seasonIndex();
    if (s !== this.lastSeason) { this.lastSeason = s; this.newSeason(s); }
    for (const v of this.villages) v.plan(dt);
    this.updateWeather(dt);
    this.updateTrees(dt);
    updateDeer(this, dt);
    for (const v of this.villages) v.step(dt);
    this.settleParties();
  }

  // Once per world season: whether the winter is a harsh one (weather, snow and every village's food read it).
  newSeason(s) {
    this.harsh = s === 3 && this.rng() < 0.3;
  }

  // Forces a founding now (dev hook, tests): settlers leave the largest village. The party, or null.
  found(from = this.villages.reduce((a, b) => (b.villagers.length > a.villagers.length ? b : a))) {
    if (this.villages.length + this.parties.length >= MAX_VILLAGES) return null;
    return from.sendSettlers();
  }

  // A party whose members have all reached the site becomes a new village round them, with its own seed and rng.
  settleParties() {
    for (const p of [...this.parties]) {
      const members = p.from.villagers.filter((v) => v.settle === p.id);
      if (p.fails >= SETTLE_FAILS) { this.abandonParty(p, members); continue; }
      if (members.some((v) => !p.arrived.has(v.id))) continue;
      this.parties.splice(this.parties.indexOf(p), 1);
      if (!members.length) continue; // none lived to get there
      for (const v of members) {
        p.from.villagers.splice(p.from.villagers.indexOf(v), 1);
        p.from.usedNames.delete(v.name);
        Object.assign(v, { settle: 0, task: null, wait: 0, job: 'settler' });
      }
      const index = this.villages.length;
      const site = { ...p.site, y: this.terrain.heightAt(p.site.x, p.site.z) };
      this.villages.push(new Village(this, {
        index, name: p.name, seed: (this.seed ^ (hash2(index, 0, 0x5eed) * 2 ** 32)) >>> 0, site,
        entry: pickEntry(this.terrain, site, true), settlers: members, res: p.res,
      }));
      p.from.addLog(`${listNames(members)} have founded ${p.name}.`, true);
    }
  }

  // The site cannot be reached: the members become ordinary villagers again (rehouse gives them homes) and the kit
  // goes back to the store.
  abandonParty(p, members) {
    this.parties.splice(this.parties.indexOf(p), 1);
    for (const v of members) { v.settle = 0; abortTask(p.from, v); v.wait = 0; }
    for (const k in p.res) p.from.res[k] += p.res[k];
    if (members.length) p.from.addLog(`${listNames(members)} turn back: there is no way through to the site of ${p.name}.`, true);
  }

  // Where the camera should look: the first village with something on.
  focus() {
    for (const v of this.villages) {
      const f = v.focus();
      if (f) return f;
    }
    return null;
  }

  snapshot() { return { ...this.villages[0].snapshot(), villages: this.villages.map((v) => ({ name: v.name, population: v.villagers.length })) }; }

  // ---------- calendar ----------
  dayIndex() { return Math.floor(this.t / DAY); }
  dayFrac() { return (this.t / DAY) % 1; }
  seasonIndex() { return Math.floor(this.dayIndex() / DAYS_PER_SEASON) % 4; }
  seasonFrac() { return ((this.t % SEASON) + SEASON) % SEASON / SEASON; }
  year() { return START_YEAR + Math.floor(this.t / YEAR); }
  dayOfSeason() { return (this.dayIndex() % DAYS_PER_SEASON) + 1; }
  isNight() { const f = this.dayFrac(); return f < 0.23 || f > 0.79; }

  // ---------- grid / cost ----------
  costAt(k) {
    if (this.occ[k] > 0) return Infinity;
    const bh = this.bridgeH[k];
    if (bh === bh) return 0.5; // bridge or pier (not NaN)
    const w = this.terrain.water[k];
    if (w === WATER_DEEP) return Infinity;
    let c = 1 + this.terrain.slope[k] * 0.7 + (this.terrain.forest[k] > 0.05 ? 0.45 : 0) + this.extraCost[k];
    if (w === WATER_RIVER) c += 7;
    return c * (1 - 0.5 * this.roads.level(k));
  }

  groundY(x, z) {
    const h = this.terrain.heightAt(x, z);
    const k = this.terrain.cellOf(x, z);
    if (k >= 0) {
      const bh = this.bridgeH[k];
      if (bh === bh && bh > h) return bh;
    }
    return h;
  }

  // A failed search floods the whole map, so the same start and target cells are not searched again for a day
  // (a villager whose home door is walled in retried all night, every 1.5 s).
  findPath(sx, sz, tx, tz) {
    const key = this.terrain.cellOf(sx, sz) * NN + this.terrain.cellOf(tx, tz);
    if (this.noPath.get(key) > this.t) return null;
    const cells = this.pf.find(sx, sz, tx, tz);
    if (!cells) {
      if (this.noPath.size > 4096) this.noPath.clear();
      this.noPath.set(key, this.t + DAY);
      return null;
    }
    const pts = [[sx, sz]];
    for (let i = 1; i < cells.length - 1; i++) pts.push(this.terrain.cellCenter(cells[i]));
    pts.push([tx, tz]);
    if (pts.length < 3) return pts;
    // one pass of Chaikin smoothing for natural curves
    const out = [pts[0]];
    for (let i = 0; i < pts.length - 1; i++) {
      const [ax, az] = pts[i], [bx, bz] = pts[i + 1];
      if (i > 0) out.push([ax * 0.75 + bx * 0.25, az * 0.75 + bz * 0.25]);
      if (i < pts.length - 2) out.push([ax * 0.25 + bx * 0.75, az * 0.25 + bz * 0.75]);
    }
    out.push(pts[pts.length - 1]);
    return out;
  }

  // A ship's way over the sea from a to b ([x, z], each at most 10 m from open water): A* over seaNav cells (a cell
  // clear of the shore), pulled straight where the water is open, corners rounded only where the cut stays on open
  // water. Cached per pair (harbors never move; the sea mask never changes). null when the seas do not join.
  seaRoute(a, b) {
    const key = `${a[0]},${a[1]}>${b[0]},${b[1]}`;
    this.routes ||= new Map();
    if (this.routes.has(key)) return this.routes.get(key);
    const T = this.terrain;
    this.seaPf ||= new Pathfinder((k) => (T.seaNav[k] ? 1 : Infinity));
    const cells = this.seaPf.find(a[0], a[1], b[0], b[1]);
    let out = null;
    if (cells) {
      const open = (p, q) => {
        const L = Math.hypot(q[0] - p[0], q[1] - p[1]);
        if (L < 1e-6) return true;
        for (let s = 0; s <= L; s += 1) if (!T.seaNav[T.cellOf(p[0] + ((q[0] - p[0]) * s) / L, p[1] + ((q[1] - p[1]) * s) / L)]) return false;
        return true;
      };
      const pts = cells.map((k) => T.cellCenter(k));
      out = [[a[0], a[1]], pts[0]];
      for (let i = 1; i < pts.length - 1; i++) if (!open(out[out.length - 1], pts[i + 1])) out.push(pts[i]);
      if (pts.length > 1) out.push(pts[pts.length - 1]);
      out.push([b[0], b[1]]);
      for (let pass = 0; pass < 2; pass++) {
        const r = [out[0]];
        for (let i = 1; i < out.length - 1; i++) {
          const [p, c, q] = [r[r.length - 1], out[i], out[i + 1]];
          const lp = Math.hypot(p[0] - c[0], p[1] - c[1]), lq = Math.hypot(q[0] - c[0], q[1] - c[1]);
          let cut = null;
          for (let d = Math.min(10, lp * 0.4, lq * 0.4); d >= 1 && !cut; d /= 2) {
            const A = [c[0] + ((p[0] - c[0]) * d) / lp, c[1] + ((p[1] - c[1]) * d) / lp], B = [c[0] + ((q[0] - c[0]) * d) / lq, c[1] + ((q[1] - c[1]) * d) / lq];
            if (open(A, B)) cut = [A, B];
          }
          if (cut) r.push(...cut); else r.push(c);
        }
        r.push(out[out.length - 1]);
        out = r;
      }
    }
    this.routes.set(key, out);
    return out;
  }

  // ---------- geometry helpers ----------
  toWorld(b, lx, lz) {
    const c = Math.cos(b.rot), s = Math.sin(b.rot);
    return [b.x + lx * c + lz * s, b.z - lx * s + lz * c];
  }
  rectCells(x, z, rot, w, d) {
    const set = new Set();
    const c = Math.cos(rot), s = Math.sin(rot);
    for (let lz = -d / 2; lz <= d / 2 + 0.01; lz += 0.7)
      for (let lx = -w / 2; lx <= w / 2 + 0.01; lx += 0.7) {
        const k = this.terrain.cellOf(x + lx * c + lz * s, z - lx * s + lz * c);
        if (k >= 0) set.add(k); else set.add(-1);
      }
    return set;
  }
  doorOf(b) {
    return this.toWorld(b, 0, b.d / 2 + 1.3);
  }

  // ---------- trees ----------
  treesNear(x, z, r) {
    const out = [];
    const b0 = Math.floor((x - r + HALF) / BUCKET), b1 = Math.floor((x + r + HALF) / BUCKET);
    const c0 = Math.floor((z - r + HALF) / BUCKET), c1 = Math.floor((z + r + HALF) / BUCKET);
    for (let j = Math.max(0, c0); j <= Math.min(BN - 1, c1); j++)
      for (let i = Math.max(0, b0); i <= Math.min(BN - 1, b1); i++)
        for (const tr of this.buckets[j * BN + i]) if (Math.hypot(tr.x - x, tr.z - z) <= r) out.push(tr);
    return out;
  }

  markTree(tr) { this.dirtyTrees.add(tr.id); }

  updateTrees(dt) {
    this.treeTick = (this.treeTick || 0) + dt;
    if (this.treeTick < 2) return;
    const step = this.treeTick;
    this.treeTick = 0;
    for (const tr of this.trees) {
      if (tr.state === 'sapling') {
        const g0 = tr.growth;
        tr.growth = Math.min(1, tr.growth + step / (YEAR * 1.6));
        if (tr.growth >= 1) tr.state = 'standing';
        if (Math.floor(g0 * 20) !== Math.floor(tr.growth * 20) || tr.state === 'standing') this.markTree(tr);
      }
      if (tr.stump) {
        tr.stumpAge = (tr.stumpAge || 0) + step;
        if (tr.stumpAge > YEAR * 4) { tr.stump = false; this.markTree(tr); }
      }
    }
  }

  // unit vector pointing toward nearest water
  waterGrad(x, z) {
    const T = this.terrain;
    const wd = (dx, dz) => { const k = T.cellOf(x + dx, z + dz); return k < 0 ? 255 : T.waterDist[k]; };
    let gx = wd(4, 0) - wd(-4, 0), gz = wd(0, 4) - wd(0, -4);
    const L = Math.hypot(gx, gz) || 1;
    return [-gx / L, -gz / L];
  }

  // harsh: a harsh winter, rolled by newSeason
  updateWeather(dt) {
    const w = this.weather;
    w.timer -= dt;
    if (w.timer <= 0) {
      w.timer = DAY * (0.5 + this.rng() * 1.2);
      const s = this.seasonIndex();
      const r = this.rng();
      const wet = [0.25, 0.15, 0.35, 0.4][s] * (this.harsh ? 1.5 : 1);
      if (r < wet) { w.kind = s === 3 ? 'snow' : 'rain'; w.target = { cloud: 0.85, precip: 0.5 + this.rng() * 0.5 }; }
      else if (r < wet + 0.3) { w.kind = 'cloudy'; w.target = { cloud: 0.6, precip: 0 }; }
      else { w.kind = 'clear'; w.target = { cloud: 0.1 + this.rng() * 0.25, precip: 0 }; }
      this.wind = 0.2 + this.rng() * (w.kind === 'clear' ? 0.5 : 1);
    }
    const k = Math.min(1, dt * 0.08);
    w.cloud += (w.target.cloud - w.cloud) * k;
    w.precip += (w.target.precip - w.precip) * k;
    if (this.seasonIndex() !== 3 && w.kind === 'snow') w.kind = 'rain';
    const s = this.seasonIndex();
    if (s === 3) this.snow = Math.min(1, this.snow + dt * (0.006 + (w.kind === 'snow' ? w.precip * 0.035 : 0)) * (this.harsh ? 1.5 : 1));
    else this.snow = Math.max(0, this.snow - dt * (s === 0 ? 0.016 : 0.05));
  }
}

// One settlement: its people, buildings, stores, plans and happenings. The world's shared state and helpers read as
// its own (SHARED and the forwarding below), so village code keeps writing this.terrain, this.occ, this.t, this.findPath.
// A founded village (index > 0) starts from its settlers and what they carried (res), with an rng of its own.
export class Village {
  constructor(world, { index, name, seed, rng = mulberry32(seed), site, entry, settlers = null, res = null }) {
    this.world = world;
    this.index = index;
    this.name = name;
    this.seed = seed;
    this.rng = rng;
    this.frng = mulberry32(seed ^ 0x5f3759df); // family life rolls its own dice, so weddings and births do not reshuffle the rest
    this.site = site;
    this.entry = entry;
    this.res = { logs: 4, planks: 8, stone: 6, food: 60, iron: 0, tools: 4, meat: 0, grain: 0, hides: 0, leather: 0, wool: 0, cloth: 0, ale: 0, honey: 0 };
    if (res) for (const k in this.res) this.res[k] = res[k] || 0;
    this.sales = 0; // food moved from shop counters into the store by villagers' errands
    this.made = {}; // livestock products so far: eggs, milk, honey, and each slaughter's cut and hides
    this.buildings = [];
    this.villagers = [];
    this.fields = [];
    this.boats = [];
    this.felledTrees = 0;
    this.log = [];
    this.toasts = [];
    this.festival = 0;
    this.wedding = null; // { a, b, day }: the afternoon feast
    this.funeral = null; // { day, at, guests }
    this.hike = null; // teens camping out: { id, x, z, rot, members, pitched, until }
    this.hunger = false;
    this.center = { x: this.site.x, z: this.site.z };
    this.plannerT = 0;
    this.lastDay = this.dayIndex();
    this.lastSeason = this.seasonIndex();
    this.lastYear = this.year();
    this.popMilestone = 0;
    this.foundedT = -Infinity; // when settlers last left to found a village
    this.cart = null; // the village's horse cart while it is out (trade.js)
    this.cartT = -Infinity; // when the last cart set off
    this.ship = null; // the harbor's trade ship, moored or at sea (trade.js)
    this.voyage = null; // the ship's trip while it is out
    this.shipT = -Infinity; // when the ship last set off
    this.usedNames = new Set();
    this.setupCamp(settlers);
    initAnimals(this);
    this.initEvents();
    if (settlers) this.addLog(`Year ${this.year()}. ${listNames(settlers)} make camp by the water.`, true);
    else this.addLog(`Year ${START_YEAR}. Two settlers make camp by the water.`, true);
  }

  // ---------- buildings ----------
  addBuilding(type, x, z, rot, stage = 0, extra = {}) {
    const def = DEFS[type];
    const b = {
      id: this.nextId++, type, model: def.model || type, label: def.label, x, z, rot, w: def.w || 0, d: def.d || 0,
      y: 0, stage, delivered: {}, inTransit: {}, work: 0, active: 0, occupants: [], initial: !!def.initial,
      variant: this.rng(), startedT: this.t, cells: [], crew: new Map(), ...extra, // crew: villager id -> work slot
    };
    if (type === 'graveyard') Object.assign(b, { graves: [], rev: 0 });
    if (!def.ring && type !== 'bridge' && !extra.onTop) {
      const cells = [...this.rectCells(x, z, rot, b.w, b.d)].filter((k) => k >= 0);
      let sum = 0;
      for (const k of cells) sum += this.terrain.cellH[k];
      b.y = extra.y ?? Math.max(0.4, sum / cells.length);
      this.terrainDirty.push(this.terrain.flatten(cells, b.y));
      b.cells = cells;
      const block = !def.walk;
      for (const k of cells) {
        if (block) this.occ[k] = b.id;
        else this.reserved[k] = this.reserved[k] || 2;
        if (HERDS[type]) this.extraCost[k] = 3;
      }
      this.clearTrees(x, z, Math.hypot(b.w, b.d) / 2 + 4, b);
    }
    if (type === 'family') this.initFamily(b);
    this.buildings.push(b);
    return b;
  }

  clearTrees(x, z, r, rect) {
    for (const tr of this.treesNear(x, z, r)) {
      if (rect) {
        const c = Math.cos(rect.rot), s = Math.sin(rect.rot);
        const dx = tr.x - rect.x, dz = tr.z - rect.z;
        const lx = dx * c - dz * s, lz = dx * s + dz * c;
        if (Math.abs(lx) > rect.w / 2 + 3 || Math.abs(lz) > rect.d / 2 + 3.5) continue;
      }
      if (tr.state === 'gone' && !tr.stump) continue;
      tr.state = 'gone';
      tr.stump = false;
      tr.reservedBy = 0;
      this.dirtyTrees.add(tr.id);
    }
  }

  findTree(x, z) {
    for (let r = 24; r <= 200; r += 24) {
      let best = null, bd = Infinity;
      for (const tr of this.treesNear(x, z, r)) {
        if (tr.state !== 'standing' || tr.reservedBy) continue;
        const dc = Math.hypot(tr.x - this.center.x, tr.z - this.center.z);
        if (dc < 12) continue;
        const k = this.terrain.cellOf(tr.x, tr.z);
        if (this.reserved[k] === 3) continue;
        const d = Math.hypot(tr.x - x, tr.z - z) + (tr.type === 0 ? 0 : 3);
        if (d < bd) { bd = d; best = tr; }
      }
      if (best) return best;
    }
    return null;
  }

  complete(type) { return this.buildings.find((b) => b.model === type && b.stage === 5); }
  completeAll(type) { return this.buildings.filter((b) => b.model === type && b.stage === 5); }
  byId(id) { return this.buildings.find((b) => b.id === id); }

  // Where a resource is picked up / delivered.
  sinkOf(res) {
    if (res === 'logs' || res === 'planks') return this.complete('sawmill') || this.complete('sawpit') || this.stockpile;
    if (res === 'food' || res === 'grain') return this.complete('farm') || this.stockpile;
    if (PRODUCER[res]) return this.complete(PRODUCER[res]) || this.stockpile;
    return this.stockpile;
  }

  stageNeeds(b) {
    const def = DEFS[b.type];
    if (b.stage >= 4 || !def.stages) return [];
    return def.stages[b.stage].filter(([r]) => !PRODUCER[r] || this.complete(PRODUCER[r]));
  }
  workNeeded(b) {
    return DEFS[b.type].work * STAGE_WORK[b.stage] * BUILD_PACE;
  }
  stageReady(b) {
    return this.stageNeeds(b).every(([r, n]) => (b.delivered[r] || 0) >= n);
  }
  addWork(b, dt) {
    if (b.stage >= 5) return;
    b.work += dt;
    if (b.work >= this.workNeeded(b)) {
      b.work = 0;
      b.delivered = {};
      b.stage++;
      if (b.stage === 5) this.onComplete(b);
    }
  }

  onComplete(b) {
    b.doneT = this.t;
    b.crew.clear();
    if (b.fire && this.fireMended(b)) return; // repaired after a fire (events.js): nothing new comes with it
    if (b.owners) this.familyComplete(b);
    else this.addLog(b.type === 'house' ? 'A new house is finished.' : `${b.label} is finished.`, b.type !== 'house');
    if (b.model === 'dock') for (const m of b.moors) this.boats.push({ id: this.nextId++, dock: b.id, x: m[0], z: m[1], home: m, heading: b.rot + Math.PI, user: 0 });
    if (b.model === 'harbor' && !this.ship) {
      const [x, z] = b.berths[0];
      this.ship = { id: this.nextId++, harbor: b.id, x, z, heading: b.rot + Math.PI, sail: 0, home: [x, z, b.rot + Math.PI] };
    }
    if (b.model === 'farm') this.makeFieldsLive(b);
    if (HERDS[b.model]) spawnStock(this, b, HERDS[b.model].start);
    const byre = this.complete('byre');
    if ((b.model === 'byre' || b.model === 'farm') && byre && !byre.oxen && this.complete('farm')) { byre.oxen = OXEN; spawnStock(this, byre, OXEN, false, 'ox'); }
    if (b.type === 'butcher' || b.type === 'bakery') b.stock = 0;
    if (b.type === 'market') for (const k of b.cells) this.roads.cobble[k] = 1;
    if (b.ring) this.applyRing(b);
    if (b.type === 'stonewall') {
      const pal = this.buildings.find((x) => x.type === 'palisade');
      if (pal) this.buildings.splice(this.buildings.indexOf(pal), 1);
    }
    if (b.type === 'bridge') for (const k of b.cells) this.bridgeH[k] = b.deck;
    if (HOME_TYPES.has(b.type)) this.rehouse();
  }

  // A family's spare beds are not free for strangers.
  homeCapacity() {
    let c = 0;
    for (const b of this.buildings) if (b.stage === 5 && this.capOf(b)) c += this.owned(b) ? b.occupants.length : this.capOf(b);
    return c;
  }
  freeHome() {
    return this.buildings.find((b) => b.stage === 5 && this.capOf(b) && !this.owned(b) && b.occupants.length < this.capOf(b));
  }

  // Arrivals stop when every bed is taken, so houses go first until there is room to spare.
  // Not before planks can be sawn: the sawpit needs a plank of its own to finish.
  housingShort() {
    return this.homeCapacity() - this.villagers.length < 2 && !!(this.complete('sawpit') || this.complete('sawmill'));
  }

  rehouse() {
    const homes = this.buildings.filter((b) => b.stage === 5 && this.capOf(b) && b.type !== 'tent' && !this.owned(b));
    const tent = this.buildings.find((b) => b.type === 'tent');
    for (const v of this.villagers) {
      const h = this.byId(v.home);
      if ((h && h.type !== 'tent') || v.settle) continue; // settlers on their way have left their homes
      const free = homes.find((x) => x.occupants.length < this.capOf(x));
      if (!free) continue;
      if (h) h.occupants = h.occupants.filter((id) => id !== v.id);
      free.occupants.push(v.id);
      v.home = free.id;
    }
    if (tent && tent.occupants.length === 0 && homes.length >= 1) {
      this.buildings.splice(this.buildings.indexOf(tent), 1);
      for (const k of tent.cells) if (this.occ[k] === tent.id) this.occ[k] = 0;
    }
  }

  // ---------- placement ----------
  // A cell no new building may cover: taken (unless by own), reserved, kept as another family's growth room,
  // water or shore, or under a bridge or pier (bridgeH is NaN where there is none, and NaN !== NaN).
  cellBlocked(k, own = 0) {
    const T = this.terrain;
    return k < 0 || (this.occ[k] && this.occ[k] !== own) || this.reserved[k] || (this.room[k] && this.room[k] !== own)
      || T.water[k] || T.waterDist[k] < 2 || this.bridgeH[k] === this.bridgeH[k];
  }

  // variant: a family house also needs room for the growth its shape will take.
  plotCheck(type, x, z, rot, variant) {
    const def = DEFS[type];
    const margin = def.walk ? 1 : 1.8;
    const cells = this.rectCells(x, z, rot, def.w + margin * 2, def.d + margin * 2);
    let lo = Infinity, hi = -Infinity, wear = 0;
    const T = this.terrain;
    for (const k of cells) {
      if (this.cellBlocked(k)) return null;
      const h = T.cellH[k];
      lo = Math.min(lo, h); hi = Math.max(hi, h);
      wear += this.roads.wear[k];
    }
    if (hi - lo > (def.w > 11 ? 4.5 : 3.2) || lo < 0.5) return null;
    // the door and the cell beyond it must be open, or a building in front can leave it reachable only diagonally
    for (const out of [1.5, 3.5]) {
      const door = this.toWorld({ x, z, rot }, 0, def.d / 2 + out);
      const dk = T.cellOf(door[0], door[1]);
      if (dk < 0 || this.occ[dk] || this.room[dk] || T.water[dk]) return null;
    }
    if (variant !== undefined && !this.roomFree({ x, z, rot, w: def.w, d: def.d, y: (lo + hi) / 2, variant })) return null;
    const trees = this.treesNear(x, z, Math.max(def.w, def.d) / 2 + 1).filter((t) => t.state === 'standing').length;
    return { range: hi - lo, wear, trees, h: (lo + hi) / 2 };
  }

  // reach: plot radius instead of the village's own (dev hooks and tests, for a camp too small to reach the shore)
  findPlot(type, variant, reach) {
    const def = DEFS[type];
    const P = this.villagers.length;
    const maxR = reach ?? clamp(24 + P * 2.4, 28, 150);
    const chapel = def.site === 'grave' && (this.complete('church') || this.complete('chapel'));
    const c = chapel || (def.near && this.complete(def.near)) || this.center;
    const T = this.terrain;
    let best = null, bs = Infinity;
    const shore = def.site === 'shore' ? this.shoreCells(c, 120) : def.site === 'sea' ? this.shoreCells(c, maxR, true) : null;
    for (let i = 0; i < 700; i++) {
      let x, z, rot;
      if (shore) {
        if (!shore.length) return null;
        [x, z] = T.cellCenter(pick(this.rng, shore));
        const g = this.waterGrad(x, z);
        rot = Math.atan2(-g[0], -g[1]);
        const back = 1.5 + Math.max(0, def.d / 2 - 2); // a deeper building steps back so its rear stays off the waterline
        x -= g[0] * back; z -= g[1] * back;
      } else {
        let r0 = 8, r1 = maxR;
        if (def.site === 'center') r1 = Math.max(18, maxR * 0.6);
        if (def.site === 'high') { r0 = 25; r1 = Math.max(70, maxR); }
        if (def.site === 'forest') { r0 = 14; r1 = maxR + 15; }
        if (def.site === 'beacon') { r0 = 10; r1 = 80; } // round the harbor (def.near)
        if (def.site === 'grave') [r0, r1] = chapel ? [Math.max(chapel.w, chapel.d) / 2 + 5, Math.max(chapel.w, chapel.d) / 2 + 20] : [maxR * 0.75, maxR + 12];
        const a = this.rng() * Math.PI * 2, r = r0 + Math.sqrt(this.rng()) * (r1 - r0);
        x = c.x + Math.cos(a) * r; z = c.z + Math.sin(a) * r;
        rot = Math.atan2(c.x - x, c.z - z) + (this.rng() - 0.5) * 0.5;
        if (def.site === 'road') {
          const g = this.roadDir(x, z);
          if (g) rot = g;
        }
      }
      const chk = this.plotCheck(type, x, z, rot, variant);
      if (!chk) continue;
      if (def.site === 'sea' && !this.quayFits(this.pierShape({ x, z, rot, d: def.d }, true))) continue;
      const dist = Math.hypot(x - c.x, z - c.z);
      let score = dist + chk.range * 5 + chk.trees * 0.8 + chk.wear * 0.06 + this.rng() * 6;
      if (def.site === 'high') score += dist * 0.3 - chk.h * 4;
      if (def.site === 'forest') score -= this.forestCount(x, z) * 0.6 - dist * 0.5;
      if (def.site === 'road') score -= Math.min(60, this.wearAround(x, z, 7)) * 0.4;
      if (def.site === 'open') score += chk.trees * 1.5;
      if (def.site === 'beacon') score += T.waterDist[T.cellOf(x, z)] * CELL * 0.5 - chk.h * 3 - dist * 0.7; // a headland: by the water or high
      if (type === 'house' || type === 'family') score += this.crowding(x, z) * 2;
      if (score < bs) { bs = score; best = { x, z, rot }; }
    }
    return best;
  }

  // sea: facing the open sea only (a harbor), not a lake. Only the cells within R of c are scanned.
  shoreCells(c, R, sea = false) {
    const T = this.terrain, out = [];
    const lo = (u) => clamp(Math.floor((u - R + HALF) / CELL), 0, N - 1), hi = (u) => clamp(Math.floor((u + R + HALF) / CELL), 0, N - 1);
    for (let j = lo(c.z); j <= hi(c.z); j++)
      for (let k = j * N + lo(c.x); k <= j * N + hi(c.x); k++) {
        if (T.waterDist[k] !== 3 || T.water[k] || this.occ[k] || this.reserved[k]) continue;
        const [x, z] = T.cellCenter(k);
        const d = Math.hypot(x - c.x, z - c.z);
        if (d < R && d > 12) out.push(k);
      }
    // keep only spots facing deep water (lake or sea, so the boat has room)
    return out.filter((k) => {
      const [x, z] = T.cellCenter(k);
      const g = this.waterGrad(x, z);
      let deep = 0;
      for (let s = 8; s <= 26; s += 3) {
        const kk = T.cellOf(x + g[0] * s, z + g[1] * s);
        if (kk >= 0 && T.water[kk] === WATER_DEEP && T.cellH[kk] < -0.8 && (!sea || T.sea[kk])) deep++;
      }
      return deep >= 5;
    });
  }

  roadDir(x, z) {
    let best = 0, bk = -1;
    for (let dz = -10; dz <= 10; dz += 2)
      for (let dx = -10; dx <= 10; dx += 2) {
        const k = this.terrain.cellOf(x + dx, z + dz);
        if (k >= 0 && this.roads.wear[k] > best) { best = this.roads.wear[k]; bk = k; }
      }
    if (bk < 0 || best < 10) return null;
    const [rx, rz] = this.terrain.cellCenter(bk);
    return Math.atan2(rx - x, rz - z);
  }
  wearAround(x, z, r) {
    let s = 0;
    for (let dz = -r; dz <= r; dz += 2) for (let dx = -r; dx <= r; dx += 2) {
      const k = this.terrain.cellOf(x + dx, z + dz);
      if (k >= 0) s += this.roads.wear[k];
    }
    return s / 10;
  }
  forestCount(x, z) {
    return this.treesNear(x, z, 35).filter((t) => t.state === 'standing').length / 4;
  }
  crowding(x, z) {
    let n = 0;
    for (const b of this.buildings) if (Math.hypot(b.x - x, b.z - z) < 14) n++;
    return n;
  }

  // settlers: the founding party, who move into the tent; else two new settlers come with it.
  setupCamp(settlers) {
    const s = this.site;
    const g = this.waterGrad(s.x, s.z);
    const face = Math.atan2(g[0], g[1]);
    this.campfire = { x: s.x, z: s.z, y: this.terrain.heightAt(s.x, s.z) };
    this.extraCost[this.terrain.cellOf(s.x, s.z)] = 6;
    const side = [Math.cos(face), -Math.sin(face)];
    const tent = this.addBuilding('tent', s.x + side[0] * 6 - g[0] * 2, s.z + side[1] * 6 - g[1] * 2, face + Math.PI * 0.85, 5);
    this.stockpile = this.addBuilding('stockpile', s.x - side[0] * 8 - g[0] * 3, s.z - side[1] * 8 - g[1] * 3, face + Math.PI, 5);
    this.campfire.y = this.terrain.heightAt(s.x, s.z);
    for (const v of settlers || []) {
      this.villagers.push(v);
      this.usedNames.add(v.name);
      v.home = tent.id;
      tent.occupants.push(v.id);
    }
    for (let i = 0; i < (settlers ? 0 : 2); i++) {
      const v = this.spawnVillager(s.x + (i ? 1.5 : -1.5), s.z + 1.2, i === 1);
      v.home = tent.id;
      tent.occupants.push(v.id);
    }
  }

  // Settlers and road arrivals are grown adults, skewed young; births pass age 0.
  spawnVillager(x, z, female, age) {
    const names = female ? NAMES_F : NAMES_M;
    let name = pick(this.rng, names);
    for (let i = 0; i < 6 && this.usedNames.has(name); i++) name = pick(this.rng, names);
    this.usedNames.add(name);
    const v = {
      id: this.nextId++, name, female, x, z, heading: this.rng() * 6.28, job: 'settler', home: 0, task: null, wait: 0,
      anim: 'idle', load: null, tool: null, visible: true, inBoat: 0, carry: null, look: this.rng(), speed: 2.5 + this.rng() * 0.4,
      cell: -1, animT: 0, age, spouse: 0, parents: null,
    };
    v.age ??= AGE.ADULT + v.look ** 2 * 6; // from the look roll: no extra rng draw, so the village before families plays as it did
    this.villagers.push(v);
    return v;
  }

  // ---------- fields ----------
  planFields(farm) {
    const fw = 16, fd = 11;
    const slots = [
      [-(farm.w / 2 + fw / 2 + 3), -2], [farm.w / 2 + fw / 2 + 3, -2], [0, -(farm.d / 2 + fd / 2 + 3)],
      [-(farm.w / 2 + fw / 2 + 3), -(fd + 6)], [farm.w / 2 + fw / 2 + 3, -(fd + 6)], [0, -(farm.d / 2 + fd * 1.5 + 6)],
      [-(fw + farm.w / 2 + fw / 2 + 6), -2], [fw + farm.w / 2 + fw / 2 + 6, -2],
    ];
    const T = this.terrain;
    farm.fields = [];
    for (const [lx, lz] of slots) {
      if (farm.fields.length >= 3) break;
      const [x, z] = this.toWorld(farm, lx, lz);
      const cells = this.rectCells(x, z, farm.rot, fw, fd);
      let ok = true, lo = Infinity, hi = -Infinity;
      for (const k of cells) {
        if (this.cellBlocked(k)) { ok = false; break; }
        lo = Math.min(lo, T.cellH[k]); hi = Math.max(hi, T.cellH[k]);
      }
      if (!ok || hi - lo > 4) continue;
      const f = { id: this.nextId++, farm: farm.id, x, z, rot: farm.rot, w: fw, d: fd, state: 'grass', progress: 0, growth: 0, row: 0, rows: 5, live: false, cells: [...cells] };
      for (const k of cells) { this.reserved[k] = 1; this.extraCost[k] = 1.5; }
      this.clearTrees(x, z, Math.hypot(fw, fd) / 2 + 1, f);
      this.fields.push(f);
      farm.fields.push(f.id);
    }
  }
  makeFieldsLive(farm) {
    for (const f of this.fields) if (f.farm === farm.id) f.live = true;
  }

  // ---------- rings (palisade / wall) ----------
  planRing(type) {
    const pal = this.buildings.find((b) => b.type === 'palisade');
    if (type === 'stonewall' && pal) {
      const segs = pal.ring.segs.map((s) => ({ ...s }));
      return { cx: pal.ring.cx, cz: pal.ring.cz, R: pal.ring.R, segs };
    }
    const core = this.buildings.filter((b) => !b.ring && b.type !== 'bridge' && b.model !== 'dock' && b.model !== 'pen' && b.type !== 'mill' && b.type !== 'harbor' && b.type !== 'lighthouse');
    let cx = 0, cz = 0;
    for (const b of core) { cx += b.x; cz += b.z; }
    cx /= core.length; cz /= core.length;
    let R = 0;
    for (const b of core) R = Math.max(R, Math.hypot(b.x - cx, b.z - cz) + Math.max(b.w, b.d) / 2 + 6);
    R = clamp(R, 34, 125);
    const T = this.terrain;
    const segs = [];
    const n = Math.round((Math.PI * 2 * R) / 2.2);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const r = R + T.nA(Math.cos(a) * 2, Math.sin(a) * 2) * 3;
      const x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r;
      const k = T.cellOf(x, z);
      if (k < 0 || T.water[k] || T.waterDist[k] < 1 || this.occ[k] || this.bridgeH[k] === this.bridgeH[k] || T.slope[k] > 2.4) continue;
      let wear = 0;
      for (let dz = -2; dz <= 2; dz += 2) for (let dx = -2; dx <= 2; dx += 2) {
        const kk = T.cellOf(x + dx, z + dz);
        if (kk >= 0) wear = Math.max(wear, this.roads.wear[kk]);
      }
      segs.push({ x, z, a, k, gate: wear > 14 });
    }
    // gates must be at least 2 segments wide: widen isolated gate segments
    for (let i = 0; i < segs.length; i++) if (segs[i].gate && segs[(i + 1) % segs.length]) segs[(i + 1) % segs.length].gateEdge = true;
    if (!segs.some((s) => s.gate) && segs.length) {
      const e = this.entry;
      let bi = 0, bd = Infinity;
      segs.forEach((s, i) => { const d = Math.hypot(s.x - e.x, s.z - e.z); if (d < bd) { bd = d; bi = i; } });
      segs[bi].gate = true;
    }
    return { cx, cz, R, segs };
  }
  applyRing(b) {
    for (const s of b.ring.segs) {
      if (s.gate || s.gateEdge) continue;
      if (!this.occ[s.k]) this.extraCost[s.k] += 25;
      this.reserved[s.k] = 3;
    }
  }

  // ---------- bridges ----------
  planBridge() {
    if (this.buildings.some((b) => b.type === 'bridge' && b.stage < 5)) return;
    const T = this.terrain;
    let bk = -1, bw = 6;
    const near = (k) => {
      const [x, z] = T.cellCenter(k), d = Math.hypot(x - this.center.x, z - this.center.z);
      return d < BRIDGE_R && this.world.villages.every((v) => Math.hypot(x - v.center.x, z - v.center.z) >= d);
    };
    const { x: cx, z: cz } = this.center; // only the cells within BRIDGE_R are scanned
    const lo = (u) => clamp(Math.floor((u - BRIDGE_R + HALF) / CELL), 0, N - 1), hi = (u) => clamp(Math.floor((u + BRIDGE_R + HALF) / CELL), 0, N - 1);
    for (let j = lo(cz); j <= hi(cz); j++)
      for (let k = j * N + lo(cx); k <= j * N + hi(cx); k++) {
        if (T.water[k] !== WATER_RIVER || this.bridgeH[k] === this.bridgeH[k]) continue;
        if (this.roads.wear[k] > bw && near(k)) { bw = this.roads.wear[k]; bk = k; }
      }
    if (bk < 0) return;
    const [x, z] = T.cellCenter(bk);
    if (this.world.villages.some((v) => v.buildings.some((b) => b.type === 'bridge' && Math.hypot(b.x - x, b.z - z) < 30))) return;
    const [dx, dz] = T.riverDirAt(x, z);
    const px = -dz, pz = dx;
    const edge = (sgn) => {
      for (let s = 0; s < 26; s += 0.5) {
        const ex = x + px * s * sgn, ez = z + pz * s * sgn;
        const k = T.cellOf(ex, ez);
        if (k < 0) return null;
        if (!T.water[k] && T.cellH[k] > 0.25) return [ex + px * sgn * 1.5, ez + pz * sgn * 1.5];
      }
      return null;
    };
    const a = edge(1), c = edge(-1);
    if (!a || !c) return;
    const L = Math.hypot(a[0] - c[0], a[1] - c[1]);
    const mx = (a[0] + c[0]) / 2, mz = (a[1] + c[1]) / 2;
    const deck = Math.max(T.heightAt(a[0], a[1]), T.heightAt(c[0], c[1]), 0.6) + 0.35;
    const rot = Math.atan2(px, pz);
    const b = this.addBuilding('bridge', mx, mz, rot, 0, { w: 3.4, d: L, deck, y: deck });
    b.cells = [...this.rectCells(mx, mz, rot, 2.4, L + 1)].filter((k) => k >= 0);
    this.addLog('Work has begun on a bridge over the river.', true);
  }

  // ---------- planner ----------
  planner() {
    this.planFamilies();
    const P = this.villagers.length;
    const active = this.buildings.filter((b) => b.stage < 5);
    const maxProjects = 1 + Math.floor(P / 7);
    const housesBuilding = active.filter((b) => b.type === 'house').length;
    // with every slot taken a house still starts while beds run short: arrivals wait on beds, not on trades
    const houseOnly = active.length >= maxProjects && this.housingShort() && !housesBuilding;
    if (active.length < maxProjects || houseOnly) {
      const cap = this.homeCapacity();
      const cands = [];
      if (cap - P < 2 + (P > 10 ? 2 : 0) && housesBuilding < 1 + (P >= 14 ? 1 : 0) && P < MAX_POP) cands.push({ type: 'house', prio: cap <= P ? 9.5 : 8 });
      for (const m of houseOnly ? [] : MILESTONES) {
        if (m.minPop > P) continue;
        if (this.buildings.filter((b) => b.type === m.type).length >= m.max) continue;
        if (m.needs && !this.complete(m.needs)) continue;
        if (m.type === 'palisade' && this.buildings.some((b) => b.type === 'stonewall')) continue;
        cands.push({ type: m.type, prio: m.prio });
      }
      cands.sort((a, b) => b.prio - a.prio);
      for (const c of cands) {
        if (this.startProject(c.type)) break;
      }
    }
    if (this.dayIndex() % 1 === 0) this.planBridge();
    if (this.world.villages.length > 1) { this.planCart(); this.planShip(); }
  }

  startProject(type) {
    const def = DEFS[type];
    let b;
    if (def.ring) {
      const ring = this.planRing(type);
      if (ring.segs.length < 10) return false;
      b = this.addBuilding(type, ring.cx, ring.cz, 0, 0, { ring });
    } else {
      const p = this.findPlot(type);
      if (!p) return false;
      b = this.addBuilding(type, p.x, p.z, p.rot, 0);
      if (b.model === 'farm') this.planFields(b);
      if (b.model === 'dock') this.planPier(b);
      if (b.model === 'harbor') this.planPier(b, true);
    }
    if (type !== 'house') this.addLog(`Work has begun on the ${def.label.toLowerCase()}.`);
    return true;
  }

  // harbor: a longer quay out to water deep enough for the trade ship, with its berths either side of the end
  // (berths[0] the own ship's, berths[1] a visitor's).
  planPier(b, harbor = false) {
    const T = this.terrain;
    Object.assign(b, this.pierShape(b, harbor));
    const back = [-Math.sin(b.rot), -Math.cos(b.rot)], [sx, sz] = b.pierStart;
    const deck = Math.max(0.55, b.y + 0.1 - 0.3);
    b.deck = deck;
    for (let s = 0; s <= b.pierLen; s += 0.7) {
      const k = T.cellOf(sx + back[0] * s, sz + back[1] * s);
      if (k >= 0 && !this.occ[k]) this.bridgeH[k] = deck;
    }
  }

  // The pier's line out from the back of b ({x, z, rot, d}), nothing written: length, start, end, moorings, berths.
  pierShape(b, harbor) {
    const T = this.terrain;
    const back = [-Math.sin(b.rot), -Math.cos(b.rot)];
    const [sx, sz] = this.toWorld(b, 0, -b.d / 2);
    let len = 4;
    for (; len < (harbor ? 30 : 16); len += 1) {
      const k = T.cellOf(sx + back[0] * len, sz + back[1] * len);
      if (k >= 0 && T.cellH[k] < (harbor ? -2.5 : -1.2)) break;
    }
    const side = [back[1], -back[0]];
    const tip = [sx + back[0] * (len - 1), sz + back[1] * (len - 1)];
    const q = {
      pierLen: len,
      pierStart: [sx, sz],
      moors: [1, -1].map((g) => [tip[0] + side[0] * 1.9 * g, tip[1] + side[1] * 1.9 * g]),
      moor: [sx + back[0] * (len + 1.6), sz + back[1] * (len + 1.6)],
      pierEnd: [sx + back[0] * (len - 0.5), sz + back[1] * (len - 0.5)],
    };
    if (harbor) q.berths = [1, -1].map((g) => [tip[0] + back[0] * 2 + side[0] * 4.4 * g, tip[1] + back[1] * 2 + side[1] * 4.4 * g]);
    return q;
  }

  // A harbor quay must end on the map and moor both ships on open sea (seaNav) a ship's half length inside the edge,
  // or the ship would sail off the map.
  quayFits(q) {
    const T = this.terrain;
    return T.cellOf(...q.pierEnd) >= 0
      && q.berths.every(([x, z]) => Math.max(Math.abs(x), Math.abs(z)) <= HALF - SHIP_EDGE && T.seaNav[T.cellOf(x, z)]);
  }

  assignJobs() {
    // children, teens and elders take no job (their stage name stands in for one); quotas scale with the
    // workforce P, food with every mouth M
    const M = this.villagers.length;
    const workers = this.villagers.filter((v) => v.age >= AGE.ADULT && v.age < AGE.ELDER && !away(v));
    for (const v of this.villagers) if (v.age < AGE.ADULT || v.age >= AGE.ELDER) v.job = stageOf(v.age);
    const P = workers.length;
    const projects = this.buildings.filter((b) => b.stage < 5).length;
    const season = this.seasonIndex();
    const docks = this.completeAll('dock').length;
    const farms = this.completeAll('farm');
    const fields = this.fields.filter((f) => f.live).length;
    const pens = this.completeAll('pen').length;
    const sawmill = this.complete('sawmill') || this.complete('sawpit');
    const foodLow = this.res.food < M * 4;
    const want = [];
    const add = (job, n) => { if (n > 0) want.push([job, n]); };
    // up to a full crew (10) per project, capped so food and wood jobs still get villagers
    const builders = projects ? clamp(projects * 10, 1, P < 6 ? P : Math.round(P * 0.45)) : 0;
    // a hungry village fills its food jobs before its building crews; a small camp keeps building its first food sites
    const feedFirst = this.hunger && P >= FEED_FIRST_POP;
    if (!feedFirst) add('builder', builders);
    add('woodcutter', 1 + (P >= 7) + (P >= 16) + (P >= 30) + (season === 3 && P >= 10));
    add('sawyer', sawmill && P >= 4 ? 1 + (P >= 15) + (P >= 30) : 0);
    // the smith and one per trade building go ahead of the food quota, so a large crew cannot crowd them out
    add('smith', this.complete('smithy') ? 1 : 0);
    add('tanner', this.complete('tannery') ? 1 : 0);
    add('weaver', this.complete('weaver') ? 1 : 0);
    add('brewer', this.complete('brewery') ? 1 : 0);
    // shopkeepers (one more each in a big village) sit outside the food quota: they only turn meat and grain into food
    add('butcher', this.complete('butcher') ? 1 + (P >= 30) : 0);
    add('baker', this.complete('bakery') ? 1 + (P >= 30) : 0);
    const herds = this.buildings.filter((b) => b.stage === 5 && YIELD[b.model]).length;
    // the herder leads: a day's eggs, milk and honey outweigh any other food job's day
    const foodSlots = [
      ['herder', herds ? 1 + (P >= 30 && herds >= 3) : 0],
      ['fisher', docks * 2],
      ['farmer', season === 3 ? 0 : season === 1 ? Math.ceil(fields / 2) : fields],
      ['hunter', P >= 3 ? 1 + (P >= 16) : 0],
      ['shepherd', pens],
    ];
    if (this.complete('weaver')) foodSlots.unshift(foodSlots.pop()); // the weaver lives on the shepherd's wool
    let foodWant = Math.ceil(M / 2.6) + (foodLow ? 2 : 0);
    for (const [job, slots] of foodSlots) {
      const n = Math.min(slots, foodWant);
      add(job, n);
      foodWant -= n;
    }
    if (feedFirst) add('builder', builders);
    add('quarrier', P >= 3 ? 1 + (P >= 12) + (P >= 26) : 0);
    // priority-truncated quotas, then stable assignment (keep current job if still wanted)
    let left = P;
    for (const w of want) { w[1] = Math.min(w[1], left); left -= w[1]; }
    const pool = new Set(workers);
    const count = new Map();
    for (const [job, n] of want) {
      let c = 0;
      for (const v of pool) if (c < n && v.job === job) { pool.delete(v); c++; }
      count.set(job, c);
    }
    for (const [job, n] of want) {
      for (const v of pool) {
        if ((count.get(job) || 0) >= n) break;
        v.job = job; pool.delete(v);
        count.set(job, (count.get(job) || 0) + 1);
      }
    }
    const free = [...pool];
    for (const v of free) v.job = projects ? 'builder' : 'woodcutter';
  }

  // ---------- population ----------
  arrivals() {
    const P = this.villagers.length;
    if (P >= MAX_POP) return;
    const free = this.homeCapacity() - P;
    if (free < 1 || this.res.food < P * 1.5 || this.hunger) return;
    // fewer strangers come once the village raises its own families
    const fam = this.villagers.filter((v) => v.age < AGE.ADULT || (v.female && v.spouse)).length;
    const p = (this.seasonIndex() === 3 ? 0.25 : 0.75) / (1 + fam * ROAD_SHY);
    if (this.rng() > p) return;
    const n = free >= 2 && this.rng() < 0.45 ? 2 : 1;
    const e = this.entry;
    const names = [];
    for (let i = 0; i < n; i++) {
      const v = this.spawnVillager(e.x + (this.rng() - 0.5) * 3, e.z + (this.rng() - 0.5) * 3, this.rng() < 0.45);
      const home = this.freeHome();
      if (home) { home.occupants.push(v.id); v.home = home.id; }
      v.arriving = true;
      names.push(v.name);
    }
    this.addLog(n === 2 ? `${names[0]} and ${names[1]} come walking along the road.` : `${names[0]} comes walking along the road.`);
    this.popCheck();
  }

  popCheck() {
    const P2 = this.villagers.length;
    const ms = [5, 10, 15, 20, 30, 40, 50, 60, 75];
    for (const m of ms) if (P2 >= m && this.popMilestone < m) {
      this.popMilestone = m;
      this.addLog(`The village now has ${P2} villagers!`, true);
    }
  }

  // ---------- daily / seasonal ----------
  daily() {
    const P = this.villagers.length;
    const mouths = P - this.children().length * 0.5; // children eat half
    this.res.food -= mouths * 0.8 * (this.harsh ? 1.5 : 1); // 0.4 per 28 s day, kept per sim-second at the 56 s day
    // an empty store is topped up from raw meat, grain and honey, then from the shop counters, before anyone goes hungry
    const shops = [this.complete('butcher'), this.complete('bakery')].filter(Boolean);
    for (const [o, k] of [[this.res, 'meat'], [this.res, 'grain'], [this.res, 'honey'], ...shops.map((b) => [b, 'stock'])]) {
      if (this.res.food >= 0) break;
      const n = Math.min(o[k] || 0, -this.res.food);
      if (n > 0) { o[k] -= n; this.res.food += n; }
    }
    if (this.res.food < 0) {
      this.res.food = 0;
      if (!this.hunger) this.addLog('The food stores are empty – the village goes hungry.', true);
      this.hunger = true;
    } else if (this.res.food > P * 1.5) this.hunger = false;
    const canPave = !!this.complete('market') || P >= 22;
    const R = 30 + P * 1.6;
    if (canPave && this.res.stone > 4) this.roads.pave((k) => {
      const [x, z] = this.terrain.cellCenter(k);
      return Math.hypot(x - this.center.x, z - this.center.z) < R;
    });
    this.arrivals();
    this.familyDaily();
    const W = this.world;
    if (P >= FOUND_POP && this.t - this.foundedT >= YEAR && W.villages.length + W.parties.length < MAX_VILLAGES && !this.sendSettlers()) {
      this.foundedT = this.t - YEAR + SEASON; // no site or no one to send: try again in a season (the site search scans the map)
    }
    // young stock grows up after a year; livestock breeds in spring, only in a herd with an adult
    for (const a of this.livestock) if (a.young && this.t - a.born >= YEAR) a.young = false;
    if (this.seasonIndex() === 0) for (const b of this.buildings) {
      const h = b.stage === 5 && HERDS[b.model];
      if (h && b.herd < h.cap && this.livestock.some((a) => a.yard === b.id && a.kind === h.kind && !a.young) && this.rng() < h.p) spawnStock(this, b, Math.min(h.litter, h.cap - b.herd), true);
    }
    if (this.festival > 0) this.festival--;
  }

  onSeason(s) {
    const msgs = ['Spring has come. The ice breaks and the ground thaws.', 'Summer is here.', 'Autumn colours the forest.', 'Winter settles over the village.'];
    this.addLog(msgs[s]);
    const P = this.villagers.length;
    const r = this.rng();
    if (s === 1 && P >= 5 && r < 0.55) { this.festival = 1; this.addLog('Midsummer feast! The villagers dance around the maypole.', true); }
    if (s === 2 && this.complete('farm') && r < 0.4) { this.festival = 1; this.addLog('Harvest feast – there will be bread for a long while this year.', true); this.res.food += 10; }
    if (s === 3 && this.harsh) this.addLog('A harsh winter – the cold bites and food runs out faster.', true); // rolled by the world
    if ((s === 0 || s === 1) && P >= 6 && this.rng() < 0.3) {
      this.res.iron += 3; this.res.tools += 2;
      this.addLog('A travelling merchant trades iron and tools for furs.', true);
    }
    if (s === 3) for (const f of this.fields) if (f.state !== 'grass' && f.state !== 'plowed') { f.state = 'grass'; f.growth = 0; f.progress = 0; f.row = 0; }
  }

  updateFields(dt) {
    const s = this.seasonIndex();
    for (const f of this.fields) {
      if (f.state === 'sown' || f.state === 'growing') {
        if (s === 3) continue;
        f.state = 'growing';
        f.growth = Math.min(1, f.growth + dt / (SEASON * 0.95));
        if (f.growth >= 1) f.state = 'ripe';
      }
    }
  }

  // Lines of a village other than the first carry its name ("Ashford: ...").
  addLog(msg, toast = false) {
    if (this.index) msg = `${this.name}: ${msg}`;
    const entry = { t: this.t, year: this.year(), season: SEASONS[this.seasonIndex()], msg };
    this.log.push(entry);
    if (this.log.length > 60) this.log.shift();
    if (toast) this.toasts.push(entry);
  }

  // World.update calls plan, then the weather, then step: the order the rng was drawn in before the split.
  plan(dt) {
    const day = this.dayIndex();
    if (day !== this.lastDay) { this.lastDay = day; this.daily(); }
    const s = this.seasonIndex();
    if (s !== this.lastSeason) { this.lastSeason = s; this.onSeason(s); }
    const y = this.year();
    if (y !== this.lastYear) { this.lastYear = y; this.addLog(`Year ${y} has begun.`); }
    this.plannerT -= dt;
    if (this.plannerT <= 0) {
      this.plannerT = 2;
      this.planner();
      this.assignJobs();
      this.updateCenter();
    }
  }

  step(dt) {
    this.updateFields(dt);
    for (const b of this.buildings) if (b.active > 0) b.active -= dt;
    for (const v of this.villagers) { v.age += dt / YEAR; updateVillager(this, v, dt); }
    this.sailShip(dt);
    updateAnimals(this, dt);
    this.updateEvent(dt);
  }

  // ---------- founding ----------
  // A couple with their unmarried children, else two unmarried adults (a man and a woman if there are both), leave
  // their homes with a little food, tools and planks (KIT) and walk to a far site (World.settleParties makes the camp).
  // The party, or null when the store cannot spare the kit, no one can go or no site is found.
  sendSettlers() {
    if (this.res.food < KIT.food || this.res.planks < KIT.planks) return null;
    const team = this.pickSettlers();
    const site = team && this.foundingSite();
    if (!site) return null;
    const W = this.world;
    const take = (k) => { const x = Math.min(KIT[k], Math.floor(this.res[k])); this.res[k] -= x; return x; };
    const p = {
      id: this.nextId++, from: this, members: team.map((v) => v.id), site, name: W.names[W.villages.length + W.parties.length],
      res: { food: take('food'), tools: take('tools'), planks: take('planks') }, arrived: new Set(),
    };
    for (const v of team) {
      abortTask(this, v);
      const h = this.byId(v.home);
      if (h) h.occupants = h.occupants.filter((id) => id !== v.id);
      v.home = 0;
      v.familyHome = 0;
      v.settle = p.id;
    }
    for (const b of this.buildings) if (b.owners) b.owners = b.owners.filter((id) => !p.members.includes(id));
    W.parties.push(p);
    this.foundedT = this.t;
    this.addLog(`${listNames(team)} set out to found a new village, ${p.name}.`, true);
    return p;
  }

  pickSettlers() {
    const free = (v) => !away(v) && !v.hike && !v.ev && !v.inBoat && !v.pregnant;
    const adult = (v) => stageOf(v.age) === 'adult' && free(v);
    for (const m of this.villagers) {
      const w = !m.female && m.spouse && adult(m) && this.villager(m.spouse);
      if (!w || !adult(w)) continue;
      const kids = this.villagers.filter((k) => !k.spouse && free(k) && k.age < AGE.ELDER && (k.parents?.includes(m.id) || k.parents?.includes(w.id)));
      const team = [m, w, ...kids];
      if (this.villagers.length - team.length >= KEEP_POP) return team;
    }
    const single = this.villagers.filter((v) => adult(v) && !v.spouse);
    const a = single.find((v) => !v.female) || single[0];
    const b = single.find((v) => v !== a && v.female !== a.female) || single.find((v) => v !== a);
    return b && this.villagers.length - 2 >= KEEP_POP ? [a, b] : null;
  }

  // Best site by worldgen's rules, on land, FOUND_DIST from every village and party site, that the village can walk to.
  foundingSite() {
    const W = this.world, tried = [];
    const ok = (x, z) => W.villages.every((v) => Math.hypot(x - v.center.x, z - v.center.z) >= FOUND_DIST)
      && W.parties.every((p) => Math.hypot(x - p.site.x, z - p.site.z) >= FOUND_DIST)
      && tried.every((t) => Math.hypot(x - t.x, z - t.z) >= 60);
    for (let i = 0; i < 3; i++) {
      const site = pickSite(this.terrain, this.rng, HALF - 40, ok);
      if (!site) return null;
      if (this.findPath(this.center.x, this.center.z, site.x, site.z)) return site;
      tried.push(site);
    }
    return null;
  }

  updateCenter() {
    const m = this.complete('market');
    if (m) { this.center = { x: m.x, z: m.z }; return; }
  }

  snapshot() {
    return {
      year: this.year(),
      season: SEASONS[this.seasonIndex()],
      day: this.dayOfSeason(),
      population: this.villagers.length,
      buildings: this.buildings.map((b) => ({ type: b.type, stage: STAGES[b.stage], ...(b.initial ? { initial: true } : {}) })),
      felledTrees: this.felledTrees,
      roadCells: this.roads.count(),
      resources: { ...this.res },
      event: this.event ? { kind: this.event.kind, phase: this.event.phase } : null,
    };
  }
}

Object.assign(Village.prototype, FamilyLife, EventLife, TradeLife);

// World state a village reads and writes as its own. The cell grids, roads and ids are one for all villages.
const SHARED = ['t', 'terrain', 'trees', 'buckets', 'quarries', 'roads', 'occ', 'reserved', 'room', 'bridgeH', 'extraCost',
  'pf', 'noPath', 'nextId', 'dirtyTrees', 'terrainDirty', 'weather', 'wind', 'snow', 'harsh', 'deer'];
for (const k of SHARED) Object.defineProperty(Village.prototype, k, { get() { return this.world[k]; }, set(x) { this.world[k] = x; } });
// World methods a village does not have itself run on the world: the calendar, paths, trees. Not the ones that
// advance the world or found villages: with several villages a per-village call must never tick the whole world.
const WORLD_ONLY = new Set(['update', 'newSeason', 'found', 'settleParties', 'updateWeather', 'updateTrees']);
for (const k of Object.getOwnPropertyNames(World.prototype)) if (!(k in Village.prototype) && !WORLD_ONLY.has(k)) Village.prototype[k] = function (...a) { return this.world[k](...a); };

export { abortTask, ROAD_WEAR };
