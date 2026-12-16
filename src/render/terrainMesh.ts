// src/render/terrainMesh.ts
// High-resolution 400×270 (108,000-vertex) Qingmao Mountain PBR splat terrain baked in parallel across
// multi-core CPU Web Workers, with triplanar cliff rock, rich damp mossy bamboo-forest humus, and an
// animated bamboo-canopy dappled sunlight shader that makes the mountain floor breathe with wind.

import * as THREE from 'three';
import { underSunMat } from './dryingYard';
import { seatSpringBed } from './springBed';
import { ACADEMY } from './academy';
import { academyApronGLSL, academyGrassAt } from './academyYard';
import { WORLD, fbm, heightAt, LANDMARKS } from '../engine/terrain';
import { bambooLitter, type TextureLibrary } from './textures';
import { hunterGrowth, hunterSoil } from './hunterTrail';
import { WORLD_BATCH_COUNT, type TerrainStripeResult, type WorldWorkerPool } from './workerPool';

export interface TerrainRig {
  group: THREE.Group;
  terrain: THREE.Mesh;
  /** How much grass the baked splat map grows at a world position (0..1) */
  grassAt: (x: number, z: number) => number;
  update: (dt: number, lampMix: number) => void;
}

export async function buildTerrain(texLib: TextureLibrary, pool: WorldWorkerPool): Promise<TerrainRig> {
  const segX = 400;
  const segZ = 270;
  const cols = segX + 1;
  const rows = segZ + 1;
  const totalVerts = cols * rows;

  // Dispatch parallel terrain stripes across all CPU workers concurrently with CC0 texture loading!
  const stripeCount = WORLD_BATCH_COUNT;
  const stripeJobs: Promise<TerrainStripeResult>[] = [];
  for (let s = 0; s < stripeCount; s++) {
    const rowStart = Math.floor((s * rows) / stripeCount);
    const rowEnd = Math.floor(((s + 1) * rows) / stripeCount) - 1;
    stripeJobs.push(pool.dispatch<TerrainStripeResult>({ kind: 'terrainStripe', segX, segZ, rowStart, rowEnd }));
  }

  const [[humus, grass, mud, rock, stone], stripes] = await Promise.all([
    Promise.all([
      texLib.loadPbr('forest_ground_04'),
      texLib.loadPbr('leafy_grass'),
      texLib.loadPbr('mud_forest'),
      texLib.loadPbr('mossy_rock'),
      texLib.loadPbr('stone_pathway'),
    ]),
    Promise.all(stripeJobs),
  ]);

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const splats = new Float32Array(totalVerts * 4);
  const extra = new Float32Array(totalVerts * 2);
  const uvs = new Float32Array(totalVerts * 2);

  for (const st of stripes) {
    const offsetVert = st.rowStart * cols;
    positions.set(st.positions, offsetVert * 3);
    normals.set(st.normals, offsetVert * 3);
    splats.set(st.splats, offsetVert * 4);
    extra.set(st.extra, offsetVert * 2);
  }
  for (let iz = 0; iz < rows; iz++) {
    const v = iz / segZ;
    for (let ix = 0; ix < cols; ix++) {
      const idx = iz * cols + ix;
      uvs[idx * 2] = ix / segX;
      uvs[idx * 2 + 1] = v;
      hunterSoil(splats, idx * 4, positions[idx * 3], positions[idx * 3 + 2]);
      // Damp packed soil in the joints. Fade to the existing splat on the verge.
      const growth = academyGrassAt(positions[idx * 3], positions[idx * 3 + 2]);
      if (growth < 1) {
        const k = idx * 4;
        splats[k] *= growth;
        splats[k + 1] = THREE.MathUtils.lerp(0.56, splats[k + 1], growth);
        splats[k + 2] = THREE.MathUtils.lerp(0.31, splats[k + 2], growth);
        splats[k + 3] *= growth;
      }
    }
  }

  const indices = new Uint32Array(segX * segZ * 6);
  let p = 0;
  for (let iz = 0; iz < segZ; iz++) {
    for (let ix = 0; ix < segX; ix++) {
      const a = iz * cols + ix;
      const b = a + 1;
      const c = a + cols;
      const d = c + 1;
      indices[p++] = a;
      indices[p++] = c;
      indices[p++] = b;
      indices[p++] = b;
      indices[p++] = c;
      indices[p++] = d;
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setAttribute('aSplat', new THREE.BufferAttribute(splats, 4));
  geo.setAttribute('aExtra', new THREE.BufferAttribute(extra, 2));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  const sp = LANDMARKS.springAltar;
  seatSpringBed(geo, sp.x, heightAt(sp.x, sp.z), sp.z);
  geo.computeBoundingSphere();

  // Nearest-vertex lookup into the baked splat map: what actually grows at a world position. The grid is square
  // in vertices but not in metres (500 m across 400 columns, 330 m down 270 rows), so each axis keeps its own step.
  const stepX = (WORLD.maxX - WORLD.minX) / segX;
  const stepZ = (WORLD.maxZ - WORLD.minZ) / segZ;
  const grassAt = (x: number, z: number): number => {
    const ix = Math.round((x - WORLD.minX) / stepX);
    const iz = Math.round((z - WORLD.minZ) / stepZ);
    if (ix < 0 || iz < 0 || ix >= cols || iz >= rows) return 0;
    if (underSunMat(x, z)) return 0;
    // The nearest sample is over a metre wide; also check the actual tuft centre.
    return Math.min(splats[(iz * cols + ix) * 4], academyGrassAt(x, z));
  };

  const uTime = { value: 0 };
  // x gates the whole school receiver (including its clay); y follows the
  // lanterns' existing solar schedule, zero in daylight. No actor uniform.
  const uApron = { value: new THREE.Vector2(1, 0) };

  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.92,
    metalness: 0.0,
  });

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = uTime;
    shader.uniforms.uAcademyApron = uApron;
    shader.uniforms.uAcademy = { value: new THREE.Vector4(LANDMARKS.academy.x, LANDMARKS.academy.z,
      Math.cos(ACADEMY.rotation), Math.sin(ACADEMY.rotation)) };
    shader.uniforms.uDeck = { value: new THREE.Vector3((ACADEMY.width + 1.5) / 2, (ACADEMY.depth + 1.9) / 2, ACADEMY.stairRun) };
    shader.uniforms.uMapHumus = { value: humus.map };
    shader.uniforms.uMapGrass = { value: grass.map };
    shader.uniforms.uMapMud = { value: mud.map };
    shader.uniforms.uMapStone = { value: stone.map };
    shader.uniforms.uMapRock = { value: rock.map };

    shader.uniforms.uNormHumus = { value: humus.normalMap };
    shader.uniforms.uNormGrass = { value: grass.normalMap };
    shader.uniforms.uNormRock = { value: rock.normalMap };
    shader.uniforms.uNormStone = { value: stone.normalMap };

    shader.uniforms.uRoughHumus = { value: humus.roughnessMap };
    shader.uniforms.uRoughRock = { value: rock.roughnessMap };
    shader.uniforms.uMapLitter = { value: bambooLitter(texLib) };

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute vec4 aSplat;
        attribute vec2 aExtra;
        varying vec4 vSplat;
        varying vec2 vExtra;
        varying vec3 vTerrainWorldPos;
        varying vec3 vTerrainWorldNormal;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vSplat = aSplat;
        vExtra = aExtra;
        vTerrainWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vTerrainWorldNormal = normalize(mat3(modelMatrix) * objectNormal);`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTime;
        uniform vec4 uAcademy;
        uniform vec3 uDeck;
        uniform vec2 uAcademyApron;
        ${academyApronGLSL}
        uniform sampler2D uMapHumus;
        uniform sampler2D uMapGrass;
        uniform sampler2D uMapMud;
        uniform sampler2D uMapStone;
        uniform sampler2D uMapRock;
        uniform sampler2D uNormHumus;
        uniform sampler2D uNormGrass;
        uniform sampler2D uNormRock;
        uniform sampler2D uNormStone;
        uniform sampler2D uRoughHumus;
        uniform sampler2D uRoughRock;
        uniform sampler2D uMapLitter;
        varying vec4 vSplat;
        varying vec2 vExtra;
        varying vec3 vTerrainWorldPos;
        varying vec3 vTerrainWorldNormal;

        vec3 triplanarTex(sampler2D tex, vec3 p, vec3 n, float scale) {
          vec3 blend = pow(max(abs(n), vec3(0.0001)), vec3(3.0));
          blend /= max(blend.x + blend.y + blend.z, 0.0001);
          vec3 xP = texture2D(tex, p.zy * scale).rgb;
          vec3 yP = texture2D(tex, p.xz * scale).rgb;
          vec3 zP = texture2D(tex, p.xy * scale).rgb;
          return xP * blend.x + yP * blend.y + zP * blend.z;
        }
        float terrainHash(vec2 p) {
          return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
        }
        float terrainMacro(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(terrainHash(i), terrainHash(i + vec2(1.0, 0.0)), u.x),
            mix(terrainHash(i + vec2(0.0, 1.0)), terrainHash(i + vec2(1.0, 1.0)), u.x),
            u.y
          );
        }`,
      )
      .replace(
        '#include <map_fragment>',
        `vec2 uvW = vTerrainWorldPos.xz;
        float wGrass = vSplat.x;
        float wMud   = vSplat.y;
        float wStone = vSplat.z;
        float wRock  = vSplat.w;
        float wHumus = max(0.0, 1.0 - (wGrass + wMud + wStone + wRock));
        float wet = vExtra.x;
        float bambooShade = vExtra.y;

        // Dual-scale sampling kills tiling across the 500m valley
        vec3 cHumus = mix(texture2D(uMapHumus, uvW * 0.14).rgb, texture2D(uMapHumus, uvW * 0.045 + vec2(0.37, 0.71)).rgb, 0.45);
        vec3 cGrass = mix(texture2D(uMapGrass, uvW * 0.13).rgb, texture2D(uMapGrass, uvW * 0.04 + vec2(0.51, 0.19)).rgb, 0.45);
        vec3 cMud   = texture2D(uMapMud, uvW * 0.15).rgb;
        vec3 cStone = texture2D(uMapStone, uvW * 0.19).rgb;
        vec3 cRock  = triplanarTex(uMapRock, vTerrainWorldPos, vTerrainWorldNormal, 0.12);

        // Deep Southern-mountain damp palette. Grass is not one green: damp shade, fresh growth and sun-cured
        // yellow lie in broad drifts across the valley.
        float hueN = terrainMacro(uvW * 0.017 + 3.7) * 0.62 + terrainMacro(uvW * 0.061 + 9.1) * 0.38;
        cGrass *= mix(mix(vec3(0.26, 0.42, 0.26), vec3(0.37, 0.51, 0.27), smoothstep(0.18, 0.54, hueN)), vec3(0.50, 0.50, 0.24), smoothstep(0.56, 0.9, hueN));
        cHumus *= vec3(0.30, 0.36, 0.23);
        cMud   *= vec3(0.30, 0.28, 0.23);
        cStone *= vec3(0.68, 0.68, 0.63);
        cRock  *= vec3(0.56, 0.60, 0.55);

        vec3 albedo = cHumus * wHumus + cGrass * wGrass + cMud * wMud + cStone * wStone + cRock * wRock;

        // Fine grain the big tiles cannot carry: two high-frequency octaves of the ground maps, read as light and
        // shade so they break up the surface underfoot without introducing a new colour
        float fineA = texture2D(uMapHumus, uvW * 0.74).g;
        float fineB = texture2D(uMapGrass, uvW * 2.3 + vec2(0.31, 0.67)).g;
        albedo *= mix(0.8 + 0.42 * (fineA * 0.6 + fineB * 0.4), 1.0, wStone * 0.6);

        // Rich mottled forest-floor moss patches
        float macro = terrainMacro(uvW * 0.025) * 0.6 + terrainMacro(uvW * 0.08) * 0.4;
        albedo = mix(albedo * 0.76, albedo * vec3(0.88, 1.06, 0.82), macro * (1.0 - wStone));

        // Fallen dry bamboo-leaf litter carpeting the floor of dense groves (broken by mossy patches)
        vec3 cLitter = mix(texture2D(uMapLitter, uvW * 0.23).rgb, texture2D(uMapLitter, uvW * 0.061 + vec2(0.41, 0.17)).rgb, 0.42);
        cLitter *= vec3(0.56, 0.52, 0.44);
        float litterMask = smoothstep(0.22, 0.62, bambooShade) * (1.0 - wStone) * (1.0 - wMud) * (1.0 - wRock);
        litterMask *= smoothstep(0.2, 0.7, terrainMacro(uvW * 0.045 + 7.3) * 0.62 + terrainMacro(uvW * 0.17 + 2.9) * 0.38);
        albedo = mix(albedo, cLitter, litterMask * 0.9);

        // Swaying dappled sunlight filtering through overhead bamboo canopy
        vec2 swayUv = uvW * 0.22 + vec2(sin(uTime * 0.85 + uvW.y * 0.06) * 0.32, cos(uTime * 0.72 + uvW.x * 0.06) * 0.24);
        float dapple = smoothstep(0.34, 0.78, terrainMacro(swayUv) * 0.65 + terrainMacro(swayUv * 2.1) * 0.35);
        albedo *= mix(1.0, 0.56 + dapple * 0.52, bambooShade * 0.85);

        // Raised timber blocks grass under the school. Eave runoff wets a narrow strip, while
        // the worn approach joins the path at the stair foot. Reuse existing PBR reads; no decal.
        vec2 rel = uvW - uAcademy.xy;
        float schoolWear = 0.0;
        vec3 apronBounce = vec3(0.0);
        if (dot(rel, rel) < 144.0) {
          vec2 yard = mat2(uAcademy.z, uAcademy.w, -uAcademy.w, uAcademy.z) * rel;
          vec2 edge = abs(yard) - uDeck.xy;
          float footprint = max(edge.x, edge.y);
          float grain = (fineA - 0.25) * 0.48 + (fineB - 0.25) * 0.35;
          float shade = 1.0 - smoothstep(-0.42, 0.46, footprint + grain);
          float runoff = terrainMacro(uvW * 0.92);
          float drip = (1.0 - smoothstep(0.03, 0.45, abs(footprint - 0.69 + grain + runoff * 0.13)))
            * smoothstep(0.19, 0.87, runoff);
          vec2 track = yard - vec2(0.0, uDeck.y + uDeck.z);
          schoolWear = 1.0 - smoothstep(0.74, 1.48, length(track * vec2(1.0, 0.44)) + grain);
          albedo = mix(albedo, cMud * 0.66, shade * 0.88);
          albedo = mix(albedo, mix(cMud, cStone, 0.64) * 0.81, schoolWear * 0.90);
          wet = max(wet, (0.34 * drip + 0.19 * shade) * (1.0 - schoolWear));
          if (uAcademyApron.x > 0.5) {
            apronBounce = guApron(yard, uDeck, uAcademyApron.y, grain, runoff, cMud, cRock, albedo, wet);
          }
        }

        // Darkened damp stone/mud edge near the stream
        albedo *= mix(1.0, 0.42, wet * 0.92);
        diffuseColor.rgb *= albedo;`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `float roughnessFactor = roughness;
        float rHumus = texture2D(uRoughHumus, vTerrainWorldPos.xz * 0.14).g;
        float rRock  = triplanarTex(uRoughRock, vTerrainWorldPos, vTerrainWorldNormal, 0.12).g;
        roughnessFactor = clamp(mix(rHumus, rRock, vSplat.w) * 0.4 + 0.66, 0.68, 0.98);
        roughnessFactor = mix(roughnessFactor, 0.66, schoolWear);
        roughnessFactor = mix(roughnessFactor, 0.2, wet * 0.85);`,
      )
      .replace(
        '#include <lights_fragment_maps>',
        `#include <lights_fragment_maps>
        #ifdef RE_IndirectDiffuse
          irradiance += apronBounce;
        #endif`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `vec2 uvN = vTerrainWorldPos.xz;
        vec3 nH = texture2D(uNormHumus, uvN * 0.14).xyz * 2.0 - 1.0;
        vec3 nG = texture2D(uNormGrass, uvN * 0.13).xyz * 2.0 - 1.0;
        vec3 nS = texture2D(uNormStone, uvN * 0.19).xyz * 2.0 - 1.0;
        vec3 nR = texture2D(uNormRock, uvN * 0.12).xyz * 2.0 - 1.0;
        vec3 nMix = normalize(nH * max(0.05, 1.0 - vSplat.x - vSplat.z - vSplat.w) + nG * vSplat.x + nS * vSplat.z + nR * vSplat.w);
        nMix = mix(nMix, nS, schoolWear * 0.64);
        // Two finer octaves — about a metre, then a few decimetres — the last faded out with distance so far ground
        // does not shimmer
        vec3 nMid = texture2D(uNormGrass, uvN * 0.72 + vec2(0.19, 0.43)).xyz * 2.0 - 1.0;
        vec3 nFine = texture2D(uNormHumus, uvN * 2.4 + vec2(0.57, 0.11)).xyz * 2.0 - 1.0;
        float detailFade = 1.0 - smoothstep(14.0, 46.0, length(vViewPosition));
        nMix = normalize(nMix + nMid * (0.5 * (1.0 - wStone)) + nFine * (0.42 * detailFade * (1.0 - wStone)));
        vec3 tWorld = normalize(vec3(1.0, 0.0, 0.0) - vTerrainWorldNormal * vTerrainWorldNormal.x);
        vec3 bWorld = normalize(cross(vTerrainWorldNormal, tWorld));
        vec3 wPerturb = normalize(vTerrainWorldNormal + (tWorld * nMix.x + bWorld * nMix.y) * 0.68);
        normal = normalize((viewMatrix * vec4(wPerturb, 0.0)).xyz);`,
      );
  };

  const terrain = new THREE.Mesh(geo, mat);
  terrain.receiveShadow = true;
  terrain.castShadow = false;

  const group = new THREE.Group();
  group.add(terrain);
  group.add(buildDistantPeaks());

  return {
    group,
    terrain,
    grassAt: (x, z) => Math.min(grassAt(x, z), hunterGrowth(x, z)),
    update: (dt: number, lampMix: number) => {
      uTime.value += dt;
      uApron.value.y = Number.isFinite(lampMix) ? THREE.MathUtils.clamp(lampMix, 0, 1) : 0;
    },
  };
}

