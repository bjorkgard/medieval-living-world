// Sky dome (gradient, sun, moon, stars, drifting clouds), sun/moon light with camera-following shadows, haze.
import * as THREE from 'three';
import { smoothstep, lerp } from '../core/rng.js';
import { G } from './env.js';

// Uniforms the dome, the haze and the see-through materials share, set by SkyView.update.
export const AIR = {
  uTop: { value: new THREE.Color() }, uHor: { value: new THREE.Color() }, uSunCol: { value: new THREE.Color() }, uSunDir: { value: new THREE.Vector3() },
  uNight: { value: 0 }, uCloud: { value: 0 }, uSunVis: { value: 1 }, uTime: { value: 0 }, uHaze: { value: 0.002 },
};

// skyBase: the dome without disc, stars and clouds. haze(world position): rgb = the light of the air on the way there,
// a = the share of the surface that still shows. The air takes the dome's own colour in that direction, so land and
// sea melt into it. It thins with height over the sea (views from above stay clear), hardly touches the nearest 30 m
// (they keep true black) and closes before the map ends.
export const HAZE = /* glsl */ `
  uniform vec3 uTop, uHor, uSunDir, uSunCol;
  uniform float uCloud, uSunVis, uHaze;
  vec3 skyBase(vec3 d) {
    float sd = max(dot(d, uSunDir), 0.0);
    return mix(uHor, uTop, pow(clamp(d.y, 0.0, 1.0), 0.42)) + uSunCol * (pow(sd, 6.0) * 0.22 + pow(sd, 48.0) * 0.5) * (1.0 - uCloud * 0.6) * uSunVis;
  }
  float airAt(float y) { return exp(-max(y, 0.0) / 28.0); }
  vec4 haze(vec3 p) {
    vec3 r = p - cameraPosition;
    float L = length(r), k = (max(p.y, 0.0) - max(cameraPosition.y, 0.0)) / 28.0;
    float mean = abs(k) < 1e-3 ? airAt(p.y) : (airAt(cameraPosition.y) - airAt(p.y)) / k;
    r /= L;
    return vec4(skyBase(normalize(vec3(r.x, max(r.y, 0.0), r.z))), exp(-uHaze * L * L / (L + 120.0) * mean - pow(L / 1300.0, 4.0)));
  }
`;

const VERT = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = position;
    vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    gl_Position = p.xyww;
  }
