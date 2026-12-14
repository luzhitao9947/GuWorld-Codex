import * as THREE from 'three';

type Point = [number, number, number];

// Each sweep is a tapered, flattened strand bundle. The transported frame turns with the comb path.
function lock(points: Point[], radius: number, depth: number, variation: number): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(points.map(p => new THREE.Vector3(...p)));
  const segments = 18;
  const sides = 9;
  const vertices: number[] = [], uv: number[] = [], shade: number[] = [], indices: number[] = [];
  const frame = curve.computeFrenetFrames(segments, false);
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const center = curve.getPointAt(t);
    const fullness = Math.max(0.032, Math.pow(Math.sin(Math.PI * t), 0.53) * (1.15 - 0.38 * t));
    for (let j = 0; j <= sides; j++) {
      const a = j * Math.PI * 2 / sides;
      const w = Math.cos(a) * radius * fullness;
      const h = Math.sin(a) * depth * fullness;
      const vertex = center.clone().addScaledVector(frame.normals[i], w).addScaledVector(frame.binormals[i], h);
      vertices.push(vertex.x, vertex.y, vertex.z);
      uv.push(j / sides * radius * 210, t * 2.8);
      shade.push(variation * (0.81 + 0.19 * Math.cos(3 * a + 0.7 * t)));
      if (i && j) {
        const v = i * (sides + 1) + j;
        indices.push(v - sides - 2, v - sides - 1, v, v - sides - 2, v, v - 1);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(shade, 1));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

// Curved cards follow the scalp from the hairline to the gathering point. Individual fibres
// have different lengths and bends; both sides share a small, portable cutout atlas.
function fibreAtlas() {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  let seed = 82711;
  function random() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  for (let i = 0; i < 235; i++) {
    const x = 128 + (random() + random() - 1) * 120;
    const root = random() ** 1.6 * 62;
    const tip = 512 - random() ** 2 * 146;
    const bend = random() * 32 - 16;
    const value = 11 + Math.floor(random() ** 3 * 41);
    ctx.strokeStyle = 'rgb(' + value + ',' + (value + 1) + ',' + (value + 4) + ')';
    ctx.lineWidth = 0.46 + random() * 1.38;
    ctx.beginPath();
    ctx.moveTo(x, root);
    ctx.bezierCurveTo(x + bend, 170, x - bend, 350, x + 0.45 * bend, tip);
    ctx.stroke();
  }
  const atlas = new THREE.CanvasTexture(canvas);
  atlas.colorSpace = THREE.SRGBColorSpace;
  atlas.anisotropy = 8;
  atlas.name = 'GuWorld_CombedHair';
  return atlas;
}

export function dressHair(head: THREE.Group, scalp: THREE.Mesh, cord: THREE.Material, isFang: boolean, tied: boolean) {
  const points: number[] = [], uvs: number[] = [], indices: number[] = [], normals: number[] = [];
  const origin = new THREE.Vector3(0, 0.025, -0.017);
  const ray = new THREE.Raycaster();
  const sample = (angle: number, elevation: number, lift: number) => {
    const along = Math.cos(elevation);
    const normal = new THREE.Vector3(Math.sin(angle) * along, Math.sin(elevation), Math.cos(angle) * along);
    const direction = normal.clone().multiply(new THREE.Vector3(0.082, 0.109, 0.104));
    ray.set(origin.clone().addScaledVector(direction, 2.5), direction.clone().normalize().negate());
    const hit = ray.intersectObject(scalp, false)[0];
    // Keep the side sections above the ear even when a radial ray grazes the clipped scalp.
    const surface = hit?.point ?? direction.add(origin);
    return surface.addScaledVector(normal, lift);
  };
  function card(path: THREE.Vector3[], width: number, vertical = false) {
    const curve = new THREE.CatmullRomCurve3(path);
    const start = points.length / 3;
    const steps = 18;
    let last = new THREE.Vector3();
    for (let j = 0; j <= steps; j++) {
      const t = j / steps;
      const p = curve.getPoint(t);
      const outward = p.clone().sub(origin).normalize();
      if (vertical) {
        const blend = THREE.MathUtils.smoothstep(t, 0.28, 0.72);
        outward.lerp(new THREE.Vector3(p.x * 4, 0, 1).normalize(), blend).normalize();
      }
      const tangent = curve.getTangent(t);
      const across = new THREE.Vector3().crossVectors(tangent, outward).normalize();
      const reverse = across.dot(last) < 0;
      if (reverse) across.negate();
      last = across;
      const span = width * (0.16 + 0.84 * Math.sin(t * Math.PI) ** 0.55) * (1 - THREE.MathUtils.smoothstep(t, 0.62, 1) * 0.88);
      for (const side of [-1, 0, 1]) {
        const n = outward.clone().addScaledVector(across, side * 0.14).normalize();
        const pos = p.clone().addScaledVector(across, side * span).addScaledVector(outward, side === 0 ? span * 0.09 : 0);
        points.push(pos.x, pos.y, pos.z);
        normals.push(n.x, n.y, n.z);
        uvs.push((side + 1) / 2, 1 - t);
        if (j && side > -1) {
          const k = start + j * 3 + side + 1;
          if (reverse) indices.push(k - 4, k, k - 3, k - 4, k - 1, k);
          else indices.push(k - 4, k - 3, k, k - 4, k, k - 1);
        }
      }
    }
  }
  for (let j = 0; j < 88; j++) {
    const a = j * 2 * Math.PI / 88 - Math.PI;
    const side = Math.sign(a || 1);
    // Start above the clipped hairline. A ray missing the scalp at a temple used to
    // produce a row of pointed roots on bare skin.
    const root = 0.395 - 0.92 * THREE.MathUtils.smoothstep(Math.abs(a), 1.45, 2.56);
    const arc = [];
    for (let k = 0; k <= 9; k++) {
      const t = k / 9;
      const part = isFang ? -0.08 : 0.13;
      const sweep = (isFang ? 0.42 : 0.32) * Math.sin(Math.PI * t) * Math.tanh(3 * (a - part));
      const angle = a + sweep + 0.07 * Math.sin(3 * a + 3.4 * t);
      const rise = THREE.MathUtils.lerp(root, 1.56, t);
      const volume = 0.006 + 0.0032 * Math.sin(j * 17.3) + 0.0031 * Math.sin(a * 6 + 1.1);
      const p = sample(angle, rise, 0.0012 + volume * Math.sin(Math.PI * t));
      p.z -= 0.025 * t ** 3;
      arc.push(p);
    }
    card(arc, 0.013 + 0.002 * Math.sin(j * 6.7));
  }
  for (const side of [-1, 1]) {
    // Break the hard edge behind the ear with shorter, uneven locks at the nape.
    for (let j = 0; j < 17; j++) {
      const u = j / 16;
      const x = side * (0.069 - 0.024 * u + 0.002 * Math.sin(j * 2.7));
      const z = -0.045 - 0.049 * u;
      card([
        new THREE.Vector3(x, 0.040, z),
        new THREE.Vector3(x * 1.05, 0.002, z - 0.002),
        new THREE.Vector3(x * 0.99, -0.032 - u * 0.02, z - 0.009),
        new THREE.Vector3(x * 0.83, -0.066 - u * 0.023 + 0.012 * Math.sin(j * 1.72), z + 0.002),
      ], 0.0016 + 0.0007 * Math.cos(j));
    }
    for (let j = 0; j < 12; j++) {
      const u = j / 11;
      const x = side * (0.077 + 0.0021 * Math.sin(5.3 * j));
      card([
        new THREE.Vector3(side * 0.048, 0.082, 0.027),
        new THREE.Vector3(side * 0.071, 0.060, 0.031 - 0.023 * u),
        new THREE.Vector3(x, 0.025, 0.024 - 0.028 * u),
        new THREE.Vector3(x, 0.003, 0.016 - 0.013 * u),
        new THREE.Vector3(x - 0.002 * side, -0.027 + u * 0.022 + 0.006 * Math.sin(7 * j), 0.019 - 0.020 * u),
      ], 0.0031);
    }
    // A few loose strands cross the hairline at an angle instead of a horizontal row of roots.
    for (let i = 0; i < 10; i++) {
      const u = i / 9;
      const x = side * (0.002 + 0.036 * u) + (isFang ? -0.006 : 0.009);
      const drop = (isFang ? 0.024 : 0.011) * Math.sin(i * 11.34 + side);
      card([
        new THREE.Vector3(x, 0.09, 0.054),
        new THREE.Vector3(x * 0.86, 0.076, 0.080 - 0.009 * u),
        new THREE.Vector3(x + side * 0.004, 0.058 - 0.27 * drop, 0.087 - 0.013 * u),
        new THREE.Vector3(x + side * 0.018, 0.049 - drop, 0.086 - 0.018 * u),
        new THREE.Vector3(x + side * 0.029, 0.043 - drop, 0.079 - 0.025 * u),
      ], i % 3 === 0 ? 0.00068 : 0.00037, true);
    }
    for (let j = 0; j < 15; j++) {
      const t = j / 14;
      const spread = Math.sin(j * 17.8 + side) * 0.006;
      const part = isFang ? -0.007 : 0.017;
      const tip = (isFang ? -0.039 : 0.004) + 0.040 * Math.sin(1.37 * j + side);
      const x = 0.057 + 0.020 * t + spread;
      card([
        new THREE.Vector3(part + side * 0.027, 0.087, 0.040),
        new THREE.Vector3(part * 0.5 + side * (0.028 + 0.011 * t), 0.079 + spread, 0.070 - 0.010 * t),
        new THREE.Vector3(side * (0.044 + 0.022 * t), 0.056 + spread, 0.080 - 0.023 * t),
        new THREE.Vector3(side * x, 0.028 + tip * 0.27, 0.083 - 0.034 * t),
        new THREE.Vector3(side * (x - 0.005 + spread), tip, 0.087 - 0.037 * t),
      ], j % 4 === 0 ? 0.002 : 0.0052, true);
    }
    // Overlap the parting with a second swept layer that runs all the way into the tie.
    for (let i = 0; i < 14; i++) {
      const u = i / 13;
      const x = side * (0.003 + 0.032 * u);
      const d = 0.0022 * Math.sin(i * 8.72);
      card([
        new THREE.Vector3(x * 0.58, 0.046 + d, 0.069),
        new THREE.Vector3(x * 0.78, 0.061 + d, 0.084 - u * 0.004),
        new THREE.Vector3(x * 1.27, 0.087 + d, 0.075 - 0.016 * u),
        new THREE.Vector3(x * 1.18, 0.127 + d - 0.009 * u, 0.039),
        new THREE.Vector3(x * 0.89, 0.135 + d, -0.016),
        new THREE.Vector3(x * 0.6, 0.112, -0.075),
      ], 0.009);
    }
  }
  if (tied && !isFang) {
    const core = new THREE.Mesh(new THREE.SphereGeometry(0.037, 32, 22), scalp.material);
    core.scale.set(1.04, 0.83, 1.04);
    core.position.set(0, 0.139, -0.044);
    head.add(core);
    for (let i = 0; i < 18; i++) {
      const arc = [];
      for (let j = 0; j <= 12; j++) {
        const a = i * 2.4 + j * 0.48;
        const r = 0.015 + 0.017 * Math.sin(j * Math.PI / 12);
        arc.push(new THREE.Vector3(r * Math.cos(a), 0.116 + j * 0.0043 + 0.005 * Math.cos(i), -0.044 + r * Math.sin(a)));
      }
      card(arc, 0.007);
    }
    const binding = new THREE.Mesh(new THREE.TorusGeometry(0.031, 0.003, 8, 40), cord);
    binding.position.set(0, 0.135, -0.044);
    binding.rotation.x = Math.PI / 2 - 0.13;
    head.add(binding);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  const material = new THREE.MeshStandardMaterial({
    map: fibreAtlas(), alphaTest: 0.28, alphaToCoverage: true, side: THREE.DoubleSide,
    roughness: 0.84, metalness: 0,
  });
  const cards = new THREE.Mesh(geometry, material);
  cards.name = 'CombedHair';
  head.add(cards);
  return cards;
}

export function dressTail(upper: THREE.Group, lower: THREE.Group, hair: THREE.Material, isFang: boolean): void {
  for (let i = 0; i < 11; i++) {
    const a = i * 2.4;
    const x = Math.cos(a) * 0.022;
    const z = Math.sin(a) * 0.015;
    const end = isFang ? 0.29 : 0.23;
    const top = new THREE.Mesh(lock([[0, 0.023, 0], [x, -0.04, z], [x * 1.35, -0.126, z - 0.01],
      [x * 0.9, -0.198, z], [x, -0.241, z]], 0.012, 0.009, 0.93 + 0.22 * Math.cos(a)), hair);
    const bottom = new THREE.Mesh(lock([[x, 0.036, z], [x * 0.9, -0.024, z], [x * 1.38, -end * 0.49, z - 0.009],
      [x * 1.6, -end + 0.025 * Math.sin(a), z * 1.2]], 0.012, 0.009, 0.8), hair);
    upper.add(top);
    lower.add(bottom);
  }
}
