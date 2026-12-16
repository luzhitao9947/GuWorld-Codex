import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { NPC_DEFS } from '../data/npcs';
import type { Appearance } from '../engine/character';
import { buildHumanoid, type HumanoidAnimInput, type HumanoidRig } from '../render/humanoid';
import { TextureLibrary } from '../render/textures';
import { buildGuModel } from '../render/guModels';
import { preloadFittedPortraitSkin } from '../render/fittedPortrait';
import { getSurfaceHairNormal } from '../render/rigidSkin';

import { installV01LidTransfer } from './v01LidTransfer';

const player: Appearance = { robeOuter: '#1f2e40', robeInner: '#c8cfd6', trim: '#7fa4c0', sash: '#273a52', hair: '#17171a', skin: '#e6cab0', boots: '#1b1d22', hairStyle: 'topknotLong', height: 1.74, build: 1, elderly: false, feminine: false };
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1;
document.body.prepend(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color('#34383e');
const pmrem = new THREE.PMREMGenerator(renderer);
const room = new RoomEnvironment();
const environment = pmrem.fromScene(room, 0.04);
scene.environment = environment.texture;
scene.environmentIntensity = 0.75;
room.dispose(); pmrem.dispose();
const key = new THREE.DirectionalLight(0xfff4e6, 2.4); key.position.set(-2, 4, 3);
const fill = new THREE.DirectionalLight(0xe6efff, 0.85); fill.position.set(2, 2, 1);
const rim = new THREE.DirectionalLight(0xf1f4ff, 1.25); rim.position.set(0, 3, -3);
scene.add(key, fill, rim);
const floor = new THREE.Mesh(new THREE.CircleGeometry(1.4, 64), new THREE.MeshStandardMaterial({ color: '#41474e', roughness: 1 }));
floor.rotation.x = -Math.PI / 2; floor.position.y = -0.015; scene.add(floor);
const camera = new THREE.PerspectiveCamera(35, innerWidth / innerHeight, 0.01, 30);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enablePan = true; controls.minDistance = 0.3; controls.maxDistance = 6;
const status = document.querySelector<HTMLParagraphElement>('#status')!;
const sharedTextures = new Set<THREE.Texture>();
let rig: HumanoidRig;
let currentId = 'player';
let appearance = player;
let label = '古月墨';
let loadedAsset: THREE.Group | null = null;
let loadedMixer: THREE.AnimationMixer | null = null;
let loadedClips: THREE.AnimationClip[] = [];
const input: HumanoidAnimInput = { dt: 1 / 30, speed: 0, turnRate: 0, combatState: 'idle', stateTimer: 0, actionLabel: '', hitFlash: 0, alive: true, jadeSkin: false, strengthBuff: false, stealth: false, hasMoonBrand: false, fillLight: 0 };
const render = () => { scene.updateMatrixWorld(true); renderer.render(scene, camera); };
controls.addEventListener('change', render);

// This tool owns each generated rig and its TextureLibrary; no game textures are shared with it.
function disposeRig(root: THREE.Object3D): void {
  const geometries = new Set<THREE.BufferGeometry>(), materials = new Set<THREE.Material>(), textures = new Set<THREE.Texture>(), skeletons = new Set<THREE.Skeleton>();
  root.traverse((node) => {
    const mesh = node as THREE.Mesh;
    if (mesh.geometry) geometries.add(mesh.geometry);
    for (const mat of Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : []) {
      materials.add(mat);
      for (const value of Object.values(mat)) if (value instanceof THREE.Texture) textures.add(value);
      const hairNormal = getSurfaceHairNormal(mat);
      if (hairNormal) textures.add(hairNormal);
    }
    if ((mesh as THREE.SkinnedMesh).isSkinnedMesh) skeletons.add((mesh as THREE.SkinnedMesh).skeleton);
  });
  geometries.forEach(g => g.dispose()); materials.forEach(m => m.dispose());
  textures.forEach(t => { if (!sharedTextures.has(t) && !t.name.startsWith('MakeHuman_CC0_')) t.dispose(); });
  skeletons.forEach(s => s.dispose());
}

function createRig(): HumanoidRig {
  const result = buildHumanoid(appearance, label, new TextureLibrary(), true, 'robe', currentId);
  result.setLabelVisible(false);
  let index = 0;
  result.root.traverse(node => { node.name = `gu_node_${String(index++).padStart(3, '0')}`; });
  return result;
}

function view(name: string): void {
  const h = appearance.height / 1.72;
  const center = new THREE.Vector3(0, 1.67 * h, 0);
  const angles: Record<string, number> = { front: 0, threeQuarter: Math.PI / 4, threeQuarterLeft: -Math.PI / 4, profile: Math.PI / 2, profileLeft: -Math.PI / 2 };
  const angle = angles[name] ?? 0;
  const offset = new THREE.Vector3(Math.sin(angle) * 0.82, 0.015, Math.cos(angle) * 0.82);
  if (name.startsWith('body')) {
    center.set(0, 0.97 * h, 0);
    offset.set(name === 'bodySide' ? 3.25 : 0, 0.18, name === 'bodyBack' ? -3.25 : name === 'bodySide' ? 0 : 3.25);
  }
  if (name === 'motionSide') {
    center.set(0, 0.85 * h, -0.38);
    offset.set(3.85, 0.52, 0);
  }
  camera.position.copy(center).add(offset); controls.target.copy(center); camera.lookAt(center); controls.update(); render();
}

function select(id: string): void {
  if (rig) { scene.remove(rig.root); disposeRig(rig.root); }
  if (loadedAsset) { scene.remove(loadedAsset); disposeRig(loadedAsset); loadedAsset = null; }
  loadedMixer = null; loadedClips = [];
  currentId = id;
  const def = NPC_DEFS.find(item => item.id === id);
  appearance = def?.appearance ?? player; label = def?.name ?? '古月墨';
  rig = createRig(); scene.add(rig.root);
  for (let i = 0; i < 20; i++) rig.update(input);
  view('front'); status.textContent = `${label} · 中性棚光 · 可导出骨架、材质和动作`;
}

function pose(name: string): void {
  if (loadedAsset) { sampleLoadedClip(name === 'cast' ? 'moon_cast' : name, name === 'cast' ? 0.45 : 0.6); return; }
  for (let i = 0; i < 24; i++) rig.update({ ...input, speed: name === 'walk' ? 3.2 : 0, combatState: name === 'cast' ? 'windup' : 'idle', actionLabel: name === 'cast' ? 'moonBlade' : '' });
  render();
}

// glTF cannot serialize onBeforeCompile: turn the per-vertex surface channels into standard PBR groups.
// Runtime glow/trails/nameplates are deliberately separate effects, not character geometry.
function portableMaterials(root: THREE.Object3D): void {
  const remove: THREE.Object3D[] = [];
  root.traverse(node => {
    const mesh = node as THREE.Mesh;
    if ((node as THREE.Sprite).isSprite) { remove.push(node); return; }
    if (!mesh.isMesh) return;
    const source = mesh.material as THREE.MeshStandardMaterial;
    // Basic materials are real geometry too (for example the liquor worm's eyes).
    // GLTFExporter preserves them with KHR_materials_unlit; only non-portable shader effects are removed.
    if ((source as unknown as THREE.MeshBasicMaterial).isMeshBasicMaterial) {
      const mat = source.clone(); mat.userData = {}; mesh.material = mat; return;
    }
    if (!source.isMeshStandardMaterial) { remove.push(node); return; }
    const geometry = mesh.geometry;
    const surface = geometry.getAttribute('aSurf'), hair = geometry.getAttribute('aHair');
    if (!surface) { const mat = source.clone(); mat.userData = {}; mesh.material = mat; return; }
    const ids = geometry.index;
    const count = ids?.count ?? geometry.getAttribute('position').count;
    const materials: THREE.MeshStandardMaterial[] = [];
    const lookup = new Map<string, number>();
    geometry.clearGroups();
    let start = 0, previous = -1;
    for (let i = 0; i < count; i += 3) {
      const v = ids ? ids.getX(i) : i;
      const isHair = (hair?.getX(v) ?? 0) > 0.5;
      const values = [surface.getX(v), surface.getY(v), surface.getZ(v)];
      const key = values.join('/') + '/' + isHair;
      let index = lookup.get(key);
      if (index === undefined) {
        index = materials.length; lookup.set(key, index);
        const mat = source.clone(); mat.name = `surface_${index}_${isHair ? 'hair' : 'pbr'}`;
        mat.userData = {}; mat.onBeforeCompile = () => {}; mat.customProgramCacheKey = () => '';
        mat.roughness = values[0]; mat.metalness = values[1];
        // The skin texture already stores roughness in G and a neutral multiplier in B.
        // Sharing it prevents the exporter from redrawing a DataTexture through drawImage.
        mat.metalnessMap = mat.roughnessMap;
        if (values[2] === 0) mat.normalMap = null;
        else {
          if (isHair) mat.normalMap = getSurfaceHairNormal(source) ?? null;
          mat.normalScale.multiplyScalar(values[2]);
        }
        materials.push(mat);
      }
      if (previous !== index) { if (i > start) geometry.addGroup(start, i - start, previous); start = i; previous = index; }
    }
    if (count > start) geometry.addGroup(start, count - start, previous);
    mesh.material = materials;
    geometry.deleteAttribute('aSurf'); geometry.deleteAttribute('aHair'); geometry.deleteAttribute('aSkin');
    if (materials.some(mat => mat.normalMap) && geometry.index) {
      geometry.computeTangents();
      const tangent = geometry.getAttribute('tangent'), normal = geometry.getAttribute('normal');
      const n = new THREE.Vector3(), t = new THREE.Vector3();
      // Solid-colour parts in the same batch can have degenerate UVs. Their unused tangent still needs
      // a finite unit value for a portable accessor; normal-mapped parts keep their computed tangents.
      for (let i = 0; i < tangent.count; i++) {
        t.fromBufferAttribute(tangent, i);
        if (!Number.isFinite(t.lengthSq()) || t.lengthSq() < 0.5) {
          n.fromBufferAttribute(normal, i).normalize();
          t.set(Math.abs(n.y) < 0.9 ? 0 : 1, Math.abs(n.y) < 0.9 ? 1 : 0, 0).cross(n).normalize();
          tangent.setXYZW(i, t.x, t.y, t.z, 1);
        }
      }
    }
  });
  remove.forEach(node => node.removeFromParent());
}

function clip(name: string, duration: number): THREE.AnimationClip {
  const source = createRig();
  const nodes: THREE.Object3D[] = []; source.root.traverse(node => { if (node.type === 'Group' && node !== source.root) nodes.push(node); });
  const portrait = source.root.children.find(node => (node as THREE.Mesh).morphTargetInfluences?.length) as THREE.Mesh | undefined;
  const expressions: number[] = [];
  const positions = nodes.map(() => [] as number[]), rotations = nodes.map(() => [] as number[]), times: number[] = [];
  for (let frame = 0; frame <= Math.round(duration * 30); frame++) {
    const t = frame / 30;
    const sample = { ...input };
    if (name === 'walk' || name === 'run') sample.speed = name === 'walk' ? 3.2 : 6.7;
    if (name === 'turn_stop') {
      sample.speed = 3.2 * (1 - THREE.MathUtils.smoothstep(t, 0.54, 0.9));
      sample.turnRate = Math.PI * Math.sin(Math.PI * Math.min(1, t / 0.78));
    }
    if (name === 'moon_cast' || name === 'jade_cast') {
      const windup = name === 'moon_cast' ? 0.24 : 0.30;
      sample.actionLabel = name === 'moon_cast' ? 'gu:moonBlade' : 'gu:defense';
      sample.stateTimer = Math.max(0, windup - t);
      sample.combatState = t < windup ? 'windup' : t < windup + 0.12 ? 'active' : t < 0.72 ? 'recovery' : 'idle';
    }
    if (name === 'dodge' && t > 0.1 && t < 0.49) sample.combatState = 'dodge';
    if (name === 'reaction' && t > 0.12 && t < 0.55) {
      sample.hitFlash = Math.max(0, 0.28 - t);
      sample.combatState = 'stagger';
    }
    if (name === 'fall' && t > 0.2) {
      sample.alive = false;
      sample.combatState = 'dead';
    }
    source.update(sample);
    times.push(t);
    if (portrait) expressions.push(...portrait.morphTargetInfluences!);
    nodes.forEach((node, i) => { positions[i].push(...node.position.toArray()); rotations[i].push(...node.quaternion.toArray()); });
  }
  const tracks: THREE.KeyframeTrack[] = [];
  if (portrait) tracks.push(new THREE.NumberKeyframeTrack(`${portrait.name}.morphTargetInfluences`, times, expressions));
  nodes.forEach((node, i) => { tracks.push(new THREE.VectorKeyframeTrack(`${node.name}.position`, times, positions[i]), new THREE.QuaternionKeyframeTrack(`${node.name}.quaternion`, times, rotations[i])); });
  disposeRig(source.root);
  return new THREE.AnimationClip(name, duration, tracks);
}

async function exportGLB(): Promise<{ base64: string; bytes: number; notes: string[] }> {
  await preloadFittedPortraitSkin();
  const exportRig = createRig();
  const animations = [clip('idle', 2), clip('walk', 1.6), clip('run', 1.6), clip('turn_stop', 1.3),
    clip('dodge', 1), clip('moon_cast', 1.4), clip('jade_cast', 1.4), clip('reaction', 1.1), clip('fall', 1.6)];
  portableMaterials(exportRig.root);
  exportRig.root.userData = { status: 'CANDIDATE_NOT_ART_APPROVED', character: currentId, units: 'meters', up: '+Y', front: '+Z', source: 'GuWorld garment + CC0 MPFB2 head, facial targets and hands', limitations: ['Limited blink and lip shapes', 'No LODs', 'Standard PBR approximation', 'Sampled procedural motion; loops may have seams'] };
  // glTF evaluates skinned vertices in joint space. Keep the character scale on
  // the skeleton and rigid accessories only. Skin nodes themselves must be roots.
  const exportScene = new THREE.Scene();
  exportScene.add(exportRig.root);
  for (const child of [...exportRig.root.children]) {
    if ((child as THREE.SkinnedMesh).isSkinnedMesh) exportScene.add(child);
  }
  exportScene.updateMatrixWorld(true);
  const data = await new GLTFExporter().parseAsync(exportScene, { binary: true, animations, onlyVisible: true }) as ArrayBuffer;
  const bytes = new Uint8Array(data);
  let binary = ''; for (let i = 0; i < bytes.length; i += 16384) binary += String.fromCharCode(...bytes.subarray(i, i + 16384));
  disposeRig(exportScene);
  return { base64: btoa(binary), bytes: bytes.length, notes: ['Standard PBR approximation. In-place motion sampled from the character rig at 30 Hz.'] };
}

async function importGLB(base64: string) {
  const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
  const gltf = await new GLTFLoader().parseAsync(bytes.buffer, '');
  // The optical transfer is valid only for the original V01 file and its exact vertex order.
  // Never apply a name-based calibration to unrelated user imports.
  if (bytes.byteLength === 36033236 && globalThis.crypto?.subtle) {
    try {
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes.buffer));
      const hash = Array.from(digest, v => v.toString(16).padStart(2, '0')).join('');
      if (hash === '6ee011985aeca69776af3b253fe7347783625088a711ab0b0097f71beb63481f') {
        installV01LidTransfer(gltf.scene);
      }
    } catch (error) {
      console.warn('V01 optical calibration unavailable; retaining original materials.', error);
    }
  }
  if (loadedAsset) { scene.remove(loadedAsset); disposeRig(loadedAsset); }
  rig.root.visible = false; loadedAsset = gltf.scene; scene.add(loadedAsset);
  loadedMixer = new THREE.AnimationMixer(loadedAsset); loadedClips = gltf.animations;
  let meshes = 0, skinnedMeshes = 0, joints = 0;
  const materials = new Set<string>();
  const expressions = new Set<string>();
  loadedAsset.traverse(n => {
    const mesh = n as THREE.SkinnedMesh;
    if (!mesh.isMesh) return;
    meshes++;
    if (mesh.isSkinnedMesh) {
      skinnedMeshes++;
      joints = Math.max(joints, mesh.skeleton.bones.length);
    }
    for (const mat of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      const m = mat as THREE.MeshStandardMaterial;
      materials.add([m.name, m.map?.name, m.normalMap?.name, m.roughnessMap?.name].join('/'));
    }
    for (const key of Object.keys(mesh.morphTargetDictionary ?? {})) expressions.add(key);
  });
  render();
  return { animations: gltf.animations.map(a => a.name), meshes, skinnedMeshes, joints, materials: [...materials], expressions: [...expressions] };
}

