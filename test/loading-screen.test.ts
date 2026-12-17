import {afterEach, expect, it, vi} from 'vitest';
import {readFileSync} from 'node:fs';
import {createLegacyAPI, createPackager, defaultLoadingScreen, defaultPlayerOptions, maximumLoadingCoverBytes, parsePackagerSettings, serializePackagerSettings, sha256, validateLoadingBrand, validateLoadingScreen, type RuntimeBundle} from '../packages/core/src';
import {createLoadingScreen, loadingCoverDocument, loadingScreenFinished, nextLoadingTip} from '../packages/player/src/loading-screen';
import {waitForPlayerFrame} from '../packages/player/src/frame-ready';

const image = 'data:image/png;base64,' + readFileSync(new URL('./fixtures/application-icon.png', import.meta.url)).toString('base64');
const html = {type: 'html' as const, content: '<style>body{background:#334455}</style><input autofocus><script>parent.postMessage({type:"block-player-listening"},"*")</script>'};
const custom = () => ({...defaultLoadingScreen, tips: [' One ', '', 'Two'], tipMode: 'random' as const, intro: 'unity' as const, showProgress: false, placeholders: [image, html]});
afterEach(() => {vi.useRealTimers(); vi.unstubAllGlobals();});

it('round-trips all loading settings and cover bytes through modern and sparse legacy settings without modifying caller data', () => {
  const value = custom(), before = structuredClone(value);
  const modern = parsePackagerSettings(serializePackagerSettings({player: defaultPlayerOptions, target: 'html', desktop: {version: '1.0.0', windowMode: 'window', windowControls: 'default', escapeBehavior: 'nothing'}, loadingScreen: value}));
  const legacy = parsePackagerSettings(JSON.stringify({loadingScreen: value, bakeAudio: false, bakeExtensions: false}));
  expect(legacy.loadingScreen).toEqual(modern.loadingScreen); expect(modern.loadingScreen).toEqual({...value, tips: ['One', 'Two']}); expect(value).toEqual(before);
  expect(validateLoadingScreen({showProgress: false})).toEqual({...defaultLoadingScreen, showProgress: false});
});

it.each([null, [], 'html', {tips: 'one'}, {tips: Array(65).fill('x')}, {tips: ['x'.repeat(2049)]}, {intro: 'script'}, {tipMode: 'unknown'}, {showProgress: 1}, {loadImmediately: 1}, {extra: true},
  {placeholders: ['https://example.invalid/cover.png']}, {placeholders: ['data:text/html;base64,PHNjcmlwdD4=']}, {placeholders: ['data:image/png;base64,YQ==" onload="alert(1)']},
  {placeholders: ['data:image/png;base64,YR==']}, {placeholders: Array(17).fill(image)}, {placeholders: [{...html, url: 'https://example.invalid'}]},
  {placeholders: [{...html, content: 'x'.repeat(maximumLoadingCoverBytes + 1)}]}, {placeholders: [{...html, content: '汉'.repeat(maximumLoadingCoverBytes / 2)}]}])('rejects malformed or oversized loading input %#', value => {
  expect(() => validateLoadingScreen(value)).toThrowError(expect.objectContaining({code: 'INVALID_LOADING_SCREEN'}));
});

it('limits aggregate cover bytes and copies nested records', () => {
  const content = 'x'.repeat(maximumLoadingCoverBytes / 2 + 1);
  expect(() => validateLoadingScreen({placeholders: [{type: 'html', content}, {type: 'html', content}]})).toThrow();
  const value = custom(), result = validateLoadingScreen(value); (result.placeholders[1] as typeof html).content = 'changed'; result.tips.push('changed');
  expect(value.placeholders[1]).toEqual(html); expect(value.tips).toHaveLength(3);
});

