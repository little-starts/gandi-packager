import {Unzlib, zlibSync} from 'fflate';
import {validateApplicationIcon, type ApplicationIcon} from '../application-icon';
import {PackagerError} from '../errors';

export interface IconRaster {
  width: number;
  height: number;
  rgba: Uint8Array;
}
const invalid = (): never => {
  throw new PackagerError('DESKTOP_ICON', 'Could not decode the PNG or ICO application icon.');
};
const signature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
const passes = [
  [0, 0, 8, 8],
  [4, 0, 8, 8],
  [0, 4, 4, 8],
  [2, 0, 4, 4],
  [0, 2, 2, 4],
  [1, 0, 2, 2],
  [0, 1, 1, 2]
];
const span = (size: number, start: number, step: number) => Math.max(0, Math.ceil((size - start) / step));
const view = (data: Uint8Array) => new DataView(data.buffer, data.byteOffset, data.byteLength);

/** Inflate in small compressed pieces, rejecting output beyond the exact scanline budget. */
function inflate(data: Uint8Array, expected: number): Uint8Array {
  if (data.length < 6) invalid();
  const result = new Uint8Array(expected);
  let offset = 0,
    ended = false;
  const stream = new Unzlib((bytes, final) => {
    if (offset + bytes.length > expected) invalid();
    result.set(bytes, offset);
    offset += bytes.length;
    ended = final;
  });
  for (let at = 0; at < data.length; at += 256)
    stream.push(data.subarray(at, at + 256), at + 256 >= data.length);
  if (!ended || offset !== expected) invalid();
  let a = 1,
    b = 0;
  for (const value of result) {
    a = (a + value) % 65521;
    b = (b + a) % 65521;
  }
  if (((b << 16) | a) >>> 0 !== view(data).getUint32(data.length - 4)) invalid();
  return result;
}

function decodePNG(data: Uint8Array): IconRaster {
  const input = view(data),
    width = input.getUint32(16),
    height = input.getUint32(20);
  const depth = data[24],
    color = data[25],
    channels = ({0: 1, 2: 3, 3: 1, 4: 2, 6: 4} as Record<number, number>)[color];
  let palette: Uint8Array | undefined,
    transparency: Uint8Array | undefined,
    started = false,
    closed = false;
  const compressed: Uint8Array[] = [];
  for (let at = 8; at < data.length; ) {
    const length = input.getUint32(at),
      type = String.fromCharCode(...data.subarray(at + 4, at + 8)),
      bytes = data.subarray(at + 8, at + 8 + length);
    if (!/^[A-Za-z]{4}$/.test(type)) invalid();
    if (type === 'PLTE') {
      if (started || palette || !length || length % 3 || length > 768 || color === 0 || color === 4)
        invalid();
      palette = bytes;
    } else if (type === 'tRNS') {
      if (started || transparency || ![0, 2, 3].includes(color)) invalid();
      if (
        (color === 3 && (!palette || !length || length > palette.length / 3)) ||
        (color === 0 && length !== 2) ||
        (color === 2 && length !== 6)
      )
        invalid();
      transparency = bytes;
    } else if (type === 'IDAT') {
      if (closed || (color === 3 && !palette)) invalid();
      started = true;
      compressed.push(bytes);
    } else {
      if (started) closed = true;
      if (!['IHDR', 'IEND'].includes(type) && type[0] === type[0].toUpperCase()) invalid();
    }
    at += length + 12;
  }
  if (color === 3 && (!palette || palette.length / 3 > 2 ** depth)) invalid();
  const layouts = data[28] ? passes : [[0, 0, 1, 1]];
  const expected = layouts.reduce((sum, [x, y, dx, dy]) => {
    const w = span(width, x, dx),
      h = span(height, y, dy);
    return sum + (w && h ? (Math.ceil((w * channels * depth) / 8) + 1) * h : 0);
  }, 0);
  const zipped = new Uint8Array(compressed.reduce((sum, part) => sum + part.length, 0));
  let position = 0;
  for (const part of compressed) {
    zipped.set(part, position);
    position += part.length;
  }
  const raw = inflate(zipped, expected),
    rgba = new Uint8Array(width * height * 4),
    maximum = 2 ** depth - 1;
  const key =
    transparency && color !== 3
      ? Array.from({length: color === 0 ? 1 : 3}, (_, i) => view(transparency!).getUint16(i * 2))
      : undefined;
  if (key?.some((value) => value > maximum)) invalid();
  let cursor = 0;
  for (const [x, y, dx, dy] of layouts) {
    const w = span(width, x, dx),
      h = span(height, y, dy);
    if (!w || !h) continue;
    const rowBytes = Math.ceil((w * channels * depth) / 8),
      stride = Math.max(1, Math.ceil((channels * depth) / 8));
    let previous = new Uint8Array(rowBytes);
    for (let line = 0; line < h; line++) {
      const filter = raw[cursor++],
        row = raw.slice(cursor, cursor + rowBytes);
      cursor += rowBytes;
      if (filter > 4) invalid();
      for (let i = 0; i < rowBytes; i++) {
        const left = i >= stride ? row[i - stride] : 0,
          up = previous[i],
          corner = i >= stride ? previous[i - stride] : 0;
        let predictor = 0;
        if (filter === 1) predictor = left;
        else if (filter === 2) predictor = up;
        else if (filter === 3) predictor = Math.floor((left + up) / 2);
        else if (filter === 4) {
          const p = left + up - corner,
            a = Math.abs(p - left),
            b = Math.abs(p - up),
            c = Math.abs(p - corner);
          predictor = a <= b && a <= c ? left : b <= c ? up : corner;
        }
        row[i] = (row[i] + predictor) & 255;
      }
      const sample = (i: number) =>
        depth === 16
          ? row[i * 2] * 256 + row[i * 2 + 1]
          : depth === 8
            ? row[i]
            : (row[(i * depth) >> 3] >> (8 - depth - ((i * depth) & 7))) & maximum;
      for (let column = 0; column < w; column++) {
        const base = ((y + line * dy) * width + x + column * dx) * 4,
          values = Array.from({length: channels}, (_, i) => sample(column * channels + i));
        if (color === 3) {
          const index = values[0],
            colors = palette;
          if (!colors || index >= colors.length / 3) return invalid();
          rgba.set(colors.subarray(index * 3, index * 3 + 3), base);
          rgba[base + 3] = transparency?.[index] ?? 255;
        } else {
          const scale = (value: number) => Math.round((value * 255) / maximum);
          if (color === 0 || color === 4) rgba.fill(scale(values[0]), base, base + 3);
          else for (let i = 0; i < 3; i++) rgba[base + i] = scale(values[i]);
          rgba[base + 3] =
            color === 4 || color === 6
              ? scale(values[channels - 1])
              : key?.every((value, i) => value === values[i])
                ? 0
                : 255;
        }
      }
      previous = row;
    }
  }
  return {width, height, rgba};
}