async function exportGuGLB(id: string): Promise<{ base64: string; bytes: number }> {
  const model = buildGuModel(id);
  model.name = id;
  model.userData = { status: 'EXISTING_PROTOTYPE_ASSET', units: 'display model units, not canonical insect size', lore: 'Game visual interpretation; verify against source text separately' };
  portableMaterials(model);
  const data = await new GLTFExporter().parseAsync(model, { binary: true }) as ArrayBuffer;
  const bytes = new Uint8Array(data);
  let binary = ''; for (let i = 0; i < bytes.length; i += 16384) binary += String.fromCharCode(...bytes.subarray(i, i + 16384));
  disposeRig(model);
  return { base64: btoa(binary), bytes: bytes.length };
}

function sampleLoadedClip(name: string, time: number): { name: string; time: number; bonePositions: number[][] } {
  if (!loadedAsset || !loadedMixer) throw new Error('Import the GLB before sampling an imported animation.');
  const clip = loadedClips.find(item => item.name === name);
  if (!clip) throw new Error(`Missing animation: ${name}`);
  loadedMixer.stopAllAction();
  const action = loadedMixer.clipAction(clip); action.reset().setLoop(THREE.LoopOnce, 1).play(); action.clampWhenFinished = true;
  loadedMixer.setTime(Math.max(0, Math.min(time, clip.duration)));
  loadedAsset.updateMatrixWorld(true); render();
  const bonePositions: number[][] = [];
  loadedAsset.traverse(node => { if ((node as THREE.Bone).isBone) bonePositions.push(node.getWorldPosition(new THREE.Vector3()).toArray()); });
  return { name, time, bonePositions };
}

