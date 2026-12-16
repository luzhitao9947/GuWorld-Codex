// Opt-in joinery for the two outer compounds and the five farmhouses only.
// Decorative geometry sits on the existing walls / overhead; no new doors,
// walkable platforms, point-light slots or character/encounter state.
import * as T from 'three';
import { member, strut, type Frame } from './settlementRoof';
import { strawTexture, type TextureLibrary } from './textures';
import type { Mats } from './architecture';

export interface Settlement extends Frame {
  straw?: T.MeshStandardMaterial;
  pinLamp?: (side: number, worldCentre: T.Vector3) => void;
}

function tint(src: T.MeshStandardMaterial, tint: number) {
  const m = src.clone();
  m.color.setHex(tint);
  return m;
}

export function settlementPalette(m: Mats, tex: TextureLibrary) {
  const dusk = { value: 0 };
  // Contact colour on the carved porch timbers directly under the two
  // existing lamp shades. All coordinates are captured before batching.
  // The effect dies at 2.4m; neither the roof, the ground nor other sites
  // share this material. No new light, sprite, bloom, exposure or shadow pass.
  function hall(district: 'xiong' | 'bai'): Settlement {
    const xiong = district === 'xiong';
    const accent = xiong ? tint(m.pillarWood, 0xe78760) : tint(m.plaster, 0x668a9a);
    const timber = tint(m.darkWood, xiong ? 0xf2c197 : 0xcbd6dd);
    const left = { value: new T.Vector3() }, right = { value: new T.Vector3() };
    for (const mat of [accent, timber]) {
      mat.customProgramCacheKey = () => 'outer-porch-timber-1';
      mat.onBeforeCompile = shader => {
        Object.assign(shader.uniforms, { uPorchDusk: dusk, uPorchLeft: left, uPorchRight: right });
        shader.vertexShader = 'varying vec3 vPorchWorld;\n' +
          shader.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\nvPorchWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;');
        shader.fragmentShader = /* glsl */ `
          varying vec3 vPorchWorld;
          uniform float uPorchDusk;
          uniform vec3 uPorchLeft;
          uniform vec3 uPorchRight;
          float timberGlow(vec3 point, vec3 n) {
            vec3 v = point - vPorchWorld;
            float d = dot(v, v);
            return (1. - smoothstep(0.0, 5.76, d)) * max(0., dot(n,v)) / ((0.32 + d)*sqrt(max(d,0.001)));
          }
        ` + shader.fragmentShader.replace('#include <lights_fragment_maps>', /* glsl */ `
          #include <lights_fragment_maps>
          vec3 grainNormal = inverseTransformDirection(normal, viewMatrix);
          float lampReturn = timberGlow(uPorchLeft,grainNormal) + timberGlow(uPorchRight,grainNormal);
          reflectedLight.indirectDiffuse += diffuseColor.rgb * vec3(1.0,0.40,0.13) * lampReturn * (1.25*uPorchDusk);
        `);
      };
    }
    return { district, timber, accent, tiles: m.roofTile,
      pinLamp: (side, point) => (side < 0 ? left : right).value.copy(point) };
  }
  const village: Settlement = {
    district: 'village', timber: m.darkWood, accent: m.bambooWall, tiles: m.roofTile,
    straw: new T.MeshStandardMaterial({ map: strawTexture(tex), color: 0xffdf9e, roughness: 0.95 }),
  };
  return { xiong: hall('xiong'), bai: hall('bai'), village, update(k: number) { dusk.value = T.MathUtils.clamp(k, 0, 1); } };
}

type House = { width: number; depth: number; wallH: number; floors?: number; deckLift?: number; household?: number };

