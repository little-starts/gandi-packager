import {createRequire} from 'node:module';
import {readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, lstatSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {verifyRuntimeDependencies, linkRuntimeDependencies} from './dependencies.mjs';
import {preserveBitmapResolution} from './bitmap-resolution.mjs';
import {retainCompilerMedia} from './compiler-media.mjs';
import {labelCompilerAssets} from './compiler-assets.mjs';
import {preserveCompilerTreeHooks} from './compiler-tree-hooks.mjs';
import {normalizeLegacyImports} from './legacy-imports.mjs';
import {limitSVGTextureDimension} from './texture-dimension.mjs';
import {monitorNameHelpers} from './monitor-helpers.mjs';
import {preserveLocalExtensionURL,accelerateExtensionPreparation} from './extension-cache-url.mjs';
import {isolateStageTheme} from './stage-theme.mjs';
import {patchOpaqueSvgSandbox} from './svg-sandbox.mjs';

const packageRoot = fileURLToPath(new URL('../', import.meta.url));

/** Shared build mechanics; application entry/preludes are explicit trusted inputs. */
export async function buildGandiRuntime({root: rootInput, entry, compilerEntry, workerPreludeEntries = [], profileDirectory}) {
let viteBuild, esbuild;
try {
  ({build: viteBuild} = await import('vite'));
  ({build: esbuild} = await import('esbuild'));
} catch (error) {
  throw new Error(`Optional peer dependencies "vite" and "esbuild" are required to run buildGandiRuntime(): ${error?.message || error}`);
}
const root = rootInput instanceof URL ? fileURLToPath(rootInput) : path.resolve(rootInput);
const local = JSON.parse(readFileSync(path.join(root, 'runtime.local.json'), 'utf8'));
const lockFile = existsSync(path.join(root,'runtime.lock.json')) ? path.join(root,'runtime.lock.json') : path.join(packageRoot,'runtime.lock.json');
const lock = JSON.parse(readFileSync(lockFile, 'utf8'));
if (lock.commit !== local.commit) throw new Error('Run runtime:snapshot after changing the runtime pin.');
const source = local.snapshot;
const layout = lock.layout || (existsSync(path.join(source, 'packages/vm'))
  ? {vm: 'packages/vm', render: 'packages/render', editor: 'packages/editor', fx: 'packages/fx'}
  : {vm: 'scratch-vm', render: 'scratch-render', editor: 'gandi-gui-3.0', fx: 'gandi-engine'});
const vmPrefix = layout.vm.replaceAll('\\', '/');
if (lock.compiledRelease) {
  if (lock.compiledRelease.abi !== 'gandi-compiled-program-3') throw new Error('Unsupported compiled-release ABI in source lock.');
  const vmSource = readFileSync(path.join(source, `${vmPrefix}/src/virtual-machine.js`), 'utf8');
  for (const name of ['exportCompiledProgram', 'inspectCompiledRelease', 'trustCompiledProgramDigest']) {
    if (!vmSource.includes(`${name} (`)) throw new Error(`Pinned VM does not expose ${name}.`);
  }
}
const renderPrefix = layout.render.replaceAll('\\', '/');
const editorPrefix = layout.editor.replaceAll('\\', '/');
const dependencies = verifyRuntimeDependencies({root, local, profileDirectory});
linkRuntimeDependencies(local);
const resolveDependency = name => {
  for (const base of local.dependencyRoots) {
    try {
      const require = createRequire(path.join(path.dirname(base), 'package.json'));
      if (!name.endsWith('/')) {
        try {
          const metadataPath = require.resolve(`${name}/package.json`);
          const metadata = JSON.parse(readFileSync(metadataPath, 'utf8'));
          if (typeof metadata.browser === 'string') return path.resolve(path.dirname(metadataPath), metadata.browser);
        } catch {}
      }
      return require.resolve(name);
    } catch {}
  }
  throw new Error(`Missing runtime dependency: ${name}. Run pnpm runtime:deps.`);
};
const aliases = {
  '@gandi-ui/MonitorLayer': path.join(source, `${editorPrefix}/src/stage/MonitorLayer.tsx`),
  '@gandi-ui/Question': path.join(source, `${editorPrefix}/src/stage/Question.tsx`),
  '@gandi-ui/Toasts': path.join(source, `${editorPrefix}/src/ui/Toasts.tsx`),
  '@gandi-ui/theme.css': path.join(source, `${editorPrefix}/src/theme.css`),
  '@/vm/engine': path.join(packageRoot, 'src/gandi-ui-engine.ts'),
  '@/vm/question': path.join(source, `${editorPrefix}/src/vm/question.ts`),
  '@/vm/displayName': path.join(source, `${editorPrefix}/src/vm/displayName.ts`),
  '@/blocks/variables': path.join(source, `${editorPrefix}/src/blocks/variables.ts`),
  // The pure translation core does not load editor settings/localStorage in the opaque game frame.
  '@/i18n': path.join(source, `${editorPrefix}/src/i18n/core.ts`),
  '@/ui/ContextMenu': path.join(source, `${editorPrefix}/src/ui/ContextMenu.tsx`),
  '@/ui/toast': path.join(source, `${editorPrefix}/src/ui/toast.ts`),
  '@/ui/useVirtualRows': path.join(source, `${editorPrefix}/src/ui/useVirtualRows.ts`),
  '@/plugins/contributions': path.join(packageRoot, 'src/editor-menu-contributions.ts'),
  '@/dock/tearOffBridge': path.join(packageRoot, 'src/tear-off-bridge.ts'),
  'scratch-vm': path.join(source, `${vmPrefix}/src/index.js`),
  'hull.js': path.join(packageRoot, 'third-party/hull/hull.cjs'),
  'scratch-render': path.join(source, `${renderPrefix}/src/index.js`),
  'scratch-storage': resolveDependency('scratch-storage'),
  'scratch-audio': resolveDependency('scratch-audio'),
  'scratch-svg-renderer': resolveDependency('@turbowarp/scratch-svg-renderer'),
  'scratch-render-fonts': resolveDependency('scratch-render-fonts'),
  '@gandi-vm/costume-metadata': path.join(source, `${vmPrefix}/src/serialization/tw-costume-import-export.js`),
  three: resolveDependency('three'),
  'lz-string': resolveDependency('lz-string'),
  buffer: resolveDependency('buffer/'),
  url: resolveDependency('url/'),
};
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const inputs = new Map();
const record = file => {
  const bytes = readFileSync(file);
  inputs.set(file.replaceAll('\\', '/'), hash(bytes));
  return bytes;
};

function embedUnicodeTables(code, filename) {
  if (!/[\\/](linebreak|grapheme-breaker)[\\/]/.test(filename)) return code;
  return code.replace(/\b\w+\.readFileSync\(\s*__dirname\s*\+\s*(['"])([^'"]+)\1\s*(?:,\s*['"](base64|utf8)['"]\s*)?\)/g,
    (_, quote, relative, encoding) => {
      const data = record(path.join(path.dirname(filename), relative));
      return encoding ? JSON.stringify(data.toString(encoding)) : `require('buffer').Buffer.from(${JSON.stringify(data.toString('base64'))}, 'base64')`;
    });
}

const workerCache = new Map();
const captureWorker = result => {
  for (const filename of Object.keys(result.metafile.inputs)) record(path.resolve(root, filename));
  return result.outputFiles[0].text;
};
const bridgePrelude = captureWorker(await esbuild({entryPoints:[createRequire(import.meta.url).resolve('@gandi-packager/player/bridge-v2-worker')],
  absWorkingDir:root,metafile:true,bundle:true,write:false,platform:'browser',format:'iife',target:'es2020',minify:true}));
const extraPreludes = (await Promise.all(workerPreludeEntries.map(entryPoint => esbuild({entryPoints:[path.resolve(root,entryPoint)],
  absWorkingDir:root,metafile:true,bundle:true,write:false,platform:'browser',format:'iife',target:'es2020',minify:true})))).map(captureWorker).join('\n');
async function workerCode(filename) {
  if (!workerCache.has(filename)) workerCache.set(filename, (async () => {
    const built = await esbuild({entryPoints: [filename], absWorkingDir:root, metafile:true, bundle: true, write: false, platform: 'browser', format: 'iife',
      target: 'es2020', minify: true, alias: aliases,
      define: {global: 'globalThis', 'process.env.NODE_ENV': '"production"'},
      loader: {'.svg': 'dataurl', '.png': 'dataurl', '.mp3': 'dataurl', '.glsl': 'text', '.vert': 'text', '.frag': 'text'},
      plugins: [{name: 'runtime-worker-imports', setup(build) {
        build.onLoad({filter: /[\\/](?:scratch-render|packages[\\/]render)[\\/]src[\\/]util[\\/]text-wrapper\.js$/}, args => ({contents: normalizeLegacyImports(record(args.path).toString('utf8')), loader: 'js'}));
        build.onLoad({filter: /[\\/]@turbowarp[\\/]scratch-svg-renderer[\\/]src[\\/]tw-svg-sandbox\.js$/}, args => ({contents: patchOpaqueSvgSandbox(record(args.path).toString('utf8')), loader: 'js'}));
        build.onResolve({filter: /!/}, args => ({path: path.resolve(args.resolveDir, args.path.split('!').pop()), namespace: 'legacy-asset', pluginData: args.path}));
        build.onLoad({filter: /.*/, namespace: 'legacy-asset'}, async args => ({contents: await loaderModule(args.pluginData, args.path), loader: 'js', resolveDir: path.dirname(args.path)}));
        build.onLoad({filter: /[\\/](linebreak|grapheme-breaker)[\\/].*\.js$/}, args => ({contents: embedUnicodeTables(record(args.path).toString('utf8'), args.path), loader: 'js'}));
      }}]
    });
    // Legacy asset loaders record their actual files when loading the virtual module.
    const realInputs = Object.keys(built.metafile.inputs).filter(name => !name.startsWith('legacy-asset:'));
    for (const name of realInputs) record(path.resolve(root, name));
    return built.outputFiles[0].text;
  })());
  return workerCache.get(filename);
}

async function loaderModule(request, filename) {
  if (request.includes('base64-loader!')) return `export default ${JSON.stringify(record(filename).toString('base64'))};`;
  if (request.includes('raw-loader!')) return `export default ${JSON.stringify(record(filename).toString('utf8'))};`;
  const resolved = existsSync(filename) ? filename : `${filename}.js`;
  if (request.includes('worker-loader')) {
    const code = await workerCode(resolved);
    // Chromium can resolve an opaque-origin worker URL after its constructor returns.
    // Keep the URL alive until the worker has loaded, failed, or been terminated.
    return `const source = ${JSON.stringify(code)}, extra = ${JSON.stringify(extraPreludes)}, bridge = ${JSON.stringify(bridgePrelude)}; export default class ExtensionWorker extends Worker {
      constructor() {
        const url = URL.createObjectURL(new Blob([globalThis.blockBridgeV2Workers ? bridge : '',extra,source], {type:'text/javascript'})); super(url);
        this.stopBridge = globalThis.blockBridgeV2Workers ? globalThis.blockBridgeV2Workers.attachWorker(this) : () => {};
        let released = false;
        this.releaseSource = () => {if (released) return; released = true; URL.revokeObjectURL(url); this.removeEventListener('message', this.releaseSource); this.removeEventListener('error', this.releaseSource);};
        this.addEventListener('message', this.releaseSource); this.addEventListener('error', this.releaseSource);
      }
      terminate() {this.stopBridge(); this.releaseSource(); super.terminate();}
    }`;
  }
  if (request.includes('load-script-as-plain-text')) return `export default ${JSON.stringify(await workerCode(resolved))};`;
  throw new Error(`Unsupported dependency loader: ${request}`);
}

const virtual = new Map();
const dependencyPlugin = {
  name: 'independent-runtime-dependency-adapter', enforce: 'pre',
  async resolveId(request, importer) {
    if (!importer || !request.includes('!')) return null;
    const resource = request.slice(request.lastIndexOf('!') + 1);
    if (request.includes('ify-loader')) return this.resolve(resource, importer, {skipSelf: true});
    const resolved = path.resolve(path.dirname(importer.replace(/^\0/, '').split('?')[0]), resource);
    // Absolute checkout paths must not affect generated JavaScript identifiers.
    const loaders = request.slice(0, request.lastIndexOf('!') + 1);
    const resourceKey = path.relative(root, resolved).replaceAll('\\', '/');
    const id = `\0runtime-resource:${hash(`${loaders}:${resourceKey}`)}`;
    virtual.set(id, {request, resolved});
    return id;
  },
  async load(id) {
    const entry = virtual.get(id);
    if (entry) return loaderModule(entry.request, entry.resolved);
  },
  transform(code, id) {
    if (id.startsWith('\0') || id.includes('?') || !existsSync(id) || !lstatSync(id).isFile()) return null;
    // Vite can pass an already generated data-URL module for a binary asset.
    // Provenance records the file bytes, not that intermediate JavaScript.
    record(id);
    const normalizedId = id.replaceAll('\\', '/');
    if (normalizedId.endsWith(`/${editorPrefix}/src/theme.css`)) return {code: isolateStageTheme(code), map: null};
    if (normalizedId.endsWith(`/${editorPrefix}/src/blocks/variables.ts`)) return {code: monitorNameHelpers(code), map: null};
    if (normalizedId.endsWith(`/${vmPrefix}/src/import/load-costume.js`)) return {code: retainCompilerMedia(preserveBitmapResolution(code),'costume'), map: null};
    if (normalizedId.endsWith(`/${vmPrefix}/src/import/load-sound.js`)) return {code: retainCompilerMedia(code,'sound'), map: null};
    if (normalizedId.endsWith(`/${vmPrefix}/src/serialization/sb3.js`)) return {code: labelCompilerAssets(code), map: null};
    if (normalizedId.endsWith(`/${vmPrefix}/src/compiler/irgen.js`)) return {code: preserveCompilerTreeHooks(code), map: null};
    if (normalizedId.endsWith(`/${renderPrefix}/src/SVGSkin.js`)) return {code: limitSVGTextureDimension(code), map: null};
    if (normalizedId.endsWith('/@turbowarp/scratch-svg-renderer/src/tw-svg-sandbox.js')) return {code: patchOpaqueSvgSandbox(code), map: null};
    if (normalizedId.endsWith(`/${vmPrefix}/src/extension-support/extension-load-helper.js`)) return {code: accelerateExtensionPreparation(preserveLocalExtensionURL(code)), map: null};
    const transformed = embedUnicodeTables(normalizeLegacyImports(code), id);
    return transformed === code ? null : {code: transformed, map: null};
  }
};
const output = path.join(root, 'public/runtimes/gandi3');
const viteOptions = () => ({
  configFile: false, root, base: './', publicDir: false, plugins: [dependencyPlugin],
  esbuild: {jsx: 'automatic'},
  resolve: {alias: Object.entries(aliases).map(([find, replacement]) => ({find: new RegExp(`^${find.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`), replacement})), dedupe: ['react', 'react-dom']},
  define: {global: 'globalThis', 'process.env.NODE_ENV': '"production"', 'process.env.DEBUG': 'false'},
  build: {target: 'es2020', outDir: output, emptyOutDir: true, minify: 'esbuild',
    lib: {entry: entry ? path.resolve(root,entry) : path.join(packageRoot, 'src/default.ts'), name: 'Gandi3Player', formats: ['iife'], fileName: () => 'runtime.js', cssFileName: 'runtime'},
    commonjsOptions: {include: [/node_modules/, /hull\.cjs$/, /scratch-vm/, /scratch-render/, /packages[\\/]vm/, /packages[\\/]render/], transformMixedEsModules: true, requireReturnsDefault: 'auto'},
    rollupOptions: {output: {inlineDynamicImports: true}}
  }
});
await viteBuild(viteOptions());
if (lock.compiledRelease) {
  const compilerOptions = viteOptions();
  compilerOptions.build.emptyOutDir = false;
  compilerOptions.build.lib = {entry: compilerEntry ? path.resolve(root, compilerEntry) : path.join(packageRoot, 'src/compiler-tool.ts'), name: 'Gandi3Compiler', formats: ['iife'], fileName: () => 'compiler-tool.js', cssFileName: 'compiler-tool'};
  await viteBuild(compilerOptions);
}
record(path.join(packageRoot, 'build/bitmap-resolution.mjs'));
record(path.join(packageRoot, 'build/compiler-media.mjs'));
record(path.join(packageRoot, 'build/compiler-assets.mjs'));
record(path.join(packageRoot, 'build/compiler-tree-hooks.mjs'));
record(path.join(packageRoot, 'build/legacy-imports.mjs'));
record(path.join(packageRoot, 'build/texture-dimension.mjs'));
record(path.join(packageRoot, 'build/monitor-helpers.mjs'));
record(path.join(packageRoot, 'build/extension-cache-url.mjs'));
record(path.join(packageRoot, 'build/svg-sandbox.mjs'));
// Preserve the exact fixed-version bundles; never execute them in the builder.
for(const name of ['gandi-lighting.js','gandi-particles.js','gandi-physics.js']) {
  writeFileSync(path.join(output,name),record(path.join(source,`${editorPrefix}/public/engine`,name)));
}
// esbuild discovers the workspace tsconfig for source entries but not for an
// installed node_modules entry. Keep this standalone executable identical in both.
const costumeToolCode = await workerCode(path.join(packageRoot, 'src/costume-tool.ts'));
writeFileSync(path.join(output, 'costume-tool.js'), '"use strict";' + costumeToolCode.replace(/^"use strict";/, ''));
const files = readdirSync(output).filter(name => name !== 'manifest.json').map(name => ({
  path: name, sha256: hash(readFileSync(path.join(output, name))), mediaType: name.endsWith('.css') ? 'text/css' : 'text/javascript'
}));
const hullNotice = ['SOURCE.txt', 'LICENSE'].map(name => readFileSync(path.join(packageRoot, 'third-party/hull', name), 'utf8')).join('\n\n');
// A pin explicitly listing notices must not silently lose any of them. Retain
// the legacy default for caller-supplied locks that predate this list.
const fxNotices = lock.repository === 'https://github.com/kukemc/gandi3' &&
  lock.commit === '6046f9871ed9af6707b1e1a70e0d2f590e0b7dec'
  ? record(path.join(packageRoot, 'third-party/gandi-fx/NOTICES.txt')).toString('utf8').trimEnd()
  : '';
const upstreamNotices = (lock.notices ?? [
  {component: 'VM license', path: `${vmPrefix}/LICENSE`},
  ...(existsSync(path.join(source, editorPrefix, 'LICENSE'))
    ? [{component: 'Editor stage UI license', path: `${editorPrefix}/LICENSE`}] : []),
]).map(({component, path: relative}) => {
  if (typeof component !== 'string' || typeof relative !== 'string' ||
      !relative.split('/').every(part => /^[A-Za-z0-9_.-]+$/.test(part) && part !== '.' && part !== '..')) {
    throw new Error('Invalid runtime notice file in runtime lock.');
  }
  return `${component} (${relative}):\n\n${record(path.join(source, relative)).toString('utf8').trimEnd()}`;
}).join('\n\n');
const manifest = {schemaVersion: 1, id: 'gandi3', version: lock.commit,
  source: {repository: lock.repository, commit: lock.commit}, entry: 'runtime.js',
  capabilities: ['scenes', 'library', 'tilemap', 'bundled-engines', 'execution-options', 'virtual-controls', 'costume-baking', 'costume-texture-limit', 'costume-preloading', 'window-behavior', 'packaged-runtime', 'player-stage-dom', 'worker-bridge-v2'], tools: {costumes: 'costume-tool.js'}, files,
  notices: `Gandi 3 runtime and original ${editorPrefix} stage UI dependencies; source ${lock.repository} at ${lock.commit}.\n${lock.licenseReview}\n\n${upstreamNotices}\n\n${fxNotices ? `${fxNotices}\n\n` : ''}${hullNotice}`,
  distribution: 'review-required'};
if (lock.compiledRelease) {
  manifest.capabilities.push('precompiled');
  manifest.compiledRelease = {abi: lock.compiledRelease.abi, vmRevision: 'sha256:' + files.find(file => file.path === 'runtime.js').sha256};
  manifest.tools.compiler = 'compiler-tool.js';
}
writeFileSync(path.join(output, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
mkdirSync(path.join(root, '.local'), {recursive: true});
writeFileSync(path.join(root, '.local/runtime-build-inputs.json'), JSON.stringify({commit: lock.commit, entry: entry || 'generic', workerPreludeEntries, dependencies, files: Object.fromEntries(inputs)}, null, 2));
console.log(`Built ${files.length} runtime files from ${lock.commit}; license review pending.`);
return manifest;
}
