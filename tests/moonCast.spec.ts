import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { KILLER_MOVES } from '../src/data/killerMoves';
import { NPC_DEFS } from '../src/data/npcs';
import { boundedMoonBank, type Projectile } from '../src/engine/combat';
import { GameEngine, PLAYER_ID } from '../src/engine/gameEngine';
import * as act from '../src/engine/playerActions';
import { applySave, loadFromString, saveToString } from '../src/engine/saveSystem';
import { landmark } from '../src/engine/terrain';
import type { TextureLibrary } from '../src/render/textures';
import { VfxRig } from '../src/render/vfx';
import { MoonAim } from '../src/ui/moonAim';

function move(e: GameEngine, x: number, z: number): void {
  e.combat.place(PLAYER_ID, x, z);
  e.player.pos = { x, z };
  e.updateDetail();
}

function ready() {
  const seed = 6027136;
  const e = new GameEngine(seed);
  e.newGame({ seed, name: '古月墨', appearance: NPC_DEFS[0].appearance, aptitudeGrade: 'A', aptitudePercent: 90 });
  const plaza = landmark('plaza'), academy = landmark('academy');
  move(e, plaza.x, plaza.z);
  expect(act.holdCeremony(e).ok).toBe(true);
  move(e, academy.x, academy.z);
  expect(act.takeStarterGu(e, 'moonlight_gu').ok).toBe(true);
  const id = e.player.hotbar[0]!;
  act.absorbCarriedStones(e, e.inv.stones(e.player.inventory));
  for (let i = 0; i < 4; i++) expect(act.refineGuSession(e, id).ok).toBe(true);
  expect(e.gu.get(id)!.refinedProgress).toBe(100);
  move(e, 205, 135);
  return { e, id };
}

function ticks(e: GameEngine, n: number) {
  for (let i = 0; i < n; i++) e.combat.tick(1 / 60);
}

function spin(aim: MoonAim, deltaY: number, timeStamp: number, deltaMode = 0, deltaX = 0) {
  aim.wheel({ deltaY, timeStamp, deltaMode, deltaX });
  return aim.bankDeg;
}

