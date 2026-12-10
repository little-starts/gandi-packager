import type {Zippable} from 'fflate';
import {zipFiles, unzipFiles} from '../archive';
import {permissions} from './zip-metadata';
import {projectTask} from '../project-task';
import mainProcess from './electron-main.cjs?raw';
import preload from './preload.cjs?raw';
import resourceProtocol from './resource-protocol.cjs?raw';
import resourcePathModule from './resource-path.cjs?raw';
import browserPermissions from './browser-permissions.cjs?raw';
import {webOutput} from '../html';
import {downloadName, safePath, sha256, utf8} from '../bytes';
import {checkAbort, PackagerError} from '../errors';
import type {ExportTarget, PreparedProject, TaskContext} from '../types';
import {validateApplicationIcon} from '../application-icon';
import {installWindowsIcon} from './icon';
import {desktopIcon} from './icon-raster';
import {macOSIcon, macOSLayout, macOSReadme} from './macos';

export interface ElectronDistribution {
  id: string;
  platform: 'win32' | 'linux' | 'darwin';
  architecture: 'ia32' | 'x64' | 'arm64' | 'armv7l';
  version: string;
  url: string;
  sha256: string;
}
export interface ElectronUniversalDistribution {
  id: string;
  platform: 'darwin';
  architecture: 'universal';
  version: string;
  /** Two real, independently pinned upstream archives. No synthetic URL/hash. */
  archives: readonly [ElectronDistribution, ElectronDistribution];
}
export type ElectronTargetDistribution = ElectronDistribution | ElectronUniversalDistribution;

export function electronArchives(distribution: ElectronTargetDistribution): readonly ElectronDistribution[] {
  return distribution.architecture === 'universal' ? distribution.archives : [distribution];
}

export interface ElectronSettings {
  packageName?: string;
  version?: string;
  /** Author-assigned, monotonically increasing application release counter. */
  versionCode?: number;
  windowMode?: 'window' | 'maximize' | 'fullscreen';
  windowControls?: 'default' | 'frameless';
  escapeBehavior?: 'unfullscreen-only' | 'exit-only' | 'unfullscreen-or-exit' | 'nothing';
}
export interface ElectronPostProcessContext extends TaskContext {
  distribution: ElectronTargetDistribution;
  /** Single-architecture upstream Electron archive bytes (absent for universal macOS). */
  binary?: Uint8Array;
  project: PreparedProject;
  settings: Required<ElectronSettings>;
}
export interface ElectronTargetOptions {
  /** Optional isolated profile storage identifier (32-64 hex chars). */
  storageId?: string;
  distribution: ElectronTargetDistribution;
  settings?: ElectronSettings;
  fetchBinary?: (distribution: ElectronDistribution, context: TaskContext) => Promise<Uint8Array>;
  /**
   * Optional post-processing hook over the assembled Electron application files
   * (relative to `resources/app/`). May modify, add, or replace files before zipping.
   */
  postProcessApp?: (files: Map<string, Uint8Array>, context: ElectronPostProcessContext) => Promise<Map<string, Uint8Array> | void> | Map<string, Uint8Array> | void;
}

export function validateElectronSettings(settings: ElectronSettings = {}): Required<ElectronSettings> {
  const value = {packageName: '', version: '1.0.0', versionCode: 1, windowMode: 'window', windowControls: 'default', escapeBehavior: 'unfullscreen-only', ...settings};
  if (Object.keys(value).some(key => !['packageName', 'version', 'versionCode', 'windowMode', 'windowControls', 'escapeBehavior'].includes(key)) ||
      typeof value.packageName !== 'string' || value.packageName.length > 120 ||
      typeof value.version !== 'string' || !/^\d+\.\d+\.\d+(?:-[0-9a-z.-]+)?$/i.test(value.version) || value.version.length > 80 ||
      !Number.isSafeInteger(value.versionCode) || value.versionCode < 1 ||
      !['window', 'maximize', 'fullscreen'].includes(value.windowMode) ||
      !['default', 'frameless'].includes(value.windowControls) ||
      !['unfullscreen-only', 'exit-only', 'unfullscreen-or-exit', 'nothing'].includes(value.escapeBehavior)) {
    throw new PackagerError('DESKTOP_SETTINGS', 'Invalid desktop application settings.');
  }
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(downloadName(value.packageName))) {
    throw new PackagerError('DESKTOP_SETTINGS', 'Application name is reserved by Windows.');
  }
  return value as Required<ElectronSettings>;
}

