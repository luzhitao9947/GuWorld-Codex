// Gu Yue academy: one paper atlas, two sheltered waylights on the existing newels,
// and low-frequency indirect light on the receiver surfaces of this building only.
import * as THREE from 'three';
import { Rng } from '../engine/rng';
import { ACADEMY, dressTimber } from './academy';
import type { TextureLibrary } from './textures';

type Finish = THREE.MeshStandardMaterial;
type Palette = { pillarWood: Finish; darkWood: Finish; woodFloor: Finish; windowPaper: Finish; lanternMat: Finish };

const deck = ACADEMY.lift + 0.13;
const front = (ACADEMY.depth + 1.9) / 2;
const foot = front + ACADEMY.stairRun;
const axis = 1.144; // Leave the original 2.05 m between the inner faces of the newels.
const shadeHeight = 0.99;
const paperCuts = 6;

/** Mulberry paper stretched behind vertical muntins. The fibre, lattice and
 * back-light mask are sampled together so the fine members survive mipmapping.
 * Cuts: sunward classroom, near bay, store, pendant, shaded classroom, newel. */
function paperAtlas(lib: TextureLibrary) {
  const seed = new Rng(141210);
  return lib.proceduralSized('academy-paper', paperCuts * 256, 256, (ctx, _, h) => {
    for (let cell = 0; cell < paperCuts; cell++) {
      ctx.save();
      ctx.translate(cell * h, 0);
      ctx.beginPath(); ctx.rect(0, 0, h, h); ctx.clip();
      const shade = cell === 3 || cell === 5;
      const [cx, cy] = [[91, 147], [188, 167], [68, 178], [136, 133], [178, 167], [124, 116]][cell];
      const field = ctx.createRadialGradient(cx, cy, 8, cx, cy, shade ? 145 : 225);
      field.addColorStop(0, ['#f1ddaf', '#e1c397', '#a6997f', '#ffe49b', '#ddc499', '#ecd8ac'][cell]);
      field.addColorStop(0.52, ['#c2a980', '#b7a07a', '#716958', '#c87c3f', '#998a70', '#ccb287'][cell]);
      field.addColorStop(1, cell === 3 ? '#7e3219' : cell === 5 ? '#927253' : '#554436');
      ctx.fillStyle = field; ctx.fillRect(0, 0, h, h);
      for (let i = 0; i < 3400; i++) {
        ctx.fillStyle = i % 3 ? 'rgba(74,39,21,.14)' : 'rgba(255,255,230,.19)';
        ctx.fillRect(seed.next() * h, seed.next() * h, seed.range(0.6, 4.8), seed.range(0.5, 1.7));
      }
      if (cell === 5) {
        ctx.fillStyle = 'rgba(66,38,20,0.75)';
        for (const y of [40, h - 44]) ctx.fillRect(0, y, h, 5);
      } else if (shade) {
        ctx.fillStyle = 'rgba(91,33,18,.45)';
        for (let i = 1; i < 12; i++) ctx.fillRect(0, i * h / 12, h, 2.6);
        for (let i = 0; i < 8; i++) ctx.fillRect(i * h / 8, 0, 2, h);
      } else {
        // A broad uninterrupted paper centre, with offset short keys at the
        // transoms. No repeated diamond stamps or painted-on reflections.
        ctx.fillStyle = '#261a12';
        const count = cell === 1 ? 10 : cell === 2 ? 6 : 8;
        const edge = cell === 1 ? 38 : cell === 2 ? 67 : 54;
        for (let i = 1; i < count; i++) {
          const w = i * 2 === count ? 10 : 4;
          ctx.fillRect(i * h / count - w / 2, 0, w, h);
        }
        for (const y of [edge, h - 42]) {
          ctx.fillRect(0, y - 3, h, 6);
          const sign = y === edge ? -1 : 1;
          for (let i = 0; i < count; i++) {
            const left = i * h / count + 8;
            const right = (i + 1) * h / count - 8;
            for (const x of [left, right]) ctx.fillRect(x - 1.5, y, 3, sign * 16);
            ctx.fillRect(left, y + sign * 16 - 1.5, right - left, 3);
          }
        }
        if (cell === 2) ctx.fillRect(0, 135, h, 8);
      }
      ctx.strokeStyle = '#21160e'; ctx.lineWidth = shade ? 8 : 20;
      ctx.strokeRect(0, 0, h, h);
      ctx.restore();
    }
  });
}

export function paperCut(geometry: THREE.BufferGeometry, cell: number, mirror = false) {
  const uv = geometry.getAttribute('uv');
  for (let i = 0; i < uv.count; ++i) {
    const u = mirror ? 1 - uv.getX(i) : uv.getX(i);
    uv.setX(i, (cell + 0.012 + 0.976 * u) / paperCuts);
  }
  return geometry;
}

/** Each school keeps its own material instances. Never change the other
 * village houses when the sun goes down; do not animate shared textures. */
