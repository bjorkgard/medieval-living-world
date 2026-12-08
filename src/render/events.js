// Village events drawn outside the villagers (sim events.js): the giant turnip, the bee swarm, the light of the
// torches carried against the wolf or on a night search, and a burning building's flames and smoke. The comet is in
// sky.js; event animals are drawn with the livestock; a burnt ruin with the buildings.
import * as THREE from 'three';
import { Kit, MATS } from './kit.js';

const SWARM_N = 120, TORCH_N = 6;
// Flame spots along the ridge and down the slopes (fractions of w and d, then of the ridge height), so they burn
// above the roof rather than hidden inside it.
const FLAMES = [[-0.3, 0, 1], [-0.05, 0, 1], [0.2, 0, 1], [0.3, -0.25, 0.75], [-0.2, 0.25, 0.75]];

export class EventsView {
  constructor(scene, sim, effects) {
    this.sim = sim;
    this.effects = effects;
    // torch glows: a fixed pool of effects light anchors, put in front of the list while torches are carried
    this.torches = Array.from({ length: TORCH_N }, () => ({ p: [0, 0, 0], color: new THREE.Color(0xffa040), kind: 'torch' }));
    const P = MATS.plain, K = new Kit();
    K.ball(P, 0.9, 0, 0.7, 0, { color: 0xf2ece0, detail: 2 });
    K.ball(P, 0.88, 0, 1.0, 0, { color: 0x8a3a7a, sy: 0.6, detail: 2 }); // purple shoulder
    K.cone(P, 0.3, 1.0, 7, 0, -0.1, 0, { rx: Math.PI, color: 0xe8dcc8 }); // taproot
    for (let i = 0; i < 6; i++) K.box(P, 0.28, 1.1, 0.05, Math.sin(i) * 0.2, 1.9, Math.cos(i) * 0.2, { ry: i * 1.05, rx: 0.35, color: 0x3f7a2a });
    this.turnip = K.build();
    this.turnip.visible = false;
    scene.add(this.turnip);
    this.swarmPos = new Float32Array(SWARM_N * 3);
    this.swarmOff = Array.from({ length: SWARM_N }, () => [Math.random() * 6.3, Math.random() * 6.3, 0.4 + Math.random() * 1.1, 2 + Math.random() * 3]);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.swarmPos, 3));
    this.swarm = new THREE.Points(g, new THREE.PointsMaterial({ color: 0x1e1608, size: 0.16 })); // larger than a bee, so the cloud reads from the camera
    this.swarm.frustumCulled = false;
    this.swarm.visible = false;
    scene.add(this.swarm);
  }

  // Flames and dark smoke over the roof, scaled by the fire's strength; once it is out (or the building lost) no new
  // ones rise and the last smoke drifts off. A fire light while it burns.
  updateFire(e) {
    const F = this.fire, fx = this.effects;
    if (F && F.id !== e?.id) {
      fx.emitters = fx.emitters.filter((m) => !F.emitters.includes(m));
      const i = fx.lightAnchors.indexOf(F.light);
      if (i >= 0) fx.lightAnchors.splice(i, 1);
      this.fire = null;
    }
    const b = e && this.sim.byId(e.b);
    if (!b) return;
    if (!this.fire) {
      // ridge height of the steep roofs in models.js: ~2.8 m of wall, rising ~0.57 x the depth
      const y = b.y + 2.8 + 0.57 * Math.min(b.w, b.d), c = Math.cos(b.rot), s = Math.sin(b.rot);
      const at = ([fw, fd, fh]) => [b.x + fw * b.w * c + fd * b.d * s, b.y + (y - b.y) * fh + 0.2, b.z - fw * b.w * s + fd * b.d * c];
      const emitters = FLAMES.map((f) => ({ kind: 'blaze', p: at(f), acc: 0, k: 0 }));
      fx.emitters.push(...emitters);
      this.fire = { id: e.id, emitters, light: { p: [b.x, y, b.z], color: new THREE.Color(0xff7a2a), kind: 'fire' } };
    }
    const k = e.outcome ? 0 : 0.4 + Math.min(1.5, e.str) * 1.6; // never quite out while it burns
    for (const m of this.fire.emitters) m.k = k;
    const L = fx.lightAnchors, i = L.indexOf(this.fire.light);
    if (!e.outcome && i < 0) L.unshift(this.fire.light);
    else if (e.outcome && i >= 0) L.splice(i, 1);
  }

  update(time) {
    const sim = this.sim, e = sim.event;
    const turnip = e?.kind === 'turnip', bees = e?.kind === 'bees';
    this.turnip.visible = turnip;
    this.swarm.visible = bees;
    if (turnip) {
      const T = this.turnip, out = e.phase === 'cheer';
      const y = sim.groundY(e.x, e.z);
      T.scale.setScalar(0.2 + 0.8 * e.grow);
      // buried to the shoulder while it grows; rocks as they heave; out and on its side once it pops
      T.position.set(e.x + (out ? e.dir[0] * 1.6 : 0), y + (out ? 0.9 : -0.75 * e.grow), e.z + (out ? e.dir[1] * 1.6 : 0));
      T.rotation.set(out ? 1.35 : 0, Math.atan2(e.dir[0], e.dir[1]), e.phase === 'pull' ? Math.sin(time * 9) * 0.06 : 0, 'YXZ');
    }
    const L = this.effects.lightAnchors;
    for (const t of this.torches) { const i = L.indexOf(t); if (i >= 0) L.splice(i, 1); }
    this.updateFire(e?.kind === 'fire' ? e : null);
    if (e) {
      let n = 0;
      for (const v of sim.villagers) {
        if (v.tool !== 'torch' || !v.visible || n >= TORCH_N) continue;
        const t = this.torches[n++];
        t.p[0] = v.x; t.p[1] = sim.groundY(v.x, v.z) + 2; t.p[2] = v.z;
        L.unshift(t);
      }
    }
    if (bees) {
      const y = sim.groundY(e.bx, e.bz) + 1.6, P = this.swarmPos;
      for (let i = 0; i < SWARM_N; i++) {
        const [a, b, r, s] = this.swarmOff[i];
        P[i * 3] = e.bx + Math.sin(time * s + a) * r;
        P[i * 3 + 1] = Math.max(y - 1, 0.2) + Math.sin(time * s * 1.3 + b) * r * 0.6;
        P[i * 3 + 2] = e.bz + Math.cos(time * s * 0.9 + b) * r;
      }
      this.swarm.geometry.attributes.position.needsUpdate = true;
    }
  }
}
