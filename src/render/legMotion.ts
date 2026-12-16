import * as THREE from 'three';
import { ACADEMY, type academyStairs } from '../engine/academyStairs';

export interface LegRig {
  hip: THREE.Group;
  knee: THREE.Group;
  ankle: THREE.Group;
}

// Boot geometry and the contact solver must agree about the heel and toe lever arms.
export const sole = { heel: -0.061, toe: 0.187, depth: 0.049 } as const;

export function ankleHeight(pitch: number): number {
  const wave = Math.sin(pitch);
  return sole.depth * Math.cos(pitch) + Math.max(sole.heel * wave, sole.toe * wave);
}

// During the roll the ankle is no longer upright. Solve the support plane from
// the transformed sole corners, including lateral tilt, before the rig is drawn.
export function settleFall(
  root: THREE.Group, pelvis: THREE.Group, legs: readonly LegRig[],
  groundHeight?: (x: number, z: number) => number,
): void {
  let lift = -Infinity;
  const p = new THREE.Vector3();
  for (const { ankle } of legs) {
    ankle.updateWorldMatrix(true, false);
    for (const x of [-0.048, 0.048]) {
      for (const z of [sole.heel, sole.toe]) {
        p.set(x, -sole.depth, z).applyMatrix4(ankle.matrixWorld);
        lift = Math.max(lift, (groundHeight?.(p.x, p.z) ?? root.position.y) - p.y);
      }
    }
  }
  pelvis.position.y = Math.max(0.151, pelvis.position.y + lift / root.scale.y);
}

export function planStep(cycle: number, stride: number, gait: number, sprint: number, scaleZ: number) {
  const phase = cycle - Math.floor(cycle);
  const contact = THREE.MathUtils.clamp((0.68 + 0.045 * sprint) * scaleZ / stride, 0.17, 0.58);
  const reach = stride * contact * 0.5 / scaleZ;
  const stance = phase < contact;
  const t = stance ? phase / contact : (phase - contact) / (1 - contact);
  const lift = stance ? 0 : Math.sin(Math.PI * t);
  const advance = stance ? reach * (1 - 2 * t)
    : -reach * Math.cos(Math.PI * t) - Math.min(0.115, stride * (1 - contact) / (2 * Math.PI * scaleZ)) * Math.sin(2 * Math.PI * t);
  const pitch = gait * (stance ? -0.12 * (1 - t) ** 4 + 0.28 * t ** 5
    : 0.28 * (1 - t) - 0.12 * t + 0.44 * Math.sin(Math.PI * 2 * t) * lift);
  return { z: advance * gait, y: ankleHeight(pitch) + gait * lift ** 2 * (0.115 + 0.14 * sprint), pitch };
}

type Step = ReturnType<typeof planStep>;

export type StairFlight = ReturnType<typeof academyStairs>;

/** Outside a rail a toe may reach a board without the ankle ever doing
 * so. Shorten just that reach; do not hoist the boot onto the high stair.
 * At the low stone lip support the part of the pitched sole over the stone. */
function fitSideBoot(
  x: number, z: number, c: number, s: number, scale: THREE.Vector3,
  target: Step, flight: StairFlight, groundY: number,
) {
  const cp = Math.cos(target.pitch), sp = Math.sin(target.pitch);
  const halfWidth = 0.048 * scale.x;
  const lateralX = Math.abs(c) * halfWidth, lateralZ = Math.abs(s) * halfWidth;
  // Interval along the boot axis whose width overlaps the near face.
  // The far side of the stair is unreachable from either ground lane.
  function span(edge: number, start: number, end: number) {
    let lo = -Infinity, hi = Infinity;
    function bound(distance: number, direction: number) {
      if (direction > 1e-9) hi = Math.min(hi, distance / direction);
      else if (direction < -1e-9) lo = Math.max(lo, distance / direction);
      else if (distance < 0) lo = Infinity;
    }
    bound(edge + lateralX - Math.abs(x), Math.sign(x) * s * scale.z);
    bound(end + lateralZ - z, c * scale.z);
    bound(z + lateralZ - start, -c * scale.z);
    return { lo, hi };
  }
  const { rail, front, foot, stone, lip } = flight;
  // 70 mm half-stringer plus four millimetres of separation.
  const timber = span(rail + 0.074, front, foot + 0.08);
  const heel = sole.heel * cp - 0.064 * Math.abs(sp), toe = sole.toe * cp + 0.064 * Math.abs(sp);
  if (timber.lo <= timber.hi && target.z + toe > timber.lo && target.z + heel < timber.hi) {
    if (timber.lo > 0) target.z = timber.lo - toe;
    else if (timber.hi < 0) target.z = timber.hi - heel;
  }
  const width = stone.width / 2, length = stone.depth / 2;
  if (Math.abs(c * x - s * (z - stone.z)) > Math.abs(c) * width + Math.abs(s) * length + halfWidth) return;
  const rock = span(width, stone.z - length, lip);
  // The longitudinal axis rejects a near miss diagonally past the corner.
  const along = s * x + c * (z - stone.z), reach = Math.abs(s) * width + Math.abs(c) * length;
  const lo = Math.max(rock.lo, (-reach - along) / scale.z, target.z + sole.heel * cp - sole.depth * sp);
  const hi = Math.min(rock.hi, (reach - along) / scale.z, target.z + sole.toe * cp - sole.depth * sp);
  if (lo > hi) return;
  const contact = ((sp > 0 ? hi : lo) - target.z + sole.depth * sp) / cp;
  target.y = Math.max(target.y, (flight.originY + flight.bottomY - groundY) / scale.y + sole.depth * cp + contact * sp);
}

