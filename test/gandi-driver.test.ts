import {afterEach,expect,it,vi} from 'vitest';
import {defaultPlayerOptions,sha256} from '../packages/core/src';
import {createDriver,type GandiDriverOptions,type GandiIntegrationContext} from '../packages/gandi-runtime/src/driver';
import type {PlayerConfiguration} from '../packages/player/src';
import {EventEmitter} from 'node:events';

afterEach(()=>{delete (globalThis as any).__blockPlayer;vi.unstubAllGlobals();});
const configuration:PlayerConfiguration={schemaVersion:1,runtime:{id:'gandi3',version:'fixture'},player:{...defaultPlayerOptions,maxClones:'unlimited',fencing:true},project:{},notices:'Authored fixture'};
function fixture(hooks:GandiDriverOptions={},ready=Promise.resolve()) {
  const runtime=Object.assign(new EventEmitter(),{scenes:{scenes:[] as any[],loadScene:vi.fn(async(_id:string)=>true)},gandi:{} as any,ccwAPI:{} as any,requestRedraw:vi.fn(),stop:vi.fn(),dispose:vi.fn()});
  const vm={runtime,extensionManager:{workerMode:''},attachStorage:vi.fn(),attachRenderer:vi.fn(),attachAudioEngine:vi.fn(),attachV2BitmapAdapter:vi.fn(),setStageSize:vi.fn(),setFramerate:vi.fn(),setTurboMode:vi.fn(),setInterpolation:vi.fn(),setRuntimeOptions:vi.fn(),setCompilerOptions:vi.fn(),start:vi.fn(),stopAll:vi.fn(),greenFlag:vi.fn(),postIOData:vi.fn(),loadProject:vi.fn(async(_bytes:Uint8Array,_formatter?:undefined,_options?:{beforeCommitReceipt():void})=>{})};
  const renderer={setLayerGroupOrdering:vi.fn(),setUseHighQualityRender:vi.fn(),resize:vi.fn(),dispose:vi.fn()};
  const setCCWAPI=vi.fn((api:any)=>{runtime.ccwAPI=api;});
  Object.assign(vm,{setCCWAPI});
  const audio={audioContext:{resume:vi.fn(),suspend:vi.fn(),close:vi.fn()}};
  const storage={AssetType:{} as any,defaultAssetId:{} as any,createAsset:vi.fn((type:any)=>({assetId:type.name})),setDefaultAssetId:vi.fn((type:any,id:string)=>{storage.defaultAssetId[type.name]=id;})};
  const ui={ready,dispose:vi.fn()};
  const driver=createDriver({vm:()=>vm,renderer:()=>renderer,audio:()=>audio,storage:()=>storage,bitmapAdapter:()=>({}),overlays:()=>ui},hooks);
  return {vm,runtime,renderer,audio,storage,ui,create:(config=configuration)=>driver.create({} as HTMLCanvasElement,{} as HTMLElement,config)};
}
const deferred=()=>{let resolve!:()=>void;const promise=new Promise<void>(done=>{resolve=done;});return {promise,resolve};};

it('chooses packaged mode before storage attachment and never reapplies it during project loading', async () => {
  const state=fixture(), convert=vi.fn(); Object.assign(state.vm,{convertToPackagedRuntime:convert});
  const session=state.create({...configuration,player:{...configuration.player,packagedRuntime:true}});
  expect(convert).toHaveBeenCalledOnce();
  expect(convert.mock.invocationCallOrder[0]).toBeLessThan(state.vm.attachStorage.mock.invocationCallOrder[0]);
  await session.load(new Uint8Array([1])); await session.load(new Uint8Array([2]));
  expect(convert).toHaveBeenCalledOnce(); session.dispose();
  const retained=fixture(), kept=vi.fn();Object.assign(retained.vm,{convertToPackagedRuntime:kept});
  retained.create({...configuration,player:{...configuration.player,packagedRuntime:false}}).dispose();
  expect(kept).not.toHaveBeenCalled();
});

it('does not allocate renderer or storage when a requested packaged mode is unavailable', () => {
  const state=fixture();
  expect(()=>state.create({...configuration,player:{...configuration.player,packagedRuntime:true}})).toThrow('packaged media retention');
  expect(state.vm.attachStorage).not.toHaveBeenCalled();expect(state.renderer.setLayerGroupOrdering).not.toHaveBeenCalled();
});

