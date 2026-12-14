import * as THREE from 'three';
import handData from './assets/mpfb-hand.json';
import { setSkinInfluences } from './rigidSkin';

interface Arm {
  shoulder: THREE.Group;
  elbow: THREE.Group;
}

type Side = -1 | 1;

/** One sewn shell. The two armholes share their boundary vertices with the sleeve caps. */
export function makeRobeJacket(
  spine: THREE.Group, pelvis: THREE.Group, arms: [Arm, Arm], profile: THREE.Vector2[],
  fabric: THREE.MeshStandardMaterial, practice: boolean,
): THREE.Mesh {
  const points: number[] = [];
  const uv: number[] = [];
  const tint: number[] = [];
  const pairs: number[] = [];
  const fractions: number[] = [];
  const indices: number[] = [];
  const joints = [spine, pelvis, arms[0].shoulder, arms[0].elbow, arms[1].shoulder, arms[1].elbow];
  const around = 48;
  const halfOpening = 5;
  const rows = [0, 0.03, 0.05, 0.077, 0.095, 0.12, 0.145, 0.176, 0.204, 0.223,
    0.244, 0.264, 0.286, 0.307, 0.329, 0.35, 0.37, 0.392, 0.411, 0.426, 0.442, 0.455, 0.465];
  const bottom = rows.indexOf(0.244);
  const top = rows.indexOf(0.411);
  const grid: number[][] = rows.map(() => []);
  const bodyVertex = (row: number, col: number) => grid[row][(col + around) % around];
  const quad = (a: number, b: number, c: number, d: number, reverse = false) => {
    if (reverse) indices.push(a, c, b, b, c, d);
    else indices.push(a, b, c, b, d, c);
  };

  for (const [row, height] of rows.entries()) {
    let hi = 1;
    while (hi < profile.length - 1 && profile[hi].y < height) hi++;
    const a = profile[hi - 1], b = profile[hi];
    const radius = THREE.MathUtils.lerp(a.x, b.x, (height - a.y) / (b.y - a.y));
    for (let col = 0; col < around; col++) {
      const offset = col % (around / 2) - around / 4;
      if (row > bottom && row < top && Math.abs(offset) < halfOpening) continue;
      grid[row][col] = tint.length;
      const azimuth = Math.PI * 2 * col / around;
      const cx = Math.sin(azimuth), cz = Math.cos(azimuth);
      const gathering = 1 - THREE.MathUtils.smoothstep(height, 0.05, 0.33);
      const fold = Math.sin(azimuth * 11 + height * 4) * 0.0037 * gathering
        + Math.sin(azimuth * 7 - height * 6) * 0.0018
        + Math.sin(height * 83 + cx * 4) * gathering * 0.003;
      // Flatten the front below the diagonal lapels so the edge piping never sinks inside a fold.
      const tension = Math.sin(49 * height - 4.9 * cx + 1.9 * Math.sin(azimuth * 2)) * (1 - gathering);
      const depth = radius * 0.72 + fold * (cz > 0.65 ? 0.13 : 1)
        + 0.0035 * tension * THREE.MathUtils.smoothstep(Math.abs(cx), 0.36, 0.83);
      points.push(cx * (radius * 1.10 + fold), height, cz * depth);
      uv.push(col / around * 2, height * 2.5);
      const pinches = Math.sin(74 * height + 8 * cx + Math.sin(azimuth * 6)) * gathering;
      const underArm = Math.abs(cx) ** 4 * Math.exp(-(((height - 0.26) / 0.11) ** 2));
      tint.push(0.89 + fold * 22 + 0.105 * tension + 0.095 * pinches - 0.30 * underArm);
      pairs.push(1, 0);
      fractions.push(THREE.MathUtils.smoothstep(height, 0, 0.119));
    }
  }
  for (let row = 0; row < rows.length - 1; row++) {
    for (let col = 0; col < around; col++) {
      const offset = col % (around / 2) - around / 4;
      if (row >= bottom && row < top && offset >= -halfOpening && offset < halfOpening) continue;
      quad(bodyVertex(row, col), bodyVertex(row, col + 1), bodyVertex(row + 1, col), bodyVertex(row + 1, col + 1));
    }
  }

  for (const [sideIndex, arm] of arms.entries()) {
    const side = sideIndex === 0 ? -1 : 1;
    const middle = side === 1 ? around / 4 : 3 * around / 4;
    const front = middle - side * halfOpening;
    const back = middle + side * halfOpening;
    // Resolve exactly one shared, unbroken armhole. Start at the top, then cross the front toward the armpit.
    let rim: number[] = [];
    for (let i = 0; i < halfOpening; i++) rim.push(bodyVertex(top, middle - side * i));
    for (let row = top; row > bottom; row--) rim.push(bodyVertex(row, front));
    for (let i = 0; i < 2 * halfOpening; i++) rim.push(bodyVertex(bottom, front + side * i));
    for (let row = bottom; row < top; row++) rim.push(bodyVertex(row, back));
    for (let i = 0; i < halfOpening; i++) rim.push(bodyVertex(top, back - side * i));
    const armIndex = 2 + 2 * sideIndex;
    const cuff = practice ? 0.058 : 0.077;
    // Distance below shoulder, outer radius, front-back radius, slanted sleeve-head rise.
    const sections = [
      [0.042, 0.032, 0.084, 0.079], [0.060, 0.049, 0.083, 0.084],
      [0.078, 0.062, 0.08, 0.083], [0.100, 0.069, 0.078, 0.057],
      [0.142, 0.066, 0.075, 0.018], [0.175, 0.064, 0.072, 0.003],
      [0.207, 0.060, 0.068, 0], [0.228, 0.063, 0.069, 0],
      [0.243, 0.058, 0.067, 0], [0.258, 0.062, 0.069, 0],
      [0.277, 0.065, 0.074, 0], [0.294, 0.063, 0.071, 0],
      [0.316, 0.065, 0.073, 0], [0.331, 0.059, 0.069, 0],
      [0.349, 0.065, 0.073, 0], [0.392, 0.065, 0.076, 0],
      [0.445, cuff * 0.94, cuff * 1.20, 0], [0.483, cuff, cuff * 1.26, 0],
      [0.516, cuff, cuff * 1.19, 0], [0.538, cuff * 0.96, cuff * 1.15, 0],
      [0.550, cuff * 0.94, cuff * 1.12, 0], [0.549, cuff * 0.85, cuff * 1.02, 0],
      [0.526, cuff * 0.78, cuff * 0.91, 0], [0.509, 0.023, 0.035, 0],
    ];
    for (const [row, [distance, rx, rz, rise]] of sections.entries()) {
      const band: number[] = [];
      for (let col = 0; col < rim.length; col++) {
        const angle = Math.PI * 2 * col / rim.length;
        const c = Math.cos(angle), s = Math.sin(angle);
        const elbowFold = Math.exp(-(((distance - 0.28) / 0.093) ** 2));
        const fold = 1 + (0.035 + elbowFold * 0.065) * Math.cos(6 * angle + 8 * distance)
          + 0.021 * Math.cos(9 * angle - distance * 1.9);
        const down = distance - c * rise + Math.sin(angle * 3 + distance * 12) * (0.002 + elbowFold * 0.008);
        const x = arm.shoulder.position.x + side * (c * rx * fold - (row < 3 ? 0.012 * (3 - row) : 0));
        const z = s * rz * fold - 0.018 * THREE.MathUtils.smoothstep(distance, 0.24, 0.48);
        band.push(tint.length);
        points.push(x, arm.shoulder.position.y - down, z);
        uv.push(col / rim.length * 1.35, (0.55 - down) * 2.5);
        const border = row === 18 || row === 20 ? 1.23 : row === 19 ? 0.70 : 0.94;
        const wrinkle = Math.sin(down * 137 + 2.6 * Math.sin(angle * 3.0 - down * 15));
        tint.push((row > 20 ? 0.36 : border) * (fold + elbowFold * 0.18 * wrinkle - 0.12 * Math.max(0, -c)));
        if (distance < 0.18) {
          pairs.push(0, armIndex);
          fractions.push(THREE.MathUtils.smoothstep(distance, 0, 0.14));
        } else {
          pairs.push(armIndex, armIndex + 1);
          fractions.push(THREE.MathUtils.smoothstep(down, 0.216, 0.343));
        }
      }
      for (let i = 0; i < rim.length; i++) {
        const j = (i + 1) % rim.length;
        quad(rim[i], rim[j], band[i], band[j], side === -1);
      }
      rim = band;
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(tint, 1));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const mesh = new THREE.Mesh(geometry, fabric);
  setSkinInfluences(mesh, joints, new Uint16Array(pairs), new Float32Array(fractions));
  return mesh;
}

/** Two overlapping lower panels. Each side trails its own thigh, easing to a shared centre seam in back. */
export function makeRobeSkirt(pelvis: THREE.Group, left: THREE.Group, right: THREE.Group, fabric: THREE.MeshStandardMaterial): THREE.Mesh {
  const points: number[] = [];
  const uv: number[] = [];
  const tint: number[] = [];
  const pairs: number[] = [];
  const fractions: number[] = [];
  const indices: number[] = [];
  const across = 40;
  const rows = [0, 0.08, 0.17, 0.27, 0.38, 0.50, 0.62, 0.73, 0.85, 0.93, 0.96, 0.977, 0.993, 1];
  for (const side of [-1, 1]) {
    const start = tint.length;
    for (const [row, t] of rows.entries()) {
      for (let col = 0; col <= across; col++) {
        const u = col / across;
        const opening = side === 1 ? -0.18 + t * 0.25 : -0.075 + t * 0.29;
        const angle = THREE.MathUtils.lerp(opening, Math.PI + 0.05, u);
        const c = Math.cos(angle), s = Math.sin(angle);
        const fold = Math.sin(angle * 14.0 + t * 1.75) + 0.46 * Math.cos(angle * 23 - t * 1.4);
        const overlap = (side === 1 ? 0.007 : -0.006) * c ** 6;
        const fullness = 0.043 * t + 0.027 * t ** 2 + (0.0028 + t * 0.008) * fold;
        const border = 1 - THREE.MathUtils.smoothstep(u, 0.015, 0.070);
        const hem = THREE.MathUtils.smoothstep(t, 0.955, 0.98);
        const turn = 0.006 * border + 0.002 * hem;
        const x = side * s * (0.178 + fullness + turn);
        const y = 0.036 - t * (0.661 - 0.049 * c) + 0.005 * fold * t + 0.031 * border * t ** 4;
        const z = c * (0.145 + fullness + overlap + turn);
        points.push(x, y, z);
        uv.push(u * 1.7, 1.75 * (1 - t));
        tint.push((0.96 + 0.11 * fold) * (1 + 0.27 * border - 0.24 * hem));
        pairs.push(0, side === 1 ? 2 : 1);
        const mobility = 0.94 - 0.27 * s ** 2 - 0.85 * THREE.MathUtils.smoothstep(u, 0.77, 1);
        fractions.push(Math.max(0, mobility) * THREE.MathUtils.smoothstep(t, 0.04, 0.42));
        if (!row || !col) continue;
        const d = start + row * (across + 1) + col;
        const a = d - across - 2;
        // Wind both overlapping garment halves outwards.
        if (side === 1) indices.push(a, d - 1, a + 1, a + 1, d - 1, d);
        else indices.push(a, a + 1, d - 1, a + 1, d, d - 1);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(tint, 1));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const mesh = new THREE.Mesh(geometry, fabric);
  setSkinInfluences(mesh, [pelvis, left, right], new Uint16Array(pairs), new Float32Array(fractions));
  return mesh;
}

/** Retain the source hand's welded normals and UV islands when mirroring the wrist for the other side. */
export function makeFittedHand(side: Side, skin: THREE.MeshStandardMaterial, wrist: THREE.Group) {
  const base = new THREE.BufferGeometry();
  base.setAttribute('position', new THREE.Float32BufferAttribute(handData.positions, 3));
  base.setIndex(handData.indices);
  base.computeVertexNormals();
  const geometry = base.toNonIndexed();
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(handData.cornerUvs, 2));
  base.dispose();
  if (side === -1) {
    geometry.scale(-1, 1, 1);
    const index: number[] = [];
    for (let i = 0; i < handData.indices.length; i += 3) index.push(i, i + 2, i + 1);
    geometry.setIndex(index);
  }
  const palm = new THREE.Mesh(geometry, skin);
  // Finger bases and the thumb come from the same authored marker groups as the hand vertices.
  const joints = handData.knuckles.map(([x, y, z]) => {
    const joint = new THREE.Group();
    joint.position.set(x * side, y, z);
    wrist.add(joint);
    return joint;
  });
  const p = geometry.getAttribute('position');
  const pairs = new Uint16Array(p.count * 2);
  const fractions = new Float32Array(p.count);
  for (let i = 0; i < p.count; i++) {
    const welded = handData.indices[i];
    pairs[2 * i + 1] = handData.digits[welded] + 1;
    fractions[i] = handData.weights[welded];
  }
  setSkinInfluences(palm, [wrist, ...joints], pairs, fractions);
  return { palm, joints };
}
