// src/data/npcs.ts
// NPC roster for the Qingmao Mountain chapter.
// Canon-timeline characters (方源、方正、学堂家老、古月博、白凝冰) appear as independent agents with their own
// interests; they are never the player's unconditional allies. Everything marked INFERRED (aptitude, rank,
// costume at this age) comes from memory or the user's own concept art and awaits source-text verification.
// All other named NPCs are ORIGINAL.

import type { AptitudeGrade } from './types';
import type { Appearance, FactionId, Personality } from '../engine/character';
import { landmark } from '../engine/terrain';

export interface NpcDef {
  id: string;
  name: string;
  title: string;
  factionId: FactionId;
  role: string;
  age: number;
  appearance: Appearance;
  personality: Personality;
  aptitude: AptitudeGrade;
  awakened: boolean;
  rank?: 1 | 2 | 3 | 4;
  subStage?: 'initial' | 'middle' | 'upper' | 'peak';
  homeLandmark: string;
  /** Gu the NPC already owns and has refined. */
  gu: string[];
  /** Items the NPC starts with. */
  items: Record<string, number>;
  essential: boolean;
  loreNote: string;
  canon: 'CANON_NAME' | 'ORIGINAL';
}

const SKIN = '#e7c2a3';
const DARK_HAIR = '#0d0d11';

function at(id: string): { x: number; z: number } {
  const l = landmark(id);
  return { x: l.x + 3, z: l.z + 3 };
}

