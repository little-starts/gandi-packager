/** A cached procedure tree skips generateScriptTree, including extension hooks
 * that establish per-compilation state. Rebuild trees when that hook is patched;
 * retain the ordinary cache for the pinned compiler's native implementation. */
export function preserveCompilerTreeHooks(code) {
  const cached='if (procedureTreeCache[procedureVariant]) {';
  const exports=/module\.exports = \{\s*ScriptTreeGenerator,\s*IRGenerator\s*\};/g;
  if(code.split(cached).length!==2 || [...code.matchAll(exports)].length!==1)throw new Error('Pinned compiler procedure-cache contract changed.');
  return code.replace(cached,'if (this.generateScriptTree === nativeGenerateScriptTree && procedureTreeCache[procedureVariant]) {')
    .replace(exports,match=>'const nativeGenerateScriptTree = IRGenerator.prototype.generateScriptTree;\n\n'+match);
}
