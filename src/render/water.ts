// src/render/water.ts
// Physically shaded mountain water for Qingmao Mountain:
//   - Stream: Fresnel-weighted reflection (dark enclosing bamboo canopy on grazing rays, real sky gradient above),
//     an absorbing jade-teal body that lets the wet riverbed read through, sun-glitter specular and rapids foam
//   - Rear-mountain twin-veil waterfall: three scales of down-rushing streaks with whitewater plunge foam
//   - Subterranean Spirit Spring (灵泉): jade light emitted by submerged primeval-stone crystal clusters and
//     scattered through the rippling water, faceted quartz spires, stone lanterns and Hope Gu motes

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Rng } from '../engine/rng';
import { LANDMARKS, STREAM_POINTS, heightAt, streamSurfaceAt } from '../engine/terrain';
import { buildStoneLantern } from './architecture';
import { keyStoneFoot } from './springBed';
import { BAI_RIVER_BANK, BAI_RIVER_REACH, BAI_RIVER_REFLECTION } from './baiRiver';
import { createGlowPoints } from './glowPoints';
import { markOverlay } from './layers';
import { softSprite, waterNormal, type TextureLibrary } from './textures';

const WATER_VERT = /* glsl */ `
uniform float uTime;
varying vec2 vUv;
varying vec3 vWorldPos;
varying vec3 vNormalW;
void main() {
  vUv = uv;
  vec3 p = position;
  p.y += sin(uv.y * 32.0 - uTime * 3.4) * 0.032 + cos(uv.x * 11.0 + uTime * 2.2) * 0.02;
  vec4 wp = modelMatrix * vec4(p, 1.0);
  vWorldPos = wp.xyz;
  vNormalW = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const WATER_FRAG = /* glsl */ `
${BAI_RIVER_REFLECTION}
uniform sampler2D uNormalMap;
uniform float uTime;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uCanopy;
uniform vec3 uDeepColor;
uniform float uFlowSpeed;
uniform float uDay;

varying vec2 vUv;
varying vec3 vWorldPos;
varying vec3 vNormalW;

