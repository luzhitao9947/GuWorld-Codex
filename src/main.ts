// src/main.ts
// Entry point for Project Gu World (《蛊界：逆命》 — Qingmao Mountain 3D vertical-slice prototype).
// Wires the deterministic simulation engine (`GameEngine`) to the Three.js PBR world (`WorldScene`),
// procedural audio (`SoundEngine`), third-person controls, contextual interaction, autosave, and UI.

import './ui/styles.css';
import { getGu } from './data/guDefinitions';
import { getItem, PRIMEVAL_STONE } from './data/items';
import { getKillerMove } from './data/killerMoves';
import type { AptitudeGrade } from './data/types';
import { absorbStones } from './engine/aperture';
import type { Appearance } from './engine/character';
import { canStrike, dist2 } from './engine/combat';
import { GameEngine, PLAYER_ID } from './engine/gameEngine';
import * as act from './engine/playerActions';
import { engineFromSave, saveToString } from './engine/saveSystem';
import { LANDMARKS, heightAt, walkSurfaceAt, landmark } from './engine/terrain';
import { SoundEngine } from './render/audio';
import { artPerformance } from './render/artPerformance';
import { watchSpeaker } from './render/gateWatch';
import { WorldScene } from './render/worldScene';
import { scheduleInkMapPrime } from './ui/inkMap';
import { MoonAim } from './ui/moonAim';
import { UiController, type InteractPrompt, type PanelTab } from './ui/uiController';

/** The hour the title picture is lit by: late afternoon, sun low in the south-west behind the village gate. */
const TITLE_HOUR = 17.45;

type Orbit = Pick<WorldScene, 'camYaw' | 'camPitch' | 'camDist'>;
// Keep the normal new-player framing below the 12.5 m wheel cap.
const NEW_GAME_ORBIT: Readonly<Orbit> = { camYaw: 0, camPitch: 0.34, camDist: 6.2 };

const SAVE_KEY = 'guworld_save_v1';

class GuWorldApp {
  engine = new GameEngine(20261208);
  readonly world: WorldScene;
  readonly sound = new SoundEngine();
  readonly ui: UiController;

  // Input state
  private readonly keys = new Set<string>();
  private rmbDown = false;
  private readonly moonAim = new MoonAim();
  private lastMouseX = 0;
  private lastMouseY = 0;
  private lockTargetId: string | null = null;
  private selectedKillerId: string | null = null;
  private hitstopTimer = 0;
  /** Debug harness: while held, the frame loop neither simulates nor draws; `step` advances the game exactly. */
  private debugHold = false;
  /** Debug harness: a movement vector standing in for held movement keys. */
  private debugMove: { x: number; z: number } | null = null;
  private autosaveAcc = 0;
  private titleOrbit = 0;
  private orbitBeforeTitle: Orbit | null = null;
  private currentPrompt: InteractPrompt | null = null;
  private lastTime = performance.now();

  constructor() {
    const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
    const uiRoot = document.getElementById('ui-root') as HTMLElement;
    this.world = new WorldScene(canvas);

    // Boot a default world immediately so the title screen floats over live animated Qingmao Mountain
    this.engine.newGame({
      seed: 20261208,
      name: '古月墨',
      aptitudeGrade: 'C',
      aptitudePercent: 50,
      appearance: {
        robeOuter: '#1c1d20',
        robeInner: '#2e2b2c',
        trim: '#8a2b25',
        sash: '#4a1b18',
        hair: '#17171a',
        skin: '#e6cab0',
        boots: '#181615',
        hairStyle: 'topknotLong',
        height: 1.74,
        build: 1.0,
        elderly: false,
        feminine: false,
      },
    });

    this.ui = new UiController(uiRoot, this.engine, this.sound, {
      onStartNewGame: (opts) => this.startNewGame(opts),
      onContinueSave: () => this.continueSave(),
      onSaveGame: () => this.saveLocal(),
      onLoadSaveText: (raw) => this.loadFromText(raw),
      onExportSaveText: () => saveToString(this.engine),
      onClearSave: () => localStorage.removeItem(SAVE_KEY),
      hasSavedGame: () => Boolean(localStorage.getItem(SAVE_KEY)),
      onUseHotbarSlot: (idx) => this.activateHotbarSlot(idx),
      onUseKillerMove: () => this.activateKillerMove(),
      getSelectedKillerId: () => this.selectedKillerId,
      getMoonBank: () => this.equippedMoonBank(),
      onInterruptAim: () => this.endRightDrag(),
      setSelectedKillerId: (id) => {
        this.selectedKillerId = id;
      },
      getMetrics: () => this.world.metrics,
    });

    this.bindInput(canvas);
    this.exposeDebugBridge();
    void this.boot();
  }

