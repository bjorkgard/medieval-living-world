// Particles and ambience: chimney smoke, forge sparks, campfire flames, rain, snow, autumn leaves,
// lantern glows + a small pool of point lights, and bird flocks.
import * as THREE from 'three';
import { G } from './env.js';
import { AIR, HAZE } from './sky.js';

// Per-frame scratch objects, reused so update() allocates nothing.
const _M = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler();
const _p = new THREE.Vector3(), _one = new THREE.Vector3(1, 1, 1), _bird = new THREE.Vector3(0.7, 0.7, 0.7);
const BEACON_PX = 48; // least on-screen size (px) of a lighthouse fire's glow
const BEACON_SLOTS = 8; // MAX_VILLAGES is 4, one lighthouse each
const _still = [0, 0], _snowWind = [0, 0], _windV = [0, 0];

const PVERT = /* glsl */ `
  attribute float aSize; attribute float aAlpha; attribute vec3 aColor;
  varying float vAlpha; varying vec3 vColor;
  uniform float uScale;
  #ifdef USE_FOG
    ${HAZE}
    varying vec4 vHaze;
  #endif
  void main() {
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    gl_PointSize = min(aSize * uScale / -mvPosition.z, 64.0);
    vAlpha = aAlpha; vColor = aColor;
    #ifdef USE_FOG
      vHaze = haze((modelMatrix * vec4(position, 1.0)).xyz);
    #endif
  }
`;
const PFRAG = /* glsl */ `
  uniform sampler2D uTex;
  varying float vAlpha; varying vec3 vColor;
  #ifdef USE_FOG
    varying vec4 vHaze;
  #endif
  void main() {
    vec4 t = texture2D(uTex, gl_PointCoord);
    gl_FragColor = vec4(vColor, t.a * vAlpha);
    #ifdef ADDITIVE
      gl_FragColor.a *= t.a; // light adds up linearly, so a soft edge needs a steeper falloff
    #endif
    if (gl_FragColor.a < 0.003) discard;
    #ifdef USE_FOG
      gl_FragColor.rgb *= vHaze.a;
      #ifndef ADDITIVE
        gl_FragColor.rgb += vHaze.rgb * (1.0 - vHaze.a); // added light only fades
      #endif
    #endif
  }
`;

class Pool {
  constructor(scene, n, tex, additive, fog = true) {
    this.n = n;
    this.pos = new Float32Array(n * 3);
    this.vel = new Float32Array(n * 3);
    this.life = new Float32Array(n);
    this.max = new Float32Array(n);
    this.size0 = new Float32Array(n);
    this.size1 = new Float32Array(n);
    this.size = new Float32Array(n);
    this.alpha = new Float32Array(n);
    this.a0 = new Float32Array(n);
    this.col = new Float32Array(n * 3);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    g.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1));
    g.setAttribute('aAlpha', new THREE.BufferAttribute(this.alpha, 1));
    g.setAttribute('aColor', new THREE.BufferAttribute(this.col, 3));
    this.geo = g;
    this.mat = new THREE.ShaderMaterial({
      vertexShader: PVERT, fragmentShader: PFRAG,
      uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), ...AIR, uScale: { value: 600 }, uTex: { value: tex } }, // the renderer writes the fog ones
      defines: additive ? { ADDITIVE: 1 } : {},
      transparent: true, depthWrite: false, fog,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.points = new THREE.Points(g, this.mat);
    this.points.frustumCulled = false;
    scene.add(this.points);
    this.next = 0;
  }
  spawn(x, y, z, vx, vy, vz, life, s0, s1, a, r, gg, b) {
    const i = this.next;
    this.next = (this.next + 1) % this.n;
    const k = i * 3;
    this.pos[k] = x; this.pos[k + 1] = y; this.pos[k + 2] = z;
    this.vel[k] = vx; this.vel[k + 1] = vy; this.vel[k + 2] = vz;
    this.life[i] = 0; this.max[i] = life;
    this.size0[i] = s0; this.size1[i] = s1;
    this.a0[i] = a;
    this.col[k] = r; this.col[k + 1] = gg; this.col[k + 2] = b;
  }
  update(dt, drag = 0, wind = _still, rise = 0) {
    for (let i = 0; i < this.n; i++) {
      if (this.max[i] <= 0) { this.alpha[i] = 0; continue; }
      this.life[i] += dt;
      const t = this.life[i] / this.max[i];
      if (t >= 1) { this.max[i] = 0; this.alpha[i] = 0; continue; }
      const k = i * 3;
      this.vel[k] += (wind[0] - this.vel[k]) * drag * dt;
      this.vel[k + 2] += (wind[1] - this.vel[k + 2]) * drag * dt;
      this.vel[k + 1] += rise * dt;
      this.pos[k] += this.vel[k] * dt;
      this.pos[k + 1] += this.vel[k + 1] * dt;
      this.pos[k + 2] += this.vel[k + 2] * dt;
      this.size[i] = this.size0[i] + (this.size1[i] - this.size0[i]) * t;
      this.alpha[i] = this.a0[i] * Math.min(1, t * 6) * (1 - t) * (1 - t * 0.3);
    }
    for (const a of ['position', 'aSize', 'aAlpha', 'aColor']) this.geo.attributes[a].needsUpdate = true;
  }
}

