# DeepBlend v0.42.0 第二阶段 PR 4 · 双产品双入口选稿交付真实验收报告

2026-12-22（Asia/Shanghai）｜范围：PR 4（工具清单精确断言修复、端到端真实验收脚本、独立重开脚本、历史升级与故障矩阵、文档与发布草稿）｜基线：`4a5eb156b92304ed61b18fd197d9399715221a06`（已合入 PR `#122`、`#123`、`#124`、`#125`）

> **结论摘要**：技术链路验收通过（`run-8`：**`129/129` 检查全过，4/4 组共 8 份主 ZIP、6 份对照包、4 次重启回取 A、4 个 B 包独立目录搬迁改光 ×1.1 另存二次重开、历史升级与 10 项故障注入全过**；`tool-plane-m3.e2e.mjs` 精确修复为 **`83/83`**）。同时如实记录了**成图构图与对比度发现**（台灯 4:3 `hero` 强制按 `still-2560x1440` 16:9 渲染致顶底裁切、音箱 3:4 竖版裁切与浅色箱体边缘标题对比度）及**尚未执行的放行前置项**（双人人工签字、真实付费在线模型对话、独立用户试用、完整 `run-all.sh` 61 套件连续重跑）。**本 PR 未升版、未打 Tag、未合并、未发版。**

---

## 1. 基线核对与测试环境

- **主线核实**：`git merge-base --is-ancestor 4a5eb156b92304ed61b18fd197d9399715221a06 HEAD` 与 `origin/main` 均返回成功；`git ls-remote origin main` 指向 `4a5eb156b92304ed61b18fd197d9399715221a06`。
- **工作区隔离**：所有工具与运行产物均安装/生成在本工作区 `.tools/` 与 `.deepblend/quality/v042-selected/`（均受 `.gitignore` 忽略），未改动其他工作区；根目录原有未跟踪文件 `package-lock.json` 保持未动且未纳入提交。
- **执行环境**（取自 `.deepblend/quality/v042-selected/run-8/environment.json`）：
  - OS / 架构：`darwin-arm64`
  - Node：`v26.11.1`（注：仓库锁定的开发 DSH `0.3.0-rc.2` 声明 `^24.22.3 || >=26.13.1`，本机安装有 `EBADENGINE` 警告但全部本地测试与真实渲染正常执行；CI 将在 Node `24` / `24.22.3` 上复核）
  - DSH：`0.3.0-rc.2`（隔离 `.tools/dsh`，临时 `DSH_HOME`）
  - Blender：`Blender 5.2.1 LTS`（经官方 SHA-256 `6409e21de809...` 校验安装至 `.tools/Blender.app`）
  - Chrome：`Google Chrome 159.0.8154.113`（真实 CDP 指针与下载驱动）
  - 合成与工具链：`sharp 0.35.5`、`Python 3.14.2`、`ffmpeg 8.1`
  - 系统字体（部分采样，共检出 40 个匹配字体）：`Hiragino Sans GB.ttc`、`STHeiti Light.ttc`、`STHeiti Medium.ttc`、`Helvetica.ttc`、`HelveticaNeue.ttc`、`Arial.ttf`、`SFNS.ttf` 等
  - 配方输入摘要：`deepblend.metal-lamp@2.3.0`（`71d29c99c7d5...`，`shade-diameter-mm` 默认 `209.8`），`deepblend.modular-speaker@2.2.0`（`b1f6aa37c07e...`，`cabinet-width-mm` 默认 `264`）

---

## 2. `tool-plane-m3.e2e.mjs` 82/83 复现与精确修复

- **复现结果**：在修改前执行 `node deepblend/tests/composition/tool-plane-m3.e2e.mjs`，实测 **`82/83`** 通过，唯一失败项为：
  - `the preset plane registers exactly the twenty tools that exist`
  - 运行时实际注册（按字典序）为 **21 个工具**。
- **对比核对**：
  - 合入前基线 `3bb711bf`（`v0.41.0`）的 [ui-api.js](../../../packages/deepblend/contracts/lib/ui-api.js) `UI_TOOL_CARD_KEYS` **已包含 21 个工具**（含 `blender_poster_compose`，于提交 `d4c2a674` 引入）。
  - 当前 `packages/deepblend/tool/lib/*.js` 实际 `name: 'blender_*'` 注册定义恰好 **21 个**；[README.zh.md](../../../README.zh.md) 与 [tool-contracts.md](../tool-contracts.md) 亦均记载为 **21 个**。
  - 仅 `deepblend/tests/composition/tool-plane-m3.e2e.mjs` 的硬编码 `EXPECTED` 数组停留在 20 个，漏列 `'blender_poster_compose'`。
