/** Narrow compatibility overlay for the pinned VM's bitmap loader.
 * The source snapshot stays unchanged. Reject drift instead of applying a
 * best-effort replacement to another loader version.
 */
export function preserveBitmapResolution(source) {
  const replacements = [
    ['costume.bitmapResolution = 2;', 'costume.bitmapResolution = costume.bitmapResolution > 1 ? costume.bitmapResolution : 2;', 2],
    ['rotationCenter[0] / 2,', 'rotationCenter[0] / costume.bitmapResolution,', 1],
    ['rotationCenter[1] / 2\n', 'rotationCenter[1] / costume.bitmapResolution\n', 1],
    ['costume.size = [renderSize[0] * 2, renderSize[1] * 2];', 'costume.size = [renderSize[0] * costume.bitmapResolution, renderSize[1] * costume.bitmapResolution];', 1],
    ['costume.rotationCenterX = rotationCenter[0] * 2;', 'costume.rotationCenterX = rotationCenter[0] * costume.bitmapResolution;', 1],
    ['costume.rotationCenterY = rotationCenter[1] * 2;', 'costume.rotationCenterY = rotationCenter[1] * costume.bitmapResolution;', 1]
  ];
  let result = source.replaceAll('\r\n', '\n');
  for (const [before, after, count] of replacements) {
    if (result.split(before).length - 1 !== count) throw new Error('Pinned bitmap loader changed; review the resolution compatibility overlay.');
    result = result.split(before).join(after);
  }
  return result;
}
