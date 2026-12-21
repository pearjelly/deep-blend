# DeepBlend v0.42.0 第二阶段 PR 1 · Host 选稿打包实施与客户端契约

2026-12-22（Asia/Shanghai）｜范围：仅 PR 1（Host 端与契约测试）｜基线：`be1b3b779d59ba69b41e6da7f7b2a49818757ceb`

## 1. 基线与边界

- **主线基线**：已核对远端 `origin/main` 指向 `be1b3b779d59ba69b41e6da7f7b2a49818757ceb`（含 PR #122：底图归属校验与全量海报集合更新）。注：宿主机另一工作区挂载的本地 `main` 引用仍停留在旧提交，本次严守工作区边界未作改动。
- **实施范围**：仅实现 [第二阶段任务书](2026-12-19-v042-phase2-selected-poster-delivery.md)（只读参考）第 3 节的 Host 选稿打包与回归验证；未修改 DSH 工具、工作台客户端、UI 路由适配层或 bundle；未升版本号，未合并或发版。
- **向后兼容**：保留 `editableSnapshotProtocol === 1`；保留无海报、全量（`includePosters: true`，含可选 `posterDigest`）及历史回执读取（`get`/`open`）全部既有语义与请求标识算法。

## 2. 客户端对接契约（供 PR 2 / PR 3 使用）

### 2.1 能力位与逐张凭据

- Host 在 `BlenderStudio` 新增独立只读能力位：`snapshotPosterSelectionSupported === true`（[index.js](../../../packages/deepblend/host/lib/index.js)）。客户端须独立判断该能力位，不能仅凭 `editableSnapshotProtocol === 1` 或方法存在性推断支持。
- `composePoster` 与 `listPosters` 返回的每张海报回执附 `specDigest`（[poster-store.js](../../../packages/deepblend/host/lib/poster-store.js)），由 `posterSpecDigest` 对磁盘 `PosterSpec` 去掉顶层 `createdAt` 后的规范化对象计算 64 位小写十六进制 SHA-256（[editable-snapshot-plan.js](../../../packages/deepblend/host/lib/editable-snapshot-plan.js)）。
  - `specDigest` 仅在回执对象附加，不写入 `<posterId>.json` 或 `poster-manifest.json`。
  - `sha256` 沿用海报输出 PNG 的 SHA-256。
  - 新增或删除其他未选海报不会改变既有海报 W 的 `specDigest` 与 `sha256`；同内容仅重存改变 `createdAt` 时 `specDigest` 不变。

### 2.2 请求组合与校验

`exportEditableSnapshot`（`EditableSnapshots.create`）与 `exportAgentEditableSnapshot`（`EditableSnapshots.createForAgent`）先通过 `Object.hasOwn` 检查字段是否存在，再处理默认值。

| 请求组合 | 行为 |
| --- | --- |
| 省略 `posterSelection`，`includePosters` 省略或 `false` | 旧无海报模式，不含任何海报文件、独立规格或海报清单。 |
| 省略 `posterSelection`，`includePosters: true`（可选 `posterDigest`） | 旧全量模式，允许零张；历史错图仍可能入包；保留既有校验与 `originalSourceBytesPreserved: true`。 |
| 仅 `posterSelection`（须显式指定 `revision`） | 选稿模式，允许 1–16 个不同海报 ID；每项限定恰好 `posterId`、`specDigest`、`sha256` 三字段；可与 `preview`、`videoJobId`、`imageJobIds` 组合，且各媒体仍按原契约独立核验，不影响海报底图校验。 |
| `posterSelection` 与 `includePosters`（含 `false`/`null`/`undefined`）或 `posterDigest` 同传；或空数组、`null`、`undefined`、超过 16 项、重复 ID、非法 ID（含 Windows 保留名与尾点）、伪造路径/多余字段、缺摘要或非 64 位小写十六进制 | 直接抛 `SNAPSHOT_REQUEST_INVALID`，不创建任何计划目录或请求记录，绝不静默退回全量。 |

