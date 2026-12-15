import { describe, expect, it } from 'vitest';
import { LANDMARKS } from '../src/engine/terrain';
import * as THREE from 'three';
import { ACADEMY, academyRoof, dressTimber } from '../src/render/academy';
import { mergeStaticMeshes } from '../src/render/mergeStatic';

function makeRoof() {
  const darkWood = new THREE.MeshStandardMaterial();
  const pillarWood = new THREE.MeshStandardMaterial();
  const roofTile = new THREE.MeshStandardMaterial();
  const bronze = new THREE.MeshStandardMaterial();
  return academyRoof(ACADEMY.width + 3.1, ACADEMY.depth + 3.3, ACADEMY.depth * 0.35,
    { darkWood, pillarWood, roofTile, bronze });
}

describe('Gu Yue academy envelope', () => {
  it('closes all four hips and has no reversed or zero-area roof faces', () => {
    const roof = makeRoof();
    const slopes = roof.children.filter((mesh): mesh is THREE.Mesh =>
      mesh instanceof THREE.Mesh && mesh.geometry.type === 'BufferGeometry');
    expect(slopes).toHaveLength(4);
    const rows: THREE.Vector3[][][] = [];
    for (const mesh of slopes) {
      const pos = mesh.geometry.getAttribute('position'), index = mesh.geometry.getIndex()!;
      const rings = new Map<number, THREE.Vector3[]>();
      const uv = mesh.geometry.getAttribute('uv');
      for (let i = 0; i < pos.count; i++) {
        const row = uv.getY(i);
        if (!rings.has(row)) rings.set(row, []);
        rings.get(row)!.push(new THREE.Vector3().fromBufferAttribute(pos, i));
      }
      rows.push([...rings.values()]);
      let minUp = Infinity;
      for (let i = 0; i < index.count; i += 3) {
        const [a, b, c] = [0, 1, 2].map(k => new THREE.Vector3().fromBufferAttribute(pos, index.getX(i + k)));
        minUp = Math.min(minUp, b.sub(a).cross(c.sub(a)).y);
      }
      expect(minUp).toBeGreaterThan(0);
    }
    for (const [i, slope] of rows.entries()) {
      const neighbour = rows[(i + 1) % 4];
      for (const [j, row] of slope.entries()) {
        expect(row.at(-1)!.distanceTo(neighbour[j][0])).toBeLessThan(1e-5);
      }
    }
  });

  it('retains material grouping and finite bounds after the game static pass', () => {
    const roof = makeRoof();
    // Raw (0,0) would straddle four 64 m cells, unlike the actual academy site.
    roof.position.set(LANDMARKS.academy.x, 0, LANDMARKS.academy.z);
    roof.rotation.y = ACADEMY.rotation;
    mergeStaticMeshes(roof, () => false);
    expect(roof.children.length).toBeLessThanOrEqual(6);
    const bounds = new THREE.Box3().setFromObject(roof);
    expect(bounds.min.y).toBeGreaterThan(-0.6);
    expect(bounds.max.y).toBeGreaterThan(2.6);
    expect(bounds.max.y).toBeLessThan(3.5);
    for (const child of roof.children as THREE.Mesh[]) {
      for (const attribute of Object.values(child.geometry.attributes)) {
        expect(attribute.array.every(Number.isFinite)).toBe(true);
      }
    }
  });

  it('keeps wood grain along vertical posts and metre scale despite texture repeats', () => {
    const map = new THREE.Texture();
    map.repeat.set(1, 3);
    const geo = new THREE.BoxGeometry(0.13, 2.45, 0.13);
    dressTimber(geo, new THREE.MeshStandardMaterial({ map }), 4);
    const uv = geo.getAttribute('uv');
    // First edge of the +Z face is horizontal, second edge vertical.
    expect(Math.abs(uv.getX(16) - uv.getX(18))).toBeCloseTo(1);
    expect(Math.abs(uv.getX(16) - uv.getX(17))).toBeCloseTo(0);
    expect(3 * Math.abs(uv.getY(16) - uv.getY(17))).toBeCloseTo(0.13 / 2.45);
  });
});
