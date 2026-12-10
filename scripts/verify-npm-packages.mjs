import {execFileSync} from 'node:child_process';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
import {build as esbuild} from 'esbuild';
import {auditPackageTree} from './check-public-boundary.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const require = createRequire(import.meta.url);
const pnpm = process.env.npm_execpath;
if (!pnpm) throw new Error('Run through pnpm verify:npm');
const tsc = require.resolve('typescript/bin/tsc');

const npmCli = (() => {
  const candidates = [
    path.join(path.dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js'),
    path.resolve(path.dirname(process.execPath), '../lib/node_modules/npm/bin/npm-cli.js'),
  ];
  const found = candidates.find(file => existsSync(file));
  if (!found) throw new Error('npm-cli.js not found alongside Node.js.');
  return found;
})();

const sandbox = mkdtempSync(path.join(tmpdir(), 'gandi-packager-npm-verify-'));
try {
  const tarballsDir = path.join(sandbox, 'tarballs');
  const consumer = path.join(sandbox, 'consumer');
  mkdirSync(tarballsDir, {recursive: true});
  mkdirSync(consumer, {recursive: true});

  const packed = {};
  for (const name of ['core', 'player', 'ui', 'gandi-runtime']) {
    const pkgDir = path.join(root, 'packages', name);
    const meta = JSON.parse(readFileSync(path.join(pkgDir, 'package.json'), 'utf8'));
    execFileSync(process.execPath, [pnpm, 'pack', '--pack-destination', tarballsDir], {cwd: pkgDir, stdio: 'inherit'});
    const filename = `${meta.name.replace('@', '').replace('/', '-')}-${meta.version}.tgz`;
    const file = path.join(tarballsDir, filename);
    if (!existsSync(file)) throw new Error(`Missing packed tarball: ${filename}`);
    packed[meta.name] = file;
  }

  writeFileSync(path.join(consumer, 'package.json'), JSON.stringify({
    name: 'external-npm-consumer',
    version: '1.0.0',
    private: true,
    type: 'module',
    dependencies: {
      '@gandi-packager/core': `file:${packed['@gandi-packager/core'].replaceAll('\\', '/')}`,
      '@gandi-packager/player': `file:${packed['@gandi-packager/player'].replaceAll('\\', '/')}`,
      '@gandi-packager/ui': `file:${packed['@gandi-packager/ui'].replaceAll('\\', '/')}`,
      '@gandi-packager/gandi-runtime': `file:${packed['@gandi-packager/gandi-runtime'].replaceAll('\\', '/')}`,
      react: '18.3.1',
      'react-dom': '18.3.1',
    },
    devDependencies: {
      '@types/react': '18.3.23',
      '@types/react-dom': '18.3.7',
    },
  }, null, 2) + '\n');

  execFileSync(process.execPath, [npmCli, 'install', '--no-audit', '--no-fund', '--ignore-scripts'], {
    cwd: consumer,
    stdio: 'inherit',
  });

  // 1. Verify published manifests contain no workspace: protocol specifiers and declare public access.
  for (const name of ['@gandi-packager/core', '@gandi-packager/player', '@gandi-packager/ui', '@gandi-packager/gandi-runtime']) {
    const manifestPath = path.join(consumer, 'node_modules', ...name.split('/'), 'package.json');
    auditPackageTree(path.dirname(manifestPath));
    const raw = readFileSync(manifestPath, 'utf8');
    const manifest = JSON.parse(raw);
    if (manifest.publishConfig?.access !== 'public') throw new Error(`${name} missing publishConfig.access=public`);
    for (const section of ['dependencies', 'peerDependencies', 'optionalDependencies']) {
      for (const [dep, spec] of Object.entries(manifest[section] || {})) {
        if (String(spec).startsWith('workspace:')) throw new Error(`${name} leaked workspace protocol in ${section}.${dep}`);
      }
    }
  }

  // 2. Verify pure Node ESM + CJS imports in the completely isolated consumer directory.
  writeFileSync(path.join(consumer, 'check-esm.mjs'), `
import assert from 'node:assert/strict';
import {createPackager, inspect, createElectronTarget} from '@gandi-packager/core';
import {PackagerError} from '@gandi-packager/core/errors';
import {buildAndroidApk, validateAndroidPackageName} from '@gandi-packager/core/android';
import {stageGeometry, randomBridgeId} from '@gandi-packager/core/runtime-helpers';
import {buildWebView2, refreshPreparedHost, refreshPreparedGuest, resolveWebView2Assets, webView2SDK} from '@gandi-packager/core/webview2';
import {PackagerApp} from '@gandi-packager/ui';
import {mountPlayer} from '@gandi-packager/player';
import {snapshotGandiRuntime, resolveGitHubRemotes} from '@gandi-packager/gandi-runtime/snapshot';
import {installRuntimeDependencies, readDependencyProfile} from '@gandi-packager/gandi-runtime/dependencies';
import {buildGandiRuntime} from '@gandi-packager/gandi-runtime/build';
import lock from '@gandi-packager/gandi-runtime/lock' with {type: 'json'};
import {existsSync} from 'node:fs';
import {createRequire} from 'node:module';

assert.equal(typeof createPackager, 'function');
assert.equal(typeof inspect, 'function');
assert.equal(typeof createElectronTarget, 'function');
assert.equal(typeof PackagerError, 'function');
assert.equal(typeof stageGeometry, 'function');
assert.equal(typeof randomBridgeId, 'function');
assert.equal(typeof buildWebView2, 'function');
assert.equal(typeof buildAndroidApk, 'function');
assert.equal(validateAndroidPackageName('org.example.fixture'), 'org.example.fixture');
assert.equal(typeof refreshPreparedHost, 'function');
assert.equal(typeof refreshPreparedGuest, 'function');
assert.equal(typeof PackagerApp, 'function');
assert.equal(typeof mountPlayer, 'function');
assert.equal(typeof snapshotGandiRuntime, 'function');
assert.equal(typeof resolveGitHubRemotes, 'function');
assert.equal(typeof installRuntimeDependencies, 'function');
assert.equal(typeof buildGandiRuntime, 'function');
assert.equal(webView2SDK.version, '1.0.4191.47');
assert.equal(lock.repository, 'https://github.com/kukemc/gandi3');
assert.equal(readDependencyProfile().manifest.gandiCommit, lock.commit);

const assets = resolveWebView2Assets();
for (const [k, file] of Object.entries(assets)) {
  assert.ok(existsSync(file), 'Missing WebView2 asset: ' + k + ' -> ' + file);
}
const req = createRequire(import.meta.url);
for (const asset of [
  '@gandi-packager/player/host.js',
  '@gandi-packager/player/host.css',
  '@gandi-packager/player/bootstrap.js',
  '@gandi-packager/player/style.css',
  '@gandi-packager/player/bridge-v2-worker',
  '@gandi-packager/ui/style.css',
  '@gandi-packager/gandi-runtime/snapshot',
  '@gandi-packager/gandi-runtime/build',
  '@gandi-packager/gandi-runtime/dependencies',
]) {
  assert.ok(existsSync(req.resolve(asset)), 'Missing exported asset: ' + asset);
}
console.log('ESM_OK');
`);
  execFileSync(process.execPath, [path.join(consumer, 'check-esm.mjs')], {cwd: consumer, stdio: 'inherit'});

  writeFileSync(path.join(consumer, 'check-cjs.cjs'), `
const assert = require('node:assert/strict');
const core = require('@gandi-packager/core');
const errors = require('@gandi-packager/core/errors');
const helpers = require('@gandi-packager/core/runtime-helpers');
const wv2 = require('@gandi-packager/core/webview2');
const android = require('@gandi-packager/core/android');
assert.equal(typeof android.buildAndroidApk, 'function');
assert.equal(typeof core.createPackager, 'function');
assert.equal(typeof errors.PackagerError, 'function');
assert.equal(typeof helpers.stageGeometry, 'function');
assert.equal(typeof wv2.buildWebView2, 'function');
assert.equal(typeof wv2.resolveWebView2Assets, 'function');
console.log('CJS_OK');
`);
  execFileSync(process.execPath, [path.join(consumer, 'check-cjs.cjs')], {cwd: consumer, stdio: 'inherit'});

  // 3. Verify strict TypeScript typecheck WITHOUT vite/client in the consumer.
  writeFileSync(path.join(consumer, 'tsconfig.json'), JSON.stringify({
    compilerOptions: {
      target: 'ES2022',
      lib: ['ES2022', 'DOM', 'DOM.Iterable'],
      module: 'ESNext',
      moduleResolution: 'Bundler',
      strict: true,
      jsx: 'react-jsx',
      noEmit: true,
      skipLibCheck: false,
      types: [],
    },
    include: ['check-types.tsx'],
  }, null, 2));
  writeFileSync(path.join(consumer, 'check-types.tsx'), `
import {createPackager, type PackagerConfiguration} from '@gandi-packager/core';
import {PackagerError} from '@gandi-packager/core/errors';
import {stageGeometry, type GandiBridgeV2} from '@gandi-packager/core/runtime-helpers';
import {buildWebView2, resolveWebView2Assets, type BuildWebView2Options} from '@gandi-packager/core/webview2';
import {mountPlayer, type PlayerConfiguration, type RuntimeDriver} from '@gandi-packager/player';
import {PackagerApp, type AuthoringExtension} from '@gandi-packager/ui';
import {resolveGitHubRemotes, snapshotGandiRuntime} from '@gandi-packager/gandi-runtime/snapshot';
import {buildGandiRuntime} from '@gandi-packager/gandi-runtime/build';
import {readDependencyProfile} from '@gandi-packager/gandi-runtime/dependencies';

export const check = {
  createPackager,
  PackagerError,
  stageGeometry,
  buildWebView2,
  resolveWebView2Assets,
  mountPlayer,
  PackagerApp,
  resolveGitHubRemotes,
  snapshotGandiRuntime,
  buildGandiRuntime,
  readDependencyProfile,
};
export type UsedTypes = [
  PackagerConfiguration,
  GandiBridgeV2,
  BuildWebView2Options,
  PlayerConfiguration,
  RuntimeDriver,
  AuthoringExtension,
];
`);
  execFileSync(process.execPath, [tsc, '-p', path.join(consumer, 'tsconfig.json')], {cwd: consumer, stdio: 'inherit'});
  console.log('TYPES_OK');

  // 4. Verify external bundler (plain JS entry, zero TSX/TS transpile config for node_modules) can bundle UI + player + core.
  writeFileSync(path.join(consumer, 'check-bundle.mjs'), `
import {PackagerApp} from '@gandi-packager/ui';
import {mountPlayer} from '@gandi-packager/player';
import {createPackager} from '@gandi-packager/core';
console.log(Boolean(PackagerApp && mountPlayer && createPackager));
`);
  const bundled = await esbuild({
    entryPoints: [path.join(consumer, 'check-bundle.mjs')],
    absWorkingDir: consumer,
    bundle: true,
    write: false,
    outdir: path.join(consumer, 'out'),
    platform: 'browser',
    format: 'esm',
    loader: {'.css': 'css'},
  });
  if (!bundled.outputFiles.some(f => f.path.endsWith('.js') && f.contents.length > 0)) throw new Error('Expected bundled JS output.');
  if (!bundled.outputFiles.some(f => f.path.endsWith('.css') && f.contents.length > 0)) throw new Error('Expected bundled CSS output.');
  console.log('BUNDLE_OK');
  console.log('All isolated external NPM package verification checks passed.');
} finally {
  rmSync(sandbox, {recursive: true, force: true});
}
