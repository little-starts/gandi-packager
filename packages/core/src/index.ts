import {zipFiles} from './archive';
import {checkAbort, PackagerError} from './errors';
import {downloadName, safePath, sha256, utf8} from './bytes';
import {inspect, projectArchive} from './project';
import {webOutput} from './html';
import {validatePresentation, defaultPresentation} from './presentation';
import {validatePlayerOptions} from './player-options';
import {projectPlayerOptions} from './project-player-options';
import {resolveProjectAssets} from './project-assets';
import {validateApplicationIcon} from './application-icon';
import {validateLoadingBrand, validateLoadingScreen} from './loading-screen';
import {validateAudioSettings} from './audio-settings';
import {validateCostumeSettings} from './costume-settings';
import {convertProjectCostumes} from './costume-conversion';
import {createCostumeRasterizer} from './costume-sandbox';
import {validateVirtualControls, projectHasVirtualControls} from './virtual-controls';
import {projectTask} from './project-task';
import {compiledProgramReceipt,preserveCompiledMetadata} from './compiled-program';
import {compileInSandbox} from './compiler-sandbox';
import type {Artifact, InspectedProject, JsonObject, PackagerConfiguration, PlayerOptions, PrepareOptions, PreparedProject, RuntimeBundle, TaskContext} from './types';

export * from './types';
export {createProjectExtensionPlugin,projectExtensionManifestPath,projectExtensionURLs,type ProjectExtensionManifest} from './project-extensions';
export * from './application-icon';
export * from './settings';
export * from './audio-settings';
export * from './loading-screen';
export * from './costume-settings';
export type {CostumeConversionStats} from './costume-conversion';
export type {LegacyAudioConversionStats, LegacyCostumeBakingStats} from './legacy-progress';
export * from './virtual-controls';
export {iconDependencyNotices} from './icon-notices';
export * from './errors';
export * from './presentation';
export * from './contrast';
export * from './bridge-v2';
export {createLegacyAPI, LegacyImage, type LegacyOptions, type LegacyProject, type LegacyIntegration, type LegacyLoadTask, type LegacyLoadOptions, type LegacyProgress} from './legacy';
export {defaultPlayerOptions,validatePlayerOptions} from './player-options';
export {projectPlayerOptions} from './project-player-options';
export {resizeModes,dynamicStage,stageGeometry,alignStageToDevicePixels} from './stage-geometry';
export {inspect, analyzeProject, fromURL} from './project';
export {sha256} from './bytes';
export {zipFiles,unzipFiles} from './archive';
export {createElectronTarget, validateElectronSettings, electronArchives, type ElectronDistribution, type ElectronUniversalDistribution, type ElectronTargetDistribution, type ElectronSettings, type ElectronTargetOptions, type ElectronPostProcessContext} from './desktop/electron';
export {electronDistributions} from './desktop/distributions';
export {createTauriTarget, tauriTargetId, tauriArm64TargetId, tauriMacTargetId, tauriLinuxTargetId, tauriLinuxArm64TargetId, type TauriTargetOptions} from './desktop/tauri';
export {createTauriMobileTarget, type TauriMobileOptions} from './desktop/tauri-mobile';
export {generateAndroidSigningKey, type AndroidSigningKey} from './desktop/apk';
export {macOSDependencyNotices} from './desktop/macos';
export {createWebView2Target, createAndroidTarget, validateAndroidSettings, defaultAndroidPackageName, webview2TargetId, androidTargetId,
  type NativeTargetId, type NativeBuildRequest, type NativeBuildResult, type NativeBuilder, type NativeTargetOptions, type AndroidSettings} from './desktop/native';
export {createWKWebViewTarget, validateWKWebViewManifest, validateWKWebViewShell, wkwebviewShellFromURL, wkwebviewShellFromZIP,
  wkwebviewTargetId, maximumWKWebViewShellBytes, type WKWebViewShellManifest, type WKWebViewShell, type WKWebViewShellLoader, type WKWebViewTargetOptions} from './desktop/wkwebview';
