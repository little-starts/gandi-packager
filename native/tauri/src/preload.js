(() => {
  if (window !== window.top || location.href !== '__HOST_URL__') return;
  const invoke = action => window.__TAURI_INTERNALS__.invoke('control', {token: '__CONTROL_TOKEN__', action});
  const visible = () => !document.hidden;
  const platform = '__PLATFORM__';
  const canOrient = () => platform !== 'ios' || invoke('canOrient');
  Object.defineProperty(window, 'blockDesktop', {value: Object.freeze({
    appState: async () => ({visible: visible(), fullscreen: await invoke('state'),
      capabilities: {fullscreen: true, close: platform !== 'ios', orientation: await canOrient()}}),
    async appControl(operation, input) {
      if (operation === 'app.fullscreen' && typeof input?.enabled === 'boolean') await invoke(input.enabled ? 'enter' : 'leave');
      else if (operation === 'app.close' && input === null && platform !== 'ios') await invoke('close');
      else if (operation === 'app.orientation' && ['portrait','landscape','auto'].includes(input?.mode) && await canOrient()) await invoke(input.mode);
      else return {status: 'unsupported'};
      return {status: 'success'};
    },
    onVisibility(callback) {
      const update = () => callback(visible());
      document.addEventListener('visibilitychange', update);
      return () => document.removeEventListener('visibilitychange', update);
    }
  })});
  if (platform === 'android' || platform === 'ios') return;
  addEventListener('keydown', e => {if (e.key === 'Escape' && !e.defaultPrevented) void invoke('escape');});
  addEventListener('message', e => {
    if (e.data === 'gandi-tauri-escape' && e.source === document.querySelector('iframe.host-game')?.contentWindow) void invoke('escape');
  });
})();
