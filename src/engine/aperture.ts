// src/engine/aperture.ts
// The aperture (空窍) state machine: primeval essence QUANTITY (成数, capacity %) is strictly separate from
// essence QUALITY (rank + sub-stage, optionally purified one step by a liquor worm).
// Evidence: LORE_BIBLE §2 — aptitude % = essence amount ("甲等资质，一个空窍有九成真元"),
// cultivation = the primeval sea washing the aperture walls ("不断地洗刷周围空窍壁垒…温养窍壁，增长底蕴").

import type { AptitudeGrade, Rank, SubStage } from '../data/types';
import { clamp, type Rng } from './rng';

export const SUBSTAGES: SubStage[] = ['initial', 'middle', 'upper', 'peak'];

export interface AptitudeDef {
  grade: AptitudeGrade;
  percent: number;
  label: string;
  band: [number, number];
}

/** 甲等＝九成 is text-verified. B/C/D bands are INFERRED (LORE_BIBLE §2). */
export const APTITUDES: AptitudeDef[] = [
  { grade: 'D', percent: 30, label: '丁等', band: [20, 39] },
  { grade: 'C', percent: 50, label: '丙等', band: [40, 59] },
  { grade: 'B', percent: 70, label: '乙等', band: [60, 79] },
  { grade: 'A', percent: 90, label: '甲等', band: [80, 99] },
  { grade: 'TEN_EXTREME', percent: 100, label: '十绝体', band: [100, 100] },
];

export function aptitudeDef(grade: AptitudeGrade): AptitudeDef {
  const d = APTITUDES.find((a) => a.grade === grade);
  if (!d) throw new Error(`Unknown aptitude grade ${grade}`);
  return d;
}

/** Roll a random aptitude. Weights are ADAPTED for play, not lore. Ten Extreme is never rolled. */
export function rollAptitude(rng: Rng): AptitudeDef {
  const r = rng.next();
  if (r < 0.38) return APTITUDES[0];
  if (r < 0.68) return APTITUDES[1];
  if (r < 0.9) return APTITUDES[2];
  return APTITUDES[3];
}

/** Absolute essence pool of a "ten-tenths" (100%) aperture at a given stage. ADAPTED numbers. */
const BASE_CAPACITY: Record<string, number> = {
  '1:initial': 100,
  '1:middle': 150,
  '1:upper': 220,
  '1:peak': 320,
  '2:initial': 600,
  '2:middle': 900,
  '2:upper': 1300,
  '2:peak': 1800,
};

/** Essence QUALITY multiplier per stage. Higher quality = same Gu costs less essence to drive. */
const QUALITY_MULT: Record<string, number> = {
  '1:initial': 1.0,
  '1:middle': 1.15,
  '1:upper': 1.32,
  '1:peak': 1.5,
  '2:initial': 2.1,
  '2:middle': 2.4,
  '2:upper': 2.75,
  '2:peak': 3.15,
};

const STAGE_KEYS = Object.keys(BASE_CAPACITY);

/** Essence needed (at quality 1.0) to fill the wall gauge of the current stage. */
const WALL_TOUGHNESS: Record<string, number> = {
  '1:initial': 100,
  '1:middle': 160,
  '1:upper': 240,
  '1:peak': 500,
};

export const WASH_COST = 10;
export const STONE_ESSENCE = 12;
export const RANK_UP_STONES = 5;

export const ESSENCE_COLORS: Record<number, string> = {
  0: '#5a6b63',
  1: '#5fae8a', // 青铜真元 (INFERRED)
  2: '#d8553f', // 赤铁真元 (INFERRED)
  3: '#d9dde2',
  4: '#f0c341',
  5: '#b07be0',
};

export const RANK_ESSENCE_NAMES: Record<number, string> = {
  0: '凡人之躯',
  1: '青铜真元',
  2: '赤铁真元',
  3: '白银真元',
  4: '黄金真元',
  5: '紫晶真元',
};

export const SUBSTAGE_NAMES: Record<SubStage, string> = {
  initial: '初阶',
  middle: '中阶',
  upper: '高阶',
  peak: '巅峰',
};

export interface ApertureState {
  awakened: boolean;
  rank: Rank;
  subStage: SubStage;
  aptitudeGrade: AptitudeGrade;
  /** 成数: 20–100. Directly scales the essence pool. */
  aptitudePercent: number;
  essence: number;
  /** Temporary one-sub-stage purification from a liquor worm. */
  purifySteps: number;
  purifyHoursLeft: number;
  /** 0–100 wall-washing progress towards the next sub-stage / rank. */
  wallProgress: number;
  /** Ten Extreme challenge mode rupture risk (ORIGINAL mechanic, not lore). */
  pressure: number;
  ruptured: boolean;
  vitalGuId: string | null;
  totalStonesAbsorbed: number;
  totalWashes: number;
  breakthroughs: number;
}

