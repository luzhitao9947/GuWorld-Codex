// src/render/guModels.ts
// Bespoke macro-photography quality 3D models for all 17 Gu in Qingmao Mountain.
// Forms strictly follow the verified lore and art direction (Gu_Concept_Sheet.png & gu_art_briefs.md):
//   - Hope Gu: warm-white light-mote core (no insect body)
//   - Moonlight / Moonglow Gu: translucent crystal blue crescent (no insect legs or wings)
//   - Liquor Worm / Four-Flavor Liquor Worm: plump pearl-white segmented silkworm larva
//   - White Boar Gu: milky-white glossy domed ladybird beetle
//   - Jade Skin / White Jade / Copper Skin Gu: sleek flat shield-beetle carapaces
//   - Vitality Leaf Gu: living veined emerald leaf with dew beads
//   - Earth Ear Grass, Stealth Scales, Little Light, Swift Step, Green Vine, Earth Store Flower, Straw Puppet

import * as THREE from 'three';

/** Sculpt a razor-tapered faceted crystal crescent moon (needle-sharp tips, diamond lens cross-section). */
function makeCrescentGeometry(outerR: number, _innerR: number, _offset: number, depth: number): THREE.BufferGeometry {
  const segs = 44;
  const ring = 8; // faceted crystal cross-section around the crescent arc
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const maxA = Math.PI * 0.72;

  for (let i = 0; i <= segs; i++) {
    const u = i / segs;
    const a = -maxA + u * (maxA * 2);
    // Smooth sine-power taper from razor tip (u=0,1) to widest crescent belly (u=0.5)
    const belly = Math.pow(Math.sin(u * Math.PI), 0.92);
    const radialHalfW = Math.max(0.004, outerR * 0.28 * belly);
    const thickHalf = Math.max(0.003, depth * 0.85 * Math.pow(Math.sin(u * Math.PI), 0.75));
    // Centreline radius bows slightly inward at the belly so outer edge stays circular while inner edge is deeper crescent
    const rMid = outerR - radialHalfW;
    const cx = Math.cos(a) * rMid;
    const cy = Math.sin(a) * rMid;
    const nx = Math.cos(a);
    const ny = Math.sin(a);

    for (let j = 0; j <= ring; j++) {
      const v = j / ring;
      const phi = v * Math.PI * 2;
      // Sharp diamond-lens cross-section: outer arc edge (cos>0) and inner blade edge (cos<0)
      const cP = Math.cos(phi);
      const sP = Math.sin(phi);
      const rOff = cP * radialHalfW;
      const zOff = sP * thickHalf * (1 - 0.25 * Math.abs(cP));
      positions.push(cx + nx * rOff, cy + ny * rOff, zOff);
      uvs.push(u, v);
    }
  }

  const stride = ring + 1;
  for (let i = 0; i < segs; i++) {
    for (let j = 0; j < ring; j++) {
      const a = i * stride + j;
      const b = (i + 1) * stride + j;
      const c = (i + 1) * stride + (j + 1);
      const d = i * stride + (j + 1);
      indices.push(a, b, d, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  geo.center();
  return geo;
}

/** Build a domed beetle shield carapace (used for White Boar, Jade Skin, White Jade, Copper Skin). */
function buildBeetle(opts: {
  shellColor: number;
  emissive: number;
  emissiveInt: number;
  roughness: number;
  metalness: number;
  clearcoat: number;
  flat: boolean;
  spots?: number;
  horn?: boolean;
  rimColor?: number;
}): THREE.Group {
  const g = new THREE.Group();
  const shellMat = new THREE.MeshPhysicalMaterial({
    color: opts.shellColor,
    emissive: opts.emissive,
    emissiveIntensity: opts.emissiveInt,
    roughness: opts.roughness,
    metalness: opts.metalness,
    clearcoat: opts.clearcoat,
    clearcoatRoughness: 0.14,
  });

  const domeGeo = new THREE.SphereGeometry(0.46, 24, 16, 0, Math.PI * 2, 0, Math.PI * 0.58);
  const dome = new THREE.Mesh(domeGeo, shellMat);
  dome.scale.set(0.86, opts.flat ? 0.42 : 0.72, 1.18);
  dome.position.y = -0.02;
  g.add(dome);

  // Pronotum (front head-shield collar)
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.24, 16, 12), shellMat);
  head.scale.set(1.05, opts.flat ? 0.45 : 0.68, 0.85);
  head.position.set(0, opts.flat ? 0.01 : 0.04, 0.44);
  g.add(head);

  // Subtle central elytra seam line
  const seam = new THREE.Mesh(
    new THREE.BoxGeometry(0.014, opts.flat ? 0.08 : 0.16, 0.74),
    new THREE.MeshStandardMaterial({ color: opts.rimColor ?? 0x4a5552, roughness: 0.5 }),
  );
  seam.position.set(0, opts.flat ? 0.15 : 0.25, -0.06);
  g.add(seam);

  // Underside dark chitin belly & tucked slender legs
  const bellyMat = new THREE.MeshStandardMaterial({ color: 0x3b3835, roughness: 0.7 });
  const belly = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.26, 0.08, 14), bellyMat);
  belly.scale.set(0.9, 1, 1.25);
  belly.position.y = -0.05;
  g.add(belly);

  for (const sx of [-1, 1]) {
    for (const lz of [-0.24, 0.02, 0.26]) {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.008, 0.24, 5), bellyMat);
      leg.position.set(sx * 0.34, -0.06, lz);
      leg.rotation.z = sx * 1.15;
      g.add(leg);
    }
    const ant = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.005, 0.18, 5), bellyMat);
    ant.position.set(sx * 0.09, 0.02, 0.62);
    ant.rotation.x = 1.2;
    ant.rotation.z = -sx * 0.35;
    g.add(ant);
  }

  if (opts.horn) {
    // Tiny cute ivory boar-beetle nose nubs
    const nubMat = new THREE.MeshStandardMaterial({ color: 0xefe7da, roughness: 0.35 });
    for (const sx of [-1, 1]) {
      const nub = new THREE.Mesh(new THREE.ConeGeometry(0.028, 0.11, 6), nubMat);
      nub.position.set(sx * 0.08, 0.04, 0.63);
      nub.rotation.x = 1.05;
      g.add(nub);
    }
  }

  if (opts.spots) {
    const spotMat = new THREE.MeshStandardMaterial({ color: opts.spots, roughness: 0.3 });
    for (const [sx, sz] of [
      [-0.16, 0.12],
      [0.16, 0.12],
      [-0.19, -0.14],
      [0.19, -0.14],
    ]) {
      const sp = new THREE.Mesh(new THREE.SphereGeometry(0.055, 8, 8), spotMat);
      sp.scale.set(1, 0.35, 1);
      sp.position.set(sx, opts.flat ? 0.16 : 0.28, sz);
      g.add(sp);
    }
  }

  return g;
}

