// Thunder-wolf pelage. All stations are millimetres in the original pivots,
// not replacements for the actor, its chain of joints or the contact hull.
import * as THREE from 'three';

type Point = [number, number, number];
type Knot = [...Point, number, number]; // position, sRGB swatch, storm exposure
type Station = [number, number[], number[], number[]?];
const ink = 0x171d2a, shadow = 0x303c50, slate = 0x435266, flint = 0x576c86;
const guard = 0x72849a, steel = 0x899eb1, salt = 0x9baebc, down = 0xbac5cb;
const night = 0x293950, pad = 0x1c2027;

// Remap the original **linear** thunder_veins texture only on the two
// torso segments and upper limbs. The old #121b26 underpaint became an
// all-over blue light. Separate its red-channel floor from the white strokes;
// let the original combat pulse pass through the painted scapula/flank mask.
// The fur keeps its own, finer, direction of growth. No extra map or pass.
export function localStorm(material: THREE.MeshPhysicalMaterial) {
  material.customProgramCacheKey = () => 'wolf-pelt:storm-1';
  material.onBeforeCompile = (s) => {
    s.vertexShader = 'attribute vec3 storm; varying vec3 vStorm;\n' +
      s.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvStorm = storm;');
    s.fragmentShader = 'varying vec3 vStorm;\n' +
      s.fragmentShader.replace('#include <emissivemap_fragment>', `
        #ifdef USE_EMISSIVEMAP
          float line = clamp((texture2D(emissiveMap, vStorm.xy).r * 255.0 - 18.0) / 237.0, 0.0, 1.0);
          float charge = vStorm.z * (0.012 + 0.73 * line * (0.52 + 0.48 * line));
          float ground = emissive.r > emissive.b ? 0.095 : 0.007;
          totalEmissiveRadiance *= ground + charge;
        #endif
      `);
  };
}

// Closed bilateral contours, either along +Z (torso and paw), or -Y
// (limbs and brush). Grooves, coloured guard hairs and undercoat are on
// the same indexed skin. Quiet the current at the trailing ends of locks.
class Pelt {
  private positions: number[] = [];
  private colors: number[] = [];
  private uv: number[] = [];
  private storm: number[] = [];
  private faces: number[] = [];
  private paint = new THREE.Color();

  constructor(private vertical = false, private neutral?: Point) {}

  private point([x, y, z, color, charge]: Knot) {
    const index = this.positions.length / 3;
    this.positions.push(x * .001, y * .001, z * .001);
    this.colors.push(...this.paint.setHex(color).toArray());
    if (this.vertical) this.uv.push((x + .64 * z) / 155, (y - .42 * z) / 276);
    else this.uv.push((x + .64 * y) / 212, (z - .56 * y) / 313);
    if (this.neutral) {
      const a = Math.abs(x + this.neutral[0]), b = y + this.neutral[1], c = z + this.neutral[2];
      this.storm.push(.735 + (1.15 * c - .42 * b + .09 * a) * .001,
        .56 + (1.36 * b + .35 * c - .14 * a) * .001, charge);
    }
    return index;
  }

  skin(rows: Station[], tipCenter?: number) {
    const caps: Knot[] = [];
    const first = this.positions.length / 3;
    const n = (rows[0][2].length - 1) * 2;
    rows.forEach(([axis, profile, palette, exposure], j) => {
      let height = 0;
      for (let i = 0; i < n; i++) {
        const k = Math.min(i, n - i);
        const x = profile[k * 2] * (i <= n / 2 ? 1 : -1), h = profile[k * 2 + 1];
        height += h;
        const v: Point = this.vertical ? [x, axis, h] : [x, h, axis];
        const p = this.point([...v, palette[k], exposure?.[k] ?? 0]);
        if (j === 0) continue;
        const q = first + j * n + (i + 1) % n;
        this.faces.push(p - n, p, q, p - n, q, q - n);
      }
      if (!j || j === rows.length - 1) {
        const h = j && tipCenter !== undefined ? tipCenter : height / n;
        const c: Point = this.vertical ? [0, axis, h] : [0, h, axis];
        // A cap uses a non-shared centre. Reserve their indices after all
        // stations so every pair of rings above is exactly n points apart.
        for (let i = 0; i < n; i++) {
          const a = first + j * n + i, b = first + j * n + (i + 1) % n;
          this.faces.push(first + rows.length * n + (j ? 1 : 0), j ? b : a, j ? a : b);
        }
        caps.push([...c, palette[0], 0]);
      }
    });
    for (const c of caps) this.point(c);
  }

