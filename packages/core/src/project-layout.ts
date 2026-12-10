import {utf8} from './bytes';
import {PackagerError} from './errors';
import {assetFile, legacyAssets} from './sb2-assets';
import type {InspectedProject} from './types';

/** Preserve source files while supplying the root paths required by the VM. */
export function runtimeProjectFiles(project: InspectedProject): Map<string, Uint8Array> {
  const entries = new Map(project.files);
  if (!project.json || !project.projectPath) return entries;
  entries.set(project.projectPath, utf8.encode(JSON.stringify(project.json)));
  const prefix = project.projectPath.slice(0, project.projectPath.lastIndexOf('/') + 1);
  if (prefix) for (const [path, data] of [...entries]) if (path.startsWith(prefix)) {
    const alias = path.slice(prefix.length), existing = entries.get(alias);
    if (existing && (existing.length !== data.length || !existing.every((value, index) => value === data[index]))) {
      throw new PackagerError('PROJECT_PATH_COLLISION', `Wrapped project has conflicting files at ${alias}.`);
    }
    entries.set(alias, data);
  }
  // The VM reads numbered SB2 assets even when the input came from remote JSON.
  // Allocate collision-free local IDs on an output-only copy, including text ID 0
  // (which the upstream reader otherwise treats as an absent text layer).
  const json = structuredClone(project.json), assets = legacyAssets(json);
  const localIDs = new Map<string, number>();
  let nextID = 1;
  for (const {reference, record, idKey} of assets) {
    const bytes = assetFile(project, reference);
    if (!bytes) throw new PackagerError('MISSING_ASSET', `Missing asset: ${reference.path}`, reference);
    const key = `${idKey}\0${reference.archivePath || ''}\0${reference.path}`;
    let id = localIDs.get(key);
    if (id === undefined) {
      const extension = idKey === 'textLayerID' ? 'png' : reference.path.slice(reference.path.indexOf('.') + 1);
      const runtimeExtension = idKey === 'soundID' ? extension.toLowerCase() : extension;
      const originalID = Number(record[idKey]);
      if (Number.isSafeInteger(originalID) && originalID >= (idKey === 'textLayerID' ? 1 : 0) &&
          reference.archivePath === `${originalID}.${runtimeExtension}` && entries.get(reference.archivePath) === bytes) id = originalID;
      else {
        while ([extension, extension.toLowerCase()].some(ext => entries.has(`${nextID}.${ext}`))) nextID++;
        id = nextID++;
        entries.set(`${id}.${runtimeExtension}`, bytes);
      }
      localIDs.set(key, id);
    }
    record[idKey] = id;
  }
  entries.set('project.json', utf8.encode(JSON.stringify(json)));
  return entries;
}
