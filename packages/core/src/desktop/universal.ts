import {PackagerError} from '../errors';
import {unpackProject} from '../project-data';
import {isMachO, universalMachO} from './macho';
import {permissions} from './zip-metadata';

const invalid = (path: string): never => {throw new PackagerError('UNIVERSAL_LAYOUT', `Electron architecture archives disagree: ${path}`);};
const snapshot = 'Electron.app/Contents/Frameworks/Electron Framework.framework/Versions/A/Resources/v8_context_snapshot.';
const staleSignature = (path: string) => /\.app\/Contents\/_CodeSignature\//.test(path);
const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((value, i) => value === b[i]);

/** Worker-only assembly. Reject unexplained differences instead of silently choosing
 * one architecture's data. Electron 22 names its two V8 snapshots by architecture. */
export function mergeElectronArchives(x64: Uint8Array, arm64: Uint8Array) {
  const sources = [unpackProject(x64), unpackProject(arm64)];
  const metadata = [permissions(x64), permissions(arm64)];
  const upstream: Record<string, Uint8Array> = Object.create(null), modes: ReturnType<typeof permissions> = new Map();
  for (const path of new Set([...Object.keys(sources[0]), ...Object.keys(sources[1])])) {
    if (path.endsWith('/') || staleSignature(path)) continue;
    const a = sources[0][path], b = sources[1][path], left = metadata[0].get(path), right = metadata[1].get(path);
    if (!a || !b) {
      const index = a ? 0 : 1, mode = (left || right)?.attrs;
      if (path !== snapshot + (index === 0 ? 'x86_64' : 'arm64') + '.bin' ||
          (mode! >>> 16 & 0o170000) !== 0o100000) invalid(path);
      upstream[path] = a || b; modes.set(path, (left || right)!); continue;
    }
    if (!left || !right || left.os !== right.os || left.attrs !== right.attrs) return invalid(path);
    // Symbolic links are compared as data, never opened or followed.
    const regular = (left.attrs >>> 16 & 0o170000) === 0o100000;
    if (regular && (isMachO(a) || isMachO(b))) upstream[path] = universalMachO(a, b);
    else {
      if (!same(a, b)) invalid(path);
      upstream[path] = a;
    }
    modes.set(path, left);
    // Allow processed thin buffers to be reclaimed before assembling the next pair.
    delete sources[0][path]; delete sources[1][path];
  }
  return {upstream, modes};
}
