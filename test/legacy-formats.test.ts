import {expect, it, vi} from 'vitest';
import {unzipSync, zipSync} from 'fflate';
import {createPackager, createLegacyAPI, inspect, sha256, type RuntimeBundle} from '../packages/core/src';
import {runtimeProjectFiles} from '../packages/core/src/project-layout';
import {resolveProjectAssets} from '../packages/core/src/project-assets';

const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
const decode = (bytes: Uint8Array) => JSON.parse(new TextDecoder().decode(bytes));
const svg = encode('authored image'), wave = encode('authored sound'), textLayer = encode('authored text');
const old = () => ({objName: 'Stage', scripts: [], costumes: [{costumeName: 'Backdrop', baseLayerID: 0, baseLayerMD5: 'back.svg'}],
  sounds: [{soundName: 'Tone', soundID: 0, md5: 'tone.WAV'}], children: [{objName: 'Sprite', costumes: [
    {costumeName: 'Label', baseLayerID: 1, baseLayerMD5: 'label.png', textLayerID: 0, textLayerMD5: 'text.png'}], scripts: []},
    {cmd: 'getVar:', param: 'score'}], info: {}, custom: {retained: [0, false, 'ok']}});
async function api() {
  const bytes = encode('authored runtime');
  const runtime: RuntimeBundle = {manifest: {schemaVersion: 1, id: 'gandi3', version: 'test', entry: 'runtime.js', capabilities: ['execution-options', 'packaged-runtime'],
    files: [{path: 'runtime.js', sha256: await sha256(bytes)}], notices: 'Authored', distribution: 'verified'}, files: [{path: 'runtime.js', data: bytes}]};
  const configuration = {runtimes: [{id: 'gandi3', load: async () => runtime}]};
  return {packager: createPackager(configuration), configuration};
}

it('analyzes SB2 stage/sprites, numbered assets and a zero-ID text layer without treating a watcher as a target', async () => {
  const project = await inspect(encode(old()));
  expect(project.analysis.targets).toBe(2);
  expect(project.analysis.assets).toEqual([
    {path: 'back.svg', archivePath: '0.svg', source: '$.costumes[0].baseLayerMD5'},
    {path: 'tone.WAV', archivePath: '0.wav', source: '$.sounds[0].md5'},
    {path: 'label.png', archivePath: '1.png', source: '$.children[0].costumes[0].baseLayerMD5'},
    {path: 'text.png', archivePath: '0.png', source: '$.children[0].costumes[0].textLayerMD5'}
  ]);
});

it('keeps numbered archive bytes authoritative and supplies collision-free runtime IDs with a usable text layer', async () => {
  const json = old(), project = await inspect(zipSync({'project.json': encode(json), '0.svg': svg, '0.wav': wave, '1.png': svg, '0.png': textLayer,
    'back.svg': encode('different remote bytes'), '2.svg': encode('unused file')}));
  const resolveAsset = vi.fn(); await resolveProjectAssets(project, {resolveAsset}); expect(resolveAsset).not.toHaveBeenCalled();
  const files = runtimeProjectFiles(project), runtime = decode(files.get('project.json')!);
  expect(files.get(runtime.costumes[0].baseLayerID + '.svg')).toEqual(svg);
  expect(files.get(runtime.sounds[0].soundID + '.wav')).toEqual(wave);
  const costume = runtime.children[0].costumes[0];
  expect(costume.textLayerID).toBeGreaterThan(0); expect(files.get(costume.textLayerID + '.png')).toEqual(textLayer);
  expect(files.get('2.svg')).toEqual(encode('unused file')); expect(project.json).toEqual(json);
  expect(runtime.custom).toEqual(json.custom); expect(runtime.children[0].scripts).toEqual(json.children[0].scripts);
});

it('resolves each remote SB2 hash when IDs are absent or share the server sentinel -1', async () => {
  const json = old(); json.costumes[0].baseLayerID = -1; json.children[0].costumes![0].baseLayerID = -1;
  json.children[0].costumes!.push({...json.children[0].costumes![0], baseLayerMD5: 'other.png'});
  const project = await inspect(encode(json)), calls: string[] = [];
  await resolveProjectAssets(project, {resolveAsset: async reference => {calls.push(reference.path); return encode(reference.path);}});
  expect(new Set(calls)).toEqual(new Set(['back.svg', 'tone.WAV', 'label.png', 'text.png', 'other.png']));
  const files = runtimeProjectFiles(project), runtime = decode(files.get('project.json')!);
  const [first, second] = runtime.children[0].costumes;
  expect(first.baseLayerID).not.toBe(second.baseLayerID);
  expect(files.get(first.baseLayerID + '.png')).toEqual(encode('label.png'));
  expect(files.get(second.baseLayerID + '.png')).toEqual(encode('other.png'));
  expect(project.json).toEqual(json);
  const missing = old(); delete (missing.costumes[0] as {baseLayerID?: number}).baseLayerID;
  const noID = await inspect(encode(missing)); await resolveProjectAssets(noID, {resolveAsset: async () => svg});
  expect(decode(runtimeProjectFiles(noID).get('project.json')!).costumes[0].baseLayerID).toBeGreaterThan(0);
});

it('handles padded numeric IDs and shared zero-ID bitmap/text bytes without an absent runtime file', async () => {
  const json = {objName: 'Stage', costumes: [{baseLayerID: '00', baseLayerMD5: 'shared.png', textLayerID: 0, textLayerMD5: 'shared.png'}]};
  const input = await inspect(zipSync({'project.json': encode(json), '00.png': svg, '0.png': svg}));
  const files = runtimeProjectFiles(input), output = decode(files.get('project.json')!).costumes[0];
  expect(output.textLayerID).toBeGreaterThan(0);
  expect(files.get(output.baseLayerID + '.png')).toEqual(svg); expect(files.get(output.textLayerID + '.png')).toEqual(svg);
});

