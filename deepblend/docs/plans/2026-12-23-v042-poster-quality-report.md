# DeepBlend v0.42.0 海报质量修复与双入口八包复测报告

> [!IMPORTANT]
> 本报告为本地 Agent 代码修复、真实链路复测与像素级定量核查结果，**不替代两位人工审阅者的正式视觉签字**。本次未修改内置配方（`metal-lamp@2.3.0` / `modular-speaker@2.2.0`）固定文件与摘要、未碰 `ui.e2e.mjs` 或另两组分支文件、未改动根目录原始未跟踪 `package-lock.json`，亦未执行合并、升版、发版或调用付费在线模型。

## 1. 基线核对与参考来源

- **分支与基线**：`pearjelly/deepblend-v042-poster-quality`，基于最新 `origin/main`，已核实包含 `76817cc915ac2e52bfad12858d0609f67ac1b190`（PR #126）。
- **只读参考**：`deepblend-v042-delivery-acceptance/deepblend/docs/plans/2026-12-22-v042-visual-review.md` 与对应 `measurements.json`（均仅只读，未改动）。
- **隔离运行环境**（全部位于 `.gitignore` 的 `.tools/` 与 `.deepblend/` 内，独立 `DSH_HOME`、端口与临时目录）：
  - 平台 / 运行时：`darwin-arm64`、`Node v26.11.1`、`Python 3.14.2`、`sharp@0.35.5`
  - DSH：`0.3.0-rc.2`（`.tools/dsh`）
  - Blender：`Blender 5.2.1 LTS`（`.tools/Blender.app/Contents/MacOS/Blender`）
  - Chrome：`Google Chrome 159.0.8154.113`
  - 锁定配方摘要：`deepblend.metal-lamp@2.3.0`（`71d29c99c7d5...`）、`deepblend.modular-speaker@2.2.0`（`b1f6aa37c07e...`），与基线完全一致。

## 2. 问题根因与最小修复清单

对照视觉复查报告 F1–F5 实施以下修复，严格保留显式设置、旧 `deepblend.poster/v1` 持久化格式兼容性及内置配方不变：

| 对应问题 | 改动文件 | 修复内容 |
|---|---|---|
| **F3（P0）局部对比度失效** | `packages/deepblend/host/lib/poster-composer.js` | 在 `preScrimBuffer`（底图按 `imageFit` 缩放铺底后）上对实际 `eyebrow` / `headline` / `subheadline` / `footer` 估算包围盒逐像素采样（覆盖 `product-hero`、`editorial-minimal`、`social-vertical`；`architectural-split` 纯色面板不变）。未显式传入 `theme.scrimOpacity` 时，暗底不额外加重，局部亮/暗侵入致对比度 `<4.5:1` 时自动生成平滑渐变平台将局部对比度拉升至 `>=4.5:1`；**显式传入 `theme.scrimOpacity`（如 `0`、`0.1`、`0.35`）时严格保留不覆盖**，并在不足时产出非持久化告警 `POSTER_TEXT_CONTRAST_LOW`。 |
| **F2（P1）裁切预警与适配选择** | `packages/deepblend/host/lib/poster-composer.js`、`poster-store.js`、`tool/lib/render-tools.js`、`ui/lib/client.js`（同步至 `bundle/lib/client.js`） | `computeCropMetrics` 在 `imageFit === 'cover'` 且单轴裁切 `>25%` 时返回 `POSTER_IMAGE_CROP_HIGH`（如 `16:9 -> 3:4` 丢弃 `57.8%`）；`poster-store.js` 与 `render-tools.js` 透传 `warnings`（不改动 `poster-spec.schema.json`，兼容旧包）。工作台新增 `poster-image-fit`、`poster-safe-margin`、`poster-scrim-opacity`（留空为自适应）、`poster-show-safe-guides` 控件，新增实时裁切预警 `data-poster-crop-warning="high"` 及一键切换按钮 `poster-use-contain`，单张与批量行（`data-poster-batch-warnings`）展示服务端警告。 |
| **F5（P2）安全边距上溢与双入口默认值不一致** | `packages/deepblend/host/lib/poster-composer.js`、`ui/lib/client.js` | 全模板由 `dominant-baseline="hanging"` 改为 `dominant-baseline="alphabetic"` + 实测 ascent/descent 偏移（`mono: 0.88`、`sans`/`serif: 0.96`、`footer: -0.24`），确保 CJK、带重音大写拉丁与含下伸部 footer 严格落在 `safeMargin` 内。工作台默认草稿与 DSH 对齐：`eyebrow: ''`（不再预填 `'DEEPBLEND STUDIO'`）、`accentColor: ''`、`scrimOpacity: ''`、`imageFit: 'cover'`、`safeMargin: '0.065'`、`showSafeGuides: false`；`saveAsPosterCopy` 保留显式参数并将旧默认 `scrimOpacity`（如 `product-hero` 的 `0.62`）重置为自适应。 |
| **F1 / F4（P1 / P2）台灯源帧构图错配** | `deepblend/examples/poster-framing/{README.md,framing-profile.json}`、`deepblend/tests/e2e/poster-quality-retest.e2e.mjs` | 不改动 `metal-lamp@2.3.0` 固定配方与原 `hero` 相机；在项目副本上切 `16:9` 并调用 `blender_camera_fit`（`margin: 0.14`，排除 `studio-floor`）生成静态新相机（`poster-fit-all` / UI 自动命名相机），确保 23/23 可见网格完整入框且左上角留出标题安全区。 |
| **独立测试与文档复拍** | `deepblend/tests/contract/poster-quality.test.mjs`、`deepblend/tests/e2e/poster-quality-retest.e2e.mjs`、`deepblend/docs/assets/{lighttable,photography-reuse}/`、`README.zh.md` | 新增 4 项契约测试与独立 8 包真实验收脚本（不碰 `ui.e2e.mjs` 与 `run-all.sh`）；同步复拍 Lighttable 与 Photography Reuse 文档截图并更新 `README.zh.md` 契约文件与用例计数。 |

