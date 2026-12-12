// src/render/rock.ts
// Karst rock for Qingmao Mountain.
//
// Form: a rock is a subdivided icosphere pushed back behind a set of random cutting planes — fractured facets of
// differing size and tilt — then roughened by a low-frequency field and given faint horizontal bedding. Every
// triangle keeps its own normal, so each facet takes light as a distinct plane of broken limestone instead of the
// smooth, obviously regular polyhedron it replaces.
//
// Shading: a displaced rock has no usable UVs, so its PBR maps are projected along the three world axes and
// blended by the facing direction (triplanar projection): albedo, tangent-space normal (whiteout blend) and
// roughness. A second, large-scale variation breaks the tiling so a cliff never reads as a repeating stamp.

import * as THREE from 'three';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { TextureLibrary } from './textures';

export interface RockFormOptions {
  /**
   * Icosphere subdivisions. Three's icosahedron divides every face into a (detail + 1) grid, so the counts are
   * 1 ≈ 60 triangles, 2 ≈ 140, 3 ≈ 260, 4 ≈ 420, 12 ≈ 2,900, 24 ≈ 11,500.
   */
  detail?: number;
  /** Cutting planes: more makes the mass rounder and more finely faceted */
  facets?: number;
  /**
   * How deep the cutting planes bite, as fractions of the radius (each plane draws its depth between the two).
   * Fractured boulders take the default; a cavern shell only wants shallow swells and takes about [0.9, 1.02].
   */
  facetDepth?: [number, number];
  /** Strength of the broad lobes that swell and pinch the mass (0..0.6) */
  lobes?: number;
  /** Strength of the small-scale roughness (0..0.25) */
  rough?: number;
  /** Strength of horizontal bedding ledges (0..0.2) */
  bedding?: number;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash3(x: number, y: number, z: number, seed: number): number {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(z, 2246822519) + Math.imul(seed, 3266489917);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Trilinear value noise in [-1, 1]. */
function noise3(x: number, y: number, z: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fy = y - iy;
  const fz = z - iz;
  const u = fx * fx * (3 - 2 * fx);
  const v = fy * fy * (3 - 2 * fy);
  const w = fz * fz * (3 - 2 * fz);
  const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
  const c000 = hash3(ix, iy, iz, seed);
  const c100 = hash3(ix + 1, iy, iz, seed);
  const c010 = hash3(ix, iy + 1, iz, seed);
  const c110 = hash3(ix + 1, iy + 1, iz, seed);
  const c001 = hash3(ix, iy, iz + 1, seed);
  const c101 = hash3(ix + 1, iy, iz + 1, seed);
  const c011 = hash3(ix, iy + 1, iz + 1, seed);
  const c111 = hash3(ix + 1, iy + 1, iz + 1, seed);
  return (
    lerp(lerp(lerp(c000, c100, u), lerp(c010, c110, u), v), lerp(lerp(c001, c101, u), lerp(c011, c111, u), v), w) * 2 - 1
  );
}

function fbm3(x: number, y: number, z: number, seed: number, octaves = 3): number {
  let sum = 0;
  let amp = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += noise3(x, y, z, seed + i * 17) * amp;
    norm += amp;
    amp *= 0.5;
    x = x * 2.03 + 5.1;
    y = y * 2.03 + 1.7;
    z = z * 2.03 + 9.3;
  }
  return sum / norm;
}

/** A faceted limestone mass of the given radius, flat-shaded, centred on the origin. */
export function makeRockGeometry(radius = 1, seed = 1, opts: RockFormOptions = {}): THREE.BufferGeometry {
  const geo = new THREE.IcosahedronGeometry(radius, opts.detail ?? 3);
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const rng = mulberry32(seed * 7919 + 13);

  const planes: { n: THREE.Vector3; d: number }[] = [];
  const facetCount = opts.facets ?? 14;
  const [depthMin, depthMax] = opts.facetDepth ?? [0.58, 0.92];
  for (let i = 0; i < facetCount; i++) {
    // Uniformly distributed plane normals, each cutting a little deeper or shallower into the sphere
    const t = rng() * Math.PI * 2;
    const c = rng() * 2 - 1;
    const s = Math.sqrt(1 - c * c);
    planes.push({ n: new THREE.Vector3(s * Math.cos(t), c, s * Math.sin(t)), d: radius * (depthMin + (depthMax - depthMin) * rng()) });
  }

  const lobes = opts.lobes ?? 0.22;
  const rough = opts.rough ?? 0.07;
  const bedding = opts.bedding ?? 0.05;
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    // Fracture: every vertex is pushed back behind each cutting plane, leaving flat faces where a plane bites
    for (const pl of planes) {
      const excess = v.dot(pl.n) - pl.d;
      if (excess > 0) v.addScaledVector(pl.n, -excess);
    }
    const len = v.length() || 1;
    const ux = v.x / len;
    const uy = v.y / len;
    const uz = v.z / len;
    const broad = fbm3(ux * 1.5 + 3.1, uy * 1.5 + 7.7, uz * 1.5 + 1.9, seed);
    const fine = fbm3(ux * 5.4 + 11.3, uy * 5.4 + 2.5, uz * 5.4 + 6.1, seed + 101, 2);
    // Sedimentary bedding: ledges that stay horizontal wherever the face is steep enough to show them
    const ledge = Math.sin((uy * len * 8.5) / radius + fine * 1.6) * (1 - Math.abs(uy) * 0.7);
    const scale = Math.max(0.2, 1 + lobes * broad + rough * fine + bedding * ledge);
    pos.setXYZ(i, v.x * scale, v.y * scale, v.z * scale);
  }
  // The icosphere is non-indexed: every triangle gets its own plane normal
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

// ------------------------------------------------------------------ triplanar PBR

const TRI_PARS = /* glsl */ `
varying vec3 vTriPos;
varying vec3 vTriNrm;
uniform float uTriScale;

float triHash(vec3 p) {
  return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453);
}

float triNoise(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = mix(mix(triHash(i), triHash(i + vec3(1.0, 0.0, 0.0)), f.x), mix(triHash(i + vec3(0.0, 1.0, 0.0)), triHash(i + vec3(1.0, 1.0, 0.0)), f.x), f.y);
  float b = mix(mix(triHash(i + vec3(0.0, 0.0, 1.0)), triHash(i + vec3(1.0, 0.0, 1.0)), f.x), mix(triHash(i + vec3(0.0, 1.0, 1.0)), triHash(i + vec3(1.0, 1.0, 1.0)), f.x), f.y);
  return mix(a, b, f.z);
}
`;

const TRI_VERTEX = /* glsl */ `
#include <worldpos_vertex>
vec4 triP = vec4(transformed, 1.0);
#ifdef USE_INSTANCING
  triP = instanceMatrix * triP;
  mat3 triModel = mat3(modelMatrix) * mat3(instanceMatrix);
#else
  mat3 triModel = mat3(modelMatrix);
#endif
vTriPos = (modelMatrix * triP).xyz;
vTriNrm = normalize(transpose(inverse(triModel)) * objectNormal);
`;

const TRI_ALBEDO = /* glsl */ `
#ifdef USE_MAP
  // Facing direction in world space, turned to meet the viewer on back faces (flat-shaded rock keeps one normal
  // per facet, a welded shell interpolates)
  vec3 triN = normalize(vTriNrm) * (gl_FrontFacing ? 1.0 : -1.0);
  vec3 triWn = pow(abs(triN), vec3(4.0));
  triWn /= triWn.x + triWn.y + triWn.z;
  vec3 triUv = vTriPos * uTriScale;
  vec4 triAlbedo = texture2D(map, triUv.zy) * triWn.x + texture2D(map, triUv.xz) * triWn.y + texture2D(map, triUv.xy) * triWn.z;
  // Broad dampness and lichen drift across many tiles so the projection never reads as a repeating stamp
  float triVar = triNoise(vTriPos * 0.11) * 0.62 + triNoise(vTriPos * 0.43) * 0.38;
  diffuseColor *= triAlbedo * (0.7 + 0.56 * triVar);
#endif
`;

const TRI_ROUGHNESS = /* glsl */ `
float roughnessFactor = roughness;
#ifdef USE_ROUGHNESSMAP
  #ifdef USE_MAP
    vec4 triRough = texture2D(roughnessMap, triUv.zy) * triWn.x + texture2D(roughnessMap, triUv.xz) * triWn.y + texture2D(roughnessMap, triUv.xy) * triWn.z;
    roughnessFactor *= triRough.g;
  #else
    roughnessFactor *= texture2D(roughnessMap, vRoughnessMapUv).g;
  #endif
#endif
`;

const TRI_NORMAL = /* glsl */ `
#if defined( USE_NORMALMAP_TANGENTSPACE ) && defined( USE_MAP )
  vec3 triNx = texture2D(normalMap, triUv.zy).xyz * 2.0 - 1.0;
  vec3 triNy = texture2D(normalMap, triUv.xz).xyz * 2.0 - 1.0;
  vec3 triNz = texture2D(normalMap, triUv.xy).xyz * 2.0 - 1.0;
  // Whiteout blend: each sample is swizzled onto the axis it was projected along and folded into the base normal
  triNx = vec3(triNx.xy * normalScale + triN.zy, abs(triNx.z) * triN.x);
  triNy = vec3(triNy.xy * normalScale + triN.xz, abs(triNy.z) * triN.y);
  triNz = vec3(triNz.xy * normalScale + triN.xy, abs(triNz.z) * triN.z);
  vec3 triWorldN = normalize(triNx.zyx * triWn.x + triNy.xzy * triWn.y + triNz.xyz * triWn.z);
  normal = normalize((viewMatrix * vec4(triWorldN, 0.0)).xyz);
#endif
`;
export interface TriplanarOptions {
  /** Metres covered by one repeat of the maps */
  metresPerTile?: number;
  normalScale?: number;
  /**
   * World height of a glowing water surface below the rock: the walls above it then take the moving caustic web
   * that a sunlit pool throws onto a cavern, and the band it wets turns dark and glossy.
   */
  causticLevel?: number;
  /** World x, z of that water's centre, which the caustics fade away from */
  causticX?: number;
  causticZ?: number;
  /**
   * Share of the sky's indirect light that reaches the surface. Image based lighting cannot know that a cavern
   * wall is shut in by rock, so an interior sets this low and its own lights carry the room.
   */
  indirect?: number;
}

/**
 * Weld a displaced shell's duplicated vertices and average its normals: an undulating surface, not facets. Vertices
 * are matched on position alone, so the per-facet normals an icosphere carries do not keep them apart.
 */
export function weldShell(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  const byPosition = new THREE.BufferGeometry();
  byPosition.setAttribute('position', geo.getAttribute('position').clone());
  const welded = mergeVertices(byPosition, 1e-3);
  welded.computeVertexNormals();
  // The maps are projected, so the shell only needs a placeholder UV set
  welded.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(welded.getAttribute('position').count * 2), 2));
  welded.computeBoundingSphere();
  return welded;
}

