// A reversible art pass for the original two-post shelter. Open on all sides:
// neither the hut nor the hearth adds a collision, interaction or light source.
import * as THREE from 'three';
import { heightAt, LANDMARKS } from '../engine/terrain';
import { makeRockGeometry } from './rock';
import { hearthZ } from './hunterTrail';

type Finish = THREE.MeshStandardMaterial;
type Stock = Record<'darkWood' | 'bambooWall' | 'redCloth' | 'rockCave', Finish>;
type Point = [number, number, number];

const ridgeZ = -1.2;
const ridgeH = 3.72;
const width = 2.36; // half span
const lift = (x: number) => 0.105 * (x / width) ** 2 + x * 0.015;
const crown = (x: number, z: number) =>
  ridgeH + lift(x) - (z >= ridgeZ ? 0.344 * (z - ridgeZ) : 0.49 * (ridgeZ - z));

/** Shingled courses of woven split bamboo. Unbroken UVs measured along the slope;
 *  the backing, the sawn lip and the slight wave at each selvage are real faces. */
function course(row: number, z0: number, z1: number, rise: number): THREE.BufferGeometry {
  const pos: number[] = [], uv: number[] = [], index: number[] = [];
  const edge = (x: number, z: number, underside = 0): Point => [x, crown(x, z) + rise - underside * 0.052, z];
  const quad = (a: Point, b: Point, c: Point, d: Point, face: 'mat' | 'lip' | 'end' = 'mat') => {
    const i = pos.length / 3;
    for (const p of [a, b, c, d]) {
      pos.push(...p);
      uv.push(((face === 'end' ? p[2] : p[0]) + 2.35) / 5.2 + row * 0.045,
        0.13 + (face === 'mat' ? -p[2] * 1.06 : p[1]) / 3.64);
    }
    index.push(i, i + 1, i + 2, i, i + 2, i + 3);
  };
  const count = 18;
  const corners = (i: number) => {
    const x = (2 * i / count - 1) * (width + Math.sin(row * 4 + i) * 0.028);
    const wave = Math.sin(i * 19.8 + row * 3.6) * 0.021 + Math.sin(i * 2.63) * 0.017;
    const end = z1 + (row === 3 ? wave * 1.8 : wave);
    return [edge(x, z0), edge(x, end), edge(x, z0, 1), edge(x, end, 1)];
  };
  let [l, f, u, b] = corners(0);
  quad(l, u, b, f, 'end');
  for (let i = 1; i <= count; i++) {
    const [r, e, v, g] = corners(i);
    quad(l, f, e, r);
    quad(u, v, g, b);
    quad(f, b, g, e, 'lip');
    quad(l, r, v, u, 'lip');
    [l, f, u, b] = [r, e, v, g];
  }
  quad(l, f, b, u, 'end');
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(index);
  geo.computeVertexNormals();
  return geo;
}

