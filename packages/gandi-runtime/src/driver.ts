import {dynamicStage,stageGeometry} from '@gandi-packager/core/runtime-helpers';
import {sha256} from '@gandi-packager/core/runtime-helpers';
import {validatePlayerOptions} from '@gandi-packager/core/runtime-helpers';
import type {PlayerConfiguration, RuntimeDriver} from '@gandi-packager/player';
import {applyPlayerOptions} from './player-options';
import {installLocalGandiHost} from './local-host';
import {installGandiBridgeV2} from './bridge-v2';
import {installPackagedTilemapSupport} from './tilemap-packaged';
import {observeVirtualControls} from './virtual-controls';
import {preloadCostumes, type CostumePreloadReport} from './costume-preload';
import {installEngineBundles,type EngineResources} from './engine-bundles';
import {installProjectExtensions} from './project-extensions';

export interface GandiIntegrationContext {
  vm: any;
  renderer: any;
  configuration: PlayerConfiguration;
  /** Local package identity, available after load begins. */
  projectId(): string;
}
export interface GandiIntegration {
  beforeLoad?(bytes: Uint8Array): void | Promise<void>;
  afterLoad?(): void | Promise<void>;
  dispose?(): void;
}
export interface GandiDriverOptions {
  /** Collected package bytes for engine bundles. */
  engineResources?: EngineResources;
  /** Optional driver lifecycle hook; never selected or evaluated from project data. */
  setup?(context: GandiIntegrationContext): GandiIntegration;
}
interface Dependencies {
  vm(): any;
  renderer(canvas: HTMLCanvasElement): any;
  storage(): any;
  audio(): any;
  bitmapAdapter(): any;
  overlays(container: HTMLElement, vm: any, width: number, height: number): {ready: Promise<void>; dispose(): void};
}

/** Storage descriptors are file-format contracts, independent of account services. */
function configureStorage(storage: any) {
  return [
    ['Python', 'py', 'text/x-python'], ['Json', 'json', 'application/json'],
    ['JavaScript', 'js', 'text/javascript'], ['Extension', 'js', 'text/javascript'],
    ['GLSL', 'glsl', 'text/plain'], ['File', 'txt', 'application/octet-stream']
  ].map(([name, runtimeFormat, contentType]) => {
    storage.AssetType[name] ??= {name, runtimeFormat, contentType, immutable: false};
    const type = storage.AssetType[name];
    if (!storage.defaultAssetId[name]) {
      const asset = storage.createAsset(type, runtimeFormat, new TextEncoder().encode(name === 'Json' ? '{}' : ''), null, true);
      storage.setDefaultAssetId(type, asset.assetId);
    }
    return type;
  });
}

