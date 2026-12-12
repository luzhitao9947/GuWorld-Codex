// src/engine/inheritance.ts
// The Flower Wine Monk's inheritance (花酒行者遗藏).
// Text-verified: it was "只是一道" inheritance, hidden in a cave, its Gu stored in a 地藏花蛊 (storage Gu),
// and Fang Yuan took it. Here it is a persistent site with a guardian, a knowledge trial on a stone door,
// and NPC competitors who can reach it first.

import type { LoreTag } from '../data/types';
import type { Inventory, InventorySystem } from './auditLog';
import type { GuManager } from './guSystem';

export type InheritancePhase = 'hidden' | 'rumored' | 'found' | 'opened' | 'claimed';

export interface InheritanceState {
  phase: InheritancePhase;
  rumorKnownBy: string[];
  siteKnownBy: string[];
  doorOpen: boolean;
  guardianHp: number;
  guardianDefeated: boolean;
  guardianBypassed: boolean;
  /** characterId → 0..100 search progress */
  searchProgress: Record<string, number>;
  claimedBy: string | null;
  claimedDay: number | null;
  wrongAnswers: number;
  doorSealedUntilHour: number;
  reportedToClan: boolean;
}

export interface DoorChoice {
  label: string;
  correct: boolean;
}

export interface ClaimResult {
  ok: boolean;
  reason: string;
  guIds: string[];
}

export const GUARDIAN_MAX_HP = 260;
/** ORIGINAL riddle inscribed on the stone door. */
export const DOOR_POEM = '酿酒不需曲，采花不待春。\n一壶山中月，醉倒百年身。';
export const DOOR_CHOICES: DoorChoice[] = [
  { label: '按下「水」字机关', correct: false },
  { label: '按下「花」字机关', correct: true },
  { label: '按下「月」字机关', correct: false },
  { label: '按下「曲」字机关', correct: false },
];
/** The fact that unlocks the riddle: the Flower Wine Monk brewed from flowers, never from yeast. */
export const LORE_FACT = 'lore:flower_wine_no_yeast';
export const RUMOR_FACT = 'rumor:flower_wine';
export const SITE_FACT = 'site:flower_wine';

/** Rewards sealed inside the 地藏花蛊. Provenance per entry. */
export const INHERITANCE_REWARDS: { gu: string; loreTag: LoreTag; note: string }[] = [
  { gu: 'white_boar_gu', loreTag: 'CANON', note: '第一卷第63节标题“地花藏白豕”' },
  { gu: 'liquor_worm', loreTag: 'INFERRED', note: '第14–17节标题次序推断（山缝藏玄机→尽收囊中→初炼酒虫）' },
  { gu: 'earth_store_flower_gu', loreTag: 'CANON', note: '第二卷第179节原文：地藏花乃储藏之蛊' },
];
export const INHERITANCE_ITEMS: Record<string, number> = {
  inheritance_jade_slip: 1,
  recipe_fragment_moon_edge: 1,
  primeval_stone: 20,
  moonflower_bud: 2,
};

function freshState(): InheritanceState {
  return {
    phase: 'hidden',
    rumorKnownBy: [],
    siteKnownBy: [],
    doorOpen: false,
    guardianHp: GUARDIAN_MAX_HP,
    guardianDefeated: false,
    guardianBypassed: false,
    searchProgress: {},
    claimedBy: null,
    claimedDay: null,
    wrongAnswers: 0,
    doorSealedUntilHour: 0,
    reportedToClan: false,
  };
}

export class InheritanceSystem {
  state: InheritanceState = freshState();
  /** Absolute game hour at which the door was last sealed. */
  private sealedUntilAbs = -1;
  private absHour = 0;

  get phase(): InheritancePhase {
    return this.state.phase;
  }

  setClock(day: number, hour: number): void {
    this.absHour = (day - 1) * 24 + hour;
  }

  reset(): void {
    this.state = freshState();
    this.sealedUntilAbs = -1;
    this.absHour = 0;
  }

  isClaimed(): boolean {
    return this.state.phase === 'claimed';
  }

  knowsRumor(characterId: string): boolean {
    return this.state.rumorKnownBy.includes(characterId);
  }

  knowsSite(characterId: string): boolean {
    return this.state.siteKnownBy.includes(characterId);
  }

  /** A vague tale: an old cultivator called the Flower Wine Monk left something in these mountains. */
  hearRumor(characterId: string): boolean {
    if (this.isClaimed() || this.knowsRumor(characterId) || this.knowsSite(characterId)) return false;
    this.state.rumorKnownBy.push(characterId);
    if (this.state.phase === 'hidden') this.state.phase = 'rumored';
    return true;
  }

