import {DOMParser, XMLSerializer, onWarningStopParsing} from '@xmldom/xmldom';
import type {Zippable} from 'fflate';
import {zipFiles, unzipFiles} from '../archive';
import {safePath, sha256, text, utf8} from '../bytes';
import {checkAbort, PackagerError} from '../errors';
import {webOutput} from '../html';
import {validateApplicationIcon} from '../application-icon';
import {decodeApplicationIcon, encodeIconPNG, squareIcon} from './icon-raster';
import {validateElectronSettings, type ElectronSettings} from './electron';
import type {ExportTarget, TaskContext} from '../types';
import preload from './ios-preload.js?raw';
import audioUnlock from './ios-audio-unlock.js?raw';
import nativeLicense from '../../LICENSE?raw';

/**
 * iOS unsigned .ipa target.
 *
 * A prebuilt, unsigned WKWebView shell ("template archive", compiled on macOS CI)
 * is combined with the prepared site entirely in JavaScript. The result is an
 * unsigned .ipa that the user signs on their side (AltStore, SideStore,
 * TrollStore, Xcode or an enterprise certificate). No Apple signing or
 * distribution happens here.
 */
export const iosTargetId = 'ios-ipa';
export const maximumIOSTemplateBytes = 64 * 1024 * 1024;
export const iosTemplateKind = 'gandi-packager-ios-template';
/** Source files whose hashes a template manifest must record. */
export const iosTemplateSourceFiles = ['native/ios/LocalResource.swift', 'native/ios/SchemeHandler.swift', 'native/ios/PlayerShell.swift',
  'native/ios/Info.plist', 'packages/core/src/desktop/ios-preload.js', 'packages/core/src/desktop/ios-audio-unlock.js', 'scripts/build-ios-template.mjs'] as const;

export interface IOSSettings {
  /** Reverse-DNS bundle identifier, for example com.example.game. Empty derives one from the title. */
  bundleIdentifier?: string;
  orientation?: 'landscape' | 'portrait' | 'unspecified';
  /** Hide the status bar and auto-hide the home indicator. */
  fullscreen?: boolean;
}

export interface IOSTemplateManifest {
  schemaVersion: 1;
  kind: typeof iosTemplateKind;
  protocol: 1;
  platform: 'ios';
  architecture: 'arm64';
  minimumSystemVersion: string;
  bundle: 'PlayerShell.app';
  executable: 'PlayerShell';
  executableSha256: string;
  source: {repository: string; commit: string; license: 'MIT'; files: Array<{path: string; sha256: string}>};
}
export interface IOSTemplate {manifest: IOSTemplateManifest; files: Record<string, Uint8Array>; sha256: string}
/** Returns the raw template archive bytes. Trusted authoring input only, never from a project/theme. */
export type IOSTemplateLoader = (context: TaskContext) => Promise<Uint8Array>;
export interface IOSTargetOptions {
  loadTemplate: IOSTemplateLoader;
  /** Lower-case hex SHA-256 of the whole template archive. When set, any other archive is refused. */
  templateSha256?: string;
  desktop?: ElectronSettings;
  ios?: IOSSettings;
}

const fail = (code: string, message: string): never => {throw new PackagerError(code, message);};
const hex64 = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
const bundleIdentifierPattern = /^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/;

export function validateIOSSettings(settings: IOSSettings = {}): Required<IOSSettings> {
  const value = {bundleIdentifier: '', orientation: 'unspecified', fullscreen: true, ...settings};
  if (Object.keys(value).some(key => !['bundleIdentifier', 'orientation', 'fullscreen'].includes(key)) ||
      typeof value.bundleIdentifier !== 'string' || value.bundleIdentifier.length > 155 ||
      (value.bundleIdentifier && !bundleIdentifierPattern.test(value.bundleIdentifier)) ||
      !['landscape', 'portrait', 'unspecified'].includes(value.orientation) || typeof value.fullscreen !== 'boolean') {
    fail('IOS_SETTINGS', 'Invalid iOS settings. Bundle identifiers look like com.example.game.');
  }
  return value as Required<IOSSettings>;
}