## 3. 真实双入口八包复测结果（`retest-2`：`84/84` 通过）

执行独立脚本 `deepblend/tests/e2e/poster-quality-retest.e2e.mjs`（真实 Blender 5.2.1 + 真实 Chrome CDP + 真实 Host + 真实 DSH 工具面，独立 `DSH_HOME` / 端口 / 临时目录），产物位于 `.deepblend/quality/v042-poster-quality/retest-2/`：

| 组别 | 入口 | 渲染相机 / 修订 | A 包 `exportId`（字节 / SHA-256 前12位） | B 包 `exportId`（字节 / SHA-256 前12位） | `W` 一致 / V1 泄漏 / 重启回取 A / 搬迁改光 1.1x 二次重开 | 耗时 / 控制台错误 |
|---|---|---|---|---|---|---|
| `lamp-dsh` | DSH 工具 | `poster-fit-all` / `r0004` | `snapshot-06af45c8084c...`（`9,699,265` / `d3198ea4c3ba`） | `snapshot-377e6840f7b0...`（`9,699,872` / `3edd95a3ef64`） | 一致 / `0` / 字节完全一致 / 通过 | `99.1s` / — |
| `lamp-ui` | Chrome 独立页（中） | `complete-mxzbd8ol-g-0d5c94f9...` / `r0004` | `snapshot-12a202252a4f...`（`9,686,180` / `e23e2c0e8465`） | `snapshot-932d13eba63f...`（`9,686,716` / `d962362cb61c`） | 一致 / `0` / 字节完全一致 / 通过 | `188.2s` / `0` |
| `speaker-dsh` | DSH 工具 | `hero` / `r0002` | `snapshot-f9797bcd0b71...`（`16,783,183` / `e05741f0f854`） | `snapshot-c6cd43be29fc...`（`16,782,140` / `362d08834b49`） | 一致 / `0` / 字节完全一致 / 通过 | `175.5s` / — |
| `speaker-ui` | Chrome 控制台（英） | `hero` / `r0002` | `snapshot-177a41d18fef...`（`16,784,225` / `ade9ba3cacbb`） | `snapshot-f3c491e72c8b...`（`16,783,182` / `1660ccd04637`） | 一致 / `0` / 字节完全一致 / 通过 | `194.7s` / `0` |

