// src/render/architecture.ts
// High-craft Southern-China classical mountain architecture & lived-in props for Qingmao Mountain:
//   - Curved hip-and-gable roofs with 3D tile-ridge ribs, protruding wooden rafter tails (挑檐椽子),
//     ridge finials & corner bronze wind-bells
//   - Recessed timber doors, protruding carved window frames & glowing night lattice paper
//   - Octagonal carved Gu Yue ceremonial plaza altar, 8 wind-fluttering clan banners (古月旌旗),
//     and animated shader-flame bronze incense braziers
//   - Fortified Gu Yue Gate with burning pitch wall-torches (illuminating Day-16 night Wolf Tide)
//   - Solid-spandrel masonry stone arch bridge with carved lotus newel posts
//   - Academy weapon racks, Wine Shop vertical cloth banner & red-sealed clay vats, Market crates & cart
//   - Enclosed limestone Spirit Spring cavern with stalactites & stepped stone walkway
//   - Flower Wine Monk inheritance fissure, animated carved stone door & golden Earth Store Flower

import * as THREE from 'three';
import { dryingYard } from './dryingYard';
import { dressHouse, settlementPalette, type Settlement } from './settlementCraft';
import { settlementRoof } from './settlementRoof';
import { academyRoof, dressTimber, ACADEMY } from './academy';
import { academyPaving } from './academyYard';
import { academyPaper, academyThreshold, fitAcademyPaper, paperCut, shelterLight } from './academyEntry';
import { academyGallery, dressAcademyPost } from './academyGallery';
import { PORCH_TRIM } from '../engine/academyStairs';
import { DOOR_POEM } from '../engine/inheritance';
import { Rng } from '../engine/rng';
import { ACADEMY_STAIRS, LANDMARKS, PLAZA_STEPS, heightAt, streamSurfaceAt } from '../engine/terrain';
import { createGlowPoints } from './glowPoints';
import { markOverlay } from './layers';
import { mergeStaticMeshes } from './mergeStatic';
import { ancestralStele, carvedPoemDoor, lanternPaper, latticeWindow, signBoard, softSprite, type TextureLibrary } from './textures';
import { makeRockGeometry, makeRockMaterial, weldShell } from './rock';

export interface BoxCollider {
  kind: 'box';
  cx: number;
  cz: number;
  hx: number;
  hz: number;
  rot: number;
  deck?: { halfWidth: number; halfDepth: number };
  stairRails?: boolean;
}

export interface ArchitectureRig {
  group: THREE.Group;
  colliders: BoxCollider[];
  /** World [x,y,z,...] coordinates of all braziers, torches & campfires for background ember particles. */
  emberSources: number[];
  /** Uniforms of the grotto's luminous fungi and of the dust in its shaft (see `createGlowPoints`). */
  glowUniforms: Record<string, THREE.IUniform>;
  dustUniforms: Record<string, THREE.IUniform>;
  /** The camera is kept inside these while its pivot is (the Spirit Spring grotto). */
  cameraBounds: CameraBounds[];
  /** World x, z, radius and strength of the sun's patch on the Spirit Spring (strength 0 when none falls). */
  sunSpot: THREE.Vector4;
  update: (dt: number, sky: CavernSky, doorOpen: boolean, vaseClaimed: boolean) => void;
}

export interface Mats {
  woodFloor: THREE.MeshStandardMaterial;
  darkWood: THREE.MeshStandardMaterial;
  pillarWood: THREE.MeshStandardMaterial;
  roofTile: THREE.MeshStandardMaterial;
  plaster: THREE.MeshStandardMaterial;
  mossyPlaster: THREE.MeshStandardMaterial;
  bambooWall: THREE.MeshStandardMaterial;
  stoneFloor: THREE.MeshStandardMaterial;
  stoneWall: THREE.MeshStandardMaterial;
  rockCave: THREE.MeshStandardMaterial;
  /** Grotto interior rock: takes the pool's caustics */
  rockGrotto: THREE.MeshStandardMaterial;
  rockGrottoShell: THREE.MeshStandardMaterial;
  mossWood: THREE.MeshStandardMaterial;
  windowPaper: THREE.MeshStandardMaterial;
  lanternMat: THREE.MeshStandardMaterial;
  lanternHaloMat: THREE.SpriteMaterial;
  bronze: THREE.MeshStandardMaterial;
  redLacquer: THREE.MeshStandardMaterial;
  flameMat: THREE.ShaderMaterial;
  clayJar: THREE.MeshStandardMaterial;
  redCloth: THREE.MeshStandardMaterial;
  iron: THREE.MeshStandardMaterial;
}

const FLAME_VERT = /* glsl */ `
uniform float uTime;
varying vec2 vUv;
void main() {
  vUv = uv;
  vec3 p = position;
  float tip = uv.y;
  p.x += sin(uTime * 11.0 + uv.y * 5.0) * 0.08 * tip;
  p.z += cos(uTime * 9.5 + uv.y * 4.2) * 0.06 * tip;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}
`;

const FLAME_FRAG = /* glsl */ `
uniform float uTime;
varying vec2 vUv;
void main() {
  vec2 c = vec2((vUv.x - 0.5) * 2.0, vUv.y);
  float width = mix(0.82, 0.06, pow(max(c.y, 0.0001), 0.72));
  float wobble = sin(c.y * 12.0 - uTime * 15.0) * 0.12 * c.y;
  float dist = abs(c.x + wobble) / max(0.05, width);
  float mask = (1.0 - smoothstep(0.35, 1.05, dist)) * smoothstep(0.0, 0.14, c.y) * (1.0 - smoothstep(0.75, 1.0, c.y));
  if (mask < 0.03) discard;
  vec3 core = vec3(1.0, 0.96, 0.74);
  vec3 mid = vec3(1.0, 0.56, 0.14);
  vec3 outer = vec3(0.85, 0.22, 0.04);
  vec3 col = mix(outer, mid, smoothstep(0.95, 0.45, dist));
  col = mix(col, core, smoothstep(0.42, 0.05, dist) * (1.0 - c.y * 0.55));
  gl_FragColor = vec4(col * 1.45, mask * 0.92);
}
`;

function makeAnimatedFlame(flameMat: THREE.ShaderMaterial, scale = 1.0): THREE.Group {
  const g = new THREE.Group();
  const p1 = new THREE.PlaneGeometry(0.68 * scale, 1.05 * scale, 2, 6);
  p1.translate(0, 0.5 * scale, 0);
  const p2 = p1.clone();
  p2.rotateY(Math.PI * 0.5);
  const m1 = new THREE.Mesh(p1, flameMat);
  const m2 = new THREE.Mesh(p2, flameMat);
  g.add(m1, m2);
  return g;
}

/** Build a classical Southern-China curved tiled roof with 3D tile-ridge ribs, rafter tails & corner bells. */
function makeCurvedRoof(
  width: number,
  depth: number,
  height: number,
  mats: Mats,
): THREE.Group {
  const g = new THREE.Group();
  const segX = 14;
  const segZ = 12;
  const geo = new THREE.PlaneGeometry(width, depth, segX, segZ);
  geo.rotateX(-Math.PI / 2);

  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const ax = Math.abs(x) / (width * 0.5);
    const az = Math.abs(z) / (depth * 0.5);
    const slopeZ = Math.pow(Math.max(0, 1 - az), 1.35);
    const hipDrop = Math.max(0, ax - 0.68) * 1.1;
    const cornerFlare = Math.pow(Math.max(0, ax), 2.5) * Math.pow(Math.max(0, az), 2.1) * height * 0.38;
    // Subtle 3D corrugated tile rib undulation along X
    const rib = Math.sin(x * 7.2) * 0.025 * (1 - Math.max(0, ax - 0.85) * 4);
    const y = Math.max(0, slopeZ - hipDrop * 0.35) * height + cornerFlare + rib;
    pos.setY(i, y);
  }
  geo.computeVertexNormals();

  const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, uv.getX(i) * (width / 3.2), uv.getY(i) * (depth / 3.2));
  }

  const roof = new THREE.Mesh(geo, mats.roofTile);
  roof.castShadow = true;
  roof.receiveShadow = true;
  g.add(roof);

  // Dark carved main ridge beam + end dragon finials (正吻)
  const ridge = new THREE.Mesh(new THREE.BoxGeometry(width * 0.78, 0.26, 0.3), mats.darkWood);
  ridge.position.y = height + 0.08;
  ridge.castShadow = true;
  g.add(ridge);

  for (const sx of [-1, 1]) {
    const finial = new THREE.Mesh(new THREE.ConeGeometry(0.17, 0.62, 5), mats.bronze);
    finial.position.set(sx * width * 0.39, height + 0.36, 0);
    finial.rotation.z = -sx * 0.28;
    g.add(finial);
  }

  // Sculpted eave fascia & visible protruding rafter tails (挑檐椽子) under front & back eaves
  const eave = new THREE.Mesh(new THREE.BoxGeometry(width * 0.94, 0.16, depth * 0.94), mats.darkWood);
  eave.position.y = 0.03;
  g.add(eave);

  const rafterCount = Math.max(4, Math.min(10, Math.round(width / 1.15)));
  for (let r = 0; r < rafterCount; r++) {
    const rx = ((r + 0.5) / rafterCount - 0.5) * width * 0.88;
    const rafter = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.12, depth * 0.99), mats.pillarWood);
    rafter.position.set(rx, -0.07, 0);
    g.add(rafter);
  }

  // Hanging bronze corner wind-bells (檐铃) under all 4 upturned corners
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const bell = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.2, 6), mats.bronze);
      bell.position.set(sx * width * 0.47, height * 0.28 - 0.16, sz * depth * 0.47);
      g.add(bell);
    }
  }

  return g;
}

/** Hang an oil-paper lantern with a soft warm glow halo sprite. */
function makeLantern(mats: Mats, school = false): THREE.Group {
  const g = new THREE.Group();
  const cord = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.42, 5), mats.darkWood);
  cord.position.y = -0.21;
  g.add(cord);

  const shade = school
    ? paperCut(new THREE.LatheGeometry([
      [0.13, -0.222], [0.205, -0.18], [0.232, -0.11], [0.246, 0],
      [0.232, 0.11], [0.205, 0.18], [0.13, 0.222],
    ].map(([r, y]) => new THREE.Vector2(r, y)), 16, Math.PI), 3)
    : new THREE.SphereGeometry(0.24, 12, 10);
  const body = new THREE.Mesh(shade, mats.lanternMat);
  body.scale.set(1, 1.28, 1);
  body.position.y = -0.58;
  g.add(body);

  const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.17, 0.06, 10), mats.darkWood);
  cap.position.y = -0.3;
  const foot = cap.clone();
  foot.position.y = -0.86;
  g.add(cap, foot);

  const tassel = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.24, 6), mats.redLacquer);
  tassel.position.y = -1.0;
  g.add(tassel);

  // The porch has close-up paper diffusion, not a large intersecting halo card.
  if (school) {
    // Cord and caps move together. Batch inside the pivot, not into the
    // fixed house: wind rotation and local light coordinates remain intact.
    mergeStaticMeshes(g, () => false);
    return g;
  }
  const halo = new THREE.Sprite(mats.lanternHaloMat);
  halo.position.y = -0.58;
  halo.scale.set(1.8, 1.8, 1);
  g.add(halo);
  return g;
}

/** Add a framed 3D carved timber lattice window with sill and hood overhang. */
function addWindow(
  parent: THREE.Object3D,
  mats: Mats,
  x: number,
  y: number,
  z: number,
  rotY: number,
  w = 1.45,
  h = 1.25,
): void {
  const grp = new THREE.Group();
  grp.position.set(x, y, z);
  grp.rotation.y = rotY;
  const paper = new THREE.Mesh(new THREE.PlaneGeometry(w + 0.04, h + 0.04), mats.windowPaper);
  paper.position.z = 0.02;
  paper.receiveShadow = true;
  // Protruding carved wooden sill & lintel for genuine 3D architectural relief
  const sill = new THREE.Mesh(new THREE.BoxGeometry(w + 0.24, 0.1, 0.22), mats.darkWood);
  sill.position.set(0, -h * 0.5 - 0.05, 0.07);
  const lintel = new THREE.Mesh(new THREE.BoxGeometry(w + 0.22, 0.1, 0.18), mats.darkWood);
  lintel.position.set(0, h * 0.5 + 0.05, 0.06);
  grp.add(paper, sill, lintel);
  parent.add(grp);
}

/** Create a wind-rippling clan or shop cloth banner on a carved pole. */
function makeBanner(
  texLib: TextureLibrary,
  mats: Mats,
  text: string,
  poleH: number,
  bannerW: number,
  bannerH: number,
  bgHex: string,
  textHex: string,
  banners: THREE.Mesh[],
): THREE.Group {
  const g = new THREE.Group();
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.085, poleH, 8), mats.darkWood);
  pole.position.y = poleH * 0.5;
  pole.castShadow = true;
  g.add(pole);

  const finial = new THREE.Mesh(new THREE.SphereGeometry(0.11, 8, 8), mats.bronze);
  finial.position.y = poleH + 0.08;
  g.add(finial);

  const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, bannerW + 0.22, 6), mats.darkWood);
  bar.rotation.z = Math.PI * 0.5;
  bar.position.set(bannerW * 0.5 + 0.06, poleH - 0.18, 0);
  g.add(bar);

  const tex = texLib.proceduralSized(
    `banner:${text}:${bgHex}`,
    128,
    256,
    (ctx, w, h) => {
      ctx.fillStyle = bgHex;
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = textHex;
      ctx.lineWidth = 4;
      ctx.strokeRect(8, 8, w - 16, h - 16);
      ctx.fillStyle = textHex;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const chars = [...text];
      const step = (h - 36) / chars.length;
      ctx.font = `bold ${Math.min(step * 0.78, w * 0.62)}px "KaiTi","STKaiti","Noto Serif SC",serif`;
      chars.forEach((ch, i) => ctx.fillText(ch, w * 0.5, 22 + step * (i + 0.5)));
    },
    true,
  );

  const geo = new THREE.PlaneGeometry(bannerW, bannerH, 4, 10);
  geo.translate(bannerW * 0.5 + 0.06, -bannerH * 0.5, 0);
  const cloth = new THREE.Mesh(
    geo,
    new THREE.MeshStandardMaterial({ map: tex, roughness: 0.85, side: THREE.DoubleSide }),
  );
  cloth.position.y = poleH - 0.2;
  cloth.castShadow = true;
  cloth.userData.basePos = new Float32Array((geo.getAttribute('position') as THREE.BufferAttribute).array as Float32Array);
  cloth.userData.phase = Math.random() * 6.28;
  banners.push(cloth);
  g.add(cloth);

  return g;
}

