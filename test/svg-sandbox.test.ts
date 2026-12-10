import {readFileSync} from 'node:fs';
import {expect, it} from 'vitest';
import {patchOpaqueSvgSandbox} from '../packages/gandi-runtime/build/svg-sandbox.mjs';

const upstreamSource = `/** @type {HTMLIFrameElement|null} */
let iframe = null;

/**
 * @returns {HTMLElement} Safe place to insert possibly dangerous SVG.
 */
const getSandbox = () => {
    if (!iframe) {
        iframe = document.createElement('iframe');
        iframe.className = 'scratch-svg-renderer-sandbox';

        // iframe must be same-origin so we can append elements into it directly.
        // By not including allow-scripts, the page itself won't be able to run anything, though
        // we can still access it.
        iframe.sandbox = 'allow-same-origin';

        iframe.style.position = 'absolute';
        iframe.style.top = '-10000px';
        iframe.style.left = '-10000px';
        iframe.style.width = '0';
        iframe.style.height = '0';
        iframe.style.opacity = '0';
        iframe.style.visibility = 'hidden';
        iframe.style.pointerEvents = 'none';
        iframe.tabIndex = -1;
        iframe.ariaHidden = true;
        document.body.appendChild(iframe);

        iframe.contentDocument.open();
        /* eslint-disable max-len */
        iframe.contentDocument.write(\`
        <!DOCTYPE html>
        <html>
            <head>
                <meta charset="utf-8">
                <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline' data:; font-src data:; img-src data:">
            </head>
            <body></body>
        </html>
        \`);
        /* eslint-enable max-len */
        iframe.contentDocument.close();
    }

    return iframe.contentDocument.body;
};

module.exports = getSandbox;
`;

function loadPatched(documentMock: any) {
  const transformed = patchOpaqueSvgSandbox(upstreamSource);
  const mod = {exports: null as any};
  new Function('module', 'document', transformed)(mod, documentMock);
  return mod.exports as () => any;
}

it('falls back to a hidden measurement container inside an opaque-origin sandbox where iframe.contentDocument is null', () => {
  const appended: any[] = [];
  let removed = 0;
  const documentMock = {
    createElement(tag: string) {
      return {
        tagName: tag.toUpperCase(),
        style: {} as Record<string, string>,
        contentDocument: null,
        remove() { removed++; }
      };
    },
    body: {
      appendChild(node: any) { appended.push(node); return node; }
    }
  };
  const getSandbox = loadPatched(documentMock);
  const first = getSandbox();
  const second = getSandbox();
  expect(first).toBe(second);
  expect(first.tagName).toBe('DIV');
  expect(first.className).toBe('scratch-svg-renderer-sandbox');
  expect(first.style.visibility).toBe('hidden');
  expect(first.style.pointerEvents).toBe('none');
  expect(removed).toBe(1);
  expect(appended.map(n => n.tagName)).toEqual(['IFRAME', 'DIV']);
});

it('retains the nested iframe sandbox when contentDocument is accessible', () => {
  const writes: string[] = [];
  const iframeBody = {tagName: 'BODY'};
  const documentMock = {
    createElement(tag: string) {
      return {
        tagName: tag.toUpperCase(),
        style: {} as Record<string, string>,
        contentDocument: {
          open() { writes.push('open'); },
          write(html: string) { writes.push(html); },
          close() { writes.push('close'); },
          body: iframeBody
        },
        remove() { throw new Error('should not remove usable iframe'); }
      };
    },
    body: {
      appendChild(node: any) { return node; }
    }
  };
  const getSandbox = loadPatched(documentMock);
  expect(getSandbox()).toBe(iframeBody);
  expect(getSandbox()).toBe(iframeBody);
  expect(writes).toHaveLength(3);
  expect(writes[1]).toContain("default-src 'none'");
});

it('rejects upstream drift and keeps host game iframe opaque without allow-same-origin', () => {
  expect(() => patchOpaqueSvgSandbox('module.exports = () => document.body;')).toThrow(/tw-svg-sandbox\.js changed/);
  const hostSource = readFileSync(new URL('../packages/player/src/host.ts', import.meta.url), 'utf8');
  const match = hostSource.match(/game\.setAttribute\('sandbox',\s*'([^']+)'\)/);
  expect(match).toBeTruthy();
  expect(match![1].split(/\s+/)).not.toContain('allow-same-origin');
});