it('rejects missing SB2 assets before loading a runtime, supports cancellation and retains caller input', async () => {
  const {packager} = await api(), input = await inspect(encode(old()));
  await expect(packager.prepare(input)).rejects.toMatchObject({code: 'MISSING_ASSET'});
  const controller = new AbortController();
  await expect(packager.prepare(input, {signal: controller.signal, resolveAsset: async () => {controller.abort(); return svg;}})).rejects.toMatchObject({name: 'AbortError'});
  expect(input.files.size).toBe(1); expect(input.json).toEqual(old());
});

it.each(['html', 'zip', 'zip-one-asset'])('supplies the same complete root layout for wrapped SB2 in %s', async target => {
  const {packager} = await api(), json = old(), source = {'outer/inner/project.json': encode(json), 'outer/inner/0.svg': svg,
    'outer/inner/0.wav': wave, 'outer/inner/1.png': svg, 'outer/inner/0.png': textLayer, 'outer/inner/library/unused.bin': wave, 'notes.txt': textLayer};
  const input = await inspect(zipSync(source)), prepared = await packager.prepare(input), artifact = await packager.export(prepared, target);
  const outer = target === 'html' ? undefined : unzipSync(artifact.data), html = new TextDecoder().decode(outer?.['index.html'] || artifact.data);
  const host = JSON.parse(html.match(/<script id="block-host-config" type="application\/json">(.*?)<\/script>/s)![1]);
  const guest = JSON.parse(host.gameDocument.match(/<script id="gandi-packager-config" type="application\/json">(.*?)<\/script>/s)![1]);
  const resource = (path: string): Uint8Array => {const entry = host.resources.find((entry: {path: string}) => entry.path === path); return outer ? outer[path] : new Uint8Array(Buffer.from(entry.data, 'base64'));};
  const files = guest.project.resource ? unzipSync(resource(guest.project.resource)) : Object.fromEntries(guest.project.files.map((file: {name: string; resource: string}) => [file.name, resource(file.resource)]));
  expect(files).toEqual(unzipSync(prepared.archive));
  expect(files['library/unused.bin']).toEqual(wave); expect(decode(files['outer/inner/project.json'])).toEqual(json);
  for (const [name, bytes] of Object.entries(source)) expect(files[name]).toEqual(bytes);
  expect(input.files.has('project.json')).toBe(false); expect(input.json).toEqual(json);
});

it('normalizes arbitrarily wrapped SB3/library paths and rejects ambiguous aliases without overwriting files', async () => {
  const json = {targets: [{isStage: true, costumes: [{md5ext: 'image.svg'}]}], gandi: {assets: [{md5ext: 'library/data.json'}]}};
  const input = await inspect(zipSync({'a/b/c/project.json': encode(json), 'a/b/c/image.svg': svg, 'a/b/c/library/data.json': wave, 'README.txt': textLayer}));
  const files = runtimeProjectFiles(input);
  expect(decode(files.get('project.json')!)).toEqual(json); expect(files.get('library/data.json')).toEqual(wave);
  input.files.set('image.svg', encode('conflicting bytes'));
  expect(() => runtimeProjectFiles(input)).toThrowError(expect.objectContaining({code: 'PROJECT_PATH_COLLISION'}));
  expect(input.files.get('image.svg')).toEqual(encode('conflicting bytes'));
});

it('carries normalized SB2 bytes through the existing legacy load/package API', async () => {
  const {configuration} = await api(), legacy = createLegacyAPI(configuration, {resolveAsset: async () => svg});
  const loaded = await legacy.loadProject(encode(old()));
  expect(loaded.type).toBe('blob'); expect(loaded.analysis.targets).toBe(2);
  const packager = new legacy.Packager(); packager.project = loaded; packager.options.bakeAudio = false;
  expect((await packager.package()).data.byteLength).toBeGreaterThan(0);
});

it('reimports normalized wrapped archives through the legacy API using the authoritative root document', async () => {
  const {configuration, packager} = await api(), json = old();
  const input = zipSync({'outer/inner/project.json': encode(json), 'outer/inner/0.svg': svg, 'outer/inner/0.wav': wave, 'outer/inner/1.png': svg, 'outer/inner/0.png': textLayer});
  const legacy = createLegacyAPI(configuration), loaded = await legacy.loadProject(input), reimported = await inspect(new Uint8Array(loaded.arrayBuffer));
  expect(reimported.projectPath).toBe('project.json'); expect(reimported.files.has('outer/inner/project.json')).toBe(true);
  expect([...runtimeProjectFiles(reimported).keys()].sort()).toEqual([...reimported.files.keys()].sort());
  expect((await packager.prepare(reimported)).archive.length).toBeGreaterThan(0);
  const instance = new legacy.Packager(); instance.project = loaded; instance.options.bakeAudio = false;
  expect((await instance.package()).data.length).toBeGreaterThan(0);
  await expect(inspect(zipSync({'one/project.json': encode(json), 'two/project.json': encode(json)}))).rejects.toMatchObject({code: 'PROJECT_JSON'});
});

it.each(['../image.svg', '/image.svg', 'image.svg?secret'])('validates old asset paths rather than passing them to a resolver: %s', async path => {
  const json = old(); json.costumes[0].baseLayerMD5 = path;
  await expect(inspect(encode(json))).rejects.toMatchObject({code: path.includes('?') ? 'LEGACY_ASSET_REFERENCE' : 'UNSAFE_PATH'});
});