export {createIOSTarget, validateIOSSettings, defaultIOSBundleIdentifier, parseIOSTemplate, validateIOSTemplateManifest, validateIOSExecutable,
  iosTemplateFromURL, patchIOSPlist, iosBundleName, iosVersion, iosTargetId, iosTemplateKind, iosTemplateSourceFiles, maximumIOSTemplateBytes,
  type IOSSettings, type IOSTemplate, type IOSTemplateManifest, type IOSTemplateLoader, type IOSTargetOptions, type PlistValue} from './desktop/ios';

async function validateRuntime(runtime: RuntimeBundle, context: TaskContext): Promise<void> {
  const declared = new Set<string>();
  for (const record of runtime.manifest.files) {
    checkAbort(context.signal);
    safePath(record.path);
    if (declared.has(record.path)) throw new PackagerError('DUPLICATE_RUNTIME_FILE', record.path);
    declared.add(record.path);
    const file = runtime.files.find(file => file.path === record.path);
    if (!file || await sha256(file.data) !== record.sha256) throw new PackagerError('RUNTIME_INTEGRITY', `Runtime file is missing or corrupt: ${record.path}`);
  }
  if (runtime.files.length !== declared.size || !declared.has(runtime.manifest.entry)) {
    throw new PackagerError('RUNTIME_MANIFEST', 'Runtime files do not match the manifest.');
  }
  const compiled = runtime.manifest.compiledRelease;
  if (compiled || runtime.manifest.capabilities.includes('precompiled')) {
    const executable = runtime.manifest.files.find(file => file.path === runtime.manifest.entry);
    if (!compiled || !runtime.manifest.capabilities.includes('precompiled') || compiled.abi !== 'gandi-compiled-program-3' ||
        compiled.vmRevision !== 'sha256:' + executable?.sha256) throw new PackagerError('RUNTIME_MANIFEST', 'Compiled release identity must match the verified runtime executable.');
  }
  for (const path of Object.values(runtime.manifest.tools || {})) {
    if (!path || !declared.has(path) || path === runtime.manifest.entry || !path.endsWith('.js')) throw new PackagerError('RUNTIME_MANIFEST', 'Invalid runtime authoring helper.');
  }
}