/**
 * A closed shell swept through a series of rings. The two ends are single
 * vertices, not coincident rings. Several shells can share a single draw.
 * Rings wind around the direction of travel; colours are linear, not sRGB.
 */
function guShell(
  pieces: number, steps: number, sides: number,
  sample: (part: number, step: number, x: number, y: number, p: THREE.Vector3, tint: THREE.Color) => void,
): THREE.BufferGeometry {
  const positions: number[] = [], colors: number[] = [], triangles: number[] = [];
  const point = new THREE.Vector3(), tone = new THREE.Color();
  for (let part = 0; part < pieces; part++) {
    let prev = 0;
    for (let step = 0; step <= steps; step++) {
      const start = positions.length / 3;
      const pole = step === 0 || step === steps;
      for (let j = 0; j < (pole ? 1 : sides); j++) {
        const phi = 2 * Math.PI * j / sides;
        sample(part, step, pole ? 0 : Math.cos(phi), pole ? 0 : Math.sin(phi), point, tone);
        positions.push(point.x, point.y, point.z);
        colors.push(tone.r, tone.g, tone.b);
      }
      if (step > 0) {
        for (let j = 0; j < sides; j++) {
          const k = (j + 1) % sides;
          if (step > 1) triangles.push(prev + j, prev + k, pole ? start : start + j);
          if (!pole) triangles.push(step === 1 ? prev : prev + k, start + k, start + j);
        }
      }
      prev = start;
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(triangles);
  geo.computeVertexNormals();
  return geo;
}

const wormSway = 0.024, wormLift = 0.012;

/** Nine pliant folds in one continuous skin, with a rigid face at its leading end. */
function buildLiquorWorm(fourFlavor: boolean): THREE.Group {
  const g = new THREE.Group();
  g.name = fourFlavor ? 'FourWineScroll' : 'PearlSilkworm';
  g.rotation.y = fourFlavor ? -0.23 : -0.36;
  const sides = 24, steps = 9 * 8;
  const spine = new THREE.CatmullRomCurve3([
    [0.328, 0.007, -0.37], [0.262, 0.013, -0.216], [0.113, 0.026, -0.092],
    [-0.054, 0.044, 0.035], [-0.182, 0.021, 0.163], [-0.237, 0.029, 0.276], [-0.265, 0.056, 0.413],
  ].map(([x, y, z]) => new THREE.Vector3(x, y, z)));
  // Rank two curls into a raised, open scroll rather than recolouring the same pose.
  const centre = (t: number) => {
    if (!fourFlavor) return spine.getPointAt(t);
    const angle = 0.36 + 4.46 * t;
    return new THREE.Vector3(0.299 * Math.sin(angle), -0.093 + 0.194 * t + 0.045 * Math.sin(Math.PI * t), 0.293 * Math.cos(angle));
  };
  const frames = Array.from({ length: steps + 1 }, (_, step) => {
    const t = step / steps;
    const forward = centre(Math.min(1, t + 0.001)).sub(centre(Math.max(0, t - 0.001))).normalize();
    const side = new THREE.Vector3(forward.z, 0, -forward.x).normalize();
    return { centre: centre(t), side, up: forward.cross(side) };
  });
  const pearl = new THREE.Color(0xe5e4e9), honey = new THREE.Color(0xb88952);
  const wines = [0x9f3732, 0x50896c, 0xe4a130, 0xf5f8ff].map(c => new THREE.Color(c));
  const lobes = [0.109, 0.126, 0.137, 0.146, 0.152, 0.158, 0.158, 0.152, 0.139];
  const sway: number[] = [], lift: number[] = [];
  const shell = guShell(1, steps, sides, (_, step, x, y, p, tint) => {
    const segment = Math.min(8, Math.floor(step / 8));
    const u = step / 8 - segment;
    const face = segment === 8;
    const lobe = Math.pow(Math.sin(Math.PI * u), 0.71);
    let radius = lobes[segment] * (0.866 + lobe * 0.134);
    if (u === 0 && segment > 0) radius = 0.425 * (lobes[segment - 1] + lobes[segment]);
    if (segment === 0) radius = [0, 0.042, 0.071, 0.092, 0.106, 0.111, 0.109, 0.104][step];
    if (face) radius = [0.123, 0.136, 0.139, 0.136, 0.127, 0.110, 0.082, 0.051, 0][step - 64];
    radius *= fourFlavor ? 1.135 : 1.115 + 0.095 * Math.sin(Math.PI * step / steps);
    const f = frames[step];
    const fold = Math.pow(Math.max(0, -y), 3);
    const pleat = (fourFlavor && !face ? 0.022 : 0.006) * lobe * Math.max(0, y) ** 4;
    const foot = Math.exp(-90 * (y + 0.74) ** 2) * 0.017 * lobe;
    p.copy(f.centre).addScaledVector(f.side, radius * x * (1 - 0.1 * fold))
      .addScaledVector(f.up, radius * y * (0.96 - 0.19 * fold) + (face ? 0 : pleat - foot));

    // Warm ventral silk, blue pearl highlights and a fine umber vein in each sulcus.
    tint.setHex(0xe0c59c).lerp(pearl, 0.53 + 0.43 * y);
    if (fourFlavor && !face) {
      const wine = wines[3 - Math.floor(segment / 2)];
      tint.lerp(wine, Math.min(0.96, 0.75 + 0.51 * y) * (0.76 + 0.24 * lobe));
    }
    if (!face) {
      const dark = Math.exp(-100 * (u - 0.5) ** 2 - 85 * (y - 0.01) ** 2);
      tint.lerp(honey, 0.22 * (1 - lobe)).multiplyScalar((0.63 + 0.37 * lobe) * (1 - 0.70 * dark));
    } else {
      tint.lerp(honey, 0.22 * u + 0.23 * fold);
    }

    // A sine/cosine pair animates on the GPU. The entire head has zero
    // relative displacement, so its eyes and mouth ride the same rigid frame.
    const q = Math.min(0, step / 8 - 8) * 0.67;
    sway.push(wormSway * (Math.cos(q) - 1), wormLift * Math.sin(q), 0);
    lift.push(wormSway * Math.sin(q), wormLift * (1 - Math.cos(q)), 0);
  });
  const targets = [sway, lift].map((delta) => {
    const displaced = new THREE.BufferGeometry();
    const pos = shell.getAttribute('position'), norm = shell.getAttribute('normal');
    const coords = delta.map((v, i) => pos.array[i] + v);
    displaced.setIndex(shell.index);
    displaced.setAttribute('position', new THREE.Float32BufferAttribute(coords, 3));
    displaced.computeVertexNormals();
    const dn = displaced.getAttribute('normal').array.map((n, i) => n - norm.array[i]);
    displaced.dispose();
    return { position: new THREE.Float32BufferAttribute(delta, 3), normal: new THREE.Float32BufferAttribute(dn, 3) };
  });
  shell.morphTargetsRelative = true;
  shell.morphAttributes.position = targets.map(t => t.position);
  shell.morphAttributes.normal = targets.map(t => t.normal);
  const body = new THREE.Mesh(shell, new THREE.MeshPhysicalMaterial({
    vertexColors: true, roughness: 0.31, clearcoat: 0.61, clearcoatRoughness: 0.22,
    sheen: 0.22, sheenColor: 0xbcd6ea, sheenRoughness: 0.65,
  }));
  body.name = 'NineFoldSilk';
  g.add(body);

  // Embed each detail just under a vertex on the actual cheek, not a
  // centreline estimate. This also follows the tighter rank-two head curve.
  const eyeMat = new THREE.MeshPhysicalMaterial({ color: 0x160f0b, roughness: 0.16, clearcoat: 0.9 });
  const lipMat = new THREE.MeshStandardMaterial({ color: 0x805032, roughness: 0.51 });
  const eyeShape = new THREE.SphereGeometry(0.024, 12, 9), lipShape = new THREE.SphereGeometry(0.014, 8, 6);
  for (const [step, row, eye] of [[70, 1, true], [70, 11, true], [71, 16, false], [71, 20, false]] as const) {
    const index = 1 + (step - 1) * sides + row;
    const part = new THREE.Mesh(eye ? eyeShape : lipShape, eye ? eyeMat : lipMat);
    part.name = eye ? 'SilkEye' : 'SilkPalp';
    const normal = new THREE.Vector3().fromBufferAttribute(shell.getAttribute('normal'), index);
    part.position.fromBufferAttribute(shell.getAttribute('position'), index).addScaledVector(normal, -0.003);
    if (!eye) part.scale.set(1.13, 0.68, 1.01);
    g.add(part);
  }
  return g;
}

/** Three interleaved rows wrap the little moth-like torso in thin, domed crystal scales. */
function buildStealthScales(): THREE.Group {
  const g = new THREE.Group();
  const steps = 12;
  const silk = new THREE.Color(0xc7edcf), aqua = new THREE.Color(0x78b9c6), lilac = new THREE.Color(0xc4b6e1);
  const scales = guShell(9, steps, 16, (part, step, x, y, p, tint) => {
    const row = Math.floor(part / 3), t = step / steps;
    const blade = Math.pow(Math.sin(t * Math.PI), 0.62);
    const azimuth = (part % 3) * Math.PI * 2 / 3 + (row - 1) * 0.22 + t * 0.17;
    const angle = azimuth + x * blade * (1.17 - 0.38 * t);
    const h = 0.253 - row * 0.132 - 0.337 * t;
    // A convex keel and a rolled edge on BOTH sides, with a thin enclosed rim.
    const keel = Math.pow(1 - Math.abs(x), 4);
    const r = 0.083 + t * [0.225, 0.150, 0.045][row]
      + blade * (0.068 + 0.021 * keel + 0.009 * y - 0.017 * x * x);
    p.set(r * Math.sin(angle), h, r * Math.cos(angle));
    const edge = Math.abs(x) ** 8;
    tint.setHex(0x426570).lerp(aqua, 0.46 * blade + 0.24 * keel)
      .lerp(row === 1 ? lilac : silk, Math.max(edge, t ** 6));
  });
  const crystal = new THREE.MeshPhysicalMaterial({
    vertexColors: true, transmission: 0.62, thickness: 0.06, ior: 1.4, roughness: 0.21,
    iridescence: 0.88, iridescenceIOR: 1.48, iridescenceThicknessRange: [160, 455],
    clearcoat: 0.58, clearcoatRoughness: 0.19,
  });
  const shell = new THREE.Mesh(scales, crystal);
  shell.name = 'NinePrismaticScales';
  g.add(shell);

  const spindle = guShell(1, 20, 16, (_, step, x, y, p, tint) => {
    const t = step / 20;
    const r = 0.12 * Math.pow(Math.sin(t * Math.PI), 0.48) + 0.035 * Math.exp(-160 * (t - 0.14) ** 2);
    p.set(x * r, 0.326 - t * 0.61, y * r);
    tint.setHex(0x203440).lerp(aqua, 0.42 * Math.abs(x) ** 5 + 0.16 * Math.sin(20 * t) ** 2);
  });
  const jade = new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.39, metalness: 0.19, clearcoat: 0.42 });
  g.add(new THREE.Mesh(spindle, jade));
  const eyes = new THREE.MeshStandardMaterial({ color: 0x12252a, roughness: 0.15 });
  for (const sign of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.024, 10, 7), eyes);
    eye.position.set(sign * 0.064, 0.272, 0.072);
    g.add(eye);
  }
  const feelers = guShell(2, 12, 6, (part, step, x, y, p, tint) => {
    const sign = part ? 1 : -1, t = step / 12;
    const r = 0.012 - 0.007 * t + 0.006 * t ** 12;
    p.set(sign * (0.044 + 0.065 * t + 0.064 * t * t) + r * x,
      0.291 + 0.244 * t - 0.153 * t * t + r * y, 0.024 + 0.108 * t);
    tint.setHex(0x30515a).lerp(silk, t ** 2);
  });
  const antennae = new THREE.Mesh(feelers, jade);
  antennae.name = 'GlassFeelers';
  g.add(antennae);
  return g;
}

