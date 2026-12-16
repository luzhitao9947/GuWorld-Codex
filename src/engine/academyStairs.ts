// Shared by the existing Gu Yue school mesh and its outside walking surface.
// Metres, local +Z points out of the building. No renderer or scene queries.
import type { Vec2 } from '../data/types';
import type { Combatant } from './combat';

export const ACADEMY = { rotation: Math.PI * 0.42, width: 11.2, depth: 7.4, wallH: 3.3, lift: 1.5, stairRun: 1.85 } as const;
// Original fascia profiles; offsets are measured outwards from the slab edge.
export const PORCH_TRIM = { front: { offset: 0.035, depth: 0.12 }, side: { offset: 0.005, depth: 0.09 } } as const;
const c = Math.cos(ACADEMY.rotation), s = Math.sin(ACADEMY.rotation);

export function academyStairs(site: Vec2, ground: (x: number, z: number) => number) {
  const deckDepth = ACADEMY.depth + 1.9, deckThickness = 0.26;
  const front = deckDepth / 2, foot = front + ACADEMY.stairRun;
  const wall = ACADEMY.depth * 0.52; // wall collider, not the padded camera envelope
  const porch = {
    side: (ACADEMY.width + 1.5) / 2 + PORCH_TRIM.side.offset + PORCH_TRIM.side.depth / 2,
    front: front + PORCH_TRIM.front.offset + PORCH_TRIM.front.depth / 2,
    back: -front,
  };
  const originY = ground(site.x, site.z);
  const bottomY = ground(site.x + s * foot, site.z + c * foot) - originY + 0.08;
  const deckY = ACADEMY.lift + deckThickness / 2;
  const rise = deckY - bottomY;
  const steps = Math.max(5, Math.round(rise / 0.22));
  const tread = ACADEMY.stairRun / steps, riser = rise / steps;
  const width = 2.24, nose = 0.025, rail = 1.09, post = 0.13;
  const stone = { width: 2.66, depth: 0.61, z: foot + 0.11 };
  const lip = stone.z + stone.depth / 2;
  const epsilon = 1e-9; // round-off at transformed edges; never expand by an actor radius
  const local = (x: number, z: number) => {
    const dx = x - site.x, dz = z - site.z;
    return { x: dx * c - dz * s, z: dx * s + dz * c };
  };
  const world = (p: Vec2) => ({ x: site.x + p.x * c + p.z * s, z: site.z - p.x * s + p.z * c });

  /** Each board overlaps the next by 50 mm in plan. At the shared nose,
   * only the higher top is exposed; the thinner riser cap is coplanar. */
  function top(x: number, z: number): number | undefined {
    if (z < wall - epsilon || z > lip + epsilon || Math.abs(x) > stone.width / 2 + epsilon) return;
    if (Math.abs(x) <= width / 2 + epsilon && z <= foot + nose + epsilon) {
      const index = Math.floor((foot + nose - z + epsilon) / tread);
      // The top board is flush with the original landing, just between the rails.
      return originY + (index >= steps - 1 ? deckY : bottomY + (index + 1) * riser);
    }
    if (z >= stone.z - stone.depth / 2 - epsilon) return originY + bottomY;
  }

  function nearFlight(x: number, z: number): boolean {
    const dx = x - site.x, dz = z - site.z;
    if (dx * dx + dz * dz > 64) return false;
    const p = local(x, z);
    if (p.z < wall) return false;
    // Outside the pad a long step or a turning heel can still catch the corner.
    return Math.abs(p.x) <= stone.width / 2 ? p.z <= lip + 0.32
      : Math.abs(p.x) <= stone.width / 2 + 0.75 && p.z <= lip + 0.75;
  }

  function surface(x: number, z: number): number | undefined {
    const dx = x - site.x, dz = z - site.z;
    if (dx * dx + dz * dz > lip * lip + stone.width ** 2 / 4 + epsilon) return;
    return top(dx * c - dz * s, dx * s + dz * c);
  }

  const railPad = (radius: number) => Math.min(radius, 0.38) + post / 2;
  /** A save from before the rails existed may start inside a padded post.
   * Correct only an old, legal wall-side position, before it is first drawn.
   * The shortest way out can be in front of the newel rather than sideways.
   * At equal distances prefer the open ground. Valid saves are not rounded. */
  function restoreRailOrigin(x: number, z: number, radius: number): Vec2 | undefined {
    const pad = railPad(radius), inner = rail - pad, outer = rail + pad, end = foot + pad;
    const p = local(x, z), side = Math.abs(p.x);
    if (!(side > inner + epsilon && side < outer - epsilon
      && p.z >= wall + radius - epsilon && p.z < end - epsilon)) return;

    const inward = side - inner, outward = outer - side;
    if (end - p.z <= Math.min(inward, outward) + epsilon) {
      p.z = end;
    } else {
      p.x = Math.sign(p.x) * (inward < outward - epsilon ? inner : outer);
      // Do not let a rotation round-trip put the destination inside the wall.
      p.z = Math.max(p.z, wall + radius + epsilon);
    }
    return world(p);
  }

  /** At 1.37 m the underside of the deck does not clear the player.
   * Only the original central landing is walkable above it. Resolve old
   * ground saves after the rail correction. */
  function restorePorchOrigin(at: Vec2, radius: number, dash?: Pick<Combatant, 'dashX' | 'dashZ' | 'dashDur' | 'dashTimer'>): Vec2 | undefined {
    const p = local(at.x, at.z), side = Math.abs(p.x), pad = railPad(radius);
    const hx = ACADEMY.width * 0.52 + radius, hz = wall + radius;
    if (side < hx - epsilon && Math.abs(p.z) < hz - epsilon) {
      // V2d allowed post-tick dodges through the solid outside the stair.
      // Do not relocate arbitrary interior records: require the saved V2d
      // dodge signature and an exterior face reachable in ONE such move.
      if (!dash || dash.dashDur !== 0.32 || !(dash.dashTimer >= 0 && dash.dashTimer < dash.dashDur)) return;
      const speed = Math.hypot(dash.dashX, dash.dashZ);
      if (!(Math.abs(speed - 10.5) < epsilon || Math.abs(speed - 10.5 * 1.35) < epsilon)) return;
      // Combat decrements before each step. Integrating the linear decay
      // gives an upper bound, not an assumed frame rate or exact history.
      const reach = (dash.dashDur - dash.dashTimer) * (1 + dash.dashTimer / dash.dashDur) / 2;
      const dx = -dash.dashX * c + dash.dashZ * s, dz = -dash.dashX * s - dash.dashZ * c;
      const tx = (hx - Math.sign(dx) * p.x) / Math.abs(dx);
      const tz = (hz - Math.sign(dz) * p.z) / Math.abs(dz);
      if (Math.min(tx, tz) > reach + epsilon) return;
      if (tx < tz) p.x = Math.sign(dx) * (porch.side + pad);
      else if (dz < 0) p.z = porch.back - pad;
      else {
        const entryX = p.x + dx * tz, outer = rail + pad;
        if (Math.abs(entryX) < outer - epsilon) return;
        const sign = Math.sign(entryX);
        p.x = sign * Math.max(outer, sign * p.x);
        p.z = porch.front + pad;
      }
      return world(p);
    }
    if (p.z > 0 && side <= rail - pad + epsilon) return;
    const lateral = porch.side + pad - side;
    const forward = porch.front + pad - p.z, rear = p.z - porch.back + pad;
    if (Math.min(lateral, forward, rear) <= epsilon) return;
    if (lateral < Math.min(forward, rear)) p.x = Math.sign(p.x) * (porch.side + pad);
    else p.z = forward < rear ? porch.front + pad : porch.back - pad;
    return world(p);
  }

  /** First entering face of the low deck in local metres. A tangent is
   * clear. Reuse this for corner slides, dodges and exterior camera rays. */
  function porchHit(a: Vec2, b: Vec2, pad: number) {
    const edge = porch.side + pad, far = porch.back - pad, near = porch.front + pad;
    const dx = b.x - a.x, dz = b.z - a.z;
    if (Math.abs(a.x) >= edge - epsilon && Math.sign(a.x) * dx < -epsilon) {
      const x = Math.sign(a.x) * edge, t = Math.max(0, (x - a.x) / dx);
      const z = a.z + t * dz;
      if (t < 1 - epsilon && z > far + epsilon && z < near - epsilon) return { t, x };
    }
    if ((a.z >= near - epsilon && dz < -epsilon) || (a.z <= far + epsilon && dz > epsilon)) {
      const z = dz < 0 ? near : far, t = Math.max(0, (z - a.z) / dz);
      const x = a.x + t * dx;
      if (t < 1 - epsilon && (Math.abs(x) < edge - epsilon
        || (Math.abs(x) <= edge + epsilon && Math.sign(x) * dx < -epsilon))) return { t, z };
    }
  }

  /** Project just the blocked component. The stair guard runs first, so a
   * player in the opening can still reach the door, never a side gallery. */
  function guardPorch(fromX: number, fromZ: number, to: Vec2, radius: number): Vec2 {
    const dx = to.x - site.x, dz = to.z - site.z;
    if (dx * dx + dz * dz > 121) return to;
    const b = local(to.x, to.z), pad = railPad(radius);
    if (b.z >= wall - epsilon && Math.abs(b.x) <= rail - pad + epsilon) return to;
    const hit = porchHit(local(fromX, fromZ), b, pad);
    if (!hit) return to;
    if (hit.x !== undefined) b.x = hit.x;
    else b.z = hit.z;
    return world(b);
  }

  /** Dashes move after ordinary controls. Test only the swept entrance
   * and the low trim. Leave clear stretches of the ground routes alone. */
  function crossesEntrance(fromX: number, fromZ: number, to: Vec2, radius: number): boolean {
    const a = local(fromX, fromZ), b = local(to.x, to.z);
    const pad = railPad(radius), outer = rail + pad;
    return (a.z >= wall - epsilon && Math.min(a.z, b.z) < foot + pad - epsilon
      && Math.min(a.x, b.x) < outer - epsilon && Math.max(a.x, b.x) > -outer + epsilon)
      || !!porchHit(a, b, pad);
  }

  /** Slide along either rail rather than stepping sideways up a 1.63 m drop.
   * Use the body radius, not the extra wall clearance, at the bottom posts:
   * the old transverse path already runs just in front of the newels. */
  function guard(fromX: number, fromZ: number, to: Vec2, radius: number): Vec2 {
    const dx = to.x - site.x, dz = to.z - site.z;
    if (dx * dx + dz * dz > 64) return to;
    const pad = railPad(radius);
    const end = foot + pad;
    const next = local(to.x, to.z);
    if (next.z >= end - epsilon || next.z < wall) return to;
    const prev = local(fromX, fromZ);
    if (prev.z < wall) return to;
    const inner = rail - pad, outer = rail + pad;
    if (prev.z >= end - epsilon) {
      // A straight approach through the opening or down the adjacent lane
      // should never be displaced by a diagonal wall projection.
      if (Math.abs(next.x) <= inner + epsilon || Math.abs(next.x) >= outer - epsilon) return to;
      next.z = end;
    } else if (Math.abs(prev.x) <= inner + epsilon) {
      if (Math.abs(next.x) <= inner + epsilon) return to;
      next.x = Math.sign(next.x) * inner;
    } else if (Math.abs(prev.x) >= outer - epsilon) {
      if (next.x * Math.sign(prev.x) >= outer - epsilon) return to;
      next.x = Math.sign(prev.x) * outer;
    } else {
      // A prior save can already lie in a post. Permit exit to either side.
      if (Math.abs(next.x) <= inner || Math.abs(next.x) >= outer) return to;
      next.x = Math.sign(prev.x) * (Math.abs(prev.x) < rail ? inner : outer);
    }
    return world(next);
  }

  return { originY, deckDepth, deckThickness, deckY, front, foot, wall, bottomY, rise, steps, tread, riser,
    width, nose, rail, post, stone, lip, local, surface, top, guard, nearFlight, crossesEntrance, restoreRailOrigin,
    porch, porchHit, guardPorch, restorePorchOrigin };
}