- **修复方式**：在 [tool-plane-m3.e2e.mjs](../../tests/composition/tool-plane-m3.e2e.mjs) 中将 `'blender_poster_compose'` 按字典序补入 `EXPECTED`，保持 `JSON.stringify(names) === JSON.stringify(EXPECTED)` 精确等值校验（未放宽断言），同步修正注释与 `run-all.sh` 中的套件标签（`nineteen` → `twenty-one`）。
- **复跑结果**：**`83/83` 全部通过**（含真实 Blender 渲染、取消进程核验、续渲、缺 `ffmpeg` 恢复与分镜交付）。

---

## 3. 真实验收矩阵结果（`run-8`：`129/129`）

驱动脚本：[selected-poster-delivery.e2e.mjs](../../tests/e2e/selected-poster-delivery.e2e.mjs)（已接入 [run-all.sh](../../tests/run-all.sh)）｜独立重开脚本：[verify-selected-poster-reopen.py](../../tests/lib/verify-selected-poster-reopen.py)｜原始证据目录：`.deepblend/quality/v042-selected/run-8/`（未提交仓内）。

四组均使用独立项目、先显式保存初始参数（台灯 `230 mm`、音箱 `264 mm`）为 `r0001`，再修改为目标尺寸（台灯 `220 mm`、音箱 `300 mm`）保存为 `r0002`（`r0001` 检查点 SHA-256 保持不变），仅在 `r0002` 完成 **1 次** 真实 `hero` 第 1 帧、`final` 采样（128 spp）、`still-2560x1440` 已核验静帧，A/B 两轮共用该静帧且未在 A/B 之间再保存新场景修订。全部海报使用 `product-hero` 模板，V1/V2 为 `poster-3x4`（`1800×2400`），W 为 `poster-16x9`（`2560×1440`）。

### 3.1 八份主交付 ZIP 与重启回取 A

| 组别 | 入口与界面/语言 | 静帧任务 / 帧摘要 | A 轮（V1 + W） | B 轮（V2 + W） | 重启回取 A | 跨轮校验 |
| --- | --- | --- | --- | --- | --- | --- |
| `lamp-dsh` | 真实 DSH 工具定义 + Host + Blender | `render-0001` / `1292efdd9d22` | `snapshot-f5138b51...` · `10,524,796 B` · 16 条目 · `c9f84e11f243` | `snapshot-54d05bd5...` · `10,525,393 B` · 16 条目 · `b79d06e6ef71` | `c9f84e11f243`（一致） | W 原字节一致；V1 泄漏 `0` |
| `lamp-ui` | Chrome 中文独立页 `/deepblend/workbench` + 英文控制台冒烟 | `render-0001` / `8d5629af68a4` | `snapshot-6e54b5d6...` · `10,532,088 B` · 16 条目 · `739d630871e0` | `snapshot-9bde0f5c...` · `10,532,530 B` · 16 条目 · `1dead2699aa7` | `739d630871e0`（一致） | W 原字节一致；V1 泄漏 `0` |
| `speaker-dsh` | 真实 DSH 工具定义 + Host + Blender | `render-0001` / `96e248d2f13f` | `snapshot-276b33b4...` · `17,993,791 B` · 16 条目 · `e520982a842f` | `snapshot-c65bc350...` · `17,992,604 B` · 16 条目 · `0a9d03b451d0` | `e520982a842f`（一致） | W 原字节一致；V1 泄漏 `0` |
| `speaker-ui` | Chrome 英文 DSH 控制台（经账号菜单切至 `en`）+ 中文独立页冒烟 | `render-0001` / `0086ac051138` | `snapshot-ef765696...` · `17,998,331 B` · 16 条目 · `1e60c9ebf16e` | `snapshot-26738c28...` · `17,997,685 B` · 16 条目 · `faf631245cd6` | `1e60c9ebf16e`（一致） | W 原字节一致；V1 泄漏 `0` |

