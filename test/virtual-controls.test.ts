import {EventEmitter} from 'node:events';
import {expect, it, vi} from 'vitest';
import {unzipSync} from 'fflate';
import {createPackager, createLegacyAPI, defaultPlayerOptions, defaultVirtualControls, parsePackagerSettings, serializePackagerSettings, sha256,
  validateVirtualLayout, validateVirtualControls, virtualKey, projectHasVirtualControls, type RuntimeBundle} from '../packages/core/src';
import {ControlInput} from '../packages/player/src/control-input';
import {observeVirtualControls} from '../packages/gandi-runtime/src/virtual-controls';

const raw = [{value: 'joystick-left', x: 80, y: 80, r: 50, slot: 'left'}, {value: 'space', x: 80, y: 80, r: 26, slot: 'right'}];
const controls = validateVirtualLayout(raw);
const custom = {source: 'custom' as const, visibility: 'always' as const, controls};

it('validates and normalizes published layouts without an extension ID, including every dormant scene', () => {
  expect(validateVirtualLayout([{value:'a',x:20,y:30}])).toEqual([{value:'a',x:20,y:30,r:26,slot:'left'}]);
  expect(validateVirtualLayout([
    {value:'space',label:'空格',x:250,y:52,r:22,minR:22,maxR:35,slot:'right'},
    {value:'enter',label:'回车',x:60,y:60,r:35,minR:22,maxR:35,slot:'right'},
    {value:'joystick-left',label:'左摇杆',x:102,y:102,r:64,minR:44,maxR:64,slot:'left'}
  ])).toEqual([
    {value:'space',x:250,y:52,r:22,slot:'right'},
    {value:'enter',x:60,y:60,r:35,slot:'right'},
    {value:'joystick-left',x:102,y:102,r:64,slot:'left'}
  ]);
  expect(virtualKey('space')).toBe(' '); expect(virtualKey('enter')).toBe('Enter'); expect(virtualKey('up arrow')).toBe('ArrowUp');
  for (const key of ['__proto__','constructor','toString','A','<script>']) expect(virtualKey(key)).toBeUndefined();
  const project = {targets: [], scenes: [{gandi: {configs: {virtualControl: {configData: raw}}}}]};
  expect(projectHasVirtualControls(project)).toBe(true);
  expect(projectHasVirtualControls({gandi:{configs:{virtualControl:{configData:[]}}}})).toBe(false);
  expect(projectHasVirtualControls({gandi:{configs:{virtualControl:{configData:null}}}})).toBe(false);
  expect(projectHasVirtualControls({gandi:{configs:{virtualControl:{configData:[{value:'space',label:'空格',minR:22,maxR:35,x:250,y:52,r:22,slot:'right',image:'https://example.invalid/btn.png'}]}}}})).toBe(true);
  expect(validateVirtualControls()).toEqual(defaultVirtualControls);
});
it.each([
  null, {}, Array(65).fill(raw[0]), [{...raw[0], x:Infinity}], [{...raw[0], y:-1}], [{...raw[0],r:0}],
  [{...raw[0],slot:'top'}], [{...raw[0],value:'constructor'}], [{...raw[0],action:'eval'}], [raw[0],raw[0]],
  [{...raw[1],label:123}], [{...raw[1],minR:-1}], [{...raw[1],maxR:999}],
  [{...raw[1],image:'https://example.invalid/tracking.png'}], [{...raw[1],image:'data:image/svg+xml,<svg/>'}],
  [{...raw[1],image:'data:image/png;base64,AAAA'}]
])('rejects malformed, excessive or executable layout data (%#)', input => {
  expect(() => validateVirtualLayout(input)).toThrow();
});
it('does not accept a dormant custom payload in project/off modes or silently mutate caller data', () => {
  expect(() => validateVirtualControls({...custom,source:'off'})).toThrow();
  const source = structuredClone(custom), result = validateVirtualControls(source); result.controls[0].x = 1;
  expect(source.controls[0].x).toBe(80);
});
it('shares key ownership between two touches and a physical keyboard, with repeat and shift-independent release', () => {
  const send=vi.fn(), input=new ControlInput(send);
  input.key('keyboard:KeyA','A',true,65); input.press(1,'a'); input.press(2,'a');
  input.release(1); expect(send.mock.calls.some(call=>call[1].isDown===false)).toBe(false);
  input.repeat(); expect(send).toHaveBeenLastCalledWith('keyboard',{key:'a',isDown:true});
  input.release(2); expect(send.mock.calls.some(call=>call[1].isDown===false)).toBe(false);
  input.key('keyboard:KeyA','a',false,65); expect(send).toHaveBeenLastCalledWith('keyboard',{key:'a',isDown:false});
  input.key('keyboard:Digit1','!',true); input.key('keyboard:Digit1','1',false);
  expect(send).toHaveBeenLastCalledWith('keyboard',{key:'!',isDown:false});
});
it('reports both analog sticks through native Gandi IO with bounded distance and Scratch directions', () => {
  const send=vi.fn(), input=new ControlInput(send);
  expect(input.beginJoystick(1,'joystick-left')).toBe(true); expect(input.beginJoystick(2,'joystick-left')).toBe(false);
  expect(input.beginJoystick(2,'joystick-right')).toBe(true);
  input.move(1,50,0,50); expect(send).toHaveBeenLastCalledWith('joystick',{id:'joystick-left',direction:90,distance:100});
  input.move(2,0,-25,50); expect(send).toHaveBeenLastCalledWith('joystick',{id:'joystick-right',direction:0,distance:50});
  input.move(1,-100,0,50); expect(send).toHaveBeenLastCalledWith('joystick',{id:'joystick-left',direction:-90,distance:100});
  input.move(2,0,50,50); expect(send).toHaveBeenLastCalledWith('joystick',{id:'joystick-right',direction:180,distance:100});
  input.release(1); expect(send).toHaveBeenLastCalledWith('joystick',{id:'joystick-left',direction:0,distance:0});
});
it('clears pointer state synchronously for login, blur, hiding and disposal so repeats or late moves cannot restore input', () => {
  const send=vi.fn(), input=new ControlInput(send);
  input.press(1,' '); input.key('keyboard:ArrowUp','ArrowUp',true); input.beginJoystick(2,'joystick-left'); input.move(2,20,0,50);
  send.mockClear(); input.releaseAll();
  expect(send.mock.calls).toEqual(expect.arrayContaining([
    ['keyboard',{key:' ',isDown:false}], ['keyboard',{key:'ArrowUp',isDown:false}],
    ['joystick',{id:'joystick-left',direction:0,distance:0}], ['mouse',{isDown:false}]
  ]));
  send.mockClear(); input.repeat(); input.move(2,50,0,50); input.release(1); input.key('keyboard:ArrowUp','ArrowUp',false);
  expect(send).not.toHaveBeenCalled();
});
it('follows original VM layout/visibility events and releases subscriptions without changing the saved layout', () => {
  const vm=Object.assign(new EventEmitter(),{runtime:{gandi:{configs:{virtualControl:{configData:raw}}}}}), receive=vi.fn();
  const dispose=observeVirtualControls(vm,undefined,receive);
  expect(receive).toHaveBeenLastCalledWith({visible:true,controls});
  receive.mockClear(); vm.emit('GANDI_CONFIGS_UPDATE'); expect(receive).not.toHaveBeenCalled();
  vm.emit('MOBILE_BUTTONS_VISIBLE_CHANGED',false); expect(receive.mock.lastCall![0].visible).toBe(false);
  vm.runtime.gandi.configs.virtualControl.configData=[raw[1]]; vm.emit('GANDI_CONFIGS_UPDATE');
  expect(receive.mock.lastCall![0].controls).toEqual([controls[1]]);
  vm.emit('MOBILE_BUTTONS_VISIBLE_CHANGED',true); expect(receive.mock.lastCall![0].visible).toBe(true);
  dispose(); expect(vm.eventNames()).toEqual([]);
  const override=observeVirtualControls(vm,custom,receive); vm.emit('PROJECT_LOADED');
  expect(receive.mock.lastCall![0].controls).toEqual(controls); override();
  const off=observeVirtualControls(vm,{...defaultVirtualControls,source:'off'},receive); expect(receive.mock.lastCall![0]).toEqual({controls:[],visible:false}); off();
});
it('normalizes editor metadata and strips remote image URLs in project runtime updates', () => {
  const vm=Object.assign(new EventEmitter(),{runtime:{gandi:{configs:{virtualControl:{configData:[
    {value:'space',label:'空格',minR:22,maxR:35,x:250,y:52,r:22,slot:'right',image:'https://example.invalid/icon.png'}
  ]}}}}}), receive=vi.fn();
  const dispose=observeVirtualControls(vm,undefined,receive);
  expect(receive).toHaveBeenLastCalledWith({visible:true,controls:[{value:'space',x:250,y:52,r:22,slot:'right'}]});
  dispose();
});
it('surfaces malformed runtime updates rather than accepting scripts or leaving stale controls active', () => {
  const vm=Object.assign(new EventEmitter(),{runtime:{gandi:{configs:{virtualControl:{configData:[{...raw[0],value:'<script>'}]}}}}}), receive=vi.fn();
  const dispose=observeVirtualControls(vm,undefined,receive);
  expect(receive.mock.lastCall![0]).toMatchObject({visible:false,controls:[],error:expect.any(String)}); dispose();
});
it('round-trips new settings and migrates explicit old layouts, preserving auto fallback for an empty old layout', () => {
  const settings={player:{...defaultPlayerOptions},target:'html',desktop:{},virtualControls:custom};
  expect(parsePackagerSettings(serializePackagerSettings(settings)).virtualControls).toEqual(custom);
  const old=createLegacyAPI({runtimes:[]}).Packager.DEFAULT_OPTIONS(); old.bakeExtensions=false; old.bakeAudio=false; old.virtualControlConfig=raw;
  expect(parsePackagerSettings(JSON.stringify(old)).virtualControls).toEqual({...custom,visibility:'touch'});
  old.virtualControlConfig=[]; expect(parsePackagerSettings(JSON.stringify(old)).virtualControls).toBeUndefined();
});
it('embeds explicit settings in all three real web outputs, preserves project data and rejects an old runtime with a nonempty layout', async () => {
  const data=new TextEncoder().encode('Authored virtual input runtime fixture'),runtime:RuntimeBundle={manifest:{schemaVersion:1,id:'gandi3',version:'fixture',entry:'runtime.js',
    capabilities:['execution-options','virtual-controls','packaged-runtime'],distribution:'verified',notices:'Authored fixture',files:[{path:'runtime.js',sha256:await sha256(data)}]},files:[{path:'runtime.js',data}]};
  const api=createPackager({runtimes:[{id:'gandi3',load:async()=>runtime}]}), project=await api.inspect(new TextEncoder().encode(JSON.stringify({targets:[],gandi:{configs:{virtualControl:{configData:raw}}}})));
  const prepared=await api.prepare(project,{virtualControls:custom}); expect(prepared.project.json).toEqual(project.json);
  for(const target of ['html','zip','zip-one-asset']) {
    const output=await api.export(prepared,target),html=target==='html'?new TextDecoder().decode(output.data):new TextDecoder().decode(unzipSync(output.data)['index.html']);
    expect(html).toContain('virtualControls'); expect(html).toContain('joystick-left');
  }
  runtime.manifest.capabilities=[];
  await expect(api.prepare(project,{player:{fencing:false}})).rejects.toThrowError(expect.objectContaining({code:'RUNTIME_CAPABILITY'}));
  await expect(api.prepare(project,{player:{fencing:false},virtualControls:{...defaultVirtualControls,source:'off'}})).resolves.toBeDefined();
  const old=createLegacyAPI({runtimes:[{id:'gandi3',load:async()=>runtime}]}), packager=new old.Packager();
  packager.options.bakeAudio=false; packager.options.bakeExtensions=false; packager.options.virtualControlConfig=raw;
  packager.project=await old.loadProject(project.original);
  runtime.manifest.capabilities=['execution-options','virtual-controls','packaged-runtime'];
  await expect(packager.package()).resolves.toBeDefined();
});
