// Gu Yue south gate, in metres. Cut one indexed surface per existing material
// slot; adding a mesh per stone/beam would also change the random phases of the
// banners, the two sentries and all the characters made after the gate.
import * as T from 'three';
import type { Mats } from './architecture';

type P = T.Vector3;
const point = (x: number, y: number, z: number) => new T.Vector3(x, y, z);
const { lerp } = T.MathUtils;
type Swatch = [number, number, number, number];

// A swatch is a rectangle in the source scan, top-left origin. All four PBR
// maps share it. The stones are cut from the interiors of cool grey cobbles,
// never a tiny repeated photo of a path wrapping around the whole tower.
const granite: Swatch[] = [
  [504, 38, 87, 62], [808, 43, 73, 53], [920, 49, 63, 50],
  [583, 247, 65, 42], [814, 351, 66, 48], [227, 451, 89, 52],
  [440, 445, 62, 52], [194, 352, 80, 48], [732, 576, 82, 42],
  [62, 759, 66, 38], [728, 868, 72, 30], [847, 863, 63, 38],
];

class Cuts {
  private positions: number[] = [];
  private uv: number[] = [];
  private index: number[] = [];
  private grain = 0;
  // 0: outside (+Z), 1: east, 2: inside (-Z), 3: west
  side = 0;
  constructor(private material: T.MeshStandardMaterial, seed = 0) {
    this.grain = seed;
  }
  face(a: P, b: P, c: P, d: P, scan?: Swatch, left = 0, right = 0) {
    const n = this.positions.length / 3;
    const w = a.distanceTo(b), h = a.distanceTo(d);
    const repeat = this.material.map?.repeat;
    const phase = this.grain++;
    const pointed = c.distanceToSquared(d) < 1e-12;
    // U follows seasoned cedar fibres. A handrail is cut within one board,
    // not across seven black seams. End cuts are at the same physical scale.
    const along = Math.max(w, h), across = Math.min(w, h);
    const s = scan ?? [phase * 243 % 1009, 34 + 127 * (phase % 7) + (phase * 7 % 11),
      along * 336, Math.min(104, across * 350)];
    const rx = (repeat?.x ?? 1) * 1024, ry = (repeat?.y ?? 1) * 1024;
    const u = s[0] / rx, t = u + s[2] / rx;
    const v = (1024 - s[1]) / ry, r = v - s[3] / ry;
    if (pointed) this.uv.push(u, r, t, r, u + left / rx, v);
    else if (scan || w >= h) this.uv.push(u, r, t, r, t - right / rx, v, u + left / rx, v);
    else this.uv.push(u, v, u, r, t, r, t, v);
    for (const q of (pointed ? [a, b, c] : [a, b, c, d])) {
      const { x, y, z } = q;
      if (this.side === 0) this.positions.push(x, y, z);
      if (this.side === 1) this.positions.push(z, y, -x);
      if (this.side === 2) this.positions.push(-x, y, -z);
      if (this.side === 3) this.positions.push(-z, y, x);
    }
    this.index.push(n, n + 1, n + 2);
    if (!pointed) this.index.push(n, n + 2, n + 3);
  }
  beam(x: number, y: number, z: number, w: number, h: number, depth: number, tilt = 0, scan?: Swatch) {
    const u = Math.cos(tilt), v = Math.sin(tilt);
    const p = (s: number, t: number, e: number) =>
      point(x + (s * w * u - t * h * v) / 2, y + (s * w * v + t * h * u) / 2, z + e * depth / 2);
    for (const k of [-1, 1]) {
      this.face(p(-k, -1, k), p(k, -1, k), p(k, 1, k), p(-k, 1, k), scan);
      this.face(p(k, -1, k), p(k, -1, -k), p(k, 1, -k), p(k, 1, k), scan);
      this.face(p(-1, k, k), p(1, k, k), p(1, k, -k), p(-1, k, -k), scan);
    }
  }
  turned(profile: number[][], count: number, x = 0, z = 0, tilt = 0) {
    const at = (i: number, [y, radius]: number[]) => {
      const a = i * 2 * Math.PI / count;
      const q = point(Math.sin(a) * radius, y, Math.cos(a) * radius);
      q.applyAxisAngle(point(1, 0, 0), tilt);
      return q.add(point(x, 0, z));
    };
    for (let j = 1; j < profile.length; ++j) for (let i = 0; i < count; ++i) {
      const lo = profile[j - 1], hi = profile[j];
      this.face(at(i, lo), at(i + 1, lo), at(i + 1, hi), at(i, hi));
    }
  }
  finish() {
    const result = new T.BufferGeometry();
    result.setAttribute('position', new T.Float32BufferAttribute(this.positions, 3));
    result.setAttribute('uv', new T.Float32BufferAttribute(this.uv, 2));
    result.setIndex(this.index);
    result.computeVertexNormals();
    return result;
  }
}

