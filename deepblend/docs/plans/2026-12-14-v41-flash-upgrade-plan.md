# DeepSeek-V4.1-Flash-1214 驱动的 `pearjelly/deep-blend` 架构能力与示例升级方案

> **制定日期**：2026-12-14（Asia/Shanghai）
> **基线提交**：`origin/main` @ `73d6755c`（DeepBlend Studio `v0.40.0`，含 PR #114 发布记录与 PR #115 Issue #45 本地化收口）
> **文档路径说明**：本仓库主文档平面位于 `deepblend/docs/`（仓库根目录无 `docs/`），且 `deepblend/tests/contract/docs-consistency.test.mjs` 会校验 `deepblend/docs/*.md` 顶层文档中的 JSON/Patch 示例与固定手册集合。因此本方案落盘于 `deepblend/docs/plans/2026-12-14-v41-flash-upgrade-plan.md`，既符合仓库文档目录结构，也不破坏既有 `docs-consistency` 契约门禁。
> **当前阶段约束**：本文件为架构与实施规划文档，尚未修改任何业务源码。

---

## 零、核心背景与目标对齐

DeepSeek 官方发布的 **DeepSeek-V4.1-Flash-1214**（《DeepSeek V4.1 Flash 进阶更新：自主执行，一步到位》）带来四项直接影响 `deep-blend` 架构与产品体验的代际变化：

1. **并行工具调用显著缩短端到端耗时**：在相近输出长度下，模型通过同一轮并发发出多个工具调用，大幅压缩等待工具返回与推理往返次数。
2. **DeepSeek Harness（DSH）升级至 `0.3.0-rc2` 与 CUA（Computer Use Agent）**：宿主进入 `0.3.0-rc2`，模型增强了屏幕视觉读取与长程跨工具自主操作能力。
3. **「室内实拍参考图 → Blender 还原建模 → 高质量渲染 → 海报平面成品」闭环（官方示例 3）**：仅凭一张室内家居静态照片即可重建完整多物体空间、高质量渲染并出图排版；原文后段使用 Photoshop（PS），`deep-blend` 需要提供不强依赖本地 PS、可复现的原生轻依赖交付链路。
4. **许愿式编程持续强化**：从零构建复杂多物体 3D 场景时所需人工拆解指令更少、结构还原力更强，但前提是底层工具链不出现隐性并发冲突、上下文膨胀或单品假设阻塞。

**本次升级总目标**：在不破坏 `deep-blend` 核心契约（`SceneSpec` 为事实来源、不可变修订、宿主写权限与安全沙箱、`verified` 交付证据链）的前提下，补齐**参考图空间重建**、**并发工具安全与提速**、**3D 到海报原生合成交付**与 **DSH `0.3.0-rc2` 适配**四大能力，并升级 5 个内置配方与新增室内家居+海报标杆案例。

---

## 一、现状差距矩阵（基于 `origin/main` @ `73d6755c` 源码实查）

