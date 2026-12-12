import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { HumanPhysics } from '../engine/humanPhysics';
import { buildHumanoid } from './humanoid';
import { TextureLibrary } from './textures';
import './humanPhysicsLab.css';

const BODY = { height: 1.72, mass: 70, dropHeight: 0.35, friction: 0.65, hz: 240 } as const;
const HORIZONTAL_IMPULSE = 35;

function buildCourt(scene: THREE.Scene, textures: TextureLibrary): THREE.Mesh {
  const stone = textures.pbrMaterial('monastery_stone_floor', 12, 12, {
    color: 0xa4aba4, roughness: 0.96, normalScale: new THREE.Vector2(0.45, 0.45),
  });
  const plaster = textures.pbrMaterial('worn_mossy_plasterwall', 6, 1.2, {
    color: 0x929b8a, normalScale: new THREE.Vector2(0.55, 0.55),
  });
  const wood = textures.pbrMaterial('dark_planks', 1, 2, {
    color: 0x776054, normalScale: new THREE.Vector2(0.42, 0.42),
  });
  const darkWood = new THREE.MeshStandardMaterial({ color: 0x342923, roughness: 0.88 });
  const paper = new THREE.MeshStandardMaterial({
    color: 0x9c9b83, emissive: 0x796c45, emissiveIntensity: 0.19, roughness: 0.97,
  });
  const bronze = new THREE.MeshStandardMaterial({ color: 0x9f8b60, metalness: 0.5, roughness: 0.56 });
  const box = (w: number, h: number, d: number, x: number, y: number, z: number, mat: THREE.Material): void => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    mesh.position.set(x, y, z);
    mesh.castShadow = mat !== paper;
    mesh.receiveShadow = true;
    scene.add(mesh);
  };

  const floor = new THREE.Mesh(new THREE.PlaneGeometry(24, 24), stone);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);

  const wallZ = -5.6;
  box(14, 2.05, 0.28, 0, 1.025, wallZ, plaster);
  box(14, 0.16, 0.39, 0, 0.14, wallZ + 0.04, darkWood);
  box(14, 0.16, 0.34, 0, 1.97, wallZ + 0.04, wood);
  box(14, 0.32, 0.48, 0, 3.64, wallZ + 0.04, wood);
  for (const x of [-5.8, -3.5, -1.15, 1.15, 3.5, 5.8]) {
    box(0.36, 0.26, 0.38, x, 0.13, wallZ + 0.26, plaster);
    box(0.2, 3.63, 0.24, x, 1.98, wallZ + 0.25, wood);
    box(0.41, 0.12, 0.30, x, 3.37, wallZ + 0.23, darkWood);
  }
  for (const x of [-4.65, -2.325, 0, 2.325, 4.65]) {
    box(2.04, 1.28, 0.06, x, 2.75, wallZ - 0.07, paper);
    for (const y of [2.11, 2.39, 2.64, 3.07, 3.39]) {
      box(2.1, 0.044, 0.105, x, y, wallZ + 0.02, darkWood);
    }
    for (const dx of [-0.99, -0.66, -0.33, 0, 0.33, 0.66, 0.99]) {
      box(0.036, 1.28, 0.09, x + dx, 2.75, wallZ + 0.02, darkWood);
    }
  }
  for (const [inner, outer] of [[1.48, 1.49], [1.58, 1.594]]) {
    const ring = new THREE.Mesh(new THREE.RingGeometry(inner, outer, 96), bronze);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.002;
    ring.receiveShadow = true;
    scene.add(ring);
  }
  for (let i = -6; i <= 6; i++) {
    const tickLength = i % 2 === 0 ? 0.11 : 0.056;
    const tick = new THREE.Mesh(new THREE.PlaneGeometry(0.014, tickLength), bronze);
    tick.rotation.x = -Math.PI / 2;
    tick.position.set(0, 0.002, i * 0.22);
    tick.receiveShadow = true;
    scene.add(tick);
  }
  const centre = new THREE.Mesh(
    new THREE.RingGeometry(0.055, 0.067, 32),
    new THREE.MeshBasicMaterial({ color: 0xf3cf85, opacity: 0.78, transparent: true, depthWrite: false }),
  );
  centre.rotation.x = -Math.PI / 2;
  centre.position.y = 0.006;
  scene.add(centre);
  return centre;
}

