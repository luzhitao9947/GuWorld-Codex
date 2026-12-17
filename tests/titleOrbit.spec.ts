import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GameEngine } from '../src/engine/gameEngine';

type Mode = 'title' | 'create' | 'playing' | 'loading' | 'dead';
type Start = {
  seed: number; name: string; aptitudeGrade: 'A'; aptitudePercent: number;
  appearance: {
    robeOuter: string; robeInner: string; trim: string; sash: string; hair: string;
    skin: string; boots: string; hairStyle: 'topknotLong'; height: number;
    build: number; elderly: boolean; feminine: boolean;
  };
};
type Hooks = {
  onStartNewGame(opts: Start): void; onContinueSave(): boolean;
  onSaveGame(): boolean; onLoadSaveText(text: string): { ok: boolean };
  getMoonBank(): number | null;
};
type Ui = { mode: Mode; hooks: Hooks };
type World = {
  titleFocus: { x: number; z: number } | null; camYaw: number; camPitch: number; camDist: number;
  draws: { time: number; yaw: number; pitch: number; distance: number; focus: World['titleFocus'] }[];
  entityResetCount: number; reconcileCount: number;
};
type Bridge = { ui: Ui; world: World; engine: GameEngine; hold(on: boolean): void };

vi.mock('../src/render/worldScene', () => ({
  WorldScene: class {
    camYaw = 0;
    camPitch = 0.34;
    camDist = 6.2;
    titleFocus: World['titleFocus'] = null;
    entityResetCount = 0;
    reconcileCount = 0;
    draws: World['draws'] = [];
    async buildWorld(_engine: GameEngine, progress: (stage: string) => void) { progress('CPU entry boundary'); }
    clearEntities() { this.entityResetCount += 1; }
    reconcileStairRestore() { this.reconcileCount += 1; }
    setOverlayCovered() {}
    renderFrame(engine: GameEngine) {
      this.draws.push({ time: engine.clock.hour, yaw: this.camYaw, pitch: this.camPitch,
        distance: this.camDist, focus: this.titleFocus });
      return { hitstop: 0 };
    }
  },
}));
vi.mock('../src/render/audio', () => ({ SoundEngine: class { unlock() {} } }));
vi.mock('../src/ui/inkMap', () => ({ scheduleInkMapPrime: () => {} }));
vi.mock('../src/ui/uiController', () => ({
  UiController: class {
    mode: Mode = 'loading';
    activePanel = null;
    activeDialogue = null;
    constructor(_root: unknown, _engine: GameEngine, _sound: unknown, readonly hooks: Hooks) {}
    get isBlockingInput() { return this.mode !== 'playing' || this.activePanel !== null; }
    get modalCovered() { return this.mode === 'playing' && this.activePanel !== null; }
    setEngine() {}
    setLoading() { this.mode = 'loading'; }
    showTitle() { this.mode = 'title'; }
    enterPlay() { this.mode = 'playing'; }
  },
}));

const key = 'guworld_save_v1';
const defaults = [0, 0.34, 6.2];
const titleFocus = { x: -17.5, z: -5 };
const options: Start = {
  seed: 6027136, name: '古月墨', aptitudeGrade: 'A', aptitudePercent: 90,
  appearance: { robeOuter: '#1c1d20', robeInner: '#2e2b2c', trim: '#8a2b25',
    sash: '#4a1b18', hair: '#17171a', skin: '#e6cab0', boots: '#181615',
    hairStyle: 'topknotLong', height: 1.74, build: 1, elderly: false, feminine: false },
};

const orbit = ({ camYaw, camPitch, camDist }: World) => [camYaw, camPitch, camDist];
const event = (type: string, init: Record<string, number> = {}) =>
  Object.assign(new Event(type, { cancelable: true }), init);

