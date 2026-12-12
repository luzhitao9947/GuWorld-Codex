import RAPIER from '@dimforge/rapier3d-deterministic-compat';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { HUMAN_GRAVITY, HumanPhysics, type HumanPhysicsOptions } from '../src/engine/humanPhysics';

const models: HumanPhysics[] = [];
const create = async (options?: HumanPhysicsOptions) => {
  const model = await HumanPhysics.create(options);
  models.push(model);
  return model;
};

afterEach(() => {
  for (const model of models.splice(0)) model.dispose();
});

describe('人体刚体试验场', () => {
  it('整条关节链在空中按标准重力下落，细化步长降低质心位置误差', async () => {
    const errors: number[] = [];
    for (const hz of [120, 240] as const) {
      const model = await create({ hz, dropHeight: 2 });
      const initial = model.sample();
      const t = 0.5;
      model.advance(t);
      const final = model.sample();
      const error = Math.abs(initial.com.y - final.com.y - HUMAN_GRAVITY * t ** 2 / 2);
      expect(error).toBeLessThan(HUMAN_GRAVITY * t / (2 * hz) + 0.001);
      expect(final.linearMomentum.y / model.mass).toBeCloseTo(-HUMAN_GRAVITY * t, 3);
      expect(final.groundForce).toBe(0);
      expect(final.maxJointError).toBeLessThan(0.001);
      errors.push(error);
    }
    expect(errors[1]).toBeLessThan(errors[0]);
    console.info('Free-fall COM error (m, 120/240 Hz):', errors);
  });

  it('外冲量改变总线动量，身高和体重分别改变骨段长度与质心加速度响应', async () => {
    const small = await create({ height: 1.60, mass: 56, dropHeight: 2, tilt: 0 });
    const tall = await create({ height: 1.92, mass: 84, dropHeight: 2, tilt: 0 });
    const femurLength = (model: HumanPhysics) => model.pose().leftThigh.position.y - model.pose().leftShin.position.y;
    expect(femurLength(tall) / femurLength(small)).toBeCloseTo(1.92 / 1.60, 5);
    for (const model of [small, tall]) {
      model.push({ x: 0, y: 0, z: 35 });
      expect(model.sample().linearMomentum.z).toBeCloseTo(35, 4);
      model.advance(0.20);
      const frame = model.sample();
      expect(frame.linearMomentum.z).toBeCloseTo(35, 3);
      expect(frame.linearMomentum.y / (-HUMAN_GRAVITY * frame.time)).toBeCloseTo(model.mass, 2);
    }
  });

  it('同一固定步长下，60 Hz、144 Hz 及一次性推进产生相同最终状态', async () => {
    const once = await create();
    once.advance(2);
    for (const fps of [60, 144]) {
      const stepped = await create();
      for (let frame = 0; frame < fps * 2; frame++) stepped.advance(1 / fps);
      expect(stepped.sample()).toEqual(once.sample());
      expect(stepped.pose()).toEqual(once.pose());
    }
  });

  it('落地冲量闭合垂直动量，穿透、关节残差与能量增长受控', async () => {
    const model = await create();
    const initial = model.sample();
    const energy = model.mass * HUMAN_GRAVITY * initial.com.y;
    let impulse = 0;
    let peakEnergy = energy;
    let peakForce = 0;
    let penetration = 0;
    let anchorError = 0;
    let limitError = 0;
    let axisError = 0;
    let impulseErrorPerStep = 0;
    let previousMomentum = initial.linearMomentum.y;
    for (let i = 0; i < 480; i++) {
      model.advance(model.timestep);
      const s = model.sample();
      const contact = s.groundForce * model.timestep;
      impulse += contact;
      impulseErrorPerStep = Math.max(impulseErrorPerStep, Math.abs(contact - (s.linearMomentum.y - previousMomentum + model.mass * HUMAN_GRAVITY * model.timestep)));
      previousMomentum = s.linearMomentum.y;
      peakEnergy = Math.max(peakEnergy, s.kineticEnergy + model.mass * HUMAN_GRAVITY * s.com.y);
      peakForce = Math.max(peakForce, s.groundForce);
      penetration = Math.max(penetration, s.maxPenetration);
      anchorError = Math.max(anchorError, s.maxJointError);
      limitError = Math.max(limitError, s.maxJointLimitError);
      axisError = Math.max(axisError, s.maxHingeAxisError);
    }
    const final = model.sample();
    const expectedImpulse = final.linearMomentum.y - initial.linearMomentum.y + model.mass * HUMAN_GRAVITY * final.time;
    const relativeImpulseError = Math.abs(impulse - expectedImpulse) / expectedImpulse;
    console.info('Drop contact and constraints:', { peakForce, relativeImpulseError, impulseErrorPerStep, penetration, anchorError, limitError, axisError, energyGrowth: peakEnergy / energy - 1 });
    expect(peakForce).toBeGreaterThan(model.mass * HUMAN_GRAVITY);
    expect(relativeImpulseError).toBeLessThan(0.05);
    expect(impulseErrorPerStep).toBeLessThan(0.02);
    expect(penetration).toBeLessThan(0.020);
    expect(anchorError).toBeLessThan(0.015);
    expect(limitError).toBeLessThan(0.15);
    expect(axisError).toBeLessThan(0.025);
    expect(peakEnergy / energy).toBeLessThan(1.02);
  });

  it('零摩擦地面保留水平动量，摩擦地面耗散它并最终承担体重', async () => {
    const slick = await create({ friction: 0 });
    const rough = await create({ friction: 0.65 });
    for (const model of [slick, rough]) {
      model.advance(3);
      model.push({ x: 0, y: 0, z: 35 });
      model.advance(1.5);
    }
    const roughSample = rough.sample();
    const slickMomentum = slick.sample().linearMomentum.z;
    expect(slickMomentum).toBeCloseTo(35, 2);
    expect(Math.abs(roughSample.linearMomentum.z)).toBeLessThan(2);
    expect(Math.abs(roughSample.groundForce - rough.mass * HUMAN_GRAVITY) / (rough.mass * HUMAN_GRAVITY)).toBeLessThan(0.05);
    console.info('Rest support (N) and final forward momentum (kg m/s):', roughSample.groundForce, roughSample.linearMomentum.z, slickMomentum);
  });

  it('30 s 后模型仍有限且静止，地面持续承担体重', async () => {
    const model = await create();
    model.advance(30);
    const s = model.sample();
    expect(s.time).toBe(30);
    expect(s.kineticEnergy).toBeLessThan(0.1);
    expect(s.maxJointError).toBeLessThan(0.005);
    expect(s.groundForce / (model.mass * HUMAN_GRAVITY)).toBeCloseTo(1, 2);
  });
});