function decodeDIB(data: Uint8Array): IconRaster {
  const input = view(data),
    width = input.getInt32(4, true),
    height = input.getInt32(8, true) / 2,
    depth = input.getUint16(14, true);
  const colors = input.getUint32(32, true) || (depth <= 8 ? 2 ** depth : 0),
    start = 40 + colors * 4;
  const stride = Math.ceil((width * depth) / 32) * 4,
    maskStride = Math.ceil(width / 32) * 4,
    mask = start + stride * height;
  const hasMask = mask + maskStride * height <= data.length;
  if (depth !== 32 && !hasMask) invalid();
  let alpha = false;
  if (depth === 32)
    for (let row = 0; row < height; row++)
      for (let x = 0; x < width; x++) if (data[start + row * stride + x * 4 + 3]) alpha = true;
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const row = start + (height - 1 - y) * stride,
        out = (y * width + x) * 4;
      if (depth <= 8) {
        const index =
          (data[row + ((x * depth) >> 3)] >> (8 - depth - ((x * depth) & 7))) & ((1 << depth) - 1);
        if (index >= colors) invalid();
        for (let i = 0; i < 3; i++) rgba[out + i] = data[40 + index * 4 + 2 - i];
      } else if (depth === 16) {
        const value = input.getUint16(row + x * 2, true);
        for (let i = 0; i < 3; i++) rgba[out + i] = Math.round((((value >> (10 - i * 5)) & 31) * 255) / 31);
      } else for (let i = 0; i < 3; i++) rgba[out + i] = data[row + x * (depth / 8) + 2 - i];
      rgba[out + 3] = depth === 32 && alpha ? data[row + x * 4 + 3] : 255;
      if (hasMask && data[mask + (height - 1 - y) * maskStride + (x >> 3)] & (128 >> (x & 7)))
        rgba[out + 3] = 0;
    }
  return {width, height, rgba};
}

/** Decode only bounded, validated image bytes. ICO chooses the largest frame, preferring PNG on ties. */
export function decodeApplicationIcon(icon: ApplicationIcon): IconRaster {
  try {
    const {data, mediaType} = validateApplicationIcon(icon.data);
    if (mediaType === 'image/png') return decodePNG(data);
    const input = view(data),
      frames = Array.from({length: input.getUint16(4, true)}, (_, i) => {
        const at = 6 + i * 16,
          offset = input.getUint32(at + 12, true),
          length = input.getUint32(at + 8, true);
        return {
          width: data[at] || 256,
          height: data[at + 1] || 256,
          data: data.subarray(offset, offset + length)
        };
      });
    frames.sort(
      (a, b) =>
        b.width * b.height - a.width * a.height || Number(b.data[0] === 137) - Number(a.data[0] === 137)
    );
    return frames[0].data[0] === 137 ? decodePNG(frames[0].data) : decodeDIB(frames[0].data);
  } catch {
    return invalid();
  }
}

