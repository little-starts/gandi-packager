import {execFileSync} from 'node:child_process';
import {copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {join, relative as relativePath, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {unzipSync, zipSync} from 'fflate';

const platform = process.argv[2];
if (!['android', 'ios'].includes(platform)) throw Error('Expected android or ios');
const cli = createRequire(import.meta.url).resolve('@tauri-apps/cli/tauri.js');
process.chdir(fileURLToPath(new URL('../native/tauri/', import.meta.url)));
const tauri = (...args) => execFileSync(process.execPath, [cli, platform, ...args], {stdio: 'inherit'});
const output = `target/${platform}/release`;
mkdirSync(output, {recursive: true});
tauri('init', '--ci', '--skip-targets-install');
const find = (root, pattern) => {
  const paths = readdirSync(root, {recursive: true}).map(p => p.replaceAll('\\', '/')).filter(p => pattern.test(p));
  if (paths.length !== 1) throw Error(`Expected one ${pattern}: ${paths}`);
  return join(root, paths[0]);
};
if (platform === 'android') {
  const app = 'gen/android/app';
  const main = `${app}/src/main`;
  copyFileSync('MainActivity.kt', `${main}/java/org/gandipackager/player/MainActivity.kt`);
  const gradle = `${app}/build.gradle.kts`;
  // Keep the JNI namespace constant and give the manifest its own replaceable ID.
  writeFileSync(gradle, readFileSync(gradle, 'utf8')
    .replace(/(compileSdk|targetSdk) = 37/g, '$1 = 36')
    .replace('applicationId = "org.gandipackager.player"', 'applicationId = "org.gandipackager.template"')
    .replace('enable = true', 'enable = false'));
  const manifest = `${main}/AndroidManifest.xml`;
  mkdirSync(`${main}/res/drawable-nodpi`, {recursive: true});
  copyFileSync('icons/icon.png', `${main}/res/drawable-nodpi/gandi_icon.png`);
  writeFileSync(manifest, readFileSync(manifest, 'utf8')
    .replace('<application', '<uses-permission android:name="android.permission.REQUEST_INSTALL_PACKAGES" />\n    <application')
    .replace('@mipmap/ic_launcher', '@drawable/gandi_icon')
    .replace(/@string\/(app_name|main_activity_title)/g, 'GandiTemplateLabel')
    .replace('android:name=".MainActivity"', 'android:name="org.gandipackager.player.MainActivity" android:screenOrientation="unspecified"'));
  tauri('build', '--ci', '--apk', '--target', 'aarch64');
  const apk = find(`${app}/build/outputs/apk`, /release\/.*-unsigned\.apk$/);
  // Release builds shorten resource paths. Resolve the launcher by its compiled ID.
  const aapt = join(process.env.ANDROID_HOME, 'build-tools', '36.0.0', process.platform === 'win32' ? 'aapt2.exe' : 'aapt2');
  const dump = (...args) => execFileSync(aapt, ['dump', ...args], {encoding: 'utf8', maxBuffer: 32 * 1024 * 1024});
  const xml = dump('xmltree', apk, '--file', 'AndroidManifest.xml');
  const iconId = xml.match(/:icon\(0x01010002\)=@(0x[\da-f]+)/i)?.[1];
  const resources = dump('resources', apk).split(/^\s*resource /m);
  const icon = resources.find(line => line.startsWith(iconId + ' '))?.match(/\(file\) (res\/\S+\.png)\b/)?.[1];
  const files = unzipSync(readFileSync(apk));
  if (!icon || !files[icon]) throw Error(`Missing launcher resource ${iconId}: ${xml.split('\n').filter(s => s.includes(':icon('))}`);
  console.log(`Launcher ${iconId}: ${icon}`);
  files['assets/gandi-icon-path.txt'] = new TextEncoder().encode(icon);
  writeFileSync(`${output}/player.apk`, zipSync(files));
} else {
  tauri('build', '--ci', '--no-sign', '--archive-only');
  const app = resolve(find('gen/apple', /\.xcarchive\/Products\/Applications\/[^/]+\.app$/));
  const plist = join(app, 'Info.plist');
  const executable = execFileSync('plutil', ['-extract', 'CFBundleExecutable', 'raw', plist], {encoding: 'utf8'}).trim();
  const files = {'Info.plist': execFileSync('plutil', ['-convert', 'xml1', '-o', '-', plist])};
  for (const path of readdirSync(app, {recursive: true, withFileTypes: true})) {
    if (!path.isFile()) continue;
    const full = join(path.parentPath, path.name), relative = relativePath(app, full);
    if (/^(Info\.plist|embedded\.mobileprovision|_CodeSignature\/|Assets\.car|AppIcon.*\.png)/.test(relative)) continue;
    if (relative.startsWith('Frameworks/')) throw Error('Unexpected embedded framework');
    files[relative === executable ? 'player' : relative] = readFileSync(full);
  }
  if (!files.player) throw Error('Missing iOS executable');
  writeFileSync(`${output}/player.zip`, zipSync(files));
}
