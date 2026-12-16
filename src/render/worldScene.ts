// src/render/worldScene.ts
// High-spec local-GPU + multi-core CPU 3D world orchestrator for Qingmao Mountain:
//   - Multi-core CPU Web Worker Pool (up to 8 Ryzen cores) for 108k-vertex terrain & 8,000+ flora baking
//   - Dedicated background CPU particle worker driving 4,200+ falling bamboo leaves, rain, fireflies & embers
//   - Three.js WebGL2 renderer with 4096×4096 crisp shadows, native high-DPI, ACES Filmic tone mapping
//   - HDR post chain with 4× MSAA scene buffers + resolved depth: Render -> Atmosphere (analytic aerial
//     perspective, valley height fog, Mie in-scatter and crepuscular rays, followed by the unlit glow layer)
//     -> GTAO (Ground-Truth Ambient Occlusion) -> Restrained Bloom -> Filmic Grade & Micro-Grain -> Output
//   - Fluid spring-damped third-person orbit camera with dynamic sprint/combat FOV kick & anti-clip ray push

import * as THREE from 'three';
import { artPerformance } from './artPerformance';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { Pass } from 'three/examples/jsm/postprocessing/Pass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import type { CombatEvent, Combatant } from '../engine/combat';
import type { GameEngine } from '../engine/gameEngine';
import { ACADEMY } from '../engine/academyStairs';
import { ACADEMY_STAIRS, heightAt, isWalkable, walkSurfaceAt } from '../engine/terrain';
import { buildArchitecture, type ArchitectureRig, type BoxCollider, CavernSky, CameraBounds } from './architecture';
import { GrassField } from './grassField';
import { buildBeast, type BeastKind, type BeastRig } from './beasts';
import { buildHumanoid, type HumanoidRig } from './humanoid';
import { OVERLAY_LAYERS, OVERLAY_LAYER, SCENE_LAYERS, markOverlay } from './layers';
import { PointLightPool, clearEmitters, registerEmitter } from './lightPool';
import { SkyRig } from './sky';
import { buildTerrain, type TerrainRig } from './terrainMesh';
import { TextureLibrary } from './textures';
import { buildVegetation, type VegetationRig } from './vegetation';
import { VfxRig } from './vfx';
import { WaterRig, type WaterSkyState } from './water';
import { WorldWorkerPool, getActiveWorldWorkerCount } from './workerPool';

/**
 * Atmosphere — composited in place on the HDR scene buffer from its resolved depth, in one draw:
 *   1. Screen-space crepuscular rays: each pixel marches toward the projected sun and gathers only the
 *      unoccluded sky radiance (depth == far plane), so shafts appear exactly where sunlight spills past
 *      bamboo canopies, roof lines and ridges — and nowhere else.
 *   2. Aerial perspective: the analytic optical depth of a uniform haze plus an exponential height fog that
 *      pools in the lowlands, with sky-coloured in-scatter and Mie forward scattering toward the sun. Sky
 *      pixels take the convergent half-infinite integral, so distant ridges dissolve into the horizon itself.
 */
