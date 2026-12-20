import {build} from 'vite';
import react from '@vitejs/plugin-react';
import {execFileSync} from 'node:child_process';
import {readFileSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const mode = process.argv[2] || 'packages';

const projectWorkerNotices = [
  'packages/core/third-party/fflate/LICENSE',
  'packages/core/third-party/audio-SOURCES.txt',
  'packages/core/third-party/minimp3-wasm/LICENSE',
  'packages/core/third-party/minimp3-wasm/minimp3-LICENSE',
  'packages/core/third-party/modplayjs/LICENSE',
  'packages/core/third-party/modplayjs/NOTICE',
  'packages/core/third-party/sb1/SOURCES.txt',
  'packages/core/third-party/sb1/converter-LICENSE',
  'packages/core/third-party/sb1/js-md5-LICENSE',
  'packages/core/third-party/sb1/minilog-LICENSE',
  'packages/core/third-party/sb1/text-encoding-LICENSE',
];

const CSS_BANNER = "import './style.css';\n";

function emitNodeEntry(pkgName) {
  return {
    name: `emit-node-entry-${pkgName}`,
    closeBundle() {
      const entry = path.resolve(root, `packages/${pkgName}/dist/index.js`);
      const code = readFileSync(entry, 'utf8');
      const withoutCss = code.replace(/(?:^|\r?\n)import\s*["']\.\/style\.css["'];?\r?\n?/g, '\n');
      if (withoutCss.includes('./style.css')) throw new Error(`Failed to strip CSS import for ${pkgName} node entry.`);
      writeFileSync(path.resolve(root, `packages/${pkgName}/dist/index.node.js`), withoutCss);
    },
  };
}

const runVite = config => build({configFile: false, root, publicDir: false, ...config});

async function buildRuntimeHelpers() {
  await runVite({
    build: {
      target: 'es2020',
      outDir: 'packages/core/dist',
      emptyOutDir: false,
      lib: {
        entry: {'runtime-helpers': 'packages/core/src/runtime-helpers.ts'},
        formats: ['es', 'cjs'],
        fileName: (format, entry) => `${entry}.${format === 'es' ? 'js' : 'cjs'}`,
      },
      rollupOptions: {external: ['fflate']},
    },
  });
}

async function buildNodeEntries() {
  await runVite({
    build: {
      target: 'es2022',
      outDir: 'packages/core/dist',
      emptyOutDir: false,
      lib: {
        entry: {
          node: 'packages/core/src/node-compiler.ts',
          webview2: 'packages/core/src/webview2.ts',
          android: 'packages/core/src/android.ts',
          'native-build': 'packages/core/src/native-build.ts',
        },
        formats: ['es', 'cjs'],
        fileName: (format, entry) => `${entry}.${format === 'es' ? 'js' : 'cjs'}`,
      },
      rollupOptions: {
        external: id => id.startsWith('node:') || ['terser', 'fflate', 'parse5'].includes(id),
      },
    },
  });
}

async function buildHostArtifacts() {
  await buildRuntimeHelpers();
  // The two authoring-compiler bundles are embedded by compiler-sandbox.ts and node-compiler.ts.
  await runVite({
    build: {
      target: 'es2020',
      outDir: 'packages/core/generated',
      emptyOutDir: false,
      lib: {entry: 'packages/player/src/compiler-bootstrap.ts', name: 'GandiCompilerBootstrap', formats: ['iife'], fileName: () => 'compiler-bootstrap.js'},
    },
  });
  await runVite({
    build: {
      target: 'es2020',
      outDir: 'packages/core/generated',
      emptyOutDir: false,
      lib: {entry: 'packages/core/src/compiler-browser.ts', name: 'GandiAuthoring', formats: ['iife'], fileName: () => 'compiler-client.js'},
    },
  });
  await runVite({
    build: {
      target: 'es2020',
      outDir: 'packages/core/generated',
      emptyOutDir: false,
      lib: {
        entry: 'packages/core/src/project-worker.ts',
        name: 'GandiPackagerProjectWorker',
        formats: ['iife'],
        fileName: () => 'project-worker.js',
      },
      rollupOptions: {
        output: {
          inlineDynamicImports: true,
          banner: '/*! ' + projectWorkerNotices.map(file => readFileSync(path.resolve(root, file), 'utf8')).join('\n\n') + '\n*/',
        },
      },
    },
  });
  await runVite({
    build: {
      target: 'es2020',
      outDir: 'packages/player/dist',
      emptyOutDir: false,
      lib: {
        entry: 'packages/player/src/host.ts',
        name: 'BlockPlayerHost',
        formats: ['iife'],
        fileName: () => 'host.js',
        cssFileName: 'host',
      },
      rollupOptions: {output: {inlineDynamicImports: true}},
    },
  });
  await runVite({
    build: {
      target: 'es2020',
      outDir: 'packages/player/dist',
      emptyOutDir: false,
      lib: {
        entry: 'packages/player/src/resource-bootstrap.ts',
        name: 'BlockResourceBootstrap',
        formats: ['iife'],
        fileName: () => 'bootstrap.js',
      },
      rollupOptions: {output: {inlineDynamicImports: true}},
    },
  });
  await buildNodeEntries();
}

async function buildAllPackages() {
  await buildHostArtifacts();
  execFileSync(process.execPath, [path.join(root, 'scripts/sync-core-webview2-assets.mjs')], {cwd: root, stdio: 'inherit'});
  await runVite({
    build: {
      target: 'es2020',
      outDir: 'packages/core/dist',
      lib: {
        entry: {
          index: 'packages/core/src/index.ts',
          errors: 'packages/core/src/errors.ts',
          'runtime-helpers': 'packages/core/src/runtime-helpers.ts',
        },
        formats: ['es', 'cjs'],
        fileName: (format, entry) => `${entry}.${format === 'es' ? 'js' : 'cjs'}`,
      },
      rollupOptions: {external: ['fflate', 'parse5', 'node-forge']},
    },
  });
  await buildNodeEntries();
  await runVite({
    plugins: [react(), emitNodeEntry('player')],
    build: {
      target: 'es2020',
      outDir: 'packages/player/dist',
      emptyOutDir: false,
      cssCodeSplit: false,
      lib: {
        entry: {
          index: 'packages/player/src/index.tsx',
          'bridge-v2-worker': 'packages/player/src/bridge-v2-worker.ts',
        },
        formats: ['es'],
        fileName: (_format, entry) => `${entry}.js`,
        cssFileName: 'style',
      },
      rollupOptions: {
        external: [/^react($|\/)/, /^react-dom($|\/)/, /^@gandi-packager\//, /^@noble\/hashes($|\/)/, /^fake-indexeddb($|\/)/, /^fflate($|\/)/],
        output: {banner: chunk => chunk.name === 'index' ? CSS_BANNER : ''},
      },
    },
  });
  await runVite({
    plugins: [react(), emitNodeEntry('ui')],
    build: {
      target: 'es2020',
      outDir: 'packages/ui/dist',
      cssCodeSplit: false,
      lib: {
        entry: {index: 'packages/ui/src/index.tsx'},
        formats: ['es'],
        fileName: (_format, entry) => `${entry}.js`,
        cssFileName: 'style',
      },
      rollupOptions: {
        external: [/^react($|\/)/, /^react-dom($|\/)/, /^@gandi-packager\//],
        output: {banner: chunk => chunk.name === 'index' ? CSS_BANNER : ''},
      },
    },
  });
}

if (mode === 'host') await buildHostArtifacts();
else if (mode === 'packages') await buildAllPackages();
else throw new Error(`Unknown build mode: ${mode}`);
