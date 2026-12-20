import {readFileSync} from 'node:fs';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {zipSync, unzipSync, type Zippable} from 'fflate';
import {describe, expect, it, vi} from 'vitest';
import {createIOSTarget, createTauriMobileTarget, createPackager, defaultIOSBundleIdentifier, iosBundleName, iosTemplateFromURL, iosTemplateSourceFiles, iosVersion,
  parseIOSTemplate, parsePackagerSettings, patchIOSPlist, serializePackagerSettings, sha256, validateIOSExecutable, validateIOSSettings,
  defaultPlayerOptions, type IOSTemplateManifest, type RuntimeBundle} from '../packages/core/src';
import {encodeIconPNG} from '../packages/core/src/desktop/icon-raster';
import {IOSOptions} from '../packages/ui/src/IOSOptions';

const encode = (value: string) => new TextEncoder().encode(value);
const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const source = (path: string) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const templatePlist = source('native/ios/Info.plist');

/** Authored inert arm64 iOS Mach-O header fixture; contains no code and is never executed. */
function executable({ios = true, signed = false, cpu = 0x0100000c} = {}) {
  const commands: Uint8Array[] = [];
  const command = (type: number, size: number, platform?: number) => {
    const bytes = new Uint8Array(size), view = new DataView(bytes.buffer);
    view.setUint32(0, type, true); view.setUint32(4, size, true);
    if (platform !== undefined) view.setUint32(8, platform, true);
    commands.push(bytes);
  };
  command(0x32, 24, ios ? 2 : 1); // LC_BUILD_VERSION, PLATFORM_IOS or PLATFORM_MACOS
  if (signed) command(0x1d, 16); // LC_CODE_SIGNATURE
  const length = commands.reduce((sum, item) => sum + item.length, 0);
  const bytes = new Uint8Array(32 + length + 16), view = new DataView(bytes.buffer);
  view.setUint32(0, 0xfeedfacf, true); view.setUint32(4, cpu, true); view.setUint32(12, 2, true);
  view.setUint32(16, commands.length, true); view.setUint32(20, length, true);
  let offset = 32; for (const item of commands) {bytes.set(item, offset); offset += item.length;}
  return bytes;
}

async function manifestFor(binary: Uint8Array, change?: (value: any) => void): Promise<IOSTemplateManifest> {
  const manifest: any = {schemaVersion: 1, kind: 'gandi-packager-ios-template', protocol: 1, platform: 'ios', architecture: 'arm64',
    minimumSystemVersion: '15.0', bundle: 'PlayerShell.app', executable: 'PlayerShell', executableSha256: await sha256(binary),
    source: {repository: 'https://example.invalid/authored-ios-template', commit: 'b'.repeat(40), license: 'MIT',
      files: await Promise.all(iosTemplateSourceFiles.map(async path => ({path, sha256: await sha256(encode(source(path)))})))}};
  change?.(manifest);
  return manifest;
}

async function template({binary = executable(), files = {} as Zippable, change = undefined as ((value: any) => void) | undefined, omit = [] as string[]} = {}) {
  const manifest = await manifestFor(binary, change);
  const entries: Zippable = {'manifest.json': encode(JSON.stringify(manifest)), 'LICENSE.txt': encode('MIT License'),
    'PlayerShell.app/Info.plist': encode(templatePlist), 'PlayerShell.app/PlayerShell': binary, 'PlayerShell.app/PkgInfo': encode('APPL????'), ...files};
  for (const path of omit) delete entries[path];
  const bytes = zipSync(entries);
  return {bytes, digest: await sha256(bytes), manifest};
}

async function prepared(title = "Tiny & 'Game'", icon?: Uint8Array) {
  const bytes = encode('/* Authored runtime fixture, never executed. */');
  const runtime: RuntimeBundle = {manifest: {schemaVersion: 1, id: 'gandi3', version: 'fixture', entry: 'runtime.js', capabilities: [],
    distribution: 'verified', notices: 'Authored runtime notice', files: [{path: 'runtime.js', sha256: await sha256(bytes)}]}, files: [{path: 'runtime.js', data: bytes}]};
  const api = createPackager({runtimes: [{id: 'gandi3', load: async () => runtime}]});
  return {runtime, project: await api.prepare(await api.inspect(encode(JSON.stringify({targets: [{isStage: true}]}))), {player: {title}, ...(icon ? {icon} : {})})};
}

