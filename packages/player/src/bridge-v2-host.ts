import {bridgeJSON,bridgeV2Operations,bridgeV2Timeout,randomBridgeId,validBridgeId,type BridgeCall,type BridgeEvent,type BridgeResult,type BridgeSnapshot} from '@gandi-packager/core/runtime-helpers';

export interface BridgeProvider {
  snapshot(): {capabilities:Partial<Pick<BridgeSnapshot['capabilities'],'account'|'componentUI'|'update'>>;account?:unknown;update?:unknown};
  subscribe(emit:(type:string,value:unknown,extra?:{dialogId?:string})=>void,stage:()=>BridgeSnapshot['stage']):()=>void;
  invoke(call:BridgeCall,signal:AbortSignal):Promise<Omit<BridgeResult,'requestId'>>;
}
declare global {interface Window {gandiHostBridgeV2?:BridgeProvider}}
export interface BridgeHostOptions {
  provider?:BridgeProvider;
  stage:{width:number;height:number}; visible:boolean;
  capabilities:BridgeSnapshot['capabilities'];
  initialize?():Promise<unknown>;
  invoke(call:BridgeCall,signal:AbortSignal):Promise<Omit<BridgeResult,'requestId'>>;
}
const fields=(input:any,keys:string[])=>input && typeof input==='object' && !Array.isArray(input) && Object.keys(input).every(key=>keys.includes(key));
export function validateBridgeCall(input:unknown):BridgeCall {
  const call:any=bridgeJSON(input);
  if(!fields(call,['requestId','operation','payload']) || !validBridgeId(call.requestId) || typeof call.operation!=='string')throw new Error('INVALID_ARGUMENT');
  const payload=call.payload;
  if(call.operation==='app.fullscreen'){
    if(!fields(payload,['enabled']) || typeof payload.enabled!=='boolean')throw new Error('INVALID_ARGUMENT');
  }else if(call.operation==='app.orientation'){
    if(!fields(payload,['mode']) || !['landscape','portrait','auto'].includes(payload.mode))throw new Error('INVALID_ARGUMENT');
  }else if(call.operation==='ui.setReady'){
    if(!fields(payload,['ready']) || typeof payload.ready!=='boolean')throw new Error('INVALID_ARGUMENT');
  }else if(['ui.configure','ui.commit','ui.cancel'].includes(call.operation)){
    const configure=call.operation==='ui.configure';
    if(!fields(payload,configure?['dialogId','layout']:['dialogId']) || !validBridgeId(payload.dialogId) || (configure && !payload.layout))throw new Error('INVALID_ARGUMENT');
  }else if(call.operation==='bridge.stage'){
    if(!fields(payload,['width','height']) || [payload.width,payload.height].some(value=>!Number.isFinite(value) || value<1 || value>8192))throw new Error('INVALID_ARGUMENT');
  }else if(payload!==undefined && payload!==null)throw new Error('INVALID_ARGUMENT');
  return call;
}

