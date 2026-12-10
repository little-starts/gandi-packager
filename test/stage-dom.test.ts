import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {parseFragment} from 'parse5';
import {unzipSync} from 'fflate';
import {expect, it} from 'vitest';
import {createLegacyAPI, createPackager, defaultPlayerOptions, parsePackagerSettings, serializePackagerSettings,
  sha256, validatePlayerOptions, type RuntimeBundle} from '../packages/core/src';
import {StageSurface, stageSurfaceClasses} from '../packages/player/src/StageSurface';
import {RuntimeOptions} from '../packages/ui/src/RuntimeOptions';

const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
function nodes(root: any): any[] {return [root, ...(root.childNodes || []).flatMap(nodes)];}
const attr = (node: any, name: string) => node.attrs?.find((item: any) => item.name === name)?.value;
const has = (node: any, name: string) => (attr(node, 'class') || '').split(' ').includes(name);
function surface(enabled: boolean) {
  return parseFragment(renderToStaticMarkup(createElement(StageSurface, {enabled,
    canvas: createElement('canvas', {id: 'authored-render-canvas', width: 640, height: 360, tabIndex: 0}),
    overlays: createElement('div', {id: 'authored-original-gui', className: 'bp-overlays'}, 'Original GUI fixture')})));
}

it('leaves the default surface flat and exposes only one actual render canvas', () => {
  const root = surface(false), list = nodes(root);
  expect(root.childNodes.map((node: any) => node.nodeName)).toEqual(['canvas', 'div']);
  expect(list.filter(node => node.nodeName === 'canvas')).toHaveLength(1);
  expect(list.some(node => attr(node, 'id') === 'stage-canvas-wrapper')).toBe(false);
});

it('places the same canvas and original GUI inside historical selector ancestors with passive frame/drag layers', () => {
  const list = nodes(surface(true));
  const canvas = list.find(node => attr(node, 'id') === 'authored-render-canvas');
  const gui = list.find(node => attr(node, 'id') === 'authored-original-gui');
  const wrapper = list.find(node => attr(node, 'id') === 'stage-canvas-wrapper');
  const stage = list.find(node => has(node, stageSurfaceClasses.stage));
  expect(nodes(wrapper)).toContain(canvas); expect(nodes(wrapper)).toContain(gui);
  expect(nodes(stage)).toContain(canvas); expect(nodes(stage)).toContain(gui);
  expect(has(stage, stageSurfaceClasses.playerOnly)).toBe(true);
  expect(canvas.parentNode.parentNode).toBe(stage);
  expect(has(gui.parentNode, stageSurfaceClasses.monitors)).toBe(true);
  expect(attr(canvas, 'width')).toBe('640'); expect(attr(canvas, 'tabindex')).toBe('0');
  expect(list.filter(node => attr(node, 'id') === 'authored-original-gui')).toHaveLength(1);
  const dragging = list.find(node => has(node, stageSurfaceClasses.dragging));
  expect(dragging.nodeName).toBe('canvas'); expect(attr(dragging, 'width')).toBe('0'); expect(attr(dragging, 'height')).toBe('0');
  expect(attr(dragging, 'aria-hidden')).toBe('true'); expect(attr(dragging, 'tabindex')).toBeUndefined();
  expect(list.filter(node => node.nodeName === 'canvas')).toHaveLength(2);
  for (const role of ['canvasWrapper', 'wrapper', 'stage', 'monitors', 'frames', 'frame', 'overlays', 'bottom'] as const) {
    expect(list.filter(node => has(node, stageSurfaceClasses[role]))).toHaveLength(1);
  }
});