function plistValue(xml: string, key: string): string | undefined {
  const match = new RegExp(`<key>${key.replace(/[~.]/g, '\\$&')}</key>\\s*<(string|integer)>([^<]*)</`).exec(xml);
  return match?.[2];
}

function zipModes(data: Uint8Array) {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength), modes: Record<string, number> = {};
  let offset = view.getUint32(data.length - 6, true);
  while (view.getUint32(offset, true) === 0x02014b50) {
    const length = view.getUint16(offset + 28, true), path = decode(data.subarray(offset + 46, offset + 46 + length));
    modes[path] = view.getUint32(offset + 38, true) >>> 16;
    offset += 46 + length + view.getUint16(offset + 30, true) + view.getUint16(offset + 32, true);
  }
  return modes;
}

it('assembles the pinned Tauri bundle with a sandboxed site and no Swift preload', async () => {
  const {project} = await prepared('Mobile 测试');
  const shell = zipSync({player: executable(), 'Info.plist': encode('<plist version="1.0"><dict/></plist>'), 'Launch.storyboardc/view.nib': encode('fixture')});
  const options = {platform: 'ios' as const, loadShell: async () => shell, sha256: await sha256(shell),
    ios: {bundleIdentifier: 'org.example.mobile', orientation: 'landscape' as const}};
  const {data} = await createTauriMobileTarget(options).export(project, {});
  const root = 'Payload/Mobile.app/', bundle = unzipSync(data);
  expect(zipModes(data)[root + 'player']).toBe(0o100755);
  expect(plistValue(decode(bundle[root + 'Info.plist']), 'CFBundleIdentifier')).toBe('org.example.mobile');
  expect(bundle[root + 'Launch.storyboardc/view.nib']).toBeDefined();
  expect(bundle[root + 'ios-preload.js']).toBeUndefined();
  expect(Object.keys(unzipSync(bundle[root + 'game.zip']))).toEqual(expect.arrayContaining(['index.html', 'game.html', 'runtime.js']));
  expect(JSON.parse(decode(bundle[root + 'app.json'])).identifier).toBe(await sha256(encode('org.example.mobile')));
  await expect(createTauriMobileTarget({...options, sha256: '0'.repeat(64)}).export(project, {})).rejects.toMatchObject({code: 'TAURI_TEMPLATE'});
});

describe('iOS settings', () => {
  it('validates bundle identifiers, orientation and fullscreen', async () => {
    expect(validateIOSSettings()).toEqual({bundleIdentifier: '', orientation: 'unspecified', fullscreen: true});
    expect(validateIOSSettings({bundleIdentifier: 'com.example.my-game', orientation: 'landscape', fullscreen: false}).orientation).toBe('landscape');
    for (const bad of [{bundleIdentifier: 'game'}, {bundleIdentifier: 'com..example'}, {bundleIdentifier: 'com.exa mple'}, {bundleIdentifier: 'com.例子.game'},
      {orientation: 'sideways'}, {fullscreen: 'yes'}, {extra: 1}] as any[]) {
      expect(() => validateIOSSettings(bad)).toThrow(expect.objectContaining({code: 'IOS_SETTINGS'}));
    }
    expect(await defaultIOSBundleIdentifier('A')).toMatch(/^org\.gandipackager\.app[0-9a-f]{12}$/);
    expect(await defaultIOSBundleIdentifier('A')).toBe(await defaultIOSBundleIdentifier('A'));
  });
  it('derives iOS versions and ASCII bundle names', () => {
    expect(iosVersion('1.2.3')).toBe('1.2.3'); expect(iosVersion('2.0.0-beta.1')).toBe('2.0.0');
    expect(() => iosVersion('1.2.3.4')).toThrow(expect.objectContaining({code: 'IOS_SETTINGS'}));
    expect(iosBundleName("Tiny & 'Game'")).toBe('Tiny-Game'); expect(iosBundleName('游戏')).toBe('App'); expect(iosBundleName('Café Run')).toBe('Cafe-Run');
  });
  it('round-trips iOS settings in packager settings files', () => {
    const text = serializePackagerSettings({player: {...defaultPlayerOptions, title: 'A'}, target: 'ios-ipa', desktop: {},
      ios: {bundleIdentifier: 'com.example.a', orientation: 'portrait', fullscreen: false}}, {targets: ['html', 'ios-ipa']});
    expect(parsePackagerSettings(text, {targets: ['html', 'ios-ipa']}).ios).toEqual({bundleIdentifier: 'com.example.a', orientation: 'portrait', fullscreen: false});
    expect(() => parsePackagerSettings(text.replace('com.example.a', 'bad id'), {targets: ['html', 'ios-ipa']})).toThrow();
  });
});

