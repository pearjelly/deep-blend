# DeepBlend 工具契约（M0–M4）

[English guide](tool-contracts.en.md) · **简体中文**

动作任务 ID 按不透明字符串使用；新增 ID 含 UUID，避免独立 Host 共用记录和 staging。
单图、产物清单和多视角拼图发布在本机修订租约内完成，渲染可以并行。等待最多十秒，
调用者取消返回 BLENDER_ABORTED，等待超限返回 REVISION_CONFLICT；已保存 ID 仍可读取。
交付任务编号及两代多视角策略维持现有行为，不据此承诺全部历史不可变。

> 范围：模型可见工具的**实际**契约，取自 `packages/deepblend/tool/lib/` 与
> `packages/deepblend/contracts/lib/`。
> 本文件描述**已实现**的行为，不描述计划。SPEC §11 中尚未实现的工具在此明确标为未注册。
> 平面归属：全部工具位于 **Agent preset 平面**（`@deepblend/dsh-blender-tool`），
> 它们不发布任何服务，只消费 Host 的 `blenderStudio`。

---

## 1. 工具清单与里程碑归属

| 工具 | 里程碑 | 权限（SPEC §11） | 写操作 |
|---|---|---|---|
| `blender_capabilities` | M0 | 自动 | 读 |
| `blender_recipe_list` | 内容配方 | 自动 | 读（已注册的本地配方） |
| `blender_recipe_parameters` | 已有装配 | 自动，受策略约束 | 读，或 **写**（原项目的新 revision） |
| `blender_project_create` | M1 | 自动 | **写**（提交 r0001） |
| `blender_project_get` | M1 | 自动 | 读 |
| `blender_scene_get` | M1 | 自动 | 读 |
| `blender_scene_patch` | M1 | 自动，受策略约束 | **写**（提交新 revision） |
| `blender_place_on_surface` | 实际表面放置 | 自动，受策略约束 | **写**（单实体放置或明确的完整台灯摆放，保存新 revision） |
| `blender_camera_fit` | 完整取景 | 自动，受策略约束 | **写**（为明确部件及帧新增静态相机，经原生核验后保存 revision） |
| `blender_preview_render` | M1 | 自动 | 读（写产物，不改场景） |
| `blender_scene_validate` | M1 | 自动 | 读（可 dry-run patch） |
| `blender_preview_views` | M2 | 自动 | 读（写产物，不改场景） |
| `blender_visual_review` | M2 | 自动 | 读（**调用视觉模型**，不改场景） |
| `blender_visual_autofix` | M2 | 自动，受策略约束 | **写**（提交新 revision；未提高则回退指针） |
| `blender_final_render` | M3 | 达阈值需审批（SPEC §15.1） | **写**（写帧序列并发布交付包；不改场景） |
| `blender_export` | M3 | 工作区外需审批 | **写**（发布视频，或准备可编辑 ZIP） |
| `blender_poster_compose` | 原生海报合成 | 自动 | **写**（用内置 sharp + SVG 合成海报 PNG 并写入 `revisions/<rev>/posters/`；不改场景） |
| `blender_job_status` | M3 | 自动 | 读（**从磁盘读**，跨重启） |
| `blender_job_cancel` | M3 | 自动或确认 | **写**（终止进程组并改 job 状态） |
| `blender_revision_restore` | M5 | 需明确 `confirm:true`；缺失或 `false` 均拒绝 | **写**（移动 current 指针；不删除任何 revision） |
| `blender_asset_ingest` | M5 | 本地自动；**网络需审批**（harness 审批平面） | **写**（写 `assets/raw/` 或 glTF 资源文件包及 `assets/manifest.json`；不改场景） |

### 1.1 刻意**未注册**的工具

| 工具 | 原因 | 归属 |
|---|---|---|
| `blender_debug_run_script` | 任意脚本执行；SPEC §11.2 要求它只存在于 `deepblend-dev`，且每次执行需审批 | 不进正式 preset |

> **关于 `blender_revision_restore`（M5 补上，值得记一笔）**：SPEC §11 把它列为模型可见工具，
> `README.zh.md` 与 `milestone-status.md` §10B 都告诉用户去调用它——而它既不在上面那张工具表里，
> 也不在实现里，整整四个里程碑。它包住的 facade 方法 `restoreRevision` 从 M1 起就实现了，
> 工作台的 Revisions 面板也确实在调它，所以**没有任何东西失败，也没有任何东西发现**。
> 这正是「散文里的承诺」的形状：一层之下有能跑的实现，而没有任何一行代码必须与两者一致。
> M5 补上了工具，并让 `tool-plane-m3.e2e.mjs` **真的调用它**——那一行代码就是本来会发现这件事的东西。

`blender_revision_restore` 接受必填的 `projectId`、目标 `revision`、`confirm:true`，以及可选的
`expectedCurrentRevision`。先调用 `blender_project_get`，将读到的 `currentRevision` 原样传入
`expectedCurrentRevision`；Host 在项目写锁内比较当前指针，已变化则返回 `REVISION_CONFLICT`，
避免覆盖其他编辑。此时应重读项目并审阅期间的变化，再决定是否恢复。旧调用可以省略该条件。
恢复只移动指针、保留全部历史，不创建新修订；恢复后用 `blender_scene_get` 重新读取场景再编辑。
缺失 `confirm` 由 DSH 返回 `INVALID_ARGS`；显式 `confirm:false` 返回
`REVISION_RESTORE_CONFIRMATION_REQUIRED`，且不会调用 Host。

**规则**：模型能看到的工具就是运行时要兑现的承诺（SPEC §11.1）。因此未实现的能力
**不注册**，而不是注册后抛错。`tool-plane-m3.e2e.mjs` 断言目录里恰好是上面这 **21** 个（含 `blender_poster_compose`）
（M0/M1 的 7 个 + M2 的 3 个 + M3 的 4 个 + M5 的 2 个 + 配方发现 1 个 + 已有装配参数 1 个 + 实际表面放置 1 个 + 完整取景/海报合成各 1 个）；`tool-plane-m1.e2e.mjs` 与 `tool-plane-m2.e2e.mjs` 继续断言**它们各自
那一批**的可兑现性——每个里程碑的套件断言自己那批工具，而不是断言当时的总数，否则
每加一个里程碑都要改前面所有套件。

---

## 1.2 M2 的三个工具

### 开发分支：`blender_scene_get` 原生部件测量

普通读取保持原有摘要。可选同时传入 `geometryEntityIds`（1–8 个不同实体 ID）和
`geometryFrame`（0–1000000 的明确整数帧），获得 `geometryInspection`。Host 核对保存的
revision、规范场景摘要、原生文件 SHA256 和依赖，复制后交给独立后台 Blender 评估；
返回后再次核对来源，清理副本，不创建 revision 或渲染。

结果含 `sourceRevision`、`sourceDigest`、`sourceSpecHash`、`sourceCheckpointSha256`、
`sourceUnchanged`、帧、Blender 版本以及每个实体的世界包围盒、各轴毫米跨度、完整矩阵、
缩放和评估网格数量。隐藏视口或非网格对象明确不可测，没有猜测数值。世界轴跨度包含
旋转、把手和突出部件，不能当成杯身外径、法向壁厚、间隙、碰撞或成品认可。
外部链接库及非 1 米原生单位比例目前拒绝检查。历史版本须有匹配的成功生产任务摘要；
没有来源证据的版本须先保存新 checkpoint。旧 Host 忽略可选参数时，工具明确报错。

原生跨度检查已随0.9.0稳定发布；局部表面采样与紧凑回执的0.10.0候选验收另行记录。

### 开发候选：导入实例整体边界与指定相机取景

`blender_scene_get` 的 `geometryAssetInstanceIds` 显式选择同在
`geometryEntityIds` 中的导入实体 ID（不是源素材 assetId）。v4 将其整个评估网格子树
作为 `ASSET_MESH_SET` 返回，包含世界边界、顶点/面数及 `meshObjectCount`。
每实例最多128个网格、200万顶点/面；隐藏、空、不支持的层级、包含其他场景实体或
超预算时整体不可测，不用局部边界冒充完整边界。Host先核对这些实体确属保存的
asset-instance，再沿用 checkpoint/依赖摘要保护。旧v1/v2/v3默认行为保持不变。

可同时指定 `geometryCameraId` 与可选 `geometryCameraMargin`（0–0.25，默认0.03）。
指定帧内，使用实际透视相机、镜头偏移、画面及像素比例投影所选评估顶点；返回
`cameraProjection.normalizedBounds`（X向右、Y向上）、`containedInFrame`、深度与
`containedInClip`。不在相机前方、渲染隐藏或预算不足时明确报告，不能伪造完整取景。
这里只检查一个明确帧；不检测其他物体遮挡、相机碰撞、运动模糊或整条路径。
实例整体边界与相机检查不能与局部正交轴/表面射线请求混用，分次读取即可。
不会自动移动佛像、修改旧项目相机或重建手工几何。水平平面支撑可用底/顶Z边界
发现悬浮，但接触与穿插仍需对应表面证据和像素检查。

### `blender_preview_views`

一次 Blender 启动渲染「主相机 / 45 度 / 俯视 / 主体近景」四个视角，并对每个视角做
**确定性测量**。不调用模型，因此没有 token 成本，是「看一眼」的廉价入口。

* 视角来自 SceneSpec 的 `cameras[].role`（缺省回落声明顺序），**不合成临时变换**：
  一个项目没声明的视角既无法被报告，也无法跨轮比较，更无法在 restore 后复现。
* 测量项：每视角的 mean/p05/p95 显示亮度与裁剪比例；每个被跟踪对象的
  silhouette 像素数、可见像素数、可见比例（遮挡）、画面占比、bbox、centroid。
* 可选 `subjectId` 逐调用指定主体，`track` 指定1–8个不同受测实体；主体始终加入。
  不写保存主体、标签或相机。省略时，被跟踪对象 = **主体 + 体积最大的非 `environment` 实体**（最多 4 个）。
  `environment` 被排除是测量决定而不是整洁习惯：房间的地板在主体背后覆盖同样的
  屏幕像素，把它当遮挡物会让「椅子被它自己站的地板挡住」成立。
* 返回 `frameBoundaryContacts`（viewId/cameraId/frame/entityId/bbox/edges）列出受测隔离轮廓触边，
  即使它不是计分主体；`framingScope` 明确证据范围。正像素且inFrame:false、bbox触0/1表示
  完整取景未证实，不能由小接触表或分数判定整机完整。无接触也不证明未受测部件、深度裁切、遮挡或观感。
* 返回 `score`（0–100），但没有判定，也没有模型意见；触边回执不修改评分阈值。

### `blender_visual_review`

在上面基础上**把 contact sheet 交给视觉模型**，并把三件不同的事分开返回：

未发布的工作区支持可选 `views: [{ id, cameraId, frame }]`：提供明确 `revision` 后，选择 1–4 组保存的相机与帧，按该版本画幅生成最大边 640 像素、最多 16 采样的检查图。不能同时传 `roles`、全局 `frame`、`width` 或 `height`；可带 `expectedStoreIdentity`、`expectedDigest` 固定刚读取的来源。Host 缺少该能力时明确拒绝，不回退到其他机位。`inputScope` 和工具文字记录实际相机、帧、尺寸与采样；它们对应检查图，不是正式交付媒体的美术验收。未传 `views` 时仍使用标准角色视图组。此调用不会执行建议操作；`blender_visual_autofix` 仍使用标准视图组，不能把它的结果冒认为针对指定机位的修正。

