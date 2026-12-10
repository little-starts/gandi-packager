import {decodeAudio} from './audio-codecs';
import {encodeWave, resamplePCM} from './audio-pcm';
import {assetMD5} from './asset-md5';
import {analyzeProject} from './project-data';
import {safePath} from './bytes';
import {PackagerError} from './errors';
import type {AudioSettings} from './audio-settings';
import type {AudioConversionStats, InspectedProject, JsonObject, ProgressEvent} from './types';
import {assetFile, legacyAssets} from './sb2-assets';

/** Operates only on a worker-owned project copy. No VM or project code is run. */
export async function convertProjectAudio(project: InspectedProject, settings: AudioSettings, progress: (event: ProgressEvent) => void) {
  const stats: AudioConversionStats = {converted: 0, references: 0, inputBytes: 0, outputBytes: 0};
  if (!project.json || !project.projectPath) throw new PackagerError('AUDIO_FORMAT', 'Audio conversion currently requires a Scratch 3 or Gandi project.');
  const sounds = new Map<string, JsonObject[]>(), librarySounds = new Map<string, JsonObject[]>(), queue: unknown[] = [project.json];
  while (queue.length) {
    const node = queue.pop(); if (!node || typeof node !== 'object') continue;
    if (Array.isArray(node)) {for (const child of node) queue.push(child); continue;}
    const record = node as JsonObject;
    if (typeof record.isStage === 'boolean' && Array.isArray(record.sounds)) for (const sound of record.sounds) {
      if (!sound || typeof sound !== 'object' || Array.isArray(sound)) throw new PackagerError('AUDIO_REFERENCE', 'Invalid sound record.');
      const path = typeof sound.md5ext === 'string' ? sound.md5ext : typeof sound.assetId === 'string' && typeof sound.dataFormat === 'string' ? `${sound.assetId}.${sound.dataFormat}` : '';
      if (!path) throw new PackagerError('AUDIO_REFERENCE', 'Sound is missing its asset reference.');
      safePath(path); const references = sounds.get(path) || []; references.push(sound); sounds.set(path, references);
    }
    for (const child of Object.values(record)) queue.push(child);
  }
  const libraryEntries = (project.json as JsonObject)?.gandi?.library?.entries;
  if (Array.isArray(libraryEntries)) for (const entry of libraryEntries) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry) || entry.type !== 'sound') continue;
    const path = typeof entry.md5ext === 'string' ? entry.md5ext : typeof entry.assetId === 'string' && typeof entry.dataFormat === 'string' ? `${entry.assetId}.${entry.dataFormat}` : '';
    if (!path || !sounds.has(path)) continue;
    const list = librarySounds.get(path) || []; list.push(entry as JsonObject); librarySounds.set(path, list);
  }
  const legacy = new Map<string, import('./types').AssetReference>();
  for (const {reference, record, idKey} of legacyAssets(project.json)) if (idKey === 'soundID') {
    const key = `${reference.archivePath || ''}\0${reference.path}`;
    const references = sounds.get(key) || []; references.push(record); sounds.set(key, references); legacy.set(key, reference);
  }
  const prefix = project.projectPath.slice(0, project.projectPath.lastIndexOf('/') + 1), removals: Array<{path: string; key: string; id?: string}> = [];
  const report = () => progress({phase: 'assets', completed: stats.converted, total: sounds.size,
    message: 'convert-audio', done: stats.converted === sounds.size, conversion: {kind: 'audio', stats: {...stats}}});
  report();
  for (const [group, references] of sounds) {
    const old = legacy.get(group), path = old?.path || group;
    const key = project.files.has(path) ? path : prefix + path, bytes = old ? assetFile(project, old) : project.files.get(key);
    if (!bytes) throw new PackagerError('MISSING_ASSET', `Missing audio asset: ${path}`);
    let output: Uint8Array, sampleCount: number;
    try {
      const pcm = resamplePCM(await decodeAudio(bytes), settings.sampleRate); sampleCount = pcm.channels[0].length; output = encodeWave(pcm);
    } catch (error) {
      if (error instanceof PackagerError) throw new PackagerError(error.code, `Cannot convert sound ${path}: ${error.message}`);
      throw new PackagerError('AUDIO_DECODE', `Cannot decode sound: ${path}`);
    }
    if (stats.outputBytes + output.length > 256 * 1024 * 1024) throw new PackagerError('AUDIO_SIZE', 'Converted project audio exceeds 256 MiB.');
    const id = assetMD5(output), newPath = path.slice(0, path.lastIndexOf('/') + 1) + id + '.wav', newKey = old ? prefix + newPath : key.slice(0, key.length - path.length) + newPath;
    const existing = project.files.get(newKey);
    if (existing && (existing.length !== output.length || !existing.every((value, index) => output[index] === value))) throw new PackagerError('AUDIO_COLLISION', 'Converted sound would overwrite a different asset.');
    project.files.set(newKey, output);
    if (!old) removals.push({path, key, id: references[0].assetId});
    for (const reference of references) {
      if (old) {
        Object.assign(reference, {md5: newPath, format: '', rate: settings.sampleRate, sampleCount});
        // The runtime layout assigns a local ID to the converted bytes. The old
        // number must not send the VM back to the retained original sound.
        delete reference.soundID;
      } else {
        Object.assign(reference, {assetId: id, md5ext: newPath, dataFormat: 'wav', format: '', rate: settings.sampleRate, sampleCount});
        if (Object.hasOwn(reference, 'md5')) reference.md5 = newPath;
      }
    }
    if (!old) for (const entry of librarySounds.get(path) || []) {
      Object.assign(entry, {assetId: id, md5ext: newPath, dataFormat: 'wav'});
      if (Object.hasOwn(entry, 'md5')) entry.md5 = newPath;
      if (entry.meta && typeof entry.meta === 'object' && !Array.isArray(entry.meta)) {
        Object.assign(entry.meta, {rate: settings.sampleRate, sampleCount});
      }
    }
    stats.converted++; stats.references += references.length; stats.inputBytes += bytes.length; stats.outputBytes += output.length;
    report();
  }
  // Retain originals mentioned by library/vendor data or block strings. Never
  // infer that a file is unused merely because it is no longer in sounds[].
  const strings: string[] = [];
  queue.push(project.json);
  while (queue.length) {
    const node = queue.pop();
    if (typeof node === 'string') strings.push(node);
    else if (node && typeof node === 'object') for (const value of Object.values(node)) queue.push(value);
  }
  for (const {path, key, id} of removals) {
    if (!strings.some(value => value.includes(path) || (!!id && value.includes(id)))) project.files.delete(key);
  }
  project.analysis.assets = analyzeProject(project.json).assets;
  return {project, stats};
}
