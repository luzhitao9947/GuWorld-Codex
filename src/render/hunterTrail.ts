// The existing gap at the east end of the bamboo clump, not a new gameplay path.
// All dimensions are metres in the original lean-to's frame. No source RNG or height changes.
import { MathUtils } from 'three';
import { LANDMARKS } from '../engine/terrain';

export const hearthZ = 2.4;

/** Fraction of undisturbed undergrowth. The east spur dies into the bamboo trail's own verge. */
export function hunterGrowth(x: number, z: number): number {
  const u = x - LANDMARKS.hunterCamp.x, v = z - LANDMARKS.hunterCamp.z;
  if (Math.abs(u) > 3.2 || v < -2.7 || v > 10.7) return 1;
  const ease = MathUtils.smoothstep;
  const turn = ease(v, 4.0, 8.2);
  const bend = 1.18 * turn - 0.19 * ease(v, 8.6, 11.3);
  const lane = Math.max(Math.abs(u - bend) - (0.88 - 0.22 * turn), 3.3 - v, v - 9.9);
  const mat = Math.max(Math.abs(u) - 1.93, -1.81 - v, v - 1.32);
  const pit = Math.hypot(u * 0.94, (v - hearthZ) * 0.83) - 1.56;
  return ease(Math.min(lane, mat, pit), 0.0, 0.76);
}

/** Blend existing humus, packed earth and worn grit only. No raised decal under bare feet. */
export function hunterSoil(a: Float32Array, i: number, x: number, z: number): void {
  const keep = hunterGrowth(x, z);
  if (keep >= 1) return;
  const v = z - LANDMARKS.hunterCamp.z;
  const path = MathUtils.smoothstep(v, 3.0, 7.2);
  const fire = 1 - MathUtils.smoothstep(Math.hypot(x - LANDMARKS.hunterCamp.x, v - hearthZ), 0.38, 1.76);
  a[i] *= keep;
  a[i + 1] = MathUtils.lerp(0.58 - 0.18 * fire, a[i + 1], keep);
  a[i + 2] = MathUtils.lerp(0.085 + 0.205 * path, a[i + 2], keep);
  a[i + 3] = MathUtils.lerp(0.27 * fire, a[i + 3], keep);
}
