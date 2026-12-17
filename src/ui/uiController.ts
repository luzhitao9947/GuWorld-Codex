// src/ui/uiController.ts
// Full archaic ink-and-jade UI controller bound 100% to real GameEngine state.
// Zero mock numbers, zero fake buttons: every panel reads and mutates real simulation subsystems.

import { GU_DEFINITIONS, RANK_NAMES, SUBSTAGE_NAMES, getGu } from '../data/guDefinitions';
import { ITEM_DEFINITIONS, PRIMEVAL_STONE, getItem } from '../data/items';
import { RECIPES_BY_FRAGMENT } from '../data/recipes';
import type { AptitudeGrade } from '../data/types';
import {
  APTITUDES,
  ESSENCE_COLORS,
  RANK_ESSENCE_NAMES,
  canBreakthrough,
  maxEssence,
  qualityMultiplier,
  rollAptitude,
} from '../engine/aperture';
import type { Appearance, CharacterState, HairStyle } from '../engine/character';
import { chooseOption, perceive, startDialogue, type DialogueNode } from '../engine/dialogue';
import { PLAYER_ID, type GameEngine } from '../engine/gameEngine';
import { DOOR_CHOICES, DOOR_POEM } from '../engine/inheritance';
import { validateCustomMove } from '../engine/killerMove';
import * as act from '../engine/playerActions';
import { Rng } from '../engine/rng';
import { LANDMARKS } from '../engine/terrain';
import { INK_MAP_HEIGHT, INK_MAP_WIDTH, paintInkMap } from './inkMap';
import { STARTER_GU } from '../engine/worldSetup';
import { ApertureRenderer, GuTurntableRenderer } from '../render/apertureView';
import type { SoundEngine } from '../render/audio';
import type { FrameMetrics } from '../render/worldScene';

export type PanelTab = 'aperture' | 'gu' | 'refinement' | 'killer' | 'inventory' | 'shop' | 'codex' | 'map' | 'relations' | 'log';

export interface InteractPrompt {
  label: string;
  run: () => void;
}

export interface UiHooks {
  onStartNewGame: (opts: { name: string; appearance: Appearance; aptitudeGrade: AptitudeGrade; aptitudePercent: number }) => void;
  onContinueSave: () => boolean;
  onSaveGame: () => boolean;
  onLoadSaveText: (raw: string) => { ok: boolean; reason: string };
  onExportSaveText: () => string;
  onClearSave: () => void;
  hasSavedGame: () => boolean;
  onUseHotbarSlot: (slotIndex: number) => void;
  onUseKillerMove: () => void;
  getSelectedKillerId: () => string | null;
  getMoonBank: () => number | null;
  onInterruptAim: () => void;
  setSelectedKillerId: (id: string | null) => void;
  getMetrics: () => FrameMetrics;
}

const ROBE_PRESETS: { name: string; outer: string; inner: string; trim: string; sash: string; boots: string }[] = [
  { name: '玄墨暗红', outer: '#1c1d20', inner: '#2e2b2c', trim: '#8a2b25', sash: '#4a1b18', boots: '#181615' },
  { name: '青竹素白', outer: '#2c4239', inner: '#d9d3c3', trim: '#b49862', sash: '#3e5c4e', boots: '#26211c' },
  { name: '黛青墨蓝', outer: '#1f2e40', inner: '#c8cfd6', trim: '#7fa4c0', sash: '#273a52', boots: '#1b1d22' },
  { name: '山褐粗布', outer: '#4b3b2d', inner: '#cfc4ad', trim: '#876d4b', sash: '#5c4632', boots: '#2b221a' },
];

const HAIR_OPTIONS: { id: HairStyle; label: string }[] = [
  { id: 'topknotLong', label: '束冠披发' },
  { id: 'topknot', label: '少年发髻' },
  { id: 'topknotPin', label: '玉簪高髻' },
  { id: 'looseLong', label: '垂肩散墨' },
];

const APTITUDE_LABELS: Record<AptitudeGrade, string> = {
  D: '丁等（三成）',
  C: '丙等（五成）',
  B: '乙等（七成）',
  A: '甲等（九成）',
  TEN_EXTREME: '十绝体（十成·原创高压挑战）',
};

const GU_STATUS_LABEL: Record<string, string> = {
  healthy: '安好',
  hungry: '微饿',
  weakened: '衰弱',
  dying: '垂死',
  dead: '已死',
};

export class UiController {
  mode: 'loading' | 'title' | 'create' | 'playing' | 'dead' = 'loading';
  loadingText = '正在初始化青茅山三维世界…';
  activePanel: PanelTab | null = null;
  activeDialogue: { npcId: string; node: DialogueNode } | null = null;
  activeShopNpcId: string | null = null;
  starterPopupOpen = false;
  doorPopupOpen = false;
  selectedCodexGu = 'moonlight_gu';
  refineCatalyst = false;

  // Custom killer-move draft state
  customName = '月牙合击';
  customCore = 'moonlight_gu';
  customSupports: string[] = [];

  // Character creation form state
  createName = '古月墨';
  createRobe = 0;
  createHair: HairStyle = 'topknotLong';
  createFeminine = false;
  createAptChoice: 'random' | AptitudeGrade = 'random';

  // Toast message
  private toastText = '';
  private toastUntil = 0;

  // Embedded 3D mini-renderers
  private apertureView: ApertureRenderer | null = null;
  private codexView: GuTurntableRenderer | null = null;
  private hudDirtyAt = 0;

  private readonly hudEl: HTMLDivElement;
  private readonly modalEl: HTMLDivElement;
  private readonly overlayEl: HTMLDivElement;

  constructor(
    private readonly root: HTMLElement,
    private engine: GameEngine,
    private readonly sound: SoundEngine,
    private readonly hooks: UiHooks,
  ) {
    this.hudEl = document.createElement('div');
    this.modalEl = document.createElement('div');
    this.overlayEl = document.createElement('div');
    this.root.append(this.hudEl, this.modalEl, this.overlayEl);
    this.renderOverlay();
  }

  setEngine(engine: GameEngine): void {
    this.engine = engine;
  }

  get isBlockingInput(): boolean {
    return this.mode !== 'playing' || this.activePanel !== null || this.activeDialogue !== null || this.starterPopupOpen || this.doorPopupOpen;
  }

  /** True while a full-screen modal veils the 3D canvas (the renderer then suspends hidden background work). */
  get modalCovered(): boolean {
    return this.mode === 'playing' && (this.activePanel !== null || this.activeDialogue !== null || this.starterPopupOpen || this.doorPopupOpen);
  }

  toast(msg: string, sec = 3.2): void {
    this.toastText = msg;
    this.toastUntil = performance.now() + sec * 1000;
    this.renderHudNow(null, null);
  }

  setLoading(text: string): void {
    this.mode = 'loading';
    this.loadingText = text;
    this.renderOverlay();
  }

  showTitle(): void {
    this.mode = 'title';
    this.closeAllModals();
    this.renderOverlay();
    this.hudEl.innerHTML = '';
  }

  enterPlay(): void {
    this.mode = 'playing';
    this.overlayEl.innerHTML = '';
    this.closeAllModals();
    this.renderHudNow(null, null);
  }

  showDead(): void {
    this.mode = 'dead';
    this.closeAllModals();
    this.renderOverlay();
  }

  closeAllModals(): void {
    this.activePanel = null;
    this.activeDialogue = null;
    this.starterPopupOpen = false;
    this.doorPopupOpen = false;
    this.apertureView?.setActive(false);
    this.codexView?.setActive(false);
    this.modalEl.innerHTML = '';
  }

  openPanel(tab: PanelTab): void {
    if (this.mode !== 'playing') return;
    this.sound.playChime('ui');
    this.activeDialogue = null;
    this.starterPopupOpen = false;
    this.doorPopupOpen = false;
    this.activePanel = tab;
    this.renderModal();
  }

  togglePanel(tab: PanelTab): void {
    if (this.activePanel === tab) this.closeAllModals();
    else this.openPanel(tab);
  }

  openDialogue(npcId: string): void {
    if (this.mode !== 'playing') return;
    this.sound.playChime('ui');
    this.closeAllModals();
    const out = startDialogue(this.engine, npcId);
    if (out.node.closed) {
      this.toast(out.node.text);
      return;
    }
    this.activeDialogue = { npcId, node: out.node };
    this.renderModal();
  }

  openDoorPopup(): void {
    if (this.mode !== 'playing') return;
    this.closeAllModals();
    this.doorPopupOpen = true;
    this.renderModal();
  }

  tick(dt: number, prompt: InteractPrompt | null, lockTargetId: string | null): void {
    // Render active 3D sub-views (Aperture Inner View / Codex Turntable) at full frame rate
    if (this.activePanel === 'aperture' && this.apertureView) {
      this.apertureView.syncAndRender(dt, this.engine.player.aperture, this.engine.gu.ownedBy(PLAYER_ID));
    }
    if (this.activePanel === 'codex' && this.codexView) {
      this.codexView.render(dt);
    }
    if (this.mode !== 'playing') return;
    const now = performance.now();
    if (now - this.hudDirtyAt >= 120) {
      this.hudDirtyAt = now;
      this.renderHudNow(prompt, lockTargetId);
    }
  }

  // ------------------------------------------------------------------ Overlay (Loading / Title / Creation / Dead)