export function createPackager(configuration: PackagerConfiguration) {
  const runtimes = new Map(configuration.runtimes.map(runtime => [runtime.id, runtime]));
  if (runtimes.size !== configuration.runtimes.length) throw new PackagerError('DUPLICATE_RUNTIME', 'Runtime IDs must be unique.');
  return {
    inspect,
    async prepare(input: InspectedProject, options: PrepareOptions = {}): Promise<PreparedProject> {
      checkAbort(options.signal);
      const runtimeId = options.runtime || (runtimes.size === 1 ? configuration.runtimes[0].id : input.analysis.runtime);
      if (!runtimeId) throw new PackagerError('RUNTIME_REQUIRED', 'Select the runtime for this project.');
      if (options.trustCompiledProgram !== undefined && typeof options.trustCompiledProgram !== 'boolean') throw new PackagerError('INVALID_OPTION', 'trustCompiledProgram must be a boolean.');
      // The receipt digest is derived from the imported file, so it cannot vouch for where that file came from.
      if (input.json && Object.hasOwn(input.json, 'gandiCompiledProgram') && options.trustCompiledProgram !== true) {
        throw new PackagerError('UNTRUSTED_COMPILED_PROGRAM', 'This project already contains compiled JavaScript that would run as-is. Use the original project, or have the host opt in with trustCompiledProgram only for projects it trusts.');
      }
      if (input.analysis.runtime === 'gandi3' && runtimeId !== 'gandi3') throw new PackagerError('RUNTIME_MISMATCH', 'This project requires the Gandi 3 runtime.');
      const adapter = runtimes.get(runtimeId);
      if (!adapter) throw new PackagerError('RUNTIME_UNAVAILABLE', `Runtime is not installed: ${runtimeId}`);
      // Preparation is reusable and must never mutate a caller-owned inspected project.
      let project = structuredClone(input);
      if (adapter.analyze) Object.assign(project.analysis, adapter.analyze(project));
      const {width,height}=projectPlayerOptions(project.json, 'My project');
      const player = validatePlayerOptions({width,height,...options.player});
      const icon=options.icon===undefined?undefined:validateApplicationIcon(options.icon);
      const audio = validateAudioSettings(options.audio);
      const loadingScreen = validateLoadingScreen(options.loadingScreen);
      if (configuration.requireIntro && loadingScreen.intro === 'none') throw new PackagerError('INTRO_REQUIRED', 'This packager requires an intro animation. Choose Classic or Monochrome.');
      const loadingBrand = validateLoadingBrand(options.loadingBrand);
      const costumes = validateCostumeSettings(options.costumes);
      if (options.precompile !== undefined && typeof options.precompile !== 'boolean') throw new PackagerError('INVALID_OPTION', 'precompile must be a boolean.');
      if (options.precompile && options.player?.compiler === false) throw new PackagerError('COMPILED_OPTIONS_MISMATCH', 'Precompilation requires the compiler to be enabled.');
      if (costumes.bake && typeof document === 'undefined') throw new PackagerError('COSTUME_BROWSER_REQUIRED', 'SVG costume baking requires a browser canvas. Disable costume baking in Node.');
      const virtualControls = validateVirtualControls(options.virtualControls);
      const needsVirtualControls = virtualControls.source === 'custom' ? virtualControls.controls.length > 0 :
        virtualControls.source === 'project' && projectHasVirtualControls(project.json);
      await resolveProjectAssets(project,options);
      checkAbort(options.signal);
      let audioConversion;
      if (audio.enabled) {
        const result = await projectTask<{project: InspectedProject; stats: import('./types').AudioConversionStats}>('convert-audio', {project, settings: audio}, options);
        project = result.project; audioConversion = result.stats;
      }
      checkAbort(options.signal);
      options.onProgress?.({phase: 'runtime', completed: 0, total: 1});
      const runtime = await adapter.load(options.signal);
      if (runtime.manifest.id !== runtimeId) throw new PackagerError('RUNTIME_MISMATCH', 'Runtime manifest identity does not match the selected adapter.');
      await validateRuntime(runtime, options);
      if (player.packagedRuntime && !runtime.manifest.capabilities.includes('packaged-runtime')) {
        throw new PackagerError('RUNTIME_CAPABILITY', 'Update the runtime before releasing original media after loading.');
      }
      if (player.playerStageCompatibility && !runtime.manifest.capabilities.includes('player-stage-dom')) {
        throw new PackagerError('RUNTIME_CAPABILITY', 'Update the runtime before enabling historical player stage DOM compatibility.');
      }
      if (costumes.preload && !runtime.manifest.capabilities.includes('costume-preloading')) {
        throw new PackagerError('RUNTIME_CAPABILITY', 'Update the runtime to preload costumes.');
      }
      let costumeConversion;
      if ((costumes.bake || player.maxTextureDimension !== 2048) && !runtime.manifest.capabilities.includes('costume-texture-limit')) {
        throw new PackagerError('RUNTIME_CAPABILITY', 'Update the runtime to configure costume texture dimensions or bake costumes with a dimension limit.');
      }
      if (costumes.bake) {
        if (!runtime.manifest.capabilities.includes('costume-baking')) throw new PackagerError('RUNTIME_CAPABILITY', 'Update the runtime to use SVG costume baking.');
        const rasterizer = await createCostumeRasterizer(runtime, options.signal);
        try {costumeConversion = await convertProjectCostumes(project, costumes, rasterizer, options, player.maxTextureDimension);}
        finally {rasterizer.dispose();}
      }
      if (needsVirtualControls && !runtime.manifest.capabilities.includes('virtual-controls')) {
        throw new PackagerError('RUNTIME_CAPABILITY', 'Update the runtime to use virtual controls.');
      }
      if (options.precompile && (!runtime.manifest.capabilities.includes('precompiled') || !runtime.manifest.tools?.compiler)) throw new PackagerError('RUNTIME_CAPABILITY', 'Update the runtime before precompiling projects.');
      if (options.precompile && Object.hasOwn(project.json || {}, 'gandiCompiledProgram')) throw new PackagerError('ALREADY_COMPILED', 'A compiled release cannot be compiled again. Use its original project.');
      if (!runtime.manifest.capabilities.includes('execution-options')) {
        for (const key of ['warpTimer', 'fencing', 'maxClones'] as const) {
          const baseline = key === 'maxClones' ? 300 : false;
          if (player[key] !== baseline) throw new PackagerError('UNSUPPORTED_OPTION', `${runtimeId} does not advertise support for ${key}. Update the runtime before using this setting.`);
        }
      }
      if (!runtime.manifest.capabilities.includes('window-behavior') && (player.closeWhenStopped || !['preserve-ratio','stretch'].includes(player.resizeMode))) {
        throw new PackagerError('RUNTIME_CAPABILITY', 'Update the runtime to use dynamic stage sizes or close when stopped.');
      }
      for (const [key, values] of Object.entries(runtime.manifest.playerOptions || {})) {
        if (!Array.isArray(values) || values.length === 0) throw new PackagerError('RUNTIME_MANIFEST', `Invalid allowed values for ${key}.`);
        if (!(values as unknown[]).includes(player[key as keyof PlayerOptions])) {
          throw new PackagerError('UNSUPPORTED_OPTION', `${runtimeId} does not support ${key}=${player[key as keyof PlayerOptions]}. Allowed: ${values.join(', ')}.`);
        }
      }
      const unsupported = project.analysis.capabilities.filter(capability => !runtime.manifest.capabilities.includes(capability));
      if (unsupported.length) throw new PackagerError('RUNTIME_CAPABILITY', `Runtime lacks: ${unsupported.join(', ')}`);
      const presentation = validatePresentation(options.presentation || defaultPresentation);
      const presentationSource = options.presentation ? 'uploaded' as const : 'default' as const;
      const context = {project, runtime, options: player, presentation, presentationSource, loadingScreen, ...(loadingBrand ? {loadingBrand} : {}), ...(options.inject ? {inject: options.inject} : {}), virtualControls, ...(costumes.preload ? {preloadCostumes: true} : {}), ...(icon?{icon}:{}), signal: options.signal, onProgress: options.onProgress};
      const extraFiles = [];
      for (const plugin of configuration.plugins || []) {
        checkAbort(options.signal);
        await plugin.prepare?.(context);
        extraFiles.push(...(await plugin.files?.(context) || []));
      }
      if (options.precompile) {
        const mediaPrefix = (project.projectPath || '').slice(0, (project.projectPath || '').lastIndexOf('/') + 1);
        const precompiledMediaRemovals: Array<{path: string; key: string; id?: string}> = [];
        if (project.json) {
          const queue: unknown[] = [project.json];
          const tracked = new Set<string>();
          const trackMedia = (item: unknown) => {
            if (!item || typeof item !== 'object' || Array.isArray(item)) return;
            const media = item as JsonObject;
            const path = typeof media.md5ext === 'string' ? media.md5ext : typeof media.assetId === 'string' && typeof media.dataFormat === 'string' ? `${media.assetId}.${media.dataFormat}` : '';
            if (!path) return;
            const key = project.files.has(path) ? path : mediaPrefix + path;
            if (!project.files.has(key) || tracked.has(key)) return;
            tracked.add(key);
            precompiledMediaRemovals.push({path, key, id: typeof media.assetId === 'string' ? media.assetId : undefined});
          };
          while (queue.length) {
            const node = queue.pop();
            if (!node || typeof node !== 'object') continue;
            if (Array.isArray(node)) {for (const child of node) queue.push(child); continue;}
            const record = node as JsonObject;
            if (typeof record.isStage === 'boolean') {
              if (Array.isArray(record.sounds)) for (const sound of record.sounds) trackMedia(sound);
              if (Array.isArray(record.costumes)) for (const costume of record.costumes) trackMedia(costume);
            }
            for (const child of Object.values(record)) queue.push(child);
          }
          const entries = (project.json as JsonObject)?.gandi?.library?.entries;
          if (Array.isArray(entries)) for (const entry of entries) trackMedia(entry);
        }
        const compilerArchive=await projectArchive(project,options);
        options.onProgress?.({phase:'precompile',completed:0,total:1});
        const result = await compileInSandbox(compilerArchive,runtime,player,options.signal,extraFiles,configuration.authoringCompiler);
        checkAbort(options.signal);
        let compiled;
        try {compiled = JSON.parse(result.json);} catch(error) {throw new PackagerError('INVALID_COMPILED_PROGRAM','Compiler returned invalid project JSON.',error);}
        if (!await compiledProgramReceipt(compiled,runtime.manifest)) throw new PackagerError('INVALID_COMPILED_PROGRAM','Compiler returned no compiled program.');
        if (Array.isArray(project.json?.targets)) {
          const expected = project.json.targets.length + (Array.isArray(project.json.scenes)?project.json.scenes:[]).reduce((count:number,scene:any)=>count+(Array.isArray(scene?.targets)?scene.targets.length:0),0);
          if (compiled.gandiCompiledProgram.targets.length !== expected || (Array.isArray(project.json.scenes) && compiled.scenes?.length !== project.json.scenes.length)) {
            throw new PackagerError('COMPILE_INCOMPLETE','The VM did not retain every source target or scene. Repair the original project before compiling it.');
          }
        }
        // Retain assets and vendor fields from the input. The compiler's toJSON
        // normalizes target IDs/media; never retain a second original block graph.
        project.json = preserveCompiledMetadata(project.json,compiled);
        let assetBytes=0;
        const seen=new Map<string,Uint8Array>();
        for (const file of result.files) {
          if (!file || typeof file.path !== 'string' || !(file.data instanceof Uint8Array) || file.path.endsWith('project.json')) throw new PackagerError('INVALID_COMPILED_PROGRAM','Compiler returned invalid media.');
          safePath(file.path);
          const prior=seen.get(file.path);
          if (prior) {
            if (prior.length !== file.data.length || !prior.every((value,index)=>value===file.data[index])) throw new PackagerError('INVALID_COMPILED_PROGRAM','Compiler returned conflicting media.');
            continue;
          }
          seen.set(file.path,file.data);assetBytes+=file.data.byteLength;
          if (assetBytes > 512*1024*1024) throw new PackagerError('PROJECT_SIZE','Compiled media exceeds 512 MiB.');
          project.files.set(file.path,file.data);
        }
        // Prune replaced sound/costume originals no longer returned by the compiler
        // or referenced anywhere in the compiled project JSON (including vendor data).
        const replacedCandidates = precompiledMediaRemovals.filter(({key}) => !seen.has(key));
        if (replacedCandidates.length) {
          const strings: string[] = [];
          const queue: unknown[] = [project.json];
          while (queue.length) {
            const node = queue.pop();
            if (typeof node === 'string') strings.push(node);
            else if (node && typeof node === 'object') for (const value of Object.values(node)) queue.push(value);
          }
          for (const {path, key, id} of replacedCandidates) {
            if (!strings.some(value => value.includes(key) || value.includes(path) || (!!id && value.includes(id)))) project.files.delete(key);
          }
        }
        for (const path of project.files.keys()) if (path === project.projectPath || path === 'project.json') project.files.delete(path);
        project.projectPath = 'project.json';
        project.format = 'sb3';
        options.onProgress?.({phase:'precompile',completed:1,total:1});
      }
      checkAbort(options.signal);
      options.onProgress?.({phase: 'runtime', completed: 1, total: 1});
      const compiledProgram = await compiledProgramReceipt(project.json, runtime.manifest);
      if (compiledProgram) {
        if (options.player?.compiler === false || (options.player?.warpTimer !== undefined && options.player.warpTimer !== (project.json!.gandiCompiledProgram.compilerOptions.warpTimer === true))) {
          throw new PackagerError('COMPILED_OPTIONS_MISMATCH','A compiled release requires its original compiler options. Recompile the original project to change them.');
        }
        player.compiler = true;
        player.warpTimer = project.json!.gandiCompiledProgram.compilerOptions.warpTimer === true;
      }
      checkAbort(options.signal);
      const archive=await projectArchive(project,options);
      checkAbort(options.signal);
      return {...context, archive, extraFiles, ...(compiledProgram ? {compiledProgram} : {}), ...(audioConversion ? {audioConversion} : {}), ...(costumeConversion ? {costumeConversion} : {})};
    },
    async export(project: PreparedProject, target = 'html', context: TaskContext = {}): Promise<Artifact> {
      checkAbort(context.signal);
      context.onProgress?.({phase: 'export', completed: 0, total: 1});
      const custom = configuration.targets?.find(item => item.id === target);
      let artifact: Artifact;
      if (custom) {
        artifact = {...await custom.export(project, context), ...(project.audioConversion ? {audioConversion: project.audioConversion} : {}), ...(project.costumeConversion ? {costumeConversion: project.costumeConversion} : {})};
      } else {
        if (!['html', 'zip', 'zip-one-asset'].includes(target)) throw new PackagerError('UNKNOWN_TARGET', `Unknown export target: ${target}`);
        const inline = target === 'html';
        const output = await webOutput(project, target as 'html'|'zip'|'zip-one-asset', false, false, configuration.plugins, context.signal);
        const data = inline ? utf8.encode(output.document) : await zipFiles(output.files, context.signal);
        checkAbort(context.signal);
        context.onProgress?.({phase: 'export', completed: 1, total: 1});
        artifact = {
          filename: `${downloadName(project.options.title)}.${inline ? 'html' : 'zip'}`,
          type: inline ? 'text/html' : 'application/zip', data,
          ...(project.audioConversion ? {audioConversion: project.audioConversion} : {}),
          ...(project.costumeConversion ? {costumeConversion: project.costumeConversion} : {}),
          warnings: project.runtime.manifest.distribution === 'review-required' ? ['Runtime license review is pending. This build is for local validation, not distribution.'] : []
        };
      }
      for (const plugin of configuration.plugins || []) {
        checkAbort(context.signal);
        const next = await plugin.afterExport?.(artifact, {project, target, signal: context.signal});
        if (next) artifact = next;
      }
      return artifact;
    }
  };
}

