import {execFileSync} from 'node:child_process';
import {mkdirSync, mkdtempSync, realpathSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root = realpathSync(fileURLToPath(new URL('../', import.meta.url)));
const artifacts = path.join(root, 'artifacts');
const pnpm = process.env.npm_execpath;
if (!pnpm) throw new Error('Run through pnpm pack:core or pnpm pack:all');
const [scope, ...rest] = process.argv.slice(2);
if (rest.length || (scope && scope !== 'core')) throw new Error('Expected no argument, or core.');
mkdirSync(artifacts, {recursive: true});
if (realpathSync(artifacts) !== artifacts) throw new Error('Refusing redirected artifacts directory.');
const destination = mkdtempSync(path.join(artifacts, 'pack-'));

for (const name of scope === 'core' ? ['core'] : ['core', 'player', 'ui', 'gandi-runtime']) {
  execFileSync(process.execPath, [pnpm, '--dir', path.join('packages', name), 'pack', '--pack-destination', destination], {
    cwd: root,
    stdio: 'inherit',
  });
}
