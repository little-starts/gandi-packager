import {existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync, cpSync, statSync} from 'node:fs';
import {spawn} from 'node:child_process';
import {randomBytes, randomUUID} from 'node:crypto';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {parse, serialize, defaultTreeAdapter as tree, html as htmlConstants} from 'parse5';

/**
 * Android APK builder. Wraps a prepared `zip-one-asset` site (extracted) into a
 * signed WebView application from the bundled Gradle template. Requires a local
 * JDK 17, Android SDK (platform 35, build-tools 35.0.1) and Gradle 8.8.
 */
export interface AndroidToolchain {
  /** JDK home (contains bin/java, bin/keytool). */
  javaHome: string;
  /** Android SDK root (contains platforms/ and build-tools/). */
  sdk: string;
  /** Gradle launcher (gradle or gradle.bat). */
  gradle: string;
  buildTools?: string;
  gradleUserHome?: string;
}
export interface AndroidSigning {keystore: string; storePassword: string; alias: string; keyPassword: string}
export interface AndroidPostProcessContext {
  packageName: string;
  appName: string;
  version: string;
  versionCode: number;
  assetsDirectory: string;
  signal?: AbortSignal;
}
export interface AndroidBuildOptions {
  /** Extracted prepared site (index.html, game assets) from a zip-one-asset web export. */
  siteDirectory: string;
  output: string;
  packageName: string;
  appName: string;
  version?: string;
  versionCode?: number;
  orientation?: 'landscape' | 'portrait' | 'unspecified';
  fullscreen?: boolean;
  /** PNG launcher icon (512x512 recommended); scaled by Android. */
  icon?: Uint8Array;
  toolchain: AndroidToolchain;
  /** Release signing. Omitted: a throwaway debug-style key is generated per build. */
  signing?: AndroidSigning;
  buildDirectory?: string;
  /** Template directory (Gradle project + android-preload.js); defaults to the packaged android-template. */
  templateDirectory?: string;
  /** Optional hook to modify the staged Gradle project or assets before Gradle runs. */
  postProcessProject?(projectDirectory: string, context: AndroidPostProcessContext): Promise<void> | void;
  onOutput?(text: string): void;
  signal?: AbortSignal;
}
export interface AndroidBuildResult {output: string; bytes: number; packageName: string; generatedKey: boolean}

const packagePattern = /^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z][a-zA-Z0-9_]*)+$/;
const javaKeywords = new Set(['abstract', 'assert', 'boolean', 'break', 'byte', 'case', 'catch', 'char', 'class', 'const', 'continue', 'default', 'do', 'double', 'else', 'enum', 'extends', 'final', 'finally', 'float', 'for', 'goto', 'if', 'implements', 'import', 'instanceof', 'int', 'interface', 'long', 'native', 'new', 'package', 'private', 'protected', 'public', 'return', 'short', 'static', 'strictfp', 'super', 'switch', 'synchronized', 'this', 'throw', 'throws', 'transient', 'try', 'void', 'volatile', 'while']);
export function validateAndroidPackageName(value: string): string {
  if (typeof value !== 'string' || value.length > 150 || !packagePattern.test(value) || value.split('.').some(part => javaKeywords.has(part)))
    throw Error('Invalid Android package name (example: com.example.game).');
  return value;
}

function resolveTemplate(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  for (const candidate of [path.join(here, '..', 'android-template'), path.join(here, '..', '..', '..', 'native', 'android')])
    if (existsSync(path.join(candidate, 'settings.gradle.kts'))) return candidate;
  throw Error('Android template not found.');
}
function resolvePreload(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  for (const candidate of [path.join(here, '..', 'android-template', 'android-preload.js'), path.join(here, '..', 'src', 'desktop', 'android-preload.js'), path.join(here, 'desktop', 'android-preload.js')])
    if (existsSync(candidate)) return candidate;
  throw Error('Android preload not found.');
}

