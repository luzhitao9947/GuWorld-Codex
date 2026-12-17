// One co-planar wake for a player-cast Moonlight. Never a second combat arc.
import * as THREE from 'three';
import { getGu } from '../data/guDefinitions';
import type { Projectile } from '../engine/combat';
import { walkSurfaceAt } from '../engine/terrain';

// The shared two-faced crescent doubles as a UV strip. Each side has these
// six stations from front to back; its shared tip vertices fade before the seam.
export const MOON_STATIONS = [0, 0.09, 0.30, 0.58, 0.86, 1] as const;
const TRAIL_METRES = 2.24; // 80 ms at 28 m/s; no length change with display FPS.
const OUTER_RADIUS = 0.68 * 0.70;
const REAR_CENTRE = OUTER_RADIUS * (1 + Math.cos(Math.PI * 0.56)) * 0.5;

export function makeMoonAfterlight(geometry: THREE.BufferGeometry): THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial> {
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthTest: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    // The shared blade already carries matching front and back triangles.
    // DoubleSide here would add the same light twice.
    side: THREE.FrontSide,
    uniforms: {
      uTravel: { value: 0 },
      uReach: { value: 0 },
      uRise: { value: new Float32Array(MOON_STATIONS.length) },
    },
    vertexShader: /* glsl */ `
      uniform float uReach;
      uniform float uRise[${MOON_STATIONS.length}];
      varying vec2 vSweep;
      void main() {
        float t = uv.x;
        float s = uv.y * 2.0 - 1.0;
        float lag = t * uReach;
        float age = lag / ${TRAIL_METRES};
        float span = ${OUTER_RADIUS} * 0.974 * (1.0 - age * (0.19 + 0.49 * age));
        float lateral = s * span;
        // For every longitudinal station, sweep the actual outer rim back
        // from the earlier centre. This keeps both horns free of a straight seam.
        float rear = ${REAR_CENTRE} - sqrt(max(0.0, ${OUTER_RADIUS * OUTER_RADIUS} - lateral * lateral));
        // A truly edge-on planar sheet subtends no area. Do not let
        // rounded clip-space edges produce pinholes from degenerate tris.
        // This guard is in world units (10 micrometres), not a visual
        // facing term. Keep genuine projections, including raised terrain.
        bool flatWake = uRise[0] == 0.0 && uRise[1] == 0.0 &&
          uRise[2] == 0.0 && uRise[3] == 0.0 && uRise[4] == 0.0 && uRise[5] == 0.0;
        float eyePlaneDistance = abs(dot(normalMatrix[2], modelViewMatrix[3].xyz));
        if (flatWake && eyePlaneDistance <= 0.00001) {
          vSweep = vec2(t, s);
          gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
          return;
        }
        vec4 point = modelMatrix * vec4(rear - lag, lateral, 0.0, 1.0);
        // Terrain lift belongs to the world Y axis, not to the tilted sheet.
        ${MOON_STATIONS.map((t, i) => `if (abs(uv.x - ${t.toFixed(2)}) < 0.001) point.y += uRise[${i}];`).join('\n        ')}
        gl_Position = projectionMatrix * viewMatrix * point;
        vSweep = vec2(t, s);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTravel;
      uniform float uReach;
      varying vec2 vSweep;
      void main() {
        float t = vSweep.x;
        float s = vSweep.y;
        float radius = abs(s);
        float lag = t * uReach;
        float age = lag / ${TRAIL_METRES};
        // Phase is carried by the path already travelled, not wall-clock time.
        float phase = (uTravel - lag) * 4.6 + 0.72 * s;
        float thread = 0.73 - 0.25 * age + 0.036 * sin(phase) + 0.012 * sin(phase * 2.1 + 1.8);
        float d = abs(radius - thread);
        float aa = min(0.12, 0.45 * fwidth(radius));
        float silk = (1.0 - smoothstep(0.009, 0.058 + aa, d)) * (0.058 / (0.058 + aa));
        float fringe = 1.0 - smoothstep(0.014, 0.205, d);
        float dust = 0.5 + 0.5 * sin(phase * 1.38 - s * 13.0);
        float edge = 1.0 - smoothstep(0.81, 0.955, radius);
        float tail = (1.0 - smoothstep(0.50, 1.0, t)) * exp(-1.65 * age);
        float opening = smoothstep(0.0, 0.30, uReach) * smoothstep(0.0, 0.035, lag);
        // The middle stays translucent. No detached duplicate crescents and
        // no view-dependent width compensation when the blade is edge-on.
        float wash = (0.100 + 0.034 * dust) * (1.0 - smoothstep(0.36, 0.98, radius));
        float glint = silk * (0.24 + 0.080 * sin(phase + 1.27)) + fringe * (0.115 + 0.045 * dust);
        vec3 ice = mix(vec3(0.10, 0.40, 0.66), vec3(0.36, 0.70, 0.92), fringe);
        vec3 colour = mix(ice, vec3(0.65, 0.89, 1.0), silk);
        gl_FragColor = vec4(colour, (wash + glint) * edge * tail * opening);
      }
    `,
  });
  const wake = new THREE.Mesh(geometry, material);
  wake.name = 'Moonlight.Afterlight';
  wake.rotation.x = Math.PI * 0.5; // sheet XY to the same signed, banked XZ as the cut
  // The shader sweeps the UV strip beyond the shared blade's static bounds.
  // A single active cast may still have its tail on screen after its head exits.
  wake.frustumCulled = false;
  return wake;
}

export function syncMoonAfterlight(wake: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>, p: Projectile, y: number): void {
  const effect = getGu('moonlight_gu').effect;
  const speedScale = Math.hypot(p.dirX, p.dirZ);
  // Combat advances life and the straight flight together. Reconstruct its
  // history even on the first rendered frame or after skipped render frames.
  const travel = effect.kind === 'moonBlade' ? Math.max(0, effect.range - p.life * p.speed) * speedScale : 0;
  const reach = Math.min(TRAIL_METRES, travel);
  const { uTravel, uReach, uRise } = wake.material.uniforms;
  uTravel.value = travel;
  uReach.value = reach;
  wake.visible = reach > 1e-5;
  if (!wake.visible) return;
  for (let i = 1; i < MOON_STATIONS.length; i++) {
    const back = reach * MOON_STATIONS[i] / speedScale;
    uRise.value[i] = walkSurfaceAt(p.x - p.dirX * back, p.z - p.dirZ * back) + 1.18 - y;
  }
}
