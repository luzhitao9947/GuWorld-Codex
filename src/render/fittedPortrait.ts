import * as THREE from 'three';
import type { Appearance } from '../engine/character';
import asset from './assets/mpfb-portrait.json';
import targets from './assets/mpfb-targets.json';
import { setSkinInfluences } from './rigidSkin';

type MeshData = typeof asset.head;
const yMin = -0.205;
const yMax = 0.134;
const angularU = (x: number, z: number) => 0.5 + Math.atan2(x, z + 0.026) / (2 * Math.PI);
const heightV = (y: number) => (y - yMin) / (yMax - yMin);

function addShape(p: number[], name: keyof typeof targets, amount: number): void {
  const delta = targets[name];
  for (let i = 0; i < delta.length; i += 4) {
    const vertex = delta[i] * 3;
    p[vertex] += delta[i + 1] * amount;
    p[vertex + 1] += delta[i + 2] * amount;
    p[vertex + 2] += delta[i + 3] * amount;
  }
}

function fittedSurfaceGeometry(data: MeshData, app: Appearance, label: string, isFang: boolean): THREE.BufferGeometry {
  const p = [...data.positions];
  const amount = isFang ? 0.50 : 0.43;
  const base = app.feminine ? 'asian-female-young' : 'asian-male-young';
  if (data === asset.head) {
    addShape(p, base, amount);
    addShape(p, 'chin-height-decr', isFang ? 0.51 : 0.35);
    addShape(p, 'chin-width-incr', isFang ? 0.26 : 0.48);
    addShape(p, 'nose-scale-horiz-decr', isFang ? 0.44 : 0.06);
    addShape(p, 'nose-scale-depth-incr', isFang ? 0.05 : 0.29);
    addShape(p, 'mouth-scale-horiz-decr', isFang ? 0.16 : 0.08);
    addShape(p, 'mouth-scale-vert-decr', isFang ? 0.61 : 0.45);
    // Let the upper lid overlap the limbus at rest. Keep the total closure travel constant.
    addShape(p, 'eye-left-closure', isFang ? 0.085 : 0.135);
    addShape(p, 'eye-right-closure', isFang ? 0.085 : 0.135);
    for (const side of ['l','r'] as const) {
      addShape(p, `${side}-cheek-volume-incr`, isFang ? 0.13 : 0.06);
      addShape(p, `${side}-eye-epicanthus-in`, isFang ? 0.29 : 0.08);
    }
  } else if (data === asset.brows) {
    const offset = targets[`${base}-brows`];
    for (let i = 0; i < p.length; i++) p[i] += offset[i] * amount;
  }
  const variant = Array.from(label).reduce((sum, char) => (sum * 31 + char.codePointAt(0)!) >>> 0, 0);
  const jaw = ((variant & 15) / 15 - 0.5) * 0.035 - (app.feminine ? 0.035 : 0);
  for (let i = 0; i < p.length; i += 3) {
    const [x, y, z] = p.slice(i, i + 3);
    const region = Math.exp(-(((y + 0.078) / 0.028) ** 2));
    const front = THREE.MathUtils.smoothstep(z, -0.015, 0.045);
    const lowerFace = Math.exp(-(((y + 0.092) / 0.038) ** 2)) * front;
    // The unshaped MPFB base is a neutral modelling cage. Give the lower face a rounded jaw instead of
    // stretching its narrow chin into a point. The neck and the mouth's transverse shape stay continuous.
    p[i] = x * (1 + jaw * region + (app.feminine ? 0.05 : isFang ? 0.045 : 0.09) * lowerFace);
    const chin = THREE.MathUtils.smoothstep(-y, 0.046, 0.123)
      * (1 - THREE.MathUtils.smoothstep(-y, 0.155, 0.195)) * front;
    p[i + 1] = y + (isFang ? 0.004 : 0.003) * chin;
    // At the collar the source neck sits behind the spine pivot. Bring its lower rings
    // forward gradually and taper the nape inside the actual standing collar.
    const collar = THREE.MathUtils.smoothstep(-y, 0.082, 0.178)
      * (1 - THREE.MathUtils.smoothstep(z, 0.021, 0.068));
    p[i + 2] = THREE.MathUtils.lerp(z, 0.80 * z + 0.028, collar) + (app.elderly ? 0.002 : 0) * region;
    p[i] *= 1 - 0.17 * collar;
    // Keep brow and lid rest shapes aligned to the orbital rim.
    const orbit = Math.exp(-(((Math.abs(x) - 0.032) / 0.020) ** 4))
      * THREE.MathUtils.smoothstep(z, 0.049, 0.066);
    p[i + 1] -= (isFang ? 0.00235 : 0.00165) * orbit * Math.exp(-(((y - 0.009) / 0.010) ** 2));
    p[i + 1] += 0.0009 * orbit * Math.exp(-(((y + 0.010) / 0.006) ** 2));
    if (isFang) {
      const arch = Math.exp(-(((y - 0.015) / 0.011) ** 2)) * front;
      p[i + 1] += arch * THREE.MathUtils.clamp((Math.abs(x) - 0.035) * 0.103, -0.0021, 0.0023);
    }
  }
  // Generate smooth normals from welded positions before assigning the original OBJ's per-corner UVs.
  // The official skin atlas uses MakeHuman's authored islands, not the old angular projection.
  const welded = new THREE.BufferGeometry();
  welded.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  welded.setIndex(data.indices);
  welded.computeVertexNormals();
  const out = welded.toNonIndexed();
  out.setAttribute('uv', new THREE.Float32BufferAttribute(data.cornerUvs, 2));
  if (data === asset.head) {
    const shade = data.indices.map(index => {
      const x = Math.abs(p[index * 3]), y = p[index * 3 + 1], z = p[index * 3 + 2];
      const orbit = Math.exp(-(((x - 0.032) / 0.022) ** 2 + ((y - 0.005) / 0.013) ** 2));
      const eyelash = Math.exp(-(((x - 0.032) / 0.016) ** 4 + ((y - 0.003) / 0.0021) ** 2));
      const jaw = THREE.MathUtils.smoothstep(-y, 0.105, 0.169);
      const temple = THREE.MathUtils.smoothstep(y, 0.022, 0.065);
      const hair = app.hairStyle === 'bald' ? 0 : 0.38 * temple;
      const submental = Math.exp(-(((y + 0.114) / 0.034) ** 2)) * (1 - THREE.MathUtils.smoothstep(z, 0.025, 0.067));
      return 1 - 0.31 * jaw - 0.28 * submental - hair - (0.19 * orbit + 0.46 * eyelash) * THREE.MathUtils.smoothstep(z, 0.05, 0.075);
    });
    out.setAttribute('color', new THREE.Float32BufferAttribute(shade, 1));
    // Recompute the deformed normals in welded space, then expand using exactly the original UV corners.
    out.morphTargetsRelative = true;
    out.morphAttributes.position = [];
    out.morphAttributes.normal = [];
    for (const name of ['blink', 'compression']) {
      const next = [...p];
      if (name === 'blink') {
        addShape(next, 'eye-left-closure', isFang ? 0.745 : 0.695);
        addShape(next, 'eye-right-closure', isFang ? 0.745 : 0.695);
      } else {
        addShape(next, 'mouth-compression', 0.28);
      }
      welded.setAttribute('position', new THREE.Float32BufferAttribute(next, 3));
      welded.computeVertexNormals();
      for (const attribute of ['position', 'normal'] as const) {
        const rest = out.getAttribute(attribute);
        const deformed = welded.getAttribute(attribute);
        const delta = new THREE.Float32BufferAttribute(new Float32Array(rest.count * 3), 3);
        delta.name = name;
        for (let i = 0; i < rest.count; i++) {
          const j = data.indices[i];
          delta.setXYZ(i, deformed.getX(j) - rest.getX(i), deformed.getY(j) - rest.getY(i), deformed.getZ(j) - rest.getZ(i));
        }
        out.morphAttributes[attribute].push(delta);
      }
    }
  }
  welded.dispose();
  return out;
}

