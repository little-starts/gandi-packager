import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {zipSync, unzipSync} from 'fflate';
import {expect, it, vi} from 'vitest';
import {createPackager, createWKWebViewTarget, defaultPlayerOptions, parsePackagerSettings, serializePackagerSettings,
  sha256, validateWKWebViewShell, wkwebviewShellFromURL, wkwebviewShellFromZIP, type RuntimeBundle, type WKWebViewShell} from '../packages/core/src';
import {universalMachO, validateUniversalExecutable} from '../packages/core/src/desktop/macho';
import {WKWebViewOptions} from '../packages/ui/src/WKWebViewOptions';
import {createTauriTarget, tauriMacTargetId, validateApplicationIcon} from '../packages/core/src';
import {permissions} from '../packages/core/src/desktop/zip-metadata';

const encode = (value: string) => new TextEncoder().encode(value);
const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const preload = readFileSync(new URL('../packages/core/src/desktop/wkwebview-preload.js', import.meta.url), 'utf8');
const paths = ['native/macos/StaticHTTP.swift', 'native/macos/LoopbackServer.swift', 'native/macos/NativeBridge.swift',
  'native/macos/PlayerShell.swift', 'scripts/build-wkwebview.mjs', 'packages/core/src/desktop/wkwebview-preload.js'];

function thin(cpu: number) {
  // Authored inert header fixture: no executable code and never launched.
  const bytes = new Uint8Array(32), view = new DataView(bytes.buffer);
  view.setUint32(0, 0xfeedfacf, true); view.setUint32(4, cpu, true); view.setUint32(12, 2, true);
  return bytes;
}
async function fixture() {
  const data = universalMachO(thin(0x01000007), thin(0x0100000c));
  const shell: WKWebViewShell = {data, manifest: {schemaVersion: 1, protocol: 1, platform: 'darwin', architecture: 'universal',
    minimumSystemVersion: '13.0', filename: 'player-shell', sha256: await sha256(data), source: {
      repository: 'https://example.invalid/authored-shell', commit: 'a'.repeat(40), license: 'MIT',
      files: await Promise.all(paths.map(async path => ({path, sha256: await sha256(encode(path.endsWith('preload.js') ? preload : 'authored fixture'))})))
    }}};
  const bytes = encode('/* Authored runtime fixture, never executed. */');
  const runtime: RuntimeBundle = {manifest: {schemaVersion: 1, id: 'gandi3', version: 'fixture', entry: 'runtime.js', capabilities: [],
    distribution: 'verified', notices: 'Authored runtime notice', files: [{path: 'runtime.js', sha256: await sha256(bytes)}]}, files: [{path: 'runtime.js', data: bytes}]};
  const api = createPackager({runtimes: [{id: 'gandi3', load: async () => runtime}]});
  const prepared = await api.prepare(await api.inspect(encode(JSON.stringify({targets: [{isStage: true}]}))), {player: {title: "A & 'B"}});
  return {shell, prepared, runtime};
}

it('keeps the Universal Tauri binary intact and puts the site and config in bundle resources', async () => {
  const {shell, prepared} = await fixture();
  const options = {architecture: 'universal' as const, sha256: shell.manifest.sha256, loadShell: async () => shell.data,
    settings: {version: '2.3.4-beta', windowMode: 'fullscreen' as const}, identifier: 'example.game'};
  const target = createTauriTarget(options);
  expect(target.id).toBe(tauriMacTargetId);
  const icon = validateApplicationIcon(new Uint8Array(readFileSync(new URL('./fixtures/application-icon.png', import.meta.url))));
  const result = await target.export({...prepared, icon}, {});
  const root = "A & 'B.app/Contents/", executable = root + 'MacOS/gandi-player';
  const files = unzipSync(result.data), resources = root + 'Resources/';
  expect(result.filename).toBe("A & 'B-mac-universal.zip");
  expect(files[executable]).toEqual(shell.data);
  expect(permissions(result.data).get(executable)!.attrs >>> 16).toBe(0o100755);
  const plist = decode(files[root + 'Info.plist']);
  expect(plist).toContain('A &amp;');
  expect(plist).toContain('<string>2.3.4</string>');
  const identifier = await sha256(encode(options.identifier));
  expect(plist).toContain('org.gandipackager.tauri.' + identifier.slice(0,32));
  expect(decode(files[resources + 'application.icns'].slice(0,4))).toBe('icns');
  expect(JSON.parse(decode(files[resources + 'app.json']))).toMatchObject({identifier, windowMode: 'fullscreen'});
  const site = unzipSync(files[resources + 'game.zip']);
  expect(decode(site['index.html'])).toContain(identifier);
  expect(decode(site['game.html'])).toContain('gandi-packager-config');
  const invalid = thin(0x01000007);
  const wrong = createTauriTarget({...options, sha256: await sha256(invalid), loadShell: async () => invalid});
  await expect(wrong.export(prepared, {})).rejects.toMatchObject({code: 'MACHO_LAYOUT'});
});

