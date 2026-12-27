import {installWebViewCompat} from './webview-compat';
installWebViewCompat();
import {zipSync} from 'fflate';
import {mergeElectronArchives} from './desktop/universal';
import {encodeProject,inspectBytes,unpackProject} from './project-data';
import type {ProgressEvent} from './types';
import {convertProjectAudio} from './audio-conversion';
import {decodeSB1} from './sb1';
import {analyzeProject} from './project-data';

// Trusted archive/audio/legacy codecs only. Project scripts remain data.
const scope=globalThis as any;
const progress=(event:ProgressEvent)=>scope.postMessage({kind:'progress',event});
scope.onmessage=async({data}:{data:{operation:string;input:any}})=>{
  try{
    const {operation,input}=data;let result:unknown;
    scope.postMessage({kind:'started',operation});
    if(operation==='inspect'){
      const bytes=input instanceof Blob?new Uint8Array(await input.arrayBuffer()):new Uint8Array(input);
      progress({phase:'read',completed:0,total:1,message:'extract-project'});
      const project=inspectBytes(bytes);
      if(project.format==='sb1'){
        const decoded=decodeSB1(bytes);
        Object.assign(project,decoded,{projectPath:'project.json',analysis:analyzeProject(decoded.json)});
      }
      progress({phase:'analyze',completed:1,total:1});
      result=project;
    }else if(operation==='project-archive'){
      progress({phase:'assets',completed:0,total:1,message:'archive-project'});
      result=encodeProject(input);
    }else if(operation==='convert-audio')result=await convertProjectAudio(input.project,input.settings,progress);
    else if(operation==='zip')result=zipSync(input.files,{level:input.level});
    else if(operation==='electron-universal')result=mergeElectronArchives(input.x64,input.arm64);
    else if(operation==='unzip')result=unpackProject(input.bytes,input.maximum ?? Number.POSITIVE_INFINITY);
    else throw new Error('Unknown project operation.');
    const buffers=new Set<ArrayBuffer>();
    const visit=(value:any)=>{
      if(value instanceof Uint8Array){buffers.add(value.buffer as ArrayBuffer);return;}
      if(value instanceof Map){for(const child of value.values())visit(child);return;}
      if(value && typeof value==='object')for(const child of Object.values(value))visit(child);
    };
    // Only these known result shapes contain file buffers; don't traverse user JSON.
    if(operation==='inspect'){const project=result as any;visit(project.original);visit(project.files);}
    else if(operation==='convert-audio'){const project=(result as any).project;visit(project.original);visit(project.files);}
    else visit(result);
    scope.postMessage({kind:'result',result},[...buffers]);
  }catch(cause:any){
    scope.postMessage({kind:'error',error:{name:cause?.name || 'Error',message:String(cause?.message || cause),code:cause?.code}});
  }
};
