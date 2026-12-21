import type {Zippable} from 'fflate';
import {zipFiles, unzipFiles} from '../archive';
import {downloadName, safePath, sha256, utf8} from '../bytes';
import {checkAbort, PackagerError} from '../errors';
import {webOutput} from '../html';
import type {ExportTarget} from '../types';
import {validateElectronSettings} from './electron';
import {decodeApplicationIcon, encodeIconPNG, squareIcon} from './icon-raster';
import {defaultIOSBundleIdentifier, iconSizes, iosBundleName, iosVersion, orientations, patchIOSPlist,
  validateIOSExecutable, validateIOSSettings, type IOSSettings} from './ios';
import {defaultAndroidPackageName, validateAndroidSettings, type AndroidSettings} from './native';
import {androidManifest, generateAndroidSigningKey, signAndroid, type AndroidSigningKey} from './apk';
import {requireBridgeTemplate,type TauriTargetOptions} from './tauri';
import license from '../../LICENSE?raw';

export interface TauriMobileOptions extends Pick<TauriTargetOptions, 'loadShell' | 'sha256' | 'settings' | 'plugins' | 'integration'> {
  platform: 'android' | 'ios';
  android?: AndroidSettings;
  ios?: IOSSettings;
  signingKey?: AndroidSigningKey;
}