describe('Moonlight | deliberate tilt before a cast', () => {
  it('normalizes notches, lines, pages and touchpad motion and releases partial gestures', () => {
    const a = new MoonAim();
    expect(spin(a, -120, 1)).toBe(15);
    expect(spin(a, -600, 2)).toBe(30);
    expect(spin(a, 1, 3, 1)).toBe(15);
    expect(spin(a, 1, 4, 2)).toBe(0);
    expect(spin(a, 40, 5)).toBe(0);
    expect(spin(a, 20, 6)).toBe(-15);
    expect(spin(a, -50, 7)).toBe(-15);
    a.endGesture();
    expect(spin(a, -20, 8)).toBe(-15);
    expect(spin(a, -50, 250)).toBe(-15);
    expect(spin(a, -100, 251, 0, 120)).toBe(-15);
    expect(spin(a, -10, 252)).toBe(-15);
    expect(spin(a, 55, 253)).toBe(-15);
    expect(spin(a, -50, 254)).toBe(-15);
    expect(spin(a, -10, 255)).toBe(0);
    for (let i = 0; i < 7; i++) spin(a, -100, 256 + i);
    expect(a.bankDeg).toBe(90);
    for (let i = 0; i < 14; i++) spin(a, 100, 300 + i);
    expect(a.bankDeg).toBe(-90);
    expect([NaN, -Infinity, Infinity, -97, 44, 638].map(boundedMoonBank)).toEqual([0, 0, 0, -90, 44, 90]);
  });

  it('locks the aim and roll at activation, not release; another wheel step belongs to the next cut', () => {
    const { e, id } = ready();
    const a = new MoonAim();
    spin(a, -120, 1);
    expect(e.combat.tryActivate(PLAYER_ID, id, 221, 135, a.bankDeg).ok).toBe(true);
    expect(e.playerFighter!.stateTimer).toBeCloseTo(.24);
    spin(a, -120, 2);
    expect(e.combat.tryActivate(PLAYER_ID, id, 205, 119, a.bankDeg).ok).toBe(false);
    ticks(e, 14);
    expect(e.playerFighter!.pending).toMatchObject({ aimX: 221, aimZ: 135, moonBankDeg: 15 });
    expect(e.combat.projectiles).toHaveLength(0);
    ticks(e, 1);
    const p = e.combat.projectiles[0];
    expect(p).toMatchObject({ moonBankDeg: 15, damage: 22, speed: 28, radius: .55, pierce: false, dirX: 1, dirZ: 0 });
    ticks(e, 45);
    expect(e.combat.tryActivate(PLAYER_ID, id, 205, 119, a.bankDeg).ok).toBe(true);
    spin(a, -120, 3);
    ticks(e, 15);
    expect(p.moonBankDeg).toBe(15);
    expect(e.combat.projectiles.at(-1)).toMatchObject({ moonBankDeg: 30, dirX: 0, dirZ: -1 });
  });

  it('keeps the pending bank through save/load and tolerates an old pending cast with no angle', () => {
    const { e, id } = ready();
    expect(e.combat.tryActivate(PLAYER_ID, id, 221, 135, -60).ok).toBe(true);
    ticks(e, 5);
    const reload = loadFromString(saveToString(e));
    if (!reload.ok) throw new Error(reload.error);
    for (const bank of [-60, undefined, 200]) {
      const pending = reload.data.combatants.find(c => c.id === PLAYER_ID)!.pending!;
      if (bank === undefined) delete pending.moonBankDeg;
      else if (bank !== -60) pending.moonBankDeg = bank;
      applySave(e, reload.data);
      ticks(e, 10);
      expect(e.combat.projectiles[0].moonBankDeg).toBe(boundedMoonBank(bank));
    }
  });

  it('matches the same hit frame, near miss, damage, essence, wear, spacing and cooldown at all 13 settings', () => {
    const { e, id } = ready();
    e.combat.add({ id: 'grazed', name: '偏靶', team: 'target', radius: .2, x: 208, z: 135.76 });
    e.combat.add({ id: 'hit', name: '正靶', team: 'target', radius: .2, x: 211, z: 135.7 });
    const snapshot = loadFromString(saveToString(e));
    if (!snapshot.ok) throw new Error(snapshot.error);
    function trace(angle: number) {
      if (!snapshot.ok) throw new Error(snapshot.error);
      applySave(e, snapshot.data);
      expect(e.combat.tryActivate(PLAYER_ID, id, 221, 135, angle).ok).toBe(true);
      return Array.from({ length: 35 }, () => {
        ticks(e, 1);
        const p = e.combat.projectiles[0];
        return [p?.x, p?.z, p?.life, e.combat.get('grazed')!.hp, e.combat.get('hit')!.hp,
          e.player.aperture.essence, e.gu.get(id)!.health, e.playerFighter!.guCooldowns[id]];
      });
    }
    const level = trace(0);
    expect(level.at(-1)?.slice(3, 5)).toEqual([100, 78]);
    for (let bank = -90; bank <= 90; bank += 15) expect(trace(bank)).toEqual(level);
  });

  it('does not opt an NPC, rank-two Moon Glow or a three-blade combination into the player cut', () => {
    const { e } = ready();
    const elder = e.ensureFighter('academy_elder')!;
    e.characters.get(elder.id)!.aperture.essence = 20; // Controlled NPC fixture; training can leave its energy low.
    const own = e.gu.refinedOf(elder.id).find(g => g.definitionId === 'moonlight_gu')!;
    expect(e.combat.tryActivate(elder.id, own.instanceId, elder.x + 16, elder.z, 45)).toEqual({ ok: true, reason: '' });
    const glow = e.gu.spawn('moonglow_gu', PLAYER_ID, 'storage', 'test')!;
    glow.refinedProgress = 100;
    e.player.aperture.essence = 90;
    expect(e.combat.tryActivate(PLAYER_ID, glow.instanceId, 221, 135, -45).ok).toBe(true);
    ticks(e, 15);
    expect(e.combat.projectiles.map(p => p.edge).sort()).toEqual([false, true]);
    expect(e.combat.projectiles.every(p => !('moonBankDeg' in p))).toBe(true);
    ticks(e, 80);
    e.gu.spawn('little_light_gu', PLAYER_ID, 'storage', 'test')!.refinedProgress = 100;
    const volley = KILLER_MOVES.find(k => k.id === 'km_moon_volley')!;
    expect(e.combat.tryKillerMove(PLAYER_ID, { ...volley, powerMul: 1 }, 221, 135).ok).toBe(true);
    ticks(e, 28);
    expect(e.combat.projectiles).toHaveLength(3);
    expect(e.combat.projectiles.every(p => !('moonBankDeg' in p))).toBe(true);
  });
});

