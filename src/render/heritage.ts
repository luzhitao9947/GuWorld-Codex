// The Flower Wine Monk's chamber. All dimensions in metres; +Z faces the approach.
// Only the built relief changes, never the terrain, trigger radii, movement or story.
import * as THREE from 'three';
import { LANDMARKS, TRAILS, heightAt } from '../engine/terrain';
import { makeRockGeometry } from './rock';
import { wineBlindTip, wineFlagRows, wineInnerRings, wineRing, wineTerrain, type WinePoint as V3 } from './wineSite';
import { wineTissueMaterial } from './wineTissue';

const TAU = Math.PI * 2;
// Preserve the original lintel height. Extend the heel downhill, and lower the
// whole panel far enough to clear the lowest corner in its fully open pose.
export const WINE_DOOR = { width: 3.2, height: 4.55, depth: 0.54, restY: 1.88, travel: 4.65 } as const;

function triangles(vertices: number[], uv?: number[]): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv ?? new Float32Array(vertices.length / 3 * 2), 2));
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}

/**
 * Cut a blind, vaulted chamber into the mound instead of burying the shrine in a
 * solid boulder. One front-facing, watertight surface: outer skin, back, return,
 * inner back and the four reveals around the only opening. The lowest faces are
 * buried. Shared corner positions, per-facet normals and the old rock projection.
 */
export function wineVault(): THREE.BufferGeometry {
  const vertices: number[] = [];
  const face = (a: V3, b: V3, c: V3) => vertices.push(...a, ...b, ...c);
  const ridge: V3[] = [
    [-0.79, 4.39, 5.75], [-1.87, 5.88, 6.93], [-3.53, 6.87, 8.36],
    [-5.72, 7.27, 9.95], [-7.31, 7.63, 10.37], [-9.25, 7.06, 10.83],
    [-11.51, 7.66, 9.90], [-12.86, 6.43, 8.53], [-14.22, 4.88, 6.77],
    [-15.10, 3.35, 4.95], [-15.66, 1.73, 3.54],
  ];
  const outer = ridge.map((r, k) => wineRing(r, k, false));
  const inner = wineInnerRings;
  const join = (a: V3[], b: V3[]) => {
    for (let i = 0; i < a.length; ++i) {
      const j = (i + 1) % a.length;
      face(a[i], a[j], b[i]);
      face(a[j], b[j], b[i]);
    }
  };
  for (let i = 1; i < outer.length; ++i) join(outer[i - 1], outer[i]);
  for (let i = 1; i < inner.length; ++i) join(inner[i], inner[i - 1]);
  join(inner[0], outer[0]);
  const back = outer[outer.length - 1], end = inner[inner.length - 1];
  for (let i = 0; i < back.length; ++i) {
    const j = (i + 1) % back.length;
    face(back[i], back[j], [0.3, 1.65, -16]);
    face(end[j], end[i], wineBlindTip);
  }
  return triangles(vertices);
}

/** The last bend in the bamboo path and its extension toward the poem meet at
 * an angle. The two old crags now split along the bisector instead of across it. */
export function fissureOutcrops(mat: THREE.Material): THREE.Group {
  const { fissure: f, stoneDoor: door } = LANDMARKS;
  const jaw = new THREE.Group();
  jaw.position.set(f.x, heightAt(f.x, f.z), f.z);
  const outgoing = Math.atan2(door.x - f.x, door.z - f.z);
  const approach = TRAILS.find(t => t.id === 't_cave')?.points.at(-2);
  const incoming = approach ? Math.atan2(f.x - approach.x, f.z - approach.z) : outgoing;
  jaw.rotation.y = (incoming + outgoing) / 2 - Math.PI;
  for (const sign of [-1, 1]) {
    const geo = makeRockGeometry(3.3, 41 + sign, { facets: 11 });
    const p = geo.getAttribute('position');
    for (let j = 0; j < p.count; ++j) {
      const x = p.getX(j), y = p.getY(j), z = p.getZ(j) * 1.23;
      const face = 1.83 + Math.abs(z) * 0.35 + 0.11 * Math.sin(y * 3 + z);
      const rough = 4.86 + x * sign + y * sign * 0.17;
      // A softened cut leaves relief on both sides, with a narrower cleft at its crown.
      const wall = face + Math.log1p(Math.exp((rough - face) * 3.6)) / 3.6;
      p.setXYZ(j, sign * wall, y * (2.02 + sign * 0.25) + 1.78, z);
    }
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    const stone = new THREE.Mesh(geo, mat);
    stone.name = sign < 0 ? 'Fissure.West' : 'Fissure.East';
    stone.castShadow = stone.receiveShadow = true;
    jaw.add(stone);
  }
  return jaw;
}

