# 海报匹配画幅构图样例（不改内置配方）

本目录记录在不改动内置配方（如 `deepblend.metal-lamp@2.3.0`、`deepblend.modular-speaker@2.2.0`）及其版本摘要的前提下，为 `16:9` 与 `3:4` 商业海报准备无裁切源帧与可读标题留白的标准步骤。

## 为什么需要匹配画幅

`metal-lamp@2.3.0` 与 `modular-speaker@2.2.0` 的原生 `hero` 相机与 `preview`/`final` 渲染配置均为 **`4:3`**。直接请求 `still-2560x1440`（`16:9`）时，Blender 沿水平传感器适配会裁掉垂直视角的 `25%`（上下各 `12.5%`），导致台灯弯臂/颈口与底座前缘/调光旋钮出框；若再将该 `16:9` 静帧以 `imageFit: "cover"` 居中裁成 `3:4` 竖版海报，还会再丢弃左右各 `28.9%`（合计 `57.8%`）。

## 推荐流程

1. 保持项目已保存的初始几何修订（如 `r0001` -> `r0002`）及原 `hero` 相机不变。
2. 在目标项目副本上切换为 `16:9` 画幅（`project.aspectRatio.set: "16:9"` 与 `render.profile.set`，或工作台「准备 16:9 宽屏画幅」按钮）。
3. 对除环境地面（`studio-floor`）外的全部可见主体调用 `blender_camera_fit`（`margin: 0.14`，创建新静态相机 `poster-fit-all`），由 Blender 实测验证所有评估顶点 `containedInFrame === true`，同时在左上角自然保留标题安全留白区。
4. 使用 `poster-fit-all` 渲染已核验的 `still-2560x1440` 静帧：
   - `16:9` 横版海报（`poster-16x9`）：`imageFit: "cover"`（同画幅零裁切）。
   - `3:4` 竖版海报（`poster-3x4`）：优先选用 `imageFit: "contain"`（零主体裁切，保留完整产品轮廓）；若必须使用 `cover`，合成器会返回 `POSTER_IMAGE_CROP_HIGH`（`57.8%` 裁切）提醒，并按标题局部亮度自动强化渐变遮罩以保证可读性。
5. 需要跨产品/入口复现时，可运行独立验收脚本 `deepblend/tests/e2e/poster-quality-retest.e2e.mjs`。

配置文件见 [framing-profile.json](./framing-profile.json)。