| 能力维度 | V4.1-Flash-1214 能力特征 | `deep-blend` 现有短板与约束 | 涉及源码/文档位置 | 影响等级 |
| --- | --- | --- | --- | --- |
| **1. 参考图驱动复杂/室内场景重建** | 单张实拍室内照片驱动多物体 3D 还原建模、透视匹配、光照还原与视觉自检 | **① 定位与配方偏差**：当前 5 个内置配方全为单品桌面台面、`4:3` 比例、`plane` 地面且均未设置 `world.environment`；`interior-room` 仅作回归测试夹具（极简方块沙发/茶几/屏风），无真实室内标杆案例。<br>**② 参考图仅用于事后审阅**：`SceneSpec.project.referenceImages` 最多 4 张，仅支持 `blender_visual_review` / `blender_visual_autofix` 后端对照，缺少「参考图 vs 主视角渲染图」并排对比图生成，也无室内透视/地平线参考辅助。<br>**③ 单主体假设冲突**：`resolveReviewSubject` 与 `visual-issue.js` 强绑定单个 `subjectId`（要求占比 `0.04~0.60`、居中容差 `0.10`、可见度 `>=0.75`），多主体室内场景易误扣分；`blender_camera_fit` 面向外部包围盒框选整机，不适用于相机处于室内四壁内部的取景校验。<br>**④ 空间构建效率低**：`generator.shape` 仅 11 种基础几何，`modifiers` 无面向建筑/室内门窗开洞、房间围合或墙面吸附放置（`blender_place_on_surface` 仅垂直 Z 轴落位），拼装复杂家具易写出超长 `mesh` 数组触发 `MALFORMED_RESPONSE`（历史佛塔案例记录 6.8KB–7.8KB 工具参数失败与 0.2899m 悬浮缺陷）。 | `deepblend/recipes/*`<br>`deepblend/fixtures/interior-room/scene-spec.json`<br>`packages/deepblend/contracts/lib/visual-issue.js`（L93-120）<br>`packages/deepblend/contracts/lib/schemas/scene-spec.schema.json`（L18-165）<br>`packages/deepblend/host/lib/camera-fit.js`<br>`packages/deepblend/host/lib/surface-placement.js`<br>`packages/deepblend/host/lib/index.js`（L5782-5953）<br>`deepblend/docs/deepseek-1017.md`（L69-97） | **P0** |
| **2. 并行工具调用提速** | 单轮并发发出多个 `tool_calls`，减少往返轮次与等待耗时 | **① 全局诊断渲染单锁阻塞并发**：`renderViews` 在 `request.mode !== undefined` 时检查 Host 实例级单布尔锁 `this._diagnosticPreviewRunning`，同一轮并行调用 `beauty` 与 `clay` 检查（恰好是 `SKILL.md` L322-324 推荐流程）或跨项目诊断会立即报 `RENDER_JOB_CONFLICT`。<br>**② 同项目批量资产导入撞锁**：`blender_asset_ingest` 每导入 1 个文件都在发布阶段（写 `assets/manifest.json`）独占 `withProjectWriter`；并发导入多张参考图/贴图/家具模型会相互触发 `REVISION_CONFLICT`。<br>**③ 串行渲染与冷启动开销**：`deepblend_views.py` 在单 Blender 进程内顺序循环 `for position, entry in enumerate(entries)` 渲染多视角；`provider-local` 的 `sessionActions` 默认为空 `[]`，每次工具调用均冷启动 Blender 子进程。<br>**④ `SKILL.md` 缺并发规约**：当前指令只强调“一次 patch 改一件事”，未区分“只读/多视角预览可并行”与“同项目写操作需合并原子 patch/序列化”，极易诱导 V4.1-Flash-1214 并行发多个 `blender_scene_patch` 全部撞 `REVISION_CONFLICT` 后反复重试。 | `packages/deepblend/host/lib/index.js`（L1125-1158, L1415-1422, L2994-3072）<br>`packages/deepblend/host/lib/project-writer.js`（L94-109）<br>`packages/deepblend/host/lib/artifact-writer.js`<br>`packages/deepblend/provider-local/lib/index.js`（L201, L278-284）<br>`packages/deepblend/provider-local/python/deepblend_views.py`（L140-145）<br>`packages/deepblend/preset/presets/deepblend/skills/deepblend-studio/SKILL.md` | **P0** |
| **3. 3D 渲染 → 海报成品交付** | 3D 高质量渲染图直接进入平面海报设计制图（标题/副标题/角标/版式/多尺寸输出） | **① 无海报合成能力与工具**：现有 `blender_final_render` + `blender_export` 仅产出裸 PNG、MP4 和 `.blend` editable ZIP；`ui/lib/client.js`「导出」页无任何平面版式、文字叠加或海报预览控件。<br>**② 缺乏平面排版友好的 3D 输出**：5 个内置配方均为 `4:3`，虽支持 `still-2560x1440` 和 `project.aspectRatio`，但缺少竖版海报预设（`3:4`、`9:16`、A4）、安全区/留白构图引导及 `shadow_catcher` 阴影捕捉（`filmTransparent: true` 目前仅透明无落地软影）。<br>**③ 产品模式沙箱不可自写脚本**：Product preset（`agent.cordis.yml`）按 SPEC §6.4 严格移除 `tool-bash` 与 `tool-fs`（写权限），模型无法像通用助手那样在本地临时写 Python/PIL 脚本或调 PS 合成海报，必须依赖 Host 原生受控工具。<br>**④ 现有基础未被产品化**：Host 已依赖 `sharp@0.35.5` 且 `deepblend/tools/render-brand.mjs` 验证过 SVG→PNG 矢量光栅化，CI 亦已接入 `fonts-noto-cjk` 字体准备，但均未暴露为产品内工具与 UI。 | `packages/deepblend/tool/lib/render-tools.js`（L214-450）<br>`packages/deepblend/host/lib/index.js`（L4374-4445）<br>`packages/deepblend/host/lib/editable-snapshots.js`<br>`packages/deepblend/contracts/lib/contact-sheet.js`<br>`packages/deepblend/ui/lib/client.js`（L1808-1890, L2308-2325）<br>`packages/deepblend/preset/presets/deepblend/agent.cordis.yml`（L10-62）<br>`deepblend/tools/render-brand.mjs`、`ci-fonts.mjs` | **P0** |
| **4. DSH `0.3.0-rc2` & CUA 协同** | 宿主升级 `0.3.0-rc2`；CUA 桌面与屏幕理解增强；长程自主任务 | **① 宿主版本锚点滞后**：`dsh-baseline.json` 固定 `0.1.5-rc.2`，`bundle/package.json` `engines.dsh` 与 `doctor-requirements.json` 仅认 `0.1.5-rc.2 \|\| 0.2.1-rc.1 \|\| 0.2.2-rc.5`，缺少 `dsh-0.3.0-rc2` 隔离锁与兼容性 CI。<br>**② 审阅预算与裁剪阈值风险**：`bundle/cordis.patch.yml` 默认 `visualReviewModel: deepseek-flash`、`visualReviewMaxTokens: 24000`（历史实测 `max` 推理档会耗尽 24K token 导致空回复）；`agent.cordis.yml` `tool-result-pruner` 仅设 `thresholdChars: 8192`，并行或复杂场景大回执易被截断。<br>**③ CUA 协同边界空白**：`provider-local` 已内置 `sessionSocket` Live Bridge（附着用户打开的 Blender GUI），但默认关闭且文档未与 DSH CUA 衔接；Product 模式（安全封闭）与 Dev/CUA 混合模式（可读写外部文件或控制桌面应用做精修）缺少清晰分层方案。 | `deepblend/tools/dsh-baseline.json`<br>`deepblend/development/compatibility/`<br>`packages/deepblend/bundle/package.json`（L53-55）<br>`packages/deepblend/bundle/lib/doctor-requirements.json`<br>`packages/deepblend/bundle/cordis.patch.yml`（L161-168）<br>`packages/deepblend/preset/presets/deepblend/agent.cordis.yml`（L191-196）<br>`packages/deepblend/provider-local/lib/index.js`（L201-218）<br>`deepblend/docs/deepseek-1017.md`（L120-142） | **P0 / P1** |

---

## 二、核心能力升级方案（分 P0 / P1 / P2）

### P0：高 ROI 必选底座（打通“参考图重建 + 并行提速 + 海报交付 + 0.3.0-rc2”）

#### P0-1 参考图分析与自由/室内多物体场景重建工作流

1. **参考图并排对照渲染与视觉自检闭环**
   - **契约与 Host 扩展**：
     - 在 `packages/deepblend/contracts/lib/schemas/scene-spec.schema.json` 中，为 `referenceImage.purposes` 扩充枚举：`["geometry", "materials", "lighting", "goalFit", "layout", "atmosphere"]`（向后兼容旧 4 项），并支持为参考图声明可选 `targetCameraId`（将参考图绑定到特定检查机位）。
     - 在 `packages/deepblend/contracts/lib/contact-sheet.js` 中新增「**参考图 vs 当前主视角渲染图并排对照（Reference Pair Sheet）**」排版模式：左侧为锁定 SHA-256 的参考图（带等比例缩放与可选 3×3 三分线/地平线辅助线），右侧为当前修订指定机位渲染图（同比例对齐），底部标注修订号、相机焦距与像素尺寸。
   - **工具层改造**：
     - `blender_preview_render` / `blender_preview_views` 增加可选布尔参数 `compareReferenceId?: string`：当项目已绑定该参考图时，直接在一次调用的返回图像附件中返回「参考图 | 当前渲染图」并排对照 PNG，使 V4.1-Flash-1214 无需翻看远古上下文图片就能在同一视窗逐像素比对空间比例、家具朝向、冷暖光比与材质反射。
     - `blender_visual_review`（`host/lib/index.js` `buildReviewerPrompt`）在存在 `layout` / `atmosphere` 参考图时，新增针对室内空间的结构化核查提示：透视消失点/焦距感、家具与地板/墙面接触阴影、主光源（窗光/人工暖光）方向一致性。

