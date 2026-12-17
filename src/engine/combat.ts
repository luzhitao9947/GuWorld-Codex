// src/engine/combat.ts
// Real-time combat kernel. The simulation runs on the ground plane (x, z); the renderer only mirrors it.
// Every action has a windup, an active window and a recovery. Dodges grant i-frames. Rank power suppresses
// lower ranks without any level scaling. Gu are driven through GuManager.canActivate, so nothing can be
// cast that has not been refined, and every activation spends primeval essence.

import { getGu } from '../data/guDefinitions';
import type { KillerEffect } from '../data/killerMoves';
import type { Vec2 } from '../data/types';
import { maxEssence, purifyEssence, spendEssence, type ApertureState } from './aperture';
import type { GuInstance, GuManager } from './guSystem';
import { clamp, type Rng } from './rng';

export type Team = 'player' | 'clan' | 'beast' | 'hostile' | 'wild' | 'target' | 'duel';
export type CombatState = 'idle' | 'windup' | 'active' | 'recovery' | 'stagger' | 'dodge' | 'channel' | 'dead';
export type DamageKind = 'physical' | 'moon' | 'true';
export type EffectKind = 'strength' | 'defense' | 'heal' | 'stealth' | 'lightAmplify' | 'moveSpeed' | 'bound';

const HOSTILE: Record<Team, readonly Team[]> = {
  player: ['beast', 'hostile'],
  clan: ['beast', 'hostile'],
  beast: ['player', 'clan'],
  hostile: ['player', 'clan'],
  wild: [],
  target: [],
  duel: [],
};

export interface ActiveEffect {
  kind: EffectKind;
  /** Defence material for the current application. Older saves may not have a source. */
  sourceGuId?: string;
  remaining: number;
  duration: number;
  value: number;
  value2: number;
}

export interface NpcBrain {
  aggression: number;
  preferredRange: number;
  /** Gu instance ids the fighter may drive, in priority order. */
  guIds: string[];
  /** Fixed killer move ids the fighter may use. */
  killerIds: string[];
  /** 0..1 chance per tenth of a second to dodge an incoming windup. */
  reaction: number;
}

export interface PendingAction {
  type: 'melee' | 'gu' | 'killer' | 'stone';
  guInstanceId: string | null;
  aimX: number;
  aimZ: number;
  label: string;
  killer: PendingKiller | null;
  /** World-space bank of the next direct Moonlight cast, sampled with its aim point. */
  moonBankDeg?: number;
}

export interface PendingKiller {
  name: string;
  guInstanceIds: string[];
  effect: KillerEffect | null;
  powerMul: number;
  wear: number;
}

export interface Projectile {
  id: number;
  ownerId: string;
  team: Team;
  x: number;
  z: number;
  dirX: number;
  dirZ: number;
  speed: number;
  damage: number;
  radius: number;
  life: number;
  pierce: boolean;
  edge: boolean;
  hit: Set<string>;
  /** Cosmetic bank about the flight direction; absent on NPC, Moon Glow and killer casts. */
  readonly moonBankDeg?: number;
}

export type CombatEvent =
  | { type: 'swing'; x: number; z: number; source: string }
  | { type: 'hit'; x: number; z: number; amount: number; target: string; source: string; kind: DamageKind; heavy: boolean;
      dirX?: number; dirZ?: number; guardGuId?: string; targetTeam?: Team }
  | { type: 'dodged'; x: number; z: number; target: string }
  | { type: 'death'; x: number; z: number; target: string; source: string }
  | { type: 'moonBlade'; x: number; z: number; dirX: number; dirZ: number; source: string; edge: boolean }
  | { type: 'guActivate'; x: number; z: number; source: string; guId: string; label: string }
  | { type: 'killerStart'; x: number; z: number; source: string; label: string }
  | { type: 'killerFire'; x: number; z: number; source: string; label: string }
  | { type: 'killerInterrupt'; x: number; z: number; target: string }
  | { type: 'bind'; x: number; z: number; radius: number }
  | { type: 'earthSense'; x: number; z: number; radius: number }
  | { type: 'dodge'; x: number; z: number; source: string }
  | { type: 'stoneStart'; x: number; z: number; source: string }
  | { type: 'stoneDone'; source: string }
  | { type: 'channelInterrupt'; x: number; z: number; target: string };

export interface Combatant {
  id: string;
  name: string;
  team: Team;
  isGuMaster: boolean;
  isBeast: boolean;
  /** Arena sparring: damage can never reduce hp below 1. */
  nonLethal: boolean;
  /** Rank suppression power. Gu masters: rank + 0.25 × sub-stage index. Beasts: an equivalent. */
  rankPower: number;
  hp: number;
  maxHp: number;
  stamina: number;
  maxStamina: number;
  x: number;
  z: number;
  facing: number;
  radius: number;
  height: number;
  baseSpeed: number;
  state: CombatState;
  stateTimer: number;
  pending: PendingAction | null;
  effects: ActiveEffect[];
  meleeDamage: number;
  attackRange: number;
  attackWindup: number;
  attackActive: number;
  attackRecovery: number;
  aggroRange: number;
  staggerResist: number;
  cooldown: number;
  dodgeCd: number;
  iframes: number;
  dashX: number;
  dashZ: number;
  dashTimer: number;
  dashDur: number;
  hitFlash: number;
  hitstop: number;
  alive: boolean;
  kills: number;
  damageDealt: number;
  damageTaken: number;
  lastCombatAt: number;
  guCooldowns: Record<string, number>;
  revealed: number;
  targetId: string | null;
  brain: NpcBrain | null;
  lastAction: PendingAction['type'] | 'none';
  /** Keep the resolved cast label during the active and recovery phases after pending is consumed. */
  lastActionLabel?: string;
}

