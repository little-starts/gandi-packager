import {readFileSync} from 'node:fs';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {DOMParser} from '@xmldom/xmldom';
import {zipSync, unzipSync} from 'fflate';
import {expect, it} from 'vitest';
import {createPackager, createElectronTarget, createLegacyAPI, defaultPlayerOptions, electronDistributions, parsePackagerSettings, serializePackagerSettings, sha256, type ElectronDistribution, type RuntimeBundle} from '../packages/core/src';
import {macOSIcon, macOSPlist} from '../packages/core/src/desktop/macos';
import {validateApplicationIcon} from '../packages/core/src/application-icon';
import {DesktopOptions, desktopLabel} from '../packages/ui/src/DesktopOptions';

const encode=(text:string)=>new TextEncoder().encode(text);
const decode=(bytes:Uint8Array)=>new TextDecoder().decode(bytes);
const plist='<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleName</key><string>Electron</string><key>LSUIElement</key><true/><key>LSEnvironment</key><dict><key>CFBundleName</key><string>nested</string></dict><key>ElectronAsarIntegrity</key><dict/></dict></plist>';
const icon=new Uint8Array(readFileSync(new URL('./fixtures/application-icon.png',import.meta.url)));
function values(bytes:Uint8Array) {
  const dict=new DOMParser().parseFromString(decode(bytes),'application/xml').getElementsByTagName('dict')[0];
  const nodes=Array.from(dict.childNodes).filter(node=>node.nodeType===1);
  return Object.fromEntries(nodes.flatMap((node,index)=>node.nodeName==='key'?[[node.textContent,nodes[index+1].textContent]]:[]));
}
async function fixture(architecture:'x64'|'arm64'='x64') {
  const files:any={LICENSE:encode('Authored license placeholder'),'LICENSES.chromium.html':encode('Authored notices'),
    'Electron.app/Contents/MacOS/Electron':[new Uint8Array([0xcf,0xfa,0xed,0xfe]),{os:3,attrs:0o100755<<16}],
    'Electron.app/Contents/Info.plist':encode(plist),'Electron.app/Contents/Resources/default_app.asar':new Uint8Array([1]),
    'Electron.app/Contents/_CodeSignature/CodeResources':encode('stale signature'),
    'Electron.app/Contents/Frameworks/Electron Framework.framework/Versions/Current':[encode('A'),{os:3,attrs:0o120755<<16}],
    'Electron.app/Contents/Frameworks/Electron Framework.framework/Versions/A/Electron Framework':[encode('unchanged framework'),{os:3,attrs:0o100755<<16}]};
  for(const suffix of ['',' (GPU)',' (Plugin)',' (Renderer)']) {
    const base=`Electron.app/Contents/Frameworks/Electron Helper${suffix}.app/Contents/`;
    files[base+'Info.plist']=encode(plist);
    files[base+`MacOS/Electron Helper${suffix}`]=[encode('authored helper'),{os:3,attrs:0o100755<<16}];
    files[base+'_CodeSignature/CodeResources']=encode('stale signature');
  }
  const bytes=zipSync(files);
  const distribution:ElectronDistribution={id:`electron-mac-${architecture}`,platform:'darwin',architecture,version:'22.3.27',url:'https://example.invalid/binary.zip',sha256:await sha256(bytes)};
  const script=encode('/* Authored runtime fixture, not launched. */');
  const runtime:RuntimeBundle={manifest:{schemaVersion:1,id:'scratch',version:'fixture',entry:'runtime.js',files:[{path:'runtime.js',sha256:await sha256(script)}],capabilities:['execution-options','packaged-runtime'],distribution:'verified',notices:'Authored runtime'},files:[{path:'runtime.js',data:script}]};
  return {files,bytes,distribution,runtime};
}
function modes(bytes:Uint8Array) {
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),result:Record<string,number>={};
  let at=view.getUint32(bytes.length-6,true);
  while(view.getUint32(at,true)===0x02014b50) {
    const size=view.getUint16(at+28,true),name=decode(bytes.subarray(at+46,at+46+size));
    result[name]=view.getUint32(at+38,true)>>>16;
    at+=46+size+view.getUint16(at+30,true)+view.getUint16(at+32,true);
  }
  return result;
}

