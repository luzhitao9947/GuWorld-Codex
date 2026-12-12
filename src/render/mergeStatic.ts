// src/render/mergeStatic.ts
// Static draw-call batching. Hand-built architecture is authored from hundreds of small primitive meshes
// sharing a handful of materials; rendering those directly is dominated by per-draw CPU/driver overhead rather
// than triangle count. This pass collapses static meshes into one draw call per (material, shadow flags,
// spatial cell), so whole buildings cost a handful of draws while per-cell bounding volumes keep frustum
// culling effective. Subtrees flagged as animated are left untouched.

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

interface Bucket {
  material: THREE.Material;
  cast: boolean;
  receive: boolean;
  geos: THREE.BufferGeometry[];
  meshes: THREE.Mesh[];
}

/** Normalise a geometry so any two primitives can be merged: position/normal/uv only, always indexed. */
function normalizeForMerge(src: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = src.clone();
  const count = g.getAttribute('position').count;
  if (!g.getAttribute('normal')) g.computeVertexNormals();
  if (!g.getAttribute('uv')) {
    g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(count * 2), 2));
  }
  for (const name of Object.keys(g.attributes)) {
    if (name !== 'position' && name !== 'normal' && name !== 'uv') g.deleteAttribute(name);
  }
  g.morphAttributes = {};
  if (!g.index) {
    const seq = new Uint32Array(count);
    for (let i = 0; i < count; i++) seq[i] = i;
    g.setIndex(new THREE.BufferAttribute(seq, 1));
  }
  return g;
}

/** Returns how many individual draw calls were removed. */
export function mergeStaticMeshes(root: THREE.Object3D, isAnimated: (obj: THREE.Object3D) => boolean, cellSize = 64): number {
  root.updateMatrixWorld(true);
  const toRoot = root.matrixWorld.clone().invert();

  const buckets = new Map<string, Bucket>();
  const visit = (obj: THREE.Object3D): void => {
    if (isAnimated(obj)) return;
    const mesh = obj as THREE.Mesh;
    if (mesh.isMesh && !(obj as THREE.InstancedMesh).isInstancedMesh && !Array.isArray(mesh.material)) {
      const mat = mesh.material as THREE.Material;
      // Transparent surfaces keep their per-object sort order; everything opaque is fair game
      if (!mat.transparent) {
        const px = mesh.matrixWorld.elements[12];
        const pz = mesh.matrixWorld.elements[14];
        const key = `${mat.uuid}|${mesh.castShadow ? 1 : 0}${mesh.receiveShadow ? 1 : 0}|${Math.floor(px / cellSize)},${Math.floor(pz / cellSize)}`;
        let b = buckets.get(key);
        if (!b) {
          b = { material: mat, cast: mesh.castShadow, receive: mesh.receiveShadow, geos: [], meshes: [] };
          buckets.set(key, b);
        }
        b.meshes.push(mesh);
      }
    }
    for (const child of obj.children) visit(child);
  };
  for (const child of root.children) visit(child);

  let removed = 0;
  const rel = new THREE.Matrix4();
  for (const b of buckets.values()) {
    if (b.meshes.length < 2) continue;
    for (const m of b.meshes) {
      const g = normalizeForMerge(m.geometry);
      rel.multiplyMatrices(toRoot, m.matrixWorld);
      g.applyMatrix4(rel);
      b.geos.push(g);
    }
    const merged = mergeGeometries(b.geos, false);
    if (!merged) continue;
    merged.computeBoundingSphere();
    const mesh = new THREE.Mesh(merged, b.material);
    mesh.castShadow = b.cast;
    mesh.receiveShadow = b.receive;
    mesh.matrixAutoUpdate = false;
    for (const m of b.meshes) {
      m.parent?.remove(m);
      m.geometry.dispose();
      removed++;
    }
    root.add(mesh);
  }
  return removed;
}
