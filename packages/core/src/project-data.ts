import {unzipSync, zipSync} from 'fflate';
import {safePath, text} from './bytes';
import {PackagerError} from './errors';
import type {InspectedProject, JsonObject, ProjectAnalysis, ProgressEvent} from './types';
import {legacyAssets} from './sb2-assets';
import {runtimeProjectFiles} from './project-layout';

/** Walk serialized data without dropping vendor fields or dormant scenes. */
export function analyzeProject(json: JsonObject | null): ProjectAnalysis {
  const extensions = new Set<string>();
  const capabilities = new Set<string>();
  const assets = new Map<string, string>();
  let targetCount = 0;
  const visit = (node: unknown, location: string): void => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { node.forEach((child, i) => visit(child, `${location}[${i}]`)); return; }
    const obj = node as JsonObject;
    if (typeof obj.md5ext === 'string') assets.set(safePath(obj.md5ext), location);
    else if (typeof obj.assetId === 'string' && typeof obj.dataFormat === 'string') {
      assets.set(safePath(`${obj.assetId}.${obj.dataFormat}`), location);
    }
    if (Array.isArray(obj.extensions)) obj.extensions.forEach((id: unknown) => { if (typeof id === 'string') extensions.add(id); });
    if (obj.extensionURLs && typeof obj.extensionURLs === 'object') Object.keys(obj.extensionURLs).forEach(id => extensions.add(id));
    if (obj.wildExtensions && typeof obj.wildExtensions === 'object') {
      for (const [key, value] of Object.entries(obj.wildExtensions)) {
        const id = value && typeof value === 'object' ? (value as JsonObject).id : undefined;
        extensions.add(typeof id === 'string' && id ? id : key);
      }
    }
    if (obj.tilemap) capabilities.add('tilemap');
    if (obj.gandiCompiledProgram) capabilities.add('precompiled');
    if (obj.gandi?.library || (location === '$' && obj.library)) capabilities.add('library');
    for (const [key, value] of Object.entries(obj)) visit(value, `${location}.${key}`);
  };
  visit(json, '$');
  if (Array.isArray(json?.targets)) targetCount = json.targets.length + (Array.isArray(json.scenes)?json.scenes:[]).reduce((count:number,scene:JsonObject)=>count+(Array.isArray(scene?.targets)?scene.targets.length:0),0);
  const sceneCount = Array.isArray(json?.scenes) ? json.scenes.length : 1;
  if (json?.scenes) capabilities.add('scenes');
  const gandi3 = json?.meta?.editor === 'gandi3' || !!json?.meta?.gandiScenes || !!json?.scenes || capabilities.has('tilemap');
  const legacy = legacyAssets(json);
  if (legacy.length || (typeof json?.objName === 'string' && !Array.isArray(json.targets))) {
    const count = (object: JsonObject): number => !object || typeof object.objName !== 'string' ? 0 :
      1 + (Array.isArray(object.children) ? object.children.reduce((total: number, child: JsonObject) => total + count(child), 0) : 0);
    targetCount = count(json!);
  }
  return {
    runtime: gandi3 ? 'gandi3' : json?.gandi ? 'gandi' : null,
    scenes: sceneCount, targets: targetCount, extensions: [...extensions].sort(),
    capabilities: [...capabilities].sort(), assets: [...assets].map(([path, source]) => ({path, source})).concat(legacy.map(asset => asset.reference))
  };
}

export function unpackProject(bytes: Uint8Array, maximum = Number.POSITIVE_INFINITY) {
  let total = 0;
  return unzipSync(bytes, {filter: entry => {
    total += entry.originalSize;
    if (total > maximum) throw new PackagerError('PROJECT_SIZE', 'Expanded archive exceeds its size limit.');
    return true;
  }});
}

export function inspectBytes(bytes: Uint8Array, progress?: (event: ProgressEvent) => void): InspectedProject {
  if (!bytes.length) throw new PackagerError('EMPTY_PROJECT', 'The project is empty.');
  let json: JsonObject | null = null;
  let format: InspectedProject['format'] = 'json';
  let projectPath: string | null = null;
  const files = new Map<string, Uint8Array>();
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    let entries: Record<string, Uint8Array>;
    try { entries = unpackProject(bytes); } catch (error) { if (error instanceof PackagerError) throw error; throw new PackagerError('INVALID_ZIP', 'Cannot read project archive.', error); }
    for (const [name, data] of Object.entries(entries)) {
      if (!name.endsWith('/')) files.set(safePath(name), data);
    }
    const candidates = [...files.keys()].filter(name => name === 'project.json' || name.endsWith('/project.json'));
    if (!files.has('project.json') && candidates.length !== 1) throw new PackagerError('PROJECT_JSON', 'Archive must contain a root project.json or exactly one wrapped project.json.');
    projectPath = files.has('project.json') ? 'project.json' : candidates[0];
    json = parseProject(files.get(projectPath)!);
    format = Array.isArray(json.targets) ? 'sb3' : 'sb2';
  } else if (text(bytes.subarray(0, Math.min(10, bytes.length))).startsWith('ScratchV')) {
    format = 'sb1';
  } else {
    json = parseProject(bytes);
    projectPath = 'project.json';
    files.set(projectPath, bytes);
  }
  progress?.({phase: 'analyze', completed: 1, total: 1});
  return {original: bytes.slice(), format, json, files, projectPath, analysis: analyzeProject(json)};
}

function parseProject(bytes: Uint8Array): JsonObject {
  try {
    const parsed = JSON.parse(text(bytes));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) ||
        (!Array.isArray(parsed.targets) && typeof parsed.objName !== 'string')) throw new Error('Missing project structure');
    return parsed;
  } catch (error) { throw new PackagerError('INVALID_PROJECT', 'Not a supported project document.', error); }
}

export function encodeProject(project: InspectedProject): Uint8Array {
  if (!project.json || !project.projectPath) return project.original.slice();
  return zipSync(Object.fromEntries(runtimeProjectFiles(project)), {level: 0});
}

