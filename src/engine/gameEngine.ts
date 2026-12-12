// src/engine/gameEngine.ts
// The simulation facade. It owns every subsystem, advances world time, drives NPC and event ticks, and
// enforces information flow (witnesses, rumours, reputation). It has no DOM or renderer dependency: the
// whole game can run head-less in tests from a fixed seed.

import { getGu } from '../data/guDefinitions';
import { getItem, PRIMEVAL_STONE } from '../data/items';
import { getKillerMove } from '../data/killerMoves';
import type { AptitudeGrade, Vec2 } from '../data/types';
import { addEssence, apertureTick, awakenAperture, maxEssence, nourishWall, stageIndex, WASH_COST, type ApertureState } from './aperture';
import { InventorySystem, type Inventory } from './auditLog';
import { CombatSystem, type CombatEvent, type Combatant, type NpcBrain } from './combat';
import { createCharacter, maxHpFor, rankPowerOf, type Appearance, type CharacterState } from './character';
import { EconomySystem, type InventorySource } from './factionEconomy';
import { GuManager } from './guSystem';
import { InheritanceSystem, LORE_FACT } from './inheritance';
import { KillerMoveSystem } from './killerMove';
import { NpcSimulator, type NpcWorld } from './npcSimulation';
import { RefinementSystem } from './refinement';
import { Rng } from './rng';
import { landmark } from './terrain';
import { CaravanSchedule, Clock, ResourceField, REAL_SECONDS_PER_GAME_HOUR, WeatherSystem, WolfTide, wolfRoutePoint } from './worldEvents';
import { CLAN_DEFENDERS, FELLOW_STUDENTS, SPRING_YIELD_PER_DAY, STIPEND_GUARD, STIPEND_PERIOD_DAYS, STIPEND_STUDENT, registerMerchants, setupFactions, setupNpcs, setupResources, stockMerchants } from './worldSetup';

export const PLAYER_ID = 'player';

export interface NewGameOptions {
  seed: number;
  name: string;
  appearance: Appearance;
  aptitudeGrade: AptitudeGrade;
  aptitudePercent?: number;
}

export type LogKind = 'info' | 'cultivation' | 'combat' | 'world' | 'trade' | 'warning' | 'inheritance' | 'npc';

export interface LogEntry {
  day: number;
  hour: number;
  text: string;
  kind: LogKind;
}

export type ChapterStage = 'arrive' | 'firstGu' | 'academy' | 'cultivate' | 'tide' | 'rank2' | 'complete';

export interface ChapterState {
  stage: ChapterStage;
  ceremonyDone: boolean;
  starterGu: string | null;
  vitalSet: boolean;
  trainingHits: number;
  trainingDone: boolean;
  firstTrade: boolean;
  firstHunt: boolean;
  tideOutcome: 'pending' | 'repelled' | 'breached';
  rank2: boolean;
  complete: boolean;
}

export interface Objective {
  id: string;
  text: string;
  hint?: string;
  progress?: string;
  optional?: boolean;
}

/** Facts other characters may learn about the player. */
export const FACT_SAW_CLAIM = 'saw:player_claim_inheritance';
export const FACT_FEARS_GUARDIAN = 'fears:guardian';
export const FACT_TOLD_CLAN = 'told:clan_about_inheritance';

export interface StepMode {
  /** the player sits and washes the aperture wall */
  cultivate?: boolean;
  /** while cultivating, draw on carried primeval stones */
  useStones?: boolean;
  /** restore health */
  rest?: boolean;
}

/** Whether a character could take the inheritance unaided: strength, the door's secret, and the nerve. */
export function canTakeInheritance(c: CharacterState): boolean {
  return rankPowerOf(c.aperture) >= 1.5 && c.knownFacts.includes(LORE_FACT) && !c.knownFacts.includes(FACT_FEARS_GUARDIAN);
}

const MAX_LIVE_WOLVES = 5;
const GATE_VIEW_RANGE = 140;

function freshChapter(): ChapterState {
  return { stage: 'arrive', ceremonyDone: false, starterGu: null, vitalSet: false, trainingHits: 0, trainingDone: false, firstTrade: false, firstHunt: false, tideOutcome: 'pending', rank2: false, complete: false };
}

export class GameEngine implements InventorySource {
  seed: number;
  rng: Rng;
  readonly clock = new Clock();
  readonly weather = new WeatherSystem();
  readonly inv = new InventorySystem();
  readonly gu = new GuManager();
  readonly refinement = new RefinementSystem();
  readonly killer = new KillerMoveSystem();
  readonly economy: EconomySystem;
  readonly resources = new ResourceField();
  readonly wolves = new WolfTide();
  readonly inheritance = new InheritanceSystem();
  readonly caravan = new CaravanSchedule();
  readonly npcs = new NpcSimulator();
  readonly combat: CombatSystem;
  readonly characters = new Map<string, CharacterState>();
  player!: CharacterState;
  log: LogEntry[] = [];
  chapter: ChapterState = freshChapter();
  /** wild boars roaming the bamboo sea */
  wildBoars = 12;
  caravanLeaderVisible = false;
  /** the NPC the player is currently sparring with, or null */
  sparNpcId: string | null = null;
  /** problems found by the last conservation audit (empty = clean) */
  auditProblems: string[] = [];
  /** small counters that must survive a save for results to stay consistent */
  readonly meta: Record<string, number> = {};
  private readonly world: NpcWorld;
  /** real-time game hours accumulated since the last one-second simulation slice */
  private frameAcc = 0;

