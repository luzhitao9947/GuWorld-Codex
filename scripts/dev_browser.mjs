// scripts/dev_browser.mjs
// Long-lived real-Chrome harness for iterative visual work on the production `dist/` build.
//
//   node scripts/dev_browser.mjs serve                 (keep running in the background)
//   node scripts/dev_browser.mjs eval <file.js|expr>   evaluate in the page, print JSON result
//   node scripts/dev_browser.mjs shot <name> [waitMs] [x,y,w,h]   -> .scratch/dev_<name>.png
//   node scripts/dev_browser.mjs reload                reload the page (after a rebuild), wait for the title
//   node scripts/dev_browser.mjs stop
//
// 1920x1080 metrics. Set GUWORLD_CHROME_PATH and GUWORLD_ANGLE when needed; the recorded
// WebGL renderer identifies software rendering, which is not a hardware performance result.
// Everything evaluated is the real running game; nothing is mocked.

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const SCRATCH = path.join(ROOT, '.scratch');
fs.mkdirSync(SCRATCH, { recursive: true });

const CHROME_CANDIDATES = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/usr/bin/google-chrome',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
];
const CHROME = process.env.GUWORLD_CHROME_PATH ?? process.env.CHROME_PATH ?? CHROME_CANDIDATES.find((p) => fs.existsSync(p));
const ANGLE = process.env.GUWORLD_ANGLE ?? (process.platform === 'win32' ? 'd3d11' : null);
const NO_SANDBOX = process.env.GUWORLD_NO_SANDBOX === undefined
  ? process.platform === 'linux' && process.getuid?.() === 0
  : process.env.GUWORLD_NO_SANDBOX === '1';