function buildDistantPeaks(): THREE.Group {
  const g = new THREE.Group();
  const layers = [
    { radius: 335, height: 128, base: -28, color: 0x324644, seed: 1.7, segs: 112 },
    { radius: 485, height: 210, base: -42, color: 0x455a5b, seed: 7.3, segs: 112 },
  ];
  for (const l of layers) {
    const geo = new THREE.CylinderGeometry(l.radius, l.radius * 1.06, 1, l.segs, 5, true);
    const pos = geo.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      const ang = Math.atan2(z, x);
      const ridge =
        (fbm(Math.cos(ang) * 2.6 + l.seed, Math.sin(ang) * 2.6 + l.seed, 4) * 0.5 + 0.5) * l.height +
        Math.sin(ang * 5 + l.seed) * 18;
      const southDip = z > 0 ? 1 - 0.52 * Math.pow(Math.max(0, z / l.radius), 1.5) : 1.0;
      const topY = l.base + (30 + ridge) * southDip;
      const t = y + 0.5;
      pos.setY(i, l.base + (topY - l.base) * t);
    }
    geo.computeVertexNormals();
    const mat = new THREE.MeshStandardMaterial({
      color: l.color,
      roughness: 0.96,
      metalness: 0,
      side: THREE.BackSide,
    });
    g.add(new THREE.Mesh(geo, mat));
  }
  return g;
}