/** The school porch is viewed at eye level from the training yard. Tie its exposed ends into the stair
 * and post grid; all pieces use the same timber/stone batches as the main house. */
function addAcademyPorch(g: THREE.Group, mats: Mats, deckW: number, deckD: number, lift: number, wallH: number): number {
  const front = deckD * 0.5;
  const deckY = ACADEMY_STAIRS.deckY;
  const eaveY = deckY + wallH - 0.24;
  const piece = (mat: THREE.Material, w: number, h: number, d: number, x: number, y: number, z: number) => {
    const part = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    part.position.set(x, y, z);
    part.castShadow = true;
    part.receiveShadow = true;
    g.add(part);
    return part;
  };
  const railZ = deckD * 0.48;
  const entry = deckW * 0.14;
  const corner = deckW * 0.48;
  piece(mats.pillarWood, deckW, 0.19, 0.24, 0, eaveY, railZ);
  piece(mats.darkWood, deckW, 0.09, PORCH_TRIM.front.depth, 0, lift - 0.09, front + PORCH_TRIM.front.offset);
  for (const side of [-1, 1]) {
    for (const x of [side * entry, side * corner]) {
      piece(mats.pillarWood, 0.18, eaveY - deckY, 0.18, x, (eaveY + deckY) / 2, railZ);
      piece(mats.stoneWall, 0.29, 0.20, 0.29, x, deckY + 0.10, railZ);
      piece(mats.darkWood, 0.43, 0.11, 0.32, x, eaveY - 0.15, railZ);
      piece(mats.pillarWood, 0.12, 0.86, 0.13, x - side * 0.29, eaveY - 0.39, railZ).rotation.z = side * Math.PI / 4;
    }
    const span = corner - entry;
    piece(mats.darkWood, span, 0.09, 0.10, side * (entry + span / 2), deckY + 0.17, railZ);
    for (let i = 1; i < 11; i++) {
      piece(mats.pillarWood, 0.063, 0.58, 0.067, side * (entry + span * i / 11), deckY + 0.45, railZ);
    }
    // Sheltered limestone thresholds and worn plinths catch the spill from the lanterns.
    piece(mats.pillarWood, 0.10, 0.49, 0.14, side * 0.89, eaveY - 0.21, front - 0.19);
    piece(mats.darkWood, 2.75, 0.35, 0.08, side * 3.2, deckY + 0.27, front - 0.927);
    piece(mats.pillarWood, 0.12, 0.55, 0.14, side * 5.0, lift - 0.50, front - 0.56).rotation.z = side * Math.PI / 4;
  }

  // Tie the window casings, upper lintels and lower damp skirt to the post grid.
  const wallZ = ACADEMY.depth / 2;
  const halfW = ACADEMY.width / 2;
  piece(mats.pillarWood, halfW * 2, 0.15, 0.16, 0, deckY + 2.64, wallZ + 0.035);
  for (const side of [-1, 1]) {
    const mid = side * halfW * 0.56;
    for (const edge of [-1, 1]) {
      piece(mats.pillarWood, 0.095, 2.55, 0.15, mid + edge * 0.83, deckY + 1.28, wallZ + 0.065);
    }
    piece(mats.darkWood, halfW - 1.02, 0.11, 0.15, side * (halfW + 1.02) / 2, deckY + 0.49, wallZ + 0.062);
    piece(mats.pillarWood, 0.13, 2.52, 0.22, side * 0.99, deckY + 1.26, wallZ + 0.145);
    for (const y of [0.12, 0.62, 1.84, 2.26]) {
      piece(mats.pillarWood, 0.85, 0.078, 0.068, side * 0.44, deckY + y, wallZ + 0.201);
    }
    piece(mats.pillarWood, 0.065, 2.35, 0.065, side * 0.049, deckY + 1.19, wallZ + 0.211);
    piece(mats.bronze, 0.115, 0.17, 0.042, side * 0.32, deckY + 1.20, wallZ + 0.214);
    // Twin side galleries: return the handrail through the corner; no loose balusters.
    piece(mats.darkWood, 0.1, 0.09, railZ * 2, side * corner, deckY + 0.17, 0);
    for (let k = 1; k <= 20; k++) {
      piece(mats.pillarWood, 0.067, 0.58, 0.065, side * corner, deckY + 0.45, railZ - k * railZ / 10);
    }
    for (const sz of [-railZ, 0]) {
      piece(mats.pillarWood, 0.18, eaveY - deckY, 0.18, side * corner, (eaveY + deckY) / 2, sz);
      piece(mats.stoneWall, 0.29, 0.20, 0.29, side * corner, deckY + 0.1, sz);
    }
    piece(mats.pillarWood, 0.25, 0.19, railZ * 2, side * corner, eaveY, 0);
  }

  const run = ACADEMY.stairRun;
  const { bottomY, rise, steps, tread, riser, stone, width, nose, rail, post } = ACADEMY_STAIRS;
  piece(mats.stoneWall, stone.width, 0.28, stone.depth, 0, bottomY - 0.14, stone.z);
  for (let i = 0; i < steps; i++) {
    const z = front + run - (i + 0.5) * tread;
    const top = bottomY + (i + 1) * riser;
    piece(mats.woodFloor, width, 0.087, tread + 2 * nose, 0, top - 0.0435, z);
    piece(mats.pillarWood, 2.12, riser, 0.052, 0, top - riser / 2, z + tread * 0.5 - 0.039);
  }
  for (const x of [-rail, rail]) {
    const length = Math.hypot(run, rise);
    const angle = Math.atan2(rise, run);
    piece(mats.darkWood, 0.14, 0.23, length, x, bottomY + rise / 2 - 0.076, front + run / 2).rotation.x = angle;
    piece(mats.pillarWood, 0.096, 0.095, length, x, bottomY + rise / 2 + 0.78, front + run / 2).rotation.x = angle;
    for (let j = 0; j <= 4; j++) {
      const t = j / 4;
      const width = j === 0 || j === 4 ? post : 0.063;
      piece(mats.darkWood, width, 0.88, width, x, bottomY + rise * t + 0.39, front + run * (1 - t));
    }
  }
  g.add(academyThreshold(mats, bottomY));
  return bottomY;
}

/** A ventilated bamboo store, set back between the front stilts. Keep every
 * piece behind the existing wall collider and clear of the stair opening. */
function academyStore(mats: Mats): THREE.Group {
  const store = new THREE.Group();
  const put = (geo: THREE.BufferGeometry, mat: THREE.MeshStandardMaterial, x: number, y: number, z: number) => {
    if (geo instanceof THREE.BoxGeometry && mat !== mats.bambooWall) dressTimber(geo, mat, store.children.length);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    mesh.receiveShadow = mesh.castShadow = true;
    store.add(mesh);
    return mesh;
  };
  for (const side of [-1, 1]) {
    const x = side * 3.32;
    put(new THREE.BoxGeometry(4.28, 0.93, 0.06), mats.bambooWall, x, 0.68, 2.76);
    for (const y of [0.22, 1.13]) put(new THREE.BoxGeometry(4.34, 0.095, 0.11), mats.darkWood, x, y, 2.82);
    for (let i = -2; i <= 2; i++) {
      put(new THREE.BoxGeometry(0.083, 1.36, 0.093), mats.pillarWood, x + i * 1.06, 0.68, 2.87);
    }
  }
  // Covered crocks on the sheltered side. Roll the lip and foot into the profile.
  const form = [[0.25, 0], [0.28, 0.04], [0.26, 0.08], [0.37, 0.38], [0.41, 0.6],
    [0.395, 0.72], [0.32, 0.83], [0.27, 0.85], [0.27, 0.89], [0.31, 0.9], [0.305, 0.94]];
  for (const [x, scale] of [[-4.17, 1], [-3.37, 0.72]]) {
    const profile = form.map(([r, h]) => new THREE.Vector2(r * scale, h * scale));
    put(new THREE.LatheGeometry(profile, 18), mats.clayJar, x, 0, 3.37);
    put(new THREE.CylinderGeometry(0.29, 0.33, 0.048, 18), mats.woodFloor,
      x, scale * 0.96, 3.37).scale.setScalar(scale);
    put(new THREE.BoxGeometry(0.22, 0.06, 0.062), mats.pillarWood,
      x, scale * 1.01, 3.37).rotation.y = scale * 4.1;
  }
  return store;
}

