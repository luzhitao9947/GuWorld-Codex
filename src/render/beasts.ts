// src/render/beasts.ts
// Fluid spring-animated beasts & training targets for Qingmao Mountain:
//   - Wild Boar (野猪) & scarred giant Guardian (裂牙老豕) with smooth charge & tusk gore animation
//   - Thunder-Crown Wolf (电狼) & Alpha (电狼王) with articulated flexing spine, snapping lower jaw,
//     smooth bounding gait, and live crackling 3D blue-white electric lightning arcs across their manes
//   - Straw Puppet Gu (草傀蛊) training target with spring recoil

import * as THREE from 'three';
import type { CombatState } from '../engine/combat';
import { registerEmitter } from './lightPool';
import { localStorm, wolfBrush, wolfChest, wolfHaunch, wolfLower, wolfPaw, wolfUpper } from './wolfPelt';
import { wolfEar, wolfEye, wolfFang, wolfMandible, wolfNose, wolfRuff, wolfSkull } from './wolfPortrait';
import { boarHide, strawTexture, thunderVeins, wolfFur, type TextureLibrary } from './textures';

export type BeastKind = 'boar' | 'guardian' | 'wolf' | 'alpha' | 'puppet';

export interface BeastAnimInput {
  dt: number;
  speed: number;
  combatState: CombatState;
  hitFlash: number;
  alive: boolean;
}

export interface BeastRig {
  root: THREE.Group;
  update: (inp: BeastAnimInput) => void;
}

function damp(cur: number, target: number, lambda: number, dt: number): number {
  return THREE.MathUtils.lerp(cur, target, 1 - Math.exp(-lambda * dt));
}

