import {execFileSync} from 'node:child_process';
import {readFileSync, writeFileSync, mkdirSync, chmodSync} from 'node:fs';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {validateWKWebViewShell} from '../packages/core/dist/index.js';

if (process.platform !== 'darwin') throw Error('Compile WKWebView on a Mac or use the macOS CI artifact. This command never launches the application.');
const root = fileURLToPath(new URL('../', import.meta.url));
const files = ['native/macos/StaticHTTP.swift', 'native/macos/LoopbackServer.swift', 'native/macos/NativeBridge.swift', 'native/macos/PlayerShell.swift',
  'packages/core/src/desktop/wkwebview-preload.js', 'scripts/build-wkwebview.mjs'];
const run = (...args) => execFileSync(args[0], args.slice(1), {cwd: root, stdio: 'inherit'});
// Unrelated generated verification reports may change during CI. Native build
// inputs themselves must exactly match the source revision in the manifest.
run('git', 'diff', '--exit-code', 'HEAD', '--', ...files);
const commit = execFileSync('git', ['rev-parse', 'HEAD'], {cwd: root, encoding: 'utf8'}).trim();
const build = path.join(root, '.local/wkwebview-build'), output = path.join(root, 'public/native/macos-wkwebview');
mkdirSync(build, {recursive: true}); mkdirSync(output, {recursive: true});
const sdk = execFileSync('xcrun', ['--show-sdk-path'], {encoding: 'utf8'}).trim();
for (const architecture of ['x86_64', 'arm64']) {
  run('xcrun', 'swiftc', '-swift-version', '5', '-parse-as-library', '-O', '-whole-module-optimization',
    '-sdk', sdk, '-target', architecture + '-apple-macosx13.0', ...files.filter(file => file.endsWith('.swift')),
    '-o', path.join(build, 'player-shell-' + architecture));
}
const executable = path.join(output, 'player-shell');
run('xcrun', 'lipo', '-create', path.join(build, 'player-shell-x86_64'), path.join(build, 'player-shell-arm64'), '-output', executable);
chmodSync(executable, 0o755);
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const data = new Uint8Array(readFileSync(executable));
const manifest = {schemaVersion: 1, protocol: 1, platform: 'darwin', architecture: 'universal', minimumSystemVersion: '13.0',
  filename: 'player-shell', sha256: hash(data), source: {repository: 'https://github.com/little-starts/gandi-packager', commit, license: 'MIT',
    files: files.map(file => ({path: file, sha256: hash(readFileSync(path.join(root, file)))}))}};
await validateWKWebViewShell({manifest, data});
writeFileSync(path.join(output, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
writeFileSync(path.join(output, 'LICENSE.txt'), readFileSync(new URL('../packages/core/LICENSE', import.meta.url)));
// These tests exercise only Foundation parsing/files. They do not initialize
// NSApplication, WKWebView, an account, keyboard input or a visible window.
run('xcrun', 'swiftc', '-swift-version', '5', '-parse-as-library', 'native/macos/StaticHTTP.swift', 'native/macos/NativeBridge.swift', 'native/macos/StaticHTTPTests.swift', '-o', path.join(build, 'static-http-tests'));
run(path.join(build, 'static-http-tests'));
console.log('Built and inspected the Universal WKWebView shell; no application launched: ' + output);