function upperLight(parent: T.Group, m: Mats, frame: Settlement, y: number, z: number) {
  const { timber, accent } = frame;
  const fan = frame.district === 'bai';
  const paper = new T.Mesh(fan ? new T.CircleGeometry(0.95, 32) : new T.PlaneGeometry(1.4, 1.4), m.windowPaper);
  paper.position.set(0, y, z + 0.05);
  if (!fan) paper.rotation.z = Math.PI / 4;
  paper.receiveShadow = true;
  parent.add(paper);
  if (fan) {
    const rim = new T.Mesh(new T.TorusGeometry(0.99, 0.086, 6, 32), accent);
    rim.position.set(0, y, z + 0.103);
    rim.castShadow = rim.receiveShadow = true;
    parent.add(rim);
    for (const i of [-2, -1, 0, 1, 2]) {
      const x = i * 0.30;
      member(parent, timber, 0.044, 2 * Math.sqrt(0.97 ** 2 - x ** 2), 0.06, x, y, z + 0.10);
    }
    member(parent, accent, 2.28, 0.14, 0.28, 0, y - 1.08, z + 0.08);
  } else {
    // Interlocking lozenges under a deep, stepped ancestral lintel.
    for (const s of [-1, 1]) for (const t of [-1, 1]) {
      for (const edge of [0.54, 1.05]) strut(parent, edge < 1 ? timber : accent, edge < 1 ? 0.065 : 0.16,
        new T.Vector3(s * edge, y, z + 0.12), new T.Vector3(0, y + t * edge, z + 0.12));
    }
    for (const s of [-1, 1]) member(parent, timber, 1.72, 0.13, 0.28, 0, y + s * 1.13, z + 0.07);
  }
}

function barnRacks(g: T.Group, h: House, m: Mats, frame: Settlement, floor: number) {
  const { timber, straw, accent } = frame;
  const n = h.household ?? 0, side = n % 2 ? -1 : 1;
  const z = h.depth / 2;
  const x = side * (1.85 + (n % 3) * 0.14);
  // Shallow trays on the wall under the rear eaves where two of the
  // houses turn their backs to the yard. The bindings and screen are
  // recessed inside the existing wall clearance, not free-standing.
  for (const face of [-1, 1]) {
    const rack = new T.Group();
    rack.rotation.y = face === 1 ? 0 : Math.PI;
    rack.position.set(face * x, floor + 1.18, face * z);
    g.add(rack);
    if (face > 0) {
      const awning = member(rack, accent, 1.94, 0.085, 0.66, 0, 0.81, 0.28);
      awning.rotation.x = 0.26;
      for (const dx of [-0.75, 0.75]) strut(rack, timber, 0.07, new T.Vector3(dx, 0.4, 0), new T.Vector3(dx, 0.71, 0.48));
      continue;
    }
    member(rack, timber, 2.22, 0.09, 0.12, 0, 0.79, 0.08);
    for (const j of [-1, 1]) {
      const r = j === side ? 0.49 : 0.38, dx = j * 0.53, dy = j * 0.088;
      member(rack, timber, 0.028, 0.8 - dy, 0.03, dx, 0.4 + dy / 2, 0.076);
      const tray = new T.Mesh(new T.CircleGeometry(r, 18), j === side ? straw! : accent);
      tray.position.set(dx, dy, 0.113);
      tray.rotation.z = n * 0.44 + j;
      tray.receiveShadow = true;
      const rim = new T.Mesh(new T.TorusGeometry(r, 0.042, 4, 18), timber);
      rim.position.set(dx, dy, 0.13);
      rim.castShadow = rim.receiveShadow = true;
      rack.add(tray, rim);
    }
  }
  // Bound sheaves on the beam below the opposite window. The alternate
  // lengths distinguish households without changing the worker RNG stream.
  const hooks = n % 3 + 3;
  const board = new T.Group();
  board.position.set(-x, floor + 0.45, z + 0.051);
  g.add(board);
  member(board, timber, 1.48, 0.06, 0.22, 0, 0.24, 0);
  for (let i = 0; i < hooks; i++) {
    const dx = (i - (hooks - 1) / 2) * 0.24, len = 0.37 + 0.08 * ((n + i) % 3);
    const sheaf = new T.Mesh(new T.CylinderGeometry(0.05, 0.13, len, 6), straw!);
    sheaf.position.set(dx, 0.26 - len / 2, 0.030);
    sheaf.rotation.z = dx * 0.28;
    sheaf.castShadow = sheaf.receiveShadow = true;
    board.add(sheaf);
    member(board, timber, 0.14, 0.042, 0.15, dx, 0.16, 0.034);
  }
}

