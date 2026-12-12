import {createHash} from 'node:crypto';
import {expect,it} from 'vitest';
import {canonicalCompiledProgram,compiledProgramReceipt,preserveCompiledMetadata} from '../packages/core/src/compiled-program';
import {createPackager,inspect,sha256,type RuntimeBundle} from '../packages/core/src';

const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
const abi = 'gandi-compiled-program-3';
async function fixture() {
  const data = encode('authored-runtime'), hash = await sha256(data), vmRevision='sha256:'+hash;
  const runtime:RuntimeBundle = {manifest:{schemaVersion:1,id:'gandi3',version:'fixture',entry:'runtime.js',capabilities:['precompiled','scenes'],
    compiledRelease:{abi,vmRevision},files:[{path:'runtime.js',sha256:hash}],notices:'Authored fixture',distribution:'verified'},files:[{path:'runtime.js',data}]};
  const target = {id:'stage',name:'Stage',isStage:true,blocks:{},comments:{},variables:{},costumes:[],sounds:[]};
  const program = {abi,vmRevision,extensions:[],numericVariables:[],compilerOptions:{enabled:true,warpTimer:true},targets:[{
    id:'stage',name:'Stage',isStage:true,scripts:[{id:'flag',opcode:'event_whenflagclicked',startingFunction:'function*(){ throw new Error("must never evaluate during packaging"); }',procedures:{},fields:{},inputs:{},broadcastParams:[null,'参数'],executableHat:false}]
  }]};
  const json:any = {targets:[target],gandiCompiledProgram:program};
  const packager = createPackager({runtimes:[{id:'gandi3',load:async()=>runtime}]});
  return {runtime,json,program,packager};
}
it('uses sorted-key UTF-8 canonical JSON compatible with the VM digest, without evaluating sources',async()=>{
  const state = await fixture(), receipt = await compiledProgramReceipt(state.json,state.runtime.manifest);
  const canonical = canonicalCompiledProgram(state.program);
  expect(JSON.parse(canonical)).toEqual(state.program);
  expect(receipt?.digest).toBe(createHash('sha256').update(canonical).digest('hex'));
  const reordered = Object.fromEntries(Object.entries(state.program).reverse());
  expect(canonicalCompiledProgram(reordered)).toBe(canonical);
});
it('never accepts a compiled release without explicit runtime capability, ABI and build identity',async()=>{
  const {json,runtime} = await fixture();
  await expect(compiledProgramReceipt(json,{...runtime.manifest,capabilities:[]})).rejects.toMatchObject({code:'RUNTIME_CAPABILITY'});
  json.gandiCompiledProgram.abi='other';
  await expect(compiledProgramReceipt(json,runtime.manifest)).rejects.toMatchObject({code:'COMPILED_ABI_MISMATCH'});
  json.gandiCompiledProgram.abi=abi;json.gandiCompiledProgram.vmRevision='other';
  await expect(compiledProgramReceipt(json,runtime.manifest)).rejects.toMatchObject({code:'COMPILED_VM_MISMATCH'});
});
for (const [name,change] of Object.entries<(json:any)=>void>({
  blocks:j=>{j.targets[0].blocks.original={};}, comments:j=>{j.targets[0].comments.note={};},
  duplicate:j=>{j.gandiCompiledProgram.targets.push(j.gandiCompiledProgram.targets[0]);},
  wrongTarget:j=>{j.targets[0].name='Other';}, malformedScene:j=>{j.scenes=[{targets:1}];},
  script:j=>{j.gandiCompiledProgram.targets[0].scripts[0].procedures={bad:42};},
  absentProgram:j=>{j.gandiCompiledProgram=null;}, duplicateScripts:j=>{const scripts=j.gandiCompiledProgram.targets[0].scripts;scripts.push(scripts[0]);}
})) it(`rejects ${name} in a purported block-free release`,async()=>{
  const {json,runtime} = await fixture();change(json);
  await expect(compiledProgramReceipt(json,runtime.manifest)).rejects.toMatchObject({code:'INVALID_COMPILED_PROGRAM'});
});
it('bounds malformed and non-JSON canonical inputs',()=>{
  const cycle:any={};cycle.self=cycle;
  for (const value of [cycle,undefined,NaN,new Date(),new Array(1000001),[undefined],()=>{}]) expect(()=>canonicalCompiledProgram(value)).toThrow();
});
it('binds every web export to the imported program and its baked compiler options',async()=>{
  const {json,runtime,packager} = await fixture(), input = await inspect(encode(json));
  expect(input.analysis.targets).toBe(1);
  const trusted = {trustCompiledProgram:true};
  const prepared = await packager.prepare(input,trusted);
  expect(prepared.compiledProgram).toEqual(await compiledProgramReceipt(json,runtime.manifest));
  expect(prepared.options).toMatchObject({compiler:true,warpTimer:true});
  const html = new TextDecoder().decode((await packager.export(prepared,'html')).data);
  expect(html).toContain(prepared.compiledProgram!.digest);
  expect(input.json).toEqual(json);
  await expect(packager.prepare(input,{...trusted,player:{compiler:false}})).rejects.toMatchObject({code:'COMPILED_OPTIONS_MISMATCH'});
  await expect(packager.prepare(input,{...trusted,player:{warpTimer:false}})).rejects.toMatchObject({code:'COMPILED_OPTIONS_MISMATCH'});
});
it('refuses an imported compiled program unless the host opts in',async()=>{
  const {json,packager} = await fixture(), input = await inspect(encode(json));
  await expect(packager.prepare(input)).rejects.toMatchObject({code:'UNTRUSTED_COMPILED_PROGRAM'});
  await expect(packager.prepare(input,{trustCompiledProgram:false})).rejects.toMatchObject({code:'UNTRUSTED_COMPILED_PROGRAM'});
  await expect(packager.prepare(input,{trustCompiledProgram:'yes' as any})).rejects.toMatchObject({code:'INVALID_OPTION'});
  await expect(packager.prepare(input,{trustCompiledProgram:true})).resolves.toHaveProperty('compiledProgram');
});
it('refuses a forged manifest revision even when the program copies it',async()=>{
  const {json,runtime,packager} = await fixture();
  runtime.manifest.compiledRelease!.vmRevision='sha256:'+'0'.repeat(64);
  json.gandiCompiledProgram.vmRevision=runtime.manifest.compiledRelease!.vmRevision;
  await expect(packager.prepare(await inspect(encode(json)),{trustCompiledProgram:true})).rejects.toMatchObject({code:'RUNTIME_MANIFEST'});
});
it('accepts the Gandi entry-scene stub alongside root targets',async()=>{
  const {json,runtime}=await fixture();json.scenes=[{id:'entry',name:'Entry'}];
  expect(await compiledProgramReceipt(json,runtime.manifest)).toHaveProperty('digest');
});
it('preserves vendor metadata without restoring original target or legacy block graphs',()=>{
  const source={targets:[{id:'a',name:'Stage',isStage:true,vendor:42,blocks:{old:{}},comments:{old:{}}}],
    scenes:[{id:'second',vendor:'scene',targets:[{id:'b',vendor:'target',blocks:{old:{}}}]}],meta:{vendor:true}};
  const release={targets:[{id:'a',name:'Stage',isStage:true,blocks:{},comments:{}}],scenes:[{id:'second',targets:[{id:'b',blocks:{}}]}],meta:{vm:'candidate'}};
  const output=preserveCompiledMetadata(source,release);
  expect(output.targets[0]).toMatchObject({vendor:42,blocks:{},comments:{}});
  expect(output.scenes[0]).toMatchObject({vendor:'scene',targets:[{id:'b',vendor:'target',blocks:{}}]});
  expect(output.meta).toEqual({vendor:true,vm:'candidate'});
  expect(preserveCompiledMetadata({objName:'Stage',scripts:[['original']],children:[{scripts:['old']}]},release)).toEqual(release);
});
it('rejects precompilation against an old runtime and refuses to recompile a release',async()=>{
  const {json,runtime,packager}=await fixture();
  await expect(packager.prepare(await inspect(encode(json)),{precompile:true})).rejects.toMatchObject({code:'UNTRUSTED_COMPILED_PROGRAM'});
  await expect(packager.prepare(await inspect(encode(json)),{precompile:true,trustCompiledProgram:true})).rejects.toMatchObject({code:'RUNTIME_CAPABILITY'});
  runtime.manifest.tools={compiler:'compiler.js'};
  const data=encode('authored compiler'),file={path:'compiler.js',data};runtime.files.push(file);runtime.manifest.files.push({path:file.path,sha256:await sha256(data)});
  await expect(packager.prepare(await inspect(encode(json)),{precompile:true,trustCompiledProgram:true})).rejects.toMatchObject({code:'ALREADY_COMPILED'});
});
it('rejects conflicting or malformed precompile requests before loading any runtime',async()=>{
  const {json,runtime}=await fixture();delete json.gandiCompiledProgram;
  const input=await inspect(encode(json));let loads=0;
  const packager=createPackager({runtimes:[{id:'gandi3',load:async()=>{loads++;return runtime;}}]});
  await expect(packager.prepare(input,{precompile:true,player:{compiler:false}})).rejects.toMatchObject({code:'COMPILED_OPTIONS_MISMATCH'});
  await expect(packager.prepare(input,{precompile:'true' as any})).rejects.toMatchObject({code:'INVALID_OPTION'});
  expect(loads).toBe(0);
});
it('prunes replaced sound originals after precompile while retaining vendor assets',async()=>{
  const {json,runtime}=await fixture();
  const compiled=structuredClone(json);
  delete json.gandiCompiledProgram;
  json.targets[0].sounds=[{name:'bgm',assetId:'old-sound',md5ext:'old-sound.wav',dataFormat:'wav',rate:48000,sampleCount:10}];
  compiled.targets[0].sounds=[{name:'bgm',assetId:'new-sound',md5ext:'new-sound.wav',dataFormat:'wav',rate:48000,sampleCount:10}];
  runtime.manifest.tools={compiler:'compiler.js'};
  const compilerBytes=encode('authored compiler');
  runtime.files.push({path:'compiler.js',data:compilerBytes});
  runtime.manifest.files.push({path:'compiler.js',sha256:await sha256(compilerBytes)});
  const input=await inspect(encode(json));
  input.files.set('old-sound.wav',new Uint8Array([1,2,3]));
  input.files.set('vendor-extra.bin',new Uint8Array([9,8,7]));
  const packager=createPackager({
    runtimes:[{id:'gandi3',load:async()=>runtime}],
    authoringCompiler:async()=>({json:JSON.stringify(compiled),files:[{path:'new-sound.wav',data:new Uint8Array([4,5,6])}]})
  });
  const prepared=await packager.prepare(input,{precompile:true});
  expect(prepared.project.files.has('new-sound.wav')).toBe(true);
  expect(prepared.project.files.has('old-sound.wav')).toBe(false);
  expect(prepared.project.files.has('vendor-extra.bin')).toBe(true);
});
