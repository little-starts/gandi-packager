import {throwIfAborted} from '@gandi-packager/core/runtime-helpers';

/** Adapter for the pinned Gandi renderer. Never changes its budgets or eviction rules. */
export interface CostumePreloadReport {
  scenesLoaded: number; skins: number; decoded: number; empty: number; failed: number;
  textureLevels: number; textureSkipped: number; silhouettes: number; silhouetteSkipped: number;
  compositeLevels: number; compositeSkipped: number;
}
export interface CostumePreloadContext {
  signal: AbortSignal;
  progress?(message: string): void;
}

function check(signal: AbortSignal, renderer: any) {
  throwIfAborted(signal);
  if (renderer.gl?.isContextLost()) throw new Error('Graphics context lost during costume preloading.');
}
function delay(signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    let frame: number | undefined;
    const cleanup = () => {clearTimeout(timer); if (frame !== undefined) cancelAnimationFrame(frame); signal.removeEventListener('abort', abort);};
    const finish = () => {cleanup(); resolve();};
    const abort = () => {cleanup(); reject(signal.reason);};
    const timer = setTimeout(finish, 32);
    if (typeof requestAnimationFrame === 'function') frame = requestAnimationFrame(finish);
    signal.addEventListener('abort', abort, {once: true});
    if (signal.aborted) abort();
  });
}
async function bounded<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined, abort: () => void = () => {};
  try {
    return await Promise.race([promise, new Promise<never>((_, reject) => {
      abort = () => reject(signal.reason);
      timer = setTimeout(() => reject(new Error('Costume preloading timed out while loading scene assets.')), 120000);
      signal.addEventListener('abort', abort, {once: true});
      if (signal.aborted) abort();
    })]);
  } finally {clearTimeout(timer); signal.removeEventListener('abort', abort);}
}

