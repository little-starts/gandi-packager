/**
 * Compatibility bridge for Gandi 3 tilemaps under `vm.convertToPackagedRuntime()`.
 *
 * In packaged runtime mode (`runtime.isPackaged === true`), upstream `load-costume.js`
 * releases `costume.asset = null` as soon as the renderer skin is created. Tilemap
 * tilesets are deserialized afterwards and `runtime.tilemaps._loadTileset` returns early
 * whenever `!costume.asset?.data`, leaving every tilemap atlas permanently null (collision
 * still works, but no tiles render).
 *
 * When a tileset costume's raw asset has already been released, reconstruct its image
 * from the live renderer skin (`BitmapSkin._silhouette` for PNG/JPEG/baked costumes, or
 * `SVGSkin._svgImage` for unbaked vector costumes) without retaining duplicate raw bytes.
 */
export function installPackagedTilemapSupport(vm: any, renderer: any): () => void {
  const tilemaps = vm?.runtime?.tilemaps;
  if (!tilemaps || typeof tilemaps._loadTileset !== 'function' || typeof tilemaps._costumeOf !== 'function' ||
      typeof tilemaps._fillAtlas !== 'function' || typeof tilemaps._syncAtlases !== 'function') {
    return () => {};
  }
  const original = tilemaps._loadTileset;
  const cleanups = new Set<() => void>();
  let disposed = false;

  const commitAtlas = (sprite: any, tileset: any, costume: any, assetId: string, image: any, resolution: number) => {
    tileset.loading = false;
    if (disposed || !renderer?.tilemap || !sprite?.tilemap || !Array.isArray(sprite.tilemap.tilesets) ||
        !sprite.tilemap.tilesets.includes(tileset) || !image) {
      return;
    }
    if (!tileset.atlas) tileset.atlas = renderer.tilemap.createAtlas();
    tileset.atlas.skinId = typeof costume.skinId === 'number' ? costume.skinId : -1;
    tilemaps._fillAtlas(tileset, image, resolution);
    tileset.loadedAssetId = assetId;
    tilemaps._syncAtlases(sprite);
    renderer.dirty = true;
    vm.runtime.requestRedraw?.();
    vm.runtime.emit?.('TILEMAP_CHANGED', {sprite, what: 'tileset', tileset});
  };

  const rasterizeSvgImage = (image: HTMLImageElement, resolution: number): HTMLCanvasElement | null => {
    if (typeof document === 'undefined' || !image.naturalWidth || !image.naturalHeight) return null;
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.ceil(image.naturalWidth * resolution));
    canvas.height = Math.max(1, Math.ceil(image.naturalHeight * resolution));
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas;
  };

  const buildImageData = (silhouette: any): any => {
    const raw = silhouette?._colorData;
    const width = Number(silhouette?._width) || 0;
    const height = Number(silhouette?._height) || 0;
    if (!raw || width <= 0 || height <= 0 || raw.length !== width * height * 4) return null;
    const copy = new Uint8ClampedArray(raw.length);
    copy.set(raw);
    return typeof ImageData === 'function' ? new ImageData(copy, width, height) : {data: copy, width, height};
  };

  const wrapped = function (this: any, sprite: any, tileset: any) {
    if (disposed || !renderer || !renderer.tilemap || !tileset || tileset.loading) return;
    const costume = tilemaps._costumeOf(sprite, tileset);
    if (!costume) return;
    // Standard path when raw asset bytes are still present.
    if (costume.asset && costume.asset.data) {
      return original.call(this, sprite, tileset);
    }
    if (tileset.atlas) tileset.atlas.skinId = typeof costume.skinId === 'number' ? costume.skinId : -1;
    const assetId = costume.assetId;
    if (tileset.atlas && tileset.loadedAssetId === assetId) return;
    if (typeof costume.skinId !== 'number') return;
    const skin = renderer._allSkins?.[costume.skinId];
    if (!skin) return;

    const isSvg = String(costume.dataFormat || '').toLowerCase() === 'svg';
    if (!isSvg) {
      const imageData = buildImageData(skin._silhouette);
      if (!imageData) return;
      const resolution = Math.max(1, Number(skin._costumeResolution || costume.bitmapResolution || 1));
      commitAtlas(sprite, tileset, costume, assetId, imageData, resolution);
      return;
    }

    const resolution = 2;
    if (skin._svgImageLoaded && skin._svgImage) {
      const canvas = rasterizeSvgImage(skin._svgImage, resolution);
      if (canvas) commitAtlas(sprite, tileset, costume, assetId, canvas, resolution);
      return;
    }
    // Unbaked SVGSkin defers image loading until prepare() is invoked.
    tileset.loading = true;
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      cleanups.delete(detach);
      detach();
      if (disposed) {
        tileset.loading = false;
        return;
      }
      const canvas = skin._svgImageLoaded && skin._svgImage ? rasterizeSvgImage(skin._svgImage, resolution) : null;
      if (canvas) {
        commitAtlas(sprite, tileset, costume, assetId, canvas, resolution);
      } else {
        tileset.loading = false;
      }
    };
    const onAltered = () => {
      if (skin._svgImageLoaded && skin._svgImage) finish();
    };
    const svgImg = skin._svgImage;
    const onLoad = () => finish();
    const onError = () => finish();
    const detach = () => {
      skin.off?.('WasAltered', onAltered);
      skin.removeListener?.('WasAltered', onAltered);
      svgImg?.removeEventListener?.('load', onLoad);
      svgImg?.removeEventListener?.('error', onError);
    };
    cleanups.add(detach);
    skin.on?.('WasAltered', onAltered);
    svgImg?.addEventListener?.('load', onLoad, {once: true});
    svgImg?.addEventListener?.('error', onError, {once: true});
    try {
      skin.prepare?.();
    } catch {
      finish();
    }
    if (!settled && skin._svgImageLoaded && skin._svgImage) finish();
  };

  tilemaps._loadTileset = wrapped;

  return () => {
    disposed = true;
    for (const detach of cleanups) detach();
    cleanups.clear();
    if (tilemaps._loadTileset === wrapped) tilemaps._loadTileset = original;
  };
}
