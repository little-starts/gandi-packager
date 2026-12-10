import {bridgeJSON,bridgeV2Timeout,randomBridgeId,validBridgeId,type BridgeCall,type BridgeEvent,type BridgeResult,type BridgeSnapshot,type GandiBridgeV2} from '@gandi-packager/core/runtime-helpers';

/** Same bounded client in Window and Worker realms; domain failures always resolve. */
export function createBridgeV2Client() {
  let port:MessagePort|undefined,closed=false,sessionId:string|undefined,lastSeq=-1;
  let resolveReady!:()=>void,rejectReady!:(error:Error)=>void;
  const ready=new Promise<void>((resolve,reject)=>{resolveReady=resolve;rejectReady=reject;});
  void ready.catch(()=>{});
  const listeners=new Set<(event:BridgeEvent)=>void>();
  const tasks=new Map<string,{resolve:(value:BridgeResult)=>void;reject:(error:Error)=>void;cleanup():void;cancel():void}>();
  const dispose=()=>{
    if(closed)return;closed=true;clearTimeout(connectionTimer);rejectReady(new Error('DISCONNECTED'));
    for(const [id,task] of tasks){port?.postMessage({type:'cancel',version:2,requestId:id});task.cleanup();task.reject(new Error('DISCONNECTED'));}
    tasks.clear();listeners.clear();port?.close();
  };
  const connectionTimer=setTimeout(dispose,15000);
  const request=async(input:BridgeCall,signal?:AbortSignal):Promise<BridgeResult>=>{
    if(closed)throw new Error('DISCONNECTED');
    let call:BridgeCall;
    try{call=bridgeJSON(input);if(!call || Object.keys(call).some(key=>!['requestId','operation','payload'].includes(key)) || !validBridgeId(call.requestId) || typeof call.operation!=='string')throw new Error();}
    catch{return {requestId:validBridgeId(input?.requestId)?input.requestId:'invalid',status:'failed',code:'INVALID_ARGUMENT'};}
    // A cancelled relay must not enqueue a call after the main port eventually connects.
    if(signal?.aborted)return {requestId:call.requestId,status:'cancelled',code:'CANCELLED'};
    await ready;if(closed)throw new Error('DISCONNECTED');
    if(signal?.aborted)return {requestId:call.requestId,status:'cancelled',code:'CANCELLED'};
    if(tasks.has(call.requestId))return {requestId:call.requestId,status:'failed',code:'REQUEST_ID_IN_USE'};
    if(tasks.size>=16)return {requestId:call.requestId,status:'busy',code:'BUSY'};
    return new Promise((resolve,reject)=>{
      let cancelSent=false;
      const cancel=()=>{
        if(!tasks.has(call.requestId)||cancelSent)return;cancelSent=true;
        port?.postMessage({type:'cancel',version:2,requestId:call.requestId});
        tasks.delete(call.requestId);cleanup();
        resolve({requestId:call.requestId,status:'cancelled',code:'CANCELLED'});
      };
      const timer=setTimeout(()=>{
        tasks.delete(call.requestId);cleanup();port?.postMessage({type:'cancel',version:2,requestId:call.requestId});
        resolve({requestId:call.requestId,status:'cancelled',code:'TIMEOUT'});
      },bridgeV2Timeout(call.operation)+1000);
      const cleanup=()=>{clearTimeout(timer);signal?.removeEventListener('abort',cancel);};
      tasks.set(call.requestId,{resolve,reject,cleanup,cancel});signal?.addEventListener('abort',cancel,{once:true});
      port!.postMessage({type:'call',version:2,...call});
    });
  };
  const api:GandiBridgeV2=Object.freeze({version:2 as const,request,
    async snapshot(){
      const result=await request({requestId:'snapshot:'+randomBridgeId(),operation:'bridge.snapshot'});
      const snapshot=result.value as BridgeSnapshot;
      if(result.status!=='success' || snapshot?.version!==2 || typeof snapshot.sessionId!=='string' || !Number.isSafeInteger(snapshot.seq))throw new Error('DISCONNECTED');
      if(sessionId && snapshot.sessionId!==sessionId)throw new Error('DISCONNECTED');
      sessionId=snapshot.sessionId;return snapshot;
    },
    subscribe(listener:(event:BridgeEvent)=>void){if(closed)return ()=>{};listeners.add(listener);return ()=>{listeners.delete(listener);};}
  });
  return {api,request,dispose,
    cancel(id:string){
      tasks.get(id)?.cancel();
    },
    connect(next:MessagePort){
      if(closed || port){next.close();return false;}
      port=next;clearTimeout(connectionTimer);
      port.onmessage=({data})=>{
        if(data?.version!==2 || closed)return;
        if(data.type==='event'){
          let event:BridgeEvent;try{event=bridgeJSON(data.event);}catch{return;}
          if(typeof event.sessionId!=='string' || !Number.isSafeInteger(event.seq) || event.seq<1 || typeof event.type!=='string' ||
            (sessionId && sessionId!==event.sessionId) || event.seq<=lastSeq)return;
          sessionId=event.sessionId;lastSeq=event.seq;
          for(const listener of listeners){try{listener(structuredClone(event));}catch{/* Keep other observers connected. */}}
          return;
        }
        if(data.type!=='result')return;
        let result:BridgeResult;try{result=bridgeJSON(data.result);}catch{return;}
        if(!validBridgeId(result.requestId) || !['success','cancelled','failed','unsupported','busy'].includes(result.status))return;
        const task=tasks.get(result.requestId);if(!task)return;
        tasks.delete(result.requestId);task.cleanup();task.resolve(result);
      };
      port.onmessageerror=dispose;port.start();resolveReady();return true;
    }
  };
}
