// src/engine/npcSimulation.ts
// Utility AI for NPCs. Each decision scores every available action against the NPC's own state and
// personality and records a plain-language reason, so behaviour is never opaque. NPCs live under the same
// rules as the player: their Gu starve, their essence is spent per activation, their walls need washing.

import { getGu } from '../data/guDefinitions';
import { getItem, PRIMEVAL_STONE } from '../data/items';
import { academyPosition } from '../data/npcs';
import { breakthrough, canBreakthrough, effectiveStageName, maxEssence, nourishWall, RANK_UP_STONES, WASH_COST } from './aperture';
import type { InventorySystem } from './auditLog';
import { maxHpFor, type CharacterState, type NpcAction, type NpcActionType } from './character';
import type { EconomySystem } from './factionEconomy';
import type { GuManager } from './guSystem';
import type { InheritanceSystem } from './inheritance';
import { hashString, type Rng } from './rng';
import { landmark } from './terrain';
import type { Clock, ResourceField, ResourceNode, WolfTide } from './worldEvents';

/** What the simulator is allowed to touch. The engine supplies it. */
export interface NpcWorld {
  clock: Clock;
  rng: Rng;
  gu: GuManager;
  inv: InventorySystem;
  economy: EconomySystem;
  resources: ResourceField;
  wolves: WolfTide;
  inheritance: InheritanceSystem;
  /** Off-screen hunt: what the hunter brought back and whether it got hurt. */
  hunt: (npc: CharacterState, hours: number) => { meat: number; tusks: number; hurt: boolean };
  /** The merchant a character would trade with, or null. */
  merchantFor: (npc: CharacterState) => string | null;
  log: (text: string) => void;
}

export interface ActionOption {
  type: NpcActionType;
  score: number;
  reason: string;
}

const DURATION: Record<NpcActionType, number> = {
  idle: 1,
  cultivate: 3,
  forage: 3,
  hunt: 4,
  trade: 1,
  patrol: 4,
  rest: 9,
  social: 2,
  academy: 4,
  flee: 2,
  defend: 4,
  seekInheritance: 6,
};

const RELICS = ['boar_tusk', 'wolf_fang'];
const FOOD_SURPLUS = 10;
const STONE_RESERVE = 6;
const STONE_ESSENCE = 12;

function count(npc: CharacterState, itemId: string): number {
  return npc.inventory.items[itemId] ?? 0;
}

export class NpcSimulator {
  /** fractional gathering progress, keyed by character and item */
  private gatherAcc = new Map<string, number>();

  serialize(): [string, number][] {
    return [...this.gatherAcc.entries()];
  }

  restore(rows: [string, number][]): void {
    this.gatherAcc = new Map(rows);
  }

  /** Score every action for this NPC right now. Highest first. */
  evaluate(npc: CharacterState, w: NpcWorld): ActionOption[] {
    const p = npc.personality;
    const ap = npc.aperture;
    const opts: ActionOption[] = [];
    const add = (type: NpcActionType, score: number, reason: string): void => {
      opts.push({ type, score, reason });
    };
    const owned = w.gu.ownedBy(npc.id);
    const missing = owned.filter((g) => g.satiety < 50 && count(npc, getGu(g.definitionId).foodItemId) < 1);
    const stones = count(npc, PRIMEVAL_STONE);
    const needBoar = missing.some((g) => getGu(g.definitionId).foodItemId === 'boar_meat');
    const names = missing.map((g) => getGu(g.definitionId).name).join('、');

    if (npc.hp < npc.maxHp * 0.3) add('flee', 12, '伤势沉重，避战保命');
    if (w.wolves.active && npc.aperture.awakened && npc.factionId === 'guyue') add('defend', 9, '兽潮攻寨，赴寨门御敌');
    if (w.clock.isNight) add('rest', 3, '夜深归寝');

    if (missing.length > 0) {
      add('forage', 1.9 + 0.3 * p.curiosity, `${names}将饿，往山野采集食料`);
      add('trade', stones >= 4 ? 1.8 : 0.3, stones >= 4 ? `${names}将饿，往铺子购食料` : '蛊虫将饿，却无元石');
      add('hunt', (0.4 + p.greed * 0.8 + (needBoar ? 1.0 : 0)) * (1 - p.caution * 0.5), needBoar ? `${names}要吃肉，往野猪林狩猎` : '往野猪林碰碰运气');
    }

    if (ap.awakened) {
      const full = ap.essence >= maxEssence(ap) * 0.5;
      const ready = ap.wallProgress >= 100;
      add(
        'cultivate',
        (0.7 + p.ambition * 1.2) * (full || ready ? 1 : 0.25) * (ready ? 1.6 : 1),
        ready ? '窍壁已盈，打坐寻机突破' : full ? '真元充盈，打坐冲刷窍壁' : '真元未复，静坐养元',
      );
    }

    if (npc.role === '学子' && !w.clock.isNight && w.clock.hour >= 7 && w.clock.hour < 16) add('academy', 1.0, '往学堂上课');
    if (npc.role === '守卫' && !w.wolves.active) add('patrol', 1.3, '巡守寨门');

    const seeker = (w.inheritance.knowsRumor(npc.id) || w.inheritance.knowsSite(npc.id)) && w.inheritance.phase !== 'claimed';
    if (seeker) {
      const site = w.inheritance.knowsSite(npc.id);
      add(
        'seekInheritance',
        (0.6 + p.ambition) * (site ? 1.3 : 0.55) * (1 - p.caution * 0.35),
        site ? '已知山缝所在，往竹海尽头发掘花酒遗藏' : '循传闻往竹海寻访花酒遗藏',
      );
    }
    add('social', 0.35 * (1 + p.loyalty * 0.4), '到广场与人闲谈');
    add('idle', 0.2, '无事可做');

    for (const o of opts) o.score *= w.rng.range(0.8, 1.2);
    return opts.sort((a, b) => b.score - a.score);
  }

