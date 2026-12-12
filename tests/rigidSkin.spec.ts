import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { bakeRigidSkinned } from '../src/render/rigidSkin';

function makeArm() {
  const root = new THREE.Group();
  root.position.set(2, -0.4, -3);
  root.rotation.set(0.1, 0.35, -0.08);
  root.scale.set(1.18, 1.12, 0.91);
  const material = new THREE.MeshStandardMaterial();
  const upper = new THREE.Group();
  upper.position.set(0.2, 1.4, 0);
  root.add(upper);
  const sleeve = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.5, 0.14), material);
  sleeve.position.y = -0.25;
  upper.add(sleeve);
  const elbow = new THREE.Group();
  elbow.position.y = -0.5;
  upper.add(elbow);
  const forearm = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.4, 0.12), material);
  forearm.position.y = -0.2;
  elbow.add(forearm);
  return { root, material, upper, elbow };
}

function worldVertices(root: THREE.Object3D): THREE.Vector3[] {
  root.updateMatrixWorld(true);
  root.traverse((object) => {
    if ((object as THREE.SkinnedMesh).isSkinnedMesh) (object as THREE.SkinnedMesh).skeleton.update();
  });
  const points: THREE.Vector3[] = [];
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh) return;
    for (let i = 0; i < mesh.geometry.getAttribute('position').count; i++) {
      points.push(mesh.getVertexPosition(i, new THREE.Vector3()).applyMatrix4(mesh.matrixWorld));
    }
  });
  return points;
}

function expectSameSurface(actual: THREE.Object3D, reference: THREE.Object3D) {
  const a = worldVertices(actual);
  const b = worldVertices(reference);
  expect(a.length).toBe(b.length);
  expect(Math.max(...a.map((point, i) => point.distanceTo(b[i])))).toBeLessThan(1e-5);
}

describe('rigid skin batching preserves the original joint hierarchy', () => {
  it('preserves the bind-pose surface under a translated, rotated, non-unit root', () => {
    const original = makeArm();
    const batched = makeArm();
    const result = bakeRigidSkinned(batched.root, [{ material:batched.material, test:()=>true }], new Set());
    expect(result.mergedCount).toBe(2);
    expectSameSurface(batched.root, original.root);
  });

  it('preserves a bent elbow after the character root moves and turns', () => {
    const original = makeArm();
    const batched = makeArm();
    bakeRigidSkinned(batched.root, [{ material:batched.material, test:()=>true }], new Set());
    for (const rig of [original, batched]) {
      rig.root.position.set(-4, 0.2, 5);
      rig.root.rotation.y = -0.8;
      rig.upper.rotation.z = -0.45;
      rig.elbow.rotation.x = -1.15;
    }
    expectSameSurface(batched.root, original.root);
  });
});
