import {zipFiles, unzipFiles} from '../archive';
import {downloadName, safePath, sha256, utf8, text} from '../bytes';
import {checkAbort, PackagerError} from '../errors';
import {webOutput} from '../html';
import {validateApplicationIcon} from '../application-icon';
import {macOSIcon, macOSPlist} from './macos';
import {validateUniversalExecutable} from './macho';
import {validateElectronSettings, type ElectronSettings} from './electron';
import type {ExportTarget, TaskContext} from '../types';
import preload from './wkwebview-preload.js?raw';
import nativeLicense from '../../LICENSE?raw';
import type {Zippable} from 'fflate';

export const wkwebviewTargetId = 'wkwebview-mac';
export const maximumWKWebViewShellBytes = 64 * 1024 * 1024;
export interface WKWebViewShellManifest {
  schemaVersion: 1;
  protocol: 1;
  platform: 'darwin';
  architecture: 'universal';
  minimumSystemVersion: '13.0';
  filename: 'player-shell';
  sha256: string;
  source: {repository: string; commit: string; license: 'MIT'; files: Array<{path: string; sha256: string}>};
}
/** Trusted authoring input. Never construct a native-shell provider from a project/theme. */
export interface WKWebViewShell {manifest: WKWebViewShellManifest; data: Uint8Array}
export type WKWebViewShellLoader = (context: TaskContext) => Promise<WKWebViewShell>;
export interface WKWebViewTargetOptions {loadShell: WKWebViewShellLoader; settings?: ElectronSettings}

export function validateWKWebViewManifest(input: unknown): WKWebViewShellManifest {
  const value = input as WKWebViewShellManifest;
  const invalid = (): never => {throw new PackagerError('WK_SHELL_MANIFEST', 'Invalid installed WKWebView shell manifest.');};
  const hash = (value: unknown) => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
  if (!value || value.schemaVersion !== 1 || value.protocol !== 1 || value.platform !== 'darwin' || value.architecture !== 'universal' ||
      value.minimumSystemVersion !== '13.0' || value.filename !== 'player-shell' || !hash(value.sha256) || !value.source ||
      value.source.license !== 'MIT' || typeof value.source.commit !== 'string' || !/^[0-9a-f]{40}$/.test(value.source.commit) ||
      typeof value.source.repository !== 'string' || value.source.repository.length > 1024 ||
      !Array.isArray(value.source.files) || value.source.files.length < 6 || value.source.files.length > 32) return invalid();
  const paths = new Set<string>();
  for (const file of value.source.files) {
    if (!file || typeof file.path !== 'string' || !hash(file.sha256) || paths.has(file.path)) return invalid();
    safePath(file.path); paths.add(file.path);
  }
  for (const path of ['native/macos/StaticHTTP.swift', 'native/macos/LoopbackServer.swift', 'native/macos/NativeBridge.swift', 'native/macos/PlayerShell.swift', 'scripts/build-wkwebview.mjs', 'packages/core/src/desktop/wkwebview-preload.js']) if (!paths.has(path)) return invalid();
  return structuredClone(value);
}

export async function validateWKWebViewShell(shell: WKWebViewShell, context: TaskContext = {}): Promise<WKWebViewShell> {
  checkAbort(context.signal);
  const manifest = validateWKWebViewManifest(shell?.manifest);
  if (!(shell.data instanceof Uint8Array) || shell.data.length > maximumWKWebViewShellBytes || await sha256(shell.data) !== manifest.sha256) {
    throw new PackagerError('WK_SHELL_INTEGRITY', 'WKWebView shell checksum does not match its trusted manifest.');
  }
  if (manifest.source.files.find(file => file.path === 'packages/core/src/desktop/wkwebview-preload.js')!.sha256 !== await sha256(utf8.encode(preload))) {
    throw new PackagerError('WK_SHELL_PROTOCOL', 'Rebuild the WKWebView shell for the installed desktop bridge.');
  }
  validateUniversalExecutable(shell.data); checkAbort(context.signal);
  return {manifest, data: shell.data};
}

/** Local build ZIP chosen by the author, outside game/component upload flows. */
export async function wkwebviewShellFromZIP(bytes: Uint8Array, context: TaskContext = {}): Promise<WKWebViewShell> {
  if (bytes.length > maximumWKWebViewShellBytes) throw new PackagerError('WK_SHELL_SIZE', 'WKWebView shell ZIP exceeds 64 MiB.');
  const files = await unzipFiles(bytes, context.signal, maximumWKWebViewShellBytes);
  if (Object.keys(files).some(path => !['manifest.json', 'player-shell', 'LICENSE.txt'].includes(path)) || !files['manifest.json'] || !files['player-shell'] || files['manifest.json'].length > 65536) {
    throw new PackagerError('WK_SHELL_LAYOUT', 'Choose the compiled WKWebView shell ZIP containing manifest.json and player-shell.');
  }
  let manifest: unknown;
  try {manifest = JSON.parse(text(files['manifest.json']));} catch {throw new PackagerError('WK_SHELL_MANIFEST', 'Invalid WKWebView shell manifest JSON.');}
  return validateWKWebViewShell({manifest: manifest as WKWebViewShellManifest, data: files['player-shell']}, context);
}

