// Villager behaviour: job task planners + a small action executor (go / work / do / boat / field / sleep).
import { DEFS, SEASON, SHOP_CAP, TRADE_CAP, BATCH, HERDS, YIELD, AGE, stageOf } from './defs.js';
import { WATER_DEEP } from '../world/terrain.js';
import { yardSpot } from './animals.js';

export const go = (x, z) => ({ k: 'go', x, z });
export const walk = (x, z) => ({ k: 'walk', x, z }); // straight line, no pathfinding (piers, fields)
export const work = (t, anim, tool = null, face = null, tick = null) => ({ k: 'work', t, anim, tool, face, tick });
export const doit = (fn) => ({ k: 'do', fn });
export const task = (actions, onAbort = null) => ({ actions, i: 0, onAbort });
// parts of the day (dayFrac) for gatherings: funeral in the morning, wedding feast and festival in the afternoon
export const FUNERAL = [0.3, 0.6], WEDDING = [0.42, 0.75];
const FESTIVAL_FROM = 0.45;
export const CREW_MAX = 10; // builders working one building at once
// Riding: a worker whose first walk is longer than RIDE_DIST takes a free horse if fetching it saves time;
// mounted he moves RIDE_SPEED times faster. Leisure rides: afternoons, LEISURE_P per adult per day.
const RIDE_DIST = 60, RIDE_SPEED = 2.2, LEISURE = [0.45, 0.7], LEISURE_P = 0.05;
// Behind an ox the plough turns two rows per pass at PLOW_SPEED (by hand: one row at 0.85).
const PLOW_SPEED = 1.1, OX_ROWS = 2;
const SETTLER_WEAR = 5; // a founding party, with its bundles and beasts, wears its way into a path at once
// A horse cart: the carter sits on the bench CART_SPEED times faster than walking; wheels and hooves wear a cell
// CART_WEAR times as much as feet, so trading villages get a road between them.
const CART_SPEED = 1.6, CART_WEAR = 3, CART_REST = 8; // rest: seconds the cart stands at the other village's depot
const MOUNT_SPEED = { ride: RIDE_SPEED, cart: CART_SPEED };
// Settlers on their way, carters on a trip and a ship's crew are out of their village's events, weddings, hikes and
// job counts.
export const away = (v) => !!(v.settle || v.cart || v.ship);

export function updateVillager(sim, v, dt) {
  v.animT += dt;
  if (v.wait > 0) { v.wait -= dt; v.anim = 'idle'; return; }
  if (!v.task) {
    v.task = planTask(sim, v);
    if (!v.task) { v.wait = 1 + sim.rng(); v.anim = 'idle'; return; }
  }
  const a = v.task.actions[v.task.i];
  if (!a) { v.task = null; return; }
  const r = runAction(sim, v, a, dt);
  if (r === 'done') v.task.i++;
  else if (r === 'fail') { abortTask(sim, v); v.wait = 1.5 + sim.rng(); }
}

export function abortTask(sim, v) {
  const t = v.task;
  v.task = null;
  if (t && t.onAbort) t.onAbort();
  if (v.carry && v.carry.to) {
    const b = sim.byId(v.carry.to);
    if (b) b.inTransit[v.carry.res] = Math.max(0, (b.inTransit[v.carry.res] || 0) - v.carry.n);
    sim.res[v.carry.res] += v.carry.n;
    spill(sim, v.carry.res);
  }
  v.carry = null;
  v.load = null;
  v.tool = null;
  v.path = null;
  if (v.inBoat) disembark(sim, v);
  if (v.mount) release(sim, v, true);
  v.visible = true;
}

// Horses and oxen: book a free one, lead or ride it, and let it go (an abort sends it straight back to its yard).
function book(v, a) { a.rider = v.id; v.mount = a; }
function release(sim, v, home) {
  const a = v.mount, yard = sim.byId(a.yard);
  v.mount = null;
  a.rider = 0;
  if (a.out) [a.x, a.z] = home && yard ? yardSpot(sim, yard) : [v.x, v.z]; // let go where its leader stands
  a.out = null;
  a.tx = a.x; a.tz = a.z;
}
// A ridden horse is under its rider; an ox at the plough walks ahead of the farmer; a cart horse ahead of the bench.
const AHEAD = { ride: 0, plow: 2.4, cart: 1.9 };
function lead(v, a) {
  const ahead = AHEAD[a.out] || 0;
  a.x = v.x + Math.sin(v.heading) * ahead; a.z = v.z + Math.cos(v.heading) * ahead;
  a.heading = v.heading;
}
// Into the yard to the booked animal (an ox is taken from behind, where the farmer walks), take it (out = 'ride' or
// 'plow') and lead it out of the gate.
function fetchAnimal(sim, yard, a, out) {
  const [gx, gz] = sim.doorOf(yard);
  const L = Math.hypot(a.x - gx, a.z - gz) || 1, back = Math.min(AHEAD[out], L * 0.9);
  return [go(gx, gz), walk(a.x - ((a.x - gx) / L) * back, a.z - ((a.z - gz) / L) * back), doit(() => { a.out = out; }), walk(gx, gz)];
}
// Back through the gate to a spot inside, where the animal is let go.
function returnAnimal(sim, v, yard) {
  const [gx, gz] = sim.doorOf(yard);
  return [go(gx, gz), walk(...yardSpot(sim, yard)), doit(() => release(sim, v, false))];
}
export function freeHorse(sim, stable) {
  return sim.livestock.find((a) => a.yard === stable.id && a.kind === 'horse' && !a.young && !a.rider);
}

function moveAlong(sim, v, dt, speedMul = 1) {
  const p = v.path;
  let dist = v.speed * speedMul * (MOUNT_SPEED[v.mount?.out] || 1) * dt;
  const k = sim.terrain.cellOf(v.x, v.z);
  if (k >= 0) {
    const road = sim.roads.level(k);
    const wet = sim.terrain.water[k] && !(sim.bridgeH[k] === sim.bridgeH[k]);
    dist *= (1 + 0.35 * road) * (wet ? 0.45 : 1) * (v.load ? 0.88 : 1);
  }
  while (dist > 0 && v.pi < p.length) {
    const [tx, tz] = p[v.pi];
    const dx = tx - v.x, dz = tz - v.z;
    const L = Math.hypot(dx, dz);
    if (L <= dist) {
      v.x = tx; v.z = tz; dist -= L; v.pi++;
    } else {
      v.x += (dx / L) * dist; v.z += (dz / L) * dist;
      turnTo(v, Math.atan2(dx, dz), dt);
      dist = 0;
    }
  }
  const nk = sim.terrain.cellOf(v.x, v.z);
  if (nk !== v.cell) { v.cell = nk; sim.roads.step(nk, v.settle ? SETTLER_WEAR : v.mount?.out === 'cart' ? CART_WEAR : 1); }
  if (v.mount?.out in AHEAD) lead(v, v.mount); // a tethered horse stays put
  return v.pi >= p.length;
}

function turnTo(v, target, dt) {
  let d = target - v.heading;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  v.heading += d * Math.min(1, dt * 10);
}
function face(v, x, z) { v.heading = Math.atan2(x - v.x, z - v.z); }

