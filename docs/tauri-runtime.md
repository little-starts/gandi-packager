# Tauri 2 跨平台应用导出设计

## 统一生成模板

在 GitHub Actions 选择 **Tauri templates → Run workflow**。Windows、Linux、macOS、iOS、Android 并行构建，全部通过后下载 `tauri-templates` 产物，解压到仓库根目录，运行 `sha256sum -c SHA256SUMS`，再按 README 准备运行时，执行 `pnpm build` 或 `pnpm build:standalone`。仅使用可信提交的构建产物。七个模板位于 `native/tauri/target/`；Vite 构建时固定各自摘要，缺失的模板不会显示。CI 只接触通用壳与测试夹具，导出作品无需访问 GitHub。

- **Android · Tauri 2**：Android 7+ ARM64，浏览器本地修改二进制 Manifest、应用 ID、Provider、版本、方向和启动图标，保留固定 JNI 类名。`assets/game.zip` 为 STORE，原生库按 16 KiB 对齐。使用 Web Crypto、node-forge、apk_sign_ts 的 v2 签名器，需 HTTPS、localhost 或可信的本地文件环境。默认每次导出临时签名；发布前点「生成并保存私钥」，以后导入同一份 JSON，保留应用 ID 并递增 versionCode。JSON 是明文私钥及证书，不随项目设置保存，不要分发。模板 APK 缺少作品，不能直接作为成品安装。
- **iOS · Tauri 2**：真机 ARM64，输出未签名 IPA，安装前另行签名。通过独立的 `player.zip` 载入 Mach-O、Info.plist 和启动资源，应用根目录放置 `app.json` 和 `game.zip`。与原有 WKWebView 的 `PlayerShell.app` 模板不通用。
- 单独排查移动构建：在配置好 Android SDK/NDK 或 Xcode 的对应主机执行 `node scripts/build-tauri-mobile.mjs android` 或 `ios`，再 `pnpm packages:build` 和 `node scripts/verify-tauri-mobile.mjs android` 或 `ios`。生成工程放在 `native/tauri/gen/`，修改模板请改构建脚本及原生源码。CI 验证封装和签名结构，真机仍需验收启动、音频、触控、切后台恢复和升级。

状态：Windows x64 已实机运行，Windows ARM64 尚待设备验收。macOS Universal 和 Linux x64 / ARM64 已接入组装器，尚待目标系统验收。打包器只显示构建时已有模板的目标。

## 试用与构建

已内嵌模板的离线版可直接打开 `standalone/gandi-packager.html`，导入作品，在「导出」选择 **Windows · Tauri 2** 和目标架构。导出的 EXE 未签名，运行需要 WebView2。存档标识留空时使用应用名称；同名作品请填写不同标识，更新时沿用旧标识。已有作品若要改名，请先把原应用名称填入存档标识。此值可随设置文件保存，SDK 对应 `identifier`。

维护者在 Windows x64 安装 Rust MSVC 工具链、Visual Studio C++ 构建工具和 Windows SDK，按 README 备好依赖与 Gandi 运行时后执行：

```sh
pnpm native:tauri
# 可选：安装 Visual Studio ARM64 C++ 生成工具后，增加 ARM64 模板
rustup target add aarch64-pc-windows-msvc
pnpm native:tauri:arm64
pnpm build:standalone
```

网页开发可在编译模板后执行 `pnpm packages:build` 和 `pnpm dev`。Vite 启动时检查 `native/tauri/target/release/gandi-player.exe`，固定其 SHA-256。没有模板时隐藏入口；替换模板后应重启开发服务或重新构建。网页构建使用独立静态资源，单文件版内嵌模板，均不调用原生构建接口。当前不支持手动导入模板或在线更新模板。

ARM64 模板位于 `native/tauri/target/aarch64-pc-windows-msvc/release/gandi-player.exe`。也可从 `Tauri Windows templates` 工作流取得模板，验证来源和摘要后放到对应路径再构建。工作流只编译通用壳，不接收作品。

SDK：将 `createTauriTarget({architecture, sha256, loadShell, settings, identifier, plugins})` 放入 `createPackager` 的 `targets`。`architecture` 默认为 `x64`，可设为 `arm64`，对应 `tauri-win-x64`、`tauri-win-arm64`。`loadShell` 返回可信模板的 `Uint8Array`，`sha256` 为预先固定的小写十六进制摘要。`plugins` 用于站点转换，最终成品后处理交给 `createPackager` 的插件。

### macOS Universal 模板

维护者在装有 Xcode 命令行工具、Node、pnpm 和 Rust 的 Mac 上运行：

```sh
rustup target add x86_64-apple-darwin aarch64-apple-darwin
pnpm native:tauri:mac
pnpm packages:build
node scripts/verify-tauri-mac.mjs
```

