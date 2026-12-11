import type {Zippable} from 'fflate';
import {zipFiles} from '../archive';
import {webOutput} from '../html';
import {downloadName, safePath, sha256, utf8} from '../bytes';
import {checkAbort, PackagerError} from '../errors';
import type {ExportTarget, PreparedProject, TaskContext} from '../types';
import {validateApplicationIcon} from '../application-icon';
import {desktopIcon} from './icon-raster';
import {validateElectronSettings, type ElectronSettings} from './electron';

/**
 * Formats that need a native compiler (csc.exe for WebView2, Gradle for Android).
 * A browser cannot run those, so these targets only prepare the site and a small
 * build request; a trusted host (for example the local dev server) does the compile.
 */
export const webview2TargetId = 'webview2-win64';
export const androidTargetId = 'android-apk';
export type NativeTargetId = typeof webview2TargetId | typeof androidTargetId;

export interface AndroidSettings {
  /** Java-style application ID, for example com.example.game. Empty derives one from the title. */
  packageName?: string;
  orientation?: 'landscape' | 'portrait' | 'unspecified';
  fullscreen?: boolean;
}

/** Everything a native builder needs; the site is an ordinary prepared zip-one-asset site. */
export interface NativeBuildRequest {
  target: NativeTargetId;
  /** zip of the prepared site directory (index.html, game.html, runtime files). */
  site: Uint8Array;
  title: string;
  /** Output file base name, already safe for every file system. */
  name: string;
  width: number;
  height: number;
  version: string;
  versionCode: number;
  desktop: Required<ElectronSettings>;
  android?: Required<AndroidSettings>;
  /** WebView2: ICO or PNG ≤ 256 px. Android: PNG. */
  icon?: {data: Uint8Array; mediaType: 'image/png' | 'image/x-icon'};
  /** Stable per-app identity so storage survives rebuilds of the same app. */
  applicationId: string;
}
export interface NativeBuildResult {filename: string; data: Uint8Array; warnings?: string[]}
export type NativeBuilder = (request: NativeBuildRequest, context: TaskContext) => Promise<NativeBuildResult>;

export interface NativeTargetOptions {
  desktop?: ElectronSettings;
  android?: AndroidSettings;
  build: NativeBuilder;
}

const androidPackagePattern = /^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z][a-zA-Z0-9_]*)+$/;
const javaKeywords = new Set(['abstract', 'assert', 'boolean', 'break', 'byte', 'case', 'catch', 'char', 'class', 'const', 'continue', 'default', 'do', 'double', 'else', 'enum', 'extends', 'final', 'finally', 'float', 'for', 'goto', 'if', 'implements', 'import', 'instanceof', 'int', 'interface', 'long', 'native', 'new', 'package', 'private', 'protected', 'public', 'return', 'short', 'static', 'strictfp', 'super', 'switch', 'synchronized', 'this', 'throw', 'throws', 'transient', 'try', 'void', 'volatile', 'while']);

export function validateAndroidSettings(settings: AndroidSettings = {}): Required<AndroidSettings> {
  const value = {packageName: '', orientation: 'unspecified', fullscreen: true, ...settings};
  if (Object.keys(value).some(key => !['packageName', 'orientation', 'fullscreen'].includes(key)) ||
      typeof value.packageName !== 'string' || value.packageName.length > 150 ||
      (value.packageName && (!androidPackagePattern.test(value.packageName) || value.packageName.split('.').some(part => javaKeywords.has(part)))) ||
      !['landscape', 'portrait', 'unspecified'].includes(value.orientation) || typeof value.fullscreen !== 'boolean') {
    throw new PackagerError('ANDROID_SETTINGS', 'Invalid Android settings. Package names look like com.example.game.');
  }
  return value as Required<AndroidSettings>;
}

/** A valid, stable package name for a title when the author left it empty. */
export async function defaultAndroidPackageName(title: string): Promise<string> {
  return 'org.gandipackager.app' + (await sha256(utf8.encode(title))).slice(0, 12);
}

async function prepare(target: NativeTargetId, project: PreparedProject, options: NativeTargetOptions, context: TaskContext): Promise<NativeBuildRequest> {
  checkAbort(context.signal);
  const desktop = validateElectronSettings({...options.desktop, versionCode: options.desktop?.versionCode ?? 1, packageName: options.desktop?.packageName || project.options.title});
  const name = downloadName(desktop.packageName);
  const source = project.icon ? validateApplicationIcon(project.icon.data) : undefined;
  let icon: NativeBuildRequest['icon'];
  if (source && target === webview2TargetId) icon = desktopIcon(source, 'win32');
  else if (source && target === androidTargetId) icon = source.mediaType === 'image/png' ? source : desktopIcon(source, 'linux');
  let android: Required<AndroidSettings> | undefined;
  if (target === androidTargetId) {
    android = validateAndroidSettings(options.android);
    if (!android.packageName) android = {...android, packageName: await defaultAndroidPackageName(desktop.packageName)};
    if (!/^\d+\.\d+\.\d+$/.test(desktop.version)) throw new PackagerError('ANDROID_SETTINGS', 'Android versions must look like 1.2.3.');
    if (desktop.versionCode > 2100000000) throw new PackagerError('ANDROID_SETTINGS', 'Android version code is too large.');
  }
  context.onProgress?.({phase: 'export', completed: 0, total: 2, message: 'archive-project'});
  // Android loads one document; WebView2 serves the game from its own origin like Electron.
  const site = await webOutput(project, 'zip-one-asset', true, target === webview2TargetId);
  const files: Zippable = {};
  for (const [path, bytes] of Object.entries(site.files)) files[safePath(path)] = bytes;
  const zipped = await zipFiles(files, context.signal);
  checkAbort(context.signal);
  const applicationId = (await sha256(utf8.encode(desktop.packageName + '\0' + project.options.title))).slice(0, 32);
  return {target, site: zipped, title: project.options.title, name, width: project.options.width, height: project.options.height,
    version: desktop.version, versionCode: desktop.versionCode, desktop, ...(android ? {android} : {}), ...(icon ? {icon} : {}), applicationId};
}

function nativeTarget(id: NativeTargetId, options: NativeTargetOptions): ExportTarget {
  return {id, async export(project, context) {
    const request = await prepare(id, project, options, context);
    context.onProgress?.({phase: 'export', completed: 1, total: 2, message: id === webview2TargetId ? 'compile-webview2' : 'compile-android'});
    const result = await options.build(request, context);
    checkAbort(context.signal);
    const expected = id === webview2TargetId ? /\.exe$/i : /\.apk$/i;
    if (!(result?.data instanceof Uint8Array) || !result.data.length || typeof result.filename !== 'string' || !expected.test(result.filename))
      throw new PackagerError('NATIVE_BUILD', 'The native builder returned an unexpected file.');
    return {filename: result.filename, type: id === webview2TargetId ? 'application/vnd.microsoft.portable-executable' : 'application/vnd.android.package-archive',
      data: result.data, warnings: [
        ...(project.runtime.manifest.distribution === 'review-required' ? ['Runtime license review is pending; local validation only.'] : []),
        ...(result.warnings || [])
      ]};
  }};
}

/** Windows single-file .exe on the system WebView2 runtime (x64). */
export const createWebView2Target = (options: NativeTargetOptions) => nativeTarget(webview2TargetId, options);
/** Android APK in a WebView shell. */
export const createAndroidTarget = (options: NativeTargetOptions) => nativeTarget(androidTargetId, options);
