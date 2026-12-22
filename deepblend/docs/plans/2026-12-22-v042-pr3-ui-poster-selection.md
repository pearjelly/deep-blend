# DeepBlend v0.42.0 第二阶段 PR 3 · 工作台选稿交付实施与验证报告

2026-12-22（Asia/Shanghai）｜范围：仅 PR 3（UI 路由、工作台适配层与客户端、对应 bundle、UI 测试、工作台文档及受影响文档截图复拍）｜基线：`73d9d44b67f0896ffbb111689b9bfeabd2f5aa2a`（含 PR #123）

## 1. 基线与边界

- **主线基线**：已核实 `origin/main` 包含 `73d9d44b67f0896ffbb111689b9bfeabd2f5aa2a`（PR #123，Host 选稿打包与二次底图校验）。
- **实施范围**：仅修改 `packages/deepblend/contracts/lib/ui-api.js`、`packages/deepblend/ui/lib/{index,client}.js`、`packages/deepblend/bundle/lib/client.js`（由 `npm run client:sync` 生成）、UI 专项测试、工作台文档及因 `client.js` 摘要变化而真实复拍的 `lighttable/` 与 `photography-reuse/` 截图。
- **严守边界**：未修改 `packages/deepblend/host/`、`packages/deepblend/tool/`、另一个工作区、`run-all.sh` 或版本号，未顺带实现 PR 4（双产品双入口重开验收脚本与正式放行），未合并或发版。

## 2. 主要实现

### 2.1 专用选稿路由与能力位（UI 适配层）

- [ui-api.js](../../../packages/deepblend/contracts/lib/ui-api.js)：新增写路由 `project.editableSnapshots.selectedPosters`（`POST /deepblend/projects/:projectId/editable-snapshots/selected-posters`），继续沿用既有本机 loopback、DSH 属主鉴权、Origin/Fetch Metadata 与 JSON 检查。
- [index.js](../../../packages/deepblend/ui/lib/index.js)：
  - `GET /deepblend/state` 独立暴露 `snapshotPosterSelectionSupported`（严格要求 Host `snapshotPosterSelectionSupported === true` 且四个快照方法存在，不从 `editableSnapshotProtocol === 1` 推断）。
  - 新路由优先校验 `snapshotPosterSelectionSupported === true`，缺失时直接返回 `503 UI_HOST_API_STALE`，零次调用 `exportEditableSnapshot`。
  - 新路由强制要求存在 `posterSelection`、拒绝 `includePosters`（含 `false`）/`posterDigest`/`projectId` 及任何多余字段，项目 ID 仅取路由参数。
  - 旧路由 `POST /deepblend/projects/:projectId/editable-snapshots` 若收到 `posterSelection` 字段（含空数组或 `null`），直接返回 `400 SNAPSHOT_REQUEST_INVALID`，零次调用 Host，绝不静默退回全量或无海报模式。

### 2.2 海报工坊来源区分、横竖配对与另存

- [client.js](../../../packages/deepblend/ui/lib/client.js)（经 `npm run client:sync` 同步至 `packages/deepblend/bundle/lib/client.js`）：
  - `posterSourceOptions` 将**已核验静帧任务**置前并标明 `[静帧] jobId · revision · camera · fFrame · W×H`，预览图明确标注 `[仅试排]`；选中静帧时请求体明确传 `renderJobId` 与 `frame`（及可选 `cameraId`），预览图传 `sourcePath`。
  - 新增可选 `posterId` 输入与覆盖风险提示；画廊每张海报展示来源徽章与 `specDigest`/`sha256` 摘要，并提供「作为新版另存」（清空 `posterId`、保留原稿、载入文案与来源）。
  - 新增「共用文案一次生成多比例（横竖配对）」批量合成区，默认勾选 `3:4` 与 `16:9`，逐项记录 `pending/composing/succeeded/failed`，单项失败可独立重试，已成功项保留。
  - `posterDrafts`、`posterWork` 按 `[projectsRoot, storeIdentity, activeProjectId]` 隔离，并引入 `posterGeneration` 与 `AbortController`，避免切库/切项目并切回后接收过期合成回包。

### 2.3 三种交付模式、选稿确认、旧包找回与可复制回执

