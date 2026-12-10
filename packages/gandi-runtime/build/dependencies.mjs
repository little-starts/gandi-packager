import {spawn, execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {existsSync, readFileSync, writeFileSync, mkdirSync, rmSync, realpathSync, lstatSync, symlinkSync, unlinkSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {isDeepStrictEqual} from 'node:util';
import path from 'node:path';

const packageRoot = fileURLToPath(new URL('../', import.meta.url));
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const rootPath = value => value instanceof URL ? fileURLToPath(value) : path.resolve(value);
const readJSON = file => JSON.parse(readFileSync(file, 'utf8'));

/** Only immutable public tarballs may be resolved by this versioned profile. */
export function readDependencyProfile(directory = path.join(packageRoot, 'dependencies')) {
  const manifestBytes = readFileSync(path.join(directory, 'package.json'));
  const lockBytes = readFileSync(path.join(directory, 'package-lock.json'));
  const manifest = JSON.parse(manifestBytes), lock = JSON.parse(lockBytes);
  if (!/^[a-f0-9]{40}$/.test(manifest.gandiCommit) || lock.lockfileVersion !== 3 ||
      !manifest.dependencies || !isDeepStrictEqual(manifest.dependencies, lock.packages?.['']?.dependencies)) {
    throw new Error('Runtime dependency manifest and lock do not agree.');
  }
  for (const [name, record] of Object.entries(lock.packages)) {
    if (!name) continue;
    if (!name.startsWith('node_modules/') || name.split('/').some(part => part === '..' || part === '.') ||
        name.includes('\\') || record.link || !/^sha(?:1|256|384|512)-[a-zA-Z0-9+/=]+$/.test(record.integrity || '')) {
      throw new Error('Runtime lock contains an unlocked or local dependency.');
    }
    const url = new URL(record.resolved);
    const registry = url.hostname === 'registry.npmjs.org' && url.pathname.endsWith('.tgz');
    const parser = url.href === 'https://codeload.github.com/Gandi-IDE/scratch-parser/tar.gz/803bbbeee8831bbdfd25a4dca0d40e3c72fc46e5';
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || (!registry && !parser)) {
      throw new Error('Runtime lock contains a non-public or mutable dependency URL.');
    }
  }
  return {manifest, manifestBytes, lockBytes,
    manifestSHA256: digest(manifestBytes), lockSHA256: digest(lockBytes),
    profileSHA256: digest(Buffer.concat([manifestBytes, Buffer.from('\0'), lockBytes]))};
}

/** Find npm's JavaScript entry rather than evaluating a shell command on Windows. */
function npmEntry() {
  const candidates = [process.env.npm_execpath,
    path.join(path.dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js'),
    path.resolve(path.dirname(process.execPath), '../lib/node_modules/npm/bin/npm-cli.js')];
  for (const directory of (process.env.PATH || '').split(path.delimiter)) {
    candidates.push(path.join(directory, 'node_modules/npm/bin/npm-cli.js'));
    const executable = path.join(directory, 'npm');
    if (existsSync(executable)) candidates.push(realpathSync(executable));
  }
  const found = candidates.find(file => file && file.endsWith('npm-cli.js') && existsSync(file));
  if (!found) throw new Error('npm is required. Install Node.js with npm before running runtime:deps.');
  return found;
}

export async function installRuntimeDependencies({root: input, profileDirectory, npmCli = npmEntry()}) {
  const root = rootPath(input), localFile = path.join(root, 'runtime.local.json'), local = readJSON(localFile);
  const profile = readDependencyProfile(profileDirectory);
  if (local.commit !== profile.manifest.gandiCommit) throw new Error('No fixed dependency profile for the selected Gandi commit.');
  const directory = path.join(root, '.cache/runtime-dependencies', profile.profileSHA256);
  mkdirSync(directory, {recursive: true});
  const relative = path.relative(realpathSync(root), realpathSync(directory));
  if (relative.startsWith('..') || path.isAbsolute(relative)) throw new Error('Runtime install directory is outside the workspace.');
  const modules = path.join(directory, 'node_modules');
  if (existsSync(modules) && lstatSync(modules).isSymbolicLink()) throw new Error('Refusing npm ci against a linked node_modules directory.');
  writeFileSync(path.join(directory, 'package.json'), profile.manifestBytes);
  writeFileSync(path.join(directory, 'package-lock.json'), profile.lockBytes);
  const receipt = path.join(directory, 'install.json');
  rmSync(receipt, {force: true});
  // Explicit peers are pinned in the profile. Do not follow upstream Git master peers.
  const args = [npmCli, 'ci', '--ignore-scripts', '--legacy-peer-deps', '--no-audit', '--no-fund', '--registry=https://registry.npmjs.org', '--fetch-timeout=60000', '--fetch-retries=1'];
  await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, {cwd: directory, stdio: ['ignore', 'inherit', 'inherit'], windowsHide: true});
    child.once('error', reject);
    child.once('exit', code => code === 0 ? resolve() : reject(new Error(`Fixed runtime dependency installation failed (exit ${code}).`)));
  });
  const npmVersion = execFileSync(process.execPath, [npmCli, '--version'], {encoding: 'utf8', windowsHide: true}).trim();
  const dependencies = {profileSHA256: profile.profileSHA256, manifestSHA256: profile.manifestSHA256,
    lockSHA256: profile.lockSHA256, nodeVersion: process.version, npmVersion, scripts: false};
  writeFileSync(receipt, JSON.stringify(dependencies, null, 2) + '\n');
  const next = {...local, dependencyRoots: [path.join(directory, 'node_modules')], dependencies};
  writeFileSync(localFile, JSON.stringify(next, null, 2) + '\n');
  verifyRuntimeDependencies({root, local: next, profileDirectory});
  console.log(`Installed fixed runtime dependencies: ${profile.profileSHA256} (lifecycle scripts disabled).`);
  return next;
}