const ATMOSPHERE_SHADER = {
  name: 'GuWorldAtmosphere',
  uniforms: {
    tDiffuse: { value: null },
    tDepth: { value: null },
    uSunScreen: { value: new THREE.Vector2(0.5, 0.7) },
    uShaft: { value: 0 },
    uCamWorld: { value: new THREE.Matrix4() },
    /** (tan(fov/2)·aspect, tan(fov/2)): turns a screen coordinate into a view-space ray */
    uRayScale: { value: new THREE.Vector2(1, 1) },
    uDepthParams: { value: new THREE.Vector2(0.25, 920) },
    uFogColor: { value: new THREE.Color(0x8aa09a) },
    uSunColor: { value: new THREE.Color(0xffdfa8) },
    uSunDir: { value: new THREE.Vector3(0.4, 0.6, 0.5) },
    /** x: haze density (/m) · y: height-fog density at the reference level (/m) · z: height falloff (/m) · w: Mie strength */
    uFog: { value: new THREE.Vector4(0.00045, 0.0032, 0.05, 0.8) },
    uFogRef: { value: -4 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = vec4(position.xy, 1.0, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform sampler2D tDepth;
    uniform vec2 uSunScreen;
    uniform float uShaft;
    uniform mat4 uCamWorld;
    uniform vec2 uRayScale;
    uniform vec2 uDepthParams;
    uniform vec3 uFogColor;
    uniform vec3 uSunColor;
    uniform vec3 uSunDir;
    uniform vec4 uFog;
    uniform float uFogRef;
    varying vec2 vUv;

    float shaftHash(vec2 p) {
      return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
    }

    void main() {
      vec4 tex = texture2D(tDiffuse, vUv);
      vec3 col = tex.rgb;

      if (uShaft > 0.002) {
        vec2 toSun = uSunScreen - vUv;
        float dist = length(toSun);
        if (dist > 0.003) {
          vec2 stepV = toSun / 36.0 * 0.92;
          vec2 p = vUv + stepV * shaftHash(gl_FragCoord.xy);
          float w = 1.0;
          float norm = 0.0;
          vec3 lit = vec3(0.0);
          for (int i = 0; i < 36; i++) {
            float d = texture2D(tDepth, p).x;
            float sky = step(0.9999, d);
            lit += min(texture2D(tDiffuse, p).rgb, vec3(6.0)) * sky * w;
            norm += w;
            w *= 0.955;
            p += stepV;
          }
          lit /= norm;
          col += lit * uShaft;
        }
      }

      vec3 viewRay = vec3((vUv * 2.0 - 1.0) * uRayScale, -1.0);
      vec3 ray = normalize(mat3(uCamWorld) * viewRay);
      float camY = uCamWorld[3].y;
      float depth = texture2D(tDepth, vUv).x;
      float falloff = uFog.z;
      float rhoCam = uFog.y * exp(-falloff * (camY - uFogRef));
      float optical;
      if (depth >= 0.99999) {
        // Open sky: the height-fog integral along a half-infinite upward ray converges
        optical = rhoCam / (falloff * max(ray.y, 0.02)) + uFog.x * 220.0;
      } else {
        // Positive eye-space distance. Negating an already positive value turns haze
        // into amplification: dark ridges clip to black and night highlights bloom.
        float distanceZ = uDepthParams.x * uDepthParams.y / mix(uDepthParams.y, uDepthParams.x, depth);
        float path = distanceZ * length(viewRay);
        float a = falloff * ray.y * path;
        // ∫ exp(-falloff · Δy(t)) dt along the straight path; the limit of (1 - e^-a)/a at a → 0 is 1
        float integral = abs(a) < 1e-4 ? 1.0 : (1.0 - exp(-a)) / a;
        optical = path * rhoCam * integral + uFog.x * path;
      }
      float transmittance = exp(-min(optical, 12.0));
      float sunDot = max(dot(ray, uSunDir), 0.0);
      vec3 inScatter = uFogColor + uSunColor * (pow(sunDot, 10.0) * 4.0 + pow(sunDot, 2.0) * 0.35) * uFog.w;
      col = col * transmittance + inScatter * (1.0 - transmittance);
      gl_FragColor = vec4(col, tex.a);
    }
  `,
};

/** Scene pass restricted to the given layers. */
class SceneRenderPass extends RenderPass {
  constructor(
    scene: THREE.Scene,
    camera: THREE.Camera,
    private readonly layers: number,
  ) {
    super(scene, camera);
  }

  render(renderer: THREE.WebGLRenderer, writeBuffer: THREE.WebGLRenderTarget, readBuffer: THREE.WebGLRenderTarget, deltaTime: number, maskActive: boolean): void {
    const prev = this.camera.layers.mask;
    this.camera.layers.mask = this.layers;
    try {
      super.render(renderer, writeBuffer, readBuffer, deltaTime, maskActive);
    } finally {
      this.camera.layers.mask = prev;
    }
  }
}

class AtmospherePass extends Pass {
  private readonly quad: THREE.Mesh;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly camera: THREE.Camera,
    readonly material: THREE.ShaderMaterial,
  ) {
    super();
    // Draws over the scene already in the read buffer; the overlays ride in the same draw so the multisampled
    // colour buffer is resolved exactly once
    this.needsSwap = false;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0, 0, 2, 0, 0, 2]), 2));
    this.quad = new THREE.Mesh(geo, this.material);
    this.quad.frustumCulled = false;
    this.quad.renderOrder = -1e9;
    this.quad.layers.set(OVERLAY_LAYER);
    scene.add(this.quad);
  }

  render(renderer: THREE.WebGLRenderer, writeBuffer: THREE.WebGLRenderTarget, readBuffer: THREE.WebGLRenderTarget, deltaTime: number, maskActive: boolean): void {
    this.material.uniforms.tDiffuse.value = readBuffer.texture;
    this.material.uniforms.tDepth.value = readBuffer.depthTexture;
    const prevMask = this.camera.layers.mask;
    const prevAutoClear = renderer.autoClear;
    const prevShadowUpdate = renderer.shadowMap.autoUpdate;
    this.camera.layers.mask = OVERLAY_LAYERS;
    renderer.autoClear = false;
    // The shadow maps were rendered with the scene pass
    renderer.shadowMap.autoUpdate = false;
    try {
      renderer.setRenderTarget(this.renderToScreen ? null : readBuffer);
      renderer.render(this.scene, this.camera);
    } finally {
      renderer.shadowMap.autoUpdate = prevShadowUpdate;
      renderer.autoClear = prevAutoClear;
      this.camera.layers.mask = prevMask;
    }
  }
}

/**
 * GTAO whose normal/depth pre-pass is restricted to AO-relevant solids (layer 0). Thin foliage cards live on
 * layer 1: they still render in the colour and shadow passes, but no longer cost a full scene re-render inside
 * the AO pre-pass — their pixels simply inherit the ambient occlusion of the ground behind them.
 */
class LayeredGTAOPass extends GTAOPass {
  render(renderer: THREE.WebGLRenderer, writeBuffer: THREE.WebGLRenderTarget, readBuffer: THREE.WebGLRenderTarget, deltaTime: number, maskActive: boolean): void {
    const mask = this.camera.layers.mask;
    this.camera.layers.mask = 1;
    try {
      super.render(renderer, writeBuffer, readBuffer, deltaTime, maskActive);
    } finally {
      this.camera.layers.mask = mask;
    }
  }
}

const CINEMA_GRADE_SHADER = {
  uniforms: {
    tDiffuse: { value: null },
    uVignette: { value: 0.22 },
    uContrast: { value: 1.07 },
    uTime: { value: 0 },
    uSunScreen: { value: new THREE.Vector2(0.5, 0.7) },
    uSunGlare: { value: 0 },
    uSunTint: { value: new THREE.Color(0xffdfa8) },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uVignette;
    uniform float uContrast;
    uniform float uTime;
    uniform vec2 uSunScreen;
    uniform float uSunGlare;
    uniform vec3 uSunTint;
    varying vec2 vUv;

    float filmHash(vec2 p) {
      return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
    }

    void main() {
      vec4 tex = texture2D(tDiffuse, vUv);
      vec3 col = clamp(tex.rgb, vec3(0.0), vec3(8.0));

      // Subtle golden-jade atmospheric sun-shaft glare when looking toward low sun
      if (uSunGlare > 0.005) {
        vec2 delta = (vUv - uSunScreen) * vec2(1.777, 1.0);
        float d = length(delta);
        float shaft = exp(-d * 3.1) * 0.26 + exp(-d * 8.5) * 0.22;
        col += uSunTint * shaft * uSunGlare;
      }

      // This buffer is linear HDR; display-space contrast around 0.5 used to subtract
      // 0.035 from every channel and erase shaded hair, timber and faces before ACES.
      // Contrast around scene middle gray without clipping or changing hue.
      float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(luma), col, 0.96);
      float contrastLuma = 0.18 * pow(max(luma, 1e-6) / 0.18, uContrast);
      col *= contrastLuma / max(luma, 1e-6);
      col *= mix(vec3(0.985, 1.002, 1.012), vec3(1.018, 1.005, 0.988), smoothstep(0.08, 0.8, luma));

      // Subtle cinema vignette & micro-grain
      vec2 dv = (vUv - 0.5) * 1.42;
      float vig = 1.0 - dot(dv, dv) * uVignette;
      float grain = (filmHash(vUv * 1024.0 + fract(uTime)) - 0.5) * 0.008;
      col = max(vec3(0.0), col * vig * (1.0 + grain));
      gl_FragColor = vec4(col, tex.a);
    }
  `,
};

interface EntityVisual {
  kind: 'human' | 'beast';
  human?: HumanoidRig;
  beast?: BeastRig;
  root: THREE.Group;
  lastX: number;
  lastZ: number;
  lastYaw: number;
}

export interface FrameMetrics {
  fps: number;
  frameMs: number;
  drawCalls: number;
  triangles: number;
  workerThreads: number;
  gtao: boolean;
  msaa: number;
  /** Internal pixels per CSS pixel this frame was rendered at. */
  dpr: number;
  /** Point lights actually bound this frame (constant-size pool). */
  lights: number;
}

const MAX_DPR = 1.75;

export class WorldScene {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly composer: EffectComposer;
  readonly gtaoPass: LayeredGTAOPass;
  readonly gradePass: ShaderPass;
  readonly atmosPass: AtmospherePass;
  readonly texLib = new TextureLibrary();
  readonly sky: SkyRig;
  readonly vfx: VfxRig;
  private terrainRig!: TerrainRig;
  private water!: WaterRig;
  private veg!: VegetationRig;
  private arch!: ArchitectureRig;
  private grassField!: GrassField;
  private readonly entities = new Map<string, EntityVisual>();
  private readonly lockRing: THREE.Mesh;
  private readonly waterSky: WaterSkyState = {
    sunDir: new THREE.Vector3(0.5, 0.6, 0.5),
    sunColor: new THREE.Color(0xffdfa8),
    zenith: new THREE.Color(0x365f7a),
    horizon: new THREE.Color(0xb4c7c2),
    canopy: new THREE.Color(0x15200f),
    dayWeight: 1,
    sunSpot: new THREE.Vector4(0, 0, 1, 0),
  };
  private readonly camFwd = new THREE.Vector3();
  private readonly baseDpr = Math.min(MAX_DPR, window.devicePixelRatio || 1);
  private dpr = this.baseDpr;
  /** Adaptive internal-resolution multiplier on high-DPI displays (1 = native). */
  private resScale = 1;
  private frameEma = 0;
  private adaptAcc = 0;
  private lastFrameAt = 0;
  private overlayCovered = false;
  private readonly lightPool: PointLightPool;

  camYaw = 0;
  camPitch = 0.34;
  camDist = 6.2;
  /** Debug/profiling switch for the volumetric light-shaft pass. */
  shaftsEnabled = true;
  /** When set, the orbit camera pivots here instead of on the player (title-screen cinematic vista). */
  titleFocus: { x: number; z: number } | null = null;
  private readonly camPosCur = new THREE.Vector3();
  /** The sky as the grotto reads it, rebuilt every frame */
  private readonly caveSky: CavernSky = {
    lampMix: 0,
    dayWeight: 1,
    sunDir: new THREE.Vector3(0, 1, 0),
    sunColor: new THREE.Color(1, 1, 1),
    cloud: 0,
  };
  private readonly camLookCur = new THREE.Vector3();
  private camInit = false;
  private shakeAmp = 0;
  private fovCurrent = 52;
  private fovKick = 0;
  private lightningFlash = 0;
  private ready = false;
  private animTime = 0;

  private frameAcc = 0;
  private frameCount = 0;
  metrics: FrameMetrics = { fps: 60, frameMs: 16.6, drawCalls: 0, triangles: 0, workerThreads: 1, gtao: true, msaa: 4, dpr: 1, lights: 0 };

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.98;
    this.renderer.info.autoReset = false;
    this.texLib.maxAnisotropy = Math.min(16, this.renderer.capabilities.getMaxAnisotropy());

    this.camera = new THREE.PerspectiveCamera(52, window.innerWidth / window.innerHeight, 0.25, 920);
    // Layer 1 = foliage cards that opt out of the AO pre-pass (see LayeredGTAOPass)
    this.camera.layers.enable(1);
    // Constant-size point-light pool (real emitters are registered as invisible, see lightPool.ts)
    this.lightPool = new PointLightPool(this.scene, 6);

    // Full local-GPU post chain: Render -> Light Shafts -> Ground-Truth AO -> Restrained Bloom -> Grade -> Output
    const w = window.innerWidth;
    const h = window.innerHeight;
    // HDR scene buffers with 4× MSAA and resolved depth textures (EffectComposer bypasses the canvas MSAA, so
    // without these every roof ridge, bamboo culm and silhouette would alias). Both buffers must be equivalent
    // because the composer alternates which one receives the scene from frame to frame.
    const makeSceneTarget = (name: string): THREE.WebGLRenderTarget => {
      const depthTexture = new THREE.DepthTexture(w, h);
      depthTexture.type = THREE.UnsignedIntType;
      const rt = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples: 4, depthTexture });
      rt.texture.name = name;
      return rt;
    };
    this.composer = new EffectComposer(this.renderer, makeSceneTarget('GuWorld.SceneHDR'));
    this.composer.addPass(new SceneRenderPass(this.scene, this.camera, SCENE_LAYERS));

    this.atmosPass = new AtmospherePass(
      this.scene,
      this.camera,
      new THREE.ShaderMaterial({
        name: ATMOSPHERE_SHADER.name,
        uniforms: THREE.UniformsUtils.clone(ATMOSPHERE_SHADER.uniforms),
        vertexShader: ATMOSPHERE_SHADER.vertexShader,
        fragmentShader: ATMOSPHERE_SHADER.fragmentShader,
        depthTest: false,
        depthWrite: false,
      }),
    );
    this.composer.addPass(this.atmosPass);

    this.gtaoPass = new LayeredGTAOPass(this.scene, this.camera, w, h);
    this.gtaoPass.output = GTAOPass.OUTPUT.Default;
    this.gtaoPass.blendIntensity = 0.72;
    this.gtaoPass.updateGtaoMaterial({
      radius: 0.85,
      distanceExponent: 1.8,
      thickness: 1.35,
      distanceFallOff: 0.9,
      scale: 1.12,
      samples: 16,
    });
    this.gtaoPass.updatePdMaterial({
      lumaPhi: 10,
      depthPhi: 2,
      normalPhi: 3,
      radius: 4,
      radiusExponent: 1,
      rings: 2,
      samples: 12,
    });
    this.composer.addPass(this.gtaoPass);

    const bloom = new UnrealBloomPass(new THREE.Vector2(w, h), 0.24, 0.36, 0.94);
    // One NaN or Inf pixel in the scene would bleed through every blur level and come out as a black square
    // a third of the screen wide, so nothing that is not a finite, in-range colour is allowed into the chain
    bloom.materialHighPassFilter.fragmentShader = bloom.materialHighPassFilter.fragmentShader.replace(
      'vec4 texel = texture2D( tDiffuse, vUv );',
      `vec4 texel = texture2D( tDiffuse, vUv );
			if ( any( notEqual( texel, texel ) ) ) texel = vec4( 0.0 );
			texel.rgb = clamp( texel.rgb, vec3( 0.0 ), vec3( 4.0e4 ) );`,
    );
    this.composer.addPass(bloom);

    this.gradePass = new ShaderPass(CINEMA_GRADE_SHADER);
    this.composer.addPass(this.gradePass);
    this.composer.addPass(new OutputPass());
    this.applySize();

    this.sky = new SkyRig(this.scene, this.renderer, this.texLib);
    this.vfx = new VfxRig(this.texLib);
    this.scene.add(this.vfx.group);

    this.lockRing = new THREE.Mesh(
      new THREE.RingGeometry(0.68, 0.82, 32),
      new THREE.MeshBasicMaterial({ color: 0xdfb468, transparent: true, opacity: 0.85, side: THREE.DoubleSide, depthWrite: false }),
    );
    this.lockRing.rotation.x = -Math.PI * 0.5;
    markOverlay(this.lockRing);
    this.lockRing.visible = false;
    this.scene.add(this.lockRing);

    window.addEventListener('resize', () => this.onResize());
  }

  /** Multi-core parallel world build across up to 8 dedicated CPU worker threads. */
  async buildWorld(engine: GameEngine, onProgress?: (stage: string) => void): Promise<void> {
    const pool = new WorldWorkerPool(8);
    this.metrics.workerThreads = getActiveWorldWorkerCount() + this.sky.particleWorkerCount;

    try {
      onProgress?.(`多核并行构建（${pool.size} 线程）：青茅山 10.8 万顶点 PBR 地形与 8,000+ 植被…`);
      const [terrain, veg, arch] = await Promise.all([
        buildTerrain(this.texLib, pool),
        buildVegetation(this.texLib, engine.resources.nodes, pool),
        buildArchitecture(this.texLib),
      ]);

      this.terrainRig = terrain;
      this.veg = veg;
      this.arch = arch;
      this.scene.add(this.terrainRig.group);
      this.scene.add(this.veg.group);
      this.scene.add(this.arch.group);

      // Dense meadow around the camera, placed only where the terrain's splat map grows grass
      this.grassField = new GrassField(this.veg.grassFieldAsset, this.terrainRig.grassAt, heightAt);
      this.scene.add(this.grassField.mesh);

      onProgress?.('汇聚后山飞瀑、焦散流溪与晶簇地下灵泉…');
      this.water = new WaterRig(this.texLib, this.renderer);
      this.scene.add(this.water.group);

      // Route every static light through the pool: the shader sees a fixed light count forever
      clearEmitters();
      for (const root of [this.arch.group, this.water.group, this.vfx.group]) {
        root.traverse((o) => {
          if ((o as THREE.PointLight).isPointLight) registerEmitter(o as THREE.PointLight);
        });
      }

      // Launch dedicated live background particle physics worker with real brazier/torch coordinates
      this.sky.startParticleWorker(this.arch.emberSources);

      // The image-based light changes every lit material's program: it has to be in the scene before the
      // programs are compiled, or the first frame compiles them all again
      await this.sky.envReady;

      // The projectile group is normally empty at load. Include the first cast in the
      // real HDR and overlay passes before play so its shared programs can link here.
      await this.vfx.warmMoonBlade(async () => {
        markOverlay(this.vfx.group);
        const target = this.renderer.getRenderTarget();
        try {
          this.renderer.setRenderTarget(this.composer.readBuffer);
          this.renderer.compile(this.scene, this.camera);
          await this.renderer.compileAsync(this.vfx.group, this.camera, this.scene);
        } finally {
          this.renderer.setRenderTarget(target);
        }
        this.warmUpFrame();
      });
      this.ready = true;
      onProgress?.('青茅山落成');
    } finally {
      pool.dispose();
      this.metrics.workerThreads = getActiveWorldWorkerCount() + this.sky.particleWorkerCount;
    }
  }

  /** Compile the materials under `root` for the buffer the frame loop draws the scene into. Compiled with no
   * render target bound they are built for the screen, and built again the first time they are drawn. */
  private compileForFrame(root: THREE.Object3D): void {
    const target = this.renderer.getRenderTarget();
    this.renderer.setRenderTarget(this.composer.readBuffer);
    this.renderer.compile(root, this.camera, this.scene);
    this.renderer.setRenderTarget(target);
  }

  /** The frame loop's whole pass chain once, behind the loading screen and onto nothing. Nothing is culled for
   * it, so the shadow-map, ambient-occlusion and post-processing programs all link here, and every texture and
   * geometry the player may walk up to goes up to the GPU — none of it in front of the player. */
  private warmUpFrame(): void {
    const culled: THREE.Object3D[] = [];
    this.scene.traverse((o) => {
      if (o.frustumCulled) {
        o.frustumCulled = false;
        culled.push(o);
      }
    });
    const toScreen = this.composer.renderToScreen;
    this.composer.renderToScreen = false;
    try {
      this.composer.render();
    } finally {
      this.composer.renderToScreen = toScreen;
      for (const o of culled) o.frustumCulled = true;
      this.renderer.setRenderTarget(null);
    }
  }

  onResize(): void {
    this.applySize();
  }

  /** (Re)apply canvas, HDR buffer and AO sizes for the current window and internal pixel ratio. */
  private applySize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(this.dpr);
    this.renderer.setSize(w, h, false);
    this.composer.setSize(Math.round(w * this.dpr), Math.round(h * this.dpr));
    // AO is low-frequency once denoised: evaluate it at 3/4 resolution and let bilinear upsampling soften it
    const aoScale = Math.min(1.25, this.dpr) * 0.75;
    this.gtaoPass.setSize(Math.round(w * aoScale), Math.round(h * aoScale));
  }

  /**
   * While a full-screen modal veils the canvas the frozen backdrop is blurred and dimmed anyway, so the
   * heaviest background work is suspended: GTAO, light shafts and the 4096² shadow re-render are skipped and
   * the internal resolution drops to 1× — the panel itself then runs at the display's full refresh rate.
   */
  setOverlayCovered(covered: boolean): void {
    if (covered === this.overlayCovered) return;
    this.overlayCovered = covered;
    this.gtaoPass.enabled = !covered;
    this.renderer.shadowMap.autoUpdate = !covered;
    if (!covered) this.renderer.shadowMap.needsUpdate = true;
    const dpr = this.targetDpr();
    if (dpr !== this.dpr) {
      this.dpr = dpr;
      this.applySize();
    }
  }

  private targetDpr(): number {
    return this.overlayCovered ? Math.min(1, this.baseDpr) : this.baseDpr * this.resScale;
  }

  /**
   * Adaptive internal resolution for high-DPI displays: tracks the real frame interval and, only when the
   * GPU cannot hold budget, steps the render scale down (never below 1 device pixel per CSS pixel). It steps
   * back up when there is headroom. At devicePixelRatio <= 1 it never intervenes.
   */
  private adaptResolution(): void {
    if (this.baseDpr <= 1.01) return;
    const now = performance.now();
    if (this.lastFrameAt > 0) {
      const interval = Math.min(0.05, (now - this.lastFrameAt) / 1000);
      this.frameEma = this.frameEma <= 0 ? interval : this.frameEma * 0.94 + interval * 0.06;
    }
    this.lastFrameAt = now;
    this.adaptAcc += 1;
    if (this.adaptAcc < 150) return;
    this.adaptAcc = 0;
    let scale = this.resScale;
    if (this.frameEma > 0.0115 && scale > 0.62) scale = Math.max(0.62, scale - 0.12);
    else if (this.frameEma < 0.0066 && scale < 1) scale = Math.min(1, scale + 0.06);
    if (scale !== this.resScale) {
      this.resScale = scale;
      const dpr = this.targetDpr();
      if (dpr !== this.dpr) {
        this.dpr = dpr;
        this.applySize();
      }
    }
  }

  resolveMove(fromX: number, fromZ: number, toX: number, toZ: number, radius = 0.52): { x: number; z: number } {
    let x = toX;
    let z = toZ;
    if (!isWalkable(x, z)) {
      if (isWalkable(x, fromZ)) z = fromZ;
      else if (isWalkable(fromX, z)) x = fromX;
      else return { x: fromX, z: fromZ };
    }
    if (this.arch) {
      for (const box of this.arch.colliders) {
        const moved = pushOutOfBox(x, z, radius, box);
        const res = box.stairRails
          ? ACADEMY_STAIRS.guardPorch(fromX, fromZ, ACADEMY_STAIRS.guard(fromX, fromZ, moved, radius), radius)
          : moved;
        x = res.x;
        z = res.z;
      }
    }
    return { x, z };
  }

  /** An earlier save may be inside a rail or below the low deck.
   * Never move an unrelated, dead or already desynchronized combat body. */
  reconcileStairRestore(engine: GameEngine): void {
    const f = engine.playerFighter, p = engine.player.pos;
    if (!engine.player.alive || !f?.alive || f.state === 'dead' || f.x !== p.x || f.z !== p.z) return;
    const radius = f.radius + 0.12;
    const rail = ACADEMY_STAIRS.restoreRailOrigin(p.x, p.z, radius);
    const safe = ACADEMY_STAIRS.restorePorchOrigin(rail ?? p, radius, f) ?? rail;
    if (!safe) return;
    p.x = f.x = safe.x;
    p.z = f.z = safe.z;
  }

  /** A dodge can move the player during the simulation tick even when
   * normal movement was rejected. Never let that motion cross the new
   * drop at a rail or the closed door. Leave other dashes untouched. */
  containStairDash(engine: GameEngine, fromX: number, fromZ: number): void {
    const f = engine.playerFighter;
    if (!f?.alive) return;
    const radius = f.radius + 0.12; // same clearance as ordinary movement
    if (!ACADEMY_STAIRS.crossesEntrance(fromX, fromZ, f, radius)) return;
    const safe = this.resolveMove(fromX, fromZ, f.x, f.z, radius);
    f.x = engine.player.pos.x = safe.x;
    f.z = engine.player.pos.z = safe.z;
  }

  clearEntities(): void {
    for (const v of this.entities.values()) this.scene.remove(v.root);
    this.entities.clear();
    this.camInit = false;
  }

  addShake(amount: number): void {
    this.shakeAmp = Math.min(0.65, Math.max(this.shakeAmp, amount));
  }

  /** Inspection aid: the first surfaces along the ray through a normalised device coordinate, every layer. */
  pick(ndcX: number, ndcY: number, count = 6): { dist: number; type: string; material: string; colour: string; opacity: number; transparent: boolean; layers: number }[] {
    const rc = new THREE.Raycaster();
    rc.params.Points.threshold = 0;
    rc.layers.mask = 0xffffffff;
    rc.setFromCamera(new THREE.Vector2(ndcX, ndcY), this.camera);
    return rc
      .intersectObjects(this.scene.children, true)
      .filter((h) => h.object.visible && h.object.type !== 'Points' && h.object.type !== 'Sprite' && h.object.type !== 'Line')
      .slice(0, count)
      .map((h) => {
        const m = (h.object as THREE.Mesh).material as THREE.Material | undefined;
        const col = (m as THREE.MeshBasicMaterial | undefined)?.color;
        return {
          dist: Math.round(h.distance * 100) / 100,
          type: h.object.type,
          material: m?.type ?? '',
          colour: col ? '#' + col.getHexString() : '',
          opacity: m?.opacity ?? 1,
          transparent: m?.transparent ?? false,
          layers: h.object.layers.mask,
        };
      });
  }

  /** Place the orbit camera at its target immediately (no damped flight) — used by debug teleports. */
  /** Whether a point on the ground lies within one of the scene's enclosed volumes (the grotto). */
  private insideCavern(x: number, z: number): boolean {
    if (!this.arch) return false;
    for (const b of this.arch.cameraBounds) {
      const dx = (x - b.cx) / b.rx;
      const dz = (z - b.cz) / b.rz;
      if (dx * dx + dz * dz < 1) return true;
    }
    return false;
  }

  snapCamera(): void {
    this.camInit = false;
  }

  renderFrame(engine: GameEngine, dt: number, events: readonly CombatEvent[], lockTargetId: string | null): { hitstop: number } {
    if (!this.ready) return { hitstop: 0 };
    this.animTime += dt;
    this.adaptResolution();

    const fxFeedback = this.vfx.handleEvents(events);
    if (fxFeedback.shake > 0) this.addShake(fxFeedback.shake);
    if (fxFeedback.fovKick > 0) this.fovKick = Math.max(this.fovKick, fxFeedback.fovKick);
    this.vfx.syncProjectiles(engine.combat.projectiles, dt);
    this.vfx.update(dt);

    artPerformance?.mark('beforeEntities');
    const playerSpeed = this.syncEntities(engine, dt, lockTargetId, events);
    artPerformance?.mark('entities');

    const p = engine.player;
    const focusX = this.titleFocus ? this.titleFocus.x : p.pos.x;
    const focusZ = this.titleFocus ? this.titleFocus.z : p.pos.z;
    const py = this.titleFocus ? heightAt(focusX, focusZ) : walkSurfaceAt(focusX, focusZ);

    // Smooth dynamic FOV kick on sprint, dodge & heavy combat strikes
    this.fovKick = Math.max(0, this.fovKick - dt * 11.0);
    const targetFov = 52 + Math.min(4.8, Math.max(0, playerSpeed - 4.3) * 1.6) + this.fovKick;
    if (Math.abs(targetFov - this.fovCurrent) > 0.02) {
      this.fovCurrent = THREE.MathUtils.lerp(this.fovCurrent, targetFov, 1 - Math.exp(-9 * dt));
      this.camera.fov = this.fovCurrent;
      this.camera.updateProjectionMatrix();
    }

    this.updateCamera(engine, dt, focusX, py, focusZ, lockTargetId);

    if (engine.weather.lightning(engine.rng)) this.lightningFlash = 1.0;
    this.lightningFlash = Math.max(0, this.lightningFlash - dt * 4.5);

    this.sky.update(this.scene, this.camera, {
      hour: engine.clock.hour,
      weather: engine.weather.current,
      cloud: engine.weather.cloud,
      intensity: engine.weather.intensity,
      dt,
      focusX: p.pos.x,
      focusY: py,
      focusZ: p.pos.z,
      lightningFlash: this.lightningFlash,
    });
    this.terrainRig.update(dt);
    // The grotto reads the sun first: the pool is shaded against the patch its shaft casts this very frame
    const cs = this.caveSky;
    cs.lampMix = this.sky.lampMix;
    cs.dayWeight = this.sky.dayWeight;
    cs.sunDir.copy(this.sky.sunDir);
    cs.sunColor.copy(this.sky.sunColor);
    cs.cloud = engine.weather.cloud;
    this.arch.update(dt, cs, engine.inheritance.state.doorOpen, engine.inheritance.state.claimedBy !== null);
    const spriteScale = this.renderer.domElement.height * 0.5;
    this.arch.glowUniforms.uScale.value = spriteScale;
    this.arch.dustUniforms.uScale.value = spriteScale;

    const ws = this.waterSky;
    ws.sunDir.copy(this.sky.sunDir);
    ws.sunColor.copy(this.sky.sunColor).multiplyScalar(0.22 + 0.78 * this.sky.dayWeight);
    ws.zenith.copy(this.sky.zenithColor);
    ws.horizon.copy(this.sky.horizonColor);
    ws.canopy.copy(this.sky.canopyColor);
    ws.dayWeight = this.sky.dayWeight;
    ws.sunSpot = this.arch.sunSpot;
    this.water.update(dt, this.camera, ws);
    const wind = engine.weather.current === 'rain' ? 1.85 : engine.weather.current === 'mist' ? 0.72 : 1.05;
    this.veg.update(dt, wind);

    // Update atmospheric sun-shaft glare coordinates for Cinema Grade Pass + volumetric light shaft pass
    const sunWorld = this.camera.position.clone().addScaledVector(this.sky.sunDir, 420);
    sunWorld.project(this.camera);
    this.camera.getWorldDirection(this.camFwd);
    const facingSun = Math.max(0, this.camFwd.dot(this.sky.sunDir));
    const glare = Math.pow(facingSun, 3.0) * this.sky.dayWeight * (1 - engine.weather.cloud * 0.7) * 0.85;
    const sunX = sunWorld.x * 0.5 + 0.5;
    const sunY = sunWorld.y * 0.5 + 0.5;
    this.gradePass.uniforms.uTime.value = this.animTime;
    this.gradePass.uniforms.uSunScreen.value.set(sunX, sunY);
    this.gradePass.uniforms.uSunGlare.value = glare;
    this.gradePass.uniforms.uSunTint.value.copy(this.sky.sunColor);

    // Crepuscular rays: strongest with a low sun seen through canopy gaps, thickened by valley mist
    const lowSun = 1 - THREE.MathUtils.smoothstep(this.sky.sunDir.y, 0.3, 0.9);
    const offScreen = Math.max(0, Math.abs(sunX - 0.5) - 0.5, Math.abs(sunY - 0.5) - 0.5);
    const mistBoost = engine.weather.current === 'mist' ? 1.25 : engine.weather.current === 'rain' ? 0.55 : 0;
    const shaft = 0.6 * this.sky.dayWeight * (1 - engine.weather.cloud * 0.5) * (0.3 + 0.7 * lowSun) * facingSun * (1 + mistBoost) * (1 - THREE.MathUtils.smoothstep(offScreen, 0.05, 0.9));
    // Atmosphere: crepuscular rays plus aerial perspective, followed in the same draw by the unlit glow layer
    const u = this.atmosPass.material.uniforms;
    this.camera.updateMatrixWorld();
    const tanHalf = Math.tan(THREE.MathUtils.degToRad(this.camera.fov) * 0.5);
    u.uCamWorld.value.copy(this.camera.matrixWorld);
    u.uRayScale.value.set(tanHalf * this.camera.aspect, tanHalf);
    u.uDepthParams.value.set(this.camera.near, this.camera.far);
    u.uSunScreen.value.set(sunX, sunY);
    u.uShaft.value = this.shaftsEnabled && !this.overlayCovered ? shaft : 0;
    const atmos = this.sky.atmos;
    u.uFog.value.set(atmos.haze, atmos.density, atmos.falloff, atmos.mie);
    u.uFogRef.value = atmos.reference;
    u.uFogColor.value.copy(atmos.color);
    u.uSunDir.value.copy(this.sky.sunDir);
    u.uSunColor.value.copy(this.sky.sunColor).multiplyScalar(0.25 + 0.75 * this.sky.dayWeight);
    markOverlay(this.vfx.group);

    this.grassField.update(this.camera.position.x, this.camera.position.z);

    // Bind this frame's nearest light emitters now that every rig has written its latest flicker/position
    this.lightPool.update(this.camera.position, dt);

    const t0 = performance.now();
    this.renderer.info.reset();
    this.composer.render();
    const frameMs = performance.now() - t0;
    artPerformance?.submit(frameMs);

    this.frameAcc += dt;
    this.frameCount += 1;
    if (this.frameAcc >= 0.5) {
      this.metrics = {
        fps: Math.round(this.frameCount / this.frameAcc),
        frameMs: Math.round(frameMs * 10) / 10,
        drawCalls: this.renderer.info.render.calls,
        triangles: this.renderer.info.render.triangles,
        workerThreads: getActiveWorldWorkerCount() + this.sky.particleWorkerCount,
        gtao: this.gtaoPass.enabled,
        msaa: 4,
        dpr: Math.round(this.dpr * 100) / 100,
        lights: this.lightPool.activeCount,
      };
      this.frameAcc = 0;
      this.frameCount = 0;
    }

    return { hitstop: fxFeedback.hitstop };
  }

  private syncEntities(engine: GameEngine, dt: number, lockTargetId: string | null, events: readonly CombatEvent[]): number {
    const aliveKeys = new Set<string>();
    const px = engine.player.pos.x;
    const pz = engine.player.pos.z;
    let playerSpeed = 0;

    for (const c of engine.characters.values()) {
      const dist = Math.hypot(c.pos.x - px, c.pos.z - pz);
      if (!c.isPlayer && (!c.visible || dist > 118)) continue;
      aliveKeys.add(c.id);

      let vis = this.entities.get(c.id);
      if (!vis) {
        const human = buildHumanoid(c.appearance, c.name, this.texLib, c.isPlayer || c.id === 'fangyuan', 'robe', c.id);
        human.root.position.set(c.pos.x, walkSurfaceAt(c.pos.x, c.pos.z), c.pos.z);
        this.scene.add(human.root);
        this.compileForFrame(human.root);
        vis = { kind: 'human', human, root: human.root, lastX: c.pos.x, lastZ: c.pos.z, lastYaw: c.facing };
        this.entities.set(c.id, vis);
      }

      const fighter = engine.combat.get(c.id);
      const tx = fighter ? fighter.x : c.pos.x;
      const tz = fighter ? fighter.z : c.pos.z;
      const ty = walkSurfaceAt(tx, tz);
      const targetYaw = fighter ? fighter.facing : c.facing;

      if (c.isPlayer) {
        vis.root.position.set(tx, ty, tz);
        vis.root.rotation.y = lerpAngle(vis.root.rotation.y, targetYaw, 1 - Math.exp(-18 * dt));
      } else {
        vis.root.position.x = THREE.MathUtils.lerp(vis.root.position.x, tx, Math.min(1, dt * 12));
        vis.root.position.z = THREE.MathUtils.lerp(vis.root.position.z, tz, Math.min(1, dt * 12));
        vis.root.position.y = walkSurfaceAt(vis.root.position.x, vis.root.position.z);
        vis.root.rotation.y = lerpAngle(vis.root.rotation.y, targetYaw, Math.min(1, dt * 11));
      }

      const moved = Math.hypot(vis.root.position.x - vis.lastX, vis.root.position.z - vis.lastZ);
      const speed = dt > 1e-4 ? moved / dt : 0;
      const turnRate = dt > 1e-4 ? angleDelta(vis.lastYaw, vis.root.rotation.y) / dt : 0;
      vis.lastX = vis.root.position.x;
      vis.lastZ = vis.root.position.z;
      vis.lastYaw = vis.root.rotation.y;
      if (c.isPlayer) playerSpeed = speed;

      const hasMoon = engine.gu.ownedBy(c.id).some((g) => (g.definitionId === 'moonlight_gu' || g.definitionId === 'moonglow_gu') && g.refinedProgress >= 100);
      const effects = fighter?.effects ?? [];
      const guard = effects.find((e) => e.kind === 'defense' && e.sourceGuId);
      const hit = guard && events.find((ev) => ev.type === 'hit' && ev.target === c.id && ev.guardGuId);
      const followingThrough = fighter?.state === 'active' || fighter?.state === 'recovery';
      vis.human!.update({
        dt,
        speed,
        turnRate,
        combatState: fighter?.state ?? 'idle',
        stateTimer: fighter?.stateTimer ?? 0,
        actionLabel: fighter?.pending?.label ?? (followingThrough ? fighter?.lastActionLabel ?? '' : ''),
        hitFlash: fighter?.hitFlash ?? 0,
        alive: c.alive,
        jadeSkin: !!guard,
        guard,
        guardHit: hit?.type === 'hit' ? hit : undefined,
        strengthBuff: effects.some((e) => e.kind === 'strength'),
        stealth: effects.some((e) => e.kind === 'stealth'),
        hasMoonBrand: hasMoon,
        groundHeight: walkSurfaceAt,
        flight: ACADEMY_STAIRS.nearFlight(vis.root.position.x, vis.root.position.z) ? ACADEMY_STAIRS : undefined,
        fillLight: 0.14 + 0.4 * this.sky.lampMix + (this.insideCavern(c.pos.x, c.pos.z) ? 0.68 : 0),
      });
      const camDistToNpc = Math.hypot(vis.root.position.x - this.camera.position.x, vis.root.position.z - this.camera.position.z);
      vis.human!.setLabelVisible(!c.isPlayer && camDistToNpc > 2.2 && (dist < 7.5 || lockTargetId === c.id), c.title ? `${c.name}·${c.title}` : c.name);
    }

    for (const f of engine.combat.combatants.values()) {
      if (engine.characters.has(f.id)) continue;
      if (!f.alive && f.hitFlash <= 0) continue;
      const dist = Math.hypot(f.x - px, f.z - pz);
      if (dist > 118) continue;
      aliveKeys.add(f.id);

      let vis = this.entities.get(f.id);
      if (!vis) {
        const bKind = classifyBeast(f);
        const beast = buildBeast(bKind, this.texLib);
        beast.root.position.set(f.x, walkSurfaceAt(f.x, f.z), f.z);
        this.scene.add(beast.root);
        this.compileForFrame(beast.root);
        vis = { kind: 'beast', beast, root: beast.root, lastX: f.x, lastZ: f.z, lastYaw: f.facing };
        this.entities.set(f.id, vis);
      }

      vis.root.position.x = THREE.MathUtils.lerp(vis.root.position.x, f.x, Math.min(1, dt * 14));
      vis.root.position.z = THREE.MathUtils.lerp(vis.root.position.z, f.z, Math.min(1, dt * 14));
      vis.root.position.y = walkSurfaceAt(vis.root.position.x, vis.root.position.z);
      vis.root.rotation.y = lerpAngle(vis.root.rotation.y, f.facing, Math.min(1, dt * 11));

      const moved = Math.hypot(vis.root.position.x - vis.lastX, vis.root.position.z - vis.lastZ);
      const speed = dt > 1e-4 ? moved / dt : 0;
      vis.lastX = vis.root.position.x;
      vis.lastZ = vis.root.position.z;

      vis.beast!.update({
        dt,
        speed,
        combatState: f.state,
        hitFlash: f.hitFlash,
        alive: f.alive,
      });
    }

    for (const [id, vis] of this.entities.entries()) {
      if (!aliveKeys.has(id)) {
        this.scene.remove(vis.root);
        this.entities.delete(id);
      }
    }

    if (lockTargetId) {
      const f = engine.combat.get(lockTargetId);
      if (f && f.alive) {
        this.lockRing.visible = true;
        this.lockRing.position.set(f.x, walkSurfaceAt(f.x, f.z) + 0.12, f.z);
        this.lockRing.rotation.z += dt * 1.6;
      } else {
        this.lockRing.visible = false;
      }
    } else {
      this.lockRing.visible = false;
    }

    return playerSpeed;
  }

  private updateCamera(
    engine: GameEngine,
    dt: number,
    px: number,
    py: number,
    pz: number,
    lockTargetId: string | null,
  ): void {
    if (lockTargetId) {
      const target = engine.combat.get(lockTargetId);
      if (target && target.alive) {
        const desiredYaw = Math.atan2(px - target.x, pz - target.z);
        this.camYaw = lerpAngle(this.camYaw, desiredYaw, Math.min(1, dt * 4.5));
      }
    }

    const lowStance = !this.titleFocus && engine.playerFighter?.state === 'dodge';
    const pivot = new THREE.Vector3(px, py + (lowStance ? 1.08 : 1.58), pz);
    const horiz = Math.cos(this.camPitch) * this.camDist;
    const vert = Math.sin(this.camPitch) * this.camDist;
    const rawPos = new THREE.Vector3(
      pivot.x + Math.sin(this.camYaw) * horiz,
      pivot.y + vert,
      pivot.z + Math.cos(this.camYaw) * horiz,
    );

    // Keep the true line of flight clear of the caster's head. Slide from the collision-safe orbit
    // position and ray-test again so the shoulder offset cannot put the camera through a wall.
    let safePos = this.clipCamera(pivot, rawPos);
    let look = pivot;
    const caster = engine.playerFighter;
    const casting = caster?.pending?.label === 'gu:moonBlade'
      || ((caster?.state === 'active' || caster?.state === 'recovery') && caster.lastActionLabel === 'gu:moonBlade');
    if (!this.titleFocus && (casting || engine.combat.projectiles.some((p) => p.ownerId === engine.player.id))) {
      const right = new THREE.Vector3(Math.cos(this.camYaw), 0, -Math.sin(this.camYaw));
      let offset = Math.min(1.10, safePos.distanceTo(pivot) * 0.45);
      if (besidePorch(pivot)) {
        const { local, porch } = ACADEMY_STAIRS, p = local(px, pz);
        const space = Math.max(Math.abs(p.x) - porch.side, p.z - porch.front, porch.back - p.z);
        offset = Math.min(offset, (space - porchEyePad) * 0.5);
      }
      safePos = this.clipCamera(pivot, safePos.addScaledVector(right, offset));
      const shoulder = (safePos.x - px) * right.x + (safePos.z - pz) * right.z;
      // Aim over the shoulder, but keep ground-side clearance anchored at
      // the player instead of a target that can slide under the gallery.
      if (!this.titleFocus && besidePorch(pivot)) look = pivot.clone();
      look.addScaledVector(right, shoulder * 0.55);
    }

    if (!this.camInit) {
      this.camPosCur.copy(safePos);
      this.camLookCur.copy(look);
      this.camInit = true;
    } else {
      const s = 1 - Math.exp(-dt * 12);
      if (!this.titleFocus && (supportedSchool(pivot) || besidePorch(pivot))) {
        // A post can release metres of camera arm at once. Bound that
        // travel to a half orbit per second, twice that on a full reversal.
        const opposed = (this.camPosCur.x - pivot.x) * (safePos.x - pivot.x)
          + (this.camPosCur.z - pivot.z) * (safePos.z - pivot.z) < 0;
        const span = dt * Math.PI * this.camDist * (opposed ? 2 : 1);
        const distance = this.camPosCur.distanceTo(safePos);
        const next = this.camPosCur.clone().lerp(safePos, distance * s > span ? span / distance : s);
        keepOutsideSchool(pivot, next);
        if (next.distanceTo(this.camPosCur) > span + 1e-6) {
          // A corner lies across the chord. Retract on the old clear ray
          // first instead of cutting through a post to follow the mouse.
          this.camPosCur.lerp(pivot, Math.min(1, span / Math.max(1e-6, this.camPosCur.distanceTo(pivot))));
        } else {
          this.camPosCur.copy(next);
        }
      } else {
        this.camPosCur.lerp(safePos, s);
      }
      // A quick backstep can leave the damped camera behind a railing for several frames.
      if (!this.titleFocus && this.camPosCur.distanceToSquared(pivot) > safePos.distanceToSquared(pivot)) {
        this.camPosCur.copy(this.clipCamera(pivot, this.camPosCur, true));
      }
      if (!this.titleFocus) keepOutsideSchool(pivot, this.camPosCur);
      this.camLookCur.lerp(look, s);
    }

    this.shakeAmp = Math.max(0, this.shakeAmp - dt * 1.8);
    const sx = (Math.random() - 0.5) * this.shakeAmp;
    const sy = (Math.random() - 0.5) * this.shakeAmp;
    this.camera.position.set(this.camPosCur.x + sx, this.camPosCur.y + sy, this.camPosCur.z);
    // A turn can leave the damped/shaken eye behind the wall, even if both
    // requested endpoints were valid. Check the ground-side trim as well.
    if (!this.titleFocus) keepOutsideSchool(pivot, this.camera.position, true);
    this.camera.lookAt(this.camLookCur.x, this.camLookCur.y + 0.12, this.camLookCur.z);
  }

  private clipCamera(pivot: THREE.Vector3, desired: THREE.Vector3, damped = false): THREE.Vector3 {
    const out = desired.clone();
    // Only the original orbit samples the school's padded overhang. Sampling
    // it twice applies the 24% floor to an already shortened ray at Z=5 m.
    // The actual door, post and lamp are checked on both passes below.
    const stair = !this.titleFocus && ((damped && supportedSchool(pivot)) || besidePorch(pivot));
    const steps = 8;
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const sx = THREE.MathUtils.lerp(pivot.x, desired.x, t);
      const sy = THREE.MathUtils.lerp(pivot.y, desired.y, t);
      const sz = THREE.MathUtils.lerp(pivot.z, desired.z, t);
      const ground = heightAt(sx, sz) + 0.55;
      if (sy < ground) out.y = Math.max(out.y, ground);
      if (this.arch) {
        let blocked = false;
        for (const b of this.arch.colliders) {
          if (stair && b.stairRails) continue;
          if (pointInBox(sx, sz, b, 0.35) && !(b.deck && pointInBox(pivot.x, pivot.z, b, 0.35))) {
            blocked = true;
            break;
          }
        }
        if (blocked) {
          const safeT = Math.max(0.24, (i - 1) / steps);
          out.lerpVectors(pivot, desired, safeT);
          out.y = Math.max(out.y, heightAt(out.x, out.z) + 0.6);
          return this.titleFocus ? out : keepOutsideSchool(pivot, out);
        }
      }
    }
    const gEnd = heightAt(out.x, out.z) + 0.6;
    if (out.y < gEnd) out.y = gEnd;
    // Caverns: the camera stays on the inside of the walls while the player is within
    for (const b of this.arch?.cameraBounds ?? []) out.copy(keepInsideVolume(pivot, out, b));
    return this.titleFocus ? out : keepOutsideSchool(pivot, out);
  }
}