export function runAction(sim, v, a, dt) {
  switch (a.k) {
    case 'go': {
      if (!a.started) {
        a.started = true;
        if (Math.hypot(a.x - v.x, a.z - v.z) < 0.6) return 'done';
        v.path = sim.findPath(v.x, v.z, a.x, a.z);
        v.pi = 1;
        if (!v.path) return 'fail';
      }
      v.anim = v.mount?.out === 'ride' ? 'ride' : a.anim || 'walk';
      return moveAlong(sim, v, dt, a.speed || 1) ? 'done' : null;
    }
    case 'walk': {
      if (!a.started) { a.started = true; v.path = [[v.x, v.z], [a.x, a.z]]; v.pi = 1; }
      v.anim = v.mount?.out === 'ride' ? 'ride' : a.anim || 'walk';
      return moveAlong(sim, v, dt, a.speed || 1) ? 'done' : null;
    }
    case 'work': {
      v.anim = a.anim;
      v.tool = a.tool;
      if (a.face) face(v, a.face[0], a.face[1]);
      if (a.tick) a.tick(dt);
      a.t -= dt;
      if (a.t <= 0) { v.tool = null; return 'done'; }
      return null;
    }
    case 'do': return a.fn() === false ? 'fail' : 'done';
    case 'aboard': { // on the trade ship's deck (trade.js sailShip moves it) until the voyage is over
      const s = a.ship, off = a.trip.crew.indexOf(v) ? -3.2 : 2.4;
      v.x = s.x + Math.sin(s.heading) * off; v.z = s.z + Math.cos(s.heading) * off;
      v.heading = s.heading;
      v.anim = 'idle';
      return a.trip.phase === 'done' ? 'done' : null;
    }
    case 'hide': { // a baby indoors
      v.visible = false;
      v.anim = 'idle';
      a.t -= dt;
      return a.t <= 0 ? 'done' : null;
    }
    case 'chase': { // tag: run straight at a playmate, stopping at walls and water
      const o = sim.villagers.find((x) => x.id === a.id);
      a.t -= dt;
      if (!o || a.t <= 0) return 'done';
      const dx = o.x - v.x, dz = o.z - v.z, L = Math.hypot(dx, dz);
      if (L < 0.7 || L > 14) return 'done';
      const step = Math.min(L, v.speed * 1.25 * dt);
      const nx = v.x + (dx / L) * step, nz = v.z + (dz / L) * step;
      const k = sim.terrain.cellOf(nx, nz);
      if (k < 0 || sim.occ[k] || sim.terrain.water[k]) return 'done';
      v.x = nx; v.z = nz;
      turnTo(v, Math.atan2(dx, dz), dt);
      v.anim = 'run';
      return null;
    }
    case 'sleep': {
      v.visible = false;
      v.anim = 'idle';
      if (!sim.isNight()) { v.visible = true; return 'done'; }
      return null;
    }
    case 'boat': {
      const boat = a.boat;
      const dx = a.x - boat.x, dz = a.z - boat.z, L = Math.hypot(dx, dz);
      const step = 2.6 * dt;
      v.anim = 'row';
      if (L <= step) { boat.x = a.x; boat.z = a.z; }
      else {
        boat.x += (dx / L) * step; boat.z += (dz / L) * step;
        let d = Math.atan2(dx, dz) - boat.heading;
        while (d > Math.PI) d -= Math.PI * 2;
        while (d < -Math.PI) d += Math.PI * 2;
        boat.heading += d * Math.min(1, dt * 3);
      }
      boat.rowing = L > step;
      v.x = boat.x; v.z = boat.z; v.heading = boat.heading;
      return L <= step ? 'done' : null;
    }
    default: return 'done';
  }
}

// ---------------------------------------------------------------- planners
function planTask(sim, v) {
  if (v.settle) return settleTask(sim, v);
  if (v.cart) v.cart = 0; // a trip's task ended without cartHome (cannot happen; never leave him away for good)
  if (v.ship) v.ship = 0; // likewise a voyage's crew
  if (v.arriving) {
    v.arriving = false;
    const c = sim.center;
    return task([go(c.x + (sim.rng() - 0.5) * 6, c.z + (sim.rng() - 0.5) * 6), work(2, 'wave')]);
  }
  const stage = stageOf(v.age);
  if (stage === 'baby') return babyTask(sim, v);
  v.visible = true;
  if (v.hike) {
    if (sim.hike && sim.hike.id === v.hike) return hikeTask(sim, v, sim.hike);
    v.hike = 0;
  }
  if (v.ev) { // pulled into a village event (events.js), night or day
    const t = sim.eventTask(v);
    if (t) return t;
    v.ev = 0;
  }
  const night = sim.isNight();
  if (night) return homeTask(sim, v);
  const fd = sim.dayFrac(), day = sim.dayIndex();
  const fu = sim.funeral;
  if (fu && fu.day === day && fd > FUNERAL[0] && fd < FUNERAL[1] && fu.guests.delete(v.id)) return funeralTask(sim, v, fu);
  const wed = sim.wedding;
  if (wed && wed.day === day && fd > WEDDING[0] && fd < WEDDING[1]) return weddingTask(sim, v, wed);
  if (sim.festival > 0 && fd > FESTIVAL_FROM) return festivalTask(sim, v);
  if (stage === 'child') return playTask(sim, v);
  if (stage === 'teen') return teenTask(sim, v);
  const errand = sim.byId(v.home) && errandTask(sim, v);
  if (errand) return errand;
  if (stage === 'elder') return idleTask(sim, v);
  // a couple works on its own house whenever there is work to do there, unless the village goes hungry
  const own = v.spouse && !sim.hunger && sim.buildings.find((b) => b.stage < 5 && b.owners && b.owners.includes(v.id));
  const ownTask = own && builderTask(sim, v, [own]);
  if (ownTask) return ownTask;
  const f = JOBS[v.job] || idleTask;
  return f(sim, v) || (sim.res.food < sim.villagers.length * 6 && v.job !== 'hunter' && hunterTask(sim, v)) || idleTask(sim, v);
}

// On the way to found a village, by day and night; at the site, wait for the rest (World.settleParties).
function settleTask(sim, v) {
  const p = sim.world.parties.find((x) => x.id === v.settle);
  if (!p) { v.settle = 0; return null; }
  v.visible = true;
  if (p.arrived.has(v.id)) return task([work(2, 'idle')]);
  return task([go(p.site.x + (sim.rng() - 0.5) * 5, p.site.z + (sim.rng() - 0.5) * 5), doit(() => { p.arrived.add(v.id); })],
    () => { p.fails = (p.fails || 0) + 1; }); // World.settleParties gives the party up at SETTLE_FAILS
}

// A cart trip (trade.js sendCart): hitch the horse at the stable, drive to the other village's market (or stockpile),
// unload and load, rest the horse a little, drive home by the own depot and put the horse back; the goods go into the
// store when the trip ends. Day and night. A failed path anywhere ends the trip early (abortTask sends the horse home).
export function cartTask(sim, v, trip) {
  const { to, horse, stable } = trip;
  const depot = (x) => x.complete('market') || x.stockpile;
  const end = (failed) => () => sim.cartHome(trip, failed);
  book(v, horse);
  return task([
    ...fetchAnimal(sim, stable, horse, 'cart'),
    go(...to.doorOf(depot(to))),
    doit(() => sim.cartArrive(trip)),
    work(CART_REST, 'idle'),
    go(...sim.doorOf(depot(sim))),
    work(2, 'idle'),
    doit(() => { trip.phase = 'home'; }),
    ...returnAnimal(sim, v, stable),
    doit(end(false)),
  ], () => { if (sim.cart === trip) end(true)(); });
}

// A ship's crew (trade.js sendShip): walk out along the quay and board; aboard for the voyage, by day and night;
// ashore at the quay's end once the ship is home and back to land. Lost before the ship sails: the voyage is off.
export function crewTask(sim, v, trip) {
  const h = trip.harbor, [sx, sz] = sim.toWorld(h, 0, -h.d / 2 - 0.6);
  const ashore = () => { v.aboard = false; [v.x, v.z] = h.pierEnd; };
  return task([
    go(sx, sz),
    walk(...h.pierEnd),
    doit(() => { trip.aboard.add(v.id); v.aboard = true; }),
    { k: 'aboard', trip, ship: sim.ship },
    doit(ashore),
    walk(sx, sz),
  ], () => {
    if (v.aboard) ashore();
    if (sim.voyage === trip && trip.phase === 'board') sim.shipHome(trip, true);
  });
}

function homeDoor(sim, h) { return h.type === 'tent' ? sim.toWorld(h, 0, h.d / 2 + 0.8) : sim.doorOf(h); }

function homeTask(sim, v) {
  const h = sim.byId(v.home);
  if (!h) return task([work(3, 'idle')]);
  const [dx, dz] = homeDoor(sim, h);
  return task([go(dx, dz), { k: 'sleep' }]);
}