function buildBoar(texLib: TextureLibrary, guardian: boolean): BeastRig {
  const root = new THREE.Group();
  root.scale.setScalar(guardian ? 1.54 : 1.02);

  const hideTex = boarHide(texLib);
  const bodyMat = new THREE.MeshStandardMaterial({
    map: hideTex,
    color: guardian ? 0x625750 : 0x7b6352,
    roughness: 0.88,
  });
  const bristleMat = new THREE.MeshStandardMaterial({ color: guardian ? 0x2d2420 : 0x3b2c23, roughness: 0.94 });
  const tuskMat = new THREE.MeshStandardMaterial({ color: 0xeae0c8, roughness: 0.32 });
  const hoofMat = new THREE.MeshStandardMaterial({ color: 0x221d1a, roughness: 0.85 });
  const eyeMat = new THREE.MeshBasicMaterial({ color: guardian ? 0xff4c28 : 0xe8a63c });

  const bodyGrp = new THREE.Group();
  bodyGrp.position.y = 0.64;
  root.add(bodyGrp);

  const torso = new THREE.Mesh(new THREE.SphereGeometry(0.46, 18, 14), bodyMat);
  torso.scale.set(0.92, 0.92, 1.5);
  torso.castShadow = true;
  bodyGrp.add(torso);

  const hump = new THREE.Mesh(new THREE.SphereGeometry(0.39, 14, 10), bristleMat);
  hump.scale.set(0.72, 0.88, 1.14);
  hump.position.set(0, 0.16, 0.24);
  bodyGrp.add(hump);

  const head = new THREE.Group();
  head.position.set(0, 0.02, 0.62);
  bodyGrp.add(head);

  const skull = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.56, 10), bodyMat);
  skull.rotation.x = Math.PI * 0.54;
  skull.position.set(0, -0.02, 0.18);
  skull.castShadow = true;
  head.add(skull);

  const snout = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.13, 0.12, 10), hoofMat);
  snout.rotation.x = Math.PI * 0.5;
  snout.position.set(0, -0.06, 0.45);
  head.add(snout);

  for (const sx of [-1, 1]) {
    const tusk = new THREE.Mesh(
      new THREE.TorusGeometry(guardian ? 0.17 : 0.11, guardian ? 0.03 : 0.02, 7, 12, Math.PI * 0.8),
      tuskMat,
    );
    tusk.position.set(sx * 0.13, -0.05, 0.34);
    tusk.rotation.y = sx * 0.45;
    tusk.rotation.z = sx * 0.35;
    const ear = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.18, 6), bristleMat);
    ear.position.set(sx * 0.18, 0.18, -0.04);
    ear.rotation.z = -sx * 0.55;
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.028, 8, 8), eyeMat);
    eye.position.set(sx * 0.16, 0.06, 0.16);
    head.add(tusk, ear, eye);
  }

  const legs: THREE.Group[] = [];
  for (const [lx, lz] of [
    [-0.24, 0.36],
    [0.24, 0.36],
    [-0.22, -0.38],
    [0.22, -0.38],
  ]) {
    const leg = new THREE.Group();
    leg.position.set(lx, -0.14, lz);
    const upper = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.065, 0.44, 8), bodyMat);
    upper.position.y = -0.22;
    upper.castShadow = true;
    const hoof = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.068, 0.1, 8), hoofMat);
    hoof.position.y = -0.46;
    leg.add(upper, hoof);
    bodyGrp.add(leg);
    legs.push(leg);
  }

  const tail = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.015, 0.24, 6), bristleMat);
  tail.position.set(0, 0.06, -0.68);
  tail.rotation.x = -0.6;
  bodyGrp.add(tail);

  let phase = 0;
  let fall = 0;
  return {
    root,
    update(inp: BeastAnimInput): void {
      const dt = Math.min(0.05, inp.dt);
      if (!inp.alive || inp.combatState === 'dead') {
        fall = Math.min(1, fall + dt * 4);
        bodyGrp.rotation.z = damp(bodyGrp.rotation.z, Math.PI * 0.5, 8, dt);
        bodyGrp.position.y = damp(bodyGrp.position.y, 0.32, 8, dt);
        return;
      }
      phase += inp.speed * dt * 3.1;
      const amp = Math.min(0.68, inp.speed * 0.13);
      legs[0].rotation.x = damp(legs[0].rotation.x, Math.sin(phase) * amp, 16, dt);
      legs[1].rotation.x = damp(legs[1].rotation.x, -Math.sin(phase) * amp, 16, dt);
      legs[2].rotation.x = damp(legs[2].rotation.x, -Math.sin(phase) * amp, 16, dt);
      legs[3].rotation.x = damp(legs[3].rotation.x, Math.sin(phase) * amp, 16, dt);
      bodyGrp.position.y = damp(bodyGrp.position.y, 0.64 + Math.abs(Math.sin(phase)) * 0.065 * amp, 16, dt);
      const targetHeadX = inp.combatState === 'windup' ? 0.38 : inp.combatState === 'active' ? -0.42 : 0;
      head.rotation.x = damp(head.rotation.x, targetHeadX, 18, dt);

      if (inp.hitFlash > 0) {
        bodyMat.emissive.setHex(0x882214);
        bodyMat.emissiveIntensity = Math.min(1.2, inp.hitFlash * 4.5);
      } else {
        bodyMat.emissive.setHex(0x000000);
        bodyMat.emissiveIntensity = 0;
      }
    },
  };
}

