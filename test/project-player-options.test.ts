import {expect,it} from 'vitest';
import {projectPlayerOptions} from '../packages/core/src';

it('imports serialized stage dimensions without mutating the project',()=>{
  const json={gandi:{stage:{width:'640',height:360},input:{actions:[]}}};
  const original=structuredClone(json);
  expect(projectPlayerOptions(json,'Example')).toMatchObject({title:'Example',width:640,height:360});
  expect(json).toEqual(original);
});
it('keeps defaults for absent or invalid dimensions, allowing a subsequent manual override',()=>{
  for(const stage of [undefined,{width:0,height:360},{width:480,height:99999},{width:NaN,height:360},{width:640.5,height:360}]){
    expect(projectPlayerOptions({gandi:{stage}},'Example')).toMatchObject({width:480,height:360});
  }
  const options={...projectPlayerOptions({gandi:{stage:{width:640,height:360}}},'Example'),width:960};
  expect(options.width).toBe(960);
});
