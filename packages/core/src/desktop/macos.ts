import {DOMParser, XMLSerializer, onWarningStopParsing} from '@xmldom/xmldom';
import type {ApplicationIcon} from '../application-icon';
import {PackagerError} from '../errors';
import {sha256, text, utf8} from '../bytes';
import license from '../../third-party/xmldom/LICENSE?raw';
import {decodeApplicationIcon, encodeIconPNG, squareIcon} from './icon-raster';

export const macOSDependencyNotices = `@xmldom/xmldom 0.9.12 (authoring tool only)\n${license}`;

const helpers = ['', ' (GPU)', ' (Plugin)', ' (Renderer)'];
const main = 'Electron.app/Contents/';
const invalid = (): never => {throw new PackagerError('DESKTOP_LAYOUT', 'Invalid macOS Electron application bundle.');};

/** Modify top-level property-list values, preserving nested dictionaries and types. */
export function macOSPlist(bytes: Uint8Array, values: Record<string, string>, remove: string[] = []): Uint8Array {
  if (bytes.length > 1024 * 1024) invalid();
  try {
    const document = new DOMParser({onError: onWarningStopParsing}).parseFromString(text(bytes), 'application/xml');
    const plist = document.documentElement;
    if (!plist || plist.tagName !== 'plist') return invalid();
    const roots = Array.from(plist.childNodes).filter(node => node.nodeType === 1);
    if (roots.length !== 1 || roots[0].nodeName !== 'dict') invalid();
    const root = roots[0], entries = Array.from(root.childNodes).filter(node => node.nodeType === 1);
    const known = new Map<string, typeof entries[number]>();
    if (entries.length % 2) invalid();
    for (let i = 0; i < entries.length; i += 2) {
      const key = entries[i].textContent || '';
      if (entries[i].nodeName !== 'key' || known.has(key)) invalid();
      known.set(key, entries[i + 1]);
      if (remove.includes(key)) {root.removeChild(entries[i]); root.removeChild(entries[i + 1]);}
    }
    for (const [key, value] of Object.entries(values)) {
      for (const character of value) {
        const code = character.codePointAt(0)!;
        if (code < 32 && ![9, 10, 13].includes(code) || code >= 0xd800 && code <= 0xdfff || code === 0xfffe || code === 0xffff) {
          throw new PackagerError('DESKTOP_SETTINGS', 'Application metadata contains invalid XML text.');
        }
      }
      const element = document.createElement('string'); element.appendChild(document.createTextNode(value));
      if (known.has(key)) root.replaceChild(element, known.get(key)!);
      else {const entry = document.createElement('key'); entry.appendChild(document.createTextNode(key)); root.appendChild(entry); root.appendChild(element);}
    }
    return utf8.encode(new XMLSerializer().serializeToString(document));
  } catch (error) {
    if (error instanceof PackagerError) throw error;
    return invalid();
  }
}

export function macOSReadme(name: string): Uint8Array {
  const quoted = "'" + (name + '.app').replace(/'/g, "'\"'\"'") + "'";
  return utf8.encode([
    'macOS Electron application — manual acceptance pending',
    '',
    'Extract this ZIP with a tool that preserves Unix executable permissions and symbolic links.',
    'The .app was assembled from the checksum-verified official Electron archive.',
    'Application metadata has changed. This is not a Developer ID signed or notarized distribution.',
    'On your Mac, from this directory, locally sign your test application before launch:',
    '',
    'codesign --force --deep --sign - -- ' + quoted,
    'codesign --verify --deep --strict --verbose=2 -- ' + quoted,
    '',
    'Test startup, original Gandi controls, full-window game/corner menu, sound, resize and input.',
    'Trusted integrations and application updates are currently unavailable on this target.',
    'The producer has not launched or accepted this application on a Mac.',
    'Keep the bundled Electron/Chromium and runtime license notices when redistributing.',
    '', macOSDependencyNotices, ''
  ].join('\n'));
}