it('applies the latest dynamic viewport before loaded scripts',async()=>{
  vi.stubGlobal('devicePixelRatio',2);
  const state=fixture(),session=state.create({...configuration,player:{...configuration.player,resizeMode:'dynamic-fit-width'}});
  session.resize(1000,600);
  expect(state.vm.setStageSize).toHaveBeenLastCalledWith(480,288);
  state.vm.loadProject.mockImplementation(async(_bytes,_formatter,receipt)=>{
    state.vm.setStageSize(1,1);receipt!.beforeCommitReceipt();
    expect(state.vm.setStageSize).toHaveBeenLastCalledWith(480,288);
  });
  await session.load(new Uint8Array());
  const count=state.vm.setStageSize.mock.calls.length;
  session.resize(0,0);session.resize(NaN,100);expect(state.vm.setStageSize).toHaveBeenCalledTimes(count);
  session.dispose();session.resize(100,100);expect(state.vm.setStageSize).toHaveBeenCalledTimes(count);
});
it('reports actual run completion once, excluding loading, pause, synthetic ready stops and disposal',async()=>{
  const state=fixture(),session=state.create(),stopped=vi.fn(),unsubscribe=session.observeProjectStop!(stopped);
  state.runtime.emit('PROJECT_RUN_START');state.runtime.emit('PROJECT_RUN_STOP');expect(stopped).not.toHaveBeenCalled();
  await session.load(new Uint8Array());session.stop();state.runtime.emit('PROJECT_RUN_STOP');expect(stopped).not.toHaveBeenCalled();
  session.start();session.pause(true);state.runtime.emit('PROJECT_RUN_STOP');expect(stopped).not.toHaveBeenCalled();
  session.pause(false);state.runtime.emit('PROJECT_RUN_START');state.runtime.emit('PROJECT_RUN_STOP');expect(stopped).toHaveBeenCalledOnce();
  state.runtime.emit('PROJECT_RUN_STOP');expect(stopped).toHaveBeenCalledOnce();
  state.runtime.emit('PROJECT_RUN_START');state.runtime.emit('PROJECT_RUN_STOP');expect(stopped).toHaveBeenCalledTimes(2);
  unsubscribe();session.start();state.runtime.emit('PROJECT_RUN_STOP');expect(stopped).toHaveBeenCalledTimes(2);
  session.dispose();expect(state.runtime.listenerCount('PROJECT_RUN_STOP')).toBe(0);
});
it('observes load-event scripts which continue running past readiness without closing on an idle load',async()=>{
  const state=fixture(),session=state.create(),stopped=vi.fn();session.observeProjectStop!(stopped);
  state.vm.loadProject.mockImplementation(async()=>{state.runtime.emit('PROJECT_RUN_START');});
  await session.load(new Uint8Array());expect(stopped).not.toHaveBeenCalled();
  state.runtime.emit('PROJECT_RUN_STOP');expect(stopped).toHaveBeenCalledOnce();session.dispose();
});

