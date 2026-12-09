// Rare village events: a comet, a giant turnip, pilgrims, a minstrel, a bee swarm, an escaped pig or cow, a wolf at
// the pen, the tax collector, a knight errant, a child lost in the forest, a fire, a robber, Robin Hood. At most one
// plays at a time; it pulls villagers off their work into event tasks, and sim.focus() tells the camera where to look.
// A caught robber outlives his event: he stands in the stocks (sim.pillory) for days while normal life goes on.
// Methods mixed into Village (sim.js), like family.js. Events roll their own dice (erng), never the main stream.
import { mulberry32, pick } from '../core/rng.js';
import { DAY, SEASON, HERDS, TRADE_CAP, stageOf } from './defs.js';
import { abortTask, runAction, go, walk, work, doit, task, away, WEDDING, FUNERAL } from './villagers.js';

// ---------- rarity: all in one place ----------
export const EVENT_GAP = SEASON * 2; // mean time from one event's end to the next
export const EVENT_MIN_GAP = SEASON; // never closer than this
const EVENT_MIN_POP = 15; // no random events in a smaller (and still fragile) village, nor while it goes hungry
const EVENT_RETRY = DAY * 0.1; // nothing can start now (too few, hungry, no kind fits here): look again this much later
const EVENT_WAIT = DAY * 2; // a chosen kind not started by then (a wedding day, hunger) is chosen again
const EDGE_R = 40; // visitors appear on the road this far from the centre (the map edge is a day's walk away)

const centre = (sim) => sim.complete('market') || sim.campfire;
const stage = (v) => stageOf(v.age);
const free = (sim, v) => v.visible && !v.hike && !away(v) && stage(v) !== 'baby';
const fits = (sim, K) => !K.ok || K.ok(sim);
const inHours = (sim, K) => { const f = sim.dayFrac(); return f > K.hours[0] && f < K.hours[1]; };
const near = (list, x, z) => list.sort((a, b) => Math.hypot(a.x - x, a.z - z) - Math.hypot(b.x - x, b.z - z));

// A spot r0..r1 from (x, z) on open ground (no building, no water), or (x, z) itself.
function spot(sim, x, z, r0, r1) {
  const T = sim.terrain;
  for (let i = 0; i < 8; i++) {
    const a = sim.erng() * Math.PI * 2, r = r0 + sim.erng() * (r1 - r0);
    const px = x + Math.sin(a) * r, pz = z + Math.cos(a) * r, k = T.cellOf(px, pz);
    if (k >= 0 && !sim.occ[k] && !T.water[k]) return [px, pz];
  }
  return [x, z];
}

// Where visitors come into view: on the road in from the map edge, EDGE_R from the centre.
function edgePoint(sim, c) {
  const e = sim.entry, p = sim.findPath(e.x, e.z, c.x, c.z);
  if (!p) return null;
  for (let i = p.length - 1; i >= 0; i--) if (Math.hypot(p[i][0] - c.x, p[i][1] - c.z) > EDGE_R) return p[i];
  return p[0];
}

// Straight-line steps toward (x, z), stopping at walls and water like tag. false when there or blocked.
// shortcut: no pathfinding, so a follower can stall behind a building; fine for a few metres behind a leader
function stepToward(sim, v, x, z, speed, dt) {
  const dx = x - v.x, dz = z - v.z, L = Math.hypot(dx, dz);
  if (L < 0.2) return false;
  const s = Math.min(L, speed * dt), nx = v.x + (dx / L) * s, nz = v.z + (dz / L) * s;
  const k = sim.terrain.cellOf(nx, nz);
  if (k < 0 || sim.occ[k] || sim.terrain.water[k]) return false;
  v.x = nx; v.z = nz; v.heading = Math.atan2(dx, dz);
  return true;
}

// A walker who is not a villager (monk, minstrel): drawn like one, never in population, jobs or food.
function visitor(sim, kind, x, z, extra) {
  const p = {
    id: sim.nextId++, kind, x, z, heading: 0, anim: 'idle', animT: 0, look: sim.erng(), speed: 2.2, age: 8, female: false,
    visible: true, task: null, wait: 0, load: null, tool: null, inBoat: 0, cell: -1, at: null, ...extra,
  };
  sim.visitors.push(p);
  return p;
}

// An animal the event brings (wolf, a visitor's horse): drawn with the livestock (e.beasts), never in it. Moves with
// the villagers' action executor (move), so it has their path fields.
function beast(sim, e, kind, x, z, extra) {
  const a = { id: sim.nextId++, kind, x, z, heading: 0, moving: false, young: false, out: null, speed: 2.2, path: null, pi: 0, cell: -1, mount: null, load: null, ...extra };
  (e.beasts ||= []).push(a);
  return a;
}
function move(sim, a, act, dt) {
  const r = runAction(sim, a, act, dt);
  a.moving = r === null;
  return r;
}

// Visitors walk through the event's phases: each gets its phase task, and says so (p.at) when it is done.
function allAt(sim, e) { return sim.visitors.every((p) => p.at === e.phase); }
function arrive(p, e) { return doit(() => { p.at = e.phase; }); }

// A loose animal (an escaped pig or cow, the knight's horse) zig-zags round (e.cx, e.cz) for CHASE_T while chasers
// run at it and dive past ('chase'); then it tires and stands, and the first chaser to reach it ('corner') leads it
// back ('lead') along e.back() until e.home. Animal and chasers follow paths (move / go), so buildings never trap
// them. Returns true once home.
function chase(sim, e, dt) {
  const a = e.beast;
  if (e.phase === 'chase') {
    e.jink -= dt;
    if (e.jink <= 0 || move(sim, a, e.act, dt) !== null) { // a new dash every second or two
      e.act = go(...spot(sim, e.cx, e.cz, 3, LOOSE_R));
      e.jink = 1 + sim.erng() * 2;
    }
    a.moving = true;
    for (const v of sim.villagers) {
      const g = v.ev === e.id && v.task?.event && v.task.actions[0];
      if (!g || g.k !== 'go') continue;
      if (Math.hypot(a.x - v.x, a.z - v.z) < DIVE_R) { e.dives++; e.fell.set(v.id, e.t); e.jink = 0; abortTask(sim, v); } // a dive, and it slips away
      else if (Math.hypot(a.x - g.x, a.z - g.z) > 3) abortTask(sim, v); // it has dashed off: after it again
    }
    if (e.t - e.phaseT > (e.chaseT ?? CHASE_T)) { a.moving = false; sim.setPhase(e, 'corner', true); }
  } else if (e.phase === 'corner') {
    a.moving = false;
    if (e.catcher) sim.setPhase(e, 'lead', true);
  } else if (e.phase === 'lead') {
    const v = sim.villager(e.catcher);
    if (!v || e.home) return true;
    a.x = v.x - Math.sin(v.heading) * 1.4; a.z = v.z - Math.cos(v.heading) * 1.4; a.heading = v.heading; // on a rope behind him
    a.moving = v.anim === 'walk';
    e.x = v.x; e.z = v.z;
    return false;
  }
  e.x = a.x; e.z = a.z;
  return false;
}
function chaseTask(sim, v, e) {
  const a = e.beast;
  if (e.phase === 'chase') {
    if (e.t - (e.fell.get(v.id) ?? -99) < DIVE_T) return task([work(DIVE_T, 'fall'), work(0.5, 'idle')]); // flat on his face
    return task([{ ...go(a.x, a.z), speed: 1.25, anim: 'run' }]);
  }
  if (e.phase === 'corner') return task([{ ...go(a.x, a.z), speed: 1.2, anim: 'run' }, doit(() => { e.catcher ||= v.id; }), work(DAY, 'idle')]);
  if (e.phase === 'lead' && v.id === e.catcher) return task([...e.back(v), doit(() => { e.home = true; })]);
  return null;
}
// A villager who may chase or fight off something: adult or teen, not away, not a baby (sleepers too: they wake).
const able = (v) => !v.hike && !away(v) && (stage(v) === 'adult' || stage(v) === 'teen');

