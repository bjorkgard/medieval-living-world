// Village events drawn outside the villagers (sim events.js): the giant turnip, the bee swarm and the light of the
// torches carried against the wolf. The comet is in sky.js; event animals are drawn with the livestock.
import * as THREE from 'three';
import { Kit, MATS } from './kit.js';

const SWARM_N = 120, TORCH_N = 6;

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
    if (e?.kind === 'wolf') {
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
