import {readFileSync} from 'node:fs';
import {expect,it,vi} from 'vitest';
import {zipSync,unzipSync} from 'fflate';
import {Data,Format,NtExecutable,NtExecutableResource,Resource} from 'resedit';
import {createPackager,createElectronTarget,createLegacyAPI,LegacyImage,sha256,validateApplicationIcon,type RuntimeBundle} from '../packages/core/src';
import {decodeApplicationIcon,encodeIconPNG} from '../packages/core/src/desktop/icon-raster';

const png=new Uint8Array(readFileSync(new URL('./fixtures/application-icon.png',import.meta.url)));
function ico(){
  const file=new Data.IconFile();file.icons=[{data:Data.RawIconItem.from(png,32,32,32)}];return new Uint8Array(file.generate());
}
function bitmap(width=16,height=16){
  const data=new Uint8Array(40+width*height*4+Math.ceil(width/32)*4*height),view=new DataView(data.buffer);
  view.setUint32(0,40,true);view.setInt32(4,width,true);view.setInt32(8,height*2,true);view.setUint16(12,1,true);view.setUint16(14,32,true);
  return data;
}
async function fixture(binary=new Uint8Array(NtExecutable.createEmpty(false,false).generate()),platform:'win32'|'linux'='win32'){
  const encode=(value:unknown)=>new TextEncoder().encode(JSON.stringify(value)),script=encode({authored:true});
  const runtime:RuntimeBundle={manifest:{schemaVersion:1,id:'gandi3',version:'fixture',entry:'runtime.js',files:[{path:'runtime.js',sha256:await sha256(script)}],notices:'Authored runtime',distribution:'verified',capabilities:['execution-options','packaged-runtime']},files:[{path:'runtime.js',data:script}]};
  const archive=zipSync({[platform==='win32'?'electron.exe':'electron']:platform==='linux'?[binary,{os:3,attrs:0o100755<<16}]:binary,LICENSE:encode('Upstream notice')}),fetchBinary=vi.fn(async()=>archive);
  const distribution={id:'electron-test',platform,architecture:'x64' as const,version:'22.3.27',url:'https://example.invalid/runtime.zip',sha256:await sha256(archive)};
  const target=createElectronTarget({distribution,fetchBinary}),configuration={runtimes:[{id:'gandi3',load:async()=>runtime}],targets:[target]},api=createPackager(configuration);
  const input=await api.inspect(encode({targets:[{isStage:true,name:'Stage',costumes:[],sounds:[],blocks:{}}]}));
  return {api,input,target,fetchBinary,configuration};
}

it('identifies icon content independently of its file name and copies caller data',()=>{
  const input=png.slice(),validated=validateApplicationIcon(input);input[0]=0;
  expect(validated.mediaType).toBe('image/png');expect(validated.data).toEqual(png);
  expect(validateApplicationIcon(ico()).mediaType).toBe('image/x-icon');
});

it('rejects script/SVG, corrupt PNG checksums and invalid ICO bounds before runtime loading',async()=>{
  const f=await fixture(),load=vi.fn(),api=createPackager({runtimes:[{id:'gandi3',load}]});
  const broken=png.slice();broken[45]^=1;
  const overlap=ico();new DataView(overlap.buffer).setUint32(18,6,true);
  const tooMany=ico();new DataView(tooMany.buffer).setUint16(4,65535,true);
  for(const icon of [new TextEncoder().encode('<svg onload="alert(1)"/>'),broken,overlap,tooMany,new Uint8Array(4*1024*1024+1)]){
    await expect(api.prepare(f.input,{icon})).rejects.toMatchObject({code:'INVALID_ICON'});
  }
  expect(load).not.toHaveBeenCalled();
});

it.each(['html','zip','zip-one-asset'])('embeds the original local icon in %s without a network URL',async target=>{
  const f=await fixture(),prepared=await f.api.prepare(f.input,{icon:png}),artifact=await f.api.export(prepared,target);
  const html=new TextDecoder().decode(target==='html'?artifact.data:unzipSync(artifact.data)['index.html']);
  expect(html).toContain(`rel="icon" type="image/png" href="data:image/png;base64,${Buffer.from(png).toString('base64')}"`);
  const regular=await f.api.export(await f.api.prepare(f.input),'html');
  expect(new TextDecoder().decode(regular.data)).not.toContain('rel="icon"');
});

