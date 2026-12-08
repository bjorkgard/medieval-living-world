// Deer in the forests (hunted) and livestock (sheep, hens, pigs, cows, horses, oxen) inside their enclosures (yards).
import { SEASON, HERDS } from './defs.js';

export function initAnimals(sim) {
  sim.deer = [];
  sim.livestock = [];
  for (let i = 0; i < 12; i++) {
    const p = forestSpot(sim);
    if (p) sim.deer.push({ id: i, x: p[0], z: p[1], heading: sim.rng() * 6.28, state: 'alive', tx: p[0], tz: p[1], pause: sim.rng() * 4, moving: false, stag: sim.rng() < 0.35, run: 0 });
  }
}

function forestSpot(sim) {
  const T = sim.terrain;
  for (let i = 0; i < 200; i++) {
    const a = sim.rng() * Math.PI * 2, r = 70 + sim.rng() * 120;
    const x = sim.center.x + Math.cos(a) * r, z = sim.center.z + Math.sin(a) * r;
    const k = T.cellOf(x, z);
    if (k < 0 || T.water[k] || T.forest[k] < 0.05 || T.slope[k] > 1.5 || sim.reserved[k] || sim.occ[k]) continue;
    return [x, z];
  }
  return null;
}

function walkable(sim, x, z) {
  const k = sim.terrain.cellOf(x, z);
  return k >= 0 && !sim.terrain.water[k] && !sim.occ[k] && sim.terrain.slope[k] < 1.8 && sim.reserved[k] !== 3;
}

export function yardSpot(sim, yard) {
  return sim.toWorld(yard, (sim.rng() - 0.5) * yard.w * 0.7, (sim.rng() - 0.5) * yard.d * 0.7);
}

// young: born in the enclosure (drawn smaller), not part of the starting herd; grows up a YEAR after `born` (sim.daily). Another kind (oxen at the byre) lives
// in the yard without counting in its herd. rider: villager who booked the animal; out: 'ride', 'tether' or 'plow'.
export function spawnStock(sim, yard, n, young = false, kind = HERDS[yard.model].kind) {
  if (kind === HERDS[yard.model].kind) yard.herd = (yard.herd || 0) + n;
  for (let i = 0; i < n; i++) {
    // ids from nextId, not the array length: the butcher removes animals, so lengths repeat
    const [x, z] = yardSpot(sim, yard);
    sim.livestock.push({ id: sim.nextId++, kind, yard: yard.id, x, z, heading: sim.rng() * 6.28, tx: x, tz: z, pause: sim.rng() * 5, moving: false, young, born: sim.t, rider: 0, out: null });
  }
}

export function updateAnimals(sim, dt) {
  for (const d of sim.deer) {
    if (d.state === 'gone') {
      if (sim.t > d.respawn) {
        const p = forestSpot(sim);
        if (p) Object.assign(d, { x: p[0], z: p[1], tx: p[0], tz: p[1], state: 'alive', pause: 2 });
      }
      continue;
    }
    if (d.state !== 'alive') continue;
    // flee from nearby villagers (except the moment a hunter takes aim)
    if (d.run <= 0) {
      for (const v of sim.villagers) {
        if (!v.visible || v.anim === 'aim') continue;
        const dx = d.x - v.x, dz = d.z - v.z;
        if (dx * dx + dz * dz < 64) {
          const L = Math.hypot(dx, dz) || 1;
          const tx = d.x + (dx / L) * 18, tz = d.z + (dz / L) * 18;
          if (walkable(sim, tx, tz)) { d.tx = tx; d.tz = tz; d.run = 3; d.pause = 0; }
          break;
        }
      }
    }
    moveAnimal(sim, d, dt, d.run > 0 ? 6 : 1.1, () => {
      const a = sim.rng() * Math.PI * 2, r = 4 + sim.rng() * 16;
      return [d.x + Math.cos(a) * r, d.z + Math.sin(a) * r];
    }, (x, z) => walkable(sim, x, z) && sim.terrain.forest[sim.terrain.cellOf(x, z)] > -0.15);
    d.run -= dt;
  }
  for (const s of sim.livestock) {
    const yard = sim.byId(s.yard);
    if (!yard) continue;
    if (s.rider) { s.moving = false; continue; } // booked: waits for its rider, or moves with him (villagers.js)
    moveAnimal(sim, s, dt, HERDS[yard.model].speed, () => sim.toWorld(yard, (sim.rng() - 0.5) * yard.w * 0.75, (sim.rng() - 0.5) * yard.d * 0.75), () => true);
  }
}

function moveAnimal(sim, a, dt, speed, pickTarget, ok) {
  if (a.pause > 0) { a.pause -= dt; a.moving = false; return; }
  const dx = a.tx - a.x, dz = a.tz - a.z, L = Math.hypot(dx, dz);
  if (L < 0.3) {
    a.pause = 2 + sim.rng() * 6;
    const [tx, tz] = pickTarget();
    if (ok(tx, tz)) { a.tx = tx; a.tz = tz; }
    a.moving = false;
    return;
  }
  const step = Math.min(L, speed * dt);
  const nx = a.x + (dx / L) * step, nz = a.z + (dz / L) * step;
  if (!ok(nx, nz)) { a.tx = a.x; a.tz = a.z; return; }
  a.x = nx; a.z = nz;
  let h = Math.atan2(dx, dz) - a.heading;
  while (h > Math.PI) h -= Math.PI * 2;
  while (h < -Math.PI) h += Math.PI * 2;
  a.heading += h * Math.min(1, dt * 5);
  a.moving = true;
  a.speedNow = speed;
}

export { SEASON };