let portraitSkin: THREE.Texture | null = null;
let portraitBrows: THREE.Texture | null = null;
let portraitSkinReady: Promise<THREE.Texture> | null = null;

/** Await all portrait images before an on-demand studio render or a GLB export. */
export function preloadFittedPortraitSkin(): Promise<THREE.Texture> {
  if (!portraitSkinReady) {
    const loader = new THREE.TextureLoader();
    portraitSkinReady = Promise.all([
      new Promise<THREE.Texture>((resolve, reject) => {
        portraitSkin = loader.load('tex/characters/young_asian_male_diffuse.png', resolve, undefined, reject);
        portraitSkin.name = 'MakeHuman_CC0_YoungAsianMale_Diffuse';
        portraitSkin.colorSpace = THREE.SRGBColorSpace;
        portraitSkin.anisotropy = 4;
      }),
      new Promise<THREE.Texture>((resolve, reject) => {
        portraitBrows = loader.load('tex/characters/eyebrow001.png', resolve, undefined, reject);
        portraitBrows.name = 'MakeHuman_CC0_Eyebrow001';
        portraitBrows.colorSpace = THREE.SRGBColorSpace;
        portraitBrows.anisotropy = 4;
      }),
    ]).then(([skin]) => skin);
    // Keep the game load failure visible even when this synchronous rig factory starts the request.
    // Callers awaiting the original Promise still receive the rejection and must not export a blank map.
    void portraitSkinReady.catch((error) => console.error('GuWorld portrait textures failed to load', error));
  }
  return portraitSkinReady;
}

