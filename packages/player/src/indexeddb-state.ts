import * as IDB from 'fake-indexeddb';

export interface DatabaseSnapshot {name:string;version:number;stores:Array<{
  name:string;keyPath:string|string[]|null;autoIncrement:boolean;generator:number|null;
  indexes:Array<{name:string;keyPath:string|string[];unique:boolean;multiEntry:boolean}>;
  records:Array<{key:IDBValidKey;value:unknown}>;
}>}
const validName=(value:unknown)=>typeof value==='string'&&value.length<=1024;
const validPath=(value:unknown):boolean=>typeof value==='string'||(Array.isArray(value)&&value.every(item=>typeof item==='string'));
/** Bound structured-clone data without converting Blobs, binary values, dates or cycles to JSON. */
export function validateDatabase(value:any):asserts value is DatabaseSnapshot {
  if(!value||!validName(value.name)||!Number.isSafeInteger(value.version)||value.version<1||!Array.isArray(value.stores)||value.stores.length>128)throw new Error('Invalid game database.');
  const names=new Set<string>();
  for(const store of value.stores){
    if(!store||!validName(store.name)||names.has(store.name)||(store.keyPath!==null&&!validPath(store.keyPath))||typeof store.autoIncrement!=='boolean'||(store.generator!==null&&(!Number.isInteger(store.generator)||store.generator<0||store.generator>2**53))||!Array.isArray(store.indexes)||store.indexes.length>128||!Array.isArray(store.records)||store.records.length>100000)throw new Error('Invalid game database store.');
    names.add(store.name);const indexes=new Set<string>();
    for(const index of store.indexes){if(!index||!validName(index.name)||indexes.has(index.name)||!validPath(index.keyPath)||typeof index.unique!=='boolean'||typeof index.multiEntry!=='boolean')throw new Error('Invalid game database index.');indexes.add(index.name);}
  }
  let bytes=0,nodes=0;const seen=new Set<object>();
  const measure=(item:any)=>{
    if(++nodes>1000000)throw new Error('Game database is too large.');
    if(typeof item==='string')bytes+=item.length*2;
    else if(item&&typeof item==='object'&&!seen.has(item)){
      seen.add(item);
      if(item instanceof Blob)bytes+=item.size;
      else if(item instanceof ArrayBuffer||ArrayBuffer.isView(item))bytes+=item.byteLength;
      else if(item instanceof Map)for(const [key,value]of item){measure(key);measure(value);}
      else if(item instanceof Set)for(const value of item)measure(value);
      else for(const [key,value]of Object.entries(item)){measure(key);measure(value);}
    }
    if(bytes>64*1024*1024)throw new Error('Game database is too large.');
  };
  measure(value);
}
export const idbRequest=<T>(request:IDBRequest<T>)=>new Promise<T>((resolve,reject)=>{request.addEventListener('success',()=>resolve(request.result),{once:true});request.addEventListener('error',()=>reject(request.error),{once:true});});

/** Full IDB event/transaction API in the opaque realm; only committed snapshots leave it. */
export async function gameIndexedDB(initial:DatabaseSnapshot[],changed:(value:DatabaseSnapshot|string)=>void) {
  const factory=new IDB.IDBFactory(),committed=new Map<string,DatabaseSnapshot>();
  // This one adapter reads the pinned fake-indexeddb 6.2.8 representation. In
  // particular, the generator must survive deleting the highest key or clear().
  const rawStore=(db:IDBDatabase,name:string)=>(db as any)._rawDatabase.rawObjectStores.get(name);
  const snapshotStore=(db:IDBDatabase,name:string):DatabaseSnapshot['stores'][number]=>{
    const store=rawStore(db,name);
    return structuredClone({name,keyPath:store.keyPath,autoIncrement:store.autoIncrement,generator:store.keyGenerator?.num??null,
      indexes:[...store.rawIndexes.values()].filter((index:any)=>!index.deleted).map((index:any)=>({name:index.name,keyPath:index.keyPath,unique:index.unique,multiEntry:index.multiEntry})),
      records:[...store.records.values()].map((record:any)=>({key:record.key,value:record.value}))});
  };
  const observe=(db:IDBDatabase,transaction:IDBTransaction)=>{
    if(transaction.mode==='readonly')return;
    transaction.addEventListener('complete',()=>{
      const previous=committed.get(db.name),stores=new Map(previous?.stores.map(store=>[store.name,store])||[]);
      if(transaction.mode==='versionchange')stores.clear();
      // Other concurrently running stores are kept at their last committed
      // state, never copied from a transaction that could still abort.
      const names=transaction.mode==='versionchange'?[...db.objectStoreNames]:[...transaction.objectStoreNames];
      for(const name of names)stores.set(name,snapshotStore(db,name));
      const next={name:db.name,version:db.version,stores:[...stores.values()]};committed.set(db.name,next);changed(next);
    },{once:true});
  };
  const watch=(db:IDBDatabase)=>{
    const original=db.transaction.bind(db);
    db.transaction=((...args:Parameters<IDBDatabase['transaction']>)=>{const transaction=original(...args);observe(db,transaction);return transaction;}) as IDBDatabase['transaction'];
  };
  for(const snapshot of initial){
    validateDatabase(snapshot);
    const request=factory.open(snapshot.name,snapshot.version);
    request.addEventListener('upgradeneeded',()=>{
      for(const store of snapshot.stores){
        const created=request.result.createObjectStore(store.name,{keyPath:store.keyPath,autoIncrement:store.autoIncrement});
        for(const index of store.indexes)created.createIndex(index.name,index.keyPath,{unique:index.unique,multiEntry:index.multiEntry});
        for(const record of store.records)store.keyPath===null?created.put(record.value,record.key):created.put(record.value);
      }
    });
    const db=await idbRequest(request);
    for(const store of snapshot.stores)if(store.generator!==null)rawStore(db,store.name).keyGenerator.num=store.generator;
    db.close();committed.set(snapshot.name,structuredClone(snapshot));
  }
  const open=factory.open.bind(factory),remove=factory.deleteDatabase.bind(factory);
  factory.open=(name,version)=>{
    const request=open(name,version);
    request.addEventListener('upgradeneeded',()=>observe(request.result,request.transaction!));
    request.addEventListener('success',()=>watch(request.result),{once:true});return request;
  };
  factory.deleteDatabase=name=>{const request=remove(name);request.addEventListener('success',()=>{committed.delete(String(name));changed(String(name));},{once:true});return request;};
  return {factory,constructors:IDB};
}