// Afternoon: once a day a villager may fetch food from a shop counter (more likely when stores run low).
// Evening: some stop at the tavern for ale before going home.
function errandTask(sim, v) {
  const f = sim.dayFrac(), day = sim.dayIndex();
  if (f > 0.4 && f < 0.72 && v.shopDay !== day) {
    const shops = [sim.complete('butcher'), sim.complete('bakery')].filter((b) => b && b.stock >= 1);
    if (shops.length) {
      v.shopDay = day;
      if (sim.rng() < (sim.res.food < sim.villagers.length * 4 ? 0.7 : 0.35)) return shopTask(sim, v, shops[Math.floor(sim.rng() * shops.length)]);
    }
  }
  const stable = sim.complete('stable');
  if (stable && f > LEISURE[0] && f < LEISURE[1] && v.rideDay !== day && stageOf(v.age) === 'adult' && sim.seasonIndex() !== 3 && !sim.hunger && sim.res.food >= sim.villagers.length * 1.5) {
    v.rideDay = day;
    const ride = sim.rng() < LEISURE_P && leisureRide(sim, v, stable);
    if (ride) return ride;
  }
  const tav = sim.complete('tavern');
  if (f > 0.7 && v.aleDay !== day && tav && sim.res.ale >= 0.5) {
    v.aleDay = day;
    if (sim.rng() < 0.35) return tavernTask(sim, v, tav);
  }
  return null;
}

function shopTask(sim, v, b) {
  const [kx, kz, cx, cz] = counterSpots(sim, b);
  const [hx, hz] = homeDoor(sim, sim.byId(v.home));
  // booked now, so a crowd of shoppers never walks to a counter that others have already emptied
  const n = Math.min(4, Math.floor(b.stock));
  b.stock -= n;
  let bought = false;
  return task([
    go(cx, cz),
    work(2, 'talk', null, [kx, kz]),
    doit(() => {
      bought = true;
      sim.res.food += n; sim.sales += n;
      v.load = 'basket';
    }),
    go(hx, hz),
    doit(() => { v.load = null; }),
  ], () => {
    if (bought) return;
    const back = Math.max(0, Math.min(n, SHOP_CAP - b.stock)); // the counter may have filled up meanwhile
    b.stock += back;
    sim.res.food += n - back;
  });
}

// A ride for pleasure on a free horse: out of the paddock, a loop round the village edge (paths follow the roads
// where they can) and back.
function leisureRide(sim, v, stable) {
  const h = freeHorse(sim, stable);
  if (!h) return null;
  const c = sim.center, T = sim.terrain;
  const R = Math.min(50, 20 + sim.villagers.length * 0.5);
  const a0 = Math.atan2(stable.x - c.x, stable.z - c.z);
  const loop = [];
  for (let i = 1; i <= 3; i++) {
    for (let n = 0; n < 6; n++) { // jitter until the point is open ground
      const a = a0 + i * 1.57 + (sim.rng() - 0.5) * 0.6, r = R * (0.85 + sim.rng() * 0.3);
      const x = c.x + Math.sin(a) * r, z = c.z + Math.cos(a) * r, k = T.cellOf(x, z);
      if (k >= 0 && !sim.occ[k] && !T.water[k] && !sim.reserved[k]) { loop.push(go(x, z)); break; }
    }
  }
  if (!loop.length) return null;
  book(v, h);
  const t = task([...fetchAnimal(sim, stable, h, 'ride'), ...loop, ...returnAnimal(sim, v, stable)]);
  t.ride = 'leisure';
  return t;
}

// A far first walk: fetch a free horse if the stable is on the way, ride out, tether it a few steps short of the work
// spot, walk back to it after the work, ride the last leg (the drop-off) and return it. No free horse: on foot as before.
function mounted(sim, v, t) {
  const first = t && t.actions[0];
  if (!first || first.k !== 'go') return t;
  const far = Math.hypot(first.x - v.x, first.z - v.z);
  const stable = far > RIDE_DIST && sim.complete('stable');
  // only when walking to the stable and riding on from there is quicker than walking straight out
  const h = stable && Math.hypot(stable.x - v.x, stable.z - v.z) + Math.hypot(first.x - stable.x, first.z - stable.z) / RIDE_SPEED < far && freeHorse(sim, stable);
  const last = t.actions.map((a) => a.k).lastIndexOf('go');
  if (!h || last < 1) return t;
  book(v, h);
  const back = go(first.x, first.z); // to the tethered horse; set once it is tethered
  const tether = doit(() => {
    [h.x, h.z] = behind(v.path, 3);
    h.heading = Math.atan2(v.x - h.x, v.z - h.z);
    h.out = 'tether';
    back.x = h.x; back.z = h.z;
  });
  const r = task([
    ...fetchAnimal(sim, stable, h, 'ride'), first, tether, ...t.actions.slice(1, last),
    back, doit(() => { h.out = 'ride'; }), ...t.actions.slice(last), ...returnAnimal(sim, v, stable),
  ], t.onAbort);
  r.ride = 'work';
  return r;
}

// The point d back along a path from its end (the path just walked is known to be open ground).
function behind(path, d) {
  for (let i = path.length - 1; i > 0; i--) {
    const [ax, az] = path[i - 1], [bx, bz] = path[i], L = Math.hypot(bx - ax, bz - az);
    if (L >= d) return [bx + ((ax - bx) / L) * d, bz + ((az - bz) / L) * d];
    d -= L;
  }
  return path[0];
}

function tavernTask(sim, v, t) {
  const [dx, dz] = sim.doorOf(t);
  const a = sim.rng() * Math.PI * 2, r = 1.5 + sim.rng() * 2;
  return task([
    go(dx + Math.cos(a) * r, dz + Math.sin(a) * r),
    doit(() => { if (sim.res.ale < 0.5) return false; sim.res.ale -= 0.5; }),
    work(5 + sim.rng() * 4, 'talk', null, [t.x, t.z]),
  ]);
}

// Shop counter under the awning (render/models.js shopFront): [keeper x, z, customer x, z].
function counterSpots(sim, b) {
  return [...sim.toWorld(b, b.w * 0.22, b.d / 2 + 0.4), ...sim.toWorld(b, b.w * 0.22, b.d / 2 + 1.9)];
}

function counterTask(sim, v, b) {
  if (!(b.stock >= 1)) return null;
  const [kx, kz, cx, cz] = counterSpots(sim, b);
  return task([go(kx, kz), work(5 + sim.rng() * 3, 'idle', null, [cx, cz])]);
}