  locks(a: Point, b: Point, crest: Point, tip: Point, palette: number[]) {
    for (const sign of [-1, 1]) {
      const side = ([x, y, z]: Point): Point => [x * sign, y, z];
      const p = this.point([...side(a), palette[0], 0]);
      this.point([...side(b), palette[0], 0]);
      this.point([...side(crest), palette[1], 0]);
      this.point([...side(tip), palette[2], 0]);
      const delta = (q: Point) => new THREE.Vector3(...side(q)).sub(new THREE.Vector3(...side(a)));
      const flip = delta(b).cross(delta(crest)).dot(delta(tip)) > 0;
      for (const [i, j, k] of [[0, 1, 2], [1, 0, 3], [2, 1, 3], [0, 2, 3]]) {
        this.faces.push(p + i, p + (flip ? k : j), p + (flip ? j : k));
      }
    }
  }

  finish() {
    const g = new THREE.BufferGeometry();
    g.setIndex(this.faces);
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    if (this.storm.length) g.setAttribute('storm', new THREE.Float32BufferAttribute(this.storm, 3));
    g.computeVertexNormals();
    return g;
  }
}

export function wolfChest(alpha: boolean) {
  const s = new Pelt(false, [0, 0, 0]);
  const ridge = alpha ? night : slate;
  const saddle = [ridge, slate, flint, guard, flint, guard, steel, salt, guard];
  const throat = [ridge, slate, guard, slate, guard, steel, salt, down, salt];
  const bib = [flint, guard, flint, guard, steel, salt, down, salt, steel];
  const core = [.15, .45, .95, .96, .62, .29, .07, 0, 0];
  const mantle = [.08, .28, .68, .85, .52, .18, .04, 0, 0];
  s.skin([
    [-265, [0,112, 33,108, 66,95, 93,69, 99,38, 92,6, 68,-18, 37,-38, 0,-44], saddle],
    [-199, [0,202, 62,189, 110,163, 157,109, 175,32, 167,-31, 134,-81, 78,-120, 0,-141], saddle],
    [-115, [0,257, 71,245, 142,205, 188,132, 214,23, 199,-68, 163,-138, 98,-180, 0,-197], saddle, mantle],
    [-24, [0,287, 84,268, 156,222, 204,139, 232,33, 222,-75, 185,-155, 113,-208, 0,-229], saddle, core],
    [96, [0,317, 91,298, 173,240, 224,154, 253,38, 239,-79, 201,-171, 132,-238, 0,-263], saddle, core],
    [191, [0,339, 101,317, 180,262, 239,158, 264,36, 251,-88, 201,-189, 124,-258, 0,-284], saddle, mantle],
    [303, [0,352, 103,320, 178,267, 235,162, 259,32, 241,-92, 189,-199, 109,-268, 0,-295], throat],
    [399, [0,338, 95,310, 162,260, 211,148, 236,34, 218,-88, 166,-182, 92,-255, 0,-282], throat],
    [475, [0,280, 74,261, 136,213, 180,131, 201,22, 182,-75, 134,-165, 77,-218, 0,-241], bib],
    [545, [0,201, 60,189, 107,155, 138,95, 147,26, 138,-42, 99,-100, 50,-151, 0,-177], bib],
    [588, [0,133, 42,126, 77,103, 99,63, 102,15, 84,-32, 58,-67, 29,-85, 0,-96], bib],
    [612, [0,86, 21,80, 39,65, 49,45, 51,24, 45,9, 28,-9, 17,-15, 0,-18], throat],
  ]);
  // Lay the last neck locks across the scapula; the sternum tuft tapers
  // up into the deep chest rather than drawing a second sphere below it.
  s.locks([85,284,244], [191,184,246], [176,272,177], [184,244,17], [slate, guard, flint]);
  s.locks([193,202,224], [242,69,240], [250,173,151], [242,122,-20], [slate, steel, slate]);
  s.locks([218,114,178], [241,-6,203], [275,64,162], [253,-11,17], [slate, guard, shadow]);
  s.locks([30,-58,524], [123,-67,484], [84,-125,560], [59,-252,468], [steel, down, salt]);
  s.locks([62,-106,517], [137,-75,475], [132,-155,508], [121,-241,428], [steel, salt, guard]);
  s.locks([18,-191,464], [85,-160,477], [62,-244,458], [38,-309,351], [guard, down, steel]);
  if (alpha) s.locks([57,291,259], [128,268,220], [128,325,154], [159,288,-26], [night, steel, flint]);
  // Keep the original sphere's mesh-local translation and scale in the rig.
  return s.finish().translate(0, -.03, -.22).scale(1 / .88, 1 / 1.04, 1 / 1.38);
}

