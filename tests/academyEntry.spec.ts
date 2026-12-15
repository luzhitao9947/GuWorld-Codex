import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { LANDMARKS, heightAt } from '../src/engine/terrain';
import { ACADEMY, academyRoof } from '../src/render/academy';
import { academyGallery } from '../src/render/academyGallery';
import { academyGrassAt } from '../src/render/academyYard';
import { academyPaper, academyThreshold, fitAcademyPaper, paperCut, shelterLight } from '../src/render/academyEntry';
import { mergeStaticMeshes } from '../src/render/mergeStatic';
import type { TextureLibrary } from '../src/render/textures';

const ac = LANDMARKS.academy;
const spot = new THREE.Vector3(ac.x, heightAt(ac.x, ac.z), ac.z);
const frame = new THREE.Matrix4().makeRotationY(ACADEMY.rotation).setPosition(spot);
const foot = (ACADEMY.depth + 1.9) / 2 + ACADEMY.stairRun;
const atFoot = new THREE.Vector3(0, 0, foot).applyMatrix4(frame);
const bottom = heightAt(atFoot.x, atFoot.z) - spot.y + 0.08;

function palette() {
  const standard = () => new THREE.MeshStandardMaterial();
  return { pillarWood: standard(), darkWood: standard(), woodFloor: standard(),
    windowPaper: standard(), bambooWall: standard(), lanternMat: standard() };
}