function eyeMaterial(isFang: boolean): THREE.MeshPhysicalMaterial {
  const atlas = document.createElement('canvas');
  atlas.width = atlas.height = 128;
  const ctx = atlas.getContext('2d')!;
  const sclera = ctx.createRadialGradient(64, 64, 21, 64, 64, 63);
  sclera.addColorStop(0, '#b5afa5');
  sclera.addColorStop(1, '#755d55');
  ctx.fillStyle = sclera;
  ctx.fillRect(0, 0, 128, 128);
  const iris = ctx.createRadialGradient(64, 64, 8, 64, 64, 27);
  iris.addColorStop(0, '#19100b');
  iris.addColorStop(0.54, isFang ? '#30221e' : '#503222');
  iris.addColorStop(0.81, '#38231b');
  iris.addColorStop(1, '#1b1716');
  ctx.fillStyle = iris;
  ctx.beginPath();
  ctx.arc(64, 64, 27, 0, Math.PI * 2);
  ctx.fill();
  for (let i = 0; i < 88; i++) {
    const a = i * Math.PI / 44;
    const r = 18 + 4 * Math.sin(i * 19.7);
    ctx.strokeStyle = i % 3 ? 'rgba(132,90,59,0.30)' : 'rgba(27,16,12,0.36)';
    ctx.beginPath();
    ctx.moveTo(64 + r * Math.cos(a), 64 + r * Math.sin(a));
    ctx.lineTo(64 + 24 * Math.cos(a), 64 + 24 * Math.sin(a));
    ctx.stroke();
  }
  ctx.fillStyle = '#100d0c';
  ctx.beginPath();
  ctx.arc(64, 64, 11, 0, Math.PI * 2);
  ctx.fill();
  // Ambient occlusion beneath the upper eyelid, leaving the lower iris lit by the environment.
  const shade = ctx.createLinearGradient(0, 35, 0, 74);
  shade.addColorStop(0, 'rgba(28,15,12,0.56)');
  shade.addColorStop(1, 'rgba(28,15,12,0)');
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, 128, 128);
  const map = new THREE.CanvasTexture(atlas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.name = 'GuWorld_Iris';
  return new THREE.MeshPhysicalMaterial({ map, roughness: 0.24, clearcoat: 0.84, clearcoatRoughness: 0.19, specularIntensity: 0.65 });
}