/** Existing slope in door-local coordinates, not another walk surface. */
export const doorGround = wineTerrain;

/** Mortised old flags: staggered joints, worn corners. The previous flat threshold
 * hovered over the downhill edge of the path and went through a walker's shins. */
export function wineFlags(): THREE.BufferGeometry {
  const vertices: number[] = [], uv: number[] = [];
  const point = (x: number, z: number, rise: number): V3 => [x, doorGround(x, z) + rise, z];
  function face(...points: V3[]) {
    for (const p of points) {
      vertices.push(...p);
      uv.push(p[0] / 8, p[2] / 8);
    }
  }
  for (const row of wineFlagRows) for (const { mx, z, coords } of row) {
    const crown = point(mx, z, 0.0135);
    const rim = coords.map(([x, v]) => point(x, z + v, 0.012));
    const base = coords.map(([x, v]) => point(mx + (x - mx) * 1.018, z + v * 1.06, -0.05));
    for (let k = 0; k < rim.length; ++k) {
      const j = (k + 1) % rim.length;
      face(crown, rim[k], rim[j]);
      face(rim[k], base[k], rim[j]);
      face(rim[j], base[k], base[j]);
    }
  }
  return triangles(vertices, uv);
}

/** An eight-segment Earth Store Flower, separate from the inventory turntable.
 * One ribbed sepal is shared eight times. Derive it from its pose in the closed
 * bud, then rotate it back to its hinge so the existing opening curve still fits.
 * Shell, lining and bevel have separate tones instead of an all-over glow. */
