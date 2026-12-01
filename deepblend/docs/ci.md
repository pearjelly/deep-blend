# CI 的真实渲染检查

契约 job 运行完整契约层，并在同一个 job 中执行干净克隆安装。三个 Linux job 使用固定 Blender、Chrome
和 Node，不需要模型密钥或个人 DSH 配置。已有 `linux-render-browser-smoke` job 串行执行以下测试：

开发依赖锁同时固定 pnpm 9.15.0。契约 job 在运行测试前检查它可执行，使真实 DSH
插件安装、卸载检查可以运行；缺少 pnpm 会提前失败，不能依靠跳过这些用例得到绿灯。

| 测试入口 | 检查范围 |
| --- | --- |
| `deepblend/tests/blender-integration/diagnostic-preview.e2e.mjs` | 实际 Cycles / EEVEE、固定摄影与帧、GLB 多材质、独立重开 checkpoint、源文件保护与失败不发布 |
| `deepblend/tests/composition/tool-plane.e2e.mjs` | 新宿主真实 Host、能力工具与降级路径；按 Linux 文档显式设置固定 Blender 路径 |
| `deepblend/tests/composition/tool-plane-m2.e2e.mjs` | 新宿主真实预览与图像附件 |
| `deepblend/tests/composition/tool-plane-m3.e2e.mjs` | 新宿主渲染、交付生命周期与工具清单 |
| `deepblend/tests/composition/tool-plane-m1.e2e.mjs` | 实际 Agent 工具、灰模/材质图片附件、PNG 摘要、相同摄影设置与旧预览保护 |
| `deepblend/tests/e2e/inspection-ui.e2e.mjs` | 实际浏览器生成图、刷新与历史版本、草稿保护和取消 |
| `deepblend/tests/e2e/http-access.e2e.mjs` | 旧版与新版 DSH 的真实浏览器登录、匿名拒绝、原生版本保存和历史文件保护 |
| `deepblend/tests/blender-integration/handled-cup.e2e.mjs` | 实际杯体构造、封闭性与角点法线、尺寸编辑、固定材质/灰模图片、过渡参数实际几何及旧文件保护 |
| `deepblend/tests/e2e/handled-cup-ui.e2e.mjs` | 实际画廊创建、参数与来源锁定、桌面/窄屏完整预览、毫米与无量纲过渡参数编辑与拒绝、重载及旧版本保护 |
| `deepblend/tests/e2e/lamp-dimensions-native.e2e.mjs` | 灯罩默认/边界/230 mm及连续修改的真实Host保存、闭合网格、法向壁厚/内衬间隙、颈口装配、旧文件及内衬检查PNG；候选门槛，最终Linux结果另核对 |
| `deepblend/tests/e2e/lamp-dimensions-ui.e2e.mjs` | 灯具尺寸入口真实浏览器创建、一次语义保存、越界不提交、重载、手工位置冲突及恢复后可继续编辑；八采样界面门槛，不算美术审查 |
| `deepblend/tests/e2e/lamp-assembly-placement-native.e2e.mjs` | 水平与倾斜支承上的完整23件原生移动/转向/接触、同尺寸独立顶点对照、250→230续改与真实候选漏动末件时原子拒绝 |
| `deepblend/tests/e2e/lamp-assembly-placement-ui.e2e.mjs` | 真实浏览器一次整灯放置和两次尺寸修改、越界拦截、保存反馈、桌面/窄屏、重载、全部成员原生结果与源文件保护 |
| `deepblend/tests/e2e/camera-fit-ui.e2e.mjs` | 保留原动画的整灯取景：真实浏览器显式保存、提交后丢失回复、刷新恢复及完全相同重试；仅新增一版/一个静态相机，独立 Blender 重开核对全部 23 件投影、几何与原摄影及历史文件 |
| `deepblend/tests/blender-integration/camera-fit.e2e.mjs` | 横竖画幅、非默认传感器方向、大幅镜头偏移、滚转动画及嵌套双网格导入资产的真实取景；独立投影逐顶点核对，远裁剪不足、隐藏部件及实际损坏候选机位原子拒绝 |
| `deepblend/tests/blender-integration/asset-bundle.e2e.mjs` | 真实 Host 导入 glTF/GLB/OBJ 文件包、保存、渲染及旧修订重建；五种图片存储的正常保真、解码前超限/累计拒绝、WebP 来源选择及损坏像素拒绝；15 种 OBJ 图片、材质选择、AVIF 编码尺寸和累计预算；OBJ 数值/法线/颜色/Alpha、实际着色器输出与既有图片用户保护 |
| `deepblend/tests/blender-integration/runtime-conformance.e2e.mjs` | 仓库外打包安装的公开检查工具，验证必需运行时方法、可选槽口图交付和镜头渲染、独立重开、失败、取消与部分帧补渲 |
| `deepblend/tests/blender-integration/surface-inspection.e2e.mjs` | 实际提供方的局部法线采样，解析2 mm壁面/间隔、旋转与斜种子、内部种子、未命中、开放/反向网格、重叠、遮挡、预算与原文件保护 |
| `deepblend/tests/blender-integration/surface-placement.e2e.mjs` | 正式 Host 的平面、斜面及嵌套 GLB 放置；独立原生重开核对完整顶点的竖直间距、层级、UV、材质、旧修订保护与明确帧预览；无共同投影、孔洞、动画和相关几何依赖拒绝 |
| `deepblend/tests/blender-integration/image-materials.py` | 六通道 PBR、色彩/UV/法线像素贡献、打包后源文件移除重开、解码前尺寸及同源累计预算拒绝、现有场景保护 |
| `deepblend/tests/blender-integration/environment.py` | 原生 HDR/EXR 辐射值、旋转、环境照明及移除源文件后重开 |
| `deepblend/tests/blender-integration/procedural-uv.py` | 实际程序 UV 节点、渲染层选择、缺失 UV 与求值修改器拒绝、独立保存重开像素 |
| `deepblend/tests/e2e/material-texture-ui.e2e.mjs` | 实际纹理控件、UV 草稿、缺失层拒绝与修正、独立重开节点、像素变化、刷新与旧版本保护 |
| `deepblend/tests/e2e/mesh-uv-ui.e2e.mjs` | 逐面 UV 草稿、真实保存、独立重开零面积三角形与几何保护、固定设置图片变化、请求重放、刷新及原修订保护；步骤限时三分钟 |
| `deepblend/tests/e2e/timber-uv-ui.e2e.mjs` | 从旧版木托配方预览半搭接两组纹理，核对取消与临时文件清理、同一版本写入两组 UV、草稿和保存像素，以及独立重开检查 |
| `deepblend/tests/e2e/half-lap-ui.e2e.mjs` | 预览两侧槽口、切换上下半部、拒绝过期草稿、确认保存及移除搭接；独立重开 Blender 核对切深、闭合部件与原几何恢复 |
| `deepblend/tests/e2e/recipe-version-ui.e2e.mjs` | 同 ID 新旧配方共存、比较设置保留与明确重置、浏览器草稿重载恢复、所选输入的真实渲染与独立原生重开、新版 UV 默认值、旧版参数含义、过期选择及旧文件保护 |
| `deepblend/tests/e2e/linked-speaker-ui.e2e.mjs` | 原版与联动版音箱分开选择；毫米输入、无效范围阻止提交、真实模型创建、来源锁与预览身份、独立重开尺寸及边界差、原项目源文件/锁/模型/预览保护 |
| `deepblend/tests/e2e/workbench-page.e2e.mjs` | 独立全屏入口与原控制台共享客户端；实际项目管理、预览、取消及刷新；当前随包配方创建，玻璃陶瓷、音箱和桌灯部件编辑、像素对照、条件恢复及历史保护 |
| `deepblend/tests/e2e/preview-history-ui.e2e.mjs` | 同机位/帧单图独立保存、实际采样/相机姿态、拼图逐视图快照与轮换、条件差异/未知、编辑匹配、滚动保持/按压中刷新、390 像素展示、旧记录只读及恢复重载；版本入口明确配对、保留未提交修改、迟到 HTTP 成功/错误与错误回执身份拒绝；跨项目图片/下载归属、网络读取恢复、迟到预览回执、窄屏失败提示与编辑继续 |
| `deepblend/tests/blender-integration/artifact-concurrency.e2e.mjs` | 两个独立 Host / Blender 进程，共用本机项目；任务分配、清单竞争、拼图轮换、真实 PNG/来源摘要与源文件保护 |
| `deepblend/tests/blender-integration/review-history.e2e.mjs` | 重复与跨进程重叠的实际评审、独立视角和图片/评分摘要、完成顺序 QA、取消前发布拒绝、场景/checkpoint 保护；模型端口仅作为受控等待屏障 |

