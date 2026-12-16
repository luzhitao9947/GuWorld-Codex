/** Pure, versioned H01 relief coordinates. Only the Heritage renderer consumes them.
 * Positions are metre coordinates; +Z in this frame faces the mountain path.
 * These bounds describe visual space, never a walk barrier or interaction volume.
 */
import { LANDMARKS, heightAt } from '../engine/terrain';

const { fissure, stoneDoor } = LANDMARKS;
const azimuth = Math.atan2(fissure.x - stoneDoor.x, fissure.z - stoneDoor.z);
const cosine = Math.cos(azimuth), sine = Math.sin(azimuth);
const elevation = heightAt(stoneDoor.x, stoneDoor.z);
export type WinePoint = [number, number, number];
type Plan = [number, number];

function smooth(x: number, min: number, max: number): number {
  if (x <= min) return 0;
  if (x >= max) return 1;
  x = (x - min) / (max - min);
  return x * x * (3 - 2 * x);
}

export function wineTerrain(x: number, z: number): number {
  return heightAt(stoneDoor.x + x * cosine + z * sine, stoneDoor.z - x * sine + z * cosine) - elevation;
}

const side = [[1, -0.32], [1, 0.01], [1, 0.18], [0.98, 0.40], [0.94, 0.61],
  [0.87, 0.76], [0.73, 0.87], [0.56, 0.94], [0.31, 0.98]];
const section = [...side.map(([x, y]) => [-x, y]), [0, 1], ...[...side].reverse()];
const passage: WinePoint[] = [
  [-0.31, 1.56, 4.06], [-0.82, 1.68, 4.27], [-1.45, 2.36, 4.68],
  [-2.42, 3.27, 5.38], [-3.67, 3.55, 5.80], [-4.50, 3.31, 6.25],
  [-5.96, 4.13, 6.87], [-7.26, 4.58, 7.76], [-8.74, 4.23, 7.03],
  [-10.06, 4.86, 6.97], [-11.70, 4.34, 6.80], [-12.65, 3.72, 5.92],
  [-13.50, 2.63, 4.74], [-14.04, 1.64, 3.58],
];
export function wineRing([z, width, height]: WinePoint, row: number, inner: boolean): WinePoint[] {
  const noise = inner && row < 2 ? 0 : (inner ? 0.11 : 0.17);
  const drift = (inner ? 0.52 : 0.28) * smooth(-z, 1, 10.5);
  return section.map(([u, h], i) => {
    const rough = noise * (0.47 * Math.sin(i * 8.8 + row * 6.5)
      + 0.33 * Math.sin(i * 4.4 - row * 7.6) + 0.20 * Math.cos(i * 3.1 + row * 1.6));
    // Nearly vertical, dressed returns at the entrance; deeper in, harder-tooled rock.
    const x = row <= 1 && inner ? Math.max(-1, Math.min(1, u * 1.1)) : u;
    const y = row <= 1 && inner ? Math.min(1, h * 1.055) : h;
    return [drift + x * width * (1 + rough),
      y < 0 ? (inner ? -2.2 : -3.65) : y * height * (1 + rough * 0.74),
      z + rough * 0.9];
  });
}

export const wineInnerRings: WinePoint[][] = passage.map((r, k) => wineRing(r, k, true));
export const wineBlindTip: WinePoint = [0.55, 1.31, -14.39];

type Flag = { mx: number; z: number; coords: Plan[] };
export const wineFlagRows: Flag[][] = Array.from({ length: 36 }, (_, i) => {
  const z = 10.98 - i * 0.55;
  const center = 0.45 * smooth(-z, 0.1, 9);
  const reach = 1.49 - 0.73 * smooth(z, 2.8, 11)
    + 0.12 * Math.sin(i * 3.64);
  const seam = 0.29 * Math.sin(i * 7.9);
  const row: Flag[] = [];
  for (const sign of [-1, 1]) {
    if (z > 6.5 && i % 4 === (sign === -1 ? 1 : 3)) continue;
    const l = center + (sign > 0 ? seam : -reach) + 0.017;
    const r = center + (sign > 0 ? reach : seam) - 0.017;
    const cut = 0.056 + 0.024 * Math.sin(i * 2.71 + sign);
    const mx = (l + r) / 2;
    const coords: Plan[] = [[l, -0.25 + cut], [l, 0.25 - cut], [l + cut, 0.25], [mx, 0.25],
      [r - cut, 0.25], [r, 0.25 - cut], [r, -0.25 + cut], [r - cut, -0.25], [mx, -0.25], [l + cut, -0.25]];
    row.push({ mx, z, coords });
  }
  return row;
});

// Keep the exact Float32 perimeter that the GPU receives, not a corridor rectangle.
const flagOutline: Plan[][][] = wineFlagRows.map(row => row.map(
  ({ coords, z }) => coords.map(([x, d]) => [Math.fround(x), Math.fround(z + d)])));