/** Build a complete stilt house (吊脚楼) with diagonal X-bracing, recessed door, stairs & handrails. */
function buildStiltHouse(
  opts: {
    x: number;
    z: number;
    rot?: number;
    width: number;
    depth: number;
    wallH: number;
    deckLift?: number;
    floors?: number;
    wallMat: THREE.MeshStandardMaterial;
    signText?: string;
    openFront?: boolean;
    addLanterns?: boolean;
    academy?: ReturnType<typeof academyPaper>;
    settlement?: Settlement;
    household?: number;
  },
  mats: Mats,
  texLib: TextureLibrary,
  lanterns: THREE.Group[],
  colliders: BoxCollider[],
): THREE.Group {
  const g = new THREE.Group();
  const baseY = heightAt(opts.x, opts.z);
  const rot = opts.rot ?? 0;
  g.position.set(opts.x, baseY, opts.z);
  g.rotation.y = rot;

  const lift = opts.deckLift ?? 1.45;
  const w = opts.width;
  const d = opts.depth;
  const floors = opts.floors ?? 1;
  const deckW = w + 1.5;
  const deckD = opts.academy ? ACADEMY_STAIRS.deckDepth : d + 1.9;

  if (opts.academy) {
    // Lift the heavy second tint on the scanned lumber, especially below the deep roof.
    // These clones keep the original UV transforms and texture storage.
    const pillarWood = mats.pillarWood.clone(), darkWood = mats.darkWood.clone();
    pillarWood.color.setHex(0xcaa587);
    darkWood.color.setHex(0xd2b395);
    mats = {
      ...mats, pillarWood, darkWood,
      woodFloor: mats.woodFloor.clone(), bambooWall: mats.bambooWall.clone(),
      windowPaper: opts.academy.windowPaper, lanternMat: opts.academy.lanternMat,
      stoneWall: texLib.pbrMaterial('rock_face_03', 0.62, 0.28, {
        color: 0x92a5af, roughness: 0.88, normalScale: new THREE.Vector2(0.54, 0.54),
      }),
    };
  }

  const district = opts.settlement;
  if (district) mats = { ...mats, darkWood: district.timber, pillarWood: district.accent };

  // Timber stilt legs + stone plinths + diagonal X-braces
  const stiltX = [-deckW * 0.44, 0, deckW * 0.44];
  const stiltZ = [-deckD * 0.44, 0, deckD * 0.44];
  for (const sx of stiltX) {
    for (const sz of stiltZ) {
      const col = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.2, lift + 4.4, 8), mats.pillarWood);
      if (opts.academy) dressAcademyPost(col.geometry, mats.pillarWood);
      col.position.set(sx, lift * 0.5 - 2.2, sz);
      col.castShadow = true;
      col.receiveShadow = true;
      g.add(col);
      const pad = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.39, 0.44, 8), mats.stoneWall);
      const world = new THREE.Vector3(sx, 0, sz).applyEuler(g.rotation).add(g.position);
      const ground = opts.academy ? heightAt(world.x, world.z) - baseY : 0;
      pad.position.set(sx, ground - 0.08, sz);
      pad.receiveShadow = true;
      g.add(pad);
    }
  }

  for (const sz of [-deckD * 0.44, deckD * 0.44]) {
    const beam = new THREE.Mesh(new THREE.BoxGeometry(deckW * 0.92, 0.22, 0.2), mats.darkWood);
    beam.position.set(0, lift - 0.22, sz);
    g.add(beam);
    // Diagonal timber bracing beneath veranda
    for (const sx of [-1, 1]) {
      const brace = new THREE.Mesh(new THREE.BoxGeometry(0.1, 1.6, 0.1), mats.pillarWood);
      brace.position.set(sx * deckW * 0.22, lift - 0.85, sz);
      brace.rotation.z = sx * 0.65;
      if (opts.academy) {
        brace.position.set(sx * (deckW * 0.44 - 0.48), lift - 0.74, sz);
        brace.rotation.z = sx * Math.PI / 4;
        brace.scale.y = 0.9;
      }
      g.add(brace);
    }
  }

  const deck = new THREE.Mesh(new THREE.BoxGeometry(deckW, opts.academy ? ACADEMY_STAIRS.deckThickness : 0.26, deckD), mats.woodFloor);
  deck.position.y = lift;
  deck.castShadow = true;
  deck.receiveShadow = true;
  g.add(deck);

  // Front wooden staircase with side stringers & balusters
  if (opts.academy) {
    const bottomY = addAcademyPorch(g, mats, deckW, deckD, lift, opts.wallH);
    const paving = academyPaving(texLib);
    g.add(paving, academyStore(mats));
    g.updateMatrixWorld();
    const toSchool = g.matrixWorld.clone().invert();
    for (const mat of [mats.darkWood, mats.pillarWood, mats.woodFloor, mats.bambooWall,
      mats.stoneWall, opts.wallMat, paving.material]) {
      shelterLight(mat, toSchool, opts.academy.night, bottomY);
    }
  } else {
    const stepCount = Math.max(4, Math.round(lift / 0.3));
    for (let s = 0; s < stepCount; s++) {
      const t = (s + 0.5) / stepCount;
      const step = new THREE.Mesh(new THREE.BoxGeometry(2.15, 0.2, 0.42), mats.woodFloor);
      step.position.set(0, t * lift, deckD * 0.5 + (1 - t) * 1.45);
      step.castShadow = true;
      step.receiveShadow = true;
      g.add(step);
    }
    for (const sx of [-1.08, 1.08]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 2.0), mats.darkWood);
      rail.position.set(sx, lift * 0.55 + 0.62, deckD * 0.5 + 0.72);
      rail.rotation.x = Math.atan2(lift, 1.5);
      g.add(rail);
    }
  }

  // Carved veranda balustrade + corner posts
  const railY = lift + 0.88;
  for (const side of [-1, 1]) {
    const sideRail = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, deckD * 0.96), mats.darkWood);
    sideRail.position.set(side * (deckW * 0.48), railY, 0);
    const frontSeg = new THREE.Mesh(new THREE.BoxGeometry(deckW * 0.34, 0.12, 0.12), mats.darkWood);
    frontSeg.position.set(side * (deckW * 0.31), railY, deckD * 0.48);
    const cornerPost = new THREE.Mesh(new THREE.BoxGeometry(0.16, 1.02, 0.16), mats.darkWood);
    cornerPost.position.set(side * (deckW * 0.48), lift + 0.52, deckD * 0.48);
    g.add(sideRail, frontSeg, cornerPost);
  }

  let curY = lift + 0.13;
  for (let f = 0; f < floors; f++) {
    const shrink = 1 - f * 0.12;
    const fw = w * shrink;
    const fd = d * shrink;
    const fh = opts.wallH * (f === 0 ? 1 : 0.88);

    for (const sx of [-fw * 0.5, fw * 0.5]) {
      for (const sz of [-fd * 0.5, fd * 0.5]) {
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.18, fh, 8), mats.pillarWood);
        if (opts.academy) dressAcademyPost(post.geometry, mats.pillarWood);
        post.position.set(sx, curY + fh * 0.5, sz);
        post.castShadow = true;
        g.add(post);
      }
    }

    if (opts.openFront && f === 0) {
      const back = new THREE.Mesh(new THREE.BoxGeometry(fw, fh, 0.24), opts.wallMat);
      back.position.set(0, curY + fh * 0.5, -fd * 0.5);
      back.castShadow = true;
      back.receiveShadow = true;
      g.add(back);
      for (const sx of [-1, 1]) {
        const sideW = new THREE.Mesh(new THREE.BoxGeometry(0.24, fh, fd), opts.wallMat);
        sideW.position.set(sx * fw * 0.5, curY + fh * 0.5, 0);
        sideW.castShadow = true;
        sideW.receiveShadow = true;
        g.add(sideW);
      }
      const counter = new THREE.Mesh(new THREE.BoxGeometry(fw * 0.72, 1.0, 0.72), mats.darkWood);
      counter.position.set(0, curY + 0.5, fd * 0.18);
      counter.castShadow = true;
      g.add(counter);
    } else {
      const box = new THREE.Mesh(new THREE.BoxGeometry(fw, fh, fd), opts.wallMat);
      if (opts.academy) {
        // Keep the plaster scan at the same physical scale around the corners.
        const uv = box.geometry.getAttribute('uv');
        for (let i = 0; i < 8; i++) uv.setX(i, uv.getX(i) * fd / fw); // +/-X faces
      }
      box.position.y = curY + fh * 0.5;
      box.castShadow = true;
      box.receiveShadow = true;
      g.add(box);

      if (f === 0) {
        const dh = Math.min(2.38, fh * 0.78);
        const doorFrame = new THREE.Mesh(new THREE.BoxGeometry(2.05, dh + 0.18, 0.22), mats.pillarWood);
        doorFrame.position.set(0, curY + dh * 0.5 + 0.05, fd * 0.5 + 0.04);
        const door = new THREE.Mesh(new THREE.BoxGeometry(1.75, dh, 0.12), mats.darkWood);
        door.position.set(0, curY + dh * 0.5, fd * 0.5 + (opts.academy ? 0.14 : district ? 0.12 : 0.08));
        g.add(doorFrame, door);
        for (const kx of [-0.32, 0.32]) {
          const ring = new THREE.Mesh(new THREE.TorusGeometry(0.08, 0.018, 6, 12), mats.bronze);
          ring.position.set(kx, curY + dh * 0.48, fd * 0.5 + (opts.academy ? 0.247 : district ? 0.197 : 0.16));
          g.add(ring);
        }
      }
      const winY = curY + fh * 0.56;
      if (fw >= 7.5) {
        addWindow(g, mats, -fw * 0.28, winY, fd * 0.5 + 0.04, 0, 1.5, 1.2);
        addWindow(g, mats, fw * 0.28, winY, fd * 0.5 + 0.04, 0, 1.5, 1.2);
      } else if (district) {
        for (const side of [-1, 1]) addWindow(g, mats, side * fw * 0.29, winY, fd * 0.5 + 0.04, 0, 1.24, 0.96);
      } else if (f > 0) {
        addWindow(g, mats, 0, winY, fd * 0.5 + 0.04, 0, 1.5, 1.15);
      }
      if (district) {
        const rackSide = (opts.household ?? 0) % 2 ? -1 : 1;
        if (district.district === 'village') {
          addWindow(g, mats, rackSide * 1.88, winY, -fd / 2 - 0.04, Math.PI, 1.48, 1.02);
        } else {
          for (const side of [-1, 1]) addWindow(g, mats, side * fw * 0.25, winY, -fd / 2 - 0.04, Math.PI, 1.36, 1.06);
        }
      }
      if (opts.academy) {
        g.add(academyGallery(mats));
      } else {
        addWindow(g, mats, fw * 0.5 + 0.04, winY, 0, Math.PI * 0.5, 1.4, 1.15);
        addWindow(g, mats, -fw * 0.5 - 0.04, winY, 0, -Math.PI * 0.5, 1.4, 1.15);
      }
    }

    if (f < floors - 1) {
      const skirt = district ? settlementRoof(fw + 2.4, fd + 2.4, 0.95, district, false)
        : makeCurvedRoof(fw + 2.4, fd + 2.4, 0.95, mats);
      skirt.position.y = curY + fh - 0.15;
      g.add(skirt);
    } else {
      const height = Math.max(2.15, fd * 0.35);
      const mainRoof = district ? settlementRoof(fw + 3.1, fd + 3.3, height, district)
        : (opts.academy ? academyRoof : makeCurvedRoof)(fw + 3.1, fd + 3.3, height, mats);
      mainRoof.position.y = curY + fh - 0.12;
      g.add(mainRoof);
    }
    curY += fh;
  }

  if (district) dressHouse(g, opts, mats, district);
  if (opts.signText) {
    const signTex = signBoard(texLib, opts.signText, false);
    const sign = new THREE.Mesh(
      new THREE.BoxGeometry(2.6, 0.72, 0.12),
      new THREE.MeshStandardMaterial({ map: signTex, roughness: 0.42, metalness: 0.18 }),
    );
    sign.position.set(0, lift + opts.wallH - 0.2, d * 0.5 + 0.78);
    if (opts.academy || district) {
      // The old sign intersected the lintel; only the lower halves of the characters were legible.
      sign.position.set(0, lift + opts.wallH - 0.55, d * 0.5 + 0.90);
      sign.scale.y = 0.84;
      // Map calligraphy only to the board face; edges are timber, not miniature signs.
      const uv = sign.geometry.getAttribute('uv');
      for (let i = 0; i < uv.count; i++) {
        if (sign.geometry.attributes.normal.getZ(i) < 0.5) uv.setXY(i, 0.075, 0.35);
      }
    }
    g.add(sign);
  }

  if (opts.addLanterns) {
    for (const sx of [-1, 1]) {
      const l = makeLantern(mats, !!opts.academy);
      l.position.set(sx * (w * 0.36), lift + opts.wallH - 0.08, d * 0.5 + 1.1);
      l.userData.phase = opts.x * 0.2 + sx;
      if (district?.pinLamp) {
        const shade = l.position.clone().add(new THREE.Vector3(0, -0.58, 0));
        district.pinLamp(sx, shade.applyEuler(g.rotation).add(g.position));
      }
      lanterns.push(l);
      g.add(l);
    }
  }

  if (opts.academy) {
    fitAcademyPaper(g, mats.windowPaper);
    let seed = 0;
    const timber = new Set([mats.pillarWood, mats.darkWood, mats.woodFloor]);
    g.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh) || !timber.has(obj.material)) return;
      // Geometry below the lantern pivot is animated; keep its shadow flags as authored.
      if (obj.geometry instanceof THREE.BoxGeometry && obj.parent === g) {
        dressTimber(obj.geometry, obj.material, seed++);
        obj.castShadow = obj.receiveShadow = true;
      }
    });
  }
  colliders.push({ kind: 'box', cx: opts.x, cz: opts.z, hx: w * 0.52, hz: opts.academy ? ACADEMY_STAIRS.wall : d * 0.52, rot,
    deck: { halfWidth: deckW / 2, halfDepth: deckD / 2 }, ...(opts.academy && { stairRails: true }) });
  return g;
}

/** Build the iconic 5-storey Gu Yue Clan Leader Tower (五层家主阁). */
function buildClanTower(mats: Mats, texLib: TextureLibrary, lanterns: THREE.Group[], colliders: BoxCollider[]): THREE.Group {
  const lm = LANDMARKS.tower;
  const g = new THREE.Group();
  g.position.set(lm.x, heightAt(lm.x, lm.z), lm.z);

  const pod1 = new THREE.Mesh(new THREE.BoxGeometry(16.8, 1.45, 15.8), mats.stoneWall);
  pod1.position.y = 0.42;
  pod1.castShadow = true;
  pod1.receiveShadow = true;
  const pod2 = new THREE.Mesh(new THREE.BoxGeometry(14.4, 1.0, 13.4), mats.stoneFloor);
  pod2.position.y = 1.44;
  pod2.castShadow = true;
  pod2.receiveShadow = true;
  g.add(pod1, pod2);

  // Carved stone staircase & balustrades
  for (let i = 0; i < 6; i++) {
    const st = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.34, 0.65), mats.stoneFloor);
    st.position.set(0, 0.2 + i * 0.32, 7.2 + (5 - i) * 0.52);
    st.receiveShadow = true;
    g.add(st);
  }
  for (const sx of [-2.4, 2.4]) {
    const cheek = new THREE.Mesh(new THREE.BoxGeometry(0.45, 1.5, 3.6), mats.stoneWall);
    cheek.position.set(sx, 0.85, 8.6);
    cheek.rotation.x = 0.46;
    g.add(cheek);
  }

  let curY = 1.94;
  const tiers = [
    { w: 11.4, d: 10.4, h: 3.45 },
    { w: 9.8, d: 9.0, h: 3.0 },
    { w: 8.3, d: 7.6, h: 2.7 },
    { w: 6.9, d: 6.3, h: 2.4 },
    { w: 5.5, d: 5.1, h: 2.2 },
  ];

  tiers.forEach((t, idx) => {
    // Lime-plaster walls on every storey: under the tower's own deep eaves they stay luminous on skylight alone,
    // framed by a dark timber wainscot below and an eave frieze above
    const wall = new THREE.Mesh(new THREE.BoxGeometry(t.w, t.h, t.d), mats.plaster);
    wall.position.y = curY + t.h * 0.5;
    wall.castShadow = true;
    wall.receiveShadow = true;
    g.add(wall);
    const wainscot = new THREE.Mesh(new THREE.BoxGeometry(t.w + 0.1, 0.78, t.d + 0.1), mats.darkWood);
    wainscot.position.y = curY + 0.39;
    const frieze = new THREE.Mesh(new THREE.BoxGeometry(t.w + 0.12, 0.3, t.d + 0.12), mats.darkWood);
    frieze.position.y = curY + t.h - 0.15;
    g.add(wainscot, frieze);

    // Balustraded gallery (平座) ringing each upper storey
    if (idx > 0) {
      const gw = t.w + 1.5;
      const gd = t.d + 1.5;
      const deck = new THREE.Mesh(new THREE.BoxGeometry(gw, 0.16, gd), mats.woodFloor);
      deck.position.y = curY + 0.02;
      deck.castShadow = true;
      deck.receiveShadow = true;
      g.add(deck);
      const railY = curY + 0.58;
      for (const side of [-1, 1]) {
        const across = new THREE.Mesh(new THREE.BoxGeometry(gw, 0.09, 0.09), mats.redLacquer);
        across.position.set(0, railY, (side * gd) / 2);
        const along = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.09, gd), mats.redLacquer);
        along.position.set((side * gw) / 2, railY, 0);
        const midA = new THREE.Mesh(new THREE.BoxGeometry(gw, 0.05, 0.05), mats.redLacquer);
        midA.position.set(0, railY - 0.26, (side * gd) / 2);
        const midB = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, gd), mats.redLacquer);
        midB.position.set((side * gw) / 2, railY - 0.26, 0);
        g.add(across, along, midA, midB);
      }
      for (let k = 1; k < 8; k++) {
        const fx = -gw / 2 + (gw / 8) * k;
        for (const side of [-1, 1]) {
          const baluster = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.52, 0.06), mats.redLacquer);
          baluster.position.set(fx, curY + 0.34, (side * gd) / 2);
          g.add(baluster);
        }
      }
    }

    // Lacquered red corner & mid columns + upper veranda rail
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const p = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.21, t.h, 8), mats.redLacquer);
        p.position.set(sx * (t.w * 0.5 + 0.16), curY + t.h * 0.5, sz * (t.d * 0.5 + 0.16));
        p.castShadow = true;
        g.add(p);
      }
    }

    const wy = curY + t.h * 0.54;
    if (idx > 0) {
      addWindow(g, mats, 0, wy, t.d * 0.5 + 0.04, 0, t.w * 0.36, t.h * 0.48);
      addWindow(g, mats, 0, wy, -t.d * 0.5 - 0.04, Math.PI, t.w * 0.36, t.h * 0.48);
    } else {
      addWindow(g, mats, -3.2, wy, t.d * 0.5 + 0.04, 0, 1.85, 1.55);
      addWindow(g, mats, 3.2, wy, t.d * 0.5 + 0.04, 0, 1.85, 1.55);
      const grandDoor = new THREE.Mesh(new THREE.BoxGeometry(2.3, 2.7, 0.16), mats.redLacquer);
      grandDoor.position.set(0, curY + 1.35, t.d * 0.5 + 0.06);
      g.add(grandDoor);
    }
    addWindow(g, mats, t.w * 0.5 + 0.04, wy, 0, Math.PI * 0.5, t.d * 0.34, t.h * 0.46);
    addWindow(g, mats, -t.w * 0.5 - 0.04, wy, 0, -Math.PI * 0.5, t.d * 0.34, t.h * 0.46);

    const roof = makeCurvedRoof(t.w + 3.5, t.d + 3.5, idx === tiers.length - 1 ? 2.9 : 1.18, mats);
    roof.position.y = curY + t.h - 0.12;
    g.add(roof);
    curY += t.h;
  });

  const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.26, 2.0, 8), mats.bronze);
  spire.position.y = curY + 3.45;
  g.add(spire);

  const signTex = signBoard(texLib, '古月家主阁', false);
  const sign = new THREE.Mesh(
    new THREE.BoxGeometry(3.5, 0.94, 0.16),
    new THREE.MeshStandardMaterial({ map: signTex, roughness: 0.4, metalness: 0.22 }),
  );
  sign.position.set(0, 4.95, 5.98);
  g.add(sign);

  for (const sx of [-2.8, 2.8]) {
    const l = makeLantern(mats);
    l.position.set(sx, 5.15, 6.45);
    l.userData.phase = sx;
    lanterns.push(l);
    g.add(l);
  }

  colliders.push({ kind: 'box', cx: lm.x, cz: lm.z, hx: 7.4, hz: 6.9, rot: 0 });
  return g;
}