也可使用 `Tauri macOS Universal template` 工作流。它只编译通用壳，使用内置测试数据验证解压、可执行权限、Plist、两种架构和临时签名。取回产物后核对来源与 `gandi-player.sha256`，将 `gandi-player` 放入 `native/tauri/target/universal-apple-darwin/release/`，再运行 `pnpm build` 或 `pnpm build:standalone`。安装模板后，Windows 上的浏览器也能组装 macOS 应用。

SDK 使用 `architecture: 'universal'` 和目标 `tauri-mac-universal`。导出的 `名称-mac-universal.zip` 内含一个 `.app`。请在 macOS 13 或更高版本上用保留 Unix 权限的工具解压。`Contents/MacOS/gandi-player` 原样保留两个架构，`Contents/Resources/` 存放 `app.json`、`game.zip` 和可选的 `application.icns`。原生壳按自身位置查找资源，不依赖启动时的工作目录。

模板的 ad hoc 签名不等于最终应用的 Developer ID 签名及公证。正式分发需对组装完成的应用单独签名、公证。实机验收还需覆盖 Intel 和 Apple Silicon 的首次启动、沙箱游戏页、素材加载、全屏、音频和存档。

### Linux x64 / ARM64 单文件程序

导出时选择 **Linux · Tauri 2** 和架构。用 `unzip` 解压 `名称-linux-x64.zip` 或 `名称-linux-arm64.zip`，得到一个内嵌作品的 ELF 文件。若解压后没有执行权限，在文件属性中勾选允许执行。运行时需要目标机提供兼容版本的 glibc、GTK 3、WebKitGTK 4.1 及其依赖，可用 `ldd` 检查自己构建的应用。此格式不是 AppImage，不携带系统 WebKit。

维护者在对应架构的 Ubuntu 24.04 安装 Rust、Node 和 pnpm，执行以下命令（ARM64 将 `pnpm native:tauri:linux` 换成 `pnpm native:tauri:linux:arm64`）：

```sh
sudo apt-get install libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev libxdo-dev xvfb xauth dbus-x11 unzip
pnpm install --frozen-lockfile
pnpm native:tauri:linux
pnpm packages:build
dbus-run-session -- xvfb-run -a node scripts/verify-tauri-linux.mjs
```

也可运行 `Tauri Linux templates` 工作流。在对应架构的 Linux 节点上构建，先导出一个本地测试作品，再从不同工作目录启动解压后的 ELF。测试游戏读取作品字节后通知宿主页调用关闭命令；启动超时或非零退出均视为失败。

模板文件为 `native/tauri/target/<triple>/release/gandi-player`，`<triple>` 分别为 `x86_64-unknown-linux-gnu` 和 `aarch64-unknown-linux-gnu`。从 CI 下载时先验证来源和 SHA-256，按架构放到对应路径，重新构建打包器。SDK 使用 `platform: 'linux'`，`architecture: 'x64'` 或 `'arm64'`；目标 ID 为 `tauri-linux-x64` 或 `tauri-linux-arm64`。导出前检查模板摘要、ELF 架构、程序头和入口所在的可执行段。

### Windows 在启动前提示“无法打开这些文件”

从本地 HTML 导出的 EXE 也可能被浏览器写入 Windows 来源标记（`Zone.Identifier`）。如果提示“你的 Internet 安全设置阻止打开一个或多个文件”，可在 PowerShell 中用 `Get-Content -LiteralPath '作品.exe' -Stream Zone.Identifier` 检查。`ZoneId=4` 表示受限制区域，程序此时尚未启动。

仅对自己打包并确认可信的文件，右键该 EXE → 属性 → 常规 → 解除锁定 → 应用。若设备策略不允许，请联系设备管理员。浏览器页面无法控制下载后 Windows 写入的来源标记。

## 设计目标

用户在浏览器里导入作品、选择目标平台、点击导出，拿到可运行或可安装的应用。作品始终留在本机。用户无需安装 Rust、Node.js 或目标平台 SDK，也无需下载工程再编译。

## 谁在什么时候编译？

| 阶段 | 执行者 | 输入 → 输出 |
|---|---|---|
| 原生壳发版 | 社区维护者，在各平台工具链或 CI 上 | 固定版本的 Tauri 2 宿主源码 → 分平台、分架构的静态模板及清单 |
| 作品导出 | 用户的浏览器 | 本地作品 + 播放器与 Gandi 运行时 + 目标模板 → 应用成品 |
| 作品启动 | 目标设备 | 原生壳读取内含的 Web ZIP → 系统 WebView 加载播放器 |

只有原生壳更新时才需要重新编译模板。静态托管只负责分发模板，不接收作品、不执行构建任务。打包器、作品依赖和目标模板备齐后，断网也能导出。缺少模板时应显示平台、架构和所需版本，允许从本地文件导入。

