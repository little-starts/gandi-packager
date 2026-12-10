import {readFileSync, mkdirSync, writeFileSync, rmSync, existsSync} from 'node:fs';
import path from 'node:path';
import {unzipSync, zipSync} from 'fflate';
import {createHash} from 'node:crypto';
import {createPackager} from '../packages/core/dist/index.js';
import {buildAndroidApk} from '../packages/core/dist/android.js';

// Usage: pnpm android -- [project.sb3] [--output out.apk] [--package com.example.game]
// Toolchain: GANDI_ANDROID_HOME (JDK/SDK/Gradle under components/android) or
// JAVA_HOME + ANDROID_HOME + GANDI_GRADLE.
const args = process.argv.slice(2).filter(value => value !== '--');
const option = name => {const index = args.indexOf('--' + name); return index === -1 ? undefined : args[index + 1];};
const input = args.find((value, index) => !value.startsWith('--') && !args[index - 1]?.startsWith('--'));
const output = path.resolve(option('output') || '.local/android/gandi-packager-example.apk');
const packageName = option('package') || 'com.gandipackager.example';

function toolchain() {
  const bundle = process.env.GANDI_ANDROID_HOME && path.join(process.env.GANDI_ANDROID_HOME, 'components', 'android');
  const exe = process.platform === 'win32' ? '.bat' : '';
  const javaHome = bundle && existsSync(path.join(bundle, 'jdk')) ? path.join(bundle, 'jdk') : process.env.JAVA_HOME;
  const sdk = bundle && existsSync(path.join(bundle, 'sdk')) ? path.join(bundle, 'sdk') : process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT;
  const gradle = bundle && existsSync(path.join(bundle, 'gradle')) ? path.join(bundle, 'gradle', 'bin', 'gradle' + exe) : process.env.GANDI_GRADLE;
  if (!javaHome || !sdk || !gradle) throw Error('Set GANDI_ANDROID_HOME, or JAVA_HOME + ANDROID_HOME + GANDI_GRADLE (JDK 17, SDK 35, Gradle 8.8).');
  return {javaHome, sdk, gradle, gradleUserHome: bundle ? path.join(process.env.GANDI_ANDROID_HOME, 'caches', 'gradle') : undefined};
}

function sampleProject() {
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="480" height="360"><rect width="480" height="360" fill="#7865e9"/><text x="240" y="190" font-size="40" text-anchor="middle" fill="#fff">Gandi Packager</text></svg>');
  const id = createHash('md5').update(svg).digest('hex');
  const stage = {isStage: true, name: 'Stage', variables: {}, lists: {}, broadcasts: {}, blocks: {}, comments: {}, currentCostume: 0,
    costumes: [{name: 'backdrop', assetId: id, dataFormat: 'svg', md5ext: id + '.svg', rotationCenterX: 240, rotationCenterY: 180}],
    sounds: [], volume: 100, layerOrder: 0, tempo: 60, videoTransparency: 50, videoState: 'on', textToSpeechLanguage: null};
  return zipSync({'project.json': Buffer.from(JSON.stringify({targets: [stage], monitors: [], extensions: [], meta: {semver: '3.0.0', vm: '0.2.0', agent: 'gandi-packager-android'}})), [id + '.svg']: svg});
}

const manifest = JSON.parse(readFileSync('public/runtimes/gandi3/manifest.json', 'utf8'));
const runtime = {manifest, files: manifest.files.map(file => ({...file, data: new Uint8Array(readFileSync('public/runtimes/gandi3/' + file.path))}))};
const engine = createPackager({runtimes: [{id: 'gandi3', load: async () => runtime}]});
const project = input ? new Uint8Array(readFileSync(input)) : sampleProject();
const prepared = await engine.prepare(await engine.inspect(project), {player: {autoplay: false}});
const site = await engine.export(prepared, 'zip-one-asset');
const siteDirectory = path.resolve('.local/android/site');
rmSync(siteDirectory, {recursive: true, force: true});
for (const [name, data] of Object.entries(unzipSync(site.data))) {
  if (name.endsWith('/')) continue;
  const file = path.resolve(siteDirectory, name);
  if (!file.startsWith(siteDirectory + path.sep)) throw Error('Unsafe site path.');
  mkdirSync(path.dirname(file), {recursive: true}); writeFileSync(file, data);
}
const started = Date.now();
const result = await buildAndroidApk({siteDirectory, output, packageName, appName: prepared.options.title || 'Gandi Packager',
  toolchain: toolchain(), onOutput: text => {if (/BUILD|FAIL|error:/i.test(text)) process.stdout.write(text);}});
console.log(JSON.stringify({...result, seconds: Math.round((Date.now() - started) / 1000)}, null, 2));
