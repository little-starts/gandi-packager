import {installWebViewCompat} from '@gandi-packager/core/runtime-helpers';
installWebViewCompat();
import {useEffect, useRef, useState} from 'react';
import {createRoot} from 'react-dom/client';
import './player.css';
import {guestBridge} from './guest-bridge';
import {themeVariables} from './ui-components';
import {VirtualControls, type VirtualControlsState} from './VirtualControls';
import {ControlInput} from './control-input';
import {trackPointerGestures} from './pointer-gestures';
import {bindMouseWheel} from './mouse-wheel';
import {waitForPlayerFrame} from './frame-ready';
import {StageSurface, stageSurfaceClasses} from './StageSurface';
import type {Presentation, PlayerOptions, VirtualControlsSettings, CompiledProgramReceipt} from '@gandi-packager/core';
export type {VirtualControlsState} from './VirtualControls';
export type {GandiBridgeV2,BridgeCall,BridgeEvent,BridgeResult,BridgeSnapshot} from '@gandi-packager/core/runtime-helpers';

export interface PlayerConfiguration {
  preloadCostumes?: boolean;
  virtualControls?: VirtualControlsSettings;
  embedded?: boolean;
  presentation?: Presentation;
  schemaVersion: 1;
  compiledProgram?: CompiledProgramReceipt;
  runtime: {id: string; version: string; compiledRelease?: {abi: string; vmRevision: string}};
  player: PlayerOptions;
  project: {url?: string; encoding?: string; data?: string};
  notices: string;
}
export interface PlayerSession {
  observeProjectStop?(receive: () => void): () => void;
  /** Threads started again (after a stop); cancels a pending close-when-stopped. */
  observeProjectRun?(receive: () => void): () => void;
  observeVirtualControls?(receive: (state: VirtualControlsState) => void): () => void;
  load(bytes: Uint8Array, progress?: (message: string, progress?: number) => void): Promise<void>;
  /** Available only to a trusted compiler session with its scheduler disabled. */
  compileProject?(): import('@gandi-packager/core').CompiledProjectData;
  start(): void;
  stop(): void;
  pause(paused: boolean): void;
  input(device: string, data: Record<string, unknown>): void;
  resize(width: number, height: number): void;
  dispose(): void;
}
export interface RuntimeDriver {
  id: string;
  create(canvas: HTMLCanvasElement, overlays: HTMLElement, configuration: PlayerConfiguration): PlayerSession;
}