export function academyPaper(tex: TextureLibrary) {
  const map = paperAtlas(tex);
  const windowPaper = new THREE.MeshStandardMaterial({
    map, emissiveMap: map, emissive: 0xffaa68, emissiveIntensity: 0, roughness: 0.93,
  });
  const lanternMat = new THREE.MeshStandardMaterial({
    map, emissiveMap: map, emissive: 0xffae5b, emissiveIntensity: 0, roughness: 0.85,
  });
  const night = { value: 0 };
  return {
    windowPaper, lanternMat, night,
    update(lampMix: number) {
      // lampMix already has a smooth solar falloff. Link the reflected and
      // transmitted components even on a time skip or when the scene loads.
      night.value = THREE.MathUtils.clamp(lampMix, 0, 1);
      windowPaper.emissiveIntensity = 0.018 + 0.64 * night.value;
      lanternMat.emissiveIntensity = 0.032 + 1.92 * night.value;
    },
  };
}

/** Pick the paper cut before the static pass, using school-local bay centres.
 * The front and side windows retain their exact positions, sizes and posts. */
export function fitAcademyPaper(root: THREE.Group, paper: Finish) {
  root.updateMatrixWorld(true);
  const toLocal = root.matrixWorld.clone().invert();
  const centre = new THREE.Vector3();
  root.traverse(node => {
    if (!(node instanceof THREE.Mesh) || node.material !== paper || !(node.geometry instanceof THREE.PlaneGeometry)) return;
    centre.setFromMatrixPosition(node.matrixWorld).applyMatrix4(toLocal);
    const frontWall = Math.abs(centre.x) < ACADEMY.width / 2;
    const cell = frontWall ? (centre.x > 1 ? 4 : 0) : (centre.z > 0 ? 1 : 2);
    paperCut(node.geometry, cell, centre.x > 0);
  });
}

/** Trim the ceremonial door and crown the lower rail posts. All new low
 * members sit over the existing posts or against the existing door face. */
export function academyThreshold(m: Palette, bottomY: number) {
  const root = new THREE.Group();
  root.name = 'GuWorld.AcademyThreshold';
  const add = (geo: THREE.BufferGeometry, mat: Finish, x: number, y: number, z: number) => {
    const part = new THREE.Mesh(geo, mat);
    part.position.set(x, y, z);
    part.receiveShadow = true;
    part.castShadow = mat !== m.windowPaper && mat !== m.lanternMat;
    root.add(part);
    return part;
  };
  const rail = (mat: Finish, w: number, h: number, d: number, x: number, y: number, z: number) => {
    const geo = new THREE.BoxGeometry(w, h, d);
    dressTimber(geo, mat, root.children.length + 7);
    return add(geo, mat, x, y, z);
  };
  const face = ACADEMY.depth / 2 + 0.21;
  const signY = ACADEMY.lift + ACADEMY.wallH - 0.55;
  const signZ = ACADEMY.depth / 2 + 0.90;
  for (const sign of [-1, 1]) {
    const x = axis * sign;
    const y = bottomY + shadeHeight;
    // A short, weather-shedding timber cap with a light inside, not a
    // billboard. The shoe extends back to the handrail joint.
    rail(m.darkWood, 0.228, 0.072, 0.228, x, y - 0.137, foot);
    add(paperCut(new THREE.BoxGeometry(0.153, 0.21, 0.153), 5), m.windowPaper, x, y, foot);
    for (const u of [-0.078, 0.078]) for (const v of [-0.078, 0.078]) {
      rail(m.darkWood, 0.018, 0.22, 0.018, x + u, y, foot + v);
    }
    rail(m.darkWood, 0.199, 0.034, 0.199, x, y + 0.12, foot);
    const cap = new THREE.CylinderGeometry(0.055, 0.16, 0.067, 4, 1, false, Math.PI / 4);
    add(cap, m.pillarWood, x, y + 0.163, foot);
    rail(m.darkWood, 0.064, 0.031, 0.064, x, y + 0.21, foot);

    // Keep the centre seam and both rings visible. Paper sits between
    // the original upper rails instead of putting a light over the door.
    add(new THREE.PlaneGeometry(0.77, 0.35), m.windowPaper, sign * 0.46, deck + 2.05, face);
    for (const offset of [0.096, 0.835]) {
      rail(m.pillarWood, 0.036, 2.12, 0.036, sign * offset, deck + 1.19, face + 0.013);
    }
    for (const offset of [0.19, 0.72]) {
      rail(m.pillarWood, 0.03, 0.97, 0.028, sign * offset, deck + 1.23, face + 0.006);
    }
    for (const h of [0.74, 1.72]) {
      rail(m.pillarWood, 0.56, 0.035, 0.032, sign * 0.455, deck + h, face + 0.006);
    }
    rail(m.darkWood, 0.095, 0.63, 0.18, sign * 1.337, signY, signZ);
    rail(m.pillarWood, 2.83, 0.062, 0.186, 0, signY + sign * 0.33, signZ);
  }
  return root;
}

