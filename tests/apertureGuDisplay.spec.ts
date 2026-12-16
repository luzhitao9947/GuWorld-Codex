import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { GU_DEFINITIONS } from '../src/data/guDefinitions';
import { ApertureGuDisplay } from '../src/render/apertureGuDisplay';
import { animateGuModel, buildGuModel } from '../src/render/guModels';

function cameraAt(t: number, aspect = 358 / 498) {
  const camera = new THREE.PerspectiveCamera(42, aspect, 0.1, 40);
  camera.position.set(Math.sin(t * 0.22) * 0.48, 1.15, 5.15);
  camera.lookAt(0, -0.05, 0);
  camera.updateMatrixWorld(true);
  return camera;
}

function displayGu(id: string, vital = false, instanceId = 'same') {
  return Object.freeze({ instanceId, definitionId: id, isVital: vital });
}

describe('aperture-only 3D orbit', () => {
  it('animates the unchanged child locally while the parent tracks all three sea heights', () => {
    const display = new ApertureGuDisplay();
    const inst = displayGu('liquor_worm');
    const time = 1.35;
    const stock = buildGuModel(inst.definitionId);
    animateGuModel(stock, time);
    const ys: number[] = [];
    for (const sea of [-0.7, 0.105, 0.68]) {
      display.sync([inst], time, sea, cameraAt(time), 0);
      const pivot = display.group.children[0];
      const child = pivot.children[0] as THREE.Group;
      const skin = child.getObjectByName('NineFoldSilk') as THREE.Mesh;
      const original = stock.getObjectByName('NineFoldSilk') as THREE.Mesh;
      expect(child.position.toArray()).toEqual(stock.position.toArray());
      expect(child.children[0].position.toArray()).toEqual(stock.children[0].position.toArray());
      expect(skin.morphTargetInfluences).toEqual(original.morphTargetInfluences);
      expect(child.scale.toArray()).toEqual([0.44, 0.44, 0.44]);
      ys.push(child.getWorldPosition(new THREE.Vector3()).y);
      expect(ys.at(-1)).toBeGreaterThan(sea + 0.15);
    }
    expect(ys[1] - ys[0]).toBeGreaterThan(0.16);
    expect(ys[2] - ys[1]).toBeGreaterThan(0.35);
  });

  it('keeps the same model for vital changes but updates its scale and orbital phase', () => {
    const display = new ApertureGuDisplay();
    const t = 0.83, cam = cameraAt(t);
    const lead = displayGu('hope_gu', false, 'lead');
    const original = displayGu('liquor_worm', false);
    display.sync([lead, original], t, -0.7, cam, 0);
    const pivot = display.group.children[1], child = pivot.children[0];
    expect(child.scale.x).toBe(0.44);
    for (const vital of [true, false, true]) {
      display.sync([displayGu('liquor_worm', vital), lead], t, -0.7, cam, 0);
      expect(display.group.children[1]).toBe(pivot);
      expect(pivot.children[0]).toBe(child);
      const a = t * (vital ? 0.65 : 0.95) + 1.7;
      expect(pivot.position.x).toBeCloseTo((vital ? 0.42 : 1.08) * Math.cos(a), 5);
      expect(pivot.position.z).toBeCloseTo((vital ? 0.42 : 1.08) * Math.sin(a), 5);
      expect(child.scale.x).toBe(vital ? 0.58 : 0.44);
    }
    expect(original.isVital).toBe(false);
  });

  it('replaces a same-ID definition, cleans up its draw data, and has no ghost on removal', () => {
    const display = new ApertureGuDisplay();
    const t = 0.83, cam = cameraAt(t);
    const original = displayGu('liquor_worm'), next = displayGu('stealth_scales_gu');
    display.sync([original], t, -0.7, cam, 0);
    const pivot = display.group.children[0], old = pivot.children[0];
    const oldSkin = old.getObjectByName('NineFoldSilk') as THREE.Mesh<THREE.BufferGeometry, THREE.Material>;
    let oldReleases = 0;
    oldSkin.geometry.addEventListener('dispose', () => oldReleases++);
    oldSkin.material.addEventListener('dispose', () => oldReleases++);
    display.sync([next], t, -0.7, cam, 0);
    expect(display.group.children[0]).toBe(pivot);
    expect(pivot.children).toHaveLength(1);
    const newModel = pivot.children[0];
    expect(newModel).not.toBe(old);
    expect(old.parent).toBeNull();
    expect(newModel.userData.guId).toBe(next.definitionId);
    expect(oldReleases).toBe(2);

    display.sync([], t, 0.68, cam, 1);
    expect(display.group.children).toHaveLength(0);
    expect(pivot.parent).toBeNull();
    display.sync([next], t, 0.68, cam, 1);
    expect(display.group.children[0]).not.toBe(pivot);
    expect(display.group.children[0].children[0]).not.toBe(newModel);
    expect(oldReleases).toBe(2);
  });

  it('keeps every known Gu clear of the animated surface, viewport, and membrane at full fill', () => {
    const v = new THREE.Vector3();
    const full = 0.68, crest = full + 0.048 + 0.032 + 0.095;
    for (const def of GU_DEFINITIONS) {
      for (const vital of [false, true]) {
        const display = new ApertureGuDisplay(), input = displayGu(def.id, vital);
        for (const t of [0.8, 2.1, 4.4, 5, 7.9, 10.2, 14.9]) {
          const cam = cameraAt(t);
          display.sync([input], t, full, cam, 1);
          display.group.updateMatrixWorld(true);
          let wet = Infinity, rad = 0, x = 0, y = 0, n = 0;
          display.group.traverse(node => {
            const mesh = node as THREE.Mesh;
            if (!mesh.isMesh) return;
            for (let i = 0; i < mesh.geometry.getAttribute('position').count; i++) {
              mesh.getVertexPosition(i, v).applyMatrix4(mesh.matrixWorld);
              wet = Math.min(wet, v.y - crest);
              rad = Math.max(rad, v.length());
              v.project(cam);
              x = Math.max(x, Math.abs(v.x)); y = Math.max(y, Math.abs(v.y)); n++;
            }
          });
          const label = def.id + '/' + vital + '/' + t;
          expect(n, label).toBeGreaterThan(0);
          expect(wet, label).toBeGreaterThan(0.024);
          expect(rad, label).toBeLessThan(2.001);
          expect(x, label).toBeLessThan(0.941);
          expect(y, label).toBeLessThan(0.971);
        }
      }
    }
  });

  it('creates no specimens or scene transforms with an empty aperture', () => {
    const display = new ApertureGuDisplay();
    for (const sea of [null, -0.7, 0.105, 0.68]) {
      display.sync([], 3, sea, cameraAt(3), 0.4);
      expect(display.group.children).toHaveLength(0);
      expect(display.group.position.toArray()).toEqual([0, 0, 0]);
    }
  });
});
