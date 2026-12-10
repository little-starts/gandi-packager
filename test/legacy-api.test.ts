import {expect,it,vi,afterEach} from 'vitest';
import {zipSync,unzipSync} from 'fflate';
import {createLegacyAPI,LegacyImage,sha256,type RuntimeBundle} from '../packages/core/src/index';

const encode=(value:unknown)=>new TextEncoder().encode(JSON.stringify(value));
const stage={isStage:true,name:'Stage',variables:{score:['score',42],cloud:['☁ count',0,true]},comments:{notice:{text:'authored fixture'}},costumes:[],sounds:[],blocks:{},lists:{},broadcasts:{}};
const fixture=()=>encode({targets:[stage],scenes:[{id:'one',targets:[stage]},{id:'two',targets:[{...stage,name:'Other'}]}],extensions:[],future:{value:42}});
async function bundle():Promise<RuntimeBundle> {
  const data=new TextEncoder().encode('globalThis.authoredLegacyRuntime=true;');
  return {manifest:{schemaVersion:1,id:'gandi3',version:'authored-fixture',entry:'runtime.js',files:[{path:'runtime.js',sha256:await sha256(data)}],
    capabilities:['scenes','execution-options','packaged-runtime'],notices:'Authored test runtime',distribution:'verified'},files:[{path:'runtime.js',data}]};
}
const api=(load=vi.fn(bundle))=>createLegacyAPI({runtimes:[{id:'gandi3',load}]});
afterEach(()=>vi.unstubAllGlobals());

it('adapts legacy analysis through the trusted host for direct and task loaders without changing archive bytes',async()=>{
  const adapted:string[]=[];
  const legacy=createLegacyAPI({runtimes:[{id:'gandi3',load:bundle}]},{analyze(project,analysis){
    expect(project.json?.future.value).toBe(42);
    return {...analysis,extensions:adapted,extensionIds:['host-metadata']};
  }});
  const direct=await legacy.loadProject(fixture()),task=await legacy.projectLoader.fromFile(fixture()),loaded=await task.promise;
  adapted.push('changed after return');
  for(const result of [direct,loaded]){
    expect(result.analysis.extensions).toEqual([]);expect(result.analysis.extensionIds).toEqual(['host-metadata']);
    expect(JSON.parse(new TextDecoder().decode(unzipSync(new Uint8Array(result.arrayBuffer))['project.json']))).toEqual(JSON.parse(new TextDecoder().decode(fixture())));
  }
});

it('propagates trusted analysis failures and checks cancellation before returning loaded data',async()=>{
  const controller=new AbortController();
  const legacy=createLegacyAPI({runtimes:[{id:'gandi3',load:bundle}]},{analyze(_project,analysis){controller.abort();return analysis;}});
  await expect(legacy.loadProject(fixture(),undefined,controller.signal)).rejects.toMatchObject({name:'AbortError'});
  const failed=createLegacyAPI({runtimes:[{id:'gandi3',load:bundle}]},{analyze(){throw new Error('Host analysis failed');}});
  await expect(failed.loadProject(fixture())).rejects.toThrow('Host analysis failed');
});

it('includes declared wild extension identities from inactive scenes in shared analysis',async()=>{
  const project=JSON.parse(new TextDecoder().decode(fixture()));
  project.scenes[1].gandi={wildExtensions:{fallback:{url:'https://example.invalid/a.js'},stored:{id:'authoredExtension',url:'https://example.invalid/b.js'}}};
  const loaded=await api().loadProject(encode(project));
  expect(loaded.analysis.extensionIds).toEqual(['authoredExtension','fallback']);
});

