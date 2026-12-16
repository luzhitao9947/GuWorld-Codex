import { beforeAll, describe, expect, it } from 'vitest';
import * as T from 'three';
import { LANDMARKS, walkSurfaceAt } from '../src/engine/terrain';
import { buildArchitecture, type ArchitectureRig } from '../src/render/architecture';
import type { TextureLibrary } from '../src/render/textures';
import { WorldScene } from '../src/render/worldScene';

const mouth = LANDMARKS.springMouth;
let arch: ArchitectureRig;
const obstacles: T.Mesh[] = [];

beforeAll(async () => {
  // Build the actual merged cave and colliders. No GPU or network in this test.
  const texture = () => new T.Texture();
  arch = await buildArchitecture({
    loadPbr: async () => {}, procedural: texture, proceduralSized: texture,
    tiled: () => ({ map: texture(), normalMap: texture(), roughnessMap: texture() }),
    pbrMaterial: (_: string, rx: number, ry: number, opts: T.MeshStandardMaterialParameters) => {
      const map = texture();
      map.repeat.set(rx, ry);
      return new T.MeshStandardMaterial({ ...opts, map });
    },
  } as unknown as TextureLibrary);
  arch.group.updateMatrixWorld(true);
  const bounds = new T.Box3().setFromCenterAndSize(
    new T.Vector3(mouth.x, 13, mouth.z), new T.Vector3(10, 10, 18));
  arch.group.traverseVisible(o => {
    if (o instanceof T.Mesh && !o.material.transparent && bounds.intersectsBox(new T.Box3().setFromObject(o))) {
      obstacles.push(o);
    }
  });
}, 20_000);

function orbit(yaw: number, pitch: number, distance: number) {
  const camera = new T.PerspectiveCamera(52, 16 / 9, 0.25, 920);
  const scene = Object.assign(Object.create(WorldScene.prototype), {
    camera, arch, camInit: false, shakeAmp: 0, titleFocus: null,
    camPosCur: new T.Vector3(), camLookCur: new T.Vector3(),
    camYaw: yaw, camPitch: pitch, camDist: distance,
  });
  const engine = { playerFighter: { state: 'idle' }, combat: { projectiles: [] } };
  return (x: number, z: number) => {
    const y = walkSurfaceAt(x, z);
    scene.updateCamera(engine, 0.1, x, y, z, null);
    camera.updateMatrixWorld();
    return { eye: camera.position.clone(), pivot: new T.Vector3(x, y + 1.58, z),
      forward: camera.getWorldDirection(new T.Vector3()) };
  };
}

describe('Spirit Spring: two-way entrance', () => {
  it('leaves headroom in the actual rock, not just in the camera volume', () => {
    const ray = new T.Raycaster(), up = new T.Vector3(0, 1, 0);
    expect(obstacles.length).toBeGreaterThan(0);
    for (const dx of [-1.2, 0, 0.6, 1.2]) {
      for (const dz of [-2, -1.5, -1.3, -0.5, 0, 0.6, 1]) {
        const x = mouth.x + dx, z = mouth.z + dz, ground = walkSurfaceAt(x, z);
        ray.set(new T.Vector3(x, ground + 0.35, z), up);
        const roof = ray.intersectObjects(obstacles, false)[0];
        expect(roof).toBeDefined(); // a hole is not a fix
        expect(roof.point.y - ground).toBeGreaterThan(3);
      }
    }
  });

  it('keeps eye, crown and forward direction clear while crossing the old ceiling', () => {
    for (const sign of [1, -1]) for (const dx of [-1.2, 0, 1.2]) {
      for (const [pitch, distance] of [[0.223, 4.4], [0.34, 6.2], [0.9, 12.5]]) {
        const x = mouth.x + dx, sample = orbit(sign > 0 ? Math.PI : 0, pitch, distance);
        let z = mouth.z + (sign > 0 ? -7 : 6.51), previous = sample(x, z);
        for (let step = 0; step < 32; ++step) {
          z += 0.42 * sign;
          const next = sample(x, z);
          expect(next.forward.z * sign).toBeGreaterThan(0.7);
          expect(next.eye.distanceTo(next.pivot)).toBeGreaterThan(1.7);
          expect(next.eye.distanceTo(previous.eye)).toBeLessThan(1.35);
          const crown = next.pivot.clone().add(new T.Vector3(0, 0.35, 0));
          const ray = new T.Raycaster(next.eye, crown.clone().sub(next.eye).normalize(), 0.25,
            crown.distanceTo(next.eye));
          expect(ray.intersectObjects(obstacles, false).length).toBe(0);
          previous = next;
        }
      }
    }
  });
});
