// Building types, construction costs, unlock milestones and labels.
export const STAGES = ['staked', 'foundation', 'frame', 'walls', 'roof', 'complete'];
export const DAY = 56; // sim seconds per day (1x speed)
export const DAYS_PER_SEASON = 9;
export const SEASON = DAY * DAYS_PER_SEASON; // 504 s at 1x
export const YEAR = SEASON * 4;
export const START_YEAR = 1000;
export const SEASONS = ['Spring', 'Summer', 'Autumn', 'Winter'];

const S = (stone = 0, planks = 0, logs = 0, tools = 0) => {
  const out = [];
  if (stone) out.push(['stone', stone]);
  if (planks) out.push(['planks', planks]);
  if (logs) out.push(['logs', logs]);
  if (tools) out.push(['tools', tools]);
  return out;
};

export const FAMILY_CAP = [4, 6, 8]; // family house beds per level 1..3

// stages: resources delivered before each of foundation/frame/walls/roof can be worked.
// work: builder-seconds per stage (staked->foundation ... roof->complete).
// site: placement preference. minPop/prio/max drive the planner.
export const DEFS = {
  tent: { label: 'Tent', w: 4, d: 4, cap: 2, initial: true },
  stockpile: { label: 'Stockpile', w: 7, d: 6, initial: true, walk: true },
  house: { label: 'House', w: 8, d: 6, cap: 4, stages: [S(2), S(0, 2), S(0, 2), S(0, 2)], work: 4, site: 'any' },
  sawpit: { label: 'Sawpit', w: 6, d: 4.5, stages: [[], S(0, 0, 2), [], S(0, 1)], work: 2.5, site: 'forest', minPop: 2, prio: 10, max: 1 },
  dock: { label: 'Fishing hut', w: 5, d: 4, stages: [[], S(0, 2), S(0, 1), S(0, 1)], work: 2.5, site: 'shore', minPop: 3, prio: 9, max: 1 },
  farm: { label: 'Farm and barn', w: 10, d: 7, stages: [S(2), S(0, 3), S(0, 2), S(0, 2)], work: 4, site: 'open', minPop: 4, prio: 9, max: 1 },
  coop: { label: 'Hen coop', w: 7, d: 5, stages: [[], S(0, 0, 1), S(0, 0, 1), []], work: 1.5, site: 'open', minPop: 5, prio: 6.5, max: 1, walk: true },
  well: { label: 'Well', w: 3, d: 3, stages: [S(2), [], S(2), S(0, 1)], work: 2.5, site: 'center', minPop: 5, prio: 5, max: 1 },
  smithy: { label: 'Smithy', w: 7, d: 6, stages: [S(3), S(0, 2), S(2, 1), S(0, 2)], work: 4, site: 'any', minPop: 6, prio: 7, max: 1 },
  pen: { label: 'Sheep pen', w: 12, d: 9, stages: [[], S(0, 0, 2), S(0, 0, 2), []], work: 2, site: 'open', minPop: 7, prio: 6, max: 1, walk: true },
  sty: { label: 'Pigsty', w: 7, d: 5, stages: [[], S(0, 0, 2), S(0, 1, 1), []], work: 2, site: 'open', minPop: 9, prio: 7, max: 1, walk: true },
  byre: { label: 'Byre and pasture', w: 16, d: 12, stages: [[], S(0, 0, 2), S(0, 0, 3), S(0, 0, 2)], work: 2, site: 'open', minPop: 10, prio: 6.5, max: 1, walk: true },
  chapel: { label: 'Chapel', w: 8, d: 5.5, stages: [S(2), S(0, 3), S(0, 3), S(0, 2)], work: 4, site: 'center', minPop: 9, prio: 6, max: 1 },
  sawmill: { label: 'Sawmill', w: 10, d: 7, stages: [S(2), S(0, 3), S(0, 3), S(0, 2, 0, 1)], work: 4, site: 'forest', minPop: 11, prio: 7, max: 1 },
  mill: { label: 'Windmill', w: 6, d: 6, stages: [S(3), S(0, 3), S(2, 1), S(0, 2, 0, 1)], work: 4.5, site: 'high', minPop: 13, prio: 6, max: 1, needs: 'farm' },
  butcher: { label: "Butcher's shop", w: 7, d: 5.5, stages: [S(2), S(0, 2), S(0, 2), S(0, 2)], work: 3.5, site: 'road', minPop: 8, prio: 7, max: 1 },
  tannery: { label: 'Tannery', w: 8, d: 6, stages: [[], S(0, 2, 1), S(0, 2), S(0, 2)], work: 3.5, site: 'any', minPop: 10, prio: 6, max: 1, needs: 'butcher' },
  bakery: { label: 'Bakery', w: 8, d: 6, stages: [S(3), S(0, 2), S(2, 1), S(0, 2)], work: 4, site: 'road', minPop: 12, prio: 7, max: 1, needs: 'farm' },
  weaver: { label: "Weaver's cottage", w: 7, d: 5.5, stages: [S(2), S(0, 2), S(0, 2), S(0, 2)], work: 3.5, site: 'any', minPop: 14, prio: 6, max: 1, needs: 'pen' },
  brewery: { label: 'Brewery', w: 9, d: 6.5, stages: [S(3), S(0, 3), S(0, 2), S(0, 2)], work: 4, site: 'any', minPop: 16, prio: 6, max: 1, needs: 'bakery' },
  hives: { label: 'Beehives', w: 5, d: 2.5, stages: [[], S(0, 0, 1), [], S(0, 0, 1)], work: 1.5, site: 'open', near: 'farm', minPop: 12, prio: 6, max: 1, needs: 'farm' },
  tavern: { label: 'Tavern', w: 11, d: 8, cap: 2, stages: [S(3), S(0, 4), S(0, 4), S(0, 3)], work: 5, site: 'road', minPop: 15, prio: 6, max: 1 },
  farm2: { label: 'Farm and barn', model: 'farm', w: 10, d: 7, stages: [S(2), S(0, 3), S(0, 2), S(0, 2)], work: 4, site: 'open', minPop: 17, prio: 6, max: 1 },
  stable: { label: 'Stable and paddock', w: 14, d: 10, stages: [[], S(0, 0, 2), S(0, 0, 3), S(0, 0, 2)], work: 2, site: 'open', minPop: 18, prio: 6, max: 1, walk: true },
  market: { label: 'Market', w: 16, d: 16, stages: [S(4), S(0, 2), S(0, 2), S(0, 2)], work: 4, site: 'center', minPop: 19, prio: 6, max: 1, walk: true },
  pen2: { label: 'Sheep pen', model: 'pen', w: 12, d: 9, stages: [[], S(0, 0, 2), S(0, 0, 2), []], work: 2, site: 'open', minPop: 21, prio: 4, max: 1, walk: true },
  palisade: { label: 'Palisade', ring: true, stages: [[], S(0, 0, 6), S(0, 0, 6), S(0, 0, 4)], work: 6, minPop: 24, prio: 5, max: 1 },
  church: { label: 'Stone church', w: 18, d: 9, stages: [S(6), S(4, 3), S(8), [...S(0, 5, 0, 2), ['cloth', 3]]], work: 7, site: 'center', minPop: 28, prio: 6, max: 1, needs: 'chapel' },
  dock2: { label: 'Fishing hut', model: 'dock', w: 5, d: 4, stages: [[], S(0, 2), S(0, 1), S(0, 1)], work: 2.5, site: 'shore', minPop: 24, prio: 6.5, max: 1 },
  // sea trade (trade.js): a harbor on the open sea with a quay and a trade ship; a lighthouse near it once it stands
  harbor: { label: 'Harbor', w: 10, d: 5, stages: [S(4), S(2, 4), S(2, 4), S(0, 3)], work: 4.5, site: 'sea', minPop: 25, prio: 6, max: 1 },
  lighthouse: { label: 'Lighthouse', w: 5, d: 5, stages: [S(6), S(8), S(8, 1), S(4, 2)], work: 6, site: 'beacon', near: 'harbor', minPop: 25, prio: 5, max: 1, needs: 'harbor' },
  keep: { label: 'Keep', w: 12, d: 12, stages: [S(8), S(6, 3), [...S(10), ['leather', 2]], S(0, 3, 0, 2)], work: 8, site: 'high', minPop: 36, prio: 5, max: 1 },
  stonewall: { label: 'Stone wall', ring: true, stages: [S(8), S(8), S(10), S(6)], work: 8, minPop: 44, prio: 4, max: 1, needs: 'palisade' },
  bridge: { label: 'Bridge', stages: [[], S(0, 2), S(0, 2), S(0, 1)], work: 3 },
  // family life: a couple's own house grows by extensions; playfield once there are children; graveyard on the first death
  family: { label: 'Family house', w: 8, d: 6, cap: FAMILY_CAP[0], stages: [S(2), S(0, 2), S(0, 2), S(0, 2)], work: 4, site: 'any' },
  extension: { label: 'House extension', w: 4, d: 6, stages: [S(1), S(0, 2), S(0, 2), S(0, 1)], work: 3 },
  playfield: { label: 'Playfield', w: 9, d: 7, stages: [[], S(0, 1, 1), S(0, 1), []], work: 2, site: 'center', walk: true },
  graveyard: { label: 'Graveyard', w: 8, d: 6, site: 'grave', walk: true },
};
export const MAX_POP = 90; // births and arrivals both stop here; settlers leave at 90% of it to found a village

