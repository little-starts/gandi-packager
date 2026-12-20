import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

if (process.platform !== 'darwin') throw Error('Building the Universal template requires macOS, Xcode and Rust.');
const cwd = fileURLToPath(new URL('../native/tauri/', import.meta.url));
const env = {...process.env, MACOSX_DEPLOYMENT_TARGET: '13.0', CARGO_TARGET_DIR: cwd + 'target'};
const run = (command, ...args) => execFileSync(command, args, {cwd, env, stdio: 'inherit'});
const targets = ['x86_64-apple-darwin', 'aarch64-apple-darwin'];
const directory = 'target/universal-apple-darwin/release';
const output = `${directory}/gandi-player`;
mkdirSync(cwd + directory, {recursive: true});
for (const target of targets) run('cargo', 'build', '--locked', '--release', '--target', target);
run('xcrun', 'lipo', '-create', ...targets.map(target => `target/${target}/release/gandi-player`), '-output', output);
run('xcrun', 'lipo', '-verify_arch', 'x86_64', 'arm64', output);
// Sign only the reusable executable. Each final app needs its own distribution signature.
run('codesign', '--force', '--sign', '-', output);
run('codesign', '--verify', '--strict', '--all-architectures', output);
const digest = createHash('sha256').update(readFileSync(cwd + output)).digest('hex');
writeFileSync(cwd + output + '.sha256', `${digest}  gandi-player\n`);
console.log(`${output}: ${digest}`);
