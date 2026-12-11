import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {unzipSync} from 'fflate';
import {buildWebView2, webView2SDK} from './webview2';
import {buildAndroidApk, type AndroidToolchain} from './android';
import type {NativeBuildRequest, NativeBuildResult, NativeTargetId} from './desktop/native';

/**
 * Node-side builder for the native targets. Runs on a trusted machine (for example the
 * packager's own dev server) because it starts csc.exe or Gradle. Only ever compiles the
 * bundled templates; the project is embedded as data and never executed here.
 */
export interface NativeToolchains {
  /** Bytes of the pinned Microsoft.Web.WebView2 nupkg, or a loader for it. */
  webview2SDK?: () => Promise<Uint8Array>;
  android?: AndroidToolchain;
}
export interface NativeAvailability {
  target: NativeTargetId;
  available: boolean;
  /** Why it is unavailable, in plain words for the page. */
  reason?: string;
}

const csc = () => path.join(process.env.WINDIR || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const exe = process.platform === 'win32' ? '.bat' : '';

/** Android toolchain from GANDI_ANDROID_HOME, or JAVA_HOME + ANDROID_HOME + GANDI_GRADLE. */
export function androidToolchainFromEnvironment(env: NodeJS.ProcessEnv = process.env): AndroidToolchain | undefined {
  const bundle = env.GANDI_ANDROID_HOME && path.join(env.GANDI_ANDROID_HOME, 'components', 'android');
  const javaHome = bundle && existsSync(path.join(bundle, 'jdk')) ? path.join(bundle, 'jdk') : env.JAVA_HOME;
  const sdk = bundle && existsSync(path.join(bundle, 'sdk')) ? path.join(bundle, 'sdk') : env.ANDROID_HOME || env.ANDROID_SDK_ROOT;
  const gradle = bundle && existsSync(path.join(bundle, 'gradle')) ? path.join(bundle, 'gradle', 'bin', 'gradle' + exe) : env.GANDI_GRADLE;
  if (!javaHome || !sdk || !gradle) return undefined;
  return {javaHome, sdk, gradle, ...(bundle ? {gradleUserHome: path.join(env.GANDI_ANDROID_HOME!, 'caches', 'gradle')} : {})};
}

/** Pinned WebView2 SDK: a local nupkg (WEBVIEW2_SDK_PACKAGE) or a one-time NuGet download, cached on disk. */
export function webview2SDKLoader(cacheDirectory: string, env: NodeJS.ProcessEnv = process.env): () => Promise<Uint8Array> {
  let memory: Uint8Array | undefined;
  return async () => {
    if (memory) return memory;
    const cached = path.join(cacheDirectory, `microsoft.web.webview2.${webView2SDK.version}.nupkg`);
    let bytes: Uint8Array | undefined;
    if (env.WEBVIEW2_SDK_PACKAGE) bytes = new Uint8Array(readFileSync(env.WEBVIEW2_SDK_PACKAGE));
    else if (existsSync(cached)) bytes = new Uint8Array(readFileSync(cached));
    else {
      const url = `https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/${webView2SDK.version}/microsoft.web.webview2.${webView2SDK.version}.nupkg`;
      const response = await fetch(url, {signal: AbortSignal.timeout(120000)});
      if (!response.ok) throw Error(`WebView2 SDK download returned HTTP ${response.status}.`);
      bytes = new Uint8Array(await response.arrayBuffer());
    }
    if (sha256(bytes) !== webView2SDK.sha256) throw Error('WebView2 SDK checksum does not match the pinned version.');
    if (!env.WEBVIEW2_SDK_PACKAGE && !existsSync(cached)) {mkdirSync(cacheDirectory, {recursive: true}); writeFileSync(cached, bytes);}
    return (memory = bytes);
  };
}

/** Which native targets this machine can build right now. */
export function nativeAvailability(toolchains: NativeToolchains): NativeAvailability[] {
  const webview2: NativeAvailability = process.platform !== 'win32'
    ? {target: 'webview2-win64', available: false, reason: 'WebView2 .exe builds need Windows.'}
    : !existsSync(csc()) ? {target: 'webview2-win64', available: false, reason: 'The .NET Framework 4.x compiler (csc.exe) was not found.'}
    : !toolchains.webview2SDK ? {target: 'webview2-win64', available: false, reason: 'No WebView2 SDK source is configured.'}
    : {target: 'webview2-win64', available: true};
  const android = toolchains.android;
  const missing = android && [path.join(android.javaHome, 'bin', process.platform === 'win32' ? 'keytool.exe' : 'keytool'), android.gradle, path.join(android.sdk, 'platforms', 'android-35')].find(file => !existsSync(file));
  const apk: NativeAvailability = !android
    ? {target: 'android-apk', available: false, reason: 'No Android toolchain. Set GANDI_ANDROID_HOME, or JAVA_HOME + ANDROID_HOME + GANDI_GRADLE (JDK 17, SDK 35, Gradle 8.8).'}
    : missing ? {target: 'android-apk', available: false, reason: `Android toolchain is incomplete: ${missing}`}
    : {target: 'android-apk', available: true};
  return [webview2, apk];
}

function extractSite(zip: Uint8Array, directory: string) {
  const root = path.resolve(directory);
  for (const [name, data] of Object.entries(unzipSync(zip))) {
    if (name.endsWith('/')) continue;
    const file = path.resolve(root, name);
    if (!file.startsWith(root + path.sep)) throw Error('Unsafe site path.');
    mkdirSync(path.dirname(file), {recursive: true});
    writeFileSync(file, data);
  }
}

export async function buildNative(request: NativeBuildRequest, toolchains: NativeToolchains, options: {signal?: AbortSignal; onOutput?(text: string): void} = {}): Promise<NativeBuildResult> {
  const status = nativeAvailability(toolchains).find(item => item.target === request.target);
  if (!status?.available) throw Object.assign(Error(status?.reason || 'Unsupported native target.'), {code: 'NATIVE_UNAVAILABLE'});
  const job = mkdtempSync(path.join(tmpdir(), 'gandi-packager-native-'));
  try {
    const siteDirectory = path.join(job, 'site');
    extractSite(request.site, siteDirectory);
    options.signal?.throwIfAborted();
    if (request.target === 'webview2-win64') {
      const sdk = unzipSync(await toolchains.webview2SDK!());
      const hostFiles: Record<string, Uint8Array> = {
        'Microsoft.Web.WebView2.Core.dll': sdk['lib/net462/Microsoft.Web.WebView2.Core.dll'],
        'Microsoft.Web.WebView2.WinForms.dll': sdk['lib/net462/Microsoft.Web.WebView2.WinForms.dll'],
        'WebView2Loader.dll': sdk['runtimes/win-x64/native/WebView2Loader.dll'] || sdk['build/native/x64/WebView2Loader.dll']
      };
      const notices: Record<string, Uint8Array> = {};
      if (sdk['LICENSE.txt']) notices['WebView2-LICENSE.txt'] = sdk['LICENSE.txt'];
      const siteNotices = path.join(siteDirectory, 'THIRD_PARTY_NOTICES.txt');
      if (existsSync(siteNotices)) notices['SITE-THIRD-PARTY-NOTICES.txt'] = readFileSync(siteNotices);
      const filename = request.name + '.exe';
      const output = path.join(job, 'out', filename);
      options.signal?.throwIfAborted();
      buildWebView2({siteDirectory, output, buildDirectory: path.join(job, 'build'), hostFiles, notices, applicationId: request.applicationId,
        settings: {title: request.title, width: request.width, height: request.height, ...request.desktop},
        ...(request.icon ? {icon: request.icon.data} : {})});
      return {filename, data: new Uint8Array(readFileSync(output)),
        warnings: ['The .exe needs the Microsoft Edge WebView2 runtime (built into Windows 11) and .NET Framework 4.6.2 or later. It is not code-signed.']};
    }
    const android = request.android!;
    const filename = request.name + '.apk';
    const output = path.join(job, 'out', filename);
    mkdirSync(path.dirname(output), {recursive: true});
    const result = await buildAndroidApk({siteDirectory, output, packageName: android.packageName, appName: request.title,
      version: request.version, versionCode: request.versionCode, orientation: android.orientation, fullscreen: android.fullscreen,
      ...(request.icon?.mediaType === 'image/png' ? {icon: request.icon.data} : {}),
      toolchain: toolchains.android!, buildDirectory: path.join(job, 'build'), signal: options.signal, onOutput: options.onOutput});
    return {filename, data: new Uint8Array(readFileSync(output)), warnings: result.generatedKey
      ? ['Signed with a new throwaway key. Android treats a rebuild as a different app, so players must uninstall before updating.'] : []};
  } finally {
    rmSync(job, {recursive: true, force: true});
  }
}