  private async boot(): Promise<void> {
    await this.world.buildWorld(this.engine, (stage) => this.ui.setLoading(stage));
    // The chart prints itself on the worker cores while the title stands, so that no opening of it waits
    scheduleInkMapPrime();
    // Title vista: blue hour over the ancestral hall, lanterns and braziers already lit
    this.engine.clock.hour = TITLE_HOUR;
    this.ui.showTitle();
    this.lastTime = performance.now();
    requestAnimationFrame((t) => this.loop(t));
  }

  // ------------------------------------------------------------------ Game lifecycle

  private startNewGame(opts: { name: string; appearance: Appearance; aptitudeGrade: AptitudeGrade; aptitudePercent: number; seed?: number }): void {
    this.engine = new GameEngine(opts.seed ?? ((Date.now() & 0xffffff) || 20261208));
    this.engine.newGame({
      seed: this.engine.seed,
      name: opts.name,
      appearance: opts.appearance,
      aptitudeGrade: opts.aptitudeGrade,
      aptitudePercent: opts.aptitudePercent,
    });
    this.ui.setEngine(this.engine);
    this.world.clearEntities();
    this.restorePlayerOrbit('new');
    this.lockTargetId = null;
    this.moonAim.bankDeg = 0;
    this.endRightDrag();
    this.selectedKillerId = null;
    this.ui.enterPlay();
    this.saveLocal();
    scheduleInkMapPrime();
  }

  private continueSave(): boolean {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return false;
    return this.loadFromText(raw).ok;
  }

  private saveLocal(): boolean {
    try {
      localStorage.setItem(SAVE_KEY, saveToString(this.engine));
      return true;
    } catch {
      return false;
    }
  }

  private loadFromText(raw: string): { ok: boolean; reason: string } {
    const res = engineFromSave(raw, () => new GameEngine());
    if (!res.ok) return { ok: false, reason: res.error };
    this.engine = res.engine;
    this.world.reconcileStairRestore(this.engine);
    this.ui.setEngine(this.engine);
    this.world.clearEntities();
    this.restorePlayerOrbit('continue');
    this.lockTargetId = null;
    this.moonAim.bankDeg = 0;
    this.endRightDrag();
    this.ui.enterPlay();
    scheduleInkMapPrime();
    return { ok: true, reason: '' };
  }

  private restorePlayerOrbit(entry: 'new' | 'continue'): void {
    const orbit = entry === 'new' ? NEW_GAME_ORBIT : this.orbitBeforeTitle;
    this.orbitBeforeTitle = null;
    this.world.titleFocus = null;
    // Saves contain no camera fields. Continue keeps this session's last
    // playable orbit; loading directly in play leaves the current one untouched.
    if (orbit) Object.assign(this.world, orbit);
  }

  // ------------------------------------------------------------------ Input binding

  private equippedMoonBank(): number | null {
    const e = this.engine;
    const equipped = e.player.hotbar.some((id, index) => {
      const gu = id && index < 4 ? e.gu.get(id) : null;
      return gu?.alive && gu.definitionId === 'moonlight_gu' && gu.ownerId === PLAYER_ID && gu.refinedProgress >= 100;
    });
    return equipped ? this.moonAim.bankDeg : null;
  }

  private endRightDrag(): void {
    this.rmbDown = false;
    this.moonAim.endGesture();
  }