归一化与身份规则：

- `posterSelection` 按 `posterId` 的代码单元升序排列，每项固定字段顺序 `{ posterId, specDigest, sha256 }`。
- `posterSelectionDigest` 对 `{ mode: "deepblend.snapshot-poster-selection/v1", projectId, revision, posterSelection }` 做 `sha256Canonical`。
- `createForAgent` 为选稿新增独立身份分支：`agent-${sha256(JSON.stringify([SNAPSHOT_POSTER_SELECTION_VERSION, revision, selectionDigest, preview ?? null]))}`；未传 `posterSelection` 的两条历史分支算法逐字节保持不变。

### 2.3 回执字段

- `statusBase`（`create`/`get`/`cancel` 共用）在选稿模式下新增：
  - `posterSelection`: 排序后的 `{ posterId, specDigest, sha256 }[]`
  - `posterSelectionDigest`: 64 位小写十六进制摘要
- `ready` 状态从固定计划 `plan.json`（不读变动中的画廊）返回 `includedPosters`，每项固定 9 字段：`posterId`、`headline`、`sizePreset`、`width`、`height`、`sha256`、`specDigest`、`renderJobId`、`frame`；保留既有 `exportId`、`revision`、`archive`、`downloadUrl`。
- ZIP 内 `snapshot-manifest.json` 写入 `posterSelectionMode`、`posterSelection`、`posterSelectionDigest` 及更完整的 `includedPosters`（额外含 `path`、`specPath`、`template`、`bytes`、`cameraId`），不设置 `includePosters: true`。
- `readPlan` / `get` 校验 `plan.json` 与 `status.json` 的新增字段、数量、摘要及允许文件白名单一致；缺新字段的历史无选稿计划仍可正常读取。

### 2.4 选稿校验、派生清单与错误码

- 索引与单稿核验（`readSelectedPosters`）：先经 `readPosterSet` 核验整份 `poster-manifest.json` 的模式、项目、修订、ID 唯一性与路径；再按选定 ID 精确读取 `<posterId>.json`、核对 `validatePosterSpec` 与规范化相等、`specDigest`、`sha256` 和磁盘 PNG 字节数/实际 SHA-256；若 `revision-manifest.json.posters` 存在对应条目，必须无重复且关键字段一致。未选海报的正常增删不影响选稿。
- 二次底图来源核验（`verifySelectedPosterSource`）：复用 `openVerifiedFrame` / `openFrame`，要求 `source.kind === "render-frame"`、存在合法 `renderJobId`、`source.path === renders/<renderJobId>/frames/frame_XXXX.png`、任务 `status === "completed"`、`deliveryKind === "still"`、`delivery.kind === "still"`、`delivery.verified === true`、`manifest.schemaVersion === "deepblend.still-delivery/v1"`、`frame-sources.json` 绑定完整、`projectId`/`revision`/`sceneSpecDigest`/`checkpointSha256`/`cameraId`（含分镜 `shotCameraForFrame`）/`frame`/像素/字节数/SHA-256 全部一致，并逐字节流式复核原帧文件。预览、诊断图、联系表、视频帧、跨任务同 SHA 混用及旧版路径一律拒绝。
- 错误码归类：
  - `SNAPSHOT_REQUEST_INVALID`：入参非法、互斥、超限、缺修订或伪造字段。
  - `SNAPSHOT_UNVERIFIED_SOURCE`：缺来源或任务证据、`wrong-path`、非静帧、未核验任务、摘要/像素/机位/检查点不符。
  - `SNAPSHOT_METADATA_INVALID`：`poster-manifest.json` 损坏或含重复项、单稿规格与索引不一致、`revision-manifest.json` 对应条目冲突、计划/状态篡改。
  - `SNAPSHOT_SOURCE_CHANGED`：所选稿件缺失/被覆盖、所选 PNG 字节或摘要变化、底图 PNG 字节或摘要变化、冻结前所选文件身份变动。
  - `SNAPSHOT_REQUEST_CONFLICT`：同一 `requestId` 改选稿集合或模式。
  - `SNAPSHOT_BUSY`：另一 Host 持有该请求租约，或修订产物临界区忙。
  - `SNAPSHOT_STORE_CHANGED`：`expectedStoreIdentity` 与当前存储不一致。
