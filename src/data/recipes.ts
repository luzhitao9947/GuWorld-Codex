// src/data/recipes.ts
// Gu refinement recipes (蛊方). Each records inputs, process, an explainable success rate, failure consequences
// and lore provenance. Known-by-default recipes are clan basics; fragment recipes must be studied to complete.

import type { LoreTag } from './types';

export type RecipeType = 'synthesis' | 'advancement';
export type RecipeFailure = 'inputsLost' | 'inputsWeakened';

export interface Recipe {
  id: string;
  name: string;
  type: RecipeType;
  loreTag: LoreTag;
  canonReference: string;
  /** Gu consumed by the refinement (definition ids). */
  guInputs: string[];
  materials: { itemId: string; qty: number }[];
  /** Optional catalyst that raises the success rate when supplied. */
  catalyst?: { itemId: string; qty: number; bonus: number };
  /** Absolute essence cost at Rank-1 Initial quality. */
  essenceCost: number;
  outputGu: string;
  outputCount: number;
  baseRate: number;
  minAttainment: number;
  /** Extra success chance when refined inside the clan Gu chamber. */
  chamberBonus: number;
  failure: RecipeFailure;
  /** 0 = not known by default. Otherwise the completeness a clan member starts with. */
  defaultCompleteness: number;
  /** Completeness granted when learned from a fragment item. */
  fragmentCompleteness?: number;
  fragmentItemId?: string;
  description: string;
  /** Step-by-step process shown in the refinement UI. */
  process: string[];
}

const CANON = 'CANON' as LoreTag;
const INFERRED = 'INFERRED' as LoreTag;
const ORIGINAL = 'ORIGINAL' as LoreTag;