## 杯尺寸边界专项的步骤预算

0.7.0 候选新增五个毫米边界状态、历史默认几何对照和继续编辑，Linux run `38287144363` 的杯专项被原五分钟步骤限时判为失败。保留的原生报告已有 65/65，无几何断言失败，但最后边界作品在 18:00:13 UTC 保存，步骤从 17:55:12 UTC 开始，已经超过该截止；不能把报告通过写成 CI 成功。

仅这个步骤的执行预算调整为八分钟，保留全部 65 项检查、原始失败和整个检查 job 的三十分钟限时。契约盯住此步骤的预算，故意改回五分钟时必须失败。调整针对扩展后的原生测试工作量，既不放宽几何检查，也不改变模型任务的五分钟观测结果。仍需新确切提交的真实 Actions 结果验证执行范围。

## 完整帧交付、编辑与资源包上传检查

独立的 `linux-render-photography-browser` job 使用 Ubuntu 24.04、Node 22.23.3，复用固定运行时安装
和软件图形准备。整个 job 的超时为 41 分钟，以下步骤按表中顺序串行执行：纯编码步骤限时 2 分钟，
渲染选择限时 5 分钟，摄影与已有装配尺寸编辑各限时 8 分钟，资源包上传步骤限时 10 分钟，预览 PNG 保存与首次创建恢复步骤各限时 3 分钟。

