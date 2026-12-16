// src/render/sky.ts
// Atmospheric sky dome with a sun that crosses the southern sky, 4096×4096 crisp shadow rig, PMREM HDRI IBL,
// the aerial-perspective schedule feeding the atmosphere pass (haze + valley height fog), dynamic valley mist,
// and dedicated multi-core CPU particle worker simulating 4,200+ living world particles
// (falling bamboo leaves, slanted rain, dusk fireflies, rising brazier/torch embers).

import * as THREE from 'three';
import { artPerformance } from './artPerformance';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';
import type { Weather } from '../engine/worldEvents';
import { createGlowPoints } from './glowPoints';
import { markOverlay } from './layers';
import { wineOutdoorLeaves } from './wineSite';
import { softSprite, type TextureLibrary } from './textures';

const SKY_VERT = /* glsl */ `
varying vec3 vWorldDir;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldDir = normalize(position);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const SKY_FRAG = /* glsl */ `
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uGround;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uMoonDir;
uniform float uNight;
uniform float uCloud;
uniform float uTime;
uniform float uLightning;

varying vec3 vWorldDir;

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
    mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float fbm(vec2 p) {
  float a = 0.5;
  float s = 0.0;
  for (int i = 0; i < 5; i++) {
    s += a * vnoise(p);
    p = p * 2.04 + vec2(19.7, 7.3);
    a *= 0.5;
  }
  return s;
}

