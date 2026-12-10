import {execFileSync} from 'node:child_process';
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
const root='test/fixtures/audio';mkdirSync(root,{recursive:true});
// Independently authored stereo tones; ffmpeg is a fixture authoring tool only.
const ffmpeg=process.argv[2]||'ffmpeg',files=[];
for(const [name,codec] of [['stereo.wav','pcm_s16le'],['stereo.mp3','libmp3lame'],['stereo.ogg','libvorbis'],['adpcm.wav','adpcm_ima_wav']]){
 execFileSync(ffmpeg,['-hide_banner','-loglevel','error','-y','-f','lavfi','-i','aevalsrc=0.4*sin(2*PI*440*t)|0.2*sin(2*PI*880*t):s=44100:d=0.1','-c:a',codec,root+'/'+name],{stdio:'pipe',windowsHide:true});
 files.push({name,sha256:createHash('sha256').update(readFileSync(root+'/'+name)).digest('hex')});
}
execFileSync(ffmpeg,['-hide_banner','-loglevel','error','-y','-f','lavfi','-i','sine=frequency=440:sample_rate=22050:duration=0.1','-c:a','libmp3lame',root+'/mono.mp3'],{stdio:'pipe',windowsHide:true});
files.push({name:'mono.mp3',sha256:createHash('sha256').update(readFileSync(root+'/mono.mp3')).digest('hex')});
writeFileSync(root+'/SOURCE.json',JSON.stringify({description:'Authored 0.1-second 44100 Hz stereo sine fixture, left 440 Hz at .4, right 880 Hz at .2. Generated with scripts/audio-fixture.mjs. No third-party recordings.',generator:execFileSync(ffmpeg,['-version'],{encoding:'utf8',windowsHide:true}).split('\n')[0],files},null,2)+'\n');
console.log(JSON.stringify(files));
