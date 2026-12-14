// src/render/rigidSkin.ts
// Rigid-skinned batching for procedurally assembled characters.
//
// A rig is authored from many small primitive meshes parented to animated joint groups. Rendering those
// directly costs ~60 draw calls per figure in every pass (shadow, GTAO normals, colour). This pass bakes every
// eligible mesh into one SkinnedMesh per material group. Rigid parts follow their parent. Continuous surfaces
// can supply two local joint indices and a normalized blend per vertex before batching.

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export interface SkinBatchGroup {
  material: THREE.Material;
  /** Which meshes belong to this batch (first matching group wins). */
  test: (mesh: THREE.Mesh, mat: THREE.Material) => boolean;
  /** Per-mesh surface response written into the `aSurf` attribute: roughness, metalness, normal-map strength. */
  surface?: (mat: THREE.MeshStandardMaterial) => [number, number, number];
}

export interface SkinBatchResult {
  skeleton: THREE.Skeleton;
  meshes: THREE.SkinnedMesh[];
  mergedCount: number;
}

// Keep shader-only textures accessible for export/disposal without serializing them through userData.
const surfaceHairNormals = new WeakMap<THREE.Material, THREE.Texture>();

interface SkinInfluences {
  joints: readonly THREE.Object3D[];
  indexPairs: Uint16Array;
  fractions: Float32Array;
}

const skinInfluences = new WeakMap<THREE.Mesh, SkinInfluences>();

/** Each pair points into the provided joint array. The second joint carries the specified weight. */
export function setSkinInfluences(
  mesh: THREE.Mesh, joints: readonly THREE.Object3D[], indexPairs: Uint16Array, fractions: Float32Array,
): void {
  const count = mesh.geometry.getAttribute('position').count;
  if (indexPairs.length !== count * 2 || fractions.length !== count) throw new RangeError('Incorrect skin influence count');
  for (let i = 0; i < count; i++) {
    if (indexPairs[i * 2] >= joints.length || indexPairs[i * 2 + 1] >= joints.length) throw new RangeError('Invalid joint index');
    if (!(fractions[i] >= 0 && fractions[i] <= 1)) throw new RangeError('Invalid joint weight');
  }
  skinInfluences.set(mesh, { joints, indexPairs, fractions });
}

export function getSurfaceHairNormal(material: THREE.Material): THREE.Texture | undefined {
  return surfaceHairNormals.get(material);
}

/**
 * Bake the eligible meshes under `root` into rigid-skinned batches.
 *
 * `root` must not be parented yet: its current world matrix becomes the bind matrix, so vertices are stored
 * in root space at the rest pose. Objects listed in `exclude` (and their subtrees) are left untouched.
 */
