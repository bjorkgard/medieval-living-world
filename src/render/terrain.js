// Terrain meshes (detailed inner grid + low-res outer ring to the horizon) with a splat shader:
// grass/forest floor/sand/rock/mud, worn paths -> dirt roads -> cobbles, season tint and snow.
import * as THREE from 'three';
import { N, VN, CELL, HALF, SIZE } from '../world/terrain.js';
import { ROAD_WEAR } from '../sim/roads.js';
import { G } from './env.js';

const SEASON_GRASS = [
  // [A, B] per season: spring, summer, autumn, winter
  [[0.36, 0.56, 0.16], [0.50, 0.62, 0.22]],
  [[0.27, 0.46, 0.13], [0.42, 0.50, 0.18]],
  [[0.38, 0.40, 0.14], [0.55, 0.45, 0.16]],
  [[0.36, 0.37, 0.25], [0.45, 0.42, 0.30]],
];

export function grassColors(seasonPos) {
  // seasonPos in [0,4): continuous season position
  const i = Math.floor(seasonPos) % 4, j = (i + 1) % 4;
  const f = THREE.MathUtils.smoothstep(seasonPos - Math.floor(seasonPos), 0.55, 1);
  const mix = (a, b) => a.map((v, k) => v + (b[k] - v) * f);
  return [mix(SEASON_GRASS[i][0], SEASON_GRASS[j][0]), mix(SEASON_GRASS[i][1], SEASON_GRASS[j][1])];
}

const TERRAIN_FRAG = /* glsl */ `
  uniform sampler2D uRoad;
  uniform vec3 uGrassA; uniform vec3 uGrassB;
  uniform float uSnow; uniform float uSpring; uniform float uWet; uniform float uTime;
  varying vec3 tWP; varying vec3 tWN; varying float tForest;
  float tHash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float tNoise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
    return mix(mix(tHash(i), tHash(i+vec2(1,0)), f.x), mix(tHash(i+vec2(0,1)), tHash(i+vec2(1,1)), f.x), f.y); }
  float tFbm(vec2 p){ return tNoise(p)*0.55 + tNoise(p*2.1)*0.28 + tNoise(p*4.3)*0.17; }
  vec3 cobble(vec2 p, out float edge){
    p *= 2.4;
    vec2 ip = floor(p), fp = fract(p);
    float d1 = 8.0, d2 = 8.0; vec2 id = vec2(0);
    for (int j=-1;j<=1;j++) for (int i=-1;i<=1;i++){
      vec2 o = vec2(float(i), float(j));
      vec2 r = o + vec2(tHash(ip+o), tHash(ip+o+17.3))*0.8 + 0.1 - fp;
      float d = dot(r,r);
      if (d < d1) { d2 = d1; d1 = d; id = ip+o; } else if (d < d2) d2 = d;
    }
    edge = smoothstep(0.02, 0.22, sqrt(d2) - sqrt(d1));
    float t = tHash(id*1.7);
    vec3 c = mix(vec3(0.36,0.33,0.29), vec3(0.52,0.48,0.42), t) * (0.85 + 0.3*tHash(id+3.1));
    return mix(vec3(0.17,0.15,0.12), c, edge);
  }
`;

