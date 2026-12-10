import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {expect, it, vi} from 'vitest';
import {createPackager, defaultPlayerOptions, parsePackagerSettings, serializePackagerSettings, sha256, validateCostumeSettings, type RuntimeBundle} from '../packages/core/src';
import {convertProjectCostumes, type CostumeRasterizer} from '../packages/core/src/costume-conversion';
import {createLegacyAPI} from '../packages/core/src/legacy';

const png = new Uint8Array(readFileSync(new URL('./fixtures/application-icon.png', import.meta.url)));
const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"/>');
const reference = () => ({assetId: 'original', md5ext: 'shapes/original.svg', dataFormat: 'svg', name: 'Keep name', custom: {keep: true}});
async function setup() {
  const data = new TextEncoder().encode('/* costume fixture */');
  const runtime: RuntimeBundle = {manifest: {schemaVersion: 1, id: 'gandi3', version: 'test', entry: 'runtime.js', capabilities: ['scenes', 'execution-options', 'packaged-runtime'],
    files: [{path: 'runtime.js', sha256: await sha256(data)}], notices: 'Fixture', distribution: 'verified'}, files: [{path: 'runtime.js', data}]};
  const load = vi.fn(async () => runtime), api = createPackager({runtimes: [{id: 'gandi3', load}]});
  const project = await api.inspect(new TextEncoder().encode(JSON.stringify({targets: [{isStage: true, costumes: [reference()]}],
    scenes: [{targets: [{isStage: false, costumes: [{...reference(), rotationCenterX: 2, rotationCenterY: -5}]}]}]})));
  project.projectPath = 'nested/project.json'; project.files = new Map([['nested/shapes/original.svg', svg]]);
  return {api, project, load, runtime};
}
function rasterizer(scale: 2 | 4, center?: [number, number]) {
  return {dispose: vi.fn(), rasterize: vi.fn(async () => ({data: png, x: 3, y: -2, width: 32 / scale, height: 32 / scale, metadataCenter: center}))} satisfies CostumeRasterizer;
}

it.each([2, 4] as const)('bakes one shared image at %sx, preserving independent centres and inactive scene references in nested archives', async scale => {
  const {project} = await setup(), tool = rasterizer(scale), progress: number[] = [];
  const stats = await convertProjectCostumes(project, {bake: true, scale}, tool, {onProgress: event => progress.push(event.completed)});
  expect(tool.rasterize).toHaveBeenCalledExactlyOnceWith(svg, scale, 2048);
  expect(stats).toMatchObject({converted: 1, retained: 0, references: 2, inputBytes: svg.length, outputBytes: png.length, textureBytes: 32 * 32 * 4 * 2}); expect(progress).toEqual([0, 1]);
  const first = project.json!.targets[0].costumes[0], second = project.json!.scenes[0].targets[0].costumes[0];
  const id = createHash('md5').update(png).digest('hex');
  expect(first).toMatchObject({assetId: id, md5ext: `shapes/${id}.png`, dataFormat: 'png', bitmapResolution: scale, rotationCenterX: 16 - 3 * scale, rotationCenterY: 16 + 2 * scale, custom: {keep: true}});
  expect(second).toMatchObject({assetId: id, rotationCenterX: -scale, rotationCenterY: -3 * scale});
  expect(project.files.get(`nested/shapes/${id}.png`)).toEqual(png); expect(project.files.get('nested/shapes/original.svg')).toEqual(svg);
  expect(project.analysis.assets.some(asset => asset.path === first.md5ext)).toBe(true);
});

it('honours vector centre comments only for references without an explicit centre', async () => {
  const {project} = await setup(); await convertProjectCostumes(project, {bake: true, scale: 2}, rasterizer(2, [8, 12]));
  expect(project.json!.targets[0].costumes[0]).toMatchObject({rotationCenterX: 10, rotationCenterY: 28});
  expect(project.json!.scenes[0].targets[0].costumes[0]).toMatchObject({rotationCenterX: -2, rotationCenterY: -6});
});

