// src/render/workerPool.ts
// Real multi-core CPU Web Worker pool sized to the host's hardwareConcurrency (uses up to 8 dedicated
// Ryzen 9 cores in parallel with zero-copy Transferable buffers for terrain baking and flora generation).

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
  readonly size: number;
  private readonly workers: Worker[] = [];
  private readonly resolvers = new Map<number, (data: unknown) => void>();
  private nextJobId = 1;
  private rr = 0;

  constructor(maxWorkers = 8) {
    const hw = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 4 : 4;
    this.size = Math.max(2, Math.min(maxWorkers, Math.floor(hw / 2) || hw));
    for (let i = 0; i < this.size; i++) {
      const w = new Worker(new URL('./worldGen.worker.ts', import.meta.url), { type: 'module' });
      w.onmessage = (ev: MessageEvent<{ jobId: number }>) => {
        const cb = this.resolvers.get(ev.data.jobId);
        if (cb) {
          this.resolvers.delete(ev.data.jobId);
          cb(ev.data);
        }
      };
      this.workers.push(w);
    }
  }

  dispatch<T>(payload: Record<string, unknown>): Promise<T> {
    const jobId = this.nextJobId++;
    const worker = this.workers[this.rr % this.workers.length];
    this.rr++;
    return new Promise<T>((resolve) => {
      this.resolvers.set(jobId, resolve as (d: unknown) => void);
      worker.postMessage({ ...payload, jobId });
    });
  }

  dispose(): void {
    for (const w of this.workers) w.terminate();
    this.workers.length = 0;
    this.resolvers.clear();
  }
}