export interface CombatantInit {
  id: string;
  name: string;
  team: Team;
  isGuMaster?: boolean;
  isBeast?: boolean;
  nonLethal?: boolean;
  rankPower?: number;
  hp?: number;
  x?: number;
  z?: number;
  facing?: number;
  radius?: number;
  height?: number;
  baseSpeed?: number;
  meleeDamage?: number;
  attackRange?: number;
  attackWindup?: number;
  attackActive?: number;
  attackRecovery?: number;
  aggroRange?: number;
  staggerResist?: number;
  brain?: NpcBrain;
}

export const STONE_CHANNEL_SECONDS = 1.6;
export const DODGE_COST = 22;
const DODGE_SECONDS = 0.32;
const DODGE_IFRAMES = 0.28;

export function makeCombatant(init: CombatantInit): Combatant {
  const hp = init.hp ?? 100;
  return {
    id: init.id,
    name: init.name,
    team: init.team,
    isGuMaster: init.isGuMaster ?? false,
    isBeast: init.isBeast ?? false,
    nonLethal: init.nonLethal ?? false,
    rankPower: init.rankPower ?? 1,
    hp,
    maxHp: hp,
    stamina: 100,
    maxStamina: 100,
    x: init.x ?? 0,
    z: init.z ?? 0,
    facing: init.facing ?? 0,
    radius: init.radius ?? 0.38,
    height: init.height ?? 1.7,
    baseSpeed: init.baseSpeed ?? 4.2,
    state: 'idle',
    stateTimer: 0,
    pending: null,
    effects: [],
    meleeDamage: init.meleeDamage ?? 10,
    attackRange: init.attackRange ?? 1.5,
    attackWindup: init.attackWindup ?? 0.2,
    attackActive: init.attackActive ?? 0.1,
    attackRecovery: init.attackRecovery ?? 0.26,
    aggroRange: init.aggroRange ?? 16,
    staggerResist: init.staggerResist ?? 0,
    cooldown: 0,
    dodgeCd: 0,
    iframes: 0,
    dashX: 0,
    dashZ: 0,
    dashTimer: 0,
    dashDur: 0.001,
    hitFlash: 0,
    hitstop: 0,
    alive: true,
    kills: 0,
    damageDealt: 0,
    damageTaken: 0,
    lastCombatAt: -99,
    guCooldowns: {},
    revealed: 0,
    targetId: null,
    brain: init.brain ?? null,
    lastAction: 'none',
  };
}

export interface DamagePreview {
  amount: number;
  rankMul: number;
  mitigated: number;
  dodged: boolean;
}

export interface KillerLaunch {
  name: string;
  guIds: string[];
  costMul: number;
  windupSeconds: number;
  wear: number;
  effect: KillerEffect | null;
  powerMul: number;
}

export function isHostile(a: Combatant, b: Combatant): boolean {
  if (a.team === b.team) return false;
  return HOSTILE[a.team].includes(b.team) || HOSTILE[b.team].includes(a.team);
}

/**
 * Whether `a` may strike `d`. Enemies always. Three kinds of body concern the player alone:
 *   wild   — neutral boars and strangers; the player may strike first, and they turn on their attacker;
 *   target — training props such as the straw puppets, which nobody else will damage;
 *   duel   — a sparring partner, who fights the player and nobody else.
 */
export function canStrike(a: Combatant, d: Combatant): boolean {
  if (!d.alive) return false;
  if (isHostile(a, d)) return true;
  if (a.team === 'player') return d.team === 'wild' || d.team === 'target' || d.team === 'duel';
  return a.team === 'duel' && d.id === PLAYER;
}

const PLAYER = 'player';

/** Missing (old saves) and non-finite input are a level cut, not an invalid transform. */
export function boundedMoonBank(degrees = 0): number {
  return Number.isFinite(degrees) ? clamp(degrees, -90, 90) : 0;
}

export function dist2(ax: number, az: number, bx: number, bz: number): number {
  const dx = ax - bx;
  const dz = az - bz;
  return Math.sqrt(dx * dx + dz * dz);
}

export function effectOf(c: Combatant, kind: EffectKind): ActiveEffect | undefined {
  return c.effects.find((e) => e.kind === kind);
}

export function isBound(c: Combatant): boolean {
  return Boolean(effectOf(c, 'bound'));
}

export function moveSpeedOf(c: Combatant): number {
  const sp = effectOf(c, 'moveSpeed');
  const bound = isBound(c);
  return c.baseSpeed * (sp ? sp.value : 1) * (bound ? 0 : 1);
}

export function guardOf(c: Combatant): { physical: number; moon: number } {
  const d = effectOf(c, 'defense');
  return d ? { physical: d.value, moon: d.value2 } : { physical: 0, moon: 0 };
}

export class CombatSystem {
  readonly combatants = new Map<string, Combatant>();
  projectiles: Projectile[] = [];
  private events: CombatEvent[] = [];
  time = 0;
  private nextProjectile = 1;
  /** Resolves a fixed killer move id into a launchable move for an NPC. Set by the engine. */
  killerLaunchOf: ((npcId: string, moveId: string) => KillerLaunch | null) | null = null;

