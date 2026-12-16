import * as T from 'three';
import { describe, expect, it } from 'vitest';
import { heightAt, LANDMARKS, streamInfo, STREAM_WIDTH, WORLD } from '../src/engine/terrain';
import type { Mats } from '../src/render/architecture';
import { dryingYard, sunMats, underSunMat, villageWell } from '../src/render/dryingYard';
import { dressHouse, type Settlement } from '../src/render/settlementCraft';
import { settlementRoof, type Frame } from '../src/render/settlementRoof';

const site = LANDMARKS.villageSquare;
const material = new T.MeshStandardMaterial();
const yard = () => dryingYard({
  stoneFloor: material, stoneWall: material, iron: material, darkWood: material, bambooWall: material, mossWood: material,
} as Mats, material);

describe('Qingmao sun mats', () => {
  it('only filters tuft roots inside the three visible rectangles, including rotated corners', () => {
    for (const m of sunMats) {
      const matrix = new T.Matrix4().makeRotationY(m.yaw).setPosition(site.x + m.x, 0, site.z + m.z);
      for (const i of [-1, 0, 1]) for (const j of [-1, 0, 1]) {
        const pt = new T.Vector3(i * m.width / 2, 0, j * m.depth / 2);
        const inside = pt.clone().multiplyScalar(0.99999).applyMatrix4(matrix);
        expect(underSunMat(inside.x, inside.z)).toBe(true);
        if (i || j) {
          const outside = pt.multiplyScalar(1.00001).applyMatrix4(matrix);
          expect(underSunMat(outside.x, outside.z)).toBe(false);
        }
      }
    }
    for (const p of Object.values(LANDMARKS)) expect(underSunMat(p.x, p.z)).toBe(false);
    for (let dz = -10; dz <= 4; dz += 0.5) expect(underSunMat(site.x, site.z + dz)).toBe(false);
  });

  it('keeps the existing ground: even the four baked terrain samples under every corner are dry and flat', () => {
    const dx = (WORLD.maxX - WORLD.minX) / 400, dz = (WORLD.maxZ - WORLD.minZ) / 270;
    const base = heightAt(site.x, site.z);
    for (const m of sunMats) {
      const matrix = new T.Matrix4().makeRotationY(m.yaw).setPosition(site.x + m.x, 0, site.z + m.z);
      for (const i of [-1, 1]) for (const j of [-1, 1]) {
        const p = new T.Vector3(i * m.width / 2, 0, j * m.depth / 2).applyMatrix4(matrix);
        for (const sx of [0, 1]) for (const sz of [0, 1]) {
          const x = WORLD.minX + dx * (Math.floor((p.x - WORLD.minX) / dx) + sx);
          const z = WORLD.minZ + dz * (Math.floor((p.z - WORLD.minZ) / dz) + sz);
          expect(streamInfo(x, z).dist).toBeGreaterThan(STREAM_WIDTH);
          expect(heightAt(x, z)).toBeCloseTo(base, 8);
        }
      }
    }
  });

  it('keeps crops below 26mm and inside their mats, with a real opening below the original well rim', () => {
    const group = yard();
    let count = 0;
    for (const bed of group.children) {
      if (!(bed instanceof T.Group)) continue;
      const box = new T.Box3();
      for (const child of bed.children) box.expandByObject(child);
      const a = sunMats[count++];
      expect(box.max.y).toBeLessThan(0.026);
      expect(box.max.x - box.min.x).toBeCloseTo(a.width, 5);
      expect(box.max.z - box.min.z).toBeCloseTo(a.depth, 5);
    }
    expect(count).toBe(3);
    group.updateMatrixWorld(true);
    const centre = group.localToWorld(new T.Vector3(villageWell.x, 0, villageWell.z));
    const downAt = (radius: number) => {
      const ray = new T.Raycaster(centre.clone().add(new T.Vector3(radius, 2, 0.083)), new T.Vector3(0, -1, 0));
      return ray.intersectObject(group)[0].point.y - centre.y;
    };
    const oldRay = new T.Raycaster(group.position.clone().add(new T.Vector3(0, 2, 0)), new T.Vector3(0, -1, 0));
    expect(oldRay.intersectObject(group)).toHaveLength(0);
    expect(downAt(1.16)).toBeGreaterThan(0.03);
    expect(downAt(1.16)).toBeLessThan(0.047);
    expect(downAt(0.1)).toBeCloseTo(0.26, 5);
    const rim = downAt(0.87);
    expect(rim).toBeGreaterThan(0.94);
    expect(rim).toBeLessThanOrEqual(0.955);
  });
});

