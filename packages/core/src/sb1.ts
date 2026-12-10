import {SB1File} from 'scratch-sb1-converter/index.js';
import {PackagerError} from './errors';
import {safePath, text, utf8} from './bytes';
import type {JsonObject} from './types';

/** Check table boundaries before the upstream decoder allocates or recursively reads fields. */
function validateTables(bytes: Uint8Array): void {
  const invalid = () => {throw new Error('Invalid Scratch 1 object table.');};
  if (bytes.length < 44 || !['ScratchV01', 'ScratchV02'].includes(text(bytes.subarray(0, 10)))) invalid();
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const infoEnd = 14 + view.getUint32(10);
  if (infoEnd < 29 || infoEnd > bytes.length - 15) invalid();
  for (const [start, end] of [[14, infoEnd], [infoEnd, bytes.length]]) {
    if (text(bytes.subarray(start, start + 10)) !== 'ObjS\u0001Stch\u0001') invalid();
    const objects = view.getUint32(start + 10);
    let offset = start + 14;
    if (!objects || objects > end - offset) invalid();
    const take = (length: number) => {if (!Number.isSafeInteger(length) || length < 0 || offset + length > end) invalid(); offset += length;};
    const uint32 = () => {take(4); return view.getUint32(offset - 4);};
    const field = (depth: number): void => {
      if (depth > 256) invalid();
      take(1); const id = bytes[offset - 1]; let children = 0;
      if (id >= 100) {take(2); children = bytes[offset - 1];}
      else if (id === 1 || id === 2 || id === 3) return;
      else if (id === 4 || id === 30) {take(4); return;}
      else if (id === 5) {take(2); return;}
      else if (id === 6 || id === 7) {take(2); take(view.getUint16(offset - 2)); return;}
      else if (id === 8) {take(8); return;}
      else if ([9, 10, 11, 12, 13, 14].includes(id)) {take(uint32() * (id === 12 ? 2 : id === 13 ? 4 : 1)); return;}
      else if (id >= 20 && id <= 25) children = uint32() * (id >= 24 ? 2 : 1);
      else if (id === 31) {take(5); return;}
      else if (id >= 32 && id <= 35) children = [2, 4, 5, 6][id - 32];
      else if (id === 99) {
        take(3); const reference = bytes[offset - 3] * 65536 + bytes[offset - 2] * 256 + bytes[offset - 1];
        if (!reference || reference > objects) invalid(); return;
      } else invalid();
      if (children > end - offset) invalid();
      for (let i = 0; i < children; i++) field(depth + 1);
    };
    for (let i = 0; i < objects; i++) field(0);
    if (offset !== end) invalid();
  }
}

/** The upstream run decoder assumes well-formed input and otherwise may never advance. */
function validateCompressedBitmap(bytes: Uint8Array): number {
  let offset = 0;
  const take = (length: number) => {if (offset + length > bytes.length) throw new Error('Truncated Scratch 1 bitmap.'); offset += length;};
  const integer = () => {
    take(1); const first = bytes[offset - 1];
    if (first <= 223) return first;
    if (first <= 254) {take(1); return (first - 224) * 256 + bytes[offset - 1];}
    take(4); return new DataView(bytes.buffer, bytes.byteOffset + offset - 4, 4).getUint32(0);
  };
  const words = integer();
  if (!words || words > 16 * 1024 * 1024) throw new PackagerError('PROJECT_SIZE', 'Scratch 1 bitmap expansion exceeds its size limit.');
  let written = 0;
  while (written < words) {
    const token = integer(), count = Math.floor(token / 4), code = token & 3;
    if (token > 0x7fffffff || !count || written + count > words) throw new Error('Invalid Scratch 1 bitmap run.');
    take(code === 1 ? 1 : code === 2 ? 4 : code === 3 ? count * 4 : 0);
    written += count;
  }
  return words * 4;
}

/** Used inside the terminable project Worker; never loads a VM or runs project blocks. */
export function decodeSB1(bytes: Uint8Array): {json: JsonObject; files: Map<string, Uint8Array>} {
  try {
    validateTables(bytes);
    const source = new SB1File(bytes.slice().buffer);
    // Bound decompressed media before requesting the fake ZIP's encoded files.
    let expanded = 0;
    for (const image of source.images()) {
      if (image.extension === 'uncompressed') {
        const width = Number(image.width), height = Number(image.height);
        if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0) throw new Error('Invalid image dimensions.');
        expanded += width * height * 4;
        if (expanded > 256 * 1024 * 1024) throw new PackagerError('PROJECT_SIZE', 'Expanded Scratch 1 media exceeds 256 MiB.');
        const depth = Number(image.image?.depth);
        if (![1, 2, 4, 8, 16, 32].includes(depth)) throw new Error('Invalid Scratch 1 bitmap depth.');
        const expectedBytes = Math.ceil(width * depth / 32) * height * 4;
        const bitmap = image.image?.bytes.value;
        let bitmapBytes: number;
        if (bitmap instanceof Uint8Array) bitmapBytes = validateCompressedBitmap(bitmap);
        else if (bitmap instanceof Uint32Array) bitmapBytes = bitmap.byteLength;
        else throw new Error('Invalid Scratch 1 bitmap data.');
        if (bitmapBytes !== expectedBytes) throw new Error('Scratch 1 bitmap dimensions do not match its pixels.');
        expanded += bitmapBytes;
      }
    }
    for (const sound of source.sounds()) expanded += Number(sound.sampleCount) * 2 + 44;
    if (!Number.isSafeInteger(expanded) || expanded > 256 * 1024 * 1024) throw new PackagerError('PROJECT_SIZE', 'Expanded Scratch 1 media exceeds 256 MiB.');
    const json = source.json;
    if (!json || typeof json.objName !== 'string' || Array.isArray(json.targets)) throw new Error('Missing Scratch 1 stage.');
    const files = new Map<string, Uint8Array>([['project.json', utf8.encode(JSON.stringify(json))]]);
    for (const [path, file] of Object.entries(source.zip.files)) files.set(safePath(path), file.bytes.slice());
    return {json, files};
  } catch (error) {
    if (error instanceof PackagerError) throw error;
    throw new PackagerError('INVALID_SB1', 'Cannot read Scratch 1 project.', error);
  }
}
