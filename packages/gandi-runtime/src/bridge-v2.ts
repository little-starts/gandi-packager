import {randomBridgeId, type BridgeEvent, type GandiBridgeV2} from '@gandi-packager/core/runtime-helpers';

/** Minimal app-control bridge adapter (fullscreen, orientation, close, visibility, stage size). */
export function installGandiBridgeV2(vm: any, api: GandiBridgeV2 | undefined = (globalThis as any).gandiPackagerBridgeV2): () => void {
  if (!api) return () => {};
  const runtime = vm.runtime, previous = runtime.gandiBridgeV2;
  let active = true, lastStage = '', lastSeq = -1;
  Object.defineProperty(runtime, 'gandiBridgeV2', {value: api, configurable: true, writable: false});
  const oldLifecycle = (globalThis as any).__gandiPackagerLifecycleState;
  const pending: BridgeEvent[] = [];
  let initialized = false;
  const apply = (event: BridgeEvent) => {
    if (event.seq <= lastSeq) return;
    lastSeq = event.seq;
    if (event.type === 'app.visibility') {
      const visible = (event.value as any)?.visible;
      if (typeof visible === 'boolean') {
        (globalThis as any).__gandiPackagerLifecycleState = {visible};
        if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('gandi-packager-lifecycle', {detail: {visible}}));
      }
    }
  };
  const unsubscribe = api.subscribe(event => {
    if (!active) return;
    if (!initialized) {if (pending.length < 128) pending.push(event);} else apply(event);
  });
  void api.snapshot().then(snapshot => {
    if (!active) return;
    lastSeq = snapshot.seq;
    (globalThis as any).__gandiPackagerLifecycleState = {visible: snapshot.visible};
    initialized = true;
    for (const event of pending.splice(0)) if (event.sessionId === snapshot.sessionId) apply(event);
  }).catch(() => {pending.length = 0; initialized = true;});
  const stage = () => {
    const width = Number(runtime.stageWidth), height = Number(runtime.stageHeight);
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0 || `${width}:${height}` === lastStage) return;
    lastStage = `${width}:${height}`;
    void api.request({requestId: 'stage:' + randomBridgeId(), operation: 'bridge.stage', payload: {width, height}}).catch(() => {});
  };
  runtime.on?.('STAGE_SIZE_CHANGED', stage);
  stage();
  const old = (globalThis as any).gandiPackagerBridge;
  const controls = Object.freeze({
    setImmersiveFullscreen: (enabled: boolean) => api.request({requestId: 'fullscreen:' + randomBridgeId(), operation: 'app.fullscreen', payload: {enabled: !!enabled}}).then(result => result.status === 'success'),
    setOrientation: (mode: string) => api.request({requestId: 'orientation:' + randomBridgeId(), operation: 'app.orientation', payload: {mode}}).then(result => result.status === 'success'),
    closeApplication: () => api.request({requestId: 'close:' + randomBridgeId(), operation: 'app.close'}).then(result => result.status === 'success')
  });
  Object.defineProperty(globalThis, 'gandiPackagerBridge', {value: controls, configurable: true, writable: false});
  return () => {
    active = false; pending.length = 0; unsubscribe();
    runtime.off?.('STAGE_SIZE_CHANGED', stage);
    if (runtime.gandiBridgeV2 === api) {delete runtime.gandiBridgeV2; if (previous !== undefined) runtime.gandiBridgeV2 = previous;}
    if ((globalThis as any).gandiPackagerBridge === controls) {delete (globalThis as any).gandiPackagerBridge; if (old !== undefined) (globalThis as any).gandiPackagerBridge = old;}
    if (oldLifecycle === undefined) delete (globalThis as any).__gandiPackagerLifecycleState; else (globalThis as any).__gandiPackagerLifecycleState = oldLifecycle;
  };
}
