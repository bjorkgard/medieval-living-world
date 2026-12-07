// Entry: renderer, camera, controls, main loop wiring sim -> views. Exposes window.__world.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { createSimulation } from './sim/sim.js';
import { SEASON, DAY } from './sim/defs.js';
import { smoothstep, clamp } from './core/rng.js';
import { G } from './render/env.js';
import { makeTextures } from './render/textures.js';
import { initMaterials, updateMaterials } from './render/kit.js';
import { SkyView } from './render/sky.js';
import { TerrainView } from './render/terrain.js';
import { WaterView } from './render/water.js';
import { VegetationView } from './render/vegetation.js';
import { Effects } from './render/effects.js';
import { BuildingsView } from './render/buildings.js';
import { VillagersView } from './render/villagers.js';
import { FieldsView } from './render/fields.js';
import { UI } from './ui/ui.js';

const seed = (Math.random() * 2 ** 31) >>> 0;
const sim = createSimulation(seed);

const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
document.getElementById('app').appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(48, window.innerWidth / window.innerHeight, 0.5, 6000);

const tex = makeTextures();
initMaterials(tex);
const sky = new SkyView(scene, renderer);
const terrain = new TerrainView(scene, sim);
const water = new WaterView(scene, terrain.heightTex);
const vegetation = new VegetationView(scene, sim);
const effects = new Effects(scene, tex, sim, renderer);
const buildings = new BuildingsView(scene, sim, effects, vegetation);
const villagers = new VillagersView(scene, sim);
const fields = new FieldsView(scene, sim);

// camera: on the land side of the camp, looking over it toward the water
const site = sim.site;
const g = sim.waterGrad(site.x, site.z);
const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(site.x + g[0] * 6, sim.terrain.heightAt(site.x, site.z), site.z + g[1] * 6);
camera.position.set(site.x - g[0] * 48 + g[1] * 22, site.y + 30, site.z - g[1] * 48 - g[0] * 22);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.minDistance = 6;
controls.maxDistance = 420;
controls.maxPolarAngle = 1.47;
controls.screenSpacePanning = false;
controls.zoomSpeed = 1.2;
controls.update();

let speed = 1;
const ui = new UI(document.getElementById('ui'), (s) => setSpeed(s));
function setSpeed(s) {
  speed = s;
  ui.setSpeed(s);
}
window.addEventListener('keydown', (e) => {
  if (e.code === 'Space') { setSpeed(speed === 0 ? 1 : 0); e.preventDefault(); }
  if (e.key === '1') setSpeed(1);
  if (e.key === '2') setSpeed(2);
  if (e.key === '3' || e.key === '5') setSpeed(5);
  if (e.key === 'f' || e.key === 'F') ui.toggleFullscreen();
});

function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  effects.resize(h * renderer.getPixelRatio());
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
if (import.meta.env.DEV) window.__view = { camera, controls, sim, renderer, scene, setSpeed: (s) => setSpeed(s) }; // dev-only hook for visual checks

let last = performance.now();
let time = 0;
let uiT = 0;
const windState = { dir: 0.7, speed: 0.4 };
const camTarget = new THREE.Vector3();

function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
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

  controls.update();
  // keep the camera above ground and the target on the map
  const t = controls.target;
  t.x = clamp(t.x, -235, 235);
  t.z = clamp(t.z, -235, 235);
  t.y += (Math.max(0, sim.terrain.heightAt(t.x, t.z)) - t.y) * Math.min(1, dt * 4);
  const minY = Math.max(sim.groundY(camera.position.x, camera.position.z), 0) + 2.2;
  if (camera.position.y < minY) camera.position.y = minY;
  camTarget.copy(t);

  sky.update(dayFrac, seasonPos, sim.weather, t, time);
  G.uNight.value = sky.night;
  water.update(time, sky, sim.weather);
  water.uniforms.uIce.value = smoothstep(0.4, 1, sim.snow) * 0.35;
  terrain.update(dt, seasonPos);
  vegetation.grassUniforms.uGrassA.value.copy(terrain.uniforms.uGrassA.value);
  vegetation.grassUniforms.uGrassB.value.copy(terrain.uniforms.uGrassB.value);
  buildings.update(dt, time);
  vegetation.update(dt, t);
  villagers.update(dt, camera);
  fields.update();
  effects.update(dt, dt * speed, time, {
    night: sky.night, weather: sim.weather, wind: windState, camTarget, season: sim.seasonIndex(), seasonFrac: sim.seasonFrac(), snow: sim.snow,
  });
  updateMaterials(sky.night, time);

  renderer.render(scene, camera);
  uiT -= dt;
  if (uiT <= 0) { uiT = 0.25; ui.update(sim); }
}
requestAnimationFrame(frame);