describe('Info.plist patching', () => {
  it('replaces strings, booleans, arrays and dictionaries while keeping other keys', () => {
    const xml = decode(patchIOSPlist(encode(templatePlist), {CFBundleIdentifier: 'com.example.a', UIStatusBarHidden: false,
      UISupportedInterfaceOrientations: ['UIInterfaceOrientationPortrait'], CFBundleIcons: {CFBundlePrimaryIcon: {CFBundleIconFiles: ['AppIcon60x60']}}, Count: 3}));
    expect(plistValue(xml, 'CFBundleIdentifier')).toBe('com.example.a');
    expect(xml).toMatch(/<key>UIStatusBarHidden<\/key>\s*<false\/>/);
    expect(xml).toMatch(/<key>UISupportedInterfaceOrientations<\/key>\s*<array><string>UIInterfaceOrientationPortrait<\/string><\/array>/);
    expect(xml).toContain('<key>CFBundleIcons</key><dict><key>CFBundlePrimaryIcon</key><dict><key>CFBundleIconFiles</key><array><string>AppIcon60x60</string></array></dict></dict>');
    expect(plistValue(xml, 'Count')).toBe('3');
    expect(plistValue(xml, 'CFBundleExecutable')).toBe('PlayerShell');
    expect(xml).toMatch(/<key>LSRequiresIPhoneOS<\/key>\s*<true\/>/);
  });
  it('escapes metadata, removes keys and rejects malformed lists', () => {
    const xml = decode(patchIOSPlist(encode(templatePlist), {CFBundleDisplayName: '<A & B>'}, ['ITSAppUsesNonExemptEncryption']));
    expect(xml).toContain('<string>&lt;A &amp; B&gt;</string>'); expect(xml).not.toContain('ITSAppUsesNonExemptEncryption');
    expect(() => patchIOSPlist(encode(templatePlist), {CFBundleDisplayName: 'bad\u0001'})).toThrow(expect.objectContaining({code: 'IOS_SETTINGS'}));
    for (const bad of ['<plist><array/></plist>', '<plist><dict><key>a</key></dict></plist>', '<plist><dict><key>a</key><true/><key>a</key><true/></dict></plist>', 'not xml', '<html/>']) {
      expect(() => patchIOSPlist(encode(bad), {})).toThrow(expect.objectContaining({code: 'IOS_PLIST'}));
    }
  });
});

