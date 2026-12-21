import {it, expect} from 'vitest';
import {unzipSync} from 'fflate';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {createAndroidTarget, createPackager, createWebView2Target, defaultPlayerOptions, parsePackagerSettings, serializePackagerSettings,
  validateAndroidSettings, webview2TargetId, androidTargetId, type NativeBuildRequest, type RuntimeBundle} from '../packages/core/src';
import {AndroidOptions} from '../packages/ui/src/AndroidOptions';
import {createTauriTarget, sha256} from '../packages/core/src';
import {permissions} from '../packages/core/src/desktop/zip-metadata';

const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
const runtime = async (): Promise<RuntimeBundle> => {
  const data = new TextEncoder().encode('/* runtime */');
  const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data))).map(byte => byte.toString(16).padStart(2, '0')).join('');
  return {manifest: {schemaVersion: 1, id: 'gandi3', version: '0.0.0', entry: 'runtime.js', capabilities: ['worker-bridge-v2'], distribution: 'verified', notices: 'notices', files: [{path: 'runtime.js', sha256: digest}]},
    files: [{path: 'runtime.js', data}]};
};
const project = encode({targets: [{isStage: true, name: 'Stage', variables: {}, lists: {}, broadcasts: {}, blocks: {}, comments: {}, costumes: [], sounds: []}], monitors: [], extensions: [], meta: {semver: '3.0.0'}});

async function exportWith(target: 'webview2' | 'android', settings: {android?: any; desktop?: any} = {}) {
  const requests: NativeBuildRequest[] = [];
  const build = async (request: NativeBuildRequest) => {
    requests.push(request);
    return {filename: request.name + (request.target === webview2TargetId ? '.exe' : '.apk'), data: new Uint8Array([1, 2, 3]), warnings: ['from builder']};
  };
  const make = target === 'webview2' ? createWebView2Target : createAndroidTarget;
  const engine = createPackager({runtimes: [{id: 'gandi3', load: runtime}], targets: [make({build, ...settings})]});
  const prepared = await engine.prepare(await engine.inspect(project), {player: {title: 'Star Jump'}});
  const result = await engine.export(prepared, target === 'webview2' ? webview2TargetId : androidTargetId);
  return {result, request: requests[0]};
}

it('hands WebView2 a prepared desktop site with a separate game document', async () => {
  const {result, request} = await exportWith('webview2', {desktop: {windowMode: 'fullscreen'}});
  expect(result.filename).toBe('Star Jump.exe');
  expect(result.warnings).toContain('from builder');
  const site = unzipSync(request.site);
  expect(Object.keys(site)).toEqual(expect.arrayContaining(['index.html', 'game.html', 'runtime.js']));
  expect(request).toMatchObject({target: webview2TargetId, title: 'Star Jump', name: 'Star Jump', desktop: {windowMode: 'fullscreen'}});
  expect(request.applicationId).toMatch(/^[a-f0-9]{32}$/);
  expect(request.android).toBeUndefined();
});

it('hands Android one document and derives a valid package name when empty', async () => {
  const {result, request} = await exportWith('android', {android: {orientation: 'landscape'}});
  expect(result.filename).toBe('Star Jump.apk');
  expect(Object.keys(unzipSync(request.site))).not.toContain('game.html');
  expect(request.android).toMatchObject({orientation: 'landscape', fullscreen: true});
  expect(request.android!.packageName).toMatch(/^org\.gandipackager\.app[a-f0-9]{12}$/);
});

it('rejects builder output that is not the promised file type', async () => {
  const engine = createPackager({runtimes: [{id: 'gandi3', load: runtime}], targets: [createWebView2Target({build: async () => ({filename: 'x.zip', data: new Uint8Array([1])})})]});
  const prepared = await engine.prepare(await engine.inspect(project));
  await expect(engine.export(prepared, webview2TargetId)).rejects.toThrow('unexpected file');
});