/**
 * A caustic web: thin bright filaments that meander (their path is bent by a noise field) and flare into knots
 * where they cross, as the light through a rippling surface does.
 */
const TRI_CAUSTIC_WEB = /* glsl */ `
float causticWeb(vec2 p, float t) {
  vec2 warp = vec2(triNoise(vec3(p * 0.7, t * 0.3)), triNoise(vec3(p * 0.7 + 5.2, t * 0.3 + 2.0))) - 0.5;
  vec2 q = p + warp * 1.7;
  float s1 = abs(sin(q.x * 3.1 + q.y * 1.7 + t * 0.6));
  float s2 = abs(sin(q.y * 2.6 - q.x * 1.9 - t * 0.45 + 1.3));
  return (pow(1.0 - s1, 9.0) + pow(1.0 - s2, 9.0)) * 0.45 + pow((1.0 - s1) * (1.0 - s2), 4.0) * 2.2;
}
`;

const TRI_CAUSTIC = /* glsl */ `
#ifdef USE_MAP
  {
    // The band the pool wets: dark, and glossy enough to mirror the caustics and the lanterns
    float height = vTriPos.y - uCausticLevel;
    float wet = (1.0 - smoothstep(0.1, 2.0, max(height, 0.0))) * 0.85;
    diffuseColor.rgb *= 1.0 - wet * 0.5;
    roughnessFactor = mix(roughnessFactor, 0.26, wet);
    // Caustics thrown upward by the pool: on faces that look down on it, fading with height and with distance
    // from the water. The web is projected the way the maps are, so it wraps vertical walls.
    float facing = 0.2 + 0.8 * clamp(-triN.y, 0.0, 1.0) + 0.55 * (1.0 - abs(triN.y));
    float reach = exp(-max(height, 0.0) * 0.5) * smoothstep(-0.4, 0.5, height);
    float away = length(vTriPos.xz - uCausticXZ);
    float band = facing * reach / (1.0 + away * away * 0.035);
    vec2 cuv = (vTriPos.xz * triWn.y + vTriPos.zy * triWn.x + vTriPos.xy * triWn.z) * 0.36;
    float web = causticWeb(cuv + vec2(uCausticTime * 0.05, uCausticTime * 0.035), uCausticTime * 0.5);
    totalEmissiveRadiance += vec3(0.25, 0.95, 0.8) * web * band * uCausticStrength;
  }
#endif
`;

