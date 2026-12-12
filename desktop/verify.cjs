const assert = require('node:assert/strict');
const { mkdir, writeFile } = require('node:fs/promises');
const path = require('node:path');
const { setTimeout: sleep } = require('node:timers/promises');

exports.run = async function run(window, app, gameUrl) {
  const output = process.env.GUWORLD_DESKTOP_REPORT_DIR;
  assert.ok(output && path.isAbsolute(output), 'Set GUWORLD_DESKTOP_REPORT_DIR before running the desktop smoke test');
  const contents = window.webContents;
  const errors = [];
  contents.on('console-message', (event) => {
    if (event.level === 'error') errors.push(event.message);
  });
  contents.on('render-process-gone', (_event, details) => errors.push(details.reason));
  const report = { packaged: app.isPackaged, versions: { electron: process.versions.electron, chromium: process.versions.chrome }, errors };
  const read = (expression) => contents.executeJavaScript(expression);
  const wait = async (expression, timeout = 30000) => {
    const deadline = performance.now() + timeout;
    while (performance.now() < deadline) {
      const value = await read(expression).catch(() => false);
      if (value) return value;
      await sleep(25);
    }
    throw new Error(`Page did not reach ${expression}`);
  };
  const click = async (selector) => {
    const coords = await read(`(() => {
      const element = document.querySelector(${JSON.stringify(selector)});
      const rect = element.getBoundingClientRect();
      return { x: Math.round(rect.x + rect.width / 2), y: Math.round(rect.y + rect.height / 2) };
    })()`);
    window.focus();
    contents.sendInputEvent({ type: 'mouseDown', ...coords, button: 'left', clickCount: 1 });
    contents.sendInputEvent({ type: 'mouseUp', ...coords, button: 'left', clickCount: 1 });
  };
  const shot = async (file) => {
    await sleep(150);
    const image = await contents.capturePage();
    assert.ok(!image.isEmpty());
    await writeFile(path.join(output, file), image.toPNG());
  };

  await mkdir(output, { recursive: true });
  try {
    await wait('window.__GUWORLD__?.ui.mode === "title"');
    assert.equal(contents.getURL(), gameUrl);
    report.gpu = await read(`(() => {
      const gl = window.__GUWORLD__.world.renderer.getContext();
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      return gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER);
    })()`);
    report.hardware = app.getGPUFeatureStatus();
    await shot('01_title.png');
    await click('a[href="?human-physics"]');
    const lab = 'window.__GUWORLD_HUMAN_PHYSICS__';
    await wait(`Boolean(${lab})`);
    await click('[data-physics-action="drop"]');
    await wait(`${lab}.sample().time >= 0.48`);
    await click('[data-physics-action="pause"]');
    const falling = await read(`${lab}.sample()`);
    assert.ok(falling.com.y < 1.10);
    await sleep(120);
    assert.equal((await read(`${lab}.sample()`)).time, falling.time);
    await shot('02_human_physics.png');
    await click('.physics-lab__panel a');
    await wait('window.__GUWORLD__?.ui.mode === "title"');
    assert.equal(contents.getURL(), gameUrl);
    assert.equal(await read('performance.getEntriesByType("resource").some((r) => r.name.includes("humanPhysicsLab"))'), false);
    await click('[data-act="to-create"]');
    await wait('window.__GUWORLD__.ui.mode === "create"');
    await read(`(() => {
      const g = window.__GUWORLD__;
      g.startQuickPlay('A');
      g.engine.clock.hour = 10.3;
      g.engine.weather.current = 'clear';
      g.teleport(-16, -15, 0, 0.24, 6.4);
    })()`);
    await sleep(350);
    const before = await read('window.__GUWORLD__.engine.player.pos');
    contents.sendInputEvent({ type: 'keyDown', keyCode: 'W' });
    await sleep(550);
    contents.sendInputEvent({ type: 'keyUp', keyCode: 'W' });
    const after = await read('window.__GUWORLD__.engine.player.pos');
    report.walkedMetres = Math.hypot(after.x - before.x, after.z - before.z);
    assert.ok(report.walkedMetres > 0.5);

    await read(`(() => {
      const g = window.__GUWORLD__;
      g.engine.player.facing = 0;
      g.engine.playerFighter.facing = 0;
    })()`);
    await sleep(400);
    await read(`(() => {
      const g = window.__GUWORLD__;
      const { x, z } = g.engine.player.pos;
      const y = g.heightAt(x, z);
      g.hold(true);
      const camera = g.world.camera;
      camera.fov = 38;
      camera.position.set(x + 0.82, y + 1.48, z + 2.95);
      camera.lookAt(x, y + 0.96, z);
      camera.updateMatrixWorld();
      camera.updateProjectionMatrix();
      g.world.composer.render();
    })()`);
    await shot('03_gumaster.png');

    report.projectiles = await read(`(() => {
      const g = window.__GUWORLD__;
      g.teleport(-16, -20);
      g.act.holdCeremony(g.engine);
      g.teleport(-39, -31);
      const starter = g.act.takeStarterGu(g.engine, 'moonlight_gu');
      const gu = g.engine.gu.get(starter.instanceId);
      if (!gu) throw new Error('Moonlight Gu unavailable');
      gu.refinedProgress = 100;
      g.act.setVitalGu(g.engine, gu.instanceId);
      g.teleport(-39, -29, -0.28, 0.24, 6.0);
      const { x, z } = g.engine.player.pos;
      const fired = g.engine.combat.tryActivate('player', gu.instanceId, x + 10, z - 10);
      if (!fired.ok) throw new Error(fired.reason);
      for (let i = 0; i < 45 && !g.engine.combat.projectiles.length; i++) g.step(1 / 60, 1);
      g.step(1 / 60, 4);
      const p = g.engine.combat.projectiles[0];
      if (p) {
        const y = g.heightAt(p.x, p.z);
        const camera = g.world.camera;
        camera.fov = 46;
        camera.position.set(p.x + 0.4, y + 1.9, p.z + 5.4);
        camera.lookAt((x + p.x) / 2, y + 1.15, (z + p.z) / 2);
        camera.updateMatrixWorld();
        camera.updateProjectionMatrix();
        g.world.composer.render();
      }
      return g.engine.combat.projectiles.length;
    })()`);
    assert.equal(report.projectiles, 1);
    await shot('04_moonblade.png');

    report.saveWritten = await read('Boolean(localStorage.getItem("guworld_save_v1"))');
    assert.ok(report.saveWritten);
    await contents.loadURL(gameUrl);
    await wait('window.__GUWORLD__?.ui.mode === "title" && Boolean(document.querySelector(\'[data-act="continue"]\'))');
    await click('[data-act="continue"]');
    await wait('window.__GUWORLD__?.ui.mode === "playing"');
    report.saveLoaded = await read('window.__GUWORLD__.engine.player.name');
    assert.equal(report.saveLoaded, '古月墨');
    assert.deepEqual(errors, []);
    report.pass = true;
  } catch (error) {
    report.pass = false;
    report.error = error.stack;
    const image = await contents.capturePage().catch(() => null);
    if (image && !image.isEmpty()) await writeFile(path.join(output, 'failure.png'), image.toPNG());
  }
  report.timestamp = new Date().toISOString();
  await writeFile(path.join(output, 'desktop_report.json'), JSON.stringify(report, null, 2) + '\n');
  app.exit(report.pass ? 0 : 1);
};
