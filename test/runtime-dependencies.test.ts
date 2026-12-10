import {mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, symlinkSync, realpathSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {afterEach, expect, it} from 'vitest';
import {readDependencyProfile, verifyRuntimeDependencies, linkRuntimeDependencies, installRuntimeDependencies, type RuntimeDependencyState} from '../packages/gandi-runtime/build/dependencies.mjs';

const created: string[] = [], commit = 'a'.repeat(40);
const json = (file: string, value: unknown) => {mkdirSync(path.dirname(file), {recursive:true});writeFileSync(file,JSON.stringify(value)+'\n');};
afterEach(() => {
  for (const directory of created.splice(0)) {
    const relative = path.relative(tmpdir(), directory);
    if (relative.startsWith('..') || !relative.startsWith('gandi-dependency-test-')) throw new Error('Invalid test cleanup path');
    rmSync(directory,{recursive:true,force:true});
  }
});
function fixture() {
  const root = mkdtempSync(path.join(tmpdir(), 'gandi-dependency-test-')); created.push(root);
  const profileDirectory = path.join(root, 'profile');
  const manifest = {name:'fixture',version:'1.0.0',gandiCommit:commit,dependencies:{fixture:'1.0.0'}};
  const lock = {lockfileVersion:3,packages:{'':{dependencies:manifest.dependencies},'node_modules/fixture':{
    version:'1.0.0',resolved:'https://registry.npmjs.org/fixture/-/fixture-1.0.0.tgz',integrity:'sha512-YXV0aG9yZWQ='
  }}};
  json(path.join(profileDirectory,'package.json'),manifest);json(path.join(profileDirectory,'package-lock.json'),lock);
  const profile=readDependencyProfile(profileDirectory),directory=path.join(root,'.cache/runtime-dependencies',profile.profileSHA256);
  const dependencies={profileSHA256:profile.profileSHA256,manifestSHA256:profile.manifestSHA256,lockSHA256:profile.lockSHA256,nodeVersion:process.version,npmVersion:'fixture',scripts:false};
  const local:RuntimeDependencyState={source:path.join(root,'bare-source.git'),snapshot:path.join(root,'snapshot'),commit,dependencyRoots:[path.join(directory,'node_modules')],dependencies};
  mkdirSync(directory,{recursive:true});
  writeFileSync(path.join(directory,'package.json'),profile.manifestBytes);writeFileSync(path.join(directory,'package-lock.json'),profile.lockBytes);
  json(path.join(directory,'install.json'),dependencies);json(path.join(directory,'node_modules/.package-lock.json'),{lockfileVersion:3});
  json(path.join(directory,'node_modules/fixture/package.json'),{version:'1.0.0'});
  json(path.join(root,'runtime.local.json'),local);
  return {root,profileDirectory,manifest,lock,directory,local,dependencies};
}

it('rejects changed lock selections, mutable sources and local dependency links',()=>{
  const state=fixture();expect(readDependencyProfile(state.profileDirectory).manifest.gandiCommit).toBe(commit);
  json(path.join(state.profileDirectory,'package.json'),{...state.manifest,dependencies:{fixture:'2.0.0'}});
  expect(()=>readDependencyProfile(state.profileDirectory)).toThrow('do not agree');
  json(path.join(state.profileDirectory,'package.json'),state.manifest);
  for(const resolved of ['file:../private','https://example.invalid/package.tgz','https://codeload.github.com/Gandi-IDE/scratch-parser/tar.gz/master']) {
    json(path.join(state.profileDirectory,'package-lock.json'),{...state.lock,packages:{...state.lock.packages,'node_modules/fixture':{...state.lock.packages['node_modules/fixture'],resolved}}});
    expect(()=>readDependencyProfile(state.profileDirectory)).toThrow();
  }
  json(path.join(state.profileDirectory,'package-lock.json'),{...state.lock,packages:{...state.lock.packages,'node_modules/fixture':{...state.lock.packages['node_modules/fixture'],link:true}}});
  expect(()=>readDependencyProfile(state.profileDirectory)).toThrow('unlocked or local');
});
it('accepts a matching isolated install and refuses legacy roots, missing or changed installed packages and receipts',()=>{
  const state=fixture();expect(verifyRuntimeDependencies(state)).toEqual(state.dependencies);
  expect(()=>verifyRuntimeDependencies({...state,local:{...state.local,dependencyRoots:[path.join(state.local.source,'node_modules')]}})).toThrow('runtime:deps');
  json(path.join(state.directory,'node_modules/fixture/package.json'),{version:'9.0.0'});
  expect(()=>verifyRuntimeDependencies(state)).toThrow('runtime:deps');
  json(path.join(state.directory,'node_modules/fixture/package.json'),{version:'1.0.0'});
  rmSync(path.join(state.directory,'install.json'));
  expect(()=>verifyRuntimeDependencies(state)).toThrow('runtime:deps');
});
it('updates only snapshot symlinks and leaves old dependencies and real directories intact',()=>{
  const state=fixture(),original=path.join(state.root,'original/node_modules');mkdirSync(original,{recursive:true});
  writeFileSync(path.join(original,'sentinel'),'unchanged');
  for(const name of ['scratch-vm','scratch-render']) {
    const parent=path.join(state.local.snapshot,name);mkdirSync(parent,{recursive:true});
    symlinkSync(original,path.join(parent,'node_modules'),process.platform==='win32'?'junction':'dir');
  }
  linkRuntimeDependencies(state.local);linkRuntimeDependencies(state.local);
  expect(readFileSync(path.join(original,'sentinel'),'utf8')).toBe('unchanged');
  expect(realpathSync(path.join(state.local.snapshot,'scratch-vm/node_modules'))).toBe(realpathSync(state.local.dependencyRoots[0]));
  const actual=path.join(state.root,'real-snapshot');mkdirSync(path.join(actual,'scratch-vm/node_modules'),{recursive:true});
  expect(()=>linkRuntimeDependencies({...state.local,snapshot:actual})).toThrow('real node_modules');
  expect(existsSync(path.join(actual,'scratch-vm/node_modules'))).toBe(true);
  const monorepo=path.join(state.root,'monorepo-snapshot');
  for(const name of ['packages/vm','packages/render']) mkdirSync(path.join(monorepo,name),{recursive:true});
  linkRuntimeDependencies({...state.local,snapshot:monorepo});
  expect(realpathSync(path.join(monorepo,'packages/vm/node_modules'))).toBe(realpathSync(state.local.dependencyRoots[0]));
  expect(realpathSync(path.join(monorepo,'packages/render/node_modules'))).toBe(realpathSync(state.local.dependencyRoots[0]));
});
it('removes a previous success receipt when installation fails and preserves the selected config',async()=>{
  const state=fixture(),npmCli=path.join(state.root,'failing-npm.cjs');writeFileSync(npmCli,'process.exit(9)');
  const previous=readFileSync(path.join(state.root,'runtime.local.json'),'utf8');
  await expect(installRuntimeDependencies({...state,npmCli})).rejects.toThrow('exit 9');
  expect(existsSync(path.join(state.directory,'install.json'))).toBe(false);
  expect(readFileSync(path.join(state.root,'runtime.local.json'),'utf8')).toBe(previous);
});
