// Building types, construction costs, unlock milestones and Swedish labels.
export const STAGES = ['staked', 'foundation', 'frame', 'walls', 'roof', 'complete'];
export const DAY = 56; // sim seconds per day (1x speed)
export const DAYS_PER_SEASON = 9;
export const SEASON = DAY * DAYS_PER_SEASON; // 504 s at 1x
export const YEAR = SEASON * 4;
export const START_YEAR = 1000;
export const SEASONS = ['Vår', 'Sommar', 'Höst', 'Vinter'];

const S = (stone = 0, planks = 0, logs = 0, tools = 0) => {
  const out = [];
  if (stone) out.push(['stone', stone]);
  if (planks) out.push(['planks', planks]);
  if (logs) out.push(['logs', logs]);
  if (tools) out.push(['tools', tools]);
  return out;
};

// stages: resources delivered before each of foundation/frame/walls/roof can be worked.
// work: builder-seconds per stage (staked->foundation ... roof->complete).
// site: placement preference. minPop/prio/max drive the planner.
export const DEFS = {
  tent: { label: 'Tält', w: 4, d: 4, cap: 2, initial: true },
  stockpile: { label: 'Upplag', w: 7, d: 6, initial: true, walk: true },
  house: { label: 'Hus', w: 8, d: 6, cap: 4, stages: [S(2), S(0, 2), S(0, 2), S(0, 2)], work: 4, site: 'any' },
  sawpit: { label: 'Sågplats', w: 6, d: 4.5, stages: [[], S(0, 0, 2), [], S(0, 1)], work: 2.5, site: 'forest', minPop: 2, prio: 10, max: 1 },
  dock: { label: 'Fiskebod', w: 5, d: 4, stages: [[], S(0, 2), S(0, 1), S(0, 1)], work: 2.5, site: 'shore', minPop: 3, prio: 9, max: 1 },
  farm: { label: 'Gård och lada', w: 10, d: 7, stages: [S(2), S(0, 3), S(0, 2), S(0, 2)], work: 4, site: 'open', minPop: 4, prio: 9, max: 1 },
  well: { label: 'Brunn', w: 3, d: 3, stages: [S(2), [], S(2), S(0, 1)], work: 2.5, site: 'center', minPop: 5, prio: 5, max: 1 },
  smithy: { label: 'Smedja', w: 7, d: 6, stages: [S(3), S(0, 2), S(2, 1), S(0, 2)], work: 4, site: 'any', minPop: 6, prio: 7, max: 1 },
  pen: { label: 'Fårhage', w: 12, d: 9, stages: [[], S(0, 0, 2), S(0, 0, 2), []], work: 2, site: 'open', minPop: 7, prio: 6, max: 1, walk: true },
  chapel: { label: 'Kapell', w: 8, d: 5.5, stages: [S(2), S(0, 3), S(0, 3), S(0, 2)], work: 4, site: 'center', minPop: 9, prio: 6, max: 1 },
  sawmill: { label: 'Sågverk', w: 10, d: 7, stages: [S(2), S(0, 3), S(0, 3), S(0, 2, 0, 1)], work: 4, site: 'forest', minPop: 11, prio: 7, max: 1 },
  mill: { label: 'Väderkvarn', w: 6, d: 6, stages: [S(3), S(0, 3), S(2, 1), S(0, 2, 0, 1)], work: 4.5, site: 'high', minPop: 13, prio: 6, max: 1, needs: 'farm' },
  tavern: { label: 'Värdshus', w: 11, d: 8, cap: 2, stages: [S(3), S(0, 4), S(0, 4), S(0, 3)], work: 5, site: 'road', minPop: 15, prio: 6, max: 1 },
  farm2: { label: 'Gård och lada', model: 'farm', w: 10, d: 7, stages: [S(2), S(0, 3), S(0, 2), S(0, 2)], work: 4, site: 'open', minPop: 17, prio: 6, max: 1 },
  market: { label: 'Torg', w: 16, d: 16, stages: [S(4), S(0, 2), S(0, 2), S(0, 2)], work: 4, site: 'center', minPop: 19, prio: 6, max: 1, walk: true },
  pen2: { label: 'Fårhage', model: 'pen', w: 12, d: 9, stages: [[], S(0, 0, 2), S(0, 0, 2), []], work: 2, site: 'open', minPop: 21, prio: 4, max: 1, walk: true },
  palisade: { label: 'Palissad', ring: true, stages: [[], S(0, 0, 6), S(0, 0, 6), S(0, 0, 4)], work: 6, minPop: 24, prio: 5, max: 1 },
  church: { label: 'Stenkyrka', w: 18, d: 9, stages: [S(6), S(4, 3), S(8), S(0, 5, 0, 2)], work: 7, site: 'center', minPop: 28, prio: 6, max: 1, needs: 'chapel' },
  dock2: { label: 'Fiskebod', model: 'dock', w: 5, d: 4, stages: [[], S(0, 2), S(0, 1), S(0, 1)], work: 2.5, site: 'shore', minPop: 24, prio: 4, max: 1 },
  keep: { label: 'Borgtorn', w: 12, d: 12, stages: [S(8), S(6, 3), S(10), S(0, 3, 0, 2)], work: 8, site: 'high', minPop: 36, prio: 5, max: 1 },
  stonewall: { label: 'Stenmur', ring: true, stages: [S(8), S(8), S(10), S(6)], work: 8, minPop: 44, prio: 4, max: 1, needs: 'palisade' },
  bridge: { label: 'Bro', stages: [[], S(0, 2), S(0, 2), S(0, 1)], work: 3 },
};

export const HOME_TYPES = new Set(['tent', 'house', 'tavern']);
export const MILESTONES = Object.entries(DEFS).filter(([, d]) => d.minPop).map(([type, d]) => ({ type, ...d }));

export const NAMES_M = ['Erik', 'Olof', 'Gunnar', 'Birger', 'Torsten', 'Ulf', 'Sven', 'Bengt', 'Holger', 'Kettil', 'Folke', 'Magnus', 'Håkan', 'Jöns', 'Nils', 'Peder', 'Arvid', 'Ragnvald', 'Sten', 'Algot', 'Germund', 'Halvard', 'Ingvar', 'Tyke', 'Assar', 'Botvid', 'Ödger', 'Knut', 'Karl', 'Lars'];
export const NAMES_F = ['Karin', 'Sigrid', 'Ingrid', 'Astrid', 'Ragnhild', 'Märta', 'Helga', 'Ingeborg', 'Agnes', 'Cecilia', 'Elin', 'Botild', 'Gertrud', 'Ramfrid', 'Ylva', 'Tora', 'Gunhild', 'Ulvhild', 'Katarina', 'Kristina', 'Gyrid', 'Estrid', 'Holmfrid', 'Signe', 'Ingegerd'];

export const JOB_LABEL = {
  builder: 'byggare', woodcutter: 'skogshuggare', sawyer: 'sågare', quarrier: 'stenbrytare', fisher: 'fiskare',
  hunter: 'jägare', farmer: 'bonde', shepherd: 'herde', smith: 'smed', settler: 'nybyggare',
};
