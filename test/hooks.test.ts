import {describe, expect, it} from 'vitest';
import {unzipSync, zipSync} from 'fflate';
import {createElectronTarget, createPackager, sha256, type PackagerPlugin, type RuntimeBundle} from '../packages/core/src';

const encode = (text: string) => new TextEncoder().encode(text);
const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

async function runtimeBundle(): Promise<RuntimeBundle> {
  const entry = encode('/* fixture runtime */');
  return {
    manifest: {
      schemaVersion: 1, id: 'scratch', version: '1.0.0', entry: 'runtime.js',
      capabilities: [], files: [{path: 'runtime.js', sha256: await sha256(entry), mediaType: 'text/javascript'}],
      notices: 'Fixture runtime', distribution: 'verified'
    },
    files: [{path: 'runtime.js', data: entry, mediaType: 'text/javascript'}]
  };
}

describe('External injection & post-processing hooks', () => {
  it('injects styles, scripts, fragments, data and extra files via PrepareOptions.inject', async () => {
    const runtime = await runtimeBundle();
    const packager = createPackager({runtimes: [{id: 'scratch', load: async () => runtime}]});
    const inspected = await packager.inspect(encode(JSON.stringify({targets: [{isStage: true}]})));
    const prepared = await packager.prepare(inspected, {
      inject: {
        styles: ['.custom-hook{color:red}'],
        scripts: ['window.__injectedHook = true;'],
        headHtml: '<meta name="custom-meta" content="ok">',
        bodyHtml: '<div id="custom-mount"></div>',
        data: {channel: 'alpha', version: 2},
        files: {'extra/info.json': '{"ok":true}'}
      }
    });

    const htmlArtifact = await packager.export(prepared, 'html');
    const html = decode(htmlArtifact.data);
    expect(html).toContain('.custom-hook{color:red}');
    expect(html).toContain('name="custom-meta"');
    expect(html).toContain('id="custom-mount"');
    expect(html).toContain('id="gandi-packager-inject-data"');
    expect(html).toContain('"channel":"alpha"');
    const encodedScript = Buffer.from('window.__injectedHook = true;').toString('base64');
    expect(html).toContain(encodedScript);

    const zipArtifact = await packager.export(prepared, 'zip-one-asset');
    const entries = unzipSync(zipArtifact.data);
    expect(decode(entries['extra/info.json'])).toBe('{"ok":true}');
  });

  it('runs PackagerPlugin.transformSite and afterExport across web targets', async () => {
    const runtime = await runtimeBundle();
    const plugin: PackagerPlugin = {
      id: 'post-process-test',
      transformSite(files, {mode}) {
        files['hook-marker.txt'] = encode(`mode=${mode}`);
      },
      afterExport(artifact, {target}) {
        return {...artifact, filename: `wrapped-${target}-${artifact.filename}`, warnings: [...artifact.warnings, 'post-processed']};
      }
    };
    const packager = createPackager({runtimes: [{id: 'scratch', load: async () => runtime}], plugins: [plugin]});
    const inspected = await packager.inspect(encode(JSON.stringify({targets: [{isStage: true}]})));
    const prepared = await packager.prepare(inspected);
    const artifact = await packager.export(prepared, 'zip-one-asset');
    expect(artifact.filename.startsWith('wrapped-zip-one-asset-')).toBe(true);
    expect(artifact.warnings).toContain('post-processed');
    const entries = unzipSync(artifact.data);
    expect(decode(entries['hook-marker.txt'])).toBe('mode=zip-one-asset');
  });

  it('runs ElectronTargetOptions.postProcessApp before zipping the desktop output', async () => {
    const runtime = await runtimeBundle();
    const upstream = zipSync({'electron.exe': encode('MZ-fixture')});
    const distribution = {id: 'electron-win64', platform: 'win32' as const, architecture: 'x64' as const, version: '22.3.27', url: 'https://example.invalid/electron.zip', sha256: await sha256(upstream)};
    const target = createElectronTarget({
      distribution,
      fetchBinary: async () => upstream,
      postProcessApp(files) {
        expect(files.has('main.cjs')).toBe(true);
        expect(files.has('site/index.html')).toBe(true);
        files.set('custom-backend.json', encode(JSON.stringify({hooked: true})));
      }
    });
    const packager = createPackager({runtimes: [{id: 'scratch', load: async () => runtime}], targets: [target]});
    const inspected = await packager.inspect(encode(JSON.stringify({targets: [{isStage: true}]})));
    const prepared = await packager.prepare(inspected);
    const artifact = await packager.export(prepared, 'electron-win64');
    const entries = unzipSync(artifact.data);
    expect(decode(entries['resources/app/custom-backend.json'])).toBe('{"hooked":true}');
  });
});