function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (const value of data) {
    crc ^= value;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** Deterministic RGBA PNG; no canvas, browser, filesystem or third-party image decoder. */
export function encodeIconPNG(raster: IconRaster): Uint8Array {
  const {width, height, rgba} = raster;
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 1 ||
    height < 1 ||
    width > 1024 ||
    height > 1024 ||
    rgba.length !== width * height * 4
  )
    invalid();
  const header = new Uint8Array(13);
  view(header).setUint32(0, width);
  view(header).setUint32(4, height);
  header[8] = 8;
  header[9] = 6;
  const raw = new Uint8Array((width * 4 + 1) * height);
  for (let y = 0; y < height; y++)
    raw.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), y * (width * 4 + 1) + 1);
  const chunks = [
    ['IHDR', header],
    ['IDAT', zlibSync(raw, {level: 6})],
    ['IEND', new Uint8Array()]
  ] as const;
  const output = new Uint8Array(8 + chunks.reduce((sum, [, bytes]) => sum + bytes.length + 12, 0));
  output.set(signature);
  let offset = 8;
  for (const [type, bytes] of chunks) {
    view(output).setUint32(offset, bytes.length);
    for (let i = 0; i < 4; i++) output[offset + 4 + i] = type.charCodeAt(i);
    output.set(bytes, offset + 8);
    view(output).setUint32(
      offset + 8 + bytes.length,
      crc32(output.subarray(offset + 4, offset + 8 + bytes.length))
    );
    offset += 12 + bytes.length;
  }
  return output;
}

/** Center an aspect-preserving image on a transparent square, interpolating premultiplied colors. */
export function squareIcon(raster: IconRaster, size: number): IconRaster {
  if (!Number.isInteger(size) || size < 1 || size > 1024) invalid();
  const {width, height, rgba} = raster,
    scale = size / Math.max(width, height),
    w = Math.max(1, Math.round(width * scale)),
    h = Math.max(1, Math.round(height * scale));
  const output = new Uint8Array(size * size * 4),
    left = Math.floor((size - w) / 2),
    top = Math.floor((size - h) / 2);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const values = [0, 0, 0, 0];
      if (w < width || h < height) {
        const x0 = (x * width) / w,
          x1 = ((x + 1) * width) / w,
          y0 = (y * height) / h,
          y1 = ((y + 1) * height) / h,
          area = (x1 - x0) * (y1 - y0);
        for (let row = Math.floor(y0); row < Math.ceil(y1); row++)
          for (let column = Math.floor(x0); column < Math.ceil(x1); column++) {
            const index = (row * width + column) * 4,
              weight =
                ((Math.min(column + 1, x1) - Math.max(column, x0)) *
                  (Math.min(row + 1, y1) - Math.max(row, y0))) /
                area,
              alpha = rgba[index + 3] / 255;
            values[3] += weight * alpha;
            for (let i = 0; i < 3; i++) values[i] += weight * alpha * rgba[index + i];
          }
      } else {
        const sx = Math.max(0, Math.min(width - 1, ((x + 0.5) * width) / w - 0.5)),
          sy = Math.max(0, Math.min(height - 1, ((y + 0.5) * height) / h - 0.5));
        const x0 = Math.floor(sx),
          y0 = Math.floor(sy),
          fx = sx - x0,
          fy = sy - y0;
        for (let row = 0; row < 2; row++)
          for (let column = 0; column < 2; column++) {
            const index = (Math.min(height - 1, y0 + row) * width + Math.min(width - 1, x0 + column)) * 4,
              weight = (row ? fy : 1 - fy) * (column ? fx : 1 - fx),
              alpha = rgba[index + 3] / 255;
            values[3] += weight * alpha;
            for (let i = 0; i < 3; i++) values[i] += weight * alpha * rgba[index + i];
          }
      }
      const index = ((top + y) * size + left + x) * 4;
      if (values[3]) for (let i = 0; i < 3; i++) output[index + i] = Math.round(values[i] / values[3]);
      output[index + 3] = Math.round(values[3] * 255);
    }
  return {width: size, height: size, rgba: output};
}

/** Linux needs PNG; Windows PNG frames must fit the ICO directory's 256-pixel limit. */
export function desktopIcon(icon: ApplicationIcon, platform: 'win32' | 'linux' | 'darwin'): ApplicationIcon {
  if (platform === 'win32' && icon.mediaType === 'image/x-icon') return icon;
  if (icon.mediaType === 'image/png') {
    const input = view(icon.data);
    if (platform !== 'win32' || Math.max(input.getUint32(16), input.getUint32(20)) <= 256) return icon;
  }
  const raster = decodeApplicationIcon(icon);
  return {
    mediaType: 'image/png',
    data: encodeIconPNG(platform === 'win32' ? squareIcon(raster, 256) : raster)
  };
}