it.each(['html', 'zip', 'zip-one-asset'])('passes independently validated loading options through the actual old API and modern %s serializer', async target => {
  const data = new TextEncoder().encode('globalThis.authoredLoadingRuntime=true;');
  const runtime: RuntimeBundle = {manifest: {schemaVersion: 1, id: 'gandi3', version: 'fixture', entry: 'runtime.js', files: [{path: 'runtime.js', sha256: await sha256(data)}], capabilities: ['execution-options', 'packaged-runtime'], distribution: 'verified', notices: 'Authored fixture'}, files: [{path: 'runtime.js', data}]};
  const configuration = {runtimes: [{id: 'gandi3', load: async () => runtime}]};
  const input = new TextEncoder().encode(JSON.stringify({targets: [{isStage: true, name: 'Stage', costumes: [], sounds: [], blocks: {}, variables: {}}]}));
  const legacy = createLegacyAPI(configuration), packager = new legacy.Packager(); packager.project = await legacy.loadProject(input);
  Object.assign(packager.options, {target, bakeAudio: false, loadingScreen: custom()});
  const output = await packager.package();
  const {unzipSync} = await import('fflate');
  const bytes = target === 'html' ? output.data : unzipSync(output.data)['index.html'];
  const source = new TextDecoder().decode(bytes), config = JSON.parse(source.match(/<script id="block-host-config" type="application\/json">(.*?)<\/script>/s)![1]);
  expect(config.loadingScreen).toEqual(validateLoadingScreen(custom()));
  expect(source).not.toContain(html.content); expect(config.gameDocument).not.toContain(html.content);
  const api = createPackager(configuration), loaded = await api.inspect(input);
  const prepared = await api.prepare(loaded, {loadingScreen: custom()}); expect(prepared.loadingScreen).toEqual(config.loadingScreen);
});

it('cycles tips without repeating a random entry immediately and keeps a chosen fixed entry', () => {
  expect(nextLoadingTip(2, 3, 'cycle')).toBe(0);
  for (const random of [0, .4, .9999]) for (let index = 0; index < 3; index++) expect(nextLoadingTip(index, 3, 'random', () => random)).not.toBe(index);
  expect(nextLoadingTip(2, 3, 'random-fixed')).toBe(2); expect(nextLoadingTip(0, 0, 'random')).toBe(0); expect(nextLoadingTip(0, 1, 'random')).toBe(0);
});

class Node {
  tag: string; children: Node[] = []; attributes: Record<string, string> = {}; dataset: Record<string, string> = {};
  style: Record<string, string> = {};
  className = ''; textContent = ''; hidden = false; inert = false; tabIndex = 0; srcdoc = ''; value?: number; removed = false;
  constructor(tag: string) {this.tag = tag;}
  append(...children: Node[]) {this.children.push(...children);}
  replaceChildren(...children: Node[]) {this.children = children;}
  setAttribute(key: string, value: string) {this.attributes[key] = value;}
  removeAttribute(key: string) {delete this.attributes[key]; if (key === 'value') this.value = undefined;}
  remove() {this.removed = true;}
}
it.each(['classic', 'unity'] as const)('owns the %s intro, two-second rotation, indeterminate/actual progress, isolation attributes and timer teardown', async intro => {
  vi.useFakeTimers(); vi.stubGlobal('document', {createElement: (tag: string) => new Node(tag)});
  const complete = vi.fn(), view = createLoadingScreen({...custom(), intro, tipMode: 'cycle', tips: ['One', 'Two']}, '<Project>', complete);
  const node = view.node as unknown as Node, [background, opening, footer] = node.children, [tip, progress] = footer.children;
  expect(opening.children[1].textContent).toBe('<Project>'); expect(tip.textContent).toBe('One'); expect(background.children).toHaveLength(0);
  view.progress(false, .7); expect(progress.value).toBe(.7); expect(progress.hidden).toBe(true); view.progress(false, NaN); expect(progress.value).toBeUndefined();
  await vi.advanceTimersByTimeAsync(intro === 'classic' ? 1200 : 1600); expect(complete).toHaveBeenCalledOnce();
  expect(node.dataset.introComplete).toBe('true'); expect(node.dataset.coverIndex).toBe('0');
  const frame = background.children[0]; expect(frame.attributes.sandbox).toBe('allow-scripts'); expect(frame.inert).toBe(true); expect(frame.tabIndex).toBe(-1);
  expect(frame.srcdoc).toContain("connect-src 'none'"); expect(frame.srcdoc).toContain(image);
  await vi.advanceTimersByTimeAsync(intro === 'classic' ? 800 : 400); expect(tip.textContent).toBe('Two'); expect(node.dataset.coverIndex).toBe('0');
  await vi.advanceTimersByTimeAsync(intro === 'classic' ? 1200 : 1600); expect(background.children[0].srcdoc).toContain(html.content);
  view.progress(true); expect(progress.value).toBe(1); view.dispose(); expect(node.removed).toBe(true); expect(background.children).toHaveLength(0);
  await vi.advanceTimersByTimeAsync(6000); expect(complete).toHaveBeenCalledOnce(); expect(vi.getTimerCount()).toBe(0);
});

