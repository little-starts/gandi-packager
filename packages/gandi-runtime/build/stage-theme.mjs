import {createRequire} from 'node:module';
const require = createRequire(import.meta.url);
let cachedParse;
function getPostcssParse() {
  if (!cachedParse) {
    // Use the CSS parser supplied by the pinned build tool.
    cachedParse = createRequire(require.resolve('vite/package.json'))('postcss').parse;
  }
  return cachedParse;
}

/** Editor chrome defaults must not restyle project-created HTML. Theme tokens
 * remain on :root for GUI portals; visual/default rules belong to the GUI. */
export function isolateStageTheme(source) {
  const parse = getPostcssParse();
  const root = parse(source), scope = '.gandi-stage-ui', processed = new WeakSet();
  root.walkRules(rule => {
    if (processed.has(rule)) return;
    if (rule.parent.type === 'atrule' && /keyframes$/i.test(rule.parent.name)) return;
    if (rule.selectors.every(selector => /^:root(?:\[[^\]]+\])?$/.test(selector))) {
      const defaults = rule.cloneAfter();
      processed.add(defaults);
      rule.nodes = rule.nodes.filter(node => node.type === 'decl' && node.prop.startsWith('--'));
      defaults.nodes = defaults.nodes.filter(node => node.type === 'decl' && !node.prop.startsWith('--'));
      defaults.selectors = defaults.selectors.map(selector => selector.replace(':root', scope));
      if (!defaults.nodes.length) defaults.remove();
      return;
    }
    // These are editor viewport rules, not stage overlay layout rules.
    if (rule.selectors.every(selector => ['html', 'body', '#root'].includes(selector))) {
      rule.nodes = rule.nodes.filter(node => node.type === 'decl' && /^(font-|color$|user-select$|-webkit-user-select$)/.test(node.prop));
      rule.selector = scope; return;
    }
    rule.selectors = rule.selectors.flatMap(selector => {
      if (selector.includes(':root')) return selector.replaceAll(':root', scope);
      if (/^html\b/.test(selector)) return selector.replace(/^html\b/, scope);
      return selector === '*' ? [scope, `${scope} *`] : [`${scope} ${selector}`];
    });
  });
  return root.toString();
}
