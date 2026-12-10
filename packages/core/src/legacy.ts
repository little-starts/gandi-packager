import {createPackager} from './index';
import {inspect, fromURL, projectArchive} from './project';
import {checkAbort, PackagerError} from './errors';
import {base64} from './bytes';
import {resolveProjectAssets} from './project-assets';
import {abortable} from './project-task';
import {validateApplicationIcon} from './application-icon';
import {validateLoadingScreen, type LoadingBrand} from './loading-screen';
import {validateAudioSettings} from './audio-settings';
import {validateCostumeSettings} from './costume-settings';
import {validateVirtualLayout} from './virtual-controls';
import {legacyAudioStats, legacyCostumeStats, type LegacyAudioConversionStats, type LegacyCostumeBakingStats} from './legacy-progress';
import type {InspectedProject, PackagerConfiguration, PlayerOptions, PrepareOptions, ProjectInput, ProjectSource, TaskContext} from './types';

export type LegacyProgress = (type: string, completed: number, total?: number) => void;
export interface LegacyLoadOptions {archiveIsStored?:boolean;preserveOriginalVM?:boolean}
export interface LegacyOptions {
  turbo:boolean; interpolation:boolean; framerate:number; highQualityPen:boolean;
  maxClones:number; fencing:boolean; miscLimits:boolean; stageWidth:number; stageHeight:number;
  resizeMode:string; autoplay:boolean; closeWhenStopped:boolean; showPauseButton:boolean;
  compiler:{enabled:boolean; warpTimer:boolean};
  target:string; packagedRuntime:boolean; preserveOriginalVM:boolean;
  bakeAudio:boolean; audioSampleRate:number; bakeCostumes:boolean; costumeBakeScale:number;
  preloadCostumes:boolean; bakeExtensions:boolean;
  playerStageCompatibility:boolean; maxTextureDimension:number; virtualControlConfig:unknown[];
  loadingScreen:{tips:string[]; tipMode:string; intro:string; showProgress:boolean; loadImmediately?:boolean; placeholders:unknown[]};
  app:{icon:unknown; packageName:string; windowTitle:string; windowMode:string; version:string; escapeBehavior:string; windowControls:string};
  [name:string]:unknown;
}
export interface LegacyProject {
  type:'sb3'|'blob'; arrayBuffer:ArrayBuffer; runtimeArchiveStored:boolean;
  analysis:InspectedProject['analysis'] & {stageVariables:Array<{name:string;isCloud:boolean}>;stageComments:string[];usesMusic:boolean;extensionIds:string[];requiresOriginalVM:false};
}
export interface LegacyLoadTask {promise:Promise<LegacyProject>; terminate():void}
export interface LegacyIntegration {
  /** Trusted application options only; never read hooks from project JSON. */
  defaults?:Record<string,unknown>;
  normalizeOptions?:(options:LegacyOptions)=>LegacyOptions;
  resolveAsset?:PrepareOptions['resolveAsset'];
  load?:(input:ProjectInput|ProjectSource,context:TaskContext)=>Promise<InspectedProject>;
  /** Adapt legacy metadata in the trusted application without changing project bytes. */
  analyze?:(project:InspectedProject,analysis:LegacyProject['analysis'])=>LegacyProject['analysis'];
  /** Resolve additional targets (e.g. desktop app settings) in the trusted host. */
  configuration?:(options:LegacyOptions)=>PackagerConfiguration|Promise<PackagerConfiguration>;
  /** Optional host-supplied loading screen branding (never read from project data). */
  loadingBrand?:LoadingBrand;
}

