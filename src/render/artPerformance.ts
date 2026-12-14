import type { WebGLRenderer } from 'three';

// The probe is armed by the desktop benchmark only. No timers or GPU queries run during normal play.
type GpuTimer = { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number };
type JobResult = Record<string, unknown> & { startMs: number; finishMs: number };
type Phase = 'simulation' | 'beforeEntities' | 'entities' | 'render' | 'ui';

class ArtPerformance {
  readonly jobs: Promise<unknown>[] = [];
  active = false;
  private lastStart = 0;
  private startMs = 0;
  private markMs = 0;
  private particleSent = 0;
  private counters = { disjoint: 0, uncollected: 0, particleBusy: 0, particleSkippedSimSeconds: 0 };
  private samples: Record<string, number[]> = {};
  private timer: GpuTimer | null = null;
  private gl!: WebGL2RenderingContext;
  private readonly pending: WebGLQuery[] = [];
  private measuringGpu = false;

  readonly startupStalls: number[] = [];
  private observer: PerformanceObserver | undefined;
  readonly workers: number;

  constructor(workers: number) {
    this.workers = workers;
    if (PerformanceObserver.supportedEntryTypes.includes('longtask')) {
      this.observer = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) this.startupStalls.push(entry.duration);
      });
      this.observer.observe({ type: 'longtask', buffered: true });
    }
  }

  stopStartupObserver() {
    if (!this.observer) return null;
    for (const entry of this.observer.takeRecords()) this.startupStalls.push(entry.duration);
    this.observer.disconnect();
    return this.startupStalls;
  }

  trackJob(payload: Record<string, unknown>, worker: number, pending: number, size: number) {
    const dispatched = performance.timeOrigin + performance.now();
    return (data: unknown) => {
      const result = data as JobResult;
      const received = performance.timeOrigin + performance.now();
      // Only compare logical inputs and binary outputs. Completion order and timing vary across runs.
      const buffers = Object.entries(result).filter(([, data]) => data instanceof Float32Array);
      const hashes = buffers.map(async ([key, data]) => {
        const hash = await crypto.subtle.digest('SHA-256', data as Float32Array<ArrayBuffer>);
        return [key, [...new Uint8Array(hash)].map((byte) => byte.toString(16).padStart(2, '0')).join('')];
      });
      this.jobs.push(Promise.all(hashes).then((entries) => ({
        payload, worker, pending, size, dispatched, received,
        queueAndTransferMs: result.startMs - dispatched,
        computeMs: result.finishMs - result.startMs,
        replyMs: received - result.finishMs,
        outputSha256: Object.fromEntries(entries),
      })));
    };
  }

  private record(name: string, value: number) {
    (this.samples[name] ??= []).push(value);
  }

  start(renderer: WebGLRenderer) {
    this.samples = {};
    this.counters = { disjoint: 0, uncollected: 0, particleBusy: 0, particleSkippedSimSeconds: 0 };
    this.gl = renderer.getContext() as WebGL2RenderingContext;
    this.timer = this.gl.getExtension('EXT_disjoint_timer_query_webgl2');
    this.lastStart = 0;
    this.particleSent = 0;
    this.active = true;
  }

  private collectGpu() {
    if (!this.timer || !this.pending.length) return;
    const gl = this.gl;
    if (gl.getParameter(this.timer.GPU_DISJOINT_EXT)) {
      this.counters.disjoint += this.pending.length;
      for (const query of this.pending) gl.deleteQuery(query);
      this.pending.length = 0;
      return;
    }
    while (this.pending.length && gl.getQueryParameter(this.pending[0], gl.QUERY_RESULT_AVAILABLE)) {
      const query = this.pending.shift()!;
      this.record('gpuMs', gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6);
      gl.deleteQuery(query);
    }
  }

  begin() {
    this.startMs = this.markMs = performance.now();
    if (this.lastStart) this.record('callbackIntervalMs', this.startMs - this.lastStart);
    this.lastStart = this.startMs;
    this.collectGpu();
    if (this.timer && this.pending.length < 16) {
      const query = this.gl.createQuery();
      if (query) {
        this.gl.beginQuery(this.timer.TIME_ELAPSED_EXT, query);
        this.pending.push(query);
        this.measuringGpu = true;
      }
    }
  }

  mark(phase: Phase) {
    if (!this.active) return;
    const now = performance.now();
    this.record(phase === 'render' ? 'afterEntitiesMs' : phase + 'Ms', now - this.markMs);
    this.markMs = now;
  }

  submit(milliseconds: number) {
    if (this.active) this.record('composerSubmitMs', milliseconds);
  }

  particleDispatch(busy: boolean, dt: number) {
    if (!this.active) return;
    if (busy) {
      this.counters.particleBusy++;
      this.counters.particleSkippedSimSeconds += dt;
    } else this.particleSent = performance.now();
  }

  particleReturned() {
    if (this.active && this.particleSent) this.record('particleRoundTripMs', performance.now() - this.particleSent);
    this.particleSent = 0;
  }

  end(renderer: WebGLRenderer) {
    if (this.measuringGpu && this.timer) {
      this.gl.endQuery(this.timer.TIME_ELAPSED_EXT);
      this.measuringGpu = false;
    }
    this.record('mainThreadMs', performance.now() - this.startMs);
    this.record('drawCalls', renderer.info.render.calls);
    this.record('triangles', renderer.info.render.triangles);
  }

  async finish() {
    this.active = false;
    // Never block the GPU in a measured frame or invent a time for an unfinished query.
    for (let i = 0; this.pending.length && i < 10; i++) {
      await new Promise<number>((resolve) => requestAnimationFrame(resolve));
      this.collectGpu();
    }
    this.counters.uncollected = this.pending.length;
    for (const query of this.pending) this.gl.deleteQuery(query);
    this.pending.length = 0;
    return { samples: this.samples, counters: this.counters, timerSupported: Boolean(this.timer) };
  }
}

const requested = typeof location !== 'undefined' && location.protocol === 'guworld:'
  ? Number(new URLSearchParams(location.search).get('measure-workers'))
  : 0;
export const artPerformance = [4, 6, 8].includes(requested) ? new ArtPerformance(requested) : null;
if (artPerformance) Object.assign(window, { __GUWORLD_TIMING__: artPerformance });