  private renderOverlay(): void {
    this.hooks.onInterruptAim();
    if (this.mode === 'playing') {
      this.overlayEl.innerHTML = '';
      return;
    }

    if (this.mode === 'loading') {
      this.overlayEl.innerHTML = `
        <div class="overlay-screen">
          <div class="title-box">
            <div class="title-seal">南疆 · 青茅山</div>
            <h1 class="title-main">蛊界：逆命</h1>
            <div class="title-sub">PROJECT GU WORLD</div>
            <div style="color:var(--jade-bright);font-family:var(--font-serif);font-size:15px;margin:18px 0">${esc(this.loadingText)}</div>
          </div>
        </div>`;
      return;
    }

    if (this.mode === 'dead') {
      this.overlayEl.innerHTML = `
        <div class="overlay-screen">
          <div class="title-box">
            <div class="title-seal">身死道消</div>
            <h1 class="title-main" style="font-size:34px">青茅山未竟</h1>
            <p style="color:var(--text-dim);line-height:1.7;margin:16px 0">
              第 ${this.engine.clock.day} 日，${esc(this.engine.player.name)} 殒命于青茅山中。<br/>
              空窍崩散，所炼之蛊重归无主。
            </p>
            <div class="title-actions">
              ${this.hooks.hasSavedGame() ? '<button class="btn btn-primary" data-act="continue">读取最近存盘</button>' : ''}
              <button class="btn" data-act="to-title">重返标题</button>
            </div>
          </div>
        </div>`;
      this.bindOverlayActions();
      return;
    }

    if (this.mode === 'title') {
      const hasSave = this.hooks.hasSavedGame();
      this.overlayEl.innerHTML = `
        <div class="overlay-screen overlay-title">
          <div class="title-box title-hero">
            <div class="title-seal">第一章 · 青茅山 · 蛊师初成</div>
            <h1 class="title-main">蛊界<span class="title-colon">：</span>逆命</h1>
            <div class="title-sub">PROJECT GU WORLD</div>
            <div class="proto-disclaimer">
              <strong>诚实说明（§27）：</strong>本版本为当前无 UE5 环境下的 <strong>WebGL2 / Three.js 写实三维垂直切片原型</strong>，
              使用真实 CC0 PBR 材质与完整无头仿真内核（空窍量质分离、活体蛊虫喂养/炼化、透明概率炼蛊、自主 NPC、动态兽潮与遗藏竞争），
              并非最终 UE5 AAA 成品；核心数据结构已按 C++ 头文件镜像设计以便后续迁移。
            </div>
            <div class="title-actions">
              ${hasSave ? '<button class="btn btn-primary" style="width:240px" data-act="continue">继续山中旧旅（读档）</button>' : ''}
              <button class="btn ${hasSave ? '' : 'btn-primary'}" style="width:240px" data-act="to-create">初入青茅山（创建角色）</button>
              <a class="btn" style="width:240px" href="?human-physics">人体动力学试验</a>
            </div>
          </div>
        </div>`;
      this.bindOverlayActions();
      return;
    }

    // Character Creation
    this.overlayEl.innerHTML = `
      <div class="overlay-screen">
        <div class="title-box" style="width:min(660px,94vw)">
          <div class="title-seal">古月一族 · 未开窍子弟</div>
          <h2 style="font-family:var(--font-serif);font-size:26px;margin:4px 0 8px;letter-spacing:4px">创建你的蛊师身世</h2>
          <div style="font-size:12px;color:var(--text-dim);margin-bottom:10px">
            你将以原创古月子弟身份赴开窍大典。古月方源、方正、白凝冰等人作为独立 NPC 各自修行、争夺遗藏，不围绕玩家剧本转。
          </div>
          <div class="creation-grid">
            <div>
              <label class="field-label">姓名</label>
              <input class="ink-input" id="cc-name" maxlength="10" value="${esc(this.createName)}" />
            </div>
            <div>
              <label class="field-label">开窍资质设定</label>
              <select class="ink-select" id="cc-apt">
                <option value="random" ${this.createAptChoice === 'random' ? 'selected' : ''}>随机天命（丁/丙/乙/甲）</option>
                <option value="D" ${this.createAptChoice === 'D' ? 'selected' : ''}>丁等（30%·艰难求存）</option>
                <option value="C" ${this.createAptChoice === 'C' ? 'selected' : ''}>丙等（50%·庸常资质）</option>
                <option value="B" ${this.createAptChoice === 'B' ? 'selected' : ''}>乙等（70%·族中英才）</option>
                <option value="A" ${this.createAptChoice === 'A' ? 'selected' : ''}>甲等（90%·天才起手）</option>
                <option value="TEN_EXTREME" ${this.createAptChoice === 'TEN_EXTREME' ? 'selected' : ''}>十绝体（100%·原创爆窍高压挑战）</option>
              </select>
            </div>
            <div>
              <label class="field-label">衣袍形制</label>
              <div class="swatch-row">
                ${ROBE_PRESETS.map((r, i) => `<button class="swatch-btn ${this.createRobe === i ? 'active' : ''}" data-robe="${i}">${r.name}</button>`).join('')}
              </div>
            </div>
            <div>
              <label class="field-label">发式与体态</label>
              <div class="swatch-row">
                ${HAIR_OPTIONS.map((h) => `<button class="swatch-btn ${this.createHair === h.id ? 'active' : ''}" data-hair="${h.id}">${h.label}</button>`).join('')}
                <button class="swatch-btn ${this.createFeminine ? 'active' : ''}" data-fem="toggle">${this.createFeminine ? '清瘦身形' : '少年身形'}</button>
              </div>
            </div>
          </div>
          <div class="btn-row" style="justify-content:center">
            <button class="btn" data-act="to-title">返回</button>
            <button class="btn btn-primary" data-act="begin-game">踏入古月寨门</button>
          </div>
        </div>
      </div>`;
    this.bindOverlayActions();
  }

  private bindOverlayActions(): void {
    this.overlayEl.querySelectorAll<HTMLButtonElement>('[data-act]').forEach((btn) => {
      btn.onclick = () => {
        this.sound.unlock();
        this.sound.playChime('ui');
        const a = btn.dataset.act;
        if (a === 'to-title') {
          this.mode = 'title';
          this.renderOverlay();
        } else if (a === 'to-create') {
          this.mode = 'create';
          this.renderOverlay();
        } else if (a === 'continue') {
          if (!this.hooks.onContinueSave()) this.toast('存档读取失败');
        } else if (a === 'begin-game') {
          const nameInput = this.overlayEl.querySelector<HTMLInputElement>('#cc-name');
          const aptSel = this.overlayEl.querySelector<HTMLSelectElement>('#cc-apt');
          const name = (nameInput?.value.trim() || '古月墨').slice(0, 10);
          const aptRaw = (aptSel?.value ?? this.createAptChoice) as 'random' | AptitudeGrade;
          const rng = new Rng(Date.now() & 0xffffffff);
          const def = aptRaw === 'random' ? rollAptitude(rng) : APTITUDES.find((x) => x.grade === aptRaw)!;
          const robe = ROBE_PRESETS[this.createRobe];
          const appearance: Appearance = {
            robeOuter: robe.outer,
            robeInner: robe.inner,
            trim: robe.trim,
            sash: robe.sash,
            hair: '#17171a',
            skin: '#e6cab0',
            boots: robe.boots,
            hairStyle: this.createHair,
            height: this.createFeminine ? 1.66 : 1.74,
            build: this.createFeminine ? 0.92 : 1.0,
            elderly: false,
            feminine: this.createFeminine,
          };
          this.hooks.onStartNewGame({ name, appearance, aptitudeGrade: def.grade, aptitudePercent: def.percent });
        }
      };
    });
    this.overlayEl.querySelectorAll<HTMLButtonElement>('[data-robe]').forEach((b) => {
      b.onclick = () => {
        this.createRobe = Number(b.dataset.robe);
        this.captureCreateInputs();
        this.renderOverlay();
      };
    });
    this.overlayEl.querySelectorAll<HTMLButtonElement>('[data-hair]').forEach((b) => {
      b.onclick = () => {
        this.createHair = b.dataset.hair as HairStyle;
        this.captureCreateInputs();
        this.renderOverlay();
      };
    });
    const femBtn = this.overlayEl.querySelector<HTMLButtonElement>('[data-fem]');
    if (femBtn) {
      femBtn.onclick = () => {
        this.createFeminine = !this.createFeminine;
        this.captureCreateInputs();
        this.renderOverlay();
      };
    }
  }

  private captureCreateInputs(): void {
    const n = this.overlayEl.querySelector<HTMLInputElement>('#cc-name');
    const a = this.overlayEl.querySelector<HTMLSelectElement>('#cc-apt');
    if (n) this.createName = n.value;
    if (a) this.createAptChoice = a.value as 'random' | AptitudeGrade;
  }

  // ------------------------------------------------------------------ HUD

