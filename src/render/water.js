// Animated water: irregular ripples that fade into roughness with distance, the sky and (marched through the main depth
// texture) the shore mirrored by view angle, sun glitter, the bed seen through tinted water, surf by the sea, ice, rain.
import * as THREE from 'three';
import { HALF, SIZE, VN } from '../world/terrain.js';
import { G } from './env.js';
import { AIR, HAZE } from './sky.js';

// m the sea climbs and falls at its edge, and the share it takes of the swell (0.17 m at most). Together the highest wave:
// it has to stay under the floor of a moored boat (villagers.js).
const SURF = 0.06, SWELL = 0.2;
export const SEA_RISE = SURF + SWELL * 0.17;

const SHARED = /* glsl */ `
  uniform sampler2D uHeight, uOpen;
  uniform float uTime;
  const float SURF = ${SURF.toFixed(2)};
  vec2 mapUv(vec2 p) { return (p + ${HALF.toFixed(1)}) / ${SIZE.toFixed(1)}; }
  // 0 on lakes and the river, 1 on the sea
  float seaAt(vec2 p) { return smoothstep(0.24, 0.46, texture2D(uOpen, mapUv(p)).r); }
  float surfPhase(vec2 p) { return uTime * 0.8 + 2.2 * sin(p.x * 0.023 + 1.0) + 2.2 * sin(p.y * 0.027 + 0.4 * sin(p.x * 0.011)); }
`;
const VERT = /* glsl */ `
  ${SHARED}
  uniform float uLift;
  varying vec3 vWP;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    float sea = seaAt(wp.xz);
    float swell = sin(wp.x * 0.07 + uTime * 0.8) * 0.05 + sin(wp.z * 0.09 - uTime * 0.65) * 0.05 + sin((wp.x + wp.z) * 0.045 + uTime * 0.45) * 0.07;
    wp.y += uLift + sea * (swell * ${SWELL.toFixed(2)} + SURF * sin(surfPhase(wp.xz))) + (1.0 - sea) * swell * 0.12;
    vWP = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;
const FRAG_HEAD = /* glsl */ `
  ${HAZE}
  ${SHARED}
  uniform sampler2D tColor, tDepth; // the scene without water and haze, as look.js drew it
  uniform mat4 uProj, uProjInv, uCamWorld;
  varying vec3 vWP;
  #include <common>
  float wHash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float wNoise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
    return mix(mix(wHash(i), wHash(i+vec2(1,0)), f.x), mix(wHash(i+vec2(0,1)), wHash(i+vec2(1,1)), f.x), f.y); }
  float sceneZ(vec2 uv) { return -uProj[3][2] / (texture2D(tDepth, uv).r * 2.0 - 1.0 + uProj[2][2]); } // in view space
  vec3 sceneAt(vec2 uv) {
    vec4 p = uProjInv * vec4(vec3(uv, texture2D(tDepth, uv).r) * 2.0 - 1.0, 1.0);
    return (uCamWorld * vec4(p.xyz / p.w, 1.0)).xyz;
  }