  constructor(
    private readonly gu: GuManager,
    private readonly apertureOf: (id: string) => ApertureState | null,
    private readonly rng: Rng,
    private readonly onDeath: (c: Combatant, killerId: string | null) => void = () => {},
  ) {}

  add(init: CombatantInit): Combatant {
    const c = makeCombatant(init);
    this.combatants.set(c.id, c);
    return c;
  }

  remove(id: string): void {
    this.combatants.delete(id);
  }

  get(id: string): Combatant | undefined {
    return this.combatants.get(id);
  }

  all(): Combatant[] {
    return [...this.combatants.values()];
  }

  drainEvents(): CombatEvent[] {
    const e = this.events;
    this.events = [];
    return e;
  }

  private emit(e: CombatEvent): void {
    this.events.push(e);
    if (this.events.length > 600) this.events.shift();
  }

  canAct(c: Combatant): boolean {
    return c.alive && c.state === 'idle' && !isBound(c);
  }

  canMove(c: Combatant): boolean {
    if (!c.alive) return false;
    if (isBound(c)) return false;
    return c.state === 'idle' || c.state === 'recovery';
  }

  /** Ground-plane movement. Direction need not be normalised. Returns true if the body moved. */
  move(id: string, dx: number, dz: number, dt: number, sprint = false): boolean {
    const c = this.combatants.get(id);
    if (!c || !this.canMove(c)) return false;
    const len = Math.hypot(dx, dz);
    if (len < 1e-6) return false;
    let speed = moveSpeedOf(c) * (c.state === 'recovery' ? 0.5 : 1);
    if (sprint) {
      if (c.stamina <= 1) return false;
      speed *= 1.65;
      c.stamina = Math.max(0, c.stamina - 11 * dt);
    }
    c.x += (dx / len) * speed * dt;
    c.z += (dz / len) * speed * dt;
    c.facing = Math.atan2(dx, dz);
    return true;
  }

  face(id: string, x: number, z: number): void {
    const c = this.combatants.get(id);
    if (!c) return;
    const dx = x - c.x;
    const dz = z - c.z;
    if (dx * dx + dz * dz > 1e-6) c.facing = Math.atan2(dx, dz);
  }

  /** Position for the render layer. */
  place(id: string, x: number, z: number): void {
    const c = this.combatants.get(id);
    if (!c) return;
    c.x = x;
    c.z = z;
  }

  private setState(c: Combatant, state: CombatState, seconds: number): void {
    c.state = state;
    c.stateTimer = seconds;
  }

  // ---------------------------------------------------------------- actions

  tryMelee(id: string): boolean {
    const c = this.combatants.get(id);
    if (!c || !this.canAct(c) || c.cooldown > 0) return false;
    c.pending = { type: 'melee', guInstanceId: null, aimX: c.x + Math.sin(c.facing), aimZ: c.z + Math.cos(c.facing), label: 'melee', killer: null };
    c.cooldown = c.attackWindup + c.attackActive + c.attackRecovery + 0.12;
    this.setState(c, 'windup', c.attackWindup);
    if (c.isBeast) {
      // Beasts lunge while winding up.
      const t = this.targetOf(c);
      if (t) {
        const d = Math.max(0.001, dist2(c.x, c.z, t.x, t.z));
        c.dashX = ((t.x - c.x) / d) * 4.5;
        c.dashZ = ((t.z - c.z) / d) * 4.5;
        c.dashDur = 0.28;
        c.dashTimer = 0.28;
      }
    }
    return true;
  }

  /** Begin driving a Gu. Essence is spent up front; the effect resolves when the windup ends. */
  tryActivate(id: string, guInstanceId: string, aimX: number, aimZ: number, moonBankDeg = 0): { ok: boolean; reason: string } {
    const c = this.combatants.get(id);
    if (!c) return { ok: false, reason: '目标不存在' };
    if (!this.canAct(c)) return { ok: false, reason: c.state === 'dead' ? '已倒下' : isBound(c) ? '被束缚' : '动作未收' };
    if ((c.guCooldowns[guInstanceId] ?? 0) > 0) return { ok: false, reason: '此蛊尚在调息' };
    const aperture = this.apertureOf(id);
    const check = this.gu.canActivate(guInstanceId, id, aperture);
    if (!check.ok || !aperture) return check;
    spendEssence(aperture, check.cost ?? 0);
    const def = getGu(this.gu.get(guInstanceId)!.definitionId);
    const windup = def.effect.kind === 'earthSense' ? 0.15 : def.effect.kind === 'moonBlade' ? 0.24 : 0.3;
    c.pending = { type: 'gu', guInstanceId, aimX, aimZ, label: `gu:${def.effect.kind}`, killer: null };
    if (id === PLAYER && def.id === 'moonlight_gu') c.pending.moonBankDeg = boundedMoonBank(moonBankDeg);
    this.setState(c, 'windup', windup);
    c.guCooldowns[guInstanceId] = windup + 0.75;
    this.face(id, aimX, aimZ);
    this.emit({ type: 'guActivate', x: c.x, z: c.z, source: id, guId: def.id, label: def.name });
    return { ok: true, reason: '' };
  }

