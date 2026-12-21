import {parse, parseFragment, serialize, defaultTreeAdapter as tree, html as htmlConstants, type DefaultTreeAdapterMap} from 'parse5';
import {base64, safePath, sha256, utf8} from './bytes';
import type {PackagedResource, PackagerPlugin, PreparedProject, SiteInjection} from './types';
import {PackagerError} from './errors';
import hostScript from '../../player/dist/host.js?raw';
import hostStyle from '../../player/dist/host.css?raw';
import resourceNotices from '../../player/third-party/resource-NOTICES.txt?raw';
import databaseNotices from '../../player/third-party/fake-indexeddb/SOURCE.txt?raw';
import databaseLicense from '../../player/third-party/fake-indexeddb/LICENSE?raw';
import bootstrapScript from '../../player/dist/bootstrap.js?raw';
import {validateApplicationIcon} from './application-icon';
import {runtimeProjectFiles} from './project-layout';

export const outputNotices = (project: PreparedProject) => `${project.runtime.manifest.notices}\n\n${resourceNotices}\n\n${databaseNotices}\n\n${databaseLicense}`;

type Element = DefaultTreeAdapterMap['element'];
const htmlNamespace = htmlConstants.NS.HTML;
const create = (name: string, attributes: Record<string, string> = {}) => tree.createElement(name, htmlNamespace,
  Object.entries(attributes).map(([name, value]) => ({name, value})));
const content = (name: string, value: string, attributes: Record<string, string> = {}) => {
  const node = create(name, attributes); tree.insertText(node, value); return node;
};
const escapeJSON = (value: unknown) => JSON.stringify(value).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

function appendFragment(parent: Element, markup: string): void {
  const fragment = parseFragment(markup);
  for (const child of [...fragment.childNodes]) tree.appendChild(parent, child);
}

/** One structural serializer serves inline and directory outputs. */
function gameDocument(project: PreparedProject, payload: {resource:string} | {files:Array<{name:string;resource:string}>}, guestScript?: string): string {
  const document = parse('<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body></body></html>');
  const html = document.childNodes.find(node => 'tagName' in node && node.tagName === 'html') as Element;
  const head = html.childNodes.find(node => 'tagName' in node && node.tagName === 'head') as Element;
  const body = html.childNodes.find(node => 'tagName' in node && node.tagName === 'body') as Element;
  tree.appendChild(head, content('title', project.options.title));
  tree.appendChild(head, content('style', 'html,body,#player-root{margin:0;width:100%;height:100%;overflow:hidden;background:#000}'));
  tree.appendChild(body, create('main', {id: 'player-root'}));
  const manifest = project.runtime.manifest;
  const config = {
    schemaVersion: 1, embedded: true, presentation: project.presentation, runtime: {id: manifest.id, version: manifest.version, ...(manifest.compiledRelease?{compiledRelease:manifest.compiledRelease}:{})},
    ...(project.compiledProgram?{compiledProgram:project.compiledProgram}:{}),
    player: project.options, virtualControls: project.virtualControls, preloadCostumes: project.preloadCostumes,
    project: payload, entry: manifest.entry,
    styles: [...project.runtime.files, ...project.extraFiles].filter(file => file.path.endsWith('.css')).map(file => file.path),
    notices: manifest.notices
  };
  tree.appendChild(body, content('script', escapeJSON(config), {id: 'gandi-packager-config', type: 'application/json'}));
  // Bootstrap executes inside the opaque guest, then requests the packaged VM.
  if (guestScript) tree.appendChild(body, create('script', {src: `data:text/javascript;base64,${base64(utf8.encode(guestScript))}`}));
  tree.appendChild(body, create('script', {src: `data:text/javascript;base64,${base64(utf8.encode(bootstrapScript))}`}));
  tree.appendChild(body, content('noscript', 'JavaScript is required to run this project.'));
  return serialize(document);
}