/** A valid, stable bundle identifier for a title when the author left it empty. */
export async function defaultIOSBundleIdentifier(title: string): Promise<string> {
  return 'org.gandipackager.app' + (await sha256(utf8.encode(title))).slice(0, 12);
}

/** iOS CFBundleShortVersionString: one to three period-separated integers. */
export function iosVersion(version: string): string {
  const core = version.split('-')[0];
  if (!/^\d{1,9}(\.\d{1,9}){0,2}$/.test(core)) fail('IOS_SETTINGS', 'iOS versions must look like 1.2.3.');
  return core;
}

/** ASCII-only .app directory name; the display name carries the real title. */
export function iosBundleName(title: string): string {
  return title.normalize('NFKD').replace(/[^A-Za-z0-9 _-]/g, '').trim().replace(/\s+/g, '-').slice(0, 60) || 'App';
}

// ---------------------------------------------------------------------------
// Property lists

export type PlistValue = string | number | boolean | PlistValue[] | {[key: string]: PlistValue};

function plistElement(document: any, value: PlistValue): any {
  if (typeof value === 'boolean') return document.createElement(value ? 'true' : 'false');
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) fail('IOS_PLIST', 'Property list integers must be safe integers.');
    const element = document.createElement('integer'); element.appendChild(document.createTextNode(String(value))); return element;
  }
  if (typeof value === 'string') {
    for (const character of value) {
      const code = character.codePointAt(0)!;
      if (code < 32 && ![9, 10, 13].includes(code) || code >= 0xd800 && code <= 0xdfff || code === 0xfffe || code === 0xffff) {
        fail('IOS_SETTINGS', 'Application metadata contains invalid XML text.');
      }
    }
    const element = document.createElement('string'); element.appendChild(document.createTextNode(value)); return element;
  }
  if (Array.isArray(value)) {
    const element = document.createElement('array');
    for (const item of value) element.appendChild(plistElement(document, item));
    return element;
  }
  const element = document.createElement('dict');
  for (const [key, item] of Object.entries(value)) {
    const entry = document.createElement('key'); entry.appendChild(document.createTextNode(key));
    element.appendChild(entry); element.appendChild(plistElement(document, item));
  }
  return element;
}

/** Set or remove top-level XML property-list keys, preserving all other entries and types. */
export function patchIOSPlist(bytes: Uint8Array, values: Record<string, PlistValue>, remove: string[] = []): Uint8Array {
  if (bytes.length > 1024 * 1024) fail('IOS_PLIST', 'Info.plist is too large.');
  try {
    const document = new DOMParser({onError: onWarningStopParsing}).parseFromString(text(bytes), 'application/xml');
    const plist = document.documentElement;
    if (!plist || plist.tagName !== 'plist') return fail('IOS_PLIST', 'Info.plist must be an XML property list.');
    const roots = Array.from(plist.childNodes).filter(node => node.nodeType === 1);
    if (roots.length !== 1 || roots[0].nodeName !== 'dict') fail('IOS_PLIST', 'Info.plist root must be a dictionary.');
    const root = roots[0], entries = Array.from(root.childNodes).filter(node => node.nodeType === 1);
    if (entries.length % 2) fail('IOS_PLIST', 'Info.plist dictionary is malformed.');
    const known = new Map<string, typeof entries[number]>();
    for (let i = 0; i < entries.length; i += 2) {
      const key = entries[i].textContent || '';
      if (entries[i].nodeName !== 'key' || known.has(key)) fail('IOS_PLIST', 'Info.plist dictionary is malformed.');
      if (remove.includes(key) && !(key in values)) {root.removeChild(entries[i]); root.removeChild(entries[i + 1]);}
      else known.set(key, entries[i + 1]);
    }
    for (const [key, value] of Object.entries(values)) {
      const element = plistElement(document, value);
      if (known.has(key)) root.replaceChild(element, known.get(key)!);
      else {const entry = document.createElement('key'); entry.appendChild(document.createTextNode(key)); root.appendChild(entry); root.appendChild(element);}
    }
    return utf8.encode(new XMLSerializer().serializeToString(document));
  } catch (error) {
    if (error instanceof PackagerError) throw error;
    return fail('IOS_PLIST', 'Info.plist is not a valid XML property list.');
  }
}