/** The camera overhang intentionally exempts a pivot on the porch. That
 * exemption must not put a camera behind the *solid* school door when the
 * player turns around on the flight. Do not raise the adjacent ground lane
 * or change the camera exception at any other building. */
function supportedSchool(pivot: THREE.Vector3): boolean {
  const y = ACADEMY_STAIRS.surface(pivot.x, pivot.z);
  return y !== undefined && pivot.y >= y + 0.5 && pivot.y <= y + 2.2;
}

/** A ground-side pivot cannot use the elevated gallery exemption, nor
 * the generic 24% minimum arm: even at minimum zoom it crosses the trim. */
const porchEyePad = 0.10;
function besidePorch(pivot: THREE.Vector3): boolean {
  const h = pivot.y - ACADEMY_STAIRS.originY;
  if (h < 0.5 || h > 2.2) return false;
  const { local, porch, rail, post } = ACADEMY_STAIRS;
  const p = local(pivot.x, pivot.z);
  return Math.abs(p.x) <= porch.side + 5 && Math.abs(p.z) <= porch.front + 5
    && (Math.abs(p.x) >= porch.side + porchEyePad || p.z <= porch.back - porchEyePad
      || (p.z >= porch.front + porchEyePad && Math.abs(p.x) > rail + post));
}