export async function preloadCostumes(vm: any, renderer: any, context: CostumePreloadContext): Promise<CostumePreloadReport> {
  const {signal, progress} = context;
  const report: CostumePreloadReport = {scenesLoaded: 0, skins: 0, decoded: 0, empty: 0, failed: 0,
    textureLevels: 0, textureSkipped: 0, silhouettes: 0, silhouetteSkipped: 0, compositeLevels: 0, compositeSkipped: 0};
  check(signal, renderer);
  const scenes = vm.runtime.scenes, budget = renderer.textureBudget;
  if (!Array.isArray(scenes.scenes) || typeof scenes.allOriginalTargets !== 'function' ||
      typeof scenes.loadScene !== 'function' || !budget || typeof budget.fits !== 'function' || typeof budget.beginFrame !== 'function') {
    throw new Error('This Gandi runtime does not support costume preloading.');
  }
  // Loading a dormant snapshot does not switch the stage or fire scene hats.
  const records = scenes.scenes.slice();
  for (let index = 0; index < records.length; index++) {
    check(signal, renderer); progress?.(`Preparing scene assets… ${index}/${records.length}`);
    const scene = records[index];
    if (scene.state === 'unloaded' || scene.state === 'loading') {
      if (!await bounded(scenes.loadScene(scene.id), signal)) throw new Error('Could not load a scene for costume preloading.');
      report.scenesLoaded++;
    }
  }
  const deadline = Date.now() + 120000;
  while (vm.runtime.asyncLoadingProjectAssets) {
    check(signal, renderer);
    if (Date.now() > deadline) throw new Error('Costume preloading timed out while loading assets.');
    await delay(signal);
  }
  check(signal, renderer);
  const ids = new Set<number>();
  for (const target of scenes.allOriginalTargets()) for (const costume of target.sprite?.costumes || []) {
    if (Number.isInteger(costume.skinId) && renderer._allSkins[costume.skinId]) ids.add(costume.skinId);
  }
  const skins = [...ids].map(id => renderer._allSkins[id]); report.skins = skins.length;
  const vectors: any[] = [];
  // Keep the original two-at-a-time decoder queue. Do not mark every image wanted at once.
  for (let offset = 0; offset < skins.length; offset += 2) {
    check(signal, renderer);
    await Promise.all(skins.slice(offset, offset + 2).map(async skin => {
      if (!skin.size?.[0] || !skin.size?.[1]) {report.empty++; return;}
      if (!('_svgImageLoaded' in skin)) {skin.getTexture(); return;}
      if (typeof skin.prepare !== 'function' || typeof skin._textureAt !== 'function' || typeof skin._levelFor !== 'function') {
        throw new Error('The Gandi SVG preloading adapter does not match this renderer.');
      }
      let failed = false;
      const onError = () => {failed = true;};
      skin._svgImage.addEventListener('error', onError);
      try {
        skin.prepare();
        const until = Date.now() + 30000;
        while (!skin._svgImageLoaded && !failed) {
          check(signal, renderer);
          if (Date.now() > until) {failed = true; break;}
          await delay(signal);
        }
      } finally {skin._svgImage.removeEventListener('error', onError);}
      check(signal, renderer);
      if (failed) report.failed++;
      else {report.decoded++; vectors.push(skin);}
    }));
    progress?.(`Decoding costumes… ${Math.min(offset + 2, skins.length)}/${skins.length}`);
  }
  // Startup passes use the original raster time slice once per animation frame.
  // Drawing the stage first can consume that whole slice, starving ahead work.
  // Keep the renderer's frame identity/LRU and all memory limits unchanged.
  const frame = async () => {await delay(signal); check(signal, renderer); budget.beginFrame(renderer._frameId);};
  const silhouetteBytes = () => renderer._allSkins.reduce((total: number, skin: any) => total +
    (skin && '_svgImageLoaded' in skin ? skin._silhouette?._colorData?.byteLength || 0 : 0), 0);
  let usedSilhouettes = silhouetteBytes();
  const tasks: Array<{skin: any; level: number; scale: number}> = [];
  for (const skin of vectors) {
    check(signal, renderer);
    const maximum = skin._levelFor([skin._maxTextureScale * 100, skin._maxTextureScale * 100]);
    // Largest collision mask allowed by both the original per-skin cap and total cap.
    let level = maximum;
    while (level > 0 && skin._bytesAt(level) > skin.constructor.SILHOUETTE_MAX_PIXELS * 4) level--;
    const current = skin._silhouette?._colorData?.byteLength || 0, bytes = skin._bytesAt(level);
    if (usedSilhouettes - current + bytes <= skin.constructor.SILHOUETTE_KEEP_BYTES) {
      await frame(); skin._noteLevel(level); skin.prepare();
      usedSilhouettes = silhouetteBytes(); report.silhouettes++;
    } else report.silhouetteSkipped++;
    for (let at = 0; at <= maximum; at++) {
      const scale = Math.pow(2, at - 8); // Pinned SVGSkin INDEX_OFFSET.
      if (skin._canRasterise(scale)) tasks.push({skin, level: at, scale});
    }
  }
  // Prepare the usual 1x first across every costume, then smaller levels, then zooms.
  tasks.sort((a, b) => (a.level === 8 ? -1 : a.level) - (b.level === 8 ? -1 : b.level));
  const composites = new Map<any, Set<number>>();
  for (let index = 0; index < tasks.length; index++) {
    check(signal, renderer);
    if (!budget.hasTimeLeft()) await frame();
    const {skin, level, scale} = tasks[index], bytes = skin._bytesAt(level);
    if (skin._scaledMIPs[level]) report.textureLevels++;
    else if (budget.fits(bytes)) {
      while (budget.fits(bytes) && !skin._scaledMIPs[level]) {
        if (!budget.hasTimeLeft()) await frame();
        skin._textureAt(level, 'ahead');
        check(signal, renderer);
      }
      if (skin._scaledMIPs[level]) report.textureLevels++; else report.textureSkipped++;
    } else report.textureSkipped++;
    if (skin._slices) {
      const count = skin._slices.textures;
      const effective = skin._levelWithin(level, budget.limit * skin.constructor.SLICE_SET_SHARE / count);
      let visited = composites.get(skin); if (!visited) composites.set(skin, visited = new Set());
      if (!visited.has(effective)) {
        visited.add(effective);
        let set = skin._sliceSets[effective];
        if (set?.passes) report.compositeLevels++;
        else if (set || budget.fits(skin._bytesAt(effective) * count)) {
          do {
            if (!budget.hasTimeLeft()) await frame();
            skin.getCompositePasses([Math.pow(2, effective - 8) * 100, Math.pow(2, effective - 8) * 100]);
            set = skin._sliceSets[effective];
            check(signal, renderer);
          } while (set && !set.passes);
          if (set?.passes) report.compositeLevels++; else report.compositeSkipped++;
        } else report.compositeSkipped++;
      }
    }
    if (index % 8 === 0 || index === tasks.length - 1) progress?.(`Preparing costume textures… ${index + 1}/${tasks.length}`);
  }
  check(signal, renderer);
  progress?.(`Costume preloading complete: ${report.decoded} SVGs; ${report.textureSkipped + report.compositeSkipped + report.silhouetteSkipped} deferred by memory limits; ${report.failed} decode failures.`);
  return report;
}