  decide(npc: CharacterState, w: NpcWorld, force = false): NpcAction {
    const top = this.evaluate(npc, w)[0];
    // Stick with the current action until it runs out, unless something urgent supersedes it.
    const urgent = top.type === 'flee' || top.type === 'defend';
    const keepGoing = !force && npc.action.hoursLeft > 0.25 && npc.action.type !== 'idle' && (!urgent || npc.action.type === top.type);
    if (keepGoing) return npc.action;
    npc.action = {
      type: top.type,
      startedDay: w.clock.day,
      hoursLeft: DURATION[top.type],
      reason: top.reason,
      targetPos: this.targetFor(npc, top.type, w),
    };
    return npc.action;
  }

  /** Where an action wants the body. Each character gets its own offset so a group does not stack. */
  targetFor(npc: CharacterState, type: NpcActionType, w: NpcWorld): { x: number; z: number } | null {
    const spread = (x: number, z: number): { x: number; z: number } => {
      const h = hashString(npc.id);
      const angle = (h % 628) / 100;
      const r = 0.8 + ((h >> 8) % 260) / 100;
      return { x: x + Math.sin(angle) * r, z: z + Math.cos(angle) * r };
    };
    const at = (landmarkId: string): { x: number; z: number } => spread(landmark(landmarkId).x, landmark(landmarkId).z);
    switch (type) {
      case 'academy':
        return academyPosition(npc.id);
      case 'social':
        return at(npc.factionId === 'villager' ? 'villageSquare' : 'plaza');
      case 'patrol':
      case 'defend':
        return at('guyue_gate');
      case 'hunt':
        return at('boarGround');
      case 'seekInheritance':
        return at(w.inheritance.knowsSite(npc.id) ? 'fissure' : 'hunterCamp');
      case 'forage': {
        const node = this.mostNeededNode(npc, w);
        return node ? { x: node.x, z: node.z } : null;
      }
      case 'trade':
        return at(npc.factionId === 'guyue' ? 'shop' : 'villageSquare');
      case 'flee':
        return { x: npc.home.x, z: npc.home.z };
      default:
        return npc.factionId === 'caravan' ? at('plaza') : { x: npc.home.x, z: npc.home.z };
    }
  }

  /** Advance an NPC by `hours` of game time in one-hour steps. */
  run(npc: CharacterState, w: NpcWorld, hours: number): void {
    let left = hours;
    while (left > 1e-9 && npc.alive) {
      const step = Math.min(1, left);
      left -= step;
      if (npc.action.hoursLeft <= 0.01) this.decide(npc, w);
      this.applyHour(npc, w, step);
      npc.action.hoursLeft -= step;
    }
  }

  /** Feed every hungry Gu from the NPC's own stock. Returns the number fed. */
  feedAll(npc: CharacterState, w: NpcWorld): number {
    let fed = 0;
    for (const g of w.gu.ownedBy(npc.id)) {
      if (g.satiety >= 60 || count(npc, getGu(g.definitionId).foodItemId) < 1) continue;
      if (w.gu.feed(g.instanceId, npc.id, npc.inventory, w.inv).ok) fed += 1;
    }
    return fed;
  }

