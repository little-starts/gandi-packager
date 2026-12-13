# iOS · unsigned .ipa / iOS 未签名 .ipa

Gandi Packager can export a project as an **unsigned** `.ipa`. The packager does not handle Apple
signing, provisioning profiles or App Store distribution. Sign the `.ipa` yourself before installing it,
using AltStore, SideStore, TrollStore, Xcode or an enterprise certificate.

本打包器可以把作品导出为 **未签名** 的 `.ipa`，不处理 Apple 签名、描述文件或上架分发。安装前请自行用
AltStore、SideStore、TrollStore、Xcode 或企业证书签名。

## How it works / 工作方式

1. **Template (macOS CI).** `.github/workflows/ios-template.yml` runs on `macos-latest` and compiles
   `native/ios/*.swift` with `swiftc` for `arm64-apple-ios15.0`. No signing identity is used. The script
   `scripts/build-ios-template.mjs` writes a deterministic `gandi-packager-ios-template.zip` and a matching
   `.sha256`, then uploads both as the `gandi-packager-ios-template` workflow artifact. Tag pushes also
   attach them to the GitHub Release.
2. **Export (pure JS, in the browser).** `createIOSTarget` in `@gandi-packager/core` reads the template
   archive, checks the pinned SHA-256 when one is set, validates the manifest, the arm64 iOS executable and
   the bridge script hashes, and refuses signed templates. It then writes `Payload/<App>.app/` with the
   prepared site in `www/`, a patched `Info.plist` (name, bundle ID, version, build number, orientation,
   status bar) and AppIcon PNGs, and zips the result as the `.ipa`.

## Template archive layout / 模板包结构

```
manifest.json                 schema, executable SHA-256, source commit and source file hashes
LICENSE.txt
PlayerShell.app/Info.plist    ${GANDI_*} placeholders, replaced at export time
PlayerShell.app/PlayerShell   unsigned arm64 Mach-O
PlayerShell.app/PkgInfo
```

## Shell behaviour / 外壳行为

- `WKURLSchemeHandler` serves `www/` at `gandi-app://local/`, so `fetch`/XHR work without `file://`.
  Byte ranges are supported for media.
- The web view is pinned to the safe-area layout guide, so it stays clear of the notch, Dynamic Island and home indicator.
- Fullscreen hides the status bar and auto-hides the home indicator. The orientation can be locked to
  landscape or portrait, and the page can change it through `app.orientation`.
- An injected script resumes every `AudioContext` on the first touch, and the audio session uses the
  `playback` category so sound plays when the silent switch is on.
- `alert`/`confirm`/`prompt` are suppressed, and external `http(s)` links open in Safari.

## Building the template locally / 本地构建模板

On a Mac with Xcode: `pnpm install && pnpm packages:build && node scripts/build-ios-template.mjs`.
The output goes to `public/native/ios-template/`, which git ignores. `pnpm dev` then serves it as the default template.