  private renderHudNow(prompt: InteractPrompt | null, lockTargetId: string | null): void {
    if (this.mode !== 'playing') return;
    const e = this.engine;
    const p = e.player;
    const f = e.playerFighter;
    const ap = p.aperture;
    const cap = ap.awakened ? maxEssence(ap) : 0;
    const essPct = cap > 0 ? Math.min(100, (ap.essence / cap) * 100) : 0;
    const hp = f ? f.hp : p.hp;
    const maxHp = f ? f.maxHp : p.maxHp;
    const stam = f ? f.stamina : 100;
    const essCol = ESSENCE_COLORS[ap.rank] ?? ESSENCE_COLORS[1];
    const stageStr = ap.awakened ? `${RANK_NAMES[ap.rank]}${SUBSTAGE_NAMES[ap.subStage]} · ${RANK_ESSENCE_NAMES[ap.rank]}` : '凡人之身（未开窍）';
    const nearestLm = nearestLandmarkName(p.pos.x, p.pos.z);
    const tideDays = e.wolves.daysUntil(e.clock.day);
    const tideStr =
      e.wolves.phase === 'assaulting'
        ? `狼潮攻寨！寨门 ${e.wolves.state.gateHp.toFixed(0)}% · 剩狼 ${Math.ceil(e.wolves.state.wolves)}`
        : e.wolves.phase === 'repelled'
          ? '狼潮已退'
          : e.wolves.phase === 'breached'
            ? '寨门已破'
            : `距兽潮约 ${tideDays} 日`;
    const objs = e.objectives().slice(0, 3);
    const stones = e.inv.stones(p.inventory);
    const metrics = this.hooks.getMetrics();
    const locked = lockTargetId ? e.combat.get(lockTargetId) : null;
    const toastShow = this.toastText && performance.now() < this.toastUntil;

    // Bank is a pre-cast choice, not the orientation of a blade already in flight.
    // Down the flight path, positive roll lowers the right tip: clockwise in CSS.
    const bank = this.hooks.getMoonBank();
    const bankHint = bank === null ? '' : `
      <div class="moon-bank">
        <i aria-hidden="true" style="transform:rotate(${bank}deg)"></i>
        <strong>下次月刃 · ${bank === 0 ? '横斩' : Math.abs(bank) === 90 ? '竖斩' : '斜斩'} ${bank > 0 ? '+' : ''}${bank}°</strong>
        按住右键＋滚轮调角
      </div>`;

    // 4-slot hotbar
    const slotsHtml = [0, 1, 2, 3]
      .map((idx) => {
        const instId = p.hotbar[idx];
        const inst = instId ? e.gu.get(instId) : null;
        if (!inst || !inst.alive) {
          return `<div class="slot" data-slot="${idx}"><div class="slot-key"><span>${idx + 1}</span></div><div class="slot-name" style="color:var(--text-faint)">空位</div><div class="slot-meta">蛊虫栏配置</div></div>`;
        }
        const def = getGu(inst.definitionId);
        const cd = f?.guCooldowns[inst.instanceId] ?? 0;
        const refined = inst.refinedProgress >= 100;
        return `
          <div class="slot ${refined ? 'active' : ''}" data-slot="${idx}">
            <div class="slot-key"><span>${idx + 1}</span><span>${inst.isVital ? '命' : def.rank + '转'}</span></div>
            <div class="slot-name">${esc(def.name)}</div>
            <div class="slot-meta">${refined ? `饱${inst.satiety.toFixed(0)}% · 耗${def.activationCost}` : `炼化${inst.refinedProgress.toFixed(0)}%`}</div>
            ${cd > 0.05 ? `<div class="slot-cd">${cd.toFixed(1)}</div>` : ''}
          </div>`;
      })
      .join('');

    const killerId = this.hooks.getSelectedKillerId();
    const killerLabel = killerId
      ? (e.killer.knownOf(PLAYER_ID).find((k) => k.id === killerId)?.name ??
        e.killer.customOf(PLAYER_ID).find((k) => k.id === killerId)?.name ??
        '未配杀招')
      : '未配杀招';

    const recentLogs = e.log.slice(-4);

    this.hudEl.innerHTML = `
      <div class="hud-top-left">
        <div class="hud-strip">
          <div class="hud-time-row">
            <span>第 ${e.clock.day} 日 · ${esc(e.clock.label())}</span>
            <span>${esc(e.weather.label())}</span>
          </div>
          <div class="hud-loc-row">
            <span>${esc(nearestLm)}</span>
            <span style="color:${e.wolves.active ? '#ef836b' : 'var(--text-dim)'}">${esc(tideStr)}</span>
          </div>
        </div>
        <div class="hud-strip hud-obj">
          <div class="hud-obj-title">当前要务</div>
          ${objs.map((o) => `<div class="hud-obj-item">· ${esc(o.text)}${o.progress ? ` <span style="color:var(--gold)">(${esc(o.progress)})</span>` : ''}${o.hint ? `<div class="hud-obj-hint">${esc(o.hint)}</div>` : ''}</div>`).join('')}
        </div>
      </div>

      <div class="hud-top-right">
        <div class="hud-menu-bar">
          <button class="btn btn-sm" data-open="aperture">空窍</button>
          <button class="btn btn-sm" data-open="gu">蛊虫</button>
          <button class="btn btn-sm" data-open="refinement">炼蛊</button>
          <button class="btn btn-sm" data-open="codex">图鉴</button>
          <button class="btn btn-sm" data-open="map">舆图</button>
          <button class="btn btn-sm" data-open="log">纪事</button>
          <button class="btn btn-sm" data-mute="1">${this.sound.muted ? '静音' : '声'}</button>
        </div>
        <div class="hud-metrics">${metrics.fps} FPS · ${metrics.frameMs}ms · DC ${metrics.drawCalls} · ${metrics.workerThreads}T CPU${metrics.gtao ? ' · GTAO' : ''} · ${metrics.msaa}×MSAA</div>
      </div>

      ${
        locked && locked.alive
          ? `<div class="hud-target">
              <div class="hud-target-name">${esc(locked.name)} <span class="tag">${locked.rankPower.toFixed(1)} 阶战力</span></div>
              <div class="gauge-track"><div class="gauge-fill" style="width:${Math.max(0, (locked.hp / locked.maxHp) * 100)}%;background:var(--cinnabar)"></div></div>
            </div>`
          : ''
      }

      ${toastShow ? `<div class="hud-toast">${esc(this.toastText)}</div>` : ''}

      ${
        prompt && !this.isBlockingInput
          ? `<div class="hud-prompt${bank === null ? '' : ' with-moon'}" id="hud-interact-btn">[E] ${esc(prompt.label)}</div>`
          : ''
      }

      <div class="hud-bottom-left">
        <div class="hud-char-head">
          <span class="hud-char-name">${esc(p.name)}</span>
          <span class="hud-stage-tag">${esc(stageStr)}</span>
        </div>
        <div class="gauge-row">
          <div class="gauge-head"><span>气血</span><span>${hp.toFixed(0)} / ${maxHp.toFixed(0)}</span></div>
          <div class="gauge-track"><div class="gauge-fill" style="width:${(hp / Math.max(1, maxHp)) * 100}%;background:#b84839"></div></div>
        </div>
        <div class="gauge-row">
          <div class="gauge-head"><span>${ap.awakened ? `真元海（${ap.aptitudePercent}%${ap.purifyHoursLeft > 0 ? '·提纯' : ''}）` : '空窍未开'}</span><span>${ap.awakened ? `${ap.essence.toFixed(0)} / ${cap.toFixed(0)}` : '—'}</span></div>
          <div class="gauge-track"><div class="gauge-fill" style="width:${essPct}%;background:${essCol}"></div></div>
        </div>
        <div class="gauge-row" style="margin-bottom:0">
          <div class="gauge-head"><span>气力</span><span>${stam.toFixed(0)}%</span></div>
          <div class="gauge-track"><div class="gauge-fill" style="width:${stam}%;background:#b89c5a"></div></div>
        </div>
        <div class="hud-stone-row">
          <span>元石：${stones} 块</span>
          <span>窍壁：${ap.wallProgress.toFixed(0)}%</span>
        </div>
      </div>

      <div class="hud-hotbar">
        ${bankHint}
        ${slotsHtml}
        <div class="slot" data-killer="1" style="border-color:rgba(210,177,110,0.45)">
          <div class="slot-key"><span>Q</span><span>杀招</span></div>
          <div class="slot-name">${esc(killerLabel)}</div>
          <div class="slot-meta">组合催动</div>
        </div>
      </div>

      <div class="hud-controls-hint">WASD 移动 · Shift 奔跑 · 右键拖动视角 · 左键挥击 · 1-4 催蛊 · Space 闪避 · F 锁定 · R 握石汲元 · Tab 面板</div>

      <div class="hud-log">
        ${recentLogs.map((l) => `<div class="log-line ${l.kind}">[D${l.day}] ${esc(l.text)}</div>`).join('')}
      </div>
    `;

    this.hudEl.querySelectorAll<HTMLButtonElement>('[data-open]').forEach((b) => {
      b.onclick = () => this.openPanel(b.dataset.open as PanelTab);
    });
    const muteBtn = this.hudEl.querySelector<HTMLButtonElement>('[data-mute]');
    if (muteBtn) {
      muteBtn.onclick = () => {
        this.sound.unlock();
        this.sound.toggleMute();
        this.renderHudNow(prompt, lockTargetId);
      };
    }
    this.hudEl.querySelectorAll<HTMLElement>('[data-slot]').forEach((s) => {
      s.onclick = () => this.hooks.onUseHotbarSlot(Number(s.dataset.slot));
    });
    const qSlot = this.hudEl.querySelector<HTMLElement>('[data-killer]');
    if (qSlot) qSlot.onclick = () => this.hooks.onUseKillerMove();
    const intBtn = this.hudEl.querySelector<HTMLElement>('#hud-interact-btn');
    if (intBtn && prompt) intBtn.onclick = () => prompt.run();
  }

  // ------------------------------------------------------------------ Modals (Dialogue, Starter, Door, Tabbed Panels)

