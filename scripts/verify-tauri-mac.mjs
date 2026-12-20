import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {accessSync, constants, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {unzipSync} from 'fflate';
import {createPackager, createTauriTarget, sha256} from '../packages/core/dist/index.js';

const shell = readFileSync(new URL('../native/tauri/target/universal-apple-darwin/release/gandi-player', import.meta.url));
const target = createTauriTarget({architecture: 'universal', sha256: await sha256(shell), loadShell: async () => shell});
const data = new TextEncoder().encode('/* local bundle validation fixture */');
const files = [{path: 'runtime.js', sha256: await sha256(data)}];
const manifest = {schemaVersion: 1, id: 'gandi3', version: 'fixture', entry: 'runtime.js', capabilities: [], distribution: 'verified', notices: 'Fixture', files};
const api = createPackager({runtimes: [{id: manifest.id, load: async () => ({manifest, files: [{...files[0], data}]})}], targets: [target]});
const input = new TextEncoder().encode(JSON.stringify({targets: [{isStage: true}]}));
const prepared = await api.prepare(await api.inspect(input), {player: {title: 'Tauri Test'}});
const result = await api.export(prepared, target.id);
const cwd = mkdtempSync(path.join(tmpdir(), 'gandi-macos-'));
const run = (cmd, ...args) => execFileSync(cmd, args, {cwd, stdio: 'inherit'});
try {
  writeFileSync(path.join(cwd, 'test.zip'), result.data);
  run('ditto', '-x', '-k', 'test.zip', '.');
  const app = 'Tauri Test.app', contents = path.join(cwd, app, 'Contents');
  const binary = path.join(contents, 'MacOS/gandi-player');
  accessSync(binary, constants.X_OK);
  assert.deepEqual(readFileSync(binary), shell);
  run('plutil', '-lint', path.join(contents, 'Info.plist'));
  const site = unzipSync(readFileSync(path.join(contents, 'Resources/game.zip')));
  assert.ok(site['game.html'] && site['index.html'] && site['runtime.js']);
  run('codesign', '--force', '--sign', '-', app);
  run('codesign', '--verify', '--strict', '--all-architectures', app);
} finally {
  rmSync(cwd, {recursive: true, force: true});
}
