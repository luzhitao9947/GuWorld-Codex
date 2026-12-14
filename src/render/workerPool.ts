// src/render/workerPool.ts
// CPU Web Worker pool sized from the host's reported hardwareConcurrency. These are Worker instances,
// not pinned physical cores. Result buffers are transferred; the main-thread merge still copies them.

import { artPerformance } from './artPerformance';

// Keep the eight-batch world identical on every machine; only the dispatch lanes vary.
export const WORLD_BATCH_COUNT = 8;
let activeWorldWorkers = 0;

/** Created, not yet terminated world/map Worker instances; this is not a measure of CPU utilisation. */
export function getActiveWorldWorkerCount(): number {
  return activeWorldWorkers;
}

export interface TerrainStripeResult {
  kind: 'terrainStripe';
  jobId: number;
  rowStart: number;
  rowEnd: number;
  positions: Float32Array;
  normals: Float32Array;
  splats: Float32Array;
  extra: Float32Array;
}

export interface FloraBatchResult {
  kind: 'floraBatch';
  jobId: number;
  bamboo: Float32Array;
  trees: Float32Array;
  grass: Float32Array;
  ferns: Float32Array;
  rocks: Float32Array;
}

/** Rows of the Qingmao chart's terrain field, sampled on a worker core. */
export interface ChartFieldResult {
  kind: 'chartField';
  jobId: number;
  rowStart: number;
  rowEnd: number;
  /** ground height and bamboo density, row by row */
  hs: Float32Array;
  bd: Float32Array;
}

export class WorldWorkerPool {
  /** Configured pool size. Use activeCount after construction or disposal to report the live instance count. */
  readonly size: number;
  private readonly workers: Worker[] = [];
  private readonly resolvers = new Map<number, (data: unknown) => void>();
  private nextJobId = 1;
  private rr = 0;

  constructor(maxWorkers = 8) {
    const hw = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 4 : 4;
    this.size = artPerformance?.workers ?? Math.max(2, Math.min(maxWorkers, Math.floor(hw / 2) || hw));
    try {
      for (let i = 0; i < this.size; i++) {
        const w = new Worker(new URL('./worldGen.worker.ts', import.meta.url), { type: 'module' });
        this.workers.push(w);
        activeWorldWorkers++;
        w.onmessage = (ev: MessageEvent<{ jobId: number }>) => {
          const cb = this.resolvers.get(ev.data.jobId);
          if (cb) {
            this.resolvers.delete(ev.data.jobId);
            cb(ev.data);
          }
        };
      }
    } catch (error) {
      this.dispose();
      throw error;
    }
  }

  get activeCount(): number {
    return this.workers.length;
  }

  get pendingJobs(): number {
    return this.resolvers.size;
  }

  dispatch<T>(payload: Record<string, unknown>): Promise<T> {
    const jobId = this.nextJobId++;
    const lane = this.rr % this.workers.length;
    const worker = this.workers[lane];
    this.rr++;
    return new Promise<T>((resolve) => {
      const track = artPerformance?.trackJob(payload, lane, this.pendingJobs + 1, this.size);
      this.resolvers.set(jobId, (data) => {
        track?.(data);
        resolve(data as T);
      });
      worker.postMessage({ ...payload, jobId, profile: Boolean(track) });
    });
  }

  dispose(): void {
    for (const w of this.workers) w.terminate();
    activeWorldWorkers -= this.workers.length;
    this.workers.length = 0;
    this.resolvers.clear();
  }
}
