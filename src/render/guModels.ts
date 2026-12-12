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

/** Build a plump segmented pearl-white silkworm (Liquor Worm / Four-Flavor Liquor Worm). */
function buildLiquorWorm(fourFlavor: boolean): THREE.Group {
  const g = new THREE.Group();
  const palette = fourFlavor ? [0xf4f0e8, 0xa8e2c4, 0xf2c685, 0xe8a4b2] : [0xf3f1ec, 0xeceee8, 0xf5f4ef, 0xe9ece6];

  const segCount = 8;
  for (let i = 0; i < segCount; i++) {
    const t = i / (segCount - 1);
    const arch = Math.sin(t * Math.PI);
    const r = 0.13 + arch * 0.11;
    const mat = new THREE.MeshPhysicalMaterial({
      color: palette[i % palette.length],
      emissive: fourFlavor ? palette[i % palette.length] : 0xbce6d0,
      emissiveIntensity: fourFlavor ? 0.28 : 0.16,
      roughness: 0.18,
      clearcoat: 0.92,
      transmission: 0.18,
      thickness: 0.4,
    });
    const seg = new THREE.Mesh(new THREE.SphereGeometry(r, 16, 14), mat);
    seg.scale.set(1.06, 0.94, 0.88);
    // Gentle S-curve silkworm posture
    seg.position.set(Math.sin(t * Math.PI * 1.4) * 0.12, arch * 0.12, (t - 0.5) * 1.05);
    seg.userData.segIndex = i;
    g.add(seg);
  }

  // Tiny dark glossy eyes at front segment
  const eyeMat = new THREE.MeshBasicMaterial({ color: 0x1d1b18 });
  for (const sx of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.022, 8, 8), eyeMat);
    eye.position.set(sx * 0.065 + Math.sin(Math.PI * 1.4) * 0.12, 0.04, 0.62);
    g.add(eye);
  }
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

    case 'stealth_scales_gu': {
      // Overlapping smoked-crystal fish scales
      const mat = new THREE.MeshPhysicalMaterial({
        color: 0x5c707c,
        emissive: 0x1c2830,
        emissiveIntensity: 0.25,
        roughness: 0.14,
        metalness: 0.2,
        transmission: 0.58,
        transparent: true,
        opacity: 0.82,
        clearcoat: 0.9,
      });
      for (let row = 0; row < 3; row++) {
        for (let col = -1; col <= 1; col++) {
          const sc = new THREE.Mesh(new THREE.CircleGeometry(0.18, 12), mat);
          sc.position.set(col * 0.17 + (row % 2) * 0.07, (row - 1) * 0.18, row * 0.03);
          sc.rotation.x = -0.25;
          g.add(sc);
        }
      }
      break;
    }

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

    case 'earth_store_flower_gu': {
      const petalMat = new THREE.MeshPhysicalMaterial({
        color: 0xdca854,
        emissive: 0x623a0c,
        emissiveIntensity: 0.45,
        roughness: 0.25,
        clearcoat: 0.85,
      });
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        const pGeo = new THREE.ConeGeometry(0.18, 0.62, 6);
        pGeo.translate(0, 0.31, 0);
        const p = new THREE.Mesh(pGeo, petalMat);
        p.rotation.y = a;
        p.rotation.x = 0.38;
        p.position.y = -0.25;
        g.add(p);
      }
      break;
    }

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
    if (worm) {
      worm.children.forEach((ch) => {
        const idx = ch.userData.segIndex as number | undefined;
        if (idx !== undefined) {
          ch.position.x = Math.sin(time * 3.4 + idx * 0.65) * 0.08;
        }
      });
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
