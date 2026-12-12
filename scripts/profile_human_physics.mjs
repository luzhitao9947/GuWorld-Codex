import { performance } from 'node:perf_hooks';
import { cpus } from 'node:os';
import { HumanPhysics } from '../src/engine/humanPhysics.ts';

// Independent worlds measure the current fixture, including pose snapshots, without rendering or telemetry.
const warmup = await HumanPhysics.create();
warmup.advance(5);
warmup.dispose();
const results = [];
for (const count of [1, 16]) {
  const times = [];
  for (let trial = 0; trial < 5; trial++) {
    const models = [];
    try {
      for (let i = 0; i < count; i++) models.push(await HumanPhysics.create());
      for (let frame = 0; frame < 180; frame++) {
        const t = performance.now();
        for (const model of models) model.advance(1 / 60);
        times.push(performance.now() - t);
      }
    } finally {
      for (const model of models) model.dispose();
    }
  }
  times.sort((a, b) => a - b);
  results.push({ worlds: count, samples: times.length, medianMsPerFrame: times[Math.floor(times.length * 0.5)], p95MsPerFrame: times[Math.floor(times.length * 0.95)] });
}
console.log(JSON.stringify({ cpu: cpus()[0].model, node: process.version, simulationHz: 240, frameHz: 60, results }, null, 2));
