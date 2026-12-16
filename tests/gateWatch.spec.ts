import { describe, expect, it } from 'vitest';
import { PerspectiveCamera, Sprite, Vector3 } from 'three';
import { NPC_DEFS } from '../src/data/npcs';
import { chooseOption, startDialogue } from '../src/engine/dialogue';
import { GameEngine } from '../src/engine/gameEngine';
import { applySave, buildSave } from '../src/engine/saveSystem';
import { isWalkable, walkSurfaceAt } from '../src/engine/terrain';
import { spaceWatchNames, watchHalfGap, watchShift, watchSpeaker } from '../src/render/gateWatch';

const captain = 'guard_captain', guard = 'guard_gate';
const seed = 6027136;
function openGame() {
  const e = new GameEngine(seed);
  e.newGame({ seed, name: '古月墨', aptitudeGrade: 'A', aptitudePercent: 90, appearance: NPC_DEFS[0].appearance });
  return e;
}
const stable = (e: GameEngine) => ({ ...buildSave(e), savedAt: '' });
function poses(e: GameEngine) {
  const span = watchHalfGap(e);
  return [captain, guard].map(id => {
    const f = e.combat.get(id)!;
    return { x: f.x + watchShift(id, span), z: f.z };
  });
}
const distance = ([a, b]: {x: number; z: number}[]) => Math.hypot(a.x - b.x, a.z - b.z);

