// The camera: draws the scene into an HDR target, then adds contact shade, haze with light shafts, the see-through
// things (the `air` scene), bloom and the film grade. Use render() in place of renderer.render().
import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { AIR, HAZE } from './sky.js';

const VERT = /* glsl */ `
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;
const DEPTH = /* glsl */ `
  varying vec2 vUv;
  uniform sampler2D tDepth;
  uniform mat4 uProjInv, uCamWorld;
  uniform vec2 uPx;
  vec2 texel(vec2 uv) { return (floor(uv / uPx) + 0.5) * uPx; }
  bool isSky(vec2 uv) { return texture2D(tDepth, texel(uv)).r > 0.99999; }
  vec3 viewPos(vec2 uv) {
    uv = texel(uv);
    vec4 p = uProjInv * vec4(vec3(uv, texture2D(tDepth, uv).r) * 2.0 - 1.0, 1.0);
    return p.xyz / p.w;
  }
`;

// Half size: r = contact shade (1 = open), g = how much sunlight the haze on the way there gets (shadows make shafts).
// Both are dithered over 4x4 pixels, which COMPOSE averages away.
const SHADE = /* glsl */ `
  ${DEPTH}
  ${HAZE}
  uniform highp sampler2DShadow tShadow;
  uniform mat4 uShadowMat;
  uniform vec3 uKeyDir;
  uniform float uKey;
  float bayer(vec2 p) {
    ivec2 i = ivec2(p) & 3;
    int x = i.x ^ i.y, y = i.y;
    return (float((x & 1) * 8 + (y & 1) * 4 + (x >> 1) * 2 + (y >> 1)) + 0.5) / 16.0;
  }
  void main() {
    vec2 uv = vUv - 0.5 * uPx;
    if (isSky(uv)) { gl_FragColor = vec4(1.0); return; }
    vec3 P = viewPos(uv);
    float dither = bayer(gl_FragCoord.xy);
    // the flatter of the two neighbours each way, so normals hold at edges
    vec3 a = viewPos(uv + vec2(uPx.x, 0.0)) - P, b = P - viewPos(uv - vec2(uPx.x, 0.0));
    vec3 c = viewPos(uv + vec2(0.0, uPx.y)) - P, d = P - viewPos(uv - vec2(0.0, uPx.y));
    vec3 N = normalize(cross(abs(a.z) < abs(b.z) ? a : b, abs(c.z) < abs(d.z) ? c : d));
    float reach = 0.9 + 0.012 * -P.z, shut = 0.0; // metres; grows with distance so walls and woods still ground from afar
    for (int i = 0; i < TAPS; i++) {
      float f = (float(i) + dither) / float(TAPS), t = float(i) * 2.39996 + dither * 6.2832;
      vec3 v = viewPos(uv + vec2(cos(t), sin(t)) * f * f * reach * vec2(uPx.x / uPx.y, 1.0) * 0.8 / max(-P.z, 0.4)) - P;
      float l = length(v) + 1e-4;
      shut += max(0.0, dot(N, v) / l - 0.12) * smoothstep(reach * 2.0, reach * 0.5, l);
    }
    vec3 eye = uCamWorld[3].xyz, r = (uCamWorld * vec4(P, 1.0)).xyz - eye; // cameraPosition is the quad's own camera here
    float L = length(r), E = min(L, 160.0), lit = 0.0, sum = 1e-6;
    r /= L;
    for (int i = 0; i < RAYS; i++) {
      float f = (float(i) + dither) / float(RAYS);
      vec3 p = eye + r * E * f * f;
      float w = f * airAt(p.y);
      vec3 s = (uShadowMat * vec4(p, 1.0)).xyz;
      bool inside = all(greaterThan(s, vec3(0.0))) && all(lessThan(s, vec3(1.0)));
      lit += w * (inside ? texture(tShadow, s) : 1.0);
      sum += w;
    }
    // the sun's share of the haze light, most when looking toward it; past E the air counts as lit
    float share = uKey * (0.25 + 0.6 * pow(max(dot(r, uKeyDir), 0.0), 6.0)) * E / L;
    gl_FragColor = vec4(1.0 - shut * 2.2 / float(TAPS), 1.0 - share * (1.0 - lit / sum), 0.0, 1.0);
  }
