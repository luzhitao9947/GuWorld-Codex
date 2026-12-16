import { afterEach, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { buildBeast, type BeastAnimInput } from '../src/render/beasts';
import { clearEmitters } from '../src/render/lightPool';
import type { TextureLibrary } from '../src/render/textures';

// Check the geometry in the assembled rig, not a separate portrait model.
function rig(kind: 'wolf' | 'alpha') {
  const lib = { procedural: () => new THREE.Texture() } as unknown as TextureLibrary;
  const beast = buildBeast(kind, lib);
  const spine = beast.root.children[0], front = spine.children[0];
  const [, ruff, head] = front.children;
  const [skull, nose, jaw, leftEar, leftEye, rightEar, rightEye] = head.children;
  const [chin, leftFang, rightFang] = jaw.children;
  beast.root.updateMatrixWorld(true);
  return { ...beast, head, jaw, front, spine, skull, ruff, nose, chin,
    portrait: [ruff, skull, nose, chin, leftEar, leftEye, rightEar, rightEye, leftFang, rightFang] as THREE.Mesh[] };
}

const box = (part: THREE.Object3D) => new THREE.Box3().setFromObject(part, true);
afterEach(clearEmitters);

for (const kind of ['wolf', 'alpha'] as const) {
  describe(kind + ' | thunder coat', () => {
    it('keeps the neck below the brow, the nose forward and the crest intact', () => {
      const { root, front, spine, head, jaw, skull, nose, chin, ruff } = rig(kind);
      expect(root.scale.toArray()).toEqual(Array(3).fill(kind === 'alpha' ? 1.56 : 1.06));
      expect(head.position.toArray()).toEqual([0, .22, .66]);
      expect(jaw.position.toArray()).toEqual([0, -.07, .08]);
      const gap = (box(skull).max.y - box(ruff).max.y) / root.scale.y;
      expect(gap).toBeGreaterThan(0);
      expect(gap).toBeLessThan(.025);
      expect(box(ruff).intersectsBox(box(skull))).toBe(true);
      expect(box(nose).max.z).toBeGreaterThan(box(skull).max.z + .02);
      expect(box(skull).max.z).toBeGreaterThan(box(chin).max.z);
      expect(spine.children.filter(o => o.type === 'Line')).toHaveLength(kind === 'alpha' ? 3 : 1);
      expect(front.children.filter(o => o.type === 'PointLight')).toHaveLength(kind === 'alpha' ? 1 : 0);
    });

    it('uses ten closed draw slots with no open edges or degenerate facets', () => {
      const { portrait, root } = rig(kind);
      expect(portrait).toHaveLength(10);
      let nodes = 0, triangles = 0;
      root.traverse(o => { nodes++; });
      expect(nodes).toBe(kind === 'alpha' ? 49 : 40);
      for (const { geometry: g } of portrait) {
        const p = g.getAttribute('position');
        expect(g.getAttribute('color').count).toBe(p.count);
        const idx = g.index!, directed = new Set<number>(), point = (i: number) =>
          new THREE.Vector3().fromBufferAttribute(p, idx.getX(i));
        triangles += idx.count / 3;
        let minArea = Infinity;
        for (let j = 0; j < idx.count; j += 3) {
          const t = new THREE.Triangle(point(j), point(j + 1), point(j + 2));
          minArea = Math.min(minArea, t.getArea());
          for (let k = 0; k < 3; k++) {
            directed.add(p.count * idx.getX(j + k) + idx.getX(j + (k + 1) % 3));
          }
        }
        expect(minArea).toBeGreaterThan(1e-9);
        expect(directed.size).toBe(idx.count);
        expect([...directed].every(e => directed.has((e % p.count) * p.count + Math.floor(e / p.count)))).toBe(true);
      }
      expect(triangles).toBeLessThan(2000);
    });

    it('opens and returns on the existing hinge, without moving the nose in head space', () => {
      const { root, jaw, nose, chin, head, update } = rig(kind);
      const at = (state: BeastAnimInput['combatState']) => {
        for (let i = 0; i < 12; i++) update({ dt: .05, speed: 0, combatState: state, hitFlash: 0, alive: true });
        root.updateMatrixWorld(true);
        const local = (o: THREE.Object3D) => o.matrixWorld.clone().premultiply(head.matrixWorld.clone().invert());
        const bounds = (o: THREE.Object3D) => {
          const p = (o as THREE.Mesh).geometry.getAttribute('position'), m = local(o);
          return new THREE.Box3().setFromPoints(Array.from({ length: p.count }, (_, i) =>
            new THREE.Vector3().fromBufferAttribute(p, i).applyMatrix4(m)));
        };
        expect(bounds(nose).max.z).toBeCloseTo(.406, 3);
        return [jaw.rotation.x, bounds(chin).min.y];
      };
      const [windup, lift] = at('windup'), [active, snap] = at('active'), [recovery, rest] = at('recovery');
      expect(windup).toBeCloseTo(.52, 4);
      expect(active).toBeCloseTo(.68, 4);
      expect(recovery).toBeLessThan(.14);
      expect(snap).toBeLessThan(lift);
      expect(lift).toBeLessThan(rest - .05);
    });
  });
}
