// src/render/vegetation.ts
// Multi-core CPU-baked Qingmao Mountain ecosystem:
//   - 3,200 naturally clustered wind-swaying Moso bamboo culms + dense multi-tier leaf canopies
//   - 380 gnarled mountain broadleaf trees with forked boughs & layered canopies
//   - 3,800 undergrowth grass tufts + 960 true 3D arched mountain sword-fern rosettes
//   - 340 mossy limestone karst boulders & wet creekside cobblestones
//   - Moon-orchid flower clusters at wild foraging nodes

import * as THREE from 'three';
import { underSunMat } from './dryingYard';
import { suppressWineGround } from './wineSite';
import { Rng } from '../engine/rng';
import { academyGrassAt } from './academyYard';
import { bambooDensity, heightAt } from '../engine/terrain';
import type { ResourceNode } from '../engine/worldEvents';
import {
  bambooLeafSpray,
  broadleafSpray,
  fernFrond,
  grassTuft,
  moonOrchid,
  paintBambooCulm,
  type TextureLibrary,
} from './textures';
import type { GrassFieldAsset } from './grassField';
import { hunterGrowth } from './hunterTrail';
import { makeRockGeometry, makeRockMaterial } from './rock';
import { WORLD_BATCH_COUNT, type FloraBatchResult, type WorldWorkerPool } from './workerPool';

export interface VegetationRig {
  group: THREE.Group;
  /** Tuft geometry + wind material shared with the camera-following meadow (see grassField.ts) */
  grassFieldAsset: GrassFieldAsset;
  update: (dt: number, windStrength: number) => void;
}

function mergeSimple(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  let vertCount = 0;
  let idxCount = 0;
  for (const g of geos) {
    vertCount += g.getAttribute('position').count;
    idxCount += g.index ? g.index.count : g.getAttribute('position').count;
  }
  const pos = new Float32Array(vertCount * 3);
  const norm = new Float32Array(vertCount * 3);
  const uv = new Float32Array(vertCount * 2);
  const idx = new Uint32Array(idxCount);
  let vOff = 0;
  let iOff = 0;
  for (const g of geos) {
    const p = g.getAttribute('position') as THREE.BufferAttribute;
    const n = g.getAttribute('normal') as THREE.BufferAttribute;
    const u = g.getAttribute('uv') as THREE.BufferAttribute;
    pos.set(p.array as Float32Array, vOff * 3);
    norm.set(n.array as Float32Array, vOff * 3);
    uv.set(u.array as Float32Array, vOff * 2);
    if (g.index) {
      const gi = g.index.array;
      for (let k = 0; k < gi.length; k++) idx[iOff + k] = gi[k] + vOff;
      iOff += gi.length;
    } else {
      for (let k = 0; k < p.count; k++) idx[iOff + k] = k + vOff;
      iOff += p.count;
    }
    vOff += p.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(norm, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  return out;
}

/** Shared strength of leaf transmission (see injectWind). */
const LEAF_TRANSMIT = { value: 0.62 };

/** The direct-light term of the standard material, as three.js emits it inside RE_Direct_Physical. */
const DIRECT_LIGHT_RE = /float dotNL = saturate\( dot\( geometryNormal, directLight\.direction \) \);\s*vec3 irradiance = dotNL \* directLight\.color;/;

type WindUniforms = { uTime: THREE.IUniform<number>; uWind: THREE.IUniform<number> };

function injectWind(
  mat: THREE.MeshStandardMaterial,
  windUniforms: WindUniforms,
  bendScale: number,
  heightNorm: number,
  upBias = 0,
): void {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = windUniforms.uTime;
    shader.uniforms.uWind = windUniforms.uWind;
    if (upBias > 0) {
      // Foliage cards are lit as translucent leaves: both faces bend their normals toward the sky so
      // undersides of canopies and vertical grass blades still catch sun + skylight instead of going black.
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <normal_fragment_begin>',
          `#include <normal_fragment_begin>
        normal = normalize(normal + vec3(viewMatrix[1][0], viewMatrix[1][1], viewMatrix[1][2]) * ${upBias.toFixed(2)});`,
        )
        .replace('#include <common>', '#include <common>\nuniform float uLeafTransmit;')
        // A leaf is thin: light reaching its far side comes through as a yellow-green glow rather than leaving
        // it black whenever the camera looks toward the sun. This sits inside the direct-light term, so it is
        // scaled by the light's shadow attenuation exactly like ordinary shading.
        .replace(
          DIRECT_LIGHT_RE,
          `float dotNL = saturate( dot( geometryNormal, directLight.direction ) );
	float leafBack = saturate( dot( geometryViewDir, -directLight.direction ) );
	float leafThrough = leafBack * leafBack * ( 1.0 - dotNL ) * uLeafTransmit;
	vec3 irradiance = dotNL * directLight.color + leafThrough * directLight.color * vec3( 0.55, 0.9, 0.16 );`,
        )
        // Light bounces between leaves many times before it escapes a canopy, so shaded foliage stays luminous
        .replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\nreflectedLight.indirectDiffuse *= 1.4;');
      shader.uniforms.uLeafTransmit = LEAF_TRANSMIT;
    }
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', WIND_PARS)
      .replace('#include <begin_vertex>', windDisplacement(bendScale, heightNorm));
  };
}