- 派生清单：选稿包内 `revisions/<revision>/posters/` 只含所选 `<id>.png`、`<id>.json` 与派生 `poster-manifest.json`；包内 `revisions/<revision>/revision-manifest.json` 的 `posters` 替换为所选条目并保留其余字段。两份文件在计划私有目录生成，含 `derivedFrom`，在 `snapshot-manifest.json.sources[]` 标为 `derived: true` 并记录 `originalBytes`/`originalSha256`；原项目文件不写回。`guarantees.originalSourceBytesPreserved` 在选稿包中为 `false`，并附加 `selectedSourceBytesPreserved: true`、`originalSourceBytesPreservedScope` 与 `derivedFilteredManifests`。

### 2.5 并发冻结、缓存复核与恢复

- 规划阶段在 `withRevisionArtifacts` 锁外完成；仅在提交 `plan.json` 前的短临界区内通过 `withRevisionArtifacts` 复核所选索引、规格、PNG 身份/摘要与底图来源并原子落盘，打包（`archive`）不持有修订产物锁，避免阻塞画廊发布。
- 规划期新增未选海报不阻断选稿；覆写所选海报在冻结前失败且 `planFrozen: false`，清理临时规划目录。
- 冻结后所选 PNG 变化则按固定文件身份校验失败（`SNAPSHOT_SOURCE_CHANGED`），不重算为新稿，未 `ready` 不返回下载链接，仅清理当前尝试的临时载荷；取消已 `ready` 包不删除归档。
- 命中 `ready` 缓存的 `create`（含跨进程/竞争后命中 `ready` 的 `launch` 分支）仍复核所选文件与底图来源；显式 `get`/`open` 查询旧 `exportId` 只验原包。

## 3. 改动文件

- [packages/deepblend/host/lib/index.js](../../../packages/deepblend/host/lib/index.js)：增加 `snapshotPosterSelectionSupported` 能力位。
- [packages/deepblend/host/lib/poster-store.js](../../../packages/deepblend/host/lib/poster-store.js)：在合成与列表回执附加 `specDigest`（不写盘）。
- [packages/deepblend/host/lib/editable-snapshot-plan.js](../../../packages/deepblend/host/lib/editable-snapshot-plan.js)：请求归一化校验、摘要辅助函数、`openVerifiedFrame`、`readSelectedPosters`、二次来源核验、派生筛选清单及 README/清单说明。
- [packages/deepblend/host/lib/editable-snapshots.js](../../../packages/deepblend/host/lib/editable-snapshots.js)：`createForAgent` 选稿身份分支、`statusBase`/`ready`/`readPlan`/`get` 一致性核验、`withRevisionArtifacts` 短临界区冻结及 `ready` 缓存/竞争复核。
- 测试与计数：
  - [deepblend/tests/contract/poster-composition.test.mjs](../../tests/contract/poster-composition.test.mjs)
  - [deepblend/tests/contract/editable-snapshots.test.mjs](../../tests/contract/editable-snapshots.test.mjs)
  - [deepblend/tests/contract/editable-snapshot-archive.test.mjs](../../tests/contract/editable-snapshot-archive.test.mjs)
  - [deepblend/tests/contract/artifact-concurrency.test.mjs](../../tests/contract/artifact-concurrency.test.mjs)
  - [README.zh.md](../../../README.zh.md)：`node:test` 快照数从 `2502` 更新为 `2508`（自计断言保持 `2171`）。

