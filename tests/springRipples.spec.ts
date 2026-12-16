import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import * as textures from '../src/render/textures';
import { WaterRig, type WaterSkyState } from '../src/render/water';

function rig(stone = true) {
  const shared = new THREE.Texture();
  const wallNormal = stone ? new THREE.Texture() : null;
  if (wallNormal) {
    wallNormal.repeat.set(10, 1);
    wallNormal.wrapS = wallNormal.wrapT = THREE.RepeatWrapping;
    wallNormal.anisotropy = 8;
  }
  const map = vi.spyOn(textures, 'waterNormal').mockReturnValue(shared);
  let water: WaterRig;
  try {
    water = new WaterRig({
      procedural: () => new THREE.Texture(),
      pbrMaterial: (slug: string, repeat: number) => new THREE.MeshStandardMaterial({
        normalMap: slug === 'mossy_rock' && repeat === 10 ? wallNormal : null,
      }),
      maxAnisotropy: 8,
    } as unknown as textures.TextureLibrary, { domElement: { height: 900 } } as THREE.WebGLRenderer);
  } finally {
    map.mockRestore();
  }
  const group = water.group.getObjectByName('GuWorld.SpringCrystals')!.parent!;
  const pool = group.children.find(o => o instanceof THREE.Mesh && o.material.uniforms?.uSunSpot) as THREE.Mesh<THREE.CircleGeometry, THREE.ShaderMaterial>;
  const emitter = group.children.find(o => o instanceof THREE.PointLight && o.distance === 26) as THREE.PointLight;
  return { water, pool, emitter, shared, wallNormal, uniforms: pool.material.uniforms };
}

describe('Spirit Spring capillary reflections', () => {
  it('borrows the basin wall normal without making or reconfiguring a texture', () => {
    const { pool, uniforms, wallNormal } = rig();
    const wall = pool.parent!.children.find(o => o instanceof THREE.Mesh
      && o.geometry instanceof THREE.CylinderGeometry && o.geometry.parameters.radiusTop === 5.25
    ) as THREE.Mesh<THREE.CylinderGeometry, THREE.MeshStandardMaterial>;
    expect(wall.material.normalMap).toBe(wallNormal);
    expect(uniforms.uSpringSlopes.value).toBe(wall.material.normalMap);
    expect(wallNormal!.repeat.toArray()).toEqual([10, 1]);
    expect(wallNormal!.anisotropy).toBe(8);
    expect(wallNormal!.version).toBe(0);
    // A stripped-down material library must still provide a valid sampler.
    const fallback = rig(false);
    expect(fallback.uniforms.uSpringSlopes.value).toBe(fallback.shared);
  });

  it('keeps the stream and both falls on the unmodified shared normals', () => {
    const { water, shared, uniforms } = rig();
    const others = water.group.children.filter(o => o instanceof THREE.Mesh && o.material.uniforms?.uNormalMap) as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>[];
    expect(others).toHaveLength(3);
    for (const o of others) {
      expect(o.material.uniforms.uNormalMap.value).toBe(shared);
      expect(o.material.uniforms.uSpringSlopes).toBeUndefined();
    }
    expect(uniforms.uSpringSlopes.value).toBeInstanceOf(THREE.Texture);
    expect(uniforms.uSpringSlopes.value).not.toBe(shared);
  });

  it('tracks the actual pulsing source across night and daylight without moving the water, adding lights or remaking its map', () => {
    const { water, pool, emitter, uniforms } = rig();
    const camera = new THREE.PerspectiveCamera();
    const sky: WaterSkyState = {
      sunSpot: new THREE.Vector4(-14.85, 38.56, 2.53, 0.56),
      sunDir: new THREE.Vector3(0, 1, 0), sunColor: new THREE.Color(1, 0.9, 0.6), dayWeight: 1,
      zenith: new THREE.Color(), horizon: new THREE.Color(), canopy: new THREE.Color(),
    };
    const texture = uniforms.uSpringSlopes.value as THREE.Texture;
    const v = texture.version, lampColor = emitter.color.clone();
    const plane = pool.getWorldPosition(new THREE.Vector3());
    const points = pool.geometry.getAttribute('position').array.slice();
    const sources: THREE.PointLight[] = [];
    water.group.traverse(o => { if (o instanceof THREE.PointLight) sources.push(o); });
    expect(sources).toHaveLength(5);
    expect(pool.geometry.parameters.radius).toBe(5.1);
    const source = emitter.getWorldPosition(new THREE.Vector3());
    expect(source.y - plane.y).toBeCloseTo(0.72, 8);
    expect([source.x, source.z]).toEqual([plane.x, plane.z]);
    let time = 0;
    for (const [dt, day] of [[1 / 60, 1], [0.1, 0], [0.7, 0], [0.02, 1]]) {
      time += dt;
      sky.dayWeight = day;
      sky.sunSpot.w = 0.56 * day;
      camera.position.set(-15, 12, day ? 28 : 46);
      water.update(dt, camera, sky);
      expect(uniforms.uTime.value).toBe(time);
      expect(uniforms.uSunSpot.value.toArray()).toEqual(sky.sunSpot.toArray());
      expect(uniforms.uSpringLampPosition.value.toArray()).toEqual(source.toArray());
      expect(uniforms.uSpringLampRadiance.value.toArray()).toEqual(
        lampColor.clone().multiplyScalar(3.2 + Math.sin(time * 1.9) * 0.45).toArray());
      expect(emitter.color.toArray()).toEqual(lampColor.toArray());
      expect(pool.getWorldPosition(new THREE.Vector3()).toArray()).toEqual(plane.toArray());
      expect(uniforms.uSpringSlopes.value).toBe(texture);
      expect(texture.version).toBe(v);
      expect(texture.repeat.toArray()).toEqual([10, 1]);
      expect(texture.offset.toArray()).toEqual([0, 0]);
    }
    expect(pool.geometry.getAttribute('position').array).toEqual(points);
  });
});