这里的“离线运行”指启动和读取随包资源。作品主动访问的在线服务仍需要网络。现有 Electron 和原生导出目标继续可用；Tauri 作为可选目标逐个平台开放。

## 复用现有 Web ZIP

```text
作品 → prepare → PreparedProject
                   │
                   └─ webOutput → 站点文件 → Web ZIP ─┐
                                                      ├─ 浏览器组装 → 应用
可信模板清单 → 选择平台与架构 → 加载并校验模板 ────────┤
应用设置 → 校验名称、标识、版本、窗口配置与图标 ───────┘
```

原生壳只负责加载站点和提供有限的窗口控制，不解析 SB3、积木或 VM 数据。**第一版直接使用 ZIP 字节**，无需另造作品格式。下文的 `game.zip` 是应用内部资源，不需要用户单独下载或放在程序旁边。

### 在仓库里的接入点

1. 在 `packages/core/src/desktop/tauri.ts` 新增 `ExportTarget`，通过 `createPackager({targets})` 注册。首个目标 ID 暂定 `tauri-win-x64`。浏览器导出路径不能依赖 Node 原生构建服务。
2. 参考 [`desktop/native.ts`](../packages/core/src/desktop/native.ts)，调用 [`webOutput`](../packages/core/src/html.ts) 的 `zip-one-asset` 模式，首版使用 `desktop = true`、`gameFile = true`。保留 `index.html`、`game.html`、运行时清单、资源和第三方声明。普通网页 ZIP 可能内嵌游戏文档，不能假定它与该布局完全相同。
3. 新目标显式接收站点插件并传给 `webOutput`，让 `transformSite` 在压缩前执行；由核心导出流程对最终应用调用一次 `afterExport`。沿用 `Artifact.data: Uint8Array`，大作品验证时记录组装峰值内存。
4. 在 `native/tauri/` 维护 Rust 宿主、资源协议、权限配置和平台适配。模板清单与加载器参考 [`desktop/wkwebview.ts`](../packages/core/src/desktop/wkwebview.ts)。
5. `packages/ui` 按平台展示已验证的成品格式、架构、模板缓存状态和运行条件。不要把尚未验证的目标列为可下载成品。

## 原生壳与浏览器的约定

### 模板、作品与配置分开版本化

- **模板清单**由打包器固定或由可信宿主提供，至少记录壳版本、容器协议版本、平台、架构、最低系统要求、文件长度、SHA-256 和来源提交。缓存命中和手动导入都要校验；作品不能指定模板地址或替换校验值。
- **站点**沿用现有 `runtime-manifest.json`。这里的预编译指原生壳，与[作品脚本预编译](precompiled-releases.md)相互独立。解释执行和预编译作品都应能加载，原有运行时版本与许可约束仍适用。
- **应用配置**单独存放，不覆盖站点文件。浏览器和原生壳都要校验字段；应用标识用于区分存档，不能直接作为任意文件路径。示例：

```json
{
  "schemaVersion": 1,
  "identifier": "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
  "name": "我的游戏",
  "version": "1.0.0",
  "width": 1280,
  "height": 720,
  "windowMode": "window",
  "windowControls": "default",
  "escapeBehavior": "unfullscreen-only"
}
```

窗口初始尺寸与作品舞台尺寸分别处理。相同标识升级时保留存档，不同标识即使同名也不能串档。现有 `webOutput` 用运行时 ID 和标题生成 `storageNamespace`；应为新目标接入稳定的应用标识，并验证 WebView 数据目录隔离，不能只改窗口标题。

### 启动和加载

1. 平台适配层定位配置和 ZIP，验证协议版本、长度、偏移及必要入口。损坏或版本不兼容时，在创建游戏窗口前给出明确错误。
2. Rust 读取 ZIP 索引，通过应用内资源协议按需返回文件及正确的 MIME 类型。仅允许访问包内规范化路径，拒绝路径穿越、重复条目和越界读取，限制解压大小。优先避免全包落盘或启动时解压全部素材。
3. 加载 `index.html`，保留 [`player/src/host.ts`](../packages/player/src/host.ts) 的沙箱 iframe。各平台实际协议 URL 可以不同，站点使用相对路径。验证资源请求、Worker、音频和沙箱来源限制，不以取消隔离换取兼容性。
4. 复用现有 `app.fullscreen`、`app.orientation`、`app.close`、`app.visibility` 和舞台同步语义。只按平台开放必要能力。原生侧校验调用来源、命令与参数，验证游戏子帧无法绕过宿主直接调用特权接口。默认不授予文件系统、进程执行或任意外部打开权限。

## 第一阶段：Windows x64 单文件

先让开发版壳加载一份外置测试 ZIP，验证 WebView2 能运行真实作品。随后把同一份 ZIP 放到 EXE 尾部，最终交付只包含一个文件。

