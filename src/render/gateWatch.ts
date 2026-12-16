// Both sentries share one simulation post at the east gate tower. Their homes,
// paths, save coordinates and combatants must remain that single source of truth.
import { MathUtils, Vector3, type Camera, type Sprite } from 'three';
import { dist2 } from '../engine/combat';
import type { GameEngine } from '../engine/gameEngine';
import { LANDMARKS } from '../engine/terrain';

const captain = 'guard_captain', sentry = 'guard_gate';
const margin = (d: number, inner: number, outer: number) => 1 - MathUtils.smoothstep(d, inner, outer);

/** Split the shared watch only on its small, walkable apron. Even during the
 * first moments of the tide each centre stays inside its own collision disc.
 * Ease back onto the unmodified routes as the two patrols diverge. */
export function watchHalfGap(e: GameEngine): number {
  const a = e.characters.get(captain), b = e.characters.get(sentry);
  if (!a?.alive || !b?.alive || !a.visible || !b.visible) return 0;
  const p = e.combat.get(captain), q = e.combat.get(sentry);
  if (!p?.alive || !q?.alive || p.team !== 'clan' || q.team !== 'clan') return 0;

  const gate = LANDMARKS.guyue_gate;
  const x = gate.x + 3, z = gate.z + 3;
  const side = Math.max(Math.abs(p.x - x), Math.abs(q.x - x));
  const depth = Math.max(Math.abs(p.z - z), Math.abs(q.z - z));
  if (side >= 1.2 || depth >= 0.7) return 0;
  const weight = margin(side, 0.72, 1.2) * margin(depth, 0.45, 0.7)
    * margin(dist2(p.x, p.z, q.x, q.z), 0.28, 0.96);
  return Math.min(0.375, p.radius, q.radius) * weight;
}

export function watchShift(id: string, halfGap: number): number {
  return id === captain ? -halfGap : id === sentry ? halfGap : 0;
}

/** Only resolve a choice between two already reachable sentries. Never
 * extend the E radius, override a different NPC or change a combat target. */
export function watchSpeaker(e: GameEngine, nearestId: string, range: number) {
  if (nearestId !== captain && nearestId !== sentry) return;
  const gap = watchHalfGap(e);
  if (!gap) return;
  const { x, z } = e.player.pos;
  const a = e.characters.get(captain)!, b = e.characters.get(sentry)!;
  if (dist2(x, z, a.pos.x, a.pos.z) >= range || dist2(x, z, b.pos.x, b.pos.z) >= range) return;
  const da = dist2(x, z, a.pos.x + watchShift(a.id, gap), a.pos.z);
  const db = dist2(x, z, b.pos.x + watchShift(b.id, gap), b.pos.z);
  if (da === db) return;
  return da < db ? a : b;
}

/** A nameplate is a billboard. Lay out its existing transparent canvas in
 * camera space, never by twisting the actor or hiding one of the two names. */
export function spaceWatchNames(camera: Camera, a?: Sprite, b?: Sprite): void {
  a?.center.set(0.5, 0.5);
  b?.center.set(0.5, 0.5);
  if (!a?.visible || !b?.visible) return;
  const size = new Vector3();
  const rect = (s: Sprite) => {
    const p = s.getWorldPosition(new Vector3()).applyMatrix4(camera.matrixWorldInverse);
    s.getWorldScale(size);
    return { x: p.x / -p.z, y: p.y / -p.z, w: size.x / -p.z, h: size.y / -p.z };
  };
  const p = rect(a), q = rect(b);
  if (p.w <= 0 || q.w <= 0 || !Number.isFinite(p.w + q.w)) return;
  const w = (p.w + q.w) / 2, h = (p.h + q.h) / 2;
  const dx = q.x - p.x, dy = q.y - p.y;
  const overlap = 1 - Math.abs(dx) / w;
  if (overlap <= 0 || Math.abs(dy) >= 1.25 * h) return;
  // In front, tuck the labels outwards. Across the line, lift the higher
  // plate instead, so neither jumps horizontally across its owner.
  const tuck = Math.sign(dx) * 0.5 * overlap * margin(overlap, 0.52, 0.86) * margin(Math.abs(dy) / h, 1, 1.25);
  a.center.x += tuck;
  b.center.x -= tuck;
  const rise = Math.max(0, h - Math.abs(dy)) * MathUtils.smoothstep(overlap, 0.35, 0.52);
  if (dy > 0) b.center.y -= rise / q.h;
  else a.center.y -= rise / p.h;
}