/** Sightlines across the stair can pass above the raking rail, but not
 * through it. Clip the ray against its rising profile and the waylight. */
function groundOrbit(pivot: THREE.Vector3, eye: THREE.Vector3): number {
  const { porchHit, porch, rail, foot, front, rise, bottomY, originY } = ACADEMY_STAIRS;
  const a = ACADEMY_STAIRS.local(pivot.x, pivot.z), b = ACADEMY_STAIRS.local(eye.x, eye.z);
  let t = porchHit(a, b, porchEyePad)?.t ?? 1;
  // A grazing ray can go from 15 m of clear arm to 30 cm in a single
  // lateral step. Retract progressively as it approaches an outside corner.
  const dx = b.x - a.x, dz = b.z - a.z, length = Math.hypot(dx, dz);
  if (length < 1e-8) return t;
  function ease(start: number, toward: number, miss: (at: number) => number, blend = 1) {
    if (toward <= 0.02 * length || start >= toward) return;
    const at = Math.max(0, start / toward);
    const gap = Math.max(0, -start, miss(at));
    const weight = blend * THREE.MathUtils.smoothstep(toward / length, 0.02, 0.08);
    t = Math.min(t, THREE.MathUtils.lerp(1, at + 7 * gap / length, weight));
  }
  const end = porch.side + porchEyePad, near = porch.front + porchEyePad, far = porch.back - porchEyePad;
  const pastEnd = (k: number) => Math.abs(a.x + k * dx) - end;
  ease(a.z - near, -dz, pastEnd);
  ease(far - a.z, dz, pastEnd);
  ease(Math.abs(a.x) - end, -Math.sign(a.x) * dx, k => Math.max(far - a.z - k * dz, a.z + k * dz - near));
  if (Math.max(a.z, b.z) < front) return t;
  const slope = rise / ACADEMY.stairRun;
  // Fade the anticipation at the open cross-aisle, never the actual hit.
  const blend = THREE.MathUtils.smoothstep(Math.abs(a.x) - rail, ACADEMY_STAIRS.post, 0.44);
  for (const side of [-1, 1]) {
    const x0 = side * a.x - rail, x1 = side * b.x - rail;
    if (x0 > 0) ease(x0 - 0.15, x0 - x1, k => {
      const z = a.z + k * dz, h = pivot.y + k * (eye.y - pivot.y) - originY;
      return Math.max(front - z, z - foot - 0.15, h - bottomY - 0.99 + (z - foot) * slope);
    }, blend);
    if (x0 > 0) ease(x0 - 0.24, x0 - x1, k =>
      Math.max(Math.abs(a.z + k * dz - foot) - 0.20, pivot.y + k * (eye.y - pivot.y) - originY - 1.41), blend);
    if (Math.min(x0, x1) > 0.24 || Math.max(x0, x1) < -0.24) continue;
    const clip = (width: number, start: number, end: number, height: number, gradient: number) => {
      let enter = 0, leave = t;
      // Intersection of half spaces u + (v-u)*time <= 0.
      function plane(u: number, v: number) {
        if (u > 0) enter = v > 0 ? Infinity : Math.max(enter, u / (u - v));
        else if (v > 0) leave = Math.min(leave, u / (u - v));
      }
      plane(x0 - width, x1 - width);
      plane(-x0 - width, -x1 - width);
      plane(start - a.z, start - b.z);
      plane(a.z - end, b.z - end);
      plane(pivot.y - originY - height + (a.z - foot) * gradient,
        eye.y - originY - height + (b.z - foot) * gradient);
      if (enter < leave) t = enter;
    };
    clip(0.15, front, foot + 0.15, bottomY + 0.99, slope);
    clip(0.24, foot - 0.20, foot + 0.20, 1.41, 0);
  }
  return t;
}

