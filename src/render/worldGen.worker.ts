// src/render/worldGen.worker.ts
// Multi-core CPU Web Worker for parallel terrain mesh baking (400×270 = 108,000 vertices)
// and parallel clustered flora/boulder placement (8,000+ instances across Qingmao Mountain).
// Zero DOM/WebGL dependency — transfers packed Float32Arrays back to the main thread zero-copy.

import { Rng } from '../engine/rng';
import {
  LANDMARKS,
  SITES,
  WORLD,
  bambooDensity,
  fbm,
  heightAt,
  normalAt,
  slopeAt,
  streamInfo,
  trailFactor,
  grottoFloor,
} from '../engine/terrain';
import type { ChartFieldResult } from './workerPool';

function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

function inSettlementClearing(x: number, z: number, extraPad = 0): boolean {
  for (const s of Object.values(SITES)) {
    if (Math.hypot(x - s.x, z - s.z) < s.flat + extraPad) return true;
  }
  for (const l of Object.values(LANDMARKS)) {
    if (Math.hypot(x - l.x, z - l.z) < l.radius + 3 + extraPad * 0.5) return true;
  }
  return false;
}

interface TerrainStripeJob {
  kind: 'terrainStripe';
  jobId: number;
  segX: number;
  segZ: number;
  rowStart: number;
  rowEnd: number; // inclusive
}

interface FloraBatchJob {
  kind: 'floraBatch';
  jobId: number;
  seed: number;
  bambooTarget: number;
  treeTarget: number;
  grassTarget: number;
  fernTarget: number;
  rockTarget: number;
  streamRockTarget: number;
}

interface ChartFieldJob {
  kind: 'chartField';
  jobId: number;
  /** rows of the chart's field, inclusive */
  rowStart: number;
  rowEnd: number;
  cols: number;
  /** metres between samples */
  step: number;
}

type WorkerJob = (TerrainStripeJob | FloraBatchJob | ChartFieldJob) & { profile?: boolean };

function runTerrainStripe(job: TerrainStripeJob): {
  kind: 'terrainStripe';
  jobId: number;
  rowStart: number;
  rowEnd: number;
  positions: Float32Array;
  normals: Float32Array;
  splats: Float32Array;
  extra: Float32Array; // vec2: x = wetness near stream, y = bamboo canopy density for dapple shade
} {
  const cols = job.segX + 1;
  const rows = job.rowEnd - job.rowStart + 1;
  const count = cols * rows;
  const positions = new Float32Array(count * 3);
  const normals = new Float32Array(count * 3);
  const splats = new Float32Array(count * 4);
  const extra = new Float32Array(count * 2);

  const width = WORLD.maxX - WORLD.minX;
  const depth = WORLD.maxZ - WORLD.minZ;

  let out = 0;
  for (let iz = job.rowStart; iz <= job.rowEnd; iz++) {
    const vz = iz / job.segZ;
    const z = WORLD.minZ + vz * depth;
    for (let ix = 0; ix < cols; ix++) {
      const vx = ix / job.segX;
      const x = WORLD.minX + vx * width;
      const y = heightAt(x, z);

      positions[out * 3] = x;
      positions[out * 3 + 1] = y;
      positions[out * 3 + 2] = z;

      const n = normalAt(x, z, 0.75);
      normals[out * 3] = n.x;
      normals[out * 3 + 1] = n.y;
      normals[out * 3 + 2] = n.z;

      const slope = slopeAt(x, z);
      const stream = streamInfo(x, z);
      const trail = trailFactor(x, z);
      const bamboo = bambooDensity(x, z);
      const macro = fbm(x * 0.025 + 3.1, z * 0.025 - 1.7, 3) * 0.5 + 0.5;

      let wRock = smoothstep(0.4, 0.92, slope);
      // The Spirit Spring grotto is bare limestone: its floor is walked on, not grown over
      wRock = Math.max(wRock, grottoFloor(x, z));
      if (y > 44) wRock = Math.max(wRock, smoothstep(44, 66, y) * 0.84);

      const dGuyue = Math.hypot(x - SITES.guyue.x, z - SITES.guyue.z);
      const inPlaza = 1 - smoothstep(18, 29, dGuyue);
      let wStone = Math.max(trail * 0.88 * (1 - grottoFloor(x, z)), inPlaza * 0.48);
      wStone *= 1 - wRock;

      const dVillage = Math.hypot(x - SITES.village.x, z - SITES.village.z);
      const inVillage = 1 - smoothstep(16, 30, dVillage);
      let wMud = Math.max(1 - smoothstep(2.6, 10.5, stream.dist), inVillage * 0.55);
      wMud *= 1 - Math.max(wRock, wStone * 0.7);

      let wGrass = (1 - bamboo * 0.55) * (0.42 + macro * 0.52) * (1 - wRock) * (1 - wStone) * (1 - wMud * 0.75);
      const sum = wGrass + wMud + wStone + wRock;
      if (sum > 1) {
        const inv = 1 / sum;
        wGrass *= inv;
        wMud *= inv;
        wStone *= inv;
        wRock *= inv;
      }

      splats[out * 4] = wGrass;
      splats[out * 4 + 1] = wMud;
      splats[out * 4 + 2] = wStone;
      splats[out * 4 + 3] = wRock;

      // Wet sheen near stream & bamboo density for overhead sunlit leaf-dapple modulation
      extra[out * 2] = 1 - smoothstep(3.0, 9.5, stream.dist);
      extra[out * 2 + 1] = Math.min(1, bamboo * 1.15);
      out++;
    }
  }

  return { kind: 'terrainStripe', jobId: job.jobId, rowStart: job.rowStart, rowEnd: job.rowEnd, positions, normals, splats, extra };
}