const WIND_PARS = `#include <common>
        uniform float uTime;
        uniform float uWind;`;

/** The sway itself, shared by every leaf material and by its shadow caster so shadows move with the leaves. */
function windDisplacement(bendScale: number, heightNorm: number): string {
  return `#include <begin_vertex>
        vec3 instOrigin = vec3(0.0);
        #ifdef USE_INSTANCING
          instOrigin = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
        #endif
        float hFrac = clamp(position.y / ${heightNorm.toFixed(2)}, 0.0, 1.5);
        float phase = instOrigin.x * 0.11 + instOrigin.z * 0.09;
        float gust = sin(uTime * 1.45 + phase) * 0.65 + sin(uTime * 2.9 + phase * 1.7) * 0.35;
        float sway = hFrac * hFrac * ${bendScale.toFixed(3)} * uWind;
        transformed.x += gust * sway;
        transformed.z += cos(uTime * 1.1 + phase * 1.3) * sway * 0.55;`;
}

/**
 * Shadow caster for leaf cards. A dense canopy that casts a solid shadow blacks out its own interior, which no
 * real grove does: leaves are thin and the light gets between them. This caster lets a dithered share of every
 * leaf pixel through, in cells fixed to the world so the pattern never crawls, so a whole canopy transmits a soft
 * fraction of the sun and the forest floor keeps its dapple.
 */
