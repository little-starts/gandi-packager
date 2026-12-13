<div align="center">

<img src="docs/images/banner.svg" alt="Gandi Packager" width="100%">

<p>
  <a href="README.md">简体中文</a> · <strong>English</strong>
</p>

**A clean, multi-target packager for the Scratch / Gandi 3 ecosystem: build projects into standalone web pages, desktop applications, and Android APKs.**

</div>

---

## Core Features

- **Multi-Target Builds**
  - **Single-File HTML** (`.html`): All assets embedded for offline opening.
  - **Web ZIP** (`zip` / `zip-one-asset`): Ready for static hosting and distribution.
  - **Windows Single Executable** (`.exe`): Powered by system WebView2, double-click to run.
  - **Windows / Linux / macOS Desktop**: Powered by Electron (x64 / ia32 / arm64 / macOS Universal), plus a lightweight macOS WKWebView shell built on system WebKit.
  - **Android APK** (`.apk`): Native Android shell backed by `WebViewAssetLoader`, supporting custom icons, screen orientation, fullscreen mode, and release signing.
  - **iOS unsigned .ipa**: WKWebView shell (template compiled on GitHub Actions macOS), assembled in pure JS in the browser; sign it yourself (AltStore / SideStore / TrollStore / Xcode). See [docs/ios-unsigned-ipa.md](docs/ios-unsigned-ipa.md).
- **High Performance & Native Compatibility**
  - Parallel runtime and project loading with real-progress feedback.
  - Full support for the native Gandi 3 VM, stage widgets (ask prompts, monitors), multi-scene projects, tilemaps, physics/lighting/particle engines, and virtual controls.
  - Device-pixel-aligned rendering for sharp, smooth 2.4K / 4K fullscreen playback.
- **Sandboxed Isolation & Minimal App Bridge**
  - Projects execute inside an isolated frame; the host exposes only a minimal app-control bridge (`app.fullscreen`, `app.orientation`, `app.close`, `app.visibility`, and stage geometry sync).
  - Contains no account, login, auto-update, or business-specific code.
- **External Injection & Post-Processing Hooks**
  - Generic build-time extension points so external tools and private pipelines can customize output pages or post-process build artifacts without modifying core packages.

<div align="center">
<img src="docs/images/benchmark-zh.svg" alt="Performance Comparison" width="100%">
</div>

<div align="center">
<img src="docs/images/android-ready.png" alt="Android Launch Screen" width="220">
&nbsp;&nbsp;
<img src="docs/images/android-stage.png" alt="Android Running" width="220">
</div>

---

## Quick Start

Requirements: Node.js 22.14+, pnpm 10.

```sh
pnpm install --frozen-lockfile
pnpm doctor          # Environment check
pnpm start           # Start local packager UI (http://127.0.0.1:5188)
```

Prepare a Gandi 3 runtime before your first build (choose one):

```sh
pnpm runtime:snapshot && pnpm runtime:deps && pnpm runtime:build   # Build from pinned source
pnpm runtime:install /path/to/built/gandi3                          # Install an already-built runtime
```

### Common Commands

| Command | Description |
|---|---|
| `pnpm start` | Check environment and start the packager UI |
| `pnpm build` | Build all packages, TypeScript declarations, and the web app |
| `pnpm build:standalone` | Build the offline single-file packager `standalone/gandi-packager.html` |
| `pnpm test` | Run the full unit test suite |
| `pnpm android -- [project.sb3]` | Build an Android APK (requires JDK 17, Android SDK 35, Gradle 8.8) |

---

## SDK & External Injection / Post-Processing Hooks

### Basic Packaging

```ts
import {createPackager, runtimeFromURL} from '@gandi-packager/core';

const packager = createPackager({
  runtimes: [runtimeFromURL('https://your-host.example/runtime/', 'gandi3')]
});
const inspected = await packager.inspect(projectBytes);
const prepared = await packager.prepare(inspected, {
  // Optional: inject custom styles, scripts, HTML fragments, JSON data, or extra static files
  inject: {
    styles: ['.custom-banner { position: fixed; top: 8px; left: 8px; }'],
    scripts: ['console.log("custom hook ready");'],
    data: {channel: 'custom'},
    files: {'extra/meta.json': JSON.stringify({version: 1})}
  }
});
const artifact = await packager.export(prepared, 'html'); // 'html' | 'zip' | 'zip-one-asset' | desktop targets
```

### Plugins & Target-Level Post-Processing

- **Plugin Hooks (`PackagerPlugin`)**:
  - `transformSite(files, context)`: Inspect, modify, add, or remove site files before HTML / ZIP packaging.
  - `afterExport(artifact, context)`: Wrap, sign, or transform the final `Artifact` after export.
- **Desktop / Mobile Target Hooks**:
  - Electron: `createElectronTarget({ ..., postProcessApp(files, context) {} })` to modify the `resources/app/` file tree before archiving.
  - Windows WebView2: `buildWebView2({ ..., postProcessFiles(files) {} })`.
  - Android APK: `buildAndroidApk({ ..., postProcessProject(projectDir, context) {} })`.

---

## Packages

| Package | Responsibility |
|---|---|
| `@gandi-packager/core` | Project inspection, preparation, multi-target export engine (HTML/ZIP/Electron/WKWebView/WebView2/Android), and injection/post-processing hooks |
| `@gandi-packager/player` | Sandboxed player host shell, isolated channels, and minimal app-control bridge |
| `@gandi-packager/ui` | Import / configure / preview / export React UI |
| `@gandi-packager/gandi-runtime` | Gandi 3 VM / native stage UI adapter and reproducible runtime builder |

---

## License

Core code is licensed under the [MIT License](LICENSE). Third-party components such as audio decoders follow their respective licenses (see `packages/core/third-party` and `packages/player/third-party`), and notices are bundled automatically into exported artifacts. The Gandi 3 runtime and its dependencies follow their own licenses.