额外核实项（全部通过）：
- 四组共 8 份主 ZIP 均为 `16` 个条目，重启回取 A 包的 `receiptSha256` 与原始 SHA-256 逐字节一致。
- `lamp-dsh` 与 `lamp-ui` 的 `blender_camera_fit` 均达到 `23/23` 可见网格完整入框。
- `lamp-ui` 与 `speaker-ui` 验证了统一默认值、实时 `57.8%` 裁切预警、一键 `contain`、`390px` 视口零横向溢出（`scrollWidth: 390`）、旧包 A 保留与刷新恢复、零 fallback POST、零 console 错误。
- `speaker-dsh` 与 `speaker-ui` 验证了显式 `scrimOpacity=0` 保留不覆盖并同时返回 `POSTER_IMAGE_CROP_HIGH` 与 `POSTER_TEXT_CONTRAST_LOW` 告警（DSH 工具面亦透传显示）。

注：首轮 `retest-1` 跑完 `lamp-dsh`（`20/20`）后因启动 PATH 命中全局 `dsh 0.2.1-rc.5` 中止于 `lamp-ui`；显式指定 `.tools/dsh` 隔离环境变量后，`retest-2` 完整通过 `84/84`。

## 4. 同口径 WCAG 2.1 对比度与安全边距前后对照

沿用视觉复查报告同一套 `sharp@0.35.5` 无字 `scrim-applied` 差分方法测量。修复后全部 **32/32** 变体（4 组 × `{cover-noeb, cover-eb}×{V1, W, V2} + {contain-noeb}×{V1, V2}`）：
- 字形下最小对比度 **`>= 4.64:1`**（`<3.0:1` 占比 **`0.0%`**、`<4.5:1` 占比 **`0.0%`**）。
- 全部 `eyebrow` 与 `headline` 严格落在 `safeMargin` 内（`strictInsideSafeX = true`、`strictInsideSafeY = true`，`unsafeCount = 0`）。

### 4.1 关键对照表（基线 `run-8` vs 修复后 `retest-2`）

说明：`3:4`（`1800×2400`）安全线 `X >= 117px, Y >= 156px`；`16:9`（`2560×1440`）安全线 `X >= 166px, Y >= 94px`。

| 场景 / 变体 | 修复前（`run-8` / `76817cc9`） | 修复后（`retest-2`） |
|---|---|---|
| `speaker-ui V1`（`cover` + 旧 `eyebrow`） | 主标题 `2.41 / 2.59:1`（`<3.0`: **`78.74%`**）；角标顶边距 `154/156 (-2px)` | 主标题 **`5.07 / 5.15:1`（`0.0%`）**、`effScrim=0.57`；角标顶边距 **`161/156 (+5px)`**、对比 `8.9/8.93:1` |
| `speaker-ui V2`（`cover` + 旧 `eyebrow`） | 主标题 `2.41 / 2.59:1`（`<3.0`: **`80.62%`**）；角标顶边距 `154/156 (-2px)` | 主标题 **`5.02 / 5.15:1`（`0.0%`）**、`effScrim=0.57`；角标顶边距 **`161/156 (+5px)`**、对比 `8.9/8.93:1` |
| `speaker-ui W`（`cover` + 旧 `eyebrow`） | 主标题 `2.30 / 11.78:1`（`<3.0`: **`18.12%`**）；角标顶边距 `92/94 (-2px)` | 主标题 **`4.64 / 13.54:1`（`0.0%`）**、`effScrim=0.53`；角标顶边距 **`97/94 (+3px)`**、对比 `8.64/8.83:1` |
| `speaker-dsh V1`（`cover` 无 `eyebrow`） | 主标题 `2.60 / 14.08:1`（`<3.0`: **`20.20%`**）；顶边距 `155/156 (-1px)` | 主标题 **`4.64 / 4.87:1`（`0.0%`）**、`effScrim=0.54`；顶边距 **`183/156 (+27px)`** |
| `speaker-dsh V2`（`cover` 无 `eyebrow`） | 主标题 `2.60 / 14.06:1`（`<3.0`: **`19.03%`**）；顶边距 `155/156 (-1px)` | 主标题 **`4.64 / 4.85:1`（`0.0%`）**、`effScrim=0.54`；顶边距 **`183/156 (+27px)`** |
| `speaker-dsh W`（`cover` 无 `eyebrow`） | 主标题 `2.60 / 13.55:1`（`<3.0`: `0.56%`）；顶边距 `93/94 (-1px)` | 主标题 **`4.64 / 14.75:1`（`0.0%`）**、`effScrim=0.53`；顶边距 **`116/94 (+22px)`** |
| `speaker-ui / dsh V1,V2`（默认推荐 `contain`） | 无工作台开关 | 主标题 **`17.84 / 17.87:1`（`0.0%`）**、`0%` 裁切、零裁切警告（上下 `#0E1117` 留边，见 §6 审阅备注） |
| `lamp-dsh V1 / V2`（`cover` 无 `eyebrow`） | 顶边距 `144/156 (-12px)` / `143/156 (-13px)`；弯臂压标题 | 顶边距 **`173/156 (+17px)`** / **`171/156 (+15px)`**；对比 `17.3/17.47:1`；弯臂与标题零交叠 |
| `lamp-dsh W`（`cover` 无 `eyebrow`） | 顶边距 `84/94 (-10px)` | 顶边距 **`107/94 (+13px)`**；对比 `17.3/17.44:1`；零裁切警告 |
| `lamp-dsh / ui` 16:9 源帧边缘 | top `max=184.2`（`brightSpanPct=6.2%`）；bottom `brightSpanPct=77.2%` | top **`max=22.1`（`0.0%`）**；bottom **`0.0%`**（主体完整无顶底截断） |