| 测试入口 | 检查范围 |
| --- | --- |
| `deepblend/tests/e2e/complete-frame-delivery.e2e.mjs` | 两张 256×192 已完整 PNG 帧直接经 Host 交给真实 FFmpeg/ffprobe；不要求 checkpoint、采样预算或 Blender；核对帧与交付历史，取消本次创建的编码器并等待其进程范围退出，保留旧正式视频与清单 |
| `deepblend/tests/blender-integration/shot-render.e2e.mjs` | 真实相机红/蓝像素切镜与MP4；旧单镜默认保留；取消后换独立宿主，沿用冻结旧分镜并保留已知PNG；未归属相机的完整PNG重新渲染且原字节留存；不代表案例成品质量 |
| `deepblend/tests/e2e/render-selection-ui.e2e.mjs` | 实际浏览器选择 preview/final 与帧范围；点击后、HTTP 请求发出前另一编辑者提交新版本，原请求仍绑定点击时的版本；核对 Host、Blender 实际采样/尺寸、PNG、MP4 和交付清单，并保护旧源文件与帧 |
| `deepblend/tests/e2e/photography-ui.e2e.mjs` | 摄影草稿、轮询焦点与跨项目保留；灯光/相机修改保存及固定版本预览；独立重开核对网格、材质、相机和灯光；固定 CPU/种子/采样的重复像素对照、条件恢复、刷新、窄屏与旧文件保护 |
| `deepblend/tests/e2e/png-download-ui.e2e.mjs` | 真实配方创建与 Chrome 文件下载；原始 PNG 字节/尺寸/摘要和源文件名，真实 HTTP 图片被替换时拒绝、恢复后重试、无 SubtleCrypto 时校验、360px 操作和场景/任务保护；编码器路径明确不可用 |
| `deepblend/tests/e2e/creation-recovery-ui.e2e.mjs` | 真实缺失程序失败、隔离路径修复、刷新及关闭/重开后的浏览器草稿、明确恢复不提交、原请求重试及新输入保留；CDP 丢弃实际成功 HTTP 回执，同标识恢复且无重复项目/编译/渲染；两页草稿与只删除浏览器记录、场景/PNG/作业/版本原字节保护、360px 控件实际可见、Host 重启及临时应用别名移除 |
| `deepblend/tests/e2e/recipe-edit-ui.e2e.mjs` | 已有装配三参数保存、材质与镜头保留、历史恢复及 Blender 原生几何核对 |
| `deepblend/tests/e2e/trivet-spacing-ui.e2e.mjs` | 格栅垫间距上下限创建、居中改稿、刷新、390px 控件、原始版本保护与可编辑 ZIP 下载后独立 Blender 重开测量 |
| `deepblend/tests/e2e/asset-bundle-upload.e2e.mjs` | 实际 FileList/目录相对路径与原始字节；平铺成功/拒绝、真实完成和取消回包丢失后的恢复；390px 工作中进度/取消/错误；两份 glTF、GLB 与 OBJ 预览，三格式明确应用及保存场景独立重开 |

