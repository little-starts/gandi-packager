import assert from 'node:assert/strict';
import {mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {unzipSync} from 'fflate';
import {buildWebView2, hash, webView2SDK} from '../packages/core/dist/webview2.js';

assert.equal(process.platform, 'win32', 'The WebView2 build smoke test requires Windows.');
const url = `https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/${webView2SDK.version}/microsoft.web.webview2.${webView2SDK.version}.nupkg`;
const pkg = process.env.WEBVIEW2_SDK_PACKAGE ? readFileSync(process.env.WEBVIEW2_SDK_PACKAGE) :
  await fetch(url, {signal: AbortSignal.timeout(60000)}).then(response => {
    if (!response.ok) throw Error(`WebView2 SDK download returned ${response.status}.`);
    return response.arrayBuffer();
  }).then(buffer => new Uint8Array(buffer));
assert.equal(hash(pkg), webView2SDK.sha256, 'Pinned WebView2 SDK digest mismatch.');
const sdkPaths = {
  'Microsoft.Web.WebView2.Core.dll': 'lib/net462/Microsoft.Web.WebView2.Core.dll',
  'Microsoft.Web.WebView2.WinForms.dll': 'lib/net462/Microsoft.Web.WebView2.WinForms.dll',
  'WebView2Loader.dll': 'runtimes/win-x64/native/WebView2Loader.dll',
};
const needed = new Set(Object.values(sdkPaths));
const sdk = unzipSync(pkg, {filter: entry => needed.has(entry.name)});
const hostFiles = Object.fromEntries(Object.entries(sdkPaths).map(([name, file]) => [name, sdk[file]]));
const root = mkdtempSync(path.join(tmpdir(), 'gandi-packager-webview2-'));
try {
  const siteDirectory = path.join(root, 'site');
  mkdirSync(siteDirectory);
  writeFileSync(path.join(siteDirectory, 'index.html'), '<!doctype html><title>Build smoke test</title>');
  writeFileSync(path.join(siteDirectory, 'game.html'), '<!doctype html><title>Fixture game</title>');
  const settings = {title: 'Build smoke test', width: 480, height: 360,
    windowControls: 'native', windowMode: 'windowed', escapeBehavior: 'nothing'};
  const marker = new TextEncoder().encode('fixture hook');
  const result = buildWebView2({siteDirectory, settings, hostFiles,
    output: path.join(root, 'fixture.exe'), buildDirectory: path.join(root, 'build'),
    applicationId: '0123456789abcdef0123456789abcdef',
    postProcessFiles: files => {files['site/hook.txt'] = marker;}});
  assert.equal(result.site['hook.txt'], hash(marker));
  assert.equal(result.verifiedSiteResources, 3);
  assert.equal(result.launchedApplication, false);
  console.log('Windows WebView2 compile and final embedded-payload checks passed.');
} finally {
  rmSync(root, {recursive: true, force: true});
}