**逐包核对内容（8/8 通过）**：ZIP 字节数与 SHA-256 同回执一致；Python `zipfile.testzip()` 无 CRC 错误；无重复条目与路径穿越；`file-manifest.json` 与实际条目一一对应且字节/摘要逐项相符；`revisions/r0002/scene.blend` 与 `scene-spec.json` 与原修订逐字节一致；区分规范化 `digest` 与文件 SHA-256；海报目录恰含 2 张经 `@deepblend/dsh-blender-contracts` `decodePng` 解码验证的 PNG（`1800×2400`、`2560×1440`）、2 份同名 PosterSpec JSON 与 1 份派生 `poster-manifest.json`；派生 `revision-manifest.json` 与 `poster-manifest.json` 均记录 `derived: true`、`originalBytes` 与 `originalSha256`，`guarantees.originalSourceBytesPreserved === false`、`selectedSourceBytesPreserved === true`；B 包全文件与清单扫描均未出现 V1 的 `posterId`、`specDigest`、PNG `sha256` 及路径。

**各组海报三元组摘要（前 12 位）**：

| 组别 | V1（ID / 标题 / spec / png） | W（ID / 标题 / spec / png） | V2（ID / 标题 / spec / png） |
| --- | --- | --- | --- |
| `lamp-dsh` | `lamp-dsh-v1` / `暖光` / `b5db949bf1c3` / `ad1af51e50d2` | `lamp-dsh-w` / `暖光` / `c8234e65ce06` / `08d3f8f163b7` | `lamp-dsh-v2` / `夜读` / `27712c714746` / `280370742f7a` |
| `lamp-ui` | `poster-20261222091445-5c8c81fb` / `暖光` / `e3d8b34fe928` / `dcca07fc617c` | `poster-20261222091447-c18791dc` / `暖光` / `4f8052736986` / `449468510bc5` | `poster-20261222091452-61109806` / `夜读` / `b6f086225ddb` / `c7e1f39c7de1` |
| `speaker-dsh` | `speaker-dsh-v1` / `Studio Sound` / `692d6a4f84c2` / `23597bd25e11` | `speaker-dsh-w` / `Studio Sound` / `310196c7ed3d` / `fe1ced7e2d51` | `speaker-dsh-v2` / `Room Sound` / `506967591d82` / `ee183233743d` |
| `speaker-ui` | `poster-20261222092018-edae3c55` / `Studio Sound` / `5d6c924d4eac` / `e6cbdfdf4f34` | `poster-20261222092019-dbb71c54` / `Studio Sound` / `e99af6d6c201` / `23223bc60a73` | `poster-20261222092024-e4ffd3df` / `Room Sound` / `83b538df3c1e` / `414a8d7bf1e7` |

**UI 专项核验**：`lamp-ui` 与 `speaker-ui` 均确认选稿模式默认 `0` 勾选；所有选稿 POST 均命中 `/editable-snapshots/selected-posters` 且无 `includePosters`/`posterDigest`（零次退回旧路由）；B 成功后仍显示并可重新下载旧包 A（SHA-256 逐字节一致）；页面重载后准确恢复当前 B 与旧包 A；浏览器控制台错误均为 `0`；相反语言/页面冒烟（`lamp-ui` 英文控制台、`speaker-ui` 中文独立页）均验证 A 下载摘要一致。

### 3.2 非主包对照（6 份，不计入 8 份主包）

| 组别 | 对照类型 | `exportId` | 海报数 | SHA-256（前 12 位） | 结果 |
| --- | --- | --- | ---: | --- | --- |
| `lamp-dsh` | 逆序重试 `[V2, W]` vs `[W, V2]` | `snapshot-54d05bd5...` | 2 | `b79d06e6ef71` | 同 `exportId`、同 ZIP 字节 |
| `lamp-dsh` | 全量 `includePosters: true` | `snapshot-e680db90...` | 3 | `2f7474bc76bc` | 含 V1、W、V2（18 条目） |
| `lamp-dsh` | 无海报 `includePosters: false` | `snapshot-e17ae2b9...` | 0 | `d3cec5c2522b` | 零海报文件（11 条目） |
| `speaker-dsh` | 逆序重试 `[V2, W]` vs `[W, V2]` | `snapshot-c65bc350...` | 2 | `0a9d03b451d0` | 同 `exportId`、同 ZIP 字节 |
| `speaker-dsh` | 全量 `includePosters: true` | `snapshot-aae1c638...` | 3 | `52c268abcaed` | 含 V1、W、V2（18 条目） |
| `speaker-dsh` | 无海报 `includePosters: false` | `snapshot-e17ae2b9...` | 0 | `8ee584d48aa9` | 零海报文件（11 条目） |

### 3.3 四个 B 包独立目录搬迁、改光（×1.1）、另存与二次 Blender 重开（4/4）