- `EditableSnapshotView` 提供互斥三选一：`不附海报` / `本版全部`（保留旧 `data-field="snapshot-include-posters"` 兼容既有契约测试并提示历史底图未逐张重验）/ `只附所选`（默认 0 勾选，不自动全选）。
- 严格校验 `snapshotPosterSelectionSupported`，缺失时禁用 `只附所选` 并提示升级重启；选稿提交遭遇旧服务 `404 UI_ROUTE_NOT_FOUND`、无错误码 `404` 或错路由响应（如 `route: 'project.editableSnapshots.create'`）时映射为 `UI_HOST_API_STALE`，零次退回旧路由。
- 仅允许选择同版本 1–16 张、含合法 `posterId`/`specDigest`/`sha256` 且通过同项目/同修订/已核验静帧任务交叉检查的海报；空选、缺失、来源失效或外部覆盖（`specDigest`/`sha256` 变化）时禁用准备，并提供显式「替换为最新版」。
- 选稿模式下仅按排序后的三元组与附带媒体判断 `snapshotSameSelection`：逆序勾选命中同一请求不重复 POST；新增未选稿件不影响已就绪选稿包。
- `validSnapshotReply` 严格核对 `posterSelection`、`posterSelectionDigest`、无混传 `includePosters`/`posterDigest` 及 `ready` 回执的 `includedPosters` 逐项 9 字段与摘要。
- 将当前请求（`handle`/`result`）与上一份就绪回执（`previousReady`）分存并支持持久化（兼容旧浏览器记录）；B 准备失败或 B 成功后仍可展示和下载 A，延迟到达的 A 回包不得覆盖当前 B；存储不可用时提示限制并始终展示**可复制回执**（`data-snapshot-receipt-copy` + `snapshot-copy-receipt`）。
- 完整补齐 `STRINGS.zh` 与 `STRINGS.en` 双语词表，并优化 390px 窄屏与右侧栏换行布局（配对比例 2×2 网格、长 `exportId` 自动折行、徽章自适应换行）。

## 3. 改动文件

- 路由与 UI 实现：`packages/deepblend/contracts/lib/ui-api.js`、`packages/deepblend/ui/lib/index.js`、`packages/deepblend/ui/lib/client.js`、`packages/deepblend/bundle/lib/client.js`
- 测试与计数：`deepblend/tests/contract/ui-api.test.mjs`、`deepblend/tests/contract/editable-snapshot-ui.test.mjs`、`deepblend/tests/composition/ui-plane.e2e.mjs`、`README.zh.md`（`node:test` 快照数 `2508` → `2517`）
- 工作台文档：`deepblend/docs/tool-contracts.md`、`deepblend/docs/development/editable-snapshots.md`、`deepblend/docs/usage.md`、`deepblend/docs/usage.en.md`、本报告
- 真实复拍文档截图：`deepblend/docs/assets/lighttable/{workbench.png,narrow.png,manifest.json,README.md}`、`deepblend/docs/assets/photography-reuse/{draft.png,narrow.png,capture-report.json,manifest.json,README.md}`

## 4. 验证证据

环境：macOS arm64，Node `v26.11.1`，DSH `0.3.0-rc.2`，Blender `5.2.1 LTS`（官方校验安装至 `.tools/Blender.app`），Google Chrome（CDP），`sharp 0.35.5`，Python 3。

| 检查 | 结果 |
| --- | --- |
| `setup:check` / `client:sync:check` / `presets:sync:check` / `recipes:check` / `quality:check` / `version:check` / `release:check` / `publish:check` | 全部通过（18/18 链接同步） |
| `docs:counts` | 通过（`2171` 自计 / `2517` `node:test`，131 个文件） |
| `ui-api.test.mjs` | 90/90 通过 |
| `ui-plane.e2e.mjs` | 362/362 通过（较基线新增 16 项选稿路由、旧路由拒收、混传拒收、能力缺失拒收检查） |
| `editable-snapshot-ui.test.mjs` | 34/34 通过（较基线新增 6 项 `node:test` 用例） |
| `workbench-copy.test.mjs` / `third-party.test.mjs` | 6/6、12/12 通过（`lighttable/` 与 `photography-reuse/` 图片摘要及 `client.js` 摘要精确一致） |
| 全量 `npm test`（`DSH_HOME=$(mktemp -d)`，`DEEPBLEND_DSH_ROOT=$PWD/.tools/dsh`） | **165/165 文件全部通过** |
| 真实 `dsh web` + `Blender 5.2.1` + Chrome CDP 验证（`18/18`） | 全部通过：`lighttable`（1440×1013 与 390×844）及 `photography-reuse`（10 份 Host 文件零改动、390px 控件无溢出）均完成真实复拍并逐张目视确认，CDP 加载 JS 批次 SHA-256 与 HTTP 响应逐字节一致；`lamp-pr3` 真实静帧 `render-0001`（2560×1440）配对生成 V1/W 并另存 V2（`夜读`）；独立 Python `zipfile` 验包 A（13 成员，`af7145971dda`，恰含 V1+W、零 V2）与 B（13 成员，`19f6d3b24e2b`，恰含 V2+W、零 V1、W PNG/规格原字节同 A）；刷新页面后同时恢复 B 与 A 且回取 A 摘要不变；所有选稿 POST 均命中 `/selected-posters` 且无 `includePosters`/`posterDigest`；zh 会话 0 条控制台错误；英文独立页渲染正确英文文案；DSH 控制台成功挂载；拦截模拟旧服务 `404 UI_ROUTE_NOT_FOUND` 正确报 `UI_HOST_API_STALE` 且零退回旧 POST；移除 `snapshotPosterSelectionSupported` 能力位正确禁用 `只附所选` 并展示升级提示。 |

