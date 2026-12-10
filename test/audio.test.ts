import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {expect, it, vi} from 'vitest';
import {unzipSync, zipSync} from 'fflate';
import {assetMD5} from '../packages/core/src/asset-md5';
import {decodeAudio} from '../packages/core/src/audio-codecs';
import {decodeWave, encodeWave, resamplePCM} from '../packages/core/src/audio-pcm';
import {createLegacyAPI, createPackager, defaultPlayerOptions, parsePackagerSettings, serializePackagerSettings, sha256, validateAudioSettings, type RuntimeBundle} from '../packages/core/src';
const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
const fixture = (name: string) => new Uint8Array(readFileSync(new URL('./fixtures/audio/' + name, import.meta.url)));
async function setup() {
  const data=encode('Authored audio runtime fixture'),runtime:RuntimeBundle={manifest:{schemaVersion:1,id:'gandi3',version:'audio-fixture',entry:'runtime.js',capabilities:['scenes','execution-options','packaged-runtime'],
    distribution:'verified',notices:'Authored runtime, no VM execution claimed',files:[{path:'runtime.js',sha256:await sha256(data)}]},files:[{path:'runtime.js',data}]};
  const load=vi.fn(async()=>runtime),api=createPackager({runtimes:[{id:'gandi3',load}]});
  const sound={name:'Stereo tone',assetId:'original',md5ext:'original.mp3',dataFormat:'mp3',sampleCount:1,rate:1,custom:{keep:true}};
  const json={targets:[{isStage:true,sounds:[sound]}],scenes:[{id:'other',targets:[{isStage:true,sounds:[structuredClone(sound)]}]}],meta:{editor:'gandi3'}};
  const project=await api.inspect(encode(json));project.files.set('original.mp3',fixture('stereo.mp3'));return {api,load,project};
}

it('uses standard MD5 asset identifiers for padding boundaries and known digest vectors',()=>{
  for(const length of [0,1,3,55,56,63,64,65,1000]){
    const bytes=Uint8Array.from({length},(_,i)=>i%256);expect(assetMD5(bytes)).toBe(createHash('md5').update(bytes).digest('hex'));
  }
});

it.each(['stereo.wav','stereo.mp3','stereo.ogg','adpcm.wav'])('decodes actual authored %s stereo audio with bounded channels and measurable waveform',async name=>{
  const pcm=await decodeAudio(fixture(name));expect(pcm.sampleRate).toBe(44100);expect(pcm.channels).toHaveLength(2);
  expect(pcm.channels[0].length).toBeGreaterThanOrEqual(4400);expect(pcm.channels[0].length).toBeLessThan(6500);
  if (name === 'stereo.mp3') expect(pcm.channels[0]).toHaveLength(4410);
  const energy=pcm.channels.map(channel=>Math.sqrt(channel.reduce((sum,value)=>sum+value*value,0)/channel.length));
  expect(energy[0]).toBeGreaterThan(.20);expect(energy[0]).toBeLessThan(.32);expect(energy[1]).toBeGreaterThan(.10);expect(energy[1]).toBeLessThan(.18);
  const converted=decodeWave(encodeWave(resamplePCM(pcm,24000)));expect(converted.sampleRate).toBe(24000);expect(converted.channels[0].length).toBe(Math.round(pcm.channels[0].length*24000/44100));
});

it('resamples with anti-alias filtering while retaining DC and low-frequency energy',()=>{
  const samples=4800,signal=(frequency:number)=>({sampleRate:48000,channels:[Float32Array.from({length:samples},(_,i)=>Math.sin(2*Math.PI*frequency*i/48000))]});
  const rms=(values:Float32Array)=>Math.sqrt(values.slice(50,-50).reduce((sum,value)=>sum+value*value,0)/(values.length-100));
  expect(rms(resamplePCM(signal(1000),8000).channels[0])).toBeGreaterThan(.69);
  expect(rms(resamplePCM(signal(10000),8000).channels[0])).toBeLessThan(.01);
  expect([...resamplePCM({sampleRate:48000,channels:[new Float32Array(samples).fill(.25)]},16000).channels[0]].every(value=>Math.abs(value-.25)<.00001)).toBe(true);
});

it('trims MPEG-2 mono encoder delay to the original number of samples', async()=>{
  const pcm=await decodeAudio(fixture('mono.mp3'));expect(pcm.sampleRate).toBe(22050);expect(pcm.channels).toHaveLength(1);expect(pcm.channels[0]).toHaveLength(2205);
});

