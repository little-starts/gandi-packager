/** Add a per-player ceiling to the pinned renderer's existing whole-image
 * affordability check. Tiling, pixel/GPU budgets and eviction stay upstream.
 * The source snapshot is unchanged; generated renderer bytes include this overlay.
 */
export function limitSVGTextureDimension(source) {
  const before = 'const maxDimension = Math.min(SVGSkin.MAX_MIP_DIMENSION, this._renderer.maxTextureSize || Infinity);';
  if (source.split(before).length !== 2) throw new Error('Pinned SVG renderer changed; review the texture dimension overlay.');
  return source.replace(before, 'const maxDimension = Math.min(SVGSkin.MAX_MIP_DIMENSION, this._renderer.maxTextureSize || Infinity, this._renderer.packagerTextureDimension || Infinity);');
}