```text
低地址                                                     高地址
┌──────────────────┬────────────────┬────────────────┬─────────┐
│ 未签名 PE 模板   │ game.zip 原始字节 │ app.json UTF-8 │ 固定尾标 │
└──────────────────┴────────────────┴────────────────┴─────────┘
```

**建议的 v1 尾标**（待原型验证）：固定 32 字节，整数均为小端。偏移相对于尾标开头。

| 偏移 | 长度 | 含义 |
|---:|---:|---|
| 0 | 8 | ASCII `GANDIPKG` |
| 8 | 4 | 协议版本，首版为 `1` |
| 12 | 4 | 保留字段，首版必须为 `0` |
| 16 | 8 | ZIP 字节数 |
| 24 | 8 | JSON 字节数 |

壳从文件末尾反向计算各段边界，使用检查溢出的减法，并把 ZIP 区间作为独立、可定位的字节流交给 ZIP 读取器。不能把整个 EXE 当成以 ZIP 开头的文件。尾标只用于定位，不证明来源可信。

第一版只支持未签名便携 EXE，要求目标机有 WebView2 Runtime。定制图标和版本资源时先修改 PE，再追加数据。Authenticode 签名可能继续在文件末尾写入证书表；支持签名之前，需另行验证尾标定位和签名后的启动，不能沿用模板签名。

### 通过以下验收后再扩平台

- [ ] 在浏览器中备齐模板和运行时后断网，导入真实 SB3，导出单个 EXE。确认没有逐作品构建请求，也不依赖本地开发服务器。
- [ ] 仅复制 EXE 到装有 WebView2、没有开发工具链的 Windows x64 电脑，断网双击；移动或改名后仍能启动，无需旁置 ZIP。
- [ ] 分别验证解释执行和预编译作品。覆盖 WebGL、Worker、音频、键盘和鼠标、全屏、窗口缩放、关闭及重启读档。
- [ ] 同名不同标识作品存档隔离；同一标识更新版本保留存档。验证游戏 iframe 无法直接调用原生特权接口。
- [ ] 覆盖模板校验失败、尾标截断、长度溢出、ZIP 损坏和缺失 WebView2；能说明失败原因，不出现无提示白屏。
- [ ] 用大作品记录模板体积、成品体积、导出耗时、浏览器峰值内存和冷启动时间，与现有 WebView2 目标对比。

## 后续平台与交付边界

| 顺序 | 平台与目标产物 | 本地组装方式 | 开放前必须验证 |
|---|---|---|---|
| 1 | Windows ARM64 `.exe` | 更换对应架构 PE 模板 | ARM64 实机启动、WebView2 依赖 |
| 2 | macOS Universal `.app.zip` | 复用现有 APP 目录、Plist、ICNS 和 ZIP 权限处理，资源放 `Contents/Resources/` | Intel 与 Apple Silicon 实机；改包后的签名、隔离属性与 Gatekeeper，记录首次打开条件 |
| 3 | Linux x64 / ARM64 便携 ELF | 验证尾部附加方案，优先用保留执行位的归档分发 | WebKitGTK 与系统库版本、WebGL、音频、执行权限 |
| 4 | iOS 未签名 `.ipa` | 参考[现有 IPA 流程](ios-unsigned-ipa.md)，替换壳与 Bundle 资源 | 用户自行签名后真机安装、触控、方向、音频与恢复；不能承诺直接安装 |
| 5 | Linux `.AppImage` | 在浏览器内重新组装 AppDir 与 SquashFS | 文件权限、依赖兼容性、浏览器内存与跨发行版启动 |
| 6 | Android 已签名 `.apk` | 写入 `assets/game.zip`，调整二进制 Manifest、资源表和图标，对齐后在本地签名 | 先验证更改包名后 Activity、Provider 与 JNI 绑定仍可用；再验证不同作品共存、同一密钥覆盖升级及离线启动 |

移动端签名密钥由用户本地持有。若某个平台仍要求逐作品重编译、无法安装或无法可靠隔离作品数据，该平台保留实验状态，不能用源码工程或后端任务代替成品验收。

## 参考

- [Tauri 2 分发与签名](https://v2.tauri.app/distribute/)
- [Tauri 2 平台依赖](https://v2.tauri.app/start/prerequisites/)
- [Tauri 2 Capabilities](https://v2.tauri.app/security/capabilities/)
### V2 integration and release artifacts

Rebuild the Gandi runtime with `worker-bridge-v2` before enabling the host bridge. Desktop update manifests use `format: "zip"`: wrap the exported Windows EXE as the only root entry before hashing and signing. Use the exported Linux and macOS ZIPs directly. Android uses `format: "apk"`, the same signing key and an increasing version code. The embedded release ID, sequence, version and publisher policy must match the signed release; embedded notes, if supplied, must also match.
