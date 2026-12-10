import {unzipFiles} from '../packages/core/src/archive';
import {checkAbort, PackagerError} from '../packages/core/src/errors';
import type {RuntimeAdapter, RuntimeBundle, RuntimeManifest} from '../packages/core/src/types';

/** Runtime bytes are data until the existing packager exports an isolated game. */
export function embeddedRuntime(manifest: RuntimeManifest, encoded: () => string): RuntimeAdapter {
  let files: RuntimeBundle['files'] | undefined;
  return {
    id: manifest.id,
    async describe(signal) {checkAbort(signal); return structuredClone(manifest);},
    async load(signal) {
      checkAbort(signal);
      if (!files) {
        const binary = atob(encoded());
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i);
        const unpacked = await unzipFiles(bytes, signal);
        if (Object.keys(unpacked).length !== manifest.files.length || manifest.files.some(file => !Object.hasOwn(unpacked, file.path))) {
          throw new PackagerError('RUNTIME_MANIFEST', 'Embedded runtime archive does not match its manifest.');
        }
        files = manifest.files.map(file => ({...file, data: unpacked[file.path]}));
      }
      checkAbort(signal);
      // prepare() verifies every file hash before it can become a player resource.
      return {manifest: structuredClone(manifest), files};
    }
  };
}