  constructor(seed = 20261208) {
    this.seed = seed;
    this.rng = new Rng(seed);
    this.economy = new EconomySystem(this.inv, this);
    this.combat = new CombatSystem(this.gu, (id) => this.character(id)?.aperture ?? null, this.rng, (c, killer) => this.onDeath(c, killer));
    this.combat.killerLaunchOf = (_npcId, moveId) => {
      const m = getKillerMove(moveId);
      return { name: m.name, guIds: m.guIds, costMul: m.costMul, windupSeconds: m.windupSeconds, wear: m.wear, effect: m.effect, powerMul: 1 };
    };
    this.world = {
      clock: this.clock,
      rng: this.rng,
      gu: this.gu,
      inv: this.inv,
      economy: this.economy,
      resources: this.resources,
      wolves: this.wolves,
      inheritance: this.inheritance,
      hunt: (npc, hours) => this.hunt(npc, hours),
      merchantFor: (npc) => this.merchantFor(npc),
      log: (text) => this.addLog(text, 'npc'),
    };
  }

  // ------------------------------------------------------------------ access

  character(id: string): CharacterState | undefined {
    return this.characters.get(id);
  }

  inventoryOf(characterId: string): Inventory | null {
    return this.characters.get(characterId)?.inventory ?? this.economy.factions.get(characterId.replace(/^faction:/, ''))?.inventory ?? null;
  }

  get playerFighter(): Combatant | undefined {
    return this.combat.get(PLAYER_ID);
  }

  get playerInCombat(): boolean {
    const f = this.playerFighter;
    return Boolean(f && this.combat.isInCombat(f));
  }

  addCharacter(init: Parameters<typeof createCharacter>[0]): CharacterState {
    const c = createCharacter(init);
    this.characters.set(c.id, c);
    return c;
  }

  addLog(text: string, kind: LogKind = 'info'): void {
    this.log.push({ day: this.clock.day, hour: this.clock.hour, text, kind });
    if (this.log.length > 600) this.log.shift();
  }

  maxEssence(ap: ApertureState): number {
    return maxEssence(ap);
  }

  // ------------------------------------------------------------------ new game

  newGame(opts: NewGameOptions): void {
    this.characters.clear();
    this.gu.restore({ instances: [], nextId: 1 });
    this.log = [];
    this.chapter = freshChapter();
    this.auditProblems = [];
    this.wolves.reset();
    this.inheritance.reset();
    this.refinement.reset();
    this.killer.reset();
    this.economy.factions.clear();
    this.economy.merchants.clear();
    for (const key of Object.keys(this.economy.demand)) delete this.economy.demand[key];
    this.resources.nodes = [];
    for (const k of Object.keys(this.meta)) delete this.meta[k];
    Object.assign(this.meta, { hourAcc: 0, washAcc: 0, waveAcc: 0, lastStipendDay: 1, nextBeastId: 1, alphaSpawned: 0, assaultHours: 0, ceremonyHeld: 0 });
    this.clock.day = 1;
    this.clock.hour = 17;
    this.wildBoars = 12;
    this.caravanLeaderVisible = false;
    this.sparNpcId = null;
    this.frameAcc = 0;

    setupFactions(this);
    registerMerchants(this);
    setupNpcs(this);
    stockMerchants(this);
    setupResources(this);
    // The wanderer knows where the fissure is — and wants never to face its guardian again. That is why
    // he sells the location instead of taking the inheritance himself.
    this.inheritance.discoverSite('loner_liu');
    this.characters.get('loner_liu')?.knownFacts.push(FACT_FEARS_GUARDIAN);
    // Fang Yuan, reborn with five hundred years of memory, already knows the Flower Wine Monk's story.
    this.characters.get('fangyuan')?.knownFacts.push(LORE_FACT);

    const gate = landmark('guyue_gate');
    this.player = this.addCharacter({
      id: PLAYER_ID,
      name: opts.name,
      isPlayer: true,
      factionId: 'guyue',
      role: '学子',
      age: 15,
      appearance: opts.appearance,
      personality: { ambition: 0.6, caution: 0.5, greed: 0.4, loyalty: 0.5, curiosity: 0.7 },
      aptitude: opts.aptitudeGrade,
      awakened: false,
      inventory: this.inv.create(PLAYER_ID, { [PRIMEVAL_STONE]: 4, healing_salve: 1 }),
      home: { x: gate.x, z: gate.z + 8 },
      loreNote: '原创玩家角色：尚未开窍的古月家年轻子弟。',
    });
    if (opts.aptitudePercent !== undefined) this.player.aperture.aptitudePercent = opts.aptitudePercent;
    this.player.pos = { x: gate.x, z: gate.z + 9 };

    this.combat.combatants.clear();
    this.combat.projectiles = [];
    this.combat.add({ id: PLAYER_ID, name: opts.name, team: 'player', hp: this.player.maxHp, x: this.player.pos.x, z: this.player.pos.z });

    for (const item of ['moon_orchid_petal', 'green_bamboo_wine', 'healing_salve', 'boar_meat']) this.economy.demand[item] = 1;
    this.weather.current = 'mist';
    this.weather.intensity = 0.55;
    this.weather.cloud = 0.55;
    this.addLog('暮春。你随族人登上青茅山，古月寨的灯火在山岚里亮起。今日是开窍大典。', 'world');
    this.refreshLod();
  }

  // ------------------------------------------------------------------ time

  /** Advance world time in half-hour steps. Cultivating, resting and drawing on stones are opt-in. */
  advanceHours(hours: number, mode: StepMode = {}): void {
    let left = hours;
    while (left > 1e-9 && this.player.alive) {
      const step = Math.min(0.5, left);
      left -= step;
      this.elapse(step, mode);
    }
    // Skipped time is still time: the body's keyed-up state after a blow fades while it passes.
    this.combat.time += hours * REAL_SECONDS_PER_GAME_HOUR;
    this.syncBodies();
  }

  /** Real-time frame update: combat first, then world time in one-second slices. */
  tickRealtime(dtSeconds: number): void {
    const dt = Math.min(0.1, Math.max(0, dtSeconds));
    if (!this.player.alive) return;
    this.combat.tick(dt);
    this.driveFighters(dt);
    this.processCombatEvents();
    this.frameAcc += dt / REAL_SECONDS_PER_GAME_HOUR;
    if (this.frameAcc >= 1 / REAL_SECONDS_PER_GAME_HOUR) {
      const hours = this.frameAcc;
      this.frameAcc = 0;
      this.refreshLod();
      this.elapse(hours, {});
    }
    this.syncBodies();
  }