describe('east gate watch', () => {
  it('both idle posts remain on the original apron, out of the doorway and within the two fighter discs', () => {
    const e = openGame(), before = stable(e);
    const appear = poses(e);
    expect(distance(appear)).toBeCloseTo(0.75);
    for (const [i, id] of [captain, guard].entries()) {
      const npc = e.character(id)!, f = e.combat.get(id)!;
      expect(npc.home).toEqual({ x: -13, z: -3 });
      expect(npc.pos).toEqual(npc.home);
      const { x, z } = appear[i];
      expect(isWalkable(x, z)).toBe(true);
      expect(Math.hypot(x - f.x, z - f.z)).toBeLessThan(f.radius);
      expect(x - f.radius).toBeGreaterThan(-14.0);
      expect(z - f.radius).toBeGreaterThan(-4.1);
      expect(Math.abs(walkSurfaceAt(x, z) - walkSurfaceAt(f.x, f.z))).toBeLessThan(0.05);
    }
    expect(watchShift('player', 0.375)).toBe(0);
    expect(watchShift('bai_guard', 0.375)).toBe(0);
    expect(stable(e)).toEqual(before);
  });

  it('resolves only two already eligible speakers; keeps ties, scripts and the original E boundary', () => {
    const e = openGame();
    for (const [x, id] of [[-13.85, captain], [-12.15, guard]] as const) {
      e.player.pos = { x, z: -1.2 };
      const talk = watchSpeaker(e, captain, 4.5)!;
      expect(talk.id).toBe(id);
      expect(startDialogue(e, talk.id).node.speaker).toBe(e.character(id)!.name);
      expect(watchSpeaker(e, 'farmer', 4.5)).toBeUndefined();
    }
    expect(chooseOption(e, guard, 'chat').node.text).toContain('青茅村');
    e.player.pos = { x: -13, z: -1.2 };
    expect(watchSpeaker(e, captain, 4.5)).toBeUndefined();
    e.player.pos = { x: -8.5, z: -3 };
    expect(watchSpeaker(e, captain, 4.5)).toBeUndefined();
  });

  it('leaves lone, hidden, dead and hostile actors alone, including the fine dialogue', () => {
    const e = openGame(), gate = e.character(guard)!;
    gate.visible = false;
    expect(watchHalfGap(e)).toBe(0);
    gate.visible = true;
    gate.alive = false;
    expect(watchHalfGap(e)).toBe(0);
    gate.alive = true;
    e.economy.faction('guyue').alarm = 31;
    e.applyCriminalMode();
    expect(watchHalfGap(e)).toBe(0);
    expect(watchSpeaker(e, captain, 4.5)).toBeUndefined();
    expect(e.combat.get(captain)?.targetId).toBe(e.player.id);
    expect(startDialogue(e, captain).node.options[0].id).toBe('fine');
    e.combat.remove(guard);
    expect(watchHalfGap(e)).toBe(0);
  });

  it('withdraws the offset as the two native patrols leave; it never changes their destinations', () => {
    const e = openGame();
    const shifts: number[] = [];
    for (let i = 0; i < 210; i++) {
      e.tickRealtime(1 / 60);
      shifts.push(watchHalfGap(e));
    }
    expect(shifts[0]).toBeGreaterThan(0);
    expect(shifts.slice(-60).every(dx => dx === 0)).toBe(true);
    expect(shifts.every((v, i) => !i || (v <= shifts[i-1] && v >= shifts[i-1] - 0.14))).toBe(true);
    const a = e.character(captain)!, b = e.character(guard)!;
    expect([a.action.type, b.action.type]).toEqual(['patrol', 'patrol']);
    expect(a.action.targetPos).not.toEqual(b.action.targetPos);
    expect(distance(poses(e))).toBeGreaterThan(3);
    expect(poses(e)).toEqual([a.pos, b.pos]);
  });

  it('recovers the watch after a night save without rewriting old locations', () => {
    const e = openGame();
    e.advanceHours(5);
    const source = buildSave(e);
    const loaded = new GameEngine(seed);
    applySave(loaded, source);
    for (let i = 0; i < 45; i++) loaded.tickRealtime(1 / 30);
    expect(loaded.clock.isNight).toBe(true);
    expect(loaded.character(guard)!.action.type).toBe('rest');
    expect(distance(poses(loaded))).toBeCloseTo(0.75);
    for (const id of [captain, guard]) {
      expect(loaded.character(id)!.pos).toEqual(source.characters.find(c => c.id === id)!.pos);
    }
  });

  it('preserves native 363-hour tide targeting, events, schedules, save data and captain dialogue', () => {
    const e = openGame(), control = openGame();
    for (const g of [e, control]) { g.tickRealtime(1 / 30); g.advanceHours(363); }
    expect(e.wolves.phase).toBe('assaulting');
    expect(e.combat.all().filter(f => f.isBeast)).toHaveLength(6);
    expect(chooseOption(e, captain, 'gate').node.text).toContain('肯站到门上来');
    for (let i = 0; i < 13; i++) {
      for (const g of [e, control]) g.tickRealtime(i === 0 ? 1 / 60 : 1 / 20);
      expect(distance(poses(e))).toBeGreaterThan(0.69);
      watchSpeaker(e, captain, 4.5);
      expect(e.combat.drainEvents()).toEqual(control.combat.drainEvents());
      expect([captain, guard].map(id => e.combat.get(id)?.targetId)).toEqual(['wolf_2', 'wolf_2']);
    }
    expect(stable(e)).toEqual(stable(control));
  });

  it('keeps both full name canvases readable over front, side and reverse views without moving either anchor', () => {
    const c = new PerspectiveCamera(52, 16 / 9, 0.25, 920), a = new Sprite(), b = new Sprite();
    a.scale.set(0.95 * 1.249, 0.24 * 1.058, 1);
    b.scale.set(0.95 * 1.085, 0.24 * 1.023, 1);
    a.position.set(-0.375, 2.138, 0);
    b.position.set(0.375, 2.067, 0);
    const bounds = (s: Sprite) => {
      const p = s.getWorldPosition(new Vector3()).applyMatrix4(c.matrixWorldInverse);
      const w = s.scale.x / -p.z, h = s.scale.y / -p.z;
      const x = p.x / -p.z - s.center.x * w, y = p.y / -p.z - s.center.y * h;
      return [x, y, x + w, y + h];
    };
    for (const dy of [0.5, 1.6, 3.1]) for (let k = 0; k < 360; k += 5) {
      const t = k * Math.PI / 180;
      c.position.set(5 * Math.sin(t), 1.6 + dy, 5 * Math.cos(t));
      c.lookAt(0, 1.7, 0);
      c.updateMatrixWorld();
      spaceWatchNames(c, a, b);
      const [l, u, r, v] = bounds(a), [x, y, z, w] = bounds(b);
      expect(Math.min(r - x, z - l, v - y, w - u)).toBeLessThan(1e-8);
    }
    expect([a.visible, b.visible, a.position.x, b.position.x]).toEqual([true, true, -0.375, 0.375]);
    b.visible = false;
    spaceWatchNames(c, a, b);
    expect(a.center.toArray()).toEqual([0.5, 0.5]);
    expect(b.visible).toBe(false);
  });
});
