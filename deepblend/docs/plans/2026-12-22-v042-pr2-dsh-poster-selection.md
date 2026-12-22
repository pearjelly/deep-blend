# DeepBlend v0.42.0 第二阶段 PR 2 · DSH 对话工具静帧与选稿实现及验证报告

2026-12-22（Asia/Shanghai）｜范围：仅 PR 2（`packages/deepblend/tool`、工具专项测试、中英文工具指南）｜基线：`73d9d44b67f0896ffbb111689b9bfeabd2f5aa2a`（PR #123）

## 1. 基线与边界

- **主线核实**：已执行 `git fetch origin main`，确认 `73d9d44b67f0896ffbb111689b9bfeabd2f5aa2a` 为 `origin/main` 祖先且正是当前分支起点（已合入第二阶段 PR 1 Host 选稿契约）。
- **实施范围**：仅修改 `packages/deepblend/tool/lib/render-tools.js`、4 份工具契约测试及中英文工具指南 [tool-contracts.md](../tool-contracts.md) / [tool-contracts.en.md](../tool-contracts.en.md)。
- **严格隔离**：未修改 `packages/deepblend/host`、`packages/deepblend/ui` 及其路由、`packages/deepblend/contracts`、`packages/deepblend/bundle`、另一个工作区或 `README.zh.md`（避免与并行 PR 3 冲突）；未顺带实现 PR 4；未升版本号，未自行合并或发版。

## 2. 对齐 Host 契约的关键改动

1. **`blender_final_render` 静帧参数与能力门禁**（[render-tools.js](../../../packages/deepblend/tool/lib/render-tools.js)）
   - 新增可选顶层参数 `deliveryKind`（enum: `["still"]`）与 `stillPreset`（enum: `["still-2560x1440"]`），通过 `definedFields` 透传给 `startFinalRender`。未传入时影片渲染入参与输出语义不变。
   - 按实际传入字段分别严格校验 Host 能力 `stillImageDeliverySupported === true` 与 `stillDeliveryPresetSupported === true`；能力缺失直接返回 `BLENDER_RUNTIME_UNAVAILABLE` 并提示升级重启 profile，**零次**调用 Host。
   - 发起前拒绝多帧区间、多帧/空 `frames` 数组、`frames` 与 `frameStart`/`frameEnd` 不一致、非法枚举、以及与 `useShotCameras: true` 或 `resumeJobId` 混用。
   - 启动成功文本提示轮询 `blender_job_status` 确认 `delivery.kind:"still"` 与 `delivery.verified:true` 后再合成海报。
2. **`blender_job_status` / `describeJobLines` 静帧回显**
   - 按已合入 Host `_canonicalRenderJob` 契约读取 `job.delivery`（`kind === "still"`）：回显核验状态（`verified: yes/no`）、实际像素尺寸、帧号、机位、字节数和 PNG SHA-256；普通影片任务输出保持不变。
3. **`blender_poster_compose` 逐张 `specDigest`、改稿与部分失败恢复**
   - 在返回文本中显式回显 `posterId`、`specDigest`、`sha256`、来源（`render-frame` 的 `renderJobId`/`frame`/`cameraId` 或非静帧提示）及可直接复用的 `{posterId, specDigest, sha256}` 三元组；当有效时将 `specDigest` 附入 `imageSource`。
   - 兼容旧 Host 缺 `specDigest` 或异常值：输出明确提示，不得将修订级 `posterDigest` 冒充单张 `specDigest`，且不在 `imageSource` 中写入无效摘要。
   - 更新工具描述与中英文指南：共用文案按画幅逐张调用，部分失败只补失败项、缺一张不导出；改稿优先使用新 `posterId` 另存，覆盖旧 ID 时提示旧单图链接可能报 `POSTER_NOT_FOUND`（旧 ZIP 仍可取回）；缺回执时不凭标题猜 ID，引导回工作台重选。
