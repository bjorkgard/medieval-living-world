// Terrain meshes (detailed inner grid + low-res outer ring to the horizon) with a splat shader:
// grass/forest floor/sand/rock/mud, worn paths -> dirt roads -> cobbles, season tint and snow. The scans (scans.js) only
// add detail around the colours set here, so the ground looks plain, not wrong, until they have loaded.
import * as THREE from 'three';
import { N, VN, CELL, HALF, SIZE } from '../world/terrain.js';
import { ROAD_WEAR } from '../sim/roads.js';
import { G } from './env.js';
import { scan } from './scans.js';

// Layers of the ground's texture arrays (GRASS.. in the shader) and each scan's mean linear colour, which is divided out.
const GROUND = [
  ['leafy_grass', [0.320, 0.236, 0.106]],
  ['brown_mud_leaves_01', [0.139, 0.100, 0.038]], // leafy: under the trees
  ['forest_ground_04', [0.152, 0.109, 0.064]], // bare stony soil: paths and yards
  ['rock_face_03', [0.232, 0.146, 0.084]],
  ['coast_sand_01', [0.227, 0.174, 0.110]],
  ['cobblestone_floor_08', [0.302, 0.275, 0.231]],
];
const PX = 1024; // scan size

const SEASON_GRASS = [
  // [A, B] per season: spring, summer, autumn, winter
  [[0.070, 0.115, 0.030], [0.125, 0.155, 0.048]],
  [[0.056, 0.084, 0.024], [0.105, 0.120, 0.044]],
  [[0.100, 0.095, 0.036], [0.165, 0.130, 0.056]],
  [[0.105, 0.100, 0.065], [0.145, 0.130, 0.090]],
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
  uniform highp sampler2DArray uGround; // rgb colour, a contact shade
  uniform highp sampler2DArray uGroundN; // rg normal (g towards +v), b roughness
  uniform float uScans;
  const int GRASS = 0, FLOOR = 1, MUD = 2, ROCK = 3, SAND = 4, COBBLE = 5;
  const vec3 MEAN[6] = vec3[6](${GROUND.map(([, m]) => `vec3(${m.map((v) => v.toFixed(3))})`)});
  const mat2 TURN = mat2(0.8, 0.6, -0.6, 0.8);
  struct Ground { vec3 tint; vec2 bump; float ao; float rough; };
  // Scan l, size metres wide: its colour relative to its mean, hue = how much of the scan's own hue that keeps (0-1).
  // Noise m swaps between two layings, the second turned and (wide) times as large, so no repeat shows. d: dFdx, dFdy of p.
  Ground ground(int l, vec2 p, vec4 d, float size, float wide, float hue, float m) {
    d /= size;
    float px = max(dot(d.xy, d.xy), dot(d.zw, d.zw)); // a pixel wider than a third of the scan sees only its mean
    if (uScans < 0.5 || px > 0.1) return Ground(vec3(1.0), vec2(0.0), 0.8, 0.95);
    vec4 c = vec4(0.0), n = vec4(0.0);
    vec2 b = vec2(0.0);
    if (m < 1.0) {
      vec3 q = vec3(p / size, float(l));
      c = textureGrad(uGround, q, d.xy, d.zw) * (1.0 - m);
      n = textureGrad(uGroundN, q, d.xy, d.zw);
      b = (n.xy * 2.0 - 1.0) * (1.0 - m);
      n *= 1.0 - m;
    }
    if (m > 0.0) {
      vec3 q = vec3(TURN * p / (size * wide) + 0.37, float(l));
      d /= wide;
      vec4 k = textureGrad(uGroundN, q, TURN * d.xy, TURN * d.zw);
      c += textureGrad(uGround, q, TURN * d.xy, TURN * d.zw) * m;
      b += ((k.xy * 2.0 - 1.0) * TURN) * m;
      n += k * m;
    }
    vec3 t = min(c.rgb / MEAN[l], vec3(3.0));
    return Ground(mix(vec3(dot(t, vec3(0.3, 0.6, 0.1))), t, hue), b, c.a, n.b);
  }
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
    vec3 c = mix(vec3(0.25,0.23,0.20), vec3(0.37,0.34,0.30), t) * (0.85 + 0.3*tHash(id+3.1));
    return mix(vec3(0.10,0.09,0.07), c, edge);
  }
