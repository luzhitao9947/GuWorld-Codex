// src/engine/worldSetup.ts
// Initial state of the Qingmao Mountain world: factions and their treasuries, merchants and their stock,
// resource nodes, and the NPC cast. Everything an inventory holds at the start is its ledger baseline;
// from then on it can only change through recorded transfers.

import { NPC_DEFS, homeOf } from '../data/npcs';
import type { GameEngine } from './gameEngine';
import { PRIMEVAL_STONE } from '../data/items';

export const STARTER_GU = ['moonlight_gu', 'vitality_leaf_gu', 'swift_step_gu', 'green_vine_gu'] as const;
/** Stones a newly awakened clan member receives for school supplies. */
export const ENROLLMENT_STONES = 10;
/** Stones the spring adds to the Gu Yue treasury each day. */
export const SPRING_YIELD_PER_DAY = 30;
/** Stipend day interval and amounts. */
export const STIPEND_PERIOD_DAYS = 5;
export const STIPEND_STUDENT = 5;
export const STIPEND_GUARD = 8;

export function setupFactions(e: GameEngine): void {
  e.economy.addFaction({ id: 'guyue', name: '古月寨', inventory: e.inv.create('faction:guyue', { [PRIMEVAL_STONE]: 240, moon_orchid_petal: 10, boar_meat: 6, green_bamboo_wine: 6, healing_salve: 4 }), reputation: 10, alarm: 0 });
  e.economy.addFaction({ id: 'xiong', name: '熊家寨', inventory: e.inv.create('faction:xiong', { [PRIMEVAL_STONE]: 80 }), reputation: 0, alarm: 0 });
  e.economy.addFaction({ id: 'bai', name: '白家寨', inventory: e.inv.create('faction:bai', { [PRIMEVAL_STONE]: 120, jade_powder: 4 }), reputation: 0, alarm: 0 });
  e.economy.addFaction({ id: 'villager', name: '青茅村', inventory: e.inv.create('faction:villager', { [PRIMEVAL_STONE]: 30, bamboo_leaf: 20, morning_dew: 6, bamboo_sap: 4 }), reputation: 5, alarm: 0 });
  e.economy.addFaction({ id: 'caravan', name: '蛤蟆商队', inventory: e.inv.create('faction:caravan', { [PRIMEVAL_STONE]: 600 }), reputation: 0, alarm: 0 });
}

/** Merchant profiles only: what each one trades and the stock level each aims for. */
export function registerMerchants(e: GameEngine): void {
  e.economy.addMerchant({
    characterId: 'shopkeeper',
    factionId: 'guyue',
    buys: ['food', 'material', 'relic', 'medicine'],
    priceBias: 1.05,
    stock: { moon_orchid_petal: 10, jade_powder: 6, iron_sand: 6, humus_spirit_soil: 6, glow_moss_scale: 4, firefly_dust: 4, morning_dew: 6, bamboo_leaf: 16, bamboo_sap: 6, healing_salve: 4, moonflower_bud: 2, moonlight_grass_seed: 4, vine_fiber: 4, boar_meat: 6, earth_heart_mud: 4, four_flavor_wine: 2, fine_jade: 2 },
    liveGu: {},
  });
  e.economy.addMerchant({
    characterId: 'winemaker',
    factionId: 'guyue',
    buys: ['food'],
    priceBias: 0.95,
    stock: { green_bamboo_wine: 20, earth_heart_mud: 3 },
    liveGu: {},
  });
  e.economy.addMerchant({
    characterId: 'hunter',
    factionId: 'guyue',
    buys: ['relic', 'material'],
    priceBias: 0.9,
    stock: { boar_meat: 8 },
    liveGu: {},
  });
  e.economy.addMerchant({
    characterId: 'farmer',
    factionId: 'villager',
    buys: ['food'],
    priceBias: 0.8,
    stock: { bamboo_leaf: 30, morning_dew: 8, bamboo_sap: 4 },
    liveGu: {},
  });
  e.economy.addMerchant({
    characterId: 'caravan_leader',
    factionId: 'caravan',
    buys: 'all',
    priceBias: 1.1,
    stock: { four_flavor_wine: 2, fine_jade: 3, fine_moon_orchid: 6, stabilizing_powder: 4, healing_salve: 6, moonflower_bud: 4, moonlight_grass_seed: 6, jade_powder: 8, green_bamboo_wine: 10 },
    liveGu: { copper_skin_gu: 28, swift_step_gu: 30, stealth_scales_gu: 45, little_light_gu: 26 },
  });
}

