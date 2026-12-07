# Living World – a medieval village

A fullscreen browser scene (Vite + Three.js, plain ES modules) where a medieval village grows on its
own over simulated years. Every page load generates a new world (random seed): coast, lakes, a river,
hills, meadows and forests. Two settlers make camp by the water; more arrive along the road when there
is food and housing. All geometry and textures are procedural – no downloaded assets.

**Live:** https://bjorkgard.github.io/medieval-living-world/ – deployed by GitHub Actions on every push to `main`.

## Run

```bash
npm install
npm run dev      # open the printed URL (default http://localhost:5173)
npm run build    # production build into dist/
npm run preview  # serve the production build
npm test         # headless simulation tests (node:test, no browser)
npm run smoke    # optional: drives headless Chrome over CDP at 5x for 15 min (needs Google Chrome)
```

## Controls

- Drag: rotate · right-drag: pan · scroll: zoom
- Buttons: Pause / 1× / 2× / 5× / Fullscreen. Keys: Space (pause), 1, 2, 3/5, F (fullscreen)

## What happens

- Time: starts year 1000; seasons Spring → Summer → Autumn → Winter (504 s per season at 1×, 9 days of 56 s each).
  Day/night cycle, weather (rain, snow, cloud), snow cover, autumn colours, bare winter trees.
- Villagers (agent-based): builders, woodcutters (fell trees, leave stumps, replant), sawyers, quarriers,
  smiths (glowing forge, sparks), fishers (rowing boats), hunters (deer), farmers (plough, sow, harvest),
  shepherds. They carry visible loads and go home at night.
- Buildings go up in stages (stakes → foundation → frame → walls → roof) using delivered materials.
  Population milestones unlock sawpit, fishing hut, farm & barn, well, smithy, sheep pen, chapel,
  sawmill, windmill, tavern, market, palisade, stone church, keep and finally a stone wall.
- Roads form from footsteps: grass → path → dirt road → cobbles. Bridges appear where traffic fords the river.

## Automation hook

`window.__world` returns `{ year, season, day, population, buildings: [{ type, stage }], felledTrees,
roadCells, resources }`. Stage is one of `staked | foundation | frame | walls | roof | complete`;
the starting tent and stockpile carry `initial: true`. Speed buttons have `data-speed="0|1|2|5"`.

## Layout

```
src/main.js            renderer, camera, loop, wiring
src/core/rng.js        seeded RNG + math helpers
src/world/terrain.js   heightmap, lakes, river, cell data (pure)
src/world/worldgen.js  trees, quarries, settlement site, entry road (pure)
src/sim/               simulation (pure JS, runs headless): sim, villagers, animals, roads, pathfind, defs
src/render/            three.js views: terrain, water, sky, vegetation, buildings + models, villagers,
                       fields, effects (particles, lights, birds), kit (geometry merge), textures, env
src/ui/                HUD overlay
test/sim.test.js       headless growth test (6 seeds, 15 min at 5x of sim time)
scripts/smoke.mjs      browser smoke test via Chrome DevTools Protocol
```
