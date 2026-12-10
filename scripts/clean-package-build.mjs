import {lstatSync, realpathSync, rmSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root = realpathSync(fileURLToPath(new URL('../', import.meta.url)));
for (const output of ['packages/core/dist', 'packages/player/dist', 'packages/ui/dist', 'packages/core/generated', 'packages/core/webview2', 'packages/core/android-template']) {
  const target = path.resolve(root, output);
  if (!lstatSync(target, {throwIfNoEntry: false})) continue;
  const actual = realpathSync(target), relative = path.relative(root, actual);
  if (relative !== output.split('/').join(path.sep) || lstatSync(target).isSymbolicLink()) {
    throw new Error(`Refusing to clear redirected package output: ${output}`);
  }
  rmSync(actual, {recursive: true, force: true});
}