export function dressHunterCamp(g: THREE.Group, stock: Stock): number {
  const { darkWood: timber, bambooWall: reed, redCloth: dye } = stock;
  const home = LANDMARKS.hunterCamp;
  const ground = (x: number, z: number) => heightAt(home.x + x, home.z + z) - g.position.y;
  const add = (name: string, geo: THREE.BufferGeometry, finish: Finish, cast = true) => {
    const mesh = new THREE.Mesh(geo, finish);
    mesh.name = 'Hunter.' + name;
    mesh.castShadow = cast;
    mesh.receiveShadow = true;
    g.add(mesh);
    return mesh;
  };

  const up = new THREE.Vector3(0, 1, 0);
  function stave(name: string, a: Point, b: Point, r: number, finish: Finish, end = r, sides = 7) {
    const axis = new THREE.Vector3(...b).sub(new THREE.Vector3(...a));
    const length = axis.length();
    const geo = new THREE.CylinderGeometry(end, r, length, sides);
    const uv = geo.getAttribute('uv');
    // Dark planks run horizontally in the source map. Follow one board along
    // the pole instead of tiling a whole wall around its circumference.
    for (let i = 0; i < uv.count; ++i) {
      const u = uv.getX(i), v = uv.getY(i);
      if (finish === timber) uv.setXY(i, v * length * 0.21 + a[0] * 0.3, 0.011 + u * 0.035);
      else uv.setXY(i, 0.13 + u * r * 0.78, 0.39 + v * length * 0.24);
    }
    const mesh = add(name, geo, finish);
    mesh.position.set(...a).addScaledVector(axis, 0.5);
    mesh.quaternion.setFromUnitVectors(up, axis.normalize());
    return mesh;
  }

  // Two original uphill sockets. Corbels brace the cantilever; no new posts on the approach.
  for (const x of [-1.8, 1.8]) {
    const y = ground(x, ridgeZ);
    // Splay above the original sockets to keep the shoulder-height sightline
    // along the fire's east side clear when the player turns back downhill.
    const at = (h: number): Point => [x + Math.sign(x) * 0.079 * (h - y), h, ridgeZ];
    const beamX = at(ridgeH)[0];
    stave('upright', at(y - 0.13), at(ridgeH + 0.20), 0.119, timber, 0.087, 9);
    stave('knee', at(y + 2.32), [beamX, 3.03 + lift(beamX), 0.66], 0.062, timber, 0.054);
    stave('knee', at(y + 2.48), [x * 0.57, ridgeH - 0.19, ridgeZ], 0.066, timber);
    for (const h of [y + 0.24, y + 2.35, ridgeH - 0.19]) {
      stave('binding', at(h - 0.055), at(h + 0.055), h < 1 ? 0.128 : 0.114, reed);
    }
  }
  stave('ridge', [-2.57, ridgeH - 0.145, ridgeZ], [2.51, ridgeH - 0.145, ridgeZ], 0.098, timber);
  for (const z of [-2.01, 1.05]) {
    const p = (x: number): Point => [x, crown(x, z) - (z > 0 ? 0.187 : 0.04), z];
    stave('purlin', p(-2.47), p(0), 0.078, timber);
    stave('purlin', p(0), p(2.44), 0.078, timber);
  }
  for (const x of [-2.07, -1.38, -0.71, 0, 0.69, 1.37, 2.07]) {
    const under = (z: number): Point => [x, crown(x, z) + 0.064 - 0.060 * Math.max(0, z - ridgeZ), z];
    stave('rafter', under(-2.28), under(ridgeZ), 0.056, timber);
    stave('rafter', under(ridgeZ), under(1.44 + 0.05 * Math.sin(x * 5)), 0.057, timber);
  }

  const rows = [[0.62, 1.29], [-0.01, 0.73], [-0.66, 0.10], [ridgeZ, -0.53]];
  for (let i = 0; i < rows.length; i++) {
    const [start, end] = rows[i];
    add('mat', course(3 - i, start, end, i * 0.061), reed);
  }
  add('mat', course(4, -2.19, ridgeZ, 0.161), reed);
  // The high points of the tied roof, seen from the junction between the east culms.
  for (const x of [-2.18, -1.02, 0.18, 1.45, 2.15]) {
    const over = (z: number): Point => [x, crown(x, z) + 0.208 - 0.075 * Math.max(0, z - ridgeZ), z];
    stave('batten', over(-2.22), over(ridgeZ), 0.032, timber, 0.042);
    stave('batten', over(ridgeZ), over(1.39), 0.042, timber, 0.034);
  }
  for (const side of [-1, 1]) {
    const crest = (x: number): Point => [x, crown(x, ridgeZ) + 0.205, ridgeZ];
    stave('cap', crest(0), crest(2.48 * side), 0.082, timber);
    const x = 1.8 * side;
    // Two dyed ties rather than a lit sign or an interaction marker. Uneven tails
    // and a short rolled screen break up the silhouette without closing the shelter.
    stave('tie', [x - 0.074, 2.81, 1.05], [x + 0.074, 2.81, 1.05], 0.106, dye);
    const tip: Point = [x + 0.055 * side, side > 0 ? 2.37 : 2.45, 1.15];
    stave('tail', [x, 2.83, 1.10], tip, 0.058, dye, 0.043, 5).scale.z = 0.44;
  }
  stave('roll', [-2.23, 2.64, 0.90], [-1.04, 2.61, 0.90], 0.128, reed, 0.116, 12);
  for (const x of [-2.00, -1.16]) {
    const y = x < -1.5 ? 2.635 : 2.614;
    stave('strap', [x - 0.028, y, 0.90], [x + 0.028, y, 0.90], 0.136, timber, 0.136, 10);
    stave('sling', [x, y, 0.90], [x, 2.86, 1.05], 0.024, timber);
  }

  // Each fieldstone follows its own patch of hillside. The fire uses the same
  // horizontal centre as its emitter, instead of hovering at the foot of a level hut.
  const beds = [0.68, 0.66, 0.71, 0.64, 0.69, 0.63, 0.66, 0.71, 0.67, 0.70, 0.65];
  for (let i = 0; i < beds.length; ++i) {
    const a = (Math.PI * 2 * i) / beds.length + Math.cos(i * 2.2) * 0.044;
    const x = Math.cos(a) * beds[i], z = hearthZ + Math.sin(a) * beds[i];
    const stone = add('fieldstone', makeRockGeometry(1, 761 + i, { detail: 1, facets: 8, rough: 0.08 }), stock.rockCave);
    stone.position.set(x, ground(x, z) + 0.048, z);
    stone.scale.set(0.176 + 0.025 * Math.sin(i * 3.3), 0.148 + 0.042 * Math.sin(i * 1.17), 0.253 + 0.032 * Math.cos(i * 2));
    stone.rotation.set(0.15 * Math.sin(i), -a, 0.12 * Math.cos(i));
  }
  const bed = ground(0, hearthZ);
  for (const a of [0.25, 1.18, 2.24, 3.47, 4.0, 5.41]) {
    const x = 0.53 * Math.cos(a), z = hearthZ + 0.53 * Math.sin(a);
    stave('firewood', [x, ground(x, z) + 0.035, z],
      [-x * 0.2, bed + 0.19 + Math.sin(a * 3) * 0.051, hearthZ + 0.05 * Math.cos(a)], 0.073, timber, 0.049);
  }
  return bed;
}
