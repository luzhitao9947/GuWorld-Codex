import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { homeOf, NPC_DEFS } from '../src/data/npcs';
import { LANDMARKS, heightAt, walkSurfaceAt } from '../src/engine/terrain';
import { ACADEMY } from '../src/render/academy';
import { academyFlagstones, academyGrassAt } from '../src/render/academyYard';

const ac = LANDMARKS.academy;
const site = new THREE.Vector3(ac.x, heightAt(ac.x, ac.z), ac.z);
const toWorld = new THREE.Matrix4().makeRotationY(ACADEMY.rotation).setPosition(site);

describe('Gu Yue academy yard', () => {
  it('clears the actual gathering spots, the deck and the route, not the outlying meadow', () => {
    for (const npc of NPC_DEFS.filter(n => n.homeLandmark === 'academy')) {
      const { x, z } = homeOf(npc);
      expect(academyGrassAt(x, z)).toBe(0);
    }
    const cover = (u: number, v: number) => {
      const p = new THREE.Vector3(u, 0, v).applyMatrix4(toWorld);
      return academyGrassAt(p.x, p.z);
    };
    for (const x of [-6.2, 0, 6.2]) {
      for (const z of [-4.6, 0, 4.6]) expect(cover(x, z)).toBe(0);
    }
    expect(cover(0, 6.5)).toBe(0);
    expect(cover(-2, 12)).toBe(0);
    expect(cover(-3.6, 19)).toBe(0);
    expect(cover(3.4, 14)).toBe(1);
    expect(cover(-12, 0)).toBe(1);
    expect(cover(0, -27)).toBe(1);
  });

  it('keeps every flag within 2 cm of the existing floor and meets the raised plaza', () => {
    const positions = academyFlagstones().getAttribute('position');
    const point = new THREE.Vector3();
    let maxRise = -Infinity, minRise = Infinity, worstGrass = 0, plazaOverlap = 0;
    for (let i = 0; i < positions.count; i++) {
      const { x, y, z } = point.fromBufferAttribute(positions, i).applyMatrix4(toWorld);
      const ground = heightAt(x, z);
      maxRise = Math.max(maxRise, y - ground);
      minRise = Math.min(minRise, y - ground);
      worstGrass = Math.max(worstGrass, academyGrassAt(x, z));
      if (walkSurfaceAt(x, z) > ground + 0.1) plazaOverlap++;
    }
    expect(maxRise).toBeLessThanOrEqual(0.02);
    expect(minRise).toBeGreaterThan(-0.007);
    expect(plazaOverlap).toBeGreaterThan(0);
    expect(worstGrass).toBeLessThan(0.2); // strict rejection threshold in GrassField
  });

  it('has only upward, non-degenerate faces and a small static footprint', () => {
    const geo = academyFlagstones(), positions = geo.getAttribute('position'), indices = geo.getIndex()!;
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
    let minY = Infinity;
    for (let i = 0; i < indices.count; i += 3) {
      a.fromBufferAttribute(positions, indices.getX(i));
      b.fromBufferAttribute(positions, indices.getX(i + 1));
      c.fromBufferAttribute(positions, indices.getX(i + 2));
      minY = Math.min(minY, b.sub(a).cross(c.sub(a)).y);
    }
    expect(minY).toBeGreaterThan(0);
    for (const attribute of Object.values(geo.attributes)) expect(attribute.array.every(Number.isFinite)).toBe(true);
    expect(indices.count / 3).toBeLessThan(2700);
  });
});
