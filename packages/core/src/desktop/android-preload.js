/* Gandi Packager Android host bridge. Runs only in the top document;
 * the game frame never receives BlockAndroidChannel or blockDesktop. */
(() => {
  'use strict';
  const channel = window === window.top ? window.BlockAndroidChannel : null;
  if (!channel || typeof channel.postMessage !== 'function') return;
  const pending = new Map(), listeners = new Map();
  let sequence = 0;
  const emit = (name, value) => {for (const callback of listeners.get(name) || []) {try {callback(value);} catch {}}};
  channel.onmessage = event => {
    let message;
    try {message = typeof event?.data === 'string' ? JSON.parse(event.data) : event?.data;} catch {return;}
    if (!message || typeof message !== 'object') return;
    if (message.type === 'reply') {
      const task = pending.get(message.id);
      if (!task) return;
      pending.delete(message.id); clearTimeout(task.timer);
      message.ok ? task.resolve(message.value) : task.reject(new Error('Android host request failed.'));
    } else if (message.type === 'event' && typeof message.channel === 'string') emit(message.channel, message.value);
  };
  try {channel.postMessage(JSON.stringify({type: 'hello'}));} catch {}
  const invoke = (name, ...args) => new Promise((resolve, reject) => {
    const id = ++sequence;
    const timer = setTimeout(() => {pending.delete(id); reject(new Error('Android host request timed out.'));}, 45000);
    pending.set(id, {resolve, reject, timer});
    try {channel.postMessage(JSON.stringify({type: 'call', id, channel: name, args}));}
    catch (error) {pending.delete(id); clearTimeout(timer); reject(error);}
  });
  const on = (name, callback) => {
    if (!listeners.has(name)) listeners.set(name, new Set());
    listeners.get(name).add(callback);
    return () => listeners.get(name)?.delete(callback);
  };
  Object.defineProperty(window, 'blockDesktop', {configurable: false, writable: false, value: Object.freeze({
    appState: () => invoke('app:state'),
    openExternal: url => invoke('app:open-external', String(url)),
    appControl: (operation, input) => invoke('app:control', String(operation || ''), input ?? null),
    onVisibility: callback => on('app:visibility', visible => {if (typeof visible === 'boolean') callback(visible);})
  })});
})();