// Submillimetre variation carried by the same UV islands in the live material and exported GLB.
// The diffuse atlas is photographic. The fine relief and roughness layers are synthetic.
function skinGrain() {
  const side = 256;
  let seed = 28711;
  const noise = new Float32Array(side * side);
  for (let i = 0; i < noise.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    noise[i] = (seed / 4294967296) ** 3;
  }
  const normals = new Uint8Array(noise.length * 4);
  const roughness = new Uint8Array(noise.length * 4);
  for (let i = 0; i < noise.length; i++) {
    const u = i % side;
    const dx = noise[i - u + (u + 1) % side] - noise[i];
    const dy = noise[(i + side) % noise.length] - noise[i];
    const n = new THREE.Vector3(dx * 0.24, dy * 0.24, 1).normalize();
    normals.set([128 + n.x * 127, 128 + n.y * 127, 128 + n.z * 127, 255], 4 * i);
    roughness.set([255, 213 + noise[i] * 40, 255, 255], 4 * i);
  }
  function layer(bytes: Uint8Array, name: string) {
    const map = new THREE.DataTexture(bytes, side, side);
    map.name = name;
    map.wrapS = map.wrapT = THREE.RepeatWrapping;
    map.repeat.set(12, 12);
    map.magFilter = THREE.LinearFilter;
    map.minFilter = THREE.LinearMipmapLinearFilter;
    map.generateMipmaps = true;
    map.needsUpdate = true;
    return map;
  }
  return { normalMap: layer(normals, 'GuWorld_Skin_Normal'), roughnessMap: layer(roughness, 'GuWorld_Skin_Roughness') };
}

function eyeGeometry(data: MeshData): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(data.positions, 3));
  geo.setIndex(data.indices);
  geo.computeVertexNormals();
  const center = Math.sign(data.positions[0]) * 0.032;
  // The imported eye helper has only eight vertices around the pupil. Use the
  // steeper corneal curvature there so actual lights reflect inside the lid opening.
  const normals = geo.getAttribute('normal');
  const n = new THREE.Vector3();
  const uv: number[] = [];
  for (let i = 0; i < data.positions.length; i += 3) {
    const x = data.positions[i] - center, y = data.positions[i + 1], z = data.positions[i + 2];
    if (z > 0.069) {
      const radius = THREE.MathUtils.lerp(0.0083, 0.016, THREE.MathUtils.smoothstep(Math.hypot(x,y), 0.003, 0.010));
      n.set(x, y, Math.sqrt(Math.max(0, radius * radius - x*x - y*y))).normalize();
      normals.setXYZ(i / 3, n.x, n.y, n.z);
    }
    uv.push(0.5 + x / 0.030, 0.5 + (y - 0.0005) / 0.030);
  }
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return geo;
}

