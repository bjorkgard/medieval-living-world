// Village picker (brief 07): the camera's fly-to path and the picker's wrap-around cycling. Pure, no renderer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { flyAt, flyTime, FLY_MARGIN } from '../src/render/fly.js';
import { cycle } from '../src/ui/ui.js';

// hills up to 140 m with a ridge between the two villages, sea (negative) clamped to 0 as the camera's ground is
const ground = (x, z) => Math.max(0, 60 + 80 * Math.sin(x / 37) * Math.cos(z / 53) + (Math.abs(x - 150) < 40 ? 60 : 0));
// a framing pose as main.js makes it: 30 m over the target, never under ground + margin
const pose = (x, z) => ({ t: [x, ground(x, z), z], p: [x - 48, Math.max(ground(x, z) + 30, ground(x - 48, z + 22) + FLY_MARGIN), z + 22] });
const flights = [[pose(-300, -200), pose(420, 260)], [pose(10, 10), pose(40, -5)], [pose(400, 0), pose(-400, 0)]];

test('fly path starts and ends exactly on the two poses', () => {
  for (const [a, b] of flights) {
    assert.deepEqual(flyAt(a, b, 0, ground), a);
    assert.deepEqual(flyAt(a, b, 1, ground), b);
    assert.deepEqual(flyAt(a, b, -0.5, ground), a, 'clamped before the start');
    assert.deepEqual(flyAt(a, b, 1.5, ground), b, 'clamped past the end');
  }
});

test('fly path progresses monotonically toward the goal', () => {
  for (const [a, b] of flights) {
    let prev = Infinity;
    for (let u = 0; u <= 1.0001; u += 0.002) {
      const { t } = flyAt(a, b, u, ground), d = Math.hypot(t[0] - b.t[0], t[2] - b.t[2]);
      assert.ok(d <= prev + 1e-9, `target moved away at u=${u.toFixed(3)}`);
      prev = d;
    }
  }
});

test('fly path keeps the camera above ground + margin and rises over long flights', () => {
  for (const [a, b] of flights) {
    let top = -Infinity;
    for (let u = 0; u <= 1.0001; u += 0.001) {
      const { p } = flyAt(a, b, u, ground);
      assert.ok(p[1] >= ground(p[0], p[2]) + FLY_MARGIN - 1e-9, `camera at ${p[1].toFixed(1)} under ground ${ground(p[0], p[2]).toFixed(1)} (u=${u.toFixed(3)})`);
      top = Math.max(top, p[1]);
    }
    const span = Math.hypot(b.t[0] - a.t[0], b.t[2] - a.t[2]);
    if (span > 300) assert.ok(top > Math.max(a.p[1], b.p[1]) + 100, `long flight (${span | 0} m) arcs up: top ${top | 0}`);
  }
});

test('flight takes 2-3 s, longer for farther villages', () => {
  assert.equal(flyTime(0), 2);
  assert.equal(flyTime(5000), 3);
  assert.ok(flyTime(300) > flyTime(100));
});

test('picker cycles with wrap-around', () => {
  assert.equal(cycle(0, 3, 1), 1);
  assert.equal(cycle(2, 3, 1), 0);
  assert.equal(cycle(0, 3, -1), 2);
  assert.equal(cycle(1, 3, -1), 0);
  assert.equal(cycle(0, 1, 1), 0);
  assert.equal(cycle(0, 1, -1), 0);
});
