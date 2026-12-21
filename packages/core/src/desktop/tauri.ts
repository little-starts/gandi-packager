import {zipFiles} from '../archive';
import {downloadName, safePath, sha256, utf8} from '../bytes';
import {checkAbort, PackagerError} from '../errors';
import {webOutput} from '../html';
import type {ExportTarget, PackagerPlugin, PreparedProject, TaskContext} from '../types';
import {validateElectronSettings, type ElectronSettings} from './electron';
import {installWindowsIcon} from './icon';
import {desktopIcon} from './icon-raster';
import {validateUniversalExecutable} from './macho';
import {macOSIcon, macOSPlist} from './macos';
import type {Zippable} from 'fflate';
import nativeLicense from '../../LICENSE?raw';

export const tauriTargetId = 'tauri-win-x64';
export const tauriArm64TargetId = 'tauri-win-arm64';
export const tauriMacTargetId = 'tauri-mac-universal';
export const tauriLinuxTargetId = 'tauri-linux-x64';
export const tauriLinuxArm64TargetId = 'tauri-linux-arm64';
export function requireBridgeTemplate(shell:Uint8Array, project:PreparedProject) {
  if (!project.runtime.manifest.capabilities.includes('worker-bridge-v2')) {
    throw new PackagerError('RUNTIME_CAPABILITY','Rebuild the runtime with Worker Bridge V2 support.');
  }
  const marker=utf8.encode('GANDI_HOST_BRIDGE_V2');
  for(let i=shell.indexOf(marker[0]);i>=0;i=shell.indexOf(marker[0],i+1)) {
    if(marker.every((byte,j)=>shell[i+j]===byte))return;
  }
  throw new PackagerError('TAURI_TEMPLATE','This integration requires a GANDI_HOST_BRIDGE_V2 template.');
}
export interface TauriTargetOptions {
  /** Trusted build code only. Never deserialize scripts or grants from project data. */
  integration?(project: PreparedProject, version: string): Promise<{
    hostScript?: string; guestScript?: string; metadata?: unknown;
    bridge?: {
      origins?: string[]; sessionOrigins?: string[];
      update?: {manifestURL: string; publicKey: string; allowedOrigins: string[]; appId: string;
        platform: string; arch: string; format?: string; protocol: number;
        /** Desktop releases use ZIP (wrap the single Windows EXE); Android uses APK. */
        current: {sequence: number; releaseId: string; version: string; notes?: string}};
    };
  } | undefined>;
  platform?: 'win32' | 'darwin' | 'linux';
  architecture?: 'x64' | 'arm64' | 'universal';
  /** Pinned by the trusted packager, never read from the project. */
  sha256: string;
  loadShell(context: TaskContext): Promise<Uint8Array>;
  settings?: ElectronSettings;
  identifier?: string;
  plugins?: PackagerPlugin[];
}

function isWindowsTemplate(bytes: Uint8Array, architecture: 'x64' | 'arm64') {
  if (bytes.length < 64 || bytes[0] !== 77 || bytes[1] !== 90) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const pe = view.getUint32(60, true);
  return pe >= 64 && pe + 26 <= bytes.length && view.getUint32(pe, true) === 0x4550 &&
    view.getUint16(pe + 4, true) === (architecture === 'arm64' ? 0xaa64 : 0x8664) && view.getUint16(pe + 24, true) === 0x20b;
}

function isLinuxTemplate(bytes: Uint8Array, architecture: 'x64' | 'arm64') {
  if (bytes.length < 64) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const type = view.getUint16(16, true);
  // ELF64, little-endian, executable or position-independent executable.
  if (view.getUint32(0) !== 0x7f454c46 || bytes[4] !== 2 || bytes[5] !== 1 || bytes[6] !== 1 ||
      (type !== 2 && type !== 3) || view.getUint16(18, true) !== (architecture === 'arm64' ? 183 : 62) ||
      view.getUint16(52, true) !== 64 || view.getUint16(54, true) !== 56) return false;
  const start = Number(view.getBigUint64(32, true)), count = view.getUint16(56, true);
  if (start < 64 || start + count * 56 > bytes.length) return false;
  const entry = view.getBigUint64(24, true);
  for (let i = 0; i < count; i++) {
    const at = start + i * 56;
    if (view.getUint32(at, true) !== 1 || !(view.getUint32(at + 4, true) & 1)) continue;
    const address = view.getBigUint64(at + 16, true), size = view.getBigUint64(at + 32, true);
    if (entry >= address && entry < address + size && view.getBigUint64(at + 8, true) + size <= BigInt(bytes.length)) return true;
  }
  return false;
}

function macBundle(name: string, version: string, identifier: string, shell: Uint8Array, zip: Uint8Array, json: Uint8Array, icon?: Uint8Array): Zippable {
  const root = `${name}.app/Contents/`;
  const plist = macOSPlist(utf8.encode('<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundlePackageType</key><string>APPL</string><key>NSPrincipalClass</key><string>NSApplication</string><key>NSHighResolutionCapable</key><true/></dict></plist>'), {
    CFBundleExecutable: 'gandi-player', CFBundleName: name, CFBundleDisplayName: name,
    CFBundleIdentifier: `org.gandipackager.tauri.${identifier.slice(0, 32)}`,
    CFBundleVersion: version, CFBundleShortVersionString: version, LSMinimumSystemVersion: '13.0',
    ...(icon ? {CFBundleIconFile: 'application.icns'} : {})
  });
  return {
    [root + 'Info.plist']: plist,
    [root + 'MacOS/gandi-player']: [shell, {os: 3, attrs: 0o100755 << 16}],
    [root + 'Resources/game.zip']: [zip, {level: 0}],
    [root + 'Resources/app.json']: json,
    [root + 'Resources/NATIVE-LICENSE.txt']: utf8.encode(nativeLicense),
    ...(icon ? {[root + 'Resources/application.icns']: icon} : {})
  };
}

