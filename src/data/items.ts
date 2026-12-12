// src/data/items.ts
// Item catalogue. Primeval stones are the universal currency AND a cultivation resource (LORE_BIBLE §3).

import type { ItemDef, LoreTag } from './types';

const CANON = 'CANON' as LoreTag;
const INFERRED = 'INFERRED' as LoreTag;
const ADAPTED = 'ADAPTED' as LoreTag;
const ORIGINAL = 'ORIGINAL' as LoreTag;

export const PRIMEVAL_STONE = 'primeval_stone';

export const ITEM_DEFINITIONS: ItemDef[] = [
  { id: PRIMEVAL_STONE, name: '元石', category: 'stone', basePrice: 1, description: '灵泉凝结的通用货币，亦可直接握持吸收以恢复真元（每块 +12 真元）。', loreTag: CANON },
  { id: 'moon_orchid_petal', name: '月兰花瓣', category: 'food', basePrice: 3, description: '月光蛊的主食。月兰花只在青茅竹林背阴处开放。', loreTag: INFERRED },
  { id: 'fine_moon_orchid', name: '精品月兰花瓣', category: 'food', basePrice: 14, description: '月芒蛊的主食，需在遗藏灵地或从商队处购得。', loreTag: INFERRED },
  { id: 'green_bamboo_wine', name: '青竹酒', category: 'food', basePrice: 4, description: '酒虫最爱的食料，青茅竹汁酿成，微甜。', loreTag: CANON },
  { id: 'four_flavor_wine', name: '四味酒', category: 'material', basePrice: 40, description: '合炼四味酒虫所需的灵酒，商队稀有货物。', loreTag: INFERRED },
  { id: 'earth_heart_mud', name: '花心泥', category: 'food', basePrice: 3, description: '地藏花蛊的食料，取自古竹林下腐叶与山泥的交界层。', loreTag: ORIGINAL },
  { id: 'boar_meat', name: '野猪肉', category: 'food', basePrice: 5, description: '白豕蛊的主食。狩猎林间野猪获得。', loreTag: INFERRED },
  { id: 'fine_jade', name: '精玉', category: 'material', basePrice: 30, description: '白玉蛊的主食与合炼材料，商队稀有货物。', loreTag: INFERRED },
  { id: 'jade_powder', name: '玉石粉', category: 'food', basePrice: 5, description: '玉皮蛊的主食，研磨山玉而成。', loreTag: INFERRED },
  { id: 'morning_dew', name: '晨露', category: 'food', basePrice: 2, description: '活力草蛊的主食，清晨在竹林竹叶上凝结。', loreTag: ORIGINAL },
  { id: 'humus_spirit_soil', name: '腐殖灵土', category: 'food', basePrice: 4, description: '地听肉耳草的主食，取自古竹林下腐叶层。', loreTag: INFERRED },
  { id: 'glow_moss_scale', name: '萤苔鳞粉', category: 'food', basePrice: 5, description: '隐鳞蛊的主食，岩缝萤苔上刮取。', loreTag: INFERRED },
  { id: 'firefly_dust', name: '萤石微尘', category: 'food', basePrice: 4, description: '小光蛊的主食，灵泉洞萤石碎屑。', loreTag: ORIGINAL },
  { id: 'bamboo_leaf', name: '青茅竹叶', category: 'food', basePrice: 2, description: '疾步蛊的主食，竹林中随处可采。', loreTag: ORIGINAL },
  { id: 'iron_sand', name: '铁矿砂', category: 'food', basePrice: 4, description: '铜皮蛊的主食，溪床淘洗获得。', loreTag: INFERRED },
  { id: 'bamboo_sap', name: '青茅竹汁', category: 'food', basePrice: 3, description: '青藤缠绕蛊的主食，割开青竹茎秆取得。', loreTag: ORIGINAL },
  { id: 'spring_essence', name: '灵泉气息', category: 'food', basePrice: 0, description: '希望蛊所依存的灵泉灵气，不可交易。', loreTag: CANON },
  { id: 'moonflower_bud', name: '月兰花苞', category: 'material', basePrice: 9, description: '蕴含月光精华的花苞，是合炼月光蛊的核心材料。', loreTag: INFERRED },
  { id: 'moonlight_grass_seed', name: '月光草种子', category: 'material', basePrice: 6, description: '月光草的种子，炼蛊辅材。', loreTag: INFERRED },
  { id: 'vine_fiber', name: '老藤纤维', category: 'material', basePrice: 3, description: '青茅山老藤的韧皮，炼蛊辅材。', loreTag: ORIGINAL },
  { id: 'stabilizing_powder', name: '稳窍散', category: 'medicine', basePrice: 18, description: '缓解空窍裂压 40 点。十绝体蛊师的救命药，商队有售。', loreTag: ORIGINAL },
  { id: 'healing_salve', name: '伤药', category: 'medicine', basePrice: 6, description: '外敷伤药，恢复 35 点生命。', loreTag: ORIGINAL },
  { id: 'wolf_fang', name: '狼牙', category: 'relic', basePrice: 8, description: '雷狼的獠牙，商队高价收购。', loreTag: ORIGINAL },
  { id: 'boar_tusk', name: '獠牙', category: 'relic', basePrice: 4, description: '野猪獠牙，可出售。', loreTag: ORIGINAL },
  { id: 'recipe_fragment_moon_edge', name: '残页·月芒蛊方', category: 'book', basePrice: 0, description: '花酒行者留下的残缺蛊方，记载月芒蛊合炼之法的一半。研读可补全。', loreTag: INFERRED },
  { id: 'inheritance_jade_slip', name: '花酒行者玉简', category: 'relic', basePrice: 0, description: '遗藏中的玉简，记载花酒行者一生蛊道心得。', loreTag: INFERRED },
];

export const ITEM_BY_ID: ReadonlyMap<string, ItemDef> = new Map(ITEM_DEFINITIONS.map((i) => [i.id, i]));

export function getItem(id: string): ItemDef {
  const def = ITEM_BY_ID.get(id);
  if (!def) throw new Error(`Unknown item: ${id}`);
  return def;
}
