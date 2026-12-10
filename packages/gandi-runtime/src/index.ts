/// <reference path="./vendor.d.ts" />
/// <reference path="./gandi-ui.d.ts" />
import {Buffer} from 'buffer';
import VM from 'scratch-vm';
import Renderer from 'scratch-render';
import Storage from 'scratch-storage';
import AudioEngine from 'scratch-audio';
import SVGRenderer from 'scratch-svg-renderer';
import {mountGandiOverlays} from './gandi-overlays';
import {createDriver, type GandiDriverOptions} from './driver';
export type {GandiDriverOptions, GandiIntegration, GandiIntegrationContext} from './driver';
export type {StageOverlayOptions} from './local-host';

// Only the project parser's browser Buffer polyfill belongs in the generic runtime.
(globalThis as unknown as {Buffer: typeof Buffer}).Buffer ??= Buffer;

/** Build-time aliases select the pinned Gandi VM/renderer and original GUI. */
export function createGandiDriver(options: GandiDriverOptions = {}) {
  return createDriver({
    vm: () => new VM(), renderer: canvas => new Renderer(canvas),
    storage: () => new Storage(), audio: () => new AudioEngine(),
    bitmapAdapter: () => new SVGRenderer.BitmapAdapter(), overlays: mountGandiOverlays
  }, options);
}
