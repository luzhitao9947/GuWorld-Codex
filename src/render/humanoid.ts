// src/render/humanoid.ts
// Gu Master rig with a continuous weighted jacket, secondary cloth chains and terrain-aware ankle targets.
//   - 3-hit flowing martial melee combo (Right Palm Thrust -> Left Backhand Sweep -> Spinning Slash)
//     with kinetic hip->torso->shoulder->arm chain + a hand-following motion trail sampled from the real hand path
//   - Bespoke Gu casting choreography (Moonlight sword-finger flick, Jade Skin guard burst,
//     White Boar stance, Daoist seal, Wuxia gliding dodge)

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import type { Appearance } from '../engine/character';
import type { ActiveEffect, CombatEvent, CombatState } from '../engine/combat';
import type { HumanPose } from '../engine/humanPhysics';
import { makeEar, makePortrait } from './humanPortrait';
import { makeFittedPortrait } from './fittedPortrait';
import { dressHair, dressTail } from './portraitHair';
import { makeFittedHand, makeRobeJacket, makeRobeSkirt } from './robeJacket';
import { type StairFlight, animateLegs, ankleHeight, planStep, settleFall, sole as soleDimensions } from './legMotion';
import { markOverlay } from './layers';
import { MotionTrail } from './motionTrail';
import { applySurfaceAttribute, bakeRigidSkinned } from './rigidSkin';
import { brocadePattern, weaveNormal, type TextureLibrary } from './textures';

export interface HumanoidAnimInput {
  dt: number;
  speed: number;
  turnRate: number;
  groundHeight?: (x: number, z: number) => number;
  flight?: StairFlight;
  combatState: CombatState;
  stateTimer: number;
  actionLabel: string;
  hitFlash: number;
  alive: boolean;
  jadeSkin: boolean;
  guard?: ActiveEffect;
  guardHit?: Extract<CombatEvent, { type: 'hit' }>;
  strengthBuff: boolean;
  stealth: boolean;
  hasMoonBrand: boolean;
  /** Strength of the viewer-side fill light: it rises at dusk, at night and underground. */
  fillLight: number;
}

export interface HumanoidRig {
  root: THREE.Group;
  readonly nameplate: THREE.Sprite;
  update: (inp: HumanoidAnimInput) => void;
  setLabelVisible: (visible: boolean, text?: string) => void;
  applyPhysicsPose: (pose: HumanPose) => void;
}