  private renderModal(): void {
    this.hooks.onInterruptAim();
    this.apertureView?.setActive(false);
    this.codexView?.setActive(false);

    if (this.activeDialogue) {
      this.renderDialoguePopup();
      return;
    }
    if (this.starterPopupOpen) {
      this.renderStarterPopup();
      return;
    }
    if (this.doorPopupOpen) {
      this.renderDoorPopup();
      return;
    }
    if (!this.activePanel) {
      this.modalEl.innerHTML = '';
      return;
    }

    const tabs: { id: PanelTab; label: string }[] = [
      { id: 'aperture', label: '空窍修行' },
      { id: 'gu', label: '蛊虫' },
      { id: 'refinement', label: '炼蛊' },
      { id: 'killer', label: '杀招' },
      { id: 'inventory', label: '行囊' },
      ...(this.activeShopNpcId ? [{ id: 'shop' as PanelTab, label: '交易' }] : []),
      { id: 'codex', label: '图鉴' },
      { id: 'map', label: '舆图' },
      { id: 'relations', label: '人物势力' },
      { id: 'log', label: '纪事存盘' },
    ];

    this.modalEl.innerHTML = `
      <div class="modal-backdrop" id="modal-bg">
        <div class="modal-window${this.activePanel === 'map' ? ' is-chart' : this.activePanel === 'aperture' ? ' is-aperture' : ''}">
          <div class="modal-header">
            <div class="modal-tabs">
              ${tabs.map((t) => `<button class="tab-btn ${this.activePanel === t.id ? 'active' : ''}" data-tab="${t.id}">${t.label}</button>`).join('')}
            </div>
            <button class="btn btn-sm" id="modal-close">闭卷 [Esc]</button>
          </div>
          <div class="modal-body" id="modal-content"></div>
        </div>
      </div>`;

    this.modalEl.querySelector('#modal-close')?.addEventListener('click', () => this.closeAllModals());
    this.modalEl.querySelector('#modal-bg')?.addEventListener('click', (ev) => {
      if ((ev.target as HTMLElement).id === 'modal-bg') this.closeAllModals();
    });
    this.modalEl.querySelectorAll<HTMLButtonElement>('[data-tab]').forEach((b) => {
      b.onclick = () => this.openPanel(b.dataset.tab as PanelTab);
    });

    const body = this.modalEl.querySelector<HTMLElement>('#modal-content')!;
    switch (this.activePanel) {
      case 'aperture': this.fillAperture(body); break;
      case 'gu': this.fillGu(body); break;
      case 'refinement': this.fillRefinement(body); break;
      case 'killer': this.fillKiller(body); break;
      case 'inventory': this.fillInventory(body); break;
      case 'shop': this.fillShop(body); break;
      case 'codex': this.fillCodex(body); break;
      case 'map': this.fillMap(body); break;
      case 'relations': this.fillRelations(body); break;
      case 'log': this.fillLog(body); break;
    }
  }

  private renderDialoguePopup(): void {
    const dlg = this.activeDialogue!;
    const npc = this.engine.character(dlg.npcId);
    const info = npc ? perceive(this.engine, npc).join('　|　') : '';
    this.modalEl.innerHTML = `
      <div class="dialogue-box">
        <div class="dialogue-speaker">
          <span>${esc(dlg.node.speaker)}${dlg.node.title ? ` <span class="tag gold">${esc(dlg.node.title)}</span>` : ''}</span>
          <span class="dialogue-perceive">${esc(info)}</span>
        </div>
        <div class="dialogue-text">${esc(dlg.node.text)}</div>
        <div class="dialogue-options">
          ${dlg.node.options.map((o) => `<button class="dialogue-opt" data-opt="${esc(o.id)}">${esc(o.label)}</button>`).join('')}
        </div>
      </div>`;

    this.modalEl.querySelectorAll<HTMLButtonElement>('[data-opt]').forEach((b) => {
      b.onclick = () => {
        this.sound.playChime('ui');
        const out = chooseOption(this.engine, dlg.npcId, b.dataset.opt!);
        if (out.open === 'shop') {
          this.activeShopNpcId = dlg.npcId;
          this.openPanel('shop');
          return;
        }
        if (out.open === 'starter') {
          this.activeDialogue = null;
          this.starterPopupOpen = true;
          this.renderModal();
          return;
        }
        if (out.open === 'study') {
          this.openPanel('refinement');
          return;
        }
        if (out.node.closed) {
          this.closeAllModals();
        } else {
          this.activeDialogue = { npcId: dlg.npcId, node: out.node };
          this.renderModal();
        }
      };
    });
  }

  private renderStarterPopup(): void {
    this.modalEl.innerHTML = `
      <div class="modal-backdrop">
        <div class="modal-window" style="height:auto;max-height:82vh;width:min(740px,92vw)">
          <div class="modal-header">
            <span style="font-family:var(--font-serif);font-size:18px;color:var(--gold)">族学赐蛊 · 四选一（入门蛊虫）</span>
            <button class="btn btn-sm" id="st-close">暂缓</button>
          </div>
          <div class="modal-body">
            <p style="color:var(--text-dim);margin-top:0">家老提醒：蛊虫是活物，领走后必须先打坐<strong>炼化</strong>才能催动，还要按时准备对应食料喂养。另附族学入学例钱 10 块元石。</p>
            <div class="split-even">
              ${STARTER_GU.map((id) => {
                const g = getGu(id);
                const food = getItem(g.foodItemId);
                return `
                  <div class="panel-card">
                    <div class="card-title"><span>${esc(g.name)}</span><span class="tag jade">${g.rank}转 · ${esc(g.functionType)}</span></div>
                    <div style="font-size:12px;color:var(--text-dim);margin-bottom:6px">${esc(g.activationCondition)}</div>
                    <div style="font-size:11.5px;color:var(--gold)">真元消耗：${g.activationCost}　|　食料：${esc(food.name)}（每 ${g.feedingIntervalDays} 日）</div>
                    <div class="btn-row"><button class="btn btn-primary btn-sm" data-pick="${id}">领取此蛊</button></div>
                  </div>`;
              }).join('')}
            </div>
          </div>
        </div>
      </div>`;
    this.modalEl.querySelector('#st-close')?.addEventListener('click', () => this.closeAllModals());
    this.modalEl.querySelectorAll<HTMLButtonElement>('[data-pick]').forEach((b) => {
      b.onclick = () => {
        const r = act.takeStarterGu(this.engine, b.dataset.pick!);
        this.closeAllModals();
        this.toast(r.ok ? `已领得${getGu(b.dataset.pick!).name}，请在「蛊虫」面板炼化并定为本命蛊。` : r.reason);
      };
    });
  }

  private renderDoorPopup(): void {
    const inh = this.engine.inheritance.state;
    const canClaim = this.engine.inheritance.canReachVase();
    this.modalEl.innerHTML = `
      <div class="modal-backdrop">
        <div class="modal-window" style="height:auto;max-height:85vh;width:min(600px,92vw)">
          <div class="modal-header">
            <span style="font-family:var(--font-serif);font-size:18px;color:var(--gold)">花酒行者遗藏 · 石门与地藏花</span>
            <button class="btn btn-sm" id="door-close">离开</button>
          </div>
          <div class="modal-body">
            ${
              !inh.guardianDefeated && !inh.guardianBypassed
                ? `<div class="panel-card">
                    <div class="card-title"><span>裂缝守卫 · 裂牙老豕</span><span class="tag warn">守在缝口</span></div>
                    <p style="color:var(--text-dim)">一头獠牙残缺的巨型老猪盘踞在石缝前。你可以正面击杀，也可设法绕过：</p>
                    <div class="btn-row">
                      <button class="btn btn-sm" data-door-act="lure">抛三份野猪肉引开</button>
                      <button class="btn btn-sm" data-door-act="sneak">借隐鳞蛊潜过</button>
                    </div>
                  </div>`
                : ''
            }
            ${
              !inh.doorOpen
                ? `<div class="panel-card">
                    <div class="card-title"><span>石门题诗</span><span class="tag gold">机关谜题</span></div>
                    <pre style="font-family:var(--font-serif);font-size:16px;color:#f3e5c3;line-height:1.8;margin:8px 0">${esc(DOOR_POEM)}</pre>
                    <div style="font-size:12px;color:var(--text-dim);margin-bottom:8px">按错会触发毒镖，连错三次机关将暂时锁死。</div>
                    <div class="btn-row">
                      ${DOOR_CHOICES.map((c, i) => `<button class="btn btn-sm" data-door-choice="${i}">${esc(c.label)}</button>`).join('')}
                    </div>
                  </div>`
                : `<div class="panel-card">
                    <div class="card-title"><span>石门已开 · 地藏花蛊</span><span class="tag jade">${inh.claimedBy ? '已取空' : '花苞紧闭'}</span></div>
                    ${
                      inh.claimedBy
                        ? `<p style="color:var(--text-dim)">花苞已空，先来一步的人早已把宝物取走了（得主：${esc(this.engine.character(inh.claimedBy)?.name ?? inh.claimedBy)}）。</p>`
                        : `<p>石室深处盛开着一朵金石质感的花苞——正是储藏之蛊「地藏花」。</p>
                           <button class="btn btn-primary" data-door-act="claim" ${canClaim ? '' : 'disabled'}>开启地藏花，收取遗藏</button>`
                    }
                  </div>`
            }
          </div>
        </div>
      </div>`;
    this.modalEl.querySelector('#door-close')?.addEventListener('click', () => this.closeAllModals());
    this.modalEl.querySelectorAll<HTMLButtonElement>('[data-door-choice]').forEach((b) => {
      b.onclick = () => {
        const r = act.tryDoor(this.engine, Number(b.dataset.doorChoice));
        this.toast(r.ok ? '石门轰然开启！' : r.reason);
        this.renderModal();
      };
    });
    this.modalEl.querySelectorAll<HTMLButtonElement>('[data-door-act]').forEach((b) => {
      b.onclick = () => {
        const a = b.dataset.doorAct;
        const r = a === 'lure' ? act.lureGuardian(this.engine) : a === 'sneak' ? act.sneakPastGuardian(this.engine) : act.claimInheritance(this.engine);
        this.toast(r.ok ? (a === 'claim' ? '地藏花绽开，白豕蛊与酒虫已入行囊！' : '老豕已被绕过！') : r.reason);
        this.renderModal();
      };
    });
  }