// Ages in sim years: baby stays indoors, children and teens play, adults work, elders rest and die from 15 (certain by 18).
export const AGE = { CHILD: 0.5, TEEN: 2.5, ADULT: 4, ELDER: 13, OLD: 15, MAX: 18 };
export const stageOf = (age) => (age < AGE.CHILD ? 'baby' : age < AGE.TEEN ? 'child' : age < AGE.ADULT ? 'teen' : age < AGE.ELDER ? 'adult' : 'elder');

// Trade materials: a stage asks for them only once the building that makes them is complete.
export const PRODUCER = { leather: 'tannery', cloth: 'weaver' };
export const SHOP_CAP = 40; // food a shop counter holds
export const TRADE_CAP = 12; // store limit for meat, grain, hides, wool, leather, cloth, ale and honey
export const BATCH = 4; // meat a butcher cuts or grain a baker bakes per task

// Livestock by enclosure model: starting herd, spring breeding (chance per day, young per birth, cap), wander speed,
// and the butcher's keep number (he slaughters only above it; 0 = never) with the meat, hides and cut name it yields.
// Horses are ridden (villagers.js), never slaughtered; foals (young) stay in the paddock.
export const HERDS = {
  pen: { kind: 'sheep', start: 5, p: 0.5, litter: 1, cap: 8, speed: 0.6, keep: 6, meat: 5, hides: 1, cut: 'mutton' },
  coop: { kind: 'hen', start: 6, p: 0.5, litter: 1, cap: 10, speed: 0.8, keep: 0 },
  sty: { kind: 'pig', start: 3, p: 0.7, litter: 2, cap: 10, speed: 0.5, keep: 4, meat: 6, hides: 0, cut: 'pork' },
  byre: { kind: 'cow', start: 3, p: 0.35, litter: 1, cap: 6, speed: 0.4, keep: 4, meat: 9, hides: 2, cut: 'beef' },
  stable: { kind: 'horse', start: 3, p: 0.35, litter: 1, cap: 4, speed: 0.7, keep: 0 },
};
export const OXEN = 2; // draught oxen kept at the byre once farm and byre both stand; not part of the milk herd
// What the herder takes once a day: product and amount, per animal (perHead) or for the whole building (none in winter).
export const YIELD = {
  coop: { prod: 'eggs', n: 0.8, perHead: true },
  byre: { prod: 'milk', n: 2.5, perHead: true },
  hives: { prod: 'honey', n: 5, perHead: false },
};

