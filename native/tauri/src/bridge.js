(() => {
  if (window !== window.top || location.href !== '__HOST_URL__') return;
  const call = request => window.__TAURI_INTERNALS__.invoke('service', {token: '__BRIDGE_TOKEN__', request});
  let next = 0;
  const task = async (request, signal) => {
    if (signal?.aborted) throw Error('Cancelled');
    const id = ++next;
    const cancel = () => void call({op:'cancel',id}).catch(()=>{});
    signal?.addEventListener('abort', cancel, {once:true});
    try {return await call({op:'task',id,request});}
    finally {signal?.removeEventListener('abort',cancel);}
  };
  Object.defineProperty(window, 'blockNative', {value: Object.freeze({
    version: 'GANDI_HOST_BRIDGE_V2',
    request: (options,signal) => task({...options, op: 'request'},signal),
    cookies: url => call({op: 'cookies', url}),
    setCookie: (url, value) => call({op: 'setCookie', url, value}),
    clear: () => call({op: 'clear'}),
    checkUpdate: signal => task({op: 'checkUpdate'},signal),
    downloadUpdate: (release,signal) => task({op:'download',release},signal),
    updateProgress: () => call({op:'progress'}),
    restartUpdate: () => call({op:'restart'}),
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