const replaceAll = (file: string, values: Record<string, string>) => {
  let content = readFileSync(file, 'utf8');
  for (const [from, to] of Object.entries(values)) content = content.split(from).join(to);
  writeFileSync(file, content);
};
const escapeXml = (value: string) => value.replace(/[<>&"']/g, char => ({'<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;'}[char]!));
const escapeJson = (value: unknown) => JSON.stringify(value).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

/** Inject the Android preload into the prepared host page. */
export function prepareAndroidSite(html: string): {html: string; files: Record<string, string>} {
  const document = parse(html) as any;
  const elements: any[] = [];
  const visit = (node: any) => {if (node.tagName) elements.push(node); for (const child of node.childNodes || []) visit(child);};
  visit(document);
  const attribute = (node: any, name: string) => node.attrs?.find((item: any) => item.name === name)?.value;
  const config = elements.find(node => attribute(node, 'id') === 'block-host-config');
  const head = elements.find(node => node.tagName === 'head');
  if (!config || !head) throw Error('Unsupported prepared host page.');
  const value = JSON.parse(config.childNodes.map((node: any) => node.value || '').join(''));
  value.desktop = true;
  for (const child of [...config.childNodes]) tree.detachNode(child);
  tree.insertText(config, escapeJson(value));
  const script = (src: string) => tree.createElement('script', htmlConstants.NS.HTML, [{name: 'src', value: src}]);
  // The preload must run before the player host script.
  tree.insertBefore(head, script('android-preload.js'), head.childNodes[0] || null);
  for (const meta of elements.filter(node => node.tagName === 'meta' && attribute(node, 'http-equiv') === 'Content-Security-Policy'))
    tree.detachNode(meta);
  return {html: serialize(document), files: {}};
}

function run(command: string, args: string[], options: {cwd?: string; env?: NodeJS.ProcessEnv; onOutput?(text: string): void; signal?: AbortSignal}) {
  return new Promise<string>((resolve, reject) => {
    const script = process.platform === 'win32' && /\.(cmd|bat)$/i.test(command);
    const child = spawn(script ? process.env.ComSpec || 'cmd.exe' : command, script ? ['/d', '/s', '/c', command, ...args] : args,
      {cwd: options.cwd, env: options.env, windowsHide: true});
    let output = '';
    const collect = (chunk: Buffer) => {const text = String(chunk); output = (output + text).slice(-64 * 1024); options.onOutput?.(text);};
    child.stdout.on('data', collect); child.stderr.on('data', collect);
    const abort = () => child.kill();
    options.signal?.addEventListener('abort', abort, {once: true});
    child.on('error', reject);
    child.on('close', code => {
      options.signal?.removeEventListener('abort', abort);
      if (options.signal?.aborted) reject(Object.assign(Error('Cancelled.'), {code: 'CANCELLED'}));
      else if (code === 0) resolve(output);
      else reject(Error(`${path.basename(command)} exited with code ${code}\n${output.slice(-4000)}`));
    });
  });
}
const executable = (directory: string, name: string) => path.join(directory, 'bin', process.platform === 'win32' ? name + '.exe' : name);

/** Build a signed APK. Never runs project code; Gradle compiles only the bundled template. */
export async function buildAndroidApk(options: AndroidBuildOptions): Promise<AndroidBuildResult> {
  const packageName = validateAndroidPackageName(options.packageName);
  const version = options.version ?? '1.0.0';
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw Error('Android version must look like 1.2.3.');
  const versionCode = options.versionCode ?? 1;
  if (!Number.isSafeInteger(versionCode) || versionCode < 1 || versionCode > 2100000000) throw Error('Invalid Android version code.');
  const index = path.join(options.siteDirectory, 'index.html');
  if (!existsSync(index)) throw Error('Prepared site is missing index.html.');
  const toolchain = options.toolchain;
  const keytool = executable(toolchain.javaHome, 'keytool');
  for (const required of [keytool, toolchain.gradle, path.join(toolchain.sdk, 'platforms', 'android-35')])
    if (!existsSync(required)) throw Error('Android toolchain is incomplete: ' + required);
  const buildTools = toolchain.buildTools ?? path.join(toolchain.sdk, 'build-tools', '35.0.1');
  const job = path.resolve(options.buildDirectory ?? path.join(path.dirname(path.resolve(options.output)), '.android-build-' + randomUUID()));
  const project = path.join(job, 'project');
  rmSync(job, {recursive: true, force: true});
  mkdirSync(job, {recursive: true});
  try {
    const template = options.templateDirectory ? path.resolve(options.templateDirectory) : resolveTemplate();
    if (!existsSync(path.join(template, 'settings.gradle.kts'))) throw Error('Android template not found.');
    cpSync(template, project, {recursive: true});
    const appName = String(options.appName || 'Packaged Project').slice(0, 80);
    const values = {
      '__APP_NAME__': escapeXml(appName),
      '__FULLSCREEN__': options.fullscreen === false ? 'false' : 'true',
      '__ORIENTATION__': options.orientation ?? 'unspecified',
      '__PACKAGE_NAME__': packageName,
      '__VERSION_CODE__': String(versionCode),
      '__VERSION_NAME__': version
    };
    replaceAll(path.join(project, 'app', 'build.gradle.kts'), values);
    replaceAll(path.join(project, 'app', 'src', 'main', 'AndroidManifest.xml'), values);
    const javaTemplate = path.join(project, 'app', 'src', 'main', 'java', 'template');
    const javaTarget = path.join(project, 'app', 'src', 'main', 'java', ...packageName.split('.'));
    mkdirSync(javaTarget, {recursive: true});
    for (const name of readdirSync(javaTemplate).filter(file => file.endsWith('.java'))) {
      replaceAll(path.join(javaTemplate, name), values);
      renameSync(path.join(javaTemplate, name), path.join(javaTarget, name));
    }
    rmSync(javaTemplate, {recursive: true, force: true});
    if (options.icon) {
      if (options.icon[0] !== 0x89 || options.icon[1] !== 0x50) throw Error('Android icon must be a PNG.');
      for (const density of ['mdpi', 'hdpi', 'xhdpi', 'xxhdpi', 'xxxhdpi'])
        writeFileSync(path.join(project, 'app', 'src', 'main', 'res', `mipmap-${density}`, 'ic_launcher.png'), options.icon);
    }
    const assets = path.join(project, 'app', 'src', 'main', 'assets', 'project');
    cpSync(options.siteDirectory, assets, {recursive: true});
    const prepared = prepareAndroidSite(readFileSync(path.join(assets, 'index.html'), 'utf8'));
    writeFileSync(path.join(assets, 'index.html'), prepared.html);
    for (const [name, content] of Object.entries(prepared.files)) writeFileSync(path.join(assets, name), content);
    const preload = path.join(template, 'android-preload.js');
    writeFileSync(path.join(assets, 'android-preload.js'), readFileSync(existsSync(preload) ? preload : resolvePreload()));
    rmSync(path.join(project, 'android-preload.js'), {force: true});
    rmSync(path.join(project, 'default-icon.png'), {force: true});

    if (options.postProcessProject) {
      await options.postProcessProject(project, {packageName, appName, version, versionCode, assetsDirectory: assets, signal: options.signal});
    }

    let signing = options.signing, generatedKey = false;
    if (!signing) {
      const password = randomBytes(18).toString('base64url');
      signing = {keystore: path.join(job, 'release.p12'), storePassword: password, keyPassword: password, alias: 'gandi-packager'};
      await run(keytool, ['-genkeypair', '-noprompt', '-storetype', 'PKCS12', '-keystore', signing.keystore, '-alias', signing.alias,
        '-keyalg', 'RSA', '-keysize', '3072', '-validity', '36500', '-storepass', password, '-keypass', password,
        '-dname', `CN=${packageName}, O=Gandi Packager`], {signal: options.signal});
      generatedKey = true;
    }
    const env: NodeJS.ProcessEnv = {...process.env, JAVA_HOME: toolchain.javaHome, ANDROID_HOME: toolchain.sdk, ANDROID_SDK_ROOT: toolchain.sdk,
      GANDI_STORE_FILE: path.resolve(signing.keystore), GANDI_STORE_PASSWORD: signing.storePassword, GANDI_KEY_ALIAS: signing.alias, GANDI_KEY_PASSWORD: signing.keyPassword,
      ...(toolchain.gradleUserHome ? {GRADLE_USER_HOME: toolchain.gradleUserHome} : {})};
    await run(toolchain.gradle, ['--no-daemon', '--console=plain', ':app:assembleRelease'], {cwd: project, env, onOutput: options.onOutput, signal: options.signal});
    const apk = path.join(project, 'app', 'build', 'outputs', 'apk', 'release', 'app-release.apk');
    if (!existsSync(apk)) throw Error('Gradle did not produce a release APK.');
    const apksigner = path.join(buildTools, process.platform === 'win32' ? 'apksigner.bat' : 'apksigner');
    if (existsSync(apksigner)) await run(apksigner, ['verify', apk], {env, signal: options.signal});
    mkdirSync(path.dirname(path.resolve(options.output)), {recursive: true});
    cpSync(apk, options.output);
    return {output: path.resolve(options.output), bytes: statSync(options.output).size, packageName, generatedKey};
  } finally {
    rmSync(job, {recursive: true, force: true, maxRetries: 5, retryDelay: 200});
  }
}