function leafShadowMaterial(map: THREE.Texture, alphaTest: number, coverage: number, windUniforms: WindUniforms, bendScale: number, heightNorm: number): THREE.MeshDepthMaterial {
  const mat = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map, alphaTest });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = windUniforms.uTime;
    shader.uniforms.uWind = windUniforms.uWind;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `${WIND_PARS}
        varying vec3 vShadowWorld;`)
      .replace('#include <begin_vertex>', `${windDisplacement(bendScale, heightNorm)}
        vec4 shadowP = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          shadowP = instanceMatrix * shadowP;
        #endif
        vShadowWorld = (modelMatrix * shadowP).xyz;`);
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vShadowWorld;
        float leafShadowHash(vec3 c) {
          return fract(sin(dot(c, vec3(127.1, 311.7, 74.7))) * 43758.5453);
        }`,
      )
      .replace(
        '#include <clipping_planes_fragment>',
        `#include <clipping_planes_fragment>
        if (leafShadowHash(floor(vShadowWorld * 11.0)) > ${coverage.toFixed(2)}) discard;`,
      );
  };
  mat.customProgramCacheKey = () => `guworld-leaf-shadow-${coverage.toFixed(2)}`;
  return mat;
}

/** Bake a vertical light gradient into vertex colours: foliage low inside its own canopy sits in shade. */
function shadeByHeight(geo: THREE.BufferGeometry, y0: number, y1: number, floor: number): void {
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const col = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const t = THREE.MathUtils.clamp((pos.getY(i) - y0) / (y1 - y0), 0, 1);
    const c = floor + (1 - floor) * Math.pow(t, 0.75);
    col[i * 3] = c;
    col[i * 3 + 1] = c;
    col[i * 3 + 2] = c;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
}

/** Build a lush 3D arching mountain sword-fern rosette (7 gracefully bowed fronds). */
function makeFernGeometry(): THREE.BufferGeometry {
  const fronds: THREE.BufferGeometry[] = [];
  const count = 7;
  for (let i = 0; i < count; i++) {
    const ang = (i / count) * Math.PI * 2 + (i % 2) * 0.25;
    const len = 0.85 + (i % 3) * 0.22;
    const g = new THREE.PlaneGeometry(0.28, len, 1, 3);
    const pos = g.getAttribute('position') as THREE.BufferAttribute;
    for (let k = 0; k < pos.count; k++) {
      const y0 = pos.getY(k) + len * 0.5; // 0..len
      const t = y0 / len;
      // Taper blade width to a pointed tip & bow gracefully outward
      const wScale = Math.sin(t * Math.PI) * 1.15;
      pos.setX(k, pos.getX(k) * wScale);
      const archY = Math.sin(t * Math.PI * 0.72) * len * 0.58;
      const reachZ = t * len * 0.86;
      pos.setY(k, archY + 0.05);
      pos.setZ(k, reachZ);
    }
    g.rotateY(ang);
    g.computeVertexNormals();
    fronds.push(g);
  }
  return mergeSimple(fronds);
}

function concatArrays(list: Float32Array[]): Float32Array {
  let len = 0;
  for (const a of list) len += a.length;
  const out = new Float32Array(len);
  let off = 0;
  for (const a of list) {
    out.set(a, off);
    off += a.length;
  }
  return out;
}

export async function buildVegetation(
  texLib: TextureLibrary,
  resourceNodes: ResourceNode[],
  pool: WorldWorkerPool,
): Promise<VegetationRig> {
  // The seed and density belong to a logical batch, independent of the physical pool size.
  const jobs: Promise<FloraBatchResult>[] = [];
  for (let batch = 0; batch < WORLD_BATCH_COUNT; batch++) {
    jobs.push(
      pool.dispatch<FloraBatchResult>({
        kind: 'floraBatch',
        seed: 90421 + batch * 7919,
        bambooTarget: Math.ceil(3200 / WORLD_BATCH_COUNT),
        treeTarget: Math.ceil(380 / WORLD_BATCH_COUNT),
        grassTarget: Math.ceil(3800 / WORLD_BATCH_COUNT),
        fernTarget: Math.ceil(960 / WORLD_BATCH_COUNT),
        rockTarget: Math.ceil(220 / WORLD_BATCH_COUNT),
        streamRockTarget: Math.ceil(140 / WORLD_BATCH_COUNT),
      }),
    );
  }

  const [bark, batches] = await Promise.all([texLib.loadPbr('japanese_zelkova_bark'), Promise.all(jobs)]);

  const bambooData = concatArrays(batches.map((b) => b.bamboo));
  const treeData = concatArrays(batches.map((b) => b.trees));
  const grassData = concatArrays(batches.map((b) => b.grass));
  const fernData = concatArrays(batches.map((b) => b.ferns));
  const rockData = concatArrays(batches.map((b) => b.rocks));

  const group = new THREE.Group();
  const windUniforms = { uTime: { value: 0 }, uWind: { value: 1.0 } };
  const dummy = new THREE.Object3D();
  const color = new THREE.Color();

  // ------------------------------------------------------------------ 1. Clustered Bamboo Sea (3,200 culms)
  const { map: culmMap, normalMap: culmNorm } = paintBambooCulm(texLib);
  const culmGeo = new THREE.CylinderGeometry(0.052, 0.115, 13.0, 7, 4, false);
  culmGeo.translate(0, 6.5, 0);
  const cp = culmGeo.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < cp.count; i++) {
    const t = cp.getY(i) / 13.0;
    cp.setX(i, cp.getX(i) + t * t * 0.72);
  }
  culmGeo.computeVertexNormals();

  const culmMat = new THREE.MeshStandardMaterial({
    map: culmMap,
    normalMap: culmNorm,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughness: 0.42,
    metalness: 0.02,
  });
  injectWind(culmMat, windUniforms, 0.74, 13.0);

  const sprayTex = bambooLeafSpray(texLib);
  const canopyPlanes: THREE.BufferGeometry[] = [];
  const leafSpecs: [number, number, number][] = [
    [0.0, 4.4, 2.2],
    [1.3, 5.5, 2.5],
    [2.6, 6.7, 2.9],
    [0.5, 7.9, 3.2],
    [1.8, 9.2, 3.5],
    [3.0, 10.4, 3.4],
    [0.8, 11.5, 3.1],
    [2.2, 12.4, 2.8],
  ];
  for (let i = 0; i < leafSpecs.length; i++) {
    const [ang, hY, sz] = leafSpecs[i];
    const p = new THREE.PlaneGeometry(sz, sz * 0.86);
    p.rotateX((i % 2 === 0 ? 1 : -1) * 0.36);
    p.rotateY(ang);
    const archX = Math.pow(hY / 13.0, 2) * 0.72;
    p.translate(archX + Math.cos(ang) * 0.5, hY, Math.sin(ang) * 0.5);
    canopyPlanes.push(p);
  }
  const bambooCanopyGeo = mergeSimple(canopyPlanes);
  shadeByHeight(bambooCanopyGeo, 4.0, 12.0, 0.66);
  const bambooCanopyMat = new THREE.MeshStandardMaterial({
    map: sprayTex,
    alphaTest: 0.4,
    side: THREE.DoubleSide,
    roughness: 0.7,
    metalness: 0,
    vertexColors: true,
  });
  injectWind(bambooCanopyMat, windUniforms, 0.84, 13.0, 1.15);
  const canopyShadow = leafShadowMaterial(sprayTex, 0.4, 0.56, windUniforms, 0.84, 13.0);

  const bCount = Math.floor(bambooData.length / 11);
  const leafColor = new THREE.Color();

  // Spatial 44 m tiles: the frustum (and the 104 m shadow frustum) culls whole groves at a time instead of
  // forcing every one of the 3,200 culms through the shadow, normal and colour passes on every frame.
  const tileSize = 44;
  const tiles = new Map<string, number[]>();
  for (let i = 0; i < bCount; i++) {
    const k = i * 11;
    const key = `${Math.floor(bambooData[k] / tileSize)}:${Math.floor(bambooData[k + 2] / tileSize)}`;
    let list = tiles.get(key);
    if (!list) {
      list = [];
      tiles.set(key, list);
    }
    list.push(i);
  }
  for (const list of tiles.values()) {
    const culmInst = new THREE.InstancedMesh(culmGeo, culmMat, list.length);
    const bLeafInst = new THREE.InstancedMesh(bambooCanopyGeo, bambooCanopyMat, list.length);
    culmInst.castShadow = true;
    culmInst.receiveShadow = true;
    bLeafInst.castShadow = true;
    bLeafInst.customDepthMaterial = canopyShadow;
    bLeafInst.receiveShadow = true;
    list.forEach((i, j) => {
      const k = i * 11;
      dummy.position.set(bambooData[k], bambooData[k + 1], bambooData[k + 2]);
      dummy.scale.set(bambooData[k + 3], bambooData[k + 4], bambooData[k + 3]);
      dummy.rotation.set(bambooData[k + 6], bambooData[k + 5], bambooData[k + 7]);
      dummy.updateMatrix();
      culmInst.setMatrixAt(j, dummy.matrix);
      bLeafInst.setMatrixAt(j, dummy.matrix);
      // Culm tint spans deep young green to sun-cured yellow-olive; foliage stays fresh yellow-green
      color.setHSL(bambooData[k + 8], bambooData[k + 9], bambooData[k + 10]);
      culmInst.setColorAt(j, color);
      // Foliage is a near-white variation over the leaf map; leaves deep inside a grove sit in their neighbours' shade
      leafColor.setHSL(bambooData[k + 8], 0.22, THREE.MathUtils.clamp(bambooData[k + 10] * 1.12, 0.78, 1.0));
      leafColor.multiplyScalar(0.76 + 0.24 * (1 - bambooDensity(bambooData[k], bambooData[k + 2])));
      bLeafInst.setColorAt(j, leafColor);
    });
    culmInst.instanceMatrix.needsUpdate = true;
    bLeafInst.instanceMatrix.needsUpdate = true;
    if (culmInst.instanceColor) culmInst.instanceColor.needsUpdate = true;
    if (bLeafInst.instanceColor) bLeafInst.instanceColor.needsUpdate = true;
    culmInst.layers.set(1);
    bLeafInst.layers.set(1);
    culmInst.computeBoundingSphere();
    bLeafInst.computeBoundingSphere();
    group.add(culmInst, bLeafInst);
  }

  // ------------------------------------------------------------------ 2. Broadleaf mountain trees (380)
  const trunkParts: THREE.BufferGeometry[] = [];
  const mainTrunk = new THREE.CylinderGeometry(0.18, 0.44, 6.4, 8, 4);
  mainTrunk.translate(0, 3.2, 0);
  trunkParts.push(mainTrunk);
  for (let k = 0; k < 4; k++) {
    const ang = (k / 4) * Math.PI * 2 + 0.35;
    const branch = new THREE.CylinderGeometry(0.075, 0.19, 3.9, 6);
    branch.translate(0, 1.95, 0);
    branch.rotateZ(0.56);
    branch.rotateY(ang);
    branch.translate(0, 4.3 + (k % 2) * 0.55, 0);
    trunkParts.push(branch);
  }
  const treeTrunkGeo = mergeSimple(trunkParts);
  const trunkMat = new THREE.MeshStandardMaterial({
    map: bark.map,
    normalMap: bark.normalMap,
    roughnessMap: bark.roughnessMap,
    roughness: 0.92,
  });

  const broadTex = broadleafSpray(texLib);
  const crownParts: THREE.BufferGeometry[] = [];
  for (const [cx, cy, cz, sz] of [
    [0, 7.8, 0, 5.4],
    [1.9, 6.6, 0.9, 4.2],
    [-1.7, 6.9, 1.2, 4.2],
    [0.5, 6.8, -2.0, 4.1],
    [-1.2, 8.1, -0.8, 3.9],
  ]) {
    for (let k = 0; k < 2; k++) {
      const p = new THREE.PlaneGeometry(sz, sz * 0.86);
      p.rotateY(k * Math.PI * 0.5 + cx * 0.5);
      p.rotateX((k === 0 ? 1 : -1) * 0.25);
      p.translate(cx, cy, cz);
      crownParts.push(p);
    }
  }
  const treeCrownGeo = mergeSimple(crownParts);
  shadeByHeight(treeCrownGeo, 5.2, 9.6, 0.68);
  const crownMat = new THREE.MeshStandardMaterial({
    map: broadTex,
    alphaTest: 0.38,
    side: THREE.DoubleSide,
    roughness: 0.8,
    vertexColors: true,
  });
  injectWind(crownMat, windUniforms, 0.34, 9.0, 1.0);
  const crownShadow = leafShadowMaterial(broadTex, 0.38, 0.5, windUniforms, 0.34, 9.0);

  const tCount = Math.floor(treeData.length / 11);
  const trunkInst = new THREE.InstancedMesh(treeTrunkGeo, trunkMat, tCount);
  const crownInst = new THREE.InstancedMesh(treeCrownGeo, crownMat, tCount);
  trunkInst.castShadow = true;
  trunkInst.receiveShadow = true;
  crownInst.castShadow = true;
  crownInst.customDepthMaterial = crownShadow;
  crownInst.receiveShadow = true;
  crownInst.layers.set(1);
  for (let i = 0; i < tCount; i++) {
    const k = i * 11;
    dummy.position.set(treeData[k], treeData[k + 1], treeData[k + 2]);
    dummy.scale.setScalar(treeData[k + 3]);
    dummy.rotation.set(0, treeData[k + 5], 0);
    dummy.updateMatrix();
    trunkInst.setMatrixAt(i, dummy.matrix);
    crownInst.setMatrixAt(i, dummy.matrix);
    color.setHSL(treeData[k + 8], treeData[k + 9], treeData[k + 10]);
    crownInst.setColorAt(i, color);
  }
  trunkInst.instanceMatrix.needsUpdate = true;
  crownInst.instanceMatrix.needsUpdate = true;
  if (crownInst.instanceColor) crownInst.instanceColor.needsUpdate = true;
  group.add(trunkInst, crownInst);

  // ------------------------------------------------------------------ 3. Dense Undergrowth Grass (3,800)
  const grassTex = grassTuft(texLib);
  const g1 = new THREE.PlaneGeometry(1.18, 0.86);
  g1.translate(0, 0.4, 0);
  const g2 = g1.clone();
  g2.rotateY(Math.PI / 3);
  const g3 = g1.clone();
  g3.rotateY((Math.PI * 2) / 3);
  const grassGeo = mergeSimple([g1, g2, g3]);
  const grassMat = new THREE.MeshStandardMaterial({
    map: grassTex,
    alphaTest: 0.34,
    side: THREE.DoubleSide,
    roughness: 0.86,
  });
  injectWind(grassMat, windUniforms, 0.14, 0.88, 0.95);
  const grassFieldAsset: GrassFieldAsset = { geometry: grassGeo, material: grassMat };

  const gCount = Math.floor(grassData.length / 11);
  const grassInst = new THREE.InstancedMesh(grassGeo, grassMat, gCount);
  grassInst.receiveShadow = true;
  grassInst.layers.set(1);
  // Thin the already seeded batch, not the worker RNG stream for later species.
  let placed = 0;
  for (let i = 0; i < gCount; i++) {
    const k = i * 11;
    if (academyGrassAt(grassData[k], grassData[k + 2]) < 0.72) continue;
    if (underSunMat(grassData[k], grassData[k + 2])) continue;
    if (suppressWineGround(grassData[k], grassData[k + 1], grassData[k + 2])) continue;
    dummy.position.set(grassData[k], grassData[k + 1], grassData[k + 2]);
    dummy.scale.setScalar(grassData[k + 3]);
    dummy.rotation.set(0, grassData[k + 5], 0);
    if (hunterGrowth(dummy.position.x, dummy.position.z) < 0.72) continue;
    dummy.updateMatrix();
    grassInst.setMatrixAt(placed, dummy.matrix);
    color.setHSL(grassData[k + 8], grassData[k + 9], grassData[k + 10]);
    grassInst.setColorAt(placed++, color);
  }
  grassInst.count = placed;
  grassInst.instanceMatrix.needsUpdate = true;
  if (grassInst.instanceColor) grassInst.instanceColor.needsUpdate = true;
  group.add(grassInst);

  // ------------------------------------------------------------------ 4. True 3D Arched Mountain Ferns (960)
  const fernGeo = makeFernGeometry();
  const fernTex = fernFrond(texLib);
  const fernMat = new THREE.MeshStandardMaterial({
    map: fernTex,
    alphaTest: 0.36,
    roughness: 0.74,
    metalness: 0.02,
    side: THREE.DoubleSide,
  });
  injectWind(fernMat, windUniforms, 0.11, 0.7, 1.0);

  const fCount = Math.floor(fernData.length / 11);
  const fernInst = new THREE.InstancedMesh(fernGeo, fernMat, fCount);
  fernInst.castShadow = true;
  fernInst.customDepthMaterial = leafShadowMaterial(fernTex, 0.36, 0.7, windUniforms, 0.11, 0.7);
  fernInst.receiveShadow = true;
  fernInst.layers.set(1);
  let fPlaced = 0;
  for (let i = 0; i < fCount; i++) {
    const k = i * 11;
    if (suppressWineGround(fernData[k], fernData[k + 1], fernData[k + 2])) continue;
    dummy.position.set(fernData[k], fernData[k + 1], fernData[k + 2]);
    dummy.scale.setScalar(fernData[k + 3]);
    dummy.rotation.set(0, fernData[k + 5], 0);
    dummy.updateMatrix();
    fernInst.setMatrixAt(fPlaced, dummy.matrix);
    color.setHSL(fernData[k + 8], fernData[k + 9], fernData[k + 10]);
    fernInst.setColorAt(fPlaced++, color);
  }
  fernInst.count = fPlaced;
  fernInst.instanceMatrix.needsUpdate = true;
  if (fernInst.instanceColor) fernInst.instanceColor.needsUpdate = true;
  group.add(fernInst);

  // ------------------------------------------------------------------ 5. Moon Orchids at resource nodes
  const orchidTex = moonOrchid(texLib);
  const o1 = new THREE.PlaneGeometry(0.95, 0.95);
  o1.translate(0, 0.45, 0);
  const o2 = o1.clone();
  o2.rotateY(Math.PI * 0.5);
  const orchidGeo = mergeSimple([o1, o2]);
  const orchidMat = new THREE.MeshStandardMaterial({
    map: orchidTex,
    alphaTest: 0.35,
    side: THREE.DoubleSide,
    roughness: 0.58,
    emissive: new THREE.Color(0x223e56),
    emissiveIntensity: 0.4,
  });
  const rng = new Rng(54321);
  const orchidCoords: [number, number, number][] = [];
  for (const node of resourceNodes) {
    if (node.itemId === 'moon_orchid_petal' || node.itemId === 'moonflower_bud' || node.itemId === 'fine_moon_orchid') {
      for (let k = 0; k < 8; k++) {
        const a = rng.range(0, Math.PI * 2);
        const r = rng.range(0.4, 3.4);
        const ox = node.x + Math.cos(a) * r;
        const oz = node.z + Math.sin(a) * r;
        orchidCoords.push([ox, heightAt(ox, oz), oz]);
      }
    }
  }
  if (orchidCoords.length > 0) {
    const oInst = new THREE.InstancedMesh(orchidGeo, orchidMat, orchidCoords.length);
    orchidCoords.forEach(([x, y, z], i) => {
      dummy.position.set(x, y - 0.04, z);
      dummy.rotation.set(0, rng.range(0, Math.PI * 2), 0);
      dummy.scale.setScalar(rng.range(0.85, 1.38));
      dummy.updateMatrix();
      oInst.setMatrixAt(i, dummy.matrix);
    });
    oInst.instanceMatrix.needsUpdate = true;
    group.add(oInst);
  }

  // ------------------------------------------------------------------ 6. Karst Boulders & Stream Cobblestones
  // Scattered boulders: faceted limestone masses with world-axis projected rock maps (see rock.ts)
  const rCount = Math.floor(rockData.length / 9);
  const rockGeo = makeRockGeometry(1.0, 5, { detail: rCount > 350 ? 1 : 2, facets: 10, lobes: 0.2, bedding: 0.06 });
  rockGeo.scale(1, 0.78, 1);
  rockGeo.computeVertexNormals();
  const rockMat = makeRockMaterial(texLib, 'mossy_rock', { color: 0xa3aba0, roughness: 0.9 }, { metresPerTile: 2.4 });

  const rockInst = new THREE.InstancedMesh(rockGeo, rockMat, rCount);
  rockInst.castShadow = true;
  rockInst.receiveShadow = true;
  for (let i = 0; i < rCount; i++) {
    const k = i * 9;
    dummy.position.set(rockData[k], rockData[k + 1], rockData[k + 2]);
    dummy.scale.set(rockData[k + 3], rockData[k + 4], rockData[k + 5]);
    dummy.rotation.set(rockData[k + 6], rockData[k + 7], rockData[k + 8]);
    dummy.updateMatrix();
    rockInst.setMatrixAt(i, dummy.matrix);
  }
  rockInst.instanceMatrix.needsUpdate = true;
  group.add(rockInst);

  return {
    group,
    grassFieldAsset,
    update: (dt: number, windStrength: number) => {
      windUniforms.uTime.value += dt;
      windUniforms.uWind.value = windStrength;
    },
  };
}
