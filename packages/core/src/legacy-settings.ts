import {PackagerError} from './errors';
import {legacyDefaults} from './legacy';
import {base64} from './bytes';
import {validatePlayerOptions} from './player-options';
import {validateElectronSettings} from './desktop/electron';
import {validateApplicationIcon} from './application-icon';
import type {PackagerSettings} from './settings';
import {validateLoadingScreen} from './loading-screen';
import {validateAudioSettings} from './audio-settings';
import {validateCostumeSettings} from './costume-settings';
import {validateVirtualLayout} from './virtual-controls';

export interface LegacySettingsPolicy {
  /** Whether the trusted application always collects extensions during export. */
  extensionsBaked?: boolean;
  /** Trusted host normalization, never a callback read from a settings file. */
  normalize?(value: Record<string, unknown>): unknown;
}
const invalid = (key: string): never => {throw new PackagerError('INVALID_SETTINGS', `Invalid legacy settings property: ${key}.`);};
function object(value: unknown, key: string): Record<string, any> {
  if (!value || typeof value !== 'object' || Array.isArray(value) || ![null, Object.prototype].includes(Object.getPrototypeOf(value))) invalid(key);
  return value as Record<string, any>;
}
function unsupported(options: string[]): never {
  throw new PackagerError('UNSUPPORTED_LEGACY_OPTION', `Legacy settings require unsupported options: ${options.join(', ')}. Current settings have been preserved.`, {options});
}

export function isLegacySettings(value: Record<string, unknown>): boolean {
  const defaults = legacyDefaults();
  return Object.keys(value).some(key => Object.hasOwn(defaults, key));
}

/** Migrate only options whose behavior is represented by the current configuration. */
export function migrateLegacySettings(raw: unknown, policy: LegacySettingsPolicy = {}): PackagerSettings {
  const input = object(raw, 'root');
  const source = object(policy.normalize ? policy.normalize(structuredClone(input)) : input, 'root');
  const defaults = legacyDefaults(), unknown: string[] = [];
  for (const key of Object.keys(source)) if (!Object.hasOwn(defaults, key)) unknown.push(key);
  for (const name of ['app', 'compiler', 'loadingScreen'] as const) if (source[name] !== undefined) {
    const child = object(source[name], name);
    for (const key of Object.keys(child)) if (!Object.hasOwn(defaults[name], key)) unknown.push(name + '.' + key);
  }
  if (unknown.length) unsupported(unknown);
  const value: Record<string, any> = {...defaults, ...source, app: {...defaults.app, ...source.app},
    compiler: {...defaults.compiler, ...source.compiler}, loadingScreen: {...defaults.loadingScreen, ...source.loadingScreen}};
  const pending: string[] = [];
  for (const [key, expected] of Object.entries({miscLimits: true,
    preserveOriginalVM: false,
    bakeExtensions: !!policy.extensionsBaked})) {
    if (value[key] !== expected) pending.push(key);
  }
  const controls = validateVirtualLayout(value.virtualControlConfig);
  const loadingScreen = validateLoadingScreen(value.loadingScreen);
  if (pending.length) unsupported(pending);
  // These numeric modifiers have no effect while their transform is disabled.
  for (const key of ['audioSampleRate', 'costumeBakeScale']) if (typeof value[key] !== 'number' || !Number.isFinite(value[key]) || value[key] <= 0) invalid(key);
  const player = validatePlayerOptions({title: value.app.windowTitle, width: value.stageWidth, height: value.stageHeight,
    framerate: value.framerate, turbo: value.turbo, interpolation: value.interpolation, highQualityPen: value.highQualityPen,
    compiler: value.compiler.enabled, warpTimer: value.compiler.warpTimer, fencing: value.fencing, packagedRuntime: value.packagedRuntime, playerStageCompatibility: value.playerStageCompatibility, maxTextureDimension: value.maxTextureDimension,
    maxClones: value.maxClones === 9999999999 ? 'unlimited' : value.maxClones, autoplay: value.autoplay, showPauseButton: value.showPauseButton, closeWhenStopped: value.closeWhenStopped, resizeMode: value.resizeMode});
  const desktop = validateElectronSettings({packageName: value.app.packageName, version: value.app.version, windowMode: value.app.windowMode,
    windowControls: value.app.windowControls, escapeBehavior: value.app.escapeBehavior});
  const result: PackagerSettings = {player, target: value.target, desktop, loadingScreen};
  const costumes = validateCostumeSettings({bake: value.bakeCostumes, scale: value.costumeBakeScale, preload: value.preloadCostumes});
  if (costumes.bake || costumes.scale !== 2 || costumes.preload) result.costumes = costumes;
  if (controls.length) result.virtualControls = {source: 'custom', visibility: 'touch', controls};
  const audio = validateAudioSettings({enabled: value.bakeAudio, sampleRate: value.audioSampleRate});
  if (audio.enabled || audio.sampleRate !== 48000) result.audio = audio;
  if (value.app.icon !== null) {
    const blob = object(value.app.icon, 'app.icon');
    if (Object.keys(blob).some(key => !['__isBlob', 'type', 'name', 'data'].includes(key)) || blob.__isBlob !== true ||
      !['image/png', 'image/x-icon', 'image/vnd.microsoft.icon'].includes(blob.type) || typeof blob.name !== 'string' || blob.name.length > 160 || /[\x00-\x1f]/.test(blob.name)) invalid('app.icon');
    const encoded = blob.data;
    if (typeof encoded !== 'string' || encoded.length > 5592408 || encoded.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(encoded)) invalid('app.icon.data');
    let bytes: Uint8Array;
    try {bytes = Uint8Array.from(atob(encoded), value => value.charCodeAt(0));} catch {invalid('app.icon.data');}
    if (base64(bytes!) !== encoded) invalid('app.icon.data');
    const icon = validateApplicationIcon(bytes!);
    if ((blob.type === 'image/png') !== (icon.mediaType === 'image/png')) invalid('app.icon.type');
    result.icon = {...icon, name: blob.name};
  }
  return result;
}