已有真实渲染 job 曾实测约 15 分钟，因此把编辑入口放入独立 job，给原任务保留超时余量。
完整帧交付复用这个 job 已安装并核验的编码器，直接运行 Node，不使用 Xvfb、不增加运行时安装。
它只在 codecs 成功且工作流未取消时运行；渲染选择和摄影步骤还要求 graphics 成功。已有装配尺寸编辑、资源包上传、PNG 保存与创建恢复只要求 graphics 成功，不依赖编码器。普通测试失败不会吞掉后续独立步骤。
拆分会增加 runner 总耗时；41 分钟是 job 上限；步骤上限合计 28 分钟，保留 5 分钟准备余量。它们均不是预计耗时。

本次集成源在本地的两帧交付专项通过，约 1.18 秒；创建的三个受管句柄均已退出，原 PNG 帧和正式视频摘要已独立核对。
资源包上传的浏览器、原生 Blender 与退出观察已在本地完整入口中实际执行；记录见 [里程碑 §257](milestone-status.md#257-资源包上传稳定整合与完整验收)。新增 Linux 步骤的实际耗时、退出结果与原始证据以对应提交的 [Actions 运行](https://github.com/pearjelly/deep-blend/actions/workflows/ci.yml)为准，10 分钟步骤预算和 41 分钟 job 预算均需由这些运行持续核对。

这些测试使用低分辨率功能夹具和实际像素变化检查。它们不提供成品美术判断，也不覆盖
完整长序列交付、全部恢复流程、在线视觉模型、所有素材格式或其他操作系统。
新增渲染选择测试会实际编码两个小交付，共三帧：preview 为 160×120、4 samples，final 为
240×180、12 samples。这能检查小交付的编码和来源记录，仍不覆盖长序列中断、续渲与恢复。
完整验收仍通过 `bash deepblend/tests/run-all.sh` 运行。
完整帧交付专项也不覆盖跨 Host 孤儿编码恢复；它只暂停和取消自己刚创建、已核对 PID 与命令行的编码器。

## 时间预算

Linux 渲染与浏览器 job 的总预算为 30 分钟，资源包矩阵步骤为 8 分钟。
2026-10-04，同一 Git tree 的 [PR 运行](https://github.com/pearjelly/deep-blend/actions/runs/37211321750/job/111462949847)
中，矩阵用时 4 分钟、job 用时 15 分 11 秒；[合并后运行](https://github.com/pearjelly/deep-blend/actions/runs/37212794245/job/111467189581)
的矩阵在 5 分 7 秒时被 Actions 判为超过原 5 分钟上限；归档显示末尾原生检查仍在继续，约 5 分 21 秒才写出全部通过的矩阵报告，job 共用时 19 分 39 秒。
此次只增加调度时间余量，保留全部测试、断言与产物。新预算已在 [PR #11 的实际运行](https://github.com/pearjelly/deep-blend/actions/runs/37215288660) 通过：资源包矩阵用时 5 分 16 秒，job 用时 19 分 19 秒，均正常完成；单元与干净克隆检查也通过。

## 固定安装与缓存

运行环境为 Ubuntu 24.04 x64、Node 22.23.3、Blender 5.2.1、Chrome for Testing
154.0.8037.92。版本、URL、字节数与 SHA-256 保存在
`deepblend/tools/ci-runtime-pins.json`，Blender 版本必须与托管安装器的版本一致。

Blender 摘要来自[官方清单](https://download.blender.org/release/Blender5.2/blender-5.2.1.sha256)。
Chrome URL 来自[官方版本元数据](https://googlechromelabs.github.io/chrome-for-testing/154.0.8037.92.json)；
它的 SHA-256 是完整安装包的本地测量，并非官方发布的 SHA-256。测量时同时核对了 GCS 的 MD5。

只缓存原始归档。每次运行重新检查大小和 SHA，再解压到临时目录，检查可执行文件与
实际版本后一起发布两个运行时路径。损坏的缓存会明确失败；删除对应 Actions 缓存后重跑。
不会缓存个人 profile、项目或工作区链接。`npm run ci:runtimes:check` 只读核验归档、
安装时记录的可执行文件摘要及实际版本；不会下载、解压或更新安装。

`linux-render-photography-browser` 另通过 Ubuntu apt 显式安装 `ffmpeg`（包含 `ffprobe`），保留
`ffmpeg-install.log`、`ffmpeg-version.log` 和 `ffprobe-version.log`，记录安装过程及两个可执行文件的实际版本。编码器来自 Ubuntu 软件包，不属于
`ci-runtime-pins.json` 固定的 Blender/Chrome 归档；排查编码差异时须同时核对该次日志中的版本。

## 软件图形与浏览器

CI 使用 Mesa、Xvfb 和 `LIBGL_ALWAYS_SOFTWARE=1`，记录实际 OpenGL renderer 和动态库。
它证明软件图形路径，不代表硬件 GPU 支持。Chrome 保留 sandbox；Ubuntu 若限制
user namespace，只为核验后的 Chrome 确切路径安装临时 AppArmor 规则。
Chrome 启动早退会记录退出码和有界 stderr，并清理临时浏览器 profile。

普通浏览器验收的临时 profile 使用独立 bundle 别名，链接到当前 checkout，避免借用其他工作区内的 DSH 时加载错误的 Host/UI。完整本地工作台验收会将 HTTP 返回的完整客户端源码与当前文件核对，并保留两侧摘要；同名、同版本不能替代来源一致。显式继承个人配置的在线测试保持原行为。

## 查看证据

在 Actions 运行页面下载 `linux-inspections-<run-id>-<attempt>` artifact。
它保留七天，成功或失败都上传已有证据。归档包含本次隔离证据目录中的隐藏文件，
以保留 `.deepblend-lock.json` 等资源身份记录；不上传仓库或个人配置目录。
[上传动作的选项说明](https://github.com/actions/upload-artifact#inputs)明确该选项默认关闭。
内容包括：

- `artifact-concurrency.log` / `artifact-concurrency/`：实际独立进程结果、调度屏障、单图、两代拼图、完成任务与文件摘要；多视角仍采用既有可覆盖策略。

- `install.log` / `runtimes.json`：归档校验、缓存命中、实际版本、来源 commit、runner 镜像版本和依赖锁摘要。
- `graphics.log`：安装的图形依赖、动态库与 Mesa renderer；适用时保留精确路径的 AppArmor 规则。
- `diagnostic.log` / `diagnostic/`：Host 报告、摄影设置、PNG、派生 checkpoint 和重开检查。
- `agent.log` / `agent/`：工具检查图、回执、源文件摘要与结果。
- `browser.log` / `browser/`：实际图片、截图、请求与结果；失败时已有材料仍保留。
- `cup.log` / `cup/`：实际杯体 checkpoint、材质/灰模 PNG、参数及网格/法线检查。
- `cup-browser.log` / `cup-browser/`：实际创建/编辑请求、桌面与窄屏截图、布局测量、配方锁与各修订文件。
- `asset-bundle.log` / `asset-bundle/`：三种原生 glTF/GLB 配置、原始缓冲区/纹理、各版依赖锁、实际 checkpoint/PNG、旧修订重建与旧素材编译前拒绝的独立检查；imported-images/ 保存图片存储矩阵与场景保护回执；obj-image-budgets/ 保存 15 种实际 OBJ 纹理的来源和保存重开、未使用/覆盖材质选择、AVIF 隐藏编码尺寸及场景保护；obj-image-roles/ 保存 OBJ 的 15 格式颜色/数值/Alpha、原生图与 UV/法线/像素对照、着色器错误/恢复、同源已有用户及副本预算回执；imported-image-roles/ 保存颜色/数值/alpha 用途、原始编码图、原生 UV/采样/图节点对照、固定渲染、重复实例、钩子恢复及副本预算拒绝证据。
- `image-materials.log` / `image-materials/`：实际 PBR 图片、打包 checkpoint、真实过大 PNG 与仅供头部预算验证的合成源、来源摘要和原生拒绝回执。
- `environment.log` / `environment/`：实际 HDR/EXR 环境图、旋转/关闭照明对照、保存与打包重开 checkpoint。
- `procedural-uv.log` / `procedural-uv/`：公开参数生成的对象与 UV 对照图、具不同 UV 层的实际选图、重开 checkpoint 和断言回执。
- `runtime-conformance.log` / `runtime-conformance/`：打包身份、公开检查报告、实际 checkpoint/PNG、独立重开与参考图片、取消/补渲回执及失败日志。
- `half-lap-browser.log` / `half-lap-browser/`：槽口 PNG、工作台保存及移除检查、独立 Blender 读取结果和失败截图。
- `surface-native.log` / `surface-native/`：局部表面采样原生fixture、绑定来源的回执和不适用原因；不作全表面最小壁厚或净间隙认证。
- `surface-placement.log` / `surface-placement/`：实际保存的放置修订、同帧前后图、独立完整几何读回、幂等重放与拒绝记录；只覆盖所选模型的竖直间距，不作为物理稳定性或全场景碰撞认证。

新增 job 的证据单独上传为 `linux-render-photography-<run-id>-<attempt>` artifact。
上传步骤使用 `always()`，成功或失败都收集已有文件，并包含隐藏文件。各项测试通过
`DEEPBLEND_E2E_ARTIFACTS` 分别写入以下目录；对应日志位于相同父目录，使用同名前缀：

- `${{ runner.temp }}/deepblend-ci/render-selection-browser/` 与 `render-selection-browser.log`：浏览器请求、实际任务/计划/Blender 结果、PNG/MP4/清单、截图及取消与停机记录。
- `${{ runner.temp }}/deepblend-ci/complete-frame-delivery/` 与 `complete-frame-delivery.log`：隔离 store、两张原始 PNG、前后任务记录、Host/编码器源摘要、FFmpeg 请求、编码器 PID、取消和退出结果及失败；此目录不能复用，重新运行须使用新的证据目录。
- `${{ runner.temp }}/deepblend-ci/shot-render/` 与 `shot-render.log`：双相机原生工程、实际PNG与MP4、逐帧相机/摘要回执、取消与独立宿主恢复、冻结分镜及保留的未归属帧。仅验证受控功能，不作成品观感或外部采用证据。
- `${{ runner.temp }}/deepblend-ci/photography-browser/` 与 `photography-browser.log`：摄影请求和回执、前后图片、独立重开结果、固定像素对照、截图及停机结果。

- `${{ runner.temp }}/deepblend-ci/asset-bundle-upload-browser/` 与 `asset-bundle-upload-browser.log`：FileList、原始文件/请求摘要、真实回包丢失记录、进度与错误截图、三格式源文件/PNG/场景和独立重开结果、隔离 DSH home 普通文件及链接清单、自有进程退出及前后源码摘要；失败证据不覆盖，重新运行需新目录。

- `${{ runner.temp }}/deepblend-ci/png-download-browser/` 与 `png-download-browser.log`：首次原生图片、原始保存文件与摘要、HTTP 请求、失败/恢复和无加密 API 的重复保存、桌面/360px 截图及报告；文件目录使用独立路径，重试仍保留前次证据。
- `${{ runner.temp }}/deepblend-ci/creation-recovery-browser/` 与 `creation-recovery-browser.log`：真实错误、修复后原请求、实际被丢弃的成功回执、刷新/关闭重开后的草稿、只读恢复与显式重试、两页独立记录、窄屏控件和可见确认、原场景/图片/作业/版本摘要及 Host 重启回执。每次运行使用新目录，保留原失败；退出时移除仅本次创建的应用符号链接，避免上传整套 Blender 应用。

该 artifact 也保留运行时安装、软件图形和 FFmpeg/ffprobe 实际版本日志。

以该次运行的 commit 和 `runtimes.json` 为准。不能用本机旧截图证明 Linux CI 通过。
依赖或图形准备失败时，渲染步骤不会冒称成功；日志仍可下载。


## 杯构造与尺寸边界的独立作业

run `38290709648` 的八分钟杯步骤仍超时。完整 ZIP 的 CRC 已验证，原杯报告最终65/65，但最后边界模型在18:37:14 UTC保存、报告18:37:16写入，步骤从18:28:13开始，实际约九分钟；报告来自超时后仍继续执行的子进程，不能写成CI成功。第一轮约五分钟、第二轮约九分钟说明同一批原生编译/独立重开的执行成本随runner变化。

现在既有Linux检查作业只运行`DEEPBLEND_CUP_GROUP=core`，尺寸边界在独立`linux-cup-parameter-smoke`作业运行`parameters`，各步骤限时八分钟。新作业沿用同一固定运行时、图形准备、来源链接和始终上传失败产物的规则；总限时十二分钟。原检查作业仍为三十分钟，未继续扩大单步限时。

不带分组选项仍运行全部65项，完整验收入口显式选择`all`，避免外部环境误选局部组。分组只是独立调度，几何/图像/历史保护断言保持；两组多一次环境激活检查，需实际报告核对其检查名称并集与默认整轮完全一致。新确切提交的四项CI还未验证，不能把本地分组选项当作Linux验收通过。


本机分组验证已完成：默认完整组65/65，构造38/38，尺寸28/28，名称并集恰好为原65项，只重复环境激活检查。实际耗时分别367576/180976/185240 ms，不能当作Linux耗时或受控提速。未知组在创建项目之前拒绝；故意将构造组选成参数组、将参数组选成构造组、移除完整入口的all覆盖，三项均使具体契约失败，恢复后通过。源产品175文件与已验收冻结字节相同，分组报告另标明自己的范围。当前新四作业CI仍未执行，不计稳定发布。


`harness-021-compatibility` 的矩阵分别安装 DSH 0.2.1-rc.1 和 0.2.2-rc.5 的独立锁，产物名分别为 `harness-021-<run>-<attempt>` 和 `harness-022-<run>-<attempt>`。两组都运行实际 Host、Agent 预览、渲染交付、预设选择、浏览器检查和工作台访问测试。0.2.2-rc.5 这组还运行格栅垫工作台的建模和可编辑交付测试，结果保存在 `current-trivet-workbench/`。访问报告保存在各自产物的 `modern-http-access/`。这些测试使用本地运行时。

macOS 托管安装的零配置发现由本机完整 `composition/activation.e2e.mjs` 验证；它依赖 `.tools/Blender.app`，不作为 Linux 托管安装的证据。新版 Linux job 使用真实已固定的 Blender 绝对路径，保持执行路径白名单。


## 中文字体下载与安装核验

0.23 候选的 run `40403858406` 有四项成功，杯尺寸作业先后两次在下载约 61 MB 的
`fonts-noto-cjk` 时触发五分钟外层命令超时，原生杯尺寸步骤均未启动。两次失败及各自 ZIP 保留，
不将本机杯尺寸通过或未运行的 CI 步骤计为成功。更早候选 run `40395315330` 的同类准备失败也保留。

完整索引更新仍要求 `--error-on=any`。已完整安装的字体保留原版本；否则从更新后的 APT 元数据取得
包名、版本、架构、文件名、大小和 SHA-256，向 Ubuntu 官方 `archive.ubuntu.com` HTTPS 下载。
连接限时 15 秒、单次总限时 120 秒，持续 30 秒低于 1024 字节/秒也退出；仅已列明的网络传输错误
允许转向官方 Azure 镜像一次。HTTP 错误、校验失败与包身份错误直接停止，失败的部分文件移除。

文件必须为普通文件，并通过大小、SHA-256 和 `dpkg-deb` 身份检查。先由 APT 安装其它图形依赖，
随后再次核对字体包字节，交给 `dpkg --install` 直接安装，避免 APT 按索引重新获取同版本字体；
安装后再次核对版本及 `fc-match` 实际得到的 `Noto Sans CJK SC`。每次下载与缓存恢复均重核字节，
不使用损坏缓存。四个 Linux 作业的缓存键同时绑定运行时 pin、字体下载器与图形准备器，
成功后可缓存已验证字体包。`font-preparation.json` 与既有日志一同始终上传，记录实际尝试、
缓存命中、元数据、字体族和失败；v2 还记录本地安装方法、包摘要与实际 dpkg 输出及其摘要。
该记录须与新确切提交的真实 CI 及原生报告一起核验。

APT 的连接/数据超时语义见 [Debian 官方手册](https://manpages.debian.org/unstable/apt/apt-transport-http.1.en.html)；
它与外层命令的总时限分别生效。此修复没有改变 Blender/Chrome 固定版本、测试范围或几何判据。


`41eedff7959eaf3ac16ef88570924b7db26801ae` 的连续 49 套和 run `40415524267` 五项 CI、
四份产物均已通过，合并 `01598c4c753e5b13833117a796b935365a9be74b` 与其全部 1,037 份
文件及模式相同。但随后主分支 run `40422738434` 的现代宿主作业暴露出安装层缺口：字体已从
官方 HTTPS 下载并校验，APT 仍从 Azure HTTP 源重新获取同版本字体，最终触发外层超时。
字体报告保持 `passed: false`，原生现代宿主步骤未启动，原始失败 ZIP 保留，不以此前成功覆盖。

修正后 APT 只准备其它依赖，字体使用重新校验的本地包经 dpkg 直接安装。系统已有完整字体时
继续保留原版本。dpkg 的失败不转交 APT、不重试，不延长现有时限。新确切来源的完整验收与
实际 Linux CI 仍须通过；本机模拟命令及故障注入只验证控制逻辑。
