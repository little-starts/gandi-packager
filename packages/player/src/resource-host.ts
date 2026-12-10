import {sha256} from '@noble/hashes/sha256';
import type {PackagedResource} from '@gandi-packager/core';
export type {PackagedResource} from '@gandi-packager/core';

export interface ResourceReadProgress {
  path: string;
  loaded: number;
  total?: number;
  done: boolean;
}

/** This reader serves packaged bytes only; it is not an authenticated network proxy. */
export function resourceReader(
  records: PackagedResource[],
  base: string,
  request: typeof fetch = fetch,
  onProgress?: (event: ResourceReadProgress) => void
) {
  const entries = new Map(records.map(record => [record.path,record]));
  if (entries.size !== records.length) throw new Error('Duplicate packaged resource.');
  const cache = new Map<string,Promise<ArrayBuffer>>();
  return async (path: string) => {
    const record = entries.get(path);
    if (!record) throw new Error('Resource is not packaged.');
    let pending = cache.get(path);
    if (!pending) {
      pending = (async () => {
        let bytes: Uint8Array;
        if (typeof record.data === 'string') bytes = Uint8Array.from(atob(record.data),char=>char.charCodeAt(0));
        else {
          if (!record.url) throw new Error('Resource location is missing.');
          const root = new URL('.',base), url = new URL(record.url,root);
          if (url.protocol !== root.protocol || url.host !== root.host || !url.pathname.startsWith(root.pathname) || url.search || url.hash || url.username || url.password) throw new Error('Resource is outside the package.');
          const response = await request(url.href,{credentials:'omit',redirect:'error',referrerPolicy:'no-referrer'});
          if (!response.ok) throw new Error(`Resource download failed: ${response.status}`);
          const total = Number(response.headers?.get?.('content-length') || 0);
          if (onProgress && response.body?.getReader && total > 0) {
            const reader = response.body.getReader();
            let direct: Uint8Array | null = new Uint8Array(total);
            let chunks: Uint8Array[] | null = null;
            let loaded = 0, lastReported = 0;
            const step = Math.max(65536, Math.floor(total / 25));
            for (;;) {
              const {done, value} = await reader.read();
              if (done) break;
              if (value && value.byteLength) {
                if (direct && loaded + value.byteLength <= total) {
                  direct.set(value, loaded);
                } else {
                  if (direct) {
                    chunks = loaded > 0 ? [direct.subarray(0, loaded)] : [];
                    direct = null;
                  }
                  chunks!.push(value);
                }
                loaded += value.byteLength;
                if (loaded - lastReported >= step || loaded >= total) {
                  lastReported = loaded;
                  onProgress({path, loaded, total, done: false});
                }
              }
            }
            if (direct && loaded === total) {
              bytes = direct;
            } else {
              bytes = new Uint8Array(loaded);
              if (direct) {
                bytes.set(direct.subarray(0, loaded), 0);
              } else {
                let offset = 0;
                for (const chunk of chunks!) {bytes.set(chunk, offset); offset += chunk.byteLength;}
              }
            }
          } else {
            bytes = new Uint8Array(await response.arrayBuffer());
          }
        }
        const digest = globalThis.crypto?.subtle ? new Uint8Array(await crypto.subtle.digest('SHA-256', bytes.buffer as ArrayBuffer)) : sha256(bytes);
        const hash = [...digest].map(value=>value.toString(16).padStart(2,'0')).join('');
        if (hash !== record.sha256) throw new Error('Packaged resource checksum mismatch.');
        onProgress?.({path, loaded: bytes.byteLength, total: bytes.byteLength, done: true});
        return bytes.buffer as ArrayBuffer;
      })();
      if (path === 'project.sb3') {
        return {bytes: await pending, mediaType: record.mediaType, sha256: record.sha256};
      }
      cache.set(path,pending);
      void pending.catch(()=>cache.delete(path));
    }
    return {bytes:(await pending).slice(0),mediaType:record.mediaType,sha256:record.sha256};
  };
}

export function serveResources(port: MessagePort, read: (path: string) => Promise<{bytes: ArrayBuffer; mediaType: string; sha256?: string}>) {
  let active=0, closed=false;
  const pending=new Set<number>();
  port.onmessage=({data})=>{
    if (closed || data?.type!=='read' || !Number.isSafeInteger(data.id) || data.id<1 || typeof data.path!=='string' || data.path.length>2048 || pending.has(data.id)) return;
    if (active>=64) {port.postMessage({type:'resource',id:data.id,error:'Too many resource requests.'});return;}
    active++;pending.add(data.id);
    void read(data.path).then(({bytes,mediaType,sha256})=>{
      if (!closed) port.postMessage({type:'resource',id:data.id,bytes,mediaType,...(sha256?{sha256}:{})},[bytes]);
    },error=>{if (!closed) port.postMessage({type:'resource',id:data.id,error:String(error.message || 'Resource unavailable.').slice(0,200)});})
      .finally(()=>{active--;pending.delete(data.id);});
  };
  port.start();
  return ()=>{closed=true;port.close();};
}
