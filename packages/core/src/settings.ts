import {PackagerError} from './errors';
import {base64, utf8} from './bytes';
import {validatePlayerOptions, defaultPlayerOptions} from './player-options';
import {validateElectronSettings, type ElectronSettings} from './desktop/electron';
import {electronDistributions} from './desktop/distributions';
import {wkwebviewTargetId} from './desktop/wkwebview';
import {validateAndroidSettings, type AndroidSettings} from './desktop/native';
import {validateIOSSettings, type IOSSettings} from './desktop/ios';
import {validatePresentation, type Presentation} from './presentation';
import {validateApplicationIcon, type ApplicationIcon} from './application-icon';
import type {PlayerOptions, PlayerOptionConstraints} from './types';
import {validateLoadingScreen, type LoadingScreenSettings} from './loading-screen';
import {validateAudioSettings, type AudioSettings} from './audio-settings';
import {validateCostumeSettings, type CostumeSettings} from './costume-settings';
import {validateVirtualControls, type VirtualControlsSettings} from './virtual-controls';
import {isLegacySettings, migrateLegacySettings, type LegacySettingsPolicy} from './legacy-settings';

export type {LegacySettingsPolicy} from './legacy-settings';

export const maximumSettingsBytes = 6 * 1024 * 1024;
export interface PackagerSettings {
  loadingScreen?: LoadingScreenSettings;
  costumes?: CostumeSettings;
  virtualControls?: VirtualControlsSettings;
  audio?: AudioSettings;
  precompile?: boolean;
  player: PlayerOptions;
  target: string;
  desktop: ElectronSettings;
  tauriIdentifier?: string;
  android?: AndroidSettings;
  ios?: IOSSettings;
  presentation?: Presentation;
  icon?: ApplicationIcon & {name: string};
}
export interface SettingsConstraints {
  /** Trusted application's installed target IDs, never supplied by the file. */
  targets?: readonly string[];
  player?: PlayerOptionConstraints;
  /** False when the installed runtime has no authoring compiler. */
  precompile?: boolean;
  legacy?: LegacySettingsPolicy;
}
const fail = (message: string): never => {throw new PackagerError('INVALID_SETTINGS', message);};
function object(value: unknown): Record<string, any> {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(value))) fail('Settings must contain plain objects.');
  return value as Record<string, any>;
}
function keys(value: Record<string, any>, allowed: readonly string[]) {
  for (const key of Object.keys(value)) if (!allowed.includes(key)) fail(`Unsupported settings property: ${key}.`);
}
function normalize(value: unknown, constraints: SettingsConstraints): PackagerSettings {
  const input = object(value);
  keys(input, ['player', 'target', 'desktop', 'tauriIdentifier', 'android', 'ios', 'presentation', 'icon', 'audio', 'virtualControls', 'costumes', 'loadingScreen', 'precompile']);
  const playerInput = object(input.player);
  keys(playerInput, Object.keys(defaultPlayerOptions));
  if (typeof playerInput.title !== 'string' || playerInput.title.length > 4096) fail('Settings title must be at most 4096 characters.');
  const player = validatePlayerOptions(playerInput);
  for (const [key, allowed] of Object.entries(constraints.player || {})) {
    if (!Array.isArray(allowed) || !(allowed as unknown[]).includes(player[key as keyof PlayerOptions])) {
      throw new PackagerError('UNSUPPORTED_OPTION', `Installed runtime does not support player ${key}=${player[key as keyof PlayerOptions]}.`);
    }
  }
  const targets = constraints.targets || ['html', 'zip', 'zip-one-asset', wkwebviewTargetId, ...electronDistributions.map(item => item.id)];
  if (typeof input.target !== 'string' || !targets.includes(input.target)) fail('Settings request an unavailable export format.');
  const desktop = validateElectronSettings(object(input.desktop));
  const result: PackagerSettings = {player, target: input.target, desktop};
  if (input.tauriIdentifier !== undefined) {
    if (typeof input.tauriIdentifier !== 'string' || input.tauriIdentifier.length > 150 || /[\x00-\x1f]/.test(input.tauriIdentifier)) fail('Invalid Tauri application ID.');
    result.tauriIdentifier = input.tauriIdentifier.trim();
  }
  if (input.android !== undefined) result.android = validateAndroidSettings(object(input.android));
  if (input.ios !== undefined) result.ios = validateIOSSettings(object(input.ios));
  if (input.precompile !== undefined) {
    if (typeof input.precompile !== 'boolean') fail('precompile must be a boolean.');
    if (input.precompile && !player.compiler) fail('Precompilation requires the compiler to be enabled.');
    if (input.precompile && constraints.precompile === false) throw new PackagerError('RUNTIME_CAPABILITY', 'The installed runtime does not provide precompilation.');
    result.precompile = input.precompile;
  }
  if (input.loadingScreen !== undefined) result.loadingScreen = validateLoadingScreen(input.loadingScreen);
  if (input.audio !== undefined) result.audio = validateAudioSettings(input.audio);
  if (input.costumes !== undefined) result.costumes = validateCostumeSettings(input.costumes);
  if (input.virtualControls !== undefined) result.virtualControls = validateVirtualControls(input.virtualControls);
  if (input.presentation !== undefined) result.presentation = validatePresentation(input.presentation);
  if (input.icon !== undefined) {
    const icon = object(input.icon);
    keys(icon, ['data', 'mediaType', 'name']);
    if (typeof icon.name !== 'string' || icon.name.length > 160 || /[\x00-\x1f]/.test(icon.name)) fail('Invalid settings icon name.');
    const validated = validateApplicationIcon(icon.data);
    if (icon.mediaType !== validated.mediaType) fail('Settings icon media type does not match its bytes.');
    result.icon = {...validated, name: icon.name};
  }
  return result;
}