4. **`blender_export.editable.posterSelection` 严格透传、防退化与回执核验**
   - 在 `editable` 下新增严格 `posterSelection` schema（`additionalProperties: false`，元素仅限 `posterId`、`specDigest`、`sha256` 必填字段），保留 `jobId` 与 `editable` 互斥，并拦截未声明键与 `editable.posterDigest`。
   - 使用 `Object.hasOwn` 判定字段存在性：只要存在 `posterSelection`（含 `null` / `undefined` / `[]`），均按选稿语义处理，禁止与 `includePosters`（含 `false`）混传。
   - 严格校验 `exportAgentEditableSnapshot` 方法存在及 `snapshotPosterSelectionSupported === true`；任一缺失即返回 `BLENDER_RUNTIME_UNAVAILABLE` 并提示升级重启，**零次**调用 `exportAgentEditableSnapshot` 或 `exportProject`，**绝不退回全量**。
   - 校验显式已保存 `revision`、1–16 项唯一合法 `posterId`（含 Windows 保留名与尾点拦截）及 64 位小写十六进制摘要，按 `posterId` 代码单元升序归一化后透传。
   - 新增 `validateSelectedPosterReceipt` 与 `editableSnapshotResult` 核验逻辑（供 `blender_export` 与 `blender_job_status({projectId, exportId})` 共用）：
     - 核对 `projectId`、`revision`、`exportId`、`includePosters !== true`、`posterSelection` 与本地复算的 `posterSelectionDigest`；
     - `ready` 态额外核对 `includedPosters` 逐项 9 字段与所选三元组、`archive.bytes`/`archive.sha256` 及 `downloadUrl`，任一丢字段/缺项/不符即返回 `SNAPSHOT_METADATA_INVALID` 且不展示下载链接；
     - `preparing` 与 `failed`/`cancelled` 态净化剔除异常透出的 `downloadUrl` / `archive` / `includedPosters`，`preparing` 仅给进度，`failed`/`cancelled` 报告错误并提示旧包仍可按原 `exportId` 取回；
     - 无海报与全量旧路径保持向后兼容，全量 `ready` 提示“含全部旧稿，历史底图未逐张重验”。
5. **中英文工具指南**
   - 同步更新 [tool-contracts.md](../tool-contracts.md) 与 [tool-contracts.en.md](../tool-contracts.en.md) 中 `blender_final_render`、`blender_export`、`blender_poster_compose`、`blender_job_status` 章节及英文参数清点表（`<!-- tool-parameters:start -->`）。

## 3. 测试覆盖

- [tool-parameters.test.mjs](../../tests/contract/tool-parameters.test.mjs)：校验全部 21 个工具声明/读取一致性，新增 `blender_final_render` 静帧枚举与 `blender_export.editable.posterSelection` 严格嵌套 schema 检查。
- [host-plane-staleness.test.mjs](../../tests/contract/host-plane-staleness.test.mjs)：以旧/缺陷 Host 替身记录调用次数，覆盖缺 `stillImageDeliverySupported` / `stillDeliveryPresetSupported` / `snapshotPosterSelectionSupported`（含 `undefined`/`false`/`"true"`/`1`）/ 缺 `exportAgentEditableSnapshot` 全部零次退化调用；覆盖静帧多帧、枚举、混用拒绝；覆盖 `posterSelection` 空选、超限（17）、重复、保留名、尾点、伪造字段、缺修订、与 `includePosters`（含 `false`）/`posterDigest` 混传；覆盖丢字段、错摘要、`includePosters:true` 反转、`ready` 缺 `includedPosters`/错 `specDigest`/缺 `archive.sha256`/缺 `downloadUrl`、`preparing` 隐藏异常链接、`failed` 错误透出，以及无海报与全量旧请求回归。
- [render-job.test.mjs](../../tests/contract/render-job.test.mjs)：覆盖 `describeJobLines` 对已核验静帧（像素、帧号、机位、字节、SHA-256）与未核验静帧（`verified: no`）的输出。
- [poster-composition.test.mjs](../../tests/contract/poster-composition.test.mjs)：新增真实 `BlenderStudio` + 真实 `sharp` 海报 + `composeToolPlane` 工具平面用例（明确标注无 Blender 进程、无在线大模型）：串联静帧任务状态核对、共用文案双画幅合成、`specDigest` 回显、部分失败后仅补失败项且不影响 `w`、A/B 轮选稿导出（含逆序归一化与重试一致）、`preparing` 轮询、`ready` 核验、ZIP 成员核对、覆写 `v1` 后旧单图 `POSTER_NOT_FOUND` 与重启 Host 通过 `blender_job_status` 找回 A 包、无海报/全量回归，以及旧/异常 `composePoster` 缺或错 `specDigest` 告警。