it('runs independently with Gandi worker/storage/layers and reapplies options after saved settings',async()=>{
  const state=fixture(),session=state.create();
  expect(state.vm.extensionManager.workerMode).toBe('worker');
  expect(Object.keys(state.storage.AssetType)).toEqual(['Python','Json','JavaScript','Extension','GLSL','File']);
  expect(state.renderer.setLayerGroupOrdering).toHaveBeenCalledWith(['background','video','pen','sprite']);
  state.vm.loadProject.mockImplementation(async()=>{state.vm.setRuntimeOptions({maxClones:1,fencing:false});});
  const bytes=new Uint8Array([1,2,3]);await session.load(bytes);
  expect(state.vm.loadProject).toHaveBeenCalledWith(bytes,undefined,{beforeCommitReceipt:expect.any(Function)});
  expect(state.vm.setRuntimeOptions).toHaveBeenLastCalledWith({maxClones:Infinity,fencing:true});
  expect(state.runtime.requestRedraw).toHaveBeenCalledOnce();
  session.start();session.pause(true);session.pause(true);session.pause(false);
  expect(state.vm.greenFlag).toHaveBeenCalledOnce();expect(state.runtime.stop).toHaveBeenCalledOnce();
  vi.stubGlobal('devicePixelRatio',2);session.resize(100,50);expect(state.renderer.resize).toHaveBeenCalledWith(100,50);
  (state.renderer as any).maxTextureSize=4096;vi.stubGlobal('devicePixelRatio',3);session.resize(2000,1000);
  const [scaledW,scaledH]=state.renderer.resize.mock.calls.at(-1)!;
  expect(scaledW*3).toBeCloseTo(4096,2);
  expect(scaledW/scaledH).toBeCloseTo(2,5);
  session.dispose();session.dispose();expect(state.ui.dispose).toHaveBeenCalledOnce();expect(state.audio.audioContext.close).toHaveBeenCalledOnce();
  expect((globalThis as any).__blockPlayer).toBeUndefined();
});
it('provides trusted hooks with a local project namespace and waits for them in order',async()=>{
  let context!:GandiIntegrationContext;
  const seen:string[]=[],bytes=new Uint8Array([4,5,6]);
  const state=fixture({setup(value){context=value;seen.push('setup');return {
    beforeLoad(input){expect(input).toBe(bytes);seen.push('before');},afterLoad(){seen.push('after');},dispose(){seen.push('dispose');}
  };}});
  const session=state.create();expect(context.projectId()).toBe('packaged');
  state.vm.loadProject.mockImplementation(async()=>{expect(context.projectId()).toBe('packaged:'+await sha256(bytes));seen.push('load');});
  await session.load(bytes);session.dispose();expect(seen).toEqual(['setup','before','load','after','dispose']);
});
it('applies export options before load-time events can compile their first scene threads',async()=>{
  const afterLoad=vi.fn(),state=fixture({setup:()=>({afterLoad})}),session=state.create();
  state.vm.loadProject.mockImplementation(async(_bytes,_formatter,options)=>{
    state.vm.setStageSize(800,600);state.vm.setCompilerOptions({enabled:false});
    state.vm.setRuntimeOptions({maxClones:1,fencing:false});
    options!.beforeCommitReceipt();
    // This models the VM's synchronous event listeners before loadProject resolves.
    expect(state.vm.setStageSize).toHaveBeenLastCalledWith(configuration.player.width,configuration.player.height);
    expect(state.vm.setCompilerOptions).toHaveBeenLastCalledWith({enabled:configuration.player.compiler,warpTimer:configuration.player.warpTimer});
    expect(state.vm.setRuntimeOptions).toHaveBeenLastCalledWith({maxClones:Infinity,fencing:true});
    expect(afterLoad).not.toHaveBeenCalled();
  });
  await session.load(new Uint8Array());expect(afterLoad).toHaveBeenCalledOnce();session.dispose();
});
it('ignores a late commit receipt and completion after disposal during VM loading',async()=>{
  const started=deferred(),pending=deferred(),afterLoad=vi.fn();
  const state=fixture({setup:()=>({afterLoad})}),session=state.create();
  state.vm.loadProject.mockImplementation(async(_bytes,_formatter,options)=>{
    started.resolve();await pending.promise;options!.beforeCommitReceipt();
  });
  const loading=session.load(new Uint8Array());await started.promise;
  session.dispose();state.vm.setStageSize.mockClear();state.vm.setCompilerOptions.mockClear();
  pending.resolve();await loading;
  expect(state.vm.setStageSize).not.toHaveBeenCalled();expect(state.vm.setCompilerOptions).not.toHaveBeenCalled();
  expect(afterLoad).not.toHaveBeenCalled();expect(state.runtime.requestRedraw).not.toHaveBeenCalled();
});
it('propagates VM loading failures without invoking completion hooks or drawing readiness',async()=>{
  const afterLoad=vi.fn(),state=fixture({setup:()=>({afterLoad})}),session=state.create();
  state.vm.loadProject.mockRejectedValue(new Error('invalid project'));
  await expect(session.load(new Uint8Array())).rejects.toThrow('invalid project');
  expect(afterLoad).not.toHaveBeenCalled();expect(state.runtime.requestRedraw).not.toHaveBeenCalled();session.dispose();
});
it('waits for the original GUI subscriptions before starting project loading',async()=>{
  const ready=deferred(),state=fixture({},ready.promise),session=state.create();
  const loading=session.load(new Uint8Array());await Promise.resolve();expect(state.vm.loadProject).not.toHaveBeenCalled();
  ready.resolve();await loading;expect(state.vm.loadProject).toHaveBeenCalledOnce();session.dispose();
});
it('does not load or redraw after disposal during an asynchronous integration',async()=>{
  const started=deferred(),pending=deferred();
  const state=fixture({setup:()=>({async beforeLoad(){started.resolve();await pending.promise;}})}),session=state.create();
  const loading=session.load(new Uint8Array());await started.promise;session.dispose();pending.resolve();await loading;
  expect(state.vm.loadProject).not.toHaveBeenCalled();expect(state.runtime.requestRedraw).not.toHaveBeenCalled();
});
it('cleans the engine and original UI when application setup fails',()=>{
  const state=fixture({setup(){throw new Error('setup failed');}});
  expect(state.create).toThrow('setup failed');expect(state.vm.start).not.toHaveBeenCalled();
  expect(state.ui.dispose).toHaveBeenCalledOnce();expect(state.runtime.dispose).toHaveBeenCalledOnce();expect(state.audio.audioContext.close).toHaveBeenCalledOnce();
});
it('propagates integration load failures and still cleans engine resources if its disposer fails',async()=>{
  const state=fixture({setup:()=>({afterLoad(){throw new Error('load failed');},dispose(){throw new Error('dispose failed');}})}),session=state.create();
  await expect(session.load(new Uint8Array())).rejects.toThrow('load failed');expect(state.runtime.requestRedraw).not.toHaveBeenCalled();
  expect(()=>session.dispose()).toThrow('dispose failed');expect(state.ui.dispose).toHaveBeenCalledOnce();expect(state.renderer.dispose).toHaveBeenCalledOnce();expect(state.runtime.dispose).toHaveBeenCalledOnce();
});