// Each kind: hours (part of the day it may start in), ok (may it happen here: buildings, season; none = always), start (false = not here), tick (true = over), task (what a pulled-in villager
// does now; null = back to normal life), visit (a visitor's task for the phase), limit (hard end), view (camera).
const KINDS = {
  // Night only: the streak crosses the sky until dawn; villagers still outdoors gather in the centre and stare up.
  comet: {
    limit: DAY * 0.5,
    view: { dist: 30, pitch: 0.15 },
    hours: [0.79, 0.86],
    start(sim, e) {
      const c = centre(sim);
      Object.assign(e, { x: c.x, z: c.z, sky: sim.erng() * Math.PI * 2, len: (1.22 - sim.dayFrac()) * DAY, phase: 'sky' });
      e.look = e.sky;
      for (const v of sim.villagers) if (free(sim, v)) sim.pullIn(v, e, true);
    },
    tick: (sim, e) => e.t >= e.len,
    task(sim, v, e) {
      if (e.done.has(v.id) || e.t > e.len * 0.55) return null;
      const [x, z] = spot(sim, e.x, e.z, 2, 7);
      const far = [x + Math.sin(e.sky) * 50, z + Math.cos(e.sky) * 50];
      return task([go(x, z), work(e.len * 0.45, 'lookup', null, far), doit(() => { e.done.add(v.id); })]);
    },
    log: ['A comet blazes across the night sky! The villagers gather to stare.', 'The comet fades into the dawn.'],
  },

  // Summer or autumn: overnight one field grows a huge turnip. In the morning the farmer pulls and fails, calls for
  // help; a line forms behind him and they pull together until it pops out. Food for days.
  turnip: {
    limit: DAY * 1.5,
    view: { dist: 18, pitch: 0.5 },
    hours: [0.12, 0.3],
    ok: (sim) => { const s = sim.seasonIndex(); return (s === 1 || s === 2) && sim.fields.some((f) => f.live); },
    start(sim, e) {
      const f = pick(sim.erng, sim.fields.filter((ff) => ff.live));
      Object.assign(e, { field: f.id, x: f.x, z: f.z, dir: [Math.cos(f.rot), -Math.sin(f.rot)], grow: 0, crew: [], ready: new Set(), phase: 'grow' });
    },
    tick(sim, e) {
      const since = e.t - e.phaseT;
      if (e.phase === 'grow') {
        e.grow = Math.min(1, e.t / TURNIP_GROW);
        if (e.grow < 1 || sim.isNight()) return false; // found at daybreak, so the pulling is seen by day
        const farmer = near(sim.villagers.filter((v) => free(sim, v) && stage(v) === 'adult'), e.x, e.z).sort((a, b) => (b.job === 'farmer') - (a.job === 'farmer'))[0];
        if (!farmer) return true;
        sim.setPhase(e, 'farmer');
        e.crew.push(farmer.id);
        sim.pullIn(farmer, e);
      } else if (e.phase === 'farmer') {
        if (!e.called && since < DAY * 0.4) return false;
        sim.setPhase(e, 'line');
        const helpers = near(sim.villagers.filter((v) => free(sim, v) && !e.crew.includes(v.id) && stage(v) !== 'baby'), e.x, e.z).slice(0, TURNIP_CREW - 1);
        for (const v of helpers) { e.crew.push(v.id); sim.pullIn(v, e); }
      } else if (e.phase === 'line') {
        if (e.crew.every((id) => e.ready.has(id) || !sim.villager(id)) || since > DAY * 0.5) sim.setPhase(e, 'pull');
      } else if (e.phase === 'pull') {
        if (since < TURNIP_PULL) return false;
        sim.setPhase(e, 'cheer', true);
        sim.res.food += TURNIP_FOOD;
      } else if (e.phase === 'cheer') return since > 6;
      return false;
    },
    task(sim, v, e) {
      const i = e.crew.indexOf(v.id);
      if (i < 0) return null;
      const d = 1.3 + i * 0.85, sx = e.x + e.dir[0] * d, sz = e.z + e.dir[1] * d, face = [e.x, e.z];
      if (e.phase === 'farmer') return task([go(sx, sz), work(5, 'pull', null, face), work(2.5, 'wave'), doit(() => { e.called = true; })]);
      if (e.phase === 'line' || e.phase === 'pull') return task([go(sx, sz), doit(() => { e.ready.add(v.id); }), work(DAY, 'pull', null, face)]);
      if (e.phase === 'cheer') return task([work(5, 'dance')]);
      return null;
    },
    log: ['A turnip as big as a cart grows in the field!', 'Heave! The giant turnip is out, and the village eats well.'],
  },

  // 3-5 monks walk in along the road to the chapel (or the centre), pray with a few villagers, bless the fields
  // (they grow on faster) and walk out again.
  pilgrims: {
    limit: DAY * 2.2,
    view: { dist: 26, pitch: 0.55 },
    hours: [0.24, 0.32], // early, so they pray by daylight
    start(sim, e) {
      const c = centre(sim), edge = edgePoint(sim, c);
      if (!edge) return false;
      const n = 3 + Math.floor(sim.erng() * 3);
      Object.assign(e, { edge, chapel: (sim.complete('church') || sim.complete('chapel'))?.id || 0, x: edge[0], z: edge[1], phase: 'in' });
      // In a grown village the chapel and the fields lie far from the road in: the time limit is sized to this
      // village's route (in, to the fields, out) at a monk's pace, so a long walk is never cut off near the end.
      const [rx, rz] = KINDS.pilgrims.row(sim, e, 0, 1, 0), f = near(sim.fields.filter((ff) => ff.live), rx, rz)[0];
      const leg = (ax, az, bx, bz) => Math.hypot(ax - bx, az - bz) * ROUTE_BEND;
      const route = f ? leg(...edge, rx, rz) + leg(rx, rz, f.x, f.z) + leg(f.x, f.z, ...edge) : 2 * leg(...edge, rx, rz);
      e.limit = Math.max(KINDS.pilgrims.limit, route / MONK_SPEED + (n - 1) * 0.9 + PRAY_T + 8 + PILGRIM_SLACK);
      for (let i = 0; i < n; i++) visitor(sim, 'monk', edge[0] + (sim.erng() - 0.5) * 2, edge[1] + (sim.erng() - 0.5) * 2, { robe: true, dress: 0x5a4632, speed: MONK_SPEED, wait: i * 0.9 }); // in single file
    },
    tick(sim, e) {
      const lead = sim.visitors[0];
      if (lead) { e.x = lead.x; e.z = lead.z; }
      const [px, pz] = KINDS.pilgrims.face(sim, e);
      if (!e.folk && lead && Math.hypot(lead.x - px, lead.z - pz) < 30) { // a few villagers, elders first, come to pray with them
        const folk = near(sim.villagers.filter((v) => free(sim, v) && (stage(v) === 'adult' || stage(v) === 'elder')), px, pz);
        e.folk = [...folk.filter((v) => v.elder), ...folk.filter((v) => !v.elder)].slice(0, PRAY_FOLK).map((v) => v.id);
        for (const id of e.folk) sim.pullIn(sim.villager(id), e, true);
      }
      if (!allAt(sim, e)) return false;
      if (e.phase === 'in') sim.setPhase(e, 'pray');
      else if (e.phase === 'pray') sim.setPhase(e, sim.fields.some((f) => f.live) ? 'bless' : 'out');
      else if (e.phase === 'bless') {
        let grew = false;
        for (const f of sim.fields) if (f.live && (f.state === 'sown' || f.state === 'growing')) { f.growth = Math.min(1, f.growth + BLESS_GROWTH); grew = true; }
        if (!grew) sim.res.food += BLESS_FOOD;
        sim.setPhase(e, 'out');
      } else return true;
      return false;
    },
    // a row of monks before the chapel door, the villagers kneeling behind them
    row(sim, e, i, n, back) {
      const ch = sim.byId(e.chapel);
      const lx = (i - (n - 1) / 2) * 1.2;
      if (ch) return sim.toWorld(ch, lx, ch.d / 2 + 2.4 + back);
      const c = centre(sim);
      return [c.x + lx, c.z + 3 + back];
    },
    face(sim, e) { const ch = sim.byId(e.chapel) || centre(sim); return [ch.x, ch.z]; },
    visit(sim, p, e) {
      const K = KINDS.pilgrims, i = sim.visitors.indexOf(p), n = sim.visitors.length;
      if (e.phase === 'in') return task([go(...K.row(sim, e, i, n, 0)), arrive(p, e)]);
      if (e.phase === 'pray') return task([work(PRAY_T, 'pray', null, K.face(sim, e)), arrive(p, e)]);
      if (e.phase === 'bless') {
        const f = near(sim.fields.filter((ff) => ff.live), p.x, p.z)[0];
        if (!f) return task([arrive(p, e)]); // the field died since the prayer: nothing to bless
        const [x, z] = sim.toWorld(f, (i - (n - 1) / 2) * 2.4, 0);
        return task([go(x, z), work(8, 'bless', null, [f.x, f.z]), arrive(p, e)]);
      }
      return task([go(e.edge[0], e.edge[1]), arrive(p, e)]);
    },
    task(sim, v, e) {
      if ((e.phase !== 'in' && e.phase !== 'pray') || e.done.has(v.id)) return null;
      const K = KINDS.pilgrims;
      return task([go(...K.row(sim, e, e.folk.indexOf(v.id), PRAY_FOLK, 1.8)), work(PRAY_T + 6, 'pray', null, K.face(sim, e)), doit(() => { e.done.add(v.id); })]);
    },
    log: ['Pilgrims in grey robes come walking along the road.', 'The pilgrims have blessed the fields and go on their way.'],
  },

  // A minstrel with a lute walks in and plays in the centre; the children follow him and dance round him, a few
  // adults stop a while to listen; then he walks on.
  minstrel: {
    limit: DAY * 1.6,
    view: { dist: 20, pitch: 0.5 },
    hours: [0.24, 0.32],
    start(sim, e) {
      const c = centre(sim), edge = edgePoint(sim, c);
      if (!edge) return false;
      Object.assign(e, { edge, x: edge[0], z: edge[1], kids: [], phase: 'in' });
      visitor(sim, 'minstrel', edge[0], edge[1], { dress: 0xb8322a, load: 'lute' });
      for (const v of sim.villagers) if (free(sim, v) && stage(v) === 'child' && e.kids.length < MINSTREL_KIDS) { e.kids.push(v.id); sim.pullIn(v, e); }
    },
    tick(sim, e) {
      const m = sim.visitors[0];
      if (!m) return true;
      e.x = m.x; e.z = m.z;
      if (!allAt(sim, e)) return false;
      if (e.phase === 'in') {
        sim.setPhase(e, 'play', true);
        const c = centre(sim);
        const folk = near(sim.villagers.filter((v) => free(sim, v) && !v.ev && stage(v) === 'adult' && Math.hypot(v.x - c.x, v.z - c.z) < 70), c.x, c.z);
        for (const v of folk.slice(0, MINSTREL_LISTEN)) sim.pullIn(v, e, true);
      } else if (e.phase === 'play') sim.setPhase(e, 'out', true);
      else return true;
      return false;
    },
    visit(sim, p, e) {
      const c = centre(sim);
      if (e.phase === 'in') return task([go(...spot(sim, c.x, c.z, 0, 2)), arrive(p, e)]);
      if (e.phase === 'play') return task([work(PLAY_T, 'lute'), arrive(p, e)]);
      return task([go(e.edge[0], e.edge[1]), arrive(p, e)]);
    },
    task(sim, v, e) {
      const m = sim.visitors[0], i = e.kids.indexOf(v.id);
      if (!m || e.done.has(v.id)) return null;
      if (i < 0) { // a listener: stands a while facing him, then goes back to work
        if (e.phase !== 'play') return null;
        return task([go(...spot(sim, m.x, m.z, 4.5, 7)), work(8 + sim.erng() * 6, 'idle', null, [m.x, m.z]), doit(() => { e.done.add(v.id); })]);
      }
      if (e.phase === 'out' && e.t - e.phaseT > FOLLOW_OUT) return null;
      if (e.phase === 'play') { // a ring dance round him
        const step = work(PLAY_T, 'dance', null, null, (dt) => {
          const a = e.t * 0.3 + (i / e.kids.length) * Math.PI * 2;
          stepToward(sim, v, m.x + Math.sin(a) * 3, m.z + Math.cos(a) * 3, 1.6, dt);
        });
        return task([go(...spot(sim, m.x, m.z, 2.5, 3.5)), step]);
      }
      // follow a few steps behind him, in a little crowd
      const follow = work(DAY, 'idle', null, null, (dt) => {
        if (e.phase === 'out' && e.t - e.phaseT > FOLLOW_OUT) { follow.t = 0; return; }
        const back = 1.8 + (i % 3) * 0.8, side = ((i % 3) - 1) * 0.9 + (i > 2 ? 0.45 : 0);
        const hx = Math.sin(m.heading), hz = Math.cos(m.heading);
        if (stepToward(sim, v, m.x - hx * (back + (i > 2 ? 0.8 : 0)) + hz * side, m.z - hz * back - hx * side, v.speed * 1.15, dt)) v.anim = 'walk';
      });
      return task([go(...spot(sim, m.x, m.z, 1.5, 3)), follow]);
    },
    log: ['A minstrel with a lute comes along the road, and the children run to meet him.', 'The minstrel plays a last tune and walks on.'],
  },

  // Spring or summer, with hives: a swarm chases the villager nearest the hives, who runs for the water and jumps
  // in (or, with no water near, runs a long loop until they lose him); the swarm goes home.
  bees: {
    limit: DAY * 1.2,
    view: { dist: 20, pitch: 0.45 },
    hours: [0.26, 0.6],
    ok: (sim) => { const s = sim.seasonIndex(); return (s === 0 || s === 1) && !!sim.complete('hives'); },
    start(sim, e) {
      const h = sim.complete('hives');
      const v = near(sim.villagers.filter((o) => free(sim, o) && (stage(o) === 'adult' || stage(o) === 'teen')), h.x, h.z)[0];
      if (!v) return false;
      const d = Math.hypot(h.x - v.x, h.z - v.z), s = d < 25 ? 1 : 4 / d; // a far victim: the swarm is already on him
      const bx = v.x + (h.x - v.x) * s, bz = v.z + (h.z - v.z) * s;
      Object.assign(e, { victim: v.id, bx, bz, x: bx, z: bz, hives: h.id, phase: 'chase' });
      Object.assign(e, swimSpot(sim, v) || { route: 'loop' });
      sim.pullIn(v, e);
    },
    tick(sim, e, dt) {
      const v = sim.villager(e.victim), h = sim.byId(e.hives);
      let tx = e.bx, tz = e.bz, sp = SWARM_SPEED;
      if (e.phase === 'chase') {
        if (!v) sim.setPhase(e, 'home');
        else { tx = v.x; tz = v.z; if (e.swimming) sim.setPhase(e, 'swim'); else if (e.lost) sim.setPhase(e, 'home'); }
      } else if (e.phase === 'swim') {
        const a = e.t * 2;
        tx = e.swim[0] + Math.sin(a) * 2; tz = e.swim[1] + Math.cos(a) * 2; sp = 2;
        if (e.t - e.phaseT > SWIM_T * 0.8) sim.setPhase(e, 'home');
      } else if (h) {
        tx = h.x; tz = h.z;
        if (Math.hypot(e.bx - h.x, e.bz - h.z) < 1 && (!v || e.done.has(v.id))) return true;
      } else return true;
      const dx = tx - e.bx, dz = tz - e.bz, L = Math.hypot(dx, dz), s = Math.min(L, sp * dt);
      if (L > 0) { e.bx += (dx / L) * s; e.bz += (dz / L) * s; }
      e.x = e.bx; e.z = e.bz;
      return false;
    },
    task(sim, v, e) {
      if (v.id !== e.victim || e.done.has(v.id)) return null;
      const done = doit(() => { e.done.add(v.id); });
      if (e.route === 'loop') {
        if (e.lost) return task([work(3, 'wave'), done]);
        const c = centre(sim), a0 = Math.atan2(v.x - c.x, v.z - c.z);
        const legs = [1, 2, 3, 4].map((n) => ({ ...go(...spot(sim, c.x + Math.sin(a0 + n * 1.57) * LOOP_R, c.z + Math.cos(a0 + n * 1.57) * LOOP_R, 0, 4)), speed: FLEE, anim: 'run' }));
        return task([...legs, doit(() => { e.lost = true; }), work(3, 'wave'), done]);
      }
      if (!e.swimming) return task([{ ...go(...e.shore), speed: FLEE, anim: 'run' }, { ...walk(...e.swim), anim: 'run' }, doit(() => { e.swimming = true; }), work(SWIM_T, 'swim'), walk(...e.shore), work(2, 'wave'), done]);
      return task([work(2, 'swim'), walk(...e.shore), work(2, 'wave'), done]);
    },
    log: ['A swarm of bees! Someone runs for his life.', 'The bees settle back in their hives.'],
  },

  // By day, with a sty or byre: a pig or a cow breaks out and runs zig-zag through the village; villagers chase it,
  // dive and miss, and once it tires one catches it and leads it back into its yard. The herd count never changes.
  escape: {
    limit: DAY * 1.2,
    view: { dist: 20, pitch: 0.5 },
    hours: [0.26, 0.6],
    ok: (sim) => ['sty', 'byre'].some((m) => sim.complete(m)),
    start(sim, e) {
      const yards = ['sty', 'byre'].map((m) => sim.complete(m)).filter(Boolean);
      const runners = yards.flatMap((y) => sim.livestock.filter((a) => a.yard === y.id && a.kind === HERDS[y.model].kind && !a.young && !a.rider));
      if (!runners.length) return false;
      const a = pick(sim.erng, runners), yard = sim.byId(a.yard), c = centre(sim);
      [a.x, a.z] = sim.doorOf(yard); // out through the gate
      // booked by the event: animals.js and the butcher leave it be; path fields for move()
      Object.assign(a, { rider: e.id, out: 'loose', speed: LOOSE_SPEED, path: null, pi: 0, cell: -1 });
      Object.assign(e, { beast: a, yard: yard.id, cx: c.x, cz: c.z, x: a.x, z: a.z, act: go(a.x, a.z), jink: 0, dives: 0, fell: new Map(), catcher: 0, phase: 'chase' });
      // let go where the catcher stands, inside (it trails 1.4 m behind him, which can still be the gateway), and home
      // at once, or the lead would pull it back behind him for one more step
      e.back = (v) => [go(...sim.doorOf(yard)), walk(...yardIn(sim, yard)), doit(() => { [a.x, a.z] = [v.x, v.z]; letGo(a); e.home = true; })];
      const chasers = near(sim.villagers.filter((v) => free(sim, v) && able(v)), a.x, a.z).slice(0, CHASERS);
      for (const v of chasers) sim.pullIn(v, e);
      if (!chasers.length) { letGo(a, yard, sim); return false; }
    },
    tick: (sim, e, dt) => chase(sim, e, dt),
    task: (sim, v, e) => chaseTask(sim, v, e),
    // cut off early: the animal is back in its yard all the same
    end(sim, e) { if (e.beast.rider === e.id) letGo(e.beast, sim.byId(e.yard), sim); },
    log: [(e) => (e.beast.kind === 'pig' ? 'A pig has broken out of the sty!' : 'A cow has broken out of the byre!') + ' The villagers give chase.', 'The runaway is back where it belongs.'],
  },

  // At nightfall, with a sheep pen: a wolf slinks out of the forest to the pen (nights are short: it starts early so
  // the torches are out before dawn). A few villagers wake and come out
  // with torches; it bolts back into the trees. Now and then it gets a sheep first (never below the keep number).
  wolf: {
    limit: DAY * 1.2,
    view: { dist: 22, pitch: 0.5 },
    hours: [0.79, 0.85],
    ok: (sim) => !!sim.complete('pen'),
    start(sim, e) {
      const pen = sim.complete('pen'), T = sim.terrain;
      let lair = null;
      for (let i = 0; i < 40 && !lair; i++) {
        const ang = sim.erng() * Math.PI * 2, r = WOLF_R[0] + sim.erng() * (WOLF_R[1] - WOLF_R[0]);
        const x = pen.x + Math.sin(ang) * r, z = pen.z + Math.cos(ang) * r, k = T.cellOf(x, z);
        if (k >= 0 && T.forest[k] > 0.05 && !T.water[k] && !sim.occ[k] && sim.findPath(x, z, pen.x, pen.z)) lair = [x, z];
      }
      if (!lair) return false;
      const w = beast(sim, e, 'wolf', lair[0], lair[1], { speed: WOLF_SPEED });
      Object.assign(e, { pen: pen.id, lair, x: w.x, z: w.z, wolf: w, act: go(...spot(sim, pen.x, pen.z, Math.max(pen.w, pen.d) / 2 + 1, Math.max(pen.w, pen.d) / 2 + 3)), folk: [], torches: 0, phase: 'sneak' });
    },
    tick(sim, e, dt) {
      const w = e.wolf, pen = sim.byId(e.pen), since = e.t - e.phaseT;
      if (!pen) return true;
      if (e.phase !== 'gone') { e.x = w.x; e.z = w.z; }
      if (!e.folk.length && Math.hypot(w.x - pen.x, w.z - pen.z) < ALARM_R) { // the dogs bark: a few wake and come out
        e.folk = near(sim.villagers.filter((v) => able(v) && !v.inBoat && stage(v) === 'adult'), pen.x, pen.z).slice(0, DEFENDERS).map((v) => v.id);
        for (const id of e.folk) sim.pullIn(sim.villager(id), e);
      }
      if (e.phase === 'sneak') {
        const r = move(sim, w, e.act, dt);
        if (r === 'done' || r === 'fail') {
          sim.setPhase(e, 'lurk');
          const flock = sim.livestock.filter((a) => a.yard === pen.id && a.kind === 'sheep' && !a.rider);
          const lamb = flock.find((a) => a.young) || (flock.filter((a) => !a.young).length > 2 && flock[0]);
          if (lamb && pen.herd > HERDS.pen.keep && sim.erng() < WOLF_TAKE) { // a sheep taken, the herd never below its keep number
            sim.livestock.splice(sim.livestock.indexOf(lamb), 1);
            pen.herd--;
            e.took = true;
          }
        }
      } else if (e.phase === 'lurk') {
        w.moving = false;
        const close = e.folk.some((id) => { const v = sim.villager(id); return v && Math.hypot(v.x - w.x, v.z - w.z) < SCARE_R; });
        if (close || since > LURK_T) { sim.setPhase(e, 'flee', true); e.act = { ...go(...e.lair), speed: 2.4 }; }
      } else if (e.phase === 'flee') {
        const r = move(sim, w, e.act, dt);
        if (r === 'done' || r === 'fail') { sim.setPhase(e, 'gone'); e.beasts = []; }
      } else return e.folk.every((id) => e.done.has(id) || !sim.villager(id));
      return false;
    },
    task(sim, v, e) {
      if (e.done.has(v.id)) return null;
      const w = e.wolf, torch = doit(() => { v.tool = 'torch'; e.torches++; });
      const glare = (dt) => { v.heading = Math.atan2(w.x - v.x, w.z - v.z); void dt; };
      // out to the pen side the wolf makes for, torch up, facing it
      if (e.phase === 'sneak' || e.phase === 'lurk') return task([torch, { ...go(...spot(sim, e.act.x, e.act.z, 2.5, 4.5)), speed: 1.2, anim: 'run' }, work(DAY, 'wave', 'torch', null, glare)]);
      const after = work(FLEE_RUN, 'run', 'torch', null, (dt) => { stepToward(sim, v, w.x, w.z, v.speed * 1.1, dt); });
      return task([torch, after, work(3, 'wave', 'torch', null, glare), doit(() => { e.done.add(v.id); })]);
    },
    log: ['A wolf creeps out of the forest towards the sheep pen!', (e) => (e.took ? 'The wolf got away with a sheep.' : 'Torches drive the wolf back into the forest.')],
  },

  // Not in winter: the tax collector rides in to the centre. A few villagers hurry a hen or a sack home first; others
  // carry the levy to him (a few percent of food, grain and planks, none below a safe floor); he rides off.
  tax: {
    limit: DAY * 1.2,
    view: { dist: 22, pitch: 0.5 },
    hours: [0.26, 0.45],
    ok: (sim) => sim.seasonIndex() !== 3,
    start(sim, e) {
      const c = centre(sim), edge = edgePoint(sim, c);
      if (!edge) return false;
      const p = visitor(sim, 'taxman', edge[0], edge[1], { robe: true, dress: 0x2c3a5a });
      p.mount = beast(sim, e, 'horse', edge[0], edge[1], { out: 'ride' });
      Object.assign(e, { edge, x: edge[0], z: edge[1], levy: { food: 0, grain: 0, planks: 0 }, hide: [], pay: [], phase: 'in' });
      const coop = sim.complete('coop');
      const hiders = near(sim.villagers.filter((v) => free(sim, v) && stage(v) === 'adult' && sim.byId(v.home)), c.x, c.z).slice(0, HIDERS);
      for (const v of hiders) { e.hide.push(v.id); sim.pullIn(v, e); }
      e.src = (i) => (coop && i === 0 ? ['hen', coop] : ['sack', sim.sinkOf('food')]);
    },
    tick(sim, e) {
      const p = sim.visitors[0];
      if (!p) return true;
      e.x = p.x; e.z = p.z;
      if (!allAt(sim, e)) return false;
      if (e.phase === 'in') {
        const P = sim.villagers.length, floor = { food: P * 3, grain: 2, planks: 4 };
        for (const k in e.levy) {
          e.levy[k] = Math.max(0, Math.min(Math.ceil(sim.res[k] * TAX), Math.floor(sim.res[k] - floor[k])));
          sim.res[k] -= e.levy[k];
        }
        sim.addLog(`The tax collector takes ${e.levy.food} food, ${e.levy.grain} grain and ${e.levy.planks} planks.`);
        sim.setPhase(e, 'collect');
        const c = centre(sim);
        const payers = near(sim.villagers.filter((v) => free(sim, v) && stage(v) === 'adult' && !e.hide.includes(v.id)), c.x, c.z).slice(0, PAYERS);
        for (const v of payers) { e.pay.push(v.id); sim.pullIn(v, e, true); }
      } else if (e.phase === 'collect') sim.setPhase(e, 'out', true);
      else return true;
      return false;
    },
    visit(sim, p, e) {
      const c = centre(sim);
      if (e.phase === 'in') return task([go(...spot(sim, c.x, c.z, 1, 3)), arrive(p, e)]);
      if (e.phase === 'collect') return task([work(COLLECT_T, 'idle'), arrive(p, e)]);
      return task([go(e.edge[0], e.edge[1]), arrive(p, e)]);
    },
    task(sim, v, e) {
      if (e.done.has(v.id)) return null;
      const done = doit(() => { e.done.add(v.id); v.load = null; }), i = e.hide.indexOf(v.id);
      if (i >= 0) { // grab a hen or a sack and hurry it indoors before he sees it
        const [load, src] = e.src(i), home = sim.byId(v.home);
        if (!home || !src) return null;
        return task([{ ...go(...sim.doorOf(src)), speed: 1.15, anim: 'run' }, doit(() => { v.load = load; }), { ...go(...sim.doorOf(home)), speed: 1.15, anim: 'run' }, { k: 'hide', t: 6 }, done]);
      }
      const p = sim.visitors[0];
      if (!p || e.phase !== 'collect') return null;
      return task([go(...sim.doorOf(sim.sinkOf('food'))), doit(() => { v.load = 'sack'; }), go(...spot(sim, p.x, p.z, 1.5, 2.5)), work(2.5, 'talk', null, [p.x, p.z]), done]);
    },
    log: ['The tax collector rides into the village. Hide the hens!', 'The tax collector rides away with his levy.'],
  },

  // A knight errant rides in and stops in the centre; dismounted, his horse bolts. Villagers chase and catch it and
  // lead it back; he mounts, waves and rides on. Knight and horse are visitors, never counted anywhere.
  knight: {
    limit: DAY * 1.5,
    view: { dist: 22, pitch: 0.5 },
    hours: [0.26, 0.45],
    start(sim, e) {
      const c = centre(sim), edge = edgePoint(sim, c);
      if (!edge) return false;
      const p = visitor(sim, 'knight', edge[0], edge[1], { dress: 0xa8adb5 });
      p.mount = beast(sim, e, 'horse', edge[0], edge[1], { out: 'ride' });
      Object.assign(e, { edge, x: edge[0], z: edge[1], cx: c.x, cz: c.z, beast: p.mount, act: null, jink: 0, dives: 0, fell: new Map(), catcher: 0, phase: 'in' });
      e.back = () => [go(...spot(sim, p.x, p.z, 1.5, 2.5))];
    },
    tick(sim, e, dt) {
      const p = sim.visitors[0];
      if (!p) return true;
      if (e.phase === 'in') {
        e.x = p.x; e.z = p.z;
        if (!allAt(sim, e)) return false;
        p.mount = null; // he swings down, and it is off
        Object.assign(e.beast, { out: 'loose', speed: LOOSE_SPEED });
        e.act = go(p.x, p.z);
        sim.setPhase(e, 'chase');
        for (const v of near(sim.villagers.filter((o) => free(sim, o) && able(o)), p.x, p.z).slice(0, CHASERS)) sim.pullIn(v, e);
      } else if (e.phase === 'mount' || e.phase === 'out') {
        e.x = p.x; e.z = p.z;
        if (!allAt(sim, e)) return false;
        if (e.phase === 'out') return true;
        sim.setPhase(e, 'out');
      } else if (chase(sim, e, dt)) {
        p.mount = e.beast; e.beast.out = 'ride';
        sim.setPhase(e, 'mount', true);
      }
      return false;
    },
    visit(sim, p, e) {
      const c = centre(sim);
      if (e.phase === 'in') return task([go(...spot(sim, c.x, c.z, 0, 2)), arrive(p, e)]);
      if (e.phase === 'mount') return task([work(3, 'wave'), arrive(p, e)]);
      if (e.phase === 'out') return task([go(e.edge[0], e.edge[1]), arrive(p, e)]);
      return task([work(2.5, 'wave', null, [e.beast.x, e.beast.z]), work(1.5, 'idle')]); // waving after his horse
    },
    task(sim, v, e) {
      if (e.phase === 'mount') return v.id === e.catcher && !e.done.has(v.id) ? task([work(3, 'wave'), doit(() => { e.done.add(v.id); })]) : null;
      return chaseTask(sim, v, e);
    },
    log: ['A knight errant rides into the village.', 'The knight thanks the village and rides on.'],
  },

  // Afternoon: a child or teen wanders off into the forest. Missed a while later, the family raises the alarm and
  // the adults fan out through the trees (with torches once it is dark); the first to come near brings the child
  // home to the family. Nobody near by the search limit: the child finds the way home alone.
  lost: {
    limit: DAY * 2.5,
    view: { dist: 24, pitch: 0.55 },
    hours: [0.5, 0.7], // the search often runs on into the dusk
    ok: (sim) => sim.villagers.some((v) => stage(v) === 'child' || stage(v) === 'teen'),
    start(sim, e) {
      const kids = sim.villagers.filter((v) => free(sim, v) && (stage(v) === 'child' || stage(v) === 'teen'));
      if (!kids.length) return false;
      const v = pick(sim.erng, kids), home = sim.byId(v.home), c = centre(sim), [hx, hz] = home ? sim.doorOf(home) : [c.x, c.z], T = sim.terrain;
      let hide = null;
      for (let i = 0; i < 40 && !hide; i++) {
        const a = sim.erng() * Math.PI * 2, r = LOST_R[0] + sim.erng() * (LOST_R[1] - LOST_R[0]);
        const x = hx + Math.sin(a) * r, z = hz + Math.cos(a) * r, k = T.cellOf(x, z);
        if (k >= 0 && T.forest[k] > LOST_FOREST && !T.water[k] && !sim.occ[k] && sim.findPath(v.x, v.z, x, z)) hide = [x, z];
      }
      if (!hide) return false;
      Object.assign(e, { child: v.id, name: v.name, home: [hx, hz], hide, x: v.x, z: v.z, crew: [], family: [], fan: new Map(), legs: new Map(), finder: 0, far: 0, phase: 'wander' });
      sim.pullIn(v, e);
    },
    tick(sim, e) {
      const kid = sim.villager(e.child), since = e.t - e.phaseT;
      if (!kid) return true;
      e.far = Math.max(e.far, Math.hypot(kid.x - e.home[0], kid.z - e.home[1]));
      if (e.phase === 'wander' || e.phase === 'lost') {
        e.x = kid.x; e.z = kid.z;
        if (e.phase === 'wander') { if (e.there) sim.setPhase(e, 'lost'); return false; }
        if (since < ALARM_T) return false;
        sim.setPhase(e, 'search');
        sim.addLog(`${e.name} is missing! The whole village searches the forest.`, true);
        e.a0 = sim.erng() * Math.PI * 2; // where the fan starts: nobody knows which way the child went
        // adults, woken if need be (abortTask wakes a sleeper), nearest the child's home first
        e.crew = near(sim.villagers.filter((v) => able(v) && !v.inBoat && stage(v) === 'adult'), ...e.home).slice(0, SEARCHERS).map((v) => v.id);
        for (const id of e.crew) sim.pullIn(sim.villager(id), e);
      } else if (e.phase === 'search') {
        let best = null, bd = Infinity; // the camera stays with the searcher nearest the child
        for (const id of e.crew) {
          const v = sim.villager(id), d = v && v.ev === e.id ? Math.hypot(v.x - kid.x, v.z - kid.z) : Infinity;
          if (d < bd) { bd = d; best = v; }
        }
        if (best) { e.x = best.x; e.z = best.z; }
        if (best && bd < FIND_R) e.finder = best.id;
        if (!e.finder && since < SEARCH_T) return false;
        sim.setPhase(e, 'home', true); // the other searchers go back to their day
        if (e.finder) sim.addLog(`${best.name} has found ${e.name}!`);
        // the family waits at the door: parents, else the grown-ups of the house
        const house = sim.byId(kid.home);
        const kin = sim.villagers.filter((v) => v !== kid && v.id !== e.finder && stage(v) !== 'baby' && (kid.parents?.includes(v.id) || (house && v.home === house.id && stage(v) === 'adult')));
        e.family = kin.slice(0, 4).map((v) => v.id);
        for (const v of kin.slice(0, 4)) sim.pullIn(v, e);
      } else if (e.phase === 'home') {
        const lead = sim.villager(e.finder) || kid;
        e.x = lead.x; e.z = lead.z;
        if (e.back) sim.setPhase(e, 'reunion', true);
      } else return since > REUNION_T;
      return false;
    },
    task(sim, v, e) {
      if (e.done.has(v.id)) return null;
      const kid = v.id === e.child, [hx, hz] = e.home;
      if (e.phase === 'wander') return kid ? task([go(...e.hide), doit(() => { e.there = true; }), work(DAY, 'kneel')]) : null;
      if (e.phase === 'lost' || e.phase === 'search') {
        if (kid) return task([work(DAY, 'kneel')]); // sits under the trees, crying
        const i = e.crew.indexOf(v.id);
        return i < 0 ? null : searchTask(sim, v, e, i);
      }
      if (e.phase === 'home') {
        const finder = sim.villager(e.finder);
        if (kid) { // waits for the finder, then they walk home together
          const wait = work(DAY, 'kneel', null, null, () => { if (!finder || e.met) wait.t = 0; });
          return task([wait, go(...spot(sim, hx, hz, 0.5, 1.5)), doit(() => { e.back = true; }), work(DAY, 'idle')]);
        }
        if (v.id === e.finder) return task([go(e.hide[0] + 0.8, e.hide[1]), work(1.5, 'wave'), doit(() => { e.met = true; }), go(...spot(sim, hx, hz, 1, 2.5)), work(DAY, 'idle')]);
        if (e.family.includes(v.id)) return task([go(...spot(sim, hx, hz, 1.5, 3.5)), work(DAY, 'idle', null, [e.x, e.z])]);
        return null;
      }
      if (e.phase === 'reunion' && (kid || v.id === e.finder || e.family.includes(v.id))) return task([work(REUNION_T, kid ? 'wave' : 'dance'), doit(() => { e.done.add(v.id); })]);
      return null;
    },
    // cut off (a wedding, a funeral, the limit) before the child is back: it walks home rather than living on out there
    end(sim, e) {
      const kid = sim.villager(e.child);
      if (!kid || e.back) return;
      kid.task = task([go(...spot(sim, ...e.home, 0.5, 1.5))]);
      kid.wait = 0;
    },
    log: [(e) => `${e.name} wanders off towards the trees.`, (e) => (e.finder ? `${e.name} is home safe, and the family hugs the finder.` : `${e.name} finds the way home alone, to tears and hugs.`)],
  },

  // By day: one building catches fire. Flames and smoke grow with the fire's strength; villagers form a bucket line
  // from the well (or the nearest bank) to the door, and every bucket and the rain knock it down. Out before the burn
  // limit: the building stands and needs a repair (its roof stage built again). Not: it burns down to a ruin that is
  // rebuilt from the ground through the usual build, its residents put up elsewhere meanwhile. Fire never spreads.
  fire: {
    limit: DAY * 1.6,
    view: { dist: 26, pitch: 0.5 },
    hours: [0.28, 0.62],
    ok: (sim) => sim.buildings.some(burnable),
    start(sim, e) {
      const cands = sim.buildings.filter(burnable);
      if (!cands.length) return false;
      const b = pick(sim.erng, cands), [dx, dz] = sim.doorOf(b), src = waterNear(sim, dx, dz);
      const path = src && sim.findPath(src[0], src[1], dx, dz);
      if (!path) return false;
      const helpers = near(sim.villagers.filter((v) => free(sim, v) && able(v)), dx, dz);
      if (!helpers.length) return false;
      let len = 0;
      for (let i = 1; i < path.length; i++) len += Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]);
      const n = Math.min(helpers.length, LINE_MAX, Math.ceil(len / LINE_GAP) + 1);
      Object.assign(e, {
        b: b.id, x: b.x, z: b.z, src, str: FIRE_START, gap: len / Math.max(1, n - 1), spots: along(path, len, n), flow: 0, acc: 0,
        buckets: 0, ready: new Set(), crew: helpers.slice(0, n).map((v) => v.id), outcome: null, label: b.label.toLowerCase(), phase: 'burn',
      });
      b.fire = 'burning';
    },
    tick(sim, e, dt) {
      const b = sim.byId(e.b), since = e.t - e.phaseT;
      if (!b) return true;
      if (e.outcome) return since > AFTER_T;
      const wet = sim.weather.kind === 'rain' ? sim.weather.precip : 0;
      e.str = e.fierce ? FIRE_MAX : Math.min(FIRE_MAX, e.str + dt * (FIRE_GROW * (1 - wet) - RAIN_DOUSE * wet)); // fierce: no bucket or rain wins (tests, smoke)
      if (e.phase === 'burn' && since > FIRE_SPOT) { // smoke is seen: everyone runs for buckets
        sim.setPhase(e, 'line');
        for (const id of e.crew) sim.pullIn(sim.villager(id), e);
      } else if (e.phase === 'line' && (e.crew.every((id) => e.ready.has(id) || !sim.villager(id)) || since > LINE_T)) sim.setPhase(e, 'douse');
      else if (e.phase === 'douse') { // a bucket every few seconds, slower down a sparse line
        const every = BUCKET_T + e.gap * BUCKET_M;
        e.acc += dt;
        while (e.acc >= every) { e.acc -= every; e.buckets++; e.str -= BUCKET_HIT; }
        e.flow = e.acc / every;
      }
      if (e.str <= 0) { e.str = 0; douse(sim, e, b, 'saved'); } else if (e.t > BURN_LIMIT) douse(sim, e, b, 'lost');
      return false;
    },
    task(sim, v, e) {
      const i = e.crew.indexOf(v.id), b = sim.byId(e.b);
      if (i < 0 || !b || e.done.has(v.id)) return null;
      const done = doit(() => { e.done.add(v.id); });
      if (e.outcome === 'saved') return task([work(3, 'wave'), done]);
      if (e.outcome === 'lost') return task([work(4, 'idle', null, [b.x, b.z]), done]);
      if (e.phase !== 'line' && e.phase !== 'douse') return null;
      const n = e.crew.length, next = e.spots[i + 1] || [b.x, b.z];
      // the bucket goes hand to hand down the line, from the water to the one at the door who throws it
      const pass = work(DAY, 'pass', null, next, () => { v.load = Math.floor(e.flow * n) === i ? 'bucket' : null; });
      return task([{ ...go(...e.spots[i]), speed: 1.2, anim: 'run' }, doit(() => { e.ready.add(v.id); }), pass]);
    },
    end(sim, e) { const b = sim.byId(e.b); if (b && !e.outcome) douse(sim, e, b, 'saved'); }, // cut off: the rest put it out
    log: [(e) => `Fire! The ${e.label} is burning. Everyone runs for buckets.`, (e) => (e.outcome === 'lost' ? `The ${e.label} has burnt down. It must be built again.` : `The fire at the ${e.label} is out. It needs a new roof.`)],
  },

  // In the afternoon a hooded robber crouches at the forest edge until it is late enough to reach a shop counter (or
  // the food store) at nightfall, sneaks there and grabs a sack. Seen, he runs; villagers (woken if need be) chase
  // him with torches round the village square like a runaway animal, catch him and take the goods back, and lead him
  // to the stocks in the centre, all before dawn. The event ends there; he stays in the stocks for 2-3 days
  // (sim.pillory), passers-by throw mud at him, then he is let go and slinks back into the forest.
  robber: {
    limit: DAY * 1.2,
    view: { dist: 20, pitch: 0.5 },
    hours: [0.4, 0.6], // early enough for the walk from the trees: he waits there for his hour (e.leave)
    ok: (sim) => !sim.pillory,
    start(sim, e) {
      const shops = ['butcher', 'bakery'].map((m) => sim.complete(m)).filter((b) => b && b.stock >= 1);
      const target = shops.length ? pick(sim.erng, shops) : sim.sinkOf('food');
      if (!target) return false;
      const [dx, dz] = sim.doorOf(target), lair = forestSpot(sim, dx, dz, ROB_R[0], ROB_R[1]);
      if (!lair) return false;
      const p = visitor(sim, 'robber', lair[0], lair[1], { dress: 0x3b3833, hood: 0x1e1c1a, speed: ROB_SNEAK });
      const c = centre(sim), stocks = spot(sim, c.x, c.z, 4, 6);
      const path = sim.findPath(...lair, dx, dz);
      let len = 0;
      for (let i = 1; i < path.length; i++) len += Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]);
      const leave = ROB_AT - len / ROB_SNEAK / DAY; // off from the trees then: at the door at nightfall
      if (leave < sim.dayFrac()) return false; // too far to be there by dark
      // the chase runs round the stocks, so the walk there after the catch is short and all of it fits in one night
      Object.assign(e, { target: target.id, door: [dx, dz], lair, stocks, leave, x: p.x, z: p.z, beast: p, cx: stocks[0], cz: stocks[1], chaseT: ROB_CHASE, act: null, jink: 0, dives: 0, fell: new Map(), catcher: 0, loot: null, phase: 'lurk' });
      e.back = () => [go(stocks[0] + 1, stocks[1]), doit(() => { e.home = true; })]; // led to the stocks
    },
    tick(sim, e, dt) {
      const p = e.beast;
      if (e.phase === 'lurk') { // by the clock, so a walk that fails later never hands him the wait again
        e.x = p.x; e.z = p.z;
        if (sim.dayFrac() >= e.leave) { sim.setPhase(e, 'sneak'); p.task = null; }
        return false;
      }
      if (e.phase === 'sneak' || e.phase === 'steal') {
        e.x = p.x; e.z = p.z;
        if (!allAt(sim, e)) return false;
        if (e.phase === 'sneak') { sim.setPhase(e, 'steal'); return false; }
        sim.addLog('Thief! A robber runs off with a sack. The villagers give chase.', true);
        sim.setPhase(e, 'chase');
        Object.assign(p, { task: null, speed: ROB_RUN });
        e.act = go(p.x, p.z);
        const chasers = near(sim.villagers.filter((v) => able(v) && !v.inBoat && stage(v) === 'adult'), p.x, p.z).slice(0, CHASERS);
        for (const v of chasers) sim.pullIn(v, e); // woken if asleep, like the wolf's defenders
        return false;
      }
      if (e.phase === 'stocks') { e.x = e.stocks[0]; e.z = e.stocks[1]; return e.t - e.phaseT > STOCKS_SHOW; }
      if (e.phase === 'lead') giveBack(sim, e);
      if (chase(sim, e, dt)) { lock(sim, e); sim.setPhase(e, 'stocks', true); }
      return false;
    },
    visit(sim, p, e) {
      if (e.phase === 'lurk') return task([work(1, 'kneel', null, e.door)]);
      if (e.phase === 'sneak') return task([go(...e.door), arrive(p, e)]);
      if (e.phase === 'steal') return task([work(STEAL_T, 'kneel', null, e.door), doit(() => steal(sim, e)), arrive(p, e)]);
      return null; // the chase moves him
    },
    task(sim, v, e) {
      const t = chaseTask(sim, v, e);
      if (t && (sim.isNight() || sim.dayFrac() > 0.74)) t.actions.unshift(doit(() => { v.tool = 'torch'; }));
      return t;
    },
    // cut off early: after the theft (the time limit, a wedding) he is caught all the same, the goods go back and he
    // goes in the stocks; before it he has done nothing and slinks back into the forest
    end(sim, e) {
      if (sim.pillory?.id === e.id) return;
      if (e.loot) { giveBack(sim, e); lock(sim, e); } else slink(sim, e);
    },
    log: ['A hooded figure creeps out of the forest towards the village...', 'The robber is locked in the stocks in the centre.'],
  },

  // Not in winter, early: Robin Hood and his merry men walk out of the forest with sacks of gifts (food, grain, hides,
  // cloth). The village feasts with them round the fire in the centre: a ring dance, one of the men plays the lute.
  // After the feast the band walks back into the forest and is gone.
  robin: {
    limit: DAY * 1.6,
    view: { dist: 22, pitch: 0.5 },
    hours: [0.23, 0.3], // a long walk in: the feast falls in the late afternoon
    ok: (sim) => sim.seasonIndex() !== 3,
    start(sim, e) {
      const c = centre(sim), wood = forestSpot(sim, c.x, c.z, ...BAND_R);
      if (!wood) return false;
      const n = BAND[0] + Math.floor(sim.erng() * (BAND[1] - BAND[0] + 1));
      const at = (i) => [wood[0] + (sim.erng() - 0.5) * 2, wood[1] + (sim.erng() - 0.5) * 2, i * 0.7]; // in single file
      const [rx, rz] = at(0);
      visitor(sim, 'robin', rx, rz, { dress: 0x3f6b2a, hood: 0x2f5a22, tool: 'bow', speed: BAND_SPEED });
      for (let i = 1; i <= n; i++) {
        const [x, z, wait] = at(i);
        visitor(sim, 'merry', x, z, { dress: MERRY[i % MERRY.length], hood: i % 2 ? 0x4a5a2a : undefined, load: i === 1 ? 'lute' : 'sack', speed: BAND_SPEED, wait });
      }
      Object.assign(e, { wood, x: rx, z: rz, gifts: { ...GIFTS }, phase: 'in' });
    },
    tick(sim, e) {
      const lead = sim.visitors[0];
      if (!lead) return true;
      e.x = lead.x; e.z = lead.z;
      if (!allAt(sim, e)) return false;
      if (e.phase === 'in') {
        for (const k in e.gifts) { // trade goods only up to the store limit (the rest is left with the band)
          if (k !== 'food') e.gifts[k] = Math.max(0, Math.min(e.gifts[k], Math.floor(TRADE_CAP - sim.res[k])));
          sim.res[k] += e.gifts[k];
        }
        const given = Object.entries(e.gifts).filter(([, n]) => n > 0).map(([k, n]) => `${n} ${k}`);
        const list = given.length > 1 ? `${given.slice(0, -1).join(', ')} and ${given.at(-1)}` : given[0];
        sim.addLog(`Robin Hood gives the village ${list}. A feast!`);
        sim.setPhase(e, 'feast');
        const c = centre(sim);
        for (const v of sim.villagers) if (free(sim, v) && !v.ev && Math.hypot(v.x - c.x, v.z - c.z) < FEAST_R) sim.pullIn(v, e, true); // jobs finished first
      } else if (e.phase === 'feast') sim.setPhase(e, 'out', true);
      else return true;
      return false;
    },
    visit(sim, p, e) {
      const t = KINDS.robin.walk(sim, p, e);
      if (p.kind === 'robin') t.actions.unshift(doit(() => { p.tool = 'bow'; })); // he never puts his bow down
      return t;
    },
    walk(sim, p, e) {
      const c = centre(sim), i = sim.visitors.indexOf(p), n = sim.visitors.length;
      if (e.phase === 'in') return task([go(...spot(sim, c.x, c.z, 2, 3.5)), doit(() => { if (p.load === 'sack') p.load = null; }), arrive(p, e)]); // the sacks go on the pile
      if (e.phase === 'feast') {
        if (p.load === 'lute') return task([work(FEAST_T, 'lute', null, [c.x, c.z]), arrive(p, e)]);
        const step = work(FEAST_T, 'dance', p.kind === 'robin' ? 'bow' : null, null, (dt) => { // round the fire, in the villagers' ring
          const a = e.t * 0.25 + (i / n) * Math.PI * 2;
          stepToward(sim, p, c.x + Math.sin(a) * 3.2, c.z + Math.cos(a) * 3.2, 1.4, dt);
        });
        return task([step, arrive(p, e)]);
      }
      return task([go(...e.wood), arrive(p, e)]);
    },
    // the wedding feast's ring dance round the centre, a turn at a time, until the feast is over
    task(sim, v, e) {
      if (e.phase !== 'feast') return null;
      const c = centre(sim), a = sim.erng() * Math.PI * 2, r = 4.5 + sim.erng() * 3.5;
      return task([go(c.x + Math.cos(a) * r, c.z + Math.sin(a) * r), work(6 + sim.erng() * 4, 'dance', null, [c.x, c.z])]);
    },
    log: ['Robin Hood and his merry men come out of the forest, laden with gifts!', 'Robin Hood and his men wave farewell and vanish into the forest.'],
  },
};
const TURNIP_GROW = DAY * 0.2, TURNIP_PULL = 8, TURNIP_CREW = 6, TURNIP_FOOD = 30;
const PRAY_T = 12, PRAY_FOLK = 4, BLESS_GROWTH = 0.15, BLESS_FOOD = 6;
const PLAY_T = DAY * 0.35, MINSTREL_KIDS = 8, MINSTREL_LISTEN = 4, FOLLOW_OUT = 10;
const SWARM_SPEED = 3.6, FLEE = 1.7, SWIM_T = 6, LOOP_R = 24;
const CHASERS = 5, LOOSE_SPEED = 3.4, LOOSE_R = 22, CHASE_T = 18, DIVE_R = 1.3, DIVE_T = 1.6;
const WOLF_R = [20, 35], WOLF_SPEED = 1.8, ALARM_R = 18, DEFENDERS = 4, SCARE_R = 5, LURK_T = 14, FLEE_RUN = 4, WOLF_TAKE = 0.15;
const TAX = 0.05, HIDERS = 2, PAYERS = 3, COLLECT_T = DAY * 0.3;
const MONK_SPEED = 2, ROUTE_BEND = 1.4, PILGRIM_SLACK = 20; // paths run ~1.4x the straight line
const LOST_R = [35, 75], LOST_FOREST = 0.2, ALARM_T = 6, SEARCHERS = 8, FIND_R = 9, SEARCH_T = DAY * 0.8, REUNION_T = 5;
const FIRE_START = 0.3, FIRE_GROW = 0.01, FIRE_MAX = 1.5, RAIN_DOUSE = 0.03, BURN_LIMIT = DAY * 1.1, FIRE_SPOT = 3, AFTER_T = 5;
const LINE_MAX = 12, LINE_GAP = 2.5, LINE_T = 25, BUCKET_T = 0.8, BUCKET_M = 0.3, BUCKET_HIT = 0.05;
const ROB_R = [20, 50], ROB_AT = 0.8, ROB_SNEAK = 1.8, ROB_RUN = 3, ROB_CHASE = 8, STEAL_T = 3, ROB_SHOP = 4, ROB_STORE = 6, STOCKS_SHOW = 8;
const STOCKS_T = [DAY * 2, DAY * 3], MUD_R = 16, MUD_GAP = [4, 12], MUD_DIRT = 0.07, STOCKS_LOOK = 20;
const BAND = [4, 6], BAND_R = [25, 70], BAND_SPEED = 2.4, FEAST_T = DAY * 0.25, FEAST_R = 90;
const GIFTS = { food: 40, grain: 6, hides: 4, cloth: 3 }; // what Robin's sacks hold
const MERRY = [0x5a4a2a, 0x4a6a2a, 0x6a5a3a, 0x3a5a2a];
// What can burn: houses, homes and trades with walls and a roof. Not tents, the stockpile, the well (the water),
// walk-in yards (animals), docks (boats come with completion), the sawpit or sawmill (a burnt one could not saw the
// planks for its own rebuild), the hives, bridges or walls.
const FIRE_MODELS = new Set(['house', 'family', 'farm', 'smithy', 'chapel', 'mill', 'butcher', 'tannery', 'bakery', 'weaver', 'brewery', 'tavern', 'church', 'keep']);
const burnable = (b) => b.stage === 5 && FIRE_MODELS.has(b.model) && !b.extending && !b.fire;