const TERRAIN_COLOR = /* glsl */ `
  {
    vec2 wp = tWP.xz;
    float h = tWP.y;
    float slope = 1.0 - clamp(tWN.y, 0.0, 1.0);
    float n1 = tFbm(wp * 0.035), n2 = tNoise(wp * 0.45), n3 = tNoise(wp * 2.7);
    vec3 grass = mix(uGrassA, uGrassB, smoothstep(0.25, 0.75, n1));
    grass *= 0.86 + n2 * 0.16 + n3 * 0.08;
    // meadow flecks (flowers in spring/summer, dry tufts otherwise)
    float fl = step(0.985, tHash(floor(wp * 3.0)));
    grass = mix(grass, mix(vec3(0.95,0.85,0.35), vec3(0.85,0.45,0.75), tHash(floor(wp*3.0)+2.0)), fl * uSpring * 0.7 * (1.0 - smoothstep(0.0, 0.1, tForest)));
    vec3 floorC = mix(vec3(0.17,0.20,0.08), vec3(0.27,0.21,0.11), n2);
    grass = mix(grass, floorC, smoothstep(-0.02, 0.22, tForest) * 0.75);
    vec3 sand = mix(vec3(0.78,0.70,0.52), vec3(0.67,0.59,0.43), n2);
    vec3 rock = mix(vec3(0.40,0.39,0.36), vec3(0.56,0.54,0.50), n3) * (0.8 + n1 * 0.35);
    vec3 dirt = mix(vec3(0.40,0.29,0.18), vec3(0.30,0.22,0.13), n2);
    vec3 col = grass;
    float beach = 1.0 - smoothstep(0.5, 1.4 + n1 * 1.2, h);
    col = mix(col, sand, beach);
    col = mix(col, vec3(0.42,0.37,0.27), 1.0 - smoothstep(-0.4, 0.2, h));
    col = mix(col, vec3(0.24,0.23,0.17), 1.0 - smoothstep(-2.2, -0.7, h));
    float rk = smoothstep(0.30, 0.48, slope + (n2 - 0.5) * 0.18);
    col = mix(col, rock, rk);
    vec4 road = texture2D(uRoad, (wp + ${HALF.toFixed(1)}) / ${SIZE.toFixed(1)});
    float w = road.r;
    float pathA = smoothstep(0.10, 0.32, w + (n3 - 0.5) * 0.16 + (n2 - 0.5) * 0.1);
    vec3 roadC = mix(dirt * 1.08, dirt * 0.78, smoothstep(0.45, 1.0, w));
    roadC *= 0.9 + 0.2 * tNoise(wp * vec2(5.0, 0.7));
    col = mix(col, roadC, pathA * (1.0 - rk * 0.6));
    float yard = smoothstep(0.2, 0.6, road.b + (n3 - 0.5) * 0.3);
    col = mix(col, dirt * 1.05, yard * 0.7);
    float edge;
    vec3 cob = cobble(wp, edge);
    float cobA = smoothstep(0.25, 0.6, road.g + (n2 - 0.5) * 0.2);
    col = mix(col, cob, cobA);
    float snowBase = uSnow * smoothstep(0.45, 0.8, tWN.y) * smoothstep(-0.2, 0.6, h);
    float sn = smoothstep(0.05, 0.4, snowBase + (n2 - 0.5) * 0.3 * uSnow - (pathA * 0.45 + cobA * 0.3) * uSnow);
    col = mix(col, vec3(0.92, 0.94, 0.99) * (0.92 + n3 * 0.08), clamp(sn, 0.0, 1.0));
    col *= 1.0 - uWet * 0.22 * (1.0 - sn);
    diffuseColor.rgb = col;
    roughnessFactor = mix(0.95, 0.55, max(sn * 0.6, uWet * 0.6));
  }
`;

function makeMaterial(roadTex, uniforms) {
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95, metalness: 0 });
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms, { uSnow: G.uSnow, uSpring: G.uSpring, uWet: G.uWet, uTime: G.uTime, uRoad: { value: roadTex } });
    sh.vertexShader = 'attribute float aForest; varying vec3 tWP; varying vec3 tWN; varying float tForest;\n' + sh.vertexShader.replace(
      '#include <project_vertex>',
      `#include <project_vertex>
       tWP = (modelMatrix * vec4(transformed, 1.0)).xyz; tWN = normalize(mat3(modelMatrix) * objectNormal); tForest = aForest;`,
    );
    sh.fragmentShader = TERRAIN_FRAG + sh.fragmentShader
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n' + TERRAIN_COLOR);
  };
  return mat;
}

export class TerrainView {
  constructor(scene, sim) {
    this.sim = sim;
    const T = sim.terrain;
    this.roadData = new Uint8Array(N * N * 4);
    this.roadTex = new THREE.DataTexture(this.roadData, N, N, THREE.RGBAFormat);
    this.roadTex.magFilter = THREE.LinearFilter;
    this.roadTex.minFilter = THREE.LinearFilter;
    this.roadTex.needsUpdate = true;
    this.uniforms = { uGrassA: { value: new THREE.Vector3() }, uGrassB: { value: new THREE.Vector3() } };
    this.material = makeMaterial(this.roadTex, this.uniforms);

    // inner detailed mesh with a skirt
    const geo = new THREE.BufferGeometry();
    const pos = new Float32Array(VN * VN * 3);
    const forest = new Float32Array(VN * VN);
    for (let j = 0; j < VN; j++)
      for (let i = 0; i < VN; i++) {
        const k = j * VN + i, x = i * CELL - HALF, z = j * CELL - HALF;
        pos[k * 3] = x; pos[k * 3 + 1] = T.heights[k]; pos[k * 3 + 2] = z;
        forest[k] = T.forestAt(x, z);
      }
    const idx = [];
    for (let j = 0; j < N; j++)
      for (let i = 0; i < N; i++) {
        const a = j * VN + i, b = a + 1, c = a + VN, d = c + 1;
        idx.push(a, c, b, b, c, d);
      }
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aForest', new THREE.BufferAttribute(forest, 1));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    this.geo = geo;
    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.receiveShadow = true;
    scene.add(this.mesh);
    scene.add(this.makeSkirt(T));
    scene.add(this.makeOuter(T));

    // heights for water depth (half float, linear filtered)
    this.hData = new Uint16Array(VN * VN);
    this.heightTex = new THREE.DataTexture(this.hData, VN, VN, THREE.RedFormat, THREE.HalfFloatType);
    this.heightTex.magFilter = this.heightTex.minFilter = THREE.LinearFilter;
    this.refreshHeights();
    this.roadT = 0;
    this.yardVersion = -1;
  }

