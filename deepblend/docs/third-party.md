# 第三方组件与许可

这份清单区分外部程序、DSH 提供的同行依赖，以及由 DeepBlend 安装或打包的普通 npm 依赖。
仓库自有代码采用 MIT；这不改变第三方组件自己的许可。`third-party.test.mjs` 检查外部程序清单、
自有包许可字段、第三方依赖白名单和源码树中的二进制文件；它不替代对发布成品的许可与平台验收。

仓库图片包括工作台截图、原创产品基准和配方预览。`docs/images` 中的历史截图由 `capture-docs-images.mjs` 生成；
产品图由 `quality-benchmark.mjs` 渲染，预览清单记录原始运行、输入快照和图片摘要。
光台主图和窄屏图来自真实浏览器操作；`docs/assets/lighttable/manifest.json` 记录原创 MIT 许可、作者、拍摄时的客户端摘要、原始编码与逐图 SHA、字节数和尺寸。JPEG 转 PNG 前后解码像素一致，图片逐张核验，不按目录放行。
摄影复用指南的两张现行截图来自光台候选的真实浏览器操作；`docs/assets/photography-reuse/manifest.json` 登记自有 MIT 许可、作者、当前 UI/截图报告及逐图尺寸/SHA，并以 `nativeRegression` 单独保留 `photography-ui.e2e.mjs` 较早 36 项原生回归的来源。截图刷新不声称重跑了原生专项，不允许按整个目录放行。
配方清单另存来源、许可及输入/图片摘要，Host 包携带相同图片。检查同时覆盖尚未提交的
新文件，未经这些清单声明的图片不会因放入某个目录而自动获准。历史桌灯 1.0.0 的完整测试包保留原清单、MIT 文本和精确图片摘要，供版本兼容回归使用。

## 1. 三类关系

| 关系 | 组件 | 安装与分发方式 |
|---|---|---|
| 外部程序调用 | Blender、ffmpeg / ffprobe | 以独立进程调用；受管 Blender 从上游下载，ffmpeg 由用户安装，DeepBlend 当前不打包这些可执行程序 |
| 同行依赖（peer） | `@deepseek-ai/*` | 保持 `peerDependencies`，由用户的 DSH 部署提供 |
| 普通依赖与再分发 | Host 的 `sharp@0.35.5`、`yazl@3.3.1`、`yauzl@3.4.0`，Preset 的 `js-yaml@4.3.2` 及其传递依赖 | Git/npm 路线由包管理器安装；Release tarball 会包含已打包的传递依赖及原生库，必须检查实际成品 |

## 2. 逐项

