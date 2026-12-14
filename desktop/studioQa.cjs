const { mkdir, writeFile, readFile } = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { setTimeout: sleep } = require('node:timers/promises');
const assert = require('node:assert/strict');

exports.capture = async function capture(window, app, assets) {
  const output = process.env.GUWORLD_ART_QA_DIR;
  assert.ok(output && path.isAbsolute(output));
  await mkdir(output, { recursive: true });
  const wc = window.webContents;
  const read = (body) => wc.executeJavaScript(`(async () => { const s = window.__GUWORLD_ART__; ${body} })()`);
  const sha = (data) => createHash('sha256').update(data).digest('hex');
  const report = { time: new Date().toISOString(), packaged: app.isPackaged, electron: process.versions.electron,
    assets: await require('./artQa.cjs').hashAssets(assets), script: sha(await readFile(__filename)), frames: [], exports: {}, errors: [] };
  wc.on('console-message', (event) => { if (event.level === 'error') report.errors.push(event.message); });
  const snap = async (id, view, name = view) => {
    const setup = await read(`s.view('${view}');return {camera:s.camera.position.toArray(),rotation:s.camera.quaternion.toArray(),fov:s.camera.fov}`);
    const file = id + '/' + name + '.png';
    const data = await read("return s.renderer.domElement.toDataURL('image/png').split(',')[1]");
    const raw = Buffer.from(data, 'base64');
    await writeFile(path.join(output, file), raw);
    report.frames.push({ file, ...setup, sha256:sha(raw) });
  };
  try {
    for (let i = 0; i < 400 && !await read('return !!s?.ready'); i++) await sleep(50);
    report.setup = await read(`
      const gl = s.renderer.getContext(), ext = gl.getExtension('WEBGL_debug_renderer_info');
      return { gpu: gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER),
        width:gl.drawingBufferWidth,height:gl.drawingBufferHeight,dpr:devicePixelRatio,
        lights:s.scene.children.filter(o=>o.isLight).map(o=>({type:o.type,color:o.color.getHexString(),position:o.position.toArray(),intensity:o.intensity})),
        environmentIntensity:s.scene.environmentIntensity, exposure:s.renderer.toneMappingExposure };
    `);
    assert.equal(report.setup.width, 1920);
    assert.equal(report.setup.height, 1080);
    for (const id of ['player', 'fangyuan']) {
      await mkdir(path.join(output, id), {recursive:true});
      await read(`s.select('${id}')`);
      for (const view of ['front','threeQuarterLeft','profileLeft','threeQuarter','profile','body','bodySide','bodyBack']) await snap(id, view);
      if (await read("return typeof s.step === 'function'")) {
        for (let frame = 0; frame < 24; frame++) {
          await read('s.step(1/30)');
          await snap(id, 'front', 'blink_' + String(frame).padStart(2,'0'));
        }
      }
      if (process.env.GUWORLD_ART_QA_EXPORT !== '1') continue;
      const {base64, notes} = await read('return await s.exportGLB()');
      const file = path.join(output, id, id + '.glb');
      await writeFile(file, Buffer.from(base64, 'base64'));
      const bytes = await readFile(file);
      const result = await read(`return await s.importGLB('${bytes.toString('base64')}')`);
      assert.ok(result.skinnedMeshes > 0 && result.joints > 10 && result.animations.length === 9);
      assert.ok(result.materials.some(name => name.includes('YoungAsianMale')));
      assert.ok(result.materials.some(name => name.includes('GuWorld_Iris')));
      assert.ok(result.materials.some(name => name.includes('GuWorld_Skin_Normal') && name.includes('GuWorld_Skin_Roughness')));
      assert.ok(result.expressions.includes('blink') && result.expressions.includes('compression'));
      report.exports[id] = { ...result, sha256:sha(bytes), notes, samples:[] };
      await snap(id, 'front', 'reimport');
      for (const clip of result.animations) {
        for (const t of [0.12, 0.32, 0.48, 0.84, 1.02]) {
          const sample = await read(`return s.sampleLoadedClip('${clip}',${t})`);
          assert.ok(sample.bonePositions.length && sample.bonePositions.flat().every(Number.isFinite));
          report.exports[id].samples.push({ name:clip, t, joints:sample.bonePositions.length, poseSha256:sha(JSON.stringify(sample)) });
          if (t === 0.48) await snap(id, 'body', 'reimport_' + clip);
          if (clip === 'idle' && t === 1.02) await snap(id, 'front', 'reimport_blink');
        }
        assert.ok(new Set(report.exports[id].samples.filter(sample => sample.name === clip).map(s => s.poseSha256)).size > 1);
        if (['fall','reaction','dodge','run'].includes(clip)) {
          const count = clip === 'fall' ? 21 : 15;
          for (let frame = 0; frame < count; frame++) {
            const t = frame / 15;
            await read(`s.sampleLoadedClip('${clip}',${t})`);
            await snap(id, clip === 'reaction' ? 'body' : 'motionSide', 'motion_' + clip + '_' + String(frame).padStart(2,'0'));
            report.frames.at(-1).clipTimeSeconds = t;
          }
        }
      }
    }
    if (process.env.GUWORLD_ART_QA_EXPORT === '1') {
      await mkdir(path.join(output,'gu'),{recursive:true});
      for (const id of ['moonlight_gu', 'jade_skin_gu']) {
        const result = await read(`return await s.exportGuGLB('${id}')`);
        const bytes = Buffer.from(result.base64,'base64');
        const file = path.join(output, 'gu', id + '.glb');
        await writeFile(file, bytes);
        const reread = (await readFile(file)).toString('base64');
        const check = await read(`return await s.importGLB('${reread}')`);
        assert.ok(check.meshes > 0);
        report.exports[id] = { ...check, sha256:sha(bytes) };
      }
    }
  } catch (err) {
    report.errors.push(err.stack);
  }
  await writeFile(path.join(output, 'studio.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ output, setup:report.setup, count:report.frames.length, errors:report.errors }));
  app.exit(report.errors.length ? 1 : 0);
};
