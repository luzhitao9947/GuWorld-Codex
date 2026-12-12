// src/engine/character.ts
// Shared character state. The player, clan NPCs, mortals and wandering cultivators all use this shape, so
// every rule (aperture, Gu ownership, feeding, ledger) applies to them identically.

import type { AptitudeGrade, Rank, Vec2 } from '../data/types';
import { createAperture, SUBSTAGES, type ApertureState } from './aperture';
import type { Inventory } from './auditLog';

export type FactionId = 'guyue' | 'xiong' | 'bai' | 'caravan' | 'villager' | 'none';

export type HairStyle = 'topknot' | 'topknotLong' | 'topknotPin' | 'bun' | 'looseLong' | 'bald';

export interface Appearance {
  /** outer robe */
  robeOuter: string;
  /** inner collar layer and skirt panel */
  robeInner: string;
  /** collar edges, cuffs and hem */
  trim: string;
  sash: string;
  hair: string;
  skin: string;
  boots: string;
  hairStyle: HairStyle;
  /** metres */
  height: number;
  /** 0.85 slight … 1.15 broad */
  build: number;
  elderly: boolean;
  feminine: boolean;
}

export interface Personality {
  ambition: number;
  caution: number;
  greed: number;
  loyalty: number;
  curiosity: number;
}

export interface MemoryEntry {
  day: number;
  text: string;
}

export type NpcActionType =
  | 'idle'
  | 'cultivate'
  | 'forage'
  | 'hunt'
  | 'trade'
  | 'patrol'
  | 'rest'
  | 'social'
  | 'academy'
  | 'flee'
  | 'defend'
  | 'seekInheritance';

export interface NpcAction {
  type: NpcActionType;
  startedDay: number;
  hoursLeft: number;
  /** why the NPC chose this, shown in the UI so behaviour is never opaque */
  reason: string;
  /** where the action wants the body to be; the renderer walks the NPC there */
  targetPos: Vec2 | null;
}

export interface CharacterState {
  id: string;
  name: string;
  title: string;
  isPlayer: boolean;
  factionId: FactionId;
  role: string;
  age: number;
  appearance: Appearance;
  aperture: ApertureState;
  inventory: Inventory;
  hp: number;
  maxHp: number;
  pos: Vec2;
  facing: number;
  home: Vec2;
  alive: boolean;
  personality: Personality;
  /** Facts this character has personally learned or been told. Others' secrets stay unknown. */
  knownFacts: string[];
  memory: MemoryEntry[];
  /** characterId → -100..100 */
  relations: Record<string, number>;
  action: NpcAction;
  lod: 'high' | 'low';
  /** quick-slot Gu instance ids */
  hotbar: string[];
  kills: number;
  /** Story-critical characters cannot die in random events. */
  essential: boolean;
  /** provenance note for the codex */
  loreNote: string;
  /** currently instantiated in the scene */
  visible: boolean;
}

export function maxHpFor(aperture: ApertureState): number {
  if (!aperture.awakened) return 80;
  const stage = (aperture.rank - 1) * 4 + SUBSTAGES.indexOf(aperture.subStage);
  return 100 + stage * 14;
}

/** Rank power used for combat suppression: rank + 0.25 per sub-stage. */
export function rankPowerOf(aperture: ApertureState): number {
  if (!aperture.awakened) return 0.15;
  return aperture.rank + SUBSTAGES.indexOf(aperture.subStage) * 0.25;
}

export function emptyAction(type: NpcActionType = 'idle', reason = ''): NpcAction {
  return { type, startedDay: 0, hoursLeft: 0, reason, targetPos: null };
}

export function createCharacter(init: {
  id: string;
  name: string;
  title?: string;
  isPlayer?: boolean;
  factionId: FactionId;
  role: string;
  age: number;
  appearance: Appearance;
  personality: Personality;
  aptitude: AptitudeGrade;
  awakened: boolean;
  rank?: Rank;
  subStage?: (typeof SUBSTAGES)[number];
  inventory: Inventory;
  home: Vec2;
  essential?: boolean;
  loreNote?: string;
}): CharacterState {
  const aperture = createAperture(init.aptitude);
  if (init.awakened) {
    aperture.awakened = true;
    aperture.rank = init.rank ?? 1;
    aperture.subStage = init.subStage ?? 'initial';
  }
  const hp = maxHpFor(aperture);
  return {
    id: init.id,
    name: init.name,
    title: init.title ?? '',
    isPlayer: init.isPlayer ?? false,
    factionId: init.factionId,
    role: init.role,
    age: init.age,
    appearance: init.appearance,
    aperture,
    inventory: init.inventory,
    hp,
    maxHp: hp,
    pos: { ...init.home },
    facing: 0,
    home: { ...init.home },
    alive: true,
    personality: { ...init.personality },
    knownFacts: [],
    memory: [],
    relations: {},
    action: emptyAction(),
    lod: 'low',
    hotbar: [],
    kills: 0,
    essential: init.essential ?? false,
    loreNote: init.loreNote ?? '',
    visible: false,
  };
}
