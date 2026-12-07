// Parse every app module without running it. `node --check file.js` treats
// .js as CommonJS unless package.json says "type": "module", so each file is
// fed to node --check --input-type=module on stdin.
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const jsDir = join(root, 'js');
const files = readdirSync(jsDir).filter((name) => name.endsWith('.js')).sort();

if (!files.length) {
  console.error('No .js files in js/');
  process.exit(1);
}

let failed = 0;
for (const name of files) {
  const abs = join(jsDir, name);
  const shown = relative(root, abs);
  const result = spawnSync(process.execPath, ['--check', '--input-type=module'], {
    input: readFileSync(abs),
    encoding: 'utf8',
  });
  if (result.status === 0) continue;
  failed++;
  const err = `${result.stderr || ''}${result.stdout || ''}`.replaceAll('[stdin]', shown).trim();
  console.error(err || `Syntax error in ${shown}`);
}

if (failed) {
  console.error(`Syntax check failed: ${failed} of ${files.length} modules in js/`);
  process.exit(1);
}

console.log(`Syntax check passed: ${files.length} modules in js/`);
