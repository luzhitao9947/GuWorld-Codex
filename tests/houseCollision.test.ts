import { describe, expect, it } from 'vitest';
import { Matrix4, Vector3 } from 'three';
import { LANDMARKS } from '../src/engine/terrain';
import { ACADEMY } from '../src/render/academy';
import type { BoxCollider } from '../src/render/architecture';
import { WorldScene } from '../src/render/worldScene';

const radius = 0.5; // player radius + movement clearance
const school: BoxCollider = {
  kind: 'box', cx: LANDMARKS.academy.x, cz: LANDMARKS.academy.z,
  hx: ACADEMY.width * 0.52, hz: ACADEMY.depth * 0.52, rot: ACADEMY.rotation,
  deck: { halfWidth: (ACADEMY.width + 1.5) / 2, halfDepth: (ACADEMY.depth + 1.9) / 2 },
};

// Use Three's own Y rotation as the reference frame, not the collider's trig.
// Only movement needs stubbing a scene: no renderer, assets, DOM or WebGL.
function fixture(box: BoxCollider, yaw = box.rot) {
  const scene: WorldScene = Object.create(WorldScene.prototype);
  Object.defineProperty(scene, 'arch', { value: { colliders: [box], cameraBounds: [] } });
  const matrix = new Matrix4().makeRotationY(yaw).setPosition(box.cx, 0, box.cz);
  const inverse = matrix.clone().invert();
  const world = (x: number, z: number) => new Vector3(x, 0, z).applyMatrix4(matrix);
  function move(x: number, z: number, dx: number, dz: number) {
    const a = world(x, z), b = world(x + dx, z + dz);
    const result = scene.resolveMove(a.x, a.z, b.x, b.z, radius);
    return new Vector3(result.x, 0, result.z).applyMatrix4(inverse);
  }
  return { scene, move, world, inverse };
}

describe('Building collision frames', () => {
  it('leaves the left forecourt and the approach to the first step clear', () => {
    const { move } = fixture(school);
    for (const x of [-3.1, 0, 3.1]) {
      let p = new Vector3(x, 0, x === 0 ? 8.96 : 7.2);
      for (let i = 0; i < 7; i++) {
        const next = move(p.x, p.z, 0, -0.28);
        expect(next.x).toBeCloseTo(x, 8);
        expect(next.z).toBeCloseTo(p.z - 0.28, 8);
        p = next;
      }
    }
  });

  it.each([school.rot, -0.35, 0.25, -0.9, Math.PI / 2, 0, Math.PI])(
    'stops at all four wall faces and preserves sliding at yaw %f', rot => {
      const { move } = fixture({ ...school, rot });
      for (const side of [-1, 1]) {
        const x = side * (school.hx + radius), z = side * (school.hz + radius);
        const lateral = move(x + side * 0.05, 1, -side * 0.22, -0.1);
        expect(lateral.x).toBeCloseTo(x, 8);
        expect(lateral.z).toBeCloseTo(0.9, 8);
        const front = move(3, z + side * 0.05, 0.1, -side * 0.22);
        expect(front.x).toBeCloseTo(3.1, 8);
        expect(front.z).toBeCloseTo(z, 8);
        expect(move(3, z, 0, 0.25 * side).z).toBeCloseTo(z + side * 0.25, 8);
      }
    },
  );

  it('uses the deck overhang for camera clipping, not as an extra wall for the actor', () => {
    const { scene, world, inverse, move } = fixture(school);
    const edge = school.deck!.halfDepth + 0.35;
    const clip = (from: number) => scene['clipCamera'](
      world(-3.1, from).setY(60), world(-3.1, 2).setY(60),
    ).applyMatrix4(inverse).z;
    // A sight line from outside is clipped. A pivot on the porch is exempt.
    expect(clip(8)).toBeGreaterThanOrEqual(edge);
    expect(clip(edge - 0.1)).toBeCloseTo(2, 8);
    expect(move(-3.1, edge, 0, -0.1).z).toBeCloseTo(edge - 0.1, 8);
  });

  it('keeps the existing opposite rotation convention for boxes without a deck', () => {
    const box = { ...school, deck: undefined, hx: 8.2, hz: 1, rot: 0.34 };
    const { move } = fixture(box, -box.rot);
    const edge = box.hz + radius;
    const slide = move(-2, edge + 0.03, 0.1, -0.21);
    expect(slide.x).toBeCloseTo(-1.9, 8);
    expect(slide.z).toBeCloseTo(edge, 8);
    expect(move(2, edge + 0.03, -0.1, 0).z).toBeCloseTo(edge + 0.03, 8);
  });
});
