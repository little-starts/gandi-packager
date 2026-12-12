# 预编译发行作品（Precompiled releases）

把作品里的全部脚本在打包阶段编译成 JavaScript，并清空角色的积木数据（`blocks`、`comments`）。运行时直接执行编译结果，不再读取积木图。

> 预编译只去掉可编辑的积木图。生成的 JavaScript 和素材仍可读取，**它不是加密**。

## 前提

- 运行时需要由 `runtime.lock.json` 声明 `compiledRelease`（ABI `gandi-compiled-program-3`），并固定到提供 `exportCompiledProgram`、`inspectCompiledRelease`、`trustCompiledProgramDigest` 的 Gandi 3 提交。构建后的 manifest 会带上 `precompiled` 能力、`compiledRelease` 和 `tools.compiler`。
- 编译在隔离的沙箱里执行：浏览器里是不透明 iframe，Node 里是一个新的、隐藏的 Electron 进程。作品代码只在这个沙箱里加载，不在调用方的 Node 进程里运行。
- 编译产物绑定编译时那份运行时（`vmRevision` 必须一致），运行时升级后需要从原始作品重新编译。已预编译的作品不能再次预编译。

## 信任与分发

- **已编译作品默认被拒绝。** 导入的 `.sb3` 如果自带 `gandiCompiledProgram`，`prepare` 会抛出 `UNTRUSTED_COMPILED_PROGRAM`。回执摘要由该文件自己的内容算出，只能证明内容一致，不能证明来源；它带着会被直接执行的 JavaScript。只有宿主明确知道来源可信时（例如自己此前的输出），才传 `trustCompiledProgram: true`。打包界面不提供这个开关。
- **运行时产物的分发许可尚未完成。** `runtime.lock.json` 的 `licenseReview` 仍是“仅本地验证”：第三方代码与素材的归属，以及 MPL 覆盖源码的对应交付都没有补齐。`runtime.js` 和 `compiler-tool.js` 都含经过构建变换的 VM 代码。在补齐之前，不要把 `public/runtimes` 里的生成物作为分发物发布；本仓库不提交它们。

## 浏览器

```ts
import {createPackager} from '@gandi-packager/core';

const engine = createPackager({runtimes: [gandi3Runtime]});
const prepared = await engine.prepare(await engine.inspect(file), {precompile: true});
const artifact = await engine.export(prepared, 'html');
```

打包界面「运行」页里有「预编译发行作品」开关；运行时不支持时该开关会禁用。设置文件里对应 `precompile: true`。

## Node

Node 没有浏览器沙箱，需要提供一个受信任的 Electron 可执行文件：

```ts
import {createPackager} from '@gandi-packager/core';
import {createNodeCompiler} from '@gandi-packager/core/node';

const engine = createPackager({
  runtimes: [gandi3Runtime],
  authoringCompiler: createNodeCompiler({executable: '/absolute/path/to/electron'})
});
```

- `executable` 必须是绝对路径，且不能来自作品数据或导入的设置。
- 每次编译都会启动新的隐藏进程和临时 profile，禁网、禁 Node，结束或超时后整棵进程树被结束并删除临时目录。
- 默认超时 120 秒，可在 `timeoutMs` 调整（1–600 秒）。

## 失败时

预编译遇到无法编译的脚本、加载失败的扩展或缺失的素材会**直接让打包失败**，不会静默降级。保留原始作品以便修改。

## 已验证

- 类型检查、公开边界检查、全量单元测试通过。
- 用 Electron 22 跑通 Node 预编译：一个含积木脚本的示例作品编译后积木为 0、编译脚本 1 个，导出的 HTML 能在 Electron 中加载并显示运行界面。

## 未验证

- 使用大量扩展的真实作品（扩展需要由应用提供目录，见 `createProjectExtensionPlugin`）。
- Linux / macOS 上的 Node 预编译。
- 预编译作品在各桌面目标（Electron / WebView2 / Android）里的实际运行。