export function wolfHaunch(alpha: boolean) {
  const s = new Pelt(false, [0, 0, -100]);
  const hip = [alpha ? night : slate, slate, flint, guard, flint, guard, steel, salt, guard];
  const tuck = [slate, slate, flint, flint, guard, steel, salt, steel, flint];
  const flank = [.12, .38, .92, .96, .74, .28, .05, 0, 0];
  const edge = [.04, .17, .56, .55, .36, .09, 0, 0, 0];
  s.skin([
    [-554, [0,121, 25,116, 49,104, 66,83, 70,54, 63,28, 49,7, 24,-10, 0,-17], hip],
    [-512, [0,191, 58,179, 104,148, 137,95, 151,37, 135,-20, 104,-73, 52,-106, 0,-120], hip],
    [-439, [0,237, 77,222, 146,177, 191,115, 207,27, 186,-63, 142,-125, 73,-161, 0,-170], hip, edge],
    [-346, [0,260, 79,246, 153,203, 202,126, 219,39, 204,-61, 156,-135, 81,-169, 0,-179], hip, flank],
    [-250, [0,267, 88,248, 155,208, 198,136, 211,40, 191,-58, 146,-128, 75,-155, 0,-165], hip, flank],
    [-126, [0,257, 81,240, 142,205, 185,139, 201,44, 181,-52, 133,-107, 78,-136, 0,-142], tuck, flank],
    [-31, [0,253, 81,239, 143,198, 182,127, 201,34, 188,-62, 148,-123, 86,-148, 0,-158], tuck, flank],
    [65, [0,234, 68,221, 124,179, 167,115, 182,26, 164,-63, 131,-114, 76,-148, 0,-164], tuck, edge],
    [156, [0,170, 44,158, 88,135, 123,85, 136,26, 118,-34, 92,-81, 49,-118, 0,-129], tuck],
  ]);
  s.locks([77,220,-223], [158,127,-246], [157,209,-311], [165,172,-467], [slate, guard, slate]);
  s.locks([146,129,-380], [188,44,-365], [198,120,-423], [177,42,-538], [flint, steel, slate]);
  s.locks([93,65,-477], [92,-35,-467], [127,-7,-524], [98,-127,-522], [slate, steel, guard]);
  return s.finish().translate(0, -.02, .16).rotateX(-Math.PI * .5);
}