/** Opening stock, plus the live Gu the caravan starts out with. */
export function stockMerchants(e: GameEngine): void {
  const stock = (ownerId: string, items: Record<string, number>): void => {
    const inv = e.inventoryOf(ownerId);
    if (!inv) return;
    for (const [id, qty] of Object.entries(items)) e.inv.add(inv, id, qty, '开局面货');
  };
  stock('shopkeeper', { moon_orchid_petal: 8, jade_powder: 4, iron_sand: 4, humus_spirit_soil: 4, glow_moss_scale: 2, firefly_dust: 2, morning_dew: 4, bamboo_leaf: 14, bamboo_sap: 4, healing_salve: 3, moonflower_bud: 1, moonlight_grass_seed: 2, vine_fiber: 3, boar_meat: 4 });
  stock('winemaker', { green_bamboo_wine: 18, earth_heart_mud: 2 });
  stock('farmer', { bamboo_leaf: 24, morning_dew: 5 });
  stock('caravan_leader', { four_flavor_wine: 2, fine_jade: 3, fine_moon_orchid: 6, stabilizing_powder: 4, healing_salve: 6, moonflower_bud: 4, moonlight_grass_seed: 6, jade_powder: 8, green_bamboo_wine: 10 });
  for (const defId of ['copper_skin_gu', 'copper_skin_gu', 'swift_step_gu', 'stealth_scales_gu', 'little_light_gu']) {
    const inst = e.gu.spawn(defId, 'caravan_leader', 'shop', '蛤蟆商队自外地贩来');
    if (inst) inst.satiety = 90;
  }
}

