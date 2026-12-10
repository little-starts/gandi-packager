import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {it, expect} from 'vitest';

const source = readFileSync(new URL('../packages/core/src/desktop/webview2-preload.js', import.meta.url), 'utf8');
function emit(target: EventTarget, type: string, data: any, origin?: any) {
  const event = new Event(type);
  Object.defineProperties(event, {data: {value: data}, source: {value: origin}});
  target.dispatchEvent(event);
}
function realm(parent?: any, guest?: object) {
  const window: any = new EventTarget(), native: any = new EventTarget(), calls: any[] = [];
  window.top = parent || window; window.chrome = {webview: native};
  native.postMessage = (message: any) => {
    calls.push(message);
    queueMicrotask(() => {emit(native, 'message', {type: 'reply', id: message.id, ok: true, value: true});});
  };
  const document = {querySelector: (selector: string) => selector === 'iframe.host-game' && guest ? {contentWindow: guest} : null};
  runInNewContext(source, {window, document, EventTarget, Event, Promise, Object, Set, Map, Number, String, Error, setTimeout, clearTimeout});
  return {window, native, calls};
}

it('exposes only the minimal app-control desktop surface in the top document', async () => {
  const app = realm();
  expect(Object.keys(app.window.blockDesktop).sort()).toEqual(['appControl', 'appState', 'onVisibility', 'openExternal']);
  expect(await app.window.blockDesktop.appState()).toBe(true);
  expect(app.calls.at(-1)).toMatchObject({channel: 'app:state'});
  const child = realm({postMessage() {}});
  expect(child.window.blockDesktop).toBeUndefined();
});

it('relays Escape messages only from the current game iframe', () => {
  const guest = {};
  const app = realm(undefined, guest);
  const message = {marker: 'block-webview2-key', key: 'Escape'};
  emit(app.window, 'message', message, {});
  expect(app.calls).toHaveLength(0);
  emit(app.window, 'message', message, guest);
  expect(app.calls).toHaveLength(1);
  expect(app.calls[0]).toMatchObject({channel: 'app:escape'});
});