/** Export only authoring data. Runtime URLs, providers, sessions and local ZIPs are absent. */
export function serializePackagerSettings(value: PackagerSettings, constraints: SettingsConstraints = {}): string {
  const settings = normalize(value, constraints);
  const document = {format: 'gandi-packager-settings', version: 1, ...settings,
    ...(settings.icon ? {icon: {...settings.icon, data: base64(settings.icon.data)}} : {})};
  const text = JSON.stringify(document, null, 2) + '\n';
  if (utf8.encode(text).length > maximumSettingsBytes) fail('Settings file exceeds 6 MiB.');
  return text;
}

/** Validate the complete file before a caller replaces any current configuration. */
export function parsePackagerSettings(text: string, constraints: SettingsConstraints = {}): PackagerSettings {
  if (typeof text !== 'string' || text.length > maximumSettingsBytes || utf8.encode(text).length > maximumSettingsBytes) fail('Settings file exceeds 6 MiB.');
  let count = 0;
  let document: Record<string, any>;
  try {
    document = object(JSON.parse(text.replace(/^\uFEFF/, ''), (key, value) => {
      if (++count > 8192 || ['__proto__', 'prototype', 'constructor'].includes(key)) fail('Unsupported settings structure.');
      return value;
    }));
  } catch (error) {
    if (error instanceof PackagerError) throw error;
    fail('Settings file is not valid JSON.');
  }
  if (document!.format === undefined && isLegacySettings(document!)) {
    return normalize(migrateLegacySettings(document!, constraints.legacy), constraints);
  }
  keys(document!, ['format', 'version', 'player', 'target', 'desktop', 'tauriIdentifier', 'android', 'ios', 'presentation', 'icon', 'audio', 'virtualControls', 'costumes', 'loadingScreen', 'precompile']);
  if (document!.format !== 'gandi-packager-settings' || document!.version !== 1) fail('Unsupported settings file version.');
  const {format, version, ...settings} = document!;
  if (settings.icon !== undefined) {
    const icon = object(settings.icon), encoded = icon.data;
    if (typeof encoded !== 'string' || encoded.length > 5592408 || encoded.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(encoded)) fail('Invalid settings icon encoding.');
    const bytes = Uint8Array.from(atob(encoded), character => character.charCodeAt(0));
    if (base64(bytes) !== encoded) fail('Invalid settings icon encoding.');
    settings.icon = {...icon, data: bytes};
  }
  return normalize(settings, constraints);
}