  // ------------------------------------------------------------------ Tab 1: Aperture (3D Inner View)

  private fillAperture(body: HTMLElement): void {
    const ap = this.engine.player.aperture;
    const cap = ap.awakened ? maxEssence(ap) : 0;
    const stones = this.engine.inv.stones(this.engine.player.inventory);
    const bt = canBreakthrough(ap, stones);
    const qual = ap.awakened ? qualityMultiplier(ap) : 0;
    const inAperture = this.engine.gu.refinedOf(PLAYER_ID);

    body.innerHTML = `
      <div class="split-2">
        <div>
          <canvas class="canvas-stage" id="aperture-3d-canvas"></canvas>
          <div style="font-size:11.5px;color:var(--text-dim);margin-top:6px;line-height:1.5">
            空窍三维内视：真元海液面随真实容量（成数）升降，色泽随转数由青铜转赤铁；已入窍蛊虫环绕真元海游弋。
          </div>
        </div>
        <div>
          <div class="panel-card">
            <div class="card-title">
              <span>${ap.awakened ? `${RANK_NAMES[ap.rank]}${SUBSTAGE_NAMES[ap.subStage]}` : '尚未开窍'}</span>
              <span class="tag jade">${esc(APTITUDE_LABELS[ap.aptitudeGrade])}</span>
            </div>
            <div class="kv-grid">
              <div class="kv-k">真元量（容量上限）</div><div class="kv-v">${ap.awakened ? `${ap.essence.toFixed(1)} / ${cap.toFixed(0)}（${ap.aptitudePercent}%）` : '—'}</div>
              <div class="kv-k">真元质（催蛊省耗倍率）</div><div class="kv-v">${ap.awakened ? `${RANK_ESSENCE_NAMES[ap.rank]} ×${qual.toFixed(2)}${ap.purifyHoursLeft > 0 ? `（提纯余 ${ap.purifyHoursLeft.toFixed(1)} 时）` : ''}` : '—'}</div>
              <div class="kv-k">窍壁温养进度</div><div class="kv-v">${ap.wallProgress.toFixed(1)}%</div>
              <div class="kv-k">随身元石</div><div class="kv-v">${stones} 块</div>
              ${ap.aptitudeGrade === 'TEN_EXTREME' ? `<div class="kv-k" style="color:#ef836b">十绝体胀窍压迫</div><div class="kv-v" style="color:#ef836b">${ap.pressure.toFixed(0)} / 100</div>` : ''}
            </div>
            <div class="gauge-track" style="height:9px;margin-top:4px"><div class="gauge-fill" style="width:${ap.wallProgress}%;background:var(--jade)"></div></div>
          </div>

          <div class="panel-card">
            <div class="card-title"><span>打坐温养 · 汲石 · 破境</span></div>
            <div style="font-size:12px;color:var(--text-dim);margin-bottom:8px">
              本界并无杀怪经验升级。唯有以真元海日日洗刷窍壁，积攒底蕴，方可破阶、冲转。
            </div>
            <div class="btn-row">
              <button class="btn btn-primary btn-sm" data-ap="med1" ${ap.awakened ? '' : 'disabled'}>打坐温养 2 时</button>
              <button class="btn btn-primary btn-sm" data-ap="med4" ${ap.awakened ? '' : 'disabled'}>配元石深修 6 时</button>
              <button class="btn btn-sm" data-ap="stone1" ${ap.awakened && stones > 0 ? '' : 'disabled'}>握石汲元 (1块)</button>
              <button class="btn btn-sm" data-ap="stone5" ${ap.awakened && stones >= 5 ? '' : 'disabled'}>连汲 5 块</button>
            </div>
            <div class="btn-row">
              <button class="btn btn-primary btn-sm" data-ap="break" ${bt.ok ? '' : 'disabled'}>${ap.subStage === 'peak' ? '消耗 5 元石·冲转突破' : '破开窍壁·晋升小阶'}</button>
              <button class="btn btn-sm" data-ap="rest6">调息歇息 6 时</button>
              <button class="btn btn-sm" data-ap="dawn">歇至次日卯时</button>
            </div>
            ${!bt.ok && ap.awakened ? `<div style="font-size:11.5px;color:var(--text-dim);margin-top:6px">破境条件：${esc(bt.reasons.join('；'))}</div>` : ''}
          </div>

          <div class="panel-card">
            <div class="card-title"><span>窍中蛊虫</span><span class="tag jade">${inAperture.length} 只</span></div>
            ${inAperture.length === 0
              ? '<div style="font-size:12px;color:var(--text-dim)">真元海中尚无蛊虫游弋。</div>'
              : inAperture
                  .map((g) => {
                    const def = getGu(g.definitionId);
                    const st = this.engine.gu.status(g);
                    return `<div class="ap-gu-row"><span>${esc(def.name)}${g.isVital ? ' <span class="tag gold">本命蛊</span>' : ''}</span><span class="ap-gu-state">${def.rank} 转 · ${GU_STATUS_LABEL[st] ?? st} · 生命 ${g.health.toFixed(0)}%</span></div>`;
                  })
                  .join('')}
          </div>
        </div>
      </div>`;
    const canvas = body.querySelector<HTMLCanvasElement>('#aperture-3d-canvas')!;
    this.apertureView = new ApertureRenderer(canvas);
    this.apertureView.setActive(true);

    body.querySelectorAll<HTMLButtonElement>('[data-ap]').forEach((b) => {
      b.onclick = () => {
        const k = b.dataset.ap;
        if (k === 'med1' || k === 'med4') {
          const r = act.meditate(this.engine, k === 'med1' ? 2 : 6, k === 'med4');
          if (r.ok) this.apertureView?.triggerWash();
          this.toast(r.ok ? r.summary : r.reason);
        } else if (k === 'stone1' || k === 'stone5') {
          const r = act.absorbCarriedStones(this.engine, k === 'stone1' ? 1 : 5);
          this.toast(r.ok ? `汲取了 ${r.used} 块元石中的天然真元。` : r.reason);
        } else if (k === 'break') {
          const r = act.attemptBreakthrough(this.engine);
          if (r.ok) this.sound.playChime('breakthrough');
          this.toast(r.ok ? '窍壁洞开，修为更进一步！' : r.reason);
        } else if (k === 'rest6') {
          const r = act.restUntil(this.engine, (this.engine.clock.hour + 6) % 24);
          this.toast(r.ok ? '歇息了三个时辰，气血与真元渐复。' : r.reason);
        } else if (k === 'dawn') {
          const r = act.restUntil(this.engine, 6);
          this.toast(r.ok ? '一夜过去，山中晨岚漫起。' : r.reason);
        }
        this.fillAperture(body);
      };
    });
  }

  // ------------------------------------------------------------------ Tab 2: Gu Management

  private fillGu(body: HTMLElement): void {
    const owned = this.engine.gu.ownedBy(PLAYER_ID, true);
    if (owned.length === 0) {
      body.innerHTML = `<div class="panel-card">空窍中尚无蛊虫。完成开窍大典后，可往古月学堂向家老领取入门蛊虫。</div>`;
      return;
    }
    body.innerHTML = owned
      .map((g) => {
        const def = getGu(g.definitionId);
        const food = getItem(def.foodItemId);
        const haveFood = this.engine.inv.count(this.engine.player.inventory, def.foodItemId);
        const st = this.engine.gu.status(g);
        const slotIdx = this.engine.player.hotbar.indexOf(g.instanceId);
        return `
          <div class="panel-card">
            <div class="card-title">
              <span>${esc(def.name)} <span class="tag">${def.rank}转·${esc(def.path)}</span>${g.isVital ? '<span class="tag gold">本命蛊</span>' : ''}${slotIdx >= 0 ? `<span class="tag jade">槽位 ${slotIdx + 1}</span>` : ''}</span>
              <span class="tag ${st === 'healthy' ? 'jade' : 'warn'}">${GU_STATUS_LABEL[st] ?? st} · 生命 ${g.health.toFixed(0)}%</span>
            </div>
            <div style="font-size:12px;color:var(--text-dim);margin-bottom:6px">${esc(def.activationCondition)}</div>
            <div style="font-size:12px;color:var(--text-main);display:flex;gap:16px;flex-wrap:wrap">
              <span>炼化进度：<strong>${g.refinedProgress.toFixed(0)}%</strong></span>
              <span>饱食度：<strong>${g.satiety.toFixed(0)}%</strong></span>
              <span>食料：${esc(food.name)}（行囊有 ${haveFood} 份）</span>
              <span>基础真元耗：${def.activationCost}</span>
            </div>
            <div class="btn-row">
              ${g.refinedProgress < 100 && g.alive ? `<button class="btn btn-primary btn-sm" data-gu-act="refine" data-id="${g.instanceId}">打坐炼化 (2时)</button>` : ''}
              ${g.alive ? `<button class="btn btn-sm" data-gu-act="feed" data-id="${g.instanceId}" ${haveFood > 0 ? '' : 'disabled'}>喂食 ${esc(food.name)}</button>` : ''}
              ${g.alive && g.refinedProgress >= 100 && !this.engine.player.aperture.vitalGuId ? `<button class="btn btn-sm" data-gu-act="vital" data-id="${g.instanceId}">定为本命蛊</button>` : ''}
              ${g.alive && g.refinedProgress >= 100 && def.effect.kind === 'purify' ? `<button class="btn btn-primary btn-sm" data-gu-act="purify" data-id="${g.instanceId}">催动提纯真元</button>` : ''}
              ${g.alive ? [0, 1, 2, 3].map((s) => `<button class="btn btn-sm" data-gu-slot="${s}" data-id="${g.instanceId}">装槽${s + 1}</button>`).join('') : ''}
              <button class="btn btn-sm" data-gu-codex="${def.id}">3D 检视</button>
            </div>
          </div>`;
      })
      .join('');

    body.querySelectorAll<HTMLButtonElement>('[data-gu-act]').forEach((b) => {
      b.onclick = () => {
        const id = b.dataset.id!;
        const a = b.dataset.guAct;
        const r =
          a === 'refine'
            ? act.refineGuSession(this.engine, id)
            : a === 'feed'
              ? act.feedGu(this.engine, id)
              : a === 'vital'
                ? act.setVitalGu(this.engine, id)
                : act.useLiquorWorm(this.engine, id);
        this.toast(r.ok ? (a === 'feed' ? '已喂食蛊虫，它安分了下来。' : a === 'refine' ? '炼化进益。' : '已成。') : r.reason);
        this.fillGu(body);
      };
    });
    body.querySelectorAll<HTMLButtonElement>('[data-gu-slot]').forEach((b) => {
      b.onclick = () => {
        const slot = Number(b.dataset.guSlot);
        const id = b.dataset.id!;
        const hb = this.engine.player.hotbar;
        while (hb.length <= slot) hb.push('');
        const prev = hb.indexOf(id);
        if (prev >= 0) hb[prev] = '';
        hb[slot] = id;
        this.toast(`已配入快捷键 ${slot + 1}。`);
        this.fillGu(body);
      };
    });
    body.querySelectorAll<HTMLButtonElement>('[data-gu-codex]').forEach((b) => {
      b.onclick = () => {
        this.selectedCodexGu = b.dataset.guCodex!;
        this.openPanel('codex');
      };
    });
  }

