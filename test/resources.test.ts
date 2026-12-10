import {describe,expect,it,vi} from 'vitest';
import {unzipSync,zipSync} from 'fflate';
import {createPackager,sha256,type RuntimeBundle} from '../packages/core/src';
import {resourceReader,serveResources} from '../packages/player/src/resource-host';

const bytes=new Uint8Array([0,1,2,254,255]);
const record=async()=>({path:'extras/a #?.bin',url:'extras/a%20%23%3F.bin',mediaType:'application/octet-stream',sha256:await sha256(bytes)});
describe('packaged resource boundary',()=>{
  it('never fetches undeclared names, absolute URLs or traversal requests',async()=>{
    const request=vi.fn(),read=resourceReader([await record()],'https://example.invalid/game/index.html',request);
    for(const path of ['../account','https://example.invalid/account','extras/../account','__proto__','extras/a%20%23%3F.bin'])await expect(read(path)).rejects.toThrow();
    expect(request).not.toHaveBeenCalled();
  });
  it('uses only a declared package URL without credentials or redirects and returns detached buffers',async()=>{
    const request=vi.fn<typeof fetch>(async()=>new Response(bytes));
    const read=resourceReader([await record()],'https://example.invalid/game/index.html',request);
    const first=await read('extras/a #?.bin');new Uint8Array(first.bytes)[0]=90;
    expect(new Uint8Array((await read('extras/a #?.bin')).bytes)).toEqual(bytes);
    expect(request).toHaveBeenCalledExactlyOnceWith('https://example.invalid/game/extras/a%20%23%3F.bin',{credentials:'omit',redirect:'error',referrerPolicy:'no-referrer'});
  });
  it.each(['../secret','https://other.invalid/asset','/secret','asset?token=secret','asset#part'])('rejects an escaping manifest URL: %s',async url=>{
    const request=vi.fn(),read=resourceReader([{...await record(),url}],'https://example.invalid/game/index.html',request);
    await expect(read('extras/a #?.bin')).rejects.toThrow();expect(request).not.toHaveBeenCalled();
  });
  it('rejects corrupt bytes and allows retry instead of caching a bad response',async()=>{
    const request=vi.fn().mockResolvedValueOnce(new Response(new Uint8Array([3]))).mockResolvedValueOnce(new Response(bytes));
    const read=resourceReader([await record()],'https://example.invalid/game/',request);
    await expect(read('extras/a #?.bin')).rejects.toThrow('checksum');
    expect(new Uint8Array((await read('extras/a #?.bin')).bytes)).toEqual(bytes);
    expect(request).toHaveBeenCalledTimes(2);
  });
  it('serves embedded bytes without requesting the network',async()=>{
    const request=vi.fn(),read=resourceReader([{...await record(),url:undefined,data:Buffer.from(bytes).toString('base64')}],'file:///game/index.html',request);
    expect(new Uint8Array((await read('extras/a #?.bin')).bytes)).toEqual(bytes);expect(request).not.toHaveBeenCalled();
  });
  it('only accepts resource messages on its dedicated port',async()=>{
    const channel=new MessageChannel(),read=vi.fn(async()=>({bytes:new ArrayBuffer(1),mediaType:'application/octet-stream'}));
    const close=serveResources(channel.port1,read);
    try {
      channel.port2.postMessage({type:'account:login',id:1,path:'known'});
      channel.port2.postMessage({type:'read',id:0,path:'known'});
      const result=new Promise(resolve=>{channel.port2.onmessage=event=>resolve(event.data);});
      channel.port2.postMessage({type:'read',id:2,path:'known'});
      await expect(result).resolves.toMatchObject({type:'resource',id:2});
      expect(read).toHaveBeenCalledOnce();
    }finally{close();channel.port2.close();}
  });
});

it('gives HTML, loose-file ZIP and single-project ZIP distinct complete layouts',async()=>{
  const entry=new TextEncoder().encode('window.test=true');
  const runtime:RuntimeBundle={manifest:{schemaVersion:1,id:'gandi3',version:'fixture',entry:'runtime.js',files:[{path:'runtime.js',sha256:await sha256(entry)}],capabilities:[],notices:'Authored fixture',distribution:'verified'},files:[{path:'runtime.js',data:entry}]};
  const api=createPackager({runtimes:[{id:'gandi3',load:async()=>runtime}],plugins:[{id:'data',files:async()=>[{path:'extras/a #?.bin',data:bytes}]}]});
  const project={targets:[{isStage:true}],unknown:{kept:true}};
  const input=await api.inspect(zipSync({'wrapped/project.json':new TextEncoder().encode(JSON.stringify(project)),'wrapped/orphan.bin':bytes}));
  const prepared=await api.prepare(input);
  let storageNamespace:string|undefined;
  for(const mode of ['html','zip','zip-one-asset']){
    const output=await api.export(prepared,mode);
    const files=mode==='html'?{'index.html':output.data}:unzipSync(output.data);
    const html=new TextDecoder().decode(files['index.html']);
    const config=JSON.parse(html.match(/<script id="block-host-config" type="application\/json">(.*?)<\/script>/s)![1]);
    expect(config.storageNamespace).toMatch(/^[a-f0-9]{64}$/);
    storageNamespace ??=config.storageNamespace;
    expect(config.storageNamespace).toBe(storageNamespace);
    expect(config.gameDocument).not.toContain(Buffer.from(entry).toString('base64'));
    if(mode==='html')expect(config.resources.every((item:any)=>typeof item.data==='string' && item.url===undefined)).toBe(true);
    else expect(config.resources.every((item:any)=>item.data===undefined && typeof item.url==='string')).toBe(true);
    const resource=config.resources.find((item:any)=>item.path==='extras/a #?.bin');
    expect(resource.sha256).toBe(await sha256(bytes));
    if(mode==='zip'){
      expect(files['project.sb3']).toBeUndefined();expect(files['project/wrapped/orphan.bin']).toEqual(bytes);
      expect(JSON.parse(new TextDecoder().decode(files['project/wrapped/project.json']))).toEqual(project);
    }else if(mode==='zip-one-asset'){
      expect(files['project/wrapped/project.json']).toBeUndefined();expect(unzipSync(files['project.sb3'])['wrapped/orphan.bin']).toEqual(bytes);
    }
  }
});
