import {readFileSync} from 'node:fs';
import {expect, it, vi} from 'vitest';
import {createLegacyAPI, parsePackagerSettings, serializePackagerSettings} from '../packages/core/src';

const defaults = () => createLegacyAPI({runtimes: []}).Packager.DEFAULT_OPTIONS();
const input = () => ({...defaults(), bakeAudio: false, bakeExtensions: false, framerate: 0, stageWidth: 720, stageHeight: 405, maxClones: 9999999999,
  compiler: {enabled: true, warpTimer: true}, app: {...defaults().app, packageName: 'Migrated-game', windowTitle: 'Migrated <title>', version: '2.3.4', windowMode: 'maximize', windowControls: 'frameless', escapeBehavior: 'nothing'}});

it('migrates complete old execution/desktop options with the original infinity sentinel and retains the result in the new format', () => {
  const original = input(), before = structuredClone(original), result = parsePackagerSettings(JSON.stringify(original));
  expect(result.player).toEqual({title: 'Migrated <title>', width: 720, height: 405, framerate: 0, autoplay: false, showControls: true, showPauseButton: true, closeWhenStopped: false, turbo: false, interpolation: false,
    highQualityPen: false, packagedRuntime: true, playerStageCompatibility: false, maxTextureDimension: 2048, compiler: true, warpTimer: true, fencing: true, maxClones: 'unlimited', resizeMode: 'preserve-ratio'});
  expect(result.desktop).toEqual({packageName: 'Migrated-game', version: '2.3.4', versionCode:1, windowMode: 'maximize', windowControls: 'frameless', escapeBehavior: 'nothing'});
  expect(parsePackagerSettings(serializePackagerSettings(result))).toEqual(result); expect(original).toEqual(before);
});

it('fills missing old fields with their own defaults and merges nested settings without changing false or zero', () => {
  const result = parsePackagerSettings(JSON.stringify({stageWidth: 800, bakeAudio: false, bakeExtensions: false, maxClones: 0, compiler: {enabled: false}, app: {windowTitle: 'Partial'}, loadingScreen: {showProgress: true}}));
  expect(result.player).toMatchObject({title: 'Partial', width: 800, height: 360, compiler: false, fencing: true, maxClones: 0});
  expect(result.desktop.version).toBe('1.0.0');
});

it.each([256, 1024, 2048, 8192, 16384])('migrates the configured %s-pixel SVG limit and preserves it through versioned settings', maxTextureDimension => {
  const value = parsePackagerSettings(JSON.stringify({...input(), maxTextureDimension}));
  expect(value.player.maxTextureDimension).toBe(maxTextureDimension);
  expect(parsePackagerSettings(serializePackagerSettings(value)).player.maxTextureDimension).toBe(maxTextureDimension);
});

it('recognizes sparse old exports and preserves their original default behavior requirements', () => {
  expect(() => parsePackagerSettings('{"framerate":60}')).toThrowError(expect.objectContaining({code: 'UNSUPPORTED_LEGACY_OPTION', details: {options: ['bakeExtensions']}}));
  const result = parsePackagerSettings('{"framerate":60,"bakeAudio":false,"bakeExtensions":false}');
  expect(result.player).toMatchObject({framerate: 60, width: 640, height: 360, compiler: true, fencing: true});
});

it('validates complete nested records, dormant modifiers and hostile JSON before invoking host normalization', () => {
  for (const change of [{loadingScreen: {extra: true}}, {loadingScreen: null}, {compiler: []}, {app: {extra: true}}, {audioSampleRate: 0}, {costumeBakeScale: null}, {protectionLevel: '2'}]) {
    expect(() => parsePackagerSettings(JSON.stringify({...input(), ...change}))).toThrow();
  }
  const normalize = vi.fn((raw: Record<string, unknown>) => raw);
  expect(() => parsePackagerSettings('{"stageWidth":640,"constructor":{}}', {legacy: {normalize}})).toThrow();
  expect(normalize).not.toHaveBeenCalled();
});

it('decodes the actual old blob record without evaluating a URL, preserving the original icon bytes', () => {
  const bytes = readFileSync(new URL('./fixtures/application-icon.png', import.meta.url)), value = input();
  value.app.icon = {__isBlob: true, type: 'image/png', name: 'Original.png', data: bytes.toString('base64')};
  const result = parsePackagerSettings(JSON.stringify(value));
  expect(result.icon?.data).toEqual(new Uint8Array(bytes)); expect(result.icon?.name).toBe('Original.png');
  (value.app.icon as any).data = 'https://example.invalid/icon.png'; expect(() => parsePackagerSettings(JSON.stringify(value))).toThrow();
});