const AURA_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform float uOpacity;
uniform float uTime;
varying vec2 vUv;
void main() {
  vec2 c = vUv - 0.5;
  float r = length(c) * 2.0;
  float a = atan(c.y, c.x);
  // Feathered luminous band + a fine outer ring, broken into rune-like ticks that breathe
  float band = smoothstep(0.74, 0.86, r) * (1.0 - smoothstep(0.9, 0.99, r));
  float ring = exp(-pow(abs(r - 0.94) / 0.028, 2.0));
  float ticks = 0.58 + 0.42 * pow(0.5 + 0.5 * sin(a * 12.0), 3.0);
  float pulse = 0.85 + 0.15 * sin(uTime * 4.0);
  float glow = (band * 0.5 * ticks + ring * 0.95) * pulse * uOpacity;
  gl_FragColor = vec4(uColor * glow + vec3(1.0) * ring * uOpacity * pulse * 0.4, clamp(glow, 0.0, 1.0));
}`;

/** Smooth frame-rate-independent exponential damp toward a target angle/position. */
function damp(cur: number, target: number, lambda: number, dt: number): number {
  return THREE.MathUtils.lerp(cur, target, 1 - Math.exp(-lambda * dt));
}

function dampRot(obj: THREE.Object3D, tx: number, ty: number, tz: number, lambda: number, dt: number): void {
  const k = 1 - Math.exp(-lambda * dt);
  obj.rotation.x = THREE.MathUtils.lerp(obj.rotation.x, tx, k);
  obj.rotation.y = THREE.MathUtils.lerp(obj.rotation.y, ty, k);
  obj.rotation.z = THREE.MathUtils.lerp(obj.rotation.z, tz, k);
}

/** Angular velocity of every spring-driven joint, kept between frames. */
const jointVel = new WeakMap<THREE.Object3D, THREE.Vector3>();

/**
 * Drive a joint's three Euler angles toward a target with a damped spring. Below critical damping the joint
 * overshoots and settles, so a strike carries follow-through instead of easing to a dead stop.
 */
function springRot(obj: THREE.Object3D, tx: number, ty: number, tz: number, omega: number, zeta: number, dt: number): void {
  let v = jointVel.get(obj);
  if (!v) {
    v = new THREE.Vector3();
    jointVel.set(obj, v);
  }
  // Fine enough steps that a long frame never destabilises a stiff spring
  const steps = Math.max(1, Math.ceil((dt * omega) / 0.4));
  const h = dt / steps;
  const k = omega * omega;
  const c = 2 * zeta * omega;
  for (let i = 0; i < steps; i++) {
    v.x += ((tx - obj.rotation.x) * k - v.x * c) * h;
    v.y += ((ty - obj.rotation.y) * k - v.y * c) * h;
    v.z += ((tz - obj.rotation.z) * k - v.z * c) * h;
    obj.rotation.x += v.x * h;
    obj.rotation.y += v.y * h;
    obj.rotation.z += v.z * h;
  }
}

function makeNameplateSprite(text: string): THREE.Sprite {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = 'rgba(16, 21, 20, 0.76)';
  ctx.strokeStyle = 'rgba(202, 176, 122, 0.65)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(12, 10, 232, 44, 6);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#eee4cb';
  ctx.font = 'bold 23px "KaiTi","STKaiti","Noto Serif SC",serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 128, 33);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: true, depthWrite: false });
  const sp = new THREE.Sprite(mat);
  sp.scale.set(0.95, 0.24, 1);
  return sp;
}

interface ClothChain {
  upper: THREE.Group;
  lower: THREE.Group;
  phase: number;
  /** Where the free section hangs when nothing stirs it (radians about x); a ponytail falls back toward the back. */
  restLower?: number;
}

/**
 * Tone of one hair strand: fine, slightly irregular stripes running down the hair. A smooth dark cap shades
 * like a helmet, its one highlight a polished dome; stripes break that into strands. `t` counts strands round
 * the head from the seam, and every strand keeps its own brightness all the way down.
 */
function strandShade(t: number, strands: number, spread: number): number {
  const index = ((Math.floor(t) % strands) + strands) % strands;
  const stripe = 0.5 + 0.5 * Math.sin(t * Math.PI * 2);
  const own = 0.5 + 0.5 * Math.sin(index * 12.9898);
  return 1 - spread + spread * 2 * (stripe * 0.65 + own * 0.35);
}

/** One pitch of strands everywhere, whatever the size of the part they lie on. */
const STRAND_PITCH = 0.00085;
const STRANDS_PER_TILE = 26;
const TILE_ALONG = 0.075;

/** Scale a part's uv so the strand normal map tiles at the one pitch: `around` is its girth, `along` its run. */
function tileStrands(geo: THREE.BufferGeometry, around: number, along: number): THREE.BufferGeometry {
  const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
  const across = around / (STRANDS_PER_TILE * STRAND_PITCH);
  const down = along / TILE_ALONG;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * across, uv.getY(i) * down);
  return geo;
}

/**
 * Hair a part: strands painted into its `color` attribute from its longitude about its own centre, and its uv
 * scaled to the strand normal map's pitch.
 */
function hairPart(geo: THREE.BufferGeometry, strands: number, around: number, along: number, spread = 0.2): THREE.BufferGeometry {
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const shade = new Float32Array(pos.count);
  for (let i = 0; i < pos.count; i++) {
    const t = (Math.atan2(pos.getX(i), pos.getZ(i)) / (Math.PI * 2) + 0.5) * strands;
    shade[i] = strandShade(t, strands, spread);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(shade, 1));
  return tileStrands(geo, around, along);
}

/**
 * Hair strands as a normal map: fine ridges running down the hair's length, each wandering a little as it goes.
 * A smooth cap throws one polished highlight; strands break it into lines, which is what makes hair read as hair.
 */
function strandNormal(texLib: TextureLibrary): THREE.Texture {
  return texLib.proceduralSized(
    'hair_strands',
    256,
    256,
    (ctx, w, h) => {
      const img = ctx.createImageData(w, h);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          // Both the wander and the strand count tile across the map's edges
          const v = y / h;
          const drift = Math.sin(v * Math.PI * 6 + Math.sin(v * Math.PI * 2) * 0.7) * 0.011;
          const s = (x / w + drift) * STRANDS_PER_TILE;
          const ridge = 0.5 + 0.5 * Math.cos(s * Math.PI * 2);
          const across = -Math.sin(s * Math.PI * 2) * (0.8 + 0.5 * ridge);
          const along = Math.cos(v * Math.PI * 6) * 0.12;
          const nx = across * 0.55;
          const len = Math.hypot(nx, along, 1);
          const o = (y * w + x) * 4;
          img.data[o] = ((nx / len) * 0.5 + 0.5) * 255;
          img.data[o + 1] = ((along / len) * 0.5 + 0.5) * 255;
          img.data[o + 2] = (0.5 / len + 0.5) * 255;
          img.data[o + 3] = 255;
        }
      }
      ctx.putImageData(img, 0, 0);
    },
    false,
  );
}

/**
 * A ponytail section: flat-oval in section like `hangingStrip`, but shaped from `topW` to `botW`, stranded
 * round its length and carrying a tonal gradient along it. Black hair lit only by its diffuse colour is a
 * silhouette; real hair shows a sheen band along its length, so a section is darker where it is gathered and
 * lighter through its middle.
 */
function hairLock(topW: number, botW: number, len: number, tipShade: number, strands: number): THREE.BufferGeometry {
  const geo = new THREE.CylinderGeometry(0.5 * topW, 0.5 * botW, len, strands * 2, 4);
  const pos = geo.getAttribute('position');
  const shade = new Float32Array(pos.count);
  for (let i = 0; i < pos.count; i++) {
    // 0 at the root, 1 at the tip. The positions are float32, so the end rings land a hair outside [0, 1]
    // and the fractional power below would turn that into NaN
    const t = THREE.MathUtils.clamp(0.5 - pos.getY(i) / len, 0, 1);
    const sheen = (0.62 + 0.9 * Math.sin(Math.PI * Math.pow(t, 0.7))) * (1 - t) + tipShade * t;
    const along = (Math.atan2(pos.getX(i), pos.getZ(i)) / (Math.PI * 2) + 0.5) * strands;
    shade[i] = sheen * strandShade(along, strands, 0.24);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(shade, 1));
  tileStrands(geo, (Math.PI * (topW + botW)) / 2, len);
  geo.translate(0, -len * 0.5, 0);
  geo.scale(1, 1, 0.68);
  return geo;
}

/**
 * A hanging length of cloth or hair: an elliptical tube `w` across and `thick` deep, drawn in to
 * `taper` of its width by its free end. A flat slab catches the sky as one grey sheet; a rounded one shades.
 */
function hangingStrip(w: number, thick: number, len: number, taper: number): THREE.BufferGeometry {
  const geo = new THREE.CylinderGeometry(0.5, 0.5 * taper, len, 10, 1);
  geo.translate(0, -len * 0.5, 0);
  geo.scale(w, 1, thick);
  return geo;
}

const STRIP_TAPER = 0.84;

function makeClothChain(
  w: number,
  len1: number,
  len2: number,
  thick: number,
  mat: THREE.Material,
  hemMat?: THREE.Material,
): ClothChain {
  const upper = new THREE.Group();
  const m1 = new THREE.Mesh(hangingStrip(w, thick, len1, STRIP_TAPER), mat);
  m1.castShadow = true;
  upper.add(m1);

  const lower = new THREE.Group();
  lower.position.y = -len1;
  const m2 = new THREE.Mesh(hangingStrip(w * STRIP_TAPER, thick, len2, STRIP_TAPER), mat);
  m2.castShadow = true;
  lower.add(m2);
  if (hemMat) {
    const hem = new THREE.Mesh(hangingStrip(w * STRIP_TAPER * 1.06, thick + 0.004, 0.042, 1), hemMat);
    hem.position.y = -len2 + 0.021;
    lower.add(hem);
  }
  upper.add(lower);
  return { upper, lower, phase: Math.random() * 6.28 };
}

/** Tailored cloth keeps its volume through the arm instead of flaring as a straight cone. */
function sleeveGeometry(top: number, bottom: number, length: number): THREE.BufferGeometry {
  const geo = new THREE.CylinderGeometry(top, bottom, length, 20, 5);
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const angle = Math.atan2(z, x);
    const t = 0.5 - y / length;
    const fullness = 1 + 0.11 * Math.sin(Math.PI * t) + 0.035 * Math.cos(5 * angle + 1.8 * t);
    pos.setXYZ(i, x * fullness, y, z * fullness - 0.009 * Math.sin(Math.PI * t));
  }
  geo.computeVertexNormals();
  return geo;
}

export function buildHumanoid(app: Appearance, label: string, texLib: TextureLibrary, closeUp = false, outfit: 'robe' | 'practice' = 'robe', identity = 'player'): HumanoidRig {
  const root = new THREE.Group();
  const practice = outfit === 'practice';
  const hScale = app.height / 1.72;
  const bScale = app.build;
  root.scale.set(bScale * hScale, hScale, bScale * hScale);

  const clothNorm = weaveNormal(texLib);
  const brocade = brocadePattern(texLib);

  const outerMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(app.robeOuter),
    normalMap: clothNorm,
    normalScale: new THREE.Vector2(0.34, 0.34),
    roughness: 0.86,
    metalness: 0.01,
  });
  const innerMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(app.robeInner),
    normalMap: clothNorm,
    normalScale: new THREE.Vector2(0.32, 0.32),
    roughness: 0.87,
    metalness: 0.01,
  });
  const trimMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(app.trim),
    roughnessMap: brocade,
    roughness: 0.68,
    metalness: 0.06,
  });
  const sashMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(app.sash),
    normalMap: clothNorm,
    normalScale: new THREE.Vector2(0.23, 0.23),
    roughness: 0.77,
    metalness: 0.02,
  });
  const skinMat = new THREE.MeshStandardMaterial({ color: new THREE.Color(app.skin), roughness: 0.6, metalness: 0.02 });
  skinMat.userData.skin = true;
  // Hair is dark and satin rather than glossy: a shinier black mirrors the sky and reads as grey. The data
  // colour is a near-black dye, lifted here so that sunlit hair still shows form.
  const hairMat = new THREE.MeshStandardMaterial({ color: new THREE.Color(app.hair).multiplyScalar(1.24), roughness: closeUp ? 0.82 : 0.59, metalness: 0 });
  // Flags the parts that take the strand normal map in the skin shader
  hairMat.userData.hair = true;
  // The cord that binds the topknot and the ponytail: one warm note against the hair
  const cordMat = new THREE.MeshStandardMaterial({ color: 0x8a2a24, roughness: 0.62, metalness: 0.02 });
  const bootMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(app.boots), roughness: 0.88, normalMap: clothNorm, normalScale: new THREE.Vector2(0.14, 0.14),
  });
  const soleMat = new THREE.MeshStandardMaterial({ color: bootMat.color.clone().multiplyScalar(0.67), roughness: 0.97 });
  const jadeMat = new THREE.MeshPhysicalMaterial({ color: 0x4f9c7c, roughness: 0.16, clearcoat: 0.95 });

  // Filled by the rigid-skin bake below: the two materials that make up the whole figure
  const flashMats: THREE.MeshStandardMaterial[] = [];

  // ------------------------------------------------------------------ Pelvis, waist wrap and split robe
  const pelvis = new THREE.Group();
  pelvis.position.y = 0.92;
  root.add(pelvis);

  const hipMesh = new THREE.Mesh(new THREE.LatheGeometry([
    new THREE.Vector2(0.115, -0.107), new THREE.Vector2(0.153, -0.081), new THREE.Vector2(0.169, -0.024),
    new THREE.Vector2(0.163, 0.032), new THREE.Vector2(0.151, 0.105),
  ], 24), outerMat);
  hipMesh.scale.set(1.12, 1, 0.8);
  hipMesh.castShadow = true;
  pelvis.add(hipMesh);

  // Broad silk waist sash (腰封) + carved jade clasp + twin 2-segment flowing ribbons
  const sashGeo = new THREE.LatheGeometry([
    [0.156, 0.006], [0.177, 0.006], [0.179, 0.012], [0.176, 0.022],
    [0.177, 0.038], [0.174, 0.043], [0.176, 0.052], [0.170, 0.079],
    [0.167, 0.084], [0.171, 0.094], [0.167, 0.124], [0.165, 0.130],
    [0.168, 0.135], [0.166, 0.141], [0.143, 0.141],
  ].map(([radius, y]) => new THREE.Vector2(radius, y)), 48);
  const sashPos = sashGeo.getAttribute('position');
  const sashShade = new Float32Array(sashPos.count);
  for (let i = 0; i < sashPos.count; i++) {
    const angle = Math.atan2(sashPos.getX(i), sashPos.getZ(i));
    const height = sashPos.getY(i);
    sashPos.setY(i, height + Math.sin(angle * 2 + 1.4 + height * 23) * 0.004);
    const edge = height < 0.016 || height > 0.133;
    sashShade[i] = edge ? 1.45 : 0.89 + 0.12 * Math.cos(2 * angle + height * 104);
  }
  sashGeo.computeVertexNormals();
  sashGeo.setAttribute('color', new THREE.BufferAttribute(sashShade, 1));
  const sash = new THREE.Mesh(sashGeo, sashMat);
  sash.scale.set(1.14, 1, 0.955);
  pelvis.add(sash);

  const claspMat = new THREE.MeshStandardMaterial({ color: 0x947a53, metalness: 0.69, roughness: 0.43 });
  const claspBand = new THREE.Mesh(new RoundedBoxGeometry(0.080, 0.054, 0.012, 3, 0.005), claspMat);
  claspBand.position.set(0.012, 0.075, 0.168);
  const buckle = new THREE.Mesh(new THREE.TorusGeometry(0.020, 0.0055, 10, 32), jadeMat);
  buckle.position.set(0.012, 0.075, 0.177);
  const claspPin = new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.007, 0.029, 12), claspMat);
  claspPin.rotation.x = Math.PI / 2;
  claspPin.position.set(0.012, 0.075, 0.173);
  pelvis.add(claspBand, buckle, claspPin);

  const tieMat = sashMat.clone();
  tieMat.color.lerp(trimMat.color, 0.17);
  const ribL = makeClothChain(0.035, practice ? 0.10 : 0.19, practice ? 0.08 : 0.17, 0.009, tieMat, claspMat);
  ribL.upper.position.set(-0.066, 0.02, closeUp ? 0.166 : 0.142);
  const ribR = makeClothChain(0.027, practice ? 0.08 : 0.13, practice ? 0.06 : 0.12, 0.008, tieMat);
  ribR.upper.position.set(-0.045, 0.02, closeUp ? 0.169 : 0.142);
  // The sash is tied behind: a knot there, with two ends hanging free over the robe's tail
  const sashKnot = new THREE.Mesh(new THREE.BoxGeometry(0.058, 0.05, 0.03), sashMat);
  sashKnot.position.set(0, 0.062, -0.15);
  const sashEndL = makeClothChain(0.036, practice ? 0.09 : 0.2, practice ? 0.07 : 0.19, 0.011, sashMat, tieMat);
  sashEndL.upper.position.set(-0.022, 0.04, -0.166);
  const sashEndR = makeClothChain(0.031, practice ? 0.075 : 0.17, practice ? 0.052 : 0.16, 0.011, tieMat);
  sashEndR.upper.position.set(0.026, 0.04, -0.166);
  pelvis.add(ribL.upper, ribR.upper, sashKnot, sashEndL.upper, sashEndR.upper);

  // Thin overlapping cloth leaves fold across their width. The front opening exposes separate trouser legs.
  const skirtPanels: { pivot: THREE.Group; angle: number }[] = [];
  const panels = practice ? 12 : closeUp ? 0 : 10;
  const facingMat = outerMat.clone();
  facingMat.color.lerp(innerMat.color, 0.20);
  for (let i = 1; i < panels; i++) {
    if (practice && i === 6) continue;
    const a = (i / panels) * Math.PI * 2;
    const pivot = new THREE.Group();
    const rx = Math.sin(a) * 0.165;
    const rz = Math.cos(a) * 0.132;
    pivot.position.set(rx, -0.002, rz);
    pivot.rotation.y = a;

    const openFront = i === 1 || i === panels - 1;
    const pW = practice ? 0.118 : openFront ? 0.13 : 0.142;
    const pLen = practice ? 0.16 + 0.066 * Math.abs(Math.sin(a)) : 0.55 + 0.054 * (1 - Math.cos(a));
    const panelGeo = new THREE.BoxGeometry(pW, pLen, 0.007, 6, closeUp ? 8 : 5);
    const panelPos = panelGeo.getAttribute('position') as THREE.BufferAttribute;
    const shade = new Float32Array(panelPos.count);
    for (let k = 0; k < panelPos.count; k++) {
      const x = panelPos.getX(k);
      const y = panelPos.getY(k);
      const t = 0.5 - y / pLen;
      const u = 2 * x / pW;
      const fold = Math.cos(u * 4.7 + a * 0.32 - t * 0.8);
      const curve = 0.015 * (1 - u * u) + (practice ? 0.018 : 0.057) * t * t;
      panelPos.setXYZ(k, x * (1 + 0.14 * t), y + 0.022 * t * t * u * u,
        panelPos.getZ(k) + curve + 0.008 * fold * t);
      const turnedHem = THREE.MathUtils.smoothstep(t, 0.90, 1.0);
      shade[k] = 0.98 - 0.10 * turnedHem + 0.052 * fold;
    }
    panelGeo.computeVertexNormals();
    panelGeo.setAttribute('color', new THREE.BufferAttribute(shade, 1));
    const panel = new THREE.Mesh(panelGeo, openFront && !practice ? facingMat : outerMat);
    panel.position.y = -pLen * 0.5;
    panel.castShadow = true;
    pivot.add(panel);
    pelvis.add(pivot);
    skirtPanels.push({ pivot, angle: a });
  }

  // Flowing 2-segment split rear robe tail
  const coatTail = makeClothChain(0.174, 0.28, 0.28, 0.013, outerMat);
  coatTail.upper.position.set(0, 0.01, -0.145);
  if (!practice) pelvis.add(coatTail.upper);

  // ------------------------------------------------------------------ Spine & Chest (Layered Hanfu)
  const spine = new THREE.Group();
  spine.position.y = 0.12;
  pelvis.add(spine);

  const chestW = app.feminine ? 0.162 : closeUp ? (identity === 'fangyuan' ? 0.169 : 0.179) : 0.195;
  // The robe's upper body turned on a lathe: waist, chest, and a shoulder that rolls in toward the neck
  const torsoProfile = [
    [0.146, 0],
    [0.152, 0.09],
    [0.168, 0.19],
    [0.188, 0.29],
    [chestW * 0.98, 0.37],
    [chestW * 0.86, 0.42],
    [0.1, 0.455],
    [0.062, 0.465],
  ].map(([radius, y]) => new THREE.Vector2(radius, y));
  if (!closeUp) {
    const chest = new THREE.Mesh(new THREE.LatheGeometry(torsoProfile, 28), outerMat);
    chest.scale.set(1.1, 1, 0.72);
    chest.castShadow = true;
    spine.add(chest);
  }

  const lining = innerMat.clone();
  lining.color.lerp(new THREE.Color(0x75634d), 0.72);
  const collarFacing = outerMat.clone();
  collarFacing.color.lerp(lining.color, 0.17);
  const collarBand = new THREE.Mesh(
    new THREE.CylinderGeometry(0.059, 0.078, 0.048, 36, 1, true, closeUp ? 0.68 : 0.55, Math.PI * 2 - (closeUp ? 1.36 : 1.10)),
    collarFacing,
  );
  collarBand.scale.set(1.08, 1, closeUp ? 1.12 : 0.97);
  collarBand.position.set(0, 0.468, closeUp ? -0.016 : -0.002);
  collarBand.castShadow = true;
  spine.add(collarBand);
  if (closeUp) {
    const underCloth = collarFacing.clone();
    underCloth.color.lerp(outerMat.color, 0.57);
    const folded = new THREE.LatheGeometry([
      new THREE.Vector2(0.036, 0.471), new THREE.Vector2(0.055, 0.481),
      new THREE.Vector2(0.057, 0.481), new THREE.Vector2(0.059, 0.476),
      new THREE.Vector2(0.073, 0.448), new THREE.Vector2(0.079, 0.428),
    ].reverse(), 48);
    const collarPos = folded.getAttribute('position');
    for (let i = 0; i < collarPos.count; i++) {
      const front = THREE.MathUtils.smoothstep(collarPos.getZ(i), 0, 0.065);
      collarPos.setY(i, collarPos.getY(i) - front * (0.014 + 0.006 * Math.sin(collarPos.getX(i) * 62)));
    }
    folded.computeVertexNormals();
    const underCollar = new THREE.Mesh(folded, underCloth);
    underCollar.scale.set(0.96, 1, 0.97);
    underCollar.position.z = -0.016;
    spine.add(underCollar);
  }

  const shoulderRadius = chestW * 1.08;
  const torsoDepth = (x: number, y: number): number => {
    let z = 0;
    for (let i = 1; i < torsoProfile.length; i++) {
      const lo = torsoProfile[i - 1];
      const hi = torsoProfile[i];
      if (y < lo.y || y > hi.y) continue;
      const radius = THREE.MathUtils.lerp(lo.x, hi.x, (y - lo.y) / (hi.y - lo.y));
      z = 0.72 * Math.sqrt(Math.max(0, radius * radius - (x / 1.1) ** 2));
      break;
    }
    if (!closeUp && y >= 0.405) {
      const shoulder = shoulderRadius ** 2 - (x / 1.07) ** 2 - ((y - 0.405) / 0.26) ** 2;
      z = Math.max(z, 0.657 * Math.sqrt(Math.max(0, shoulder)));
    }
    return z;
  };

  // Crossed facing follows the shell. The upper panel curves across the chest and slips under the sash.
  const lapel = (points: readonly [number, number, number][], upper: boolean): void => {
    const path = new THREE.CatmullRomCurve3(points.map(([x, y, z]) => new THREE.Vector3(x, y, z)));
    const strip = (edge: boolean): void => {
      const across = edge ? 2 : closeUp ? 14 : 6;
      const rows = closeUp ? (upper ? 132 : 58) : 20;
      const geo = new THREE.PlaneGeometry(1, 1, across, rows);
      const pos = geo.getAttribute('position') as THREE.BufferAttribute;
      const tint = new Float32Array(pos.count);
      for (let row = 0; row <= rows; row++) {
        const along = row / rows;
        const t = along * (edge ? (upper ? 0.53 : 0.83) : 1);
        const centre = path.getPointAt(t);
        const tangent = path.getTangentAt(t);
        const perpendicular = new THREE.Vector2(-tangent.y, tangent.x).normalize();
        const edgeFade = 1 - 0.92 * THREE.MathUtils.smoothstep(along, 0.70, 1);
        const width = 0.017 - 0.009 * THREE.MathUtils.smoothstep(t, 0.78, 1);
        for (let col = 0; col <= across; col++) {
          const cross = col / across;
          const edgeOffset = upper ? -0.77 - 0.18 * (1 - cross) * edgeFade : 0.77 + 0.18 * cross * edgeFade;
          const u = edge ? edgeOffset : 2 * cross - 1;
          const x = centre.x + perpendicular.x * u * width;
          const y = centre.y + perpendicular.y * u * width;
          const bias = Math.sin(t * (upper ? 108 : 47) + 5.8 * Math.abs(u));
          const fold = (0.004 + (closeUp ? 0.00035 * bias : 0)) * (1 - u * u);
          const lift = upper ? 0.004 : 0.0015;
          const seam = THREE.MathUtils.smoothstep(y, 0.413, 0.465);
          let surface = THREE.MathUtils.lerp(torsoDepth(x, y), centre.z, seam);
          if (closeUp) {
            const overlap = THREE.MathUtils.smoothstep(y, 0.42, 0.46);
            surface = Math.max(surface, torsoDepth(x, y) + 0.002, overlap * (0.047 - 0.4 * Math.abs(x)));
          }
          pos.setXYZ(row * (across + 1) + col, x, y, surface + lift + fold + (edge ? 0.0017 : 0));
          const groove = Math.exp(-(((Math.abs(u) - 0.70) / 0.078) ** 2));
          tint[row * (across + 1) + col] = edge ? 0.85 : 1.03 - 0.30 * groove - 0.31 * u * u + 0.085 * bias;
        }
      }
      if (closeUp) geo.setAttribute('color', new THREE.BufferAttribute(tint, 1));
      geo.computeVertexNormals();
      const mesh = new THREE.Mesh(geo, edge ? lining : collarFacing);
      mesh.castShadow = !edge;
      spine.add(mesh);
    };
    strip(false);
    strip(true);
  };
  lapel([
    [-0.044, 0.491, 0.030], [-0.049, 0.446, 0.075], [-0.047, 0.409, 0.122],
    [-0.021, 0.365, 0.133], [0.001, 0.337, 0.129],
  ], false);
  lapel([
    [0.044, 0.491, 0.030], [0.049, 0.449, 0.074], [0.048, 0.412, 0.121],
    [0.025, 0.368, 0.132], [-0.020, 0.310, 0.130], [-0.066, 0.239, 0.114],
    [-0.100, 0.142, 0.088], [-0.116, 0.012, 0.071],
  ], true);

  // Rounded tailored shoulder drape
  if (!closeUp) {
    const mantle = new THREE.Mesh(new THREE.SphereGeometry(shoulderRadius, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.5), outerMat);
    mantle.scale.set(1.07, 0.26, 0.657);
    mantle.position.y = 0.405;
    mantle.castShadow = true;
    spine.add(mantle);
  }

  // ------------------------------------------------------------------ Neck, Head & 2-Segment Flowing Hair
  const neck = new THREE.Group();
  neck.position.y = 0.45;
  spine.add(neck);

  if (!closeUp) {
    const neckCyl = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.053, 0.127, 18), skinMat);
    neckCyl.scale.z = 0.9;
    neckCyl.position.set(0, 0.058, -0.008);
    neck.add(neckCyl);
  }

  const head = new THREE.Group();
  head.position.y = closeUp ? 0.176 : 0.19;
  neck.add(head);

  const isFang = identity === 'fangyuan';
  const fitted = closeUp ? makeFittedPortrait(app, label, isFang) : null;
  const headMesh = fitted?.head ?? makePortrait(app, label, closeUp);
  head.add(headMesh);
  if (fitted) {
    head.add(...fitted.pivots, fitted.brows);
    fitted.bindNeck(head, neck);
  }
  else head.add(makeEar(-1, skinMat), makeEar(1, skinMat));
  if (fitted?.hairline) head.add(fitted.hairline);

  if (app.elderly && !app.feminine) {
    const beard = new THREE.Mesh(hairLock(0.070, 0.006, 0.143, 0.53, 24), hairMat);
    beard.rotation.x = -0.18;
    beard.position.set(0, -0.101, 0.074);
    head.add(beard);
    for (const side of [-1, 1]) {
      const tuft = new THREE.Mesh(hairLock(0.029, 0.003, 0.111, 0.56, 12), hairMat);
      tuft.rotation.set(-0.20, side * 0.19, -side * 0.28);
      tuft.position.set(side * 0.026, -0.095, 0.064);
      head.add(tuft);
    }
  }

  const hairChains: ClothChain[] = [];
  let combedHair: THREE.Mesh | undefined;
  if (app.hairStyle !== 'bald') {
    if (fitted?.scalp) {
      const hair = new THREE.Mesh(hairPart(fitted.scalp, 102, 0.58, 0.19, 0.04), hairMat);
      hair.castShadow = true;
      head.add(hair);
      combedHair = dressHair(head, hair, cordMat, isFang, app.hairStyle !== 'looseLong');
    } else {
    // The cap stops above the nape and the brow, leaving the face and the neck clear of it. It is fine enough
    // to carry the strands
    const capGeo = new THREE.SphereGeometry(0.121, 128, 20, 0, Math.PI * 2, 0, Math.PI * 0.36);
    const capPos = capGeo.getAttribute('position');
    const capUv = capGeo.getAttribute('uv');
    for (let i = 0; i < capPos.count; i++) {
      const x = capPos.getX(i);
      const y = capPos.getY(i);
      const z = capPos.getZ(i);
      const a = Math.atan2(x, z);
      const front = Math.max(0, Math.cos(a));
      const temple = 0.013 * Math.exp(-(((Math.abs(a) - 0.92) / 0.27) ** 2));
      const crest = -0.020 + 0.010 * front - 0.005 * Math.sin(a * 3 + 0.2) * front;
      capPos.setY(i, y + (crest + temple) * (1 - capUv.getY(i)) ** 3);
    }
    capGeo.computeVertexNormals();
    const cap = new THREE.Mesh(hairPart(capGeo, 64, 0.66, 0.147), hairMat);
    cap.scale.set(0.96, 1.1, 1.02);
    cap.position.set(0, 0.014, -0.012);
    cap.castShadow = true;
    head.add(cap);
    // The back of the head below the cap, from temple to temple, as far down as the nape
    const occiput = new THREE.Mesh(hairPart(new THREE.SphereGeometry(0.121, 64, 10, Math.PI, Math.PI, Math.PI * 0.3, Math.PI * 0.5), 64, 0.33, 0.2), hairMat);
    occiput.scale.copy(cap.scale);
    occiput.position.copy(cap.position);
    occiput.castShadow = true;
    head.add(occiput);

    for (const sx of [-1, 1]) {
      // Sideburns in front of the ears, short and tucked in toward the jaw so they do not show as points
      // past the silhouette from behind
      const bang = new THREE.Mesh(hairLock(0.027, 0.004, 0.075, 0.64, 14), hairMat);
      bang.rotation.set(-0.13, 0, sx * 0.17);
      bang.position.set(sx * 0.086, 0.040, 0.052);
      head.add(bang);
    }
    }

    if (!fitted && (app.hairStyle === 'topknot' || app.hairStyle === 'topknotLong' || app.hairStyle === 'topknotPin' || app.hairStyle === 'bun')) {
      // Hair drawn up from the crown into a small knot: a low cone rises out of the cap, a cord binds its
      // root, and the knot stands on that. A ball set straight on the head reads as a hat.
      const big = app.hairStyle === 'bun';
      const knotR = big ? 0.048 : 0.033;
      const pull = new THREE.Mesh(hairPart(new THREE.CylinderGeometry(knotR * 1.08, 0.09, 0.052, 48, 3, true), 48, 0.4, 0.052, 0.16), hairMat);
      pull.position.set(0, 0.122, -0.02);
      pull.castShadow = true;
      const knotY = 0.15 + knotR * (big ? 0.9 : 1.25);
      const knot = new THREE.Mesh(hairPart(new THREE.SphereGeometry(knotR, 24, 16), 24, 0.2, 0.1), hairMat);
      knot.scale.set(0.95, big ? 1.1 : 1.4, 0.95);
      knot.position.set(0, knotY, -0.02);
      knot.castShadow = true;
      const crown = new THREE.Mesh(new THREE.CylinderGeometry(knotR * 1.1, knotR * 1.02, 0.026, 20, 1, true), big ? trimMat : cordMat);
      crown.position.set(0, 0.154, -0.02);
      head.add(pull, knot, crown);
      if (app.hairStyle === 'topknotPin') {
        const pin = new THREE.Mesh(new THREE.CylinderGeometry(0.007, 0.007, 0.2, 6), jadeMat);
        pin.rotation.z = Math.PI * 0.5;
        pin.position.set(0, knotY, -0.02);
        head.add(pin);
      }
    }

    if (app.hairStyle === 'topknotLong' || app.hairStyle === 'looseLong') {
      // A tail off the nape: hair gathered off the back of the skull, bound in a cord, then falling free in
      // two swinging sections that thin toward the tip and hang back in toward the spine
      const tied = app.hairStyle === 'topknotLong';
      const gather = new THREE.Mesh(hairLock(fitted ? 0.080 : tied ? 0.108 : 0.14, fitted ? 0.049 : tied ? 0.068 : 0.09, 0.085, 0.7, 40), hairMat);
      gather.position.set(0, 0.05, fitted ? -0.096 : -0.112);
      gather.rotation.x = 0.2;
      gather.castShadow = true;
      head.add(gather);

      const tail: ClothChain = {
        upper: new THREE.Group(),
        lower: new THREE.Group(),
        phase: isFang ? 1.9 : 0.7,
        restLower: -0.3,
      };
      const upper = new THREE.Mesh(hairLock(tied ? 0.072 : 0.094, tied ? 0.058 : 0.066, 0.22, 0.9, 28), hairMat);
      upper.castShadow = true;
      tail.upper.add(upper);
      const lower = new THREE.Mesh(hairLock(tied ? 0.058 : 0.066, 0.02, 0.25, 0.62, 28), hairMat);
      lower.castShadow = true;
      tail.lower.add(lower);
      if (fitted) {
        upper.scale.set(0.7, 1, 0.7);
        lower.scale.set(0.7, 1, 0.7);
        dressTail(tail.upper, tail.lower, hairMat, isFang);
      }
      tail.lower.position.y = -0.22;
      tail.upper.add(tail.lower);
      tail.upper.position.set(0, -0.035, fitted ? -0.111 : -0.129);
      tail.upper.rotation.x = 0.2;
      tail.lower.rotation.x = tail.restLower ?? 0;
      head.add(tail.upper);
      hairChains.push(tail);

      if (tied) {
        const tie = new THREE.Mesh(new THREE.TorusGeometry(0.0365, 0.0062, 8, 24), cordMat);
        tie.scale.set(1, 0.62, 1);
        tie.rotation.x = Math.PI * 0.5 + 0.2;
        tie.position.set(0, -0.033, fitted ? -0.111 : -0.129);
        if (fitted) tie.scale.multiplyScalar(0.76);
        head.add(tie);
      }
    }
  }

  // ------------------------------------------------------------------ Arms + Wide Hanfu Sleeves + Martial Arc Ribbon
  const makeArm = (side: -1 | 1) => {
    const shoulder = new THREE.Group();
    shoulder.position.set(side * (chestW * 0.92 + 0.03), closeUp ? 0.379 : 0.39, 0);
    spine.add(shoulder);

    const elbow = new THREE.Group();
    elbow.position.y = -0.28;
    shoulder.add(elbow);

    if (!closeUp) {
      const deltoid = new THREE.Mesh(new THREE.SphereGeometry(0.055, 16, 12), outerMat);
      deltoid.scale.set(1.05, 0.98, 0.93);
      deltoid.position.set(-side * 0.01, -0.006, 0);
      const upper = new THREE.Mesh(sleeveGeometry(0.057, 0.063, 0.29), outerMat);
      upper.position.y = -0.14;
      shoulder.add(deltoid, upper);
      const sleeveEnd = practice ? 0.064 : 0.085;
      const sleeve = new THREE.Mesh(sleeveGeometry(0.065, sleeveEnd, 0.28), outerMat);
      sleeve.scale.set(0.91, 1, practice ? 1.06 : 1.17);
      sleeve.position.set(0, -0.13, -0.018);
      const cuff = new THREE.Mesh(new THREE.CylinderGeometry(sleeveEnd + 0.002, sleeveEnd + 0.005, 0.022, 20), trimMat);
      cuff.scale.copy(sleeve.scale);
      cuff.position.set(0, -0.265, -0.018);
      elbow.add(sleeve, cuff);
    }

    // The sleeve's hanging pouch: cloth below the forearm that swings a beat behind the arm
    const drape = makeClothChain(0.076, 0.084, 0.073, 0.013, outerMat);
    drape.upper.position.set(0, -0.217, -0.062);
    if (!practice && !closeUp) elbow.add(drape.upper);

    const wrist = new THREE.Group();
    wrist.position.set(0, -0.249, 0);
    elbow.add(wrist);
    const fingers = fitted ? makeFittedHand(side, headMesh.material, wrist) : null;
    const palm = fingers?.palm;
    if (palm) {
      wrist.add(palm);
    } else {
      const hand = new THREE.Mesh(new RoundedBoxGeometry(0.04, 0.092, 0.058, 2, 0.012), skinMat);
      hand.position.set(0, -0.061, 0.01);
      const thumb = new THREE.Mesh(new THREE.BoxGeometry(0.017, 0.042, 0.021), skinMat);
      thumb.position.set(-side * 0.026, -0.049, 0.022);
      thumb.rotation.z = side * 0.55;
      wrist.add(hand, thumb);
    }

    const palmGlow = new THREE.Mesh(
      new THREE.TorusGeometry(0.024, 0.005, 6, 14, Math.PI * 1.3),
      new THREE.MeshBasicMaterial({ color: 0x72ccff }),
    );
    palmGlow.position.set(-side * 0.024, -0.061, 0.02);
    palmGlow.rotation.y = side * Math.PI * 0.5;
    palmGlow.visible = false;
    markOverlay(palmGlow);
    wrist.add(palmGlow);

    // Joint-space anchor at the palm centre (survives the rigid-skin bake as a pure transform)
    const handAnchor = new THREE.Object3D();
    handAnchor.position.set(0, -0.061, 0.01);
    wrist.add(handAnchor);

    return { shoulder, elbow, wrist, palm, fingers: fingers?.joints, hand: handAnchor, palmGlow, drape };
  };

  const armL = makeArm(-1);
  const armR = makeArm(1);
  if (closeUp) spine.add(makeRobeJacket(spine, pelvis, [armL, armR], torsoProfile, outerMat, practice));

  // Hand-following motion trail: rebuilt each frame from the striking hand's real world-space path
  const trail = new MotionTrail({ life: 0.16, seed: Math.random() * 8 });
  markOverlay(trail.mesh);
  root.add(trail.mesh);

  // World-space scratch for the trail sampling
  const handWorld = new THREE.Vector3();
  const shoulderWorld = new THREE.Vector3();
  const lastHand = new THREE.Vector3(NaN, NaN, NaN);
  const motionDir = new THREE.Vector3(0, 0, 1);
  const widthDir = new THREE.Vector3();
  const tipWorld = new THREE.Vector3();

  // ------------------------------------------------------------------ Legs, Knees & Ankles (Toe-Off Stride!)
  const makeLeg = (side: -1 | 1) => {
    const hip = new THREE.Group();
    hip.position.set(side * 0.095, -0.04, 0);
    pelvis.add(hip);

    const thigh = new THREE.Mesh(sleeveGeometry(0.072, 0.053, 0.441), sashMat);
    thigh.position.y = -0.22;
    thigh.castShadow = true;
    hip.add(thigh);

    const knee = new THREE.Group();
    knee.position.y = -0.44;
    hip.add(knee);
    const kneeCloth = new THREE.Mesh(new THREE.SphereGeometry(0.054, 14, 10), sashMat);
    kneeCloth.scale.set(1, 0.89, 0.92);
    kneeCloth.castShadow = true;
    knee.add(kneeCloth);

    const shin = new THREE.Mesh(new THREE.LatheGeometry([
      new THREE.Vector2(0.036, -0.4), new THREE.Vector2(0.043, -0.36), new THREE.Vector2(0.043, -0.29),
      new THREE.Vector2(0.051, -0.19), new THREE.Vector2(0.054, -0.105), new THREE.Vector2(0.049, -0.01),
    ], 18), bootMat);
    shin.castShadow = true;
    knee.add(shin);

    const ankle = new THREE.Group();
    ankle.position.y = -0.4;
    knee.add(ankle);

    const length = soleDimensions.toe - soleDimensions.heel;
    const centre = (soleDimensions.toe + soleDimensions.heel) * 0.5;
    const footShape = new RoundedBoxGeometry(0.096, 0.055, length - 0.005, 6, 0.025);
    const footPos = footShape.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < footPos.count; i++) {
      const z = footPos.getZ(i);
      const heel = 1 - THREE.MathUtils.smoothstep(z, -0.10, 0.012);
      const toe = THREE.MathUtils.smoothstep(z, 0.03, 0.103);
      footPos.setX(i, footPos.getX(i) * (1 - 0.21 * heel - 0.08 * toe));
      const upper = THREE.MathUtils.smoothstep(footPos.getY(i), -0.022, 0.023);
      const instep = 1 - THREE.MathUtils.smoothstep(z, -0.101, 0.049);
      footPos.setY(i, footPos.getY(i) + upper * (0.045 * instep - 0.011 * toe) + 0.006 * toe);
    }
    footShape.computeVertexNormals();
    const foot = new THREE.Mesh(footShape, bootMat);
    foot.position.set(0, -0.012, centre);
    foot.castShadow = true;
    const sole = new THREE.Mesh(new RoundedBoxGeometry(0.096, 0.018, length, 3, 0.008), soleMat);
    sole.position.set(0, 0.009 - soleDimensions.depth, centre);
    sole.castShadow = true;
    ankle.add(foot, sole);

    return { hip, knee, ankle };
  };

  const legL = makeLeg(-1);
  const legR = makeLeg(1);
  if (closeUp && !practice) pelvis.add(makeRobeSkirt(pelvis, legL.hip, legR.hip, outerMat));

  let nameplate = makeNameplateSprite(label);
  nameplate.position.set(0, 2.02, 0);
  nameplate.visible = false;
  markOverlay(nameplate);
  root.add(nameplate);

  // The strength buff has a foot sigil. Defensive Gu affect exposed skin instead.
  const auraUniforms: Record<string, THREE.IUniform> = {
    uColor: { value: new THREE.Color(0x7ef0c8) },
    uOpacity: { value: 0 },
    uTime: { value: 0 },
  };
  const auraMesh = new THREE.Mesh(
    new THREE.RingGeometry(0.42, 0.56, 48),
    new THREE.ShaderMaterial({
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: AURA_FRAG,
      uniforms: auraUniforms,
      transparent: true,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
  );
  auraMesh.rotation.x = -Math.PI * 0.5;
  auraMesh.position.y = 0.06;
  markOverlay(auraMesh);
  root.add(auraMesh);

  // ------------------------------------------------------------------ Rigid-skin bake
  // Collapse the ~60 primitive parts into two draw calls (body + face) sharing one skeleton. The joint groups
  // above become the bones, so every dampRot()/cloth chain below keeps animating exactly as before.
  const bodyMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 1,
    metalness: 0,
    normalMap: clothNorm,
    normalScale: new THREE.Vector2(0.38, 0.38),
  });
  const guardSurface = new THREE.Vector4(0, 0, 0, 0);
  const guardTint = new THREE.Color();
  applySurfaceAttribute(bodyMat, guardSurface, guardTint, strandNormal(texLib));
  const headSkinMat = headMesh.material;
  headSkinMat.userData.skin = true;
  applySurfaceAttribute(headSkinMat, guardSurface, guardTint);
  const baked = bakeRigidSkinned(
    root,
    [
      { material: headSkinMat, test: (m) => m === headMesh || m === armL.palm || m === armR.palm },
      ...(fitted ? [{ material: fitted.eye, test: (m: THREE.Mesh) => fitted.eyes.some((eye) => eye === m) }] : []),
      {
        material: bodyMat,
        test: () => true,
        surface: (m) => [m.roughness, m.metalness, m.userData.hair ? 0.20 / 0.38 : m.normalMap && m.normalScale ? m.normalScale.x / 0.38 : 0],
      },
    ],
    new Set<THREE.Object3D>([nameplate, auraMesh, trail.mesh, armL.palmGlow, armR.palmGlow,
      ...(fitted ? [fitted.brows] : []),
      ...(combedHair ? [combedHair] : []),
      ...(fitted?.hairline ? [fitted.hairline] : [])]),
  );
  flashMats.push(bodyMat, headSkinMat);
  if (fitted) headSkinMat.color.setHex(0xffffff);
  const expression = baked.meshes.find(mesh => mesh.material === headSkinMat)?.morphTargetInfluences;

  let time = 0;
  let stridePhase = 0;
  let deathRoll = 0;
  let dodgeWeight = 0;
  let fallHeight = 0, fallPitch = 0;
  let prevState: CombatState = 'idle';
  let comboIdx = 0;
  let smoothSpeed = 0;
  let smoothTurn = 0;

  const physicsNodes = [
    ['pelvis', pelvis], ['torso', spine],
    ['leftThigh', legL.hip], ['leftShin', legL.knee], ['leftFoot', legL.ankle],
    ['rightThigh', legR.hip], ['rightShin', legR.knee], ['rightFoot', legR.ankle],
  ] as const;
  const worldRotation = new THREE.Quaternion();

  return {
    root,
    get nameplate() { return nameplate; },
    applyPhysicsPose(pose: HumanPose): void {
      // Body frames are solved in world space. Recover each local transform in parent-first order.
      for (const [segment, node] of physicsNodes) {
        const parent = node.parent!;
        const { position, rotation } = pose[segment];
        parent.worldToLocal(node.position.set(position.x, position.y, position.z));
        parent.getWorldQuaternion(worldRotation).invert();
        node.quaternion.set(rotation.x, rotation.y, rotation.z, rotation.w).premultiply(worldRotation);
      }
    },
    setLabelVisible(visible: boolean, text?: string): void {
      if (text && text !== label) {
        root.remove(nameplate);
        nameplate.material.map?.dispose();
        nameplate.material.dispose();
        label = text;
        nameplate = makeNameplateSprite(label);
        nameplate.position.set(0, 2.02, 0);
        markOverlay(nameplate);
        root.add(nameplate);
      }
      nameplate.visible = visible;
    },
    update(inp: HumanoidAnimInput): void {
      const dt = Math.min(0.05, inp.dt);
      time += dt;
      if (fitted && expression) {
        const focus = inp.combatState === 'windup' || inp.combatState === 'active';
        const phase = (time + (isFang ? 0.14 : 0)) % (isFang ? 3.71 : 4.29);
        const close = THREE.MathUtils.smoothstep(phase, 0.94, 1.025);
        const open = THREE.MathUtils.smoothstep(phase, 1.063, 1.203);
        const reflex = THREE.MathUtils.smoothstep(inp.hitFlash, 0.01, 0.13);
        expression[0] = inp.alive ? Math.max(reflex, (close - open) * (focus ? 0.18 : 1)) : 1;
        expression[1] = damp(expression[1], focus ? 0.83 : reflex * 0.85 + (isFang ? 0.25 : 0.04), 12, dt);
        // Small fixations lead head turns. Eye pivots share the authored eyeball centres.
        const drift = Math.sin(time * 2.67 + (isFang ? 3.1 : 0)) > 0.25 ? 0.064 : -0.034;
        const yaw = THREE.MathUtils.clamp(inp.turnRate * 0.09, -0.21, 0.21) + (focus ? 0 : drift);
        for (const pivot of fitted.pivots) {
          pivot.rotation.y = damp(pivot.rotation.y, yaw - Math.sign(pivot.position.x) * 0.014, 19, dt);
          pivot.rotation.x = damp(pivot.rotation.x, (isFang ? 0.03 : -0.012) + 0.019 * Math.sin(2.31 * time), 12, dt);
        }
      }

      if (!inp.alive || inp.combatState === 'dead') {
        guardSurface.set(0, 0, 0, 0);
        auraMesh.visible = false;
        for (const material of flashMats) material.emissiveIntensity = 0;
        if (!deathRoll) {
          fallHeight = pelvis.position.y;
          fallPitch = pelvis.rotation.x;
        }
        // Roll back about the supporting heels, then settle the shoulders and hands.
        deathRoll = Math.min(1, deathRoll + dt / 0.72);
        const roll = THREE.MathUtils.smoothstep(deathRoll, 0, 0.91);
        const pitch = roll * Math.PI * 0.5;
        pelvis.position.y = 0.151 + (fallHeight - 0.151) * Math.cos(pitch);
        pelvis.position.z = -0.78 * Math.sin(pitch);
        dampRot(pelvis, 0, 0, 0, 10, dt);
        pelvis.rotation.x = fallPitch * (1 - roll) - pitch;
        dampRot(spine, -0.035 * roll, 0, 0, 12, dt);
        dampRot(head, 0.06, 0.21, 0, 9, dt);
        const brace = Math.sin(Math.PI * roll);
        dampRot(armL.shoulder, 0.14 - 0.39 * brace, 0, -0.61, 9, dt);
        dampRot(armR.shoulder, 0.11 - 0.57 * brace, 0, 0.83, 9, dt);
        dampRot(armL.elbow, -0.083 - 0.38 * brace, 0, 0, 10, dt);
        dampRot(armR.elbow, -0.041 - 0.50 * brace, 0, 0, 10, dt);
        for (const [side, leg] of [[-1, legL], [1, legR]] as const) {
          dampRot(leg.hip, -0.11 - 0.35 * brace, 0, side * 0.09, 14, dt);
          dampRot(leg.knee, 0.399 + 0.56 * brace, 0, 0, 14, dt);
          dampRot(leg.ankle, 0.10, side * 0.24, 0, 11, dt);
        }
        settleFall(root, pelvis, [legL, legR], inp.groundHeight);
        for (const tail of hairChains) {
          dampRot(tail.upper, -0.08, 0, -0.92 * roll, 13, dt);
          dampRot(tail.lower, 0, 0, -0.35 * roll, 11, dt);
        }
        trail.reset();
        return;
      }
      deathRoll = 0;
      pelvis.position.z = 0;

      // Cycle 3-hit martial combo cleanly on each new windup
      if (inp.combatState === 'windup' && prevState !== 'windup') {
        comboIdx = (comboIdx + 1) % 3;
      }
      const enteredActive = inp.combatState === 'active' && prevState !== 'active';
      prevState = inp.combatState;

      // Smooth velocity & turning bank
      // Teleports and zone changes must not feed hundreds of metres per second into the gait.
      const locomotionSpeed = inp.speed <= 12 ? inp.speed : 0;
      smoothSpeed = damp(smoothSpeed, locomotionSpeed, 13, dt);
      smoothTurn = damp(smoothTurn, THREE.MathUtils.clamp(inp.turnRate, -4, 4), 10, dt);

      const moveW = THREE.MathUtils.clamp(smoothSpeed / 4.2, 0, 1.55);
      const sprintW = THREE.MathUtils.clamp((smoothSpeed - 4.4) / 2.6, 0, 1);
      // Advance by distance actually covered. Increase stride with speed instead of cycling a walk faster.
      const strideLen = hScale * (1.32 + 1.12 * THREE.MathUtils.smoothstep(smoothSpeed, 0.8, 4.2) + 0.79 * sprintW);
      stridePhase = (stridePhase + (locomotionSpeed * dt) / strideLen) % 1;

      const sSin = -Math.cos(stridePhase * Math.PI * 2);
      const sCos = Math.sin(stridePhase * Math.PI * 2);
      const walkAmp = Math.min(1.05, moveW) * (0.64 + sprintW * 0.24);

      // Base locomotion target pose
      const breath = Math.sin(time * 2.15) * 0.004;
      const runBob = (0.5 + 0.5 * Math.cos(4 * Math.PI * (stridePhase + 0.12))) * (0.024 + sprintW * 0.029);
      let pelY = 0.922 + breath + (runBob - 0.078) * Math.min(1, moveW);
      let pelRx = moveW * (0.045 + sprintW * 0.06);
      let pelRy = sSin * 0.08 * Math.min(1, moveW);
      let pelRz = -smoothTurn * 0.065 * Math.min(1, moveW);

      let spRx = moveW * (0.09 + sprintW * 0.12);
      let spRy = -sSin * 0.12 * Math.min(1, moveW);
      let spRz = -smoothTurn * 0.05;

      let hRx = Math.sin(time * 0.9) * 0.03;
      let hRy = THREE.MathUtils.clamp(smoothTurn * 0.16, -0.35, 0.35);

      const rest = closeUp ? 1 - THREE.MathUtils.clamp(moveW, 0, 1) : 0;
      let lShRx = -sSin * walkAmp * 0.88 + rest * 0.113;
      let lShRy = 0;
      let lShRz = -0.073 - moveW * 0.035;
      let lElRx = -0.22 - Math.max(0, sSin) * walkAmp * 0.65 - sprintW * 0.45 - rest * 0.102;

      let rShRx = sSin * walkAmp * 0.88 + rest * 0.048;
      let rShRy = 0;
      let rShRz = 0.073 + moveW * 0.035;
      let rElRx = -0.22 - Math.max(0, -sSin) * walkAmp * 0.65 - sprintW * 0.45;

      let lHipRx = sSin * walkAmp;
      let rHipRx = -sSin * walkAmp;
      let lKneeRx = Math.max(0, -sCos) * walkAmp * 1.18;
      let rKneeRx = Math.max(0, sCos) * walkAmp * 1.18;
      // Realistic ankle heel-strike & toe-off pitch
      const lAnkRx = -sCos * 0.26 * Math.min(1, moveW);
      const rAnkRx = sCos * 0.26 * Math.min(1, moveW);

      // Combat, Gu-casting & Wuxia dodge choreography (smoothly blended by spring damp!)
      const isMoon = inp.actionLabel.includes('moonBlade') || inp.actionLabel.includes('killer');
      const isDef = inp.actionLabel.includes('defense') || inp.actionLabel.includes('heal') || inp.actionLabel.includes('earthSense');
      let blendRate = 14;

      if (inp.combatState === 'windup') {
        blendRate = 18;
        if (isMoon) {
          // Wuxia sword-finger raise: hand lifted high beside the brow before a diagonal draw-cut
          pelY = 0.88;
          spRy = -0.62;
          spRx = -0.04;
          rShRx = -1.2;
          rShRy = -0.4;
          rShRz = 0.6;
          rElRx = -1.35;
          lShRx = -0.78;
          lShRy = 0.48;
          lElRx = -0.82;
        } else if (isDef) {
          // Crossed-arm protective Qi gather
          pelY = 0.86;
          lShRx = -1.1;
          lShRy = 0.65;
          lElRx = -1.25;
          rShRx = -1.1;
          rShRy = -0.65;
          rElRx = -1.25;
        } else if (comboIdx === 1) {
          // Combo 2: Left sweeping backhand coil
          pelY = 0.87;
          spRy = 0.65;
          lShRx = -1.25;
          lShRy = 0.55;
          lElRx = -1.0;
        } else if (comboIdx === 2) {
          // Combo 3: Deep spinning roundhouse coil
          pelY = 0.84;
          spRy = -0.95;
          rShRx = -1.42;
          rShRz = -0.72;
          rElRx = -0.6;
        } else {
          // Combo 1: Right palm strike chamber
          pelY = 0.88;
          spRy = -0.58;
          rShRx = -0.95;
          rShRy = -0.35;
          rElRx = -1.25;
          lShRx = -0.65;
          lElRx = -0.65;
        }
      } else if (inp.combatState === 'active') {
        blendRate = 20; // crisp explosive snap through spring, spread over enough frames to trace the hand path
        if (isMoon) {
          // Diagonal draw-cut: arm whips down across the body as the torso unwinds
          pelY = 0.89;
          spRy = 0.72;
          spRx = 0.22;
          rShRx = -0.55;
          rShRy = 0.55;
          rShRz = -0.35;
          rElRx = -0.15;
          lShRx = 0.48;
          lShRz = 0.35;
        } else if (isDef) {
          // Arms fling outward radiating jade barrier
          pelY = 0.94;
          spRx = -0.08;
          lShRx = -0.65;
          lShRz = -1.25;
          lElRx = -0.12;
          rShRx = -0.65;
          rShRz = 1.25;
          rElRx = -0.12;
        } else if (comboIdx === 1) {
          pelY = 0.88;
          spRy = -0.68;
          spRx = 0.16;
          lShRx = -1.52;
          lShRy = -0.35;
          lElRx = -0.08;
        } else if (comboIdx === 2) {
          pelY = 0.86;
          spRy = 0.92;
          spRx = 0.22;
          rShRx = -1.58;
          rShRy = 0.55;
          rShRz = -0.28;
          rElRx = -0.05;
        } else {
          pelY = 0.88;
          spRy = 0.58;
          spRx = 0.2;
          rShRx = -1.55;
          rShRy = 0.15;
          rElRx = -0.08;
          lShRx = 0.52;
        }
      } else if (inp.combatState === 'recovery') {
        blendRate = 10;
        spRy = isMoon || comboIdx !== 1 ? 0.26 : -0.26;
        rShRx = -0.58;
        rElRx = -0.42;
      } else if (inp.combatState === 'dodge') {
        // Athletic Wuxia Qinggong gliding dash (low aerodynamic lean, trailing arms!)
        blendRate = 22;
        pelY = 0.7;
        pelRx = closeUp ? 0.31 : 0.56;
        spRx = 0.26;
        lShRx = 0.82;
        lShRz = -0.28;
        rShRx = 0.82;
        rShRz = 0.28;
        lHipRx = -0.55;
        lKneeRx = 0.95;
        rHipRx = 0.48;
        rKneeRx = 0.62;
      } else if (inp.combatState === 'channel') {
        // Focused Daoist palm-seal holding primeval stone before the dantian
        blendRate = 12;
        pelY = 0.82;
        spRx = 0.06;
        lShRx = -0.88;
        lShRy = 0.52;
        lShRz = 0.18;
        lElRx = -0.92;
        rShRx = -0.88;
        rShRy = -0.52;
        rShRz = -0.18;
        rElRx = -0.92;
        hRx = 0.14;
      } else if (inp.combatState === 'stagger') {
        blendRate = 20;
        pelY = 0.85;
        spRx = -0.27;
        spRy = -0.16;
        hRx = -0.13;
        lShRx = -0.12;
        lShRz = -0.38;
        lElRx = -0.55;
        rShRx = -0.26;
        rShRz = 0.53;
        rElRx = -0.86;
      }

      if (inp.hitFlash > 0 && inp.combatState !== 'stagger') {
        const recoil = THREE.MathUtils.smoothstep(inp.hitFlash, 0, 0.16);
        spRx -= 0.17 * recoil;
        spRy += 0.085 * recoil;
        hRx -= 0.085 * recoil;
        lShRz -= 0.10 * recoil;
        rShRz += 0.10 * recoil;
      }

      // The body and arms follow their targets through damped springs rather than a plain ease. In action the
      // springs are kept under-damped, so a strike overshoots its mark and settles out of it (follow-through);
      // on the stride they are all but critical, and simply keep the swing fluid.
      const springZeta = inp.combatState === 'idle' ? 0.95 : 0.62;
      pelvis.position.y = damp(pelvis.position.y, pelY, blendRate, dt);
      springRot(pelvis, pelRx, pelRy, pelRz, blendRate * 1.5, springZeta, dt);
      springRot(spine, spRx, spRy, spRz, blendRate * 1.5, springZeta, dt);
      dampRot(head, hRx, hRy, 0, 12, dt);

      springRot(armL.shoulder, lShRx, lShRy, lShRz, blendRate * 1.7, springZeta, dt);
      springRot(armL.elbow, lElRx, 0, 0, blendRate * 1.7, springZeta, dt);
      springRot(armR.shoulder, rShRx, rShRy, rShRz, blendRate * 1.7, springZeta, dt);
      springRot(armR.elbow, rElRx, 0, 0, blendRate * 1.7, springZeta, dt);
      const palmTurn = isMoon && inp.combatState === 'windup' ? 0.64 : 0.18;
      dampRot(armL.wrist, 0.06 - sSin * walkAmp * 0.08, -0.19, 0.055, 14, dt);
      dampRot(armR.wrist, 0.06 + sSin * walkAmp * 0.08, palmTurn, -0.055, 14, dt);
      for (const arm of [armL, armR]) {
        if (!arm.fingers) continue;
        const side = arm === armR ? 1 : -1;
        const attacking = inp.combatState === 'windup' || inp.combatState === 'active';
        for (const [digit, joint] of arm.fingers.entries()) {
          const seal = isMoon && arm === armR && (digit === 1 || digit === 2);
          const curl = attacking && !isDef ? (seal ? -0.045 : 0.47) : 0.13 + digit * 0.047 + sprintW * 0.14;
          dampRot(joint, 0, digit === 0 ? -side * curl * 0.47 : 0, digit === 0 ? 0 : -side * curl, 21, dt);
        }
      }

      if (closeUp) {
        const gait = THREE.MathUtils.smoothstep(smoothSpeed, 0, 1.65);
        const left = planStep(stridePhase, strideLen, gait, sprintW, root.scale.z);
        const right = planStep(stridePhase + 0.5, strideLen, gait, sprintW, root.scale.z);
        // Do not switch off ground contact during a dodge. Sink into the lead knee
        // and let the rear heel rise, easing back into the moving stride on exit.
        dodgeWeight = damp(dodgeWeight, inp.combatState === 'dodge' ? 1 : 0, 21, dt);
        if (dodgeWeight > 0.001) {
          left.z = THREE.MathUtils.lerp(left.z, 0.19, dodgeWeight);
          left.pitch *= 1 - dodgeWeight;
          left.y = Math.max(ankleHeight(left.pitch), THREE.MathUtils.lerp(left.y, soleDimensions.depth, dodgeWeight));
          right.z = THREE.MathUtils.lerp(right.z, -0.46, dodgeWeight);
          right.pitch = THREE.MathUtils.lerp(right.pitch, 0.68, dodgeWeight);
          right.y = Math.max(ankleHeight(right.pitch), THREE.MathUtils.lerp(right.y, ankleHeight(0.68) + 0.024, dodgeWeight));
        }
        animateLegs(root, pelvis, [legL, legR], [left, right], inp.groundHeight, inp.flight);
      } else {
        dampRot(legL.hip, lHipRx, 0, 0, 16, dt);
        dampRot(legL.knee, lKneeRx, 0, 0, 16, dt);
        dampRot(legL.ankle, lAnkRx, 0, 0, 16, dt);
        dampRot(legR.hip, rHipRx, 0, 0, 16, dt);
        dampRot(legR.knee, rKneeRx, 0, 0, 16, dt);
        dampRot(legR.ankle, rAnkRx, 0, 0, 16, dt);
      }

      // Hand-following motion trail: sample the striking hand's real path while it whips through the strike
      const leftHanded = comboIdx === 1 && !isMoon;
      const strikeArm = leftHanded ? armL : armR;
      if (enteredActive) {
        trail.reset();
        lastHand.set(NaN, NaN, NaN);
      }
      strikeArm.hand.getWorldPosition(handWorld);
      strikeArm.shoulder.getWorldPosition(shoulderWorld);
      const handStep = Number.isNaN(lastHand.x) ? 0 : handWorld.distanceTo(lastHand);
      if (handStep > 0.004) motionDir.copy(handWorld).sub(lastHand).divideScalar(handStep);
      lastHand.copy(handWorld);
      const handSpeed = dt > 1e-5 ? handStep / dt : 0;
      const striking = inp.combatState === 'active' && (isMoon || inp.actionLabel === 'melee');
      if (striking) {
        trail.energy = Math.max(Math.min(isMoon ? 0.48 : 0.64, handSpeed / 12), trail.energy * Math.exp(-dt * 10));
        // Qi blade points outward along the arm, squared off against the swing: sweeps fan wide, thrusts stay slim
        widthDir.copy(handWorld).sub(shoulderWorld);
        widthDir.y *= 0.15;
        const armLen = Math.max(0.08, widthDir.length());
        widthDir.addScaledVector(motionDir, -widthDir.dot(motionDir));
        if (widthDir.lengthSq() < 1e-4) widthDir.set(-motionDir.z, 0, motionDir.x);
        const reach = 0.02 + (isMoon ? 0.10 : 0.25) * THREE.MathUtils.clamp(widthDir.length() / armLen, 0, 1);
        widthDir.normalize().multiplyScalar(reach);
        tipWorld.copy(handWorld).add(widthDir);
        trail.uniforms.uTint.value.setHex(isMoon ? 0x90c0d3 : 0xce9c62);
        trail.emit(handWorld, tipWorld, time);
      } else {
        trail.energy *= Math.exp(-dt * 10);
      }
      trail.rebuild(root, time);

      // 8-panel pleated skirt opens smoothly with leg kick & velocity
      const breeze = Math.sin(time * 2.5) * 0.04;
      for (const sp of skirtPanels) {
        const c = Math.cos(sp.angle);
        const s = Math.sin(sp.angle);
        const leg = s < 0 ? legL : legR;
        const legKick = Math.max(0, -leg.hip.rotation.x * c) * Math.abs(c) + Math.abs(sSin) * walkAmp * 0.14;
        const trailDrag = c < -0.2 ? moveW * 0.24 : c > 0.2 ? -moveW * 0.08 : 0;
        const flare = -0.065 - legKick * 0.68 - (c < 0 ? trailDrag : 0) + breeze * s;
        sp.pivot.rotation.x = damp(sp.pivot.rotation.x, flare, 11, dt);
      }

      // 2-segment chained secondary cloth physics (delayed lower-segment follow-through!)
      const stepChain = (ch: ClothChain, baseBack: number, amp: number): void => {
        const w1 = Math.sin(time * 3.1 + ch.phase) * amp;
        const w2 = Math.sin(time * 3.1 + ch.phase - 1.05) * (amp * 1.45);
        const target1 = baseBack + moveW * (0.28 + sprintW * 0.24) + w1;
        const target2 = (ch.restLower ?? 0) + moveW * (0.24 + sprintW * 0.22) + w2;
        ch.upper.rotation.x = damp(ch.upper.rotation.x, target1, 9, dt);
        ch.lower.rotation.x = damp(ch.lower.rotation.x, target2, 7.5, dt);
        ch.upper.rotation.z = damp(ch.upper.rotation.z, -smoothTurn * 0.14 + Math.cos(time * 2.2 + ch.phase) * 0.04, 8, dt);
      };
      stepChain(coatTail, 0.1, 0.05);
      stepChain(armL.drape, 0.1, 0.05);
      stepChain(armR.drape, 0.1, 0.05);
      // Positive pitch on the front ribbons would send them into the skirt.
      stepChain(ribL, -0.17 - moveW * 0.79, 0.045);
      stepChain(ribR, -0.19 - moveW * 0.79, 0.034);
      // The sash ends swing further back than the robe's tail beneath them, so they never pass through it
      stepChain(sashEndL, 0.17, 0.05);
      stepChain(sashEndR, 0.17, 0.06);
      for (const hc of hairChains) {
        stepChain(hc, 0.2, 0.055);
        hc.upper.rotation.x = Math.min(hc.upper.rotation.x, 0.61);
        hc.lower.rotation.x = Math.min(hc.lower.rotation.x, 0.04);
      }

      armR.palmGlow.visible = inp.hasMoonBrand;
      const gathering = isMoon && inp.combatState === 'windup';
      const gatheringPhase = gathering ? 1 - THREE.MathUtils.clamp(inp.stateTimer / 0.24, 0, 1) : 0;
      armR.palmGlow.scale.setScalar(1 + 1.35 * gatheringPhase);
      armR.palmGlow.material.color.setHex(gathering ? 0xb2e3f5 : 0x72ccff);

      auraUniforms.uTime.value = time;
      auraMesh.visible = inp.strengthBuff && !inp.jadeSkin;
      if (auraMesh.visible) {
        auraUniforms.uColor.value.setHex(0xf2cb7c);
        auraUniforms.uOpacity.value = 0.8 + Math.sin(time * 7) * 0.14;
        auraMesh.rotation.z -= dt * 1.4;
      }

      // x is the glaze amount, y the short impact response, zw point toward the source in world XZ.
      if (inp.guard) {
        const { sourceGuId, remaining, duration } = inp.guard;
        guardTint.setHex(sourceGuId === 'copper_skin_gu' ? 0xc88e5d : sourceGuId === 'white_jade_gu' ? 0xd0e6d9 : 0x65c5a0);
        const rise = THREE.MathUtils.smoothstep(duration - remaining, 0, 0.10);
        guardSurface.x = (0.24 + rise * 0.76) * THREE.MathUtils.smoothstep(remaining, 0, 0.24);
        if (inp.guardHit) {
          const dx = inp.guardHit.dirX ?? 0;
          const dz = inp.guardHit.dirZ ?? 0;
          const length = Math.hypot(dx, dz);
          guardSurface.z = length > 0 ? -dx / length : 0;
          guardSurface.w = length > 0 ? -dz / length : 0;
        }
        guardSurface.y = THREE.MathUtils.smoothstep(inp.hitFlash, 0, 0.16);
      } else {
        guardSurface.set(0, 0, 0, 0);
      }

      const opacity = inp.stealth ? 0.34 : 1.0;
      for (const m of flashMats) {
        const fill = m.userData.fillUniform as THREE.IUniform<number> | undefined;
        if (fill) fill.value = inp.fillLight;
        m.transparent = inp.stealth;
        m.opacity = opacity;
        if (inp.hitFlash > 0 && !inp.jadeSkin) {
          m.emissive.setHex(0x962a18);
          m.emissiveIntensity = Math.min(1.25, inp.hitFlash * 4.5);
        } else {
          m.emissive.setHex(0x000000);
          m.emissiveIntensity = 0;
        }
      }
    },
  };
}