全部 4 个 B 包均完整解压至项目目录外的 `.deepblend/quality/v042-selected/run-8/relocated/<group>/`，原包只读；首轮 Blender 后台进程（`--factory-startup --disable-autoexec`）校验几何/装配/相机并把非零灯光能量乘以 `1.1` 后 `save_as_mainfile(..., copy=True)` 另存至 `resaved/<group>/`，再由第二个独立 Blender 进程重开核验。

| 组别 | 主尺寸与联动核对（对比 `r0001`） | 改动灯光（原值 → 重开实测） | 另存文件 SHA-256 | 原包/原 `.blend` 不变 |
| --- | --- | --- | --- | --- |
| `lamp-dsh` | 灯罩外径 `230.000 → 220.000 mm`；内衬 `221.946 → 212.076 mm`；颈口与灯泡位移 `0 m` | `db_light__bulb-practical`：`1.1500 → 1.2650` | `59189409aa44` | 是 |
| `lamp-ui` | 灯罩外径 `230.000 → 220.000 mm`；内衬 `221.946 → 212.076 mm`；颈口与灯泡位移 `0 m` | `db_light__bulb-practical`：`1.1500 → 1.2650` | `8cae3c20c594` | 是 |
| `speaker-dsh` | 箱宽 `264.000 → 300.000 mm`（`+36.000 mm`）；4 块盖板/密封圈同步 `+36.000 mm`；格栅/喇叭/旋钮/脚垫位移 `±18.000 mm` 且自身尺寸变化 `0 mm` | `db_light__fill-softbox`：`2.8000 → 3.0800` | `40c076115010` | 是 |
| `speaker-ui` | 同上（箱宽 `264.000 → 300.000 mm`，4 盖板 `+36.000 mm`，随动件 `±18.000 mm` / 自身变化 `0 mm`） | `db_light__fill-softbox`：`2.8000 → 3.0800` | `3442201a8b70` | 是 |

### 3.4 历史升级与故障注入矩阵（隔离 `legacy-upgrade` 存储）

在隔离副本中用真实 Blender `r0001` 静帧 + 预览构建预升级全量包（`oldAZipSha256: d1e6021a3c9c`，`11,759,174 B`）、可信旧静帧稿 `trusted-w`、预览试排稿 `trial-preview` 及待覆写稿 `old-v1`，并克隆注入各故障（结果全部通过）：

| 场景 | 预期结果 | 实测结果 | `planFrozen` |
| --- | --- | --- | --- |
| 可信旧静帧稿单独选稿导出 | `ready` | `ready` | — |
| 预览图作为选稿来源 (`preview-source`) | `SNAPSHOT_UNVERIFIED_SOURCE` | `SNAPSHOT_UNVERIFIED_SOURCE` | `false` |
| 错误 `expectedStoreIdentity` | `SNAPSHOT_STORE_CHANGED` | `SNAPSHOT_STORE_CHANGED` | 同步拒绝 |
| 覆写 `old-v1` 后查旧单图摘要 | `POSTER_NOT_FOUND` | `POSTER_NOT_FOUND` | 同步拒绝 |
| 覆写 `old-v1` 后重读旧 A ZIP 流 | SHA-256 不变 | `d1e6021a3c9c` 一致 | — |
| 篡改海报 PNG (`changed-png`) | `SNAPSHOT_SOURCE_CHANGED` | `SNAPSHOT_SOURCE_CHANGED` | `false` |
| 篡改单稿路径与索引不符 (`wrong-path`) | `SNAPSHOT_METADATA_INVALID` | `SNAPSHOT_METADATA_INVALID` | `false` |
| 损坏海报清单 JSON (`changed-spec-corrupt-manifest`) | `SNAPSHOT_METADATA_INVALID` | `SNAPSHOT_METADATA_INVALID` | `false` |
| 任务未核验 (`changed-job-binding`) | `SNAPSHOT_UNVERIFIED_SOURCE` | `SNAPSHOT_UNVERIFIED_SOURCE` | `false` |
| 索引同步篡改但携带旧摘要 (`wrong-path-stale-digest`) | `SNAPSHOT_SOURCE_CHANGED` | `SNAPSHOT_SOURCE_CHANGED` | `false` |
| 索引与摘要均对齐伪造错路径 (`wrong-path-aligned-manifest`) | `SNAPSHOT_UNVERIFIED_SOURCE` | `SNAPSHOT_UNVERIFIED_SOURCE` | `false` |
| 遗留项目继续走 `includePosters: true` 全量导出 | `ready`（含旧稿/预览稿） | `ready` | — |