function butcherTask(sim, v) {
  const b = sim.complete('butcher');
  if (!b) return null;
  const full = b.stock >= SHOP_CAP;
  const spot = !full && sim.res.meat >= 1 && workSpot(sim, v, b, ...sim.toWorld(b, -b.w / 2 - 1.0, b.d / 2 - 0.1));
  if (spot) {
    const n = Math.min(BATCH, Math.floor(sim.res.meat), Math.ceil((SHOP_CAP - b.stock) / 1.5));
    sim.res.meat -= n;
    const block = sim.toWorld(b, -b.w / 2 - 1.0, b.d / 2 - 1.0);
    const [sx, sz] = spot;
    const [kx, kz] = counterSpots(sim, b);
    let done = false;
    return task([
      go(sx, sz),
      work(5, 'chop', 'axe', block),
      doit(() => { done = true; b.stock = Math.min(SHOP_CAP, b.stock + n * 1.5); v.load = 'meat'; }),
      go(kx, kz),
      doit(() => { v.load = null; }),
    ], () => { if (!done) { sim.res.meat += n; spill(sim, 'meat'); } });
  }
  // above the keep number: an adult while more than 2 adults stand, otherwise a young one; 2 adults always stay to breed
  let beast = null, yard = null;
  for (const y of full ? [] : Object.keys(HERDS).flatMap((m) => sim.completeAll(m))) {
    if (!HERDS[y.model].keep || y.herd <= HERDS[y.model].keep) continue;
    const herd = sim.livestock.filter((s) => s.yard === y.id && s.kind === HERDS[y.model].kind && !s.rider); // not one out running loose (events.js)
    beast = herd.filter((s) => !s.young).length > 2 ? herd.find((s) => !s.young) : herd.find((s) => s.young);
    if (beast) { yard = y; break; }
  }
  if (beast) {
    const h = HERDS[yard.model];
    const [gx, gz] = sim.doorOf(yard);
    return task([
      go(gx, gz),
      walk(beast.x, beast.z),
      work(2, 'kneel', null, [beast.x, beast.z]),
      doit(() => { // rechecked on the spot: it may have broken out (events.js) or the herd shrunk meanwhile
        const i = sim.livestock.indexOf(beast);
        if (i < 0 || beast.rider || yard.herd <= h.keep || (!beast.young && sim.livestock.filter((s) => s.yard === yard.id && s.kind === h.kind && !s.young).length <= 2)) return false;
        sim.livestock.splice(i, 1);
        yard.herd--;
        v.load = 'carcass';
      }),
      walk(gx, gz),
      ...dropAt(sim, v, b, 'meat', h.meat),
      doit(() => {
        sim.res.hides = Math.min(TRADE_CAP, sim.res.hides + h.hides);
        sim.made[h.cut] = (sim.made[h.cut] || 0) + h.meat;
        if (h.hides) sim.made.hides = (sim.made.hides || 0) + h.hides;
      }),
    ]);
  }
  return counterTask(sim, v, b);
}

function bakerTask(sim, v) {
  const b = sim.complete('bakery');
  if (!b) return null;
  if (b.stock >= SHOP_CAP || sim.res.grain < 1) return counterTask(sim, v, b);
  const spot = workSpot(sim, v, b, ...sim.toWorld(b, -b.w / 2 - 0.95, 1.0));
  if (!spot) return null;
  const n = Math.min(BATCH, Math.floor(sim.res.grain), Math.ceil((SHOP_CAP - b.stock) / 1.5));
  sim.res.grain -= n;
  const [bx, bz] = sim.doorOf(sim.sinkOf('grain'));
  const mill = sim.complete('mill');
  const oven = sim.toWorld(b, -b.w / 2 - 0.95, -0.4);
  const [ox, oz] = spot;
  const [kx, kz] = counterSpots(sim, b);
  let done = false;
  return task([
    go(bx, bz),
    doit(() => { v.load = 'sack'; }),
    ...(mill ? [go(...sim.doorOf(mill)), work(2.5, 'idle', null, [mill.x, mill.z])] : []),
    go(ox, oz),
    doit(() => { v.load = null; }),
    work(6, 'kneel', null, oven, () => { b.active = 1; }),
    doit(() => { done = true; b.stock = Math.min(SHOP_CAP, b.stock + n * (mill ? 2 : 1.5)); v.load = 'loaves'; }),
    go(kx, kz),
    doit(() => { v.load = null; }),
  ], () => { if (!done) { sim.res.grain += n; spill(sim, 'grain'); } });
}

function tannerTask(sim, v) {
  const b = sim.complete('tannery');
  if (!b || sim.res.hides < 1 || sim.res.leather >= TRADE_CAP) return null;
  const spot = workSpot(sim, v, b, ...sim.toWorld(b, b.w / 2 + 1.2, 1.3));
  if (!spot) return null;
  sim.res.hides -= 1;
  const [hx, hz] = sim.doorOf(sim.complete('butcher') || sim.stockpile);
  const vat = sim.toWorld(b, b.w / 2 + 1.2, 0);
  const [sx, sz] = spot;
  let done = false;
  return task([
    go(hx, hz),
    doit(() => { v.load = 'hides'; }),
    go(sx, sz),
    doit(() => { v.load = null; }),
    work(5, 'kneel', null, vat, () => { b.active = 1; }),
    doit(() => { done = true; sim.res.leather += 1; spill(sim, 'leather'); }),
  ], () => { if (!done) { sim.res.hides += 1; spill(sim, 'hides'); } });
}

function weaverTask(sim, v) {
  const b = sim.complete('weaver');
  if (!b || sim.res.wool < 2 || sim.res.cloth >= TRADE_CAP) return null;
  const spot = workSpot(sim, v, b, ...sim.toWorld(b, -b.w * 0.2, b.d / 2 + 1.6));
  if (!spot) return null;
  sim.res.wool -= 2;
  const [px, pz] = sim.doorOf(sim.complete('pen') || sim.stockpile);
  const loom = sim.toWorld(b, -b.w * 0.2, b.d / 2 + 0.8);
  const [sx, sz] = spot;
  let done = false;
  return task([
    go(px, pz),
    doit(() => { v.load = 'sack'; }),
    go(sx, sz),
    doit(() => { v.load = null; }),
    work(7, 'saw', null, loom),
    doit(() => { done = true; sim.res.cloth += 1; spill(sim, 'cloth'); }),
  ], () => { if (!done) { sim.res.wool += 2; spill(sim, 'wool'); } });
}

// Honey (mead) goes first, so the grain stays with the baker.
function brewerTask(sim, v) {
  const b = sim.complete('brewery');
  const src = sim.res.honey >= 1 ? 'honey' : 'grain';
  if (!b || sim.res[src] < 1 || sim.res.ale >= TRADE_CAP) return null;
  const spot = workSpot(sim, v, b, ...sim.toWorld(b, b.w / 2 + 1.1, 1.3));
  if (!spot) return null;
  sim.res[src] -= 1;
  const [bx, bz] = sim.doorOf(src === 'honey' ? sim.complete('hives') || sim.stockpile : sim.sinkOf('grain'));
  const kettle = sim.toWorld(b, b.w / 2 + 1.1, 0);
  const [sx, sz] = spot;
  const tav = sim.complete('tavern');
  let done = false;
  return task([
    go(bx, bz),
    doit(() => { v.load = 'sack'; }),
    go(sx, sz),
    doit(() => { v.load = null; }),
    work(6, 'tend', 'staff', kettle, () => { b.active = 1; }),
    doit(() => { done = true; sim.res.ale += 2; spill(sim, 'ale'); if (tav) v.load = 'keg'; }),
    ...(tav ? [go(...sim.doorOf(tav)), doit(() => { v.load = null; })] : []),
  ], () => { if (!done) { sim.res[src] += 1; spill(sim, src); } });
}

function festivalTask(sim, v) {
  const c = sim.complete('market') || sim.campfire;
  const a = sim.rng() * Math.PI * 2, r = 3 + sim.rng() * 4;
  const x = c.x + Math.cos(a) * r, z = c.z + Math.sin(a) * r;
  return task([go(x, z), work(6 + sim.rng() * 4, 'dance', null, [c.x, c.z])]);
}

function weddingTask(sim, v, w) {
  const c = sim.complete('market') || sim.campfire;
  if (v.id === w.a || v.id === w.b) {
    const s = v.id === w.a ? 1 : -1; // the couple dances face to face at the centre
    return task([go(c.x + s * 1.3, c.z), work(6 + sim.rng() * 3, 'dance', null, [c.x - s * 1.3, c.z])]);
  }
  const a = sim.rng() * Math.PI * 2, r = 3.5 + sim.rng() * 4;
  return task([go(c.x + Math.cos(a) * r, c.z + Math.sin(a) * r), work(6 + sim.rng() * 4, 'dance', null, [c.x, c.z])]);
}

function funeralTask(sim, v, fu) {
  const [gx, gz] = fu.at;
  const a = sim.rng() * Math.PI * 2, r = 1.6 + sim.rng() * 2;
  return task([go(gx + Math.cos(a) * r, gz + Math.sin(a) * r), work(12 + sim.rng() * 6, 'idle', null, [gx, gz])]);
}

function babyTask(sim, v) {
  const h = sim.byId(v.home);
  if (h) [v.x, v.z] = homeDoor(sim, h);
  return task([{ k: 'hide', t: 8 }]);
}

