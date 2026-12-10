import {expect, it} from 'vitest';
import {zlibSync} from 'fflate';
import {
  decodeApplicationIcon,
  desktopIcon,
  encodeIconPNG,
  squareIcon
} from '../packages/core/src/desktop/icon-raster';
import {validateApplicationIcon} from '../packages/core/src/application-icon';
import {validateUIImage} from '../packages/core/src/ui-image';
import {validateVirtualLayout} from '../packages/core/src/virtual-controls';
import {macOSIcon} from '../packages/core/src/desktop/macos';
import {dibFixture, icoFixture, pngFixture} from './fixtures/icon-images';

const decode = (bytes: Uint8Array) => decodeApplicationIcon(validateApplicationIcon(bytes));
it.each(['ui', 'virtual'])('retains the original 256-pixel %s artwork limit independently of app icons', target => {
  const image = (width: number) => encodeIconPNG({width, height: 1, rgba: new Uint8Array(width * 4).fill(255)});
  const url = (bytes: Uint8Array) => 'data:image/png;base64,' + Buffer.from(bytes).toString('base64');
  const check = (bytes: Uint8Array) => target === 'ui' ? validateUIImage(url(bytes)) :
    validateVirtualLayout([{value: 'space', x: 30, y: 30, image: url(bytes)}]);
  expect(() => check(image(256))).not.toThrow();
  expect(validateApplicationIcon(image(257)).mediaType).toBe('image/png');
  expect(() => check(image(257))).toThrow();
});
it('decodes all five PNG row filters against fixed RGBA pixels', () => {
  const png = pngFixture(
    2,
    5,
    8,
    6,
    [
      0, 10, 20, 30, 255, 40, 50, 60, 128, 1, 10, 20, 30, 255, 30, 30, 30, 129, 2, 0, 0, 0, 0, 0, 0, 0, 0, 3,
      5, 10, 15, 128, 15, 15, 15, 193, 4, 0, 0, 0, 0, 0, 0, 0, 0
    ]
  );
  expect([...decode(png).rgba]).toEqual(
    Array.from({length: 5}, () => [10, 20, 30, 255, 40, 50, 60, 128]).flat()
  );
});
it('reconstructs Adam7 passes including empty passes and independently filtered pass rows', () => {
  const pixels = Array.from({length: 9}, (_, i) => [i * 20, i * 10, 255 - i, 128 + i]);
  const line = (...indices: number[]) => [0, ...indices.flatMap((index) => pixels[index])];
  const raw = [...line(0), ...line(2), ...line(6, 8), ...line(1), ...line(7), ...line(3, 4, 5)];
  expect([...decode(pngFixture(3, 3, 8, 6, raw, {interlace: true})).rgba]).toEqual(pixels.flat());
});
it.each([
  {depth: 1, color: 0, rows: [0, 64], expected: [0, 0, 0, 255, 255, 255, 255, 255, 0, 0, 0, 255], width: 3},
  {
    depth: 2,
    color: 0,
    rows: [0, 24],
    expected: [0, 0, 0, 255, 85, 85, 85, 255, 170, 170, 170, 255],
    width: 3
  },
  {
    depth: 4,
    color: 0,
    rows: [0, 8, 240],
    expected: [0, 0, 0, 255, 136, 136, 136, 255, 255, 255, 255, 255],
    width: 3
  },
  {depth: 8, color: 0, rows: [0, 64], expected: [64, 64, 64, 0], transparency: [0, 64]},
  {depth: 16, color: 0, rows: [0, 18, 52], expected: [18, 18, 18, 0], transparency: [18, 52]},
  {depth: 8, color: 2, rows: [0, 10, 20, 30], expected: [10, 20, 30, 0], transparency: [0, 10, 0, 20, 0, 30]},
  {depth: 16, color: 2, rows: [0, 18, 52, 86, 120, 154, 188], expected: [18, 86, 154, 255]},
  {depth: 8, color: 4, rows: [0, 30, 40], expected: [30, 30, 30, 40]},
  {depth: 16, color: 4, rows: [0, 18, 52, 171, 205], expected: [18, 18, 18, 171]},
  {depth: 16, color: 6, rows: [0, 18, 52, 86, 120, 154, 188, 171, 205], expected: [18, 86, 154, 171]}
])('decodes PNG color $color depth $depth with raw-sample transparency', (test) => {
  expect([
    ...decode(
      pngFixture(test.width || 1, 1, test.depth, test.color, test.rows, {transparency: test.transparency})
    ).rgba
  ]).toEqual(test.expected);
});
it.each([1, 2, 4, 8])('decodes %i-bit indexed PNG and palette transparency', (depth) => {
  const packed = depth === 8 ? [0, 0, 1] : [0, 1 << (8 - 2 * depth)];
  const png = pngFixture(2, 1, depth, 3, packed, {palette: [255, 0, 0, 0, 255, 0], transparency: [0, 128]});
  expect([...decode(png).rgba]).toEqual([255, 0, 0, 0, 0, 255, 0, 128]);
});
it.each([1, 4, 8, 16, 24, 32])(
  'decodes %i-bit bottom-up ICO DIB colors, row padding and AND mask',
  (depth) => {
    const alpha = depth === 32 ? 128 : 255,
      ico = icoFixture([{width: 2, height: 2, bytes: dibFixture(depth)}]);
    expect([...decode(ico).rgba]).toEqual([
      255,
      0,
      0,
      alpha,
      0,
      255,
      0,
      0,
      0,
      255,
      0,
      alpha,
      255,
      0,
      0,
      alpha
    ]);
  }
);
it('uses the legacy AND mask for 32-bit DIBs whose alpha channel is all zero', () => {
  expect([...decode(icoFixture([{width: 2, height: 2, bytes: dibFixture(32, false)}])).rgba]).toEqual([
    255, 0, 0, 255, 0, 255, 0, 0, 0, 255, 0, 255, 255, 0, 0, 255
  ]);
});
it('chooses the largest ICO frame and prefers PNG over DIB for equal dimensions', () => {
  const blue = pngFixture(2, 2, 8, 6, [0, 0, 0, 255, 255, 0, 0, 255, 255, 0, 0, 0, 255, 255, 0, 0, 255, 255]);
  const small = pngFixture(1, 1, 8, 6, [0, 255, 0, 0, 255]);
  const ico = icoFixture([
    {width: 2, height: 2, bytes: dibFixture(32)},
    {width: 1, height: 1, bytes: small},
    {width: 2, height: 2, bytes: blue}
  ]);
  expect([...decode(ico).rgba]).toEqual([0, 0, 255, 255, 0, 0, 255, 255, 0, 0, 255, 255, 0, 0, 255, 255]);
});
it('preserves aspect ratio, centers transparent padding and avoids color halos at alpha edges', () => {
  const raster = {width: 2, height: 1, rgba: new Uint8Array([255, 0, 0, 255, 0, 0, 255, 0])},
    scaled = squareIcon(raster, 4);
  expect([...scaled.rgba.slice(0, 16)]).toEqual(new Array(16).fill(0));
  expect([...scaled.rgba.slice(16 + 8, 16 + 12)]).toEqual([255, 0, 0, 64]);
  expect(decode(encodeIconPNG(scaled))).toEqual(scaled);
  expect([...raster.rgba]).toEqual([255, 0, 0, 255, 0, 0, 255, 0]);
});
it('area-averages small details and premultiplied alpha when reducing an icon', () => {
  const rgba = new Uint8Array(4 * 4 * 4);
  rgba.set([255, 0, 0, 255]);
  expect([...squareIcon({width: 4, height: 4, rgba}, 1).rgba]).toEqual([255, 0, 0, 16]);
});
it('accepts 1024 PNGs, retains web/Linux bytes and normalizes Windows PNGs to 256', () => {
  const raster = {width: 1024, height: 512, rgba: new Uint8Array(1024 * 512 * 4).fill(255)},
    png = encodeIconPNG(raster),
    icon = validateApplicationIcon(png);
  expect(desktopIcon(icon, 'linux')).toBe(icon);
  const windows = decodeApplicationIcon(desktopIcon(icon, 'win32'));
  expect(windows.width).toBe(256);
  expect(windows.height).toBe(256);
  expect([...windows.rgba.slice(64 * 256 * 4, 64 * 256 * 4 + 4)]).toEqual([255, 255, 255, 255]);
  expect(windows.rgba[3]).toBe(0);
  expect(() => validateApplicationIcon(pngFixture(1025, 1, 8, 0, [0, ...new Array(1025).fill(0)]))).toThrow();
});
it('converts DIB ICO to local PNG for Linux and Mac, retaining original ICO for Windows', () => {
  const icon = validateApplicationIcon(icoFixture([{width: 2, height: 2, bytes: dibFixture(24)}]));
  expect(desktopIcon(icon, 'win32')).toBe(icon);
  for (const platform of ['linux', 'darwin'] as const) {
    const result = desktopIcon(icon, platform);
    expect(result.mediaType).toBe('image/png');
    expect(decodeApplicationIcon(result)).toEqual(decodeApplicationIcon(icon));
  }
});
it('writes seven independently decodable ICNS sizes from a DIB source', () => {
  const icon = validateApplicationIcon(icoFixture([{width: 2, height: 2, bytes: dibFixture(24)}])),
    icns = macOSIcon(icon),
    view = new DataView(icns.buffer);
  expect(new TextDecoder().decode(icns.subarray(0, 4))).toBe('icns');
  expect(view.getUint32(4)).toBe(icns.length);
  const types: string[] = [],
    sizes: number[] = [];
  for (let at = 8; at < icns.length; ) {
    const size = view.getUint32(at + 4);
    types.push(new TextDecoder().decode(icns.subarray(at, at + 4)));
    const raster = decode(icns.subarray(at + 8, at + size));
    sizes.push(raster.width);
    expect(raster.height).toBe(raster.width);
    at += size;
  }
  expect(types).toEqual(['icp4', 'icp5', 'icp6', 'ic07', 'ic08', 'ic09', 'ic10']);
  expect(sizes).toEqual([16, 32, 64, 128, 256, 512, 1024]);
});
it.each([
  () => pngFixture(1, 1, 8, 6, [5, 1, 2, 3, 4]),
  () => pngFixture(1, 1, 8, 6, [0, 1, 2, 3]),
  () => pngFixture(1, 1, 8, 6, [0, 1, 2, 3, 4, 5]),
  () => pngFixture(1, 1, 8, 6, new Uint8Array(1024 * 1024)),
  () => {
    const compressed = zlibSync(new Uint8Array([0, 1, 2, 3, 4]));
    compressed[compressed.length - 1] ^= 1;
    return pngFixture(1, 1, 8, 6, [], {compressed});
  },
  () => pngFixture(1, 1, 1, 3, [0, 0]),
  () => pngFixture(1, 1, 8, 3, [0, 2], {palette: [255, 0, 0]}),
  () => pngFixture(1, 1, 8, 6, [0, 1, 2, 3, 4], {extra: ['ABCD', []]}),
  () => pngFixture(1, 1, 8, 6, [0, 1, 2, 3, 4], {transparency: [0]}),
  () => pngFixture(1, 1, 8, 0, [0, 1], {transparency: [1, 1]})
])(
  'rejects invalid scanlines, inflater overflow, checksums, palettes and unsupported critical chunks',
  (fixture) => {
    expect(() => decode(fixture())).toThrowError(expect.objectContaining({code: 'DESKTOP_ICON'}));
  }
);
