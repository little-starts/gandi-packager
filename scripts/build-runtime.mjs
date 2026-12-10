import {buildGandiRuntime} from '../packages/gandi-runtime/build/build-runtime.mjs';
await buildGandiRuntime({root:new URL('../',import.meta.url)});