export function legacyDefaults():LegacyOptions {
  return {turbo:false,interpolation:false,framerate:30,highQualityPen:false,maxClones:300,fencing:true,miscLimits:true,
    stageWidth:640,stageHeight:360,resizeMode:'preserve-ratio',autoplay:false,closeWhenStopped:false,showPauseButton:true,
    compiler:{enabled:true,warpTimer:false},target:'html',packagedRuntime:true,preserveOriginalVM:false,
    bakeAudio:true,audioSampleRate:48000,bakeCostumes:false,costumeBakeScale:2,preloadCostumes:false,
    bakeExtensions:true,playerStageCompatibility:false,maxTextureDimension:2048,
    virtualControlConfig:[],loadingScreen:{tips:['友善的发言 Welcome'],tipMode:'cycle',intro:'classic',showProgress:true,loadImmediately:false,placeholders:[]},
    app:{icon:null,packageName:'packaged-project',windowTitle:'Packaged Project',windowMode:'window',version:'1.0.0',escapeBehavior:'unfullscreen-only',windowControls:'default'}};
}
const unsupported = (name:string):never => {throw new PackagerError('UNSUPPORTED_LEGACY_OPTION', `Legacy option is not implemented: ${name}.`);};
function rejectUnknown(input:object,baseline:object,prefix='') {
  for(const name of Object.keys(input)) if(!Object.hasOwn(baseline,name))unsupported(prefix+name);
}
function validateLegacy(input:LegacyOptions,project:InspectedProject,configuration:PackagerConfiguration):PrepareOptions {
  const baseline=legacyDefaults();
  rejectUnknown(input,baseline);
  for(const name of ['app','compiler','loadingScreen'] as const) {
    if(!input[name] || typeof input[name]!=='object' || Array.isArray(input[name])) throw new PackagerError('INVALID_OPTION',`Invalid legacy ${name}.`);
    rejectUnknown(input[name],baseline[name],name+'.');
  }
  // A recognized spelling is not permission to silently discard an old feature.
  if(input.miscLimits!==baseline.miscLimits)unsupported('miscLimits');
  let icon:Uint8Array|undefined;
  if(input.app.icon!==null){
    const image=input.app.icon as {buffer?:unknown;mimeType?:unknown};
    if(!image||!(image.buffer instanceof Uint8Array)||typeof image.mimeType!=='string')throw new PackagerError('INVALID_ICON','Legacy app.icon must be an Image containing PNG or ICO bytes.');
    icon=validateApplicationIcon(image.buffer).data;
  }
  const loadingScreen=validateLoadingScreen(input.loadingScreen);
  const controls=validateVirtualLayout(input.virtualControlConfig);
  const audio=validateAudioSettings({enabled:input.bakeAudio,sampleRate:input.audioSampleRate});
  const costumes=validateCostumeSettings({bake:input.bakeCostumes,scale:input.costumeBakeScale,preload:input.preloadCostumes});
  if(input.bakeExtensions!==true && input.bakeExtensions!==false)throw new PackagerError('INVALID_OPTION','Invalid legacy bakeExtensions.');
  if(project.analysis.extensions.length && input.bakeExtensions && !configuration.plugins?.length)unsupported('bakeExtensions');
  if(!['html','zip','zip-one-asset',...(configuration.targets||[]).map(target=>target.id)].includes(input.target)) {
    throw new PackagerError('UNKNOWN_TARGET',`Unknown legacy export target: ${input.target}`);
  }
  if(input.target.startsWith('electron-') && !configuration.targets?.some(target=>target.id===input.target))unsupported('target');
  if(['html','zip','zip-one-asset'].includes(input.target)) {
    for(const name of ['windowMode','version','escapeBehavior','windowControls'] as const)if(input.app[name]!==baseline.app[name])unsupported('app.'+name);
  }
  return {loadingScreen,audio,costumes,...(controls.length?{virtualControls:{source:'custom' as const,visibility:'touch' as const,controls}}:{}),...(icon?{icon}:{}),player:{title:input.app.windowTitle,width:input.stageWidth,height:input.stageHeight,framerate:input.framerate,
    turbo:input.turbo,interpolation:input.interpolation,highQualityPen:input.highQualityPen,packagedRuntime:input.packagedRuntime,playerStageCompatibility:input.playerStageCompatibility,fencing:input.fencing,maxTextureDimension:input.maxTextureDimension,
    compiler:input.compiler.enabled,warpTimer:input.compiler.warpTimer,maxClones:input.maxClones,autoplay:input.autoplay,showPauseButton:input.showPauseButton,
    closeWhenStopped:input.closeWhenStopped,resizeMode:input.resizeMode as PlayerOptions['resizeMode']}};
}

/** Data/image compatibility helper; no code is evaluated from an image. */
export class LegacyImage {
  readonly buffer:Uint8Array;
  constructor(readonly mimeType:string,data:Uint8Array|ArrayBuffer) {
    if(!/^image\/[a-z0-9.+-]+$/i.test(mimeType))throw new PackagerError('INVALID_IMAGE','Invalid image MIME type.');
    const bytes=new Uint8Array(data instanceof ArrayBuffer?data:new Uint8Array(data).buffer);
    this.buffer=typeof globalThis.Buffer==='function'?globalThis.Buffer.from(bytes):bytes;
  }
  readAsBuffer(){return this.buffer;}
  readAsURL(){return `data:${this.mimeType};base64,${base64(this.buffer)}`;}
}