it.each([32,64])('converts IEEE float%d WAVE without treating float bit patterns as integer PCM',bits=>{
  const raw=new Uint8Array(44+bits/8*3),view=new DataView(raw.buffer),header=encodeWave({sampleRate:22050,channels:[Float32Array.of(-.5,0,.5)]});
  raw.set(header.subarray(0,44));view.setUint32(4,raw.length-8,true);view.setUint16(20,3,true);view.setUint32(28,22050*bits/8,true);view.setUint16(32,bits/8,true);view.setUint16(34,bits,true);view.setUint32(40,raw.length-44,true);
  [-.5,0,.5].forEach((sample,i)=>bits===32?view.setFloat32(44+i*4,sample,true):view.setFloat64(44+i*8,sample,true));
  expect([...decodeWave(raw).channels[0]]).toEqual([-.5,0,.5]);
  bits===32?view.setFloat32(44,NaN,true):view.setFloat64(44,Infinity,true);expect(()=>decodeWave(raw)).toThrow(/non-finite/);
});

it('validates RIFF boundaries, unsupported encodings, malformed ADPCM predictors and sample allocation before decoding',async()=>{
  const wav=fixture('stereo.wav');expect(()=>decodeWave(wav.subarray(0,50))).toThrow();
  const changed=wav.slice();new DataView(changed.buffer).setUint32(4,0xffffffff,true);expect(()=>decodeWave(changed)).toThrow();
  const invalid=encodeWave({sampleRate:48000,channels:[Float32Array.of(.5)]});new DataView(invalid.buffer).setUint16(20,99,true);expect(()=>decodeWave(invalid)).toThrow();
  const adpcm=fixture('adpcm.wav'),position=Buffer.from(adpcm).indexOf('data')+8;adpcm[position+2]=99;expect(()=>decodeWave(adpcm)).toThrow();
  await expect(decodeAudio(Uint8Array.of(1,2,3))).rejects.toThrow();await expect(decodeAudio(new Uint8Array(32*1024*1024+1))).rejects.toThrow();
});

it('converts deduplicated sounds across inactive scenes in a real worker, preserves caller data and packages updated metadata/bytes in all web layouts',async()=>{
  const {api,project}=await setup(),before=structuredClone(project),progress:string[]=[];
  const prepared=await api.prepare(project,{audio:{enabled:true,sampleRate:24000},onProgress:event=>{if(event.message==='convert-audio')progress.push(event.completed+'/'+event.total);}});
  expect(prepared.audioConversion).toMatchObject({converted:1,references:2,inputBytes:fixture('stereo.mp3').length});expect(progress).toEqual(['0/1','1/1']);expect(project).toEqual(before);
  const first=prepared.project.json!.targets[0].sounds[0],second=prepared.project.json!.scenes[0].targets[0].sounds[0];expect(first).toEqual(second);
  expect(first).toMatchObject({dataFormat:'wav',format:'',rate:24000,custom:{keep:true}});
  const wave=prepared.project.files.get(first.md5ext)!;expect(first.assetId).toBe(createHash('md5').update(wave).digest('hex'));expect(decodeWave(wave).channels[0]).toHaveLength(first.sampleCount);
  expect(prepared.project.files.has('original.mp3')).toBe(false);
  const archive=unzipSync(prepared.archive);expect(archive[first.md5ext]).toEqual(wave);expect(JSON.parse(new TextDecoder().decode(archive['project.json']))).toEqual(prepared.project.json);
  for(const target of ['html','zip','zip-one-asset']){const artifact=await api.export(prepared,target);expect(artifact.audioConversion).toEqual(prepared.audioConversion);expect(artifact.data.length).toBeGreaterThan(0);}
});

it('retains originals still referenced by vendor data or block arrays and supports a nested project directory',async()=>{
  const {api,project}=await setup();project.projectPath='project/project.json';project.files=new Map([['project/project.json',encode(project.json)],['project/original.mp3',fixture('stereo.mp3')]]);
  project.json!.vendor={paths:['original.mp3'],sounds:['arbitrary vendor metadata']};
  const prepared=await api.prepare(project,{audio:{enabled:true,sampleRate:48000}}),sound=prepared.project.json!.targets[0].sounds[0];
  expect(prepared.project.files.has('project/original.mp3')).toBe(true);expect(prepared.project.files.has('project/'+sound.md5ext)).toBe(true);
});

it('updates Gandi library sound entries and deletes unreferenced originals instead of retaining duplicate audio',async()=>{
  const {api,project}=await setup();
  project.json!.gandi={library:{version:1,folders:[],entries:[
    {id:'lib-sound',name:'Stereo tone',folder:'',type:'sound',assetId:'original',dataFormat:'mp3',md5ext:'original.mp3',meta:{rate:1,sampleCount:1}},
    {id:'lib-img',name:'Icon',folder:'',type:'image',assetId:'img1',dataFormat:'svg',md5ext:'img1.svg'}
  ]}};
  const prepared=await api.prepare(project,{audio:{enabled:true,sampleRate:24000}});
  const sound=prepared.project.json!.targets[0].sounds[0];
  const libSound=prepared.project.json!.gandi.library.entries[0];
  expect(libSound).toMatchObject({assetId:sound.assetId,md5ext:sound.md5ext,dataFormat:'wav',meta:{rate:24000,sampleCount:sound.sampleCount}});
  expect(prepared.project.files.has('original.mp3')).toBe(false);
  expect(prepared.project.files.has(sound.md5ext)).toBe(true);
});

