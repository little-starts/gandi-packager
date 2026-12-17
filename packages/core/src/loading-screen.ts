import {PackagerError} from './errors';

export interface LoadingScreenSettings {
  tips: string[];
  tipMode: 'cycle' | 'random' | 'random-fixed';
  /** 'none' skips the intro: the loading page shows and the project starts loading at once. */
  intro: 'classic' | 'unity' | 'none';
  showProgress: boolean;
  loadImmediately?: boolean;
  placeholders: Array<string | {type: 'html'; content: string}>;
}
/** Optional host-supplied brand artwork/text for built-in intro screens. */
export interface LoadingBrand {
  logo?: string;
  logoText?: string;
  linkLabel?: string;
  linkUrl?: string;
  unityLogo?: string;
  poweredBy?: string;
  name?: string;
}
export const defaultLoadingScreen: LoadingScreenSettings = {
  tips: ['友善的发言 Welcome'], tipMode: 'cycle', intro: 'classic', showProgress: true, loadImmediately: false, placeholders: []
};
export const maximumLoadingCoverBytes = 4 * 1024 * 1024;
const maximumBrandImageBytes = 512 * 1024;
const fail = (): never => {throw new PackagerError('INVALID_LOADING_SCREEN', 'Invalid loading screen. Use up to 64 tips, 16 local image/HTML covers and at most 4 MiB of cover data.');};
const failBrand = (): never => {throw new PackagerError('INVALID_LOADING_SCREEN', 'Invalid loading screen brand configuration.');};

function validateDataImage(value: unknown, limit: number, onFail: () => never): string {
  if (typeof value !== 'string' || value.length > limit * 4 / 3 + 128) onFail();
  const match = /^data:image\/(?:png|jpeg|gif|webp|svg\+xml);base64,([A-Za-z0-9+/]*={0,2})$/.exec(value as string);
  if (!match || !match[1] || match[1].length % 4 !== 0) onFail();
  try {
    const decoded = atob(match![1]);
    if (btoa(decoded) !== match![1] || decoded.length > limit) onFail();
  } catch {onFail();}
  return value as string;
}

export function validateLoadingBrand(value: unknown): LoadingBrand | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== 'object' || Array.isArray(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) failBrand();
  const allowed = ['logo', 'logoText', 'linkLabel', 'linkUrl', 'unityLogo', 'poweredBy', 'name'];
  const input = value as Record<string, unknown>;
  if (Object.keys(input).some(key => !allowed.includes(key))) failBrand();
  const result: LoadingBrand = {};
  for (const key of ['logo', 'logoText', 'unityLogo'] as const) {
    if (input[key] !== undefined) result[key] = validateDataImage(input[key], maximumBrandImageBytes, failBrand);
  }
  for (const key of ['linkLabel', 'poweredBy', 'name'] as const) {
    if (input[key] !== undefined) {
      if (typeof input[key] !== 'string' || (input[key] as string).length > 128) failBrand();
      const trimmed = (input[key] as string).trim();
      if (trimmed) result[key] = trimmed;
    }
  }
  if (input.linkUrl !== undefined) {
    const linkUrl = input.linkUrl;
    if (typeof linkUrl !== 'string' || linkUrl.length > 512 || !/^https:\/\/[^\s"'<>]+$/i.test(linkUrl)) failBrand();
    result.linkUrl = linkUrl as string;
  }
  return Object.keys(result).length ? result : undefined;
}

/** Author-provided HTML is data, and must only be rendered in an opaque sandbox. */
export function validateLoadingScreen(value: unknown = defaultLoadingScreen): LoadingScreenSettings {
  if (!value || typeof value !== 'object' || Array.isArray(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) fail();
  const input = value as Record<string, unknown>;
  if (Object.keys(input).some(key => !Object.hasOwn(defaultLoadingScreen, key))) fail();
  const result = {...defaultLoadingScreen, ...input} as LoadingScreenSettings;
  if (!Array.isArray(result.tips) || result.tips.length > 64 || result.tips.some(tip => typeof tip !== 'string' || tip.length > 2048) ||
      !['cycle', 'random', 'random-fixed'].includes(result.tipMode) || !['classic', 'unity', 'none'].includes(result.intro) || typeof result.showProgress !== 'boolean' ||
      typeof result.loadImmediately !== 'boolean' ||
      !Array.isArray(result.placeholders) || result.placeholders.length > 16) fail();
  let bytes = 0;
  const placeholders = result.placeholders.map(cover => {
    if (typeof cover === 'string') {
      if (cover.length > maximumLoadingCoverBytes * 4 / 3 + 128) fail();
      const match = /^data:image\/(?:png|jpeg|gif|webp|svg\+xml);base64,([A-Za-z0-9+/]*={0,2})$/.exec(cover);
      if (!match || !match[1] || match[1].length % 4 !== 0) fail();
      try {const decoded = atob(match![1]); if (btoa(decoded) !== match![1]) fail(); bytes += decoded.length;} catch {fail();}
      if (bytes > maximumLoadingCoverBytes) fail();
      return cover;
    }
    if (!cover || typeof cover !== 'object' || ![Object.prototype, null].includes(Object.getPrototypeOf(cover)) ||
        Object.keys(cover).some(key => !['type', 'content'].includes(key)) || cover.type !== 'html' || typeof cover.content !== 'string') fail();
    if (cover.content.length > maximumLoadingCoverBytes) fail();
    bytes += new TextEncoder().encode(cover.content).length;
    if (bytes > maximumLoadingCoverBytes) fail();
    return {type: 'html' as const, content: cover.content};
  });
  if (bytes > maximumLoadingCoverBytes) fail();
  return {...result, tips: result.tips.map(tip => tip.trim()).filter(Boolean), placeholders};
}
