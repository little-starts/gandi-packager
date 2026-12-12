import {expect,it,vi} from 'vitest';
import {installCompilerEnvironment} from '../packages/player/src/compiler-environment';

function fixture(){
  const target=new EventTarget(),document={};
  const realm=Object.assign(target,{parent:{},document,Storage:{prototype:{}}}) as unknown as Window & typeof globalThis;
  for(const name of ['localStorage','sessionStorage','indexedDB'])Object.defineProperty(realm,name,{configurable:true,get(){throw new DOMException('Opaque origin','SecurityError');}});
  Object.defineProperty(document,'cookie',{configurable:true,get(){throw new DOMException('Opaque origin','SecurityError');}});
  return realm;
}
const request=<T>(value:IDBRequest<T>)=>new Promise<T>((resolve,reject)=>{value.onsuccess=()=>resolve(value.result);value.onerror=()=>reject(value.error);});

it('installs working Web Storage, cookies and IndexedDB without reading denied native getters or sharing authoring state',async()=>{
  const first=fixture(),second=fixture();installCompilerEnvironment(first);installCompilerEnvironment(second);
  first.localStorage.setItem('extension-setting','enabled');first.sessionStorage.setItem('temporary','1');first.document.cookie='test=value';
  expect(first.localStorage.getItem('extension-setting')).toBe('enabled');expect(first.sessionStorage.temporary).toBe('1');expect(first.document.cookie).toBe('test=value');
  expect(second.localStorage.length).toBe(0);expect(second.sessionStorage.length).toBe(0);expect(second.document.cookie).toBe('');
  const opening=first.indexedDB.open('extension-db',1);opening.onupgradeneeded=()=>opening.result.createObjectStore('state');
  const db=await request(opening),transaction=db.transaction('state','readwrite');
  const saved=new Promise<void>((resolve,reject)=>{transaction.oncomplete=()=>resolve();transaction.onerror=()=>reject(transaction.error);});
  transaction.objectStore('state').put({value:42},'key');await saved;
  expect(await request(db.transaction('state').objectStore('state').get('key'))).toEqual({value:42});
  expect(await second.indexedDB.databases()).toEqual([]);expect(db).toBeInstanceOf((first as any).IDBDatabase);db.close();
});

it('buffers startup failures until the parent compiler port arrives and forwards later rejections',()=>{
  const realm=fixture(),postMessage=vi.fn();installCompilerEnvironment(realm);
  const error=new Event('error');Object.assign(error,{message:'Startup storage failed'});realm.dispatchEvent(error);
  const connect=new Event('message');Object.assign(connect,{source:realm.parent,data:'gandi-compiler-tool',ports:[{postMessage}]});realm.dispatchEvent(connect);
  expect(postMessage).toHaveBeenCalledExactlyOnceWith({diagnostic:'Startup storage failed'});
  const rejection=new Event('unhandledrejection');Object.assign(rejection,{reason:new Error('Async load failed')});realm.dispatchEvent(rejection);
  expect(postMessage).toHaveBeenLastCalledWith({diagnostic:'Async load failed'});
});
