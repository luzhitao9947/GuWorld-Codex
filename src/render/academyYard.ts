// The old school is built on the village plateau. Its flagstones sit nearly flush
// with the original walking surface; they don't create another deck or collider.
import * as THREE from 'three';
import { Rng } from '../engine/rng';
import { LANDMARKS } from '../engine/terrain';
import { ACADEMY } from './academy';
import type { TextureLibrary } from './textures';

const c = Math.cos(ACADEMY.rotation), s = Math.sin(ACADEMY.rotation);
const halfW = (ACADEMY.width + 1.5) / 2, front = (ACADEMY.depth + 1.9) / 2;
const foot = front + ACADEMY.stairRun;
const lip = foot + 0.415, apron = lip + 1.78;
const end = 20.35; // runs just under the western edge of the existing plaza

// A gentle turn off the axis of the steps, following the line of foot traffic.
function bend(z: number): number {
  return -0.27 * Math.max(0, z - foot - 1.15) - 0.41 * THREE.MathUtils.smoothstep(z, 9.1, 13.6);
}

/** Both grass passes and the terrain splat use this footprint. Return early before
 * doing any local-space work for most of the valley. No terrain height changes. */
export function academyGrassAt(x: number, z: number): number {
  const dx = x - LANDMARKS.academy.x, dz = z - LANDMARKS.academy.z;
  if (dx * dx + dz * dz > 23 * 23) return 1;
  const u = dx * c - dz * s, v = dx * s + dz * c;
  const house = Math.max(Math.abs(u) - halfW, Math.abs(v) - front);
  const court = Math.max(Math.abs(u + 0.15) - 5.83, front - v, v - apron,
    Math.abs(u + 0.15) + v - apron - 4.8);
  const lane = Math.max(Math.abs(u - bend(v)) - 1.51, foot - v, v - end);
  // Foot traffic turns under the gallery from the west apron. Only trim
  // the existing seeded fringe; neither the elevation nor route changes.
  const turn = Math.hypot((u + 6.6) * 0.84, (v - 6.02) * 0.66) - 1.42;
  return THREE.MathUtils.smoothstep(Math.min(house, court, lane, turn), 0.09, 0.97);
}

/** Authored courses, in metres. Large transverse flags at the stair, two loose
 * runs flanking the landing and narrower, staggered repairs down the lane. Each
 * array after the first pair gives the joints of one continuous run of stone. */
const courses: [number, number, ...number[][]][] = [
  [front + 0.47, 5.53, [-5.51, -4.36, -3.11, -1.28], [1.26, 2.83, 4.2, 5.24]],
  [5.53, 6.22, [-5.88, -4.96, -3.68, -2.54, -1.29], [1.27, 2.58, 3.27, 4.81, 5.39]],
  [6.22, lip, [-5.65, -4.5, -3.21, -1.92, -1.35], [1.35, 1.94, 3.64, 4.53, 5.45]],
  [lip, lip + 0.63, [-5.91, -4.9, -4.25, -2.82, -1.63, -0.85, 0.86, 2.35, 3.07, 4.26, 5.1]],
  [lip + 0.63, lip + 1.35, [-5.27, -4.13, -3.33, -2.1, -1.18, 0.27, 1.53, 2.94, 4.0, 4.81]],
  [lip + 1.35, apron, [-4.73, -3.32, -1.7, -0.48, 0.85, 2.23, 3.61, 4.32]],
  [apron, 9.41, [-1.48, -0.84, 0.38, 1.34]],
  [9.41, 10.18, [-1.35, -0.22, 0.68, 1.39]],
  [10.18, 10.69, [-1.21, 0.08, 1.23]],
  [10.69, 11.47, [-1.36, -0.44, 0.55, 1.35]],
  [11.47, 12.22, [-1.42, 0.21, 1.24]],
  [12.22, 12.93, [-1.23, -0.52, 0.65, 1.42]],
  [12.93, 13.51, [-1.11, -0.21, 1.28]],
  [13.51, 14.24, [-1.39, 0.24, 1.35]],
  [14.24, 14.98, [-1.31, -0.44, 0.62, 1.28]],
  [14.98, 15.6, [-1.4, -0.14, 1.09]],
  [15.6, 16.44, [-1.24, -0.68, 0.2, 1.31]],
  [16.44, 17.14, [-1.17, -0.31, 1.23]],
  [17.14, 17.85, [-1.35, 0.12, 1.35]],
  [17.85, 18.62, [-1.3, -0.62, 0.4, 1.41]],
  [18.62, 19.22, [-1.44, -0.19, 1.33]],
  [19.22, end, [-1.49, -0.58, 0.85, 1.46]],
];

