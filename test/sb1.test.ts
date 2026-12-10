import {expect, it, vi} from 'vitest';
import {unzipSync} from 'fflate';
import {inspect, createPackager, createLegacyAPI, sha256, type RuntimeBundle} from '../packages/core/src';
import {projectArchive} from '../packages/core/src/project';
import {sb1Fixture} from './fixtures/sb1.mjs';

async function api() {
  const bytes = new TextEncoder().encode('authored runtime');
  const runtime: RuntimeBundle = {manifest: {schemaVersion: 1, id: 'gandi3', version: 'test', entry: 'runtime.js', capabilities: ['execution-options', 'packaged-runtime'],
    files: [{path: 'runtime.js', sha256: await sha256(bytes)}], notices: 'Authored', distribution: 'verified'}, files: [{path: 'runtime.js', data: bytes}]};
  const configuration = {runtimes: [{id: 'gandi3', load: async () => runtime}]};
  return {packager: createPackager(configuration), configuration};
}
const decode = (bytes: Uint8Array) => JSON.parse(new TextDecoder().decode(bytes));

it.each(['ScratchV01', 'ScratchV02'])('decodes %s in the project Worker, retaining original input and local media', async version => {
  const bytes = sb1Fixture(version), original = bytes.slice(), project = await inspect(bytes);
  expect(bytes).toEqual(original); expect(project.original).toEqual(original); expect(project.format).toBe('sb1');
  expect(project.projectPath).toBe('project.json'); expect(project.analysis.targets).toBe(2); expect(project.analysis.assets).toHaveLength(3);
  expect(project.json?.variables).toEqual([{name: 'progress', value: 0, isPersistent: false}]);
  expect(project.json?.scripts[0][2][0]).toEqual(['whenGreenFlag']);
  expect([...project.files.keys()].sort()).toEqual(['0.png', '0.wav', '1.png', 'project.json']);
  expect([...project.files.get('0.png')!.slice(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
  expect(new DataView(project.files.get('0.wav')!.buffer).getUint32(24, true)).toBe(22050);
  const archive = unzipSync(await projectArchive(project)); expect(decode(archive['project.json']).children[0].objName).toBe('SB1 sprite');
  expect(archive['0.wav']).toEqual(project.files.get('0.wav')); expect(archive['1.png']).toEqual(project.files.get('1.png'));
});

it('converts SB1 audio through the existing SDK without fetching assets or mutating caller data', async () => {
  const {packager} = await api(), input = await inspect(sb1Fixture()), original = structuredClone(input), resolveAsset = vi.fn();
  const prepared = await packager.prepare(input, {audio: {enabled: true, sampleRate: 24000}, resolveAsset});
  expect(resolveAsset).not.toHaveBeenCalled(); expect(input).toEqual(original); expect(prepared.audioConversion?.converted).toBe(1);
  const files = unzipSync(prepared.archive), document = decode(files['project.json']), sound = document.sounds[0];
  expect(sound.rate).toBe(24000); expect(new DataView(files[sound.soundID + '.wav'].buffer).getUint32(24, true)).toBe(24000);
  expect(files['0.wav']).toEqual(original.files.get('0.wav'));
});

it('decodes compressed Squeak pixels into the same PNGs as uncompressed bitmaps', async () => {
  const raw = await inspect(sb1Fixture()), compressed = await inspect(sb1Fixture('ScratchV02', {compressed: true}));
  expect(compressed.files.get('0.png')).toEqual(raw.files.get('0.png')); expect(compressed.files.get('1.png')).toEqual(raw.files.get('1.png'));
});

it.each(['badRun', 'hugeBitmap', 'truncatedRun', 'hugeDimensions', 'mismatchedDimensions'] as const)('rejects %s media before upstream decompression', async option => {
  await expect(inspect(sb1Fixture('ScratchV02', {[option]: true}), {signal: AbortSignal.timeout(5000)})).rejects.toMatchObject({code: option.startsWith('huge') ? 'PROJECT_SIZE' : 'INVALID_SB1'});
});

it.each(['html', 'zip', 'zip-one-asset'])('exports decoded SB1 with a complete SB2 payload in %s', async target => {
  const {packager} = await api(), prepared = await packager.prepare(await inspect(sb1Fixture())), artifact = await packager.export(prepared, target);
  const outer = target === 'html' ? undefined : unzipSync(artifact.data), html = new TextDecoder().decode(outer?.['index.html'] || artifact.data);
  const host = JSON.parse(html.match(/<script id="block-host-config" type="application\/json">(.*?)<\/script>/s)![1]);
  const guest = JSON.parse(host.gameDocument.match(/<script id="gandi-packager-config" type="application\/json">(.*?)<\/script>/s)![1]);
  const resource = (path: string) => outer ? outer[path] : new Uint8Array(Buffer.from(host.resources.find((r: {path: string}) => r.path === path).data, 'base64'));
  if (target === 'zip') expect(guest.project.files.map((f: {name: string}) => f.name)).toContain('0.wav');
  else {expect(guest.project.resource).toBe('project.sb2'); expect(unzipSync(resource('project.sb2'))).toEqual(unzipSync(prepared.archive));}
});

it('supports legacy loading, stage-variable analysis and default audio baking for SB1', async () => {
  const {configuration} = await api(), legacy = createLegacyAPI(configuration), loaded = await legacy.loadProject(sb1Fixture());
  expect(loaded.type).toBe('blob'); expect(loaded.analysis.stageVariables).toEqual([{name: 'progress', isCloud: false}]);
  expect(loaded.analysis.targets).toBe(2); expect(unzipSync(new Uint8Array(loaded.arrayBuffer))['0.wav']).toBeDefined();
  const instance = new legacy.Packager(); instance.project = loaded;
  expect(instance.options.bakeAudio).toBe(true); const artifact = await instance.package();
  const html = new TextDecoder().decode(artifact.data), host = JSON.parse(html.match(/<script id="block-host-config" type="application\/json">(.*?)<\/script>/s)![1]);
  const entry = host.resources.find((r: {path: string}) => r.path === 'project.sb3'), files = unzipSync(Buffer.from(entry.data, 'base64'));
  expect(decode(files['project.json']).sounds[0].rate).toBe(48000);
});

it.each(['version', 'header', 'truncated', 'info-size', 'object-count', 'trailing'])('rejects malformed SB1 (%s), then accepts a valid project', async kind => {
  let bytes = sb1Fixture(); const view = new DataView(bytes.buffer);
  if (kind === 'version') bytes[9] = 57;
  if (kind === 'header') bytes[14] = 0;
  if (kind === 'truncated') bytes = bytes.slice(0, -1);
  if (kind === 'info-size') view.setUint32(10, 0xffffffff);
  if (kind === 'object-count') view.setUint32(24, 0xffffffff);
  if (kind === 'trailing') bytes = new Uint8Array([...bytes, 1]);
  await expect(inspect(bytes)).rejects.toMatchObject({code: 'INVALID_SB1'});
  expect((await inspect(sb1Fixture())).analysis.targets).toBe(2);
});

it('terminates an SB1 inspection in its Worker and can retry the same caller-owned bytes', async () => {
  const bytes = sb1Fixture(), original = bytes.slice(), controller = new AbortController();
  await expect(inspect(bytes, {signal: controller.signal, onProgress: event => {if (event.phase === 'read' && event.message === 'extract-project') controller.abort();}})).rejects.toMatchObject({name: 'AbortError'});
  expect(bytes).toEqual(original); expect((await inspect(bytes)).analysis.targets).toBe(2);
});
