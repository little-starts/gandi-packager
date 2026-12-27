import {installWebViewCompat} from '@gandi-packager/core/runtime-helpers';
installWebViewCompat();
import {applyStyle, componentCSS, renderComponent, themeVariables} from './ui-components';
import {applyMenuAppearance} from './host-appearance';
import type {PlayerOptions, Presentation, UINode} from '@gandi-packager/core';
import {alignStageToDevicePixels, stageGeometry, type BridgeCall} from '@gandi-packager/core/runtime-helpers';
import './host.css';
import {createLoadingScreen, loadingScreenFinished} from './loading-screen';
import {validateLoadingBrand, validateLoadingScreen, type LoadingBrand, type LoadingScreenSettings} from '@gandi-packager/core/runtime-helpers';
import {legacyControls} from './legacy-controls';
import {resourceReader, serveResources, type PackagedResource} from './resource-host';
import {createBridgeSession, serveBridgeV2} from './bridge-v2-host';
import {serveStorage} from './storage-host';
import {serveClipboard} from './clipboard';
import {gameFrameURL} from './game-origin';

interface HostConfig {
  version: 1; title: string; width: number; height: number; resizeMode: PlayerOptions['resizeMode'];
  /** False keeps pixel-art stages on whole device pixels in preserve-ratio mode. */
  interpolation?: boolean;
  showPauseButton?: boolean;
  showControls?: boolean;
  closeWhenStopped?: boolean;
  autoplay?: boolean;
  loadingScreen?: LoadingScreenSettings;
  loadingBrand?: LoadingBrand;
  /** Inline guest document for web output and WKWebView. */
  gameDocument?: string;
  /** Desktop targets load the guest document from a separate game origin. */
  gameFile?: string;
  notices: string; presentation: Presentation; desktop: boolean;
  presentationSource?: 'uploaded' | 'default';
  resources?: PackagedResource[];
  storageNamespace: string;
}
interface DesktopBridge {
  appState(): Promise<{visible: boolean; fullscreen: boolean; capabilities: {fullscreen: boolean; close: boolean; orientation: boolean}}>;
  appControl(operation: string, input: unknown): Promise<{status: 'success' | 'unsupported' | 'failed'; code?: string}>;
  onVisibility(callback: (visible: boolean) => void): () => void;
  openExternal?(url: string): Promise<unknown>;
}
declare global {interface Window {blockDesktop?: DesktopBridge}}
const config = JSON.parse(document.getElementById('block-host-config')!.textContent!) as HostConfig;
if (window.gandiHostBridgeV2) Object.defineProperty(window,'gandiHostUI',{value:Object.freeze({renderComponent,componentCSS})});
const root = document.getElementById('player-root')!;
root.dataset.showPause = String(config.showPauseButton !== false);
let appReady: Promise<unknown> = Promise.resolve();
let bridge: ReturnType<typeof createBridgeSession> | undefined;

themeVariables(config.presentation);
document.title = config.title;
const element = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string) => {
  const node = document.createElement(tag); node.className = className;
  if (text) node.textContent = text;
  return node;
};
const stage = element('div', 'host-stage');
const game = element('iframe', 'host-game');
game.title = 'Game';
game.setAttribute('sandbox', 'allow-scripts allow-pointer-lock allow-downloads allow-popups allow-popups-to-escape-sandbox allow-modals');
game.setAttribute('allow', "autoplay; fullscreen 'none'; camera 'none'; microphone 'none'; display-capture 'none'");
game.referrerPolicy = 'no-referrer';
stage.append(game); root.append(stage);

