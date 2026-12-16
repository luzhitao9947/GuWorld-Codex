// Head and neck of the existing thunder wolf. Coordinates in millimetres in the
// owning bone's rest space (+Z forward). Each function fills one old draw slot.
import * as THREE from 'three';

type Point = [number, number, number];
type Vertex = [...Point, number]; // position, sRGB swatch
const ink = 0x131825, umber = 0x242939, slate = 0x435266, guard = 0x72849a;
const salt = 0x9baebc, smoke = 0xbac5cb, chalk = 0xe4e0ce;

// A run of closed, consistently wound contours. Neighbouring facets share
// normals; fur locks and ear folds keep their own crease at their roots.
class Surface {
  private xyz: number[] = [];
  private rgb: number[] = [];
  private uv: number[] = [];
  private indices: number[] = [];
  private swatch = new THREE.Color();

  private vertex([x, y, z, c]: Vertex) {
    const i = this.xyz.length / 3;
    this.xyz.push(x * .001, y * .001, z * .001);
    this.rgb.push(...this.swatch.setHex(c).toArray());
    this.uv.push((x + .25 * y) / 215, (z - .68 * y) / 310);
    return i;
  }

  skin(rows: Vertex[][]) {
    const n = rows[0].length;
    const start = this.xyz.length / 3;
    rows.forEach((row, j) => {
      row.forEach((v, i) => {
        const p = this.vertex(v);
        if (j === 0) return;
        const q = start + j * n + (i + 1) % n;
        this.indices.push(p - n, p, q, p - n, q, q - n);
      });
    });
    for (const j of [0, rows.length - 1]) {
      const row = rows[j];
      const center: Vertex = [0, 0, 0, row[0][3]];
      for (const p of row) for (let k = 0; k < 3; k++) center[k] += p[k] / n;
      const c = this.vertex(center);
      for (let i = 0; i < n; i++) {
        const a = start + j * n + i, b = start + j * n + (i + 1) % n;
        this.indices.push(c, j ? b : a, j ? a : b);
      }
    }
  }

  // Tufts taper backward from the coat. The inside vertex is under the skin.
  lock(a: Point, b: Point, ridge: Point, end: Point, colors: number[]) {
    const p = this.vertex([...a, colors[0]]);
    this.vertex([...b, colors[0]]);
    this.vertex([...ridge, colors[1]]);
    this.vertex([...end, colors[2]]);
    const v = (x: Point) => new THREE.Vector3(...x).sub(new THREE.Vector3(...a));
    const flip = v(b).cross(v(ridge)).dot(v(end)) > 0;
    for (const [i, j, k] of [[0, 1, 2], [1, 0, 3], [2, 1, 3], [0, 2, 3]]) {
      this.indices.push(p + i, p + (flip ? k : j), p + (flip ? j : k));
    }
  }

  finish(side = 1) {
    if (side < 0) {
      for (let i = 0; i < this.xyz.length; i += 3) this.xyz[i] *= -1;
      for (let i = 0; i < this.indices.length; i += 3) {
        [this.indices[i + 1], this.indices[i + 2]] = [this.indices[i + 2], this.indices[i + 1]];
      }
    }
    const g = new THREE.BufferGeometry();
    g.setIndex(this.indices);
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.xyz, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.rgb, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.computeVertexNormals();
    return g;
  }
}

// A bilateral outline, from the crown to the chin, then back on the other side.
function section(z: number, xy: number[], colors: number[]): Vertex[] {
  const half: Vertex[] = colors.map((c, i) => [xy[2 * i], xy[2 * i + 1], z, c]);
  return half.concat(half.slice(1, -1).reverse().map(([x, y, d, c]): Vertex => [-x, y, d, c]));
}

