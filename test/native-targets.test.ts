import {it, expect} from 'vitest';
import {unzipSync} from 'fflate';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {createAndroidTarget, createPackager, createWebView2Target, defaultPlayerOptions, parsePackagerSettings, serializePackagerSettings,
  validateAndroidSettings, webview2TargetId, androidTargetId, type NativeBuildRequest, type RuntimeBundle} from '../packages/core/src';
import {AndroidOptions} from '../packages/ui/src/AndroidOptions';

const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
const runtime = async (): Promise<RuntimeBundle> => {
  const data = new TextEncoder().encode('/* runtime */');
  const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data))).map(byte => byte.toString(16).padStart(2, '0')).join('');
  return {manifest: {schemaVersion: 1, id: 'gandi3', version: '0.0.0', entry: 'runtime.js', capabilities: [], distribution: 'verified', notices: 'notices', files: [{path: 'runtime.js', sha256: digest}]},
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
