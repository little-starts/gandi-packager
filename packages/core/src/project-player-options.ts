import {defaultPlayerOptions} from './player-options';
import type {PlayerOptions} from './types';

/** Read only settings explicitly serialized by the VM; packaging controls keep their defaults. */
export function projectPlayerOptions(json: Record<string, any> | null, title: string): PlayerOptions {
  const options = {...defaultPlayerOptions, title};
  const compiled = json?.gandiCompiledProgram;
  if (compiled) {
    options.compiler = true;
    options.warpTimer = compiled.compilerOptions?.warpTimer === true;
  }
  const stage = json?.gandi?.stage;
  const width = Number(stage?.width), height = Number(stage?.height);
  if (Number.isInteger(width) && width >= 1 && width <= 4096 && Number.isInteger(height) && height >= 1 && height <= 4096) {
    options.width = width; options.height = height;
  }
  return options;
}
