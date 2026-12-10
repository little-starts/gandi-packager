import {afterEach,expect,it,vi} from 'vitest';
import {createProjectExtensionPlugin,projectExtensionURLs,projectExtensionManifestPath} from '../packages/core/src/project-extensions';
import {installProjectExtensions} from '../packages/gandi-runtime/src/project-extensions';
import {installEngineBundles} from '../packages/gandi-runtime/src/engine-bundles';
import {sha256,utf8} from '../packages/core/src/bytes';
import type {PreparationContext,RuntimeFile} from '../packages/core/src/types';

afterEach(()=>vi.restoreAllMocks());
const url='https://example.invalid/custom.js?revision=2';
const source=utf8.encode('globalThis.extensionShouldNeverExecute = true;');
const context=(json:any,signal?:AbortSignal)=>({project:{json},signal,onProgress:vi.fn()}) as unknown as PreparationContext;
async function collect(){
  const fetcher=vi.fn(async()=>new Response(source));
  const ctx=context({extensionURLs:{custom:url},gandi:{wildExtensions:{custom:{id:'custom',url}}}});
  const files=await createProjectExtensionPlugin({fetcher}).files!(ctx) as RuntimeFile[];
  return {fetcher,ctx,files};
}
function loader(files:RuntimeFile[]){
  const read=vi.fn(async(path:string)=>{const file=files.find(file=>file.path===path);if(!file)throw new Error('Resource is not packaged.');return new Uint8Array(file.data).buffer;});
  const rewrite=vi.fn(async(value:string)=>value),security={rewriteExtensionURL:rewrite};
  const vm={extensionManager:{securityManager:security}};
  const integration=installProjectExtensions(vm,{read});
  return {read,rewrite,security,vm,integration};
}

