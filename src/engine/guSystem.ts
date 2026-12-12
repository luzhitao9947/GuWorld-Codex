// src/engine/guSystem.ts
// Gu are living individuals with an owner, refinement state, satiety and health — never skill icons.
// Rules (WORLD_RULES §2): unrefined Gu cannot be activated; Gu starve and weaken without their specific
// food; ownership transfer is atomic and resets refinement; a vital Gu's death backfires on its host.

import { getGu } from '../data/guDefinitions';
import { getItem } from '../data/items';
import type { GuDefinition } from '../data/types';
import { activationCost as apCost, qualityMultiplier, spendEssence, type ApertureState } from './aperture';
import type { Inventory } from './auditLog';
import { clamp } from './rng';

export type GuLocation = 'storage' | 'wild' | 'shop' | 'vase';
export type GuStatus = 'wild' | 'healthy' | 'hungry' | 'weakened' | 'dying' | 'dead';

export interface GuInstance {
  instanceId: string;
  definitionId: string;
  ownerId: string | null;
  /** 0–100. 100 = fully refined to the current owner. */
  refinedProgress: number;
  /** 0–100. Falls every day; drives weakening and starvation. */
  satiety: number;
  /** 0–100. Drains when starving or from repeated activation. 0 = dead. */
  health: number;
  isVital: boolean;
  alive: boolean;
  location: GuLocation;
  originNote: string;
}

export interface GuResult {
  ok: boolean;
  reason: string;
}

export interface GuSnapshot {
  instances: GuInstance[];
  nextId: number;
}

/** Essence spent and progress gained per refinement session. */
export const REFINE_SESSION_HOURS = 2;

export class GuManager {
  private instances = new Map<string, GuInstance>();
  private nextId = 1;
  /** Human readable life-cycle events (birth, refinement, starvation, death, transfer). */
  readonly events: string[] = [];

  def(inst: GuInstance): GuDefinition {
    return getGu(inst.definitionId);
  }

  spawn(definitionId: string, ownerId: string | null, location: GuLocation, originNote: string): GuInstance | null {
    const def = getGu(definitionId);
    if (def.isImmortalGu && this.countAlive(definitionId) > 0) {
      this.log(`拒绝生成：仙蛊 ${def.name} 天地唯一，世间已有存活个体`);
      return null;
    }
    const instanceId = `gu_${this.nextId++}`;
    const inst: GuInstance = {
      instanceId,
      definitionId,
      ownerId,
      refinedProgress: ownerId ? 0 : 100,
      satiety: 100,
      health: 100,
      isVital: false,
      alive: true,
      location,
      originNote,
    };
    this.instances.set(instanceId, inst);
    this.log(`${def.name} 现世（${originNote}）`);
    return inst;
  }

  get(instanceId: string): GuInstance | undefined {
    return this.instances.get(instanceId);
  }

  all(): GuInstance[] {
    return [...this.instances.values()];
  }

  alive(): GuInstance[] {
    return this.all().filter((g) => g.alive);
  }

  ownedBy(ownerId: string, includeDead = false): GuInstance[] {
    return this.all().filter((g) => g.ownerId === ownerId && (includeDead || g.alive));
  }

  refinedOf(ownerId: string): GuInstance[] {
    return this.ownedBy(ownerId).filter((g) => g.refinedProgress >= 100);
  }

  countOf(ownerId: string, definitionId: string): number {
    return this.ownedBy(ownerId).filter((g) => g.definitionId === definitionId).length;
  }

  countAlive(definitionId: string): number {
    return this.alive().filter((g) => g.definitionId === definitionId).length;
  }

  vitalOf(ownerId: string): GuInstance | undefined {
    return this.ownedBy(ownerId).find((g) => g.isVital);
  }

  private log(msg: string): void {
    this.events.push(msg);
    if (this.events.length > 600) this.events.shift();
  }

  status(inst: GuInstance): GuStatus {
    if (!inst.alive) return 'dead';
    if (inst.ownerId === null && inst.location === 'wild') return 'wild';
    if (inst.satiety < 20) return inst.health < 40 ? 'dying' : 'weakened';
    if (inst.satiety < 50) return 'hungry';
    return 'healthy';
  }

