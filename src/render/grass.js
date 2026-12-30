// Meadow grass: one instanced tuft drawn in three rings round the view target. The tufts never move: each ring is a
// tile of random spots repeated over the world, and the vertex shader shows the repeat nearest the target, stands it on
// the ground and shrinks it away where the cover map (cover()) or the distance says so. Moving costs no work here.
import * as THREE from 'three';
import { HALF, N, SIZE, VN } from '../world/terrain.js';
import { ROAD_WEAR } from '../sim/roads.js';
import { smoothstep } from '../core/rng.js';
import { G } from './env.js';

// tufts, tile width in m (a ring reaches half of it), and the zoom (camera to target, m) over which it goes: outermost first
const RINGS = [[15000, 176, 190, 320], [18000, 68, 80, 140], [30000, 28, 32, 56]];
const LEAN = 10; // m the rings are pulled from the target towards the camera, for the foreground
const NEAR = 90; // m round the target whose cover is kept fresh

// What stands in the way of grass: { yard, fence }, sets of cells. Mirrors the yards terrain.js draws.
function marks(sim) {
  const yard = new Set(), fence = new Set();
  for (const b of sim.villages.flatMap((v) => v.buildings)) {
    if (!b.cells || b.type === 'bridge') continue;
    const own = new Set(b.cells), pen = ['pen', 'byre', 'stable'].includes(b.model);
    for (const k of own) for (let dj = -N; dj <= N; dj += N) for (let di = -1; di <= 1; di++) {
      if (!pen) yard.add(k + dj + di);
      else if (!own.has(k + dj + di)) fence.add(k);
    }
  }
  return { yard, fence };
}
const NONE = { yard: new Set(), fence: new Set() };

// The grass of cell k: keep = share of the tufts that stand, bare = worn or built ground (its border is roughened as
// terrain.js roughens the path it draws), low = the lowest ground (m) that carries grass.
export function cover(sim, k, { yard, fence } = NONE) {
  const T = sim.terrain, sea = T.cellH[k] < 3 && T.coastD(...T.cellCenter(k)) < 40, low = sea ? 1.0 : 0.35;
  const bare = sim.roads.cobble[k] || sim.occ[k] ? 1 : yard.has(k) ? 0.667 : Math.min(1, sim.roads.wear[k] / (ROAD_WEAR * 0.75));
  if (T.water[k] || sim.occ[k] || sim.reserved[k] === 1) return { keep: 0, bare, low };
  const f = T.forest[k], edge = smoothstep(-0.16, -0.04, f) * (1 - smoothstep(0.04, 0.12, f));
  let keep = 0.72 + 0.28 * edge - 0.5 * smoothstep(0.06, 0.2, f);
  if (fence.has(k) || sim.reserved[k] === 3 || (!sea && T.waterDist[k] <= 3)) keep = 1;
  return { keep, bare, low };
}

// 8 blades of 3 triangles and a seed stalk. position: the blade's middle line, aWide: from there to its edge,
// aBlade: height along the blade 0-1, shade of the blade, 1 = the seed stalk (only some tufts show it).
export function tuftGeometry(rng) {
  const a = { position: [], normal: [], aWide: [], aBlade: [] }, index = [];
  let n = 0;
  const blade = (h, w, lean, turn, r, stalk) => {
    const x = Math.cos(turn), z = Math.sin(turn), face = turn + 1.57 + (rng() - 0.5) * 1.6, shade = 0.78 + rng() * 0.44;
    for (const [t, k] of stalk ? [[0, 0.35], [0.8, 0.35], [0.88, 1.5], [1, 0]] : [[0, 1], [0.5, 0.85], [1, 0]]) {
      const out = r + lean * h * t * t, y = h * (t - 0.32 * lean * t * t);
      for (const s of k ? [-1, 1] : [0]) {
        a.position.push(x * out, y, z * out);
        a.normal.push(...new THREE.Vector3(x * 0.4 * t, 1, z * 0.4 * t).normalize());
        a.aWide.push(Math.cos(face) * w * k * s, 0, Math.sin(face) * w * k * s);
        a.aBlade.push(t, shade, stalk);
      }
    }
    for (let i = n; i < n + (stalk ? 4 : 2); i += 2) index.push(i, i + 1, i + 3, i, i + 3, i + 2);
    n += stalk ? 7 : 5;
    index.push(n - 3, n - 2, n - 1);
  };
  for (let i = 0; i < 8; i++) blade(0.22 + 0.2 * rng(), 0.0075, 0.35 + rng() * 0.75, i * 2.4 + rng(), 0.03 + 0.12 * rng(), 0);
  blade(0.43, 0.0045, 0.3, rng() * 6.28, 0.02, 1);
  const g = new THREE.InstancedBufferGeometry();
  for (const [k, v] of Object.entries(a)) g.setAttribute(k, new THREE.Float32BufferAttribute(v, 3));
  return g.setIndex(index);
}