export function wolfRuff(alpha: boolean) {
  const s = new Surface();
  const mantle = alpha ? 0x26354d : slate;
  const scarf = [mantle, slate, guard, slate, guard, salt, smoke, salt];
  const chest = [slate, slate, slate, guard, slate, guard, guard, slate];
  s.skin([
    section(140, [0,312, 70,287, 123,224, 173,132, 166,40, 138,-14, 84,-84, 0,-135], chest),
    section(260, [0,365, 98,338, 181,272, 250,148, 258,30, 216,-97, 123,-178, 0,-211], chest),
    section(355, [0,383, 124,349, 196,294, 256,180, 264,45, 212,-115, 111,-204, 0,-246], chest),
    section(460, [0,390, 113,362, 191,309, 241,211, 245,49, 182,-87, 104,-151, 0,-187], scarf),
    section(544, [0,391, 91,369, 169,318, 211,224, 207,101, 166,-7, 86,-82, 0,-106], scarf),
    section(633, [0,371, 90,351, 140,305, 173,229, 171,144, 129,67, 69,9, 0,-27], scarf),
    section(696, [0,332, 59,312, 88,269, 105,213, 105,154, 72,101, 41,83, 0,75], scarf),
  ]);
  for (const side of [-1, 1]) {
    const tuft = (a: Point, b: Point, c: Point, d: Point, tone: number[]) => {
      for (const p of [a, b, c, d]) p[0] *= side;
      s.lock(a, b, c, d, tone);
    };
    const dark = [mantle, guard, slate], pale = [guard, smoke, salt];
    tuft([139,306,569], [216,204,504], [224,286,446], [239,283,300], dark);
    tuft([164,253,600], [201,107,555], [247,166,497], [278,133,357], pale);
    tuft([205,112,534], [143,-13,520], [226,38,487], [262,-69,397], dark);
    tuft([143,36,586], [40,-41,545], [138,-66,538], [147,-169,433], pale);
    if (alpha) {
      tuft([75,348,555], [142,280,537], [143,366,446], [172,380,294], [mantle,salt,slate]);
      tuft([158,223,552], [202,180,503], [265,244,447], [296,228,333], dark);
    }
  }
  return s.finish();
}

// Longitudinal stations keep brow, stop, whisker pads and mouth on one surface.
// The dark saddle gives way to a pale under-mask below the orbital ridge.
export function wolfSkull(alpha: boolean) {
  const s = new Surface();
  const crown = alpha ? 0x263449 : slate;
  const nape = [slate, slate, guard, slate, guard, guard, salt, smoke, salt, guard];
  const brow = [crown, slate, guard, salt, umber, ink, guard, smoke, chalk, smoke];
  const stop = [slate, guard, salt, salt, umber, umber, smoke, chalk, salt, ink];
  const flews = [guard, salt, smoke, smoke, chalk, chalk, smoke, salt, umber, ink];
  s.skin([
    section(-176,[0,132, 45,125, 81,107, 99,85, 122,47, 134,12, 128,-32, 103,-73, 61,-110, 0,-128],nape),
    section(-83, [0,167, 58,157, 102,133, 132,103, 155,68, 165,25, 177,-17, 155,-92, 83,-140, 0,-170],nape),
    section(-2,  [0,178, 52,170, 102,142, 134,108, 151,72, 154,37, 178,-22, 153,-97, 94,-145, 0,-166],nape),
    section(49,  [0,169, 53,158, 98,132, 130,111, 143,72, 143,43, 160,-12, 126,-86, 84,-130, 0,-144],nape),
    section(90,  [0,150, 41,144, 84,131, 119,108, 132,75, 124,48, 142,-5, 115,-60, 75,-96, 0,-112],brow),
    section(126, [0,117, 34,110, 79,112, 113,96, 113,72, 100,48, 120,-2, 98,-43, 58,-57, 0,-60],brow),
    section(153, [0,83,  29,81,  60,88,  85,84,  87,61,  78,37,  98,-3,  82,-42, 56,-52, 0,-57],brow),
    section(177, [0,59,  23,55,  48,57,  63,60,  65,44,  66,30,  84,-4,  76,-38, 53,-52, 0,-58],stop),
    section(206, [0,49,  20,47,  37,44,  47,38,  55,25,  64,12,  73,-9,  69,-38, 49,-54, 0,-57],flews),
    section(271, [0,34,  20,33,  37,28,  49,17,  57,9,   66,-4,  69,-21, 65,-43, 43,-54, 0,-58],flews),
    section(318, [0,26,  21,25,  41,17,  54,8,   61,-3,  65,-13, 63,-26, 54,-44, 40,-57, 0,-61],flews),
    section(351, [0,20,  19,21,  34,17,  44,8,   51,-6,  54,-20, 53,-33, 48,-49, 33,-60, 0,-63],flews),
    section(372, [0,-1,  9,0,    21,-3,  30,-9,  36,-18, 38,-25, 37,-33, 31,-47, 19,-56, 0,-59],flews),
  ]);
  for (const side of [-1, 1]) {
    const cheek = (a: Point, b: Point, ridge: Point, tip: Point, tone: number[]) => {
      for (const p of [a,b,ridge,tip]) p[0] *= side;
      s.lock(a,b,ridge,tip,tone);
    };
    cheek([101,43,112], [114,-14,78], [174,14,43], [215,-12,-48], [slate,salt,guard]);
    cheek([96,-5,148], [78,-51,113], [150,-52,68], [186,-105,8], [salt,smoke,guard]);
    cheek([100,-54,88], [61,-90,62], [129,-94,33], [147,-148,-30], [guard,smoke,salt]);
  }
  return s.finish();
}

