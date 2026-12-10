import {expect,it,vi} from 'vitest';
import {zipSync,unzipSync} from 'fflate';
import {inspect,createPackager,sha256,zipFiles,unzipFiles,type RuntimeBundle} from '../packages/core/src/index';
import {projectArchive} from '../packages/core/src/project';

const encode=(value:unknown)=>new TextEncoder().encode(JSON.stringify(value));
it('inspects Blob and typed-array inputs in real workers without detaching caller data or losing wrapped vendor files',async()=>{
  const json={targets:[{isStage:true}],scenes:[{id:'dormant',unknown:{keep:42}}],gandi:{assets:[]}};
  const data=new Uint8Array([0,1,255]),bytes=zipSync({'wrapped/project.json':encode(json),'wrapped/unused.bin':data});
  for(const input of [bytes,new Blob([bytes])]){
    const project=await inspect(input);expect(project.json).toEqual(json);expect(project.analysis.scenes).toBe(1);
    expect(project.files.get('wrapped/unused.bin')).toEqual(data);
    const archive=await projectArchive(project);expect(unzipSync(archive)['wrapped/unused.bin']).toEqual(data);
    expect(project.original).toEqual(bytes);
  }
  expect(bytes.byteLength).toBeGreaterThan(0);expect(data).toEqual(new Uint8Array([0,1,255]));
});
it('cancels after the actual worker announces archive inspection, with no late analysis result',async()=>{
  const bytes=zipSync({'project.json':encode({targets:[]}),'large.bin':new Uint8Array(32*1024*1024)});
  const pending=new AbortController(),progress:string[]=[];
  const result=inspect(bytes,{signal:pending.signal,onProgress:event=>{
    progress.push(event.message || event.phase);if(event.message==='extract-project')pending.abort();
  }});
  await expect(result).rejects.toMatchObject({name:'AbortError'});
  expect(progress).toContain('extract-project');expect(progress).not.toContain('analyze');
  expect(bytes.byteLength).toBeGreaterThan(0);
});
it('cancels STORE reconstruction during preparation and can retry without changing the inspected project',async()=>{
  const project=await inspect(encode({targets:[],future:{value:42}}));
  project.files.set('large.bin',new Uint8Array(16*1024*1024));
  const data=encode('authored runtime'),runtime:RuntimeBundle={manifest:{schemaVersion:1,id:'gandi3',version:'test',entry:'runtime.js',capabilities:[],files:[{path:'runtime.js',sha256:await sha256(data)}],notices:'Authored',distribution:'verified'},files:[{path:'runtime.js',data}]};
  const api=createPackager({runtimes:[{id:'gandi3',load:async()=>runtime}]}),pending=new AbortController();
  await expect(api.prepare(project,{signal:pending.signal,onProgress:event=>{if(event.message==='archive-project')pending.abort();}})).rejects.toMatchObject({name:'AbortError'});
  const prepared=await api.prepare(project);expect(unzipSync(prepared.archive)['large.bin']).toHaveLength(16*1024*1024);
  expect(project.files.get('project.json')).toEqual(encode({targets:[],future:{value:42}}));
});
it('settles cancellation of a source that ignores its signal, discarding late data',async()=>{
  const pending=new AbortController();let complete!:(bytes:Uint8Array)=>void;
  const progress=vi.fn(),result=inspect({name:'stalled',read:()=>new Promise(resolve=>{complete=resolve;})},{signal:pending.signal,onProgress:progress});
  pending.abort();await expect(result).rejects.toMatchObject({name:'AbortError'});
  complete(encode({targets:[]}));await Promise.resolve();expect(progress).toHaveBeenCalledOnce();
});
it.each([0,6] as const)('runs ZIP level %s and bounded unpack in workers and preserves input bytes after cancellation',async level=>{
  const files={'project.json':encode({targets:[]}),'zeros.bin':new Uint8Array(512*1024)};
  const archive=await zipFiles(files,undefined,level);expect(await unzipFiles(archive)).toEqual(files);
  await expect(unzipFiles(archive,undefined,100)).rejects.toMatchObject({code:'PROJECT_SIZE'});
  const pending=new AbortController(),result=unzipFiles(archive,pending.signal);pending.abort();
  await expect(result).rejects.toMatchObject({name:'AbortError'});expect(archive.byteLength).toBeGreaterThan(0);
  expect(files['zeros.bin']).toHaveLength(512*1024);
});
it('retains structured format errors across the worker boundary',async()=>{
  await expect(inspect(new Uint8Array([80,75,0,0]))).rejects.toMatchObject({code:'INVALID_ZIP'});
  await expect(inspect(zipSync({'../project.json':encode({targets:[]})}))).rejects.toMatchObject({code:'UNSAFE_PATH'});
  await expect(inspect(encode({wrong:42}))).rejects.toMatchObject({code:'INVALID_PROJECT'});
});