export function createTauriTarget(options: TauriTargetOptions): ExportTarget {
  const architecture = options.architecture ?? (options.platform === 'darwin' ? 'universal' : 'x64');
  const mac = architecture === 'universal';
  const linux = options.platform === 'linux';
  if (options.platform && (options.platform === 'darwin') !== mac) {
    throw new PackagerError('TAURI_TEMPLATE', 'Universal templates are required for macOS only.');
  }
  const id = mac ? tauriMacTargetId : linux ? (architecture === 'arm64' ? tauriLinuxArm64TargetId : tauriLinuxTargetId)
    : architecture === 'arm64' ? tauriArm64TargetId : tauriTargetId;
  return {id, async export(project, context) {
    checkAbort(context.signal);
    const settings = validateElectronSettings({...options.settings, packageName: options.settings?.packageName || project.options.title});
    const identifier = await sha256(utf8.encode(options.identifier?.trim() || settings.packageName));
    const shell = new Uint8Array(await options.loadShell(context));
    const validate = linux ? isLinuxTemplate : isWindowsTemplate;
    if ((!mac && !validate(shell, architecture)) || await sha256(shell) !== options.sha256) {
      throw new PackagerError('TAURI_TEMPLATE', `Expected the pinned ${id} template (protocol v1).`);
    }
    if (mac) validateUniversalExecutable(shell);
    checkAbort(context.signal);
    context.onProgress?.({phase: 'export', completed: 0, total: 1, message: 'archive-project'});
    const integration = await options.integration?.(project, settings.version);
    if(integration?.bridge) requireBridgeTemplate(shell, project);
    const {files} = await webOutput(project, 'zip-one-asset', true, true, options.plugins, context.signal, identifier, integration);
    if (!files['index.html'] || !files['game.html']) throw new PackagerError('TAURI_SITE', 'Missing player documents.');
    for (const [path, data] of Object.entries(files)) {
      safePath(path);
      if (data.length > 512 * 1024 * 1024) throw new PackagerError('TAURI_SITE', `Resource exceeds 512 MiB: ${path}`);
    }
    const zip = await zipFiles(files, context.signal);
    checkAbort(context.signal);
    const json = utf8.encode(JSON.stringify({schemaVersion: 1, bridge: integration?.bridge, identifier, name: settings.packageName,
      version: settings.version, width: project.options.width, height: project.options.height,
      windowMode: settings.windowMode, windowControls: settings.windowControls, escapeBehavior: settings.escapeBehavior}));
    if (json.length > 65536) throw new PackagerError('TAURI_SITE', 'Application configuration exceeds 64 KiB.');
    const warnings = project.runtime.manifest.distribution === 'review-required' ? ['Runtime license review is pending; local validation only.'] : [];
    const name = downloadName(settings.packageName);
    if (mac) {
      const bundle = macBundle(name, settings.version.split('-')[0], identifier, shell, zip, json, project.icon && macOSIcon(project.icon));
      const data = await zipFiles(bundle, context.signal);
      checkAbort(context.signal);
      context.onProgress?.({phase: 'export', completed: 1, total: 1});
      return {filename: `${name}-mac-universal.zip`, type: 'application/zip', data,
        warnings: [...warnings, 'Requires macOS 13+. This app is not Developer ID signed or notarized.']};
    }
    const exe = !linux && project.icon ? installWindowsIcon(shell, desktopIcon(project.icon, 'win32')) : shell;
    const data = new Uint8Array(exe.length + zip.length + json.length + 32);
    data.set(exe);
    data.set(zip, exe.length);
    data.set(json, exe.length + zip.length);
    data.set(utf8.encode('GANDIPKG'), data.length - 32);
    const footer = new DataView(data.buffer, data.length - 32);
    footer.setUint32(8, 1, true);
    footer.setBigUint64(16, BigInt(zip.length), true);
    footer.setBigUint64(24, BigInt(json.length), true);
    if (linux) {
      // Use an archive so the browser download can retain the Unix execute bit.
      const filename = `${name}-linux-${architecture}`;
      const archive = await zipFiles({[filename]: [data, {os: 3, attrs: 0o100755 << 16}]}, context.signal, 0);
      checkAbort(context.signal);
      context.onProgress?.({phase: 'export', completed: 1, total: 1});
      return {filename: filename + '.zip', type: 'application/zip', data: archive,
        warnings: [...warnings, 'Requires GTK 3 and WebKitGTK 4.1. Extract with Unix executable permissions intact.']};
    }
    context.onProgress?.({phase: 'export', completed: 1, total: 1});
    return {filename: name + (architecture === 'arm64' ? '-arm64.exe' : '.exe'), type: 'application/vnd.microsoft.portable-executable', data, warnings};
  }};
}
