// Gu Yue academy: timber cuts and a four-plane tiled roof. All dimensions are metres.
// Keep the stock PBR materials and static batcher; no new shader, pass or texture.
import * as THREE from 'three';

export const ACADEMY = { rotation: Math.PI * 0.42, width: 11.2, depth: 7.4, wallH: 3.3, lift: 1.5, stairRun: 1.85 } as const;

type Timber = THREE.MeshStandardMaterial;
type Palette = { darkWood: Timber; pillarWood: Timber; roofTile: Timber; bronze: Timber };

/** A narrow post should show a cut from one plank, not a miniature version of the
 * entire floor texture. The three original wood scans have grain running along U. */
export function dressTimber(geometry: THREE.BoxGeometry, material: Timber, seed: number): void {
  const { width, height, depth } = geometry.parameters;
  const uv = geometry.getAttribute('uv');
  const repeat = material.map?.repeat;
  const uOffset = ((seed * 0.754877666) % 1) + 1;
  const vOffset = ((seed * 0.569840291) % 1) + 1;
  for (let i = 0; i < uv.count; i++) {
    // BoxGeometry pairs: +/-X expose depth x height, +/-Y width x depth, +/-Z width x height.
    const axis = Math.floor(i / 8);
    const w = axis === 0 ? depth : width, h = axis === 1 ? depth : height;
    const u = uv.getX(i), v = uv.getY(i);
    const along = w >= h ? u * w : v * h;
    const across = w >= h ? v * h : (1 - u) * w;
    uv.setXY(i, (uOffset + along / 2.45) / (repeat?.x ?? 1), (vOffset + across / 2.45) / (repeat?.y ?? 1));
  }
}

/** Piecewise hip curves share every boundary sample so there are no cracks where the
 * roof turns upward. The edge apron closes all the way down to the horizontal soffit. */
