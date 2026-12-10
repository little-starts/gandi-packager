import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {unzipSync} from 'fflate';
import {expect, it} from 'vitest';
import {createLegacyAPI, createPackager, defaultPlayerOptions, parsePackagerSettings, serializePackagerSettings, sha256,
  validatePlayerOptions, type RuntimeBundle} from '../packages/core/src';
import {RuntimeOptions} from '../packages/ui/src/RuntimeOptions';

const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
const project = () => encode({targets: [{isStage: true, costumes: [], sounds: []}], scenes: [{id: 'dormant', targets: []}]});
async function fixture() {
  const data = encode('Authored media-retention runtime fixture; not executed.');
  const runtime: RuntimeBundle = {manifest: {schemaVersion: 1, id: 'gandi3', version: 'test', entry: 'runtime.js',
    capabilities: ['scenes', 'execution-options', 'packaged-runtime'], notices: 'Authored', distribution: 'verified',
    files: [{path: 'runtime.js', sha256: await sha256(data)}]}, files: [{path: 'runtime.js', data}]};
  return {runtime, configuration: {runtimes: [{id: 'gandi3', load: async () => runtime}]}};
}
function player(bytes: Uint8Array) {
  const host = JSON.parse(new TextDecoder().decode(bytes).split('<script id="block-host-config" type="application/json">')[1].split('</script>')[0]);
  return JSON.parse(host.gameDocument.split('<script id="gandi-packager-config" type="application/json">')[1].split('</script>')[0]).player;
}

it.each([true, false])('exports packagedRuntime=%s through modern, legacy and saved configuration paths', async packagedRuntime => {
  const {configuration} = await fixture(), api = createPackager(configuration);
  const prepared = await api.prepare(await api.inspect(project()), {player: {packagedRuntime}});
  for (const target of ['html', 'zip', 'zip-one-asset']) {
    const artifact = await api.export(prepared, target);
    expect(player(target === 'html' ? artifact.data : unzipSync(artifact.data)['index.html']).packagedRuntime).toBe(packagedRuntime);
  }
  const legacy = createLegacyAPI(configuration), pack = new legacy.Packager(); pack.project = await legacy.loadProject(project());
  pack.options.packagedRuntime = packagedRuntime; pack.options.bakeAudio = false;
  expect(player((await pack.package()).data).packagedRuntime).toBe(packagedRuntime);
  const migrated = parsePackagerSettings(JSON.stringify({...legacy.Packager.DEFAULT_OPTIONS(), packagedRuntime, bakeAudio: false, bakeExtensions: false}));
  expect(migrated.player.packagedRuntime).toBe(packagedRuntime);
  expect(parsePackagerSettings(serializePackagerSettings(migrated)).player.packagedRuntime).toBe(packagedRuntime);
});

it('retains modern defaults and old defaults independently and rejects unsupported old runtimes', async () => {
  expect(defaultPlayerOptions.packagedRuntime).toBe(false);
  const {configuration, runtime} = await fixture(); runtime.manifest.capabilities = ['scenes', 'execution-options'];
  const api = createPackager(configuration), input = await api.inspect(project());
  expect((await api.prepare(input)).options.packagedRuntime).toBe(false);
  await expect(api.prepare(input, {player: {packagedRuntime: true}})).rejects.toMatchObject({code: 'RUNTIME_CAPABILITY'});
  const legacy = createLegacyAPI(configuration), pack = new legacy.Packager(); pack.project = await legacy.loadProject(project());
  expect(pack.options.packagedRuntime).toBe(true);
  await expect(pack.package()).rejects.toMatchObject({code: 'RUNTIME_CAPABILITY'});
  const old = JSON.parse(serializePackagerSettings({player: defaultPlayerOptions, target: 'html', desktop: {}})); delete old.player.packagedRuntime;
  expect(parsePackagerSettings(JSON.stringify(old)).player.packagedRuntime).toBe(false);
  expect(parsePackagerSettings('{"framerate":30,"bakeExtensions":false}').player.packagedRuntime).toBe(true);
  expect(() => parsePackagerSettings('{"framerate":30,"bakeExtensions":false}', {player: {packagedRuntime: [false]}})).toThrow();
});

it.each(['true', 1, null])('rejects invalid media retention value %j', packagedRuntime => {
  expect(() => validatePlayerOptions({packagedRuntime} as any)).toThrow();
  expect(() => parsePackagerSettings(JSON.stringify({framerate: 30, bakeExtensions: false, packagedRuntime}))).toThrow();
});

it('shows the bounded boolean setting and original-asset requirements in both locales', () => {
  for (const locale of ['zh', 'en'] as const) {
    const markup = renderToStaticMarkup(createElement(RuntimeOptions, {locale, value: defaultPlayerOptions, constraints: {packagedRuntime: [false]}, onChange: () => {}}));
    expect(markup).toContain(locale === 'zh' ? '加载后释放原始素材' : 'Release original media');
    expect(markup).toContain(locale === 'zh' ? '读取原始造型/声音' : 'read costumes/sounds');
  }
});
