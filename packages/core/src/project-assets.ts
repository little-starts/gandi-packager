import {checkAbort, PackagerError} from './errors';
import {abortable} from './project-task';
import type {InspectedProject, PrepareOptions} from './types';
import {assetFile} from './sb2-assets';
import {assetMD5} from './asset-md5';

/** Populate only the caller's owned inspected copy; include inactive-scene assets. */
export async function resolveProjectAssets(project:InspectedProject,options:Pick<PrepareOptions,'signal'|'onProgress'|'resolveAsset'>) {
  for(let i=0;i<project.analysis.assets.length;i++) {
    checkAbort(options.signal);
    const reference=project.analysis.assets[i];
    const prefix=project.projectPath?.slice(0,project.projectPath.lastIndexOf('/')+1)||'';
    if(!assetFile(project,reference)) {
      if(!options.resolveAsset)throw new PackagerError('MISSING_ASSET',`Missing asset: ${reference.path}`,reference);
      const bytes=await abortable(options.resolveAsset(reference,options.signal),options.signal);
      if(!(bytes instanceof Uint8Array))throw new PackagerError('MISSING_ASSET',`Missing asset: ${reference.path}`,reference);
      // Content-addressed names must match the supplied bytes; a resolver cannot substitute other data.
      const hashed=/^([0-9a-f]{32})\.[a-z0-9]+$/i.exec(reference.path.split('/').pop()!);
      if(hashed && assetMD5(bytes)!==hashed[1].toLowerCase())throw new PackagerError('ASSET_INTEGRITY',`Asset content does not match its name: ${reference.path}`,reference);
      project.files.set(prefix+reference.path,bytes);
    }
    options.onProgress?.({phase:'assets',completed:i+1,total:project.analysis.assets.length});
  }
  checkAbort(options.signal);
}