// One searcher's next leg: a zig-zag through his own slice of the forest ring round the child's home, out and back
// across it, calling the child's name at each stop. Torches once dusk falls.
function searchTask(sim, v, e, i) {
  const n = e.crew.length, leg = e.legs.get(v.id) || 0, d = Math.hypot(e.hide[0] - e.home[0], e.hide[1] - e.home[1]);
  const a = e.a0 + (i / n) * Math.PI * 2 + (leg % 2 ? 0.6 : -0.6) * (Math.PI / n), r = d * SWEEP[leg % SWEEP.length];
  const [x, z] = spot(sim, e.home[0] + Math.sin(a) * r, e.home[1] + Math.cos(a) * r, 0, 3);
  if (!leg) e.fan.set(v.id, [x, z]);
  const lit = sim.dayFrac() > 0.74 || sim.dayFrac() < 0.25, next = () => e.legs.set(v.id, leg + 1);
  return task([...(lit ? [doit(() => { v.tool = 'torch'; })] : []), go(x, z), work(2.5, 'wave', lit ? 'torch' : null), doit(next)], next);
}
const SWEEP = [0.55, 0.85, 1.15, 1.45, 1.15, 0.85];

// The well's door or the nearest dry bank cell next to open water, whichever is nearer (x, z); null when neither.
function waterNear(sim, x, z) {
  const T = sim.terrain, well = sim.complete('well');
  let best = well ? sim.doorOf(well) : null, bd = best ? Math.hypot(best[0] - x, best[1] - z) : Infinity;
  for (let dz = -90; dz <= 90; dz += 2) for (let dx = -90; dx <= 90; dx += 2) {
    const px = x + dx, pz = z + dz, k = T.cellOf(px, pz), d = Math.hypot(dx, dz);
    if (d >= bd || k < 0 || T.water[k] || T.waterDist[k] !== 1 || sim.occ[k]) continue;
    bd = d; best = [px, pz];
  }
  return best;
}

