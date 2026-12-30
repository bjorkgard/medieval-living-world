// Farm fields: terrain-draped soil patch (furrows, sowing, stubble) + instanced crops that grow and ripen.
import * as THREE from 'three';
import { G } from './env.js';
import { scan } from './scans.js';
import { wheatMaterial, wheatShape } from './undergrowth.js';
import { mulberry32 } from '../core/rng.js';

const STATE = { grass: 0, plowed: 1, sown: 2, growing: 3, ripe: 4, stubble: 5 };

export class FieldsView {
  constructor(scene, sim) {
    this.scene = scene;
    this.sim = sim;
    this.views = new Map();
    this.soil = { uSoil: { value: scan('brown_mud_leaves_01', 'diff') }, uSoilOn: { value: 0 } };
    this.cropGeo = wheatShape(mulberry32(3));
    this.cropMat = wheatMaterial();
  }

  make(f) {
    const nx = 18, nz = 14;
    const g = new THREE.PlaneGeometry(f.w, f.d, nx, nz).rotateX(-Math.PI / 2);
    const pos = g.attributes.position;
    const c = Math.cos(f.rot), s = Math.sin(f.rot);
    const T = this.sim.terrain;
    for (let i = 0; i < pos.count; i++) {
      const lx = pos.getX(i), lz = pos.getZ(i);
      const x = f.x + lx * c + lz * s, z = f.z - lx * s + lz * c;
      pos.setXYZ(i, x, T.heightAt(x, z) + 0.06, z);
    }
    g.computeVertexNormals();
    const uni = { uState: { value: 0 }, uNext: { value: 1 }, uRow: { value: 0 }, uW: { value: f.w }, uD: { value: f.d } };
    const mat = new THREE.MeshStandardMaterial({ roughness: 1, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, uni, this.soil, { uSnow: G.uSnow });
      sh.vertexShader = 'varying vec2 fUv;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n fUv = uv;');
      sh.fragmentShader = `varying vec2 fUv; uniform float uState, uNext, uRow, uW, uD, uSnow, uSoilOn; uniform sampler2D uSoil;
        float fh(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
        vec4 look(float st, vec2 uv) {
          float fur = sin(uv.x * uW * 3.14159 / 0.55) * 0.5 + 0.5;
          vec3 soil = mix(vec3(0.22,0.15,0.09), vec3(0.36,0.25,0.15), fur);
          vec3 dug = texture2D(uSoil, uv * vec2(uW, uD) / 1.3).rgb / vec3(0.139, 0.100, 0.038); // around its mean
          vec3 big = texture2D(uSoil, uv.yx * vec2(uD, uW) / 7.7).rgb / vec3(0.139, 0.100, 0.038);
          float clods = mix(0.9 + fh(floor(uv * 200.0)) * 0.2, dot(dug, vec3(0.3, 0.6, 0.1)) * (0.5 + 0.5 * dot(big, vec3(0.3, 0.6, 0.1))), uSoilOn);
          soil *= clods;
          if (st < 0.5) return vec4(0.0);
          if (st < 1.5) return vec4(soil, 1.0);
          if (st < 2.5) { float sp = step(0.93, fh(floor(uv * vec2(uW * 4.0, 60.0)))) * fur; return vec4(mix(soil, vec3(0.35,0.55,0.2), sp), 1.0); }
          if (st < 4.5) return vec4(mix(soil, vec3(0.3,0.4,0.15), 0.25), 1.0);
          vec3 stub = mix(vec3(0.40,0.33,0.19), vec3(0.24,0.19,0.11), fur);
          return vec4(stub * (0.5 + 0.5 * clods), 1.0);
        }
        ` + sh.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
          float done = step(fUv.x, uRow);
          vec4 L = mix(look(uState, fUv), look(uNext, fUv), done);
          float edge = smoothstep(0.0, 0.03, fUv.x) * smoothstep(1.0, 0.97, fUv.x) * smoothstep(0.0, 0.04, fUv.y) * smoothstep(1.0, 0.96, fUv.y);
          diffuseColor.rgb = mix(L.rgb, vec3(0.93,0.95,1.0), smoothstep(0.3, 0.8, uSnow));
          diffuseColor.a = max(L.a, smoothstep(0.3, 0.8, uSnow) * 0.0) * (0.55 + 0.45 * edge);`);
    };
    const mesh = new THREE.Mesh(g, mat);
    mesh.receiveShadow = true;
    mesh.renderOrder = 0;
    this.scene.add(mesh);
    // crops: rows of stalks
    const perRow = Math.floor(f.d / 0.45), rows = Math.floor(f.w / 0.55);
    const crops = new THREE.InstancedMesh(this.cropGeo, this.cropMat, perRow * rows);
    crops.castShadow = true;
    crops.receiveShadow = true;
    const spots = [];
    for (let r = 0; r < rows; r++)
      for (let k = 0; k < perRow; k++) {
        const lx = -f.w / 2 + (r + 0.5) * (f.w / rows) + (Math.random() - 0.5) * 0.1, lz = -f.d / 2 + (k + 0.5) * (f.d / perRow) + (Math.random() - 0.5) * 0.15;
        const x = f.x + lx * c + lz * s, z = f.z - lx * s + lz * c;
        spots.push([x, T.heightAt(x, z) + 0.02, z, (lx + f.w / 2) / f.w, 0.8 + Math.random() * 0.4, Math.random() * 6]);
      }
    crops.count = 0;
    this.scene.add(crops);
    return { mesh, uni, crops, spots, key: '' };
  }

  update() {
    this.soil.uSoilOn.value = +(this.soil.uSoil.value.version > 0);
    for (const f of this.sim.villages.flatMap((v) => v.fields)) {
      if (!f.live) continue;
      let v = this.views.get(f.id);
      if (!v) { v = this.make(f); this.views.set(f.id, v); }
      const st = STATE[f.state];
      const next = { grass: 1, stubble: 1, plowed: 2, sown: 3, growing: 3, ripe: 5 }[f.state];
      v.uni.uState.value = st;
      v.uni.uNext.value = next;
      v.uni.uRow.value = f.busy || f.row ? f.row / f.rows : 0;
      const g = f.state === 'growing' ? f.growth : f.state === 'ripe' ? 1 : 0;
      const key = `${f.state}:${Math.round(g * 20)}:${f.row}`;
      if (key === v.key) continue;
      v.key = key;
      const showCrops = f.state === 'growing' || f.state === 'ripe';
      if (!showCrops) { v.crops.count = 0; continue; }
      const M = new THREE.Matrix4(), q = new THREE.Quaternion(), col = new THREE.Color();
      const green = new THREE.Color(0.125, 0.175, 0.05), gold = new THREE.Color(0.46, 0.33, 0.135);
      const ripen = f.state === 'ripe' ? 1 : THREE.MathUtils.smoothstep(g, 0.6, 1);
      const harvested = f.state === 'ripe' ? f.row / f.rows : 0;
      let n = 0;
      for (const [x, y, z, u, s, r] of v.spots) {
        if (u < harvested) continue;
        const h = (0.15 + 0.95 * Math.max(g, f.state === 'ripe' ? 1 : 0)) * s;
        M.compose(new THREE.Vector3(x, y, z), q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), r), new THREE.Vector3(s, h, s));
        v.crops.setMatrixAt(n, M);
        v.crops.setColorAt(n, col.copy(green).lerp(gold, Math.min(1, ripen * (0.85 + s * 0.15))));
        n++;
      }
      v.crops.count = n;
      v.crops.instanceMatrix.needsUpdate = true;
      v.crops.computeBoundingSphere(); // three keeps the first one, made while nothing grew
      if (v.crops.instanceColor) v.crops.instanceColor.needsUpdate = true;
    }
  }
}