it('exports a Universal WKWebView bundle with the existing host and opaque game sandbox', async () => {
  const {shell, prepared, runtime} = await fixture();
  const result = await createWKWebViewTarget({loadShell: async () => shell, settings: {windowMode: 'fullscreen', windowControls: 'frameless'}}).export(prepared, {});
  const files = unzipSync(result.data), root = "A & 'B.app/Contents/", resources = root + 'Resources/';
  expect(result.filename).toBe("A & 'B-darwin-wkwebview.zip");
  expect(files[root + "MacOS/A & 'B"]).toEqual(shell.data);
  expect(files[resources + 'site/runtime.js']).toEqual(runtime.files[0].data);
  expect(decode(files[resources + 'desktop-preload.js'])).toBe(preload);
  expect(JSON.parse(decode(files[resources + 'application.json']))).toMatchObject({title: "A & 'B", windowMode: 'fullscreen', windowControls: 'frameless'});
  expect(decode(files[root + 'Info.plist'])).toContain('<string>13.0</string>');
  const host = JSON.parse(decode(files[resources + 'site/index.html']).split('<script id="block-host-config" type="application/json">')[1].split('</script>')[0]);
  expect(host.desktop).toBe(true); expect(host.resources.some((resource: any) => resource.path === 'runtime.js')).toBe(true);
  expect(host.gameDocument).toContain('gandi-packager-config');
  expect(decode(files[resources + 'site/THIRD_PARTY_NOTICES.txt'])).toContain('Authored runtime notice');
  expect(decode(files[resources + 'NATIVE-LICENSE.txt'])).toContain('MIT License');
  expect(decode(files['MACOS-README.txt'])).toContain("'A & '\"'\"'B.app'");
  // Check the actual ZIP executable mode rather than just the builder arguments.
  const view = new DataView(result.data.buffer, result.data.byteOffset, result.data.byteLength);
  let offset = view.getUint32(result.data.length - 6, true), mode: number | undefined;
  while (view.getUint32(offset, true) === 0x02014b50) {
    const length = view.getUint16(offset + 28, true), path = decode(result.data.subarray(offset + 46, offset + 46 + length));
    if (path === root + "MacOS/A & 'B") mode = view.getUint32(offset + 38, true) >>> 16;
    offset += 46 + length + view.getUint16(offset + 30, true) + view.getUint16(offset + 32, true);
  }
  expect(mode).toBe(0o100755);
});

it('refuses corrupted shells and mismatched desktop bridge source', async () => {
  const {shell} = await fixture();
  await expect(validateWKWebViewShell({...shell, data: shell.data.slice(1)})).rejects.toMatchObject({code: 'WK_SHELL_INTEGRITY'});
  const stale = structuredClone(shell); stale.manifest.source.files.find(file => file.path.endsWith('preload.js'))!.sha256 = '0'.repeat(64);
  await expect(validateWKWebViewShell(stale)).rejects.toMatchObject({code: 'WK_SHELL_PROTOCOL'});
  for (const modify of [
    (value: any) => {value.protocol = 2;}, (value: any) => {value.filename = '../shell';},
    (value: any) => {value.source.files[0].path = '../escape';},
    (value: any) => {value.source.files[0] = value.source.files[1];},
    (value: any) => {value.source.commit = '--untrusted';}
  ]) {
    const changed = structuredClone(shell); modify(changed.manifest);
    await expect(validateWKWebViewShell(changed)).rejects.toThrow();
  }
});

it.each(['cpu', 'overlap', 'bounds', 'alignment', 'subtype', 'filetype', 'commands'])('rejects malformed Universal executable: %s', async kind => {
  const {shell} = await fixture(), bytes = shell.data.slice(), view = new DataView(bytes.buffer);
  const first = view.getUint32(16);
  if (kind === 'cpu') view.setUint32(28, 0x01000007);
  if (kind === 'overlap') view.setUint32(36, first);
  if (kind === 'bounds') view.setUint32(40, bytes.length);
  if (kind === 'alignment') view.setUint32(24, 31);
  if (kind === 'subtype') view.setUint32(12, 99);
  if (kind === 'filetype') view.setUint32(first + 12, 6, true);
  if (kind === 'commands') view.setUint32(first + 16, 1, true);
  expect(() => validateUniversalExecutable(bytes)).toThrow();
});