/** Independently authored calling-convention facade over the shared packaging engine. */
export function createLegacyAPI(configuration:PackagerConfiguration,integration:LegacyIntegration={}) {
  const forward=(callback?:LegacyProgress)=>((event:Parameters<NonNullable<TaskContext['onProgress']>>[0])=>{
    callback?.(event.phase==='export'?'compress':event.phase,event.completed,event.total);
  });
  async function loadProject(input:ProjectInput|ProjectSource,progress?:LegacyProgress,signal?:AbortSignal,options:LegacyLoadOptions={}):Promise<LegacyProject> {
    checkAbort(signal);
    rejectUnknown(options,{archiveIsStored:false,preserveOriginalVM:false});
    for(const key of Object.keys(options) as Array<keyof LegacyLoadOptions>)if(typeof options[key]!=='boolean')throw new PackagerError('INVALID_OPTION',`Invalid legacy load ${key}.`);
    const context={signal,onProgress:forward(progress)};
    const inspected=await abortable((integration.load||inspect)(input,context),signal);
    checkAbort(signal);
    await resolveProjectAssets(inspected,{...context,resolveAsset:integration.resolveAsset});
    const bytes=await projectArchive(inspected,context);
    checkAbort(signal);
    const stage=inspected.json?.targets?.find((target:any)=>target?.isStage) || inspected.json || {};
    const variables=Array.isArray(stage.variables)?stage.variables.map((value:any)=>({name:value.name,isCloud:!!value.isPersistent || String(value.name).startsWith('☁')})):
      Object.values(stage.variables||{}).filter(Array.isArray).map((value:any)=>({name:String(value[0]),isCloud:!!value[2] || String(value[0]).startsWith('☁')}));
    const modern=inspected.format==='sb3'||Array.isArray(inspected.json?.targets);
    const result:LegacyProject={type:modern?'sb3':'blob',arrayBuffer:new Uint8Array(bytes).buffer,runtimeArchiveStored:modern,
      analysis:{...structuredClone(inspected.analysis),stageVariables:variables,stageComments:Object.values(stage.comments||{}).map((comment:any)=>String(comment.text||'')),
        usesMusic:inspected.analysis.extensions.includes('music'),extensionIds:[...inspected.analysis.extensions],requiresOriginalVM:false}};
    if(integration.analyze)result.analysis=structuredClone(integration.analyze(inspected,result.analysis));
    checkAbort(signal);
    return result;
  }
  const task=(input:ProjectInput|ProjectSource,progress?:LegacyProgress,options?:LegacyLoadOptions):LegacyLoadTask=>{
    const controller=new AbortController();return {promise:loadProject(input,progress,controller.signal,options),terminate:()=>controller.abort()};
  };
  const projectLoader={
    fromFile:async(input:ProjectInput,progress?:LegacyProgress,options?:LegacyLoadOptions)=>task(input,progress,options),
    fromURL:async(url:string,progress?:LegacyProgress)=>task(fromURL(url),progress),
    fromID:async(id:string,token?:string,progress?:LegacyProgress)=>{
      if(!/^\d+$/.test(String(id)))throw new PackagerError('INVALID_PROJECT_ID','Project ID must be numeric.');
      const url=new URL(String(id),'https://projects.scratch.mit.edu/');if(token)url.searchParams.set('token',token);
      return task(fromURL(url.href),progress);
    },
    inspectVMCompatibility:async({url,file,signal}:{url?:string;file?:ProjectInput;signal?:AbortSignal}={})=>{
      if(!file && !url)throw new PackagerError('PROJECT_REQUIRED','Pass a file or URL.');
      await (integration.load||inspect)(file||fromURL(url!),{signal});
      // The configured Gandi VM also loads ordinary Scratch projects; no VM switch exists.
      return {requiresOriginalVM:false};
    }
  };
  class Packager extends EventTarget {
    project:LegacyProject|null=null;
    options:LegacyOptions=Packager.DEFAULT_OPTIONS();
    used=false;
    audioConversionStats:LegacyAudioConversionStats|null=null;
    costumeBakingStats:LegacyCostumeBakingStats|null=null;
    #controller=new AbortController();
    get aborted(){return this.#controller.signal.aborted;}
    abort(){if(!this.aborted){this.#controller.abort();this.dispatchEvent(new Event('abort'));}}
    ensureNotAborted(){checkAbort(this.#controller.signal);}
    static DEFAULT_OPTIONS():LegacyOptions{return {...legacyDefaults(),...structuredClone(integration.defaults||{})};}
    static getWindowTitleFromFileName(name:string){const trimmed=name.replace(/\.[^.]*$/,'').trim();return trimmed||'Packaged Project';}
    static getDefaultPackageNameFromFileName(name:string){return name.split('.')[0].replace(/[^a-z -]/gi,'').trim().replace(/ /g,'-').toLowerCase()||'packaged-project';}
    static usesUnsafeOptions(options:LegacyOptions){return !!(options.custom as any)?.js || !!(options.custom as any)?.css;}
    async package() {
      if(this.used)throw new PackagerError('PACKAGER_USED','Packager was already used.');
      this.used=true;this.ensureNotAborted();
      if(!this.project)throw new PackagerError('PROJECT_REQUIRED','Load and assign a project before packaging.');
      const options=structuredClone(this.options);
      const configured=await abortable(Promise.resolve(integration.configuration?.(options)||configuration),this.#controller.signal);
      this.ensureNotAborted();
      const normalized=integration.normalizeOptions?integration.normalizeOptions(structuredClone(options)):options;
      // Accept loaded objects supplied by a previous instance/module through their archive contract.
      const project=await inspect(new Uint8Array(this.project.arrayBuffer),{signal:this.#controller.signal});
      const preparedOptions=validateLegacy(normalized,project,configured);
      this.audioConversionStats=legacyAudioStats(undefined,0,normalized.bakeAudio);
      this.costumeBakingStats=legacyCostumeStats();
      let audioTotal=0,costumeTotal=0;
      const progress:NonNullable<TaskContext['onProgress']>=event=>{
        this.ensureNotAborted();
        const ratio=event.done?1:event.total?Math.min(1,Math.max(0,event.completed/event.total)):0;
        if(event.conversion?.kind==='audio') {
          audioTotal=event.total;this.audioConversionStats=legacyAudioStats(event.conversion.stats,audioTotal);
          this.dispatchEvent(new CustomEvent('audio-conversion',{detail:{progress:ratio,stats:structuredClone(this.audioConversionStats)}}));
        }
        if(event.conversion?.kind==='costumes') {
          costumeTotal=event.total;this.costumeBakingStats=legacyCostumeStats(event.conversion.stats,costumeTotal);
          this.dispatchEvent(new CustomEvent('costume-baking',{detail:{progress:ratio,stats:structuredClone(this.costumeBakingStats)}}));
        }
        if(event.phase==='assets'&&event.message==='fetch-extensions')this.dispatchEvent(new CustomEvent('fetch-extensions',{
          detail:{progress:ratio,completed:event.completed,total:event.total,indeterminate:!event.done&&!event.total}}));
        if(event.phase==='export')this.dispatchEvent(new CustomEvent('zip-progress',{detail:{progress:ratio}}));
        if(event.phase==='runtime'||event.phase==='desktop-download')this.dispatchEvent(new CustomEvent('large-asset-fetch',{detail:{asset:event.phase,progress:ratio}}));
        this.ensureNotAborted();
      };
      const context={signal:this.#controller.signal,onProgress:progress};
      const engine=createPackager(configured);
      const prepared=await engine.prepare(project,{...preparedOptions,...context,resolveAsset:integration.resolveAsset,...(integration.loadingBrand?{loadingBrand:integration.loadingBrand}:{})});
      this.audioConversionStats=legacyAudioStats(prepared.audioConversion,audioTotal,normalized.bakeAudio);
      this.costumeBakingStats=legacyCostumeStats(prepared.costumeConversion,costumeTotal);
      const artifact=await engine.export(prepared,normalized.target,context);
      this.ensureNotAborted();
      return {...artifact,audioConversionStats:structuredClone(this.audioConversionStats),costumeBakingStats:structuredClone(this.costumeBakingStats)};
    }
  }
  return {Packager,Image:LegacyImage,loadProject,loadProjectFromBuffer:loadProject,projectLoader,default:Packager};
}
