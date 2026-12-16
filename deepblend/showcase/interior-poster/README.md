# Quiet Living · 暖光客厅参考图自由重建与原生海报成品案例

本案例完整串联 DeepSeek-V4.1-Flash-1214 升级方案的室内标杆工作流：以 1 张自产 MIT 原创室内灵感图（`layout` + `atmosphere`）出发，在不照搬原视角与配色的前提下，于 DeepBlend 纯声明式沙箱中构建 65 个实体的暖光客厅场景（启用 `reviewMode: "scene"`），在真实 Blender 5.2.1 LTS 中完成参考图并排对照渲染、3/4 白模结构检查与 2560×1440 Cycles AgX 主视觉渲染，并直接通过仓库内置的 `sharp@0.35.5 + SVG` 海报引擎（零外部字体或云服务依赖）合成 3:4 中文竖版与 16:9 英文横版成品海报，最后导出含预览图与海报的 `.zip` 并用 Blender 重新打开验真。

## 1. 阶段成果与实测指标

| 环节 | 产物文件 | 实测尺寸 / 指标 | 来源与校验 |
| --- | --- | --- | --- |
| **1. 参考灵感图** | [`reference-living-room.png`](../../docs/assets/showcase/interior-poster/reference-living-room.png) | `1280×960` PNG（48 samples Cycles AgX） | 原创 MIT 程序化室内概念渲染，清除 PNG 元数据 |
| **2. 并排对照检验** | [`reference-vs-render.png`](../../docs/assets/showcase/interior-poster/reference-vs-render.png) | `1656×746` PNG（含规则辅助线与修订摘要） | Host `renderPreview({ compareReferenceId, compareGuides: true })` |
| **3. 3/4 白模结构评审** | [`clay-3quarter.png`](../../docs/assets/showcase/interior-poster/clay-3quarter.png) | `1280×720` PNG（32 samples Clay） | Host `renderViews({ mode: "clay", cameraId: "sofa-nook" })` |
| **4. 高分 Cycles 终稿** | [`hero-2560x1440.png`](../../docs/assets/showcase/interior-poster/hero-2560x1440.png) | `2560×1440` PNG（128 samples Cycles AgX） | Host `startFinalRender({ deliveryKind: "still", cameraId: "hero" })` |
| **5. 透明阴影捕捉验证** | `r0003`（`filmTransparent: true` + `floor.is_shadow_catcher: true`） | `640×360`（Blender 回读确认 `isShadowCatcher: true`） | Host `applyScenePatch` + Blender CLI 回读验真 |
| **6. 3:4 中文竖版海报** | [`poster-vertical-3x4.png`](../../docs/assets/showcase/interior-poster/poster-vertical-3x4.png) | `1800×2400` PNG（`editorial-minimal`） | 原生 `sharp@0.35.5 + SVG`（`composePoster`） |
| **7. 16:9 英文横版海报** | [`poster-wide-16x9.png`](../../docs/assets/showcase/interior-poster/poster-wide-16x9.png) | `2560×1440` PNG（`architectural-split`） | 原生 `sharp@0.35.5 + SVG`（`composePoster`） |
| **8. 可编辑工程包重开** | `editable ZIP`（含 `revisions/r0002/scene.blend` 与海报） | `8,110,627` B ZIP · `15` 个文件 · Blender 打开确认 `73` 对象 / `4` 相机 / `16` 材质 | Host `createForAgent({ includePreview: true, includePosters: true })` + Blender CLI `--background` |

## 2. 视觉链路展示

| 灵感参考图 (`reference-living-room.png`) | 并排对照渲染 (`reference-vs-render.png`) |
| --- | --- |
| ![参考图](../../docs/assets/showcase/interior-poster/reference-living-room.png) | ![并排对照](../../docs/assets/showcase/interior-poster/reference-vs-render.png) |
| **3/4 白模检查 (`clay-3quarter.png`)** | **2560×1440 终稿 (`hero-2560x1440.png`)** |
| ![3/4 白模](../../docs/assets/showcase/interior-poster/clay-3quarter.png) | ![2560x1440 终稿](../../docs/assets/showcase/interior-poster/hero-2560x1440.png) |
| **3:4 竖版海报 (`poster-vertical-3x4.png`)** | **16:9 横版海报 (`poster-wide-16x9.png`)** |
| ![3:4 竖版海报](../../docs/assets/showcase/interior-poster/poster-vertical-3x4.png) | ![16:9 横版海报](../../docs/assets/showcase/interior-poster/poster-wide-16x9.png) |

## 3. 案例文档与完整复现命令

- 需求简报与设计目标：[BRIEF.md](BRIEF.md)
- 来源与原创 MIT 版权证明：[CREDITS.md](CREDITS.md)
- 声明式场景规范：[scene-spec.json](scene-spec.json)（65 个实体，基于内置第 6 配方 [`deepblend.interior-living`](../../recipes/interior-living/recipe.json) 扩展）
- 双海报规格定义：[poster-spec.json](poster-spec.json)
- 自然语言智能体提示词：[agent-prompt.zh.txt](agent-prompt.zh.txt) · [agent-prompt.en.txt](agent-prompt.en.txt)
- 实测摘要与资产清单：[manifest.json](manifest.json)

在本机配置好 Blender 5.2.1 与工作区依赖后，可用以下隔离命令完整端到端复跑全部 8 个环节（不会覆盖仓库已发布资源）：

```sh
DEEPBLEND_BLENDER_PATH=/path/to/Blender \
  node deepblend/showcase/interior-poster/replay-case.mjs
```

如需在修改场景或海报配置后重新生成并更新静态图与 `manifest.json`，传入 `--publish`：

```sh
DEEPBLEND_BLENDER_PATH=/path/to/Blender \
  node deepblend/showcase/interior-poster/replay-case.mjs --publish
```
