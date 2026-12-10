/** Preserve CommonJS require semantics for the upstream Browserify loader spelling. */
export function normalizeLegacyImports(code) {
  return code.replace(/\brequire\((['"])!ify-loader!(linebreak|grapheme-breaker)\1\)/g, (_, quote, dependency) => `require(${quote}${dependency}${quote})`);
}
