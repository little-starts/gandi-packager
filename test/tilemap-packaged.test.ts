import {describe, expect, it, vi} from 'vitest';
import {EventEmitter} from 'node:events';
import {installPackagedTilemapSupport} from '../packages/gandi-runtime/src/tilemap-packaged';

function createHarness() {
  const filled: Array<{tileset: any; image: any; resolution: number}> = [];
  const synced: any[] = [];
  const emitted: Array<{event: string; payload: any}> = [];
  const originalLoad = vi.fn();
  const atlas = {skinId: -1};
  const renderer = {
    dirty: false,
    _allSkins: {} as Record<number, any>,
    tilemap: {createAtlas: vi.fn(() => atlas)}
  };
  const tilemaps: any = {
    _loadTileset: originalLoad,
    _costumeOf: (sprite: any, tileset: any) =>
      sprite.costumes.find((c: any) => c.id === tileset.costumeId || c.name === tileset.costumeName) || null,
    _fillAtlas: (tileset: any, image: any, resolution: number) => {
      filled.push({tileset, image, resolution});
    },
    _syncAtlases: (sprite: any) => {
      synced.push(sprite);
    }
  };
  const vm = {
    runtime: {
      tilemaps,
      requestRedraw: vi.fn(),
      emit: (event: string, payload: any) => emitted.push({event, payload})
    }
  };
  return {vm, renderer, tilemaps, originalLoad, filled, synced, emitted, atlas};
}

describe('installPackagedTilemapSupport', () => {
  it('reconstructs bitmap tileset atlas from skin silhouette when packagedRuntime cleared costume.asset', () => {
    const {vm, renderer, tilemaps, originalLoad, filled, synced, emitted, atlas} = createHarness();
    const pixels = new Uint8ClampedArray([
      255, 0, 0, 255, 0, 255, 0, 255,
      0, 0, 255, 255, 255, 255, 0, 255
    ]);
    renderer._allSkins[7] = {
      _costumeResolution: 2,
      _silhouette: {_width: 2, _height: 2, _colorData: pixels}
    };
    const tileset: any = {id: 'ts1', costumeId: 'c1', costumeName: 'tiles', loading: false, atlas: null, loadedAssetId: null};
    const sprite: any = {
      costumes: [{id: 'c1', name: 'tiles', assetId: 'asset-1', dataFormat: 'png', bitmapResolution: 2, skinId: 7, asset: null}],
      tilemap: {tilesets: [tileset]}
    };

    const dispose = installPackagedTilemapSupport(vm, renderer);
    tilemaps._loadTileset(sprite, tileset);

    expect(originalLoad).not.toHaveBeenCalled();
    expect(renderer.tilemap.createAtlas).toHaveBeenCalledTimes(1);
    expect(tileset.atlas).toBe(atlas);
    expect(tileset.atlas.skinId).toBe(7);
    expect(tileset.loadedAssetId).toBe('asset-1');
    expect(filled).toHaveLength(1);
    expect(filled[0].resolution).toBe(2);
    expect(filled[0].image.width).toBe(2);
    expect(filled[0].image.height).toBe(2);
    expect(Array.from(filled[0].image.data)).toEqual(Array.from(pixels));
    expect(synced).toEqual([sprite]);
    expect(renderer.dirty).toBe(true);
    expect(vm.runtime.requestRedraw).toHaveBeenCalledTimes(1);
    expect(emitted).toEqual([{event: 'TILEMAP_CHANGED', payload: {sprite, what: 'tileset', tileset}}]);

    // Second call with the same loadedAssetId is a no-op
    tilemaps._loadTileset(sprite, tileset);
    expect(filled).toHaveLength(1);

    dispose();
    expect(tilemaps._loadTileset).toBe(originalLoad);
  });

  it('delegates to original _loadTileset when costume.asset.data is still present', () => {
    const {vm, renderer, tilemaps, originalLoad} = createHarness();
    const tileset: any = {id: 'ts1', costumeId: 'c1', costumeName: 'tiles', loading: false};
    const sprite: any = {
      costumes: [{id: 'c1', name: 'tiles', assetId: 'asset-1', dataFormat: 'png', skinId: 7, asset: {data: new Uint8Array([1, 2, 3])}}],
      tilemap: {tilesets: [tileset]}
    };

    const dispose = installPackagedTilemapSupport(vm, renderer);
    tilemaps._loadTileset(sprite, tileset);
    expect(originalLoad).toHaveBeenCalledTimes(1);
    dispose();
  });

  it('triggers prepare() on deferred SVGSkin and builds atlas when WasAltered fires', () => {
    const {vm, renderer, tilemaps, filled, atlas} = createHarness();
    const fakeCanvas = {
      width: 0,
      height: 0,
      getContext: () => ({drawImage: vi.fn()})
    };
    const origDocument = (globalThis as any).document;
    (globalThis as any).document = {createElement: () => fakeCanvas};
    try {
      const skin: any = Object.assign(new EventEmitter(), {
        _svgImageLoaded: false,
        _svgImage: {naturalWidth: 32, naturalHeight: 16},
        prepare: vi.fn(() => {
          skin._svgImageLoaded = true;
          skin.emit('WasAltered');
        })
      });
      renderer._allSkins[9] = skin;
      const tileset: any = {id: 'ts2', costumeId: 'c2', costumeName: 'vec', loading: false, atlas: null, loadedAssetId: null};
      const sprite: any = {
        costumes: [{id: 'c2', name: 'vec', assetId: 'asset-svg', dataFormat: 'svg', skinId: 9, asset: null}],
        tilemap: {tilesets: [tileset]}
      };

      const dispose = installPackagedTilemapSupport(vm, renderer);
      tilemaps._loadTileset(sprite, tileset);

      expect(skin.prepare).toHaveBeenCalledTimes(1);
      expect(tileset.loading).toBe(false);
      expect(tileset.atlas).toBe(atlas);
      expect(filled).toHaveLength(1);
      expect(filled[0].resolution).toBe(2);
      expect(fakeCanvas.width).toBe(64);
      expect(fakeCanvas.height).toBe(32);
      dispose();
    } finally {
      if (origDocument === undefined) delete (globalThis as any).document;
      else (globalThis as any).document = origDocument;
    }
  });
});