  /** Move the world clock forward by `hours`, rolling the day when it fills up. */
  private elapse(hours: number, mode: StepMode): void {
    const before = this.clock.day;
    this.clock.advance(hours);
    this.inv.day = this.clock.day;
    this.inheritance.setClock(this.clock.day, this.clock.hour);
    this.step(hours, mode);
    if (this.clock.day !== before) this.dailyTick();
  }

  private step(hours: number, mode: StepMode): void {
    for (const c of this.characters.values()) if (c.alive) apertureTick(c.aperture, hours);

    const player = this.player;
    if (player.alive) {
      if (player.aperture.ruptured) {
        this.killPlayer('空窍承受不住十绝之力的冲刷，轰然胀裂。');
        return;
      }
      const fighter = this.playerFighter;
      if (mode.cultivate) this.autoCultivate(hours, Boolean(mode.useStones));
      if (mode.rest && fighter && !this.combat.isInCombat(fighter)) fighter.hp = Math.min(fighter.maxHp, fighter.hp + fighter.maxHp * 0.25 * hours);
    }

    for (const npc of this.characters.values()) {
      if (npc.isPlayer || !npc.alive) continue;
      if (npc.id === 'caravan_leader' && !this.caravanLeaderVisible) continue;
      this.npcs.run(npc, this.world, hours);
    }

    this.meta.hourAcc = (this.meta.hourAcc ?? 0) + hours;
    while (this.meta.hourAcc >= 1) {
      this.meta.hourAcc -= 1;
      this.hourly();
    }
    if (this.wolves.active && this.playerNearGate()) {
      this.meta.waveAcc = (this.meta.waveAcc ?? 0) + hours;
      if (this.meta.waveAcc >= 0.3) {
        this.meta.waveAcc = 0;
        this.spawnWolfWave();
      }
    }
  }

  /** One wall wash every quarter hour while essence allows; stones are drawn on when asked for. */
  private autoCultivate(hours: number, useStones: boolean): void {
    const ap = this.player.aperture;
    if (!ap.awakened) return;
    this.meta.washAcc = (this.meta.washAcc ?? 0) + hours;
    while (this.meta.washAcc >= 0.25) {
      this.meta.washAcc -= 0.25;
      if (ap.wallProgress >= 100) break;
      if (useStones && ap.essence < maxEssence(ap) * 0.3 && this.inv.remove(this.player.inventory, PRIMEVAL_STONE, 1, '打坐时汲取元石')) {
        ap.totalStonesAbsorbed += 1;
        addEssence(ap, 12);
      }
      if (ap.essence < WASH_COST) break;
      nourishWall(ap);
    }
  }

  private playerNearGate(): boolean {
    const gate = landmark('guyue_gate');
    return Math.hypot(this.player.pos.x - gate.x, this.player.pos.z - gate.z) < GATE_VIEW_RANGE;
  }

  /** The clan's awakening ceremony. It is held on the first evening whether or not the player attends. */
  awakenFellowStudents(): void {
    if (this.meta.ceremonyHeld) return;
    this.meta.ceremonyHeld = 1;
    for (const fellow of FELLOW_STUDENTS) {
      const npc = this.characters.get(fellow.id);
      if (!npc?.alive) continue;
      awakenAperture(npc.aperture, npc.aperture.aptitudeGrade);
      npc.aperture.essence = maxEssence(npc.aperture) * 0.4;
      npc.maxHp = maxHpFor(npc.aperture);
      const inst = this.gu.spawn(fellow.gu, npc.id, 'storage', '族学发给的入门蛊虫');
      if (inst) {
        inst.refinedProgress = 100;
        npc.hotbar = [inst.instanceId];
      }
      if (npc.visible) {
        const f = this.ensureFighter(npc.id);
        if (f) {
          f.isGuMaster = true;
          f.maxHp = npc.maxHp;
          f.hp = f.maxHp;
          f.rankPower = rankPowerOf(npc.aperture);
        }
      }
    }
    if (!this.player.aperture.awakened) this.addLog('开窍大典在广场举行。希望蛊没入族中少年们的眉心——你不在其中。', 'world');
  }

  private hourly(): void {
    if (!this.meta.ceremonyHeld && (this.clock.day > 1 || this.clock.hour >= 19)) this.awakenFellowStudents();
    const defenders = CLAN_DEFENDERS.filter((id) => this.characters.get(id)?.alive).length;
    const note = this.wolves.tick(this.clock.day, this.clock.hour, defenders);
    if (note) this.addLog(note, 'world');

    if (this.wolves.active) {
      this.meta.assaultHours = (this.meta.assaultHours ?? 0) + 1;
      if (!this.meta.alphaSpawned && this.meta.assaultHours >= 2) {
        this.meta.alphaSpawned = 1;
        this.spawnAlpha();
      }
    }
    if (this.wolves.phase === 'repelled' || this.wolves.phase === 'breached') {
      this.despawnWolves();
      this.settleTide();
    }

    const here = this.caravan.isHere(this.clock.day);
    if (here !== this.caravanLeaderVisible) {
      this.caravanLeaderVisible = here;
      const leader = this.characters.get('caravan_leader');
      if (leader) {
        const plaza = landmark('plaza');
        leader.pos = { x: plaza.x + 8, z: plaza.z + 6 };
        leader.home = { ...leader.pos };
      }
      this.addLog(here ? '蛤蟆商队进了寨，在广场东侧支起货担。' : '蛤蟆商队收起货担，下山去了。', 'world');
      if (here) this.caravanRestock();
    }
  }

  // ------------------------------------------------------------------ daily