document.querySelector<HTMLSelectElement>('#character')!.addEventListener('change', event => select((event.target as HTMLSelectElement).value));
document.querySelector<HTMLInputElement>('#import')!.addEventListener('change', async event => {
  const file = (event.target as HTMLInputElement).files?.[0]; if (!file) return;
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    let binary = ''; for (let i = 0; i < bytes.length; i += 16384) binary += String.fromCharCode(...bytes.subarray(i, i + 16384));
    const result = await importGLB(btoa(binary));
    status.textContent = `已回读 ${file.name} · ${result.skinnedMeshes} 个蒙皮网格 · 动作：${result.animations.join('、') || '无'}`;
  } catch (error) { status.textContent = `导入失败：${String(error)}`; }
});
document.querySelectorAll<HTMLButtonElement>('[data-view]').forEach(button => button.onclick = () => view(button.dataset.view!));
document.querySelectorAll<HTMLButtonElement>('[data-pose]').forEach(button => button.onclick = () => pose(button.dataset.pose!));
document.querySelector<HTMLButtonElement>('#export')!.onclick = async () => {
  status.textContent = '正在生成可导入资产…';
  try {
    const result = await exportGLB();
    const a = document.createElement('a'); a.href = `data:model/gltf-binary;base64,${result.base64}`; a.download = `${currentId}_candidate.glb`; a.click();
    status.textContent = '导出完成。导入后仍须检查蒙皮、材质差异和动画。';
  } catch (error) { status.textContent = `导出失败：${String(error)}`; throw error; }
};
window.addEventListener('resize', () => { renderer.setSize(innerWidth, innerHeight); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); render(); });
preloadFittedPortraitSkin().then(texture => {
  sharedTextures.add(texture);
  select('player');
  const step = (dt: number) => { rig.update({ ...input, dt }); render(); };
  Object.assign(window, { __GUWORLD_ART__: { ready: true, select, view, pose, render, step, exportGLB, exportGuGLB, importGLB, sampleLoadedClip, renderer, scene, camera } });
}).catch(error => { status.textContent = `皮肤源图加载失败：${String(error)}`; console.error(error); });