2. **多主体场景评审模式（消除单品评分误判）**
   - 在 `SceneSpec.project` 新增可选字段 `reviewMode?: "product" | "scene"`（缺省 `"product"` 保持 100% 向后兼容）。
   - 在 `packages/deepblend/contracts/lib/visual-issue.js` 中为 `reviewMode === "scene"` 设定独立评分规则：
     - 放宽单实体画面占比与居中惩罚（室内场景主角群如沙发+茶几允许分散构图，整体被追踪实体联合覆盖率替代单件 `CENTERED_TOLERANCE = 0.10`）；
     - 保留曝光（`mean`/`p05`/`p95`、暗部死黑/高光溢出）与显式遮挡检查，同时将 `subject-part` 语义推广为「主要构图群组成员」，避免墙体/地板/前景装饰误触发单品遮挡扣分；
     - `blender_scene_get` 支持传入 `geometryCameraId` + 多个 `geometryEntityIds` 返回**室内可见性与相对空间矩阵**（除整体 `containedInFrame` 外，增补每个实体是否在相机前方、各自屏幕归一化 bbox 中心与底面 Z 坐标，方便快速排查家具悬浮与穿墙）。

3. **室内空间与多物体建模提效原语**
   - **室内表面与墙面锚点放置**：扩展 `blender_place_on_surface`（`host/lib/surface-placement.js`）增加可选 `alignMode`：`support-z`（默认落地面）与 `flush-wall`（沿局部/世界指定轴贴合墙面、桌面靠背，或指定相对参考物平面），减少模型手动算半宽加减造成的穿模或悬浮。
   - **建筑墙体与开洞快捷能力**：在 `deepblend_scene.py` 与 `scene-spec.schema.json` 中评估引入轻量 `wall_opening` 语义或 `boolean` 预设辅助（例如在 `entity.modifiers` 已有 `boolean` 基础上，支持 `generator.shape: "room_shell"` 或一组标准参数化 `arch_wall` 窗洞/门洞构造器），同时在 `material` 中支持一键设置 `shadowCatcher: boolean`（用于透视匹配合成或透明背景海报出图）。
   - **批量实体验证与实体复制增强**：扩展 `blender_scene_patch` 的 `entityCopies` 上限（从 `16` 提升到 `64`），并支持在复制时声明 `materialId` 覆盖，方便一次生成多把同款餐椅、百叶窗格栅、书架隔板或装饰摆件而不重复顶点数组。

---

#### P0-2 面向 V4.1-Flash-1214 并行工具调用的并发安全与往返压缩

V4.1-Flash-1214 会在单轮输出多个工具调用，当前仓库有两处会直接阻断并发、两处限制加速上限，必须系统改造：

1. **解除 Host 只读诊断并发互斥锁**
   - **问题根因**：`packages/deepblend/host/lib/index.js` L1416-1422 使用 Host 全局标志 `this._diagnosticPreviewRunning` 阻止所有并发诊断渲染。而 `diagnostic-preview.js` 实际已采用 `staging/.diagnostic-${jobId}-${randomUUID()}` 隔离工作目录，并只在最后发布 `result.json` 时短时获取 `store.withProjectWrite`！
   - **改造方案**：移除 `this._diagnosticPreviewRunning` 全局锁（或改为同 `projectId` + 同 `revision` + 同 `mode` + 同 `views` 指纹的去重/短锁），允许同一轮并行执行 `beauty` + `clay` 诊断、多机位独立诊断、以及跨项目并行诊断。

2. **批量资产导入（解决并发 `blender_asset_ingest` 的 `REVISION_CONFLICT`）**
   - **问题根因**：模型并行导入 4 张参考图/贴图或 3 个家具模型时，若各自独立调用 `blender_asset_ingest`，末尾写 `assets/manifest.json` 的 `withProjectWrite(projectId)` 会相互冲突。
   - **改造方案**：
     - 短期（工具/Host 层）：在 `blender_asset_ingest` 增加可选数组参数 `items?: Array<{sourcePath|sourceUrl, sourceRoot?, assetId?, type?, license?}>`（保留原单文件参数向后兼容）。Host 层并发拷贝/校验所有文件到独立临时文件后，在**单次** `store.withProjectWrite` 内原子发布全部内容并更新一次 `assets/manifest.json`（其中远程 URL 仍汇总走一次审批弹窗）。
     - 辅助（锁层）：在 `host/lib/index.js` 的 `ingestAsset` 发布段增加短时自旋退避等待（类似 `artifact-writer.js` 的 10s bounded wait，仅限发布 `manifest.json` 毫秒级临界区），即便模型分拆成多个并行 `blender_asset_ingest` 调用也能平滑排队落盘而非直接报错打断。

3. **只读上下文聚合与多视角批量渲染提速**
   - **`blender_preview_views` 开放自定义机位列表**：当前 `blender_preview_views` 仅接受 `roles`（最多 4 个固定角色），而自定义多机位 `views: [{id, cameraId, frame}]` 仅在 `blender_visual_review` 中可用（`selected-review-views.js`）。将 `views` 参数下放至 `blender_preview_views`（最多 8 个机位，共用单次 Blender 启动），避免模型并行发起 4–6 次 `blender_preview_render` 冷启动 6 个 Blender 进程。
   - **Blender 进程池与 `sessionActions` 安全扩围**：
     - 检查 `packages/deepblend/provider-local/lib/index.js` L201：`sessionActions` 当前默认 `[]`，因为单进程无法针对单个取消请求杀进程。可引入「**只读短任务预热池（Read-Only Warm Worker Pool）**」：针对 `get_capabilities`、`inspect_geometry`、`compile_scene`（无渲染超时取消顾虑的短作业）默认启用可配置的 `1–2` 个常驻隔离 worker，使连续/并发编译与几何检测耗时从冷启动 `~2.6s` 降至 `<0.9s`（对应 `provider-local/lib/index.js` L194 实测数据）。
     - `deepblend_views.py` 在 `render_views` 内部支持跨机位并行选项或保持场景常驻内存只切换相机与帧（已做到一次 `open_checkpoint`，但每视角仍会调用独立遮罩隔离渲染；在无需计算像素遮罩的纯观感预览模式下，提供 `measure: false` 快速通道跳过多余的隔离 mask 渲染，预计单次 4 视角预览提速 2–3 倍）。
   - **`blender_scene_get` 组合读取**：允许同时返回 `summary` + `assetParts` + 多个 `geometryEntityIds` 的世界边界/屏幕投影，减少“先读列表 → 再读部件 → 再测投影”的多轮串行往返。