describe('iOS template verification', () => {
  it('accepts a valid unsigned template and pins its archive SHA-256', async () => {
    const {bytes, digest, manifest} = await template();
    const parsed = await parseIOSTemplate(bytes, {}, digest);
    expect(parsed.sha256).toBe(digest); expect(parsed.manifest).toEqual(manifest);
    await expect(parseIOSTemplate(bytes, {}, '0'.repeat(64))).rejects.toMatchObject({code: 'IOS_TEMPLATE_INTEGRITY'});
    await expect(parseIOSTemplate(bytes, {}, 'ABC')).rejects.toMatchObject({code: 'IOS_TEMPLATE_INTEGRITY'});
  });
  it('rejects broken layouts, manifests, executables and stale bridges', async () => {
    const cases: Array<[Parameters<typeof template>[0], string]> = [
      [{omit: ['manifest.json']}, 'IOS_TEMPLATE_LAYOUT'],
      [{omit: ['PlayerShell.app/PlayerShell']}, 'IOS_TEMPLATE_LAYOUT'],
      [{files: {'other/file.txt': encode('x')}}, 'IOS_TEMPLATE_LAYOUT'],
      [{files: {'PlayerShell.app/_CodeSignature/CodeResources': encode('x')}}, 'IOS_TEMPLATE_LAYOUT'],
      [{files: {'PlayerShell.app/embedded.mobileprovision': encode('x')}}, 'IOS_TEMPLATE_LAYOUT'],
      [{files: {'PlayerShell.app/www/index.html': encode('x')}}, 'IOS_TEMPLATE_LAYOUT'],
      [{change: value => {value.kind = 'other';}}, 'IOS_TEMPLATE_MANIFEST'],
      [{change: value => {value.platform = 'darwin';}}, 'IOS_TEMPLATE_MANIFEST'],
      [{change: value => {value.source.commit = '--x';}}, 'IOS_TEMPLATE_MANIFEST'],
      [{change: value => {value.source.files.pop();}}, 'IOS_TEMPLATE_MANIFEST'],
      [{change: value => {value.executableSha256 = '0'.repeat(64);}}, 'IOS_TEMPLATE_INTEGRITY'],
      [{change: value => {value.source.files.find((file: any) => file.path.endsWith('ios-preload.js')).sha256 = '0'.repeat(64);}}, 'IOS_TEMPLATE_PROTOCOL'],
      [{binary: executable({ios: false})}, 'IOS_TEMPLATE_EXECUTABLE'],
      [{binary: executable({cpu: 0x01000007})}, 'IOS_TEMPLATE_EXECUTABLE'],
      [{binary: executable({signed: true})}, 'IOS_TEMPLATE_SIGNED'],
      [{files: {'PlayerShell.app/Info.plist': encode('nope')}}, 'IOS_PLIST']
    ];
    for (const [input, code] of cases) {
      const {bytes} = await template(input);
      await expect(parseIOSTemplate(bytes), code).rejects.toMatchObject({code});
    }
    await expect(parseIOSTemplate(encode('not a zip'))).rejects.toMatchObject({code: 'IOS_TEMPLATE_LAYOUT'});
    await expect(parseIOSTemplate(new Uint8Array())).rejects.toMatchObject({code: 'IOS_TEMPLATE_LAYOUT'});
    expect(() => validateIOSExecutable(new Uint8Array(8))).toThrow(expect.objectContaining({code: 'IOS_TEMPLATE_EXECUTABLE'}));
  });
  it('downloads templates without credentials and reports HTTP failures', async () => {
    const {bytes} = await template();
    const request = vi.fn(async () => new Response(bytes));
    const load = iosTemplateFromURL('https://example.invalid/template.zip', request as typeof fetch);
    expect(await load({})).toEqual(bytes); await load({});
    expect(request).toHaveBeenCalledTimes(1);
    expect((request.mock.calls[0] as any[])[1]).toMatchObject({credentials: 'omit'});
    await expect(iosTemplateFromURL('https://example.invalid/x', (async () => new Response('', {status: 404})) as typeof fetch)({}))
      .rejects.toMatchObject({code: 'IOS_TEMPLATE_DOWNLOAD'});
    await expect(iosTemplateFromURL('https://example.invalid/x', (async () => {throw new TypeError('offline');}) as typeof fetch)({}))
      .rejects.toMatchObject({code: 'IOS_TEMPLATE_DOWNLOAD'});
  });
});