  /** Effect multiplier from satiety: a starving Gu is much weaker. */
  satietyMultiplier(inst: GuInstance): number {
    if (!inst.alive) return 0;
    if (inst.satiety >= 50) return 1;
    if (inst.satiety >= 20) return 0.85;
    return 0.65;
  }

  /** Whether this Gu still needs feeding. Wild Gu forage for themselves. */
  needsFeeding(inst: GuInstance): boolean {
    return inst.alive && inst.ownerId !== null;
  }

  /** One refinement session (炼化归属): 2 game hours and essence spent from the host's aperture. */
  refine(instId: string, ownerId: string, aperture: ApertureState): GuResult & { progressAdded?: number; essenceSpent?: number } {
    const inst = this.instances.get(instId);
    if (!inst) return { ok: false, reason: '蛊虫不存在' };
    if (!inst.alive) return { ok: false, reason: '蛊虫已死亡' };
    if (inst.ownerId !== ownerId) return { ok: false, reason: '此蛊不为你所有' };
    if (inst.location !== 'storage') return { ok: false, reason: '蛊虫须收入体内方可炼化' };
    if (inst.refinedProgress >= 100) return { ok: false, reason: '已炼化完成' };
    const def = this.def(inst);
    const cost = apCost(aperture, 8, def.rank);
    if (!spendEssence(aperture, cost)) return { ok: false, reason: `真元不足（本次炼化需 ${cost.toFixed(1)}）` };
    const perSession = (25 * qualityMultiplier(aperture)) / def.rank;
    const before = inst.refinedProgress;
    inst.refinedProgress = clamp(inst.refinedProgress + perSession, 0, 100);
    if (inst.refinedProgress >= 100) this.log(`${def.name} 炼化完成，已认主`);
    return { ok: true, reason: '', progressAdded: inst.refinedProgress - before, essenceSpent: cost };
  }

  /** Feed the Gu its specific food. One unit restores 60 satiety and mends 15 health. */
  feed(instId: string, ownerId: string, inventory: Inventory, invsys: { remove(inv: Inventory, id: string, q: number, r: string): boolean }): GuResult {
    const inst = this.instances.get(instId);
    if (!inst) return { ok: false, reason: '蛊虫不存在' };
    if (!inst.alive) return { ok: false, reason: '蛊虫已死亡' };
    if (inst.ownerId !== ownerId) return { ok: false, reason: '此蛊不为你所有' };
    if (inst.satiety >= 99.5) return { ok: false, reason: '此蛊并不饥饿' };
    const def = this.def(inst);
    const food = getItem(def.foodItemId);
    if (!invsys.remove(inventory, def.foodItemId, 1, `喂养${def.name}`)) {
      return { ok: false, reason: `缺少食料：${food.name}` };
    }
    inst.satiety = clamp(inst.satiety + 60, 0, 100);
    inst.health = clamp(inst.health + 15, 0, 100);
    return { ok: true, reason: '' };
  }

  canActivate(instId: string, actorId: string, aperture: ApertureState | null): GuResult & { cost?: number } {
    const inst = this.instances.get(instId);
    if (!inst) return { ok: false, reason: '蛊虫不存在' };
    const def = this.def(inst);
    if (!inst.alive) return { ok: false, reason: `${def.name}已死亡` };
    if (inst.ownerId !== actorId) return { ok: false, reason: `${def.name}尚未炼化归属，无法催动` };
    if (inst.refinedProgress < 100) return { ok: false, reason: `${def.name}炼化未成（${inst.refinedProgress.toFixed(0)}%），无法催动` };
    if (def.functionType === 'specialEvent') return { ok: false, reason: `${def.name}不可催动` };
    if (def.functionType === 'storage') return { ok: false, reason: `${def.name}为被动之蛊，无需催动` };
    if (inst.satiety <= 0) return { ok: false, reason: `${def.name}饥饿无力，难以催动` };
    if (!aperture || !aperture.awakened) return { ok: false, reason: '尚未开窍' };
    const cost = apCost(aperture, def.activationCost, def.rank);
    if (aperture.essence + 1e-9 < cost) return { ok: false, reason: `真元不足（需 ${cost.toFixed(1)}）` };
    return { ok: true, reason: '', cost };
  }