  tryDodge(id: string, dx: number, dz: number): boolean {
    const c = this.combatants.get(id);
    if (!c || !c.alive || isBound(c)) return false;
    if (c.state !== 'idle' && c.state !== 'recovery') return false;
    if (c.dodgeCd > 0 || c.stamina < DODGE_COST) return false;
    const len = Math.hypot(dx, dz);
    const nx = len > 1e-6 ? dx / len : Math.sin(c.facing);
    const nz = len > 1e-6 ? dz / len : Math.cos(c.facing);
    const boost = 1 + (effectOf(c, 'moveSpeed') ? 0.35 : 0);
    c.dashX = nx * 10.5 * boost;
    c.dashZ = nz * 10.5 * boost;
    c.dashDur = DODGE_SECONDS;
    c.dashTimer = DODGE_SECONDS;
    c.stamina -= DODGE_COST;
    c.iframes = DODGE_IFRAMES;
    c.dodgeCd = 0.55;
    c.pending = null;
    this.setState(c, 'dodge', DODGE_SECONDS);
    this.emit({ type: 'dodge', x: c.x, z: c.z, source: id });
    return true;
  }

  /** Hold a primeval stone and draw out its essence. Needs an opening: any hit interrupts it. */
  tryChannelStone(id: string): boolean {
    const c = this.combatants.get(id);
    if (!c || !this.canAct(c)) return false;
    c.pending = { type: 'stone', guInstanceId: null, aimX: c.x, aimZ: c.z, label: 'stone', killer: null };
    this.setState(c, 'channel', STONE_CHANNEL_SECONDS);
    this.emit({ type: 'stoneStart', x: c.x, z: c.z, source: id });
    return true;
  }

  /** Launch a killer move: every participating Gu must be refined and drivable. */
  tryKillerMove(id: string, launch: KillerLaunch, aimX: number, aimZ: number): { ok: boolean; reason: string } {
    const c = this.combatants.get(id);
    if (!c || !this.canAct(c)) return { ok: false, reason: '动作未收' };
    const aperture = this.apertureOf(id);
    if (!aperture) return { ok: false, reason: '尚未开窍' };
    const chosen: GuInstance[] = [];
    let total = 0;
    for (const defId of launch.guIds) {
      const inst = this.gu.refinedOf(id).find((g) => g.definitionId === defId && !chosen.includes(g));
      if (!inst) return { ok: false, reason: `杀招需已炼化的${getGu(defId).name}` };
      const check = this.gu.canActivate(inst.instanceId, id, aperture);
      if (!check.ok) return check;
      total += check.cost ?? 0;
      chosen.push(inst);
    }
    total *= launch.costMul;
    if (!spendEssence(aperture, total)) return { ok: false, reason: '真元不足' };
    c.pending = {
      type: 'killer',
      guInstanceId: null,
      aimX,
      aimZ,
      label: `killer:${launch.name}`,
      killer: { name: launch.name, guInstanceIds: chosen.map((g) => g.instanceId), effect: launch.effect, powerMul: launch.powerMul, wear: launch.wear },
    };
    this.setState(c, 'windup', launch.windupSeconds);
    for (const g of chosen) c.guCooldowns[g.instanceId] = launch.windupSeconds + 1.2;
    this.face(id, aimX, aimZ);
    this.emit({ type: 'killerStart', x: c.x, z: c.z, source: id, label: launch.name });
    return { ok: true, reason: '' };
  }

  heal(id: string, amount: number): void {
    const c = this.combatants.get(id);
    if (!c || !c.alive) return;
    c.hp = clamp(c.hp + amount, 0, c.maxHp);
  }

  /** Restore a combatant after a non-lethal bout. */
  reset(id: string): void {
    const c = this.combatants.get(id);
    if (!c) return;
    c.hp = c.maxHp;
    c.stamina = c.maxStamina;
    c.state = 'idle';
    c.pending = null;
    c.effects = [];
    c.alive = true;
    c.iframes = 0;
    c.dodgeCd = 0;
    c.cooldown = 0;
    c.targetId = null;
    c.lastCombatAt = -99;
  }

  // ---------------------------------------------------------------- queries

  targetOf(c: Combatant): Combatant | null {
    if (c.targetId) {
      const t = this.combatants.get(c.targetId);
      if (t && t.alive && isHostile(c, t)) return t;
    }
    c.targetId = null;
    return null;
  }

  /** Nearest hostile a combatant can currently perceive (stealth shrinks the detection range). */
  findTarget(c: Combatant): Combatant | null {
    let best: Combatant | null = null;
    let bestD = Infinity;
    for (const o of this.combatants.values()) {
      if (!o.alive || !isHostile(c, o)) continue;
      const stealth = effectOf(o, 'stealth');
      const range = c.aggroRange * (stealth ? stealth.value : 1);
      const d = dist2(c.x, c.z, o.x, o.z);
      if (d <= range && d < bestD) {
        best = o;
        bestD = d;
      }
    }
    return best;
  }

  isInCombat(c: Combatant): boolean {
    return c.alive && this.time - c.lastCombatAt < 7;
  }