/** Half-open ochre storage bloom. Alternate petals cup the seed pouch at different depths. */
function buildStoreBloom(): THREE.Group {
  const g = new THREE.Group();
  const steps = 14;
  const straw = new THREE.Color(0xf5c767), ginger = new THREE.Color(0x9d5025), flax = new THREE.Color(0xffdf93);
  const petals = guShell(8, steps, 16, (part, step, x, y, p, tint) => {
    const inner = part % 2 === 1, t = step / steps;
    const w = Math.pow(Math.sin(Math.PI * t), 0.66);
    const angle = part * Math.PI / 4 + w * x * 0.459 + 0.115 * t;
    const h = -0.226 + ((inner ? 0.504 : 0.406) + 0.018 * Math.cos(2.6 * part)) * t;
    const bulge = 0.208 * Math.sin(2.45 * t) + (0.084 + 0.023 * Math.sin(part * 4.2)) * t;
    const r = 0.060 + bulge * (inner ? 0.85 : 1.084) - (0.018 * y + 0.022 * x * x) * w;
    p.set(r * Math.sin(angle), h, r * Math.cos(angle));
    // Tucked seed grooves branch toward the light inside the lip.
    const vein = Math.exp(-120 * (Math.abs(x) - 0.35 * t) ** 2);
    tint.setHex(0x91612c).lerp(straw, 0.22 + 0.7 * t)
      .lerp(ginger, (0.17 + 0.36 * Math.max(0, y)) * vein)
      .lerp(flax, 0.61 * Math.abs(x) ** 8 + 0.32 * t ** 4);
  });
  const wax = new THREE.MeshPhysicalMaterial({
    vertexColors: true, roughness: 0.44, clearcoat: 0.24, clearcoatRoughness: 0.4,
    sheen: 0.25, sheenColor: 0xffd589, sheenRoughness: 0.71,
  });
  const bowl = new THREE.Mesh(petals, wax);
  bowl.name = 'EightOchrePetals';
  g.add(bowl);

  const pouch = guShell(1, 20, 24, (_, step, x, y, p, tint) => {
    const t = step / 20, seam = Math.cos(8 * Math.atan2(y, x));
    const r = (0.162 + 0.012 * seam) * Math.sin(Math.PI * t) ** 0.51;
    p.set(x * r, -0.268 + t * 0.456, -y * r);
    tint.setHex(0x584523).lerp(ginger, 0.5 + 0.38 * t).lerp(straw, 0.37 + 0.31 * seam)
      .lerp(flax, 0.6 * t ** 7);
  });
  g.add(new THREE.Mesh(pouch, wax));
  const roots = guShell(4, 12, 6, (part, step, x, y, p, tint) => {
    const t = step / 12, a = part * Math.PI / 2 + 0.86 * t;
    const d = 0.034 + 0.104 * t + 0.024 * Math.sin(6.4 * t);
    const r = 0.019 - 0.014 * t;
    p.set(d * Math.cos(a) + r * x, -0.224 - t * (0.117 + 0.017 * (part % 3)), d * Math.sin(a) + r * y);
    tint.setHex(0x514022).lerp(ginger, 0.45 + 0.54 * t);
  });
  const rootlets = new THREE.Mesh(roots, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.76 }));
  rootlets.name = 'OchreRoots';
  g.add(rootlets);
  return g;
}