export function setupResources(e: GameEngine): void {
  const r = e.resources;
  // Moon orchids — food of the Moonlight Gu — grow in the shaded bamboo sea.
  r.add({ id: 'orchid_w', itemId: 'moon_orchid_petal', name: '月兰', x: 70, z: -22, cap: 6, regrowPerDay: 3, hoursPerUnit: 0.5 });
  r.add({ id: 'orchid_e', itemId: 'moon_orchid_petal', name: '月兰', x: 118, z: 28, cap: 6, regrowPerDay: 3, hoursPerUnit: 0.5 });
  r.add({ id: 'orchid_s', itemId: 'moon_orchid_petal', name: '月兰', x: 96, z: 52, cap: 5, regrowPerDay: 2.5, hoursPerUnit: 0.5 });
  // Morning dew can only be gathered in the early hours.
  r.add({ id: 'dew_a', itemId: 'morning_dew', name: '竹叶晨露', x: 84, z: 6, cap: 8, regrowPerDay: 8, hoursPerUnit: 0.4, window: [4, 9] });
  r.add({ id: 'dew_b', itemId: 'morning_dew', name: '竹叶晨露', x: 60, z: 30, cap: 8, regrowPerDay: 8, hoursPerUnit: 0.4, window: [4, 9] });
  r.add({ id: 'dew_c', itemId: 'morning_dew', name: '竹叶晨露', x: 130, z: 10, cap: 6, regrowPerDay: 6, hoursPerUnit: 0.4, window: [4, 9] });
  r.add({ id: 'leaf_a', itemId: 'bamboo_leaf', name: '青茅竹叶', x: 88, z: -2, cap: 30, regrowPerDay: 15, hoursPerUnit: 0.25 });
  r.add({ id: 'leaf_b', itemId: 'bamboo_leaf', name: '青茅竹叶', x: 112, z: 40, cap: 30, regrowPerDay: 15, hoursPerUnit: 0.25 });
  r.add({ id: 'leaf_c', itemId: 'bamboo_leaf', name: '青茅竹叶', x: 64, z: 12, cap: 24, regrowPerDay: 12, hoursPerUnit: 0.25 });
  r.add({ id: 'sap_a', itemId: 'bamboo_sap', name: '青竹茎汁', x: 92, z: -6, cap: 8, regrowPerDay: 4, hoursPerUnit: 0.5 });
  r.add({ id: 'sap_b', itemId: 'bamboo_sap', name: '青竹茎汁', x: 124, z: 22, cap: 8, regrowPerDay: 4, hoursPerUnit: 0.5 });
  r.add({ id: 'humus_a', itemId: 'humus_spirit_soil', name: '腐殖灵土', x: 100, z: 14, cap: 8, regrowPerDay: 3, hoursPerUnit: 0.6 });
  r.add({ id: 'humus_b', itemId: 'humus_spirit_soil', name: '腐殖灵土', x: 76, z: 36, cap: 8, regrowPerDay: 3, hoursPerUnit: 0.6 });
  r.add({ id: 'moss_spring', itemId: 'glow_moss_scale', name: '萤苔', x: -12, z: 22, cap: 5, regrowPerDay: 2, hoursPerUnit: 0.6 });
  r.add({ id: 'moss_fissure', itemId: 'glow_moss_scale', name: '萤苔', x: 148, z: 44, cap: 5, regrowPerDay: 2, hoursPerUnit: 0.6 });
  r.add({ id: 'dust_spring', itemId: 'firefly_dust', name: '萤石碎屑', x: -16, z: 36, cap: 6, regrowPerDay: 2, hoursPerUnit: 0.6 });
  r.add({ id: 'iron_stream', itemId: 'iron_sand', name: '溪床铁矿砂', x: 60, z: 24, cap: 8, regrowPerDay: 3, hoursPerUnit: 0.6 });
  r.add({ id: 'iron_village', itemId: 'iron_sand', name: '溪床铁矿砂', x: -30, z: 98, cap: 8, regrowPerDay: 3, hoursPerUnit: 0.6 });
  r.add({ id: 'bud_w', itemId: 'moonflower_bud', name: '月兰花苞', x: 74, z: -26, cap: 2, regrowPerDay: 0.5, hoursPerUnit: 1 });
  r.add({ id: 'bud_e', itemId: 'moonflower_bud', name: '月兰花苞', x: 122, z: 32, cap: 2, regrowPerDay: 0.5, hoursPerUnit: 1 });
  r.add({ id: 'jade_fall', itemId: 'jade_powder', name: '瀑布崖玉屑', x: 126, z: -112, cap: 4, regrowPerDay: 1, hoursPerUnit: 1 });
  r.add({ id: 'vine_a', itemId: 'vine_fiber', name: '老藤', x: 66, z: 16, cap: 6, regrowPerDay: 2, hoursPerUnit: 0.5 });
  r.add({ id: 'seed_a', itemId: 'moonlight_grass_seed', name: '月光草', x: 78, z: -18, cap: 3, regrowPerDay: 1, hoursPerUnit: 0.8 });
  r.add({ id: 'mud_a', itemId: 'earth_heart_mud', name: '花心泥', x: 108, z: 8, cap: 4, regrowPerDay: 1, hoursPerUnit: 0.8 });
}

export function setupNpcs(e: GameEngine): void {
  for (const def of NPC_DEFS) {
    const inventory = e.inv.create(def.id, def.items);
    const home = homeOf(def);
    const npc = e.addCharacter({
      id: def.id,
      name: def.name,
      title: def.title,
      factionId: def.factionId,
      role: def.role,
      age: def.age,
      appearance: def.appearance,
      personality: def.personality,
      aptitude: def.aptitude,
      awakened: def.awakened,
      rank: def.rank,
      subStage: def.subStage,
      inventory,
      home,
      essential: def.essential,
      loreNote: def.loreNote,
    });
    for (const guId of def.gu) {
      const inst = e.gu.spawn(guId, def.id, 'storage', `${def.name}本就持有`);
      if (inst) {
        inst.refinedProgress = 100;
        inst.satiety = 70 + Math.floor(e.rng.next() * 30);
      }
    }
    npc.knownFacts.push(`home:${def.homeLandmark}`);
  }
}

/** NPCs of the Gu Yue clan who fight when the tide hits the gate. */
export const CLAN_DEFENDERS = ['guard_captain', 'guard_gate', 'academy_elder', 'clan_healer', 'hunter'];

/** Students who awaken at the same ceremony as the player, with the Gu the clan issues them. */
export const FELLOW_STUDENTS: { id: string; gu: string }[] = [
  { id: 'fangyuan', gu: 'moonlight_gu' },
  { id: 'fangzheng', gu: 'moonlight_gu' },
  { id: 'gu_shizhu', gu: 'moonlight_gu' },
  { id: 'gu_qin', gu: 'moonlight_gu' },
];