// Children play tag near the centre (further as they grow) or on the playfield; v.playT marks who is playing.
function playTask(sim, v) {
  const pf = sim.complete('playfield');
  if (pf && sim.rng() < 0.5) {
    // swing seat, seesaw end, sandbox: where to be, the pose, and where to face (models.js playfield)
    const spots = [[-2.6, -1, 'swing', -2.6, 0], [0.4, -1.6, 'seesaw', 1.6, -1.6], [2, 1.8, 'kneel', 2, 2.8]];
    const [lx, lz, anim, fx, fz] = spots[Math.floor(sim.rng() * spots.length)];
    const [x, z] = sim.toWorld(pf, lx, lz);
    const t = 8 + sim.rng() * 6;
    v.playT = sim.t + t + 20;
    return task([go(x, z), work(t, anim, null, sim.toWorld(pf, fx, fz))]);
  }
  const c = sim.center;
  const R = Math.min(5 + 9 * (v.age - AGE.CHILD), 30);
  const mates = sim.villagers.filter((o) => o !== v && o.playT > sim.t && o.age < AGE.ADULT && Math.hypot(o.x - c.x, o.z - c.z) < R + 4);
  const mate = mates.length ? mates[Math.floor(sim.rng() * mates.length)] : null;
  const a = sim.rng() * Math.PI * 2, r = sim.rng() * R;
  const [bx, bz] = mate ? [mate.x, mate.z] : [c.x + Math.cos(a) * r, c.z + Math.sin(a) * r];
  const actions = [go(bx + (sim.rng() - 0.5) * 3, bz + (sim.rng() - 0.5) * 3)];
  for (let i = 0; i < 3; i++) {
    if (mate && sim.rng() < 0.6) actions.push({ k: 'chase', id: mate.id, t: 2 + sim.rng() * 2 });
    else actions.push(work(1 + sim.rng() * 1.5, sim.rng() < 0.5 ? 'wave' : 'dance'));
  }
  v.playT = sim.t + 30;
  return task(actions);
}

// Teens roam much further than children, and sometimes still play with them.
function teenTask(sim, v) {
  if (sim.rng() < 0.3) return playTask(sim, v);
  const c = sim.center, T = sim.terrain;
  const R = 25 + 20 * (v.age - AGE.TEEN);
  for (let i = 0; i < 4; i++) {
    const a = sim.rng() * Math.PI * 2, r = 8 + sim.rng() * R;
    const x = c.x + Math.cos(a) * r, z = c.z + Math.sin(a) * r;
    const k = T.cellOf(x, z);
    if (k < 0 || sim.occ[k] || T.water[k]) continue;
    return task([go(x, z), work(4 + sim.rng() * 6, sim.rng() < 0.5 ? 'talk' : 'idle')]);
  }
  return idleTask(sim, v);
}

// Teens camping out: walk to the spot, pitch the tent, sit by it by day and sleep in it by night, then go home.
function hikeTask(sim, v, h) {
  if (sim.t >= h.until) {
    sim.leaveHike(v);
    const home = sim.byId(v.home);
    return home ? task([go(...homeDoor(sim, home)), work(2, 'wave')]) : null;
  }
  const pitch = doit(() => { h.pitched = true; });
  const door = [h.x + Math.sin(h.rot) * 1.8, h.z + Math.cos(h.rot) * 1.8];
  if (sim.isNight()) return task([go(...door), pitch, { k: 'sleep' }]);
  const a = sim.rng() * Math.PI * 2, r = 2 + sim.rng() * 2;
  return task([go(h.x + Math.cos(a) * r, h.z + Math.sin(a) * r), pitch, work(6 + sim.rng() * 6, sim.rng() < 0.5 ? 'talk' : 'fish', null, [h.x, h.z])]);
}

function idleTask(sim, v) {
  const spots = [sim.campfire, sim.complete('well'), sim.complete('market'), sim.complete('tavern')].filter(Boolean);
  const s = spots[Math.floor(sim.rng() * spots.length)];
  const a = sim.rng() * Math.PI * 2, r = 2.5 + sim.rng() * 3;
  const pt = s.type ? sim.doorOf(s) : [s.x, s.z];
  return task([go(pt[0] + Math.cos(a) * r, pt[1] + Math.sin(a) * r), work(4 + sim.rng() * 5, 'talk', null, [s.x, s.z])]);
}

// A side work spot can be walled in by a building staked later; the trade then works at its door instead.
// A failed search floods the whole map, so each spot's reachability is checked once a day per building.
// shortcut: judged from whoever asked first; fine while the village is one connected area
function reachable(sim, v, b, x, z) {
  const day = sim.dayIndex();
  if (b.spotDay !== day) { b.spotDay = day; b.spotOk = new Map(); }
  const k = `${x.toFixed(1)},${z.toFixed(1)}`;
  if (!b.spotOk.has(k)) b.spotOk.set(k, !!sim.findPath(v.x, v.z, x, z));
  return b.spotOk.get(k);
}

// null when the door is walled in too: callers skip the job before taking stock, so nobody retries a dead walk
function workSpot(sim, v, b, x, z) {
  return [[x, z], sim.doorOf(b)].find(([px, pz]) => reachable(sim, v, b, px, pz)) || null;
}

// No trade good passes TRADE_CAP. Meat, grain or honey above it goes straight into the food store, so none piles up
// while the village is short; other goods above it are dropped.
const TRADE_GOODS = new Set(['meat', 'grain', 'hides', 'wool', 'leather', 'cloth', 'ale', 'honey']);
const EDIBLE = new Set(['meat', 'grain', 'honey']);
function spill(sim, res) {
  if (!TRADE_GOODS.has(res) || sim.res[res] <= TRADE_CAP) return;
  if (EDIBLE.has(res)) sim.res.food += sim.res[res] - TRADE_CAP;
  sim.res[res] = TRADE_CAP;
}

function dropAt(sim, v, b, res, n) {
  const [dx, dz] = sim.doorOf(b);
  return [go(dx, dz), doit(() => { sim.res[res] += n; spill(sim, res); v.load = null; v.carry = null; })];
}

function woodcutterTask(sim, v, forBuilder = false) {
  if (!forBuilder && sim.res.logs >= 40) return null;
  const sink = sim.sinkOf('logs');
  const tr = sim.findTree(sink.x, sink.z);
  if (!tr) return null;
  tr.reservedBy = v.id;
  const a = Math.atan2(sink.x - tr.x, sink.z - tr.z) + (sim.rng() - 0.5);
  const sx = tr.x + Math.sin(a) * 1.3, sz = tr.z + Math.cos(a) * 1.3;
  const fall = a + Math.PI + (sim.rng() - 0.5) * 0.8; // falls away from the cutter
  const len = 7 * tr.scale;
  const mx = tr.x + Math.sin(fall) * len * 0.45, mz = tr.z + Math.cos(fall) * len * 0.45;
  const actions = [
    go(sx, sz),
    doit(() => tr.state === 'standing' || false),
    work(5.5, 'chop', 'axe', [tr.x, tr.z]),
    doit(() => { tr.state = 'falling'; tr.fallDir = fall; tr.stateT = sim.t; sim.felledTrees++; sim.markTree(tr); }),
    work(1.6, 'idle', 'axe', [mx, mz]),
    doit(() => { tr.state = 'log'; sim.markTree(tr); }),
    go(mx + Math.sin(fall + 1.57) * 0.9, mz + Math.cos(fall + 1.57) * 0.9),
    work(2.2, 'chop', 'axe', [mx, mz]),
    doit(() => { tr.state = 'gone'; tr.stump = true; tr.stumpAge = 0; tr.stumpX = tr.x; tr.stumpZ = tr.z; tr.reservedBy = 0; v.load = 'log'; v.carry = { res: 'logs', n: 2 }; sim.markTree(tr); }),
  ];
  if (sim.rng() < 0.6) {
    actions.push(work(1.4, 'kneel'));
    actions.push(doit(() => {
      tr.x += (sim.rng() - 0.5) * 2.2; tr.z += (sim.rng() - 0.5) * 2.2;
      tr.state = 'sapling'; tr.growth = 0.04; tr.rot = sim.rng() * 6.28; sim.markTree(tr);
    }));
  }
  actions.push(...dropAt(sim, v, sink, 'logs', 2));
  return task(actions, () => { if (tr.reservedBy === v.id) tr.reservedBy = 0; if (tr.state === 'falling' || tr.state === 'log') { tr.state = 'gone'; tr.stump = true; tr.stumpX = tr.x; tr.stumpZ = tr.z; sim.markTree(tr); } });
}

