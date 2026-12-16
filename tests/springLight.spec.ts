import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { LANDMARKS } from '../src/engine/terrain';
import * as textures from '../src/render/textures';
import { WaterRig } from '../src/render/water';

// Use the real water and crystal geometries; no DOM, image loading, or test-only lighting rig.
function spring() {
  const tex = {
    procedural: () => new THREE.Texture(),
    pbrMaterial: () => new THREE.MeshStandardMaterial(),
  } as unknown as textures.TextureLibrary;
  const normal = vi.spyOn(textures, 'waterNormal').mockReturnValue(new THREE.Texture());
  let water: WaterRig;
  try {
    water = new WaterRig(tex, { domElement: { height: 1080 } } as THREE.WebGLRenderer);
  } finally {
    normal.mockRestore();
  }
  water.group.updateMatrixWorld(true);
  const crystals = water.group.getObjectByName('GuWorld.SpringCrystals') as THREE.Mesh;
  const pool = crystals.parent!.children.find(n =>
    n instanceof THREE.Mesh && n.material.uniforms?.uSunSpot
  ) as THREE.Mesh<THREE.CircleGeometry, THREE.ShaderMaterial>;
  return { water, crystals, pool, uniforms: pool.material.uniforms };
}

describe('Spirit Spring light registration', () => {
  it('places all ten light centres over an actual crystal and the rotated surface in world XZ', () => {
    const { crystals, pool, uniforms } = spring();
    const sources = uniforms.uCrystals.value as THREE.Vector4[];
    expect(sources).toHaveLength(10);
    const centre = pool.getWorldPosition(new THREE.Vector3());
    expect([centre.x, centre.z]).toEqual([LANDMARKS.springAltar.x, LANDMARKS.springAltar.z]);
    for (const source of sources) {
      const ray = new THREE.Raycaster(new THREE.Vector3(source.x, centre.y + 4, source.y),
        new THREE.Vector3(0, -1, 0));
      const surface = ray.intersectObject(pool)[0];
      expect(ray.intersectObject(crystals).length).toBeGreaterThan(0);
      expect(surface.point.y).toBeCloseTo(centre.y, 5);
      // CircleGeometry is rotated -π/2; V grows toward the north, not +Z.
      expect((0.5 - surface.uv!.y) * 2 * pool.geometry.parameters.radius).toBeCloseTo(source.y - centre.z, 5);
    }
  });

  it('passes the shaft centre, radius and power intact and clears power on a wall hit or at night', () => {
    const { water, uniforms } = spring();
    const sunSpot = new THREE.Vector4(-14.85, 38.56, 2.53, 0.56);
    const sky = { sunSpot, sunDir: new THREE.Vector3(0, 1, 0), sunColor: new THREE.Color(),
      dayWeight: 1, zenith: new THREE.Color(), horizon: new THREE.Color(), canopy: new THREE.Color() };
    const camera = new THREE.PerspectiveCamera();
    const uniform = uniforms.uSunSpot.value;
    for (const sample of [sunSpot.clone(), new THREE.Vector4(-26, 36, 2.53, 0),
      new THREE.Vector4(-17.2, 38.1, 2.53, 0.8), new THREE.Vector4(-17.2, 38.1, 2.53, 0)]) {
      sky.sunSpot.copy(sample);
      water.update(1 / 60, camera, sky);
      expect(uniform.toArray()).toEqual(sample.toArray());
      expect(sky.sunSpot.toArray()).toEqual(sample.toArray());
      expect(uniform).not.toBe(sky.sunSpot);
    }
  });
});