  private dailyTick(): void {
    const day = this.clock.day;
    this.weather.rollNext(this.rng);

    const starved = this.gu.dailyTick();
    for (const id of starved) {
      const inst = this.gu.get(id);
      if (!inst) continue;
      const owner = inst.ownerId === PLAYER_ID ? '你的' : `${this.character(inst.ownerId ?? '')?.name ?? '某人的'}`;
      this.addLog(`${owner}${getGu(inst.definitionId).name}久无食料，死了。`, inst.ownerId === PLAYER_ID ? 'warning' : 'npc');
    }
    this.resources.dailyTick();
    this.wildBoars = Math.min(14, this.wildBoars + 1);

    this.clanEconomyDay(day);
    this.villageSupplyRun();
    this.brewWine();
    this.driftDemand();

    // A seeker can only take the inheritance with the strength to face the guardian and the knowledge
    // to open the door. Someone who has found the fissure may work the door's secret out over time.
    const cast = [...this.characters.values()].filter((c) => !c.isPlayer && c.alive);
    for (const npc of cast) {
      if (this.inheritance.knowsSite(npc.id) && !npc.knownFacts.includes(LORE_FACT) && this.rng.chance(0.08 * npc.personality.curiosity)) {
        npc.knownFacts.push(LORE_FACT);
      }
    }
    const claimed = this.inheritance.competitorTick(
      cast.map((c) => ({ id: c.id, ambition: c.personality.ambition, capable: canTakeInheritance(c) })),
    );
    if (claimed) this.npcClaimsInheritance(claimed);

    // Fang Yuan goes after the inheritance on his own initiative, as the source material has it.
    const fangyuan = this.characters.get('fangyuan');
    if (fangyuan?.alive && !this.inheritance.isClaimed()) {
      if (day >= 4 && this.inheritance.hearRumor(fangyuan.id)) this.addLog('方源近日常独自往竹海去。', 'npc');
      if (day >= 9) this.inheritance.discoverSite(fangyuan.id);
    }
    this.spreadRumors();
    this.clanHearsReports();

    if (this.wolves.phase === 'gathering') this.economy.setDemand('healing_salve', 1.3);
    this.economy.adjustAlarm('guyue', -12);
    this.applyCriminalMode();
    this.addLog(`第 ${day} 日。天气：${this.weather.label()}。`, 'world');
  }

  /** The spring yields stones; every stipend day the clan pays its awakened members. */
  private clanEconomyDay(day: number): void {
    const clan = this.economy.faction('guyue');
    this.inv.add(clan.inventory, PRIMEVAL_STONE, SPRING_YIELD_PER_DAY, '灵泉凝结元石');
    if (day - (this.meta.lastStipendDay ?? 1) >= STIPEND_PERIOD_DAYS) {
      this.meta.lastStipendDay = day;
      for (const c of this.characters.values()) {
        if (!c.alive || c.factionId !== 'guyue' || !c.aperture.awakened || c.id === 'clan_leader' || c.id === 'academy_elder') continue;
        const amount = c.role === '守卫' ? STIPEND_GUARD : STIPEND_STUDENT;
        if (this.inv.transfer(clan.inventory, c.inventory, PRIMEVAL_STONE, amount, '族中例钱')) {
          if (c.isPlayer) this.addLog(`领到族中例钱 ${amount} 块元石。`, 'trade');
        } else if (c.isPlayer) {
          this.addLog('族库元石告罄，这一旬的例钱发不出来了。', 'warning');
        }
      }
    }
    for (const item of ['moon_orchid_petal', 'boar_meat', 'green_bamboo_wine', 'healing_salve']) this.economy.restock('shopkeeper', 'guyue', item, 6);
  }

  /** Villagers cut bamboo greens and bring them up; the shops pay for what they take. */
  private villageSupplyRun(): void {
    const village = this.economy.faction('villager');
    const square = landmark('villageSquare');
    for (const node of this.resources.nodes) {
      if (node.itemId !== 'bamboo_leaf' || Math.hypot(node.x - square.x, node.z - square.z) > 70) continue;
      const got = this.resources.harvest(node.id, 4, this.clock.hour);
      if (got > 0) this.inv.add(village.inventory, node.itemId, got, '村人割竹叶');
    }
    for (const itemId of ['bamboo_leaf', 'bamboo_sap']) {
      for (const merchantId of ['shopkeeper', 'winemaker']) {
        const merchant = this.characters.get(merchantId);
        if (!merchant?.alive) continue;
        const cap = this.economy.merchantOf(merchantId)?.stock[itemId] ?? 0;
        const room = Math.min(cap - this.inv.count(merchant.inventory, itemId), this.inv.count(village.inventory, itemId), 6);
        if (room <= 0) continue;
        const cost = room * Math.ceil(getItem(itemId).basePrice * 0.5);
        if (this.inv.count(merchant.inventory, PRIMEVAL_STONE) < cost) continue;
        this.inv.transfer(village.inventory, merchant.inventory, itemId, room, '村人送货');
        this.inv.transfer(merchant.inventory, village.inventory, PRIMEVAL_STONE, cost, '付村人货款');
      }
    }
  }

  /** Two measures of bamboo leaves ferment into two jugs of green bamboo wine. */
  private brewWine(): void {
    const wm = this.characters.get('winemaker');
    if (!wm?.alive) return;
    const batches = Math.min(2, Math.floor(this.inv.count(wm.inventory, 'bamboo_leaf') / 2), Math.max(0, 20 - this.inv.count(wm.inventory, 'green_bamboo_wine')));
    if (batches <= 0) return;
    this.inv.remove(wm.inventory, 'bamboo_leaf', batches * 2, '酿酒');
    this.inv.add(wm.inventory, 'green_bamboo_wine', batches * 2, '酿成青竹酒');
  }

  /** Demand drifts a little each day; events nudge it further. */
  private driftDemand(): void {
    for (const itemId of ['moon_orchid_petal', 'green_bamboo_wine', 'healing_salve']) {
      const next = (this.economy.demand[itemId] ?? 1) * this.rng.range(0.94, 1.06);
      this.economy.setDemand(itemId, Math.min(1.5, Math.max(0.7, next)));
    }
  }