function quarryTask(sim, v, forBuilder = false) {
  if (!forBuilder && sim.res.stone >= 60) return null;
  let q = null, bd = Infinity;
  for (const qq of sim.quarries) {
    const d = Math.hypot(qq.x - v.x, qq.z - v.z);
    if (d < bd) { bd = d; q = qq; }
  }
  if (!q) return null;
  const sink = sim.sinkOf('stone');
  const a = Math.atan2(sink.x - q.x, sink.z - q.z) + (sim.rng() - 0.5) * 1.6;
  const sx = q.x + Math.sin(a) * 5.5, sz = q.z + Math.cos(a) * 5.5;
  const ore = !forBuilder && sim.complete('smithy') && sim.res.iron < 4 && sim.rng() < 0.5;
  return task([
    go(sx, sz),
    work(6, 'pick', 'pick', [q.x, q.z]),
    doit(() => { v.load = ore ? 'ore' : 'stone'; v.carry = ore ? { res: 'iron', n: 1 } : { res: 'stone', n: 2 }; }),
    ...dropAt(sim, v, sink, ore ? 'iron' : 'stone', ore ? 1 : 2),
  ]);
}

function sawPoint(sim, b) { return sim.toWorld(b, b.w * 0.15, b.d / 2 + 0.6); }

function sawyerTask(sim, v, forBuilder = false) {
  const b = sim.complete('sawmill') || sim.complete('sawpit');
  if (!b) return null;
  if (!forBuilder && sim.res.planks >= 60) return null;
  if (sim.res.logs < 1) return forBuilder ? woodcutterTask(sim, v, true) : woodcutterTask(sim, v);
  // a saw boxed in by later buildings is left idle until a path opens (rechecked daily)
  const spot = workSpot(sim, v, b, ...sawPoint(sim, b));
  if (!spot) return null;
  sim.res.logs -= 1;
  const [px, pz] = spot;
  let done = false;
  return task([
    go(px, pz),
    work(4.5, 'saw', 'saw', [b.x, b.z], (dt) => { b.active = 1; void dt; }),
    doit(() => { done = true; sim.res.planks += 2; }),
  ], () => { if (!done) sim.res.logs += 1; });
}

function smithTask(sim, v) {
  const b = sim.complete('smithy');
  if (!b) return null;
  const [ax, az] = sim.toWorld(b, b.w * 0.18, b.d / 2 - 0.6);
  if (sim.res.iron < 1 || sim.res.tools >= 24) return task([go(ax, az), work(5, 'idle', null, [b.x, b.z], () => { b.active = Math.max(b.active, 0.5); })]);
  sim.res.iron -= 1;
  let done = false;
  return task([
    go(ax, az),
    work(7, 'hammer', 'hammer', sim.toWorld(b, b.w * 0.18, 0), () => { b.active = 1; }),
    doit(() => { done = true; sim.res.tools += 1; }),
  ], () => { if (!done) sim.res.iron += 1; });
}

function fisherTask(sim, v) {
  const docks = sim.completeAll('dock');
  for (const d of docks) {
    const boat = sim.boats.find((b) => b.dock === d.id && (!b.user || b.user === v.id));
    if (!boat) continue;
    const tgt = waterTarget(sim, d);
    if (!tgt) return null;
    boat.user = v.id;
    const [ex, ez] = d.pierEnd;
    const [sx, sz] = sim.toWorld(d, d.w * 0.3, -d.d / 2 - 0.6);
    const home = boat.home;
    return task([
      go(sx, sz),
      walk(ex, ez),
      doit(() => { v.inBoat = boat.id; v.x = boat.x; v.z = boat.z; }),
      { k: 'boat', boat, x: tgt[0], z: tgt[1] },
      work(7 + sim.rng() * 5, 'fish', 'rod', null, () => { boat.rowing = false; }),
      { k: 'boat', boat, x: home[0], z: home[1] },
      doit(() => { disembark(sim, v); boat.rowing = false; v.load = 'fish'; v.carry = { res: 'food', n: 5 }; }),
      walk(sx, sz),
      ...dropAt(sim, v, sim.sinkOf('food'), 'food', 5),
      doit(() => { if (boat.user === v.id) boat.user = 0; }),
    ], () => { if (boat.user === v.id) boat.user = 0; boat.x = home[0]; boat.z = home[1]; boat.rowing = false; });
  }
  return null;
}

function disembark(sim, v) {
  const boat = sim.boats.find((b) => b.id === v.inBoat);
  v.inBoat = 0;
  const d = boat && sim.byId(boat.dock);
  if (d) { v.x = d.pierEnd[0]; v.z = d.pierEnd[1]; }
}

function waterTarget(sim, d) {
  const T = sim.terrain;
  const [mx, mz] = d.moor;
  for (let i = 0; i < 30; i++) {
    const a = d.rot + Math.PI + (sim.rng() - 0.5) * 2.6, r = 18 + sim.rng() * 45;
    const x = mx + Math.sin(a) * r, z = mz + Math.cos(a) * r;
    let ok = true;
    for (let s = 2; s <= r + 3; s += 2) {
      const k = T.cellOf(mx + Math.sin(a) * s, mz + Math.cos(a) * s);
      if (k < 0 || T.water[k] !== WATER_DEEP || T.cellH[k] > -0.7 || T.waterDist[k] > 0 && false) { ok = false; break; }
    }
    if (ok) return [x, z];
  }
  return null;
}

function hunterTask(sim, v) {
  let best = null, bd = Infinity;
  for (const d of sim.deer) {
    if (d.state !== 'alive') continue;
    const dd = Math.hypot(d.x - v.x, d.z - v.z);
    if (dd < bd && Math.hypot(d.x - sim.center.x, d.z - sim.center.z) < 190) { bd = dd; best = d; }
  }
  if (!best || sim.res.food > 120) return null;
  const deer = best;
  const butcher = sim.complete('butcher'); // the carcass goes to the butcher once there is one
  const a = Math.atan2(v.x - deer.x, v.z - deer.z);
  const sx = deer.x + Math.sin(a) * 11, sz = deer.z + Math.cos(a) * 11;
  let hit = false;
  return task([
    go(sx, sz),
    work(1.8, 'aim', 'bow', [deer.x, deer.z], () => { v.aimAt = [deer.x, deer.z]; }),
    doit(() => {
      if (deer.state !== 'alive' || Math.hypot(deer.x - v.x, deer.z - v.z) > 30) return false;
      deer.state = 'dead'; deer.deadT = sim.t; hit = true; v.arrowT = sim.t;
    }),
    go(deer.x + 0.8, deer.z + 0.8),
    work(1.6, 'kneel', null, [deer.x, deer.z]),
    doit(() => { deer.state = 'gone'; deer.respawn = sim.t + SEASON * 0.7; v.load = 'carcass'; v.carry = { res: 'food', n: 7 }; }),
    ...(butcher ? [...dropAt(sim, v, butcher, 'meat', 7), doit(() => { sim.res.hides = Math.min(TRADE_CAP, sim.res.hides + 1); })] : dropAt(sim, v, sim.sinkOf('food'), 'food', 7)),
  ], () => {
    if (v.load === 'carcass') sim.res.food += 7; // dropped on the way: eaten, not cut
    if (hit && deer.state === 'dead') { deer.state = 'gone'; deer.respawn = sim.t + SEASON * 0.5; }
  });
}