const LOAD_TIMEOUT = Number(process.env.GUWORLD_LOAD_TIMEOUT_MS ?? 40000);
const PREVIEW_PORT = 4179;
const CDP_PORT = 9239;
const CTRL_PORT = 9240;
const ART_STUDIO = process.env.GUWORLD_ART_STUDIO === '1';
const PAGE_URL = `http://127.0.0.1:${PREVIEW_PORT}/${ART_STUDIO ? 'art-studio.html' : ''}`;
const CTRL = `http://127.0.0.1:${CTRL_PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForHttp(url, timeoutMs = 15000, checkProcess = () => {}) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    checkProcess();
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(2000) });
      if (res.ok) return true;
    } catch {
      // retry
    }
    await sleep(250);
  }
  checkProcess();
  throw new Error(`Timed out waiting for ${url}`);
}

async function readBody(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  return Buffer.concat(chunks).toString('utf8');
}

function sendJson(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

// ------------------------------------------------------------------ daemon

class Cdp {
  constructor(ws) {
    this.ws = ws;
    this.seq = 1;
    this.pending = new Map();
    this.errors = [];
    ws.addEventListener('close', () => {
      for (const { reject } of this.pending.values()) reject(new Error('Chrome debugging connection closed.'));
      this.pending.clear();
    });
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data.toString());
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      } else if (msg.method === 'Runtime.exceptionThrown') {
        const d = msg.params?.exceptionDetails ?? {};
        this.errors.push(d.exception?.description ?? d.text ?? 'unknown exception');
      } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
        this.errors.push((msg.params.args ?? []).map((a) => a.value ?? a.description ?? '').join(' '));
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

async function serve() {
  if (!CHROME || !fs.existsSync(CHROME)) throw new Error('No Chrome/Edge binary found. Set GUWORLD_CHROME_PATH to its executable.');
  if (!Number.isFinite(LOAD_TIMEOUT) || LOAD_TIMEOUT <= 0) throw new Error('GUWORLD_LOAD_TIMEOUT_MS must be positive.');
  if (process.env.GUWORLD_NO_SANDBOX !== undefined && !['0','1'].includes(process.env.GUWORLD_NO_SANDBOX)) throw new Error('GUWORLD_NO_SANDBOX must be 0 or 1.');
  const userDataDir = fs.mkdtempSync(path.join(SCRATCH, 'guworld-dev-'));
  const preview = spawn(process.execPath, [path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js'), 'preview', '--host', '127.0.0.1', '--port', String(PREVIEW_PORT), '--strictPort'], {
    cwd: ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let chrome = null;
  let cdp = null;
  let server = null;
  let closing = false;
  let childFailure = null;
  const failProcess = (error) => {
    if (closing || childFailure) return;
    childFailure = error;
    if (server?.listening) {
      console.error(error);
      cleanup().finally(() => { process.exitCode = 1; });
    }
  };
  const monitor = (name, child) => {
    let diagnostic = '';
    const remember = (data) => { diagnostic = (diagnostic + data.toString()).slice(-6000); };
    child.stdout?.on('data', remember);
    child.stderr?.on('data', remember);
    child.once('error', (error) => {
      failProcess(new Error(`${name} failed to start: ${error.message}\n${diagnostic}`));
    });
    child.once('close', (code, signal) => {
      failProcess(new Error(`${name} exited before shutdown (code=${code}, signal=${signal}).\n${diagnostic}`));
    });
  };
  monitor('Vite preview', preview);
  const checkProcess = () => { if (childFailure) throw childFailure; };

  const cleanup = async () => {
    if (closing) return;
    closing = true;
    server?.close();
    try {
      cdp?.ws.close();
    } catch {
      // already closed
    }
    // Only signal handles created by this invocation. Never pkill shared browsers/Node processes.
    if (chrome && chrome.exitCode === null && !chrome.killed) chrome.kill();
    if (preview.exitCode === null && !preview.killed) preview.kill();
    await sleep(300);
    fs.rmSync(userDataDir, { recursive: true, force: true });
  };
  const shutdown = async () => { await cleanup(); process.exit(0); };

  try {
  await waitForHttp(PAGE_URL, 15000, checkProcess);
  chrome = spawn(CHROME, [
    '--headless=new',
    '--remote-debugging-address=127.0.0.1',
    `--remote-debugging-port=${CDP_PORT}`,
    `--user-data-dir=${userDataDir}`,
    '--window-size=1920,1080',
    '--use-gl=angle',
    ...(ANGLE ? [`--use-angle=${ANGLE}`] : []),
    ...(ANGLE?.startsWith('swiftshader') ? ['--enable-unsafe-swiftshader'] : []),
    ...(NO_SANDBOX ? ['--no-sandbox', '--disable-dev-shm-usage'] : []),
    '--enable-webgl',
    '--ignore-gpu-blocklist',
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
    '--no-first-run',
    '--no-default-browser-check',
    'about:blank',
  ], { stdio: ['ignore', 'pipe', 'pipe'] });
  monitor('Chrome', chrome);
  await waitForHttp(`http://127.0.0.1:${CDP_PORT}/json/list`, 15000, checkProcess);
  const pages = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json();
  const target = pages.find((p) => p.type === 'page');
  if (!target) throw new Error('Chrome did not expose a page target.');
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    ws.addEventListener('open', res, { once: true });
    ws.addEventListener('error', rej, { once: true });
  });
  cdp = new Cdp(ws);
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });

  const load = async () => {
    await cdp.send('Page.navigate', { url: PAGE_URL });
    const t0 = Date.now();
    while (Date.now() - t0 < LOAD_TIMEOUT) {
      checkProcess();
      if (await cdp.eval(ART_STUDIO ? `window.__GUWORLD_ART__?.ready === true` : `window.__GUWORLD__?.ui?.mode === 'title'`)) {
        await sleep(800);
        return Date.now() - t0;
      }
      await sleep(250);
    }
    throw new Error(`Game did not reach title within ${LOAD_TIMEOUT} ms. ${cdp.errors.slice(-5).join('\n')}`);
  };
  const loadMs = await load();
  const gpu = await cdp.eval(`(() => {
    const gl=(window.__GUWORLD_ART__?.renderer ?? window.__GUWORLD__.world.renderer).getContext();
    const ext=gl.getExtension('WEBGL_debug_renderer_info');
    return {renderer:gl.getParameter(ext?ext.UNMASKED_RENDERER_WEBGL:gl.RENDERER),
      vendor:gl.getParameter(ext?ext.UNMASKED_VENDOR_WEBGL:gl.VENDOR),version:gl.getParameter(gl.VERSION)};
  })()`);
  const runtime = { time: new Date().toISOString(), platform: process.platform, executable: CHROME,
    angle: ANGLE, noSandbox: NO_SANDBOX, noSandboxOverride: process.env.GUWORLD_NO_SANDBOX ?? null,
    viewport: {width:1920,height:1080,deviceScaleFactor:1}, gpu,
    softwareRendering: /swiftshader|llvmpipe|softpipe|software/i.test(gpu.renderer),
    artStatus: 'NOT VERIFIED', scene: ART_STUDIO ? 'character-studio' : 'game' };
  fs.writeFileSync(path.join(SCRATCH, 'dev_browser_runtime.json'), JSON.stringify(runtime, null, 2));

  server = http.createServer(async (req, res) => {
      try {
        checkProcess();
        const url = new URL(req.url, CTRL);
        if (req.method === 'POST' && url.pathname === '/eval') {
          const body = await readBody(req);
          const before = cdp.errors.length;
          try {
            const value = await cdp.eval(body);
            sendJson(res, 200, { ok: true, value, newErrors: cdp.errors.slice(before) });
          } catch (err) {
            sendJson(res, 200, { ok: false, error: String(err.message ?? err), newErrors: cdp.errors.slice(before) });
          }
          return;
        }
        if (req.method === 'POST' && url.pathname === '/shot') {
          const opt = JSON.parse((await readBody(req)) || '{}');
          if (opt.wait) await sleep(opt.wait);
          const params = { format: 'png' };
          if (opt.clip) params.clip = { ...opt.clip, scale: opt.clip.scale ?? 1 };
          const { data } = await cdp.send('Page.captureScreenshot', params);
          const file = path.join(SCRATCH, `dev_${opt.name ?? 'shot'}.png`);
          fs.writeFileSync(file, Buffer.from(data, 'base64'));
          sendJson(res, 200, { ok: true, file });
          return;
        }
        if (req.method === 'POST' && url.pathname === '/reload') {
          // A fresh page starts with a clean error log, so `errors` only ever describes the current build
          cdp.errors.length = 0;
          sendJson(res, 200, { ok: true, loadMs: await load() });
          return;
        }
        if (req.method === 'POST' && url.pathname === '/errors') {
          sendJson(res, 200, { ok: true, count: cdp.errors.length, errors: cdp.errors.slice(-20) });
          return;
        }
        if (req.method === 'POST' && url.pathname === '/info') {
          sendJson(res, 200, {ok:true, ...runtime});
          return;
        }
        if (req.method === 'POST' && url.pathname === '/stop') {
          sendJson(res, 200, { ok: true });
          setTimeout(shutdown, 150);
          return;
        }
        sendJson(res, 404, { ok: false, error: 'unknown command' });
      } catch (err) {
        sendJson(res, 500, { ok: false, error: String(err.message ?? err) });
      }
    });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(CTRL_PORT, '127.0.0.1', () => {
      console.log(`dev browser ready: page load ${loadMs} ms, control port ${CTRL_PORT}`);
      console.log(JSON.stringify(runtime));
      resolve();
    });
  });
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
  } catch (error) {
    await cleanup();
    throw childFailure ?? error;
  }
}