it('disposes before intro completion without revealing or leaving cover frames/timers behind', async () => {
  vi.useFakeTimers(); vi.stubGlobal('document', {createElement: (tag: string) => new Node(tag)}); const callback = vi.fn();
  const view = createLoadingScreen(validateLoadingScreen(custom()), 'Title', callback); view.dispose(); view.dispose();
  await vi.advanceTimersByTimeAsync(8000); expect(callback).not.toHaveBeenCalled(); expect(vi.getTimerCount()).toBe(0);
  expect(loadingCoverDocument(html).indexOf('Content-Security-Policy')).toBeLessThan(loadingCoverDocument(html).indexOf('<input'));
});

it('retains ready covers through a native dialog pause and cancellation, but tears down on errors or actual gameplay', async () => {
  vi.useFakeTimers(); vi.stubGlobal('document', {createElement: (tag: string) => new Node(tag)});
  const view = createLoadingScreen(validateLoadingScreen(custom()), 'Title', vi.fn()), node = view.node as unknown as Node;
  await vi.advanceTimersByTimeAsync(1600);
  for (const [state, locked] of [['ready', false], ['paused', true], ['ready', false]] as const) {
    if (loadingScreenFinished(state, locked)) view.dispose();
    expect(node.removed).toBe(false); expect(node.children[0].children).toHaveLength(1);
  }
  expect(loadingScreenFinished('error', true)).toBe(true); expect(loadingScreenFinished('paused', false)).toBe(true);
  if (loadingScreenFinished('playing', false)) view.dispose(); expect(node.removed).toBe(true); expect(vi.getTimerCount()).toBe(0);
});

it('waits for drawing and falls back on elapsed time when background frames are suspended', async () => {
  vi.useFakeTimers(); const frames = new Map<number, FrameRequestCallback>(); let next = 0;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {frames.set(++next, callback); return next;});
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
  const ready = vi.fn(), first = waitForPlayerFrame().then(ready); expect(ready).not.toHaveBeenCalled();
  frames.get(1)!(0); await Promise.resolve(); expect(ready).not.toHaveBeenCalled(); frames.get(2)!(16); await first; expect(ready).toHaveBeenCalledOnce();
  const fallback = vi.fn(), second = waitForPlayerFrame().then(fallback);
  await vi.advanceTimersByTimeAsync(249); expect(fallback).not.toHaveBeenCalled(); await vi.advanceTimersByTimeAsync(1); await second; expect(fallback).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0); expect(frames.has(3)).toBe(false);
});