const menuComponent = config.presentation.components.menu;
const legacy = menuComponent?.content ? undefined : legacyControls(action => void act(action));
const menu = legacy?.menu || element('div', 'host-menu');
const toggle = legacy?.toggle || element('button', 'host-toggle', '☰');
toggle.setAttribute('aria-label', 'Game menu'); toggle.setAttribute('aria-expanded', 'false');
const panel = legacy?.panel || element('div', 'host-menu-panel'); panel.hidden = true;
panel.setAttribute('role', 'group'); panel.setAttribute('aria-label', 'Game controls');
const title = element('strong', 'host-title', config.title);
if (!legacy) {panel.append(title); menu.append(toggle, panel);}
root.append(menu);
menu.hidden = config.showControls === false;
const cover = element('div', 'host-cover');
const status = element('div', 'host-status'); status.setAttribute('role', 'status'); cover.append(status); root.append(cover);
let port: MessagePort | undefined;
let closeResources: (() => void) | undefined;
let closeStorage: (() => void) | undefined;
let closeClipboard: (() => void) | undefined;
let bootstrapProgress = 0;
let bootstrapProjectRatio = 0;
let bootstrapRuntimeRatio = 0;
let bootstrapUsed = false;
const projectFilePaths = new Set((config.resources || []).map(r => r.path).filter(p => p === 'project.sb3' || p.startsWith('project/')));
const projectFileDone = new Set<string>();
const hasPackagedExtensions = (config.resources || []).some(
  r => r.path === 'extensions/project/manifest.json' || r.path.endsWith('/extensions/manifest.json')
);
const updateBootstrapProgress = (event: {path: string; loaded: number; total?: number; done: boolean}) => {
  bootstrapUsed = true;
  if (event.path === 'project.sb3') {
    const ratio = event.done ? 1 : (event.total ? Math.min(1, event.loaded / event.total) : 0.5);
    bootstrapProjectRatio = Math.max(bootstrapProjectRatio, ratio);
  } else if (projectFilePaths.has(event.path)) {
    if (event.done) projectFileDone.add(event.path);
    bootstrapProjectRatio = Math.max(bootstrapProjectRatio, projectFileDone.size / Math.max(1, projectFilePaths.size));
  } else if (event.path === 'runtime.js' || event.path.endsWith('/runtime.js')) {
    const ratio = event.done ? 1 : (event.total ? Math.min(1, event.loaded / event.total) : 0.5);
    bootstrapRuntimeRatio = Math.max(bootstrapRuntimeRatio, ratio);
  }
  const combined = hasPackagedExtensions
    ? Math.min(0.28, bootstrapProjectRatio * 0.20 + bootstrapRuntimeRatio * 0.08)
    : Math.min(0.30, bootstrapProjectRatio * 0.22 + bootstrapRuntimeRatio * 0.08);
  if (combined > bootstrapProgress) {
    bootstrapProgress = combined;
    if (state === 'loading' && typeof loadingView !== 'undefined' && loadingView.active()) {
      loadingView.progress(false, bootstrapProgress);
    }
  }
};
const readResource = resourceReader(config.resources || [], location.href, fetch, updateBootstrapProgress);
let state = 'loading';
let playingSince = 0, closeTimer: ReturnType<typeof setTimeout> | undefined;
const closeGraceMs = 1500, minimumPlayMs = 1000;
function cancelCloseWhenStopped() {clearTimeout(closeTimer); closeTimer = undefined;}
function scheduleCloseWhenStopped() {
  cancelCloseWhenStopped();
  closeTimer = setTimeout(() => {
    closeTimer = undefined;
    if (state !== 'playing' || !playingSince || Date.now() - playingSince < minimumPlayMs) return;
    if (config.desktop && window.blockDesktop?.appControl) void window.blockDesktop.appControl('app.close', null).catch(() => {});
    else window.close();
  }, closeGraceMs);
}
const bridgeCapabilities = {fullscreen: typeof root.requestFullscreen === 'function', orientation: false, close: false};
bridge = createBridgeSession({
  provider: window.gandiHostBridgeV2,
  stage: {width: config.width, height: config.height},
  visible: document.visibilityState !== 'hidden',
  capabilities: bridgeCapabilities,
  initialize: () => appReady,
  async invoke(call: BridgeCall) {
    if (call.operation.startsWith('app.') && config.desktop && window.blockDesktop?.appControl) {
      const result = await window.blockDesktop.appControl(call.operation, call.payload ?? null);
      if (call.operation === 'app.fullscreen') refreshFullscreen();
      return result;
    }
    if (call.operation === 'app.fullscreen') {
      try {
        const enabled = (call.payload as {enabled: boolean}).enabled;
        if (enabled && !document.fullscreenElement) await root.requestFullscreen();
        if (!enabled && document.fullscreenElement) await document.exitFullscreen();
        return {status: 'success'};
      } catch {return {status: 'failed', code: 'FULLSCREEN_DENIED'};}
    }
    return {status: 'unsupported', code: 'UNSUPPORTED'};
  }
});
let closeBridge: (() => void) | undefined;
document.addEventListener('visibilitychange', () => {if (!config.desktop || !window.blockDesktop?.onVisibility) bridge?.visibility(!document.hidden);});
const command = (type: string, value?: boolean) => port?.postMessage({type, value});
const setMenu = (open: boolean) => {
  if (open) refreshFullscreen();
  panel.hidden = !open; toggle.setAttribute('aria-expanded', String(open));
  if (legacy) {panel.classList.toggle('show-menu', open); toggle.hidden = open;}
};
toggle.onclick = () => setMenu(panel.hidden);
if (legacy) legacy.close.onclick = () => {setMenu(false); toggle.focus();};
function refreshFullscreen() {
  if (legacy && config.desktop && window.blockDesktop) {
    void window.blockDesktop.appState().then(app => legacy.update(state === 'paused', app.fullscreen), () => {});
  } else legacy?.update(state === 'paused');
}
document.addEventListener('fullscreenchange', refreshFullscreen);
window.addEventListener('resize', refreshFullscreen);
document.addEventListener('pointerdown', event => {if (!menu.contains(event.target as Node)) setMenu(false);});
document.addEventListener('keydown', event => {if (event.key === 'Escape' && !event.defaultPrevented) setMenu(false);});

