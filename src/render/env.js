// Shared shader uniforms (time, season, weather) and material patches (snow, wind, foliage).
import * as THREE from 'three';

export const G = {
  uTime: { value: 0 },
  uSnow: { value: 0 }, // ground/roof snow cover 0..1
  uWind: { value: 0.5 },
  uLeaf: { value: 1 }, // deciduous leaf amount 0..1
  uAutumn: { value: 0 }, // autumn colouring 0..1
  uSpring: { value: 0 }, // fresh spring green 0..1
  uNight: { value: 0 },
  uWet: { value: 0 },
};

const NOISE = /* glsl */ `
float lwHash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float lwNoise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
  return mix(mix(lwHash(i), lwHash(i+vec2(1,0)), f.x), mix(lwHash(i+vec2(0,1)), lwHash(i+vec2(1,1)), f.x), f.y); }
`;

// Vertex transform shared by the colour pass and the shadow depth pass.
function vertexBody(o) {
  return `
    vec3 lwIPos = vec3(0.0);
    #ifdef USE_INSTANCING
      lwIPos = instanceMatrix[3].xyz;
    #endif
    float lwH = fract(sin(dot(lwIPos.xz, vec2(12.9898, 78.233))) * 43758.5453);
    ${o.leaf ? `
      float lwLeaf = clamp((uLeaf - lwH * 0.25) / 0.75, 0.0, 1.0);
      transformed = aPivot + (transformed - aPivot) * lwLeaf;` : ''}
    ${o.wind ? `
      float lwSway = sin(uTime * 1.7 + lwIPos.x * 0.21 + lwIPos.z * 0.17) * 0.6 + sin(uTime * 3.1 + lwH * 20.0) * 0.4;
      float lwAmt = max(0.0, position.y) * ${o.wind.toFixed(3)} * (0.4 + uWind);
      transformed.x += lwSway * lwAmt;
      transformed.z += cos(uTime * 1.3 + lwIPos.x * 0.13) * lwAmt * 0.6;` : ''}
  `;
}

// opts: { snow, wind (sway per metre of height), leaf (needs aPivot attr), autumn: [colA, colB], spring }
export function patch(mat, opts = {}) {
  const key = JSON.stringify(opts);
  mat.customProgramCacheKey = () => key;
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, G);
    sh.vertexShader = `uniform float uTime; uniform float uWind; uniform float uLeaf;
      ${opts.leaf ? 'attribute vec3 aPivot;' : ''}
      varying vec3 lwWN; varying vec3 lwWP; varying float lwIH;\n` + sh.vertexShader;
    sh.vertexShader = sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      ${vertexBody(opts)}
      lwIH = lwH;
      vec3 lwN = objectNormal;
      #ifdef USE_INSTANCING
        lwN = mat3(instanceMatrix) * lwN;
      #endif
      lwWN = normalize(mat3(modelMatrix) * lwN);`);
    sh.vertexShader = sh.vertexShader.replace('#include <project_vertex>', `#include <project_vertex>
      vec4 lwP = vec4(transformed, 1.0);
      #ifdef USE_INSTANCING
        lwP = instanceMatrix * lwP;
      #endif
      lwWP = (modelMatrix * lwP).xyz;`);
    sh.fragmentShader = `uniform float uSnow; uniform float uAutumn; uniform float uSpring; uniform float uTime; uniform float uWet;
      varying vec3 lwWN; varying vec3 lwWP; varying float lwIH;\n${NOISE}\n` + sh.fragmentShader;
    let frag = '';
    if (opts.autumn) {
      const [a, b] = opts.autumn.map((c) => new THREE.Color(c));
      frag += `
        vec3 lwAut = mix(vec3(${a.r.toFixed(3)}, ${a.g.toFixed(3)}, ${a.b.toFixed(3)}), vec3(${b.r.toFixed(3)}, ${b.g.toFixed(3)}, ${b.b.toFixed(3)}), fract(lwIH * 7.13));
        float lwA = clamp((uAutumn - lwIH * 0.35) / 0.65, 0.0, 1.0);
        diffuseColor.rgb = mix(diffuseColor.rgb, lwAut * (0.75 + 0.5 * vColor.g / max(0.2, vColor.r + vColor.g)), lwA);`;
    }
    if (opts.spring) frag += `diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.15, 1.22, 0.75), uSpring * 0.6);`;
    if (opts.snow) {
      frag += `
        float lwS = smoothstep(${opts.snowMin ?? '0.35'}, 0.85, lwWN.y + (lwNoise(lwWP.xz * 4.3) - 0.5) * 0.18) * smoothstep(0.0, 0.25, uSnow) * min(1.0, uSnow * 1.6);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.93, 0.95, 1.0), lwS);`;
    }
    if (opts.wet) frag += `diffuseColor.rgb *= 1.0 - uWet * 0.25;`;
    sh.fragmentShader = sh.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>\n${frag}`);
    if (opts.snow) sh.fragmentShader = sh.fragmentShader.replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n roughnessFactor = mix(roughnessFactor, 0.6, lwS);`);
  };
  return mat;
}

// Matching depth material so shadows follow wind sway / leaf fall.
export function depthFor(opts) {
  const m = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  const key = 'd' + JSON.stringify(opts);
  m.customProgramCacheKey = () => key;
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, G);
    sh.vertexShader = `uniform float uTime; uniform float uWind; uniform float uLeaf; ${opts.leaf ? 'attribute vec3 aPivot;' : ''}\n` + sh.vertexShader;
    sh.vertexShader = sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>\n${vertexBody(opts)}`);
  };
  return m;
}