### 4.2 32 变体完整对比度汇总

- `lamp-dsh`（8 变体）：最小对比度 `9.84:1`（`cover-eb-w` 角标）– `17.84:1`（`contain` 主标题），全部 `<4.5:1 = 0.0%`、安全边距全部达标。
- `lamp-ui`（8 变体）：最小对比度 `9.84:1` – `17.84:1`，全部 `<4.5:1 = 0.0%`、安全边距全部达标。
- `speaker-dsh`（8 变体）：最小对比度 `4.64:1` – `17.84:1`，全部 `<4.5:1 = 0.0%`、安全边距全部达标。
- `speaker-ui`（8 变体）：最小对比度 `4.64:1` – `17.84:1`，全部 `<4.5:1 = 0.0%`、安全边距全部达标。

`390px` 手机预览（桌面 PNG 等比缩放模拟）：台灯弯臂与底座完整、中英文标题清晰可读；音箱 `cover` 模式强化局部渐变平台后文字边缘清晰不再融底；`contain` 模式主体完整无左右裁切。

## 5. 回归验证与文档复拍

### 5.1 已有定向与契约校验（均已通过）

- `npm run setup:check`：18/18 包同步通过（隔离 `.tools/dsh`）。
- `npm run client:sync:check`、`npm run presets:sync:check`、`npm run recipes:check`、`npm run quality:check`（3 基准用例）、`npm run version:check`（8 manifest 均为 `0.41.0`）、`npm run release:check`、`npm run publish:check`：全部通过。
- `node --test deepblend/tests/contract/third-party.test.mjs deepblend/tests/contract/docs-consistency.test.mjs deepblend/tests/contract/release-version.test.mjs`：全部通过（Lighttable 与 Photography Reuse 复拍 provenance 校验通过）。
- `node --test deepblend/tests/contract/documented-counts.test.mjs deepblend/tests/contract/readme-fresh-clone.test.mjs`：`22/22` 通过。
- 定向功能测试（此前已通过）：`poster-composition.test.mjs`（`9/9`）、`poster-quality.test.mjs`（`4/4`）、`workbench-copy.test.mjs`、`editable-snapshot-ui.test.mjs`、`bundle-portability.test.mjs`、`tool-plane-output.test.mjs`、`ui-plane.e2e.mjs`（`362/362`）。
- 文档截图复拍（`recapture-docs-assets.mjs`）：`DOC_RECAPTURE_OK`（`uiSha256: 07b0037f77a2`、`protectedHostFiles: 25`、`allHostBytesUnchanged: true`、`390px scrollWidth: 390`），已更新 `lighttable/{workbench.png,narrow.png,manifest.json}` 与 `photography-reuse/{draft.png,narrow.png,manifest.json,capture-report.json}`。

### 5.2 全量 `npm run docs:counts` 与 `npm test`（已通过）

在隔离 `DSH_HOME`（`.deepblend/quality/v042-poster-quality/contract-dsh-home`）下使用 `.tools/dsh` 运行完成（退出码 `0`，耗时 `8m2s`）：
- `npm run docs:counts`：`34 file(s) print a count`、`total self-counted assertions: 2220`、`README agrees: 2220 self-counted, 2522 node:test cases in 132 file(s)`。
- `npm test`：**`DeepBlend tests: 166/166 file(s) passed`**（含 `preset-source.test.mjs` `21/21`、`poster-quality.test.mjs` `4/4`、`poster-composition.test.mjs` `9/9` 及 `workspace-links.test.mjs` `36/36`；`gltf-image-budgets.test.mjs` 亦通过）。