4. **面向 V4.1-Flash-1214 重构 `SKILL.md` 与工具描述的并行策略**
   - 在 `deepblend/presets/deepblend/skills/deepblend-studio/SKILL.md` 新增 **「Parallel Tool Execution Rules（并行调用守则）」** 专节，明确告知模型：
     - **可安全同一轮并行**：`blender_capabilities` + `blender_recipe_list`；多视角/多模态只读检查（`blender_preview_render(mode="beauty")` + `mode="clay"` + `blender_scene_get(geometryEntityIds=...)`）；跨项目读写。
     - **必须合并或顺序执行**：同一 `projectId` 下的 `blender_scene_patch` 必须将同一阶段关联修改（如 `asset.add` + `entity.add` + `material.add` + `light.add`）合并在 1 次 patch 的 `operations[]` 中（6–20 步内保持严格合法 JSON），**禁止同轮并行发出多个 `blender_scene_patch`**；多素材导入优先用 `blender_asset_ingest { items: [...] }` 单次批量导入。

---

#### P0-3 3D 渲染 → 海报成品交付链路（原生轻依赖，不依赖 Photoshop）

针对官方示例 3「3D 渲染结果 → PS 平面海报设计」在 `deep-blend` 中的原生落地，建议采用 **「Blender 3D 透明/留白出图 + Node/Sharp SVG 矢量海报引擎」** 的轻依赖架构，复用 `host` 已锁定的 `sharp@0.35.5`（参考 `deepblend/tools/render-brand.mjs`）和 `fonts-noto-cjk` 字体基建（参考 `deepblend/tools/ci-fonts.mjs`）：

1. **为什么选择「Sharp + SVG 矢量模板引擎」而非本地 PS / Playwright**
   - **零重型外部依赖**：`sharp@0.35.5` 已是 `@deepblend/dsh-blender-host` 正式依赖（`packages/deepblend/host/package.json` L30），无需在用户机器要求安装 Photoshop、GIMP 或额外拉起 headless Chromium；完全可在 Product 模式闭环沙箱内运行。
   - **矢量级文字锐度与跨平台可控**：SVG 支持精确排版（网格对齐、字体字号、字距、多行折行、线性/径向渐变遮罩、圆角徽章、矢量 Logo/二维码嵌入、透明阴影叠加），由 `sharp` 一次性以高分辨率栅格化输出 PNG/JPEG/WebP。
   - **字体可靠性**：随 `@deepblend/dsh-blender-host` 或独立资源包内置开源字体子集（或检测系统/CI 已安装的 `Noto Sans CJK SC` + `Inter`），缺省时给出明确警告与字体回退链，确保中英文海报标题不出现豆腐块（`□`）。

2. **3D 渲染前置配合（为海报构图留白与分层）**
   - **海报画幅与分辨率预设**：在 `contracts` 新增标准海报/社媒画幅预设（与 `still-2560x1440`、`video-1920x1080` 对齐）：
     - `poster-3x4`（`1800×2400`，小红书/电商/竖版印刷主海报）
     - `poster-9x16`（`1440×2560`，手机全屏/短视频封面）
     - `poster-16x9`（`2560×1440`，横版官网/宣传 KV）
     - `poster-1x1`（`2048×2048`，方图主图）
   - **相机安全区与留白提示**：支持在 `preview` 渲染结果中叠加可选的排版安全区参考线（顶部/底部标题安全区、黄金分割线），便于模型在调整相机与布光时主动为标题预留干净的暗部或浅色负空间。
   - **透明底与阴影捕捉（可选分层）**：在 `entity` 增加可选 `shadowCatcher?: boolean`（映射 Blender `obj.is_shadow_catcher = True`），配合 `renderProfiles.*.filmTransparent: true` 即可输出带真实接触软影的 RGBA 主体图层，供海报模板自由替换纯色/渐变/纹理海报底图。

3. **声明式海报契约 `PosterSpec`（`deepblend.poster/v1`）与版式模板**
   - 在 `packages/deepblend/contracts/` 定义 `poster-spec.schema.json` 与纯布局校验器：
     - `source`: 绑定 `{ projectId, revision, imagePath, sha256 }`（确保海报严格溯源到具体已保存 3D 修订和实际渲染像素，遵循 `frame-provenance` 原则）。
     - `template`: 首批提供 4 套高审美内置版式：
       1. `editorial-minimal`（杂志极简：顶部居中/左对齐衬线或无衬线大标题 + 细分隔线 + 底部参数小字角标，适合家居/器物）；
       2. `product-hero`（工业设计 KV：左上主标题与卖点标签 + 底部渐变暗角参数条 + 右下角 Logo/二维码，适合台灯/音箱）；
       3. `architectural-split`（分栏画册：80% 3D 场景主图 + 20% 底部/侧边纯色信息栏，含色卡圆点提取、尺寸标注、作品名）；
       4. `social-vertical`（竖版宣传：顶部大字号情绪文案 + 居中主体 + 底部行动号召胶囊按钮/标签）。
     - `typography` & `theme`: 支持自动提取底图安全区亮度以自适应深色/浅色文字（或显式指定 `textColor` / `accentColor` / 底部渐变遮罩强度 `scrimOpacity`），包含 `headline`（主标题）、`subheadline`（副标题）、`eyebrow`（眉题/系列名）、`badges[]`（最多 4 个卖点胶囊）、`specs[]`（尺寸/材质等 2–4 条参数栏）、`footer`（署名/日期/网址）。
     - `exports`: 支持一次配置同时派生多个尺寸（如主图 `3:4` + 衍生 `9:16` / `16:9`）。

