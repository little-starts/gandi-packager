export type StorageEntries = Array<[string, string]>;
export type StorageArea = 'local' | 'session';
export type StorageChange = {type:'set';key:string;value:string} | {type:'remove';key:string} | {type:'clear'};
export const storageLimit = 5 * 1024 * 1024;
const size = (key:string,value:string) => 2 * (key.length + value.length);

export function storageEntries(value:unknown):StorageEntries {
  if (!Array.isArray(value)) throw new Error('Invalid game storage.');
  let bytes=0;
  const keys=new Set<string>();
  for (const entry of value) {
    if (!Array.isArray(entry) || entry.length!==2 || typeof entry[0]!=='string' || typeof entry[1]!=='string' || keys.has(entry[0])) throw new Error('Invalid game storage.');
    keys.add(entry[0]); bytes+=size(entry[0],entry[1]);
    if (bytes>storageLimit || keys.size>10000) throw new DOMException('Game storage quota exceeded.','QuotaExceededError');
  }
  return value;
}

/** Synchronous Web Storage surface backed by a private snapshot, including named properties. */
export function gameStorage(initial:StorageEntries,changed:(change:StorageChange)=>void,prototype:object|null=Object.prototype):Storage {
  const values=new Map(storageEntries(initial));
  let bytes=initial.reduce((total,[key,value])=>total+size(key,value),0);
  const required=(args:IArguments,count:number)=>{if(args.length<count)throw new TypeError('Not enough arguments.');};
  const api={
    key(index:number){required(arguments,1);return [...values.keys()][Number(index)>>>0]??null;},
    getItem(key:string){required(arguments,1);return values.get(String(key))??null;},
    setItem(key:string,value:string){
      required(arguments,2);key=String(key);value=String(value);
      const before=values.get(key),next=bytes-(before===undefined?0:size(key,before))+size(key,value);
      if(next>storageLimit || (!values.has(key)&&values.size>=10000))throw new DOMException('Game storage quota exceeded.','QuotaExceededError');
      if(before===value)return;
      values.set(key,value);bytes=next;changed({type:'set',key,value});
    },
    removeItem(key:string){required(arguments,1);key=String(key);const before=values.get(key);if(before===undefined)return;values.delete(key);bytes-=size(key,before);changed({type:'remove',key});},
    clear(){if(!values.size)return;values.clear();bytes=0;changed({type:'clear'});}
  };
  return new Proxy(Object.create(prototype),{
    get(target,name){if(name==='length')return values.size;if(Object.hasOwn(api,name))return api[name as keyof typeof api];if(name===Symbol.toStringTag)return 'Storage';if(typeof name==='string'&&values.has(name))return values.get(name);return Reflect.get(target,name);},
    set(_target,name,value){if(typeof name!=='string')return false;api.setItem(name,value);return true;},
    deleteProperty(_target,name){if(typeof name==='string')api.removeItem(name);return true;},
    has(_target,name){return name==='length'||Object.hasOwn(api,name)||(typeof name==='string'&&values.has(name));},
    ownKeys(){return [...values.keys()];},
    getOwnPropertyDescriptor(_target,name){if(typeof name==='string'&&values.has(name))return {configurable:true,enumerable:true,writable:true,value:values.get(name)};},
    defineProperty(_target,name,descriptor){if(typeof name!=='string'||!Object.hasOwn(descriptor,'value')||descriptor.configurable!==true)return false;api.setItem(name,descriptor.value);return true;}
  }) as Storage;
}
