import {installWebViewCompat} from '@gandi-packager/core/runtime-helpers';
installWebViewCompat();
import {zip} from 'fflate';
import {installGandiTheme} from './gandi-theme';
import {installBridgeV2Guest} from './bridge-v2-guest';
import {installGuestStorage} from './storage-guest';
import {installGuestClipboard} from './clipboard';

const storage=installGuestStorage();
addEventListener('pagehide',storage.dispose,{once:true});
addEventListener('pagehide',installGuestClipboard(),{once:true});
addEventListener('pagehide', installBridgeV2Guest(), {once:true});

interface ResourceAPI {
  read(path:string):Promise<ArrayBuffer>;
  readVerified(path:string):Promise<{bytes:ArrayBuffer;sha256?:string}>;
  url(path:string):Promise<string>;
}
declare global {interface Window {blockResources:ResourceAPI; __blockProjectBytes?:Promise<Uint8Array>; __blockProjectSHA256?:Promise<string|undefined>}}
const node=document.getElementById('gandi-packager-config')!;
const config=JSON.parse(node.textContent!);
const clearTheme=config.runtime.id==='gandi3'?installGandiTheme(config.presentation):()=>{};
addEventListener('pagehide',clearTheme,{once:true});
const requests=new Map<number,{resolve:(value:{bytes:ArrayBuffer;mediaType:string;sha256?:string})=>void;reject:(error:Error)=>void;timer:ReturnType<typeof setTimeout>}>();
let channel:MessagePort|undefined,sequence=0;
let connected!:()=>void;
let connectionFailed!:(error:Error)=>void;
let closed=false;
const ready=new Promise<void>((resolve,reject)=>{connected=resolve;connectionFailed=reject;});
const connectTimeout=setTimeout(()=>{
  closed=true;removeEventListener('message',connect);
  connectionFailed(new Error('Packaged resource host did not connect.'));
},15000);
const urls=new Set<string>();
const read=async(path:string)=>{
  await ready;
  if(closed)throw new Error('Player closed.');
  if (typeof path!=='string' || path.length>2048) throw new Error('Invalid resource name.');
  return new Promise<{bytes:ArrayBuffer;mediaType:string;sha256?:string}>((resolve,reject)=>{
    const id=++sequence;
    const timer=setTimeout(()=>{requests.delete(id);reject(new Error('Resource request timed out.'));},30000);
    requests.set(id,{resolve,reject,timer});
    channel!.postMessage({type:'read',id,path});
  });
};
const makeURL=(bytes:ArrayBuffer,type:string)=>{const url=URL.createObjectURL(new Blob([bytes],{type}));urls.add(url);return url;};
Object.defineProperty(window,'blockResources',{value:Object.freeze({
  read:async(path:string)=>(await read(path)).bytes,
  readVerified:async(path:string)=>{const resource=await read(path);return {bytes:resource.bytes,sha256:resource.sha256};},
  url:async(path:string)=>{const resource=await read(path);return makeURL(resource.bytes,resource.mediaType);}
}),writable:false,configurable:false});
const connect=(event:MessageEvent)=>{
  if (closed || event.source!==parent || event.data?.type!=='block-resources-connect' || event.data?.version!==1 || event.ports.length!==1 || channel) return;
  channel=event.ports[0];clearTimeout(connectTimeout);removeEventListener('message',connect);
  channel.onmessage=({data})=>{
    if (data?.type!=='resource') return;
    const request=requests.get(data.id);if(!request)return;
    requests.delete(data.id);clearTimeout(request.timer);
    if (data.bytes instanceof ArrayBuffer && typeof data.mediaType==='string') request.resolve({bytes:data.bytes,mediaType:data.mediaType,sha256:typeof data.sha256==='string'?data.sha256:undefined});
    else request.reject(new Error(typeof data.error==='string'?data.error:'Invalid resource response.'));
  };
  channel.start();connected();
};
addEventListener('message',connect);
parent.postMessage({type:'block-resources-listening',version:1},'*');
addEventListener('pagehide',()=>{closed=true;clearTimeout(connectTimeout);removeEventListener('message',connect);connectionFailed(new Error('Player closed.'));channel?.close();for(const request of requests.values()){clearTimeout(request.timer);request.reject(new Error('Player closed.'));}requests.clear();for(const url of urls)URL.revokeObjectURL(url);});

async function start() {
  const project=config.project;
  // Fetch small styles + runtime.js first so WebView2/host serves them immediately
  // (~150ms) and runtime JS parses/mounts VM in parallel while large project.sb3 reads.
  const stylesPromise=Promise.all((config.styles || []).map(async(path:string)=>{
    const href=await window.blockResources.url(path);
    const link=document.createElement('link');link.rel='stylesheet';link.href=href;
    await new Promise<void>((resolve,reject)=>{link.onload=()=>resolve();link.onerror=()=>reject(new Error('Stylesheet failed to load.'));document.head.append(link);});
  }));
  const entryURLPromise=window.blockResources.url(config.entry);
  const [, entryURL]=await Promise.all([stylesPromise, entryURLPromise]);
  // Start streaming project.sb3 right as runtime.js begins parsing & initializing VM.
  let resolveProjectSHA256!:(value:string|undefined)=>void;
  const projectSHA256Promise=new Promise<string|undefined>(resolve=>{resolveProjectSHA256=resolve;});
  const projectPromise:Promise<Uint8Array>=(async()=>{
    if (project.files) {
      resolveProjectSHA256(undefined);
      const files:Record<string,Uint8Array>=Object.create(null);
      // A stored archive preserves Gandi's orphan library files and unknown fields.
      // Fetch concurrency is bounded even for projects with thousands of resources.
      let next=0;
      await Promise.all(Array.from({length:Math.min(8,project.files.length)},async()=>{
        for(;;){const file=project.files[next++];if(!file)return;files[file.name]=new Uint8Array(await window.blockResources.read(file.resource));}
      }));
      return await new Promise<Uint8Array>((resolve,reject)=>zip(files,{level:0},(error,result)=>error?reject(error):resolve(result)));
    }
    try {
      const resource=await window.blockResources.readVerified(project.resource);
      resolveProjectSHA256(resource.sha256);
      return new Uint8Array(resource.bytes);
    } catch (error) {
      resolveProjectSHA256(undefined);
      throw error;
    }
  })();
  // Hand bytes directly to the player without an intermediate Blob + fetch copy.
  window.__blockProjectBytes=projectPromise;
  window.__blockProjectSHA256=projectSHA256Promise;
  projectPromise.catch(()=>{});
  await storage.ready;
  config.project={};
  node.textContent=JSON.stringify(config);
  const script=document.createElement('script');script.src=entryURL;
  script.onerror=()=>fail(new Error('Runtime script failed to load.'));document.body.append(script);
}
function fail(error:unknown) {
  const message=String((error as Error)?.message || error).slice(0,300);
  document.getElementById('player-root')!.textContent=message;
  parent.postMessage({type:'block-resources-error',message},'*');
}
void start().catch(fail);
if (window !== window.top && (location.origin === 'https://gandigame.localhost' || location.href === 'gandigame://localhost/game.html')) {
  addEventListener('keydown', event => {
    if (event.key === 'Escape' && !event.defaultPrevented) window.parent.postMessage('gandi-tauri-escape', location.protocol === 'https:' ? 'https://gandi.localhost' : '*');
  });
}