it('loads only bounded compiled ZIP layouts and respects cancellation', async () => {
  const {shell} = await fixture();
  const files = {'manifest.json': encode(JSON.stringify(shell.manifest)), 'player-shell': shell.data};
  expect((await wkwebviewShellFromZIP(zipSync(files))).data).toEqual(shell.data);
  await expect(wkwebviewShellFromZIP(zipSync({...files, 'site/index.html': encode('unexpected')}))).rejects.toMatchObject({code: 'WK_SHELL_LAYOUT'});
  await expect(wkwebviewShellFromZIP(zipSync({...files, 'manifest.json': encode('{')}))).rejects.toMatchObject({code: 'WK_SHELL_MANIFEST'});
  const abort = new AbortController(); abort.abort();
  await expect(validateWKWebViewShell(shell, {signal: abort.signal})).rejects.toMatchObject({name: 'AbortError'});
});

it('fetches installed binaries without credentials, rechecks manifests and bounds downloads', async () => {
  const {shell} = await fixture();
  const request = vi.fn(async (url: any) => new Response(String(url).endsWith('manifest.json') ? JSON.stringify(shell.manifest) : shell.data));
  const load = wkwebviewShellFromURL('https://example.invalid/native', request as typeof fetch);
  await load({}); await load({});
  expect(request).toHaveBeenCalledTimes(3);
  for (const [, options] of request.mock.calls as any) expect(options).toMatchObject({credentials: 'omit', redirect: 'error'});
  await expect(wkwebviewShellFromURL('https://example.invalid/', async () => new Response('x'.repeat(65537)))({})).rejects.toMatchObject({code: 'WK_SHELL_SIZE'});
  await expect(wkwebviewShellFromURL('https://example.invalid/', async () => new Response('', {status: 404}))({})).rejects.toMatchObject({code: 'WK_SHELL_DOWNLOAD'});
});

it('forwards only window control through the main-frame preload', async () => {
  const postMessage = vi.fn(async body => ({status: 'success', ...body})), listeners = new Map<string, Function>();
  const window: any = {webkit: {messageHandlers: {blockDesktop: {postMessage}}}}; window.top = window;
  runInNewContext(preload, {window, addEventListener: (name: string, callback: Function) => listeners.set(name, callback), removeEventListener: (name: string) => listeners.delete(name)});
  const bridge = window.blockDesktop;
  expect(Object.isFrozen(bridge)).toBe(true); expect(Object.getOwnPropertyDescriptor(window, 'blockDesktop')?.writable).toBe(false);
  expect(Object.keys(bridge).sort()).toEqual(['appControl', 'appState', 'onVisibility']);
  expect(postMessage).not.toHaveBeenCalled();
  await bridge.appState(); await bridge.appControl('app.fullscreen', {enabled: true});
  expect(postMessage.mock.calls).toEqual([[{operation: 'app.state', payload: null}], [{operation: 'app.fullscreen', payload: {enabled: true}}]]);
  const visible = vi.fn(), unsubscribe = bridge.onVisibility(visible);
  listeners.get('block:wk-visibility')!({detail: 'true'}); listeners.get('block:wk-visibility')!({detail: false});
  expect(visible.mock.calls).toEqual([[false]]); unsubscribe(); expect(listeners.size).toBe(0);
  const guest: any = {top: {}}; runInNewContext(preload, {window: guest}); expect(guest.blockDesktop).toBeUndefined();
});

it('saves the independent target and presents shared window settings in both locales', async () => {
  expect(parsePackagerSettings(serializePackagerSettings({player: defaultPlayerOptions, target: 'wkwebview-mac', desktop: {}})).target).toBe('wkwebview-mac');
  for (const locale of ['zh', 'en'] as const) {
    const markup = renderToStaticMarkup(createElement(WKWebViewOptions, {locale, settings: {}, onChange: () => {}, onFile: () => {}}));
    expect(markup).toContain('WKWebView'); expect(markup).toContain(locale === 'zh' ? '窗口边框' : 'Window frame');
  }
});