// n points spread evenly along a path of length len (the first at its start, the last at its end).
function along(path, len, n) {
  const out = [];
  for (let j = 0; j < n; j++) {
    let s = n > 1 ? (len * j) / (n - 1) : len, i = 1;
    for (; i < path.length - 1; i++) {
      const L = Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]);
      if (s <= L) break;
      s -= L;
    }
    const [ax, az] = path[i - 1], [bx, bz] = path[i], L = Math.hypot(bx - ax, bz - az) || 1, f = Math.min(1, s / L);
    out.push([ax + (bx - ax) * f, az + (bz - az) * f]);
  }
  return out;
}

// The nearest open forest spot r0..r1 from (x, z) with a path to it (rings outward from a random angle), or null.
function forestSpot(sim, x, z, r0, r1) {
  const T = sim.terrain, a0 = sim.erng() * Math.PI * 2;
  for (let r = r0; r <= r1; r += 5) for (let i = 0; i < 12; i++) {
    const a = a0 + (i / 12) * Math.PI * 2, px = x + Math.sin(a) * r, pz = z + Math.cos(a) * r, k = T.cellOf(px, pz);
    if (k >= 0 && T.forest[k] > 0.05 && !T.water[k] && !sim.occ[k] && sim.findPath(px, pz, x, z)) return [px, pz];
  }
  return null;
}