// Actual main.ts lifecycle hooks, input listeners, GameEngine and save parser. Fake
// render/DOM boundaries only: document-backed buttons and GL are separate E2E gates.
async function open(storage = new Map<string, string>()) {
  const canvas = new EventTarget();
  const window = new EventTarget() as EventTarget & { __GUWORLD__: Bridge };
  const frames: FrameRequestCallback[] = [];
  vi.stubGlobal('location', { search: '' });
  vi.stubGlobal('window', window);
  vi.stubGlobal('document', { getElementById: () => canvas });
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => storage.set(k, v),
  });
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb));
  vi.resetModules();
  await import('../src/main');
  await vi.dynamicImportSettled();
  const app = window.__GUWORLD__;
  app.hold(true);
  let now = performance.now();
  return { app, storage,
    frame(mode?: Mode) {
      if (mode) app.ui.mode = mode;
      expect(frames.length).toBe(1);
      frames.shift()!(now += 50);
    },
    press() { canvas.dispatchEvent(event('mousedown', { button: 2, clientX: 80, clientY: 100 })); },
    drag(x: number, y: number) { window.dispatchEvent(event('mousemove', { clientX: x, clientY: y })); },
    release() { window.dispatchEvent(event('mouseup', { button: 2 })); },
    wheel(d: number) {
      const e = event('wheel', { deltaY: d, deltaX: 0, deltaMode: 0 });
      canvas.dispatchEvent(e);
      return e.defaultPrevented;
    },
  };
}

afterEach(() => vi.unstubAllGlobals());

