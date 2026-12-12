// src/render/motionTrail.ts
// Hand-following motion trail. While a strike whips through, the striking hand's true world position is sampled
// into a short-lived history and rebuilt every frame as a Catmull-Rom smoothed HDR ribbon running from a
// white-hot leading edge back to an ink-wash tail: the trail IS the path the hand travelled, so it can never
// detach from the choreography or intersect the body the way a spinning ring prop does.

import * as THREE from 'three';

const TRAIL_VERT = /* glsl */ `
attribute float aFade;
attribute float aSide;
varying float vFade;
varying float vSide;
void main() {
  vFade = aFade;
  vSide = aSide;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const TRAIL_FRAG = /* glsl */ `
uniform vec3 uTint;
uniform vec3 uHot;
uniform float uStrength;
uniform float uSeed;
varying float vFade;
varying float vSide;

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}

void main() {
  if (vFade >= 0.999 || uStrength < 0.004) discard;
  float age = 1.0 - vFade;                       // 1 at the leading edge -> 0 at the tail
  float head = pow(age, 1.3);
  // Silk body + razor-bright outer blade edge, feathered on both sides of the ribbon
  float body = pow(max(sin(vSide * 3.14159), 0.0), 0.85);
  float rim = exp(-pow((vSide - 0.86) / 0.085, 2.0));
  float width = smoothstep(0.0, 0.07, vSide) * (1.0 - smoothstep(0.93, 1.0, vSide));
  // Ink-brush streaks stretched along the sweep + dry-brush breakup toward the tail
  float streak = 0.74 + 0.26 * vnoise(vec2(vFade * 3.4 + uSeed, vSide * 11.0));
  float dry = smoothstep(0.05, 0.5, age + 0.32 * vnoise(vec2(vSide * 6.0 + uSeed, vFade * 4.0)));
  float glow = (body * 0.5 + rim * 1.5) * head * width * streak * dry * uStrength;
  vec3 col = mix(uTint, uHot, clamp(rim * 1.2 * head, 0.0, 1.0)) * glow + uHot * rim * head * head * 0.9 * uStrength;
  gl_FragColor = vec4(col, clamp(glow, 0.0, 1.0));
}`;

interface TrailSample {
  hand: THREE.Vector3;
  tip: THREE.Vector3;
  born: number;
}

/** Uniform Catmull-Rom interpolation of four control points. */
function catmullRom(p0: THREE.Vector3, p1: THREE.Vector3, p2: THREE.Vector3, p3: THREE.Vector3, t: number, out: THREE.Vector3): void {
  const t2 = t * t;
  const t3 = t2 * t;
  out.set(
    0.5 * (2 * p1.x + (-p0.x + p2.x) * t + (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 + (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
    0.5 * (2 * p1.y + (-p0.y + p2.y) * t + (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 + (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3),
    0.5 * (2 * p1.z + (-p0.z + p2.z) * t + (2 * p0.z - 5 * p1.z + 4 * p2.z - p3.z) * t2 + (-p0.z + 3 * p1.z - 3 * p2.z + p3.z) * t3),
  );
}

export class MotionTrail {
  readonly mesh: THREE.Mesh;
  readonly uniforms: Record<string, THREE.IUniform>;
  /** 0..1 strike vigour; drives brightness and is fed from the measured hand speed. */
  energy = 0;
  private readonly samples: TrailSample[] = [];
  private readonly life: number;
  private readonly rings = 24;
  private readonly posAttr: THREE.BufferAttribute;
  private readonly fadeAttr: THREE.BufferAttribute;
  private readonly invRoot = new THREE.Matrix4();
  private readonly scratchA = new THREE.Vector3();
  private readonly scratchB = new THREE.Vector3();

  constructor(opts: { life?: number; seed?: number } = {}) {
    this.life = opts.life ?? 0.24;
    const ringCount = this.rings + 1;
    const positions = new Float32Array(ringCount * 6);
    const fade = new Float32Array(ringCount * 2).fill(1);
    const side = new Float32Array(ringCount * 2);
    const index: number[] = [];
    for (let j = 0; j < ringCount; j++) {
      side[j * 2] = 0;
      side[j * 2 + 1] = 1;
      if (j < this.rings) {
        const a = j * 2;
        index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
    const geo = new THREE.BufferGeometry();
    this.posAttr = new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage);
    this.fadeAttr = new THREE.BufferAttribute(fade, 1).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', this.posAttr);
    geo.setAttribute('aFade', this.fadeAttr);
    geo.setAttribute('aSide', new THREE.BufferAttribute(side, 1));
    geo.setIndex(index);

    this.uniforms = {
      uTint: { value: new THREE.Color(0xffb658) },
      uHot: { value: new THREE.Color(0xfff6e2) },
      uStrength: { value: 0 },
      uSeed: { value: opts.seed ?? 0.37 },
    };
    const mat = new THREE.ShaderMaterial({
      vertexShader: TRAIL_VERT,
      fragmentShader: TRAIL_FRAG,
      uniforms: this.uniforms,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 8;
    this.mesh.visible = false;
  }

  get sampleCount(): number {
    return this.samples.length;
  }

  reset(): void {
    this.samples.length = 0;
    this.energy = 0;
    this.mesh.visible = false;
  }

  /** Record where the hand (and the outer end of its qi blade) is right now. */
  emit(hand: THREE.Vector3, tip: THREE.Vector3, now: number): void {
    let s = this.samples[this.samples.length - 1];
    if (!s || s.born !== now) {
      if (this.samples.length >= 48) this.samples.shift();
      s = { hand: new THREE.Vector3(), tip: new THREE.Vector3(), born: now };
      this.samples.push(s);
    }
    s.hand.copy(hand);
    s.tip.copy(tip);
    s.born = now;
  }

  /** Rebuild the ribbon under `root` from the still-living samples (world-space truth, root-local vertices). */
  rebuild(root: THREE.Object3D, now: number): void {
    let first = 0;
    while (first < this.samples.length && this.samples[first].born + this.life <= now) first++;
    if (first > 0) this.samples.splice(0, first);
    const n = this.samples.length;
    const head = n > 0 ? this.samples[n - 1] : null;
    const headAge = head ? (now - head.born) / this.life : 1;
    // The whole ribbon dissolves smoothly as its leading edge ages out (no pop when the last sample expires)
    const strength = Math.min(1.35, this.energy * 1.35) * (1 - THREE.MathUtils.smoothstep(headAge, 0.4, 1));
    this.uniforms.uStrength.value = strength;
    if (n < 2 || strength < 0.01) {
      this.mesh.visible = false;
      return;
    }

    root.updateWorldMatrix(true, false);
    this.invRoot.copy(root.matrixWorld).invert();
    const pos = this.posAttr.array as Float32Array;
    const fade = this.fadeAttr.array as Float32Array;
    const rings = this.rings;
    for (let j = 0; j <= rings; j++) {
      const s = (j / rings) * (n - 1);
      const i0 = Math.min(n - 2, Math.floor(s));
      const t = s - i0;
      const ia = Math.max(0, i0 - 1);
      const ib = i0;
      const ic = i0 + 1;
      const id = Math.min(n - 1, i0 + 2);
      catmullRom(this.samples[ia].hand, this.samples[ib].hand, this.samples[ic].hand, this.samples[id].hand, t, this.scratchA);
      catmullRom(this.samples[ia].tip, this.samples[ib].tip, this.samples[ic].tip, this.samples[id].tip, t, this.scratchB);
      this.scratchA.applyMatrix4(this.invRoot);
      this.scratchB.applyMatrix4(this.invRoot);
      const o = j * 6;
      pos[o] = this.scratchA.x;
      pos[o + 1] = this.scratchA.y;
      pos[o + 2] = this.scratchA.z;
      pos[o + 3] = this.scratchB.x;
      pos[o + 4] = this.scratchB.y;
      pos[o + 5] = this.scratchB.z;
      const f = 1 - j / rings;
      fade[j * 2] = f;
      fade[j * 2 + 1] = f;
    }
    this.posAttr.needsUpdate = true;
    this.fadeAttr.needsUpdate = true;
    this.mesh.visible = true;
  }
}
