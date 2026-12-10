import {describe, expect, it, vi} from 'vitest';
import {sha256, type ElectronDistribution} from '../packages/core/src';
import {createDesktopSource} from '../packages/ui/src/desktop-source';
import {zipFiles} from '../packages/core/src/archive';

const distribution = async (bytes: Uint8Array): Promise<ElectronDistribution> => ({id:'test-win',platform:'win32',architecture:'x64',version:'22.3.27',url:'https://example.invalid/archive.zip',sha256:await sha256(bytes)});
describe('browser desktop source', () => {
  it('downloads without credentials, reports bytes, and reuses only verified archives', async () => {
    const bytes = new Uint8Array([1,2,3]), pinned = await distribution(bytes);
    const request = vi.fn<typeof fetch>(async () => new Response(bytes, {headers:{'content-length':'3'}}));
    const progress = vi.fn(), load = createDesktopSource(request);
    expect(await load(pinned,{onProgress:progress})).toEqual(bytes);
    expect(request.mock.calls[0][0]).toContain('cdn.npmmirror.com/binaries/electron/22.3.27/');
    expect(request.mock.calls[0][1]).toMatchObject({credentials:'omit',mode:'cors'});
    expect(progress).toHaveBeenCalledWith({phase:'desktop-download',completed:3,total:3});
    expect(await load(pinned,{})).toEqual(bytes);
    expect(request).toHaveBeenCalledOnce();
    const other = await distribution(new Uint8Array([4]));
    await expect(load(other,{})).rejects.toMatchObject({code:'DESKTOP_INTEGRITY'});
    expect(request).toHaveBeenCalledTimes(2);
  });
  it('rejects a wrong local ZIP even when an archive is cached and does not fetch remotely', async () => {
    const bytes = new Uint8Array([1,2,3]), pinned = await distribution(bytes);
    const request = vi.fn(); const load = createDesktopSource(request);
    expect(await load(pinned,{},new Blob([bytes]))).toEqual(bytes);
    await expect(load(pinned,{},new Blob([new Uint8Array([4])]))).rejects.toMatchObject({code:'DESKTOP_INTEGRITY'});
    expect(request).not.toHaveBeenCalled();
  });
  it('cancels a stalled response and never caches partial data', async () => {
    const bytes = new Uint8Array([1,2,3]), pinned = await distribution(bytes), cancelled = vi.fn();
    const request = vi.fn().mockResolvedValueOnce(new Response(new ReadableStream({cancel:cancelled}))).mockImplementationOnce(async () => new Response(bytes));
    const controller = new AbortController(), load = createDesktopSource(request);
    const pending = load(pinned,{signal:controller.signal});
    await Promise.resolve(); controller.abort();
    await expect(pending).rejects.toMatchObject({name:'AbortError'});
    expect(cancelled).toHaveBeenCalledOnce();
    expect(await load(pinned,{})).toEqual(bytes);
    expect(request).toHaveBeenCalledTimes(2);
  });
  it('rejects aborted cache reads', async () => {
    const bytes = new Uint8Array([1]), pinned = await distribution(bytes), load = createDesktopSource(vi.fn());
    await load(pinned,{},new Blob([bytes]));
    await expect(load(pinned,{signal:AbortSignal.abort()})).rejects.toMatchObject({name:'AbortError'});
  });
  it('terminates compression work when cancelled', async () => {
    const controller = new AbortController();
    const pending = zipFiles({'large.bin':new Uint8Array(4*1024*1024)},controller.signal);
    controller.abort();
    await expect(pending).rejects.toMatchObject({name:'AbortError'});
  });
});