4. **新工具与闭环自检 + UI 交互**
   - **新增第 21 个模型可见工具 `blender_poster_compose`**：
     - 接收 `{ projectId, revision, renderPath | renderJobId | cameraId, template, sizePreset, layout, content, theme }`；
     - 在 Host 内生成 SVG + 调用 `sharp` 合成海报 PNG（写入 `revisions/<rev>/posters/<posterId>.png` 并记录 `poster-manifest.json`），**并将合成后的海报 PNG 作为图像附件返回给调用模型**！
     - **闭环视觉审阅**：V4.1-Flash-1214 看到实际合成海报图后，可自行检查「文字是否压住家具主体」「对比度是否足够」「边缘是否裁切」，并在几秒内纯 2D 重调文案字号、遮罩透明度或切换模板（**无需重新启动 Blender 渲染 3D**！）。
   - **交付打包集成**：`blender_export { editable: { includePosters: true } }` 与 Workbench「导出/Deliver」页支持将定稿海报 PNG（多比例）与原始 3D 渲染图、`.blend` 工程一同打入交付包或一键独立下载。
   - **Workbench UI 轻量海报工坊**：在 Lighttable「导出（Deliver）」视图与历史预览卡片旁增加「制作海报（Poster）」抽屉：用户无需懂任何参数，直接选版式模板、改主副标题与尺寸预设，1 秒内实时预览合成海报并下载 PNG。

---

#### P0-4 DSH `0.3.0-rc2` 宿主兼容与 V4.1-Flash-1214 预设/Prompt 调优

1. **DSH `0.3.0-rc2` 版本适配与隔离验证矩阵**
   - 在 `deepblend/development/compatibility/dsh-0.3.0-rc2/` 建立独立锁文件（沿用 `dsh-0.2.1-rc.1/` 与 `dsh-0.2.2-rc.5/` 模式，不破坏 `0.1.5-rc.2` 回归锚点）。
   - 更新 `packages/deepblend/bundle/package.json` 的 `engines.dsh` 与 `packages/deepblend/bundle/lib/doctor-requirements.json` 的 `dshAdditional` / `nodeByDsh`，并在 `.github/workflows/ci.yml` 增加 `dsh-0.3.0-rc2` 兼容测试作业。
   - 核验 `0.3.0-rc2` 中的以下关键接口行为（必须实测落盘探针日志）：
     - 多工具并发返回（多个 `tool_calls` 中同时包含 `image` 附件块与纯文本回执时，DSH 对话历史序列化与 `reasoning_content` 回传是否完全合规、不报 HTTP 400）；
     - `agent.cordis.yml` / `deepblend-dev/agent.cordis.yml` 中引用的全部 `@deepseek-ai/dsh-*` 行与 `customSkillDirs`、`dsh-tool-present` 在 `0.3.0-rc2` 下的挂载与热重载一致性；
     - 独立全屏工作台 `/deepblend/workbench` 资源路径注入及鉴权路由。

2. **V4.1-Flash-1214 路由、审阅预算与上下文裁剪调优**
   - **视觉审阅预算**：`packages/deepblend/bundle/cordis.patch.yml` L167 当前默认 `visualReviewMaxTokens: 24000`。结合 `deepblend/docs/deepseek-1017.md` L120-125 的实测教训（`reasoning_effort=max` 下仅思考即可耗尽 24000 token 导致空回复失败），建议在适配 V4.1-Flash-1214 时将 `visualReviewMaxTokens` 默认值提升至 `65536`（或随 `reasoningEffort` 分级配置，同时在 `doctor` 探针验证该模型路由实际支持的图片输入模态 `inputModalities: ['text', 'image']`）。
   - **Pruner 阈值重校**：`agent.cordis.yml` L194 的 `tool-result-pruner` 当前 `thresholdChars: 8192`。当模型单轮并行调用返回多个 `geometryInspection` 或 `render_views` 测量数据时，适当提升或按字段结构化精简 tool text 载荷（只保留关键摘要行与紧凑 JSON），防止关键实体 ID 或校验路径被剪枝截断。
   - **Persona 与 Prompt 精简**：优化 `agent.cordis.yml` 中的 `persona.prefix` 与 `SKILL.md`，补充面向复杂自由场景与海报交付的引导（减少单品尺寸 receipt 的冗长限制对自由室内场景的误导，明确“先参考图分解空间与物件清单 → 批量导入/分阶段构建 → 并排对照检查 → 正式渲染 → 海报合成与视觉复核”的标准节奏）。

---

### P1：体验增强与跨端协同

1. **CUA（Computer Use Agent）与 Live Bridge 协同工作流（分层架构）**
   - **Product 模式（`deepblend` preset）**：严格坚守 `SPEC §6.4` 白名单安全边界（无任意 shell、无任意桌面控制），所有 3D、渲染与海报制图均在受控的 `blender_*` 工具与 Lighttable Workbench 内完成。
   - **混合增强 / `deepblend-dev` / 启用 CUA 模式**：
     - 激活并产品化 `packages/deepblend/provider-local/lib/index.js` 中已有的 `sessionSocket`（Blender Live Bridge），提供一键启动/连接本地有界面 Blender 的配置引导与状态徽章，让 CUA 或人工可在真实 Blender 视口做精细雕刻、材质节点微调或资产检查，再经由 `SceneSpec` / checkpoint 回流工作台。
     - 当用户确实有本地安装 PS / Affinity / Figma 并显式请求使用外部修图软件时，提供标准化的「**一键打开工程交付目录 / 导出分层 RGBA + Shadow Pass**」交接入口，由 DSH CUA 接力完成外部桌面软件的最后一步精修，而不是强绑定 PS。

2. **相机透视匹配辅助与参考图局部裁剪检查**
   - 提供轻量相机匹配参数引导（如基于参考图视平线比例推算大致相机高度 `Z` 与俯仰角 `pitch`、常见室内焦段建议 `24mm–35mm`），并在 `blender_visual_review` 中支持「局部放大拼图（Crop Sheet）」检查室内远景装饰或小摆件接触点。

3. **多机位/多进程并行预览加速**
   - 当本机 CPU/GPU 核心与内存充足时，允许 `render_views` 在多视角渲染（如 4 个独立检查视角且无跨视图共享状态时）按配置调度最多 2 个并发 Blender 进程分片渲染再拼合 contact sheet，进一步配合 V4.1-Flash-1214 的低延迟节奏。

