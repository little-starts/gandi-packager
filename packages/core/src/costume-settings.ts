import {PackagerError} from './errors';

export interface CostumeSettings {bake: boolean; scale: 2 | 4; preload?: boolean}
export const defaultCostumeSettings: CostumeSettings = {bake: false, scale: 2};

export function validateCostumeSettings(input: unknown = defaultCostumeSettings): CostumeSettings {
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(input))) {
    throw new PackagerError('INVALID_COSTUMES', 'Costume settings must be a plain object.');
  }
  const value = input as Record<string, unknown>;
  if (Object.keys(value).some(key => !['bake', 'scale', 'preload'].includes(key)) ||
      typeof value.bake !== 'boolean' || ![2, 4].includes(value.scale as number) ||
      (value.preload !== undefined && typeof value.preload !== 'boolean')) {
    throw new PackagerError('INVALID_COSTUMES', 'Costume settings require boolean switches and a scale of 2 or 4.');
  }
  return {bake: value.bake, scale: value.scale as 2 | 4, ...(value.preload ? {preload: true} : {})};
}
