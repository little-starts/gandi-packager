import {describe,expect,it} from 'vitest';
import {alignStageToDevicePixels,defaultPlayerOptions,stageGeometry,resizeModes,validatePlayerOptions} from '../packages/core/src';

it.each([
  ['preserve-ratio',800,600,480,360],['stretch',1000,600,480,360],
  ['dynamic-resize',1000,600,1000,600],['dynamic-fit-width',1000,600,480,288],
  ['dynamic-fit-height',1000,600,600,360]
] as const)('keeps viewport and logical stage distinct for %s',(resizeMode,width,height,stageWidth,stageHeight)=>{
  expect(stageGeometry({...defaultPlayerOptions,resizeMode},{width:1000,height:600})).toEqual({width,height,stageWidth,stageHeight});
});
it('uses the configured dimension on every resize without accumulating rounding or orientation changes',()=>{
  const options={...defaultPlayerOptions,resizeMode:'dynamic-fit-height' as const};
  expect(stageGeometry(options,{width:333,height:901}).stageWidth).toBe(133);
  expect(stageGeometry(options,{width:901,height:333}).stageWidth).toBe(974);
  expect(stageGeometry(options,{width:0,height:0})).toEqual({width:1,height:1,stageWidth:360,stageHeight:360});
  expect(stageGeometry(options,{width:NaN,height:Infinity})).toEqual({width:480,height:360,stageWidth:480,stageHeight:360});
});
it.each(resizeModes)('validates the supported mode %s and both stop policies',resizeMode=>{
  for(const closeWhenStopped of [true,false])expect(validatePlayerOptions({resizeMode,closeWhenStopped})).toMatchObject({resizeMode,closeWhenStopped});
});

describe('alignStageToDevicePixels',()=>{
  const viewport=(width:number,height:number)=>({width,height});
  it('uses whole physical pixels of the reduced ratio and centres on a pixel boundary',()=>{
    const stage={width:480,height:360}, fit=stageGeometry({...defaultPlayerOptions,resizeMode:'preserve-ratio'},viewport(1001,701));
    for(const dpr of [1,1.25,1.5,2,2.625]){
      const value=alignStageToDevicePixels(stage,fit,viewport(1001,701),dpr);
      expect(value.width*dpr).toBeCloseTo(Math.round(value.width*dpr),9);
      expect(value.height*dpr).toBeCloseTo(Math.round(value.height*dpr),9);
      expect(value.width/value.height).toBeCloseTo(4/3,12);
      expect(value.width).toBeLessThanOrEqual(fit.width+1e-9);
      expect(value.height).toBeLessThanOrEqual(fit.height+1e-9);
      const left=(1001-value.width)/2+value.offsetX, top=(701-value.height)/2+value.offsetY;
      expect(left*dpr).toBeCloseTo(Math.round(left*dpr),9);
      expect(top*dpr).toBeCloseTo(Math.round(top*dpr),9);
    }
  });
  it('keeps exact fits unchanged and falls back for tiny or non-integer stages',()=>{
    expect(alignStageToDevicePixels({width:480,height:360},{width:960,height:720},viewport(960,720),1)).toEqual({width:960,height:720,offsetX:0,offsetY:0});
    expect(alignStageToDevicePixels({width:480,height:360},{width:2,height:1.5},viewport(2,1.5),1)).toMatchObject({width:2,height:1.5});
    expect(alignStageToDevicePixels({width:480.5,height:360},{width:961,height:720},viewport(961,720),1)).toMatchObject({width:961,height:720});
    expect(alignStageToDevicePixels({width:640,height:360},{width:640,height:360},viewport(640,360),Number.NaN)).toMatchObject({width:640,height:360});
  });
});