## 4. 实际验证结果

环境：macOS arm64，Node `v26.11.1`（注：开发 DSH `0.3.0-rc.2` 声明 `^24.22.3 || >=26.13.1`，安装出现 `EBADENGINE` 警告，测试正常运行），隔离临时 `DSH_HOME`，DSH `0.3.0-rc.2`，`sharp 0.35.5`。

| 检查命令 | 结果 |
| --- | --- |
| `node --test` PR 2 专项（`tool-parameters` / `host-plane-staleness` / `poster-composition` / `render-job` / `tool-plane-output` / `docs-consistency`） | 全部通过：`tool-parameters` `7/7`，`host-plane-staleness` `82/82`，`tool-plane-output` `237/237`，`poster-composition` `9/9`（含新增工具平面测试），`docs-consistency` `32/32`，`render-job` `90/90`；补充本报告后复跑 `docs-consistency` + `documented-counts` 共 `53/53` 通过 |
| 全量 `npm test`（隔离 `DSH_HOME`，无 Blender 层） | `165/165 file(s) passed`（退出码 `0`） |
| `npm run setup:check` | 通过（`18` 个包全部解析正常） |
| `npm run client:sync:check` | 通过（`Bundle client matches the authoritative UI implementation`） |
| `npm run presets:sync:check` | 通过（`the shipped preset copy matches the repository source`） |
| `npm run recipes:check` | 通过（`Recipes validated and mirrors verified`） |
| `npm run quality:check` | 通过（`Validated 3 fixed benchmark case(s).`） |
| `npm run version:check` | 通过（8 份 manifest 均为 `0.41.0`） |
| `npm run release:check` | 通过（`deepblend-bundle.tgz satisfies the release naming rules`） |
| `npm run publish:check` | 通过（7 个包版本校验一致） |
| `npm run docs:counts` | 仅打印快照差异：自计 `2218`（`README.zh.md` 仍为 `2171`，本 PR 新增 47 项），`node:test` `2509`（`README.zh.md` 仍为 `2508`，本 PR 新增 1 项）；CI 不执行该命令，为避免与并行 PR 3 冲突本次未改 `README.zh.md` |

注：开发过程中首轮专项测试捕获一处真实缺陷——缺陷 Host 在 `preparing` 态异常携带 `downloadUrl` 时，`Canonical JSON` 与 `data` 仍透出了该字段；已在 [render-tools.js](../../../packages/deepblend/tool/lib/render-tools.js) 的非 `ready` 选稿分支净化剔除 `downloadUrl` / `archive` / `includedPosters` 并复测通过。

## 5. 限制与未验证项

1. **未安装 Blender**：本机未检测到 `.tools/Blender.app` 与 `/Applications/Blender.app`（检测到 `/Applications/Google Chrome.app`），因此未执行需要真实 Blender 的集成与重开验收（`tool-plane-m3.e2e.mjs`、`still-delivery-ui.e2e.mjs`、`photography-ui.e2e.mjs`、`npm run test:acceptance`），亦未改动 `deepblend/tests/run-all.sh`。
2. **未接入在线大模型对话**：真实 Host 工具平面用例通过 `composeToolPlane` 直接调用注册工具，属于工具验证，不能替代在线模型自动选稿对话验收（归属 PR 4 单独记录）。
3. **Node 版本差异**：本机运行 `v26.11.1`，CI 将在基线 Node `24.22.3` 上再次核对。
4. **未跟踪文件**：工作区根目录下原有未跟踪文件 `package-lock.json` 未纳入 PR 2 提交。
5. **`README.zh.md` 计数快照**：留待 PR 3/PR 4 集成时统一刷新（`2218` / `2509` 及后续 PR 增量）。
