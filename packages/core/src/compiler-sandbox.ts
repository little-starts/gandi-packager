import {checkAbort, PackagerError} from './errors';
import {base64,safePath,sha256} from './bytes';
import type {AuthoringCompiler, AuthoringCompilerRequest, CompiledProjectData, PlayerOptions, RuntimeBundle, RuntimeFile} from './types';
import compilerBootstrap from '../generated/compiler-bootstrap.js?raw';

/** Execute only the hash-verified compiler, in a disposable frame with no host identity. */
export async function compileInSandbox(bytes: Uint8Array, runtime: RuntimeBundle, player: PlayerOptions, signal?: AbortSignal, resources: RuntimeFile[] = [], transport?: AuthoringCompiler): Promise<CompiledProjectData> {
  checkAbort(signal);
  const path = runtime.manifest.tools?.compiler, tool = runtime.files.find(file => file.path === path);
  if (!path || !tool || !runtime.manifest.compiledRelease) throw new PackagerError('RUNTIME_CAPABILITY', 'This runtime does not provide an authoring compiler.');
  const paths = new Set(runtime.files.map(file=>file.path));
  for(const file of resources)if(paths.has(file.path))throw new PackagerError('DUPLICATE_RUNTIME_FILE',file.path);
  // Authoring uses the same local dependencies as playback. The executable
  // entry and tools are delivered separately; fonts, data and lazy scripts are
  // available only as immutable package resources, without a network fallback.
  const tools=new Set(Object.values(runtime.manifest.tools || {}));
  const runtimeResources=runtime.files.filter(file=>file.path!==runtime.manifest.entry&&!tools.has(file.path));
  paths.clear();
  const packaged: {path:string;data:Uint8Array}[] = [];
  let size = 0;
  for (const file of [...runtimeResources,...resources]) {
    checkAbort(signal);safePath(file.path);
    if (paths.has(file.path)) throw new PackagerError('DUPLICATE_RUNTIME_FILE',file.path);
    paths.add(file.path);
    if (!(file.data instanceof Uint8Array) || (size+=file.data.byteLength)>512*1024*1024) throw new PackagerError('PROJECT_SIZE','Compiler resources exceed 512 MiB or contain invalid bytes.');
    if (file.sha256 && await sha256(file.data)!==file.sha256) throw new PackagerError('RUNTIME_INTEGRITY',`Compiler resource is corrupt: ${file.path}`);
    packaged.push({path:file.path,data:new Uint8Array(file.data)});
  }
  checkAbort(signal);
  const request: AuthoringCompilerRequest = {bytes,tool:tool.data,runtime:{id:runtime.manifest.id,version:runtime.manifest.version,compiledRelease:runtime.manifest.compiledRelease},player,resources:packaged};
  return transport ? transport(request,signal) : compileRequestInFrame(request,signal);
}

/** Shared browser implementation, also used by the isolated Node authoring host. */
export async function compileRequestInFrame(request: AuthoringCompilerRequest, signal?: AbortSignal): Promise<CompiledProjectData> {
  checkAbort(signal);
  if (typeof document === 'undefined' || typeof MessageChannel === 'undefined') throw new PackagerError('COMPILER_BROWSER_REQUIRED', 'Precompilation requires a browser or a configured Node authoring compiler.');
  const frame = document.createElement('iframe'), channel = new MessageChannel();
  frame.sandbox.add('allow-scripts');frame.hidden = true;frame.setAttribute('aria-hidden','true');
  frame.srcdoc = `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; connect-src blob: data:; script-src data: blob: 'unsafe-eval'; worker-src blob:; img-src data: blob:; media-src data: blob:; font-src data: blob:; style-src 'unsafe-inline' data: blob:"></head><body><script src="data:text/javascript;base64,${base64(new TextEncoder().encode(compilerBootstrap))}"></script><script src="data:text/javascript;base64,${base64(request.tool)}"></script></body></html>`;
  return new Promise<CompiledProjectData>((resolve,reject) => {
    let closed = false, sent = false,connected=false,phase='starting the compiler',diagnostic='',waiting='';
    const stop = (error?: unknown, result?: CompiledProjectData) => {
      if (closed) return;closed = true;clearTimeout(timer);signal?.removeEventListener('abort',abort);
      channel.port1.close();channel.port2.close();frame.onload=null;frame.remove();frame.removeAttribute('srcdoc');
      if (error) reject(error);else resolve(result!);
    };
    const abort = () => stop(new DOMException('The operation was aborted.','AbortError'));
    const timer = setTimeout(() => stop(new PackagerError('COMPILE_FAILED',`Precompilation timed out while ${phase}.${waiting ? ' Waiting: '+waiting : ''}${diagnostic ? ' Last compiler error: '+diagnostic : ''}`)),120000);
    signal?.addEventListener('abort',abort,{once:true});
    frame.onload = () => {if(!connected){connected=true;frame.contentWindow?.postMessage('gandi-compiler-tool','*',[channel.port2]);}};
    channel.port1.onmessage = event => {
      if(closed)return;
      if(sent && typeof event.data?.waiting==='string'){waiting=event.data.waiting.slice(0,1600);return;}
      if(typeof event.data?.diagnostic==='string'){
        diagnostic=event.data.diagnostic.slice(0,500);
        if(!sent)stop(new PackagerError('COMPILE_FAILED',`Compiler initialization failed: ${diagnostic}`));
        return;
      }
      if (event.data?.ready === true && !sent) {
        sent = true;phase='loading the project';const {tool:_,...message}=request;channel.port1.postMessage(message);
      } else if (sent && typeof event.data?.result?.json === 'string' && Array.isArray(event.data.result.files)) stop(undefined,event.data.result);
      else if (typeof event.data?.error === 'string') stop(new PackagerError('COMPILE_FAILED',event.data.error));
      else if(sent && event.data?.phase==='serialize')phase='compiling scripts and serializing assets';
      else if(sent && typeof event.data?.progress==='string')phase='loading the project ('+event.data.progress.slice(0,120)+')';
    };
    channel.port1.start();document.body.append(frame);
    if (signal?.aborted) abort();
  });
}
