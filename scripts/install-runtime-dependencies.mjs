import {installRuntimeDependencies} from '../packages/gandi-runtime/build/dependencies.mjs';
await installRuntimeDependencies({root: new URL('../', import.meta.url)});
