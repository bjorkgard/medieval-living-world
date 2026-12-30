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
  uLeafSky: { value: 3 }, // how much more sky light a crown shows than a bare surface (sky.js)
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
      transformed = aPivot + (transformed - aPivot) * ${o.puff ? 'step(0.01, lwLeaf) * (0.6 + 0.4 * lwLeaf)' : 'lwLeaf'};` : ''}
    ${o.twigs ? `
      transformed = mix(aPivot, transformed, step(uLeaf - lwH * 0.25, 0.72));` : ''}
    ${o.vary ? `
      float lwStand = 1.0; // a felled tree lies straight
      #ifdef USE_INSTANCING
        lwStand = max(0.0, instanceMatrix[1].y / max(1e-6, length(instanceMatrix[1].xyz)));
      #endif
      float lwBow = lwH * 6.2832, lwWide = (fract(lwH * 17.0) - 0.5) * 0.3 * smoothstep(1.0, 5.0, transformed.y);
      transformed *= vec3(1.0 + lwWide, 0.92 + 0.16 * fract(lwH * 31.0), 1.0 - lwWide);
      transformed.xz += vec2(cos(lwBow), sin(lwBow)) * transformed.y * transformed.y * 0.007 * lwStand;` : ''}
    ${o.wind ? `
      float lwSway = sin(uTime * 1.7 + lwIPos.x * 0.21 + lwIPos.z * 0.17) * 0.6 + sin(uTime * 3.1 + lwH * 20.0) * 0.4;
      float lwAmt = max(0.0, position.y) * ${o.wind.toFixed(3)} * (0.4 + uWind);
      transformed.x += lwSway * lwAmt;
      transformed.z += cos(uTime * 1.3 + lwIPos.x * 0.13) * lwAmt * 0.6;` : ''}
  `;
}

// A puff: a card with its middle at aPivot, turned to face the camera, its normals bulging toward it.
const PUFF = /* glsl */ `
    mat3 lwM = mat3(1.0);
    #ifdef USE_INSTANCING
      lwM = mat3(instanceMatrix);
    #endif
    vec3 lwCard = position - aPivot, lwR = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]) * lwM, lwU = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]) * lwM;
    float lwK = 1.0 / max(1e-6, length(lwR));
    vec3 lwTurned = (lwR * lwCard.x + lwU * lwCard.y) * lwK;
    objectNormal = normalize(objectNormal + 0.8 * lwTurned / abs(lwCard.x));
`;
// Leaves: normals stay as modelled on both sides (they round off the crown), light from behind glows through.
const GLOW = /* glsl */ `
    #if NUM_DIR_LIGHTS > 0
      float lwBack = 0.55 * saturate(-dot(normal, directLight.direction)) + 0.5 * pow(saturate(-dot(geometryViewDir, directLight.direction)), 4.0);
      reflectedLight.directDiffuse += directLight.color * lwBack * BRDF_Lambert(diffuseColor.rgb * vec3(1.1, 1.1, 0.8));
    #endif
    reflectedLight.indirectDiffuse *= uLeafSky; // sky light passes through leaves and bounces between them
`;
// Cut-out edges for alpha to coverage, centred on half alpha: three's own ramp starts there and thins far leaves.
const CUT = /* glsl */ `
    diffuseColor.a = saturate((diffuseColor.a - 0.5) / max(fwidth(diffuseColor.a), 1e-3) + 0.5);
    if (diffuseColor.a == 0.0) discard;
`;
// Far wood is a flat picture of round wood: it takes the light a ball shows on average from this side (a crossed card's
// own normal lights whole trees dark or pale by the way they stand).
const ROUND = /* glsl */ `
    #if NUM_DIR_LIGHTS > 0
      float lwPhase = acos(clamp(dot(geometryViewDir, directLight.direction), -1.0, 1.0));
      reflectedLight.directSpecular = vec3(0.0);
      reflectedLight.directDiffuse += directLight.color * BRDF_Lambert(material.diffuseColor)
        * (0.2122 * ((PI - lwPhase) * cos(lwPhase) + sin(lwPhase)) - saturate(dot(normal, directLight.direction)));
    #endif
`;
// Its thin twigs keep most of their part cover, so they come out as faint as the near ones.
const THIN = /* glsl */ `
    diffuseColor.a = saturate((diffuseColor.a - 0.5) * 1.8 + 0.5);
    if (diffuseColor.a == 0.0) discard;
`;
// Bark: the scan varies the vertex colour round its own mean (linear). It leaves pale cut ends alone, and reads as
// zero, alpha included, until it is loaded: then the plain colour shows.
const BARK = /* glsl */ `
    vec4 lwBark = texture2D(map, vMapUv);
    diffuseColor.rgb *= mix(vec3(1.0), lwBark.rgb / vec3(0.128, 0.105, 0.063), lwBark.a * step(vColor.r, 0.5));
`;

