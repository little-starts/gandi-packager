import {
  maximumSettingsBytes, PackagerError, parsePackagerSettings, serializePackagerSettings,
  type AssetReference, type ElectronTargetOptions, type ExportTarget, type InspectedProject, type PackagerPlugin,
  type PackagerSettings, type SettingsConstraints
} from '@gandi-packager/core';
import type {ReactNode} from 'react';

/** Trusted shell hooks. Settings files can supply data, never hooks or executable code. */
export interface AuthoringExtension {
  createState(): unknown;
  readSettings(text: string, constraints: SettingsConstraints): {settings: PackagerSettings; state: unknown};
  writeSettings(settings: PackagerSettings, state: unknown, constraints: SettingsConstraints): string;
  projectImported?(data: unknown, previous: unknown): unknown;
  plugins?(state: unknown): PackagerPlugin[];
  /** Trusted fetch for assets an imported archive references but omits; result bytes are verified by the core. */
  resolveAsset?(reference: AssetReference, signal?: AbortSignal): Promise<Uint8Array>;
  createDesktopTarget?(options: ElectronTargetOptions, state: unknown): ExportTarget;
  renderOptions?(context: {locale: 'zh' | 'en'; disabled: boolean; project: InspectedProject; state: unknown; onChange(state: unknown): void}): ReactNode;
}

function bounded(text: string): string {
  if (typeof text !== 'string' || text.length > maximumSettingsBytes || new TextEncoder().encode(text).length > maximumSettingsBytes) {
    throw new PackagerError('INVALID_SETTINGS', 'Settings file exceeds 6 MiB.');
  }
  return text;
}

export function readAuthoringSettings(text: string, constraints: SettingsConstraints, extension?: AuthoringExtension) {
  bounded(text);
  if (!extension) return {settings: parsePackagerSettings(text, constraints), state: undefined};
  const result = extension.readSettings(text, constraints);
  // The shell owns its data schema; shared settings still use the ordinary validator.
  const settings = parsePackagerSettings(serializePackagerSettings(result.settings, constraints), constraints);
  return {settings, state: result.state};
}

export function writeAuthoringSettings(settings: PackagerSettings, state: unknown, constraints: SettingsConstraints, extension?: AuthoringExtension): string {
  const text = serializePackagerSettings(settings, constraints);
  return extension ? bounded(extension.writeSettings(parsePackagerSettings(text, constraints), state, constraints)) : text;
}
