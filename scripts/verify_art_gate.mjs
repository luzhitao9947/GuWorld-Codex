// Evidence integrity and release blockers, not an automated judgement of artistic quality.
// Usage: node scripts/verify_art_gate.mjs ArtQA/candidate/run-... [rendered-assets-dir]
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');
const REQUIRED_IDS = Array.from({ length: 17 }, (_, i) => `A${String(i + 1).padStart(2, '0')}`);
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const assetFiles = (root, directory = root) => fs.readdirSync(directory, { withFileTypes:true }).flatMap((entry) => {
  const file = path.join(directory, entry.name);
  return entry.isDirectory() ? assetFiles(root, file) : entry.isFile() ? [path.relative(root, file).split(path.sep).join('/')] : [];
});

export function inspectArtCapture(root, runDirectory, assetsDirectory = path.join(root, 'dist')) {
  const run = path.resolve(runDirectory);
  const errors = [];
  const evidence = [];
  const report = JSON.parse(fs.readFileSync(path.join(run, 'capture.json'), 'utf8'));
  const defects = JSON.parse(fs.readFileSync(path.join(root, 'ART_DEFECTS.json'), 'utf8'));
  const requireCondition = (ok, message) => { if (!ok) errors.push(message); };
  requireCondition(Array.isArray(report.errors) && report.errors.length === 0, 'Capture contains errors or has no error record.');
  const scenes = Array.isArray(report.scenes) ? report.scenes : [];
  for (const id of REQUIRED_IDS) requireCondition(scenes.some((s) => s.id === id), `Missing required scene ${id}.`);

  const checkFile = (relative) => {
    if (typeof relative !== 'string') { errors.push('Evidence file path is missing.'); return; }
    const absolute = path.resolve(run, relative);
    const local = path.relative(run, absolute);
    if (local.startsWith('..') || path.isAbsolute(local)) { errors.push(`Evidence escapes run directory: ${relative}`); return; }
    try {
      const data = fs.readFileSync(absolute);
      const png = data.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
      const jpeg = data[0] === 255 && data[1] === 216 && data[2] === 255;
      requireCondition(data.length > 32 && (png || jpeg), `Invalid image evidence: ${relative}`);
      evidence.push({ file: relative, bytes: data.length, sha256: sha256(data) });
    } catch (error) { errors.push(`Unreadable evidence ${relative}: ${error.code ?? error.message}`); }
  };

  for (const scene of scenes) {
    if (scene.count !== undefined) {
      const validCount = Number.isInteger(scene.count) && scene.count > 1 && scene.count <= 10000;
      requireCondition(validCount, `Invalid frame count for ${scene.id}.`);
      requireCondition(Array.isArray(scene.samples) && scene.samples.length === scene.count, `Missing state samples for ${scene.id}.`);
      requireCondition(Number.isInteger(scene.stepCount) && scene.stepCount > 0, `Missing fixed timestep for ${scene.id}.`);
      if (validCount && typeof scene.file === 'string') {
        for (let i = 0; i < scene.count; i++) checkFile(path.join(scene.file, `${String(i).padStart(3, '0')}.jpg`));
      } else requireCondition(false, `Invalid sequence path for ${scene.id}.`);
    } else checkFile(scene.file);
  }
  for (const id of ['A08', 'A09', 'A10', 'A15', 'A16', 'A17']) {
    requireCondition(scenes.some((s) => s.id === id && s.count > 1), `${id} requires continuous frames, not one still.`);
  }

  const moon = scenes.find((s) => s.id === 'A15')?.samples ?? [];
  const jade = scenes.find((s) => s.id === 'A16')?.samples ?? [];
  requireCondition(moon.some((s) => s.projectiles > 0), 'Moonlight sequence has no live projectile.');
  requireCondition(moon.some((s) => s.damageToPuppet > (moon[0]?.damageToPuppet ?? 0)), 'Moonlight sequence has no new target damage.');
  requireCondition(jade.some((s) => s.effects?.includes('defense')), 'Jade sequence never activates defense.');
  requireCondition(jade.some((s) => s.effects?.includes('defense') && s.hp < jade[0]?.hp), 'Jade sequence has no damage while defense is active.');
  requireCondition(jade.length > 1 && Array.isArray(jade.at(-1).effects) && !jade.at(-1).effects.includes('defense'), 'Jade sequence does not show defense ending.');
  for (const id of ['A08', 'A09']) {
    const scene = scenes.find((s) => s.id === id);
    const moved = scene && Math.hypot(scene.end?.x - scene.setup?.x, scene.end?.z - scene.setup?.z);
    requireCondition(Number.isFinite(moved) && moved > 0.15, `${id} did not demonstrate actual movement.`);
  }

  let artifact = null;
  try {
    artifact = { indexSha256: sha256(fs.readFileSync(path.join(assetsDirectory, 'index.html'))) };
    requireCondition(report.indexSha256 === artifact.indexSha256, 'Capture belongs to a different or unidentifiable rendered build.');
    // A hash of index.html alone cannot bind copied models/textures, so never infer full provenance from it.
    if (!report.assetSha256 || typeof report.assetSha256 !== 'object' || !Object.keys(report.assetSha256).length) {
      errors.push('Capture has no model/texture/bundle hashes; full asset provenance is NOT VERIFIED.');
    } else {
      requireCondition(JSON.stringify(Object.keys(report.assetSha256).sort()) === JSON.stringify(assetFiles(assetsDirectory).sort()),
        'Captured asset inventory differs from the rendered build.');
      for (const [relative, expected] of Object.entries(report.assetSha256)) {
        const asset = path.resolve(assetsDirectory, relative);
        const local = path.relative(path.resolve(assetsDirectory), asset);
        requireCondition(!local.startsWith('..') && !path.isAbsolute(local), `Asset path escapes build: ${relative}`);
        if (!local.startsWith('..') && !path.isAbsolute(local)) {
          requireCondition(sha256(fs.readFileSync(asset)) === expected, `Changed rendered asset: ${relative}`);
        }
      }
    }
    requireCondition(report.captureScriptSha256 === sha256(fs.readFileSync(path.join(root, 'desktop', 'artQa.cjs'))),
      'Capture used a different or unidentified camera/sequence script.');
  } catch (error) { errors.push(`Cannot verify rendered build: ${error.code ?? error.message}`); }

  requireCondition(Array.isArray(defects.defects), 'Missing visual defect ledger.');
  const blockers = (defects.defects ?? []).filter((d) => ['P0','P1'].includes(d.severity)
    && !['READY FOR ART REVIEW','ART APPROVED'].includes(d.status)).map((d) => ({ id:d.id, severity:d.severity, status:d.status }));
  return {
    time: new Date().toISOString(), run,
    captureStatus: errors.length ? 'FAIL' : 'TECHNICALLY VERIFIED',
    gate: errors.length || blockers.length ? 'FAIL' : 'READY FOR ART REVIEW',
    artApproved: false,
    note: 'This gate verifies evidence and open blockers. It does not judge images or approve art.',
    errors, blockers, artifact, evidence,
    specSha256: sha256(fs.readFileSync(path.join(root, 'ART_QUALITY_SPEC.md'))),
    captureSha256: sha256(fs.readFileSync(path.join(run, 'capture.json'))),
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (!process.argv[2]) throw new Error('Usage: node scripts/verify_art_gate.mjs <capture-directory> [rendered-assets-dir]');
    const report = inspectArtCapture(ROOT, process.argv[2], process.argv[3]);
    const output = path.join(path.resolve(process.argv[2]), 'gate.json');
    fs.writeFileSync(output, JSON.stringify(report, null, 2) + '\n');
    console.log(JSON.stringify({ output, ...report, evidence: `${report.evidence.length} files hashed` }, null, 2));
    process.exitCode = report.gate === 'FAIL' ? 1 : 0;
  } catch (error) { console.error(`Art gate FAILED: ${error.message}`); process.exitCode = 1; }
}
