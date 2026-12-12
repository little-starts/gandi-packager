import {afterEach,expect,it,vi} from 'vitest';
import {compileInSandbox} from '../packages/core/src/compiler-sandbox';
import {defaultPlayerOptions,sha256,type RuntimeBundle} from '../packages/core/src';

afterEach(()=>{vi.unstubAllGlobals();vi.useRealTimers();});
it('sends runtime dependencies to authoring with plugin resources, excluding executable entries and tools',async()=>{
  const {runtime}=await fixture(),data=new Uint8Array([8,9]),entry=new Uint8Array([1]);
  runtime.manifest.entry='runtime.js';runtime.files.push({path:'runtime.js',data:entry},{path:'engine.js',data,sha256:await sha256(data)});
  const transport=vi.fn(async(_request:any)=>({json:'{}',files:[]}));
  await compileInSandbox(entry,runtime,defaultPlayerOptions,undefined,[{path:'plugin.bin',data}],transport);
  expect(transport.mock.calls[0][0].resources).toEqual([{path:'engine.js',data},{path:'plugin.bin',data}]);
  data[0]=0;expect(transport.mock.calls[0][0].resources[0].data[0]).toBe(8);
  await expect(compileInSandbox(entry,runtime,defaultPlayerOptions,undefined,[{path:'engine.js',data}],transport)).rejects.toMatchObject({code:'DUPLICATE_RUNTIME_FILE'});
  runtime.files[2].sha256='0'.repeat(64);
  await expect(compileInSandbox(entry,runtime,defaultPlayerOptions,undefined,[],transport)).rejects.toMatchObject({code:'RUNTIME_INTEGRITY'});
});
async function fixture() {
  const data=new TextEncoder().encode('authored compiler');
  const runtime:RuntimeBundle={manifest:{schemaVersion:1,id:'gandi3',version:'fixture',entry:'runtime.js',capabilities:['precompiled'],
    tools:{compiler:'compiler.js'},compiledRelease:{abi:'gandi-compiled-program-3',vmRevision:'sha256:'+'0'.repeat(64)},
    files:[{path:'compiler.js',sha256:await sha256(data)}],notices:'',distribution:'verified'},files:[{path:'compiler.js',data}]};
  const frame={sandbox:{add:vi.fn()},setAttribute:vi.fn(),removeAttribute:vi.fn(),remove:vi.fn(),onload:null as null|(()=>void),srcdoc:'',hidden:false,
    contentWindow:{postMessage:vi.fn()}};
  const createElement=vi.fn(()=>frame);
  vi.stubGlobal('document',{createElement,body:{append:vi.fn()}});
  return {runtime,frame,createElement};
}
it('copies collected bytes into the compiler channel without giving it host services',async()=>{
  const {runtime,frame}=await fixture(),data=new Uint8Array([1,2,3]);
  const channel={port1:{onmessage:null as any,postMessage:vi.fn(),start:vi.fn(),close:vi.fn()},port2:{close:vi.fn()}};
  vi.stubGlobal('MessageChannel',function(){return channel;});
  const pending=compileInSandbox(new Uint8Array([4]),runtime,defaultPlayerOptions,undefined,[{path:'extensions/data.bin',data}]);
  await vi.waitFor(()=>expect(frame.onload).toBeTypeOf('function'));
  frame.onload!();channel.port1.onmessage({data:{ready:true}});
  const request=channel.port1.postMessage.mock.calls[0][0];
  expect(Object.keys(request).sort()).toEqual(['bytes','player','resources','runtime']);
  expect(request.resources).toEqual([{path:'extensions/data.bin',data}]);
  request.resources[0].data[0]=9;expect(data[0]).toBe(1);
  expect(frame.sandbox.add).toHaveBeenCalledWith('allow-scripts');
  expect(frame.srcdoc).toContain("connect-src blob: data:");
  expect(frame.srcdoc).toContain('font-src data: blob:');
  expect(frame.srcdoc).toContain('media-src data: blob:');
  expect(frame.srcdoc).toContain("style-src 'unsafe-inline' data: blob:");
  expect(frame.srcdoc).not.toContain('allow-same-origin');
  const scripts=[...frame.srcdoc.matchAll(/src="data:text\/javascript;base64,([^"]+)"/g)].map(match=>Buffer.from(match[1],'base64').toString('utf8'));
  expect(scripts).toHaveLength(2);
  expect(scripts[0]).toContain('localStorage');expect(scripts[0]).toContain('indexedDB');
  expect(scripts[1]).toBe('authored compiler');
  channel.port1.onmessage({data:{result:{json:'{}',files:[]}}});
  await expect(pending).resolves.toEqual({json:'{}',files:[]});
  expect(frame.remove).toHaveBeenCalledOnce();expect(channel.port1.close).toHaveBeenCalledOnce();
});
it('reports compiler startup exceptions instead of waiting two minutes for a ready message',async()=>{
  const {runtime,frame}=await fixture();
  const channel={port1:{onmessage:null as any,postMessage:vi.fn(),start:vi.fn(),close:vi.fn()},port2:{close:vi.fn()}};
  vi.stubGlobal('MessageChannel',function(){return channel;});
  const pending=compileInSandbox(new Uint8Array([4]),runtime,defaultPlayerOptions);
  await vi.waitFor(()=>expect(frame.onload).toBeTypeOf('function'));
  channel.port1.onmessage({data:{diagnostic:'SecurityError: localStorage is unavailable'}});
  await expect(pending).rejects.toMatchObject({code:'COMPILE_FAILED',message:expect.stringContaining('Compiler initialization failed: SecurityError')});
  expect(channel.port1.postMessage).not.toHaveBeenCalled();expect(frame.remove).toHaveBeenCalledOnce();
});
it('includes the last loading stage and unhandled error on timeout, and transfers the port only once',async()=>{
  vi.useFakeTimers();
  const {runtime,frame}=await fixture();
  const channel={port1:{onmessage:null as any,postMessage:vi.fn(),start:vi.fn(),close:vi.fn()},port2:{close:vi.fn()}};
  vi.stubGlobal('MessageChannel',function(){return channel;});
  const pending=compileInSandbox(new Uint8Array([4]),runtime,defaultPlayerOptions);
  const rejection=expect(pending).rejects.toMatchObject({code:'COMPILE_FAILED',message:expect.stringContaining('Loading assets 12/134). Waiting: Pending assets (1): costume stage/icon [image.png] Last compiler error: Extension initialization rejected')});
  await vi.waitFor(()=>expect(frame.onload).toBeTypeOf('function'));
  frame.onload!();frame.onload!();expect(frame.contentWindow.postMessage).toHaveBeenCalledOnce();
  channel.port1.onmessage({data:{ready:true}});
  channel.port1.onmessage({data:{progress:'Loading assets 12/134'}});
  channel.port1.onmessage({data:{diagnostic:'Extension initialization rejected'}});
  channel.port1.onmessage({data:{waiting:'Pending assets (1): costume stage/icon [image.png]'}});
  await vi.advanceTimersByTimeAsync(120000);await rejection;
  expect(frame.remove).toHaveBeenCalledOnce();
});
it('rejects corrupt, duplicate, traversing and executable-shadowing resources before creating a frame',async()=>{
  const {runtime,createElement}=await fixture(),data=new Uint8Array([1]);
  for (const resources of [
    [{path:'data.bin',data,sha256:'0'.repeat(64)}],
    [{path:'data.bin',data},{path:'data.bin',data}],
    [{path:'../data.bin',data}],
    [{path:'compiler.js',data}]
  ]) await expect(compileInSandbox(data,runtime,defaultPlayerOptions,undefined,resources)).rejects.toThrow();
  expect(createElement).not.toHaveBeenCalled();
});
it('cancels an active authoring frame and closes its channel',async()=>{
  const {runtime,frame}=await fixture(),controller=new AbortController();
  const pending=compileInSandbox(new Uint8Array([1]),runtime,defaultPlayerOptions,controller.signal);
  controller.abort();await expect(pending).rejects.toMatchObject({name:'AbortError'});
  expect(frame.remove).toHaveBeenCalledOnce();
});
it('validates resources before using a trusted alternative transport and retains browser fallback',async()=>{
  const {runtime,createElement}=await fixture(),data=new Uint8Array([7]),transport=vi.fn(async(_request:unknown)=>({json:'{}',files:[]}));
  vi.stubGlobal('document',undefined);
  await expect(compileInSandbox(data,runtime,defaultPlayerOptions,undefined,[{path:'../bad',data}],transport)).rejects.toMatchObject({code:'UNSAFE_PATH'});
  expect(transport).not.toHaveBeenCalled();
  await expect(compileInSandbox(data,runtime,defaultPlayerOptions,undefined,[{path:'local.bin',data}],transport)).resolves.toEqual({json:'{}',files:[]});
  expect(transport.mock.calls[0][0]).toMatchObject({bytes:data,resources:[{path:'local.bin',data}],runtime:{id:'gandi3'}});
  expect(createElement).not.toHaveBeenCalled();
  await expect(compileInSandbox(data,runtime,defaultPlayerOptions)).rejects.toMatchObject({code:'COMPILER_BROWSER_REQUIRED'});
});