export function academyRoof(width: number, depth: number, height: number, mats: Palette): THREE.Group {
  const root = new THREE.Group();
  const x = width / 2, z = depth / 2, ridge = x * 0.62, courses = 12;
  const corners = [[-1, 1], [1, 1], [1, -1], [-1, -1]] as const;
  const p = (index: number, t: number, u = 0) => {
    const a = corners[index], b = corners[(index + 1) % 4];
    const ax = THREE.MathUtils.lerp(a[0], b[0], u), az = THREE.MathUtils.lerp(a[1], b[1], u);
    const lift = 0.44 * Math.pow(Math.abs(ax * az), 3) * (1 - t) ** 3;
    return new THREE.Vector3(ax * THREE.MathUtils.lerp(x, ridge, t),
      0.17 + height * t ** 1.48 + lift, az * z * (1 - t));
  };
  const beam = (a: THREE.Vector3, b: THREE.Vector3, w: number, h: number, mat: Timber) => {
    const delta = b.clone().sub(a);
    const geometry = new THREE.BoxGeometry(w, h, delta.length() + 0.016);
    if (mat !== mats.roofTile) {
      dressTimber(geometry, mat, root.children.length);
    } else {
      // Cut the edge and ridge from the same 2.4 m scan as the slopes.
      // Default box UVs formerly squeezed two full scans onto every 9 cm lip.
      const axis = Math.abs(delta.x) > Math.abs(delta.z) ? 'x' : 'z';
      const origin = (a[axis] + b[axis]) / 2, sign = Math.sign(delta[axis]) || 1;
      const uv = geometry.getAttribute('uv'), pos = geometry.getAttribute('position');
      for (let i = 0; i < uv.count; i++) {
        const face = Math.floor(i / 8); // +/-X, +/-Y, +/-Z
        const along = face === 2 ? pos.getX(i) : sign * pos.getZ(i);
        const across = face === 1 ? pos.getX(i) : pos.getY(i);
        uv.setXY(i, (origin + along) / 4.8, 0.125 + across / 4.8);
      }
    }
    const mesh = new THREE.Mesh(geometry, mat);
    mesh.position.lerpVectors(a, b, 0.5);
    mesh.lookAt(b);
    mesh.castShadow = mesh.receiveShadow = true;
    root.add(mesh);
  };
  const soffit = new THREE.Mesh(new THREE.BoxGeometry(width, 0.15, depth), mats.darkWood);
  soffit.position.y = 0.015;
  dressTimber(soffit.geometry, mats.darkWood, 3);
  soffit.castShadow = soffit.receiveShadow = true;
  root.add(soffit);

  for (let side = 0; side < 4; side++) {
    const n = side % 2 ? 12 : 16;
    const vertices: number[] = [], uvs: number[] = [], indices: number[] = [];
    for (let row = 0; row <= courses; row++) {
      const t = row / courses;
      for (let j = 0; j <= n; j++) {
        const v = p(side, t, j / n);
        vertices.push(v.x, v.y, v.z);
        // Same tile width all along the eaves. The existing tile material repeats twice per UV.
        uvs.push((side % 2 ? v.z : v.x) / 4.8, t * Math.hypot(side % 2 ? x - ridge : z, height) / 4.8);
        if (row < courses && j < n) {
          const i = row * (n + 1) + j;
          indices.push(i, i + 1, i + n + 1);
          if (row + 1 < courses || side % 2 === 0) indices.push(i + 1, i + n + 2, i + n + 1);
        }
        if (row === 0 && j < n) {
          const b = p(side, 0, (j + 1) / n);
          const apron = new THREE.BoxGeometry(0.13, 1, v.distanceTo(b) + 0.008);
          // Shape both ends to the swept eave, keeping the sill horizontal.
          const pos = apron.getAttribute('position');
          for (let k = 0; k < pos.count; k++) {
            const end = pos.getZ(k) > 0 ? b : v;
            pos.setY(k, pos.getY(k) > 0 ? end.y : 0.02);
          }
          apron.computeVertexNormals();
          dressTimber(apron, mats.pillarWood, side * n + j);
          const board = new THREE.Mesh(apron, mats.pillarWood);
          board.position.lerpVectors(v, b, 0.5).setY(0);
          board.rotation.y = side * Math.PI / 2 + Math.PI / 2;
          board.castShadow = board.receiveShadow = true;
          root.add(board);
          beam(v, b, 0.18, 0.09, mats.roofTile);
        }
      }
    }
    const surface = new THREE.BufferGeometry();
    surface.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
    surface.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    surface.setIndex(indices);
    surface.computeVertexNormals();
    const roof = new THREE.Mesh(surface, mats.roofTile);
    roof.castShadow = roof.receiveShadow = true;
    root.add(roof);
    // Fired-clay hip caps and a suspended bronze corner bell.
    for (let row = 0; row < courses; row++) {
      beam(p(side, row / courses), p(side, (row + 1) / courses), 0.19, 0.18, mats.roofTile);
    }
    const corner = p(side, 0).multiply(new THREE.Vector3(0.975, 0, 0.975));
    const bell = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.113, 0.16, 8), mats.bronze);
    bell.position.copy(corner).y = -0.34;
    root.add(bell);
    const cord = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.28, 5), mats.darkWood);
    cord.position.copy(corner).y = -0.14;
    root.add(cord);
  }
  const top = 0.17 + height;
  beam(new THREE.Vector3(-ridge, top, 0), new THREE.Vector3(ridge, top, 0), 0.33, 0.31, mats.roofTile);
  for (const sign of [-1, 1]) {
    beam(new THREE.Vector3(sign * (ridge - 0.26), top + 0.03, 0), new THREE.Vector3(sign * (ridge + 0.32), top + 0.3, 0), 0.31, 0.22, mats.roofTile);
  }
  for (let i = -12; i <= 12; i++) {
    const rafterX = i * (x - 0.22) / 12;
    beam(new THREE.Vector3(rafterX, -0.09, -z - 0.03), new THREE.Vector3(rafterX, -0.09, z + 0.03), 0.105, 0.12, mats.pillarWood);
  }
  return root;
}