it('isolates nested progress statistics and honours cancellation from the terminal report', async () => {
  const {project} = await setup(), events: any[] = [];
  const stats = await convertProjectCostumes(project, {bake: true, scale: 2}, {dispose() {}, async rasterize() {return {reason: 'paint2-svg'};}}, {
    onProgress(event) {events.push(structuredClone(event)); if (event.conversion?.kind === 'costumes') event.conversion.stats.reasons['injected'] = 9;}
  });
  expect(events.map(event => event.done)).toEqual([false, true]);
  expect(events[0].conversion.stats.retained).toBe(0);
  expect(events[1].conversion.stats.reasons).toEqual({'paint2-svg': 1}); expect(stats.reasons).toEqual({'paint2-svg': 1});
  const controller = new AbortController(), fresh = (await setup()).project;
  await expect(convertProjectCostumes(fresh, {bake: true, scale: 2}, rasterizer(2), {
    signal: controller.signal, onProgress(event) {if (event.done) controller.abort();}
  })).rejects.toMatchObject({name: 'AbortError'});
});

it('passes the configured edge to the isolated rasterizer, clears stale size and updates old md5 aliases', async () => {
  const {project} = await setup(), tool = rasterizer(4);
  const costume = project.json!.targets[0].costumes[0];
  costume.md5 = costume.md5ext; costume.size = [1, 1];
  await convertProjectCostumes(project, {bake: true, scale: 4}, tool, {}, 512);
  expect(tool.rasterize).toHaveBeenCalledExactlyOnceWith(svg, 4, 512);
  expect(costume.md5).toBe(costume.md5ext); expect(costume.size).toBeUndefined();
  expect(costume.name).toBe('Keep name');
});

it('rejects a helper that exceeds either the configured edge or the independent pixel budget', async () => {
  for (const [width, height, limit] of [[1024, 32, 512], [8192, 4096, 16384]]) {
    const {project} = await setup(), data = new Uint8Array(png), view = new DataView(data.buffer);
    view.setUint32(16, width); view.setUint32(20, height);
    const tool: CostumeRasterizer = {dispose() {}, async rasterize() {return {data, x: 0, y: 0, width: width / 2, height: height / 2};}};
    await expect(convertProjectCostumes(project, {bake: true, scale: 2}, tool, {}, limit)).rejects.toMatchObject({code: 'COSTUME_TOOL'});
  }
});

it('retains unsupported or failed assets without changing any metadata, and reports why', async () => {
  for (const result of [{reason: 'paint2-svg'}, new Error('decode')]) {
    const {project} = await setup(), before = structuredClone(project), tool: CostumeRasterizer = {dispose() {}, async rasterize() {if (result instanceof Error) throw result; return result;}};
    const stats = await convertProjectCostumes(project, {bake: true, scale: 2}, tool);
    expect(stats).toMatchObject({converted: 0, retained: 1, references: 0, reasons: {[result instanceof Error ? 'conversion-failed' : result.reason]: 1}});
    expect(project.json).toEqual(before.json); expect(project.files).toEqual(before.files);
  }
});

it('rejects missing assets, path traversal, invalid raster dimensions and filename collisions', async () => {
  const {project} = await setup(); project.files.clear();
  await expect(convertProjectCostumes(project, {bake: true, scale: 2}, rasterizer(2))).rejects.toMatchObject({code: 'MISSING_ASSET'});
  const second = (await setup()).project; second.json!.targets[0].costumes[0].md5ext = '../bad.svg';
  await expect(convertProjectCostumes(second, {bake: true, scale: 2}, rasterizer(2))).rejects.toThrow();
  const third = (await setup()).project;
  await expect(convertProjectCostumes(third, {bake: true, scale: 4}, rasterizer(2))).rejects.toMatchObject({code: 'COSTUME_TOOL'});
  const id = createHash('md5').update(png).digest('hex'); third.files.set(`nested/shapes/${id}.png`, Uint8Array.of(1));
  await expect(convertProjectCostumes(third, {bake: true, scale: 2}, rasterizer(2))).rejects.toMatchObject({code: 'COSTUME_COLLISION'});
});