export function bakeRigidSkinned(root: THREE.Object3D, groups: SkinBatchGroup[], exclude: ReadonlySet<THREE.Object3D>): SkinBatchResult {
  root.updateMatrixWorld(true);
  // The output mesh is parented to root. Baking root's transform into its vertices would apply the
  // character's height/build (and any translation/rotation) twice, including to the portrait.
  const inverseRoot = root.matrixWorld.clone().invert();

  interface Part {
    geo: THREE.BufferGeometry;
    joint: number;
    group: SkinBatchGroup;
  }

  const joints: THREE.Object3D[] = [];
  const jointIndex = new Map<THREE.Object3D, number>();
  const register = (joint: THREE.Object3D) => {
    const index = jointIndex.get(joint);
    if (index !== undefined) return index;
    const next = joints.length;
    joints.push(joint);
    jointIndex.set(joint, next);
    return next;
  };
  const parts: Part[] = [];
  const originals: THREE.Mesh[] = [];

  const excludedRoots: THREE.Object3D[] = [];
  root.traverse((obj) => {
    if (exclude.has(obj)) excludedRoots.push(obj);
  });

  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || !mesh.parent || Array.isArray(mesh.material)) return;
    const jointNode = mesh.parent;
    for (const ex of excludedRoots) {
      if (mesh === ex) return;
      for (let p: THREE.Object3D | null = jointNode; p; p = p.parent) if (p === ex) return;
    }
    const group = groups.find((g) => g.test(mesh, mesh.material as THREE.Material));
    if (!group) return;
    const joint = register(jointNode);
    const binding = skinInfluences.get(mesh);
    const jointMap = binding?.joints.map(register);

    const mat = mesh.material as THREE.MeshStandardMaterial;
    const geo = mesh.geometry.clone();
    // A part may carry its own tonal gradient (hair sheen, cloth that darkens toward the hem)
    const tint = geo.getAttribute('color') as THREE.BufferAttribute | undefined;
    if (!geo.getAttribute('uv')) {
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(geo.getAttribute('position').count * 2), 2));
    }
    if (!geo.getAttribute('normal')) geo.computeVertexNormals();
    // Keep only the attributes every part shares so the merge stays compatible
    for (const name of Object.keys(geo.attributes)) {
      if (name !== 'position' && name !== 'normal' && name !== 'uv') geo.deleteAttribute(name);
    }
    if (!geo.index) {
      const count = geo.getAttribute('position').count;
      const seq = new Uint32Array(count);
      for (let i = 0; i < count; i++) seq[i] = i;
      geo.setIndex(new THREE.BufferAttribute(seq, 1));
    }
    geo.applyMatrix4(inverseRoot.clone().multiply(mesh.matrixWorld));

    const count = geo.getAttribute('position').count;
    const color = new Float32Array(count * 3);
    const surf = new Float32Array(count * 3);
    const skinIndex = new Uint16Array(count * 4);
    const skinWeight = new Float32Array(count * 4);
    // Hair parts take the strand normal map in place of the cloth weave
    const hair = new Float32Array(count).fill(mat.userData.hair ? 1 : 0);
    const [rough, metal, normalStrength] = group.surface ? group.surface(mat) : [mat.roughness, mat.metalness, mat.normalMap ? 1 : 0];
    for (let i = 0; i < count; i++) {
      // A non-finite tint would carry NaN into every pixel of the part, and from there through the bloom
      const raw = tint ? tint.getX(i) : 1;
      const shade = Number.isFinite(raw) ? raw : 1;
      color[i * 3] = mat.color.r * shade;
      color[i * 3 + 1] = mat.color.g * shade;
      color[i * 3 + 2] = mat.color.b * shade;
      surf[i * 3] = rough;
      surf[i * 3 + 1] = metal;
      surf[i * 3 + 2] = normalStrength;
      if (binding && jointMap) {
        const a = jointMap[binding.indexPairs[2 * i]];
        const b = jointMap[binding.indexPairs[2 * i + 1]];
        const weight = binding.fractions[i];
        skinIndex[i * 4] = weight === 1 ? b : a;
        skinWeight[i * 4] = weight === 1 || a === b ? 1 : 1 - weight;
        if (weight > 0 && weight < 1 && a !== b) {
          skinIndex[i * 4 + 1] = b;
          skinWeight[i * 4 + 1] = weight;
        }
      } else {
        skinIndex[i * 4] = joint;
        skinWeight[i * 4] = 1;
      }
    }
    geo.setAttribute('color', new THREE.BufferAttribute(color, 3));
    geo.setAttribute('aSurf', new THREE.BufferAttribute(surf, 3));
    geo.setAttribute('aHair', new THREE.BufferAttribute(hair, 1));
    geo.setAttribute('aSkin', new THREE.BufferAttribute(new Float32Array(count).fill(mat.userData.skin ? 1 : 0), 1));
    geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndex, 4));
    geo.setAttribute('skinWeight', new THREE.BufferAttribute(skinWeight, 4));
    parts.push({ geo, joint, group });
    originals.push(mesh);
  });

  if (parts.length < 2 || joints.length === 0) {
    return { skeleton: new THREE.Skeleton([]), meshes: [], mergedCount: 0 };
  }

  const skeleton = new THREE.Skeleton(joints as unknown as THREE.Bone[]);
  const meshes: THREE.SkinnedMesh[] = [];
  for (const group of groups) {
    const geos = parts.filter((p) => p.group === group).map((p) => p.geo);
    if (geos.length === 0) continue;
    // A face and its hands share a skin atlas. Only the face deforms during a blink.
    const expressive = geos.find(g => g.morphAttributes.position?.length);
    if (expressive) {
      for (const geo of geos) {
        geo.morphTargetsRelative = true;
        for (const key of ['position', 'normal'] as const) {
          geo.morphAttributes[key] ??= expressive.morphAttributes[key]!.map(() =>
            new THREE.Float32BufferAttribute(new Float32Array(geo.getAttribute('position').count * 3), 3));
        }
      }
    }
    const merged = mergeGeometries(geos, false);
    if (!merged) throw new Error('bakeRigidSkinned: incompatible part geometries');
    if (expressive) {
      // r172 mergeGeometries copies deltas but drops the relative flag. Absolute morphs collapse
      // every unaffected vertex toward the origin as soon as the expression gains weight.
      merged.morphTargetsRelative = true;
      merged.morphAttributes.position?.forEach((attribute, i) => {
        attribute.name = expressive.morphAttributes.position![i].name;
      });
    }
    const mesh = new THREE.SkinnedMesh(merged, group.material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    // Limbs swing outside the bind-pose bounds; the figure is small, so simply never frustum-cull it
    mesh.frustumCulled = false;
    root.add(mesh);
    mesh.bind(skeleton);
    meshes.push(mesh);
  }

  for (const mesh of originals) {
    mesh.parent!.remove(mesh);
    mesh.geometry.dispose();
  }
  return { skeleton, meshes, mergedCount: originals.length };
}

