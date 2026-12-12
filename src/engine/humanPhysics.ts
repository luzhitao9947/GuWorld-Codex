import RAPIER, { type Collider, type RigidBody, type World } from '@dimforge/rapier3d-deterministic-compat';

export const HUMAN_GRAVITY = 9.80665;
export const HUMAN_PHYSICS_STEP = 1 / 240;

type Vector = { x: number; y: number; z: number };
type Rotation = Vector & { w: number };
type Triplet = readonly [number, number, number];
type Transform = { position: Vector; rotation: Rotation };

const v = (x = 0, y = 0, z = 0): Vector => ({ x, y, z });
const scaled = (a: Triplet, s: number): Vector => v(a[0] * s, a[1] * s, a[2] * s);
const magnitude = (a: Vector): number => Math.hypot(a.x, a.y, a.z);
const identity = { x: 0, y: 0, z: 0, w: 1 };

function rotate(p: Vector, q: Rotation): Vector {
  const x = 2 * (q.y * p.z - q.z * p.y);
  const y = 2 * (q.z * p.x - q.x * p.z);
  const z = 2 * (q.x * p.y - q.y * p.x);
  return v(p.x + q.w * x + q.y * z - q.z * y, p.y + q.w * y + q.z * x - q.x * z, p.z + q.w * z + q.x * y - q.y * x);
}

const inverse = (q: Rotation): Rotation => ({ x: -q.x, y: -q.y, z: -q.z, w: q.w });

function point(t: Transform, local: Vector): Vector {
  const offset = rotate(local, t.rotation);
  return v(t.position.x + offset.x, t.position.y + offset.y, t.position.z + offset.z);
}

const segments = ['pelvis', 'torso', 'leftThigh', 'leftShin', 'leftFoot', 'rightThigh', 'rightShin', 'rightFoot'] as const;
export type HumanSegment = typeof segments[number];
export type HumanPose = Record<HumanSegment, Transform>;

interface SegmentDefinition {
  parent: HumanSegment | null;
  anchor: Triplet;
  limits: readonly [number, number];
  mass: number;
  com: Triplet;
  inertia: Triplet;
  shapes: readonly { half: Triplet; center: Triplet }[];
}

// OpenSim Gait2392 inertial reference (75.1646 kg, ~1.8 m), adapted to the neutral GuWorld rig.
// +Y up, +Z forward. Upper body includes the arms and head. Feet merge talus, calcn and toes.
// The outer contact boxes and sagittal hinge ranges are engineering approximations, measured in m and rad.
const thigh = { mass: 9.3014, com: [0, -0.17, 0], inertia: [0.1412, 0.0351, 0.1339], limits: [-1.92, 0.45], shapes: [{ half: [0.073, 0.216, 0.067], center: [0, -0.22, 0] }] } as const;
const shin = { mass: 3.7075, com: [0, -0.1867, 0], inertia: [0.0511, 0.0051, 0.0504], limits: [0, 2.3], shapes: [{ half: [0.053, 0.196, 0.051], center: [0, -0.20, 0] }] } as const;
const foot = { mass: 1.5666, inertia: [0.008155, 0.007959, 0.002701], limits: [-0.43, 0.75], shapes: [{ half: [0.043, 0.034, 0.105], center: [0, -0.015, 0.048] }] } as const;

const definition: Record<HumanSegment, SegmentDefinition> = {
  pelvis: { parent: null, anchor: [0, 0.92, 0], limits: [0, 0], mass: 11.777, com: [0, 0.0261, 0], inertia: [0.0579, 0.0871, 0.1028], shapes: [{ half: [0.138, 0.075, 0.098], center: [0, 0.027, 0] }] },
  torso: { parent: 'pelvis', anchor: [0, 0.12, 0], limits: [-0.43, 0.65], mass: 34.2366, com: [0, 0.32, -0.03], inertia: [1.4314, 0.7555, 1.4745], shapes: [{ half: [0.212, 0.214, 0.132], center: [0, 0.242, 0] }, { half: [0.102, 0.134, 0.103], center: [0, 0.563, 0] }] },
  leftThigh: { parent: 'pelvis', anchor: [-0.095, -0.04, 0], ...thigh },
  leftShin: { parent: 'leftThigh', anchor: [0, -0.44, 0], ...shin },
  leftFoot: { parent: 'leftShin', anchor: [0, -0.4, 0], com: [0.005144, -0.014782, 0.063639], ...foot },
  rightThigh: { parent: 'pelvis', anchor: [0.095, -0.04, 0], ...thigh },
  rightShin: { parent: 'rightThigh', anchor: [0, -0.44, 0], ...shin },
  rightFoot: { parent: 'rightShin', anchor: [0, -0.4, 0], com: [-0.005144, -0.014782, 0.063639], ...foot },
};
const referenceMass = segments.reduce((sum, key) => sum + definition[key].mass, 0);
let rapierReady: Promise<void> | undefined;

