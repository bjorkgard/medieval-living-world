// Animated water: swell + procedural wave normals, fresnel sky reflection, sun glint, depth tint, shore foam.
import * as THREE from 'three';
import { HALF, SIZE } from '../world/terrain.js';

const VERT = /* glsl */ `
  uniform float uTime;
  varying vec3 vWP;
  #include <fog_pars_vertex>
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    float sw = sin(wp.x * 0.07 + uTime * 0.8) * 0.05 + sin(wp.z * 0.09 - uTime * 0.65) * 0.05 + sin((wp.x + wp.z) * 0.045 + uTime * 0.45) * 0.07;
    wp.y += sw;
    vWP = wp.xyz;
    vec4 mvPosition = viewMatrix * wp;
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }
`;

const FRAG = /* glsl */ `
  uniform sampler2D uHeight;
  uniform float uTime, uCloud, uRain, uNight, uIce;
  uniform vec3 uSunDir, uSunCol, uSkyTop, uSkyHor, uAmbient;
  varying vec3 vWP;
  #include <common>
  #include <fog_pars_fragment>
  float wHash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float wNoise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
    return mix(mix(wHash(i), wHash(i+vec2(1,0)), f.x), mix(wHash(i+vec2(0,1)), wHash(i+vec2(1,1)), f.x), f.y); }
  vec2 waveGrad(vec2 p, float t) {
    vec2 g = vec2(0.0);
    vec2 d; float f, a;
    d = normalize(vec2(1.0, 0.35));  f = 0.55; a = 0.10; g += d * cos(dot(d, p) * f + t * 1.6) * a * f;
    d = normalize(vec2(-0.45, 1.0)); f = 0.9;  a = 0.06; g += d * cos(dot(d, p) * f + t * 2.1) * a * f;
    d = normalize(vec2(0.7, -0.8));  f = 1.7;  a = 0.035; g += d * cos(dot(d, p) * f + t * 2.9) * a * f;
    d = normalize(vec2(-0.9, -0.3)); f = 3.1;  a = 0.018; g += d * cos(dot(d, p) * f + t * 3.7) * a * f;
    d = normalize(vec2(0.2, 0.95));  f = 5.3;  a = 0.009; g += d * cos(dot(d, p) * f + t * 4.6) * a * f;
    float e = 0.15;
    vec2 q = p * 1.3 + vec2(t * 0.35, -t * 0.27);
    float n0 = wNoise(q), nx = wNoise(q + vec2(e, 0.0)), nz = wNoise(q + vec2(0.0, e));
    g += vec2(nx - n0, nz - n0) / e * 0.06;
    return g;
  }
  void main() {
    vec2 uv = (vWP.xz + ${HALF.toFixed(1)}) / ${SIZE.toFixed(1)};
    float inside = step(0.0, uv.x) * step(uv.x, 1.0) * step(0.0, uv.y) * step(uv.y, 1.0);
    float th = mix(-8.0, texture2D(uHeight, clamp(uv, 0.0, 1.0)).r, inside);
    float depth = max(0.0, vWP.y - th);
    vec2 g = waveGrad(vWP.xz, uTime);
    // rain ripples
    vec2 rc = floor(vWP.xz * 1.5); vec2 rf = fract(vWP.xz * 1.5) - 0.5;
    float rt = fract(uTime * 0.9 + wHash(rc) * 7.0);
    float rr = length(rf + (vec2(wHash(rc + 3.1), wHash(rc + 7.7)) - 0.5) * 0.4);
    float ring = sin((rr - rt * 0.5) * 40.0) * (1.0 - rt) * smoothstep(0.5, 0.0, rr) * step(0.6, wHash(rc + floor(uTime * 0.9)));
    g += (rf / max(rr, 0.01)) * ring * 0.25 * uRain;
    vec3 n = normalize(vec3(-g.x, 1.0, -g.y));
    vec3 V = normalize(cameraPosition - vWP);
    float ndv = max(dot(n, V), 0.0);
    float fres = 0.025 + 0.975 * pow(1.0 - ndv, 5.0);
    vec3 R = reflect(-V, n);
    vec3 sky = mix(uSkyHor, uSkyTop, pow(clamp(R.y, 0.0, 1.0), 0.5));
    vec3 deep = vec3(0.015, 0.07, 0.09), shallow = vec3(0.09, 0.27, 0.25);
    vec3 light = uAmbient * 0.9 + uSunCol * max(uSunDir.y, 0.0) * 0.5;
    vec3 body = mix(shallow, deep, smoothstep(0.0, 3.5, depth)) * light;
    // subsurface glow on wave backs facing the sun
    body += vec3(0.05, 0.16, 0.13) * pow(max(dot(-V, uSunDir) * 0.5 + 0.5, 0.0), 3.0) * max(uSunDir.y, 0.0) * 0.6;
    vec3 col = mix(body, sky, fres * 0.9);
    float spec = pow(max(dot(R, uSunDir), 0.0), 220.0) * 5.0 + pow(max(dot(R, uSunDir), 0.0), 24.0) * 0.12;
    col += uSunCol * spec * (1.0 - uCloud * 0.85);
    // shore foam: bands that roll in, broken up by noise
    float fN = wNoise(vWP.xz * 1.1 + vec2(uTime * 0.25, uTime * 0.1)) * wNoise(vWP.xz * 0.45 - uTime * 0.12);
    float band = sin(depth * 5.0 - uTime * 1.6 + wNoise(vWP.xz * 0.2) * 6.0) * 0.5 + 0.5;
    float foam = (1.0 - smoothstep(0.0, 0.6, depth)) * smoothstep(0.45, 0.85, fN * 1.6 + band * 0.45);
    foam = max(foam, 1.0 - smoothstep(0.02, 0.16, depth));
    col = mix(col, vec3(0.92, 0.96, 0.97) * (uAmbient + uSunCol * max(uSunDir.y, 0.0) * 0.6), clamp(foam, 0.0, 1.0) * 0.85);
    col = mix(col, vec3(0.75, 0.82, 0.88) * (uAmbient + uSunCol * 0.4), uIce * (1.0 - smoothstep(0.0, 1.0, foam)));
    float alpha = clamp(0.5 + smoothstep(0.0, 2.2, depth) * 0.5 + fres * 0.3 + foam, 0.0, 1.0);
    alpha *= smoothstep(0.0, 0.06, depth);
    gl_FragColor = vec4(col, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }
`;

