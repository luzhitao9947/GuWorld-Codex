// Launch each configuration in a fresh desktop process. Profile data is never written to a game save.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const args = process.argv.slice(2);
const full = args.includes('--full');
const allRoutes = ['portrait', 'academy', 'bamboo', 'wolves', 'panels'];
const routeArg = args.find((arg) => arg.startsWith('--route='));
const routes = routeArg ? [routeArg.slice(8)] : (full ? allRoutes : ['academy']);
assert.ok(routes.every((route) => allRoutes.includes(route)), 'Unknown art measurement route');
const workersArg = args.find((arg) => arg.startsWith('--workers='));
const workerCounts = workersArg ? [Number(workersArg.slice(10))] : [4, 6, 8];
assert.ok(workerCounts.every((size) => [4, 6, 8].includes(size)), 'Worker count must be 4, 6, or 8');
const exeArg = args.find((arg) => !arg.startsWith('--'));
const executable = path.resolve(root, exeArg ?? 'release/win-unpacked/GuWorld.exe');
const parent = path.join(root, 'ArtQA', 'performance');
await mkdir(parent, { recursive: true });
const output = await mkdtemp(path.join(parent, full ? 'full-' : 'quick-'));
console.log('Performance evidence:', output);

function run(executable, executableArgs, config) {
  const child = spawn(executable, executableArgs, { cwd: root, stdio: 'inherit', windowsHide: true, env: {
    ...process.env, GUWORLD_MEASURE_DIR: output, GUWORLD_MEASURE_CONFIG: JSON.stringify(config),
  } });
  return new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', (code) => code === 0 ? resolve() : reject(new Error('Measurement process exited ' + code)));
  });
}

function machineInfo(command, commandArgs) {
  const result = spawnSync(command, commandArgs, { windowsHide: true, timeout: 12000 });
  if (result.status !== 0) return 'NOT RUN: ' + (result.error?.message || result.stderr?.toString().trim());
  const normal = result.stdout.toString().trim();
  return normal.includes('\uFFFD') ? new TextDecoder('gb18030').decode(result.stdout).trim() : normal;
}

function telemetry(csv) {
  const rows = csv.split(/\r?\n/).map((line) => line.split(',').map((part) => part.trim()))
    .filter((fields) => fields.length === 7 && /^\d{4}\//.test(fields[0]));
  const max = (column) => {
    const values = rows.map((row) => Number.parseFloat(row[column])).filter(Number.isFinite);
    return values.length ? Math.max(...values) : null;
  };
  const thermal = rows.filter((row) => row.slice(5).every((v) => ['Active', 'Not Active'].includes(v)));
  return {
    samples: rows.length, maxAdapterMiB: max(1), maxPowerW: max(2), maxTemperatureC: max(3),
    thermalChecks: thermal.length,
    thermalSlowdownSamples: thermal.length ? thermal.filter((row) => row.slice(5).includes('Active')).length : null,
  };
}

function routeSummary(entry) {
  const records = entry.actions.resourceSamples;
  const live = records.map((sample) => sample.liveCombatants).filter(Number.isFinite);
  const first = records[0];
  const walkDistance = Math.max(...records.map((sample) => Math.hypot(sample.x - first.x, sample.z - first.z)));
  const invalid = [];
  if (records.some((sample) => sample.mode !== 'playing')) invalid.push('not-playing');
  if (records.some((sample) => !sample.visible)) invalid.push('window-hidden');
  if (entry.summary.route === 'bamboo' && walkDistance < 0.5) invalid.push('no-motion');
  return {
    ...entry.summary, beganAt: entry.beganAt, endedAt: entry.endedAt, invalid,
    minLive: live.length ? Math.min(...live) : null, maxLive: live.length ? Math.max(...live) : null,
    maxDisplacementM: walkDistance,
  };
}

const archive = path.join(path.dirname(executable), 'resources', 'app.asar');
const hashFile = async (file) => createHash('sha256').update(await readFile(file)).digest('hex');
const suite = {
  mode: full ? '120s measured per route, 3 repeats' : 'short same-scene diagnostic only',
  routes,
  startedAt: new Date().toISOString(),
  hardware: {
    nvidiaSmi: machineInfo('nvidia-smi', ['--query-gpu=name,driver_version,memory.total,power.limit,power.default_limit,power.max_limit', '--format=csv']),
    windowsPowerPlan: machineInfo('powercfg', ['/getactivescheme']),
  },
  executableSha256: await hashFile(executable),
  appAsarSha256: await hashFile(archive),
  methodology: {
    distribution: 'nearest-rank p50, p95 and p99; 1% low = reciprocal of mean slowest 1% frame intervals',
    frames: 'Renderer callback start-to-start. CPU = entire game callback elapsed time, including render submission and UI. GPU query covers main canvas only.',
    memory: 'Per-process working set and private bytes in KiB. Only private bytes are summed. NVIDIA telemetry is adapter-wide.',
    queue: 'Worker start minus dispatch includes transfer and worker startup; measurements include output SHA-256 verification.',
    scope: 'Only the initial world/map construction is parallelised by these pools. Movement uses actual game-loop time; neither HUD nor simulation time is an FPS source.',
  },
  runs: [],
};
const summaryPath = path.join(output, 'summary.json');
await writeFile(summaryPath, JSON.stringify(suite, null, 2));

for (let repeat = 0; repeat < (full ? 3 : 1); repeat++) {
  for (let i = 0; i < workerCounts.length; i++) {
    const workers = workerCounts[(i + repeat) % workerCounts.length];
    const config = { workers, routes, repeat: repeat + 1, seconds: full ? 120 : 6, warmup: full ? 6 : 2 };
    const file = 'workers-' + workers + '-run-' + config.repeat + '.json';
    console.log('Running', file);
    await run(executable, ['--guworld-measure'], config);
    const data = JSON.parse(await readFile(path.join(output, file), 'utf8'));
    assert.equal(data.packaged, true);
    assert.deepEqual(data.errors, []);
    assert.equal(data.routes.length, routes.length);
    assert.equal(data.jobs.length, 24);
    assert.ok(data.jobs.every((job) => job.size === workers));
    const canonical = data.jobs.map(({ payload, outputSha256 }) => JSON.stringify([payload, outputSha256])).sort();
    const fingerprint = createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
    const result = { file, workers, repeat: config.repeat, fingerprint, startup: data.startup,
      telemetry: telemetry(data.nvidiaCsv), routes: data.routes.map(routeSummary) };
    suite.runs.push(result);
    suite.equalWorkerOutputs = suite.runs.every((run) => run.fingerprint === suite.runs[0].fingerprint);
    await writeFile(summaryPath, JSON.stringify(suite, null, 2));
    assert.ok(suite.equalWorkerOutputs, 'Worker seeds, jobs or output buffers differ between runs');
    assert.ok(result.routes.every((route) => route.invalid.length === 0), 'One or more routes did not exercise the intended workload');
    console.log(file, data.routes.map((r) => [r.summary.route, r.summary.callbackFps, r.summary.mainThreadMs?.p95, r.summary.gpuMs?.p95]));
  }
}
assert.equal(await hashFile(archive), suite.appAsarSha256, 'Packaged game changed during the comparison');
suite.finishedAt = new Date().toISOString();
await writeFile(summaryPath, JSON.stringify(suite, null, 2));
console.log('Results:', summaryPath);