const TRI_LIGHTS_END = /* glsl */ `
#include <lights_fragment_end>
reflectedLight.indirectDiffuse *= uIndirect;
reflectedLight.indirectSpecular *= uIndirect;
`;

/**
 * PBR material whose maps are projected along the three world axes, for displaced rock with no usable UVs.
 * Works for ordinary meshes, statically merged meshes and instanced meshes alike, since the projection follows
 * the final world-space position.
 */
export function makeRockMaterial(texLib: TextureLibrary, slug: string, opts: THREE.MeshStandardMaterialParameters = {}, tri: TriplanarOptions = {}): THREE.MeshStandardMaterial {
  const t = texLib.tiled(slug, 1, 1);
  const mat = new THREE.MeshStandardMaterial({
    roughness: 0.92,
    ...opts,
    map: t.map,
    normalMap: t.normalMap,
    roughnessMap: t.roughnessMap,
    aoMap: null,
  });
  const normal = tri.normalScale ?? 0.9;
  mat.normalScale = new THREE.Vector2(normal, normal);
  const triScale = { value: 1 / (tri.metresPerTile ?? 3.2) };
  const causticLevel = { value: tri.causticLevel ?? 0 };
  const causticTime = { value: 0 };
  const causticStrength = { value: tri.causticLevel !== undefined ? 1 : 0 };
  /** World x, z of the water the caustics are thrown from: they fade with distance from it */
  const causticXZ = { value: new THREE.Vector2(tri.causticX ?? 0, tri.causticZ ?? 0) };
  const hasCaustics = tri.causticLevel !== undefined;
  const indirect = { value: tri.indirect ?? 1 };
  // Uniforms the owner can animate (the caustic clock)
  mat.userData.rockUniforms = { causticTime, causticStrength, indirect };
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTriScale = triScale;
    shader.uniforms.uCausticLevel = causticLevel;
    shader.uniforms.uCausticTime = causticTime;
    shader.uniforms.uCausticStrength = causticStrength;
    shader.uniforms.uIndirect = indirect;
    shader.uniforms.uCausticXZ = causticXZ;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vTriPos;\nvarying vec3 vTriNrm;`)
      .replace('#include <worldpos_vertex>', TRI_VERTEX);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${TRI_PARS}\nuniform float uCausticLevel;\nuniform float uCausticTime;\nuniform float uCausticStrength;\nuniform float uIndirect;\nuniform vec2 uCausticXZ;\n${TRI_CAUSTIC_WEB}`)
      .replace('#include <map_fragment>', TRI_ALBEDO)
      .replace('#include <roughnessmap_fragment>', TRI_ROUGHNESS)
      .replace('#include <normal_fragment_maps>', TRI_NORMAL)
      .replace('#include <lights_fragment_end>', TRI_LIGHTS_END);
    if (hasCaustics) shader.fragmentShader = shader.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${TRI_CAUSTIC}`);
  };
  // Every triplanar material shares one program shape per feature set; projection scale and caustics are uniforms
  mat.customProgramCacheKey = () => (hasCaustics ? 'guworld-triplanar-caustic' : 'guworld-triplanar');
  return mat;
}
