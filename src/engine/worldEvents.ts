// src/engine/worldEvents.ts
// World clock, weather, resource fields, the caravan schedule and the beast tide (兽潮).
// The tide is a real pack with a size, an advance route, a gate with durability and defenders — not a
// scripted monster spawn. It can be scouted, intercepted, survived, ignored or exploited.

import type { Vec2 } from '../data/types';
import type { Rng } from './rng';

export const REAL_SECONDS_PER_GAME_HOUR = 40;
const EARTHLY_BRANCHES = ['子', '丑', '寅', '卯', '辰', '巳', '午', '未', '申', '酉', '戌', '亥'];

export class Clock {
  day = 1;
  hour = 17;

  /** Advance time. Returns how many day boundaries were crossed. */
  advance(hours: number): number {
    this.hour += hours;
    let rolled = 0;
    while (this.hour >= 24) {
      this.hour -= 24;
      this.day += 1;
      rolled += 1;
    }
    return rolled;
  }

  get isNight(): boolean {
    return this.hour < 5.5 || this.hour >= 19.5;
  }

  /** 0 at midnight … 0.5 at noon … 1 at next midnight */
  get fraction(): number {
    return this.hour / 24;
  }

  /** The twelve double hours (地支), each beginning two hours after the previous: 子 opens at 23:00. */
  label(): string {
    const h = Math.floor(this.hour);
    const m = Math.floor((this.hour - h) * 60);
    const branch = EARTHLY_BRANCHES[Math.floor((h + 1) / 2) % 12];
    return `${branch}时 ${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  }
}

export type Weather = 'clear' | 'mist' | 'overcast' | 'rain';

const WEATHER_TRANSITIONS: Record<Weather, [Weather, number][]> = {
  clear: [['clear', 0.5], ['mist', 0.2], ['overcast', 0.2], ['rain', 0.1]],
  mist: [['mist', 0.35], ['clear', 0.35], ['overcast', 0.2], ['rain', 0.1]],
  overcast: [['overcast', 0.35], ['rain', 0.3], ['clear', 0.2], ['mist', 0.15]],
  rain: [['rain', 0.3], ['overcast', 0.35], ['mist', 0.2], ['clear', 0.15]],
};

export class WeatherSystem {
  current: Weather = 'mist';
  intensity = 0.55;
  /** 0..1 how heavy the cloud cover is (drives lighting) */
  cloud = 0.5;

  rollNext(rng: Rng): Weather {
    const options = WEATHER_TRANSITIONS[this.current];
    let r = rng.next();
    let chosen: Weather = options[options.length - 1][0];
    for (const [w, p] of options) {
      if (r < p) {
        chosen = w;
        break;
      }
      r -= p;
    }
    this.current = chosen;
    this.intensity = rng.range(0.3, 1);
    this.cloud = chosen === 'clear' ? rng.range(0.05, 0.3) : chosen === 'mist' ? rng.range(0.4, 0.7) : chosen === 'overcast' ? rng.range(0.75, 1) : rng.range(0.85, 1);
    return chosen;
  }

  label(): string {
    return this.current === 'clear' ? '晴' : this.current === 'mist' ? '山岚' : this.current === 'overcast' ? '阴' : '雨';
  }

  /** Lightning flashes are only possible in rain. */
  lightning(rng: Rng): boolean {
    return this.current === 'rain' && rng.chance(0.004);
  }
}

// ------------------------------------------------------------------ resources

export interface ResourceNode {
  id: string;
  itemId: string;
  name: string;
  x: number;
  z: number;
  amount: number;
  cap: number;
  regrowPerDay: number;
  /** in-game hours to gather one unit */
  hoursPerUnit: number;
  /** harvestable only inside this hour window [from, to) */
  window?: [number, number];
}

export class ResourceField {
  nodes: ResourceNode[] = [];

  add(node: Omit<ResourceNode, 'amount'> & { amount?: number }): ResourceNode {
    const n: ResourceNode = { ...node, amount: node.amount ?? node.cap };
    this.nodes.push(n);
    return n;
  }

  get(id: string): ResourceNode | undefined {
    return this.nodes.find((n) => n.id === id);
  }

  available(node: ResourceNode, hour: number): number {
    if (node.window && !(hour >= node.window[0] && hour < node.window[1])) return 0;
    return Math.floor(node.amount + 1e-9);
  }

  /** Remove up to `qty` units. Returns what was actually taken. */
  harvest(id: string, qty: number, hour: number): number {
    const node = this.get(id);
    if (!node) return 0;
    const taken = Math.min(qty, this.available(node, hour));
    node.amount = Math.max(0, node.amount - taken);
    return taken;
  }

  /** Nearest node of an item that still has something to gather. */
  nearest(itemId: string, x: number, z: number, hour: number, maxDist = 1e9): ResourceNode | null {
    let best: ResourceNode | null = null;
    let bestD = maxDist;
    for (const n of this.nodes) {
      if (n.itemId !== itemId || this.available(n, hour) <= 0) continue;
      const d = Math.hypot(n.x - x, n.z - z);
      if (d < bestD) {
        best = n;
        bestD = d;
      }
    }
    return best;
  }

  dailyTick(): void {
    for (const n of this.nodes) n.amount = Math.min(n.cap, n.amount + n.regrowPerDay);
  }

  serialize(): ResourceNode[] {
    return this.nodes.map((n) => ({ ...n }));
  }

  restore(nodes: ResourceNode[]): void {
    this.nodes = nodes.map((n) => ({ ...n }));
  }
}

// ------------------------------------------------------------------ caravan

export class CaravanSchedule {
  readonly firstDay = 5;
  readonly periodDays = 6;
  readonly stayDays = 2;

  isHere(day: number): boolean {
    if (day < this.firstDay) return false;
    return (day - this.firstDay) % this.periodDays < this.stayDays;
  }

  nextArrival(day: number): number {
    if (day < this.firstDay) return this.firstDay;
    const phase = (day - this.firstDay) % this.periodDays;
    if (phase < this.stayDays) return day;
    return day + (this.periodDays - phase);
  }
}

// ------------------------------------------------------------------ beast tide

export type WolfPhase = 'dormant' | 'gathering' | 'advancing' | 'assaulting' | 'repelled' | 'breached';

export interface WolfTideState {
  phase: WolfPhase;
  startDay: number;
  wolves: number;
  initialWolves: number;
  alphaAlive: boolean;
  gateHp: number;
  gateMaxHp: number;
  defenders: number;
  casualties: number;
  /** 0..1 progress of the pack along its route to the gate */
  progress: number;
  playerKills: number;
  playerContrib: number;
  rewardsGranted: boolean;
}

/** Route of the pack from the wild valley to the Gu Yue gate. */
export const WOLF_ROUTE: Vec2[] = [
  { x: -150, z: 62 },
  { x: -96, z: 36 },
  { x: -52, z: 14 },
  { x: -24, z: 0 },
  { x: -16, z: -4 },
];

export function wolfRoutePoint(t: number): Vec2 {
  const clamped = Math.min(1, Math.max(0, t)) * (WOLF_ROUTE.length - 1);
  const i = Math.min(WOLF_ROUTE.length - 2, Math.floor(clamped));
  const f = clamped - i;
  const a = WOLF_ROUTE[i];
  const b = WOLF_ROUTE[i + 1];
  return { x: a.x + (b.x - a.x) * f, z: a.z + (b.z - a.z) * f };
}

function freshWolfState(): WolfTideState {
  return {
    phase: 'dormant',
    startDay: 16,
    wolves: 6,
    initialWolves: 46,
    alphaAlive: true,
    gateHp: 100,
    gateMaxHp: 100,
    defenders: 0,
    casualties: 0,
    progress: 0,
    playerKills: 0,
    playerContrib: 0,
    rewardsGranted: false,
  };
}

export class WolfTide {
  state: WolfTideState = freshWolfState();
  /** hp of the alpha when it is not instantiated as a fighter */
  alphaHp = 520;
  readonly alphaMaxHp = 520;

  reset(): void {
    this.state = freshWolfState();
    this.alphaHp = this.alphaMaxHp;
  }

  get startDay(): number {
    return this.state.startDay;
  }

  get phase(): WolfPhase {
    return this.state.phase;
  }

  get active(): boolean {
    return this.state.phase === 'assaulting';
  }

  /** Days until the pack reaches the gate. */
  daysUntil(day: number): number {
    return Math.max(0, this.state.startDay - day);
  }

  /** Can a scout at this position notice the pack gathering or advancing? */
  scoutableFrom(x: number, z: number, radius: number): boolean {
    if (this.state.phase !== 'gathering' && this.state.phase !== 'advancing') return false;
    const p = wolfRoutePoint(this.state.progress);
    return Math.hypot(p.x - x, p.z - z) <= radius;
  }

  /** Called each game hour. Returns a short log line when the phase changes. */
  tick(day: number, hour: number, defenderCount: number): string | null {
    const s = this.state;
    let note: string | null = null;
    if (s.phase === 'dormant' && day >= s.startDay - 4) {
      s.phase = 'gathering';
      note = '荒谷中狼嚎渐密，兽群正向青茅山聚拢。';
    }
    if (s.phase === 'gathering') {
      s.wolves = Math.min(s.initialWolves, s.wolves + 8);
      if (day >= s.startDay - 1) {
        s.phase = 'advancing';
        s.wolves = s.initialWolves;
        note = '狼群离开荒谷，沿山道向古月寨推进。';
      }
    } else if (s.phase === 'advancing') {
      const hoursLeft = (s.startDay - day) * 24 + (19 - hour);
      s.progress = Math.min(0.96, 1 - Math.max(0, hoursLeft) / 48);
      if (day === s.startDay && hour >= 19) {
        s.phase = 'assaulting';
        s.progress = 1;
        s.defenders = defenderCount;
        note = '狼潮扑向寨门！';
      }
    } else if (s.phase === 'assaulting') {
      this.resolveHourly(1);
      if (s.gateHp <= 0) {
        s.phase = 'breached';
        note = '寨门被冲破，狼群涌入山寨。';
      } else if (this.resolved()) {
        s.phase = 'repelled';
        note = '狼群溃散，古月寨守住了。';
      }
    }
    return note;
  }

  resolved(): boolean {
    const s = this.state;
    return s.wolves < 10 || !s.alphaAlive;
  }

  /** Off-screen resolution: the pack and the defenders grind each other down over `hours`. */
  resolveHourly(hours: number): void {
    const s = this.state;
    if (s.phase !== 'assaulting') return;
    const pressure = s.wolves * (s.alphaAlive ? 0.75 : 0.5);
    s.gateHp = Math.max(0, s.gateHp - pressure * hours);
    const kills = s.defenders * 1.5 * hours * (s.alphaAlive ? 0.75 : 1.1);
    s.wolves = Math.max(0, s.wolves - kills);
    const losses = Math.min(s.defenders, Math.round(s.wolves * 0.06 * hours * (s.alphaAlive ? 1.4 : 0.6)));
    s.defenders -= losses;
    s.casualties += losses;
    if (!s.alphaAlive) s.wolves = Math.max(0, s.wolves - 6 * hours);
  }

  /** A wolf slain in the world by the named fighter. */
  wolfSlainBy(fighterId: string, isPlayer: boolean): void {
    const s = this.state;
    s.wolves = Math.max(0, s.wolves - 1);
    if (isPlayer) {
      s.playerKills += 1;
      s.playerContrib += 2;
    }
    void fighterId;
  }

  alphaSlainBy(isPlayer: boolean): void {
    const s = this.state;
    s.alphaAlive = false;
    if (isPlayer) s.playerContrib += 40;
  }

  repairGate(amount: number, isPlayer: boolean): void {
    const s = this.state;
    s.gateHp = Math.min(s.gateMaxHp, s.gateHp + amount);
    if (isPlayer) s.playerContrib += amount * 0.5;
  }

  serialize(): WolfTideState & { alphaHp: number } {
    return { ...this.state, alphaHp: this.alphaHp };
  }

  restore(snap: WolfTideState & { alphaHp: number }): void {
    const { alphaHp, ...state } = snap;
    this.state = state;
    this.alphaHp = alphaHp;
  }
}