function fittedScalp(geometry: THREE.BufferGeometry, app: Appearance) {
  const positions = geometry.getAttribute('position');
  const normals = geometry.getAttribute('normal');
  type Point = { point: THREE.Vector3; normal: THREE.Vector3; level: number };
  const read = (i: number): Point => {
    const point = new THREE.Vector3().fromBufferAttribute(positions, i);
    const normal = new THREE.Vector3().fromBufferAttribute(normals, i);
    const angle = Math.abs(Math.atan2(point.x, point.z + 0.026));
    // A radial cut alone paints the top of the helix black. Keep the cap above and behind the ear.
    const edge = THREE.MathUtils.lerp(0.059, -0.086, THREE.MathUtils.smoothstep(angle, 0.70, 2.32));
    const ear = 0.015 - 0.060 * (1 - THREE.MathUtils.smoothstep(point.z, -0.068, -0.040));
    const hairline = Math.max(edge, ear - 0.06 * THREE.MathUtils.smoothstep(angle, 1.99, 2.4));
    const irregularity = 0.0007 * Math.sin(angle * 28.0 + 0.4) + 0.0021 * Math.cos(angle * 8.7)
      + 0.0017 * Math.sin(point.x * 107) + 0.0016 * Math.exp(-((angle / 0.15) ** 2));
    return { point, normal, level: point.y - hairline + irregularity };
  };
  const points: number[] = [];
  const ns: number[] = [];
  const uv: number[] = [];
  const boundary: [Point, Point][] = [];
  for (let i = 0; i < positions.count; i += 3) {
    const triangle = [read(i), read(i + 1), read(i + 2)];
    const ring: Point[] = [];
    const crossings: Point[] = [];
    for (let j = 0; j < 3; j++) {
      const a = triangle[j];
      const b = triangle[(j + 1) % 3];
      if (a.level >= 0) ring.push(a);
      if ((a.level >= 0) !== (b.level >= 0)) {
        const t = a.level / (a.level - b.level);
        const crossing = { point: a.point.clone().lerp(b.point, t), normal: a.normal.clone().lerp(b.normal, t).normalize(), level: 0 };
        ring.push(crossing);
        crossings.push(crossing);
      }
    }
    if (crossings.length === 2) boundary.push([crossings[0], crossings[1]]);
    for (let j = 1; j + 1 < ring.length; j++) {
      const face = [ring[0], ring[j], ring[j + 1]];
      const us = face.map(({ point }) => angularU(point.x, point.z));
      const seam = Math.max(...us) - Math.min(...us) > 0.5;
      face.forEach(({ point, normal, level }, corner) => {
        const p = point.clone().addScaledVector(normal, 0.0009 + THREE.MathUtils.smoothstep(level, 0, 0.022) * 0.0022);
        points.push(p.x, p.y, p.z);
        ns.push(normal.x, normal.y, normal.z);
        uv.push(us[corner] + (seam && us[corner] < 0.5 ? 1 : 0), heightV(point.y));
      });
    }
  }
  const scalp = new THREE.BufferGeometry();
  scalp.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  scalp.setAttribute('normal', new THREE.Float32BufferAttribute(ns, 3));
  scalp.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  // A narrow fringe follows the actual clipped mesh boundary. Short cutout strands soften the hair/skin
  // transition; the main scalp remains opaque. This is one PBR mesh and survives glTF export as cutouts.
  const fringePosition: number[] = [];
  const fringeNormal: number[] = [];
  const fringeUv: number[] = [];
  const indices: number[] = [];
  for (const [a, b] of boundary) {
    const offset = fringePosition.length / 3;
    const us = [angularU(a.point.x, a.point.z), angularU(b.point.x, b.point.z)];
    const seam = Math.abs(us[0] - us[1]) > 0.5;
    for (const tip of [false, true]) {
      [a, b].forEach(({ point, normal }, i) => {
        const down = new THREE.Vector3(0, -1, 0).addScaledVector(normal, normal.y).normalize();
        const reach = tip ? 0.0059 + 0.0016 * Math.sin(us[i] * 137) : -0.0020;
        const p = point.clone().addScaledVector(normal, 0.0016).addScaledVector(down, reach);
        fringePosition.push(p.x, p.y, p.z);
        fringeNormal.push(normal.x, normal.y, normal.z);
        fringeUv.push((us[i] + (seam && us[i] < 0.5 ? 1 : 0)) * 26, tip ? 0 : 1);
      });
    }
    indices.push(offset, offset + 2, offset + 1, offset + 1, offset + 2, offset + 3);
  }
  const fringe = new THREE.BufferGeometry();
  fringe.setAttribute('position', new THREE.Float32BufferAttribute(fringePosition, 3));
  fringe.setAttribute('normal', new THREE.Float32BufferAttribute(fringeNormal, 3));
  fringe.setAttribute('uv', new THREE.Float32BufferAttribute(fringeUv, 2));
  fringe.setIndex(indices);
  const mask = document.createElement('canvas');
  mask.width = 128;
  mask.height = 64;
  const context = mask.getContext('2d')!;
  const pixels = context.createImageData(mask.width, mask.height);
  for (let y = 0; y < mask.height; y++) {
    for (let x = 0; x < mask.width; x++) {
      const strand = Math.pow(0.5 + 0.5 * Math.cos(x / mask.width * Math.PI * 24), 3);
      const taper = Math.pow(1 - y / (mask.height - 1), 0.6);
      const value = Math.round(255 * strand * taper);
      const at = (y * mask.width + x) * 4;
      pixels.data[at] = pixels.data[at + 1] = pixels.data[at + 2] = 255;
      pixels.data[at + 3] = value;
    }
  }
  context.putImageData(pixels, 0, 0);
  const map = new THREE.CanvasTexture(mask);
  map.wrapS = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  const hairline = new THREE.Mesh(fringe, new THREE.MeshStandardMaterial({
    color: new THREE.Color(app.hair).multiplyScalar(1.55), roughness: 0.59,
    map, alphaTest: 0.34, alphaToCoverage: true, side: THREE.DoubleSide,
  }));
  hairline.name = 'Hairline_Fringe';
  return { scalp, hairline };
}

