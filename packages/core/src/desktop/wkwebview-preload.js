/* Only injected into the trusted main frame by WKUserScript. */
(() => {
  'use strict';
  if (window !== window.top) return;
  const handler = window.webkit.messageHandlers.blockDesktop;
  const call = (operation, payload = null) => handler.postMessage({operation, payload});
  Object.defineProperty(window, 'blockDesktop', {configurable: false, writable: false, value: Object.freeze({
    appState: () => call('app.state'),
    appControl: (operation, payload) => call(operation, payload),
    onVisibility: callback => {
      const listener = event => {if (typeof event.detail === 'boolean') callback(event.detail);};
      addEventListener('block:wk-visibility', listener);
      return () => removeEventListener('block:wk-visibility', listener);
    }
  })});
})();
