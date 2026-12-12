import { spawn } from 'node:child_process';
import { mkdir, mkdtemp } from 'node:fs/promises';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const kind = process.argv[2];
if (kind !== 'baseline' && kind !== 'candidate') throw new Error('Usage: node scripts/capture_art_qa.mjs baseline|candidate [packaged exe]');
const base = path.join(root, 'ArtQA', kind);
await mkdir(base, { recursive: true });
const output = await mkdtemp(path.join(base, 'run-'));
const packaged = process.argv[3];
const executable = packaged ?? path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe');
const args = packaged ? ['--guworld-artqa'] : [root, '--guworld-artqa'];
console.log(`Art QA evidence: ${output}`);
const child = spawn(executable, args, { cwd: root, stdio: 'inherit', env: { ...process.env, GUWORLD_ART_QA_DIR: output } });
process.exitCode = await new Promise((resolve, reject) => {
  child.once('error', reject);
  child.once('exit', (code) => resolve(code ?? 1));
});
