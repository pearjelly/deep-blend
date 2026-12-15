# ADR：面向 DeepSeek-V4.1-Flash-1214 的 DeepBlend Studio 架构升级决策

- **状态**：已拍板定稿（Accepted）
- **决策日期**：2026-12-14
- **关联规划**：[V4.1-Flash 能力与示例升级方案](../plans/2026-12-14-v41-flash-upgrade-plan.md)
- **前置记录**：[历史架构决策账本](../architecture-decisions.md)

## 背景

DeepSeek-V4.1-Flash-1214 强化了并行工具调用、长程复杂任务与“参考图建模 → 渲染 → 海报成品”流水线，DeepSeek Harness（DSH）亦演进至 `0.3.0-rc2` 并引入 CUA（Computer Use Agent）。为确保 `pearjelly/deep-blend` 各并行 PR（并发底座、宿主兼容、场景重建、海报合成、标杆案例）在同一架构边界内落地，经主人拍板确立以下 4 项核心决策。

---

## 决策记录

### ADR-01：3D 渲染 → 海报合成采用内置 `sharp@0.35.5 + SVG` 零外依方案

- **决策**：在 `@deepblend/dsh-blender-host` 内直接复用已锁定的 `sharp@0.35.5` 与声明式 SVG 矢量排版模板（`PosterSpec`）完成海报栅格化与导出，不引入本地 Photoshop、Playwright 或无头 Chromium 作为必需依赖。
- **理由**：
  1. `sharp@0.35.5` 已在 `packages/deepblend/host/package.json` 中锁定并在 `deepblend/tools/render-brand.mjs` 验证过确定性 PNG 输出；
  2. 零额外重型二进制依赖，可在 Product 模式封闭沙箱及 CI 环境中毫秒级、可复现运行；
  3. 合成产物可绑定 `revision` 与 `sha256` 直接回传给视觉模型审阅或打入 `editable` ZIP。
- **后果**：复杂字体依赖系统/CI 预置的开源 CJK 字体（参见 `deepblend/tools/ci-fonts.mjs`）；图形特效受 SVG 滤镜边界约束。

### ADR-02：提升最低 DSH 兼容版本至 `0.3.0-rc2`，精简旧宿主锚点维护成本

- **决策**：将插件支持的最低 DSH 宿主版本提升至 `0.3.0-rc2`，逐步收口并精简 `0.1.5-rc.2` / `0.2.x` 等历史兼容锚点与冗余适配分支（该版本锚点迁移与 CI 矩阵调整由独立的 PR 2 完成）。
- **理由**：同时维护 `0.1.5-rc.2`、`0.2.1-rc.1`、`0.2.2-rc.5` 与 `0.3.0-rc2` 导致多套兼容锁、双轨提示词与 CI 时间膨胀；V4.1-Flash-1214 并行 `tool_calls`、图像审阅预算与现代能力均以 `0.3.0-rc2` 为基准。
- **后果**：历史旧宿主用户需升级 DSH 至 `0.3.0-rc2` 以上版本方可使用新版 DeepBlend Studio。

### ADR-03：室内家居场景同时固化为第 6 个内置配方与参考图自由重建标杆

- **决策**：既在 `deepblend/recipes/` 中新增第 6 个内置配方（室内客厅场景起点与联动参数），又同步建设 `deepblend/showcase/interior-poster/` 标杆案例展示“单张参考图自由重建 → 高清渲染 → 海报交付”的端到端工作流。
- **理由**：内置配方让普通创作者在工作台无需从零编写 `SceneSpec` 即可直接创建与微调室内场景；标杆案例则面向 V4.1-Flash-1214 验证“参考图解析 + 自由建模 + 海报合成”的无模板泛化能力。
- **后果**：后续 PR 3/4/5 需分别补齐多主体室内评审（`reviewMode: "scene"`）、并排参考对照与新配方校验包。

### ADR-04：保持 DeepBlend 纯声明式工具沙箱，CUA 仅作为 DSH 宿主层可选协同

- **决策**：`deepblend` 产品模式（`packages/deepblend/preset/presets/deepblend/agent.cordis.yml`）继续严格遵守 `SPEC §6.4` 白名单：仅暴露受控 `blender_*` 声明式工具，不引入任意 shell、任意文件写入或桌面 CUA 控制权；CUA 能力仅作为 DSH `0.3.0-rc2` 宿主层的可选协同手段（例如辅助打开本地交付目录或与外部软件交接）。
- **理由**：保障本地工程数据与工作区路径边界安全（`SceneSpec` 唯一事实来源、宿主写锁与不可变修订不被外部任意覆盖）。
- **后果**：`SKILL.md` 需清晰向模型声明该纯声明式工具边界与并行调用策略，引导模型在沙箱内高效完成“并发只读/预览 + 原子补丁写入”。
