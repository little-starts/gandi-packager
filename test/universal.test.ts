import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {unzipSync, zipSync, type Zippable} from 'fflate';
import {expect, it, vi} from 'vitest';
import {createElectronTarget, createPackager, electronArchives, electronDistributions, sha256, type ElectronDistribution, type ElectronUniversalDistribution, type RuntimeBundle} from '../packages/core/src';
import {universalMachO} from '../packages/core/src/desktop/macho';
import {mergeElectronArchives} from '../packages/core/src/desktop/universal';
import {permissions} from '../packages/core/src/desktop/zip-metadata';
import {DesktopOptions, desktopLabel} from '../packages/ui/src/DesktopOptions';

const encode = (text: string) => new TextEncoder().encode(text);
const snapshot = 'Electron.app/Contents/Frameworks/Electron Framework.framework/Versions/A/Resources/v8_context_snapshot.';
const framework = 'Electron.app/Contents/Frameworks/Electron Framework.framework/Versions/A/Electron Framework';
const executable = 'Electron.app/Contents/MacOS/Electron';
const mode = (value: number) => ({os: 3, attrs: value << 16});
function thin(architecture: 'x64' | 'arm64', length = 64) {
  const bytes = new Uint8Array(length), view = new DataView(bytes.buffer);
  view.setUint32(0, 0xfeedfacf, true);
  view.setUint32(4, architecture === 'x64' ? 0x01000007 : 0x0100000c, true);
  view.setUint32(8, architecture === 'x64' ? 3 : 0, true); view.setUint32(12, 2, true);
  view.setUint32(16, 1, true); view.setUint32(20, 8, true);
  view.setUint32(32, 0x1b, true); view.setUint32(36, 8, true);
  bytes.fill(architecture === 'x64' ? 71 : 83, 40);
  return bytes;
}
function files(architecture: 'x64' | 'arm64'): Zippable {
  const plist = encode('<plist version="1.0"><dict><key>CFBundleName</key><string>Electron</string></dict></plist>');
  const result: Zippable = {
    LICENSE: [encode('Authored notices'), mode(0o100644)],
    'LICENSES.chromium.html': [encode('Authored chromium notice'), mode(0o100644)],
    [executable]: [thin(architecture), mode(0o100755)],
    [framework]: [thin(architecture, 40000), mode(0o100755)],
    'Electron.app/Contents/Info.plist': [plist, mode(0o100644)],
    'Electron.app/Contents/Resources/default_app.asar': [encode('discarded default app'), mode(0o100644)],
    'Electron.app/Contents/Frameworks/Electron Framework.framework/Versions/Current': [encode('A'), mode(0o120755)],
    [snapshot + (architecture === 'x64' ? 'x86_64' : 'arm64') + '.bin']: [encode('architecture data ' + architecture), mode(0o100644)],
    'Electron.app/Contents/_CodeSignature/CodeResources': [encode('stale ' + architecture), mode(0o100644)]
  };
  for (const suffix of ['', ' (GPU)', ' (Plugin)', ' (Renderer)']) {
    const base = `Electron.app/Contents/Frameworks/Electron Helper${suffix}.app/Contents/`;
    result[base + 'Info.plist'] = [plist, mode(0o100644)];
    result[base + `MacOS/Electron Helper${suffix}`] = [thin(architecture), mode(0o100755)];
  }
  return result;
}
async function fixture() {
  const binaries = [zipSync(files('x64')), zipSync(files('arm64'))];
  const archives = await Promise.all(binaries.map(async (bytes, i): Promise<ElectronDistribution> => ({
    id: 'mac-' + i, platform: 'darwin', architecture: i ? 'arm64' : 'x64', version: '22.3.27',
    url: `https://example.invalid/mac-${i}.zip`, sha256: await sha256(bytes)
  })));
  const distribution: ElectronUniversalDistribution = {id: 'electron-mac', platform: 'darwin', architecture: 'universal', version: '22.3.27', archives: [archives[0], archives[1]]};
  const runtimeBytes = encode('/* Authored runtime fixture; not executed. */');
  const runtime: RuntimeBundle = {manifest: {schemaVersion: 1, id: 'gandi3', version: 'fixture', entry: 'runtime.js', files: [{path: 'runtime.js', sha256: await sha256(runtimeBytes)}], capabilities: [], distribution: 'verified', notices: 'Authored fixture'}, files: [{path: 'runtime.js', data: runtimeBytes}]};
  const api = createPackager({runtimes: [{id: 'gandi3', load: async () => runtime}]});
  const prepared = await api.prepare(await api.inspect(encode(JSON.stringify({targets: [{isStage: true}]}))));
  return {binaries, distribution, prepared};
}
function slices(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  expect(view.getUint32(0)).toBe(0xcafebabe); expect(view.getUint32(4)).toBe(2);
  return [0x01000007, 0x0100000c].map((cpu, index) => {
    const at = 8 + index * 20, offset = view.getUint32(at + 8), size = view.getUint32(at + 12);
    expect(view.getUint32(at)).toBe(cpu); expect(view.getUint32(at + 4)).toBe(index ? 0 : 3);
    expect(view.getUint32(at + 16)).toBe(14); expect(offset % 16384).toBe(0);
    expect(offset + size).toBeLessThanOrEqual(bytes.length);
    return bytes.subarray(offset, offset + size);
  });
}

