import {createBridgeV2Client} from './bridge-v2-client';
import {serveBridgeV2} from './bridge-v2-host';
import type {GandiBridgeV2} from '@gandi-packager/core/runtime-helpers';

declare global {interface Window {gandiPackagerBridgeV2?:GandiBridgeV2;blockBridgeV2Workers?:{attachWorker(worker:Worker):()=>void}}}
export function installBridgeV2Guest() {
  const client=createBridgeV2Client(),workers=new Set<()=>void>();
  Object.defineProperty(window,'gandiPackagerBridgeV2',{value:client.api,configurable:true,writable:false});
  Object.defineProperty(window,'blockPackagerBridgeV2',{value:client.api,configurable:true,writable:false});
  Object.defineProperty(window,'blockBridgeV2Workers',{value:Object.freeze({attachWorker(worker:Worker){
    const channel=new MessageChannel();
    const stop=serveBridgeV2(channel.port1,{request:client.request,subscribe:client.api.subscribe});
    let disposed=false;
    const dispose=()=>{if(disposed)return;disposed=true;stop();worker.removeEventListener('error',dispose);workers.delete(dispose);};
    workers.add(dispose);worker.addEventListener('error',dispose);
    worker.postMessage({type:'block-bridge-v2-worker-connect',version:2},[channel.port2]);
    return dispose;
  }}),configurable:true,writable:false});
  const connect=(event:MessageEvent)=>{
    if(event.source!==parent || event.data?.type!=='block-bridge-v2-connect' || event.data.version!==2 || event.ports.length!==1)return;
    if(client.connect(event.ports[0]))removeEventListener('message',connect);
  };
  addEventListener('message',connect);parent.postMessage({type:'block-bridge-v2-listening',version:2},'*');
  return ()=>{
    removeEventListener('message',connect);for(const stop of workers)stop();client.dispose();
    if(window.gandiPackagerBridgeV2===client.api){delete window.gandiPackagerBridgeV2;delete window.blockBridgeV2Workers;Reflect.deleteProperty(window,'blockPackagerBridgeV2');}
  };
}