// The robber grabs a sack: a few loaves or cuts off a shop counter, else a little food from the store. Bounded.
function steal(sim, e) {
  const b = sim.byId(e.target), shop = b && ['butcher', 'bakery'].includes(b.model) && b.stage === 5 && b.stock >= 1; // sold out since: the store
  const n = shop ? Math.min(ROB_SHOP, Math.floor(b.stock)) : Math.min(ROB_STORE, Math.max(0, Math.floor(sim.res.food)));
  if (shop) b.stock -= n; else sim.res.food -= n;
  e.loot = { n, from: shop ? b.id : 0, back: 0 };
  e.beast.load = 'sack';
}
// Caught: the goods go back where they came from (a shop since burnt down: into the store).
function giveBack(sim, e) {
  const L = e.loot;
  if (!L || L.back) return;
  const b = L.from && sim.byId(L.from);
  if (b && b.stage === 5) b.stock += L.n; else sim.res.food += L.n;
  L.back = L.n;
  e.beast.load = null;
}
// Into the stocks: out of the event's visitors into sim.pillory, which outlives the event (updatePillory).
function lock(sim, e) {
  const p = e.beast, [x, z] = e.stocks, c = centre(sim);
  sim.visitors = sim.visitors.filter((o) => o !== p);
  Object.assign(p, { x, z, task: null, wait: 0, load: null, anim: 'stocks', heading: Math.atan2(c.x - x, c.z - z) });
  sim.pillory = { id: e.id, p, x, z, rot: p.heading, lair: e.lair, until: sim.t + STOCKS_T[0] + sim.erng() * (STOCKS_T[1] - STOCKS_T[0]), dirt: 0, hits: 0, throws: [], mudT: sim.t + MUD_GAP[1], look: 0, phase: 'locked' };
}
// Cut off before the theft: no stocks, he just walks back to the trees (sim.pillory with no stocks up).
function slink(sim, e) {
  const p = e.beast;
  Object.assign(p, { speed: ROB_SNEAK, load: null, wait: 0, task: task([go(...e.lair)]) });
  sim.pillory = { id: e.id, p, lair: e.lair, phase: 'free', look: 0 };
}
// Who may stop to throw mud: out and about, not in an event, not mid-job (the soft-pull rule), not a baby.
const passer = (sim, v) => free(sim, v) && !v.ev && !v.task?.onAbort && !v.carry && !v.mount && !v.inBoat && !v.task?.mud;

