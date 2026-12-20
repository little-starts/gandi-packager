import {afterEach, describe, expect, it, vi} from 'vitest';
import {mkdtempSync, writeFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {parse, type DefaultTreeAdapterMap} from 'parse5';
import {zipSync, unzipSync} from 'fflate';
import {readStandaloneRuntime, standaloneDocument, standalonePlugin} from '../scripts/standalone-build';
import {build} from 'vite';
import react from '@vitejs/plugin-react';
import {embeddedRuntime} from '../src/embedded-runtime';
import {createPackager, sha256, type RuntimeManifest} from '../packages/core/src';

const temporary: string[] = [];
const data = new TextEncoder().encode('throw new Error("runtime must not run in the tool"); /* </script> */');
async function fixture() {
  const manifest: RuntimeManifest = {schemaVersion:1,id:'gandi3',version:'authored-test',entry:'runtime.js',capabilities:[],
    files:[{path:'runtime.js',sha256:await sha256(data)}],notices:'Test notice </script><script>alert(1)</script>',distribution:'review-required'};
  const directory = mkdtempSync(path.join(tmpdir(),'bp-standalone-')); temporary.push(directory);
  writeFileSync(path.join(directory,'manifest.json'),JSON.stringify(manifest));
  writeFileSync(path.join(directory,'runtime.js'),data);
  return {directory,manifest};
}
const nodes = (node: DefaultTreeAdapterMap['node']): DefaultTreeAdapterMap['element'][] => [
  ...('tagName' in node ? [node] : []), ...('childNodes' in node ? node.childNodes.flatMap(nodes) : [])
];
afterEach(() => {vi.restoreAllMocks(); for(const directory of temporary.splice(0)) rmSync(directory,{recursive:true});});

describe('standalone tool data boundary', () => {
  it('bundles the actual tool with CSS after Vite asset generation', async () => {
    const {directory}=await fixture();
    const result=await build({configFile:false,publicDir:false,plugins:[react(),standalonePlugin(directory)],logLevel:'silent',
      define:{'process.env.NODE_ENV':JSON.stringify('production')},
      build:{write:false,target:'es2020',cssCodeSplit:false,
        lib:{entry:'src/standalone.tsx',formats:['iife'],name:'StandaloneTest'},rollupOptions:{output:{inlineDynamicImports:true}}}});
    const output=Array.isArray(result)?result[0]:result;
    if(!('output' in output))throw new Error('Unexpected watcher');
    expect(output.output).toHaveLength(1);
    const artifact=output.output.find(item=>item.type==='asset');
    if(!artifact)throw new Error('Missing standalone document');
    const all=nodes(parse(String(artifact.source)));
    const styles=all.filter(x=>x.tagName==='link').map(x=>x.attrs.find(a=>a.name==='href')!.value);
    expect(styles).toHaveLength(1);
    expect(Buffer.from(styles[0].split(',')[1],'base64').toString()).toContain('.gp-app');
    expect(String(artifact.source)).toContain('Licenses and sources');
  },60000); // Includes parsing every installed native template as inline HTML.
  it('builds a deterministic archive and rejects altered runtime files before producing HTML', async () => {
    const {directory} = await fixture();
    const first = readStandaloneRuntime(directory);
    expect(readStandaloneRuntime(directory).archive).toEqual(first.archive);
    expect(unzipSync(first.archive)['runtime.js']).toEqual(data);
    writeFileSync(path.join(directory,'runtime.js'),'tampered');
    expect(() => readStandaloneRuntime(directory)).toThrow('checksum');
  });
  it('does not embed an unexpected tool from the default public runtime', async () => {
    const {directory,manifest} = await fixture();
    manifest.files = ['runtime.js','runtime.css','costume-tool.js','compiler-tool.js','compiler-tool.css','gandi-lighting.js','gandi-particles.js','gandi-physics.js']
      .map(file => ({path: file, sha256: manifest.files[0].sha256}));
    for (const {path: file} of manifest.files) writeFileSync(path.join(directory,file),data);
    manifest.tools = {costumes:'costume-tool.js',compiler:'compiler-tool.js'};
    writeFileSync(path.join(directory,'manifest.json'),JSON.stringify(manifest));
    expect(Object.keys(unzipSync(readStandaloneRuntime(directory,true).archive))).toHaveLength(8);
    manifest.files.push({path:'unexpected.js',sha256:manifest.files[0].sha256});
    writeFileSync(path.join(directory,'unexpected.js'),data);
    writeFileSync(path.join(directory,'manifest.json'),JSON.stringify(manifest));
    expect(() => readStandaloneRuntime(directory,true)).toThrow('Unexpected standalone runtime');
  });
  it.each(['../outside.js','/absolute.js','C:/absolute.js','a\\b.js'])('rejects unsafe runtime paths: %s', async name => {
    const {directory,manifest} = await fixture();
    manifest.files[0].path=name;writeFileSync(path.join(directory,'manifest.json'),JSON.stringify(manifest));
    expect(() => readStandaloneRuntime(directory)).toThrow();
  });
  it('keeps runtime and notices inert and emits no external executable/style dependencies', async () => {
    const {directory,manifest}=await fixture(); const {archive}=readStandaloneRuntime(directory);
    const output=standaloneDocument({script:'console.log("tool-only"); /* </script> */',styles:['body{color:red}'],manifest,archive,notices:'<img src=x onerror=alert(1)>'});
    const all=nodes(parse(output));
    const byId=(id:string)=>all.find(node=>node.attrs.some(attr=>attr.name==='id'&&attr.value===id))!;
    expect(JSON.parse((byId('standalone-runtime-manifest').childNodes[0] as DefaultTreeAdapterMap['textNode']).value)).toEqual(manifest);
    const scripts=all.filter(node=>node.tagName==='script'&&node.attrs.some(attr=>attr.name==='src'));
    expect(scripts).toHaveLength(1);
    expect(Buffer.from(scripts[0].attrs.find(attr=>attr.name==='src')!.value.split(',')[1],'base64').toString()).toContain('tool-only');
    expect(all.some(node=>node.tagName==='img')).toBe(false);
    for(const node of all)for(const attr of node.attrs)if(['src','href'].includes(attr.name))expect(attr.value).toMatch(/^data:/);
  });
  it('describes without decoding and prepares/exports offline without executing the runtime', async () => {
    const {directory,manifest}=await fixture();const {archive}=readStandaloneRuntime(directory);
    const encoded=vi.fn(()=>Buffer.from(archive).toString('base64'));
    const adapter=embeddedRuntime(manifest,encoded);
    expect(await adapter.describe!()).toEqual(manifest);expect(encoded).not.toHaveBeenCalled();
    const request=vi.spyOn(globalThis,'fetch').mockRejectedValue(new Error('Offline'));
    const engine=createPackager({runtimes:[adapter]});
    const input=await engine.inspect(new TextEncoder().encode('{"targets":[{"isStage":true}]}'));
    const prepared=await engine.prepare(input);
    const output=await engine.export(prepared,'zip-one-asset');
    expect(unzipSync(output.data)['runtime.js']).toEqual(data);
    expect(output.warnings).toHaveLength(1);
    await adapter.load(); expect(encoded).toHaveBeenCalledTimes(1);expect(request).not.toHaveBeenCalled();
  });
  it('keeps cancellation retryable and rejects corrupt embedded bytes during prepare', async () => {
    const {manifest}=await fixture();
    const encoded=()=>Buffer.from(zipSync({'runtime.js':new TextEncoder().encode('tampered')})).toString('base64');
    const adapter=embeddedRuntime(manifest,encoded);
    await expect(adapter.load(AbortSignal.abort())).rejects.toMatchObject({name:'AbortError'});
    const engine=createPackager({runtimes:[adapter]});
    await expect(engine.prepare(await engine.inspect(new TextEncoder().encode('{"targets":[]}')))).rejects.toMatchObject({code:'RUNTIME_INTEGRITY'});
  });
  it('rejects missing or undeclared archive entries', async () => {
    const {manifest}=await fixture();
    const adapter=embeddedRuntime(manifest,()=>Buffer.from(zipSync({'extra.js':data})).toString('base64'));
    await expect(adapter.load()).rejects.toMatchObject({code:'RUNTIME_MANIFEST'});
  });
});
