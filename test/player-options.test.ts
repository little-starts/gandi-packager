import {expect,it} from 'vitest';
import {createPackager,defaultPlayerOptions,inspect,sha256,validatePlayerOptions,type RuntimeBundle} from '../packages/core/src/index';
import {unzipSync} from 'fflate';

it.each([
  {autoplay:'false'},{compiler:1},{warpTimer:null},{fencing:'true'},{showControls:'false'},{showPauseButton:'false'},{closeWhenStopped:'true'},
  {width:480.5},{height:0},{framerate:-1},{framerate:Infinity},
  {maxClones:-1},{maxClones:1.5},{maxClones:NaN},{maxClones:'Infinity'},
  {resizeMode:'cover'},{title:42}, {maxTextureDimension:0}, {maxTextureDimension:255},
  {maxTextureDimension:16385}, {maxTextureDimension:1024.5}, {maxTextureDimension:'2048'}, {maxTextureDimension:Infinity}
])('rejects invalid player values before they reach an exported document: %j',input=>{
  expect(()=>validatePlayerOptions(input as any)).toThrowError(expect.objectContaining({code:'INVALID_OPTION'}));
});

it('normalizes unlimited clones to JSON-safe data and preserves explicit false and zero',()=>{
  expect(validatePlayerOptions({maxClones:Infinity,framerate:0,compiler:false})).toMatchObject({maxClones:'unlimited',framerate:0,compiler:false});
  expect(validatePlayerOptions({maxClones:0})).toMatchObject({maxClones:0});
  expect(defaultPlayerOptions.maxClones).toBe(300);
  expect(defaultPlayerOptions.fencing).toBe(false);
});

it('refuses dynamic sizes and automatic close with a runtime that lacks the lifecycle contract',async()=>{
  const data=new TextEncoder().encode('/* Authored */');
  const runtime:RuntimeBundle={manifest:{schemaVersion:1,id:'gandi3',version:'test',entry:'runtime.js',capabilities:[],files:[{path:'runtime.js',sha256:await sha256(data)}],notices:'Authored',distribution:'verified'},files:[{path:'runtime.js',data}]};
  const engine=createPackager({runtimes:[{id:'gandi3',load:async()=>runtime}]}),project=await inspect(new TextEncoder().encode('{"targets":[]}'));
  for(const player of [{resizeMode:'dynamic-resize' as const},{closeWhenStopped:true},{maxTextureDimension:4096}])await expect(engine.prepare(project,{player})).rejects.toMatchObject({code:'RUNTIME_CAPABILITY'});
});

it('carries execution options unchanged through every web output and enforces runtime constraints',async()=>{
  const data=new TextEncoder().encode('/* Authored option test runtime */');
  const runtime:RuntimeBundle={manifest:{schemaVersion:1,id:'gandi3',version:'test',entry:'runtime.js',capabilities:['execution-options','costume-texture-limit'],files:[{path:'runtime.js',sha256:await sha256(data)}],notices:'Authored',distribution:'verified'},files:[{path:'runtime.js',data}]};
  const engine=createPackager({runtimes:[{id:'gandi3',load:async()=>runtime}]}),project=await inspect(new TextEncoder().encode('{"targets":[]}'));
  const prepared=await engine.prepare(project,{player:{maxClones:Infinity,framerate:0,warpTimer:true,fencing:true,compiler:true,resizeMode:'stretch',showControls:false,showPauseButton:false,maxTextureDimension:8192}});
  for(const target of ['html','zip','zip-one-asset']){
    const output=await engine.export(prepared,target);
    const document=new TextDecoder().decode(target==='html'?output.data:unzipSync(output.data)['index.html']);
    const host=JSON.parse(document.match(/<script id="block-host-config" type="application\/json">(.*?)<\/script>/s)![1]);
    const guest=JSON.parse(host.gameDocument.match(/<script id="gandi-packager-config" type="application\/json">(.*?)<\/script>/s)![1]);
    expect(guest.player).toEqual(prepared.options);
    expect(host.resizeMode).toBe('stretch');
    expect(host.showPauseButton).toBe(false);
    expect(host.showControls).toBe(false);
  }
  runtime.manifest.playerOptions={fencing:[false],maxClones:[300],warpTimer:[false]};
  await expect(engine.prepare(project,{player:{fencing:true}})).rejects.toMatchObject({code:'UNSUPPORTED_OPTION'});
  delete runtime.manifest.playerOptions;runtime.manifest.capabilities=[];
  for(const player of [{fencing:true},{warpTimer:true},{maxClones:0},{maxClones:'unlimited' as const}]){
    await expect(engine.prepare(project,{player})).rejects.toMatchObject({code:'UNSUPPORTED_OPTION'});
  }
});