export function dressHouse(g: T.Group, opts: House, m: Mats, frame: Settlement) {
  const { district, timber, accent } = frame;
  const w = opts.width, d = opts.depth, h = opts.wallH;
  const floor = (opts.deckLift ?? 1.45) + 0.13;
  const door = Math.min(2.38, h * 0.78);
  const upper = (opts.floors ?? 1) > 1;
  const xiong = district === 'xiong', farm = district === 'village';
  const z = d * 0.5;
  member(g, accent, 0.056, door, 0.039, 0, floor + door / 2, z + 0.195);
  for (const a of [0.12, door - 0.12]) member(g, accent, 1.75, 0.105, 0.045, 0, floor + a, z + 0.192);
  for (const side of [-1, 1]) {
    member(g, accent, 0.14, door + 0.09, 0.15, side * 0.947, floor + door / 2, z + 0.134);
    if (upper) {
      const edge = (w + 1.5) * 0.48, front = (d + 1.9) * 0.48;
      const span = (w + 1.5) * 0.34;
      member(g, timber, span, 0.09, 0.102, side * (edge - span / 2), floor + 0.33, front);
      for (let i = 0; i < 6; i++) {
        const x = side * (edge - span * (i + 0.55) / 6);
        const slat = member(g, accent, xiong ? 0.14 : 0.064, xiong ? 0.58 : 0.41, 0.08, x, floor + 0.54, front);
        slat.rotation.z = xiong ? side * (i % 2 ? -0.69 : 0.69) : 0;
      }
    }
  }
  if (farm) barnRacks(g, opts, m, frame, floor);
  for (let level = 0; level < (upper ? 2 : 1); level++) {
    const k = level === 0 ? 1 : 0.88;
    const x = w * k / 2, front = z * k, band = floor + level * h;
    const eave = band + h * k - (xiong ? 0.41 : 0.36);
    const width = x * 2 + (upper ? 1.2 : 0.56);
    if (level) upperLight(g, m, frame, band + h * k * 0.505, front);
    for (const face of [-1, 1]) {
      const offset = face * (front + (upper ? 0.39 : 0.124));
      member(g, timber, width, xiong ? 0.21 : 0.15, 0.22, 0, eave, offset);
      for (const rafter of [-0.94, -0.57, -0.24, 0, 0.24, 0.57, 0.94]) {
        // Leave an uninterrupted pocket for the plaque and its upper edge.
        if (upper && !level && face > 0 && Math.abs(rafter * x) < 1.40) continue;
        const tail = member(g, timber, 0.11, 0.15, 1.18, rafter * x, eave + 0.134, face * (front + 0.43));
        tail.rotation.x = face * 0.205;
      }
      for (const side of [-1, 1]) {
        const xx = side * (x - 0.28), base = level ? band + 0.04 : band;
        const radius = upper ? (xiong ? 0.155 : 0.105) : 0.084;
        member(g, accent, radius * 2, eave - base, radius * 2, xx, (eave + base) * 0.5, offset);
        if (upper) {
          member(g, timber, 0.67, 0.15, 0.43, xx, eave - 0.17, offset);
          member(g, timber, 0.96, 0.11, 0.56, xx, eave - 0.065, offset);
          strut(g, accent, radius * 0.93, new T.Vector3(xx, eave - 0.74, offset),
            new T.Vector3(xx - side * 0.98, eave - 0.025, offset));
        }
      }
    }
    // The internal piers bear the sign, not the paper panes. A pair of
    // narrower, uninterrupted uprights continues up into the second bay.
    if (upper) for (const side of [-1, 1]) {
      const pier = side * (level ? 1.45 : 1.69), depth = front + (level ? 0.2 : 0.48);
      member(g, accent, xiong ? 0.29 : 0.165, eave - band, 0.21, pier, (eave + band) / 2, depth);
      member(g, timber, 0.67, 0.15, 0.34, pier, eave - 0.115, depth);
      if (!level) member(g, timber, 0.1, 0.48, 0.59, side * 1.17, eave - 0.12, front + 0.634);
    }
  }
}
