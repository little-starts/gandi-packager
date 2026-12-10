import {zlibSync} from 'fflate';

// Authored scanline/container fixtures, independent of the production encoder.
export function pngFixture(
  width: number,
  height: number,
  depth: number,
  color: number,
  rows: number[] | Uint8Array,
  options: {
    interlace?: boolean;
    palette?: number[];
    transparency?: number[];
    compressed?: Uint8Array;
    extra?: [string, number[]];
  } = {}
) {
  const header = new Uint8Array(13),
    view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  header.set([depth, color, 0, 0, options.interlace ? 1 : 0], 8);
  const chunks: [string, Uint8Array][] = [['IHDR', header]];
  if (options.palette) chunks.push(['PLTE', new Uint8Array(options.palette)]);
  if (options.transparency) chunks.push(['tRNS', new Uint8Array(options.transparency)]);
  if (options.extra) chunks.push([options.extra[0], new Uint8Array(options.extra[1])]);
  chunks.push(['IDAT', options.compressed || zlibSync(new Uint8Array(rows))], ['IEND', new Uint8Array()]);
  const output = new Uint8Array(8 + chunks.reduce((n, [, data]) => n + 12 + data.length, 0));
  output.set([137, 80, 78, 71, 13, 10, 26, 10]);
  let offset = 8;
  for (const [type, data] of chunks) {
    const v = new DataView(output.buffer);
    v.setUint32(offset, data.length);
    output.set(new TextEncoder().encode(type), offset + 4);
    output.set(data, offset + 8);
    let crc = 0xffffffff;
    for (const byte of output.subarray(offset + 4, offset + 8 + data.length)) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
    v.setUint32(offset + 8 + data.length, (crc ^ 0xffffffff) >>> 0);
    offset += data.length + 12;
  }
  return output;
}

export function icoFixture(frames: Array<{width: number; height: number; bytes: Uint8Array}>) {
  const result = new Uint8Array(
      6 + frames.length * 16 + frames.reduce((n, frame) => n + frame.bytes.length, 0)
    ),
    view = new DataView(result.buffer);
  view.setUint16(2, 1, true);
  view.setUint16(4, frames.length, true);
  let offset = 6 + frames.length * 16;
  frames.forEach((frame, i) => {
    const at = 6 + i * 16;
    result[at] = frame.width === 256 ? 0 : frame.width;
    result[at + 1] = frame.height === 256 ? 0 : frame.height;
    view.setUint16(at + 4, 1, true);
    view.setUint16(at + 6, 32, true);
    view.setUint32(at + 8, frame.bytes.length, true);
    view.setUint32(at + 12, offset, true);
    result.set(frame.bytes, offset);
    offset += frame.bytes.length;
  });
  return result;
}

/** A 2x2 red/green checker, with the top-right pixel masked transparent. */
export function dibFixture(depth: number, alpha = true) {
  const colors = depth <= 8 ? 2 : 0,
    pixelStart = 40 + colors * 4,
    stride = Math.ceil((2 * depth) / 32) * 4,
    mask = pixelStart + stride * 2;
  const result = new Uint8Array(mask + 8),
    view = new DataView(result.buffer);
  view.setUint32(0, 40, true);
  view.setInt32(4, 2, true);
  view.setInt32(8, 4, true);
  view.setUint16(12, 1, true);
  view.setUint16(14, depth, true);
  view.setUint32(32, colors, true);
  if (colors) result.set([0, 0, 255, 0, 0, 255, 0, 0], 40);
  for (let row = 0; row < 2; row++)
    for (let x = 0; x < 2; x++) {
      const green = (x + row) % 2 === 0,
        at = pixelStart + row * stride;
      if (depth <= 8)
        result[at + Math.floor((x * depth) / 8)] |= (green ? 1 : 0) << (8 - depth - ((x * depth) % 8));
      else if (depth === 16) view.setUint16(at + x * 2, green ? 0x03e0 : 0x7c00, true);
      else result.set(green ? [0, 255, 0] : [0, 0, 255], at + x * (depth / 8));
      if (depth === 32) result[at + x * 4 + 3] = alpha ? 128 : 0;
    }
  result[mask + 4] = 64;
  return result;
}