function buildWolf(texLib: TextureLibrary, alpha: boolean): BeastRig {
  const root = new THREE.Group();
  root.scale.setScalar(alpha ? 1.56 : 1.06);

  const furTex = wolfFur(texLib, true);
  const veinTex = thunderVeins(texLib);
  // Match the ruff's wet guard hairs. Only the shoulder and saddle carry
  // the full storm pulse; the brush and socks keep a soft, cool edge.
  const bodyMat = new THREE.MeshPhysicalMaterial({
    vertexColors: true,
    color: new THREE.Color(6.4, 6.4, 6.4),
    map: furTex,
    emissiveMap: veinTex,
    emissive: new THREE.Color(alpha ? 0x6ac2ff : 0x3f8de0),
    emissiveIntensity: alpha ? 1.4 : 0.72,
    roughness: 0.78,
    sheen: 0.24,
    sheenRoughness: 0.6,
    sheenColor: new THREE.Color(0x9fb6d0),
  });
  localStorm(bodyMat);
  const maneMat = new THREE.MeshPhysicalMaterial({
    vertexColors: true,
    color: new THREE.Color(6.4, 6.4, 6.4),
    map: furTex,
    emissive: new THREE.Color(alpha ? 0x459eff : 0x1f5290),
    emissiveIntensity: alpha ? 0.009 : 0.012,
    roughness: 0.82,
    sheen: 0.24,
    sheenRoughness: 0.6,
    sheenColor: new THREE.Color(0x9fb6d0),
  });
  const eyeMat = new THREE.MeshBasicMaterial({ color: alpha ? 0x9ef0ff : 0x72ccff, vertexColors: true });
  // The former fang slot shades the whole portrait. Reuse the slate fur as
  // a detail layer over painted markings; do not allocate another texture.
  const coat = new THREE.MeshPhysicalMaterial({
    vertexColors: true,
    color: new THREE.Color(6.4, 6.4, 6.4),
    map: furTex,
    roughness: 0.78,
    sheen: 0.24,
    sheenRoughness: 0.6,
    sheenColor: new THREE.Color(0x9fb6d0),
    emissiveMap: furTex,
    emissive: bodyMat.emissive,
    emissiveIntensity: bodyMat.emissiveIntensity * 0.055,
  });

  // Articulated 2-part canine spine (front ribcage + flexing hind pelvis)
  const spineRoot = new THREE.Group();
  spineRoot.position.y = 0.78;
  root.add(spineRoot);

  const frontBody = new THREE.Group();
  spineRoot.add(frontBody);

  const chest = new THREE.Mesh(wolfChest(alpha), bodyMat);
  chest.scale.set(0.88, 1.04, 1.38);
  chest.position.set(0, 0.03, 0.22);
  chest.castShadow = true;
  frontBody.add(chest);

  const ruff = new THREE.Mesh(wolfRuff(alpha), coat);
  frontBody.add(ruff);

  // Articulated head and jaw. Mesh data is local to the existing pivots.
  const head = new THREE.Group();
  head.position.set(0, 0.22, 0.66);
  frontBody.add(head);
  const skull = new THREE.Mesh(wolfSkull(alpha), coat);
  skull.castShadow = true;
  head.add(skull, new THREE.Mesh(wolfNose(), coat));

  const jaw = new THREE.Group();
  jaw.position.set(0, -0.07, 0.08);
  jaw.add(new THREE.Mesh(wolfMandible(), coat));
  for (const side of [-1, 1]) jaw.add(new THREE.Mesh(wolfFang(side), coat));
  head.add(jaw);

  for (const side of [-1, 1]) {
    head.add(new THREE.Mesh(wolfEar(side), coat), new THREE.Mesh(wolfEye(side), eyeMat));
  }

  // Articulated Hind Pelvis + Tail
  const hindBody = new THREE.Group();
  hindBody.position.set(0, 0, -0.1);
  spineRoot.add(hindBody);

  const waist = new THREE.Mesh(wolfHaunch(alpha), bodyMat);
  waist.rotation.x = Math.PI * 0.5;
  waist.position.set(0, 0.02, -0.16);
  waist.castShadow = true;
  hindBody.add(waist);

  const tail = new THREE.Mesh(wolfBrush(alpha), maneMat);
  tail.position.set(0, 0.08, -0.48);
  tail.rotation.x = 0.85;
  hindBody.add(tail);

  // Thunder-crown electric crest spines + live 3D crackling jagged lightning arcs!
  const arcLines: THREE.Line[] = [];
  const arcMat = new THREE.LineBasicMaterial({
    color: alpha ? 0xb4f2ff : 0x72c6ff,
    transparent: true,
    opacity: alpha ? 0.95 : 0.65,
    blending: THREE.AdditiveBlending,
  });
  const arcCount = alpha ? 3 : 1;
  for (let a = 0; a < arcCount; a++) {
    const pts = new Float32Array(7 * 3);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pts, 3));
    const line = new THREE.Line(geo, arcMat);
    spineRoot.add(line);
    arcLines.push(line);
  }

  if (alpha) {
    const spikeMat = new THREE.MeshBasicMaterial({ color: 0xaef0ff });
    for (let i = 0; i < 6; i++) {
      const sp = new THREE.Mesh(new THREE.ConeGeometry(0.038, 0.28 - i * 0.02, 5), spikeMat);
      sp.position.set(0, 0.32 - i * 0.025, 0.52 - i * 0.22);
      sp.rotation.x = -0.35;
      frontBody.add(sp);
    }
    const alphaLight = new THREE.PointLight(0x52bcff, 2.4, 10, 1.8);
    alphaLight.position.set(0, 0.45, 0.2);
    registerEmitter(alphaLight);
    frontBody.add(alphaLight);
  }

  // Four lean articulated canine legs (front legs attached to frontBody, hind legs to hindBody)
  const makeLeg = (parent: THREE.Group, lx: number, lz: number) => {
    const hip = new THREE.Group();
    hip.position.set(lx, -0.1, lz);
    const upper = new THREE.Mesh(wolfUpper(parent === frontBody, lx), bodyMat);
    upper.position.y = -0.18;
    upper.castShadow = true;
    const hock = new THREE.Group();
    hock.position.y = -0.35;
    const lower = new THREE.Mesh(wolfLower(parent === frontBody), maneMat);
    lower.position.set(0, -0.16, -0.02);
    lower.castShadow = true;
    const paw = new THREE.Mesh(wolfPaw(), maneMat);
    paw.position.set(0, -0.32, 0.03);
    hock.add(lower, paw);
    hip.add(upper, hock);
    parent.add(hip);
    return { hip, hock };
  };

  const legFL = makeLeg(frontBody, -0.19, 0.36);
  const legFR = makeLeg(frontBody, 0.19, 0.36);
  const legBL = makeLeg(hindBody, -0.18, -0.34);
  const legBR = makeLeg(hindBody, 0.18, -0.34);

  let phase = 0;
  let t = 0;
  let arcTimer = 0;

  return {
    root,
    update(inp: BeastAnimInput): void {
      const dt = Math.min(0.05, inp.dt);
      t += dt;

      if (!inp.alive || inp.combatState === 'dead') {
        spineRoot.rotation.z = damp(spineRoot.rotation.z, Math.PI * 0.5, 8, dt);
        spineRoot.position.y = damp(spineRoot.position.y, 0.24, 8, dt);
        bodyMat.emissiveIntensity = damp(bodyMat.emissiveIntensity, 0, 5, dt);
        coat.emissiveIntensity = damp(coat.emissiveIntensity, 0, 5, dt);
        for (const l of arcLines) l.visible = false;
        return;
      }

      phase += inp.speed * dt * 2.8;
      const amp = Math.min(0.92, inp.speed * 0.15);
      const bound = Math.sin(phase);
      const bound2 = Math.sin(phase + 0.42);

      // Flexing predatory spine wave during bounding gallop
      frontBody.rotation.x = damp(frontBody.rotation.x, bound * 0.14 * amp + (inp.combatState === 'active' ? 0.24 : inp.combatState === 'windup' ? -0.22 : 0), 18, dt);
      hindBody.rotation.x = damp(hindBody.rotation.x, -bound * 0.18 * amp, 18, dt);
      spineRoot.position.y = damp(spineRoot.position.y, 0.78 + Math.abs(bound) * 0.11 * amp, 18, dt);

      legFL.hip.rotation.x = damp(legFL.hip.rotation.x, bound * amp, 18, dt);
      legFR.hip.rotation.x = damp(legFR.hip.rotation.x, bound2 * amp, 18, dt);
      legBL.hip.rotation.x = damp(legBL.hip.rotation.x, -bound * amp, 18, dt);
      legBR.hip.rotation.x = damp(legBR.hip.rotation.x, -bound2 * amp, 18, dt);
      legFL.hock.rotation.x = damp(legFL.hock.rotation.x, Math.max(0, -bound) * 0.65 * amp, 18, dt);
      legFR.hock.rotation.x = damp(legFR.hock.rotation.x, Math.max(0, -bound2) * 0.65 * amp, 18, dt);

      // Snapping lower jaw on windup / lunge
      const jawOpen = inp.combatState === 'windup' ? 0.52 : inp.combatState === 'active' ? 0.68 : 0.08 + Math.sin(t * 3.2) * 0.05;
      jaw.rotation.x = damp(jaw.rotation.x, jawOpen, 22, dt);
      tail.rotation.z = Math.sin(t * 4.6) * 0.2;

      // Refresh jagged 3D electric lightning arcs across back at ~18 Hz
      arcTimer += dt;
      if (arcTimer >= 0.055) {
        arcTimer = 0;
        for (let a = 0; a < arcLines.length; a++) {
          const attr = arcLines[a].geometry.getAttribute('position') as THREE.BufferAttribute;
          const arr = attr.array as Float32Array;
          const xOff = (a - (arcLines.length - 1) * 0.5) * 0.24;
          for (let k = 0; k < 7; k++) {
            const u = k / 6;
            arr[k * 3] = xOff + (Math.random() - 0.5) * (alpha ? 0.26 : 0.16);
            arr[k * 3 + 1] = 0.28 + Math.sin(u * Math.PI) * 0.18 + (Math.random() - 0.5) * 0.12;
            arr[k * 3 + 2] = 0.54 - u * 1.15;
          }
          attr.needsUpdate = true;
        }
      }

      const pulse = (alpha ? 1.35 : 0.68) + Math.sin(t * 14) * 0.25;
      if (inp.hitFlash > 0) {
        bodyMat.emissive.setHex(0xb83622);
        bodyMat.emissiveIntensity = 1.65;
      } else {
        bodyMat.emissive.setHex(alpha ? 0x6ac2ff : 0x3f8de0);
        bodyMat.emissiveIntensity = pulse;
      }
      coat.emissive.copy(bodyMat.emissive);
      coat.emissiveIntensity = bodyMat.emissiveIntensity * (inp.hitFlash > 0 ? 1 : 0.055);
    },
  };
}