/** Build the fortified Gu Yue Clan Gate with burning pitch wall-torches & palisade. */
function buildClanGate(
  mats: Mats,
  texLib: TextureLibrary,
  lanterns: THREE.Group[],
  banners: THREE.Mesh[],
  colliders: BoxCollider[],
  emberSources: number[],
): { group: THREE.Group; torchLights: THREE.PointLight[] } {
  const lm = LANDMARKS.guyue_gate;
  const g = new THREE.Group();
  const baseY = heightAt(lm.x, lm.z);
  g.position.set(lm.x, baseY, lm.z);
  const torchLights: THREE.PointLight[] = [];

  for (const sx of [-1, 1]) {
    const tx = sx * 4.5;
    const base = new THREE.Mesh(new THREE.BoxGeometry(3.7, 3.9, 3.7), mats.stoneWall);
    base.position.set(tx, 1.75, 0);
    base.castShadow = true;
    base.receiveShadow = true;
    g.add(base);

    const upper = new THREE.Mesh(new THREE.BoxGeometry(3.3, 2.45, 3.3), mats.darkWood);
    upper.position.set(tx, 4.85, 0);
    upper.castShadow = true;
    g.add(upper);

    const roof = makeCurvedRoof(5.0, 5.0, 1.75, mats);
    roof.position.set(tx, 5.95, 0);
    g.add(roof);

    // Burning pitch torches mounted on both faces of the gate bastions (illuminates night Wolf Tide!)
    for (const sz of [-1, 1]) {
      const holder = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.05, 0.95, 6), mats.iron);
      holder.position.set(sx * 2.55, 2.55, sz * 1.98);
      holder.rotation.x = sz * 0.32;
      g.add(holder);

      const flame = makeAnimatedFlame(mats.flameMat, 0.72);
      flame.position.set(sx * 2.55, 3.05, sz * 2.18);
      g.add(flame);
      emberSources.push(lm.x + sx * 2.55, baseY + 3.2, lm.z + sz * 2.18);
    }

    // Clan banner flying atop each gate tower
    const b = makeBanner(texLib, mats, '古月', 3.4, 0.78, 1.9, '#5e1c16', '#e6c882', banners);
    b.position.set(tx + sx * 1.2, 6.2, 1.4);
    g.add(b);

    colliders.push({ kind: 'box', cx: lm.x + tx, cz: lm.z, hx: 1.9, hz: 1.9, rot: 0 });
  }

  // Two strong flickering gateway battle-torch point lights (inside & outside gate arch)
  for (const sz of [-2.4, 2.8]) {
    const tl = new THREE.PointLight(0xff8c38, 0, 26, 1.4);
    tl.position.set(0, 3.6, sz);
    torchLights.push(tl);
    g.add(tl);
  }

  const lintel = new THREE.Mesh(new THREE.BoxGeometry(6.4, 1.38, 2.6), mats.darkWood);
  lintel.position.set(0, 4.48, 0);
  lintel.castShadow = true;
  g.add(lintel);
  const gateRoof = makeCurvedRoof(8.0, 4.4, 1.7, mats);
  gateRoof.position.set(0, 5.14, 0);
  g.add(gateRoof);

  const plaqueTex = signBoard(texLib, '古月寨', false);
  const plaque = new THREE.Mesh(
    new THREE.BoxGeometry(3.2, 0.94, 0.14),
    new THREE.MeshStandardMaterial({ map: plaqueTex, roughness: 0.4, metalness: 0.2 }),
  );
  plaque.position.set(0, 4.48, 1.36);
  g.add(plaque);

  for (const sx of [-2.4, 2.4]) {
    const l = makeLantern(mats);
    l.position.set(sx, 4.18, 1.52);
    l.userData.phase = sx * 1.3;
    lanterns.push(l);
    g.add(l);
  }

  // Sharpened log palisade wings with horizontal cross-rail timbers
  const logGeo = new THREE.CylinderGeometry(0.14, 0.19, 3.55, 6);
  for (const side of [-1, 1]) {
    for (let k = 0; k < 22; k++) {
      const px = side * (6.6 + k * 0.72);
      const pz = -Math.pow(k / 22, 1.8) * 7.5;
      const worldY = heightAt(lm.x + px, lm.z + pz) - baseY;
      const log = new THREE.Mesh(logGeo, mats.mossWood);
      log.position.set(px, worldY + 1.5, pz);
      log.castShadow = true;
      log.receiveShadow = true;
      g.add(log);
    }
    colliders.push({ kind: 'box', cx: lm.x + side * 14.5, cz: lm.z - 2.6, hx: 8.2, hz: 1.0, rot: side * 0.34 });
  }

  return { group: g, torchLights };
}

/** Build the octagonal carved Gu Yue ceremonial plaza altar, 8 clan banners & shader-flame braziers. */
function buildPlaza(
  mats: Mats,
  texLib: TextureLibrary,
  banners: THREE.Mesh[],
  emberSources: number[],
): { group: THREE.Group; brazierLights: THREE.PointLight[] } {
  const lm = LANDMARKS.plaza;
  const g = new THREE.Group();
  const baseY = heightAt(lm.x, lm.z);
  g.position.set(lm.x, baseY, lm.z);

  // Broad lower circular flagstone plaza + raised recessed octagonal ceremonial altar podium
  const [top, riser, paving] = PLAZA_STEPS;
  const disc = new THREE.Mesh(new THREE.CylinderGeometry(paving.radius, 12.8, 0.24, 48), mats.stoneFloor);
  disc.position.y = paving.height - 0.12;
  disc.receiveShadow = true;
  g.add(disc);

  const octBase = new THREE.Mesh(new THREE.CylinderGeometry(riser.radius, 7.6, 0.28, 8), mats.stoneWall);
  octBase.position.y = riser.height - 0.14;
  octBase.rotation.y = Math.PI / 8;
  octBase.receiveShadow = true;
  const octTop = new THREE.Mesh(new THREE.CylinderGeometry(top.radius, top.radius, 0.08, 8), mats.stoneFloor);
  octTop.position.y = top.height - 0.04;
  octTop.rotation.y = Math.PI / 8;
  octTop.receiveShadow = true;
  g.add(octBase, octTop);

  // Subtle inlaid bronze compass trim flush into the altar surface (replaces old thick torus pipe!)
  const inlay = new THREE.Mesh(new THREE.RingGeometry(4.8, 5.05, 8), mats.bronze);
  inlay.rotation.x = -Math.PI * 0.5;
  inlay.rotation.z = Math.PI / 8;
  inlay.position.y = 0.41;
  g.add(inlay);

  // 8 perimeter stone lantern-and-banner pillars framing the ceremonial plaza
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
    const rx = Math.cos(a) * 11.2;
    const rz = Math.sin(a) * 11.2;
    const plinth = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.9, 0.66), mats.stoneWall);
    plinth.position.set(rx, 0.45, rz);
    plinth.castShadow = true;
    g.add(plinth);
    if (i % 2 === 0) {
      const b = makeBanner(texLib, mats, '古月', 4.3, 0.72, 2.0, '#4f1b16', '#dfc07c', banners);
      b.position.set(rx, 0.85, rz);
      b.rotation.y = -a + Math.PI * 0.5;
      g.add(b);
    }
  }

  // Four carved bronze tripod incense braziers with animated multi-layer shader flames & ember sources
  const brazierLights: THREE.PointLight[] = [];
  for (const [idx, [bx, bz]] of [
    [-7.9, -7.9],
    [7.9, -7.9],
    [-7.9, 7.9],
    [7.9, 7.9],
  ].entries()) {
    const ped = new THREE.Mesh(new THREE.CylinderGeometry(0.48, 0.66, 0.76, 8), mats.stoneWall);
    ped.position.set(bx, 0.48, bz);
    ped.castShadow = true;
    const bowl = new THREE.Mesh(new THREE.CylinderGeometry(0.76, 0.44, 0.62, 12), mats.bronze);
    bowl.position.set(bx, 1.12, bz);
    bowl.castShadow = true;
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.74, 0.06, 8, 16), mats.bronze);
    rim.rotation.x = Math.PI * 0.5;
    rim.position.set(bx, 1.42, bz);
    const flame = makeAnimatedFlame(mats.flameMat, 1.05);
    flame.position.set(bx, 1.38, bz);
    g.add(ped, bowl, rim, flame);
    emberSources.push(lm.x + bx, baseY + 1.55, lm.z + bz);

    if (idx < 2) {
      const bl = new THREE.PointLight(0xff923e, 0, 22, 1.5);
      bl.position.set(bx, 2.3, bz);
      brazierLights.push(bl);
      g.add(bl);
    }
  }

  return { group: g, brazierLights };
}

/** Build lived-in Gu Yue village props: weapon racks, shop banners, wine vats, crates, cart. */
function buildVillageProps(mats: Mats, texLib: TextureLibrary, banners: THREE.Mesh[]): THREE.Group {
  const g = new THREE.Group();

  // 1. Tall fluttering Wine Shop banner (青竹酒) & stacked red-cloth-sealed clay wine jars
  const ws = LANDMARKS.wineShop;
  const wineBanner = makeBanner(texLib, mats, '青竹酒', 5.2, 0.85, 2.5, '#2b4738', '#e8d094', banners);
  wineBanner.position.set(ws.x - 4.4, heightAt(ws.x - 4.4, ws.z + 3.2), ws.z + 3.2);
  wineBanner.rotation.y = 0.6;
  g.add(wineBanner);

  for (let i = 0; i < 6; i++) {
    const vx = ws.x - 3.8 + (i % 3) * 0.72;
    const vz = ws.z + 2.2 + Math.floor(i / 3) * 0.78;
    const vy = heightAt(vx, vz);
    const jar = new THREE.Mesh(new THREE.SphereGeometry(0.32, 12, 10), mats.clayJar);
    jar.scale.set(1, 1.24, 1);
    jar.position.set(vx, vy + 0.36, vz);
    jar.castShadow = true;
    const seal = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 0.14, 10), mats.redCloth);
    seal.position.set(vx, vy + 0.74, vz);
    g.add(jar, seal);
  }

  // 2. Market Shop banner (杂货蛊食) + wooden supply crates
  const sh = LANDMARKS.shop;
  const shopBanner = makeBanner(texLib, mats, '元石杂货', 4.9, 0.82, 2.4, '#473624', '#ecd498', banners);
  shopBanner.position.set(sh.x - 3.6, heightAt(sh.x - 3.6, sh.z + 3.8), sh.z + 3.8);
  shopBanner.rotation.y = -0.3;
  g.add(shopBanner);

  for (const [ox, oz, s] of [
    [-4.2, 1.4, 0.88],
    [-4.1, 2.35, 0.74],
    [-3.3, 1.75, 0.65],
  ]) {
    const cx = sh.x + ox;
    const cz = sh.z + oz;
    const crate = new THREE.Mesh(new THREE.BoxGeometry(s, s, s), mats.woodFloor);
    crate.position.set(cx, heightAt(cx, cz) + s * 0.5, cz);
    crate.rotation.y = ox;
    crate.castShadow = true;
    crate.receiveShadow = true;
    g.add(crate);
  }

  // 3. Academy wooden weapon racks (spears & bamboo practice staffs)
  const ac = LANDMARKS.academy;
  for (const [rx, rz, rot] of [
    [ac.x + 6.4, ac.z - 4.2, 0.4],
    [LANDMARKS.guyue_gate.x + 6.5, LANDMARKS.guyue_gate.z - 4.5, -0.35],
  ]) {
    const rack = new THREE.Group();
    rack.position.set(rx, heightAt(rx, rz), rz);
    rack.rotation.y = rot;
    for (const sx of [-1.05, 1.05]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.65, 0.12), mats.darkWood);
      leg.position.set(sx, 0.82, 0);
      leg.castShadow = true;
      rack.add(leg);
    }
    const cross = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.1, 0.12), mats.darkWood);
    cross.position.y = 1.25;
    rack.add(cross);
    for (let s = -2; s <= 2; s++) {
      const spear = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.028, 2.3, 6), mats.pillarWood);
      spear.position.set(s * 0.36, 1.15, 0.06);
      spear.rotation.x = -0.14;
      const tip = new THREE.Mesh(new THREE.ConeGeometry(0.055, 0.26, 5), mats.iron);
      tip.position.set(s * 0.36, 2.34, -0.1);
      rack.add(spear, tip);
    }
    g.add(rack);
  }

  return g;
}

/** Build the Spirit Spring enclosed karst grotto with hanging stalactites & stepped stone walkway. */
/**
 * Drop every triangle of a displaced shell whose centroid lies where `cut` says: an opening through the rock.
 * `cut` receives both the centroid and its direction from the shell's centre.
 */
function cutWhere(geo: THREE.BufferGeometry, cut: (centroid: THREE.Vector3, dir: THREE.Vector3) => boolean): THREE.BufferGeometry {
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const keep: number[] = [];
  const p = new THREE.Vector3();
  const m = new THREE.Vector3();
  const dir = new THREE.Vector3();
  for (let i = 0; i < pos.count; i += 3) {
    m.set(0, 0, 0);
    for (let j = 0; j < 3; j++) m.add(p.fromBufferAttribute(pos, i + j));
    m.multiplyScalar(1 / 3);
    if (cut(m, dir.copy(m).normalize())) continue;
    keep.push(i, i + 1, i + 2);
  }
  const out = new THREE.BufferGeometry();
  for (const name of ['position', 'normal', 'uv']) {
    const attr = geo.getAttribute(name) as THREE.BufferAttribute;
    const arr = new Float32Array(keep.length * attr.itemSize);
    keep.forEach((src, k) => {
      for (let j = 0; j < attr.itemSize; j++) arr[k * attr.itemSize + j] = attr.array[src * attr.itemSize + j];
    });
    out.setAttribute(name, new THREE.BufferAttribute(arr, attr.itemSize));
  }
  return out;
}

/** Re-centre a rock on its bounding box and scale it to unit height, its top at +0.5: for hung formations. */
function unitHeight(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  geo.computeBoundingBox();
  const bb = geo.boundingBox!;
  const h = Math.max(1e-3, bb.max.y - bb.min.y);
  geo.translate(-(bb.min.x + bb.max.x) / 2, -(bb.min.y + bb.max.y) / 2, -(bb.min.z + bb.max.z) / 2);
  geo.scale(1 / h, 1 / h, 1 / h);
  return geo;
}

/** The sky as a cavern reads it: when its shaft of sun falls, and how bright the sky over its opening is. */
export interface CavernSky {
  lampMix: number;
  dayWeight: number;
  /** Unit vector from the scene toward the sun */
  sunDir: THREE.Vector3;
  sunColor: THREE.Color;
  /** 0..1 cloud cover */
  cloud: number;
}