// Start and end of the furrow for row (n rows side by side in one pass), alternating direction pass by pass.
function fieldRowPoints(sim, f, row, n = 1) {
  const lx = -f.w / 2 + (row + n / 2) * (f.w / f.rows);
  const up = Math.floor(row / n) % 2 === 0;
  const a = sim.toWorld(f, lx, up ? -f.d / 2 + 0.6 : f.d / 2 - 0.6);
  const b = sim.toWorld(f, lx, up ? f.d / 2 - 0.6 : -f.d / 2 + 0.6);
  return [a, b];
}

function farmerTask(sim, v) {
  const s = sim.seasonIndex();
  const fields = sim.fields.filter((f) => f.live);
  if (!fields.length) return null;
  let f = null, op = null;
  const sowSeason = s === 0 || (s === 1 && sim.seasonFrac() < 0.6);
  const ripe = fields.find((ff) => ff.state === 'ripe' && (!ff.busy || ff.busy === v.id));
  if (ripe) { f = ripe; op = 'harvest'; }
  for (const ff of f ? [] : fields) {
    if (ff.busy && ff.busy !== v.id) continue;
    if ((sowSeason || s === 2) && (ff.state === 'grass' || ff.state === 'stubble')) { f = ff; op = 'plow'; break; }
    if (sowSeason && ff.state === 'plowed') { f = ff; op = 'sow'; break; }
    if (ff.state === 'ripe') { f = ff; op = 'harvest'; break; }
  }
  if (!f) {
    if (s === 1) {
      const ff = fields[Math.floor(sim.rng() * fields.length)];
      const [x, z] = sim.toWorld(ff, (sim.rng() - 0.5) * ff.w * 0.8, (sim.rng() - 0.5) * ff.d * 0.8);
      return task([go(x, z), work(5, 'hoe', 'hoe')]);
    }
    return null;
  }
  const ox = op === 'plow' && sim.livestock.find((a) => a.kind === 'ox' && !a.rider);
  if (ox) return oxPlowTask(sim, v, ox, f);
  f.busy = v.id;
  const anim = { plow: 'hoe', sow: 'sow', harvest: 'harvest' }[op];
  const tool = { plow: 'hoe', sow: null, harvest: 'scythe' }[op];
  const actions = [];
  const rows = [f.row, f.row + 1, f.row + 2].filter((r) => r < f.rows);
  const [p0] = fieldRowPoints(sim, f, rows[0]);
  actions.push(go(p0[0], p0[1]));
  for (const r of rows) {
    const [a, b] = fieldRowPoints(sim, f, r);
    actions.push(walk(a[0], a[1]));
    actions.push({ k: 'walk', x: b[0], z: b[1], anim, speed: 0.85 });
    actions.push(doit(() => { void tool; }));
  }
  const total = 36 * (sim.complete('mill') ? 1.5 : 1);
  actions.push(doit(() => {
    f.row += rows.length;
    f.progress = f.row / f.rows;
    if (f.row >= f.rows) {
      f.row = 0; f.progress = 0;
      f.state = op === 'plow' ? 'plowed' : op === 'sow' ? 'sown' : 'stubble';
      if (op === 'sow') f.growth = 0;
    }
    f.busy = 0;
    if (op === 'harvest') { v.load = 'sack'; v.carry = { res: 'food', n: (total * rows.length) / f.rows }; }
  }));
  if (op === 'harvest') {
    const barn = sim.byId(f.farm) || sim.stockpile;
    const crop = (total * rows.length) / f.rows;
    const grain = sim.complete('bakery') ? crop / 2 : 0; // half the harvest is kept as grain for the baker
    actions.push(...dropAt(sim, v, barn, 'food', crop - grain), doit(() => { sim.res.grain += grain; spill(sim, 'grain'); }));
  }
  const t = task(actions, () => { if (f.busy === v.id) f.busy = 0; });
  t.tool = tool;
  return t;
}

// Fetch an ox from the byre and plough every field of this farm still in grass or stubble, two rows a pass, then
// take the ox home. One fetch serves the whole farm, so the walk to the byre is paid once.
function oxPlowTask(sim, v, ox, f0) {
  const byre = sim.byId(ox.yard);
  const fields = [f0, ...sim.fields.filter((f) => f !== f0 && f.live && f.farm === f0.farm && !f.busy && (f.state === 'grass' || f.state === 'stubble'))];
  book(v, ox);
  const actions = [...fetchAnimal(sim, byre, ox, 'plow')];
  for (const f of fields) {
    f.busy = v.id;
    actions.push(go(...fieldRowPoints(sim, f, f.row, Math.min(OX_ROWS, f.rows - f.row))[0]));
    for (let r = f.row; r < f.rows; r += OX_ROWS) {
      const n = Math.min(OX_ROWS, f.rows - r);
      const [a, b] = fieldRowPoints(sim, f, r, n);
      actions.push(walk(a[0], a[1]), { k: 'walk', x: b[0], z: b[1], anim: 'plow', speed: PLOW_SPEED });
      actions.push(doit(() => {
        f.row = r + n;
        f.progress = f.row / f.rows;
        if (f.row >= f.rows) { f.row = 0; f.progress = 0; f.state = 'plowed'; f.busy = 0; }
      }));
    }
  }
  return task([...actions, ...returnAnimal(sim, v, byre)], () => { for (const f of fields) if (f.busy === v.id) f.busy = 0; });
}

function shepherdTask(sim, v) {
  const pens = sim.completeAll('pen');
  if (!pens.length) return null;
  const pen = pens[Math.floor(sim.rng() * pens.length)];
  const [gx, gz] = sim.doorOf(pen);
  const pts = [];
  for (let i = 0; i < 3; i++) pts.push(sim.toWorld(pen, (sim.rng() - 0.5) * pen.w * 0.7, (sim.rng() - 0.5) * pen.d * 0.7));
  return task([
    go(gx, gz),
    ...pts.flatMap((p) => [{ k: 'walk', x: p[0], z: p[1], anim: 'walk', speed: 0.5 }, work(2.5, 'tend', 'staff')]),
    walk(gx, gz),
    doit(() => { sim.res.food += 0.35 * (pen.herd || 0); if (sim.complete('weaver')) sim.res.wool = Math.min(TRADE_CAP, sim.res.wool + 0.2 * (pen.herd || 0)); }),
  ]);
}

// Once a day per building: eggs from the coop, milk at the byre, honey from the hives (none in winter).
// Honey is kept for the brewer once the brewery stands; everything else goes into the food store at the gate.
function herderTask(sim, v) {
  const day = sim.dayIndex(), winter = sim.seasonIndex() === 3;
  // a door walled in by later buildings is skipped for the day (it used to be booked, failed and retried all day)
  const b = sim.buildings.find((x) => x.stage === 5 && YIELD[x.model] && x.yieldDay !== day && !(winter && x.model === 'hives') && reachable(sim, v, x, ...sim.doorOf(x)));
  if (!b) return null;
  b.yieldDay = day; // booked, so a second herder takes the next building
  const y = YIELD[b.model];
  const [gx, gz] = sim.doorOf(b);
  // inside an enclosure: kneel by one of its animals; at the hives: tend them from the front
  const beast = y.perHead && sim.livestock.find((s) => s.yard === b.id && s.kind === HERDS[b.model].kind);
  const at = beast ? [beast.x, beast.z] : [b.x, b.z];
  let done = false;
  return task([
    go(gx, gz),
    ...(beast ? [walk(...sim.toWorld(b, (sim.rng() - 0.5) * b.w * 0.5, (sim.rng() - 0.5) * b.d * 0.5))] : []),
    work(4, beast ? 'kneel' : 'tend', null, at),
    ...(beast ? [walk(gx, gz)] : []),
    doit(() => {
      done = true;
      if (b.model === 'hives' && sim.seasonIndex() === 3) return; // booked in autumn, but the bees have shut in for winter
      const n = y.n * (y.perHead ? b.herd || 0 : 1);
      sim.made[y.prod] = (sim.made[y.prod] || 0) + n;
      if (y.prod === 'honey' && sim.complete('brewery')) { sim.res.honey += n; spill(sim, 'honey'); } else sim.res.food += n;
    }),
  ], () => { if (!done) b.yieldDay = -1; });
}

