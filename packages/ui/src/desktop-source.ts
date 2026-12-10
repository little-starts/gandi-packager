import {PackagerError, checkAbort, sha256, type ElectronDistribution, type TaskContext} from '@gandi-packager/core';

const maximumArchiveSize = 512 * 1024 * 1024;
export const desktopDownloadURL = (distribution: ElectronDistribution) =>
  `https://cdn.npmmirror.com/binaries/electron/${distribution.version}/electron-v${distribution.version}-${distribution.platform}-${distribution.architecture}.zip`;

/** A single verified archive cache per UI instance, never cookies or project data. */
export function createDesktopSource(request: typeof fetch = fetch) {
  let cached: {hash:string; bytes:Uint8Array} | undefined;
  return async (distribution: ElectronDistribution, context: TaskContext, local?: Blob): Promise<Uint8Array> => {
    checkAbort(context.signal);
    if (!local && cached?.hash === distribution.sha256) return cached.bytes;
    let bytes: Uint8Array;
    if (local) {
      if (local.size > maximumArchiveSize) throw new PackagerError('DESKTOP_DOWNLOAD', 'Electron archive exceeds 512 MiB.');
      bytes = new Uint8Array(await local.arrayBuffer());
    } else {
      let response: Response;
      try {response = await request(desktopDownloadURL(distribution), {signal:context.signal, credentials:'omit', mode:'cors'});}
      catch {checkAbort(context.signal); throw new PackagerError('DESKTOP_DOWNLOAD', 'Could not download Electron. Choose the matching official ZIP under Desktop runtime archive.');}
      if (!response.ok) throw new PackagerError('DESKTOP_DOWNLOAD', `Electron download: HTTP ${response.status}`);
      const total = Number(response.headers.get('content-length')) || 0;
      if (total > maximumArchiveSize) {await response.body?.cancel(); throw new PackagerError('DESKTOP_DOWNLOAD', 'Electron archive exceeds 512 MiB.');}
      const reader = response.body?.getReader();
      if (!reader) throw new PackagerError('DESKTOP_DOWNLOAD', 'Electron download has no response body.');
      const abort = () => {void reader.cancel().catch(() => {});};
      context.signal?.addEventListener('abort', abort, {once:true});
      const chunks: Uint8Array[] = []; let received = 0;
      try {
        for (;;) {
          checkAbort(context.signal);
          const {done,value} = await reader.read();
          if (done) break;
          received += value.length;
          if (received > maximumArchiveSize) {await reader.cancel(); throw new PackagerError('DESKTOP_DOWNLOAD', 'Electron archive exceeds 512 MiB.');}
          chunks.push(value);
          context.onProgress?.({phase:'desktop-download', completed:received, total});
        }
      } finally {context.signal?.removeEventListener('abort', abort); reader.releaseLock();}
      checkAbort(context.signal);
      bytes = new Uint8Array(received); let offset = 0;
      for (const chunk of chunks) {bytes.set(chunk, offset); offset += chunk.length;}
    }
    checkAbort(context.signal);
    if (await sha256(bytes) !== distribution.sha256) throw new PackagerError('DESKTOP_INTEGRITY', 'Electron ZIP does not match the selected version and architecture.');
    checkAbort(context.signal);
    cached = {hash:distribution.sha256, bytes};
    return bytes;
  };
}
