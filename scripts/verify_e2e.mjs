// scripts/verify_e2e.mjs
// Real Chrome hardware-WebGL2 end-to-end visual capture, console-error audit, and performance profiler.
// Runs directly against the production `dist/` bundle served by `vite preview`. Zero synthetic/fake frames.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const HUMAN_PHYSICS = process.argv.includes('--human-physics');
const SHOT_DIR = path.join(ROOT, 'screenshots', HUMAN_PHYSICS ? 'human-physics' : '');
const REPORT_PATH = path.join(ROOT, '.scratch', HUMAN_PHYSICS ? 'human_physics_browser_report.json' : 'e2e_report.json');
fs.mkdirSync(SHOT_DIR, { recursive: true });
fs.mkdirSync(path.dirname(REPORT_PATH), { recursive: true });

const CHROME_CANDIDATES = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
];
const CHROME = CHROME_CANDIDATES.find((p) => fs.existsSync(p));
if (!CHROME) {
  console.error('No Chrome/Edge binary found.');
  process.exit(1);
}

const PREVIEW_PORT = 4177;
const CDP_PORT = 9237;
const URL = `http://127.0.0.1:${PREVIEW_PORT}/`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForHttp(url, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return true;
    } catch {
      // retry
    }
    await sleep(250);
  }
  throw new Error(`Timed out waiting for ${url}`);
}

class CdpClient {
  constructor(ws) {
    this.ws = ws;
    this.seq = 1;
    this.pending = new Map();
    this.consoleErrors = [];
    this.exceptions = [];
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data.toString());
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      } else if (msg.method === 'Runtime.exceptionThrown') {
        const d = msg.params.exceptionDetails;
        this.exceptions.push(d.exception?.description ?? d.text ?? 'unknown exception');
      } else if (msg.method === 'Runtime.consoleAPICalled') {
        const { type, args } = msg.params;
        const text = (args ?? []).map((a) => a.value ?? a.description ?? '').join(' ');
        if (type === 'error') this.consoleErrors.push(text);
      }
    });
  }

  send(method, params = {}) {
    const id = this.seq++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(`JS error: ${res.exceptionDetails.exception?.description ?? res.exceptionDetails.text}`);
    }
    return res.result?.value;
  }

  async screenshot(name) {
    const { data } = await this.send('Page.captureScreenshot', { format: 'png' });
    const out = path.join(SHOT_DIR, name);
    fs.writeFileSync(out, Buffer.from(data, 'base64'));
    return out;
  }
}

