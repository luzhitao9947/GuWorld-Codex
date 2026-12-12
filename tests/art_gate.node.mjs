import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { inspectArtCapture } from '../scripts/verify_art_gate.mjs';

const scratch = path.resolve(import.meta.dirname, '../.scratch');
fs.mkdirSync(scratch, {recursive:true});
const hash = (value) => createHash('sha256').update(value).digest('hex');
// Tiny synthetic image used only for file-integrity tests, never game/art evidence.
const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jw1UAAAAASUVORK5CYII=', 'base64');

function fixture(t) {
  const root = fs.mkdtempSync(path.join(scratch, 'art-gate-test-'));
  t.after(() => fs.rmSync(root, {recursive:true,force:true}));
  const run = path.join(root, 'run');
  for (const directory of ['run','dist/assets','desktop']) fs.mkdirSync(path.join(root,directory), {recursive:true});
  fs.writeFileSync(path.join(root,'dist/index.html'), '<script src="assets/game.js"></script>');
  fs.writeFileSync(path.join(root,'dist/assets/game.js'), 'console.log("fixture")');
  fs.writeFileSync(path.join(root,'dist/assets/character.bin'), 'original model');
  fs.writeFileSync(path.join(root,'desktop/artQa.cjs'), 'fixture camera script');
  fs.writeFileSync(path.join(root,'ART_QUALITY_SPEC.md'), 'Fixture spec, no artistic judgement.');
  fs.writeFileSync(path.join(root,'ART_DEFECTS.json'), JSON.stringify({defects:[]}));
  const sequenceIds = ['A08','A09','A10','A15','A16','A17'];
  const scenes = Array.from({length:17}, (_, i) => {
    const id = `A${String(i+1).padStart(2,'0')}`;
    if (!sequenceIds.includes(id)) {
      fs.writeFileSync(path.join(run, `${id}.png`), image);
      return {id,file:`${id}.png`};
    }
    fs.mkdirSync(path.join(run,id));
    for (let j=0;j<3;j++) fs.writeFileSync(path.join(run,id,`${String(j).padStart(3,'0')}.jpg`),image);
    return {id,file:id,count:3,stepCount:4,setup:{x:0,z:0},end:{x:1,z:0},samples:[
      {projectiles:1,damageToPuppet:0,effects:['defense'],hp:100},
      {projectiles:0,damageToPuppet:10,effects:['defense'],hp:90},
      {projectiles:0,damageToPuppet:10,effects:[],hp:90},
    ]};
  });
  const assetSha256 = Object.fromEntries(['index.html','assets/game.js','assets/character.bin'].map((file) => [file,hash(fs.readFileSync(path.join(root,'dist',file)))]));
  const capture = {errors:[],scenes,indexSha256:assetSha256['index.html'],assetSha256,captureScriptSha256:hash('fixture camera script')};
  const save = () => fs.writeFileSync(path.join(run,'capture.json'),JSON.stringify(capture));
  save();
  return {root,run,capture,save,audit:()=>inspectArtCapture(root,run)};
}

test('intact technical evidence never approves artistic quality', (t) => {
  const result = fixture(t).audit();
  assert.equal(result.captureStatus,'TECHNICALLY VERIFIED');
  assert.equal(result.gate,'READY FOR ART REVIEW');
  assert.equal(result.artApproved,false);
});

test('an unclosed P0 defect blocks release even when capture succeeds', (t) => {
  const f = fixture(t);
  fs.writeFileSync(path.join(f.root,'ART_DEFECTS.json'),JSON.stringify({defects:[{id:'CHAR-01',severity:'P0',status:'PARTIAL'}]}));
  const result = f.audit();
  assert.equal(result.captureStatus,'TECHNICALLY VERIFIED');
  assert.equal(result.gate,'FAIL');
  assert.equal(result.blockers[0].id,'CHAR-01');
});

test('a model changed under the same index.html invalidates old evidence', (t) => {
  const f=fixture(t);
  fs.writeFileSync(path.join(f.root,'dist/assets/character.bin'),'different model');
  const result=f.audit();
  assert.equal(result.gate,'FAIL');
  assert.ok(result.errors.some((e)=>e.includes('Changed rendered asset: assets/character.bin')));
});

test('missing movement frames fail despite a successful capturedIds claim', (t) => {
  const f=fixture(t);
  f.capture.checks={capturedIds:17,moonShot:true,moonHit:true,jadeActive:true,jadeHit:true,jadeExpired:true};
  f.save();
  fs.rmSync(path.join(f.run,'A08','001.jpg'));
  assert.equal(f.audit().gate,'FAIL');
});

test('an incomplete hash inventory cannot authenticate the rendered assets', (t) => {
  const f=fixture(t);
  delete f.capture.assetSha256['assets/character.bin'];
  f.save();
  assert.ok(f.audit().errors.some((e)=>e.includes('inventory differs')));
});

test('a recorded attack without new target damage fails functional coverage', (t) => {
  const f=fixture(t);
  for (const sample of f.capture.scenes.find((s)=>s.id==='A15').samples) sample.damageToPuppet=10;
  f.save();
  assert.ok(f.audit().errors.some((e)=>e.includes('no new target damage')));
});
