import {expect, it} from 'vitest';
import {zipSync, unzipSync} from 'fflate';
import {createPackager, createElectronTarget, validateElectronSettings, validatePresentation, sha256, type ElectronDistribution, type RuntimeBundle} from '../packages/core/src';
import cream from '../examples/host-controls.json';

it('assembles a desktop app with compiled shell, safe origin and intact upstream license', async () => {
  const bytes = zipSync({'electron.exe': new Uint8Array([77, 90]), 'LICENSE': new TextEncoder().encode('Electron license'), 'resources/default_app.asar': new Uint8Array([1])});
  const distribution: ElectronDistribution = {id: 'electron-win64', platform: 'win32', architecture: 'x64', version: '22.3.27', url: 'https://example.invalid/electron.zip', sha256: await sha256(bytes)};
  const script = new TextEncoder().encode('globalThis.loaded = true;');
  const runtime: RuntimeBundle = {manifest: {schemaVersion: 1, id: 'scratch', version: 'test', entry: 'runtime.js', capabilities: [], notices: 'Test runtime', distribution: 'verified', files: [{path: 'runtime.js', sha256: await sha256(script)}]}, files: [{path: 'runtime.js', data: script}]};
  const engine = createPackager({runtimes: [{id: 'scratch', load: async () => runtime}], targets: [createElectronTarget({distribution, fetchBinary: async () => bytes})]});
  const prepared = await engine.prepare(await engine.inspect(new TextEncoder().encode(JSON.stringify({targets: [{isStage: true}]}))), {runtime: 'scratch', player: {title: 'Test project'}});
  const result = await engine.export(prepared, distribution.id);
  const files = unzipSync(result.data);
  expect(files['Test project.exe']).toEqual(new Uint8Array([77, 90]));
  expect(new TextDecoder().decode(files.LICENSE)).toBe('Electron license');
  expect(files['resources/default_app.asar']).toBeUndefined();
  expect(files['resources/app/site/runtime.js']).toEqual(script);
  const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
  const hostHTML = decode(files['resources/app/site/index.html']);
  const hostConfig = JSON.parse(hostHTML.match(/<script id="block-host-config" type="application\/json">(.*?)<\/script>/s)![1]);
  // The guest document is a separate site file, so Electron gives it its own
  // renderer process instead of sharing the trusted host origin through srcdoc.
  expect(hostConfig.gameFile).toBe('game.html');
  expect(hostConfig.gameDocument).toBeUndefined();
  expect(hostHTML).not.toContain('id="gandi-packager-config"');
  expect(decode(files['resources/app/site/game.html'])).toContain('gandi-packager-config');
  expect(decode(files['resources/app/resource-path.cjs'])).toContain("host !== 'local' && host !== 'game'");
  expect(new TextDecoder().decode(files['resources/app/main.cjs'])).toContain("window.loadURL('project://local/index.html')");
  expect(new TextDecoder().decode(files['resources/app/main.cjs'])).toContain("partition: 'persist:game-public'");
  expect(files['resources/app/browser-permissions.cjs']).toBeDefined();
  expect(JSON.parse(new TextDecoder().decode(files['resources/app/application.json']))).toMatchObject({title:'Test project',versionCode:1});
  const bad = createElectronTarget({distribution, fetchBinary: async () => new Uint8Array([0])});
  await expect(bad.export(prepared, {})).rejects.toMatchObject({code: 'DESKTOP_INTEGRITY'});
  expect(files['resources/app/integration.cjs']).toBeUndefined();
  expect(files['resources/app/integration-host.cjs']).toBeUndefined();
  expect(files['resources/app/service-host.cjs']).toBeUndefined();

  const linuxBytes = zipSync({'electron':[new Uint8Array([127,69,76,70]),{os:3,attrs:0o100755 << 16}], 'LICENSE':new TextEncoder().encode('Upstream')});
  const linuxDistribution: ElectronDistribution = {...distribution,platform:'linux',sha256:await sha256(linuxBytes)};
  const linux = createElectronTarget({distribution:linuxDistribution,settings:{packageName:'Example',version:'2.3.4',versionCode:42,windowMode:'fullscreen',windowControls:'frameless',escapeBehavior:'exit-only'},fetchBinary:async () => linuxBytes});
  const linuxOutput = await linux.export(prepared,{});
  const linuxFiles = unzipSync(linuxOutput.data);
  expect(linuxFiles.Example).toEqual(new Uint8Array([127,69,76,70]));
  expect(JSON.parse(new TextDecoder().decode(linuxFiles['resources/app/application.json']))).toMatchObject({version:'2.3.4',versionCode:42,windowMode:'fullscreen',windowControls:'frameless',escapeBehavior:'exit-only'});
  expect(JSON.parse(new TextDecoder().decode(linuxFiles['resources/app/package.json'])).versionCode).toBe(42);
  const directory = new DataView(linuxOutput.data.buffer,linuxOutput.data.byteOffset,linuxOutput.data.byteLength);
  const end = linuxOutput.data.length - 22;
  const central = directory.getUint32(end + 16,true);
  expect(directory.getUint32(central,true)).toBe(0x02014b50);
  expect(directory.getUint32(central+38,true) >>> 16).toBe(0o100755);
  const collision = createElectronTarget({distribution:linuxDistribution,settings:{packageName:'LICENSE'},fetchBinary:async () => linuxBytes});
  await expect(collision.export(prepared,{})).rejects.toMatchObject({code:'DESKTOP_NAME_COLLISION'});
});

it.each([
  {windowMode:'anything'}, {windowControls:'hidden'}, {escapeBehavior:'execute'},
  {version:'1<script>'}, {versionCode:0}, {versionCode:1.5}, {versionCode:Number.MAX_SAFE_INTEGER+1}, {packageName:'CON'}, {packageName:'nul.txt'}, {integration:{main:'untrusted'}}
])('rejects invalid desktop settings before download: %j', settings => {
  expect(() => validateElectronSettings(settings as any)).toThrowError();
});
