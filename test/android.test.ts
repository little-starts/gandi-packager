import {readFileSync} from 'node:fs';
import {describe, expect, it} from 'vitest';
import {prepareAndroidSite, validateAndroidPackageName} from '../packages/core/src/android';

const site = (game = '<html><body><script id="gandi-packager-config" type="application/json">{"player":{}}</script></body></html>') =>
  `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src 'none'"><title>x</title></head><body><main id="player-root"></main>` +
  `<script id="block-host-config" type="application/json">${JSON.stringify({version: 1, desktop: false, gameDocument: game}).replace(/</g, '\\u003c')}</script>` +
  `<script src="data:text/javascript;base64,AA=="></script></body></html>`;
const config = (html: string) => JSON.parse(html.match(/<script id="block-host-config" type="application\/json">(.*?)<\/script>/s)![1]);

describe('Android host page preparation', () => {
  it('loads the preload first, marks the host as desktop and drops the desktop CSP', () => {
    const {html, files} = prepareAndroidSite(site());
    expect(html.indexOf('android-preload.js')).toBeLessThan(html.indexOf('<title>'));
    expect(config(html).desktop).toBe(true);
    expect(html).not.toContain('Content-Security-Policy');
    expect(files).toEqual({});
  });

  it('rejects unsupported pages and invalid package names', () => {
    expect(() => prepareAndroidSite('<html></html>')).toThrow('Unsupported prepared host page');
    expect(validateAndroidPackageName('com.example.game')).toBe('com.example.game');
    for (const name of ['game', 'com.example.class', '1com.example', 'com..example', 'com.example-game']) expect(() => validateAndroidPackageName(name)).toThrow();
  });

  it('exposes only the top-document app-control bridge on Android', () => {
    const source = readFileSync(new URL('../packages/core/src/desktop/android-preload.js', import.meta.url), 'utf8');
    expect(source).toContain('window === window.top');
    expect(source).not.toMatch(/account:|update:|services:|integration:/);
  });
});