`;

const COMPOSE = /* glsl */ `
  ${DEPTH}
  ${HAZE}
  uniform sampler2D tColor, tShade;
  void main() {
    vec3 col = texture2D(tColor, vUv).rgb;
    if (!isSky(vUv)) {
      vec3 P = viewPos(vUv);
      vec2 s = vec2(0.0);
      float sum = 0.0;
      for (int y = -1; y <= 2; y++) for (int x = -1; x <= 2; x++) {
        vec2 q = vUv + (vec2(x, y) - 0.5) * uPx * 2.0;
        float w = 1.0 / (0.02 + abs(viewPos(q).z - P.z) / -P.z * 12.0);
        s += texture2D(tShade, q).rg * w;
        sum += w;
      }
      s /= sum;
      vec4 h = haze((uCamWorld * vec4(P, 1.0)).xyz);
      col = col * pow(s.r, 1.6) * h.a + h.rgb * (1.0 - h.a) * s.g;
    }
    gl_FragColor = vec4(col, 1.0);
  }
`;

const COPY = /* glsl */ `
  varying vec2 vUv;
  uniform sampler2D tColor;
  void main() { gl_FragColor = vec4(clamp(texture2D(tColor, vUv).rgb, 0.0, 18.0), 1.0); }
`;

const FILM = /* glsl */ `
  varying vec2 vUv;
  uniform sampler2D tColor, tBloom;
  uniform float uTime;
  void main() {
    vec2 d = vUv - 0.5;
    vec3 c = texture2D(tColor, vUv).rgb + texture2D(tBloom, vUv).rgb;
    c *= 1.0 - 0.35 * smoothstep(0.08, 0.6, dot(d, d));
    gl_FragColor = vec4(c, 1.0);
    #include <tonemapping_fragment>
    c = pow(max(gl_FragColor.rgb, 0.0), vec3(CONTRAST));
    c = max(mix(vec3(dot(c, vec3(0.2126, 0.7152, 0.0722))), c, SATURATION), 0.0);
    gl_FragColor.rgb = c;
    #include <colorspace_fragment>
    float grain = fract(sin(dot(gl_FragCoord.xy + fract(uTime) * 91.7, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
    gl_FragColor.rgb += grain * 0.025;
  }
`;

// Quality step-down for slow machines (main.js): the steps in order, those left out that would change nothing at this
// pixel ratio.
export const ladder = (ratio) => [{ ratio: 1.5 }, { ratio: 1.25 }, { shadow: 2048 }, { shade: 0.5 }, { ratio: 1 }].filter((s) => !(s.ratio >= ratio));
const JUDGED = 90, WARM_MS = 3000, HITCH_MS = 250, SLOW_MS = 1000 / 45;
export const UNJUDGED = { warm: 0, n: 0, sum: 0, step: 0, before: 0, useless: 0, long: false };
// The state after one more drawn frame that took ms: one step down (of `steps`) when 90 frames average under 45 per
// second, then 90 new ones are judged. Two steps in a row that did not make frames 5 % faster end it (a 30 Hz screen,
// a slow CPU). The first 3 s, a lone hitch and a hidden tab do not count. It never steps up.
export function judge(q, ms, steps, hidden) {
  if (hidden) return q;
  const long = ms > HITCH_MS;
  if (long && !q.long) return { ...q, long };
  if (q.warm < WARM_MS) return { ...q, long, warm: q.warm + ms };
  const n = q.n + 1, sum = q.sum + ms;
  if (n < JUDGED) return { ...q, long, n, sum };
  const mean = sum / n, useless = !q.before ? q.useless : mean > q.before * 0.95 ? q.useless + 1 : 0; // before: the average that led to the last step
  const down = useless < 2 && q.step < steps && mean > SLOW_MS;
  return { ...q, long, n: 0, sum: 0, useless, step: q.step + (down ? 1 : 0), before: down ? mean : 0 };
}

export class Look {
  // air: the scene of see-through things, drawn after the haze since they write no depth; key: the shadow-casting light
  constructor(renderer, scene, camera, air, key) {
    Object.assign(this, { renderer, scene, camera, air, key });
    const half = { type: THREE.HalfFloatType, depthBuffer: false };
    this.main = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4, depthTexture: new THREE.DepthTexture(1, 1, THREE.UnsignedIntType) });
    this.shade = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    this.small = new THREE.WebGLRenderTarget(1, 1, half);
    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.25, 0.5, 1);
    this.bloom.renderToScreen = false;
    this.uniforms = {
      ...AIR,
      tColor: { value: this.main.texture }, tDepth: { value: this.main.depthTexture }, tShade: { value: this.shade.texture },
      tBloom: { value: this.bloom.renderTargetsHorizontal[0].texture }, tShadow: { value: null },
      uProjInv: { value: camera.projectionMatrixInverse }, uCamWorld: { value: camera.matrixWorld }, uPx: { value: new THREE.Vector2() },
      uShadowMat: { value: key.shadow.matrix }, uKeyDir: { value: new THREE.Vector3() }, uKey: { value: 0 },
    };
    const pass = (fragmentShader, o) => new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader, uniforms: this.uniforms, depthTest: false, depthWrite: false, ...o });
    this.shadeMat = pass(SHADE);
    this.shadeSamples(1);
    this.copyMat = pass(COPY);
    this.filmMat = pass(FILM, { defines: { CONTRAST: '1.32', SATURATION: '1.2' } });
    this.quad = new FullScreenQuad();
    // first thing in the air scene, not a pass of its own: resolving the 4x target after a pass drops its samples
    const compose = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), pass(COMPOSE, { transparent: true, blending: THREE.NoBlending, fog: false }));
    compose.frustumCulled = false;
    compose.renderOrder = -1;
    air.add(compose);
  }
  resize() {
    // at least 1 px: a minimised window can report 0
    const { x: w, y: h } = this.renderer.getDrawingBufferSize(new THREE.Vector2()).max(new THREE.Vector2(1, 1)), w2 = Math.max(1, w >> 1), h2 = Math.max(1, h >> 1);
    this.main.setSize(w, h);
    this.shade.setSize(w2, h2);
    this.small.setSize(w2, h2);
    this.bloom.setSize(w2, h2);
    this.uniforms.uPx.value.set(1 / w, 1 / h);
  }
  // the share of the full contact shade and light shaft samples to take
  shadeSamples(k) {
    this.shadeMat.defines = { TAPS: 12 * k, RAYS: 16 * k };
    this.shadeMat.needsUpdate = true;
  }
  pass(material, target) {
    this.quad.material = material;
    this.renderer.setRenderTarget(target);
    this.quad.render(this.renderer);
  }
  render() {
    const { renderer: r, camera, key, uniforms: u } = this;
    r.setRenderTarget(this.main);
    r.render(this.scene, camera);
    u.tShadow.value = key.shadow.map.depthTexture;
    u.uKeyDir.value.subVectors(key.position, key.target.position).normalize();
    u.uKey.value = Math.min(1, key.intensity / 3);
    this.pass(this.shadeMat, this.shade);
    r.setRenderTarget(this.main);
    r.autoClear = false;
    r.render(this.air, camera);
    r.autoClear = true;
    this.pass(this.copyMat, this.small);
    this.bloom.threshold = THREE.MathUtils.lerp(4, 0.7, AIR.uNight.value); // only fire, lamps and the sun, never snow or plaster
    this.bloom.render(r, null, this.small);
    this.pass(this.filmMat, null);
  }
}
