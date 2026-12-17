import { OVERLAY_LAYERS, SCENE_LAYERS } from '../src/render/layers';
import * as T from 'three';
import { describe, expect, it } from 'vitest';
import { gateCrossing, gateFoot, gateLodge, gatePales, gatePaperHalo, gateRoof, gateSconce } from '../src/render/watchGate';
import { mergeStaticMeshes } from '../src/render/mergeStatic';
import { LANDMARKS } from '../src/engine/terrain';

const mat = (u: number, v: number) => {
  const map = new T.Texture();
  map.repeat.set(u, v);
  return new T.MeshStandardMaterial({ map });
};
const darkWood = mat(2, 2), stoneWall = mat(2.5, 2), bronze = mat(1, 1);
const palette = { darkWood, pillarWood: mat(1, 3), roofTile: mat(2, 2), bronze };
const bounds = (g: T.BufferGeometry) => {
  g.computeBoundingBox();
  return g.boundingBox!;
};
const hit = (object: T.Object3D, x: number, y: number, z: number, dx: number, dy: number, dz: number) =>
  new T.Raycaster(new T.Vector3(x, y, z), new T.Vector3(dx, dy, dz)).intersectObject(object)[0]?.point;

describe('Gu Yue south gate joinery', () => {
  it('keeps both piers inside the original stone colliders, with four sealed, readable faces', () => {
    for (const hand of [-1, 1]) {
      const geo = gateFoot(stoneWall, hand).translate(0, 1.75, 0);
      const b = bounds(geo);
      expect(Math.max(b.max.x, b.max.z, -b.min.x, -b.min.z)).toBeLessThan(1.90);
      expect(b.min.y).toBeLessThan(0);
      expect(b.max.y).toBeCloseTo(3.70, 5);
      const obj = new T.Mesh(geo, stoneWall);
      const distances = [];
      for (let k = -8; k <= 8; ++k) for (let i = 0; i < 19; ++i) {
        const p = k * 0.19, y = 0.039 + i * 0.2;
        for (const side of [-1, 1]) {
          distances.push(side * hit(obj, p, y, side * 4, 0, 0, -side).z);
          distances.push(side * hit(obj, side * 4, y, p, -side, 0, 0).x);
        }
      }
      expect(Math.min(...distances)).toBeGreaterThan(1.69);
      expect(Math.max(...distances) - Math.min(...distances)).toBeGreaterThan(0.12);
    }
  });
  it('keeps the full 3.79 m lintel clearance, the gold face of the sign and both suspension points', () => {
    const g = gateCrossing(darkWood).translate(0, 4.48, 0);
    expect(bounds(g).min.y).toBeCloseTo(3.79, 5);
    // The depth of the lower tie matters too. An extra 34 mm obscured
    // the 1.35 m chest ray in the 15 m historical approach at step 20.
    const p = g.getAttribute('position'), edge: number[] = [];
    for (let i = 0; i < p.count; ++i) if (p.getY(i) < 3.80) edge.push(p.getZ(i));
    expect(Math.max(...edge)).toBe(Math.fround(1.30));
    expect(Math.min(...edge)).toBe(Math.fround(-1.30));
    const beam = new T.Mesh(g, darkWood);
    for (let i = -8; i <= 8; ++i) for (const y of [4.015, 4.21, 4.67, 4.91, 4.94]) {
      expect(hit(beam, i / 5, y, 4, 0, 0, -1).z).toBeLessThan(1.43);
    }
    for (const side of [-1, 1]) {
      const support = hit(beam, 2.4 * side, 3.60, 1.52, 0, 1, 0);
      expect(support.y).toBeGreaterThan(3.98);
      expect(support.y).toBeLessThan(4.18);
    }
  });
  it('seats the iron behind both wall faces, preserves the original tilted torch axis and keeps the walk clear', () => {
    for (const side of [-1, 1]) for (const front of [-1, 1]) {
      const x = 2.55 * side, z = 1.98 * front;
      const iron = gateSconce(bronze, side, front).translate(x, 2.55, z);
      const b = bounds(iron);
      expect(Math.min(Math.abs(b.min.x), Math.abs(b.max.x))).toBeGreaterThan(2.37);
      expect(b.min.y).toBeGreaterThan(2.08);
      const pier = new T.Mesh(gateFoot(stoneWall, side).translate(side * 4.5, 1.75, 0), stoneWall);
      const seat = hit(pier, x + 0.414 * side, 2.405, 4 * front, 0, 0, -front);
      expect(front * seat.z).toBeGreaterThan(1.98 - 0.248 - 0.0755);
      expect(front * seat.z).toBeLessThan(1.98 - 0.248 + 0.0755);
      const p = iron.getAttribute('position');
      const y = (p.getY(2) + p.getY(22)) / 2, near = (p.getZ(2) + p.getZ(22)) / 2;
      expect((near - z) / (y - 2.55)).toBeCloseTo(front * Math.tan(0.32), 4);
    }
  });
  it('lets the shutter recede behind the bars on both elevations instead of printing false shadows', () => {
    for (const hand of [-1, 1]) {
      const bay = new T.Mesh(gateLodge(darkWood, hand).translate(0, 4.85, 0), darkWood);
      for (const sign of [-1, 1]) {
        const depth = (x: number) => hit(bay, x, 5.013, sign * 3, 0, 0, -sign).z * sign;
        expect(depth(0.524) - depth(0)).toBeGreaterThan(0.45);
        expect(depth(0.184) - depth(0)).toBeGreaterThan(0.35);
      }
    }
  });
  it('uses the existing opaque batches and solid upward and downward roof skins', () => {
    const rig = new T.Group();
    // The real gate lies wholly within one cell, not on the world origin
    // where even the four corner bells would land in four different batches.
    rig.position.set(LANDMARKS.guyue_gate.x, 0, LANDMARKS.guyue_gate.z);
    const allowed = new Set<unknown>(Object.values(palette));
    for (const middle of [false, false, true]) {
      const r = gateRoof(palette, middle);
      expect(r.children.length).toBe(middle ? 16 : 13);
      expect(r.children.every(m => m instanceof T.Mesh && allowed.has(m.material))).toBe(true);
      for (const k of [-1, 1]) for (const x of [-1.41, -0.233, 1.37]) {
        const z = (middle ? 2.12 : 2.39) * k;
        const top = hit(r, x, 3, z, 0, -1, 0).y;
        const below = hit(r, x, -2, z, 0, 1, 0).y;
        expect(top - below).toBeGreaterThan(0.12);
      }
      rig.add(r);
    }
    mergeStaticMeshes(rig, () => false);
    expect(rig.children.filter(m => m instanceof T.Mesh)).toHaveLength(5);
  });
  it('keeps finite indexed PBR cuts within the local triangle budget, including all 44 poles', () => {
    const pieces: T.BufferGeometry[] = [gateCrossing(darkWood)];
    for (const side of [-1, 1]) {
      pieces.push(gateFoot(stoneWall, side), gateLodge(darkWood, side));
      for (const end of [-1, 1]) pieces.push(gateSconce(bronze, side, end));
    }
    for (const middle of [false, false, true]) gateRoof(palette, middle).traverse(m => {
      if (m instanceof T.Mesh) pieces.push(m.geometry);
    });
    pieces.push(...Array(44).fill(gatePales()));
    for (const g of new Set(pieces)) {
      expect(g.index!.count % 3).toBe(0);
      for (const key of ['position', 'normal', 'uv']) {
        const attr = g.getAttribute(key);
        expect(attr.count).toBe(g.getAttribute('position').count);
        expect(attr.array.every(Number.isFinite)).toBe(true);
      }
    }
    expect(pieces.reduce((sum, g) => sum + g.index!.count / 3, 0)).toBeLessThan(17000);
  });
  it('exempts only the local halo from solid AO, without bypassing colour depth or changing shared materials', () => {
    const shared = new T.SpriteMaterial({ transparent: true, depthWrite: false, blending: T.AdditiveBlending });
    const gateLamp = new T.Group(), other = new T.Group();
    const halo = new T.Sprite(shared), sibling = new T.Sprite(new T.SpriteMaterial());
    const paper = new T.Mesh(new T.SphereGeometry(0.24), darkWood), unmodified = new T.Sprite(shared);
    gateLamp.add(halo, paper, sibling);
    other.add(unmodified);
    const before = JSON.stringify(shared.toJSON());
    gatePaperHalo(gateLamp, shared);
    expect(halo.layers.mask & SCENE_LAYERS).toBeTruthy();
    expect(halo.layers.mask & OVERLAY_LAYERS).toBe(0);
    expect(halo.layers.mask & 1).toBe(0);
    expect(halo.material.depthTest).toBe(true);
    expect([gateLamp, paper, sibling, unmodified, other].map(n => n.layers.mask)).toEqual([1, 1, 1, 1, 1]);
    expect(JSON.stringify(shared.toJSON())).toBe(before);
  });
});
