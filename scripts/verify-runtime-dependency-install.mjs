import {mkdtempSync, mkdirSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
import {installRuntimeDependencies, readDependencyProfile, verifyRuntimeDependencies} from '../packages/gandi-runtime/build/dependencies.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const parent = path.join(root, '.local'); mkdirSync(parent, {recursive:true});
const directory = mkdtempSync(path.join(parent, 'dependency-install-'));
const profile = readDependencyProfile();
// Deliberately nonexistent: installation cannot obtain packages from a source checkout.
const local = {source:path.join(directory,'no-source-checkout'),snapshot:path.join(directory,'no-snapshot'),commit:profile.manifest.gandiCommit,dependencyRoots:[]};
writeFileSync(path.join(directory,'runtime.local.json'),JSON.stringify(local,null,2)+'\n');
const installed = await installRuntimeDependencies({root:directory});
verifyRuntimeDependencies({root:directory,local:installed});
const require = createRequire(path.join(path.dirname(installed.dependencyRoots[0]),'package.json'));
for(const name of ['ajv','pify','scratch-storage','scratch-audio','@turbowarp/scratch-svg-renderer','twgl.js','buffer/','url/']) {
  const resolved = require.resolve(name);
  if(!path.resolve(resolved).startsWith(path.resolve(directory)+path.sep))throw new Error('A runtime dependency escaped the isolated installation.');
}
const report = {checkedAt:new Date().toISOString(),scope:'Fresh npm ci with the distributed runtime profile; no Gandi source checkout or preinstalled runtime node_modules, lifecycle scripts disabled. Dependency installation only, not full VM build or gameplay.',
  platform:process.platform,architecture:process.arch,...installed.dependencies,passed:true};
writeFileSync(path.join(directory,'verification.json'),JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify(report));