  private bindInput(canvas: HTMLCanvasElement): void {
    window.addEventListener('keydown', (e) => {
      this.sound.unlock();
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement) {
        return;
      }

      if (e.code === 'Escape') {
        if (this.ui.activePanel || this.ui.activeDialogue || this.ui.starterPopupOpen || this.ui.doorPopupOpen) {
          this.ui.closeAllModals();
        }
        return;
      }

      if (this.ui.mode !== 'playing') return;

      if (e.code === 'Tab') {
        e.preventDefault();
        this.ui.togglePanel('aperture');
        return;
      }
      if (e.code === 'KeyM') {
        this.ui.togglePanel('map');
        return;
      }
      if (e.code === 'KeyJ') {
        this.ui.togglePanel('log');
        return;
      }
      if (e.code === 'KeyB') {
        this.ui.togglePanel('inventory');
        return;
      }
      if (e.code === 'KeyG') {
        this.ui.togglePanel('gu');
        return;
      }

      if (this.ui.isBlockingInput) return;

      this.keys.add(e.code);

      if (e.code === 'KeyE' && this.currentPrompt) {
        this.currentPrompt.run();
      } else if (e.code === 'Space') {
        e.preventDefault();
        this.tryDodge();
      } else if (e.code === 'Digit1') {
        this.activateHotbarSlot(0);
      } else if (e.code === 'Digit2') {
        this.activateHotbarSlot(1);
      } else if (e.code === 'Digit3') {
        this.activateHotbarSlot(2);
      } else if (e.code === 'Digit4') {
        this.activateHotbarSlot(3);
      } else if (e.code === 'KeyQ') {
        this.activateKillerMove();
      } else if (e.code === 'KeyR') {
        this.startStoneChannel();
      } else if (e.code === 'KeyF') {
        this.toggleLockTarget();
      }
    });

    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
    });

    canvas.addEventListener('contextmenu', (e) => e.preventDefault());

    canvas.addEventListener('mousedown', (e) => {
      this.sound.unlock();
      if (this.ui.isBlockingInput) return;
      if (e.button === 2) {
        this.moonAim.endGesture();
        this.rmbDown = true;
        this.lastMouseX = e.clientX;
        this.lastMouseY = e.clientY;
      } else if (e.button === 0) {
        this.tryPlayerMelee();
      }
    });

    window.addEventListener('mousemove', (e) => {
      if (!this.rmbDown || this.ui.isBlockingInput) return;
      const dx = e.clientX - this.lastMouseX;
      const dy = e.clientY - this.lastMouseY;
      this.lastMouseX = e.clientX;
      this.lastMouseY = e.clientY;
      this.world.camYaw -= dx * 0.0055;
      this.world.camPitch = Math.max(0.08, Math.min(1.12, this.world.camPitch + dy * 0.0045));
    });

    window.addEventListener('mouseup', (e) => {
      if (e.button === 2) this.endRightDrag();
    });
    window.addEventListener('blur', () => this.endRightDrag());

    canvas.addEventListener(
      'wheel',
      (e) => {
        if (this.ui.isBlockingInput) return;
        if (this.rmbDown && this.equippedMoonBank() !== null) {
          e.preventDefault();
          this.moonAim.wheel(e);
          return;
        }
        this.world.camDist = Math.max(3.6, Math.min(12.5, this.world.camDist + e.deltaY * 0.004));
      },
      { passive: false },
    );
  }

  // ------------------------------------------------------------------ Combat & Actions

  private aimPoint(): { x: number; z: number } {
    const f = this.engine.playerFighter;
    if (!f) return { x: this.engine.player.pos.x, z: this.engine.player.pos.z - 10 };
    if (this.lockTargetId) {
      const t = this.engine.combat.get(this.lockTargetId);
      if (t && t.alive) return { x: t.x, z: t.z };
    }
    // Aim along camera forward direction on XZ ground plane
    const fwdX = -Math.sin(this.world.camYaw);
    const fwdZ = -Math.cos(this.world.camYaw);
    return { x: f.x + fwdX * 16, z: f.z + fwdZ * 16 };
  }

  private tryPlayerMelee(): void {
    const f = this.engine.playerFighter;
    if (!f) return;
    const aim = this.aimPoint();
    this.engine.combat.face(PLAYER_ID, aim.x, aim.z);
    this.engine.player.facing = f.facing;
    this.engine.combat.tryMelee(PLAYER_ID);
  }

  private tryDodge(): void {
    const dir = this.moveDirection();
    this.engine.combat.tryDodge(PLAYER_ID, dir.x, dir.z);
  }

  private activateHotbarSlot(slot: number): void {
    const instId = this.engine.player.hotbar[slot];
    if (!instId) {
      this.ui.toast(`快捷槽 ${slot + 1} 为空，请在「蛊虫」面板配置。`);
      return;
    }
    const inst = this.engine.gu.get(instId);
    if (!inst || !inst.alive) return;
    const def = getGu(inst.definitionId);
    if (def.effect.kind === 'purify') {
      const r = act.useLiquorWorm(this.engine, instId);
      this.ui.toast(r.ok ? '酒虫吞吐，空窍真元已提纯一阶。' : r.reason);
      return;
    }
    const aim = this.aimPoint();
    const res = this.engine.combat.tryActivate(PLAYER_ID, instId, aim.x, aim.z, this.moonAim.bankDeg);
    if (!res.ok) this.ui.toast(res.reason);
  }

  private activateKillerMove(): void {
    const fixed = this.engine.killer.knownOf(PLAYER_ID);
    const custom = this.engine.killer.customOf(PLAYER_ID);
    if (!this.selectedKillerId) {
      this.selectedKillerId = fixed[0]?.id ?? custom[0]?.id ?? null;
    }
    if (!this.selectedKillerId) {
      this.ui.toast('尚未习得杀招，可在「杀招」面板查看或自创。');
      return;
    }
    const aim = this.aimPoint();
    const fMove = fixed.find((m) => m.id === this.selectedKillerId);
    if (fMove) {
      const r = this.engine.combat.tryKillerMove(
        PLAYER_ID,
        {
          name: fMove.name,
          guIds: fMove.guIds,
          costMul: fMove.costMul,
          windupSeconds: fMove.windupSeconds,
          wear: fMove.wear,
          effect: fMove.effect,
          powerMul: 1,
        },
        aim.x,
        aim.z,
      );
      if (!r.ok) this.ui.toast(r.reason);
      return;
    }
    const cMove = custom.find((m) => m.id === this.selectedKillerId);
    if (cMove) {
      const r = this.engine.combat.tryKillerMove(
        PLAYER_ID,
        {
          name: cMove.name,
          guIds: cMove.sequence,
          costMul: cMove.costMul,
          windupSeconds: 0.72,
          wear: 8,
          effect: { kind: 'volley', damageMul: 1, count: 2, pierce: false, spread: 0.14 },
          powerMul: cMove.powerMul,
        },
        aim.x,
        aim.z,
      );
      if (!r.ok) this.ui.toast(r.reason);
    }
  }

  private startStoneChannel(): void {
    if (!this.engine.player.aperture.awakened) {
      this.ui.toast('尚未开窍，无法汲取元石真元。');
      return;
    }
    if (this.engine.inv.stones(this.engine.player.inventory) <= 0) {
      this.ui.toast('行囊中已无元石。');
      return;
    }
    if (!this.engine.combat.tryChannelStone(PLAYER_ID)) {
      this.ui.toast('此刻无法凝神握石。');
    }
  }

  private toggleLockTarget(): void {
    if (this.lockTargetId) {
      this.lockTargetId = null;
      return;
    }
    const p = this.engine.playerFighter;
    if (!p) return;
    let bestId: string | null = null;
    let bestD = 26;
    for (const c of this.engine.combat.combatants.values()) {
      if (c.id === PLAYER_ID || !c.alive || !canStrike(p, c)) continue;
      const d = dist2(p.x, p.z, c.x, c.z);
      if (d < bestD) {
        bestD = d;
        bestId = c.id;
      }
    }
    this.lockTargetId = bestId;
  }

  private moveDirection(): { x: number; z: number } {
    let f = 0;
    let r = 0;
    if (this.debugMove) {
      // Debug harness input: camera space, forward is -z
      f = -this.debugMove.z;
      r = this.debugMove.x;
    } else {
      if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) f += 1;
      if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) f -= 1;
      if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) r += 1;
      if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) r -= 1;
    }
    if (f === 0 && r === 0) return { x: 0, z: 0 };
    const fwdX = -Math.sin(this.world.camYaw);
    const fwdZ = -Math.cos(this.world.camYaw);
    const rightX = Math.cos(this.world.camYaw);
    const rightZ = -Math.sin(this.world.camYaw);
    return { x: fwdX * f + rightX * r, z: fwdZ * f + rightZ * r };
  }

  // ------------------------------------------------------------------ Contextual E-prompt

  private computePrompt(): InteractPrompt | null {
    const px = this.engine.player.pos.x;
    const pz = this.engine.player.pos.z;

    // 1. Nearby living or dead NPC
    const talkRange = 4.5;
    let bestNpc: { id: string; name: string; alive: boolean; d: number } | null = null;
    for (const c of this.engine.characters.values()) {
      if (c.isPlayer || !c.visible) continue;
      const d = dist2(px, pz, c.pos.x, c.pos.z);
      if (d < talkRange && (!bestNpc || d < bestNpc.d)) {
        bestNpc = { id: c.id, name: c.name, alive: c.alive, d };
      }
    }
    if (bestNpc) {
      const target = bestNpc;
      if (target.alive) {
        const speaker = watchSpeaker(this.engine, target.id, talkRange) ?? target;
        return { label: `与 ${speaker.name} 交谈`, run: () => this.ui.openDialogue(speaker.id) };
      }
      return {
        label: `搜检 ${target.name} 遗物`,
        run: () => {
          const r = act.lootBody(this.engine, target.id);
          this.ui.toast(r.ok ? `取得杂物 ${r.items} 件、蛊虫 ${r.gu} 只。` : r.reason);
        },
      };
    }

    // 2. Key interactive landmarks
    const dPlaza = dist2(px, pz, LANDMARKS.plaza.x, LANDMARKS.plaza.z);
    if (!this.engine.chapter.ceremonyDone && dPlaza < 12) {
      return {
        label: '登坛参加开窍大典',
        run: () => {
          const r = act.holdCeremony(this.engine);
          this.ui.toast(r.ok ? `开窍已成！你是 ${r.grade} 等资质（${r.percent}%真元海）。请往古月学堂领蛊。` : r.reason, 4.5);
        },
      };
    }

    const dChamber = dist2(px, pz, LANDMARKS.guChamber.x, LANDMARKS.guChamber.z);
    if (dChamber < 7) {
      return { label: '步入蛊室炼蛊', run: () => this.ui.openPanel('refinement') };
    }

    const dSpring = dist2(px, pz, LANDMARKS.springAltar.x, LANDMARKS.springAltar.z);
    if (dSpring < 8) {
      return { label: '临灵泉打坐温养', run: () => this.ui.openPanel('aperture') };
    }

    const dFissure = dist2(px, pz, LANDMARKS.fissure.x, LANDMARKS.fissure.z);
    const dDoor = dist2(px, pz, LANDMARKS.stoneDoor.x, LANDMARKS.stoneDoor.z);
    const dVase = dist2(px, pz, LANDMARKS.vase.x, LANDMARKS.vase.z);
    if (Math.min(dFissure, dDoor, dVase) < 9) {
      return { label: '探察花酒行者遗藏', run: () => this.ui.openDoorPopup() };
    }

    // 3. Harvestable wild resource nodes
    let bestNode: { id: string; itemId: string; name: string; d: number } | null = null;
    for (const node of this.engine.resources.nodes) {
      if (this.engine.resources.available(node, this.engine.clock.hour) <= 0) continue;
      const d = dist2(px, pz, node.x, node.z);
      if (d < 4.5 && (!bestNode || d < bestNode.d)) {
        bestNode = { id: node.id, itemId: node.itemId, name: node.name, d };
      }
    }
    if (bestNode) {
      const node = bestNode;
      return {
        label: `采集 ${getItem(node.itemId).name}`,
        run: () => {
          const r = act.harvest(this.engine, node.id, 1);
          this.ui.toast(r.ok ? `采得 ${getItem(r.itemId).name} ×${r.taken}` : r.reason);
        },
      };
    }

    return null;
  }

  /**
   * Advance the live game by `dt`: player movement against terrain and colliders, the simulation, and everything
   * that follows from the frame's combat events. Returns the events for the renderer.
   */
  private advance(dt: number): ReturnType<typeof this.engine.combat.drainEvents> {
    let events: ReturnType<typeof this.engine.combat.drainEvents> = [];

    if (this.ui.mode === 'playing') {
      if (!this.ui.isBlockingInput) {
        // Player movement resolved cleanly against terrain slopes & architecture colliders
        const dir = this.moveDirection();
        const f = this.engine.playerFighter;
        if (f && (dir.x !== 0 || dir.z !== 0)) {
          const prevX = f.x;
          const prevZ = f.z;
          const sprint = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
          if (this.engine.combat.move(PLAYER_ID, dir.x, dir.z, dt, sprint)) {
            const safe = this.world.resolveMove(prevX, prevZ, f.x, f.z, f.radius + 0.12);
            f.x = safe.x;
            f.z = safe.z;
            this.engine.player.pos.x = safe.x;
            this.engine.player.pos.z = safe.z;
            this.engine.player.facing = f.facing;
          }
        }
        // Dashes are integrated during the tick, after the normal movement test.
        const dash = f && f.dashTimer > 0 ? { x: f.x, z: f.z } : undefined;
        this.engine.tickRealtime(dt);
        if (dash && f === this.engine.playerFighter) this.world.containStairDash(this.engine, dash.x, dash.z);
        const sparMsg = act.updateSpar(this.engine);
        if (sparMsg) this.ui.toast(sparMsg, 4);
      }

      events = this.engine.combat.drainEvents();
      // Complete real-time stone channel -> consume 1 stone & refill essence
      for (const ev of events) {
        if (ev.type === 'stoneDone' && ev.source === PLAYER_ID) {
          if (this.engine.inv.remove(this.engine.player.inventory, PRIMEVAL_STONE, 1, '战斗握石汲元')) {
            absorbStones(this.engine.player.aperture, 1);
            this.ui.toast('握石汲取天然真元！');
          }
        }
      }

      if (!this.engine.player.alive) {
        this.ui.showDead();
      }

      this.sound.playEvents(events);
      this.sound.updateAmbience(this.engine.weather.current, performance.now() / 1000);

      // Clear stale target lock
      if (this.lockTargetId) {
        const lt = this.engine.combat.get(this.lockTargetId);
        if (!lt || !lt.alive || dist2(this.engine.player.pos.x, this.engine.player.pos.z, lt.x, lt.z) > 36) {
          this.lockTargetId = null;
        }
      }

      this.currentPrompt = this.computePrompt();

      // Periodic silent autosave every 30s of active play
      this.autosaveAcc += dt;
      if (this.autosaveAcc >= 30 && this.engine.player.alive) {
        this.autosaveAcc = 0;
        this.saveLocal();
      }
    }

    return events;
  }

  // ------------------------------------------------------------------ Frame loop

  private loop(now: number): void {
    if (!artPerformance?.active) return this.runFrame(now);
    artPerformance.begin();
    try {
      this.runFrame(now);
    } finally {
      artPerformance.end(this.world.renderer);
    }
  }

  private runFrame(now: number): void {
    const rawDt = Math.min(0.05, Math.max(0.001, (now - this.lastTime) / 1000));
    this.lastTime = now;

    // Let the renderer suspend backdrop work that a full-screen modal hides anyway
    this.world.setOverlayCovered(this.ui.modalCovered);

    if (this.ui.mode === 'title' || this.ui.mode === 'create' || this.ui.mode === 'loading') {
      // Sweeping scenic camera over Gu Yue's gate in the last of the sun, behind the title screen. The hour is
      // held: this light is the picture, and the title may stand for as long as the player likes
      this.engine.clock.hour = TITLE_HOUR;
      this.titleOrbit += rawDt * 0.07;
      // Keep the title's 15 m animation separate from the playable orbit.
      // Snapshot only once across loading/title/creation and their navigation.
      this.orbitBeforeTitle ??= {
        camYaw: this.world.camYaw,
        camPitch: this.world.camPitch,
        camDist: this.world.camDist,
      };
      this.world.titleFocus = { x: -17.5, z: -5 };
      this.world.camYaw = 2.45 + Math.sin(this.titleOrbit) * 0.08;
      this.world.camPitch = 0.1;
      this.world.camDist = 15;
      this.world.renderFrame(this.engine, rawDt, [], null);
      requestAnimationFrame((t) => this.loop(t));
      return;
    }

    // Hitstop freeze frames on heavy strikes for tactile impact weight
    if (this.hitstopTimer > 0) {
      this.hitstopTimer = Math.max(0, this.hitstopTimer - rawDt);
      this.world.renderFrame(this.engine, rawDt * 0.12, [], this.lockTargetId);
      this.ui.tick(rawDt, this.currentPrompt, this.lockTargetId);
      requestAnimationFrame((t) => this.loop(t));
      return;
    }

    // Debug harness: the simulation is driven by `step` instead of wall-clock time
    if (this.debugHold) {
      requestAnimationFrame((t) => this.loop(t));
      return;
    }

    const events = this.advance(rawDt);
    artPerformance?.mark('simulation');

    const fb = this.world.renderFrame(this.engine, rawDt, events, this.lockTargetId);
    if (fb.hitstop > 0) this.hitstopTimer = fb.hitstop;
    artPerformance?.mark('render');
    this.ui.tick(rawDt, this.currentPrompt, this.lockTargetId);
    artPerformance?.mark('ui');

    requestAnimationFrame((t) => this.loop(t));
  }

  /** Advance the game by exactly `frames` frames of `dt` seconds and render each one (deterministic captures). */
  private stepDebug(dt: number, frames: number): void {
    for (let i = 0; i < frames; i++) {
      const events = this.advance(dt);
      this.world.renderFrame(this.engine, dt, events, this.lockTargetId);
      this.ui.tick(dt, this.currentPrompt, this.lockTargetId);
    }
  }

  // ------------------------------------------------------------------ Verification / Debug Bridge

  private exposeDebugBridge(): void {
    const app = this;
    const api = {
      get engine() {
        return app.engine;
      },
      world: this.world,
      ui: this.ui,
      startQuickPlay: (apt: AptitudeGrade = 'A') => {
        this.startNewGame({
          seed: 20261208,
          name: '古月墨',
          aptitudeGrade: apt,
          aptitudePercent: apt === 'A' ? 90 : apt === 'B' ? 70 : apt === 'C' ? 50 : 30,
          appearance: {
            robeOuter: '#1f2e40',
            robeInner: '#c8cfd6',
            trim: '#7fa4c0',
            sash: '#273a52',
            hair: '#17171a',
            skin: '#e6cab0',
            boots: '#1b1d22',
            hairStyle: 'topknotLong',
            height: 1.74,
            build: 1.0,
            elderly: false,
            feminine: false,
          },
        });
      },
      teleport: (x: number, z: number, yaw = 0, pitch = 0.34, dist = 6.2) => {
        this.engine.player.pos.x = x;
        this.engine.player.pos.z = z;
        const f = this.engine.playerFighter;
        if (f) {
          f.x = x;
          f.z = z;
        }
        this.world.camYaw = yaw;
        this.world.camPitch = pitch;
        this.world.camDist = dist;
        this.world.snapCamera();
        this.engine.updateDetail();
      },
      teleportLandmark: (id: string, dx = 0, dz = 0, yaw = 0) => {
        const l = landmark(id);
        api.teleport(l.x + dx, l.z + dz, yaw);
      },
      openPanel: (tab: PanelTab | null) => {
        if (tab) this.ui.openPanel(tab);
        else this.ui.closeAllModals();
      },
      setCodexGu: (guId: string) => {
        this.ui.selectedCodexGu = guId;
        this.ui.openPanel('codex');
      },
      fireMoonBlade: () => this.activateHotbarSlot(0),
      pick: (x: number, y: number) => this.world.pick(x, y),
      /** Hold the wall-clock loop; afterwards only `step` advances the game and draws. */
      hold: (on: boolean) => {
        this.debugHold = on;
      },
      /** Deterministically advance `frames` frames of `dt` seconds (requires `hold(true)`). */
      step: (dt: number, frames: number) => this.stepDebug(dt, frames),
      /** Stand in for held movement keys: `{x, z}` in camera space (fwd = -z), or null to release. */
      setMove: (x: number, z: number) => {
        this.debugMove = x === 0 && z === 0 ? null : { x, z };
      },
      act,
      heightAt: walkSurfaceAt,
      terrainHeightAt: heightAt,
      metrics: () => this.world.metrics,
    };
    (window as unknown as Record<string, unknown>).__GUWORLD__ = api;
  }
}

if (new URLSearchParams(location.search).has('human-physics')) {
  void import('./render/humanPhysicsLab').then(({ startHumanPhysicsLab }) => startHumanPhysicsLab()).catch((error: unknown) => {
    console.error('人体动力学试验未能启动', error);
    document.getElementById('ui-root')!.innerHTML =
      '<div class="overlay-screen"><div class="title-box"><p>人体动力学试验未能启动</p><a class="btn" href="./">返回青茅山</a></div></div>';
  });
} else {
  new GuWorldApp();
}
