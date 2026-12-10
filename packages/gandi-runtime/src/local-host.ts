/** Engine host contracts, independent of account services and online project IDs. */
export interface StageOverlayOptions {
  scale?: boolean;
  interactive?: boolean;
  name?: string;
}

export function installLocalGandiHost(vm: any, canvas: HTMLCanvasElement, ui: HTMLElement, projectId: () => string) {
  const container = () => canvas.closest?.<HTMLElement>('[data-bp-stage-surface]') || canvas.parentElement;
  const anchor = () => ui.closest?.<HTMLElement>('[data-bp-stage-monitors]') || ui;
  const entries = new Map<HTMLDivElement, boolean>();
  let root: HTMLDivElement | undefined, observer: ResizeObserver | undefined, disposed = false;
  const sync = () => {
    const width = vm.runtime.stageWidth, height = vm.runtime.stageHeight;
    const displayed = canvas.getBoundingClientRect().width;
    if (!(width > 0 && height > 0 && displayed > 0)) return;
    for (const [element, scaled] of entries) if (scaled) {
      element.style.width = `${width}px`;
      element.style.height = `${height}px`;
      element.style.transform = `scale(${displayed / width})`;
    }
  };
  const stage = Object.freeze({
    getCanvas: () => disposed ? null : canvas,
    getContainer: () => disposed ? null : container(),
    addOverlay(options: StageOverlayOptions = {}) {
      const parent = container(), before = anchor();
      if (disposed || !parent || parent !== before.parentElement) return null;
      if (!root) {
        root = canvas.ownerDocument.createElement('div');
        root.className = 'bp-extension-overlays';
        // This stacking context keeps extension descendants below the original GUI.
        Object.assign(root.style, {position: 'absolute', inset: '0', zIndex: '2', isolation: 'isolate', pointerEvents: 'none'});
        before.before(root);
        observer = new ResizeObserver(sync);
        observer.observe(canvas);
        vm.runtime.on('STAGE_SIZE_CHANGED', sync);
      }
      const element = canvas.ownerDocument.createElement('div');
      element.className = 'stage-overlay';
      const scaled = !!options.scale;
      Object.assign(element.style, {position: 'absolute', left: '0', top: '0',
        width: '100%', height: '100%', transformOrigin: '0 0', pointerEvents: options.interactive ? 'auto' : 'none'});
      if (options.name !== undefined) element.dataset.overlay = String(options.name);
      if (scaled) element.classList.add('is-scaled');
      if (options.interactive) element.classList.add('is-interactive');
      entries.set(element, scaled);
      root.appendChild(element);
      sync();
      return element;
    },
    removeOverlay(element: HTMLDivElement) {
      if (!entries.delete(element)) return false;
      element.remove();
      return true;
    }
  });
  const host = Object.freeze({isGandi3: true, stage});
  const previous = vm.runtime.ccwAPI;
  const api = Object.freeze({...previous,
    getGandiHost: () => host,
    getOpenVM: () => ({runtime: vm.runtime}),
    getProjectUUID: projectId,
    getProjectSb3Id: () => null,
    getDeviceType: () => Promise.resolve(globalThis.navigator?.maxTouchPoints > 0 ? 'Mobile' : 'PC')
  });
  vm.setCCWAPI(api);
  return {dispose() {
    if (disposed) return;
    disposed = true;
    observer?.disconnect();
    if (root) vm.runtime.off('STAGE_SIZE_CHANGED', sync);
    for (const element of entries.keys()) element.remove();
    root?.remove(); entries.clear(); root = undefined; observer = undefined;
    if (vm.runtime.ccwAPI === api) vm.setCCWAPI(previous);
  }};
}
