import {expect,it} from 'vitest';
import {mkdtemp,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createNodeCompiler} from '../packages/core/src/node-compiler';
import {defaultPlayerOptions,type AuthoringCompilerRequest} from '../packages/core/src';

const request:AuthoringCompilerRequest={bytes:new Uint8Array([1]),tool:new Uint8Array([2]),runtime:{id:'gandi3',version:'fixture'},player:defaultPlayerOptions,resources:[]};
it('requires an explicit executable and bounded timeout',()=>{
  expect(()=>createNodeCompiler({executable:'electron'})).toThrow('absolute');
  expect(()=>createNodeCompiler({executable:path.resolve('missing'),timeoutMs:0})).toThrow('timeout');
});
it('reports launch failure, removes only its owned directory and rejects pre-aborted work',async()=>{
  const directory=await mkdtemp(path.join(tmpdir(),'compiler-test-'));
  try {
    const compile=createNodeCompiler({executable:path.join(directory,'missing-electron'),temporaryDirectory:directory});
    await expect(compile(request)).rejects.toMatchObject({code:'COMPILER_LAUNCH_FAILED'});
    expect(await readdir(directory)).toEqual([]);
    await expect(compile(request,AbortSignal.abort())).rejects.toMatchObject({name:'AbortError'});
    expect(await readdir(directory)).toEqual([]);
  }finally{await rm(directory,{recursive:true,force:true});}
});