function makeRig() {
  const map = new THREE.Texture();
  return new VfxRig({ procedural: () => map } as unknown as TextureLibrary);
}

function projectile(moonBankDeg: number, theta = 0): Projectile {
  return { id: 1, ownerId: PLAYER_ID, team: 'player', x: 205, z: 135, dirX: Math.cos(theta), dirZ: Math.sin(theta),
    speed: 28, damage: 22, radius: .55, life: 1, pierce: false, edge: false, hit: new Set(), moonBankDeg };
}

describe('Moonlight | a physical sheet, not a camera-facing lens', () => {
  it('preserves the intended roll for different aim headings, a full camera orbit, wake, light and flight', () => {
    const rig = makeRig(), camera = new THREE.PerspectiveCamera(46, 16 / 9, .1, 100);
    for (const theta of [0, .83, 2.94, -1.57]) {
      for (const bank of [-90, -45, 0, 45, 90]) {
        const p = projectile(bank, theta);
        rig.syncProjectiles([p], 1 / 60);
        rig.group.updateMatrixWorld();
        const g = rig.group.children[0], [moon, wake, light] = g.children;
        const [core, halo] = moon.children as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>[];
        const forward = new THREE.Vector3(p.dirX, 0, p.dirZ);
        const right = forward.clone().cross(new THREE.Vector3(0, 1, 0));
        const across = right.clone().applyAxisAngle(forward, THREE.MathUtils.degToRad(bank));
        const normal = new THREE.Vector3(0, 1, 0).applyAxisAngle(forward, THREE.MathUtils.degToRad(bank));
        expect(new THREE.Vector3(1, 0, 0).transformDirection(g.matrixWorld).distanceTo(forward)).toBeLessThan(1e-7);
        expect(new THREE.Vector3(-1, 0, 0).transformDirection(core.matrixWorld).distanceTo(forward)).toBeLessThan(1e-7);
        expect(new THREE.Vector3(0, 0, 1).transformDirection(core.matrixWorld).distanceTo(across)).toBeLessThan(1e-7);
        expect(new THREE.Vector3(0, 1, 0).transformDirection(wake.matrixWorld).distanceTo(across)).toBeLessThan(1e-7);
        expect(new THREE.Vector3(0, 1, 0).transformDirection(halo.matrixWorld).distanceTo(normal)).toBeLessThan(1e-7);
        expect(light).toBeInstanceOf(THREE.PointLight);
        expect(light.getWorldPosition(new THREE.Vector3()).distanceTo(g.position)).toBeLessThan(1e-7);
        const before = [core, halo].map(m => m.matrixWorld.toArray());
        for (let a = 0; a < 360; a += 15) {
          const yaw = THREE.MathUtils.degToRad(a);
          camera.position.set(Math.cos(yaw) * 6, Math.sin(2 * yaw) * 2, Math.sin(yaw) * 6).add(g.position);
          camera.lookAt(g.position);
          camera.updateMatrixWorld();
          for (const m of [core, halo]) m.onBeforeRender({} as THREE.WebGLRenderer, {} as THREE.Scene, camera, m.geometry, m.material, rig.group);
          expect([core, halo].map(m => m.matrixWorld.toArray())).toEqual(before);
        }
        const vertices = core.geometry.getAttribute('position');
        let halfThickness = 0, halfSpan = 0;
        const v = new THREE.Vector3();
        for (let i = 0; i < vertices.count; i++) {
          v.fromBufferAttribute(vertices, i).applyMatrix4(core.matrixWorld).sub(g.position);
          halfThickness = Math.max(halfThickness, Math.abs(v.dot(normal)));
          halfSpan = Math.max(halfSpan, Math.abs(v.dot(across)));
        }
        expect(halfThickness / halfSpan).toBeLessThan(.04);
        expect(halfThickness).toBeGreaterThan(.01);
        const q = g.quaternion.clone();
        p.life -= .3;
        p.x += p.dirX * 8.4;
        p.z += p.dirZ * 8.4;
        rig.syncProjectiles([p], .3);
        expect(g.quaternion.equals(q)).toBe(true);
        expect(g.position.x).toBe(p.x);
        expect(g.position.z).toBe(p.z);
      }
    }
  });

  it('keeps the complete core and veil inside the collision radius at every selectable angle', () => {
    const rig = makeRig();
    for (let bank = -90; bank <= 90; bank += 15) {
      const p = projectile(bank, 0.89);
      rig.syncProjectiles([p], 1 / 60);
      rig.group.updateMatrixWorld();
      const g = rig.group.children[0];
      for (const node of g.children[0].children.slice(0, 2)) {
        const mesh = node as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
        const xyz = mesh.geometry.getAttribute('position');
        const v = new THREE.Vector3();
        let extent = 0;
        for (let i = 0; i < xyz.count; i++) {
          v.fromBufferAttribute(xyz, i).applyMatrix4(mesh.matrixWorld).sub(g.position);
          extent = Math.max(extent, v.length());
        }
        expect(extent).toBeLessThanOrEqual(p.radius);
        expect(extent).toBeGreaterThan(.54);
      }
    }
  });

  it('defers the direct-cut material past startup and shares it without changing the legacy lens', async () => {
    const rig = makeRig();
    const cache = rig as unknown as { handCutMaterial?: THREE.ShaderMaterial };
    expect(cache.handCutMaterial).toBeUndefined();
    await rig.warmMoonBlade(async () => {});
    expect(cache.handCutMaterial).toBeUndefined();
    const { moonBankDeg: unused, ...old } = projectile(0);
    rig.syncProjectiles([old], 1 / 60);
    expect(cache.handCutMaterial).toBeUndefined();
    const one = { ...projectile(30), id: 2 }, two = { ...projectile(-75), id: 3 };
    rig.syncProjectiles([old, one, two], 1 / 60);
    const materials = rig.group.children.map(group =>
      (group.children[0].children[0] as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>).material);
    expect(materials[0]).not.toBe(materials[1]);
    expect(materials[1]).toBe(cache.handCutMaterial);
    expect(materials[1]).toBe(materials[2]);
    expect(materials.map(m => m.uniforms.uHandCut.value)).toEqual([0, 1, 1]);
  });

  it('never inherits the previous bank when a new game reuses the shot number, or disposes shared material', () => {
    const rig = makeRig();
    rig.syncProjectiles([projectile(45)], 1 / 60);
    const old = rig.group.children[0];
    const core = old.children[0].children[0] as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
    const wake = old.children[1] as THREE.Mesh<THREE.BufferGeometry, THREE.Material>;
    const release = vi.spyOn(wake.material, 'dispose');
    const keep = vi.spyOn(core.material, 'dispose');
    rig.syncProjectiles([projectile(-45)], 1 / 60);
    const next = rig.group.children[0];
    expect(rig.group.children).toHaveLength(1);
    expect(next).not.toBe(old);
    expect(next.rotation.x).toBeCloseTo(-Math.PI / 4);
    expect(release).toHaveBeenCalledTimes(1);
    rig.syncProjectiles([], 1 / 60);
    expect(keep).not.toHaveBeenCalled();
  });
});