  private mostNeededNode(npc: CharacterState, w: NpcWorld): ResourceNode | null {
    const hungriest = [...w.gu.ownedBy(npc.id)].sort((a, b) => a.satiety - b.satiety);
    for (const g of hungriest) {
      const item = getGu(g.definitionId).foodItemId;
      if (count(npc, item) >= 4) continue;
      const node = w.resources.nearest(item, npc.pos.x, npc.pos.z, w.clock.hour);
      if (node) return node;
    }
    return null;
  }

  /** Sell surplus, then buy food for Gu that will soon be hungry. */
  private trade(npc: CharacterState, w: NpcWorld): void {
    const merchantId = w.merchantFor(npc);
    if (!merchantId) return;
    for (const relic of RELICS) {
      const have = count(npc, relic);
      if (have > 0) w.economy.sell(merchantId, npc, relic, have);
    }
    for (const [item, qty] of Object.entries(npc.inventory.items)) {
      if (getItem(item).category === 'food' && qty > FOOD_SURPLUS) w.economy.sell(merchantId, npc, item, qty - FOOD_SURPLUS);
    }
    for (const g of w.gu.ownedBy(npc.id)) {
      const food = getGu(g.definitionId).foodItemId;
      if (g.satiety < 75 && count(npc, food) < 3) w.economy.buy(merchantId, npc, food, 4);
    }
  }

  private applyHour(npc: CharacterState, w: NpcWorld, step: number): void {
    const action = npc.action;
    this.feedAll(npc, w);

    switch (action.type) {
      case 'cultivate': {
        const ap = npc.aperture;
        if (!ap.awakened) break;
        // Stones are drawn on only beyond a small reserve kept for food.
        if (ap.essence < maxEssence(ap) * 0.6 && count(npc, PRIMEVAL_STONE) > STONE_RESERVE) {
          if (w.inv.remove(npc.inventory, PRIMEVAL_STONE, 1, `${npc.name}汲取元石`)) {
            ap.essence = Math.min(maxEssence(ap), ap.essence + STONE_ESSENCE);
          }
        }
        if (ap.wallProgress >= 100) {
          if (canBreakthrough(ap, count(npc, PRIMEVAL_STONE)).ok) {
            if (ap.subStage === 'peak') w.inv.remove(npc.inventory, PRIMEVAL_STONE, RANK_UP_STONES, `${npc.name}冲转耗石`);
            if (breakthrough(ap, count(npc, PRIMEVAL_STONE)).ok) {
              npc.maxHp = maxHpFor(ap);
              w.log(`${npc.name}突破至${effectiveStageName(ap)}。`);
            }
          }
        } else {
          for (let i = 0; i < 4; i++) {
            if (ap.essence < Math.max(WASH_COST, maxEssence(ap) * 0.4) || ap.wallProgress >= 100) break;
            nourishWall(ap);
          }
        }
        break;
      }
      case 'forage': {
        const node = this.mostNeededNode(npc, w);
        if (!node) {
          this.decide(npc, w, true);
          break;
        }
        const key = `${npc.id}:${node.itemId}`;
        const acc = (this.gatherAcc.get(key) ?? 0) + step / node.hoursPerUnit;
        const whole = Math.floor(acc);
        const taken = whole > 0 ? w.resources.harvest(node.id, whole, w.clock.hour) : 0;
        this.gatherAcc.set(key, taken > 0 ? acc - taken : acc);
        if (taken > 0) w.inv.add(npc.inventory, node.itemId, taken, `${npc.name}采集${getItem(node.itemId).name}`);
        break;
      }
      case 'hunt': {
        const result = w.hunt(npc, step);
        if (result.meat > 0) w.inv.add(npc.inventory, 'boar_meat', result.meat, `${npc.name}猎得野猪肉`);
        if (result.tusks > 0) w.inv.add(npc.inventory, 'boar_tusk', result.tusks, `${npc.name}猎得獠牙`);
        if (result.hurt) {
          npc.hp = Math.max(1, npc.hp - npc.maxHp * 0.28);
          this.decide(npc, w, true);
        }
        break;
      }
      case 'trade':
        this.trade(npc, w);
        break;
      case 'rest':
        npc.hp = Math.min(npc.maxHp, npc.hp + npc.maxHp * 0.08 * step);
        break;
      default:
        break;
    }

    // Distant (low-detail) NPCs simply arrive; nearby ones are walked there by the renderer.
    if (action.targetPos && npc.lod === 'low') {
      npc.pos.x = action.targetPos.x;
      npc.pos.z = action.targetPos.z;
    }
  }
}
