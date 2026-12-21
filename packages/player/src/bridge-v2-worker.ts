import {createBridgeV2Client} from './bridge-v2-client';

// Runs before upstream dispatch/extension loading, including when network proxy is disabled.
const client=createBridgeV2Client();
Object.defineProperty(globalThis,'gandiPackagerBridgeV2',{value:client.api,configurable:false,writable:false});
Object.defineProperty(globalThis,'blockPackagerBridgeV2',{value:client.api,configurable:false,writable:false});
const connect=(event:MessageEvent)=>{
  if(event.data?.type!=='block-bridge-v2-worker-connect' || event.data.version!==2 || event.ports.length!==1)return;
  event.stopImmediatePropagation();
  if(client.connect(event.ports[0]))removeEventListener('message',connect);
};
addEventListener('message',connect);
