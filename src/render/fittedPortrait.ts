import * as THREE from 'three';
import type { Appearance } from '../engine/character';
import asset from './assets/mpfb-portrait.json';

type MeshData = typeof asset.head;
const size = 1024;
const yMin = -0.205;
const yMax = 0.134;
const angularU = (x: number, z: number) => 0.5 + Math.atan2(x, z + 0.026) / (2 * Math.PI);
const heightV = (y: number) => (y - yMin) / (yMax - yMin);

function headGeometry(app: Appearance, label: string): THREE.BufferGeometry {
  const data = asset.head;
  const p = [...data.positions];
  const uv: number[] = [];
  const variant = Array.from(label).reduce((sum, char) => (sum * 31 + char.codePointAt(0)!) >>> 0, 0);
  const jaw = ((variant & 15) / 15 - 0.5) * 0.035 - (app.feminine ? 0.035 : 0);
  for (let i = 0; i < p.length; i += 3) {
    const [x, y, z] = p.slice(i, i + 3);
    uv.push(angularU(x, z), heightV(y));
    const region = Math.exp(-(((y + 0.078) / 0.028) ** 2));
    p[i] = x * (1 + jaw * region);
    p[i + 2] = z + (app.elderly ? 0.002 : 0) * region;
  }
  // Split only triangles crossing the rear UV seam. Use the welded geometry for the normals.
  const welded = new THREE.BufferGeometry();
  welded.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  welded.setIndex(data.indices);
  welded.computeVertexNormals();
  const out = welded.toNonIndexed();
  const outUv = new Float32Array(data.indices.length * 2);
  for (let i = 0; i < data.indices.length; i += 3) {
    const ids = data.indices.slice(i, i + 3);
    const us = ids.map((index) => uv[index * 2]);
    const split = Math.max(...us) - Math.min(...us) > 0.5;
    for (let corner = 0; corner < 3; corner++) {
      const index = ids[corner];
      outUv[(i + corner) * 2] = us[corner] + (split && us[corner] < 0.5 ? 1 : 0);
      outUv[(i + corner) * 2 + 1] = uv[index * 2 + 1];
    }
  }
  out.setAttribute('uv', new THREE.BufferAttribute(outUv, 2));
  welded.dispose();
  return out;
}

function faceTextures(app: Appearance): { map: THREE.CanvasTexture; bumpMap: THREE.CanvasTexture } {
  const atlas = document.createElement('canvas');
  atlas.width = size;
  atlas.height = size / 2;
  const ctx = atlas.getContext('2d')!;
  const skin = new THREE.Color(app.skin).lerp(new THREE.Color('#9e684f'), 0.32);
  ctx.fillStyle = skin.getStyle();
  ctx.fillRect(0, 0, atlas.width, atlas.height);
  const xy = (x: number, y: number, z: number) => [angularU(x, z) * atlas.width, (1 - heightV(y)) * atlas.height];
  const layer = (x: number, y: number, z: number, rx: number, ry: number, rgba: string) => {
    const [px, py] = xy(x, y, z);
    ctx.save();
    ctx.translate(px, py);
    ctx.scale(rx, ry);
    const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    grad.addColorStop(0, rgba);
    grad.addColorStop(1, 'rgba(115,69,57,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(-1, -1, 2, 2);
    ctx.restore();
  };
  layer(0, 0.057, 0.081, 102, 66, 'rgba(232,194,155,0.23)');
  layer(0, -0.036, 0.099, 32, 20, 'rgba(155,82,63,0.17)');
  layer(0, -0.068, 0.098, 44, 10, 'rgba(122,65,59,0.51)');
  layer(0, -0.080, 0.095, 38, 12, 'rgba(158,81,73,0.41)');
  for (const side of [-1, 1]) {
    layer(side * 0.057, -0.026, 0.065, 63, 54, 'rgba(155,76,55,0.24)');
    layer(side * 0.035, -0.008, 0.077, 38, 24, 'rgba(121,71,62,0.25)');
    layer(side * 0.087, -0.007, 0.014, 43, 45, 'rgba(168,76,61,0.31)');
    const [x, y] = xy(side * 0.033, 0.025, 0.077);
    ctx.strokeStyle = app.elderly ? 'rgba(81,68,60,0.58)' : 'rgba(39,22,17,0.68)';
    ctx.lineCap = 'round';
    for (let i = 0; i < 34; i++) {
      const t = i / 33;
      const p = x + side * (t - 0.5) * 42;
      const q = y - Math.sin(Math.PI * t) * 6 + Math.sin(i * 17) * 1.6;
      ctx.lineWidth = 0.7 + (1 - t) * 0.45;
      ctx.beginPath();
      ctx.moveTo(p, q + 2.3);
      ctx.quadraticCurveTo(p + side * 2, q - 2, p + side * 3.5, q - 2.5);
      ctx.stroke();
    }
  }
  const pores = document.createElement('canvas');
  pores.width = atlas.width;
  pores.height = atlas.height;
  const heights = pores.getContext('2d')!;
  const noise = heights.createImageData(pores.width, pores.height);
  let seed = 14798291;
  for (let i = 0; i < noise.data.length; i += 4) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const p = 95 + (seed >>> 25);
    noise.data[i] = p;
    noise.data[i + 1] = p;
    noise.data[i + 2] = p;
    noise.data[i + 3] = 255;
  }
  heights.putImageData(noise, 0, 0);
  const map = new THREE.CanvasTexture(atlas);
  map.colorSpace = THREE.SRGBColorSpace;
  const bumpMap = new THREE.CanvasTexture(pores);
  map.wrapS = bumpMap.wrapS = THREE.RepeatWrapping;
  return { map, bumpMap };
}

function eyeMaterial(): THREE.MeshStandardMaterial {
  const atlas = document.createElement('canvas');
  atlas.width = atlas.height = 128;
  const ctx = atlas.getContext('2d')!;
  ctx.fillStyle = '#b9aaa0';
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
  ctx.arc(64, 64, 11, 0, Math.PI * 2);
  ctx.fill();
  const map = new THREE.CanvasTexture(atlas);
  map.colorSpace = THREE.SRGBColorSpace;
  return new THREE.MeshStandardMaterial({ map, roughness: 0.23 });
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

function fittedScalp(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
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
  for (let i = 0; i < positions.count; i += 3) {
    const triangle = [read(i), read(i + 1), read(i + 2)];
    const ring: Point[] = [];
    for (let j = 0; j < 3; j++) {
      const a = triangle[j];
      const b = triangle[(j + 1) % 3];
      if (a.level >= 0) ring.push(a);
      if ((a.level >= 0) !== (b.level >= 0)) {
        const t = a.level / (a.level - b.level);
        ring.push({ point: a.point.clone().lerp(b.point, t), normal: a.normal.clone().lerp(b.normal, t).normalize(), level: 0 });
      }
    }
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
  return scalp;
}

export function makeFittedPortrait(app: Appearance, label: string) {
  const material = new THREE.MeshStandardMaterial({ ...faceTextures(app), bumpScale: 0.00021, roughness: 0.73 });
  const head = new THREE.Mesh(headGeometry(app, label), material);
  head.castShadow = true;
  const eye = eyeMaterial();
  const eyes = [new THREE.Mesh(eyeGeometry(asset.leftEye), eye), new THREE.Mesh(eyeGeometry(asset.rightEye), eye)];
  const scalp = app.hairStyle === 'bald' ? null : fittedScalp(head.geometry);
  return { head, eyes, eye, scalp };
}
