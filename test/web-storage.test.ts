import {expect,it,vi} from 'vitest';
import {gameStorage,storageEntries,storageLimit} from '../packages/player/src/web-storage';
import {serveStorage} from '../packages/player/src/storage-host';
import {installGuestStorage} from '../packages/player/src/storage-guest';
import {gameIndexedDB,idbRequest} from '../packages/player/src/indexeddb-state';
import {databasePersistence} from '../packages/player/src/indexeddb-host';

const namespace='a'.repeat(64),savedKey='block-player-storage-v1:'+namespace;
function guest(){
  const listeners=new Set<(event:any)=>void>();
  const realm:any={parent:{postMessage:vi.fn()},Storage:class Storage{},console:{warn:vi.fn()},document:{},
    addEventListener:(_name:string,fn:any)=>listeners.add(fn),removeEventListener:(_name:string,fn:any)=>listeners.delete(fn)};
  for(const name of ['localStorage','sessionStorage'])Object.defineProperty(realm,name,{configurable:true,get(){throw new DOMException('Opaque origin','SecurityError');}});
  const storage=installGuestStorage(realm);
  const connect=(port:MessagePort,source:any=realm.parent)=>{for(const fn of listeners)fn({source,data:{type:'block-storage-connect',version:1},ports:[port]});};
  return {realm,storage,connect};
}
function backing(){return {local:gameStorage([],()=>{}),session:gameStorage([],()=>{})};}

