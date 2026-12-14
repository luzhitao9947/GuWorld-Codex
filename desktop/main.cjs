const { app, BrowserWindow, Menu, protocol, session } = require('electron');
const { mkdtempSync } = require('node:fs');
const { readFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');

const scheme = 'guworld';
const host = 'game';
const gameUrl = `${scheme}://${host}/`;
const assets = path.resolve(__dirname, '../dist');
const verify = app.commandLine.hasSwitch('guworld-smoke');
const artQa = app.commandLine.hasSwitch('guworld-artqa');
const artStudio = app.commandLine.hasSwitch('guworld-art-studio');
const inspectStudio = app.commandLine.hasSwitch('guworld-studio-qa');
const measureArt = app.commandLine.hasSwitch('guworld-measure');
const fixedViewport = artQa || inspectStudio || measureArt;
if (fixedViewport) app.commandLine.appendSwitch('force-device-scale-factor', '1');
const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.wasm': 'application/wasm',
};
const policy = [
  "default-src 'none'", "script-src 'self' 'wasm-unsafe-eval'", "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:", "font-src 'self'", "connect-src 'self' blob:", "worker-src 'self' blob:",
  "media-src 'self' blob:", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'",
].join('; ');

protocol.registerSchemesAsPrivileged([{ scheme, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } }]);
app.setName('GuWorld');
app.setAppUserModelId('game.guworld.niming');
if (verify || fixedViewport) app.setPath('userData', mkdtempSync(path.join(tmpdir(), 'guworld-test-')));

function isGameUrl(raw) {
  const target = new URL(raw);
  return target.protocol === `${scheme}:` && target.host === host && !target.username && !target.password;
}

async function serveGame(request) {
  if (request.method !== 'GET' || !isGameUrl(request.url)) return new Response(null, { status: 404 });
  let filename;
  try {
    filename = decodeURIComponent(new URL(request.url).pathname);
  } catch {
    return new Response(null, { status: 400 });
  }
  const relative = filename === '/' ? 'index.html' : filename.slice(1);
  if (!/^[a-z0-9_./-]+$/i.test(relative) || relative.split('/').some((segment) => segment === '..')) return new Response(null, { status: 404 });
  const file = path.resolve(assets, relative);
  if (!file.startsWith(assets + path.sep)) return new Response(null, { status: 404 });
  try {
    const content = await readFile(file);
    return new Response(content, { headers: { 'Content-Type': types[path.extname(file)] ?? 'application/octet-stream', 'Content-Security-Policy': policy, 'X-Content-Type-Options': 'nosniff' } });
  } catch (error) {
    return new Response(null, { status: error.code === 'ENOENT' || error.code === 'EISDIR' ? 404 : 500 });
  }
}

app.whenReady().then(async () => {
  Menu.setApplicationMenu(null);
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, respond) => respond(false));
  protocol.handle(scheme, serveGame);
  const window = new BrowserWindow({
    title: '蛊界：逆命', icon: path.join(__dirname, 'guworld.png'),
    width: fixedViewport ? 1920 : 1440, height: fixedViewport ? 1080 : 900,
    useContentSize: fixedViewport, frame: !fixedViewport, minWidth: 960, minHeight: 600, backgroundColor: '#101a19', show: false,
    webPreferences: { sandbox: true, nodeIntegration: false, contextIsolation: true },
  });
  window.once('ready-to-show', () => window.show());
  const contents = window.webContents;
  const keepLocal = (event) => { if (!isGameUrl(event.url)) event.preventDefault(); };
  contents.on('will-navigate', keepLocal);
  contents.on('will-redirect', keepLocal);
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && input.key === 'F11' && !input.isAutoRepeat) {
      event.preventDefault();
      window.setFullScreen(!window.isFullScreen());
    }
  });

  if (measureArt) return require('./measureArt.cjs').measure(window, app, assets, gameUrl);
  const smoke = verify ? require('./verify.cjs').run(window, app, gameUrl) : null;
  await window.loadURL((artStudio || inspectStudio) && !verify && !artQa ? `${gameUrl}art-studio.html` : gameUrl);
  if (inspectStudio) await require('./studioQa.cjs').capture(window, app, assets);
  if (smoke) await smoke;
  if (artQa) await require('./artQa.cjs').capture(window, app, assets);
}).catch((error) => {
  console.error(error);
  app.exit(1);
});

app.on('window-all-closed', () => app.quit());
