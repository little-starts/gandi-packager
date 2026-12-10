import source from '../generated/project-worker.js?raw';
import {checkAbort,PackagerError} from './errors';
import type {TaskContext} from './types';

/** Settle cancellation even if a third-party ProjectSource ignores AbortSignal. */
export function abortable<T>(promise:Promise<T>,signal?:AbortSignal):Promise<T>{
  checkAbort(signal);
  return new Promise((resolve,reject)=>{
    const abort=()=>{signal?.removeEventListener('abort',abort);reject(new DOMException('Operation cancelled','AbortError'));};
    signal?.addEventListener('abort',abort,{once:true});
    promise.then(value=>{signal?.removeEventListener('abort',abort);signal?.aborted?abort():resolve(value);},error=>{signal?.removeEventListener('abort',abort);signal?.aborted?abort():reject(error);});
    if(signal?.aborted)abort();
  });
}

/** One owned worker per operation: abort terminates CPU work and releases the source URL. */
export async function projectTask<T>(operation:string,input:unknown,context:TaskContext={}):Promise<T>{
  checkAbort(context.signal);
  let worker:any,url:string|undefined,node=false;
  if((globalThis as any).process?.versions?.node){
    const module='node:worker_threads';
    const {Worker}=await import(/* @vite-ignore */ module) as typeof import('node:worker_threads');
    checkAbort(context.signal);node=true;
    const bridge="const {parentPort}=require('node:worker_threads');globalThis.postMessage=(data,transfer)=>parentPort.postMessage(data,transfer);parentPort.on('message',data=>globalThis.onmessage({data}));\n";
    // A caller using `node --input-type=module` otherwise changes this authored
    // CommonJS bridge's mode as well. Preserve other Node options and pin this one.
    const execArgv=process.execArgv.filter((arg,index,args)=>arg!=='--input-type' && !arg.startsWith('--input-type=') && args[index-1]!=='--input-type');
    worker=new Worker(bridge+source,{eval:true,name:'block-project-'+operation,execArgv:[...execArgv,'--input-type=commonjs']});
  }else{
    if(typeof Worker!=='function')throw new PackagerError('WORKER_UNAVAILABLE','This environment cannot start project workers.');
    url=URL.createObjectURL(new Blob([source],{type:'text/javascript'}));
    try{worker=new Worker(url,{name:'block-project-'+operation});}catch(error){URL.revokeObjectURL(url);throw error;}
  }
  return new Promise((resolve,reject)=>{
    let settled=false;
    const finish=(error?:unknown,value?:T)=>{
      if(settled)return;settled=true;context.signal?.removeEventListener('abort',abort);
      const stopping=worker.terminate();if(node)void stopping.catch(()=>{});
      if(url)URL.revokeObjectURL(url);
      if(error)reject(error);else resolve(value!);
    };
    const abort=()=>finish(new DOMException('Operation cancelled','AbortError'));
    const message=(data:any)=>{
      if(settled)return;if(context.signal?.aborted){abort();return;}
      if(data?.kind==='progress'){
        try{context.onProgress?.(data.event);}catch(error){finish(error);}return;
      }
      if(data?.kind==='result')finish(undefined,data.result);
      else if(data?.kind==='error'){
        const failure=data.error?.code?new PackagerError(data.error.code,data.error.message):new Error(data.error?.message || 'Project worker failed.');
        if(data.error?.name)failure.name=data.error.name;finish(failure);
      }
    };
    if(node){worker.on('message',message);worker.on('error',(error:Error)=>finish(error));worker.on('exit',()=>{if(!settled)finish(new PackagerError('PROJECT_WORKER','Project worker exited before completion.'));});}
    else{worker.onmessage=({data}:MessageEvent)=>message(data);worker.onerror=()=>finish(new PackagerError('PROJECT_WORKER','Project worker failed.'));worker.onmessageerror=()=>finish(new PackagerError('PROJECT_WORKER','Cannot receive project worker data.'));}
    context.signal?.addEventListener('abort',abort,{once:true});
    if(context.signal?.aborted){abort();return;}
    try{worker.postMessage({operation,input});}catch(error){finish(error);}
  });
}