`;

const FRAG = /* glsl */ `
  ${FRAG_HEAD}
  uniform float uRain, uIce, uWind;
  uniform vec3 uKeyDir, uKeyCol, uAmbient; // key: the sun by day, the moon by night
  // slope of value noise
  vec2 nSlope(vec2 p) {
    vec2 i = floor(p), f = fract(p), u = f*f*f*(f*(f*6.0-15.0)+10.0), du = 30.0*f*f*(f*(f-2.0)+1.0);
    float a = wHash(i), b = wHash(i + vec2(1, 0)), c = wHash(i + vec2(0, 1)), d = wHash(i + vec2(1, 1)), k = a - b - c + d;
    return du * (vec2(b - a, c - a) + k * u.yx);
  }
  // Ripples: octaves turned against each other, each drifting its own way. What a pixel can no longer resolve is left
  // out of the slope and returned as spread (z, slope variance), so far water is rough instead of striped.
  // calm: the slope of the waves many pixels long. Things are mirrored by it, or their edges break up into dots.
  vec3 ripples(vec2 p, float sea, out vec2 calm) {
    float gusts = mix(0.35, 1.35, wNoise(p * 0.023 + uTime * 0.03) * 0.65 + wNoise(p * 0.09 - uTime * 0.05) * 0.35);
    float force = sqrt(mix(0.0012, 0.013, sea) * (0.45 + uWind)) * gusts;
    float px = max(length(dFdx(p)), length(dFdy(p))), freq = mix(0.9, 0.22, sea);
    mat2 turn = mat2(0.7986, 0.6018, -0.6018, 0.7986);
    calm = vec2(0.0);
    vec2 g = vec2(0.0), q = p, drift = vec2(0.8, 0.6);
    mat2 back = mat2(1.0);
    float spread = 0.0;
    for (int i = 0; i < 6; i++) {
      float keep = 1.0 - smoothstep(0.22, 0.7, px * freq), amp = force * (i == 0 ? 0.7 : 1.3 * pow(0.85, float(i)));
      if (keep > 0.0) {
        vec2 slope = (nSlope(q * freq + drift * uTime * sqrt(freq) * 1.1 + float(i) * 17.3) * back) * amp;
        g += slope * keep;
        calm += 0.6 * slope * (1.0 - smoothstep(0.01, 0.05, px * freq));
      }
      spread += amp * amp * 0.75 * (1.0 - keep * keep);
      q = turn * q; back = turn * back;
      drift = vec2(-drift.y, drift.x) * 0.6 + drift * 0.8;
      freq *= 2.13;
    }
    return vec3(g, spread);
  }
  vec2 rain(vec2 p, float t) {
    vec2 c = floor(p), f = fract(p) - 0.5;
    float k = fract(t + wHash(c) * 7.0), born = floor(t + wHash(c) * 7.0);
    vec2 r = f - (vec2(wHash(c + born + 3.1), wHash(c + born + 7.7)) - 0.5) * 0.5;
    float d = length(r);
    return r / max(d, 0.01) * sin((d - k * 0.32) * 55.0) * smoothstep(0.09, 0.0, abs(d - k * 0.32)) * (1.0 - k) * step(0.35, wHash(c + born));
  }
  vec3 aired(vec2 uv, float blur) { // the scene at uv with the haze look.js lays over it, smeared up and down by blur
    vec4 h = haze(sceneAt(uv));
    vec3 c = vec3(0.0);
    for (int i = -2; i <= 2; i++) c += min(texture2D(tColor, uv + vec2(0.0, float(i) * blur)).rgb, 4.0);
    return mix(h.rgb, c / 5.0, h.a);
  }
  // What the surface at p mirrors in direction r (view space): rgb times a, and a = how surely it was found. No dither:
  // the steps are the same for all pixels, and each place where the ray passes behind something is found to a hair, so
  // neighbours agree. How far behind it passes there settles, without a jump, whether it hit.
  vec4 mirror(vec3 p, vec3 r, float rough) {
    float t = 0.4, last = 0.0;
    vec4 got = vec4(0.0);
    bool behind = false;
    for (int i = 0; i < 32; i++) {
      vec3 q = p + r * t;
      vec4 c = uProj * vec4(q, 1.0);
      vec2 uv = c.xy / c.w * 0.5 + 0.5;
      if (q.z > -0.6 || uv.y < 0.0) break;
      if (uv.y > 1.0) { // past the upper edge of the picture: what stands there most likely goes on
        vec4 s = vec4(0.0);
        for (int j = -3; j <= 3; j++) { // blurred, or the last row would smear into stripes
          vec2 e = vec2(clamp(uv.x + float(j) * 0.022, 0.0, 1.0), 0.93 + 0.02 * float((j + 3) % 4));
          s += vec4(aired(e, 0.004), 1.0) * step(-900.0, sceneZ(e));
        }
        return got + (1.0 - got.a) * vec4(s.rgb / max(s.a, 1.0), 1.0) * s.a / 7.0 * 0.85;
      }
      uv.x = clamp(uv.x, 0.002, 0.998);
      float gap = sceneZ(uv) - q.z;
      bool under = gap > 0.0;
      if (under && !behind) {
        float a = last, b = t;
        for (int j = 0; j < 6; j++) {
          float m = 0.5 * (a + b), z = (p + r * m).z;
          c = uProj * vec4(p + r * m, 1.0);
          c.xy = c.xy / c.w * 0.5 + 0.5;
          c.x = clamp(c.x, 0.002, 0.998);
          float g = sceneZ(c.xy) - z;
          if (g > 0.0) { b = m; gap = g; uv = c.xy; } else a = m;
        }
        float sure = (1.0 - smoothstep(0.5, 2.5, gap - (b - a) * 2.0)) * mix(1.0, 0.85, smoothstep(0.9, 1.0, uv.y));
        got += (1.0 - got.a) * sure * vec4(aired(uv, rough * b / -(p.z + r.z * b)), 1.0);
        if (got.a > 0.84) return got;
      }
      behind = under;
      last = t;
      t = t * 1.17 + 0.1;
    }
    return got;
  }
  vec3 bounce(vec3 V, vec3 n, float sigma) {
    vec3 R = reflect(-V, n);
    R.y = max(abs(R.y), 0.01) + sigma * 0.35; // far waves lean towards the eye and mirror higher sky
    return normalize(R);
  }
  void main() {
    vec2 uv = mapUv(vWP.xz), suv = gl_FragCoord.xy / vec2(textureSize(tDepth, 0));
    float inside = step(0.0, uv.x) * step(uv.x, 1.0) * step(0.0, uv.y) * step(uv.y, 1.0);
    float depth = vWP.y - mix(-8.0, texture2D(uHeight, clamp(uv, 0.0, 1.0)).r, inside);
    if (depth < -0.3) discard; // under land: nothing below to work out
    depth = max(depth, 0.0);
    float sea = seaAt(vWP.xz), dist = distance(cameraPosition, vWP);
    vec3 V = (cameraPosition - vWP) / dist;
    vec2 calm;
    vec3 rip = ripples(vWP.xz, sea, calm) * vec3(vec2(smoothstep(0.0, 0.25, depth)), 1.0);
    vec2 g = rip.xy;
    float near = uRain * (1.0 - smoothstep(12.0, 45.0, dist)), spread = rip.z + 0.0012 + min(dist, 200.0) * 0.00003 + uRain * 0.004;
    if (near > 0.0) g += (rain(vWP.xz * 1.4, uTime * 1.1) + rain(vWP.zx * 2.3 + 5.0, uTime * 1.4)) * 0.6 * near;
    vec3 n = normalize(vec3(-g.x, 1.0, -g.y));
    float ndv = max(dot(n, V), 0.02), sigma = sqrt(spread);
    float fres = 0.02 + 0.98 * pow(1.0 - ndv, 5.0 * exp(-2.69 * sigma)) / (1.0 + 22.7 * pow(sigma, 1.5)); // mean over a rough surface
    vec3 light = uAmbient * 0.9 + uKeyCol * max(uKeyDir.y, 0.0) * 0.5;

    // the bed, bent by the ripples and dimmed by the water before it: brown-green inland, clearer and bluer at sea
    vec2 bent = suv + g * vec2(uProj[0][0], uProj[1][1]) * 0.28 * min(depth, 1.5) / dist;
    vec3 P = sceneAt(bent);
    if (P.y > vWP.y) { bent = suv; P = sceneAt(suv); }
    float path = min(distance(P, vWP), 40.0) + min(depth, 8.0) * 0.8;
    vec3 pass = exp(-path * mix(vec3(0.62, 0.42, 0.86), vec3(0.50, 0.25, 0.27), sea));
    vec3 col = texture2D(tColor, bent).rgb * 0.66 * pass /* wet ground is dark */ + mix(vec3(0.034, 0.045, 0.021), vec3(0.022, 0.045, 0.049), sea) * light * (1.0 - pass);

    vec3 up = skyBase(bounce(V, n, sigma));
    if (fres > 0.035) {
      vec4 m = mirror((viewMatrix * vec4(vWP, 1.0)).xyz, mat3(viewMatrix) * bounce(V, normalize(vec3(-calm.x, 1.0, -calm.y)), sigma), sigma * 0.5);
      up = up * (1.0 - m.a) + m.rgb;
    }
    col = mix(col, up, fres);

    // glitter: the share of wave slopes that throw the sun this way (Cox and Munk)
    vec3 H = normalize(V + uKeyDir);
    vec2 need = -H.xz / max(H.y, 0.05) - g;
    float share = exp(-dot(need, need) / (2.0 * spread)) / (6.2832 * spread) * step(0.0, uKeyDir.y);
    float glint = share * (0.02 + 0.98 * pow(1.0 - max(dot(V, H), 0.0), 5.0)) / (4.0 * pow(max(H.y, 0.2), 4.0) * max(V.y, 0.12));
    col += uKeyCol * min(glint * 1.3, 9.0) * (1.0 - uCloud * 0.9);

    // surf: crests rolling in, and a lace that runs up the beach and thins as it slides back
    float phase = surfPhase(vWP.xz), breaks = wNoise(vWP.xz * 0.13 + 3.0);
    float crest = pow(0.5 + 0.5 * sin(depth * 5.5 + phase + breaks * 5.0), 5.0) * smoothstep(1.25, 0.35, depth) * smoothstep(0.3, 0.6, breaks);
    float lip = smoothstep(mix(0.10, 0.24, 0.5 + 0.5 * sin(phase - 0.9)), 0.0, depth);
    float much = clamp(max(crest * 0.85, lip) * sea + lip * 0.16 * (1.0 - sea), 0.0, 1.0);
    if (much > 0.01) {
      vec2 fp = vWP.xz + g * 0.6;
      float blur = smoothstep(0.1, 0.5, fwidth(fp.x) + fwidth(fp.y));
      float lace = mix((1.0 - abs(2.0 * wNoise(fp * 2.1 + uTime * 0.11) - 1.0)) * 0.55 + (1.0 - abs(2.0 * wNoise(fp * 5.7 - uTime * 0.17) - 1.0)) * 0.45, 0.62, blur);
      much = smoothstep(1.02 - much * 0.85, 1.25 - much * 0.65, lace) * 0.9;
      col = mix(col, vec3(0.62, 0.64, 0.63) * light * 1.35, much);
    }
    float ice = clamp(uIce * mix(2.3, 0.5, sea) * mix(0.6, 1.25, wNoise(vWP.xz * 0.16) * 0.7 + wNoise(vWP.xz * 1.1) * 0.3), 0.0, 0.9);
    col = mix(col, mix(vec3(0.42, 0.48, 0.52), vec3(0.70, 0.75, 0.79), wNoise(vWP.xz * 0.4 + 9.0)) * light, ice * (1.0 - much));
    vec4 h = haze(vWP);
    gl_FragColor = vec4(mix(h.rgb, col, h.a), smoothstep(0.0, 0.05, depth));
  }
