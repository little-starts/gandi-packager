import {checkAbort, PackagerError} from './errors';
import {base64} from './bytes';
import type {CostumeRasterizer, CostumeRasterResult} from './costume-conversion';
import type {RuntimeBundle} from './types';

/** Only a verified runtime file is executable; project SVG is message data. */
export async function createCostumeRasterizer(runtime: RuntimeBundle, signal?: AbortSignal): Promise<CostumeRasterizer> {
  if (typeof document === 'undefined' || typeof MessageChannel === 'undefined') throw new PackagerError('COSTUME_BROWSER_REQUIRED', 'SVG costume baking requires a browser canvas. Disable costume baking in Node.');
  const path = runtime.manifest.tools?.costumes;
  const tool = runtime.files.find(file => file.path === path);
  if (!path || !tool) throw new PackagerError('RUNTIME_CAPABILITY', 'Update the runtime to use SVG costume baking.');
  checkAbort(signal);
  const frame = document.createElement('iframe'), channel = new MessageChannel();
  // A parent-origin blob can be refused by an opaque frame's storage key.
  // A hash-verified data script has no origin-bound URL to dereference.
  const script = 'data:text/javascript;base64,' + base64(tool.data);
  frame.sandbox.add('allow-scripts'); frame.hidden = true; frame.setAttribute('aria-hidden', 'true');
  frame.srcdoc = `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src data:; img-src blob: data:; font-src data:; style-src 'unsafe-inline'"><script src="${script}"></script>`;
  let closed = false, sequence = 0;
  const tasks = new Map<number, {resolve(value: CostumeRasterResult): void; reject(reason: unknown): void; timer: ReturnType<typeof setTimeout>}>();
  let readyResolve: () => void, readyReject: (error: unknown) => void;
  const ready = new Promise<void>((resolve, reject) => {readyResolve = resolve; readyReject = reject;});
  const stop = (error: unknown = new PackagerError('COSTUME_TOOL', 'Costume tool was closed.')) => {
    if (closed) return; closed = true;
    clearTimeout(readyTimer); readyReject(error);
    for (const task of tasks.values()) {clearTimeout(task.timer); task.reject(error);} tasks.clear();
    signal?.removeEventListener('abort', abort); channel.port1.close(); channel.port2.close(); frame.onload = null; frame.remove(); frame.removeAttribute('srcdoc');
  };
  const abort = () => stop(new DOMException('The operation was aborted.', 'AbortError'));
  const readyTimer = setTimeout(() => stop(new PackagerError('COSTUME_TOOL', 'Costume tool failed to start.')), 15000);
  signal?.addEventListener('abort', abort, {once: true});
  frame.onload = () => frame.contentWindow?.postMessage('block-costume-tool', '*', [channel.port2]);
  channel.port1.onmessage = event => {
    if (event.data?.ready) {clearTimeout(readyTimer); readyResolve(); return;}
    const task = tasks.get(event.data?.id); if (!task) return;
    tasks.delete(event.data.id); clearTimeout(task.timer); task.resolve(event.data.result);
  };
  channel.port1.start(); document.body.append(frame);
  await ready;
  return {
    rasterize(svg, scale, maxDimension = 2048) {
      checkAbort(signal);
      if (closed) return Promise.reject(new PackagerError('COSTUME_TOOL', 'Costume tool is closed.'));
      return new Promise((resolve, reject) => {
        const id = ++sequence;
        const timer = setTimeout(() => stop(new PackagerError('COSTUME_TOOL', 'Costume conversion timed out.')), 15000);
        tasks.set(id, {resolve, reject, timer}); channel.port1.postMessage({id, svg, scale, maxDimension});
      });
    }, dispose: () => stop()
  };
}