export function wolfNose() {
  const s = new Surface(), jet = 0x0b1118;
  const mask = [slate,umber,ink,jet,ink,jet,ink];
  s.skin([
    section(339,[0,20, 24,19, 41,10, 46,-6, 33,-15, 14,-20, 0,-23],mask),
    section(361,[0,32, 30,29, 50,17, 53,-4, 46,-18, 20,-31, 0,-35],mask),
    section(383,[0,31, 28,29, 48,17, 53,-1, 43,-21, 15,-36, 0,-42],mask),
    section(399,[0,23, 22,22, 34,16, 41,2, 32,-13, 12,-29, 0,-36],mask),
    section(405,[0,13, 8,12, 14,9, 17,3, 15,-8, 7,-15, 0,-18],mask),
  ]);
  for (const side of [-1, 1]) {
    s.lock([side*13,3,398], [side*35,13,395], [side*26,8,406], [side*42,-5,398], [jet,0x030608,jet]);
    s.lock([side*29,-3,374], [side*6,-25,379], [0,-31,388], [0,-55,376], [ink,jet,ink]);
  }
  return s.finish();
}

export function wolfMandible() {
  const s = new Surface();
  const chin = [0x382333, 0x513039, ink, umber, salt, chalk, smoke];
  s.skin([
    section(-22,[0,5,   31,2,   59,0,    69,-10, 58,-31, 34,-45, 0,-51],chin),
    section(35, [0,-2,  42,0,   60,-4,   66,-11, 58,-32, 33,-45, 0,-52],chin),
    section(83, [0,-7,  37,-4,  53,-5,   62,-11, 54,-35, 30,-49, 0,-53],chin),
    section(174,[0,-12, 34,-5,  48,-6,   55,-11, 49,-30, 26,-44, 0,-51],chin),
    section(220,[0,-13, 31,-6,  46,-7,   53,-12, 48,-29, 25,-40, 0,-47],chin),
    section(253,[0,-17, 26,-9,  40,-10,  48,-17, 43,-30, 21,-39, 0,-44],chin),
    section(275,[0,-21, 17,-15, 28,-15,  32,-21, 28,-29, 14,-35, 0,-38],chin),
  ]);
  return s.finish();
}

export function wolfFang(side: number) {
  const s = new Surface();
  s.skin([[43,-19,241,10],[47,-8,242,10],[53,1,241,7.4],[61,11,237,4.3],[65,20,232,1.4]].map(
    ([x,y,z,r]) => Array.from({length:8}, (_, i): Vertex => {
      const a = Math.PI * i / 4;
      return [x + r * Math.sin(a), y, z - 1.12 * r * Math.cos(a), y < -9 ? salt : 0xfff7df];
    }),
  ));
  return s.finish(side);
}

// Ears are cupped, not cones. Each transverse section traverses the back,
// rolls over the rim, then returns across a recessed inner pinna.
export function wolfEar(side: number) {
  const s = new Surface();
  const palette = [guard, slate, umber, slate, guard, smoke, guard, 0x655458, 0x352d39, 0x514651, salt, salt];
  s.skin([[91,71,-20,77,67],[133,102,-22,71,56],[169,117,-25,60,43],
          [223,143,-32,39,28],[276,158,-40,14,12],[291,161,-44,3,3]].map(([y,x,z,w,d]) =>
    [[-1,-.04],[-.77,-.65],[-.2,-1],[.5,-.92],[.93,-.45],[1,.36],[.8,.68],[.52,.34],
     [.1,.16],[-.38,.54],[-.66,1],[-.9,.8]].map(([a,b],i): Vertex => [x+w*a,y,z+d*b,palette[i]])));
  return s.finish(side);
}

// One eye slot contains the socket rim, iris, dark upright pupil and light
// catch. The rear ring sinks into the orbital surface at both ends.
export function wolfEye(side: number) {
  const s = new Surface();
  const loop = [[-1,-.07],[-.6,-.7],[-.05,-1],[.51,-.79],[1,.12],[.61,.7],[0,1],[-.58,.75]];
  const point = (u: number, v: number, lift: number, c: number): Vertex =>
    [100 + 30*u + .68*lift, 52 + 13*u + 14*v, 142 - 32*u + .73*lift, c];
  s.skin([[1.28,1.65,-17,0x101721],[1.1,1.29,-5,0x1a2430],[1,1.16,0,0x06101b],[.80,.91,2,0x03121f],
          [.75,.8,2.8,0x8ab2d8],[.47,.74,3.8,0xfbffff],[.22,.64,4.2,0xfcffff],[.15,.58,4.5,0x142333],
          [.08,.27,4.7,0x07131b]].map(([a,b,t,c]) =>
    loop.map(([u,v]) => point(a*u,-b*v,t,c))));
  return s.finish(side);
}