// ---------------------------------------------------------------------------
// Template archive

export function validateIOSTemplateManifest(input: unknown): IOSTemplateManifest {
  const value = input as IOSTemplateManifest;
  const invalid = (): never => fail('IOS_TEMPLATE_MANIFEST', 'Invalid iOS template manifest.');
  if (!value || typeof value !== 'object' || value.schemaVersion !== 1 || value.kind !== iosTemplateKind || value.protocol !== 1 ||
      value.platform !== 'ios' || value.architecture !== 'arm64' || typeof value.minimumSystemVersion !== 'string' ||
      !/^\d{1,2}\.\d{1,2}$/.test(value.minimumSystemVersion) || value.bundle !== 'PlayerShell.app' || value.executable !== 'PlayerShell' ||
      !hex64(value.executableSha256) || !value.source || value.source.license !== 'MIT' ||
      typeof value.source.commit !== 'string' || !/^[0-9a-f]{40}$/.test(value.source.commit) ||
      typeof value.source.repository !== 'string' || value.source.repository.length > 1024 ||
      !Array.isArray(value.source.files) || value.source.files.length > 32) return invalid();
  const paths = new Set<string>();
  for (const file of value.source.files) {
    if (!file || typeof file.path !== 'string' || !hex64(file.sha256) || paths.has(file.path)) return invalid();
    safePath(file.path); paths.add(file.path);
  }
  for (const path of iosTemplateSourceFiles) if (!paths.has(path)) return invalid();
  return structuredClone(value);
}

/** Thin arm64 MH_EXECUTE with an iOS LC_BUILD_VERSION / LC_VERSION_MIN_IPHONEOS load command. */
export function validateIOSExecutable(bytes: Uint8Array): void {
  const invalid = (): never => fail('IOS_TEMPLATE_EXECUTABLE', 'The iOS template executable is not an arm64 iOS program.');
  if (bytes.length < 32) return invalid();
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, true) !== 0xfeedfacf || view.getUint32(4, true) !== 0x0100000c || view.getUint32(12, true) !== 2) return invalid();
  const count = view.getUint32(16, true), length = view.getUint32(20, true);
  if (length > bytes.length - 32 || count > length / 8) return invalid();
  let offset = 32, ios = false;
  for (let i = 0; i < count; i++) {
    if (offset + 8 > 32 + length) return invalid();
    const command = view.getUint32(offset, true), size = view.getUint32(offset + 4, true);
    if (size < 8 || size % 8 || size > 32 + length - offset) return invalid();
    // LC_BUILD_VERSION platform 2 = PLATFORM_IOS; LC_VERSION_MIN_IPHONEOS = 0x25.
    if (command === 0x32 && size >= 12 && view.getUint32(offset + 8, true) === 2) ios = true;
    if (command === 0x25) ios = true;
    // LC_CODE_SIGNATURE: the template must be unsigned so users sign it themselves.
    if (command === 0x1d) fail('IOS_TEMPLATE_SIGNED', 'The iOS template executable is already signed; use the unsigned CI template.');
    offset += size;
  }
  if (offset !== 32 + length || !ios) invalid();
}