| 字段 | 谁产出的 | 可否复现 |
|---|---|---|
| `score` | Host，从像素测量算出 | ✅ 纯函数 |
| `issues` | Host，每条带触发它的数字 | ✅ |
| `reported` | **模型**，它说自己在图上看到了什么 | ❌ 但可校验 |

`reported` 里的每条 finding 都要通过校验：`viewId` 必须是本次 review 真实存在的视角，
`category` 必须在闭集内，`evidence` 不能是空串。未通过的进 `rejected` 并附原因。
**模型不能影响 `score`**（决策 D30）。

工具结果里带 **image block**：sheet 先经 `attachments.saveImage` 落盘成引用，
再由 `output.render` 作为 `{type:'image', attachment: ref}` 返回。字节永不进入 content。

**审查器失败不会让整次 review 失败**：渲染、测量、sheet、分数都还在，只是少了第二意见，
失败原因进 `reviewer.error` 与 warnings。

### 关于 `entity.tags.set`

标签不是元数据而是**语义**：`environment` 决定谁可以遮挡主体，`hero-product` 标记主体，
`subject-part` 声明某个实体是**主体自身的一部分**而不是挡在它前面的东西。
在加入这个操作之前，改一个标签只能重建项目——与 `role` 当初的处境一模一样。
空数组**删除**该键，而不是存 `tags: []`：未声明只有一种表示。

### 关于 `world.set`（第 21 个操作）

背景在此之前**不是可表达的**：World 是编译器里的字面量常量，`world.set` 之前没有任何操作
碰得到它，于是「黑色背景」只能靠一块背景板绕过去——而那块板子自己也会被灯光照亮成中灰
（实测 (96,96,104)）。`world.set` 取代整个 `world` 块而不是合并，理由和 `role` 一样：
**半更新正是这种隐藏常量能活这么久的原因**。

`world` 的缺省值写在 schema 的 `default` 里，且**不进编译结果**——scene digest 是对编译后
文档取的，给从没提过 world 的场景补上默认值会改掉每一个已记录 revision 的 digest，
store 会看起来与自己的 manifest 不一致。

### 程序纹理的表面方向

`material.texture.set` 的完整纹理块可声明 `coordinates: "uv"`，并可指定
`uvMap: "UVMap"`。省略坐标仍使用对象局部坐标；显式 `"object"` 效果相同。
UV 模式省略名称使用每个表面的活动渲染 UV 层。名称需非空，且只能与 UV 模式一起使用。
实际使用材质的求值表面必须具有指定 UV；包含网格、原生曲线与文本，未使用的材质槽不阻塞。
UV 程序纹理只支持 principled/glass，不接受会忽略该图的 emission。

例如车削件已有环向 U、截面弧长 V，可用
`{type:"noise",coordinates:"uv",uvMap:"UVMap",scale:1,stretch:[0.0001,800,1],detail:2,bump:0.006,roughnessVariation:0.035,colorVariation:0.012}`
形成沿截面变化的环向纹理。频率相对于 UV 布局，不是物理毫米；先固定照明和机位比较特写，
再调粗糙度、尺度与凹凸强度。该示例不代表测量过的真实加工刀痕。

### 各向异性反射与切线

`parameters.anisotropic` 是 Principled 各向异性强度，`anisotropicRotation` 为整圈比例，
均在 [0,1]；0.25 表示 90°。非零强度、旋转或相关动画需要显式 `material.tangent`。
`{mode:"uv",uvMap:"UVMap"}` 采用该 UV 层的切线；`{mode:"radial",axis:"z"}` 采用
Blender 围绕对象局部轴的圆柱投影切线，不需要 UV。它们连接真实 Tangent 节点。
强度与旋转均为零且动画不启用时可清除 tangent。两个参数可经 `material.parameter.update`
修改，也可由 `targetKind:"material"` 动画驱动；方向配置由 `material.tangent.set` 完整替换。