function keepOutsideSchool(pivot: THREE.Vector3, eye: THREE.Vector3, final = false): THREE.Vector3 {
  if (besidePorch(pivot)) {
    // The dodge pivot drops immediately, before the torso has settled.
    // Keep a close reverse above the old topknot, including that first frame.
    const t = groundOrbit(pivot, eye);
    if (t < 1 - 1e-9) eye.lerpVectors(pivot, eye, t);
    const distance = Math.hypot(eye.x - pivot.x, eye.z - pivot.z);
    const lift = 1 - THREE.MathUtils.smoothstep(distance, 0.34, 1.68);
    eye.y = Math.max(eye.y, pivot.y + (ACADEMY_STAIRS.originY + 2.30 - pivot.y) * lift);
    return eye;
  }
  if (!supportedSchool(pivot)) return eye;
  const a = ACADEMY_STAIRS.local(pivot.x, pivot.z), b = ACADEMY_STAIRS.local(eye.x, eye.z);
  // Door slab, wood trim and projecting rings finish 0.265 m past the wall.
  const limit = ACADEMY.depth / 2 + 0.34;
  if (a.z <= limit) return eye;
  let t = b.z < limit ? (a.z - limit) / (a.z - b.z) : 1;
  // At either side of the aperture the two existing porch posts block the
  // sightline. Stop just inside the nearer post, not the whole gallery.
  const inner = (ACADEMY.width + 1.5) * 0.14 - 0.20;
  if (Math.abs(b.x) > inner) {
    const cross = (Math.sign(b.x) * inner - a.x) / (b.x - a.x);
    const z = a.z + cross * (b.z - a.z);
    if (Math.abs(z - ACADEMY_STAIRS.deckDepth * 0.48) <= 0.32) t = Math.min(t, cross);
  }
  // A side-on orbit at the top pair of steps can also run directly
  // through a pendant. Clip only rays reaching its swept shade volume.
  const lamp = ACADEMY.width * 0.36 - 0.34;
  if (Math.abs(b.x) > lamp) {
    const cross = (Math.sign(b.x) * lamp - a.x) / (b.x - a.x);
    const z = a.z + cross * (b.z - a.z);
    const h = pivot.y + cross * (eye.y - pivot.y) - ACADEMY_STAIRS.originY;
    if (Math.abs(z - (ACADEMY.depth / 2 + 1.1)) <= 0.36 && h > 3.5 && h < 4.85) t = Math.min(t, cross);
  }
  const clipped = t < 1 - 1e-9;
  if (clipped) eye.lerpVectors(pivot, eye, t);
  // A fast reverse can sweep across the skull even on a clear chord.
  // Keep this final near-plane correction out of the damping state.
  if (clipped || final) {
    const distance = Math.hypot(eye.x - pivot.x, eye.z - pivot.z);
    const lift = 1 - THREE.MathUtils.smoothstep(distance, 0.31, clipped ? 1.15 : 0.68);
    if (lift > 0) eye.y = Math.max(eye.y, pivot.y + lift * 0.55);
  }
  return eye;
}

