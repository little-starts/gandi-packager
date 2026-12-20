import assert from 'node:assert/strict';
import {execFileSync, spawnSync} from 'node:child_process';
import {accessSync, constants, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createPackager, createTauriTarget, sha256} from '../packages/core/dist/index.js';

assert.equal(process.platform, 'linux');
const architecture = process.arch;
const triple = {x64: 'x86_64', arm64: 'aarch64'}[architecture];
assert.ok(triple);
const shell = readFileSync(new URL(`../native/tauri/target/${triple}-unknown-linux-gnu/release/gandi-player`, import.meta.url));
const target = createTauriTarget({platform: 'linux', architecture, sha256: await sha256(shell), loadShell: async () => shell});
// The fixture only signals success after the guest receives the embedded SB3.
const data = new TextEncoder().encode(`
  window.__blockProjectBytes.then(bytes => {
    if (bytes.length && window !== top && !window.blockDesktop)
      parent.postMessage('linux-fixture-loaded', '*');
  });`);
const files = [{path: 'runtime.js', sha256: await sha256(data)}];
const manifest = {schemaVersion: 1, id: 'gandi3', version: 'fixture', entry: 'runtime.js', capabilities: [], distribution: 'verified', notices: 'Fixture', files};
const api = createPackager({runtimes: [{id: manifest.id, load: async () => ({manifest, files: [{...files[0], data}]})}], targets: [target]});
const input = new TextEncoder().encode(JSON.stringify({targets: [{isStage: true}]}));
const prepared = await api.prepare(await api.inspect(input), {player: {title: 'Linux Test'}, inject: {scripts: [`
  addEventListener('message', async event => {
    if (event.data === 'linux-fixture-loaded' && event.source === document.querySelector('iframe.host-game')?.contentWindow) {
      const state = await window.blockDesktop.appState();
      if (state.capabilities.close) await window.blockDesktop.appControl('app.close', null);
    }
  });`]}});
const result = await api.export(prepared, target.id);
const cwd = mkdtempSync(path.join(tmpdir(), 'gandi-linux-'));
try {
  writeFileSync(path.join(cwd, 'test.zip'), result.data);
  execFileSync('unzip', ['-q', 'test.zip'], {cwd});
  const binary = path.join(cwd, `Linux Test-linux-${architecture}`);
  accessSync(binary, constants.X_OK);
  const bytes = readFileSync(binary);
  assert.ok(bytes.subarray(0, shell.length).equals(shell));
  assert.equal(bytes.subarray(-32, -24).toString(), 'GANDIPKG');
  const child = spawnSync(binary, [], {cwd: tmpdir(), timeout: 60000, killSignal: 'SIGKILL', stdio: 'inherit'});
  if (child.error) throw child.error;
  assert.equal(child.status, 0);
} finally {
  rmSync(cwd, {recursive: true, force: true});
}
