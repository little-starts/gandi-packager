import {createRequire} from 'node:module';
import {expect, it} from 'vitest';

const hull = createRequire(import.meta.url)('../packages/gandi-runtime/third-party/hull/hull.cjs');

it('uses only coordinate-pair inputs and does not mutate the input order', () => {
  const points = [[5, 5], [0, 0], [5, 0], [0, 5], [2, 2]];
  const original = points.map(point => [...point]);
  const result = hull(points, Infinity);
  expect(points).toEqual(original);
  expect(result[0]).toEqual(result.at(-1));
  expect(new Set(result.map(String))).toEqual(new Set(['0,0', '5,0', '5,5', '0,5']));
  expect(() => hull(points, Infinity, ['x', 'y'])).toThrow('Only coordinate-pair arrays are supported');
});
