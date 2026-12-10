import {PackagerError} from '../errors';

/** Preserve executable permissions from the upstream ZIP central directory. */
export function permissions(bytes: Uint8Array): Map<string, {os: number; attrs: number}> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = bytes.length - 22;
  const limit = Math.max(0, end - 65535);
  for (; end >= limit; end--) if (view.getUint32(end, true) === 0x06054b50 && end + 22 + view.getUint16(end + 20, true) === bytes.length) break;
  if (end < limit) throw new PackagerError('BINARY_ZIP', 'Missing ZIP directory.');
  const count = view.getUint16(end + 10, true);
  let position = view.getUint32(end + 16, true);
  if (count === 0xffff || position === 0xffffffff) throw new PackagerError('BINARY_ZIP64', 'ZIP64 runtime distributions are not supported.');
  const directoryEnd = position + view.getUint32(end + 12, true);
  if (directoryEnd !== end) throw new PackagerError('BINARY_ZIP', 'Invalid ZIP directory size.');
  const result = new Map<string, {os: number; attrs: number}>();
  for (let i = 0; i < count; i++) {
    if (position + 46 > bytes.length || view.getUint32(position, true) !== 0x02014b50) throw new PackagerError('BINARY_ZIP', 'Invalid ZIP directory.');
    const nameLength = view.getUint16(position + 28, true);
    const next = position + 46 + nameLength + view.getUint16(position + 30, true) + view.getUint16(position + 32, true);
    if (next > directoryEnd) throw new PackagerError('BINARY_ZIP', 'Invalid ZIP directory entry.');
    const name = new TextDecoder().decode(bytes.subarray(position + 46, position + 46 + nameLength));
    if (result.has(name)) throw new PackagerError('BINARY_ZIP', 'Duplicate ZIP directory entry.');
    result.set(name, {os: bytes[position + 5], attrs: view.getUint32(position + 38, true)});
    position = next;
  }
  if (position !== directoryEnd) throw new PackagerError('BINARY_ZIP', 'Invalid ZIP directory entry count.');
  return result;
}
