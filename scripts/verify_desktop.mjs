import { spawn } from 'node:child_process';
import { mkdtemp, readFile } from 'node:fs/promises';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const executable = process.argv[2] ?? path.join(root, 'release', 'win-unpacked', 'GuWorld.exe');
const output = await mkdtemp(path.join(root, '.scratch', 'desktop-'));
console.log(`Desktop evidence: ${output}`);
const child = spawn(executable, ['--guworld-smoke'], {
  cwd: root,
  stdio: 'inherit',
  env: { ...process.env, GUWORLD_DESKTOP_REPORT_DIR: output },
});
const status = await new Promise((resolve, reject) => {
  child.once('error', reject);
  child.once('exit', resolve);
});
const report = await readFile(path.join(output, 'desktop_report.json'), 'utf8');
console.log(report);
process.exitCode = status === 0 && JSON.parse(report).pass ? 0 : 1;
