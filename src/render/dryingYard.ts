// Qingmao's threshing floor. Geometry and vegetation use *the same* local
// rectangles. The beds are flush walk-over bamboo mats, not platforms.
import * as T from 'three';
import { LANDMARKS, heightAt } from '../engine/terrain';
import type { Mats } from './architecture';
import { member } from './settlementRoof';

const site = LANDMARKS.villageSquare;
/** Local yard offsets. The landmark and its NPC/quest targets stay in the centre. */
export const villageWell = { x: 6.1, z: 2.8, footingRadius: 1.246 } as const;
export const sunMats = [
  { x: 4.6, z: -1.85, yaw: 0.12, width: 3.52, depth: 4.38, crop: 'rice' },
  { x: -4.7, z: 4.36, yaw: -0.19, width: 3.82, depth: 3.62, crop: 'rice' },
  { x: 0.82, z: 6.92, yaw: 0.19, width: 3.37, depth: 2.65, crop: 'leaf' },
].map(bed => ({ ...bed, c: Math.cos(bed.yaw), s: Math.sin(bed.yaw) }));

/** Test the tuft's world-space root, never a neighbouring splat sample. */
export function underSunMat(x: number, z: number): boolean {
  const dx = x - site.x, dz = z - site.z;
  if (Math.abs(dx) > 8 || Math.abs(dz) > 9) return false;
  for (const m of sunMats) {
    const ax = dx - m.x, az = dz - m.z;
    if (Math.abs(ax * m.c - az * m.s) <= m.width / 2 && Math.abs(ax * m.s + az * m.c) <= m.depth / 2) return true;
  }
  return false;
}

function spread(bed: T.Group, w: number, d: number, crop: string, mat: T.MeshStandardMaterial) {
  const points: number[] = [], uvs: number[] = [], faces: number[] = [];
  const add = (x: number, y: number, z: number) => {
    points.push(x, y, z);
    uvs.push(x, z);
  };
  if (crop === 'rice') {
    // Seven shallow rake passes. Offsetting both ends keeps the strokes
    // continuous at grazing angles without turning the bed into stairs.
    const rows = 7, span = (d - 0.37) / rows;
    for (let row = 0; row < rows; row++) {
      const back = -d / 2 + 0.18 + row * span;
      const left = -w * 0.5 + 0.25 + 0.1 * Math.sin(row * 5.1);
      const right = w * 0.5 - 0.26 + 0.11 * Math.cos(row * 1.89);
      for (let j = 0; j <= 12; j++) {
        const f = j / 12, x = T.MathUtils.lerp(left, right, f);
        const z = back + 0.045 * Math.sin(f * 7.6) + 0.073 * (f - 0.5);
        const i = points.length / 3;
        add(x, 0.011, z);
        add(x, 0.01 + 0.015 * Math.pow(Math.sin(f * Math.PI), 0.3), z + 0.51 * span);
        add(x, 0.011, z + 0.954 * span);
        if (j) faces.push(i - 3, i - 2, i, i, i - 2, i + 1, i - 2, i - 1, i + 1, i + 1, i - 1, i + 2);
      }
    }
  } else {
    // Bamboo leaves in small drying fans, tied ends facing the centre.
    for (let n = 0; n < 12; n++) for (let k = -3; k <= 3; k++) {
      const x = (n % 4 - 1.5) * 0.76 + 0.025 * Math.cos(n);
      const z = (Math.floor(n / 4) - 1) * 0.74 + 0.16;
      const angle = k * 0.19 + 0.11 * Math.sin(n * 2);
      const dx = Math.sin(angle), dz = -Math.cos(angle);
      const len = 0.44 + 0.09 * Math.sin(k * 3.8 + n);
      const i = points.length / 3;
      add(x, 0.012, z);
      add(x + dx * len * 0.52 - dz * 0.046, 0.017, z + dz * len * 0.52 + dx * 0.046);
      add(x + dx * len, 0.012, z + dz * len);
      add(x + dx * len * 0.56 + dz * 0.045, 0.024, z + dz * len * 0.56 - dx * 0.045);
      faces.push(i, i + 1, i + 2, i, i + 2, i + 3);
    }
  }
  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.Float32BufferAttribute(points, 3));
  geo.setAttribute('uv', new T.Float32BufferAttribute(uvs, 2));
  geo.setIndex(faces);
  geo.computeVertexNormals();
  const top = new T.Mesh(geo, mat);
  top.receiveShadow = true;
  bed.add(top);
}