export const HOME_TYPES = new Set(['tent', 'house', 'tavern', 'family']);
export const MILESTONES = Object.entries(DEFS).filter(([, d]) => d.minPop).map(([type, d]) => ({ type, ...d }));

export const NAMES_M = ['William', 'John', 'Thomas', 'Richard', 'Robert', 'Walter', 'Hugh', 'Roger', 'Ralph', 'Henry', 'Geoffrey', 'Simon', 'Gilbert', 'Adam', 'Nicholas', 'Peter', 'Stephen', 'Edmund', 'Alan', 'Osbert', 'Godwin', 'Baldwin', 'Reginald', 'Martin', 'Bartholomew', 'Edward', 'Alfred', 'Lambert', 'Miles', 'Giles'];
export const NAMES_F = ['Alice', 'Agnes', 'Matilda', 'Emma', 'Joan', 'Isabel', 'Margery', 'Edith', 'Maud', 'Cecily', 'Beatrice', 'Rose', 'Juliana', 'Avice', 'Eleanor', 'Mabel', 'Sibyl', 'Lettice', 'Katherine', 'Christina', 'Gunhild', 'Isolda', 'Amice', 'Hawise', 'Alison'];
export const VILLAGE_NAMES = ['Ashford', 'Brookby', 'Thornbury', 'Oakham', 'Coldwick', 'Hartley', 'Elmstead', 'Wolfdale', 'Birchfield', 'Millthorpe', 'Foxmere', 'Stonehurst'];

export const JOB_LABEL = {
  builder: 'builder', woodcutter: 'woodcutter', sawyer: 'sawyer', quarrier: 'quarrier', fisher: 'fisher',
  hunter: 'hunter', farmer: 'farmer', shepherd: 'shepherd', smith: 'smith', settler: 'settler',
  butcher: 'butcher', baker: 'baker', tanner: 'tanner', brewer: 'brewer', weaver: 'weaver', herder: 'herder',
};