it.each(['x64','arm64'] as const)('packages a %s bundle with original executable/link modes and shared host',async architecture=>{
  const {bytes,distribution,runtime}=await fixture(architecture);
  const target=createElectronTarget({distribution,fetchBinary:async()=>bytes,settings:{packageName:"A & 'B",version:'2.3.4'}});
  const api=createPackager({runtimes:[{id:'scratch',load:async()=>runtime}],targets:[target]});
  const prepared=await api.prepare(await api.inspect(encode(JSON.stringify({targets:[{isStage:true}]}))),{player:{title:'<Title & emoji 🎮>'},icon});
  const output=await api.export(prepared,target.id),files=unzipSync(output.data),root="A & 'B.app/Contents/",prefix=root+'Resources/app/';
  expect(files[root+"MacOS/A & 'B"]).toEqual(new Uint8Array([0xcf,0xfa,0xed,0xfe]));
  expect(files[prefix+'site/runtime.js']).toEqual(runtime.files[0].data);
  expect(decode(files[prefix+'main.cjs'])).toContain("window.loadURL('project://local/index.html')");
  const main=values(files[root+'Info.plist']);
  expect(main).toMatchObject({CFBundleExecutable:"A & 'B",CFBundleDisplayName:'<Title & emoji 🎮>',CFBundleVersion:'2.3.4',CFBundleIconFile:'application.icns',LSEnvironment:'CFBundleNamenested'});
  expect(main).not.toHaveProperty('ElectronAsarIntegrity');
  expect(main.CFBundleIdentifier).toMatch(/^org\.gandipackager\.app[0-9a-f]{24}$/);
  const archiveModes=modes(output.data);
  expect(archiveModes[root+"MacOS/A & 'B"]).toBe(0o100755);
  const link=root+'Frameworks/Electron Framework.framework/Versions/Current';
  expect(archiveModes[link]).toBe(0o120755);expect(decode(files[link])).toBe('A');
  for(const suffix of ['',' (GPU)',' (Plugin)',' (Renderer)']) {
    const helper=root+`Frameworks/A & 'B Helper${suffix}.app/Contents/`;
    expect(archiveModes[helper+`MacOS/A & 'B Helper${suffix}`]).toBe(0o100755);
    expect(values(files[helper+'Info.plist']).CFBundleExecutable).toBe(`A & 'B Helper${suffix}`);
  }
  expect(Object.keys(files).some(file=>file.includes('_CodeSignature/')||file.includes('default_app.asar')||file.startsWith('Electron.app/'))).toBe(false);
  expect(decode(files[root+'Resources/LICENSE'])).toBe('Authored license placeholder');
  expect(decode(files['MACOS-README.txt'])).toContain("'A & '\"'\"'B.app'");
  expect(output.warnings).toHaveLength(1);
  const icns=files[root+'Resources/application.icns'];
  expect(decode(icns.subarray(0,4))).toBe('icns');
  const chunks:Record<string,Uint8Array>={};for(let at=8;at<icns.length;){const length=new DataView(icns.buffer,icns.byteOffset).getUint32(at+4);chunks[decode(icns.subarray(at,at+4))]=icns.subarray(at+8,at+length);at+=length;}
  expect(Object.keys(chunks)).toEqual(['icp4','icp5','icp6','ic07','ic08','ic09','ic10']);expect(chunks.icp5).toEqual(icon);
  expect(JSON.parse(decode(files[prefix+'application.json'])).integration).toBeUndefined();
});

it('keeps mac targets in saved settings, legacy SDK and bilingual shared UI',async()=>{
  for(const distribution of electronDistributions.filter(item=>item.platform==='darwin')) {
    expect(parsePackagerSettings(serializePackagerSettings({player:defaultPlayerOptions,target:distribution.id,desktop:{}})).target).toBe(distribution.id);
    const html=renderToStaticMarkup(createElement(DesktopOptions,{locale:'zh',distribution,settings:{},onChange:()=>{},onFile:()=>{}}));
    expect(html).toContain('本地签名');expect(html).toContain('macOS 打包组件许可');expect(desktopLabel(distribution)).toContain('macOS');
    expect(renderToStaticMarkup(createElement(DesktopOptions,{locale:'en',distribution,settings:{},onChange:()=>{},onFile:()=>{}}))).toContain('sign locally');
  }
  const {bytes,distribution,runtime}=await fixture();
  const target=createElectronTarget({distribution,fetchBinary:async()=>bytes});
  const Legacy=createLegacyAPI({runtimes:[{id:'scratch',load:async()=>runtime}],targets:[target]});
  const pack=new Legacy.Packager();pack.project=await Legacy.loadProject(encode(JSON.stringify({targets:[{isStage:true}]})));pack.options.target=distribution.id;
  const files=unzipSync((await pack.package()).data);
  expect(files['Packaged Project.app/Contents/Resources/app/package.json']).toBeDefined();
});

it.each(['<plist><dict><key>x</key></dict></plist>','<plist><dict><key>x</key><string>a</string><key>x</key><string>b</string></dict></plist>','<plist><dict/><dict/></plist>','<plist><dict></plist>'])('rejects malformed plist metadata: %s',source=>{
  expect(()=>macOSPlist(encode(source),{CFBundleName:'Safe'})).toThrow();
});
it('rejects invalid XML text and corrupt icon dimensions explicitly',()=>{
  expect(()=>macOSPlist(encode(plist),{CFBundleName:'bad\0name'})).toThrowError();
  const changed=icon.slice();new DataView(changed.buffer).setUint32(16,31);
  expect(()=>macOSIcon({data:changed,mediaType:'image/png'})).toThrowError();
  expect(()=>macOSIcon({data:new Uint8Array([1,2,3]),mediaType:'image/x-icon'})).toThrowError();
});
it('rejects missing helpers on macOS',async()=>{
  const {files,distribution,runtime}=await fixture();
  const api=createPackager({runtimes:[{id:'scratch',load:async()=>runtime}]});
  const prepared=await api.prepare(await api.inspect(encode(JSON.stringify({targets:[{isStage:true}]}))));
  delete files['Electron.app/Contents/Frameworks/Electron Helper.app/Contents/Info.plist'];
  const bytes=zipSync(files),partial={...distribution,sha256:await sha256(bytes)};
  await expect(createElectronTarget({distribution:partial,fetchBinary:async()=>bytes}).export(prepared,{})).rejects.toMatchObject({code:'DESKTOP_LAYOUT'});
});
