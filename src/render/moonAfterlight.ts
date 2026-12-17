// The mirrored direct moon edge leaves one physical ribbon and silver chips.
import * as THREE from 'three';
import { getGu } from '../data/guDefinitions';
import type { Projectile } from '../engine/combat';
import { walkSurfaceAt } from '../engine/terrain';

export const MOON_STATIONS = [0, 0.09, 0.30, 0.58, 0.86, 1] as const;
export const MOON_SILVER_CHIPS = 48;
const LANES = 32;
const HALF_SPAN = .441;
const TRAIL_METRES = 2.24; // 80 ms at 28 m/s, unchanged.
const SHADE_SCALE = .70;
function grain(i: number): number {
  // Slot-local art seed. Never consult wall time, the game RNG or Math.random.
  const t = Math.imul(i ^ 0x7f4a7c15, 0x45d9f3b);
  return ((Math.imul(t ^ (t >>> 16), 0x45d9f3b) >>> 0) % 65536) / 65536;
}
export function makeMoonRiftGeometry(blade: THREE.BufferGeometry): THREE.BufferGeometry {
  const src = blade.getAttribute('position'), uv0 = blade.getAttribute('uv');
  const rim: [number, number][] = [];
  // The direct lens reflects X. Its inner edge is now the aft lip.
  // Follow that actual authored lip rather than a guessed copy of the old bow.
  for (let i = 0; i < src.count / 2; i++) {
    if (uv0.getX(i) === 0 || uv0.getY(i) === 0 || uv0.getY(i) === 1) {
      rim.push([-src.getX(i) * SHADE_SCALE, src.getZ(i) * SHADE_SCALE]);
    }
  }
  const aft = (y: number): number => {
    let x = Infinity;
    for (let i = 1; i < rim.length; i++) {
      const [x0, y0] = rim[i - 1], [x1, y1] = rim[i];
      if ((y - y0) * (y - y1) <= 0 && Math.abs(y1 - y0) > 1e-7) {
        x = Math.min(x, THREE.MathUtils.lerp(x0, x1, (y - y0) / (y1 - y0)));
      }
    }
    if (!Number.isFinite(x)) throw new Error('Rear moon lip does not span the trail');
    return x;
  };
  const p: number[] = [], uv: number[] = [], fx: number[] = [], indices: number[] = [];
  const emit = (x: number, y: number, z: number, u: number, v: number, kind: number, phase: number, len: number, wid: number): void => {
    p.push(x, y, z); uv.push(u, v); fx.push(kind, phase, len, wid);
  };
  const tri = (a: number, b: number, c: number) => indices.push(a, b, c, a, c, b);
  const quad = (a: number, b: number, c: number, d: number) => { tri(a, b, c); tri(b, d, c); };
  for (let row = 0; row < MOON_STATIONS.length; row++) {
    for (let i = 0; i <= LANES; i++) {
      const v = i / LANES, y = (v * 2 - 1) * HALF_SPAN;
      emit(aft(y), y, 0, MOON_STATIONS[row], v, 0, 0, 0, 0);
      if (i && row) {
        const end = row * (LANES + 1) + i;
        quad(end - LANES - 2, end - LANES - 1, end - 1, end);
      }
    }
  }
  for (let i = 0; i < MOON_SILVER_CHIPS; i++) {
    const k = (i % 2 ? 1 : -1) * (.66 + .32 * grain(211 + i)) * HALF_SPAN;
    const phase = 2.30 * (i + .8 * grain(371 + i)) / MOON_SILVER_CHIPS;
    const length = .022 + .052 * grain(113 + i);
    const width = .006 + .012 * grain(83 + i);
    const first = p.length / 3;
    for (let v = 0; v < 2; v++) for (let u = 0; u < 2; u++) {
      emit(Math.min(aft(k), -.022), k, grain(449 + i), u, v, 1, phase, length, width);
    }
    quad(first, first + 1, first + 2, first + 3);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setAttribute('riftChip', new THREE.Float32BufferAttribute(fx, 4));
  geometry.setIndex(indices);
  return geometry;
}

export function makeMoonAfterlight(geometry: THREE.BufferGeometry): THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial> {
  const material = new THREE.ShaderMaterial({
    transparent: true, depthTest: true, depthWrite: false,
    // Premultiplied RGB. Pure light at alpha zero; a slim dark fissure can
    // attenuate background locally without sampling or distorting the screen.
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    blendEquation: THREE.AddEquation, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
    side: THREE.FrontSide,
    uniforms: {
      uTravel: { value: 0 }, uReach: { value: 0 },
      uRise: { value: new Float32Array(MOON_STATIONS.length) },
    },
    vertexShader: /* glsl */ `
      attribute vec4 riftChip;
      uniform float uReach;
      uniform float uTravel;
      uniform float uRise[6];
      varying vec2 vSweep;
      varying vec3 vChip;
      float lift(float t) {
        if (t <= .09) return mix(uRise[0], uRise[1], t / .09);
        if (t <= .30) return mix(uRise[1], uRise[2], (t - .09) / .21);
        if (t <= .58) return mix(uRise[2], uRise[3], (t - .30) / .28);
        if (t <= .86) return mix(uRise[3], uRise[4], (t - .58) / .28);
        return mix(uRise[4], uRise[5], (t - .86) / .14);
      }
      void main() {
        bool flatWake = uRise[0] == 0.0 && uRise[1] == 0.0 &&
          uRise[2] == 0.0 && uRise[3] == 0.0 && uRise[4] == 0.0 && uRise[5] == 0.0;
        float eyePlaneDistance = abs(dot(normalMatrix[2], modelViewMatrix[3].xyz));
        // Preserve the P2 rejection of a truly zero-area plane. Both types
        // use actual signed-plane geometry, never a screen-facing card.
        vSweep = vec2(uv.x, uv.y * 2.0 - 1.0);
        vChip = vec3(riftChip.x, 0.0, position.z);
        if (flatWake && eyePlaneDistance <= 0.00001) {
          gl_Position = vec4(0.0, 0.0, 2.0, 1.0); return;
        }
        vec2 local;
        float t;
        if (riftChip.x > .5) {
          float lag = mod(uTravel + riftChip.y, 2.30);
          if (lag < .018 || lag >= uReach || lag > uTravel) {
            gl_Position = vec4(0.0, 0.0, 2.0, 1.0); return;
          }
          t = lag / uReach;
          float age = lag / 2.24;
          vec2 q = uv * 2.0 - 1.0;
          float size = (1.0 - .63 * age);
          float len = min(riftChip.z * size, .82 * min(lag, uReach - lag));
          float grain = position.z;
          float offsetY = position.y * (1.0 - .31 * age) +
            (grain - .5) * .22 * age + sin(grain * 17.0) * .056 * age * (1.0 - age);
          local = vec2(position.x - lag + q.x * len,
            offsetY + q.y * riftChip.w * size + q.x * len * (grain - .5) * .42);
          vSweep = q;
          vChip.y = smoothstep(.018, .10, lag) *
            (1.0 - smoothstep(1.27, 2.24, lag)) * (.74 + .26 * grain);
        } else {
          t = uv.x;
          float lag = t * uReach;
          float age = lag / 2.24;
          local = vec2(position.x - lag,
            position.y * (1.0 - age * (.22 + .47 * age)));
        }
        vec4 point = modelMatrix * vec4(local, 0.0, 1.0);
        point.y += lift(t);
        gl_Position = projectionMatrix * viewMatrix * point;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTravel;
      uniform float uReach;
      varying vec2 vSweep;
      varying vec3 vChip;
      void main() {
        if (vChip.x > .5) {
          vec2 a = abs(vSweep);
          float shard = 1.0 - smoothstep(.13,.98,a.x + a.y * .92);
          float heart = 1.0 - smoothstep(.0,.69,a.x * .73 + a.y * 1.1);
          vec3 silver = mix(vec3(.28,.61,.94), vec3(.78,1.03,1.18), heart);
          float flare = mix(.57,.96, vChip.z);
          gl_FragColor = vec4(silver * shard * vChip.y * flare, 0.0);
          return;
        }
        float t = vSweep.x, s = vSweep.y, r = abs(s);
        float lag = t * uReach, age = lag / 2.24;
        float path = uTravel - lag;
        float phase = path * 5.6;
        float edge = 1.0 - smoothstep(.85,.985,r);
        float tail = (1.0 - smoothstep(.61,1.0,t)) * exp(-1.48 * age);
        float join = smoothstep(.0,.28,uReach) * smoothstep(.0,.065,lag);
        float thread = .72 - .25 * age + .048 * sin(phase + .89*s) + .013 * sin(phase * 2.7);
        float d = abs(r - thread);
        float aa = min(.115,.45*fwidth(r));
        float silk = (1.0 - smoothstep(.013,.064 + aa,d))*(.064/(.064+aa));
        float halo = 1.0 - smoothstep(.019,.22,d);
        float shimmer = .58 + .42 * sin(phase*1.67+s*13.0);
        float wash = (.083 + .028 * shimmer) * (1.0 - smoothstep(.33,.96,r));
        vec3 ribbon = vec3(.17,.40,.68) * wash +
          mix(vec3(.27,.61,.86),vec3(.67,.89,1.06),silk) *
            (silk*(.30+.066*shimmer)+halo*(.12+.035*shimmer));

        // A narrow negative seam with two intermittent cold rims. Both lie
        // inside this same trailing sheet, weakening to nothing before its end.
        float tearAxis = .068*sin(phase*1.83) + .043*sin(phase*4.17+.59) +
                         .025*sin(phase*7.27+1.1);
        float gap = abs(s - tearAxis);
        float splitFade = tail * join * (1.0-smoothstep(.58,.95,t));
        float fault = .38 + .62 * smoothstep(-.28,.48,sin(path*24.0)+.42*sin(path*47.7));
        float cut = 1.0 - smoothstep(.030,.105 + aa*.45,gap);
        float rim = 1.0 - smoothstep(.014,.061+aa*.40,abs(gap-.108));
        vec3 coldRim = mix(vec3(.31,.49,.86),vec3(.55,.77,1.03),step(tearAxis,s));
        float darkness = cut * splitFade * (.32 + .14 * fault);
        vec3 radiance = ribbon * edge * tail * join + coldRim * rim * fault * splitFade * .24;
        gl_FragColor = vec4(radiance,darkness);
      }
    `,
  });
  const wake = new THREE.Mesh(geometry, material);
  wake.name = 'Moonlight.Afterlight';
  wake.rotation.x = Math.PI * 0.5;
  wake.frustumCulled = false; // The vertex shader sweeps beyond the authored UV strip.
  return wake;
}

export function syncMoonAfterlight(wake: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>, p: Projectile, y: number): void {
  const effect = getGu('moonlight_gu').effect;
  const speedScale = Math.hypot(p.dirX, p.dirZ);
  const travel = effect.kind === 'moonBlade' ? Math.max(0, effect.range - p.life * p.speed) * speedScale : 0;
  const reach = Math.min(TRAIL_METRES, travel);
  const { uTravel, uReach, uRise } = wake.material.uniforms;
  uTravel.value = travel;
  uReach.value = reach;
  wake.visible = reach > 1e-5;
  if (!wake.visible) return;
  for (let i = 1; i < MOON_STATIONS.length; i++) {
    const back = reach * MOON_STATIONS[i] / speedScale;
    uRise.value[i] = walkSurfaceAt(p.x - p.dirX * back, p.z - p.dirZ * back) + 1.18 - y;
  }
}
