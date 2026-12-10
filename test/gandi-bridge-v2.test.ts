import {EventEmitter} from 'node:events';
import {afterEach, expect, it, vi} from 'vitest';
import {createBridgeSession} from '../packages/player/src/bridge-v2-host';
import {installGandiBridgeV2} from '../packages/gandi-runtime/src/bridge-v2';

afterEach(() => vi.unstubAllGlobals());

it('installs minimal app-control facade and restores listeners and compatibility aliases', async () => {
  const host = createBridgeSession({stage: {width: 640, height: 360}, visible: true, capabilities: {fullscreen: true, orientation: false, close: true}, invoke: async () => ({status: 'success'})});
  const runtime = Object.assign(new EventEmitter(), {stageWidth: 640, stageHeight: 360, gandiBridgeV2: undefined as any});
  const alias = {original: true};
  vi.stubGlobal('gandiPackagerBridge', alias);
  const api = {version: 2 as const, snapshot: async () => host.snapshot(), request: host.request, subscribe: host.subscribe};
  const stop = installGandiBridgeV2({runtime}, api);
  try {
    expect(runtime.gandiBridgeV2?.version).toBe(2);
    await expect(runtime.gandiBridgeV2.snapshot()).resolves.toMatchObject({version: 2, packaged: true});
    runtime.stageWidth = 800; runtime.emit('STAGE_SIZE_CHANGED', 800, 360);
    await vi.waitFor(() => expect(host.snapshot().stage.width).toBe(800));
    expect(await (globalThis as any).gandiPackagerBridge.setOrientation('portrait')).toBe(false);
    expect(await (globalThis as any).gandiPackagerBridge.setImmersiveFullscreen(true)).toBe(true);
    expect(await (globalThis as any).gandiPackagerBridge.closeApplication()).toBe(true);
  } finally {stop(); host.dispose();}
  expect(runtime.gandiBridgeV2).toBeUndefined();
  expect(runtime.listenerCount('STAGE_SIZE_CHANGED')).toBe(0);
  expect((globalThis as any).gandiPackagerBridge).toBe(alias);
});
