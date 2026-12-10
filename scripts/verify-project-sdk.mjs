import {spawnSync} from 'node:child_process';
import {readFileSync, mkdirSync, writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import {build} from 'esbuild';

const root=fileURLToPath(new URL('../',import.meta.url));
const checks=[];
for(const format of ['esm','cjs']){
  const errorEntry=`packages/core/dist/errors.${format==='esm'?'js':'cjs'}`;
  const isolated=await build({absWorkingDir:root,entryPoints:[errorEntry],bundle:true,write:false,metafile:true,platform:'browser',format:'esm'});
  assert.deepEqual(Object.keys(isolated.metafile.inputs),[errorEntry],'The browser error entry must have no authoring dependencies.');
  const load=format==='esm'?"import * as api from './packages/core/dist/index.js';import * as errors from './packages/core/dist/errors.js';":"const api=require('./packages/core/dist/index.cjs'),errors=require('./packages/core/dist/errors.cjs');";
  const source=load+`
    const assert=requireAssert;
    (async()=>{
      assert.equal(errors.PackagerError,api.PackagerError);
      const detail={field:'sample'},error=new errors.PackagerError('SAMPLE','Sample failure',detail);
      assert(error instanceof api.PackagerError);
      assert.equal(error.name,'PackagerError');assert.equal(error.code,'SAMPLE');assert.equal(error.details,detail);
      const cancelledErrors=new AbortController();cancelledErrors.abort();
      assert.throws(()=>errors.checkAbort(cancelledErrors.signal),error=>error.name==='AbortError');
      const bytes=new TextEncoder().encode(JSON.stringify({targets:[{isStage:true}],scenes:[{id:'other',future:42}]}));
      const original=bytes.slice();
      const project=await api.inspect(new Blob([bytes]));
      assert.equal(project.analysis.scenes,1);
      assert.deepEqual(project.original,original);
      const files={'project.json':bytes,'large.bin':new Uint8Array(8*1024*1024)};
      const archive=await api.zipFiles(files,undefined,0);
      const unpacked=await api.unzipFiles(archive);
      assert.deepEqual(unpacked['project.json'],original);
      assert.equal(unpacked['large.bin'].length,files['large.bin'].length);
      await assert.rejects(api.unzipFiles(archive,undefined,100),error=>error.code==='PROJECT_SIZE');
      const controller=new AbortController();
      let stage=false;
      await assert.rejects(api.inspect(archive,{signal:controller.signal,onProgress:event=>{
        if(event.message==='extract-project'){stage=true;controller.abort();}
      }}),error=>error.name==='AbortError');
      assert.equal(stage,true);
      assert.equal(archive.byteLength>0,true);
      assert.deepEqual(bytes,original);
      const retried=await api.inspect(archive);
      assert.equal(retried.files.get('large.bin').length,8*1024*1024);
      const runtimeBytes=new TextEncoder().encode('globalThis.authoredSdkFixture=true;');
      const legacy=api.createLegacyAPI({runtimes:[{id:'gandi3',load:async()=>({manifest:{schemaVersion:1,id:'gandi3',version:'sdk-fixture',entry:'runtime.js',
        capabilities:['scenes','execution-options','costume-texture-limit','packaged-runtime'],notices:'Authored SDK fixture; no VM execution claimed.',distribution:'verified',
        files:[{path:'runtime.js',sha256:await api.sha256(runtimeBytes)}]},files:[{path:'runtime.js',data:runtimeBytes}]})}]});
      const loaded=await legacy.loadProject(bytes),old=new legacy.Packager();old.project=loaded;old.options.target='zip-one-asset';old.options.stageWidth=800;old.options.maxTextureDimension=4096;
      const emptyAudio=[];old.addEventListener('audio-conversion',event=>emptyAudio.push(event.detail));
      old.options.app.windowTitle='Legacy SDK fixture';const progress=[];old.addEventListener('zip-progress',event=>progress.push(event.detail.progress));
      const result=await old.package(),output=await api.unzipFiles(result.data);
      assert.equal(result.filename,'Legacy SDK fixture.zip');assert.equal(progress.at(-1),1);
      assert.equal(emptyAudio.at(-1).progress,1);assert.equal(result.audioConversionStats.total,0);
      assert.deepEqual(result.audioConversionStats,old.audioConversionStats);assert.equal(result.costumeBakingStats.textureBytes,0);
      const html=new TextDecoder().decode(output['index.html']);
      const host=JSON.parse(html.split('<script id="block-host-config" type="application/json">')[1].split('</script>')[0]);
      const guest=JSON.parse(host.gameDocument.split('<script id="gandi-packager-config" type="application/json">')[1].split('</script>')[0]);
      assert.equal(guest.player.maxTextureDimension,4096);
      assert.deepEqual(JSON.parse(new TextDecoder().decode((await api.unzipFiles(output['project.sb3']))['project.json'])),JSON.parse(new TextDecoder().decode(bytes)));
      await assert.rejects(old.package(),error=>error.code==='PACKAGER_USED');
      const cancelled=await legacy.projectLoader.fromFile(bytes);cancelled.terminate();await assert.rejects(cancelled.promise,error=>error.name==='AbortError');
      assert.equal(Buffer.isBuffer(new legacy.Image('image/png',new Uint8Array([1,2,3])).readAsBuffer()),true);
      const {sb1Fixture}=await import('./test/fixtures/sb1.mjs');
      const sb1=sb1Fixture('ScratchV01',{compressed:true}),sb1Original=sb1.slice(),parsedSB1=await api.inspect(sb1);
      assert.equal(parsedSB1.format,'sb1');assert.equal(parsedSB1.analysis.targets,2);assert.equal(parsedSB1.files.has('0.wav'),true);
      assert.deepEqual(sb1,sb1Original);assert.deepEqual(parsedSB1.original,sb1Original);
      await assert.rejects(api.inspect(sb1Fixture('ScratchV02',{badRun:true})),error=>error.code==='INVALID_SB1');
      const sb1Controller=new AbortController();await assert.rejects(api.inspect(sb1,{signal:sb1Controller.signal,onProgress:event=>{if(event.message==='extract-project')sb1Controller.abort();}}),error=>error.name==='AbortError');
      const oldSB1=new legacy.Packager();oldSB1.project=await legacy.loadProject(sb1);assert.deepEqual(oldSB1.project.analysis.stageVariables,[{name:'progress',isCloud:false}]);
      const sb1Result=await oldSB1.package();assert.equal(sb1Result.audioConversion.converted,1);
      assert.equal(sb1Result.audioConversionStats.convertedPCM,1);assert.equal(sb1Result.audioConversionStats.convertedNative,0);
      const read=formatRead;
      const sound={assetId:'tone',md5ext:'tone.mp3',dataFormat:'mp3'};
      const audioArchive=await api.zipFiles({'project.json':new TextEncoder().encode(JSON.stringify({targets:[{isStage:true,sounds:[sound]}],scenes:[{targets:[{isStage:true,sounds:[sound]}]}]})),
        'tone.mp3':new Uint8Array(read('test/fixtures/audio/stereo.mp3'))});
      const audio=new legacy.Packager();audio.project=await legacy.loadProject(audioArchive);const conversions=[];
      audio.addEventListener('audio-conversion',event=>conversions.push(event.detail));
      const audioResult=await audio.package();assert.deepEqual(conversions.map(event=>event.progress),[0,1]);
      assert.equal(audioResult.audioConversion.references,2);assert.equal(conversions[0].stats.converted,0);
      assert.deepEqual(conversions.at(-1).stats,audioResult.audioConversionStats);assert.equal(audioResult.audioConversionStats.convertedPCM,1);
      const cancelledAudio=new legacy.Packager();cancelledAudio.project=audio.project;
      cancelledAudio.addEventListener('audio-conversion',()=>cancelledAudio.abort());
      await assert.rejects(cancelledAudio.package(),error=>error.name==='AbortError');
      console.log(JSON.stringify({format:'${format}',blob:true,store:true,boundedUnpack:true,cancelInWorker:true,retry:true,inputsIntact:true,legacyAPI:true,legacyLoaderCancellation:true,textureLimit:true,sb1:true,sb1Cancellation:true,sb1LegacyDefaultAudio:true,sb1MalformedMedia:true,legacyConversionEvents:true,legacyConversionStats:true,legacyAudioCancellation:true}));
    })().catch(error=>{console.error(error);process.exitCode=1;});
  `;
  const header=format==='esm'?"import requireAssert from 'node:assert/strict';import {readFileSync as formatRead} from 'node:fs';":"const requireAssert=require('node:assert/strict'),formatRead=require('node:fs').readFileSync;";
  // A child timeout also detects leaked worker threads keeping the SDK process alive.
  const result=spawnSync(process.execPath,['--input-type='+ (format==='esm'?'module':'commonjs'),'-e',header+source],{cwd:root,encoding:'utf8',timeout:30000});
  if(result.error || result.status!==0)throw new Error(`${format} SDK failed: ${result.error || result.stderr}`);
  checks.push({...JSON.parse(result.stdout.trim()),lightweightErrors:true,errorConstructorIdentity:true,errorEntryInputs:Object.keys(isolated.metafile.inputs)});
}
const hash=name=>createHash('sha256').update(readFileSync(new URL('../'+name,import.meta.url))).digest('hex');
const report={time:new Date().toISOString(),scope:'Built Node ESM and CJS SDK, real worker_threads; clean child exit within 30 seconds.',hashes:{esm:hash('packages/core/dist/index.js'),cjs:hash('packages/core/dist/index.cjs'),worker:hash('packages/core/generated/project-worker.js')},checks};
mkdirSync(new URL('../docs/verification/',import.meta.url),{recursive:true});
writeFileSync(new URL('../docs/verification/project-sdk.json',import.meta.url),JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify(report,null,2));
