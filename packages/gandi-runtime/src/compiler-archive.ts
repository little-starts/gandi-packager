import {unpackProject} from '@gandi-packager/core/runtime-helpers';

/** The authoring SDK has already collected this archive. Read each entry once
 * with the trusted codec, instead of asking JSZip to pump every media file in
 * small deferred chunks inside a hidden frame. Keep the VM's normal project
 * validation, deserialization and extension lifecycle. Playback is unaffected. */
export function installCompilerArchive(vm:any,bytes:Uint8Array) {
  if(bytes[0]!==0x50 || bytes[1]!==0x4b || typeof vm.deserializeProject!=='function')return {dispose(){}};
  const entries=unpackProject(bytes,512*1024*1024);
  const own=Object.getOwnPropertyDescriptor(vm,'deserializeProject'),original=vm.deserializeProject;
  const restore:(()=>void)[]=[],seen=new WeakSet<object>();
  const deserialize=function(this:any,json:unknown,zip:any,...args:any[]){
    if(zip?.files)for(const [path,file]of Object.entries(zip.files) as [string,any][]){
      if(!file || typeof file.async!=='function' || file.dir || seen.has(file) || !Object.hasOwn(entries,path))continue;
      seen.add(file);
      const read=file.async,data=entries[path];
      const cached=function(this:any,type:string,onUpdate?:((metadata:{percent:number})=>void)){
        if(type!=='uint8array')return Reflect.apply(read,this,[type,onUpdate]);
        // Each caller owns its bytes, matching the original loader. A legacy
        // conversion or extension cannot corrupt another scene's archive read.
        return Promise.resolve().then(()=>{const result=data.slice();onUpdate?.({percent:100});return result;});
      };
      file.async=cached;
      restore.push(()=>{if(file.async===cached)file.async=read;});
    }
    return Reflect.apply(original,this,[json,zip,...args]);
  };
  vm.deserializeProject=deserialize;
  return {dispose(){
    if(vm.deserializeProject===deserialize){if(own)Object.defineProperty(vm,'deserializeProject',own);else delete vm.deserializeProject;}
    for(const undo of restore.splice(0))undo();
  }};
}