export function createAperture(grade: AptitudeGrade = 'C'): ApertureState {
  const def = aptitudeDef(grade);
  return {
    awakened: false,
    rank: 0,
    subStage: 'initial',
    aptitudeGrade: grade,
    aptitudePercent: def.percent,
    essence: 0,
    purifySteps: 0,
    purifyHoursLeft: 0,
    wallProgress: 0,
    pressure: 0,
    ruptured: false,
    vitalGuId: null,
    totalStonesAbsorbed: 0,
    totalWashes: 0,
    breakthroughs: 0,
  };
}

export function stageKey(a: ApertureState): string {
  return `${a.rank}:${a.subStage}`;
}

export function stageIndex(a: ApertureState): number {
  return a.rank === 0 ? -1 : (a.rank - 1) * 4 + SUBSTAGES.indexOf(a.subStage);
}

export function baseCapacity(a: ApertureState): number {
  return BASE_CAPACITY[stageKey(a)] ?? 0;
}

export function maxEssence(a: ApertureState): number {
  return a.awakened ? (baseCapacity(a) * a.aptitudePercent) / 100 : 0;
}

export function qualityIndex(a: ApertureState): number {
  const raw = stageIndex(a);
  if (raw < 0) return -1;
  return clamp(raw + a.purifySteps, 0, STAGE_KEYS.length - 1);
}

/** Essence quality multiplier, including temporary liquor-worm purification. */
export function qualityMultiplier(a: ApertureState): number {
  const i = qualityIndex(a);
  return i < 0 ? 0 : QUALITY_MULT[STAGE_KEYS[i]];
}

export function effectiveStageName(a: ApertureState): string {
  if (!a.awakened) return '未开窍';
  const i = qualityIndex(a);
  const [r, s] = STAGE_KEYS[i].split(':');
  return `${r}转${SUBSTAGE_NAMES[s as SubStage]}`;
}

export function essenceLabel(a: ApertureState): string {
  if (!a.awakened) return '凡人之躯';
  const name = RANK_ESSENCE_NAMES[a.rank];
  return a.purifySteps > 0 ? `${name}·${effectiveStageName(a)}（酒虫提纯）` : `${name}·${effectiveStageName(a)}`;
}

export function essenceColor(a: ApertureState): string {
  return ESSENCE_COLORS[a.rank] ?? ESSENCE_COLORS[0];
}

/** Essence an aperture regenerates per full game day. Higher aptitude regenerates faster. */
export function regenPerDay(a: ApertureState): number {
  if (!a.awakened) return 0;
  const base = maxEssence(a) * (0.22 + a.aptitudePercent / 150);
  return a.aptitudeGrade === 'TEN_EXTREME' ? base * 2.2 : base;
}

/** Actual essence cost to drive a Gu: base cost / quality, with a surcharge for Gu above the master's rank. */
export function activationCost(a: ApertureState, baseCost: number, guRank: number): number {
  const q = qualityMultiplier(a);
  if (q <= 0) return Infinity;
  return (baseCost / q) * (guRank > a.rank ? 2.5 : 1);
}

export function addEssence(a: ApertureState, amount: number): number {
  if (!a.awakened) return 0;
  const before = a.essence;
  a.essence = clamp(a.essence + amount, 0, maxEssence(a));
  return a.essence - before;
}

export function spendEssence(a: ApertureState, amount: number): boolean {
  if (!a.awakened || amount <= 0) return amount <= 0;
  if (a.essence + 1e-9 < amount) return false;
  a.essence = Math.max(0, a.essence - amount);
  return true;
}

/** The Hope Gu opens the aperture. Sets Rank 1 Initial. */
export function awakenAperture(a: ApertureState, grade: AptitudeGrade, percent?: number): void {
  const def = aptitudeDef(grade);
  a.awakened = true;
  a.rank = 1;
  a.subStage = 'initial';
  a.aptitudeGrade = grade;
  a.aptitudePercent = percent ?? def.percent;
  a.essence = 0;
  a.wallProgress = 0;
  a.pressure = 0;
  a.ruptured = false;
}

export interface ApertureResult {
  ok: boolean;
  reason: string;
  gained?: number;
}

/**
 * One wall-washing session: the primeval sea surges against the aperture wall.
 * Progress per wash = WASH_COST × quality / toughness × 100. No kill-XP anywhere.
 */
export function nourishWall(a: ApertureState): ApertureResult {
  if (!a.awakened) return { ok: false, reason: '尚未开窍' };
  if (a.wallProgress >= 100) return { ok: false, reason: '窍壁已充盈，可行突破' };
  const toughness = WALL_TOUGHNESS[stageKey(a)];
  if (!toughness) return { ok: false, reason: '此境界尚未开放' };
  if (a.essence + 1e-9 < WASH_COST) return { ok: false, reason: `真元不足（每次冲壁需 ${WASH_COST}）` };
  a.essence -= WASH_COST;
  const gain = ((WASH_COST * qualityMultiplier(a)) / toughness) * 100;
  a.wallProgress = clamp(a.wallProgress + gain, 0, 100);
  a.totalWashes += 1;
  if (a.aptitudeGrade === 'TEN_EXTREME') a.pressure = clamp(a.pressure - 1.5, 0, 100);
  return { ok: true, reason: '', gained: gain };
}