it('finds deduplicated serialized custom entry points across scenes without collecting ordinary links',()=>{
  expect(projectExtensionURLs({extensionURLs:{custom:url},gandi:{wildExtensions:{custom:{url}}},scenes:[{extensionURLs:{other:'https://other.invalid/e.js'}}],otherLink:'https://ignore.invalid/'})).toEqual([url,'https://other.invalid/e.js']);
  expect(()=>projectExtensionURLs({extensionURLs:{bad:'https://secret@example.invalid/a.js'}})).toThrow('Invalid project extension URL');
});
it('skips runtime-bundled engine scripts when the runtime declares bundled-engines',async()=>{
  const fetcher=vi.fn(async()=>new Response(source));
  const ctx={
    project:{json:{
      extensionURLs:{
        gandiParticles:'http://127.0.0.1:47654/static/gandi3/g3-dev/engine/gandi-particles.js',
        gandiLighting:'https://example.invalid/static/gandi3/0.1.0/engine/gandi-lighting.js',
        custom:url
      },
      gandi:{wildExtensions:{gandiParticles:{url:'http://127.0.0.1:47654/static/gandi3/g3-dev/engine/gandi-particles.js'}}}
    }},
    runtime:{manifest:{capabilities:['bundled-engines'],files:[{path:'gandi-particles.js'},{path:'gandi-lighting.js'}]}},
    onProgress:vi.fn()
  } as unknown as PreparationContext;
  const files=await createProjectExtensionPlugin({fetcher}).files!(ctx) as RuntimeFile[];
  expect(fetcher).toHaveBeenCalledExactlyOnceWith(url,{credentials:'omit',redirect:'error',signal:expect.any(AbortSignal)});
  expect(files).toHaveLength(2);
  const onlyBundled=await createProjectExtensionPlugin({fetcher}).files!({
    ...ctx,
    project:{json:{extensionURLs:{gandiParticles:'http://127.0.0.1:47654/static/gandi3/g3-dev/engine/gandi-particles.js'}}}
  } as unknown as PreparationContext);
  expect(onlyBundled).toEqual([]);
});
it('collects and hashes script bytes once, preserves project URLs and never evaluates code',async()=>{
  const {files,fetcher,ctx}=await collect();
  expect(fetcher).toHaveBeenCalledExactlyOnceWith(url,{credentials:'omit',redirect:'error',signal:expect.any(AbortSignal)});
  const manifest=JSON.parse(new TextDecoder().decode(files.find(file=>file.path===projectExtensionManifestPath)!.data));
  expect(manifest.extensions).toEqual([{url,path:`extensions/project/${await sha256(utf8.encode(url))}.js`,sha256:await sha256(source)}]);
  expect(files[0].data).toEqual(source);expect(ctx.project.json!.extensionURLs.custom).toBe(url);
  expect((globalThis as any).extensionShouldNeverExecute).toBeUndefined();
  expect(ctx.onProgress).toHaveBeenLastCalledWith(expect.objectContaining({done:true,completed:1,total:1}));
});
it('rewrites only packaged URLs for compiler and playback, verifies bytes and retains engine hook chaining',async()=>{
  const {files}=await collect(),f=loader(files),engines=installEngineBundles(f.vm as any,{read:f.read});
  const fetcher=globalThis.fetch;await f.integration.ready();
  const [first,second]=await Promise.all([f.security.rewriteExtensionURL(url),f.security.rewriteExtensionURL(url)]);
  expect(first).toBe(second);expect(first).toMatch(/^blob:/);
  expect(new Uint8Array(await (await fetch(first)).arrayBuffer())).toEqual(source);
  expect(f.read.mock.calls.filter(([path])=>path.endsWith('.js'))).toHaveLength(1);
  expect(await f.security.rewriteExtensionURL('https://other.invalid/a.js')).toBe('https://other.invalid/a.js');
  expect(globalThis.fetch).toBe(fetcher);expect((globalThis as any).extensionShouldNeverExecute).toBeUndefined();
  engines.dispose();f.integration.dispose();expect(f.security.rewriteExtensionURL).toBe(f.rewrite);
  await expect(fetch(first)).rejects.toThrow();
});
it('fails missing or corrupt packaged scripts without delegating them to network',async()=>{
  const {files}=await collect();
  for(const corrupt of [false,true]){
    const f=loader(corrupt?files.map(file=>file.path.endsWith('.js')?{...file,data:new Uint8Array([0])}:file):files.filter(file=>!file.path.endsWith('.js')));
    await expect(f.security.rewriteExtensionURL(url)).rejects.toThrow(corrupt?'corrupt':'not packaged');
    expect(f.rewrite).not.toHaveBeenCalled();f.integration.dispose();
  }
});
it('delivers bundled-library entry scripts larger than 2 MiB through the local runtime',async()=>{
  const data=utf8.encode('/*'+' '.repeat(4200000)+'*/');
  const files=await createProjectExtensionPlugin({fetcher:async()=>new Response(data)}).files!(context({extensionURLs:{custom:url}})) as RuntimeFile[];
  const f=loader(files);
  try{
    const local=await f.security.rewriteExtensionURL(url);
    const delivered=new Uint8Array(await(await fetch(local)).arrayBuffer());
    expect(delivered.byteLength).toBe(data.byteLength);expect(await sha256(delivered)).toBe(await sha256(data));
    expect(f.rewrite).not.toHaveBeenCalled();
  }finally{f.integration.dispose();}
});
it('tolerates absent optional manifests but rejects damaged manifests',async()=>{
  const empty=loader([]);expect(await empty.security.rewriteExtensionURL(url)).toBe(url);empty.integration.dispose();
  const bad=loader([{path:projectExtensionManifestPath,data:utf8.encode('{"version":2,"extensions":[]}')}]);
  await expect(bad.integration.ready()).rejects.toThrow('Invalid project extension manifest');bad.integration.dispose();
});
it('cancels ignored fetch promises and reports collection errors before compilation starts',async()=>{
  const controller=new AbortController(),fetcher=vi.fn(()=>new Promise<Response>(()=>{}));
  const pending=createProjectExtensionPlugin({fetcher}).files!(context({extensionURLs:{custom:url}},controller.signal));
  controller.abort();await expect(pending).rejects.toMatchObject({name:'AbortError'});
  const failing=vi.fn(async()=>new Response('no',{status:404}));
  await expect(createProjectExtensionPlugin({fetcher:failing}).files!(context({extensionURLs:{custom:url}}))).rejects.toMatchObject({code:'EXTENSION_DOWNLOAD',message:expect.stringContaining('HTTP 404')});
});
it('does not create late blobs or clobber subsequent hooks on disposal',async()=>{
  const {files}=await collect(),f=loader(files),create=vi.spyOn(URL,'createObjectURL');await f.integration.ready();
  let finish!:(bytes:ArrayBuffer)=>void;
  f.read.mockImplementation(()=>new Promise(resolve=>{finish=resolve;}));
  const pending=f.security.rewriteExtensionURL(url),later=vi.fn(async()=> 'later');
  await vi.waitFor(()=>expect(f.read).toHaveBeenCalledTimes(2));
  f.security.rewriteExtensionURL=later;f.integration.dispose();finish(source.slice().buffer);
  await expect(pending).rejects.toMatchObject({name:'AbortError'});expect(create).not.toHaveBeenCalled();expect(f.security.rewriteExtensionURL).toBe(later);
});
it('records precomputed import slices when analyzeImports is supplied and reuses host-verified hashes on prefetch',async()=>{
  const withImport=utf8.encode('async function load(){return import("./a.js");}');
  const start=new TextDecoder().decode(withImport).indexOf('import(');
  const argStart=start+'import('.length;
  const fetcher=vi.fn(async()=>new Response(withImport));
  const files=await createProjectExtensionPlugin({fetcher,analyzeImports:()=>[[start,argStart]]}).files!(context({extensionURLs:{custom:url}})) as RuntimeFile[];
  const manifest=JSON.parse(new TextDecoder().decode(files.find(file=>file.path===projectExtensionManifestPath)!.data));
  expect(manifest.extensions[0].imports).toEqual([[start,argStart]]);
  const read=vi.fn(async(path:string)=>{const file=files.find(f=>f.path===path);if(!file)throw new Error('Resource is not packaged.');return new Uint8Array(file.data).buffer;});
  const readVerified=vi.fn(async(path:string)=>{const file=files.find(f=>f.path===path);if(!file)throw new Error('Resource is not packaged.');return {bytes:new Uint8Array(file.data).buffer,sha256:file.sha256};});
  const security={rewriteExtensionURL:vi.fn(async(v:string)=>v)};
  const integration=installProjectExtensions({extensionManager:{securityManager:security}},{read,readVerified});
  integration.prefetch();
  await vi.waitFor(()=>expect(readVerified).toHaveBeenCalledOnce());
  const local=await security.rewriteExtensionURL(url);
  const registry=(globalThis as Record<symbol,unknown>)[Symbol.for('gandi-packager.projectExtensionImports')] as Map<string,[number,number][]>;
  expect(registry.get(local)).toEqual([[start,argStart]]);
  integration.dispose();
  expect(registry.has(local)).toBe(false);
});