export class Effects {
  // air: the scene of see-through things (Look)
  constructor(scene, tex, sim, renderer, air = scene) {
    this.scene = scene;
    this.sim = sim;
    this.smoke = new Pool(air, 2600, tex.smoke, false);
    this.sparks = new Pool(air, 500, tex.soft, true);
    this.fire = new Pool(air, 300, tex.soft, true);
    this.glow = new Pool(air, 256, tex.soft, true);
    this.beaconGlow = new Pool(air, BEACON_SLOTS, tex.soft, true, false); // fog-free: a lighthouse halo shows at any range
    this.emitters = [];
    this.lightAnchors = [];
    this.pointLights = [];
    for (let i = 0; i < 6; i++) {
      const L = new THREE.PointLight(0xffa050, 0, 18, 1.6);
      scene.add(L);
      this.pointLights.push(L);
    }
    this.makeRain(air);
    this.makeSnow(air, tex);
    this.makeLeaves(scene);
    this.makeBirds(scene);
    this.renderer = renderer;
  }

  addSmoke(p, owner) { this.emitters.push({ kind: 'smoke', p, owner: owner?.id, acc: Math.random(), b: owner }); }
  addSparks(p, owner) { this.emitters.push({ kind: 'sparks', p, owner: owner?.id, acc: 0, b: owner }); }
  addFire(p) { this.emitters.push({ kind: 'fire', p, acc: 0 }); this.emitters.push({ kind: 'smoke', p: [p[0], p[1] + 1.2, p[2]], acc: 0, thin: true }); }
  // A lighthouse fire: flames, smoke and a large glow from dusk to dawn, seen from across the map.
  addBeacon(p, owner) {
    this.emitters.push({ kind: 'beacon', p, owner: owner.id, acc: 0, b: owner });
    this.addLight(p, 0xff9a40, 'beacon', owner);
  }
  addLight(p, color, kind, owner) { this.lightAnchors.push({ p, color: new THREE.Color(color), kind, owner: owner?.id, b: owner }); }
  removeOwner(id) {
    this.emitters = this.emitters.filter((e) => e.owner !== id);
    this.lightAnchors = this.lightAnchors.filter((e) => e.owner !== id);
  }

