// src/data/types.ts
// Core domain types shared by the headless simulation engine (src/engine) and the renderer (src/render).
// Mirrors ue5_blueprint/GuWorldTypes.h 1:1 so a Phase-2 UE5 migration is a mechanical translation.

/** Lore provenance tags. Never present INFERRED/ADAPTED/ORIGINAL content as CANON. */
export type LoreTag = 'CANON' | 'INFERRED' | 'ADAPTED' | 'ORIGINAL';

/** Aptitude grades. Percent bounds follow LORE_BIBLE.md §2.1 */
export type AptitudeGrade = 'D' | 'C' | 'B' | 'A' | 'TEN_EXTREME';

/** 0 = mortal (unawakened), 1..5 = Rank Gu Master. Immortal ranks are NOT implemented. */
export type Rank = 0 | 1 | 2 | 3 | 4 | 5;
export type SubStage = 'initial' | 'middle' | 'upper' | 'peak';

export type GuPath =
  | 'light'
  | 'strength'
  | 'refinement'
  | 'wisdom'
  | 'wood'
  | 'food'
  | 'transformation'
  | 'dark'
  | 'wind'
  | 'space'
  | 'human'
  | 'rule';

export type GuFunctionType =
  | 'attack'
  | 'defense'
  | 'movement'
  | 'scout'
  | 'healing'
  | 'support'
  | 'control'
  | 'storage'
  | 'specialEvent';

/** Mechanical payload consumed by the combat / exploration layer. Every Gu has a distinct kind. */
export type GuEffect =
  | { kind: 'openAperture' }
  | { kind: 'moonBlade'; damage: number; speed: number; pierce: boolean; range: number }
  | { kind: 'purify'; steps: number; durationHours: number }
  | { kind: 'strength'; bonus: number; durationSeconds: number }
  | { kind: 'defense'; physicalReduction: number; moonReduction: number; strengthBonus: number; durationSeconds: number }
  | { kind: 'heal'; healPerSecond: number; durationSeconds: number }
  | { kind: 'earthSense'; radius: number }
  | { kind: 'stealth'; detectionMultiplier: number; durationSeconds: number }
  | { kind: 'lightAmplify'; amplification: number; durationSeconds: number }
  | { kind: 'moveSpeed'; multiplier: number; durationSeconds: number }
  | { kind: 'bind'; durationSeconds: number; radius: number }
  | { kind: 'storage'; capacityBonus: number };

export interface GuDefinition {
  id: string;
  name: string;
  rank: Rank;
  path: GuPath;
  functionType: GuFunctionType;
  loreTag: LoreTag;
  canonReference: string;
  /** Item id consumed when feeding this Gu. */
  foodItemId: string;
  /** In-game days to go from full satiety (100) to empty (0) without feeding. */
  feedingIntervalDays: number;
  /** Base primeval essence cost at Rank-1 Initial quality. Actual cost = base / qualityMultiplier. */
  activationCost: number;
  /** Human readable activation condition, always visible in the UI. */
  activationCondition: string;
  range: 'self' | 'melee' | 'ranged' | 'area' | 'world';
  isImmortalGu: boolean;
  /** Flavor describing the creature's actual form (drives the 3D model). */
  appearance: string;
  effect: GuEffect;
}

export type ItemCategory = 'stone' | 'food' | 'material' | 'medicine' | 'book' | 'relic';

export interface ItemDef {
  id: string;
  name: string;
  category: ItemCategory;
  basePrice: number;
  description: string;
  loreTag: LoreTag;
}

export interface Vec2 {
  x: number;
  z: number;
}
