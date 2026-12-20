import {defineConfig} from 'vite';
import react from '@vitejs/plugin-react';
import {standalonePlugin} from './scripts/standalone-build';
import {nativeBuildServer} from './scripts/native-build-server';
import {fileURLToPath} from 'node:url';
import {existsSync, readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';

export default defineConfig(({mode}) => {
  const shellDigest = (target: string) => {
    const shell = new URL(`./native/tauri/target/${target}`, import.meta.url);
    return existsSync(shell) ? createHash('sha256').update(readFileSync(shell)).digest('hex') : '';
  };
  const define = {__TAURI_SHELL_SHA256__: JSON.stringify({
    x64: shellDigest('release/gandi-player.exe'),
    arm64: shellDigest('aarch64-pc-windows-msvc/release/gandi-player.exe'),
    universal: shellDigest('universal-apple-darwin/release/gandi-player'),
    android: shellDigest('android/release/player.apk'),
    ios: shellDigest('ios/release/player.zip'),
    linuxX64: shellDigest('x86_64-unknown-linux-gnu/release/gandi-player'),
    linuxArm64: shellDigest('aarch64-unknown-linux-gnu/release/gandi-player')
  })};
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
      define: {...define, 'process.env.NODE_ENV': JSON.stringify('production')}
    };
  }
  return {
    define,
    // The dev server also compiles WebView2 .exe and Android APK files for its own page.
    plugins: [react(), nativeBuildServer(fileURLToPath(new URL('.', import.meta.url)))],
    base: './',
    // Keep local runtimes and native binaries out of the source-only web build.
    build: {
      target: 'es2020', copyPublicDir: false,
      // Extensionless Unix templates otherwise get a trailing dot on Windows.
      rollupOptions: {output: {assetFileNames: asset => asset.names.includes('gandi-player')
        ? 'assets/[name]-[hash].bin' : 'assets/[name]-[hash][extname]'}}
    },
    server: {host: '127.0.0.1', port: 5188, strictPort: true}
  };
});
