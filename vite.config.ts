import {defineConfig} from 'vite';
import react from '@vitejs/plugin-react';
import {standalonePlugin} from './scripts/standalone-build';
import {nativeBuildServer} from './scripts/native-build-server';
import {fileURLToPath} from 'node:url';

export default defineConfig(({mode}) => {
  if (mode === 'standalone') {
    return {
      publicDir: false,
      plugins: [react(), standalonePlugin()],
      build: {
        target: 'es2020',
        outDir: 'standalone',
        cssCodeSplit: false,
        lib: {entry: 'src/standalone.tsx', formats: ['iife'], name: 'GandiPackagerStandalone', fileName: () => 'tool.js'},
        rollupOptions: {output: {inlineDynamicImports: true}}
      },
      define: {'process.env.NODE_ENV': JSON.stringify('production')}
    };
  }
  return {
    // The dev server also compiles WebView2 .exe and Android APK files for its own page.
    plugins: [react(), nativeBuildServer(fileURLToPath(new URL('.', import.meta.url)))],
    base: './',
    // Keep local runtimes and native binaries out of the source-only web build.
    build: {target: 'es2020', copyPublicDir: false},
    server: {host: '127.0.0.1', port: 5188, strictPort: true}
  };
});