async function fetchBinary(distribution: ElectronDistribution, context: TaskContext): Promise<Uint8Array> {
  const response = await fetch(distribution.url, {signal: context.signal});
  if (!response.ok) throw new PackagerError('DESKTOP_DOWNLOAD', `Electron download: HTTP ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
}

export function createElectronTarget(options: ElectronTargetOptions): ExportTarget {
  return {
    id: options.distribution.id,
    async export(project: PreparedProject, context: TaskContext) {
      checkAbort(context.signal);
      const distribution = options.distribution;
      if (distribution.architecture === 'universal') {
        const archives = distribution.archives;
        if (distribution.platform !== 'darwin' || !Array.isArray(archives) || archives.length !== 2 ||
            archives.some((item, index) => item.platform !== 'darwin' || item.version !== distribution.version || item.architecture !== (index === 0 ? 'x64' : 'arm64')))
          throw new PackagerError('UNIVERSAL_DISTRIBUTION', 'Universal macOS requires matching x64 and arm64 Electron archives in that order.');
      }
      const settings = validateElectronSettings({...options.settings, versionCode: options.settings?.versionCode ?? 1, packageName: options.settings?.packageName || project.options.title});
      const storageId = options.storageId === undefined ? undefined : String(options.storageId).toLowerCase();
      if (storageId !== undefined && !/^[a-f0-9]{32,64}$/.test(storageId)) {
        throw new PackagerError('DESKTOP_SETTINGS', 'Invalid desktop storage identifier.');
      }
      const sourceIcon = project.icon ? validateApplicationIcon(project.icon.data) : undefined;
      const icon = sourceIcon ? desktopIcon(sourceIcon, distribution.platform) : undefined;
      const macIcon = sourceIcon && distribution.platform === 'darwin' ? macOSIcon(sourceIcon) : undefined;
      let binary: Uint8Array | undefined;
      let upstream: Record<string, Uint8Array>, modes: ReturnType<typeof permissions>;
      const load = async (item: ElectronDistribution) => {
        checkAbort(context.signal);
        const bytes = await (options.fetchBinary || fetchBinary)(item, context);
        checkAbort(context.signal);
        if (await sha256(bytes) !== item.sha256) throw new PackagerError('DESKTOP_INTEGRITY', 'Electron archive checksum does not match the pinned distribution.');
        return bytes;
      };
      context.onProgress?.({phase: 'export', completed: 0, total: 3, message: 'extract-desktop'});
      if (distribution.architecture === 'universal') {
        const x64 = await load(distribution.archives[0]), arm64 = await load(distribution.archives[1]);
        ({upstream, modes} = await projectTask<{upstream: typeof upstream; modes: typeof modes}>('electron-universal', {x64, arm64}, context));
      } else {
        binary = await load(distribution);
        upstream = await unzipFiles(binary, context.signal);
        modes = permissions(binary);
      }
      checkAbort(context.signal);
      const name = downloadName(settings.packageName);
      const files: Zippable = {};
      const mac = distribution.platform === 'darwin' ? await macOSLayout(upstream, name, project.options.title, settings.version, !!icon) : undefined;
      const executable = mac?.originalExecutable || (distribution.platform === 'win32' ? 'electron.exe' : 'electron');
      if (!upstream[executable]) throw new PackagerError('DESKTOP_LAYOUT', `Electron executable is missing: ${executable}`);
      for (const [original, bytes] of Object.entries(upstream)) {
        if (original.endsWith('/') || original === 'resources/default_app.asar' || mac?.skip(original)) continue;
        safePath(original);
        const renamed = mac ? mac.rename(original) : original === executable ? `${name}${distribution.platform === 'win32' ? '.exe' : ''}` : original;
        if (Object.hasOwn(files, renamed) || (renamed !== original && Object.hasOwn(upstream, renamed))) throw new PackagerError('DESKTOP_NAME_COLLISION', 'Application filename conflicts with a bundled Electron file.');
        files[renamed] = [mac?.replacements.get(original) || (original === executable && icon && distribution.platform === 'win32' ? installWindowsIcon(bytes, icon) : bytes), {...modes.get(original), level: 6}];
      }
      const prefix = mac?.applicationPrefix || 'resources/app/';
      if (mac) {
        if (macIcon) files[mac.iconPath] = macIcon;
        files['MACOS-README.txt'] = macOSReadme(name);
        const resources = mac.applicationPrefix.slice(0, -'app/'.length);
        for (const notice of ['LICENSE', 'LICENSES.chromium.html']) if (upstream[notice]) files[resources + notice] = upstream[notice];
      }
      const iconName = icon ? `application.${icon.mediaType === 'image/png' ? 'png' : 'ico'}` : undefined;
      if (icon && iconName) files[prefix + iconName] = icon.data;
      files[prefix + 'main.cjs'] = utf8.encode(mainProcess);
      files[prefix + 'preload.cjs'] = utf8.encode(preload);
      files[prefix + 'resource-protocol.cjs'] = utf8.encode(resourceProtocol);
      files[prefix + 'resource-path.cjs'] = utf8.encode(resourcePathModule);
      files[prefix + 'browser-permissions.cjs'] = utf8.encode(browserPermissions);
      files[prefix + 'package.json'] = utf8.encode(JSON.stringify({name: 'packaged-project', productName: project.options.title, version: settings.version, versionCode: settings.versionCode, main: 'main.cjs'}));
      files[prefix + 'application.json'] = utf8.encode(JSON.stringify({
        title: project.options.title,
        width: project.options.width, height: project.options.height,
        resizeMode: project.options.resizeMode,
        backgroundColor: project.loadingScreen?.intro === 'unity' ? '#000000' : '#2c2c36',
        ...settings,
        ...(iconName ? {icon: iconName} : {}),
        ...(storageId ? {storageId} : {})
      }));
      const site = await webOutput(project, 'zip-one-asset', true, true);
      for (const [siteName, data] of Object.entries(site.files)) {
        const filePath = prefix + 'site/' + safePath(siteName);
        if (Object.hasOwn(files, filePath)) throw new PackagerError('OUTPUT_COLLISION', siteName);
        files[filePath] = data;
      }
      if (options.postProcessApp) {
        context.onProgress?.({phase: 'export', completed: 1, total: 3, message: 'post-process-app'});
        const application = new Map<string, Uint8Array>();
        for (const [filePath, item] of Object.entries(files)) if (filePath.startsWith(prefix)) {
          const bytes = Array.isArray(item) ? item[0] : item;
          if (!(bytes instanceof Uint8Array)) throw new PackagerError('DESKTOP_LAYOUT', 'Invalid application file.');
          application.set(filePath.slice(prefix.length), bytes);
        }
        const result = await options.postProcessApp(application, {distribution, binary, project, settings, signal: context.signal, onProgress: context.onProgress});
        checkAbort(context.signal);
        const finalFiles = result instanceof Map ? result : application;
        for (const [filePath, bytes] of finalFiles) {
          safePath(filePath);
          if (!(bytes instanceof Uint8Array)) throw new PackagerError('DESKTOP_LAYOUT', 'Post-processor returned invalid application data.');
        }
        for (const filePath of Object.keys(files)) if (filePath.startsWith(prefix)) delete files[filePath];
        for (const [filePath, bytes] of finalFiles) files[prefix + filePath] = bytes;
      }
      context.onProgress?.({phase: 'export', completed: 2, total: 3, message: 'compress-desktop'});
      const data = await zipFiles(files, context.signal);
      checkAbort(context.signal);
      context.onProgress?.({phase: 'export', completed: 1, total: 1});
      return {
        filename: `${name}-${distribution.platform}-${distribution.architecture}.zip`,
        type: 'application/zip',
        data,
        warnings: [
          ...(project.runtime.manifest.distribution === 'review-required' ? ['Runtime license review is pending; local validation only.'] : []),
          ...(mac ? ['macOS bundle requires local signing before manual acceptance; Developer ID signing and notarization are not included.'] : [])
        ]
      };
    }
  };
}
