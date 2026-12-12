import { afterEach, describe, expect, it, vi } from 'vitest';
import { getActiveWorldWorkerCount, WorldWorkerPool } from '../src/render/workerPool';

const pools: WorldWorkerPool[] = [];
const workers: { terminate: ReturnType<typeof vi.fn> }[] = [];

function mockWorkers(failAt = Infinity): void {
  vi.stubGlobal('navigator', { hardwareConcurrency: 32 });
  vi.stubGlobal('Worker', class {
    onmessage = null;
    terminate = vi.fn();
    postMessage = vi.fn();
    constructor() {
      if (workers.length === failAt) throw new Error('Worker creation failed');
      workers.push(this);
    }
  });
}

afterEach(() => {
  pools.forEach((pool) => pool.dispose());
  pools.length = 0;
  workers.length = 0;
  vi.unstubAllGlobals();
});

describe('world-worker telemetry follows resource lifetime', () => {
  it('reports zero active workers after disposal, without changing the configured size', () => {
    mockWorkers();
    const pool = new WorldWorkerPool(8);
    pools.push(pool);
    expect(pool.size).toBe(8);
    expect(pool.activeCount).toBe(8);
    expect(getActiveWorldWorkerCount()).toBe(8);
    pool.dispose();
    expect(pool.size).toBe(8);
    expect(pool.activeCount).toBe(0);
    expect(getActiveWorldWorkerCount()).toBe(0);
    pool.dispose();
    expect(getActiveWorldWorkerCount()).toBe(0);
    workers.forEach((worker) => expect(worker.terminate).toHaveBeenCalledTimes(1));
  });

  it('counts independent construction and map pools until each is disposed', () => {
    mockWorkers();
    const world = new WorldWorkerPool(8);
    const map = new WorldWorkerPool(4);
    pools.push(world, map);
    expect(getActiveWorldWorkerCount()).toBe(12);
    world.dispose();
    expect(getActiveWorldWorkerCount()).toBe(4);
    map.dispose();
    expect(getActiveWorldWorkerCount()).toBe(0);
  });

  it('terminates workers already created if pool construction fails', () => {
    mockWorkers(3);
    expect(() => new WorldWorkerPool(8)).toThrow('Worker creation failed');
    expect(getActiveWorldWorkerCount()).toBe(0);
    workers.forEach((worker) => expect(worker.terminate).toHaveBeenCalledTimes(1));
  });
});
