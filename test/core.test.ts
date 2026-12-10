import {describe, expect, it} from 'vitest';
import {unzipSync, zipSync} from 'fflate';
import {createPackager, inspect, sha256, type RuntimeBundle} from '../packages/core/src/index';
import {assetMD5} from '../packages/core/src/asset-md5';

const encode = (data: unknown) => new TextEncoder().encode(JSON.stringify(data));
const stage = {isStage: true, name: 'Stage', variables: {}, lists: {}, broadcasts: {}, blocks: {}, costumes: [], sounds: []};
async function runtime(): Promise<RuntimeBundle> {
  const data = new TextEncoder().encode('globalThis.loaded=true; /* </script> */');
  return {manifest: {schemaVersion: 1, id: 'gandi3', version: 'test', entry: 'runtime.js', capabilities: ['scenes', 'library', 'tilemap'],
    files: [{path: 'runtime.js', sha256: await sha256(data)}], notices: 'Test runtime, authored for tests', distribution: 'verified'},
    files: [{path: 'runtime.js', data}]};
}
const packager = () => createPackager({runtimes: [{id: 'gandi3', load: runtime}]});

describe('independent packaging contract', () => {
  it('preserves inactive scenes, unknown fields and binary assets through ZIP export', async () => {
    const project = {targets: [stage], scenes: [{id: 'first', targets: [stage]}, {id: 'second', targets: [{...stage, costumes: [{md5ext: 'scene.svg'}]}]}],
      gandi: {library: {files: [{assetId: 'loose', dataFormat: 'json'}]}}, futureField: {value: 42}, meta: {editor: 'gandi3'}};
    const input = await inspect(zipSync({'project.json': encode(project), 'scene.svg': new TextEncoder().encode('<svg/>'), 'loose.json': encode({answer: 42})}));
    expect(input.analysis.scenes).toBe(2);
    const engine = packager();
    const prepared = await engine.prepare(input);
    const exported = await engine.export(prepared, 'zip');
    const files = unzipSync(exported.data);
    expect(files['project.sb3']).toBeUndefined();
    expect(JSON.parse(new TextDecoder().decode(files['project/project.json']))).toEqual(project);
    expect(files['project/loose.json']).toEqual(encode({answer: 42}));
    expect(files['runtime.js']).toBeDefined();
  });

  it('never silently substitutes a generic VM for Gandi 3', async () => {
    const input = await inspect(encode({targets: [stage], meta: {editor: 'gandi3'}}));
    await expect(packager().prepare(input, {runtime: 'scratch'})).rejects.toMatchObject({code: 'RUNTIME_MISMATCH'});
  });

  it('runs an ordinary Scratch file with the configured Gandi 3 runtime', async () => {
    const input = await inspect(encode({targets: [stage]}));
    const prepared = await packager().prepare(input);
    expect(prepared.runtime.manifest.id).toBe('gandi3');
    expect(JSON.parse(new TextDecoder().decode(unzipSync(prepared.archive)['project.json']))).toEqual({targets: [stage]});
  });

  it('exports web hosts without account access and keeps game code inside the guest document', async () => {
    const prepared = await packager().prepare(await inspect(encode({targets: [stage]})));
    for (const target of ['html', 'zip']) {
      const result = await packager().export(prepared, target);
      const html = new TextDecoder().decode(target === 'html' ? result.data : unzipSync(result.data)['index.html']);
      const config = JSON.parse(html.match(/<script id="block-host-config" type="application\/json">(.*?)<\/script>/s)![1]);
      expect(config.desktop).toBe(false);
      expect(config.gameDocument).toContain('gandi-packager-config');
      expect(html).not.toContain('id="gandi-packager-config"');
    }
  });

  it('checks assets in inactive scenes, supports resolution and leaves inspected input intact', async () => {
    const input = await inspect(encode({targets: [stage], scenes: [{targets: [{...stage, costumes: [{md5ext: 'missing.svg'}]}]}]}));
    await expect(packager().prepare(input)).rejects.toMatchObject({code: 'MISSING_ASSET'});
    const result = await packager().prepare(input, {resolveAsset: async () => new TextEncoder().encode('<svg/>')});
    expect(unzipSync(result.archive)['missing.svg']).toBeDefined();
    expect(input.files.has('missing.svg')).toBe(false);
  });

  it('fills omitted Gandi library files through the resolver and checks content-addressed names', async () => {
    const bytes = new TextEncoder().encode('{"icon":true}'), md5 = assetMD5(bytes);
    const input = await inspect(encode({targets: [stage], gandi: {assets: [{assetId: md5, name: 'Icon', md5ext: `${md5}.json`, dataFormat: 'json'}]}}));
    await expect(packager().prepare(input)).rejects.toMatchObject({code: 'MISSING_ASSET'});
    const result = await packager().prepare(input, {resolveAsset: async reference => {expect(reference.path).toBe(`${md5}.json`); return bytes;}});
    expect(unzipSync(result.archive)[`${md5}.json`]).toEqual(bytes);
    await expect(packager().prepare(input, {resolveAsset: async () => new TextEncoder().encode('other')})).rejects.toMatchObject({code: 'ASSET_INTEGRITY'});
    await expect(packager().prepare(input, {resolveAsset: async () => 'text' as never})).rejects.toMatchObject({code: 'MISSING_ASSET'});
  });

  it('rejects tampered runtime bytes before output', async () => {
    const input = await inspect(encode({targets: [stage], meta: {editor: 'gandi3'}}));
    const broken = await runtime(); broken.files[0].data = new Uint8Array([1]);
    const engine = createPackager({runtimes: [{id: 'gandi3', load: async () => broken}]});
    await expect(engine.prepare(input)).rejects.toMatchObject({code: 'RUNTIME_INTEGRITY'});
  });

  it('rejects unsupported player settings instead of silently changing exported behavior', async () => {
    const input = await inspect(encode({targets: [stage]}));
    const bundle = await runtime();
    bundle.manifest.id = 'scratch';
    bundle.manifest.playerOptions = {compiler: [false], width: [480], framerate: [30, 60]};
    const engine = createPackager({runtimes: [{id: 'scratch', load: async () => bundle}]});
    await expect(engine.prepare(input, {runtime: 'scratch', player: {compiler: true}})).rejects.toMatchObject({code: 'UNSUPPORTED_OPTION'});
    await expect(engine.prepare(input, {runtime: 'scratch', player: {width: 640}})).rejects.toMatchObject({code: 'UNSUPPORTED_OPTION'});
    await expect(engine.prepare(input, {runtime: 'scratch', player: {framerate: 24}})).rejects.toMatchObject({code: 'UNSUPPORTED_OPTION'});
    const result = await engine.prepare(input, {runtime: 'scratch', player: {framerate: 60}});
    expect(result.options.framerate).toBe(60);
    expect(result.options.compiler).toBe(false);
  });

  it('escapes hostile titles/configuration and keeps script payload out of HTML raw text', async () => {
    const input = await inspect(encode({targets: [stage], meta: {editor: 'gandi3'}}));
    const prepared = await packager().prepare(input, {player: {title: '</script><img src=x onerror=alert(1)>'}});
    const output = await packager().export(prepared);
    const html = new TextDecoder().decode(output.data);
    expect(html).not.toContain('<img src=x');
    expect(html).not.toContain('/* </script> */');
    expect(html).toContain('data:text/javascript;base64,');
  });

  it('rejects path traversal and cancelled tasks', async () => {
    await expect(inspect(zipSync({'../project.json': encode({targets: [stage]})}))).rejects.toMatchObject({code: 'UNSAFE_PATH'});
    const controller = new AbortController(); controller.abort();
    await expect(inspect(encode({targets: [stage]}), {signal: controller.signal})).rejects.toMatchObject({name: 'AbortError'});
  });
});
