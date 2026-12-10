import {expect,it,vi} from 'vitest';
import {serveClipboard,installGuestClipboard} from '../packages/player/src/clipboard';
function setup(){
  const listeners=new Set<(event:any)=>void>(),realm:any={navigator:{},parent:{postMessage:vi.fn()},addEventListener:(_name:string,fn:any)=>listeners.add(fn),removeEventListener:(_name:string,fn:any)=>listeners.delete(fn)};
  const dispose=installGuestClipboard(realm),connect=(port:MessagePort,source:any=realm.parent)=>{for(const fn of listeners)fn({source,data:{type:'block-clipboard-connect',version:1},ports:[port]});};return {realm,dispose,connect};
}
it('forwards text clipboard operations only over the parent port and preserves permission errors',async()=>{
  const client=setup(),channel=new MessageChannel(),clipboard={readText:vi.fn(async()=>'copied'),writeText:vi.fn(async()=>{})};let allowed=true;
  const stop=serveClipboard(channel.port1,()=>clipboard,()=>allowed);
  try{
    client.connect(channel.port2,{});client.connect(channel.port2);
    await client.realm.navigator.clipboard.writeText(123);expect(clipboard.writeText).toHaveBeenCalledWith('123');
    expect(await client.realm.navigator.clipboard.readText()).toBe('copied');
    allowed=false;await expect(client.realm.navigator.clipboard.readText()).rejects.toMatchObject({name:'NotAllowedError'});expect(clipboard.readText).toHaveBeenCalledOnce();
    await expect(client.realm.navigator.clipboard.writeText('x'.repeat(1024*1024+1))).rejects.toMatchObject({name:'DataError'});
  }finally{client.dispose();stop();}
});
it('rejects outstanding clipboard calls when the player closes',async()=>{
  const client=setup(),request=client.realm.navigator.clipboard.readText();client.dispose();await expect(request).rejects.toThrow('unavailable');
});
it('withholds a late clipboard result after trusted input locks the player',async()=>{
  const client=setup(),channel=new MessageChannel();let allowed=true,finish!:(text:string)=>void;
  const clipboard={readText:vi.fn(()=>new Promise<string>(resolve=>{finish=resolve;})),writeText:vi.fn(async()=>{})},stop=serveClipboard(channel.port1,()=>clipboard,()=>allowed);
  try{
    client.connect(channel.port2);const result=client.realm.navigator.clipboard.readText();
    await vi.waitFor(()=>expect(clipboard.readText).toHaveBeenCalledOnce());allowed=false;finish('private');
    await expect(result).rejects.toMatchObject({name:'NotAllowedError'});
  }finally{client.dispose();stop();}
});