describe('Qingmao off-path well', () => {
  it('puts the narrow footing on dry original terrain and away from the grass masks', () => {
    const dx = (WORLD.maxX - WORLD.minX) / 400, dz = (WORLD.maxZ - WORLD.minZ) / 270;
    const x = site.x + villageWell.x, z = site.z + villageWell.z;
    const e = heightAt(x, z);
    for (let i = 0; i < 48; i++) {
      const a = i * Math.PI / 24;
      const px = x + villageWell.footingRadius * Math.cos(a), pz = z + villageWell.footingRadius * Math.sin(a);
      expect(underSunMat(px, pz)).toBe(false);
      const ix = Math.floor((px - WORLD.minX) / dx), iz = Math.floor((pz - WORLD.minZ) / dz);
      for (const di of [0, 1]) for (const dj of [0, 1]) {
        const wx = WORLD.minX + (ix + di) * dx, wz = WORLD.minZ + (iz + dj) * dz;
        expect(streamInfo(wx, wz).dist).toBeGreaterThan(STREAM_WIDTH);
        expect(heightAt(wx, wz)).toBeCloseTo(e, 8);
      }
    }
  });
});

describe('Regional timber roofs', () => {
  it.each(['xiong', 'bai', 'village'] as const)('gives %s a solid, consistently wound hip and soffit', district => {
    const frame: Frame = { district, timber: material, tiles: material, accent: material };
    const roof = settlementRoof(12.8, 9.6, 2.45, frame);
    const [top, bottom] = roof.children as T.Mesh[];
    const v = new T.Vector3(), a = new T.Vector3(), b = new T.Vector3(), c = new T.Vector3();
    let projection = 0;
    for (const [face, mesh] of [top, bottom].entries()) {
      const geo = mesh.geometry, p = geo.getAttribute('position'), idx = geo.getIndex()!;
      let projected = 0, bad = 0;
      for (let i = 0; i < idx.count; i += 3) {
        a.fromBufferAttribute(p, idx.getX(i));
        b.fromBufferAttribute(p, idx.getX(i + 1));
        c.fromBufferAttribute(p, idx.getX(i + 2));
        v.crossVectors(b.sub(a), c.sub(a));
        if (v.lengthSq() < 1e-12 || !Number.isFinite(v.lengthSq()) || (face === 0 ? v.y < 0 : v.y > 0)) bad++;
        projected += Math.abs(v.y) * 0.5;
      }
      expect(bad).toBe(0);
      const envelope = district === 'bai' ? (12.8 - 1.36) * (9.6 - 0.78) : 12.8 * 9.6;
      expect(projected).toBeGreaterThan(envelope * 0.97);
      expect(projected).toBeLessThan(envelope + 1e-4);
      if (!face) projection = projected;
      else expect(projected).toBeCloseTo(projection, 5);
    }
  });
});

describe('Wall clearance for the new timber work', () => {
  it('keeps added low trim behind the old wall pad, including drying trays and hanging sheaves', () => {
    const homes = [
      { district: 'xiong', width: 12.2, depth: 8.2, wallH: 3.6, deckLift: 1.7, floors: 2 },
      { district: 'bai', width: 11.4, depth: 7.6, wallH: 3.4, deckLift: 1.6, floors: 2 },
      { district: 'xiong', width: 7.4, depth: 5.4, wallH: 2.8, deckLift: 1.4, floors: 1 },
      { district: 'bai', width: 7.6, depth: 5.2, wallH: 2.8, deckLift: 1.4, floors: 1 },
      ...Array.from({ length: 5 }, (_, household) => (
        { district: 'village', width: 6.8, depth: 4.8, wallH: 2.55, deckLift: 0.95, household, floors: 1 }
      )),
    ];
    for (const h of homes) {
      const parent = new T.Group();
      const frame: Settlement = {
        district: h.district as Frame['district'], timber: material, accent: material, tiles: material, straw: material,
      };
      dressHouse(parent, h, { windowPaper: material } as Mats, frame);
      parent.updateMatrixWorld(true);
      const p = new T.Vector3();
      let clearance = Infinity;
      parent.traverse(n => {
        if (!(n instanceof T.Mesh)) return;
        const v = n.geometry.getAttribute('position');
        for (let i = 0; i < v.count; i++) {
          p.fromBufferAttribute(v, i).applyMatrix4(n.matrixWorld);
          if (p.y <= 1.70) clearance = Math.min(clearance, h.width * 0.52 + 0.12 - Math.abs(p.x), h.depth * 0.52 + 0.12 - Math.abs(p.z));
        }
      });
      expect(clearance).toBeGreaterThanOrEqual(0);
    }
  });
});