export function buildGuModel(guId: string): THREE.Group {
  const g = new THREE.Group();
  g.userData.guId = guId;

  switch (guId) {
    case 'hope_gu': {
      // Warm golden-white speck of living light surrounded by delicate orbiting halo sparks
      const core = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.24, 2),
        new THREE.MeshBasicMaterial({ color: 0xfff8dc }),
      );
      g.add(core);
      const aura = new THREE.Mesh(
        new THREE.SphereGeometry(0.42, 18, 16),
        new THREE.MeshBasicMaterial({
          color: 0xffd98a,
          transparent: true,
          opacity: 0.34,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        }),
      );
      g.add(aura);
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        const mote = new THREE.Mesh(
          new THREE.SphereGeometry(0.045, 8, 8),
          new THREE.MeshBasicMaterial({ color: 0xfff3c4 }),
        );
        mote.position.set(Math.cos(a) * 0.56, Math.sin(a * 2) * 0.18, Math.sin(a) * 0.56);
        mote.userData.orbit = a;
        g.add(mote);
      }
      break;
    }

    case 'moonlight_gu':
    case 'moonglow_gu': {
      const rank2 = guId === 'moonglow_gu';
      const mat = new THREE.MeshPhysicalMaterial({
        color: rank2 ? 0x9ce2ff : 0x5ab8f5,
        emissive: rank2 ? 0x3b9eff : 0x1e66b8,
        emissiveIntensity: rank2 ? 0.95 : 0.65,
        roughness: 0.08,
        metalness: 0.05,
        transmission: 0.72,
        thickness: 0.45,
        ior: 1.52,
        clearcoat: 1.0,
      });
      const cres = new THREE.Mesh(makeCrescentGeometry(0.56, 0.25, 0.22, 0.09), mat);
      cres.rotation.z = -0.35;
      g.add(cres);

      // Luminous inner crescent vein
      const core = new THREE.Mesh(
        makeCrescentGeometry(0.42, 0.26, 0.16, 0.04),
        new THREE.MeshBasicMaterial({
          color: rank2 ? 0xe0f8ff : 0xa8e0ff,
          transparent: true,
          opacity: 0.55,
          blending: THREE.AdditiveBlending,
        }),
      );
      core.rotation.z = -0.35;
      g.add(core);

      if (rank2) {
        // Fine orbiting silver moon-halo ring for Rank 2 Moonglow Gu
        const halo = new THREE.Mesh(
          new THREE.TorusGeometry(0.68, 0.014, 8, 36),
          new THREE.MeshBasicMaterial({ color: 0xbceeff, transparent: true, opacity: 0.65 }),
        );
        halo.rotation.x = 1.1;
        g.add(halo);
      }
      break;
    }

    case 'liquor_worm':
      g.add(buildLiquorWorm(false));
      break;

    case 'four_flavor_liquor':
      g.add(buildLiquorWorm(true));
      break;

    case 'white_boar_gu':
      g.add(
        buildBeetle({
          shellColor: 0xf0ebe2,
          emissive: 0x3d332c,
          emissiveInt: 0.12,
          roughness: 0.16,
          metalness: 0.05,
          clearcoat: 0.95,
          flat: false,
          spots: 0xe2cdc6,
          horn: true,
          rimColor: 0xd0c6b8,
        }),
      );
      break;

    case 'jade_skin_gu':
      g.add(
        buildBeetle({
          shellColor: 0x7bc9a4,
          emissive: 0x1c5940,
          emissiveInt: 0.28,
          roughness: 0.14,
          metalness: 0.06,
          clearcoat: 1.0,
          flat: true,
          rimColor: 0x488c6c,
        }),
      );
      break;

    case 'white_jade_gu':
      g.add(
        buildBeetle({
          shellColor: 0xe6f2ec,
          emissive: 0x5ea88d,
          emissiveInt: 0.38,
          roughness: 0.1,
          metalness: 0.08,
          clearcoat: 1.0,
          flat: true,
          horn: true,
          rimColor: 0xaad4c2,
        }),
      );
      break;

    case 'copper_skin_gu':
      g.add(
        buildBeetle({
          shellColor: 0xb4743c,
          emissive: 0x3b200a,
          emissiveInt: 0.15,
          roughness: 0.32,
          metalness: 0.82,
          clearcoat: 0.4,
          flat: true,
          rimColor: 0x5c3818,
        }),
      );
      break;

    case 'vitality_leaf_gu': {
      const shape = new THREE.Shape();
      shape.moveTo(0, -0.58);
      shape.bezierCurveTo(0.42, -0.25, 0.36, 0.32, 0, 0.64);
      shape.bezierCurveTo(-0.36, 0.32, -0.42, -0.25, 0, -0.58);
      const geo = new THREE.ExtrudeGeometry(shape, { depth: 0.03, bevelEnabled: true, bevelSize: 0.02, bevelThickness: 0.02, bevelSegments: 2 });
      geo.center();
      const mat = new THREE.MeshPhysicalMaterial({
        color: 0x4ab86a,
        emissive: 0x1e6632,
        emissiveIntensity: 0.42,
        roughness: 0.22,
        clearcoat: 0.85,
      });
      const leaf = new THREE.Mesh(geo, mat);
      leaf.rotation.x = 0.28;
      g.add(leaf);
      // Glowing golden-jade midrib vein
      const vein = new THREE.Mesh(
        new THREE.CylinderGeometry(0.012, 0.02, 1.05, 6),
        new THREE.MeshBasicMaterial({ color: 0xb8f5a2 }),
      );
      vein.rotation.x = 0.28;
      g.add(vein);
      break;
    }

    case 'earth_ear_grass': {
      // Spiralling jade grass ear-shell (fiddlehead coil)
      const pts: THREE.Vector3[] = [];
      for (let i = 0; i <= 32; i++) {
        const t = i / 32;
        const a = t * Math.PI * 3.4;
        const r = 0.45 * (1 - t * 0.72);
        pts.push(new THREE.Vector3(Math.cos(a) * r, (t - 0.5) * 0.45, Math.sin(a) * r));
      }
      const tube = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 40, 0.065, 10, false);
      const mat = new THREE.MeshPhysicalMaterial({
        color: 0x5c9c54,
        emissive: 0x1d421c,
        emissiveIntensity: 0.24,
        roughness: 0.4,
        clearcoat: 0.5,
      });
      g.add(new THREE.Mesh(tube, mat));
      break;
    }

    case 'stealth_scales_gu':
      g.add(buildStealthScales());
      break;

    case 'little_light_gu': {
      const prism = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.32, 0),
        new THREE.MeshPhysicalMaterial({
          color: 0xffe49c,
          emissive: 0xffb840,
          emissiveIntensity: 0.85,
          roughness: 0.05,
          transmission: 0.65,
          clearcoat: 1.0,
        }),
      );
      prism.scale.set(0.75, 1.3, 0.75);
      g.add(prism);
      const wingMat = new THREE.MeshBasicMaterial({
        color: 0xfff0c2,
        transparent: true,
        opacity: 0.45,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
      });
      for (const sx of [-1, 1]) {
        const w = new THREE.Mesh(new THREE.CircleGeometry(0.36, 10), wingMat);
        w.scale.set(1.25, 0.52, 1);
        w.position.set(sx * 0.34, 0.05, 0);
        w.rotation.y = sx * 0.32;
        g.add(w);
      }
      break;
    }

    case 'swift_step_gu': {
      // Sleek jade-cyan wind cicada with gossamer swept wings
      const body = new THREE.Mesh(
        new THREE.CapsuleGeometry(0.12, 0.52, 6, 12),
        new THREE.MeshPhysicalMaterial({ color: 0x4caea2, emissive: 0x164a46, emissiveIntensity: 0.35, roughness: 0.2, clearcoat: 0.9 }),
      );
      body.rotation.x = Math.PI * 0.5;
      g.add(body);
      const wingMat = new THREE.MeshPhysicalMaterial({
        color: 0xc2f5ee,
        transparent: true,
        opacity: 0.52,
        roughness: 0.1,
        side: THREE.DoubleSide,
      });
      for (const sx of [-1, 1]) {
        const wing = new THREE.Mesh(new THREE.PlaneGeometry(0.68, 0.24), wingMat);
        wing.position.set(sx * 0.34, 0.08, -0.05);
        wing.rotation.set(0.28, -sx * 0.35, sx * 0.16);
        g.add(wing);
      }
      break;
    }

    case 'green_vine_gu': {
      const pts: THREE.Vector3[] = [];
      for (let i = 0; i <= 36; i++) {
        const t = i / 36;
        const a = t * Math.PI * 5;
        pts.push(new THREE.Vector3(Math.cos(a) * 0.26, (t - 0.5) * 0.95, Math.sin(a) * 0.26));
      }
      const tube = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 48, 0.055, 8, false);
      const mat = new THREE.MeshStandardMaterial({ color: 0x3b7a38, emissive: 0x153614, emissiveIntensity: 0.25, roughness: 0.58 });
      g.add(new THREE.Mesh(tube, mat));
      break;
    }

    case 'earth_store_flower_gu':
      g.add(buildStoreBloom());
      break;

    case 'straw_puppet_gu':
    default: {
      const straw = new THREE.MeshStandardMaterial({ color: 0xc8aa62, roughness: 0.88 });
      const cord = new THREE.MeshStandardMaterial({ color: 0x9c2e24, roughness: 0.7 });
      const body = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.18, 0.52, 10), straw);
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.14, 10, 8), straw);
      head.position.y = 0.38;
      const arms = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.62, 8), straw);
      arms.rotation.z = Math.PI * 0.5;
      arms.position.y = 0.14;
      const sash = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.024, 6, 14), cord);
      sash.rotation.x = Math.PI * 0.5;
      g.add(body, head, arms, sash);
      break;
    }
  }

  return g;
}

/** Gentle living micro-animation for a Gu in the Codex viewer or inside the Aperture. */
export function animateGuModel(model: THREE.Group, time: number): void {
  const id = model.userData.guId as string;
  model.position.y = Math.sin(time * 2.1) * 0.05;
  if (id === 'liquor_worm' || id === 'four_flavor_liquor') {
    const worm = model.children[0];
    const body = worm?.children[0] as THREE.Mesh | undefined;
    const weights = body?.morphTargetInfluences;
    if (weights) {
      const phase = time * 3.4;
      weights[0] = Math.sin(phase);
      weights[1] = Math.cos(phase);
      worm.position.set(wormSway * weights[0], -wormLift * weights[1], 0);
    }
  } else if (id === 'hope_gu') {
    model.children.forEach((ch) => {
      const base = ch.userData.orbit as number | undefined;
      if (base !== undefined) {
        const a = base + time * 1.4;
        ch.position.set(Math.cos(a) * 0.54, Math.sin(a * 2.2) * 0.18, Math.sin(a) * 0.54);
      }
    });
  } else {
    model.rotation.y += 0.008;
  }
}
