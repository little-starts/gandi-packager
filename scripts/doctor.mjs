import {existsSync, readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import path from 'node:path';

// `pnpm doctor` — check the local environment and tell you the next command to run.
const rows = [];
const add = (name, ok, detail, fix) => rows.push({name, ok, detail, fix});
const tryRun = (command, args) => {try {return execFileSync(command, args, {encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true}).trim();} catch {return '';}};

const [major, minor] = process.versions.node.split('.').map(Number);
add('Node.js ≥ 22.14', major > 22 || (major === 22 && minor >= 14), process.versions.node, 'Install Node.js 22.14 or newer.');
const agent = /pnpm\/(\d+\.\d+\.\d+)/.exec(process.env.npm_config_user_agent || '')?.[1];
const pnpm = agent || tryRun('pnpm', ['--version']) || (process.platform === 'win32' ? tryRun('cmd.exe', ['/d', '/s', '/c', 'pnpm --version']) : '');
add('pnpm 10', /^10\./.test(pnpm), pnpm || 'not found', 'corepack enable && corepack prepare pnpm@10.7.1 --activate');
add('Dependencies installed', existsSync('node_modules/.pnpm'), existsSync('node_modules') ? 'node_modules' : 'missing', 'pnpm install --frozen-lockfile');
const manifestFile = 'public/runtimes/gandi3/manifest.json';
let runtime = 'missing';
if (existsSync(manifestFile)) {try {runtime = JSON.parse(readFileSync(manifestFile, 'utf8')).version;} catch {runtime = 'unreadable';}}
add('Gandi 3 runtime', existsSync(manifestFile), runtime, 'pnpm runtime:snapshot && pnpm runtime:deps && pnpm runtime:build   (or pnpm runtime:install <built-runtime-dir>)');
add('Packages built', existsSync('packages/core/dist/index.js') && existsSync('packages/player/dist/host.js'), existsSync('packages/core/dist/index.js') ? 'packages/*/dist' : 'missing', 'pnpm packages:build');

// Optional targets: shown as information, not failures.
const optional = [];
const androidHome = process.env.GANDI_ANDROID_HOME;
const bundle = androidHome && path.join(androidHome, 'components', 'android');
const androidReady = bundle ? ['jdk', 'sdk', 'gradle'].every(part => existsSync(path.join(bundle, part))) : !!(process.env.JAVA_HOME && (process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT) && process.env.GANDI_GRADLE);
optional.push(['Android APK (pnpm android)', androidReady, androidReady ? (bundle || 'JAVA_HOME + ANDROID_HOME + GANDI_GRADLE') : 'set GANDI_ANDROID_HOME, or JAVA_HOME + ANDROID_HOME + GANDI_GRADLE']);
const csc = path.join(process.env.WINDIR || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
optional.push(['Windows single .exe (WebView2)', process.platform === 'win32' && existsSync(csc), process.platform === 'win32' ? (existsSync(csc) ? '.NET Framework compiler found' : '.NET Framework 4.x compiler missing') : 'Windows only']);
optional.push(['Electron ZIP cache', existsSync('.local/electron-v22.3.27-win32-x64.zip'), 'downloaded automatically on export; local copy enables offline desktop tests']);

const mark = ok => ok ? '\x1b[32m✔\x1b[0m' : '\x1b[31m✘\x1b[0m';
console.log('\n\x1b[1mGandi Packager doctor\x1b[0m\n');
for (const row of rows) console.log(`  ${mark(row.ok)} ${row.name.padEnd(26)} ${row.detail}`);
console.log('\n  Optional targets');
for (const [name, ok, detail] of optional) console.log(`  ${ok ? '\x1b[32m●\x1b[0m' : '\x1b[90m○\x1b[0m'} ${name.padEnd(32)} ${detail}`);
const missing = rows.filter(row => !row.ok);
if (missing.length) {
  console.log('\n  Next steps:');
  for (const row of missing) console.log(`    → ${row.fix}`);
  process.exitCode = 1;
} else console.log('\n  Ready. Run \x1b[1mpnpm start\x1b[0m for the packager UI, \x1b[1mpnpm verify\x1b[0m before committing.\n');
