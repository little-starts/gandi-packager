import {idbRequest,validateDatabase,type DatabaseSnapshot} from './indexeddb-state';

/** Native databases are named by the host, never by game input. */
export function databasePersistence(namespace:string,access:()=>IDBFactory) {
  if(!/^[a-f0-9]{64}$/.test(namespace))throw new Error('Invalid game database namespace.');
  let connection:Promise<IDBDatabase>|undefined,closed=false;
  const connect=()=>connection??=(async()=>{
    const request=access().open('block-player-indexeddb-v1:'+namespace,1);
    request.onupgradeneeded=()=>request.result.createObjectStore('databases',{keyPath:'name'});
    const db=await new Promise<IDBDatabase>((resolve,reject)=>{
      let expired=false;
      const fail=()=>{expired=true;clearTimeout(timer);reject(new Error('Game database persistence unavailable.'));};
      const timer=setTimeout(fail,5000);
      request.onblocked=fail;request.onerror=fail;
      request.onsuccess=()=>{clearTimeout(timer);if(expired)request.result.close();else resolve(request.result);};
    });db.onversionchange=()=>db.close();
    if(closed){db.close();throw new Error('Game database closed.');}return db;
  })();
  return {
    async load(){const db=await connect(),snapshots=await idbRequest(db.transaction('databases').objectStore('databases').getAll());if(snapshots.length>128)throw new Error('Too many game databases.');for(const snapshot of snapshots)validateDatabase(snapshot);return snapshots as DatabaseSnapshot[];},
    async save(value:DatabaseSnapshot|string){
      if(typeof value==='string'){if(value.length>1024)throw new Error('Invalid game database name.');}else validateDatabase(value);
      const db=await connect();
      await new Promise<void>((resolve,reject)=>{
        const transaction=db.transaction('databases','readwrite'),store=transaction.objectStore('databases');
        transaction.oncomplete=()=>resolve();transaction.onabort=()=>reject(transaction.error||new Error('Game database save failed.'));
        typeof value==='string'?store.delete(value):store.put(value);
      });
    },
    close(){closed=true;void connection?.then(db=>db.close(),()=>{});}
  };
}