4. **Lighttable Workbench 视觉升级**
   - 在 `packages/deepblend/ui/lib/client.js`（并同步 `bundle/lib/client.js`）增加：
     - 「对比模式」切换：支持「版本前后对比」之外的「**参考图 vs 当前渲染对比（左右分栏 / 滑块叠影）**」；
     - 「海报工坊」卡片：所见即所得选择模板/尺寸/文案并直接下载。

---

### P2：远期生态扩展

1. **CC0 室内基础组件与材质/HDRI 微型库**：将常用合规室内材质（橡木地板、亚麻布艺、微水泥墙面、拉丝黄铜、磨砂玻璃）与室内窗光 HDRI 摘要索引化（仅元数据与官方 CC0 来源哈希，按需经审批导入），降低从零搭材质的时间成本。
2. **受控 Blender Compositor 节点参数化**：向 `renderProfiles` 开放有限的安全后处理参数（如 `glareBloom` 柔和光晕、`lensDistortion` 微量暗角、`colorGrading` 冷暖偏移），让直出渲染更具电影/广告质感。
3. **动态海报 / 短视频封面导出**：将海报文字与图形叠加能力复用到 `blender_export` 视频编码流水线（通过 FFmpeg `overlay` 滤镜把透明 SVG 栅格图层叠加到 1080p MP4 上，实现一键片头/角标宣传视频交付，呼应 `charge-study` 宣传版需求）。

---

## 三、项目示例优化与新增标杆案例方案

### 3.1 现有 5 个内置示例/配方的诊断与升级计划

基于对 `packages/deepblend/host/recipes/*/recipe.json` 与 `scene-spec.json` 的逐一实盘检查，现有 5 个配方均局限于 `4:3` 单品桌面展示，具体升级路线如下：

| 内置配方 | 当前现状（v0.40.0） | 核心短板诊断 | 升级方案（几何 / 材质 / 布光 / 展示与海报） |
| --- | --- | --- | --- |
| **`glass-ceramic`**<br>(`v1.0.0` → `v1.1.0`) | 6 实体（`lathe`+`plane`）、4 材质（含 `clear-glass`、`celadon-glaze`）、4 盏 area 软箱、3 相机、3 条动画轨道；`4:3`。仅暴露釉色、粗糙度、曝光 3 个参数。 | ① 无任何结构尺寸参数（瓶高、瓶肩比例、托盘直径不可调）；<br>② 无环境贴图反射，纯黑/灰 `world` 靠 4 盏方片软箱，玻璃高光层次偏平；<br>③ 缺宣传海报衍生图。 | **几何**：补充瓶身高度（`vessel-height-mm`）与托盘外径（`tray-diameter-mm`）联动参数；<br>**材质与布光**：增加渐变软箱轮廓光 + 低强度室内环境反光（`world.environment` 或暖色侧轮廓光），增强厚底玻璃折射焦散感；<br>**展示**：新增 `editorial-minimal` 竖版海报样张（3:4）。 |
| **`glazed-cup`**<br>(`v3.1.0` → `v3.2.0`) | 2 实体（`handled_cup`+`plane`）、2 材质、3 盏低能量 area 灯（0.65/0.35/0.4）、3 相机、无动画；`4:3`。支持高/直径/壁厚 3 个毫米参数。 | ① `README.zh.md` 与 `product-roadmap.md` 明确记录「杯柄根部过渡高光/凸起是已知问题」，暂未推荐为新手首选作品；<br>② 仅 1 块纯色地面、无杯垫/桌面道具与环境反射，画面偏实验室素模感。 | **几何**：结合 `deepblend/docs/cup-root-transition.md` 诊断结论，落地经实图胜出的改进型平滑过渡构造，消除根部高光突兀感；<br>**材质与布光**：优化陶瓷釉面次表面/清漆层（`coatWeight`）与三点暖光层次，增加可选陶瓷小碟/木托配角；<br>**展示**：补齐从「素模诊断 → 成品海报」的对比图。 |
| **`metal-lamp`**<br>(`v2.2.0` → `v2.3.0`) | 24 实体（`lathe`/`cylinder`/`torus`/`curve`/`uv_sphere`/`plane`）、9 材质（含 `champagne-spun` 各向异性）、5 灯、4 相机、4 条轨道；`4:3`。支持灯罩外径 180–250 mm 与整体摆放。 | ① 默认 `4:3` 浅石台布景与 `showcase/solstice` 的暗绿建筑背景反差大，默认第一眼视觉高级感不如 `solstice`；<br>② 灯臂高度/仰角尚未参数化。 | **几何**：增补灯头俯仰或灯杆高度微调参数（保持完整装配与线缆贴地联动）；<br>**布光**：引入可选「日间展台 / 暮光暖灯」两套布光氛围预设（凸显 `bulb-practical` 暖光漫射）；<br>**展示**：作为“单品 3D → `product-hero` 电商/设计海报”第一样板配方。 |
| **`modular-speaker`**<br>(`v2.1.0` → `v2.2.0`) | 111 实体、11 材质、4 灯、4 相机、1 条按钮动画、`boolean`+`array`；`4:3`。支持长宽高 3 毫米参数。 | ① 111 实体导致首次全量读场景体积偏大；<br>② 曾多次出现 `front-baffle` / `rear-service-panel` 未完全标注 `subject-part` 引起的遮挡误扣分；<br>③ 正面主图反差略平。 | **工程与标签**：固化完整 `subject-part` 标签与部件分组摘要，减少视觉评审误报；<br>**布光与材质**：增强编织格栅侧逆光与金属旋钮高光轮廓，增加按键状态灯局部发光对比；<br>**展示**：提供“尺寸定制 + 声学参数海报（`product-hero`）”一键示例。 |
| **`walnut-trivet`**<br>(`v1.2.0` → `v1.3.0`) | 3 实体（`mesh`+`plane`）、3 材质、3 灯、2 相机、1 组半搭接、0 动画；`4:3`。预览仅 `720×540 / 24 spp`，成品仅 `1440×1080 / 64 spp`。 | ① 仅静帧且预览分辨率较低，缺乏动态展示（无环绕或拆解镜头）；<br>② 胡桃木纹理与桌面接触光影偏素，未突出半搭接工艺细节。 | **规格与动画**：提升 `final` 规格至 `2560×1440`（并可配 48 帧短环绕镜头）；<br>**材质与布光**：强化木纹凹凸细节（`bump`）与斜侧低角度光，突出 0.5–1mm 倒角边高光与半搭接咬合阴影；<br>**展示**：搭配 `architectural-split` 工艺说明海报模板。 |