export class WaterView {
  constructor(scene, heightTex) {
    const geo = new THREE.PlaneGeometry(4096, 4096, 220, 220);
    geo.rotateX(-Math.PI / 2);
    this.uniforms = THREE.UniformsUtils.merge([
      THREE.UniformsLib.fog,
      {
        uTime: { value: 0 }, uCloud: { value: 0 }, uRain: { value: 0 }, uNight: { value: 0 }, uIce: { value: 0 },
        uSunDir: { value: new THREE.Vector3(0, 1, 0) }, uSunCol: { value: new THREE.Color(1, 1, 1) },
        uSkyTop: { value: new THREE.Color() }, uSkyHor: { value: new THREE.Color() }, uAmbient: { value: new THREE.Color(0.4, 0.45, 0.5) },
      },
    ]);
    this.uniforms.uHeight = { value: heightTex };
    this.material = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, uniforms: this.uniforms, transparent: true, depthWrite: false, fog: true });
    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.renderOrder = 1;
    this.mesh.frustumCulled = false;
    scene.add(this.mesh);
  }
  update(time, sky, weather) {
    const u = this.uniforms;
    u.uTime.value = time;
    u.uSunDir.value.copy(sky.lightDir);
    u.uSunCol.value.copy(sky.lightColor).multiplyScalar(sky.lightIntensity / 3);
    u.uSkyTop.value.copy(sky.top);
    u.uSkyHor.value.copy(sky.horizon);
    u.uAmbient.value.copy(sky.ambient);
    u.uCloud.value = weather.cloud;
    u.uRain.value = weather.kind === 'rain' ? weather.precip : 0;
  }
}