describe('same app: title cinematic versus playable camera', () => {
  it('renders the untouched sweeping title and hands a new game the full gameplay defaults', async () => {
    const t = await open();
    const { world: w, ui } = t.app;
    t.frame();
    t.frame('create');
    t.frame('title');
    t.frame('create');
    expect(w.draws).toHaveLength(4);
    for (const frame of w.draws) {
      expect(frame).toMatchObject({ time: 17.45, distance: 15, pitch: 0.1, focus: titleFocus });
    }
    expect(w.draws[3]!.yaw).toBeGreaterThan(w.draws[0]!.yaw);
    ui.hooks.onStartNewGame(options);
    expect(orbit(w)).toEqual(defaults);
    expect(w.titleFocus).toBeNull();
    expect(w.entityResetCount).toBe(1);
    expect(t.app.engine.clock.hour).toBe(17);
    t.frame(); // a queued title callback dispatched after the click cannot reapply it
    expect(orbit(w)).toEqual(defaults);
    expect(w.draws).toHaveLength(4);
  });

  it('cold Continue takes the normal pose, not the cinematic frame or a serialized camera', async () => {
    const t = await open();
    t.frame();
    t.app.ui.hooks.onStartNewGame(options);
    const saved = t.storage.get(key)!;
    const payload = JSON.parse(JSON.parse(saved).payload);
    expect(payload).not.toHaveProperty('camera');
    const c = await open(t.storage);
    c.frame('title');
    expect(c.app.world.camDist).toBe(15);
    expect(c.app.ui.hooks.onContinueSave()).toBe(true);
    expect(orbit(c.app.world)).toEqual(defaults);
    expect(c.app.world.titleFocus).toBeNull();
    expect(c.app.world.reconcileCount).toBe(1);
    expect(c.app.engine.seed).toBe(options.seed);
    expect(c.storage.get(key)).toBe(saved);
  });

  it('restores the last playable zoom/aim after repeated title/create frames and a failed Continue', async () => {
    const t = await open();
    const { world: w, ui } = t.app;
    t.frame();
    ui.hooks.onStartNewGame(options);
    expect(t.wheel(800)).toBe(false);
    t.press(); t.drag(120, 144); t.release();
    const previous = orbit(w);
    [-0.22, 0.538, 9.4].forEach((v, i) => expect(previous[i]).toBeCloseTo(v, 12));
    t.frame('title'); t.frame('create'); t.frame('title');
    const saved = t.storage.get(key)!;
    t.storage.set(key, 'corrupted save');
    expect(ui.hooks.onContinueSave()).toBe(false);
    expect(w.titleFocus).toEqual(titleFocus);
    expect(w.camDist).toBe(15);
    t.frame();
    t.storage.set(key, saved);
    expect(ui.hooks.onContinueSave()).toBe(true);
    expect(orbit(w)).toEqual(previous);
    expect(w.titleFocus).toBeNull();
    expect(t.storage.get(key)).toBe(saved);

    // Take a second snapshot rather than retaining the first one for later loads.
    t.wheel(-200);
    t.press(); t.drag(55, 80); t.release();
    const second = orbit(w);
    expect(second).not.toEqual(previous);
    t.frame('title');
    expect(ui.hooks.onContinueSave()).toBe(true);
    expect(orbit(w)).toEqual(second);
  });

  it('same-session new game resets all axes, even when there was no intervening title frame', async () => {
    const t = await open();
    t.frame();
    const { world: w, ui } = t.app;
    ui.hooks.onStartNewGame(options);
    t.wheel(800);
    t.press(); t.drag(120, 144); t.release();
    ui.mode = 'create'; // real click can arrive before the next animation draw
    ui.hooks.onStartNewGame({ ...options, seed: options.seed + 1 });
    expect(orbit(w)).toEqual(defaults);
    expect(w.titleFocus).toBeNull();
    expect(t.app.engine.seed).toBe(options.seed + 1);
    t.frame('title');
    ui.hooks.onStartNewGame(options);
    expect(orbit(w)).toEqual(defaults);
  });

  it('direct in-play import and dead-screen reload preserve the actual gameplay orbit', async () => {
    const t = await open();
    t.frame();
    const { ui, world: w } = t.app;
    ui.hooks.onStartNewGame(options);
    t.press(); t.drag(45, 122); t.release();
    t.wheel(-100);
    const pose = orbit(w);
    const saved = t.storage.get(key)!;
    expect(ui.hooks.onLoadSaveText('wrong').ok).toBe(false);
    expect(orbit(w)).toEqual(pose);
    expect(ui.hooks.onLoadSaveText(saved).ok).toBe(true);
    expect(orbit(w)).toEqual(pose);
    ui.mode = 'dead';
    expect(ui.hooks.onContinueSave()).toBe(true);
    expect(orbit(w)).toEqual(pose);
    expect(w.titleFocus).toBeNull();
    expect(w.reconcileCount).toBe(2);
  });

  it('title input cannot leak; normal wheel gains, caps, and equipped RMB bank survive handoff', async () => {
    const t = await open();
    t.frame();
    const { ui, world: w } = t.app;
    t.press(); t.drag(180, 140);
    expect(t.wheel(-100)).toBe(false);
    expect(w.camDist).toBe(15);
    t.frame('create');
    ui.hooks.onStartNewGame(options);
    t.drag(220, 160);
    expect(orbit(w)).toEqual(defaults);
    t.release();
    expect(t.wheel(100)).toBe(false);
    expect(w.camDist).toBeCloseTo(6.6, 10);
    t.wheel(1e5); expect(w.camDist).toBe(12.5);
    t.wheel(-1e5); expect(w.camDist).toBe(3.6);
    t.wheel(650); expect(w.camDist).toBeCloseTo(6.2, 10);

    const e = t.app.engine;
    const item = e.gu.spawn('moonlight_gu', 'player', 'storage', 'CPU input witness')!;
    e.player.hotbar[0] = item.instanceId;
    expect(ui.hooks.getMoonBank()).toBeNull();
    t.press(); expect(t.wheel(100)).toBe(false); t.release();
    expect(w.camDist).toBeCloseTo(6.6, 10);
    item.refinedProgress = 100;
    t.press(); expect(t.wheel(-100)).toBe(true);
    expect(ui.hooks.getMoonBank()).toBe(15);
    expect(w.camDist).toBeCloseTo(6.6, 10);
    expect(t.wheel(-31)).toBe(true);
    const prior = orbit(w);
    expect(ui.hooks.onSaveGame()).toBe(true);
    t.frame('title');
    expect(ui.hooks.onContinueSave()).toBe(true);
    expect(orbit(w)).toEqual(prior);
    expect(ui.hooks.getMoonBank()).toBe(0);
    t.drag(320, 178);
    expect(orbit(w)).toEqual(prior);
    expect(t.wheel(100)).toBe(false);
    expect(w.camDist).toBeCloseTo(7.0, 10);
  });
});
