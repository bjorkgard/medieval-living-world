// Family life: marriage and wedding feasts, births, family houses that grow, teen hikes, old age, death and graves.
// Methods mixed into Village (sim.js), so they read like the rest of the simulation.
import { pick } from '../core/rng.js';
import { DEFS, DAY, SEASON, AGE, FAMILY_CAP, MAX_POP, stageOf } from './defs.js';
import { abortTask, away } from './villagers.js';

const MARRY_POP = 10; // no weddings in a smaller village
const MARRY_CHANCE = 0.05; // per day, while no couple still waits for its house
const MARRY_AGE = AGE.ELDER - 4; // only young adults marry, so a couple has years for children
const CONCEIVE_CHANCE = 0.25; // per day per wife in her family house: a few days from one birth to the next pregnancy
const CONCEIVE_FOOD = 0.5; // food in store per villager before anyone conceives
const MAX_KIDS = 6;
const SITES_AT_ONCE = 1; // family projects underway at once (they also count toward the planner's project limit)
const FAMILY_SITES = new Set(['family', 'extension', 'playfield']); // the projects planFamilies starts
const HIKE_CHANCE = 0.12; // per day while there are teens
const YARD_COLS = 6, YARD_ROWS = 4;
const SHAPES = ['tall', 'long', 'wing']; // how a family house grows, picked from its variant