it('validates Android settings and keeps them in saved settings', () => {
  expect(validateAndroidSettings({packageName: 'com.example.game'}).packageName).toBe('com.example.game');
  for (const packageName of ['game', 'com.class.game', '1com.example', 'com..example']) expect(() => validateAndroidSettings({packageName})).toThrow();
  expect(() => validateAndroidSettings({orientation: 'sideways' as any})).toThrow();
  const text = serializePackagerSettings({player: defaultPlayerOptions, target: androidTargetId, desktop: {},
    android: {packageName: 'com.example.game', orientation: 'portrait', fullscreen: false}}, {targets: ['html', androidTargetId]});
  expect(parsePackagerSettings(text, {targets: ['html', androidTargetId]}).android).toEqual({packageName: 'com.example.game', orientation: 'portrait', fullscreen: false});
  expect(() => parsePackagerSettings(text, {targets: ['html']})).toThrow('unavailable export format');
});

it('presents Android options in both locales', () => {
  for (const locale of ['zh', 'en'] as const) {
    const markup = renderToStaticMarkup(createElement(AndroidOptions, {locale, settings: {}, onChange: () => {}, desktop: {}, onDesktopChange: () => {}}));
    expect(markup).toContain(locale === 'zh' ? '应用包名' : 'Application ID');
    expect(markup).toContain('com.example.game');
  }
});