it('supports legacy load/assign/configure/package with shared assets and all mapped execution options',async()=>{
  const load=vi.fn(bundle),legacy=api(load),progress=vi.fn();
  const project=await legacy.loadProject(fixture(),progress);
  expect(load).not.toHaveBeenCalled();expect(project.type).toBe('sb3');
  expect(project.analysis.stageVariables).toEqual([{name:'score',isCloud:false},{name:'☁ count',isCloud:true}]);
  expect(project.analysis.stageComments).toEqual(['authored fixture']);
  const packager=new legacy.Packager();packager.project=project;
  Object.assign(packager.options,{target:'zip-one-asset',stageWidth:800,stageHeight:450,framerate:24,maxClones:Infinity,turbo:true,resizeMode:'stretch',showPauseButton:false});
  packager.options.compiler.enabled=false;packager.options.compiler.warpTimer=true;packager.options.app.windowTitle='Legacy <fixture>';
  const events:number[]=[];packager.addEventListener('zip-progress',event=>events.push((event as CustomEvent).detail.progress));
  const output=await packager.package(),files=unzipSync(output.data),html=new TextDecoder().decode(files['index.html']);
  const host=JSON.parse(html.match(/<script id="block-host-config" type="application\/json">(.*?)<\/script>/s)![1]);
  const guest=JSON.parse(host.gameDocument.match(/<script id="gandi-packager-config" type="application\/json">(.*?)<\/script>/s)![1]);
  expect(host.showPauseButton).toBe(false);expect(guest.player.showPauseButton).toBe(false);
  expect(guest.player).toMatchObject({title:'Legacy <fixture>',width:800,height:450,framerate:24,maxClones:'unlimited',turbo:true,compiler:false,warpTimer:true,resizeMode:'stretch'});
  expect(JSON.parse(new TextDecoder().decode(unzipSync(files['project.sb3'])['project.json']))).toEqual(JSON.parse(new TextDecoder().decode(fixture())));
  expect(events.at(-1)).toBe(1);expect(progress).toHaveBeenCalled();expect(load).toHaveBeenCalledTimes(1);
  await expect(packager.package()).rejects.toMatchObject({code:'PACKAGER_USED'});
});

it('uses the current loaded archive when callers replace bytes and permits reuse in separate packagers',async()=>{
  const legacy=api(),project=await legacy.loadProject(fixture());
  const changed={targets:[{...stage,variables:{newScore:['new score',99]}}]};
  project.arrayBuffer=new Uint8Array(zipSync({'project.json':encode(changed)})).buffer;
  for(let i=0;i<2;i++){
    const packager=new legacy.Packager();packager.project=project;packager.options.target='zip';
    const files=unzipSync((await packager.package()).data);
    expect(JSON.parse(new TextDecoder().decode(files['project/project.json']))).toEqual(changed);
  }
});

it('uses the actual old texture setting in all output configurations and refuses an old runtime that cannot implement it',async()=>{
  const runtime=await bundle(),legacy=api(vi.fn(async()=>runtime)),project=await legacy.loadProject(fixture());
  const old=new legacy.Packager();old.project=project;old.options.maxTextureDimension=4096;old.options.bakeAudio=false;
  await expect(old.package()).rejects.toMatchObject({code:'RUNTIME_CAPABILITY'});
  runtime.manifest.capabilities.push('costume-texture-limit');
  for(const target of ['html','zip','zip-one-asset']){
    const packager=new legacy.Packager();packager.project=project;packager.options.maxTextureDimension=4096;packager.options.target=target;packager.options.bakeAudio=false;
    const output=await packager.package(),html=new TextDecoder().decode(target==='html'?output.data:unzipSync(output.data)['index.html']);
    const host=JSON.parse(html.match(/<script id="block-host-config" type="application\/json">(.*?)<\/script>/s)![1]);
    const guest=JSON.parse(host.gameDocument.match(/<script id="gandi-packager-config" type="application\/json">(.*?)<\/script>/s)![1]);
    expect(guest.player.maxTextureDimension).toBe(4096);
  }
});

it('cancels a URL task during a pending download',async()=>{
  let requestSignal:AbortSignal|undefined;
  vi.stubGlobal('fetch',vi.fn((_url:string,{signal}:{signal:AbortSignal})=>new Promise((_resolve,reject)=>{
    requestSignal=signal;signal.addEventListener('abort',()=>reject(new DOMException('cancelled','AbortError')),{once:true});
  })));
  const legacy=api(),task=await legacy.projectLoader.fromURL('https://example.invalid/project.sb3');
  expect(requestSignal?.aborted).toBe(false);task.terminate();
  await expect(task.promise).rejects.toMatchObject({name:'AbortError'});expect(requestSignal?.aborted).toBe(true);
});

