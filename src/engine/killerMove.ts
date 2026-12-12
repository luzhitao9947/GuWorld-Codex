// src/engine/killerMove.ts
// Killer-move learning and the legality check for player-designed moves.
// A custom move is rejected unless its cost and power stay inside bounds derived from its parts, so there is
// no zero-cost loop and no unbounded damage stacking (directive §12).

import { getGu } from '../data/guDefinitions';
import { CUSTOM_MOVE_LIMITS, KILLER_MOVES, getKillerMove, type CustomMoveSpec, type KillerMoveDef } from '../data/killerMoves';
import type { GuDefinition } from '../data/types';

export interface MoveValidation {
  ok: boolean;
  reasons: string[];
  /** Sum of the parts' base essence cost, before quality. */
  baseCost: number;
  windupSeconds: number;
  wear: number;
}

export interface KillerSnapshot {
  known: [string, string[]][];
  custom: [string, CustomMoveSpec[]][];
}

export class KillerMoveSystem {
  private known = new Map<string, Set<string>>();
  private custom = new Map<string, CustomMoveSpec[]>();

  reset(): void {
    this.known.clear();
    this.custom.clear();
  }

  knownOf(ownerId: string): KillerMoveDef[] {
    return [...(this.known.get(ownerId) ?? [])].map(getKillerMove);
  }

  customOf(ownerId: string): CustomMoveSpec[] {
    return this.custom.get(ownerId) ?? [];
  }

  knows(ownerId: string, moveId: string): boolean {
    return this.known.get(ownerId)?.has(moveId) ?? false;
  }

  learn(ownerId: string, moveId: string): boolean {
    getKillerMove(moveId);
    let s = this.known.get(ownerId);
    if (!s) {
      s = new Set();
      this.known.set(ownerId, s);
    }
    if (s.has(moveId)) return false;
    s.add(moveId);
    return true;
  }

  /**
   * Learn every fixed move the master can already perform: all participating Gu are refined, and any
   * Rank-2 participant was produced by a recipe the master knows.
   */
  learnAvailable(ownerId: string, refinedGuDefIds: string[], recipeOutputsKnown: string[]): string[] {
    const learned: string[] = [];
    for (const def of KILLER_MOVES) {
      const hasGu = def.guIds.every((g) => refinedGuDefIds.includes(g));
      const advancedOk = def.guIds.filter((g) => getGu(g).rank >= 2).every((g) => recipeOutputsKnown.includes(g));
      if (hasGu && advancedOk && this.learn(ownerId, def.id)) learned.push(def.id);
    }
    return learned;
  }

  /** Design a custom move. Stored only when it passes validateCustomMove. */
  designCustom(
    ownerId: string,
    spec: Omit<CustomMoveSpec, 'id'>,
    refinedGuDefIds: string[],
  ): { ok: boolean; reasons: string[]; spec: CustomMoveSpec | null } {
    const check = validateCustomMove(spec, refinedGuDefIds);
    if (!check.ok) return { ok: false, reasons: check.reasons, spec: null };
    const full: CustomMoveSpec = { ...spec, id: `custom_${hashName(ownerId + '|' + spec.name + '|' + spec.sequence.join(','))}` };
    let list = this.custom.get(ownerId);
    if (!list) {
      list = [];
      this.custom.set(ownerId, list);
    }
    if (!list.some((m) => m.id === full.id)) list.push(full);
    return { ok: true, reasons: [], spec: full };
  }

  serialize(): KillerSnapshot {
    return {
      known: [...this.known.entries()].map(([k, s]) => [k, [...s]]),
      custom: [...this.custom.entries()],
    };
  }

  restore(snap: KillerSnapshot): void {
    this.known = new Map(snap.known.map(([k, ids]) => [k, new Set(ids)]));
    this.custom = new Map(snap.custom);
  }
}

function hashName(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

function safeDef(id: string): GuDefinition | undefined {
  try {
    return getGu(id);
  } catch {
    return undefined;
  }
}

/**
 * Validate a player-designed move against its parts:
 *  - 2–4 distinct Gu, all activatable (no special-event or passive storage Gu), all refined by the designer;
 *  - the sequence is a permutation of the Gu set; the core is an attack or control Gu;
 *  - essence cost multiplier within [0.9, 2.5] of the summed base costs (no zero-cost loop);
 *  - power multiplier at most 1 + 0.6 × supports (no unbounded stacking).
 */
export function validateCustomMove(spec: Omit<CustomMoveSpec, 'id'>, refinedGuDefIds: string[]): MoveValidation {
  const reasons: string[] = [];
  const L = CUSTOM_MOVE_LIMITS;
  const ids = [spec.coreGuId, ...spec.supportGuIds];
  const unique = new Set(ids);

  if (ids.length < L.minGu || ids.length > L.maxGu) reasons.push(`杀招须由 ${L.minGu}–${L.maxGu} 只蛊虫组成`);
  if (unique.size !== ids.length) reasons.push('杀招中不可重复使用同一只蛊虫');
  const name = spec.name.trim();
  if (name.length < 2 || name.length > 8) reasons.push('杀招名须为 2–8 字');

  let baseCost = 0;
  for (const id of unique) {
    const def = safeDef(id);
    if (!def) {
      reasons.push(`未知蛊虫：${id}`);
      continue;
    }
    if (!refinedGuDefIds.includes(id)) reasons.push(`尚未炼化${def.name}，不能用于自创杀招`);
    if (def.functionType === 'specialEvent' || def.functionType === 'storage') reasons.push(`${def.name}无法参与杀招`);
    else baseCost += def.activationCost;
  }

  const core = safeDef(spec.coreGuId);
  if (core && core.functionType !== 'attack' && core.functionType !== 'control') reasons.push('核心蛊须为攻击或控制之蛊');

  const seqUnique = new Set(spec.sequence);
  const isPermutation =
    spec.sequence.length === ids.length && seqUnique.size === ids.length && [...unique].every((id) => seqUnique.has(id));
  if (!isPermutation) reasons.push('催动顺序必须恰好包含每只蛊虫各一次');

  if (spec.costMul < L.minCostMul || spec.costMul > L.maxCostMul) reasons.push(`真元消耗倍率须在 ${L.minCostMul}–${L.maxCostMul} 之间`);
  const maxPower = 1 + L.maxPowerPerSupport * Math.max(0, ids.length - 1);
  if (!(spec.powerMul >= 1) || spec.powerMul > maxPower) reasons.push(`威力倍率须在 1–${maxPower.toFixed(1)} 之间`);

  return {
    ok: reasons.length === 0,
    reasons,
    baseCost,
    windupSeconds: 0.25 + 0.12 * ids.length,
    wear: 8 + 2 * ids.length,
  };
}