## 4. 验证证据

环境：macOS arm64，Node `v26.11.1`（注：仓库锁定的开发 DSH `0.3.0-rc.2` 声明 `^24.22.3 || >=26.13.1`，本机无 24.22.3，安装有 `EBADENGINE` 警告但全部链接与测试正常执行），DSH `0.3.0-rc.2`，`sharp 0.35.5`，Python 3。

| 检查 | 结果 |
| --- | --- |
| 基线候选回归（`poster snapshots\|poster paths`） | 3/3 通过 |
| PR 1 四份契约测试（`poster-composition` / `editable-snapshots` / `editable-snapshot-archive` / `artifact-concurrency`） | 47/47 通过（较基线新增 6 项 `node:test` 用例） |
| 全量 `npm test`（无 Blender 层） | 首次未设临时 `DSH_HOME` 时 164/165 通过，唯一失败 `preset-source.test.mjs` 系检查到宿主机 `~/.dsh/.agent-presets/` 漂移；设置临时 `DSH_HOME` 后 `preset-source.test.mjs` 19/19 通过 |
| `deepblend/tests/composition/ui-plane.e2e.mjs` | 346/346 通过 |
| 独立 Python `zipfile` 验包（真实 `BlenderStudio` + `sharp` 海报 + 2560×1440 静帧，A/B/全量/无海报 4 包） | A（13 成员、`95989416fcab`）、B（13 成员、`900eab3b3be1`，零 `v1` 泄漏，W PNG/规格原字节同 A）、ALL（15 成员、`83f684b9ac55`）、NONE（8 成员、`95cc1cb8e0e1`）均通过 CRC、无重复成员、清单逐文件字节与 SHA-256、独立解压及重启回取 A 流摘要核对 |
| 同步与质量检查（`setup:check` / `client:sync:check` / `presets:sync:check` / `recipes:check` / `quality:check` / `version:check` / `release:check` / `publish:check`） | 全部通过 |
| `docs:counts` | 通过（`2171` 自计 / `2508` `node:test`，131 个文件） |
| `publish:dry-run` | 提交前因未提交变更被阻断，待独立提交后复跑确认 |

## 5. 已知风险与边界

1. **未安装 Blender**：本机未安装 `/Applications/Blender.app` 或 `.tools/Blender.app`，本次未实跑真实 Blender 渲染套件（`tool-plane-m3.e2e.mjs`、`still-delivery-ui.e2e.mjs`、`photography-ui.e2e.mjs` 与 `npm run test:acceptance`）；真实 Blender 出图与重开验收需由 CI 或 PR 4 环境执行。
2. **Node 版本差异**：本机运行 Node `v26.11.1`，低于 `@deepseek-ai/dsh@0.3.0-rc.2` 声明的 `>=26.13.1`（`24.22.3` 分支见 CI）；CI 将在 Node `24.22.3` 上复核。
3. **1ms `ready` 竞争窗口**：若另一进程恰好在 `create()` 首次检查 `ready()` 返回空之后、`launch()` 获取租约前完成归档，且此时所选文件已损坏，`launch()` 会在 `status.json` 记录 `failed`（`SNAPSHOT_SOURCE_CHANGED`）而不覆盖 `exports/<exportId>`；初始返回了 `preparing` 的调用方若立即调用 `get()`，按“显式查询只验原包”契约仍会看到 `ready`，再次调用 `create()` 则会直接拒绝。
4. **全量模式与脱敏边界**：全量模式仍保留历史错图入包可能；派生清单仅筛选 `revision-manifest.json` 与 `posters/poster-manifest.json` 的海报条目，其他历史记录、路径及内嵌资源不承诺脱敏。
5. **待跟进工作**：PR 2（DSH 工具静帧透传与选稿）、PR 3（工作台选稿交互与复拍）、PR 4（双产品双入口真实 Blender/Chrome 验收与重开）不在本 PR 范围。
