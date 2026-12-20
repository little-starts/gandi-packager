<div align="center">

<img src="docs/images/banner.svg" alt="Gandi Packager" width="100%">

<p>
  <strong>简体中文</strong> · <a href="README.en.md">English</a>
</p>

**面向 Scratch / Gandi 3 生态的纯净多端打包工具：将作品构建为独立网页、桌面应用与安卓 APK。**

</div>

---

## 核心特性

- **多端构建目标**
  - **单文件 HTML**（`.html`）：全部资源内嵌，离线直接打开。
  - **网页 ZIP**（`zip` / `zip-one-asset`）：适合静态托管与分发。
  - **Windows 单文件**（`.exe`）：基于系统 WebView2，单文件双击运行。
  - **Windows / Linux / macOS 桌面端**：基于 Electron（支持 x64 / ia32 / arm64 / macOS Universal），macOS 另支持基于系统 WebKit 的轻量 WKWebView 壳。
  - **Android APK**（`.apk`）：基于 WebViewAssetLoader 的原生安卓壳，支持自定义图标、方向、全屏与 Release 签名。
  - **iOS 未签名 .ipa**：基于 WKWebView 的原生壳（模板由 GitHub Actions macOS 编译），浏览器内纯 JS 组装，需用户自行签名（AltStore / SideStore / TrollStore / Xcode），见 [docs/ios-unsigned-ipa.md](docs/ios-unsigned-ipa.md)。
- **高性能与原版兼容**
  - 运行时与作品并行加载，进度条按真实进度推进；
  - 完整支持 Gandi 3 原版 VM、舞台组件（问答框、监视器）、多场景、瓦片地图、物理/光照/粒子引擎与虚拟按键；
  - 按设备像素对齐渲染，2.4K / 4K 高分屏下清晰流畅。
- **安全隔离与极简应用控制**
  - 作品运行在独立隔离框架内，宿主仅提供极简应用控制桥（全屏 `app.fullscreen`、屏幕方向 `app.orientation`、关闭窗口 `app.close`、可见性 `app.visibility` 与舞台尺寸同步）。
  - 仓库本身不含任何账号、登录、更新或业务代码。
- **外部注入与产物后处理钩子**
  - 提供通用的构建期扩展接口，方便外部工具或私有管线在不动核心代码的前提下自定义页面或后处理构建产物。

<div align="center">
<img src="docs/images/benchmark-zh.svg" alt="性能对比" width="100%">
</div>

<div align="center">
<img src="docs/images/android-ready.png" alt="Android 启动页" width="220">
&nbsp;&nbsp;
<img src="docs/images/android-stage.png" alt="Android 运行中" width="220">
</div>

---

## 快速开始

环境要求：Node.js 22.14+、pnpm 10。

```sh
pnpm install --frozen-lockfile
pnpm doctor          # 环境自检
pnpm start           # 启动本地打包器界面（http://127.0.0.1:5188）
```

首次使用需准备 Gandi 3 运行时（二选一）：

```sh
pnpm runtime:snapshot && pnpm runtime:deps && pnpm runtime:build   # 从锁定源码构建
pnpm runtime:install /path/to/built/gandi3                          # 使用已构建的运行时
```

### 常用命令

| 命令 | 说明 |
|---|---|
| `pnpm start` | 环境检查并启动打包器界面 |
| `pnpm build` | 构建全部子包、类型声明与前端界面 |
| `pnpm build:standalone` | 构建单文件离线版打包器 `standalone/gandi-packager.html` |
| `pnpm test` | 运行完整单元测试 |
| `pnpm android -- [作品.sb3]` | 构建 Android APK（需配置 JDK 17、Android SDK 35、Gradle 8.8） |

---

## 实验性目标：Tauri 2 桌面应用

浏览器可将预编译原生壳与作品 Web ZIP 组装成 Windows 单文件 EXE。维护者先在 Windows x64 上运行 `pnpm native:tauri`，可选 `pnpm native:tauri:arm64` 增加 ARM64 模板，再构建打包器；单文件离线版会内嵌已有模板。运行成品需要 WebView2。详见 [Tauri 2 开发与验证说明](docs/tauri-runtime.md)。

macOS Universal 的组装器已接入，安装模板后可导出包含 `.app` 的 ZIP。维护者在 Mac 上用 `pnpm native:tauri:mac` 编译双架构模板。此目标尚待 Mac 实机验收。

Linux x64 / ARM64 可按已安装的模板导出 ZIP，解压后得到单文件 ELF，需 GTK 3 和 WebKitGTK 4.1。维护者在对应架构上使用 `pnpm native:tauri:linux` 或 `pnpm native:tauri:linux:arm64` 编译模板。此目标尚待 Linux 实机验收。

## SDK 与外部注入 / 后处理钩子

### 基础打包

```ts
import {createPackager, runtimeFromURL} from '@gandi-packager/core';

const packager = createPackager({
  runtimes: [runtimeFromURL('https://your-host.example/runtime/', 'gandi3')]
});
const inspected = await packager.inspect(projectBytes);
const prepared = await packager.prepare(inspected, {
  // 可选：通过 PrepareOptions.inject 注入自定义样式、脚本、HTML 片段、JSON 数据或额外静态文件
  inject: {
    styles: ['.custom-banner { position: fixed; top: 8px; left: 8px; }'],
    scripts: ['console.log("custom hook ready");'],
    data: {channel: 'custom'},
    files: {'extra/meta.json': JSON.stringify({version: 1})}
  }
});
const artifact = await packager.export(prepared, 'html'); // 'html' | 'zip' | 'zip-one-asset' | 桌面目标
```

### 插件与目标级后处理

- **插件钩子 (`PackagerPlugin`)**：
  - `transformSite(files, context)`：在打包成 HTML / ZIP 前修改、增删站点文件；
  - `afterExport(artifact, context)`：在最终产物生成后对 `Artifact` 进行二次封装、签名或转换。
- **桌面 / 移动端目标钩子**：
  - Electron：`createElectronTarget({ ..., postProcessApp(files, context) {} })`，在压缩前直接处理 `resources/app/` 文件树；
  - Windows WebView2：`buildWebView2({ ..., postProcessFiles(files) {} })`；
  - Android APK：`buildAndroidApk({ ..., postProcessProject(projectDir, context) {} })`。

---

## 目录结构

| 包 | 职责 |
|---|---|
| `@gandi-packager/core` | 项目解析、准备、导出引擎（HTML/ZIP/Electron/WKWebView/WebView2/Android）与外部注入/后处理钩子 |
| `@gandi-packager/player` | 播放器宿主壳、隔离通道与极简应用控制桥 |
| `@gandi-packager/ui` | 导入 / 配置 / 预览 / 导出界面 |
| `@gandi-packager/gandi-runtime` | Gandi 3 VM / 原版舞台 UI 适配与运行时构建工具 |

---

## 许可证

核心代码采用 [MIT License](LICENSE)。音频解码等第三方组件遵循各自的许可证（见 `packages/core/third-party` 与 `packages/player/third-party`），打包产物会自动附带对应声明；Gandi 3 运行时及其依赖遵循各自许可证。
