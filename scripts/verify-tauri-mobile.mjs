import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync, writeFileSync, mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {unzipSync} from 'fflate';
import {createPackager, createTauriMobileTarget, sha256} from '../packages/core/dist/index.js';

const platform = process.argv[2], android = platform === 'android';
const shell = readFileSync(`native/tauri/target/${platform}/release/player.${android ? 'apk' : 'zip'}`);
const target = createTauriMobileTarget({platform, loadShell: async () => shell, sha256: await sha256(shell),
  integration:async()=>({bridge:{origins:[]},metadata:{probe:true},hostScript:'window.bridgeProbe=true'}),
  settings: {version: '2.3.4', versionCode: 123}, android: {packageName: 'org.example.fixture', orientation: 'portrait'},
  ios: {bundleIdentifier: 'org.example.fixture', orientation: 'landscape'}});
const data = new TextEncoder().encode('window.__blockProjectBytes.then(console.log)');
const files = [{path: 'runtime.js', sha256: await sha256(data)}];
const manifest = {schemaVersion: 1, id: 'gandi3', version: 'fixture', entry: 'runtime.js', capabilities: ['worker-bridge-v2'], distribution: 'verified', notices: 'Fixture', files};
const api = createPackager({runtimes: [{id: manifest.id, load: async () => ({manifest, files: [{...files[0], data}]})}], targets: [target]});
const prepared = await api.prepare(await api.inspect(new TextEncoder().encode('{"targets":[{"isStage":true}]}')),
  {player: {title: 'Mobile 测试'}, icon: readFileSync('native/tauri/icons/icon.png')});
const result = await api.export(prepared, target.id);
const bundle = unzipSync(result.data), root = android ? 'assets/' : 'Payload/Mobile.app/';
const site = unzipSync(bundle[root + 'game.zip']);
assert.ok(site['index.html'] && site['game.html'] && site['runtime.js']);
assert.deepEqual(JSON.parse(new TextDecoder().decode(bundle[root+'app.json'])).bridge,{origins:[]});
assert.equal(JSON.parse(new TextDecoder().decode(bundle[root + 'app.json'])).name, 'Mobile 测试');
const cwd = mkdtempSync(join(tmpdir(), 'tauri-mobile-'));
const run = (cmd, ...args) => execFileSync(cmd, args, {cwd, encoding: 'utf8'});
try {
  writeFileSync(join(cwd, result.filename), result.data);
  if (android) {
    const icon = new TextDecoder().decode(bundle['assets/gandi-icon-path.txt']);
    assert.equal(new DataView(bundle[icon].buffer, bundle[icon].byteOffset).getUint32(16), 192);
    assert.match(run('apksigner', 'verify', '--verbose', result.filename), /v2 scheme .*: true/);
    run('zipalign', '-c', '-P', '16', '4', result.filename);
    const xml = run('aapt2', 'dump', 'xmltree', result.filename, '--file', 'AndroidManifest.xml');
    for (const expected of ['package="org.example.fixture"', 'org.example.fixture.fileprovider', 'org.gandipackager.player.MainActivity', 'Mobile 测试', '2.3.4']) assert.ok(xml.includes(expected), expected);
    assert.ok(!xml.includes('org.gandipackager.template'));
    assert.ok(!xml.includes('REQUEST_INSTALL_PACKAGES'));
  } else {
    run('unzip', '-q', result.filename);
    run('plutil', '-lint', root + 'Info.plist');
    assert.equal(run('plutil', '-extract', 'CFBundleIdentifier', 'raw', root + 'Info.plist').trim(), 'org.example.fixture');
    run('test', '-x', root + 'player');
    run('xcrun', 'lipo', root + 'player', '-verify_arch', 'arm64');
    assert.ok(bundle[root + 'AppIcon60x60@3x.png']);
  }
} finally {rmSync(cwd, {recursive: true, force: true});}