### 3.5 操作成本与耗时记录

| 组别 | 共用文案输入 | 成功合成 | 横版返工 | 工具调用数 / 人工干预 / 重试 | 等待耗时 | 主动耗时 | 总耗时 |
| --- | ---: | --- | ---: | --- | ---: | ---: | ---: |
| `lamp-dsh` | 1 | `2+1` | 0 | `86` / `0` / `0` | `94.8 s` | `27.2 s` | `126.5 s` |
| `lamp-ui` | 1 | `2+1` | 0 | 工作台点击 / `0` / `0` | `114.5 s` | `24.7 s` | `139.2 s` |
| `speaker-dsh` | 1 | `2+1` | 0 | `104` / `0` / `0` | `121.8 s` | `30.6 s` | `157.7 s` |
| `speaker-ui` | 1 | `2+1` | 0 | 工作台点击 / `0` / `0` | `147.8 s` | `26.8 s` | `174.5 s` |

（注：自动化工具调用与脚本驱动浏览器不含在线模型推理耗时，也无法推算旧流程节时；旧流程不支持按所选稿精准打包。）

---

## 4. 目视审阅发现（不替代双人人工签字）

已在本地审阅 `lamp-dsh`（`run-3`）、`lamp-ui`（`run-4`）、`speaker-dsh` 与 `speaker-ui`（`run-7`）全部 16 张海报形态与 `run-8` 重载/冒烟界面截图。主要发现如下：

1. **字形与排版**：中文标题（`暖光`、`夜读`）与英文标题（`Studio Sound`、`Room Sound`、角标 `DEEPBLEND STUDIO`）清晰锐利，零缺字、零乱码、零溢出。
2. **台灯 16:9 机位裁切（待产品/审阅决策）**：`metal-lamp@2.3.0` 原生 `preview`（`768×576`）与 `final`（`1024×768`）均按 **`4:3`** 取景（已核对 `lamp-dsh-r0002-preview.png` 整灯完整）。按任务书固定矩阵强制以 `still-2560x1440`（`16:9`）渲染 `hero` 第 1 帧后，水平视角保持而上下被截断，导致 **台灯顶部弯臂/颈口与底部底座边缘/调光旋钮被裁切**；再由该 16:9 静帧裁切 `3:4` 竖版海报时裁切进一步加重。此为相机/画幅不匹配问题（[usage.en.md](../usage.en.md) 已提示需重新取景），并非选稿打包缺陷。
3. **音箱 3:4 竖版裁切与亮底标题对比度（待人工评审）**：`16:9` 横版音箱主体完整（格栅、旋钮、灯珠、线缆均可见）；但 `3:4` 竖版直接从 `16:9` 静帧居中裁切后，**左侧格栅外圈与右侧白色箱体被截断**；此外英文控制台版（带 `DEEPBLEND STUDIO` 角标）的白色 `Studio Sound`/`Room Sound` 标题压到浅米白箱体左上角边缘，局部对比度下降。
4. **工作台界面**：中文独立页（`lamp-ui`）与英文 DSH 控制台（`speaker-ui`）的「已确认选稿」「本包固定海报清单」「上一次成功导出的 ZIP（旧包）」「可复制回执」均布局清晰、换行正常，相反语言/页面冒烟（`lamp-ui-08-smoke-console-en.png`、`speaker-ui-08-smoke-standalone-zh.png`）均可正常显示并下载原 A 包。

---

## 5. 计划回归与仓库检查结果

