import { afterEach, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { buildBeast } from '../src/render/beasts';
import { clearEmitters } from '../src/render/lightPool';
import type { TextureLibrary } from '../src/render/textures';

function assembled(kind: 'wolf' | 'alpha') {
  const maps: string[] = [];
  const lib = { procedural: (name: string) => {
    maps.push(name);
    return new THREE.Texture();
  } } as unknown as TextureLibrary;
  const rig = buildBeast(kind, lib);
  const [front, hind] = rig.root.children[0].children;
  const legs = [front, hind].flatMap(body => body.children.slice(-2).map(hip => {
    const [upper, hock] = hip.children, [lower, paw] = hock.children;
    return { hip, hock, upper: upper as THREE.Mesh, lower: lower as THREE.Mesh, paw: paw as THREE.Mesh };
  }));
  const torso = [front.children[0], hind.children[0]] as THREE.Mesh[];
  const tail = hind.children[1] as THREE.Mesh;
  const meshes = [...torso, tail, ...legs.flatMap(l => [l.upper, l.lower, l.paw])];
  return { ...rig, maps, legs, torso, tail, meshes };
}

afterEach(clearEmitters);

for (const kind of ['wolf', 'alpha'] as const) {
  describe(kind + ' | thunder pelt', () => {
    it('keeps 15 original body slots as closed, textured solids', () => {
      const { meshes, maps } = assembled(kind);
      expect(maps).toEqual(['wolf_fur_thunder', 'thunder_veins']);
      expect(meshes).toHaveLength(15);
      let triangles = 0;
      for (const { geometry: g } of meshes) {
        const p = g.getAttribute('position'), idx = g.index!;
        const edges = new Set<number>();
        const point = (i: number) => new THREE.Vector3().fromBufferAttribute(p, idx.getX(i));
        let min = Infinity, volume = 0;
        triangles += idx.count / 3;
        for (const name of ['uv', 'color', 'position', 'normal']) {
          const a = g.getAttribute(name);
          expect(a.count).toBe(p.count);
          expect(Array.from(a.array).every(Number.isFinite)).toBe(true);
        }
        for (let i = 0; i < idx.count; i += 3) {
          const a = point(i), b = point(i + 1), c = point(i + 2);
          min = Math.min(min, new THREE.Triangle(a, b, c).getArea());
          volume += a.dot(b.cross(c)) / 6;
          for (let j = 0; j < 3; j++) edges.add(idx.getX(i + j) * p.count + idx.getX(i + (j + 1) % 3));
        }
        expect(min).toBeGreaterThan(1e-9);
        expect(volume).toBeGreaterThan(0);
        expect(edges.size).toBe(idx.count);
        expect([...edges].every(e => edges.has((e % p.count) * p.count + Math.floor(e / p.count)))).toBe(true);
      }
      expect(triangles).toBeLessThan(3600);
    });

    it('keeps the flash, pulse and fade on a bounded saddle and shoulder mask', () => {
      const { torso, legs, tail, update } = assembled(kind);
      const storm = torso[0].material as THREE.MeshPhysicalMaterial;
      for (const m of [...torso, ...legs.map(l => l.upper)]) {
        expect(m.material).toBe(storm);
        const coord = m.geometry.getAttribute('storm');
        expect(coord.count).toBe(m.geometry.getAttribute('position').count);
        const weights = Array.from({ length: coord.count }, (_, i) => coord.getZ(i));
        expect(Math.min(...weights)).toBe(0);
        expect(Math.max(...weights)).toBeGreaterThan(.5);
        expect(Math.max(...weights)).toBeLessThanOrEqual(1);
      }
      for (const m of [tail, ...legs.flatMap(l => [l.lower, l.paw])]) {
        expect(m.material).not.toBe(storm);
        expect(m.geometry.getAttribute('storm')).toBeUndefined();
      }
      const flash = { dt: .04, speed: 2, combatState: 'active' as const, hitFlash: 1, alive: true };
      update(flash);
      expect(storm.emissive.getHex()).toBe(0xb83622);
      expect(storm.emissiveIntensity).toBe(1.65);
      update({ ...flash, hitFlash: 0 });
      expect(storm.emissive.getHex()).toBe(kind === 'wolf' ? 0x3f8de0 : 0x6ac2ff);
      const prior = storm.emissiveIntensity;
      update({ ...flash, alive: false, combatState: 'dead' });
      expect(storm.emissiveIntensity).toBeLessThan(prior);
    });

    it('preserves the paw rectangle and lower-leg support over the live pitch envelope', () => {
      const { legs } = assembled(kind);
      for (const { hip, hock, upper, lower, paw } of legs) {
        expect(hip.position.y).toBe(-.1);
        expect(upper.position.y).toBe(-.18);
        expect(hock.position.y).toBe(-.35);
        expect(lower.position.toArray()).toEqual([0, -.16, -.02]);
        expect(paw.position.toArray()).toEqual([0, -.32, .03]);
        const points = (m: THREE.Mesh) => {
          const a = m.geometry.getAttribute('position');
          return Array.from({ length: a.count }, (_, i) => new THREE.Vector3().fromBufferAttribute(a, i));
        };
        const foot = points(paw);
        for (const x of [-.045, .045]) for (const z of [-.065, .065]) {
          expect(foot.some(v => v.distanceTo(new THREE.Vector3(x, -.03, z)) < 1e-7)).toBe(true);
        }
        const ankle = [...foot.map(v => v.add(paw.position)), ...points(lower).map(v => v.add(lower.position))];
        let worst = 0;
        // Front/rear pitch < 74 degrees. Original cylinder's lowest support
        // is at -330 mm; the original paw sole is at -350 mm in hock space.
        for (let deg = -74; deg <= 74; deg += .5) {
          const a = THREE.MathUtils.degToRad(deg);
          const h = (y: number, z: number) => y * Math.cos(a) - z * Math.sin(a);
          const old = Math.min(h(-.33, -.056), h(-.33, .016), h(-.35, -.035), h(-.35, .095));
          const current = Math.min(...ankle.map(v => h(v.y, v.z)));
          worst = Math.max(worst, Math.abs(old - current));
        }
        expect(worst).toBeLessThan(1e-7);
      }
    });
  });
}