/** Only the player host runs in the outer document. VM code runs at an opaque origin. */
export async function webOutput(
  project: PreparedProject,
  mode: 'html' | 'zip' | 'zip-one-asset',
  desktop = false,
  gameFile = false,
  plugins: PackagerPlugin[] = [],
  signal?: AbortSignal,
  storageNamespace?: string,
  integration?: {guestScript?: string; hostScript?: string; metadata?: unknown}
) {
  if (gameFile && !desktop) throw new PackagerError('DESKTOP_TARGET', 'A separate game document requires a desktop target.');
  const inject: SiteInjection | undefined = project.inject;
  const inline = mode === 'html';
  const resources: PackagedResource[] = [];
  const files: Record<string, Uint8Array> = Object.create(null);
  const reserved = new Set(['index.html', 'THIRD_PARTY_NOTICES.txt', 'runtime-manifest.json']);
  const add = async (path: string, data: Uint8Array, mediaType = 'application/octet-stream') => {
    safePath(path);
    if (reserved.has(path) || Object.hasOwn(files, path)) throw new PackagerError('OUTPUT_COLLISION', `Duplicate output path: ${path}`);
    files[path] = data;
    resources.push({path, sha256: await sha256(data), mediaType, ...(inline ? {data: base64(data)} : {url: path.split('/').map(encodeURIComponent).join('/')})});
  };
  let payload: {resource: string} | {files: Array<{name: string; resource: string}>};
  if (mode === 'zip' && project.project.json && project.project.projectPath) {
    const entries = runtimeProjectFiles(project.project);
    const projectFiles = [];
    for (const [name, data] of entries) {const resource = `project/${safePath(name)}`; await add(resource, data); projectFiles.push({name, resource});}
    payload = {files: projectFiles};
  } else {
    const path = project.project.format === 'sb1' ? (project.project.json ? 'project.sb2' : 'project.sb') : 'project.sb3';
    await add(path, project.archive, 'application/zip'); payload = {resource: path};
  }
  const mime: Record<string, string> = {js: 'text/javascript', css: 'text/css', json: 'application/json', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', woff: 'font/woff', woff2: 'font/woff2', wasm: 'application/wasm', txt: 'text/plain'};
  const toolPaths = new Set(Object.values(project.runtime.manifest.tools || {}));
  for (const file of [...project.runtime.files.filter(file => !toolPaths.has(file.path)), ...project.extraFiles]) {
    await add(file.path, file.data, file.mediaType || mime[file.path.split('.').pop()!.toLowerCase()] || 'application/octet-stream');
  }
  if (!Object.hasOwn(files, project.runtime.manifest.entry)) throw new PackagerError('RUNTIME_ENTRY', 'Runtime entry is missing.');
  const game = gameDocument(project, payload, integration?.guestScript);
  if (gameFile) await add('game.html', utf8.encode(game), 'text/html');
  const doc = parse('<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body></body></html>');
  const html = doc.childNodes.find(node => 'tagName' in node && node.tagName === 'html') as Element;
  const head = html.childNodes.find(node => 'tagName' in node && node.tagName === 'head') as Element;
  const body = html.childNodes.find(node => 'tagName' in node && node.tagName === 'body') as Element;
  tree.appendChild(head, content('title', project.options.title));
  tree.appendChild(head, content('style', `html,body,#player-root{margin:0;width:100%;height:100%;overflow:hidden;background:${project.loadingScreen?.intro === 'unity' ? '#000' : '#2c2c36'}}`));
  tree.appendChild(head, create('link', {rel: 'stylesheet', href: `data:text/css;base64,${base64(new TextEncoder().encode(hostStyle))}`}));
  if (project.icon) {
    const icon = validateApplicationIcon(project.icon.data);
    tree.appendChild(head, create('link', {rel: 'icon', type: icon.mediaType, href: `data:${icon.mediaType};base64,${base64(icon.data)}`}));
  }
  for (const css of inject?.styles || []) tree.appendChild(head, content('style', css));
  if (inject?.headHtml) appendFragment(head, inject.headHtml);
  tree.appendChild(body, create('main', {id: 'player-root'}));
  tree.appendChild(body, content('script', escapeJSON({
    version: 1, title: project.options.title, width: project.options.width, height: project.options.height,
    storageNamespace: storageNamespace ?? await sha256(utf8.encode(JSON.stringify([project.runtime.manifest.id, project.options.title]))),
    resizeMode: project.options.resizeMode, interpolation: project.options.interpolation, showControls: project.options.showControls, showPauseButton: project.options.showPauseButton, closeWhenStopped: project.options.closeWhenStopped, autoplay: project.options.autoplay, loadingScreen: project.loadingScreen, ...(project.loadingBrand ? {loadingBrand: project.loadingBrand} : {}), presentation: project.presentation, presentationSource: project.presentationSource || 'default',
    ...(gameFile ? {gameFile: 'game.html'} : {gameDocument: game}), resources, notices: outputNotices(project), desktop
  }), {id: 'block-host-config', type: 'application/json'}));
  if (inject?.data) tree.appendChild(body, content('script', escapeJSON(inject.data), {id: 'gandi-packager-inject-data', type: 'application/json'}));
  for (const script of inject?.scripts || []) {
    tree.appendChild(body, create('script', {src: `data:text/javascript;base64,${base64(utf8.encode(script))}`}));
  }
  if (inject?.bodyHtml) appendFragment(body, inject.bodyHtml);
  if (integration?.metadata !== undefined) tree.appendChild(body, content('script', escapeJSON(integration.metadata), {id: 'block-integration-config', type: 'application/json'}));
  if (integration?.hostScript) tree.appendChild(body, create('script', {src: `data:text/javascript;base64,${base64(utf8.encode(integration.hostScript))}`}));
  tree.appendChild(body, create('script', {src: `data:text/javascript;base64,${base64(new TextEncoder().encode(hostScript))}`}));
  const document = serialize(doc);
  if (inline) {
    const outFiles: Record<string, Uint8Array> = Object.assign(Object.create(null), {'index.html': utf8.encode(document)});
    for (const plugin of plugins) await plugin.transformSite?.(outFiles, {project, mode, desktop, signal});
    const finalHtml = outFiles['index.html'] ? new TextDecoder().decode(outFiles['index.html']) : document;
    return {document: finalHtml, files: outFiles};
  }
  files['index.html'] = utf8.encode(document);
  files['THIRD_PARTY_NOTICES.txt'] = utf8.encode(outputNotices(project));
  const {tools, ...distributionManifest} = project.runtime.manifest;
  files['runtime-manifest.json'] = utf8.encode(JSON.stringify({...distributionManifest, files: distributionManifest.files.filter(file => !toolPaths.has(file.path))}, null, 2));
  if (inject?.files) {
    for (const [filePath, value] of Object.entries(inject.files)) {
      safePath(filePath);
      files[filePath] = typeof value === 'string' ? utf8.encode(value) : value;
    }
  }
  for (const plugin of plugins) await plugin.transformSite?.(files, {project, mode, desktop, signal});
  return {document: files['index.html'] ? new TextDecoder().decode(files['index.html']) : document, files};
}