`;

const TERRAIN_COLOR = /* glsl */ `
  vec3 tBump = vec3(0.0); // world-space tilt of the normal
  {
    vec2 wp = tWP.xz;
    vec4 dp = vec4(dFdx(wp), dFdy(wp));
    vec3 dX = dFdx(tWP), dY = dFdy(tWP);
    float h = tWP.y;
    float slope = 1.0 - clamp(tWN.y, 0.0, 1.0);
    float n1 = tFbm(wp * 0.035), n2 = tNoise(wp * 0.45), n3 = tNoise(wp * 2.7), n4 = tFbm(wp * 0.16 + 7.0);
    float swap = smoothstep(0.42, 0.58, n2 * 0.7 + n3 * 0.3);
    float rough = 0.95;
    Ground s;
    vec3 grass = mix(uGrassA, uGrassB, smoothstep(0.25, 0.75, n1));
    grass *= 0.60 + n1 * 0.24 + n4 * 0.36 + n2 * 0.10 + n3 * 0.06;
    // meadow flecks (flowers in spring/summer, dry tufts otherwise)
    vec2 fc = floor(wp * 3.0);
    float fl = step(0.985, tHash(fc)) * (1.0 - smoothstep(0.2, 0.4, length(wp * 3.0 - fc - 0.5)));
    // borders between grounds: ragged by noise, and by the grain of the scans themselves below
    float rag = (n3 - 0.5) * 0.5 + (tNoise(wp * 7.3) - 0.5) * 0.3;
    float wood = smoothstep(-0.02, 0.22, tForest + rag * 0.12) * 0.85;
    vec3 col = vec3(0.0);
    if (wood < 1.0) {
      s = ground(GRASS, wp, dp, 2.0, 2.7, 0.55, swap);
      col = mix(grass * s.tint, mix(vec3(0.34,0.30,0.14), vec3(0.30,0.18,0.27), tHash(fc + 2.0)), fl * uSpring * 0.7 * (1.0 - smoothstep(0.0, 0.1, tForest)));
      tBump = vec3(s.bump, 0.0).xzy;
    }
    if (wood > 0.0) {
      s = ground(FLOOR, wp, dp, 1.3, 2.7, 0.7, swap);
      vec3 floorC = mix(vec3(0.050,0.056,0.027), vec3(0.085,0.066,0.040), n2) * (0.75 + n4 * 0.5);
      col = mix(col, floorC * s.tint, wood);
      tBump = mix(tBump, vec3(s.bump, 0.0).xzy, wood);
    }
    float beach = 1.0 - smoothstep(0.5, 1.4 + n1 * 1.2, h + rag * 0.5);
    if (beach > 0.0) {
      s = ground(SAND, wp, dp, 3.0, 2.3, 0.7, swap);
      vec3 sand = mix(vec3(0.52,0.46,0.34), vec3(0.43,0.38,0.28), n2) * (0.7 + n4 * 0.55);
      sand = mix(sand, vec3(0.28,0.25,0.18), 1.0 - smoothstep(-0.4, 0.2, h));
      sand = mix(sand, vec3(0.17,0.16,0.12), 1.0 - smoothstep(-2.2, -0.7, h));
      col = mix(col, sand * s.tint, beach);
      tBump = mix(tBump, vec3(s.bump, 0.0).xzy, beach);
      rough = mix(rough, s.rough, beach);
    }
    float rk = smoothstep(0.30, 0.42, slope + (n2 - 0.5) * 0.18 + rag * 0.14);
    if (rk > 0.0) {
      // seen from the side it faces, or the scan would smear down the slope; a 9 times larger laying gives the cliffs form
      bool side = abs(tWN.x) + (n4 - 0.5) * 0.3 > abs(tWN.z);
      vec2 rp = side ? tWP.zy : tWP.xy;
      vec4 rd = side ? vec4(dX.zy, dY.zy) : vec4(dX.xy, dY.xy);
      s = ground(ROCK, rp, rd, 4.0, 1.7, 0.5, swap);
      Ground big = ground(ROCK, rp + 11.0, rd, 37.0, 1.6, 0.5, smoothstep(0.4, 0.6, n1));
      vec3 rock = mix(vec3(0.24,0.235,0.22), vec3(0.35,0.34,0.32), n3) * (0.38 + n1 * 0.35 + n4 * 0.45);
      vec2 tilt = s.bump + big.bump * 0.8;
      col = mix(col, rock * s.tint * big.tint, rk);
      tBump = mix(tBump, side ? vec3(0.0, tilt.y, tilt.x) : vec3(tilt, 0.0), rk);
      rough = mix(rough, s.rough, rk);
    }
    // the road grid has 2 m cells: look it up off-centre so that no straight edge or corner shows
    vec2 off = vec2(n2 - 0.5, tNoise(wp * 0.45 + 31.0) - 0.5) * 1.8 + vec2(n3 - 0.5, tNoise(wp * 2.7 + 17.0) - 0.5) * 0.9;
    vec4 road = texture2D(uRoad, (wp + off + ${HALF.toFixed(1)}) / ${SIZE.toFixed(1)});
    float w = road.r;
    float pathA = smoothstep(0.14, 0.28, w + rag * 0.22);
    float yard = smoothstep(0.3, 0.5, road.b + rag * 0.4);
    float mud = max(pathA * (1.0 - rk * 0.6), yard * 0.8);
    float cobA = 0.0;
    if (mud + road.g > 0.0) {
      s = ground(MUD, wp, dp, 2.0, 2.3, 0.6, swap);
      vec3 dirt = mix(vec3(0.24,0.18,0.12), vec3(0.17,0.13,0.085), n2) * (0.70 + n4 * 0.72);
      dirt *= mix(1.06, mix(1.08, 0.78, smoothstep(0.45, 1.0, w)), pathA);
      col = mix(col, dirt * s.tint, mud);
      tBump = mix(tBump, vec3(s.bump, 0.0).xzy, mud);
      rough = mix(rough, s.rough, mud);
      if (road.g > 0.0) {
        s = ground(COBBLE, wp, dp, 2.0, 1.0, 0.6, smoothstep(0.48, 0.52, n1 * 0.5 + n4 * 0.5));
        float edge;
        vec3 cob = uScans > 0.5 ? vec3(0.255,0.24,0.21) * s.tint * (0.6 + n4 * 0.75) : cobble(wp, edge);
        cobA = smoothstep(0.44, 0.56, road.g + rag * 0.3 + (s.ao - 0.8) * 0.8); // stones stand out of the dirt, joints fill first
        col = mix(col, cob, cobA);
        tBump = mix(tBump, vec3(s.bump, 0.0).xzy, cobA);
        rough = mix(rough, s.rough, cobA);
      }
    }
    float snowBase = uSnow * smoothstep(0.45, 0.8, tWN.y) * smoothstep(-0.2, 0.6, h);
    float sn = clamp(smoothstep(0.05, 0.4, snowBase + (n2 - 0.5) * 0.3 * uSnow - (pathA * 0.45 + cobA * 0.3) * uSnow), 0.0, 1.0);
    col = mix(col, vec3(0.82, 0.84, 0.89) * (0.92 + n3 * 0.08), sn);
    col *= 1.0 - uWet * 0.22 * (1.0 - sn);
    tBump *= 1.0 - sn * 0.8;
    diffuseColor.rgb = col;
    roughnessFactor = mix(rough, 0.55, max(sn * 0.6, uWet * 0.6));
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
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n' + TERRAIN_COLOR)
      .replace('#include <normal_fragment_maps>', 'normal = normalize(normal + mat3(viewMatrix) * tBump);');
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
    this.scans = GROUND.map(([slug]) => ['diff', 'nor', 'arm'].map((m) => scan(slug, m)));
    this.packed = 0; // ground layers copied into the texture arrays so far
    this.uniforms = { uGrassA: { value: new THREE.Vector3() }, uGrassB: { value: new THREE.Vector3() },
      uGround: { value: null }, uGroundN: { value: null }, uScans: { value: 0 } };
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

  // One layer of the ground arrays (a sampler per scan would pass WebGL's limit of 16); after the last one they show.
  packScans() {
    const ctx = Object.assign(document.createElement('canvas'), { width: PX, height: PX }).getContext('2d', { willReadFrequently: true });
    const [d, n, a] = this.scans[this.packed].map((t) => {
      ctx.drawImage(t.image, 0, 0, PX, PX);
      return ctx.getImageData(0, 0, PX, PX).data;
    });
    const size = PX * PX * 4, at = this.packed * size;
    this.arrays ||= [0, 1].map(() => new Uint8Array(size * GROUND.length));
    const [col, nor] = this.arrays;
    for (let i = 0; i < size; i += 4) {
      col[at + i] = d[i]; col[at + i + 1] = d[i + 1]; col[at + i + 2] = d[i + 2]; col[at + i + 3] = a[i];
      nor[at + i] = n[i]; nor[at + i + 1] = 255 - n[i + 1]; nor[at + i + 2] = a[i + 1]; // row 0 is v = 0 here, so green turns round
    }
    if (++this.packed < GROUND.length) return;
    [this.uniforms.uGround.value, this.uniforms.uGroundN.value] = this.arrays.map((data, i) => {
      const t = new THREE.DataArrayTexture(data, PX, PX, GROUND.length);
      if (!i) t.colorSpace = THREE.SRGBColorSpace;
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.magFilter = THREE.LinearFilter;
      t.minFilter = THREE.LinearMipmapLinearFilter;
      t.generateMipmaps = true;
      t.anisotropy = 8;
      t.needsUpdate = true;
      return t;
    });
    this.uniforms.uScans.value = 1;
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
    if (this.packed < GROUND.length && this.scans.flat().every((t) => t.version > 0)) this.packScans(); // a layer a frame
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