function classifyBeast(f: Combatant): BeastKind {
  if (f.team === 'target' || f.id.includes('puppet')) return 'puppet';
  if (f.id.includes('alpha') || f.name.includes('狼王')) return 'alpha';
  if (f.id.includes('wolf') || f.name.includes('狼')) return 'wolf';
  if (f.id.includes('guardian') || f.name.includes('裂牙')) return 'guardian';
  return 'boar';
}

function angleDelta(a: number, b: number): number {
  let diff = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

function lerpAngle(a: number, b: number, t: number): number {
  return a + angleDelta(a, b) * t;
}

/**
 * Pull a desired camera position back along its line from the pivot until it lies in a volume again. Nothing
 * changes unless the pivot itself is inside, so the camera is never dragged in from open air.
 */
function keepInsideVolume(pivot: THREE.Vector3, desired: THREE.Vector3, b: CameraBounds): THREE.Vector3 {
  const inside = (p: THREE.Vector3): boolean => {
    const dx = (p.x - b.cx) / b.rx;
    const dy = (p.y - b.cy) / b.ry;
    const dz = (p.z - b.cz) / b.rz;
    if (dx * dx + dy * dy + dz * dz < 1) return true;
    const c = b.corridor;
    return p.y < c.ceiling && Math.abs(p.x - c.cx) < c.hx && Math.abs(p.z - c.cz) < c.hz;
  };
  if (!inside(pivot) || inside(desired)) return desired;
  const probe = new THREE.Vector3();
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 9; i++) {
    const mid = (lo + hi) * 0.5;
    probe.lerpVectors(pivot, desired, mid);
    if (inside(probe)) lo = mid;
    else hi = mid;
  }
  const out = new THREE.Vector3().lerpVectors(pivot, desired, lo);
  // Never let the pull-in end closer than a shoulder's distance behind the player
  if (out.distanceToSquared(pivot) < 0.45 * 0.45) out.set(pivot.x, pivot.y + 0.3, pivot.z);
  return out;
}