async function projectBytes(configuration: PlayerConfiguration): Promise<Uint8Array> {
  const direct = (globalThis as {__blockProjectBytes?: Promise<Uint8Array>}).__blockProjectBytes;
  if (direct) {
    delete (globalThis as {__blockProjectBytes?: Promise<Uint8Array>}).__blockProjectBytes;
    return await direct;
  }
  if (configuration.project.encoding === 'base64' && configuration.project.data) {
    return Uint8Array.from(atob(configuration.project.data), char => char.charCodeAt(0));
  }
  if (!configuration.project.url) throw new Error('Project payload is missing.');
  const response = await fetch(configuration.project.url);
  if (!response.ok) throw new Error(`Project download failed: ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
}

function Player({driver, config}: {driver: RuntimeDriver; config: PlayerConfiguration}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const overlays = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const session = useRef<PlayerSession | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'playing' | 'paused' | 'error'>('loading');
  const [error, setError] = useState('');
  const [licenses, setLicenses] = useState(false);
  const [progress, setProgress] = useState('Reading project…');
  const [loadProgress, setLoadProgress] = useState<number>();
  const [virtualControls, setVirtualControls] = useState<VirtualControlsState>({controls: [], visible: false});
  const [inputEpoch, setInputEpoch] = useState(0);
  const [input] = useState(() => new ControlInput((device, data) => session.current?.input(device, data)));
  useEffect(() => {
    let disposed = false;
    let active: PlayerSession;
    try { active = driver.create(canvas.current!, overlays.current!, config); }
    catch (cause) {
      const message = String((cause as Error).message);
      setError(message); setState('error');
      const failure = config.embedded ? guestBridge(() => {}) : undefined;
      failure?.state('error', message);
      return () => failure?.dispose();
    }
    session.current = active;
    const clearWheel = bindMouseWheel(canvas.current!, (device, data) => active.input(device, data));
    const gestures = trackPointerGestures(document);
    const clearControls = active.observeVirtualControls?.(value => {
      input.releasePointers();
      setVirtualControls(value);
      if (value.error) {setError(value.error); setState('error');}
    });
    const bridge = config.embedded ? guestBridge((type, value) => {
      if (type === 'release-input') blur();
      else if (type === 'pause') {if(value)blur(); active.pause(!!value); setState(value ? 'paused' : 'playing'); if(!value) canvas.current?.focus({preventScroll: true});}
      else if (type === 'start') {active.pause(false); active.start(); setState('playing'); canvas.current?.focus({preventScroll: true});}
      else if (type === 'stop') {blur(); active.stop(); setState('ready');}
    }) : undefined;
    hostBridge.current = bridge;
    const clearProjectStop=active.observeProjectStop?.(()=>{
      if(config.embedded)bridge?.stopped();
      else if(config.player.closeWhenStopped)window.close();
    });
    const clearProjectRun=active.observeProjectRun?.(()=>{if(config.embedded)bridge?.running();});
    const observer = new ResizeObserver(() => {
      const rect = canvas.current!.getBoundingClientRect(); active.resize(rect.width, rect.height);
    });
    observer.observe(canvas.current!);
    projectBytes(config).then(bytes => {
      if (disposed) return;
      setProgress('Loading assets and scripts…');
      return active.load(bytes, (message, value) => {if (!disposed) {setProgress(message); setLoadProgress(value);}});
    }).then(async () => {
      if (disposed) return;
      await waitForPlayerFrame();
      if (disposed) return;
      setState(config.player.autoplay && !config.embedded ? 'playing' : 'ready');
      if (config.player.autoplay && !config.embedded) active.start();
      window.dispatchEvent(new CustomEvent('block-player-ready', {detail: {runtime: config.runtime}}));
    }).catch(cause => { if (!disposed) { setError(String(cause?.message || cause)); setState('error'); } });
    const key = (event: KeyboardEvent, down: boolean) => {
      if (down && (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement || (event.target instanceof HTMLElement && event.target.isContentEditable))) return;
      if ([' ', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) event.preventDefault();
      input.key(`keyboard:${event.code || event.key}`, event.key, down, event.keyCode);
    };
    const down = (event: KeyboardEvent) => key(event, true);
    const up = (event: KeyboardEvent) => key(event, false);
    const blur = () => {gestures.cancel(); input.releaseAll(); setInputEpoch(value => value + 1);};
    const visibility = () => {if (document.hidden) blur();};
    window.addEventListener('keydown', down); window.addEventListener('keyup', up); window.addEventListener('blur', blur);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      disposed = true; clearWheel(); gestures.dispose(); input.releaseAll(); clearControls?.(); clearProjectStop?.(); clearProjectRun?.(); observer.disconnect(); active.dispose(); session.current = null;
      bridge?.dispose(); hostBridge.current = undefined;
      window.removeEventListener('keydown', down); window.removeEventListener('keyup', up); window.removeEventListener('blur', blur);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [driver, config, input]);
  const hostBridge = useRef<ReturnType<typeof guestBridge> | undefined>(undefined);
  useEffect(() => {hostBridge.current?.state(state, state === 'error' ? error : state === 'loading' ? progress : '', state === 'loading' ? loadProgress : undefined);}, [state, error, progress, loadProgress]);
  const mouse = (event: React.PointerEvent, isDown?: boolean) => {
    const rect = canvas.current!.getBoundingClientRect();
    session.current?.input('mouse', {x: event.clientX - rect.left, y: event.clientY - rect.top,
      canvasWidth: rect.width, canvasHeight: rect.height, ...(isDown === undefined ? {} : {isDown})});
    if (isDown) event.currentTarget.setPointerCapture(event.pointerId);
  };
  const play = () => { input.releaseAll(); setInputEpoch(value=>value+1); session.current?.pause(false); session.current?.start(); setState('playing'); canvas.current?.focus({preventScroll: true}); };
  const compatibleStage = config.player.playerStageCompatibility === true;
  return <section className={`bp-player${config.embedded ? ' bp-embedded' : ''}${compatibleStage ? ` ${stageSurfaceClasses.root}` : ''}`}>
    {!config.embedded && <header className="bp-toolbar"><strong>{config.player.title}</strong><div>
      <button onClick={play} disabled={state === 'loading' || state === 'error'} aria-label="Start">▶</button>
      {config.player.showPauseButton !== false && <button onClick={() => { const paused = state !== 'paused'; input.releaseAll(); setInputEpoch(value=>value+1); session.current?.pause(paused); setState(paused ? 'paused' : 'playing'); }} disabled={!['playing', 'paused'].includes(state)} aria-label="Pause">Ⅱ</button>}
      <button onClick={() => { input.releaseAll(); setInputEpoch(value=>value+1); session.current?.stop(); setState('ready'); }} disabled={state === 'loading' || state === 'error'} aria-label="Stop">■</button>
      <button onClick={() => stage.current?.requestFullscreen().catch(cause => setError(String(cause)))} aria-label="Fullscreen">⛶</button>
      <button onClick={() => setLicenses(!licenses)} aria-label="Licenses">ⓘ</button>
    </div></header>}
    <div ref={stage} className={`bp-stage${compatibleStage ? ` bp-stage-compat ${stageSurfaceClasses.outer}` : ''}`}
      data-collapsed={compatibleStage ? 'false' : undefined} dir={compatibleStage ? 'ltr' : undefined}
      style={{aspectRatio: `${config.player.width}/${config.player.height}`}}>
      <StageSurface enabled={compatibleStage} canvas={<canvas className="bp-stage-canvas" ref={canvas} width={config.player.width} height={config.player.height} tabIndex={0}
        onPointerDown={event => mouse(event, true)} onPointerMove={event => mouse(event)} onPointerUp={event => mouse(event, false)}
        onPointerCancel={event => mouse(event, false)} onContextMenu={event => event.preventDefault()} />}
        overlays={<div ref={overlays} className={`bp-overlays${compatibleStage ? ` ${stageSurfaceClasses.monitorList}` : ''}`} />}/>
      <VirtualControls state={virtualControls} settings={config.virtualControls} input={input} epoch={inputEpoch}/>
      {state === 'loading' && <div role="status" className="bp-cover"><span className="bp-spinner" />{progress}</div>}
      {state === 'ready' && !config.embedded && <button className="bp-play" onClick={play} aria-label="Play project">▶</button>}
      {state === 'error' && <div role="alert" className="bp-cover">{error}</div>}
    </div>
    {licenses && <dialog open className="bp-notices"><button onClick={() => setLicenses(false)}>Close</button><pre>{config.notices}</pre></dialog>}
    {error && state !== 'error' && <p role="alert">{error}</p>}
  </section>;
}

export function mountPlayer(driver: RuntimeDriver): void {
  const root = document.getElementById('player-root');
  const configElement = document.getElementById('gandi-packager-config');
  if (!root || !configElement) throw new Error('Player document is incomplete.');
  const config = JSON.parse(configElement.textContent || '{}') as PlayerConfiguration;
  themeVariables(config.presentation);
  if (config.schemaVersion !== 1 || config.runtime.id !== driver.id) throw new Error('Player/runtime mismatch.');
  createRoot(root).render(<Player driver={driver} config={config} />);
}