async function boundedResponse(response: Response, maximum: number, context: TaskContext): Promise<Uint8Array> {
  if (!response.ok) throw new PackagerError('WK_SHELL_DOWNLOAD', `WKWebView shell download: HTTP ${response.status}. Install the compiled shell or choose its local ZIP.`);
  const reader = response.body?.getReader();
  if (!reader) throw new PackagerError('WK_SHELL_DOWNLOAD', 'WKWebView shell download has no response body.');
  const chunks: Uint8Array[] = []; let size = 0;
  const abort = () => {void reader.cancel().catch(() => {});};
  context.signal?.addEventListener('abort', abort, {once: true});
  try {
    for (;;) {
      checkAbort(context.signal); const next = await reader.read(); if (next.done) break;
      size += next.value.length;
      if (size > maximum) {await reader.cancel(); throw new PackagerError('WK_SHELL_SIZE', 'WKWebView shell download exceeds its size limit.');}
      chunks.push(next.value);
    }
  } finally {context.signal?.removeEventListener('abort', abort); reader.releaseLock();}
  checkAbort(context.signal);
  const bytes = new Uint8Array(size); let offset = 0;
  for (const chunk of chunks) {bytes.set(chunk, offset); offset += chunk.length;}
  return bytes;
}

export function wkwebviewShellFromURL(baseURL: string, request: typeof fetch = fetch): WKWebViewShellLoader {
  const base = new URL(baseURL.endsWith('/') ? baseURL : baseURL + '/');
  let cached: WKWebViewShell | undefined;
  return async context => {
    checkAbort(context.signal);
    let manifest: WKWebViewShellManifest;
    try {
      const bytes = await boundedResponse(await request(new URL('manifest.json', base), {signal: context.signal, credentials: 'omit', redirect: 'error'}), 65536, context);
      manifest = validateWKWebViewManifest(JSON.parse(text(bytes)));
    } catch (error) {checkAbort(context.signal); if (error instanceof PackagerError) throw error; throw new PackagerError('WK_SHELL_DOWNLOAD', 'Could not load the installed WKWebView shell. Choose its compiled local ZIP.');}
    if (cached?.manifest.sha256 === manifest.sha256) return validateWKWebViewShell({manifest, data: cached.data}, context);
    const bytes = await boundedResponse(await request(new URL(manifest.filename, base), {signal: context.signal, credentials: 'omit', redirect: 'error'}), maximumWKWebViewShellBytes, context);
    cached = await validateWKWebViewShell({manifest, data: bytes}, context); return cached;
  };
}

export function createWKWebViewTarget(options: WKWebViewTargetOptions): ExportTarget {
  return {id: wkwebviewTargetId, async export(project, context) {
    checkAbort(context.signal);
    const settings = validateElectronSettings({...options.settings, packageName: options.settings?.packageName || project.options.title});
    const shell = await validateWKWebViewShell(await options.loadShell(context), context);
    const name = downloadName(settings.packageName), root = name + '.app/Contents/', resources = root + 'Resources/';
    const identifier = 'org.gandipackager.webview' + (await sha256(utf8.encode(name))).slice(0, 24);
    const icon = project.icon ? macOSIcon(validateApplicationIcon(project.icon.data)) : undefined;
    const plist = macOSPlist(utf8.encode('<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundlePackageType</key><string>APPL</string><key>NSPrincipalClass</key><string>NSApplication</string><key>NSHighResolutionCapable</key><true/><key>NSSupportsAutomaticGraphicsSwitching</key><true/><key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict></dict></plist>'), {
      CFBundleExecutable: name, CFBundleName: name, CFBundleDisplayName: project.options.title, CFBundleIdentifier: identifier,
      CFBundleVersion: settings.version.split('-')[0], CFBundleShortVersionString: settings.version.split('-')[0],
      LSMinimumSystemVersion: shell.manifest.minimumSystemVersion, ...(icon ? {CFBundleIconFile: 'application.icns'} : {})
    });
    const files: Zippable = {
      [root + 'Info.plist']: plist, [root + 'MacOS/' + name]: [shell.data, {os: 3, attrs: 0o100755 << 16}],
      [resources + 'application.json']: utf8.encode(JSON.stringify({title: project.options.title, width: project.options.width, height: project.options.height, ...settings})),
      [resources + 'desktop-preload.js']: utf8.encode(preload), [resources + 'native-shell.json']: utf8.encode(JSON.stringify(shell.manifest)),
      [resources + 'NATIVE-LICENSE.txt']: utf8.encode(nativeLicense)
    };
    if (icon) files[resources + 'application.icns'] = icon;
    const site = await webOutput(project, 'zip-one-asset', true);
    for (const [path, bytes] of Object.entries(site.files)) files[resources + 'site/' + safePath(path)] = bytes;
    const quoted = "'" + (name + '.app').replace(/'/g, "'\"'\"'") + "'";
    files['MACOS-README.txt'] = utf8.encode([
      'macOS WKWebView application — manual acceptance pending', '',
      'Requires macOS 13 or later. Uses the system WebKit, one game window and the original Gandi UI.',
      'Extract with Unix executable permissions intact. This is not a Developer ID signed or notarized release.',
      'On your Mac, locally sign and verify the test bundle before manual launch:', '',
      'codesign --force --deep --sign - -- ' + quoted, 'codesign --verify --deep --strict --verbose=2 -- ' + quoted, '',
      'Test original monitors/questions, corner menu, fullscreen, sound, resize, physical input and IME.',
      'No application was launched by the producer.',
      'Keep native/runtime dependency notices and corresponding source obligations when redistributing.', '', nativeLicense, ''
    ].join('\n'));
    context.onProgress?.({phase: 'export', completed: 0, total: 1, message: 'compress-desktop'});
    const data = await zipFiles(files, context.signal); checkAbort(context.signal);
    return {filename: name + '-darwin-wkwebview.zip', type: 'application/zip', data, warnings: [
      ...(project.runtime.manifest.distribution === 'review-required' ? ['Runtime license review is pending; local validation only.'] : []),
      'WKWebView requires user acceptance on macOS 13 or later. Local bundle signing, startup and device input have not been verified.'
    ]};
  }};
}