/** A battered dry joint, not grout drawn over a cube. The two arrises of
 * each course share their back edge. Slightly battered faces take light on
 * the sky-facing chamfer; the deeper bottom joints stay quiet. */
export function gateFoot(stone: Mats['stoneWall'], hand: number) {
  const cut = new Cuts(stone);
  // Y, half-span at shoulder; always inside the 1.90 m collision envelope.
  const levels = [[-0.23, 1.860], [0.30, 1.856], [0.49, 1.850], [0.92, 1.817],
    [1.39, 1.79], [1.80, 1.768], [2.25, 1.747], [2.65, 1.729],
    [3.11, 1.704], [3.34, 1.713], [3.44, 1.794], [3.70, 1.807]];
  const joints = [[-0.51, 0.093, 0.62], [-0.18, 0.39], [-0.63, -0.081, 0.54],
    [-0.31, 0.32], [-0.58, -0.03, 0.58], [-0.22, 0.36]];
  for (let side = 0; side < 4; ++side) {
    cut.side = side;
    for (let j = 1; j < levels.length; ++j) {
      const [y, width] = levels[j - 1], [top, span] = levels[j];
      const chain = [-1, ...joints[(j + 2 * side + (hand > 0 ? 2 : 0)) % joints.length], 1];
      const bevel = 0.072;
      const stoneAt = (i: number) => granite[(j * 7 + side * 5 + i * 4 + 3 * (hand + 1)) % granite.length];
      for (let i = 1; i < chain.length; ++i) {
        const l = chain[i - 1], r = chain[i];
        const seed = side * 67 + j * 11 + i * 5 + hand;
        const lift = 0.019 + seed % 6 * 0.003;
        const edge = Math.min(0.018 + seed % 11 * 0.0014, (top - y) * 0.22);
        const corners = (offset: number) => {
          const relief = offset > 0 ? lift : 0;
          const a = width - bevel, b = span - bevel;
          return [point(l * a + offset, y + offset, width + relief),
            point(r * a - offset, y + offset, width + relief),
            point(r * b - offset, top - offset, span + relief),
            point(l * b + offset, top - offset, span + relief)];
        };
        const rim = corners(0), face = corners(edge);
        const swatch = stoneAt(i);
        cut.face(face[0], face[1], face[2], face[3], swatch);
        for (let k = 0; k < 4; ++k) {
          const next = (k + 1) % 4;
          const [px, py, w, h] = swatch;
          cut.face(rim[k], rim[next], face[next], face[k],
            [px, py + (k === 2 ? 0 : h - 6), k % 2 ? w * 0.55 : w, 6]);
        }
      }
      cut.face(point(width - bevel, y, width), point(width, y, width - bevel),
        point(span, top, span - bevel), point(span - bevel, top, span), stoneAt(0));
    }
  }
  // The sill below closes the seat of the watch room.
  return cut.finish().translate(0, -1.75, 0);
}

/** Hand-cut watching bays: an outward-deep sill and the shutter stops
 * separate the dim void of the gallery from the sunlit lower wall. */
export function gateLodge(wood: Mats['darkWood'], hand: number) {
  const a = new Cuts(wood, hand > 0 ? 12 : 38);
  a.beam(0, 3.746, 0, 3.712, 0.152, 3.712);
  a.beam(0, 5.903, 0, 3.704, 0.152, 3.704);
  for (const side of [0, 1, 2, 3]) {
    a.side = side;
    const returnWall = side === 1 || side === 3;
    a.beam(-1.527, 4.82, 1.527, 0.236, 2.104, 0.236);
    a.beam(0, 3.898, 1.608, returnWall ? 2.934 : 3.51, 0.168, 0.282);
    for (let j = 0; j < 3; ++j) a.beam(0, 4.063 + j * 0.162, 1.493 - j * 0.009, returnWall ? 2.79 : 3.022, 0.178, 0.159);
    a.beam(0, 4.518, 1.625, returnWall ? 2.937 : 3.448, 0.124, 0.313);
    a.beam(0, 4.623, 1.675, returnWall ? 2.992 : 3.647, 0.094, 0.358);
    a.beam(0, 5.607, 1.54, returnWall ? 2.84 : 3.195, 0.25, 0.24);
    a.beam(0, 5.766, 1.66, returnWall ? 3.09 : 3.74, 0.154, 0.23);
    // Recess the weather screen behind the bars; the deep central joint
    // in the scan is the end grain of the lowered shutter.
    a.beam(0, 5.064, 1.106, returnWall ? 2.087 : 2.838, 1.09, 0.125, 0, [120, 153, 660, 13]);
    for (const k of [-1, 1]) {
      a.beam(k * 0.524, 4.87, 1.633, 0.111, 1.61, 0.174);
      a.beam(k * 1.439, 5.683, 1.674, 0.394, 0.102, 0.384);
      a.beam(k * 1.192, 5.41, 1.683, 0.125, 0.775, 0.127, -k * 0.71);
      a.beam(k * 1.506, 5.784, 1.814, 0.246, 0.184, 0.516);
      for (const t of [0.184, 0.817, 1.118]) a.beam(k * t, 5.094, 1.535, 0.041, 0.921, 0.079);
    }
  }
  return a.finish().translate(0, -4.85, 0);
}