  // ------------------------------------------------------------------ Tab 3: Refinement

  private fillRefinement(body: HTMLElement): void {
    const known = this.engine.refinement.knownRecipes(PLAYER_ID);
    const att = this.engine.refinement.getAttainment(PLAYER_ID);
    const inCham = act.inChamber(this.engine);

    // Fragments in inventory that can be studied
    const carriedFrags = RECIPES_BY_FRAGMENT.filter((f) => this.engine.inv.count(this.engine.player.inventory, f.itemId) > 0);

    body.innerHTML = `
      <div class="panel-card" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">
        <div>炼道造诣：<strong>${att.toFixed(1)} / 100</strong>　|　当前环境：<strong>${inCham ? '古月蛊室（成算加成）' : '野外/普通处所'}</strong></div>
        <label style="cursor:pointer"><input type="checkbox" id="ref-cat" ${this.refineCatalyst ? 'checked' : ''}/> 启用触媒（若有）</label>
      </div>
      ${
        carriedFrags.length > 0
          ? `<div class="panel-card">
              <div class="card-title"><span>可参详的残方与玉简</span></div>
              <div class="btn-row">
                ${[...new Set(carriedFrags.map((f) => f.itemId))].map((id) => `<button class="btn btn-sm btn-primary" data-frag="${id}">研读「${esc(getItem(id).name)}」</button>`).join('')}
              </div>
            </div>`
          : ''
      }
      ${
        known.length === 0
          ? `<div class="panel-card">尚未习得任何蛊方。请前往古月学堂领蛊并习得族学基础蛊方。</div>`
          : known
              .map(({ recipe, completeness }) => {
                const ch = this.engine.refinement.chance(PLAYER_ID, recipe, inCham, this.refineCatalyst, this.engine.player.aperture);
                const outGu = getGu(recipe.outputGu);
                const guReq = recipe.guInputs.map((id) => `${getGu(id).name}×1`).join('、') || '无需主蛊';
                const matReq = recipe.materials
                  .map(({ itemId, qty }) => `${getItem(itemId).name}×${qty}（有${this.engine.inv.count(this.engine.player.inventory, itemId)}）`)
                  .join('、');
                return `
                  <div class="panel-card">
                    <div class="card-title">
                      <span>${esc(recipe.name)} → ${esc(outGu.name)}（${outGu.rank}转）</span>
                      <span class="tag ${ch.total >= 0.6 ? 'jade' : 'warn'}">成算 ${(ch.total * 100).toFixed(0)}%</span>
                    </div>
                    <div style="font-size:12px;color:var(--text-dim);margin-bottom:6px">
                      残方完整度：<strong>${(completeness * 100).toFixed(0)}%</strong>　|　主蛊：${esc(guReq)}　|　辅材：${esc(matReq)}　|　耗真元：${recipe.essenceCost}
                    </div>
                    <div style="font-size:11.5px;color:var(--gold);margin-bottom:6px">
                      概率拆解：基础 ${(ch.base * 100).toFixed(0)}% + 造诣 ${(ch.attainment * 100).toFixed(0)}% + 完整度 ${(ch.completeness * 100).toFixed(0)}% + 环境 ${(ch.environment * 100).toFixed(0)}% + 触媒 ${(ch.catalyst * 100).toFixed(0)}% − 跨转 ${(ch.rankPenalty * 100).toFixed(0)}%
                    </div>
                    <div style="font-size:11.5px;color:var(--text-dim)">流程：${recipe.process.map(esc).join(' → ')}</div>
                    <div class="btn-row">
                      ${completeness < 0.99 ? `<button class="btn btn-sm" data-study="${recipe.id}">研读补全 (2时)</button>` : ''}
                      <button class="btn btn-primary btn-sm" data-refine="${recipe.id}">开炉炼蛊</button>
                    </div>
                  </div>`;
              })
              .join('')
      }`;

    body.querySelector<HTMLInputElement>('#ref-cat')?.addEventListener('change', (ev) => {
      this.refineCatalyst = (ev.target as HTMLInputElement).checked;
      this.fillRefinement(body);
    });
    body.querySelectorAll<HTMLButtonElement>('[data-frag]').forEach((b) => {
      b.onclick = () => {
        const r = act.studyFragment(this.engine, b.dataset.frag!);
        this.toast(r.reason);
        this.fillRefinement(body);
      };
    });
    body.querySelectorAll<HTMLButtonElement>('[data-study]').forEach((b) => {
      b.onclick = () => {
        const r = act.studyRecipe(this.engine, b.dataset.study!, 2);
        this.toast(r.ok ? r.reason || '研读了一番，对蛊方理解更深。' : r.reason);
        this.fillRefinement(body);
      };
    });
    body.querySelectorAll<HTMLButtonElement>('[data-refine]').forEach((b) => {
      b.onclick = () => {
        const r = act.refineRecipe(this.engine, b.dataset.refine!, this.refineCatalyst);
        if (r.ok) this.sound.playChime(r.success ? 'refineOk' : 'refineFail');
        this.toast(r.reason);
        this.fillRefinement(body);
      };
    });
  }

  // ------------------------------------------------------------------ Tab 4: Killer Moves & Custom Designer