  /** The exact fissure has been located. */
  discoverSite(characterId: string): boolean {
    if (this.isClaimed() || this.knowsSite(characterId)) return false;
    this.state.siteKnownBy.push(characterId);
    if (!this.knowsRumor(characterId)) this.state.rumorKnownBy.push(characterId);
    if (this.state.phase === 'hidden' || this.state.phase === 'rumored') this.state.phase = 'found';
    return true;
  }

  /** Absolute progress of a competitor. */
  progressOf(characterId: string): number {
    return this.state.searchProgress[characterId] ?? 0;
  }

  /**
   * Daily competitor progress. A character who knows the exact site searches far faster than one who only
   * heard a tale. Returns the id of a character who reached 100 today, or null.
   */
  competitorTick(candidates: { id: string; ambition: number; capable: boolean }[]): string | null {
    if (this.isClaimed()) return null;
    let claimed: string | null = null;
    for (const c of candidates) {
      const site = this.knowsSite(c.id);
      const rumor = this.knowsRumor(c.id);
      if (!site && !rumor) continue;
      const rate = (site ? 14 : 5) * (0.5 + c.ambition);
      // Without the strength for the guardian and the knowledge for the door, a seeker stalls before it.
      const ceiling = c.capable ? 100 : 60;
      const next = Math.min(ceiling, this.progressOf(c.id) + rate);
      this.state.searchProgress[c.id] = next;
      if (next >= 100 && !claimed) claimed = c.id;
    }
    return claimed;
  }

  /** Try one of the door mechanisms. Wrong presses trigger a dart trap; three seal the door for a while. */
  tryDoor(choiceIndex: number): { result: 'open' | 'wrong' | 'sealed' | 'alreadyOpen'; damage: number } {
    const s = this.state;
    if (s.doorOpen) return { result: 'alreadyOpen', damage: 0 };
    if (this.absHour < this.sealedUntilAbs) return { result: 'sealed', damage: 0 };
    const choice = DOOR_CHOICES[choiceIndex];
    if (!choice) return { result: 'wrong', damage: 0 };
    if (choice.correct) {
      s.doorOpen = true;
      if (s.phase !== 'claimed') s.phase = 'opened';
      return { result: 'open', damage: 0 };
    }
    s.wrongAnswers += 1;
    if (s.wrongAnswers % 3 === 0) this.sealedUntilAbs = this.absHour + 8;
    return { result: 'wrong', damage: 12 };
  }

  damageGuardian(amount: number): boolean {
    const s = this.state;
    if (s.guardianDefeated) return true;
    s.guardianHp = Math.max(0, s.guardianHp - amount);
    if (s.guardianHp <= 0) {
      s.guardianDefeated = true;
      return true;
    }
    return false;
  }

  bypassGuardian(): void {
    this.state.guardianBypassed = true;
  }

  /** The path to the vase is clear when the door stands open and the guardian no longer bars the way. */
  canReachVase(): { ok: boolean; reason: string } {
    const s = this.state;
    if (s.phase === 'claimed') return { ok: false, reason: '藏物已被取走' };
    if (!s.doorOpen) return { ok: false, reason: '石门未开' };
    if (!s.guardianDefeated && !s.guardianBypassed) return { ok: false, reason: '裂牙老豕挡在缝中' };
    return { ok: true, reason: '' };
  }

  /** Take everything the 地藏花蛊 holds. Gu change owner unrefined; the taker must refine each one. */
  claim(takerId: string, gu: GuManager, inventory: Inventory, invsys: InventorySystem, day: number): ClaimResult {
    const gate = this.canReachVase();
    if (!gate.ok) return { ok: false, reason: gate.reason, guIds: [] };
    const guIds: string[] = [];
    for (const reward of INHERITANCE_REWARDS) {
      const inst = gu.spawn(reward.gu, takerId, 'storage', '取自花酒行者遗藏');
      if (inst) guIds.push(inst.instanceId);
    }
    for (const [itemId, qty] of Object.entries(INHERITANCE_ITEMS)) invsys.add(inventory, itemId, qty, '花酒行者遗藏');
    this.state.phase = 'claimed';
    this.state.claimedBy = takerId;
    this.state.claimedDay = day;
    return { ok: true, reason: '', guIds };
  }

  serialize(): InheritanceState & { sealedUntilAbs: number } {
    return { ...this.state, rumorKnownBy: [...this.state.rumorKnownBy], siteKnownBy: [...this.state.siteKnownBy], searchProgress: { ...this.state.searchProgress }, sealedUntilAbs: this.sealedUntilAbs };
  }

  restore(snap: InheritanceState & { sealedUntilAbs: number }): void {
    const { sealedUntilAbs, ...state } = snap;
    this.state = state;
    this.sealedUntilAbs = sealedUntilAbs;
  }
}
