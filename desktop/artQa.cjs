const { createHash } = require('node:crypto');
const { mkdir, readFile, readdir, writeFile } = require('node:fs/promises');
const { cpus } = require('node:os');
const path = require('node:path');
const { setTimeout: sleep } = require('node:timers/promises');

async function hashAssets(root, directory = root, result = {}) {
  for (const entry of (await readdir(directory, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) await hashAssets(root, file, result);
    else if (entry.isFile()) result[path.relative(root, file).split(path.sep).join('/')] =
      createHash('sha256').update(await readFile(file)).digest('hex');
  }
  return result;
}

exports.hashAssets = hashAssets;
exports.capture = async function capture(window, app, assets) {
  const output = process.env.GUWORLD_ART_QA_DIR;
  if (!output || !path.isAbsolute(output)) throw new Error('GUWORLD_ART_QA_DIR must be absolute');
  await mkdir(output, { recursive: true });
  const wc = window.webContents;
  const read = (code) => wc.executeJavaScript(`(() => { const g = window.__GUWORLD__; ${code} })()`);
  const report = { time: new Date().toISOString(), electron: process.versions.electron,
    engine: 'Three.js/WebGL2', cpu: cpus()[0].model, packaged: app.isPackaged,
    indexSha256: createHash('sha256').update(await readFile(path.join(assets, 'index.html'))).digest('hex'),
    assetSha256: await hashAssets(assets),
    captureScriptSha256: createHash('sha256').update(await readFile(__filename)).digest('hex'),
    artStatus: 'NOT VERIFIED',
    motionStepHz: 60, sequenceCapture: 'fixed 4 steps between adjacent frames unless stated', scenes: [], errors: [] };
  wc.on('console-message', (event) => { if (event.level === 'error') report.errors.push(event.message); });
  const waitTitle = async () => {
    for (let i = 0; i < 240; i++) {
      if (await read(`return g?.ui.mode === 'title'`)) return;
      await sleep(125);
    }
    throw new Error('Game title did not load');
  };
  const reset = `g.hold(true); g.startQuickPlay('A'); g.setMove(0,0); g.engine.clock.hour=15; g.engine.weather.current='clear'; g.engine.weather.cloud=0.18; g.engine.weather.intensity=0;`;
  const subject = `g.teleport(-16,-15,0,0.25,6.3); g.engine.player.facing=0; g.engine.playerFighter.facing=0; g.step(1/60,20);`;
  const stage = (x, y, z, look, fov = 39) => `{
    const p=g.engine.player.pos, h=g.heightAt(p.x,p.z), c=g.world.camera;
    c.fov=${fov}; c.position.set(p.x+${x},h+${y},p.z+${z}); c.lookAt(p.x,h+${look},p.z);
    c.updateMatrixWorld(); c.updateProjectionMatrix(); g.world.composer.render();
  }`;
  const position = `const p=g.engine.player.pos,c=g.world.camera; return { x:p.x,z:p.z, hour:g.engine.clock.hour, weather:g.engine.weather.current,
    camera:c.position.toArray(), rotation:c.quaternion.toArray(), fov:c.fov, dpr:devicePixelRatio, graphics:g.metrics() }`;
  const image = async (file, jpg = false) => {
    await sleep(30);
    const shot = await wc.capturePage();
    if (shot.isEmpty()) throw new Error(`Empty capture ${file}`);
    report.resolution = shot.getSize();
    await writeFile(path.join(output, file), jpg ? shot.toJPEG(94) : shot.toPNG());
    if (file.startsWith('A04-fangyuan-')) {
      const pixels = shot.toBitmap();
      const { width, height } = report.resolution;
      let min = 255;
      let max = 0;
      for (let y = Math.floor(height * 0.28); y < height * 0.70; y += 10) {
        for (let x = Math.floor(width * 0.34); x < width * 0.66; x += 10) {
          const i = (y * width + x) * 4;
          const luminance = 0.0722 * pixels[i] + 0.7152 * pixels[i + 1] + 0.2126 * pixels[i + 2];
          min = Math.min(min, luminance);
          max = Math.max(max, luminance);
        }
      }
      if (max < 28 || max - min < 12) throw new Error(`Camera produced a nearly uniform dark scene in ${file}`);
    }
  };
  const still = async (id, area, title, code, file = `${id}.png`) => {
    await read(code);
    const setup = await read(position);
    await image(file);
    report.scenes.push({ id, area, title, setup, file });
  };
  const sequence = async (id, area, title, setup, count, before = () => '', stepCount = 4, folder = id, camera = '') => {
    await read(setup);
    const initial = await read(position);
    await mkdir(path.join(output, folder), { recursive: true });
    const samples = [];
    for (let i = 0; i < count; i++) {
      samples.push(await read(`${before(i)} g.step(1/60,${stepCount}); ${camera} const f=g.engine.playerFighter; return {
        camera:g.world.camera.position.toArray(),rotation:g.world.camera.quaternion.toArray(),fov:g.world.camera.fov,
        x:f?.x, z:f?.z, state:f?.state, hp:f?.hp,
        action:f?.pending?.label??(['active','recovery'].includes(f?.state)?f?.lastActionLabel:null), projectiles:g.engine.combat.projectiles.length,
        effects:f?.effects?.map(e=>e.kind), damageToPuppet:g.engine.combat.get('puppet_1')?.damageTaken??0 };`));
      await image(`${folder}/${String(i).padStart(3, '0')}.jpg`, true);
    }
    report.scenes.push({ id, area, title, setup: initial, file: folder, count, stepCount, samples, end: await read(position) });
  };
  try {
    await waitTitle();
    report.viewport = await read('const gl=g.world.renderer.getContext(); return {width: gl.drawingBufferWidth, height: gl.drawingBufferHeight, dpr: devicePixelRatio};');
    if (report.viewport.width !== 1920 || report.viewport.height !== 1080 || report.viewport.dpr !== 1) throw new Error('Unexpected QA viewport');
    report.gpu = await read(`const gl=g.world.renderer.getContext(), ext=gl.getExtension('WEBGL_debug_renderer_info'); return gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER);`);
    await still('A01', '古月寨前广场', '人物正面全身', reset + subject + stage(0,1.5,3.25,0.95));
    await still('A02', '古月寨前广场', '人物侧面全身', stage(3.25,1.5,0,0.95));
    await still('A03', '古月寨前广场', '人物背面全身', stage(0,1.5,-3.25,0.95));
    await still('A04', '古月寨前广场', '面部正面近景', stage(0,1.70,0.76,1.67,35));
    await still('A04', '古月寨前广场', '面部侧面近景', stage(0.75,1.70,0.19,1.67,35), 'A04-profile.png');
    await still('A05', '古月寨前广场', '皮肤与头发近景', stage(0.45,1.87,0.68,1.73,37));
    await still('A06', '古月寨前广场', '服装装备近景', stage(0.55,1.49,2.03,1.2,37));
    await still('A07', '古月寨前广场', '第三人称游戏机位', subject);
    await still('A01', '古月寨前广场', '基线世界机位对照', stage(0,1.5,3.25,0.95).replace('g.heightAt', 'g.terrainHeightAt'), 'A01-fixed.png');
    await still('A02', '古月寨前广场', '基线世界机位对照', stage(3.25,1.5,0,0.95).replace('g.heightAt', 'g.terrainHeightAt'), 'A02-fixed.png');
    await still('A04', '古月寨前广场', '玩家夜景', 'g.engine.clock.hour=21.5;g.step(1/60,24);' + stage(0,1.70,0.76,1.67,35), 'A04-player-night.png');
    await still('A04', '古月寨前广场', '玩家夜景补帧', 'g.step(1/60,28);' + stage(0,1.70,0.76,1.67,35), 'A04-player-night-later.png');
    await sequence('A08', '古月学堂空地', '行走、冲刺、停步', `${reset}g.teleport(-38,-23,0.11,0.24,5.7);`, 29, (i) => {
      if(i===0) return 'g.setMove(0,-1);';
      if(i===12) return `window.dispatchEvent(new KeyboardEvent('keydown',{code:'ShiftLeft'}));`;
      return i===24 ? `g.setMove(0,0); window.dispatchEvent(new KeyboardEvent('keyup',{code:'ShiftLeft'}));` : '';
    });
    await sequence('A09', '古月学堂空地', '转向、停步、后撤闪避', `${reset}g.teleport(-38,-23,0.11,0.24,5.7);`, 21, (i) => ({ 0:'g.setMove(0,-1);', 6:'g.setMove(1,0);', 12:'g.setMove(0,0);', 14:`g.engine.combat.tryDodge('player',0,1);` }[i] ?? ''));
    await sequence('A10', '古月学堂空地', '普通攻击全程', `${reset}g.teleport(-38,-23,0.8,0.2,4.2); g.engine.combat.tryMelee('player');`, 15);
    await still('A11', '古月寨', '山寨全景', `${reset}g.teleport(-16,-4,0.43,0.54,15);g.step(1/60,16);`);
    await still('A12', '古月学堂', '建筑支撑与学堂街道', `${reset}g.teleport(-39,-29,-0.28,0.24,6.0);g.step(1/60,16);`);
    await still('A13', '青茅山溪桥', '竹林地表与溪桥', `${reset}g.teleport(76,-12,-0.9,0.2,6.6);g.step(1/60,16);`);
    await still('A14', '蛊虫图鉴', '月光蛊实体', `g.setCodexGu('moonlight_gu');g.step(1/60,25);`);
    await still('A14', '蛊虫图鉴', '玉皮蛊实体', `g.setCodexGu('jade_skin_gu');g.step(1/60,25);`, 'A14-jade.png');
    const awakened = `${reset}g.teleport(-16,-20); if(!g.act.holdCeremony(g.engine).ok) throw Error('Ceremony failed');g.teleport(-39,-31);`;
    await sequence('A15', '古月学堂', '月光蛊准备、释放、飞行、命中、消散', `${awakened}
      const r=g.act.takeStarterGu(g.engine,'moonlight_gu');const gu=g.engine.gu.get(r.instanceId);gu.refinedProgress=100;
      g.act.setVitalGu(g.engine,gu.instanceId);g.act.startTraining(g.engine);g.teleport(-38,-23,-0.33,0.22,6.4);
      const target=g.engine.combat.get('puppet_1');const cast=g.engine.combat.tryActivate('player',gu.instanceId,target.x,target.z); if(!cast.ok)throw Error(cast.reason);`, 24);
    await sequence('A16', '古月学堂', '玉皮蛊生效、受击与失效', `${awakened}
      const gu=g.engine.gu.spawn('jade_skin_gu','player','storage','ART QA');gu.refinedProgress=100;
      g.teleport(-38,-23,1.36,0.22,5.5);const p=g.engine.player.pos;
      const cast=g.engine.combat.tryActivate('player',gu.instanceId,p.x,p.z-1);if(!cast.ok)throw Error(cast.reason);`, 234, (i) => i === 9
      ? `g.engine.combat.applyDamage(g.engine.playerFighter,24,'physical',null,0,1);` : '', 8);
    await sequence('A17', '空窍卷宗', '空窍真元和蛊虫状态', `g.openPanel('aperture');`, 13);
    await read(reset + 'g.hold(false);');
    await sleep(350);
    for (const [light, hour] of [['day', 15], ['night', 21.5]]) {
      await sequence('A15', '古月学堂', '月刃侧向诊断 ' + light, `${awakened}
        const r=g.act.takeStarterGu(g.engine,'moonlight_gu');const gu=g.engine.gu.get(r.instanceId);gu.refinedProgress=100;
        g.act.setVitalGu(g.engine,gu.instanceId);g.act.startTraining(g.engine);g.teleport(-38,-23,-0.33,0.22,6.4);
        const target=g.engine.combat.get('puppet_1');g.engine.clock.hour=${hour};
        const cast=g.engine.combat.tryActivate('player',gu.instanceId,target.x,target.z);if(!cast.ok)throw Error(cast.reason);`,
        22, () => '', 3, 'moon-' + light, `{
          const c=g.world.camera,h=g.heightAt(-38,-23);c.fov=46;c.position.set(-31.5,h+2.08,-24);
          c.lookAt(-37,h+1.12,-26.0);c.updateMatrixWorld();c.updateProjectionMatrix();g.world.composer.render();
        }`);
      await sequence('A16', '古月学堂', '玉皮近景 ' + light, `${awakened}
        const gu=g.engine.gu.spawn('jade_skin_gu','player','storage','ART QA');gu.refinedProgress=100;
        g.teleport(-38,-23,1.36,0.22,5.5);const p=g.engine.player.pos;g.engine.clock.hour=${hour};
        const cast=g.engine.combat.tryActivate('player',gu.instanceId,p.x,p.z-1);if(!cast.ok)throw Error(cast.reason);`,
        24, i => i === 14 ? "g.engine.combat.applyDamage(g.engine.playerFighter,24,'physical',null,0,1);" : '',
        2, 'jade-' + light, stage(0.7,1.67,-1.52,1.4,40));
    }
    await read(reset + 'g.hold(false);');
    await sleep(350);
    await sequence('A10', '古月学堂', '受击及倒地', reset + 'g.teleport(-38,-23,1.29,0.22,4.5);g.step(1/60,12);', 35,
      i => i === 3 ? "g.engine.combat.applyDamage(g.engine.playerFighter,32,'physical',null,0,1);" :
        i === 16 ? "g.engine.combat.applyDamage(g.engine.playerFighter,200,'true',null,0,1);" : '', 4, 'fall');
    if (process.env.GUWORLD_ART_QA_GOLDEN === '1') {
      // Closing the modal reconfigures the renderer pixel ratio on the live loop. Let the resize finish
      // before staging a frozen camera, otherwise it can clear the only rendered frame.
      await read(reset + `g.hold(false);`);
      await sleep(350);
      const fang = `{const a=g.engine.character('fangyuan');
        a.pos.x=-16;a.pos.z=-15;a.facing=0;const f=g.engine.combat.get('fangyuan');
        if(f){f.x=a.pos.x;f.z=a.pos.z;f.facing=0;}
        g.teleport(-12,-15);g.step(1/60,24);
        const {x,z}=a.pos,h=g.heightAt(x,z),c=g.world.camera;
        c.fov=38;c.position.set(x+0.32,h+1.59,z+1.23);c.lookAt(x,h+1.49,z);
        c.updateMatrixWorld();c.updateProjectionMatrix();g.world.composer.render();}`;
      await still('A04', '古月寨前广场', '古月方源昼间补充近景', `g.hold(true);` + fang, 'A04-fangyuan-day.png');
      await still('A04', '古月寨前广场', '古月方源夜间补充近景', `g.engine.clock.hour=21.5;` + fang, 'A04-fangyuan-night.png');
    }
  } catch (error) {
    report.errors.push(error.stack);
  }
  const moon = report.scenes.find((scene) => scene.id === 'A15');
  const jade = report.scenes.find((scene) => scene.id === 'A16');
  report.checks = {
    capturedIds: [...new Set(report.scenes.map((scene) => scene.id))].length,
    moonShot: Boolean(moon?.samples.some((sample) => sample.projectiles > 0)),
    moonHit: Boolean(moon?.samples.some((sample) => sample.damageToPuppet > 0)),
    jadeActive: Boolean(jade?.samples.some((sample) => sample.effects?.includes('defense'))),
    jadeHit: Boolean(jade?.samples.some((sample) => sample.hp < jade.samples[0].hp && sample.effects?.includes('defense'))),
    jadeExpired: Boolean(jade?.samples.at(-1) && !jade.samples.at(-1).effects?.includes('defense')),
  };
  if (JSON.stringify(report.assetSha256) !== JSON.stringify(await hashAssets(assets))) report.errors.push('Rendered assets changed during capture.');
  const passed = !report.errors.length && report.checks.capturedIds === 17 && Object.values(report.checks).every(Boolean);
  report.captureStatus = passed ? 'TECHNICALLY VERIFIED' : 'FAIL';
  await writeFile(path.join(output, 'capture.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({ output, errors: report.errors, checks: report.checks }));
  app.exit(passed ? 0 : 1);
};
