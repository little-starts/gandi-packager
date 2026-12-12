import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import browserClient from '../generated/compiler-client.js?raw';
import electronMain from './node-compiler-main.cjs?raw';
import {checkAbort,PackagerError} from './errors';
import type {AuthoringCompiler,AuthoringCompilerRequest,CompiledProjectData} from './types';

export interface NodeCompilerOptions {
  /** Absolute path to a trusted Electron executable. Never taken from project settings. */
  executable: string;
  timeoutMs?: number;
  temporaryDirectory?: string;
}

const encode=(bytes:Uint8Array)=>Buffer.from(bytes).toString('base64');
function wireRequest(request:AuthoringCompilerRequest) {
  return {...request,bytes:encode(request.bytes),tool:encode(request.tool),resources:request.resources.map(file=>({...file,data:encode(file.data)}))};
}

/** Execute the existing opaque compiler in a fresh hidden, sandboxed Electron process. */
export function createNodeCompiler(options:NodeCompilerOptions):AuthoringCompiler {
  if(!path.isAbsolute(options.executable))throw new PackagerError('INVALID_OPTION','Node compiler requires an absolute Electron executable path.');
  const executable=options.executable,timeout=options.timeoutMs??120000;
  if(!Number.isSafeInteger(timeout)||timeout<1000||timeout>600000)throw new PackagerError('INVALID_OPTION','Compiler timeout must be 1000–600000 ms.');
  const temporaryDirectory=path.resolve(options.temporaryDirectory??tmpdir());
  return async(request,signal)=>{
    checkAbort(signal);
    const directory=await mkdtemp(path.join(temporaryDirectory,'gandi-compiler-'));
    try {
      await Promise.all([
        writeFile(path.join(directory,'main.cjs'),electronMain),
        writeFile(path.join(directory,'client.js'),browserClient),
        writeFile(path.join(directory,'request.json'),JSON.stringify(wireRequest(request)))
      ]);
      checkAbort(signal);
      await new Promise<void>((resolve,reject)=>{
        const environment={...process.env};
        for(const key of Object.keys(environment))if(/^(NODE_OPTIONS|NODE_PATH|ELECTRON_RUN_AS_NODE|ELECTRON_ENABLE_LOGGING)$/i.test(key))delete environment[key];
        const child=spawn(executable,[path.join(directory,'main.cjs'),'--mute-audio'],{
          cwd:directory,env:environment,stdio:'ignore',windowsHide:true,detached:process.platform!=='win32'
        });
        let failure:unknown,termination=Promise.resolve();
        const stop=(error:unknown)=>{
          if(failure)return;failure=error;
          if(child.pid){
            if(process.platform==='win32'){
              termination=new Promise<void>(done=>{
                const terminator=spawn(path.join(process.env.SystemRoot||'C:\\Windows','System32','taskkill.exe'),['/PID',String(child.pid),'/T','/F'],{windowsHide:true,stdio:'ignore'});
                terminator.once('error',()=>{child.kill();done();});terminator.once('close',()=>done());
              });
            } else {try{process.kill(-child.pid,'SIGKILL');}catch{child.kill('SIGKILL');}}
          }
        };
        const abort=()=>stop(new DOMException('Operation cancelled','AbortError'));
        const timer=setTimeout(()=>stop(new PackagerError('COMPILE_FAILED','Node precompilation timed out.')),timeout);
        const cleanup=()=>{clearTimeout(timer);signal?.removeEventListener('abort',abort);};
        child.once('error',error=>{cleanup();reject(new PackagerError('COMPILER_LAUNCH_FAILED','Cannot launch the configured Electron compiler.',error));});
        child.once('close',code=>{cleanup();void termination.then(()=>{if(failure)reject(failure);else if(code!==0)reject(new PackagerError('COMPILE_FAILED','Isolated authoring process failed.'));else resolve();});});
        signal?.addEventListener('abort',abort,{once:true});
        if(signal?.aborted)abort();
      });
      checkAbort(signal);
      const result=JSON.parse(await readFile(path.join(directory,'result.json'),'utf8'));
      if(typeof result.error==='string')throw new PackagerError('COMPILE_FAILED',result.error);
      if(typeof result.json!=='string'||!Array.isArray(result.files))throw new PackagerError('INVALID_COMPILED_PROGRAM','Invalid isolated compiler response.');
      const files:CompiledProjectData['files']=[];
      let size=0;
      for(const file of result.files){
        if(typeof file?.path!=='string'||typeof file.data!=='string'||(size+=file.data.length)>720*1024*1024)throw new PackagerError('INVALID_COMPILED_PROGRAM','Invalid isolated compiler media.');
        files.push({path:file.path,data:new Uint8Array(Buffer.from(file.data,'base64'))});
      }
      return {json:result.json,files};
    } finally {await rm(directory,{recursive:true,force:true,maxRetries:10,retryDelay:100});}
  };
}
