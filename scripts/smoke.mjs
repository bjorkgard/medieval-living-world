// Browser smoke test (no extra deps): starts the Vite dev server, drives headless Chrome over CDP,
// sets 5x speed, collects console errors and window.__world, optionally saves screenshots.
// Usage: node scripts/smoke.mjs [--minutes 5] [--shots dir] [--chrome path] [--gpu] [--advance simSeconds] [--focus type,type]
// --advance runs the sim ahead in the page before the timed run; --focus frames each listed building (complete) at the end.
// --focus also takes rider, tether and plow: the sim runs on (up to 2000 s) until one shows by day, then pauses and frames it.
// --focus event:<kind>[@phase][+s] starts that village event (running on until it may), waits for the phase and s more
// sim seconds, pauses and lets the camera director fly there; wedding does the same for a wedding feast.
// event:fire@ruin makes that fire too fierce to put out, so the shot shows the burnt ruin. stocks starts a robber
// event and runs on until he stands muddy in the stocks by day, then lets the director look at him.
// --found sends settlers out once the first village has 8 villagers and its store can spare their kit (run on in
// the page), runs on until the new village has its camp, then does the timed run with both villages.
// --cart (after --found) gives village 0 a market and a stable if it lacks them and stock to spare, sends a horse cart
// to the other village by day, saves cart-en-route.png part way, checks it arrives and comes home, runs 8 more round
// trips and saves cart-road.png from above the road between the two villages.
// --harbor (after --found) founds more villages until 2 have sea shore within 150 m (or 4 villages stand), forces a
// harbor in each, sends a ship by day, saves ship-at-sea.png under sail, checks it arrives and comes home, saves
// harbor-moored.png, forces a lighthouse and saves lighthouse-night.png with its fire lit and lighthouse-far.png from
// ~600 m. Fewer than 2 villages with sea shore: the harbor checks are skipped (not an error).
// --seed <n> makes the page's world seed n (main.js draws it from the first Math.random()).
// --select <i> (after --found) frames village 0, then picks village i in the HUD, waits for the camera to land, checks
// the HUD title and the camera, saves select-<i>.png and prints frame-time p95 idle vs during the flight.
import { spawn } from 'node:child_process';
import { writeFileSync, mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const MIN = +arg('--minutes', 15);
const SHOTS = arg('--shots', '');
const ADVANCE = +arg('--advance', 0);
const FOCUS = arg('--focus', '').split(',').filter(Boolean);
const FOUND = process.argv.includes('--found');
const SELECT = arg('--select', '');
const CART = process.argv.includes('--cart');
const HARBOR = process.argv.includes('--harbor');
const SEED = arg('--seed', '');
const CHROME = arg('--chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
const PORT = 5199, DBG = 9339;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// detached = own process group, so cleanup can kill npx and the vite child together
const vite = spawn('npx', ['vite', '--host', '127.0.0.1', '--port', String(PORT), '--strictPort', '--bypass-lock'], { stdio: ['ignore', 'pipe', 'pipe'], detached: true });
let viteOut = '';
vite.stdout.on('data', (d) => { viteOut += d; });
vite.stderr.on('data', (d) => { viteOut += d; });
const profile = mkdtempSync(join(tmpdir(), 'lw-chrome-'));
const chromeArgs = [`--remote-debugging-port=${DBG}`, '--headless=new', `--user-data-dir=${profile}`, '--window-size=1600,900', '--no-first-run', '--ignore-gpu-blocklist', '--enable-webgl'];
if (!process.argv.includes('--gpu')) chromeArgs.push('--use-angle=swiftshader', '--enable-unsafe-swiftshader');
const chrome = spawn(CHROME, [...chromeArgs, 'about:blank'], { stdio: 'ignore' });

function cleanup() { try { chrome.kill('SIGKILL'); } catch {} try { process.kill(-vite.pid, 'SIGKILL'); } catch {} }
process.on('exit', cleanup);
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => process.exit(130));

async function main() {
  for (let i = 0; i < 60 && !viteOut.includes('Local'); i++) await sleep(250);
  let targets;
  for (let i = 0; i < 40; i++) {
    try { targets = await (await fetch(`http://127.0.0.1:${DBG}/json`)).json(); break; } catch { await sleep(250); }
  }
  const page = targets.find((t) => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r));
  let id = 0;
  const pending = new Map();
  const errors = [], warnings = [];
  ws.addEventListener('message', (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
    if (m.method === 'Runtime.consoleAPICalled') {
      const text = m.params.args.map((a) => a.value ?? a.description ?? '').join(' ');
      if (m.params.type === 'error') errors.push(text);
      if (m.params.type === 'warning') warnings.push(text);
    }
    if (m.method === 'Page.frameNavigated' && !m.params.frame.parentId) console.log('page at', m.params.frame.url); // a reload restarts the sim
    if (m.method === 'Runtime.exceptionThrown') errors.push('EXCEPTION ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text));
    if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') errors.push('LOG ' + m.params.entry.text + ' ' + (m.params.entry.url || ''));
  });
  const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const evalJS = async (expr) => { const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }); if (r.result?.exceptionDetails) errors.push('EVAL ' + JSON.stringify(r.result.exceptionDetails).slice(0, 300)); return r.result?.result?.value; };
  await send('Runtime.enable');
  await send('Log.enable');
  await send('Page.enable');
  // three.js draws uuids at import, so the seed answers main.js's own first call (found by its stack)
  if (SEED !== '') await send('Page.addScriptToEvaluateOnNewDocument', { source: `{ const r = Math.random; let done = false; Math.random = () => { if (!done && /main\\.js/.test(new Error().stack)) { done = true; return (${+SEED} + 0.5) / 2 ** 31; } return r(); }; }` });
  await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/` });
  await sleep(6000);
  console.log('page:', await evalJS('document.title + " | ui=" + !!document.querySelector("#chron") + " | world=" + typeof window.__world'));
  console.log('renderer:', await evalJS(`(() => { const c = document.createElement('canvas').getContext('webgl2'); const e = c.getExtension('WEBGL_debug_renderer_info'); return e ? c.getParameter(e.UNMASKED_RENDERER_WEBGL) : 'n/a'; })()`));
  if (SHOTS) mkdirSync(SHOTS, { recursive: true });
  const shot = async (name) => {
    if (!SHOTS) return;
    const r = await send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(join(SHOTS, name + '.png'), Buffer.from(r.result.data, 'base64'));
  };
  await shot('00-start');
  if (ADVANCE) console.log('advanced to t =', await evalJS(`(() => { const s = window.__view.sim; for (let i = 0; i < ${ADVANCE} / 0.1; i++) s.update(0.1); return Math.round(s.t); })()`));
  if (FOUND) {
    const r = JSON.parse(await evalJS(`(() => {
      const { sim: w, village: v } = window.__view;
      let ok = false, i = 0;
      for (; i < 400000 && !ok; i++) { if (v.villagers.length >= 8 && i % 560 === 0) ok = window.__view.found(); if (!ok) w.update(0.1); }
      for (; i < 800000 && ok && w.villages.length < 2; i++) w.update(0.1);
      const n = w.villages[1];
      return JSON.stringify({ sent: ok, villages: w.villages.length, day: w.dayIndex(), camp: n ? n.buildings.map((b) => b.type) : null,
        log: w.villages.flatMap((x) => x.log).filter((e) => /found|make camp/.test(e.msg)).map((e) => e.msg) });
    })()`) || '{}');
    console.log('found:', JSON.stringify(r));
    if (!(r.villages >= 2 && r.camp?.includes('tent') && r.camp?.includes('stockpile'))) errors.push('FOUND no new village with a camp');
  }
  if (CART) {
    // stock to spare and a market and stable (built through their last stage, as tests/trade.test.js finish() does)
    const prep = `const { sim: w, village: v } = window.__view;
      const daylight = () => { while (w.isNight() || w.dayFrac() < 0.3 || w.dayFrac() > 0.45) w.update(0.1); };
      // village 0 rich, village 1 short again before each trip, so every forced cart has a load
      const stock = () => { for (const [k, n] of [['food', 300], ['planks', 90], ['stone', 90]]) v.res[k] = Math.max(v.res[k], n); Object.assign(w.villages[1].res, { planks: 0, stone: 0 }); };
      const home = (trip) => { for (let i = 0; i < 100000 && v.cart === trip; i++) w.update(0.1); return v.cart !== trip; };`;
    const r = JSON.parse(await evalJS(`(() => { ${prep}
      for (const t of ['market', 'stable']) for (let n = 0; n < 20 && !v.complete(t); n++) {
        const p = v.findPlot(t);
        if (p) v.addWork(v.addBuilding(t, p.x, p.z, p.rot, 4), 1e9); else for (let i = 0; i < 560; i++) w.update(0.1);
      }
      daylight(); stock();
      const trip = window.__view.cart();
      if (!trip) return JSON.stringify({ sent: false, market: !!v.complete('market'), stable: !!v.complete('stable') });
      // on its way, out of the stable yard (sets off in the morning, so this is by day)
      for (let i = 0; i < 20000 && trip.phase === 'out' && !(trip.horse.out === 'cart' && Math.hypot(trip.carter.x - trip.stable.x, trip.carter.z - trip.stable.z) > 35); i++) w.update(0.1);
      const c = trip.carter, h = trip.horse;
      window.__view.setSpeed(0);
      const { camera, controls } = window.__view, y = w.groundY(c.x, c.z), ox = (c.x + h.x) / 2, oz = (c.z + h.z) / 2;
      // 11 m out, from the side whose line of sight crosses the fewest buildings and standing trees (as --focus rider)
      let best = null;
      for (let i = 0; i < 16; i++) {
        const a = c.heading + Math.PI / 2 + (i * Math.PI) / 8, cx = ox + Math.sin(a) * 11, cz = oz + Math.cos(a) * 11;
        let hits = 0;
        for (let f = 0.1; f <= 1; f += 0.1) {
          const px = ox + (cx - ox) * f, pz = oz + (cz - oz) * f, k = w.terrain.cellOf(px, pz);
          hits += (k < 0 || w.occ[k] ? 3 : 0) + w.treesNear(px, pz, 4).filter((tr) => tr.state === 'standing').length;
        }
        if (!best || hits < best[0]) best = [hits, cx, cz];
      }
      controls.target.set(ox, y + 1, oz);
      camera.position.set(best[1], Math.max(y, w.groundY(best[1], best[2])) + 4.5, best[2]);
      controls.update();
      window.__cartTrip = trip;
      return JSON.stringify({ sent: true, to: trip.to.name, load: trip.load, out: h.out, cargo: h.cargo, day: w.dayIndex(), frac: +w.dayFrac().toFixed(2), fromStable: Math.round(Math.hypot(c.x - trip.stable.x, c.z - trip.stable.z)) });
    })()`) || '{}');
    console.log('cart:', JSON.stringify(r));
    if (!r.sent) errors.push('CART none sent');
    await sleep(2500);
    if (r.sent) await shot('cart-en-route');
    const t = JSON.parse(await evalJS(`(() => { ${prep}
      const trip = window.__cartTrip;
      for (let i = 0; i < 100000 && trip.phase === 'out' && v.cart === trip; i++) w.update(0.1);
      const arrived = trip.phase !== 'out';
      const back = home(trip);
      let more = 0;
      for (let n = 0; n < 8; n++) { stock(); const t2 = v.cart || window.__view.cart(); if (t2 && home(t2)) more++; }
      const to = trip.to, s = v.complete('stable'), d = to.complete('market') || to.stockpile;
      const cells = w.pf.find(...w.doorOf(s), ...w.doorOf(d)) || [];
      const road = cells.filter((k) => w.roads.wear[k] >= 45).length;
      daylight();
      const { camera, controls } = window.__view, mx = (v.center.x + to.center.x) / 2, mz = (v.center.z + to.center.z) / 2;
      const span = Math.hypot(v.center.x - to.center.x, v.center.z - to.center.z);
      controls.target.set(mx, w.groundY(mx, mz), mz);
      camera.position.set(mx + span * 0.15, w.groundY(mx, mz) + span * 0.55, mz + span * 0.45);
      controls.update();
      return JSON.stringify({ arrived, back, more, logs: v.log.filter((e) => /cart/.test(e.msg)).slice(-3).map((e) => e.msg), routeCells: cells.length, roadPct: cells.length ? Math.round((road / cells.length) * 100) : 0 });
    })()`) || '{}');
    console.log('cart trips:', JSON.stringify(t));
    if (!t.arrived || !t.back) errors.push('CART did not arrive and come home');
    await sleep(3000);
    await shot('cart-road');
    await evalJS('window.__view.setSpeed(1)');
  }
  if (HARBOR) {
    const prep = `const V = window.__view, w = V.sim, { camera, controls } = V;
      const daylight = () => { while (w.isNight() || w.dayFrac() < 0.3 || w.dayFrac() > 0.45) w.update(0.1); };
      const seaVillages = () => w.villages.filter((v) => v.complete('harbor') || v.findPlot('harbor', undefined, 150));
      // from the side of the target with the fewest buildings and standing trees in the way, d m out, h m up
      // (a0 the side wanted: a side further round from it counts as one more obstacle per quarter turn)
      const frame = (x, z, y, d, h, a0) => {
        let best = null;
        for (let i = 0; i < 16; i++) {
          const a = a0 + (i * Math.PI) / 8, cx = x + Math.sin(a) * d, cz = z + Math.cos(a) * d;
          let hits = 0;
          for (let f = 0.1; f <= 1; f += 0.1) {
            const px = x + (cx - x) * f, pz = z + (cz - z) * f, k = w.terrain.cellOf(px, pz);
            hits += (k < 0 || w.occ[k] ? 3 : 0) + w.treesNear(px, pz, 4).filter((tr) => tr.state === 'standing').length + Math.max(0, w.groundY(px, pz) - y - h * f) ;
          }
          hits += Math.abs(Math.sin((i * Math.PI) / 16)) * 2;
          if (!best || hits < best[0] - 0.01) best = [hits, cx, cz];
        }
        controls.target.set(x, y, z);
        camera.position.set(best[1], y + h, best[2]);
        controls.update();
      };`;
    const r = JSON.parse(await evalJS(`(() => { ${prep}
      let tries = 0;
      while (seaVillages().length < 2 && w.villages.length + w.parties.length < 4 && tries < 6) {
        tries++;
        let ok = false;
        for (let i = 0; i < 200000 && !ok; i++) { if (i % 560 === 0) ok = V.found(); if (!ok) w.update(0.1); }
        for (let i = 0; i < 400000 && w.parties.length; i++) w.update(0.1);
      }
      const sea = seaVillages().map((v) => v.name);
      if (sea.length < 2) return JSON.stringify({ seed: w.seed, villages: w.villages.length, sea, skip: \`only \${sea.length} village(s) with sea shore within 150 m: no second harbor for a ship to sail to\` });
      const built = [V.harbor(), V.harbor()].filter(Boolean);
      const hv = w.villages.filter((v) => v.complete('harbor'));
      if (hv.length < 2) return JSON.stringify({ seed: w.seed, villages: w.villages.length, sea, built });
      const [a, b] = hv;
      // a voyage under sail by day, a third of the way along its leg; a voyage that ends first (a short route, or a
      // crew that boarded late) is followed by the next, up to 4
      let trip = null, sent = 0, atSea = false;
      for (let n = 0; n < 4 && !atSea; n++) {
        for (let i = 0; i < 100000 && a.voyage; i++) w.update(0.1);
        daylight();
        for (const [k, q] of [['food', 300], ['planks', 90], ['stone', 90], ['tools', 10]]) a.res[k] = Math.max(a.res[k], q);
        Object.assign(b.res, { planks: 0, stone: 0, tools: 0 });
        trip = a.voyage || a.sendShip(true); // the planner may have sent one by now
        if (!trip) break;
        sent++;
        for (let i = 0; i < 100000 && a.voyage === trip && !atSea; i++) {
          w.update(0.1);
          atSea = (trip.phase === 'out' || trip.phase === 'back') && trip.pi > trip.path.length / 3 && a.ship.sail > 0.9 && w.dayFrac() > 0.35 && w.dayFrac() < 0.7;
        }
      }
      if (!sent) return JSON.stringify({ seed: w.seed, villages: w.villages.length, built, sent: false, crew: a.pickCrew(2)?.length ?? 0, pops: hv.map((v) => v.villagers.length),
        route: !!w.seaRoute(a.ship.home, b.complete('harbor').berths[1]), voyage: !!a.voyage });
      if (!atSea) return JSON.stringify({ seed: w.seed, sent: true, voyages: sent, error: 'no voyage under sail by day' });
      V.setSpeed(0);
      const s = a.ship;
      frame(s.x, s.z, 4, 30, 9, s.heading + Math.PI / 4); // off the bow quarter, the sail's face in view
      window.__voyage = trip;
      return JSON.stringify({ seed: w.seed, villages: w.villages.length, built, sent: true, from: a.name, to: b.name, load: trip.load, phase: trip.phase, sail: +s.sail.toFixed(2), day: w.dayIndex(), frac: +w.dayFrac().toFixed(2), route: trip.route.length });
    })()`) || '{}');
    console.log('harbor:', JSON.stringify(r));
    if (r.skip) console.log('harbor: SKIPPED -', r.skip);
    else if (!r.sent) errors.push('HARBOR no two harbor villages or no ship sent');
    else if (r.error) errors.push('HARBOR ' + r.error);
    const atSea = r.sent && !r.error; // window.__voyage is set only then
    await sleep(3000);
    if (atSea) await shot('ship-at-sea');
    const t = atSea && JSON.parse(await evalJS(`(() => { ${prep}
      const trip = window.__voyage, a = trip.from;
      for (let i = 0; i < 100000 && a.voyage === trip && trip.phase !== 'rest'; i++) w.update(0.1);
      const arrived = trip.phase === 'rest' || trip.phase === 'back' || (trip.phase === 'done' && !!a.log.find((e) => /ship arrives/.test(e.msg)));
      for (let i = 0; i < 100000 && a.voyage === trip; i++) w.update(0.1);
      const back = a.voyage !== trip && trip.phase === 'done', crewHome = trip.crew.every((v) => !v.ship || !a.villagers.includes(v));
      daylight(); // the planner may send the next voyage meanwhile
      const h = a.complete('harbor'), s = a.ship, [ex, ez] = h.pierEnd;
      frame((ex + s.x) / 2, (ez + s.z) / 2, 2, 34, 14, h.rot);
      return JSON.stringify({ arrived, back, crewHome, logs: a.log.filter((e) => /ship/.test(e.msg)).slice(-3).map((e) => e.msg) });
    })()`) || '{}');
    console.log('voyage:', JSON.stringify(t));
    if (atSea && !(t.arrived && t.back)) errors.push('HARBOR ship did not arrive and come home');
    await sleep(3000);
    if (atSea) await shot('harbor-moored');
    const l = r.skip ? {} : JSON.parse(await evalJS(`(() => { ${prep}
      const name = V.lighthouse();
      const v = w.villages.find((x) => x.name === name), b = v && v.complete('lighthouse');
      if (!b) return JSON.stringify({ built: false });
      while (!w.isNight() || (w.dayFrac() > 0.79 && w.dayFrac() < 0.9)) w.update(0.1); // deep night
      Object.assign(w.weather, { kind: 'clear', cloud: 0.1, precip: 0, target: { cloud: 0.1, precip: 0 } });
      const h = v.complete('harbor');
      frame(b.x, b.z, b.y + 9, 55, 10, Math.atan2(h.x - b.x, h.z - b.z));
      return JSON.stringify({ built: true, village: name, fromHarbor: Math.round(Math.hypot(b.x - h.x, b.z - h.z)), frac: +w.dayFrac().toFixed(2) });
    })()`) || '{}');
    console.log('lighthouse:', JSON.stringify(l));
    if (!l.built && !r.skip) errors.push('HARBOR no lighthouse');
    await sleep(4000);
    if (l.built) await shot('lighthouse-night');
    // draw calls the ships and the lighthouse add: their meshes, and renderer.info with them shown vs hidden at this
    // view, with and without the shadow pass
    if (l.built) console.log('render cost:', await evalJS(`(() => { ${prep}
      const roots = V.scene.children.filter((o) => w.villages.some((v) => (v.ship && o.position.x === v.ship.x && o.position.z === v.ship.z)
        || v.buildings.some((b) => b.type === 'lighthouse' && o.position.x === b.x && o.position.z === b.z)));
      let meshes = 0, casters = 0;
      const per = roots.map((r) => { let n = 0; r.traverse((o) => { if (o.isMesh && o.visible) { n++; casters += o.castShadow; } }); meshes += n; return n; });
      const calls = (shadow) => { V.renderer.shadowMap.needsUpdate = shadow; V.renderer.render(V.scene, camera); return V.renderer.info.render.calls; };
      const on = [calls(false), calls(true)];
      for (const r of roots) r.visible = false;
      const off = [calls(false), calls(true)];
      for (const r of roots) r.visible = true;
      return JSON.stringify({ roots: roots.length, per, meshes, casters, callsNoShadow: on[0] - off[0], callsWithShadow: on[1] - off[1], frameCalls: on });
    })()`));
    // the fire from ~600 m off, from the side with the least ground in the line of sight (the orbit target 120 m out
    // towards it, inside the orbit limit)
    if (l.built) {
      console.log('lighthouse far:', await evalJS(`(() => { ${prep}
        const b = w.villages.find((x) => x.name === ${JSON.stringify(l.village)}).complete('lighthouse'), T = w.terrain, fy = b.y + 12;
        let best = null;
        for (let i = 0; i < 16; i++) {
          const a = (i * Math.PI) / 8, x = b.x + Math.sin(a) * 600, z = b.z + Math.cos(a) * 600, y = Math.max(T.heightAt(x, z) + 25, 30);
          let hits = 0;
          for (let f = 0.05; f < 0.97; f += 0.03) hits += T.heightAt(x + (b.x - x) * f, z + (b.z - z) * f) > y + (fy - y) * f;
          if (!best || hits < best[0]) best = [hits, x, y, z];
        }
        const [hits, x, y, z] = best, L = Math.hypot(b.x - x, fy - y, b.z - z);
        camera.position.set(x, y, z);
        controls.target.set(x + ((b.x - x) * 120) / L, y + ((fy - y) * 120) / L, z + ((b.z - z) * 120) / L);
        controls.update();
        return JSON.stringify({ dist: Math.round(L), blocked: hits, frac: +w.dayFrac().toFixed(2) });
      })()`));
      await sleep(4000);
      await shot('lighthouse-far');
    }
    await evalJS('window.__view.setSpeed(1)');
  }
  if (SELECT !== '') {
    const r = JSON.parse(await evalJS(`(async () => {
      const V = window.__view, n = ${+SELECT}, v = V.sim.villages[n];
      if (!v) return JSON.stringify({ error: 'no village ' + n });
      // rAF intervals (ms) until stop() returns true, the first one dropped (it starts mid-frame)
      const frames = (stop) => new Promise((res) => { const d = []; let l = -1; const f = (now) => { if (l >= 0) d.push(now - l); l = now; if (stop(d)) res(d); else requestAnimationFrame(f); }; requestAnimationFrame(f); });
      const p95 = (d) => { const s = [...d].sort((a, b) => a - b); return +s[Math.floor(s.length * 0.95)].toFixed(1); };
      await V.select(0);
      const idle = await frames((d) => d.reduce((a, b) => a + b, 0) > 3000);
      const t0 = performance.now(), from = V.controls.target.clone();
      const landing = V.select(n);
      let landed = null;
      landing.then((x) => { landed = x; });
      const fly = await frames(() => landed !== null);
      const t = V.controls.target, c = V.camera.position;
      return JSON.stringify({ village: n, name: v.name, landed, flownM: Math.round(Math.hypot(t.x - from.x, t.z - from.z)), secs: +((performance.now() - t0) / 1000).toFixed(1),
        offCentre: +Math.hypot(t.x - v.center.x, t.z - v.center.z).toFixed(1), camOverGround: +(c.y - Math.max(0, V.sim.groundY(c.x, c.z))).toFixed(1),
        title: document.querySelector('#chron .title').textContent, idleP95: p95(idle), flightP95: p95(fly), idleN: idle.length, flightN: fly.length });
    })()`) || '{}');
    console.log('select:', JSON.stringify(r));
    if (!r.landed || r.title !== 'Chronicle of ' + r.name || !(r.offCentre < 10)) errors.push('SELECT camera or HUD not on village ' + SELECT);
    await sleep(1500);
    await shot('select-' + SELECT);
  }
  await evalJS(`document.querySelector('button[data-speed="5"]').click()`);
  const t0 = Date.now();
  let fpsSamples = [];
  let k = 0;
  const seasons = new Set();
  while (Date.now() - t0 < MIN * 60000) {
    await sleep(15000);
    const w = await evalJS('JSON.stringify(window.__world)');
    const fps = await evalJS(`new Promise(r => { let n = 0; const s = performance.now(); const f = () => { n++; if (performance.now() - s < 1000) requestAnimationFrame(f); else r(n); }; requestAnimationFrame(f); })`);
    fpsSamples.push(fps);
    const o = JSON.parse(w || '{}');
    if (o.season) seasons.add(o.season);
    const built = (o.buildings || []).filter((b) => b.stage === 'complete' && !b.initial).length;
    console.log(`${((Date.now() - t0) / 1000) | 0}s year=${o.year} season=${o.season} pop=${o.population} built=${built} felled=${o.felledTrees} roadCells=${o.roadCells} fps~${fps} errors=${errors.length}`);
    if (++k % 4 === 0) await shot(`t${String(k).padStart(2, '0')}`);
  }
  await shot('zz-end');
  if (FOCUS.length) {
    await evalJS(`(() => { const s = window.__view.sim; while (s.isNight() || s.dayFrac() < 0.35) s.update(0.1); })()`); // daylight
    const PICK = { rider: `s.villagers.find((v) => v.mount?.out === 'ride' && v.anim === 'ride')`, tether: `s.livestock.find((a) => a.out === 'tether')`, plow: `s.villagers.find((v) => v.anim === 'plow' && v.mount)?.mount` };
    for (const type of FOCUS) {
      if (type.startsWith('event:') || type === 'wedding' || type === 'stocks') {
        const [, kind, phase, extra] = type.match(/^(?:event:)?([a-z]+)(?:@([a-z]+))?(?:\+(\d+))?$/);
        const at = await evalJS(`(() => {
          const { village: s, setSpeed } = window.__view;
          s.nextEventT = Infinity; // only the event asked for
          for (let i = 0; i < 20000 && s.event; i++) s.world.update(0.1);
          if (${kind === 'stocks'}) {
            let ok = !!s.pillory; // the robber already in the stocks, else a new one
            for (let i = 0; i < 30000 && !ok; i++) { ok = s.startEvent('robber'); if (!ok) s.world.update(0.1); }
            for (let i = 0; i < 60000 && ok && (s.event || s.pillory) && !(s.pillory?.dirt >= 0.25 && s.pillory.throws.length && !s.isNight()); i++) s.world.update(0.1);
            if (!s.pillory || s.pillory.phase !== 'locked') return false;
            s.pillory.look = s.t + 1e6; // keep the camera on him for the shot
          } else if (${kind === 'wedding'}) {
            let ok = false;
            for (let i = 0; i < 40000 && !ok; i++) {
              const w = s.wedding, f = s.dayFrac();
              ok = !!w && w.day === s.dayIndex() && f > 0.55 && f < 0.7;
              if (!ok && f > 0.25 && f < 0.4 && !(w && w.day === s.dayIndex())) s.matchmake(1);
              if (!ok) s.world.update(0.1);
            }
            if (!ok) return false;
          } else {
            let ok = false;
            for (let i = 0; i < 30000 && !ok; i++) { ok = s.startEvent('${kind}'); if (!ok) s.world.update(0.1); }
            if (!ok) return false;
            const e = s.event;
            if (e.kind === 'fire' && '${phase}' === 'ruin') e.fierce = true;
            for (let i = 0; i < 20000 && s.event === e && ${phase ? `e.phase !== '${phase}'` : 'false'}; i++) s.world.update(0.1);
            for (let i = 0; i < ${(+extra || 0) * 10} && s.event === e; i++) s.world.update(0.1);
            if (s.event !== e) return false;
            if (e.kind === 'comet') Object.assign(s.weather, { kind: 'clear', cloud: 0.1, precip: 0, target: { cloud: 0.1, precip: 0 } }); // a clear night for the shot
          }
          setSpeed(0);
          return Math.round(s.t);
        })()`);
        console.log('focus', type, at ? 'at t = ' + at + ' ' + (await evalJS('JSON.stringify(window.__world.event)')) : 'NOT SEEN');
        // the camera director flies there in real time (slow under SwiftShader): wait until it is on the spot
        let flown = -1;
        for (let w = 0; at && w < 60 && flown < 0; w += 2) {
          await sleep(2000);
          if (await evalJS(`(() => { const { sim: s, camera: c, controls: { target: t } } = window.__view, f = s.focus();
            return !!f && Math.hypot(t.x - f.x, t.z - f.z) < 1.5 && Math.abs(c.position.distanceTo(t) / (f.dist || 26) - 1) < 0.15; })()`)) flown = w + 2;
        }
        console.log('  director', flown > 0 ? 'on the spot after ' + flown + ' s' : 'NOT ARRIVED');
        await sleep(2000);
        if (at) await shot((kind === 'wedding' || kind === 'stocks' ? '' : 'event-') + kind + (phase ? '-' + phase : ''));
        continue;
      }
      if (PICK[type]) {
        const at = await evalJS(`(() => {
          const { village: s, camera, controls, setSpeed } = window.__view;
          let o = null;
          for (let i = 0; i < 20000; i++) { if (!s.isNight() && s.dayFrac() > 0.3 && (o = ${PICK[type]})) break; s.world.update(0.1); }
          if (!o) return false;
          setSpeed(0);
          const y = s.groundY(o.x, o.z);
          // low camera 8 m out, from the side whose line of sight crosses the fewest buildings and standing trees
          let best = null;
          for (let i = 0; i < 16; i++) {
            const a = o.heading + Math.PI / 2 + (i * Math.PI) / 8, cx = o.x + Math.sin(a) * 8, cz = o.z + Math.cos(a) * 8;
            let hits = 0;
            for (let f = 0.15; f <= 1; f += 0.1) {
              const px = o.x + (cx - o.x) * f, pz = o.z + (cz - o.z) * f, k = s.terrain.cellOf(px, pz);
              hits += (k < 0 || s.occ[k] ? 3 : 0) + s.treesNear(px, pz, 3.5).filter((tr) => tr.state === 'standing').length;
            }
            if (!best || hits < best[0]) best = [hits, cx, cz];
          }
          controls.target.set(o.x, y + 1, o.z);
          camera.position.set(best[1], y + 3.5, best[2]);
          controls.update();
          return Math.round(s.t);
        })()`);
        console.log('focus', type, at ? 'framed at t = ' + at : 'NOT SEEN');
        await sleep(2500);
        if (at) await shot('focus-' + type);
        continue;
      }
      const framed = await evalJS(`(() => {
        const { village: sim, camera, controls } = window.__view;
        const b = sim.buildings.find((x) => x.type === '${type}' && x.stage === 5);
        if (!b) return false;
        const r = Math.max(b.w, b.d) * 0.9 + 5, fx = Math.sin(b.rot), fz = Math.cos(b.rot);
        controls.target.set(b.x, b.y, b.z);
        camera.position.set(b.x + fx * r * 0.7 + fz * r * 0.3, b.y + r * 0.95, b.z + fz * r * 0.7 - fx * r * 0.3); // from the front, high enough to clear neighbours
        controls.update();
        return true;
      })()`);
      console.log('focus', type, framed ? 'framed' : 'NOT BUILT');
      await sleep(2500);
      if (framed) await shot('focus-' + type);
    }
  }
  const final = JSON.parse(await evalJS('JSON.stringify(window.__world)') || '{"buildings":[]}'); // {} when the page was lost
  console.log('FINAL', JSON.stringify({ ...final, buildings: final.buildings.map((b) => b.type + ':' + b.stage) }));
  console.log('console errors:', errors.length);
  for (const e of errors.slice(0, 20)) console.log('  ERR', e.slice(0, 400));
  console.log('console warnings:', warnings.length);
  for (const e of [...new Set(warnings)].slice(0, 10)) console.log('  WARN', e.slice(0, 300));
  // brief 01 section 5 growth targets; only meaningful for a full-length run
  const builtN = final.buildings.filter((b) => b.stage === 'complete' && !b.initial).length;
  const goals = [['buildings>=4', builtN >= 4], ['population>=6', final.population >= 6], ['felled>0', final.felledTrees > 0], ['roadCells>0', final.roadCells > 0], ['season change', seasons.size >= 2]];
  const missed = MIN >= 15 ? goals.filter(([, ok]) => !ok).map(([n]) => n) : [];
  console.log(MIN >= 15 ? `growth targets: ${missed.length ? 'MISSED ' + missed.join(', ') : 'all met'}` : 'growth targets: SKIPPED (run < 15 min)');
  cleanup();
  process.exit(errors.length || missed.length ? 1 : 0);
}
main().catch((e) => { console.error(e); cleanup(); process.exit(2); });
