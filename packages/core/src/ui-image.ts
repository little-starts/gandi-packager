import {base64} from './bytes';
import {validateApplicationIcon} from './application-icon';

/** Small self-contained raster artwork; never a URL, SVG document or script. */
export function validateUIImage(value: unknown): string {
  if (typeof value !== 'string' || value.length > 44000) throw new Error('UI images must be embedded PNGs up to 32 KiB.');
  const match = /^data:image\/png;base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
  if (!match) throw new Error('UI images must be embedded PNGs.');
  try {
    const bytes = Uint8Array.from(atob(match[1]), character => character.charCodeAt(0));
    if (bytes.length > 32768 || base64(bytes) !== match[1] || validateApplicationIcon(bytes,256).mediaType !== 'image/png') throw new Error();
  } catch {
    throw new Error('Invalid UI PNG; use an image from 1 to 256 pixels in each dimension.');
  }
  return value;
}
