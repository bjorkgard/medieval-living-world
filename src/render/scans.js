// Scanned surfaces (Poly Haven, CC0) in public/scans: 'diff' colour, 'nor' OpenGL normals, 'arm' AO + roughness + metal.
import * as THREE from 'three';

const cache = new Map();
let warned = false; // one warning is enough: a missing folder would give thirty

// The texture is empty (version 0) until its file has loaded, and stays so if that fails: check version before drawing it.
export function scan(slug, map) {
  const file = `${slug}_${map}.jpg`;
  if (cache.has(file)) return cache.get(file);
  const t = typeof document === 'undefined' ? new THREE.Texture()
    : new THREE.TextureLoader().load(`${import.meta.env?.BASE_URL ?? './'}scans/${file}`, undefined, undefined,
      () => { if (!warned) console.warn(`scan ${file} did not load, keeping the plain surface`); warned = true; });
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  if (map === 'diff') t.colorSpace = THREE.SRGBColorSpace;
  cache.set(file, t);
  return t;
}
