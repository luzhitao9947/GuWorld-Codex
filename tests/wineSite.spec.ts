// No DOM, WebGL, user save, map editor or diagnostic camera needed.
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { LANDMARKS, heightAt } from '../src/engine/terrain';
import { wineFlags, winePetal, wineVault } from '../src/render/heritage';
import { suppressWineGround, wineFlagRows, wineInnerRings, wineOutdoorLeaves, wineVaultContains } from '../src/render/wineSite';
import { wineTissueMaterial } from '../src/render/wineTissue';

const { fissure, stoneDoor } = LANDMARKS;
const azimuth = Math.atan2(fissure.x - stoneDoor.x, fissure.z - stoneDoor.z);
const c = Math.cos(azimuth), s = Math.sin(azimuth), elevation = heightAt(stoneDoor.x, stoneDoor.z);
const world = (x: number, y: number, z: number): [number, number, number] => [
  stoneDoor.x + x * c + z * s, y + elevation, stoneDoor.z - x * s + z * c,
];
const ground = (x: number, z: number): boolean => {
  const [wx, , wz] = world(x, 0, z);
  return suppressWineGround(wx, heightAt(wx, wz), wz);
};

describe('Wine Monk H02, confined vegetation cleanup and tissue surface', () => {
  it('reads baked flag tops, retaining outdoor joints, staggered omissions and nearby undisturbed landmarks', () => {
    const verts = wineFlags().getAttribute('position');
    let n = 0;
    for (const row of wineFlagRows) for (const flag of row) {
      expect(verts.getX(n)).toBe(Math.fround(flag.mx));
      expect(verts.getZ(n)).toBe(Math.fround(flag.z));
      expect(ground(flag.mx, flag.z)).toBe(true);
      n += flag.coords.length * 9;
    }
    expect(n).toBe(verts.count);
    for (const row of wineFlagRows.slice(0, 19)) {
      if (row.length === 2) {
        const [a, b] = row;
        expect(ground((a.coords[5][0] + b.coords[0][0]) / 2, a.z)).toBe(false);
      }
      expect(ground(0.02, row[0].z + 0.274)).toBe(false);
      expect(ground(-2.16, row[0].z)).toBe(false);
    }
    expect(suppressWineGround(fissure.x, heightAt(fissure.x, fissure.z), fissure.z)).toBe(false);
    expect(suppressWineGround(LANDMARKS.academy.x, heightAt(LANDMARKS.academy.x, LANDMARKS.academy.z), LANDMARKS.academy.z)).toBe(false);
  });

  it('uses the actual inner triangles, not a broad rectangle that would hide outdoor leaves', () => {
    // Independent parity on the real render geometry. Skip the outer skin and
    // the course joining the outer rock to the aperture. Close only the mouth for this test.
    const p = (wineVault().getAttribute('position').array as Float32Array);
    const raw = [...p.subarray(380 * 9, (380 + 494) * 9)];
    for (let j = 0; j < 19; j++) raw.push(...p.subarray((913 + 2 * j) * 9, (914 + 2 * j) * 9));
    const ring = wineInnerRings[0];
    for (let j = 0; j < ring.length; j++) raw.push(...ring[j], ...ring[(j + 1) % ring.length], 0, 1, ring[0][2]);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(raw, 3));
    const shell = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
    const ray = new THREE.Raycaster();
    const direction = new THREE.Vector3(-1, 0.119, -0.043).normalize();
    let inside = 0, outside = 0;
    for (let i = 0; i < 15; i++) for (let j = 0; j < 14; j++) for (let k = 0; k < 10; k++) {
      const x = -5.19 + 0.77 * i, y = -2.37 + 1.13 * k, z = -14.93 + 1.16 * j;
      ray.set(new THREE.Vector3(x, y, z), direction);
      const hits = ray.intersectObject(shell).filter((p, i, all) => i === 0 || Math.abs(p.distance - all[i - 1].distance) > 1e-7);
      const within = (hits.length & 1) === 1;
      if (within) inside++; else outside++;
      expect(wineVaultContains(...world(x, y, z)), [x, y, z].join(',')).toBe(within);
    }
    expect(inside).toBeGreaterThan(400);
    expect(outside).toBeGreaterThan(400);
  });

  it('compacts only presented indoor leaves without touching worker positions, IDs or other species', () => {
    const data = new Float32Array([
      ...world(0, 0.4, 4),       // door approach: outside
      ...world(0.5, 2.1, -8.6),  // in sight of flower
      ...world(6.3, 2.1, -8.6),  // same Z but through the side of the rock
      ...world(0.5, 8.7, -8.6),  // above the same footprint
      ...world(0.4, 2.8, -10.2), // inside rear chamber
      ...world(0.4, 1.6, -15.8), // behind the blind end
      ...world(0, -2.6, -8.6),   // below the chamber floor
      LANDMARKS.plaza.x, 2, LANDMARKS.plaza.z,
    ]);
    const original = data.slice(), ids = new Uint16Array(data.length / 3);
    const count = wineOutdoorLeaves(data, ids);
    expect(data).toEqual(original);
    expect([...ids.slice(0, count)]).toEqual([0, 2, 3, 5, 6, 7]);
  });

  it('gives each unchanged shell/lining vertex bounded tissue coordinates, with no coat or metal', () => {
    const g = winePetal(), attr = g.getAttribute('wineTissue');
    expect(attr.count).toBe(g.getAttribute('position').count);
    const types = new Set<number>();
    for (let j = 0; j < attr.count; j++) {
      expect(Math.abs(attr.getX(j))).toBeLessThanOrEqual(1);
      expect(attr.getY(j)).toBeGreaterThanOrEqual(0);
      expect(attr.getY(j)).toBeLessThanOrEqual(1);
      types.add(attr.getZ(j));
    }
    expect([...types]).toEqual([0, 1]);
    const m = wineTissueMaterial();
    expect([m.metalness, m.clearcoat, m.specularIntensity]).toEqual([0, 0, 0.36]);
    const shader = { ...THREE.ShaderLib.physical, uniforms: {} };
    m.onBeforeCompile(shader as Parameters<typeof m.onBeforeCompile>[0], {} as THREE.WebGLRenderer);
    expect(shader.vertexShader).toContain('attribute vec3 wineTissue;');
    expect(shader.fragmentShader).toContain('diffuseColor.rgb *= wineLayer.rgb;');
    expect(shader.fragmentShader).toContain('normal = wineTissueNormal(');
    expect(shader.fragmentShader).toContain('roughnessFactor *= clamp(');
    expect(m.customProgramCacheKey()).toMatch(/^heritage-h02-/);
  });
});
