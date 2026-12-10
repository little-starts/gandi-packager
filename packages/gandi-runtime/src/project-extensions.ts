import {sha256} from '@gandi-packager/core/runtime-helpers';
import {
  maxProjectExtensionBytes,
  projectExtensionManifestPath,
  type ProjectExtensionImportSlice,
  type ProjectExtensionManifest
} from '@gandi-packager/core/runtime-helpers';
import type {EngineResources} from './engine-bundles';

const preparedImportsKey = Symbol.for('gandi-packager.projectExtensionImports');
type PreparedImportsRegistry = Map<string, ProjectExtensionImportSlice[]>;
function preparedImportsRegistry(): PreparedImportsRegistry {
  const host = globalThis as Record<symbol, unknown>;
  let registry = host[preparedImportsKey] as PreparedImportsRegistry | undefined;
  if (!(registry instanceof Map)) {
    registry = new Map();
    Object.defineProperty(host, preparedImportsKey, {value: registry, configurable: false, enumerable: false, writable: false});
  }
  return registry;
}

function validImportSlices(value: unknown): value is ProjectExtensionImportSlice[] {
  if (!Array.isArray(value) || value.length > 4096) return false;
  for (const item of value) {
    if (!Array.isArray(item) || item.length !== 2) return false;
    const [start, sourceStart] = item;
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(sourceStart) || start < 0 || sourceStart < start + 6) return false;
  }
  return true;
}

/** Rewrite declared custom extension entry points to verified local bytes. Keep
 * original IDs/URLs for serialization and let the VM own approval and execution. */
export function installProjectExtensions(vm:any,resources:EngineResources|undefined=(globalThis as any).blockResources) {
  const security=vm.extensionManager?.securityManager;
  if(!resources || typeof security?.rewriteExtensionURL!=='function')return {ready:async()=>{},prefetch(){},dispose(){}};
  const original=security.rewriteExtensionURL;
  const records=new Map<string,{path:string;sha256:string;imports?:ProjectExtensionImportSlice[]}>();
  const urls=new Map<string,string>(),pending=new Map<string,Promise<string>>();
  let disposed=false,initializing:Promise<void>|undefined,prefetched=false;
  const check=()=>{if(disposed)throw new DOMException('Project extension loading cancelled.','AbortError');};
  const ready=()=>initializing??=(async()=>{
    let data:ArrayBuffer;
    try{data=await resources.read(projectExtensionManifestPath);}
    catch(error){if((error as Error)?.message==='Resource is not packaged.')return;throw error;}
    check();
    if(data.byteLength>1024*1024)throw new Error('Project extension manifest is too large.');
    const manifest=JSON.parse(new TextDecoder().decode(data)) as ProjectExtensionManifest;
    if(manifest?.version!==1 || !Array.isArray(manifest.extensions) || manifest.extensions.length>128)throw new Error('Invalid project extension manifest.');
    for(const item of manifest.extensions){
      if(typeof item?.url!=='string' || !/^https?:\/\//.test(item.url) || typeof item.path!=='string' ||
          !/^extensions\/project\/[a-f0-9]{64}\.js$/.test(item.path) || !/^[a-f0-9]{64}$/.test(item.sha256) || records.has(item.url))throw new Error('Invalid project extension resource.');
      if(item.imports!==undefined && !validImportSlices(item.imports))throw new Error('Invalid project extension import map.');
      const parsed=new URL(item.url);if(parsed.username || parsed.password || parsed.href!==item.url)throw new Error('Invalid project extension resource URL.');
      records.set(item.url,item);
    }
  })();
  const loadRecord=(canonical:string,record:{path:string;sha256:string;imports?:ProjectExtensionImportSlice[]}):Promise<string>=>{
    const existing=urls.get(canonical);if(existing)return Promise.resolve(existing);
    let task=pending.get(canonical);
    if(!task){
      task=(async()=>{
        let bytes:Uint8Array;
        let verifiedHash:string|undefined;
        if(typeof resources.readVerified==='function'){
          const resource=await resources.readVerified(record.path);check();
          bytes=new Uint8Array(resource.bytes);
          verifiedHash=resource.sha256;
        }else{
          bytes=new Uint8Array(await resources.read(record.path));check();
        }
        const hash=verifiedHash ?? await sha256(bytes);check();
        if(!bytes.length || bytes.length>maxProjectExtensionBytes || hash!==record.sha256)throw new Error(`Project extension resource is corrupt: ${record.path}`);
        check();const url=URL.createObjectURL(new Blob([bytes as BlobPart],{type:'text/javascript'}));
        if(record.imports)preparedImportsRegistry().set(url,record.imports);
        urls.set(canonical,url);return url;
      })();
      pending.set(canonical,task);void task.catch(()=>{if(pending.get(canonical)===task)pending.delete(canonical);});
    }
    return task;
  };
  const rewrite=async function(this:unknown,value:string){
    check();await ready();check();
    let canonical:string;try{canonical=new URL(value).href;}catch{return Reflect.apply(original,this,[value]);}
    const record=records.get(canonical);
    if(!record)return Reflect.apply(original,this,[value]);
    return loadRecord(canonical,record);
  };
  const prefetch=()=>{
    if(disposed || prefetched)return;
    prefetched=true;
    void ready().then(async()=>{
      if(disposed || !records.size)return;
      const items=[...records.entries()];
      let cursor=0;
      await Promise.all(Array.from({length:Math.min(4,items.length)},async()=>{
        for(;;){
          if(disposed)return;
          const next=items[cursor++];if(!next)return;
          await loadRecord(next[0],next[1]).catch(()=>{});
        }
      }));
    }).catch(()=>{});
  };
  security.rewriteExtensionURL=rewrite;
  return {ready,prefetch,dispose(){
    if(disposed)return;disposed=true;
    if(security.rewriteExtensionURL===rewrite)security.rewriteExtensionURL=original;
    const registry=preparedImportsRegistry();
    for(const url of urls.values()){registry.delete(url);URL.revokeObjectURL(url);}
    urls.clear();pending.clear();records.clear();
  }};
}