export function gateCrossing(wood: Mats['darkWood']) {
  const a = new Cuts(wood);
  // Flat shoulder over the walking clearance; raise the recessed ceiling
  // and turn the load back onto the piers, leaving the original plaque clear.
  a.beam(0, 4.832, 0, 5.778, 0.603, 2.348);
  a.beam(0, 4.47, 1.255, 3.29, 1.02, 0.13);
  for (const side of [0, 2]) {
    a.side = side;
    a.beam(0, 4.27, 1.093, 5.754, 0.77, 0.344);
    a.beam(0, 3.881, 1.104, 5.737, 0.182, 0.392);
    a.beam(0, 4.951, 1.195, 5.962, 0.128, 0.354);
    a.beam(0, 5.078, 1.425, 6.024, 0.133, 0.406);
    for (const k of [-1, 1]) {
      a.beam(k * 2.657, 4.39, 1.298, 0.217, 1.126, 0.236);
      a.beam(k * 2.462, 4.139, 1.424, 0.414, 0.145, 0.362);
      a.beam(k * 2.184, 4.558, 1.358, 0.18, 1.201, 0.201, k * 0.766);
      a.beam(k * 1.824, 4.883, 1.371, 0.356, 0.148, 0.195);
    }
  }
  for (const k of [-2, -1, 0, 1, 2]) a.beam(k * 1.02, 4.398, 0, 0.178, 0.283, 2.196);
  return a.finish().translate(0, -4.48, 0);
}

/** The iron socket folds onto the chamfer, below the existing flame. */
export function gateSconce(iron: Mats['iron'], side: number, front: number) {
  const a = new Cuts(iron);
  a.turned([[-0.475, 0.047], [-0.399, 0.061], [0.272, 0.071], [0.346, 0.111],
    [0.44, 0.165], [0.471, 0.165], [0.472, 0.108], [0.404, 0.083]], 10, 0, 0, front * 0.32);
  a.beam(side * 0.414, -0.145, -front * 0.248, 0.204, 0.554, 0.151);
  a.beam(side * 0.414, -0.145, -front * 0.115, 0.109, 0.114, 0.293);
  a.beam(side * 0.218, -0.145, -front * 0.045, 0.499, 0.096, 0.139);
  a.beam(side * 0.229, -0.256, -front * 0.071, 0.39, 0.061, 0.096, -side * 0.69);
  return a.finish();
}

/** The middle saddle drops below the two watch roofs. Every visible tile edge
 * has a returned lip and a real underside. Ridge, flared tails and bells keep
 * the stock number of opaque slots and the stock shadow/receive buckets. */
