import {PackagerError} from './errors';

export interface AudioSettings {enabled: boolean; sampleRate: number}
export const defaultAudioSettings: AudioSettings = {enabled: false, sampleRate: 48000};

export function validateAudioSettings(input: unknown = defaultAudioSettings): AudioSettings {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new PackagerError('AUDIO_SETTINGS', 'Invalid audio conversion settings.');
  const value = {...defaultAudioSettings, ...input};
  if (Object.keys(value).some(key => !['enabled', 'sampleRate'].includes(key)) || typeof value.enabled !== 'boolean' ||
      !Number.isInteger(value.sampleRate) || value.sampleRate < 8000 || value.sampleRate > 192000) {
    throw new PackagerError('AUDIO_SETTINGS', 'Audio conversion requires a boolean enabled flag and an integer sample rate from 8000 to 192000 Hz.');
  }
  return value;
}