/** A volume the camera is kept inside while its pivot is inside it: an ellipsoid, with an optional way out. */
export interface CameraBounds {
  cx: number;
  cy: number;
  cz: number;
  rx: number;
  ry: number;
  rz: number;
  /** A world-aligned passage (a cave mouth) the camera may also occupy, up to its ceiling in world units */
  corridor: { cx: number; cz: number; hx: number; hz: number; ceiling: number };
}

const SHAFT_VERT = /* glsl */ `
varying vec3 vShaftPos;
varying vec3 vShaftN;
varying vec3 vShaftV;
void main() {
  // The shaft's own space: the opening is at y = 0 and the water takes it at y = -1
  vShaftPos = position;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vShaftN = normalize(mat3(modelMatrix) * normal);
  vShaftV = normalize(cameraPosition - wp.xyz);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const SHAFT_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform float uStrength;
uniform float uTime;
varying vec3 vShaftPos;
varying vec3 vShaftN;
varying vec3 vShaftV;

float shaftHash(vec3 p) {
  return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453);
}
float shaftNoise(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = mix(mix(shaftHash(i), shaftHash(i + vec3(1.0, 0.0, 0.0)), f.x), mix(shaftHash(i + vec3(0.0, 1.0, 0.0)), shaftHash(i + vec3(1.0, 1.0, 0.0)), f.x), f.y);
  float b = mix(mix(shaftHash(i + vec3(0.0, 0.0, 1.0)), shaftHash(i + vec3(1.0, 0.0, 1.0)), f.x), mix(shaftHash(i + vec3(0.0, 1.0, 1.0)), shaftHash(i + vec3(1.0, 1.0, 1.0)), f.x), f.y);
  return mix(a, b, f.z);
}

void main() {
  // Sunlight scattered by the cavern air along the view ray: most of it where the ray travels furthest through
  // the shaft, fading to nothing at its edge
  float through = abs(dot(normalize(vShaftN), normalize(vShaftV)));
  float body = pow(through, 0.75);
  // Full where it leaves the opening, easing off where the water takes it
  float along = clamp(-vShaftPos.y, 0.0, 1.0);
  float ends = smoothstep(0.0, 0.05, along) * (1.0 - smoothstep(0.8, 1.0, along) * 0.7);
  // Dust drifting down through the beam
  float dust = shaftNoise(vShaftPos * vec3(5.0, 2.2, 5.0) + vec3(uTime * 0.05, -uTime * 0.09, uTime * 0.04));
  float a = body * ends * (0.72 + 0.56 * dust) * uStrength;
  gl_FragColor = vec4(uColor, a);
}
`;

interface SpiritSpringCave {
  group: THREE.Group;
  shell: THREE.Mesh;
  skylight: THREE.PointLight;
  /** Sunlight the pool throws back up onto the roof; it stands on the sun's patch */
  bounce: THREE.PointLight;
  shaft: THREE.Mesh;
  /** Grotto space: where the shaft leaves the opening, and its radius in metres */
  hole: THREE.Vector3;
  shaftRadius: number;
  /** The shell as an ellipsoid in grotto space: the shaft ends where it meets it */
  shellCentre: THREE.Vector3;
  shellRadii: THREE.Vector3;
  shaftUniforms: Record<string, THREE.IUniform>;
  dustUniforms: Record<string, THREE.IUniform>;
  glowUniforms: Record<string, THREE.IUniform>;
  cameraBounds: CameraBounds;
  /** World x, z, radius and strength of the sun's patch where it reaches the pool (strength 0 when none does) */
  sunSpot: THREE.Vector4;
}

/** Height of the spring's water above the altar ground (the pool itself is built in water.ts) */
const SPRING_WATER_Y = 0.58;
const SHAFT_DOWN = new THREE.Vector3(0, -1, 0);
const CAVE_UP = new THREE.Vector3(0, 1, 0);
const SHAFT_WHITE = new THREE.Color(1, 1, 1);
const caveTravel = new THREE.Vector3();

/**
 * The Spirit Spring karst grotto. One displaced limestone shell, welded smooth and seen from both sides, is a
 * karst hum outside and the cavern within. It is opened toward the walkway for the cave mouth and opened again
 * over the pool for a skylight, so for a few hours around noon the sun itself falls on the water: the patch is
 * cast by the real shadow map, the shaft of lit air is drawn along the same line, and the walls above the
 * waterline take the pool's moving caustics.
 */
function buildSpiritSpringCave(mats: Mats, texLib: TextureLibrary, colliders: BoxCollider[]): SpiritSpringCave {
  const grotto = new THREE.Group();
  const altar = LANDMARKS.springAltar;
  const ay = heightAt(altar.x, altar.z);
  const rng = new Rng(4107);
  /** Grotto space has its origin on the altar ground and its axes world-aligned */
  const ground = (x: number, z: number): number => heightAt(altar.x + x, altar.z + z) - ay;
  /** A rock placed in one call: position, scale and tilt */
  const rock = (
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    px: number,
    py: number,
    pz: number,
    sx: number,
    sy: number,
    sz: number,
    rx = 0,
    ry = 0,
    rz = 0,
  ): THREE.Mesh => {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(px, py, pz);
    mesh.scale.set(sx, sy, sz);
    mesh.rotation.set(rx, ry, rz);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
  };

  // ---- Cavern shell, with the mouth and the skylight cut through it
  const shellCentre = new THREE.Vector3(0, -1.4, 1.6);
  const shellRadii = new THREE.Vector3(11 * 1.18, 11 * 0.8, 11 * 1.22);
  const shellScale = shellRadii.clone().divideScalar(11);
  const holeUnit = new THREE.Vector3(0, 1, 0.28).normalize();
  const holeCos = 0.984;
  // A fine mesh (the cavern is 26 m across) and a gentle one: shallow swells and no deep fracture planes, so
  // the walls stay where its ellipsoid says they are
  const shape = makeRockGeometry(11, 53, { detail: 32, facets: 6, facetDepth: [0.9, 1.02], lobes: 0.14, rough: 0.09, bedding: 0.03 });
  const shell = new THREE.Mesh(
    weldShell(
      cutWhere(
        shape,
        // The skylight is a cone about its own axis; the mouth is a tall opening in the face behind the arch
        (c, dir) =>
          // The skylight's rim wanders, as a dissolved opening's does, instead of following the mesh's triangles
          dir.dot(holeUnit) > holeCos + 0.005 * Math.sin(Math.atan2(dir.z, dir.x) * 7 + 1.3) + 0.003 * Math.sin(Math.atan2(dir.z, dir.x) * 13) ||
          (Math.abs(c.x) < 3.6 && c.y < 7.2 && c.z < -7.4),
      ),
    ),
    mats.rockGrottoShell,
  );
  shell.name = 'GuWorld.GrottoShell';
  // The shell is shaped in the grotto's own frame: a squashed, stretched dome sunk into the ground
  shell.position.copy(shellCentre);
  shell.scale.copy(shellScale);
  shell.castShadow = true;
  shell.receiveShadow = true;
  // The shadow map looks down on the shell's outside while the cavern sees its inside: it must cast from both
  shell.customDepthMaterial = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: THREE.DoubleSide });
  grotto.add(shell);

  // The welded shell's own points in grotto space: the roof is read from them rather than found by ray casting
  const shellPos = shell.geometry.getAttribute('position') as THREE.BufferAttribute;
  const shellNrm = shell.geometry.getAttribute('normal') as THREE.BufferAttribute;
  const roofPts: number[] = [];
  const probe = new THREE.Vector3();
  let rimDot = -2;
  let rimDist = 11;
  for (let i = 0; i < shellPos.count; i++) {
    probe.fromBufferAttribute(shellPos, i);
    // The opening's rim: the surviving roof point closest to the skylight axis
    const dist = probe.length();
    const along = probe.dot(holeUnit) / dist;
    if (along > rimDot) {
      rimDot = along;
      rimDist = dist;
    }
    // The roof is where the shell's outward normal points up: the surface seen from below
    if (shellNrm.getY(i) > 0.25) {
      roofPts.push(probe.x * shellScale.x + shellCentre.x, probe.y * shellScale.y + shellCentre.y, probe.z * shellScale.z + shellCentre.z);
    }
  }
  // The shaft hangs from where the roof lies along the skylight axis
  const hole = holeUnit.clone().multiplyScalar(rimDist).multiply(shellScale).add(shellCentre);
  const shaftRadius = rimDist * Math.tan(Math.acos(holeCos)) * 1.2;

  /** Height of the cavern roof over a point of the floor (null where the skylight or the mouth opens) */
  const ceilingAt = (x: number, z: number): number | null => {
    let best = 0.8;
    let y: number | null = null;
    for (let i = 0; i < roofPts.length; i += 3) {
      const d = Math.hypot(roofPts[i] - x, roofPts[i + 2] - z);
      if (d < best) {
        best = d;
        y = roofPts[i + 1];
      }
    }
    return y;
  };

  // ---- Floor: laid on the terrain, so the player's feet rest on what they see, with broken rock heaped against
  // the walls. It sinks back to the terrain under the wall so nothing juts out of the hill.
  const debrisAt = (x: number, z: number): number => {
    const r = Math.hypot(x, z / 1.04);
    const rise = THREE.MathUtils.smoothstep(r, 9.8, 13.6) * (1 - THREE.MathUtils.smoothstep(r, 13.0, 14.0));
    const lump = 0.5 + 0.5 * Math.sin(x * 0.9 + z * 1.7) * Math.sin(z * 0.7 - x * 0.4);
    // Nothing heaps across the way in from the mouth
    const lane = (1 - THREE.MathUtils.smoothstep(Math.abs(x), 2.8, 5.0)) * THREE.MathUtils.smoothstep(-z, 3.5, 7.5);
    return rise * (1.1 + 2.0 * lump) * (1 - lane);
  };
  const floorAt = (x: number, z: number): number => ground(x, z) + 0.06 + debrisAt(x, z);
  const rings = 26;
  const segs = 80;
  const floorPos: number[] = [];
  const floorIdx: number[] = [];
  for (let i = 0; i <= rings; i++) {
    const r = 14.2 * Math.pow(i / rings, 0.85);
    for (let j = 0; j < segs; j++) {
      const a = (j / segs) * Math.PI * 2;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r * 1.04;
      floorPos.push(x, floorAt(x, z), z);
    }
  }
  for (let i = 0; i < rings; i++) {
    for (let j = 0; j < segs; j++) {
      const a = i * segs + j;
      const b = i * segs + ((j + 1) % segs);
      const c = (i + 1) * segs + j;
      const d = (i + 1) * segs + ((j + 1) % segs);
      if (i > 0) floorIdx.push(a, b, c);
      floorIdx.push(b, d, c);
    }
  }
  const floorGeo = new THREE.BufferGeometry();
  floorGeo.setAttribute('position', new THREE.Float32BufferAttribute(floorPos, 3));
  floorGeo.setIndex(floorIdx);
  floorGeo.computeVertexNormals();
  const floor = new THREE.Mesh(floorGeo, mats.rockGrotto);
  floor.receiveShadow = true;
  grotto.add(floor);

  // ---- Cave mouth: a cliff of heaped limestone around the opening, and a natural arch framing the way in
  const mouthZ = LANDMARKS.springMouth.z - altar.z;
  const faceZ = mouthZ + 1.6;
  for (let k = 0; k <= 10; k++) {
    const t = Math.PI * (0.03 + 0.94 * (k / 10));
    grotto.add(
      rock(
        makeRockGeometry(2.7, 90 + k, { facets: 11, lobes: 0.3, bedding: 0.1 }),
        mats.rockCave,
        Math.cos(t) * 7.6,
        2.0 + Math.sin(t) * 6.4,
        faceZ - 0.6 + (k % 2) * 1.5,
        1.35,
        1.12 + (k % 3) * 0.1,
        1.3,
        0.12 * (k % 3),
        k * 1.3,
        0.08 * (k % 2),
      ),
    );
  }
  for (const sx of [-1, 1]) {
    grotto.add(rock(makeRockGeometry(2.6, 11 + sx, { facets: 12 }), mats.rockCave, sx * 4.4, 1.7, mouthZ, 1.1, 2.3, 1.3, 0, sx * 0.3, 0));
    // Walked around, and kept out of the camera's way
    colliders.push({ kind: 'box', cx: altar.x + sx * 4.4, cz: altar.z + mouthZ, hx: 1.7, hz: 1.8, rot: sx * 0.3 });
  }
  grotto.add(rock(makeRockGeometry(2.9, 23, { facets: 12, bedding: 0.08 }), mats.rockCave, 0, 5.1, mouthZ, 2.15, 0.85, 1.35, 0, 0.4, 0));
  for (let i = 0; i < 6; i++) {
    // Broken scree at the foot of the cliff, clear of the path
    const sx = i % 2 === 0 ? -1 : 1;
    const k = Math.floor(i / 2);
    grotto.add(
      rock(
        makeRockGeometry(1.0 + k * 0.3, 240 + i, { facets: 10 }),
        mats.rockCave,
        sx * (5.6 + k * 1.1),
        ground(sx * 6, mouthZ - 3) + 0.45,
        mouthZ - 3.0 - k * 1.1,
        1.2,
        0.8,
        1.1,
        i * 0.4,
        i * 1.7,
        0.2,
      ),
    );
  }

  // ---- Stalactites hung from the roof, longest where it is highest, and the columns rising to meet them
  // Wide enough that nothing stands beside the camera, which trails the player up to five metres back
  const inMouthWay = (x: number, z: number): boolean => Math.abs(x) < 6.4 && z < -4.5;
  for (let i = 0; i < 54; i++) {
    const ang = rng.range(0, Math.PI * 2);
    const r = rng.range(4.2, 11.4);
    const x = Math.cos(ang) * r;
    const z = Math.sin(ang) * r * 1.03 + 1.2;
    if (Math.hypot(x - hole.x, z - hole.z) < shaftRadius + 0.8 || inMouthWay(x, z)) continue;
    const roof = ceilingAt(x, z);
    if (roof === null || roof < 2.4) continue;
    const len = Math.min(roof - 1.3, rng.range(0.6, 1.7) * (0.55 + r / 11));
    grotto.add(
      rock(
        unitHeight(makeRockGeometry(1, 500 + i, { detail: 1, facets: 8, lobes: 0.3, rough: 0.14 })),
        mats.rockGrotto,
        x,
        roof - len * 0.38,
        z,
        len * 0.17,
        len,
        len * 0.17,
        rng.range(-0.1, 0.1),
        rng.range(0, Math.PI * 2),
        rng.range(-0.1, 0.1),
      ),
    );
  }
  for (let i = 0; i < 16; i++) {
    const ang = rng.range(0, Math.PI * 2);
    const r = rng.range(9.9, 12.2);
    const x = Math.cos(ang) * r;
    const z = Math.sin(ang) * r + 1.0;
    if (inMouthWay(x, z)) continue;
    const h = rng.range(0.8, 2.6);
    grotto.add(
      rock(
        unitHeight(makeRockGeometry(1, 700 + i, { detail: 1, facets: 8, lobes: 0.3, rough: 0.14 })),
        mats.rockGrotto,
        x,
        floorAt(x, z) + h * 0.4,
        z,
        h * 0.2,
        h,
        h * 0.2,
        rng.range(-0.08, 0.08),
        rng.range(0, Math.PI * 2),
        rng.range(-0.08, 0.08),
      ),
    );
  }
  // Boulders fallen against the wall
  for (let i = 0; i < 11; i++) {
    const ang = (i / 11) * Math.PI * 2 + rng.range(-0.2, 0.2);
    const r = rng.range(10.6, 12.0);
    const x = Math.cos(ang) * r;
    const z = Math.sin(ang) * r * 1.04 + 1.2;
    if (inMouthWay(x, z)) continue;
    const s = rng.range(1.5, 2.5);
    grotto.add(
      rock(
        makeRockGeometry(s, 31 + i, { facets: 12, lobes: 0.25, bedding: 0.07 }),
        mats.rockGrotto,
        x,
        floorAt(x, z) + s * 0.45,
        z,
        rng.range(1.1, 1.5),
        rng.range(0.85, 1.2),
        rng.range(1.0, 1.4),
        i * 0.3,
        ang,
        0.2,
      ),
    );
  }

  // ---- Carved stone walkway from the mouth onto the pool terrace, laid on the ground and kerbed with rock
  const wSegs = 18;
  const walkPos: number[] = [];
  const walkUv: number[] = [];
  const walkIdx: number[] = [];
  for (let i = 0; i <= wSegs; i++) {
    const z = -12.4 + (i / wSegs) * 6.3;
    for (const sx of [-1, 1]) {
      const x = sx * 1.65;
      walkPos.push(x, ground(x, z) + 0.05, z);
      walkUv.push((x + 1.65) / 2.4, z / 2.4);
    }
  }
  for (let i = 0; i < wSegs; i++) {
    const a = i * 2;
    const b = i * 2 + 1;
    const c = (i + 1) * 2;
    const d = (i + 1) * 2 + 1;
    walkIdx.push(a, c, b, b, c, d);
  }
  const walkGeo = new THREE.BufferGeometry();
  walkGeo.setAttribute('position', new THREE.Float32BufferAttribute(walkPos, 3));
  walkGeo.setAttribute('uv', new THREE.Float32BufferAttribute(walkUv, 2));
  walkGeo.setIndex(walkIdx);
  walkGeo.computeVertexNormals();
  const walk = new THREE.Mesh(walkGeo, mats.stoneFloor);
  walk.receiveShadow = true;
  grotto.add(walk);
  for (let i = 0; i < 11; i++) {
    const z = -12.1 + i * 0.62;
    for (const sx of [-1, 1]) {
      const x = sx * 1.84;
      grotto.add(
        rock(
          makeRockGeometry(0.3, 820 + i * 2 + (sx > 0 ? 1 : 0), { detail: 0, facets: 7 }),
          mats.rockCave,
          x,
          ground(x, z) + 0.09,
          z,
          0.9,
          0.62,
          1.75,
          0,
          rng.range(-0.12, 0.12),
          0,
        ),
      );
    }
  }

  // ---- Two ancestral steles standing either side of the pool terrace
  const steleStone = new THREE.MeshStandardMaterial({ color: 0x596561, roughness: 0.88 });
  const steleFace = new THREE.MeshStandardMaterial({ map: ancestralStele(texLib, '古月先祖'), roughness: 0.86 });
  for (const sx of [-1, 1]) {
    const x = sx * 6.4;
    const z = -4.5;
    const yaw = Math.atan2(-x, -z);
    const stele = new THREE.Group();
    stele.position.set(x, ground(x, z), z);
    stele.rotation.y = yaw;
    const plinth = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.42, 0.9), steleStone);
    plinth.position.y = 0.21;
    const slab = new THREE.Mesh(new THREE.BoxGeometry(0.98, 2.5, 0.26), steleStone);
    slab.position.y = 1.67;
    // The carved face, a hair in front of the slab
    const face = new THREE.Mesh(new THREE.PlaneGeometry(0.86, 2.3), steleFace);
    face.position.set(0, 1.7, 0.134);
    const cap = new THREE.Mesh(new THREE.BoxGeometry(1.22, 0.16, 0.44), steleStone);
    cap.position.y = 2.98;
    for (const part of [plinth, slab, face, cap]) {
      part.castShadow = true;
      part.receiveShadow = true;
      stele.add(part);
    }
    grotto.add(stele);
    colliders.push({ kind: 'box', cx: altar.x + x, cz: altar.z + z, hx: 0.85, hz: 0.6, rot: yaw });
  }

  // ---- Light. Sky coming down through the opening: the sun itself arrives by the shadow map, since the hole is
  // really open
  const skylight = new THREE.PointLight(0xcfe8f2, 0, 30, 2);
  skylight.position.copy(hole).addScaledVector(CAVE_UP, -0.9);
  grotto.add(skylight);
  const bounce = new THREE.PointLight(0xffeccf, 0, 22, 2);
  grotto.add(bounce);

  // The shaft of lit air, drawn along the sun's line from the opening to wherever the light lands
  const shaftUniforms: Record<string, THREE.IUniform> = {
    uColor: { value: new THREE.Color(1, 0.96, 0.88) },
    uStrength: { value: 0 },
    uTime: { value: 0 },
  };
  const shaftGeo = new THREE.CylinderGeometry(1, 1, 1, 48, 1, true);
  shaftGeo.translate(0, -0.5, 0);
  const shaft = new THREE.Mesh(
    shaftGeo,
    new THREE.ShaderMaterial({
      uniforms: shaftUniforms,
      vertexShader: SHAFT_VERT,
      fragmentShader: SHAFT_FRAG,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    }),
  );
  shaft.name = 'GuWorld.GrottoShaft';
  shaft.frustumCulled = false;
  shaft.visible = false;
  markOverlay(shaft);
  grotto.add(shaft);
  // Dust drifting down the shaft, in the shaft's own space so it turns with the light
  const dustPos = new Float32Array(new ArrayBuffer(70 * 12)) as Float32Array<ArrayBuffer>;
  for (let i = 0; i < 70; i++) {
    const a = rng.range(0, Math.PI * 2);
    const r = Math.sqrt(rng.range(0, 1)) * 0.9;
    dustPos[i * 3] = Math.cos(a) * r;
    dustPos[i * 3 + 1] = rng.range(-0.98, -0.02);
    dustPos[i * 3 + 2] = Math.sin(a) * r;
  }
  const dust = createGlowPoints(dustPos, { size: 0.035, spread: 7, seed: 6603 });
  dust.uniforms.uColor.value.setHex(0xfff3dc);
  dust.uniforms.uCore.value.setHex(0xffffff);
  dust.uniforms.uTwinkle.value = 0.35;
  dust.uniforms.uTwinkleSpeed.value = 0.5;
  dust.uniforms.uOpacity.value = 0;
  markOverlay(dust.points);
  shaft.add(dust.points);

  // Luminous fungi clinging to the damp foot of the walls
  const spores = new Float32Array(new ArrayBuffer(84 * 12)) as Float32Array<ArrayBuffer>;
  for (let i = 0; i < 84; i++) {
    const ang = rng.range(0, Math.PI * 2);
    const r = rng.range(9.6, 12.6);
    const x = Math.cos(ang) * r;
    const z = Math.sin(ang) * r + 0.8;
    spores[i * 3] = x;
    spores[i * 3 + 1] = floorAt(x, z) + rng.range(0.1, 2.4);
    spores[i * 3 + 2] = z;
  }
  const fungi = createGlowPoints(spores, { size: 0.13, spread: 5.5, seed: 8121 });
  fungi.uniforms.uColor.value.setHex(0x5fe6c4);
  fungi.uniforms.uCore.value.setHex(0xdffff2);
  fungi.uniforms.uOpacity.value = 0.9;
  fungi.uniforms.uTwinkleSpeed.value = 0.9;
  markOverlay(fungi.points);
  grotto.add(fungi.points);

  grotto.position.set(altar.x, ay, altar.z);

  return {
    group: grotto,
    shell,
    skylight,
    bounce,
    shaft,
    hole,
    shaftRadius,
    shellCentre,
    shellRadii,
    shaftUniforms,
    dustUniforms: dust.uniforms,
    glowUniforms: fungi.uniforms,
    // The camera stays within the cavern while the player is in it, save for the way in through the mouth
    cameraBounds: {
      cx: altar.x + shellCentre.x,
      cy: ay + shellCentre.y,
      cz: altar.z + shellCentre.z,
      rx: shellRadii.x * 0.94,
      ry: shellRadii.y * 0.94,
      rz: shellRadii.z * 0.94,
      // The corridor is the passage between the arch's pillars and under its lintel
      corridor: { cx: altar.x, cz: altar.z + mouthZ - 4, hx: 1.45, hz: 9, ceiling: ay + 2.55 },
    },
    sunSpot: new THREE.Vector4(altar.x, altar.z, shaftRadius, 0),
  };
}

