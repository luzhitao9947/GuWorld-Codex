import * as THREE from 'three';
import type { Appearance } from '../engine/character';

// Head-local coordinates are metres relative to the existing head pivot. UVs use the same x and y as the
// sculpt on the front, so skin colour, lashes and the lip line follow the geometry through every morph.
const CROWN = 0.130;
const CHIN = -0.130;
const TEXTURE_WIDTH = 1000;
const PIXELS_PER_METER = 2500;
const TEXTURE_HEIGHT = (CROWN - CHIN) * PIXELS_PER_METER;
const FACE_ROWS = [
  // y, half-width, forward depth, rear depth
  [-0.130, 0.000, 0.034, -0.006],
  [-0.121, 0.039, 0.073, -0.025],
  [-0.104, 0.064, 0.086, -0.047],
  [-0.081, 0.078, 0.093, -0.068],
  [-0.058, 0.088, 0.099, -0.087],
  [-0.028, 0.097, 0.104, -0.103],
  [0.006, 0.099, 0.104, -0.115],
  [0.044, 0.101, 0.106, -0.115],
  [0.079, 0.091, 0.096, -0.104],
  [0.105, 0.069, 0.077, -0.081],
  [0.124, 0.040, 0.044, -0.055],
  [0.130, 0.000, -0.006, -0.006],
] as const;

interface Features {
  width: number;
  jaw: number;
  cheek: number;
  eye: number;
  eyeRise: number;
  lid: number;
  nose: number;
  noseDepth: number;
  mouth: number;
}

function faceFeatures(app: Appearance, label: string): Features {
  let seed = 2166136261;
  for (const char of label) seed = Math.imul(seed ^ char.codePointAt(0)!, 16777619);
  const variation = (bit: number) => ((seed >>> bit) & 31) / 31 - 0.5;
  return {
    width: (app.feminine ? 0.967 : 1) + variation(0) * 0.058,
    jaw: (app.feminine ? -0.008 : 0.001) + variation(5) * 0.012,
    cheek: (app.elderly ? 0.012 : 0.008) + variation(10) * 0.007,
    eye: 0.032 + variation(15) * 0.006,
    eyeRise: (app.feminine ? 0.0015 : 0.0004) + variation(20) * 0.003,
    lid: app.elderly ? 0.0038 : 0.0051,
    nose: (app.feminine ? 0.0106 : 0.0114) + variation(25) * 0.004,
    noseDepth: 0.026 + variation(10) * 0.012,
    mouth: (app.feminine ? 0.024 : 0.025) + variation(3) * 0.007,
  };
}

const bump = (x: number, y: number, w: number, h: number): number =>
  Math.exp(-((x / w) ** 2) - (y / h) ** 2);

function profile(y: number, column: 1 | 2 | 3): number {
  let i = 0;
  while (i < FACE_ROWS.length - 2 && FACE_ROWS[i + 1][0] < y) i++;
  const p0 = FACE_ROWS[Math.max(0, i - 1)];
  const p1 = FACE_ROWS[i];
  const p2 = FACE_ROWS[i + 1];
  const p3 = FACE_ROWS[Math.min(FACE_ROWS.length - 1, i + 2)];
  const dy = p2[0] - p1[0];
  const a = (p2[column] - p0[column]) * dy / (p2[0] - p0[0]);
  const b = (p3[column] - p1[column]) * dy / (p3[0] - p1[0]);
  const t = THREE.MathUtils.clamp((y - p1[0]) / dy, 0, 1);
  return THREE.MathUtils.lerp(p1[column], p2[column], t * t * (3 - 2 * t))
    + t * (1 - t) * (a * (1 - t) - b * t);
}