  private fillKiller(body: HTMLElement): void {
    const known = this.engine.killer.knownOf(PLAYER_ID);
    const custom = this.engine.killer.customOf(PLAYER_ID);
    const refinedIds = [...new Set(this.engine.gu.refinedOf(PLAYER_ID).map((g) => g.definitionId))];
    if (refinedIds.length > 0 && !refinedIds.includes(this.customCore)) this.customCore = refinedIds[0];
    const selectedId = this.hooks.getSelectedKillerId();

    const draftSpec = {
      name: this.customName.trim() || '无名杀招',
      coreGuId: this.customCore,
      supportGuIds: this.customSupports.filter((id) => id !== this.customCore),
      sequence: [this.customCore, ...this.customSupports.filter((id) => id !== this.customCore)],
      costMul: 1.2,
      powerMul: Math.min(2.2, 1 + this.customSupports.length * 0.45),
    };
    const check = validateCustomMove(draftSpec, refinedIds);

    body.innerHTML = `
      <div class="split-even">
        <div>
          <div class="panel-card">
            <div class="card-title"><span>已习得杀招（配入 Q 键）</span></div>
            ${
              known.length + custom.length === 0
                ? `<div style="color:var(--text-dim)">尚未掌握杀招。炼化两只以上相配蛊虫，或在右侧自创合法杀招。</div>`
                : [
                    ...known.map((m) => ({ id: m.id, name: m.name, desc: m.description, parts: m.guIds.map((g) => getGu(g).name).join(' + ') })),
                    ...custom.map((m) => ({ id: m.id, name: `${m.name}（自创）`, desc: `倍率 ×${m.powerMul.toFixed(2)} · 耗元 ×${m.costMul.toFixed(2)}`, parts: m.sequence.map((g) => getGu(g).name).join(' → ') })),
                  ]
                    .map(
                      (m) => `
                      <div class="panel-card" style="margin-bottom:8px">
                        <div class="card-title" style="font-size:14px"><span>${esc(m.name)}</span>${selectedId === m.id ? '<span class="tag jade">当前装备</span>' : ''}</div>
                        <div style="font-size:11.5px;color:var(--gold)">${esc(m.parts)}</div>
                        <div style="font-size:11.5px;color:var(--text-dim);margin-top:3px">${esc(m.desc)}</div>
                        <div class="btn-row"><button class="btn btn-sm ${selectedId === m.id ? 'btn-primary' : ''}" data-eq-km="${m.id}">设为 Q 键杀招</button></div>
                      </div>`,
                    )
                    .join('')
            }
          </div>
        </div>
        <div>
          <div class="panel-card">
            <div class="card-title"><span>自创杀招工坊</span><span class="tag ${check.ok ? 'jade' : 'warn'}">${check.ok ? '结构合法' : '不合法'}</span></div>
            <label class="field-label">杀招名号</label>
            <input class="ink-input" id="km-name" value="${esc(this.customName)}" maxlength="12" />
            <label class="field-label" style="margin-top:8px">核心蛊（需已炼化）</label>
            <select class="ink-select" id="km-core">
              ${refinedIds.length === 0 ? '<option value="">（尚无已炼化蛊虫）</option>' : refinedIds.map((id) => `<option value="${id}" ${this.customCore === id ? 'selected' : ''}>${esc(getGu(id).name)}</option>`).join('')}
            </select>
            <label class="field-label" style="margin-top:8px">辅助蛊（选 1–3 只）</label>
            <div class="swatch-row">
              ${refinedIds
                .filter((id) => id !== this.customCore)
                .map((id) => `<button class="swatch-btn ${this.customSupports.includes(id) ? 'active' : ''}" data-sup="${id}">${esc(getGu(id).name)}</button>`)
                .join('') || '<span style="color:var(--text-dim);font-size:12px">至少再炼化一只不同蛊虫</span>'}
            </div>
            <div style="font-size:12px;color:${check.ok ? 'var(--jade-bright)' : '#ef836b'};margin-top:10px">
              ${check.ok ? `基础耗元 ${check.baseCost.toFixed(0)} · 读条 ${check.windupSeconds.toFixed(2)}s · 磨损 ${check.wear}` : check.reasons.map(esc).join('；')}
            </div>
            <div class="btn-row">
              <button class="btn btn-primary btn-sm" id="km-create" ${check.ok ? '' : 'disabled'}>录成杀招</button>
            </div>
          </div>
        </div>
      </div>`;

    body.querySelectorAll<HTMLButtonElement>('[data-eq-km]').forEach((b) => {
      b.onclick = () => {
        this.hooks.setSelectedKillerId(b.dataset.eqKm!);
        this.toast('已装配至 Q 键。');
        this.fillKiller(body);
      };
    });
    body.querySelector<HTMLInputElement>('#km-name')?.addEventListener('input', (ev) => {
      this.customName = (ev.target as HTMLInputElement).value;
    });
    body.querySelector<HTMLSelectElement>('#km-core')?.addEventListener('change', (ev) => {
      this.customCore = (ev.target as HTMLSelectElement).value;
      this.customSupports = this.customSupports.filter((s) => s !== this.customCore);
      this.fillKiller(body);
    });
    body.querySelectorAll<HTMLButtonElement>('[data-sup]').forEach((b) => {
      b.onclick = () => {
        const id = b.dataset.sup!;
        if (this.customSupports.includes(id)) this.customSupports = this.customSupports.filter((x) => x !== id);
        else if (this.customSupports.length < 3) this.customSupports.push(id);
        this.fillKiller(body);
      };
    });
    body.querySelector('#km-create')?.addEventListener('click', () => {
      const r = act.designKillerMove(this.engine, draftSpec);
      this.toast(r.ok ? `自创杀招「${draftSpec.name}」已录入！` : r.reason);
      this.fillKiller(body);
    });
  }

  // ------------------------------------------------------------------ Tab 5: Inventory

  private fillInventory(body: HTMLElement): void {
    const items = Object.entries(this.engine.player.inventory.items).filter(([, q]) => q > 0);
    body.innerHTML = `
      <div class="panel-card">
        <div class="card-title"><span>随身行囊</span><span class="tag gold">元石 ${this.engine.inv.stones(this.engine.player.inventory)} 块</span></div>
        ${
          items.length === 0
            ? `<div style="color:var(--text-dim)">空空如也。</div>`
            : items
                .map(([id, qty]) => {
                  const def = getItem(id);
                  const usable = id === 'healing_salve' || id === 'stabilizing_powder';
                  const readable = RECIPES_BY_FRAGMENT.some((f) => f.itemId === id);
                  return `
                    <div style="display:flex;justify-content:space-between;align-items:center;padding:7px 0;border-bottom:1px solid rgba(196,172,126,0.12)">
                      <div>
                        <strong>${esc(def.name)}</strong> × ${qty}
                        <span class="tag">${esc(def.category)}</span>
                        <div style="font-size:11.5px;color:var(--text-dim)">${esc(def.description)}</div>
                      </div>
                      <div class="btn-row" style="margin:0">
                        ${usable ? `<button class="btn btn-sm btn-primary" data-use="${id}">使用</button>` : ''}
                        ${readable ? `<button class="btn btn-sm btn-primary" data-read="${id}">研读</button>` : ''}
                      </div>
                    </div>`;
                })
                .join('')
        }
      </div>`;

    body.querySelectorAll<HTMLButtonElement>('[data-use]').forEach((b) => {
      b.onclick = () => {
        const r = act.useMedicine(this.engine, b.dataset.use!);
        this.toast(r.reason || '已用。');
        this.fillInventory(body);
      };
    });
    body.querySelectorAll<HTMLButtonElement>('[data-read]').forEach((b) => {
      b.onclick = () => {
        const r = act.studyFragment(this.engine, b.dataset.read!);
        this.toast(r.reason);
        this.fillInventory(body);
      };
    });
  }

  // ------------------------------------------------------------------ Tab 6: Shop Trade

  private fillShop(body: HTMLElement): void {
    const mid = this.activeShopNpcId;
    if (!mid) {
      body.innerHTML = `<div class="panel-card">请先与商人交谈再行买卖。</div>`;
      return;
    }
    const npc = this.engine.character(mid);
    const prof = this.engine.economy.merchantOf(mid);
    if (!npc || !prof) return;

    const myStones = this.engine.inv.stones(this.engine.player.inventory);
    const shopStones = this.engine.inv.stones(npc.inventory);
    const shopItems = Object.entries(npc.inventory.items).filter(([id, q]) => id !== PRIMEVAL_STONE && q > 0);
    const shopGu = this.engine.gu.ownedBy(mid).filter((g) => g.alive && prof.liveGu[g.definitionId]);
    const myItems = Object.entries(this.engine.player.inventory.items).filter(([id, q]) => id !== PRIMEVAL_STONE && q > 0);
    const myGu = this.engine.gu.ownedBy(PLAYER_ID).filter((g) => g.alive);

    body.innerHTML = `
      <div class="panel-card" style="display:flex;justify-content:space-between">
        <span><strong>${esc(npc.name)}</strong>（货款元石：${shopStones}）</span>
        <span style="color:var(--gold)">你的元石：<strong>${myStones} 块</strong></span>
      </div>
      <div class="split-even">
        <div class="panel-card">
          <div class="card-title"><span>买进货物与活蛊</span></div>
          ${shopItems
            .map(([id, qty]) => {
              const q = this.engine.economy.buyPrice(id, mid, this.engine.player);
              return `<div style="display:flex;justify-content:space-between;align-items:center;padding:5px 0;border-bottom:1px solid rgba(196,172,126,0.12)">
                <div><strong>${esc(getItem(id).name)}</strong>（存 ${qty}）<div style="font-size:11px;color:var(--gold)">${q.unit} 元石（供求 ×${(q.supply * q.demand).toFixed(2)}）</div></div>
                <button class="btn btn-sm btn-primary" data-buy="${id}" ${myStones >= q.unit ? '' : 'disabled'}>买 1</button>
              </div>`;
            })
            .join('') || '<div style="color:var(--text-dim)">货架已空。</div>'}
          ${shopGu
            .map((g) => {
              const def = getGu(g.definitionId);
              const price = prof.liveGu[g.definitionId] ?? 20;
              return `<div style="display:flex;justify-content:space-between;align-items:center;padding:6px 0;border-bottom:1px solid rgba(196,172,126,0.12)">
                <div><strong>${esc(def.name)}</strong> <span class="tag jade">活蛊</span><div style="font-size:11px;color:var(--gold)">${price} 元石（买后须炼化）</div></div>
                <button class="btn btn-sm btn-primary" data-buy-gu="${g.instanceId}" ${myStones >= price ? '' : 'disabled'}>购蛊</button>
              </div>`;
            })
            .join('')}
        </div>
        <div class="panel-card">
          <div class="card-title"><span>卖出随身物资与蛊虫</span></div>
          ${myItems
            .map(([id, qty]) => {
              const q = this.engine.economy.sellPrice(id, mid, this.engine.player);
              return `<div style="display:flex;justify-content:space-between;align-items:center;padding:5px 0;border-bottom:1px solid rgba(196,172,126,0.12)">
                <div><strong>${esc(getItem(id).name)}</strong> × ${qty}<div style="font-size:11px;color:var(--text-dim)">收购价 ${q.unit} 元石</div></div>
                <button class="btn btn-sm" data-sell="${id}">卖 1</button>
              </div>`;
            })
            .join('') || '<div style="color:var(--text-dim)">无可售杂物。</div>'}
          ${myGu
            .map((g) => {
              const def = getGu(g.definitionId);
              return `<div style="display:flex;justify-content:space-between;align-items:center;padding:6px 0;border-bottom:1px solid rgba(196,172,126,0.12)">
                <div><strong>${esc(def.name)}</strong>${g.isVital ? '<span class="tag gold">本命禁售</span>' : ''}</div>
                <button class="btn btn-sm btn-danger" data-sell-gu="${g.instanceId}" ${g.isVital ? 'disabled' : ''}>出售</button>
              </div>`;
            })
            .join('')}
        </div>
      </div>`;

    body.querySelectorAll<HTMLButtonElement>('[data-buy]').forEach((b) => {
      b.onclick = () => {
        const r = act.buy(this.engine, mid, b.dataset.buy!, 1);
        this.toast(r.ok ? `以 ${r.total} 元石购入。` : r.reason);
        this.fillShop(body);
      };
    });
    body.querySelectorAll<HTMLButtonElement>('[data-sell]').forEach((b) => {
      b.onclick = () => {
        const r = act.sell(this.engine, mid, b.dataset.sell!, 1);
        this.toast(r.ok ? `售出得 ${r.total} 元石。` : r.reason);
        this.fillShop(body);
      };
    });
    body.querySelectorAll<HTMLButtonElement>('[data-buy-gu]').forEach((b) => {
      b.onclick = () => {
        const r = act.buyLiveGu(this.engine, mid, b.dataset.buyGu!);
        this.toast(r.ok ? `花费 ${r.total} 元石购得活蛊！` : r.reason);
        this.fillShop(body);
      };
    });
    body.querySelectorAll<HTMLButtonElement>('[data-sell-gu]').forEach((b) => {
      b.onclick = () => {
        const r = act.sellLiveGu(this.engine, mid, b.dataset.sellGu!);
        this.toast(r.ok ? `售出活蛊，得 ${r.total} 元石。` : r.reason);
        this.fillShop(body);
      };
    });
  }

