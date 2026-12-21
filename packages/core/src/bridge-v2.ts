export const bridgeV2Operations = ['bridge.snapshot','bridge.stage','app.fullscreen','app.orientation','app.close',
  'account.login','account.logout','account.refresh','update.check','update.download','update.cancel','update.restart',
  'ui.setReady','ui.configure','ui.commit','ui.cancel'] as const;
export type BridgeOperation = typeof bridgeV2Operations[number];
export interface BridgeCall {requestId:string; operation:BridgeOperation; payload?:unknown}
export interface BridgeResult {
  requestId:string; status:'success'|'cancelled'|'failed'|'unsupported'|'busy'; code?:string; value?:unknown;
}
export interface BridgeEvent {sessionId:string; seq:number; type:string; requestId?:string; dialogId?:string; value:unknown}
export interface BridgeSnapshot {
  version:2; sessionId:string; seq:number; packaged:boolean;
  capabilities:{fullscreen:boolean;orientation:boolean;close:boolean;account?:boolean;update?:boolean;componentUI?:boolean};
  account?:unknown; update?:unknown;
  stage:{width:number;height:number}; visible:boolean;
}
export interface GandiBridgeV2 {
  readonly version:2;
  snapshot():Promise<BridgeSnapshot>;
  request(input:BridgeCall):Promise<BridgeResult>;
  subscribe(listener:(event:BridgeEvent)=>void):()=>void;
}
export const bridgeV2Limit = 64*1024;
/** Host ceiling; Window/Worker transports retain reply grace beyond this. */
export const bridgeV2Timeout = (operation:string):number => operation==='account.login'?300000:operation==='update.download'?1800000:35000;
/** Copy JSON across the boundary; reject cycles, non-JSON values and prototype keys. */
export function bridgeJSON<T>(input:T):T {
  const seen=new Set<object>();
  const visit=(value:any,depth:number):void=>{
    if(depth>32)throw new Error('INVALID_ARGUMENT');
    if(value===null || typeof value==='string' || typeof value==='boolean')return;
    if(typeof value==='number' && Number.isFinite(value))return;
    if(!value || typeof value!=='object' || seen.has(value))throw new Error('INVALID_ARGUMENT');
    const proto=Object.getPrototypeOf(value);
    if(!Array.isArray(value) && proto!==Object.prototype && proto!==null)throw new Error('INVALID_ARGUMENT');
    seen.add(value);
    for(const key of Object.keys(value)){
      if(['__proto__','prototype','constructor'].includes(key))throw new Error('INVALID_ARGUMENT');
      visit(value[key],depth+1);
    }
    seen.delete(value);
  };
  visit(input,0);
  const text=JSON.stringify(input);
  if(new TextEncoder().encode(text).length>bridgeV2Limit)throw new Error('INVALID_ARGUMENT');
  return JSON.parse(text);
}
export function validBridgeId(value:unknown):value is string {return typeof value==='string' && /^[a-zA-Z0-9_.:-]{1,128}$/.test(value);}
/** getRandomValues also works in the opaque-origin blob Workers where randomUUID is absent. */
export function randomBridgeId(){return Array.from(crypto.getRandomValues(new Uint8Array(16)),byte=>byte.toString(16).padStart(2,'0')).join('');}
