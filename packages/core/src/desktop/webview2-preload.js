/* Runs at document creation in the top page and its project frames. */
(() => {
  'use strict';
  const root = window === window.top;
  let sequence = 0;
  const pending = new Map(), listeners = new Map();
  const invoke = (channel, ...args) => new Promise((resolve, reject) => {
    const id = ++sequence, timer = setTimeout(() => {pending.delete(id); reject(Error('Desktop request timed out.'));}, 45000);
    pending.set(id, {resolve, reject, timer});
    window.chrome.webview.postMessage({type: 'call', id, channel, args});
  });
  const on = (channel, callback) => {
    if (!listeners.has(channel)) listeners.set(channel, new Set());
    listeners.get(channel).add(callback);
    return () => listeners.get(channel)?.delete(callback);
  };
  if (root) {
    window.chrome.webview.addEventListener('message', event => {
      const value = event.data;
      if (value?.type === 'reply') {
        const task = pending.get(value.id); if (!task) return; pending.delete(value.id); clearTimeout(task.timer);
        value.ok ? task.resolve(value.value) : task.reject(Error('Desktop request failed.'));
      } else if (value?.type === 'event') for (const callback of listeners.get(value.channel) || []) callback(value.value);
    });
    Object.defineProperty(window, 'blockDesktop', {value: Object.freeze({
      appState: () => invoke('app:state'),
      openExternal: url => invoke('app:open-external', String(url)),
      appControl: (operation, input) => invoke('app:control', operation, input),
      onVisibility: callback => on('app:visibility', callback)
    })});
    window.addEventListener('message', event => {
      if (event.data?.marker === 'block-webview2-key' && event.data.key === 'Escape' && event.source === document.querySelector('iframe.host-game')?.contentWindow)
        void invoke('app:escape').catch(() => {});
    });
  }
  window.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    if (root) void invoke('app:escape').catch(() => {});
    else window.top.postMessage({marker: 'block-webview2-key', key: 'Escape'}, '*');
  });
})();