export const NPC_DEFS: NpcDef[] = [
  {
    id: 'fangyuan',
    name: '古月方源',
    title: '族学学子',
    factionId: 'guyue',
    role: '学子',
    age: 15,
    appearance: { robeOuter: '#17171b', robeInner: '#7a1f22', trim: '#585b63', sash: '#242429', hair: DARK_HAIR, skin: SKIN, boots: '#1a1714', hairStyle: 'topknotLong', height: 1.66, build: 0.97, elderly: false, feminine: false },
    personality: { ambition: 1.0, caution: 0.92, greed: 0.7, loyalty: 0.1, curiosity: 0.85 },
    aptitude: 'C',
    awakened: false,
    homeLandmark: 'academy',
    gu: [],
    items: {},
    essential: true,
    loreNote: '原著人物。青茅山时期为十五岁少年，与方正为孪生兄弟。资质、修为为推断，待原文复核。行事只循自身利益。',
    canon: 'CANON_NAME',
  },
  {
    id: 'fangzheng',
    name: '古月方正',
    title: '族学学子',
    factionId: 'guyue',
    role: '学子',
    age: 15,
    appearance: { robeOuter: '#2f5f9e', robeInner: '#e9edf2', trim: '#b9c6d8', sash: '#1d1f24', hair: DARK_HAIR, skin: SKIN, boots: '#17181c', hairStyle: 'topknotPin', height: 1.67, build: 0.98, elderly: false, feminine: false },
    personality: { ambition: 0.7, caution: 0.5, greed: 0.2, loyalty: 0.9, curiosity: 0.6 },
    aptitude: 'B',
    awakened: false,
    homeLandmark: 'academy',
    gu: [],
    items: {},
    essential: true,
    loreNote: '原著人物。方源的孪生兄弟，性情方正。资质为推断，待原文复核。',
    canon: 'CANON_NAME',
  },
  {
    id: 'academy_elder',
    name: '古月砚',
    title: '学堂家老',
    factionId: 'guyue',
    role: '家老',
    age: 61,
    appearance: { robeOuter: '#474c42', robeInner: '#6b6250', trim: '#8a8468', sash: '#2c2e28', hair: '#cfcac0', skin: '#d9b899', boots: '#1c1a17', hairStyle: 'bun', height: 1.72, build: 0.96, elderly: true, feminine: false },
    personality: { ambition: 0.4, caution: 0.8, greed: 0.3, loyalty: 0.9, curiosity: 0.5 },
    aptitude: 'B',
    awakened: true,
    rank: 3,
    subStage: 'initial',
    homeLandmark: 'academy',
    gu: ['moonlight_gu', 'vitality_leaf_gu', 'copper_skin_gu'],
    items: { moonflower_bud: 3 },
    essential: true,
    loreNote: '“学堂家老”为原著职位；姓名“古月砚”为原创。三转为推断（家老衔），待原文复核。主持开窍与族学。',
    canon: 'CANON_NAME',
  },
  {
    id: 'clan_leader',
    name: '古月博',
    title: '古月族长',
    factionId: 'guyue',
    role: '族长',
    age: 48,
    appearance: { robeOuter: '#3a2a1c', robeInner: '#8c6a2f', trim: '#c9a24c', sash: '#1f1a14', hair: '#1b1a1c', skin: '#dcb794', boots: '#17130f', hairStyle: 'topknot', height: 1.76, build: 1.04, elderly: false, feminine: false },
    personality: { ambition: 0.75, caution: 0.7, greed: 0.5, loyalty: 0.8, curiosity: 0.4 },
    aptitude: 'B',
    awakened: true,
    rank: 4,
    subStage: 'middle',
    homeLandmark: 'tower',
    gu: ['moonlight_gu', 'white_jade_gu', 'jade_skin_gu'],
    items: {},
    essential: true,
    loreNote: '原著人物，青茅山古月一族族长。四转为推断，待原文复核。',
    canon: 'CANON_NAME',
  },
  {
    id: 'bai_ningbing',
    name: '白凝冰',
    title: '白家寨第一天才',
    factionId: 'bai',
    role: '天才',
    age: 16,
    appearance: { robeOuter: '#eef2f6', robeInner: '#9fc3e0', trim: '#cfd9e6', sash: '#7fa6c9', hair: '#f2f4f7', skin: '#f3e3d6', boots: '#dfe6ee', hairStyle: 'looseLong', height: 1.7, build: 0.9, elderly: false, feminine: true },
    personality: { ambition: 0.9, caution: 0.6, greed: 0.3, loyalty: 0.4, curiosity: 0.5 },
    aptitude: 'A',
    awakened: true,
    rank: 2,
    subStage: 'initial',
    homeLandmark: 'baiHall',
    gu: ['moonlight_gu', 'jade_skin_gu', 'swift_step_gu'],
    items: {},
    essential: true,
    loreNote: '原著人物。服化参考用户自有概念图（白发、白蓝层叠衣）。资质、修为与体质设定待原文复核。',
    canon: 'CANON_NAME',
  },
  {
    id: 'hunter',
    name: '古月粗柱',
    title: '猎户',
    factionId: 'guyue',
    role: '猎户',
    age: 29,
    appearance: { robeOuter: '#5b4630', robeInner: '#8c7a5c', trim: '#3d3222', sash: '#2b241b', hair: DARK_HAIR, skin: '#c99c78', boots: '#2a2118', hairStyle: 'topknot', height: 1.8, build: 1.14, elderly: false, feminine: false },
    personality: { ambition: 0.35, caution: 0.45, greed: 0.5, loyalty: 0.7, curiosity: 0.3 },
    aptitude: 'C',
    awakened: true,
    rank: 1,
    subStage: 'middle',
    homeLandmark: 'hunterCamp',
    gu: ['white_boar_gu', 'copper_skin_gu'],
    items: { boar_meat: 4, boar_tusk: 2, primeval_stone: 8 },
    essential: false,
    loreNote: '原创角色。对应角色简报中的“猎户”。',
    canon: 'ORIGINAL',
  },
  {
    id: 'shopkeeper',
    name: '古月百通',
    title: '交易处掌柜',
    factionId: 'guyue',
    role: '商贩',
    age: 44,
    appearance: { robeOuter: '#4a3b52', robeInner: '#a8976c', trim: '#7d6a53', sash: '#241d29', hair: '#1a171c', skin: '#dcc09f', boots: '#1b1713', hairStyle: 'topknot', height: 1.7, build: 1.1, elderly: false, feminine: false },
    personality: { ambition: 0.5, caution: 0.6, greed: 0.85, loyalty: 0.5, curiosity: 0.4 },
    aptitude: 'D',
    awakened: true,
    rank: 1,
    subStage: 'initial',
    homeLandmark: 'shop',
    gu: [],
    items: { primeval_stone: 120 },
    essential: false,
    loreNote: '原创角色。对应角色简报中的“商人”。',
    canon: 'ORIGINAL',
  },
  {
    id: 'winemaker',
    name: '沈青娘',
    title: '青竹酒铺主',
    factionId: 'guyue',
    role: '酒肆',
    age: 36,
    appearance: { robeOuter: '#6d7f5a', robeInner: '#e3e0cf', trim: '#4d5a3e', sash: '#8a6a3a', hair: DARK_HAIR, skin: '#ecd0b4', boots: '#2a2622', hairStyle: 'bun', height: 1.63, build: 0.94, elderly: false, feminine: true },
    personality: { ambition: 0.3, caution: 0.55, greed: 0.5, loyalty: 0.7, curiosity: 0.7 },
    aptitude: 'D',
    awakened: false,
    homeLandmark: 'wineShop',
    gu: [],
    items: { primeval_stone: 60 },
    essential: false,
    loreNote: '原创角色。标题可核的“青竹酒”由此售卖。',
    canon: 'ORIGINAL',
  },
  {
    id: 'caravan_leader',
    name: '彭三担',
    title: '蛤蟆商队领队',
    factionId: 'caravan',
    role: '行商',
    age: 52,
    appearance: { robeOuter: '#7b4a2c', robeInner: '#c9b68a', trim: '#54331f', sash: '#3b2a1b', hair: '#5a5450', skin: '#cfa583', boots: '#231a13', hairStyle: 'topknot', height: 1.68, build: 1.16, elderly: false, feminine: false },
    personality: { ambition: 0.6, caution: 0.65, greed: 0.95, loyalty: 0.2, curiosity: 0.5 },
    aptitude: 'C',
    awakened: true,
    rank: 2,
    subStage: 'initial',
    homeLandmark: 'plaza',
    gu: ['moonlight_gu', 'copper_skin_gu'],
    items: { primeval_stone: 400 },
    essential: true,
    loreNote: '原创角色。“蛤蟆商队”见第一卷第39节标题；领队姓名为原创。',
    canon: 'ORIGINAL',
  },
  {
    id: 'gu_qin',
    name: '古月芹',
    title: '族学学子',
    factionId: 'guyue',
    role: '学子',
    age: 14,
    appearance: { robeOuter: '#8a5a6b', robeInner: '#efe4e8', trim: '#c79aa9', sash: '#5c3b48', hair: DARK_HAIR, skin: '#f0d2b8', boots: '#2b2226', hairStyle: 'bun', height: 1.58, build: 0.88, elderly: false, feminine: true },
    personality: { ambition: 0.45, caution: 0.8, greed: 0.15, loyalty: 0.8, curiosity: 0.65 },
    aptitude: 'D',
    awakened: false,
    homeLandmark: 'academy',
    gu: [],
    items: {},
    essential: false,
    loreNote: '原创角色。丁等资质的同窗，用于体现低资质者的处境。',
    canon: 'ORIGINAL',
  },
  {
    id: 'gu_shizhu',
    name: '古月石柱',
    title: '族学学子',
    factionId: 'guyue',
    role: '学子',
    age: 15,
    appearance: { robeOuter: '#8a6a2a', robeInner: '#efe3c4', trim: '#5f4a1c', sash: '#33270f', hair: DARK_HAIR, skin: '#d9ad88', boots: '#2a2218', hairStyle: 'topknot', height: 1.72, build: 1.08, elderly: false, feminine: false },
    personality: { ambition: 0.75, caution: 0.25, greed: 0.4, loyalty: 0.5, curiosity: 0.3 },
    aptitude: 'B',
    awakened: false,
    homeLandmark: 'academy',
    gu: [],
    items: {},
    essential: false,
    loreNote: '原创角色。同窗中的佼佼者，好胜心重。',
    canon: 'ORIGINAL',
  },
  {
    id: 'guard_captain',
    name: '古月铁山',
    title: '寨门守备',
    factionId: 'guyue',
    role: '守卫',
    age: 38,
    appearance: { robeOuter: '#33404a', robeInner: '#7d858c', trim: '#202830', sash: '#1a1e22', hair: DARK_HAIR, skin: '#c99c78', boots: '#1b1d20', hairStyle: 'topknot', height: 1.82, build: 1.18, elderly: false, feminine: false },
    personality: { ambition: 0.4, caution: 0.7, greed: 0.2, loyalty: 0.95, curiosity: 0.2 },
    aptitude: 'B',
    awakened: true,
    rank: 2,
    subStage: 'initial',
    homeLandmark: 'guyue_gate',
    gu: ['moonlight_gu', 'copper_skin_gu', 'white_boar_gu'],
    items: {},
    essential: false,
    loreNote: '原创角色。守备寨门，兽潮时组织防线。',
    canon: 'ORIGINAL',
  },
  {
    id: 'guard_gate',
    name: '古月栓',
    title: '寨门守卫',
    factionId: 'guyue',
    role: '守卫',
    age: 21,
    appearance: { robeOuter: '#3d4a54', robeInner: '#8a9199', trim: '#252c33', sash: '#1c2024', hair: DARK_HAIR, skin: '#d3a782', boots: '#1b1d20', hairStyle: 'topknot', height: 1.76, build: 1.06, elderly: false, feminine: false },
    personality: { ambition: 0.3, caution: 0.75, greed: 0.25, loyalty: 0.9, curiosity: 0.2 },
    aptitude: 'C',
    awakened: true,
    rank: 1,
    subStage: 'upper',
    homeLandmark: 'guyue_gate',
    gu: ['moonlight_gu'],
    items: {},
    essential: false,
    loreNote: '原创角色。',
    canon: 'ORIGINAL',
  },
  {
    id: 'clan_healer',
    name: '古月杏',
    title: '族中医师',
    factionId: 'guyue',
    role: '医师',
    age: 33,
    appearance: { robeOuter: '#a9b5a0', robeInner: '#f1eee2', trim: '#7f8b76', sash: '#6b7a62', hair: DARK_HAIR, skin: '#eed3b9', boots: '#2c2a26', hairStyle: 'bun', height: 1.64, build: 0.93, elderly: false, feminine: true },
    personality: { ambition: 0.35, caution: 0.7, greed: 0.3, loyalty: 0.85, curiosity: 0.5 },
    aptitude: 'B',
    awakened: true,
    rank: 2,
    subStage: 'initial',
    homeLandmark: 'dormitory',
    gu: ['vitality_leaf_gu', 'earth_ear_grass'],
    items: { healing_salve: 4, primeval_stone: 30 },
    essential: false,
    loreNote: '原创角色。',
    canon: 'ORIGINAL',
  },
  {
    id: 'farmer',
    name: '田伯',
    title: '青茅村老农',
    factionId: 'villager',
    role: '凡人',
    age: 63,
    appearance: { robeOuter: '#7d6d4f', robeInner: '#b3a68a', trim: '#554a35', sash: '#4a3f2c', hair: '#b9b3aa', skin: '#c79a74', boots: '#3a3127', hairStyle: 'bun', height: 1.66, build: 1.0, elderly: true, feminine: false },
    personality: { ambition: 0.1, caution: 0.6, greed: 0.3, loyalty: 0.6, curiosity: 0.5 },
    aptitude: 'D',
    awakened: false,
    homeLandmark: 'villageSquare',
    gu: [],
    items: { bamboo_leaf: 12, morning_dew: 3, primeval_stone: 6 },
    essential: false,
    loreNote: '原创角色。山脚凡人村落（关系图：山脚多处凡人村落）。',
    canon: 'ORIGINAL',
  },
  {
    id: 'loner_liu',
    name: '柳七',
    title: '独行散修',
    factionId: 'none',
    role: '散修',
    age: 27,
    appearance: { robeOuter: '#2c3230', robeInner: '#6f7a74', trim: '#4a5450', sash: '#202422', hair: DARK_HAIR, skin: '#d4a985', boots: '#1c1c1a', hairStyle: 'looseLong', height: 1.75, build: 0.95, elderly: false, feminine: false },
    personality: { ambition: 0.8, caution: 0.5, greed: 0.88, loyalty: 0.1, curiosity: 0.9 },
    aptitude: 'C',
    awakened: true,
    rank: 1,
    subStage: 'peak',
    homeLandmark: 'hunterCamp',
    gu: ['moonlight_gu', 'stealth_scales_gu', 'swift_step_gu'],
    items: { primeval_stone: 25 },
    essential: false,
    loreNote: '原创角色。“散修”见原文。',
    canon: 'ORIGINAL',
  },
  {
    id: 'xiong_man',
    name: '熊蛮',
    title: '熊家寨少年',
    factionId: 'xiong',
    role: '学子',
    age: 16,
    appearance: { robeOuter: '#6b3a2a', robeInner: '#c7a982', trim: '#45251a', sash: '#2c1a13', hair: DARK_HAIR, skin: '#c8966e', boots: '#231a14', hairStyle: 'topknot', height: 1.74, build: 1.12, elderly: false, feminine: false },
    personality: { ambition: 0.7, caution: 0.2, greed: 0.5, loyalty: 0.6, curiosity: 0.3 },
    aptitude: 'B',
    awakened: true,
    rank: 1,
    subStage: 'upper',
    homeLandmark: 'xiongHall',
    gu: ['moonlight_gu', 'white_boar_gu'],
    items: {},
    essential: false,
    loreNote: '原创角色。熊家寨见关系图（前山）。',
    canon: 'ORIGINAL',
  },
  {
    id: 'bai_guard',
    name: '白霜',
    title: '白家寨守卫',
    factionId: 'bai',
    role: '守卫',
    age: 24,
    appearance: { robeOuter: '#c9d3dd', robeInner: '#f3f5f8', trim: '#8fa3b5', sash: '#5f778c', hair: '#e6ebf0', skin: '#f0dccd', boots: '#3a4048', hairStyle: 'topknotPin', height: 1.77, build: 1.02, elderly: false, feminine: false },
    personality: { ambition: 0.4, caution: 0.7, greed: 0.2, loyalty: 0.85, curiosity: 0.2 },
    aptitude: 'B',
    awakened: true,
    rank: 1,
    subStage: 'upper',
    homeLandmark: 'baiHall',
    gu: ['moonlight_gu', 'jade_skin_gu'],
    items: {},
    essential: false,
    loreNote: '原创角色。',
    canon: 'ORIGINAL',
  },
];

export const NPC_BY_ID: ReadonlyMap<string, NpcDef> = new Map(NPC_DEFS.map((n) => [n.id, n]));

// Ground-level meeting places along the two sides of the academy stair, clear of the raised deck.
const academyYard: Record<string, [number, number]> = {
  academy_elder: [7.1, 2.6],
  fangyuan: [5.1, 4.5],
  fangzheng: [6.2, -1.0],
  gu_qin: [6.6, -3.0],
  gu_shizhu: [5.1, 6.3],
};

export function academyPosition(id: string): { x: number; z: number } {
  const centre = landmark('academy');
  const [dx, dz] = academyYard[id] ?? [7.2, 0];
  return { x: centre.x + dx, z: centre.z + dz };
}

export function homeOf(def: NpcDef): { x: number; z: number } {
  if (def.homeLandmark === 'academy') return academyPosition(def.id);
  return at(def.homeLandmark);
}

/** NPC ids that belong to a faction. */
export function factionNpcs(factionId: FactionId): string[] {
  return NPC_DEFS.filter((n) => n.factionId === factionId).map((n) => n.id);
}