最终 `packages/deepblend/ui/lib/client.js` SHA-256：`717b9928f040e45958917104c65c0f370c6210255d4e86280e95c4732843fc1d`；`packages/deepblend/bundle/lib/client.js` SHA-256：`1834c5f3528b879b734f5bac90eefcdcefb29ded75791059a07739a3587ea015`；CDP 实载 JS 批次 SHA-256 与服务端响应 SHA-256 均为 `5ffa3a9f3528cbaf86e0c07d023f281aa8a21307e63664971a74348e232b1867`。

## 5. 限制与后续

1. **Node 版本差异**：本机运行 Node `v26.11.1`，安装锁定 DSH `0.3.0-rc.2` 时出现 `EBADENGINE` 警告（声明 `^24.22.3 || >=26.13.1`），全部本地测试与真实浏览器/Blender 验证正常执行；CI 将在 Node `24` / `24.22.3` 环境复核。
2. **DSH 控制台语言**：控制台在默认测试配置下初始 `lang="zh-CN"`，本次英文完整验证在独立页 `/deepblend/workbench`（`Accept-Language: en-US`）通过真实 Chrome 完成，并额外验证了 DSH 控制台面板的挂载与模式显示。
3. **验证边界**：本 PR 聚焦工作台入口（PR 3），未执行 PR 4 的双产品（台灯+音箱）双入口（DSH+工作台）8 包解压重开改光验收、`run-all.sh` 全套回归或人工美术审阅；`lighttable/` 与 `photography-reuse/` 复拍不替代较早的原生摄影回归测试。
4. **工作区未跟踪文件**：工作区初始存在未跟踪的根目录 `package-lock.json`，本次未改动也未纳入提交。

## 6. 集成 DSH #124 后复核

- **合并基线**：已将含 DSH #124（`c214ca79d7194733ceb5591ba50353ba6baebc1a`）的最新 `origin/main` 合入本分支（原 head `5decd2d5dce8a3d76a4461c21c30db297780e7eb`），自动合并零冲突，未改动任何产品实现代码（`packages/deepblend/ui/lib/client.js` 字节未变，文档截图与摘要继续有效）。
- **文档与计数同步**：
  - [tool-contracts.md](../tool-contracts.md)：完整保留 #124 的静帧/选稿工具说明与 #125 的专用选稿路由表行；补齐缺失的 `### blender_poster_compose` 小节以对齐 [tool-contracts.en.md](../tool-contracts.en.md)；将「四条副本路由」修正为「五条副本路由」。
  - [README.zh.md](../../../README.zh.md)：按组合 `npm run docs:counts` 实测快照更新契约层计数（`2171` → `2218` 项自计断言；`2517` → `2518` 个 `node:test` 用例，131 个文件）。
- **组合回归结果**（隔离临时 `DSH_HOME`，`DEEPBLEND_DSH_ROOT=$PWD/.tools/dsh`，Blender `5.2.1 LTS`）：
  - `setup:check`（18/18）/ `client:sync:check` / `presets:sync:check` / `recipes:check` / `quality:check` / `docs:counts` / `version:check` / `release:check` / `publish:check`：全部通过。
  - DSH + UI + 文档专项 `node:test`（`tool-parameters`、`host-plane-staleness`、`render-job`、`poster-composition`、`editable-snapshot-ui`、`workbench-copy`、`third-party`、`docs-consistency`、`documented-counts`）：**117/117 通过**。
  - `ui-api.test.mjs`：**90/90 通过**；`ui-plane.e2e.mjs`：**362/362 通过**。
  - 全量 `npm test`：**165/165 文件通过**。
  - `still-delivery-ui.e2e.mjs`（真实 Chrome + `dsh web` + Blender）：**18/18 通过**。
  - `tool-plane-m3.e2e.mjs`（真实 Blender）：**82/83 通过**，全部真实渲染/取消/续渲/分镜交付均通过；唯一失败项为 `EXPECTED` 硬编码工具总数仍为 20（漏了既有第 21 个工具 `blender_poster_compose`，属主线既有问题，本次未顺带修改无关测试文件）。
- **边界保护**：根目录未跟踪文件 `package-lock.json` 保持未动，未纳入提交；未自行合并 PR 或发版。
