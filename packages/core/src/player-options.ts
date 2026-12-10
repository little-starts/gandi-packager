import {PackagerError} from './errors';
import type {PlayerOptions} from './types';
import {resizeModes} from './stage-geometry';

export const defaultPlayerOptions: PlayerOptions = {
  title: 'My project', width: 480, height: 360, autoplay: false, showControls: true, showPauseButton: true, closeWhenStopped: false, framerate: 30,
  turbo: false, interpolation: false, highQualityPen: false, packagedRuntime: false, playerStageCompatibility: false, maxTextureDimension: 2048, compiler: false,
  warpTimer: false, fencing: false, maxClones: 300, resizeMode: 'preserve-ratio'
};

/** Normalize to a JSON-safe configuration before embedding it in any output. */
export function validatePlayerOptions(input: Partial<PlayerOptions> = {}): PlayerOptions {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new PackagerError('INVALID_OPTION', 'Invalid player options.');
  const value = {...defaultPlayerOptions, ...input};
  const fail = (key: string): never => {throw new PackagerError('INVALID_OPTION', `Invalid player ${key}.`);};
  if (typeof value.title !== 'string') fail('title');
  for (const key of ['width', 'height'] as const) {
    if (!Number.isInteger(value[key]) || value[key] < 1 || value[key] > 4096) fail(key);
  }
  if (!Number.isFinite(value.framerate) || value.framerate < 0 || value.framerate > 240) fail('framerate');
  if (!Number.isSafeInteger(value.maxTextureDimension) || value.maxTextureDimension < 256 || value.maxTextureDimension > 16384) fail('maxTextureDimension');
  for (const key of ['autoplay', 'showControls', 'showPauseButton', 'closeWhenStopped', 'turbo', 'interpolation', 'highQualityPen', 'packagedRuntime', 'playerStageCompatibility', 'compiler', 'warpTimer', 'fencing'] as const) {
    if (typeof value[key] !== 'boolean') fail(key);
  }
  if (!resizeModes.includes(value.resizeMode)) fail('resizeMode');
  if (value.maxClones === Infinity) value.maxClones = 'unlimited';
  if (value.maxClones !== 'unlimited' && (!Number.isSafeInteger(value.maxClones) || value.maxClones < 0)) fail('maxClones');
  return value;
}