/** Validate archive bytes: optional pinned SHA-256, layout, manifest, executable, bridge protocol. */
export async function parseIOSTemplate(bytes: Uint8Array, context: TaskContext = {}, expectedSha256?: string): Promise<IOSTemplate> {
  checkAbort(context.signal);
  if (!(bytes instanceof Uint8Array) || !bytes.length) fail('IOS_TEMPLATE_LAYOUT', 'The iOS template archive is empty.');
  if (bytes.length > maximumIOSTemplateBytes) fail('IOS_TEMPLATE_SIZE', 'iOS template archive exceeds 64 MiB.');
  if (expectedSha256 !== undefined && !hex64(expectedSha256)) fail('IOS_TEMPLATE_INTEGRITY', 'The pinned template SHA-256 must be 64 lower-case hex digits.');
  const digest = await sha256(bytes);
  if (expectedSha256 && digest !== expectedSha256) fail('IOS_TEMPLATE_INTEGRITY', 'iOS template archive SHA-256 does not match the pinned value.');
  let files: Record<string, Uint8Array>;
  try {files = await unzipFiles(bytes, context.signal, maximumIOSTemplateBytes);}
  catch (error) {
    checkAbort(context.signal);
    if (error instanceof PackagerError && error.code === 'PROJECT_SIZE') return fail('IOS_TEMPLATE_SIZE', 'The expanded iOS template exceeds 64 MiB.');
    return fail('IOS_TEMPLATE_LAYOUT', 'The iOS template is not a valid ZIP archive.');
  }
  checkAbort(context.signal);
  const entries = Object.entries(files).filter(([path]) => !path.endsWith('/'));
  if (entries.length > 64) fail('IOS_TEMPLATE_LAYOUT', 'The iOS template archive has too many files.');
  const result: Record<string, Uint8Array> = Object.create(null);
  for (const [path, data] of entries) {
    safePath(path);
    if (!['manifest.json', 'LICENSE.txt'].includes(path) && !path.startsWith('PlayerShell.app/')) fail('IOS_TEMPLATE_LAYOUT', 'Unexpected file in the iOS template archive.');
    if (/(^|\/)(_CodeSignature|embedded\.mobileprovision|www)(\/|$)/.test(path.slice('PlayerShell.app/'.length))) {
      fail('IOS_TEMPLATE_LAYOUT', 'The iOS template must be unsigned and contain no site files.');
    }
    result[path] = data;
  }
  for (const path of ['manifest.json', 'PlayerShell.app/Info.plist', 'PlayerShell.app/PlayerShell']) {
    if (!result[path]) fail('IOS_TEMPLATE_LAYOUT', 'Choose the iOS template ZIP containing manifest.json and PlayerShell.app.');
  }
  if (result['manifest.json'].length > 65536) fail('IOS_TEMPLATE_MANIFEST', 'Invalid iOS template manifest.');
  let raw: unknown;
  try {raw = JSON.parse(text(result['manifest.json']));} catch {return fail('IOS_TEMPLATE_MANIFEST', 'Invalid iOS template manifest JSON.');}
  const manifest = validateIOSTemplateManifest(raw);
  if (await sha256(result['PlayerShell.app/PlayerShell']) !== manifest.executableSha256) {
    fail('IOS_TEMPLATE_INTEGRITY', 'iOS template executable does not match its manifest.');
  }
  validateIOSExecutable(result['PlayerShell.app/PlayerShell']);
  const recorded = (path: string) => manifest.source.files.find(file => file.path === path)!.sha256;
  if (recorded('packages/core/src/desktop/ios-preload.js') !== await sha256(utf8.encode(preload)) ||
      recorded('packages/core/src/desktop/ios-audio-unlock.js') !== await sha256(utf8.encode(audioUnlock))) {
    fail('IOS_TEMPLATE_PROTOCOL', 'Rebuild the iOS template for the installed packager bridge.');
  }
  // Must parse as an XML property list the packager can patch.
  patchIOSPlist(result['PlayerShell.app/Info.plist'], {});
  checkAbort(context.signal);
  return {manifest, files: result, sha256: digest};
}

