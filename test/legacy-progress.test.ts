import {readFileSync} from 'node:fs';
import {expect, it, vi} from 'vitest';
import {zipSync} from 'fflate';
import {createLegacyAPI, sha256, type PackagerPlugin, type RuntimeBundle} from '../packages/core/src';

const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
async function setup(plugins: PackagerPlugin[] = []) {
  const data = encode('Authored progress fixture');
  const runtime: RuntimeBundle = {manifest: {schemaVersion: 1, id: 'gandi3', version: 'progress-test', entry: 'runtime.js',
    capabilities: ['scenes', 'execution-options', 'packaged-runtime'], distribution: 'verified', notices: 'Authored fixture',
    files: [{path: 'runtime.js', sha256: await sha256(data)}]}, files: [{path: 'runtime.js', data}]};
  const load = vi.fn(async () => runtime), legacy = createLegacyAPI({runtimes: [{id: 'gandi3', load}], plugins});
  const sound = (path: string) => ({assetId: path.split('.')[0], md5ext: path, dataFormat: path.split('.')[1]});
  const project = zipSync({'project.json': encode({targets: [{isStage: true, sounds: [sound('one.mp3'), sound('two.wav')]}],
    scenes: [{targets: [{isStage: true, sounds: [sound('one.mp3')]}]}]}),
    'one.mp3': new Uint8Array(readFileSync(new URL('./fixtures/audio/stereo.mp3', import.meta.url))),
    'two.wav': new Uint8Array(readFileSync(new URL('./fixtures/audio/stereo.wav', import.meta.url)))});
  const packager = new legacy.Packager(); packager.project = await legacy.loadProject(project);
  return {legacy, packager, load};
}

it('reports real Worker conversions with isolated legacy snapshots and returns matching statistics', async () => {
  const {packager} = await setup(), snapshots: any[] = [], observed: any[] = [];
  packager.addEventListener('audio-conversion', event => {
    const detail = (event as CustomEvent).detail;
    snapshots.push(structuredClone(detail)); observed.push(detail);
    // A consumer may decorate or mutate its event without corrupting later work.
    detail.stats.converted = 999;
  });
  const result = await packager.package();
  expect(snapshots.map(item => item.progress)).toEqual([0, .5, 1]);
  expect(snapshots.map(item => item.stats.scanned)).toEqual([0, 1, 2]);
  expect(snapshots.map(item => item.stats.total)).toEqual([2, 2, 2]);
  expect(snapshots.at(-1).stats).toMatchObject({converted: 2, convertedPCM: 2, convertedNative: 0, convertedADPCM: 0, convertedOpus: 0, failed: 0});
  expect(result.audioConversion).toMatchObject({converted: 2, references: 3});
  expect(result.audioConversionStats).toEqual(snapshots.at(-1).stats);
  expect(packager.audioConversionStats).toEqual(result.audioConversionStats);
  expect(observed[0].stats.scanned).toBe(0);
  result.audioConversionStats.converted = 42;
  expect(packager.audioConversionStats!.converted).toBe(2);
});

it('completes an empty conversion and reports disabled conversions without emitting work', async () => {
  const {legacy} = await setup();
  for (const enabled of [true, false]) {
    const packager = new legacy.Packager(), progress: number[] = [];
    packager.project = await legacy.loadProject(encode({targets: [{isStage: true, sounds: []}]}));
    packager.options.bakeAudio = enabled;
    packager.addEventListener('audio-conversion', event => progress.push((event as CustomEvent).detail.progress));
    const result = await packager.package();
    expect(progress).toEqual(enabled ? [1] : []);
    expect(result.audioConversionStats).toMatchObject({converted: 0, total: 0, skippedReason: enabled ? null : 'disabled'});
    expect(result.costumeBakingStats).toEqual({total: 0, processed: 0, converted: 0, skipped: 0, failed: 0, usages: 0, textureBytes: 0});
  }
});

it('forwards unknown recursive download totals without claiming completion', async () => {
  const plugin: PackagerPlugin = {id: 'authored-extension-download', async prepare(context) {
    for (const completed of [0, 1, 2]) context.onProgress?.({phase: 'assets', message: 'fetch-extensions', completed, total: 0, done: false});
    context.onProgress?.({phase: 'assets', message: 'fetch-extensions', completed: 2, total: 2, done: true});
  }};
  const {packager} = await setup([plugin]), events: any[] = [];
  packager.options.bakeAudio = false;
  packager.addEventListener('fetch-extensions', event => events.push((event as CustomEvent).detail));
  await packager.package();
  expect(events.map(event => event.progress)).toEqual([0, 0, 0, 1]);
  expect(events.map(event => event.indeterminate)).toEqual([true, true, true, false]);
  expect(events.map(event => event.completed)).toEqual([0, 1, 2, 2]);
});

it('aborts from actual conversion events before starting the runtime, including the final event', async () => {
  for (const stopAt of [0, 1]) {
    const {packager, load} = await setup();
    packager.addEventListener('audio-conversion', event => {if ((event as CustomEvent).detail.progress === stopAt) packager.abort();});
    await expect(packager.package()).rejects.toMatchObject({name: 'AbortError'});
    expect(packager.aborted).toBe(true); expect(load).not.toHaveBeenCalled();
  }
});