it('provides synchronous Web Storage methods, string coercion and named properties',()=>{
  const changes:any[]=[],store=gameStorage([['restored','saved']],change=>changes.push(change));
  expect(store.getItem('missing')).toBeNull();expect(store.key(8)).toBeNull();
  store.setItem('number',42 as any);store.named='property';store.setItem('__proto__','safe');
  expect(store.getItem('number')).toBe('42');expect(store.named).toBe('property');expect(store.__proto__).toBe('safe');
  expect(store.length).toBe(4);expect(store.key(0)).toBe('restored');
  expect(Object.keys(store)).toEqual(['restored','number','named','__proto__']);
  expect(Object.prototype.toString.call(store)).toBe('[object Storage]');
  delete store.named;expect(store.getItem('named')).toBeNull();
  store.removeItem('missing');store.setItem('number','42');expect(changes).toHaveLength(4);
  expect(()=>(store.setItem as any)('missing-value')).toThrow(TypeError);
  store.clear();expect(store.length).toBe(0);expect(changes.at(-1)).toEqual({type:'clear'});
});
it('rejects oversized changes atomically and invalid snapshots',()=>{
  const changed=vi.fn(),store=gameStorage([['keep','original']],changed);
  expect(()=>store.setItem('keep','x'.repeat(storageLimit/2))).toThrow(expect.objectContaining({name:'QuotaExceededError'}));
  expect(store.getItem('keep')).toBe('original');expect(changed).not.toHaveBeenCalled();
  for(const snapshot of [{},[['x',1]],[['x','a'],['x','b']]])expect(()=>storageEntries(snapshot)).toThrow();
});
it('restores snapshots before readiness and persists only the game namespace across player instances',async()=>{
  const data=backing();data.local.setItem('host-only','private');data.local.setItem(savedKey,JSON.stringify([['saved','before-load']]));
  const first=guest(),channel=new MessageChannel(),close=serveStorage(channel.port1,namespace,area=>data[area]);
  try{
    // A sibling cannot choose the guest's storage port.
    first.connect(channel.port2,{});expect(()=>first.realm.localStorage).toThrow('Opaque origin');
    first.connect(channel.port2);await first.storage.ready;
    expect(first.realm.localStorage).toBeInstanceOf(first.realm.Storage);
    expect(first.realm.localStorage.getItem('saved')).toBe('before-load');
    expect(first.realm.localStorage.getItem('host-only')).toBeNull();
    first.realm.localStorage.setItem('saved','after-load');first.realm.sessionStorage.session='tab';
    await vi.waitFor(()=>{
      expect(JSON.parse(data.local.getItem(savedKey)!)).toEqual([['saved','after-load']]);
      expect(JSON.parse(data.session.getItem(savedKey)!)).toEqual([['session','tab']]);
    });
    const next=guest(),second=new MessageChannel(),stop=serveStorage(second.port1,namespace,area=>data[area]);
    try{
      next.connect(second.port2);await next.storage.ready;
      expect(next.realm.localStorage.saved).toBe('after-load');expect(next.realm.sessionStorage.session).toBe('tab');
      next.realm.localStorage.clear();
      await vi.waitFor(()=>expect(data.local.getItem(savedKey)).toBe('[]'));
      expect(data.local.getItem('host-only')).toBe('private');
    }finally{next.storage.dispose();stop();}
  }finally{first.storage.dispose();close();}
});
it('keeps different game namespaces separate and ignores messages outside the storage protocol',async()=>{
  const data=backing(),channel=new MessageChannel(),other='b'.repeat(64),otherKey='block-player-storage-v1:'+other;
  data.local.setItem(otherKey,JSON.stringify([['other','kept']]));
  const client=guest(),close=serveStorage(channel.port1,namespace,area=>data[area]);
  try{
    client.connect(channel.port2);await client.storage.ready;
    expect(client.realm.localStorage.other).toBeUndefined();
    channel.port2.postMessage({type:'clear',area:'host'});
    channel.port2.postMessage({type:'set',area:'local',key:3,value:'invalid'});
    client.realm.localStorage.setItem('barrier','ok');
    await vi.waitFor(()=>expect(data.local.getItem(savedKey)).toBe(JSON.stringify([['barrier','ok']])));
    expect(data.local.getItem(otherKey)).toBe(JSON.stringify([['other','kept']]));
  }finally{client.storage.dispose();close();}
});
it('continues in memory when browser persistence is unavailable without failing extension initialization',async()=>{
  const client=guest(),channel=new MessageChannel(),access=()=>{throw new DOMException('Denied','SecurityError');};
  const close=serveStorage(channel.port1,namespace,access);
  try{
    client.connect(channel.port2);await client.storage.ready;
    expect(client.realm.localStorage.getItem('new')).toBeNull();
    client.realm.localStorage.setItem('new','session-memory');expect(client.realm.localStorage.new).toBe('session-memory');
    await vi.waitFor(()=>expect(client.realm.console.warn).toHaveBeenCalledOnce());
  }finally{client.storage.dispose();close();}
});
it('rejects malformed snapshots and closes the connection',async()=>{
  const client=guest(),channel=new MessageChannel();
  try{
    client.connect(channel.port2);channel.port1.postMessage({type:'storage-snapshot',local:[['key',1]],session:[]});
    await expect(client.storage.ready).rejects.toThrow('Invalid game storage snapshot');
  }finally{client.storage.dispose();channel.port1.close();}
});
it('restores IndexedDB and persistent cookies through the storage port before runtime startup',async()=>{
  const native=(await gameIndexedDB([],()=>{})).factory,data=backing(),first=guest(),channel=new MessageChannel();
  const close=serveStorage(channel.port1,namespace,area=>data[area],()=>native),inspection=databasePersistence(namespace,()=>native);
  try{
    first.connect(channel.port2);await first.storage.ready;
    first.realm.document.cookie='persist=yes; max-age=3600';first.realm.document.cookie='session=only';
    const request=first.realm.indexedDB.open('save',1);
    request.onupgradeneeded=()=>request.result.createObjectStore('files');
    const db=await idbRequest<IDBDatabase>(request),tx=db.transaction('files','readwrite');
    const finished=new Promise<void>(resolve=>{tx.oncomplete=()=>resolve();});
    tx.objectStore('files').put(new Uint8Array([1,2]),'bytes');await finished;db.close();
    await vi.waitFor(async()=>expect((await inspection.load())[0]?.stores[0].records).toEqual([{key:'bytes',value:new Uint8Array([1,2])}]));
    await vi.waitFor(()=>expect(data.local.getItem(savedKey+':cookies')).toContain('persist'));
    const next=guest(),newSession=gameStorage([],()=>{}),second=new MessageChannel(),stop=serveStorage(second.port1,namespace,area=>area==='local'?data.local:newSession,()=>native);
    try{
      next.connect(second.port2);await next.storage.ready;
      expect(next.realm.document.cookie).toBe('persist=yes');
      const loaded=await idbRequest<IDBDatabase>(next.realm.indexedDB.open('save',1));
      expect(await idbRequest(loaded.transaction('files').objectStore('files').get('bytes'))).toEqual(new Uint8Array([1,2]));loaded.close();
    }finally{next.storage.dispose();stop();}
  }finally{first.storage.dispose();close();inspection.close();}
});
it('keeps IndexedDB in memory if the host browser denies native databases',async()=>{
  const data=backing(),client=guest(),channel=new MessageChannel();
  const close=serveStorage(channel.port1,namespace,area=>data[area],()=>{throw new DOMException('Denied','SecurityError');});
  try{
    client.connect(channel.port2);await client.storage.ready;
    const request=client.realm.indexedDB.open('memory',1);request.onupgradeneeded=()=>request.result.createObjectStore('data');
    const db=await idbRequest<IDBDatabase>(request);expect([...db.objectStoreNames]).toEqual(['data']);db.close();
    expect(client.realm.console.warn).toHaveBeenCalledOnce();
  }finally{client.storage.dispose();close();}
});
