import {safePath} from './bytes';
import {PackagerError} from './errors';
import type {AssetReference, JsonObject} from './types';

export interface LegacyAsset {
  reference: AssetReference;
  record: JsonObject;
  idKey: 'baseLayerID' | 'textLayerID' | 'soundID';
}

/** Scratch 2 stores remote hashes and local numbered filenames separately. */
export function legacyAssets(json: JsonObject | null): LegacyAsset[] {
  if (!json || Array.isArray(json.targets) || typeof json.objName !== 'string') return [];
  const assets: LegacyAsset[] = [];
  const add = (record: JsonObject, field: string, idKey: LegacyAsset['idKey'], source: string, fallback?: string) => {
    const value = record[field];
    if (typeof value !== 'string' || !value) throw new PackagerError('LEGACY_ASSET_REFERENCE', `Missing Scratch 2 asset at ${source}.${field}.`);
    safePath(value);
    const dot = value.indexOf('.'), extension = dot < 0 ? fallback : value.slice(dot + 1);
    if (!extension || !/^[a-z0-9]+$/i.test(extension)) throw new PackagerError('LEGACY_ASSET_REFERENCE', `Invalid Scratch 2 asset: ${value}`);
    const path = safePath(dot < 0 ? `${value}.${extension}` : value);
    const id = record[idKey];
    const numbered = (typeof id === 'number' && Number.isSafeInteger(id)) || (typeof id === 'string' && /^-?\d+$/.test(id));
    assets.push({record, idKey, reference: {path, source: `${source}.${field}`,
      ...(numbered ? {archivePath: safePath(`${id}.${idKey === 'textLayerID' ? 'png' : idKey === 'soundID' ? extension.toLowerCase() : extension}`)} : {})}});
  };
  const visit = (object: JsonObject, source: string) => {
    if (!object || typeof object.objName !== 'string') return;
    if (Array.isArray(object.costumes)) object.costumes.forEach((costume, index) => {
      if (!costume || typeof costume !== 'object') throw new PackagerError('LEGACY_ASSET_REFERENCE', 'Invalid Scratch 2 costume.');
      const location = `${source}.costumes[${index}]`;
      add(costume, 'baseLayerMD5', 'baseLayerID', location, 'png');
      if (costume.textLayerMD5) add(costume, 'textLayerMD5', 'textLayerID', location, 'png');
    });
    if (Array.isArray(object.sounds)) object.sounds.forEach((sound, index) => {
      if (!sound || typeof sound !== 'object') throw new PackagerError('LEGACY_ASSET_REFERENCE', 'Invalid Scratch 2 sound.');
      add(sound, 'md5', 'soundID', `${source}.sounds[${index}]`);
    });
    if (Array.isArray(object.children)) object.children.forEach((child, index) => visit(child, `${source}.children[${index}]`));
  };
  visit(json, '$');
  return assets;
}

/** Prefer local numbered bytes, as the original loader does; resolve hashes remotely. */
export function assetFile(project: {files: Map<string, Uint8Array>; projectPath: string | null}, reference: AssetReference) {
  const prefix = project.projectPath?.slice(0, project.projectPath.lastIndexOf('/') + 1) || '';
  for (const path of [reference.archivePath, reference.path]) if (path) {
    for (const key of new Set([prefix + path, path])) if (project.files.has(key)) return project.files.get(key)!;
  }
  return undefined;
}