/**
 * Extend a vertex-coloured MeshStandardMaterial so each vertex carries its own roughness, metalness and
 * normal-map strength (`aSurf`), letting cloth, skin, hair, boots and jade share one material.
 */
export function applySurfaceAttribute(mat: THREE.MeshStandardMaterial, guard: THREE.Vector4, guardTint: THREE.Color, hairNormal?: THREE.Texture): void {
  if (hairNormal) surfaceHairNormals.set(mat, hairNormal);
  else surfaceHairNormals.delete(mat);
  // Strength of the viewer-side fill (in the shader below); the rig drives it from how dark the figure's
  // surroundings are
  const fill: THREE.IUniform<number> = { value: 0 };
  mat.userData.fillUniform = fill;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uFill = fill;
    shader.uniforms.uGuard = { value: guard };
    shader.uniforms.uGuardTint = { value: guardTint };
    if (hairNormal) shader.uniforms.uHairNormal = { value: hairNormal };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 aSurf;\nattribute float aSkin;\nvarying vec4 vSkin;\nattribute float aHair;\nvarying vec3 vSurf;\nvarying float vHair;\nvarying vec2 vHairUv;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSkin = vec4(position, aSkin);\nvSurf = aSurf;\nvHair = aHair;\nvHairUv = uv;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec4 vSkin;\nuniform vec4 uGuard;\nuniform vec3 uGuardTint;\nvarying vec3 vSurf;\nvarying float vHair;\nvarying vec2 vHairUv;\nuniform float uFill;\nuniform sampler2D uHairNormal;')
      .replace('#include <roughnessmap_fragment>', `float roughnessFactor = clamp(vSurf.x, 0.04, 1.0);
        #ifdef USE_ROUGHNESSMAP
          roughnessFactor *= texture2D(roughnessMap, vRoughnessMapUv).g;
        #endif`)
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = clamp(vSurf.y, 0.0, 1.0);')
      .replace(
        '#include <normal_fragment_maps>',
        `#ifdef USE_NORMALMAP_TANGENTSPACE
          vec3 mapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;
          // Hair: fine strands laid down the part's own length, in place of the weave
          if ( vHair > 0.5 ) mapN = texture2D( uHairNormal, vHairUv ).xyz * 2.0 - 1.0;
          mapN.xy *= normalScale * vSurf.z;
          normal = normalize( tbn * mapN );
        #elif defined( USE_BUMPMAP )
          normal = perturbNormalArb( -vViewPosition, normal, dHdxy_fwd(), faceDirection );
        #endif`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        if (uGuard.x > 0.0 && vSkin.w > 0.5) {
          // Bind-space mineral bands stay on the affected skin as it deforms. Cloth, hair, eyes
          // and accessories keep their own optical response even during a guarded hit.
          vec3 p = vSkin.xyz;
          float stratum = p.y * 81.0 + p.x * 58.0 + 1.5 * sin(p.z * 97.0 + p.y * 42.0);
          float seam = abs(sin(stratum + 0.36 * sin(stratum * 1.65 + p.z * 124.0)));
          float vein = 1.0 - smoothstep(0.02, 0.13 + fwidth(seam), seam);
          float grazing = 1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0);
          vec3 inward = mat3(viewMatrix) * vec3(uGuard.z, 0.0, uGuard.w);
          float pulse = uGuard.y * smoothstep(0.05, 0.82, dot(normal, inward));
          float glaze = uGuard.x * (0.39 + 0.24 * grazing + 0.09 * vein + 0.23 * pulse);
          float shade = 0.25 + 0.72 * dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
          diffuseColor.rgb = mix(diffuseColor.rgb, shade * uGuardTint, glaze);
          roughnessFactor = mix(roughnessFactor, 0.26 + 0.08 * vein, uGuard.x);
          totalEmissiveRadiance += uGuard.x * uGuardTint *
            (0.045 + 0.16 * grazing * grazing + 0.045 * vein + pulse * (0.5 + 0.48 * vein));
        }`,
      )
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
        // Character fill: a soft light from the viewer's side, so a figure reads in caverns and at dusk where
        // the scene's own lights leave it a silhouette
        reflectedLight.directDiffuse += diffuseColor.rgb * vec3(0.8, 0.86, 0.96) * uFill * (0.35 + 0.65 * max(dot(normal, normalize(vViewPosition)), 0.0));`,
      );
  };
  mat.customProgramCacheKey = () => (hairNormal ? 'guworld-aSurf-hair' : 'guworld-aSurf');
}
