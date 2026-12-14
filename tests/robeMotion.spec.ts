import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { bakeRigidSkinned, setSkinInfluences } from '../src/render/rigidSkin';
import { makeFittedHand, makeRobeJacket } from '../src/render/robeJacket';
import { animateLegs, ankleHeight, planStep, settleFall } from '../src/render/legMotion';

describe('hero garment, wrist and support geometry', () => {
  it('keeps the sleeve stitched and normalized through the shoulder and elbow at casting angles', () => {
    const root = new THREE.Group();
    root.scale.set(0.97, 1.06, 0.97);
    root.position.set(-4, 2, 13);
    const pelvis = new THREE.Group(), spine = new THREE.Group();
    root.add(pelvis);
    pelvis.add(spine);
    const arm = (x: number) => {
      const shoulder = new THREE.Group(), elbow = new THREE.Group();
      spine.add(shoulder);
      shoulder.add(elbow);
      shoulder.position.set(x, 0.39, 0);
      elbow.position.y = -0.28;
      return { shoulder, elbow };
    };
    const left = arm(-0.21), right = arm(0.21);
    const fabric = new THREE.MeshStandardMaterial();
    const profile = [[0.146, 0], [0.188, 0.29], [0.19, 0.37], [0.167, 0.42], [0.062, 0.465]]
      .map(([radius, y]) => new THREE.Vector2(radius, y));
    const jacket = makeRobeJacket(spine, pelvis, [left, right], profile, fabric, false);
    const count = jacket.geometry.getAttribute('position').count;
    spine.add(jacket);
    right.elbow.add(new THREE.Mesh(new THREE.BoxGeometry(0.01, 0.01, 0.01), fabric));
    const { skeleton, meshes } = bakeRigidSkinned(root, [{ material: fabric, test: () => true }], new Set());
    const geometry = meshes[0].geometry;
    const weights = geometry.getAttribute('skinWeight') as THREE.BufferAttribute;
    const indices = geometry.getAttribute('skinIndex') as THREE.BufferAttribute;
    const normals = geometry.getAttribute('normal');
    let blended = 0, maxError = 0;
    const normal = new THREE.Vector3();
    const weights4 = new THREE.Vector4(), joints4 = new THREE.Vector4();
    const vertexOffset = weights.count - count;
    for (let i = vertexOffset; i < weights.count; i++) {
      weights4.fromBufferAttribute(weights, i);
      joints4.fromBufferAttribute(indices, i);
      const error = Math.abs(weights4.x + weights4.y + weights4.z + weights4.w - 1);
      maxError = Math.max(maxError, error, Math.abs(normal.fromBufferAttribute(normals, i).length() - 1));
      if (weights4.y > 0 && weights4.x > 0) blended++;
      if (!joints4.toArray().every(index => index >= 0 && index < skeleton.bones.length)) throw new Error('Missing joint');
    }
    expect(maxError).toBeLessThan(1e-5);
    expect(blended).toBeGreaterThan(500);
    right.shoulder.rotation.set(-1.2, -0.4, 0.6);
    right.elbow.rotation.x = -1.35;
    left.shoulder.rotation.set(-0.8, 0.4, -0.3);
    left.elbow.rotation.x = -1.2;
    root.updateMatrixWorld(true);
    skeleton.update();
    const vertices = Array.from({ length: count }, (_, i) => meshes[0].getVertexPosition(i + vertexOffset, new THREE.Vector3()));
    const edgeCount = new Map<string, number>();
    const faces = geometry.getIndex()!;
    let maxSeparation = 0;
    for (let i = 0; i < faces.count; i += 3) {
      if (faces.getX(i) < vertexOffset) continue;
      for (let j = 0; j < 3; j++) {
        const a = faces.getX(i + j) - vertexOffset, b = faces.getX(i + (j + 1) % 3) - vertexOffset;
        const edge = [Math.min(a, b), Math.max(a, b)].join('/');
        edgeCount.set(edge, (edgeCount.get(edge) ?? 0) + 1);
        maxSeparation = Math.max(maxSeparation, vertices[a].distanceTo(vertices[b]));
      }
    }
    // Open borders are the collar, the waist, and the two cuff linings. There are no free shoulder/elbow edges.
    expect([...edgeCount.values()].filter(n => n === 1).length).toBe(48 * 2 + 36 * 2);
    expect(Math.max(...edgeCount.values())).toBe(2);
    expect(maxSeparation).toBeLessThan(0.14);
  });

  it('rejects non-finite weights and dangling joint indices', () => {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry());
    const joint = new THREE.Group();
    const weights = new Float32Array(4);
    expect(() => setSkinInfluences(mesh, [joint], new Uint16Array(8).fill(1), weights)).toThrow();
    expect(() => setSkinInfluences(mesh, [joint], new Uint16Array(8), weights.fill(NaN))).toThrow();
  });

  it('preserves facial morphs and pads hand vertices with zero displacement in the shared batch', () => {
    const root = new THREE.Group(), wrist = new THREE.Group();
    const skin = new THREE.MeshStandardMaterial();
    const source = new THREE.PlaneGeometry();
    source.morphTargetsRelative = true;
    const delta = new THREE.Float32BufferAttribute(new Float32Array(12), 3);
    delta.name = 'blink';
    delta.setY(0, -0.01);
    source.morphAttributes.position = [delta];
    source.morphAttributes.normal = [new THREE.Float32BufferAttribute(new Float32Array(12), 3)];
    const { palm } = makeFittedHand(1, skin, wrist);
    wrist.add(palm);
    root.add(wrist, new THREE.Mesh(source, skin));
    const { meshes } = bakeRigidSkinned(root, [{ material: skin, test: () => true }], new Set());
    const blink = meshes[0].geometry.morphAttributes.position![0];
    expect(meshes[0].geometry.morphTargetsRelative).toBe(true);
    expect(blink.name).toBe('blink');
    expect(blink.array.slice(0, -12).every(value => value === 0)).toBe(true);
    expect(blink.getY(blink.count - 4)).toBeCloseTo(-0.01, 6);
    expect(meshes[0].morphTargetDictionary?.blink).toBe(0);
    meshes[0].morphTargetInfluences![0] = 1;
    root.updateMatrixWorld(true);
    meshes[0].skeleton.update();
    const initial = meshes[0].geometry.getAttribute('position');
    const wristPoint = new THREE.Vector3().fromBufferAttribute(initial, 5);
    expect(meshes[0].getVertexPosition(5, new THREE.Vector3()).distanceTo(wristPoint)).toBeLessThan(1e-5);
    const eyelid = new THREE.Vector3().fromBufferAttribute(initial, blink.count - 4);
    expect(meshes[0].getVertexPosition(blink.count - 4, new THREE.Vector3()).y).toBeCloseTo(eyelid.y - 0.01, 6);
  });

  it('keeps both mirrored hand surfaces aligned to the authored UVs with outward normals', () => {
    for (const side of [-1, 1] as const) {
      const { palm: hand } = makeFittedHand(side, new THREE.MeshStandardMaterial(), new THREE.Group());
      const positions = hand.geometry.getAttribute('position');
      const uv = hand.geometry.getAttribute('uv');
      const normals = hand.geometry.getAttribute('normal');
      expect(positions.count).toBeGreaterThan(9000);
      expect(uv.count).toBe(positions.count);
      expect(uv.array.every(x => x >= 0 && x <= 1)).toBe(true);
      let area = 0;
      for (let i = 0; i < positions.count; i += 3) {
        const v = [i, i + 1, i + 2].map(index => new THREE.Vector3().fromBufferAttribute(positions, hand.geometry.index?.getX(index) ?? index));
        const n = new THREE.Vector3().fromBufferAttribute(normals, i);
        area += v[1].sub(v[0]).cross(v[2].sub(v[0])).dot(n);
      }
      expect(area).toBeGreaterThan(0.04);
    }
  });

  it('deforms the cast seal without pulling the finger webbing into spikes', () => {
    const root = new THREE.Group(), wrist = new THREE.Group();
    const skin = new THREE.MeshStandardMaterial();
    const { palm, joints } = makeFittedHand(1, skin, wrist);
    root.add(wrist);
    wrist.add(palm, new THREE.Mesh(new THREE.BoxGeometry(0.01, 0.01, 0.01), skin));
    const count = palm.geometry.getAttribute('position').count;
    const { meshes, skeleton } = bakeRigidSkinned(root, [{ material: skin, test: () => true }], new Set());
    joints[0].rotation.y = -0.47 * 0.47;
    for (let i = 1; i < joints.length; i++) joints[i].rotation.z = i <= 2 ? 0.045 : -0.47;
    root.updateMatrixWorld(true);
    skeleton.update();
    const original = meshes[0].geometry.getAttribute('position');
    const a = new THREE.Vector3(), b = new THREE.Vector3();
    let maxRatio = 0;
    for (let i = 0; i < count; i++) {
      const j = i % 3 === 2 ? i - 2 : i + 1;
      const initial = a.fromBufferAttribute(original, i).distanceTo(b.fromBufferAttribute(original, j));
      const posed = meshes[0].getVertexPosition(i, a).distanceTo(meshes[0].getVertexPosition(j, b));
      maxRatio = Math.max(maxRatio, posed / initial);
    }
    expect(maxRatio).toBeLessThan(1.55);
  });

  it('uses the lowest heel or toe through the fall on tilted ground for nonuniform character scales', () => {
    const root = new THREE.Group(), pelvis = new THREE.Group();
    root.position.set(-6, 19, 8);
    root.scale.set(0.93, 1.06, 0.93);
    root.rotation.y = -0.73;
    root.add(pelvis);
    const floor = (x: number, z: number) => 19 + (x + 6) * 0.018 - (z - 8) * 0.032;
    const legs = [-1, 1].map(side => {
      const hip = new THREE.Group(), knee = new THREE.Group(), ankle = new THREE.Group();
      pelvis.add(hip); hip.add(knee); knee.add(ankle);
      hip.position.set(0.095 * side, -0.04, 0);
      knee.position.y = -0.44;
      ankle.position.y = -0.40;
      hip.rotation.set(-0.12, 0, side * 0.09);
      knee.rotation.x = 0.45;
      ankle.rotation.set(0.1, side * 0.24, 0);
      return { hip, knee, ankle };
    });
    for (let i = 0; i <= 30; i++) {
      pelvis.rotation.x = -Math.PI * i / 60;
      pelvis.position.y = 0.75;
      settleFall(root, pelvis, legs, floor);
      const heights = legs.flatMap(({ ankle }) => [-0.048, 0.048].flatMap(x => [-0.061, 0.187].map(z => {
        const p = ankle.localToWorld(new THREE.Vector3(x, -0.049, z));
        return p.y - floor(p.x, p.z);
      })));
      expect(Math.min(...heights)).toBeGreaterThanOrEqual(-0.000001);
      if (pelvis.position.y > 0.151) expect(Math.min(...heights)).toBeCloseTo(0, 6);
    }
  });

  it('keeps the rounded boot clear of the ground at both extremes of the dodge transition', () => {
    for (const pitch of [-0.12, 0, 0.34, 0.68]) {
      const edgeHeights = [-0.061, 0.187].map(z => ankleHeight(pitch) - 0.049 * Math.cos(pitch) - z * Math.sin(pitch));
      expect(Math.min(...edgeHeights)).toBeCloseTo(0, 6);
    }
  });

  it('keeps the supporting ankle and sole on the ground across scale changes at a steady run', () => {
    for (const scale of [0.92, 1, 1.11]) {
      const root = new THREE.Group(), pelvis = new THREE.Group();
      root.scale.setScalar(scale);
      root.add(pelvis);
      const hip = new THREE.Group(), knee = new THREE.Group(), ankle = new THREE.Group();
      pelvis.add(hip); hip.add(knee); knee.add(ankle);
      hip.position.set(0.095, -0.04, 0);
      knee.position.y = -0.44;
      ankle.position.y = -0.4;
      const stride = 2.44 * scale;
      const samples = [];
      for (let frame = 0; frame < 9; frame++) {
        const cycle = frame / 32;
        const target = planStep(cycle, stride, 1, 0, scale);
        root.position.z = cycle * stride;
        pelvis.position.y = 0.87;
        pelvis.rotation.x = 0.05;
        animateLegs(root, pelvis, [{ hip, knee, ankle }], [target], () => 0);
        samples.push(ankle.getWorldPosition(new THREE.Vector3()).z);
        const heel = ankle.localToWorld(new THREE.Vector3(0, -0.049, -0.061));
        const toe = ankle.localToWorld(new THREE.Vector3(0, -0.049, 0.187));
        expect(Math.min(heel.y, toe.y)).toBeCloseTo(0, 5);
      }
      expect(Math.max(...samples) - Math.min(...samples)).toBeLessThan(1e-5);
    }
  });
});
