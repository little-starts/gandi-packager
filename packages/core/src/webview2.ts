import {readFileSync, writeFileSync, mkdirSync, readdirSync, lstatSync, existsSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {zipSync, unzipSync} from 'fflate';
import {parse, serialize, defaultTreeAdapter as tree} from 'parse5';

export const webView2SDK = {
  version: '1.0.4191.47',
  sha256: 'f492bbf547d0da329553b6727435b677579b1e9f91cc9e4a1ad029366d5f23d0',
} as const;

export const hash = (bytes: Uint8Array | string): string =>
  createHash('sha256').update(bytes).digest('hex');

export interface WebView2Assets {
  playerSource: string;
  preload: string;
  license: string;
}

export interface RefreshPreparedHostOptions {
  script: Uint8Array | string;
  style: Uint8Array | string;
  bootstrap?: Uint8Array | string;
}

export interface BuildWebView2Options {
  siteDirectory: string;
  settings: Record<string, any>;
  hostFiles: Record<string, Uint8Array>;
  output: string;
  buildDirectory: string;
  applicationId: string;
  icon?: Uint8Array;
  notices?: Record<string, Uint8Array>;
  siteOverrides?: Record<string, Uint8Array>;
  /** Optional hook to modify the embedded payload files before packaging. */
  postProcessFiles?: (files: Record<string, Uint8Array>) => void;
  sources?: {
    player?: string;
    preload?: string;
  };
}

export interface BuildWebView2Result {
  format: 'block-webview2-1';
  applicationId: string;
  buildId: string;
  extract: Record<string, string>;
  site: Record<string, string>;
  dependencies: {
    webview2SDK: typeof webView2SDK;
    systemRuntime: string;
    framework: string;
  };
  singleDistributionFile: true;
  extractsTrustedHelpersAtRuntime: true;
  filename: string;
  bytes: number;
  sha256: string;
  payloadSHA256: string;
  verifiedEmbeddedEntries: number;
  verifiedSiteResources: number;
  launchedApplication: false;
}

function resolveCorePackageRoot(): string {
  const here = typeof __dirname === 'string' ? __dirname : path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(here, '..');
}

function firstExisting(candidates: string[], label: string): string {
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  throw new Error(`Unable to locate ${label} inside @gandi-packager/core.`);
}

/** Resolve bundled WebView2 host source files from the installed @gandi-packager/core package. */
export function resolveWebView2Assets(): WebView2Assets {
  const coreRoot = resolveCorePackageRoot();
  const repoRoot = path.resolve(coreRoot, '../..');
  return {
    playerSource: firstExisting([
      path.join(coreRoot, 'webview2', 'Player.cs'),
      path.join(repoRoot, 'native', 'webview2', 'Player.cs'),
    ], 'WebView2 Player.cs'),
    preload: firstExisting([
      path.join(coreRoot, 'webview2', 'webview2-preload.js'),
      path.join(coreRoot, 'src', 'desktop', 'webview2-preload.js'),
    ], 'webview2-preload.js'),
    license: firstExisting([
      path.join(coreRoot, 'LICENSE'),
      path.join(repoRoot, 'LICENSE'),
    ], 'LICENSE'),
  };
}

const json = (value: unknown) => Buffer.from(JSON.stringify(value, null, 2) + '\n');

/** Replace only the bootstrap script source inside one guest document. */
function rewriteGuestBootstrap(document: string, {bootstrap}: {bootstrap: Uint8Array | string}): string {
  const attribute = (node: any, name: string) => node.attrs?.find((item: any) => item.name === name)?.value;
  const guest = parse(document, {sourceCodeLocationInfo: true}) as any;
  const candidates: any[] = [];
  const find = (node: any) => {
    if (node.tagName === 'script' && attribute(node, 'src')?.startsWith('data:text/javascript;base64,')) candidates.push(node);
    for (const child of node.childNodes || []) find(child);
  };
  find(guest);
  if (candidates.length !== 1) throw Error('Unsupported prepared guest bootstrap layout.');
  const location = candidates[0].sourceCodeLocation.attrs.src;
  return document.slice(0, location.startOffset) + 'src="data:text/javascript;base64,' + Buffer.from(bootstrap).toString('base64') + '"' + document.slice(location.endOffset);
}

/** Refresh the bootstrap of the separately served game document (desktop hosts). */
export function refreshPreparedGuest(document: string, bootstrap: Uint8Array | string): Uint8Array {
  const result = rewriteGuestBootstrap(document, {bootstrap});
  const again = parse(result) as any;
  const scripts: any[] = [];
  const attribute = (node: any, name: string) => node.attrs?.find((item: any) => item.name === name)?.value;
  const find = (node: any) => {
    if (node.tagName === 'script' && attribute(node, 'src')?.startsWith('data:text/javascript;base64,')) scripts.push(node);
    for (const child of node.childNodes || []) find(child);
  };
  find(again);
  const expected = 'data:text/javascript;base64,' + Buffer.from(bootstrap).toString('base64');
  if (scripts.length !== 1 || attribute(scripts[0], 'src') !== expected) throw Error('Prepared game bootstrap changed.');
  return Buffer.from(result);
}

/** Refresh the host around an immutable guest/config. */
export function refreshPreparedHost(document: string, {script, style, bootstrap}: RefreshPreparedHostOptions): Uint8Array {
  const parsed = parse(document) as any;
  const elements: any[] = [];
  const visit = (node: any) => {
    if (node.tagName) elements.push(node);
    for (const child of node.childNodes || []) visit(child);
  };
  visit(parsed);
  const attribute = (node: any, name: string) => node.attrs?.find((item: any) => item.name === name)?.value;
  const config = elements.find(node => attribute(node, 'id') === 'block-host-config');
  const body = elements.find(node => node.tagName === 'body');
  const head = elements.find(node => node.tagName === 'head');
  const scripts = body?.childNodes.filter((node: any) => node.tagName === 'script' && attribute(node, 'src')?.startsWith('data:text/javascript;base64,'));
  const styles = head?.childNodes.filter((node: any) => node.tagName === 'style' || (node.tagName === 'link' && attribute(node, 'rel') === 'stylesheet' && attribute(node, 'href')?.startsWith('data:text/css;base64,')));
  const decodedScript = (node: any) => Buffer.from(attribute(node, 'src').slice('data:text/javascript;base64,'.length), 'base64').toString();
  const decodedStyle = (node: any) => node.tagName === 'link' ? Buffer.from(attribute(node, 'href').slice('data:text/css;base64,'.length), 'base64').toString() : node.childNodes.map((child: any) => child.value || '').join('');
  const inlineScripts = scripts || [];
  const hostScript = inlineScripts.length === 1 ? inlineScripts[0] : inlineScripts.find((node: any) => decodedScript(node).includes('blockDesktop'));
  const inlineStyles = styles || [];
  const hostStyle = inlineStyles.length === 1 ? inlineStyles[0] : inlineStyles.find((node: any) => decodedStyle(node).includes('.host-stage'));
  if (!config || !hostScript || !hostStyle) throw Error('Unsupported prepared player host layout.');
  const originalConfig = config.childNodes.map((node: any) => node.value || '').join('');
  let expectedConfig = originalConfig;
  if (bootstrap !== undefined) {
    const options = JSON.parse(originalConfig);
    if (typeof options.gameDocument !== 'string') throw Error('The guest document is served separately; refresh it with refreshPreparedGuest.');
    options.gameDocument = rewriteGuestBootstrap(options.gameDocument, {bootstrap});
    expectedConfig = JSON.stringify(options).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');
    for (const child of [...config.childNodes]) tree.detachNode(child);
    tree.insertText(config, expectedConfig);
  }
  hostScript.attrs.find((item: any) => item.name === 'src').value = 'data:text/javascript;base64,' + Buffer.from(script).toString('base64');
  if (hostStyle.tagName === 'link') hostStyle.attrs.find((item: any) => item.name === 'href').value = 'data:text/css;base64,' + Buffer.from(style).toString('base64');
  else {
    for (const child of [...hostStyle.childNodes]) tree.detachNode(child);
    tree.insertText(hostStyle, Buffer.from(style).toString('utf8'));
  }
  const result = serialize(parsed);
  const again = parse(result) as any;
  let preserved: string | undefined;
  const find = (node: any) => {
    if (node.attrs?.some((item: any) => item.name === 'id' && item.value === 'block-host-config')) preserved = node.childNodes.map((child: any) => child.value || '').join('');
    for (const child of node.childNodes || []) find(child);
  };
  find(again);
  if (preserved !== expectedConfig) throw Error('Prepared guest configuration changed.');
  return Buffer.from(result);
}

/** Package a prepared site into a single-file Windows WebView2 executable. */
export function buildWebView2({siteDirectory, settings, hostFiles, output, buildDirectory, applicationId, icon, notices = {}, siteOverrides = {}, postProcessFiles, sources = {}}: BuildWebView2Options): BuildWebView2Result {
  if (process.platform !== 'win32') throw Error('WebView2 builds require Windows and the .NET Framework compiler.');
  const normalizedSettings = {...settings};
  if (!/^[a-f0-9]{32}$/.test(applicationId)) throw Error('Invalid stable application identity.');
  for (const name of ['Microsoft.Web.WebView2.Core.dll', 'Microsoft.Web.WebView2.WinForms.dll', 'WebView2Loader.dll']) {
    if (!hostFiles[name]) throw Error('Missing WebView2 runtime file: ' + name);
  }
  const files: Record<string, Uint8Array> = Object.create(null);
  const walk = (directory: string, prefix = '') => {
    for (const name of readdirSync(directory)) {
      const full = path.join(directory, name);
      const stat = lstatSync(full);
      const relative = prefix + name;
      if (stat.isSymbolicLink() || name.includes('\\') || name === '..') throw Error('Unsafe site resource.');
      if (stat.isDirectory()) walk(full, relative + '/');
      else {
        const bytes = siteOverrides[relative] || readFileSync(full);
        files['site/' + relative] = bytes;
      }
    }
  };
  walk(siteDirectory);
  if (!files['site/index.html']) throw Error('Missing prepared player page.');
  const bundledAssets = (!sources.preload || !sources.player) ? resolveWebView2Assets() : null;
  const preload = readFileSync(sources.preload || bundledAssets!.preload);
  files['preload.js'] = preload;
  files['application.json'] = json(normalizedSettings);
  if (icon) files['application.ico'] = icon;
  for (const [name, bytes] of Object.entries(hostFiles)) {
    if (path.basename(name) !== name || name.includes('/')) throw Error('Invalid host resource name.');
    files['host/' + name] = bytes;
  }
  for (const [name, bytes] of Object.entries(notices)) files['notices/' + name] = bytes;
  if (postProcessFiles) postProcessFiles(files);
  const extract: Record<string, string> = Object.create(null);
  const siteHashes: Record<string, string> = Object.create(null);
  const hashes: Record<string, string> = Object.create(null);
  for (const name of Object.keys(files).sort()) {
    if (name === 'manifest.json' || /[\\:\0]/.test(name) || name.split('/').some(part => !part || part === '.' || part === '..')) {
      throw Error('Invalid embedded resource name: ' + name);
    }
    const bytes = files[name];
    if (!(bytes instanceof Uint8Array)) throw Error('Invalid embedded resource: ' + name);
    hashes[name] = hash(bytes);
    if (name.startsWith('site/')) siteHashes[name.slice(5)] = hashes[name];
    if (name.startsWith('host/')) {
      const leaf = name.slice(5);
      if (leaf.includes('/')) throw Error('Invalid host resource name: ' + name);
      extract[leaf] = hashes[name];
    }
  }
  for (const name of ['site/index.html', 'preload.js', 'application.json',
    'host/Microsoft.Web.WebView2.Core.dll', 'host/Microsoft.Web.WebView2.WinForms.dll', 'host/WebView2Loader.dll']) {
    if (!files[name]?.length) throw Error('Missing required embedded resource: ' + name);
  }
  const buildId = hash(json(hashes));
  const manifest = {
    format: 'block-webview2-1' as const,
    applicationId,
    buildId,
    extract,
    site: siteHashes,
    dependencies: {
      webview2SDK: webView2SDK,
      systemRuntime: 'Microsoft Edge WebView2 Evergreen',
      framework: '.NET Framework 4.6.2 or later',
    },
    singleDistributionFile: true as const,
    extractsTrustedHelpersAtRuntime: true as const,
  };
  files['manifest.json'] = json(manifest);
  mkdirSync(buildDirectory, {recursive: true});
  mkdirSync(path.dirname(output), {recursive: true});
  if (existsSync(output)) throw Error('Output already exists; select a new filename.');
  const alreadyCompressed = /\.(?:png|jpe?g|webp|gif|mp3|ogg|mp4|webm|woff2)$/i;
  const zipInput: Record<string, [Uint8Array, {level: 0 | 1 | 6}]> = {};
  for (const [name, bytes] of Object.entries(files)) {
    const level: 0 | 1 | 6 = alreadyCompressed.test(name) ? 0 : /\.sb3$/i.test(name) ? 1 : 6;
    zipInput[name] = [bytes, {level}];
  }
  const payload = zipSync(zipInput);
  const payloadFile = path.join(buildDirectory, 'payload.zip');
  if (payload.length > 1024 * 1024 * 1024) throw Error('WebView2 embedded payload is larger than 1 GiB.');
  writeFileSync(payloadFile, payload);
  const args = ['/nologo', '/codepage:65001', '/target:winexe', '/platform:x64', '/optimize+',
    '/r:System.Windows.Forms.dll', '/r:System.Drawing.dll', '/r:System.Web.Extensions.dll',
    '/r:System.IO.Compression.dll', '/r:System.IO.Compression.FileSystem.dll',
    '/r:' + path.join(buildDirectory, 'Microsoft.Web.WebView2.Core.dll'),
    '/r:' + path.join(buildDirectory, 'Microsoft.Web.WebView2.WinForms.dll'),
    '/resource:' + payloadFile + ',payload', '/out:' + output];
  for (const name of ['Microsoft.Web.WebView2.Core.dll', 'Microsoft.Web.WebView2.WinForms.dll']) {
    writeFileSync(path.join(buildDirectory, name), files['host/' + name]);
  }
  if (files['application.ico']) {
    const iconFile = path.join(buildDirectory, 'application.ico');
    writeFileSync(iconFile, files['application.ico']);
    args.push('/win32icon:' + iconFile);
  }
  args.push(sources.player || bundledAssets!.playerSource);
  execFileSync(path.join(process.env.WINDIR || 'C:\\Windows', 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'), args, {stdio: 'inherit', windowsHide: true});
  const exe = readFileSync(output);
  const position = exe.indexOf(payload);
  if (position < 0 || exe.indexOf(payload, position + 1) >= 0) throw Error('Embedded payload verification failed.');
  const decoded = unzipSync(exe.subarray(position, position + payload.length));
  const verified = Object.entries(files).every(([name, bytes]) => decoded[name] && hash(bytes) === hash(decoded[name]));
  if (!verified || Object.keys(decoded).length !== Object.keys(files).length) throw Error('Embedded resource hash mismatch.');
  const result: BuildWebView2Result = {
    ...manifest,
    filename: path.basename(output),
    bytes: exe.length,
    sha256: hash(exe),
    payloadSHA256: hash(payload),
    verifiedEmbeddedEntries: Object.keys(files).length,
    verifiedSiteResources: Object.keys(siteHashes).length,
    launchedApplication: false,
  };
  writeFileSync(path.join(path.dirname(output), 'manifest.json'), json(result));
  return result;
}
