// scripts/dev_browser.mjs
// Long-lived real-Chrome harness for iterative visual work on the production `dist/` build.
//
//   node scripts/dev_browser.mjs serve                 (keep running in the background)
//   node scripts/dev_browser.mjs eval <file.js|expr>   evaluate in the page, print JSON result
//   node scripts/dev_browser.mjs shot <name> [waitMs] [x,y,w,h]   -> .scratch/dev_<name>.png
//   node scripts/dev_browser.mjs reload                reload the page (after a rebuild), wait for the title
//   node scripts/dev_browser.mjs stop
//
// Same browser flags and 1920x1080 metrics as verify_e2e.mjs, so what is inspected here is what the
// acceptance run captures. Everything evaluated is the real running game; nothing is mocked.

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const SCRATCH = path.join(ROOT, '.scratch');
fs.mkdirSync(SCRATCH, { recursive: true });

const CHROME_CANDIDATES = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
];
const CHROME = CHROME_CANDIDATES.find((p) => fs.existsSync(p));
const PREVIEW_PORT = 4179;
const CDP_PORT = 9239;
const CTRL_PORT = 9240;
const PAGE_URL = `http://127.0.0.1:${PREVIEW_PORT}/`;
const CTRL = `http://127.0.0.1:${CTRL_PORT}`;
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
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data.toString());
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      } else if (msg.method === 'Runtime.exceptionThrown') {
        const d = msg.exceptionDetails ?? {};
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
  if (!CHROME) throw new Error('No Chrome/Edge binary found.');
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'guworld-dev-'));
  const preview = spawn('D:\\node.exe', [path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js'), 'preview', '--host', '127.0.0.1', '--port', String(PREVIEW_PORT), '--strictPort'], {
    cwd: ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let chrome = null;
  let cdp = null;

  const shutdown = async () => {
    try {
      cdp?.ws.close();
    } catch {
      // already closed
    }
    chrome?.kill();
    preview.kill();
    await sleep(300);
    fs.rmSync(userDataDir, { recursive: true, force: true });
    process.exit(0);
  };

  await waitForHttp(PAGE_URL, 15000);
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
  cdp = new Cdp(ws);
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });

  const load = async () => {
    await cdp.send('Page.navigate', { url: PAGE_URL });
    const t0 = Date.now();
    while (Date.now() - t0 < 40000) {
      if ((await cdp.eval(`window.__GUWORLD__?.ui?.mode ?? 'boot'`)) === 'title') break;
      await sleep(250);
    }
    await sleep(800);
    return Date.now() - t0;
  };
  const loadMs = await load();

  http
    .createServer(async (req, res) => {
      try {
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
        if (req.method === 'POST' && url.pathname === '/stop') {
          sendJson(res, 200, { ok: true });
          setTimeout(shutdown, 150);
          return;
        }
        sendJson(res, 404, { ok: false, error: 'unknown command' });
      } catch (err) {
        sendJson(res, 500, { ok: false, error: String(err.message ?? err) });
      }
    })
    .listen(CTRL_PORT, '127.0.0.1', () => {
      console.log(`dev browser ready: page load ${loadMs} ms, control port ${CTRL_PORT}`);
    });
}

// ------------------------------------------------------------------ client

async function client(argv) {
  const [cmd, ...rest] = argv;
  const call = async (route, body, headers = {}) => {
    const r = await fetch(`${CTRL}${route}`, { method: 'POST', body, headers });
    return r.json();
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
  if (cmd === 'stop') {
    console.log(JSON.stringify(await call('/stop', '{}')));
    return;
  }
  console.error('commands: serve | eval <file.js|expr> | shot <name> [waitMs] [x,y,w,h[,scale]] | reload | errors | stop');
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