/** Place the actual boot on a board, not just its ankle. The normal stride
 * reaches well across two risers. Shorten its reach near the flight and seat
 * the midsole, sliding a planted toe back from the higher nosing if needed.
 * The renderer opts in at the existing school only; no change to flat gait. */
function fitBoot(
  root: THREE.Group, hip: THREE.Vector3, target: Step, flight: StairFlight,
  ground: (x: number, z: number) => number,
) {
  const at = flight.local(root.position.x, root.position.z);
  const yaw = root.rotation.y - ACADEMY.rotation;
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const sx = root.scale.x, sz = root.scale.z;
  if (Math.abs(at.x) > flight.stone.width / 2) {
    fitSideBoot(at.x + c * hip.x * sx, at.z - s * hip.x * sx, c, s, root.scale, target, flight, root.position.y);
    return;
  }
  const blend = 1 - THREE.MathUtils.smoothstep(at.z, flight.foot + flight.nose, flight.lip + 0.32);
  const swing = target.y - ankleHeight(target.pitch);
  target.pitch *= 1 - 0.70 * blend;
  const cp = Math.cos(target.pitch), sp = Math.sin(target.pitch);
  const centre = (sole.toe + sole.heel) * 0.5 * cp - sole.depth * sp;
  target.z = target.z * (1 - 0.70 * blend) - centre * blend;
  const midZ = at.z - s * hip.x * sx + c * (target.z + centre) * sz;
  const nose = flight.foot + flight.nose;
  const row = Math.floor((nose - midZ) / flight.tread);
  const edge = row >= flight.steps - 1 ? flight.wall : nose - Math.max(0, row + 1) * flight.tread;
  const span = Math.abs(s) * 0.048 * sx
    + Math.abs(c) * ((sole.toe - sole.heel) * 0.5 * cp + Math.abs(sp) * 0.06) * sz;
  if (Math.abs(c) > 0.65 && midZ < edge + span + 0.002) {
    target.z += (edge + span + 0.002 - midZ) / (c * sz);
  }

  // Conservative bounds of the pitched sole and toe box. A sideways stance
  // can straddle noses: choose the highest touched support, never the lower.
  let support = -Infinity;
  for (const dx of [-0.048, 0.048]) for (const dz of [sole.heel, sole.toe]) {
    const lateral = (hip.x + dx) * sx;
    const reach = (target.z + dz * cp - sole.depth * sp) * sz;
    const x = at.x + c * lateral + s * reach;
    const z = at.z - s * lateral + c * reach;
    support = Math.max(support, flight.top(x, z) ?? ground(
      root.position.x + Math.cos(root.rotation.y) * lateral + Math.sin(root.rotation.y) * reach,
      root.position.z - Math.sin(root.rotation.y) * lateral + Math.cos(root.rotation.y) * reach,
    ));
  }
  target.y = (support - root.position.y) / root.scale.y + ankleHeight(target.pitch) + swing * (1 - 0.5 * blend);
}

const hipToKnee = 0.44;
const kneeToAnkle = 0.40;
const maxReach = hipToKnee + kneeToAnkle - 0.002;

export function animateLegs(
  root: THREE.Group, pelvis: THREE.Group, legs: readonly LegRig[], steps: Step[],
  groundHeight: ((x: number, z: number) => number) | undefined,
  flight?: StairFlight,
): void {
  const offsets = legs.map(leg => leg.hip.position.clone().applyQuaternion(pelvis.quaternion));
  const yaw = root.rotation.y;
  const c = Math.cos(yaw), s = Math.sin(yaw);
  let minimum = -Infinity, maximum = Infinity;
  for (let i = 0; i < legs.length; i++) {
    const target = steps[i];
    const hip = offsets[i];
    if (groundHeight && flight) {
      fitBoot(root, hip, target, flight, groundHeight);
    } else if (groundHeight) {
      const x = root.position.x + c * hip.x * root.scale.x + s * target.z * root.scale.z;
      const z = root.position.z - s * hip.x * root.scale.x + c * target.z * root.scale.z;
      target.y += (groundHeight(x, z) - root.position.y) / root.scale.y;
    }
    target.z -= hip.z;
    const vertical = Math.sqrt(Math.max(0, maxReach ** 2 - target.z ** 2));
    maximum = Math.min(maximum, target.y + vertical - hip.y);
    if (flight) minimum = Math.max(minimum, target.y + 0.30 - hip.y);
  }
  // On a steep turn, respect the uphill knee's bend limit as well as the
  // downhill leg's reach. Outside the flight this is the old upper bound.
  pelvis.position.y = Math.min(maximum, Math.max(minimum, pelvis.position.y));
  const inverse = pelvis.quaternion.clone().invert();
  for (let i = 0; i < legs.length; i++) {
    const { hip, knee, ankle } = legs[i];
    const target = steps[i];
    const down = Math.max(0.3, pelvis.position.y + offsets[i].y - target.y);
    const length = Math.min(maxReach, Math.hypot(target.z, down));
    const kneeAngle = Math.acos((length ** 2 - hipToKnee ** 2 - kneeToAnkle ** 2) / (2 * hipToKnee * kneeToAnkle));
    const hipAngle = Math.atan2(-target.z, down) - Math.atan2(kneeToAnkle * Math.sin(kneeAngle), hipToKnee + kneeToAnkle * Math.cos(kneeAngle));
    hip.rotation.set(hipAngle, 0, 0);
    hip.quaternion.premultiply(inverse);
    knee.rotation.set(kneeAngle, 0, 0);
    ankle.rotation.set(target.pitch - hipAngle - kneeAngle, 0, 0);
  }
}
