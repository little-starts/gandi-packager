import {EventEmitter} from 'node:events';
import {afterEach, expect, it, vi} from 'vitest';
import {installLocalGandiHost} from '../packages/gandi-runtime/src/local-host';

afterEach(() => vi.unstubAllGlobals());

// A small DOM fixture for ownership/lifecycle checks; real layout is tested in exported players.
class Element {
  parentElement: Element | null = null;
  children: Element[] = [];
  style: Record<string, string> = {};
  dataset: Record<string, string> = {};
  className = '';
  closest = (_selector: string): Element | null => null;
  classList = {add: vi.fn()};
  ownerDocument = {createElement: () => new Element()};
  getBoundingClientRect = () => ({width: 960});
  appendChild(element: Element) {element.remove(); this.children.push(element); element.parentElement = this;}
  before(element: Element) {
    const parent = this.parentElement!;
    element.remove(); parent.children.splice(parent.children.indexOf(this), 0, element); element.parentElement = parent;
  }
  remove() {
    if (this.parentElement) this.parentElement.children.splice(this.parentElement.children.indexOf(this), 1);
    this.parentElement = null;
  }
}
function fixture() {
  let resized!: () => void;
  const disconnect = vi.fn();
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: () => void) {resized = callback;}
    observe() {}
    disconnect = disconnect;
  });
  const runtime = Object.assign(new EventEmitter(), {stageWidth: 480, stageHeight: 360, ccwAPI: {} as any});
  const vm = {runtime, setCCWAPI: (api: any) => {runtime.ccwAPI = api;}};
  const container = new Element(), canvas = new Element(), ui = new Element();
  container.appendChild(canvas); container.appendChild(ui);
  let namespace = 'packaged:first';
  const local = installLocalGandiHost(vm, canvas as unknown as HTMLCanvasElement, ui as unknown as HTMLElement, () => namespace);
  const api = runtime.ccwAPI, stage = api.getGandiHost().stage;
  return {runtime, vm, container, canvas, ui, api, stage, local, disconnect, resize: () => resized(), namespace: (value: string) => {namespace = value;}};
}

it('provides synchronous Gandi identity and local services without account or catalogue implementations', async () => {
  const state = fixture();
  expect(state.api.getGandiHost()).toMatchObject({isGandi3: true});
  expect(state.api.getGandiHost().then).toBeUndefined();
  expect(state.stage.getCanvas()).toBe(state.canvas);
  expect(state.stage.getContainer()).toBe(state.container);
  expect(state.api.getProjectUUID()).toBe('packaged:first');
  state.namespace('packaged:second'); expect(state.api.getProjectUUID()).toBe('packaged:second');
  expect(state.api.getOpenVM()).toEqual({runtime: state.runtime});
  expect(state.api.getProjectSb3Id()).toBeNull();
  vi.stubGlobal('navigator', {maxTouchPoints: 1}); expect(await state.api.getDeviceType()).toBe('Mobile');
  vi.stubGlobal('navigator', {maxTouchPoints: 0}); expect(await state.api.getDeviceType()).toBe('PC');
  for (const name of ['request', 'login', 'getUserInfo', 'getExtensionURLById', 'getOnlineExtensionsConfig']) expect(state.api[name]).toBeUndefined();
  state.local.dispose();
});
it('owns isolated passive/interactive overlays and rescales on display and native-size changes', () => {
  const state = fixture(), passive = state.stage.addOverlay(), scaled = state.stage.addOverlay({scale: true, interactive: true, name: '<literal>'});
  const root = state.container.children[1];
  expect(state.container.children).toEqual([state.canvas, root, state.ui]);
  expect(root.style).toMatchObject({isolation: 'isolate', zIndex: '2', pointerEvents: 'none'});
  expect(passive.style.pointerEvents).toBe('none'); expect(scaled.style.pointerEvents).toBe('auto');
  expect(scaled.dataset.overlay).toBe('<literal>');
  expect(scaled.style).toMatchObject({width: '480px', height: '360px', transform: 'scale(2)'});
  state.canvas.getBoundingClientRect = () => ({width: 720}); state.resize();
  expect(scaled.style.transform).toBe('scale(1.5)');
  state.runtime.stageWidth = 640; state.runtime.stageHeight = 360; state.runtime.emit('STAGE_SIZE_CHANGED');
  expect(scaled.style).toMatchObject({width: '640px', height: '360px', transform: 'scale(1.125)'});
  expect(state.stage.removeOverlay(state.canvas)).toBe(false);
  expect(state.stage.removeOverlay(passive)).toBe(true); expect(state.stage.removeOverlay(passive)).toBe(false);
  state.local.dispose(); state.local.dispose();
  expect(root.parentElement).toBeNull(); expect(state.disconnect).toHaveBeenCalledOnce();
  expect(state.runtime.listenerCount('STAGE_SIZE_CHANGED')).toBe(0);
  expect(state.runtime.ccwAPI).toEqual({});
  expect(state.stage.addOverlay()).toBeNull(); expect(state.stage.getCanvas()).toBeNull(); expect(state.stage.getContainer()).toBeNull();
  expect(state.stage.removeOverlay(scaled)).toBe(false);
});

it('uses the real stage surface and keeps extensions below original monitors in the nested compatibility layout', () => {
  const state = fixture(), canvasHost = new Element(), monitors = new Element();
  state.container.appendChild(canvasHost); state.container.appendChild(monitors);
  canvasHost.appendChild(state.canvas); monitors.appendChild(state.ui);
  state.canvas.closest = selector => selector === '[data-bp-stage-surface]' ? state.container : null;
  state.ui.closest = selector => selector === '[data-bp-stage-monitors]' ? monitors : null;
  const overlay = state.stage.addOverlay({scale: true, interactive: true});
  expect(state.stage.getCanvas()).toBe(state.canvas); expect(state.stage.getContainer()).toBe(state.container);
  const root = state.container.children[1];
  expect(state.container.children).toEqual([canvasHost, root, monitors]);
  expect(overlay.parentElement).toBe(root); expect(root.style.zIndex).toBe('2');
  expect(overlay.style).toMatchObject({width: '480px', transform: 'scale(2)', pointerEvents: 'auto'});
  state.local.dispose();
  expect(state.container.children).toEqual([canvasHost, monitors]);
  expect(state.canvas.parentElement).toBe(canvasHost); expect(state.ui.parentElement).toBe(monitors);
  expect(state.disconnect).toHaveBeenCalledOnce(); expect(state.runtime.listenerCount('STAGE_SIZE_CHANGED')).toBe(0);
});