void main() {
  // Flow-aligned ripples at three scales: two fine sheets stretched along the current, and under them a slow
  // broad swell that keeps the surface from flattening out where the fine sheets blur with distance
  vec2 uv1 = vec2(vUv.x * 2.6, vUv.y * 38.0 - uTime * uFlowSpeed);
  vec2 uv2 = vec2(vUv.x * 4.4 + 0.35, vUv.y * 52.0 - uTime * (uFlowSpeed * 1.42));
  vec2 uv3 = vec2(vUv.x * 1.3 + 0.6, vUv.y * 9.0 - uTime * (uFlowSpeed * 0.55));
  vec3 n1 = texture2D(uNormalMap, uv1).xyz * 2.0 - 1.0;
  vec3 n2 = texture2D(uNormalMap, uv2).xyz * 2.0 - 1.0;
  vec3 n3 = texture2D(uNormalMap, uv3).xyz * 2.0 - 1.0;
  vec3 n = normalize(vec3((n1.x + n2.x) * 0.2 + n3.x * 0.1, 1.0, (n1.y + n2.y) * 0.2 + n3.y * 0.1));

  vec3 V = normalize(cameraPosition - vWorldPos);
  float NoV = max(dot(n, V), 0.0);
  float fresnel = 0.02 + 0.98 * pow(1.0 - NoV, 5.0);

  // Feathered edge transparency (no painted white ruler line along the banks!)
  float bankDist = min(vUv.x, 1.0 - vUv.x);
  float bankAlpha = smoothstep(0.0, 0.2, bankDist);
  float depthCenter = smoothstep(0.04, 0.45, bankDist);

  // Reflection: grazing rays bounce off the dark enclosing bamboo canopy; steeper rays find the sky
  vec3 R = reflect(-V, n);
  vec3 skyRefl = mix(uHorizon, uZenith, pow(clamp(R.y, 0.0, 1.0), 0.55));
  vec3 refl = mix(uCanopy, skyRefl, smoothstep(0.1, 0.7, R.y));

  // Absorbing jade-teal body: bright aqua over the shallow shoals, deep slate-jade in the channel
  vec3 waterBody = mix(uDeepColor * 2.4, uDeepColor, depthCenter);

  // Submerged emerald caustic web & broken whitewater near the waterfall head (vUv.y < 0.14)
  float caust = pow(max((n1.x * n2.y) * 0.5 + 0.5, 0.0001), 3.0);
  float rapids = smoothstep(0.16, 0.0, vUv.y) * smoothstep(0.35, 0.8, (n1.x + n2.x) * 0.5 + 0.5);
  // Threads of foam drifting with the current over the shoals
  float drift = texture2D(uNormalMap, vec2(vUv.x * 9.0 + 0.2, vUv.y * 60.0 - uTime * uFlowSpeed * 1.3)).g;
  float threads = smoothstep(0.6, 0.9, drift) * (1.0 - depthCenter) * 0.6;
  float brokenFoam = smoothstep(0.78, 0.95, n1.y * 0.6 + n2.x * 0.5 + 0.45) * 0.3 + rapids * 0.6 + threads;

  // Physically shaded: Fresnel-weighted reflection over the absorbing body, tight sun glitter, foam on top
  vec3 col = waterBody * (1.0 - fresnel * 0.6) + refl * fresnel;
  col += vec3(0.2, 0.42, 0.38) * caust * (1.0 - depthCenter * 0.5) * 0.34;
  vec3 H = normalize(normalize(uSunDir) + V);
  float NoH = max(dot(n, H), 0.0);
  col += uSunColor * (pow(NoH, 420.0) * 2.6 + pow(NoH, 64.0) * 0.16);
  // Only the open Bai reach gets the broken reflection. Keep the old foam
  // composition and transparency outside and inside it. Explicit derivatives
  // let the conditional sampler behave at the start/end of the reach.
  vec2 baiXZ = vWorldPos.xz;
  vec2 baiDx = dFdx(baiXZ), baiDy = dFdy(baiXZ);
  float baiAmount = baiReachMask(vUv.y, bankDist);
  if (baiAmount > 0.0) {
    vec3 bai = baiReflectRiver(baiXZ, baiDx, baiDy, V, uDay,
                              uZenith, uHorizon, uCanopy, uSunDir, uTime * (uFlowSpeed / 0.72));
    col = mix(col, bai, baiAmount);
  }
  col = mix(col, vec3(0.82, 0.88, 0.88) * mix(0.35, 1.0, uDay), clamp(brokenFoam, 0.0, 0.8));


  // Looking steeply down reveals the wet riverbed through thin water; a grazing view turns mirror-like
  float alpha = bankAlpha * clamp(0.3 + fresnel * 0.9 + depthCenter * 0.18 + brokenFoam * 0.25, 0.0, 0.95);
  gl_FragColor = vec4(col, alpha);
}
`;

const FALL_FRAG = /* glsl */ `
uniform sampler2D uNormalMap;
uniform float uTime;
uniform float uDay;
varying vec2 vUv;
varying vec3 vWorldPos;
void main() {
  // Three scales of down-rushing streaks: slow broad veil, mid sheet, fast bright threads
  vec2 uv1 = vec2(vUv.x * 3.2, vUv.y * 4.6 + uTime * 1.55);
  vec2 uv2 = vec2(vUv.x * 6.4 + 0.2, vUv.y * 9.2 + uTime * 2.35);
  vec2 uv3 = vec2(vUv.x * 13.0 + 0.6, vUv.y * 18.0 + uTime * 3.1);
  float s1 = texture2D(uNormalMap, uv1).r;
  float s2 = texture2D(uNormalMap, uv2).g;
  float s3 = texture2D(uNormalMap, uv3).r;
  float streak = s1 * 0.5 + s2 * 0.32 + s3 * 0.18;
  float sides = smoothstep(0.0, 0.2, vUv.x) * smoothstep(1.0, 0.8, vUv.x);
  float crest = smoothstep(0.9, 1.0, vUv.y) * 0.35;
  // The plunge: the sheet tears into rolling clumps of whitewater instead of turning into one white sheet,
  // and over its last few metres it thins out into the spray that hangs over the pool
  float clump = texture2D(uNormalMap, vec2(vUv.x * 5.0 + 0.4, vUv.y * 7.0 + uTime * 2.0)).g;
  float plunge = smoothstep(0.3, 0.02, vUv.y);
  float baseFoam = plunge * (0.2 + 0.8 * smoothstep(0.3, 0.72, clump * 0.62 + s2 * 0.38)) * smoothstep(0.0, 0.1, vUv.y);
  float whitewater = clamp(smoothstep(0.3, 0.78, streak) * 0.85 + baseFoam * 0.65 + crest, 0.0, 1.0);
  vec3 shade = mix(vec3(0.2, 0.32, 0.36), vec3(0.5, 0.64, 0.68), uDay);
  vec3 col = mix(shade, vec3(0.93, 0.97, 0.99) * mix(0.5, 1.0, uDay), whitewater);
  float alpha = sides * clamp(0.42 + whitewater * 0.5, 0.0, 0.92);
  // The veil's foot goes into the spray, so the curtain has no cut edge where it meets the pool
  alpha *= smoothstep(0.0, 0.09, vUv.y);
  gl_FragColor = vec4(col, alpha);
}
`;

const SPRING_FRAG = /* glsl */ `
uniform sampler2D uSpringSlopes;
uniform float uTime;
uniform vec4 uCrystals[10];
uniform vec3 uGlow;
uniform float uDay;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
/** Match the cave's shaft and the crystal emitters in world XZ: x, z, radius, strength. */
uniform vec4 uSunSpot;
uniform vec3 uSpringLampPosition;
uniform vec3 uSpringLampRadiance;
varying vec2 vUv;
varying vec3 vWorldPos;

vec3 safeUnit(vec3 v) {
  return v * inversesqrt(max(dot(v, v), 1e-8));
}

// Normalised microfacet lobe. A sub-pixel wave train spreads, rather than
// amplifies, a highlight. The half-vector changes as the visitor circles the pool.
float glint(vec3 n, vec3 V, vec3 toLight, float width2) {
  vec3 h = safeUnit(V + safeUnit(toLight));
  float nh = clamp(dot(n, h), 0.0, 1.0);
  float a = width2 / (width2 + 1.0 - nh * nh);
  return a * a;
}