---

### 3.2 新增标杆案例设计：「参考图还原室内家居场景 + 宣传海报一键交付」

直接对标 DeepSeek 官方发布文章示例 3，建议新增仓库级标杆案例 `deepblend/showcase/interior-poster/`（同步升级 `deepblend/fixtures/interior-room/` 为回归基线，并在 `deepblend/benchmarks/interior-living/` 建立可自动化度量基准）。

#### 1. 案例定位与命名
- **案例名称**：**「暖光客厅 · Quiet Living」**（`interior-poster`）
- **核心任务（仅一句自然语言 + 一张参考图）**：
  > 「根据这张客厅参考照片，在 Blender 中还原空间结构、落地窗光影、布艺沙发、胡桃木茶几、落地灯、装饰挂画与绿植地毯，确认透视和材质准确后输出 2560×1440 高清渲染图，并设计制作一张 3:4 竖版家居设计展宣传海报。」

#### 2. 建议目录结构
```text
deepblend/showcase/interior-poster/
├── README.md                  # 案例说明、环境版本、复现步骤与验收边界
├── BRIEF.md                   # 美术与结构目标（空间、比例、材质、光影、海报版式要求）
├── CREDITS.md                 # 原创资产与合规 CC0 参考图/贴图/字体来源及 SHA-256
├── agent-prompt.zh.txt        # 复现用的中文一句话自然语言指令
├── agent-prompt.en.txt        # 英文对应指令
├── reference/
│   └── living-room-ref.jpg    # 合规自拍或明确 CC0 授权的室内家居参考照片（附 SHA-256）
├── scene-spec.json            # 最终产出的完整 SceneSpec（含多相机、窗光、阴影、reviewMode:"scene"）
├── poster-spec.json           # PosterSpec 声明（3:4 主海报 + 16:9 横版衍生）
├── replay-dsh-case.mjs        # 隔离复现与字节/透视/海报校验脚本
└── artifacts/                 # （或存放在 deepblend/docs/assets/showcase/interior-poster/）
    ├── reference-vs-render.png   # 参考图 vs 3D 还原主图并排对比图
    ├── hero-2560x1440.png        # 3D 高清主渲染图（Cycles AgX）
    ├── clay-3quarter.png         # 灰模构图与接触检查图
    ├── poster-vertical-3x4.png   # 最终合成宣传海报（3:4 竖版）
    ├── poster-wide-16x9.png      # 衍生横版宣传海报（16:9）
    ├── manifest.json             # 完整来源、渲染参数、海报 Spec 摘要与 SHA-256
    └── dsh-tool-events.json      # V4.1-Flash-1214 真实工具调用轨（含并行调用实测统计）
```

#### 3. 输入素材与合规约定
- **参考照片**：严禁抓取版权不明的网络室内图；采用维护者实拍或明确 CC0 许可（如 Unsplash/Poly Haven 合规室内参考照片，并在 `CREDITS.md` 写入原始 URL、作者与文件 SHA-256）。
- **3D 资产边界**：优先展示 DeepBlend 原生 `SceneSpec` 参数化/组合构建能力（墙体、地板踢脚线、窗框、地毯、多段倒角沙发靠垫、圆角实木茶几、金属落地灯 `metal-lamp` 复用或简化版、装饰画框、`lathe` 陶瓷花瓶、`curve`+`surface_scatter` 室内绿植），同时可选搭配 1–2 个经过 `blender_asset_ingest` 导入的 CC0 织物法线贴图或 HDRI 窗外天光，证明「自主建模 + 外部贴图/资产混合」能力。

#### 4. 量化验收标准（参考现有 `showcase` 与 `independent-creation-plan` 规范）
1. **端到端交互与并行效率**：
   - 记录 V4.1-Flash-1214 的总耗时、模型轮次数、并行 `tool_calls` 占比、总工具调用次数，与同任务串行基线对照；要求无致命 `REVISION_CONFLICT` / `RENDER_JOB_CONFLICT` / `MALFORMED_RESPONSE` 中断。
2. **几何与空间准确性**：
   - 独立重开导出的 `.blend` 工程，使用 `blender_scene_get` 与原生探针核对所有核心家具底面 `minZ` 与地板/台面贴合（误差 `<= 1 mm`，无明显悬浮或穿模）；
   - 全部核心物体位于主相机视锥与画幅内（非故意裁切的墙体/背景除外）。
3. **视觉还原度（图文并排实测）**：
   - 产出 `reference-vs-render.png` 与 `clay-3quarter.png`；
   - `blender_visual_review` 在 `reviewMode: "scene"` 下 4 个维度（`geometry`, `materials`, `lighting`, `goalFit`）均达到 `pass` 且正确引用 `referenceIds`，并经人工目视复核。
4. **海报成品与可编辑交付**：
   - 产出 `poster-vertical-3x4.png`（`1800×2400`）与 `poster-wide-16x9.png`（`2560×1440`），要求主标题无压盖主体家具关键轮廓、文本对比度清晰可读、中文无缺字；
   - `blender_export { editable: { includePreview: true, includePosters: true } }` 生成的 ZIP 可在干净 Blender 进程重新打开且纹理/相对路径不丢失。

#### 5. `README.md` / `README.zh.md` / Showcase 展示升级建议
- 在 `README.md` 与 `README.zh.md` 首屏案例区（紧接 `Night Shift` / `Courtyard Pagoda` 之后）新增 **「一图重建与海报交付 · Quiet Living」** 三联对比展示卡片：
  - 左图：**输入实拍参考图** → 中图：**Blender 3D 还原渲染** → 右图：**DeepBlend 原生合成海报**；
  - 文案严守仓库一贯的实证风格（标明渲染耗时、实体数、Cycles 采样、工具调用轮次、MIT/CC0 归属与 `manifest.json` 校验链接，不做无依据的夸大宣传）。

---

## 四、首期可执行 PR 拆解路线与待主人拍板项

