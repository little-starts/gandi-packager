/** A security-manager rewrite may return a local blob/data URL. Its bytes are
 * already immutable; adding a query changes the resource or its script body. */
export function preserveLocalExtensionURL(code) {
  const needle="downloadURL.searchParams.set('t', String(Date.now()));";
  if(code.split(needle).length!==2)throw new Error('Pinned extension download URL contract changed.');
  return code.replace(needle,"if (downloadURL.protocol === 'http:' || downloadURL.protocol === 'https:') "+needle);
}

/** Reuse verified pack-time ImportExpression slices (or skip Acorn when no
 * `import` token exists) and avoid parsing valid scripts twice with Function. */
export function accelerateExtensionPreparation(code) {
  const startMarker = '        // Parsing via Function does NOT execute the body. Module-only syntax is rejected.';
  const endMarker = "            throw loadError('E_EXTENSION_MODULE', `Extension script cannot be prepared: ${error.message}`);\n        }";
  const start = code.indexOf(startMarker);
  const end = start === -1 ? -1 : code.indexOf(endMarker, start);
  if (start === -1 || end === -1 || code.indexOf(startMarker, start + 1) !== -1) {
    throw new Error('Pinned extension preparation contract changed.');
  }
  const replacement = `        const imports = [];
        let analyzed = false;
        const precomputedRegistry = globalThis[Symbol.for('gandi-packager.projectExtensionImports')];
        const precomputed = precomputedRegistry instanceof Map ? precomputedRegistry.get(response.url || url) : undefined;
        if (Array.isArray(precomputed)) {
            let valid = true;
            for (const item of precomputed) {
                if (!Array.isArray(item) || item.length !== 2) { valid = false; break; }
                const [s, ss] = item;
                if (!Number.isSafeInteger(s) || !Number.isSafeInteger(ss) || s < 0 || ss < s + 6 || ss > source.length || source.slice(s, s + 6) !== 'import') {
                    valid = false; break;
                }
            }
            if (valid) {
                for (const [s, ss] of precomputed) imports.push({start: s, source: {start: ss}});
                analyzed = true;
            }
        }
        if (!analyzed && !source.includes('import')) {
            analyzed = true;
        }
        if (!analyzed) {
            try {
                new Function(\`"use strict";\\n\${source}\${sourceURL}\`); // eslint-disable-line no-new
            } catch (error) {
                throw loadError('E_EXTENSION_MODULE', \`Extension must be a self-contained script bundle; \` +
                    \`native import/export, import.meta and top-level await require a separate module loader: \${error.message}\`);
            }
            let syntax;
            try {
                syntax = parse(source, {
                    ecmaVersion: 'latest', sourceType: 'script', allowReturnOutsideFunction: true, preserveParens: true
                });
            } catch (error) {
                throw loadError('E_EXTENSION_MODULE', \`Extension script cannot be safely analyzed: \${error.message}\`);
            }
            const pending = [syntax];
            while (pending.length) {
                const node = pending.pop();
                if (node.type === 'ImportExpression') imports.push(node);
                for (const value of Object.values(node)) {
                    if (Array.isArray(value)) {
                        for (const child of value) {
                            if (child && typeof child.type === 'string') pending.push(child);
                        }
                    } else if (value && typeof value.type === 'string') pending.push(value);
                }
            }
        } else if (imports.length) {
            try {
                new Function(\`"use strict";\\n\${source}\${sourceURL}\`); // eslint-disable-line no-new
            } catch (error) {
                throw loadError('E_EXTENSION_MODULE', \`Extension must be a self-contained script bundle; \` +
                    \`native import/export, import.meta and top-level await require a separate module loader: \${error.message}\`);
            }
        }
        const body = imports.length ? rewriteImports(source, imports) : source;
        let compiled;
        try {
            compiled = new Function(MODULE_IMPORTER, \`"use strict";\\n\${body}\${sourceURL}\`);
        } catch (error) {
            throw loadError('E_EXTENSION_MODULE', imports.length
                ? \`Extension script cannot be prepared: \${error.message}\`
                : \`Extension must be a self-contained script bundle; native import/export, import.meta and top-level await require a separate module loader: \${error.message}\`);
        }`;
  return code.slice(0, start) + replacement + code.slice(end + endMarker.length);
}