  /** The caravan lays in goods from beyond the mountain, banks its takings and sells to the clan. */
  private caravanRestock(): void {
    const leader = this.characters.get('caravan_leader');
    const profile = this.economy.merchantOf('caravan_leader');
    if (!leader || !profile) return;
    for (const [itemId, cap] of Object.entries(profile.stock)) {
      const have = this.inv.count(leader.inventory, itemId);
      if (have < cap) this.inv.add(leader.inventory, itemId, cap - have, '自外地贩运入');
    }
    for (const guId of Object.keys(profile.liveGu)) {
      if (!this.gu.ownedBy(leader.id).some((g) => g.definitionId === guId && g.alive)) {
        const inst = this.gu.spawn(guId, leader.id, 'shop', '蛤蟆商队自外地贩来');
        if (inst) inst.satiety = 90;
      }
    }
    const stones = this.inv.count(leader.inventory, PRIMEVAL_STONE);
    if (stones > 400) this.inv.transfer(leader.inventory, this.economy.faction('caravan').inventory, PRIMEVAL_STONE, stones - 400, '商队存银');

    const clan = this.economy.faction('guyue');
    const trader = { isPlayer: false, factionId: 'guyue' };
    for (const itemId of ['fine_jade', 'four_flavor_wine']) {
      const quote = this.economy.buyPrice(itemId, leader.id, trader);
      const affordable = this.inv.count(clan.inventory, PRIMEVAL_STONE) > 160;
      if (this.inv.count(clan.inventory, itemId) < 2 && quote.stock > 0 && affordable) {
        if (this.inv.transfer(clan.inventory, leader.inventory, PRIMEVAL_STONE, quote.unit, '族库购入稀货')) {
          this.inv.transfer(leader.inventory, clan.inventory, itemId, 1, '族库购入稀货');
        }
      }
    }
  }

  // ------------------------------------------------------------------ information

  /** Characters within `radius` metres learn a fact and remember why. Returns their ids. */
  witness(fact: string, x: number, z: number, radius: number, memory: string): string[] {
    const seen: string[] = [];
    for (const c of this.characters.values()) {
      if (c.isPlayer || !c.alive) continue;
      if (Math.hypot(c.pos.x - x, c.pos.z - z) > radius) continue;
      if (!c.knownFacts.includes(fact)) c.knownFacts.push(fact);
      c.memory.push({ day: this.clock.day, text: memory });
      if (c.memory.length > 40) c.memory.shift();
      seen.push(c.id);
    }
    return seen;
  }

  knows(characterId: string, fact: string): boolean {
    return this.character(characterId)?.knownFacts.includes(fact) ?? false;
  }

  /** Tales pass between characters who share a place. Loose tongues spread faster than careful ones. */
  private spreadRumors(): void {
    const cast = [...this.characters.values()].filter((c) => !c.isPlayer && c.alive);
    for (const teller of cast) {
      const loose = 1 - teller.personality.caution;
      for (const listener of cast) {
        if (listener === teller || Math.hypot(listener.pos.x - teller.pos.x, listener.pos.z - teller.pos.z) > 16) continue;
        const sameClan = listener.factionId === teller.factionId;
        if (sameClan && this.inheritance.knowsSite(teller.id) && this.rng.chance(loose * 0.08)) this.inheritance.discoverSite(listener.id);
        else if (this.inheritance.knowsRumor(teller.id) && this.rng.chance(loose * 0.35)) this.inheritance.hearRumor(listener.id);
      }
    }
  }

  /** Loyal witnesses of a hidden inheritance theft may tell the clan. */
  private clanHearsReports(): void {
    const state = this.inheritance.state;
    if (state.claimedBy !== PLAYER_ID || state.reportedToClan) return;
    for (const c of this.characters.values()) {
      if (c.isPlayer || !c.alive || c.factionId !== 'guyue' || c.personality.loyalty < 0.6 || !c.knownFacts.includes(FACT_SAW_CLAIM)) continue;
      c.knownFacts = c.knownFacts.filter((f) => f !== FACT_SAW_CLAIM).concat(FACT_TOLD_CLAN);
      c.memory.push({ day: this.clock.day, text: '向族里说起你私取遗藏的事。' });
      this.economy.adjustReputation('guyue', -15);
      this.economy.adjustAlarm('guyue', 20);
      this.addLog(`${c.name}把你在山缝取藏的事说到了族里。族人看你的眼神变了。`, 'warning');
      this.applyCriminalMode();
      return;
    }
  }

  /** Violence has consequences only for those who saw it. */
  private onNpcSlainByPlayer(npc: CharacterState, where: Vec2): void {
    const seen = this.witness(`saw:player_kill:${npc.id}`, where.x, where.z, 35, `亲眼见你对${npc.name}下杀手。`);
    if (seen.length === 0) {
      this.addLog(`四下无人。${npc.name}倒在了山野里。`, 'warning');
      return;
    }
    this.addLog(`${seen.map((id) => this.character(id)?.name).join('、')}看见了这一幕。`, 'warning');
    if (npc.factionId === 'guyue') {
      this.economy.adjustReputation('guyue', -30);
      this.economy.adjustAlarm('guyue', 45);
    } else if (npc.factionId !== 'none') {
      this.economy.adjustReputation(npc.factionId, -25);
    }
    for (const id of seen) {
      const c = this.character(id);
      if (!c) continue;
      c.relations[PLAYER_ID] = Math.min(-60, (c.relations[PLAYER_ID] ?? 0) - 60);
      if (c.role !== '守卫') c.action = { type: 'flee', startedDay: this.clock.day, hoursLeft: 3, reason: `目睹你杀了${npc.name}，惊恐逃开`, targetPos: { x: c.home.x, z: c.home.z } };
    }
    this.applyCriminalMode();
  }

  /** While the clan is alarmed its guards treat the player as an enemy. */
  applyCriminalMode(): void {
    const alarmed = this.economy.faction('guyue').alarm >= 30;
    for (const id of CLAN_DEFENDERS) {
      const f = this.combat.get(id);
      if (f) {
        f.team = alarmed ? 'hostile' : 'clan';
        if (alarmed) f.targetId = PLAYER_ID;
      }
    }
  }