// ------------------------------------------------------------------ client

async function client(argv) {
  const [cmd, ...rest] = argv;
  const call = async (route, body, headers = {}) => {
    const r = await fetch(`${CTRL}${route}`, { method: 'POST', body, headers });
    const result = await r.json();
    if (!r.ok || !result.ok) process.exitCode = 1;
    return result;
  };
  if (cmd === 'eval') {
    const arg = rest.join(' ');
    const code = fs.existsSync(arg) ? fs.readFileSync(arg, 'utf8') : arg;
    const out = await call('/eval', code, { 'content-type': 'text/plain; charset=utf-8' });
    console.log(JSON.stringify(out, null, 1));
    if (!out.ok) process.exitCode = 1;
    return;
  }
  if (cmd === 'shot') {
    const [name, wait, clip] = rest;
    const opt = { name, wait: wait ? Number(wait) : 0 };
    if (clip) {
      const [x, y, w, h, scale] = clip.split(',').map(Number);
      opt.clip = { x, y, width: w, height: h, scale: scale || 1 };
    }
    console.log(JSON.stringify(await call('/shot', JSON.stringify(opt))));
    return;
  }
  if (cmd === 'reload') {
    console.log(JSON.stringify(await call('/reload', '{}')));
    return;
  }
  if (cmd === 'errors') {
    console.log(JSON.stringify(await call('/errors', '{}'), null, 1));
    return;
  }
  if (cmd === 'info') {
    console.log(JSON.stringify(await call('/info', '{}'), null, 1));
    return;
  }
  if (cmd === 'stop') {
    console.log(JSON.stringify(await call('/stop', '{}')));
    return;
  }
  console.error('commands: serve | eval <file.js|expr> | shot <name> [waitMs] [x,y,w,h[,scale]] | reload | errors | info | stop');
  process.exitCode = 2;
}

if (process.argv[2] === 'serve') {
  serve().catch((err) => {
    console.error(err);
    process.exit(1);
  });
} else {
  client(process.argv.slice(2)).catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}