export function academyFlagstones(): THREE.BufferGeometry {
  const rng = new Rng(2601);
  const position: number[] = [], uv: number[] = [], color: number[] = [], indices: number[] = [];
  for (const [z0, z1, ...runs] of courses) {
    for (const joints of runs) for (let j = 1; j < joints.length; ++j) {
      const x0 = joints[j - 1], x1 = joints[j], mx = (x0 + x1) / 2, mz = (z0 + z1) / 2;
      const lane = z0 >= apron;
      const seedU = rng.next(), seedV = rng.next();
      const shade = rng.range(0.76, 1.09) * (z0 < front + 0.5 ? 0.56 : 1);
      const tone = rng.range(-0.08, 0.08);
      const height = rng.range(0.011, 0.018);
      const add = (x: number, y: number, z: number, brightness: number) => {
        // Earth stains the outside corners. In the middle, foot traffic has
        // burnished a cooler, paler way across the flags.
        const edgeX = lane ? Math.abs(x) : Math.max(Math.abs(x) - 4.25, (z - lip - 0.55) * Math.min(Math.abs(x) / 2, 1));
        const moss = THREE.MathUtils.smoothstep(edgeX + 0.23 * seedV, 0.71, 1.52);
        const tint = shade * brightness * (1 - 0.3 * moss);
        position.push(x + (lane ? bend(z) : 0), y, z);
        uv.push(seedU + x / 3.8, seedV - z / 3.8);
        color.push(tint * (1 + tone - 0.06 * moss), tint, tint * (1 - tone - 0.29 * moss));
      };
      const start = position.length / 3;
      add(mx, height + 0.002, mz, 1.05);
      // Split corners at different lengths and sink the outside rim into the
      // earth. A separate ring keeps the crown flat and the narrow bevel crisp.
      const edge: [number, number][] = [];
      for (const [sx, sz] of [[-1, -1], [-1, 1], [1, 1], [1, -1]]) {
        const x = (sx < 0 ? x0 : x1) - sx * rng.range(0.003, 0.026);
        const z = (sz < 0 ? z0 : z1) - sz * rng.range(0.004, 0.022);
        const a: [number, number] = [x - sx * rng.range(0.03, 0.14), z];
        const b: [number, number] = [x, z - sz * rng.range(0.026, 0.108)];
        if (sx === sz) edge.push(a, b);
        else edge.push(b, a);
      }
      const crown = edge.map(([x, z]) => [x + (mx - x) * 0.061, z + (mz - z) * 0.096]);
      for (const [x, z] of crown) add(x, height, z, 0.94);
      for (const [x, z] of crown) add(x, height, z, 0.94);
      for (const [x, z] of edge) add(x, -0.006, z, 0.38);
      const n = edge.length;
      for (let i = 0; i < n; i++) {
        const a = start + 1 + i, b = start + 1 + (i + 1) % n;
        indices.push(start, a, b, a + n, a + n * 2, b + n, b + n, a + n * 2, b + n * 2);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

export function academyPaving(tex: TextureLibrary): THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial> {
  // One opaque batch; reuse the cliff scan rather than printing a second
  // pattern of grout lines across the dressed faces.
  const material = tex.pbrMaterial('rock_face_03', 1, 1, {
    color: 0xabc8eb, roughness: 0.86, vertexColors: true, normalScale: new THREE.Vector2(0.48, 0.48),
  });
  const surface = new THREE.Mesh(academyFlagstones(), material);
  surface.name = 'GuWorld.AcademyPaving';
  surface.receiveShadow = true;
  return surface;
}

/**
 * Gu Yue academy, metres in its own frame: the packed bed below the front
 * gallery, not a light projected across the whole terrain. Called only inside
 * the existing school branch. Surface reads come from the original splat pass.
 * Bronze lamps, reed screens, actors, deck geometry and collision are untouched.
 */
export const academyApronGLSL = /* glsl */ `
  vec3 guApron(vec2 yard, vec3 deck, float night, float grain, float runoff,
               vec3 mud, vec3 rock, inout vec3 albedo, inout float wet) {
    vec2 bay = vec2(abs(yard.x), yard.y);
    float foot = deck.y + deck.z;
    if (bay.x <= 1.00 || bay.x >= deck.x + 0.15 ||
        bay.y <= 2.66 || bay.y >= foot + 0.52) return vec3(0.0);

    // The woven windbreak shelters a compacted, gritty clay floor.
    // Rain from the apron leaves a narrow mottled band towards the paving.
    float opening = smoothstep(1.00, 1.52, bay.x) * (1.0 - smoothstep(deck.x - 0.92, deck.x + 0.15, bay.x));
    float bed = opening * smoothstep(2.66, 3.55, bay.y) *
                (1.0 - smoothstep(deck.y - 0.22, deck.y + 0.57, bay.y));
    float flank = opening * (1.0 - smoothstep(1.72, 3.12, bay.x)) *
                  smoothstep(deck.y - 0.46, deck.y + 0.56, bay.y) *
                  (1.0 - smoothstep(foot - 0.46, foot + 0.52, bay.y));
    float zone = max(bed, flank);
    float grit = smoothstep(0.24, 0.77, runoff + grain);
    float edge = 1.0 - smoothstep(0.03, 0.89, abs(bay.y - deck.y + grain + 0.23 * (runoff - 0.5)));
    vec3 ballast = mix(mud * vec3(1.50, 1.73, 2.05), rock * vec3(0.65, 0.75, 0.89), 0.31 + 0.29 * grit);

    // Positions measured from the existing front corner plinth, store posts
    // and the two covered crocks on the west only. Seat their feet in shade
    // rather than putting one dark stroke around the edge of the building.
    float gap = distance(bay, 0.88 * deck.xy) - 0.354;
    float stud = clamp(floor((bay.x - 3.32) / 1.06 + 0.5), -2.0, 2.0);
    gap = min(gap, distance(bay, vec2(3.32 + 1.06 * stud, 2.87)) - 0.052);
    gap = min(gap, distance(yard, vec2(-4.17, 3.37)) - 0.256);
    gap = min(gap, distance(yard, vec2(-3.37, 3.37)) - 0.184);
    float contact = 1.0 - smoothstep(-0.008, 0.235, gap);
    float openBed = zone * (1.0 - 0.86 * contact);
    albedo = mix(albedo, ballast, 0.82 * openBed);
    albedo *= 1.0 - 0.38 * zone * contact;
    wet = max(wet, openBed * (0.21 + edge * (0.15 + 0.16 * grit)));

    // A quiet sky return from the lane, with a shorter warmer spill from
    // the two post lamps and much weaker spill past the two high shades.
    // This is diffuse indirect irradiance, not emissive soil or extra lights.
    vec2 stepLamp = (bay - vec2(1.144, foot)) * vec2(0.39, 0.315);
    vec2 highLamp = (bay - vec2(4.032, 4.80)) * vec2(0.43, 0.52);
    float low = max(0.0, 1.0 - dot(stepLamp, stepLamp));
    float high = max(0.0, 1.0 - dot(highLamp, highLamp));
    float shelter = smoothstep(3.12, deck.y + 0.57, bay.y);
    vec3 reflected = vec3(0.32, 0.46, 0.63) * (0.92 * bed);
    reflected += vec3(1.0, 0.54, 0.27) * (1.73 * low * low + 0.39 * high * high * shelter);
    return reflected * (night * openBed);
  }
`;