it.each([false, true])('converts actual Scratch 2 audio through the worker (numbered wrapped archive: %s), preserving legacy metadata and caller bytes', async archived => {
  const {api} = await setup(), sound = {soundName: 'Old stereo', soundID: 0, md5: 'original.mp3', rate: 1, sampleCount: 1, format: 'mp3', custom: {keep: true}};
  const json = {objName: 'Stage', costumes: [], sounds: [sound], children: []};
  const bytes = fixture('stereo.mp3');
  const input = await api.inspect(archived ? zipSync({'wrapper/project.json': encode(json), 'wrapper/0.mp3': bytes}) : encode(json));
  const before = structuredClone(input), prepared = await api.prepare(input, {audio: {enabled: true, sampleRate: 24000}, resolveAsset: async () => bytes});
  expect(input).toEqual(before); expect(prepared.audioConversion).toMatchObject({converted: 1, references: 1, inputBytes: bytes.length});
  const archive = unzipSync(prepared.archive), output = JSON.parse(new TextDecoder().decode(archive['project.json'])).sounds[0];
  expect(output).toMatchObject({soundName: 'Old stereo', rate: 24000, sampleCount: 2400, format: '', custom: {keep: true}});
  const pcm = decodeWave(archive[output.soundID + '.wav']);
  expect(pcm.sampleRate).toBe(24000); expect(pcm.channels).toHaveLength(2); expect(pcm.channels[0]).toHaveLength(2400);
  expect(output.md5).toBe(createHash('md5').update(archive[output.soundID + '.wav']).digest('hex') + '.wav');
  if (archived) expect(archive['wrapper/0.mp3']).toEqual(bytes);
});

it('leaves audio bytes and metadata unchanged when disabled; invalid configuration fails before runtime loading',async()=>{
  const {api,project,load}=await setup(),before=structuredClone(project);
  expect((await api.prepare(project,{audio:{enabled:false,sampleRate:48000}})).project).toEqual(before);
  load.mockClear();for(const value of [{enabled:'true',sampleRate:48000},{enabled:true,sampleRate:0},{enabled:true,sampleRate:48000,url:'never fetch'}]){
    await expect(api.prepare(project,{audio:value as any})).rejects.toMatchObject({code:'AUDIO_SETTINGS'});
  }expect(load).not.toHaveBeenCalled();expect(project).toEqual(before);
});

it('terminates actual conversion work on cancellation, leaves the source intact and can retry successfully',async()=>{
  const {api,project,load}=await setup(),before=structuredClone(project),controller=new AbortController();let reached=false;
  await expect(api.prepare(project,{audio:{enabled:true,sampleRate:48000},signal:controller.signal,onProgress:event=>{if(event.message==='convert-audio'&&!event.completed){reached=true;controller.abort();}}})).rejects.toMatchObject({name:'AbortError'});
  expect(reached).toBe(true);expect(load).not.toHaveBeenCalled();expect(project).toEqual(before);expect((await api.prepare(project,{audio:{enabled:true,sampleRate:48000}})).audioConversion?.converted).toBe(1);
});

it('migrates the old audio default and sample-rate modifier, retains disabled modifiers and invokes conversion through the old API',async()=>{
  const audio={enabled:true,sampleRate:22050},settings={player:defaultPlayerOptions,target:'html',desktop:{},audio};
  expect(parsePackagerSettings(serializePackagerSettings(settings)).audio).toEqual(audio);
  expect(parsePackagerSettings('{"bakeAudio":true,"bakeExtensions":false,"audioSampleRate":22050}').audio).toEqual(audio);
  expect(parsePackagerSettings('{"bakeAudio":false,"bakeExtensions":false,"audioSampleRate":96000}').audio).toEqual({enabled:false,sampleRate:96000});
  expect(validateAudioSettings()).toEqual({enabled:false,sampleRate:48000});
  const {api,project}=await setup(),runtime=(await api.prepare(project)).runtime,legacy=createLegacyAPI({runtimes:[{id:'gandi3',load:async()=>runtime}]});
  const loaded=await legacy.loadProject((await api.prepare(project)).archive),old=new legacy.Packager();old.project=loaded;old.options.audioSampleRate=22050;
  expect((await old.package()).audioConversion).toMatchObject({converted:1,references:2});
});