function faceRelief(x: number, y: number, f: Features, elderly: boolean): number {
  const side = Math.abs(x);
  const fromEye = side - f.eye;
  const fromLid = y - fromEye * f.eyeRise / 0.016;
  const socket = -0.014 * bump(fromEye, fromLid - 0.001, 0.025, 0.019);
  // Eyelids rise from the orbital hollow and roll gently over the spherical front of the eye.
  const eye = 0.010 * bump(fromEye, fromLid, 0.014, 0.007)
    + 0.0035 * bump(fromEye, fromLid + 0.007, 0.017, 0.004);
  const brow = 0.007 * bump(fromEye + 0.004, fromLid - 0.023, 0.026, 0.009);
  const cheek = f.cheek * bump(side - 0.058, y + 0.028 - (side - 0.050) * 0.32, 0.027, 0.020);
  const cheekHollow = -(elderly ? 0.010 : 0.005) * bump(side - 0.055, y + 0.063, 0.021, 0.026);

  // A single surface carries the nasal bridge, tip, alae and the philtrum.
  const noseBridge = f.noseDepth * 0.64 * bump(x, y + 0.016, f.nose * 0.82, 0.030);
  const noseTip = f.noseDepth * bump(x, y + 0.032, f.nose, 0.011);
  const noseWings = 0.010 * bump(side - f.nose * 0.98, y + 0.039, f.nose * 0.57, 0.007);
  const nostrils = -0.0042 * bump(side - f.nose * 0.77, y + 0.043, 0.0045, 0.0028);
  const philtrum = 0.0026 * bump(side - 0.004, y + 0.050, 0.0031, 0.009);
  const mouthSeam = y + 0.068 - Math.min(1, (side / f.mouth) ** 2) * 0.002;
  const lips = 0.0065 * bump(x, mouthSeam - 0.0048, f.mouth * 0.76, 0.0045)
    + 0.0068 * bump(x, mouthSeam + 0.0050, f.mouth * 0.83, 0.0049)
    - 0.0026 * bump(x, mouthSeam, f.mouth, 0.0023);
  const chin = 0.0070 * bump(x, y + 0.107, 0.028, 0.015)
    - 0.0042 * bump(x, y + 0.089, 0.027, 0.006);
  return socket + eye + brow + cheek + cheekHollow + noseBridge + noseTip + noseWings + nostrils + philtrum + lips + chin;
}

function headGeometry(f: Features, elderly: boolean, detail: boolean): THREE.BufferGeometry {
  const segments = detail ? 96 : 48;
  const rows = detail ? 72 : 40;
  const geo = new THREE.SphereGeometry(1, segments, rows);
  const pos = geo.getAttribute('position');
  const uv = geo.getAttribute('uv');
  const stride = segments + 1;
  for (let j = 0; j <= rows; j++) {
    // Concentrate rows around the short facial landmarks around the eyes, nose and lips.
    const t = 1 - 2 * j / rows;
    const y = CROWN * t * (0.63 + 0.37 * t * t);
    const halfWidth = Math.max(0, profile(y, 1) * f.width + f.jaw * bump(0, y + 0.095, 1, 0.027));
    const front = profile(y, 2);
    const back = profile(y, 3);
    const middle = (front + back) * 0.5;
    for (let i = 0; i <= segments; i++) {
      const index = j * stride + i;
      // Preserve SphereGeometry's winding while moving its UV seam behind the head.
      const a = Math.PI * (2 * i / segments - 1);
      const facing = Math.cos(a);
      const x = j === 0 || j === rows ? 0 : halfWidth * Math.sin(a);
      const depth = j === 0 || j === rows ? middle
        : middle + (front - middle) * (facing >= 0 ? facing ** 0.58 : facing)
          + faceRelief(x, y, f, elderly) * Math.max(0, facing) ** 1.3;
      pos.setXYZ(index, x, y, depth);
      const planar = Math.abs(a) <= Math.PI / 2;
      const edgeU = halfWidth * PIXELS_PER_METER / TEXTURE_WIDTH;
      const u = planar ? 0.5 + x * PIXELS_PER_METER / TEXTURE_WIDTH
        : 0.5 + Math.sign(a) * THREE.MathUtils.lerp(edgeU, 0.5, Math.abs(a) / (Math.PI / 2) - 1);
      uv.setXY(index, u, (y - CHIN) / (CROWN - CHIN));
    }
  }
  geo.computeVertexNormals();
  const normal = geo.getAttribute('normal');
  const seam = new THREE.Vector3();
  const other = new THREE.Vector3();
  for (let j = 1; j < rows; j++) {
    const first = j * stride;
    const last = first + segments;
    seam.fromBufferAttribute(normal, first).add(other.fromBufferAttribute(normal, last)).normalize();
    normal.setXYZ(first, seam.x, seam.y, seam.z);
    normal.setXYZ(last, seam.x, seam.y, seam.z);
  }
  for (let i = 0; i <= segments; i++) {
    normal.setXYZ(i, 0, 1, 0);
    normal.setXYZ(rows * stride + i, 0, -1, 0);
  }
  return geo;
}

const px = (x: number) => TEXTURE_WIDTH * 0.5 + PIXELS_PER_METER * x;
const py = (y: number) => PIXELS_PER_METER * (CROWN - y);