function buildStrawPuppet(texLib: TextureLibrary): BeastRig {
  const root = new THREE.Group();
  const sTex = strawTexture(texLib);
  const strawMat = new THREE.MeshStandardMaterial({ map: sTex, roughness: 0.94 });
  const woodMat = new THREE.MeshStandardMaterial({ color: 0x523b26, roughness: 0.9 });
  const ropeMat = new THREE.MeshStandardMaterial({ color: 0x8f3328, roughness: 0.85 });

  const pivot = new THREE.Group();
  root.add(pivot);

  const post = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.075, 1.9, 8), woodMat);
  post.position.y = 0.95;
  post.castShadow = true;
  const cross = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 1.15, 8), woodMat);
  cross.rotation.z = Math.PI * 0.5;
  cross.position.y = 1.32;
  const bundle = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.3, 0.95, 12), strawMat);
  bundle.position.y = 1.14;
  bundle.castShadow = true;
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.18, 12, 10), strawMat);
  head.position.y = 1.78;
  head.castShadow = true;
  pivot.add(post, cross, bundle, head);

  for (const ry of [0.88, 1.14, 1.4]) {
    const cord = new THREE.Mesh(new THREE.TorusGeometry(0.26, 0.02, 6, 16), ropeMat);
    cord.rotation.x = Math.PI * 0.5;
    cord.position.y = ry;
    pivot.add(cord);
  }

  let wobble = 0;
  let t = 0;
  return {
    root,
    update(inp: BeastAnimInput): void {
      t += inp.dt;
      if (inp.hitFlash > 0.08) wobble = Math.min(0.48, wobble + inp.dt * 6.5);
      wobble = Math.max(0, wobble - inp.dt * 1.5);
      pivot.rotation.z = Math.sin(t * 24) * wobble;
      pivot.rotation.x = Math.cos(t * 19) * wobble * 0.6;
      strawMat.emissive.setHex(inp.hitFlash > 0 ? 0x6e3a12 : 0x000000);
      strawMat.emissiveIntensity = inp.hitFlash > 0 ? 0.7 : 0;
    },
  };
}

export function buildBeast(kind: BeastKind, texLib: TextureLibrary): BeastRig {
  if (kind === 'boar') return buildBoar(texLib, false);
  if (kind === 'guardian') return buildBoar(texLib, true);
  if (kind === 'wolf') return buildWolf(texLib, false);
  if (kind === 'alpha') return buildWolf(texLib, true);
  return buildStrawPuppet(texLib);
}