const VERT = /* glsl */ `
  attribute vec4 aSpot; // place in its tile 0-1, rank 0-1 (a high one goes first as the grass thins), ring
  attribute vec3 aWide, aBlade;
  uniform highp sampler2D uGround; // heights at the 2 m grid
  uniform sampler2D uCover; // keep, bare, low / 4
  uniform vec3 uGrassA, uGrassB, uZoom;
  uniform vec2 uAt;
  uniform float uTime, uWind, uSnow;
  varying vec3 gCol;
  float tHash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float tNoise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
    return mix(mix(tHash(i), tHash(i+vec2(1,0)), f.x), mix(tHash(i+vec2(0,1)), tHash(i+vec2(1,1)), f.x), f.y); }
  float tFbm(vec2 p){ return tNoise(p)*0.55 + tNoise(p*2.1)*0.28 + tNoise(p*4.3)*0.17; }
`;
const PLACE = /* glsl */ `
  vec3 objectNormal = vec3(0.0, 1.0, 0.0), gPos = vec3(0.0, -99.0, 0.0);
  gCol = vec3(0.0);
  int gRing = int(aSpot.w);
  float gTile = vec3(${RINGS.map(([, w]) => w.toFixed(1)).join(', ')})[gRing];
  vec2 gXZ = uAt + (fract(aSpot.xy - uAt / gTile + 0.5) - 0.5) * gTile;
  float gKeep = uZoom[gRing] * (1.0 - smoothstep(0.17, 0.5, distance(gXZ, uAt) / gTile));
  vec2 gCell = (gXZ + ${HALF.toFixed(1)}) / ${(SIZE / N).toFixed(1)};
  if (gKeep > 0.0 && min(gCell.x, gCell.y) > 1.0 && max(gCell.x, gCell.y) < ${(N - 1).toFixed(1)}) {
    float n2 = tNoise(gXZ * 0.45), n3 = tNoise(gXZ * 2.7);
    // the offset at which terrain.js looks up its roads, so grass ends where the drawn path begins
    vec2 off = vec2(n2 - 0.5, tNoise(gXZ * 0.45 + 31.0) - 0.5) * 1.8 + vec2(n3 - 0.5, tNoise(gXZ * 2.7 + 17.0) - 0.5) * 0.9;
    vec3 here = texture2D(uCover, gCell / ${N.toFixed(1)}).rgb;
    float bare = texture2D(uCover, (gCell + off / ${(SIZE / N).toFixed(1)}) / ${N.toFixed(1)}).g;
    ivec2 c = ivec2(gCell);
    vec2 f = fract(gCell);
    float h00 = texelFetch(uGround, c, 0).r, h10 = texelFetch(uGround, c + ivec2(1, 0), 0).r, h01 = texelFetch(uGround, c + ivec2(0, 1), 0).r, h11 = texelFetch(uGround, c + ivec2(1, 1), 0).r;
    float y = f.x + f.y < 1.0 ? h00 + f.x * (h10 - h00) + f.y * (h01 - h00) : h11 + (1.0 - f.x) * (h01 - h11) + (1.0 - f.y) * (h10 - h11); // on its triangle
    objectNormal = normalize(vec3(mix(h00 - h10, h01 - h11, f.y), ${(SIZE / N).toFixed(1)}, mix(h00 - h01, h10 - h11, f.x)));
    float low = here.b * 4.0;
    gKeep *= here.r * (1.0 - smoothstep(0.25, 0.45, bare)) * smoothstep(low, low + 1.1, y) * (1.0 - smoothstep(0.14, 0.26, 1.0 - objectNormal.y));
    float rank = aSpot.z * 0.85, size = smoothstep(rank, rank + 0.15, gKeep);
    float lush = tNoise(gXZ * 0.21 + 5.0), rnd = fract(aSpot.z * 71.0);
    size *= mix(0.72, 1.08, lush) * mix(0.78, 1.1, rnd);
    size *= 1.0 - smoothstep(0.15, 0.75, uSnow) * mix(0.3, 1.0, step(0.05, rnd)); // a few straws show above deep snow
    if (size > 0.02 && aBlade.z <= step(0.62, fract(rnd * 13.0) * (0.6 + 0.6 * lush))) {
      float turn = rnd * 6.2832, t = aBlade.x, dist = distance(vec3(gXZ, y).xzy, cameraPosition);
      mat2 spin = mat2(cos(turn), sin(turn), -sin(turn), cos(turn));
      vec3 p = position * size;
      p.xz = spin * (p.xz + aWide.xz * (0.8 + 0.2 * size) * (1.0 + dist * 0.035)); // wider far off, or it falls between the pixels
      // one gust field drifting over the meadow
      float gust = tNoise(gXZ * 0.11 - uTime * vec2(0.62, 0.41) * (0.5 + uWind)) * 0.75 + tNoise(gXZ * 0.6 - uTime * vec2(1.5, 1.0)) * 0.25;
      float bend = (gust * (0.25 + 1.1 * uWind) + 0.05 * sin(uTime * 4.3 + rnd * 40.0)) * t * t;
      p += vec3(0.83, -0.35 * bend, 0.55) * bend * p.y;
      gPos = vec3(gXZ.x, y - 0.02, gXZ.y) + p;
      objectNormal = normalize(objectNormal + vec3(spin * normal.xz, 0.0).xzy * 0.8);
      // the ground's own colour here (terrain.js), dark between the roots, paler and drier at the tips
      float n1 = tFbm(gXZ * 0.035), n4 = tFbm(gXZ * 0.16 + 7.0);
      vec3 ground = mix(uGrassA, uGrassB, smoothstep(0.25, 0.75, n1)) * (0.60 + n1 * 0.24 + n4 * 0.36 + n2 * 0.10 + n3 * 0.06);
      vec3 straw = uGrassB * vec3(1.22, 1.16, 1.30);
      gCol = mix(ground, straw, clamp(t * t * 0.3 + (1.0 - lush) * 0.25 + aBlade.z * 0.6, 0.0, 1.0)) * mix(0.85, 2.0, sqrt(t)) * vec3(1.0, 1.0, 1.2) // brighter than the ground: the contact shade (look.js) takes that back between the blades
        * aBlade.y * mix(0.88, 1.12, fract(rnd * 7.0));
      gCol = mix(gCol, vec3(0.80, 0.82, 0.87), smoothstep(0.1, 0.4, uSnow) * mix(0.8, 0.3, t)); // powdered
      gCol = mix(gCol, vec3(0.36, 0.28, 0.16) * aBlade.y, smoothstep(0.45, 0.8, uSnow));
    }
  }
`;