  /** Called by the combat layer after a successful activation. Driving a Gu wears it. */
  applyActivationWear(inst: GuInstance, wear = 1.5): void {
    inst.health = clamp(inst.health - wear, 0, 100);
    if (inst.health <= 0) this.kill(inst, '被过度催动，寿元耗尽');
  }

  setVital(instId: string, ownerId: string): GuResult {
    const inst = this.instances.get(instId);
    if (!inst || !inst.alive) return { ok: false, reason: '蛊虫不存在' };
    if (inst.ownerId !== ownerId) return { ok: false, reason: '此蛊不为你所有' };
    if (inst.refinedProgress < 100) return { ok: false, reason: '须炼化完成后方可定为本命蛊' };
    const def = this.def(inst);
    if (def.functionType === 'specialEvent' || def.functionType === 'storage') return { ok: false, reason: `${def.name}不宜作为本命蛊` };
    for (const other of this.ownedBy(ownerId)) other.isVital = false;
    inst.isVital = true;
    this.log(`${def.name}被定为${ownerId}的本命蛊`);
    return { ok: true, reason: '' };
  }

  /** Ownership transfer. Vital Gu refuse; a new owner must refine the Gu again from scratch. */
  transfer(instId: string, newOwnerId: string): GuResult {
    const inst = this.instances.get(instId);
    if (!inst) return { ok: false, reason: '蛊虫不存在' };
    if (!inst.alive) return { ok: false, reason: '蛊虫已死亡' };
    if (inst.isVital) return { ok: false, reason: '本命蛊与性命相连，无法转让' };
    const def = this.def(inst);
    inst.ownerId = newOwnerId;
    inst.refinedProgress = newOwnerId ? 0 : 100;
    if (!newOwnerId) inst.location = 'wild';
    this.log(`${def.name}易主，归 ${newOwnerId ?? '山野'}`);
    return { ok: true, reason: '' };
  }

  /** Damage a Gu (e.g. refinement failure, killer-move backlash). Returns true if a vital Gu died. */
  damage(inst: GuInstance, amount: number, cause: string): boolean {
    if (!inst.alive) return false;
    inst.health = clamp(inst.health - amount, 0, 100);
    if (inst.health <= 0) return this.kill(inst, cause);
    return false;
  }

  kill(inst: GuInstance, cause: string): boolean {
    if (!inst.alive) return false;
    inst.alive = false;
    inst.health = 0;
    const def = this.def(inst);
    this.log(`${def.name}消亡（${cause}）`);
    const wasVital = inst.isVital;
    inst.isVital = false;
    return wasVital;
  }

  /**
   * Daily life tick. Returns the ids of Gu that died today.
   * Only owned Gu starve: wild Gu forage for themselves; NPC and player Gu follow the same rule.
   */
  dailyTick(): string[] {
    const died: string[] = [];
    for (const inst of this.instances.values()) {
      if (!inst.alive || !this.needsFeeding(inst)) continue;
      const def = this.def(inst);
      inst.satiety = clamp(inst.satiety - 100 / def.feedingIntervalDays, 0, 100);
      if (inst.satiety <= 0) inst.health = clamp(inst.health - 25, 0, 100);
      else if (inst.satiety < 20) inst.health = clamp(inst.health - 8, 0, 100);
      else if (inst.satiety >= 50) inst.health = clamp(inst.health + 4, 0, 100);
      if (inst.health <= 0) {
        this.kill(inst, '长久未得食料，饥饿而死');
        died.push(inst.instanceId);
      }
    }
    return died;
  }

  serialize(): GuSnapshot {
    return { instances: this.all().map((g) => ({ ...g })), nextId: this.nextId };
  }

  restore(snap: GuSnapshot): void {
    this.instances = new Map(snap.instances.map((g) => [g.instanceId, { ...g }]));
    this.nextId = snap.nextId;
  }
}
