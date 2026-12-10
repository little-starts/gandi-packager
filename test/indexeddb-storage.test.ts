import {expect,it,vi} from 'vitest';
import {gameIndexedDB,idbRequest,validateDatabase,type DatabaseSnapshot} from '../packages/player/src/indexeddb-state';
import {databasePersistence} from '../packages/player/src/indexeddb-host';

const done=(tx:IDBTransaction)=>new Promise<void>((resolve,reject)=>{tx.oncomplete=()=>resolve();tx.onabort=()=>reject(tx.error||new Error('aborted'));});
async function open(factory:IDBFactory,name='files',version=1,upgrade?:(db:IDBDatabase)=>void){const request=factory.open(name,version);request.onupgradeneeded=()=>upgrade?.(request.result);return idbRequest(request);}

it('restores schemas, indexes, Blobs, binary data, dates and structured-clone cycles',async()=>{
  const snapshots:DatabaseSnapshot[]=[],game=await gameIndexedDB([],value=>{if(typeof value!=='string')snapshots.push(value);});
  const db=await open(game.factory,'files',1,db=>{const store=db.createObjectStore('data',{keyPath:'id'});store.createIndex('tags','tags',{multiEntry:true});});
  const cycle:any={};cycle.self=cycle;
  const tx=db.transaction('data','readwrite'),finished=done(tx);
  tx.objectStore('data').put({id:1,tags:['save'],blob:new Blob(['bytes'],{type:'text/plain'}),binary:new Uint8Array([1,2,3]),date:new Date(1000),cycle});
  await finished;db.close();
  const restored=await gameIndexedDB([snapshots.at(-1)!],()=>{}),loaded=await open(restored.factory);
  const result=await idbRequest(loaded.transaction('data').objectStore('data').index('tags').get('save'));
  expect(await result.blob.text()).toBe('bytes');expect(result.binary).toEqual(new Uint8Array([1,2,3]));expect(result.date.getTime()).toBe(1000);expect(result.cycle.self).toBe(result.cycle);loaded.close();
});
it('preserves auto-increment generators after deleting the highest key and clearing all records',async()=>{
  let latest!:DatabaseSnapshot;
  const game=await gameIndexedDB([],value=>{if(typeof value!=='string')latest=value;});
  const db=await open(game.factory,'counter',1,db=>db.createObjectStore('data',{autoIncrement:true}));
  let tx=db.transaction('data','readwrite'),finished=done(tx);tx.objectStore('data').put('high',42);await finished;
  tx=db.transaction('data','readwrite');finished=done(tx);tx.objectStore('data').clear();await finished;db.close();
  expect(latest.stores[0].generator).toBe(42);expect(latest.stores[0].records).toEqual([]);
  const restored=await gameIndexedDB([latest],()=>{}),loaded=await open(restored.factory,'counter');
  tx=loaded.transaction('data','readwrite');finished=done(tx);
  expect(await idbRequest(tx.objectStore('data').add('next'))).toBe(43);await finished;loaded.close();
});
it('never persists aborted changes or dirty records from another concurrent transaction',async()=>{
  const snapshots:DatabaseSnapshot[]=[],game=await gameIndexedDB([],value=>{if(typeof value!=='string')snapshots.push(value);});
  const db=await open(game.factory,'parallel',1,db=>{db.createObjectStore('a');db.createObjectStore('b');});
  const txA=db.transaction('a','readwrite'),txB=db.transaction('b','readwrite'),finishA=done(txA);
  const aborted=new Promise<void>(resolve=>{txB.onabort=()=>resolve();});
  txA.objectStore('a').put('committed',1);
  txB.objectStore('b').put('aborted',1).onsuccess=()=>txB.abort();
  await Promise.all([finishA,aborted]);
  expect(snapshots.at(-1)!.stores.find(store=>store.name==='a')!.records).toEqual([{key:1,value:'committed'}]);
  expect(snapshots.every(snapshot=>snapshot.stores.find(store=>store.name==='b')!.records.length===0)).toBe(true);db.close();
});
it('persists schema upgrades and database deletion only after success',async()=>{
  const changed=vi.fn(),game=await gameIndexedDB([],changed);
  let db=await open(game.factory,'schema',1,db=>db.createObjectStore('old'));db.close();
  db=await open(game.factory,'schema',2,db=>{db.deleteObjectStore('old');db.createObjectStore('new',{keyPath:'id',autoIncrement:true});});db.close();
  expect(changed.mock.calls.at(-1)![0]).toMatchObject({version:2,stores:[{name:'new',autoIncrement:true}]});
  await idbRequest(game.factory.deleteDatabase('schema'));expect(changed.mock.calls.at(-1)![0]).toBe('schema');
});
it('isolates native database names and persists/restores structured data through the host',async()=>{
  const native=(await gameIndexedDB([],()=>{})).factory,one=databasePersistence('a'.repeat(64),()=>native),two=databasePersistence('b'.repeat(64),()=>native);
  try{
    const snapshot:DatabaseSnapshot={name:'__proto__',version:1,stores:[{name:'data',keyPath:null,autoIncrement:false,generator:null,indexes:[],records:[{key:'binary',value:new Uint8Array([9,8])}]}]};
    await one.save(snapshot);expect(await two.load()).toEqual([]);
    const again=databasePersistence('a'.repeat(64),()=>native);
    try{expect(await again.load()).toEqual([snapshot]);await again.save('__proto__');expect(await again.load()).toEqual([]);}finally{again.close();}
  }finally{one.close();two.close();}
});
it('bounds malformed snapshots and rejects unavailable persistence without executing game code',async()=>{
  for(const value of [{name:'x',version:0,stores:[]},{name:'x',version:1,stores:[{}]},{name:'x',version:1,stores:new Array(129)}])expect(()=>validateDatabase(value)).toThrow();
  const host=databasePersistence('a'.repeat(64),()=>{throw new DOMException('denied','SecurityError');});
  await expect(host.load()).rejects.toThrow('denied');host.close();
});