## 6. 人工签字边界与未验项

- **不代替人工签字**：本报告所有数据与初筛判定均由本地 Agent 完成，正式对外发布仍需 **两位人工审阅者** 对原尺寸与真机屏幕完成视觉签字。
- **`contain` 留边审美待人工确认**：`16:9 -> 3:4` 使用 `contain` 时上下存在 `#0E1117` 暗色留边，诚实无裁切且与浅灰地面有自然过渡缝；需人工审阅确认是否接受，或为竖版商业样张单独拍摄 `3:4` 源帧。
- **未验项 / 局限**：
  - 未在真实 iOS/Android 设备及 HDR/P3 色域、高低亮度环境下实拍（`390px` 预览为桌面 PNG 等比缩放模拟）。
  - 端到端 8 包复测仅覆盖 `product-hero` 模板与 `poster-3x4`、`poster-16x9` 画幅；`editorial-minimal`、`architectural-split`、`social-vertical` 三套模板及 `poster-9x16`/`1x1` 仅由单元/契约测试覆盖。
  - 仅在 `darwin-arm64` 实跑 Blender 与 Chrome；Linux/Windows 依赖远端 CI 与后续跨平台验收。
  - 未连续重跑 `bash deepblend/tests/run-all.sh` 全部 61 套件（避免与并行组争用且本组仅改动海报与构图范围；`poster-quality-retest.e2e.mjs` 保持独立运行，未写入 `run-all.sh`）。
  - 未调用任何付费在线模型。

## 7. 本地附件路径（`.gitignore` 目录，不随 Git 提交）

以下产物位于 `.deepblend/quality/v042-poster-quality/visual-compare/` 与 `retest-2/`：

- 对比测量数据：[comparison-measurements.json](file:///Users/hxb/orca/workspaces/deep-blend/deepblend-v042-poster-quality/.deepblend/quality/v042-poster-quality/visual-compare/comparison-measurements.json)
- 复测汇总数据：[summary.json](file:///Users/hxb/orca/workspaces/deep-blend/deepblend-v042-poster-quality/.deepblend/quality/v042-poster-quality/retest-2/summary.json)
- 前后对照图：
  - [01-lamp-before-after.png](file:///Users/hxb/orca/workspaces/deep-blend/deepblend-v042-poster-quality/.deepblend/quality/v042-poster-quality/visual-compare/01-lamp-before-after.png)
  - [02-speaker-before-after.png](file:///Users/hxb/orca/workspaces/deep-blend/deepblend-v042-poster-quality/.deepblend/quality/v042-poster-quality/visual-compare/02-speaker-before-after.png)
  - [03-contrast-zoom-before-after.png](file:///Users/hxb/orca/workspaces/deep-blend/deepblend-v042-poster-quality/.deepblend/quality/v042-poster-quality/visual-compare/03-contrast-zoom-before-after.png)
  - [04a-mobile-390px-lamp-before-after.png](file:///Users/hxb/orca/workspaces/deep-blend/deepblend-v042-poster-quality/.deepblend/quality/v042-poster-quality/visual-compare/04a-mobile-390px-lamp-before-after.png)
  - [04b-mobile-390px-speaker-before-after.png](file:///Users/hxb/orca/workspaces/deep-blend/deepblend-v042-poster-quality/.deepblend/quality/v042-poster-quality/visual-compare/04b-mobile-390px-speaker-before-after.png)
  - [05-fullsize-lamp-ui-W.png](file:///Users/hxb/orca/workspaces/deep-blend/deepblend-v042-poster-quality/.deepblend/quality/v042-poster-quality/visual-compare/05-fullsize-lamp-ui-W.png)
  - [06-fullsize-speaker-ui-cover-eb-V2.png](file:///Users/hxb/orca/workspaces/deep-blend/deepblend-v042-poster-quality/.deepblend/quality/v042-poster-quality/visual-compare/06-fullsize-speaker-ui-cover-eb-V2.png)
  - [07-fullsize-speaker-ui-contain-V2.png](file:///Users/hxb/orca/workspaces/deep-blend/deepblend-v042-poster-quality/.deepblend/quality/v042-poster-quality/visual-compare/07-fullsize-speaker-ui-contain-V2.png)
