interface AssetLabel {kind?:string;target?:string;name?:string;path?:string}
interface Reporter {progress(message:string):void;waiting(message:string):void}
const short=(value:unknown,limit=100)=>String(value??'').replace(/[\r\n\t]/g,' ').slice(0,limit);
const describe=(label:AssetLabel|undefined,id:number)=>label ?
  `${short(label.kind,16)} ${short(label.target,48)}/${short(label.name,48)} [${short(label.path,80)}]` : `asset request ${id}`;

/** Observe only a disposable authoring VM. Never start its scheduler to make a
 * constructor/asset promise settle, and never treat aggregate progress as a phase. */
export function observeCompilerLoad(vm:any,report:Reporter) {
  const runtime=vm.runtime,assets=new Map<number,string>(),extensions=new Map<number,string>();
  const restore:(()=>void)[]=[];
  let serial=0,phase='reading project archive',closed=false;
  const failures:string[]=[];
  const waiting=()=>{
    if(closed)return;
    const pending=assets.size ? `Pending assets (${assets.size}): ${[...assets.values()].slice(0,8).join('; ')}` :
      extensions.size ? `Pending extensions (${extensions.size}): ${[...extensions.values()].slice(0,8).join(', ')}` : 'No pending asset or extension request';
    report.waiting(`${phase}; ${pending}; compileOnly=${runtime.packagerCompileOnly===true}`);
  };
  const enter=(next:string)=>{phase=next;report.progress(next);waiting();};
  const patch=(object:any,key:string,decorate:(original:(...args:any[])=>any)=>(...args:any[])=>any)=>{
    if(typeof object?.[key]!=='function')return;
    const own=Object.getOwnPropertyDescriptor(object,key),original=object[key],wrapped=decorate(original);
    object[key]=wrapped;
    restore.push(()=>{if(object[key]===wrapped){if(own)Object.defineProperty(object,key,own);else delete object[key];}});
  };
  patch(runtime,'wrapAssetRequest',original=>function(this:any,callback:()=>Promise<unknown>,label?:AssetLabel){
    if(phase==='reading project archive')phase='loading project assets';
    const id=++serial;assets.set(id,describe(label,id));
    // Preserve the VM's own counters and propagate synchronous errors too.
    let result:unknown;
    try{result=Reflect.apply(original,this,[callback,label]);}
    catch(error){assets.delete(id);waiting();throw error;}
    return Promise.resolve(result).then(value=>{assets.delete(id);waiting();return value;},error=>{
      const detail=assets.get(id);assets.delete(id);
      waiting();
      throw new Error(`Could not load ${detail}: ${short((error as any)?.message||error,300)}`);
    });
  });
  patch(vm,'installTargets',original=>function(this:any,...args:any[]){
    enter('installing targets and loading extensions');return Reflect.apply(original,this,args);
  });
  patch(vm.extensionManager,'loadExtensionURL',original=>function(this:any,id:unknown,...args:any[]){
    const key=++serial;extensions.set(key,short(id,180));waiting();
    let result:unknown;
    try{result=Reflect.apply(original,this,[id,...args]);}
    catch(error){extensions.delete(key);failures.push(`${short(id)}: ${short((error as any)?.message||error,300)}`);throw error;}
    return Promise.resolve(result).then(value=>{extensions.delete(key);waiting();return value;},error=>{
      extensions.delete(key);failures.push(`${short(id)}: ${short((error as any)?.message||error,300)}`);waiting();throw error;
    });
  });
  for(const [method,label]of [['_deserializeScenes','loading scene targets'],['_deserializeLibrary','loading resource library']]){
    patch(vm,method,original=>function(this:any,...args:any[]){enter(label);return Reflect.apply(original,this,args);});
  }
  const timer=setInterval(waiting,2000);enter(phase);
  return {
    assertLoaded(){
      // The editor tolerates failed custom extensions. A compiled release must
      // not silently ship with their primitives missing.
      if(failures.length)throw new Error(`Unable to precompile with failed extensions: ${failures.slice(0,3).join('; ')}`);
    },
    dispose(){if(closed)return;closed=true;clearInterval(timer);for(const undo of restore.reverse())undo();assets.clear();extensions.clear();}
  };
}
