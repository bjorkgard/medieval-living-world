# Living World – a medieval village

A fullscreen browser scene (Vite + Three.js, plain ES modules) where a medieval village grows on its
own over simulated years. Every page load generates a new world (random seed): coast, lakes, a river,
hills, meadows and forests. Two settlers make camp by the water; more arrive along the road when there
is food and housing. All geometry is procedural. Ground, stone, wood, thatch, plaster and bark use
11 photo-scanned surfaces from [Poly Haven](https://polyhaven.com) (CC0) in `public/scans/` (about
29 MB); until a scan has loaded, or if it cannot, a plain procedural texture or colour stands in.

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
  shepherds, herders. They carry visible loads and go home at night.
- Buildings go up in stages (stakes → foundation → frame → walls → roof) using delivered materials.
  Population milestones unlock sawpit, fishing hut, farm & barn, well, smithy, sheep pen, chapel,
  sawmill, windmill, tavern, market, palisade, stone church, keep and finally a stone wall.
- Roads form from footsteps: grass → path → dirt road → cobbles. Bridges appear where traffic fords the river.

### Food trades

- **Butcher's shop** (from 8 villagers): hunters bring deer carcasses here (meat + a hide); the butcher also
  takes a sheep from a pen that holds more than six. Meat is cut at the chopping block into food for the counter.
  Lambs born in spring refill the flock (up to eight per pen).
- **Bakery** (from 12, needs the farm): once it stands, half of every harvest is kept as grain. The baker carries
  grain from the barn (via the windmill for a better yield) to the oven and sells bread at the counter.
- **Shops**: there is no money. In the afternoon villagers sometimes walk to a counter, buy, and carry a basket
  home; each purchase moves up to 4 of the shop's stock into the village food store.
- **Tannery** (from 10, needs the butcher): hides → leather. **Weaver** (from 14, needs a sheep pen): shepherds
  also gather wool, 2 wool → 1 cloth. **Brewery** (from 16, needs the bakery): grain → ale, delivered to the
  tavern, where villagers stop for a drink in the evening.
- **Livestock**: a **hen coop** (from 5), **pigsty** (from 9), **byre and pasture** (from 10) and **beehives** (from 12,
  beside the farm's fields). One herder (two in a big village) goes round once a day: eggs from the coop and milk at
  the byre go into the food store, as does honey until the brewery stands; then honey is brewed into mead (ale)
  first, which leaves the grain for the baker. Animals breed in spring (pigs fastest, two a litter); the butcher takes
  a pig above four for pork and a cow above four for beef and two hides. Bees fly round the hives by day, not in winter.
- The keep needs leather and the stone church needs cloth, but only once the tannery / weaver is finished, so
  neither can stall waiting for a trade that does not exist yet.

## Automation hook

`window.__world` returns `{ year, season, day, population, buildings: [{ type, stage }], felledTrees,
roadCells, resources }` (resources include meat, grain, hides, leather, wool, cloth, ale, honey). Stage is one of `staked | foundation | frame | walls | roof | complete`;
the starting tent and stockpile carry `initial: true`. Speed buttons have `data-speed="0|1|2|5"`.

## Layout

```
src/main.js            renderer, camera, loop, wiring
src/core/rng.js        seeded RNG + math helpers
src/world/terrain.js   heightmap, lakes, river, cell data (pure)
src/world/worldgen.js  trees, quarries, settlement site, entry road (pure)
src/sim/               simulation (pure JS, runs headless): sim, villagers, animals, roads, pathfind, defs
src/render/            three.js views: terrain, water, sky, vegetation, buildings + models, villagers,
                       fields, effects (particles, lights, birds), kit (geometry merge), textures, env,
                       trees, grass, undergrowth, bodies (people and animals), scans (photo surfaces),
                       look (camera pass: contact shade, haze, light shafts, bloom, film colours; lowers the
                       quality in steps on slow machines)
public/scans/          photo-scanned surfaces (colour, normal, roughness), CC0
src/ui/                HUD overlay
test/sim.test.js       headless growth test (6 seeds, 15 min at 5x of sim time)
scripts/smoke.mjs      browser smoke test via Chrome DevTools Protocol
```
