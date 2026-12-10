import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {preloadCostumes} from '../packages/gandi-runtime/src/costume-preload';
import {createPackager, createLegacyAPI, defaultPlayerOptions, parsePackagerSettings, serializePackagerSettings, sha256} from '../packages/core/src';
import {validateCostumeSettings} from '../packages/core/src/costume-settings';

beforeEach(() => {
  vi.stubGlobal('requestAnimationFrame', (callback: () => void) => setTimeout(callback, 0));
  vi.stubGlobal('cancelAnimationFrame', clearTimeout);
});
afterEach(() => vi.unstubAllGlobals());

function fixture(limit = 1024 * 1024) {
  const budget = {bytes: 0, limit, fits: vi.fn((bytes: number) => budget.bytes + bytes <= budget.limit), beginFrame: vi.fn(), hasTimeLeft: () => true, reserve: vi.fn(() => {throw Error('must not evict');})};
  const renderer = {_allSkins: [] as any[], _frameId: 42, textureBudget: budget, gl: {isContextLost: () => false}, draw: vi.fn()};
  class SVG {
    static SILHOUETTE_MAX_PIXELS = 4 * 1024 * 1024;
    static SILHOUETTE_KEEP_BYTES = 64 * 1024 * 1024;
    static SLICE_SET_SHARE = 1;
    size = [8, 8]; _svgImageLoaded = false; _svgImage = new EventTarget(); _maxTextureScale = 2;
    _scaledMIPs: any[] = []; _silhouette = {_colorData: null as Uint8Array | null}; _sliceSets: any[] = []; _slices: any = null;
    prepare = vi.fn(() => {this._svgImageLoaded = true;});
    _levelFor(scale: number[]) {return Math.max(0, Math.ceil(Math.log2(Math.min(this._maxTextureScale, scale[0] / 100))) + 8);}
    _bytesAt(level: number) {return Math.ceil(this.size[0] * 2 ** (level - 8)) * Math.ceil(this.size[1] * 2 ** (level - 8)) * 4;}
    _levelWithin(level: number, bytes: number) {while (level > 0 && this._bytesAt(level) > bytes) level--; return level;}
    _canRasterise() {return this.size[0] > 0 && this.size[1] > 0;}
    _noteLevel(level: number) {this._silhouette._colorData = new Uint8Array(this._bytesAt(level));}
    _textureAt = vi.fn((level: number, mode: string) => {
      expect(mode).toBe('ahead'); expect(budget.fits(this._bytesAt(level))).toBe(true);
      const texture = {}; this._scaledMIPs[level] = texture; budget.bytes += this._bytesAt(level); return texture;
    });
    getCompositePasses(scale: number[]) {
      const level = this._levelWithin(this._levelFor(scale), budget.limit / this._slices.textures);
      if (!this._sliceSets[level]) {const bytes = this._bytesAt(level) * this._slices.textures; expect(budget.fits(bytes)).toBe(true); budget.bytes += bytes; this._sliceSets[level] = {passes: [{}]};}
      return this._sliceSets[level].passes;
    }
  }
  const svg = new SVG(); renderer._allSkins.push(svg);
  const target = {sprite: {costumes: [{skinId: 0}, {skinId: 0}]}, setCostume: vi.fn()};
  const scenes = {scenes: [{id: 'a', state: 'live'}, {id: 'b', state: 'dormant'}], currentId: 'a', allOriginalTargets: () => [target],
    loadScene: vi.fn(async () => true), switchTo: vi.fn(() => {throw Error('must not switch scenes');})};
  const vm = {runtime: {scenes}, greenFlag: vi.fn(), postIOData: vi.fn()};
  return {vm, renderer, svg, target, scenes, budget, signal: new AbortController().signal};
}