/**
 * Pack flora instances into compact Float32Arrays:
 *   bamboo/trees/grass/ferns: [x, y, z, sx, sy, rotY, tiltX, tiltZ, hue, sat, lum] (11 floats/instance)
 *   rocks: [x, y, z, sx, sy, sz, rx, ry, rz] (9 floats/instance)
 */
function runFloraBatch(job: FloraBatchJob): {
  kind: 'floraBatch';
  jobId: number;
  bamboo: Float32Array;
  trees: Float32Array;
  grass: Float32Array;
  ferns: Float32Array;
  rocks: Float32Array;
} {
  const rng = new Rng(job.seed);

  // 1. Naturally clustered bamboo groves (clumps of 2–5 culms growing together like real Moso bamboo)
  const bambooBuf: number[] = [];
  let bambooCount = 0;
  for (let attempt = 0; attempt < job.bambooTarget * 6 && bambooCount < job.bambooTarget; attempt++) {
    const cx = rng.range(WORLD.minX + 18, WORLD.maxX - 18);
    const cz = rng.range(WORLD.minZ + 18, WORLD.maxZ - 18);
    const dens = bambooDensity(cx, cz);
    const edgeGrove = Math.max(dens, cz > -75 && cz < 80 && cx > -95 && cx < 178 ? 0.1 : 0);
    if (rng.next() > edgeGrove) continue;
    if (slopeAt(cx, cz) > 0.9) continue;
    if (trailFactor(cx, cz) > 0.28 || grottoFloor(cx, cz) > 0.3) continue;
    if (streamInfo(cx, cz).dist < 5.6) continue;
    if (inSettlementClearing(cx, cz, 2)) continue;

    const clumpSize = dens > 0.45 ? rng.int(2, 5) : rng.int(1, 3);
    for (let k = 0; k < clumpSize && bambooCount < job.bambooTarget; k++) {
      const a = rng.range(0, Math.PI * 2);
      const r = k === 0 ? 0 : rng.range(0.45, 2.3);
      const x = cx + Math.cos(a) * r;
      const z = cz + Math.sin(a) * r;
      if (streamInfo(x, z).dist < 5.2 || trailFactor(x, z) > 0.32 || inSettlementClearing(x, z, 1.5) || grottoFloor(x, z) > 0.3) continue;
      const y = heightAt(x, z) - 0.18;
      const sy = rng.range(0.72, 1.42);
      const sx = rng.range(0.8, 1.28);
      const rot = rng.range(0, Math.PI * 2);
      const tiltX = rng.range(-0.08, 0.08);
      const tiltZ = rng.range(-0.08, 0.08);
      // Light near-white tints so the painted culm supplies the base colour: deep young green ↔ sun-cured olive
      bambooBuf.push(x, y, z, sx, sy, rot, tiltX, tiltZ, rng.range(0.17, 0.31), rng.range(0.3, 0.6), rng.range(0.56, 0.86));
      bambooCount++;
    }
  }

  // 2. Mountain broadleaf trees
  const treeBuf: number[] = [];
  let treeCount = 0;
  for (let attempt = 0; attempt < job.treeTarget * 9 && treeCount < job.treeTarget; attempt++) {
    const x = rng.range(WORLD.minX + 20, WORLD.maxX - 20);
    const z = rng.range(WORLD.minZ + 20, WORLD.maxZ - 20);
    if (bambooDensity(x, z) > 0.42) continue;
    if (slopeAt(x, z) > 0.88) continue;
    if (trailFactor(x, z) > 0.25 || grottoFloor(x, z) > 0.3) continue;
    if (streamInfo(x, z).dist < 6.4) continue;
    if (inSettlementClearing(x, z, 0)) continue;
    const y = heightAt(x, z) - 0.35;
    const s = rng.range(0.85, 1.6);
    treeBuf.push(x, y, z, s, s, rng.range(0, Math.PI * 2), 0, 0, rng.range(0.18, 0.32), rng.range(0.12, 0.3), rng.range(0.74, 1.0));
    treeCount++;
  }

  // 3. Dense forest undergrowth grass tufts
  const grassBuf: number[] = [];
  let grassCount = 0;
  // Keep undergrowth out of the enclosed Spirit Spring grotto
  const springMidX = (LANDMARKS.springAltar.x + LANDMARKS.springMouth.x) * 0.5;
  const springMidZ = (LANDMARKS.springAltar.z + LANDMARKS.springMouth.z) * 0.5;
  for (let attempt = 0; attempt < job.grassTarget * 3 && grassCount < job.grassTarget; attempt++) {
    const x = rng.range(-200, 200);
    const z = rng.range(-140, 130);
    if (slopeAt(x, z) > 0.68) continue;
    if (trailFactor(x, z) > 0.35 || grottoFloor(x, z) > 0.3) continue;
    if (streamInfo(x, z).dist < 4.2) continue;
    if (Math.hypot(x - LANDMARKS.plaza.x, z - LANDMARKS.plaza.z) < 17.5) continue;
    if (Math.hypot(x - springMidX, z - springMidZ) < 12.5) continue;
    const y = heightAt(x, z) - 0.04;
    const s = rng.range(0.65, 1.48);
    grassBuf.push(x, y, z, s, s, rng.range(0, Math.PI * 2), 0, 0, rng.range(0.18, 0.3), rng.range(0.1, 0.3), rng.range(0.72, 1.0));
    grassCount++;
  }

  // 4. Sculpted 3D mountain sword-fern rosettes (concentrated in bamboo sea & damp stream banks)
  const fernBuf: number[] = [];
  let fernCount = 0;
  for (let attempt = 0; attempt < job.fernTarget * 5 && fernCount < job.fernTarget; attempt++) {
    const x = rng.range(-175, 188);
    const z = rng.range(-125, 118);
    const b = bambooDensity(x, z);
    const sDist = streamInfo(x, z).dist;
    const nearStream = sDist > 3.6 && sDist < 13.5;
    if (!nearStream && b < 0.14 && rng.next() > 0.15) continue;
    if (slopeAt(x, z) > 0.72) continue;
    if (trailFactor(x, z) > 0.3 || grottoFloor(x, z) > 0.3) continue;
    if (inSettlementClearing(x, z, -1)) continue;
    const y = heightAt(x, z) - 0.03;
    const s = rng.range(0.75, 1.45);
    fernBuf.push(x, y, z, s, s, rng.range(0, Math.PI * 2), 0, 0, rng.range(0.22, 0.34), rng.range(0.1, 0.26), rng.range(0.74, 1.0));
    fernCount++;
  }

  // 5. Mossy karst boulders + wet rounded stream-bank stones
  const rockBuf: number[] = [];
  let rockCount = 0;
  for (let attempt = 0; attempt < job.rockTarget * 6 && rockCount < job.rockTarget; attempt++) {
    const x = rng.range(-205, 205);
    const z = rng.range(-145, 130);
    const sDist = streamInfo(x, z).dist;
    const nearStream = sDist < 9.5 && sDist > 3.5;
    const nearWolfDen = Math.hypot(x - LANDMARKS.wolfDen.x, z - LANDMARKS.wolfDen.z) < 28;
    const nearCliff = slopeAt(x, z) > 0.45;
    if (!nearStream && !nearWolfDen && !nearCliff && rng.next() > 0.14) continue;
    if (trailFactor(x, z) > 0.28 || grottoFloor(x, z) > 0.3) continue;
    if (inSettlementClearing(x, z, -2)) continue;
    const s = nearCliff ? rng.range(1.6, 4.4) : rng.range(0.75, 2.2);
    rockBuf.push(
      x,
      heightAt(x, z) - s * 0.25,
      z,
      s * rng.range(0.85, 1.45),
      s * rng.range(0.55, 1.1),
      s * rng.range(0.85, 1.4),
      rng.range(-0.22, 0.22),
      rng.range(0, Math.PI * 2),
      rng.range(-0.22, 0.22),
    );
    rockCount++;
  }

  // Extra stream-edge cobblestone boulders hugging both waterlines so the stream blends seamlessly into earth
  let srCount = 0;
  for (let attempt = 0; attempt < job.streamRockTarget * 12 && srCount < job.streamRockTarget; attempt++) {
    const x = rng.range(-60, 140);
    const z = rng.range(-126, 138);
    const sInfo = streamInfo(x, z);
    if (sInfo.dist < 2.2 || sInfo.dist > 5.4) continue;
    if (Math.hypot(x - LANDMARKS.bridge.x, z - LANDMARKS.bridge.z) < 7.5) continue;
    const s = rng.range(0.42, 1.25);
    rockBuf.push(
      x,
      heightAt(x, z) - s * 0.22,
      z,
      s * rng.range(0.9, 1.5),
      s * rng.range(0.45, 0.8),
      s * rng.range(0.9, 1.4),
      rng.range(-0.25, 0.25),
      rng.range(0, Math.PI * 2),
      rng.range(-0.25, 0.25),
    );
    srCount++;
  }

  return {
    kind: 'floraBatch',
    jobId: job.jobId,
    bamboo: new Float32Array(bambooBuf),
    trees: new Float32Array(treeBuf),
    grass: new Float32Array(grassBuf),
    ferns: new Float32Array(fernBuf),
    rocks: new Float32Array(rockBuf),
  };
}