/**
 * Turn the grotto to face the sun. Its shaft of lit air is drawn from the opening along the light's own line as far
 * as the water or the cavern wall, so it always stands on the patch the shadow map casts; it exists only while
 * the sun is high enough to clear the rim of the opening.
 */
function updateCavern(cave: SpiritSpringCave, sky: CavernSky, time: number, grottoX: number, grottoZ: number): void {
  cave.glowUniforms.uTime.value = time;
  cave.dustUniforms.uTime.value = time;
  // Sky light coming down through the opening
  cave.skylight.intensity = 0.35 + 14 * sky.dayWeight * (1 - sky.cloud * 0.45);

  const sun = sky.sunDir;
  const on = sky.dayWeight * (1 - sky.cloud * 0.8) * THREE.MathUtils.smoothstep(sun.y, 0.12, 0.34);
  let strength = 0;
  if (on > 0.002) {
    // In the shell's own scaled space the wall is a unit sphere: meet the light's line with it
    const c = cave.shellCentre;
    const r = cave.shellRadii;
    const dx = -sun.x / r.x;
    const dy = -sun.y / r.y;
    const dz = -sun.z / r.z;
    const ux = (cave.hole.x - c.x) / r.x;
    const uy = (cave.hole.y - c.y) / r.y;
    const uz = (cave.hole.z - c.z) / r.z;
    const a = dx * dx + dy * dy + dz * dz;
    const b = 2 * (ux * dx + uy * dy + uz * dz);
    const toWall = (-b + Math.sqrt(Math.max(0, b * b - 4 * a * (ux * ux + uy * uy + uz * uz - 1)))) / (2 * a);
    const toWater = (cave.hole.y - SPRING_WATER_Y) / sun.y;
    const length = Math.max(0.6, Math.min(toWater, toWall));
    const reachesWater = toWall >= toWater;
    strength = on * (reachesWater ? 1 : 0.45);
    cave.shaft.visible = true;
    cave.shaft.scale.set(cave.shaftRadius, length, cave.shaftRadius);
    cave.shaft.quaternion.setFromUnitVectors(SHAFT_DOWN, caveTravel.set(-sun.x, -sun.y, -sun.z));
    cave.shaft.position.copy(cave.hole);
    cave.sunSpot.set(
      grottoX + cave.hole.x - sun.x * length,
      grottoZ + cave.hole.z - sun.z * length,
      cave.shaftRadius,
      reachesWater ? on : 0,
    );
    cave.bounce.position.set(cave.hole.x - sun.x * length, SPRING_WATER_Y + 0.4, cave.hole.z - sun.z * length);
  } else {
    cave.shaft.visible = false;
    cave.sunSpot.w = 0;
  }
  cave.bounce.intensity = 10 * cave.sunSpot.w;
  // Both faces of the open cylinder add, so each carries half
  // In-scattered sunlight is a few per cent of what a sunlit surface receives; both faces of the open cylinder add
  cave.shaftUniforms.uStrength.value = strength * 0.045;
  cave.shaftUniforms.uColor.value.copy(sky.sunColor).lerp(SHAFT_WHITE, 0.4);
  cave.dustUniforms.uOpacity.value = strength;
}

const lanternMats = new Map<string, THREE.Material>();

/** Classical hexagonal stone lantern (石灯笼) with a warm paper-lit fire box. */
export function buildStoneLantern(texLib: TextureLibrary, glow = 1.5): THREE.Group {
  const g = new THREE.Group();
  // Shared materials so every lantern in the world merges into the static architecture batches
  const stone = lanternMats.get('stone') ?? texLib.pbrMaterial('rock_face_03', 1, 1, { color: 0x565f5a, roughness: 0.88 });
  lanternMats.set('stone', stone);
  const paperKey = `paper:${glow}`;
  const paper =
    lanternMats.get(paperKey) ??
    new THREE.MeshStandardMaterial({
      color: 0xffe0b0,
      emissive: 0xffa544,
      emissiveIntensity: glow,
      roughness: 0.6,
      side: THREE.DoubleSide,
    });
  lanternMats.set(paperKey, paper);
  const add = (geo: THREE.BufferGeometry, y: number, mat: THREE.Material = stone): THREE.Mesh => {
    const m = new THREE.Mesh(geo, mat);
    m.position.y = y;
    m.castShadow = true;
    m.receiveShadow = true;
    g.add(m);
    return m;
  };
  add(new THREE.CylinderGeometry(0.36, 0.42, 0.14, 6), 0.07);
  add(new THREE.CylinderGeometry(0.2, 0.27, 0.16, 6), 0.22);
  add(new THREE.CylinderGeometry(0.1, 0.125, 0.76, 10), 0.68);
  add(new THREE.CylinderGeometry(0.31, 0.22, 0.12, 6), 1.12);
  add(new THREE.CylinderGeometry(0.19, 0.19, 0.3, 6, 1, true), 1.33, paper).castShadow = false;
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const post = add(new THREE.BoxGeometry(0.04, 0.32, 0.04), 1.33);
    post.position.x = Math.cos(a) * 0.215;
    post.position.z = Math.sin(a) * 0.215;
    post.rotation.y = -a;
  }
  add(new THREE.CylinderGeometry(0.235, 0.235, 0.035, 6), 1.5);
  add(new THREE.ConeGeometry(0.46, 0.26, 6), 1.65);
  add(new THREE.SphereGeometry(0.07, 10, 8), 1.84);
  add(new THREE.ConeGeometry(0.035, 0.1, 6), 1.93);
  return g;
}