it.each([png,ico()])('installs PNG/ICO into the executable and preserves unrelated resource entries',async icon=>{
  const executable=NtExecutable.createEmpty(false,false),resources=NtExecutableResource.from(executable);
  resources.entries.push({type:24,id:1,lang:1033,codepage:0,bin:new TextEncoder().encode('<assembly>Authored manifest</assembly>').buffer});
  for(const lang of [0,1033])Resource.IconGroupEntry.replaceIconsForResource(resources.entries,1,lang,[Data.IconItem.from(bitmap())]);
  resources.outputResource(executable);
  const original=new Uint8Array(executable.generate()),f=await fixture(original),prepared=await f.api.prepare(f.input,{icon});
  const files=unzipSync((await f.target.export(prepared,{})).data),patched=NtExecutable.from(files['My project.exe']);
  const result=NtExecutableResource.from(patched),groups=Resource.IconGroupEntry.fromEntries(result.entries);
  expect(groups.map(group=>group.lang)).toEqual([0,1033]);
  for(const group of groups){const images=group.getIconItemsFromEntries(result.entries);expect(images).toHaveLength(1);expect(new Uint8Array((images[0] as Data.RawIconItem).bin)).toEqual(png);}
  expect(result.entries.find(entry=>entry.type===24)?.bin).toEqual(resources.entries.find(entry=>entry.type===24)?.bin);
  expect(patched.newHeader.optionalHeaderDataDirectory.get(Format.ImageDirectoryEntry.Certificate).size).toBe(0);
  const settings=JSON.parse(new TextDecoder().decode(files['resources/app/application.json']));
  expect(settings.icon).toMatch(/^application\.(png|ico)$/);expect(files['resources/app/'+settings.icon]).toEqual(icon);
  expect(new TextDecoder().decode(files['resources/app/main.cjs'])).toContain("['application.png', 'application.ico'].includes(settings.icon)");
  expect(original).toEqual(new Uint8Array(executable.generate()));
});

it('preserves both PNG and standard DIB frames in a multi-image ICO',async()=>{
  const file=new Data.IconFile();file.icons=[{data:Data.RawIconItem.from(png,32,32,32)},{data:Data.IconItem.from(bitmap())}];
  const icon=new Uint8Array(file.generate()),f=await fixture(),prepared=await f.api.prepare(f.input,{icon});
  const files=unzipSync((await f.target.export(prepared,{})).data),resources=NtExecutableResource.from(NtExecutable.from(files['My project.exe']));
  const images=Resource.IconGroupEntry.fromEntries(resources.entries)[0].getIconItemsFromEntries(resources.entries);
  expect(images).toHaveLength(2);expect(images[0].isRaw()).toBe(true);expect(images[1].isIcon()).toBe(true);
  expect((images[1] as Data.IconItem).bitmapInfo.width).toBe(16);
});

it('rejects forged nested DIB dimensions before a bitmap parser can allocate',()=>{
  const file=new Data.IconFile();file.icons=[{data:Data.IconItem.from(bitmap())}];const bytes=new Uint8Array(file.generate()),view=new DataView(bytes.buffer),start=view.getUint32(18,true);
  view.setInt32(start+4,0x7fffffff,true);expect(()=>validateApplicationIcon(bytes)).toThrowError(expect.objectContaining({code:'INVALID_ICON'}));
});

it('retains Linux executable permissions and local PNG bytes, converting ICO to PNG',async()=>{
  const f=await fixture(new Uint8Array([127,69,76,70]),'linux');
  const artifact=await f.target.export(await f.api.prepare(f.input,{icon:png}),{}),output=unzipSync(artifact.data);
  expect(output['resources/app/application.png']).toEqual(png);expect(output['My project']).toEqual(new Uint8Array([127,69,76,70]));
  const directory=new DataView(artifact.data.buffer,artifact.data.byteOffset,artifact.data.byteLength),central=directory.getUint32(artifact.data.length-22+16,true);
  expect(directory.getUint32(central+38,true)>>>16).toBe(0o100755);
  const converted=unzipSync((await f.target.export(await f.api.prepare(f.input,{icon:ico()}),{})).data);
  expect(decodeApplicationIcon(validateApplicationIcon(converted['resources/app/application.png']))).toEqual(decodeApplicationIcon(validateApplicationIcon(png)));
  expect(JSON.parse(new TextDecoder().decode(converted['resources/app/application.json'])).icon).toBe('application.png');
});

it('normalizes high-resolution Windows PNGs before resource editing and retains source web bytes',async()=>{
  const large=encodeIconPNG({width:1024,height:512,rgba:new Uint8Array(1024*512*4).fill(255)}),original=large.slice(),f=await fixture();
  const prepared=await f.api.prepare(f.input,{icon:large}),files=unzipSync((await f.target.export(prepared,{})).data);
  const resources=NtExecutableResource.from(NtExecutable.from(files['My project.exe'])),image=Resource.IconGroupEntry.fromEntries(resources.entries)[0].getIconItemsFromEntries(resources.entries)[0] as Data.RawIconItem;
  const embedded=decodeApplicationIcon(validateApplicationIcon(new Uint8Array(image.bin)));
  expect([embedded.width,embedded.height]).toEqual([256,256]);
  expect(files['resources/app/application.png']).toEqual(new Uint8Array(image.bin));
  const html=new TextDecoder().decode((await f.api.export(prepared,'html')).data);
  expect(html).toContain(Buffer.from(original).toString('base64'));expect(large).toEqual(original);
});

it('supports the old Image/app.icon calling convention through the same web and desktop pipeline',async()=>{
  const f=await fixture(),legacy=createLegacyAPI(f.configuration),project=await legacy.loadProject(f.input.original);
  for(const target of ['html','electron-test']){
    const packager=new legacy.Packager();packager.project=project;packager.options.target=target;
    packager.options.app.icon=new LegacyImage('image/png',png);
    const artifact=await packager.package();
    if(target==='html')expect(new TextDecoder().decode(artifact.data)).toContain('rel="icon"');
    else expect(unzipSync(artifact.data)['resources/app/application.png']).toEqual(png);
  }
});