export function makeFittedPortrait(app: Appearance, label: string, isFang = false) {
  void preloadFittedPortraitSkin();
  // The licensed colour atlas and generated microdetail share the same UV set.
  const material = new THREE.MeshStandardMaterial({
    map: portraitSkin, ...skinGrain(), normalScale: new THREE.Vector2(0.40, 0.40),
    vertexColors: true, roughness: 0.62,
  });
  // The skin batch transfers this tint into its vertex colours.
  const tone = isFang ? 0xd8dce1 : 0xd7c9c3;
  material.color.setHex(tone);
  const head = new THREE.Mesh(fittedSurfaceGeometry(asset.head, app, label, isFang), material);
  head.castShadow = true;
  const eye = eyeMaterial(isFang);
  const eyes = [new THREE.Mesh(eyeGeometry(asset.leftEye), eye), new THREE.Mesh(eyeGeometry(asset.rightEye), eye)];
  const pivots = eyes.map((mesh) => {
    const pivot = new THREE.Group();
    mesh.geometry.computeBoundingBox();
    mesh.geometry.boundingBox!.getCenter(pivot.position);
    mesh.position.copy(pivot.position).negate();
    pivot.add(mesh);
    return pivot;
  });
  const browGeometry = fittedSurfaceGeometry(asset.brows, app, label, isFang);
  const browPosition = browGeometry.getAttribute('position');
  const browNormal = browGeometry.getAttribute('normal');
  // Keep the transparent hair surface just above the skin without nonportable depth offsets.
  for (let i = 0; i < browPosition.count; i++) {
    browPosition.setXYZ(i, browPosition.getX(i) + browNormal.getX(i) * 0.00025,
      browPosition.getY(i) + browNormal.getY(i) * 0.00025, browPosition.getZ(i) + browNormal.getZ(i) * 0.00025);
  }
  const brows = new THREE.Mesh(browGeometry, new THREE.MeshStandardMaterial({
    map: portraitBrows, roughness: 0.87, side: THREE.DoubleSide, alphaTest: 0.08,
    transparent: true, opacity: 0.91, depthWrite: false, forceSinglePass: true,
  }));
  brows.name = 'MakeHuman_Eyebrow001';
  const hair = app.hairStyle === 'bald' ? null : fittedScalp(head.geometry, app);
  const bindNeck = (skull: THREE.Group, neck: THREE.Group) => {
    const pos = head.geometry.getAttribute('position');
    const pairs = new Uint16Array(pos.count * 2);
    const weights = new Float32Array(pos.count);
    for (let i = 0; i < pos.count; i++) {
      pairs[2*i+1] = 1;
      const back = THREE.MathUtils.smoothstep(pos.getZ(i), -0.06, 0.05);
      weights[i] = THREE.MathUtils.smoothstep(-pos.getY(i), 0.073 + back * 0.045, 0.156 + back * 0.02);
    }
    setSkinInfluences(head, [skull, neck], pairs, weights);
  };
  return { head, eyes, pivots, eye, brows, bindNeck, scalp: hair?.scalp ?? null, hairline: hair?.hairline ?? null };
}