// A compact analytic light map. Evaluate in the building frame, not the
// camera or a batch's pivot. Indirect irradiance is modulated by the PBR
// albedo and occlusion in Three's standard lighting path. No full-screen
// work, no emissive wood, no extra lights competing with the six live slots.
export function shelterLight(mat: Finish, worldToSchool: THREE.Matrix4, night: { value: number }, bottomY: number) {
  const station = new THREE.Vector3(axis, bottomY + shadeHeight, foot);
  const fixture = new THREE.Vector3(ACADEMY.width * 0.36, ACADEMY.lift + ACADEMY.wallH - 0.66, ACADEMY.depth / 2 + 1.1);
  mat.customProgramCacheKey = () => 'academy-indirect-v1';
  mat.onBeforeCompile = shader => {
    shader.uniforms.uSchoolFromWorld = { value: worldToSchool };
    shader.uniforms.uNewel = { value: station };
    shader.uniforms.uEave = { value: fixture };
    shader.uniforms.uSchoolNight = night;
    shader.vertexShader = /* glsl */ `
      uniform mat4 uSchoolFromWorld;
      varying vec3 vSchool;
    ` + shader.vertexShader.replace('#include <project_vertex>', /* glsl */ `
      #include <project_vertex>
      vSchool = (uSchoolFromWorld * modelMatrix * vec4(transformed, 1.0)).xyz;
    `);
    shader.fragmentShader = /* glsl */ `
      varying vec3 vSchool;
      uniform vec3 uNewel;
      uniform vec3 uEave;
      uniform float uSchoolNight;
      float guPool(vec3 delta, vec3 invSize) {
        vec3 q = delta * invSize;
        float gain = max(0.0, 1.0 - dot(q,q));
        return gain * gain;
      }
    ` + shader.fragmentShader.replace('#include <roughnessmap_fragment>', /* glsl */ `
      #include <roughnessmap_fragment>
      vec3 bay = vec3(abs(vSchool.x), vSchool.yz);
      // Rain reaches the front steps and the deck lip, not the covered wall.
      float drip = smoothstep(4.36,5.95,bay.z) * (1.0 - smoothstep(1.65,2.1,bay.y))
                 * (1.0 - smoothstep(8.55,9.4,bay.z));
      float wear = 1.0 - smoothstep(0.52,1.25,bay.x);
      // Narrow polished tracks at the centre lighten in day; the clay and
      // outer fringe keep their old colour. No terrain or actor materials.
      float centre = wear * smoothstep(4.55,5.1,bay.z) * (1.0 - smoothstep(7.34,8.82,bay.z));
      diffuseColor.rgb *= 1.0 + (0.21 - 0.11 * uSchoolNight) * centre;
      roughnessFactor *= 1.0 - drip * (0.13 + 0.19 * wear);
      diffuseColor.rgb *= mix(vec3(1.0), vec3(0.86,0.92,0.95), drip * (1.0 - wear));
    `).replace('#include <lights_fragment_maps>', /* glsl */ `
      #include <lights_fragment_maps>
      float steps = guPool(vSchool-uNewel,vec3(0.47,0.51,0.41))
                  + guPool(vSchool-vec3(-uNewel.x,uNewel.yz),vec3(0.47,0.51,0.41));
      float flag = guPool(bay - vec3(uNewel.x * 0.93, uNewel.y - ${shadeHeight}, uNewel.z + 0.48),
                          vec3(0.56,2.15,0.50));
      float entrance = guPool(bay-vec3(0.0,2.83,3.96),vec3(0.45,0.43,0.52));
      float eaves = guPool(bay-uEave,vec3(0.34,0.27,0.42));
      float study = guPool(bay-vec3(5.84,2.97,1.81),vec3(0.61,0.46,0.38));
      float lower = guPool(bay-vec3(3.55,0.65,3.44),vec3(0.28,0.63,0.42));
      float side = guPool(bay-vec3(5.9,1.51,0.12),vec3(0.79,0.52,0.18));
      float rail = guPool(bay-vec3(6.03,2.19,-1.74),vec3(0.99,0.83,0.48));
      // Fill only the sheltered recesses. Keep the moonlit skirt cooler
      // and much fainter than the paper lights above it.
      vec3 bounce = vec3(0.32,0.46,0.65) * (1.48 * side + 0.41 * lower + 0.86 * rail);
      bounce += vec3(1.0,0.76,0.51) * (0.21 * eaves + 0.62 * entrance + 0.12 * study + 0.73 * steps * (1.0 - uSchoolNight));
      vec3 lamp = vec3(1.0,0.55,0.23) * (1.46 * steps + 1.53 * entrance + 1.48 * eaves + 0.92 * study);
      lamp += vec3(1.0,0.55,0.21) * 2.60 * flag;
      irradiance += bounce + lamp * uSchoolNight;
    `);
  };
}