| 检查项 | 结果 |
| --- | --- |
| 基线候选回归（`poster snapshots\|poster paths`） | **`3/3` 通过** |
| `deepblend/tests/composition/tool-plane-m3.e2e.mjs`（修复前 / 修复后） | **`82/83` → `83/83` 通过** |
| `deepblend/tests/e2e/selected-poster-delivery.e2e.mjs`（`run-8`） | **`129/129` 通过**（4/4 组、8 主包、6 对照、4 重开、10 故障） |
| `deepblend/tests/e2e/still-delivery-ui.e2e.mjs`（真实 Chrome + Blender） | **`18/18` 通过** |
| `deepblend/tests/e2e/photography-ui.e2e.mjs`（真实 Chrome + Blender） | **`36/36` 通过** |
| PR 1/2/3 定向契约测试（8 个文件） | **`85/85`** `node:test` 通过（其中 `ui-api` 自计 `90/90` 通过） |
| `deepblend/tests/composition/ui-plane.e2e.mjs` | **`362/362` 通过** |
| `documented-counts` + `docs-consistency` + `release-version` | **`60/60` 通过**（`README.md` / `README.zh.md` 套件与文件数已同步为 `61/225`） |
| `npm test`（全量 165 文件） | 同步 `README` 前 `task-276` 为 **`164/165`**（仅 `documented-counts` 差异）；同步后 `task-310` 为 **`164/165`**（`documented-counts` 已过，仅 `contract/gltf-image-budgets.test.mjs` 偶发退出 1，紧接着单独复跑 **`21/21` 通过**且 `task-276` 亦通过） |
| `npm run setup:check` / `client:sync:check` / `presets:sync:check` / `recipes:check` / `quality:check` / `version:check` / `release:check` / `publish:check` / `docs:counts` | **全部通过**（18/18 包链接同步；8 份清单均为 `0.41.0`；`2218` 自计断言、`2518` `node:test` 用例、131 文件） |
| `npm run publish:dry-run` | 提交后执行并核对结果 |

### 验收脚本迭代过程中发现并修复的问题（`run-1` → `run-8`，均属验收脚本自身）

- `run-1`：Cordis 上下文清理应使用 `ctx.fiber.dispose()` 而非 `ctx.stop()`。
- `run-2`：`composeRealHostAndTools` 的 `projectsRoot` 须位于 `workspaceRoot` 内（对齐 `operator-layer.mjs`）；`blender_recipe_parameters read` 返回 `parameters[]` 数组而非 `values` 对象。
- `run-3`：`lamp-ui` 读取 `/render` 响应前需等待 `rec.response !== undefined`。
- `run-4`：Chrome CDP 在同一下载目录重下同名旧包 A 时未生成新文件名；为 A、B、`previous-A` 分别使用独立子目录。
- `run-5`：重载后需等待 `[data-view-tab="revisions"]?.disabled === false`（已由独立 Chrome 探针复现证实，非工作台缺陷）。
- `run-6`：DSH 控制台语言切换入口在「账号菜单」（`aria-label="账号菜单"`），而非插件「更多」菜单。
- `run-7`：`speaker-ui` 控制台重载后需先 `dismissFirstRunDialogs` 并等待 `elementFromPoint` 确认可点击再点页签。
- `diag-legacy` / `diag-legacy-2`：异步规划失败经 `status.json` 返回（非同步抛异常），且篡改错路径若携带旧摘要会正确报 `SNAPSHOT_SOURCE_CHANGED`，携带篡改后的 `posterSpecDigest` 才报 `SNAPSHOT_UNVERIFIED_SOURCE`（两者均已纳入 `run-8`）。

---

## 6. 未测项、限制与放行建议

1. **未测项**：
   - **两位人工审阅者正式签字**：本文第 4 节为维护者 Agent 目视记录，不能替代两位人工审阅者的成图签字。
   - **真实付费在线模型对话验收与 3 名非维护者独立试用**：按要求未调用付费在线模型，也未招募外部试用者；当前仅验证真实 DSH 工具定义与 Chrome 工作台操作。
   - **`bash deepblend/tests/run-all.sh` 全套 61 套件连续执行**：为避免重复长渲染，本次执行了第 6 节列出的专项（`tool-plane-m3`、`selected-poster-delivery`、`still-delivery-ui`、`photography-ui`、`ui-plane`）与全部契约层 `npm test`；发版前须连续跑完 61 套件并核对目标平台 CI。
   - **其他平台（Linux/Windows）**：本次真实验收仅在 `darwin-arm64` 完成；CI 将在 `ubuntu-24.04` 复核契约层与既有 Linux Blender/Chrome 专项。
2. **建议动作**：
   - 就**技术交付闭环（选稿装包、零 V1 泄漏、W 原字节一致、旧回执重取、搬迁改光二次重开、历史故障拦截）**而言，本候选已具备 PR 合入条件。
   - 若要求本次商业成图直接作为发布放行门槛，需先由负责人确认第 4 节中台灯 `4:3 → 16:9` 裁切及音箱 `3:4` 裁切/亮底对比度是否作为阻断项（建议后续在配方或交付指南中补充适配 `16:9`/`3:4` 的取景与浅底文字描边/暗遮罩改进，本 PR 遵循不越界原则未修改配方或合成器实现）。
