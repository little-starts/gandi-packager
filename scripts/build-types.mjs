import {execFileSync} from 'node:child_process';
import {copyFileSync, mkdirSync, readdirSync, readFileSync, statSync} from 'node:fs';
import {createRequire} from 'node:module';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const require = createRequire(import.meta.url);
const tsc = require.resolve('typescript/bin/tsc');

for (const pkg of ['core', 'player', 'ui']) {
  const project = path.join(root, 'packages', pkg, 'tsconfig.types.json');
  execFileSync(process.execPath, [tsc, '-p', project], {cwd: root, stdio: 'inherit'});
  const dist = path.join(root, 'packages', pkg, 'dist');
  const walk = dir => {
    for (const name of readdirSync(dir)) {
      const full = path.join(dir, name);
      if (statSync(full).isDirectory()) {
        walk(full);
        continue;
      }
      if (!name.endsWith('.d.ts')) continue;
      const content = readFileSync(full, 'utf8');
      if (/\?raw['"]/.test(content) || /['"]\.\.\/\.\.\//.test(content)) {
        throw new Error(`Declaration file ${path.relative(root, full)} contains non-portable Vite or cross-package import.`);
      }
    }
  };
  walk(dist);
}