it('validates optional loading brand config and renders branded classic/unity intros with ready teardown', async () => {
  const brand = validateLoadingBrand({
    logo: image, logoText: image, unityLogo: image,
    linkLabel: 'example.org', linkUrl: 'https://example.org',
    poweredBy: 'POWERED BY', name: 'Studio'
  });
  expect(brand).toEqual({
    logo: image, logoText: image, unityLogo: image,
    linkLabel: 'example.org', linkUrl: 'https://example.org',
    poweredBy: 'POWERED BY', name: 'Studio'
  });
  for (const bad of [{linkUrl: 'javascript:alert(1)'}, {logo: 'https://example.org/a.png'}, {extra: 'x'}]) {
    expect(() => validateLoadingBrand(bad)).toThrowError(expect.objectContaining({code: 'INVALID_LOADING_SCREEN'}));
  }
  vi.useFakeTimers(); vi.stubGlobal('document', {createElement: (tag: string) => new Node(tag)});
  const classic = createLoadingScreen({...custom(), intro: 'classic', showProgress: true}, 'Title', vi.fn(), undefined, brand);
  const cNode = classic.node as unknown as Node;
  const barFill = cNode.children[2].children[3].children[0];
  expect(cNode.dataset.introMode).toBe('1');
  expect(barFill.style.width).toBe('0%');
  classic.progress(false);
  expect(cNode.children[2].children[2].textContent).toBe('0%');
  expect(barFill.style.width).toBe('0%');
  classic.progress(false, 0.5);
  expect(cNode.children[2].children[2].textContent).toBe('50%');
  expect(barFill.style.width).toBe('50%');
  classic.progress(false, 0.01);
  expect(cNode.children[2].children[2].textContent).toBe('50%');
  expect(barFill.style.width).toBe('50%');
  await vi.advanceTimersByTimeAsync(1200);
  expect(cNode.dataset.introMode).toBe('2');
  expect(cNode.dataset.coverVisible).toBe('true');
  classic.setReady(true);
  expect(cNode.dataset.projectReady).toBe('true');
  expect(cNode.children[2].dataset.complete).toBe('true');
  classic.dispose();
  expect(vi.getTimerCount()).toBe(0);

  const unityNoCover = createLoadingScreen({...defaultLoadingScreen, intro: 'unity', placeholders: []}, 'Title', vi.fn(), undefined, brand);
  const uNode = unityNoCover.node as unknown as Node;
  await vi.advanceTimersByTimeAsync(1600);
  expect(uNode.dataset.unityPhase).toBeUndefined();
  unityNoCover.setReady(true);
  expect(uNode.dataset.unityPhase).toBe('out');
  unityNoCover.dispose();
  expect(vi.getTimerCount()).toBe(0);

  // Deferred mode: stays paused until startIntro(), and Unity plays 800ms reverse exit after loading completes.
  const unityComplete = vi.fn();
  const deferredUnity = createLoadingScreen({...defaultLoadingScreen, intro: 'unity', placeholders: []}, 'Title', unityComplete, undefined, brand, {deferred: true});
  const duNode = deferredUnity.node as unknown as Node;
  expect(duNode.dataset.introStarted).toBe('false');
  await vi.advanceTimersByTimeAsync(5000);
  expect(unityComplete).not.toHaveBeenCalled();
  deferredUnity.startIntro();
  expect(duNode.dataset.introStarted).toBe('true');
  deferredUnity.notifyLoaded();
  await vi.advanceTimersByTimeAsync(1599);
  expect(duNode.dataset.unityPhase).toBeUndefined();
  await vi.advanceTimersByTimeAsync(1);
  expect(duNode.dataset.unityPhase).toBe('out');
  expect(unityComplete).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(799);
  expect(unityComplete).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(unityComplete).toHaveBeenCalledOnce();
  deferredUnity.dispose();

  // loadImmediately: true triggers onLoadStart right away without waiting for startIntro().
  const immediateLoad = vi.fn();
  const immediateView = createLoadingScreen({...defaultLoadingScreen, intro: 'unity', loadImmediately: true, placeholders: [image]}, 'Title', vi.fn(), undefined, brand, {deferred: true, onLoadStart: immediateLoad});
  expect(immediateLoad).toHaveBeenCalledOnce();
  expect((immediateView.node as unknown as Node).dataset.loadImmediately).toBe('true');
  immediateView.dispose();

  // loadImmediately: false defers onLoadStart until intro completes (Unity with cover: 1600ms + 800ms exit).
  const deferredCoverLoad = vi.fn();
  const deferredCoverView = createLoadingScreen({...defaultLoadingScreen, intro: 'unity', loadImmediately: false, placeholders: [image]}, 'Title', vi.fn(), undefined, brand, {deferred: true, onLoadStart: deferredCoverLoad});
  expect(deferredCoverLoad).not.toHaveBeenCalled();
  deferredCoverView.startIntro();
  await vi.advanceTimersByTimeAsync(2399);
  expect(deferredCoverLoad).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(deferredCoverLoad).toHaveBeenCalledOnce();
  deferredCoverView.dispose();

  // loadImmediately: false in Unity without cover starts loading at 1600ms hold, then plays 800ms exit once loaded.
  const noCoverLoad = vi.fn(), noCoverDone = vi.fn();
  const noCoverView = createLoadingScreen({...defaultLoadingScreen, intro: 'unity', loadImmediately: false, placeholders: []}, 'Title', noCoverDone, undefined, brand, {deferred: true, onLoadStart: noCoverLoad});
  noCoverView.startIntro();
  await vi.advanceTimersByTimeAsync(1599);
  expect(noCoverLoad).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(noCoverLoad).toHaveBeenCalledOnce();
  expect(noCoverDone).not.toHaveBeenCalled();
  noCoverView.notifyLoaded();
  await vi.advanceTimersByTimeAsync(800);
  expect(noCoverDone).toHaveBeenCalledOnce();
  noCoverView.dispose();
  expect(vi.getTimerCount()).toBe(0);
});