export function gateRoof(mats: Pick<Mats, 'darkWood' | 'roofTile' | 'bronze' | 'pillarWood'>, middle: boolean) {
  const root = new T.Group();
  const width = middle ? 3.22 : 2.53, depth = middle ? 2.24 : 2.52;
  const crest = middle ? 1.338 : 1.29, height = middle ? 1.122 : 1.655;
  const flare = middle ? 0.295 : 0.505;
  const slate = new Cuts(mats.roofTile), boards = new Cuts(mats.darkWood);
  const skin = (end: boolean, q: number, t: number) => {
    const edge = lerp(width, crest, t);
    const z = depth * (1 - t);
    const y = 0.166 + (height - 0.166) * t ** 1.57 + flare * (Math.abs(q) * (1 - t)) ** 3;
    return end ? point(q * z, y, edge) : point(q * edge, y, z);
  };
  const down = (q: P) => point(q.x, q.y - 0.166, q.z);
  for (const side of [0, 1, 2, 3]) {
    const end = side % 2 === 1, count = end ? 8 : 12, rows = 7;
    slate.side = boards.side = side;
    for (let i = 0; i < count; ++i) {
      const a = 2 * i / count - 1, b = 2 * (i + 1) / count - 1;
      for (let j = 0; j < rows; ++j) {
        const l = skin(end, a, j / rows), r = skin(end, b, j / rows);
        const p = skin(end, b, (j + 1) / rows), q = skin(end, a, (j + 1) / rows);
        const s = 370;
        slate.face(l, r, p, q, [s * l.x, (rows - j - 1) * 170, s * (r.x - l.x), 170],
          s * (q.x - l.x), s * (r.x - p.x));
        boards.face(down(r), down(l), down(q), down(p));
        if (j === 2) {
          // Seal the slope to the headplate: no band of sky through an
          // otherwise solid room when seen from below, between the rafters.
          const wx = middle ? 2.82 : 1.754, wz = middle ? 1.154 : 1.741;
          const seat = (v: number) => point(v * (end ? wz : wx), -0.054, end ? wx : wz);
          boards.face(seat(a), seat(b), down(r), down(l));
        }
        if (!j) {
          slate.face(point(l.x, l.y - 0.079, l.z), point(r.x, r.y - 0.079, r.z), r, l,
            [s * l.x, 40, s * (r.x - l.x), 27]);
          boards.face(down(l), down(r), point(r.x, r.y - 0.079, r.z), point(l.x, l.y - 0.079, l.z));
        }
      }
    }
  }
  const roof = new T.Mesh(slate.finish(), mats.roofTile);
  roof.castShadow = roof.receiveShadow = true;
  root.add(roof);
  const ridge = new Cuts(mats.darkWood);
  ridge.beam(0, height + 0.021, 0, 2 * crest + 0.27, 0.202, 0.286);
  for (const k of [-1, 1]) {
    ridge.beam(k * (crest + 0.176), height + 0.072, 0, 0.466, 0.174, 0.221, k * 0.31);
  }
  const beam = new T.Mesh(ridge.finish(), mats.darkWood);
  beam.castShadow = true;
  root.add(beam);
  for (const k of [-1, 1]) {
    const cap = new Cuts(mats.bronze);
    cap.turned([[-0.051, 0.111], [0.026, 0.124], [0.09, 0.084], [0.214, 0.037], [0.256, 0.002]], 8);
    const finial = new T.Mesh(cap.finish(), mats.bronze);
    finial.position.set(k * (crest + 0.315), height + 0.188, 0);
    finial.rotation.z = -k * 0.27;
    root.add(finial);
  }
  root.add(new T.Mesh(boards.finish(), mats.darkWood));
  const rafters = middle ? 7 : 4;
  for (let i = 0; i < rafters; ++i) {
    const x = ((i + 0.5) / rafters * 2 - 1) * width * 0.868;
    const ends = new Cuts(mats.pillarWood, 8 * i);
    ends.beam(x, 0.005, 0, 0.134, 0.196, 2 * depth - 0.372);
    for (const k of [-1, 1]) {
      const lift = flare * Math.abs(x / width) ** 3;
      ends.beam(x, lift - 0.013, k * (depth - 0.152), 0.126, 0.147, 0.488);
      ends.beam(x, -0.078, k * (depth - 0.452), 0.19, 0.204, 0.462);
    }
    root.add(new T.Mesh(ends.finish(), mats.pillarWood));
  }
  for (const x of [-1, 1]) for (const z of [-1, 1]) {
    const cup = new Cuts(mats.bronze);
    cup.turned([[-0.362, 0.021], [-0.331, 0.012], [-0.3, 0.012], [-0.305, 0.091],
      [-0.21, 0.057], [-0.178, 0.011], [0.042, 0.011]], 8);
    const bell = new T.Mesh(cup.finish(), mats.bronze);
    bell.position.set(x * (width - 0.071), flare * (1 - 0.071 / width) ** 3, z * (depth - 0.059));
    root.add(bell);
  }
  return root;
}

/** Draw the old timbers from the shaded, weathered part of the same moss
 * scan. Keep their original foot radius, height envelope and centreline. */
export function gatePales() {
  const pole = new T.LatheGeometry([
    new T.Vector2(0.19, -1.775), new T.Vector2(0.142, 1.45), new T.Vector2(0.021, 1.775),
    new T.Vector2(0.001, 1.775),
  ], 7);
  const uv = pole.getAttribute('uv');
  for (let i = 0; i < uv.count; ++i) {
    uv.setXY(i, (661 + 149 * uv.getX(i)) / 1024, (0.045 + 0.87 * uv.getY(i)) / 2);
  }
  return pole;
}

/** Keep this gate's two transparent lantern halos in the colour pass but
 * out of the solid normal/depth pass. A MeshNormalMaterial override turns
 * their transparent 1.8 m cards into solid, square occluders. Neither paper,
 * rope, flame, nor any other lantern inherits this local exception. */
export function gatePaperHalo(lamp: T.Group, glow: T.SpriteMaterial) {
  for (const child of lamp.children) {
    const sprite = child as T.Sprite;
    if (sprite.isSprite && sprite.material === glow) sprite.layers.set(1);
  }
}
