const { screen } = require('electron');
const { createHash } = require('node:crypto');
const { readFile, writeFile } = require('node:fs/promises');
const { cpus, totalmem, freemem } = require('node:os');
const { spawn } = require('node:child_process');
const { setTimeout: sleep } = require('node:timers/promises');
const path = require('node:path');

function distribution(values) {
  if (!values?.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const at = (fraction) => sorted[Math.ceil(sorted.length * fraction) - 1];
  return { n: sorted.length, p50: at(0.50), p95: at(0.95), p99: at(0.99), max: sorted.at(-1) };
}

function summarize(route, sample) {
  const { callbackIntervalMs: intervals, ...metrics } = sample.samples;
  if (!intervals?.length) throw new Error('No real-time frames sampled in ' + route);
  const sum = (values) => values.reduce((a, b) => a + b, 0);
  const slowest = [...intervals].sort((a, b) => b - a).slice(0, Math.ceil(intervals.length / 100));
  const durationMs = sum(intervals);
  return {
    route, durationMs, callbackFps: intervals.length * 1000 / durationMs,
    onePercentLow: slowest.length * 1000 / sum(slowest),
    above33ms: intervals.filter((n) => n > 1000 / 30).length,
    above50ms: intervals.filter((n) => n > 50).length,
    callbackIntervalMs: distribution(intervals),
    gpuTimer: sample.timerSupported && metrics.gpuMs?.length ? 'EXT_disjoint_timer_query_webgl2' : 'NOT RUN',
    ...Object.fromEntries(Object.entries(metrics).map(([key, values]) => [key, distribution(values)])),
    ...sample.counters,
  };
}

// Runs in the packaged renderer. Keep each workload reproducible while letting the normal live loop run.
function stage(route) {
  const g = window.__GUWORLD__;
  g.startQuickPlay('A');
  const e = g.engine;
  e.clock.hour = 14.5;
  Object.assign(e.weather, { current: 'clear', cloud: 0.18, intensity: 0 });
  const actions = { route, successfulCasts: [], resourceSamples: [], opened: [] };
  window.__GUWORLD_RUN__ = actions;
  if (route === 'portrait') {
    e.player.facing = e.playerFighter.facing = 0;
    g.teleport(-16, -15, 0.13, 0.10, 1.2);
  } else if (route === 'bamboo') {
    Object.assign(e.weather, { current: 'rain', cloud: 0.86, intensity: 0.9 });
    g.teleport(76, -12, -0.9, 0.2, 6.6);
  } else if (route === 'wolves') {
    e.advanceHours((16 - e.clock.day) * 24 + (19.5 - e.clock.hour));
    Object.assign(e.weather, { current: 'overcast', cloud: 0.65 });
    g.teleport(-16, -6.5, Math.PI, 0.24, 6.4);
    e.advanceHours(2.1);
    e.tickRealtime(0.05);
    // Keep this timing fixture in the live simulation after a lethal hit. Record live population separately.
    e.playerFighter.nonLethal = true;
  } else {
    g.teleport(-16, -20);
    if (!g.act.holdCeremony(e).ok) throw new Error('Cannot set up academy');
    g.teleport(-39, -31);
    const starter = g.act.takeStarterGu(e, 'moonlight_gu');
    const moon = e.gu.get(starter.instanceId);
    const jade = e.gu.spawn('jade_skin_gu', 'player', 'storage', 'Performance fixture');
    moon.refinedProgress = jade.refinedProgress = 100;
    g.act.setVitalGu(e, moon.instanceId);
    if (!g.act.startTraining(e).ok) throw new Error('Training unavailable');
    g.teleport(-38, -23, -0.33, 0.22, 6.4);
    actions.abilities = { moon: moon.instanceId, jade: jade.instanceId };
  }
  return { seed: e.seed, hour: e.clock.hour, weather: e.weather.current, player: { ...e.player.pos },
    yaw: g.world.camYaw, pitch: g.world.camPitch, distance: g.world.camDist,
    combatants: e.combat.combatants.size, wolfPhase: e.wolves.phase,
    nonLethal: e.playerFighter.nonLethal };
}

function drive(durationMs) {
  const g = window.__GUWORLD__;
  const p = window.__GUWORLD_TIMING__;
  const e = g.engine;
  const run = window.__GUWORLD_RUN__;
  const renderer = g.world.renderer;
  const start = performance.now();
  function tick() {
    const seconds = run.resourceSamples.length;
    if (run.route === 'bamboo') {
      // Follow the usual keyboard input path, alternating directions to stay within the shot.
      window.dispatchEvent(new KeyboardEvent('keyup', { code: seconds % 2 === 0 ? 'KeyS' : 'KeyW' }));
      window.dispatchEvent(new KeyboardEvent('keydown', { code: seconds % 2 === 0 ? 'KeyW' : 'KeyS' }));
    } else if (run.route === 'academy' && seconds % 2 === 0) {
      if (!e.combat.get('puppet_1')?.alive) {
        g.act.clearTraining(e);
        g.act.startTraining(e);
      }
      const target = e.combat.get('puppet_1');
      const ability = seconds % 34 === 0 ? 'jade' : 'moon';
      // This isolated workload refills essence so the same two real attacks can repeat for a full trace.
      e.player.aperture.essence = 30;
      if (target && e.combat.tryActivate('player', run.abilities[ability], target.x, target.z).ok) {
        run.successfulCasts.push({ seconds, ability });
      }
    } else if (run.route === 'panels' && seconds % 2 === 0) {
      const panel = ['aperture', null, 'map', null][seconds / 2 % 4];
      g.openPanel(panel);
      run.opened.push({ seconds, panel });
    }
    const living = Array.from(e.combat.combatants.values()).filter((fighter) => fighter.alive);
    run.resourceSamples.push({ seconds, elapsedMs: performance.now() - start, combatants: e.combat.combatants.size,
      liveCombatants: living.length, livingBeasts: living.filter((fighter) => fighter.isBeast).length, phase: e.wolves.phase,
      mode: g.ui.mode, hp: e.playerFighter?.hp, visible: !document.hidden, x: e.player.pos.x, z: e.player.pos.z, threads: g.metrics().workerThreads,
      heapBytes: performance.memory?.usedJSHeapSize, ...renderer.info.memory, programs: renderer.info.programs?.length });
  }
  p.start(renderer);
  tick();
  const timer = setInterval(tick, 1000);
  return new Promise((resolve, reject) => {
    setTimeout(async () => {
      clearInterval(timer);
      try {
        const sample = await p.finish();
        if (run.route === 'bamboo') {
          for (const code of ['KeyW', 'KeyS']) window.dispatchEvent(new KeyboardEvent('keyup', { code }));
        }
        g.openPanel(null);
        resolve({ ...sample, actions: run });
      } catch (error) {
        reject(error);
      }
    }, durationMs + 100);
  });
}

exports.measure = async function measure(window, app, assets, gameUrl) {
  const output = process.env.GUWORLD_MEASURE_DIR;
  const options = JSON.parse(process.env.GUWORLD_MEASURE_CONFIG);
  if (!path.isAbsolute(output) || ![4, 6, 8].includes(options.workers)) throw new Error('Invalid desktop probe parameters');
  const file = path.join(output, 'workers-' + options.workers + '-run-' + options.repeat + '.json');
  const wc = window.webContents;
  window.setContentSize(1920, 1080);
  const report = {
    options, at: new Date().toISOString(), packaged: app.isPackaged, engine: process.versions.electron,
    cpu: cpus()[0].model, memoryBytes: totalmem(), screenHz: screen.getDisplayMatching(window.getBounds()).displayFrequency,
    scriptSha256: createHash('sha256').update(await readFile(__filename)).digest('hex'),
    indexSha256: createHash('sha256').update(await readFile(path.join(assets, 'index.html'))).digest('hex'),
    memory: [], routes: [], errors: [],
  };
  const save = () => writeFile(file, JSON.stringify(report) + '\n');
  wc.on('console-message', (event) => { if (event.level === 'error') report.errors.push(event.message); });
  const query = (code) => wc.executeJavaScript(code);
  const waitFor = async (expression, timeout = 60000) => {
    const deadline = performance.now() + timeout;
    while (performance.now() < deadline) {
      if (await query(expression)) return;
      await sleep(25);
    }
    throw new Error('Timed out waiting for ' + expression);
  };
  let phase = 'startup';
  const memory = () => {
    const processes = app.getAppMetrics().map(({ pid, type, memory }) => ({ pid, type, ...memory }));
    report.memory.push({ phase, at: Date.now(), freeSystemBytes: freemem(), processes,
      privateKiB: processes.every((p) => Number.isFinite(p.privateBytes)) ? processes.reduce((s, p) => s + p.privateBytes, 0) : null });
  };
  const polls = setInterval(memory, 250);
  const gpuFields = 'timestamp,memory.used,power.draw,temperature.gpu,clocks.current.graphics,clocks_event_reasons.sw_thermal_slowdown,clocks_event_reasons.hw_thermal_slowdown';
  const nvidia = spawn('nvidia-smi', ['--query-gpu=' + gpuFields, '--format=csv', '--loop-ms=1000'], { windowsHide: true });
  report.nvidiaCsv = '';
  nvidia.stdout.on('data', (data) => { report.nvidiaCsv += data.toString(); });
  nvidia.on('error', (error) => { report.nvidiaError = error.message; });
  nvidia.stderr.on('data', (data) => { report.nvidiaError = data.toString(); });
  try {
    const start = performance.now();
    await window.loadURL(gameUrl + '?measure-workers=' + options.workers);
    await waitFor('window.__GUWORLD__?.ui.mode === "title"');
    const titleMs = performance.now() - start;
    await waitFor('window.__GUWORLD_TIMING__?.jobs.length === 24');
    const allJobReturnsMs = performance.now() - start;
    const longTasksMs = await query('window.__GUWORLD_TIMING__.stopStartupObserver()');
    report.jobs = await query('Promise.all(window.__GUWORLD_TIMING__.jobs)');
    report.graphics = await query(`(() => {
      const g = window.__GUWORLD__, r = g.world.renderer, gl = r.getContext();
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      return {
        gpu: gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER),
        cpuThreads: navigator.hardwareConcurrency, seed: g.engine.seed,
        css: [innerWidth, innerHeight], draw: [gl.drawingBufferWidth, gl.drawingBufferHeight],
        internal: [g.world.composer.readBuffer.width, g.world.composer.readBuffer.height],
        dpr: devicePixelRatio, pixelRatio: r.getPixelRatio(), samples: g.world.composer.readBuffer.samples,
        ao: g.world.gtaoPass.enabled, shadow: r.shadowMap.enabled,
      };
    })()`);
    const worldJobs = report.jobs.filter((job) => job.payload.kind !== 'chartField');
    report.startup = { titleMs, allJobReturnsMs, longTasksMs,
      worldJobWindowMs: Math.max(...worldJobs.map((job) => job.received)) - Math.min(...worldJobs.map((job) => job.dispatched)),
      maxPending: Math.max(...worldJobs.map((job) => job.pending)),
      queueAndTransferMs: distribution(worldJobs.map((job) => job.queueAndTransferMs)),
      computeMs: distribution(worldJobs.map((job) => job.computeMs)),
      replyMs: distribution(worldJobs.map((job) => job.replyMs)),
      privatePeakKiB: Math.max(...report.memory.map((sample) => sample.privateKiB ?? 0)) || null,
    };
    if ([report.graphics.css, report.graphics.draw, report.graphics.internal].some(([w, h]) => w !== 1920 || h !== 1080) || report.graphics.dpr !== 1) {
      throw new Error('Window, drawing buffer, render target or DPR differs from 1080p / 1x');
    }
    for (const route of options.routes) {
      phase = route + '-warmup';
      const setup = await query('(' + stage.toString() + ')(' + JSON.stringify(route) + ')');
      await sleep(options.warmup * 1000);
      phase = route;
      const beganAt = Date.now();
      const sample = await query('(' + drive.toString() + ')(' + (options.seconds * 1000) + ')');
      const summary = summarize(route, sample);
      const samples = report.memory.filter((sample) => sample.phase === route);
      summary.privatePeakKiB = Math.max(...samples.map((s) => s.privateKiB ?? 0)) || null;
      report.routes.push({ setup, beganAt, endedAt: Date.now(), summary, ...sample });
      if (sample.actions.resourceSamples.some((s) => !s.visible)) report.errors.push('Window hidden while sampling ' + route);
      if (sample.actions.resourceSamples.some((s) => s.mode !== 'playing')) report.errors.push('Game not in play during ' + route);
      if (route === 'academy' && !['moon', 'jade'].every((name) => sample.actions.successfulCasts.some((cast) => cast.ability === name))) {
        report.errors.push('Both spells must activate during academy sampling');
      }
      if (summary.durationMs < options.seconds * 1000) report.errors.push('Short sample in ' + route);
      await save();
      console.log(route, summary.callbackFps.toFixed(1), 'callbacks/s, main P95', summary.mainThreadMs.p95, 'GPU P95', summary.gpuMs?.p95 ?? 'NOT RUN');
    }
  } catch (error) {
    report.errors.push(error.stack);
  } finally {
    clearInterval(polls);
    nvidia.kill();
    await save();
  }
  if (report.errors.length) console.error(report.errors);
  app.exit(report.errors.length ? 1 : 0);
};
