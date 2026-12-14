import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { VfxRig } from '../src/render/vfx';
import type { Projectile } from '../src/engine/combat';
import { GameEngine, PLAYER_ID } from '../src/engine/gameEngine';
import { NPC_DEFS, homeOf } from '../src/data/npcs';
import { isWalkable, landmark } from '../src/engine/terrain';
import { holdCeremony } from '../src/engine/playerActions';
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
  it('warms the live moon shader without leaving a projectile or light after a failed draw', async () => {
    const { rig } = makeRig();
    const programs = new Set<THREE.Material>();
    await expect(rig.warmMoonBlade(async () => {
      rig.group.traverse(node => {
        expect(node).not.toBeInstanceOf(THREE.PointLight);
        if (node instanceof THREE.Mesh && node.material instanceof THREE.ShaderMaterial) programs.add(node.material);
      });
      throw new Error('interrupted load');
    })).rejects.toThrow('interrupted load');
    expect(programs.size).toBe(2);
    expect(rig.group.children).toHaveLength(0);
    rig.syncProjectiles([projectile()], 1 / 60);
    rig.group.traverse(node => {
      if (node instanceof THREE.Mesh && node.material instanceof THREE.ShaderMaterial) programs.delete(node.material);
    });
    expect(programs.size).toBe(0);
    rig.syncProjectiles([], 1 / 60);
  });

  it('keeps the resolved cast identity and the strike direction through a guarded hit', () => {
    const engine = new GameEngine(20261213);
    engine.newGame({ seed: 20261213, name: '试验蛊师', appearance: NPC_DEFS[0].appearance, aptitudeGrade: 'A' });
    const player = engine.playerFighter!;
    const plaza = landmark('plaza');
    engine.combat.place(PLAYER_ID, plaza.x, plaza.z);
    engine.player.pos = { x: plaza.x, z: plaza.z };
    expect(holdCeremony(engine).ok).toBe(true);
    const jade = engine.gu.spawn('jade_skin_gu', PLAYER_ID, 'storage', 'test')!;
    jade.refinedProgress = 100;
    expect(engine.combat.tryActivate(PLAYER_ID, jade.instanceId, plaza.x, plaza.z - 1).ok).toBe(true);
    for (let i = 0; i < 21; i++) engine.tickRealtime(1 / 60);
    expect(player.state).toBe('active');
    expect(player.pending).toBeNull();
    expect(player.lastActionLabel).toBe('gu:defense');
    expect(player.effects.find(effect => effect.kind === 'defense')?.sourceGuId).toBe('jade_skin_gu');
    engine.combat.applyDamage(player, 24, 'physical', null, 0.6, 0.8);
    expect(engine.combat.drainEvents()).toContainEqual(expect.objectContaining({
      type: 'hit', target: PLAYER_ID, dirX: 0.6, dirZ: 0.8, guardGuId: 'jade_skin_gu',
    }));
  });

  it('keeps the academy cast readable with separate straw and guard responses and releases both', () => {
    const { rig } = makeRig();
    const hit = { type: 'hit', x: 0, z: 0, amount: 18, heavy: true, source: 'player', dirX: 1, dirZ: 0 } as const;
    rig.handleEvents([{ type: 'guActivate', source: 'player', guId: 'moonlight_gu', label: '月光蛊', x: 0, z: 0 }]);
    expect(rig.group.children).toHaveLength(0);
    rig.handleEvents([{ ...hit, target: 'puppet_1', targetTeam: 'target', kind: 'moon' }]);
    rig.update(0.04);
    const fibres = rig.group.children.find((obj) => obj instanceof THREE.Mesh && obj.geometry.type === 'BufferGeometry') as THREE.Mesh;
    expect(fibres).toBeDefined();
    expect(fibres.rotation.y).toBeCloseTo(Math.PI / 2);
    expect(Array.from(fibres.geometry.getAttribute('position').array).every(Number.isFinite)).toBe(true);
    const release = vi.spyOn(fibres.geometry, 'dispose');
    rig.update(0.5);
    expect(release).toHaveBeenCalledTimes(1);
    expect(rig.group.children).toHaveLength(0);
    rig.handleEvents([{ ...hit, target: 'player', source: 'opponent', kind: 'physical', guardGuId: 'jade_skin_gu' }]);
    expect(rig.group.children).toHaveLength(1);
    expect(rig.group.children[0].position.x).toBeCloseTo(-0.19);
    rig.update(0.3);
    expect(rig.group.children).toHaveLength(0);
  });

  it('places each pupil and the elder clear of the academy deck, near the stairs', () => {
    const academy = landmark('academy');
    const positions = NPC_DEFS.filter(npc => npc.homeLandmark === 'academy').map(homeOf);
    for (const [index, p] of positions.entries()) {
      const x = p.x - academy.x, z = p.z - academy.z;
      expect(x * Math.sin(0.42 * Math.PI) + z * Math.cos(0.42 * Math.PI)).toBeGreaterThan(4.65 + 0.5);
      expect(Math.hypot(x, z)).toBeLessThan(9);
      expect(isWalkable(p.x, p.z)).toBe(true);
      for (const q of positions.slice(0, index)) expect(Math.hypot(p.x - q.x, p.z - q.z)).toBeGreaterThan(1);
    }
  });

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