  computeDamage(attacker: Combatant | null, defender: Combatant, base: number, kind: DamageKind): DamagePreview {
    if (defender.iframes > 0) return { amount: 0, rankMul: 1, mitigated: 0, dodged: true };
    const ap = attacker?.rankPower ?? 0;
    const dp = defender.rankPower;
    const rankMul = kind === 'true' ? 1 : clamp(1 + 0.35 * (ap - dp), 0.45, 2.8);
    let dmg = base * rankMul;
    const guard = guardOf(defender);
    const mitigation = kind === 'physical' ? guard.physical : kind === 'moon' ? guard.moon : 0;
    dmg *= 1 - clamp(mitigation, 0, 0.85);
    return { amount: Math.max(1, dmg), rankMul, mitigated: base * rankMul - dmg, dodged: false };
  }

  // ---------------------------------------------------------------- damage

  applyDamage(defender: Combatant, base: number, kind: DamageKind, attackerId: string | null, kx = 0, kz = 0): number {
    const c = this.combatants.get(defender.id);
    if (!c || !c.alive) return 0;
    const attacker = attackerId ? this.combatants.get(attackerId) ?? null : null;
    if (attacker && kind !== 'true' && !canStrike(attacker, c)) return 0;
    const preview = this.computeDamage(attacker, c, base, kind);
    if (preview.dodged) {
      this.emit({ type: 'dodged', x: c.x, z: c.z, target: c.id });
      return 0;
    }
    let amount = preview.amount;
    if (c.nonLethal) amount = Math.min(amount, Math.max(0, c.hp - 1));
    c.hp -= amount;
    c.damageTaken += amount;
    // A neutral body that is struck turns on whoever struck it.
    if (c.team === 'wild' && attacker && c.hp > 0) {
      c.team = c.isGuMaster ? 'hostile' : 'beast';
      c.targetId = attacker.id;
    }
    c.hitFlash = 0.16;
    c.lastCombatAt = this.time;
    if (attacker) attacker.lastCombatAt = this.time;
    const heavy = amount >= c.maxHp * 0.12;
    if (heavy) c.hitstop = 0.06;
    const guardGuId = preview.mitigated > 0 ? effectOf(c, 'defense')?.sourceGuId : undefined;
    this.emit({
      type: 'hit', x: c.x, z: c.z, amount, target: c.id, source: attackerId ?? '', kind, heavy,
      dirX: kx, dirZ: kz, guardGuId, targetTeam: c.team,
    });

    // Interruptions: a hit during a windup or a stone channel breaks the action.
    if (c.state === 'channel') {
      c.pending = null;
      this.setState(c, 'stagger', 0.25);
      this.emit({ type: 'channelInterrupt', x: c.x, z: c.z, target: c.id });
    } else if (c.state === 'windup' && c.pending) {
      if (c.pending.type === 'killer' && c.pending.killer) {
        const backfire = c.maxHp * 0.12;
        c.hp = Math.max(0, c.hp - backfire);
        for (const gid of c.pending.killer.guInstanceIds) {
          const g = this.gu.get(gid);
          if (g) this.gu.damage(g, 25, '杀招被打断，反噬受创');
        }
        this.emit({ type: 'killerInterrupt', x: c.x, z: c.z, target: c.id });
      }
      c.pending = null;
      this.setState(c, 'stagger', 0.5);
    } else if (heavy && this.rng.next() > c.staggerResist && c.state !== 'dodge') {
      const duration = clamp(0.22 + (amount / c.maxHp) * 0.9, 0.22, 0.8);
      c.pending = null;
      this.setState(c, 'stagger', duration);
    }

    // Knockback along the hit direction; heavier bodies barely move.
    if (c.state === 'stagger' && (kx !== 0 || kz !== 0)) {
      const push = clamp(2.6 - c.radius * 2, 0.4, 1.8);
      c.dashX = kx * push * 6;
      c.dashZ = kz * push * 6;
      c.dashDur = 0.16;
      c.dashTimer = 0.16;
    }

    if (c.hp <= 0.0001) {
      c.hp = 0;
      c.alive = false;
      c.state = 'dead';
      c.pending = null;
      c.effects = [];
      if (attacker) attacker.kills += 1;
      this.emit({ type: 'death', x: c.x, z: c.z, target: c.id, source: attackerId ?? '' });
      this.onDeath(c, attackerId);
    }
    return amount;
  }

  // ---------------------------------------------------------------- resolution

  private resolveMelee(c: Combatant): void {
    this.emit({ type: 'swing', x: c.x, z: c.z, source: c.id });
    const strength = effectOf(c, 'strength')?.value ?? 0;
    const reach = c.attackRange + c.radius;
    let struck = false;
    for (const o of this.combatants.values()) {
      if (!canStrike(c, o)) continue;
      const d = dist2(c.x, c.z, o.x, o.z);
      if (d > reach + o.radius) continue;
      const ang = Math.atan2(o.x - c.x, o.z - c.z);
      let diff = Math.abs(ang - c.facing);
      if (diff > Math.PI) diff = Math.PI * 2 - diff;
      if (diff > 1.15) continue;
      const len = Math.max(0.001, d);
      this.applyDamage(o, c.meleeDamage + strength, 'physical', c.id, (o.x - c.x) / len, (o.z - c.z) / len);
      struck = true;
      break;
    }
    void struck;
  }

  private guPowerFactor(c: Combatant, inst: GuInstance): number {
    const def = getGu(inst.definitionId);
    const aperture = this.apertureOf(c.id);
    let f = this.gu.satietyMultiplier(inst);
    if (aperture && def.rank > aperture.rank) f *= 0.6;
    if (def.path === 'light') f *= effectOf(c, 'lightAmplify')?.value ?? 1;
    return f;
  }