async function runtime(supports = true) {
  const data = encode('Authored nonexecuting stage DOM runtime fixture');
  const bundle: RuntimeBundle = {manifest: {schemaVersion: 1, id: 'gandi3', version: 'authored', entry: 'runtime.js',
    capabilities: ['scenes', 'execution-options', 'packaged-runtime', ...(supports ? ['player-stage-dom'] : [])],
    files: [{path: 'runtime.js', sha256: await sha256(data)}], distribution: 'verified', notices: 'Authored fixture'}, files: [{path: 'runtime.js', data}]};
  return {runtimes: [{id: 'gandi3' as const, load: async () => bundle}]};
}
function player(data: Uint8Array) {
  const all = nodes(parseFragment(new TextDecoder().decode(data)));
  const host = JSON.parse(all.find(node => attr(node, 'id') === 'block-host-config').childNodes[0].value);
  const guest = nodes(parseFragment(host.gameDocument)).find(node => attr(node, 'id') === 'gandi-packager-config');
  return JSON.parse(guest.childNodes[0].value).player;
}

it.each([false, true])('preserves playerStageCompatibility=%s through modern/legacy exports and both settings formats', async value => {
  const configuration = await runtime(), api = createPackager(configuration);
  const bytes = encode({targets: [{isStage: true}], scenes: [{id: 'inactive', targets: []}]});
  const prepared = await api.prepare(await api.inspect(bytes), {player: {playerStageCompatibility: value}});
  for (const target of ['html', 'zip', 'zip-one-asset']) {
    const artifact = await api.export(prepared, target);
    expect(player(target === 'html' ? artifact.data : unzipSync(artifact.data)['index.html']).playerStageCompatibility).toBe(value);
  }
  const legacy = createLegacyAPI(configuration), old = new legacy.Packager();
  old.project = await legacy.loadProject(bytes); old.options.playerStageCompatibility = value; old.options.bakeAudio = false;
  expect(player((await old.package()).data).playerStageCompatibility).toBe(value);
  const saved = parsePackagerSettings(JSON.stringify({playerStageCompatibility: value, bakeExtensions: false}));
  expect(saved.player.playerStageCompatibility).toBe(value);
  expect(parsePackagerSettings(serializePackagerSettings(saved)).player.playerStageCompatibility).toBe(value);
});

it('keeps defaults disabled and rejects an enabled request for an older runtime', async () => {
  expect(defaultPlayerOptions.playerStageCompatibility).toBe(false);
  const configuration = await runtime(false), api = createPackager(configuration), input = await api.inspect(encode({targets: []}));
  await expect(api.prepare(input)).resolves.toMatchObject({options: {playerStageCompatibility: false}});
  await expect(api.prepare(input, {player: {playerStageCompatibility: true}})).rejects.toMatchObject({code: 'RUNTIME_CAPABILITY'});
  const document = JSON.parse(serializePackagerSettings({player: defaultPlayerOptions, target: 'html', desktop: {}}));
  delete document.player.playerStageCompatibility;
  expect(parsePackagerSettings(JSON.stringify(document)).player.playerStageCompatibility).toBe(false);
  expect(() => parsePackagerSettings('{"playerStageCompatibility":true,"bakeExtensions":false}', {player: {playerStageCompatibility: [false]}})).toThrow();
});

it.each(['true', 1, null])('rejects a nonboolean historical DOM option: %j', value => {
  expect(() => validatePlayerOptions({playerStageCompatibility: value} as any)).toThrow();
  expect(() => parsePackagerSettings(JSON.stringify({playerStageCompatibility: value, bakeExtensions: false}))).toThrow();
});

it('offers the capability constrained setting in both locales', () => {
  for (const locale of ['zh', 'en'] as const) {
    const markup = renderToStaticMarkup(createElement(RuntimeOptions, {locale, value: defaultPlayerOptions,
      constraints: {playerStageCompatibility: [false]}, onChange: () => {}}));
    const root = parseFragment(markup), labels = nodes(root).filter(node => node.nodeName === 'label');
    const label = labels.find(node => node.childNodes.filter((child: any) => child.nodeName === '#text').map((child: any) => child.value).join('').includes(locale === 'zh' ? '兼容旧播放器舞台 DOM' : 'Historical player stage DOM compatibility'));
    expect(label).toBeDefined(); expect(attr(nodes(label).find(node => node.nodeName === 'input'), 'disabled')).toBe('');
  }
});
