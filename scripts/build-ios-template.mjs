// Builds the unsigned iOS WKWebView shell template on macOS (GitHub Actions
// macos-latest or a local Mac with Xcode). It never signs or launches the app.
//
//   node scripts/build-ios-template.mjs [--skip-git-check]
//
// Output (public/native/ios-template/, ignored by git):
//   gandi-packager-ios-template.zip         deterministic template archive
//   gandi-packager-ios-template.zip.sha256  "<hex>  gandi-packager-ios-template.zip"
//   manifest.json                           copy of the archive manifest
import {execFileSync} from 'node:child_process';
import {readFileSync, writeFileSync, mkdirSync, rmSync, chmodSync} from 'node:fs';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {zipSync} from 'fflate';

if (process.platform !== 'darwin') throw Error('Build the iOS template on macOS with Xcode, or download it from the GitHub Actions artifact.');
const root = fileURLToPath(new URL('../', import.meta.url));
const minimumOS = '15.0';
const swift = ['native/ios/LocalResource.swift', 'native/ios/SchemeHandler.swift', 'native/ios/PlayerShell.swift'];
const files = [...swift, 'native/ios/Info.plist', 'packages/core/src/desktop/ios-preload.js', 'packages/core/src/desktop/ios-audio-unlock.js', 'scripts/build-ios-template.mjs'];
const run = (...args) => execFileSync(args[0], args.slice(1), {cwd: root, stdio: 'inherit'});
const read = (...args) => execFileSync(args[0], args.slice(1), {cwd: root, encoding: 'utf8'}).trim();
// The manifest records source hashes for this commit, so the inputs must be committed.
if (!process.argv.includes('--skip-git-check')) run('git', 'diff', '--exit-code', 'HEAD', '--', ...files);
const commit = read('git', 'rev-parse', 'HEAD');
const repository = process.env.GITHUB_REPOSITORY ? `https://github.com/${process.env.GITHUB_REPOSITORY}` : 'https://github.com/little-starts/gandi-packager';
const build = path.join(root, '.local/ios-template-build'), output = path.join(root, 'public/native/ios-template');
rmSync(build, {recursive: true, force: true}); mkdirSync(build, {recursive: true}); mkdirSync(output, {recursive: true});

const sdk = read('xcrun', '--sdk', 'iphoneos', '--show-sdk-path');
const sdkVersion = read('xcrun', '--sdk', 'iphoneos', '--show-sdk-version');
const executable = path.join(build, 'PlayerShell');
// Plain swiftc, no Xcode project and no signing identity: an unsigned arm64
// device executable (the equivalent of CODE_SIGNING_ALLOWED=NO).
run('xcrun', '--sdk', 'iphoneos', 'swiftc', '-swift-version', '5', '-parse-as-library', '-O', '-whole-module-optimization',
  '-module-name', 'GandiPlayer', '-sdk', sdk, '-target', `arm64-apple-ios${minimumOS}`, ...swift, '-o', executable,
  '-Xlinker', '-rpath', '-Xlinker', '/usr/lib/swift', '-Xlinker', '-rpath', '-Xlinker', '@executable_path/Frameworks');
// The linker may add an ad-hoc signature; strip it so users sign the bundle themselves.
try {execFileSync('xcrun', ['codesign', '--remove-signature', executable], {stdio: 'ignore'});} catch {}
run('xcrun', 'strip', '-x', executable);
chmodSync(executable, 0o755);

const plist = readFileSync(path.join(root, 'native/ios/Info.plist'), 'utf8')
  .replaceAll('${BUILD_SDK_NAME}', `iphoneos${sdkVersion}`).replaceAll('${BUILD_SDK_VERSION}', sdkVersion).replaceAll('${BUILD_MINIMUM_OS}', minimumOS);
if (/\$\{BUILD_/.test(plist)) throw Error('Unfilled build placeholder in Info.plist');
writeFileSync(path.join(build, 'Info.plist'), plist);
run('plutil', '-lint', path.join(build, 'Info.plist'));

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const binary = new Uint8Array(readFileSync(executable));
const manifest = {schemaVersion: 1, kind: 'gandi-packager-ios-template', protocol: 1, platform: 'ios', architecture: 'arm64',
  minimumSystemVersion: minimumOS, bundle: 'PlayerShell.app', executable: 'PlayerShell', executableSha256: hash(binary),
  source: {repository, commit, license: 'MIT', files: files.map(file => ({path: file, sha256: hash(readFileSync(path.join(root, file)))}))}};
// Deterministic archive: fixed entry order, fixed timestamps and compression level.
const mtime = new Date('2000-01-01T00:00:00Z');
const encode = value => new TextEncoder().encode(value);
const archive = zipSync({
  'manifest.json': [encode(JSON.stringify(manifest, null, 2) + '\n'), {mtime}],
  'LICENSE.txt': [new Uint8Array(readFileSync(path.join(root, 'packages/core/LICENSE'))), {mtime}],
  'PlayerShell.app/Info.plist': [encode(plist), {mtime}],
  'PlayerShell.app/PlayerShell': [binary, {mtime, os: 3, attrs: 0o100755 << 16}],
  'PlayerShell.app/PkgInfo': [encode('APPL????'), {mtime}]
}, {level: 9});
const digest = hash(archive), name = 'gandi-packager-ios-template.zip';
writeFileSync(path.join(output, name), archive);
writeFileSync(path.join(output, name + '.sha256'), `${digest}  ${name}\n`);
writeFileSync(path.join(output, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');

// Validate with the exact code the packager runs (requires `pnpm packages:build`).
const core = await import('../packages/core/dist/index.js');
await core.parseIOSTemplate(new Uint8Array(archive), {}, digest);

// Foundation-only tests for resource resolution and bridge decoding. They run
// on the macOS host and never initialize UIKit, WebKit or a device.
const tests = path.join(build, 'local-resource-tests');
run('xcrun', 'swiftc', '-swift-version', '5', '-parse-as-library', 'native/ios/LocalResource.swift', 'native/ios/LocalResourceTests.swift', '-module-name', 'LocalResourceTests', '-o', tests);
run(tests);
console.log(`Built the unsigned iOS template: ${path.join(output, name)}\nSHA-256 ${digest}`);