export interface HumanPhysicsOptions {
  height?: number;
  mass?: number;
  dropHeight?: number;
  friction?: number;
  hz?: 120 | 240;
  tilt?: number;
}

export class HumanPhysics {
  static async create(options: HumanPhysicsOptions = {}): Promise<HumanPhysics> {
    await (rapierReady ??= RAPIER.init());
    return new HumanPhysics(options);
  }

  readonly timestep: number;
  readonly mass: number;
  private readonly world: World;
  private readonly bodies = {} as Record<HumanSegment, RigidBody>;
  private readonly ground: Collider;
  private readonly scale: number;
  private previous: HumanPose;
  private current: HumanPose;
  private accumulated = 0;
  private steps = 0;

  private constructor({ height = 1.72, mass = 70, dropHeight = 0.35, friction = 0.65, hz = 240, tilt = 0.10 }: HumanPhysicsOptions) {
    if (![height, mass, dropHeight, friction, tilt].every(Number.isFinite) || height <= 0 || mass <= 0 || dropHeight < 0 || friction < 0 || Math.abs(tilt) > 0.35 || (hz !== 120 && hz !== 240)) {
      throw new RangeError('Invalid human rigid-body fixture dimensions or step settings');
    }

    this.mass = mass;
    this.scale = height / 1.72;
    const massScale = mass / referenceMass;
    const referenceInertiaScale = massScale * (height / 1.8) ** 2;
    this.timestep = hz === 240 ? HUMAN_PHYSICS_STEP : 1 / 120;
    this.world = new RAPIER.World(v(0, -HUMAN_GRAVITY, 0));
    this.world.timestep = this.timestep;
    this.world.numSolverIterations = 8;
    this.world.maxCcdSubsteps = 2;
    this.ground = this.world.createCollider(RAPIER.ColliderDesc.cuboid(12, 0.25, 12).setTranslation(0, -0.25, 0).setFriction(friction));

    const tiltRotation = { x: Math.sin(tilt / 2), y: 0, z: 0, w: Math.cos(tilt / 2) };
    // The unscaled foot pivot is at y=.04. Position the lowest point of the tilted sole at the specified clearance.
    const footBox = foot.shapes[0];
    const sole = rotate(v(0, 0.04 + footBox.center[1] - footBox.half[1], footBox.center[2] + Math.sign(tilt) * footBox.half[2]), tiltRotation);
    const positions = {} as Record<HumanSegment, Vector>;

    for (const key of segments) {
      const spec = definition[key];
      const offset = rotate(scaled(spec.anchor, this.scale), tiltRotation);
      const parent = spec.parent ? positions[spec.parent] : v(0, dropHeight - this.scale * sole.y, 0);
      const p = v(parent.x + offset.x, parent.y + offset.y, parent.z + offset.z);
      positions[key] = p;
      const body = this.world.createRigidBody(RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(p.x, p.y, p.z).setRotation(tiltRotation).setCanSleep(false).setCcdEnabled(true)
        .setAdditionalMassProperties(spec.mass * massScale, scaled(spec.com, height / 1.8), scaled(spec.inertia, referenceInertiaScale), identity));
      this.bodies[key] = body;

      for (const shape of spec.shapes) {
        const half = scaled(shape.half, this.scale);
        const center = scaled(shape.center, this.scale);
        this.world.createCollider(RAPIER.ColliderDesc.cuboid(half.x, half.y, half.z)
          .setTranslation(center.x, center.y, center.z).setDensity(0).setFriction(friction), body);
      }
      body.recomputeMassPropertiesFromColliders();

      if (spec.parent) {
        const joint = this.world.createImpulseJoint(RAPIER.JointData.revolute(scaled(spec.anchor, this.scale), v(), v(1, 0, 0)), this.bodies[spec.parent], body, true) as RAPIER.RevoluteImpulseJoint;
        joint.setLimits(...spec.limits);
        joint.setContactsEnabled(false);
      }
    }
    this.current = this.readPose();
    this.previous = this.current;
  }

  private readPose(): HumanPose {
    const pose = {} as HumanPose;
    for (const key of segments) {
      const body = this.bodies[key];
      pose[key] = { position: body.translation(), rotation: body.rotation() };
    }
    return pose;
  }

  advance(dtSeconds: number): void {
    if (!Number.isFinite(dtSeconds) || dtSeconds < 0) throw new RangeError('Invalid physical time increment');
    this.accumulated += dtSeconds;
    while (this.accumulated + 1e-10 >= this.timestep) {
      this.previous = this.current;
      this.world.step();
      this.current = this.readPose();
      this.accumulated = Math.max(0, this.accumulated - this.timestep);
      this.steps++;
    }
    if (this.accumulated < 1e-10) this.accumulated = 0;
  }