// Once per sim step while the stocks are up: now and then by day a passer-by stops, throws mud and goes on with his
// day (a plain task, never an event pull); at the end the robber is let go and walks back to the forest, then the
// stocks go. Never holds up the scheduler.
function updatePillory(sim, dt) {
  const s = sim.pillory, p = s.p;
  p.animT += dt;
  if (s.phase === 'free') {
    if (p.task) updateVisitor(sim, p, dt);
    if (!p.task) sim.pillory = null;
    return;
  }
  p.anim = 'stocks';
  s.throws = s.throws.filter((th) => sim.t - th.t < 1);
  if (sim.t >= s.until) {
    Object.assign(s, { phase: 'free', look: 0 });
    Object.assign(p, { speed: ROB_SNEAK, task: task([go(...s.lair)]) });
    sim.addLog('The robber is let out of the stocks and slinks off into the forest.');
    return;
  }
  if (sim.t < s.mudT) return;
  s.mudT = sim.t + 2; // nobody about: look again soon
  if (sim.isNight() || sim.gathering()) return;
  const by = sim.villagers.filter((v) => passer(sim, v) && Math.hypot(v.x - s.x, v.z - s.z) < MUD_R);
  if (!by.length) return;
  const v = pick(sim.erng, by), at = [s.x, s.z];
  s.mudT = sim.t + MUD_GAP[0] + sim.erng() * (MUD_GAP[1] - MUD_GAP[0]);
  abortTask(sim, v);
  v.wait = 0;
  const hit = doit(() => {
    if (sim.pillory !== s) return;
    s.dirt = Math.min(1, s.dirt + MUD_DIRT);
    s.hits++;
    s.throws.push({ x: v.x, z: v.z, t: sim.t });
    if (!s.look) s.look = sim.t + STOCKS_LOOK; // the first throw: the camera looks in a while
  });
  v.task = { ...task([go(...spot(sim, s.x, s.z, 3, 5)), work(0.8, 'idle', null, at), work(0.45, 'throw', null, at), hit, work(0.6, 'throw', null, at), work(1.5, 'wave', null, at)]), mud: true };
}

