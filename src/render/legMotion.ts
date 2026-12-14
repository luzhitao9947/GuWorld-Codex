import * as THREE from 'three';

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

const hipToKnee = 0.44;
const kneeToAnkle = 0.40;
const maxReach = hipToKnee + kneeToAnkle - 0.002;

export function animateLegs(
  root: THREE.Group, pelvis: THREE.Group, legs: readonly LegRig[], steps: Step[],
  groundHeight: ((x: number, z: number) => number) | undefined,
): void {
  const offsets = legs.map(leg => leg.hip.position.clone().applyQuaternion(pelvis.quaternion));
  const yaw = root.rotation.y;
  const c = Math.cos(yaw), s = Math.sin(yaw);
  for (let i = 0; i < legs.length; i++) {
    const target = steps[i];
    const hip = offsets[i];
    if (groundHeight) {
      const x = root.position.x + c * hip.x * root.scale.x + s * target.z * root.scale.z;
      const z = root.position.z - s * hip.x * root.scale.x + c * target.z * root.scale.z;
      target.y += (groundHeight(x, z) - root.position.y) / root.scale.y;
    }
    target.z -= hip.z;
    const vertical = Math.sqrt(Math.max(0, maxReach ** 2 - target.z ** 2));
    pelvis.position.y = Math.min(pelvis.position.y, target.y + vertical - hip.y);
  }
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