`;
const FRAG = /* glsl */ `
  ${HAZE}
  uniform vec3 uMoonDir;
  uniform float uNight, uTime, uComet;
  uniform vec3 uCometHead, uCometTail;
  varying vec3 vDir;
  float sHash(vec3 p){ return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
  float sHash2(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float sNoise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
    return mix(mix(sHash2(i), sHash2(i+vec2(1,0)), f.x), mix(sHash2(i+vec2(0,1)), sHash2(i+vec2(1,1)), f.x), f.y); }
  float sFbm(vec2 p){ float s=0.0, a=0.5; for(int i=0;i<5;i++){ s+=a*sNoise(p); p*=2.07; a*=0.5; } return s; }
  void main() {
    vec3 d = normalize(vDir);
    float y = d.y;
    vec3 col = skyBase(d);
    float sd = max(dot(d, uSunDir), 0.0);
    col += uSunCol * smoothstep(0.99955, 0.99975, sd) * 14.0 * (1.0 - uCloud * 0.95) * uSunVis;
    float md = dot(d, uMoonDir);
    float moon = smoothstep(0.99935, 0.9996, md);
    vec3 mp = d - uMoonDir;
    float craters = sNoise(mp.xy * 900.0) * 0.25 + 0.75;
    col += vec3(0.85, 0.88, 0.95) * moon * craters * uNight * (1.0 - uCloud * 0.8) * 1.6;
    col += vec3(0.35, 0.42, 0.6) * pow(max(md, 0.0), 60.0) * uNight * 0.25;
    // stars
    vec3 sp = d * 260.0;
    vec3 cell = floor(sp);
    float h = sHash(cell);
    float tw = 0.6 + 0.4 * sin(uTime * (2.0 + h * 5.0) + h * 40.0);
    float star = step(0.9975, h) * smoothstep(0.45, 0.1, length(fract(sp) - 0.5)) * tw;
    col += vec3(0.9, 0.92, 1.0) * star * uNight * (1.0 - uCloud) * smoothstep(0.02, 0.25, y) * 1.4;
    // comet (sim event): a bright head and a tail fanning out behind it
    if (uComet > 0.0) {
      vec3 ab = uCometTail - uCometHead;
      float ct = clamp(dot(d - uCometHead, ab) / dot(ab, ab), 0.0, 1.0);
      float cd = length(d - uCometHead - ab * ct), w = 0.002 + 0.016 * ct;
      float glow = exp(-cd * cd / (w * w)) * (1.0 - ct) * (1.0 - ct) * 1.3 + smoothstep(0.99985, 0.99999, dot(d, uCometHead)) * 3.0;
      col += vec3(0.75, 0.9, 1.0) * glow * uComet * (1.0 - uCloud * 0.7);
    }
    // clouds on a virtual plane
    if (y > 0.0) {
      vec2 cp = d.xz / (y + 0.12) * 1.6;
      vec2 drift = vec2(uTime * 0.012, uTime * 0.004);
      float c = sFbm(cp * 0.55 + drift);
      float cover = smoothstep(0.62 - uCloud * 0.45, 0.95 - uCloud * 0.35, c) * smoothstep(0.0, 0.18, y);
      float shade = sFbm(cp * 0.55 + drift + uSunDir.xz * 0.06);
      vec3 lit = mix(uHor * 1.05, vec3(1.0), 0.35) * (0.55 + 0.6 * (1.0 - uNight)) + uSunCol * pow(sd, 4.0) * 0.6 * uSunVis;
      vec3 cloudCol = mix(lit, lit * 0.55, smoothstep(0.4, 0.9, shade) * (0.5 + uCloud * 0.5));
      cloudCol = mix(cloudCol, vec3(0.03, 0.035, 0.05), uNight * 0.85);
      col = mix(col, cloudCol, cover * (0.75 + uCloud * 0.25));
    }
    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const C = (r, g, b) => new THREE.Color(r, g, b);
const addS = (t, c, k) => { t.r += c.r * k; t.g += c.g * k; t.b += c.b * k; return t; };
const PAL = {
  dayTop: C(0.16, 0.36, 0.78), dayHor: C(0.62, 0.75, 0.9),
  setTop: C(0.2, 0.24, 0.48), setHor: C(1.0, 0.52, 0.28),
  nightTop: C(0.008, 0.014, 0.04), nightHor: C(0.03, 0.05, 0.1),
  grey: C(0.55, 0.58, 0.62),
};

export class SkyView {
  // air: the scene of see-through things (Look); its fog is for its built-in materials, the others use haze()
  constructor(scene, renderer, air) {
    this.air = air;
    this.renderer = renderer;
    this.uniforms = {
      ...AIR, uMoonDir: { value: new THREE.Vector3() },
      uComet: { value: 0 }, uCometHead: { value: new THREE.Vector3(0, 1, 0) }, uCometTail: { value: new THREE.Vector3(0, 1, 0) },
    };
    const dome = new THREE.Mesh(new THREE.SphereGeometry(3000, 48, 24), new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG, uniforms: this.uniforms, side: THREE.BackSide, depthWrite: false, fog: false,
    }));
    dome.frustumCulled = false;
    dome.renderOrder = -1;
    this.dome = dome;
    scene.add(dome);

    this.light = new THREE.DirectionalLight(0xffffff, 3);
    this.light.castShadow = true;
    const sc = this.light.shadow.camera;
    sc.left = -75; sc.right = 75; sc.top = 75; sc.bottom = -75; sc.near = 1; sc.far = 500;
    this.light.shadow.mapSize.set(4096, 4096);
    this.light.shadow.bias = -0.0001;
    this.light.shadow.normalBias = 0.06;
    this.light.shadow.radius = 3;
    scene.add(this.light, this.light.target);
    this.hemi = new THREE.HemisphereLight(0xbcd4ff, 0x4a3f2a, 1.1);
    scene.add(this.hemi);
    air.fog = new THREE.FogExp2(0xaabbcc, 0.002);

    this.top = new THREE.Color();
    this.horizon = new THREE.Color();
    this.ambient = new THREE.Color();
    this.lightDir = new THREE.Vector3();
    this.lightColor = new THREE.Color();
    this.lightIntensity = 3;
    this.night = 0;
  }

  // dayFrac 0 = midnight; seasonPos continuous 0..4; comet: the running comet event (sim events.js) or null
  update(dayFrac, seasonPos, weather, target, time, comet = null) {
    const elevMax = [0.78, 0.95, 0.66, 0.45];
    const si = Math.floor(seasonPos) % 4, sf = seasonPos % 1;
    const em = lerp(elevMax[si], elevMax[(si + 1) % 4], sf);
    const th = (dayFrac - 0.25) * Math.PI * 2;
    const sun = new THREE.Vector3(Math.cos(th) * -1, Math.sin(th) * em, -0.42).normalize();
    const moon = new THREE.Vector3(Math.cos(th + Math.PI) * -1, Math.sin(th + Math.PI) * 0.7, 0.35).normalize();
    const e = sun.y;
    const day = smoothstep(-0.02, 0.32, e);
    const night = smoothstep(0.02, -0.2, e);
    const set = Math.max(0, 1 - day - night);
    const cloud = weather.cloud;
    const top = new THREE.Color().setRGB(0, 0, 0);
    addS(addS(addS(top, PAL.dayTop, day), PAL.setTop, set), PAL.nightTop, night);
    const hor = new THREE.Color().setRGB(0, 0, 0);
    addS(addS(addS(addS(hor, PAL.dayHor, day), PAL.setHor, set * (1 - cloud * 0.6)), PAL.dayHor, set * cloud * 0.6), PAL.nightHor, night);
    const bright = 0.12 + 0.88 * (1 - night);
    const grey = PAL.grey.clone().multiplyScalar(bright * (0.9 - weather.precip * 0.25));
    top.lerp(grey, cloud * 0.75);
    hor.lerp(grey.clone().multiplyScalar(1.05), cloud * 0.6);
    this.top.copy(top);
    this.horizon.copy(hor);
    this.night = night;

    const u = this.uniforms;
    u.uTop.value.copy(top);
    u.uHor.value.copy(hor);
    u.uSunDir.value.copy(sun);
    u.uMoonDir.value.copy(moon);
    const sunCol = new THREE.Color().setRGB(1, 0.62 + 0.32 * day, 0.35 + 0.48 * day);
    u.uSunCol.value.copy(sunCol);
    u.uNight.value = night;
    u.uCloud.value = cloud;
    u.uTime.value = time;
    u.uSunVis.value = smoothstep(-0.06, 0.02, e);
    // low over the horizon in its azimuth (sky), climbing slowly across the night; fades in at dusk and out by dawn
    const cp = comet ? comet.t / comet.len : 0;
    u.uComet.value = comet ? smoothstep(0, 0.08, cp) * smoothstep(1, 0.85, cp) * night : 0;
    if (comet) {
      const a = comet.sky + (cp - 0.5) * 0.5, el = 0.08 + cp * 0.1;
      u.uCometHead.value.set(Math.sin(a) * Math.cos(el), Math.sin(el), Math.cos(a) * Math.cos(el));
      u.uCometTail.value.set(Math.sin(a + 0.35), 0.9, Math.cos(a + 0.35)).normalize().multiplyScalar(0.22).add(u.uCometHead.value).normalize();
    }

    // main light: sun by day, moon by night
    const useSun = e > -0.03;
    this.lightDir.copy(useSun ? sun : moon);
    if (useSun) {
      this.lightColor.copy(sunCol);
      this.lightIntensity = smoothstep(-0.03, 0.2, e) * 5.2 * (1 - cloud * 0.7);
    } else {
      this.lightColor.setRGB(0.55, 0.65, 1.0);
      this.lightIntensity = 0.55 * smoothstep(0.0, 0.25, moon.y) * (1 - cloud * 0.7);
    }
    const L = this.light;
    L.color.copy(this.lightColor);
    L.intensity = this.lightIntensity;
    // follow the camera target, snapped to shadow texels to avoid shimmering
    const texel = 150 / L.shadow.mapSize.x;
    const tx = Math.round(target.x / texel) * texel, tz = Math.round(target.z / texel) * texel;
    L.target.position.set(tx, target.y, tz);
    L.position.set(tx + this.lightDir.x * 200, target.y + Math.max(0.08, this.lightDir.y) * 200, tz + this.lightDir.z * 200);
    L.target.updateMatrixWorld();

    this.ambient.copy(top).lerp(hor, 0.5).multiplyScalar(1.0).add(new THREE.Color(0.04, 0.05, 0.08));
    this.hemi.color.copy(top).lerp(new THREE.Color(1, 1, 1), 0.3 * (1 - night));
    this.hemi.groundColor.setRGB(0.85, 0.78, 0.56).multiplyScalar(0.3 + 0.7 * (1 - night));
    this.hemi.intensity = 0.5 + 0.6 * (1 - night) + cloud * 0.5 + night * 0.4;

    // the light between the leaves is sunlight too: it goes as the sun sinks and comes back with the
    // moon. Snow on the ground throws enough sky light up to keep it.
    G.uLeafSky.value = lerp(1.4 + 1.6 * smoothstep(0, 0.5, e), 3, Math.max(smoothstep(0.1, 0.3, moon.y), G.uSnow.value));

    const fog = this.air.fog;
    fog.color.copy(hor).lerp(top, 0.15);
    fog.density = u.uHaze.value = 0.0023 + cloud * 0.0014 + weather.precip * (weather.kind === 'clear' || weather.kind === 'cloudy' ? 0 : 0.004);
    this.renderer.toneMappingExposure = 1.7 + night * 0.3;
  }
}