/** Factory is independent of upstream imports so its lifecycle can be tested directly. */
export function createDriver(dependencies: Dependencies, hooks: GandiDriverOptions = {}): RuntimeDriver {
  return {id: 'gandi3', create(canvas, overlays, configuration) {
    const options=validatePlayerOptions(configuration.player);
    const vm=dependencies.vm();
    // This is a one-way VM setting and must precede attachStorage.
    if (options.packagedRuntime) {
      if (typeof vm.convertToPackagedRuntime !== 'function') throw new Error('Runtime does not implement packaged media retention.');
      vm.convertToPackagedRuntime();
    }
    vm.extensionManager.workerMode='worker';
    const renderer=dependencies.renderer(canvas);
    renderer.setLayerGroupOrdering(['background','video','pen','sprite']);
    const storage=dependencies.storage(), audio=dependencies.audio();
    const types=configureStorage(storage);
    vm.attachStorage(storage); vm.attachRenderer(renderer); vm.attachAudioEngine(audio);
    vm.attachV2BitmapAdapter(dependencies.bitmapAdapter());
    if(!vm.runtime.scenes || !vm.runtime.gandi) throw new Error('Selected runtime is not Gandi 3.');
    vm.runtime.gandi.supportedAssetTypes=types;
    applyPlayerOptions(vm,renderer,options);
    const stageUI=dependencies.overlays(overlays,vm,options.width,options.height);
    let projectId='packaged', disposed=false, paused=false, preloading=false;
    let viewport:{width:number;height:number}|undefined, frozenStage=false, ready=false, ran=false;
    const stopObservers=new Set<()=>void>();
    const runObservers=new Set<()=>void>();
    const projectRunStart=()=>{if(disposed)return;ran=true;for(const receive of runObservers)receive();};
    const projectRunStop=()=>{
      const didRun=ran;
      ran=false;
      if(!ready || !didRun || disposed || preloading || paused || vm.runtime.paused)return;
      for(const receive of stopObservers)receive();
    };
    vm.runtime.on?.('PROJECT_RUN_START',projectRunStart);
    vm.runtime.on?.('PROJECT_RUN_STOP',projectRunStop);
    const clearRunObservers=()=>{
      vm.runtime.off?.('PROJECT_RUN_START',projectRunStart);vm.runtime.off?.('PROJECT_RUN_STOP',projectRunStop);stopObservers.clear();runObservers.clear();
    };
    const resizeStage=()=>{
      if(!frozenStage && viewport && dynamicStage(options.resizeMode)){
        const size=stageGeometry(options,viewport);vm.setStageSize(size.stageWidth,size.stageHeight);
      }
    };
    const loading = new AbortController();
    const localHost=installLocalGandiHost(vm,canvas,overlays,()=>projectId);
    const clearBridge=installGandiBridgeV2(vm);
    const clearTilemap=installPackagedTilemapSupport(vm,renderer);
    let integration:GandiIntegration | undefined;
    let engines:ReturnType<typeof installEngineBundles>|undefined;
    let projectExtensions:ReturnType<typeof installProjectExtensions>|undefined;
    try {
      integration=hooks.setup?.({vm,renderer,configuration,projectId:()=>projectId});
      projectExtensions=installProjectExtensions(vm,hooks.engineResources);
      // Outermost resolution prevents application catalogs from consuming built-in IDs.
      engines=installEngineBundles(vm,hooks.engineResources);
      projectExtensions.prefetch();
      vm.start();
    } catch(error) {
      try{engines?.dispose();projectExtensions?.dispose();integration?.dispose?.();}finally{
        clearRunObservers();clearTilemap();clearBridge();localHost.dispose();vm.stopAll();stageUI.dispose();vm.runtime.dispose();renderer.dispose?.();void audio.audioContext?.close();
      }
      throw error;
    }
    const debug:{vm:any;renderer:any;runtime:PlayerConfiguration['runtime'];costumePreload?:CostumePreloadReport}={vm,renderer,runtime:configuration.runtime};
    Object.defineProperty(globalThis,'__blockPlayer',{value:debug,configurable:true});
    return {
      async load(bytes, progress) {
        await stageUI.ready;
        if(disposed)return;
        const verifiedProjectHashPromise=(globalThis as {__blockProjectSHA256?:Promise<string|undefined>}).__blockProjectSHA256;
        if(verifiedProjectHashPromise)delete (globalThis as {__blockProjectSHA256?:Promise<string|undefined>}).__blockProjectSHA256;
        const verifiedProjectHash=verifiedProjectHashPromise?await verifiedProjectHashPromise.catch(()=>undefined):undefined;
        if(disposed)return;
        projectId='packaged:'+(verifiedProjectHash && /^[a-f0-9]{64}$/.test(verifiedProjectHash)?verifiedProjectHash:await sha256(bytes));
        if(disposed)return;
        await integration?.beforeLoad?.(bytes);
        await projectExtensions?.ready();
        if(disposed)return;
        preloading=!!configuration.preloadCostumes;
        let loaded=false,hasLoadAssetsProgress=false;
        const loadAssetsProgress=(data?:{loaded?:number;total?:number})=>{
          const total=Number(data?.total),done=Number(data?.loaded);
          if(!disposed && Number.isFinite(total) && total>0 && Number.isFinite(done) && done>=0){
            hasLoadAssetsProgress=true;
            const clamped=Math.min(done,total);
            progress?.(`Loading assets ${clamped}/${total}`,clamped/total);
          }
        };
        const assetProgress=(finished:number,total:number)=>{
          if(!disposed && !hasLoadAssetsProgress && Number.isFinite(finished) && Number.isFinite(total) && total>0 && finished>=0 && finished<=total)progress?.(`Loading assets ${finished}/${total}`,finished/total);
        };
        vm.on?.('LOAD_ASSETS_PROGRESS',loadAssetsProgress);
        vm.on?.('ASSET_PROGRESS',assetProgress);
        const manager=vm.extensionManager;
        const wrappedLoadExtension=typeof manager?.loadExtensionURL==='function'?manager.loadExtensionURL:undefined;
        let extTotal=0,extDone=0;
        const observeExtensionLoad=wrappedLoadExtension?function(this:unknown,...args:unknown[]){
          extTotal++;
          const report=()=>progress?.(`Loading extensions ${extDone}/${extTotal}`,extTotal>0?extDone/extTotal:0);
          report();
          let settled=false;
          const finish=()=>{if(settled)return;settled=true;extDone++;if(!disposed)report();};
          try{
            const result=Reflect.apply(wrappedLoadExtension,this,args);
            if(result && typeof (result as Promise<unknown>).finally==='function'){
              return (result as Promise<unknown>).finally(finish);
            }
            finish();
            return result;
          }catch(error){
            finish();
            throw error;
          }
        }:undefined;
        if(observeExtensionLoad)manager.loadExtensionURL=observeExtensionLoad;
        try {
          await vm.loadProject(bytes,undefined,{
            beforeCommitReceipt(){if(!disposed){
              applyPlayerOptions(vm,renderer,options,viewport);
              if(preloading)vm.setPaused(true);
            }}
          });
          if(disposed)return;
          applyPlayerOptions(vm,renderer,options,viewport);
          engines?.assertLoaded();
          await integration?.afterLoad?.();
          engines?.assertLoaded();
          if(!disposed && preloading)debug.costumePreload=await preloadCostumes(vm,renderer,{signal:loading.signal,progress});
          if(!disposed)vm.runtime.requestRedraw();
          loaded=true;
          ready=true;
        } finally {
          if(observeExtensionLoad && manager.loadExtensionURL===observeExtensionLoad)manager.loadExtensionURL=wrappedLoadExtension;
          vm.off?.('LOAD_ASSETS_PROGRESS',loadAssetsProgress);
          vm.off?.('ASSET_PROGRESS',assetProgress);
          if(preloading && !disposed && loaded)vm.setPaused(paused);
          preloading=false;
        }
      },
      start(){if(preloading)return;void audio.audioContext?.resume();vm.greenFlag();if(ready)ran=true;},
      stop(){vm.stopAll();},
      pause(value){
        if(value===paused)return;paused=value;if(preloading)return;vm.setPaused?.(value);
        if(typeof vm.setPaused!=='function'){if(value)vm.runtime.stop();else vm.start();}
        if(value)void audio.audioContext?.suspend();else void audio.audioContext?.resume();
      },
      input(device,data){if(!preloading)vm.postIOData(device,data);},
      observeVirtualControls(receive){return observeVirtualControls(vm,configuration.virtualControls,receive);},
      observeProjectStop(receive){stopObservers.add(receive);return ()=>{stopObservers.delete(receive);};},
      observeProjectRun(receive){runObservers.add(receive);return ()=>{runObservers.delete(receive);};},
      resize(width,height){
        if(!Number.isFinite(width)||!Number.isFinite(height)||width<=0||height<=0||disposed)return;
        viewport={width,height};resizeStage();
        // Gandi RenderWebGL.resize(cssWidth, cssHeight) multiplies by window.devicePixelRatio internally.
        // Passing width * devicePixelRatio double-scales to dpr^2 and exceeds mobile WebGL maxTextureSize,
        // clamping only one axis and stretching the rendered stage on high-DPR Android devices.
        const dpr=Math.max(1,Number(globalThis.devicePixelRatio)||1);
        const maxDim=Number(renderer?.maxTextureSize)>0?Number(renderer.maxTextureSize):0;
        let targetW=Math.max(1,width), targetH=Math.max(1,height);
        if(maxDim>0){
          const peak=Math.max(targetW*dpr,targetH*dpr);
          if(peak>maxDim){
            const scale=maxDim/peak;
            targetW=Math.max(1,targetW*scale);
            targetH=Math.max(1,targetH*scale);
          }
        }
        renderer.resize(targetW,targetH);
      },
      dispose(){
        if(disposed)return;disposed=true;loading.abort(new DOMException('Player disposed.', 'AbortError'));
        // An application hook must not prevent engine/UI/audio cleanup.
        try{engines?.dispose();projectExtensions?.dispose();integration?.dispose?.();}finally{
          clearRunObservers();clearTilemap();clearBridge();localHost.dispose();vm.stopAll();stageUI.dispose();vm.runtime.dispose();renderer.dispose?.();void audio.audioContext?.close();
          if((globalThis as any).__blockPlayer?.vm===vm)delete (globalThis as any).__blockPlayer;
        }
      }
    };
  }};
}