it('settles cancellation when a trusted asset resolver ignores its signal',async()=>{
  const project={targets:[{...stage,costumes:[{md5ext:'pending.svg'}]}]};
  let resolveStarted!:()=>void;
  const started=new Promise<void>(resolve=>{resolveStarted=resolve;});
  const legacy=createLegacyAPI({runtimes:[{id:'gandi3',load:bundle}]},{resolveAsset:()=>{resolveStarted();return new Promise(()=>{});}});
  const task=await legacy.projectLoader.fromFile(encode(project));await started;task.terminate();
  await expect(task.promise).rejects.toMatchObject({name:'AbortError'});
});

it('honors abort-before-start and abort during preparation without producing an artifact',async()=>{
  const runtime=await bundle();let packager:InstanceType<ReturnType<typeof api>['Packager']>;
  const load=vi.fn(async(signal?:AbortSignal)=>{packager.abort();expect(signal?.aborted).toBe(true);return runtime;});
  const legacy=api(load),project=await legacy.loadProject(fixture());
  packager=new legacy.Packager();packager.project=project;packager.abort();
  await expect(packager.package()).rejects.toMatchObject({name:'AbortError'});expect(load).not.toHaveBeenCalled();
  packager=new legacy.Packager();packager.project=project;
  await expect(packager.package()).rejects.toMatchObject({name:'AbortError'});expect(load).toHaveBeenCalledTimes(1);
});

it('downloads missing assets during load and retains inactive scenes without initializing the runtime',async()=>{
  const source=JSON.parse(new TextDecoder().decode(fixture()));source.scenes[1].targets[0].costumes=[{md5ext:'authored.svg'}];
  const resolve=vi.fn(async()=>new TextEncoder().encode('<svg/>')),load=vi.fn(bundle);
  const legacy=createLegacyAPI({runtimes:[{id:'gandi3',load}]},{resolveAsset:resolve});
  const project=await legacy.loadProject(encode(source));
  expect(resolve).toHaveBeenCalledTimes(1);expect(load).not.toHaveBeenCalled();
  expect(unzipSync(new Uint8Array(project.arrayBuffer))['authored.svg']).toEqual(new TextEncoder().encode('<svg/>'));
});

it('rejects unsupported/unknown options before runtime loading instead of pretending to apply them',async()=>{
  const load=vi.fn(bundle),legacy=api(load),project=await legacy.loadProject(fixture());
  for(const change of [
    (o:any)=>{o.resizeMode='unknown';},(o:any)=>{o.showPauseButton='false';},
    (o:any)=>{o.custom={js:'throw Error("never executed")'};},(o:any)=>{o.compiler.misspelled=true;}
  ]){
    const packager=new legacy.Packager();packager.project=project;change(packager.options);
    await expect(packager.package()).rejects.toMatchObject({code:expect.stringMatching(/UNSUPPORTED|INVALID/)});
  }
  expect(load).not.toHaveBeenCalled();
});

it('keeps instance defaults independent and preserves cross-module loaded-object compatibility',async()=>{
  const legacy=api(),first=new legacy.Packager(),second=new legacy.Packager();first.options.compiler.enabled=false;
  expect(second.options.compiler.enabled).toBe(true);expect(legacy.Packager.DEFAULT_OPTIONS().compiler.enabled).toBe(true);
  const other=api();second.project=await other.loadProject(fixture());
  expect((await second.package()).type).toBe('text/html');
  expect(legacy.Packager.getWindowTitleFromFileName('project.name.sb3')).toBe('project.name');
  expect(legacy.Packager.getDefaultPackageNameFromFileName(' My Project.sb3')).toBe('my-project');
});

it('copies image bytes, supports data URLs and leaves archive input bytes attached',async()=>{
  const bytes=new Uint8Array([1,2,3]),image=new LegacyImage('image/png',bytes);bytes[0]=9;
  expect(image.readAsBuffer()[0]).toBe(1);expect(image.readAsURL()).toBe('data:image/png;base64,AQID');
  const input=zipSync({'project.json':fixture()}),before=input.slice();await api().loadProject(input);expect(input).toEqual(before);
});
