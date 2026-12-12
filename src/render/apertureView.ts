// src/render/apertureView.ts
// Studio-lit 3D inspection renderers with procedural PMREM environment reflections:
//   1. ApertureRenderer (空窍内视): Fresnel-iridescent aperture membrane shader with real concentric wash
//      ripples during cultivation, animated Primeval Essence Sea coloured by rank, swirling mist vapour,
//      and living 3D Gu orbiting inside.
//   2. GuTurntableRenderer (蛊虫微距展示台): dark-slate macro studio turntable with PMREM softbox specular
//      reflections so crystal Moonlight Gu, celadon Jade Skin, milky White Boar & pearlescent Liquor Worm
//      gleam like studio macro photography.

import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { ESSENCE_COLORS, maxEssence, type ApertureState } from '../engine/aperture';
import type { GuInstance } from '../engine/guSystem';
import { animateGuModel, buildGuModel } from './guModels';

const MEMBRANE_VERT = /* glsl */ `
varying vec3 vNormalW;
varying vec3 vWorldPos;
varying vec3 vLocalPos;
void main() {
  vLocalPos = position;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  vNormalW = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const MEMBRANE_FRAG = /* glsl */ `
uniform vec3 uTint;
uniform float uTime;
uniform float uWash;
uniform float uWallPct;
varying vec3 vNormalW;
varying vec3 vWorldPos;
varying vec3 vLocalPos;
void main() {
  vec3 viewDir = normalize(cameraPosition - vWorldPos);
  float ndv = abs(dot(normalize(vNormalW), viewDir));
  float fresnel = pow(max(1.0 - ndv, 0.0001), 2.5);

  // Subtle upward-washing aperture wave during wall nourishment
  float h = (vLocalPos.y + 2.05) / 4.1;
  float wave = sin(h * 18.0 - uTime * 7.0) * 0.5 + 0.5;
  float shimmer = smoothstep(0.55, 1.0, wave) * (0.16 + uWash * 0.65);

  // Iridescent thin-film edge tint (jade-crystal -> pearl-gold)
  vec3 irid = mix(uTint, vec3(0.92, 0.96, 1.0), fresnel * 0.55);
  vec3 col = irid * (0.45 + uWallPct * 0.38 + shimmer) + uTint * fresnel * 0.95;
  float alpha = clamp(0.08 + fresnel * 0.44 + shimmer * 0.24, 0.0, 0.72);
  gl_FragColor = vec4(col, alpha);
}
`;

const SEA_VERT = /* glsl */ `
uniform float uTime;
uniform float uWash;
varying vec2 vUv;
varying float vWave;
void main() {
  vUv = uv;
  vec3 p = position;
  float r = length(p.xz);
  float w = sin(r * 5.6 - uTime * 2.8) * 0.048 + cos(p.x * 4.4 + uTime * 2.1) * 0.032;
  w += sin(r * 9.5 - uTime * 8.2) * 0.095 * uWash;
  p.y += w;
  vWave = w;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}
`;

const SEA_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform float uPurified;
uniform float uWash;
varying vec2 vUv;
varying float vWave;
void main() {
  vec2 c = vUv - 0.5;
  float r = length(c) * 2.0;
  if (r > 1.0) discard;
  vec3 deep = uColor * 0.36;
  vec3 bright = mix(uColor * 1.52, vec3(0.96, 0.92, 0.72), uPurified * 0.38 + uWash * 0.34);
  vec3 col = mix(deep, bright, smoothstep(-0.06, 0.08, vWave) * 0.68 + (1.0 - r) * 0.32);
  float rim = smoothstep(0.72, 1.0, r) * 0.5;
  col += uColor * rim;
  gl_FragColor = vec4(col, 0.92);
}
`;

function attachStudioEnv(renderer: THREE.WebGLRenderer, scene: THREE.Scene, intensity = 0.75): void {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const env = new RoomEnvironment();
  const rt = pmrem.fromScene(env, 0.04);
  scene.environment = rt.texture;
  scene.environmentIntensity = intensity;
  env.dispose();
  pmrem.dispose();
}

export class ApertureRenderer {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly membraneUniforms: Record<string, THREE.IUniform>;
  private readonly seaMesh: THREE.Mesh;
  private readonly seaUniforms: Record<string, THREE.IUniform>;
  private readonly seaBody: THREE.Mesh;
  private readonly seaBodyMat: THREE.MeshStandardMaterial;
  private readonly guGroup = new THREE.Group();
  private readonly guMeshes = new Map<string, { model: THREE.Group; phase: number; vital: boolean }>();
  private time = 0;
  private washPulse = 0;
  private active = false;

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    attachStudioEnv(this.renderer, this.scene, 0.72);

    this.camera = new THREE.PerspectiveCamera(42, 1, 0.1, 40);
    this.camera.position.set(0, 1.15, 5.15);
    this.camera.lookAt(0, -0.05, 0);