it('writes non-overlapping aligned FAT slices without modifying either original', () => {
  const x64 = thin('x64', 20000), arm64 = thin('arm64', 33000);
  const result = universalMachO(x64, arm64), view = new DataView(result.buffer);
  expect(slices(result)).toEqual([x64, arm64]);
  expect(view.getUint32(36)).toBeGreaterThanOrEqual(view.getUint32(16) + x64.length);
  expect(result.subarray(48, 16384).every(value => value === 0)).toBe(true);
});
it.each(['truncated', 'wrong-cpu', 'fat-input', 'command-size', 'command-total', 'command-count', 'command-alignment', 'file-type'])(
  'rejects invalid thin envelopes: %s', fault => {
    let left = thin('x64'), right = thin('arm64'); const view = new DataView(left.buffer);
    if (fault === 'truncated') left = left.subarray(0, 20);
    if (fault === 'wrong-cpu') right = thin('x64');
    if (fault === 'fat-input') view.setUint32(0, 0xcafebabe);
    if (fault === 'command-size') view.setUint32(36, 72, true);
    if (fault === 'command-total') view.setUint32(20, 40, true);
    if (fault === 'command-count') view.setUint32(16, 2, true);
    if (fault === 'command-alignment') {view.setUint32(20, 9, true); view.setUint32(36, 9, true);}
    if (fault === 'file-type') view.setUint32(12, 6, true);
    expect(() => universalMachO(left, right)).toThrowError(expect.objectContaining({code: 'MACHO_LAYOUT'}));
  }
);
it('preserves separate snapshots, framework link bytes and executable modes', () => {
  const merged = mergeElectronArchives(zipSync(files('x64')), zipSync(files('arm64')));
  expect(slices(merged.upstream[framework])).toEqual([thin('x64', 40000), thin('arm64', 40000)]);
  expect(merged.upstream[snapshot + 'x86_64.bin']).toEqual(encode('architecture data x64'));
  expect(merged.upstream[snapshot + 'arm64.bin']).toEqual(encode('architecture data arm64'));
  const link = 'Electron.app/Contents/Frameworks/Electron Framework.framework/Versions/Current';
  expect(merged.upstream[link]).toEqual(encode('A')); expect(merged.modes.get(link)?.attrs! >>> 16).toBe(0o120755);
  expect(merged.modes.get(framework)?.attrs! >>> 16).toBe(0o100755);
  expect(Object.keys(merged.upstream).some(path => path.includes('_CodeSignature'))).toBe(false);
});
it.each(['data', 'missing-file', 'mode', 'link', 'misplaced-snapshot', 'opposite-snapshot', 'snapshot-link'])(
  'rejects unexplained archive differences: %s', fault => {
    const left = files('x64'), right = files('arm64');
    if (fault === 'data') right.LICENSE = [encode('unexpected difference'), mode(0o100644)];
    if (fault === 'missing-file') delete right.LICENSE;
    if (fault === 'mode') right[executable] = [thin('arm64'), mode(0o100644)];
    if (fault === 'link') right['Electron.app/Contents/Frameworks/Electron Framework.framework/Versions/Current'] = [encode('B'), mode(0o120755)];
    if (fault === 'misplaced-snapshot') right['v8_context_snapshot.arm64.bin'] = [encode('bad'), mode(0o100644)];
    if (fault === 'opposite-snapshot') left[snapshot + 'arm64.bin'] = [encode('bad'), mode(0o100644)];
    if (fault === 'snapshot-link') right[snapshot + 'arm64.bin'] = [encode('A'), mode(0o120755)];
    expect(() => mergeElectronArchives(zipSync(left), zipSync(right))).toThrowError(expect.objectContaining({code: 'UNIVERSAL_LAYOUT'}));
  }
);
it('exports one shared app through the actual worker path with both executable slices', async () => {
  const {binaries, distribution, prepared} = await fixture();
  const fetchBinary = vi.fn(async (item: ElectronDistribution) => binaries[item.architecture === 'x64' ? 0 : 1]);
  const output = await createElectronTarget({distribution, fetchBinary, settings: {packageName: 'Universal'}}).export(prepared, {});
  const files = unzipSync(output.data), root = 'Universal.app/Contents/';
  expect(output.filename).toBe('Universal-darwin-universal.zip');
  expect(fetchBinary.mock.calls.map(([item]) => item.architecture)).toEqual(['x64', 'arm64']);
  expect(slices(files[root + 'MacOS/Universal'])).toEqual([thin('x64'), thin('arm64')]);
  for (const suffix of ['', ' (GPU)', ' (Plugin)', ' (Renderer)'])
    expect(slices(files[root + `Frameworks/Universal Helper${suffix}.app/Contents/MacOS/Universal Helper${suffix}`])).toEqual([thin('x64'), thin('arm64')]);
  expect(Object.keys(files).filter(path => path.endsWith('/Resources/app/main.cjs'))).toHaveLength(1);
  expect(Object.keys(files).some(path => path.startsWith('Electron.app/') || path.includes('_CodeSignature/'))).toBe(false);
  expect(permissions(output.data).get(root + 'MacOS/Universal')?.attrs! >>> 16).toBe(0o100755);
});
it.each([0, 1])('checks architecture archive %s even with a caller-supplied downloader', async index => {
  const {binaries, distribution, prepared} = await fixture();
  await expect(createElectronTarget({distribution, fetchBinary: async item => item === distribution.archives[index] ? new Uint8Array([1]) : binaries[0]}).export(prepared, {})).rejects.toMatchObject({code: 'DESKTOP_INTEGRITY'});
});
it('rejects mismatched versions and pre-cancelled exports before download', async () => {
  const {distribution, prepared} = await fixture(), fetchBinary = vi.fn();
  const wrong = {...distribution, version: '99.0.0'};
  await expect(createElectronTarget({distribution: wrong, fetchBinary}).export(prepared, {})).rejects.toMatchObject({code: 'UNIVERSAL_DISTRIBUTION'});
  await expect(createElectronTarget({distribution, fetchBinary}).export(prepared, {signal: AbortSignal.abort()})).rejects.toMatchObject({name: 'AbortError'});
  expect(fetchBinary).not.toHaveBeenCalled();
});
it('exposes two honest source links and two local ZIP selectors in both languages', () => {
  const distribution = electronDistributions.find(item => item.id === 'electron-mac')!;
  expect(distribution.architecture).toBe('universal'); expect(desktopLabel(distribution)).toContain('Universal');
  expect(electronArchives(distribution).map(item => item.architecture)).toEqual(['x64', 'arm64']);
  for (const locale of ['zh', 'en'] as const) {
    const html = renderToStaticMarkup(createElement(DesktopOptions, {locale, distribution, settings: {}, onChange: () => {}}));
    expect(html.match(/type="file"/g)).toHaveLength(2);
    expect(html).toContain('darwin-x64.zip'); expect(html).toContain('darwin-arm64.zip');
    expect(html).not.toContain('darwin-universal.zip');
  }
});
