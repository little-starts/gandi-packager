'use strict';

const path = require('node:path');

/**
 * Resolve one packaged file for the `project:` protocol. The host document is
 * only served from the local origin and the game document only from the game
 * origin, so neither origin can load the other's document.
 */
function resourcePath(requestURL, root) {
  const url = new URL(requestURL);
  if (url.protocol !== 'project:') return null;
  const host = url.hostname;
  if (host !== 'local' && host !== 'game') return null;
  const pathname = decodeURIComponent(url.pathname);
  if (pathname.includes('\\') || pathname.includes('\0')) return null;
  if (host === 'game') {
    if (pathname !== '/game.html') return null;
  } else if (pathname === '/game.html') return null;
  const base = path.resolve(root);
  const file = path.resolve(base, `.${pathname === '/' ? '/index.html' : pathname}`);
  if (!file.startsWith(base + path.sep)) return null;
  return file;
}

module.exports = {resourcePath};