    this.scene.add(new THREE.AmbientLight(0x88a8a2, 0.7));
    const key = new THREE.DirectionalLight(0xfaf2de, 1.8);
    key.position.set(3, 5, 4);
    this.scene.add(key);
    const rim = new THREE.PointLight(0x6ae0ba, 2.4, 14);
    rim.position.set(-2.5, -1.5, 2.5);
    this.scene.add(rim);

    // Fresnel-iridescent Aperture Wall Membrane
    this.membraneUniforms = {
      uTint: { value: new THREE.Color(0x9ce8d2) },
      uTime: { value: 0 },
      uWash: { value: 0 },
      uWallPct: { value: 0 },
    };
    const membrane = new THREE.Mesh(
      new THREE.SphereGeometry(2.06, 40, 32),
      new THREE.ShaderMaterial({
        vertexShader: MEMBRANE_VERT,
        fragmentShader: MEMBRANE_FRAG,
        uniforms: this.membraneUniforms,
        transparent: true,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    membrane.renderOrder = 4;
    this.scene.add(membrane);

    const eq = new THREE.Mesh(
      new THREE.TorusGeometry(2.07, 0.011, 8, 64),
      new THREE.MeshBasicMaterial({ color: 0xa4e2cf, transparent: true, opacity: 0.34 }),
    );
    eq.rotation.x = Math.PI * 0.5;
    this.scene.add(eq);

    this.seaBodyMat = new THREE.MeshStandardMaterial({
      color: 0x3b7d64,
      emissive: 0x194235,
      emissiveIntensity: 0.58,
      roughness: 0.2,
      transparent: true,
      opacity: 0.76,
      side: THREE.DoubleSide,
    });
    this.seaBody = new THREE.Mesh(
      new THREE.SphereGeometry(1.94, 36, 22, 0, Math.PI * 2, Math.PI * 0.5, Math.PI * 0.5),
      this.seaBodyMat,
    );
    this.scene.add(this.seaBody);

    this.seaUniforms = {
      uTime: { value: 0 },
      uWash: { value: 0 },
      uColor: { value: new THREE.Color(ESSENCE_COLORS[1]) },
      uPurified: { value: 0 },
    };
    const discGeo = new THREE.CircleGeometry(1.92, 56);
    discGeo.rotateX(-Math.PI * 0.5);
    this.seaMesh = new THREE.Mesh(
      discGeo,
      new THREE.ShaderMaterial({
        vertexShader: SEA_VERT,
        fragmentShader: SEA_FRAG,
        uniforms: this.seaUniforms,
        transparent: true,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    this.scene.add(this.seaMesh);
    this.scene.add(this.guGroup);
  }

  setActive(on: boolean): void {
    this.active = on;
  }

  triggerWash(): void {
    this.washPulse = 1.0;
  }

  syncAndRender(dt: number, ap: ApertureState, guList: readonly GuInstance[]): void {
    if (!this.active) return;
    const w = this.canvas.clientWidth || 320;
    const h = this.canvas.clientHeight || 260;
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.renderer.setSize(w, h, false);
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
    }

    this.time += dt;
    this.washPulse = Math.max(0, this.washPulse - dt * 1.15);

    const cap = Math.max(1, maxEssence(ap));
    const fill = ap.awakened ? THREE.MathUtils.clamp(ap.essence / cap, 0.04, 1) : 0.02;
    const seaY = THREE.MathUtils.lerp(-1.62, 0.68, fill);
    const radiusAtY = Math.sqrt(Math.max(0.15, 1.94 * 1.94 - seaY * seaY));

    this.seaMesh.position.y = seaY;
    this.seaMesh.scale.setScalar(radiusAtY / 1.92);
    this.seaMesh.visible = ap.awakened;
    this.seaBody.visible = ap.awakened;
    this.seaBody.scale.set(1, Math.max(0.16, fill * 0.95), 1);
    this.seaBody.position.y = seaY;

    const colHex = ESSENCE_COLORS[ap.rank] ?? ESSENCE_COLORS[1];
    this.seaUniforms.uColor.value.set(colHex);
    this.seaUniforms.uTime.value = this.time;
    this.seaUniforms.uWash.value = this.washPulse;
    this.seaUniforms.uPurified.value = ap.purifyHoursLeft > 0 ? 1 : 0;
    this.seaBodyMat.color.set(colHex);
    this.seaBodyMat.emissive.set(colHex).multiplyScalar(0.32);

    this.membraneUniforms.uTime.value = this.time;
    this.membraneUniforms.uWash.value = this.washPulse;
    this.membraneUniforms.uWallPct.value = ap.wallProgress / 100;
    this.membraneUniforms.uTint.value.setHex(ap.rank >= 2 ? 0xf2b8a8 : ap.subStage === 'peak' ? 0xc2f2ff : 0x92e4cc);

    const ids = new Set<string>();
    guList.forEach((inst, idx) => {
      ids.add(inst.instanceId);
      if (!this.guMeshes.has(inst.instanceId)) {
        const model = buildGuModel(inst.definitionId);
        model.scale.setScalar(inst.isVital ? 0.58 : 0.44);
        this.guGroup.add(model);
        this.guMeshes.set(inst.instanceId, { model, phase: idx * 1.7, vital: inst.isVital });
      }
      const entry = this.guMeshes.get(inst.instanceId)!;
      entry.vital = inst.isVital;
      const a = this.time * (inst.isVital ? 0.65 : 0.95) + entry.phase;
      const orbitR = inst.isVital ? 0.42 : 1.08;
      const baseH = Math.max(seaY + 0.48, 0.25) + (inst.isVital ? 0.36 : Math.sin(a * 1.6) * 0.2);
      entry.model.position.set(Math.cos(a) * orbitR, baseH, Math.sin(a) * orbitR);
      animateGuModel(entry.model, this.time + entry.phase);
    });
    for (const [id, entry] of this.guMeshes.entries()) {
      if (!ids.has(id)) {
        this.guGroup.remove(entry.model);
        this.guMeshes.delete(id);
      }
    }

    this.camera.position.x = Math.sin(this.time * 0.22) * 0.48;
    this.camera.lookAt(0, -0.05, 0);
    this.renderer.render(this.scene, this.camera);
  }
}

export class GuTurntableRenderer {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly stage = new THREE.Group();
  private currentId: string | null = null;
  private currentModel: THREE.Group | null = null;
  private time = 0;
  private dragYaw = 0;
  private dragPitch = 0.22;
  private dragging = false;
  private lastX = 0;
  private lastY = 0;
  private active = false;

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    // Studio softbox PMREM environment gives photoreal specular reflections on crystal & lacquer Gu shells!
    attachStudioEnv(this.renderer, this.scene, 0.85);

    this.camera = new THREE.PerspectiveCamera(35, 1, 0.1, 30);
    this.camera.position.set(0, 0.52, 2.3);
    this.camera.lookAt(0, 0, 0);

    const key = new THREE.DirectionalLight(0xfff4e2, 1.9);
    key.position.set(2.5, 4, 3);
    this.scene.add(key);
    const rim = new THREE.DirectionalLight(0x7ac8e6, 1.4);
    rim.position.set(-3, 2, -2.5);
    this.scene.add(rim);
    const under = new THREE.PointLight(0x52a88c, 0.9, 6);
    under.position.set(0, -1.2, 1.2);
    this.scene.add(under);

    // Carved dark-slate exhibition pedestal with antique brass inlay ring
    const ped = new THREE.Mesh(
      new THREE.CylinderGeometry(0.76, 0.88, 0.14, 36),
      new THREE.MeshStandardMaterial({ color: 0x1a2022, roughness: 0.55, metalness: 0.25 }),
    );
    ped.position.y = -0.62;
    const brassRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.76, 0.015, 8, 48),
      new THREE.MeshStandardMaterial({ color: 0x9c8452, roughness: 0.3, metalness: 0.88 }),
    );
    brassRing.rotation.x = Math.PI * 0.5;
    brassRing.position.y = -0.55;
    this.scene.add(ped, brassRing, this.stage);

    canvas.addEventListener('pointerdown', (e) => {
      this.dragging = true;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
    });
    window.addEventListener('pointermove', (e) => {
      if (!this.dragging) return;
      this.dragYaw += (e.clientX - this.lastX) * 0.012;
      this.dragPitch = THREE.MathUtils.clamp(this.dragPitch + (e.clientY - this.lastY) * 0.008, -0.5, 0.85);
      this.lastX = e.clientX;
      this.lastY = e.clientY;
    });
    window.addEventListener('pointerup', () => {
      this.dragging = false;
    });
  }

  setActive(on: boolean): void {
    this.active = on;
  }

  showGu(guId: string): void {
    if (this.currentId === guId) return;
    this.currentId = guId;
    if (this.currentModel) this.stage.remove(this.currentModel);
    this.currentModel = buildGuModel(guId);
    this.currentModel.scale.setScalar(1.16);
    this.stage.add(this.currentModel);
  }

  render(dt: number): void {
    if (!this.active || !this.currentModel) return;
    const w = this.canvas.clientWidth || 280;
    const h = this.canvas.clientHeight || 220;
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.renderer.setSize(w, h, false);
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
    }
    this.time += dt;
    if (!this.dragging) this.dragYaw += dt * 0.45;
    this.stage.rotation.set(this.dragPitch, this.dragYaw, 0);
    animateGuModel(this.currentModel, this.time);
    this.renderer.render(this.scene, this.camera);
  }
}
