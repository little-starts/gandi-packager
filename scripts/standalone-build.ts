import {readFileSync, realpathSync} from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {zipSync} from 'fflate';
import {parse, serialize, defaultTreeAdapter as tree, html, type DefaultTreeAdapterMap} from 'parse5';
import type {Plugin} from 'vite';
import type {RuntimeManifest} from '../packages/core/src/types';
import {safePath} from '../packages/core/src/bytes';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = (file: string) => readFileSync(path.join(root, file), 'utf8');
const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

const publicRuntimeDirectory = path.join(root, 'public/runtimes/gandi3');
const publicRuntimeFiles = new Set(['runtime.js', 'runtime.css', 'costume-tool.js', 'compiler-tool.js', 'compiler-tool.css',
  'gandi-lighting.js', 'gandi-particles.js', 'gandi-physics.js']);

export function readStandaloneRuntime(directory: string, requirePublicRuntime = false) {
  const base = realpathSync(directory);
  const manifest = JSON.parse(readFileSync(path.join(base, 'manifest.json'), 'utf8').replace(/^\uFEFF/, '')) as RuntimeManifest;
  if (manifest.schemaVersion !== 1 || manifest.id !== 'gandi3' || !Array.isArray(manifest.files) || !manifest.files.length || typeof manifest.notices !== 'string') {
    throw new Error('The standalone tool requires an installed Gandi 3 runtime manifest.');
  }
  if (requirePublicRuntime && (manifest.entry !== 'runtime.js' || manifest.files.length !== publicRuntimeFiles.size ||
      manifest.files.some(file => !publicRuntimeFiles.has(file.path)) || manifest.tools?.costumes !== 'costume-tool.js' ||
      manifest.tools.compiler !== 'compiler-tool.js' || Object.keys(manifest.tools).length !== 2)) {
    throw new Error('Unexpected standalone runtime files or tools. Build the public runtime in a clean checkout.');
  }
  const files: Record<string, Uint8Array> = Object.create(null);
  for (const file of manifest.files) {
    safePath(file.path);
    if (Object.hasOwn(files, file.path)) throw new Error(`Duplicate runtime file: ${file.path}`);
    const resolved = realpathSync(path.join(base, file.path));
    if (!resolved.startsWith(base + path.sep)) throw new Error(`Runtime file leaves its directory: ${file.path}`);
    const bytes = readFileSync(resolved);
    if (digest(bytes) !== file.sha256) throw new Error(`Runtime checksum mismatch: ${file.path}`);
    files[file.path] = bytes;
  }
  if (!Object.hasOwn(files, manifest.entry)) throw new Error('Runtime entry is missing.');
  // Fixed timestamps make the embedded archive reproducible for identical inputs.
  const archive = zipSync(Object.fromEntries(Object.entries(files).map(([name, data]) => [name, [data, {mtime:new Date(1980, 0, 1)}]])), {level:9});
  return {manifest, archive};
}

function dependencyNotices() {
  const require = createRequire(import.meta.url);
  const license = (name: string, owner: NodeJS.Require = require) => {
    let directory = path.dirname(owner.resolve(name));
    while (directory !== path.dirname(directory)) {
      try {
        const metadata = JSON.parse(readFileSync(path.join(directory, 'package.json'), 'utf8'));
        if (metadata.name === name) {
          for (const file of ['LICENSE', 'LICENSE.txt', 'LICENSE.md']) {
            try {return `${name} ${metadata.version}\n${readFileSync(path.join(directory, file), 'utf8')}`;} catch {}
          }
          throw new Error(`Missing license for ${name}`);
        }
      } catch (error) {if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;}
      directory = path.dirname(directory);
    }
    throw new Error(`Cannot resolve license for ${name}`);
  };
  // Resolve transitive packages from their owning dependency with pnpm isolation.
  const entities = createRequire(require.resolve('parse5'));
  const scheduler = createRequire(require.resolve('react-dom'));
  const resources = createRequire(require.resolve('resedit'));
  return [read('LICENSE'), ...['react','react-dom','fflate','parse5'].map(name => license(name)),
    license('entities', entities), license('scheduler', scheduler),
    license('resedit'),license('pe-library',resources),
    read('packages/core/third-party/audio-SOURCES.txt'),read('packages/core/third-party/minimp3-wasm/LICENSE'),read('packages/core/third-party/minimp3-wasm/minimp3-LICENSE'),
    read('packages/core/third-party/modplayjs/LICENSE'),read('packages/core/third-party/modplayjs/NOTICE'),
    read('packages/player/third-party/resource-NOTICES.txt')].join('\n\n');
}