function layout() {
  const viewport = {width: innerWidth, height: innerHeight};
  let {width, height} = stageGeometry(config, viewport), transform = '';
  if (config.interpolation === false && config.resizeMode === 'preserve-ratio') {
    const aligned = alignStageToDevicePixels(config, {width, height}, viewport, devicePixelRatio);
    ({width, height} = aligned);
    if (aligned.offsetX || aligned.offsetY) transform = `translate(${aligned.offsetX}px, ${aligned.offsetY}px)`;
  }
  stage.style.width = `${width}px`; stage.style.height = `${height}px`; game.style.transform = transform;
}
let pixelRatioQuery: MediaQueryList | undefined;
const watchPixelRatio = () => {
  pixelRatioQuery?.removeEventListener('change', onPixelRatio);
  pixelRatioQuery = matchMedia?.(`(resolution: ${devicePixelRatio}dppx)`);
  pixelRatioQuery?.addEventListener('change', onPixelRatio);
};
function onPixelRatio() {layout(); watchPixelRatio();}
addEventListener('resize', layout); layout(); watchPixelRatio();

function defaultMenu(): UINode {
  return {type: 'column', children: [
    {type: 'button', action: 'start', text: '▶ Start'}, {type: 'button', action: 'pause', text: 'Ⅱ Pause / resume'},
    {type: 'button', action: 'stop', text: '■ Stop'}, {type: 'button', action: 'fullscreen', text: '⛶ Fullscreen'}
  ]};
}
function controls() {
  refreshFullscreen();
  for (const button of panel.querySelectorAll<HTMLButtonElement>('button[data-action]')) {
    const action = button.dataset.action;
    button.disabled = (['start', 'stop'].includes(action!) && !['ready', 'playing', 'paused'].includes(state)) ||
      (action === 'pause' && !['playing', 'paused'].includes(state));
  }
}
async function act(action: string) {
  if (action === 'pause' && config.showPauseButton === false) return;
  if (action === 'fullscreen') {
    if (config.desktop && window.blockDesktop) {
      const app=await window.blockDesktop.appState();
      await window.blockDesktop.appControl('app.fullscreen',{enabled:!app.fullscreen});refreshFullscreen();return;
    }
    try {if (document.fullscreenElement) await document.exitFullscreen(); else await root.requestFullscreen();} catch {}
  } else if (action === 'pause') {
    const paused = state !== 'paused';
    command('pause', paused);
    if (!paused) game.focus();
  } else if (action === 'start') {
    command('start');
    game.focus();
  } else if (action === 'stop') command('stop');
  if (!legacy) setMenu(false);
}
if (!legacy) {
  applyStyle(panel, {...config.presentation.theme, ...menuComponent?.style});
  panel.append(renderComponent(menuComponent?.content || defaultMenu(), action => void act(action)));
}
panel.querySelectorAll('[data-action="licenses"]').forEach(node => node.remove());
applyMenuAppearance(config.presentation, {panel, title, toggle, close: legacy?.close});
let introDone = false;
let pendingDisplay: {state: string; message: string} | undefined;
let initialReady = true;
let gameMounted = false;
const mountGame = () => {
  if (gameMounted) return;
  gameMounted = true;
  if (config.gameFile) {
    // WebKit can report an opaque origin for a registered app protocol.
    const gameURL = gameFrameURL(location.href === 'gandi://localhost/index.html' ? 'gandi://localhost' : location.origin);
    if (gameURL) game.src = gameURL;
    else displayState('error', 'This page must run inside the packaged application.');
  } else {
    game.srcdoc = config.gameDocument!;
  }
};
const loadingSettings = validateLoadingScreen(config.loadingScreen);
const loadingBrand = validateLoadingBrand(config.loadingBrand);
root.dataset.intro = loadingSettings.intro;
const loadingView = createLoadingScreen(loadingSettings, config.title, () => {
  introDone = true;
  if (pendingDisplay) {const pending = pendingDisplay; pendingDisplay = undefined; displayState(pending.state, pending.message);}
}, config.presentation.components.loading, loadingBrand, {
  deferred: true,
  ...(loadingSettings.loadImmediately ? {} : {onLoadStart: mountGame})
});
cover.prepend(loadingView.node);
(() => {
  let triggered = false;
  const trigger = () => {
    if (triggered) return;
    triggered = true;
    requestAnimationFrame(() => requestAnimationFrame(() => {
      setTimeout(() => loadingView.startIntro(), 260);
    }));
  };
  if (config.desktop && window.blockDesktop) {
    let stopVis: (() => void) | undefined;
    const fallback = setTimeout(() => {stopVis?.(); trigger();}, 1500);
    stopVis = window.blockDesktop.onVisibility(visible => {
      if (visible) {clearTimeout(fallback); stopVis?.(); trigger();}
    });
    void window.blockDesktop.appState().then(app => {
      if (app?.visible) {clearTimeout(fallback); stopVis?.(); trigger();}
    }).catch(() => {});
  } else if (document.visibilityState === 'visible') {
    trigger();
  } else {
    const onVis = () => {
      if (document.visibilityState === 'visible') {
        document.removeEventListener('visibilitychange', onVis);
        trigger();
      }
    };
    document.addEventListener('visibilitychange', onVis);
    setTimeout(() => {document.removeEventListener('visibilitychange', onVis); trigger();}, 1000);
  }
})();
let coverExitTimer: ReturnType<typeof setTimeout> | undefined;
const dismissCover = (ease: boolean) => {
  clearTimeout(coverExitTimer);
  coverExitTimer = undefined;
  if (ease && loadingView.active() && !cover.hidden) {
    cover.dataset.exiting = 'true';
    status.replaceChildren();
    coverExitTimer = setTimeout(() => {
      coverExitTimer = undefined;
      delete cover.dataset.exiting;
      cover.hidden = true;
      loadingView.dispose();
      cover.dataset.hasLoading = 'false';
    }, 520);
  } else {
    delete cover.dataset.exiting;
    loadingView.dispose();
    cover.hidden = true;
    cover.dataset.hasLoading = 'false';
  }
};
const createStartButton = () => {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'start-running';
  button.dataset.action = 'start';
  button.textContent = '开始运行';
  button.onclick = () => void act('start');
  return button;
};
function displayState(next: string, message = '', progress?: number) {
  if (next === 'error') {introDone = true; pendingDisplay = undefined;}
  if (!introDone && ['ready', 'playing', 'paused'].includes(next)) {
    loadingView.progress(true);
    loadingView.notifyLoaded();
    pendingDisplay = {state: next, message};
    return;
  }
  const unityEaseOut = loadingSettings.intro === 'unity' && loadingView.active() && (next === 'playing' || (next === 'ready' && initialReady && !!config.autoplay));
  if (loadingScreenFinished(next, false) && !unityEaseOut) loadingView.dispose();
  let mappedProgress: number | undefined;
  if (next === 'loading' && typeof progress === 'number' && Number.isFinite(progress)) {
    const clamped = Math.min(1, Math.max(0, progress));
    if (hasPackagedExtensions) {
      const base = bootstrapUsed ? Math.max(bootstrapProgress, 0.28) : 0;
      if (message.startsWith('Loading extensions')) {
        mappedProgress = 0.72 + clamped * 0.25;
      } else if (message.startsWith('Preloading costumes')) {
        mappedProgress = 0.96 + clamped * 0.03;
      } else {
        mappedProgress = base + clamped * (0.72 - base);
      }
    } else if (bootstrapUsed) {
      mappedProgress = bootstrapProgress + clamped * (0.99 - bootstrapProgress);
    } else {
      mappedProgress = clamped;
    }
  } else if (next === 'loading' && bootstrapProgress > 0) {
    mappedProgress = bootstrapProgress;
  } else {
    mappedProgress = progress;
  }
  loadingView.progress(next === 'ready', mappedProgress);
  if (next === 'ready') loadingView.setReady(true);
  if (next === 'ready' && initialReady) {
    initialReady = false;
    if (config.autoplay) {command('start'); game.focus(); next = 'playing'; if (!unityEaseOut) loadingView.dispose();}
  }
  state = next; root.dataset.state = state; controls();
  if (!['loading', 'ready', 'error'].includes(state)) {
    dismissCover(unityEaseOut);
    return;
  }
  clearTimeout(coverExitTimer);
  coverExitTimer = undefined;
  delete cover.dataset.exiting;
  cover.hidden = false;
  cover.dataset.hasLoading = String(loadingView.active());
  status.replaceChildren();
  const slot = state === 'error' ? 'error' : state === 'ready' ? 'start' : 'loading';
  const component = config.presentation.components[slot];
  const defaultStart = state === 'ready' && !component?.content && !component?.style && !component?.parts?.panel;
  const defaultLoading = state === 'loading' && !component?.content && !component?.style && !component?.parts?.panel;
  cover.removeAttribute('style');
  status.removeAttribute('style');
  applyStyle(cover, component?.parts?.backdrop);
  if (!defaultStart && !defaultLoading) {
    applyStyle(status, {...config.presentation.theme, ...component?.style});
    applyStyle(status, component?.parts?.panel);
  }
  if (state === 'error') {
    if (component?.content) status.append(renderComponent(component.content, () => {}, {message: message || 'Unable to load project.'}));
    const diagnostic = element('div', 'host-error-message', message || 'Unable to load project.');
    applyStyle(diagnostic, component?.parts?.message); status.append(diagnostic);
  } else if (component?.content) {
    status.append(renderComponent(component.content, action => void act(action), {progress: message || 'Loading…'}));
  } else if (state === 'ready') {
    const startButton = createStartButton();
    status.append(startButton);
    requestAnimationFrame(() => {if (state === 'ready') startButton.focus();});
  } else if (!loadingView.active()) {
    status.textContent = message || 'Loading…';
  }
  status.classList.toggle('loading-status', defaultLoading);
  status.classList.toggle('start-status', defaultStart);
  if (state === 'ready' && !status.querySelector('[data-action="start"]')) status.append(createStartButton());
  if (state === 'ready') for (const button of status.querySelectorAll<HTMLElement>('[data-action="start"]')) applyStyle(button, component?.parts?.button);
}
addEventListener('message', event => {
  if (event.source === game.contentWindow && event.data?.type === 'block-clipboard-listening' && event.data.version === 1 && !closeClipboard) {
    const channel = new MessageChannel();
    closeClipboard = serveClipboard(channel.port1, () => navigator.clipboard, () => document.hasFocus());
    game.contentWindow!.postMessage({type: 'block-clipboard-connect', version: 1}, '*', [channel.port2]); return;
  }
  if (event.source === game.contentWindow && event.data?.type === 'block-storage-listening' && event.data.version === 1 && !closeStorage) {
    const channel = new MessageChannel();
    closeStorage = serveStorage(channel.port1, config.storageNamespace, area => area === 'local' ? window.localStorage : window.sessionStorage, () => window.indexedDB);
    game.contentWindow!.postMessage({type: 'block-storage-connect', version: 1}, '*', [channel.port2]); return;
  }
  if (event.source === game.contentWindow && event.data?.type === 'block-bridge-v2-listening' && event.data.version === 2 && !closeBridge) {
    const channel = new MessageChannel(); closeBridge = serveBridgeV2(channel.port1, bridge!);
    game.contentWindow!.postMessage({type: 'block-bridge-v2-connect', version: 2}, '*', [channel.port2]); return;
  }
  if (event.source === game.contentWindow && event.data?.type === 'block-resources-listening' && event.data.version === 1 && !closeResources) {
    const resourceChannel = new MessageChannel(); closeResources = serveResources(resourceChannel.port1, readResource);
    game.contentWindow!.postMessage({type: 'block-resources-connect', version: 1}, '*', [resourceChannel.port2]); return;
  }
  if (event.source === game.contentWindow && event.data?.type === 'block-resources-error' && state === 'loading') {
    displayState('error', typeof event.data.message === 'string' ? event.data.message.slice(0, 300) : 'Unable to read packaged resources.'); return;
  }
  if (event.source !== game.contentWindow || event.data?.type !== 'block-player-listening' || port) return;
  const channel = new MessageChannel(); port = channel.port1;
  port.onmessage = ({data}) => {
    if (data?.type === 'project-stopped') {
      if (config.closeWhenStopped) scheduleCloseWhenStopped();
      return;
    }
    if (data?.type === 'project-running') {cancelCloseWhenStopped(); return;}
    if (data?.type !== 'state' || !['loading', 'ready', 'playing', 'paused', 'error'].includes(data.state)) return;
    if (data.state === 'playing' && playingSince === 0) playingSince = Date.now();
    if (data.state !== 'playing') cancelCloseWhenStopped();
    displayState(data.state, typeof data.message === 'string' ? data.message.slice(0, 500) : '', data.progress);
  };
  port.start();
  game.contentWindow!.postMessage({type: 'block-player-connect', version: 1}, '*', [channel.port2]);
});
addEventListener('pagehide', () => {
  loadingView.dispose(); closeResources?.(); closeStorage?.(); closeClipboard?.();
  closeBridge?.(); bridge?.dispose();
});

if (config.desktop && window.blockDesktop?.appState) {
  appReady = window.blockDesktop.appState().then(value => {
    bridgeCapabilities.fullscreen = value.capabilities.fullscreen;
    bridgeCapabilities.close = value.capabilities.close;
    bridgeCapabilities.orientation = value.capabilities.orientation;
    bridge?.visibility(value.visible);
  }).catch(() => {});
  const stopVisibility = window.blockDesktop.onVisibility(value => bridge?.visibility(value));
  addEventListener('pagehide', stopVisibility, {once: true});
}
displayState('loading');
if (loadingSettings.loadImmediately) mountGame();