void main() {
  vec3 dir = normalize(vWorldDir);
  float elev = dir.y;

  // Vertical atmospheric gradient with warm-cool horizon scattering
  float hFactor = pow(max(1.0 - clamp(elev, 0.0, 1.0), 0.0001), 2.3);
  vec3 col = mix(uZenith, uHorizon, hFactor);
  if (elev < 0.0) {
    col = mix(uHorizon, uGround, clamp(-elev * 5.0, 0.0, 1.0));
  }

  // Sun disk + broad Mie forward-scattering corona
  float sunDot = max(dot(dir, normalize(uSunDir)), 0.0001);
  float sunVisible = smoothstep(-0.08, 0.08, uSunDir.y);
  col += uSunColor * pow(sunDot, 6.0) * 0.26 * sunVisible * (1.0 - uCloud * 0.5);
  col += uSunColor * pow(sunDot, 36.0) * 0.55 * sunVisible * (1.0 - uCloud * 0.65);
  col += uSunColor * smoothstep(0.9990, 0.99965, sunDot) * 2.8 * sunVisible * (1.0 - uCloud * 0.8);

  // Moon disk + cold mountain moonlight halo
  float moonDot = max(dot(dir, normalize(uMoonDir)), 0.0001);
  float moonVis = uNight * smoothstep(-0.05, 0.1, uMoonDir.y) * (1.0 - uCloud * 0.72);
  col += vec3(0.45, 0.62, 0.82) * pow(moonDot, 18.0) * 0.32 * moonVis;
  col += vec3(0.88, 0.94, 1.0) * smoothstep(0.9991, 0.9996, moonDot) * 1.65 * moonVis;

  // Crisp stars on clear nights
  if (uNight > 0.15 && elev > 0.06 && uCloud < 0.85) {
    vec2 sp = floor(dir.xz / (elev + 0.35) * 210.0);
    float star = hash(sp);
    if (star > 0.9962) {
      float twinkle = 0.6 + 0.4 * sin(uTime * 2.6 + star * 900.0);
      col += vec3(0.82, 0.89, 1.0) * uNight * (1.0 - uCloud) * smoothstep(0.06, 0.32, elev) * twinkle * 0.95;
    }
  }

  // Multi-octave backlit Southern mountain cloud billows
  if (elev > 0.015) {
    vec2 uv = dir.xz / (elev + 0.16) * 1.25 + vec2(uTime * 0.007, uTime * 0.0035);
    float c1 = fbm(uv);
    float c2 = fbm(uv * 2.4 - vec2(uTime * 0.011, 0.0));
    float density = smoothstep(0.58 - uCloud * 0.42, 0.86 - uCloud * 0.24, c1 * 0.68 + c2 * 0.32);
    float fade = smoothstep(0.015, 0.2, elev);
    float silverLining = pow(sunDot, 4.0) * sunVisible * (1.0 - density * 0.55);
    vec3 cloudLit = mix(uHorizon * 1.18, uSunColor * 1.25, 0.42 + silverLining * 0.58);
    vec3 cloudShade = mix(uZenith * 0.5, uHorizon * 0.62, 0.48) * (1.0 - uCloud * 0.3);
    vec3 cloudCol = mix(cloudShade, cloudLit, clamp(c2 * 1.2 + silverLining * 0.35, 0.0, 1.0));
    col = mix(col, cloudCol, density * fade * (0.48 + 0.5 * uCloud));
  }

  col += vec3(0.75, 0.86, 1.0) * uLightning * 0.8;
  gl_FragColor = vec4(col, 1.0);
}
`;

export interface SkyUpdateInput {
  hour: number;
  weather: Weather;
  cloud: number;
  intensity: number;
  dt: number;
  focusX: number;
  focusY: number;
  focusZ: number;
  lightningFlash: number;
}

const RAIN_COUNT = 2000;
const LEAF_COUNT = 900;
const MOTE_COUNT = 700;
const EMBER_COUNT = 600;

const HERO_RIM_DAY = new THREE.Color(0xc4d8d2);
const HERO_RIM_NIGHT = new THREE.Color(0xa9c6ee);

export class SkyRig {
  readonly group = new THREE.Group();
  readonly sunLight: THREE.DirectionalLight;
  /** Camera-opposite hero rim: a thin luminous outline that keeps figures readable at night and in caverns. */
  readonly heroRim: THREE.DirectionalLight;
  readonly hemiLight: THREE.HemisphereLight;
  /** Aerial-perspective schedule for the atmosphere pass (densities per metre, heights in metres). */
  readonly atmos = {
    /** Uniform haze */
    haze: 0.00042,
    /** Height-fog density at the reference level */
    density: 0.0032,
    /** Height-fog falloff */
    falloff: 0.05,
    /** Level the height fog is referenced to: the lowlands, so mist pools there and leaves the ridges clear */
    reference: -4,
    /** Mie forward-scattering strength toward the sun */
    mie: 0.8,
    color: new THREE.Color(0x8aa09a),
  };
  /** 0 in full daylight … 1 once the sun is low: lanterns, window paper and torches follow it. */
  lampMix = 0;
  readonly sunDir = new THREE.Vector3(0.5, 0.6, 0.4).normalize();
  readonly sunColor = new THREE.Color(0xffdfa8);
  /** Live sky colours other systems (water reflection, glow tinting) are shaded against. */
  readonly zenithColor = new THREE.Color(0x365f7a);
  readonly horizonColor = new THREE.Color(0xb4c7c2);
  readonly canopyColor = new THREE.Color(0x15200f);
  dayWeight = 1;

  private readonly skyUniforms: Record<string, THREE.IUniform>;
  private readonly skyMesh: THREE.Mesh;
  private readonly rainPoints: THREE.Points;
  private readonly leafPoints: THREE.Points;
  private readonly leafIndex: THREE.BufferAttribute;
  private readonly motesPoints: THREE.Points;
  private readonly emberPoints: THREE.Points;
  private readonly mistCards: THREE.Mesh[] = [];
  private readonly moteUniforms: Record<string, THREE.IUniform>;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly camFwd = new THREE.Vector3();
  private readonly canopyDark = new THREE.Color(0x0c140a);
  private time = 0;
  private envLoaded = false;
  /** Settles once the image-based light is in place, or has been given up on. Shaders are compiled only after it
   * settles: compiled sooner, every lit material would be compiled again the moment the environment appears. */
  readonly envReady: Promise<void>;

  // Dedicated background particle physics worker + double-buffered transferables
  private particleWorker: Worker | null = null;
  /** Live Worker instances, not a CPU utilisation or physical-core measurement. */
  get particleWorkerCount(): number { return this.particleWorker ? 1 : 0; }
  private workerBusy = false;
  private workerReady = false;
  private spareRain = new Float32Array(RAIN_COUNT * 3);
  private spareLeaf = new Float32Array(LEAF_COUNT * 3);
  private spareMote = new Float32Array(MOTE_COUNT * 3);
  private spareEmber = new Float32Array(EMBER_COUNT * 3);

  private readonly cZenith = new THREE.Color();
  private readonly cHorizon = new THREE.Color();
  private readonly cGround = new THREE.Color();
  private readonly cFog = new THREE.Color();

  constructor(scene: THREE.Scene, renderer: THREE.WebGLRenderer, texLib: TextureLibrary) {
    this.renderer = renderer;
    // No per-material fog: aerial perspective is composited once, from depth, in the atmosphere pass
    scene.fog = null;

    // Sky dome
    this.skyUniforms = {
      uZenith: { value: new THREE.Color(0x365f7a) },
      uHorizon: { value: new THREE.Color(0xb4c7c2) },
      uGround: { value: new THREE.Color(0x323d34) },
      uSunDir: { value: new THREE.Vector3(0.4, 0.6, 0.5) },
      uSunColor: { value: new THREE.Color(0xffdfa8) },
      uMoonDir: { value: new THREE.Vector3(-0.4, 0.5, -0.5) },
      uNight: { value: 0 },
      uCloud: { value: 0.45 },
      uTime: { value: 0 },
      uLightning: { value: 0 },
    };
    const skyGeo = new THREE.SphereGeometry(740, 36, 22);
    const skyMat = new THREE.ShaderMaterial({
      vertexShader: SKY_VERT,
      fragmentShader: SKY_FRAG,
      uniforms: this.skyUniforms,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    });
    this.skyMesh = new THREE.Mesh(skyGeo, skyMat);
    this.skyMesh.renderOrder = -10;
    this.skyMesh.frustumCulled = false;
    this.group.add(this.skyMesh);

    // 4096×4096 crisp PCFSoft directional sun/moon shadow caster (tight 96m frustum = 2.3cm/texel!)
    this.sunLight = new THREE.DirectionalLight(0xfff1d6, 2.3);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(4096, 4096);
    this.sunLight.shadow.camera.near = 6;
    this.sunLight.shadow.camera.far = 260;
    const span = 52;
    this.sunLight.shadow.camera.left = -span;
    this.sunLight.shadow.camera.right = span;
    this.sunLight.shadow.camera.top = span;
    this.sunLight.shadow.camera.bottom = -span;
    this.sunLight.shadow.bias = -0.00035;
    this.sunLight.shadow.normalBias = 0.025;
    this.group.add(this.sunLight);
    this.group.add(this.sunLight.target);

    this.heroRim = new THREE.DirectionalLight(0xa9c6ee, 0);
    this.group.add(this.heroRim);
    this.group.add(this.heroRim.target);

    this.hemiLight = new THREE.HemisphereLight(0xaecad6, 0x2a3626, 0.72);
    this.group.add(this.hemiLight);

    // 1. Rain streaks
    const rainGeo = new THREE.BufferGeometry();
    rainGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(RAIN_COUNT * 3), 3));
    this.rainPoints = new THREE.Points(
      rainGeo,
      new THREE.PointsMaterial({
        color: 0xc2d8e0,
        size: 0.22,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    this.rainPoints.frustumCulled = false;
    markOverlay(this.rainPoints);
    this.group.add(this.rainPoints);

    // 2. Drifting bamboo leaves floating across Qingmao Mountain
    const leafTex = texLib.procedural(
      'falling_leaf',
      (ctx, w, h) => {
        ctx.clearRect(0, 0, w, h);
        ctx.fillStyle = '#6ba052';
        ctx.beginPath();
        ctx.ellipse(w * 0.5, h * 0.5, w * 0.42, h * 0.13, 0.42, 0, Math.PI * 2);
        ctx.fill();
      },
      64,
    );
    const leafGeo = new THREE.BufferGeometry();
    leafGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(LEAF_COUNT * 3), 3));
    this.leafIndex = new THREE.BufferAttribute(Uint16Array.from({ length: LEAF_COUNT }, (_, i) => i), 1);
    this.leafIndex.setUsage(THREE.DynamicDrawUsage);
    leafGeo.setIndex(this.leafIndex);
    this.leafPoints = new THREE.Points(
      leafGeo,
      new THREE.PointsMaterial({
        map: leafTex,
        color: 0xa4c886,
        size: 0.34,
        transparent: true,
        opacity: 0.78,
        alphaTest: 0.12,
        depthWrite: false,
      }),
    );
    this.leafPoints.frustumCulled = false;
    this.group.add(this.leafPoints);

    // 3. Dusk fireflies / spores: pinpoint white-hot cores in Gaussian halos, every mote twinkling on its own
    const moteBuf = new Float32Array(new ArrayBuffer(MOTE_COUNT * 12)) as Float32Array<ArrayBuffer>;
    const motes = createGlowPoints(moteBuf, { size: 0.2, spread: 6.5, seed: 5150 });
    this.moteUniforms = motes.uniforms;
    this.moteUniforms.uTwinkleSpeed.value = 2.3;
    this.motesPoints = motes.points;
    markOverlay(this.motesPoints);
    this.group.add(this.motesPoints);

    // 4. Rising orange embers from braziers, torches & campfires
    const emberGeo = new THREE.BufferGeometry();
    emberGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(EMBER_COUNT * 3), 3));
    const emberTex = softSprite(texLib, 'ember_spark', 'rgba(255,220,130,1)', 'rgba(255,86,20,0)');
    this.emberPoints = new THREE.Points(
      emberGeo,
      new THREE.PointsMaterial({
        map: emberTex,
        size: 0.24,
        transparent: true,
        opacity: 0.92,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    this.emberPoints.frustumCulled = false;
    markOverlay(this.emberPoints);
    this.group.add(this.emberPoints);

    // Layered valley mist ribbons
    const mistTex = softSprite(texLib, 'valley_mist', 'rgba(214,228,224,0.32)', 'rgba(214,228,224,0)');
    const mistGeo = new THREE.PlaneGeometry(66, 22);
    const mistSpots: [number, number, number][] = [
      [88, 13, -16],
      [62, 8, 22],
      [18, 6, 62],
      [-26, 7, 74],
      [126, 25, -110],
      [-76, 17, -12],
      [130, 14, 28],
      [-120, 14, 42],
      [-14, 15, 22],
      [96, 11, -50],
    ];
    for (const [x, y, z] of mistSpots) {
      const m = new THREE.Mesh(
        mistGeo,
        new THREE.MeshBasicMaterial({
          map: mistTex,
          transparent: true,
          opacity: 0.22,
          depthWrite: false,
          side: THREE.DoubleSide,
        }),
      );
      m.position.set(x, y, z);
      m.userData.baseX = x;
      m.userData.phase = x * 0.13 + z * 0.09;
      this.mistCards.push(m);
      this.group.add(m);
    }

    scene.add(this.group);
    this.envReady = this.loadHdri(scene, renderer);
  }

  /** Start the dedicated background CPU particle worker with real brazier/torch world coordinates. */
  startParticleWorker(emberSources: number[]): void {
    if (this.particleWorker) this.particleWorker.terminate();
    this.particleWorker = null;
    this.workerReady = false;
    this.workerBusy = false;
    const w = new Worker(new URL('./particles.worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (ev: MessageEvent<{ kind: string; rainBuf?: Float32Array; leafBuf?: Float32Array; moteBuf?: Float32Array; emberBuf?: Float32Array }>) => {
      if (ev.data.kind === 'ready') {
        this.workerReady = true;
        return;
      }
      if (ev.data.kind === 'frame') {
        artPerformance?.particleReturned();
        this.workerBusy = false;
        const swap = (pts: THREE.Points, next: Float32Array): Float32Array<ArrayBuffer> => {
          const attr = pts.geometry.getAttribute('position') as THREE.BufferAttribute;
          const prev = attr.array as Float32Array<ArrayBuffer>;
          attr.array = next;
          attr.needsUpdate = true;
          return prev;
        };
        if (ev.data.rainBuf) this.spareRain = swap(this.rainPoints, ev.data.rainBuf);
        if (ev.data.leafBuf) {
          this.spareLeaf = swap(this.leafPoints, ev.data.leafBuf);
          // Drop only leaf sprites whose centres are inside the rock chamber.
          // The same full buffer goes back to the worker; no positions, RNG or order are changed.
          const count = wineOutdoorLeaves(ev.data.leafBuf, this.leafIndex.array as Uint16Array);
          this.leafIndex.needsUpdate = true;
          this.leafPoints.geometry.setDrawRange(0, count);
        }
        if (ev.data.moteBuf) this.spareMote = swap(this.motesPoints, ev.data.moteBuf);
        if (ev.data.emberBuf) this.spareEmber = swap(this.emberPoints, ev.data.emberBuf);
      }
    };
    this.particleWorker = w;
    w.postMessage({
      kind: 'init',
      rainCount: RAIN_COUNT,
      leafCount: LEAF_COUNT,
      moteCount: MOTE_COUNT,
      emberCount: EMBER_COUNT,
      emberSources,
    });
  }

  private async loadHdri(scene: THREE.Scene, renderer: THREE.WebGLRenderer): Promise<void> {
    try {
      const pmrem = new THREE.PMREMGenerator(renderer);
      pmrem.compileEquirectangularShader();
      const loader = new RGBELoader();
      const hdr = await loader.loadAsync('tex/cc0/spooky_bamboo_morning_1k.hdr');
      hdr.mapping = THREE.EquirectangularReflectionMapping;
      const rt = pmrem.fromEquirectangular(hdr);
      scene.environment = rt.texture;
      scene.environmentIntensity = 0.56;
      hdr.dispose();
      pmrem.dispose();
      this.envLoaded = true;
    } catch {
      this.envLoaded = false;
    }
  }

  update(scene: THREE.Scene, camera: THREE.Camera, inp: SkyUpdateInput): void {
    this.time += inp.dt;
    const h = ((inp.hour % 24) + 24) % 24;

    const sunAngle = ((h - 6) / 12) * Math.PI;
    const sunElev = Math.sin(sunAngle) * 0.84;
    const sunHoriz = Math.cos(sunAngle);
    // The sun crosses the southern sky: sunrise in the east, noon due south, sunset in the west. The halls and
    // houses of the village all face south, so their facades take real light all day and shadows fall northward.
    this.sunDir.set(sunHoriz * 0.88, sunElev, 0.46).normalize();

    const moonDir = new THREE.Vector3(-this.sunDir.x, Math.max(0.18, -sunElev * 0.78 + 0.14), 0.42).normalize();
    const dayWeight = THREE.MathUtils.smoothstep(sunElev, -0.1, 0.18);
    this.dayWeight = dayWeight;
    const duskBand = Math.exp(-Math.pow((sunElev - 0.05) / 0.16, 2));
    const nightWeight = 1 - dayWeight;
    this.lampMix = 1 - THREE.MathUtils.smoothstep(this.sunDir.y, 0.06, 0.3);

    const dayZenith = new THREE.Color(0x325c75);
    const dayHorizon = new THREE.Color(0xb6cac4);
    const duskZenith = new THREE.Color(0x384661);
    const duskHorizon = new THREE.Color(0xde9e6d);
    const nightZenith = new THREE.Color(0x0a1422);
    const nightHorizon = new THREE.Color(0x1e3142);

    this.cZenith.copy(nightZenith).lerp(dayZenith, dayWeight).lerp(duskZenith, duskBand * 0.65);
    this.cHorizon.copy(nightHorizon).lerp(dayHorizon, dayWeight).lerp(duskHorizon, duskBand * 0.85);

    const overcastTone = new THREE.Color(0x758482).multiplyScalar(0.24 + 0.76 * dayWeight);
    const weatherMute = inp.weather === 'rain' ? 0.66 : inp.weather === 'overcast' ? 0.52 : inp.weather === 'mist' ? 0.34 : 0.06;
    this.cZenith.lerp(overcastTone, weatherMute);
    this.cHorizon.lerp(overcastTone.clone().multiplyScalar(1.12), weatherMute);
    this.cGround.copy(this.cHorizon).multiplyScalar(0.32);

    this.sunColor.setHex(0xfff0d2).lerp(new THREE.Color(0xff964c), duskBand * 0.85);
    const moonCol = new THREE.Color(0x82add6);

    const useSun = dayWeight >= 0.2;
    const activeDir = useSun ? this.sunDir : moonDir;
    const lightInt = useSun
      ? (3.6 * dayWeight + 0.9 * duskBand) * (1 - inp.cloud * 0.45)
      : (0.82 * nightWeight) * (1 - inp.cloud * 0.34);
    this.sunLight.color.copy(useSun ? this.sunColor : moonCol);
    this.sunLight.intensity = lightInt + inp.lightningFlash * 3.8;

    // Texel-snapped 4096×4096 shadow frustum following the player
    const snap = 104 / 4096;
    const fx = Math.round(inp.focusX / snap) * snap;
    const fy = Math.round(inp.focusY / snap) * snap;
    const fz = Math.round(inp.focusZ / snap) * snap;
    this.sunLight.target.position.set(fx, fy, fz);
    this.sunLight.position.set(fx + activeDir.x * 115, fy + Math.max(24, activeDir.y * 115), fz + activeDir.z * 115);

    // Sky light leans on the zenith; the ground bounce is the sunlit stone and grass below, so it follows the sun
    this.hemiLight.color.copy(this.cHorizon).lerp(this.cZenith, 0.42).lerp(new THREE.Color(0xffffff), 0.1);
    this.hemiLight.groundColor.setHex(0x0d1216).lerp(new THREE.Color(0x625f40), dayWeight * (1 - inp.cloud * 0.3));
    this.hemiLight.intensity = (0.3 + 0.5 * dayWeight) * (1 - inp.cloud * 0.18) + inp.lightningFlash * 0.8;
    if (this.envLoaded) {
      scene.environmentIntensity = (0.2 + 0.34 * dayWeight) * (1 - inp.cloud * 0.25);
    }

    // Publish the live sky colours for water reflection and other systems
    this.zenithColor.copy(this.cZenith);
    this.horizonColor.copy(this.cHorizon);
    this.canopyColor.copy(this.cHorizon).multiplyScalar(0.2).lerp(this.canopyDark, 0.7);

    // This light is on the camera side. Let it act as a cool bounce when the key is behind
    // the subject, avoiding a global exposure lift or changing the night palette.
    camera.getWorldDirection(this.camFwd);
    this.heroRim.position.set(inp.focusX - this.camFwd.x * 46, inp.focusY + 22, inp.focusZ - this.camFwd.z * 46);
    this.heroRim.target.position.set(inp.focusX, inp.focusY + 1, inp.focusZ);
    this.heroRim.target.updateMatrixWorld();
    this.heroRim.color.copy(useSun ? HERO_RIM_DAY : HERO_RIM_NIGHT);
    const backlight = THREE.MathUtils.smoothstep(this.camFwd.dot(this.sunDir), 0.04, 0.78);
    this.heroRim.intensity = ((0.16 + 0.46 * backlight) * dayWeight + 0.62 * nightWeight) * (1 - inp.cloud * 0.25);

    // Aerial perspective: dawn valleys and foul weather thicken the haze and let it rise higher; a clear
    // afternoon leaves the ridges sharp
    const morningMist = Math.exp(-Math.pow((h - 6.5) / 3.0, 2));
    const weatherFog =
      inp.weather === 'mist' ? 1 + 2.0 * inp.intensity : inp.weather === 'rain' ? 1 + 1.7 * inp.intensity : inp.weather === 'overcast' ? 1.6 : 1;
    const atmos = this.atmos;
    atmos.density = 0.0032 * (1 + morningMist * 1.7) * weatherFog * (1.08 - 0.14 * dayWeight);
    atmos.falloff = inp.weather === 'mist' ? 0.03 : inp.weather === 'rain' ? 0.04 : 0.05 / (1 + morningMist * 0.6);
    atmos.haze = 0.00042 * (1 + morningMist * 0.5) * Math.sqrt(weatherFog);
    atmos.mie = 0.95 * dayWeight * (1 - inp.cloud * 0.6) + 0.1 * nightWeight;
    this.cFog.copy(this.cHorizon).lerp(this.cZenith, 0.18);
    atmos.color.copy(this.cFog);

    this.skyMesh.position.set(inp.focusX, inp.focusY, inp.focusZ);
    this.skyUniforms.uZenith.value.copy(this.cZenith);
    this.skyUniforms.uHorizon.value.copy(this.cHorizon);
    this.skyUniforms.uGround.value.copy(this.cGround);
    this.skyUniforms.uSunDir.value.copy(this.sunDir);
    this.skyUniforms.uSunColor.value.copy(this.sunColor);
    this.skyUniforms.uMoonDir.value.copy(moonDir);
    this.skyUniforms.uNight.value = nightWeight;
    this.skyUniforms.uCloud.value = inp.cloud;
    this.skyUniforms.uTime.value = this.time;
    this.skyUniforms.uLightning.value = inp.lightningFlash;

    // Update particle opacity and dispatch next physics step to background CPU thread
    const rainActive = inp.weather === 'rain' ? inp.intensity : 0;
    (this.rainPoints.material as THREE.PointsMaterial).opacity = rainActive * 0.58;
    (this.leafPoints.material as THREE.PointsMaterial).opacity = 0.52 + 0.35 * dayWeight;
    const mu = this.moteUniforms;
    const firefly = nightWeight > 0.45;
    mu.uTime.value = this.time;
    mu.uScale.value = this.renderer.domElement.height * 0.5;
    mu.uOpacity.value = 0.04 + nightWeight * 0.82 + duskBand * 0.5;
    mu.uTwinkle.value = THREE.MathUtils.lerp(0.35, 1, nightWeight);
    mu.uColor.value.setHex(firefly ? 0xc6ff74 : 0xe4f0c4);
    mu.uCore.value.setHex(firefly ? 0xf3ffd0 : 0xffffff);

    if (this.particleWorker && this.workerReady) artPerformance?.particleDispatch(this.workerBusy, inp.dt);
    if (this.particleWorker && this.workerReady && !this.workerBusy) {
      this.workerBusy = true;
      const wind = inp.weather === 'rain' ? 1.9 : inp.weather === 'mist' ? 0.78 : 1.05;
      const r = this.spareRain;
      const l = this.spareLeaf;
      const m = this.spareMote;
      const e = this.spareEmber;
      this.particleWorker.postMessage(
        {
          kind: 'step',
          dt: inp.dt,
          time: this.time,
          focusX: inp.focusX,
          focusY: inp.focusY,
          focusZ: inp.focusZ,
          wind,
          rainActive,
          rainBuf: r,
          leafBuf: l,
          moteBuf: m,
          emberBuf: e,
        },
        [r.buffer, l.buffer, m.buffer, e.buffer],
      );
    }

    const mistStrength = (0.14 + morningMist * 0.42 + (inp.weather === 'mist' ? 0.22 : 0)) * (0.45 + 0.55 * dayWeight);
    for (const card of this.mistCards) {
      const mat = card.material as THREE.MeshBasicMaterial;
      mat.opacity = Math.min(0.38, mistStrength);
      mat.color.copy(this.cHorizon);
      card.position.x = (card.userData.baseX as number) + Math.sin(this.time * 0.08 + (card.userData.phase as number)) * 7;
      card.lookAt(camera.position.x, card.position.y, camera.position.z);
    }
  }
}
