import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { ACADEMY_STAIRS, LANDMARKS } from '../src/engine/terrain';
import { ACADEMY } from '../src/render/academy';
import { academyThreshold } from '../src/render/academyEntry';
import { academyApronGLSL } from '../src/render/academyYard';
import { buildTerrain, type TerrainRig } from '../src/render/terrainMesh';
import type { TextureLibrary } from '../src/render/textures';
import type { WorldWorkerPool } from '../src/render/workerPool';

// Check the real terrain material and its shader injection without a DOM, a
// texture fetch or a worker pool. Flat stripes only stand in for the heights.
describe('Gu Yue: light returned by the gallery ground', () => {
  let rig: TerrainRig;
  const shader = {
    uniforms: {}, vertexShader: THREE.ShaderLib.standard.vertexShader,
    fragmentShader: THREE.ShaderLib.standard.fragmentShader,
  } as Parameters<THREE.Material['onBeforeCompile']>[0];

  beforeAll(async () => {
    const tex = {
      loadPbr: async () => ({ map: new THREE.Texture(), normalMap: new THREE.Texture(), roughnessMap: new THREE.Texture() }),
      procedural: () => new THREE.Texture(),
    } as unknown as TextureLibrary;
    const stripes = {
      dispatch: async ({ rowStart, rowEnd, segX }: { rowStart: number; rowEnd: number; segX: number }) => {
        const n = (rowEnd + 1 - rowStart) * (segX + 1);
        return { rowStart, rowEnd, positions: new Float32Array(n * 3), normals: new Float32Array(n * 3),
          splats: new Float32Array(n * 4), extra: new Float32Array(n * 2) };
      },
    } as unknown as WorldWorkerPool;
    rig = await buildTerrain(tex, stripes);
    const material = rig.terrain.material as THREE.MeshStandardMaterial;
    material.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
  });

  it('reuses the same splat reads and indirect diffuse path; no emissive floor, decal mesh or light', () => {
    const s = shader.fragmentShader;
    expect(s).toContain(academyApronGLSL);
    expect(s).toContain('irradiance += apronBounce;');
    expect(s.indexOf('irradiance += apronBounce;')).toBeGreaterThan(s.indexOf('#include <lights_fragment_maps>'));
    expect(s.indexOf('irradiance += apronBounce;')).toBeLessThan(s.indexOf('#include <lights_fragment_end>'));
    expect(s).toContain('#include <aomap_fragment>');
    expect(academyApronGLSL).not.toMatch(/sampler|texture2D|textureLod|totalEmissiveRadiance/);
    expect(Object.values(shader.uniforms).filter(u => u.value instanceof THREE.Texture)).toHaveLength(12);
    expect((rig.terrain.material as THREE.MeshStandardMaterial).emissive.getHex()).toBe(0);
    let lights = 0;
    rig.group.traverse(n => { if (n instanceof THREE.Light) lights++; });
    expect(lights).toBe(0);
    expect(rig.group.children).toHaveLength(2); // existing ground and distant peaks
  });

  it('follows the current lantern mix, clamps invalid values and keeps the off switch independent', () => {
    const pair = shader.uniforms.uAcademyApron.value as THREE.Vector2;
    expect(pair.toArray()).toEqual([1, 0]);
    for (const [solar, expected] of [[0, 0], [0.37, 0.37], [1, 1], [4, 1], [-1, 0], [NaN, 0], [0, 0]]) {
      rig.update(1 / 60, solar);
      expect(pair.toArray()).toEqual([1, expected]);
    }
    pair.x = 0;
    rig.update(1 / 60, 1);
    expect(pair.toArray()).toEqual([0, 1]);
    pair.x = 1;
  });

  it('locates both physical newel shades in the same signed frame as the on-ground receiver', () => {
    const m = () => new THREE.MeshStandardMaterial();
    const mats = { pillarWood: m(), darkWood: m(), woodFloor: m(), windowPaper: m(), lanternMat: m() };
    const threshold = academyThreshold(mats, ACADEMY_STAIRS.bottomY);
    const { x, z } = LANDMARKS.academy;
    threshold.position.set(x, ACADEMY_STAIRS.originY, z);
    threshold.rotation.y = ACADEMY.rotation;
    threshold.updateMatrixWorld();
    const origin = shader.uniforms.uAcademy.value as THREE.Vector4;
    const span = shader.uniforms.uDeck.value as THREE.Vector3;
    const sources: number[] = [];
    threshold.traverse(obj => {
      if (!(obj instanceof THREE.Mesh) || obj.material !== mats.windowPaper || !(obj.geometry instanceof THREE.BoxGeometry)) return;
      const p = obj.getWorldPosition(new THREE.Vector3());
      const dx = p.x - origin.x, dz = p.z - origin.y;
      const u = origin.z * dx - origin.w * dz, v = origin.w * dx + origin.z * dz;
      expect(Math.abs(u)).toBeCloseTo(1.144, 8);
      expect(v).toBeCloseTo(span.y + span.z, 8);
      expect(v).toBeCloseTo(ACADEMY_STAIRS.foot, 8);
      sources.push(Math.sign(u));
    });
    expect(sources.sort()).toEqual([-1, 1]);
    expect(span.x).toBeCloseTo((ACADEMY.width + 1.5) * 0.5, 8);
    expect(shader.fragmentShader).toContain('mat2(uAcademy.z, uAcademy.w, -uAcademy.w, uAcademy.z) * rel');
    expect(academyApronGLSL).toContain('vec2(1.144, foot)');
    expect(academyApronGLSL).toContain('vec2(-4.17, 3.37)');
    expect(academyApronGLSL).toContain('vec2(-3.37, 3.37)');
  });
});