  pose(): HumanPose {
    const pose = {} as HumanPose;
    const alpha = this.accumulated / this.timestep;
    const mix = (a: number, b: number) => a + (b - a) * alpha;
    for (const key of segments) {
      const a = this.previous[key];
      const b = this.current[key];
      const qa = a.rotation;
      const qb = b.rotation;
      const sign = qa.x * qb.x + qa.y * qb.y + qa.z * qb.z + qa.w * qb.w < 0 ? -1 : 1;
      const q = { x: mix(qa.x, sign * qb.x), y: mix(qa.y, sign * qb.y), z: mix(qa.z, sign * qb.z), w: mix(qa.w, sign * qb.w) };
      const length = Math.hypot(q.x, q.y, q.z, q.w);
      pose[key] = {
        position: v(mix(a.position.x, b.position.x), mix(a.position.y, b.position.y), mix(a.position.z, b.position.z)),
        rotation: { x: q.x / length, y: q.y / length, z: q.z / length, w: q.w / length },
      };
    }
    return pose;
  }

  push(impulse: Vector): void {
    if (![impulse.x, impulse.y, impulse.z].every(Number.isFinite)) throw new RangeError('Invalid impulse');
    this.bodies.torso.applyImpulse(impulse, true);
  }

  sample() {
    const com = v();
    const linearMomentum = v();
    let kineticEnergy = 0;
    let maxJointError = 0;
    let maxJointLimitError = 0;
    let maxHingeAxisError = 0;
    for (const key of segments) {
      const body = this.bodies[key];
      const m = body.mass();
      const cm = body.worldCom();
      const velocity = body.linvel();
      const q = this.current[key].rotation;
      const w = rotate(rotate(body.angvel(), inverse(q)), inverse(body.principalInertiaLocalFrame()));
      const inertia = body.principalInertia();
      kineticEnergy += 0.5 * (m * (velocity.x ** 2 + velocity.y ** 2 + velocity.z ** 2) + inertia.x * w.x ** 2 + inertia.y * w.y ** 2 + inertia.z * w.z ** 2);
      com.x += m * cm.x / this.mass;
      com.y += m * cm.y / this.mass;
      com.z += m * cm.z / this.mass;
      linearMomentum.x += m * velocity.x;
      linearMomentum.y += m * velocity.y;
      linearMomentum.z += m * velocity.z;
      const spec = definition[key];
      if (spec.parent) {
        const parent = this.current[spec.parent];
        const anchor = point(parent, scaled(spec.anchor, this.scale));
        const child = this.current[key].position;
        maxJointError = Math.max(maxJointError, Math.hypot(anchor.x - child.x, anchor.y - child.y, anchor.z - child.z));

        // Twist of the relative orientation around the local X hinge. q and -q give the same wrapped angle.
        const p = parent.rotation;
        const twist = p.w * q.x - p.x * q.w - p.y * q.z + p.z * q.y;
        const dot = p.w * q.w + p.x * q.x + p.y * q.y + p.z * q.z;
        const swingY = p.w * q.y - p.y * q.w - p.z * q.x + p.x * q.z;
        const swingZ = p.w * q.z - p.z * q.w - p.x * q.y + p.y * q.x;
        maxHingeAxisError = Math.max(maxHingeAxisError, 2 * Math.atan2(Math.hypot(swingY, swingZ), Math.hypot(dot, twist)));
        const angle = 2 * Math.atan2(twist, dot);
        const wrapped = Math.atan2(Math.sin(angle), Math.cos(angle));
        maxJointLimitError = Math.max(maxJointLimitError, spec.limits[0] - wrapped, wrapped - spec.limits[1]);
      }
    }

    let normalImpulse = 0;
    let maxPenetration = 0;
    this.world.contactPairsWith(this.ground, (other) => {
      this.world.contactPair(this.ground, other, (manifold) => {
        const vertical = Math.abs(manifold.normal().y);
        for (let i = 0; i < manifold.numContacts(); i++) {
          normalImpulse += vertical * manifold.contactImpulse(i);
          maxPenetration = Math.max(maxPenetration, -manifold.contactDist(i));
        }
      });
    });
    return { time: this.steps * this.timestep, com, linearMomentum, speed: magnitude(linearMomentum) / this.mass, kineticEnergy, groundForce: normalImpulse / this.timestep, maxPenetration, maxJointError, maxJointLimitError, maxHingeAxisError };
  }

  dispose(): void {
    this.world.free();
  }
}