实际使用的各向异性材质要求 Cycles；EEVEE/Workbench 不会静默忽略效果。UV 检查只针对
实际使用该材质的表面，包含 OBJECT 槽覆盖；原生 Curve/Surface/Text 的求值网格也需能证明指定 UV 存在，检查不转换源对象。未用材质和未用槽不阻塞编译。emission
不支持这些字段。图片 normal 与程序 bump 可共同影响表面法线，但不替代各向异性反射。
依据：[Blender Principled 文档](https://docs.blender.org/manual/en/5.2/render/shader_nodes/shader/principled.html)、
[Tangent 节点](https://docs.blender.org/manual/en/4.3/render/shader_nodes/input/tangent.html)。

### 关于 `animation.track.set` 的 `targetKind`

`targetKind` 是可选字段（`entity` | `camera` | `material`，缺省 `entity`），目标 id 仍写在
`targetEntityId` 里。**字段名没有改**：r0001–r0023 都用它，而 revision 不可变，
改名会让整个 store 读不出来。resolve 的集合由 kind 决定——id 只在**集合内**唯一，
所以 `watch-dial` 可以同时是一个实体和一个材质，只有 kind 说得清是哪个。

| kind | 可动属性 | 落到哪里 |
|---|---|---|
| `entity`（缺省） | `location` / `rotationEuler` / `scale` 各分量 | 实体对象 |
| `camera` | 同上 | 相机对象——「镜头环绕产品」由此可表达 |
| `material` | `emissionStrength` / `roughness` / `metallic` / `ior` / `alpha` / `coatWeight` / `transmissionWeight` / `anisotropic` / `anisotropicRotation` / `baseColor.r/g/b` / `emissionColor.r/g/b` | 材质表面节点的 socket |

材质属性名与 `material.parameter.update` **同一套**。语义层拒绝 kind 与属性不匹配的组合
（`emissionStrength` 放在实体上、`location.x` 放在材质上都会静默地什么都不动），
并补上 schema 表达不了的取值域：负的 `emissionStrength` 是纯黑发光体。

### 视觉审查采几帧

有动画轨道的场景，`buildViewPlan` 采 **4 帧**（含首尾、均匀铺开，**不取关键帧**）：
线性轨道的关键帧正好是对称件看不出问题的地方。主视角逐帧渲染，其余视角保持同一帧以便
互相比较。曝光判的是**主体自己像素**的亮度，不是整帧——黑底产品照的帧均值天然贴近 0，
判整帧会把一个符合需求的场景报成欠曝，而修复循环只接受提高分数的补丁（决策 D47）。

### `blender_visual_autofix`

Host 拥有的修复循环：渲染 → 测量 → 问模型 → 提交 patch → 重新渲染 → 重新测量 →
**只在分数真的提高时采纳**。

* 未提高则**回退指针**（revision 留在历史里，但项目不前进到一个更差的版本）。
* 停止条件三条：分数达标、达到迭代上限（默认 5）、同一指纹连续未改善 2 次。
* 停止而未达标时返回 **handover 包**：可继续工作的 revision、仍然存在的问题（带测量）、
  已经试过且被拒绝的 revision、以及具体下一步。

---

## 1.3 M3 的四个工具：持久交付渲染

M3 与前面三个里程碑的区别是**时间**。M0–M2 的每个工具都在自己的调用里结束；
交付渲染实测是 **19.6–41.4 秒/帧**（`watch-commercial`，1920×1080 / Cycles / 256 spp），
450 帧 = **3.4 小时**。所以这四个工具的全部契约都围着「调用已经返回了，但工作还没结束」
这件事转，而它们读写的是一份**重启之后仍然成立**的磁盘记录。

### `blender_final_render`

启动一次交付渲染，**立即**返回 jobId。渲染在后台继续，Agent 不被阻塞。

* 渲染 `final` profile（不是 `preview`）：分辨率、采样、`viewTransform`（r0029 是 `AgX`）、
  `filmTransparent`、fps。**实测断言过**：交付渲染拿到的是 AgX，预览 profile 是 `Standard`。
* **不受 `maxPreviewSamples` 约束**。那个上限存在是为了阻止模型在预览上花钱；
  套到交付上会悄悄改写交付自己的 profile。交付的上限是 profile 的 `maxSamplesBudget`
  与 operator 的 `maxFinalSamples`。
* 帧的来源有三条：`frameStart`/`frameEnd`、显式 `frames` 列表、或省略两者＝项目自己的范围。
  落在项目范围之外的帧被**丢弃并报告**，而不是静默渲染。保留下来的帧必须构成连续区间；
  编码器不支持稀疏编号序列，存在缺口时在分配任务/编译/渲染前拒绝。离散抽查使用预览入口。
* 默认仍选一台相机；`shots` 元数据不会自动切镜。显式 `useShotCameras:true` 通过专用Host/运行时能力
  冻结保存分镜的 `id/cameraId/frameRange`（最多64段、8192字节），要求每个请求帧恰好有一个分镜。
  拒绝缺段、重叠、缺相机，以及同时传入 `cameraId` 或 `resumeJobId`。旧Host/运行时不支持时拒绝，
  不回退单镜头。实际渲染后的相机ID和分镜ID与PNG摘要一并写入逐帧归属；清单的单相机字段为null，
  另列 `render.cameraSelection`。原生工程、相机动作、手工设置不保存或覆盖。
* 一个项目同时**只有一个**交付渲染。第二个 `start` 得到 `RENDER_JOB_CONFLICT`，
  消息里点名那个活跃 job 以及「续渲还是取消」。
* 超过 `requireApprovalAboveFrames`（默认 900）时，未获授权的请求先拒绝；Agent通过Harness审批平面
  取得授权后绑定原修订重发，获批事实写入记录。恰好900帧不超过默认阈值。
* **单张静帧交付**：传入 `deliveryKind:"still"`、明确单帧（`frameStart === frameEnd` 或单元素 `frames`）、
  单相机 `cameraId`，可选 `stillPreset:"still-2560x1440"`。工具分别校验 Host 能力
  `stillImageDeliverySupported` 与 `stillDeliveryPresetSupported`（缺失即返回 `BLENDER_RUNTIME_UNAVAILABLE`，
  不调用 Host、不回退影片流程）。拒绝多帧、与 `useShotCameras:true` 混用、以及与 `resumeJobId` 混用。
  未传入 `deliveryKind` / `stillPreset` 时影片渲染语义不变。在 `blender_job_status` 确认
  `delivery.kind:"still"` 且 `delivery.verified:true` 后再用于海报合成与选稿导出。

**`resumeJobId`**：续渲一个被打断的渲染。要渲的集合来自**帧账本**
（`missing + corrupt`），不是记录里的缓存计数。实测：60 帧的渲染在第 6 帧被
`kill -9` 打断后，续渲只渲了 54 帧，已存在的 6 帧**字节未变**。
分镜任务恢复时省略 `useShotCameras/cameraId`，使用原任务冻结的修订和镜头选择，即使当前工程分镜已修改。
完整PNG但无有效相机归属的帧也需要重渲；被替换的派生PNG保存在该任务 `retained/` 下。
分镜影片在编码前和发布前均要求完整逐帧相机证据；不把未知归属按默认相机或计划意图补齐。

### `blender_export`

把**已经渲好**的帧编码、校验、发布成交付包；**不花任何 Blender 时间**。

* 帧不全时以 `RENDER_FRAMES_INCOMPLETE` 拒绝，并说明还欠几帧、怎么续，
  **不会**编出一个短视频。
* 产出：`output/final.mp4`、`output/delivery-manifest.json`、
  `renders/<jobId>/manifest.json`、`renders/manifest.json`。
* 视频的每一项属性都由 `ffprobe` **实测**（`-count_frames`，所以帧数是解码出来的），
  再与 job 自己的声明逐条比对；不一致就以 `ENCODE_VERIFY_FAILED` 失败并且**什么都不发布**。

传入 `editable` 时准备可编辑 Blender ZIP（与 `jobId` 互斥）。省略 `revision` 时旧无海报 / 全量模式会绑定此时的当前保存版本。
* `editable.includePreview` 附带该版本最近保存的 PNG；`editable.cameraId` 选择某个机位最近保存的 PNG。
* `editable.includePosters:true` 维持全量海报语义（**提示：含全部旧稿，历史底图未逐张重验**）。
* `editable.posterSelection`（1–16 项、ID 唯一、显式指定 `revision`）只打包确认过的海报：每项必须且只能包含
  `posterId`、`specDigest`、`sha256`（全部取自已核验静帧的 `blender_poster_compose` 回执，64 位小写十六进制；
  **切勿**将修订级 `posterDigest` 当作单张 `specDigest`）。工具严格检查 `exportAgentEditableSnapshot` 与
  Host 能力 `snapshotPosterSelectionSupported === true`；能力缺失、字段非法、空选、超限、重复或与
  `includePosters`（含 `false`）/ `posterDigest` 混传均直接拒绝，**绝不退回全量**。
* 可与 `includePreview` / `cameraId` 组合；准备完成后按 `exportId` 用 `blender_job_status` 轮询。工具校验
  `posterSelection`、`posterSelectionDigest` 与 `ready` 回执的 `includedPosters`（9 字段逐项对齐）及 `archive`/`downloadUrl`，
  缺项、丢字段或不一致时返回 `SNAPSHOT_METADATA_INVALID` 且不展示下载链接；`preparing` 仅显示进度不展示链接。
* 改稿时优先用新的 `posterId` 另存并保留旧稿与未改画幅；仅在明确覆盖时复用旧 ID（覆盖后旧单图链接可能返回 `POSTER_NOT_FOUND`，历史 ZIP 仍按原 `exportId` 取回）。多张合成部分失败时只补失败项，缺一张不得准备选稿包；缺回执时不凭标题猜 ID，应提示用户从工作台重选。

### `blender_poster_compose`

使用内置 `sharp` + SVG 合成商业或建筑海报 PNG，基于已保存的 3D 预览、已完成渲染帧或项目相对路径图片，无需重启 Blender。支持画幅预设 `poster-3x4`（`1800×2400`）、`poster-9x16`（`1440×2560`）、`poster-16x9`（`2560×1440`）和 `poster-1x1`（`2048×2048`），布局模板（`editorial-minimal`、`product-hero`、`architectural-split`、`social-vertical`），中英文排版、卖点徽章、规格表、页脚、自适应深浅主题与安全边距辅助线。产物持久化至 `revisions/<revision>/posters/<posterId>.png`、`<posterId>.json` 与 `poster-manifest.json`，返回校验后的下载链接，回显单张 `specDigest`、`sha256` 与来源详情（旧 Host 省略 `specDigest` 时附提示），并在可读时附带合成 PNG 供检查。

用于选稿导出时，必须显式传入已核验静帧的 `renderJobId` 与 `frame`（不要只传 `cameraId`，它可能命中预览图）。使用同一套文案生成多画幅时，每张单独调用一次、仅改变 `sizePreset`（及 `posterId`）；部分失败时只补失败项，缺一张不得导出不完整选稿包。改稿优先使用新的 `posterId` 另存；仅在明确覆盖时复用旧 `posterId`（覆盖后旧单图下载链接可能返回 `POSTER_NOT_FOUND`，历史已导出 ZIP 不受影响）。回执缺失时不凭标题猜 `posterId`，应提示用户回工作台重选。

### `blender_job_status`

从**磁盘**读 job，所以对「harness 重启之前启动的渲染」也能正确回答。

* 不带 `jobId`：列出项目最近的 job，并单独列出 `unfinished`——这就是重启之后
  「发现有一个没渲完」的入口。
* 带 `jobId`：状态、`completedFrames/expectedFrames`、`percent`、
  **实测的秒/帧与预计剩余**、缺失帧列表、不完整帧（带原因）、以及已有的交付包。
  对单张静帧任务（`delivery.kind === "still"`），回显核验结果（`verified: yes/no`）、实际像素、帧号、机位、字节数和 PNG SHA-256。
* 进度是按**帧文件本身**数的，不是按子进程的自述。
* 记录上的 `warnings` **会逐条打出来**（`warning:  [CODE] …`）。它们一直是记录的一部分，
  却从来没有被显示过——`JOB_PROJECTION_UNAVAILABLE` 从 M3 起就写在 job 记录上，
  四个里程碑里没有任何东西读过它。现在这一行是它唯一的出口，
  也是 `JOURNAL_INCOMPLETE`（某次尝试的日志被截断，见 `recovery.md` §2）的出口。

查询可编辑 ZIP 时传入 `blender_export` 返回的 `exportId`（与 `jobId`/`limit` 互斥）。选稿回执会校验 `posterSelection`、`posterSelectionDigest`，在 `ready` 状态下对照 `includedPosters`（含 `posterId`、标题、画幅、像素、来源任务与帧、`specDigest`、`sha256`）及 `archive`/`downloadUrl` 完整无误后才给出下载链接；`preparing` 仅给进度，`failed`/`cancelled` 给出失败原因且不影响用旧 `exportId` 找回历史包（如 A 包）。状态为 `ready` 后，在已登录 DeepSeek Harness 的浏览器打开 `downloadUrl`。

### `blender_job_cancel`

取消一个正在跑的交付渲染，并**终止它的 Blender 进程**，包括上一个 harness 进程留下的孤儿。

* 结果里的 `processGone` 是**信号之后测出来的**，不是从「我发了信号」推出来的。
  实测的陷阱：`terminate()` 之后立刻测存活会得到 `(Blender)`——一个**僵尸**，
  已经退出但还没被父进程收走，`kill(pid, 0)` 对它**成功**。所以先等 `handle.done`（回收），再测。
* 信号名**不谎报**：`terminate()` 走的是运行时的阶梯（SIGTERM → grace → SIGKILL），
  它不报告是哪一级停下的，所以报告里写 `via` 与阶梯本身，不写一个编造的 `term`。
* 已渲的帧**保留**，job 记为 `cancelled`。取消一个已经结束的 job 是**说明情况的 no-op**，
  不是错误。`cancelled`/`failed` 的 job 之后仍然可以 `resumeJobId` 续渲。

### 宿主平面比工具平面旧时会发生什么

一个 Cordis 服务实例活在**构造它的那个进程**里，而 Node 的 ESM 模块缓存是进程级的：
把磁盘上的包换新**不会**换掉已经在跑的 `blenderStudio`。于是存在一个真实的部署状态——
工具是新的、宿主是旧的（实测：本仓库的 `dsh web` 进程比 M3 提交早启动 5 小时）。

四个 M3 工具因此会先检查宿主方法是否存在，缺失时返回
`BLENDER_RUNTIME_UNAVAILABLE` 并明确写出这是**部署**问题与修法（重启 profile）。
没有这道检查，它会是一个戴着 `BLENDER_SCRIPT_ERROR` 帽子的 `TypeError`——
一个稳定错误码指着错误的问题。

### 持久记录的形状

```
<project>/jobs/<jobId>.json              M1 的 attempt log（不变）
<project>/renders/<jobId>/job.json       deepblend.render-job/v1   ← M3
                  plan.json              交给渲染器的帧清单
                  process.json           子进程自己写的 pid（deepblend.process/v1）
                  events.jsonl           子进程 fsync 过的逐帧日志
                  result.json            bootstrap 信封
                  recovery.json          重启恢复的发现（deepblend.render-recovery/v1）
                  frames/frame_0001.png  交付帧
                  encoded/<jobId>.mp4    发布前的视频
                  manifest.json          这个 job 的交付清单
<project>/output/final.mp4               已发布的交付视频（SPEC §13）
<project>/output/delivery-manifest.json  已发布的交付清单
```

**帧账本是权威，`completedFrames` 只是缓存**（ADR D50）。账本按
「stat + 前 33 字节 + 后 12 字节」判定一帧：PNG 签名、IHDR 尺寸、尺寸下限、IEND 结尾。
被 `kill -9` 截断的帧会被判为 `corrupt` 并**重渲**，而不是当它完成。

---

## 2. 统一结果封装

每个工具的返回值都是同一个形状（`packages/deepblend/tool/lib/shared.js` 的
`TOOL_OUTPUT_SCHEMA`）：

```jsonc
{
  "ok": true,          // 判定在前：这份结果是成功还是失败
  "text": "…",         // 给模型读的散文 + 逐字附上的 Canonical JSON
  "data": { }          // Canonical JSON，供下游代码消费，绝不需要解析散文
}
```

三条不变量，由 `tool-plane-m1.e2e.mjs` 逐条断言：

1. **`ok` 永远存在且为布尔值。**
2. **失败也是一份结果，不是抛出。** 工具内部捕获一切，返回 `ok:false` 加稳定
   `data.errorCode`。模型必须能按 code 分支，而不是读堆栈。
3. **`text` 一定包含 `Canonical JSON:` 段。** SPEC §11.1 要求工具返回 Canonical JSON；
   散文只是同一份数据的可读投影。

### 2.1 失败封装的字段

```jsonc
{
  "ok": false,
  "errorCode": "REVISION_CONFLICT",   // 稳定错误码，来自 BlenderErrorCode
  "message": "…",                     // 可直接给模型看
  "detail": { } | null
}
```

**唯一会带堆栈的情况**：失败**没有**稳定 code（即 `BLENDER_SCRIPT_ERROR` 一类的意外）。
此时堆栈是唯一有价值的信息，因此 `text` 会附上，并明确写出「这是一个 bug」。
有 code 的失败**不带**堆栈——它只会淹没可操作的信息。

---

## 3. 各工具契约

### 3.1 `blender_capabilities`

| 参数 | 类型 | 必需 | 说明 |
|---|---|---|---|
| `refresh` | boolean | 否 | 跳过短时缓存，重新探测 |

返回 `data` 为 `toCanonicalCapabilities()` 的输出。**引擎可用性按行为报告**：
`data.engines[id].available` 是被验证过的赋值结果，而 `data.engineEnumItems` 仅为诊断，
**不得**用于判断可用性（决策 D1/D9）。

### 3.1.1 `blender_recipe_list`

无参数。返回 `data.recipes`（版本、摘要、作者、许可、预览地址、参数定义、`previewCameraIds` 可选机位）与
`data.errors`（无法载入的本地配方）。只发现内置及 Host `recipeDirectories` 已注册的目录。
将所选配方的 `id`、`version`、`digest` 和参数值传给 `blender_project_create.recipe`；
模型不传文件路径或脚本。目录读取失败使用 `RECIPE_LIST_FAILED`，单包失败保留在 errors 中。

### 3.1.2 `blender_recipe_parameters`

| 参数 | 类型 | 必需 | 说明 |
|---|---|---|---|
| `action` | string | 否 | `read`（默认）或 `save` |
| `projectId` | string | **是** | 已有项目 |
| `revision` | string | 否 | 读取所选历史版本；默认当前版本 |
| `baseRevision` | string | 保存时是 | 原样传入读取返回的 revision |
| `parameters` | object | 保存时是 | 已声明的数值参数及范围；Host 验证所有值 |
| `idempotencyKey` | string | 否 | 每次新保存使用新标识；仅同一次失败重试复用 |
| `saveCheckpoint` | boolean | 否 | 默认 true，保存实际 Blender 文件 |
| `renderPreview` | boolean | 否 | 默认 true，渲染实际预览 |
| `previewCameraId` | string | 否 | 从读取返回的 `previewCameraIds` 选择预览相机，保存时启用预览才可指定 |

先读取 `available`、`parameters` 和保存值。仅有声明几何绑定的配方开放整体参数；
旧配方或普通项目返回 `available:false`。保存创建原项目的新版本，保留独立材质、倒角、
镜头与历史。用户直接修改了受控几何时返回 `RECIPE_PARAMETER_CONFLICT`，不覆盖修改；
版本过期返回 `REVISION_CONFLICT`。恢复历史后重新读取参数，使用新的保存标识。
参数状态和场景在同一事务提交；缺失本地配方包仍能读取项目保存的来源。

尺寸保存还返回 `placementChanges`，按实际毫米位移列出实体组，并注明基准/保存版本与
`entity.transform.location` 坐标字段。它来自保存的 SceneSpec，不是原生表面间隙。
前控件与背面接线方向可能相反，不能把一组位移套到其他部件。
`generatorChangedEntityIds` 列出保存前后生成器状态不同的实体；名单非空时，
不能将保留旧版本或手工外观解释成所有部件尺寸未变。

尺寸读取和保存回执中的 `linkedAnimationTracks` 来自所选保存版本的 SceneSpec，
列出受尺寸联动影响的实际轨道、目标、属性和关键帧；`animationSource` 为
`saved-scene-spec`，无关联轨道时为空数组。手工帧位和行程不能从配方默认或 shot 文案
推断；回执不代替原生多帧重开验证。

### 3.2 `blender_project_create`

| 参数 | 类型 | 必需 | 说明 |
|---|---|---|---|
| `title` | string | **是** | 人类名称，同时是 projectId 的来源（slug 化） |
| `goal` | string | 否 | 自然语言目标，**逐字保存**，永不参与编译 |
| `sceneSpec` | object | 否 | 完整 SceneSpec v1；与 recipe 互斥，两者省略则用最小可渲染脚手架 |
| `recipe` | object | 否 | `{id, version, digest, parameters?}`；实际源 hash、许可与参数记录在首版 recipe-lock.json |
| `projectId` | string | 否 | 显式 id；冲突时自动加数字后缀而非报错 |
| `saveCheckpoint` | boolean | 否 | 默认 `true`，编译并保存 `<revision>/scene.blend` |
| `renderPreview` | boolean | 否 | 默认 `false` |
| `previewCameraId` | string | 否 | 从配方的 `previewCameraIds` 或输入场景选择首版预览相机，须启用预览 |
| `creationKey` | string | 否 | 同一次创建的稳定标识；相同输入重试可恢复已有项目，不重复创建/编译/渲染，返回当前保存版本。新项目须使用新标识；详见[创建恢复](creation-recovery.md) |

**副作用**：创建 `<projectsRoot>/<id>/` 骨架，提交 **r0001**（`kind: project_create`）。
若省略 `sceneSpec` 与 `recipe`，脚手架包含一个立方体、一盏面光、一台对准主体的相机、两个渲染
profile —— 保证新项目**立即可渲染**。

### 3.3 `blender_project_get` / `blender_scene_get`

`blender_project_get` 返回项目摘要 + 完整 revision 历史（每个 revision 的
summary/digest/checkpoint/previews/是否 current）。

`blender_scene_get` 默认返回 **SceneDigest**（SPEC §18「FullSceneSpec 明确需要时才读取」）：
revision、digest、帧范围与 fps、各类计数、每个实体（id/type/shape/material/location/
visible/locked）、相机参数、动画轨道、渲染 profile、已有的 preview 清单。
`full:true` 才附带完整 `spec` 与 `compiledSpec`。

大型场景的精确实体数据可用 `sourceEntityId` 单独读取，`sourceOffset` 默认0，
`sourceLimit` 默认2048、范围1–2048。响应仅含紧凑 JSON 的 `sourceText` 片段、
UTF-16 字符偏移、`sourceLength`、`totalChars`、`nextOffset`（结束时 null），以及
保存 revision、digest、documentSha256 和 entityJsonSha256。转义开销大时实际片段
可以更短。后续片必须指定首片返回的 revision，逐片核对实体哈希后按顺序串接再解析。
这只读取保存的实体数据，不接受文件路径，也不提供通用 `read`；不得与 `full:true`
或任何 geometry 参数混用。不存在的实体、越界偏移和不兼容的 Host 均明确失败。

`blender_scene_patch` 可选 `entityCopies`（1–16份）在普通 `operations` 前展开为
`entity.add`，随后仍走原有原子提交/冲突/幂等/编译路径。每份为
`{sourceEntityId,newEntityId,transform?}`；来源固定为 baseRevision 的单个现有实体，
目标ID必须新建，不能从本批新副本继续复制。transform 只覆盖显式提供的绝对
location/rotationEuler/scale 三元向量，其余字段和引用保持。动画轨道、子装配、
材质与布尔引用重映射不在复制范围内。operations 可在提供副本时为[]；展开后仍受
500项上限约束。回执 entityCopies 绑定来源版本、digest、源实体哈希与目标ID。

开发中的局部表面检查沿用该工具：`geometryEntityIds`（1–8个保存实体）与显式
`geometryFrame` 请求原生跨度；可选 `geometrySurfaceSamples`（1–8个）请求严格v2回执。
每条采样有 `sampleId`、已选择的 `entityId`、世界米制 `originMeters`、非零 `direction`
及0.01–500 mm的 `searchDistanceMm`；可选 `targetEntityId` 必须是另一个已选择实体。
种子应位于关注区域的物体外，不能从声明壁厚或两个包围盒的差值伪造读数。

`normalSurfaceChordMm` 是首个入面沿其三角面法线到首个退出面的局部弦长。
`gap.normalRaySeparationMm` 从**该退出面**到目标首个入面的距离，**不包含前面的壁面弦长**。
报告含种子、方向、命中点、法线、保存修订/帧和原生SHA。重叠、遮挡、未命中、开放/
反向/多分量网格、预算超限等情况给出不适用状态，不返回假零。壁面和目标搜索各限100 mm。
这些结果不是全表面最小壁厚、最小距离、整机自由间隙、无碰撞、无自交或制造/艺术认可。
普通查询保持v1；旧Host/Provider/原生脚本给出升级提示而不伪造采样。尚未发布新稳定版本。

测量时可选 `geometryOnly:true`，只返回projectId、revision、digest、isCurrent及完整
geometryInspection，不带场景目录。模型文本使用紧凑JSON，所有点、状态、限制和来源仍
可核对；不裁剪不适用结果、不跳过验证。必须同时给原生实体和帧，不能与full:true合用。
省略或false保留旧输出。旧修订仍明确isCurrent:false，不能拿历史回执绕过修改前置条件。

可选geometryCompareRevision指明另一保存修订，要求原生实体选择和帧。未给surfaceSamples
时，geometryComparison.objects返回原生世界轴跨度及物体原点位置的current-minus-reference
差值。不可用物体不返回假零。给出surfaceSamples时保留原局部表面比较：两份原生
来源均通过同样检查，使用相同部件、世界种子和帧。geometryComparison保留完整参考
回执，列出每处current-minus-reference差值及全部可比样本的最大绝对变化。只有壁面
可测的样本仍计入壁面最大值；没有可比结果时省略数值，不写假零。该汇总不证明同一
材质点、左右对称、变化原因、全表面最小值或无碰撞。任一来源失败均拒绝整个比较。
每处差值还带按参考值计算的百分比，汇总分别给壁面和间距最大绝对百分比；不得混用
两者的上限，不能从四舍五入的展示数字反推百分比。

可选geometryAssemblyPairs指定1–8组有序物体原点关系；每组带唯一pairId、entityId、
不同的anchorEntityId，两端均须在选中原生实体内。geometryAssemblyOrigins返回同帧已保存
原生世界矩阵的物体原点差，单位毫米、世界XYZ；有参考修订时还返回
geometryComparison.assemblyOriginComparison差值。原点差不是表面外露、插入深度、
接触、间隙或装配正确认证；旋转后世界分量会变化，不作为局部或内禀尺寸。参考/当前
来源与选中部件/帧均须通过验证，任一端不可用则不提供该组数值。

**契约要点**：两者返回的 `revision` 必须被用作下一次 `blender_scene_patch` 的
`baseRevision`。若该 revision 不是 current，`data.isCurrent === false`，且工具文本会
明确提示「对其进行 patch 会被拒绝」。

### 3.4 `blender_scene_patch`

| 参数 | 类型 | 必需 | 说明 |
|---|---|---|---|
| `projectId` | string | **是** | |
| `baseRevision` | string | **是** | 写前读到的 revision |
| `operations` | array | **是** | 至少1项；提供entityCopies时可为[]，副本先展开 |
| `entityCopies` | array | 否 | 1–16个保存实体副本：sourceEntityId、newEntityId、可选绝对transform覆盖；来源固定baseRevision，不覆盖已有ID |
| `entityCopyOffset` | array | 否 | 依赖entityCopies；三个有限数，单位世界米；统一平移所选副本，不能与任一副本绝对location混用，不自动移动未选依赖 |
| `note` | string | 否 | 为什么做这次修改；写入 revision 历史 |
| `actor` / `stage` | string | 否 | 审计字段 |
| `idempotencyKey` | string | 否 | 省略则自动派生（见 §4） |
| `saveCheckpoint` | boolean | 否 | 默认 `true` |
| `renderPreview` | boolean | 否 | 默认 `false` |

**副作用**：提交一个新 revision。三个必须成立的语义：

| 语义 | 结果 |
|---|---|
| 操作按顺序应用，**全有或全无** | 任一操作失败 → 不创建 revision，当前 revision 逐字节不变 |
| `baseRevision` 过期 → **拒绝**，不合并 | `errorCode: REVISION_CONFLICT` |
| 同一幂等键重复提交 → **返回首次结果** | `data.idempotentReplay: true`，不重复提交 |

`saveCheckpoint:false` 时 revision 只有 spec，**没有 `.blend`**——此时无法直接预览，
工具文本会说明这一点。

### 3.4.1 `blender_place_on_surface`

| 参数 | 类型 | 必需 | 说明 |
|---|---|---|---|
| `projectId` | string | **是** | 已有项目 |
| `baseRevision` | string | **是** | 刚读取的当前版本，过期时拒绝 |
| `subjectEntityId` | string | **是** | 沿世界 Z 移动的实体；导入模型使用整个实例的实体 ID |
| `supportEntityId` | string | **是** | 承托主体的另一实体 |
| `frame` | integer | **是** | 明确测量与复验的帧，0–1000000 |
| `clearanceMm` | number | 否 | 间距，默认 0 mm，允许 0–1000 mm（`support-z` 为竖直间距，`flush-wall` 为贴墙间距） |
| `alignMode` | string | 否 | 对齐模式：默认 `support-z`（竖直落到支撑面）；`flush-wall` 沿 `wallAxis` 贴近墙面 |
| `wallAxis` | string | 否 | 当 `alignMode` 为 `flush-wall` 时必填，指向墙体的世界坐标轴向（`+x`/`-x`/`+y`/`-y`） |
| `scope` | string | 否 | 默认 `entity`；`recipe-assembly` 显式选择有完整来源的台灯 2.2.0 全 23 件 |
| `pose` | object | 否 | 仅用于整灯；相对世界 `translationMm`、竖轴 `yawDegrees`、世界枢轴 `pivotMm`；先转向、再平移、再竖直落到表面 |
| `renderPreview` | boolean | 否 | 默认 true，生成并附上保存版本的预览；false 仍保存原生工程 |
| `cameraId` | string | 否 | 预览使用的已保存相机；省略使用项目默认相机 |
| `idempotencyKey` | string | 否 | 每次放置的新标识；相同请求重试时复用 |

默认单实体调用读取双方实际求值网格，保持主体 XY、旋转与缩放，仅沿世界 Z 调整到目标上方，
保存可编辑原生工程并返回新版本摘要。支持普通生成网格与整个导入实例；斜面按主体投影
覆盖到的实际表面求放置位置，不把目标整体包围盒最高点当作接触面。

当前支持静态、没有相关跨实体几何依赖的双方。`clearanceMm` 是竖直间距，
不是沿斜面法线的距离。结果只说明所选双方在指定帧的最终关系，不证明物理稳定、
与其它物体没有碰撞或移动路径安全。范围、几何预算或来源检查不通过时拒绝保存；
不要改用猜测的 Z 位移掩盖拒绝。

整灯作用域从已保存的原始配方锁解析完整 23 件；使用 `blender_scene_get` 返回的
`assemblyPlacement` 选择锚点。可在一次保存中共同平移、绕世界竖轴转向，再用全部成员的实际
网格集合求竖直接触。省略枢轴时使用当前底座原点；位移单位为 mm、转角单位为度，Z 位移
是落下前的暂定高度。相机与灯光保持，随后可继续使用原尺寸入口。缺件、单件错位、
动画或相关几何依赖等会拒绝整次操作。此候选的完整契约与验证边界见[整灯摆放](lamp-assembly-placement.md)。

返回 `data` 为标准保存修订摘要，并保留 `surfacePlacementReceipt`。
默认预览通过已有的保存图片回执核验、读取与附件流程回传，不为附图再渲染一次。
无法附图时仍保留已保存版本并明确说明模型未看到图片；不能因此重复创建项目。
该工具没有 `saveCheckpoint:false`。未知字段交给 Host 严格拒绝，不会被静默丢弃。
旧 Host 必须同时具有 `surfacePlacementSupported:true` 和 `placeOnSurface` 方法；
否则返回 `BLENDER_RUNTIME_UNAVAILABLE`，提示升级 Host bundle 并重启 profile，且不发起写操作。

### 3.4.2 `blender_camera_fit`

| 参数 | 类型 | 必需 | 说明 |
|---|---|---|---|
| `projectId` / `baseRevision` | string | **是** | 已有项目及刚读取的当前版本 |
| `entityIds` | string[] | **是** | 1–64 个明确的完整网格实体或导入资产根；整盏灯用 `scene.assemblyPlacement.memberEntityIds` 的全部 23 个 ID |
| `cameraId` | string | **是** | 已保存的来源透视相机，使用指定帧的实际方向、滚转及光学设置 |
| `fittedCameraId` | string | **是** | 不同且尚未使用的新相机 ID |
| `frame` | integer | **是** | 明确检查帧，0–1,000,000 |
| `margin` | number | 否 | 每侧画幅比例，0–0.25，默认 0.03 |
| `framingMode` | string | 否 | 取景模式：默认 `exterior` 在主体外部退后；`interior` 在退后时检测室内墙体射线遮挡并截断在墙内，必要时自动放宽焦距（下限 12mm）以避免穿墙 |
| `renderPreview` | boolean | 否 | 默认 true；UI 始终请求实际预览 |
| `idempotencyKey` | string | 否 | 同一逻辑请求重放；换参数需使用新意图及新键 |

实际 Blender 读取受保护的旧 checkpoint，测量全部选中评估顶点，计算机位，
仅新增一个静态相机。候选编译后再次独立投影，逐顶点及拓扑对照源几何，并核对原物体、
摄影和渲染画幅。保留原相机顺序、镜头、动画、灯光、材质和全部实体，不自动切换原镜头。
景深启用时，新相机的焦点距离对准所选边界中心深度。

返回标准保存修订摘要及 `cameraFitReceipt`，其中保留明确选择、来源/结果 checkpoint
摘要、原生投影范围和完整性核验。总预算另计：最多 128 个网格、200 万顶点及 200 万面；
普通几何检查每次 8 个实体的上限不变。隐藏部件、实例、模拟或不受支持的几何依赖将明确拒绝。
默认预览只读取和附加本次已保存的图，不为附图再渲染。旧 Host 缺少 `cameraFitSupported`
或 `fitCamera` 时提示升级及重启，不发起写入。

核验范围为指定帧和当前预览画幅的全部几何边界。遮挡、透明材质、着色器位移、美术质量及
动画范围不在证明内；改变交付画幅后需要另行核验。保存失败、取消或来源变化时不发布候选版本。
同一请求的重试先查已保存结果，即使当前版本已经向前推进，也返回原结果而不创建重复相机。

### 3.5 `blender_preview_render`

| 参数 | 类型 | 说明 |
|---|---|---|
| `projectId` | string | 必需 |
| `revision` | string | 默认 current |
| `cameraId` | string | 默认场景第一台相机；多相机时应显式指定 |
| `frame` | integer | 默认**帧范围中点**（对动画而言比首帧更有信息量） |
| `samples` | integer | 超过 profile 的 `maxSamplesBudget` 或 Host 上限会被**削减并报告** |
| `width` / `height` | integer | 覆盖分辨率 |
| `mode` | string | 可选 `beauty` / `clay`；独立检查图，必须显式指定 `revision`、`cameraId`、`frame`，需要 Host API ≥6 |
| `compareReferenceId` | string | 可选已声明参考图 ID；生成并附加「左参考照片 / 右当前渲染」并排对照 PNG |
| `compareGuides` | boolean | 可选（默认 true），需搭配 `compareReferenceId`：是否叠加三分线与地平参考线 |

**不创建 revision**：预览是对场景的观察，不是对场景的修改，因此永远安全。
checkpoint 优先；当前 revision 没有 checkpoint 时，会先从 spec 编译到临时目录
（更慢，并作为 warning 报告）。

产物路径为 `revisions/<rev>/previews/<file>.png`，**项目相对路径**，并带
`width`/`height`/`bytes`/`sha256`/`engine`/`samples`/`frame`。

指定 `mode` 后通过 `renderViews` 从 SceneSpec 重建单张隔离检查图，存入
`revisions/<rev>/diagnostics/<job>/`。不会修改源修订、普通 previews 或自动评分。
先用 `blender_scene_get` 取得修订和已有相机，再调用，例如：

```json
{"projectId":"product","revision":"r0003","cameraId":"camera-detail","frame":1,"mode":"clay","samples":16}
```

工具核对回执的版本、模式、机位和帧，读取 PNG 并校验字节数及 SHA-256，
然后在执行期间保存图片附件。返回值的 `image` 只有附件引用，不包含图像字节；
回放只读取该引用。无附件服务或保存失败时，保留已完成的检查图及回执，
`image:null` 并明确提示模型尚未看到图片；读取失败或文件摘要不符则拒绝附图。
旧 Host 会返回 `BLENDER_RUNTIME_UNAVAILABLE` 并提示升级及重启 profile，普通预览不受影响。

灰模替换主体表面材质，去掉透明、发光、纹理及凹凸；导入材质的位移可能影响外形。
它不是原 checkpoint 截图，也不证明壁厚、封闭性、无自交或美术通过。实际设置、
源摘要和限制保留在 `data` 中。调用取消返回 `BLENDER_ABORTED`；已经发布的检查图可能保留。

### 3.6 `blender_scene_validate`

| 参数 | 类型 | 说明 |
|---|---|---|
| `projectId` | string | 必需 |
| `revision` | string | 默认 current |
| `patch` | object | **dry-run**：在内存副本上应用并校验，不提交任何东西 |

返回 `data.ok`（无 error 即为 true）、`errors[]`、`notices[]` 与 `technical`
（该 revision 提交时 Blender 生成的技术报告：对象与几何计数、相机取景、
主体是否在画面内）。

`patch` dry-run 使用与提交**完全相同**的代码路径。一个走了别的路的 dry-run 毫无价值。

---

## 4. 幂等键：省略即安全

```jsonc
// 不提供 idempotencyKey
{ "projectId": "p", "baseRevision": "r0002", "operations": [...] }
// → key = "auto-" + shortDigest({projectId, baseRevision, actor, stage, operations})
```

派生键的语义（决策 D17）：

| 情况 | 结果 |
|---|---|
| 完全相同的重试 | 键相同 → 返回首次结果，`idempotentReplay: true` |
| 操作、note、actor 或 stage 任一不同 | 键不同 → 正常应用（前提是 baseRevision 仍为 current） |
| 同样操作但 baseRevision 更晚 | 键不同 → 描述的是另一个状态，不得混同 |
| 显式提供 key | 以调用者为准；这是「有意重复应用」的唯一表达方式 |

**顺序**：幂等查询**早于**冲突查询（决策 D16）。因此「在项目已前进后重放同一 patch」
返回的是首次结果，而不是冲突——否则调用者只能重读再提交，恰好制造重复提交。

---

## 5. ScenePatch v1 操作词汇表

共 35 个操作。**操作名不可重命名**（它们是线协议的一部分，与错误码同理）。

### 5.1 实体

| 操作 | 参数 |
|---|---|
| `entity.transform.update` | `entityId`, `location?`, `rotationEuler?`, `scale?`（未提供的分量保持不变） |
| `entity.visibility.set` | `entityId`, `visible` |
| `entity.add` | `entity`（完整实体对象） |
| `entity.remove` | `entityId`（若有相机或动画轨道引用它 → `PATCH_TARGET_IN_USE`） |
| `entity.material.set` | `entityId`, `materialId`（`null` 表示恢复默认材质） |
| `entity.generator.set` | `entityId`, `generator`（完整替换，只适用于生成器实体） |
| `entity.modifiers.set` | `entityId`, `modifiers`（完整替换，空数组清除；不适用于 empty） |

生成器可用 `shape:"mesh"` 表达非对称曲面。`vertices` 为局部坐标，
`faces` 为保留绕序的从零开始顶点索引；每面 3–32 个不重复索引。
预算为 32768 个顶点、32768 个面、131072 个面角；坐标绝对值不超过 1000000。
重复面、越界索引、退化面积和不匹配的 UV 在提交前拒绝。
可选 `faceUvs` 为每个面的每个角提供二维 UV，保留接缝；省略时生成平面 UV。
`smooth` 默认 false，只影响表面法线插值。这里接受数值数据，不接受脚本或表达式。

修改器 `{type:"subdivision",levels:1|2|3}` 可选
`scheme:"catmull-clark"|"simple"`（默认前者）、
`boundaryMode:"all"|"preserve-corners"`（默认 all）。细分会应用到保存的真实网格，
源控制网格仍保留在 SceneSpec，可通过新修订继续编辑。
超过每实体 500000 个输出面的预计细分会在分配前拒绝。
新网格与细分分别要求 Runtime 声明 `geometry.procedural.mesh`、
`geometry.modifier.subdivision`；旧 Runtime 明确拒绝，新能力不改变旧工程的功能要求。
校验通过仅代表可执行输入，开放边界、法线、装配、细节及成品观感仍须实际检查。

阵列的 `offset` 采用对象局部坐标，随后一起经过对象缩放和旋转。
按世界方向连接构件时，需要把目标位移转换回完整的局部基底，不能只除以缩放。

### 5.2 材质

| 操作 | 参数 |
|---|---|
| `material.add` | `material` = `{id, shader, parameters?}`；id 已存在 → `PATCH_TARGET_EXISTS` |
| `material.parameter.update` | `materialId`, `parameter`, `value` |
| `material.tangent.set` | `materialId`, `tangent`（`{mode:"uv",uvMap:"UVMap"}` 或 `{mode:"radial",axis:"x"|"y"|"z"}`；null 清除） |
| `material.images.set` | `materialId`, `images`（图片通道绑定，完整替换；null 移除） |
| `entity.materialBindings.set` | `entityId`、`materialBindings` | 完整替换导入网格的部件/槽位材质；从 scene_get.assetParts 读取选择器；空数组清除 |

`parameter` 取值：`baseColor`、`metallic`、`roughness`、`ior`、`alpha`、
`emissionColor`、`emissionStrength`、`coatWeight`、`transmissionWeight`。
这些是 **Blender 5 的 Principled BSDF 插槽名**（旧名 `Specular`/`Clearcoat`/
`Transmission` 在 5.x 已不存在）。

### 5.3 灯光

| 操作 | 参数 |
|---|---|
| `light.add` | `light` = `{id, type, transform?, energy?, color?, size?, spotSize?, spotBlend?, angle?}` |
| `light.update` | `lightId` + 至少一个待改字段 |
| `light.remove` | `lightId` |

能量单位随类型不同：`area`/`point`/`spot` 为瓦特，`sun` 为 W/m²。

### 5.4 相机

| 操作 | 参数 |
|---|---|
| `camera.add` | `camera` = `{id, lens?, sensorWidth?, clipping?, transform?, targetEntityId? \| targetPoint?, fStop?}` |
| `camera.update` | `cameraId` + 至少一个字段；改用 `targetEntityId` 会**清除** `targetPoint`，反之亦然；`clearTarget:true` 明确清除两种目标、返回自由旋转，与两种目标字段互斥，指令不会写入相机定义 |
| `camera.remove` | `cameraId`（被 shot 使用 → `PATCH_TARGET_IN_USE`） |

相机同时声明 `targetEntityId` 与 `targetPoint` 会被 SceneSpec 校验拒绝
（`SCENE_CAMERA_TARGET_AMBIGUOUS`），因此两个操作参数互斥。

### 5.5 动画、镜头、项目、渲染

| 操作 | 参数 |
|---|---|
| `animation.track.set` | `track` = `{id, targetEntityId, property, keyframes:[{frame,value,interpolation?}]}`（幂等：同 id 覆盖） |
| `animation.track.remove` | `trackId` |
| `shot.set` | `shot` = `{id, cameraId, frameRange?, description?}` |
| `shot.remove` | `shotId` |
| `project.brief.set` | `goal`（≤2000 字符）、`referenceImages`（≤4，完整替换；每项 `{id,assetId,sha256,label,purposes,targetCameraId?,notes?}`；`purposes` 支持 `geometry`/`materials`/`lighting`/`goalFit`/`layout`/`atmosphere`；PNG/JPEG 内容寻址资产） |
| `project.reviewSubject.set` | `entityId`（实体 ID 或 `null`）；保存主要评审对象，null 恢复自动选择；实体须存在且非 empty，不移动相机 |
| `project.reviewMode.set` | `reviewMode`（`"product"` 或 `"scene"`）；切换产品单主体评审与多主体室内/场景评审口径 |
| `entity.uv.project` | `entityId`（仅 mesh 生成器），`quarterTurns?`（0–3，缺省 0），`scale?`（0.0001–10000，缺省 1）；逐面重建 `faceUvs`，最长局部网格跨度对应 scale 次重复。仅用于平面面片，拒绝非平面面片；UV 岛重叠，不打包。保留几何、变换、材质与摄影 |
| `project.aspectRatio.set` | `aspectRatio`（如 `16:9`）；仅更新项目参考标记，实际画幅由渲染配置控制 |
| `joint.halfLap.set` | `lowerEntityId`、`upperEntityId`、`enabled?`、`edgeWidth?`；对上下表面等高的两组正交长方体木条开互补槽。下组在交叠处保留下半，上组保留上半。支持静态 mesh、阵列和镜像。`edgeWidth` 为 0–0.005 m，正数对开槽后的凸边倒角，0 恢复锐边；省略则保持已有宽度。具体几何可能拒绝过大宽度。槽口随编辑重算，`enabled:false` 移除搭接 |

逐面投影的 U 沿各面最长局部边，V 在面内与其垂直；`quarterTurns` 将投影后的 UV 坐标逆时针转动。缺省 0 将长边保留在 U 方向。统一按控制网格最长局部边界跨度归一化，保留各面比例与相对密度；修改器和物体变换在此后生效，因此旋转的副本可用同样选项。图片本身的木纹方向不自动识别，仍需实际材质预览。
| `project.frameRange.set` | `frameStart`, `frameEnd`, `fps?` |
| `render.profile.set` | `profileName`（`preview`\|`final`）, `profile` |

`property` 取值：`location.{x,y,z}`、`rotationEuler.{x,y,z}`、`scale.{x,y,z}`。
`rotationEuler` 为**弧度**，XYZ 顺序（与 Blender 一致）。

**`render.profile.set` 的 resolution 规则**：新 profile 必须给出 `resolution`
（否则 `PATCH_PROFILE_UNRESOLVED_RESOLUTION`）；已有 profile 省略它会**保留原值**
——分辨率决定渲染成本，不允许半改。

---

## 6. 稳定错误码

完整表在 `packages/deepblend/contracts/lib/index.js`。M1 新增的、模型最可能遇到的：

| 错误码 | 含义 | 模型应做什么 |
|---|---|---|
| `REVISION_CONFLICT` | `baseRevision` 已过期 | 重新 `blender_scene_get`，用新 revision 重发 |
| `PATCH_TARGET_MISSING` | 操作引用的实体/材质/灯光/相机不存在 | 读回场景确认 id |
| `PATCH_TARGET_IN_USE` | 删除的对象仍被相机或动画轨道引用 | 同一 patch 内先解除引用 |
| `PATCH_TARGET_EXISTS` | `add` 的 id 已存在 | 改用 `update` |
| `PATCH_REFERENCE_MISSING` | 引用了场景中不存在的对象 | 先 `add` 它 |
| `SCENE_PATCH_INVALID` | patch 结构不合法（缺字段/未知操作） | 按 message 修正字段 |
| `SCENE_SPEC_INVALID` | 结果文档不合法 | 按 errors 逐条修正 |
| `PROJECT_NOT_FOUND` | projectId 不存在 | 确认 id，或先 create |
| `REVISION_NOT_FOUND` | revision 不存在 | 用 `blender_project_get` 列出可用 revision |
| `REVISION_CHECKPOINT_MISSING` | 该 revision 无 `.blend` | 用 `saveCheckpoint:true` 重新提交 |
| `SCENE_CAMERA_MISSING` | 找不到要渲染的相机 | 显式传 `cameraId` |
| `RENDER_NO_OUTPUT` | 渲染报告成功但没出图 | 报告为缺陷 |
| `BLENDER_RUNTIME_UNAVAILABLE` | Host bundle 未组合 | 提示操作者安装 bundle 并重启 |

M3 新增的：

| 错误码 | 含义 | 模型应做什么 |
|---|---|---|
| `RENDER_JOB_NOT_FOUND` | 两个 store 里都没有这个 jobId | 用 `blender_job_status` 不带 jobId 列出 |
| `RENDER_JOB_CONFLICT` | 该项目已有一个未结束的交付渲染 | 续渲它，或先取消 |
| `RENDER_JOB_STATE_INVALID` | 该状态下这个操作非法（如续渲一个 `completed` 的 job） | 按 message 改用 `blender_export` |
| `RENDER_RANGE_INVALID` | 帧范围为空/倒置/全在项目范围之外 | 用项目自己的范围，或给出范围内至少一帧 |
| `RENDER_FRAMES_INCOMPLETE` | 帧不全，没有东西可以编码 | `blender_final_render {resumeJobId}` |
| `ENCODER_NOT_FOUND` | ffmpeg 不可解析 | 提示操作者安装 ffmpeg 或配置绝对路径 |
| `ENCODE_FAILED` | ffmpeg 跑了并且失败 | 报告为缺陷，附 stderr |
| `ENCODE_VERIFY_FAILED` | 视频属性与 job 自己的声明不符 | 报告为缺陷；**不会发布**任何东西 |
| `PROBE_FAILED` | ffprobe 不可用或读不了文件 | 报告为缺陷 |
| `DELIVERY_INCOMPLETE` | 交付包不完整 | 按 `missing` 列表补齐 |

警告码新增 `JOB_PROJECTION_UNAVAILABLE`（渲染没能注册成 DSH 后台 job——
渲染本身不受影响，但调用者必须能看到它为什么不在 job 列表里）。

**错误码只在末尾追加，永不重命名或改数值**（`error-codes.test.mjs` 逐键钉住）。

---

## 7. 工具设计规则（SPEC §11.1 的实现对照）

| SPEC 规则 | M1 实现 |
|---|---|
| 输入输出必须有 Schema | 每个工具 `parameters` + 统一的 `output.schema` |
| 返回 Canonical JSON | `data` 字段，键序稳定 |
| 不让模型解析终端文本获取 ID | 所有 id 都在 `data` 里结构化返回 |
| 编辑保存需要 `projectId` 与 `baseRevision` | `blender_scene_patch`、`blender_place_on_surface` 两者皆必需；装配参数保存也需当前版本 |
| 每个长任务返回 `jobId` | M1 的 Blender 动作写 `jobs/<id>.json`；M3 的交付渲染写 `renders/<id>/job.json` 并额外返回 `dshJobId`，两者在 `blender_job_status` 里用同一个 `jobId` 查询 |
| 长任务不阻塞 | `blender_final_render` 实测 4–5 ms 返回（集成套件断言 < 20 s），工作在后台并经 `ctx.jobs` 投影 |
| 高风险操作有审批记录 | 超过 `requireApprovalAboveFrames` 的交付渲染把要求写进 job 记录与工具结果 |
| 每个错误有稳定 `errorCode` | 见 §6 |
| 工具结果记录 Artifact、Revision 和 Job 引用 | revision 摘要含 `checkpoint`/`previews`/`job` |
| 不接受任意 Python | 只接受 35 个固定操作名，无脚本入口 |
| 结果必须**可无损表示** | 工具边界把 `-0` 归一为 `0`，丢 `undefined`、换非有限数并报告 |
| 不接受任意 Shell | 全部经 `ctx.subprocess` 的 argv 数组 |
| 不写入项目工作区之外 | `paths.js` 的 `resolveInside()` 在 realpath 上强制 |

---

## 8. 验收证据

| 断言 | 位置 |
|---|---|
| 目录恰好是这 7 个 M0/M1 工具，M3+ 一个都没有 | `composition/tool-plane-m1.e2e.mjs` |
| 每个工具都有可据以计划的描述与参数 Schema | 同上 |
| 拒绝的 patch 是结果而非抛出，且带稳定 code | 同上 |
| dry-run 能预测失败且不提交任何东西 | 同上 |
| 重放被解释为 replay 而非错误 | 同上 |
| 冲突文本明确告诉模型下一步做什么 | 同上 |
| 目录恰好是这 **10** 个 M0+M1+M2 工具（各自在场） | `composition/tool-plane-m2.e2e.mjs` |
| `blender_visual_review` 的 `render` 产出真正的 image block | 同上 |
| 目录恰好是这 **14** 个工具（M0+M1+M2+M3） | `composition/tool-plane-m3.e2e.mjs` |
| `blender_final_render` 返回 jobId 而不是渲完的结果，且耗时为毫秒级 | 同上 |
| 四个 M3 工具的 `projectId` 是**必需**参数 | 同上 |
| 工具驱动的完整交付跑通（渲染 → 编码 → 发布 → manifest 自判完整） | 同上 |
| 未知项目/未知 job 是带稳定 code 的**结果**而非抛出 | 同上 |
| 启动调用 4–5 ms 返回，渲染在后台继续 | `blender-integration/render-job.e2e.mjs` |
| 交付渲染真的用了 `final` profile（AgX）且不被 `maxPreviewSamples` 截断 | 同上 |
| 渲染器死后被记为 `failed` 并保留已渲帧 | 同上 |
| 续渲只渲缺失帧，已存在帧字节未变 | 同上 |
| 取消后 `processGone` 实测为真，且 `ps` 里查不到该渲染 | 同上 |
| MP4 的属性由独立 ffprobe 复核（帧数、时长、分辨率、编码） | 同上 |
| 新进程识别未完成渲染、停掉孤儿、重建账本、留下 `recovery.json` | 同上（fork 一个 Host 后 SIGKILL） |
| 无图时不产出 `image: null` 块 | 同上 |
| `blender_preview_views` 不花模型调用、不落附件 | 同上 |
| 审查器缺失时 review 仍返回测量与 sheet，并带上原因 | 同上 |
| 未配置审查器时 `blender_visual_autofix` 是编码失败而非抛出 | 同上 |
| 四个视角的测量对照**已知几何**（居中对象量到 0.5，无遮挡量到 1.0） | `blender-integration/visual-loop.e2e.mjs` |
| 同一 revision 两次渲染测得同一遮挡、同一分数 | 同上 |
| 三个植入缺陷各被找到一次，且归到植入的那个视角 | 同上 |
| 真实 patch 让分数从 82 升到 100 | 同上 |
| 被拒 patch 记为拒绝轮次而不是崩溃；循环自行停止 | 同上 |
| 一轮预算就是一次 review、一次 patch、一次重测 | 同上 |
| 循环停在本轮之前 / 之后的审计记录完整 | 同上 |
| 分数只在测量提高时才被采纳 | `contract/visual-loop.test.mjs` |
| 迭代上限 5 与重复问题停止 | 同上 |
| 指纹区间化：部分修好仍是同一个问题 | 同上 |
| 模型 finding 的校验与丢弃 | 同上 |
| handover 含干净 revision、开放问题与下一步 | 同上 |
| **模型真的看见图**（逐字打印它的回答） | `e2e/visual-live.e2e.mjs` |
| **模型识别出植入的遮挡** | 同上 |
| **模型选择或改写的修复让分数提高** | 同上 |
| 接触表每个格子装的确实是它声称的视角 | `contract/png-sheet.test.mjs` |
| PNG 编解码无损（含 Adam7 与全部 5 种行滤波） | 同上 |

---

## 2. M4：工作台 UI 的 Host API（HTTP 路由，**不是**模型可见工具）

> 范围：`packages/deepblend/ui/lib/index.js` 实际注册的路由。
> 平面归属：**Host composition**（`@deepblend/dsh-blender-ui` 的 Host 半边）。网页半边
> 只有 `fetch`，没有任何执行入口。

当前工作台共有 29 条路由；`GET /deepblend/workbench` 回答完整 HTML，素材与配方预览
通过图片产物展示。路由的权威定义为
`packages/deepblend/contracts/lib/ui-api.js` 的 `UI_ROUTES`，由
`deepblend/tests/contract/ui-api.test.mjs` 断言本文件里的行与那份表**逐条相同**
（本仓库第 6 次遇到「同一份词表写两遍」，所以这次让文档漂移直接让测试变红）。

### 2.1 路由表

| 路由 | 语义 | 说明 |
|---|---|---|
| `POST /deepblend/readiness/image-input` | **写** | 本机同源、用户主动触发一张随机测试图的当前评审路由检查；单次模型调用，返回受限状态，不返回原始回答或凭据。 |
| `GET /deepblend/capabilities` | 读 | Blender capabilities and the settings card. |
| `GET /deepblend/diagnostics` | 读 | A shareable diagnostic bundle: versions, configuration, store summary and recent failures. |
| `GET /deepblend/workbench` | 读 | The standalone fullscreen workbench document. |
| `GET /deepblend/state` | 读 | Everything the panel needs to render itself from scratch. |
| `GET /deepblend/recipes` | 读 | Validated local recipes and their editable parameters. |
| `GET /deepblend/recipes/:recipeId/:version/preview` | 读 | A hash-pinned recipe preview. |
| `GET /deepblend/projects` | 读 | Every project in the store. |
| `POST /deepblend/projects` | **写** | Create a project (title, optional seed scene). |
| `GET /deepblend/projects/:projectId` | 读 | One project: summary, revisions, current digest. |
| `GET /deepblend/projects/:projectId/scene` | 读 | The Scene Tree of a revision. |
| `GET /deepblend/projects/:projectId/revisions` | 读 | Every revision with its manifest and QA verdict. |
| `GET /deepblend/projects/:projectId/revisions/:revision` | 读 | One revision in full: manifest, QA, previews, operations. |
| `GET /deepblend/projects/:projectId/diff` | 读 | Structural diff between two revisions (?from=&to=). |
| `GET /deepblend/projects/:projectId/qa` | 读 | The QA view of a revision (?revision=). |
| `GET /deepblend/projects/:projectId/previews` | 读 | Preview sets per revision, for Preview Compare. |
| `POST /deepblend/projects/:projectId/preview` | **写** | Render the low-cost multi-view preview (and its contact sheet). |
| `POST /deepblend/projects/:projectId/reference-images` | **写** | 上传 PNG/JPEG 原始字节（`?name=...`、图片 Content-Type），核验后保存资产；保存目标的 patch 才绑定版本。 |
| `GET /deepblend/projects/:projectId/assets` | 读 | 素材库：暂存素材、指定修订中的声明及最近一次检查和预览；不改变场景。 |
| `POST /deepblend/projects/:projectId/assets` | **写** | 流式上传 GLB、PNG、JPEG、HDR、EXR（`?name=...&license=...`），按内容摘要保存原字节；应用到场景才生成修订。 |
| `POST /deepblend/projects/:projectId/asset-uploads` | **写** | 以安全相对路径、字节长度和明确入口创建有界资源包上传会话；只写私有暂存。 |
| `GET /deepblend/projects/:projectId/asset-uploads/:uploadId` | 读 | 查询实际接收进度、期限，或从素材账本恢复已完成 receipt。 |
| `POST /deepblend/projects/:projectId/asset-uploads/:uploadId/files/:fileId` | **写** | 接收一个已声明成员的原字节；完整重试核验长度与摘要，不覆盖不同内容。 |
| `POST /deepblend/projects/:projectId/asset-uploads/:uploadId/complete` | **写** | 核验完整依赖并复用 ingest 保存素材库；幂等返回已发布记录，不改变场景修订。 |
| `POST /deepblend/projects/:projectId/asset-uploads/:uploadId/cancel` | **写** | 中止并清理私有上传，或返回已完成的素材记录。 |
| `POST /deepblend/projects/:projectId/assets/:assetId/preview` | **写** | 按请求的 sha256 核验素材并生成独立预览；模型保留原材质，环境图展示双球照明，不修改项目版本。 |
| `POST /deepblend/projects/:projectId/review` | **写** | 对指定 revision 渲染并调用视觉模型，记录技术与艺术评价及核验的参考图。 |
| `POST /deepblend/projects/:projectId/autofix` | **写** | 指定 revision，按固定目标尝试 1–3 轮修正；证据不足或效果退步时停止、条件回滚。 |
| `POST /deepblend/projects/:projectId/patch` | **写** | Apply a ScenePatch as one atomic revision. |
| `POST /deepblend/projects/:projectId/half-lap-preview` | **写** | Render both slot faces of a draft timber joint without saving a revision. |
| `POST /deepblend/projects/:projectId/timber-uv-preview` | **写** | 使用已保存机位渲染半搭接木条两组的 UV 草稿，仅在临时目录生成预览。 |
| `GET /deepblend/projects/:projectId/recipe-parameters` | 读 | 读取指定版本的整套尺寸控制与受控几何冲突。 |
| `POST /deepblend/projects/:projectId/recipe-parameters` | **写** | 检查 `baseRevision`，保存受约束的整套尺寸为原子版本；保留独立样式和历史。 |
| `POST /deepblend/projects/:projectId/surface-placement` | **写** | 使用明确的主体/完整台灯作用域、支承、位姿与帧，经过原生测量和候选核验后保存一个版本及预览。 |
| `POST /deepblend/projects/:projectId/camera-fit` | **写** | 为明确部件、来源相机及帧另存静态机位，独立核验完整几何入镜后保存一个版本及预览。 |
| `POST /deepblend/projects/:projectId/photography-reuse` | **写** | 主动读取两个保存工程的静态产品边界与灯光，返回待审阅的适配草稿；不保存场景版本，不调用模型。 |
| `POST /deepblend/projects/:projectId/restore` | **写** | Move the current pointer to a saved revision; preserve history. Optional `expectedCurrentRevision` rejects intervening edits. |
| `GET /deepblend/projects/:projectId/jobs` | 读 | Render/export jobs of a project. |
| `GET /deepblend/projects/:projectId/jobs/:jobId` | 读 | One job with its live progress. |
| `GET /deepblend/projects/:projectId/jobs/:jobId/video` | 读 | Download the verified video for one explicit job and revision. |
| `GET /deepblend/projects/:projectId/jobs/:jobId/frames/:frame` | 读 | 下载已完成任务中与版本、帧号和摘要绑定的原始 PNG。 |
| `POST /deepblend/projects/:projectId/motion-previews` | **写** | 私有生成相机运动候选与低采样预览，不发布工程版本。 |
| `GET /deepblend/projects/:projectId/motion-previews/:candidateId/video` | 读 | 本机同源播放已核验的私有运动预览。 |
| `POST /deepblend/projects/:projectId/motion-previews/:candidateId/save` | **写** | 明确确认后核验并保存新相机与运动；同一候选的重试不会重复发布。 |
| `POST /deepblend/projects/:projectId/motion-previews/:candidateId/discard` | **写** | 丢弃尚未确认的私有候选。 |
| `POST /deepblend/projects/:projectId/jobs/:jobId/cancel` | **写** | Cancel a running job and verify the process is gone. |
| `POST /deepblend/projects/:projectId/render` | **写** | Start a delivery render (or resume one). |
| `POST /deepblend/projects/:projectId/editable-snapshots` | **写** | 固定明确版本，可选同版本已保存预览及已完成的影片、图片任务。立即返回 planning handle，后台准备或恢复副本。 |
| `POST /deepblend/projects/:projectId/editable-snapshots/selected-posters` | **写** | 专用选稿导出入口：核验 `snapshotPosterSelectionSupported` 后按 1–16 个已确认海报三元组打包；拒绝与 `includePosters` / `posterDigest` 混传，绝不退回全量。 |
| `GET /deepblend/projects/:projectId/editable-snapshots/:exportId` | 读 | 读取请求、文件清单是否冻结、准备进度与就绪下载地址。 |
| `POST /deepblend/projects/:projectId/editable-snapshots/:exportId/cancel` | **写** | 取消未完成的规划或归档，已就绪副本保持可用。 |
| `GET /deepblend/projects/:projectId/editable-snapshots/:exportId/download` | 读 | 本机同源下载已核验副本；同一 FD 校验并流式传输，不支持 Range。 |
| `GET /deepblend/projects/:projectId/posters` | 读 | 列出项目各版本已合成并校验通过的海报 PNG 与下载链接。 |
| `POST /deepblend/projects/:projectId/posters` | **写** | 基于已保存 3D 预览或渲染帧使用内置 sharp + SVG 合成多比例商业海报并落盘。 |
| `GET /deepblend/projects/:projectId/posters/:posterId/download` | 读 | 本机同源下载已核验海报 PNG；校验摘要并流式传输，不支持 Range。 |
| `GET /deepblend/artifacts/:projectId/*` | 读 | Serve one project-relative artifact (a preview PNG). |

### 2.2 契约要点

* **写操作以路由表为准**，全部调用 `blenderStudio`（`createProject` / `renderViews` / `uploadReferenceImage` / `uploadAsset` / `previewAsset` / `visualReview` / `visualLoop` /
  `applyScenePatch` / `restoreRevision` / `startFinalRender`+`resumeRenderJob` /
  `cancelJob`，以及素材会话、尺寸修改和可编辑副本各方法）。`composition/ui-plane.e2e.mjs` 用一个记录桩断言每条路由**只**调用它
  那一个方法，且没有任何 handler 在表外存在（闭集，两个方向都断言）。
* **普通 JSON 成功响应带 `route` 与 `hostApiVersion`**。工作台页面返回 HTML；工件、配方预览和可编辑副本下载直接返回文件字节，不套 JSON。旧宿主识别使用 JSON 接口的这两个字段：M0 的 prefix 路由注册在
  `/deepblend/capabilities` 上，所以一个更旧的宿主对该路径返回 **200 + 设置卡（没有
  `route`）**，而对 `/deepblend/state` 返回 **404 + 0 字节**——「宿主比 UI 旧」因此有
  两种形状：一个成功的错答案，和一个不是 JSON 的响应。客户端把两种都归到
  `UI_HOST_API_STALE`，并把观察到的状态码/字节数写进诊断
  （`tests/e2e/ui.e2e.mjs` 用真实页面把两条都断言了）。
  当前 Host API 为 6；继承素材库，并支持固定相机/帧的独立材质与灰模检查。
  网页依赖该版本或后续兼容版本，显式检查模式还核对运行中服务的实际版本。
* **没有缓存**：每条响应 `cache-control: no-store`，每个值都是当次从 Host 现算的
  （SPEC §14.3「刷新后可从 Host 恢复权威状态」）。
* **独立检查图**：`POST /preview` 显式传 `mode: beauty|clay`、`revision` 和
  `views: [{id, cameraId, frame}]` 时，隔离重建后发布到该版本的独立 diagnostics。
  `/previews` 在各版本下新增 `diagnostics` 数组；不会替换默认成品、联系表或评审输入。
  详见[固定视角检查](inspection.md)。
* **半搭接草稿**：`POST /half-lap-preview` 接收 `{patch, expectedDigest, expectedStoreIdentity}`，仅支持本机同源连接。Blender 编译后返回同一交叉的两张 PNG 和 `candidateSpecHash`。临时渲染不创建版本、任务或预览记录。随后提交 `POST /patch` 时可带 `expectedSpecHash` 与 `expectedStoreIdentity`，以校验保存的 SceneSpec 与已预览的草稿一致。
* **搭接纹理草稿**通过本机同源连接接收 `{patch, expectedDigest, expectedStoreIdentity, cameraId}`。同一个已保存半搭接的两个成员必须提交参数一致的 `entity.uv.project` 操作。Blender 在指定的已保存机位渲染首帧，返回 PNG 和 `candidateSpecHash`，项目文件与当前版本保持原样。用现有 `POST /patch` 提交同一草稿及 `expectedSpecHash`、`expectedStoreIdentity`，可校验保存内容与刚预览的草稿一致。
* **预览渲染合成自己的 contact sheet，并保留上一张**：`contact-sheets/preview-current.png`
  与 `preview-previous.png`，两条都带 `slot`（`PREVIEW_SHEET_SLOTS`）与 `at`。这样
  「上一次 vs 本次渲染」才可比——预览不产生 revision，版本轴在渲染完的那一刻是空的
  （D70）。响应里的 `preview.sheets` 是这一对（**不含** PNG 字节：图片走 artifact 路由）。
* **单图来源与历史**：创建/编辑预览及 Studio `renderPreview` 的单图记录来源版本、
  SceneSpec 摘要、实际生成时间与渲染器报告的配置。重复渲染同一版本、机位、帧会生成
  独立路径，旧图片和原任务记录保持可读。旧数据只读推导来源；不明确的来源/时间保留未知。
  对比页同时考虑单图和预览拼图的实际时间；编辑对比还核对来源及相同摄影配置。
* **实测预览条件**：单图记录求值后的 `cameraFacts`；多视角的 view 记录各自的实际 `renderConfig`、`cameraFacts` 和采样，拼图保存有序 `viewSettings` 快照。轮换保留旧拼图自己的快照，缺失保持未知。工作台分别标注拼图尺寸和各视图预算，并提示比较条件的差异；相同相机 ID 不代表姿态或焦距相同。配置匹配不表示作品已通过美术评审。
* **评审历史**：每次 `visualReview` 返回自己的 `reviewId`、`sheetArtifact` 和 `reviewArtifact`。同一版本、迭代号重复评审也使用独立路径；评分记录及单个视角图保留当次真实像素。`getQaRecord` 按索引中的完成顺序返回最新记录，旧 round-N 记录继续可读。模型等待不占用发布租约，取消发生在发布前时不新增评审记录；已有完成图片保持可读。
* **产物 URL 由内容决定**：客户端给工件 URL 加上 `?v=<sha256 前 12 位>`。预览是**产物**：
  当前/上一张预览拼图轮换时仍使用固定路径，摘要确保浏览器获取对应字节；单图、多视角图和评审图片各自保留独立路径。早期同路径缓存缺陷的回归断言在 `e2e/ui.e2e.mjs`。
* **文件响应由 Host 读取**：工件路由调用 `blenderStudio.readArtifact`，配方预览调用 `readRecipePreview`，可编辑副本下载调用 `openEditableSnapshot`。工件读取仍用 `resolveInside` 把项目目录当作边界（SPEC §15.2）；路由器会**先解码** `*` 捕获的尾部，使路径守卫能识别 `%2e%2e%2f` 这样的编码穿越。
* **可编辑副本下载只在本机直连访问中可用**：五条副本路由要求 loopback socket 与 Host，并核对 Origin/Fetch Metadata；POST 要求 JSON，不信任代理转发头。状态接口返回 `ready` 后，浏览器还会核对项目、固定请求、保存版本、可选影片、图片任务和 store identity，并只使用与该身份精确匹配的下载 URL。图片最多选择 16 个已完成单帧任务，规划时核对版本、原生工程摘要、帧与图片字节；不自动附带预览或视频帧。下载请求带 store identity，Host 校验就绪回执、冻结清单及完整 ZIP 摘要后，从同一 FD 流式发送；响应为 `application/zip`，含 `Content-Disposition: attachment`、精确 `Content-Length`、`Cache-Control: no-store`、`X-Content-Type-Options: nosniff` 和 `Accept-Ranges: none`。Range 请求返回 416；开始发送后的错误终止传输，不在 ZIP 后追加 JSON。下载中断保留就绪副本。详见[可编辑副本机制](development/editable-snapshots.md)。
* **`resumeJobId` → `jobId` 的映射在 UI 半边的 handler 里**（工具半边同样映射）。
  两个名字不同是有意的：调用方表达的是意图（续渲哪个 job），Host 读的是参数
  （`jobId`）。映射写在一处，并由套件断言。

### 2.3 刻意**未注册**的一条

| SPEC §14.4 | 原因 | 归属 |
|---|---|---|
| `blenderApproval.respond` | M4 只**显示**阈值事实；能阻止启动的审批平面（harness approval prompt）是 M5。一个记录了决定却没有任何东西遵守的写接口，就是「声明了但没人用的机制」 | M5 |

`conversation.approval.detail` 是 **single** 且**已被随附审批 UI 占用**，注册它等于顶掉
随附行为（并连带其子树）——与 brief §2.3 的规则冲突，因此 M4 不动它，见 D64。


手工渲染区域与立体输出：原生相机投影目前只支持单视图完整画幅。
若旧检查点启用了 render border（包括保留画幅的黑色遮罩区域）或 multiview，
显式 cameraId 请求返回 BLENDER_UNSUPPORTED_ACTION；不会清除边框或改写手工设置。
不带 cameraId 的旧几何/整实例边界读取仍可用。完整相机视锥中有物体，不代表手工裁切
输出区域或某一眼图像包含它；此边界不得靠默认坐标或伪造containedInFrame绕过。
