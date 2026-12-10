import {assetMD5} from './asset-md5';
import {safePath} from './bytes';
import {checkAbort, PackagerError} from './errors';
import {analyzeProject} from './project-data';
import type {CostumeSettings} from './costume-settings';
import type {InspectedProject, JsonObject, TaskContext} from './types';

export interface CostumeRaster {
  data: Uint8Array;
  /** Logical view box before multiplying by the bake scale. */
  x: number; y: number; width: number; height: number;
  metadataCenter?: [number, number];
}
export type CostumeRasterResult = CostumeRaster | {reason: string};
export interface CostumeRasterizer {
  rasterize(svg: Uint8Array, scale: 2 | 4, maxDimension?: number): Promise<CostumeRasterResult>;
  dispose(): void;
}
export interface CostumeConversionStats {
  converted: number; retained: number; references: number; inputBytes: number; outputBytes: number;
  /** RGBA bytes of converted PNG dimensions, counted once per costume reference. */
  textureBytes: number;
  reasons: Record<string, number>;
}

/** Mutates a preparation-owned copy; originals are always retained for other references. */
export async function convertProjectCostumes(project: InspectedProject, settings: CostumeSettings,
  rasterizer: CostumeRasterizer, context: TaskContext = {}, maxDimension = 2048): Promise<CostumeConversionStats> {
  if (!Number.isSafeInteger(maxDimension) || maxDimension < 256 || maxDimension > 16384) {
    throw new PackagerError('INVALID_OPTION', 'Invalid player maxTextureDimension.');
  }
  if (!project.json || !project.projectPath || project.format === 'sb2' || project.format === 'sb1' || typeof project.json.objName === 'string') {
    throw new PackagerError('COSTUME_FORMAT', 'Costume baking currently requires a Scratch 3 or Gandi project.');
  }
  const stats: CostumeConversionStats = {converted: 0, retained: 0, references: 0, inputBytes: 0, outputBytes: 0, textureBytes: 0, reasons: {}};
  const costumes = new Map<string, JsonObject[]>(), queue: unknown[] = [project.json];
  while (queue.length) {
    checkAbort(context.signal);
    const node = queue.pop();
    if (!node || typeof node !== 'object') continue;
    if (Array.isArray(node)) {for (const child of node) queue.push(child); continue;}
    const target = node as JsonObject;
    if (typeof target.isStage === 'boolean' && Array.isArray(target.costumes)) for (const costume of target.costumes) {
      if (!costume || typeof costume !== 'object' || Array.isArray(costume)) throw new PackagerError('COSTUME_REFERENCE', 'Invalid costume record.');
      if (String(costume.dataFormat).toLowerCase() !== 'svg') continue;
      const path = typeof costume.md5ext === 'string' ? costume.md5ext : typeof costume.assetId === 'string' ? `${costume.assetId}.svg` : '';
      if (!path) throw new PackagerError('COSTUME_REFERENCE', 'Costume is missing its asset reference.');
      safePath(path);
      const references = costumes.get(path) || []; references.push(costume); costumes.set(path, references);
    }
    for (const value of Object.values(target)) queue.push(value);
  }
  const prefix = project.projectPath.slice(0, project.projectPath.lastIndexOf('/') + 1);
  const report = () => {
    context.onProgress?.({phase: 'assets', completed: stats.converted + stats.retained, total: costumes.size,
      message: 'convert-costumes', done: stats.converted + stats.retained === costumes.size,
      conversion: {kind: 'costumes', stats: {...stats, reasons: {...stats.reasons}}}});
    checkAbort(context.signal);
  };
  report();
  for (const [path, references] of costumes) {
    checkAbort(context.signal);
    const key = project.files.has(path) ? path : prefix + path, bytes = project.files.get(key);
    if (!bytes) throw new PackagerError('MISSING_ASSET', `Missing costume asset: ${path}`);
    // Metadata invalidity is a reason to retain this asset, never to invent a centre.
    let result: CostumeRasterResult;
    if (references.some(reference => ['rotationCenterX', 'rotationCenterY'].some(name => reference[name] !== undefined &&
        (typeof reference[name] !== 'number' || !Number.isFinite(reference[name]))))) result = {reason: 'invalid-center'};
    else {
      try {result = await rasterizer.rasterize(bytes, settings.scale, maxDimension);}
      catch (error) {checkAbort(context.signal); if ((error as Error)?.name === 'AbortError') throw error; result = {reason: 'conversion-failed'};}
    }
    checkAbort(context.signal);
    if ('reason' in result) {
      stats.retained++; stats.reasons[result.reason] = (stats.reasons[result.reason] || 0) + 1; report(); continue;
    }
    const raster = result;
    if (!(raster.data instanceof Uint8Array) || raster.data.length < 24 ||
        ![raster.x, raster.y, raster.width, raster.height].every(Number.isFinite) || raster.width <= 0 || raster.height <= 0 ||
        (raster.metadataCenter && !raster.metadataCenter.every(Number.isFinite))) {
      throw new PackagerError('COSTUME_TOOL', 'Runtime returned an invalid rasterized costume.');
    }
    const png = new DataView(raster.data.buffer, raster.data.byteOffset, raster.data.byteLength);
    if (png.getUint32(0) !== 0x89504e47 || png.getUint32(4) !== 0x0d0a1a0a || png.getUint32(12) !== 0x49484452 ||
        png.getUint32(16) !== raster.width * settings.scale || png.getUint32(20) !== raster.height * settings.scale ||
        png.getUint32(16) > maxDimension || png.getUint32(20) > maxDimension ||
        png.getUint32(16) * png.getUint32(20) > 16 * 1024 * 1024) {
      throw new PackagerError('COSTUME_TOOL', 'Runtime returned a PNG with unexpected dimensions.');
    }
    if (stats.outputBytes + raster.data.length > 256 * 1024 * 1024) throw new PackagerError('COSTUME_SIZE', 'Baked costumes exceed 256 MiB.');
    const id = assetMD5(raster.data), newPath = path.slice(0, path.lastIndexOf('/') + 1) + id + '.png';
    const newKey = key.slice(0, key.length - path.length) + newPath, existing = project.files.get(newKey);
    if (existing && (existing.length !== raster.data.length || !existing.every((value, index) => value === raster.data[index]))) {
      throw new PackagerError('COSTUME_COLLISION', 'Baked costume would overwrite a different asset.');
    }
    project.files.set(newKey, raster.data);
    for (const reference of references) {
      const explicit = typeof reference.rotationCenterX === 'number' && typeof reference.rotationCenterY === 'number';
      // This is the upstream SVGSkin contract: even the geometric default is
      // relative to the view box's origin, which need not be zero.
      const center = explicit ? [reference.rotationCenterX, reference.rotationCenterY] : raster.metadataCenter || [raster.width / 2, raster.height / 2];
      Object.assign(reference, {assetId: id, md5ext: newPath, dataFormat: 'png', bitmapResolution: settings.scale,
        rotationCenterX: (center[0] - raster.x) * settings.scale, rotationCenterY: (center[1] - raster.y) * settings.scale});
      if (Object.hasOwn(reference, 'md5')) reference.md5 = newPath;
      delete reference.size;
    }
    stats.converted++; stats.references += references.length; stats.inputBytes += bytes.length; stats.outputBytes += raster.data.length;
    stats.textureBytes += png.getUint32(16) * png.getUint32(20) * 4 * references.length;
    report();
  }
  project.analysis.assets = analyzeProject(project.json).assets;
  return stats;
}