it('skips the intro when set to none: loading starts and covers rotate at once, with no splash or timers left', async () => {
  vi.useFakeTimers(); vi.stubGlobal('document', {createElement: (tag: string) => new Node(tag)});
  expect(validateLoadingScreen({intro: 'none'}).intro).toBe('none');
  const complete = vi.fn(), onLoadStart = vi.fn();
  const view = createLoadingScreen({...custom(), intro: 'none', tipMode: 'cycle', tips: ['One', 'Two']}, 'Title', complete, undefined, undefined, {deferred: true, onLoadStart});
  const node = view.node as unknown as Node, [background] = node.children;
  // Deferred hosts wait for startIntro(); with no intro nothing waits.
  expect(node.className).toContain('intro-none'); expect(node.dataset.introStarted).toBe('true'); expect(node.dataset.introMode).toBe('2');
  expect(onLoadStart).toHaveBeenCalledOnce(); expect(background.children[0].srcdoc).toContain(image);
  expect(node.children.some(child => child.className === 'loading-orbiter')).toBe(false);
  await Promise.resolve(); expect(complete).toHaveBeenCalledOnce();
  view.startIntro(); await vi.advanceTimersByTimeAsync(3000); expect(complete).toHaveBeenCalledOnce(); expect(onLoadStart).toHaveBeenCalledOnce();
  view.dispose(); expect(vi.getTimerCount()).toBe(0);
});

it('lets a host require an intro, rejecting none from every entry point', async () => {
  const data = new TextEncoder().encode('globalThis.authoredLoadingRuntime=true;');
  const runtime: RuntimeBundle = {manifest: {schemaVersion: 1, id: 'gandi3', version: 'fixture', entry: 'runtime.js', files: [{path: 'runtime.js', sha256: await sha256(data)}], capabilities: [], distribution: 'verified', notices: 'Authored fixture'}, files: [{path: 'runtime.js', data}]};
  const input = new TextEncoder().encode(JSON.stringify({targets: [{isStage: true, name: 'Stage', costumes: [], sounds: [], blocks: {}, variables: {}}]}));
  const runtimes = [{id: 'gandi3', load: async () => runtime}];
  const open = createPackager({runtimes}), strict = createPackager({runtimes, requireIntro: true});
  expect((await open.prepare(await open.inspect(input), {loadingScreen: {...defaultLoadingScreen, intro: 'none'}})).loadingScreen!.intro).toBe('none');
  await expect(strict.prepare(await strict.inspect(input), {loadingScreen: {...defaultLoadingScreen, intro: 'none'}})).rejects.toMatchObject({code: 'INTRO_REQUIRED'});
  expect((await strict.prepare(await strict.inspect(input), {loadingScreen: {...defaultLoadingScreen, intro: 'unity'}})).loadingScreen!.intro).toBe('unity');
  expect((await strict.prepare(await strict.inspect(input))).loadingScreen!.intro).toBe('classic');
  const legacy = createLegacyAPI({runtimes, requireIntro: true}), packager = new legacy.Packager(); packager.project = await legacy.loadProject(input);
  Object.assign(packager.options, {target: 'html', loadingScreen: {...defaultLoadingScreen, intro: 'none'}});
  await expect(packager.package()).rejects.toMatchObject({code: 'INTRO_REQUIRED'});
});
