import * as THREE from 'three';
import type { Appearance } from '../engine/character';
import asset from './assets/mpfb-portrait.json';

type MeshData = typeof asset.head;
const yMin = -0.205;
const yMax = 0.134;
const angularU = (x: number, z: number) => 0.5 + Math.atan2(x, z + 0.026) / (2 * Math.PI);
const heightV = (y: number) => (y - yMin) / (yMax - yMin);

function fittedSurfaceGeometry(data: MeshData, app: Appearance, label: string): THREE.BufferGeometry {
  const p = [...data.positions];
  const variant = Array.from(label).reduce((sum, char) => (sum * 31 + char.codePointAt(0)!) >>> 0, 0);
  const jaw = ((variant & 15) / 15 - 0.5) * 0.035 - (app.feminine ? 0.035 : 0);
  for (let i = 0; i < p.length; i += 3) {
    const [x, y, z] = p.slice(i, i + 3);
    const region = Math.exp(-(((y + 0.078) / 0.028) ** 2));
    const front = THREE.MathUtils.smoothstep(z, -0.015, 0.045);
    const lowerFace = Math.exp(-(((y + 0.092) / 0.038) ** 2)) * front;
    // The unshaped MPFB base is a neutral modelling cage. Give the lower face a rounded jaw instead of
    // stretching its narrow chin into a point. The neck and the mouth's transverse shape stay continuous.
    p[i] = x * (1 + jaw * region + (app.feminine ? 0.075 : 0.16) * lowerFace);
    const chin = THREE.MathUtils.smoothstep(-y, 0.046, 0.123)
      * (1 - THREE.MathUtils.smoothstep(-y, 0.155, 0.195)) * front;
    p[i + 1] = y + 0.012 * chin;
    p[i + 2] = z + (app.elderly ? 0.002 : 0) * region;
    // Close the neutral, wide-open upper lids slightly over the existing anatomical eye spheres. This is
    // a rest-shape adjustment, not a facial animation or a replacement for an authored expression rig.
    const orbit = Math.exp(-(((Math.abs(x) - 0.032) / 0.020) ** 4))
      * THREE.MathUtils.smoothstep(z, 0.049, 0.066);
    p[i + 1] -= 0.0023 * orbit * Math.exp(-(((y - 0.009) / 0.010) ** 2));
    p[i + 1] += 0.0006 * orbit * Math.exp(-(((y + 0.010) / 0.006) ** 2));
  }
  // Generate smooth normals from welded positions before assigning the original OBJ's per-corner UVs.
  // The official skin atlas uses MakeHuman's authored islands, not the old angular projection.
  const welded = new THREE.BufferGeometry();
  welded.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  welded.setIndex(data.indices);
  welded.computeVertexNormals();
  const out = welded.toNonIndexed();
  out.setAttribute('uv', new THREE.Float32BufferAttribute(data.cornerUvs, 2));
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

function eyeMaterial(): THREE.MeshPhysicalMaterial {
  const atlas = document.createElement('canvas');
  atlas.width = atlas.height = 128;
  const ctx = atlas.getContext('2d')!;
  ctx.fillStyle = '#b8a99e';
  ctx.fillRect(0, 0, 128, 128);
  const iris = ctx.createRadialGradient(64, 64, 8, 64, 64, 25);
  iris.addColorStop(0, '#19100b');
  iris.addColorStop(0.54, '#634530');
  iris.addColorStop(0.81, '#473023');
  iris.addColorStop(1, '#291f18');
  ctx.fillStyle = iris;
  ctx.beginPath();
  ctx.arc(64, 64, 25, 0, Math.PI * 2);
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
  ctx.arc(64, 64, 8, 0, Math.PI * 2);
  ctx.fill();
  const map = new THREE.CanvasTexture(atlas);
  map.colorSpace = THREE.SRGBColorSpace;
  return new THREE.MeshPhysicalMaterial({ map, roughness: 0.32, clearcoat: 1, clearcoatRoughness: 0.08, specularIntensity: 0.45 });
}

function eyeGeometry(data: MeshData): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(data.positions, 3));
  geo.setIndex(data.indices);
  geo.computeVertexNormals();
  const center = Math.sign(data.positions[0]) * 0.032;
  const uv: number[] = [];
  for (let i = 0; i < data.positions.length; i += 3) {
    uv.push(0.5 + (data.positions[i] - center) / 0.029, 0.5 + data.positions[i + 1] / 0.030);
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
    const hairline = THREE.MathUtils.lerp(0.058, -0.071, THREE.MathUtils.smoothstep(angle, 0.86, 2.33));
    const irregularity = 0.0019 * Math.sin(angle * 32.0 + 0.4) + 0.0026 * Math.sin(angle * 7.2);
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
        const reach = tip ? 0.0038 + 0.0011 * Math.sin(us[i] * 137) : -0.0020;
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

export function makeFittedPortrait(app: Appearance, label: string) {
  void preloadFittedPortraitSkin();
  // This licensed atlas supplies diffuse colour only. No scanned normal, roughness or SSS map is claimed.
  const material = new THREE.MeshStandardMaterial({ map: portraitSkin, roughness: 0.62 });
  const head = new THREE.Mesh(fittedSurfaceGeometry(asset.head, app, label), material);
  head.castShadow = true;
  const eye = eyeMaterial();
  const eyes = [new THREE.Mesh(eyeGeometry(asset.leftEye), eye), new THREE.Mesh(eyeGeometry(asset.rightEye), eye)];
  const browGeometry = fittedSurfaceGeometry(asset.brows, app, label);
  const browPosition = browGeometry.getAttribute('position');
  const browNormal = browGeometry.getAttribute('normal');
  // Keep the transparent hair surface just above the skin without nonportable depth offsets.
  for (let i = 0; i < browPosition.count; i++) {
    browPosition.setXYZ(i, browPosition.getX(i) + browNormal.getX(i) * 0.00025,
      browPosition.getY(i) + browNormal.getY(i) * 0.00025, browPosition.getZ(i) + browNormal.getZ(i) * 0.00025);
  }
  const brows = new THREE.Mesh(browGeometry, new THREE.MeshStandardMaterial({
    map: portraitBrows, roughness: 0.85, side: THREE.DoubleSide, alphaTest: 0.25, alphaToCoverage: true,
  }));
  brows.name = 'MakeHuman_Eyebrow001';
  const hair = app.hairStyle === 'bald' ? null : fittedScalp(head.geometry, app);
  return { head, eyes, eye, brows, scalp: hair?.scalp ?? null, hairline: hair?.hairline ?? null };
}