// Stilt houses use THREE's +Y yaw; other boxes store planar (X,Z) rotation.
// Camera and movement share the frame, but test different footprints.
function worldToBoxAngle(box: BoxCollider): number {
  return box.deck ? box.rot : -box.rot;
}

function pointInBox(x: number, z: number, box: BoxCollider, pad: number): boolean {
  const dx = x - box.cx;
  const dz = z - box.cz;
  const angle = worldToBoxAngle(box);
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const lx = dx * c - dz * s;
  const lz = dx * s + dz * c;
  return Math.abs(lx) < (box.deck?.halfWidth ?? box.hx) + pad && Math.abs(lz) < (box.deck?.halfDepth ?? box.hz) + pad;
}

function pushOutOfBox(x: number, z: number, r: number, box: BoxCollider): { x: number; z: number } {
  const dx = x - box.cx;
  const dz = z - box.cz;
  const angle = worldToBoxAngle(box);
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  let lx = dx * c - dz * s;
  let lz = dx * s + dz * c;
  const hx = box.hx + r;
  const hz = box.hz + r;
  if (Math.abs(lx) >= hx || Math.abs(lz) >= hz) return { x, z };
  const penX = hx - Math.abs(lx);
  const penZ = hz - Math.abs(lz);
  if (penX < penZ) lx += lx >= 0 ? penX : -penX;
  else lz += lz >= 0 ? penZ : -penZ;
  // Invert the same rotation after resolving the nearest wall in local space.
  return {
    x: box.cx + lx * c + lz * s,
    z: box.cz - lx * s + lz * c,
  };
}
