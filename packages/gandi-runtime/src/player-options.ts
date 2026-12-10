import {stageGeometry} from '@gandi-packager/core/runtime-helpers';
import {validatePlayerOptions} from '@gandi-packager/core/runtime-helpers';
import type {PlayerOptions} from '@gandi-packager/core/runtime-helpers';

/** Use the pinned VM's public setters; retain its scene and other runtime options. */
export function applyPlayerOptions(vm:any,renderer:any,input:Partial<PlayerOptions>,viewport?:{width:number;height:number}):void {
  const options=validatePlayerOptions(input);
  const size=stageGeometry(options,viewport || options);
  vm.setStageSize(size.stageWidth,size.stageHeight);
  vm.setFramerate(options.framerate);
  vm.setTurboMode(options.turbo);
  vm.setInterpolation(options.interpolation);
  vm.setRuntimeOptions({fencing:options.fencing,maxClones:options.maxClones==='unlimited'?Infinity:options.maxClones});
  vm.setCompilerOptions({enabled:options.compiler,warpTimer:options.warpTimer});
  renderer.setUseHighQualityRender(options.highQualityPen);
  renderer.packagerTextureDimension=options.maxTextureDimension;
}