it('prepares every supported level of a shared costume once without switching scenes, costumes or running scripts', async () => {
  const f = fixture(), progress = vi.fn();
  const result = await preloadCostumes(f.vm, f.renderer, {signal: f.signal, progress});
  expect(result).toMatchObject({skins: 1, decoded: 1, textureLevels: 10, textureSkipped: 0, silhouettes: 1});
  expect(f.svg._textureAt.mock.calls.map(([level]) => level)).toEqual([8, 0, 1, 2, 3, 4, 5, 6, 7, 9]);
  expect(f.scenes.currentId).toBe('a'); expect(f.scenes.switchTo).not.toHaveBeenCalled(); expect(f.target.setCostume).not.toHaveBeenCalled();
  expect(f.vm.greenFlag).not.toHaveBeenCalled(); expect(f.budget.reserve).not.toHaveBeenCalled(); expect(progress).toHaveBeenCalled();
});
it('defers textures when the soft budget is full without evicting existing work or raising limits', async () => {
  const f = fixture(264), result = await preloadCostumes(f.vm, f.renderer, {signal: f.signal});
  expect(result.textureSkipped).toBeGreaterThan(0); expect(f.budget.bytes).toBeLessThanOrEqual(264); expect(f.budget.limit).toBe(264);
  expect(f.svg._scaledMIPs[8]).toBeTruthy(); expect(f.svg._scaledMIPs[9]).toBeUndefined(); expect(f.budget.reserve).not.toHaveBeenCalled();
});
it('retries exhausted raster time slices on later frames instead of reporting them as memory deferrals', async () => {
  const f = fixture(); let available = false;
  f.budget.hasTimeLeft = () => available; f.budget.beginFrame.mockImplementation(() => {available = true;});
  const texture = f.svg._textureAt.getMockImplementation()!;
  f.svg._textureAt.mockImplementation((level, mode) => {expect(available).toBe(true); const result = texture(level, mode); available = false; return result;});
  const result = await preloadCostumes(f.vm, f.renderer, {signal: f.signal});
  expect(result).toMatchObject({textureLevels: 10, textureSkipped: 0});
  expect(f.budget.beginFrame.mock.calls.length).toBeGreaterThanOrEqual(10); expect(f.budget.beginFrame.mock.calls.every(args => args[0] === 42)).toBe(true);
  expect(f.renderer._frameId).toBe(42); expect(f.renderer.draw).not.toHaveBeenCalled();
});
it('bounds collision-mask memory independently from GPU memory', async () => {
  const f = fixture(); (f.svg.constructor as any).SILHOUETTE_KEEP_BYTES = 1;
  try {const result = await preloadCostumes(f.vm, f.renderer, {signal: f.signal}); expect(result.silhouetteSkipped).toBe(1); expect(f.svg._silhouette._colorData).toBeNull(); expect(result.textureLevels).toBe(10);}
  finally {(f.svg.constructor as any).SILHOUETTE_KEEP_BYTES = 64 * 1024 * 1024;}
});
it('loads an unloaded scene without activating it, then includes its original targets', async () => {
  const f = fixture(); f.scenes.scenes[1].state = 'unloaded';
  f.scenes.loadScene.mockImplementation(async () => {f.scenes.scenes[1].state = 'dormant'; return true;});
  const result = await preloadCostumes(f.vm, f.renderer, {signal: f.signal});
  expect(result.scenesLoaded).toBe(1); expect(f.scenes.loadScene).toHaveBeenCalledWith('b'); expect(f.scenes.currentId).toBe('a');
});
it('handles empty images and bitmap resources without waiting on an SVG loaded flag', async () => {
  const f = fixture(); f.svg.size = [0, 0];
  const bitmap = {size: [10, 10], getTexture: vi.fn()}; f.renderer._allSkins.push(bitmap); f.target.sprite.costumes.push({skinId: 1});
  const result = await preloadCostumes(f.vm, f.renderer, {signal: f.signal}); expect(result).toMatchObject({empty: 1, decoded: 0, skins: 2});
  expect(bitmap.getTexture).toHaveBeenCalledOnce(); expect(f.svg.prepare).not.toHaveBeenCalled();
});
it('finishes composite slices under the same budget and reports deferred slice levels', async () => {
  const f = fixture(600); f.svg._slices = {textures: 2};
  const result = await preloadCostumes(f.vm, f.renderer, {signal: f.signal});
  expect(result.compositeLevels).toBeGreaterThan(0); expect(result.compositeSkipped).toBeGreaterThan(0);
  expect(f.budget.bytes).toBeLessThanOrEqual(600); expect(f.budget.reserve).not.toHaveBeenCalled();
});
it('counts failed decodes, removes listeners, and never creates textures for them', async () => {
  const f = fixture(); const remove = vi.spyOn(f.svg._svgImage, 'removeEventListener');
  f.svg.prepare.mockImplementation(() => {f.svg._svgImage.dispatchEvent(new Event('error'));});
  const result = await preloadCostumes(f.vm, f.renderer, {signal: f.signal}); expect(result.failed).toBe(1);
  expect(remove).toHaveBeenCalledWith('error', expect.any(Function)); expect(f.svg._textureAt).not.toHaveBeenCalled();
});
it('aborts an in-flight decode promptly and removes listeners instead of waiting for readiness', async () => {
  const f = fixture(), controller = new AbortController(); const remove = vi.spyOn(f.svg._svgImage, 'removeEventListener');
  f.svg.prepare.mockImplementation(() => {controller.abort(new DOMException('gone', 'AbortError'));});
  await expect(preloadCostumes(f.vm, f.renderer, {signal: controller.signal})).rejects.toMatchObject({name: 'AbortError'});
  expect(remove).toHaveBeenCalled(); expect(f.svg._textureAt).not.toHaveBeenCalled();
});
it('aborts while loading an unloaded scene even if the upstream operation has not settled', async () => {
  const f = fixture(), controller = new AbortController(); f.scenes.scenes[1].state = 'unloaded';
  f.scenes.loadScene.mockImplementation(() => {controller.abort(new DOMException('gone', 'AbortError')); return new Promise(() => {});});
  await expect(preloadCostumes(f.vm, f.renderer, {signal: controller.signal})).rejects.toMatchObject({name: 'AbortError'});
  expect(f.svg.prepare).not.toHaveBeenCalled();
});
it('rejects context loss instead of declaring preloading complete', async () => {
  const f = fixture(); f.renderer.gl.isContextLost = () => true;
  await expect(preloadCostumes(f.vm, f.renderer, {signal: f.signal})).rejects.toThrow(/context lost/);
});
it('migrates independently enabled preloading through both settings formats and rejects invalid switches', () => {
  const costumes = {bake: false, scale: 2 as const, preload: true};
  expect(parsePackagerSettings(serializePackagerSettings({player: defaultPlayerOptions, desktop: {}, target: 'html', costumes})).costumes).toEqual(costumes);
  expect(parsePackagerSettings(JSON.stringify({preloadCostumes: true, bakeAudio: false, bakeExtensions: false})).costumes).toEqual(costumes);
  expect(() => validateCostumeSettings({...costumes, preload: 'yes'})).toThrow();
});
it('allows Node to export preloading without baking, checks runtime capabilities and maps the old API', async () => {
  const data = new TextEncoder().encode('/* authored fixture */'), runtime = {manifest: {schemaVersion: 1 as const, id: 'gandi3', version: 'fixture', entry: 'runtime.js', files: [{path: 'runtime.js', sha256: await sha256(data)}], capabilities: ['scenes', 'execution-options', 'packaged-runtime'], notices: '', distribution: 'verified' as const}, files: [{path: 'runtime.js', data}]};
  const api = createPackager({runtimes: [{id: 'gandi3', load: async () => runtime}]}), project = await api.inspect(new TextEncoder().encode('{"targets":[]}'));
  await expect(api.prepare(project, {costumes: {bake: false, scale: 2, preload: true}})).rejects.toMatchObject({code: 'RUNTIME_CAPABILITY'});
  runtime.manifest.capabilities.push('costume-preloading');
  const prepared = await api.prepare(project, {costumes: {bake: false, scale: 2, preload: true}}); expect(prepared.preloadCostumes).toBe(true);
  const artifact = await api.export(prepared), html = new TextDecoder().decode(artifact.data);
  const host = JSON.parse(html.match(/<script id="block-host-config" type="application\/json">(.*?)<\/script>/s)![1]);
  const guest = JSON.parse(host.gameDocument.match(/<script id="gandi-packager-config" type="application\/json">(.*?)<\/script>/s)![1]); expect(guest.preloadCostumes).toBe(true);
  const legacy = createLegacyAPI({runtimes: [{id: 'gandi3', load: async () => runtime}]}), packager = new legacy.Packager();
  packager.project = await legacy.loadProject(new TextEncoder().encode('{"targets":[{"isStage":true,"costumes":[],"sounds":[]}]}')); packager.options.bakeAudio = false; packager.options.preloadCostumes = true;
  expect((await packager.package()).data.length).toBeGreaterThan(0);
});
