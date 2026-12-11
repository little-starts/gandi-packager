import {PackagerError, checkAbort, type NativeBuilder, type NativeBuildRequest, type NativeTargetId} from '@gandi-packager/core';

export interface NativeStatus {target: NativeTargetId; available: boolean; reason?: string}

/**
 * Talks to a local build service (the packager's dev server serves one at /__native-build).
 * The service compiles; this side only sends the prepared site and reads the file back.
 */
export function createNativeBuildClient(endpoint: string) {
  const status = async (signal?: AbortSignal): Promise<NativeStatus[] | null> => {
    try {
      const response = await fetch(endpoint, {signal, credentials: 'omit', cache: 'no-store'});
      if (!response.ok) return null;
      const value = await response.json();
      return Array.isArray(value?.targets) ? value.targets : null;
    } catch {return null;}
  };
  const build: NativeBuilder = async (request: NativeBuildRequest, context) => {
    checkAbort(context.signal);
    const {site, icon, ...meta} = request;
    const header = new TextEncoder().encode(JSON.stringify({...meta, siteBytes: site.length, iconBytes: icon?.data.length || 0, iconType: icon?.mediaType}));
    const length = new Uint8Array(4); new DataView(length.buffer).setUint32(0, header.length);
    const body = new Blob([length, header, site, ...(icon ? [icon.data] : [])]);
    let response: Response;
    try {response = await fetch(endpoint, {method: 'POST', body, signal: context.signal, credentials: 'omit'});}
    catch (cause) {checkAbort(context.signal); throw new PackagerError('NATIVE_BUILD', 'The local build service is not reachable. Start the packager with pnpm dev.');}
    if (!response.ok) {
      const detail = await response.json().catch(() => ({}));
      throw new PackagerError('NATIVE_BUILD', detail?.error || `Native build failed (HTTP ${response.status}).`);
    }
    const filename = decodeURIComponent(response.headers.get('X-Filename') || '');
    let warnings: string[] = [];
    try {warnings = JSON.parse(decodeURIComponent(response.headers.get('X-Warnings') || '[]'));} catch {/* Warnings are informational. */}
    return {filename, data: new Uint8Array(await response.arrayBuffer()), warnings};
  };
  return {status, build};
}