  // ------------------------------------------------------------------ NPC bodies

  private brainFor(npc: CharacterState): NpcBrain {
    const owned = this.gu.refinedOf(npc.id);
    const ranged = owned.some((g) => getGu(g.definitionId).range === 'ranged');
    return {
      aggression: npc.personality.ambition,
      preferredRange: ranged ? 11 : 1.4,
      guIds: owned.map((g) => g.instanceId),
      killerIds: this.killer.knownOf(npc.id).map((k) => k.id),
      reaction: 0.15 + npc.personality.caution * 0.3,
    };
  }

  /** Give an NPC a body that can walk, fight, be hit and be talked to. */
  ensureFighter(npcId: string): Combatant | undefined {
    const npc = this.characters.get(npcId);
    if (!npc || !npc.alive) return undefined;
    const existing = this.combat.get(npcId);
    if (existing) {
      existing.brain = this.brainFor(npc);
      return existing;
    }
    return this.combat.add({
      id: npcId,
      name: npc.name,
      team: npc.factionId === 'guyue' ? 'clan' : 'wild',
      isGuMaster: npc.aperture.awakened,
      rankPower: rankPowerOf(npc.aperture),
      hp: Math.max(1, npc.hp),
      x: npc.pos.x,
      z: npc.pos.z,
      baseSpeed: npc.aperture.awakened ? 4.0 : 2.6,
      meleeDamage: npc.aperture.awakened ? 10 : 4,
      brain: this.brainFor(npc),
    });
  }

  /** Nearby NPCs are simulated and drawn at full detail; distant ones only tick once an hour. */
  updateDetail(): void {
    this.refreshLod();
  }

  private refreshLod(): void {
    const p = this.player.pos;
    for (const npc of this.characters.values()) {
      if (npc.isPlayer || !npc.alive) {
        if (!npc.isPlayer) npc.visible = false;
        continue;
      }
      const present = npc.id !== 'caravan_leader' || this.caravanLeaderVisible;
      const near = present && Math.hypot(npc.pos.x - p.x, npc.pos.z - p.z) < 85;
      npc.lod = near ? 'high' : 'low';
      npc.visible = near;
      if (near) this.ensureFighter(npc.id);
      else if (this.combat.get(npc.id)) this.combat.remove(npc.id);
    }
  }

  /** Fighters fight; everyone else walks toward where their current action wants them. */
  private driveFighters(dt: number): void {
    for (const npc of this.characters.values()) {
      if (npc.isPlayer || !npc.alive || npc.lod !== 'high') continue;
      const f = this.combat.get(npc.id);
      if (!f) continue;
      const threat = this.combat.targetOf(f) ?? this.combat.findTarget(f);
      if (threat) {
        this.combat.npcCombatStep(f, dt);
      } else if (npc.action.targetPos && f.state === 'idle') {
        const dx = npc.action.targetPos.x - f.x;
        const dz = npc.action.targetPos.z - f.z;
        if (dx * dx + dz * dz > 1.2) this.combat.move(npc.id, dx, dz, dt);
      }
    }
    for (const c of this.combat.combatants.values()) {
      if (c.alive && c.isBeast) this.combat.npcCombatStep(c, dt);
    }
  }

  /** Copy the fighters' ground truth back onto the characters and the tide/guardian records. */
  private syncBodies(): void {
    for (const c of this.characters.values()) {
      const f = this.combat.get(c.id);
      if (!f) continue;
      c.pos.x = f.x;
      c.pos.z = f.z;
      c.facing = f.facing;
      c.hp = f.hp;
    }
    const alpha = this.combat.get('alpha');
    if (alpha && alpha.alive) this.wolves.alphaHp = alpha.hp;
    const guardian = this.combat.get('guardian');
    if (guardian && guardian.alive) this.inheritance.state.guardianHp = guardian.hp;
  }

  // ------------------------------------------------------------------ world services for NPCs

  /** Off-screen hunting draws on the shared boar population. */
  hunt(npc: CharacterState, hours: number): { meat: number; tusks: number; hurt: boolean } {
    const risk = 1 - npc.personality.caution;
    if (this.wildBoars <= 0 || !this.rng.chance(0.3 * hours)) {
      return { meat: 0, tusks: 0, hurt: this.wildBoars > 0 && this.rng.chance(0.04 * risk) };
    }
    this.wildBoars -= 1;
    return { meat: 2, tusks: this.rng.chance(0.6) ? 1 : 0, hurt: this.rng.chance(0.08 * risk) };
  }

  merchantFor(npc: CharacterState): string | null {
    if (npc.factionId === 'villager') return 'farmer';
    if (npc.factionId === 'guyue') return 'shopkeeper';
    return null;
  }

  npcWorld(): NpcWorld {
    return this.world;
  }

  // ------------------------------------------------------------------ beasts

  spawnBoar(x: number, z: number): Combatant {
    this.wildBoars = Math.max(0, this.wildBoars - 1);
    return this.combat.add({ id: `boar_${this.meta.nextBeastId++}`, name: '林间野猪', team: 'wild', isBeast: true, rankPower: 0.6, hp: 90, x, z, baseSpeed: 5.2, meleeDamage: 14, attackRange: 1.9, aggroRange: 9, radius: 0.6, height: 1.1, staggerResist: 0.2, attackWindup: 0.45, attackRecovery: 0.5 });
  }

  /** The old boar asleep in the fissure. Its wounds persist with the inheritance state. */
  spawnGuardian(): Combatant {
    const existing = this.combat.get('guardian');
    if (existing) return existing;
    const l = landmark('fissure');
    return this.combat.add({ id: 'guardian', name: '裂牙老豕', team: 'wild', isBeast: true, rankPower: 1.5, hp: this.inheritance.state.guardianHp || 1, x: l.x + 2, z: l.z, baseSpeed: 4.6, meleeDamage: 30, attackRange: 2.2, aggroRange: 7, radius: 0.95, height: 1.6, staggerResist: 0.5, attackWindup: 0.5, attackRecovery: 0.6 });
  }