describe('Academy threshold and sheltered return', () => {
  it('keeps the stair and the crossing clear, with both lamps physically seated on the original newels', () => {
    const m = palette(), g = academyThreshold(m, bottom);
    const shoes: number[] = [], lamps: number[] = [];
    g.updateMatrixWorld();
    g.traverse(n => {
      expect(n).not.toBeInstanceOf(THREE.Light);
      if (!(n instanceof THREE.Mesh)) return;
      const b = new THREE.Box3().setFromObject(n, true);
      if (b.max.z < 5) {
        // Door and sign trim are not freestanding obstacles.
        expect(b.min.y).toBeGreaterThan(ACADEMY.lift + 0.13);
        expect(b.max.z).toBeLessThan(4.71);
        return;
      }
      expect(b.min.x > 1.025 || b.max.x < -1.025).toBe(true);
      expect(Math.max(Math.abs(b.min.x), Math.abs(b.max.x))).toBeLessThan(1.33);
      expect(b.min.z).toBeGreaterThan(foot - 0.12);
      expect(b.max.z).toBeLessThan(foot + 0.12);
      if (b.min.y <= bottom + 0.83) {
        const side = Math.sign(b.min.x);
        expect(b.containsPoint(new THREE.Vector3(side * 1.09, bottom + 0.83, foot))).toBe(true);
        shoes.push(side);
      }
      if (n.material === m.windowPaper) lamps.push(Math.sign(b.min.x));
    });
    expect(shoes).toEqual([-1, 1]);
    expect(lamps).toEqual([-1, 1]);
  });

  it('retains the original side window centres and distinct inset paper cuts through static batching', () => {
    const m = palette(), g = academyGallery(m);
    g.rotation.y = ACADEMY.rotation;
    g.position.copy(spot);
    g.updateMatrixWorld();
    const before = new THREE.Box3().setFromObject(g, true);
    fitAcademyPaper(g, m.windowPaper);
    mergeStaticMeshes(g, () => false);
    const frameInverse = frame.clone().invert();
    const after = new THREE.Box3().setFromObject(g, true);
    expect(before.min.distanceTo(after.min)).toBeLessThan(1e-5);
    expect(before.max.distanceTo(after.max)).toBeLessThan(1e-5);
    let count = 0;
    g.traverse(n => {
      if (!(n instanceof THREE.Mesh) || n.material !== m.windowPaper) return;
      const uv = n.geometry.getAttribute('uv'), pos = n.geometry.getAttribute('position');
      for (let i = 0; i < pos.count; ++i) {
        const p = new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(g.matrixWorld).applyMatrix4(frameInverse);
        expect(Math.abs(p.x)).toBeCloseTo(ACADEMY.width / 2 + 0.06, 4);
        const u = uv.getX(i) * 6, cell = p.z > 0 ? 1 : 2;
        expect(u).toBeGreaterThan(cell);
        expect(u).toBeLessThan(cell + 1);
        count++;
      }
    });
    expect(count).toBe(16);
    for (const cell of [0, 3, 4, 5]) {
      const cut = paperCut(new THREE.BoxGeometry(), cell).getAttribute('uv');
      for (let i = 0; i < cut.count; ++i) expect(Math.floor(cut.getX(i) * 6)).toBe(cell);
    }
  });

  it('links paper and receiver dusk response without inventing lights or changing shared material instances', () => {
    const map = new THREE.Texture();
    const paper = academyPaper({ proceduralSized: () => map } as unknown as TextureLibrary);
    const shared = new THREE.MeshStandardMaterial(), local = shared.clone();
    shelterLight(local, frame.clone().invert(), paper.night, bottom);
    const shader = {
      uniforms: {}, vertexShader: THREE.ShaderLib.standard.vertexShader,
      fragmentShader: THREE.ShaderLib.standard.fragmentShader,
    } as Parameters<THREE.Material['onBeforeCompile']>[0];
    local.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
    expect(shader.vertexShader).toContain('uSchoolFromWorld * modelMatrix');
    expect(shader.fragmentShader).toContain('irradiance += bounce');
    expect(shader.fragmentShader).toContain('#include <aomap_fragment>');
    expect(shader.uniforms.uSchoolNight).toBe(paper.night);
    expect(shared.onBeforeCompile).not.toBe(local.onBeforeCompile);
    expect(paper.windowPaper.map).toBe(paper.windowPaper.emissiveMap);
    expect(paper.lanternMat.map).toBe(paper.windowPaper.map);
    let prev = -1;
    for (const mix of [0, 0.4, 1]) {
      paper.update(mix);
      expect(shader.uniforms.uSchoolNight.value).toBe(mix);
      expect(paper.windowPaper.emissiveIntensity).toBeGreaterThan(prev);
      expect(paper.lanternMat.emissiveIntensity).toBeGreaterThan(paper.windowPaper.emissiveIntensity);
      prev = paper.windowPaper.emissiveIntensity;
    }
    expect(local.emissive.getHex()).toBe(0);
    expect(shared.emissive.getHex()).toBe(0);
  });

  it('keeps the door and lamps in three static material buckets with finite geometry and no new sprites', () => {
    const m = palette(), g = academyThreshold(m, bottom);
    g.position.copy(spot); g.rotation.y = ACADEMY.rotation;
    fitAcademyPaper(g, m.windowPaper);
    mergeStaticMeshes(g, () => false);
    let triangles = 0;
    expect(g.children.length).toBeLessThanOrEqual(3);
    for (const part of g.children) {
      expect(part).toBeInstanceOf(THREE.Mesh);
      const geom = (part as THREE.Mesh).geometry;
      for (const a of Object.values(geom.attributes)) expect(a.array.every(Number.isFinite)).toBe(true);
      triangles += geom.getIndex()!.count / 3;
    }
    expect(triangles).toBeGreaterThan(0);
    expect(triangles).toBeLessThan(550);
  });

  it('keeps the cap courses at slate scale rather than tiling a full roof onto each narrow lip', () => {
    const m = palette(), roofTile = new THREE.MeshStandardMaterial();
    const roof = academyRoof(ACADEMY.width + 3.1, ACADEMY.depth + 3.3, ACADEMY.depth * 0.35,
      { ...m, roofTile, bronze: new THREE.MeshStandardMaterial() });
    let lips = 0;
    for (const node of roof.children) {
      if (!(node instanceof THREE.Mesh) || node.material !== roofTile || !(node.geometry instanceof THREE.BoxGeometry)) continue;
      const { height, depth } = node.geometry.parameters;
      if (height !== 0.09) continue;
      const uv = node.geometry.getAttribute('uv');
      expect(Math.abs(uv.getX(0) - uv.getX(1)) * 4.8).toBeCloseTo(depth, 5);
      expect(Math.abs(uv.getY(0) - uv.getY(2)) * 4.8).toBeCloseTo(height, 5);
      lips++;
    }
    expect(lips).toBe(56);
  });

  it('keeps the uneven classroom light and lower-shade cut on the merged paper material', () => {
    const g = new THREE.Group(), m = palette();
    g.position.copy(spot);
    g.rotation.y = ACADEMY.rotation;
    for (const x of [-1, 1]) {
      const win = new THREE.Mesh(new THREE.PlaneGeometry(1.54, 1.24), m.windowPaper);
      win.position.set(x * ACADEMY.width * 0.28, 3.48, ACADEMY.depth / 2 + 0.06);
      win.receiveShadow = true;
      g.add(win);
    }
    g.add(academyThreshold(m, bottom));
    fitAcademyPaper(g, m.windowPaper);
    mergeStaticMeshes(g, () => false);
    const counts = [0, 0, 0, 0, 0, 0];
    g.traverse(n => {
      if (!(n instanceof THREE.Mesh) || n.material !== m.windowPaper) return;
      const uv = n.geometry.getAttribute('uv');
      for (let i = 0; i < uv.count; i++) counts[Math.floor(uv.getX(i) * 6)]++;
    });
    // One sunward classroom plus two transoms, one shaded bay and two foot lamps.
    expect(counts).toEqual([12, 0, 0, 0, 4, 48]);
  });

  it('trims the west turn only, retaining the east and outer meadow', () => {
    const cover = (x: number, z: number) => {
      const p = new THREE.Vector3(x, 0, z).applyMatrix4(frame);
      return academyGrassAt(p.x, p.z);
    };
    expect(cover(-7.4, 6.36)).toBe(0);
    expect(cover(7.4, 6.36)).toBe(1);
    expect(cover(-10.8, 6.36)).toBe(1);
    expect(cover(-7.4, 10.8)).toBe(1);
  });
});
