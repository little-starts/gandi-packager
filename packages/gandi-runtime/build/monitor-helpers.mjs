/** Keep the original GUI's two pure monitor name helpers, without loading Blockly. */
export function monitorNameHelpers(source) {
  return ['categoryOfName', 'shortNameOf'].map(name => {
    const pattern = new RegExp(`^export const ${name} = \\(name: string\\): string => \\{[\\s\\S]*?^\\};`, 'gm');
    const matches = [...source.replaceAll('\r\n', '\n').matchAll(pattern)];
    if (matches.length !== 1) throw new Error('Pinned GUI variable name helpers changed; review the player extraction.');
    return matches[0][0];
  }).join('\n');
}