export const FamilyLife = {
  villager(id) { return id ? this.villagers.find((v) => v.id === id) : undefined; },
  capOf(b) { return b.level ? FAMILY_CAP[b.level - 1] : DEFS[b.type].cap ?? 0; },
  owned(b) { return !!(b.owners && b.owners.length); },

  // Once a day, after food and arrivals.
  familyDaily() {
    for (const v of this.villagers) if (!v.elder && v.age >= AGE.ELDER) { v.elder = true; v.speed *= 0.75; }
    this.mortality();
    this.deliver();
    this.matchmake();
    this.conceive();
    this.planHike();
  },

  // ---------- marriage ----------
  matchmake(chance = MARRY_CHANCE) {
    const P = this.villagers.length;
    if (P < MARRY_POP || this.frng() >= chance) return;
    // fewer, larger families: the next wedding waits until the last couple has a home of its own
    if (this.villagers.some((v) => v.spouse && this.byId(v.familyHome)?.stage !== 5)) return;
    const free = this.villagers.filter((v) => !v.spouse && !v.widowed && !v.hike && !away(v) && stageOf(v.age) === 'adult' && v.age < MARRY_AGE);
    const men = free.filter((v) => !v.female);
    if (!men.length) return;
    const a = pick(this.frng, men);
    const kin = (w) => a.parents && w.parents && w.parents.some((p) => a.parents.includes(p));
    const women = free.filter((v) => v.female && !kin(v));
    if (!women.length) return;
    const b = pick(this.frng, women);
    a.spouse = b.id; b.spouse = a.id;
    this.addLog(`${a.name} and ${b.name} have fallen in love.`);
    // the feast is this afternoon: the whole village dances around the couple and eats well
    this.wedding = { a: a.id, b: b.id, day: this.dayIndex() };
    this.res.food = Math.max(0, this.res.food - P * 0.3);
    this.addLog(`Wedding feast! The village dances for ${a.name} and ${b.name}.`, true);
  },

  // ---------- family houses ----------
  // Called by the planner: extensions while a family outgrows its beds, a playfield once there are children
  // to play on it, then a house for each new couple.
  planFamilies() {
    let room = SITES_AT_ONCE - this.buildings.filter((b) => FAMILY_SITES.has(b.type) && b.stage < 5).length;
    for (const h of this.buildings) {
      if (room <= 0) break;
      if (h.type !== 'family' || h.stage < 5 || h.level >= FAMILY_CAP.length || h.extending) continue;
      const expecting = h.owners.some((id) => this.villager(id)?.pregnant);
      if (h.occupants.length + (expecting ? 1 : 0) <= this.capOf(h)) continue;
      this.planExtension(h);
      room--;
    }
    if (room > 0 && !this.buildings.some((b) => b.type === 'playfield') && this.children().some((v) => v.age >= AGE.CHILD) && this.startProject('playfield')) room--;
    for (const v of this.villagers) {
      if (v.female || !v.spouse || v.familyHome) continue;
      const w = this.villager(v.spouse);
      if (!w) continue;
      const owners = [v.id, w.id];
      // a family house left empty by the dead is reused before a new one is built
      const empty = this.buildings.find((b) => b.type === 'family' && b.stage === 5 && !this.owned(b) && !b.occupants.length);
      if (empty) {
        empty.owners = owners;
        v.familyHome = w.familyHome = empty.id;
        this.moveIn(empty);
        this.addLog(`${v.name} and ${w.name} move into an empty house.`);
        continue;
      }
      if (room <= 0) continue;
      // a plot with room for the shape to grow, else one for a house that grows taller (variant in the 'tall' range)
      let variant = this.frng();
      let p = this.findPlot('family', variant);
      if (!p) { variant /= SHAPES.length; p = this.findPlot('family', variant); }
      if (!p) continue;
      const b = this.addBuilding('family', p.x, p.z, p.rot, 0, { owners, variant });
      v.familyHome = w.familyHome = b.id;
      this.addLog(`Work has begun on a house for ${v.name} and ${w.name}.`);
      room--;
    }
  },

  // Called by addBuilding: level 1, its growth shape, and the cells it will grow into kept free of other buildings.
  initFamily(b) {
    Object.assign(b, { level: 1, parts: [], shape: shapeOf(b.variant), owners: b.owners || [], rev: 0, extending: 0 });
    for (const part of growthParts(b)) for (const k of this.partCells(b, part)) if (k >= 0 && !this.occ[k] && !this.room[k]) this.room[k] = b.id;
  },

  // Whether a family house planned at p ({ x, z, rot, w, d, y, variant }) has room for every growth step of its shape.
  roomFree(p) {
    return growthParts(p).every((part) => this.footprintFree(p, part));
  },

  // The next growth step of a family house as a building project. Footprint growth claims new cells;
  // when they are taken the house grows a storey instead.
  planExtension(h) {
    let part = extensionPart(h, h.shape, h.parts.length);
    if (part.kind !== 'tall' && !this.footprintFree(h, part)) part = { kind: 'tall' };
    const extra = { of: h.id, part, owners: [...h.owners], y: h.y };
    let b;
    if (part.kind === 'tall') b = this.addBuilding('extension', h.x, h.z, h.rot, 0, { ...extra, w: h.w, d: h.d, onTop: true });
    else b = this.addBuilding('extension', ...this.toWorld(h, part.lx, part.lz), h.rot, 0, { ...extra, w: part.w, d: part.d });
    h.extending = b.id;
    return b;
  },

  // A growth step's footprint with a little margin.
  partCells(h, part) {
    return this.rectCells(...this.toWorld(h, part.lx, part.lz), h.rot, part.w + 1.2, part.d + 1.2);
  },

  footprintFree(h, part) {
    const T = this.terrain;
    const cells = this.partCells(h, part);
    for (const k of cells) if (this.cellBlocked(k, h.id) || Math.abs(T.cellH[k] - h.y) > 1.6) return false;
    // never wall in a door, the house's own included
    for (const b of this.buildings) if (b.w && !b.ring && cells.has(T.cellOf(...this.doorOf(b)))) return false;
    return true;
  },

  moveIn(h) {
    for (const id of h.owners) {
      const v = this.villager(id);
      if (!v || v.home === h.id) continue;
      const old = this.byId(v.home);
      if (old) old.occupants = old.occupants.filter((o) => o !== v.id);
      h.occupants.push(v.id);
      v.home = h.id;
    }
  },

  familyComplete(b) {
    const names = b.owners.map((id) => this.villager(id)?.name).filter(Boolean).join(' and ') || 'a family';
    if (b.type === 'family') {
      this.moveIn(b);
      this.addLog(`The house of ${names} is finished.`);
      return;
    }
    const h = this.byId(b.of);
    this.buildings.splice(this.buildings.indexOf(b), 1);
    if (!h) return;
    const own = new Set(h.cells); // the seam cells are the house's already
    for (const k of b.cells) { this.occ[k] = h.id; if (!own.has(k)) h.cells.push(k); }
    h.parts.push(b.part);
    h.level++;
    h.rev++;
    h.extending = 0;
    this.addLog(`The house of ${names} grows ${{ tall: 'a storey taller', long: 'longer', wing: 'a new wing' }[b.part.kind]}.`);
  },

  // ---------- children ----------
  conceive(chance = CONCEIVE_CHANCE) {
    const P = this.villagers.length;
    if (P >= MAX_POP || this.hunger || this.res.food < P * CONCEIVE_FOOD) return;
    for (const w of this.villagers) {
      if (!w.female || !w.spouse || w.pregnant || stageOf(w.age) !== 'adult' || (w.kids || 0) >= MAX_KIDS) continue;
      const h = this.byId(w.home);
      if (!h || h.id !== w.familyHome || h.stage < 5) continue;
      if (this.frng() < chance) w.pregnant = { due: this.t + SEASON * (0.9 + this.frng() * 0.2) };
    }
  },

  deliver() {
    for (const w of [...this.villagers]) {
      if (!w.pregnant || this.t < w.pregnant.due) continue;
      w.pregnant = null;
      const h = this.byId(w.home);
      if (!h || this.villagers.length >= MAX_POP) continue;
      const female = this.frng() < 0.5;
      const kid = this.spawnVillager(...this.doorOf(h), female, 0);
      const fatherId = w.spouse || w.widowed || 0;
      const father = this.villager(fatherId);
      kid.parents = [w.id, fatherId];
      kid.home = h.id;
      kid.visible = false;
      h.occupants.push(kid.id);
      w.kids = (w.kids || 0) + 1;
      const baby = `a baby ${female ? 'girl' : 'boy'}, ${kid.name}`;
      this.addLog(father && w.spouse ? `${w.name} and ${father.name} welcome ${baby}.` : `${w.name} gives birth to ${baby}.`, true);
      this.popCheck();
    }
  },

  children() { return this.villagers.filter((v) => v.age < AGE.ADULT); },

  // ---------- teen hikes ----------
  // No camping in winter: a hike (at most 2 nights) must also be home before winter starts.
  coldForHike(t = this.t) {
    const winter = (x) => Math.floor(x / SEASON) % 4 === 3;
    return winter(t) || winter(t + DAY * 2.3);
  },

  planHike() {
    if (this.hike || this.coldForHike()) return;
    const teens = this.villagers.filter((v) => stageOf(v.age) === 'teen' && !away(v));
    if (!teens.length || this.frng() >= HIKE_CHANCE) return;
    const spot = this.hikeSpot();
    if (!spot) return;
    const group = [];
    for (let n = 1 + Math.floor(this.frng() * 3); n > 0 && teens.length; n--) group.push(...teens.splice(Math.floor(this.frng() * teens.length), 1));
    const nights = 1 + (this.frng() < 0.5 ? 1 : 0);
    this.hike = { id: this.nextId++, ...spot, members: group.map((v) => v.id), pitched: false, until: this.dayIndex() * DAY + DAY * (nights + 0.3) };
    for (const v of group) v.hike = this.hike.id;
    const names = group.map((v) => v.name);
    const who = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0];
    this.addLog(`${who} set out to camp in the wild for ${nights === 1 ? 'a night' : 'two nights'}.`);
  },

  // A far, dry, fairly flat spot the village centre can walk to.
  hikeSpot() {
    const T = this.terrain, c = this.center;
    for (let i = 0; i < 12; i++) {
      const a = this.frng() * Math.PI * 2, r = 70 + this.frng() * 60;
      const x = c.x + Math.cos(a) * r, z = c.z + Math.sin(a) * r;
      const k = T.cellOf(x, z);
      if (k < 0 || this.occ[k] || this.reserved[k] || T.water[k] || T.waterDist[k] < 3 || T.slope[k] > 1.5) continue;
      if (!this.findPath(c.x, c.z, x, z)) continue;
      return { x, z, rot: this.frng() * Math.PI * 2 };
    }
    return null;
  },

  // A hiker heads home: the tent is struck once the last one leaves.
  leaveHike(v) {
    const h = this.hike;
    v.hike = 0;
    if (!h) return;
    h.members = h.members.filter((id) => id !== v.id);
    if (!h.members.length) this.hike = null;
  },

  // ---------- old age and death ----------
  mortality() {
    for (const v of [...this.villagers]) {
      if (v.age < AGE.OLD) continue;
      const p = v.age >= AGE.MAX ? 1 : 0.01 + (0.06 * (v.age - AGE.OLD)) / (AGE.MAX - AGE.OLD);
      if (this.frng() < p) this.die(v);
    }
  },

  die(v) {
    abortTask(this, v);
    if (v.hike) this.leaveHike(v);
    this.villagers.splice(this.villagers.indexOf(v), 1);
    this.usedNames.delete(v.name);
    const home = this.byId(v.home);
    if (home) home.occupants = home.occupants.filter((id) => id !== v.id);
    for (const b of this.buildings) if (b.owners) b.owners = b.owners.filter((id) => id !== v.id);
    const s = this.villager(v.spouse);
    if (s) { s.spouse = 0; s.widowed = v.id; }
    const grave = this.bury(v);
    this.addLog(`${v.name} has died of old age. The village gathers to say farewell.`, true);
    if (grave) this.planFuneral(v, grave);
    this.rehouse();
  },

  // A headstone in a graveyard with a free spot; returns its world position, or null when no yard fits.
  bury(v) {
    const yard = this.graveyard();
    if (!yard) return null;
    const grave = { name: v.name, ...gravePos(yard, yard.graves.length) };
    yard.graves.push(grave);
    yard.rev++;
    return this.toWorld(yard, grave.lx, grave.lz);
  },

  // Family first, then a few neighbours, stand at the grave the next morning.
  planFuneral(v, at) {
    const kin = this.villagers.filter((o) => o.id === v.spouse || o.parents?.includes(v.id) || v.parents?.includes(o.id));
    const others = this.villagers.filter((o) => !kin.includes(o) && o.age >= AGE.ADULT);
    for (let n = 0; n < 4 && others.length; n++) kin.push(...others.splice(Math.floor(this.frng() * others.length), 1));
    this.funeral = { day: this.dayIndex(), at, guests: new Set(kin.map((o) => o.id)) };
  },

  // Graveyard with a free row, laid out on the first death (beside the church or chapel, else at the village edge).
  graveyard() {
    const yard = this.buildings.find((b) => b.type === 'graveyard' && b.graves.length < YARD_COLS * YARD_ROWS);
    if (yard) return yard;
    const p = this.findPlot('graveyard');
    if (!p) return null;
    this.addLog('A graveyard is laid out.');
    return this.addBuilding('graveyard', p.x, p.z, p.rot, 5);
  },
};

