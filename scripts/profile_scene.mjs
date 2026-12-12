// scripts/profile_scene.mjs
// Real-Chrome hardware-WebGL2 performance profiler. Drives the production `dist/` build through representative
// vantage points and measures the true rAF frame rate while individual rendering features are toggled, so
// optimisation decisions rest on measured numbers rather than guesses. Nothing here is synthetic.

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const REPORT_PATH = path.join(ROOT, '.scratch', 'profile_report.json');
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

const PREVIEW_PORT = 4178;
const CDP_PORT = 9238;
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
    this.errors = [];
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data.toString());
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      } else if (msg.method === 'Runtime.exceptionThrown') {
        this.errors.push(msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text);
      } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
        this.errors.push(msg.params.args.map((a) => a.value ?? a.description ?? '').join(' '));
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
    const res = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (res.exceptionDetails) throw new Error(`JS error: ${res.exceptionDetails.exception?.description ?? res.exceptionDetails.text}`);
    return res.result?.value;
  }
}

const SCENES = [
  { id: 'plaza_day', label: '古月寨广场（日）', setup: `g.engine.clock.hour = 10.2; g.engine.weather.current = 'clear'; g.engine.weather.cloud = 0.25; g.teleport(-16, -15, 0.06, 0.24, 6.4);` },
  { id: 'bamboo_mist', label: '竹海溪流（晨雾）', setup: `g.engine.weather.current = 'mist'; g.engine.weather.intensity = 0.45; g.engine.clock.hour = 9.0; g.teleport(76, -12, -1.25, 0.22, 6.6);` },
  { id: 'night', label: '古月寨（夜）', setup: `g.engine.clock.hour = 21.5; g.engine.weather.current = 'clear'; g.engine.weather.cloud = 0.15; g.teleport(-16, -12, 0.08, 0.24, 6.8);` },
  { id: 'spring', label: '地下灵泉', setup: `g.engine.clock.hour = 17.8; g.teleport(-16, 30.8, Math.PI, 0.34, 5.8);` },
  { id: 'academy', label: '学堂庭院', setup: `g.engine.clock.hour = 14.5; g.engine.weather.current = 'clear'; g.teleport(-40, -25, -0.78, 0.28, 6.2);` },
];

/** Feature toggles applied to the live renderer; `revert` restores the shipping configuration. */
const VARIANTS = [
  { id: 'noGtao', label: 'GTAO off', on: `w.gtaoPass.enabled = false;`, off: `w.gtaoPass.enabled = true;` },
  { id: 'noShafts', label: 'light shafts off', on: `w.shaftsEnabled = false;`, off: `w.shaftsEnabled = true;` },
  { id: 'msaa0', label: 'MSAA off', on: `for (const rt of [w.composer.renderTarget1, w.composer.renderTarget2]) { rt.samples = 0; rt.dispose(); }`, off: `for (const rt of [w.composer.renderTarget1, w.composer.renderTarget2]) { rt.samples = 4; rt.dispose(); }` },
  { id: 'noShadow', label: 'shadow pass off', on: `w.renderer.shadowMap.enabled = false;`, off: `w.renderer.shadowMap.enabled = true;`, settle: 2200 },
  { id: 'noVeg', label: 'vegetation off', on: `w.veg.group.visible = false;`, off: `w.veg.group.visible = true;` },
  { id: 'noArch', label: 'architecture off', on: `w.arch.group.visible = false;`, off: `w.arch.group.visible = true;` },
  { id: 'noBloom', label: 'bloom off', on: `w.composer.passes[3].enabled = false;`, off: `w.composer.passes[3].enabled = true;` },
  { id: 'aoLow', label: 'AO at 0.6x', on: `w.gtaoPass.setSize(Math.round(innerWidth * 0.6), Math.round(innerHeight * 0.6));`, off: `w.onResize();` },
  { id: 'noPointLights', label: 'point lights off', on: `w.scene.traverse((o) => { if (o.userData.pooled) o.visible = false; });`, off: `w.scene.traverse((o) => { if (o.userData.pooled) o.visible = true; });`, settle: 2600 },
];

async function run() {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'guworld-profile-'));
  const preview = spawn('D:\\node.exe', [path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js'), 'preview', '--host', '127.0.0.1', '--port', String(PREVIEW_PORT), '--strictPort'], {
    cwd: ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let chrome = null;
  try {
    await waitForHttp(URL, 15000);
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
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((res, rej) => {
      ws.addEventListener('open', res, { once: true });
      ws.addEventListener('error', rej, { once: true });
    });
    const cdp = new CdpClient(ws);
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
    await cdp.send('Page.navigate', { url: URL });

    const t0 = Date.now();
    while (Date.now() - t0 < 30000) {
      if ((await cdp.eval(`window.__GUWORLD__?.ui?.mode ?? 'boot'`)) === 'title') break;
      await sleep(250);
    }
    await cdp.eval(`window.__GUWORLD__.startQuickPlay('A')`);
    await sleep(1500);

    const measure = (ms) => cdp.eval(
      `new Promise((res) => { let n = 0; const s = performance.now(); const tick = () => { n++; if (performance.now() - s < ${ms}) requestAnimationFrame(tick); else res(Math.round((n / ((performance.now() - s) / 1000)) * 10) / 10); }; requestAnimationFrame(tick); })`,
    );
    const stats = () => cdp.eval(`(() => { const m = window.__GUWORLD__.metrics(); let pl = 0; let dl = 0; window.__GUWORLD__.world.scene.traverse((o) => { if (o.isPointLight) pl++; if (o.isDirectionalLight) dl++; }); return { dc: m.drawCalls, tris: m.triangles, ms: m.frameMs, pointLights: pl, dirLights: dl }; })()`);

    const report = { timestamp: new Date().toISOString(), resolution: '1920x1080', scenes: [] };
    for (const scene of SCENES) {
      await cdp.eval(`(() => { const g = window.__GUWORLD__; ${scene.setup} })()`);
      await sleep(2200);
      const row = { id: scene.id, label: scene.label, baseline: await measure(2000), ...(await stats()), variants: {} };
      for (const v of VARIANTS) {
        await cdp.eval(`(() => { const w = window.__GUWORLD__.world; ${v.on} })()`);
        await sleep(v.settle ?? 900);
        row.variants[v.id] = { fps: await measure(1600), ...(await stats()) };
        await cdp.eval(`(() => { const w = window.__GUWORLD__.world; ${v.off} })()`);
        await sleep(700);
      }
      report.scenes.push(row);
      console.log(`\n[${row.label}] baseline ${row.baseline} FPS | DC ${row.dc} | tris ${row.tris} | cpu ${row.ms}ms | lights ${row.pointLights} point + ${row.dirLights} directional`);
      for (const v of VARIANTS) {
        const r = row.variants[v.id];
        console.log(`   ${v.label.padEnd(20)} ${String(r.fps).padStart(6)} FPS  (${(r.fps - row.baseline >= 0 ? '+' : '')}${(r.fps - row.baseline).toFixed(1)})  DC ${r.dc} | tris ${r.tris} | cpu ${r.ms}ms`);
      }
    }
    fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2), 'utf-8');
    console.log(`\nConsole errors/exceptions: ${cdp.errors.length}`);
    if (cdp.errors.length) console.log(cdp.errors.slice(0, 5));
    ws.close();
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