// only: restrict to these projects (a couple on its own house); they deliver and build but leave gathering to others.
function builderTask(sim, v, only = null) {
  // oldest project first, but houses jump the queue while beds run short
  const first = sim.housingShort() ? 'house' : null;
  const projects = (only || sim.buildings.filter((b) => b.stage < 5)).sort((a, b) => (b.type === first) - (a.type === first) || a.id - b.id);
  // deliveries to every project come first, so a new project gets its materials while older sites fill their crews
  const gather = new Map(); // project -> raw material it lacks that a builder can fetch himself
  for (const b of projects) {
    for (const [res, n] of sim.stageNeeds(b)) {
      const missing = n - (b.delivered[res] || 0) - (b.inTransit[res] || 0);
      if (missing <= 0) continue;
      if (sim.res[res] < 1) {
        if (!gather.has(b) && (res === 'logs' || res === 'stone' || res === 'planks')) gather.set(b, res);
        continue; // tools / iron: wait for smith or merchant
      }
      const take = Math.min(2, missing, Math.floor(sim.res[res]));
      sim.res[res] -= take;
      b.inTransit[res] = (b.inTransit[res] || 0) + take;
      const src = sim.sinkOf(res);
      const [sx, sz] = sim.doorOf(src);
      const [wx, wz] = workPoint(sim, b);
      const load = { planks: 'planks', stone: 'stone', logs: 'log', tools: 'sack', leather: 'hides', cloth: 'cloth' }[res];
      v.carry = { res, n: take, to: b.id }; // booked now, so an abort before pickup gives it back
      return task([
        go(sx, sz),
        doit(() => { v.load = load; }),
        go(wx, wz),
        doit(() => {
          if (!sim.buildings.includes(b)) return false;
          b.inTransit[res] -= take;
          b.delivered[res] = (b.delivered[res] || 0) + take;
          v.load = null; v.carry = null;
        }),
      ]);
    }
  }
  // an unstaffed site gets its first worker before older sites fill up (houses still lead while beds run short)
  const crewOrder = projects.map((b, i) => [b, i + (b.crew.size ? projects.length : 0) - (b.type === first ? 2 * projects.length : 0)]).sort((a, c) => a[1] - c[1]);
  for (const [b] of crewOrder) {
    // a site short of raw material sends its builder to fetch it
    const res = !only && gather.get(b);
    const g = res === 'logs' ? woodcutterTask(sim, v, true)
      : res === 'stone' ? quarryTask(sim, v, true)
      : res === 'planks' ? sawyerTask(sim, v, true) || woodcutterTask(sim, v, true) : null;
    if (g) return g;
    if (sim.stageNeeds(b).some(([r, n]) => (b.delivered[r] || 0) < n)) continue;
    if (b.crew.size >= CREW_MAX) continue;
    const slot = crewSlot(sim, b, v);
    if (slot < 0) continue;
    b.crew.set(v.id, slot);
    const leave = () => { b.crew.delete(v.id); };
    const [wx, wz, fx, fz] = crewPoint(sim, b, slot);
    const stage = b.stage;
    const tool = stage === 0 ? 'pick' : 'hammer';
    // the step ends when the stage advances, so nobody works ahead of the next stage's materials
    const step = work(3.5, tool, tool, [fx, fz], (dt) => { if (b.stage !== stage) step.t = 0; else sim.addWork(b, dt); });
    return task([go(wx, wz), step, doit(leave)], leave);
  }
  return null;
}

// Nearest free crew slot the villager can reach (a returning builder keeps its spot), or -1.
function crewSlot(sim, b, v) {
  const taken = new Set(b.crew.values());
  const free = [];
  for (let i = 0; i < CREW_MAX; i++) {
    if (taken.has(i)) continue;
    const [x, z] = crewPoint(sim, b, i);
    free.push([Math.hypot(x - v.x, z - v.z), i, x, z]);
  }
  free.sort((a, c) => a[0] - c[0]);
  // an unreachable spot would fail the walk and be picked again every retry
  // a failed search costs a full map sweep, so a spot that failed is skipped for a while
  // shortcut: reachability is judged from whoever asked first; fine while the village is one connected area
  const bad = (b.badSlots ||= {});
  for (const [d, i, x, z] of free) {
    if (bad[i] > sim.t) continue;
    if (d < 0.6 || sim.findPath(v.x, v.z, x, z)) return i;
    bad[i] = sim.t + 20;
  }
  return -1;
}

// Fixed work spot for crew slot i, spread around the site, plus the point to face: [x, z, fx, fz].
export function crewPoint(sim, b, i) {
  if (b.ring) {
    const segs = b.ring.segs;
    const frac = Math.min(0.999, (b.stage + b.work / sim.workNeeded(b)) / 5);
    const n = segs.length;
    const s = segs[(Math.floor(frac * n) + i - (CREW_MAX >> 1) + n) % n];
    const dx = s.x - b.ring.cx, dz = s.z - b.ring.cz, L = Math.hypot(dx, dz) || 1;
    return [s.x - (dx / L) * 2, s.z - (dz / L) * 2, s.x, s.z];
  }
  if (b.type === 'bridge') {
    const [x, z] = sim.toWorld(b, ((i >> 1) - 2) * 0.7, (i % 2 ? 1 : -1) * (b.d / 2 + 0.5));
    return [x, z, b.x, b.z];
  }
  // evenly along the perimeter of the footprint grown by 1.2 on each side, starting at the front
  const W = b.w + 2.4, D = b.d + 2.4;
  let s = ((i + 0.5) / CREW_MAX) * 2 * (W + D), lx, lz;
  if (s < W) { lx = s - W / 2; lz = D / 2; }
  else if ((s -= W) < D) { lx = W / 2; lz = D / 2 - s; }
  else if ((s -= D) < W) { lx = W / 2 - s; lz = -D / 2; }
  else { lx = -W / 2; lz = s - W - D / 2; }
  const [x, z] = sim.toWorld(b, lx, lz);
  return [x, z, b.x, b.z];
}

function workPoint(sim, b) {
  if (b.ring) {
    const segs = b.ring.segs;
    const frac = Math.min(0.999, (b.stage + b.work / sim.workNeeded(b)) / 5);
    const s = segs[Math.floor(frac * segs.length)];
    const dx = s.x - b.ring.cx, dz = s.z - b.ring.cz, L = Math.hypot(dx, dz) || 1;
    return [s.x - (dx / L) * 2, s.z - (dz / L) * 2];
  }
  if (b.type === 'bridge') {
    const side = sim.rng() < 0.5 ? 1 : -1;
    return sim.toWorld(b, 0, side * (b.d / 2 + 0.5));
  }
  const side = Math.floor(sim.rng() * 4);
  const off = (sim.rng() - 0.5) * 0.8;
  const pts = [[off * b.w, b.d / 2 + 1.2], [off * b.w, -b.d / 2 - 1.2], [b.w / 2 + 1.2, off * b.d], [-b.w / 2 - 1.2, off * b.d]];
  return sim.toWorld(b, pts[side][0], pts[side][1]);
}

const JOBS = {
  builder: (s, v) => builderTask(s, v),
  woodcutter: (s, v) => mounted(s, v, woodcutterTask(s, v)),
  quarrier: (s, v) => mounted(s, v, quarryTask(s, v)),
  sawyer: (s, v) => sawyerTask(s, v),
  smith: smithTask,
  fisher: fisherTask,
  hunter: (s, v) => mounted(s, v, hunterTask(s, v)),
  farmer: farmerTask,
  shepherd: shepherdTask,
  herder: herderTask,
  butcher: butcherTask,
  baker: bakerTask,
  tanner: tannerTask,
  weaver: weaverTask,
  brewer: brewerTask,
  settler: (s, v) => builderTask(s, v) || woodcutterTask(s, v),
};

export { DEFS };