  // ------------------------------------------------------------------ Tab 7: 3D Gu Codex

  private fillCodex(body: HTMLElement): void {
    const def = getGu(this.selectedCodexGu);
    const food = getItem(def.foodItemId);
    body.innerHTML = `
      <div class="split-2">
        <div>
          <canvas class="canvas-stage" id="codex-3d-canvas" style="cursor:grab"></canvas>
          <div class="panel-card" style="margin-top:10px">
            <div class="card-title">
              <span>${esc(def.name)}</span>
              <span><span class="tag gold">${def.rank}转</span><span class="tag jade">${esc(def.loreTag)}</span></span>
            </div>
            <div style="font-size:12px;color:var(--text-main);line-height:1.6;margin-bottom:6px">${esc(def.activationCondition)}（考据：${esc(def.canonReference)}）</div>
            <div style="font-size:11.5px;color:var(--gold)">流派：${esc(def.path)} · 职能：${esc(def.functionType)} · 食料：${esc(food.name)} · 耗元：${def.activationCost}</div>
            <div style="font-size:11px;color:var(--text-dim);margin-top:5px">形态考据：${esc(def.appearance)}（左键拖动可 360° 检视三维模型）</div>
          </div>
        </div>
        <div class="codex-list">
          ${GU_DEFINITIONS.map(
            (g) => `
              <button class="codex-item ${g.id === this.selectedCodexGu ? 'active' : ''}" data-cid="${g.id}">
                <span style="font-family:var(--font-serif);font-size:14px">${esc(g.name)}</span>
                <span><span class="tag">${g.rank}转</span><span class="tag">${esc(g.loreTag)}</span></span>
              </button>`,
          ).join('')}
        </div>
      </div>`;

    const canvas = body.querySelector<HTMLCanvasElement>('#codex-3d-canvas')!;
    this.codexView = new GuTurntableRenderer(canvas);
    this.codexView.setActive(true);
    this.codexView.showGu(this.selectedCodexGu);

    body.querySelectorAll<HTMLButtonElement>('[data-cid]').forEach((b) => {
      b.onclick = () => {
        this.selectedCodexGu = b.dataset.cid!;
        this.fillCodex(body);
      };
    });
  }

  // ------------------------------------------------------------------ Tab 8: Qingmao Mountain Map

  private fillMap(body: HTMLElement): void {
    const knowsSite = this.engine.inheritance.knowsSite(PLAYER_ID);
    const knowsRumor = this.engine.inheritance.knowsRumor(PLAYER_ID);
    body.innerHTML = `
      <canvas class="map-canvas" id="qingmao-map" width="${INK_MAP_WIDTH}" height="${INK_MAP_HEIGHT}"></canvas>
      <div class="map-caption">
        <span>青茅山舆图 · 纵横约五百米 × 三百三十米。朱环为自身所在；山川、溪流、山道皆按实地形势绘就。</span>
        <span>${knowsSite ? '已标出花酒行者山缝所在' : knowsRumor ? '曾闻花酒旧事，尚不知山缝确址' : '未知隐秘遗藏'}</span>
      </div>`;

    // Painted from the same height field the 3D world is built from, not from a decorative illustration
    const ids = ['guyue_gate', 'plaza', 'tower', 'academy', 'guChamber', 'shop', 'wineShop', 'springMouth', 'springAltar', 'bridge', 'hunterCamp', 'wolfDen'];
    if (knowsSite) ids.push('fissure');
    paintInkMap(body.querySelector<HTMLCanvasElement>('#qingmao-map')!, this.engine.player.pos.x, this.engine.player.pos.z, ids, knowsRumor);
  }

  // ------------------------------------------------------------------ Tab 9: Relations & Autonomous NPCs

  private fillRelations(body: HTMLElement): void {
    const factions = [...this.engine.economy.factions.values()];
    const npcs = [...this.engine.characters.values()].filter((c) => !c.isPlayer);

    body.innerHTML = `
      <div class="panel-card">
        <div class="card-title"><span>三寨势力声望与警戒</span></div>
        <div class="split-even">
          ${factions
            .map(
              (f) => `<div style="display:flex;justify-content:space-between;padding:4px 0;border-bottom:1px solid rgba(196,172,126,0.12)">
                <span><strong>${esc(f.name)}</strong></span>
                <span>声望 ${f.reputation}　|　警戒 ${f.alarm.toFixed(0)}</span>
              </div>`,
            )
            .join('')}
        </div>
      </div>
      <div class="panel-card">
        <div class="card-title"><span>青茅山众生（信息受限观测）</span></div>
        ${npcs
          .map((n) => {
            const rel = n.relations[PLAYER_ID] ?? 0;
            const info = perceive(this.engine, n);
            return `<div style="padding:7px 0;border-bottom:1px solid rgba(196,172,126,0.12);display:flex;justify-content:space-between;gap:12px">
              <div>
                <strong>${esc(n.name)}</strong> <span class="tag">${esc(n.role)}</span>${!n.alive ? '<span class="tag warn">已故</span>' : ''}
                <div style="font-size:11.5px;color:var(--text-dim);margin-top:2px">${info.map(esc).join('　|　')}</div>
              </div>
              <div style="text-align:right;font-size:12px;color:${rel >= 15 ? 'var(--jade-bright)' : rel <= -15 ? '#ef836b' : 'var(--text-dim)'}">
                好感 ${rel}
              </div>
            </div>`;
          })
          .join('')}
      </div>`;
  }

  // ------------------------------------------------------------------ Tab 10: Chronicle & Save

  private fillLog(body: HTMLElement): void {
    const audit = this.engine.auditAll();
    const entries = [...this.engine.log].reverse().slice(0, 80);
    body.innerHTML = `
      <div class="panel-card">
        <div class="card-title">
          <span>存盘与账本校验</span>
          <span class="tag ${audit.length === 0 ? 'jade' : 'warn'}">${audit.length === 0 ? '账本守恒校验通过' : `发现 ${audit.length} 项异常`}</span>
        </div>
        <div class="btn-row">
          <button class="btn btn-primary btn-sm" id="btn-save">立即存盘</button>
          <button class="btn btn-sm" id="btn-export">导出存档码</button>
          <button class="btn btn-sm" id="btn-import">导入存档码</button>
          <button class="btn btn-danger btn-sm" id="btn-title">返回标题</button>
        </div>
        <textarea class="ink-input" id="save-io" rows="2" placeholder="导出或粘贴校验存档 JSON…" style="margin-top:8px;display:none"></textarea>
      </div>
      <div class="panel-card">
        <div class="card-title"><span>山中纪事</span></div>
        ${entries.map((l) => `<div class="log-line ${l.kind}">[第${l.day}日 ${Math.floor(l.hour)}时] ${esc(l.text)}</div>`).join('')}
      </div>`;

    const io = body.querySelector<HTMLTextAreaElement>('#save-io')!;
    body.querySelector('#btn-save')?.addEventListener('click', () => {
      const ok = this.hooks.onSaveGame();
      this.toast(ok ? '已写入本地存盘（附 FNV-1a 校验）。' : '存盘失败。');
    });
    body.querySelector('#btn-export')?.addEventListener('click', () => {
      io.style.display = 'block';
      io.value = this.hooks.onExportSaveText();
      io.select();
      this.toast('存档码已生成，可复制备份。');
    });
    body.querySelector('#btn-import')?.addEventListener('click', () => {
      if (io.style.display === 'none') {
        io.style.display = 'block';
        io.placeholder = '请在此粘贴存档 JSON 后再点一次「导入存档码」';
        return;
      }
      const res = this.hooks.onLoadSaveText(io.value.trim());
      this.toast(res.ok ? '读档成功！' : `读档拒绝：${res.reason}`);
      if (res.ok) this.closeAllModals();
    });
    body.querySelector('#btn-title')?.addEventListener('click', () => this.showTitle());
  }
}

function nearestLandmarkName(x: number, z: number): string {
  let best = '青茅山野';
  let bestD = 32;
  for (const l of Object.values(LANDMARKS)) {
    const d = Math.hypot(x - l.x, z - l.z);
    if (d < bestD) {
      bestD = d;
      best = l.name;
    }
  }
  return best;
}

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch] ?? ch);
}
