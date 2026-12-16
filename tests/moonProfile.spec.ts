import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { VfxRig } from '../src/render/vfx';
import type { Projectile } from '../src/engine/combat';
import type { TextureLibrary } from '../src/render/textures';

// Geometry gate, not a substitute for checking the native composited frame.
function setup(edge: boolean) {
  const texture = new THREE.Texture();
  const rig = new VfxRig({ procedural: () => texture } as unknown as TextureLibrary);
  const p: Projectile = {
    id: 1, ownerId: 'player', team: 'player', x: -37, z: -26, dirX: 1 / Math.sqrt(10),
    dirZ: -3 / Math.sqrt(10), speed: edge ? 34 : 28, damage: edge ? 48 : 22,
    radius: 0.55, life: 1.01, pierce: edge, edge, hit: new Set(),
  };
  rig.syncProjectiles([Object.freeze(p)], 1 / 60);
  rig.group.updateMatrixWorld();
  const group = rig.group.children[0];
  const faces: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>[] = [];
  group.traverse(m => {
    if (m instanceof THREE.Mesh && m.material instanceof THREE.ShaderMaterial) faces.push(m);
  });
  expect(faces).toHaveLength(2);
  const [core, haze] = faces;
  const camera = new THREE.PerspectiveCamera(46, 16 / 9, .1, 100);
  function draw(degrees: number, pitch = .16, ndcX = 0, ndcY = 0) {
    const yaw = Math.atan2(-p.dirX, -p.dirZ) + THREE.MathUtils.degToRad(degrees);
    camera.position.set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch))
      .multiplyScalar(6).add(group.position);
    camera.lookAt(group.position);
    const halfHeight = 6 * Math.tan(THREE.MathUtils.degToRad(camera.fov * .5));
    camera.position.add(new THREE.Vector3(-ndcX * camera.aspect, -ndcY, 0)
      .multiplyScalar(halfHeight).applyQuaternion(camera.quaternion));
    camera.updateMatrixWorld();
    for (const m of faces) {
      m.onBeforeRender({} as THREE.WebGLRenderer, {} as THREE.Scene, camera, m.geometry, m.material, rig.group);
    }
    return camera.position.clone().sub(group.position).normalize();
  }
  return { p, group, core, haze, draw };
}

describe.each([false, true])('Moon flight optics, rank two = %s', edge => {
  it('does not redirect the cast, light or wake and restores the original shoulder view', () => {
    const { group, core, haze, draw } = setup(edge);
    const others: THREE.Object3D[] = [];
    group.traverse(n => { if (n !== core && n !== haze) others.push(n); });
    const transforms = () => others.map(n => n.matrixWorld.toArray());
    const reference = transforms(), shoulder = core.matrixWorld.toArray(), mist = haze.matrixWorld.toArray();
    for (const sign of [-1, 1]) {
      for (const angle of [90, 164, 180, 58, 7, 0, 34, 35]) {
        draw(angle * sign);
        expect(transforms()).toEqual(reference);
        if (angle <= 35) {
          expect(core.matrixWorld.toArray()).toEqual(shoulder);
          expect(haze.matrixWorld.toArray()).toEqual(mist);
        }
      }
    }
  });

  it('leaves a legible crescent on both sides without growing its broadside past the hit radius', () => {
    const { group, p, core, haze, draw } = setup(edge);
    for (const angle of [-110, -90, -70, 70, 90, 110]) {
      const eye = draw(angle);
      const facing = new THREE.Vector3(0, 1, 0).transformDirection(core.matrixWorld);
      expect(Math.abs(facing.dot(eye))).toBeGreaterThan(Math.abs(angle) === 90 ? .85 : .4);
      expect(haze.quaternion.angleTo(core.quaternion)).toBeLessThan(1e-6);
      expect(haze.scale.z / core.scale.z).toBeCloseTo(1.1);
      const points = core.geometry.getAttribute('position');
      let reach = 0;
      const v = new THREE.Vector3();
      for (let i = 0; i < points.count; i++) {
        v.fromBufferAttribute(points, i).applyMatrix4(core.matrixWorld).sub(group.position);
        reach = Math.max(reach, v.length());
      }
      expect(reach).toBeLessThanOrEqual(p.radius);
      expect(reach).toBeGreaterThan(.44);
    }
  });

  it('prevents a second collapse in the lower corners on a high follow-camera pan', () => {
    const { core, haze, draw } = setup(edge);
    const shoulder = core.matrixWorld.clone();
    for (const sign of [-1, 1]) {
      for (const pitch of [.65, .82, 1.02]) {
        for (const angle of [100, 113, 121, 132]) {
          const ray = draw(angle * sign, pitch, .78 * sign, -.68);
          const facing = new THREE.Vector3(0, 1, 0).transformDirection(core.matrixWorld);
          expect(facing.dot(ray)).toBeGreaterThan(.25);
          expect(haze.quaternion.angleTo(core.quaternion)).toBeLessThan(1e-6);
        }
      }
    }
    draw(0);
    expect(core.matrixWorld.equals(shoulder)).toBe(true);
  });

  it('moves continuously through both profiles and the yaw seam, including steep views', () => {
    const { core, draw } = setup(edge);
    let maxDelta = 0, minFacing = 1;
    for (const pitch of [.08, .22, .6, .9, 1.12]) {
      draw(-181, pitch);
      const prev = core.quaternion.clone();
      for (let i = -180; i <= 181; i++) {
        const eye = draw(i, pitch);
        minFacing = Math.min(minFacing, Math.abs(new THREE.Vector3(0, 1, 0).transformDirection(core.matrixWorld).dot(eye)));
        maxDelta = Math.max(maxDelta, core.quaternion.angleTo(prev));
        prev.copy(core.quaternion);
      }
    }
    expect(minFacing).toBeGreaterThan(.30);
    expect(THREE.MathUtils.radToDeg(maxDelta)).toBeLessThan(3);
  });
});