void main() {
  float r = length(vUv - 0.5) * 2.0;
  vec2 p = vWorldPos.xz - uSpringLampPosition.xz;
  float footprint = max(length(dFdx(p)), length(dFdy(p)));
  float fine = 1.0 - smoothstep(0.011, 0.041, footprint);

  // Read only the RG *slopes* of the already-loaded basin stone normal.
  // Remove its small DC tilt before crossing the two current directions.
  // Work in metres, independently of the stone mesh's own UV scale. The
  // 2.4 m band keeps the wet grotto's fine grain; the larger filtered
  // band bends the crests so they never look like a sliding decal.
  vec2 w = vWorldPos.xz;
  const vec2 bias = vec2(1.044, 1.040);
  vec2 swell = texture2D(uSpringSlopes, w / 6.30 + fract(vec2(0.017, -0.009) * uTime), 1.5).rg * 2.0 - bias;
  vec2 q = w + 0.076 * swell;
  const mat2 turn = mat2(0.8, 0.6, -0.6, 0.8);
  vec2 a = texture2D(uSpringSlopes, q / 2.40 + fract(vec2(-0.009, 0.017) * uTime)).rg * 2.0 - bias;
  vec2 b = texture2D(uSpringSlopes, turn * q / 1.57 + fract(vec2(0.018, 0.012) * uTime)).rg * 2.0 - bias;
  swell *= 1.0 - smoothstep(0.035, 0.12, footprint);
  vec2 slope = swell * 0.21 + a * (0.80 * mix(0.25, 1.0, fine)) + (b * turn) * (0.51 * fine);
  vec3 n = normalize(vec3(slope.x, 1.0, slope.y));
  vec3 V = safeUnit(cameraPosition - vWorldPos);
  float NoV = clamp(dot(n, V), 0.0, 1.0);
  float fresnel = 0.02 + 0.98 * pow(1.0 - NoV, 5.0);
  if (r > 1.0) discard;

  // The crystal light fields and the shaft are still projected onto the original
  // water plane. Keep the refractive offset small relative to the prism feet.
  vec2 lp = vWorldPos.xz + n.xz * 0.42;
  float glow = 0.0;
  float facets = 0.0;
  float width2 = mix(0.038, 0.0144, fine);
  for (int i = 0; i < 10; i++) {
    vec2 d = lp - uCrystals[i].xy;
    glow += uCrystals[i].z * exp(-dot(d, d) / uCrystals[i].w);
    // A much softer echo of the prisms below their exposed faces. Their
    // existing light strengths are used as a proxy for the luminous height.
    vec2 offset = uCrystals[i].xy - vWorldPos.xz;
    vec3 prism = vec3(offset.x, uCrystals[i].z * 0.48, offset.y);
    facets += uCrystals[i].z * glint(n, V, prism, width2 + 0.008) / (1.0 + 0.8 * dot(offset, offset));
  }
  glow = 1.0 - exp(-glow);

  float caust = pow(clamp(0.5 + 1.65 * (slope.x - slope.y), 0.0, 1.0), 3.0);
  float spot = uSunSpot.w * (1.0 - smoothstep(uSunSpot.z * 0.7, uSunSpot.z * 1.15, length(lp - uSunSpot.xy)));

  // Keep the diffuse jade light beneath the surface. A dark trough must
  // survive between broken glints, rather than lifting the whole basin.
  vec3 col = uGlow * (0.024 + glow * 0.72 + caust * (0.026 + glow * 0.64));
  col = mix(col, vec3(0.008, 0.02, 0.019), fresnel * 0.78);
  col += uGlow * spot * (0.22 + caust * 1.05);
  vec3 Hv = safeUnit(vec3(0.0, 1.0, 0.0) + V);
  col += vec3(0.5, 0.72, 0.8) * pow(max(dot(n, Hv), 0.0), 260.0) * 0.55 * uDay;
  vec3 Hs = safeUnit(uSunDir + V);
  col += uSunColor * pow(max(dot(n, Hs), 0.0), 320.0) * 3.2 * spot;

  // The existing central jade emitter used to illuminate wet stone only.
  // Reflect it on the actual water, never on a camera-aligned quad.
  vec3 toLamp = uSpringLampPosition - vWorldPos;
  vec3 jade = mix(uSpringLampRadiance, vec3(uSpringLampRadiance.g), 0.095);
  float trail = 2.66 * glint(n, V, toLamp, width2) / (1.0 + 0.067 * dot(toLamp, toLamp));
  // Compress the reflected core only; retain dark troughs and narrow
  // highlights at the shoulders without changing scene exposure.
  trail *= inversesqrt(1.0 + 1.2 * trail * trail);
  col += vec3(0.006, 0.001, 0.0003);
  col += (jade * trail + uGlow * facets * 0.83) * (0.0144 / width2);

  float edgeFade = 1.0 - smoothstep(0.86, 1.0, r);
  float alpha = (0.62 + glow * 0.26) * edgeFade;
  gl_FragColor = vec4(col, alpha);
}
`;

/** Live sky/lighting state the water surfaces are shaded against. */
export interface WaterSkyState {
  sunDir: THREE.Vector3;
  sunColor: THREE.Color;
  zenith: THREE.Color;
  horizon: THREE.Color;
  canopy: THREE.Color;
  dayWeight: number;
  /** World x, z, radius and strength of the sun's patch on the spring (strength 0 when none falls) */
  sunSpot: THREE.Vector4;
}

const CRYSTAL_VERT = /* glsl */ `
attribute float aGlow;
varying float vGlow;
varying vec3 vLocal;
varying vec3 vNrm;
varying vec3 vWp;
void main() {
  vGlow = aGlow;
  vLocal = position;
  vNrm = normalize(mat3(modelMatrix) * normal);
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWp = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const CRYSTAL_FRAG = /* glsl */ `
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform float uSun;
uniform float uDay;
uniform vec3 uGlow;
uniform float uTime;
varying float vGlow;
varying vec3 vLocal;
varying vec3 vNrm;
varying vec3 vWp;

void main() {
  vec3 N = normalize(vNrm);
  if (!gl_FrontFacing) N = -N;
  vec3 V = normalize(cameraPosition - vWp);
  float rim = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 2.4);
  float height = clamp(vLocal.y / 1.5, 0.0, 1.0);

  // Milky jade, greener toward the root where the primeval essence is held; lit from the sky above and the
  // spring below
  vec3 body = mix(vec3(0.6, 0.86, 0.78), vec3(0.2, 0.8, 0.62), vGlow * vGlow);
  vec3 col = body * (0.06 + 0.42 * uDay) * (0.55 + 0.45 * N.y);
  col += uGlow * 0.07 * clamp(-N.y, 0.0, 1.0);

  // Inner light: held at the root, breathing slowly, with bright veins climbing the shaft
  float vein = pow(0.5 + 0.5 * sin(vLocal.y * 19.0 + atan(vLocal.z, vLocal.x) * 6.0 + uTime * 0.4), 8.0);
  float pulse = 0.86 + 0.14 * sin(uTime * 0.9 + vLocal.x * 3.1 + vLocal.z * 2.3);
  float core = mix(1.7, 0.1, smoothstep(0.0, 1.25, height));
  col += uGlow * core * pulse * (0.72 + 0.55 * vein);

  // Light coming through the crystal: its thin edges glow
  col += vec3(0.36, 0.86, 0.7) * rim * (0.16 + 0.38 * uDay);
  // The sun on each facet, and a broad sheen from the sky
  vec3 H = normalize(uSunDir + V);
  col += uSunColor * pow(max(dot(N, H), 0.0), 220.0) * 2.8 * uSun;
  vec3 Hs = normalize(vec3(0.0, 1.0, 0.0) + V);
  col += vec3(0.6, 0.78, 0.86) * pow(max(dot(N, Hs), 0.0), 26.0) * 0.3 * uDay;

  // Translucent: the basin shows through, less at the rim and where the inner light is strong
  float alpha = max(mix(0.5, 0.97, rim), vein * (1.0 - height) * 0.92);
  gl_FragColor = vec4(col, alpha);
}
`;

/**
 * One primeval-stone prism: a six-sided shaft with a chisel point. Its sides are a touch uneven, as natural
 * quartz is, and every face keeps its own normal so each takes light as a separate plane.
 */
function crystalPrism(h: number, r: number, rng: Rng): THREE.BufferGeometry {
  const sides = 6;
  const base: THREE.Vector3[] = [];
  const top: THREE.Vector3[] = [];
  for (let i = 0; i < sides; i++) {
    const a = (i / sides) * Math.PI * 2 + rng.range(-0.08, 0.08);
    const rb = r * rng.range(0.88, 1.12);
    const rt = rb * rng.range(0.72, 0.86);
    base.push(new THREE.Vector3(Math.cos(a) * rb, 0, Math.sin(a) * rb));
    top.push(new THREE.Vector3(Math.cos(a) * rt, h * 0.74, Math.sin(a) * rt));
  }
  const apex = new THREE.Vector3(rng.range(-0.08, 0.08) * r, h, rng.range(-0.08, 0.08) * r);
  const pos: number[] = [];
  const tri = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3): void => {
    pos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
  };
  for (let i = 0; i < sides; i++) {
    const j = (i + 1) % sides;
    // Outward-facing winding
    tri(base[i], top[j], base[j]);
    tri(base[i], top[i], top[j]);
    tri(top[i], apex, top[j]);
    if (i > 0) tri(base[0], base[i], base[j]);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.computeVertexNormals();
  return geo;
}

/**
 * Primeval stone (元石) in the spring: clusters of milky, lustrous prisms. A few tall ones rise from the water at
 * the centre; broken shelves of low ones break the surface around the rim. Each prism leans away from the tallest
 * one of its cluster, and the glow is held at the roots.
 */
function buildCrystalClusters(): { mesh: THREE.Mesh; emitters: THREE.Vector4[]; uniforms: Record<string, THREE.IUniform> } {
  const rng = new Rng(7719);
  const parts: THREE.BufferGeometry[] = [];
  const emitters: THREE.Vector4[] = [];
  // x, z, height of the tallest prism, prism count, spread of the cluster
  const clusters: [number, number, number, number, number][] = [
    [-0.9, 0.4, 2.15, 7, 0.5],
    [1.5, -1.2, 1.55, 5, 0.38],
    [1.9, 1.7, 1.15, 4, 0.34],
    [-2.3, -1.9, 0.98, 4, 0.3],
    [-0.4, -2.8, 0.74, 3, 0.26],
    [-2.9, 1.6, 0.5, 5, 0.46],
    [0.6, 3.0, 0.46, 4, 0.4],
    [3.3, 0.3, 0.4, 3, 0.34],
    [-1.5, 3.3, 0.36, 3, 0.32],
    [2.6, -2.6, 0.34, 3, 0.3],
  ];
  const axis = new THREE.Vector3();
  const tilt = new THREE.Matrix4();
  const move = new THREE.Matrix4();
  for (const [cx, cz, main, count, spread] of clusters) {
    const strong = main > 1;
    for (let k = 0; k < count; k++) {
      const h = k === 0 ? main : main * rng.range(0.3, 0.72);
      const g = crystalPrism(h, 0.085 + h * 0.085, rng);
      // The tall one stands nearly upright; the rest lean out from under it, their tips converging
      const ang = rng.range(0, Math.PI * 2);
      const lean = k === 0 ? rng.range(0.02, 0.12) : rng.range(0.18, 0.6);
      const dist = k === 0 ? 0 : spread * rng.range(0.45, 1);
      tilt.makeRotationAxis(axis.set(Math.cos(ang), 0, Math.sin(ang)), lean);
      move.makeTranslation(cx + Math.sin(ang) * dist, 0.1, cz - Math.cos(ang) * dist);
      g.applyMatrix4(tilt).applyMatrix4(move);
      parts.push(g);
    }
    emitters.push(new THREE.Vector4(cx, cz, strong ? 1.0 : 0.45, strong ? 1.1 : 0.55));
  }
  const geo = mergeGeometries(parts, false);
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const glowAttr = new Float32Array(pos.count);
  for (let i = 0; i < pos.count; i++) {
    glowAttr[i] = THREE.MathUtils.clamp(1 - (pos.getY(i) - 0.1) / 1.6, 0, 1);
  }
  geo.setAttribute('aGlow', new THREE.BufferAttribute(glowAttr, 1));

  const uniforms: Record<string, THREE.IUniform> = {
    uSunDir: { value: new THREE.Vector3(0, 1, 0) },
    uSunColor: { value: new THREE.Color(1, 1, 1) },
    uSun: { value: 0 },
    uDay: { value: 1 },
    uGlow: { value: new THREE.Color(0x36e0b4) },
    uTime: { value: 0 },
  };
  const mesh = new THREE.Mesh(
    geo,
    new THREE.ShaderMaterial({
      uniforms,
      vertexShader: CRYSTAL_VERT,
      fragmentShader: CRYSTAL_FRAG,
      transparent: true,
    }),
  );
  mesh.name = 'GuWorld.SpringCrystals';
  return { mesh, emitters, uniforms };
}

export class WaterRig {
  readonly group = new THREE.Group();
  private readonly streamUniforms: Record<string, THREE.IUniform>;
  private readonly fallUniforms: Record<string, THREE.IUniform>;
  private readonly springUniforms: Record<string, THREE.IUniform>;
  private readonly sprayCards: THREE.Mesh[] = [];
  private readonly springMistCards: THREE.Mesh[] = [];
  private readonly springLight: THREE.PointLight;
  private readonly lanternLights: THREE.PointLight[] = [];
  private readonly crystalUniforms: Record<string, THREE.IUniform>;
  private readonly hopeMotes: THREE.Points;
  private readonly hopeBase: Float32Array;
  private readonly hopeUniforms: Record<string, THREE.IUniform>;
  private readonly renderer: THREE.WebGLRenderer;
  private time = 0;

  constructor(texLib: TextureLibrary, renderer: THREE.WebGLRenderer) {
    this.renderer = renderer;
    const normalMap = waterNormal(texLib);

    // 1. Mountain stream ribbon following STREAM_POINTS
    const curvePts = STREAM_POINTS.map((p) => new THREE.Vector3(p.x, streamSurfaceAt(p.x, p.z), p.z));
    const curve = new THREE.CatmullRomCurve3(curvePts);
    const samples = 150;
    const positions: number[] = [];
    const uvs: number[] = [];
    const normals: number[] = [];
    const indices: number[] = [];

    for (let i = 0; i <= samples; i++) {
      const t = i / samples;
      const pt = curve.getPoint(t);
      const tan = curve.getTangent(t);
      const rx = -tan.z;
      const rz = tan.x;
      const rLen = Math.hypot(rx, rz) || 1;
      const halfW = 3.5 + Math.sin(t * Math.PI * 3) * 0.65 + t * 1.15;
      const surfY = streamSurfaceAt(pt.x, pt.z) + 0.06;

      positions.push(
        pt.x - (rx / rLen) * halfW,
        surfY,
        pt.z - (rz / rLen) * halfW,
        pt.x + (rx / rLen) * halfW,
        surfY,
        pt.z + (rz / rLen) * halfW,
      );
      normals.push(0, 1, 0, 0, 1, 0);
      uvs.push(0, t, 1, t);

      if (i < samples) {
        const a = i * 2;
        indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
      }
    }

    const streamGeo = new THREE.BufferGeometry();
    streamGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    streamGeo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    streamGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    streamGeo.setIndex(indices);

    this.streamUniforms = {
      uBaiSlopeMap: { value: normalMap },
      uBaiReach: { value: new THREE.Vector4(...BAI_RIVER_REACH) },
      uBaiBank: { value: new THREE.Vector2(...BAI_RIVER_BANK) },
      uNormalMap: { value: normalMap },
      uTime: { value: 0 },
      uSunDir: { value: new THREE.Vector3(0.4, 0.7, -0.4) },
      uSunColor: { value: new THREE.Color(0xffdfa8) },
      uZenith: { value: new THREE.Color(0x365f7a) },
      uHorizon: { value: new THREE.Color(0xb4c7c2) },
      uCanopy: { value: new THREE.Color(0x15200f) },
      uDeepColor: { value: new THREE.Color(0x1d4a46) },
      uFlowSpeed: { value: 0.72 },
      uDay: { value: 1 },
    };

    const streamMesh = new THREE.Mesh(
      streamGeo,
      new THREE.ShaderMaterial({
        vertexShader: WATER_VERT,
        fragmentShader: WATER_FRAG,
        uniforms: this.streamUniforms,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    streamMesh.renderOrder = 2;
    this.group.add(streamMesh);

    // 2. Bai village rear-mountain twin-veil waterfall curtain + plunge pool mist
    const topY = heightAt(128, -136) - 0.4;
    const botY = streamSurfaceAt(128, -120) - 0.4;
    const fallH = Math.max(15, topY - botY);

    this.fallUniforms = {
      uNormalMap: { value: normalMap },
      uTime: { value: 0 },
      uDay: { value: 1 },
    };
    const fallMat = new THREE.ShaderMaterial({
      vertexShader: WATER_VERT,
      fragmentShader: FALL_FRAG,
      uniforms: this.fallUniforms,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    for (const [ox, oz, w, bow] of [
      [128, -131, 9.6, 4.8],
      [123.5, -130.4, 4.6, 3.9],
    ]) {
      const fallGeo = new THREE.PlaneGeometry(w, fallH, 10, 20);
      const fp = fallGeo.getAttribute('position') as THREE.BufferAttribute;
      for (let i = 0; i < fp.count; i++) {
        const yNorm = fp.getY(i) / fallH + 0.5;
        fp.setZ(i, Math.sin((1 - yNorm) * Math.PI * 0.65) * bow);
      }
      fallGeo.computeVertexNormals();
      const fallMesh = new THREE.Mesh(fallGeo, fallMat);
      fallMesh.position.set(ox, botY + fallH * 0.5, oz);
      this.group.add(fallMesh);
    }

    const mistTex = softSprite(texLib, 'wf_spray', 'rgba(228,242,244,0.52)', 'rgba(228,242,244,0)');
    const puffGeo = new THREE.PlaneGeometry(11, 7.5);
    for (let i = 0; i < 12; i++) {
      const puff = new THREE.Mesh(
        puffGeo,
        new THREE.MeshBasicMaterial({ map: mistTex, transparent: true, opacity: 0.36, depthWrite: false }),
      );
      puff.position.set(120.5 + i * 1.25, botY + 1.9 + (i % 4) * 0.9, -122 + (i % 3) * 1.9);
      puff.userData.phase = i * 1.3;
      puff.userData.baseY = puff.position.y;
      this.sprayCards.push(puff);
      this.group.add(puff);
    }

    // 3. Sculpted subterranean Spirit Spring (灵泉) basin + glowing submerged primeval crystals + Hope Gu
    const sp = LANDMARKS.springAltar;
    // The water sits knee-high above the altar ground: a raised basin a visitor can look down into
    const spY = heightAt(sp.x, sp.z) + 0.3;
    const springGrp = new THREE.Group();
    springGrp.position.set(sp.x, spY, sp.z);

    // The pool is a raised basin: a stone drum carries its floor clear of the cavern floor
    const basinWall = new THREE.Mesh(
      // The downhill lip used to stop up to 18.4 cm above the cave floor.
      keyStoneFoot(new THREE.CylinderGeometry(5.25, 5.55, 1.4, 56, 2, true), 0.30),
      texLib.pbrMaterial('mossy_rock', 10, 1, { color: 0x46524d, roughness: 0.9, side: THREE.DoubleSide }),
    );
    basinWall.position.y = -0.5;
    basinWall.receiveShadow = true;
    springGrp.add(basinWall);
    // Reuse this existing immutable slope texture. Do not touch the
    // spring uniforms or texture parameters, even when Bai is out of view.
    this.streamUniforms.uBaiSlopeMap.value = basinWall.material.normalMap ?? normalMap;

    // Dark recessed stone basin floor beneath the glowing jade water
    const basinFloor = new THREE.Mesh(
      new THREE.CylinderGeometry(5.1, 4.2, 0.4, 36),
      texLib.pbrMaterial('rock_face_03', 3, 2, { color: 0x162b27, roughness: 0.72 }),
    );
    basinFloor.position.y = -0.04;
    springGrp.add(basinFloor);

    // Two-tier carved mossy stone coping rim encircling the spring
    const rimMat = texLib.pbrMaterial('mossy_rock', 8, 1, { color: 0x5c6d64, roughness: 0.86 });
    const outerRim = new THREE.Mesh(new THREE.TorusGeometry(5.4, 0.42, 12, 64), rimMat);
    outerRim.rotation.x = Math.PI * 0.5;
    outerRim.position.y = 0.24;
    outerRim.receiveShadow = true;
    const innerRim = new THREE.Mesh(new THREE.TorusGeometry(4.95, 0.2, 10, 64), rimMat);
    innerRim.rotation.x = Math.PI * 0.5;
    innerRim.position.y = 0.18;
    springGrp.add(outerRim, innerRim);

    // Submerged glowing Primeval Stone crystal clusters emerging from the heart of the Spirit Spring!
    const crystals = buildCrystalClusters();
    // Each emitter starts at its prism's local foot. Lift only its XZ into world
    // space once; the last two components still control strength and falloff.
    for (const source of crystals.emitters) {
      source.x += sp.x;
      source.y += sp.z;
    }
    springGrp.add(crystals.mesh);
    this.crystalUniforms = crystals.uniforms;

    // Animated jade Spirit Spring surface lit from beneath by the crystal clusters
    this.springUniforms = {
      // Borrow, never mutate or clone: the basin wall already owns this PBR map.
      uSpringSlopes: { value: basinWall.material.normalMap ?? normalMap },
      uSpringLampPosition: { value: new THREE.Vector3() },
      uSpringLampRadiance: { value: new THREE.Color(0) },
      uTime: { value: 0 },
      uCrystals: { value: crystals.emitters },
      uGlow: { value: new THREE.Color(0x36e0b4) },
      uDay: { value: 1 },
      uSunDir: { value: new THREE.Vector3(0, 1, 0) },
      uSunColor: { value: new THREE.Color(1, 1, 1) },
      uSunSpot: { value: new THREE.Vector4(0, 0, 1, 0) },
    };
    const poolGeo = new THREE.CircleGeometry(5.1, 64);
    poolGeo.rotateX(-Math.PI / 2);
    const pool = new THREE.Mesh(
      poolGeo,
      new THREE.ShaderMaterial({
        vertexShader: /* glsl */ `
          varying vec2 vUv;
          varying vec3 vWorldPos;
          void main() {
            vUv = uv;
            vec4 wp = modelMatrix * vec4(position, 1.0);
            vWorldPos = wp.xyz;
            gl_Position = projectionMatrix * viewMatrix * wp;
          }
        `,
        fragmentShader: SPRING_FRAG,
        uniforms: this.springUniforms,
        transparent: true,
        depthWrite: false,
      }),
    );
    pool.position.y = 0.28;
    pool.renderOrder = 3;
    springGrp.add(pool);

    // Rising luminous turquoise spirit-mist wisps over the spring
    const jadeMist = softSprite(texLib, 'spring_mist', 'rgba(130,242,208,0.28)', 'rgba(80,210,175,0)');
    for (let i = 0; i < 4; i++) {
      const m = new THREE.Mesh(
        new THREE.PlaneGeometry(5.5, 3.6),
        new THREE.MeshBasicMaterial({ map: jadeMist, transparent: true, opacity: 0.3, depthWrite: false, blending: THREE.AdditiveBlending }),
      );
      const a = (i / 4) * Math.PI * 2;
      m.position.set(Math.cos(a) * 1.4, 1.45 + (i % 2) * 0.4, Math.sin(a) * 1.4);
      m.userData.phase = i * 1.5;
      m.userData.baseY = m.position.y;
      this.springMistCards.push(m);
      springGrp.add(m);
    }

    this.springLight = new THREE.PointLight(0x4be6b8, 3.6, 26, 1.4);
    this.springLight.position.set(0, 1.0, 0);
    springGrp.add(this.springLight);

    // Pairs of warm stone lanterns flanking the walkway so visitors read as lit figures, not silhouettes. Each
    // lantern carries its own light at the fire box: set on the axis they only grazed the cave walls beside them.
    for (const [lz, onRim] of [[-4.7, true], [-8.6, false]] as const) {
      for (const sx of [-1, 1]) {
        const lx = sx * 1.95;
        const ly = Math.max(-0.02, heightAt(sp.x + lx, sp.z + lz) - spY);
        // The inner edge now rests on the bed, not on a lump of dry land.
        // In group space the bed top is +0.16; key the foot into it by 4 cm.
        const lantern = buildStoneLantern(texLib, 1.9, onRim ? Math.max(0, ly - 0.12) : 0);
        lantern.position.set(lx, ly, lz);
        springGrp.add(lantern);
        const light = new THREE.PointLight(0xffb272, 2.3, 13, 1.5);
        light.position.set(lx, ly + 1.35, lz);
        springGrp.add(light);
        this.lanternLights.push(light);
      }
    }

    // Swirling Hope Gu luminous specks: pinpoint golden-white cores with soft halos, each twinkling on its own
    const hopeCount = 68;
    const hp = new Float32Array(new ArrayBuffer(hopeCount * 12)) as Float32Array<ArrayBuffer>;
    this.hopeBase = new Float32Array(hopeCount * 3);
    for (let i = 0; i < hopeCount; i++) {
      const a = (i / hopeCount) * Math.PI * 2 * 4;
      const r = 0.4 + (i / hopeCount) * 4.3;
      const x = Math.cos(a) * r;
      const y = 0.75 + (i % 9) * 0.38;
      const z = Math.sin(a) * r;
      this.hopeBase[i * 3] = x;
      this.hopeBase[i * 3 + 1] = y;
      this.hopeBase[i * 3 + 2] = z;
      hp[i * 3] = x;
      hp[i * 3 + 1] = y;
      hp[i * 3 + 2] = z;
    }
    const hope = createGlowPoints(hp, { size: 0.17, spread: 7.5, seed: 3319 });
    this.hopeUniforms = hope.uniforms;
    this.hopeUniforms.uColor.value.setHex(0xffcf78);
    this.hopeUniforms.uCore.value.setHex(0xfffbf0);
    this.hopeUniforms.uOpacity.value = 0.98;
    this.hopeUniforms.uTwinkleSpeed.value = 1.7;
    this.hopeMotes = hope.points;
    markOverlay(this.hopeMotes);
    springGrp.add(this.hopeMotes);
    this.group.add(springGrp);
  }

  update(dt: number, camera: THREE.Camera, sky: WaterSkyState): void {
    this.time += dt;
    this.streamUniforms.uTime.value = this.time;
    this.streamUniforms.uSunDir.value.copy(sky.sunDir);
    this.streamUniforms.uSunColor.value.copy(sky.sunColor);
    this.streamUniforms.uZenith.value.copy(sky.zenith);
    this.streamUniforms.uHorizon.value.copy(sky.horizon);
    this.streamUniforms.uCanopy.value.copy(sky.canopy);
    this.streamUniforms.uDay.value = sky.dayWeight;

    this.fallUniforms.uTime.value = this.time;
    this.fallUniforms.uDay.value = sky.dayWeight;

    this.springUniforms.uTime.value = this.time;
    this.springUniforms.uDay.value = sky.dayWeight;
    this.springUniforms.uSunDir.value.copy(sky.sunDir);
    this.springUniforms.uSunColor.value.copy(sky.sunColor);
    // The cave already supplies (world X, world Z, radius, strength), including zero at night.
    this.springUniforms.uSunSpot.value.copy(sky.sunSpot);
    const cu = this.crystalUniforms;
    cu.uTime.value = this.time;
    cu.uDay.value = sky.dayWeight;
    cu.uSunDir.value.copy(sky.sunDir);
    cu.uSunColor.value.copy(sky.sunColor);
    cu.uSun.value = sky.sunSpot.w;
    this.springLight.intensity = 3.2 + Math.sin(this.time * 1.9) * 0.45;
    this.springLight.getWorldPosition(this.springUniforms.uSpringLampPosition.value);
    this.springUniforms.uSpringLampRadiance.value.copy(this.springLight.color).multiplyScalar(this.springLight.intensity);
    this.lanternLights.forEach((l, i) => (l.intensity = 2.3 + Math.sin(this.time * 7.3 + i * 1.9) * 0.2 + Math.sin(this.time * 11.1 + i) * 0.1));
    this.hopeUniforms.uTime.value = this.time;
    this.hopeUniforms.uScale.value = this.renderer.domElement.height * 0.5;

    for (const puff of this.sprayCards) {
      const p = puff.userData.phase as number;
      puff.position.y = (puff.userData.baseY as number) + Math.sin(this.time * 0.9 + p) * 0.7;
      puff.lookAt(camera.position.x, puff.position.y, camera.position.z);
    }
    for (const sm of this.springMistCards) {
      const p = sm.userData.phase as number;
      sm.position.y = (sm.userData.baseY as number) + Math.sin(this.time * 0.7 + p) * 0.35;
      sm.lookAt(camera.position.x, sm.position.y, camera.position.z);
    }

    const attr = this.hopeMotes.geometry.getAttribute('position') as THREE.BufferAttribute;
    const arr = attr.array as Float32Array;
    for (let i = 0; i < arr.length; i += 3) {
      const k = i * 0.21;
      const bx = this.hopeBase[i];
      const bz = this.hopeBase[i + 2];
      const ang = this.time * 0.22;
      const rx = bx * Math.cos(ang) - bz * Math.sin(ang);
      const rz = bx * Math.sin(ang) + bz * Math.cos(ang);
      arr[i] = rx + Math.sin(this.time * 0.75 + k) * 0.24;
      arr[i + 1] = this.hopeBase[i + 1] + Math.sin(this.time * 1.2 + k * 1.3) * 0.26;
      arr[i + 2] = rz + Math.cos(this.time * 0.7 + k) * 0.24;
    }
    attr.needsUpdate = true;
  }
}
