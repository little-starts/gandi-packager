import {gameStorage,storageEntries,type StorageArea} from './web-storage';
import {gameIndexedDB} from './indexeddb-state';
import {installGameCookies} from './game-cookies';

/** Install before VM/extension evaluation; the sandboxed game frame keeps an opaque origin. */
export function installGuestStorage(realm:Window & typeof globalThis=window) {
  let port:MessagePort|undefined,closed=false,initialized=false,initializing=false,warned=false;
  let resolve!:()=>void,reject!:(error:Error)=>void;
  const ready=new Promise<void>((yes,no)=>{resolve=yes;reject=no;});
  const warn=()=>{if(!warned){warned=true;realm.console.warn('Persistent game storage is unavailable; changes remain in memory for this player session.');}};
  const timer=setTimeout(()=>{reject(new Error('Game storage host did not connect.'));dispose();},15000);
  const connect=(event:MessageEvent)=>{
    if(closed || port || event.source!==realm.parent || event.data?.type!=='block-storage-connect' || event.data.version!==1 || event.ports.length!==1)return;
    port=event.ports[0];realm.removeEventListener('message',connect);
    port.onmessage=async({data})=>{
      if(data?.type==='storage-unavailable'){warn();return;}
      if(initialized || initializing || data?.type!=='storage-snapshot')return;
      initializing=true;
      try{
        // Validate both snapshots before publishing either surface.
        const entries={local:storageEntries(data.local),session:storageEntries(data.session)};
        const cookies=storageEntries(data.cookies||[]);
        if(!Array.isArray(data.databases)||data.databases.length>128)throw new Error('Invalid game databases.');
        const database=await gameIndexedDB(data.databases,value=>{
          try{if(!closed)port!.postMessage({type:'database-save',value});}catch{warn();}
        });
        if(closed)return;
        for(const area of ['local','session'] as StorageArea[]){
          const store=gameStorage(entries[area],change=>{if(!closed)port!.postMessage({...change,area});},realm.Storage?.prototype);
          Object.defineProperty(realm,area==='local'?'localStorage':'sessionStorage',{value:store,configurable:false,writable:false});
        }
        Object.defineProperty(realm,'indexedDB',{value:database.factory,configurable:false,writable:false});
        for(const [name,value]of Object.entries(database.constructors))if(name.startsWith('IDB'))Object.defineProperty(realm,name,{value,configurable:false,writable:false});
        if(realm.document)installGameCookies(realm.document,gameStorage(cookies,change=>{if(!closed)port!.postMessage({...change,area:'cookies'});}));
        initialized=true;clearTimeout(timer);resolve();
      }catch{reject(new Error('Invalid game storage snapshot.'));dispose();}
    };
    port.start();
  };
  function dispose(){closed=true;clearTimeout(timer);realm.removeEventListener('message',connect);if(port){port.onmessage=null;port.close();}if(!initialized)reject(new Error('Game storage closed.'));}
  realm.addEventListener('message',connect);
  realm.parent.postMessage({type:'block-storage-listening',version:1},'*');
  return {ready,dispose};
}