function glaze(ctx: CanvasRenderingContext2D, x: number, y: number, rx: number, ry: number, rgb: string, alpha: number): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(rx, ry);
  const gradient = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  gradient.addColorStop(0, `rgba(${rgb},${alpha})`);
  gradient.addColorStop(1, `rgba(${rgb},0)`);
  ctx.fillStyle = gradient;
  ctx.fillRect(-1, -1, 2, 2);
  ctx.restore();
}

function skinTexture(app: Appearance, f: Features, detail: boolean): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = detail ? 768 : 384;
  canvas.height = detail ? 512 : 256;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(canvas.width / TEXTURE_WIDTH, canvas.height / TEXTURE_HEIGHT);
  ctx.fillStyle = app.skin;
  ctx.fillRect(0, 0, TEXTURE_WIDTH, TEXTURE_HEIGHT);
  ctx.lineCap = 'round';

  glaze(ctx, px(0), py(0.050), 196, 141, '255,235,211', 0.14);
  glaze(ctx, px(0), py(-0.037), 33, 32, '156,62,52', 0.18);
  glaze(ctx, px(0), py(-0.085), 71, 24, '101,61,50', 0.18);
  for (const s of [-1, 1]) {
    glaze(ctx, px(s * 0.056), py(-0.027), 80, 59, '185,77,55', app.feminine ? 0.20 : 0.13);
    glaze(ctx, px(s * 0.067), py(-0.064), 61, 73, '93,57,47', 0.21);
    glaze(ctx, px(s * 0.075), py(0.019), 53, 97, '97,68,52', 0.17);
    glaze(ctx, px(s * f.nose * 0.84), py(-0.043), 12, 5.4, '52,22,19', 0.69);

    const ex = px(s * f.eye);
    const ey = py(0);
    glaze(ctx, ex, ey + 8, 58, 29, '118,74,67', app.elderly ? 0.28 : 0.17);
    ctx.save();
    ctx.translate(ex, ey);
    ctx.scale(s, 1);
    const apex = -f.lid * PIXELS_PER_METER;
    const corner = -f.eyeRise * PIXELS_PER_METER;
    const eyePath = () => {
      ctx.beginPath();
      ctx.moveTo(-37, 2);
      ctx.bezierCurveTo(-20, apex, 8, apex - 2, 36, corner);
      ctx.quadraticCurveTo(7, 13, -37, 2);
    };
    eyePath();
    ctx.fillStyle = '#c8bbb0';
    ctx.fill();
    ctx.save();
    ctx.clip();
    glaze(ctx, -37, 3, 17, 12, '131,66,57', 0.45);
    ctx.fillStyle = '#33231b';
    ctx.beginPath();
    ctx.arc(-2, -1, 12.2, 0, Math.PI * 2);
    ctx.fill();
    const iris = ctx.createRadialGradient(-3, 0, 3, -2, -1, 10.7);
    iris.addColorStop(0, '#372419');
    iris.addColorStop(0.65, '#68513a');
    iris.addColorStop(1, '#3c2b21');
    ctx.fillStyle = iris;
    ctx.beginPath();
    ctx.arc(-2, -1, 10.7, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#171313';
    ctx.beginPath();
    ctx.arc(-2, -1, 5.3, 0, Math.PI * 2);
    ctx.fill();
    glaze(ctx, -s * 3 - 2, -4.4, 3, 2.3, '249,240,223', 0.54);
    const lidShade = ctx.createLinearGradient(0, apex, 0, 5);
    lidShade.addColorStop(0, 'rgba(38,22,19,0.50)');
    lidShade.addColorStop(1, 'rgba(38,22,19,0)');
    ctx.fillStyle = lidShade;
    ctx.fillRect(-40, apex - 2, 80, 25);
    ctx.restore();
    ctx.strokeStyle = 'rgba(49,29,25,0.80)';
    ctx.lineWidth = 2.7;
    ctx.beginPath();
    ctx.moveTo(-37, 2);
    ctx.bezierCurveTo(-20, apex, 8, apex - 2, 36, corner);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(103,62,55,0.48)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(-31, -3);
    ctx.bezierCurveTo(-16, apex - 10, 10, apex - 9, 36, corner - 3);
    ctx.stroke();

    // Dry irregular brow hairs avoid a single cosmetic stroke at the edge of the orbit.
    const browColor = new THREE.Color(app.hair).lerp(new THREE.Color(app.elderly ? '#918377' : '#3d2e24'), 0.31);
    ctx.strokeStyle = browColor.getStyle();
    for (let i = 0; i < 32; i++) {
      const k = i / 31;
      const x = -40 + 80 * k;
      const y = -34 - 15 * Math.sin(k * 2.6) + Math.sin(i * 17.5) * 2.5;
      ctx.globalAlpha = 0.45 + (1 - k) * 0.34;
      ctx.lineWidth = 0.9 + (1 - k) * 1.3;
      ctx.beginPath();
      ctx.moveTo(x, y + 4 * (1 - k));
      ctx.quadraticCurveTo(x + 3, y - 5 * (1 - k), x + 6 + 2 * k, y - 4 * (1 - k));
      ctx.stroke();
    }
    ctx.restore();
  }

  const lip = f.mouth * PIXELS_PER_METER;
  ctx.save();
  ctx.translate(px(0), py(-0.068));
  ctx.fillStyle = app.feminine ? 'rgba(144,64,60,0.82)' : 'rgba(139,75,68,0.78)';
  ctx.beginPath();
  ctx.moveTo(-lip, -4);
  ctx.quadraticCurveTo(-26, -7, -10, -9);
  ctx.quadraticCurveTo(0, -5, 10, -9);
  ctx.quadraticCurveTo(26, -7, lip, -4);
  ctx.quadraticCurveTo(0, 7, -lip, -4);
  ctx.fill();
  ctx.fillStyle = 'rgba(168,90,82,0.69)';
  ctx.beginPath();
  ctx.moveTo(-lip, -4);
  ctx.quadraticCurveTo(0, 7, lip, -4);
  ctx.quadraticCurveTo(0, 21, -lip, -4);
  ctx.fill();
  ctx.strokeStyle = 'rgba(69,32,27,0.64)';
  ctx.lineWidth = 1.9;
  ctx.beginPath();
  ctx.moveTo(-lip, -4);
  ctx.quadraticCurveTo(0, 6, lip, -4);
  ctx.stroke();
  ctx.restore();

  if (app.elderly) {
    for (const s of [-1, 1]) {
      const ex = px(s * f.eye);
      ctx.strokeStyle = 'rgba(103,65,51,0.30)';
      ctx.lineWidth = 1.7;
      ctx.beginPath();
      ctx.moveTo(px(s * 0.018), py(-0.050));
      ctx.quadraticCurveTo(px(s * 0.032), py(-0.065), px(s * 0.031), py(-0.082));
      for (let k = 0; k < 3; k++) {
        ctx.moveTo(ex + s * 39, py(-0.002) + k * 4);
        ctx.quadraticCurveTo(ex + s * 51, py(0.003) + k * 8, ex + s * 60, py(0.005) + k * 12);
      }
      ctx.stroke();
    }
  }
  if (detail) {
    // Subtle pigmentation retained in close-up without baking directional light into the albedo.
    let seed = 0x8b76df21;
    for (let i = 0; i < 1800; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const x = 220 + (seed & 1023) / 1023 * 560;
      const y = 78 + (seed >>> 16) / 65535 * 525;
      if (Math.abs(y - py(0)) < 18 && Math.abs(Math.abs(x - px(0)) - f.eye * PIXELS_PER_METER) < 36) continue;
      ctx.fillStyle = seed & 1024 ? 'rgba(108,58,43,0.11)' : 'rgba(249,219,186,0.14)';
      ctx.fillRect(x, y, 1.6, 1.3);
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

export function makePortrait(app: Appearance, label: string, detail: boolean): THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial> {
  const f = faceFeatures(app, label);
  const material = new THREE.MeshStandardMaterial({ map: skinTexture(app, f, detail), roughness: 0.60 });
  const mesh = new THREE.Mesh(headGeometry(f, app.elderly, detail), material);
  mesh.castShadow = true;
  return mesh;
}

/** Model the ear's rim and recessed bowl as part of a curved side surface. */
export function makeEar(side: number, skin: THREE.MeshStandardMaterial): THREE.Mesh {
  const geo = new THREE.SphereGeometry(1, 20, 14);
  const pos = geo.getAttribute('position');
  const shade = new Float32Array(pos.count);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const concha = Math.max(0, x * side) * bump(z - 0.15, y + 0.08, 0.72, 0.62);
    const helix = Math.max(0, x * side) * bump(z + 0.47, y - 0.28, 0.28, 0.69);
    pos.setXYZ(i, x * 0.010 + side * (0.0037 * helix - 0.0085 * concha),
      y * 0.027, z * (y > -0.15 ? 0.015 : 0.011) + y * 0.006);
    shade[i] = 1 - 0.33 * concha;
  }
  geo.computeVertexNormals();
  geo.setAttribute('color', new THREE.Float32BufferAttribute(shade, 1));
  const ear = new THREE.Mesh(geo, skin);
  ear.position.set(side * 0.097, -0.009, -0.021);
  return ear;
}