`;

// The strip the water has just left: whatever stands there (read from the depth texture) is darkened.
const WET = /* glsl */ `
  ${FRAG_HEAD}
  void main() {
    if (abs(vWP.y - texture2D(uHeight, clamp(mapUv(vWP.xz), 0.0, 1.0)).r) > 1.6) discard;
    vec3 P = sceneAt(gl_FragCoord.xy / vec2(textureSize(tDepth, 0)));
    float sea = seaAt(P.xz), top = mix(0.10, SURF + 0.10, sea) + (wNoise(P.xz * 0.9) - 0.5) * 0.14;
    float wet = smoothstep(top + 0.08, top - 0.10, P.y) * smoothstep(-0.6, -0.3, P.y);
    if (wet <= 0.0) discard;
    gl_FragColor = vec4(0.0, 0.0, 0.0, 0.34 * wet * haze(P).a);
  }
`;

// How open the water is round each point, 0-1: the share of water within about 70 m. Tells the sea from lakes.
const OPEN = 64;
function openness({ data }) {
  const step = (VN - 1) / OPEN, wet = new Float32Array(OPEN * OPEN), out = new Uint8Array(OPEN * OPEN), R = 4;
  for (let j = 0; j < VN - 1; j++) for (let i = 0; i < VN - 1; i++)
    if (THREE.DataUtils.fromHalfFloat(data[j * VN + i]) < -0.1) wet[Math.floor(j / step) * OPEN + Math.floor(i / step)] += 1 / step ** 2;
  const at = (v) => Math.min(OPEN - 1, Math.max(0, v)); // beyond the map the shore goes on as at its edge
  for (let j = 0; j < OPEN; j++) for (let i = 0; i < OPEN; i++) {
    let s = 0;
    for (let dj = -R; dj <= R; dj++) for (let di = -R; di <= R; di++) s += wet[at(j + dj) * OPEN + at(i + di)];
    out[j * OPEN + i] = (s / (2 * R + 1) ** 2) * 255;
  }
  const t = new THREE.DataTexture(out, OPEN, OPEN, THREE.RedFormat);
  t.magFilter = t.minFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

export class WaterView {
  constructor(scene, heightTex) {
    const geo = new THREE.PlaneGeometry(4096, 4096, 220, 220);
    geo.rotateX(-Math.PI / 2);
    this.uniforms = {
      ...AIR, uRain: { value: 0 }, uIce: { value: 0 }, uWind: G.uWind, uLift: { value: 0 },
      uKeyDir: { value: new THREE.Vector3(0, 1, 0) }, uKeyCol: { value: new THREE.Color(1, 1, 1) },
      uAmbient: { value: new THREE.Color(0.4, 0.45, 0.5) }, uHeight: { value: heightTex }, uOpen: { value: openness(heightTex.image) },
      tColor: { value: null }, tDepth: { value: null }, uProj: { value: null }, uProjInv: { value: null }, uCamWorld: { value: null },
    };
    const layer = (fragmentShader, uniforms, order) => {
      const mesh = new THREE.Mesh(geo, new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader, uniforms, transparent: true, depthWrite: false }));
      mesh.renderOrder = order; // after the haze quad (-1, look.js), before smoke, rain and glows (0)
      mesh.frustumCulled = false;
      // the target being drawn into (look.js) is multisampled: its textures hold the finished opaque scene
      mesh.onBeforeRender = (renderer, _, camera) => {
        const t = renderer.getRenderTarget(), u = this.uniforms;
        u.tColor.value = t.texture;
        u.tDepth.value = t.depthTexture;
        u.uProj.value = camera.projectionMatrix;
        u.uProjInv.value = camera.projectionMatrixInverse;
        u.uCamWorld.value = camera.matrixWorld;
      };
      scene.add(mesh);
      return mesh;
    };
    this.wet = layer(WET, { ...this.uniforms, uLift: { value: 0.32 } }, -0.6);
    this.mesh = layer(FRAG, this.uniforms, -0.5);
    this.material = this.mesh.material;
  }
  update(sky, weather) {
    const u = this.uniforms;
    u.uKeyDir.value.copy(sky.lightDir);
    u.uKeyCol.value.copy(sky.lightColor).multiplyScalar(sky.lightIntensity / 3);
    u.uAmbient.value.copy(sky.ambient);
    u.uRain.value = weather.kind === 'rain' ? weather.precip : 0;
  }
}