  spawnWolfWave(): void {
    if (!this.wolves.active) return;
    let live = 0;
    for (const c of this.combat.combatants.values()) if (c.alive && c.id.startsWith('wolf_')) live += 1;
    const pack = this.wolves.state.wolves;
    if (live >= MAX_LIVE_WOLVES || pack <= 0) return;
    const count = Math.min(2, MAX_LIVE_WOLVES - live, Math.max(1, Math.ceil(pack / 14)));
    for (let i = 0; i < count; i++) this.spawnWolf();
  }

  spawnWolf(): Combatant {
    const approach = wolfRoutePoint(0.9);
    return this.combat.add({
      id: `wolf_${this.meta.nextBeastId++}`,
      name: '雷纹狼',
      team: 'beast',
      isBeast: true,
      rankPower: 1.1,
      hp: 120,
      x: approach.x + this.rng.range(-4, 4),
      z: approach.z + this.rng.range(-2, 3),
      baseSpeed: 6.6,
      meleeDamage: 18,
      attackRange: 2.0,
      aggroRange: 34,
      radius: 0.5,
      height: 1.2,
      staggerResist: 0.15,
      attackWindup: 0.38,
      attackRecovery: 0.45,
    });
  }

  spawnAlpha(): Combatant {
    const approach = wolfRoutePoint(0.9);
    this.addLog('狼王到了。它比其余的狼高出一倍，皮毛下滚着电光。', 'combat');
    return this.combat.add({ id: 'alpha', name: '雷纹狼王', team: 'beast', isBeast: true, rankPower: 2.3, hp: this.wolves.alphaHp, x: approach.x, z: approach.z + 4, baseSpeed: 5.6, meleeDamage: 44, attackRange: 2.6, aggroRange: 40, radius: 0.85, height: 1.7, staggerResist: 0.7, attackWindup: 0.55, attackRecovery: 0.7 });
  }

  private despawnWolves(): void {
    for (const c of [...this.combat.combatants.values()]) {
      if (c.id.startsWith('wolf_') || c.id === 'alpha') this.combat.remove(c.id);
    }
  }

  private settleTide(): void {
    if (this.chapter.tideOutcome !== 'pending') return;
    const s = this.wolves.state;
    const repelled = this.wolves.phase === 'repelled';
    const clan = this.economy.faction('guyue');
    this.chapter.tideOutcome = repelled ? 'repelled' : 'breached';
    if (repelled) {
      const stones = Math.min(60, Math.round(10 + s.playerContrib));
      this.economy.adjustReputation('guyue', Math.min(35, 8 + s.playerContrib * 0.5));
      this.inv.transfer(clan.inventory, this.player.inventory, PRIMEVAL_STONE, stones, '御敌有功，族中赏石');
      this.addLog(`狼潮退去。你在此役中斩狼 ${s.playerKills} 头，族里赏下 ${stones} 块元石。`, 'world');
    } else {
      const lost = Math.floor(this.inv.count(clan.inventory, PRIMEVAL_STONE) * 0.4);
      this.inv.remove(clan.inventory, PRIMEVAL_STONE, lost, '狼群破寨，族库被劫掠');
      if (s.playerKills > 0) this.economy.adjustReputation('guyue', Math.min(20, s.playerContrib * 0.4));
      this.addLog(`寨门破了。狼群在寨中横行了一夜，族库损失元石 ${lost} 块。`, 'warning');
    }
    s.rewardsGranted = true;
    this.refreshStage();
  }

  // ------------------------------------------------------------------ deaths

  private onDeath(c: Combatant, killerId: string | null): void {
    const byPlayer = killerId === PLAYER_ID;
    if (c.id === PLAYER_ID) {
      this.killPlayer('你伤重不支，倒在了青茅山上');
      return;
    }
    const npc = this.characters.get(c.id);
    if (npc) {
      npc.alive = false;
      npc.hp = 0;
      npc.visible = false;
      this.combat.remove(c.id);
      this.addLog(`${npc.name}死了。`, byPlayer ? 'warning' : 'world');
      if (byPlayer) this.onNpcSlainByPlayer(npc, { x: c.x, z: c.z });
      return;
    }
    if (c.id === 'alpha') {
      this.wolves.alphaSlainBy(byPlayer);
      if (byPlayer) this.award('wolf_fang', 3, '取下狼王的獠牙');
    } else if (c.id.startsWith('wolf_')) {
      this.wolves.wolfSlainBy(killerId ?? '', byPlayer);
      if (byPlayer && this.rng.chance(0.75)) this.award('wolf_fang', 1, '拾得狼牙');
    } else if (c.id.startsWith('boar_')) {
      if (!byPlayer) return;
      this.award('boar_meat', 3, '野猪肉');
      if (this.rng.chance(0.8)) this.award('boar_tusk', 1, '獠牙');
      if (!this.chapter.firstHunt) {
        this.chapter.firstHunt = true;
        this.addLog('第一次独自猎杀野兽。血腥气沾在袖口，久久不散。', 'world');
      }
    } else if (c.id === 'guardian') {
      this.inheritance.damageGuardian(1e9);
      this.addLog('裂牙老豕轰然倒地，山缝前的路通了。', 'inheritance');
    } else if (c.id.startsWith('puppet_')) {
      this.addLog('草傀蛊散成一堆干草。', 'info');
    }
  }

  killPlayer(reason: string): void {
    if (!this.player.alive) return;
    this.player.alive = false;
    this.player.hp = 0;
    const f = this.playerFighter;
    if (f) {
      f.hp = 0;
      f.alive = false;
      f.state = 'dead';
      f.pending = null;
    }
    this.addLog(`${reason}。（可读取存档重来）`, 'warning');
  }