/** One project session, shared by its main realm and extension Worker relays. */
export function createBridgeSession(options:BridgeHostOptions) {
  const sessionId=randomBridgeId();
  let seq=0,closed=false;
  let stage={...options.stage},visible=options.visible;
  const listeners=new Set<(event:BridgeEvent)=>void>();
  type Task={controller:AbortController;promise:Promise<BridgeResult>;finish(result:BridgeResult):void;signature:string;observers:number};
  const tasks=new Map<string,Task>();
  const completed=new Map<string,{result:BridgeResult;signature:string}>(),seen=new Set<string>();
  const emit=(type:string,value:unknown,extra:{requestId?:string;dialogId?:string}={})=>{
    if(closed)return;
    const event:BridgeEvent={sessionId,seq:++seq,type,value:bridgeJSON(value),...extra};
    for(const listener of listeners){try{listener(structuredClone(event));}catch{}}
  };
  const detach=options.provider?.subscribe(emit,()=>({...stage}));
  const snapshot=():BridgeSnapshot=>{
    const extra=options.provider?.snapshot();
    return bridgeJSON({version:2,sessionId,seq,packaged:true,capabilities:{...extra?.capabilities,...options.capabilities},stage:{...stage},visible,
      ...(extra?.account?{account:extra.account}:{}),...(extra?.update?{update:extra.update}:{})});
  };
  const cancel=(id:string)=>{
    const task=tasks.get(id);if(!task)return;
    task.controller.abort();task.finish({requestId:id,status:'cancelled',code:'CANCELLED'});
  };
  const observe=(id:string,task:Task,signal?:AbortSignal):Promise<BridgeResult>=>{
    task.observers++;
    return new Promise(resolve=>{
      let settled=false;
      const finish=(result:BridgeResult)=>{
        if(settled)return;settled=true;task.observers--;signal?.removeEventListener('abort',abort);resolve(structuredClone(result));
      };
      const abort=()=>{
        finish({requestId:id,status:'cancelled',code:'CANCELLED'});if(task.observers===0)cancel(id);
      };
      signal?.addEventListener('abort',abort,{once:true});
      void task.promise.then(finish);
      if(signal?.aborted)abort();
    });
  };
  const request=(input:unknown,signal?:AbortSignal):Promise<BridgeResult>=>{
    if(closed)return Promise.reject(new Error('DISCONNECTED'));
    let call:BridgeCall;
    try{call=validateBridgeCall(input);}catch{return Promise.resolve({requestId:validBridgeId((input as any)?.requestId)?(input as any).requestId:'invalid',status:'failed',code:'INVALID_ARGUMENT'});}
    const id=call.requestId,signature=JSON.stringify({operation:call.operation,payload:call.payload??null},(_key,value)=>
      value && typeof value==='object' && !Array.isArray(value)?Object.fromEntries(Object.keys(value).sort().map(key=>[key,value[key]])):value);
    if(signal?.aborted)return Promise.resolve({requestId:id,status:'cancelled',code:'CANCELLED'});
    const prior=completed.get(id)||tasks.get(id);
    if(prior){
      if(prior.signature!==signature)return Promise.resolve({requestId:id,status:'failed',code:'REQUEST_ID_CONFLICT'});
      return 'result' in prior?Promise.resolve(structuredClone(prior.result)):observe(id,prior,signal);
    }
    if(seen.has(id))return Promise.resolve({requestId:id,status:'failed',code:'STALE_REQUEST'});
    if(tasks.size>=16 || seen.size>=4096)return Promise.resolve({requestId:id,status:'busy',code:'BUSY'});
    seen.add(id);
    const controller=new AbortController();
    let resolve!:(result:BridgeResult)=>void;
    const promise=new Promise<BridgeResult>(done=>{resolve=done;});
    const timer=setTimeout(()=>cancel(id),bridgeV2Timeout(call.operation));
    const finish=(result:BridgeResult)=>{
      if(!tasks.delete(id))return;clearTimeout(timer);
      completed.set(id,{result:structuredClone(result),signature});
      if(completed.size>128)completed.delete(completed.keys().next().value!);
      if(!closed && call.operation!=='bridge.snapshot')emit('operation.finished',result,{requestId:id});
      resolve(structuredClone(result));
    };
    const task:Task={controller,promise,finish,signature,observers:0};tasks.set(id,task);
    void Promise.resolve().then(async():Promise<BridgeResult>=>{
      await options.initialize?.();
      if(controller.signal.aborted)return {requestId:id,status:'cancelled',code:'CANCELLED'};
      if(!bridgeV2Operations.includes(call.operation))return {requestId:id,status:'unsupported',code:'UNSUPPORTED'};
      if(call.operation==='bridge.snapshot')return {requestId:id,status:'success',value:snapshot()};
      if(call.operation==='bridge.stage'){
        const next=call.payload as typeof stage;
        if(next.width!==stage.width || next.height!==stage.height){stage={...next};emit('stage.size',stage);}
        return {requestId:id,status:'success'};
      }
      const [group,action]=call.operation.split('.');
      const handler=group==='app'?options:options.provider;
      const supported=group==='app'?options.capabilities[action as 'fullscreen'|'orientation'|'close']:
        options.provider?.snapshot().capabilities[group==='ui'?'componentUI':group as 'account'|'update'];
      if(!handler || !supported)return {requestId:id,status:'unsupported',code:'UNSUPPORTED'};
      const result=await handler.invoke(call,controller.signal);
      const safe=bridgeJSON(result);
      if(!['success','cancelled','failed','unsupported','busy'].includes(safe.status) || (safe.code!==undefined && !/^[A-Z0-9_]{1,80}$/.test(safe.code)))throw new Error();
      if(controller.signal.aborted)return {requestId:id,status:'cancelled',code:'CANCELLED'};
      return {requestId:id,status:safe.status,...(safe.code?{code:safe.code}:{}),...(safe.value===undefined?{}:{value:safe.value})};
    }).then(finish,()=>finish({requestId:id,status:controller.signal.aborted?'cancelled':'failed',code:controller.signal.aborted?'CANCELLED':'OPERATION_FAILED'}));
    return observe(id,task,signal);
  };
  return {request,cancel,snapshot,emit,
    subscribe(listener:(event:BridgeEvent)=>void){listeners.add(listener);return ()=>{listeners.delete(listener);};},
    visibility(value:boolean){if(value!==visible){visible=value;emit('app.visibility',{visible});}},
    dispose(){if(closed)return;closed=true;detach?.();for(const [id,task] of tasks){cancel(id);task.finish({requestId:id,status:'cancelled',code:'CANCELLED'});}listeners.clear();completed.clear();seen.clear();}
  };
}

/** Dedicated port; page postMessage is used only by the source-checked handshake. */
export function serveBridgeV2(port:MessagePort,session:{request(input:BridgeCall,signal?:AbortSignal):Promise<BridgeResult>;subscribe(listener:(event:BridgeEvent)=>void):()=>void}) {
  let closed=false;const pending=new Map<string,AbortController>();
  const unsubscribe=session.subscribe(event=>{if(!closed)port.postMessage({type:'event',version:2,event});});
  port.onmessage=({data})=>{
    if(closed || data?.version!==2 || !validBridgeId(data.requestId))return;
    if(data.type==='cancel'){pending.get(data.requestId)?.abort();return;}
    if(data.type!=='call')return;
    if(Object.keys(data).some(key=>!['type','version','requestId','operation','payload'].includes(key)))return;
    const {requestId,operation,payload}=data;
    const input={requestId,operation,...(payload===undefined?{}:{payload})};
    if(pending.has(requestId))return;
    const controller=new AbortController();pending.set(requestId,controller);
    session.request(input,controller.signal).then(result=>{if(!closed)port.postMessage({type:'result',version:2,result});},()=>{
      if(!closed)port.postMessage({type:'result',version:2,result:{requestId,status:'failed',code:'DISCONNECTED'}});
    }).finally(()=>pending.delete(requestId));
  };
  port.start();
  return ()=>{if(closed)return;closed=true;unsubscribe();for(const task of pending.values())task.abort();pending.clear();port.close();};
}
