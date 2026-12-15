// src/engine/terrain.ts
// Qingmao Mountain height field and level topology. Pure math (no renderer dependency) so the simulation
// and the 3D world share one ground truth for heights, slopes and landmarks.
//
// Layout follows the art-direction relation map (reference/artpack_v01/02_Map/qingmao_layout.json):
//   古月寨在山腰 · 熊家寨在前山 · 白家寨在后山瀑布 · 山脚凡人村落 · 古月寨依赖地下灵泉 · 竹林与传承山洞在东南
// x grows east, z grows south. Units are metres.

import type { Vec2 } from '../data/types';
import { academyStairs } from './academyStairs';

export const WORLD = {
  minX: -250,
  maxX: 250,
  minZ: -180,
  maxZ: 150,
  /** metres between terrain vertices */
  meshStep: 1.25,
};

export interface Site {
  id: string;
  name: string;
  x: number;
  z: number;
  /** flat plateau radius and the band over which the plateau blends into the terrain */
  flat: number;
  blend: number;
}

export const SITES: Record<string, Site> = {
  guyue: { id: 'guyue', name: '古月寨', x: -16, z: -38, flat: 34, blend: 20 },
  xiong: { id: 'xiong', name: '熊家寨', x: -162, z: -30, flat: 19, blend: 14 },
  bai: { id: 'bai', name: '白家寨', x: 132, z: -96, flat: 19, blend: 14 },
  village: { id: 'village', name: '青茅村', x: -11, z: 96, flat: 30, blend: 20 },
};

/** Named places the player can walk to and interact with. */
export interface Landmark {
  id: string;
  name: string;
  kind: 'gate' | 'plaza' | 'tower' | 'academy' | 'guChamber' | 'dormitory' | 'shop' | 'wineShop' | 'springMouth' | 'springAltar' | 'fissure' | 'stoneDoor' | 'vase' | 'wolfDen' | 'bridge' | 'boarGround' | 'camp' | 'hall';
  x: number;
  z: number;
  radius: number;
  note: string;
}

export const LANDMARKS: Record<string, Landmark> = {
  guyue_gate: { id: 'guyue_gate', name: '古月寨门', kind: 'gate', x: -16, z: -6, radius: 4, note: '青石寨门，木栅与箭楼扼守南面山道' },
  plaza: { id: 'plaza', name: '前广场', kind: 'plaza', x: -16, z: -21, radius: 7, note: '开窍大典与年终考核皆在此举行' },
  tower: { id: 'tower', name: '家主阁', kind: 'tower', x: -16, z: -53, radius: 5, note: '五层家主阁楼，古月一族的心脏' },
  academy: { id: 'academy', name: '古月学堂', kind: 'academy', x: -45, z: -35, radius: 5, note: '族人子弟在此开蒙，草傀蛊是月刃的靶子' },
  guChamber: { id: 'guChamber', name: '蛊室', kind: 'guChamber', x: -36, z: -56, radius: 4, note: '族藏蛊虫与蛊方所在，炼蛊事半功倍' },
  dormitory: { id: 'dormitory', name: '学子宿舍', kind: 'dormitory', x: 12, z: -55, radius: 4, note: '外姓与远房子弟的住处' },
  shop: { id: 'shop', name: '交易处', kind: 'shop', x: 15, z: -26, radius: 4, note: '元石、蛊食、杂货' },
  wineShop: { id: 'wineShop', name: '青竹酒铺', kind: 'wineShop', x: 30, z: -41, radius: 4, note: '自家酿的青竹酒，酒虫最爱' },
  springMouth: { id: 'springMouth', name: '灵泉洞口', kind: 'springMouth', x: -16, z: 24, radius: 4, note: '寨下石隙，泉气自洞中涌出' },
  springAltar: { id: 'springAltar', name: '灵泉', kind: 'springAltar', x: -16, z: 37, radius: 6, note: '元石凝结之处，希望蛊栖居于此' },
  fissure: { id: 'fissure', name: '山缝', kind: 'fissure', x: 151, z: 47, radius: 4, note: '竹海尽头的岩壁裂隙，隐有酒香' },
  stoneDoor: { id: 'stoneDoor', name: '石门', kind: 'stoneDoor', x: 166, z: 52, radius: 3, note: '刻有花酒行者题诗的石门' },
  vase: { id: 'vase', name: '地藏花', kind: 'vase', x: 176, z: 56, radius: 3, note: '储藏之蛊，花苞中封着花酒行者的收藏' },
  wolfDen: { id: 'wolfDen', name: '荒谷狼穴', kind: 'wolfDen', x: -150, z: 62, radius: 8, note: '雷纹狼群盘踞的乱石谷' },
  bridge: { id: 'bridge', name: '溪上石桥', kind: 'bridge', x: 84, z: -10, radius: 5, note: '通往竹海的石拱桥' },
  boarGround: { id: 'boarGround', name: '野猪林', kind: 'boarGround', x: 72, z: 22, radius: 10, note: '林间野猪拱食的空地' },
  hunterCamp: { id: 'hunterCamp', name: '猎户窝棚', kind: 'camp', x: 56, z: -18, radius: 4, note: '竹海边上的猎户营地' },
  xiongHall: { id: 'xiongHall', name: '熊家祠堂', kind: 'hall', x: -162, z: -30, radius: 5, note: '熊家寨的祠堂' },
  baiHall: { id: 'baiHall', name: '白家临瀑楼', kind: 'hall', x: 132, z: -96, radius: 5, note: '白家寨倚瀑而建' },
  villageSquare: { id: 'villageSquare', name: '村口晒场', kind: 'plaza', x: -11, z: 96, radius: 6, note: '山脚凡人村落的晒谷场' },
};

