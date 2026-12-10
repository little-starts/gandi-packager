import {afterEach,expect,it,vi} from 'vitest';
import {bundledEngineId,installEngineBundles} from '../packages/gandi-runtime/src/engine-bundles';
// @ts-expect-error Build-time JavaScript module.
import {preserveLocalExtensionURL} from '../packages/gandi-runtime/build/extension-cache-url.mjs';

afterEach(()=>vi.restoreAllMocks());
function fixture(){
  const read=vi.fn(async(_path:string)=>new TextEncoder().encode('// fixture').buffer);
  const rewrite=vi.fn(async(url:string)=>url);
  const manager={securityManager:{rewriteExtensionURL:rewrite},loadExtensionURL:vi.fn(async function(this:any,url:string,_replace=false,_options:any={}){return this.securityManager.rewriteExtensionURL(url);})};
  const nativeLoad=manager.loadExtensionURL;
  const integration=installEngineBundles({extensionManager:manager},{read});
  return {manager,integration,read,rewrite,nativeLoad};
}

it('recognizes only fixed IDs and original HTTP engine paths',()=>{
  expect(bundledEngineId('gandiPhysics')).toBe('gandiPhysics');
  expect(bundledEngineId('https://old.invalid/engine/gandi-particles.js?v=2#old')).toBe('gandiParticles');
  expect(bundledEngineId('https://old.invalid/editor/engine/gandi-particles.js?v=2')).toBe('gandiParticles');
  for(const value of ['https://other.invalid/custom/gandi-physics.js','https://other.invalid/engine/gandi-physics.js/extra','blob:https://old.invalid/engine/gandi-physics.js','javascript:/engine/gandi-physics.js',{},null])expect(bundledEngineId(value)).toBeUndefined();
});
it('loads pinned bytes once and preserves the native manager receiver, options and canonical metadata URL',async()=>{
  const f=fixture(),options={guard:vi.fn(),signal:new AbortController().signal};
  const first=await f.manager.loadExtensionURL('gandiLighting',true,options);
  expect(first).toMatch(/^blob:/);
  expect(f.manager.loadExtensionURL).not.toBeUndefined();
  expect(f.read).toHaveBeenCalledExactlyOnceWith('gandi-lighting.js');
  expect(f.nativeLoad).toHaveBeenCalledWith('https://gandi-runtime.invalid/engine/gandi-lighting.js',true,{guard:options.guard,signal:expect.any(AbortSignal)});
  expect(await f.manager.loadExtensionURL('https://old.invalid/engine/gandi-lighting.js?old=1')).toBe(first);
  expect(f.read).toHaveBeenCalledTimes(1);
  f.integration.assertLoaded();f.integration.dispose();
});
it('propagates caller cancellation to the native loader without poisoning readiness',async()=>{
  const f=fixture(),cancel=new AbortController();let loadingSignal:AbortSignal|undefined;
  f.nativeLoad.mockImplementation(async function(_url,_replace,options){loadingSignal=options.signal;return await new Promise((_resolve,reject)=>options.signal.addEventListener('abort',()=>reject(options.signal.reason),{once:true}));});
  const task=f.manager.loadExtensionURL('gandiLighting',false,{signal:cancel.signal});cancel.abort(new DOMException('Cancelled','AbortError'));
  await expect(task).rejects.toMatchObject({name:'AbortError'});expect(loadingSignal?.aborted).toBe(true);expect(()=>f.integration.assertLoaded()).not.toThrow();f.integration.dispose();
});
it('disposal cancels an in-flight native execution scope and old generations cannot poison a new project',async()=>{
  const f=fixture();
  f.nativeLoad.mockRejectedValueOnce(Object.assign(new Error('old project'),{code:'E_PROJECT_CHANGED'}));
  await expect(f.manager.loadExtensionURL('gandiLighting')).rejects.toThrow('old project');expect(()=>f.integration.assertLoaded()).not.toThrow();
  f.nativeLoad.mockImplementation(async function(_url,_replace,options){return await new Promise((_resolve,reject)=>options.signal.addEventListener('abort',()=>reject(options.signal.reason),{once:true}));});
  const task=f.manager.loadExtensionURL('gandiLighting');f.integration.dispose();await expect(task).rejects.toMatchObject({name:'AbortError'});
});
it('deduplicates concurrent resource reads without replacing global fetch',async()=>{
  const fetcher=globalThis.fetch,f=fixture();
  const [one,two]=await Promise.all([f.manager.loadExtensionURL('gandiPhysics'),f.manager.loadExtensionURL('gandiPhysics')]);
  expect(one).toBe(two);expect(f.read).toHaveBeenCalledTimes(1);expect(globalThis.fetch).toBe(fetcher);f.integration.dispose();
});
it('delegates unknown extensions and rewrites to application hooks',async()=>{
  const f=fixture();expect(await f.manager.loadExtensionURL('customExtension')).toBe('customExtension');
  expect(f.rewrite).toHaveBeenCalledExactlyOnceWith('customExtension');expect(f.read).not.toHaveBeenCalled();f.integration.dispose();
});
it('surfaces a missing pinned resource, retries a later request and never uses a network fallback',async()=>{
  const f=fixture();f.read.mockRejectedValueOnce(new Error('Resource is not packaged.'));
  await expect(f.manager.loadExtensionURL('gandiPhysics')).rejects.toThrow('not packaged');
  expect(()=>f.integration.assertLoaded()).toThrow('Unable to load bundled engine gandiPhysics');
  await f.manager.loadExtensionURL('gandiPhysics');expect(()=>f.integration.assertLoaded()).not.toThrow();expect(f.rewrite).not.toHaveBeenCalled();f.integration.dispose();
});
it('cannot create a late blob after disposal and restores chained application hooks',async()=>{
  const f=fixture(),create=vi.spyOn(URL,'createObjectURL');let finish!:(bytes:ArrayBuffer)=>void;
  f.read.mockImplementation(()=>new Promise(resolve=>{finish=resolve;}));
  const task=f.manager.loadExtensionURL('gandiPhysics');f.integration.dispose();finish(new ArrayBuffer(0));
  await expect(task).rejects.toMatchObject({name:'AbortError'});expect(create).not.toHaveBeenCalled();
  expect(f.manager.securityManager.rewriteExtensionURL).toBe(f.rewrite);
});
it('revokes resources exactly once and does not clobber a later hook',async()=>{
  const f=fixture(),revoke=vi.spyOn(URL,'revokeObjectURL'),url=await f.manager.loadExtensionURL('gandiPhysics');
  const later=vi.fn();f.manager.loadExtensionURL=later;f.integration.dispose();f.integration.dispose();
  expect(revoke).toHaveBeenCalledExactlyOnceWith(url);expect(f.manager.loadExtensionURL).toBe(later);
});
it('the loader adaptation leaves local bytes intact and still cache busts HTTP downloads',async()=>{
  const source="const downloadURL = new URL(url); downloadURL.searchParams.set('t', String(Date.now())); return downloadURL.href;";
  const adapted=new Function('url',preserveLocalExtensionURL(source));
  const url=URL.createObjectURL(new Blob(['globalThis.sample=1;'],{type:'text/javascript'}));
  try{expect(adapted(url)).toBe(url);expect(await (await fetch(adapted(url))).text()).toBe('globalThis.sample=1;');}finally{URL.revokeObjectURL(url);}
  expect(adapted('data:text/javascript,void%200')).toBe('data:text/javascript,void%200');
  expect(new URL(adapted('https://other.invalid/extension.js?x=1#hash')).searchParams.has('t')).toBe(true);
  expect(()=>preserveLocalExtensionURL('changed upstream')).toThrow('contract changed');
  expect(()=>preserveLocalExtensionURL(source+source)).toThrow('contract changed');
});
