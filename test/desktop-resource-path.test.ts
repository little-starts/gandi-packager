import {describe, expect, it} from 'vitest';
import path from 'node:path';
import {resourcePath} from '../packages/core/src/desktop/resource-path.cjs';

const root = path.resolve(path.sep, 'tmp', 'packaged-site');

describe('project protocol resource routing', () => {
  it.each([
    ['project://local/index.html', path.join(root, 'index.html')],
    ['project://local/', path.join(root, 'index.html')],
    ['project://local/project.sb3', path.join(root, 'project.sb3')],
    ['project://game/game.html', path.join(root, 'game.html')],
    ['project://game/game.html?build=1', path.join(root, 'game.html')]
  ])('serves %s from the site root', (url, file) => {
    expect(resourcePath(url, root)).toBe(file);
  });

  it.each([
    'project://local/game.html',
    'project://game/index.html',
    'project://game/project.sb3',
    'project://game/',
    'project://other/index.html',
    'https://project.gandipackager.invalid/index.html',
    'file:///etc/passwd',
    'project://local/%5C..%5Cescape'
  ])('rejects %s', url => {
    expect(resourcePath(url, root)).toBeNull();
  });
});