describe('Rapier 刚体与单关节解析对照', () => {
  beforeAll(() => RAPIER.init());

  it('偏心冲量按显式质量与主惯量产生线速度和角速度', () => {
    const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
    try {
      const center = { x: 0, y: 0, z: 0 };
      const inertia = { x: 1, y: 2, z: 3 };
      const body = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setAdditionalMassProperties(4, center, inertia, { ...center, w: 1 }));
      body.recomputeMassPropertiesFromColliders();
      body.applyImpulseAtPoint({ x: 0, y: 8, z: 0 }, { x: 0.5, y: 0, z: 0 }, true);
      world.step();
      expect(body.linvel().y).toBeCloseTo(2, 5);
      expect(body.angvel().z).toBeCloseTo(4 / 3, 5);
    } finally {
      world.free();
    }
  });

  it('小角度有限尺寸单摆的周期与刚体解析值相差小于 2%', () => {
    const world = new RAPIER.World({ x: 0, y: -HUMAN_GRAVITY, z: 0 });
    try {
      world.timestep = 1 / 240;
      const angle = 0.08;
      const halfLength = 0.25;
      const halfWidth = 0.04;
      const center = { x: 0, y: 0, z: 0 };
      const support = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
      const pendulum = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(Math.sin(angle) * halfLength, -Math.cos(angle) * halfLength, 0)
        .setRotation({ ...center, z: Math.sin(angle / 2), w: Math.cos(angle / 2) }).setCanSleep(false));
      world.createCollider(RAPIER.ColliderDesc.cuboid(halfWidth, halfLength, halfWidth).setMass(2), pendulum);
      world.createImpulseJoint(RAPIER.JointData.revolute(center, { ...center, y: halfLength }, { ...center, z: 1 }), support, pendulum, true);
      const crossings: number[] = [];
      let prev = pendulum.translation().x;
      for (let t = world.timestep; t < 4; t += world.timestep) {
        world.step();
        const x = pendulum.translation().x;
        if (prev > 0 && x <= 0) crossings.push(t - world.timestep * (-x) / (prev - x));
        prev = x;
      }
      const expectedPeriod = 2 * Math.PI * Math.sqrt(((halfLength ** 2 + halfWidth ** 2) / 3 + halfLength ** 2) / (HUMAN_GRAVITY * halfLength));
      expect(crossings.length).toBeGreaterThan(2);
      const measuredPeriod = (crossings.at(-1)! - crossings[0]) / (crossings.length - 1);
      expect(Math.abs(measuredPeriod / expectedPeriod - 1)).toBeLessThan(0.02);
      console.info('Pendulum periods (analytic/measured s):', expectedPeriod, measuredPeriod);
    } finally {
      world.free();
    }
  });
});
