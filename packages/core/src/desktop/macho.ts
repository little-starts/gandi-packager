import {PackagerError} from '../errors';

const invalid = (): never => {throw new PackagerError('MACHO_LAYOUT', 'Invalid thin macOS executable for universal assembly.');};

/** Read a thin little-endian mach_header_64 and validate its command envelope. */
function thin(bytes: Uint8Array, architecture: 'x64' | 'arm64') {
  if (bytes.length < 32) return invalid();
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, true) !== 0xfeedfacf ||
      view.getUint32(4, true) !== (architecture === 'x64' ? 0x01000007 : 0x0100000c)) return invalid();
  const count = view.getUint32(16, true), length = view.getUint32(20, true);
  if (length > bytes.length - 32 || count > length / 8) return invalid();
  let offset = 32;
  for (let i = 0; i < count; i++) {
    if (offset + 8 > 32 + length) return invalid();
    const size = view.getUint32(offset + 4, true);
    if (size < 8 || size % 8 || size > 32 + length - offset) return invalid();
    offset += size;
  }
  if (offset !== 32 + length) return invalid();
  return {cpu: view.getUint32(4, true), subtype: view.getUint32(8, true), type: view.getUint32(12, true)};
}

export function isMachO(bytes: Uint8Array): boolean {
  if (bytes.length < 4) return false;
  return [0xfeedfacf, 0xcffaedfe, 0xfeedface, 0xcefaedfe, 0xcafebabe, 0xbebafeca, 0xcafebabf, 0xbfbafeca]
    .includes(new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0));
}

/** Independent FAT_MAGIC / fat_arch writer. Inner slices remain byte-for-byte intact.
 * 16 KiB alignment satisfies the x86_64 4 KiB and arm64 16 KiB page boundaries. */
export function universalMachO(x64: Uint8Array, arm64: Uint8Array): Uint8Array {
  const headers = [thin(x64, 'x64'), thin(arm64, 'arm64')];
  if (headers[0].type !== headers[1].type) return invalid();
  const align = (size: number) => Math.ceil(size / 16384) * 16384;
  const offsets = [16384, align(16384 + x64.length)];
  const length = offsets[1] + arm64.length;
  if (length > 0xffffffff) return invalid();
  const result = new Uint8Array(length), view = new DataView(result.buffer);
  view.setUint32(0, 0xcafebabe); view.setUint32(4, 2);
  for (const [index, bytes] of [x64, arm64].entries()) {
    const at = 8 + index * 20;
    view.setUint32(at, headers[index].cpu); view.setUint32(at + 4, headers[index].subtype);
    view.setUint32(at + 8, offsets[index]); view.setUint32(at + 12, bytes.length); view.setUint32(at + 16, 14);
    result.set(bytes, offsets[index]);
  }
  return result;
}

/** Validate a supplied executable, including both FAT slice bounds and headers.
 * This validates the container, not the trustworthiness/signature of native code. */
export function validateUniversalExecutable(bytes: Uint8Array): void {
  if (bytes.length < 48) return invalid();
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0) !== 0xcafebabe || view.getUint32(4) !== 2) return invalid();
  const ranges: Array<{start: number; end: number}> = [], seen = new Set<number>();
  for (let index = 0; index < 2; index++) {
    const at = 8 + index * 20, cpu = view.getUint32(at), subtype = view.getUint32(at + 4);
    const offset = view.getUint32(at + 8), size = view.getUint32(at + 12), alignment = view.getUint32(at + 16);
    if (![0x01000007, 0x0100000c].includes(cpu) || seen.has(cpu) || alignment > 20 || offset < 48 ||
        offset % 2 ** alignment || size < 32 || offset + size > bytes.length) return invalid();
    const header = thin(bytes.subarray(offset, offset + size), cpu === 0x01000007 ? 'x64' : 'arm64');
    if (header.subtype !== subtype || header.type !== 2 || ranges.some(range => offset < range.end && offset + size > range.start)) return invalid();
    seen.add(cpu); ranges.push({start: offset, end: offset + size});
  }
}