/** Fail closed instead of falling back to a source checkout's installed packages. */
export function verifyRuntimeDependencies({root: input, local, profileDirectory}) {
  const root = rootPath(input), profile = readDependencyProfile(profileDirectory);
  const directory = path.join(root, '.cache/runtime-dependencies', profile.profileSHA256);
  const expectedRoots = [path.join(directory, 'node_modules')];
  const invalid = () => {throw new Error('Fixed runtime dependencies are missing or changed. Run pnpm runtime:deps.');};
  if (local.commit !== profile.manifest.gandiCommit || local.dependencies?.profileSHA256 !== profile.profileSHA256 ||
      !isDeepStrictEqual(local.dependencyRoots, expectedRoots)) invalid();
  let receipt;
  try {
    receipt = readJSON(path.join(directory, 'install.json'));
    if (!isDeepStrictEqual(receipt, local.dependencies) || receipt.scripts !== false ||
        receipt.manifestSHA256 !== profile.manifestSHA256 || receipt.lockSHA256 !== profile.lockSHA256 ||
        digest(readFileSync(path.join(directory, 'package.json'))) !== profile.manifestSHA256 ||
        digest(readFileSync(path.join(directory, 'package-lock.json'))) !== profile.lockSHA256 ||
        !existsSync(path.join(directory, 'node_modules/.package-lock.json'))) invalid();
    const records = JSON.parse(profile.lockBytes).packages;
    for (const [name, record] of Object.entries(records)) {
      if (!name) continue;
      const file = path.join(directory, name, 'package.json');
      if (record.optional && !existsSync(file)) continue;
      if (readJSON(file).version !== record.version) invalid();
    }
  } catch {invalid();}
  return receipt;
}

/** Replace only known dependency symlinks; never remove a real directory. */
export function linkRuntimeDependencies(local) {
  const candidates = ['packages/vm', 'packages/render', 'scratch-vm', 'scratch-render'];
  const targets = candidates.filter(name => existsSync(path.resolve(local.snapshot, name)));
  const packageDirs = targets.length ? targets : ['packages/vm', 'packages/render'];
  for (const name of packageDirs) {
    const destination = path.resolve(local.snapshot, name, 'node_modules');
    const relative = path.relative(path.resolve(local.snapshot), destination);
    if (relative.startsWith('..') || path.isAbsolute(relative)) throw new Error('Invalid runtime dependency destination.');
    let present;
    try {present = lstatSync(destination);} catch (error) {if (error.code !== 'ENOENT') throw error;}
    const installed = local.dependencyRoots[0];
    if (present) {
      if (!present.isSymbolicLink()) throw new Error('Snapshot contains a real node_modules directory; refusing to replace it.');
      try {if (realpathSync(destination) === realpathSync(installed)) continue;} catch {}
      unlinkSync(destination);
    }
    symlinkSync(installed, destination, process.platform === 'win32' ? 'junction' : 'dir');
  }
}