  makeSkirt(T) {
    const pts = [];
    const edge = (i, j) => [i * CELL - HALF, T.heights[j * VN + i], j * CELL - HALF];
    const lines = [];
    for (let i = 0; i < N; i++) lines.push([edge(i, 0), edge(i + 1, 0)], [edge(i + 1, N), edge(i, N)], [edge(N, i), edge(N, i + 1)], [edge(0, i + 1), edge(0, i)]);
    for (const [a, b] of lines) {
      pts.push(...a, ...b, a[0], a[1] - 8, a[2], ...b, b[0], b[1] - 8, b[2], a[0], a[1] - 8, a[2]);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    g.setAttribute('aForest', new THREE.Float32BufferAttribute(new Float32Array(pts.length / 3), 1));
    g.computeVertexNormals();
    const mat = makeMaterial(this.roadTex, this.uniforms);
    mat.side = THREE.DoubleSide;
    return new THREE.Mesh(g, mat);
  }

  makeOuter(T) {
    const S = 32, R = 64; // 64*32 = 2048 m each side of centre
    const n = R * 2 + 1;
    const pos = new Float32Array(n * n * 3), forest = new Float32Array(n * n);
    for (let j = 0; j < n; j++)
      for (let i = 0; i < n; i++) {
        const x = (i - R) * S, z = (j - R) * S, k = j * n + i;
        const inside = Math.abs(x) < HALF && Math.abs(z) < HALF;
        pos[k * 3] = x; pos[k * 3 + 2] = z;
        const far = Math.max(Math.abs(x), Math.abs(z));
        pos[k * 3 + 1] = inside ? -30 : T.baseHeight(x, z) * (1 + Math.max(0, far - HALF - 144) / 600);
        forest[k] = T.forestAt(x, z) + 0.1;
      }
    const idx = [];
    for (let j = 0; j < n - 1; j++)
      for (let i = 0; i < n - 1; i++) {
        const a = j * n + i, b = a + 1, c = a + n, d = c + 1;
        idx.push(a, c, b, b, c, d);
      }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aForest', new THREE.BufferAttribute(forest, 1));
    g.setIndex(idx);
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, this.material);
    m.receiveShadow = true;
    return m;
  }

  refreshHeights() {
    const H = this.sim.terrain.heights;
    for (let k = 0; k < H.length; k++) this.hData[k] = THREE.DataUtils.toHalfFloat(H[k]);
    this.heightTex.needsUpdate = true;
  }

  applyFlatten(boxes) {
    const T = this.sim.terrain;
    const pos = this.geo.attributes.position;
    for (const b of boxes) {
      T.forVerts(b.x0, b.z0, b.x1, b.z1, (k) => pos.setY(k, T.heights[k]));
    }
    pos.needsUpdate = true;
    this.geo.computeVertexNormals();
    this.refreshHeights();
  }

  update(dt, seasonPos) {
    const [a, b] = grassColors(seasonPos);
    this.uniforms.uGrassA.value.set(...a);
    this.uniforms.uGrassB.value.set(...b);
    if (this.sim.terrainDirty.length) {
      this.applyFlatten(this.sim.terrainDirty.splice(0));
    }
    this.roadT -= dt;
    if (this.roadT > 0) return;
    this.roadT = 0.5;
    const W = this.sim.roads.wear, C = this.sim.roads.cobble, D = this.roadData;
    // key on the id set, not the count: a removal plus a new site in one tick keeps the count
    const blds = this.sim.villages.flatMap((v) => v.buildings);
    let yardKey = '';
    for (const bld of blds) yardKey += bld.id + ',';
    if (yardKey !== this.yardVersion) {
      this.yardVersion = yardKey;
      this.yard = new Uint8Array(N * N);
      for (const bld of blds) {
        if (!bld.cells || bld.type === 'bridge' || bld.model === 'pen' || bld.model === 'byre' || bld.model === 'stable') continue; // grass inside pen, pasture and paddock
        for (const k of bld.cells) {
          const i = k % N, j = (k / N) | 0;
          for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
            const ii = i + di, jj = j + dj;
            if (ii >= 0 && jj >= 0 && ii < N && jj < N) this.yard[jj * N + ii] = bld.type === 'market' ? 0 : 170;
          }
        }
      }
    }
    for (let k = 0; k < N * N; k++) {
      D[k * 4] = Math.min(255, (W[k] / (ROAD_WEAR * 1.4)) * 255);
      D[k * 4 + 1] = C[k] ? 255 : 0;
      D[k * 4 + 2] = this.yard[k];
      D[k * 4 + 3] = 255;
    }
    this.roadTex.needsUpdate = true;
  }
}