function onFlag(x: number, z: number): boolean {
  const i = Math.round((10.98 - z) / 0.55);
  if (Math.abs(x) > 2.1 || i < 0 || i >= flagOutline.length) return false;
  if (Math.abs(z - (10.98 - i * 0.55)) > 0.250001) return false;
  return flagOutline[i].some(outline => outline.every(([ax, az], j) => {
    const [bx, bz] = outline[(j + 1) % outline.length];
    return (bx - ax) * (z - az) <= (bz - az) * (x - ax) + 1e-10;
  }));
}

type Wall = {
  a: WinePoint; b: WinePoint; c: WinePoint; area: number;
  minY: number; maxY: number;
};
const slabs = new Map<number, Wall[]>();
const f32 = ([x, y, z]: WinePoint): WinePoint => [Math.fround(x), Math.fround(y), Math.fround(z)];
const yzEdge = (a: WinePoint, b: WinePoint, y: number, z: number): number =>
  (b[1] - a[1]) * (z - a[2]) - (b[2] - a[2]) * (y - a[1]);
const firstEdge = (a: WinePoint, b: WinePoint, h: number): boolean =>
  h > 0 || (h === 0 && (b[1] > a[1] || (b[1] === a[1] && b[2] < a[2])));

function wall(a0: WinePoint, b0: WinePoint, c0: WinePoint): void {
  const a = f32(a0);
  let b = f32(b0), c = f32(c0);
  let area = yzEdge(a, b, c[1], c[2]);
  if (Math.abs(area) < 1e-12) return;
  if (area < 0) {
    [b, c] = [c, b];
    area = -area;
  }
  const face = { a, b, c, area, minY: Math.min(a[1], b[1], c[1]), maxY: Math.max(a[1], b[1], c[1]) };
  const low = Math.floor(2 * Math.min(a[2], b[2], c[2]));
  const high = Math.floor(2 * Math.max(a[2], b[2], c[2]));
  for (let k = low; k <= high; k++) {
    let strip = slabs.get(k);
    if (!strip) slabs.set(k, strip = []);
    strip.push(face);
  }
}

for (let i = 1; i < wineInnerRings.length; i++) {
  const a = wineInnerRings[i], b = wineInnerRings[i - 1];
  for (let j = 0; j < a.length; j++) {
    const k = (j + 1) % a.length;
    wall(a[j], a[k], b[j]);
    wall(a[k], b[k], b[j]);
  }
}
const end = wineInnerRings[wineInnerRings.length - 1];
for (let j = 0; j < end.length; j++) wall(end[(j + 1) % end.length], end[j], wineBlindTip);
// The front reveal is a planar opening normal to Z; a +X parity ray is parallel.
// Strictly exclude that opening plane so exterior and aperture-edge foliage survive.
const mouthZ = Math.fround(wineInnerRings[0][0][2]);
const backZ = Math.fround(wineBlindTip[2]);

function inVault(x: number, y: number, z: number): boolean {
  if (!(z < mouthZ && z > backZ && Math.abs(x) < 5.8 && y > -2.201 && y < 8.4)) return false;
  const side = slabs.get(Math.floor(z * 2));
  if (!side) return false;
  let hits = 0;
  for (const { a, b, c, area, minY, maxY } of side) {
    if (y < minY || y > maxY) continue;
    const wC = yzEdge(a, b, y, z);
    if (!firstEdge(a, b, wC)) continue;
    const wA = yzEdge(b, c, y, z);
    if (!firstEdge(b, c, wA)) continue;
    const wB = yzEdge(c, a, y, z);
    if (!firstEdge(c, a, wB)) continue;
    const ahead = (wA * a[0] + wB * b[0] + wC * c[0]) / area - x;
    if (Math.abs(ahead) < 1e-6) return false;
    if (ahead > 0) hits++;
  }
  return (hits & 1) !== 0;
}

export function wineVaultContains(x: number, y: number, z: number): boolean {
  const dx = x - stoneDoor.x, dz = z - stoneDoor.z;
  if (Math.abs(dx) > 17 || Math.abs(dz) > 17) return false;
  return inVault(dx * cosine - dz * sine, y - elevation, dx * sine + dz * cosine);
}

/** y is the actual ground anchor height, not a camera or plant-tip height.
 * Sample slightly above it to avoid clearing vegetation under the buried base. */
export function suppressWineGround(x: number, y: number, z: number): boolean {
  const dx = x - stoneDoor.x, dz = z - stoneDoor.z;
  if (Math.abs(dx) > 17 || Math.abs(dz) > 17) return false;
  const u = dx * cosine - dz * sine, v = dx * sine + dz * cosine;
  return inVault(u, y - elevation + 0.04, v) || onFlag(u, v);
}

/** Fill only presentation order. Never write the particle buffer or advance RNG. */
export function wineOutdoorLeaves(positions: Float32Array, indices: Uint16Array): number {
  let count = 0;
  for (let i = 0, p = 0; p + 2 < positions.length; i++, p += 3) {
    if (wineVaultContains(positions[p], positions[p + 1], positions[p + 2])) continue;
    indices[count++] = i;
  }
  return count;
}
