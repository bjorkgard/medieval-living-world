// Hover tooltip text: a villager's name and what they are doing, a building's label, stage, produce and residents.
// Pure (no DOM): main.js picks what is under the pointer, ui.js shows the result.
import { STAGES, HOME_TYPES, JOB_LABEL, stageOf } from '../sim/defs.js';

// What a building makes, by model (farm2, pen2 and dock2 share their first's model).
export const PRODUCES = {
  sawpit: 'planks', sawmill: 'planks', dock: 'fish', farm: 'grain', smithy: 'tools', butcher: 'meat and hides',
  tannery: 'leather', bakery: 'bread', weaver: 'cloth', brewery: 'ale', hives: 'honey', coop: 'eggs', byre: 'milk',
  pen: 'wool', sty: 'pigs', mill: 'flour',
};

// The current pose (v.anim) in words; generic work poses read better through the job (JOB_DOING).
const DOING = {
  chop: 'felling a tree', saw: 'sawing planks', hammer: 'hammering', pick: 'digging', hoe: 'working the field',
  sow: 'sowing', harvest: 'harvesting', plow: 'ploughing', tend: 'tending', aim: 'hunting', fish: 'fishing',
  row: 'rowing', talk: 'chatting', dance: 'dancing', pray: 'praying', bless: 'blessing the fields', lute: 'playing the lute',
  swim: 'swimming', swing: 'on the swing', seesaw: 'on the seesaw', run: 'running', wave: 'waving',
  lookup: 'gazing at the sky', stocks: 'in the stocks', throw: 'throwing', pass: 'passing buckets', pull: 'pulling',
  kneel: 'kneeling', fall: 'tumbling', ride: 'riding', walk: 'walking', idle: 'resting',
};
const GENERIC = new Set(['hammer', 'pick', 'kneel', 'tend']);
const JOB_DOING = {
  builder: 'building', quarrier: 'quarrying stone', smith: 'forging tools', baker: 'baking bread', tanner: 'tanning hides',
  brewer: 'brewing ale', butcher: 'butchering', herder: 'tending the animals', shepherd: 'tending the sheep',
  woodcutter: 'planting a sapling', hunter: 'dressing a deer',
};
const PLAY = new Set(['run', 'idle', 'kneel', 'wave', 'talk']); // a child's poses that all read as play
const LOAD = { log: 'logs', carcass: 'a carcass', sack: 'a sack', loaves: 'loaves', keg: 'a keg', basket: 'a basket', bucket: 'a bucket', lute: 'a lute' };

function doing(v, village) {
  const a = v.task?.actions[v.task.i], kid = ['baby', 'child', 'teen'].includes(stageOf(v.age));
  if (a?.k === 'sleep') return 'asleep at home';
  if (a?.k === 'hide') return 'indoors';
  if (v.settle) return 'off to found a village';
  if (v.aboard || a?.k === 'aboard') return 'sailing on the trade ship';
  if (v.mount?.out === 'cart') return 'driving the trade cart';
  const moving = a?.k === 'go' || a?.k === 'walk';
  if (moving && v.load) {
    const to = v.carry?.to && village.byId(v.carry.to);
    return `carrying ${LOAD[v.load] || v.load}${to ? ` to the ${to.label.toLowerCase()}` : ''}`;
  }
  if (kid) return v.anim === 'walk' ? 'walking' : PLAY.has(v.anim) ? 'playing' : DOING[v.anim] || 'playing';
  if (a?.k === 'work' && GENERIC.has(v.anim) && JOB_DOING[v.job]) return JOB_DOING[v.job];
  return DOING[v.anim] || 'walking';
}

// { title, lines } for a villager of `village` (a sim Village: byId resolves where a load is going).
export function villagerTip(v, village) {
  const job = JOB_LABEL[v.job] || (v.job === 'elder' ? 'elder' : '');
  const what = doing(v, village);
  return { title: v.name, lines: [job ? `${job[0].toUpperCase() + job.slice(1)} · ${what}` : what] };
}

export function buildingTip(b, village) {
  const lines = [];
  if (b.stage < STAGES.length - 1) lines.push(`Under construction — ${STAGES[b.stage]}`);
  if (PRODUCES[b.model]) lines.push(`Produces: ${PRODUCES[b.model]}`);
  if (HOME_TYPES.has(b.type)) {
    const names = village.villagers.filter((v) => v.home === b.id).map((v) => v.name);
    lines.push(names.length ? `Home of ${names.join(', ')}` : 'Empty');
  }
  return { title: b.label, lines };
}

// World point (x, z) inside the building's rotated w x d footprint (the inverse of Village.toWorld).
export function inRect(b, x, z) {
  const c = Math.cos(b.rot), s = Math.sin(b.rot), dx = x - b.x, dz = z - b.z;
  return Math.abs(dx * c - dz * s) <= b.w / 2 && Math.abs(dx * s + dz * c) <= b.d / 2 && b.w > 0;
}
