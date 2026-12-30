// Entry: renderer, camera, controls, main loop wiring sim -> views. Exposes window.__world.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { createSimulation } from './sim/sim.js';
import { SEASON, DAY, DEFS } from './sim/defs.js';
import { smoothstep, clamp } from './core/rng.js';
import { G } from './render/env.js';
import { HALF } from './world/terrain.js';
import { makeTextures } from './render/textures.js';
import { initMaterials, updateMaterials } from './render/kit.js';
import { SkyView } from './render/sky.js';
import { Look, ladder, judge, UNJUDGED } from './render/look.js';
import { TerrainView } from './render/terrain.js';
import { WaterView } from './render/water.js';
import { VegetationView } from './render/vegetation.js';
import { Effects } from './render/effects.js';
import { BuildingsView } from './render/buildings.js';
import { VillagersView, ageScale } from './render/villagers.js';
import { FieldsView } from './render/fields.js';
import { EventsView } from './render/events.js';
import { UI, cycle } from './ui/ui.js';
import { flyAt, flyTime, FLY_MARGIN } from './render/fly.js';
import { villagerTip, buildingTip, inRect } from './ui/tooltip.js';

const seed = (Math.random() * 2 ** 31) >>> 0;
const sim = createSimulation(seed);

const renderer = new THREE.WebGLRenderer({ powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.shadowMap.autoUpdate = false; // redrawn every 2nd frame in frame(): the shadow pass is about half the triangles
renderer.toneMapping = THREE.AgXToneMapping; // applied by Look's last pass
renderer.toneMappingExposure = 1.0;
document.getElementById('app').appendChild(renderer.domElement);

const scene = new THREE.Scene();
const air = new THREE.Scene(); // see-through things without depth (water, smoke, rain, glows), drawn over the hazed scene
const camera = new THREE.PerspectiveCamera(48, window.innerWidth / window.innerHeight, 0.5, 6000);

const tex = makeTextures();
initMaterials(tex);
const sky = new SkyView(scene, renderer, air);
const terrain = new TerrainView(scene, sim);
const water = new WaterView(air, terrain.heightTex);
const vegetation = new VegetationView(scene, sim);
const effects = new Effects(scene, tex, sim, renderer, air);
const buildings = new BuildingsView(scene, sim, effects, vegetation);
const villagers = new VillagersView(scene, sim);
const fields = new FieldsView(scene, sim);
const events = new EventsView(scene, sim, effects);
const look = new Look(renderer, scene, camera, air, sky.light);

// camera: on the land side of the camp, looking over it toward the water
const site = sim.site;
const controls = new OrbitControls(camera, renderer.domElement);
const ground = (x, z) => Math.max(sim.groundY(x, z), 0); // what the camera is kept above (frame())
// The pose framing a village at (x, z): { t: orbit target, p: camera position } as [x, y, z].
function framing(x, z) {
  const g = sim.waterGrad(x, z), y = sim.terrain.heightAt(x, z), px = x - g[0] * 48 + g[1] * 22, pz = z - g[1] * 48 - g[0] * 22;
  return { t: [x + g[0] * 6, y, z + g[1] * 6], p: [px, Math.max(y + 30, ground(px, pz) + FLY_MARGIN), pz] };
}
function startPose() {
  const { t, p } = framing(site.x, site.z);
  controls.target.set(...t);
  camera.position.set(...p);
}
startPose();
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.minDistance = 6;
controls.maxDistance = 420;
controls.maxPolarAngle = 1.47;
controls.screenSpacePanning = false;
controls.zoomSpeed = 1.2;
controls.update();

let speed = 1;
const ui = new UI(document.getElementById('ui'), (s) => setSpeed(s), (i) => {
  const p = flyTo(i);
  ui.update(sim);
  return p;
});
function setSpeed(s) {
  speed = s;
  ui.setSpeed(s);
}
window.addEventListener('keydown', (e) => {
  if (e.code === 'Space' && !e.target.closest?.('button')) { setSpeed(speed === 0 ? 1 : 0); e.preventDefault(); } // Space on a focused HUD button presses it
  if (e.key === 'Escape') { ui.openList(false); stopFollow(); }
  if (e.key === '1') setSpeed(1);
  if (e.key === '2') setSpeed(2);
  if (e.key === '3' || e.key === '5') setSpeed(5);
  if (e.key === 'f' || e.key === 'F') ui.toggleFullscreen();
  if ((e.key === '[' || e.key === ']') && sim.villages.length > 1) ui.select(cycle(ui.selected, sim.villages.length, e.key === ']' ? 1 : -1));
});

function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  effects.resize(h * renderer.getPixelRatio());
  look.resize();
}
window.addEventListener('resize', resize);
resize();

// Seasonal foliage curves; s = continuous season position in [0,4) (0 spring ... 3 winter).
function seasonCurves(s) {
  let leaf, autumn = 0, spring = 0;
  if (s < 1) leaf = 0.3 + 0.7 * smoothstep(0.0, 0.45, s);
  else if (s < 2.5) leaf = 1;
  else if (s < 3) leaf = 1 - (s - 2.5) / 0.5;
  else leaf = s > 3.65 ? smoothstep(3.65, 4, s) * 0.3 : 0; // buds late winter
  if (s >= 1.8 && s < 3) autumn = smoothstep(1.8, 2.35, s);
  if (s < 1) spring = smoothstep(0.08, 0.45, s);
  else if (s < 2) spring = 1 - smoothstep(1.2, 1.9, s) * 0.55;
  return { leaf, autumn, spring };
}

Object.defineProperty(window, '__world', { get: () => sim.snapshot(), configurable: true });
// dev-only hook for visual checks; found() sends settlers out of the largest village now; select(i) picks village i
// and resolves when the camera has flown there (true) or the flight was cut short (false); cart() sends a horse cart
// from the first village that can now (market, stable, free horse, something wanted elsewhere), or returns one out;
// harbor() builds a complete harbor (and so its ship) in the first village without one that has sea shore within
// 150 m and returns its name (null: none); ship() sends a ship from the first harbor village that can now (or returns
// one out); lighthouse() builds a complete lighthouse in the first harbor village without one and returns its name
const finish = (v, type, reach) => {
  const p = v.findPlot(type, undefined, reach);
  if (!p) return null;
  const b = v.addBuilding(type, p.x, p.z, p.rot, 4);
  if (b.model === 'harbor') v.planPier(b, true);
  v.addWork(b, 1e9);
  return v.name;
};
if (import.meta.env.DEV) window.__view = {
  camera, controls, sim, village: sim.villages[0], renderer, scene, look, setSpeed: (s) => setSpeed(s), found: () => !!sim.found(), pose,
  select: (i) => ui.select(i), flying: () => !!flight, cart: () => sim.villages.reduce((c, v) => c || v.cart || v.sendCart(true), null),
  harbor: () => sim.villages.reduce((n, v) => n || (!v.buildings.some((b) => b.type === 'harbor') && finish(v, 'harbor', 150)), null),
  ship: () => sim.villages.reduce((t, v) => t || v.voyage || v.sendShip(true), null),
  lighthouse: () => sim.villages.reduce((n, v) => n || (v.complete('harbor') && !v.buildings.some((b) => b.type === 'lighthouse') && finish(v, 'lighthouse')), null),
};
if (import.meta.env.DEV) window.__draw = () => look.render(); // one whole frame, for timing

// Dev camera poses for render cost checks (renderer.info): start = the opening view, overview = the map centre from
// the farthest zoom, forest = low across the densest wood, looking away from the first site, zoom<d> = the first
// village framed as on picking it, d m out (zoom200, zoom400).
function pose(name) {
  userKey = focus()?.key ?? null; // keep the director off
  const zoom = /^zoom(\d+)$/.exec(name);
  if (name === 'start') startPose();
  else if (zoom) {
    const c = sim.villages[0].center, { t, p } = framing(c.x, c.z);
    controls.target.set(...t);
    camera.position.set(...p).sub(controls.target).setLength(+zoom[1]).add(controls.target);
  }
  else if (name === 'overview') {
    controls.target.set(0, Math.max(0, sim.terrain.heightAt(0, 0)), 0);
    camera.position.set(0, 360, 216);
  } else if (name === 'forest') {
    let best = null, most = -1;
    for (let i = 0; i < sim.trees.length; i += 20) {
      const tr = sim.trees[i], n = sim.treesNear(tr.x, tr.z, 25).length;
      if (n > most) { most = n; best = tr; }
    }
    const dx = best.x - site.x, dz = best.z - site.z, d = Math.hypot(dx, dz) || 1, ux = dx / d, uz = dz / d;
    const cx = best.x - ux * 40, cz = best.z - uz * 40;
    controls.target.set(best.x + ux * 60, sim.groundY(best.x + ux * 60, best.z + uz * 60) + 3, best.z + uz * 60);
    camera.position.set(cx, Math.max(0, sim.groundY(cx, cz)) + 6, cz);
  } else throw new Error('unknown pose ' + name);
  controls.update();
}

// Camera director: flies to an event (or the wedding feast) of the selected village at a closer zoom and follows it.
// Grabbing the controls hands the camera back until the next event; the camera stays where it is when the event ends.
let userKey = null;
const focus = () => sim.villages[ui.selected].focus();
for (const type of ['pointerdown', 'wheel']) renderer.domElement.addEventListener(type, () => { userKey = focus()?.key ?? null; endFlight(false); }, { passive: true });

// Fly-to on picking a village: the director is off while it flies; landing (like grabbing the controls) leaves the
// village's running event to the viewer, the director takes the next one.
let flight = null;
function flyTo(i) {
  endFlight(false);
  stopFollow();
  const c = sim.villages[i].center, t = controls.target, p = camera.position, b = framing(c.x, c.z);
  const a = { t: [t.x, t.y, t.z], p: [p.x, p.y, p.z] };
  let done;
  const landed = new Promise((r) => { done = r; });
  flight = { a, b, u: 0, dur: flyTime(Math.hypot(b.t[0] - a.t[0], b.t[2] - a.t[2])), done };
  return landed;
}
function fly(dt) {
  flight.u = Math.min(1, flight.u + dt / flight.dur);
  const { t, p } = flyAt(flight.a, flight.b, flight.u, ground);
  controls.target.set(...t);
  camera.position.set(...p);
  if (flight.u === 1) { userKey = focus()?.key ?? null; endFlight(true); }
}
function endFlight(landed) {
  flight?.done(landed);
  flight = null;
}
const _goal = new THREE.Vector3();
const shot = { key: null, a: 0, next: 0 }; // the side the director films from, re-checked every few seconds
// Buildings and standing trees between the focus and a camera at azimuth a (as the smoke script frames its shots).
function blocked(f, a, d, p) {
  let hits = 0;
  for (let s = 0.15; s <= 1; s += 0.1) {
    const x = f.x + Math.sin(a) * Math.cos(p) * d * s, z = f.z + Math.cos(a) * Math.cos(p) * d * s, k = sim.terrain.cellOf(x, z);
    hits += (k < 0 || sim.occ[k] ? 3 : 0) + sim.treesNear(x, z, 3).filter((tr) => tr.state === 'standing').length;
  }
  return hits;
}
function direct(dt) {
  const f = focus();
  if (!f || f.key === userKey) return;
  const k = 1 - Math.exp(-dt * 1.2), t = controls.target;
  t.lerp(_goal.set(f.x, Math.max(0, sim.groundY(f.x, f.z)) + 1, f.z), k);
  const d = f.dist || 26, p = f.pitch ?? 0.5;
  if (f.key !== shot.key || time > shot.next) {
    // the clearest side, near where the camera is now (or facing the way the event wants looked at: the comet's sky)
    const want = f.look !== undefined ? f.look + Math.PI : Math.atan2(camera.position.x - t.x, camera.position.z - t.z);
    const span = f.look !== undefined ? Math.PI / 3 : Math.PI;
    let best = Infinity;
    for (let i = -8; i <= 8; i++) {
      const a = want + (i / 8) * span, score = blocked(f, a, d, p) + Math.abs(i) * 0.3;
      if (score < best) { best = score; shot.a = a; }
    }
    shot.key = f.key; shot.next = time + 3;
  }
  camera.position.lerp(_goal.set(t.x + Math.sin(shot.a) * Math.cos(p) * d, t.y + Math.sin(p) * d, t.z + Math.cos(shot.a) * Math.cos(p) * d), k);
}

// Hover and follow: what is under the pointer is picked in screen space from sim positions (no mesh raycasts) each
// frame while a mouse hovers the canvas; a click (press and release within 5 px) on a villager makes the camera follow
// them until Esc, a fly-to, or they are gone. The director is off while following; dragging still orbits and zooms.
const PICK_PX = 18, BUILD_H = 6; // villager pick radius on screen; height over its floor a building's footprint is hit to
const _p = new THREE.Vector3(), _q = new THREE.Vector3(), _ndc = new THREE.Vector2(), _ray = new THREE.Raycaster();
const toScreen = (v) => [(v.x + 1) * innerWidth / 2, (1 - v.y) * innerHeight / 2];
// The nearest villager whose drawn body (feet to head, on screen) passes within PICK_PX of (px, py), else the first
// building footprint the view ray enters below BUILD_H before it meets the ground: { v | b, village }, or null.
function pick(px, py) {
  let hit = null, best = PICK_PX;
  const cam = camera.position;
  for (const village of sim.villages) for (const v of village.villagers) {
    if (!v.visible || (v.x - cam.x) ** 2 + (v.z - cam.z) ** 2 > 200 * 200) continue; // as VillagersView draws them
    const y = v.inBoat ? 0.35 : sim.groundY(v.x, v.z), top = y + 1.75 * ageScale(v.age) + (v.mount ? 1.2 : 0);
    _p.set(v.x, y, v.z).project(camera);
    _q.set(v.x, top, v.z).project(camera);
    if (_p.z > 1 || _q.z > 1) continue; // behind the camera
    const [ax, ay] = toScreen(_p), [bx, by] = toScreen(_q), dx = bx - ax, dy = by - ay;
    const u = clamp(((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1), 0, 1);
    const d = Math.hypot(px - ax - dx * u, py - ay - dy * u);
    if (d < best) { best = d; hit = { v, village }; }
  }
  if (hit) return hit;
  _ray.setFromCamera(_ndc.set((px / innerWidth) * 2 - 1, 1 - (py / innerHeight) * 2), camera);
  const { origin: o, direction: dir } = _ray.ray, near = [];
  let t0 = Infinity, t1 = 0;
  for (const village of sim.villages) for (const b of village.buildings) {
    if (!(b.w > 0)) continue; // rings have no footprint
    const t = _p.set(b.x, b.y, b.z).sub(o).dot(dir), r = Math.hypot(b.w, b.d) / 2 + BUILD_H;
    if (t > 0 && _ray.ray.distanceSqToPoint(_p.set(b.x, b.y, b.z)) < r * r) { near.push([b, village]); t0 = Math.min(t0, t - r); t1 = Math.max(t1, t + r); }
  }
  for (let t = 0; t < t1; t += t >= t0 ? 0.25 : 1) { // coarse to the nearest candidate, fine across the candidates
    _p.copy(dir).multiplyScalar(t).add(o);
    if (t >= t0) for (const [b, village] of near) if (_p.y <= b.y + (b.stage < 2 || DEFS[b.type]?.walk ? 1 : BUILD_H) && inRect(b, _p.x, _p.z)) return { b, village };
    if (_p.y < Math.max(0, sim.groundY(_p.x, _p.z))) return null; // the ground (or water) is in front
  }
  return null;
}
let hoverAt = null, downAt = null, follow = null; // pointer to pick at (mouse only); where a press began; followed id
const canvas = renderer.domElement;
canvas.addEventListener('pointermove', (e) => {
  hoverAt = e.pointerType === 'mouse' && !e.buttons ? [e.clientX, e.clientY] : null; // no tooltip on touch or while dragging
  if (!hoverAt) ui.tip(null);
});
canvas.addEventListener('pointerleave', () => { hoverAt = null; ui.tip(null); });
canvas.addEventListener('pointerdown', (e) => { downAt = e.button === 0 ? [e.clientX, e.clientY] : null; hoverAt = null; ui.tip(null); });
canvas.addEventListener('pointerup', (e) => {
  const at = downAt;
  downAt = null;
  if (!at || Math.hypot(e.clientX - at[0], e.clientY - at[1]) >= 5) return;
  const hit = pick(e.clientX, e.clientY);
  if (hit?.v) { endFlight(false); follow = hit.v.id; ui.follow(hit.v.name); }
});
function stopFollow() {
  if (follow === null) return;
  follow = null;
  ui.follow(null);
  userKey = focus()?.key ?? null; // like letting go of the controls: the director waits for the next event
}
// Glide the orbit target onto the followed villager, the camera by the same step so the view keeps its angle.
function track(dt) {
  let v = null;
  for (const village of sim.villages) if ((v = village.villagers.find((x) => x.id === follow))) break;
  if (!v) { stopFollow(); return; } // died, or left with the settlers' party
  // x/z only, and to the same clamp the frame applies: the frame owns target.y, so a shared y step would lift the camera forever
  const step = _goal.set(clamp(v.x, -HALF + 21, HALF - 21), controls.target.y, clamp(v.z, -HALF + 21, HALF - 21)).sub(controls.target).multiplyScalar(1 - Math.exp(-dt * 4));
  controls.target.add(step);
  camera.position.add(step);
}

let last = performance.now();
let time = 0;
let uiT = 0;
const windState = { dir: 0.7, speed: 0.4 };
const camTarget = new THREE.Vector3();

// Quality steps down by itself on a slow machine (look.js judge) and stays down. __view.quality: q.step = steps taken of
// `steps`; set on = false to hold it where it is, for timing runs and pictures.
const quality = { on: true, q: UNJUDGED, steps: ladder(renderer.getPixelRatio()) };
function stepDown({ ratio, shadow, shade }) {
  if (ratio) { renderer.setPixelRatio(ratio); resize(); }
  if (shade) look.shadeSamples(shade);
  if (shadow) {
    const s = sky.light.shadow;
    s.mapSize.set(shadow, shadow);
    s.map.dispose();
    s.map = null; // made anew in the next shadow pass
    renderer.shadowMap.needsUpdate = true;
  }
}
if (import.meta.env.DEV) window.__view.quality = quality;

const FRAME_MS = 1000 / 60; // cap: high-refresh screens would otherwise draw 120-144 fps
let drawn = 0, pace = last;

function frame(now) {
  requestAnimationFrame(frame);
  const elapsed = now - pace;
  if (elapsed < FRAME_MS - 1) return; // 1 ms slack so a 60 Hz screen's vsync jitter never drops a frame
  pace = elapsed >= FRAME_MS ? now - (elapsed % FRAME_MS) : now; // carry the remainder so 144 Hz averages 60
  const ms = now - last, dt = Math.min(0.1, ms / 1000);
  last = now;
  renderer.shadowMap.needsUpdate = (drawn++ & 1) === 0;
  if (quality.on) {
    const { step } = quality.q;
    quality.q = judge(quality.q, ms, quality.steps.length, document.hidden);
    if (quality.q.step > step) stepDown(quality.steps[step]);
  }
  time += dt;
  // sim in fixed-ish substeps
  let simDt = dt * speed;
  while (simDt > 1e-6) {
    const step = Math.min(0.1, simDt);
    sim.update(step);
    simDt -= step;
  }
  const seasonPos = (sim.t / SEASON) % 4;
  const dayFrac = (sim.t / DAY) % 1;
  const { leaf, autumn, spring } = seasonCurves(seasonPos);
  G.uTime.value = time;
  G.uSnow.value = sim.snow;
  G.uLeaf.value = leaf;
  G.uAutumn.value = autumn;
  G.uSpring.value = spring;
  windState.speed += ((sim.wind) - windState.speed) * Math.min(1, dt * 0.5);
  windState.dir += Math.sin(time * 0.05) * dt * 0.05;
  G.uWind.value = windState.speed;
  const wet = sim.weather.kind === 'rain' ? sim.weather.precip : 0;
  G.uWet.value += (wet - G.uWet.value) * Math.min(1, dt * 0.3);

  if (follow !== null) track(dt);
  else if (!flight) direct(dt);
  controls.update();
  if (flight) fly(dt); // after the controls, so their damping and distance clamp never bend the path
  // keep the camera above ground and the target on the map
  const t = controls.target;
  t.x = clamp(t.x, -HALF + 21, HALF - 21);
  t.z = clamp(t.z, -HALF + 21, HALF - 21);
  t.y += (Math.max(0, sim.terrain.heightAt(t.x, t.z)) - t.y) * Math.min(1, dt * 4);
  const minY = Math.max(sim.groundY(camera.position.x, camera.position.z), 0) + 2.2;
  if (camera.position.y < minY) camera.position.y = minY;
  camTarget.copy(t);

  sky.update(dayFrac, seasonPos, sim.weather, t, time, sim.villages.find((v) => v.event?.kind === 'comet')?.event ?? null);
  G.uNight.value = sky.night;
  water.update(sky, sim.weather);
  water.uniforms.uIce.value = smoothstep(0.4, 1, sim.snow) * 0.35;
  terrain.update(dt, seasonPos);
  vegetation.grassUniforms.uGrassA.value.copy(terrain.uniforms.uGrassA.value);
  vegetation.grassUniforms.uGrassB.value.copy(terrain.uniforms.uGrassB.value);
  buildings.update(dt, time);
  vegetation.update(dt, t, camera.position, sky.light);
  villagers.update(dt, camera);
  fields.update();
  events.update(time);
  effects.update(dt, dt * speed, time, {
    night: sky.night, weather: sim.weather, wind: windState, camTarget, cam: camera.position, home: sim.villages[ui.selected].center, season: sim.seasonIndex(), seasonFrac: sim.seasonFrac(), snow: sim.snow,
  });
  updateMaterials(sky.night, time);

  look.render();
  if (hoverAt) {
    const h = pick(...hoverAt);
    ui.tip(h && (h.v ? villagerTip(h.v, h.village) : buildingTip(h.b, h.village)), ...hoverAt);
  }
  uiT -= dt;
  if (uiT <= 0) { uiT = 0.25; ui.update(sim); }
}
requestAnimationFrame(frame);
