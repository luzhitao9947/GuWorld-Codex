// Three local roof profiles, in house space. The four slopes meet on the
// same hip curves. Their undersides and lips follow the tiles, not a box.
import * as T from 'three';

export type District = 'xiong' | 'bai' | 'village';
type Timber = T.MeshStandardMaterial;
export interface Frame {
  district: District;
  accent: Timber;
  timber: Timber;
  tiles: Timber;
}

export function member(
  group: T.Object3D, material: Timber, w: number, h: number, d: number,
  x: number, y: number, z: number,
) {
  const geo = new T.BoxGeometry(w, h, d);
  const uv = geo.getAttribute('uv');
  // Timber scans should not stretch an entire plank across a beam end.
  for (let i = 0; i < uv.count; i++) {
    const span = i < 8 ? d : w, rise = i >= 8 && i < 16 ? d : h;
    uv.setXY(i, uv.getX(i) * Math.max(0.09, span / 1.8), uv.getY(i) * Math.max(0.09, rise / 1.8));
  }
  const mesh = new T.Mesh(geo, material);
  mesh.position.set(x, y, z);
  mesh.castShadow = mesh.receiveShadow = true;
  group.add(mesh);
  return mesh;
}

export function strut(parent: T.Object3D, material: Timber, size: number, a: T.Vector3, b: T.Vector3) {
  const v = b.clone().sub(a);
  const beam = member(parent, material, size, v.length() + size * 0.32, size, 0, 0, 0);
  beam.position.lerpVectors(a, b, 0.5);
  beam.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), v.normalize());
  return beam;
}

export function settlementRoof(w: number, d: number, height: number, frame: Frame, upper = true) {
  const { district, tiles, timber, accent } = frame;
  const isHall = district === 'xiong', isFarm = district === 'village';
  const roof = new T.Group();
  // The river side needs a shorter return: a deep closed eave costs the
  // neighbouring view of the cascade behind the Bai compound.
  if (district === 'bai') {
    w -= upper ? 1.36 : 0.90;
    if (upper) d -= 0.78;
  }
  const half = w * 0.5;
  const crest = half * (isHall ? 0.66 : isFarm ? 0.81 : 0.55);
  const tall = height * (isHall ? 0.94 : isFarm ? 0.73 : 1.08);
  const flare = isHall ? (upper ? 0.49 : 0.27) : isFarm ? 0.16 : (upper ? 0.45 : 0.105);
  const lip = isHall ? 0.18 : 0.12;
  const steps = 6;
  const at = (end: boolean, s: number, u: number, t: number) => {
    const x = s * T.MathUtils.lerp(crest, half, u), z = s * d * u / 2;
    const y = tall * Math.pow(1 - u, 1.38) + flare * Math.pow(Math.abs(t), 2.6) * u ** 3;
    const rimX = end ? x : x * t, rimZ = end ? -z * t : z;
    const cut = district === 'bai' ? (upper ? 0.25 : 0.16) * t ** 4 * u ** 3 : 0;
    return new T.Vector3(rimX - Math.sign(rimX) * cut, y, rimZ - Math.sign(rimZ) * cut);
  };

  for (const outer of [true, false]) {
    const pts: number[] = [], uv: number[] = [], index: number[] = [];
    for (const end of [false, true]) for (const sign of [-1, 1]) {
      const across = end ? 8 : 12, start = pts.length / 3;
      const tileWidth = (end ? d : w) / 3.2;
      const tileDepth = Math.hypot(end ? half - crest : d / 2, tall) / 3.2;
      for (let j = 0; j <= steps; j++) {
        const u = j / steps;
        for (let i = 0; i <= across; i++) {
          const t = 2 * i / across - 1, p = at(end, sign, u, t);
          pts.push(p.x, p.y - (outer ? 0 : lip), p.z);
          uv.push(0.5 + 0.5 * t * tileWidth * (end ? u : T.MathUtils.lerp(crest / half, 1, u)), (1 - u) * tileDepth);
          if (!j || !i) continue;
          const b = pts.length / 3 - 1, a = b - across - 1;
          if (!end || j > 1) index.push(a - 1, b - 1, a);
          index.push(a, b - 1, b);
        }
      }
      // Close the downward-facing edge on the timber sheet.
      if (!outer) for (let i = 0; i <= across; i++) {
        const p = at(end, sign, 1, 2 * i / across - 1);
        const n = pts.length / 3, b = start + steps * (across + 1) + i;
        pts.push(p.x, p.y, p.z);
        uv.push(0.5 + (i / across - 0.5) * tileWidth, lip / 3.2);
        if (i) index.push(b - 1, n - 1, b, b, n - 1, n);
      }
    }
    if (!outer) index.reverse();
    const geometry = new T.BufferGeometry();
    geometry.setAttribute('position', new T.Float32BufferAttribute(pts, 3));
    geometry.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
    geometry.setIndex(index);
    geometry.computeVertexNormals();
    const shell = new T.Mesh(geometry, outer ? tiles : timber);
    shell.castShadow = shell.receiveShadow = true;
    roof.add(shell);
  }

  // Tile rolls follow the shared hips. Low farm ridges stop at a straight
  // timber saddle; the two halls keep distinct heavy and swept finials.
  const roll = isHall ? 0.19 : isFarm ? 0.09 : 0.13;
  for (const side of [-1, 1]) {
    for (const t of [-1, 1]) {
      for (let i = 0; i < steps; i++) {
        strut(roof, isFarm ? timber : tiles, roll, at(false, side, i / steps, t), at(false, side, (i + 1) / steps, t));
      }
    }
    if (!upper || isFarm) continue;
    const root = new T.Vector3(side * (crest - 0.12), tall + 0.12, 0);
    const elbow = new T.Vector3(side * (crest + (isHall ? 0.32 : 0.6)), tall + (isHall ? 0.32 : 0.20), 0);
    const tip = new T.Vector3(side * (crest + (isHall ? 0.50 : 1.08)), tall + (isHall ? 0.78 : 0.65), 0);
    strut(roof, tiles, roll * 2.4, root, elbow);
    strut(roof, tiles, roll * 1.82, elbow, tip);
    member(roof, accent, roll * 1.98, 0.10, roll * 1.98, tip.x, tip.y, 0);
  }
  member(roof, timber, crest * 2 + 0.26, roll * 1.52, roll * 2.23, 0, tall + roll * 0.32, 0);
  member(roof, isFarm ? timber : tiles, 2 * crest + 0.38, roll * 0.69, roll * 2.6, 0, tall + roll * 1.18, 0);
  return roof;
}
