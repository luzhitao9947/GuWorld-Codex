// src/engine/saveSystem.ts
// Versioned save data with an integrity checksum. Everything that influences later results is stored:
// world clock, RNG state, every character, the ledger's baselines and running totals, all Gu, combatants,
// event systems and the small counters. Loading into a fresh engine and continuing therefore yields the
// same outcomes as never having saved.

import type { LedgerSnapshot } from './auditLog';
import type { CharacterState } from './character';
import type { Combatant } from './combat';
import { PLAYER_ID, type ChapterState, type GameEngine, type LogEntry } from './gameEngine';
import type { GuSnapshot } from './guSystem';
import type { InheritanceState } from './inheritance';
import type { KillerSnapshot } from './killerMove';
import type { RefineSnapshot } from './refinement';
import { registerMerchants, setupFactions } from './worldSetup';
import type { ResourceNode, Weather, WolfTideState } from './worldEvents';

export const SAVE_VERSION = 1;

export interface SaveData {
  version: number;
  savedAt: string;
  seed: number;
  rngState: number;
  clock: { day: number; hour: number };
  weather: { current: Weather; intensity: number; cloud: number };
  ledger: LedgerSnapshot;
  characters: CharacterState[];
  combatants: Combatant[];
  gu: GuSnapshot;
  refinement: RefineSnapshot;
  killer: KillerSnapshot;
  economy: { factions: [string, { reputation: number; alarm: number }][]; demand: Record<string, number> };
  resources: ResourceNode[];
  wolves: WolfTideState & { alphaHp: number };
  inheritance: InheritanceState & { sealedUntilAbs: number };
  gather: [string, number][];
  log: LogEntry[];
  chapter: ChapterState;
  wildBoars: number;
  caravanLeaderVisible: boolean;
  sparNpcId: string | null;
  meta: Record<string, number>;
}

interface Envelope {
  version: number;
  savedAt: string;
  checksum: string;
  payload: string;
}

/** FNV-1a, 32-bit. */
export function checksum(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

export function buildSave(e: GameEngine): SaveData {
  return {
    version: SAVE_VERSION,
    savedAt: new Date().toISOString(),
    seed: e.seed,
    rngState: e.rng.state,
    clock: { day: e.clock.day, hour: e.clock.hour },
    weather: { current: e.weather.current, intensity: e.weather.intensity, cloud: e.weather.cloud },
    ledger: e.inv.serialize(),
    characters: clone([...e.characters.values()]),
    combatants: e.combat.serialize(),
    gu: e.gu.serialize(),
    refinement: e.refinement.serialize(),
    killer: e.killer.serialize(),
    economy: e.economy.serialize(),
    resources: e.resources.serialize(),
    wolves: e.wolves.serialize(),
    inheritance: e.inheritance.serialize(),
    gather: e.npcs.serialize(),
    log: clone(e.log),
    chapter: clone(e.chapter),
    wildBoars: e.wildBoars,
    caravanLeaderVisible: e.caravanLeaderVisible,
    sparNpcId: e.sparNpcId,
    meta: { ...e.meta },
  };
}

/** Restore a save into the engine, rebuilding static configuration and re-deriving faction stock. */
export function applySave(e: GameEngine, d: SaveData): void {
  e.seed = d.seed;
  e.rng.state = d.rngState;
  e.clock.day = d.clock.day;
  e.clock.hour = d.clock.hour;
  e.weather.current = d.weather.current;
  e.weather.intensity = d.weather.intensity;
  e.weather.cloud = d.weather.cloud;

  // Static configuration first, so the ledger's owners exist; then the ledger replaces their stock.
  e.economy.factions.clear();
  e.economy.merchants.clear();
  setupFactions(e);
  registerMerchants(e);
  e.inv.restore(d.ledger, d.clock.day);
  for (const f of e.economy.factions.values()) f.inventory.items = e.inv.materialize(f.inventory.ownerId);

  e.characters.clear();
  for (const c of clone(d.characters)) e.characters.set(c.id, c);
  const player = e.characters.get(PLAYER_ID);
  if (!player) throw new Error('Save has no player character');
  e.player = player;

  e.combat.restore(clone(d.combatants));
  for (const c of d.combatants) {
    if (c.id !== PLAYER_ID && e.characters.has(c.id)) e.ensureFighter(c.id);
  }
  e.gu.restore(d.gu);
  e.refinement.restore(d.refinement);
  e.killer.restore(d.killer);
  e.economy.restore(d.economy);
  e.resources.restore(d.resources);
  e.wolves.restore(d.wolves);
  e.inheritance.restore(d.inheritance);
  e.npcs.restore(d.gather);
  e.log = clone(d.log);
  e.chapter = clone(d.chapter);
  e.wildBoars = d.wildBoars;
  e.caravanLeaderVisible = d.caravanLeaderVisible;
  e.sparNpcId = d.sparNpcId;
  for (const k of Object.keys(e.meta)) delete e.meta[k];
  Object.assign(e.meta, d.meta);

  e.inheritance.setClock(e.clock.day, e.clock.hour);
  e.updateDetail();
  e.applyCriminalMode();
  e.auditProblems = e.auditAll();
}

export function saveToString(e: GameEngine): string {
  const payload = JSON.stringify(buildSave(e));
  const envelope: Envelope = { version: SAVE_VERSION, savedAt: new Date().toISOString(), checksum: checksum(payload), payload };
  return JSON.stringify(envelope);
}

export function loadFromString(text: string): { ok: true; data: SaveData } | { ok: false; error: string } {
  let envelope: Envelope;
  try {
    envelope = JSON.parse(text) as Envelope;
  } catch {
    return { ok: false, error: '存档不是有效的数据' };
  }
  if (typeof envelope.payload !== 'string' || typeof envelope.checksum !== 'string') return { ok: false, error: '存档格式不符' };
  if (checksum(envelope.payload) !== envelope.checksum) return { ok: false, error: '存档校验失败：数据已被改动或损坏' };
  if (envelope.version !== SAVE_VERSION) return { ok: false, error: `存档版本 ${envelope.version} 与当前版本 ${SAVE_VERSION} 不符` };
  try {
    const data = JSON.parse(envelope.payload) as SaveData;
    if (!Array.isArray(data.characters) || !data.clock) return { ok: false, error: '存档内容不完整' };
    return { ok: true, data };
  } catch {
    return { ok: false, error: '存档内容无法解析' };
  }
}

/** Convenience for tests and the UI: build a fresh engine from a save string. */
export function engineFromSave(text: string, factory: () => GameEngine): { ok: true; engine: GameEngine } | { ok: false; error: string } {
  const loaded = loadFromString(text);
  if (!loaded.ok) return loaded;
  const engine = factory();
  try {
    applySave(engine, loaded.data);
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
  return { ok: true, engine };
}

