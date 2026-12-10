import type {Zippable} from 'fflate';
import {projectTask} from './project-task';

/** Whole archive operations run off the caller thread, including STORE and CRC work. */
export const zipFiles=(files:Zippable,signal?:AbortSignal,level:0|6=6)=>
  projectTask<Uint8Array>('zip',{files,level},{signal});
export const unzipFiles=(bytes:Uint8Array,signal?:AbortSignal,maximum?:number)=>
  projectTask<Record<string,Uint8Array>>('unzip',{bytes,maximum},{signal});
