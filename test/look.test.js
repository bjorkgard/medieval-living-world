// The haze (one density for the scene and the see-through things) follows the weather, and nature stays dull.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import * as sky from '../src/render/sky.js';
import { grassColors } from '../src/render/terrain.js';
import { G } from '../src/render/env.js';
import * as water from '../src/render/water.js';

const saturation = (rgb) => {
  const s = new THREE.Color(...rgb).convertLinearToSRGB().toArray();
  return 1 - Math.min(...s) / Math.max(...s);
};

test('rain and snow thicken the haze, and the opaque scene has no fog of its own', () => {
  const scene = new THREE.Scene(), air = new THREE.Scene(), renderer = {};
  const view = new sky.SkyView(scene, renderer, air);
  const density = (kind, precip) => {
    view.update(0.5, 1, { kind, precip, cloud: 0.5 }, new THREE.Vector3(), 0);
    assert.equal(air.fog.density, sky.AIR.uHaze.value);
    return sky.AIR.uHaze.value;
  };
  const clear = density('clear', 0);
  assert.ok(density('rain', 1) > clear * 2);
  assert.ok(density('snow', 1) > clear * 2);
  assert.equal(scene.fog, null);
});

test('grass is dull and dark in every season: at most 60 % saturated, no brighter than real turf', () => {
  for (let s = 0; s < 4; s += 0.1) for (const c of grassColors(s)) {
    assert.ok(saturation(c) <= 0.6, `${s}: ${c}`);
    assert.ok(0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2] < 0.2, `${s}: ${c}`);
  }
});

test('the sky light in leaves is full at noon, fades with the sun, and comes back with the moon', () => {
  const view = new sky.SkyView(new THREE.Scene(), {}, new THREE.Scene());
  const at = (day, season = 1) => {
    view.update(day, season, { kind: 'clear', precip: 0, cloud: 0 }, new THREE.Vector3(), 0);
    const h = view.hemi.color;
    return { share: G.uLeafSky.value, light: G.uLeafSky.value * view.hemi.intensity * (h.r + h.g + h.b) };
  };
  for (const season of [0, 1, 2, 3]) for (const day of [0.42, 0.5]) assert.equal(at(day, season).share, 3, `${season} ${day}`);
  assert.ok(at(0.71).share < 2.4);
  assert.ok(at(0.75).share < 1.7);
  assert.ok(at(0.77).share < 1.7);
  assert.equal(at(0.97).share, 3);
  G.uSnow.value = 1;
  assert.equal(at(0.75).share, 3); // snowy crowns stand before snowy ground
  G.uSnow.value = 0;
  for (let d = 0.5, last = Infinity; d <= 0.78; d += 0.005) { // the evening never brightens the crowns
    const { light } = at(d);
    assert.ok(light <= last * 1.02, `${d}: ${light} after ${last}`);
    last = light;
  }
});

test('mirrored things hold still: the march through the depth has no dither', () => {
  const view = new water.WaterView(new THREE.Scene(), new THREE.DataTexture(new Uint16Array(513 * 513), 513, 513));
  const src = view.material.fragmentShader, march = src.slice(src.indexOf('vec4 mirror('), src.indexOf('void main'));
  assert.ok(march.length > 500);
  assert.doesNotMatch(march, /uTime|wHash|gl_FragCoord/);
});

test("no sea wave covers the middle of a moored boat's floor (0.10 m at its lowest, villagers.js makeBoat)", () => {
  assert.ok(water.SEA_RISE < 0.1, `${water.SEA_RISE}`);
});