export async function startHumanPhysicsLab(): Promise<void> {
  const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
  const ui = document.getElementById('ui-root')!;
  ui.innerHTML = `
    <div class="physics-lab">
      <header class="physics-lab__header">
        <h1>人体动力学试验</h1>
        <p>拖动转动视角，滚动缩放。铜环标记地面上的质心投影。</p>
      </header>
      <aside class="physics-lab__panel" aria-label="试验控制">
        <div class="physics-lab__panel-top"><span class="physics-lab__status" role="status">载入中</span><a href="./">返回青茅山</a></div>
        <p class="physics-lab__setup">${BODY.height.toFixed(2)} m · ${BODY.mass} kg · ${BODY.hz} Hz</p>
        <fieldset disabled class="physics-lab__controls" aria-label="试验操作">
          <button type="button" data-physics-action="drop">开始坠落 <small>${BODY.dropHeight.toFixed(2)} m</small></button>
          <button type="button" data-physics-action="push">向前推 <small>${HORIZONTAL_IMPULSE} N·s</small></button>
          <button type="button" data-physics-action="pause">继续</button>
          <button type="button" data-physics-action="reset">复位</button>
        </fieldset>
        <dl class="physics-lab__readout">
          <div><dt>模拟时间</dt><dd><output id="pl-time">—</output> s</dd></div>
          <div><dt>质心高度</dt><dd><output id="pl-com">—</output> m</dd></div>
          <div><dt>质心速度</dt><dd><output id="pl-speed">—</output> m/s</dd></div>
          <div><dt title="最近一个固定物理步内的平均地面法向力">地面法向力 <small>末步均值</small></dt><dd><output id="pl-ground-force">—</output> N</dd></div>
          <div><dt>最大关节偏差</dt><dd><output id="pl-joint-error">—</output> mm</dd></div>
          <div><dt>最大接触穿透</dt><dd><output id="pl-depth">—</output> mm</dd></div>
        </dl>
        <p class="physics-lab__note">被动刚体试验。头颈和双臂并入躯干，短打衣物由骨骼蒙皮驱动。</p>
      </aside>
    </div>`;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x172124);
  scene.fog = new THREE.FogExp2(0x1e2728, 0.06);
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;
  const textures = new TextureLibrary();
  textures.maxAnisotropy = Math.min(12, renderer.capabilities.getMaxAnisotropy());
  let [physics] = await Promise.all([
    HumanPhysics.create(BODY),
    textures.loadPbr('monastery_stone_floor'),
    textures.loadPbr('worn_mossy_plasterwall'),
    textures.loadPbr('dark_planks'),
  ]);
  const floorMarker = buildCourt(scene, textures);
  const human = buildHumanoid({
    robeOuter: '#3f5354', robeInner: '#b6b4a2', trim: '#92774e', sash: '#45443b',
    hair: '#191514', skin: '#d2ab8d', boots: '#25211c', hairStyle: 'topknotLong',
    height: BODY.height, build: 1, elderly: false, feminine: false,
  }, '试验蛊师', textures, true, 'practice');
  scene.add(human.root, new THREE.HemisphereLight(0xc2d2e4, 0x695845, 1.5));

  const key = new THREE.DirectionalLight(0xffdab5, 2.15);
  key.position.set(-3.0, 6.0, 2.0);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.camera.left = -4;
  key.shadow.camera.right = 4;
  key.shadow.camera.top = 4;
  key.shadow.camera.bottom = -4;
  key.shadow.normalBias = 0.015;
  key.shadow.bias = -0.00012;
  scene.add(key);
  const rim = new THREE.DirectionalLight(0xa7cbd9, 2.3);
  rim.position.set(1, 3.1, -4);
  scene.add(rim);

  const camera = new THREE.PerspectiveCamera(39, 1, 0.04, 36);
  camera.position.set(3.35, 2.45, 4.9);
  const controls = new OrbitControls(camera, canvas);
  controls.target.set(0, 0.94, 0);
  controls.enableDamping = true;
  controls.enablePan = false;
  controls.minDistance = 2.0;
  controls.maxDistance = 8;
  controls.maxPolarAngle = Math.PI * 0.48;
  controls.update();
  const onResize = (): void => {
    const width = window.innerWidth;
    const height = window.innerHeight;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
    renderer.setSize(width, height, false);
    const compact = width <= 740;
    camera.setViewOffset(width, height, compact ? 0 : width * 0.085, compact ? height * 0.10 : 0, width, height);
    camera.fov = compact ? 46 : 39;
    camera.updateProjectionMatrix();
  };
  onResize();
  window.addEventListener('resize', onResize);

  const pendingControls = ui.querySelector<HTMLFieldSetElement>('fieldset')!;
  const status = ui.querySelector<HTMLElement>('.physics-lab__status')!;
  const button = (action: string): HTMLButtonElement =>
    ui.querySelector<HTMLButtonElement>(`[data-physics-action="${action}"]`)!;
  const pauseButton = button('pause');
  const readout = ['time', 'com', 'speed', 'ground-force', 'joint-error', 'depth'].map((id) =>
    document.getElementById(`pl-${id}`) as HTMLOutputElement);
  let running = false;
  let closed = false;
  let frame = 0;
  let lastFrame = performance.now();
  let lastReadout = -Infinity;

  const setRunning = (next: boolean): void => {
    running = next;
    status.textContent = next ? '求解中' : '已暂停';
    pauseButton.textContent = next ? '暂停' : '继续';
  };
  const present = (sample: ReturnType<HumanPhysics['sample']>): void => {
    human.applyPhysicsPose(physics.pose());
    floorMarker.position.x = sample.com.x;
    floorMarker.position.z = sample.com.z;
  };
  const showReadout = ({ time, com, speed, groundForce, maxJointError, maxPenetration }: ReturnType<HumanPhysics['sample']>): void => {
    const numbers = [time, com.y, speed, groundForce, maxJointError * 1000, maxPenetration * 1000];
    numbers.forEach((value, i) => {
      readout[i].value = value.toFixed(i === 3 ? 0 : 2);
    });
  };
  const reset = async (start: boolean): Promise<void> => {
    pendingControls.disabled = true;
    setRunning(false);
    try {
      const next = await HumanPhysics.create(BODY);
      if (closed) {
        next.dispose();
        return;
      }
      physics.dispose();
      physics = next;
      const sample = physics.sample();
      present(sample);
      showReadout(sample);
      setRunning(start);
    } catch (error) {
      console.error('无法复位人体动力学试验', error);
      status.textContent = '复位失败';
    } finally {
      pendingControls.disabled = false;
    }
  };
  button('drop').onclick = () => { void reset(true); };
  button('reset').onclick = () => { void reset(false); };
  button('push').onclick = () => {
    physics.push({ x: 0, y: 0, z: HORIZONTAL_IMPULSE });
    setRunning(true);
  };
  pauseButton.onclick = () => {
    setRunning(!running);
    if (!running) showReadout(physics.sample());
  };
  pendingControls.disabled = false;
  setRunning(false);
  const initial = physics.sample();
  present(initial);
  showReadout(initial);

  // Inspection only. Browser tests drive the same buttons a player uses.
  (window as unknown as Record<string, unknown>).__GUWORLD_HUMAN_PHYSICS__ = {
    sample: () => physics.sample(),
    pose: () => physics.pose(),
  };
  const draw = (now: number): void => {
    const elapsed = Math.min(0.1, (now - lastFrame) / 1000);
    lastFrame = now;
    if (running) {
      physics.advance(elapsed);
      const sample = physics.sample();
      present(sample);
      if (now - lastReadout >= 100) {
        showReadout(sample);
        lastReadout = now;
      }
    }
    controls.update();
    renderer.render(scene, camera);
    frame = requestAnimationFrame(draw);
  };
  frame = requestAnimationFrame(draw);
  window.addEventListener('pagehide', (event) => {
    if (event.persisted) return;
    closed = true;
    cancelAnimationFrame(frame);
    window.removeEventListener('resize', onResize);
    physics.dispose();
    controls.dispose();
    renderer.dispose();
  });
}
