import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { LANDMARKS } from '../src/engine/terrain';
import { ACADEMY } from '../src/render/academy';
import { academyGallery, dressAcademyPost } from '../src/render/academyGallery';
import { mergeStaticMeshes } from '../src/render/mergeStatic';

function palette() {
  const material = () => new THREE.MeshStandardMaterial();
  return { darkWood: material(), pillarWood: material(), woodFloor: material(),
    bambooWall: material(), windowPaper: material() };
}

describe('Gu Yue school side galleries', () => {
  it('keeps the stair approach clear and all new ground-level screens within the house footprint', () => {
    const gallery = academyGallery(palette());
    gallery.updateMatrixWorld();
    let count = 0;
    gallery.traverse(node => {
      if (!(node instanceof THREE.Mesh)) return;
      count++;
      const box = new THREE.Box3().setFromObject(node, true);
      expect(box.min.x > 5 || box.max.x < -5).toBe(true);
      expect(box.max.z).toBeLessThanOrEqual((ACADEMY.depth + 1.9) / 2 + 1e-5);
      if (box.min.y < ACADEMY.lift - 0.13 - 1e-5) {
        expect(Math.max(Math.abs(box.min.x), Math.abs(box.max.x))).toBeLessThan(ACADEMY.width * 0.52);
        expect(Math.max(Math.abs(box.min.z), Math.abs(box.max.z))).toBeLessThan(ACADEMY.depth * 0.52);
      }
    });
    expect(count).toBeGreaterThan(0);
  });

  it('leaves each paper light between posts with its lower panes visible beneath the blind', () => {
    const mats = palette(), gallery = academyGallery(mats);
    gallery.updateMatrixWorld();
    for (const side of [-1, 1]) for (const end of [-1, 1]) {
      const centre = end * ACADEMY.depth / 4;
      const height = ACADEMY.lift + 0.13 + ACADEMY.wallH * 0.56;
      const ray = new THREE.Raycaster(new THREE.Vector3(side * 8, height - 0.16, centre + 0.18),
        new THREE.Vector3(-side, 0, 0));
      const hits = ray.intersectObject(gallery);
      expect((hits[0]?.object as THREE.Mesh)?.material).toBe(mats.windowPaper);
      expect(hits[0].point.x).toBeCloseTo(side * (ACADEMY.width / 2 + 0.06));
    }
  });

  it('shares the current material buckets and keeps real-size UV cuts after static batching', () => {
    const mats = palette(), gallery = academyGallery(mats);
    gallery.position.set(LANDMARKS.academy.x, 0, LANDMARKS.academy.z);
    gallery.rotation.y = ACADEMY.rotation;
    mergeStaticMeshes(gallery, () => false);
    let draws = 0, triangles = 0;
    gallery.traverse(node => {
      if (!(node instanceof THREE.Mesh)) return;
      expect(Object.values(mats)).toContain(node.material);
      draws++;
      triangles += node.geometry.getIndex()!.count / 3;
      for (const key of ['position', 'normal', 'uv']) {
        expect(node.geometry.getAttribute(key).array.every(Number.isFinite)).toBe(true);
      }
    });
    expect(draws).toBeLessThanOrEqual(Object.keys(mats).length);
    expect(triangles).toBeGreaterThan(0);
    expect(triangles).toBeLessThan(2000);
  });

  it('runs wood fibre along round stilts, preserving cap UVs and the original scan scale', () => {
    const post = new THREE.CylinderGeometry(0.16, 0.18, 2.45, 8);
    const uv = post.getAttribute('uv'), source = uv.clone(), map = new THREE.Texture();
    map.repeat.set(2.5, 2);
    dressAcademyPost(post, new THREE.MeshStandardMaterial({ map }));
    expect((uv.getX(0) - uv.getX(9)) * map.repeat.x).toBeCloseTo(1);
    expect(uv.getX(0)).toEqual(uv.getX(8));
    expect(uv.getY(0)).toEqual(uv.getY(9));
    for (let i = 18; i < uv.count; i++) {
      expect(uv.getX(i)).toEqual(source.getX(i));
      expect(uv.getY(i)).toEqual(source.getY(i));
    }
  });
});