  /** Rebuild the player's body after a save is loaded. */
  respawnPlayerFighter(hp: number, x: number, z: number): void {
    this.combat.combatants.delete(PLAYER_ID);
    const f = this.combat.add({ id: PLAYER_ID, name: this.player.name, team: 'player', isGuMaster: this.player.aperture.awakened, rankPower: rankPowerOf(this.player.aperture), hp: 1, x, z });
    f.maxHp = this.player.maxHp;
    f.hp = Math.max(1, Math.min(hp, f.maxHp));
  }

  private award(itemId: string, qty: number, reason: string): void {
    this.inv.add(this.player.inventory, itemId, qty, reason);
  }

  // ------------------------------------------------------------------ combat events

  private processCombatEvents(): void {
    for (const ev of this.combat.drainEvents()) this.handleCombatEvent(ev);
  }

  private handleCombatEvent(ev: CombatEvent): void {
    switch (ev.type) {
      case 'hit':
        if (ev.source !== PLAYER_ID) break;
        if (ev.target.startsWith('puppet_')) {
          this.chapter.trainingHits += 1;
          if (!this.chapter.trainingDone && this.chapter.trainingHits >= 5) {
            this.chapter.trainingDone = true;
            this.addLog('家老点了点头：「月刃已成。往后蛊食、元石，都要自己筹措了。」', 'cultivation');
            this.refreshStage();
          }
        }
        if (ev.target.startsWith('boar_') || ev.target === 'guardian') {
          const beast = this.combat.get(ev.target);
          if (beast && beast.team === 'wild') {
            beast.team = 'beast';
            beast.targetId = PLAYER_ID;
          }
        }
        break;
      case 'stoneDone':
        if (ev.source === PLAYER_ID && this.inv.remove(this.player.inventory, PRIMEVAL_STONE, 1, '握石汲取真元')) {
          if (addEssence(this.player.aperture, 12) > 0) this.player.aperture.totalStonesAbsorbed += 1;
          else this.inv.add(this.player.inventory, PRIMEVAL_STONE, 1, '空窍已满，元石收回');
        }
        break;
      case 'killerInterrupt':
        if (ev.target === PLAYER_ID) this.addLog('杀招被打断，真元逆冲，经脉一阵刺痛。', 'combat');
        break;
      default:
        break;
    }
  }

  // ------------------------------------------------------------------ inheritance

  npcClaimsInheritance(npcId: string): void {
    const npc = this.characters.get(npcId);
    if (!npc) return;
    // By the time a capable seeker's search completes, the door is open and the guardian dealt with.
    this.inheritance.state.doorOpen = true;
    this.inheritance.damageGuardian(1e9);
    const result = this.inheritance.claim(npcId, this.gu, npc.inventory, this.inv, this.clock.day);
    if (!result.ok) return;
    this.addLog(`${npc.name}寻到了花酒行者遗藏，把里面的东西取了个干净。`, 'inheritance');
    this.witness(`knows:${npcId}_has_inheritance`, npc.pos.x, npc.pos.z, 25, `得知${npc.name}得了花酒行者的遗藏。`);
  }

  // ------------------------------------------------------------------ audit, objectives, stage

  /** Conservation audit over every character and faction inventory plus merchant price pairs. */
  auditAll(): string[] {
    const problems: string[] = [];
    for (const c of this.characters.values()) problems.push(...this.inv.verify(c.inventory));
    problems.push(...this.economy.audit());
    return problems;
  }

  objectives(): Objective[] {
    const c = this.chapter;
    const list: Objective[] = [];
    if (!c.ceremonyDone) return [{ id: 'ceremony', text: '入寨参加开窍大典', hint: '寨中广场，学堂家老主持' }];
    if (!c.starterGu) return [{ id: 'firstGu', text: '随家老往蛊室领取第一只蛊虫', hint: '蛊室在寨西北' }];
    const starter = this.gu.get(c.starterGu);
    if (starter?.alive && starter.refinedProgress < 100) list.push({ id: 'refine', text: '打坐温养，炼化蛊虫', progress: `${starter.refinedProgress.toFixed(0)}%` });
    if (!c.vitalSet) list.push({ id: 'vital', text: '把炼化完成的蛊虫定为本命蛊', optional: true });
    if (!c.trainingDone) list.push({ id: 'training', text: '在学堂用月刃击中草傀蛊', progress: `${Math.min(5, c.trainingHits)}/5`, hint: '攻击类蛊虫方能打靶' });
    if (this.player.aperture.awakened && stageIndex(this.player.aperture) < 1) list.push({ id: 'middle', text: '修行至一转中阶', hint: '打坐冲刷窍壁；窍壁充盈后方可突破' });
    if (!c.firstTrade) list.push({ id: 'trade', text: '去交易处或酒铺做一笔买卖', optional: true });
    if (!this.inheritance.isClaimed()) list.push({ id: 'inheritance', text: '山野间流传着花酒行者的旧事', optional: true, hint: '问问酿酒的、打猎的，或伏地倾听' });
    if (c.tideOutcome === 'pending') list.push({ id: 'tide', text: `第 ${this.wolves.startDay} 日狼潮将至`, hint: '备好伤药与蛊食；寨门需要人手' });
    if (!c.rank2) list.push({ id: 'rank2', text: '突破二转', hint: '一转巅峰后窍壁充盈、真元过半，另需五块元石支撑冲转' });
    return list;
  }

  /** Derive the chapter stage from what has actually happened. */
  refreshStage(): void {
    const c = this.chapter;
    if (c.rank2) c.stage = 'complete';
    else if (c.tideOutcome !== 'pending') c.stage = 'rank2';
    else if (this.wolves.phase !== 'dormant' || this.clock.day >= this.wolves.startDay - 2) c.stage = 'tide';
    else if (c.trainingDone) c.stage = 'cultivate';
    else if (c.starterGu) c.stage = 'academy';
    else if (c.ceremonyDone) c.stage = 'firstGu';
    else c.stage = 'arrive';
    c.complete = c.rank2 && c.tideOutcome !== 'pending';
  }
}