it('preserves active transforms during migration', () => {
  const value = {...input(), bakeAudio: true, bakeCostumes: true, showPauseButton: false, compiler: {enabled: true, warpTimer: false}, loadingScreen: {...defaults().loadingScreen, showProgress: false}};
  const migrated=parsePackagerSettings(JSON.stringify(value));
  expect(migrated).toMatchObject({audio:{enabled:true},costumes:{bake:true},player:{compiler:true,showPauseButton:false},loadingScreen:{showProgress:false}});
  expect(parsePackagerSettings(serializePackagerSettings(migrated))).toEqual(migrated);
});

it('migrates both pause-button states and keeps old versioned settings visible by default', () => {
  for (const showPauseButton of [false, true]) {
    const migrated = parsePackagerSettings(JSON.stringify({...input(), showPauseButton}));
    expect(migrated.player.showPauseButton).toBe(showPauseButton);
    expect(parsePackagerSettings(serializePackagerSettings(migrated)).player.showPauseButton).toBe(showPauseButton);
  }
  const document = JSON.parse(serializePackagerSettings(parsePackagerSettings(JSON.stringify(input()))));
  delete document.player.showPauseButton;
  expect(parsePackagerSettings(JSON.stringify(document)).player.showPauseButton).toBe(true);
  expect(() => parsePackagerSettings(JSON.stringify({...input(), showPauseButton: 'false'}))).toThrow();
});

it.each(['dynamic-resize','dynamic-fit-width','dynamic-fit-height'])('round-trips legacy window behavior %s without changing configured dimensions',resizeMode=>{
  const migrated=parsePackagerSettings(JSON.stringify({...input(),resizeMode,closeWhenStopped:true}));
  expect(migrated.player).toMatchObject({width:720,height:405,resizeMode,closeWhenStopped:true});
  expect(parsePackagerSettings(serializePackagerSettings(migrated))).toEqual(migrated);
  const document=JSON.parse(serializePackagerSettings(migrated));delete document.player.closeWhenStopped;
  expect(parsePackagerSettings(JSON.stringify(document)).player.closeWhenStopped).toBe(false);
});

it('keeps dormant window settings while exporting HTML and validates target/runtime restrictions after migration', () => {
  const value = input(); value.target = 'zip-one-asset';
  expect(parsePackagerSettings(JSON.stringify(value)).desktop.windowControls).toBe('frameless');
  expect(() => parsePackagerSettings(JSON.stringify(value), {targets: ['html']})).toThrow(/unavailable/);
  expect(() => parsePackagerSettings(JSON.stringify(value), {player: {fencing: [false]}})).toThrowError(expect.objectContaining({code: 'UNSUPPORTED_OPTION'}));
});

it('takes extension collection policy and normalization only from the trusted host, with copied input', () => {
  const value = {...input(), bakeExtensions: true, hostMetadata: null}, normalize = vi.fn((raw: Record<string, unknown>) => {delete raw.hostMetadata; return raw;});
  expect(parsePackagerSettings(JSON.stringify(value), {legacy: {extensionsBaked: true, normalize}}).player.width).toBe(720);
  expect(value).toHaveProperty('hostMetadata'); expect(normalize).toHaveBeenCalledOnce();
  expect(() => parsePackagerSettings(JSON.stringify({...input(), bakeExtensions: true}))).toThrow(/bakeExtensions/);
  expect(() => parsePackagerSettings(JSON.stringify({...input(), bakeExtensions: false}), {legacy: {extensionsBaked: true}})).toThrow(/bakeExtensions/);
  expect(() => parsePackagerSettings(JSON.stringify({...input(), legacy: {normalize: 'never execute'}}))).toThrow(/legacy/);
});

it.each([
  {custom: {js: 'throw Error(1)'}}, {compiler: {unknown: true}}, {app: null}, {app: {windowMode: 'unknown'}},
  {virtualControlConfig: [{}]}, {resizeMode: 'unknown'}, {preserveOriginalVM: true}, {maxClones: null}, {audioSampleRate: '48000'}, {framerate: '0'}
])('rejects unknown, executable or unsupported legacy options: %j', change => {
  expect(() => parsePackagerSettings(JSON.stringify({...input(), ...change}))).toThrow();
});