type Element = DefaultTreeAdapterMap['element'];
const element = (name: string, attributes: Record<string,string> = {}, value?: string) => {
  const node = tree.createElement(name, html.NS.HTML, Object.entries(attributes).map(([name,value]) => ({name,value})));
  if (value !== undefined) tree.insertText(node, value);
  return node;
};
const json = (value: unknown) => JSON.stringify(value).replace(/</g, '\\u003c');
const dataURL = (type: string, value: string) => `data:${type};base64,${Buffer.from(value).toString('base64')}`;

export function standaloneDocument(options: {script:string; styles:string[]; manifest:RuntimeManifest; archive:Uint8Array; notices:string}) {
  const document = parse(read('src/standalone-shell.html'));
  const htmlNode = document.childNodes.find(node => 'tagName' in node && node.tagName === 'html') as Element;
  const head = htmlNode.childNodes.find(node => 'tagName' in node && node.tagName === 'head') as Element;
  const body = htmlNode.childNodes.find(node => 'tagName' in node && node.tagName === 'body') as Element;
  for (const style of options.styles) tree.appendChild(head, element('link', {rel:'stylesheet',href:dataURL('text/css',style)}));
  tree.appendChild(head, element('style', {}, '.standalone-notices{max-width:1180px;margin:0 auto 32px;padding:0 28px}.standalone-notices summary{cursor:pointer}.standalone-notices pre{white-space:pre-wrap;overflow-wrap:anywhere;max-height:24rem;overflow:auto;font-size:12px}'));
  tree.appendChild(body, element('script', {id:'standalone-runtime-manifest',type:'application/json'}, json(options.manifest)));
  tree.appendChild(body, element('script', {id:'standalone-runtime-bytes',type:'application/octet-stream'}, Buffer.from(options.archive).toString('base64')));
  const notices = element('details', {class:'standalone-notices'});
  tree.appendChild(notices, element('summary', {}, '许可与来源 / Licenses and sources'));
  tree.appendChild(notices, element('pre', {}, `${options.notices}\n\n${options.manifest.notices}`));
  tree.appendChild(body, notices);
  // Classic bundled script works on file:// without module CORS or external assets.
  tree.appendChild(body, element('script', {src:dataURL('text/javascript',options.script)}));
  return serialize(document);
}

export function standalonePlugin(directory = publicRuntimeDirectory): Plugin {
  return {
    name:'gandi-packager-standalone',
    enforce:'post',
    generateBundle(_options, bundle) {
      const chunks = Object.values(bundle).filter(item => item.type === 'chunk');
      if (chunks.length !== 1 || chunks[0].imports.length || chunks[0].dynamicImports.length) throw new Error('Standalone tool must be a single bundled script.');
      const styles: string[] = [];
      for (const item of Object.values(bundle)) {
        if (item.type === 'asset') {
          if (!item.fileName.endsWith('.css')) throw new Error(`Standalone tool contains an external asset: ${item.fileName}`);
          styles.push(typeof item.source === 'string' ? item.source : Buffer.from(item.source).toString('utf8'));
        }
      }
      if (!styles.length) throw new Error('Standalone tool stylesheet was not emitted.');
      const runtime = readStandaloneRuntime(directory, directory === publicRuntimeDirectory);
      const source = standaloneDocument({script:chunks[0].code, styles, ...runtime, notices:dependencyNotices()});
      for (const key of Object.keys(bundle)) delete bundle[key];
      this.emitFile({type:'asset', fileName:'gandi-packager.html', source});
    }
  };
}