export function landmark(id: string): Landmark {
  const l = LANDMARKS[id];
  if (!l) throw new Error(`Unknown landmark: ${id}`);
  return l;
}

// ------------------------------------------------------------------ noise

function hash2(ix: number, iz: number): number {
  let h = Math.imul(ix, 374761393) + Math.imul(iz, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function valueNoise(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const u = fx * fx * (3 - 2 * fx);
  const v = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz);
  const b = hash2(ix + 1, iz);
  const c = hash2(ix, iz + 1);
  const d = hash2(ix + 1, iz + 1);
  return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
}

/** Fractal value noise, roughly in [-1, 1]. */
export function fbm(x: number, z: number, octaves = 4, lacunarity = 2.05, gain = 0.5): number {
  let amp = 1;
  let freq = 1;
  let sum = 0;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * (valueNoise(x * freq + 31.7 * i, z * freq + 17.3 * i) * 2 - 1);
    norm += amp;
    amp *= gain;
    freq *= lacunarity;
  }
  return sum / norm;
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

function gauss(dx: number, dz: number): number {
  return Math.exp(-0.5 * (dx * dx + dz * dz));
}

// ------------------------------------------------------------------ land-forms

/** Main slope: lowland in the south, climbing to the rear mountain in the north. */
function baseSlope(z: number): number {
  return 36 * smoothstep(110, -150, z);
}

function westHill(x: number, z: number): number {
  return 4 * gauss((x + 162) / 62, (z + 30) / 52);
}

/** Rocky spur at the south-east end of the bamboo sea; the inheritance fissure cuts its western face. */
function eastSpur(x: number, z: number): number {
  return 16 * gauss((x - 178) / 36, (z - 50) / 34);
}

/** Rear-mountain wall above Bai village: the waterfall drops from here. */
function rearWall(x: number, z: number): number {
  return 22 * smoothstep(-118, -140, z) * (1 - 0.35 * smoothstep(150, 230, Math.abs(x - 110)));
}

/** Terrain before noise, carving and terracing. Used for plateau targets and the stream bed. */
function landform(x: number, z: number): number {
  return baseSlope(z) + westHill(x, z) + eastSpur(x, z) + rearWall(x, z);
}

/** Terrain with rolling noise but no terraces or stream. Plateau heights are sampled from this. */
function relief(x: number, z: number): number {
  const rolling = fbm(x / 42, z / 42, 4) * 2.6;
  const crag = (1 - Math.abs(fbm(x / 15 + 7.1, z / 15 + 3.3, 3))) * 1.6;
  const steep = smoothstep(0.25, 0.6, Math.abs(fbm(x / 70 + 2.5, z / 70 + 9.2, 2)));
  return landform(x, z) + rolling + crag * (0.35 + 0.65 * steep);
}

const PLATEAU_HEIGHT: Record<string, number> = {};
for (const s of Object.values(SITES)) PLATEAU_HEIGHT[s.id] = relief(s.x, s.z);

export function plateauHeight(siteId: string): number {
  return PLATEAU_HEIGHT[siteId] ?? 0;
}

// ------------------------------------------------------------------ stream

/** Centreline of the stream from the Bai waterfall down to the mortal village and off the map. */
export const STREAM_POINTS: Vec2[] = [
  { x: 128, z: -121 },
  { x: 126, z: -112 },
  { x: 118, z: -84 },
  { x: 104, z: -46 },
  { x: 82, z: -8 },
  { x: 54, z: 28 },
  { x: 22, z: 60 },
  { x: -10, z: 80 },
  { x: -34, z: 100 },
  { x: -46, z: 128 },
  { x: -52, z: 150 },
];

export const STREAM_WIDTH = 7;
const STREAM_DEPTH = 2.3;

export interface StreamInfo {
  /** distance to the centreline in metres */
  dist: number;
  /** nearest point on the centreline */
  cx: number;
  cz: number;
}

export function streamInfo(x: number, z: number): StreamInfo {
  let best = Infinity;
  let bx = STREAM_POINTS[0].x;
  let bz = STREAM_POINTS[0].z;
  for (let i = 0; i < STREAM_POINTS.length - 1; i++) {
    const a = STREAM_POINTS[i];
    const b = STREAM_POINTS[i + 1];
    const abx = b.x - a.x;
    const abz = b.z - a.z;
    const len2 = abx * abx + abz * abz || 1;
    const t = Math.min(1, Math.max(0, ((x - a.x) * abx + (z - a.z) * abz) / len2));
    const px = a.x + abx * t;
    const pz = a.z + abz * t;
    const d = Math.hypot(x - px, z - pz);
    if (d < best) {
      best = d;
      bx = px;
      bz = pz;
    }
  }
  return { dist: best, cx: bx, cz: bz };
}

/** Water surface height at the stream point nearest to (x, z). */
export function streamSurfaceAt(x: number, z: number): number {
  const info = streamInfo(x, z);
  return terraced(info.cx, info.cz) - STREAM_DEPTH + 1.5;
}

// ------------------------------------------------------------------ height field

function terraced(x: number, z: number): number {
  let h = relief(x, z);
  for (const s of Object.values(SITES)) {
    const d = Math.hypot(x - s.x, z - s.z);
    if (d < s.flat + s.blend) {
      const t = smoothstep(s.flat, s.flat + s.blend, d);
      h = PLATEAU_HEIGHT[s.id] * (1 - t) + h * t;
    }
  }
  return h;
}

/** Surrounding massifs close the playable basin so the map never reads as an empty plane. */
function boundaryWalls(x: number, z: number): number {
  const north = 70 * smoothstep(-146, -178, z);
  const west = 46 * smoothstep(-196, -248, x);
  const east = 50 * smoothstep(200, 248, x);
  const south = -26 * smoothstep(126, 150, z);
  const detail = fbm(x / 28 + 5, z / 28 + 5, 3) * 10 * smoothstep(-150, -176, z);
  return north + west + east + south + detail;
}

/** Ground height in metres at a world position. */
export function heightAt(x: number, z: number): number {
  let h = terraced(x, z);
  const s = streamInfo(x, z);
  if (s.dist < STREAM_WIDTH) {
    h -= STREAM_DEPTH * (1 - smoothstep(0, STREAM_WIDTH, s.dist));
  }
  return h + boundaryWalls(x, z);
}

/** Top faces of the raised masonry built in architecture.buildPlaza. Dimensions are in metres. */
export const PLAZA_STEPS = [
  { radius: 6.8, height: 0.40 },
  { radius: 7.2, height: 0.36 },
  { radius: 12.2, height: 0.20 },
] as const;

export const ACADEMY_STAIRS = academyStairs(LANDMARKS.academy, heightAt);

export function walkSurfaceAt(x: number, z: number): number {
  const stair = ACADEMY_STAIRS.surface(x, z);
  if (stair !== undefined) return stair;
  const floor = heightAt(x, z);
  const { x: cx, z: cz } = LANDMARKS.plaza;
  const dx = Math.abs(x - cx), dz = Math.abs(z - cz);
  const outer = PLAZA_STEPS[2];
  if (dx * dx + dz * dz > outer.radius ** 2) return floor;
  // The octagon's flat faces have normals along the axes and both diagonals.
  const radius = Math.max(dx, dz, (dx + dz) * Math.SQRT1_2) / Math.cos(Math.PI / 8);
  const top = PLAZA_STEPS.find(step => radius <= step.radius) ?? outer;
  if (top === outer) {
    const sector = Math.PI / 24;
    const angle = Math.atan2(dz, dx) % sector - sector * 0.5;
    if (Math.hypot(dx, dz) * Math.cos(angle) > outer.radius * Math.cos(sector * 0.5)) return floor;
  }
  return Math.max(floor, heightAt(cx, cz) + top.height);
}

export function normalAt(x: number, z: number, eps = 1): { x: number; y: number; z: number } {
  const hl = heightAt(x - eps, z);
  const hr = heightAt(x + eps, z);
  const hd = heightAt(x, z - eps);
  const hu = heightAt(x, z + eps);
  const nx = hl - hr;
  const nz = hd - hu;
  const ny = 2 * eps;
  const len = Math.hypot(nx, ny, nz) || 1;
  return { x: nx / len, y: ny / len, z: nz / len };
}

/** Slope as rise over run (0 flat, 1 = 45°). */
export function slopeAt(x: number, z: number): number {
  const n = normalAt(x, z);
  return Math.hypot(n.x, n.z) / Math.max(0.05, n.y);
}

/**
 * Solid ground inside the Spirit Spring grotto that a walker cannot cross: the raised basin of the pool, and the
 * rock heaped against its walls, save for the way in from the mouth. Only the karst hum the cavern is cut into
 * counts: past its foot the mountain is open ground again, wherever it lies from the spring.
 */
export function grottoBlocked(x: number, z: number): boolean {
  const a = LANDMARKS.springAltar;
  const d = Math.hypot(x - a.x, z - a.z);
  if (d < 6.3) return true;
  if (d < 10.0) return false;
  // The hum's foot: a little wider than the shell geometry, which the displaced facets take past its radii
  const hum = Math.hypot((x - a.x) / 13.8, (z - a.z - 1.6) / 14.4);
  if (hum > 1.0) return false;
  return !(Math.abs(x - a.x) < 2.2 && z < a.z - 5);
}

/** Whether a walker may stand here. Cliffs, the map margin, deep water and the spring's basin are excluded. */
export function isWalkable(x: number, z: number): boolean {
  if (x < WORLD.minX + 14 || x > WORLD.maxX - 14 || z < WORLD.minZ + 14 || z > WORLD.maxZ - 14) return false;
  if (grottoBlocked(x, z)) return false;
  return slopeAt(x, z) < 1.15;
}

// ------------------------------------------------------------------ regions

/** 0..1 bamboo density. Dense in the south-east bamboo sea, thinning toward the villages. */
export function bambooDensity(x: number, z: number): number {
  const core = gauss((x - 96) / 66, (z - 2) / 54);
  const north = 1 - 0.8 * smoothstep(-40, -80, z);
  const streamGap = smoothstep(3.5, 9, streamInfo(x, z).dist);
  let clearing = 1;
  for (const id of ['boarGround', 'hunterCamp', 'fissure', 'stoneDoor']) {
    const l = LANDMARKS[id];
    clearing *= smoothstep(l.radius * 0.8, l.radius * 2.4, Math.hypot(x - l.x, z - l.z));
  }
  const s = SITES.guyue;
  clearing *= smoothstep(s.flat + 4, s.flat + 16, Math.hypot(x - s.x, z - s.z));
  return Math.min(1, core * 1.25) * north * streamGap * clearing;
}

/** Thickness of low mist at a position: valleys and the stream gather more. */
export function mistAt(x: number, z: number): number {
  const low = 1 - Math.min(1, Math.max(0, (heightAt(x, z) + 5) / 50));
  const nearStream = 1 - smoothstep(4, 40, streamInfo(x, z).dist);
  return Math.min(1, low * 0.55 + nearStream * 0.45);
}

// ------------------------------------------------------------------ paths

export interface Trail {
  id: string;
  name: string;
  surface: 'stone' | 'dirt';
  width: number;
  points: Vec2[];
}

export const TRAILS: Trail[] = [
  { id: 't_spring', name: '灵泉石阶', surface: 'stone', width: 2.2, points: [{ x: -16, z: -6 }, { x: -10, z: 10 }, { x: -16, z: 24 }] },
  { id: 't_village', name: '下山道', surface: 'stone', width: 2.6, points: [{ x: -16, z: -6 }, { x: -22, z: 30 }, { x: -26, z: 62 }, { x: -16, z: 86 }, { x: -11, z: 96 }] },
  { id: 't_bamboo', name: '竹海道', surface: 'dirt', width: 2.4, points: [{ x: -16, z: -6 }, { x: 20, z: -4 }, { x: 52, z: -6 }, { x: 84, z: -10 }, { x: 104, z: -2 }] },
  { id: 't_cave', name: '山缝小径', surface: 'dirt', width: 1.6, points: [{ x: 104, z: -2 }, { x: 122, z: 16 }, { x: 140, z: 34 }, { x: 151, z: 47 }] },
  { id: 't_xiong', name: '前山道', surface: 'dirt', width: 2.2, points: [{ x: -16, z: -20 }, { x: -60, z: -24 }, { x: -110, z: -28 }, { x: -162, z: -30 }] },
  { id: 't_bai', name: '后山道', surface: 'dirt', width: 2.2, points: [{ x: -16, z: -38 }, { x: 20, z: -60 }, { x: 60, z: -76 }, { x: 96, z: -88 }, { x: 132, z: -96 }] },
];

/** Signed "insideness" of a position along the trails: 0 outside, 1 on the centreline. */
export function trailFactor(x: number, z: number): number {
  let best = 0;
  for (const t of TRAILS) {
    for (let i = 0; i < t.points.length - 1; i++) {
      const a = t.points[i];
      const b = t.points[i + 1];
      const abx = b.x - a.x;
      const abz = b.z - a.z;
      const len2 = abx * abx + abz * abz || 1;
      const u = Math.min(1, Math.max(0, ((x - a.x) * abx + (z - a.z) * abz) / len2));
      const d = Math.hypot(x - (a.x + abx * u), z - (a.z + abz * u));
      best = Math.max(best, 1 - smoothstep(t.width * 0.5, t.width * 1.25, d));
    }
  }
  const plaza = LANDMARKS.plaza;
  best = Math.max(best, 1 - smoothstep(9, 13, Math.hypot(x - plaza.x, z - plaza.z)));
  return best;
}

/**
 * Bare limestone floor of the Spirit Spring grotto: 1 across the cavern, fading out under its walls. Nothing is
 * scattered inside it and the baked ground splat grows no grass there, so no tuft or tree pierces the cavern.
 */
export function grottoFloor(x: number, z: number): number {
  const a = LANDMARKS.springAltar;
  return 1 - smoothstep(11.5, 14.0, Math.hypot(x - a.x, z - a.z));
}
