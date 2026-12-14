import { spawn } from 'node:child_process';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const kind = process.argv[2];
if (kind !== 'baseline' && kind !== 'candidate') throw new Error('Usage: node scripts/capture_art_qa.mjs baseline|candidate [packaged exe]');
const base = path.join(root, 'ArtQA', kind);
await mkdir(base, { recursive: true });
const output = await mkdtemp(path.join(base, 'run-'));
const packaged = process.argv[3];
const executable = packaged ?? process.env.GUWORLD_ELECTRON_PATH ?? createRequire(import.meta.url)('electron');
const flag = process.argv.includes('--studio') ? '--guworld-studio-qa' : '--guworld-artqa';
const args = packaged ? [flag] : [root, flag];
console.log(`Art QA evidence: ${output}`);
const child = spawn(executable, args, { cwd: root, stdio: 'inherit', env: { ...process.env, GUWORLD_ART_QA_DIR: output } });
process.exitCode = await new Promise((resolve, reject) => {
  child.once('error', reject);
  child.once('exit', (code) => resolve(code ?? 1));
});
console.log('Capture exit status only reports technical capture checks. Run verify_art_gate.mjs on this evidence directory; visual approval is separate.');
