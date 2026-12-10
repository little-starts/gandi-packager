const textLimit=1024*1024;
type TextClipboard=Pick<Clipboard,'readText'|'writeText'>;
export function serveClipboard(port:MessagePort,clipboard:()=>TextClipboard,allowed:()=>boolean) {
  const active=new Set<number>();let closed=false;
  port.onmessage=({data})=>{
    if(!data||!Number.isSafeInteger(data.id)||data.id<1||active.has(data.id)||!['readText','writeText'].includes(data.operation))return;
    const reply=(result:unknown)=>{if(!closed)port.postMessage({id:data.id,...result as object});};
    if(active.size>=4){reply({error:'NotAllowedError'});return;}
    active.add(data.id);
    void Promise.resolve().then(async()=>{
      if(!allowed())throw new DOMException('Clipboard is unavailable.','NotAllowedError');
      if(data.operation==='writeText'){
        if(typeof data.text!=='string'||data.text.length>textLimit)throw new DOMException('Clipboard text is too large.','DataError');
        await clipboard().writeText(data.text);if(!allowed())throw new DOMException('Clipboard is unavailable.','NotAllowedError');return '';
      }
      const text=await clipboard().readText();if(!allowed())throw new DOMException('Clipboard is unavailable.','NotAllowedError');if(typeof text!=='string'||text.length>textLimit)throw new DOMException('Clipboard text is too large.','DataError');return text;
    }).then(value=>reply({value}),error=>reply({error:error instanceof DOMException?error.name:'NotAllowedError'})).finally(()=>active.delete(data.id));
  };
  port.start();return ()=>{closed=true;port.onmessage=null;port.close();};
}

export function installGuestClipboard(realm:Window & typeof globalThis=window) {
  let port:MessagePort|undefined,closed=false,id=0;
  let resolve!:()=>void,reject!:(error:Error)=>void;
  const ready=new Promise<void>((yes,no)=>{resolve=yes;reject=no;});void ready.catch(()=>{});
  const pending=new Map<number,{resolve:(value:string)=>void;reject:(error:Error)=>void;timer:ReturnType<typeof setTimeout>}>();
  const connect=(event:MessageEvent)=>{
    if(closed||port||event.source!==realm.parent||event.data?.type!=='block-clipboard-connect'||event.data.version!==1||event.ports.length!==1)return;
    port=event.ports[0];clearTimeout(timer);realm.removeEventListener('message',connect);
    port.onmessage=({data})=>{
      const task=pending.get(data?.id);if(!task)return;pending.delete(data.id);clearTimeout(task.timer);
      if(typeof data.value==='string')task.resolve(data.value);else task.reject(new DOMException('Clipboard access denied or unavailable.',typeof data.error==='string'?data.error:'NotAllowedError'));
    };port.start();resolve();
  };
  const call=async(operation:string,text?:string)=>{
    if(closed)throw new DOMException('Clipboard closed.','NotAllowedError');
    await ready;if(closed||pending.size>=4)throw new DOMException('Clipboard is busy.','NotAllowedError');
    return new Promise<string>((resolve,reject)=>{
      const request=++id,timer=setTimeout(()=>{pending.delete(request);reject(new DOMException('Clipboard request timed out.','NotAllowedError'));},30000);
      pending.set(request,{resolve,reject,timer});port!.postMessage({id:request,operation,...(text===undefined?{}:{text})});
    });
  };
  const clipboard={readText:()=>call('readText'),writeText:async(text:string)=>{text=String(text);if(text.length>textLimit)throw new DOMException('Clipboard text is too large.','DataError');await call('writeText',text);}};
  Object.defineProperty(realm.navigator,'clipboard',{value:Object.freeze(clipboard),configurable:false,writable:false});
  function dispose(){if(closed)return;closed=true;clearTimeout(timer);realm.removeEventListener('message',connect);reject(new Error('Clipboard host unavailable.'));port?.close();for(const task of pending.values()){clearTimeout(task.timer);task.reject(new DOMException('Clipboard closed.','NotAllowedError'));}pending.clear();}
  const timer=setTimeout(dispose,15000);
  realm.addEventListener('message',connect);realm.parent.postMessage({type:'block-clipboard-listening',version:1},'*');
  return dispose;
}
