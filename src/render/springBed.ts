import * as T from 'three';

// The raised basin in water.ts has a 5.10 m disk over a stone bed at +0.46 m.
// Cut a shallow socket in *both* render meshes, not in the walking height field.
// The two cuts lie under the outer coping. Even on the 1.75 m terrain diagonals
// the inner cut's chords stay outside the water disk. Never just lower the nearest
// coarse vertices: that also deforms triangles on the other side of the coping.
const inside = 5.20, outside = 5.38;

export function seatSpringBed(geo: T.BufferGeometry, x: number, y: number, z: number): void {
  const pos = geo.getAttribute('position');
  const r = new Float64Array(pos.count);
  for (let i = 0; i < pos.count; i++) {
    const dx = pos.getX(i) - x, dz = pos.getZ(i) - z;
    r[i] = Math.sqrt(dx * dx + dz * dz);
  }

  // Split only triangles crossing a cut. Share each intersection between
  // neighbours and interpolate every channel, including the terrain splats.
  const cuts: { a: number; b: number; t: number; radius: number }[] = [];
  const cache = new Map<number, number>();
  const cut = (a: number, b: number, radius: number) => {
    if (a > b) [a, b] = [b, a];
    const key = (a * pos.count + b) * 2 + Number(radius === outside);
    let index = cache.get(key);
    if (index === undefined) {
      index = pos.count + cuts.length;
      cuts.push({ a, b, t: (radius - r[a]) / (r[b] - r[a]), radius });
      cache.set(key, index);
    }
    return index;
  };
  const ids = geo.index!.array;
  const tail: number[] = [];
  const bands = [[0, inside], [inside, outside], [outside, Infinity]];
  for (let i = 0; i < ids.length; i += 3) {
    const a = ids[i], b = ids[i + 1], c = ids[i + 2];
    const lo = Math.min(r[a], r[b], r[c]), hi = Math.max(r[a], r[b], r[c]);
    if (lo >= outside || hi <= inside || (lo >= inside && hi <= outside)) continue;
    const face = [a, b, c];
    let first = true;
    for (const [min, max] of bands) {
      if (lo >= max || hi <= min) continue;
      const poly: number[] = [];
      for (let j = 0; j < 3; j++) {
        const u = face[j], v = face[(j + 1) % 3];
        if (r[u] >= min && r[u] <= max) poly.push(u);
        const asc = r[u] < r[v];
        for (const level of asc ? [min, max] : [max, min]) {
          if (Math.min(r[u], r[v]) < level && Math.max(r[u], r[v]) > level) poly.push(cut(u, v, level));
        }
      }
      for (let j = 2; j < poly.length; j++) {
        if (first) {
          ids[i] = poly[0]; ids[i + 1] = poly[j - 1]; ids[i + 2] = poly[j];
          first = false;
        } else tail.push(poly[0], poly[j - 1], poly[j]);
      }
    }
  }
  const index = new Uint32Array(ids.length + tail.length);
  index.set(ids); index.set(tail, ids.length);
  geo.setIndex(new T.BufferAttribute(index, 1));
  for (const [name, attr] of Object.entries(geo.attributes)) {
    const n = attr.itemSize;
    const values = new Float32Array((pos.count + cuts.length) * n);
    values.set(attr.array);
    cuts.forEach(({ a, b, t }, k) => {
      for (let j = 0; j < n; j++) {
        values[(pos.count + k) * n + j] = T.MathUtils.lerp(values[a * n + j], values[b * n + j], t);
      }
    });
    geo.setAttribute(name, new T.BufferAttribute(values, n));
  }

  // Preserve existing normals on the entire visible bank. Only the hidden
  // shoulder slopes down; no open bottom, lowered light, or floating water.
  const seated = geo.getAttribute('position');
  for (let i = 0; i < seated.count; i++) {
    const radius = i < pos.count ? r[i] : cuts[i - pos.count].radius;
    if (radius >= outside) continue;
    const original = seated.getY(i);
    const weight = T.MathUtils.smoothstep(radius, inside, outside);
    seated.setY(i, T.MathUtils.lerp(Math.min(original, y + 0.43), original, weight));
  }
}

// Give only the two shore lanterns and the drum a keyed-in foot. Repurpose
// the extra row as the original lower edge, then extend straight down. This
// keeps the entire old exposed profile, UVs, light positions and draw count.
export function keyStoneFoot(stone: T.CylinderGeometry, drop: number): T.CylinderGeometry {
  const { height, radiusBottom: bottom, radialSegments: sides } = stone.parameters;
  if (drop <= 0) return stone;

  const { position, normal, uv } = stone.attributes;
  const row = sides + 1, low = -height / 2 - drop;
  for (let j = 0; j < row; j++) {
    const seam = row + j, foot = seam + row;
    position.setXYZ(seam, position.getX(foot), position.getY(foot), position.getZ(foot));
    uv.setY(seam, 0);
    position.setY(foot, low);
    normal.setXYZ(foot, position.getX(foot) / bottom, 0, position.getZ(foot) / bottom);
    uv.setY(foot, -drop / height);
  }
  for (let j = 3 * row; j < position.count; j++) {
    if (normal.getY(j) < 0) position.setY(j, low); // bottom cap on a closed plinth
  }
  return stone;
}