export function wolfBrush(alpha: boolean) {
  const s = new Pelt(true);
  const base = [steel, guard, flint, slate, alpha ? night : slate, shadow];
  const silver = [down, salt, steel, guard, flint, slate];
  const tip = [flint, slate, shadow, ink, shadow, ink];
  s.skin([
    [87, [0,73, 31,60, 44,26, 43,-13, 31,-43, 0,-54], base],
    [2, [0,85, 57,68, 80,21, 79,-27, 53,-63, 0,-80], base],
    [-91, [0,77, 67,60, 99,8, 97,-62, 67,-106, 0,-122], base],
    [-211, [0,62, 75,39, 107,-28, 105,-93, 66,-145, 0,-168], silver],
    [-345, [0,44, 69,25, 106,-36, 103,-108, 69,-161, 0,-183], silver],
    [-462, [0,18, 63,-3, 91,-59, 83,-115, 54,-155, 0,-168], base],
    [-548, [0,-11, 48,-29, 66,-70, 57,-111, 37,-138, 0,-144], tip],
    [-621, [0,-60, 24,-69, 31,-88, 29,-106, 17,-118, 0,-121], tip],
    [-645, [0,-85, 6,-87, 9,-94, 8,-101, 5,-105, 0,-106], tip],
  ]);
  s.locks([42,-118,14], [66,-112,-75], [117,-212,-38], [112,-344,-13], [slate, steel, flint]);
  s.locks([54,-239,-49], [53,-244,-127], [105,-347,-111], [98,-476,-119], [slate, guard, shadow]);
  s.locks([29,-232,18], [72,-221,-12], [57,-327,50], [37,-442,48], [guard, down, salt]);
  return s.finish();
}

// Leg stations are measured down from the existing hip or hock. Foreleg:
// a sloping scapula, deep elbow then a straighter cannon. Rear: a fuller
// forward-sweeping thigh and a distinct backwards hook above the pastern.
export function wolfUpper(front: boolean, x: number) {
  const s = new Pelt(true, [x * 1000, -100, front ? 360 : -440]);
  const top = [guard, steel, guard, flint, slate, shadow, slate];
  const lower = [salt, steel, guard, flint, guard, flint, slate];
  const edge = [.05, .18, .37, .45, .58, .26, .1];
  const fade = [0, .05, .12, .17, .21, .09, 0];
  s.skin(front ? [
    [134, [0,22, 21,12, 39,-9, 46,-41, 36,-72, 21,-93, 0,-98], top],
    [72, [0,85, 46,66, 73,21, 81,-33, 67,-88, 42,-117, 0,-129], top, fade],
    [-7, [0,104, 55,84, 86,32, 94,-26, 81,-89, 48,-130, 0,-143], top, edge],
    [-79, [0,91, 46,75, 79,28, 91,-31, 79,-90, 49,-128, 0,-144], top, edge],
    [-159, [0,62, 36,48, 67,14, 81,-32, 69,-85, 42,-119, 0,-131], lower, fade],
    [-227, [0,31, 31,21, 56,-4, 67,-43, 56,-87, 33,-113, 0,-121], lower],
    [-305, [0,30, 28,21, 48,1, 56,-26, 47,-57, 29,-76, 0,-83], lower],
    [-351, [0,33, 26,25, 45,3, 53,-22, 47,-52, 26,-72, 0,-78], lower],
    [-382, [0,18, 19,11, 32,0, 37,-21, 31,-39, 19,-52, 0,-58], lower],
  ] : [
    [171, [0,63, 24,54, 41,34, 49,4, 42,-22, 22,-40, 0,-44], top],
    [101, [0,124, 42,109, 76,65, 90,7, 79,-59, 44,-98, 0,-111], top, edge],
    [6, [0,143, 55,123, 94,70, 108,7, 96,-68, 57,-121, 0,-141], top, edge],
    [-82, [0,156, 56,137, 93,88, 105,17, 91,-65, 54,-117, 0,-133], top, edge],
    [-157, [0,152, 46,135, 79,94, 92,31, 81,-32, 48,-76, 0,-92], top, fade],
    [-221, [0,122, 39,109, 66,77, 77,29, 67,-20, 38,-51, 0,-62], lower, fade],
    [-292, [0,71, 33,62, 54,36, 62,-1, 53,-34, 32,-54, 0,-62], lower],
    [-354, [0,31, 27,23, 47,-1, 55,-31, 47,-61, 28,-82, 0,-91], lower],
    [-383, [0,12, 18,7, 32,-10, 38,-32, 31,-53, 18,-68, 0,-73], lower],
  ]);
  if (front) s.locks([38,-32,-89], [58,-69,-32], [78,-91,-84], [70,-179,-112], [slate, steel, flint]);
  else s.locks([49,5,-71], [64,-28,-15], [95,-53,-82], [80,-143,-109], [slate, guard, slate]);
  return s.finish().translate(0, .18, 0);
}

