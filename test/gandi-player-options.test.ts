import {expect,it,vi} from 'vitest';
import {defaultPlayerOptions} from '../packages/core/src';
import {applyPlayerOptions} from '../packages/gandi-runtime/src/player-options';

it('applies exported options with pinned Gandi setters and maps unlimited clones only inside the VM',()=>{
  const vm={setStageSize:vi.fn(),setFramerate:vi.fn(),setTurboMode:vi.fn(),setInterpolation:vi.fn(),setRuntimeOptions:vi.fn(),setCompilerOptions:vi.fn()};
  const renderer={setUseHighQualityRender:vi.fn(),packagerTextureDimension:0,maxTextureSize:4096};
  const options={...defaultPlayerOptions,width:640,framerate:0,compiler:true,warpTimer:true,fencing:true,maxClones:'unlimited' as const,highQualityPen:true,maxTextureDimension:8192};
  applyPlayerOptions(vm,renderer,options);
  expect(vm.setStageSize).toHaveBeenCalledWith(640,360);
  expect(vm.setFramerate).toHaveBeenCalledWith(0);
  expect(vm.setRuntimeOptions).toHaveBeenCalledWith({fencing:true,maxClones:Infinity});
  expect(vm.setCompilerOptions).toHaveBeenCalledWith({enabled:true,warpTimer:true});
  expect(renderer.setUseHighQualityRender).toHaveBeenCalledWith(true);
  expect(renderer.packagerTextureDimension).toBe(8192); expect(renderer.maxTextureSize).toBe(4096);
  expect(options.maxClones).toBe('unlimited');
});
