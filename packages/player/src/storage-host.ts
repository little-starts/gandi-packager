import {gameStorage,storageEntries,type StorageArea,type StorageEntries} from './web-storage';
import {databasePersistence} from './indexeddb-host';

/** Only this package namespace is exposed; guest keys never select host storage keys. */
export function serveStorage(port:MessagePort,namespace:string,access:(area:StorageArea)=>Storage,databases?:()=>IDBFactory) {
  if(!/^[a-f0-9]{64}$/.test(namespace))throw new Error('Invalid game storage namespace.');
  const key='block-player-storage-v1:'+namespace;
  const snapshots={} as Record<StorageArea|'cookies',StorageEntries>;
  const areas={} as Record<StorageArea|'cookies',Storage>;
  const persistence=databases?databasePersistence(namespace,databases):undefined;
  let warned=false,closed=false;
  let writes=Promise.resolve();
  const unavailable=()=>{if(!warned){warned=true;port.postMessage({type:'storage-unavailable'});}};
  for(const area of ['local','session','cookies'] as const){
    const backing=()=>access(area==='cookies'?'session':area),storageKey=area==='cookies'?key+':cookies':key;
    let initial:StorageEntries=[];
    try{const saved=backing().getItem(storageKey);if(saved!==null)initial=storageEntries(JSON.parse(saved));
      if(area==='cookies'){const persistent=access('local').getItem(storageKey);if(persistent!==null)initial=[...new Map([...storageEntries(JSON.parse(persistent)),...initial])];}
    }catch{unavailable();}
    snapshots[area]=initial;
    areas[area]=gameStorage(initial,()=>{
      try{const store=areas[area],entries=Object.keys(store).map(key=>[key,store.getItem(key)!] as [string,string]);
        if(area==='cookies'){
          const persistent=(entry:[string,string])=>{try{return JSON.parse(entry[1]).expires!==null;}catch{return false;}};
          access('local').setItem(storageKey,JSON.stringify(entries.filter(persistent)));
          access('session').setItem(storageKey,JSON.stringify(entries.filter(entry=>!persistent(entry))));
        }else backing().setItem(storageKey,JSON.stringify(entries));
      }catch{unavailable();}
    });
  }
  port.onmessage=({data})=>{
    if(data?.type==='database-save'){
      if(persistence)writes=writes.then(()=>persistence.save(data.value)).catch(()=>{if(!closed)unavailable();});
      return;
    }
    if(!data || !['local','session','cookies'].includes(data.area))return;
    const store=areas[data.area as StorageArea|'cookies'];
    try{
      if(data.type==='set'&&typeof data.key==='string'&&typeof data.value==='string')store.setItem(data.key,data.value);
      else if(data.type==='remove'&&typeof data.key==='string')store.removeItem(data.key);
      else if(data.type==='clear')store.clear();
    }catch{unavailable();}
  };
  port.start();
  void (async()=>{
    let databases:unknown[]=[];
    try{databases=await persistence?.load()||[];}catch{if(!closed)unavailable();}
    if(!closed)port.postMessage({type:'storage-snapshot',...snapshots,databases});
  })();
  return ()=>{closed=true;port.onmessage=null;port.close();void writes.finally(()=>persistence?.close());};
}
