// Camera fly-to between two poses (picking a village): eased, arcing up over long distances, never under ground.
// A pose is { t: [x, y, z] orbit target, p: [x, y, z] camera position }. Pure; main.js drives it each frame.
import { clamp, smoothstep } from '../core/rng.js';

export const FLY_MARGIN = 2.2; // as main.js keeps the camera over the ground
const LIFT = 0.35, LIFT_MAX = 220; // arc height per metre flown, capped (keeps the orbit radius under maxDistance)

// Seconds for a flight of d metres: 2 s nearby, up to 3 s across the map.
export const flyTime = (d) => clamp(2 + d / 500, 2, 3);

// The pose at progress u (0..1) of the flight a -> b over ground(x, z); exactly a at 0 and b at 1.
export function flyAt(a, b, u, ground) {
  const s = smoothstep(0, 1, u), mix = (x, y) => x * (1 - s) + y * s;
  const t = a.t.map((v, i) => mix(v, b.t[i])), p = a.p.map((v, i) => mix(v, b.p[i]));
  if (s > 0 && s < 1) {
    const span = Math.hypot(b.t[0] - a.t[0], b.t[2] - a.t[2]);
    p[1] = Math.max(p[1] + Math.min(LIFT_MAX, span * LIFT) * 4 * s * (1 - s), ground(p[0], p[2]) + FLY_MARGIN);
  }
  return { t, p };
}