/** Hold primeval stones and draw out their natural essence. Each stone yields STONE_ESSENCE. */
export function absorbStones(a: ApertureState, count: number): number {
  if (!a.awakened || count <= 0) return 0;
  let stonesUsed = 0;
  let gained = 0;
  for (let i = 0; i < count; i++) {
    const g = addEssence(a, STONE_ESSENCE);
    if (g <= 0) break;
    gained += g;
    stonesUsed += 1;
  }
  a.totalStonesAbsorbed += stonesUsed;
  return stonesUsed;
}

/** A liquor worm purifies the essence one sub-stage for a limited time. */
export function purifyEssence(a: ApertureState, steps: number, hours: number): ApertureResult {
  if (!a.awakened) return { ok: false, reason: '尚未开窍' };
  if (a.purifySteps > 0) return { ok: false, reason: '真元已处于提纯状态' };
  if (qualityIndex(a) >= STAGE_KEYS.length - 1) return { ok: false, reason: '真元品质已至极限' };
  a.purifySteps = steps;
  a.purifyHoursLeft = hours;
  return { ok: true, reason: '' };
}

export function canBreakthrough(a: ApertureState, stonesAvailable: number): { ok: boolean; reasons: string[] } {
  const reasons: string[] = [];
  if (!a.awakened) reasons.push('尚未开窍');
  if (a.wallProgress < 100) reasons.push(`窍壁未充盈（${a.wallProgress.toFixed(1)}%）`);
  const isRankUp = a.subStage === 'peak';
  if (isRankUp) {
    if (a.rank >= 2) reasons.push('三转及以上尚未开放');
    if (stonesAvailable < RANK_UP_STONES) reasons.push(`冲转需 ${RANK_UP_STONES} 块元石支撑（现有 ${stonesAvailable}）`);
    if (a.essence < maxEssence(a) * 0.5) reasons.push('冲转需空窍真元过半');
  } else if (a.essence < maxEssence(a) * 0.2) {
    reasons.push('突破需至少两成真元');
  }
  return { ok: reasons.length === 0, reasons };
}

export function nextStage(a: ApertureState): { rank: Rank; subStage: SubStage } | null {
  if (a.subStage !== 'peak') {
    return { rank: a.rank, subStage: SUBSTAGES[SUBSTAGES.indexOf(a.subStage) + 1] };
  }
  if (a.rank >= 2) return null;
  return { rank: (a.rank + 1) as Rank, subStage: 'initial' };
}

/** Sub-stage advance costs no stones. Rank-up consumes RANK_UP_STONES. Returns stones consumed. */
export function breakthrough(a: ApertureState, stonesAvailable: number): ApertureResult {
  const check = canBreakthrough(a, stonesAvailable);
  if (!check.ok) return { ok: false, reason: check.reasons.join('；') };
  const isRankUp = a.subStage === 'peak';
  const next = nextStage(a);
  if (!next) return { ok: false, reason: '此境界尚未开放' };
  a.rank = next.rank;
  a.subStage = next.subStage;
  a.wallProgress = 0;
  a.purifySteps = 0;
  a.purifyHoursLeft = 0;
  a.breakthroughs += 1;
  a.essence = maxEssence(a) * (isRankUp ? 0.4 : 0.3);
  a.pressure = clamp(a.pressure - 35, 0, 100);
  return { ok: true, reason: '', gained: isRankUp ? RANK_UP_STONES : 0 };
}

export function useStabilizingPowder(a: ApertureState): void {
  a.pressure = clamp(a.pressure - 40, 0, 100);
}

/**
 * Advance aperture time. Essence regenerates continuously; purification expires;
 * the Ten Extreme aperture builds pressure while over-full and vents while under half.
 */
export function apertureTick(a: ApertureState, hours: number): void {
  if (!a.awakened || a.ruptured) return;
  const perHour = regenPerDay(a) / 24;
  const gained = addEssence(a, perHour * hours);
  if (a.purifySteps > 0) {
    a.purifyHoursLeft -= hours;
    if (a.purifyHoursLeft <= 0) {
      a.purifySteps = 0;
      a.purifyHoursLeft = 0;
    }
  }
  if (a.aptitudeGrade === 'TEN_EXTREME') {
    const frac = maxEssence(a) > 0 ? a.essence / maxEssence(a) : 0;
    if (frac >= 0.95) a.pressure = clamp(a.pressure + (8 / 24) * hours, 0, 100);
    else if (frac <= 0.5) a.pressure = clamp(a.pressure - (4 / 24) * hours, 0, 100);
    if (a.pressure >= 100) a.ruptured = true;
  }
  void gained;
}