async function boundedResponse(response: Response, context: TaskContext): Promise<Uint8Array> {
  if (!response.ok) fail('IOS_TEMPLATE_DOWNLOAD', `iOS template download: HTTP ${response.status}. Choose the template ZIP from the GitHub Actions build instead.`);
  const reader = response.body?.getReader();
  if (!reader) return new Uint8Array(await response.arrayBuffer());
  const chunks: Uint8Array[] = []; let size = 0;
  const abort = () => {void reader.cancel().catch(() => {});};
  context.signal?.addEventListener('abort', abort, {once: true});
  try {
    for (;;) {
      checkAbort(context.signal); const next = await reader.read(); if (next.done) break;
      size += next.value.length;
      if (size > maximumIOSTemplateBytes) {await reader.cancel(); fail('IOS_TEMPLATE_SIZE', 'iOS template download exceeds 64 MiB.');}
      chunks.push(next.value);
      context.onProgress?.({phase: 'desktop-download', completed: size, total: Number(response.headers.get('content-length')) || 0});
    }
  } finally {context.signal?.removeEventListener('abort', abort); reader.releaseLock();}
  const bytes = new Uint8Array(size); let offset = 0;
  for (const chunk of chunks) {bytes.set(chunk, offset); offset += chunk.length;}
  return bytes;
}

/** Fetch a template archive from a URL (no credentials). Cached per loader by content. */
export function iosTemplateFromURL(url: string, request: typeof fetch = fetch): IOSTemplateLoader {
  let cached: Uint8Array | undefined;
  return async context => {
    checkAbort(context.signal);
    if (cached) return cached;
    try {
      cached = await boundedResponse(await request(url, {signal: context.signal, credentials: 'omit'}), context);
      return cached;
    } catch (error) {
      checkAbort(context.signal);
      if (error instanceof PackagerError) throw error;
      return fail('IOS_TEMPLATE_DOWNLOAD', 'Could not download the iOS template. Choose the template ZIP from the GitHub Actions build instead.');
    }
  };
}

// ---------------------------------------------------------------------------
// Export

export const iconSizes = [
  {name: 'AppIcon60x60@2x.png', size: 120}, {name: 'AppIcon60x60@3x.png', size: 180},
  {name: 'AppIcon76x76@2x~ipad.png', size: 152}, {name: 'AppIcon83.5x83.5@2x~ipad.png', size: 167}
] as const;

export function orientations(orientation: Required<IOSSettings>['orientation'], pad: boolean): string[] {
  const landscape = ['UIInterfaceOrientationLandscapeLeft', 'UIInterfaceOrientationLandscapeRight'];
  if (orientation === 'landscape') return landscape;
  if (orientation === 'portrait') return pad ? ['UIInterfaceOrientationPortrait', 'UIInterfaceOrientationPortraitUpsideDown'] : ['UIInterfaceOrientationPortrait'];
  return ['UIInterfaceOrientationPortrait', ...(pad ? ['UIInterfaceOrientationPortraitUpsideDown'] : []), ...landscape];
}