async function verifyHumanPhysicsLab(cdp) {
  const lab = 'window.__GUWORLD_HUMAN_PHYSICS__';
  const sample = () => cdp.eval(`${lab}.sample()`);
  const waitFor = async (expression, timeout = 5000) => {
    const started = performance.now();
    while (!(await cdp.eval(expression))) {
      assert.ok(performance.now() - started < timeout, `Browser did not reach ${expression}`);
      await sleep(12);
    }
  };
  const click = async (selector) => {
    const coordinate = await cdp.eval(`(() => {
      const rect = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
      return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
    })()`);
    await cdp.send('Input.dispatchMouseEvent', { ...coordinate, type: 'mousePressed', button: 'left', clickCount: 1 });
    await cdp.send('Input.dispatchMouseEvent', { ...coordinate, type: 'mouseReleased', button: 'left', clickCount: 1 });
  };
  const perform = (action) => click(`[data-physics-action="${action}"]`);
  const verifyReadoutTime = (frame) => cdp.eval('Number(document.querySelector("#pl-time").value)').then((time) => {
    assert.ok(Math.abs(time - frame.time) <= 0.0051, 'paused time differs from the physics sample');
  });

  await cdp.send('Page.navigate', { url: `${URL}?human-physics` });
  await waitFor(`Boolean(${lab})`, 30000);
  const initial = await sample();
  assert.equal(initial.time, 0);
  assert.equal(initial.groundForce, 0);
  await cdp.screenshot('01_release.png');

  await perform('drop');
  await waitFor(`${lab}.sample().time >= 0.16`);
  await perform('pause');
  const falling = await sample();
  assert.ok(falling.com.y < initial.com.y - 0.08);
  assert.ok(falling.speed > 1);
  await sleep(140);
  assert.equal((await sample()).time, falling.time, 'pause must halt physical time');
  await verifyReadoutTime(falling);
  await perform('pause');
  await waitFor(`${lab}.sample().time >= 0.48`);
  await perform('pause');
  const impact = await sample();
  assert.ok(impact.com.y < falling.com.y - 0.15);
  await verifyReadoutTime(impact);
  await cdp.screenshot('02_in_motion.png');

  await perform('pause');
  await waitFor(`${lab}.sample().time >= 4`);
  await perform('pause');
  const settled = await sample();
  assert.ok(settled.com.y < initial.com.y - 0.55);
  assert.ok(settled.speed < 0.1);
  assert.ok(Math.abs(settled.groundForce - 70 * 9.80665) < 50);
  await verifyReadoutTime(settled);
  await cdp.screenshot('03_settled.png');

  await perform('reset');
  await waitFor(`${lab}.sample().time === 0`);
  assert.deepEqual(await sample(), initial);
  await perform('push');
  await waitFor(`${lab}.sample().time >= 0.10`);
  const pushed = await sample();
  assert.ok(Math.abs(pushed.linearMomentum.z - 35) < 0.1);
  assert.ok(pushed.com.z - initial.com.z > 0.04);

  const gpu = await cdp.eval(`(() => {
    const gl = document.querySelector('canvas').getContext('webgl2');
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    return gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER);
  })()`);
  await click('.physics-lab__panel a');
  await waitFor(`window.__GUWORLD__?.ui.mode === 'title'`, 30000);
  assert.equal(await cdp.eval(`Boolean(${lab})`), false);
  assert.equal(await cdp.eval(`performance.getEntriesByType('resource').some((r) => r.name.includes('humanPhysicsLab'))`), false);
  await cdp.eval(`(() => {
    const g = window.__GUWORLD__;
    g.startQuickPlay('A');
    g.teleport(-16, -15, 0, 0.24, 6.4);
  })()`);
  const readPosition = () => cdp.eval('window.__GUWORLD__.engine.player.pos');
  const beforeWalk = await readPosition();
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', code: 'KeyW', key: 'w' });
  await sleep(550);
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', code: 'KeyW', key: 'w' });
  const afterWalk = await readPosition();
  const keyboardWalkM = Math.hypot(afterWalk.x - beforeWalk.x, afterWalk.z - beforeWalk.z);
  assert.ok(keyboardWalkM > 0.5, `Game keyboard movement only advanced ${keyboardWalkM} m`);

  const report = { timestamp: new Date().toISOString(), viewport: '1920x1080 @ 1x', gpu, initial, falling, impact, settled, pushed,
    gameTitleRestored: true, keyboardWalkM, consoleErrors: cdp.consoleErrors, exceptions: cdp.exceptions };
  fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2), 'utf-8');
  console.log(JSON.stringify(report, null, 2));
  assert.deepEqual(cdp.consoleErrors, []);
  assert.deepEqual(cdp.exceptions, []);
}