/** Build the Flower Wine Monk inheritance fissure, animated stone door & blooming Earth Store Flower. */
function buildInheritanceSite(
  mats: Mats,
  texLib: TextureLibrary,
): { group: THREE.Group; doorSlab: THREE.Mesh; flowerPetals: THREE.Group; doorOriginY: number } {
  const g = new THREE.Group();

  const fis = LANDMARKS.fissure;
  const fisY = heightAt(fis.x, fis.z);
  for (const sz of [-1, 1]) {
    const jaw = new THREE.Mesh(makeRockGeometry(3.3, 41 + sz, { facets: 11 }), mats.rockCave);
    jaw.scale.set(1.3, 2.5, 1.15);
    jaw.position.set(fis.x, fisY + 2.5, fis.z + sz * 3.1);
    jaw.castShadow = true;
    g.add(jaw);
  }

  const sd = LANDMARKS.stoneDoor;
  const sdY = heightAt(sd.x, sd.z);
  const frame = new THREE.Group();
  frame.position.set(sd.x, sdY, sd.z);
  frame.rotation.y = Math.atan2(fis.x - sd.x, fis.z - sd.z);

  const dressedStone = texLib.pbrMaterial('rock_face_03', 1.2, 1.6, { color: 0x8f938d, roughness: 0.86 });
  for (const sx of [-1, 1]) {
    const jamb = new THREE.Mesh(new THREE.BoxGeometry(1.0, 4.5, 1.2), dressedStone);
    jamb.position.set(sx * 2.1, 2.15, 0);
    jamb.castShadow = true;
    frame.add(jamb);
  }
  const head = new THREE.Mesh(new THREE.BoxGeometry(5.8, 1.05, 1.3), dressedStone);
  head.position.set(0, 4.65, 0);
  frame.add(head);

  const poemTex = carvedPoemDoor(texLib, DOOR_POEM.split('\n'), '花酒行者题');
  const doorFace = new THREE.MeshStandardMaterial({ map: poemTex, roughness: 0.82, metalness: 0.04 });
  const doorSlab = new THREE.Mesh(new THREE.BoxGeometry(3.2, 4.15, 0.54), [
    mats.stoneWall,
    mats.stoneWall,
    mats.stoneWall,
    mats.stoneWall,
    doorFace,
    mats.stoneWall,
  ]);
  doorSlab.position.set(0, 2.08, 0);
  doorSlab.castShadow = true;
  doorSlab.receiveShadow = true;
  frame.add(doorSlab);

  // Sculpted karst cliff hillside & cavern mound arching directly behind the stone door (leaving carved door clear!)
  const cliffMound = new THREE.Mesh(makeRockGeometry(6.4, 53, { facets: 16, lobes: 0.26 }), mats.rockCave);
  cliffMound.scale.set(1.45, 1.15, 1.1);
  cliffMound.position.set(0, 3.8, -8.8);
  cliffMound.castShadow = true;
  cliffMound.receiveShadow = true;
  frame.add(cliffMound);
  const archCap = new THREE.Mesh(makeRockGeometry(3.4, 61, { facets: 10, bedding: 0.09 }), mats.rockCave);
  archCap.scale.set(1.65, 0.72, 1.0);
  archCap.position.set(0, 6.4, -1.6);
  frame.add(archCap);
  for (const sx of [-1, 1]) {
    const flankRock = new THREE.Mesh(makeRockGeometry(3.2, 71 + sx, { facets: 12 }), mats.rockCave);
    flankRock.scale.set(1.05, 1.55, 1.05);
    flankRock.position.set(sx * 4.8, 2.5, -1.8);
    flankRock.castShadow = true;
    flankRock.receiveShadow = true;
    frame.add(flankRock);
    // Carved stone lantern flanking the inheritance door
    const lamp = buildStoneLantern(texLib, 1.7);
    lamp.position.set(sx * 2.95, 0.3, 1.75);
    frame.add(lamp);
  }
  // Stepped mossy flagstone threshold leading into the inheritance door
  const threshold = new THREE.Mesh(new THREE.BoxGeometry(4.8, 0.35, 3.6), mats.stoneFloor);
  threshold.position.set(0, 0.12, 1.6);
  threshold.receiveShadow = true;
  frame.add(threshold);

  // Subtle amber stone-lamp glow lighting the inscribed poem door
  const doorLight = new THREE.PointLight(0xffba66, 2.8, 16, 1.5);
  doorLight.position.set(0, 2.8, 2.2);
  frame.add(doorLight);
  g.add(frame);

  // Earth Store Flower (地藏花蛊)
  const vs = LANDMARKS.vase;
  const vsY = heightAt(vs.x, vs.z);
  const shrine = new THREE.Group();
  shrine.position.set(vs.x, vsY, vs.z);

  const plinth = new THREE.Mesh(new THREE.CylinderGeometry(1.45, 1.9, 0.68, 12), mats.stoneFloor);
  plinth.position.y = 0.34;
  shrine.add(plinth);

  const flowerPetals = new THREE.Group();
  flowerPetals.position.y = 0.78;
  const petalMat = new THREE.MeshPhysicalMaterial({
    color: 0xe2b05c,
    emissive: 0x70420e,
    emissiveIntensity: 0.65,
    roughness: 0.24,
    metalness: 0.12,
    clearcoat: 0.8,
  });
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const pGeo = new THREE.ConeGeometry(0.38, 1.35, 6);
    pGeo.translate(0, 0.66, 0);
    const petal = new THREE.Mesh(pGeo, petalMat);
    petal.rotation.y = a;
    petal.rotation.x = 0.34;
    flowerPetals.add(petal);
  }
  const coreLight = new THREE.PointLight(0xffcb78, 2.2, 14, 1.6);
  coreLight.position.y = 1.0;
  flowerPetals.add(coreLight);
  shrine.add(flowerPetals);
  g.add(shrine);

  return { group: g, doorSlab, flowerPetals, doorOriginY: 2.08 };
}

/** Build a true solid-spandrel masonry stone arch bridge with lotus-bud newel posts. */
function buildStoneBridge(mats: Mats): THREE.Group {
  const lm = LANDMARKS.bridge;
  const g = new THREE.Group();
  const waterY = streamSurfaceAt(lm.x, lm.z);
  g.position.set(lm.x, waterY + 0.34, lm.z);
  g.rotation.y = -0.35;

  const span = 13.0;
  const width = 4.0;
  const steps = 24;
  for (let i = 0; i < steps; i++) {
    const t = i / (steps - 1) - 0.5;
    const archY = Math.cos(t * Math.PI) * 1.42;
    const slope = -Math.sin(t * Math.PI) * 0.31;
    const segLen = span / steps + 0.14;

    const deck = new THREE.Mesh(new THREE.BoxGeometry(segLen, 0.36, width), mats.stoneFloor);
    deck.position.set(t * span, archY, 0);
    deck.rotation.z = slope;
    deck.castShadow = true;
    deck.receiveShadow = true;
    g.add(deck);

    // Solid masonry spandrel side walls plunging into banks near bridge ends (leaves arched river opening in centre!)
    const pierH = Math.abs(t) > 0.24 ? Math.max(0.5, (Math.abs(t) - 0.16) * 5.2) : 0.36;
    for (const sz of [-1, 1]) {
      const spandrel = new THREE.Mesh(new THREE.BoxGeometry(segLen, pierH, 0.38), mats.stoneWall);
      spandrel.position.set(t * span, archY - pierH * 0.5, sz * (width * 0.5 - 0.19));
      spandrel.castShadow = true;
      spandrel.receiveShadow = true;
      g.add(spandrel);

      const curb = new THREE.Mesh(new THREE.BoxGeometry(segLen, 0.72, 0.3), mats.stoneWall);
      curb.position.set(t * span, archY + 0.44, sz * (width * 0.5 - 0.15));
      curb.rotation.z = slope;
      curb.castShadow = true;
      g.add(curb);
    }
  }

  // Carved stone pillar posts with lotus-bud finials at bridge ends & crown
  for (const [px, py] of [
    [-span * 0.5 - 0.1, 0.55],
    [0, 1.98],
    [span * 0.5 + 0.1, 0.55],
  ]) {
    for (const sz of [-1, 1]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.44, 1.18, 0.44), mats.stoneWall);
      post.position.set(px, py, sz * (width * 0.5 - 0.15));
      post.castShadow = true;
      const lotus = new THREE.Mesh(new THREE.SphereGeometry(0.18, 8, 8), mats.stoneFloor);
      lotus.scale.set(1, 1.25, 1);
      lotus.position.set(px, py + 0.72, sz * (width * 0.5 - 0.15));
      g.add(post, lotus);
    }
  }
  return g;
}

/** Build the hunter camp lean-to shelter with crackling shader-flame campfire. */
function buildHunterCamp(
  mats: Mats,
  emberSources: number[],
): { group: THREE.Group; fireLight: THREE.PointLight } {
  const lm = LANDMARKS.hunterCamp;
  const g = new THREE.Group();
  const baseY = heightAt(lm.x, lm.z);
  g.position.set(lm.x, baseY, lm.z);

  for (const sx of [-1.8, 1.8]) {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.12, 2.5, 6), mats.mossWood);
    post.position.set(sx, 1.25, -1.2);
    post.castShadow = true;
    g.add(post);
  }
  const roof = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.18, 3.4), mats.bambooWall);
  roof.position.set(0, 1.85, -0.35);
  roof.rotation.x = 0.44;
  roof.castShadow = true;
  g.add(roof);

  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const st = new THREE.Mesh(new THREE.DodecahedronGeometry(0.24, 0), mats.stoneWall);
    st.position.set(Math.cos(a) * 0.75, 0.16, 2.4 + Math.sin(a) * 0.75);
    g.add(st);
  }
  const flame = makeAnimatedFlame(mats.flameMat, 1.15);
  flame.position.set(0, 0.12, 2.4);
  g.add(flame);
  emberSources.push(lm.x, baseY + 0.45, lm.z + 2.4);

  const fireLight = new THREE.PointLight(0xff8e3c, 2.6, 18, 1.6);
  fireLight.position.set(0, 1.25, 2.4);
  g.add(fireLight);

  return { group: g, fireLight };
}