// The fire is out (saved: its roof stage is built again, a short builder job) or the building is lost (a ruin at
// stage 0, rebuilt through the usual build; residents put up elsewhere, a shop's counter stock carried out first).
function douse(sim, e, b, outcome) {
  e.outcome = outcome;
  if (outcome === 'saved') Object.assign(b, { stage: 4, work: 0, fire: 'repair' });
  else {
    b.evicted = [...b.occupants];
    for (const id of b.occupants) { const v = sim.villager(id); if (v) v.home = 0; }
    if (b.stock) { sim.res.food += b.stock; b.stock = 0; }
    Object.assign(b, { stage: 0, work: 0, delivered: {}, inTransit: {}, occupants: [], fire: 'ruin', rev: (b.rev || 0) + 1 });
    b.crew.clear();
    sim.rehouse();
  }
  sim.setPhase(e, outcome === 'saved' ? 'out' : 'ruin', true);
}

// A spot inside a yard (events roll erng, so not animals.js yardSpot) and an animal let go there.
function yardIn(sim, y) { return sim.toWorld(y, (sim.erng() - 0.5) * y.w * 0.6, (sim.erng() - 0.5) * y.d * 0.6); }
function letGo(a, yard, sim) {
  if (yard) [a.x, a.z] = yardIn(sim, yard);
  Object.assign(a, { rider: 0, out: null, tx: a.x, tz: a.z, moving: false, path: null });
}
export const EVENT_KINDS = Object.keys(KINDS);
export const EVENT_LIMIT = Object.fromEntries(Object.entries(KINDS).map(([k, K]) => [k, K.limit]));