export const RECIPES: Recipe[] = [
  {
    id: 'recipe_moonlight',
    name: '月光蛊方',
    type: 'synthesis',
    loreTag: INFERRED,
    canonReference: '配方为推断（月光蛊生于月兰花），待原文复核',
    guInputs: [],
    materials: [
      { itemId: 'moonflower_bud', qty: 3 },
      { itemId: 'moonlight_grass_seed', qty: 1 },
    ],
    catalyst: { itemId: 'fine_moon_orchid', qty: 1, bonus: 0.08 },
    essenceCost: 20,
    outputGu: 'moonlight_gu',
    outputCount: 1,
    baseRate: 0.55,
    minAttainment: 0,
    chamberBonus: 0.1,
    failure: 'inputsLost',
    defaultCompleteness: 1,
    description: '取月兰花苞中的月光精华，以月光草种子为核凝形。族学启蒙蛊方。',
    process: ['剥取月兰花苞，收集月华汁液', '以真元温养花浆半个时辰', '投入月光草种子为核', '月华凝形，化作淡蓝月牙'],
  },
  {
    id: 'recipe_vitality_leaf',
    name: '活力草蛊方',
    type: 'synthesis',
    loreTag: ORIGINAL,
    canonReference: '游戏原创蛊方',
    guInputs: [],
    materials: [
      { itemId: 'morning_dew', qty: 3 },
      { itemId: 'bamboo_leaf', qty: 2 },
    ],
    essenceCost: 16,
    outputGu: 'vitality_leaf_gu',
    outputCount: 1,
    baseRate: 0.6,
    minAttainment: 0,
    chamberBonus: 0.1,
    failure: 'inputsLost',
    defaultCompleteness: 1,
    description: '以竹林晨露浸润青茅嫩叶，凝出卷叶小虫。',
    process: ['清晨采竹叶承露', '真元缓缓注入露水', '露色转翠，叶脉发光', '嫩叶蜷成小虫'],
  },
  {
    id: 'recipe_green_vine',
    name: '青藤缠绕蛊方',
    type: 'synthesis',
    loreTag: ORIGINAL,
    canonReference: '游戏原创蛊方',
    guInputs: [],
    materials: [
      { itemId: 'bamboo_sap', qty: 3 },
      { itemId: 'vine_fiber', qty: 1 },
    ],
    essenceCost: 18,
    outputGu: 'green_vine_gu',
    outputCount: 1,
    baseRate: 0.6,
    minAttainment: 0,
    chamberBonus: 0.1,
    failure: 'inputsLost',
    defaultCompleteness: 1,
    description: '青竹汁混老藤韧皮，养出带倒钩的节状藤虫。',
    process: ['割青竹取汁', '捣烂老藤纤维', '竹汁藤浆相合', '生钩节虫'],
  },
  {
    id: 'recipe_swift_step',
    name: '疾步蛊方',
    type: 'synthesis',
    loreTag: ORIGINAL,
    canonReference: '游戏原创蛊方',
    guInputs: [],
    materials: [
      { itemId: 'bamboo_leaf', qty: 4 },
      { itemId: 'moonlight_grass_seed', qty: 1 },
    ],
    essenceCost: 18,
    outputGu: 'swift_step_gu',
    outputCount: 1,
    baseRate: 0.55,
    minAttainment: 0,
    chamberBonus: 0.1,
    failure: 'inputsLost',
    defaultCompleteness: 1,
    description: '青茅竹叶风干后借月光草种子引风，凝成善跃的蚱蜢小虫。',
    process: ['风干青茅竹叶', '以月光草种子引风入叶', '真元鼓荡', '竹叶间跃出青虫'],
  },
  {
    id: 'recipe_jade_skin',
    name: '玉皮蛊方',
    type: 'advancement',
    loreTag: INFERRED,
    canonReference: '配方为推断，待原文复核',
    guInputs: ['copper_skin_gu'],
    materials: [{ itemId: 'jade_powder', qty: 3 }],
    essenceCost: 24,
    outputGu: 'jade_skin_gu',
    outputCount: 1,
    baseRate: 0.55,
    minAttainment: 6,
    chamberBonus: 0.1,
    failure: 'inputsWeakened',
    defaultCompleteness: 1,
    description: '以铜皮蛊为基，喂以玉石粉升炼，铜壳褪作玉壳。',
    process: ['铜皮蛊空腹一日', '拌入玉石粉', '真元淬炼甲壳', '铜色褪尽，玉壳初成'],
  },
  {
    id: 'recipe_moon_edge',
    name: '月芒蛊方（残）',
    type: 'synthesis',
    loreTag: INFERRED,
    canonReference: '月芒蛊配方凭记忆，待原文复核',
    guInputs: ['moonlight_gu', 'little_light_gu'],
    materials: [{ itemId: 'fine_moon_orchid', qty: 1 }],
    essenceCost: 40,
    outputGu: 'moonglow_gu',
    outputCount: 1,
    baseRate: 0.35,
    minAttainment: 8,
    chamberBonus: 0.1,
    failure: 'inputsLost',
    defaultCompleteness: 0,
    fragmentCompleteness: 0.5,
    fragmentItemId: 'recipe_fragment_moon_edge',
    description: '花酒行者留下的残页：月光蛊与小光蛊相合，可升出二转月芒蛊。残缺处需自行研读补全。',
    process: ['小光蛊先吐光华', '月光蛊吸纳光芒', '投精品月兰花瓣定形', '两蛊相合，月牙拉长成刃'],
  },
  {
    id: 'recipe_white_jade',
    name: '白玉蛊方',
    type: 'synthesis',
    loreTag: INFERRED,
    canonReference: '白玉蛊见第一卷第100节标题；配方为推断',
    guInputs: ['white_boar_gu', 'jade_skin_gu'],
    materials: [{ itemId: 'fine_jade', qty: 1 }],
    essenceCost: 45,
    outputGu: 'white_jade_gu',
    outputCount: 1,
    baseRate: 0.4,
    minAttainment: 8,
    chamberBonus: 0.1,
    failure: 'inputsLost',
    defaultCompleteness: 0,
    fragmentCompleteness: 0.6,
    fragmentItemId: 'inheritance_jade_slip',
    description: '白豕蛊与玉皮蛊相合，佐以精玉，炼出攻防一体的二转白玉蛊。',
    process: ['白豕蛊与玉皮蛊同置蛊盆', '投入精玉', '真元缓缓牵引两蛊相食', '玉光吞没豕形，凝成白玉甲虫'],
  },
  {
    id: 'recipe_four_flavor',
    name: '四味酒虫方',
    type: 'advancement',
    loreTag: INFERRED,
    canonReference: '四味酒虫见第一卷第121节标题；配方为推断',
    guInputs: ['liquor_worm'],
    materials: [{ itemId: 'four_flavor_wine', qty: 1 }],
    essenceCost: 42,
    outputGu: 'four_flavor_liquor',
    outputCount: 1,
    baseRate: 0.45,
    minAttainment: 8,
    chamberBonus: 0.1,
    failure: 'inputsWeakened',
    defaultCompleteness: 0,
    fragmentCompleteness: 0.5,
    fragmentItemId: 'inheritance_jade_slip',
    description: '以四味酒喂饲酒虫，酒虫饮尽后蜕成四色相间的四味酒虫。',
    process: ['酒虫空腹两日', '倾入四味酒', '酒虫沉醉吐纳', '体色四分，蜕壳成新虫'],
  },
];

export const RECIPE_BY_ID: ReadonlyMap<string, Recipe> = new Map(RECIPES.map((r) => [r.id, r]));

export function getRecipe(id: string): Recipe {
  const r = RECIPE_BY_ID.get(id);
  if (!r) throw new Error(`Unknown recipe: ${id}`);
  return r;
}

export const RECIPES_BY_FRAGMENT: readonly { itemId: string; recipeId: string }[] = [
  { itemId: 'recipe_fragment_moon_edge', recipeId: 'recipe_moon_edge' },
  { itemId: 'inheritance_jade_slip', recipeId: 'recipe_white_jade' },
  { itemId: 'inheritance_jade_slip', recipeId: 'recipe_four_flavor' },
];