export async function buildArchitecture(texLib: TextureLibrary): Promise<ArchitectureRig> {
  await Promise.all([
    texLib.loadPbr('wood_floor_worn'),
    texLib.loadPbr('dark_planks'),
    texLib.loadPbr('old_wood_floor'),
    texLib.loadPbr('grey_roof_tiles_02'),
    texLib.loadPbr('patterned_clay_plaster'),
    texLib.loadPbr('worn_mossy_plasterwall'),
    texLib.loadPbr('bamboo_wall_02'),
    texLib.loadPbr('monastery_stone_floor'),
    texLib.loadPbr('grey_stone_path'),
    texLib.loadPbr('cobblestone_floor_08'),
    texLib.loadPbr('moss_wood'),
    texLib.loadPbr('rock_face_03'),
    texLib.loadPbr('mossy_rock'),
  ]);

  const flameUniforms = { uTime: { value: 0 } };
  const lanternHaloTex = softSprite(texLib, 'lantern_halo', 'rgba(255,158,72,0.55)', 'rgba(255,100,28,0)');

  const mats: Mats = {
    woodFloor: texLib.pbrMaterial('wood_floor_worn', 2.5, 2.5, { roughness: 0.82 }),
    darkWood: texLib.pbrMaterial('dark_planks', 2, 2, { color: 0xa68568, roughness: 0.78 }),
    pillarWood: texLib.pbrMaterial('old_wood_floor', 1, 3, { color: 0x87674f, roughness: 0.82 }),
    roofTile: texLib.pbrMaterial('grey_roof_tiles_02', 2, 2, { color: 0x9ca4aa, roughness: 0.72 }),
    plaster: texLib.pbrMaterial('patterned_clay_plaster', 2.5, 1.6, { color: 0xdcd2be, roughness: 0.92 }),
    mossyPlaster: texLib.pbrMaterial('worn_mossy_plasterwall', 2.5, 1.5, { color: 0xc8c3b2, roughness: 0.94 }),
    bambooWall: texLib.pbrMaterial('bamboo_wall_02', 2, 1.4, { roughness: 0.88 }),
    stoneFloor: texLib.pbrMaterial('monastery_stone_floor', 4, 4, { roughness: 0.86 }),
    stoneWall: texLib.pbrMaterial('cobblestone_floor_08', 2.5, 2, { color: 0xa6aaa5, roughness: 0.9 }),
    // Faint teal self-glow stands in for multiply-bounced cave light so grotto walls never read as dead black
    // Faceted karst masses are shaded by world-axis projection (see rock.ts); the faint teal self-glow stands in
    rockCave: makeRockMaterial(texLib, 'mossy_rock', { color: 0x8c9a86, roughness: 0.93 }, { metresPerTile: 3.4 }),
    // Inside the grotto the sky's light is shut out, so the spring, the lanterns and the shaft carry the room;
    // the walls above the waterline take the pool's moving caustics and the band it wets turns dark and glossy
    rockGrotto: makeRockMaterial(
      texLib,
      'mossy_rock',
      { color: 0x8a948c, roughness: 0.9 },
      { metresPerTile: 2.4, normalScale: 1.1, causticLevel: heightAt(LANDMARKS.springAltar.x, LANDMARKS.springAltar.z) + SPRING_WATER_Y,
        causticX: LANDMARKS.springAltar.x,
        causticZ: LANDMARKS.springAltar.z, indirect: 1.15 },
    ),
    // The shell is seen from both sides: weathered rock face without, cavern wall within
    rockGrottoShell: makeRockMaterial(
      texLib,
      'mossy_rock',
      { color: 0x7f8a82, roughness: 0.9, side: THREE.DoubleSide },
      { metresPerTile: 3.0, normalScale: 1.2, causticLevel: heightAt(LANDMARKS.springAltar.x, LANDMARKS.springAltar.z) + SPRING_WATER_Y,
        causticX: LANDMARKS.springAltar.x,
        causticZ: LANDMARKS.springAltar.z, indirect: 1.15 },
    ),
    mossWood: texLib.pbrMaterial('moss_wood', 1, 2, { roughness: 0.9 }),
    // The lattice and paper now share one opaque surface. This preserves subpixel coverage
    // at distance and lets mergeStaticMeshes batch the windows per cell.
    windowPaper: new THREE.MeshStandardMaterial({
      map: latticeWindow(texLib),
      emissiveMap: latticeWindow(texLib, true),
      emissive: new THREE.Color(0xffb85c),
      emissiveIntensity: 0.15,
      roughness: 0.82,
    }),
    lanternMat: new THREE.MeshStandardMaterial({
      map: lanternPaper(texLib),
      emissive: new THREE.Color(0xff7730),
      emissiveIntensity: 0.5,
      roughness: 0.65,
    }),
    lanternHaloMat: new THREE.SpriteMaterial({
      map: lanternHaloTex,
      transparent: true,
      opacity: 0.12,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
    bronze: new THREE.MeshStandardMaterial({ color: 0x626852, roughness: 0.4, metalness: 0.82 }),
    redLacquer: new THREE.MeshStandardMaterial({ color: 0x74271e, roughness: 0.44, metalness: 0.1 }),
    flameMat: new THREE.ShaderMaterial({
      vertexShader: FLAME_VERT,
      fragmentShader: FLAME_FRAG,
      uniforms: flameUniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    }),
    clayJar: new THREE.MeshStandardMaterial({ color: 0x6c4c3a, roughness: 0.68, metalness: 0.05 }),
    redCloth: new THREE.MeshStandardMaterial({ color: 0x992820, roughness: 0.88 }),
    iron: new THREE.MeshStandardMaterial({ color: 0x3b4045, roughness: 0.45, metalness: 0.78 }),
  };

  const group = new THREE.Group();
  const colliders: BoxCollider[] = [];
  const lanterns: THREE.Group[] = [];
  const banners: THREE.Mesh[] = [];
  const emberSources: number[] = [];

  // 1. Gu Yue Clan Village
  const gate = buildClanGate(mats, texLib, lanterns, banners, colliders, emberSources);
  group.add(gate.group);
  const plaza = buildPlaza(mats, texLib, banners, emberSources);
  group.add(plaza.group);
  group.add(buildClanTower(mats, texLib, lanterns, colliders));
  group.add(buildVillageProps(mats, texLib, banners));

  const ac = LANDMARKS.academy;
  const academyRotation = ACADEMY.rotation;
  const school = academyPaper(texLib);
  const academyWall = texLib.pbrMaterial('worn_mossy_plasterwall', 3.35, 1.12,
    { color: 0xe4d9c4, roughness: 0.96 });
  group.add(
    buildStiltHouse(
      { x: ac.x, z: ac.z, rot: academyRotation, width: ACADEMY.width, depth: ACADEMY.depth, wallH: ACADEMY.wallH, deckLift: ACADEMY.lift, floors: 1, wallMat: academyWall, signText: '古月学堂', addLanterns: true, academy: school },
      mats, texLib, lanterns, colliders,
    ),
  );
  const gc = LANDMARKS.guChamber;
  group.add(
    buildStiltHouse(
      { x: gc.x, z: gc.z, rot: 0.25, width: 8.6, depth: 7.0, wallH: 3.4, deckLift: 1.3, floors: 1, wallMat: mats.stoneWall, signText: '蛊室', addLanterns: true },
      mats, texLib, lanterns, colliders,
    ),
  );
  const dm = LANDMARKS.dormitory;
  group.add(
    buildStiltHouse(
      { x: dm.x, z: dm.z, rot: -0.35, width: 10.6, depth: 6.6, wallH: 3.0, deckLift: 1.6, floors: 2, wallMat: mats.mossyPlaster, signText: '学子舍', addLanterns: true },
      mats, texLib, lanterns, colliders,
    ),
  );
  const sh = LANDMARKS.shop;
  group.add(
    buildStiltHouse(
      { x: sh.x, z: sh.z, rot: -Math.PI * 0.46, width: 9.2, depth: 6.0, wallH: 3.1, deckLift: 1.1, floors: 1, wallMat: mats.darkWood, signText: '杂货交易处', openFront: true, addLanterns: true },
      mats, texLib, lanterns, colliders,
    ),
  );
  const ws = LANDMARKS.wineShop;
  group.add(
    buildStiltHouse(
      { x: ws.x, z: ws.z, rot: -Math.PI * 0.4, width: 8.4, depth: 5.8, wallH: 3.0, deckLift: 1.35, floors: 1, wallMat: mats.bambooWall, signText: '青竹酒铺', openFront: true, addLanterns: true },
      mats, texLib, lanterns, colliders,
    ),
  );

  for (const [hx, hz, rot, w, d] of [
    [-38, -16, 0.75, 7.6, 5.4],
    [-46, -54, 0.55, 8.0, 5.6],
    [1, -66, 0.1, 8.2, 5.6],
    [28, -22, -0.8, 7.4, 5.2],
  ]) {
    group.add(
      buildStiltHouse(
        { x: hx, z: hz, rot, width: w, depth: d, wallH: 2.9, deckLift: 1.4, floors: 1, wallMat: mats.mossyPlaster, addLanterns: false },
        mats, texLib, lanterns, colliders,
      ),
    );
  }

  // Warm pooled night point lights across Gu Yue Village
  const villageLights: THREE.PointLight[] = [];
  for (const [lx, lz] of [
    [LANDMARKS.plaza.x, LANDMARKS.plaza.z],
    [LANDMARKS.shop.x, LANDMARKS.shop.z],
    [LANDMARKS.tower.x, LANDMARKS.tower.z + 7],
  ]) {
    const pl = new THREE.PointLight(0xffa452, 0, 34, 1.45);
    pl.position.set(lx, heightAt(lx, lz) + 5.0, lz);
    villageLights.push(pl);
    group.add(pl);
  }

  // Route the same total night intensity to the two porch fixtures, below the eaves rather
  // than above the tiles. Both are pooled by WorldScene; the forward-light count stays fixed.
  const schoolLights = [-1, 1].map((side) => {
    const light = new THREE.PointLight(0xffae67, 0, 10, 1.65);
    light.position.set(side * ACADEMY.width * 0.36, ACADEMY.lift + ACADEMY.wallH - 0.66, ACADEMY.depth / 2 + 1.1)
      .applyAxisAngle(new THREE.Vector3(0, 1, 0), academyRotation)
      .add(new THREE.Vector3(ac.x, heightAt(ac.x, ac.z), ac.z));
    group.add(light);
    return light;
  });

  // 2. Spirit Spring & Inheritance Site
  const cave = buildSpiritSpringCave(mats, texLib, colliders);
  group.add(cave.group);
  const inh = buildInheritanceSite(mats, texLib);
  group.add(inh.group);

  // 3. Bridge & Hunter Camp
  group.add(buildStoneBridge(mats));
  const camp = buildHunterCamp(mats, emberSources);
  group.add(camp.group);

  const outer = settlementPalette(mats, texLib);
  // 4. Xiong Clan Village (熊家寨)
  const xh = LANDMARKS.xiongHall;
  group.add(
    buildStiltHouse(
      { settlement: outer.xiong, x: xh.x, z: xh.z, rot: 0.35, width: 12.2, depth: 8.2, wallH: 3.6, deckLift: 1.7, floors: 2, wallMat: mats.darkWood, signText: '熊家寨', addLanterns: true },
      mats, texLib, lanterns, colliders,
    ),
  );
  group.add(
    buildStiltHouse(
      { settlement: outer.xiong, x: xh.x - 13, z: xh.z + 7, rot: 0.85, width: 7.4, depth: 5.4, wallH: 2.8, deckLift: 1.4, floors: 1, wallMat: mats.mossWood },
      mats, texLib, lanterns, colliders,
    ),
  );

  // 5. Bai Clan Village (白家寨, beside waterfall)
  const bh = LANDMARKS.baiHall;
  group.add(
    buildStiltHouse(
      { settlement: outer.bai, x: bh.x, z: bh.z, rot: -0.45, width: 11.4, depth: 7.6, wallH: 3.4, deckLift: 1.6, floors: 2, wallMat: mats.plaster, signText: '白家寨', addLanterns: true },
      mats, texLib, lanterns, colliders,
    ),
  );
  group.add(
    buildStiltHouse(
      { settlement: outer.bai, x: bh.x + 12, z: bh.z + 9, rot: -0.9, width: 7.6, depth: 5.2, wallH: 2.8, deckLift: 1.4, floors: 1, wallMat: mats.plaster },
      mats, texLib, lanterns, colliders,
    ),
  );

  // 6. Qingmao Mortal Village (青茅村)
  const vs = LANDMARKS.villageSquare;
  for (const [household, [cx, cz, rot]] of [
    [vs.x - 14, vs.z - 8, 0.45],
    [vs.x + 13, vs.z - 9, -0.52],
    [vs.x - 12, vs.z + 12, 0.95],
    [vs.x + 12, vs.z + 11, -0.88],
    [vs.x + 2, vs.z + 18, Math.PI],
  ].entries()) {
    group.add(
      buildStiltHouse(
        { settlement: outer.village, household, x: cx, z: cz, rot, width: 6.8, depth: 4.8, wallH: 2.55, deckLift: 0.95, floors: 1, wallMat: mats.bambooWall },
        mats, texLib, lanterns, colliders,
      ),
    );
  }
  group.add(dryingYard(mats, outer.village.straw!));

  // Static architecture: one draw call per material per 64 m cell. Swinging lanterns, wind-rippling banners,
  // the sliding inheritance door and the breathing Earth Store Flower stay as individual animated objects.
  // The grotto's shell carries its own shadow material and its shaft turns with the sun: neither is batched
  const animated = new Set<THREE.Object3D>([...lanterns, ...banners, inh.doorSlab, inh.flowerPetals, cave.shell, cave.shaft]);
  mergeStaticMeshes(group, (o) => animated.has(o));

  let animTime = 0;
  let doorSlide = 0;

  return {
    group,
    colliders,
    emberSources,
    /** The grotto fungi's sprite uniforms: point sprites are sized in device pixels, so the owner syncs `uScale`. */
    glowUniforms: cave.glowUniforms,
    dustUniforms: cave.dustUniforms,
    cameraBounds: [cave.cameraBounds],
    sunSpot: cave.sunSpot,
    /** `sky.lampMix` is 0 in full daylight and 1 once the sun is low: lamps come on at dusk and die out after dawn. */
    update: (dt: number, sky: CavernSky, doorOpen: boolean, vaseClaimed: boolean) => {
      animTime += dt;
      flameUniforms.uTime.value = animTime;

      const k = Math.min(1, dt * 2.5);
      school.update(sky.lampMix);
      outer.update(sky.lampMix);
      mats.windowPaper.emissiveIntensity = THREE.MathUtils.lerp(mats.windowPaper.emissiveIntensity, 0.08 + 1.1 * sky.lampMix, k);
      mats.lanternMat.emissiveIntensity = THREE.MathUtils.lerp(mats.lanternMat.emissiveIntensity, 0.24 + 1.61 * sky.lampMix, k);
      mats.lanternHaloMat.opacity = THREE.MathUtils.lerp(mats.lanternHaloMat.opacity, 0.06 + 0.52 * sky.lampMix, k);

      for (const l of lanterns) {
        const ph = (l.userData.phase as number) ?? 0;
        l.rotation.z = Math.sin(animTime * 1.45 + ph) * 0.075;
        l.rotation.x = Math.cos(animTime * 1.1 + ph) * 0.04;
      }

      // Wind-rippling cloth banners
      for (const b of banners) {
        const pos = b.geometry.getAttribute('position') as THREE.BufferAttribute;
        const base = b.userData.basePos as Float32Array;
        const ph = b.userData.phase as number;
        for (let i = 0; i < pos.count; i++) {
          const bx = base[i * 3];
          const by = base[i * 3 + 1];
          const hang = Math.max(0, -by); // 0 at top bar .. bannerH at bottom
          const wave = Math.sin(animTime * 3.8 + hang * 2.6 + ph) * 0.11 * hang + Math.sin(animTime * 6.4 + bx * 4.0 + ph) * 0.04 * hang;
          pos.setZ(i, base[i * 3 + 2] + wave);
        }
        pos.needsUpdate = true;
      }

      // Dynamic dusk/battle illumination from lanterns, gate torches & plaza braziers
      const targetVill = 3.2 * sky.lampMix;
      for (let i = 0; i < villageLights.length; i++) {
        const flick = 0.92 + Math.sin(animTime * 5.2 + i * 2.1) * 0.08;
        villageLights[i].intensity = THREE.MathUtils.lerp(villageLights[i].intensity, targetVill * flick, Math.min(1, dt * 3));
      }
      for (const fixture of schoolLights) {
        fixture.intensity = THREE.MathUtils.lerp(fixture.intensity, targetVill * 0.5, Math.min(1, dt * 3));
      }
      const targetTorch = 0.6 + 4.6 * sky.lampMix;
      for (let i = 0; i < gate.torchLights.length; i++) {
        const flick = 0.86 + Math.sin(animTime * 11.2 + i * 3.4) * 0.14;
        gate.torchLights[i].intensity = THREE.MathUtils.lerp(gate.torchLights[i].intensity, targetTorch * flick, Math.min(1, dt * 4));
      }
      const targetBraz = 0.45 + 2.95 * sky.lampMix;
      for (let i = 0; i < plaza.brazierLights.length; i++) {
        const flick = 0.88 + Math.sin(animTime * 8.6 + i * 2.7) * 0.12;
        plaza.brazierLights[i].intensity = THREE.MathUtils.lerp(plaza.brazierLights[i].intensity, targetBraz * flick, Math.min(1, dt * 4));
      }

      camp.fireLight.intensity = (2.2 + Math.sin(animTime * 11.4) * 0.4) * (0.55 + 0.65 * sky.lampMix);

      // The grotto turns to face the sun; the pool throws its strongest caustics while the sun is on the water
      updateCavern(cave, sky, animTime, LANDMARKS.springAltar.x, LANDMARKS.springAltar.z);
      for (const m of [mats.rockGrotto, mats.rockGrottoShell]) {
        m.userData.rockUniforms.causticTime.value = animTime;
        m.userData.rockUniforms.causticStrength.value = 0.5 + 1.6 * cave.sunSpot.w + 0.5 * sky.lampMix;
      }

      doorSlide = THREE.MathUtils.lerp(doorSlide, doorOpen ? 1 : 0, Math.min(1, dt * 2.5));
      inh.doorSlab.position.y = inh.doorOriginY - doorSlide * 3.9;

      inh.flowerPetals.rotation.y += dt * 0.18;
      inh.flowerPetals.children.forEach((ch) => {
        if (ch instanceof THREE.Mesh) {
          ch.rotation.x = THREE.MathUtils.lerp(ch.rotation.x, vaseClaimed ? 1.15 : 0.34 + Math.sin(animTime * 1.4) * 0.04, Math.min(1, dt * 3));
        }
      });
    },
  };
}