/** PNG-backed ICNS elements; no upstream icon generator or native process. */
export function macOSIcon(icon: ApplicationIcon): Uint8Array {
  const raster=decodeApplicationIcon(icon);
  const chunks=Object.entries({16:'icp4',32:'icp5',64:'icp6',128:'ic07',256:'ic08',512:'ic09',1024:'ic10'}).map(([dimension,type])=>{
    const size=Number(dimension);
    const png=icon.data[0]===137&&raster.width===size&&raster.height===size?icon.data:encodeIconPNG(squareIcon(raster,size));
    return {type,png};
  });
  const result = new Uint8Array(8+chunks.reduce((sum,{png})=>sum+8+png.length,0)), view = new DataView(result.buffer);
  result.set(utf8.encode('icns')); view.setUint32(4, result.length);
  let offset=8;
  for(const {type,png} of chunks){result.set(utf8.encode(type),offset);view.setUint32(offset+4,8+png.length);result.set(png,offset+8);offset+=8+png.length;}
  return result;
}

/** Bundle layout only. The shared host/game and upstream framework remain intact. */
export async function macOSLayout(upstream: Record<string, Uint8Array>, name: string, title: string, version: string, icon: boolean) {
  const identifier = 'org.gandipackager.app' + (await sha256(utf8.encode(name))).slice(0, 24);
  const root = `${name}.app/Contents/`;
  const bundleVersion = version.split('-')[0];
  const replacements = new Map<string, Uint8Array>();
  const originalExecutable = main + 'MacOS/Electron';
  if (!upstream[originalExecutable] || !upstream[main + 'Info.plist']) invalid();
  replacements.set(main + 'Info.plist', macOSPlist(upstream[main + 'Info.plist'], {
    CFBundleExecutable: name, CFBundleName: name, CFBundleDisplayName: title,
    CFBundleIdentifier: identifier, CFBundleVersion: bundleVersion, CFBundleShortVersionString: bundleVersion,
    ...(icon ? {CFBundleIconFile: 'application.icns'} : {})
  }, ['ElectronAsarIntegrity']));
  for (const suffix of helpers) {
    const base = main + `Frameworks/Electron Helper${suffix}.app/Contents/`;
    if (!upstream[base + `MacOS/Electron Helper${suffix}`] || !upstream[base + 'Info.plist']) invalid();
    replacements.set(base + 'Info.plist', macOSPlist(upstream[base + 'Info.plist'], {
      CFBundleExecutable: `${name} Helper${suffix}`, CFBundleName: `${name} Helper${suffix}`,
      CFBundleDisplayName: `${title} Helper${suffix}`, CFBundleVersion: bundleVersion, CFBundleShortVersionString: bundleVersion,
      CFBundleIdentifier: identifier + '.helper' + (suffix ? '.' + suffix.slice(2, -1).toLowerCase() : '')
    }));
  }
  return {
    originalExecutable, executable: root + 'MacOS/' + name, applicationPrefix: root + 'Resources/app/',
    iconPath: root + 'Resources/application.icns', replacements,
    skip: (file: string) => file === main + 'Resources/default_app.asar' ||
      /\.app\/Contents\/_CodeSignature\//.test(file),
    rename(file: string) {
      if (!file.startsWith(main)) return file;
      let relative = file.slice(main.length);
      if (relative === 'MacOS/Electron') relative = 'MacOS/' + name;
      for (const suffix of helpers) {
        const helper = `Frameworks/Electron Helper${suffix}.app/Contents/`;
        if (relative.startsWith(helper)) {
          const tail = relative.slice(helper.length);
          relative = `Frameworks/${name} Helper${suffix}.app/Contents/` + (tail === `MacOS/Electron Helper${suffix}` ? `MacOS/${name} Helper${suffix}` : tail);
          break;
        }
      }
      return root + relative;
    }
  };
}
