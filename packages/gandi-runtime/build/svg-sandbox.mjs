/** Compatibility overlay for @turbowarp/scratch-svg-renderer's SVG measurement
 * sandbox inside opaque-origin sandboxed iframes (where allow-same-origin is
 * intentionally omitted so game runtime code cannot access host DOM, inputs,
 * storage, or auth tokens). Nested iframes inside an opaque parent cannot expose
 * contentDocument; fall back to a hidden container inside the already-isolated
 * opaque frame where load-svg-string.js still DOMPurify-sanitizes the SVG.
 */
export function patchOpaqueSvgSandbox(source) {
  const normalized = source.replaceAll('\r\n', '\n');
  const markers = [
    'let iframe = null;',
    "iframe.sandbox = 'allow-same-origin';",
    'document.body.appendChild(iframe);',
    'iframe.contentDocument.open();',
    'iframe.contentDocument.close();',
    'return iframe.contentDocument.body;'
  ];
  for (const marker of markers) {
    if (normalized.split(marker).length !== 2) {
      throw new Error('Pinned scratch-svg-renderer tw-svg-sandbox.js changed; review the opaque sandbox overlay.');
    }
  }
  const beforeInit = [
    '        iframe.contentDocument.open();',
    '        /* eslint-disable max-len */',
    '        iframe.contentDocument.write(`',
    '        <!DOCTYPE html>',
    '        <html>',
    '            <head>',
    '                <meta charset="utf-8">',
    '                <meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\' data:; font-src data:; img-src data:">',
    '            </head>',
    '            <body></body>',
    '        </html>',
    '        `);',
    '        /* eslint-enable max-len */',
    '        iframe.contentDocument.close();',
    '    }',
    '',
    '    return iframe.contentDocument.body;'
  ].join('\n');
  if (normalized.split(beforeInit).length !== 2) {
    throw new Error('Pinned scratch-svg-renderer tw-svg-sandbox.js init block changed; review the opaque sandbox overlay.');
  }
  const afterInit = [
    '        let doc = null;',
    '        try {',
    '            doc = iframe.contentDocument;',
    '        } catch {',
    '            doc = null;',
    '        }',
    '        if (doc) {',
    '            doc.open();',
    '            doc.write(`',
    '        <!DOCTYPE html>',
    '        <html>',
    '            <head>',
    '                <meta charset="utf-8">',
    '                <meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\' data:; font-src data:; img-src data:">',
    '            </head>',
    '            <body></body>',
    '        </html>',
    '        `);',
    '            doc.close();',
    '            sandboxRoot = doc.body;',
    '        } else {',
    '            iframe.remove();',
    '            const fallback = document.createElement(\'div\');',
    '            fallback.className = \'scratch-svg-renderer-sandbox\';',
    '            fallback.style.position = \'absolute\';',
    '            fallback.style.top = \'-10000px\';',
    '            fallback.style.left = \'-10000px\';',
    '            fallback.style.width = \'0\';',
    '            fallback.style.height = \'0\';',
    '            fallback.style.opacity = \'0\';',
    '            fallback.style.visibility = \'hidden\';',
    '            fallback.style.pointerEvents = \'none\';',
    '            fallback.tabIndex = -1;',
    '            fallback.ariaHidden = \'true\';',
    '            document.body.appendChild(fallback);',
    '            sandboxRoot = fallback;',
    '        }',
    '    }',
    '',
    '    return sandboxRoot;'
  ].join('\n');
  return normalized
    .replace('let iframe = null;', 'let iframe = null;\nlet sandboxRoot = null;')
    .replace('if (!iframe) {', 'if (!sandboxRoot) {')
    .replace(beforeInit, afterInit);
}
