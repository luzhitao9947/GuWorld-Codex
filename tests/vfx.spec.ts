import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { VfxRig } from '../src/render/vfx';
import type { Projectile } from '../src/engine/combat';
import type { TextureLibrary } from '../src/render/textures';

function makeRig(): { rig: VfxRig; texture: THREE.Texture } {
  const texture = new THREE.Texture();
  // Resource lifetime tests need no canvas or renderer; the texture library keeps ownership of maps.
  const library = { procedural: () => texture } as unknown as TextureLibrary;
  return { rig: new VfxRig(library), texture };
}

function projectile(id = 1): Projectile {
  return { id, ownerId: 'player', team: 'player', x: 4, z: 9, dirX: 0.6, dirZ: 0.8,
    speed: 28, damage: 22, radius: 0.55, life: 0.9, pierce: false, edge: false, hit: new Set() };
}

describe('combat VFX resource and collision alignment', () => {
  it('keeps the visible moon blade at the authoritative projectile position', () => {
    const { rig } = makeRig();
    const p = projectile();
    rig.syncProjectiles([p], 1 / 60);
    const blade = rig.group.children[0];
    expect(blade.position.x).toBe(p.x);
    expect(blade.position.z).toBe(p.z);
    p.x += p.dirX * p.speed / 60;
    p.z += p.dirZ * p.speed / 60;
    rig.syncProjectiles([p], 1 / 60);
    expect(blade.position.x).toBe(p.x);
    expect(blade.position.z).toBe(p.z);
  });

  it('releases projectile instance materials while preserving reusable meshes and maps', () => {
    const { rig, texture } = makeRig();
    rig.syncProjectiles([projectile()], 1 / 60);
    const instanceMaterials = new Set<THREE.Material>();
    const sharedMaterials = new Set<THREE.Material>();
    const geometry = new Set<THREE.BufferGeometry>();
    rig.group.children[0].traverse((node) => {
      if (node instanceof THREE.Mesh) geometry.add(node.geometry);
      if (node instanceof THREE.Mesh || node instanceof THREE.Sprite) {
        for (const material of Array.isArray(node.material) ? node.material : [node.material]) {
          (material instanceof THREE.ShaderMaterial ? sharedMaterials : instanceMaterials).add(material);
        }
      }
    });
    const instanceSpies = [...instanceMaterials].map((m) => vi.spyOn(m, 'dispose'));
    const sharedSpies = [...sharedMaterials].map((m) => vi.spyOn(m, 'dispose'));
    const geometrySpies = [...geometry].map((g) => vi.spyOn(g, 'dispose'));
    const textureSpy = vi.spyOn(texture, 'dispose');
    rig.syncProjectiles([], 1 / 60);
    expect(rig.group.children).toHaveLength(0);
    instanceSpies.forEach((spy) => expect(spy).toHaveBeenCalledTimes(1));
    [...sharedSpies, ...geometrySpies, textureSpy].forEach((spy) => expect(spy).not.toHaveBeenCalled());
    rig.syncProjectiles([projectile(2)], 1 / 60);
    const nextGeometry = new Set<THREE.BufferGeometry>();
    rig.group.children[0].traverse((node) => { if (node instanceof THREE.Mesh) nextGeometry.add(node.geometry); });
    expect(nextGeometry).toEqual(geometry);
  });

  it('disposes each expired transient material and geometry once, without disposing texture-library maps', () => {
    const { rig, texture } = makeRig();
    rig.handleEvents([{ type: 'guActivate', source: 'player', x: 4, z: 9, guId: 'white_boar_gu', label: '白豕蛊' }]);
    const materials = new Set<THREE.Material>();
    const geometries = new Set<THREE.BufferGeometry>();
    rig.group.traverse((node) => {
      if (node instanceof THREE.Mesh) {
        geometries.add(node.geometry);
        (Array.isArray(node.material) ? node.material : [node.material]).forEach((m) => materials.add(m));
      }
    });
    const materialSpies = [...materials].map((m) => vi.spyOn(m, 'dispose'));
    const geometrySpies = [...geometries].map((g) => vi.spyOn(g, 'dispose'));
    const textureSpy = vi.spyOn(texture, 'dispose');
    rig.update(1);
    expect(rig.group.children).toHaveLength(0);
    [...materialSpies, ...geometrySpies].forEach((spy) => expect(spy).toHaveBeenCalledTimes(1));
    expect(textureSpy).not.toHaveBeenCalled();
    rig.update(1);
    [...materialSpies, ...geometrySpies].forEach((spy) => expect(spy).toHaveBeenCalledTimes(1));
  });
});