export function wolfLower(front: boolean) {
  const s = new Pelt(true);
  const elbow = [salt, steel, guard, flint, slate, shadow, slate];
  const bone = [steel, guard, flint, slate, flint, guard, flint];
  const sock = [down, salt, steel, guard, steel, guard, slate];
  s.skin([
    [33, [0,16, 20,10, 36,-8, 42,-29, 36,-56, 21,-70, 0,-76], elbow],
    [0, [0,33, 27,24, 48,0, 54,-31, 46,-66, 27,-89, 0,-97], elbow],
    front
      ? [-68, [0,36, 25,28, 45,6, 52,-22, 46,-54, 26,-75, 0,-83], bone]
      : [-68, [0,13, 27,5, 47,-19, 55,-51, 44,-84, 26,-105, 0,-115], bone],
    front
      ? [-148, [0,28, 21,21, 38,3, 44,-22, 39,-46, 22,-62, 0,-69], bone]
      : [-148, [0,4, 21,-2, 38,-20, 45,-45, 40,-71, 22,-89, 0,-96], bone],
    [-227, [0,23, 20,17, 35,1, 41,-22, 35,-45, 20,-58, 0,-63], sock],
    [-273, [0,29, 23,22, 39,4, 45,-19, 39,-43, 24,-57, 0,-63], sock],
    [-302, [0,27, 23,21, 39,5, 46,-17, 39,-39, 23,-54, 0,-59], sock],
    // Preserve the backmost point of the lower leg's old ankle at -330.
    [-330, [0,16, 18,11, 31,-2, 36,-20, 31,-38, 18,-51, 0,-56], bone],
  ]);
  return s.finish().translate(0, .16, .02);
}

export function wolfPaw() {
  const s = new Pelt();
  const ankle = [steel, salt, steel, guard, flint, shadow, pad, pad];
  const toe = [salt, steel, slate, steel, flint, shadow, pad, pad];
  const end = [flint, slate, shadow, flint, shadow, pad, pad, pad];
  // Keep all four corners on the exact 90 x 130 mm sole at -30 mm.
  // The split knuckles and three ridges live entirely above that rectangle.
  s.skin([
    [-65, [0,15, 13,13, 21,10, 32,3, 39,-5, 44,-18, 45,-30, 0,-30], end],
    [-48, [0,52, 16,48, 24,43, 34,32, 42,14, 45,-12, 45,-30, 0,-30], ankle],
    [-21, [0,58, 17,55, 25,47, 38,35, 43,12, 45,-13, 45,-30, 0,-30], ankle],
    [6, [0,50, 15,47, 24,39, 37,34, 44,16, 45,-10, 45,-30, 0,-30], ankle],
    [32, [0,39, 12,36, 20,26, 35,31, 44,18, 45,-10, 45,-30, 0,-30], toe],
    [51, [0,28, 11,24, 19,11, 34,20, 43,9, 45,-12, 45,-30, 0,-30], toe],
    [65, [0,-5, 12,-10, 19,-16, 32,-12, 40,-16, 44,-24, 45,-30, 0,-30], end],
  ], -24); // Close the toe end below the grooves.
  return s.finish();
}
