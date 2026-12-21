(() => {
  if (window !== window.top || location.href !== '__HOST_URL__') return;
  const call = request => window.__TAURI_INTERNALS__.invoke('service', {token: '__BRIDGE_TOKEN__', request});
  Object.defineProperty(window, 'blockNative', {value: Object.freeze({
    request: options => call({...options, op: 'request'}),
    cookies: url => call({op: 'cookies', url}),
    setCookie: (url, value) => call({op: 'setCookie', url, value}),
    clear: () => call({op: 'clear'}),
    checkUpdate: () => call({op: 'checkUpdate'}),
    onGuest(type, handle) {
      const listener = event => {
        const frame = document.querySelector('iframe.host-game');
        if (!frame || !event.source || event.source !== frame.contentWindow || event.origin !== 'null' ||
            event.data?.type !== type || event.ports.length !== 1) return;
        handle(event.ports[0], event.data);
      };
      addEventListener('message', listener);
      return () => removeEventListener('message', listener);
    }
  })});
})();