  private spawnProjectile(c: Combatant, defId: string, inst: GuInstance, aimX: number, aimZ: number, damageMul: number, pierce: boolean, moonBankDeg?: number): void {
    const eff = getGu(defId).effect;
    if (eff.kind !== 'moonBlade') return;
    const len = Math.max(0.001, dist2(c.x, c.z, aimX, aimZ));
    const dirX = (aimX - c.x) / len;
    const dirZ = (aimZ - c.z) / len;
    this.projectiles.push({
      id: this.nextProjectile++,
      ownerId: c.id,
      team: c.team,
      x: c.x + dirX * 0.7,
      z: c.z + dirZ * 0.7,
      dirX,
      dirZ,
      speed: eff.speed,
      damage: eff.damage * this.guPowerFactor(c, inst) * damageMul,
      radius: 0.55,
      life: eff.range / eff.speed,
      pierce: pierce || eff.pierce,
      edge: defId === 'moonglow_gu',
      hit: new Set<string>(),
      ...(moonBankDeg === undefined ? {} : { moonBankDeg }),
    });
    this.emit({ type: 'moonBlade', x: c.x, z: c.z, dirX, dirZ, source: c.id, edge: defId === 'moonglow_gu' });
  }

  private addEffect(c: Combatant, kind: EffectKind, duration: number, value: number, value2 = 0, sourceGuId?: string): void {
    const existing = effectOf(c, kind);
    if (existing) {
      existing.remaining = duration;
      existing.duration = duration;
      existing.value = value;
      existing.value2 = value2;
      existing.sourceGuId = sourceGuId;
      return;
    }
    c.effects.push({ kind, remaining: duration, duration, value, value2, sourceGuId });
  }

  private bindAround(c: Combatant, cx: number, cz: number, radius: number, seconds: number): number {
    let bound = 0;
    for (const o of this.combatants.values()) {
      if (!canStrike(c, o)) continue;
      if (dist2(cx, cz, o.x, o.z) <= radius + o.radius) {
        this.addEffect(o, 'bound', seconds, seconds);
        if (o.state === 'windup' || o.state === 'channel') o.pending = null;
        if (o.state !== 'dodge') this.setState(o, 'stagger', Math.max(o.stateTimer, 0.3));
        bound += 1;
      }
    }
    this.emit({ type: 'bind', x: cx, z: cz, radius });
    return bound;
  }

  private aimPoint(c: Combatant, aimX: number, aimZ: number, maxRange: number): Vec2 {
    const d = dist2(c.x, c.z, aimX, aimZ);
    if (d <= maxRange || d < 0.001) return { x: aimX, z: aimZ };
    return { x: c.x + ((aimX - c.x) / d) * maxRange, z: c.z + ((aimZ - c.z) / d) * maxRange };
  }

  private resolveGu(c: Combatant, instId: string, aimX: number, aimZ: number, moonBankDeg?: number): void {
    const inst = this.gu.get(instId);
    if (!inst || !inst.alive) return;
    const def = getGu(inst.definitionId);
    const eff = def.effect;
    this.gu.applyActivationWear(inst);
    switch (eff.kind) {
      case 'moonBlade':
        this.spawnProjectile(c, def.id, inst, aimX, aimZ, 1, false,
          c.id === PLAYER && def.id === 'moonlight_gu' ? boundedMoonBank(moonBankDeg) : undefined);
        break;
      case 'defense':
        if (eff.strengthBonus > 0) this.addEffect(c, 'strength', eff.durationSeconds, eff.strengthBonus);
        this.addEffect(c, 'defense', eff.durationSeconds, eff.physicalReduction, eff.moonReduction, def.id);
        break;
      case 'strength':
        this.addEffect(c, 'strength', eff.durationSeconds, eff.bonus);
        break;
      case 'heal':
        this.addEffect(c, 'heal', eff.durationSeconds, eff.healPerSecond);
        break;
      case 'stealth':
        this.addEffect(c, 'stealth', eff.durationSeconds, eff.detectionMultiplier);
        break;
      case 'lightAmplify':
        this.addEffect(c, 'lightAmplify', eff.durationSeconds, eff.amplification);
        break;
      case 'moveSpeed':
        this.addEffect(c, 'moveSpeed', eff.durationSeconds, eff.multiplier);
        break;
      case 'bind': {
        const p = this.aimPoint(c, aimX, aimZ, 9);
        this.bindAround(c, p.x, p.z, eff.radius, eff.durationSeconds);
        break;
      }
      case 'earthSense': {
        c.revealed = 0;
        for (const o of this.combatants.values()) {
          if (o.alive && isHostile(c, o) && dist2(c.x, c.z, o.x, o.z) <= eff.radius) o.revealed = 8;
        }
        this.emit({ type: 'earthSense', x: c.x, z: c.z, radius: eff.radius });
        break;
      }
      case 'purify': {
        const aperture = this.apertureOf(c.id);
        if (aperture) purifyEssence(aperture, eff.steps, eff.durationHours);
        break;
      }
      default:
        break;
    }
  }