function enablePreload(state:ReturnType<typeof fixture>) {
  Object.assign(state.vm,{setPaused:vi.fn()});
  Object.assign(state.runtime.scenes,{scenes:[],allOriginalTargets:()=>[],loadScene:vi.fn(async()=>true)});
  Object.assign(state.renderer,{_allSkins:[],draw:vi.fn(),textureBudget:{fits:()=>true,hasTimeLeft:()=>true,beginFrame:vi.fn()},gl:{isContextLost:()=>false}});
  return (state.vm as typeof state.vm & {setPaused:ReturnType<typeof vi.fn>}).setPaused;
}
it('holds first-scene threads and input until preloading finishes, then reports readiness and restores pause state',async()=>{
  const started=deferred(),pending=deferred(),state=fixture({setup:()=>({async afterLoad(){started.resolve();await pending.promise;}})});
  const setPaused=enablePreload(state),session=state.create({...configuration,preloadCostumes:true});
  state.vm.loadProject.mockImplementation(async(_bytes,_formatter,options)=>{options!.beforeCommitReceipt();expect(setPaused).toHaveBeenLastCalledWith(true);});
  const loading=session.load(new Uint8Array());await started.promise;
  session.start();session.input('keyboard',{key:'a',isDown:true});expect(state.vm.greenFlag).not.toHaveBeenCalled();expect(state.vm.postIOData).not.toHaveBeenCalled();
  session.pause(true);pending.resolve();await loading;expect(setPaused).toHaveBeenLastCalledWith(true);
  expect((globalThis as any).__blockPlayer.costumePreload).toMatchObject({skins:0,textureLevels:0});
  session.pause(false);session.start();expect(state.vm.greenFlag).toHaveBeenCalledOnce();session.dispose();
});
it('disposal aborts an in-flight SVG preloader and does not resume or announce ready after teardown',async()=>{
  const state=fixture(),setPaused=enablePreload(state),started=deferred();
  const image=new EventTarget(),skin={size:[8,8],_svgImageLoaded:false,_svgImage:image,prepare(){started.resolve();},_textureAt(){},_levelFor(){}};
  Object.assign(state.renderer,{_allSkins:[skin]});Object.assign(state.runtime.scenes,{allOriginalTargets:()=>[{sprite:{costumes:[{skinId:0}]}}]});
  state.vm.loadProject.mockImplementation(async(_bytes,_formatter,options)=>options!.beforeCommitReceipt());
  const session=state.create({...configuration,preloadCostumes:true}),loading=session.load(new Uint8Array());await started.promise;
  const rejected=expect(loading).rejects.toMatchObject({name:'AbortError'});session.dispose();await rejected;
  expect(setPaused.mock.calls).toEqual([[true]]);expect(state.runtime.requestRedraw).not.toHaveBeenCalled();expect(state.renderer.dispose).toHaveBeenCalledOnce();
});
it('keeps load-time threads paused after failed preloading and never reports ready',async()=>{
  const state=fixture(),setPaused=enablePreload(state);Object.assign(state.renderer,{gl:{isContextLost:()=>true}});
  state.vm.loadProject.mockImplementation(async(_bytes,_formatter,options)=>options!.beforeCommitReceipt());
  const session=state.create({...configuration,preloadCostumes:true});await expect(session.load(new Uint8Array())).rejects.toThrow(/context lost/);
  expect(setPaused.mock.calls).toEqual([[true]]);expect(state.runtime.requestRedraw).not.toHaveBeenCalled();session.dispose();
});