export class Grass {
  constructor(scene, sim, rng) {
    this.sim = sim;
    const geo = tuftGeometry(rng), spots = RINGS.flatMap(([n], ring) => Array.from({ length: n }, () => [rng(), rng(), rng(), ring])).flat();
    geo.setAttribute('aSpot', new THREE.InstancedBufferAttribute(new Float32Array(spots), 4));
    // the terrain's own heights, not a copy: only the upload has to be repeated
    this.ground = new THREE.DataTexture(sim.terrain.heights, VN, VN, THREE.RedFormat, THREE.FloatType);
    this.ground.needsUpdate = true;
    this.map = new THREE.DataTexture(new Uint8Array(N * N * 4), N, N);
    this.map.magFilter = this.map.minFilter = THREE.LinearFilter;
    this.uniforms = {
      uGrassA: { value: new THREE.Vector3() }, uGrassB: { value: new THREE.Vector3() }, uGround: { value: this.ground }, uCover: { value: this.map },
      uAt: { value: new THREE.Vector2() }, uZoom: { value: new THREE.Vector3() }, uTime: G.uTime, uWind: G.uWind, uSnow: G.uSnow,
    };
    const mat = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide });
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, this.uniforms);
      sh.vertexShader = VERT + sh.vertexShader.replace('#include <beginnormal_vertex>', PLACE).replace('#include <begin_vertex>', 'vec3 transformed = gPos;');
      sh.fragmentShader = 'varying vec3 gCol;\n' + sh.fragmentShader
        .replace('#include <color_fragment>', 'diffuseColor.rgb = gCol;')
        .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\n normal *= faceDirection;') // both sides are lit as the ground is
        .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
          #if NUM_DIR_LIGHTS > 0
            reflectedLight.directDiffuse += directLight.color * 0.5 * pow(saturate(-dot(geometryViewDir, directLight.direction)), 3.0) * BRDF_Lambert(diffuseColor.rgb); // the sun shines through
          #endif`);
    };
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    scene.add(this.mesh);
    this.at = null; // where the cover was last refreshed
    this.wait = 0;
    this.refresh(0, 0, HALF);
  }

  // Read the cover of the cells within r m of (x, z) again: roads wear and buildings come and go.
  refresh(x, z, r) {
    const near = marks(this.sim), d = this.map.image.data, cell = (v) => Math.min(N - 1, Math.max(0, Math.floor((v + HALF) * (N / SIZE))));
    for (let j = cell(z - r), j1 = cell(z + r); j <= j1; j++) for (let i = cell(x - r), i1 = cell(x + r); i <= i1; i++) {
      const k = j * N + i, c = cover(this.sim, k, near);
      d[k * 4] = c.keep * 255; d[k * 4 + 1] = c.bare * 255; d[k * 4 + 2] = c.low * 63.75;
    }
    this.map.needsUpdate = true;
  }

  // dirty: a building came, and the ground under it was levelled
  update(dt, target, cam, dirty) {
    const u = this.uniforms, zoom = cam.distanceTo(target), dx = cam.x - target.x, dz = cam.z - target.z, flat = Math.hypot(dx, dz) || 1;
    const lean = Math.min(LEAN, flat * 0.5) / flat;
    u.uAt.value.set(target.x + dx * lean, target.z + dz * lean);
    const show = RINGS.map(([, , from, to]) => 1 - smoothstep(from, to, zoom));
    u.uZoom.value.fromArray(show);
    this.mesh.geometry.instanceCount = RINGS.reduce((n, [count], i) => n + (show[i] > 0 ? count : 0), 0); // the inner rings go first
    this.mesh.visible = show[0] > 0;
    if (dirty) this.ground.needsUpdate = true;
    if (!dirty && (this.wait -= dt) > 0 && this.at && Math.hypot(target.x - this.at.x, target.z - this.at.z) < 10) return;
    this.wait = 1;
    this.at = { x: target.x, z: target.z };
    this.refresh(target.x, target.z, NEAR);
  }
}