  private resolveKiller(c: Combatant, k: PendingKiller, aimX: number, aimZ: number): void {
    const parts = k.guInstanceIds.map((id) => this.gu.get(id)).filter((g): g is GuInstance => Boolean(g));
    for (const g of parts) this.gu.damage(g, k.wear, '杀招催动损耗');
    this.emit({ type: 'killerFire', x: c.x, z: c.z, source: c.id, label: k.name });
    const firstBlade = parts.find((g) => getGu(g.definitionId).effect.kind === 'moonBlade') ?? null;
    const e = k.effect;
    if (!e) {
      // Custom move: the core Gu's own effect, empowered by the designer's power multiplier.
      const core = parts[0] ?? null;
      if (!core) return;
      const kind = getGu(core.definitionId).effect.kind;
      if (kind === 'moonBlade') this.spawnProjectile(c, core.definitionId, core, aimX, aimZ, k.powerMul, true);
      else if (kind === 'bind') {
        const p = this.aimPoint(c, aimX, aimZ, 9);
        this.bindAround(c, p.x, p.z, 4.5 * k.powerMul * 0.75, 3 * k.powerMul * 0.75);
      }
      return;
    }
    switch (e.kind) {
      case 'volley': {
        const base = Math.atan2(aimX - c.x, aimZ - c.z);
        for (let i = 0; i < e.count; i++) {
          const off = (i - (e.count - 1) / 2) * e.spread;
          const inst = firstBlade ?? parts[0];
          if (!inst) break;
          this.spawnProjectile(c, inst.definitionId, inst, c.x + Math.sin(base + off) * 10, c.z + Math.cos(base + off) * 10, e.damageMul * k.powerMul, e.pierce);
        }
        break;
      }
      case 'charge': {
        this.addEffect(c, 'strength', e.durationSeconds, e.strength);
        this.addEffect(c, 'defense', e.durationSeconds, e.guardReduction, e.guardReduction);
        const reach = c.attackRange + 1.1 + c.radius;
        for (const o of this.combatants.values()) {
          if (canStrike(c, o) && dist2(c.x, c.z, o.x, o.z) <= reach + o.radius) {
            const len = Math.max(0.001, dist2(c.x, c.z, o.x, o.z));
            this.applyDamage(o, e.damage, 'physical', c.id, (o.x - c.x) / len, (o.z - c.z) / len);
          }
        }
        break;
      }
      case 'bindStrike': {
        const p = this.aimPoint(c, aimX, aimZ, e.radius);
        this.bindAround(c, p.x, p.z, e.radius, e.bindSeconds);
        const inst = firstBlade;
        if (inst) this.spawnProjectile(c, inst.definitionId, inst, p.x, p.z, e.damageMul * k.powerMul, false);
        break;
      }
      default:
        break;
    }
  }

  private executePending(c: Combatant): number {
    const p = c.pending;
    if (!p) return 0.05;
    c.pending = null;
    c.lastAction = p.type;
    c.lastActionLabel = p.label;
    switch (p.type) {
      case 'melee':
        this.resolveMelee(c);
        return c.attackActive;
      case 'gu':
        if (p.guInstanceId) this.resolveGu(c, p.guInstanceId, p.aimX, p.aimZ, p.moonBankDeg);
        return 0.1;
      case 'killer':
        if (p.killer) this.resolveKiller(c, p.killer, p.aimX, p.aimZ);
        return 0.14;
      case 'stone':
        this.emit({ type: 'stoneDone', source: c.id });
        return 0.1;
      default:
        return 0.05;
    }
  }

  serialize(): Combatant[] {
    return JSON.parse(JSON.stringify([...this.combatants.values()])) as Combatant[];
  }

  restore(list: Combatant[]): void {
    this.combatants.clear();
    for (const c of list) this.combatants.set(c.id, JSON.parse(JSON.stringify(c)) as Combatant);
    this.projectiles = [];
    this.events = [];
  }

  // ---------------------------------------------------------------- AI