/**
 * Sample the height and bamboo fields the Qingmao chart is shaded from (src/ui/inkMap.ts), rows
 * `rowStart`..`rowEnd`, so that printing the sheet costs the main thread no terrain sampling.
 */
function runChartField(job: ChartFieldJob): ChartFieldResult {
  const rows = Math.max(0, job.rowEnd - job.rowStart + 1);
  const hs = new Float32Array(rows * job.cols);
  const bd = new Float32Array(hs.length);
  let o = 0;
  for (let j = job.rowStart; j <= job.rowEnd; j++) {
    const z = WORLD.minZ + j * job.step;
    for (let i = 0; i < job.cols; i++) {
      const x = WORLD.minX + i * job.step;
      hs[o] = heightAt(x, z);
      bd[o] = bambooDensity(x, z);
      o++;
    }
  }
  return { kind: 'chartField', jobId: job.jobId, rowStart: job.rowStart, rowEnd: job.rowEnd, hs, bd };
}

const workerScope = self as unknown as {
  onmessage: ((ev: MessageEvent<WorkerJob>) => void) | null;
  postMessage(message: unknown, transfer?: Transferable[]): void;
};

workerScope.onmessage = (ev: MessageEvent<WorkerJob>) => {
  const job = ev.data;
  const startMs = job.profile ? performance.timeOrigin + performance.now() : 0;
  const reply = (result: object, buffers: Transferable[]) => {
    if (job.profile) Object.assign(result, { startMs, finishMs: performance.timeOrigin + performance.now() });
    workerScope.postMessage(result, buffers);
  };
  if (job.kind === 'terrainStripe') {
    const res = runTerrainStripe(job);
    reply(res, [res.positions.buffer, res.normals.buffer, res.splats.buffer, res.extra.buffer]);
  } else if (job.kind === 'floraBatch') {
    const res = runFloraBatch(job);
    reply(res, [res.bamboo.buffer, res.trees.buffer, res.grass.buffer, res.ferns.buffer, res.rocks.buffer]);
  } else if (job.kind === 'chartField') {
    const res = runChartField(job);
    reply(res, [res.hs.buffer, res.bd.buffer]);
  }
};
