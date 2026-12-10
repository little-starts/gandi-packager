import {snapshotGandiRuntime} from '../packages/gandi-runtime/build/snapshot-runtime.mjs';
await snapshotGandiRuntime({root:new URL('../',import.meta.url),source:process.argv.filter(value=>value!=='--')[2] || process.env.GANDI3_SOURCE});