// The nearest shore the villager can run to and the water a few steps out from it: { route, shore, swim } or null.
function swimSpot(sim, v) {
  const T = sim.terrain;
  let best = null, bd = Infinity;
  for (let dz = -90; dz <= 90; dz += 2) for (let dx = -90; dx <= 90; dx += 2) {
    const x = v.x + dx, z = v.z + dz, k = T.cellOf(x, z), d = Math.hypot(dx, dz);
    if (d >= bd || k < 0 || T.water[k] || T.waterDist[k] !== 1 || sim.occ[k] || sim.bridgeH[k] === sim.bridgeH[k]) continue;
    const [gx, gz] = sim.waterGrad(x, z), w = T.cellOf(x + gx * 2.4, z + gz * 2.4);
    if (w < 0 || !T.water[w] || sim.bridgeH[w] === sim.bridgeH[w]) continue;
    bd = d; best = { shore: [x, z], swim: [x + gx * 2.4, z + gz * 2.4] };
  }
  return best && sim.findPath(v.x, v.z, ...best.shore) ? { route: 'water', ...best } : null;
}

const say = (msg, e) => (typeof msg === 'function' ? msg(e) : msg);

export const EventLife = {
  initEvents() {
    this.erng = mulberry32(this.seed ^ 0x2545f491);
    this.event = null;
    this.lastEvent = null;
    this.visitors = [];
    this.pillory = null; // a caught robber in the stocks, then on his way out (outlives his event)
    this.eventKind = null; // chosen, waiting for its hours
    this.nextEventT = this.t + this.eventGap();
  },

  eventGap() { return EVENT_MIN_GAP - Math.log(1 - this.erng()) * (EVENT_GAP - EVENT_MIN_GAP); },

  // Starts an event of this kind now if it can happen here and now; false otherwise (also while another plays).
  startEvent(kind) {
    const K = KINDS[kind];
    if (this.event || !K || this.gathering() || !fits(this, K) || !inHours(this, K)) return false;
    const e = { id: this.nextId++, kind, phase: 'start', x: 0, z: 0, t: 0, phaseT: 0, done: new Set() };
    if (K.start(this, e) === false) { this.visitors = []; return false; }
    this.event = e;
    this.addLog(say(K.log[0], e), true);
    return true;
  },

  // Once per sim step: the running event, or a roll for the next one.
  updateEvent(dt) {
    if (this.pillory) updatePillory(this, dt);
    const e = this.event;
    if (!e) {
      if (this.t < this.nextEventT) return;
      // The kind is chosen first, among those that fit the village, then waits for its hours. Choosing among kinds
      // within their hours at the instant the timer fired let the earliest windows (turnip, wolf) starve the rest.
      let k = this.eventKind;
      if (!k || this.t > this.eventKindT || !fits(this, KINDS[k])) {
        const kinds = this.villagers.length >= EVENT_MIN_POP && !this.hunger ? EVENT_KINDS.filter((kk) => fits(this, KINDS[kk])) : [];
        if (!kinds.length) { this.eventKind = null; this.nextEventT = this.t + EVENT_RETRY; return; }
        k = this.eventKind = pick(this.erng, kinds);
        this.eventKindT = this.t + EVENT_WAIT;
      }
      if (!inHours(this, KINDS[k])) return;
      if (this.villagers.length < EVENT_MIN_POP || this.hunger || !this.startEvent(k)) this.nextEventT = this.t + EVENT_RETRY;
      else this.eventKind = null;
      return;
    }
    const g = this.gathering();
    if (g && this.dayFrac() > g.from) { e.cut = g.cut; this.endEvent(); return; }
    e.t += dt;
    const K = KINDS[e.kind];
    for (const p of this.visitors) {
      if (!p.task && p.at !== e.phase) p.task = K.visit(this, p, e);
      if (p.task) updateVisitor(this, p, dt);
      else { p.anim = 'idle'; p.animT += dt; }
    }
    if (K.tick(this, e, dt)) this.endEvent();
    else if (e.t > (e.limit ?? K.limit)) { e.timedOut = true; this.endEvent(); }
  },

  endEvent() {
    const e = this.event;
    for (const v of this.villagers) if (v.ev === e.id) {
      v.ev = 0;
      if (v.task?.event) abortTask(this, v);
      if (e.shore && this.terrain.water[this.terrain.cellOf(v.x, v.z)]) [v.x, v.z] = e.shore; // cut off mid-swim: out onto the bank
    }
    KINDS[e.kind].end?.(this, e);
    this.visitors = [];
    this.event = null;
    this.lastEvent = e;
    this.addLog(say(KINDS[e.kind].log[1], e));
    this.nextEventT = this.t + this.eventGap();
  },

  // Today's wedding feast or funeral, still to come or under way: { cut, from }, else null. No event starts then, and
  // one still running when it begins ends there (updateEvent), so nobody an event pulled misses it.
  gathering() {
    const d = this.dayIndex(), f = this.dayFrac(), w = this.wedding, fu = this.funeral;
    if (w && w.day === d && f < WEDDING[1]) return { cut: 'wedding', from: WEDDING[0] };
    if (fu && fu.day === d && f < FUNERAL[1]) return { cut: 'funeral', from: FUNERAL[0] };
    return null;
  },

  // Called by onComplete for a building mended after a fire: true after a repair (nothing new comes with it), false
  // for a ruin rebuilt (it completes as new); its residents move back in, unless they have a family house of their own.
  fireMended(b) {
    const was = b.fire;
    b.fire = null;
    if (was === 'repair') { this.addLog(`The ${b.label.toLowerCase()} is repaired.`); return true; }
    b.rev = (b.rev || 0) + 1; // drawn anew, no longer charred
    for (const id of b.evicted || []) {
      const v = this.villager(id);
      if (!v || v.home === b.id || (v.familyHome && v.familyHome !== b.id) || b.occupants.length >= this.capOf(b)) continue;
      const old = this.byId(v.home);
      if (old) old.occupants = old.occupants.filter((o) => o !== id);
      b.occupants.push(id);
      v.home = b.id;
    }
    b.evicted = null;
    return false;
  },

  // Into the event; planTask asks eventTask what he does there. soft (an audience): one at a job finishes it first,
  // only a walk or a chat is broken off; dropping a half-felled tree or a catch at every comet starved small villages.
  pullIn(v, e, soft = false) {
    v.ev = e.id;
    if (soft && (v.task?.onAbort || v.carry || v.mount || v.inBoat)) return;
    abortTask(this, v);
    v.wait = 0;
  },

  // Called by planTask for a villager in the event: his event task, or null to go back to normal life.
  eventTask(v) {
    const e = this.event;
    const t = e && e.id === v.ev && KINDS[e.kind].task(this, v, e);
    if (!t) return null;
    t.event = true;
    return t;
  },

  // retask: everyone in the event drops his current event task and asks for the new phase's one.
  setPhase(e, phase, retask = false) {
    e.phase = phase;
    e.phaseT = e.t;
    if (retask) for (const v of this.villagers) if (v.ev === e.id && v.task?.event) abortTask(this, v);
  },

  // Where the camera should look: the running event, else the wedding feast while it lasts.
  focus() {
    const e = this.event;
    if (e) return { key: `event${e.id}`, x: e.x, z: e.z, look: e.look, ...KINDS[e.kind].view };
    const s = this.pillory; // a short look at the robber in the stocks once the mud starts flying
    if (s && s.look > this.t) return { key: `stocks${s.id}`, x: s.x, z: s.z, dist: 13, pitch: 0.35 };
    const w = this.wedding, f = this.dayFrac();
    if (w && w.day === this.dayIndex() && f > WEDDING[0] && f < WEDDING[1]) {
      const c = centre(this);
      return { key: `wedding${w.day}`, x: c.x, z: c.z, dist: 24, pitch: 0.5 };
    }
    return null;
  },
};

// A visitor runs the villagers' action executor, but only on its event tasks (never planTask).
function updateVisitor(sim, p, dt) {
  p.animT += dt;
  if (p.wait > 0) { p.wait -= dt; p.anim = 'idle'; return; }
  const a = p.task.actions[p.task.i];
  if (!a) { p.task = null; return; }
  const r = runAction(sim, p, a, dt);
  if (r === 'done') p.task.i++;
  else if (r === 'fail') { p.task = null; p.wait = 1.5; }
}