it('forwards actual VM asset progress only while loading and cleans up on success or failure',async()=>{
  for(const fail of [false,true]){
    const state=fixture(),events=new EventEmitter();
    Object.assign(state.vm,{on:events.on.bind(events),off:events.off.bind(events)});
    const progress=vi.fn(),session=state.create();
    state.vm.loadProject.mockImplementation(async()=>{
      events.emit('ASSET_PROGRESS',1,4);events.emit('ASSET_PROGRESS',2,0);events.emit('ASSET_PROGRESS',NaN,4);
      if(fail)throw Error('load failed');
    });
    if(fail)await expect(session.load(new Uint8Array(),progress)).rejects.toThrow('load failed');else await session.load(new Uint8Array(),progress);
    expect(progress).toHaveBeenCalledExactlyOnceWith('Loading assets 1/4',.25);
    expect(events.listenerCount('ASSET_PROGRESS')).toBe(0);events.emit('ASSET_PROGRESS',4,4);expect(progress).toHaveBeenCalledTimes(1);session.dispose();
  }
});

it('prefers LOAD_ASSETS_PROGRESS over incremental ASSET_PROGRESS totals',async()=>{
  const state=fixture(),events=new EventEmitter();
  Object.assign(state.vm,{on:events.on.bind(events),off:events.off.bind(events)});
  const progress=vi.fn(),session=state.create();
  state.vm.loadProject.mockImplementation(async()=>{
    events.emit('LOAD_ASSETS_PROGRESS',{total:100,loaded:0});
    events.emit('ASSET_PROGRESS',1,3);
    events.emit('LOAD_ASSETS_PROGRESS',{total:100,loaded:1});
    events.emit('LOAD_ASSETS_PROGRESS',{total:100,loaded:50});
  });
  await session.load(new Uint8Array(),progress);
  expect(progress.mock.calls).toEqual([
    ['Loading assets 0/100',0],
    ['Loading assets 1/100',0.01],
    ['Loading assets 50/100',0.5]
  ]);
  expect(events.listenerCount('LOAD_ASSETS_PROGRESS')).toBe(0);
  expect(events.listenerCount('ASSET_PROGRESS')).toBe(0);
  session.dispose();
});

it('reports extension loading progress during vm.loadProject and restores loadExtensionURL',async()=>{
  const state=fixture();
  const originalLoad=vi.fn(async()=>undefined);
  const manager=state.vm.extensionManager as any;
  manager.loadExtensionURL=originalLoad;
  const progress=vi.fn(),session=state.create();
  state.vm.loadProject.mockImplementation(async()=>{
    await Promise.all([
      manager.loadExtensionURL('extA'),
      manager.loadExtensionURL('extB')
    ]);
  });
  await session.load(new Uint8Array(),progress);
  expect(progress).toHaveBeenCalledWith('Loading extensions 0/1',0);
  expect(progress).toHaveBeenCalledWith('Loading extensions 0/2',0);
  expect(progress).toHaveBeenCalledWith('Loading extensions 1/2',0.5);
  expect(progress).toHaveBeenCalledWith('Loading extensions 2/2',1);
  expect(manager.loadExtensionURL).toBe(originalLoad);
  session.dispose();
});
