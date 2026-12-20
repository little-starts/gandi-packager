import {readFileSync} from 'node:fs';
import {expect, it} from 'vitest';
import {unzipSync} from 'fflate';
import {createPackager, defaultPlayerOptions, defaultPresentation, maximumSettingsBytes, parsePackagerSettings,
  serializePackagerSettings, sha256, validateApplicationIcon, type PackagerSettings, type RuntimeBundle} from '../packages/core/src';

const icon = validateApplicationIcon(new Uint8Array(readFileSync(new URL('./fixtures/application-icon.png', import.meta.url))));
const settings = (): PackagerSettings => ({player: {...defaultPlayerOptions, title: '配置 <script> & 🎮', framerate: 0, maxClones: 'unlimited', compiler: true, warpTimer: true, fencing: true, showControls: false, showPauseButton: false},
  target: 'zip-one-asset', desktop: {packageName: 'Settings-game', version: '2.3.4', versionCode:42, windowMode: 'maximize', windowControls: 'frameless', escapeBehavior: 'nothing'},
  tauriIdentifier: 'org.example.settings',
  presentation: {...structuredClone(defaultPresentation), name: 'Custom theme'},
  icon: {...icon, name: '图标.png'}});

it('round-trips every current setting, unlimited/zero values, native theme, desktop metadata and exact icon bytes', () => {
  const before = settings(), text = serializePackagerSettings(before), restored = parsePackagerSettings('\uFEFF' + text);
  expect(restored).toEqual(before);
  restored.icon!.data[0] = 0;
  expect(before.icon!.data[0]).toBe(137);
  expect(parsePackagerSettings(serializePackagerSettings({...before, icon: undefined, presentation: undefined}))).not.toHaveProperty('presentation');
  expect(parsePackagerSettings(text).player.framerate).toBe(0);
});

it('uses only the trusted installed targets and runtime restrictions, without silently changing imported options', () => {
  const text = serializePackagerSettings(settings());
  expect(() => parsePackagerSettings(text, {targets: ['html']})).toThrow(/unavailable/);
  expect(() => parsePackagerSettings(text, {player: {maxClones: [300]}})).toThrowError(expect.objectContaining({code: 'UNSUPPORTED_OPTION'}));
  const custom = {...settings(), target: 'trusted-custom'};
  expect(() => serializePackagerSettings(custom)).toThrow();
  expect(parsePackagerSettings(serializePackagerSettings(custom, {targets: ['trusted-custom']}), {targets: ['trusted-custom']})).toMatchObject({target: 'trusted-custom'});
});

it.each([
  (value: any) => {value.version = 2;},
  (value: any) => {value.tauriIdentifier = {path: 'not a string'};},
  (value: any) => {value.session = {token: 'synthetic'};},
  (value: any) => {value.player.runtimeURL = 'https://example.invalid/script.js';},
  (value: any) => {value.desktop.provider = 'throw Error(1)';},
  (value: any) => {value.presentation.components.login = {content: {type: 'input'}};},
  (value: any) => {value.player.autoplay = 'false';},
  (value: any) => {value.icon.data = 'https://example.invalid/icon.png';},
  (value: any) => {value.icon.mediaType = 'image/x-icon';},
  (value: any) => {value.icon.data = value.icon.data.slice(0, -1);},
  (value: any) => {value.icon.name = '\0bad';}
])('rejects unsafe or unsupported settings before exposing a replacement configuration (%#)', mutate => {
  const original = settings(), data = JSON.parse(serializePackagerSettings(original)); mutate(data);
  expect(() => parsePackagerSettings(JSON.stringify(data))).toThrow();
  expect(original.player.title).toBe('配置 <script> & 🎮');
});

it('bounds UTF-8 input and structure, blocks prototype keys, and identifies old files without treating them as new settings', () => {
  for (const text of ['null', '[]', '{', '{"__proto__":{}}', '{"x":{"constructor":{}}}', ' '.repeat(maximumSettingsBytes + 1), '界'.repeat(maximumSettingsBytes / 3 + 1), JSON.stringify({x: Array(8200).fill(0)})]) {
    expect(() => parsePackagerSettings(text)).toThrowError(expect.objectContaining({code: 'INVALID_SETTINGS'}));
  }
  expect(() => parsePackagerSettings('{"stageWidth":640,"bakeAudio":true}')).toThrowError(expect.objectContaining({code: 'UNSUPPORTED_LEGACY_OPTION'}));
  const document = JSON.parse(serializePackagerSettings(settings())); document.icon.data = 'AAAA'.repeat(1398101);
  expect(() => parsePackagerSettings(JSON.stringify(document))).toThrowError(expect.objectContaining({code: 'INVALID_ICON'}));
  expect(({} as any).polluted).toBeUndefined();
});

it('uses restored settings in actual HTML and both ZIP layouts with identical original runtime/icon bytes', async () => {
  const original = settings(), restored = parsePackagerSettings(serializePackagerSettings(original));
  const data = new TextEncoder().encode('/* Authored settings runtime */');
  const runtime: RuntimeBundle = {manifest: {schemaVersion: 1, id: 'gandi3', version: 'settings', entry: 'runtime.js', capabilities: ['execution-options'],
    files: [{path: 'runtime.js', sha256: await sha256(data)}], distribution: 'verified', notices: 'Authored settings fixture'}, files: [{path: 'runtime.js', data}]};
  const api = createPackager({runtimes: [{id: 'gandi3', load: async () => runtime}]}), input = await api.inspect(new TextEncoder().encode('{"targets":[]}'));
  const prepared = await api.prepare(input, {player: restored.player, presentation: restored.presentation, icon: restored.icon?.data});
  for (const target of ['html', 'zip', 'zip-one-asset']) {
    const output = await api.export(prepared, target), files = target === 'html' ? null : unzipSync(output.data);
    const html = new TextDecoder().decode(files?.['index.html'] || output.data);
    const host = JSON.parse(html.match(/<script id="block-host-config" type="application\/json">(.*?)<\/script>/s)![1]);
    const guest = JSON.parse(host.gameDocument.match(/<script id="gandi-packager-config" type="application\/json">(.*?)<\/script>/s)![1]);
    expect(guest.player).toEqual(original.player); expect(host.presentation).toEqual(original.presentation);
    expect(html).toContain('data:image/png;base64,' + Buffer.from(icon.data).toString('base64'));
    const resource = host.resources.find((item: any) => item.path === 'runtime.js');
    expect(new Uint8Array(resource.data ? Buffer.from(resource.data, 'base64') : files!['runtime.js'])).toEqual(data);
  }
});