export function winePetal(): THREE.BufferGeometry {
  const pos: number[] = [], tissue: number[] = [], index: number[] = [];
  const width = 8, length = 12, stride = width + 1;
  const count = stride * (length + 1);
  for (let side = 0; side < 2; ++side) {
    for (let i = 0; i <= length; ++i) {
      const t = i / length, lift = Math.sin(Math.PI * t);
      const spread = 0.043 + 0.461 * Math.pow(lift, 0.81) + 0.067 * Math.pow(1 - t, 4);
      // Author at the deepest breath. Leave a narrow seam inside each 45° sector;
      // all later poses lean outwards and can only widen it.
      const span = 0.12 + 0.25 * Math.pow(lift, 0.27) + 0.219 * (1 - THREE.MathUtils.smoothstep(t, 0, 0.13));
      for (let j = 0; j <= width; ++j) {
        const u = j * 2 / width - 1, edge = Math.abs(u), rib = Math.exp(-48 * u * u);
        const angle = span * u + 0.016 * Math.sin(2.1 * t);
        const radius = spread + lift * (0.028 * rib - edge * edge * 0.059) - side * (0.012 + 0.031 * lift);
        const y = 0.062 + 1.38 * t - edge * edge * 0.064 * lift;
        pos.push(radius * Math.sin(angle), y, radius * Math.cos(angle));
        tissue.push(u, t, side);
        if (i < length && j < width) {
          const a = side * count + i * stride + j, b = a + 1, c = a + stride, d = c + 1;
          if (side) index.push(a, c, b, b, c, d);
          else index.push(a, b, c, b, d, c);
        }
      }
    }
  }
  const bevel = (a: number, b: number) => index.push(b, a, a + count, b, a + count, b + count);
  for (let j = 0; j < width; ++j) {
    bevel(j, j + 1);
    bevel(length * stride + j + 1, length * stride + j);
  }
  for (let i = 0; i < length; ++i) {
    bevel((i + 1) * stride, i * stride);
    bevel(i * stride + width, (i + 1) * stride + width);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('wineTissue', new THREE.Float32BufferAttribute(tissue, 3));
  geo.setIndex(index);
  geo.rotateX(-0.30);
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

/** Dynamic group: leave the eight shared meshes out of the static merger. */
export function wineBud(): THREE.Group {
  const flowerPetals = new THREE.Group();
  flowerPetals.name = 'EarthStore.Bud';
  flowerPetals.position.y = 0.78;
  flowerPetals.visible = false;
  const petalMat = wineTissueMaterial();
  const petalGeo = winePetal();
  for (let i = 0; i < 8; i++) {
    const petal = new THREE.Mesh(petalGeo, petalMat);
    petal.name = 'EarthStore.Sepal';
    // Y is the radial hinge axis. XYZ would instead turn every tip the same way.
    petal.rotation.set(0.34, (i / 8) * Math.PI * 2, 0, 'YXZ');
    flowerPetals.add(petal);
  }
  const coreLight = new THREE.PointLight(0xffcb78, 2.2, 14, 1.6);
  coreLight.position.y = 1;
  flowerPetals.add(coreLight);
  return flowerPetals;
}

/** No gameplay gate here: closed gates still have no movement barrier. The
 * far side camera must not reveal the flower. Ease it in behind the descending
 * stone; keep the original respiration, turn and opening on claim. */
export function poseWineBud(
  bud: THREE.Group, dt: number, time: number, slide: number, open: boolean, claimed: boolean,
): void {
  const reveal = open ? THREE.MathUtils.smoothstep(slide, 0.02, 0.375) : 0;
  bud.visible = reveal > 0;
  bud.rotation.y += dt * 0.18;
  const lean = claimed ? 1.15 : 0.34 + Math.sin(time * 1.4) * 0.04;
  for (const petal of bud.children) {
    if (!(petal instanceof THREE.Mesh)) continue;
    petal.scale.setScalar(Math.max(0.001, reveal));
    petal.rotation.x = THREE.MathUtils.lerp(petal.rotation.x, lean, Math.min(1, dt * 3));
  }
}

type Carving = { stoneFloor: THREE.Material; bronze: THREE.Material; rockCave: THREE.Material };

/** Worn plinth, lip and inset lotus studs, using the site's existing shared materials. */
export function winePlinth(shrine: THREE.Group, mats: Carving): void {
  const course = (a: number, b: number, y: number, h: number, mat: THREE.Material) => {
    const part = new THREE.Mesh(new THREE.CylinderGeometry(a, b, h, 16), mat);
    part.name = 'Shrine.Drum';
    part.position.y = y;
    part.receiveShadow = true;
    shrine.add(part);
  };
  course(1.52, 1.84, -0.18, 0.99, mats.stoneFloor);
  course(1.29, 1.47, 0.39, 0.20, mats.stoneFloor);
  course(1.32, 1.36, 0.485, 0.055, mats.bronze);
  course(1.32, 1.43, 0.583, 0.19, mats.stoneFloor);
  course(0.38, 0.55, 0.734, 0.123, mats.bronze);
  course(0.26, 0.28, 0.803, 0.06, mats.bronze);
  for (let i = 0; i < 8; ++i) {
    const a = i * TAU / 8;
    const leaf = new THREE.Mesh(new THREE.OctahedronGeometry(1), mats.bronze);
    leaf.position.set(Math.sin(a) * 0.84, 0.672, Math.cos(a) * 0.84);
    leaf.rotation.y = a;
    leaf.scale.set(0.139, 0.04, 0.34);
    leaf.receiveShadow = true;
    leaf.name = 'Shrine.Inlay';
    shrine.add(leaf);
  }
}

/** Repeated eight-fold inlay and a fluted return on the lintel. Echo the shape
 * of the reliquary, not a quest marker; the text itself remains unchanged. */
export function wineDoorTrim(frame: THREE.Group, stone: THREE.Material, bronze: THREE.Material): void {
  function dress(geometry: THREE.BufferGeometry, material: THREE.Material, x: number, y: number, z: number) {
    const part = new THREE.Mesh(geometry, material);
    part.position.set(x, y, z);
    part.name = 'StoneDoor.Carving';
    part.castShadow = part.receiveShadow = true;
    frame.add(part);
    return part;
  }
  function course(w: number, h: number, d: number, x: number, y: number, z: number, mat = stone) {
    return dress(new THREE.BoxGeometry(w, h, d), mat, x, y, z);
  }
  for (const s of [-1, 1]) {
    course(1.21, 1.47, 1.48, 2.14 * s, -0.10, 0.04);
    course(1.11, 0.16, 1.37, 2.14 * s, 0.677, 0.04);
    course(1.086, 0.19, 1.365, 2.10 * s, 3.888, 0);
    course(1.23, 0.208, 1.46, 2.10 * s, 4.065, 0);
    course(0.64, 3.12, 0.10, s * 2.10, 2.273, 0.621);
    for (const off of [-0.16, 0.16]) {
      course(0.030, 2.61, 0.032, s * 2.10 + off, 2.28, 0.677, bronze);
    }
    course(2.08, 0.045, 0.043, 1.63 * s, 4.60, 0.66, bronze);
    course(0.068, 0.068, 0.072, 0.49 * s, 4.60, 0.665, bronze).rotation.z = Math.PI / 4;
  }
  course(6.07, 0.17, 1.61, 0, 5.129, 0);
  course(5.89, 0.103, 1.438, 0, 4.997, 0);
  dress(new THREE.TorusGeometry(0.342, 0.023, 6, 32), bronze, 0, 4.60, 0.672);
  for (let i = 0; i < 8; ++i) {
    const a = i * TAU / 8;
    const leaf = dress(new THREE.OctahedronGeometry(), bronze, 0.18 * Math.sin(a), 4.60 + 0.18 * Math.cos(a), 0.669);
    leaf.scale.set(0.045, 0.128, 0.042);
    leaf.rotation.z = -a;
  }
}