function well(yard: T.Group, m: Mats) {
  const { x, z, footingRadius } = villageWell;
  const localY = heightAt(site.x + x, site.z + z) - heightAt(site.x, site.z);
  const place = (...stones: T.Mesh[]) => {
    for (const stone of stones) stone.position.add(new T.Vector3(x, localY, z));
    yard.add(...stones);
  };
  // Keep the original aperture, upper wall and crown. Two shallow rows key
  // the wall into the existing flat ground, all in the original body mesh.
  // No separate platform or collider; this remains a decorative well.
  const radius = [1.035, 1.145, 1.199, footingRadius];
  const elev = [0.731, 0.046, 0.041, -0.023];
  const stonework = new T.CylinderGeometry(radius[0], radius[3], 0.726, 12, 3, true);
  const wall = stonework.getAttribute('position');
  const uv = stonework.getAttribute('uv');
  for (let i = 0; i < wall.count; i++) {
    const row = Math.floor(i / 13);
    const scale = radius[row] / T.MathUtils.lerp(radius[0], radius[3], row / 3);
    wall.setXYZ(i, wall.getX(i) * scale, elev[row], wall.getZ(i) * scale);
    uv.setY(i, (elev[row] - elev[3]) / (elev[0] - elev[3]));
  }
  stonework.computeVertexNormals();
  const body = new T.Mesh(stonework, m.stoneWall);
  body.castShadow = body.receiveShadow = true;
  const lining = new T.CylinderGeometry(0.703, 0.64, 0.73, 12, 1, true);
  const idx = lining.getIndex()!;
  for (let i = 0; i < idx.count; i += 3) {
    const j = idx.getX(i);
    idx.setX(i, idx.getX(i + 1));
    idx.setX(i + 1, j);
  }
  lining.computeVertexNormals();
  const inside = new T.Mesh(lining, m.stoneWall);
  inside.position.y = 0.37;
  inside.receiveShadow = true;
  const shadow = new T.Mesh(new T.CircleGeometry(0.681, 12), m.iron);
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.26;
  shadow.receiveShadow = true;
  const mortar = new T.Mesh(new T.RingGeometry(0.701, 1.034, 12), m.stoneWall);
  mortar.rotation.x = -Math.PI / 2;
  mortar.position.y = 0.732;
  mortar.receiveShadow = true;
  place(body, inside, shadow, mortar);
  const angle = Math.PI / 6;
  // The inner and outer wall vertices share the same azimuths as the rim.
  for (let n = 0; n < 12; n++) {
    const rim = new T.BoxGeometry(1, 0.222, 1);
    const p = rim.getAttribute('position');
    for (let i = 0; i < p.count; i++) {
      const radius = p.getZ(i) > 0 ? 1.047 : 0.698;
      p.setX(i, Math.sign(p.getX(i)) * (radius * Math.sin(angle / 2) - 0.005));
      p.setZ(i, radius * Math.cos(angle / 2));
    }
    rim.computeVertexNormals();
    const stone = new T.Mesh(rim, n % 4 ? m.stoneWall : m.stoneFloor);
    stone.rotation.y = (n + 0.5) * angle;
    stone.position.y = 0.842 - 0.003 * (n % 3);
    stone.castShadow = stone.receiveShadow = true;
    place(stone);
  }
}

export function dryingYard(m: Mats, straw: T.MeshStandardMaterial) {
  const yard = new T.Group();
  yard.position.set(site.x, heightAt(site.x, site.z), site.z);
  well(yard, m);
  for (const a of sunMats) {
    const bed = new T.Group();
    bed.position.set(a.x, 0, a.z);
    bed.rotation.y = a.yaw;
    member(bed, m.bambooWall, a.width, 0.012, a.depth, 0, 0.002, 0);
    for (const s of [-1, 1]) {
      member(bed, m.darkWood, 0.045, 0.017, a.depth, s * (a.width / 2 - 0.023), 0.006, 0);
      member(bed, m.darkWood, a.width - 0.094, 0.017, 0.045, 0, 0.006, s * (a.depth / 2 - 0.023));
    }
    spread(bed, a.width, a.depth, a.crop, a.crop === 'rice' ? straw : m.mossWood);
    yard.add(bed);
  }
  return yard;
}