// opts: { snow, wind (sway per metre of height), leaf (needs aPivot attr), autumn: [colA, colB], spring,
//   vary (each instance bows, widens and stretches its own way), puff (needs aPivot),
//   crown (leaf cards; the leaf brightness it takes to hold snow), twigs (needs aPivot: branch cards that fold up while the tree is in leaf), bark (scan) }
export function patch(mat, opts = {}) {
  const key = JSON.stringify(opts);
  const thins = opts.puff && opts.leaf; // a puff loses its leaves in patches rather than shrinking to a ball
  mat.customProgramCacheKey = () => key;
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, G);
    sh.vertexShader = `uniform float uTime; uniform float uWind; uniform float uLeaf;
      ${opts.leaf || opts.puff || opts.twigs ? 'attribute vec3 aPivot;' : ''}
      varying vec3 lwWN; varying vec3 lwWP; varying float lwIH; ${thins ? 'varying float lwOn;' : ''}\n` + sh.vertexShader;
    if (opts.puff) sh.vertexShader = sh.vertexShader.replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>\n${PUFF}`);
    sh.vertexShader = sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      ${opts.puff ? 'transformed = aPivot + lwTurned;' : ''}
      ${vertexBody(opts)}
      lwIH = lwH;
      ${thins ? 'lwOn = lwLeaf;' : ''}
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
    sh.fragmentShader = `uniform float uSnow; uniform float uAutumn; uniform float uSpring; uniform float uTime; uniform float uWet; uniform float uLeafSky;
      varying vec3 lwWN; varying vec3 lwWP; varying float lwIH; ${thins ? 'varying float lwOn;' : ''}\n${NOISE}\n` + sh.fragmentShader;
    let frag = '';
    if (opts.autumn) {
      const [a, b] = opts.autumn.map((c) => new THREE.Color(c));
      frag += `
        vec3 lwAut = mix(vec3(${a.r.toFixed(3)}, ${a.g.toFixed(3)}, ${a.b.toFixed(3)}), vec3(${b.r.toFixed(3)}, ${b.g.toFixed(3)}, ${b.b.toFixed(3)}), fract(lwIH * 7.13));
        float lwA = clamp((uAutumn - lwIH * 0.35) / 0.65, 0.0, 1.0);
        diffuseColor.rgb = mix(diffuseColor.rgb, lwAut * ${opts.crown ? 'lwPic * ' : ''}(0.75 + 0.5 * vColor.g / max(0.2, vColor.r + vColor.g)), lwA);`;
    }
    if (opts.spring) frag += `diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.10, 1.16, 0.92), uSpring * 0.6);`;
    if (opts.snow) {
      frag += `
        float lwS = ${opts.twigs ? '0.08' : `smoothstep(${opts.snowMin ?? '0.35'}, 0.85, lwWN.y + (lwNoise(lwWP.xz * 4.3) - 0.5) * 0.18${opts.crown ? ` + (gl_FrontFacing ? lwPic - ${opts.crown} : -0.6)` : ''})`} * smoothstep(0.0, 0.25, uSnow) * min(1.0, uSnow * 1.6);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.83, 0.85, 0.90), lwS);`;
    }
    if (opts.wet) frag += `diffuseColor.rgb *= 1.0 - uWet * 0.25;`;
    if (opts.crown) frag = `diffuseColor.rgb *= mix(vec3(0.88, 0.94, 0.92), vec3(1.14, 1.06, 1.04), fract(lwIH * 13.7));\n${frag}`; // no two trees the same green
    sh.fragmentShader = sh.fragmentShader.replace('#include <color_fragment>', `${opts.crown ? 'float lwPic = diffuseColor.g; diffuseColor.a *= smoothstep(2.0, 8.0, vViewPosition.z);' : ''}${thins ? ' diffuseColor.a *= step(lwNoise(vMapUv * 48.0) * 0.8 + 0.1, lwOn);' : ''}\n#include <color_fragment>\n${frag}`);
    if (opts.crown) sh.fragmentShader = sh.fragmentShader
      .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\n normal *= faceDirection;')
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>\n${GLOW}`);
    if (mat.alphaToCoverage) sh.fragmentShader = sh.fragmentShader.replace('#include <alphatest_fragment>', opts.twigs ? THIN : CUT);
    if (opts.twigs) sh.fragmentShader = sh.fragmentShader
      .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\n normal = normalize(vViewPosition);')
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>\n${ROUND}`);
    if (opts.bark) sh.fragmentShader = sh.fragmentShader
      .replace('#include <map_fragment>', BARK)
      .replace('#include <normal_fragment_maps>', THREE.ShaderChunk.normal_fragment_maps.replace('vec3 mapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;',
        'vec4 lwNor = texture2D(normalMap, vNormalMapUv); vec3 mapN = mix(vec3(0.0, 0.0, 1.0), lwNor.xyz * 2.0 - 1.0, lwNor.a);'));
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