const shapeOf = (variant) => SHAPES[Math.floor(variant * SHAPES.length)];

// Footprint of growth step n (0 = level 1 -> 2) for a house shape, in house-local coordinates.
// Long ends go on opposite sides; the two wings stand at opposite back corners with a gap between them.
function extensionPart(h, shape, n) {
  const side = (n ? -1 : 1) * (h.variant * 10 % 1 < 0.5 ? 1 : -1);
  if (shape === 'long') return { kind: 'long', lx: side * (h.w / 2 + 2), lz: 0, w: 4, d: h.d };
  if (shape === 'wing') return { kind: 'wing', lx: side * (h.w / 2 - 1.75), lz: -(h.d / 2 + 2.5), w: 3.5, d: 5 };
  return { kind: 'tall' };
}

// The footprint growth steps a house at h (x, z, rot, w, d, variant) will take.
function growthParts(h) {
  const shape = shapeOf(h.variant);
  return FAMILY_CAP.slice(1).map((_, n) => extensionPart(h, shape, n)).filter((p) => p.kind !== 'tall');
}

// Headstone spot i of a yard, in rows from the back fence.
function gravePos(yard, i) {
  const col = i % YARD_COLS, row = Math.floor(i / YARD_COLS);
  return { lx: -yard.w / 2 + 0.9 + col * ((yard.w - 1.8) / (YARD_COLS - 1)), lz: -yard.d / 2 + 1 + row * ((yard.d - 2) / (YARD_ROWS - 1)) };
}