### 4.1 首期 5 个可执行 PR 拆解（高 ROI、边界清晰、可独立测试合并）

| PR 序号 | PR 名称与目标 | 核心改动包与文件 | 测试与验收门槛 |
| --- | --- | --- | --- |
| **PR 1** | **feat(concurrency): 解除诊断渲染全局锁、消除资产并发导入冲突、补齐视角路径并更新并行规范** | `packages/deepblend/host/lib/index.js`（移除 `_diagnosticPreviewRunning` 全局布尔锁并支持并发隔离诊断；`ingestAsset` 按项目串行化发布写队列消除 `REVISION_CONFLICT`）<br>`packages/deepblend/provider-local/python/deepblend_views.py` / `host/lib/index.js`（梳理视角渲染路径与多视图并发安全）<br>`deepblend/presets/deepblend/skills/deepblend-studio/SKILL.md` + `npm run presets:sync`<br>`deepblend/docs/decisions/2026-12-14-v41-flash-architecture-decisions.md` | 新增并发回归测试（同修订并发 `beauty`+`clay` 诊断不被全局锁拒绝；并发发起多路 `blender_asset_ingest` 不触发 `REVISION_CONFLICT` 且 manifest 完整）；`npm run test`、`version:check`、`client:sync:check`、`presets:sync:check`、`docs-consistency`、`documented-counts` 全绿。 |
| **PR 2** | **chore(compat): 升级最低 DSH 宿主至 `0.3.0-rc2`、精简旧锚点、调优审阅预算并完成实测探针** | `deepblend/development/compatibility/dsh-0.3.0-rc2/`（由另一并行 worker 独立实施，PR 1 不改动 DSH 版本锚点与 CI 宿主矩阵） | `0.3.0-rc2` 环境下完成激活、工具面、UI 端到端与 V4.1-Flash-1214 并发 `tool_calls` + 图像审阅实测。 |
| **PR 3** | **feat(scene-recon): 支持参考图并排对照渲染与多主体室内场景评审模式** | `packages/deepblend/contracts/lib/schemas/scene-spec.schema.json`（扩展 `purposes` 与 `project.reviewMode`）<br>`packages/deepblend/contracts/lib/contact-sheet.js`（新增参考图并排对照布局）<br>`packages/deepblend/contracts/lib/visual-issue.js`（`reviewMode: "scene"` 多主体评分规则）<br>`packages/deepblend/host/lib/index.js`、`surface-placement.js`（`compareReferenceId` 对照出图、`flush-wall` 辅助）<br>`packages/deepblend/provider-local/python/deepblend_scene.py`（支持 `shadowCatcher`） | 契约测试覆盖 `reviewMode: "scene"` 与 `interior-room` 夹具；Blender 集成测试验证 `shadowCatcher` + `filmTransparent` 与并排参考图生成正确性。 |
| **PR 4** | **feat(poster): 上线基于 `sharp@0.35.5 + SVG` 的原生海报合成引擎、`blender_poster_compose` 与工作台入口** | `packages/deepblend/contracts/lib/poster-spec.js` & schema（`PosterSpec`、4 套版式、4 档海报尺寸预设）<br>`packages/deepblend/host/lib/poster-composer.js` & `index.js`（基于 `sharp@0.35.5` + SVG 矢量排版与字库解析，绑定修订产物）<br>`packages/deepblend/host/lib/editable-snapshots.js`（支持附带海报进 ZIP）<br>`packages/deepblend/tool/lib/render-tools.js`（注册 `blender_poster_compose`，返回海报 PNG 供视觉自检）<br>`packages/deepblend/ui/lib/client.js` + `npm run client:sync`（导出页海报微调卡片） | 契约测试校验 SVG/PNG 尺寸、字节、中文渲染、溯源哈希、XSS/SVG 注入转义安全；E2E 浏览器验证一键出图与 ZIP 打包；`client:sync:check` 与 `docs-consistency` 全绿。 |
| **PR 5** | **feat(examples): 固化第 6 个室内家居内置配方 + 参考图自由重建与海报交付标杆案例 + 5 配方升级** | `deepblend/recipes/interior-living/` + `deepblend/showcase/interior-poster/`（同步提供第 6 个内置配方与参考图自由重建+海报交付标杆）<br>`deepblend/recipes/*` + `npm run recipes:sync`（分批落地 `glazed-cup` 根部修整与其余 4 配方升级）<br>`README.md`、`README.zh.md`、`deepblend/showcase/README.md` | 独立重开全部导出的 `.blend` 验证几何与相对路径；`recipes:check`、`quality:check`、`brand:check`、`docs:counts` 全绿；记录真实 V4.1-Flash-1214 跑分与成片证据。 |

---

### 4.2 已拍板架构决策定稿（2026-12-14）

> 以下 4 项关键产品与范围决策已由主人正式拍板定稿，同步记录于 [V4.1-Flash 架构决策记录（ADR）](../decisions/2026-12-14-v41-flash-architecture-decisions.md)：

1. **决策 1（海报引擎）**：**定稿采用 Host 内置 `sharp@0.35.5 + SVG` 零额外重型外部依赖方案**。依托已锁定依赖保证纯服务端可控、快速且字节可复现的矢量海报排版交付，不引入 PS 或无头 Chromium 强依赖（将在 PR 4 落地）。
2. **决策 2（DSH 兼容范围）**：**定稿将最低支持版本提升至 `0.3.0-rc2`，精简旧锚点（`0.1.5-rc.2` / `0.2.x`）维护成本**。该项由并行 PR 2 独立承担，PR 1 严格不触碰 DSH 版本锚点或 CI 宿主矩阵。
3. **决策 3（室内标杆案例定位）**：**定稿固化为第 6 个内置配方 + 同步提供参考图自由重建与海报交付标杆示例**。既让新用户能在工作台直接选用室内场景配方起点，也提供完整的参考图驱动端到端标杆案例（将在 PR 3/4/5 落地）。
4. **决策 4（CUA 与安全沙箱边界）**：**定稿保持 DeepBlend 纯声明式工具沙箱边界**。`deepblend` 产品模式维持 `SPEC §6.4` 纯声明式 `blender_*` 工具边界，不混入任意脚本或桌面接管；CUA 仅作为 DSH `0.3.0-rc2` 宿主层可选协同能力（已在 PR 1 的 `SKILL.md` 中明确边界）。