  makeRain(scene) {
    const n = 4000;
    this.rainPos = new Float32Array(n * 6);
    this.rainSeed = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) this.rainSeed.set([(Math.random() - 0.5) * 90, Math.random() * 45, (Math.random() - 0.5) * 90], i * 3);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.rainPos, 3));
    this.rain = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0xaabbcc, transparent: true, opacity: 0.35, depthWrite: false }));
    this.rain.frustumCulled = false;
    scene.add(this.rain);
  }
  makeSnow(scene, tex) {
    this.snowPool = new Pool(scene, 5000, tex.soft, false);
    for (let i = 0; i < 5000; i++) this.snowPool.max[i] = 0;
  }
  makeLeaves(scene) {
    const g = new THREE.PlaneGeometry(0.16, 0.12);
    this.leaves = new THREE.InstancedMesh(g, new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: 0.8 }), 500);
    this.leafState = [];
    const pal = [0xa5834c, 0x98613f, 0xb89a5c, 0x7a4a33, 0xa08450];
    for (let i = 0; i < 500; i++) {
      this.leaves.setColorAt(i, new THREE.Color(pal[i % pal.length]));
      this.leafState.push({ x: 0, y: -100, z: 0, vy: 0, ph: Math.random() * 6, spin: 1 + Math.random() * 3 });
    }
    this.leaves.frustumCulled = false;
    scene.add(this.leaves);
  }
  makeBirds(scene) {
    const g = new THREE.BufferGeometry();
    // body + two wings, aWing = flap weight
    const P = [0, 0, 0.25, 0.05, 0, -0.2, -0.05, 0, -0.2, 0, 0, 0.1, 0.55, 0, -0.05, 0, 0, -0.12, 0, 0, 0.1, -0.55, 0, -0.05, 0, 0, -0.12];
    const W = [0, 0, 0, 0, 1, 0, 0, 1, 0];
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    g.setAttribute('aWing', new THREE.Float32BufferAttribute(W, 1));
    g.computeVertexNormals();
    const mat = new THREE.MeshBasicMaterial({ color: 0x1a1a20, side: THREE.DoubleSide });
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uTime = G.uTime;
      sh.vertexShader = 'uniform float uTime; attribute float aWing;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
        float ph = instanceMatrix[3].x * 3.1 + instanceMatrix[3].z * 1.7;
        transformed.y += sin(uTime * 13.0 + ph) * aWing * 0.35;`);
    };
    this.birds = new THREE.InstancedMesh(g, mat, 60);
    this.birds.frustumCulled = false;
    scene.add(this.birds);
    this.flocks = [0, 1, 2].map((i) => ({ ph: i * 2.1, n: 20, r: 40 + i * 25, h: 34 + i * 9, sp: 0.07 + i * 0.02, gull: i === 2 }));
    this.birdOff = [];
    for (let i = 0; i < 60; i++) this.birdOff.push([(Math.random() - 0.5) * 12, (Math.random() - 0.5) * 4, (Math.random() - 0.5) * 12, Math.random() * 6]);
  }

  update(dt, simDt, time, ctx) {
    const { night, weather, wind, camTarget, cam, home, season, seasonFrac, snow } = ctx;
    const lit = Math.min(1, Math.max(0, (night - 0.2) / 0.4)); // a lighthouse fire burns from dusk: flames, glow and light
    const sim = this.sim;
    const ws = 0.4 + wind.speed * 1.6, windV = _windV;
    windV[0] = Math.cos(wind.dir) * ws; windV[1] = Math.sin(wind.dir) * ws;
    const amb = 0.06 + 0.94 * (1 - night);
    for (const e of this.emitters) {
      const [x, y, z] = e.p;
      if (e.kind === 'smoke') {
        const busy = e.thin ? 0.6 : 0.5 + night * 0.6 + (season === 3 ? 0.8 : 0) + (e.b && e.b.active > 0 ? 1.2 : 0);
        e.acc += dt * busy * 3;
        while (e.acc > 1) {
          e.acc -= 1;
          const c = (0.55 + Math.random() * 0.2) * amb;
          this.smoke.spawn(x + (Math.random() - 0.5) * 0.2, y, z + (Math.random() - 0.5) * 0.2, (Math.random() - 0.5) * 0.3, 0.7 + Math.random() * 0.4, (Math.random() - 0.5) * 0.3, 6 + Math.random() * 4, e.thin ? 0.8 : 1.0, e.thin ? 4 : 6.5, e.thin ? 0.22 : 0.35, c, c, c * 1.04);
        }
      } else if (e.kind === 'sparks') {
        if (!e.b || e.b.active <= 0) continue;
        e.acc += dt * 30;
        while (e.acc > 1) {
          e.acc -= 1;
          this.sparks.spawn(x, y, z, (Math.random() - 0.5) * 2.2, 1.5 + Math.random() * 2.5, (Math.random() - 0.5) * 2.2, 0.4 + Math.random() * 0.5, 0.22, 0.05, 1, 1.0, 0.55 + Math.random() * 0.3, 0.15);
        }
      } else if (e.kind === 'blaze') { // a burning building (EventsView): k scales it
        // tongues of flame in the smoke pool (normal blending, so they read by day over a bright roof), and dark smoke
        e.acc += dt * 30 * e.k;
        while (e.acc > 1) {
          e.acc -= 1;
          const r = Math.random(), c = (0.06 + Math.random() * 0.08) * amb;
          this.smoke.spawn(x + (Math.random() - 0.5) * 1.6, y, z + (Math.random() - 0.5) * 1.6, (Math.random() - 0.5) * 0.4, 1.4 + r * 1.6, (Math.random() - 0.5) * 0.4, 0.6 + r * 0.5, 2.4, 0.6, 1, 1, 0.35 + r * 0.3, 0.05);
          if (Math.random() < 0.4) this.smoke.spawn(x, y + 1, z, (Math.random() - 0.5) * 0.4, 1.2 + Math.random() * 0.6, (Math.random() - 0.5) * 0.4, 6 + Math.random() * 4, 2, 9, 0.8, c, c, c);
        }
      } else if (e.kind === 'beacon') {
        e.acc += dt * 50 * lit;
        while (e.acc > 1) {
          e.acc -= 1;
          const r = Math.random();
          this.fire.spawn(x + (Math.random() - 0.5) * 0.7, y, z + (Math.random() - 0.5) * 0.7, (Math.random() - 0.5) * 0.3, 1.2 + Math.random() * 1.4, (Math.random() - 0.5) * 0.3, 0.5 + Math.random() * 0.5, 1.6, 0.35, 0.95, 1.0, 0.5 + r * 0.3, 0.12);
          if (Math.random() < 0.08) this.smoke.spawn(x, y + 1.5, z, (Math.random() - 0.5) * 0.3, 0.8, (Math.random() - 0.5) * 0.3, 6, 1, 5, 0.25, 0.3 * amb, 0.3 * amb, 0.3 * amb);
        }
      } else if (e.kind === 'fire') {
        e.acc += dt * 40;
        while (e.acc > 1) {
          e.acc -= 1;
          const r = Math.random();
          this.fire.spawn(x + (Math.random() - 0.5) * 0.5, y, z + (Math.random() - 0.5) * 0.5, (Math.random() - 0.5) * 0.2, 1.0 + Math.random() * 1.2, (Math.random() - 0.5) * 0.2, 0.5 + Math.random() * 0.5, 1.1, 0.25, 0.9, 1.0, 0.45 + r * 0.35, 0.12);
        }
      }
    }
    this.smoke.update(dt, 0.5, windV, 0.02);
    this.sparks.update(dt, 0, _still, -4);
    this.fire.update(dt, 0, _still, 0.5);

    // lantern / window glows and nearest point lights
    const gp = this.glow, bp = this.beaconGlow;
    let gi = 0, ci = 0;
    for (const a of this.lightAnchors) {
      const beacon = a.kind === 'beacon', P = beacon ? bp : gp, i = beacon ? ci : gi;
      if (i >= P.n) continue;
      if (beacon) ci++; else gi++;
      P.pos.set(a.p, i * 3);
      const fl = 0.9 + Math.sin(time * 11 + i) * 0.05 + Math.sin(time * 23 + i * 3) * 0.05;
      const on = a.kind === 'fire' ? 0.5 + night * 0.5 : a.kind === 'forge' ? (a.b && a.b.active > 0 ? 0.9 : 0.35) : beacon ? lit : night;
      // a beacon's glow keeps at least BEACON_PX on screen however far off, so the fire reads from across the map
      const far = beacon ? (BEACON_PX * Math.hypot(a.p[0] - cam.x, a.p[1] - cam.y, a.p[2] - cam.z)) / P.mat.uniforms.uScale.value : 0;
      P.size[i] = Math.max(far, a.kind === 'fire' ? 9 : a.kind === 'forge' ? 6 : beacon ? 30 : 3.2) * fl;
      P.alpha[i] = on * (a.kind === 'lantern' ? 0.35 : beacon ? 0.8 : 0.45);
      const gc = P.col, k = i * 3;
      gc[k] = a.color.r; gc[k + 1] = a.color.g; gc[k + 2] = a.color.b;
    }
    for (let i = gi; i < gp.n; i++) gp.alpha[i] = 0;
    for (let i = ci; i < bp.n; i++) bp.alpha[i] = 0;
    for (const P of [gp, bp]) for (const at of ['position', 'aSize', 'aAlpha', 'aColor']) P.geo.attributes[at].needsUpdate = true;
    // nearest anchors by partial selection (few lights, no sort/alloc)
    const anchors = this.lightAnchors, near = this._near || (this._near = []);
    near.length = 0;
    for (let i = 0; i < this.pointLights.length; i++) {
      let best = null, bd = Infinity;
      for (const a of anchors) {
        if (near.includes(a)) continue;
        const d = (a.p[0] - camTarget.x) ** 2 + (a.p[2] - camTarget.z) ** 2;
        if (d < bd) { bd = d; best = a; }
      }
      if (!best) break;
      near.push(best);
    }
    this.pointLights.forEach((L, i) => {
      const a = near[i];
      if (!a) { L.intensity = 0; return; }
      L.position.set(a.p[0], a.p[1] + 0.3, a.p[2]);
      L.color.copy(a.color);
      const fl = 0.85 + Math.sin(time * 13 + i) * 0.1 + Math.sin(time * 29 + i * 2) * 0.05;
      const on = a.kind === 'fire' ? 0.25 + night : a.kind === 'forge' ? (a.b && a.b.active > 0 ? 1.2 : 0.4) : a.kind === 'beacon' ? lit : night;
      L.intensity = on * fl * (a.kind === 'fire' ? 30 : a.kind === 'forge' ? 18 : a.kind === 'beacon' ? 60 : 10);
    });

    // rain
    const raining = weather.kind === 'rain' ? weather.precip : 0;
    this.rain.visible = raining > 0.05;
    if (this.rain.visible) {
      const n = Math.floor(4000 * raining);
      const R = this.rainPos, S = this.rainSeed;
      const fall = (time * 22) % 45;
      for (let i = 0; i < 4000; i++) {
        const k = i * 6;
        if (i >= n) { R.fill(0, k, k + 6); continue; }
        const x = camTarget.x + S[i * 3], z = camTarget.z + S[i * 3 + 2];
        let y = S[i * 3 + 1] - fall;
        if (y < 0) y += 45;
        y += camTarget.y - 5;
        R[k] = x; R[k + 1] = y; R[k + 2] = z;
        R[k + 3] = x + windV[0] * 0.06; R[k + 4] = y - 0.9; R[k + 5] = z + windV[1] * 0.06;
      }
      this.rain.geometry.attributes.position.needsUpdate = true;
      this.rain.material.opacity = 0.18 + raining * 0.25;
      this.rain.material.color.setScalar(0.85 * amb);
    }
    // snow
    const snowing = weather.kind === 'snow' ? weather.precip : 0;
    if (snowing > 0.05) {
      const rate = snowing * 900 * dt;
      for (let i = 0; i < rate; i++) {
        const x = camTarget.x + (Math.random() - 0.5) * 110, z = camTarget.z + (Math.random() - 0.5) * 110;
        this.snowPool.spawn(x, camTarget.y + 30 + Math.random() * 10, z, windV[0] * 0.4, -1.4 - Math.random() * 0.6, windV[1] * 0.4, 25, 0.35, 0.3, 0.9, 0.95 * amb + 0.05, 0.96 * amb + 0.05, amb + 0.05);
      }
    }
    _snowWind[0] = windV[0] * 0.4 + Math.sin(time) * 0.3; _snowWind[1] = windV[1] * 0.4;
    this.snowPool.update(dt, 0.3, _snowWind, 0);
    // autumn leaves drift from trees near the camera
    const autumn = season === 2 ? Math.min(1, seasonFrac * 2.5) : 0;
    const M = _M, q = _q, e = _e;
    const T = sim.terrain;
    for (let i = 0; i < this.leafState.length; i++) {
      const L = this.leafState[i];
      const ground = T.heightAt(L.x, L.z);
      if (L.y < ground) {
        if (autumn > 0 && Math.random() < autumn * 0.03) {
          const tr = sim.trees[Math.floor(Math.random() * sim.trees.length)];
          const dx = tr.x - camTarget.x, dz = tr.z - camTarget.z;
          if (tr.type !== 0 && tr.state === 'standing' && dx * dx + dz * dz < 90 * 90) {
            L.x = tr.x + (Math.random() - 0.5) * 4; L.z = tr.z + (Math.random() - 0.5) * 4;
            L.y = T.heightAt(tr.x, tr.z) + 4 + Math.random() * 4; L.vy = -0.6 - Math.random() * 0.5;
          } else L.y = -100;
        } else L.y = -100;
      } else {
        L.ph += dt * L.spin;
        L.x += (windV[0] * 0.5 + Math.sin(L.ph) * 0.6) * dt;
        L.z += (windV[1] * 0.5 + Math.cos(L.ph * 0.7) * 0.6) * dt;
        L.y += L.vy * dt;
      }
      e.set(L.ph, L.ph * 0.7, L.ph * 1.3);
      M.compose(_p.set(L.x, L.y, L.z), q.setFromEuler(e), _one);
      this.leaves.setMatrixAt(i, M);
    }
    this.leaves.instanceMatrix.needsUpdate = true;

    // birds, over the selected village
    this.birds.visible = night < 0.6;
    let bi = 0;
    for (const f of this.flocks) {
      const t = time * f.sp + f.ph;
      const cx = home.x + Math.cos(t) * f.r + Math.sin(t * 2.3) * f.r * 0.3;
      const cz = home.z + Math.sin(t * 1.3) * f.r;
      const cy = T.heightAt(cx, cz) * 0.3 + f.h + Math.sin(t * 3) * 4;
      const hx = -Math.sin(t) * f.r + Math.cos(t * 2.3) * f.r * 0.69, hz = Math.cos(t * 1.3) * f.r * 1.3;
      const head = Math.atan2(hx, hz);
      for (let k = 0; k < f.n; k++, bi++) {
        const o = this.birdOff[bi];
        const x = cx + o[0] + Math.sin(time * 0.7 + o[3]) * 2, y = cy + o[1] + Math.sin(time * 1.1 + o[3]) * 1, z = cz + o[2] + Math.cos(time * 0.6 + o[3]) * 2;
        M.compose(_p.set(x, y, z), q.setFromEuler(e.set(0, head, Math.sin(time + o[3]) * 0.2)), _bird);
        this.birds.setMatrixAt(bi, M);
      }
    }
    this.birds.instanceMatrix.needsUpdate = true;
    void simDt; void snow;
  }

  resize(h) {
    for (const p of [this.smoke, this.sparks, this.fire, this.glow, this.beaconGlow, this.snowPool]) p.mat.uniforms.uScale.value = h * 0.9;
  }
}
