import {sha256,utf8} from './bytes';
import {abortable} from './project-task';
import {checkAbort,PackagerError} from './errors';
import type {JsonObject,PackagerPlugin,PreparationContext,RuntimeFile} from './types';
import {maxProjectExtensionBytes,projectExtensionManifestPath,type ProjectExtensionImportSlice,type ProjectExtensionManifest} from './project-extension-manifest';
export {projectExtensionManifestPath,type ProjectExtensionImportSlice,type ProjectExtensionManifest} from './project-extension-manifest';

/** Serialized extension entry points only. Ordinary project links are not code. */
export function projectExtensionURLs(json:JsonObject|null):string[] {
  const urls=new Set<string>(),pending:JsonObject[]=json?[json]:[];
  const add=(value:unknown)=>{
    if(typeof value!=='string' || !/^https?:/i.test(value))return;
    let url:URL;try{url=new URL(value);}catch{throw new PackagerError('EXTENSION_URL','Invalid project extension URL.');}
    if(url.username || url.password || value.length>4096)throw new PackagerError('EXTENSION_URL','Invalid project extension URL.');
    urls.add(url.href);
    if(urls.size>128)throw new PackagerError('EXTENSION_SIZE','Too many project extension entry points.');
  };
  for(let index=0;index<pending.length;index++){
    const node=pending[index];
    if(node.extensionURLs && typeof node.extensionURLs==='object')for(const value of Object.values(node.extensionURLs))add(value);
    const wild=node.gandi?.wildExtensions;
    if(wild && typeof wild==='object')for(const value of Object.values(wild))add((value as JsonObject)?.url);
    if(Array.isArray(node.scenes))for(const scene of node.scenes)if(scene && typeof scene==='object')pending.push(scene);
  }
  return [...urls];
}

const bundledEngineFiles=new Set(['gandi-lighting.js','gandi-particles.js','gandi-physics.js']);
function isBundledEngineURL(value:string,context:PreparationContext):boolean {
  const manifest=context.runtime?.manifest;
  if(!manifest?.capabilities?.includes('bundled-engines'))return false;
  let pathname:string;try{pathname=new URL(value).pathname;}catch{return false;}
  const match=pathname.match(/\/engine\/([^/]+)$/);
  return Boolean(match && bundledEngineFiles.has(match[1]) && manifest.files.some(file=>file.path===match[1]));
}

export interface ProjectExtensionPluginOptions {
  fetcher?:typeof fetch;
  /** Optional pack-time AST analyzer returning ImportExpression [start, sourceStart] slices. */
  analyzeImports?:(source:string)=>ProjectExtensionImportSlice[]|undefined;
}

/** Collect bytes only; evaluation remains inside the existing game/compiler realm. */
export function createProjectExtensionPlugin(options:ProjectExtensionPluginOptions={}):PackagerPlugin {
  return {id:'project-extension-resources',async files(context:PreparationContext):Promise<RuntimeFile[]>{
    const urls=projectExtensionURLs(context.project.json).filter(url=>!isBundledEngineURL(url,context)),files:RuntimeFile[]=[],extensions:ProjectExtensionManifest['extensions']=[];
    if(!urls.length)return [];
    let total=0;
    for(const url of urls){
      checkAbort(context.signal);
      const controller=new AbortController(),abort=()=>controller.abort(context.signal?.reason);
      context.signal?.addEventListener('abort',abort,{once:true});
      const timer=setTimeout(()=>controller.abort(new Error('Project extension download timed out.')),30000);
      try{
        context.onProgress?.({phase:'assets',completed:extensions.length,total:urls.length,message:'fetch-extensions'});
        checkAbort(context.signal);
        const response=await abortable((options.fetcher||globalThis.fetch)(url,{credentials:'omit',redirect:'error',signal:controller.signal}),controller.signal);
        if(!response.ok)throw new Error(`HTTP ${response.status}`);
        const data=new Uint8Array(await abortable(response.arrayBuffer(),controller.signal));
        if(!data.length || data.length>maxProjectExtensionBytes || (total+=data.length)>32*1024*1024)throw new PackagerError('EXTENSION_SIZE','Project extension collection exceeds its size limit.');
        const digest=await sha256(data),path=`extensions/project/${await sha256(utf8.encode(url))}.js`;
        let imports:ProjectExtensionImportSlice[]|undefined;
        if(options.analyzeImports){
          try{
            const analyzed=options.analyzeImports(new TextDecoder('utf-8',{fatal:true}).decode(data));
            if(Array.isArray(analyzed) && analyzed.length<=4096)imports=analyzed;
          }catch{ /* Invalid UTF-8 or syntax leaves runtime analysis as the fail-closed authority. */ }
        }
        checkAbort(context.signal);checkAbort(controller.signal);
        files.push({path,data,sha256:digest,mediaType:'text/javascript'});extensions.push({url,path,sha256:digest,...(imports?{imports}:{})});
      }catch(error){
        checkAbort(context.signal);
        throw new PackagerError('EXTENSION_DOWNLOAD',`Could not collect project extension ${url}: ${error instanceof Error?error.message:String(error)}`);
      }finally{clearTimeout(timer);context.signal?.removeEventListener('abort',abort);}
    }
    context.onProgress?.({phase:'assets',completed:urls.length,total:urls.length,message:'fetch-extensions',done:true});
    const manifest:ProjectExtensionManifest={version:1,extensions};
    files.push({path:projectExtensionManifestPath,data:utf8.encode(JSON.stringify(manifest)),mediaType:'application/json'});
    return files;
  }};
}
