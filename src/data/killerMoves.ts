// src/data/killerMoves.ts
// Killer moves (杀招): several Gu driven in a required order produce an effect none of them yields alone.
// A killer move is NOT "several skills cast together": it has a windup, a real essence cost, wears the Gu
// that take part, and backfires if the windup is interrupted (LORE_BIBLE §3: “五转杀招…金汤蛊寿终正寝”).

import type { LoreTag } from './types';

export type KillerEffect =
  /** A fan of empowered moon blades. */
  | { kind: 'volley'; damageMul: number; count: number; pierce: boolean; spread: number }
  /** Body-hardening charge: strength + guard for a duration, plus an immediate close-range strike. */
  | { kind: 'charge'; damage: number; guardReduction: number; strength: number; durationSeconds: number }
  /** Bind every enemy ahead, then release an empowered blade that strikes true. */
  | { kind: 'bindStrike'; bindSeconds: number; radius: number; damageMul: number };

export interface KillerMoveDef {
  id: string;
  name: string;
  loreTag: LoreTag;
  canonReference: string;
  /** Definition ids of every Gu that takes part. */
  guIds: string[];
  /** Gu must be driven in this order (definition ids). Must be a permutation of guIds. */
  sequence: string[];
  /** Multiplier on the summed base essence cost of the participating Gu. */
  costMul: number;
  windupSeconds: number;
  recoverySeconds: number;
  effect: KillerEffect;
  /** Health each participating Gu loses when the move fires. */
  wear: number;
  description: string;
}

const INFERRED = 'INFERRED' as LoreTag;
const ORIGINAL = 'ORIGINAL' as LoreTag;
const ADAPTED = 'ADAPTED' as LoreTag;

export const KILLER_MOVES: KillerMoveDef[] = [
  {
    id: 'km_moon_volley',
    name: '月刃三连',
    loreTag: INFERRED,
    canonReference: '多蛊协同成杀招为原著概念；此招为游戏改编',
    guIds: ['little_light_gu', 'moonlight_gu'],
    sequence: ['little_light_gu', 'moonlight_gu'],
    costMul: 1.25,
    windupSeconds: 0.45,
    recoverySeconds: 0.35,
    effect: { kind: 'volley', damageMul: 1.35, count: 3, pierce: false, spread: 0.28 },
    wear: 10,
    description: '先催小光蛊增幅光华，再催月光蛊连挥三道月刃。',
  },
  {
    id: 'km_jade_boar',
    name: '玉豕劲',
    loreTag: ADAPTED,
    canonReference: '玉皮蛊与白豕蛊并见于第一卷第63节标题；组合方式为游戏改编',
    guIds: ['jade_skin_gu', 'white_boar_gu'],
    sequence: ['jade_skin_gu', 'white_boar_gu'],
    costMul: 1.2,
    windupSeconds: 0.3,
    recoverySeconds: 0.3,
    effect: { kind: 'charge', damage: 34, guardReduction: 0.35, strength: 18, durationSeconds: 12 },
    wear: 9,
    description: '玉皮护体，白豕发力，近身一击并短暂刀枪不入。',
  },
  {
    id: 'km_vine_moon',
    name: '藤缚月斩',
    loreTag: ORIGINAL,
    canonReference: '游戏原创杀招',
    guIds: ['green_vine_gu', 'moonlight_gu'],
    sequence: ['green_vine_gu', 'moonlight_gu'],
    costMul: 1.2,
    windupSeconds: 0.5,
    recoverySeconds: 0.35,
    effect: { kind: 'bindStrike', bindSeconds: 2.6, radius: 4.5, damageMul: 2.0 },
    wear: 10,
    description: '青藤破土缠敌，再以月刃重斩被缚之人。',
  },
  {
    id: 'km_moon_edge_pierce',
    name: '月芒贯空',
    loreTag: INFERRED,
    canonReference: '月芒蛊配方待原文复核；此招为游戏改编',
    guIds: ['little_light_gu', 'moonlight_gu', 'moonglow_gu'],
    sequence: ['little_light_gu', 'moonlight_gu', 'moonglow_gu'],
    costMul: 1.2,
    windupSeconds: 0.6,
    recoverySeconds: 0.45,
    effect: { kind: 'volley', damageMul: 1.5, count: 2, pierce: true, spread: 0.12 },
    wear: 14,
    description: '三蛊连催，月芒贯穿一线之上的所有敌人。',
  },
];

export const KILLER_BY_ID: ReadonlyMap<string, KillerMoveDef> = new Map(KILLER_MOVES.map((k) => [k.id, k]));

export function getKillerMove(id: string): KillerMoveDef {
  const k = KILLER_BY_ID.get(id);
  if (!k) throw new Error(`Unknown killer move: ${id}`);
  return k;
}

/** A player-designed killer move. Validated before it can be used. */
export interface CustomMoveSpec {
  id: string;
  name: string;
  coreGuId: string;
  supportGuIds: string[];
  sequence: string[];
  powerMul: number;
  costMul: number;
}

export const CUSTOM_MOVE_LIMITS = {
  minGu: 2,
  maxGu: 4,
  minCostMul: 0.9,
  maxCostMul: 2.5,
  /** powerMul may not exceed 1 + 0.6 × (number of support Gu). */
  maxPowerPerSupport: 0.6,
};
