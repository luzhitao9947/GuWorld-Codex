import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { animateGuModel, buildGuModel } from '../src/render/guModels';

const worms = ['liquor_worm', 'four_flavor_liquor'];

function meshNamed(model: THREE.Group, name: string): THREE.Mesh {
  const mesh = model.getObjectByName(name) as THREE.Mesh;
  expect(mesh?.isMesh).toBe(true);
  return mesh;
}

// Verify the actual topology, not labels or material names. Each edge has
// two opposite uses. Every disjoint closed shell here should be a sphere.
function closedComponents(mesh: THREE.Mesh) {
  const position = mesh.geometry.getAttribute('position');
  const index = mesh.geometry.index!;
  const links = new Map<number, number>();
  const edges = new Map<number, number>();
  const component = (i: number): number => {
    while (links.has(i)) i = links.get(i)!;
    return i;
  };
  for (let j = 0; j < index.count; j += 3) {
    for (let k = 0; k < 3; k++) {
      const a = index.getX(j + k), b = index.getX(j + (k + 1) % 3);
      const x = component(a), y = component(b);
      if (x !== y) links.set(Math.max(x, y), Math.min(x, y));
      const code = Math.min(a, b) * position.count + Math.max(a, b);
      edges.set(code, (edges.get(code) ?? 0) + (a < b ? 1 : -1));
    }
  }
  const count = position.count - links.size;
  expect([...edges.values()].every(balance => balance === 0)).toBe(true);
  expect(edges.size * 2).toBe(index.count);
  expect(position.count - edges.size + index.count / 3).toBe(2 * count);
  return count;
}

describe('Gu turntable and aperture anatomy', () => {
  it.each(worms)('%s: a single silk body with nine real width peaks', id => {
    const body = meshNamed(buildGuModel(id), 'NineFoldSilk');
    expect(closedComponents(body)).toBe(1);
    const p = body.geometry.getAttribute('position');
    const sides = Array.from(body.geometry.index!.array).filter(i => i === 0).length;
    const radii = [0];
    for (let i = 1; i < p.count - 1; i += sides) {
      const a = new THREE.Vector3().fromBufferAttribute(p, i);
      const b = new THREE.Vector3().fromBufferAttribute(p, i + sides / 2);
      radii.push(a.distanceTo(b) * 0.5);
    }
    radii.push(0);
    const crests = radii.filter((r, i) => r > radii[i - 1] && r >= radii[i + 1]);
    expect(crests).toHaveLength(9);
  });

  it.each(worms)('%s: both eyes stay embedded for the entire moving cycle', id => {
    const model = buildGuModel(id);
    const body = meshNamed(model, 'NineFoldSilk');
    const eyes = model.getObjectsByProperty('name', 'SilkEye') as THREE.Mesh<THREE.SphereGeometry>[];
    expect(eyes).toHaveLength(2);
    const point = new THREE.Vector3();
    let worst = 0, nearest = Infinity;
    for (let i = 0; i < 120; i++) {
      animateGuModel(model, (2 * Math.PI / 3.4) * i / 120);
      model.updateMatrixWorld(true);
      const centres = eyes.map(e => e.getWorldPosition(new THREE.Vector3()));
      const distance = [Infinity, Infinity];
      for (let j = 0; j < body.geometry.getAttribute('position').count; j++) {
        body.getVertexPosition(j, point).applyMatrix4(body.matrixWorld);
        for (let k = 0; k < 2; k++) distance[k] = Math.min(distance[k], point.distanceToSquared(centres[k]));
      }
      for (let k = 0; k < 2; k++) {
        const ratio = Math.sqrt(distance[k]) / eyes[k].geometry.parameters.radius;
        worst = Math.max(worst, ratio);
        nearest = Math.min(nearest, ratio);
      }
    }
    expect(worst).toBeLessThan(0.22);
    expect(nearest).toBeGreaterThan(0.04);
  });

  it('rank two curls back on itself; it is not just a colour swap', () => {
    const endDistances = worms.map(id => {
      const body = meshNamed(buildGuModel(id), 'NineFoldSilk');
      const p = body.geometry.getAttribute('position');
      return new THREE.Vector3().fromBufferAttribute(p, 0)
        .distanceTo(new THREE.Vector3().fromBufferAttribute(p, p.count - 1));
    });
    expect(endDistances[1]).toBeLessThan(endDistances[0] * 0.65);
  });

  it('the nine closed scales remain visible from all around the insect', () => {
    const plates = meshNamed(buildGuModel('stealth_scales_gu'), 'NinePrismaticScales');
    expect(closedComponents(plates)).toBe(9);
    expect((plates.material as THREE.Material).side).toBe(THREE.FrontSide);
    plates.updateWorldMatrix(true, true);
    for (let i = 0; i < 72; i++) {
      const a = i * 2 * Math.PI / 72;
      const radial = new THREE.Vector3(Math.sin(a), 0, Math.cos(a));
      const ray = new THREE.Raycaster(radial.clone().multiplyScalar(2), radial.negate());
      expect(ray.intersectObject(plates, false).length).toBeGreaterThan(0);
    }
  });

  it('eight cupped petals wrap the pouch at eight different azimuths', () => {
    const petals = meshNamed(buildGuModel('earth_store_flower_gu'), 'EightOchrePetals');
    expect(closedComponents(petals)).toBe(8);
    const p = petals.geometry.getAttribute('position');
    const tips = new Set<number>();
    for (let i = p.count / 8 - 1; i < p.count; i += p.count / 8) {
      tips.add(Math.round(Math.atan2(p.getX(i), p.getZ(i)) * 4 / Math.PI));
    }
    expect(tips.size).toBe(8);
  });
});