async function run() {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'guworld-chrome-'));

  // 1. Start vite preview on production dist/
  const preview = spawn('D:\\node.exe', [path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js'), 'preview', '--host', '127.0.0.1', '--port', String(PREVIEW_PORT), '--strictPort'], {
    cwd: ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let chrome = null;

  try {
    await waitForHttp(URL, 15000);

    // 2. Launch Chrome with hardware WebGL2 at 1920x1080
    chrome = spawn(CHROME, [
      '--headless=new',
      `--remote-debugging-port=${CDP_PORT}`,
      `--user-data-dir=${userDataDir}`,
      '--window-size=1920,1080',
      '--use-gl=angle',
      '--use-angle=d3d11',
      '--enable-webgl',
      '--ignore-gpu-blocklist',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--no-first-run',
      '--no-default-browser-check',
      'about:blank',
    ], { stdio: ['ignore', 'pipe', 'pipe'] });

    await waitForHttp(`http://127.0.0.1:${CDP_PORT}/json/list`, 15000);
    const pages = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json();
    const target = pages.find((p) => p.type === 'page');
    if (!target) throw new Error('No page target in Chrome');

    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((res, rej) => {
      ws.addEventListener('open', res, { once: true });
      ws.addEventListener('error', rej, { once: true });
    });

    const cdp = new CdpClient(ws);
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1920,
      height: 1080,
      deviceScaleFactor: 1,
      mobile: false,
    });

    if (HUMAN_PHYSICS) {
      await verifyHumanPhysicsLab(cdp);
      ws.close();
      return;
    }
    await cdp.send('Page.navigate', { url: URL });

    // Wait for world to finish loading all CC0 textures + HDRI + geometry -> ui.mode === 'title'
    const loadStart = Date.now();
    let ready = false;
    while (Date.now() - loadStart < 30000) {
      const mode = await cdp.eval(`window.__GUWORLD__?.ui?.mode ?? 'boot'`);
      if (mode === 'title') {
        ready = true;
        break;
      }
      await sleep(250);
    }
    if (!ready) throw new Error('World did not finish loading within 30s');
    const loadTimeMs = Date.now() - loadStart;
    await sleep(900);

    const gpuInfo = await cdp.eval(`(() => {
      const gl = window.__GUWORLD__.world.renderer.getContext();
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      return {
        renderer: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
        vendor: ext ? gl.getParameter(ext.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR),
        version: gl.getParameter(gl.VERSION),
      };
    })()`);

    const shots = [];
    const snap = async (file, label, waitMs = 950) => {
      await sleep(waitMs);
      const metrics = await cdp.eval(`window.__GUWORLD__.metrics()`);
      await cdp.screenshot(file);
      shots.push({ file, label, ...metrics });
      console.log(`[SHOT] ${file.padEnd(28)} ${String(metrics.fps).padStart(3)} FPS | ${String(metrics.frameMs).padStart(4)} ms | DC ${metrics.drawCalls} | tris ${metrics.triangles}`);
    };
    /** Poll the live runtime until an expression holds (used to shutter action shots on the exact animation frame). */
    const waitFor = async (expression, timeoutMs = 4000) => {
      const t0 = Date.now();
      while (Date.now() - t0 < timeoutMs) {
        if (await cdp.eval(expression)) return true;
        await sleep(8);
      }
      return false;
    };

    // 01. Title screen over live dusk Qingmao Mountain
    await snap('01_title_vista.png', '标题界面与黄昏古月寨实景', 1000);

    // Enter play + perform Awakening Ceremony + take Moonlight Gu + refine + vital
    await cdp.eval(`(() => {
      const g = window.__GUWORLD__;
      g.startQuickPlay('A');
      g.engine.clock.hour = 10.2;
      g.engine.weather.current = 'clear';
      g.engine.weather.cloud = 0.25;
      g.teleport(-16, -15, 0.06, 0.24, 6.4);
    })()`);
    await snap('02_guyue_plaza_day.png', '古月寨前广场与五层家主阁（日间）', 1200);

    // 03. Bamboo sea & arched stone bridge over stream, in clear afternoon light
    await cdp.eval(`(() => {
      const g = window.__GUWORLD__;
      g.engine.clock.hour = 16.2;
      g.engine.weather.current = 'clear';
      g.engine.weather.intensity = 0.2;
      g.teleport(76, -12, -0.9, 0.2, 6.6);
    })()`);
    await snap('03_bamboo_sea_stream.png', '风动竹海、溪流与溪上石桥', 1200);

    // 04. Gu Yue Village at night with glowing lanterns & lattice windows
    await cdp.eval(`(() => {
      const g = window.__GUWORLD__;
      g.engine.clock.hour = 21.5;
      g.engine.weather.current = 'clear';
      g.engine.weather.cloud = 0.15;
      g.teleport(-16, -12, 0.08, 0.24, 6.8);
    })()`);
    await snap('04_guyue_night_lanterns.png', '古月寨夜景（灯笼与窗纸暖光）', 1300);

    // 05. Spirit Spring at noon: the sun's shaft falls through the skylight onto the pool (walkway vantage)
    await cdp.eval(`(() => {
      const g = window.__GUWORLD__;
      g.engine.clock.hour = 12.6;
      g.engine.weather.current = 'clear';
      g.engine.weather.cloud = 0.08;
      g.teleport(-16, 32.6, Math.PI, 0.2, 5.2);
    })()`);
    await snap('05_spirit_spring.png', '正午天窗光柱下的灵泉与元石晶簇', 1100);

    // 06. Real-time Moon Blade combat at the Academy courtyard (clear unobstructed courtyard view)
    await cdp.eval(`(() => {
      const g = window.__GUWORLD__;
      g.engine.clock.hour = 14.5;
      g.engine.weather.current = 'clear';
      // Complete ceremony, receive Moonlight Gu, refine to 100%, set as vital, summon straw puppets
      g.teleport(-16, -20, 0, 0.24, 6.0);
      g.act.holdCeremony(g.engine);
      g.teleport(-39, -31, 0, 0.24, 6.0);
      const r = g.act.takeStarterGu(g.engine, 'moonlight_gu');
      const inst = g.engine.gu.get(r.instanceId);
      if (inst) {
        inst.refinedProgress = 100;
        g.act.setVitalGu(g.engine, inst.instanceId);
      }
      // Also spawn a Liquor Worm into aperture for the upcoming Aperture 3D view
      const lw = g.engine.gu.spawn('liquor_worm', 'player', 'aperture', '测试展示');
      if (lw) lw.refinedProgress = 100;
      g.act.startTraining(g.engine);
      // Stand in open courtyard south-west of the 3 straw puppets (-36,-29), (-32,-32), (-34,-37)
      g.teleport(-40, -25, -0.78, 0.28, 6.2);
      // Activate White Boar Gu (complete its windup+recovery cleanly), then launch Moon Blade so BOTH
      // the spectral Pale Boar Phantom AND the curved azure Moon Blade + Ribbon Wake are live on screen!
      const wb = g.engine.gu.spawn('white_boar_gu', 'player', 'aperture', '展示');
      if (wb) {
        wb.refinedProgress = 100;
        g.engine.combat.tryActivate('player', wb.instanceId, -36, -29);
        for (let k = 0; k < 18; k++) g.engine.tickRealtime(0.05);
      }
      g.fireMoonBlade();
    })()`);
    // Shutter on the exact frame the sword-finger flick lands: hand-following qi trail + moon blade leaving the hand
    await waitFor(`(() => { const f = window.__GUWORLD__.engine.playerFighter; return Boolean(f && f.state === 'active'); })()`, 4000);
    await snap('06_moonblade_combat.png', '学堂实时月刃流光拖尾与草傀靶', 70);

    // 07. 3D Aperture Inner View panel
    await cdp.eval(`window.__GUWORLD__.openPanel('aperture')`);
    await snap('07_aperture_3d_view.png', '空窍 3D 内视面板（真元海与活蛊）', 900);

    // 08. 3D Gu Codex — Moonlight Gu macro turntable
    await cdp.eval(`window.__GUWORLD__.setCodexGu('moonlight_gu')`);
    await snap('08_gu_codex_moonlight.png', '蛊虫图鉴 3D 微距展示（月光蛊）', 800);

    // 09. 3D Gu Codex — Liquor Worm macro turntable
    await cdp.eval(`window.__GUWORLD__.setCodexGu('liquor_worm')`);
    await snap('09_gu_codex_liquor.png', '蛊虫图鉴 3D 微距展示（酒虫）', 800);

    // 10. Refinement panel (transparent chance breakdown)
    await cdp.eval(`window.__GUWORLD__.openPanel('refinement')`);
    await snap('10_refinement_panel.png', '透明成算炼蛊台面板', 600);

    // 11. Qingmao Mountain Map panel
    await cdp.eval(`window.__GUWORLD__.openPanel('map')`);
    await snap('11_map_qingmao.png', '青茅山舆图面板', 600);

    // 11b. Capture Bai Waterfall & Inheritance Shrine BEFORE advancing to Day 16 (so the sealed poem stone door is intact!)
    await cdp.eval(`(() => {
      const g = window.__GUWORLD__;
      g.openPanel(null);
      g.engine.clock.hour = 9.5;
      g.engine.weather.current = 'mist';
      g.engine.weather.intensity = 0.42;
      // Stand on the dry western bank overlooking BOTH Bai Clan's lakeside stilt hall & the towering twin-veil waterfall
      g.teleport(114, -95, -0.52, 0.16, 7.6);
    })()`);
    await snap('13_bai_waterfall.png', '白家寨临瀑楼与后山双帘飞瀑', 1100);

    await cdp.eval(`(() => {
      const g = window.__GUWORLD__;
      g.engine.clock.hour = 17.2;
      g.engine.weather.current = 'clear';
      g.engine.weather.cloud = 0.28;
      g.teleport(157, 49, -1.25, 0.2, 6.2);
    })()`);
    await snap('14_inheritance_shrine.png', '竹海尽头花酒行者遗藏岩窟与题诗石门', 1100);

    // 12. Beast Tide Assault at Gu Yue Gate (Day 16 night — clear unobstructed view right through the torch-lit gate!)
    await cdp.eval(`(() => {
      const g = window.__GUWORLD__;
      const hoursNeeded = (16 - g.engine.clock.day) * 24 + (19.5 - g.engine.clock.hour);
      if (hoursNeeded > 0) g.engine.advanceHours(hoursNeeded);
      g.engine.weather.current = 'overcast';
      g.engine.weather.cloud = 0.65;
      g.teleport(-16, -6.5, Math.PI, 0.24, 6.4);
      g.engine.advanceHours(2.1);
      g.engine.tickRealtime(0.05);
    })()`);
    await snap('12_beast_tide_gate.png', '第十六日狼潮攻寨实景（火把、雷纹狼与三维电弧电狼王）', 1200);

    // Functional checks inside the live browser runtime
    const checks = await cdp.eval(`(() => {
      const g = window.__GUWORLD__;
      const audit = g.engine.auditAll();
      const saveOk = Boolean(localStorage.getItem('guworld_save_v1'));
      return {
        auditErrors: audit.length,
        auditSample: audit.slice(0, 3),
        savePresent: saveOk,
        wolfPhase: g.engine.wolves.phase,
        liveCombatants: g.engine.combat.combatants.size,
      };
    })()`);

    const report = {
      timestamp: new Date().toISOString(),
      url: URL,
      resolution: '1920x1080',
      gpu: gpuInfo,
      loadTimeMs,
      consoleErrors: cdp.consoleErrors,
      exceptions: cdp.exceptions,
      checks,
      shots,
    };
    fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2), 'utf-8');

    console.log('\n=== E2E SUMMARY ===');
    console.log('GPU:', gpuInfo.renderer);
    console.log('Load time:', loadTimeMs, 'ms');
    console.log('Console errors:', cdp.consoleErrors.length, '| Exceptions:', cdp.exceptions.length);
    console.log('Audit errors:', checks.auditErrors, '| Wolf phase:', checks.wolfPhase, '| Live combatants:', checks.liveCombatants);
    if (cdp.consoleErrors.length) console.log('Errors:', cdp.consoleErrors);
    if (cdp.exceptions.length) console.log('Exceptions:', cdp.exceptions);

    ws.close();
    if (cdp.consoleErrors.length > 0 || cdp.exceptions.length > 0 || checks.auditErrors > 0) {
      process.exitCode = 1;
    }
  } finally {
    if (chrome) chrome.kill();
    preview.kill();
    await sleep(300);
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
