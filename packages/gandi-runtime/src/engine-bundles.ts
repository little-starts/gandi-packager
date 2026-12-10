export interface EngineResources {
  read(path:string):Promise<ArrayBuffer>;
  readVerified?(path:string):Promise<{bytes:ArrayBuffer;sha256?:string}>;
}

/** Versioned upstream resources, independent of an online extension catalog. */
export const engineBundles=Object.freeze({
  gandiLighting:'gandi-lighting.js',
  gandiParticles:'gandi-particles.js',
  gandiPhysics:'gandi-physics.js'
});
type EngineId=keyof typeof engineBundles;
const canonical=(id:EngineId)=>`https://gandi-runtime.invalid/engine/${engineBundles[id]}`;
export function bundledEngineId(value:unknown):EngineId|undefined {
  if(typeof value!=='string')return;
  if(Object.hasOwn(engineBundles,value))return value as EngineId;
  let url:URL;try{url=new URL(value);}catch{return;}
  if(url.protocol!=='https:'&&url.protocol!=='http:')return;
  return (Object.keys(engineBundles) as EngineId[]).find(id=>url.pathname.endsWith(`/engine/${engineBundles[id]}`));
}

/** Resolve only the three pinned bundles. Execution, generation guards, Scratch
 * globals and extension registration remain owned by the original VM loader. */
export function installEngineBundles(vm:any,resources:EngineResources|undefined=(globalThis as any).blockResources) {
  const manager=vm.extensionManager,security=manager.securityManager;
  // Lifecycle unit doubles need not implement the upstream extension loader.
  if(!security || typeof manager.loadExtensionURL!=='function')return {assertLoaded(){},dispose(){}};
  const originalLoad=manager.loadExtensionURL,originalRewrite=security.rewriteExtensionURL;
  const urls=new Map<EngineId,string>(),pending=new Map<EngineId,Promise<string>>(),failures=new Map<EngineId,unknown>();
  const lifetime=new AbortController();
  let disposed=false;
  const check=()=>{if(disposed)throw new DOMException('Engine loading cancelled.','AbortError');};
  const rewrite=async function(this:unknown,url:string){
    const id=bundledEngineId(url);
    if(!id)return originalRewrite.call(this,url);
    check();
    const previous=urls.get(id);if(previous)return previous;
    let task=pending.get(id);
    if(!task){
      task=(async()=>{
        if(!resources)throw new Error(`Bundled engine resource reader is unavailable: ${id}`);
        const bytes=await resources.read(engineBundles[id]);check();
        const local=URL.createObjectURL(new Blob([bytes],{type:'text/javascript'}));urls.set(id,local);return local;
      })();
      pending.set(id,task);
      void task.catch(()=>{if(pending.get(id)===task)pending.delete(id);});
    }
    return task;
  };
  const load=async function(this:unknown,value:unknown,replace=false,options:any={}){
    const id=bundledEngineId(value);
    if(!id)return originalLoad.call(this,value,replace,options);
    check();
    const task=new AbortController();
    const abort=()=>task.abort(options.signal?.aborted?options.signal.reason:lifetime.signal.reason);
    lifetime.signal.addEventListener('abort',abort,{once:true});options.signal?.addEventListener('abort',abort,{once:true});
    if(lifetime.signal.aborted||options.signal?.aborted)abort();
    try{
      const result=await originalLoad.call(this,canonical(id),replace,{...options,signal:task.signal});
      check();failures.delete(id);return result;
    }catch(error){
      if(!disposed && !options.signal?.aborted && (error as any)?.name!=='AbortError' && (error as any)?.code!=='E_PROJECT_CHANGED')failures.set(id,error);
      throw error;
    }finally{
      lifetime.signal.removeEventListener('abort',abort);options.signal?.removeEventListener('abort',abort);
    }
  };
  security.rewriteExtensionURL=rewrite;manager.loadExtensionURL=load;
  return {
    assertLoaded(){if(failures.size){const [id,cause]=failures.entries().next().value!;throw new Error(`Unable to load bundled engine ${id}: ${String((cause as any)?.message||cause).slice(0,300)}`);}},
    dispose(){disposed=true;lifetime.abort(new DOMException('Engine loading cancelled.','AbortError'));if(manager.loadExtensionURL===load)manager.loadExtensionURL=originalLoad;if(security.rewriteExtensionURL===rewrite)security.rewriteExtensionURL=originalRewrite;for(const url of urls.values())URL.revokeObjectURL(url);urls.clear();pending.clear();failures.clear();}
  };
}