| 组件 | 许可 | 本产品怎么用它 | 安装与来源 | 复核位置 |
|---|---|---|---|---|
| **Blender 5.2.1** | GPL-3.0-or-later，以该构建随附许可为准 | 外部程序：provider 通过 argv 启动 Blender，编译或渲染场景 | `blender:install` 按固定 URL 和 SHA256 下载，或用户配置 `blenderPath` | 受管安装的 `Contents/Resources/text/license/license.md`；`security-controls.test.mjs` |
| **ffmpeg / ffprobe** | 取决于用户的构建；本机版本启用 `--enable-gpl --enable-version3` | 外部程序：编码视频、检查帧率和尺寸 | 用户安装；由 `ffmpegPath` / `ffprobePath` 配置 | `ffmpeg -version`、`ffprobe -version`；`host-video-encoder.test.mjs` |
| **DSH harness**（`@deepseek-ai/*`） | 以用户安装的各包许可为准 | peer 依赖，从运行中的 DSH 部署解析 | 用户的 DSH 部署；不由 DeepBlend tarball 打包 | 各包 `package.json`；`workspace-links.test.mjs` |
| **sharp 0.35.5** | Apache-2.0 | Host 完整解码 PNG/JPEG 参考图，按需加载 | Host 显式 `dependencies`；[sharp 上游源码](https://github.com/lovell/sharp)、npm registry | 安装包 `sharp/package.json` 与 `sharp/LICENSE` |
| **@img/sharp-darwin-arm64 0.35.5** | Apache-2.0 | 当前 macOS arm64 的 Node 原生扩展；其他平台选择相应 `@img/sharp-*` 包 | sharp 的 `optionalDependencies`，由包管理器选择平台 | 该安装包 `package.json`、`LICENSE`；来源为 sharp 仓库 `npm/darwin-arm64` |
| **@img/sharp-win32-x64 0.35.5** | Apache-2.0 AND LGPL-3.0-or-later | Windows x64 原生扩展及同包携带的 libvips DLL | sharp 的平台可选依赖；已下载核对包内容，未在 Windows 执行 | 该包 `package.json`、`LICENSE`、`README.md` 与 `versions.json` |
| **@img/sharp-libvips-darwin-arm64 1.3.4** | 包声明 LGPL-3.0-or-later；内部组件另有各自许可 | 当前实测 libvips 8.18.7 及其共享库依赖 | 平台可选依赖；[sharp-libvips 上游源码与构建脚本](https://github.com/lovell/sharp-libvips) | 安装包 `package.json`、`README.md` 的 Licensing 表、`versions.json` |
| **@img/colour 1.1.0** | MIT | sharp 的传递 JavaScript 依赖 | npm registry；[lovell/colour](https://github.com/lovell/colour) | `package.json`、`LICENSE.md` |
| **detect-libc 2.1.2** | Apache-2.0 | sharp 的平台检测依赖 | npm registry；[lovell/detect-libc](https://github.com/lovell/detect-libc) | `package.json`、`LICENSE` |
| **semver 7.8.5** | ISC | sharp 的版本判断依赖 | npm registry；[npm/node-semver](https://github.com/npm/node-semver) | `package.json`、`LICENSE` |
| **yazl 3.3.1** | MIT | Host 流式写入可编辑快照 ZIP / ZIP64 | Host 显式 `dependencies`；[thejoshwolfe/yazl](https://github.com/thejoshwolfe/yazl) | `yazl/package.json`、`yazl/LICENSE` |
| **yauzl 3.4.0** | MIT | Host 独立读取 ZIP 目录并逐项回读校验 | Host 显式 `dependencies`；[thejoshwolfe/yauzl](https://github.com/thejoshwolfe/yauzl) | `yauzl/package.json`、`yauzl/LICENSE` |
| **buffer-crc32 1.0.0** | MIT | yazl 的 CRC32 计算依赖 | yazl 声明 `^1.0.0`，两套开发运行时锁定 1.0.0；[brianloveswords/buffer-crc32](https://github.com/brianloveswords/buffer-crc32) | `buffer-crc32/package.json`、`buffer-crc32/LICENSE` |
| **pend 1.2.0** | MIT | yauzl 的异步任务协调依赖 | yauzl 声明 `~1.2.0`，两套开发运行时锁定 1.2.0；[andrewrk/node-pend](https://github.com/andrewrk/node-pend) | `pend/package.json`、`pend/LICENSE` |
| **本产品自己的七个包** | MIT | DeepBlend 的实现 | 本仓库，按安装路线分发 | 仓库 `LICENSE` 与每个自有包的 `license` 字段 |

上表的 sharp 依赖版本来自本轮已安装的 `.tools/dsh/node_modules` 与开发运行时锁文件，并用 npm 官方元数据复核。
平台 libvips 包的顶层没有独立 `LICENSE` 文件；它的 `README.md` 列出了内嵌组件的许可，不能把该包内所有代码都视为单一 LGPL 许可。
例如该安装包还包含 cairo（MPL-1.1）、libpng（libpng License）、mozjpeg（zlib / IJG / BSD-3-Clause）、
libwebp（BSD）等组件。完整版本和许可表以对应安装包及上游
[第三方声明](https://github.com/lovell/sharp-libvips/blob/main/THIRD-PARTY-NOTICES.md) 为准；此处没有声称已审核所有平台成品。

ZIP 组件的版本、依赖边和许可来自 2026-10-22 实际安装的 `.tools/dsh-021/node_modules`：
四个包的 `package.json` 均声明 MIT，并各自随附完整 `LICENSE`，未另带 `NOTICE`。
其中 yazl / yauzl 的版权为 © 2014 Josh Wolfe，buffer-crc32 为 © 2013–2024 Brian J. Brennan，
pend 为 © 2014 Andrew Kelley。MIT 文本要求保留原版权及许可声明；仓库自己的 `LICENSE` 不能替代它们。
这四个包只使用 JavaScript 与 Node 内置功能，不新增外部可执行程序或原生扩展。

Host 和两套运行时清单固定 yazl / yauzl 的直接版本；
`deepblend/development/runtime/package-lock.json` 与
`deepblend/development/compatibility/dsh-0.2.1-rc.1/package-lock.json` 和 `deepblend/development/compatibility/dsh-0.2.2-rc.5/package-lock.json` 记录上述四个包的精确版本、来源和完整性摘要。契约测试核对各宿主锁中的 ZIP 依赖图和完整性摘要一致。
第三方契约核对这条依赖图及逐项许可清单。Git/npm 安装仍按上游声明解析传递版本，
Release tarball 的暂存安装也会重新解析，因此开发锁文件不能代替对最终安装或归档中实际版本与许可文件的检查。

## 3. 为什么不冲突：按实际分发物核验

Blender 和 ffmpeg 是独立程序，当前产物不携带它们；DSH 仍由用户的部署提供。
sharp 则是进程内调用的第三方库，Release tarball 可能携带其原生扩展、libvips 和内嵌组件。
ZIP 库同样在 Host 进程内运行；离线 tarball 应完整保留四个包的原始 `LICENSE`。
因此“发布物只有本仓库自己的文件”“全部外部依赖都是 peer”已不适用于当前项目。

构建与分发时应保留随包的版权、许可、第三方声明，并针对实际包含的 LGPL 等组件核对对应源码、替换或重新链接等适用条件。
上游仓库链接和一个 SPDX 字段本身不能证明某个离线成品已满足这些条件。本文记录组件与验证边界，不作整套产品的法律合规结论。

**如果将来要再分发** Blender 或 ffmpeg，还须把对应二进制及其实际构建配置、许可和源码提供方式纳入成品清单。

## 4. 怎么复核

```bash
# 自有包许可、普通运行时依赖白名单、DSH peer 边界
node deepblend/tests/contract/third-party.test.mjs

# 实际解码、尺寸限制、源图 SHA256 与畸形图片检查
node --test deepblend/tests/contract/reference-image.test.mjs

# 仅检查命名与声明；会明确输出 target-platform-validation-required
node deepblend/tools/build-release-tarball.mjs --check

# 当前安装包的许可、平台库组件版本与完整许可表
cat .tools/dsh/node_modules/sharp/LICENSE
cat .tools/dsh/node_modules/@img/sharp-darwin-arm64/LICENSE
cat .tools/dsh/node_modules/@img/sharp-libvips-darwin-arm64/package.json
cat .tools/dsh/node_modules/@img/sharp-libvips-darwin-arm64/README.md
cat .tools/dsh/node_modules/@img/sharp-libvips-darwin-arm64/versions.json

# ZIP 组件的实装版本、依赖与原始版权/许可（复核时使用实际安装目录）
for package in yazl yauzl buffer-crc32 pend; do
  cat ".tools/dsh-021/node_modules/$package/package.json"
  cat ".tools/dsh-021/node_modules/$package/LICENSE"
done

# 外部程序本身提供的许可与构建信息
head -30 .tools/Blender.app/Contents/Resources/text/license/license.md
ffmpeg -version
ffprobe -version
```

### Release tarball 的目标平台验收

`--check` 不安装 tarball、不加载成品里的原生库，也不验证离线或跨平台安装。
**实际构建已有强制文件门禁**：暂存清单的 `pnpm.supportedArchitectures` 声明
`os: [darwin, linux, win32]`、`cpu: [arm64, x64]`、`libc: [glibc, musl]`。
这是 pnpm 9 支持的机制，见 [pnpm 9.15.0 官方变更记录](https://github.com/pnpm/pnpm/blob/v9.15.0/pnpm/CHANGELOG.md)
中的 8.10.0 引入项与 9.12.0 libc 修复；本轮用 pnpm 9.15.0 真实下载并打包验证。
该配置按组合安装，可能携带更多平台文件；构建必须完整保留下面四个承诺目标：

| 目标 | sharp 原生扩展 | libvips 运行时位置 |
|---|---|---|
| macOS arm64 | `@img/sharp-darwin-arm64` 的 `.node` | `@img/sharp-libvips-darwin-arm64` 的 `libvips-cpp.<version>.dylib` |
| Linux x64 / glibc | `@img/sharp-linux-x64` 的 `.node` | `@img/sharp-libvips-linux-x64` 的 `libvips-cpp.so.<version>` |
| Linux x64 / musl | `@img/sharp-linuxmusl-x64` 的 `.node` | `@img/sharp-libvips-linuxmusl-x64` 的 `libvips-cpp.so.<version>` |
| Windows x64 | `@img/sharp-win32-x64` 的 `.node` | 同包的 `libvips-cpp-<version>.dll` 与 `libvips-42.dll` |

打包前检查精确包版本、OS/CPU/libc、真实 Mach-O/ELF/PE 架构、加载入口及非空运行时文件。
sharp 与各平台扩展必须保留 Apache `LICENSE`；libvips 必须保留随包 `README.md` 的许可表、`versions.json` 和许可字段。
独立 libvips 包上游没有名为 `LICENSE` 的文件，因此检查的是其实际随附声明，未把声明检查说成已满足所有再分发义务。
打包后从 tgz 再取出上述文件，重新执行检查并逐文件比较 SHA256。任何缺失、损坏或字节变化都会硬失败，
删除不合格候选，不生成可发布的通用文件名；`--allow-dirty` 不跳过门禁。
成功会写出 `native-payload-verification.json`，包含 tgz SHA256、四个目标和每个受检文件的哈希，
同时明确 `crossPlatformExecutionVerified: false`。这项证据证明原生文件被完整装入，并不证明在其他操作系统运行过。

以下仍是实际运行验收步骤：
在每个声明支持的平台使用全新的 DSH_HOME 安装**同一个待发布 tgz**，记录 tgz SHA256、OS/arch、Linux libc 和安装日志。
按 [sharp 的安装说明](https://sharp.pixelplumbing.com/install/) 保留可选依赖，避免复用开发机的 `node_modules`。

安装后把下面的 `DEEPBLEND_INSTALLED_HOST` 设为**刚安装的 Host 包真实目录**，`REFERENCE_PNG` 和 `REFERENCE_JPEG`
设为两份独立已知正常图片。这个探针从成品的模块解析依赖，强制真实 PNG/JPEG 解码；需要退出 0，并把 JSON 输出留作证据：

```bash
DEEPBLEND_INSTALLED_HOST=/absolute/path/to/installed/host \
REFERENCE_PNG=/absolute/path/to/known-valid.png \
REFERENCE_JPEG=/absolute/path/to/known-valid.jpg \
node --input-type=module <<'JS'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
const { inspectReferenceImage } = await import(pathToFileURL(join(process.env.DEEPBLEND_INSTALLED_HOST, 'lib/reference-image.js')))
const report = { platform: process.platform, arch: process.arch,
  libc: process.platform === 'linux' ? process.report.getReport().header.glibcVersionRuntime ?? 'non-glibc; record libc separately' : null }
for (const [key, path, mime] of [['pngDecode', process.env.REFERENCE_PNG, 'image/png'], ['jpegDecode', process.env.REFERENCE_JPEG, 'image/jpeg']]) {
  report[key] = await inspectReferenceImage(readFileSync(path), { name: path, mediaType: mime })
}
console.log(JSON.stringify(report, null, 2))
JS
```

最后从该 tgz 解包清单核对原生包、随附许可和第三方声明。若宣称离线安装，还必须用空包管理器缓存、禁用网络、
隔离已有部署依赖重做安装与解码；普通联网安装通过不等于离线通过。本轮完成 macOS arm64 解码及独立 sharp 矩阵下载/打包探针，
并用全新空 pnpm store、`--offline` 与隔离 `node_modules` 安装该探针 tgz，在 macOS arm64 完成透明 PNG 与渐进 JPEG 的完整解码。
尚未在其他 OS 执行原生库，也未构建或发布含最新业务代码的 DeepBlend 发布包。

## 5. CHARGE 夜班案例的单独许可

CHARGE Packbot © Blender Studio / Blender Foundation — CC-BY，来自 [Blender 官方 demo 页面](https://www.blender.org/download/demo-files/)。它的静态几何、纹理、检查点和衍生画面保留官方署名；不纳入项目 MIT 原创模型声明。修改为第 1 帧静态姿态、嵌入贴图、新布景、灯光与相机运动。新增 SceneSpec、帮助器和脚本为 MIT。大型模型通过 Release 素材包提供，不进入 npm 插件。

公开媒体清单位于 `docs/assets/showcase/charge-study/manifest.json`；契约核对精确文件摘要、插件交付视频、144 帧来源与检查点绑定，以及独立原生和复现结果。制作使用已安装的 0.5.0；0.8.1 发布案例，不改写制作版本。

## 6. 固定版本的恢复复现材料

`deepblend/reproductions/recovery-v0.11.0/` 是 DeepBlend 贡献者制作、按 MIT 发布的简单生成器场景与真实恢复证据，不使用外部模型。保留它原有的版本、脚本、文件清单和原始证据。契约调用随附 `verify-package.py` 核对全部摘要、原生工程、视频和恢复记录，再把每张 PNG 的实际摘要、帧来源、修订和检查点关联起来；只有这些精确文件才进入图片来源清单，不按目录放行。修改画面或把来源指向另一原生工程都会失败。它验证已发表证据的一致性，重新实测仍需运行该目录的复现步骤。


## 2026-10-18：新版宿主预设声明解析

Preset 包新增固定版本 `js-yaml@4.3.2`（MIT），仅解析随包的预设元数据与组合；组合使用宿主 cordis-plugin-include 的 entryListSchema 保留表达式，不执行远端文档。传递依赖 argparse（Python-2.0）；许可与版权保留在 npm 包中。来源：https://github.com/nodeca/js-yaml 。DSH 与 cordis-plugin-include 仍为宿主 peer。


## 古塔庭院案例的素材与公开范围

佛像及其原始贴图来自明尼阿波利斯艺术博物馆的 [CC0 模型记录](https://zenodo.org/records/10337923)，树木、地面、瓦顶、木材与天空素材来自 [Poly Haven（CC0）](https://polyhaven.com/license)。逐项来源保留在公开 SceneSpec 的 assets 中；新增场景结构与文档为 MIT。操作者提供的参考图不随案例分发。

`deepblend/docs/assets/showcase/pagoda/manifest.json` 逐项登记 MP4、四张原始渲染帧、SceneSpec 及公开交付回执的字节数与摘要。回执来自 r0075 / render-0002，仅移除了含本地绝对路径的编码命令参数，并记录原始回执摘要；核验将公开图像与原渲染帧、镜头、修订和原生检查点摘要绑定。公开内容包含作品与结构源码，不含外部素材文件或原生 Blender 工程，因此不是完整复现包。

## 逐面 UV 说明图片

`docs/assets/mesh-uv/provenance.json` 登记两张实际椽条渲染和一张浏览器草稿截图的精确字节与像素摘要。椽条来自同一 r0075 原生来源的忠实子集，沿用原 Poly Haven CC0 木材和天空；作者与源链接保留在清单中，不分发外部素材文件。图片及新增说明由 DeepBlend contributors 按 MIT 发布。文档副本只增加来源元数据，解码像素与原图保持一致；来源 SceneSpec 或图片摘要变化会被契约拒绝。