export function runtimeFromURL(base: string, id: string) {
  const describe = async (signal?: AbortSignal) => {
    const manifestResponse = await fetch(new URL('manifest.json', base), {signal});
    if (!manifestResponse.ok) throw new PackagerError('RUNTIME_DOWNLOAD', `Manifest HTTP ${manifestResponse.status}`);
    const manifest = await manifestResponse.json() as RuntimeBundle['manifest'];
    if (manifest.schemaVersion !== 1 || !Array.isArray(manifest.files)) throw new PackagerError('RUNTIME_MANIFEST', 'Unsupported runtime manifest.');
    if (manifest.id !== id) throw new PackagerError('RUNTIME_MISMATCH', 'Runtime manifest identity does not match the selected adapter.');
    return manifest;
  };
  return {id, describe, async load(signal?: AbortSignal): Promise<RuntimeBundle> {
    const manifest = await describe(signal);
    const files = await Promise.all(manifest.files.map(async entry => {
      safePath(entry.path);
      const response = await fetch(new URL(entry.path, base), {signal});
      if (!response.ok) throw new PackagerError('RUNTIME_DOWNLOAD', `${entry.path}: HTTP ${response.status}`);
      return {...entry, data: new Uint8Array(await response.arrayBuffer())};
    }));
    return {manifest, files};
  }};
}