  /**
   * Autonomous combat step for NPCs and beasts. The player is never driven by this.
   * Gu-master NPCs obey exactly the same rules as the player: refined Gu only, essence per activation.
   */
  npcCombatStep(c: Combatant, dt: number): void {
    if (!c.alive || c.state === 'dead') return;
    const target = this.targetOf(c) ?? this.findTarget(c);
    if (!target) return;
    c.targetId = target.id;
    const dx = target.x - c.x;
    const dz = target.z - c.z;
    const d = Math.max(0.001, Math.hypot(dx, dz));
    this.face(c.id, target.x, target.z);
    const brain = c.brain;
    const preferred = c.isBeast ? 0 : brain ? brain.preferredRange : 0;

    // Movement: close in, hold the preferred range, or circle.
    if (c.state === 'idle' || c.state === 'recovery') {
      if (d > preferred + c.attackRange + target.radius + 0.4) this.move(c.id, dx, dz, dt);
      else if (d < preferred - 1.5 && preferred > 3) this.move(c.id, -dx, -dz, dt);
      else if (this.rng.chance(0.5)) this.move(c.id, -dz, dx, dt);
    }

    // Read the telegraph: a windup or killer windup on the target invites a dodge.
    if (target.state === 'windup' && d < 14 && c.state !== 'dodge') {
      const reaction = c.isBeast ? 0.25 : brain ? brain.reaction : 0.2;
      if (this.rng.next() < reaction * dt * 9) this.tryDodge(c.id, -dz, dx);
    }

    if (!this.canAct(c)) return;
    if (c.isBeast) {
      if (d <= c.attackRange + target.radius + c.radius + 0.25 && c.cooldown <= 0) this.tryMelee(c.id);
      return;
    }
    if (!brain) return;
    const aperture = this.apertureOf(c.id);
    if (!aperture) return;

    const owned = brain.guIds.map((id) => this.gu.get(id)).filter((g): g is GuInstance => Boolean(g));

    // Survival first: heal when hurt, guard up before trading blows.
    if (c.hp < c.maxHp * 0.55 && !effectOf(c, 'heal')) {
      const healer = owned.find((g) => getGu(g.definitionId).functionType === 'healing');
      if (healer && this.tryActivate(c.id, healer.instanceId, c.x, c.z).ok) return;
    }
    if (!effectOf(c, 'defense') && d < 18) {
      const shield = owned.find((g) => getGu(g.definitionId).functionType === 'defense');
      if (shield && this.tryActivate(c.id, shield.instanceId, c.x, c.z).ok) return;
    }

    // A killer move when the range, the essence reserve and the dice allow.
    if (d <= 16 && aperture.essence >= maxEssence(aperture) * 0.4) {
      for (const kid of brain.killerIds) {
        const launch = this.killerLaunchOf ? this.killerLaunchOf(c.id, kid) : null;
        if (!launch) continue;
        if (this.rng.next() < 0.8 * brain.aggression * dt && this.tryKillerMove(c.id, launch, target.x, target.z).ok) return;
      }
    }

    // Then attack Gu in priority order.
    for (const gid of brain.guIds) {
      const g = this.gu.get(gid);
      if (!g) continue;
      const def = getGu(g.definitionId);
      if (def.functionType !== 'attack' && def.functionType !== 'control') continue;
      const reach = def.effect.kind === 'moonBlade' ? def.effect.range * 0.8 : def.effect.kind === 'bind' ? 9 : 2.5;
      if (d <= reach && this.tryActivate(c.id, gid, target.x, target.z).ok) return;
    }
    if (d <= c.attackRange + target.radius + c.radius && c.cooldown <= 0) this.tryMelee(c.id);
  }

  // ---------------------------------------------------------------- tick

  tick(dt: number): void {
    this.time += dt;
    for (const c of this.combatants.values()) this.tickCombatant(c, dt);
    this.tickProjectiles(dt);
  }

  private tickCombatant(c: Combatant, dt: number): void {
    if (!c.alive) return;
    c.cooldown = Math.max(0, c.cooldown - dt);
    c.dodgeCd = Math.max(0, c.dodgeCd - dt);
    c.iframes = Math.max(0, c.iframes - dt);
    c.hitFlash = Math.max(0, c.hitFlash - dt);
    c.hitstop = Math.max(0, c.hitstop - dt);
    c.revealed = Math.max(0, c.revealed - dt);
    for (const k of Object.keys(c.guCooldowns)) {
      c.guCooldowns[k] = Math.max(0, c.guCooldowns[k] - dt);
      if (c.guCooldowns[k] === 0) delete c.guCooldowns[k];
    }
    for (const e of c.effects) {
      e.remaining -= dt;
      if (e.kind === 'heal') c.hp = Math.min(c.maxHp, c.hp + e.value * dt);
    }
    if (c.effects.some((e) => e.remaining <= 0)) c.effects = c.effects.filter((e) => e.remaining > 0);
    if (c.state !== 'dodge') c.stamina = Math.min(c.maxStamina, c.stamina + 20 * dt);

    if (c.dashTimer > 0) {
      c.dashTimer = Math.max(0, c.dashTimer - dt);
      const k = c.dashTimer / c.dashDur;
      c.x += c.dashX * k * dt;
      c.z += c.dashZ * k * dt;
    }

    switch (c.state) {
      case 'windup':
        c.stateTimer -= dt;
        if (c.stateTimer <= 0) this.setState(c, 'active', this.executePending(c));
        break;
      case 'active':
        c.stateTimer -= dt;
        if (c.stateTimer <= 0) this.setState(c, 'recovery', c.lastAction === 'melee' ? c.attackRecovery : 0.24);
        break;
      case 'recovery':
      case 'stagger':
      case 'dodge':
      case 'channel':
        c.stateTimer -= dt;
        if (c.stateTimer <= 0) this.setState(c, 'idle', 0);
        break;
      default:
        break;
    }
    if (c.targetId && this.time - c.lastCombatAt > 9) {
      const t = this.combatants.get(c.targetId);
      if (!t || dist2(c.x, c.z, t.x, t.z) > 34) c.targetId = null;
    }
  }

  private tickProjectiles(dt: number): void {
    const alive: Projectile[] = [];
    for (const p of this.projectiles) {
      p.x += p.dirX * p.speed * dt;
      p.z += p.dirZ * p.speed * dt;
      p.life -= dt;
      let consumed = false;
      const owner = this.combatants.get(p.ownerId);
      for (const o of this.combatants.values()) {
        if (!owner || !canStrike(owner, o) || p.hit.has(o.id) || o.team === owner.team) continue;
        if (dist2(p.x, p.z, o.x, o.z) <= p.radius + o.radius) {
          p.hit.add(o.id);
          this.applyDamage(o, p.damage, 'moon', p.ownerId, p.dirX, p.dirZ);
          if (!p.pierce) {
            consumed = true;
            break;
          }
        }
      }
      if (!consumed && p.life > 0) alive.push(p);
    }
    this.projectiles = alive;
  }
}
