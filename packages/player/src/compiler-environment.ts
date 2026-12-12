import * as IDB from 'fake-indexeddb';
import {gameStorage} from './web-storage';
import {installGameCookies} from './game-cookies';

/** A fresh, disposable authoring realm. Never read or persist player/host saves. */
export function installCompilerEnvironment(realm:Window & typeof globalThis=window) {
  let port:MessagePort|undefined,diagnostic:string|undefined;
  const report=(message:string)=>{
    diagnostic=message.slice(0,500);
    port?.postMessage({diagnostic});
  };
  const connect=(event:MessageEvent)=>{
    if(port || event.source!==realm.parent || event.data!=='gandi-compiler-tool' || event.ports.length!==1)return;
    port=event.ports[0];realm.removeEventListener('message',connect);
    if(diagnostic)port.postMessage({diagnostic});
  };
  // Installed before evaluating the compiler bundle, including its static imports.
  realm.addEventListener('message',connect);
  realm.addEventListener('error',event=>{
    if(event.message)report(event.message);
    else if((event.target as Element|null)?.tagName==='SCRIPT')report('Compiler script failed to load.');
  },true);
  realm.addEventListener('unhandledrejection',event=>report(String(event.reason?.message || event.reason || 'Unhandled compiler rejection.')));
  for(const name of ['localStorage','sessionStorage'])Object.defineProperty(realm,name,{
    value:gameStorage([],()=>{},realm.Storage?.prototype),configurable:false,writable:false
  });
  Object.defineProperty(realm,'indexedDB',{value:new IDB.IDBFactory(),configurable:false,writable:false});
  for(const [name,value]of Object.entries(IDB))if(name.startsWith('IDB'))Object.defineProperty(realm,name,{value,configurable:false,writable:false});
  installGameCookies(realm.document,gameStorage([],()=>{}));
}