it('cancels before and after a pending raster without rewriting the source asset or references', async () => {
  const {project} = await setup(), before = structuredClone(project), controller = new AbortController();
  const tool = rasterizer(2); tool.rasterize.mockImplementation(async () => {controller.abort(); return {data: png, x: 0, y: 0, width: 16, height: 16, metadataCenter: undefined};});
  await expect(convertProjectCostumes(project, {bake: true, scale: 2}, tool, {signal: controller.signal})).rejects.toMatchObject({name: 'AbortError'});
  expect(project).toEqual(before);
  await expect(convertProjectCostumes(project, {bake: true, scale: 2}, tool, {signal: controller.signal})).rejects.toMatchObject({name: 'AbortError'});
  expect(tool.rasterize).toHaveBeenCalledTimes(1);
});

it('validates settings and migrates both bake scales through the old and new settings formats', () => {
  expect(validateCostumeSettings()).toEqual({bake: false, scale: 2});
  for (const costumes of [{bake: true, scale: 2}, {bake: true, scale: 4}, {bake: false, scale: 4}] as const) {
    expect(parsePackagerSettings(serializePackagerSettings({player: defaultPlayerOptions, desktop: {}, target: 'html', costumes})).costumes).toEqual(costumes);
    expect(parsePackagerSettings(JSON.stringify({bakeCostumes: costumes.bake, costumeBakeScale: costumes.scale, bakeExtensions: false})).costumes).toEqual(costumes);
  }
  for (const input of [{bake: 'yes', scale: 2}, {bake: true, scale: 3}, {bake: false, scale: 4, url: 'never fetch'}, null, []]) expect(() => validateCostumeSettings(input)).toThrow();
});

it('keeps disabled conversion usable in Node, rejects enabled baking clearly before loading assets/runtime, including the old API', async () => {
  const {api, project, load, runtime} = await setup(), before = structuredClone(project);
  expect((await api.prepare(project)).project).toEqual(before);
  load.mockClear(); await expect(api.prepare(project, {costumes: {bake: true, scale: 4}})).rejects.toMatchObject({code: 'COSTUME_BROWSER_REQUIRED'}); expect(load).not.toHaveBeenCalled();
  expect(project).toEqual(before);
  const legacy = createLegacyAPI({runtimes: [{id: 'gandi3', load: async () => runtime}]}), old = new legacy.Packager();
  old.project = await legacy.loadProject(new TextEncoder().encode('{"targets":[]}')); old.options.bakeCostumes = true; old.options.bakeAudio = false; old.options.costumeBakeScale = 4;
  await expect(old.package()).rejects.toMatchObject({code: 'COSTUME_BROWSER_REQUIRED'});
});

it('omits authoring executables from every exported game, while retaining normal runtime resources and a correct distribution manifest', async () => {
  const {api, project, runtime} = await setup();
  const data = new TextEncoder().encode('/* only for the author tool */'); runtime.files.push({path: 'costume-tool.js', data});
  runtime.manifest.files.push({path: 'costume-tool.js', sha256: await sha256(data)}); runtime.manifest.tools = {costumes: 'costume-tool.js'};
  const prepared = await api.prepare(project);
  const {unzipSync} = await import('fflate');
  for (const target of ['html', 'zip', 'zip-one-asset']) {
    const artifact = await api.export(prepared, target), files = target === 'html' ? undefined : unzipSync(artifact.data);
    const html = new TextDecoder().decode(files?.['index.html'] || artifact.data);
    const host = JSON.parse(html.match(/<script id="block-host-config" type="application\/json">(.*?)<\/script>/s)![1]);
    expect(host.resources.some((file: any) => file.path === 'costume-tool.js')).toBe(false);
    expect(host.resources.some((file: any) => file.path === 'runtime.js')).toBe(true);
    if (files) {expect(files['costume-tool.js']).toBeUndefined(); const manifest = JSON.parse(new TextDecoder().decode(files['runtime-manifest.json'])); expect(manifest.tools).toBeUndefined(); expect(manifest.files).toHaveLength(1);}
  }
});