describe('iOS unsigned .ipa export', () => {
  it('writes Payload/<App>.app with the site, patched Info.plist and an executable shell', async () => {
    const {bytes, digest} = await template();
    const {project, runtime} = await prepared();
    const result = await createIOSTarget({loadTemplate: async () => bytes, templateSha256: digest,
      desktop: {version: '1.4.2', versionCode: 7}, ios: {bundleIdentifier: 'com.example.tiny', orientation: 'landscape', fullscreen: true}}).export(project, {});
    expect(result.filename).toBe('Tiny-Game-unsigned.ipa');
    expect(result.warnings.join(' ')).toMatch(/unsigned/);
    const files = unzipSync(result.data), app = 'Payload/Tiny-Game.app/';
    expect(Object.keys(files).every(path => path.startsWith(app))).toBe(true);
    expect(files[app + 'PlayerShell']).toBeDefined();
    expect(files[app + 'PkgInfo']).toBeDefined();
    expect(files[app + 'www/runtime.js']).toEqual(runtime.files[0].data);
    expect(decode(files[app + 'www/index.html'])).toContain('block-host-config');
    expect(decode(files[app + 'ios-preload.js'])).toBe(source('packages/core/src/desktop/ios-preload.js'));
    expect(decode(files[app + 'ios-audio-unlock.js'])).toBe(source('packages/core/src/desktop/ios-audio-unlock.js'));
    expect(JSON.parse(decode(files[app + 'native-shell.json'])).archiveSha256).toBe(digest);
    expect(JSON.parse(decode(files[app + 'application.json']))).toEqual({title: "Tiny & 'Game'", width: 480, height: 360, orientation: 'landscape', fullscreen: true});
    const plist = decode(files[app + 'Info.plist']);
    expect(plist).not.toContain('${GANDI_');
    expect(plistValue(plist, 'CFBundleIdentifier')).toBe('com.example.tiny');
    expect(plistValue(plist, 'CFBundleShortVersionString')).toBe('1.4.2');
    expect(plistValue(plist, 'CFBundleVersion')).toBe('7');
    expect(plistValue(plist, 'CFBundleDisplayName')).toBe("Tiny &amp; 'Game'");
    expect(plistValue(plist, 'CFBundleExecutable')).toBe('PlayerShell');
    expect(plist).toMatch(/<key>UISupportedInterfaceOrientations<\/key>\s*<array><string>UIInterfaceOrientationLandscapeLeft<\/string><string>UIInterfaceOrientationLandscapeRight<\/string><\/array>/);
    expect(plist).toMatch(/<key>UIStatusBarHidden<\/key>\s*<true\/>/);
    expect(plist).not.toContain('CFBundleIcons');
    expect(Object.keys(files).some(path => path.includes('_CodeSignature') || path.endsWith('.mobileprovision'))).toBe(false);
    expect(zipModes(result.data)[app + 'PlayerShell']).toBe(0o100755);
  });
  it('injects AppIcon PNGs at every iPhone and iPad size', async () => {
    const icon = encodeIconPNG({width: 2, height: 2, rgba: new Uint8Array(16).fill(200)});
    const {bytes} = await template();
    const {project} = await prepared('Icon Game', icon);
    const result = await createIOSTarget({loadTemplate: async () => bytes, ios: {orientation: 'portrait', fullscreen: false}}).export(project, {});
    const files = unzipSync(result.data), app = 'Payload/Icon-Game.app/';
    for (const [name, size] of [['AppIcon60x60@2x.png', 120], ['AppIcon60x60@3x.png', 180], ['AppIcon76x76@2x~ipad.png', 152], ['AppIcon83.5x83.5@2x~ipad.png', 167]] as const) {
      const png = files[app + name], view = new DataView(png.buffer, png.byteOffset);
      expect([view.getUint32(16), view.getUint32(20)], name).toEqual([size, size]);
    }
    const plist = decode(files[app + 'Info.plist']);
    expect(plist).toContain('<key>CFBundleIcons</key><dict><key>CFBundlePrimaryIcon</key><dict><key>CFBundleIconFiles</key><array><string>AppIcon60x60</string></array>');
    expect(plist).toContain('<key>CFBundleIcons~ipad</key>');
    expect(plist).toMatch(/<key>UISupportedInterfaceOrientations<\/key>\s*<array><string>UIInterfaceOrientationPortrait<\/string><\/array>/);
    expect(plist).toMatch(/<key>UIStatusBarHidden<\/key>\s*<false\/>/);
    expect(plistValue(plist, 'CFBundleIdentifier')).toBe(await defaultIOSBundleIdentifier('Icon Game'));
  });
  it('refuses unpinned or invalid templates and invalid settings before writing anything', async () => {
    const {bytes} = await template();
    const {project} = await prepared();
    await expect(createIOSTarget({loadTemplate: async () => bytes, templateSha256: 'f'.repeat(64)}).export(project, {})).rejects.toMatchObject({code: 'IOS_TEMPLATE_INTEGRITY'});
    await expect(createIOSTarget({loadTemplate: async () => bytes, ios: {bundleIdentifier: 'nope'}}).export(project, {})).rejects.toMatchObject({code: 'IOS_SETTINGS'});
    await expect(createIOSTarget({loadTemplate: async () => bytes, desktop: {version: '1.2.3.4' as any}}).export(project, {})).rejects.toThrow();
    const loadTemplate = vi.fn(async () => bytes);
    const controller = new AbortController(); controller.abort();
    await expect(createIOSTarget({loadTemplate}).export(project, {signal: controller.signal})).rejects.toMatchObject({name: 'AbortError'});
    expect(loadTemplate).not.toHaveBeenCalled();
  });
});

it('renders the iOS options with unsigned-signing guidance in both languages', () => {
  for (const [locale, text] of [['zh', '未签名'], ['en', 'unsigned']] as const) {
    const html = renderToStaticMarkup(createElement(IOSOptions, {locale, settings: {bundleIdentifier: 'com.example.a', orientation: 'landscape', fullscreen: true},
      onChange() {}, desktop: {version: '1.0.0', versionCode: 1}, onDesktopChange() {}, onFile() {}, templateURL: '', onTemplateURL() {}, templateSha256: '', onTemplateSha256() {}}));
    expect(html).toContain(text);
    for (const tool of ['AltStore', 'SideStore', 'TrollStore', 'Xcode']) expect(html).toContain(tool);
    expect(html).toContain('com.example.a');
  }
});