export function createTauriMobileTarget(options: TauriMobileOptions): ExportTarget {
  const android = options.platform === 'android';
  return {id: `tauri-${options.platform}-arm64`, async export(project, context) {
    const {signal, onProgress} = context;
    checkAbort(signal);
    const settings = validateElectronSettings({...options.settings, packageName: options.settings?.packageName || project.options.title});
    const {packageName: name, version, versionCode} = settings;
    if (versionCode > 2100000000 || (android && !/^\d+\.\d+\.\d+$/.test(version))) throw new PackagerError('MOBILE_VERSION', 'Invalid mobile version.');
    const mobile = android ? validateAndroidSettings(options.android) : validateIOSSettings(options.ios);
    const id = 'packageName' in mobile ? mobile.packageName || await defaultAndroidPackageName(name)
      : mobile.bundleIdentifier || await defaultIOSBundleIdentifier(name);
    const identifier = await sha256(utf8.encode(id));
    const shell = new Uint8Array(await options.loadShell(context));
    if (await sha256(shell) !== options.sha256) throw new PackagerError('TAURI_TEMPLATE', 'Unexpected mobile template digest.');
    const files = await unzipFiles(shell, signal, 256 * 1024 * 1024);
    if (android) {
      const lib = files['lib/arm64-v8a/libgandi_player_lib.so'];
      if (!files['AndroidManifest.xml'] || !files['classes.dex'] || !files['resources.arsc'] || !lib ||
          lib[0] !== 127 || lib[4] !== 2 || lib[18] !== 183) throw new PackagerError('TAURI_TEMPLATE', 'Expected an ARM64 Tauri APK.');
    } else {
      if (!files.player || !files['Info.plist']) throw new PackagerError('TAURI_TEMPLATE', 'Expected a Tauri iOS bundle.');
      validateIOSExecutable(files.player);
    }
    onProgress?.({phase: 'export', completed: 0, total: 2, message: 'archive-project'});
    const integration = await options.integration?.(project, version);
    if(integration?.bridge) requireBridgeTemplate(android?files['lib/arm64-v8a/libgandi_player_lib.so']:files.player, project);
    if(android){
      if(integration?.bridge?.update && !options.signingKey) throw new PackagerError('ANDROID_KEY','Updates require a reusable signing key.');
      files['AndroidManifest.xml'] = androidManifest(files['AndroidManifest.xml'], id, name, version, versionCode, mobile.orientation,!!integration?.bridge?.update);
    }
    const site = await webOutput(project, 'zip-one-asset', true, true, options.plugins, signal, identifier, integration);
    for (const [path, data] of Object.entries(site.files)) {
      safePath(path);
      if (data.length > 512 * 1024 * 1024) throw new PackagerError('TAURI_SITE', `Resource exceeds 512 MiB: ${path}`);
    }
    const prefix = android ? 'assets/' : '';
    files[prefix + 'game.zip'] = await zipFiles(site.files, signal);
    files[prefix + 'app.json'] = utf8.encode(JSON.stringify({schemaVersion: 1, bridge: integration?.bridge, identifier, name, version,
      width: project.options.width, height: project.options.height, fullscreen: mobile.fullscreen,
      windowMode: settings.windowMode, windowControls: settings.windowControls, escapeBehavior: settings.escapeBehavior}));
    if (files[prefix + 'app.json'].length > 65536) throw new PackagerError('TAURI_SITE', 'Application configuration exceeds 64 KiB.');
    files[prefix + 'NATIVE-LICENSE.txt'] = utf8.encode(license);
    const icon = project.icon && decodeApplicationIcon(project.icon);
    const warnings = project.runtime.manifest.distribution === 'review-required' ? ['Runtime license review is pending; local validation only.'] : [];
    onProgress?.({phase: 'export', completed: 1, total: 2});
    if (android) {
      if (icon) {
        const path = new TextDecoder().decode(files['assets/gandi-icon-path.txt']);
        if (!path.startsWith('res/') || !path.endsWith('.png') || !files[path]) throw new PackagerError('TAURI_TEMPLATE', 'Missing Android launcher icon.');
        files[path] = encodeIconPNG(squareIcon(icon, 192));
      }
      if (!options.signingKey) warnings.push('Temporary signing key. Uninstall before installing a different build.');
      const data = await signAndroid(files, options.signingKey ?? await generateAndroidSigningKey(), signal);
      onProgress?.({phase: 'export', completed: 2, total: 2});
      return {data, filename: downloadName(name) + '.apk', type: 'application/vnd.android.package-archive', warnings};
    }
    files['Info.plist'] = patchIOSPlist(files['Info.plist'], {
      CFBundleExecutable: 'player', CFBundleName: name.slice(0, 64), CFBundleDisplayName: name.slice(0, 64),
      CFBundleIdentifier: id, CFBundleShortVersionString: iosVersion(version), CFBundleVersion: String(versionCode),
      UISupportedInterfaceOrientations: orientations(mobile.orientation, false),
      'UISupportedInterfaceOrientations~ipad': orientations(mobile.orientation, true),
      UIStatusBarHidden: mobile.fullscreen, UIViewControllerBasedStatusBarAppearance: false, UIRequiresFullScreen: true,
      ...(icon ? {CFBundleIcons: {CFBundlePrimaryIcon: {CFBundleIconFiles: ['AppIcon60x60']}},
        'CFBundleIcons~ipad': {CFBundlePrimaryIcon: {CFBundleIconFiles: ['AppIcon60x60', 'AppIcon76x76', 'AppIcon83.5x83.5']}}} : {})
    }, ['CFBundleIcons', 'CFBundleIcons~ipad', 'CFBundleIconName', 'CFBundleIconFiles']);
    if (icon) for (const item of iconSizes) files[item.name] = encodeIconPNG(squareIcon(icon, item.size));
    const bundle: Zippable = {};
    for (const [path, bytes] of Object.entries(files)) {
      bundle[`Payload/${iosBundleName(name)}.app/${safePath(path)}`] = path === 'player' ? [bytes, {os: 3, attrs: 0o100755 << 16}]
        : path === 'game.zip' ? [bytes, {level: 0}] : bytes;
    }
    const data = await zipFiles(bundle, signal);
    onProgress?.({phase: 'export', completed: 2, total: 2});
    return {data, filename: downloadName(name) + '-unsigned.ipa', type: 'application/octet-stream', warnings: [...warnings, 'Sign this IPA before installation.']};
  }};
}