export function createIOSTarget(options: IOSTargetOptions): ExportTarget {
  return {id: iosTargetId, async export(project, context) {
    checkAbort(context.signal);
    const desktop = validateElectronSettings({...options.desktop, packageName: options.desktop?.packageName || project.options.title});
    let ios = validateIOSSettings(options.ios);
    if (!ios.bundleIdentifier) ios = {...ios, bundleIdentifier: await defaultIOSBundleIdentifier(desktop.packageName)};
    const version = iosVersion(desktop.version);
    if (desktop.versionCode > 2100000000) fail('IOS_SETTINGS', 'iOS build number is too large.');
    context.onProgress?.({phase: 'export', completed: 0, total: 3, message: 'load-ios-template'});
    const template = await parseIOSTemplate(await options.loadTemplate(context), context, options.templateSha256 || undefined);
    const name = iosBundleName(desktop.packageName), app = `Payload/${name}.app/`;
    const icon = project.icon ? decodeApplicationIcon(validateApplicationIcon(project.icon.data)) : undefined;
    // No asset catalog (actool needs macOS), so icons use the CFBundleIconFiles fallback.
    const phoneIcons = ['AppIcon60x60'], padIcons = ['AppIcon60x60', 'AppIcon76x76', 'AppIcon83.5x83.5'];
    const plist = patchIOSPlist(template.files['PlayerShell.app/Info.plist'], {
      CFBundleExecutable: template.manifest.executable,
      CFBundleName: desktop.packageName.slice(0, 64), CFBundleDisplayName: project.options.title.slice(0, 64) || desktop.packageName.slice(0, 64),
      CFBundleIdentifier: ios.bundleIdentifier, CFBundleShortVersionString: version, CFBundleVersion: String(desktop.versionCode),
      UISupportedInterfaceOrientations: orientations(ios.orientation, false),
      'UISupportedInterfaceOrientations~ipad': orientations(ios.orientation, true),
      UIStatusBarHidden: ios.fullscreen, UIRequiresFullScreen: true, UIViewControllerBasedStatusBarAppearance: true,
      ...(icon ? {
        CFBundleIcons: {CFBundlePrimaryIcon: {CFBundleIconFiles: phoneIcons}},
        'CFBundleIcons~ipad': {CFBundlePrimaryIcon: {CFBundleIconFiles: padIcons}}
      } : {})
    }, icon ? [] : ['CFBundleIcons', 'CFBundleIcons~ipad']);
    if (text(plist).includes('${GANDI_')) fail('IOS_PLIST', 'The iOS template Info.plist still contains unfilled placeholders.');
    const files: Zippable = {};
    for (const [path, data] of Object.entries(template.files)) {
      if (!path.startsWith('PlayerShell.app/')) continue;
      const relative = path.slice('PlayerShell.app/'.length);
      if (relative === 'Info.plist') continue;
      files[app + relative] = relative === template.manifest.executable ? [data, {os: 3, attrs: 0o100755 << 16}] : data;
    }
    files[app + 'Info.plist'] = plist;
    files[app + 'application.json'] = utf8.encode(JSON.stringify({title: project.options.title, width: project.options.width, height: project.options.height,
      orientation: ios.orientation, fullscreen: ios.fullscreen}));
    files[app + 'ios-preload.js'] = utf8.encode(preload);
    files[app + 'ios-audio-unlock.js'] = utf8.encode(audioUnlock);
    files[app + 'native-shell.json'] = utf8.encode(JSON.stringify({...template.manifest, archiveSha256: template.sha256}));
    files[app + 'NATIVE-LICENSE.txt'] = utf8.encode(nativeLicense);
    if (icon) for (const item of iconSizes) files[app + item.name] = encodeIconPNG(squareIcon(icon, item.size));
    context.onProgress?.({phase: 'export', completed: 1, total: 3, message: 'archive-project'});
    const site = await webOutput(project, 'zip-one-asset', true);
    for (const [path, bytes] of Object.entries(site.files)) files[app + 'www/' + safePath(path)] = bytes;
    checkAbort(context.signal);
    context.onProgress?.({phase: 'export', completed: 2, total: 3, message: 'compress-ipa'});
    const data = await zipFiles(files, context.signal); checkAbort(context.signal);
    return {filename: `${name}-unsigned.ipa`, type: 'application/octet-stream', data, warnings: [
      ...(project.runtime.manifest.distribution === 'review-required' ? ['Runtime license review is pending; local validation only.'] : []),
      'This .ipa is unsigned. Sign it yourself before installing (AltStore, SideStore, TrollStore, Xcode or an enterprise certificate).'
    ]};
  }};
}
