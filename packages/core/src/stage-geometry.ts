import type {PlayerOptions} from './types';

export const resizeModes = ['preserve-ratio', 'stretch', 'dynamic-resize', 'dynamic-fit-width', 'dynamic-fit-height'] as const;
export function dynamicStage(mode: string): boolean {
  return resizeModes.includes(mode as PlayerOptions['resizeMode']) && mode !== 'preserve-ratio' && mode !== 'stretch';
}

/** CSS viewport sizes and the pinned VM's integer logical stage are separate. */
export function stageGeometry(options: Pick<PlayerOptions, 'width' | 'height' | 'resizeMode'>, viewport: {width: number; height: number}) {
  const width = Number.isFinite(viewport.width) ? Math.max(1, viewport.width) : options.width;
  const height = Number.isFinite(viewport.height) ? Math.max(1, viewport.height) : options.height;
  let stageWidth = options.width, stageHeight = options.height;
  if (options.resizeMode === 'dynamic-resize') {stageWidth = width; stageHeight = height;}
  else if (options.resizeMode === 'dynamic-fit-height') stageWidth = width / height * stageHeight;
  else if (options.resizeMode === 'dynamic-fit-width') stageHeight = height / width * stageWidth;
  const fill = options.resizeMode !== 'preserve-ratio';
  const displayWidth = fill ? width : Math.min(width, height * stageWidth / stageHeight);
  return {width: displayWidth, height: fill ? height : displayWidth * stageHeight / stageWidth,
    stageWidth: Math.max(1, Math.round(stageWidth)), stageHeight: Math.max(1, Math.round(stageHeight))};
}

const gcd = (a: number, b: number): number => b ? gcd(b, a % b) : a;
const snap = (value: number, ratio: number) => Math.round(value * ratio) / ratio;

/**
 * Fit a fixed-ratio stage on whole physical pixels and centre it on a pixel boundary.
 * Fractional CSS rectangles make nearest-neighbour (pixel art) output visibly soft.
 * The stage keeps its exact aspect by using a whole multiple of the reduced ratio.
 */
export function alignStageToDevicePixels(stage: {width: number; height: number}, fitted: {width: number; height: number},
  viewport: {width: number; height: number}, devicePixelRatio: number) {
  const ratio = Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1;
  let {width, height} = fitted;
  const sw = Math.round(stage.width), sh = Math.round(stage.height);
  if (sw > 0 && sh > 0 && Math.abs(sw - stage.width) < 1e-6 && Math.abs(sh - stage.height) < 1e-6) {
    const divisor = gcd(sw, sh), aw = sw / divisor, ah = sh / divisor;
    const scale = Math.floor(Math.min(Math.floor(width * ratio + 1e-6) / aw, Math.floor(height * ratio + 1e-6) / ah));
    if (scale >= 1) {width = aw * scale / ratio; height = ah * scale / ratio;}
  }
  const left = (viewport.width - width) / 2, top = (viewport.height - height) / 2;
  return {width, height, offsetX: snap(left, ratio) - left, offsetY: snap(top, ratio) - top};
}
