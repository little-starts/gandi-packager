import {readFileSync, writeFileSync, mkdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import path from 'node:path';

const source = process.argv.filter(arg => arg !== '--')[2];
if (!source) throw new Error('Usage: pnpm runtime:install /path/to/built/gandi3');
const manifest = JSON.parse(readFileSync(path.join(source, 'manifest.json'), 'utf8'));
if (manifest.schemaVersion !== 1 || manifest.id !== 'gandi3' || !Array.isArray(manifest.files)) throw new Error('Expected a Gandi 3 runtime manifest.');
const output = path.resolve('public/runtimes/gandi3');
const files = manifest.files.map(file => {
  if (!file.path || file.path.includes('\\') || file.path.includes(':') || file.path.startsWith('/') || file.path.split('/').some(part => !part || part === '.' || part === '..')) throw new Error('Unsafe runtime path.');
  const data = readFileSync(path.join(source, file.path));
  if (createHash('sha256').update(data).digest('hex') !== file.sha256) throw new Error(`Runtime checksum mismatch: ${file.path}`);
  return {path: path.join(output, file.path), data};
});
if (!manifest.files.some(file => file.path === manifest.entry)) throw new Error('Runtime entry is missing.');
for (const file of files) {mkdirSync(path.dirname(file.path), {recursive: true}); writeFileSync(file.path, file.data);}
writeFileSync(path.join(output, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log(`Installed Gandi 3 ${manifest.version}; distribution status: ${manifest.distribution}.`);