it('offers a None intro unless the host requires one', async () => {
  const {LoadingScreenOptions} = await import('../packages/ui/src/LoadingScreenOptions');
  const render = (requireIntro?: boolean) => renderToStaticMarkup(createElement(LoadingScreenOptions, {locale: 'zh', value: {tips: [], tipMode: 'cycle', intro: 'classic', showProgress: true, placeholders: []}, onChange: () => {}, requireIntro}));
  expect(render()).toContain('不播放开场');
  expect(render(true)).not.toContain('不播放开场');
});
it.each(['x64','arm64'] as const)('assembles a pinned %s template with an independently readable site, config and v1 footer', async architecture => {
  const shell = new Uint8Array(128);
  shell.set([77,90]); shell[60] = 64;
  shell.set(new TextEncoder().encode('GANDI_HOST_BRIDGE_V2'),8);
  shell.set([80,69,0,0,100,architecture === 'arm64' ? 170 : 134], 64); shell.set([11,2], 88);
  const options = {architecture, sha256: await sha256(shell), loadShell: async () => shell, identifier: 'org.example.test',
    integration: async () => architecture === 'arm64' ? undefined : ({hostScript:'hostOnly()', guestScript:'guestOnly()', metadata:{title:'</script>'}, bridge:{origins:['https://example.org']}}),
    plugins: [{id: 'sample', transformSite(files: Record<string, Uint8Array>) {files['extra.txt'] = encode('hook');}}]};
  const target = createTauriTarget(options);
  const engine = createPackager({runtimes: [{id: 'gandi3', load: runtime}], targets: [target]});
  const prepared = await engine.prepare(await engine.inspect(project), {player: {title: '测试作品'}});
  if (architecture === 'x64') {
    const old = {...prepared.runtime, manifest: {...prepared.runtime.manifest, capabilities: []}};
    await expect(target.export({...prepared, runtime: old}, {})).rejects.toMatchObject({code: 'RUNTIME_CAPABILITY'});
  }
  const {data, filename} = await engine.export(prepared, target.id);
  expect(filename).toBe(architecture === 'arm64' ? '测试作品-arm64.exe' : '测试作品.exe');
  const wrong = createTauriTarget({...options, architecture: architecture === 'x64' ? 'arm64' : 'x64'});
  await expect(wrong.export(prepared, {})).rejects.toMatchObject({code: 'TAURI_TEMPLATE'});
  expect(data.slice(0, shell.length)).toEqual(shell);
  const footer = new DataView(data.buffer, data.length - 32);
  const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
  expect(decode(data.slice(-32,-24))).toBe('GANDIPKG');
  expect(footer.getBigUint64(8,true)).toBe(1n);
  const configStart = data.length - 32 - Number(footer.getBigUint64(24,true));
  expect(configStart - Number(footer.getBigUint64(16,true))).toBe(shell.length);
  const config = JSON.parse(decode(data.slice(configStart,-32)));
  const files = unzipSync(data.slice(shell.length,configStart));
  expect(config.identifier).toBe(await sha256(new TextEncoder().encode(options.identifier)));
  expect(decode(files['index.html'])).toContain(config.identifier);
  expect(decode(files['game.html'])).toContain('gandi-packager-config');
  expect(files['extra.txt']).toEqual(encode('hook'));
  expect(config.bridge).toEqual(architecture === 'arm64' ? undefined : {origins:['https://example.org']});
  if (architecture === 'x64') {
    expect(decode(files['index.html'])).toContain(btoa('hostOnly()'));
    expect(decode(files['index.html'])).toContain('\\u003c/script>');
    expect(decode(files['game.html'])).not.toContain(btoa('hostOnly()'));
    expect(decode(files['game.html'])).toContain(btoa('guestOnly()'));
  }
  shell[100]++;
  await expect(engine.export(prepared, target.id)).rejects.toMatchObject({code:'TAURI_TEMPLATE'});
});
it.each(['x64','arm64'] as const)('preserves the Linux %s executable mode and embedded ZIP, rejects mismatched ELF', async architecture => {
  const shell = new Uint8Array(128), header = new DataView(shell.buffer);
  shell.set([127,69,76,70,2,1,1]);
  header.setUint16(16,3,true);
  header.setUint16(18,architecture === 'x64' ? 62 : 183,true);
  header.setBigUint64(24,120n,true);
  header.setBigUint64(32,64n,true);
  header.setUint16(52,64,true);
  header.setUint16(54,56,true);
  header.setUint16(56,1,true);
  header.setUint32(64,1,true);
  header.setUint32(68,5,true);
  header.setBigUint64(96,128n,true);
  const options = {platform: 'linux' as const, architecture, sha256: await sha256(shell), loadShell: async () => shell};
  const target = createTauriTarget(options);
  const engine = createPackager({runtimes: [{id: 'gandi3', load: runtime}], targets: [target]});
  const prepared = await engine.prepare(await engine.inspect(project), {player: {title: '星球'}});
  const artifact = await engine.export(prepared, `tauri-linux-${architecture}`);
  const name = `星球-linux-${architecture}`;
  expect(artifact.filename).toBe(name + '.zip');
  expect(permissions(artifact.data).get(name)!.attrs >>> 16).toBe(0o100755);
  const files = unzipSync(artifact.data);
  expect(Object.keys(files)).toEqual([name]);
  const elf = files[name], footer = new DataView(elf.buffer, elf.byteOffset + elf.length - 32);
  expect(elf.slice(0,shell.length)).toEqual(shell);
  expect(new TextDecoder().decode(elf.slice(-32,-24))).toBe('GANDIPKG');
  const end = elf.length - 32 - Number(footer.getBigUint64(24,true));
  const site = unzipSync(elf.slice(end - Number(footer.getBigUint64(16,true)), end));
  expect(Object.keys(site)).toEqual(expect.arrayContaining(['game.html','index.html','runtime.js']));
  const wrong = createTauriTarget({...options, architecture: architecture === 'arm64' ? 'x64' : 'arm64'});
  await expect(wrong.export(prepared, {})).rejects.toMatchObject({code: 'TAURI_TEMPLATE'});
  header.setUint32(68,4,true);
  await expect(createTauriTarget({...options, sha256: await sha256(shell)}).export(prepared, {})).rejects.toMatchObject({code: 'TAURI_TEMPLATE'});
});
