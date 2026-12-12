// src/render/glowPoints.ts
// Procedural luminous point sprites (fireflies, spores, Hope Gu motes): a pinpoint white-hot core wrapped in a
// Gaussian halo, with a per-point size and an independent twinkle phase. Evaluated analytically per fragment,
// so a mote stays a crisp spark up close instead of smearing into a flat translucent disc.

import * as THREE from 'three';

const GLOW_VERT = /* glsl */ `
attribute float aSize;
attribute float aPhase;
uniform float uTime;
uniform float uScale;
uniform float uSize;
uniform float uTwinkle;
uniform float uTwinkleSpeed;
varying float vSpark;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  float wave = 0.5 + 0.5 * sin(uTime * uTwinkleSpeed + aPhase * 6.2831);
  vSpark = mix(1.0, 0.16 + wave * wave * 1.3, uTwinkle);
  gl_PointSize = clamp(aSize * uSize * uScale / max(0.25, -mv.z), 1.5, 96.0);
  gl_Position = projectionMatrix * mv;
}`;

const GLOW_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform vec3 uCore;
uniform float uOpacity;
uniform float uSpread;
varying float vSpark;
void main() {
  vec2 d = gl_PointCoord - 0.5;
  float r = length(d) * 2.0;
  if (r > 1.0) discard;
  float halo = exp(-r * r * uSpread);
  float core = exp(-r * r * 44.0);
  float a = (halo * 0.62 + core * 1.25) * vSpark * uOpacity;
  vec3 col = (uColor * halo * 0.62 + uCore * core * 1.3) * vSpark * uOpacity;
  gl_FragColor = vec4(col, clamp(a, 0.0, 1.0));
}`;

export interface GlowPoints {
  points: THREE.Points;
  uniforms: Record<string, THREE.IUniform>;
}

/** `positions` is adopted directly as the live position buffer (3 floats per point). */
export function createGlowPoints(positions: Float32Array<ArrayBuffer>, opts: { size: number; spread?: number; seed?: number }): GlowPoints {
  const count = positions.length / 3;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const sizes = new Float32Array(count);
  const phases = new Float32Array(count);
  let seed = opts.seed ?? 9173;
  const rand = (): number => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < count; i++) {
    sizes[i] = 0.55 + rand() * 0.95;
    phases[i] = rand();
  }
  geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
  geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));

  const uniforms: Record<string, THREE.IUniform> = {
    uTime: { value: 0 },
    uScale: { value: 540 },
    uSize: { value: opts.size },
    uTwinkle: { value: 1 },
    uTwinkleSpeed: { value: 2.1 },
    uColor: { value: new THREE.Color(0xdff59a) },
    uCore: { value: new THREE.Color(0xffffff) },
    uOpacity: { value: 0.8 },
    uSpread: { value: opts.spread ?? 5.5 },
  };
  const mat = new THREE.ShaderMaterial({
    vertexShader: GLOW_VERT,
    fragmentShader: GLOW_FRAG,
    uniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  points.renderOrder = 6;
  return { points, uniforms };
}

/** Point sprites are sized in device pixels, so feed the current drawing-buffer height every frame. */
export function syncGlowScale(renderer: THREE.WebGLRenderer, uniforms: Record<string, THREE.IUniform>): void {
  uniforms.uScale.value = renderer.domElement.height * 0.5;
}
