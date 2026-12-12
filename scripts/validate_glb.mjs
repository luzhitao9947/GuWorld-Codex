import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import validator from 'gltf-validator';

const files = process.argv.slice(2);
if (!files.length) throw new Error('Usage: node scripts/validate_glb.mjs <asset.glb> [...]');
let failed = false;
for (const file of files) {
  const bytes = fs.readFileSync(file);
  const report = await validator.validateBytes(new Uint8Array(bytes), { uri: path.basename(file), maxIssues: 1000 });
  report.sourceSha256 = createHash('sha256').update(bytes).digest('hex');
  report.artApproved = false;
  fs.writeFileSync(`${file}.validation.json`, JSON.stringify(report, null, 2) + '\n');
  console.log(`${path.basename(file)}: ${report.issues.numErrors} errors, ${report.issues.numWarnings} warnings; art approval is separate`);
  failed ||= report.issues.numErrors > 0;
}
process.exitCode = failed ? 1 : 0;
