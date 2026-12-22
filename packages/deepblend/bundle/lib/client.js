/**
 * @deepblend/dsh-blender-ui — the Web Client half (SPEC §5.1, §14, §20 M6).
 *
 * This file is a **self-registering CJS factory**, which is what the browser's
 * client module system executes (`dsh-client-modules`): the shell loads the
 * bundle as a script, and the only thing the script does is hand a factory to
 * `window.__ModuleLoader__.load`. There is no top-level `import`, no bundler step
 * and no JSX — dependencies arrive through the factory's synchronous `require`,
 * and elements are built through one element vocabulary defined here.
 *
 * That is not a compromise: `docs/probe-m4-client-loop.log` measures this file's
 * own development loop — one line edited here is live in an already-open page in
 * about 600 ms, with no refresh, no restart and no build.
 *
 * ONE BUNDLE, TWO FACES (SPEC §20 M6 「独立全屏工作台」)
 * -----------------------------------------------------
 * The six tabs of the workbench are rendered by ONE implementation, and this file
 * is where it lives:
 *
 *   §C–§H  the React-free core: the element vocabulary, the display helpers, the
 *          framework-free store (state, polling, actions) and the six views, all
 *          of them pure functions returning a **descriptor tree** — plain
 *          `{ tag, props, children }` data, with no React in it anywhere.
 *   §I     two GENERIC bindings of that tree: `toReact` (for the console) and
 *          `toDom` (for the standalone page). Neither knows a single DeepBlend
 *          noun — no tab id, no route, no field name. That is the assertion
 *          `contract/workbench-page.test.mjs` makes, and it is the whole reason
 *          the standalone page is not a second implementation of the workbench.
 *   §K     the DSH console seats, which are React and stay React: the sidebar
 *          entry, the settings page, the tool cards and the session chip.
 *
 * The standalone page at `GET /deepblend/workbench` does NOT get a copy of any of
 * this. Its document (built by the Host half, `./index.js`) carries the ordinary
 * boot injections, and its ~10-line bootstrap calls
 * `window.__ModuleLoader__.create(...)` and imports **this same bundle** out of
 * `window.__DSH_BOOT__` — the very graph row the console loads. `mountStandalone`
 * (§J) is then the only thing that differs between the two faces.
 *
 * What it renders, and where (every seat below is one this package *adds to*; the
 * shipped console is never shadowed):
 *
 *   sidebar.panellist                      the Blender entry (id `deepblend`)
 *   main[key=deepblend]                    the workbench panel: 项目 / 场景树 /
 *                                          预览对比 / 任务 / QA / 版本
 *   settings.section                       the Blender settings page (the M0 card)
 *   tool.call.toolview[key=blender_*]      a card per DeepBlend tool
 *   conversation.session.header.utilities  a live job chip
 *
 * Authority (SPEC §14.3): this half reads and writes through the Host's HTTP
 * routes only. It keeps a mirror of Host state and its own UI selections, and it
 * can start nothing — there is no route that spawns a process.
 *
 * Owner: DeepBlend Studio — M4 (the workbench) / M6 (the standalone face)
 * Plane: Web Client (browser)
 */

window.__ModuleLoader__.load({
  // Must be the PACKAGE NAME: the client module graph addresses this bundle by
  // package identity, and the Host row mounts the same package. The standalone
  // page imports it by this id too, which is what makes "the same bundle" a fact
  // rather than a claim.
  id: '@deepblend/dsh-blender-bundle',
  factory: (require) => {
    var module = { exports: {} }
    var exports = module.exports

    // =========================================================================
    // §A  React, read lazily — and only by the console face
    // =========================================================================
    //
    // `react` is a platform SEED WORD: the console's boot supplies it
    // (`PLATFORM_MODULES` in the shell bundle), and the standalone page does not
    // — its `create({ staticModules: {} })` has no seed at all. Reading React at
    // factory time would therefore make this bundle unusable to the standalone
    // page, and reading it here would make the standalone page need React in
    // order to render a page that never calls a hook.
    //
    // So it is read on first use, which happens only inside the console seats in
    // §K. The core in §C–§J never touches it, and `workbench-page.test.mjs`
    // asserts that a factory with a `require` that throws on every specifier can
    // still build and render the whole standalone page.

    let reactModule = null
    /** The React namespace, or a loud failure naming who wanted it. @returns {any} */
    function react() {
      if (reactModule === null) reactModule = require('react')
      return reactModule
    }
    /** `createElement`, spelled as a function so the require stays lazy. */
    const h = (...args) => react().createElement(...args)

    // =========================================================================
    // #region strings — every user-facing word in this file
    //
    // WHY A TABLE. The harness localizes itself: `dsh-client-locale` ships two locales (`zh`, `en`)
    // and states its own fallback rule — "English is both the locale the UI opens in when the browser
    // names no registered language (and for non-browser runs), and the dictionary consulted after the
    // active locale misses a key ... because a browser naming no registered language is the reader
    // least likely to read Chinese" (`FALLBACK_LOCALE = "en"`). This workbench used to hard-code
    // Chinese in every one of these positions, so a reader the platform had deliberately routed to
    // English got a Chinese screen — the one outcome the platform's own rule exists to prevent.
    //
    // The active locale arrives on the page: the locale plugin sets `document.documentElement.lang`
    // (`snapshot.active === "zh" ? "zh-CN" : snapshot.active`), so this file reads the same signal the
    // rest of the shell does rather than inventing a preference of its own.
    //
    // The two sides carry the SAME key set — the harness's own invariant, asserted in
    // `contract/workbench-copy.test.mjs`, so a missing key cannot leave a hole in either direction.
    const STRINGS = {
    zh: {
      'workbench.appearance': '外观',
      'workbench.system': '跟随系统',
      'workbench.light': '浅色',
      'workbench.dark': '深色',
      'lighttable.start': '开始',
      'lighttable.brief': '需求',
      'lighttable.briefHint': '保存目标与参考，再查看结果。需要新的建模操作时，在 DSH 对话中继续描述。',
      'lighttable.historyTitle': '已保存的结果',
      'lighttable.overview': '场景信息',
      'recipes.about': '说明与许可',
      'assembly.saving': '正在保存并生成预览…',
      'lighttable.result': '看结果',
      'lighttable.adjust': '调整',
      'lighttable.deliver': '导出',
      'lighttable.new': '新作品',
      'lighttable.project': '当前作品',
      'lighttable.settings': '工作台设置',
      'lighttable.beginTitle': '从一个想法，开始一件作品',
      'lighttable.beginHint': '选择一个起点，看到结果后继续调整。也可以在 DSH 对话中描述需求，让 DeepBlend 工具完成建模。',
      'lighttable.goalHint': '记录这件作品的目标；自动建模请在 DSH 对话中描述需求。',
      'lighttable.recent': '最近结果',
      'lighttable.allVersions': '全部版本',
      'lighttable.noImage': '这个版本还没有预览',
      'lighttable.noImageHint': '保存的工程仍在。回到当前版本生成预览，或从版本页保存可编辑副本。',
      'lighttable.saved': '已保存 · {revision}',
      'lighttable.imageSource': '图片来源 · {revision}',
      'lighttable.sourceUnknown': '来源暂无法确认',
      'lighttable.history': '正在查看历史版本 {revision}；当前保存的是 {current}。',
      'lighttable.backCurrent': '回到当前版本',
      'lighttable.compareCurrent': '与当前版本比较',
      'lighttable.historyExport': '到版本页保存这份副本',
      'lighttable.details': '图片与来源详情',
      'lighttable.tools': '调整作品',
      'lighttable.toolsHint': '修改尺寸、外观与摄影，保存后查看真实结果。',
      'lighttable.previewTools': '查看与检查',
      'lighttable.previewHint': '生成新预览，或比较已保存的结果。',
      'lighttable.deliveryTitle': '交付作品',
      'lighttable.deliveryHint': '渲染影片，或保存一个可以继续编辑的版本。',
      'lighttable.editable': '保存可编辑副本',
      'lighttable.outline': '选择对象与查看场景',
      'lighttable.photography': '摄影与灯光',
      'lighttable.assets': '素材与参考',
      'lighttable.guide': '创作提示',
      'lighttable.projectList': '继续已有作品',
      'lighttable.loading': '正在打开你的工作台',
      'workbench.navigation': '工作台页面',
      'workbench.unsaved': '有未保存的修改',
      'projects.name': '作品名称',
      'projects.storage': '项目存储位置',
      'projects.startHint': '选择一个作品起点，调整参数，再创建自己的项目。',
      'guide.notes': '使用说明与当前进度',
      'scene.outline': '场景内容',
      'scene.inspector': '编辑与素材',

      'inspection.mismatch': '检查回执与请求的版本、相机或帧不一致，未标记为成功。',
      'inspection.cameraUnavailable': '{camera}（当前版本不可用）',
      "inspection.title": "固定视角检查",
      "inspection.help": "选择已有相机和帧号。检查图从此版本场景描述独立重建，单独保存；它不是原检查点截图，不替换成品预览，也不修改场景。",
      "inspection.camera": "检查相机",
      "inspection.frame": "检查帧",
      "inspection.mode": "显示方式",
      "inspection.samples": "采样数",
      "inspection.beauty": "材质检查图",
      "inspection.clay": "中性灰模",
      "inspection.render": "生成检查图",
      "inspection.rendering": "正在生成检查图…",
      "inspection.cancel": "取消检查渲染",
      "inspection.cancelled": "检查渲染已取消，已保存场景保持不变。",
      "inspection.invalid": "请选择存在的相机、范围内的整数帧和有效采样数。",
      "inspection.pending": "有未保存的修改。先保存或放弃草稿，再检查已保存场景。",
      "inspection.saved": "检查图已保存：{revision} · {camera} · 帧 {frame}。",
      "inspection.source": "本次来源：{revision}；帧范围 {start}–{end}。采样数受 Host 预算限制，以产物实测记录为准。",
      "inspection.gallery": "独立检查图",
      "inspection.revision": "查看版本",
      "inspection.none": "这个版本尚无独立检查图。",
      "inspection.limit": "灰模便于查看轮廓、比例和接缝；它不证明壁厚、封闭性或美术质量。灰模去掉透明、发光、纹理及表面凹凸，导入材质的位移也可能改变渲染外形，不能用它判断原材质效果。",
      "inspection.identity": "{revision} · {camera} · 帧 {frame}",
      "inspection.actual": "实测：{engine} · {width}×{height} · {samples} samples",
      "inspection.open": "打开原图",
      "inspection.history": "当前显示历史版本 {revision} 的检查图，当前项目为 {current}。",
      "guide.title": "创作引导",
      "guide.help": "按需要跳转。每一步打开对应操作；不会自动提交、渲染或判定质量通过。",
      "guide.goal": "目标与参考",
      "guide.route": "选择起点",
      "guide.parts": "部件与结构",
      "guide.form": "灰模与比例",
      "guide.detail": "边缘与细节",
      "guide.appearance": "材质与灯光",
      "guide.delivery": "检查与交付",
      "guide.goalHint": "说明用途、尺寸、材质和交付视角；保存参考图并核对主要评审对象。",
      "guide.routeHint": "配方适合改已有设计；素材库可放入自己的模型。基础项目仍需要补齐结构与细节。",
      "guide.partsHint": "逐个选择实际对象，检查装配与接触。导入部件和槽位以已编译库存为准。",
      "guide.formHint": "生成灰模检查轮廓与比例；发现问题后回到场景树修改对象。",
      "guide.detailHint": "选择已有特写相机和固定帧，检查倒角、接缝与重复细节。没有特写机位时，需先通过 Agent 或场景补丁添加。",
      "guide.appearanceHint": "编辑局部材质或绑定图片、环境图；再查看反射、透明度与接触阴影。灯光编辑可通过 Agent 或高级补丁完成。",
      "guide.deliveryHint": "先在预览与 QA 核对目标和运动覆盖，再选择已保存版本交付。检查图存在不代表作品质量通过。",
      "guide.evidence": "当前 {revision}：{parts} 个对象，{references} 张参考，{images} 张独立检查图。",
      "guide.noProject": "先创建项目。配方示例来自真实渲染；调整后仍需检查你自己的结果。",

      "assets.bundleTitle": "导入模型资源包",
      "assets.bundleFiles": "选择同目录文件",
      "assets.bundleDirectory": "选择完整目录",
      "assets.bundleHelp": "多选文件只保留文件名，适合同目录依赖。跨目录引用请选包含模型与全部资源的共同父目录；目录内相对路径保持不变。",
      "assets.bundleLimits": "最多 {files} 个文件，合计 {bytes}；完成的依赖包连同锁文件也需在此上限内。",
      "assets.bundleEntry": "模型入口文件",
      "assets.bundleChooseEntry": "请选择一个 glTF、GLB 或 OBJ",
      "assets.bundleSelection": "已选择 {files} 个文件，合计 {bytes}。",
      "assets.bundleStart": "上传并保存到素材库",
      "assets.bundleInvalid": "所选路径、数量或总大小无效；请按限制重新选择完整资源。",
      "assets.bundleDirectoryMissing": "浏览器未提供目录相对路径。请使用支持目录选择的浏览器，或多选同目录文件。",
      "assets.bundleProgress": "Host 已接收 {received} / {total}；当前文件 {path}。",
      "assets.bundleCompleting": "正在核验依赖并保存到素材库…",
      "assets.bundleSaved": "已保存到素材库，场景版本没有改变。请检查并预览后再应用。",
      "assets.bundleUnused": "{count} 个未被模型引用的文件没有入库。",
      "assets.bundleDependency": "无法解析依赖时，请选择包含模型和全部资源的共同父目录。文件不会被改名或自动改写引用。",
      "assets.bundleCleanup": "无法确认清理结果；请恢复连接后重试取消。运行中的 Host 会在会话到期后清理未完成文件。",
      "assets.bundleUnavailable": "当前服务已无法继续这次上传。可以重新选择文件上传；若提示另一个上传仍在运行，请先处理该上传。",
      "assets.bundleSummary": "资源包：{files} 个文件，共 {bytes}",
      "assets.title": "素材库",
      "assets.open": "打开素材库",
      "assets.refresh": "刷新素材库",
      "assets.help": "上传只保存素材。检查预览后，选择用途并保存新版本。",
      "assets.limits": "文件上限 {bytes}；图片 {pixels} 像素、单边 {edge} 像素；预览 {width} × {height}。",
      "assets.upload": "上传本地素材",
      "assets.license": "来源许可（可选，按原文填写）",
      "assets.noLicense": "未提供许可信息",
      "assets.staged": "已暂存，未入本版本",
      "assets.declared": "本版本已声明",
      "assets.inspect": "检查并预览",
      "assets.choose": "用于当前场景",
      "assets.cancel": "取消上传 / 检查",
      "assets.working": "正在{action}…",
      "assets.uploading": "上传素材",
      "assets.inspecting": "检查素材",
      "assets.cancelled": "已取消，场景版本没有改变。",
      "assets.invalidFile": "请选择 Host 文件上限内的 GLB、PNG、JPEG、HDR 或 EXR。",
      "assets.needLibrary": "请先打开素材库以读取实际上传限制。",
      "assets.needPreview": "请先检查并预览此素材。",
      "assets.invalid": "素材操作无效：{field}",
      "assets.conflict": "场景已有更新。素材草稿已保留，请放弃草稿后重新选择用途。",
      "assets.apply": "保存到场景并预览",
      "assets.reset": "放弃素材草稿",
      "assets.saved": "素材已应用到 {revision}。",
      "assets.model": "放入场景（保留原材质）",
      'assets.hideExisting': '导入时隐藏现有对象（可选）',
      'assets.hideNone': '不隐藏任何对象',
      'assets.hideHelp': '新模型可能与现有对象重叠。只隐藏你明确选择的对象；原版本保留，可用于移开默认立方体。',
      'assets.makeSubject': '将新模型设为创作主体',
      'assets.hideSubjectError': '要隐藏当前明确指定的主体，请先勾选将新模型设为创作主体。',
      "assets.image": "绑定图片材质",
      "assets.environment": "用作环境照明",
      "assets.dimensions": "首帧导入包围尺寸（场景米）",
      "assets.unitsObj": "OBJ 不记录物理单位。请与实物尺寸核对；缩放倍数 = 实际尺寸 ÷ 上面的对应尺寸。",
      "assets.unitsGltf": "glTF 约定以米为单位；请核对模型与实物尺寸。缩放倍数 = 实际尺寸 ÷ 上面的对应尺寸。",
      "assets.scaledDimensions": "缩放后首帧包围尺寸（米，未计本次旋转）",
      "assets.toneMapped": "这是环境照明效果示例，经过色调映射；应用使用原始 HDR / EXR 数据。",
      "assets.modelHelp": "位置为素材原点，缩放相对原素材。保留原材质、层级与源对象，不改相机。",
      "assets.entityId": "新对象标识",
      "assets.scale": "统一缩放倍数",
      "assets.target": "应用对象",
      "assets.channel": "图片通道",
      "assets.channel.baseColor": "颜色",
      "assets.channel.roughness": "粗糙度",
      "assets.channel.metallic": "金属度",
      "assets.channel.normal": "法线（OpenGL）",
      "assets.channel.alpha": "透明度",
      "assets.channel.emissionColor": "发光颜色",
      "assets.uv": "UV 名称（空值使用活动 UV）",
      "assets.tile": "UV 平铺",
      "assets.offset": "UV 偏移",
      "assets.scalarChannel": "读取图片通道",
      "assets.normalStrength": "法线强度",
      "assets.newMaterial": "创建新的基础材质并覆盖所选范围",
      "assets.nativeHelp": "原生节点没有可编辑的公共定义；需明确创建新材质覆盖所选范围。",
      "assets.replaceTexture": "用图片替换此材质的程序化纹理",
      "assets.applyToTimberPartner": "也将此贴图和 UV 设置应用到 {name}",
      "assets.replaceTimberTexture": "确认替换所选木条现有的程序化纹理",
      "assets.saveTimberPair": "保存两组木条并预览",
      "assets.rebuildTimberUvs": "同时重建两组 UV",
      "assets.rebuildTimberUvsHelp": "使用同一 UV 层的其他贴图也会按新坐标渲染。",
      "assets.rebuildDefaultUv": "重建时请选择 UVMap，或留空使用默认 UV 层。",
      "assets.rebuildUvUnavailable": "当前宿主无法重建 UV。取消勾选后即可保存贴图。",
      "assets.timberPairUnavailable": "请选择一组具有可编辑材质的已保存半搭接木条，再选择要一起应用的木条。",
      "assets.localAnimated": "来源材质含动画，局部复制会丢失动画。请选择共享修改或明确创建新材质。",
      "assets.animatedChannel": "该通道由动画驱动，不能在此覆盖。",
      "assets.imageHelp": "保留其他通道；缺少 UV 时保存会明确失败。共享修改影响该材质所有使用者。",
      "assets.environmentHelp": "环境图改变照明、反射与背景；保留其他世界设置和相机。",
      "assets.strength": "环境强度",
      "assets.rotation": "环境旋转（度）",
      "assets.inspectionWarnings": "素材检查提示",
      "assets.material": "当前公共材质",
      "assets.partDefault": "部件默认材质（已有槽覆盖优先）",
      "assets.busyDraft": "请先完成当前素材操作或放弃草稿。",
      "assets.inspected": "已检查",
      "assets.pending": "尚未检查",
      "assets.emissionHelp": "发光图使用现有强度；强度为零时不会发光。",
      'brief.title': "制作目标与参考图片",
      'brief.goal': "本版本制作目标",
      'brief.upload': "上传 PNG / JPEG",
      'brief.uploadHelp': "最多 4 张，每张不超过 8 MiB。上传只保存素材；点击保存目标才写入新版本。",
      'brief.save': "保存目标与参考",
      'brief.reset': "放弃草稿，重新载入",
      'brief.saved': "已保存到 {revision}；没有启动渲染。",
      'brief.saving': "正在保存版本…",
      'brief.uploading': "正在上传图片…",
      'brief.conflict': "场景已有更新。目标草稿已保留，请重新载入后再保存。",
      'brief.pending': "有未保存的编辑；评审仅使用已保存版本。",
      'brief.clean': "目标、主要评审对象与参考已保存。",
      'brief.subject': "主要评审对象",
      'brief.subjectAuto': "自动选择",
      'brief.subjectEnvironment': "{id}（环境对象）",
      'brief.subjectUnavailableOption': "{id}（当前不可用）",
      'brief.subjectHelp': "选择影响构图、曝光和遮挡测量；不会改变相机。点击保存后生效。",
      'brief.subjectSaved': "已保存版本的解析对象",
      'brief.subjectUnknown': "尚无可用对象",
      'brief.subjectUnavailable': "当前选择不可用于评审：{reason}",
      'brief.subjectShortcut': "设为主要评审对象",
      'brief.subjectShortcutHint': "已加入本项目目标草稿；请在项目页保存。",
      'brief.subjectMode': "选择方式",
      'brief.subjectExplicit': "明确指定",
      'brief.subjectFixed': "本次固定对象",
      'brief.subjectReason': "选择依据",
      'brief.subjectLegacy': "旧记录只保存对象 ID，选择来源未知。",
      'brief.label': "图片说明",
      'brief.notes': "观察重点（可选）",
      'brief.purposes': "用于判断",
      'brief.remove': "移除参考",
      'brief.invalid': "目标或参考无效：说明不能为空，每张至少选择一个用途。",
      'brief.invalidFile': "请选择不超过 8 MiB 的 PNG 或 JPEG 图片。",
      'brief.limit': "每个版本最多保存 4 张参考图片。",
      'brief.duplicate': "这张图片已在当前参考列表中。",
      'brief.review': "评审已保存版本",
      'brief.autofix': "按参考自动修正",
      'brief.reviewCost': "点击后会渲染 640 × 480 / 16 采样预览并调用视觉模型；自动修正可能创建或回退版本。",
      'reviewView.title': '评审画面',
      'reviewView.selected': '指定保存机位',
      'reviewView.standard': '标准检查视图组',
      'reviewView.help': '按保存的项目画幅生成最大边不超过 640 像素、最多 16 采样的检查图，并调用模型。请核对机位和帧；这不是对正式图片或完整影片的验收。',
      'reviewView.standardHelp': '标准视图组按角色选择机位，不会自动匹配交付图片。',
      'reviewView.fromImages': '使用最近最多 4 张已完成图片的机位',
      'reviewView.add': '增加机位',
      'reviewView.remove': '移除机位',
      'reviewView.invalid': '请选择当前版本中 1–4 组不同的机位和帧，帧须位于工程范围内；来源未就绪时请刷新。',
      'reviewView.stale': '机位选择来自旧版本，请重置为当前保存版本后再评审。',
      'reviewView.reset': '重置为当前版本',
      'reviewView.noAutofix': '指定机位评审仅提供反馈。自动修正使用标准检查视图组。',
      'reviewView.scope': '实际检查画面 · {revision}',
      'reviewView.scopeItem': '{camera} · 第 {frame} 帧 · {resolution} · {samples} 采样',
      'reviewView.mismatch': '评审返回的画面来源与本次选择不一致，请刷新后重新核对。',
      'brief.iterations': "最多修正轮数",
      'brief.reviewing': "正在渲染并评审…",
      'brief.fixing': "正在进行有限轮次修正…",
      'brief.reviewDone': "评审完成：{revision}。美术判断请查看 QA。",
      'brief.fixDone': "修正结束：{revision} · {reason}。这不代表已通过参考验收。",
      'brief.actualReferences': "本次评审核验的参考 ID",
      'brief.referenceUnknown': "没有已记录的参考使用证据。",
      'brief.referenceStatus': "参考证据状态",
      "photo.title": "摄影：相机与灯光",
      'fit.title': '完整取景',
      'fit.help': '保留原相机和动画，另存当前帧的静态机位，让选中部件完整入镜。',
      'fit.camera': '沿用取景方向',
      'fit.frame': '取景帧',
      'fit.parts': '选择部件与留白',
      'fit.scope': '已选 {count} 个部件 · 来源 {revision}',
      'fit.wholeLamp': '选择整盏灯',
      'fit.margin': '画面边缘留白（%）',
      'fit.save': '保存完整取景',
      'fit.saving': '正在测量、保存并预览…',
      'fit.retry': '重试同一次保存',
      'fit.reset': '重新读取当前版本',
      'fit.cancel': '取消保存',
      'fit.saved': '已保存完整取景：{revision} · 第 {frame} 帧 · {count} 个部件。请查看预览。',
      'fit.savedOtherPreview': '已保存完整取景：{revision}。当前显示的不是该版本预览，请核对图片来源；如果未更新，请点击刷新。',
      'fit.unconfirmed': '保存结果尚未确认。重试会沿用同一请求和机位；刷新页面后仍可继续。',
      'fit.stale': '当前版本已变化。重新读取当前版本后再保存。',
      'fit.failed': '未能保存完整取景。查看详情后调整部件、相机或留白，再试一次。',
      'fit.invalid': '请选择 1–64 个部件、有效相机、整数帧和 0–25% 的留白。',
      'fit.unsaved': '请先保存或放弃其他修改，再保存完整取景。',
      'fit.storage': '浏览器无法保存重试信息，尚未发送请求。允许本站存储后，重新读取当前版本再试。',
      'fit.upgrade': '更新 Host 后可保存完整取景。',
      'fit.limit': '核验所选帧及当前预览画幅的完整几何边界。遮挡与美术效果请看预览；更换交付画幅后需重新检查。',
      'fit.details': '保存详情',
      "photo.help": "修改作为本项目当前修订的草稿保存。点击“保存并预览”先保存整个修订，再渲染选定相机和帧的材质检查图。",
      "photo.camera": "编辑与检查相机",
      "photo.light": "编辑灯光",
      "photo.lens": "焦距（mm）",
      "photo.position": "位置（m）",
      "photo.rotation": "旋转（°）",
      "photo.aim": "朝向方式",
      "photo.free": "自由旋转",
      "photo.entity": "对象原点",
      "photo.point": "指定点",
      "photo.target": "瞄准对象原点",
      "photo.targetPoint": "指定点（m）",
      "photo.aimHelp": "瞄准对象的根原点或指定坐标；此设置在场景构造时定向。动画驱动的通道保持锁定。",
      "photo.aimLocked": "此相机的旋转由动画驱动，瞄准设置已锁定。",
      "photo.rotationLocked": "朝向由目标计算，旋转输入已锁定。",
      "photo.power": "功率（W）",
      "photo.sunEnergy": "太阳强度（W/m²）",
      "photo.color": "颜色 RGB（0–1）",
      "photo.areaSize": "方形灯边长（m）",
      "photo.softSize": "柔光半径（m）",
      "photo.addLight": "新增面积补光灯",
      "photo.newLight": "新面积灯（待保存）",
      "photo.save": "保存并预览",
      "photo.saving": "正在保存修订…",
      "photo.previewing": "修订已保存，正在渲染检查图…",
      "photo.saved": "已保存 {revision}。",
      "photo.failed": "修订 {revision} 已保存；检查图片未完成。{message}",
      "photo.ready": "检查图：{revision} · {camera} · 第 {frame} 帧",
      "photo.retry": "重试已保存修订的预览",
      "photo.restore": "恢复摄影编辑前的场景",
      "photo.restoreHelp": "恢复整个场景；仅当当前修订仍是 {revision} 时可用。",
      "photo.reset": "放弃草稿，读取当前修订",
      "photo.conflict": "草稿基于 {before}，当前为 {current}。草稿已保留，请放弃草稿后重新编辑。",
      "photo.invalid": "输入无效：{fields}",
      "photo.base": "草稿来源：{revision}",
      "photo.changes": "此修订修改了 {fields}。",
      "photo.cameraChanges": "相机",
      "photo.lightChanges": "灯光",
      "photo.restoreFailed": "恢复失败，已保留摄影记录：{message}",
      "photo.reuseUnavailable": "无法读取完整摄影设置，请重新选择来源。",
      "photo.reuseTitle": "复用已保存作品的摄影设置",
      "photo.reuseMode": "复用方式",
      "photo.reuseAbsolute": "原坐标",
      "photo.reuseBounds": "按产品边界适配",
      "photo.boundsHelp": "根据两边所选静态部件的实际边界缩放摄影位置。非太阳灯尺寸乘比例、功率乘比例平方；目标传感器、画幅与光圈保留，对焦距离重新计算。套用后查看预览，必要时另存完整取景；不保证相同曝光或构图。",
      "photo.boundsAll": "选择非环境可见部件",
      "photo.boundsClear": "清空选择",
      "photo.boundsUnavailable": "当前 Host 不支持边界适配，未改动草稿。可更新插件，或明确改用原坐标。",
      "photo.boundsPick": "两边都应选完整产品，排除环境与支承。未选部件不参与比例计算；动态、隐藏或无法可靠测量的几何会拒绝。",
      "photo.boundsSource": "来源产品部件（{count}）",
      "photo.boundsDestination": "目标产品部件（{count}）",
      "photo.boundsFrame": "来源检查帧",
      "photo.boundsPlanning": "正在读取两个保存工程的实际边界…",
      "photo.boundsCancel": "取消适配",
      "photo.boundsApplied": "已按 {scale} 倍套用到草稿：来源 {sourceCount} 件，目标 {destinationCount} 件，来源第 {frame} 帧。相机只取该帧，不复制动画。",
      "photo.boundsInvalid": "请选择有效检查帧，以及来源和目标的完整产品部件。",
      "photo.boundsMismatch": "适配结果与本次保存来源不一致，未改动摄影草稿。",
      "photo.boundsChanged": "适配期间选择或草稿已变化，已保留当前输入；请重新适配。",
      "photo.reuseHelp": "原坐标以米复用，不自动缩放或取景。替换本作品全部灯光和所选相机的可编辑设置；模型、材质、世界、动画、其他相机与交付设置保留。套用后检查构图，再明确保存。",
      "photo.reuseProject": "来源作品",
      "photo.reuseRevision": "来源保存版本",
      "photo.reuseCamera": "来源相机",
      "photo.reuseTarget": "瞄准目标作品中的对象",
      "photo.reuseReading": "正在读取已保存摄影设置…",
      "photo.reuseSource": "来源：{project} · {revision} · {digest} · {count} 盏灯",
      "photo.reuseReplace": "替换当前未提交的摄影草稿（其他编辑保留）",
      "photo.reuseStale": "目标草稿来源已变化，请重新读取摄影设置。",
      "photo.reuseApplied": "已套用到草稿，尚未保存。请检查构图与灯光。",
      "photo.reuseSame": "当前摄影设置已与来源一致，无需再次保存。",
      "photo.reuseReload": "重新读取来源",
      "photo.reuseApply": "套用到摄影草稿",
      "photo.reuseUpgrade": "更新插件并重启 DSH 后即可复用摄影设置。",
      "photo.reuseNote": "摄影设置从 {project} · {revision} · {digest} · 相机 {camera} 开始复用；目标对象 {target}。保存前可继续调整草稿。",
      "photo.reuseTargetRequired": "请选择目标作品中的瞄准对象。",
      'editor.title': '编辑对象',
      'editor.unknownSettings': '这张预览缺少实测渲染设置，无法比较编辑差异。',
      'editor.missingBaseline': '没有同相机、同帧和同渲染设置的编辑前预览，暂时无法比较差异。',
      'editor.choose': '选择一个对象，调整后应用并查看真实预览。',
      'assembly.title': '调整整套模型',
      'assembly.help': '尺寸会联动配方中的部件，保留独立修改的材质、倒角和摄影设置。保存后生成新版本和预览。',
      'assembly.save': '保存整套尺寸并预览',
      'assembly.retry': '重试同一次保存',
      'assembly.conflict': '部分受控几何已被单独修改，请先恢复对应部件；整套尺寸尚未保存。',
      'assembly.stale': '当前作品已有新版本。草稿已保留，请重新载入后再修改。',
      'assembly.otherDraft': '请先保存或放弃其他未提交的编辑。',
      'assembly.photoKept': '已保留自定义摄影，请确认新尺寸下的构图。',
      'placement.title': '摆放整盏灯',
      'placement.help': '一起移动包含电线的 {count} 个部件：先转向、再按世界坐标位移，最后竖直落到所选表面。',
      'placement.support': '放到哪个表面',
      'placement.chooseSupport': '选择支承对象',
      'placement.x': '世界 X 位移（mm）',
      'placement.y': '世界 Y 位移（mm）',
      'placement.z': '落下前的上下位移 Z（mm）',
      'placement.yaw': '转向变化（°）',
      'placement.clearance': '竖直间隙（mm）',
      'placement.more': '旋转中心与检查帧',
      'placement.pivot': '旋转中心：世界 {axis}（mm）',
      'placement.frame': '测量与预览帧',
      'placement.pivotHelp': '默认绕当前底座中心转向。转向后再位移；最终高度由实际支承面决定，整灯保持直立。',
      'placement.photo': '摄影设置保留。大幅移动后，请检查构图；需要时在摄影设置中调整。',
      'placement.save': '摆放整灯并预览',
      'placement.saving': '正在摆放并生成预览…',
      'placement.cancel': '停止并核对结果',
      'placement.retry': '重试同一次放置',
      'placement.invalid': '请输入范围内的数值。',
      'placement.unconfirmed': '这次放置的结果尚未确认。正在读取保存状态；重试会沿用同一次请求。',
      'placement.conflict': '整灯部件已被单独修改，暂时不能整体摆放。请先恢复对应部件。',
      'placement.saved': '整灯 {count} 个部件已保存为 {revision}。请检查新位置下的构图。',
      'placement.failed': '整灯尚未完成放置。请检查支承对象与部件状态后重试。',
      'editor.position': '位置（mm）',
      'editor.rotation': '旋转（°）',
      'editor.geometry': '形状与轮廓',
      'editor.localDimensions': '这里是对象局部尺寸；已有缩放 {scale} 保留，最终尺寸还会受缩放影响。',
      'editor.roundedRequired': '圆角盒保留固有倒角，可调整宽度与分段。',
      'editor.operations': '有序几何操作',
      'editor.material': '表面材质',
      'editor.apply': '应用并预览',
      'editor.reset': '放弃草稿，重新载入',
      'editor.restore': '恢复编辑前整个场景',
      'editor.conflict': '场景已更新。草稿保留，请重新载入后编辑。',
      'editor.pending': '尚未应用；输入不会自动启动渲染。',
      'editor.clean': '尚无修改',
      'geometry.title': '保存模型的实际尺寸',
      'geometry.measure': '检查此部件',
      'geometry.busy': '正在检查…',
      'geometry.cancel': '取消尺寸检查',
      'geometry.cancelled': '尺寸检查已取消，已保存模型保持不变。',
      'geometry.frame': '检查帧',
      'geometry.source': '保存版本 {revision} · 第 {frame} 帧',
      'geometry.help': '各世界方向的包围尺寸，包含旋转、把手和突出部分；不是壁厚、装配间隙或质量评审。',
      'geometry.draft': '检查已保存模型；尚未应用的草稿不在结果中。',
      'geometry.stale': '保存版本或检查帧已变化，请重新检查。',
      'geometry.invalid': '返回结果与所选部件、版本或帧不一致，未采用尺寸。',
      'geometry.unavailable': '此部件不可测：{reason}',
      'geometry.viewport-disabled': '视口中未启用',
      'geometry.not-mesh': '不是单个网格部件',
      'geometry.empty-or-invalid-geometry': '没有有效网格',
      'geometry.mesh': '网格：{vertices} 个顶点 · {faces} 个面',
      'editor.animated': '动画控制的通道已禁用。',
      'editor.invalid': '{field} 的值无效。',
      'editor.size': '尺寸（mm）',
      'editor.boxWidth': '宽（mm）',
      'editor.boxDepth': '深（mm）',
      'editor.boxHeight': '高（mm）',
      'editor.radius': '半径（mm）',
      'editor.handledCup': '带把手杯体',
      'editor.mesh': '自定义曲面',
      'editor.meshCounts': '控制网格：{vertices} 个顶点，{faces} 个面',
      'editor.smoothSurface': '平滑表面',
      'editor.uv.title': '纹理坐标',
      'editor.uv.saved': '当前使用已保存的逐面 UV。',
      'editor.uv.automatic': '当前使用默认平面 UV；部分朝向可能出现纹理拉伸。',
      'editor.uv.project': '保存时逐面重建 UV',
      'editor.uv.help': '适合木纹等重复纹理。保存会替换当前 UV；各面可重叠，不用于烘焙贴图，也不保证跨面无缝。',
      'editor.uv.direction': '纹理方向',
      'editor.uv.scale': '纹理重复',
      'editor.uv.scaleInvalid': '请输入 0.0001 到 10000 之间的重复次数。',
      'editor.uv.scaleHelp': '最长局部网格边界跨度内的重复次数。',
      'editor.uv.includePartner': '也重建 {name} 的 UV',
      'editor.uv.previewCamera': '预览机位',
      'editor.uv.preview': '预览纹理',
      'editor.uv.previewBusy': '正在渲染纹理…',
      'editor.uv.previewCaption': '草稿预览 · {camera} · 第 {frame} 帧',
      'editor.uv.previewImage': '两组木条的纹理草稿预览',
      'editor.uv.previewError': '纹理预览失败。{message}',
      'editor.halfLap.title': '半搭接',
      'editor.halfLap.partner': '搭接对象',
      'editor.halfLap.none': '无搭接',
      'editor.halfLap.role': '当前木条组',
      'editor.halfLap.lower': '保留下半部',
      'editor.halfLap.upper': '保留上半部',
      'editor.halfLap.edgeWidth': '边缘倒角（mm）',
      'editor.halfLap.edgeHelp': '0 保持锐边。部分宽度可能不适合此接头；若预览失败，请减小宽度后重新预览。',
      'editor.halfLap.edgeInvalid': '请输入 0 到 5 mm 的倒角宽度。',
      'editor.halfLap.help': '两组木条须正交，顶面和底面分别等高。',
      'editor.halfLap.invalid': '半搭接需要静态长方体网格。请移除不支持的修饰器，或将搭接对象设为「无搭接」。',
      'editor.halfLap.inspect': '预览槽口',
      'editor.halfLap.inspecting': '正在渲染槽口…',
      'editor.halfLap.inspectError': '槽口预览失败。{message}',
      'editor.halfLap.partial': '分开查看同一处端部搭接的两侧。搭接草稿尚未保存。',
      'editor.halfLap.full': '分开查看同一处搭接的两侧。搭接草稿尚未保存。',
      'editor.halfLap.count': '{count} 处交叉，其中 {partial} 处未跨满木条宽度',
      'editor.halfLap.lowerPart': '下半部 · {name}',
      'editor.halfLap.upperPart': '上半部 · {name}',
      'editor.halfLap.lowerFace': '从上面查看下半部木条的槽口',
      'editor.halfLap.upperFace': '从下面查看上半部木条的槽口',
      'editor.subdivision': '曲面细分',
      'editor.surfaceScatter': '封闭表面布置',
      'editor.scatterTargets': '依附物体（逗号分隔）',
      'editor.scatterAnchors': '连接顶点序号（逗号分隔）',
      'editor.scatterSeed': '随机种子',
      'editor.scatterDepth': '嵌入深度（毫米）',
      'editor.scatterScaleMin': '最小尺寸倍数',
      'editor.scatterScaleMax': '最大尺寸倍数',
      'editor.scatterUp': '朝上倾向',
      'editor.scatterHelp': '仅限静态封闭网格；连接顶点采用前序操作完成后的序号。重新构建时计算依附，不保证整体无穿插。',
      'editor.subdivisionLevels': '细分级别',
      'editor.subdivisionScheme': '细分方式',
      'editor.roundSurface': '圆滑曲面',
      'editor.keepShape': '保留原形',
      'editor.keepCorners': '保留边角',
      'editor.wallThickness': '杯壁厚度（mm）',
      'editor.baseThickness': '杯底厚度（mm）',
      'editor.footRound': '底部圆角（mm）',
      'editor.handleRadius': '把手截面半径（mm）',
      'editor.handleLower': '下连接高度（mm）',
      'editor.handleUpper': '上连接高度（mm）',
      'editor.rootRadius': '连接根部半径（mm）',
      'editor.rootLength': '连接过渡长度（mm）',
      'editor.rootTension': '连接曲面展开程度（1–2.5）',
      'editor.sectionSegments': '杯口与把手截面分段',
      'editor.handleSegments': '把手弧线分段',
      'editor.rootSegments': '连接过渡分段',
      'editor.wallRows': '杯壁纵向分段',
      'editor.cupAdvanced': '连接细节与网格分段',
      'editor.cupHelp': '杯壁、把手和连接处共同决定可用尺寸；应用时会检查实际网格。高级参数中的连接曲面展开程度：1 保留原形，较大值展开过渡，最大 2.5。尺寸超出支持范围时会保留当前版本。',
      'editor.depth': '高度（mm）',
      'editor.majorRadius': '主半径（mm）',
      'editor.minorRadius': '截面半径（mm）',
      'editor.segments': '周向分段',
      'editor.ringCount': '环分段',
      'editor.curveResolution': '曲线分段',
      'editor.bevelResolution': '截面分段',
      'editor.bevel': '倒角',
      'editor.width': '倒角宽度（mm）',
      'editor.bevelSegments': '倒角分段',
      'editor.miterInner': '内角处理',
      'editor.miterArc': '圆弧',
      'editor.miterSharp': '尖角',
      'editor.miterHelp': '尖角常适合曲面上的开孔边缘。它控制倒角内角的交会方式，不是通用的光滑融合。',
      'editor.profile': '截面点：半径 / 高度（mm）',
      'editor.path': '路径点：X / Y / Z（mm）',
      'editor.closed': '连接首尾',
      'editor.cap': '封闭端面',
      'editor.interpolation': '路径连接',
      'editor.poly': '直线',
      'editor.bezier': '平滑曲线',
      'editor.addPoint': '添加点',
      'editor.remove': '删除',
      'editor.up': '上移',
      'editor.down': '下移',
      'editor.add': '添加 {name}',
      'editor.solidify': '加厚',
      'editor.array': '阵列',
      'editor.mirror': '镜像',
      'editor.boolean': '布尔运算',
      'editor.thickness': '厚度（mm）',
      'editor.offset': '厚度偏移（−1 到 1）',
      'editor.spacing': '每份偏移（mm）',
      'editor.count': '数量',
      'editor.axis': '镜像轴',
      'editor.merge': '合并镜像接缝',
      'editor.angle': '倒角角度阈值（°）',
      'editor.operand': '运算对象',
      'editor.union': '合并',
      'editor.difference': '挖空',
      'editor.intersect': '保留交集',
      'editor.local': '仅当前目标（复制材质）',
      'editor.shared': '同步修改共享材质',
      'editor.affected': '共享修改影响：{targets}',
      'editor.color': '基础色',
      'editor.roughness': '粗糙度',
      'editor.texture.surface': "表面纹理",
      'editor.texture.pattern': "纹理图案",
      'editor.texture.noTexture': "无纹理",
      'editor.texture.noise': "细颗粒",
      'editor.texture.wave': "条纹",
      'editor.texture.voronoi': "蜂窝颗粒",
      'editor.texture.coordinates': "表面方向",
      'editor.texture.objectCoordinates': "沿物体空间",
      'editor.texture.uvCoordinates': "沿曲面 UV 布局",
      'editor.texture.uvMap': "UV 层名称（留空用渲染层）",
      'editor.texture.density': "纹理密度",
      'editor.texture.stretch': "方向密度倍率",
      'editor.texture.detail': "细节层次",
      'editor.texture.distortion': "纹理扰动",
      'editor.texture.bump': "凹凸强度",
      'editor.texture.roughnessVariation': "粗糙度变化",
      'editor.texture.colorVariation': "颜色变化",
      'editor.texture.textureHelp': "密度越大，纹理越细。方向倍率决定延伸方向；UV 取决于模型已有的展开布局。先用小幅凹凸，再应用并检查高光。",
      'editor.texture.textureLocked': "此材质由图片控制、使用不支持的着色器，或包含无法局部复制的动画。图片替换请使用素材面板。",
      'editor.keepMaterial': '保留当前材质',
      'editor.mapDriven': '图片或动画控制的通道已禁用。动画材质无法局部复制；选择共享修改可编辑未被动画驱动的通道。',
      'editor.assetWhole': '整个导入资产',
      'editor.assetPart': '部件默认材质（已有槽覆盖优先）',
      'editor.assetSlot': '指定部件的原始槽',
      'editor.assetNotice': '整体覆盖会替换来源材质；已有部件和槽覆盖仍优先。部件选择来自已编译资产清单。',
      'editor.noParts': '没有已编译部件清单，暂时只能设置整体材质。',
      'editor.part': '来源部件',
      'editor.slot': '原始材质槽',
      'editor.stackNotice': '操作按顺序重建。几何变化可能影响壁厚、接触和装配，请查看真实预览。',
      'editor.advanced': '高级：编辑场景补丁 JSON',
      'editor.unavailable': '此对象的完整几何定义尚不可用。',
      'tab.projects': '项目',
      'tab.scene': '场景树',
      'tab.preview': '预览对比',
      'tab.jobs': '任务',
      'tab.revisions': '版本',
      'common.unknown': '未知',
      'workbench.restartHint': '重启 profile（dsh web）即可。',
      'preview.diffFailed': 'diff 失败',
      'preview.keptPrevious': '；上一张已留作「上一次渲染」，可以直接并排比较',
      'preview.firstSheet': '（这是第一张；再渲染一次就能并排比较前后）',
      'preview.isArtifact': '。预览是产物：替换同一路径上的旧图，不产生新的 revision。',
      'download.png': '保存预览 PNG',
      'download.loading': '正在准备 PNG…',
      'download.help': '保存这张图的原始 PNG，保留显示的尺寸与采样。更高质量的交付请使用渲染任务。',
      'download.ready': '已交给浏览器保存：{filename}',
      'download.source': '这张图缺少完整来源信息，请重新生成预览后再保存。',
      'download.changed': '图片内容与当前显示的来源不一致，请刷新预览后重试。',
      'download.failed': '无法读取预览图片，请刷新后重试。',
      'download.unsupported': '浏览器无法保存图片，请使用支持文件下载的浏览器。',
      'download.timeout': '准备图片超时，未发起保存。请重试。',
      'download.cancelled': '已取消，未发起保存。',
      'jobs.cancelRequested': '取消已请求，但进程仍在',
      'projects.empty': '这个工作区还没有项目。',
      'projects.create': '新建项目',
      'projects.titlePlaceholder': '标题，例如 watch-commercial',
      'projects.goal': '目标（可选）',
      'recipes.heading': '从作品配方开始',
      'recipes.blank': '空白项目',
      'recipes.select': '使用这个配方',
      'recipes.selected': '已选择',
      'recipes.parameters': '调整配方',
      'recipes.previewNote': '示例图展示默认参数。切换配方会保留各自的调整，恢复默认值只影响当前配方。创建后会渲染你的设置，耗时取决于设备。',
      'recipes.createPreview': '创建并生成预览',
      'recipes.previewCamera': '预览机位',
      'recipes.defaultCamera': '默认机位',
      'recipes.previewCameraUnavailable': '此机位已不可用，请重新选择。',
      'recipes.creatingPreview': '正在创建并渲染…',
      'recipes.stale': '选中的配方已更新或不可用，请重新选择。',
      'recipes.range': '范围：{min}–{max}',
      'recipes.invalid': '请输入范围内的有效数值。',
      'recipes.reset': '恢复配方默认值',
      'recipes.license': '作者与许可',
      'recipes.unavailable': '部分配方无法载入；可继续使用下方可用的配方。',
      'projects.creating': '创建中…',
      'projects.incomplete': '尚未完成创建',
      'projects.recovered': '已打开之前创建的 {id}，未重复创建或渲染',
      'projects.replyMissing': '未能收到创建结果。输入已保留；重试上次创建会检查同一次请求。',
      'projects.environmentFailed': 'Blender 环境尚未就绪。输入已保留；请先检查安装和路径，修复后再重试。',
      'projects.environmentAllowlist': 'Blender 路径未获许可。输入已保留；请在 DSH 配置中指定 Blender 的绝对路径，或授权该程序所在目录，然后重试。',
      'projects.creationFailed': '未能确认创建结果。输入已保留；可重试上次创建，或刷新列表检查已保存的项目。',
      'projects.retryCreation': '重试上次创建',
      'projects.originalTitle': '上次创建：{title}',
      'projects.drafts': '继续创建草稿',
      'projects.draftHint': '创建草稿保存在此浏览器。恢复只填写输入，不会自动创建项目。',
      'projects.draftSaved': '当前创建草稿已保存到此浏览器。',
      'projects.draftUnavailable': '此浏览器暂时无法保存草稿。当前输入仍可使用，但重载或关闭页面后可能丢失。',
      'projects.draftFull': '创建草稿已满。删除不用的浏览器草稿后可继续保存，当前输入仍保留。',
      'projects.draftTooLarge': '当前创建草稿过大，无法保存到浏览器。当前输入仍保留。',
      'projects.draftInvalid': '这份浏览器草稿无法读取，原记录没有被更改。',
      'projects.draftMissingRecipe': '原配方 {id}@{version} 当前不可用。原创建请求仍可重试；新建作品前请选择当前配方。',
      'projects.draftOldParameters': '原配方参数',
      'projects.draftRestored': '已恢复创建草稿。检查输入后继续；上次请求需要明确重试。',
      'projects.draftRestore': '继续这份草稿',
      'projects.draftDelete': '删除浏览器草稿',
      'projects.draftClear': '清空当前创建草稿',
      'projects.draftUncertain': '创建结果尚未确认',
      'projects.untitledDraft': '未命名创建草稿',
      'projects.damagedDraft': '无法读取的创建草稿',
      'projects.refreshList': '刷新项目列表',
      'projects.creationDetails': '详细诊断',
      'projects.environmentGuide': '查看环境检查指南',
      'projects.creationConflict': '上次创建记录需要检查。输入已保留；请刷新列表并查看详细诊断，确认项目状态。',
      'projects.hostNeedsRestart': '当前运行的 Host 尚不支持创建恢复。请更新 DeepBlend 并重启 DSH，输入仍保留在当前页面。',
      'projects.createButton': '创建',
      'scene.currentRevision': '当前 revision',
      'scene.revisionCount': 'revision 数',
      'scene.frameRange': '帧范围',
      'scene.activeCamera': '活动相机',
      'scene.counts': '对象 / 材质 / 灯 / 相机',
      'common.noProject': '尚未选择项目。',
      'common.empty': '空',
      'common.default': '默认',
      'scene.entities': '实体 entities',
      'scene.materials': '材质 materials',
      'scene.lights': '灯光 lights',
      'scene.cameras': '相机 cameras',
      'scene.shots': '镜头 shots',
      'scene.animationTracks': '动画轨道 animationTracks',
      'scene.assets': '资产 assets',
      'scene.patch': 'ScenePatch（写操作经 Host，原子提交为一个 revision）',
      'scene.submitting': '提交中…',
      'scene.submit': '提交',
      'scene.resetTemplate': '重置模板',
      'preview.thisRender': '本次渲染',
      'preview.lastRender': '上一次渲染',
      'common.noNote': '（无说明）',
      'revisions.currentSuffix': ' (当前)',
      'revisions.missing': '没有这个 revision',
      'preview.noneForRevision': '这个 revision 还没有预览图（渲染一次预览即可）。',
      'preview.reading': '正在读取所选项目的预览…',
      'preview.readFailed': '未能读取这个项目的预览。刷新后重试；保存版本和未提交修改仍保留。',
      'preview.sourceMismatch': '预览回执与所选项目不一致。刷新后重试。',
      'preview.noPrevious': '还没有上一次渲染：再点一次「渲染预览」，或者先在某个更早的 revision 上渲一次。',
      'preview.notRenderedHere': '这个 revision 还没有由面板渲过预览（上方的「渲染预览」会生成第一张）。',
      'preview.rendering': '渲染中…',
      'preview.render': '渲染预览',
      'preview.latest': '最新预览',
      'preview.compare': '查看：',
      'preview.lastVsThis': '上一次 vs 本次渲染',
      'preview.twoRevisions': '版本对比',
      'preview.structuralDiff': '看结构差异',
      'preview.identical': '结构完全相同',
      'jobs.empty': '还没有渲染任务。',
      'jobs.deliveryVerified': '交付已校验',
      'jobs.downloadVideo': '下载 MP4 · 版本 {revision}',
      'jobs.downloadFrame': '下载 PNG · 版本 {revision} · 第 {frame} 帧',
      'jobs.camera': '渲染相机',
      'jobs.cameraDefault': '场景默认相机',
      'jobs.cameraMissing': '所选相机在当前版本中不存在，请重新选择。',
      'motion.title': '制作相机推进',
      'readiness.imageTitle': '模型图片输入检查',
      'readiness.imageHelp': '主动发送一张随机测试图到当前视觉评审模型，可能产生模型费用；不会修改作品。切换模型或服务后请重新检查。',
      'readiness.imageRun': '检查模型是否能看图',
      'readiness.imageRunning': '正在检查…',
      'readiness.imagePass': '本次测试图识别正确。该检查不评价作品质量，也不能保证所有图片都能识别。',
      'readiness.imageAuth': '模型鉴权失败。请在 DSH 中检查当前服务的凭据，再重新检查。',
      'readiness.imageCredentials': '当前模型服务尚未配置可用凭据。请在当前工作台使用的 DSH 配置中完成服务凭据设置，再重新检查。',
      'readiness.imageUnsupported': '当前评审模型未声明支持图片输入。请在 DSH 中检查视觉评审模型配置。',
      'readiness.imageModel': '当前服务的模型目录中找不到所选模型。请核对当前工作台使用的 DSH 配置，并选择目录中的模型标识；模型显示名可能与标识不同。保存后重新检查。',
      'readiness.imageRoute': '评审模型或服务不可用。请检查当前 DSH 配置和服务状态。',
      'readiness.imageRate': '模型服务暂时限流，请稍后重试。',
      'readiness.imageTimeout': '本次检查超时或被取消，无法确认模型能否看图。',
      'readiness.imageBusy': '上一次检查仍未结束；请稍后重试，若持续不结束，请重启 DSH。',
      'readiness.imageInconclusive': '本次无法确认模型是否识别了测试图，请检查模型服务后重试。',
      'readiness.imageLocal': '请在本机工作台检查；旧版 Host 需要重启或更新。',
      'storage.low': '项目磁盘本次测得可用 {space}，低于 2 GiB；多帧渲染可能中断。请先释放空间并刷新。',
      'storage.observed': '项目磁盘本次测得可用 {space}。渲染可能需要更多空间。',
      'storage.unknown': '暂时无法测量项目磁盘空间。请在渲染前检查项目所在磁盘。',
      'storage.limit': '这是最近一次刷新时的估计，不是空间预留；系统保留、配额、临时目录和其他任务可能影响实际可写空间。',
      'aspect.title': '为 16:9 交付准备画幅',
      'aspect.help': '切换会创建新版本，并调整预览与正式配置的画幅；已保存相机和模型保持，但构图可能改变。请重新完整取景并检查画面。',
      'aspect.change': '{profile}：{before} → {after}',
      'aspect.apply': '保存 16:9 画幅',
      'aspect.done': '预览和正式配置已是 16:9。仍需检查实际取景和影片。',
      'aspect.unavailable': '当前配置无法安全计算 16:9 尺寸，或宿主需要更新；请检查项目配置。',
      'aspect.pending': '请先保存或放弃其他草稿，并保存或重置运动草稿。',
      'aspect.saved': '已保存新的画幅版本；请重新取景并检查。',
      'aspect.outputMismatch': '所选交付是 16:9，但工程预览或正式画幅不是 16:9，画面可能裁切。请先准备 16:9 画幅并重新取景，或明确检查裁切结果。',
      'aspect.outputUnknown': '无法确认工程预览和正式画幅；请先检查 16:9 交付的实际构图。',
      'motion.help': '先从已完整取景的静态相机生成低质量运动预览，确认后保存新相机和运动；原作品与原相机保留。',
      'motion.camera': '起始相机',
      'motion.cameraAnimated': '这个相机已有动画，请选择静态相机；也可以先用「完整取景」生成新机位。',
      'motion.cameraTargeted': '这个相机跟踪场景中的对象，请先用「完整取景」生成静态机位。',
      'motion.cameraAnimatedOption': '{camera}（已有动画）',
      'motion.cameraTargetedOption': '{camera}（跟踪对象）',
      'motion.subject': '检查哪些产品部件',
      'motion.wholeLamp': '选择完整台灯',
      'motion.tagged': '选择标记为产品的可见部件',
      'motion.taggedHint': '请核对是否包括整件可见产品；标签不保证完整，隐藏部件不参与入镜检查。',
      'motion.hidden': '（已隐藏，不参与入镜检查）',
      'motion.tooMany': '标记为产品的可见部件超过 128 个，无法一次检查全部部件；请调整场景或自行检查未选部分。',
      'motion.duration': '时长（秒）',
      'motion.amount': '推进幅度（%）',
      'motion.direction': '方向',
      'motion.forward': '向前推进',
      'motion.backward': '向后拉远',
      'motion.extend': '如有需要，允许延长项目时间范围；已有动画需要重新检查',
      'motion.preview': '生成运动预览',
      'motion.generating': '正在生成预览…',
      'motion.cancel': '取消预览',
      'motion.save': '确认并保存运动',
      'motion.retry': '重试并找回保存结果',
      'motion.abandon': '停止找回并重新选择',
      'motion.abandonHelp': '如果无法找回，可以停止找回并重新选择。先检查版本记录：之前的保存仍可能完成。',
      'motion.saving': '正在保存…',
      'motion.discard': '放弃候选',
      'motion.reset': '重新选择',
      'motion.stale': '作品版本已改变，请重新选择并生成预览。',
      'motion.invalid': '请选择静态相机和至少一个完整部件，并检查时长与幅度。',
      'motion.outOfFrame': '所选部件在运动中超出画面。可减少推进幅度、选择向后拉远，或先调整静态取景后重试；没有保存新版本。',
      'motion.unverifiable': '无法逐帧核验所选部件。请检查是否含隐藏部件、实例或模拟几何，并选择受支持的可见网格；没有保存新版本。',
      'motion.limit': '预览为低采样画面；请看完整视频并检查遮挡、位移贴图、闪烁和最终画幅。',
      'motion.fullCheck': '已逐帧核对预览中所选部件的求值网格。',
      'motion.savedCheck': '确认保存时，将对重新编译的工程再逐帧检查，未通过则保留原版本。',
      'motion.savedOutOfFrame': '保存前的逐帧检查发现所选部件出画，未保存新版本。可停止找回并重新选择，调整取景或幅度后再次预览。',
      'motion.savedUnverifiable': '保存前无法逐帧核验所选部件，未保存新版本。可停止找回并重新选择，检查可见网格和取景后再次预览。',
      'motion.local': '运动预览需要本机工作台和支持此功能的 Host。',
      'motion.storage': '无法安全保存恢复信息；请启用浏览器存储后重试。',
      'motion.uncertain': '未能确认保存结果；请使用同一候选重试，系统会查找已保存的版本。',
      'motion.saved': '运动已保存到 {revision}；请在渲染相机中选择 {camera}。',
      'motion.failed': '未完成：{message}',
      'jobs.provenanceUnknown': '帧来源未知',
      'jobs.provenanceUnchecked': '{count} 帧未在本次状态读取中复核；交付时的记录见交付清单',
      'jobs.provenanceMixed': '混合配置：{details}',
      'jobs.provenanceConfig': '帧配置：{details}',
      'jobs.provenanceGroup': '{engine} · {resolution} · samples {samples} · 帧 {frames}（共 {count} 帧）',
      'jobs.provenanceMore': '另有 {count} 组配置，详见交付清单',
      'jobs.provenanceUnknownCount': '{count} 帧来源未知',
      'jobs.provenanceMissing': '{count} 帧尚未完成',
      'jobs.cancel': '取消',
      'jobs.resume': '继续渲染',
      'jobs.startDelivery': '启动交付渲染',
      'jobs.noDeclaredMotion': '当前场景没有声明动画轨道。增加帧数不会自动产生运动；导入素材可能自带动画，请先预览并确认。',
      'jobs.frameStart': '起始帧',
      'jobs.frameEnd': '结束帧',
      'jobs.profile': '渲染配置',
      'jobs.stillPreset': '交付尺寸',
      'jobs.stillProfileSize': '使用渲染配置尺寸',
      'jobs.still2560': '正式静帧 2560×1440（单帧）',
      'jobs.stillRange': '图片交付或 2560×1440 静帧规格需要起始帧与结束帧相同；引擎与采样沿用所选渲染配置，采样受预算限制。',
      'jobs.stillUnsupported': '当前 Host 不支持此静帧规格，请更新后重试。',
      'jobs.video1080': '视频 1920×1080',
      'jobs.videoPresetHelp': '视频使用项目帧率 {fps} fps；1–144 帧在 24 fps 时为 6 秒。采样、引擎受所选配置及预算控制。',
      'jobs.videoPresetInvalid': '1080p 视频尺寸只用于视频交付；请切换交付类型或选择其他尺寸。',
      'jobs.videoPresetUnsupported': '当前 Host 不支持此视频规格，请更新后重试。',
      'jobs.deliveryKind': '交付类型',
      'jobs.deliveryVideo': '视频 MP4',
      'jobs.deliveryStill': '图片 PNG（单帧，无需视频编码）',
      'jobs.stillKindUnsupported': '当前 Host 不支持独立图片交付，请更新后重试。',
      'jobs.start': '启动',
      'qa.passed': '技术校验通过',
      'qa.none': '无技术校验记录',
      'qa.title': '技术校验（validation.json）',
      'qa.engine': '引擎',
      'qa.objects': '对象',
      'qa.materials': '材质',
      'qa.cameras': '相机',
      'qa.noErrors': '没有技术错误。',
      'qa.notices': '编译器 notices',
      'visual.title': '视觉评审（测量 + 模型 finding，两个来源不合并）',
      'visual.score': '技术分',
      'visual.artistic': '美术评审',
      'visual.artistic.pass': '通过',
      'visual.artistic.needs_work': '需要改善',
      'visual.artistic.unassessable': '尚无法判断',
      'visual.geometry': '几何与比例',
      'visual.materials': '材质',
      'visual.lighting': '灯光',
      'visual.goalFit': '目标吻合度',
      'common.yes': '通过',
      'common.yesShort': '是',
      'common.noShort': '否',
      'visual.rounds': '轮次',
      'visual.subjects': '主体',
      'visual.views': '视角数',
      'visual.reviewer': '审查器',
      'visual.called': '已调用',
      'visual.incomplete': '未完成',
      'visual.notCalled': '未调用',
      'visual.noFindings': '测量没有发现问题。',
      'visual.reviewerSilent': '审查器没有报告 finding。',
      'visual.noSecondOpinion': '没有第二意见。',
      'visual.none': '这个 revision 还没有视觉评审。可以用 blender_visual_review 跑一次。',
      'revisions.current': '当前',
      'revisions.compare': '与当前版对比',
      'revisions.compareCurrent': '与另一版对比',
      'revisions.compareHint': '选择已保存版本与当前版对比；选择当前版会对比相邻的另一版。需要至少两版，查看不会改动作品。',
      'revisions.sourceChanged': '工程内容有变化',
      'revisions.sourceUnchanged': '工程内容未变化',
      'revisions.sourceUnknown': '暂无法确认工程内容变化',
      'revisions.restore': '恢复',
      "snapshot.title": "保存可编辑副本",
      "snapshot.includeJob": "加入可编辑副本",
      "snapshot.scope": "包含 Blender 工程、源文件与相关外部素材。",
      "snapshot.details": "副本范围",
      "snapshot.detailText": "仅包含选定的已保存版本。仅用于观察的外部参考图不另行附带；工程内嵌内容未另行检查。可附带同版本的已完成影片和图片。未保存的编辑不会进入副本。",
      "snapshot.revision": "已保存版本",
      "snapshot.video": "附带影片",
      "snapshot.noVideo": "不附带影片",
      "snapshot.images": "附带已完成图片（最多 16 张）",
      "snapshot.noImages": "该版本没有可附带的图片任务。",
      "snapshot.missingImage": "{jobId} 不再可用；取消勾选或刷新后重试。",
      "snapshot.includePreview": "将预览加入可编辑副本",
      "snapshot.preview": "附带已保存的预览",
      "snapshot.noPreview": "不附带预览",
      "snapshot.savedPreview": "{camera} · 第 {frame} 帧 · {width}×{height}",
      "snapshot.missingPreview": "所选预览当前不可用。可取消勾选，或刷新后重新选择。",
      "snapshot.prepare": "准备下载",
      "snapshot.preparing": "正在准备副本…",
      "snapshot.checking": "正在检查已有副本…",
      "snapshot.cancel": "取消准备",
      "snapshot.cancelling": "正在取消…",
      "snapshot.retry": "重试准备",
      "snapshot.check": "重新检查",
      "snapshot.download": "下载 ZIP",
      "snapshot.ready": "{revision} 的副本已准备好 · {bytes}",
      "snapshot.failed": "准备未完成，可重试同一份副本。",
      "snapshot.cancelled": "准备已取消，可重试同一份副本。",
      "snapshot.uncertain": "暂时无法确认准备状态。请重新检查，或重试同一请求。",
      "snapshot.invalid": "副本信息与所选工程不一致，已停止提供下载。请重新检查。",
      "snapshot.saved": "正在处理已固定的 {revision}。",
      "snapshot.newSelection": "版本、媒体或海报已变化。点击“准备下载”创建新的副本。",
      "snapshot.previousDownload": "下载上一次的 ZIP（旧内容）",
      "snapshot.storage": "浏览器未能记住这次请求。请保留此页面，关闭后可能无法自动恢复。",
      "snapshot.upgrade": "请更新并重启 Host，以使用可编辑副本。",
      "snapshot.local": "请在运行 Host 的电脑上打开工作台来保存副本。",
      "snapshot.copying": "正在复制文件",
      "snapshot.verifying": "正在验证副本",
      "snapshot.verifiedBytes": "已校验 {bytes}",
      "snapshot.publishing": "正在完成副本",
      "snapshot.progress": "{done} / {total}",
      "snapshot.noRevision": "暂无可保存的版本。",
      "snapshot.interrupted": "准备被中断，可重试同一份副本。",
      'diagnostics.exportHint': '导出一份可以附在问题里的诊断信息（版本、配置、项目与任务的摘要）',
      'diagnostics.export': '导出诊断',
      'common.refresh': '刷新',
      'blender.detecting': '检测 Blender…',
      'common.warning': '警告',
      'common.collapse': '收起',
      'common.details': '详情',
      'common.noRecord': '无记录',
      'jobs.running': '(运行中…)',
      'jobs.none': '无渲染任务',
      'jobs.started': '任务 {jobId} 已启动（{frames} 帧）',
      'projects.updated': '当前 {revision} · 更新于 {when}',
      'qa.errorCount': '技术错误 {count}',
      'visual.scoreIs': '技术评分 {score}',
      'visual.notRun': '未跑视觉评审',
      'host.observedResponse': '观察到的响应：{detail}。',
      'host.stale': '本进程里的 blenderUi 比磁盘上的包旧：/deepblend/{route} 没有被这一版的宿主回答',
      'host.staleDetail': '（{detail}hostApiVersion={version}，本 UI 需要 {needed}）。',
      'host.notJson': 'HTTP {status}，{bytes} 字节，非 JSON',
      'projects.created': '已创建 {id}',
      'scene.patchInvalidJson': 'patch 不是合法 JSON：{message}',
      'scene.committed': '已提交 {revision}（digest {digest}）',
      'preview.rendered': '已渲染 {views} 个视角 → 合成 {revision} 的 contact sheet',
      'jobs.cancelled': '已取消 {jobId}，进程实测已消失',
      'revisions.restored': '已恢复 {from} 为 {to}',
      'projects.unfinishedJobs': '{count} 个任务在跑',
      'projects.revisionCount': '{count} 个 revision',
      'projects.currentProject': '当前项目：{title}',
      'scene.material': '材质 {id}',
      'scene.track': '{target} · {property} · {keys} 关键帧',
      'preview.renderedAt': ' · 渲染于 {when}',
      'preview.actualPixels': '实际渲染 {width}×{height} · 采样 {samples} · {engine}',
      'preview.actualCamera': '相机 {camera} · 帧 {frame} · 焦距 {lens} mm',
      'preview.actualColor': '{transform} · 曝光 {exposure}',
      'preview.sheetPixels': '拼图图片 {width}×{height}；以下为各视图实际设置',
      'preview.settingsMissing': '部分实际设置未记录，重新渲染可补齐。',
      'preview.conditionsDifferent': '已记录的比较条件有差异：{fields}。请结合实际设置判断画面变化。',
      'preview.conditionsUnknown': '部分实际设置未记录，无法确认比较条件一致。',
      'preview.conditionsMatching': '已记录的渲染与摄影条件一致。',
      'preview.condition.layout': '图片布局或视图组成',
      'preview.condition.resolution': '分辨率',
      'preview.condition.samples': '采样',
      'preview.condition.engine': '渲染引擎',
      'preview.condition.camera': '相机参数',
      'preview.condition.frame': '帧',
      'preview.condition.color': '色彩或曝光',
      'preview.condition.transparency': '背景透明',
      'preview.condition.timing': '动画时间范围',
      'preview.lastRenderOf': '上一次渲染 · {revision}',
      'preview.thisRenderOf': '本次渲染 · {revision}',
      'preview.changeCount': '{count} 处结构变化',
      'jobs.approval': '需审批：{frames} 帧 > 阈值 {threshold}',
      'jobs.approvalShort': '需审批：{frames} 帧 > {threshold}',
      'qa.noticeCount': '{count} 条 notices',
      'jobs.unfinished': '{count} 个任务在跑',
      'blender.probedAt': '探测于 {when}',
      'visual.operationCount': '{count} 个操作',
      'jobs.frameProgress': '{completed}/{expected} 帧 · {percent}%',
      'jobs.estimated': '预计 {seconds} s',
      'visual.counts': '测量 {measured} · 模型 finding {findings}',
      'visual.reviewerFailed': '审查器失败：{message}',
      'jobs.unfinishedShort': '{count} 个渲染在跑',
      'jobs.frameRange': '帧 {start}–{end}',
      'revisions.title': '版本（{count}）',
      'preview.reviewScore': '评审 {score} 分',
      'jobs.progressLine': '{detail} · {percent}% · 缺失 {missing} · 损坏 {corrupt}',
      'jobs.framesCount': '{completed}/{expected} 帧',
      'jobs.detail.persistencePending': '任务已停止，但结果尚未保存：{frames}。请检查磁盘空间及写入权限后刷新，再继续任务。',
      'jobs.detail.queued': '排队中：{frames}',
      'jobs.detail.running': '渲染中：{frames}',
      'jobs.detail.runningEta': '渲染中：{frames}，预计还剩 {eta}',
      'jobs.detail.stopping': '正在停止：{frames}',
      'jobs.detail.recovering': '进程已消失，可从缺失帧继续：{frames}',
      'jobs.detail.completed': '已完成：{frames}',
      'jobs.detail.deliveredStill': '已交付：{frames}，图片来源已核验',
      'jobs.detail.deliveredVideo': '已交付：{frames}，视频已校验',
      'jobs.detail.failed': '失败（{code}）：{frames}，可继续渲染',
      'jobs.detail.cancelled': '已取消：{frames}，可继续渲染',
      'jobs.detail.other': '{status}：{frames}',
      'jobs.errorUnclassified': '未分类',
      'duration.seconds': '{seconds} 秒',
      'duration.minutesSeconds': '{minutes} 分 {seconds} 秒',
      'duration.hoursMinutes': '{hours} 小时 {minutes} 分',
      'qa.summaryEmpty': '这个 revision 还没有 QA 记录：技术校验随 revision 一起写入，视觉评审需要显式运行。',
      'qa.summaryCounts': '技术错误 {errors} 条；测量问题 {measured} 条；审查器 finding {findings} 条。',
      'settings.statusReady': '可用',
      'settings.statusMissing': '未安装',
      'settings.row.executable': '可执行文件',
      'settings.row.configuredPath': '配置路径',
      'settings.row.nextStep': '下一步',
      'settings.row.version': '版本',
      'settings.row.python': '内嵌 Python',
      'settings.row.engines': '可用引擎',
      'settings.row.preferredEngine': '首选引擎',
      'settings.row.gpu': 'GPU',
      'settings.row.importFormats': '导入格式',
      'settings.row.exportFormats': '导出格式',
      'settings.row.smokeTest': '无头渲染自检',
      'settings.value.unresolved': '未解析到',
      'settings.value.none': '无',
      'settings.value.cpuOnly': '未检测到（CPU 渲染）',
      'settings.value.smokePass': '通过（{engine}，{bytes} 字节）',
      'settings.value.smokeFail': '失败',
      'settings.value.smokeFailReason': '失败：{error}',
      'snapshot.posterModeLabel': '海报附带方式',
      'snapshot.posterModeNone': '不附海报',
      'snapshot.posterModeAll': '本版全部',
      'snapshot.posterModeSelected': '只附所选',
      'snapshot.posterAllWarning': '含全部旧稿，历史底图未逐张重验。如需剔除旧稿，请先留存旧包，再改用“只附所选”明确勾选正确稿件，或按原 ID 覆写并核对全部稿件。',
      'snapshot.selectionUpgrade': '当前 Host 不支持选稿打包，请升级并重启 Host。不会退回全量打包。',
      'snapshot.selectionHint': '仅勾选本版本来自已核验静帧任务的海报（1–16 张，默认不勾选）。新增未选稿不会影响本次导出。',
      'snapshot.selectionEmpty': '请至少勾选 1 张有效海报后再准备下载。',
      'snapshot.selectionNoPosters': '当前版本暂无已保存的海报。请先在“任务”页的海报工坊使用已核验静帧生成。',
      'snapshot.selectionConfirmTitle': '已确认选稿（{count} / 16 张 · {revision}）',
      'snapshot.selectionItemSource': '来源：{jobId} · 第 {frame} 帧 · {camera} · {width}×{height}',
      'snapshot.selectionItemMeta': '{posterId} · {ratio}（{width}×{height}） · {revision}',
      'snapshot.selectionItemDigests': '规格 {spec} · PNG {sha}',
      'snapshot.selectionReasonPreview': '仅试排预览，不可用于选稿正式交付',
      'snapshot.selectionReasonMissingSource': '缺少已核验静帧任务来源，不可选',
      'snapshot.selectionReasonUnverified': '静帧任务未核验或与版本/机位/尺寸不符，不可选',
      'snapshot.selectionReasonMissingDigest': '缺少规格摘要，请升级并重启 Host',
      'snapshot.selectionReasonInvalidId': '海报 ID 不符合选稿规则',
      'snapshot.selectionReasonWrongRevision': '来源不属于当前版本',
      'snapshot.selectionStale': '{posterId} 已在外部被修改或覆盖；请移除或明确替换为最新版后再准备。',
      'snapshot.selectionMissing': '{posterId} 已不在当前版本画廊中；请取消勾选或刷新后重试。',
      'snapshot.selectionInvalidSelected': '{posterId} 来源无效或未核验；请取消勾选后再准备。',
      'snapshot.selectionReplace': '替换为最新版',
      'snapshot.selectionBlocked': '存在缺失、过期或来源无效的已选海报，已禁用准备。',
      'snapshot.selectionLimit': '已达到 16 张上限。',
      'snapshot.includedTitle': '本包固定海报清单（{count} 张 · {exportId}）',
      'snapshot.includedDigest': '选稿摘要 {digest} · 包摘要 {archive}',
      'snapshot.previousTitle': '上一次成功导出的 ZIP（旧包）',
      'snapshot.previousMeta': '{exportId} · {revision} · {bytes} · SHA {sha}',
      'snapshot.previousCheck': '检查旧包',
      'snapshot.previousCheckFailed': '暂时无法重新核对旧包回执，已保留原编号 {exportId}。',
      'snapshot.receiptTitle': '可复制回执（请求与导出编号）',
      'snapshot.copyReceipt': '复制回执',
      'snapshot.copiedReceipt': '已复制回执。',
      'snapshot.copyFailed': '无法自动复制，请手动选择上方文本框复制。',
      'snapshot.sourceChanged': '所选海报或底图已变化，本次准备已拒绝，未退回全量。请刷新后重新确认选稿。',
      'snapshot.unverifiedSource': '所选海报缺少已核验静帧来源，请重新渲染静帧或另存海报后重选。',
      'snapshot.metadataInvalid': '海报索引或元数据不一致，本次准备已拒绝。',
      'snapshot.requestConflict': '当前请求编号已绑定其他版本或选稿集合，请重新准备新副本。',
      'snapshot.busy': '另一进程正在处理此导出请求，请稍后重试原请求。',
      'snapshot.ratio3x4Short': '3:4 竖版',
      'snapshot.ratio9x16Short': '9:16 竖屏',
      'snapshot.ratio16x9Short': '16:9 横版',
      'snapshot.ratio1x1Short': '1:1 方形',
      'poster.title': '商业海报工坊（原生 SVG + Sharp）',
      'poster.hint': '从当前或历史版本的 3D 预览或渲染成品直接排版输出多比例商业海报，无需重启 Blender。',
      'poster.unsupported': '当前 Host 服务尚未启用海报合成能力，请升级或重启后使用。',
      'poster.source': '底图来源',
      'poster.sourceAuto': '自动选择本版本最新预览或渲染图',
      'poster.sourceStillOption': '[静帧] {jobId} · {revision} · {camera} · f{frame} · {width}×{height}',
      'poster.sourcePreviewOption': '[仅试排] 预览 · {revision} · {camera} · f{frame} · {width}×{height}',
      'poster.sourceAutoNote': '自动选择可能命中预览图（仅试排）。正式交付请明确选择上方已核验静帧任务。',
      'poster.previewTrialWarning': '仅试排：预览底图不可用于选稿正式交付，请选择已核验静帧任务。',
      'poster.stillVerifiedNote': '已核验静帧来源：{jobId} · {revision} · {camera} · 第 {frame} 帧 · {width}×{height}',
      'poster.sourceUnknown': '来源待确认',
      'poster.posterId': '海报 ID（可选，用于另存或覆写）',
      'poster.posterIdPlaceholder': '留空自动新建 ID；填新 ID 为另存',
      'poster.overwriteWarning': '将覆盖当前版本已有海报 {posterId}（旧单图下载链接可能失效；已导出旧 ZIP 不受影响）。',
      'poster.batchTitle': '共用文案一次生成多比例（横竖配对）',
      'poster.batchHint': '勾选需要的画幅，使用上方同一份文案与底图各生成一张独立海报（不覆盖既有 ID）。单项失败可单独重试。',
      'poster.batchCompose': '生成所选比例（{count}）',
      'poster.batchRetry': '重试此项',
      'poster.batchPending': '等待中…',
      'poster.batchComposing': '合成中…',
      'poster.batchSucceeded': '已生成 {posterId}（{width}×{height}）',
      'poster.batchFailed': '失败：{error}',
      'poster.batchEmpty': '请至少勾选一个画幅比例。',
      'poster.batchNoStillNote': '当前底图不是已核验静帧，生成结果仅作试排。',
      'poster.retrySingle': '重试生成',
      'poster.saveAs': '作为新版另存',
      'poster.saveAsNotice': '已载入 {posterId} 的文案与来源（ID 已清空，生成时将保留原稿并另存新稿）。',
      'poster.sourceBadgeStill': '静帧 {jobId} · {camera} · f{frame} · {width}×{height}',
      'poster.sourceBadgePreview': '仅试排（预览底图）',
      'poster.sourceBadgeMissing': '来源未绑定',
      'poster.digestLine': 'ID {posterId} · 规格 {spec} · PNG {sha}',
      'poster.missingDigest': '旧 Host 未返回 specDigest，请升级重启后使用选稿交付。',
      'poster.selectForExport': '去导出页选稿',
      'poster.revision': '目标版本',
      'poster.sizePreset': '画幅比例',
      'poster.ratio3x4': '3:4 竖版海报 (1800×2400)',
      'poster.ratio9x16': '9:16 移动端竖屏 (1440×2560)',
      'poster.ratio16x9': '16:9 宽屏横版 (2560×1440)',
      'poster.ratio1x1': '1:1 方形社媒 (2048×2048)',
      'poster.template': '排版模板',
      'poster.tplEditorial': '极简画册 Editorial Minimal',
      'poster.tplHero': '产品主视觉 Product Hero',
      'poster.tplSplit': '上下分栏 Architectural Split',
      'poster.tplSocial': '社媒竖版居中 Social Vertical',
      'poster.themeMode': '配色模式',
      'poster.themeAuto': '自适应画面明暗 Auto',
      'poster.themeDark': '深色暗调 Dark',
      'poster.themeLight': '浅色明亮 Light',
      'poster.accentColor': '强调色 (Hex)',
      'poster.accentPlaceholder': '默认 #D4A853',
      'poster.imageFit': '底图适配',
      'poster.fitCover': '裁切填满 Cover',
      'poster.fitContain': '完整显示 Contain',
      'poster.safeMargin': '安全边距比例',
      'poster.scrimOpacity': '遮罩浓度（留空自动）',
      'poster.scrimPlaceholder': '自动 (0–1)',
      'poster.scrimExplicitHint': '留空时按标题区域局部亮度自动增强遮罩；填写 0–1 数值则严格保留显式值。',
      'poster.showSafeGuides': '显示安全框辅助线',
      'poster.cropWarningSingle': '裁切预警：当前 {srcW}×{srcH} 以 cover 适配 {ratio} 会丢弃约 {pct}% {axis}（建议改为 contain 或渲染匹配画幅的源帧）。',
      'poster.cropWarningBatch': '批量裁切预警（cover）：{items}。',
      'poster.cropAxisHorizontal': '宽度',
      'poster.cropAxisVertical': '高度',
      'poster.useContain': '改用完整显示 (contain)',
      'poster.warningsLine': '提醒：{items}',
      'poster.headline': '主标题',
      'poster.headlinePlaceholder': '输入主标题（支持中英文）',
      'poster.subheadline': '副标题',
      'poster.subheadlinePlaceholder': '可选补充说明或卖点描述',
      'poster.eyebrow': '角标 / 系列标签',
      'poster.eyebrowPlaceholder': '例如 2026 COLLECTION',
      'poster.badges': '卖点标签（逗号分隔，最多 4 项）',
      'poster.badgesPlaceholder': '例如 胡桃木, 手工精修, 限量版',
      'poster.footer': '底部落款',
      'poster.footerPlaceholder': '品牌或设计工作室落款',
      'poster.compose': '生成商业海报',
      'poster.composing': '正在合成海报…',
      'poster.created': '已生成 {preset} 海报 ({width}×{height})，保存至 {path}。',
      'poster.gallery': '已保存海报 ({count})',
      'poster.empty': '暂无已生成的海报。填写主标题后即可合成 PNG。',
      'poster.download': '下载成品 PNG',
      'poster.openStudio': '制作海报',
      'poster.metaLine': '{revision} · {template} · {width}×{height} · {bytes}',
    },
    en: {
      'workbench.appearance': 'Appearance',
      'workbench.system': 'System',
      'workbench.light': 'Light',
      'workbench.dark': 'Dark',
      'lighttable.start': 'Start',
      'lighttable.brief': 'Brief',
      'lighttable.briefHint': 'Save the goal and references, then inspect the result. Describe further modeling work in DSH chat.',
      'lighttable.historyTitle': 'Saved result',
      'lighttable.overview': 'Scene information',
      'recipes.about': 'About and license',
      'assembly.saving': 'Saving and rendering…',
      'lighttable.result': 'See results',
      'lighttable.adjust': 'Adjust',
      'lighttable.deliver': 'Export',
      'lighttable.new': 'New work',
      'lighttable.project': 'Current work',
      'lighttable.settings': 'Workbench settings',
      'lighttable.beginTitle': 'Start with an idea',
      'lighttable.beginHint': 'Choose a starting point, see the result, then refine it. You can also describe the work in DSH chat and use the DeepBlend tools to model it.',
      'lighttable.goalHint': 'Record the goal for this work. Describe modeling instructions in DSH chat to run the tools.',
      'lighttable.recent': 'Recent results',
      'lighttable.allVersions': 'All versions',
      'lighttable.noImage': 'No preview for this version yet',
      'lighttable.noImageHint': 'The saved project is still available. Return to the current version to render a preview, or save an editable copy from Versions.',
      'lighttable.saved': 'Saved · {revision}',
      'lighttable.imageSource': 'Image source · {revision}',
      'lighttable.sourceUnknown': 'Source not yet confirmed',
      'lighttable.history': 'Viewing saved version {revision}; the current saved version is {current}.',
      'lighttable.backCurrent': 'Return to current version',
      'lighttable.compareCurrent': 'Compare with current',
      'lighttable.historyExport': 'Save this version from Versions',
      'lighttable.details': 'Image and source details',
      'lighttable.tools': 'Adjust your work',
      'lighttable.toolsHint': 'Change dimensions, appearance and photography, then save to see the real result.',
      'lighttable.previewTools': 'View and inspect',
      'lighttable.previewHint': 'Render a new preview or compare saved results.',
      'lighttable.deliveryTitle': 'Deliver your work',
      'lighttable.deliveryHint': 'Render a film or save a version you can keep editing.',
      'lighttable.editable': 'Save an editable copy',
      'lighttable.outline': 'Choose an object and explore the scene',
      'lighttable.photography': 'Photography and lighting',
      'lighttable.assets': 'Assets and references',
      'lighttable.guide': 'Creative guidance',
      'lighttable.projectList': 'Continue an existing work',
      'lighttable.loading': 'Opening your workbench',
      'workbench.navigation': 'Workbench pages',
      'workbench.unsaved': 'Unsaved changes',
      'projects.name': 'Project name',
      'projects.storage': 'Project storage',
      'projects.startHint': 'Choose a starting point, adjust its parameters, and create your own project.',
      'guide.notes': 'Guidance and current progress',
      'scene.outline': 'Scene contents',
      'scene.inspector': 'Editing and assets',

      'inspection.mismatch': 'The inspection receipt does not match the requested revision, camera or frame; success was not recorded.',
      'inspection.cameraUnavailable': '{camera} (unavailable in this revision)',
      "inspection.title": "Inspect a fixed view",
      "inspection.help": "Choose a saved camera and frame. Inspection images are rebuilt from this revision’s scene description and stored separately. They are not screenshots of the original checkpoint, and do not replace product previews or change the scene.",
      "inspection.camera": "Camera",
      "inspection.frame": "Frame",
      "inspection.mode": "Appearance",
      "inspection.samples": "Samples",
      "inspection.beauty": "Material inspection",
      "inspection.clay": "Neutral clay",
      "inspection.render": "Render inspection",
      "inspection.rendering": "Rendering inspection…",
      "inspection.cancel": "Cancel inspection",
      "inspection.cancelled": "Inspection rendering cancelled. The saved scene is unchanged.",
      "inspection.invalid": "Choose an existing camera, an integer frame within the scene range and a valid sample count.",
      "inspection.pending": "There are unsaved changes. Save or discard them before inspecting the saved scene.",
      "inspection.saved": "Inspection saved: {revision} · {camera} · frame {frame}.",
      "inspection.source": "Source: {revision}; frames {start}–{end}. Host budgets may reduce samples; artifact measurements are authoritative.",
      "inspection.gallery": "Inspection images",
      "inspection.revision": "Evidence revision",
      "inspection.none": "This revision has no inspection images.",
      "inspection.limit": "Clay helps inspect silhouette, proportions and joins. It does not prove thickness, watertightness or artistic quality. Clay removes transparency, emission, textures and surface bumps; displacement from imported materials may also change rendered geometry. Use material images to inspect the original appearance.",
      "inspection.identity": "{revision} · {camera} · frame {frame}",
      "inspection.actual": "Measured: {engine} · {width}×{height} · {samples} samples",
      "inspection.open": "Open image",
      "inspection.history": "Showing inspection images from historical revision {revision}; the project is at {current}.",
      "guide.title": "Creation guide",
      "guide.help": "Jump to the work you need. These links open the relevant controls; they do not submit, render or judge quality automatically.",
      "guide.goal": "Goal and references",
      "guide.route": "Choose a starting point",
      "guide.parts": "Parts and structure",
      "guide.form": "Clay and proportions",
      "guide.detail": "Edges and details",
      "guide.appearance": "Materials and lighting",
      "guide.delivery": "Review and delivery",
      "guide.goalHint": "Describe use, dimensions, materials and delivery views. Save references and check the review subject.",
      "guide.routeHint": "Recipes adapt an existing design; the asset library brings in your model. A basic project still needs structure and detail.",
      "guide.partsHint": "Select real objects and inspect assembly and contact. Imported parts and slots come from compiled inventory.",
      "guide.formHint": "Render clay to inspect silhouette and proportions; return to the scene tree to edit the object.",
      "guide.detailHint": "Choose an existing close-up camera and a fixed frame to inspect bevels, joins and repeated details. Add missing close-up cameras through the agent or a scene patch.",
      "guide.appearanceHint": "Edit a local material or bind images and an environment, then inspect reflections, transparency and contact shadows. Use the agent or an advanced patch to edit lights.",
      "guide.deliveryHint": "Check the goal and motion coverage in Preview and QA before delivering a saved revision. Having inspection images does not establish artistic quality.",
      "guide.evidence": "Current {revision}: {parts} objects, {references} references and {images} inspection images.",
      "guide.noProject": "Create a project first. Recipe examples are real renders; inspect your own result after changing them.",

      "assets.bundleTitle": "Import a model resource bundle",
      "assets.bundleFiles": "Choose files in one folder",
      "assets.bundleDirectory": "Choose a complete folder",
      "assets.bundleHelp": "Multiple file selection preserves file names only, for dependencies in one folder. For cross-folder references, select the common parent folder containing the model and all resources; relative paths are preserved.",
      "assets.bundleLimits": "Up to {files} files and {bytes} in total; the completed dependency bundle including its lock must fit the same limit.",
      "assets.bundleEntry": "Model entrypoint",
      "assets.bundleChooseEntry": "Choose a glTF, GLB or OBJ",
      "assets.bundleSelection": "Selected {files} files, {bytes} in total.",
      "assets.bundleStart": "Upload and save to library",
      "assets.bundleInvalid": "Invalid paths, count or total size. Select the complete resources within the limits.",
      "assets.bundleDirectoryMissing": "The browser did not provide folder-relative paths. Use a browser that supports folder selection, or choose files in one folder.",
      "assets.bundleProgress": "Host received {received} / {total}; current file: {path}.",
      "assets.bundleCompleting": "Checking dependencies and saving to the library\u2026",
      "assets.bundleSaved": "Saved to the library; the scene revision is unchanged. Inspect a preview before applying.",
      "assets.bundleUnused": "{count} files not referenced by the model were left out of the library.",
      "assets.bundleDependency": "If dependencies cannot be resolved, select their common parent folder. Files are not renamed and references are not rewritten.",
      "assets.bundleCleanup": "Cleanup could not be confirmed. Reconnect and retry cancellation. A running Host removes unfinished files when the session expires.",
      "assets.bundleUnavailable": "This upload session is unavailable on the current Host. You can select files and upload again; if another upload is still running, resolve it first.",
      "assets.bundleSummary": "Bundle: {files} files, {bytes}",
      "assets.title": "Asset library",
      "assets.open": "Open asset library",
      "assets.refresh": "Refresh assets",
      "assets.help": "Uploads only store assets. Inspect a preview, choose its use, then save a revision.",
      "assets.limits": "File limit {bytes}; images {pixels} pixels, {edge} pixels per edge; preview {width} × {height}.",
      "assets.upload": "Upload a local asset",
      "assets.license": "Source license (optional, as provided)",
      "assets.noLicense": "License information not provided",
      "assets.staged": "Staged; not in this revision",
      "assets.declared": "Declared in this revision",
      "assets.inspect": "Inspect and preview",
      "assets.choose": "Use in this scene",
      "assets.cancel": "Cancel upload / inspection",
      "assets.working": "{action}…",
      "assets.uploading": "Uploading asset",
      "assets.inspecting": "Inspecting asset",
      "assets.cancelled": "Cancelled; the scene revision is unchanged.",
      "assets.invalidFile": "Choose a GLB, PNG, JPEG, HDR or EXR within the Host file limit.",
      "assets.needLibrary": "Open the asset library first to read the actual limits.",
      "assets.needPreview": "Inspect and preview this asset first.",
      "assets.invalid": "Invalid asset action: {field}",
      "assets.conflict": "The scene changed. Your asset draft is retained; discard it and choose its use again.",
      "assets.apply": "Save to scene and preview",
      "assets.reset": "Discard asset draft",
      "assets.saved": "Asset applied in {revision}.",
      "assets.model": "Place in scene (preserve materials)",
      'assets.hideExisting': 'Hide an existing object when importing (optional)',
      'assets.hideNone': 'Keep every object visible',
      'assets.hideHelp': 'The new model may overlap existing objects. Only the object you choose is hidden; the original revision is kept. This can move the default cube out of view.',
      'assets.makeSubject': 'Make the new model the creative subject',
      'assets.hideSubjectError': 'To hide the explicitly selected subject, first choose the new model as the creative subject.',
      "assets.image": "Bind image material",
      "assets.environment": "Use for environment lighting",
      "assets.dimensions": "Imported first-frame bounds (scene metres)",
      "assets.unitsObj": "OBJ does not record physical units. Compare with the real object; scale = real size ÷ the corresponding size above.",
      "assets.unitsGltf": "glTF uses metres by convention. Check the model against the real object; scale = real size ÷ the corresponding size above.",
      "assets.scaledDimensions": "Scaled first-frame bounds (metres, before this rotation)",
      "assets.toneMapped": "This tone-mapped preview shows environment lighting; applying uses original HDR / EXR data.",
      "assets.modelHelp": "Position refers to the source origin and scale is relative to the source. Preserve its materials, hierarchy and objects; keep the camera.",
      "assets.entityId": "New object ID",
      "assets.scale": "Uniform scale",
      "assets.target": "Target object",
      "assets.channel": "Image map",
      "assets.channel.baseColor": "Base color",
      "assets.channel.roughness": "Roughness",
      "assets.channel.metallic": "Metallic",
      "assets.channel.normal": "Normal (OpenGL)",
      "assets.channel.alpha": "Alpha",
      "assets.channel.emissionColor": "Emission color",
      "assets.uv": "UV name (empty for active UV)",
      "assets.tile": "UV tiling",
      "assets.offset": "UV offset",
      "assets.scalarChannel": "Read image channel",
      "assets.normalStrength": "Normal strength",
      "assets.newMaterial": "Create a new basic material and override this target",
      "assets.nativeHelp": "Native nodes have no editable public definition; explicitly create a replacement material for this target.",
      "assets.replaceTexture": "Replace this material’s procedural texture with image maps",
      "assets.applyToTimberPartner": "Apply these settings to {name} too",
      "assets.replaceTimberTexture": "Replace procedural textures on both groups",
      "assets.saveTimberPair": "Save both timber groups and preview",
      "assets.rebuildTimberUvs": "Rebuild both UV maps",
      "assets.rebuildTimberUvsHelp": "Other images on the same UV layer will follow the new coordinates.",
      "assets.rebuildDefaultUv": "Choose UVMap or leave the layer blank to rebuild the default UVs.",
      "assets.rebuildUvUnavailable": "This host cannot rebuild UVs. Clear the checkbox to save the image map.",
      "assets.timberPairUnavailable": "Choose a member of a saved timber joint with editable materials, then select its partner.",
      "assets.localAnimated": "A local copy would lose source material animation. Choose shared editing or explicitly create a new material.",
      "assets.animatedChannel": "This channel is animated and cannot be overridden here.",
      "assets.imageHelp": "Other maps are preserved. Missing UVs cause an explicit save failure. Shared editing affects all material users.",
      "assets.environmentHelp": "Environment images change lighting, reflections and background; other world settings and the camera are preserved.",
      "assets.strength": "Environment strength",
      "assets.rotation": "Environment rotation (degrees)",
      "assets.inspectionWarnings": "Inspection notes",
      "assets.material": "Current public material",
      "assets.partDefault": "Part default material (existing slot overrides take priority)",
      "assets.busyDraft": "Finish this asset action or discard its draft first.",
      "assets.inspected": "Inspected",
      "assets.pending": "Not inspected",
      "assets.emissionHelp": "The map uses existing emission strength; zero strength produces no emission.",
      'brief.title': "Design goal and reference images",
      'brief.goal': "Goal for this revision",
      'brief.upload': "Upload PNG / JPEG",
      'brief.uploadHelp': "Up to 4 images, 8 MiB each. Uploading stores an asset; Save brief attaches it to a new revision.",
      'brief.save': "Save brief and references",
      'brief.reset': "Discard draft and reload",
      'brief.saved': "Saved to {revision}; no render was started.",
      'brief.saving': "Saving revision…",
      'brief.uploading': "Uploading images…",
      'brief.conflict': "The scene changed. Your brief draft is preserved; reload it before saving.",
      'brief.pending': "There are unsaved edits; reviews use the saved revision only.",
      'brief.clean': "The goal, main review subject and references are saved.",
      'brief.subject': "Main review subject",
      'brief.subjectAuto': "Choose automatically",
      'brief.subjectEnvironment': "{id} (environment object)",
      'brief.subjectUnavailableOption': "{id} (currently unavailable)",
      'brief.subjectHelp': "This selects the object measured for composition, exposure and occlusion. It does not move the camera. Save to apply.",
      'brief.subjectSaved': "Resolved subject of the saved revision",
      'brief.subjectUnknown': "No available subject",
      'brief.subjectUnavailable': "The selected subject cannot be reviewed: {reason}",
      'brief.subjectShortcut': "Set as main review subject",
      'brief.subjectShortcutHint': "Added to this project's brief draft; save it on the Projects page.",
      'brief.subjectMode': "Selection mode",
      'brief.subjectExplicit': "Explicit selection",
      'brief.subjectFixed': "Fixed for this review",
      'brief.subjectReason': "Selection reason",
      'brief.subjectLegacy': "This older record contains only the object ID; the selection source is unknown.",
      'brief.label': "Image label",
      'brief.notes': "What to observe (optional)",
      'brief.purposes': "Use as reference for",
      'brief.remove': "Remove reference",
      'brief.invalid': "Invalid brief or reference: labels are required, and each image needs at least one purpose.",
      'brief.invalidFile': "Choose a PNG or JPEG image no larger than 8 MiB.",
      'brief.limit': "A revision can have at most 4 reference images.",
      'brief.duplicate': "This image is already in the reference list.",
      'brief.review': "Review saved revision",
      'brief.autofix': "Correct using references",
      'brief.reviewCost': "Clicking renders 640 × 480 previews at 16 samples and calls the vision model. Corrections may create or restore revisions.",
      'reviewView.title': 'Review images',
      'reviewView.selected': 'Selected saved cameras',
      'reviewView.standard': 'Standard view group',
      'reviewView.help': 'Render inspection images using the saved project aspect, at most 640 pixels on the long edge and 16 samples, then call the model. Check the cameras and frames. This does not accept the final images or full movie.',
      'reviewView.standardHelp': 'Standard views choose cameras by role and do not automatically match delivered images.',
      'reviewView.fromImages': 'Use cameras from up to 4 recent completed images',
      'reviewView.add': 'Add camera',
      'reviewView.remove': 'Remove camera',
      'reviewView.invalid': 'Choose 1–4 distinct saved camera/frame pairs within the project range. Refresh if the saved source is unavailable.',
      'reviewView.stale': 'This selection belongs to an older revision. Reset it to the current saved revision before reviewing.',
      'reviewView.reset': 'Reset to current revision',
      'reviewView.noAutofix': 'Selected-camera review returns feedback only. Automatic correction uses standard views.',
      'reviewView.scope': 'Actual inspected images · {revision}',
      'reviewView.scopeItem': '{camera} · frame {frame} · {resolution} · {samples} samples',
      'reviewView.mismatch': 'The returned review image sources do not match this selection. Refresh and check again.',
      'brief.iterations': "Maximum correction rounds",
      'brief.reviewing': "Rendering and reviewing…",
      'brief.fixing': "Running bounded corrections…",
      'brief.reviewDone': "Review completed for {revision}. See QA for the artistic assessment.",
      'brief.fixDone': "Correction ended at {revision}: {reason}. This does not establish a reference match.",
      'brief.actualReferences': "Verified reference IDs for this review",
      'brief.referenceUnknown': "No reference-use evidence was recorded.",
      'brief.referenceStatus': "Reference evidence status",
      "photo.title": "Photography: cameras and lights",
      'fit.title': 'Complete view',
      'fit.help': 'Keep the original cameras and animation. Save a static camera that includes every selected part at this frame.',
      'fit.camera': 'Keep viewing direction from',
      'fit.frame': 'View frame',
      'fit.parts': 'Choose parts and margin',
      'fit.scope': '{count} parts selected · source {revision}',
      'fit.wholeLamp': 'Select the whole lamp',
      'fit.margin': 'Frame margin (%)',
      'fit.save': 'Save complete view',
      'fit.saving': 'Measuring, saving and previewing…',
      'fit.retry': 'Retry the same save',
      'fit.reset': 'Read current revision again',
      'fit.cancel': 'Cancel save',
      'fit.saved': 'Complete view saved: {revision} · frame {frame} · {count} parts. Review the preview.',
      'fit.savedOtherPreview': 'Complete view saved: {revision}. Its preview is not currently displayed. Check the image source; refresh if it has not updated.',
      'fit.unconfirmed': 'The save is unconfirmed. Retry reuses this request and camera, including after a page refresh.',
      'fit.stale': 'The current revision changed. Read it again before saving.',
      'fit.failed': 'The complete view could not be saved. Check the details, adjust the parts, camera or margin, and retry.',
      'fit.invalid': 'Choose 1–64 parts, a valid camera, an integer frame and a margin from 0–25%.',
      'fit.unsaved': 'Save or discard other edits before saving a complete view.',
      'fit.storage': 'The browser could not retain retry information; no request was sent. Allow storage for this site, then read the current revision again.',
      'fit.upgrade': 'Update the Host to save a complete view.',
      'fit.limit': 'Verifies complete geometry bounds at this frame and preview aspect. Review occlusion and artistic quality in the preview; check again after changing the delivery aspect.',
      'fit.details': 'Save details',
      "photo.help": "Edits are drafts for this project and revision. Save and preview first saves the revision, then renders the selected camera and frame in beauty mode.",
      "photo.camera": "Camera to edit and inspect",
      "photo.light": "Light to edit",
      "photo.lens": "Lens (mm)",
      "photo.position": "Position (m)",
      "photo.rotation": "Rotation (°)",
      "photo.aim": "Aim mode",
      "photo.free": "Free rotation",
      "photo.entity": "Object origin",
      "photo.point": "Specified point",
      "photo.target": "Aim at object origin",
      "photo.targetPoint": "Specified point (m)",
      "photo.aimHelp": "Aim at the object root origin or explicit coordinates when the scene is built. Animated channels stay locked.",
      "photo.aimLocked": "Camera rotation is animated; aim controls are locked.",
      "photo.rotationLocked": "The target determines rotation; rotation controls are locked.",
      "photo.power": "Power (W)",
      "photo.sunEnergy": "Sun strength (W/m²)",
      "photo.color": "RGB color (0–1)",
      "photo.areaSize": "Square side length (m)",
      "photo.softSize": "Soft radius (m)",
      "photo.addLight": "Add area fill light",
      "photo.newLight": "New area light (unsaved)",
      "photo.save": "Save and preview",
      "photo.saving": "Saving revision…",
      "photo.previewing": "Revision saved. Rendering inspection…",
      "photo.saved": "Saved {revision}.",
      "photo.failed": "Revision {revision} is saved; the inspection image did not finish. {message}",
      "photo.ready": "Inspection: {revision} · {camera} · frame {frame}",
      "photo.retry": "Retry preview of saved revision",
      "photo.restore": "Restore scene before photography edits",
      "photo.restoreHelp": "Restores the whole scene only while {revision} is still current.",
      "photo.reset": "Discard draft and read current revision",
      "photo.conflict": "Draft is based on {before}; current revision is {current}. Your draft is retained. Discard it before editing the current revision.",
      "photo.invalid": "Invalid input: {fields}",
      "photo.base": "Draft source: {revision}",
      "photo.changes": "This revision changed {fields}.",
      "photo.cameraChanges": "cameras",
      "photo.lightChanges": "lighting",
      "photo.restoreFailed": "Restore failed; the photography record is retained: {message}",
      "photo.reuseUnavailable": "Complete photography settings are unavailable. Select the source again.",
      "photo.reuseTitle": "Reuse photography from saved work",
      "photo.reuseMode": "Reuse coordinates",
      "photo.reuseAbsolute": "Original coordinates",
      "photo.reuseBounds": "Adapt to product bounds",
      "photo.boundsHelp": "Scale the setup from the measured bounds of both selected static products. Non-sun light size scales by the ratio and power by its square. Keep the destination sensor, aspect and aperture; recalculate focus distance. Preview and reframe as needed; exposure and composition can differ.",
      "photo.boundsAll": "Select visible non-environment parts",
      "photo.boundsClear": "Clear selection",
      "photo.boundsUnavailable": "This Host does not support boundary adaptation. The draft was kept. Update the plugin or explicitly choose original coordinates.",
      "photo.boundsPick": "Select the complete product on both sides, excluding the environment and supports. Unselected parts do not affect the ratio. Dynamic, hidden or unmeasurable geometry is refused.",
      "photo.boundsSource": "Source product parts ({count})",
      "photo.boundsDestination": "Destination product parts ({count})",
      "photo.boundsFrame": "Source inspection frame",
      "photo.boundsPlanning": "Reading native bounds from both saved works…",
      "photo.boundsCancel": "Cancel adaptation",
      "photo.boundsApplied": "Applied ratio {scale} to the draft: {sourceCount} source parts, {destinationCount} destination parts, source frame {frame}. The camera is sampled at this frame; its animation is not copied.",
      "photo.boundsInvalid": "Select a valid inspection frame and complete source and destination product parts.",
      "photo.boundsMismatch": "The adaptation does not match these saved inputs. The photography draft was kept.",
      "photo.boundsChanged": "The selection or draft changed while inspecting. Current inputs were kept; adapt again.",
      "photo.reuseHelp": "Reuse absolute coordinates in metres, without automatic scaling or framing. Replace all lights and the selected camera’s editable settings. Keep models, materials, world, animation, other cameras and delivery settings. Check the framing before explicitly saving.",
      "photo.reuseProject": "Source work",
      "photo.reuseRevision": "Saved source version",
      "photo.reuseCamera": "Source camera",
      "photo.reuseTarget": "Aim at an object in the destination work",
      "photo.reuseReading": "Reading saved photography settings…",
      "photo.reuseSource": "Source: {project} · {revision} · {digest} · {count} lights",
      "photo.reuseReplace": "Replace the unsaved photography draft (keep other edits)",
      "photo.reuseStale": "The destination draft source changed. Read the photography settings again.",
      "photo.reuseApplied": "Applied to the draft; not saved yet. Check the framing and lighting.",
      "photo.reuseSame": "The current photography matches the source; no new save is needed.",
      "photo.reuseReload": "Read source again",
      "photo.reuseApply": "Apply to photography draft",
      "photo.reuseUpgrade": "Update the plugin and restart DSH to reuse photography settings.",
      "photo.reuseNote": "Photography started from {project} · {revision} · {digest} · camera {camera}; destination aim object {target}. The draft may be adjusted before saving.",
      "photo.reuseTargetRequired": "Choose an aim target in the destination work.",
      'editor.title': 'Edit object',
      'editor.unknownSettings': 'Measured render settings are missing. This preview cannot establish the edit difference.',
      'editor.missingBaseline': 'No before preview has the same camera, frame and measured render settings. The edit difference is unavailable.',
      'editor.choose': 'Select an object, adjust its settings, then apply and view a real preview.',
      'assembly.title': 'Resize the assembly',
      'assembly.help': 'Recipe parts follow the dimensions. Independent materials, bevels and photography are retained. Saving creates a new revision and preview.',
      'assembly.save': 'Save assembly dimensions and preview',
      'assembly.retry': 'Retry the same save',
      'assembly.conflict': 'Controlled geometry was edited separately. Restore those parts before resizing; nothing has been saved.',
      'assembly.stale': 'The work has a newer revision. Your draft is retained; reload it before editing.',
      'assembly.otherDraft': 'Save or discard other unsaved edits first.',
      'assembly.photoKept': 'Custom photography was preserved. Check framing at the new dimensions.',
      'placement.title': 'Place the whole lamp',
      'placement.help': 'Move all {count} parts, including the cable: turn first, translate in world coordinates, then settle vertically on the selected surface.',
      'placement.support': 'Support surface',
      'placement.chooseSupport': 'Choose a support object',
      'placement.x': 'World X offset (mm)',
      'placement.y': 'World Y offset (mm)',
      'placement.z': 'World Z offset before settling (mm)',
      'placement.yaw': 'Change in heading (°)',
      'placement.clearance': 'Vertical clearance (mm)',
      'placement.more': 'Rotation pivot and frame',
      'placement.pivot': 'World {axis} pivot (mm)',
      'placement.frame': 'Measurement and preview frame',
      'placement.pivotHelp': 'Turns around the current base origin by default. Translation follows rotation; the measured support sets the final height. The lamp stays upright.',
      'placement.photo': 'Photography is retained. Check framing after a large move and adjust photography when needed.',
      'placement.save': 'Place the whole lamp and preview',
      'placement.saving': 'Placing and rendering…',
      'placement.cancel': 'Stop and check the result',
      'placement.retry': 'Retry this placement',
      'placement.invalid': 'Enter a number within the allowed range.',
      'placement.unconfirmed': 'This placement is unconfirmed. Reading the saved state; a retry will reuse this exact request.',
      'placement.conflict': 'Lamp parts were edited separately. Restore the affected parts before placing the complete lamp.',
      'placement.saved': 'Saved all {count} lamp parts as {revision}. Check framing at the new position.',
      'placement.failed': 'The complete lamp could not be placed. Check the support and member state, then retry.',
      'editor.position': 'Position (mm)',
      'editor.rotation': 'Rotation (°)',
      'editor.geometry': 'Shape and profile',
      'editor.localDimensions': 'These are local dimensions. Existing scale {scale} is preserved and affects the final size.',
      'editor.roundedRequired': 'Rounded boxes retain their bevel. Adjust its width and segments below.',
      'editor.operations': 'Ordered geometry operations',
      'editor.material': 'Surface material',
      'editor.apply': 'Apply and preview',
      'editor.reset': 'Discard draft and reload',
      'editor.restore': 'Restore the entire scene before this edit',
      'editor.conflict': 'The scene changed. Your draft is kept; reload before editing again.',
      'editor.pending': 'Not applied yet. Typing does not start a render.',
      'editor.clean': 'No changes yet',
      'geometry.title': 'Actual saved model dimensions',
      'geometry.measure': 'Inspect this part',
      'geometry.busy': 'Inspecting…',
      'geometry.cancel': 'Cancel measurement',
      'geometry.cancelled': 'Measurement cancelled. The saved model is unchanged.',
      'geometry.frame': 'Inspection frame',
      'geometry.source': 'Saved revision {revision} · frame {frame}',
      'geometry.help': 'World-axis bounding spans include rotation, handles and protrusions. They do not establish wall thickness, assembly clearance or quality approval.',
      'geometry.draft': 'Measures the saved model; unapplied drafts are excluded.',
      'geometry.stale': 'The saved revision or inspection frame changed. Inspect again.',
      'geometry.invalid': 'The result does not match the selected part, revision or frame. No dimensions accepted.',
      'geometry.unavailable': 'This part cannot be measured: {reason}',
      'geometry.viewport-disabled': 'disabled in the viewport',
      'geometry.not-mesh': 'not a single mesh part',
      'geometry.empty-or-invalid-geometry': 'no valid mesh',
      'geometry.mesh': 'Mesh: {vertices} vertices · {faces} faces',
      'editor.animated': 'Channels driven by animation are disabled.',
      'editor.invalid': 'Invalid value for {field}.',
      'editor.size': 'Size (mm)',
      'editor.boxWidth': 'Width (mm)',
      'editor.boxDepth': 'Depth (mm)',
      'editor.boxHeight': 'Height (mm)',
      'editor.radius': 'Radius (mm)',
      'editor.handledCup': 'Handled cup',
      'editor.mesh': 'Custom surface',
      'editor.meshCounts': 'Control mesh: {vertices} vertices, {faces} faces',
      'editor.smoothSurface': 'Smooth surface',
      'editor.uv.title': 'Texture coordinates',
      'editor.uv.saved': 'Using saved per-face UVs.',
      'editor.uv.automatic': 'Using default planar UVs; some face directions may stretch the texture.',
      'editor.uv.project': 'Rebuild UVs per face on save',
      'editor.uv.help': 'For repeating textures such as wood grain. Saving replaces current UVs; faces can overlap. Not a bake atlas or a seamless unwrap.',
      'editor.uv.direction': 'Texture direction',
      'editor.uv.scale': 'Texture repetitions',
      'editor.uv.scaleInvalid': 'Enter repetitions from 0.0001 to 10000.',
      'editor.uv.scaleHelp': 'Repetitions across the longest local mesh extent.',
      'editor.uv.includePartner': 'Also rebuild UVs on {name}',
      'editor.uv.previewCamera': 'Preview camera',
      'editor.uv.preview': 'Preview texture',
      'editor.uv.previewBusy': 'Rendering texture…',
      'editor.uv.previewCaption': 'Draft preview · {camera} · Frame {frame}',
      'editor.uv.previewImage': 'Texture draft of both timber groups',
      'editor.uv.previewError': 'Texture preview failed. {message}',
      'editor.halfLap.title': 'Half lap',
      'editor.halfLap.partner': 'Join with',
      'editor.halfLap.none': 'No joint',
      'editor.halfLap.role': 'Selected timber group',
      'editor.halfLap.lower': 'Keep the lower half',
      'editor.halfLap.upper': 'Keep the upper half',
      'editor.halfLap.edgeWidth': 'Edge width (mm)',
      'editor.halfLap.edgeHelp': '0 keeps sharp edges. Some widths cannot fit this joint. If preview fails, reduce the width and preview again.',
      'editor.halfLap.edgeInvalid': 'Enter an edge width from 0 to 5 mm.',
      'editor.halfLap.help': 'The groups must cross at right angles and share top and bottom heights.',
      'editor.halfLap.invalid': 'Half laps need static box meshes. Remove unsupported modifiers or set Join with to “No joint.”',
      'editor.halfLap.inspect': 'Preview recesses',
      'editor.halfLap.inspecting': 'Rendering recesses…',
      'editor.halfLap.inspectError': 'Could not render the recess preview. {message}',
      'editor.halfLap.partial': 'Two isolated faces of the same end lap. The draft is unsaved.',
      'editor.halfLap.full': 'Two isolated faces of the same joint. The draft is unsaved.',
      'editor.halfLap.count': 'Crossings: {count}. Partial-width crossings: {partial}.',
      'editor.halfLap.lowerPart': 'Lower half · {name}',
      'editor.halfLap.upperPart': 'Upper half · {name}',
      'editor.halfLap.lowerFace': 'Recess in the lower timber, seen from above',
      'editor.halfLap.upperFace': 'Recess in the upper timber, seen from below',
      'editor.subdivision': 'Surface subdivision',
      'editor.surfaceScatter': 'Closed surface placement',
      'editor.scatterTargets': 'Support objects (comma separated)',
      'editor.scatterAnchors': 'Attachment vertex indices (comma separated)',
      'editor.scatterSeed': 'Random seed',
      'editor.scatterDepth': 'Embedding depth (mm)',
      'editor.scatterScaleMin': 'Minimum size multiplier',
      'editor.scatterScaleMax': 'Maximum size multiplier',
      'editor.scatterUp': 'Upward bias',
      'editor.scatterHelp': 'Static closed meshes only. Attachment indices refer to the mesh after preceding operations. Placement is recomputed on rebuild; whole-mesh clearance is not certified.',
      'editor.subdivisionLevels': 'Subdivision levels',
      'editor.subdivisionScheme': 'Subdivision method',
      'editor.roundSurface': 'Round surface',
      'editor.keepShape': 'Keep shape',
      'editor.keepCorners': 'Keep corners',
      'editor.wallThickness': 'Wall thickness (mm)',
      'editor.baseThickness': 'Base thickness (mm)',
      'editor.footRound': 'Foot rounding (mm)',
      'editor.handleRadius': 'Handle section radius (mm)',
      'editor.handleLower': 'Lower attachment height (mm)',
      'editor.handleUpper': 'Upper attachment height (mm)',
      'editor.rootRadius': 'Attachment root radius (mm)',
      'editor.rootLength': 'Attachment transition length (mm)',
      'editor.rootTension': 'Attachment transition spread (1–2.5)',
      'editor.sectionSegments': 'Lip and handle section segments',
      'editor.handleSegments': 'Handle arc segments',
      'editor.rootSegments': 'Attachment transition segments',
      'editor.wallRows': 'Vertical wall segments',
      'editor.cupAdvanced': 'Attachment details and mesh segments',
      'editor.cupHelp': 'Wall, handle and attachment dimensions constrain one another. Applying an edit checks the actual mesh. Advanced transition spread: 1 keeps the original shape; larger values up to 2.5 spread the transition. Unsupported dimensions keep the current revision.',
      'editor.depth': 'Height (mm)',
      'editor.majorRadius': 'Major radius (mm)',
      'editor.minorRadius': 'Section radius (mm)',
      'editor.segments': 'Radial segments',
      'editor.ringCount': 'Ring segments',
      'editor.curveResolution': 'Curve resolution',
      'editor.bevelResolution': 'Section resolution',
      'editor.bevel': 'Bevel',
      'editor.width': 'Bevel width (mm)',
      'editor.bevelSegments': 'Bevel segments',
      'editor.miterInner': 'Inner corner treatment',
      'editor.miterArc': 'Arc',
      'editor.miterSharp': 'Sharp',
      'editor.miterHelp': 'Sharp often suits openings on curved surfaces. It controls how inner bevel corners meet; it is not a general smooth blend.',
      'editor.profile': 'Profile points: radius / height (mm)',
      'editor.path': 'Path points: X / Y / Z (mm)',
      'editor.closed': 'Connect first and last',
      'editor.cap': 'Close ends',
      'editor.interpolation': 'Path connection',
      'editor.poly': 'Straight',
      'editor.bezier': 'Smooth curve',
      'editor.addPoint': 'Add point',
      'editor.remove': 'Remove',
      'editor.up': 'Move up',
      'editor.down': 'Move down',
      'editor.add': 'Add {name}',
      'editor.solidify': 'Solidify',
      'editor.array': 'Array',
      'editor.mirror': 'Mirror',
      'editor.boolean': 'Boolean',
      'editor.thickness': 'Thickness (mm)',
      'editor.offset': 'Thickness offset (−1 to 1)',
      'editor.spacing': 'Offset per copy (mm)',
      'editor.count': 'Count',
      'editor.axis': 'Mirror axis',
      'editor.merge': 'Merge mirror seam',
      'editor.angle': 'Bevel angle threshold (°)',
      'editor.operand': 'Operand object',
      'editor.union': 'Union',
      'editor.difference': 'Difference',
      'editor.intersect': 'Intersection',
      'editor.local': 'Only this target (copy material)',
      'editor.shared': 'Update shared material',
      'editor.affected': 'Shared changes affect: {targets}',
      'editor.color': 'Base color',
      'editor.roughness': 'Roughness',
      'editor.texture.surface': "Surface texture",
      'editor.texture.pattern': "Pattern",
      'editor.texture.noTexture': "No texture",
      'editor.texture.noise': "Fine grain",
      'editor.texture.wave': "Bands",
      'editor.texture.voronoi': "Cellular grain",
      'editor.texture.coordinates': "Surface direction",
      'editor.texture.objectCoordinates': "Object space",
      'editor.texture.uvCoordinates': "Surface UV layout",
      'editor.texture.uvMap': "UV map name (blank uses render map)",
      'editor.texture.density': "Pattern density",
      'editor.texture.stretch': "Directional density multipliers",
      'editor.texture.detail': "Detail",
      'editor.texture.distortion': "Distortion",
      'editor.texture.bump': "Bump strength",
      'editor.texture.roughnessVariation': "Roughness variation",
      'editor.texture.colorVariation': "Color variation",
      'editor.texture.textureHelp': "Higher density makes finer grain. Direction multipliers control its orientation; UV follows the model’s existing layout. Start with subtle bump, then apply and inspect the highlights.",
      'editor.texture.textureLocked': "This material uses image maps, an unsupported shader, or animation that cannot be copied locally. Use the asset panel to replace image maps.",
      'editor.keepMaterial': 'Keep current material',
      'editor.mapDriven': 'Image- or animation-driven channels are disabled. Animated materials cannot be copied locally; shared edits can change their undriven channels.',
      'editor.assetWhole': 'Entire imported asset',
      'editor.assetPart': 'Part default (existing slot overrides take priority)',
      'editor.assetSlot': 'One original slot of one part',
      'editor.assetNotice': 'A whole-asset override replaces source materials. Existing part and slot overrides still take priority. Parts come from the compiled asset inventory.',
      'editor.noParts': 'No compiled part inventory is available; only whole-asset material assignment is offered.',
      'editor.part': 'Source part',
      'editor.slot': 'Original material slot',
      'editor.stackNotice': 'Operations rebuild in order. Geometry changes can affect wall thickness, contact and assembly; inspect the real preview.',
      'editor.advanced': 'Advanced: edit ScenePatch JSON',
      'editor.unavailable': 'The full geometry definition is not available for this object.',
      'tab.projects': 'Projects',
      'tab.scene': 'Scene',
      'tab.preview': 'Preview',
      'tab.jobs': 'Jobs',
      'tab.revisions': 'Revisions',
      'common.unknown': 'unknown',
      'workbench.restartHint': 'Restart the profile (`dsh web`) and it will be there.',
      'preview.diffFailed': 'diff failed',
      'preview.keptPrevious': '; the previous one is kept as “last render”, so they can be compared side by side',
      'preview.firstSheet': '(this is the first; render once more to compare before and after)',
      'preview.isArtifact': '. A preview is an artifact: it replaces the old image at the same path and creates no revision.',
      'download.png': 'Save preview PNG',
      'download.loading': 'Preparing PNG…',
      'download.help': 'Save this image’s original PNG at its displayed resolution and samples. Use render jobs for higher-quality delivery.',
      'download.ready': 'Sent to your browser to save: {filename}',
      'download.source': 'This image has incomplete source information. Generate a new preview before saving.',
      'download.changed': 'The image bytes do not match the displayed source. Refresh the preview and retry.',
      'download.failed': 'The preview image could not be read. Refresh and retry.',
      'download.unsupported': 'This browser cannot save the image. Use a browser with file-download support.',
      'download.timeout': 'Preparing the image timed out. No save was started. Retry.',
      'download.cancelled': 'Cancelled. No save was started.',
      'jobs.cancelRequested': 'cancellation requested, but the process is still there',
      'projects.empty': 'This workspace has no projects yet.',
      'projects.create': 'New project',
      'projects.titlePlaceholder': 'title, e.g. watch-commercial',
      'projects.goal': 'Goal (optional)',
      'recipes.heading': 'Start from a recipe',
      'recipes.blank': 'Blank project',
      'recipes.select': 'Use this recipe',
      'recipes.selected': 'Selected',
      'recipes.parameters': 'Customize recipe',
      'recipes.previewNote': 'Images show default parameters. Switching recipes keeps each set of edits; reset affects only the current recipe. Creating a project renders your settings; time depends on your device.',
      'recipes.createPreview': 'Create and preview',
      'recipes.previewCamera': 'Preview camera',
      'recipes.defaultCamera': 'Default camera',
      'recipes.previewCameraUnavailable': 'This camera is no longer available. Choose another camera.',
      'recipes.creatingPreview': 'Creating and rendering…',
      'recipes.stale': 'The selected recipe changed or is unavailable. Please select it again.',
      'recipes.range': 'Range: {min}–{max}',
      'recipes.invalid': 'Enter a valid number within the range.',
      'recipes.reset': 'Restore recipe defaults',
      'recipes.license': 'Author and license',
      'recipes.unavailable': 'Some recipes could not be loaded. Available recipes are shown below.',
      'projects.creating': 'Creating…',
      'projects.incomplete': 'Creation is not complete',
      'projects.recovered': 'Opened the previously created {id}; no duplicate creation or render',
      'projects.replyMissing': 'The creation result could not be received. Your inputs are kept; retry the previous creation to check the same request.',
      'projects.environmentFailed': 'Blender is not ready. Your inputs are kept; check its installation and path, then retry.',
      'projects.environmentAllowlist': 'The Blender path is not permitted. Your inputs are kept; set an absolute Blender path in DSH or allow its directory, then retry.',
      'projects.creationFailed': 'The creation result could not be confirmed. Your inputs are kept; retry the previous creation, or refresh the list to check saved projects.',
      'projects.retryCreation': 'Retry previous creation',
      'projects.originalTitle': 'Previous creation: {title}',
      'projects.drafts': 'Continue a creation draft',
      'projects.draftHint': 'Creation drafts stay in this browser. Restoring fills the inputs and does not create a project automatically.',
      'projects.draftSaved': 'The current creation draft is saved in this browser.',
      'projects.draftUnavailable': 'This browser cannot save the draft right now. Current inputs still work, but reloading or closing the page may lose them.',
      'projects.draftFull': 'Creation draft storage is full. Delete unused browser drafts to save more; current inputs remain.',
      'projects.draftTooLarge': 'This creation draft is too large to save in the browser. Current inputs remain.',
      'projects.draftInvalid': 'This browser draft cannot be read. Its original record has not been changed.',
      'projects.draftMissingRecipe': 'Recipe {id}@{version} is currently unavailable. You can still retry its original creation request; choose a current recipe before starting a new project.',
      'projects.draftOldParameters': 'Original recipe parameters',
      'projects.draftRestored': 'Creation draft restored. Check the inputs before continuing; retry the previous request explicitly.',
      'projects.draftRestore': 'Continue this draft',
      'projects.draftDelete': 'Delete browser draft',
      'projects.draftClear': 'Clear current creation draft',
      'projects.draftUncertain': 'Creation result unconfirmed',
      'projects.untitledDraft': 'Untitled creation draft',
      'projects.damagedDraft': 'Unreadable creation draft',
      'projects.refreshList': 'Refresh project list',
      'projects.creationDetails': 'Diagnostic details',
      'projects.environmentGuide': 'Open the environment check guide',
      'projects.creationConflict': 'The previous creation record needs inspection. Your inputs are kept; refresh the list and read the diagnostic details to check its state.',
      'projects.hostNeedsRestart': 'The running Host does not support creation recovery. Update DeepBlend and restart DSH; your inputs remain on this page.',
      'projects.createButton': 'Create',
      'scene.currentRevision': 'current revision',
      'scene.revisionCount': 'revisions',
      'scene.frameRange': 'frame range',
      'scene.activeCamera': 'active camera',
      'scene.counts': 'objects / materials / lights / cameras',
      'common.noProject': 'No project selected.',
      'common.empty': 'empty',
      'common.default': 'default',
      'scene.entities': 'entities',
      'scene.materials': 'materials',
      'scene.lights': 'lights',
      'scene.cameras': 'cameras',
      'scene.shots': 'shots',
      'scene.animationTracks': 'animation tracks',
      'scene.assets': 'assets',
      'scene.patch': 'ScenePatch (the write goes through the Host and commits atomically as one revision)',
      'scene.submitting': 'Submitting…',
      'scene.submit': 'Submit',
      'scene.resetTemplate': 'Reset template',
      'preview.thisRender': 'this render',
      'preview.lastRender': 'last render',
      'common.noNote': '(no note)',
      'revisions.currentSuffix': ' (current)',
      'revisions.missing': 'no such revision',
      'preview.noneForRevision': 'This revision has no preview image yet (render a preview and it will).',
      'preview.reading': 'Reading previews for the selected project…',
      'preview.readFailed': 'Could not read this project’s previews. Refresh to retry; saved versions and unsaved edits are kept.',
      'preview.sourceMismatch': 'The preview response does not match the selected project. Refresh to retry.',
      'preview.noPrevious': 'No previous render yet: press “Render preview” again, or render once on an earlier revision.',
      'preview.notRenderedHere': 'This revision has no preview rendered from this panel yet (the “Render preview” button above makes the first one).',
      'preview.rendering': 'Rendering…',
      'preview.render': 'Render preview',
      'preview.latest': 'Latest preview',
      'preview.compare': 'View:',
      'preview.lastVsThis': 'last vs this render',
      'preview.twoRevisions': 'two revisions',
      'preview.structuralDiff': 'structural diff',
      'preview.identical': 'structurally identical',
      'jobs.empty': 'No render jobs yet.',
      'jobs.deliveryVerified': 'delivery verified',
      'jobs.downloadVideo': 'Download MP4 · revision {revision}',
      'jobs.downloadFrame': 'Download PNG · revision {revision} · frame {frame}',
      'jobs.camera': 'Render camera',
      'jobs.cameraDefault': 'Scene default camera',
      'jobs.cameraMissing': 'The selected camera is not in this revision. Choose a camera again.',
      'motion.title': 'Create a camera push',
      'readiness.imageTitle': 'Model image-input check',
      'readiness.imageHelp': 'Send one random test image to the configured review model. This may incur model charges and does not change your work. Check again after changing the model or service.',
      'readiness.imageRun': 'Check model image input',
      'readiness.imageRunning': 'Checking…',
      'readiness.imagePass': 'The test image was identified correctly. This does not review artwork or guarantee recognition of every image.',
      'readiness.imageAuth': 'Model authentication failed. Check the current service credentials in DSH, then retry.',
      'readiness.imageCredentials': 'No usable credentials are configured for the current model service. Set up its credentials in this workbench’s DSH configuration, then check again.',
      'readiness.imageUnsupported': 'The configured review model does not declare image input. Check its DSH configuration.',
      'readiness.imageModel': 'The selected model is absent from the current service catalog. Check this workbench’s DSH configuration and choose the model’s catalog identifier; its display name may differ. Save, then check again.',
      'readiness.imageRoute': 'The configured review model or service is unavailable. Check DSH configuration and service status.',
      'readiness.imageRate': 'The model service is rate limited. Try again later.',
      'readiness.imageTimeout': 'The check timed out or was cancelled; image input is not verified.',
      'readiness.imageBusy': 'The previous check has not finished. Try again later; restart DSH if it remains stuck.',
      'readiness.imageInconclusive': 'This check could not confirm the test image was recognized. Check the model service and try again.',
      'readiness.imageLocal': 'Run the check in the local workbench; older Hosts need a restart or update.',
      'storage.low': 'The project disk reported {space} available, below 2 GiB; a multi-frame render may stop. Free space and refresh.',
      'storage.observed': 'The project disk reported {space} available. Rendering may need more.',
      'storage.unknown': 'Project disk space could not be measured. Check the project disk before rendering.',
      'storage.limit': 'This is a snapshot from the last refresh, not reserved space; system reserves, quotas, temporary directories and other work can affect what is actually writable.',
      'aspect.title': 'Prepare a 16:9 delivery frame',
      'aspect.help': 'Saving creates a new version and adjusts preview and final frame shapes. Cameras and models stay intact, but composition can change. Refit and inspect the images.',
      'aspect.change': '{profile}: {before} → {after}',
      'aspect.apply': 'Save 16:9 frame',
      'aspect.done': 'Preview and final profiles are already 16:9. Inspect the framing and video.',
      'aspect.unavailable': 'A safe 16:9 size cannot be calculated, or the Host needs an update; check the project configuration.',
      'aspect.pending': 'Save or discard other drafts and save or reset the motion draft first.',
      'aspect.saved': 'Saved a new frame version; refit and inspect the result.',
      'aspect.outputMismatch': 'The selected delivery is 16:9, but the project preview or final frame is not; the image may be cropped. Prepare a 16:9 frame and refit, or explicitly check the crop.',
      'aspect.outputUnknown': 'The project preview and final frame shapes could not be verified. Check the actual 16:9 composition first.',
      'motion.help': 'Preview a low-quality move from a static, fully framed camera; save a new camera and motion after review. The original work and camera are kept.',
      'motion.camera': 'Starting camera',
      'motion.cameraAnimated': 'This camera already has animation. Choose a static camera, or create one with Complete view first.',
      'motion.cameraTargeted': 'This camera tracks an object. Create a static camera with Complete view first.',
      'motion.cameraAnimatedOption': '{camera} (animated)',
      'motion.cameraTargetedOption': '{camera} (tracks an object)',
      'motion.subject': 'Product parts to check',
      'motion.wholeLamp': 'Select complete lamp',
      'motion.tagged': 'Select visible parts marked as product',
      'motion.taggedHint': 'Check the visible product is complete; tags do not guarantee completeness and hidden parts are not inspected.',
      'motion.hidden': ' (hidden, not checked for framing)',
      'motion.tooMany': 'More than 128 visible parts are marked as product, so one check cannot cover them all. Adjust the scene or inspect the unselected parts yourself.',
      'motion.duration': 'Duration (seconds)',
      'motion.amount': 'Move amount (%)',
      'motion.direction': 'Direction',
      'motion.forward': 'Push forward',
      'motion.backward': 'Pull back',
      'motion.extend': 'Allow extending the project timeline if needed; review existing animation',
      'motion.preview': 'Generate motion preview',
      'motion.generating': 'Generating preview…',
      'motion.cancel': 'Cancel preview',
      'motion.save': 'Accept and save motion',
      'motion.retry': 'Retry and recover saved result',
      'motion.abandon': 'Stop recovery and choose again',
      'motion.abandonHelp': 'If recovery is unavailable, you can stop trying and choose again. Check revision history first: the earlier save may still complete.',
      'motion.saving': 'Saving…',
      'motion.discard': 'Discard candidate',
      'motion.reset': 'Choose again',
      'motion.stale': 'The saved work changed. Choose again and generate a new preview.',
      'motion.invalid': 'Choose a static camera and at least one complete part; check duration and amount.',
      'motion.outOfFrame': 'Selected parts leave the frame. Reduce the move, pull back, or adjust the static view and retry; no revision was saved.',
      'motion.unverifiable': 'The selected parts could not be checked in every frame. Check for hidden parts, instances or simulated geometry and select supported visible meshes; no revision was saved.',
      'motion.limit': 'This is a low-sample preview. Watch the full video and inspect occlusion, displacement, flicker and delivery framing.',
      'motion.fullCheck': 'Selected evaluated meshes were checked throughout the preview.',
      'motion.savedCheck': 'Saving checks every frame of the recompiled project; the original revision is kept if it fails.',
      'motion.savedOutOfFrame': 'The pre-save check found selected geometry outside the frame; no revision was saved. Stop recovery, adjust the framing or amount, and preview again.',
      'motion.savedUnverifiable': 'The pre-save frame check could not verify the selection; no revision was saved. Stop recovery, check the visible meshes and framing, and preview again.',
      'motion.local': 'Motion preview requires a local workbench and a compatible Host.',
      'motion.storage': 'Recovery information could not be stored safely. Enable browser storage and retry.',
      'motion.uncertain': 'Save could not be confirmed. Retry the same candidate to recover any saved version.',
      'motion.saved': 'Motion saved to {revision}; choose {camera} as the render camera.',
      'motion.failed': 'Not completed: {message}',
      'jobs.provenanceUnknown': 'Frame provenance unknown',
      'jobs.provenanceUnchecked': '{count} frames not rechecked in this status read; see the delivery manifest for publication-time evidence',
      'jobs.provenanceMixed': 'Mixed configurations: {details}',
      'jobs.provenanceConfig': 'Frame configurations: {details}',
      'jobs.provenanceGroup': '{engine} · {resolution} · samples {samples} · frames {frames} ({count} total)',
      'jobs.provenanceMore': '{count} more configurations; see the delivery manifest',
      'jobs.provenanceUnknownCount': '{count} frames with unknown provenance',
      'jobs.provenanceMissing': '{count} frames not completed',
      'jobs.cancel': 'Cancel',
      'jobs.resume': 'Resume render',
      'jobs.startDelivery': 'Start a delivery render',
      'jobs.noDeclaredMotion': 'This scene has no declared animation tracks. More frames do not create motion automatically; imported assets may contain animation, so preview and check first.',
      'jobs.frameStart': 'from frame',
      'jobs.frameEnd': 'to frame',
      'jobs.profile': 'Render profile',
      'jobs.stillPreset': 'Delivery size',
      'jobs.stillProfileSize': 'Use render profile size',
      'jobs.still2560': 'Delivery still 2560×1440 (one frame)',
      'jobs.stillRange': 'Image delivery or the 2560×1440 still preset requires the same start and end frame; engine and samples come from the selected profile, subject to the sample budget.',
      'jobs.stillUnsupported': 'This Host does not support the still preset. Update it and retry.',
      'jobs.video1080': 'Video 1920×1080',
      'jobs.videoPresetHelp': 'Video uses the project frame rate of {fps} fps; frames 1–144 last 6 seconds at 24 fps. Engine and samples depend on the selected profile and budget.',
      'jobs.videoPresetInvalid': 'The 1080p video size requires video delivery. Change the delivery type or size.',
      'jobs.videoPresetUnsupported': 'This Host does not support the video size preset. Update it and retry.',
      'jobs.deliveryKind': 'Delivery type',
      'jobs.deliveryVideo': 'Video MP4',
      'jobs.deliveryStill': 'Image PNG (single frame; no video encoding)',
      'jobs.stillKindUnsupported': 'This Host does not support image delivery. Update it and retry.',
      'jobs.start': 'Start',
      'qa.passed': 'technical checks passed',
      'qa.none': 'no technical check recorded',
      'qa.title': 'Technical checks (validation.json)',
      'qa.engine': 'engine',
      'qa.objects': 'objects',
      'qa.materials': 'materials',
      'qa.cameras': 'cameras',
      'qa.noErrors': 'No technical errors.',
      'qa.notices': 'compiler notices',
      'visual.title': 'Visual review (measurements + model findings; the two sources are not merged)',
      'visual.score': 'technical score',
      'visual.artistic': 'Artistic review',
      'visual.artistic.pass': 'Passed',
      'visual.artistic.needs_work': 'Needs work',
      'visual.artistic.unassessable': 'Unassessable',
      'visual.geometry': 'Geometry and proportions',
      'visual.materials': 'Materials',
      'visual.lighting': 'Lighting',
      'visual.goalFit': 'Goal fit',
      'common.yes': 'yes',
      'common.yesShort': 'yes',
      'common.noShort': 'no',
      'visual.rounds': 'rounds',
      'visual.subjects': 'subjects',
      'visual.views': 'views',
      'visual.reviewer': 'reviewer',
      'visual.called': 'called',
      'visual.incomplete': 'review did not complete',
      'visual.notCalled': 'not called',
      'visual.noFindings': 'The measurements found nothing.',
      'visual.reviewerSilent': 'The reviewer reported no findings.',
      'visual.noSecondOpinion': 'No second opinion.',
      'visual.none': 'This revision has no visual review yet. Run one with blender_visual_review.',
      'revisions.current': 'current',
      'revisions.compare': 'Compare with current',
      'revisions.compareCurrent': 'Compare with another version',
      'revisions.compareHint': 'Compare a saved version with the current one. The current version uses its nearest other version. At least two versions are needed; viewing does not change the project.',
      'revisions.sourceChanged': 'Project content changed',
      'revisions.sourceUnchanged': 'Project content unchanged',
      'revisions.sourceUnknown': 'Project content change could not be confirmed',
      'revisions.restore': 'restore',
      "snapshot.title": "Save an editable copy",
      "snapshot.includeJob": "Include in editable copy",
      "snapshot.scope": "Includes the Blender project, source files and relevant external assets.",
      "snapshot.details": "What the copy includes",
      "snapshot.detailText": "Includes only the selected saved version. External images used only as visual references are omitted; embedded content is not separately inspected. You can include completed videos and stills from the same version. Unsaved edits are not included.",
      "snapshot.revision": "Saved version",
      "snapshot.video": "Include a video",
      "snapshot.noVideo": "No video",
      "snapshot.images": "Include completed images (up to 16)",
      "snapshot.noImages": "No completed image jobs for this revision.",
      "snapshot.missingImage": "{jobId} is no longer available; deselect it or refresh and retry.",
      "snapshot.includePreview": "Include preview in editable copy",
      "snapshot.preview": "Include saved preview",
      "snapshot.noPreview": "No preview",
      "snapshot.savedPreview": "{camera} · frame {frame} · {width}×{height}",
      "snapshot.missingPreview": "The selected preview is unavailable. You can deselect it or refresh and choose again.",
      "snapshot.prepare": "Prepare download",
      "snapshot.preparing": "Preparing the copy…",
      "snapshot.checking": "Checking the existing copy…",
      "snapshot.cancel": "Cancel preparation",
      "snapshot.cancelling": "Cancelling…",
      "snapshot.retry": "Retry preparation",
      "snapshot.check": "Check again",
      "snapshot.download": "Download ZIP",
      "snapshot.ready": "Copy of {revision} is ready · {bytes}",
      "snapshot.failed": "Preparation did not finish. You can retry the same copy.",
      "snapshot.cancelled": "Preparation was cancelled. You can retry the same copy.",
      "snapshot.uncertain": "The preparation status could not be confirmed. Check again or retry the same request.",
      "snapshot.invalid": "The copy information does not match this project. Download is unavailable. Check again.",
      "snapshot.saved": "Working on the fixed version {revision}.",
      "snapshot.newSelection": "The revision, media or posters changed. Choose Prepare download to create a new copy.",
      "snapshot.previousDownload": "Download previous ZIP (older contents)",
      "snapshot.storage": "The browser could not remember this request. Keep this page open; recovery after closing it may be unavailable.",
      "snapshot.upgrade": "Update and restart the Host to save editable copies.",
      "snapshot.local": "Open the workbench on the computer running the Host to save a copy.",
      "snapshot.copying": "Copying files",
      "snapshot.verifying": "Verifying the copy",
      "snapshot.verifiedBytes": "Verified {bytes}",
      "snapshot.publishing": "Finalizing the copy",
      "snapshot.progress": "{done} / {total}",
      "snapshot.noRevision": "There is no saved version yet.",
      "snapshot.interrupted": "Preparation was interrupted. You can retry the same copy.",
      'diagnostics.exportHint': 'Export diagnostics you can attach to a bug report (versions, config, a summary of projects and jobs)',
      'diagnostics.export': 'Export diagnostics',
      'common.refresh': 'Refresh',
      'blender.detecting': 'Detecting Blender…',
      'common.warning': 'warning',
      'common.collapse': 'collapse',
      'common.details': 'details',
      'common.noRecord': 'no record',
      'jobs.running': '(running…)',
      'jobs.none': 'no render job',
      'jobs.started': 'Job {jobId} started ({frames} frames)',
      'projects.updated': 'current {revision} · updated {when}',
      'qa.errorCount': '{count} technical errors',
      'visual.scoreIs': 'technical score {score}',
      'visual.notRun': 'no visual review yet',
      'host.observedResponse': 'the response observed: {detail}.',
      'host.stale': 'the blenderUi in this process is older than the package on disk: /deepblend/{route} was not answered by this host',
      'host.staleDetail': '({detail}hostApiVersion={version}, and this UI needs {needed}).',
      'host.notJson': 'HTTP {status}, {bytes} bytes, not JSON',
      'projects.created': 'created {id}',
      'scene.patchInvalidJson': 'the patch is not valid JSON: {message}',
      'scene.committed': 'committed {revision} (digest {digest})',
      'preview.rendered': 'rendered {views} views → a contact sheet for {revision}',
      'jobs.cancelled': 'cancelled {jobId}, and the process is measurably gone',
      'revisions.restored': 'restored {from} as {to}',
      'projects.unfinishedJobs': '{count} job(s) running',
      'projects.revisionCount': '{count} revision(s)',
      'projects.currentProject': 'current project: {title}',
      'scene.material': 'material {id}',
      'scene.track': '{target} · {property} · {keys} keyframes',
      'preview.renderedAt': ' · rendered {when}',
      'preview.actualPixels': 'Rendered {width}×{height} · samples {samples} · {engine}',
      'preview.actualCamera': 'Camera {camera} · frame {frame} · lens {lens} mm',
      'preview.actualColor': '{transform} · exposure {exposure}',
      'preview.sheetPixels': 'Sheet image {width}×{height}; constituent render settings below',
      'preview.settingsMissing': 'Some measured settings are missing; render again to record them.',
      'preview.conditionsDifferent': 'Recorded comparison conditions differ: {fields}. Consider these settings when judging image changes.',
      'preview.conditionsUnknown': 'Some measured settings are missing; matching comparison conditions cannot be confirmed.',
      'preview.conditionsMatching': 'Recorded render and camera conditions match.',
      'preview.condition.layout': 'layout or view composition',
      'preview.condition.resolution': 'resolution',
      'preview.condition.samples': 'samples',
      'preview.condition.engine': 'engine',
      'preview.condition.camera': 'camera',
      'preview.condition.frame': 'frame',
      'preview.condition.color': 'color or exposure',
      'preview.condition.transparency': 'transparency',
      'preview.condition.timing': 'animation timing',
      'preview.lastRenderOf': 'last render · {revision}',
      'preview.thisRenderOf': 'this render · {revision}',
      'preview.changeCount': '{count} structural change(s)',
      'jobs.approval': 'approval needed: {frames} frames > threshold {threshold}',
      'jobs.approvalShort': 'approval needed: {frames} frames > {threshold}',
      'qa.noticeCount': '{count} notice(s)',
      'jobs.unfinished': '{count} job(s) running',
      'blender.probedAt': 'probed {when}',
      'visual.operationCount': '{count} operation(s)',
      'jobs.frameProgress': '{completed}/{expected} frames · {percent}%',
      'jobs.estimated': 'about {seconds} s left',
      'visual.counts': 'measured {measured} · model findings {findings}',
      'visual.reviewerFailed': 'the reviewer failed: {message}',
      'jobs.unfinishedShort': '{count} render(s) running',
      'jobs.frameRange': 'frames {start}–{end}',
      'revisions.title': 'Revisions ({count})',
      'preview.reviewScore': 'review {score}',
      'jobs.progressLine': '{detail} · {percent}% · missing {missing} · corrupt {corrupt}',
      'jobs.framesCount': '{completed}/{expected} frames',
      'jobs.detail.persistencePending': 'Job stopped before results could be saved: {frames}. Check disk space and write permissions, refresh, then resume.',
      'jobs.detail.queued': 'Queued: {frames}',
      'jobs.detail.running': 'Rendering: {frames}',
      'jobs.detail.runningEta': 'Rendering: {frames}, ~{eta} remaining',
      'jobs.detail.stopping': 'Stopping: {frames}',
      'jobs.detail.recovering': 'Process exited; resume from missing frames: {frames}',
      'jobs.detail.completed': 'Completed: {frames}',
      'jobs.detail.deliveredStill': 'Delivered: {frames}, image provenance verified',
      'jobs.detail.deliveredVideo': 'Delivered: {frames}, video verified',
      'jobs.detail.failed': 'Failed ({code}): {frames}, resumable',
      'jobs.detail.cancelled': 'Cancelled: {frames}, resumable',
      'jobs.detail.other': '{status}: {frames}',
      'jobs.errorUnclassified': 'unclassified',
      'duration.seconds': '{seconds}s',
      'duration.minutesSeconds': '{minutes}m {seconds}s',
      'duration.hoursMinutes': '{hours}h {minutes}m',
      'qa.summaryEmpty': 'No QA records for this revision yet: technical validation runs on save, and visual review runs on demand.',
      'qa.summaryCounts': '{errors} technical error(s); {measured} measured issue(s); {findings} reviewer finding(s).',
      'settings.statusReady': 'Ready',
      'settings.statusMissing': 'Not installed',
      'settings.row.executable': 'Executable',
      'settings.row.configuredPath': 'Configured path',
      'settings.row.nextStep': 'Next step',
      'settings.row.version': 'Version',
      'settings.row.python': 'Bundled Python',
      'settings.row.engines': 'Available engines',
      'settings.row.preferredEngine': 'Preferred engine',
      'settings.row.gpu': 'GPU',
      'settings.row.importFormats': 'Import formats',
      'settings.row.exportFormats': 'Export formats',
      'settings.row.smokeTest': 'Headless render self-test',
      'settings.value.unresolved': 'Not resolved',
      'settings.value.none': 'None',
      'settings.value.cpuOnly': 'Not detected (CPU rendering)',
      'settings.value.smokePass': 'Passed ({engine}, {bytes} bytes)',
      'settings.value.smokeFail': 'Failed',
      'settings.value.smokeFailReason': 'Failed: {error}',
      'snapshot.posterModeLabel': 'Posters to include',
      'snapshot.posterModeNone': 'No posters',
      'snapshot.posterModeAll': 'All in revision',
      'snapshot.posterModeSelected': 'Selected only',
      'snapshot.posterAllWarning': 'Includes all saved posters; historical source frames are not re-verified individually. To exclude an outdated poster, keep the old ZIP and use Selected only, or overwrite the original ID and review every poster.',
      'snapshot.selectionUpgrade': 'The running Host does not support selected-poster exports. Update and restart the Host. Full-set export will not be used as a fallback.',
      'snapshot.selectionHint': 'Select 1–16 posters from verified still render jobs on this revision (none selected by default). Adding unselected posters will not affect this export.',
      'snapshot.selectionEmpty': 'Select at least one valid poster before preparing the download.',
      'snapshot.selectionNoPosters': 'No composed posters on this revision yet. Create posters from a verified still render in Poster Studio under Jobs first.',
      'snapshot.selectionConfirmTitle': 'Confirmed selection ({count} / 16 · {revision})',
      'snapshot.selectionItemSource': 'Source: {jobId} · frame {frame} · {camera} · {width}×{height}',
      'snapshot.selectionItemMeta': '{posterId} · {ratio} ({width}×{height}) · {revision}',
      'snapshot.selectionItemDigests': 'Spec {spec} · PNG {sha}',
      'snapshot.selectionReasonPreview': 'Trial preview only — cannot be used for selected-poster delivery',
      'snapshot.selectionReasonMissingSource': 'Missing verified still render source — unavailable',
      'snapshot.selectionReasonUnverified': 'Still render is unverified or does not match revision, camera or dimensions',
      'snapshot.selectionReasonMissingDigest': 'Missing specDigest — update and restart Host',
      'snapshot.selectionReasonInvalidId': 'Invalid poster ID for selection',
      'snapshot.selectionReasonWrongRevision': 'Source belongs to another revision',
      'snapshot.selectionStale': '{posterId} was updated externally; remove it or explicitly replace it with the latest version before preparing.',
      'snapshot.selectionMissing': '{posterId} is no longer available in this revision; deselect it or refresh and retry.',
      'snapshot.selectionInvalidSelected': '{posterId} has an invalid or unverified source; deselect it before preparing.',
      'snapshot.selectionReplace': 'Replace with latest',
      'snapshot.selectionBlocked': 'Preparation is disabled because a selected poster is missing, outdated or unverified.',
      'snapshot.selectionLimit': 'Maximum of 16 selected posters reached.',
      'snapshot.includedTitle': 'Included posters in this package ({count} · {exportId})',
      'snapshot.includedDigest': 'Selection {digest} · Archive {archive}',
      'snapshot.previousTitle': 'Last ready ZIP (previous package)',
      'snapshot.previousMeta': '{exportId} · {revision} · {bytes} · SHA {sha}',
      'snapshot.previousCheck': 'Recheck previous',
      'snapshot.previousCheckFailed': 'Could not recheck the previous package receipt; retained {exportId}.',
      'snapshot.receiptTitle': 'Copyable receipt (request & export IDs)',
      'snapshot.copyReceipt': 'Copy receipt',
      'snapshot.copiedReceipt': 'Receipt copied.',
      'snapshot.copyFailed': 'Could not copy automatically; select and copy the text box above.',
      'snapshot.sourceChanged': 'The selected poster or source frame changed; preparation was refused without falling back to all posters. Refresh and reconfirm your selection.',
      'snapshot.unverifiedSource': 'A selected poster lacks a verified still render source; re-render the still or save a new poster and reselect.',
      'snapshot.metadataInvalid': 'Poster index or metadata is invalid; preparation was refused.',
      'snapshot.requestConflict': 'This request ID is already bound to a different revision or selection; prepare a new copy.',
      'snapshot.busy': 'Another Host writer is handling this export request; retry the same request shortly.',
      'snapshot.ratio3x4Short': '3:4 Portrait',
      'snapshot.ratio9x16Short': '9:16 Vertical',
      'snapshot.ratio16x9Short': '16:9 Landscape',
      'snapshot.ratio1x1Short': '1:1 Square',
      'poster.title': 'Poster Studio (Native SVG + Sharp)',
      'poster.hint': 'Compose multi-ratio commercial posters from a saved 3D preview or render frame without relaunching Blender.',
      'poster.unsupported': 'Poster composition requires a newer Host service; restart to enable it.',
      'poster.source': 'Source render',
      'poster.sourceAuto': 'Latest saved preview or render on revision',
      'poster.sourceStillOption': '[Still] {jobId} · {revision} · {camera} · f{frame} · {width}×{height}',
      'poster.sourcePreviewOption': '[Trial only] Preview · {revision} · {camera} · f{frame} · {width}×{height}',
      'poster.sourceAutoNote': 'Auto-select may pick a preview (trial only). For final delivery, explicitly select a verified still render above.',
      'poster.previewTrialWarning': 'Trial only: preview sources cannot be used for selected-poster delivery. Choose a verified still render job.',
      'poster.stillVerifiedNote': 'Verified still source: {jobId} · {revision} · {camera} · frame {frame} · {width}×{height}',
      'poster.sourceUnknown': 'Source unavailable',
      'poster.posterId': 'Poster ID (optional, for save-as or overwrite)',
      'poster.posterIdPlaceholder': 'Blank auto-creates a new ID; new value saves a copy',
      'poster.overwriteWarning': 'Will overwrite existing poster {posterId} on this revision (old single-image links may stop working; previously exported ZIPs stay intact).',
      'poster.batchTitle': 'Compose multiple ratios with shared copy',
      'poster.batchHint': 'Check the desired aspect ratios to compose separate posters from the copy and source above without overwriting existing IDs. Failed items retry individually.',
      'poster.batchCompose': 'Compose selected ratios ({count})',
      'poster.batchRetry': 'Retry item',
      'poster.batchPending': 'Pending…',
      'poster.batchComposing': 'Composing…',
      'poster.batchSucceeded': 'Created {posterId} ({width}×{height})',
      'poster.batchFailed': 'Failed: {error}',
      'poster.batchEmpty': 'Select at least one aspect ratio.',
      'poster.batchNoStillNote': 'Current source is not a verified still; output will be trial-only.',
      'poster.retrySingle': 'Retry compose',
      'poster.saveAs': 'Save as new copy',
      'poster.saveAsNotice': 'Loaded copy and source from {posterId} (ID cleared so composing keeps the original and saves a new copy).',
      'poster.sourceBadgeStill': 'Still {jobId} · {camera} · f{frame} · {width}×{height}',
      'poster.sourceBadgePreview': 'Trial only (preview source)',
      'poster.sourceBadgeMissing': 'Source unbound',
      'poster.digestLine': 'ID {posterId} · Spec {spec} · PNG {sha}',
      'poster.missingDigest': 'Older Host did not return specDigest; update and restart before using selected-poster delivery.',
      'poster.selectForExport': 'Select for export',
      'poster.revision': 'Revision',
      'poster.sizePreset': 'Aspect ratio',
      'poster.ratio3x4': '3:4 Poster (1800×2400)',
      'poster.ratio9x16': '9:16 Vertical (1440×2560)',
      'poster.ratio16x9': '16:9 Widescreen (2560×1440)',
      'poster.ratio1x1': '1:1 Square (2048×2048)',
      'poster.template': 'Template',
      'poster.tplEditorial': 'Editorial Minimal',
      'poster.tplHero': 'Product Hero',
      'poster.tplSplit': 'Architectural Split',
      'poster.tplSocial': 'Social Vertical',
      'poster.themeMode': 'Theme',
      'poster.themeAuto': 'Auto (brightness-adaptive)',
      'poster.themeDark': 'Dark',
      'poster.themeLight': 'Light',
      'poster.accentColor': 'Accent color (Hex)',
      'poster.accentPlaceholder': 'Default #D4A853',
      'poster.imageFit': 'Image fit',
      'poster.fitCover': 'Fill & crop (cover)',
      'poster.fitContain': 'Fit whole frame (contain)',
      'poster.safeMargin': 'Safe margin ratio',
      'poster.scrimOpacity': 'Scrim opacity (blank = auto)',
      'poster.scrimPlaceholder': 'Auto (0–1)',
      'poster.scrimExplicitHint': 'Blank adapts scrim strength to local title brightness; enter 0–1 to enforce an explicit opacity.',
      'poster.showSafeGuides': 'Show safe-margin guides',
      'poster.cropWarningSingle': 'Crop warning: cover fit crops ~{pct}% of the source {axis} ({srcW}×{srcH} → {ratio}). Consider contain or a matched-aspect source frame.',
      'poster.cropWarningBatch': 'Batch crop warning (cover): {items}.',
      'poster.cropAxisHorizontal': 'width',
      'poster.cropAxisVertical': 'height',
      'poster.useContain': 'Switch to contain',
      'poster.warningsLine': 'Warnings: {items}',
      'poster.headline': 'Headline',
      'poster.headlinePlaceholder': 'Enter headline (English or CJK)',
      'poster.subheadline': 'Subheadline',
      'poster.subheadlinePlaceholder': 'Optional supporting subtitle',
      'poster.eyebrow': 'Eyebrow label',
      'poster.eyebrowPlaceholder': 'e.g. 2026 COLLECTION',
      'poster.badges': 'Badges (comma-separated, up to 4)',
      'poster.badgesPlaceholder': 'e.g. Walnut, Hand-finished, Limited',
      'poster.footer': 'Footer note',
      'poster.footerPlaceholder': 'Brand mark or studio credit',
      'poster.compose': 'Compose poster',
      'poster.composing': 'Composing poster…',
      'poster.created': 'Composed {preset} poster ({width}×{height}), saved to {path}.',
      'poster.gallery': 'Saved posters ({count})',
      'poster.empty': 'No composed posters yet. Enter a headline above to generate one.',
      'poster.download': 'Download poster PNG',
      'poster.openStudio': 'Create poster',
      'poster.metaLine': '{revision} · {template} · {width}×{height} · {bytes}',
    },
    }

    /** The active locale id, lowercased and stripped of any region, or `en` when it is not ours. */
    function readLocale() {
      const named = typeof document === 'undefined' ? '' : String(document.documentElement?.lang ?? '')
      const key = named.toLowerCase().split('-')[0]
      return Object.prototype.hasOwnProperty.call(STRINGS, key) ? key : 'en'
    }

    /**
     * One string, in the active locale, with `{name}` placeholders filled from `params`.
     *
     * The fallback chain mirrors the platform's: the active locale, then English, then the key
     * itself. The last one is for a key that exists in neither table — a hole a reader can SEE
     * rather than a silent blank.
     */
    const t = (key, params) => {
      const table = STRINGS[readLocale()] ?? STRINGS.en
      const raw = table[key] ?? STRINGS.en[key] ?? key
      if (params === undefined) return raw
      return raw.replace(/\{(\w+)\}/g, (whole, name) => (name in params ? String(params[name]) : whole))
    }

    const BUILT_IN_RECIPE_IDS = new Set([
      'deepblend.glass-ceramic', 'deepblend.glazed-cup', 'deepblend.interior-living',
      'deepblend.metal-lamp', 'deepblend.modular-speaker', 'deepblend.walnut-trivet',
    ])
    // Key translations by the authored wording so recipe locks and custom wording remain authoritative.
    const BUILT_IN_RECIPE_ENGLISH = new Map([
      ['玻璃空瓶与青釉托盘', 'Glass bottle and celadon tray'],
      ['带厚底、内壁和圆润瓶肩的透明空瓶，搭配独立瓶盖与有脚圈的青釉托盘。只调整青釉颜色、粗糙度和摄影曝光，玻璃厚壁保持不变。', 'A clear bottle with a thick base, an inner wall and rounded shoulders, with a separate cap and a footed celadon tray. Customize the glaze color, roughness and exposure. The thick glass walls stay fixed.'],
      ['带厚底、内壁和圆润瓶肩的透明空瓶，搭配独立瓶盖与有脚圈的青釉托盘。保留高反差轮廓棚拍与 1600×1200 成片档位；可调节青釉色、粗糙度、瓶盖横向摆放位置与摄影曝光。', 'A clear bottle with a thick base, inner wall and rounded shoulder, paired with a separate cap and footed celadon tray in a high-contrast studio setup up to 1600×1200. Customize the glaze color, roughness, cap X position and exposure.'],
      ['瓶盖横向位置（毫米）', 'Cap X position (mm)'],
      ['左右微调独立瓶盖与内嵌饰片的摆放位置，方便搭配构图或检视器身分离。', 'Adjust the horizontal placement of the detached cap and its ceramic insert inside the tray.'],
      ['同步调整陶瓷托盘和瓶盖饰片的釉色。', 'Change the glaze color on the ceramic tray and the cap insert together.'],
      ['青釉带把手杯', 'Glazed handled cup'],
      ['用高度、杯口外径和壁厚三个毫米参数创建带把手陶瓷杯，杯身与把手连接同步调整；保留釉色、可继续编辑的几何、原生保存和细节预览。', 'Set the height, outer rim diameter and wall thickness of a ceramic handled cup. The cup and handle joints adjust together. Inspect a detail preview and continue editing the saved Blender project.'],
      ['105 mm 青釉陶瓷杯，3 mm 壁厚，圆润杯沿与杯底，连续连接的把手；搭配胡桃木杯垫、清漆釉面微肌理与冷暖三点布光。支持尺寸与参数精细调节并完整兼容旧版工程。', 'A 105 mm celadon mug with 3 mm wall thickness, smooth rim and base, and continuous handle, seated on a walnut coaster with micro-speckle clearcoat glaze and three-point warm/cool lighting. Preserves full backward compatibility with saved projects.'],
      ['杯身高度（毫米）', 'Cup height (mm)'],
      ['杯身高度，联动把手上下连接位置与默认摄影构图。', 'Change the cup height. Both handle joints and the default framing follow.'],
      ['杯口外径（毫米）', 'Outer rim diameter (mm)'],
      ['杯口外径，联动把手截面、杯身连接尺寸与默认摄影中心。', 'Change the outer rim diameter. The handle section, body connection and default framing center follow.'],
      ['杯壁厚度（毫米）', 'Wall thickness (mm)'],
      ['杯壁厚度，保留原底厚和圆角。', 'Change the wall thickness and keep the original base thickness and corner radii.'],
      ['陶瓷釉色', 'Glaze color'],
      ['调整杯体与把手的统一釉色。', 'Change the glaze color on the body and handle together.'],
      ['调整陶瓷釉面的光泽；数值越小，表面越亮。', 'Set the gloss of the ceramic glaze. Lower values give a shinier finish.'],
      ['香槟金属桌灯', 'Champagne metal lamp'],
      ['连续旋压灯罩、沿曲面延伸的金属细纹、珐琅内衬、曲线弯臂与贴地线缆。分别调整旋压件和拉丝件的粗糙度，同步调整金属颜色与摄影曝光；灯罩外径联动金属壁与内衬，颈口保持，提供独立内衬检查相机。', 'A spun-metal shade with fine grain, an enamel liner, a curved arm and a cable resting on the floor. Adjust the spun and brushed finishes independently, and set the metal color and render exposure. The shade and liner resize together while keeping the neck in place. A detail camera shows the liner and rim.'],
      ['连续旋压灯罩、沿曲面延伸的金属细纹、暖白乳浊灯胆、石灰石肌理台面与贴地线缆；分别调整旋压与拉丝粗糙度、主金属色、灯罩外径及曝光，并兼容旧版 2.2.0 装配迁移。', 'A spun-metal shade with UV grain, warm glowing opal diffuser, textured travertine tabletop and grounded cable. Adjust spun and brushed roughness, metal color, shade diameter and exposure with full 2.2.0 placement compatibility.'],
      ['灯罩外径（毫米）', 'Shade diameter (mm)'],
      ['调整实际灯罩外径，联动金属壁和内衬；超过230毫米时后移立柱与关节并调整弯臂起段，保持颈口和灯泡。', 'Set the outer shade diameter. The metal shade and liner resize together. Above 230 mm, the upright and joint move back and the first section of the arm adjusts. The neck and bulb stay in place.'],
      ['主金属颜色', 'Metal color'],
      ['同步调整旋压件和拉丝件的金属色调。', 'Set the metal color for the spun and brushed parts together.'],
      ['旋压件粗糙度', 'Spun metal roughness'],
      ['灯罩、底座和旋钮的光泽。数值越小，反光越集中。', 'Set the finish on the shade, base and knobs. Lower values give tighter reflections.'],
      ['拉丝件粗糙度', 'Brushed metal roughness'],
      ['支架与弯臂的光泽。数值越小，反光越集中。', 'Set the finish on the support and curved arm. Lower values give tighter reflections.'],
      ['编织格栅桌面音箱', 'Woven-grille desktop speaker'],
      ['编织格栅桌面音箱，平滑经线弯折并保留真实编织间隙，带旋钮、输入键、散热开口与背面接线。通过三个毫米尺寸参数联动箱体、内腔和装配部件，保留按钮动画，并可调整外壳颜色、粗糙度和摄影曝光。', 'A desktop speaker with a woven grille, knobs, input buttons, vents and rear connectors. Three dimensions update the cabinet, cavity and fitted parts together. The button motion is kept, and the case color, roughness and exposure can be adjusted.'],
      ['编织格栅桌面音箱，全部主体组件标定精确部件追踪标签，增强背部轮廓光对比与琥珀指示灯自发光。通过三个毫米尺寸参数联动 111 个装配部件与按钮动画，保留外壳颜色、粗糙度和曝光控制。', 'A 111-part desktop speaker with explicit subject-part tracking tags, heightened rear rim contrast and warm amber LED glow. Three dimensions update the enclosure, cavity and hardware together while preserving the button animation.'],
      ['箱体宽度（mm）', 'Cabinet width (mm)'],
      ['联动外壳、内腔、前后开口与盖板；格栅、控制模块和脚垫随装配边缘移动，零件自身尺寸保持不变。', 'Resize the case, cavity, front and rear openings and covers. The grille, controls and feet move with the edges and retain their own dimensions.'],
      ['箱体深度（mm）', 'Cabinet depth (mm)'],
      ['保持内腔与外壳的深度差，前后装配面、接线和脚垫一起移动。', 'Keep the depth difference between the cavity and case. The front and rear mounts, connectors and feet move together.'],
      ['箱体高度（mm）', 'Cabinet height (mm)'],
      ['底面高度不变；联动内腔、开口、盖板及正面组件，并将顶部按钮的按压动画整体移到新顶面。', 'Keep the cabinet bottom in place while resizing the cavity, openings, covers and front assembly. The button animation moves to the new top.'],
      ['外壳颜色', 'Case color'],
      ['调整音箱外壳的颜色。', 'Change the color of the speaker case.'],
      ['调整音箱外壳的光泽；数值越大，表面越柔和。', 'Set the gloss of the speaker case. Higher values give a softer finish.'],
      ['主表面粗糙度', 'Surface roughness'],
      ['摄影曝光', 'Exposure'],
      ['调整整体画面的明暗，预览和成品同步生效。', 'Adjust the brightness of previews and final renders together.'],
      ['调整整体室内画面的明暗，预览和成品同步生效。', 'Adjust interior lighting exposure across previews and final renders together.'],
      ['胡桃木格栅垫 · Walnut trivet', 'Walnut trivet'],
      ['创建240毫米见方的胡桃木格栅垫，设置居中的横条间距和0–1毫米边缘倒角；0保留锐边。 Create a 240 mm walnut trivet with centered slats and adjustable 0–1 mm edge bevels; 0 keeps sharp edges.', 'Create a 240 mm square walnut trivet with centered slats and adjustable edge bevels from 0 to 1 mm. Set the bevel to 0 for sharp edges.'],
      ['创建240毫米见方胡桃木半榫格栅垫，升级16:9电影感构图、48帧相机环绕动画、清漆木纹浮雕与侧逆掠射光；自由调节间距与0–1毫米边缘倒角。 Create a 16:9 240 mm walnut half-lap trivet with a 48-frame camera orbit, satin wood coat, and adjustable spacing and bevels.', 'Create a 16:9 240 mm walnut half-lap trivet with a 48-frame camera orbit, satin wood clearcoat, sculpted grain bump and raking key lighting, keeping adjustable slat spacing and bevels.'],
      ['木色 · Wood tone', 'Wood tone'],
      ['表面粗糙度 · Finish roughness', 'Finish roughness'],
      ['横条间距（mm） · Slat spacing (mm)', 'Slat spacing (mm)'],
      ['边缘倒角（mm） · Edge width (mm)', 'Edge width (mm)'],
      ['0保留锐边。保存后可继续修改。 0 keeps sharp edges. Continue editing after saving.', 'Set to 0 for sharp edges. You can adjust the bevel after saving.'],
      ['暖光客厅', 'Warm living room'],
      ['带开窗墙体、橡木地板、编织地毯、亚麻沙发、胡桃木茶几、黄铜落地灯与绿植的多主体室内空间配方；默认开启 scene 多主体视觉评审，支持沙发面料、胡桃木色、墙面色调、茶几横向位置与曝光调节。', 'A multi-subject living room with a windowed wall, oak floor, boucle rug, linen sofa, walnut coffee table, brass floor lamp and plant. Uses scene review mode by default, with controls for sofa fabric, walnut tone, wall paint, table X offset, wood roughness and exposure.'],
      ['沙发面料色', 'Sofa fabric color'],
      ['调整主沙发亚麻织物与底座包布颜色。', 'Change the linen upholstery color on the sofa seat, back and base.'],
      ['胡桃木色', 'Walnut tone'],
      ['同步调整茶几、托盘、踢脚线、沙发底座木框与画框木色。', 'Set the walnut tone across the coffee table, tray, plinth, baseboard and art frame.'],
      ['墙面漆色', 'Wall paint'],
      ['调整客厅主墙面与建筑立面的暖调涂料颜色。', 'Adjust the warm plaster paint color on the interior walls.'],
      ['茶几横向位移（mm）', 'Coffee table X offset (mm)'],
      ['沿客厅横向同步移动胡桃木茶几及桌面花瓶、画册摆件，保持全部摆件与桌面接触。', 'Slide the walnut coffee table together with its vase, tray and books along X while keeping every tabletop prop seated.'],
      ['木作光泽粗糙度', 'Wood roughness'],
      ['调整胡桃木茶几与木作表面的哑光程度；数值越小越亮。', 'Set the sheen of the walnut surfaces. Lower values give a glossier finish.'],
    ])
    const recipeText = (id, authored) => readLocale() === 'en' && BUILT_IN_RECIPE_IDS.has(id)
      ? BUILT_IN_RECIPE_ENGLISH.get(authored) ?? authored : authored
    // #endregion strings

    function formatJobDuration(ms) {
      if (!Number.isFinite(ms) || ms < 0) return '—'
      const seconds = Math.round(ms / 1000)
      if (seconds < 60) return t('duration.seconds', { seconds })
      const minutes = Math.floor(seconds / 60)
      if (minutes < 60) return t('duration.minutesSeconds', { minutes, seconds: seconds % 60 })
      return t('duration.hoursMinutes', { hours: Math.floor(minutes / 60), minutes: minutes % 60 })
    }

    function jobDetailText(job) {
      if (!job || typeof job !== 'object') return ''
      const completed = job.completedFrames ?? job.progress?.completed ?? 0
      const expected = job.expectedFrames ?? job.progress?.expected ?? 0
      const frames = t('jobs.framesCount', { completed, expected })
      if (job.persistencePending === true) return t('jobs.detail.persistencePending', { frames })
      switch (job.status) {
        case 'queued': return t('jobs.detail.queued', { frames })
        case 'running': return job.estimatedRemainingMs === null || job.estimatedRemainingMs === undefined
          ? t('jobs.detail.running', { frames })
          : t('jobs.detail.runningEta', { frames, eta: formatJobDuration(job.estimatedRemainingMs) })
        case 'stopping': return t('jobs.detail.stopping', { frames })
        case 'recovering': return t('jobs.detail.recovering', { frames })
        case 'completed': return job.delivery === null || job.delivery === undefined
          ? t('jobs.detail.completed', { frames })
          : job.delivery?.kind === 'still'
            ? t('jobs.detail.deliveredStill', { frames })
            : t('jobs.detail.deliveredVideo', { frames })
        case 'failed': return t('jobs.detail.failed', { code: job.errorCode ?? t('jobs.errorUnclassified'), frames })
        case 'cancelled': return t('jobs.detail.cancelled', { frames })
        default: return job.status ? t('jobs.detail.other', { status: job.status, frames }) : (job.detail || '')
      }
    }

    function qaSummaryText(qa) {
      if (!qa || typeof qa !== 'object') return ''
      if (qa.technical && qa.visual) {
        if (!qa.technical.available && !qa.visual.available) return t('qa.summaryEmpty')
        return t('qa.summaryCounts', {
          errors: qa.technical.errorCount ?? (qa.technical.errors || []).length,
          measured: qa.visual.measuredIssueCount ?? (qa.visual.measuredIssues || []).length,
          findings: qa.visual.findingCount ?? (qa.visual.findings || []).length,
        })
      }
      return qa.summary || ''
    }

    function localizedSettingsCard(card, data) {
      if (!card) return null
      if (!data) return card
      const engines = Object.entries(data.engines || {})
        .filter(([, probe]) => probe && probe.available)
        .map(([id]) => id)
      return {
        ...card,
        statusLabel: data.installed ? t('settings.statusReady') : t('settings.statusMissing'),
        rows: [
          { label: t('settings.row.executable'), value: data.executable?.resolved ?? t('settings.value.unresolved') },
          { label: t('settings.row.configuredPath'), value: data.executable?.requested ?? '—' },
          ...(typeof data.executable?.advice === 'string' && data.executable.advice.length > 0
            ? [{ label: t('settings.row.nextStep'), value: data.executable.advice }]
            : []),
          { label: t('settings.row.version'), value: data.version ?? '—' },
          { label: t('settings.row.python'), value: data.pythonVersion ?? '—' },
          { label: t('settings.row.engines'), value: engines.length > 0 ? engines.join(', ') : t('settings.value.none') },
          { label: t('settings.row.preferredEngine'), value: data.bestAvailableEngine ?? '—' },
          {
            label: t('settings.row.gpu'),
            value: data.gpu?.available
              ? `${(data.gpu.devices || []).join(', ')}${data.gpu.preferredBackend ? ` (${data.gpu.preferredBackend})` : ''}`
              : t('settings.value.cpuOnly'),
          },
          { label: t('settings.row.importFormats'), value: (data.formats?.import || []).join(', ') || t('settings.value.none') },
          { label: t('settings.row.exportFormats'), value: (data.formats?.export || []).join(', ') || t('settings.value.none') },
          {
            label: t('settings.row.smokeTest'),
            value: data.renderSmokeTest
              ? (data.renderSmokeTest.ok
                ? t('settings.value.smokePass', { engine: data.renderSmokeTest.engine, bytes: data.renderSmokeTest.bytes })
                : (data.renderSmokeTest.error ? t('settings.value.smokeFailReason', { error: data.renderSmokeTest.error }) : t('settings.value.smokeFail')))
              : '—',
          },
        ],
      }
    }

    function jobProvenanceText(job) {
      const display = job.provenanceDisplay
      if (!display) return t('jobs.provenanceUnknown')
      if (display.uncheckedCount) return t('jobs.provenanceUnchecked', { count: display.uncheckedCount })
      const parts = display.groups.map(group => t('jobs.provenanceGroup', {
        ...group, engine: group.engine ?? '?', resolution: group.resolution ?? '?',
        samples: group.samples ?? '?', count: group.frameCount,
      }))
      if (display.moreGroups) parts.push(t('jobs.provenanceMore', { count: display.moreGroups }))
      if (display.unknownCount) parts.push(t('jobs.provenanceUnknownCount', { count: display.unknownCount }))
      if (display.missingCount) parts.push(t('jobs.provenanceMissing', { count: display.missingCount }))
      if (!parts.length) return t('jobs.provenanceUnknown')
      const details = parts.join('; ')
      return display.mixed ? t('jobs.provenanceMixed', { details }) : t('jobs.provenanceConfig', { details })
    }

    /** Observe the platform's document language only while a UI surface is mounted. */
    const localeListeners = new Set()
    let localeObserver = null
    let observedLocale = null
    function subscribeLocale(listener) {
      localeListeners.add(listener)
      if (localeObserver === null && typeof document !== 'undefined' && document.documentElement) {
        const Observer = document.defaultView?.MutationObserver
          ?? (typeof MutationObserver === 'undefined' ? null : MutationObserver)
        if (Observer) {
          observedLocale = readLocale()
          localeObserver = new Observer(() => {
            const current = readLocale()
            if (current === observedLocale) return
            observedLocale = current
            for (const notify of [...localeListeners]) notify()
          })
          localeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] })
        }
      }
      return () => {
        localeListeners.delete(listener)
        if (localeListeners.size === 0) {
          localeObserver?.disconnect()
          localeObserver = null
          observedLocale = null
        }
      }
    }

    const artisticStatusLabel = status => status === 'pass' ? t('visual.artistic.pass')
      : status === 'needs_work' ? t('visual.artistic.needs_work') : t('visual.artistic.unassessable')
    const artisticDimensionLabel = dimension => ({
      geometry: t('visual.geometry'), materials: t('visual.materials'),
      lighting: t('visual.lighting'), goalFit: t('visual.goalFit'),
    })[dimension] ?? dimension

    // §B  Vocabulary
    // =========================================================================

    /** The sidebar id, the `main` key, the settings section id and the panel marker. */
    const PANEL_ID = 'deepblend'
    /** Label shown by the sidebar entry, the settings nav and the panel title. */
    const PANEL_LABEL = 'Blender'
    /** The host API this half was written against; a mismatch is a deployment state. */
    const EXPECTED_HOST_API = 6
    const CREATION_REQUEST_PROTOCOL = 'deepblend.creation-request/v1'
    /** Polling cadence while something is live; M3 writes progress once a second. */
    const POLL_LIVE_MS = 1500
    /** Polling cadence when nothing is running. */
    const POLL_IDLE_MS = 8000

    const VIEWS = [
      { id: 'projects', stage: 0, get label() { return t('lighttable.start') } },
      { id: 'scene', stage: 2, get label() { return t('lighttable.adjust') } },
      { id: 'preview', stage: 1, get label() { return t('lighttable.result') } },
      { id: 'jobs', stage: 3, get label() { return t('lighttable.deliver') } },
      { id: 'qa', secondaryOrder: 1, label: 'QA' },
      { id: 'revisions', secondaryOrder: 0, get label() { return t('tab.revisions') } },
    ]

    /** Every DeepBlend wire tool name this package draws a card for. */
    const TOOL_CARD_KEYS = [
      'blender_capabilities', 'blender_recipe_list', 'blender_recipe_parameters', 'blender_project_create', 'blender_project_get',
      'blender_scene_get', 'blender_scene_patch', 'blender_place_on_surface', 'blender_camera_fit', 'blender_preview_render',
      'blender_scene_validate', 'blender_revision_restore', 'blender_asset_ingest',
      'blender_preview_views', 'blender_visual_review',
      'blender_visual_autofix', 'blender_final_render', 'blender_export',
      'blender_poster_compose',
      'blender_job_status', 'blender_job_cancel',
    ]

    const ROUTES = {
      state: '/deepblend/state',
      projects: '/deepblend/projects',
      capabilities: '/deepblend/capabilities',
      // The one route here that is not fetched by the panel: it is the `href` of the export link in
      // the header, so the BROWSER makes the request and writes the file. `contract/diagnostics.test.mjs`
      // holds these four paths to the route table the Host actually matches.
      diagnostics: '/deepblend/diagnostics',
      imageInputProbe: '/deepblend/readiness/image-input',
    }

    /** Route for one project's own surfaces. */
    function projectRoute(projectId, suffix) {
      return `/deepblend/projects/${encodeURIComponent(projectId)}${suffix || ''}`
    }

    /**
     * The URL an artifact is displayed from.
     *
     * The `v` parameter is the artifact's own content digest, and it is
     * load-bearing rather than decorative: a preview is an EMITTED artifact, so
     * re-rendering one replaces the bytes at the SAME path (D28). An `<img>` whose
     * `src` does not change is not re-fetched by the browser, so a panel keyed on
     * the path alone keeps showing the previous render — measured, not assumed
     * (§13.11 of the milestone status: the bytes on disk said red, the panel said
     * otherwise). The digest changes when the picture does, and the browser then
     * has no choice but to fetch it.
     *
     * @param {string} base - the artifact route prefix for this project
     * @param {{ path?: string, sha256?: string|null, bytes?: number|null }} artifact
     */
    function artifactUrl(base, artifact) {
      const path = artifact && artifact.path ? artifact.path : ''
      const version = artifact && artifact.sha256
        ? String(artifact.sha256).slice(0, 12)
        : (artifact && artifact.bytes ? `b${artifact.bytes}` : '0')
      return `${base}${path}?v=${version}`
    }

    const creationSignature = body => JSON.stringify(body, (_, value) => value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value)
    let creationKeySequence = 0
    function newCreationKey() {
      const bytes = new Uint32Array(4)
      if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(bytes)
      else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 4294967296)
      return `create-${Date.now().toString(36)}-${(++creationKeySequence).toString(36)}-${[...bytes].map(n => n.toString(16).padStart(8, '0')).join('')}`
    }
    const CREATION_DRAFT_VERSION = 'deepblend.creation-draft/v1'
    const CREATION_DRAFT_BYTES = 262144
    const creationDraftPrefix = root => `${CREATION_DRAFT_VERSION}:${encodeURIComponent(root)}:`
    const creationRecipeReference = recipe => recipe ? { id: recipe.id, version: recipe.version, digest: recipe.digest } : null
    const recipeChoiceIdentity = recipe => creationSignature(creationRecipeReference(recipe))
    const copyRecipeParameters = values => Object.fromEntries(Object.entries(values).map(([key, value]) => [key, Array.isArray(value) ? [...value] : value]))
    const validPreviewCameraId = value => typeof value === 'string' && value.length > 0 && value.length <= 128
    const previewCameraOptions = (state, source) => state.previewCameraSelectionSupported && Array.isArray(source?.previewCameraIds)
      ? source.previewCameraIds : []
    const previewCameraValid = (state, source, value) => !value || previewCameraOptions(state, source).includes(value)
    const rememberRecipeChoice = (choices, recipe, parameters, previewCameraId) => !recipe ? choices : [
      ...choices.filter(choice => recipeChoiceIdentity(choice.recipe) !== recipeChoiceIdentity(recipe)),
      { recipe: creationRecipeReference(recipe), parameters: copyRecipeParameters(parameters), ...(previewCameraId ? { previewCameraId } : {}) },
    ]
    function validRecipeChoices(choices) {
      if (choices === undefined) return true // Existing 0.3.6 browser drafts contain only their selected recipe.
      if (!Array.isArray(choices)) return false
      const seen = new Set()
      return choices.every(choice => {
        if (!choice || !choice.recipe || !validCreationRecipeReference(choice.recipe)
          || Object.keys(choice).some(key => !['recipe', 'parameters', 'previewCameraId'].includes(key))
          || (choice.previewCameraId !== undefined && !validPreviewCameraId(choice.previewCameraId))
          || !choice.parameters || typeof choice.parameters !== 'object' || Array.isArray(choice.parameters)) return false
        const key = recipeChoiceIdentity(choice.recipe)
        if (seen.has(key)) return false
        seen.add(key)
        return Object.values(choice.parameters).every(value => value === '' || Number.isFinite(value)
          || Array.isArray(value) && value.length === 3 && value.every(v => Number.isFinite(v) && v >= 0 && v <= 1))
      })
    }
    function recipeChoiceFits(recipe, parameters) {
      return Object.keys(parameters).length === recipe.parameters.length && recipe.parameters.every(parameter => {
        const value = parameters[parameter.id]
        return parameter.type === 'color' ? Array.isArray(value) && value.length === 3 && value.every(v => Number.isFinite(v) && v >= 0 && v <= 1)
          : value === '' || Number.isFinite(value)
      })
    }
    function creationDraftJson(value) {
      if (value === null || typeof value === 'string' || typeof value === 'boolean') return
      if (typeof value === 'number' && Number.isFinite(value)) return
      if (!value || typeof value !== 'object') throw new Error('Draft input is not JSON')
      for (const item of Object.values(value)) creationDraftJson(item)
    }
    function creationDraftForms(forms) {
      const snapshot = { title: forms.title, goal: forms.goal,
        recipe: creationRecipeReference(forms.recipe), recipeParameters: forms.recipeParameters,
        ...(forms.previewCameraId ? { previewCameraId: forms.previewCameraId } : {}) }
      creationDraftJson(snapshot)
      return editorClone(snapshot)
    }
    const creationRequestBody = forms => editorClone({ title: forms.title.trim(),
      goal: forms.goal.length > 0 ? forms.goal : undefined, renderPreview: Boolean(forms.recipe),
      previewCameraId: forms.recipe && forms.previewCameraId ? forms.previewCameraId : undefined,
      recipe: forms.recipe ? { ...creationRecipeReference(forms.recipe), parameters: forms.recipeParameters } : undefined })
    function validCreationRecipeReference(recipe) {
      return recipe === null || Boolean(recipe && typeof recipe === 'object' && !Array.isArray(recipe)
        && typeof recipe.id === 'string' && recipe.id && typeof recipe.version === 'string' && recipe.version
        && /^[a-f0-9]{64}$/.test(recipe.digest || ''))
    }
    function parseCreationDraft(raw, root, id) {
      try {
        if (typeof raw !== 'string' || new Blob([raw]).size > CREATION_DRAFT_BYTES) return null
        const draft = JSON.parse(raw), forms = draft.forms
        creationDraftJson(forms)
        if (draft.schemaVersion !== CREATION_DRAFT_VERSION || draft.projectsRoot !== root || draft.id !== id
          || (draft.ownerActive !== undefined && typeof draft.ownerActive !== 'boolean')
          || !Number.isFinite(Date.parse(draft.savedAt)) || !forms || typeof forms.title !== 'string'
          || typeof forms.goal !== 'string' || !validCreationRecipeReference(forms.recipe)
          || Object.keys(forms).some(key => !['title', 'goal', 'recipe', 'recipeParameters', 'previewCameraId'].includes(key))
          || (forms.previewCameraId !== undefined && (!forms.recipe || !validPreviewCameraId(forms.previewCameraId)))
          || !forms.recipeParameters || typeof forms.recipeParameters !== 'object' || Array.isArray(forms.recipeParameters)
          || !validRecipeChoices(draft.recipeChoices)) return null
        const attempt = draft.attempt
        if (attempt !== null) {
          const body = attempt?.body
          creationDraftJson(body)
          if (!attempt || typeof attempt.key !== 'string' || !attempt.key.trim() || attempt.key.length > 128 || /[\x00-\x1f\x7f]/.test(attempt.key)
            || !body || typeof body.title !== 'string' || !body.title.trim() || typeof body.renderPreview !== 'boolean'
            || (body.goal !== undefined && typeof body.goal !== 'string')
            || (body.recipe !== undefined && (!body.recipe || !validCreationRecipeReference(body.recipe)
              || !body.recipe.parameters || typeof body.recipe.parameters !== 'object' || Array.isArray(body.recipe.parameters)))
            || body.renderPreview !== Boolean(body.recipe)
            || (body.previewCameraId !== undefined && (!body.recipe || !validPreviewCameraId(body.previewCameraId)))
            || Object.keys(body).some(key => !['title', 'goal', 'recipe', 'renderPreview', 'previewCameraId'].includes(key))
            || attempt.signature !== creationSignature(body)) return null
        }
        return draft
      } catch { return null }
    }
    function creationDraftStorage(settings) {
      try { return settings.creationDraftStorage ?? globalThis.localStorage } catch { return undefined }
    }
    function readCreationDrafts(storage, root) {
      if (!root) return { entries: [], available: false }
      try {
        if (!storage || typeof storage.key !== 'function' || !Number.isSafeInteger(storage.length)) return { entries: [], available: false }
        const prefix = creationDraftPrefix(root), entries = []
        for (let index = 0; index < storage.length; index++) {
          const key = storage.key(index)
          if (typeof key !== 'string' || !key.startsWith(prefix)) continue
          const id = key.slice(prefix.length), raw = storage.getItem(key), draft = parseCreationDraft(raw, root, id)
          entries.push({ id, raw, draft })
        }
        entries.sort((a, b) => String(b.draft?.savedAt || '').localeCompare(String(a.draft?.savedAt || '')))
        return { entries, available: true }
      } catch { return { entries: [], available: false } }
    }
    const creationEnvironmentError = code => ['BLENDER_NOT_FOUND', 'RUNTIME_UNAVAILABLE', 'BLENDER_RUNTIME_UNAVAILABLE',
      'BLENDER_EXECUTABLE_NOT_EXECUTABLE', 'BLENDER_EXECUTABLE_OUTSIDE_ALLOWLIST'].includes(code)
    function creationErrorMessage(code) {
      if (code === 'UI_FETCH_FAILED' || /^HTTP_/.test(code)) return t('projects.replyMissing')
      if (code === 'BLENDER_EXECUTABLE_OUTSIDE_ALLOWLIST') return t('projects.environmentAllowlist')
      if (creationEnvironmentError(code)) return t('projects.environmentFailed')
      if (code === 'CREATION_REQUEST_CONFLICT') return t('projects.creationConflict')
      if (code === 'UI_HOST_API_STALE') return t('projects.hostNeedsRestart')
      return t('projects.creationFailed')
    }

    const imageDownloadKey = (projectId, artifact) => JSON.stringify([projectId, artifact?.path, artifact?.sha256])
    function imageDownloadValid(artifact) {
      return Boolean(artifact && typeof artifact.path === 'string' && /\.png$/i.test(artifact.path)
        && /^[a-f0-9]{64}$/i.test(artifact.sha256 || '') && Number.isSafeInteger(artifact.bytes) && artifact.bytes > 0)
    }
    function imageDownloadMessage(work) {
      switch (work.messageKey) {
        case 'download.ready': return t('download.ready', { filename: work.filename || '' })
        case 'download.changed': return t('download.changed')
        case 'download.timeout': return t('download.timeout')
        case 'download.cancelled': return t('download.cancelled')
        case 'download.unsupported': return t('download.unsupported')
        default: return t('download.failed')
      }
    }
    function imageDownloadName(projectId, artifact) {
      const label = value => String(value).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-').replace(/^[. ]+|[. ]+$/g, '').slice(0, 60) || 'image'
      return `deepblend-${label(projectId)}-${label(artifact.sourceRevision || 'preview')}-${label(artifact.mode || artifact.cameraId || artifact.kind || 'image')}${Number.isSafeInteger(artifact.frame) ? `-f${artifact.frame}` : ''}-${artifact.sha256.slice(0, 12).toLowerCase()}.png`
    }
    function savePngFile(bytes, filename) {
      const doc = typeof document === 'object' ? document : null
      if (!doc || typeof Blob !== 'function' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') throw Object.assign(new Error(t('download.unsupported')), { messageKey: 'download.unsupported' })
      const url = URL.createObjectURL(new Blob([bytes], { type: 'image/png' }))
      const link = doc.createElement('a')
      link.href = url; link.download = filename; link.hidden = true
      try { doc.body.appendChild(link); link.click() } finally {
        link.remove()
        // The browser needs the Blob until its download has started.
        setTimeout(() => URL.revokeObjectURL(url), 1000)
      }
    }
    // SHA-256 per FIPS 180-4 §6.2.2. LAN HTTP lacks SubtleCrypto; keep byte
    // verification available there without adding a framework or network call.
    // https://csrc.nist.gov/pubs/fips/180-4/upd1/final
    const SHA256_ROUNDS = [
      0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
      0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
      0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
      0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
      0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
      0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
      0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
      0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2,
    ]
    async function imageByteHash(bytes, signal, forceFallback = false) {
      const active = () => { if (signal?.aborted) throw Object.assign(new Error('cancelled'), { name: 'AbortError' }) }
      active()
      if (!forceFallback && globalThis.crypto?.subtle) {
        const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes); active()
        return Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, '0')).join('')
      }
      const padded = new Uint8Array(Math.ceil((bytes.length + 9) / 64) * 64)
      padded.set(bytes); padded[bytes.length] = 128
      const input = new DataView(padded.buffer)
      input.setUint32(padded.length - 8, Math.floor(bytes.length * 8 / 4294967296))
      input.setUint32(padded.length - 4, (bytes.length * 8) >>> 0)
      const state = [0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19]
      const words = new Uint32Array(64), rotate = (value, amount) => (value >>> amount) | (value << (32 - amount))
      for (let offset = 0; offset < padded.length; offset += 64) {
        active()
        for (let i = 0; i < 16; i++) words[i] = input.getUint32(offset + i * 4)
        for (let i = 16; i < 64; i++) {
          const a = words[i - 15], b = words[i - 2]
          words[i] = (words[i - 16] + (rotate(a,7)^rotate(a,18)^(a>>>3)) + words[i - 7] + (rotate(b,17)^rotate(b,19)^(b>>>10))) >>> 0
        }
        let [a,b,c,d,e,f,g,h] = state
        for (let i = 0; i < 64; i++) {
          const first = (h + (rotate(e,6)^rotate(e,11)^rotate(e,25)) + ((e&f)^((~e)&g)) + SHA256_ROUNDS[i] + words[i]) >>> 0
          const second = ((rotate(a,2)^rotate(a,13)^rotate(a,22)) + ((a&b)^(a&c)^(b&c))) >>> 0
          h=g;g=f;f=e;e=(d+first)>>>0;d=c;c=b;b=a;a=(first+second)>>>0
        }
        const round = [a,b,c,d,e,f,g,h]
        for (let i = 0; i < 8; i++) state[i] = (state[i] + round[i]) >>> 0
        if (offset && offset % 65536 === 0) await new Promise(resolve => setTimeout(resolve, 0))
      }
      active()
      return state.map(value => value.toString(16).padStart(8, '0')).join('')
    }
    async function verifiedPngBytes(response, artifact, signal) {
      const fail = key => { throw Object.assign(new Error(t(key)), { messageKey: key }) }
      const active = () => { if (signal.aborted) throw Object.assign(new Error('cancelled'), { name: 'AbortError' }) }
      active()
      if (!response.ok || response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'image/png') {
        await response.body?.cancel?.().catch(() => {})
        fail('download.failed')
      }
      const length = response.headers.get('content-length')
      if (length !== null && Number(length) !== artifact.bytes) { await response.body?.cancel?.(); fail('download.changed') }
      let bytes
      if (response.body?.getReader) {
        const reader = response.body.getReader(), chunks = []
        let received = 0
        const abort = () => { void reader.cancel().catch(() => {}) }
        signal.addEventListener('abort', abort, { once: true })
        try {
          for (;;) {
            const item = await reader.read(); active()
            if (item.done) break
            received += item.value.byteLength
            if (received > artifact.bytes) { await reader.cancel(); fail('download.changed') }
            chunks.push(item.value)
          }
        } catch (error) { await reader.cancel().catch(() => {}); throw error }
        finally { signal.removeEventListener('abort', abort); reader.releaseLock() }
        if (received !== artifact.bytes) fail('download.changed')
        bytes = new Uint8Array(received)
        let offset = 0
        for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength }
      } else {
        bytes = new Uint8Array(await response.arrayBuffer()); active()
        if (bytes.byteLength !== artifact.bytes) fail('download.changed')
      }
      const signature = [137, 80, 78, 71, 13, 10, 26, 10]
      if (bytes.length < 24 || !signature.every((byte, index) => bytes[index] === byte)) fail('download.changed')
      if (Number.isSafeInteger(artifact.width) && Number.isSafeInteger(artifact.height)) {
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
        if (view.getUint32(16) !== artifact.width || view.getUint32(20) !== artifact.height) fail('download.changed')
      }
      const hash = await imageByteHash(bytes, signal)
      active()
      if (hash !== artifact.sha256.toLowerCase()) fail('download.changed')
      return bytes
    }

    /** Short "when was this produced" for an artifact, or null. */
    function artifactTime(artifact) {
      const at = artifact && artifact.at ? artifact.at : null
      return at === null ? null : formatTime(at)
    }

    // =========================================================================
    // §C  Styles. Injected once per document, the way the shipped plugins do it:
    //     one <style> tagged with this package, deduped by querySelector.
    // =========================================================================

    // Existing project mark: deepblend/docs/brand/logo.svg (MIT), embedded for offline loading.
    const BRAND_MARK = 'data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%22512%22%20height%3D%22512%22%20viewBox%3D%220%200%20512%20512%22%20role%3D%22img%22%20aria-label%3D%22DeepBlend%20Studio%20logo%22%3E%0A%20%20%3Ctitle%3EDeepBlend%20Studio%3C%2Ftitle%3E%0A%20%20%3Cdefs%3E%0A%20%20%20%20%3ClinearGradient%20id%3D%22mark%22%20x1%3D%220.1%22%20y1%3D%220%22%20x2%3D%220.85%22%20y2%3D%221%22%3E%0A%20%20%20%20%20%20%3Cstop%20offset%3D%220%22%20stop-color%3D%22%23FFC078%22%2F%3E%0A%20%20%20%20%20%20%3Cstop%20offset%3D%220.45%22%20stop-color%3D%22%23F2802A%22%2F%3E%0A%20%20%20%20%20%20%3Cstop%20offset%3D%221%22%20stop-color%3D%22%23C85C08%22%2F%3E%0A%20%20%20%20%3C%2FlinearGradient%3E%0A%20%20%3C%2Fdefs%3E%0A%20%20%3Crect%20width%3D%22512%22%20height%3D%22512%22%20rx%3D%22112%22%20fill%3D%22url%28%23mark%29%22%2F%3E%0A%20%20%3Cg%20stroke%3D%22%23FFFFFF%22%20stroke-width%3D%2211%22%20stroke-linejoin%3D%22round%22%20stroke-linecap%3D%22round%22%3E%0A%20%20%20%20%3Cpath%20d%3D%22M256%20106%20L386%20181%20L386%20331%20L256%20406%20L126%20331%20L126%20181%20Z%22%20fill%3D%22%23FFFFFF%22%20fill-opacity%3D%220.14%22%2F%3E%0A%20%20%20%20%3Cpath%20d%3D%22M256%20106%20L386%20181%20L256%20256%20L126%20181%20Z%22%20fill%3D%22%23FFFFFF%22%20fill-opacity%3D%220.34%22%20stroke%3D%22none%22%2F%3E%0A%20%20%20%20%3Cpath%20d%3D%22M256%20256%20L126%20181%20L126%20331%20L256%20406%20Z%22%20fill%3D%22%237A3200%22%20fill-opacity%3D%220.16%22%20stroke%3D%22none%22%2F%3E%0A%20%20%20%20%3Cpath%20d%3D%22M256%20256%20L386%20181%20L386%20331%20L256%20406%20Z%22%20fill%3D%22%235C2400%22%20fill-opacity%3D%220.22%22%20stroke%3D%22none%22%2F%3E%0A%20%20%20%20%3Cpath%20d%3D%22M256%20106%20L386%20181%20L386%20331%20L256%20406%20L126%20331%20L126%20181%20Z%22%20fill%3D%22none%22%20opacity%3D%220.93%22%2F%3E%0A%20%20%20%20%3Cpath%20d%3D%22M256%20256%20L256%20106%20M256%20256%20L386%20331%20M256%20256%20L126%20331%22%20fill%3D%22none%22%20opacity%3D%220.93%22%2F%3E%0A%20%20%3C%2Fg%3E%0A%3C%2Fsvg%3E%0A'

    const CSS = `
.db-root{container-type:inline-size;container-name:deepblend;--db-good:#23704e;--db-warn:#946109;--db-bad:#b0303c;--db-input-border:#8492a5;--db-accent:#295bc8;--db-accent-soft:#e8eefc;--db-canvas:var(--dsw-alias-bg-layer-1);--db-surface:var(--dsw-alias-bg-layer-1);--db-border:var(--dsw-alias-border-l1);--db-fill:var(--dsw-alias-fill-l2);--db-text:var(--dsw-alias-label-primary);--db-subtle:var(--dsw-alias-label-secondary);--db-muted:var(--dsw-alias-label-secondary);display:flex;flex-direction:column;height:100%;min-height:0;min-width:0;background:var(--db-canvas);color:var(--db-text);font:14px/1.55 var(--dsw-font-sans,ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif)}
.db-root[data-theme=light],.db-root[data-theme=system]{color-scheme:light;--db-canvas:#f4f6fa;--db-surface:#fff;--db-border:#d8dee8;--db-fill:#edf1f7;--db-text:#20252e;--db-subtle:#47566a;--db-muted:#58677c}
.db-root[data-theme=dark]{color-scheme:dark;--db-canvas:#10151d;--db-surface:#19212d;--db-border:#334155;--db-fill:#253142;--db-text:#edf2f8;--db-subtle:#c2ccda;--db-muted:#a2afc1;--db-good:#77c9a0;--db-warn:#efbc73;--db-bad:#ff979c;--db-input-border:#657692;--db-accent:#96b6ff;--db-accent-soft:#263b62}
.db-root *{box-sizing:border-box}
.db-head{display:flex;align-items:center;gap:12px;padding:14px 20px;border-bottom:1px solid var(--db-border,var(--dsw-alias-border-l1));background:var(--db-surface,var(--dsw-alias-bg-layer-1));flex:none;flex-wrap:wrap}
.db-brand{display:flex;align-items:center;gap:10px;flex:none}
.db-logo{width:34px;height:34px;border-radius:9px}
.db-title{margin:0;font-size:16px;font-weight:650;line-height:1.25;letter-spacing:-.3px}
.db-brand small{display:block;font-size:11px;color:var(--db-muted);margin-top:3px}
.db-project-context{display:flex;align-items:center;gap:8px;min-width:0;max-width:35%;padding-left:16px;border-left:1px solid var(--db-border)}
.db-project-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600}
.db-head-actions{display:flex;align-items:center;gap:8px;margin-left:auto;flex-wrap:wrap}
.db-theme{width:auto!important;min-width:94px}
.db-muted{color:var(--db-muted,var(--dsw-alias-label-secondary))}
.db-mono{font-family:var(--dsw-font-mono,ui-monospace,monospace)}
.db-nav{display:flex;gap:6px;padding:8px 20px;border-bottom:1px solid var(--db-border);background:var(--db-surface);flex:none;overflow-x:auto;scrollbar-width:thin}
.db-nav button{background:transparent;border:1px solid transparent;border-radius:7px;color:var(--db-subtle);cursor:pointer;font:inherit;min-height:34px;padding:6px 14px;white-space:nowrap;flex:none}
.db-nav button:hover{background:var(--db-fill);color:var(--db-text)}
.db-nav button[data-active=true]{background:var(--db-accent-soft);border-color:var(--db-accent);color:var(--db-accent);font-weight:650}
.db-tabs{display:flex;gap:8px;padding:2px 0 12px;flex:none;flex-wrap:wrap;align-items:center}
.db-body{flex:1;min-height:0;overflow:auto;padding:20px 24px 32px;scrollbar-width:thin;scrollbar-color:var(--db-border) transparent;scroll-padding:16px}
.db-body>[data-view],.db-body>.db-guide{max-width:1440px;margin-left:auto;margin-right:auto}
.db-card{background:var(--db-surface,var(--dsw-alias-bg-layer-1));border:1px solid var(--db-border,var(--dsw-alias-border-l1));border-radius:12px;padding:16px 18px;margin-bottom:14px;min-width:0}
.db-card h4{margin:0 0 12px;font-size:14px;font-weight:650;color:var(--db-text,var(--dsw-alias-label-primary))}
.db-card h5{margin:10px 0 8px;font-size:13px;font-weight:650}
.db-card p{margin:8px 0 12px}
.db-row{display:flex;gap:12px;align-items:baseline;padding:4px 0;line-height:20px}
.db-row>span:first-child{color:var(--db-muted,var(--dsw-alias-label-tertiary));flex:none;min-width:90px}
.db-row>span:last-child{min-width:0;overflow-wrap:anywhere;font-family:var(--dsw-font-mono);font-size:12px}
.db-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;background:var(--db-fill,var(--dsw-alias-fill-l2));border:1px solid var(--db-border,var(--dsw-alias-border-l1));border-radius:7px;color:var(--db-text,var(--dsw-alias-label-primary));cursor:pointer;font:inherit;font-size:12px;min-height:34px;padding:6px 12px;text-decoration:none;line-height:1.4}
.db-btn:hover:not(:disabled):not([data-tone=primary]){border-color:var(--db-accent,var(--dsw-alias-brand-primary));background:var(--db-accent-soft,var(--dsw-alias-fill-l2))}
.db-btn:active:not(:disabled){filter:brightness(.95)}
.db-btn:disabled{opacity:.48;cursor:not-allowed}
.db-btn[data-tone=primary]{background:var(--db-accent,var(--dsw-alias-brand-primary,#3b6ef5));border-color:transparent;color:#fff;font-weight:650}
.db-root[data-theme=dark] .db-btn[data-tone=primary]{color:#14213b}
.db-btn[data-tone=danger]{color:var(--db-bad,var(--dsw-alias-label-error,#d13438))}
.db-btn[aria-pressed=true]{border-color:var(--db-accent);background:var(--db-accent-soft);color:var(--db-accent)}
.db-root :is(button,a,input,select,textarea,summary):focus-visible{outline:2px solid var(--db-accent);outline-offset:3px}
.db-input,.db-area{background:var(--db-surface,var(--dsw-alias-bg-layer-1));border:1px solid var(--db-input-border,var(--dsw-alias-border-l1));border-radius:7px;color:inherit;font:inherit;font-size:13px;min-height:34px;padding:7px 10px;width:100%;box-sizing:border-box}
.db-input:hover,.db-area:hover{border-color:var(--db-muted,var(--dsw-alias-label-secondary))}
.db-input:disabled,.db-area:disabled{opacity:.55;background:var(--db-fill,var(--dsw-alias-fill-l2));cursor:not-allowed}
.db-area{font-family:var(--dsw-font-mono);min-height:150px;white-space:pre;overflow:auto}
.db-inline{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.db-inline>label{display:flex;flex-direction:column;gap:5px;min-width:0}
.db-number-control{display:flex;flex-direction:column;gap:4px;min-width:0;max-width:160px}
.db-input[aria-invalid=true]{border-color:var(--db-bad,var(--dsw-alias-label-error));background:var(--db-surface)}
.db-field-feedback{font:11px/1.4 var(--dsw-font-sans,system-ui,sans-serif);color:var(--db-bad,var(--dsw-alias-label-error));white-space:normal}
.db-field{display:flex;flex-direction:column;gap:6px;min-width:0;font-size:12px;font-weight:550}
.db-field .db-input{font-weight:400}
.db-badge{display:inline-flex;align-items:center;border-radius:5px;font-size:11px;line-height:18px;padding:2px 7px;border:1px solid var(--db-border,var(--dsw-alias-border-l1));color:var(--db-subtle,var(--dsw-alias-label-secondary));white-space:nowrap}
.db-badge[data-tone=ok]{color:var(--db-good,var(--dsw-alias-label-success,#2f9e44));border-color:currentColor}
.db-badge[data-tone=warn]{color:var(--db-warn,var(--dsw-alias-label-warning,#b8791b));border-color:currentColor}
.db-badge[data-tone=bad]{color:var(--db-bad,var(--dsw-alias-label-error,#d13438));border-color:currentColor}
.db-badge[data-tone=live]{color:var(--db-accent,var(--dsw-alias-brand-primary));border-color:currentColor}
.db-bar{background:var(--db-fill,var(--dsw-alias-fill-l2));border-radius:999px;height:7px;overflow:hidden;width:100%;margin:8px 0}
.db-bar>i{background:var(--db-accent,var(--dsw-alias-brand-primary));display:block;height:100%}
.db-list{list-style:none;margin:0;padding:0}
.db-list>li{border-bottom:1px solid var(--db-border,var(--dsw-alias-border-l1));padding:10px 0}
.db-list>li:last-child{border-bottom:0}
.db-kind{color:var(--db-muted,var(--dsw-alias-label-tertiary));min-width:96px;display:inline-block}
.db-error{background:var(--db-surface,var(--dsw-alias-bg-layer-1));border:1px solid var(--db-bad,var(--dsw-alias-label-error,#d13438));border-radius:9px;color:var(--db-bad,var(--dsw-alias-label-error,#d13438));padding:12px 14px;margin-bottom:12px;white-space:pre-wrap;overflow-wrap:anywhere}
.db-grid{display:grid;gap:14px;grid-template-columns:repeat(auto-fit,minmax(min(100%,300px),1fr))}
.db-shot{background:var(--db-surface,var(--dsw-alias-bg-layer-1));border:1px solid var(--db-border,var(--dsw-alias-border-l1));border-radius:12px;padding:12px;min-width:0}
.db-shot img{display:block;width:100%;height:auto;border-radius:8px;background:#0d1117}
.db-shot h5{margin:0 0 10px;font-size:13px;font-weight:600}
.db-chip{display:inline-flex;align-items:center;gap:6px;background:transparent;border:0;border-radius:7px;color:var(--db-subtle,var(--dsw-alias-label-secondary));cursor:pointer;font:inherit;font-size:12px;padding:6px 8px}
.db-chip:hover{background:var(--db-fill,var(--dsw-alias-fill-l2));color:var(--db-text,var(--dsw-alias-label-primary))}
.db-dot{width:7px;height:7px;border-radius:50%;background:var(--db-muted,var(--dsw-alias-label-tertiary));display:inline-block}
.db-dot[data-tone=live]{background:var(--db-accent,var(--dsw-alias-brand-primary))}
.db-dot[data-tone=ok]{background:var(--dsw-alias-label-success,#2f9e44)}
.db-dot[data-tone=bad]{background:var(--dsw-alias-label-error,#d13438)}
.db-kv{display:grid;grid-template-columns:auto minmax(0,1fr);gap:7px 14px;font-size:12px;margin:0}
.db-kv dt{color:var(--db-muted,var(--dsw-alias-label-secondary))}
.db-kv dd{margin:0;font-family:var(--dsw-font-mono);overflow-wrap:anywhere}
.db-pre{background:var(--db-fill,var(--dsw-alias-bg-layer-1));border-radius:8px;font-family:var(--dsw-font-mono);font-size:11px;margin:8px 0 0;max-height:200px;overflow:auto;padding:12px;white-space:pre-wrap}
.db-root details>summary{cursor:pointer;min-height:34px;padding:6px 0;font-weight:550;color:var(--db-subtle)}
.db-root details[open]>summary{margin-bottom:8px;color:var(--db-text)}
.db-guide{padding:12px 16px}
.db-guide-top{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
.db-guide-top>strong{font-size:12px;flex:none}
.db-guide .db-btn{min-height:30px;padding:5px 9px;font-size:11px}
.db-guide-notes{font-size:12px;margin-top:5px}
.db-guide-notes>summary{font-size:11px;min-height:26px!important;padding:4px 0!important;font-weight:400!important}
.db-guide-notes p{margin:4px 0 8px}
.db-create-footer{position:sticky;bottom:0;z-index:2;background:var(--db-surface);border-top:1px solid var(--db-border);display:grid;grid-template-columns:minmax(140px,1fr) minmax(160px,1.2fr) auto;gap:12px;align-items:end;margin:16px -18px -16px;padding:14px 18px;border-radius:0 0 12px 12px;box-shadow:0 -5px 18px #00000008}
.db-create-footer .db-btn{min-height:36px}.db-create-actions{display:grid;grid-template-columns:minmax(88px,1fr) auto;align-items:end;gap:12px}.db-assembly-actions{margin-top:10px}@media(max-width:340px){.db-create-actions{grid-template-columns:minmax(0,1fr)}}
.db-recipes{margin-bottom:16px}
.db-recipe-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:14px;margin-top:14px}
.db-recipe{display:flex;flex-direction:column;gap:8px;min-width:0;border:1px solid var(--db-border);border-radius:10px;padding:12px;background:var(--db-surface)}
.db-recipe[data-selected=true]{border-color:var(--db-accent);box-shadow:0 0 0 1px var(--db-accent);background:var(--db-accent-soft)}
.db-recipe img{display:block;width:100%;aspect-ratio:4/3;object-fit:contain;border-radius:7px;background:#10151d}
.db-recipe h5{margin:2px 0;font-size:13px}
.db-recipe p{margin:0;font-size:12px}
.db-recipe .db-btn{margin-top:auto;align-self:stretch}
.db-recipe-description{line-height:1.6}
.db-recipe-license{font-size:10px!important}
.db-recipe-parameters{margin-top:16px;padding:14px;border:1px solid var(--db-border);border-radius:9px}
.db-recipe-parameters legend{font-size:12px;font-weight:600;padding:0 6px}
.db-recipe-parameters .db-inline{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));margin-top:12px}
.db-recipe-parameters label{padding:8px;background:var(--db-fill);border-radius:7px}
.db-recipe-parameters input[type=color]{height:34px;width:64px;border:1px solid var(--db-border);border-radius:6px;padding:3px;background:var(--db-surface)}
.db-placement-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;margin-block:12px}
.db-placement-grid .db-field{display:grid;gap:6px;align-content:start;min-width:0}
.db-placement-grid input{min-width:0}
.db-storage{margin-top:8px;font-size:11px;overflow-wrap:anywhere}
.db-scene-layout{display:grid;grid-template-columns:minmax(220px,300px) minmax(0,1fr);gap:20px;align-items:start}
.db-scene-outline{min-width:0;position:sticky;top:0;max-height:calc(100dvh - 180px);overflow:auto;scrollbar-width:thin;scrollbar-color:var(--db-border) transparent}
.db-scene-outline>.db-grid{display:block}
.db-scene-outline .db-card{padding:12px 14px}
.db-scene-outline .db-kind{min-width:0;display:inline;margin:0 6px}
.db-scene-outline .db-list>li>div{overflow-wrap:anywhere;font-size:12px}
.db-scene-inspector{min-width:0}
.db-notice{border:1px solid var(--db-border);background:var(--db-fill,var(--dsw-alias-fill-l2));border-radius:6px;padding:9px 12px;color:var(--db-text,var(--dsw-alias-label-primary))}
.db-editor-actions{position:sticky;bottom:0;z-index:2;background:var(--db-surface);border-top:1px solid var(--db-border);margin:16px -18px -16px;padding:12px 18px;border-radius:0 0 12px 12px;box-shadow:0 -5px 18px #00000008}
@media(prefers-color-scheme:dark){.db-root[data-theme=system]{color-scheme:dark;--db-accent:#96b6ff;--db-accent-soft:#263b62;--db-canvas:#10151d;--db-surface:#19212d;--db-border:#334155;--db-fill:#253142;--db-text:#edf2f8;--db-subtle:#c2ccda;--db-muted:#a2afc1;--db-good:#77c9a0;--db-warn:#efbc73;--db-bad:#ff979c;--db-input-border:#657692}.db-root[data-theme=system] .db-btn[data-tone=primary]{color:#14213b}}
@media(max-width:1000px){.db-recipe-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.db-head{padding:12px 16px}.db-body{padding:16px}.db-project-context{max-width:45%}.db-scene-layout{grid-template-columns:minmax(190px,240px) minmax(0,1fr);gap:14px}}
@media(max-width:700px){.db-scene-layout{grid-template-columns:minmax(0,1fr)}.db-scene-outline{position:static;max-height:none;overflow:visible}.db-scene-outline>.db-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr))}.db-project-context{max-width:100%;border-left:0;padding-left:0}.db-head-actions{margin-left:0;width:100%}.db-head-actions .db-theme{margin-left:auto}.db-head{gap:8px}.db-nav{padding:8px 12px}.db-create-footer{grid-template-columns:1fr 1fr}.db-create-footer .db-btn{grid-column:1/-1}.db-card{padding:14px}.db-body{padding:12px}.db-create-footer{margin:14px -14px -14px;padding:12px 14px}}
@media(max-width:440px){.db-recipe-grid{grid-template-columns:minmax(0,1fr)}.db-create-footer{position:static;grid-template-columns:minmax(0,1fr)}.db-scene-outline>.db-grid{grid-template-columns:minmax(0,1fr)}.db-badge[data-badge=unsaved]{white-space:normal}.db-nav button{padding:6px 10px}.db-head{padding:10px 12px}.db-body{padding-top:8px}.db-tabs{gap:6px;padding:0 0 6px}}
@container deepblend (max-width:1000px){.db-recipe-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.db-head{padding:12px 16px}.db-body{padding:16px}.db-project-context{max-width:45%}.db-scene-layout{grid-template-columns:minmax(190px,240px) minmax(0,1fr);gap:14px}}
@container deepblend (max-width:700px){.db-scene-layout{grid-template-columns:minmax(0,1fr)}.db-scene-outline{position:static;max-height:none;overflow:visible}.db-scene-outline>.db-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr))}.db-project-context{max-width:100%;border-left:0;padding-left:0}.db-head-actions{margin-left:0;width:100%}.db-head-actions .db-theme{margin-left:auto}.db-head{gap:8px}.db-nav{padding:8px 12px}.db-create-footer{grid-template-columns:1fr 1fr}.db-create-footer .db-btn{grid-column:1/-1}.db-card{padding:14px}.db-body{padding:12px}.db-create-footer{margin:14px -14px -14px;padding:12px 14px}}
@container deepblend (max-width:440px){.db-recipe-grid{grid-template-columns:minmax(0,1fr)}.db-create-footer{position:static;grid-template-columns:minmax(0,1fr)}.db-scene-outline>.db-grid{grid-template-columns:minmax(0,1fr)}.db-badge[data-badge=unsaved]{white-space:normal}.db-nav button{padding:6px 10px}.db-head{padding:10px 12px}.db-body{padding-top:8px}.db-tabs{gap:6px;padding:0 0 6px}}
@media(pointer:coarse){.db-root .db-btn,.db-root .db-input,.db-nav button{min-height:42px}}
@media(prefers-reduced-motion:reduce){.db-root *{scroll-behavior:auto!important;transition:none!important}}
.db-root{--db-radius:8px;--db-space:16px;--db-motion:180ms;caret-color:var(--db-accent);font-variant-numeric:tabular-nums}
.db-root ::selection{background:var(--db-accent-soft);color:var(--db-text)}
.db-root a{text-underline-offset:.2em}
.db-head{padding:12px 24px;gap:16px;flex-wrap:nowrap}
.db-logo{width:28px;height:28px;border-radius:6px}
.db-title{font-size:15px;letter-spacing:-.02em;white-space:nowrap}
.db-head-actions{gap:6px;flex-wrap:nowrap}
.db-project-switch{min-width:100px;max-width:280px;flex:1}
.db-project-switch .db-input{background:transparent;border-color:transparent;font-weight:600}
.db-nav{padding:0 24px;gap:24px;align-items:center;justify-content:space-between;overflow:visible}
.db-journey,.db-secondary-nav{display:flex;gap:4px;min-width:0}
.db-nav button{border-radius:0;border:0;border-bottom:2px solid transparent;min-height:46px;padding:10px 18px;font-size:13px}
.db-nav button[data-active=true]{background:transparent;border-color:var(--db-accent);color:var(--db-accent)}
.db-secondary-nav button{color:var(--db-muted);font-size:12px;padding:10px}
.db-nav button:disabled{opacity:.42;cursor:not-allowed}
.db-body{padding:24px;scroll-padding:24px}
.db-body>[data-view],.db-body>.db-lighttable{max-width:1680px;margin-inline:auto}
.db-card{border-radius:var(--db-radius);box-shadow:none}
.db-card .db-card{border:0;border-top:1px solid var(--db-border);border-radius:0;padding-inline:0;background:transparent}
.db-btn{min-height:36px;border-radius:6px;font-size:13px;transition:background var(--db-motion) ease-out,border-color var(--db-motion) ease-out}
.db-input,.db-area{border-radius:6px;font-size:14px;min-height:38px}
.db-btn[data-tone=primary]{box-shadow:none}
.db-notice{border-left-width:1px;border-radius:6px}
.db-sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap;border:0}
.db-utility-menu{position:relative;flex:none}
.db-utility-menu>summary{font-size:12px;min-height:36px!important;padding:8px!important;white-space:nowrap}
.db-utility-content{position:absolute;right:0;top:calc(100% + 8px);z-index:20;width:240px;background:var(--db-surface);border:1px solid var(--db-border);border-radius:8px;padding:16px;display:grid;gap:14px}
.db-host-warning{margin:0;padding:8px 24px;color:var(--db-warn);background:var(--db-surface);font-size:12px}
.db-lighttable{display:grid;grid-template-columns:minmax(0,1fr) minmax(320px,360px);gap:28px;align-items:start}
.db-lighttable-stage{min-width:0;position:sticky;top:0}
.db-result-heading{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:16px;min-height:45px}
.db-result-heading h2{font-size:20px;line-height:1.3;letter-spacing:-.02em;margin:0 0 3px;font-weight:650;overflow-wrap:anywhere}
.db-result-source{font-size:12px;color:var(--db-muted)}
.db-result-mat{--db-result-image-height:clamp(240px,calc(100dvh - 550px),560px);display:flex;align-items:center;justify-content:center;background:var(--db-fill);min-height:240px;height:clamp(220px,calc(100dvh - 550px),560px);overflow:hidden;border-radius:6px}
.db-result-image{display:block;width:auto;height:auto;max-width:100%;max-height:100%;object-fit:contain}
.db-result-empty{max-width:40ch;text-align:center;padding:32px;color:var(--db-muted)}
.db-result-empty h3{font-size:17px;color:var(--db-text);margin:0 0 12px;font-weight:600}
.db-result-empty p{margin:0;font-size:13px}
.db-result-caption{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-top:12px;font-size:12px;flex-wrap:wrap}
.db-image-details{font-size:12px;margin-top:8px;overflow-wrap:anywhere}
.db-image-details>summary{font-size:12px;font-weight:400!important;min-height:28px!important}
.db-image-details code{font-size:11px;overflow-wrap:anywhere}
.db-filmstrip-heading{display:flex;align-items:center;justify-content:space-between;margin:12px 0 8px;gap:12px}
.db-filmstrip-heading h3{font-size:13px;margin:0;font-weight:600}
.db-filmstrip-heading .db-btn{border-color:transparent;background:transparent;font-size:12px;min-height:28px;padding:4px 0}
.db-filmstrip{display:grid;grid-template-columns:repeat(6,minmax(0,110px));gap:10px}
.db-film-frame{display:flex;flex-direction:column;min-width:0;background:transparent;border:1px solid transparent;border-radius:5px;padding:4px;cursor:pointer;color:var(--db-muted);font:inherit;text-align:left;transition:border-color 180ms ease-out,background-color 180ms ease-out}
.db-film-frame img,.db-film-empty{width:100%;aspect-ratio:4/3;object-fit:cover;border-radius:3px;background:var(--db-fill)}
.db-film-frame img{display:block}
.db-film-empty{display:flex;align-items:center;justify-content:center;font-size:10px;text-align:center;padding:6px}
.db-film-frame:hover{background:var(--db-surface)}
.db-film-frame[aria-pressed=true]{border-color:var(--db-accent);color:var(--db-accent);background:var(--db-surface)}
.db-film-caption{display:flex;gap:4px;justify-content:space-between;font-size:11px;padding-top:5px;flex-wrap:wrap}
.db-context-pane{min-width:0;max-height:calc(100dvh - 165px);overflow:auto;scrollbar-width:thin;scrollbar-color:var(--db-border) transparent;padding:0 4px 24px 0;scroll-padding:16px}
.db-context-heading{margin-bottom:20px}
.db-context-heading h2{font-size:17px;line-height:1.3;margin:0 0 8px;font-weight:650}
.db-context-heading p{color:var(--db-muted);font-size:12px;max-width:44ch;margin:0}
.db-context-pane .db-card{border:0;border-bottom:1px solid var(--db-border);border-radius:0;background:transparent;padding:0 0 20px;margin-bottom:20px}
.db-context-pane .db-card h4{font-size:14px}
.db-context-pane .db-inline{gap:8px}
.db-context-pane .db-tabs{gap:8px}
.db-context-pane .db-scene-layout{display:block}
.db-context-pane .db-scene-outline{position:static;max-height:none;overflow:visible;border-block:1px solid var(--db-border);margin-bottom:16px}
.db-context-pane .db-scene-outline>.db-grid{display:block;max-height:320px;overflow:auto;scrollbar-width:thin}
.db-context-pane .db-scene-inspector{display:block}
.db-context-pane .db-grid{grid-template-columns:minmax(0,1fr)}
.db-context-pane .db-editor-actions{position:static;margin:16px 0 0;padding:12px 0;border-radius:0;box-shadow:none}
.db-context-pane .db-area{min-height:180px}
.db-context-pane .db-row{flex-wrap:wrap;gap:4px 12px}
.db-context-pane .db-kv{grid-template-columns:minmax(80px,auto) minmax(0,1fr)}
.db-tool-disclosure{border-top:1px solid var(--db-border);padding-top:8px;margin-top:16px}
.db-guide{margin-top:20px;border-top:1px solid var(--db-border);padding:10px 0;font-size:12px}
.db-guide-top{display:block;padding-top:8px}
.db-guide-top>.db-inline{margin-top:10px}
.db-guide .db-guide-notes{border:0}
.db-history-context{display:grid;gap:12px;font-size:13px}
.db-history-context p{margin:0 0 8px;color:var(--db-muted)}
.db-lighttable--comparison{grid-template-columns:minmax(0,1fr)}
.db-lighttable--comparison .db-lighttable-stage{position:static}
.db-lighttable--comparison .db-context-pane{max-height:none;overflow:visible}
.db-lighttable--comparison .db-context-pane .db-grid{grid-template-columns:repeat(2,minmax(0,1fr))}
.db-lighttable-stage--compact .db-filmstrip{display:flex;overflow:auto}
.db-lighttable-stage--compact .db-film-frame{width:110px;flex:none}
.db-project-create{max-width:1120px;margin-inline:auto;padding:30px;border:0;background:transparent}
.db-start-title{margin:0 0 12px;font-size:28px;line-height:1.25;letter-spacing:-.025em;font-weight:650;text-wrap:balance}
.db-start-intro{max-width:65ch;color:var(--db-muted);margin:0 0 28px!important;font-size:14px}
.db-project-create>.db-muted{display:none}
.db-project-create .db-recipes{margin-top:24px}
.db-recipe-grid{gap:16px}
.db-recipe{padding:0 0 14px;border-radius:8px;overflow:hidden;border:0;background:var(--db-surface)}
.db-recipe img{border-radius:0;aspect-ratio:4/3}
.db-recipe h5,.db-recipe p,.db-recipe>.db-btn{margin-inline:14px}
.db-recipe .db-btn{margin-top:auto}
.db-recipe[data-selected=true]{box-shadow:none;outline:2px solid var(--db-accent);outline-offset:2px;background:var(--db-surface)}
.db-create-footer{position:static;border-radius:8px;margin:24px 0 0;padding:20px;background:var(--db-surface);border:0;box-shadow:none}
.db-project-list{max-width:1060px;margin:36px auto 0;border:0;border-top:1px solid var(--db-border);border-radius:0;background:transparent;padding:24px 0}
.db-project-list .db-list{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));column-gap:28px}
.db-loading{max-width:1200px;margin-inline:auto;width:100%}
.db-loading-stage{height:48dvh;min-height:240px;background:var(--db-fill);border-radius:6px}
.db-loading-line{height:36px;background:var(--db-fill);max-width:360px;margin-top:16px;border-radius:6px}
@media(max-width:1000px){.db-lighttable{grid-template-columns:minmax(0,1fr) 320px;gap:20px}.db-head{padding:12px 16px}.db-nav{padding-inline:16px}.db-project-create{padding:20px}.db-journey button{padding-inline:12px}.db-result-mat{min-height:240px}.db-filmstrip{grid-template-columns:repeat(3,minmax(0,110px))}}
@container deepblend (max-width:1000px){.db-lighttable{grid-template-columns:minmax(0,1fr) 320px;gap:20px}.db-head{padding:12px 16px}.db-nav{padding-inline:16px}.db-project-create{padding:20px}.db-journey button{padding-inline:12px}.db-result-mat{min-height:240px}.db-filmstrip{grid-template-columns:repeat(3,minmax(0,110px))}}
@media(max-width:760px){.db-head{flex-wrap:wrap;gap:10px}.db-project-switch{max-width:none}.db-head-actions{margin-left:0;width:100%;justify-content:flex-end}.db-head-actions>.db-btn:first-child{margin-right:auto}.db-nav{gap:8px;overflow-x:auto}.db-journey{flex:none}.db-nav button{padding:9px 12px;min-height:42px}.db-secondary-nav{margin-left:auto}.db-secondary-nav button{padding-inline:8px}.db-body{padding:16px}.db-lighttable{grid-template-columns:minmax(0,1fr);gap:28px}.db-lighttable-stage{position:static}.db-result-heading h2{font-size:19px}.db-result-mat{--db-result-image-height:max(220px,calc((100cqw - 32px) * .75));min-height:220px;height:auto;aspect-ratio:4/3}.db-result-image{max-height:none;min-height:0}.db-context-pane{max-height:none;overflow:visible;padding-right:0}.db-filmstrip{display:flex;overflow-x:auto;padding-bottom:6px}.db-film-frame{width:100px;flex:none}.db-project-create{padding:12px 0}.db-start-title{font-size:25px}.db-create-footer{grid-template-columns:minmax(0,1fr);padding:16px}.db-start-intro{font-size:13px}.db-project-list .db-list{grid-template-columns:minmax(0,1fr)}.db-lighttable--comparison .db-context-pane .db-grid{grid-template-columns:minmax(0,1fr)}}
@container deepblend (max-width:760px){.db-head{flex-wrap:wrap;gap:10px}.db-project-switch{max-width:none}.db-head-actions{margin-left:0;width:100%;justify-content:flex-end}.db-head-actions>.db-btn:first-child{margin-right:auto}.db-nav{gap:8px;overflow-x:auto}.db-journey{flex:none}.db-nav button{padding:9px 12px;min-height:42px}.db-secondary-nav{margin-left:auto}.db-secondary-nav button{padding-inline:8px}.db-body{padding:16px}.db-lighttable{grid-template-columns:minmax(0,1fr);gap:28px}.db-lighttable-stage{position:static}.db-result-heading h2{font-size:19px}.db-result-mat{--db-result-image-height:max(220px,calc((100cqw - 32px) * .75));min-height:220px;height:auto;aspect-ratio:4/3}.db-result-image{max-height:none;min-height:0}.db-context-pane{max-height:none;overflow:visible;padding-right:0}.db-filmstrip{display:flex;overflow-x:auto;padding-bottom:6px}.db-film-frame{width:100px;flex:none}.db-project-create{padding:12px 0}.db-start-title{font-size:25px}.db-create-footer{grid-template-columns:minmax(0,1fr);padding:16px}.db-start-intro{font-size:13px}.db-project-list .db-list{grid-template-columns:minmax(0,1fr)}.db-lighttable--comparison .db-context-pane .db-grid{grid-template-columns:minmax(0,1fr)}}
@media(pointer:coarse){.db-root .db-btn,.db-root .db-input,.db-nav button,.db-root summary{min-height:44px}}
@media(prefers-reduced-motion:reduce){.db-root *{transition:none!important}}
.db-poster-modes{display:flex;flex-wrap:wrap;gap:6px;border:1px solid var(--db-border,var(--dsw-alias-border-l1));border-radius:8px;padding:8px 10px;margin-top:12px;box-sizing:border-box;max-width:100%;min-width:0}
.db-poster-modes legend{font-size:12px;font-weight:600;color:var(--db-subtle,var(--dsw-alias-label-secondary));padding:0 4px}
.db-poster-mode-option{display:inline-flex;align-items:center;gap:5px;cursor:pointer;font-size:12px;padding:3px 6px;border-radius:6px;border:1px solid transparent;max-width:100%}
.db-poster-mode-option[data-active=true]{background:var(--db-accent-soft,var(--dsw-alias-fill-l2));border-color:var(--db-accent,var(--dsw-alias-brand-primary))}
.db-poster-mode-option[data-disabled=true]{opacity:.55;cursor:not-allowed}
.db-poster-list{display:grid;gap:8px;margin-top:10px;min-width:0;max-width:100%}
.db-poster-row{display:flex;align-items:flex-start;gap:8px;padding:9px;border:1px solid var(--db-border,var(--dsw-alias-border-l1));border-radius:8px;background:var(--db-surface,var(--dsw-alias-bg-layer-1));min-width:0;max-width:100%;box-sizing:border-box}
.db-poster-row[data-state=stale],.db-poster-row[data-state=missing],.db-poster-row[data-state=invalid-source]{border-color:var(--db-bad,var(--dsw-alias-label-error,#d13438))}
.db-poster-row-body{flex:1 1 auto;min-width:0;display:grid;gap:3px;overflow-wrap:anywhere}
.db-poster-thumb{width:52px;height:52px;object-fit:contain;border-radius:6px;background:#111827;flex:0 0 52px}
.db-snapshot-confirm{margin-top:12px;padding:10px;border:1px solid var(--db-border,var(--dsw-alias-border-l1));border-radius:8px;background:var(--db-fill,var(--dsw-alias-fill-l2));display:grid;gap:8px;box-sizing:border-box;max-width:100%;min-width:0;overflow-wrap:anywhere;word-break:break-word}
.db-snapshot-confirm strong,.db-snapshot-confirm span,.db-snapshot-confirm li{min-width:0;max-width:100%;overflow-wrap:anywhere;word-break:break-word}
.db-snapshot-confirm-grid{display:grid;gap:8px;grid-template-columns:repeat(auto-fit,minmax(min(100%,220px),1fr));min-width:0}
.db-snapshot-confirm-item{display:flex;align-items:center;gap:8px;min-width:0;padding:6px;border-radius:6px;background:var(--db-surface,var(--dsw-alias-bg-layer-1));border:1px solid var(--db-border,var(--dsw-alias-border-l1));overflow-wrap:anywhere;box-sizing:border-box}
.db-snapshot-prev{margin-top:12px;padding:10px;border:1px dashed var(--db-border,var(--dsw-alias-border-l1));border-radius:8px;display:grid;gap:6px;overflow-wrap:anywhere;box-sizing:border-box;max-width:100%;min-width:0}
.db-snapshot-receipt{margin-top:12px;padding:10px;border:1px solid var(--db-border,var(--dsw-alias-border-l1));border-radius:8px;display:grid;gap:6px;box-sizing:border-box;max-width:100%;min-width:0}
.db-snapshot-receipt textarea{width:100%;box-sizing:border-box;min-height:82px;resize:vertical}
.db-poster-batch{margin-top:12px;padding:10px;border:1px solid var(--db-border,var(--dsw-alias-border-l1));border-radius:8px;display:grid;gap:8px;box-sizing:border-box;max-width:100%;min-width:0;overflow-wrap:anywhere}
.db-poster-batch-ratios{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px}
.db-poster-batch-ratio{display:inline-flex;align-items:center;gap:6px;font-size:12px;min-width:0;cursor:pointer}
.db-poster-batch-list{display:grid;gap:6px;min-width:0}
.db-poster-batch-row{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:6px;padding:6px 8px;border-radius:6px;background:var(--db-fill,var(--dsw-alias-fill-l2));overflow-wrap:anywhere;box-sizing:border-box;max-width:100%;min-width:0}
.db-poster-batch-row .db-badge{white-space:normal;overflow-wrap:anywhere;max-width:100%;line-height:16px}
.db-poster-source-note{margin-top:8px;padding:8px 10px;border-radius:6px;background:var(--db-fill,var(--dsw-alias-fill-l2));font-size:12px;overflow-wrap:anywhere;box-sizing:border-box;max-width:100%}
[data-editable-snapshot]{box-sizing:border-box;max-width:100%;min-width:0}
[data-editable-snapshot] select,[data-poster-studio] select,[data-poster-studio] input{max-width:100%;min-width:0;box-sizing:border-box}
[data-editable-snapshot]>.db-inline{flex-wrap:wrap}
[data-editable-snapshot] .db-field{min-width:0;max-width:100%}
[data-poster-studio]{box-sizing:border-box;max-width:100%;min-width:0;overflow-wrap:anywhere}
[data-poster-studio] .db-badge{white-space:normal;overflow-wrap:anywhere;max-width:100%;line-height:16px}

`

    /**
     * The theme tokens the workbench CSS reads, for a document that has no console.
     *
     * Inside the console these come from the shell's own stylesheets; on the
     * standalone page there is no shell, and every `var(--dsw-alias-…)` would
     * resolve to nothing — the page would render, in the sense that the DOM would
     * be right, and be unreadable, which is not what 「整屏工作台」 means. So the
     * standalone mount installs a fallback set. It is a THEME, not a renderer:
     * no structure, no text, and the console never loads it.
     */
    const STANDALONE_TOKENS = `
:root{color-scheme:light dark;
--dsw-alias-label-primary:#1c1c1e;--dsw-alias-label-secondary:#4a4a4f;--dsw-alias-label-tertiary:#8a8a8f;
--dsw-alias-border-l1:#d9d9de;--dsw-alias-fill-l2:#ececf1;--dsw-alias-bg-layer-1:#f6f6f8;
--dsw-alias-brand-primary:#3b6ef5;--dsw-alias-label-success:#2f9e44;--dsw-alias-label-warning:#b8791b;--dsw-alias-label-error:#d13438;
--dsw-font-mono:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
@media (prefers-color-scheme:dark){:root{
--dsw-alias-label-primary:#e8e8ea;--dsw-alias-label-secondary:#b6b6bc;--dsw-alias-label-tertiary:#8a8a8f;
--dsw-alias-border-l1:#3a3a40;--dsw-alias-fill-l2:#2a2a30;--dsw-alias-bg-layer-1:#202024;
--dsw-alias-brand-primary:#6f9bff;--dsw-alias-label-success:#4ec46a;--dsw-alias-label-warning:#e8a33d;--dsw-alias-label-error:#ff6b6f}}
`

    /** Install one `<style>`, once per document, deduped by its own tag id. */
    function injectStyleTag(doc, tagId, css) {
      if (doc === undefined || doc === null) return
      if (doc.querySelector(`style[data-plugin-css=${JSON.stringify(tagId)}]`) !== null) return
      const tag = doc.createElement('style')
      tag.dataset.plugin = '@deepblend/dsh-blender-ui'
      tag.dataset.pluginCss = tagId
      tag.textContent = css
      doc.head.appendChild(tag)
    }

    /** The workbench stylesheet. @param {Document} [doc] */
    function injectStyles(doc) {
      injectStyleTag(doc ?? (typeof document === 'undefined' ? null : document), '@deepblend/dsh-blender-ui/workbench.css', CSS)
    }

    /** The standalone theme fallback. Only `mountStandalone` calls this. @param {Document} doc */
    function injectStandaloneTokens(doc) {
      injectStyleTag(doc, '@deepblend/dsh-blender-ui/standalone-tokens.css', STANDALONE_TOKENS)
    }

    // =========================================================================
    // §D  The element vocabulary
    // =========================================================================
    //
    // A node is either a string (text) or `{ tag, props, children }`. Nothing
    // here knows what React is; §I is where a node becomes a React element or a
    // DOM node, and those two are the only places that know about either.

    /** Build one node. @returns {{ tag: string|Function, props: object, children: any[] }} */
    function el(tag, props, ...children) {
      return { tag, props: props === null || props === undefined ? {} : props, children: flatten(children) }
    }

    /** Drop the empties a conditional produces, and splice nested arrays. @param {any[]} list */
    function flatten(list) {
      const out = []
      for (const item of list) {
        if (item === null || item === undefined || item === false || item === true) continue
        if (Array.isArray(item)) { out.push(...flatten(item)); continue }
        out.push(item)
      }
      return out
    }

    /**
     * The shared pieces, as ordinary functions returning nodes.
     *
     * They take a props object with `children`, the way a component does, and
     * they are CALLED by the views rather than handed to a renderer as a tag —
     * so a typo is a missing call, not a blank cell. `toReact`/`toDom` refuse a
     * function tag loudly for the same reason.
     */

    const disclosureKey = (state, id) => JSON.stringify([state.projectsRoot, state.storeIdentity,
      id.startsWith('new:') ? 'new' : id.startsWith('global:') ? 'global' : state.activeProjectId || 'new', id])

    function Disclosure({ state, actions }, id, title, props, ...children) {
      const key = disclosureKey(state, id), { defaultOpen = false, ...rest } = props || {}
      return el('details', { ...rest, key, 'data-disclosure': key,
        open: state.disclosures?.[key] ?? defaultOpen,
        onToggle: event => actions.setDisclosure(key, event.currentTarget.open) },
        el('summary', { 'data-field': `disclosure-${encodeURIComponent(key)}` }, title), ...children)
    }

    function Badge(props) {
      return el('span', { className: 'db-badge', 'data-tone': props.tone || 'muted', 'data-badge': props.name || undefined }, props.children)
    }

    function Row(props) {
      return el('div', { className: 'db-row' },
        el('span', null, props.label),
        el('span', null, props.value === null || props.value === undefined || props.value === '' ? '—' : String(props.value)))
    }

    function Button(props) {
      return el('button', {
        type: 'button',
        className: 'db-btn',
        'data-tone': props.tone,
        'data-action': props.action,
        disabled: props.disabled === true,
        onClick: props.onClick,
      }, props.children)
    }

    function ErrorBox(props) {
      if (props.error === null || props.error === undefined) return null
      return el('div', { className: 'db-error', role: 'alert', 'data-deepblend-error': props.error.code || 'error' },
        el('div', null, `${props.error.code || 'ERROR'}: ${props.error.message || ''}`),
        props.error.detail ? el('pre', { className: 'db-pre' }, JSON.stringify(props.error.detail, null, 2)) : null)
    }

    function ProgressBar(props) {
      const percent = Math.max(0, Math.min(100, Number(props.percent) || 0))
      return el('div', { className: 'db-bar', 'data-progress': String(percent) }, el('i', { style: { width: `${percent}%` } }))
    }

    /** A definition list, used by the settings page and the revision summary. */
    function KeyValues(props) {
      const entries = (props.entries || []).filter(entry => entry !== null && entry !== undefined)
      return el('dl', { className: 'db-kv' }, entries.flatMap((entry, index) => [
        el('dt', { key: `k${index}` }, entry.label),
        el('dd', { key: `v${index}` }, entry.value === null || entry.value === undefined || entry.value === '' ? '—' : String(entry.value)),
      ]))
    }

    // =========================================================================
    // §E  Display helpers
    // =========================================================================

    /** Shorten a digest for display without losing which digest it is. */
    function shortDigest(value) {
      return typeof value === 'string' && value.length > 12 ? `${value.slice(0, 12)}…` : (value || '—')
    }

    /** A timestamp a human reads at a glance. */
    function formatTime(value) {
      if (value === null || value === undefined || value === '') return '—'
      const date = typeof value === 'number' ? new Date(value) : new Date(String(value))
      if (Number.isNaN(date.getTime())) return String(value)
      return date.toLocaleTimeString()
    }

    function statusTone(status) {
      if (status === 'completed') return 'ok'
      if (status === 'failed') return 'bad'
      if (status === 'cancelled') return 'warn'
      if (status === 'queued' || status === 'running' || status === 'stopping' || status === 'recovering') return 'live'
      return 'muted'
    }

    /** A value that is a finite number, or undefined. @param {unknown} value */
    function numberOrUndefined(value) {
      if (value === undefined || value === null || value === '') return undefined
      const parsed = typeof value === 'number' ? value : Number(value)
      return Number.isFinite(parsed) ? parsed : undefined
    }

    // Editable drafts contain complete public definitions. UI controls change
    // only named fields; whole generator/stack replacements retain everything else.
    const editorClone = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value))
    // Clearing a number stores null; only omitted fields receive the display/validation default.
    const editorNumberDefault = (value, fallback) => value === undefined ? fallback : value
    const editorEqual = (a, b) => JSON.stringify(a) === JSON.stringify(b)
    const editorKey = (projectId, entityId) => JSON.stringify([projectId, entityId])
    const EDITOR_AXES = ['x', 'y', 'z']
    const GENERATOR_FIELDS = {
      cube: ['size'], rounded_box: ['size'], plane: ['size'],
      uv_sphere: ['radius', 'segments', 'ringCount'], cylinder: ['radius', 'depth', 'segments'],
      cone: ['radius', 'depth', 'segments'], torus: ['majorRadius', 'minorRadius', 'segments', 'ringCount'],
      handled_cup: ['radius', 'height', 'wallThickness', 'baseThickness', 'handleRadius', 'handleLower', 'handleUpper',
        'footRound', 'rootRadius', 'rootLength', 'rootTension', 'segments', 'sectionSegments', 'handleSegments', 'rootSegments', 'wallRows'],
      lathe: ['segments'], curve: ['radius', 'curveResolution', 'bevelResolution'], mesh: [],
    }
    const EDITOR_INTEGERS = { segments: [3, 512], ringCount: [3, 512], curveResolution: [1, 64], bevelResolution: [0, 16] }
    const CUP_ADVANCED_FIELDS = ['footRound', 'rootRadius', 'rootLength', 'rootTension', 'segments', 'sectionSegments', 'handleSegments', 'rootSegments', 'wallRows']
    const CUP_INTEGERS = { segments: [64, 256, 4], sectionSegments: [32, 96, 4], handleSegments: [24, 128, 4], rootSegments: [8, 48, 1], wallRows: [16, 64, 1] }
    const generatorIntegerBounds = (generator, key) => generator.shape === 'handled_cup' ? CUP_INTEGERS[key] : EDITOR_INTEGERS[key]
    let editorSequence = 0

    function editorTrackLocked(draft, kind, id, property) {
      return draft.tracks.some(track => track.targetKind === kind && track.targetId === id
        && (track.property === property || (property === 'baseColor' && track.property?.startsWith('baseColor.'))))
    }

    function editorHalfLapPartner(pair, entityId) {
      if (pair?.lowerEntityId === entityId) return pair.upperEntityId
      if (pair?.upperEntityId === entityId) return pair.lowerEntityId
      return ''
    }

    function editorTimberCandidate(entity, tracks) {
      const mesh = entity?.generator
      return entity?.kind === 'generator' && mesh?.shape === 'mesh' && mesh.vertices?.length === 8 && mesh.faces?.length === 6
        && !(entity.modifiers || []).some(modifier => !['array', 'mirror'].includes(modifier.type))
        && !(entity.transform?.scale || []).some(value => value <= 0)
        && !tracks.some(track => track.targetKind === 'entity' && track.targetId === entity.id
          && ['location', 'rotationEuler', 'scale'].includes(track.property?.split('.')[0]))
    }

    function editorTimberUvPartner(draft) {
      const partner = editorHalfLapPartner(draft.originalHalfLap, draft.entityId)
      return draft.entities.find(entity => entity.id === partner
        && entity.kind === 'generator' && entity.generator?.shape === 'mesh')
    }

    function editorHalfLapPartners(draft) {
      const saved = editorHalfLapPartner(draft.originalHalfLap, draft.entityId)
      const canJoin = editorTimberCandidate(draft.entity, draft.tracks) && (saved || (draft.halfLaps?.length ?? 0) < 32)
      const used = new Set((draft.halfLaps || []).flatMap(pair => [pair.lowerEntityId, pair.upperEntityId]))
      return draft.entities.filter(entity => entity.id === saved || (canJoin && entity.id !== draft.entityId
        && !used.has(entity.id) && editorTimberCandidate(entity, draft.tracks)))
    }

    function createEditorDraft(scene, projectId, entityId) {
      const entity = scene.nodes.entities.find(item => item.id === entityId)
      if (!entity) return null
      const original = editorClone(entity)
      original.transform ||= { location: [0, 0, 0], rotationEuler: [0, 0, 0], scale: [1, 1, 1] }
      original.modifiers ||= []
      original.materialBindings ||= []
      const material = scene.nodes.materials.find(item => item.id === entity.materialId)
      const halfLaps = editorClone(scene.halfLaps || [])
      const originalHalfLap = halfLaps.find(pair => editorHalfLapPartner(pair, entityId)) || null
      let cloneId
      do { cloneId = `ui-material-${Date.now().toString(36)}-${++editorSequence}` }
      while (scene.nodes.materials.some(item => item.id === cloneId))
      return { projectId, entityId, baseRevision: scene.revision, original, entity: editorClone(original),
        uvProjection: null,
        halfLaps, originalHalfLap, halfLap: editorClone(originalHalfLap),
        materials: editorClone(scene.nodes.materials), entities: editorClone(scene.nodes.entities),
        tracks: editorClone(scene.nodes.animationTracks || []), cloneId,
        material: { id: material?.id || '', definition: editorClone(material?.definition || null),
          scope: 'local', target: 'entity', partId: '', slotIndex: '' } }
    }

    function editorMaterialOriginal(draft) {
      return draft.materials.find(material => material.id === draft.material.id)?.definition || null
    }

    function editorMaterialLocked(draft, property) {
      const material = draft.material.definition
      return !material || !['principled', 'glass'].includes(material.shader)
        || Boolean(material.images?.[property]) || editorTrackLocked(draft, 'material', draft.material.id, property)
        || (draft.material.scope === 'local' && draft.tracks.some(track => track.targetKind === 'material' && track.targetId === draft.material.id))
    }

    function editorEffectiveMaterialId(draft) {
      const target = draft.material
      if (target.target === 'entity') return draft.original.materialId || ''
      if (!target.partId || (target.target === 'slot' && target.slotIndex === '')) return ''
      const bindings = draft.original.materialBindings || []
      const exact = target.target === 'slot' ? bindings.find(item => item.partId === target.partId && item.slotIndex === Number(target.slotIndex)) : null
      const part = bindings.find(item => item.partId === target.partId && item.slotIndex === undefined)
      const inventory = (draft.original.assetParts || []).find(item => item.partId === target.partId)
      const slots = inventory?.materialSlots || []
      const slotIds = new Set(slots.map(item => item.materialId))
      return exact?.materialId || part?.materialId || draft.original.materialId
        || (target.target === 'slot' ? slots.find(item => item.index === Number(target.slotIndex))?.materialId
          : slots.length > 0 && slotIds.size === 1 && slots[0].materialId ? slots[0].materialId : '') || ''
    }

    function editorSelectMaterial(draft, id) {
      draft.material.id = id
      draft.material.definition = editorClone(draft.materials.find(item => item.id === id)?.definition || null)
    }

    function editorTextureLocked(draft) {
      const material = draft.material.definition
      return !material || !['principled', 'glass'].includes(material.shader)
        || Object.keys(material.images || {}).length > 0
        || (draft.material.scope === 'local' && draft.tracks.some(track => track.targetKind === 'material' && track.targetId === draft.material.id))
    }

    function editorErrors(draft) {
      if (!draft) return []
      const errors = [], bad = field => errors.push(t('editor.invalid', { field }))
      const scalar = (value, field, min = -Infinity, max = Infinity, integer = false) => {
        if (!Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value))) bad(field)
      }
      for (const key of ['location', 'rotationEuler']) for (let axis = 0; axis < 3; axis++) {
        scalar(draft.entity.transform[key]?.[axis], `${key}.${EDITOR_AXES[axis]}`)
        if (!editorEqual(draft.entity.transform[key]?.[axis], draft.original.transform[key]?.[axis])
          && editorTrackLocked(draft, 'entity', draft.entityId, `${key}.${EDITOR_AXES[axis]}`)) bad(`${key}.${EDITOR_AXES[axis]}`)
      }
      const generator = draft.entity.generator
      if (draft.uvProjection != null) {
        if (draft.entity.kind !== 'generator' || generator?.shape !== 'mesh') bad(t('editor.uv.title'))
        scalar(draft.uvProjection.quarterTurns, t('editor.uv.direction'), 0, 3, true)
        scalar(draft.uvProjection.scale, t('editor.uv.scale'), 0.0001, 10000)
        if (draft.uvProjection.includePartner && !editorTimberUvPartner(draft)) bad(t('editor.uv.title'))
      }
      if (draft.halfLap) {
        scalar(Object.hasOwn(draft.halfLap, 'edgeWidth') ? draft.halfLap.edgeWidth : 0, t('editor.halfLap.edgeWidth'), 0, .005)
        const partner = editorHalfLapPartner(draft.halfLap, draft.entityId)
        if (!editorTimberCandidate(draft.entity, draft.tracks) || !editorHalfLapPartners(draft).some(entity => entity.id === partner)) {
          errors.push(t('editor.halfLap.invalid'))
        }
      }
      if (generator) {
        if (generator.dimensions !== undefined) {
          if (!['cube', 'rounded_box'].includes(generator.shape) || generator.size !== undefined
            || !Array.isArray(generator.dimensions) || generator.dimensions.length !== 3) bad('dimensions')
          else generator.dimensions.forEach((value, axis) => scalar(value, `dimensions.${EDITOR_AXES[axis]}`, Number.MIN_VALUE))
        }
        for (const key of GENERATOR_FIELDS[generator.shape] || []) {
          if (key === 'size' && generator.dimensions !== undefined) continue
          const bounds = generatorIntegerBounds(generator, key)
          if (bounds?.[2] && generator[key] % bounds[2]) bad(key)
          scalar(generator[key], key, key === 'rootTension' ? 1 : bounds ? bounds[0] : Number.MIN_VALUE,
            key === 'rootTension' ? 2.5 : bounds ? bounds[1] : Infinity, Boolean(bounds))
        }
        if (generator.bevel) {
          if (generator.bevel.width !== undefined) scalar(generator.bevel.width, 'bevel.width', Number.MIN_VALUE)
          if (generator.bevel.segments !== undefined) scalar(generator.bevel.segments, 'bevel.segments', 1, 16, true)
        }
        const key = generator.shape === 'lathe' ? 'profile' : generator.shape === 'curve' ? 'path' : null
        if (key) {
          const points = generator[key] || [], size = key === 'profile' ? 2 : 3
          const minimum = generator.closedProfile || generator.pathClosed ? 3 : 2
          if (points.length < minimum || points.length > 128) bad(key)
          points.forEach((point, index) => {
            if (point.length !== size) bad(`${key}.${index}`)
            point.forEach((value, axis) => scalar(value, `${key}.${index}.${axis}`, key === 'profile' && axis === 0 ? 0 : -Infinity))
          })
        }
      }
      if (draft.entity.modifiers.length > 8) bad('modifiers')
      if (!editorEqual(draft.entity.modifiers, draft.original.modifiers)
        && draft.entity.kind !== 'generator' && !(draft.entity.kind === 'asset-instance' && draft.original.assetParts?.length === 1)) bad('modifiers')
      draft.entity.modifiers.forEach((modifier, index) => {
        const at = `modifiers.${index}`
        if (modifier.type === 'bevel') {
          if (modifier.miterInner !== undefined && !['arc', 'sharp'].includes(modifier.miterInner)) bad(`${at}.miterInner`)
          scalar(modifier.width, `${at}.width`, Number.MIN_VALUE)
          if (modifier.segments !== undefined) scalar(modifier.segments, `${at}.segments`, 1, 16, true)
          if (modifier.angle !== undefined) scalar(modifier.angle, `${at}.angle`, 0, 180)
        } else if (modifier.type === 'solidify') {
          scalar(modifier.thickness, `${at}.thickness`)
          if (modifier.thickness === 0) bad(`${at}.thickness`)
          if (modifier.offset !== undefined) scalar(modifier.offset, `${at}.offset`, -1, 1)
        } else if (modifier.type === 'array') {
          scalar(modifier.count, `${at}.count`, 2, 64, true)
          modifier.offset?.forEach((value, axis) => scalar(value, `${at}.offset.${axis}`))
          if (modifier.offset?.length !== 3 || modifier.offset.every(value => value === 0)) bad(`${at}.offset`)
        } else if (modifier.type === 'mirror') {
          if (!EDITOR_AXES.includes(modifier.axis)) bad(`${at}.axis`)
        } else if (modifier.type === 'subdivision') {
          scalar(modifier.levels, `${at}.levels`, 1, 3, true)
          if (modifier.scheme !== undefined && !['catmull-clark', 'simple'].includes(modifier.scheme)) bad(`${at}.scheme`)
          if (modifier.boundaryMode !== undefined && !['all', 'preserve-corners'].includes(modifier.boundaryMode)) bad(`${at}.boundaryMode`)
        } else if (modifier.type === 'surface_scatter') {
          scalar(modifier.count, `${at}.count`, 1, 512, true)
          if (modifier.seed !== undefined) scalar(modifier.seed, `${at}.seed`, 0, 2147483647, true)
          if (modifier.embedDepthMm !== undefined) scalar(modifier.embedDepthMm, `${at}.embedDepthMm`, Number.MIN_VALUE, 100)
          if (modifier.upwardBias !== undefined) scalar(modifier.upwardBias, `${at}.upwardBias`, 0, 1)
          const targets = modifier.targetEntityIds, anchors = modifier.anchorVertexIndices
          const staticMesh = entity => entity && entity.kind === 'generator'
            && !['armatureId', 'rigidBody', 'cloth', 'softBody', 'fluid'].some(key => entity[key] !== undefined)
            && !(draft.tracks || []).some(track => track.targetKind === 'entity' && track.targetId === entity.id && /^(location|rotationEuler|scale)(\.|$)/.test(track.property))
          if (!Array.isArray(targets) || !targets.length || targets.length > 8 || new Set(targets).size !== targets.length
            || targets.some(id => id === draft.entityId || !staticMesh(draft.entities.find(entity => entity.id === id))
              || draft.entities.find(entity => entity.id === id)?.modifiers?.some(value => value.type === 'surface_scatter'))) bad(`${at}.targetEntityIds`)
          if (!Array.isArray(anchors) || !anchors.length || anchors.length > 8 || new Set(anchors).size !== anchors.length
            || anchors.some(value => !Number.isInteger(value) || value < 0 || value > 999999)) bad(`${at}.anchorVertexIndices`)
          if (index !== draft.entity.modifiers.length - 1 || !staticMesh(draft.entity)) bad(at)
          if (modifier.scaleRange !== undefined && (!Array.isArray(modifier.scaleRange) || modifier.scaleRange.length !== 2
            || modifier.scaleRange.some(value => !Number.isFinite(value) || value < .05 || value > 20)
            || modifier.scaleRange[0] > modifier.scaleRange[1])) bad(`${at}.scaleRange`)
        } else if (modifier.type === 'boolean') {
          if (!['union', 'difference', 'intersect'].includes(modifier.operation)
            || !draft.entities.some(entity => entity.id === modifier.targetEntityId && entity.id !== draft.entityId && entity.kind !== 'empty')) bad(`${at}.targetEntityId`)
        } else bad(at)
      })
      const material = draft.material.definition, original = editorMaterialOriginal(draft)
      if (material && original) for (const property of ['baseColor', 'roughness']) {
        if (editorEqual(material.parameters?.[property], original.parameters?.[property])) continue
        if (editorMaterialLocked(draft, property)) bad(property)
        if (property === 'baseColor') {
          const color = material.parameters?.baseColor
          if (!Array.isArray(color) || color.length !== 4) bad(property)
          else color.forEach(value => scalar(value, property, 0, 1))
        } else scalar(material.parameters?.roughness, property, 0, 1)
      }
      if (material && original && !editorEqual(material.texture, original.texture)) {
        if (editorTextureLocked(draft)) bad('texture')
        const texture = material.texture
        if (texture !== undefined) {
          if (!texture || typeof texture !== 'object' || Array.isArray(texture)) bad('texture')
          else {
            const keys = ['type', 'scale', 'detail', 'distortion', 'stretch', 'bump', 'roughnessVariation', 'colorVariation', 'coordinates', 'uvMap']
            if (Object.keys(texture).some(key => !keys.includes(key))) bad('texture')
            if (!['noise', 'wave', 'voronoi'].includes(texture.type)) bad('texture.type')
            scalar(texture.scale, 'texture.scale', Number.MIN_VALUE)
            if (texture.coordinates !== undefined && !['object', 'uv'].includes(texture.coordinates)) bad('texture.coordinates')
            if (texture.uvMap !== undefined && (texture.coordinates !== 'uv' || typeof texture.uvMap !== 'string' || !texture.uvMap.trim())) bad('texture.uvMap')
            for (const [key, min, max] of [['detail', 0, 16], ['distortion', 0, Infinity], ['bump', 0, 1], ['roughnessVariation', 0, 1], ['colorVariation', 0, 1]]) {
              if (texture[key] !== undefined) scalar(texture[key], `texture.${key}`, min, max)
            }
            if (texture.stretch !== undefined) {
              if (!Array.isArray(texture.stretch) || texture.stretch.length !== 3) bad('texture.stretch')
              else texture.stretch.forEach((value, axis) => scalar(value, `texture.stretch.${axis}`, Number.MIN_VALUE))
            }
          }
        }
      }
      if (draft.material.target !== 'entity') {
        const part = draft.original.assetParts?.find(item => item.partId === draft.material.partId)
        if (!part) bad('partId')
        if (draft.material.target === 'slot' && (draft.material.slotIndex === '' || !part?.sourceMaterialSlots?.some(slot => slot.index === Number(draft.material.slotIndex)))) bad('slotIndex')
      }
      return errors
    }

    function buildEditorPatch(draft) {
      const errors = editorErrors(draft)
      if (errors.length) throw new Error(errors.join(' '))
      const operations = [], original = draft.original, entity = draft.entity
      const transform = { op: 'entity.transform.update', entityId: draft.entityId }
      for (const key of ['location', 'rotationEuler']) if (!editorEqual(entity.transform[key], original.transform[key])) transform[key] = editorClone(entity.transform[key])
      if (Object.keys(transform).length > 2) operations.push(transform)
      if (!editorEqual(entity.generator, original.generator)) operations.push({ op: 'entity.generator.set', entityId: draft.entityId, generator: editorClone(entity.generator) })
      if (draft.uvProjection != null) {
        const { quarterTurns, scale, includePartner } = draft.uvProjection
        const projection = { op: 'entity.uv.project', quarterTurns, scale }
        operations.push({ ...projection, entityId: draft.entityId })
        if (includePartner) operations.push({ ...projection, entityId: editorTimberUvPartner(draft).id })
      }
      if (!editorEqual(entity.modifiers, original.modifiers)) operations.push({ op: 'entity.modifiers.set', entityId: draft.entityId, modifiers: editorClone(entity.modifiers) })
      const { halfLap, originalHalfLap } = draft
      if (halfLap?.lowerEntityId !== originalHalfLap?.lowerEntityId || halfLap?.upperEntityId !== originalHalfLap?.upperEntityId
        || (halfLap?.edgeWidth ?? 0) !== (originalHalfLap?.edgeWidth ?? 0)) {
        if (originalHalfLap && editorHalfLapPartner(originalHalfLap, draft.entityId) !== editorHalfLapPartner(halfLap, draft.entityId)) {
          operations.push({ op: 'joint.halfLap.set', ...originalHalfLap, enabled: false })
        }
        if (halfLap) operations.push({ op: 'joint.halfLap.set', ...halfLap,
          ...((halfLap.edgeWidth ?? 0) !== (originalHalfLap?.edgeWidth ?? 0) ? { edgeWidth: halfLap.edgeWidth ?? 0 } : {}) })
      }
      const material = draft.material.definition, baseMaterial = editorMaterialOriginal(draft)
      const changedProperties = material && baseMaterial ? ['baseColor', 'roughness'].filter(key => !editorEqual(material.parameters?.[key], baseMaterial.parameters?.[key])) : []
      const textureChanged = material && baseMaterial && !editorEqual(material.texture, baseMaterial.texture)
      const materialChanged = changedProperties.length > 0 || textureChanged
      let materialId = draft.material.id
      if (materialChanged) {
        if (draft.material.scope === 'local') {
          materialId = draft.cloneId
          operations.push({ op: 'material.add', material: { ...editorClone(material), id: materialId } })
        } else {
          for (const parameter of changedProperties) operations.push({ op: 'material.parameter.update', materialId, parameter, value: editorClone(material.parameters[parameter]) })
          if (textureChanged) operations.push({ op: 'material.texture.set', materialId, texture: material.texture === undefined ? null : editorClone(material.texture) })
        }
      }
      if (entity.kind !== 'empty' && materialId && materialId !== editorEffectiveMaterialId(draft)) {
        if (draft.material.target === 'entity') operations.push({ op: 'entity.material.set', entityId: draft.entityId, materialId })
        else {
          const slotIndex = draft.material.target === 'slot' ? Number(draft.material.slotIndex) : undefined
          const bindings = editorClone(original.materialBindings).filter(binding => !(binding.partId === draft.material.partId && binding.slotIndex === slotIndex))
          bindings.push({ partId: draft.material.partId, ...(slotIndex === undefined ? {} : { slotIndex }), materialId })
          operations.push({ op: 'entity.materialBindings.set', entityId: draft.entityId, materialBindings: bindings })
        }
      }
      return { projectId: draft.projectId, baseRevision: draft.baseRevision, saveCheckpoint: true, renderPreview: true, actor: 'ui', operations }
    }

    function editorDirty(draft) {
      if (!draft) return false
      try { return buildEditorPatch(draft).operations.length > 0 } catch { return true }
    }

    function editorDraftFor(state) {
      return state.editorDrafts?.[editorKey(state.activeProjectId, state.editorEntityId)] || null
    }

    function timberUvPreviewCamera(scene, draft) {
      const cameras = scene?.nodes?.cameras ?? []
      const requested = draft.uvProjection?.cameraId ?? scene?.project?.activeCamera
      return cameras.find(camera => camera.id === requested) ?? cameras[0]
    }

    function timberUvPreviewSource(state, draft) {
      const scene = state.selected?.scene
      if (!state.timberUvPreviewSupported || state.view !== 'scene' || !draft
        || !scene || draft.baseRevision !== scene.revision || !/^[a-f0-9]{64}$/.test(scene.digest ?? '')
        || !/^[a-f0-9]{64}$/.test(state.storeIdentity ?? '') || !Number.isInteger(scene.project.frameStart)) return null
      const camera = timberUvPreviewCamera(scene, draft)
      return camera ? { expectedDigest: scene.digest, expectedStoreIdentity: state.storeIdentity,
        cameraId: camera.id, frame: scene.project.frameStart } : null
    }

    function timberUvPreviewIntent(state, draft = editorDraftFor(state), patch) {
      if (!draft?.uvProjection?.includePartner) return null
      const source = timberUvPreviewSource(state, draft), partner = editorTimberUvPartner(draft)
      if (!source || !partner) return null
      try { patch ??= buildEditorPatch(draft) } catch { return null }
      const key = JSON.stringify(['editor', source, patch])
      return { ...source, kind: 'editor', key, patch, entities: [draft.entityId, partner.id] }
    }

    function verifiedTimberUvPreview(preview, intent) {
      const image = preview?.image
      return preview?.schemaVersion === 'deepblend.timber-uv-preview/v1' && preview.projectId === intent.patch.projectId
        && preview.baseRevision === intent.patch.baseRevision && preview.baseDigest === intent.expectedDigest
        && preview.storeIdentity === intent.expectedStoreIdentity && /^[a-f0-9]{64}$/.test(preview.candidateSpecHash ?? '')
        && preview.cameraId === intent.cameraId && preview.frame === intent.frame && editorEqual(preview.entities, intent.entities)
        && Number.isInteger(image?.width) && image.width > 0 && image.width <= 720
        && Number.isInteger(image.height) && image.height > 0 && image.height <= 720
        && /^[a-f0-9]{64}$/.test(image.sha256 ?? '') && typeof image.pngBase64 === 'string'
        && image.pngBase64.length <= 4194304 && /^iVBORw0KGgo[A-Za-z0-9+/]+=*$/.test(image.pngBase64)
    }

    function halfLapPreviewIntent(state, draft = editorDraftFor(state), patch) {
      const scene = state.selected?.scene
      if (!state.halfLapPreviewSupported || state.view !== 'scene' || !draft?.halfLap || !scene || draft.baseRevision !== scene.revision
        || !/^[a-f0-9]{64}$/.test(scene.digest ?? '') || !/^[a-f0-9]{64}$/.test(state.storeIdentity ?? '')) return null
      try { patch ??= buildEditorPatch(draft) } catch { return null }
      const change = patch.operations.find(operation => operation.op === 'joint.halfLap.set' && operation.enabled !== false)
      if (!change) return null
      const key = JSON.stringify([state.storeIdentity, scene.digest, draft.entityId, patch])
      return { key, patch, expectedDigest: scene.digest, expectedStoreIdentity: state.storeIdentity, joint: draft.halfLap }
    }

    function verifiedHalfLapPreview(preview, intent) {
      const isImage = image => image?.width === 480 && image.height === 320 && /^[a-f0-9]{64}$/.test(image.sha256 ?? '')
        && typeof image.pngBase64 === 'string' && image.pngBase64.length <= 699052 && /^iVBORw0KGgo[A-Za-z0-9+/]+=*$/.test(image.pngBase64)
      return preview?.schemaVersion === 'deepblend.half-lap-inspection/v1' && preview.projectId === intent.patch.projectId
        && preview.baseRevision === intent.patch.baseRevision && preview.baseDigest === intent.expectedDigest
        && preview.storeIdentity === intent.expectedStoreIdentity && /^[a-f0-9]{64}$/.test(preview.candidateSpecHash ?? '')
        && preview.joint?.lowerEntityId === intent.joint.lowerEntityId && preview.joint?.upperEntityId === intent.joint.upperEntityId
        && (preview.joint?.edgeWidth ?? 0) === (intent.joint.edgeWidth ?? 0)
        && Number.isSafeInteger(preview.crossings) && preview.crossings > 0 && Number.isSafeInteger(preview.partialCrossings)
        && preview.partialCrossings >= 0 && preview.partialCrossings <= preview.crossings
        && preview.sample === (preview.partialCrossings ? 'partial' : 'full') && isImage(preview.lower) && isImage(preview.upper)
    }

    function createPhotographyDraft(scene, projectId, previous = {}, projectsRoot = null) {
      const cameras = (scene.nodes.cameras || []).map(item => editorClone(item.definition)).filter(Boolean)
      const lights = (scene.nodes.lights || []).map(item => editorClone(item.definition)).filter(Boolean)
      return { projectId, projectsRoot, baseRevision: scene.revision, cameras, lights, original: editorClone({ cameras, lights }),
        entities: editorClone(scene.nodes.entities), tracks: editorClone(scene.nodes.animationTracks || []),
        cameraId: cameras.some(item => item.id === previous.cameraId) ? previous.cameraId : scene.project.activeCamera || cameras[0]?.id || '',
        lightId: lights.some(item => item.id === previous.lightId) ? previous.lightId : lights[0]?.id || '',
        frame: previous.frame ?? scene.project.frameStart, samples: previous.samples ?? 16,
        frameStart: scene.project.frameStart, frameEnd: scene.project.frameEnd }
    }
    const photographyDraftFor = state => state.photographyDrafts?.[state.activeProjectId] || null
    const photographyBusy = work => Boolean(work?.saving || work?.previewing || work?.restoring)
    const photographyAim = camera => camera?.targetEntityId !== undefined ? 'entity' : camera?.targetPoint !== undefined ? 'point' : 'free'
    const photographySameLights = (a, b) => creationSignature(Object.fromEntries(a.map(item => [item.id, item])))
      === creationSignature(Object.fromEntries(b.map(item => [item.id, item])))
    const photographyAimLocked = (draft, camera) => EDITOR_AXES.some(axis => editorTrackLocked(draft, 'camera', camera.id, `rotationEuler.${axis}`))
    function photographyErrors(draft) {
      const errors = [], bad = key => errors.push(key), number = (value, min, inclusive = true) => Number.isFinite(value) && (inclusive ? value >= min : value > min)
      const vector = value => Array.isArray(value) && value.length === 3 && value.every(Number.isFinite)
      for (const [kind, items] of [['camera', draft.cameras], ['light', draft.lights]]) for (const item of items) {
        const original = draft.original[`${kind}s`].find(old => old.id === item.id)
        for (const key of ['location', 'rotationEuler']) {
          if (!editorEqual(item.transform?.[key], original?.transform?.[key])) {
            if (!vector(item.transform?.[key])) bad(`${item.id}.${key}`)
            else for (let axis = 0; axis < 3; axis++) if (item.transform[key][axis] !== (original?.transform?.[key]?.[axis] ?? 0)
              && editorTrackLocked(draft, kind, item.id, `${key}.${EDITOR_AXES[axis]}`)) bad(`${item.id}.${key}.${EDITOR_AXES[axis]}`)
            if (kind === 'camera' && key === 'rotationEuler' && photographyAim(item) !== 'free') bad(`${item.id}.rotationEuler`)
          }
        }
        if (kind === 'camera') {
          if (!number(editorNumberDefault(item.lens, 50), 0, false)) bad(`${item.id}.lens`)
          if (!editorEqual(item.focusDistance, original?.focusDistance) && !number(item.focusDistance, 0, false)) bad(`${item.id}.focusDistance`)
          if (item.targetEntityId !== undefined && !draft.entities.some(entity => entity.id === item.targetEntityId)) bad(`${item.id}.targetEntityId`)
          if (item.targetPoint !== undefined && !vector(item.targetPoint)) bad(`${item.id}.targetPoint`)
          if (item.targetEntityId !== undefined && item.targetPoint !== undefined) bad(`${item.id}.target`)
          const targetChanged = !editorEqual([item.targetEntityId, item.targetPoint], [original?.targetEntityId, original?.targetPoint])
          if (targetChanged && photographyAimLocked(draft, item)) bad(`${item.id}.target`)
        } else {
          if (!number(editorNumberDefault(item.energy, 100), 0)) bad(`${item.id}.energy`)
          if (!Array.isArray(item.color ?? [1, 1, 1]) || ![3, 4].includes((item.color ?? [1, 1, 1]).length)
            || !(item.color ?? [1, 1, 1]).every(value => number(value, 0) && value <= 1)) bad(`${item.id}.color`)
          if (item.type !== 'sun' && !number(editorNumberDefault(item.size, item.type === 'area' ? 1 : .25), 0, false)) bad(`${item.id}.size`)
          if (!draft.reusedLights && ((!original && item.type !== 'area') || (original && item.type !== original.type))) bad(`${item.id}.type`)
          if (!['area', 'point', 'spot', 'sun'].includes(item.type)) bad(`${item.id}.type`)
        }
      }
      if (!draft.cameras.some(camera => camera.id === draft.cameraId)) bad('camera')
      if (!Number.isInteger(draft.frame) || draft.frame < draft.frameStart || draft.frame > draft.frameEnd) bad('frame')
      if (!Number.isInteger(draft.samples) || draft.samples < 1 || draft.samples > 512) bad('samples')
      return errors
    }
    function buildPhotographyPatch(draft) {
      const errors = photographyErrors(draft)
      if (errors.length) throw new Error(t('photo.invalid', { fields: errors.join(', ') }))
      const operations = []
      const replaceLights = draft.reusedLights && !photographySameLights(draft.lights, draft.original.lights)
      for (const [kind, items, fields] of [['camera', draft.cameras, ['lens', 'targetEntityId', 'targetPoint', 'focusDistance']], ['light', draft.lights, ['energy', 'color', 'size']]]) {
        if (kind === 'light' && replaceLights) {
          for (const light of draft.original.lights) operations.push({ op: 'light.remove', lightId: light.id })
          for (const light of items) operations.push({ op: 'light.add', light: editorClone(light) })
          continue
        }
        for (const item of items) {
          const original = draft.original[`${kind}s`].find(old => old.id === item.id)
          if (!original) { operations.push({ op: 'light.add', light: editorClone(item) }); continue }
          const changes = {}
          if (kind === 'camera' && photographyAim(item) === 'free' && photographyAim(original) !== 'free') changes.clearTarget = true
          for (const key of fields) if (item[key] !== undefined && !editorEqual(item[key], original[key])) changes[key] = editorClone(item[key])
          const transform = {}
          for (const key of ['location', 'rotationEuler']) if (!editorEqual(item.transform?.[key], original.transform?.[key])) transform[key] = editorClone(item.transform[key])
          if (Object.keys(transform).length) changes.transform = transform
          if (Object.keys(changes).length) operations.push({ op: `${kind}.update`, [`${kind}Id`]: item.id, ...changes })
        }
      }
      const note = draft.reuseSource ? t('photo.reuseNote', draft.reuseSource)
        + (draft.reuseSource.normalization ? `\n${JSON.stringify(draft.reuseSource.normalization)}` : '') : null
      return { projectId: draft.projectId, baseRevision: draft.baseRevision, actor: 'ui', saveCheckpoint: true, renderPreview: false, operations, ...(note ? { note } : {}) }
    }
    function photographyDirty(draft) {
      return Boolean(draft && (creationSignature(draft.cameras) !== creationSignature(draft.original.cameras)
        || !photographySameLights(draft.lights, draft.original.lights)))
    }
    function reusePhotography(draft, source, cameraId, targetEntityId) {
      const camera = source?.nodes?.cameras?.find(item => item.id === cameraId)?.definition
      const target = draft?.cameras?.find(item => item.id === draft.cameraId)
      if (!camera || !target || !Array.isArray(source.nodes.lights)) throw new Error(t('photo.reuseUnavailable'))
      const next = editorClone(draft), selected = next.cameras.find(item => item.id === next.cameraId)
      selected.lens = editorNumberDefault(camera.lens, 50)
      selected.transform ||= {}
      selected.transform.location = editorClone(camera.transform?.location || [0, 0, 0])
      delete selected.targetEntityId; delete selected.targetPoint
      if (photographyAim(camera) === 'entity') {
        if (!next.entities.some(item => item.id === targetEntityId)) throw new Error(t('photo.reuseTargetRequired'))
        selected.targetEntityId = targetEntityId
      } else if (photographyAim(camera) === 'point') selected.targetPoint = editorClone(camera.targetPoint)
      if (photographyAim(camera) === 'free') selected.transform.rotationEuler = editorClone(camera.transform?.rotationEuler || [0, 0, 0])
      else {
        const original = next.original.cameras.find(item => item.id === selected.id)
        if (original?.transform?.rotationEuler) selected.transform.rotationEuler = editorClone(original.transform.rotationEuler)
        else delete selected.transform.rotationEuler
      }
      next.lights = source.nodes.lights.map(item => editorClone(item.definition))
      if (next.lights.some(item => !item)) throw new Error(t('photo.reuseUnavailable'))
      next.lightId = next.lights.some(item => item.id === next.lightId) ? next.lightId : next.lights[0]?.id || ''
      next.reusedLights = true
      delete next.boundaryReuse
      next.reuseSource = { project: source.project.id, revision: source.revision, digest: source.digest, camera: cameraId, target: targetEntityId || '—' }
      const errors = photographyErrors(next)
      if (errors.length) throw new Error(t('photo.invalid', { fields: errors.join(', ') }))
      return next
    }
    const photographyProductEntities = scene => (scene?.nodes?.entities || []).filter(e => ['generator', 'asset-instance'].includes(e.kind) && e.visible !== false)
    function photographyProductDefaults(scene, complete) {
      const choices = photographyProductEntities(scene), ids = choices.map(e => e.id)
      if (complete?.length && complete.length <= 128 && complete.every(id => ids.includes(id))) return [...complete].sort()
      const tagged = choices.filter(e => e.tags?.some(tag => ['hero-product', 'subject', 'subject-part'].includes(tag))).map(e => e.id)
      if (tagged.length && tagged.length <= 128) return tagged.sort()
      return choices.length === 1 ? [choices[0].id] : []
    }
    function photographyBoundaryRequest(state, selection, draft) {
      const source = selection?.source, scene = state.selected?.scene
      const valid = (values, nodes) => Array.isArray(values) && values.length >= 1 && values.length <= 128
        && new Set(values).size === values.length && values.every(id => photographyProductEntities(nodes).some(e => e.id === id))
      if (!state.photographyBoundaryReuseSupported || !draft || selection?.mode !== 'bounds'
        || !/^[a-f0-9]{64}$/.test(state.storeIdentity || '') || selection.storeIdentity !== state.storeIdentity || !/^[a-f0-9]{64}$/.test(scene?.digest || '')
        || !/^[a-f0-9]{64}$/.test(source?.digest || '') || source.project?.id !== selection.sourceProjectId
        || source.revision !== selection.revision || draft.baseRevision !== scene.revision
        || !source.nodes.cameras.some(c => c.id === selection.cameraId) || !draft.cameras.some(c => c.id === draft.cameraId)
        || !valid(selection.sourceEntityIds, source) || !valid(selection.destinationEntityIds, scene)
        || !Number.isSafeInteger(selection.sourceFrame) || selection.sourceFrame < source.project.frameStart || selection.sourceFrame > source.project.frameEnd
        || !Number.isSafeInteger(draft.frame) || draft.frame < draft.frameStart || draft.frame > draft.frameEnd) return null
      return { projectId: draft.projectId, baseRevision: draft.baseRevision, expectedDigest: scene.digest, expectedStoreIdentity: state.storeIdentity,
        cameraId: draft.cameraId, frame: draft.frame, entityIds: [...selection.destinationEntityIds].sort(),
        source: { projectId: source.project.id, revision: source.revision, digest: source.digest, cameraId: selection.cameraId,
          frame: selection.sourceFrame, entityIds: [...selection.sourceEntityIds].sort() } }
    }
    function applyBoundaryPhotography(draft, source, plan, request) {
      if (!plan || plan.schemaVersion !== 'deepblend.photography-reuse/v1' || creationSignature(plan.request) !== creationSignature(request)
        || plan.camera?.id !== draft.cameraId || !Number.isFinite(plan.scale) || plan.scale < .001 || plan.scale > 1000
        || plan.provenance?.mode !== 'product-bounds-v1' || plan.provenance.sourceDigest !== request.source.digest
        || plan.provenance.destinationDigest !== request.expectedDigest || plan.provenance.scale !== plan.scale
        || plan.provenance.sourceProject !== request.source.projectId || plan.provenance.sourceRevision !== request.source.revision
        || plan.provenance.sourceCamera !== request.source.cameraId || plan.provenance.sourceFrame !== request.source.frame
        || plan.provenance.destinationFrame !== request.frame || plan.provenance.storeIdentity !== request.expectedStoreIdentity || !Array.isArray(plan.lights)
        || creationSignature(plan.lights.map(l => l.id).sort()) !== creationSignature(source.nodes.lights.map(l => l.id).sort())) throw new Error(t('photo.boundsMismatch'))
      const next = editorClone(draft), camera = next.cameras.find(c => c.id === next.cameraId)
      camera.lens = plan.camera.lens
      camera.transform ||= {}
      camera.transform.location = editorClone(plan.camera.transform?.location)
      camera.transform.rotationEuler = editorClone(plan.camera.transform?.rotationEuler)
      if (camera.fStop !== undefined) camera.focusDistance = plan.camera.focusDistance
      delete camera.targetEntityId; delete camera.targetPoint
      next.lights = editorClone(plan.lights); next.reusedLights = true
      next.lightId = next.lights.some(l => l.id === next.lightId) ? next.lightId : next.lights[0]?.id || ''
      next.reuseSource = { project: request.source.projectId, revision: request.source.revision, digest: request.source.digest,
        camera: request.source.cameraId, target: '—', normalization: editorClone(plan.provenance) }
      next.boundaryReuse = { scale: plan.scale, sourceFrame: request.source.frame, sourceCameraStatic: plan.sourceStaticCamera,
        sourceCount: request.source.entityIds.length, destinationCount: request.entityIds.length }
      const errors = photographyErrors(next)
      if (errors.length) throw new Error(t('photo.invalid', { fields: errors.join(', ') }))
      return next
    }
    function inspectionReceiptValid(receipt, request, digest) {
      const artifacts = receipt?.artifacts, view = request.views[0]
      return Boolean(receipt?.revision === request.revision && receipt?.sourceRevision === request.revision && receipt?.mode === request.mode
        && (!digest || receipt.sourceDigest === digest) && Array.isArray(artifacts) && artifacts.length === 1
        && artifacts.every(artifact => artifact.kind === 'diagnostic' && artifact.mode === request.mode && artifact.sourceRevision === request.revision
          && artifact.cameraId === view.cameraId && artifact.frame === view.frame && artifact.mime === 'image/png'
          && typeof artifact.path === 'string' && artifact.path && /^[a-f0-9]{64}$/.test(artifact.sha256 || '')))
    }

    const ASSET_TYPES = ['glb', 'png', 'jpg', 'jpeg', 'hdr', 'exr']
    const ASSET_CHANNELS = ['baseColor', 'roughness', 'metallic', 'normal', 'alpha', 'emissionColor']
    const assetKey = asset => JSON.stringify([asset.id, asset.sha256, asset.path])
    const assetKind = asset => ['gltf', 'glb', 'obj'].includes(asset.type) ? 'model' : ['hdr', 'exr'].includes(asset.type) ? 'environment' : 'image'
    const assetBytes = value => {
      if (!Number.isFinite(value)) return '—'
      const unit = value >= 1048576 ? ['MiB', 1048576] : value >= 1024 ? ['KiB', 1024] : ['B', 1]
      return `${(value / unit[1]).toLocaleString(undefined, { maximumFractionDigits: 2 })} ${unit[0]}`
    }
    // File handles stay outside snapshots. This metadata never invents paths that
    // ordinary multi-selection cannot provide; the Host repeats all validation.
    function assetBundleSelection(files, mode, limits) {
      const selected = Array.from(files || []), fail = (message = t('assets.bundleInvalid')) => { throw new Error(message) }
      if (!limits?.bundleUpload || !Number.isSafeInteger(limits.maxBytes) || limits.maxBytes <= 0) fail(t('assets.needLibrary'))
      if (!['files', 'directory'].includes(mode) || !selected.length || selected.length > limits.bundleUpload.maxFiles) fail()
      let root = null, totalBytes = 0
      const paths = new Set(), directories = new Map()
      const members = selected.map(file => {
        let path = file.name
        if (mode === 'directory') {
          const relative = file.webkitRelativePath
          if (typeof relative !== 'string' || relative.indexOf('/') <= 0) fail(t('assets.bundleDirectoryMissing'))
          const folder = relative.slice(0, relative.indexOf('/'))
          if (root !== null && root !== folder) fail(t('assets.bundleDirectoryMissing'))
          root = folder; path = relative.slice(relative.indexOf('/') + 1)
        }
        if (typeof path !== 'string' || path.length > 1024 || /[\\:\x00-\x1f\x7f]/.test(path)
          || (mode === 'files' && path.includes('/')) || !Number.isSafeInteger(file.size) || file.size < 0) fail()
        const segments = path.split('/'), key = path.normalize('NFC').toLowerCase()
        if (segments.some(part => !part || part === '.' || part === '..' || /[. ]$/.test(part)
          || /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(part)
          || part.toLowerCase() === '.deepblend-lock.json') || paths.has(key)) fail()
        paths.add(key)
        for (let i = 1; i < segments.length; i++) {
          const directory = segments.slice(0, i).join('/'), normalized = directory.normalize('NFC').toLowerCase()
          if (directories.has(normalized) && directories.get(normalized) !== directory) fail()
          directories.set(normalized, directory)
        }
        totalBytes += file.size
        if (!Number.isSafeInteger(totalBytes) || totalBytes > limits.maxBytes) fail()
        return { path, bytes: file.size }
      })
      if ([...paths].some(path => directories.has(path))) fail()
      const entrypoints = members.filter(file => file.bytes > 0 && /\.(gltf|glb|obj)$/i.test(file.path)).map(file => file.path)
      if (!entrypoints.length) fail()
      return { mode, files: members, totalBytes, entrypoints, entrypoint: '' }
    }
    function assetEditor(draft) {
      const original = draft.scene.nodes.entities.find(entity => entity.id === draft.entityId)
      if (!original) return null
      const editor = { original, materials: draft.scene.nodes.materials, tracks: draft.scene.nodes.animationTracks || [],
        material: { target: draft.target, partId: draft.partId, slotIndex: draft.slotIndex } }
      editorSelectMaterial(editor, editorEffectiveMaterialId(editor))
      return editor
    }
    function pairedAssetEditor(draft, primary = assetEditor(draft)) {
      if (draft.kind !== 'image' || draft.channel !== 'baseColor'
        || draft.target !== 'entity' || draft.scope !== 'local' || draft.newMaterial) return null
      const joint = draft.scene.halfLaps?.find(pair => editorHalfLapPartner(pair, draft.entityId))
      const entityId = editorHalfLapPartner(joint, draft.entityId)
      if (!entityId) return null
      const partner = assetEditor({ ...draft, entityId })
      return [primary, partner].every(editor => {
        const entity = editor?.original, material = editor?.material.definition
        return entity?.kind === 'generator' && entity.generator?.shape === 'mesh' && !entity.locked
          && ['principled', 'glass'].includes(material?.shader)
          && !editor.tracks.some(track => track.targetKind === 'material' && track.targetId === material.id)
      }) ? partner : null
    }

    function resetAssetBinding(draft) {
      const source = draft.newMaterial ? null : assetEditor(draft)?.material.definition
      draft.binding = editorClone(source?.images?.[draft.channel] || {})
      draft.includeTimberPartner = false
      draft.uvProjection = null
      draft.replaceTexture = false
    }
    function createAssetDraft(scene, projectId, entry, inspection, entityId) {
      const id = `ui-asset-${Date.now().toString(36)}-${++editorSequence}`
      const draft = { projectId, baseRevision: scene.revision, scene: editorClone(scene), entry: editorClone(entry),
        inspection: editorClone(inspection), kind: assetKind(entry.asset), newEntityId: id, newMaterialId: `${id}-material`,
        location: [0, 0, 0], rotationEuler: [0, 0, 0], scale: 1, hideEntityId: '', makeSubject: false,
        entityId: entityId || scene.nodes.entities.find(item => item.kind !== 'empty')?.id || '',
        target: 'entity', partId: '', slotIndex: '', scope: 'local', newMaterial: false,
        channel: 'baseColor', binding: {}, replaceTexture: false,
        world: editorClone(scene.world || {}), strength: scene.world?.strength ?? 1,
        rotation: scene.world?.environment?.rotation ?? 0 }
      resetAssetBinding(draft)
      return draft
    }
    function appendImageAssetOperations(operations, draft, asset, fail, editor = assetEditor(draft)) {
      const target = editor?.original
      if (!editor || target.kind === 'empty' || target.locked) fail('target')
      if (!['entity', 'part', 'slot'].includes(draft.target) || !['local', 'shared'].includes(draft.scope)) fail('target scope')
      if (draft.target !== 'entity') {
        const part = target.assetParts?.find(item => item.partId === draft.partId)
        const sourceAsset = draft.scene.nodes.assets.find(item => item.id === target.assetId)
        if (target.kind !== 'asset-instance' || !part || part.selectorVersion !== 1 || !sourceAsset?.sha256 || part.assetSha256 !== sourceAsset.sha256) fail('source part inventory')
        if (draft.target === 'slot' && (draft.slotIndex === '' || !part.sourceMaterialSlots.some(slot => slot.index === Number(draft.slotIndex)))) fail('source slot')
      }
      const original = editor.material.definition
      if (!draft.newMaterial && (!original || !['principled', 'glass'].includes(original.shader))) throw new Error(t('assets.nativeHelp'))
      const animated = editor.tracks.filter(track => track.targetKind === 'material' && track.targetId === original?.id)
      if (!draft.newMaterial && draft.scope === 'local' && animated.length) throw new Error(t('assets.localAnimated'))
      if (!draft.newMaterial && animated.some(track => track.property === draft.channel || track.property?.startsWith(`${draft.channel}.`))) throw new Error(t('assets.animatedChannel'))
      if (!ASSET_CHANNELS.includes(draft.channel)) fail('image channel')
      const binding = { ...editorClone(draft.binding), assetId: asset.id }
      if (binding.uvMap !== undefined && (typeof binding.uvMap !== 'string' || !binding.uvMap.trim())) fail('UV name')
      for (const key of ['scale', 'offset']) if (binding[key] !== undefined && (!Array.isArray(binding[key]) || binding[key].length !== 3 || !binding[key].every(Number.isFinite))) fail(key)
      if (binding.channel !== undefined && (!['roughness', 'metallic', 'alpha'].includes(draft.channel) || !['r', 'g', 'b', 'a'].includes(binding.channel))) fail('image channel')
      if (binding.strength !== undefined && (draft.channel !== 'normal' || !Number.isFinite(binding.strength) || binding.strength < 0 || binding.strength > 10)) fail('normal strength')
      const material = draft.newMaterial ? { id: draft.newMaterialId, shader: 'principled', parameters: { baseColor: [0.8, 0.8, 0.8, 1], roughness: 0.5, metallic: 0 } } : editorClone(original)
      if (material.texture && !draft.replaceTexture) fail('procedural texture must be explicitly replaced')
      const images = { ...editorClone(material.images || {}), [draft.channel]: binding }
      let materialId = material.id
      if (draft.newMaterial || draft.scope === 'local') {
        materialId = draft.newMaterialId; material.id = materialId; material.images = images; delete material.texture
        operations.push({ op: 'material.add', material })
        if (draft.target === 'entity') operations.push({ op: 'entity.material.set', entityId: draft.entityId, materialId })
        else {
          const slotIndex = draft.target === 'slot' ? Number(draft.slotIndex) : undefined
          const bindings = editorClone(target.materialBindings || []).filter(binding => !(binding.partId === draft.partId && binding.slotIndex === slotIndex))
          bindings.push({ partId: draft.partId, ...(slotIndex === undefined ? {} : { slotIndex }), materialId })
          operations.push({ op: 'entity.materialBindings.set', entityId: draft.entityId, materialBindings: bindings })
        }
      } else {
        if (material.texture) operations.push({ op: 'material.texture.set', materialId, texture: null })
        operations.push({ op: 'material.images.set', materialId, images })
      }
    }

    function buildAssetPatch(draft) {
      if (!draft) throw new Error(t('assets.invalid', { field: 'draft' }))
      const fail = field => { throw new Error(t('assets.invalid', { field })) }
      let asset = draft.entry.asset
      const operations = []
      if (!asset || ![...ASSET_TYPES, 'gltf', 'obj'].includes(asset.type) || !/^[a-f0-9]{64}$/.test(asset.sha256 || '')) fail('asset')
      if (draft.inspection?.kind !== assetKind(asset) || draft.kind !== assetKind(asset)) fail('inspection')
      let declared = draft.scene.nodes.assets.find(item => item.id === asset.id)
      if (declared && (declared.sha256 !== asset.sha256 || declared.path !== asset.path || declared.type !== asset.type)) {
        const alias = `${draft.newEntityId}-source`
        if (!/^[A-Za-z][A-Za-z0-9_-]*$/.test(alias) || draft.scene.nodes.assets.some(item => item.id === alias)) fail('asset ID')
        asset = { ...asset, id: alias }
        declared = null
      }
      if (!declared) operations.push({ op: 'asset.add', asset: { ...editorClone(asset),
        ...(asset.license === undefined && draft.entry.license ? { license: { source: draft.entry.license } } : {}) } })
      if (draft.kind === 'model') {
        if (!/^[A-Za-z][A-Za-z0-9_-]*$/.test(draft.newEntityId) || draft.scene.nodes.entities.some(item => item.id === draft.newEntityId)) fail('object ID')
        if (![draft.location, draft.rotationEuler].every(values => Array.isArray(values) && values.length === 3 && values.every(Number.isFinite))) fail('transform')
        if (!Number.isFinite(draft.scale) || draft.scale <= 0) fail('scale')
        operations.push({ op: 'entity.add', entity: { id: draft.newEntityId, type: 'asset-instance', assetId: asset.id,
          transform: { location: [...draft.location], rotationEuler: [...draft.rotationEuler], scale: [draft.scale, draft.scale, draft.scale] } } })
        if (typeof draft.hideEntityId !== 'string' || typeof draft.makeSubject !== 'boolean') fail('model options')
        if (draft.hideEntityId) {
          const hidden = draft.scene.nodes.entities.find(entity => entity.id === draft.hideEntityId)
          if (!hidden || hidden.visible === false || hidden.locked || hidden.kind === 'empty') fail('existing object')
          if (draft.scene.project.reviewSubjectId === hidden.id && !draft.makeSubject) throw new Error(t('assets.hideSubjectError'))
          operations.push({ op: 'entity.visibility.set', entityId: hidden.id, visible: false })
        }
        if (draft.makeSubject) operations.push({ op: 'project.reviewSubject.set', entityId: draft.newEntityId })
      } else if (draft.kind === 'environment') {
        if (!Number.isFinite(draft.strength) || draft.strength < 0 || draft.strength > 1000 || !Number.isFinite(draft.rotation)) fail('environment')
        operations.push({ op: 'world.set', world: { ...editorClone(draft.world), strength: draft.strength,
          environment: { ...editorClone(draft.world.environment || {}), assetId: asset.id, rotation: draft.rotation } } })
      } else {
        const partner = draft.includeTimberPartner ? pairedAssetEditor(draft) : null
        if (draft.includeTimberPartner && !partner) throw new Error(t('assets.timberPairUnavailable'))
        appendImageAssetOperations(operations, draft, asset, fail)
        if (partner) appendImageAssetOperations(operations, {
          ...draft, entityId: partner.original.id, newMaterialId: `${draft.newMaterialId}-partner`,
        }, asset, fail, partner)
        if (draft.uvProjection) {
          const { quarterTurns, scale } = draft.uvProjection
          if (!partner || !Number.isInteger(quarterTurns) || quarterTurns < 0 || quarterTurns > 3) fail(t('editor.uv.direction'))
          if (!Number.isFinite(scale) || scale < 0.0001 || scale > 10000) throw new Error(t('editor.uv.scaleInvalid'))
          if (draft.binding.uvMap && draft.binding.uvMap !== 'UVMap') throw new Error(t('assets.rebuildDefaultUv'))
          for (const entityId of [draft.entityId, partner.original.id]) operations.push({ op: 'entity.uv.project', entityId, quarterTurns, scale })
        }
      }
      return { projectId: draft.projectId, baseRevision: draft.baseRevision, saveCheckpoint: true, renderPreview: true, actor: 'ui', operations }
    }
    function assetDraftError(draft) { try { buildAssetPatch(draft); return null } catch (error) { return error.message } }

    function assetTimberUvPreviewIntent(state, draft = state.assetDrafts?.[state.activeProjectId], patch) {
      if (!draft?.includeTimberPartner || !draft.uvProjection) return null
      const source = timberUvPreviewSource(state, draft), partner = pairedAssetEditor(draft)
      if (!source || !partner) return null
      try { patch ??= buildAssetPatch(draft) } catch { return null }
      const key = JSON.stringify(['asset', source, patch])
      return { ...source, kind: 'asset', key, patch, entities: [draft.entityId, partner.original.id] }
    }

    function inspectionForm(state) {
      const scene = state.selected?.scene
      if (!scene) return null
      return state.inspectionForms?.[state.activeProjectId] || {
        cameraId: scene.project.activeCamera || scene.nodes.cameras[0]?.id || '',
        frame: scene.project.frameStart ?? 1, mode: 'beauty', samples: 16,
      }
    }
    function inspectionFormValid(form, scene) {
      return Boolean(form && scene?.revision && scene.nodes.cameras.some(camera => camera.id === form.cameraId)
        && ['beauty', 'clay'].includes(form.mode) && Number.isInteger(form.frame)
        && form.frame >= scene.project.frameStart && form.frame <= scene.project.frameEnd
        && Number.isInteger(form.samples) && form.samples >= 1 && form.samples <= 512)
    }

    const reviewSelectionKey = state => JSON.stringify([state.projectsRoot, state.storeIdentity, state.activeProjectId])
    function reviewSelectionFor(state) {
      const scene = state.selected?.scene
      if (!scene) return null
      return state.reviewSelections?.[reviewSelectionKey(state)] || { baseRevision: scene.revision,
        mode: state.selectedReviewViewsSupported ? 'selected' : 'standard', views: [{ id: 'review-1',
          cameraId: scene.project.activeCamera || scene.nodes.cameras?.[0]?.id || '', frame: scene.project.frameStart ?? 1 }] }
    }
    function reviewSelectionValid(state, selection = reviewSelectionFor(state)) {
      const scene = state.selected?.scene
      if (!scene || scene.project?.id !== state.activeProjectId || !selection || !state.selectedReviewViewsSupported || selection.baseRevision !== scene.revision
        || !/^[a-f0-9]{64}$/.test(state.storeIdentity || '') || !/^[a-f0-9]{64}$/.test(scene.digest || '')
        || !Array.isArray(selection.views) || selection.views.length < 1 || selection.views.length > 4) return false
      const pairs = new Set()
      return selection.views.every(view => {
        const pair = JSON.stringify([view.cameraId, view.frame])
        if (!scene.nodes.cameras.some(camera => camera.id === view.cameraId) || !Number.isSafeInteger(view.frame)
          || view.frame < scene.project.frameStart || view.frame > scene.project.frameEnd || pairs.has(pair)) return false
        pairs.add(pair); return true
      })
    }
    function completedReviewViews(state) {
      const scene = state.selected?.scene
      if (!scene) return []
      const pairs = new Map()
      for (const job of snapshotImages(state, scene.revision).slice().sort((a, b) => String(a.jobId).localeCompare(String(b.jobId)))) {
        const cameraId = job.cameraId, frame = job.delivery.image.frame
        if (!scene.nodes.cameras.some(camera => camera.id === cameraId) || frame < scene.project.frameStart || frame > scene.project.frameEnd) continue
        const pair = JSON.stringify([cameraId, frame]); pairs.delete(pair); pairs.set(pair, { cameraId, frame })
      }
      return [...pairs.values()].slice(-4).map((view, i) => ({ id: `review-${i + 1}`, ...view }))
    }

    const REFERENCE_PURPOSES = ['geometry', 'materials', 'lighting', 'goalFit']
    const REFERENCE_MAX_BYTES = 8 * 1024 * 1024
    function createBriefDraft(scene, projectId) {
      const goal = scene.project.goal ?? '', referenceImages = editorClone(scene.project.referenceImages || [])
      const reviewSubjectId = scene.project.reviewSubjectId ?? null
      return { projectId, baseRevision: scene.revision, goal, referenceImages, reviewSubjectId,
        reviewSubject: editorClone(scene.reviewSubject || null), entities: editorClone(scene.nodes.entities || []),
        original: { goal, referenceImages: editorClone(referenceImages), reviewSubjectId }, assets: editorClone(scene.nodes.assets || []), pendingAssets: {} }
    }
    function briefContentDirty(draft) { return !editorEqual(draft.goal, draft.original.goal) || !editorEqual(draft.referenceImages, draft.original.referenceImages) }
    function briefDirty(draft) {
      return Boolean(draft && (briefContentDirty(draft) || draft.reviewSubjectId !== draft.original.reviewSubjectId))
    }
    function projectHasUnsavedDrafts(state) {
      return briefDirty(state.briefDrafts[state.activeProjectId])
        || Object.values(state.editorDrafts || {}).some(draft => draft.projectId === state.activeProjectId && editorDirty(draft))
        || photographyDirty(photographyDraftFor(state))
        || Boolean(state.assetDrafts?.[state.activeProjectId])
        || state.forms.patch !== null
        || assemblyDirty(assemblyDraftFor(state))
        || placementDirty(placementDraftFor(state))
        || cameraFitDirty(cameraFitDraftFor(state))
    }
    const assemblyKey = state => JSON.stringify([state.projectsRoot, state.activeProjectId])
    const cameraFitDraftFor = state => state.cameraFitDrafts?.[assemblyKey(state)] || null
    const cameraFitDirty = draft => Boolean(draft?.attempt || draft?.touched)
    function createCameraFitDraft(scene, projectId, projectsRoot, source) {
      const entities = (scene.nodes.entities || []).filter(entity => ['generator', 'asset-instance'].includes(entity.kind))
      const complete = source?.placement?.available === true ? source.placement.memberEntityIds : null
      const entityIds = complete?.length && complete.length <= 64 && complete.every(id => entities.some(entity => entity.id === id))
        ? [...complete].sort() : scene.reviewSubject?.available && entities.some(entity => entity.id === scene.reviewSubject.id) ? [scene.reviewSubject.id] : []
      const key = newCreationKey()
      return { projectId, projectsRoot, baseRevision: scene.revision, entities: editorClone(entities),
        cameras: (scene.nodes.cameras || []).map(camera => camera.id), entityIds,
        cameraId: scene.project.activeCamera || scene.nodes.cameras?.[0]?.id || '',
        fittedCameraId: key.replace(/^create-/, 'complete-'), idempotencyKey: key,
        frame: Math.min(scene.project.frameEnd ?? 24, Math.max(scene.project.frameStart ?? 1, 24)), marginPercent: 3,
        completeEntityIds: complete ? [...complete].sort() : null, touched: false, attempt: null, storageError: false }
    }
    const motionKey = state => JSON.stringify([state.projectsRoot, state.storeIdentity, state.activeProjectId])
    function wideFramePlan(scene) {
      if (!scene?.renderProfiles || !scene?.project) return null
      const profiles = []
      for (const name of ['preview', 'final']) {
        const resolution = scene.renderProfiles[name]?.resolution
        if (!Array.isArray(resolution) || resolution.length !== 2 || !resolution.every(value => Number.isSafeInteger(value) && value >= 16 && value <= 16384)) return null
        const [width, height] = resolution
        const wide = width * 9 === height * 16
        const newWidth = wide ? width : Math.floor(Math.min(width, Math.sqrt(width * height * 16 / 9)) / 16) * 16
        if (newWidth < 32 || newWidth > 16384) return null
        const after = wide ? [...resolution] : [newWidth, newWidth * 9 / 16]
        if (after[1] < 16 || after[0] * after[1] > width * height) return null
        profiles.push({ name, before: [...resolution], after })
      }
      return { profiles, changed: scene.project.aspectRatio !== '16:9' || profiles.some(item => !editorEqual(item.before, item.after)) }
    }
    const motionDraftFor = state => state.motionDrafts?.[motionKey(state)] || null
    function createMotionDraft(scene, projectId, projectsRoot, storeIdentity, source) {
      const fit = createCameraFitDraft(scene, projectId, projectsRoot, source)
      const tagged = fit.entities.filter(entity => entity.visible !== false && entity.tags?.includes('hero-product')).map(entity => entity.id).sort()
      const animated = new Set((scene.nodes.animationTracks || []).filter(track => track.targetKind === 'camera').map(track => track.targetId))
      const cameraRestrictions = Object.fromEntries((scene.nodes.cameras || []).flatMap(camera => animated.has(camera.id) ? [[camera.id, 'animated']]
        : camera.targetEntityId ? [[camera.id, 'targeted']] : []))
      return { projectId, projectsRoot, storeIdentity, baseRevision: scene.revision, entities: fit.entities,
        cameras: fit.cameras, cameraRestrictions, completeEntityIds: fit.completeEntityIds, taggedEntityIds: tagged.length <= 128 ? tagged : [], taggedOverflow: tagged.length > 128, entityIds: fit.entityIds, cameraId: fit.cameraId,
        seconds: '6', amount: '8', direction: 'forward', allowRangeExtension: false, result: null, storageError: false, touched: false }
    }
    function validMotionDraft(draft) {
      return Boolean(draft && draft.cameras.includes(draft.cameraId) && !draft.cameraRestrictions?.[draft.cameraId] && draft.entityIds.length > 0 && draft.entityIds.length <= 128
        && new Set(draft.entityIds).size === draft.entityIds.length && draft.entityIds.every(id => draft.entities.some(entity => entity.id === id && entity.visible !== false))
        && Number.isFinite(Number(draft.seconds)) && Number(draft.seconds) >= 1 && Number(draft.seconds) <= 10
        && Number.isFinite(Number(draft.amount)) && Number(draft.amount) >= 1 && Number(draft.amount) <= 20
        && ['forward', 'backward'].includes(draft.direction))
    }
    const motionStorageKey = (root, identity, id) => `deepblend.motion-preview/v1:${JSON.stringify([root, identity, id])}`
    function validMotionReceipt(receipt, draft) {
      return Boolean(receipt && /^[a-f0-9-]{36}$/.test(receipt.id || '') && /^[a-f0-9]{64}$/.test(receipt.intentSha256 || '')
        && receipt.projectId === draft.projectId && receipt.baseRevision === draft.baseRevision
        && /^[a-zA-Z][a-zA-Z0-9._-]{0,127}$/.test(receipt.cameraId || '') && receipt.sourceCameraId === draft.cameraId
        && Number.isSafeInteger(receipt.expiresAt) && Number.isSafeInteger(receipt.frameStart) && Number.isSafeInteger(receipt.frameEnd)
        && Number.isSafeInteger(receipt.fps) && receipt.video && /^[a-f0-9]{64}$/.test(receipt.video.sha256 || '')
        && Number.isSafeInteger(receipt.video.bytes) && receipt.video.bytes > 0 && receipt.video.bytes <= 32 * 1024 * 1024
        && Number.isSafeInteger(receipt.video.frames) && receipt.video.frames === receipt.frameEnd - receipt.frameStart + 1)
    }
    const cameraFitInvalid = draft => !draft || !draft.cameras.includes(draft.cameraId)
      || draft.entityIds.length < 1 || draft.entityIds.length > 64 || new Set(draft.entityIds).size !== draft.entityIds.length
      || draft.entityIds.some(id => !draft.entities.some(entity => entity.id === id))
      || draft.frame === '' || !Number.isSafeInteger(Number(draft.frame)) || Number(draft.frame) < 0 || Number(draft.frame) > 1e6
      || draft.marginPercent === '' || !Number.isFinite(Number(draft.marginPercent)) || Number(draft.marginPercent) < 0 || Number(draft.marginPercent) > 25
    const cameraFitStorageKey = (root, id) => `deepblend.workbench.camera-fit.v1:${JSON.stringify([root, id])}`
    function readCameraFitAttempt(storage, root, id) {
      const raw = storage?.getItem(cameraFitStorageKey(root, id))
      if (raw === undefined || raw === null) return null
      if (raw.length > 16384) throw Error('Invalid saved complete-view request')
      const body = JSON.parse(raw)
      if (!body || body.projectsRoot !== root || !/^r[0-9]{4,}$/.test(body.baseRevision || '')
        || !Array.isArray(body.entityIds) || body.entityIds.length < 1 || body.entityIds.length > 64
        || body.entityIds.some(value => typeof value !== 'string' || !value || value.length > 128) || new Set(body.entityIds).size !== body.entityIds.length
        || !['cameraId', 'fittedCameraId', 'idempotencyKey'].every(key => typeof body[key] === 'string' && body[key].length > 0 && body[key].length <= 128)
        || body.cameraId === body.fittedCameraId || !Number.isSafeInteger(body.frame) || body.frame < 0 || body.frame > 1e6
        || !Number.isFinite(body.margin) || body.margin < 0 || body.margin > .25
        || Object.keys(body).some(key => !['projectsRoot', 'baseRevision', 'entityIds', 'cameraId', 'fittedCameraId', 'frame', 'margin', 'idempotencyKey'].includes(key))) throw Error('Invalid saved complete-view request')
      return body
    }
    const assemblyDraftFor = state => state.assemblyDrafts?.[assemblyKey(state)] || null
    const assemblyDirty = draft => Boolean(draft && Object.entries(draft.values).some(([id, value]) => value === '' || Number(value) !== draft.original[id]))
    const assemblyInvalid = draft => !draft || draft.parameters.some(parameter => {
      const raw = draft.values[parameter.id], value = Number(raw)
      return raw === '' || !Number.isFinite(value) || value < parameter.minimum || value > parameter.maximum
    })
    function savedAssemblyPreviewCamera(state, source) {
      const history = state.previews, scene = state.selected?.scene
      const cameras = previewCameraOptions(state, source)
      if (cameras.length < 2 || history?.projectId !== source.projectId
          || history.currentRevision !== source.revision || scene?.revision !== source.revision || !scene.digest) return ''
      const revision = history.revisions.find(entry => entry.revision === source.revision)
      const cameraId = revision?.previews?.findLast(preview => preview.kind === 'preview'
        && preview.sourceRevision === source.revision && preview.sourceDigest === scene.digest
        && preview.path && preview.sha256)?.cameraId
      return cameras.includes(cameraId) && cameraId !== scene.project.activeCamera ? cameraId : ''
    }
    function createAssemblyDraft(source, projectsRoot, previewCameraId = '') {
      const values = Object.fromEntries(source.parameters.map(parameter => [parameter.id, parameter.value]))
      return { projectId: source.projectId, projectsRoot, baseRevision: source.revision,
        parameters: editorClone(source.parameters), values, original: { ...values }, previewCameraId, idempotencyKey: newCreationKey(), attempt: null }
    }
    const placementDraftFor = state => state.placementDrafts?.[assemblyKey(state)] || null
    const placementDirty = draft => Boolean(draft && (draft.attempt || draft.supportEntityId
      || Object.entries(draft.values).some(([id, value]) => value === '' || Number(value) !== draft.original[id])))
    const placementLimits = { x: [-1e6, 1e6], y: [-1e6, 1e6], z: [-1e6, 1e6], yaw: [-360, 360],
      pivotX: [-1e6, 1e6], pivotY: [-1e6, 1e6], pivotZ: [-1e6, 1e6], clearance: [0, 1000], frame: [0, 1e6] }
    const placementFieldInvalid = (draft, id) => {
      const value = Number(draft.values[id]), [min, max] = placementLimits[id]
      return draft.values[id] === '' || !Number.isFinite(value) || value < min || value > max || id === 'frame' && !Number.isSafeInteger(value)
    }
    const placementInvalid = draft => !draft || !draft.supportEntityId || !draft.supports.some(entity => entity.id === draft.supportEntityId)
      || Object.keys(placementLimits).some(id => placementFieldInvalid(draft, id))
    function createPlacementDraft(source, scene, projectsRoot) {
      const placement = source.placement, pivot = placement.defaultPose.pivotMm
      const values = { x: 0, y: 0, z: 0, yaw: 0, pivotX: pivot[0], pivotY: pivot[1], pivotZ: pivot[2], clearance: 0,
        frame: Math.min(scene.project.frameEnd ?? 24, Math.max(scene.project.frameStart ?? 1, 24)) }
      return { projectId: source.projectId, projectsRoot, baseRevision: source.revision, subjectEntityId: placement.subjectEntityId,
        memberEntityIds: editorClone(placement.memberEntityIds), supports: editorClone(scene.nodes.entities.filter(entity =>
          ['generator', 'asset-instance'].includes(entity.kind) && !placement.memberEntityIds.includes(entity.id))), supportEntityId: '',
        values, original: { ...values }, idempotencyKey: newCreationKey(), attempt: null }
    }
    function briefValid(draft) {
      return Boolean(draft && typeof draft.goal === 'string' && draft.goal.length <= 2000 && draft.referenceImages.length <= 4
        && (draft.reviewSubjectId === null || typeof draft.reviewSubjectId === 'string' && draft.reviewSubjectId.length > 0)
        && draft.referenceImages.every(reference => typeof reference.label === 'string' && reference.label.trim().length > 0 && reference.label.length <= 160
          && (reference.notes === undefined || typeof reference.notes === 'string' && reference.notes.length <= 1000)
          && Array.isArray(reference.purposes) && reference.purposes.length > 0 && reference.purposes.length <= 4
          && new Set(reference.purposes).size === reference.purposes.length && reference.purposes.every(purpose => REFERENCE_PURPOSES.includes(purpose))))
    }
    function buildBriefPatch(draft) {
      if (!briefValid(draft)) throw new Error(t('brief.invalid'))
      const used = new Set(draft.referenceImages.map(reference => reference.assetId))
      const operations = Object.values(draft.pendingAssets).filter(asset => used.has(asset.id) && !draft.assets.some(existing => existing.id === asset.id))
        .map(asset => ({ op: 'asset.add', asset: editorClone(asset) }))
      if (briefContentDirty(draft)) operations.push({ op: 'project.brief.set', goal: draft.goal, referenceImages: editorClone(draft.referenceImages) })
      if (draft.reviewSubjectId !== draft.original.reviewSubjectId) operations.push({ op: 'project.reviewSubject.set', entityId: draft.reviewSubjectId })
      return { projectId: draft.projectId, baseRevision: draft.baseRevision, actor: 'ui', saveCheckpoint: true, renderPreview: false, operations }
    }

    const EDITOR_RENDER_FIELDS = ['engine', 'resolution', 'resolutionPercentage', 'samples', 'filmTransparent', 'viewTransform', 'look', 'exposure', 'fps', 'frameStart', 'frameEnd']
    function editorPreviewPair(comparison) {
      const previews = (list, revision) => (list || []).filter(item => item.kind === 'preview' && item.path && item.sha256)
        .map(item => previewSource({ revision }, item)).filter(item => item.sourceRevision === revision)
      const after = previews(comparison.afterPreviews, comparison.after).at(-1) || null
      const positiveInteger = value => Number.isInteger(value) && value > 0
      const known = item => {
        const renderSettings = item?.renderConfig
        return Boolean(item && typeof item.cameraId === 'string' && item.cameraId.length > 0 && Number.isInteger(item.frame)
          && positiveInteger(item.width) && positiveInteger(item.height) && positiveInteger(item.samples)
          && typeof item.engine === 'string' && item.engine.length > 0 && renderSettings
          && EDITOR_RENDER_FIELDS.every(key => Object.hasOwn(renderSettings, key))
          && renderSettings.engine === item.engine && renderSettings.samples === item.samples
          && Array.isArray(renderSettings.resolution) && renderSettings.resolution.length === 2 && renderSettings.resolution.every(positiveInteger)
          && positiveInteger(renderSettings.resolutionPercentage) && renderSettings.resolutionPercentage <= 100
          && Math.floor(renderSettings.resolution[0] * renderSettings.resolutionPercentage / 100) === item.width
          && Math.floor(renderSettings.resolution[1] * renderSettings.resolutionPercentage / 100) === item.height
          && typeof renderSettings.filmTransparent === 'boolean' && typeof renderSettings.viewTransform === 'string' && renderSettings.viewTransform.length > 0
          && typeof renderSettings.look === 'string' && Number.isFinite(renderSettings.exposure) && positiveInteger(renderSettings.fps)
          && Number.isInteger(renderSettings.frameStart) && Number.isInteger(renderSettings.frameEnd) && renderSettings.frameEnd >= renderSettings.frameStart)
      }
      const identity = item => JSON.stringify([item.cameraId, item.frame, item.width, item.height, ...EDITOR_RENDER_FIELDS.map(key => item.renderConfig[key])])
      const before = known(after) ? previews(comparison.beforePreviews, comparison.before).findLast(item => known(item) && identity(item) === identity(after)) || null : null
      return { beforeArtifact: before ? editorClone(before) : null,
        afterArtifact: after ? editorClone(after) : null,
        reason: !after ? 'no-preview' : !known(after) ? 'unknown-settings' : before ? null : 'no-matching-baseline' }
    }

    // =========================================================================
    // §F  Talking to the Host
    // =========================================================================

    /**
     * The one place this half notices a deployment older than itself.
     *
     * Both shapes a stale Host produces are covered, because MEASURED against the
     * process that was really running (the M0-era UI half, still serving on 3080):
     *
     *   GET /deepblend/capabilities   → 200 with the settings card, and no `route`
     *                                   field (its route is registered as a PREFIX
     *                                   of that one path, so every sub-path of it
     *                                   answers the same card)
     *   GET /deepblend/state          → 404 with an EMPTY body: no content type,
     *                                   nothing to parse
     *
     * The first is a successful wrong answer, the second is not JSON at all, and a
     * panel that only checked `ok` or only caught a parse error would report the
     * wrong problem in one of the two cases. So both end up here.
     *
     * @param {string} expectedRoute
     * @param {{ status?: number, detail?: string, payload?: any }} observed
     */
    function staleHostError(expectedRoute, observed) {
      const version = observed && observed.payload && observed.payload.hostApiVersion
        ? observed.payload.hostApiVersion
        : t('common.unknown')
      const detail = observed && observed.detail ? t('host.observedResponse', { detail: observed.detail }) : ''
      return {
        code: 'UI_HOST_API_STALE',
        message:
          t('host.stale', { route: expectedRoute }) +
          t('host.staleDetail', { detail, version, needed: EXPECTED_HOST_API }) +
          t('workbench.restartHint'),
      }
    }

    /**
     * Read one Host route once, with the stale-deployment diagnosis applied.
     *
     * A page refresh re-runs exactly this, which is why the panel rebuilds itself
     * from the Host (SPEC §20 M4 「UI 刷新后可从 Host 恢复权威状态」) — and why the
     * standalone page inherits that property for free.
     *
     * @param {typeof fetch} fetchImpl
     * @param {string} path
     * @param {string|null} expectedRoute
     * @returns {Promise<{ status: 'ok'|'error'|'stale', payload: any, error: any }>}
     */
    async function readRoute(fetchImpl, path, expectedRoute) {
      try {
        const response = await fetchImpl(path, { headers: { accept: 'application/json' } })
        const text = await response.text()
        let payload = null
        try {
          payload = text.length === 0 ? null : JSON.parse(text)
        } catch {
          payload = null
        }
        // A route this half declared but the running Host does not serve: either
        // a body with the wrong identity, or a response that is not ours at all.
        if (expectedRoute !== null && (payload === null || payload.route !== expectedRoute)) {
          return {
            status: 'stale',
            payload: null,
            error: staleHostError(expectedRoute, {
              payload,
              status: response.status,
              detail: payload === null
                ? t('host.notJson', { status: response.status, bytes: text.length })
                : `route=${JSON.stringify(payload.route)}`,
            }),
          }
        }
        if (typeof payload?.hostApiVersion === 'number' && payload.hostApiVersion < EXPECTED_HOST_API) {
          return { status: 'stale', payload: null, error: staleHostError(expectedRoute, { payload, status: response.status }) }
        }
        if (payload && payload.ok && response.ok !== false) return { status: 'ok', payload, error: null }
        return {
          status: 'error',
          payload: null,
          error: (payload && payload.error) || { code: `HTTP_${response.status}`, message: `HTTP ${response.status}` },
        }
      } catch (error) {
        return { status: 'error', payload: null, error: { code: 'UI_FETCH_FAILED', message: String((error && error.message) || error) } }
      }
    }

    /** POST a JSON body and return the parsed payload. Errors come back as data. */
    async function postJson(fetchImpl, path, body, signal) {
      try {
        const response = await fetchImpl(path, {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'application/json' },
          body: JSON.stringify(body || {}),
          ...(signal ? { signal } : {}),
        })
        const payload = await response.json()
        if (payload && payload.ok) return { ok: true, payload }
        return { ok: false, error: (payload && payload.error) || { code: `HTTP_${response.status}`, message: `HTTP ${response.status}` } }
      } catch (error) {
        return { ok: false, error: { code: 'UI_FETCH_FAILED', message: String((error && error.message) || error) } }
      }
    }

    // =========================================================================
    // §G  The store: the workbench's state, its polling and its actions
    // =========================================================================
    //
    // Framework-free on purpose. Both faces subscribe to the same object, so
    // "what the workbench is showing" and "what a click does" are decided once —
    // the console only differs in HOW it draws the snapshot, never in what the
    // snapshot is. Local UI state (which tab, which project, the compare pair,
    // the half-typed patch) lives here too, exactly as SPEC §14.3 draws the line:
    // it decides what is DISPLAYED, never what is TRUE.

    const FILE_FIELDS = ['brief-upload', 'asset-upload', 'asset-bundle-files', 'asset-bundle-directory']
    function fileChoiceAllowed(state, field) {
      const projectId = state.activeProjectId
      if (state.status !== 'ok' || !projectId || !state.selected?.scene) return false
      if (field === 'brief-upload') {
        const draft = state.briefDrafts[projectId], work = state.briefWork[projectId] || {}
        return state.view === 'projects' && Boolean(draft) && draft.baseRevision === state.selected.scene.revision
          && !work.saving && !work.uploading && !state.visualRuns[projectId]?.busy && draft.referenceImages.length < 4
      }
      const library = state.assetLibraries[projectId]
      return state.view === 'scene' && !state.assetWork[projectId]?.busy && Boolean(library)
        && (field === 'asset-upload' ? Number.isFinite(library.limits?.maxBytes)
          : ['asset-bundle-files', 'asset-bundle-directory'].includes(field) && Boolean(library.limits?.bundleUpload))
    }
    const fileChoiceKey = (state, field) => JSON.stringify([state.fileChoiceGeneration, state.activeProjectId, state.selected?.scene?.revision, state.view, field])
    function fileChoiceProps(state, actions, field, consume) {
      const source = fileChoiceKey(state, field)
      return { key: source, 'data-field': field, 'data-file-context': source, disabled: !fileChoiceAllowed(state, field),
        onChange: event => {
          // Check before even accessing event.target.files: the old native node
          // can finish after its view/project has been replaced.
          if (!actions.acceptsFileChoice(source, field)) return
          return consume(event, source)
        } }
    }

    const SNAPSHOT_STORAGE_KEY = 'deepblend.editable-snapshots/v1'
    const snapshotContextKey = state => state.projectsRoot && state.storeIdentity && state.activeProjectId
      ? JSON.stringify([state.projectsRoot, state.storeIdentity, state.activeProjectId]) : null
    const snapshotEntry = state => state.editableSnapshots?.[snapshotContextKey(state)] || null
    const snapshotVideoJob = job => job.status === 'completed'
      && typeof job.delivery?.videoPath === 'string' && job.delivery.videoPath.length > 0
    const snapshotImageJob = job => job.status === 'completed'
      && job.delivery?.kind === 'still' && job.delivery.verified === true && Number.isSafeInteger(job.delivery.image?.frame)
      && /^[a-f0-9]{64}$/.test(job.delivery.image?.sha256 || '') && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/.test(job.jobId || '')
    const snapshotVideos = (state, revision) => (state.jobs || []).filter(job => job.revisionId === revision && snapshotVideoJob(job))
    const snapshotImages = (state, revision) => (state.jobs || []).filter(job => job.revisionId === revision && snapshotImageJob(job))
    function validSnapshotPreview(selection, revision) {
      if (!selection || typeof selection !== 'object' || Array.isArray(selection) || Object.keys(selection).length !== 2
        || typeof selection.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(selection.sha256) || typeof selection.path !== 'string') return false
      const prefix = `revisions/${revision}/previews/`
      return selection.path.startsWith(prefix) && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,250}\.png$/.test(selection.path.slice(prefix.length))
    }
    function sameSnapshotPreview(left, right) {
      if (left == null || right == null) return left == null && right == null
      return left.path === right.path && left.sha256 === right.sha256
    }
    const snapshotPreviewSelection = artifact => ({ path: artifact.path, sha256: artifact.sha256 })
    const snapshotPreviewKey = preview => preview ? JSON.stringify([preview.path, preview.sha256]) : ''
    function snapshotPreviewArtifacts(state, revision) {
      if (!state.snapshotPreviewsSupported || !state.activeProjectId || state.previews?.projectId !== state.activeProjectId
        || !Array.isArray(state.previews.revisions)) return []
      const entry = state.previews.revisions.find(item => item.revision === revision)
      if (!Array.isArray(entry?.previews) || !/^[a-f0-9]{64}$/.test(entry.digest || '')) return []
      return entry.previews.filter(artifact => artifact?.kind === 'preview' && artifact.mime === 'image/png'
        && artifact.sourceRevision === revision && artifact.sourceDigest === entry.digest
        && Number.isSafeInteger(artifact.frame) && [artifact.bytes, artifact.width, artifact.height].every(value => Number.isSafeInteger(value) && value > 0)
        && validSnapshotPreview(snapshotPreviewSelection(artifact), revision))
    }
    function snapshotPreviewArtifact(state, revision, selection) {
      return snapshotPreviewArtifacts(state, revision).find(artifact => sameSnapshotPreview(artifact, selection)) || null
    }
    const snapshotSupported = state => state.editableSnapshotProtocol === 1 && /^[a-f0-9]{64}$/.test(state.storeIdentity || '')
      && state.editableSnapshotAvailability?.available === true
    const snapshotWorking = entry => entry?.result?.state === 'preparing' || Object.values(entry?.busy || {}).some(Boolean)
    function snapshotJobSelection(state, job) {
      const entry = snapshotEntry(state)
      if (!entry || !snapshotSupported(state) || job?.delivery?.verified !== true
        || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/.test(job.jobId || '')
        || !state.selected?.revisions?.some(item => item.revision === job.revisionId)) return null
      const image = job.delivery.kind === 'still'
      if (image ? !state.snapshotImagesSupported || !snapshotImageJob(job)
        : !snapshotVideoJob(job) || !/^[a-f0-9]{64}$/.test(job.delivery.sha256 || '')) return null
      const sameRevision = entry.revision === job.revisionId
      const imageJobIds = sameRevision ? entry.imageJobIds || [] : []
      const full = image && imageJobIds.length >= 16 && !imageJobIds.includes(job.jobId)
      return {
        disabled: snapshotWorking(entry) || full,
        selection: {
          revision: job.revisionId,
          videoJobId: image ? (sameRevision ? entry.videoJobId || null : null) : job.jobId,
          imageJobIds: image && !full ? [...new Set([...imageJobIds, job.jobId])].sort() : imageJobIds,
          preview: sameRevision ? entry.preview || null : null,
        },
      }
    }
    const SNAPSHOT_POSTER_SELECTION_LIMIT = 16
    const SNAPSHOT_POSTER_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/
    const SNAPSHOT_POSTER_RESERVED_RE = /^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/iu
    const SNAPSHOT_SHA_RE = /^[a-f0-9]{64}$/
    const compareCodeUnits = (left, right) => (left < right ? -1 : left > right ? 1 : 0)
    const posterContextKey = state => state.projectsRoot && state.storeIdentity && state.activeProjectId
      ? JSON.stringify([state.projectsRoot, state.storeIdentity, state.activeProjectId])
      : state.activeProjectId || null
    const POSTER_RATIO_LABELS = {
      'poster-3x4': '3:4',
      'poster-9x16': '9:16',
      'poster-16x9': '16:9',
      'poster-1x1': '1:1',
    }
    const POSTER_SIZE_DIMENSIONS = {
      'poster-3x4': [1800, 2400],
      'poster-9x16': [1440, 2560],
      'poster-16x9': [2560, 1440],
      'poster-1x1': [2048, 2048],
    }
    const POSTER_DEFAULT_SCRIM = {
      'editorial-minimal': 0.52,
      'product-hero': 0.62,
      'architectural-split': 0.16,
      'social-vertical': 0.56,
    }
    function posterImageBoxSize(sizePreset, template) {
      const dims = POSTER_SIZE_DIMENSIONS[sizePreset]
      if (!dims) return null
      const [width, height] = dims
      if (template !== 'architectural-split') return [width, height]
      const minDim = Math.min(width, height)
      if (width > height) {
        const splitX = Math.round(width * 0.62)
        const framePad = Math.round(minDim * 0.036)
        return [splitX - framePad * 2, height - framePad * 2]
      }
      const splitY = Math.round(height * 0.70)
      const framePad = Math.round(minDim * 0.034)
      return [width - framePad * 2, splitY - framePad * 2]
    }
    function computePosterCropWarning(source, sizePreset, imageFit, template) {
      if (imageFit !== 'cover') return null
      const srcW = Number(source?.width)
      const srcH = Number(source?.height)
      const box = posterImageBoxSize(sizePreset, template)
      if (!Number.isFinite(srcW) || srcW <= 0 || !Number.isFinite(srcH) || srcH <= 0 || !box) return null
      const [dstW, dstH] = box
      const srcAspect = srcW / srcH
      const dstAspect = dstW / dstH
      if (Math.abs(srcAspect - dstAspect) < 1e-6) return null
      const axis = srcAspect > dstAspect ? 'horizontal' : 'vertical'
      const croppedFraction = axis === 'horizontal' ? Math.max(0, 1 - dstAspect / srcAspect) : Math.max(0, 1 - srcAspect / dstAspect)
      if (croppedFraction <= 0.25) return null
      return {
        sizePreset,
        ratio: POSTER_RATIO_LABELS[sizePreset] || sizePreset,
        srcW,
        srcH,
        dstW,
        dstH,
        axis,
        croppedPercent: Math.round(croppedFraction * 1000) / 10,
      }
    }
    function formatPosterWarnings(warnings) {
      if (!Array.isArray(warnings) || warnings.length === 0) return ''
      return warnings.map(item => typeof item === 'string' ? item : `[${item.code || 'WARNING'}] ${item.message || ''}`).filter(Boolean).join(' · ')
    }
    function validPosterId(value) {
      return typeof value === 'string' && SNAPSHOT_POSTER_ID_RE.test(value)
        && !SNAPSHOT_POSTER_RESERVED_RE.test(value) && !/[ .]$/.test(value)
    }
    function validPosterSelectionItem(item) {
      return Boolean(item && typeof item === 'object' && !Array.isArray(item)
        && Object.keys(item).length === 3
        && Object.hasOwn(item, 'posterId') && Object.hasOwn(item, 'specDigest') && Object.hasOwn(item, 'sha256')
        && validPosterId(item.posterId)
        && typeof item.specDigest === 'string' && SNAPSHOT_SHA_RE.test(item.specDigest)
        && typeof item.sha256 === 'string' && SNAPSHOT_SHA_RE.test(item.sha256))
    }
    function normalizePosterSelection(selection) {
      if (!Array.isArray(selection)) return []
      return selection
        .filter(item => item && typeof item === 'object')
        .map(item => ({ posterId: item.posterId, specDigest: item.specDigest, sha256: item.sha256 }))
        .sort((left, right) => compareCodeUnits(String(left.posterId || ''), String(right.posterId || '')))
    }
    function validPosterSelection(selection) {
      if (!Array.isArray(selection) || selection.length < 1 || selection.length > SNAPSHOT_POSTER_SELECTION_LIMIT) return false
      const seen = new Set()
      for (let i = 0; i < selection.length; i += 1) {
        const item = selection[i]
        if (!validPosterSelectionItem(item) || seen.has(item.posterId)) return false
        if (i > 0 && compareCodeUnits(selection[i - 1].posterId, item.posterId) >= 0) return false
        seen.add(item.posterId)
      }
      return true
    }
    function samePosterSelection(left, right) {
      const a = Array.isArray(left) ? left : [], b = Array.isArray(right) ? right : []
      if (a.length !== b.length) return false
      const normA = normalizePosterSelection(a), normB = normalizePosterSelection(b)
      for (let i = 0; i < normA.length; i += 1) {
        if (normA[i].posterId !== normB[i].posterId
          || normA[i].specDigest !== normB[i].specDigest
          || normA[i].sha256 !== normB[i].sha256) return false
      }
      return true
    }
    function snapshotPosterMode(value) {
      if (value?.posterMode === 'selected' || value?.posterMode === 'all' || value?.posterMode === 'none') return value.posterMode
      if (value?.posterSelection !== undefined) return 'selected'
      if (value?.includePosters === true) return 'all'
      return 'none'
    }
    function snapshotPosterEligibility(state, revision, poster) {
      if (!poster || poster.revision !== revision) return { ok: false, reason: 'wrong-revision' }
      if (!validPosterId(poster.posterId)) return { ok: false, reason: 'invalid-id' }
      if (!SNAPSHOT_SHA_RE.test(poster.specDigest || '') || !SNAPSHOT_SHA_RE.test(poster.sha256 || '')) {
        return { ok: false, reason: 'missing-digest' }
      }
      const source = poster.source
      if (!source || typeof source !== 'object' || Array.isArray(source)) return { ok: false, reason: 'missing-source' }
      if (source.kind !== 'render-frame') return { ok: false, reason: 'preview-only' }
      if (source.projectId !== state.activeProjectId || source.revision !== revision) return { ok: false, reason: 'wrong-revision' }
      const frame = source.frame
      const renderJobId = source.renderJobId
      if (typeof renderJobId !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/.test(renderJobId)
        || !Number.isSafeInteger(frame) || frame < 1 || frame > 999999
        || !SNAPSHOT_SHA_RE.test(source.sha256 || '')
        || source.path !== `renders/${renderJobId}/frames/frame_${String(frame).padStart(4, '0')}.png`) {
        return { ok: false, reason: 'missing-source' }
      }
      const job = (state.jobs || []).find(item => item.jobId === renderJobId)
      if (!job) return { ok: false, reason: 'missing-source' }
      if (job.revisionId !== revision || job.status !== 'completed' || job.delivery?.kind !== 'still'
        || job.delivery.verified !== true || job.delivery.image?.frame !== frame
        || job.delivery.image?.sha256 !== source.sha256
        || (job.cameraId !== undefined && (source.cameraId ?? null) !== (job.cameraId ?? null))
        || (Number.isSafeInteger(job.delivery.image?.width) && Number.isSafeInteger(source.width) && job.delivery.image.width !== source.width)
        || (Number.isSafeInteger(job.delivery.image?.height) && Number.isSafeInteger(source.height) && job.delivery.image.height !== source.height)) {
        return { ok: false, reason: 'unverified-source' }
      }
      return { ok: true, reason: null, job }
    }
    function snapshotSelectionStatuses(state, entry) {
      const revision = entry?.revision
      const selected = Array.isArray(entry?.posterSelection) ? entry.posterSelection : []
      const liveById = new Map((state.posters || []).filter(p => p.revision === revision).map(p => [p.posterId, p]))
      return selected.map(item => {
        const live = liveById.get(item.posterId) || null
        if (!live) return { item, status: 'missing', live: null, eligibility: null }
        if (live.specDigest !== item.specDigest || live.sha256 !== item.sha256) {
          return { item, status: 'stale', live, eligibility: snapshotPosterEligibility(state, revision, live) }
        }
        const eligibility = snapshotPosterEligibility(state, revision, live)
        if (!eligibility.ok) return { item, status: 'invalid-source', live, eligibility }
        return { item, status: 'ok', live, eligibility }
      })
    }
    // A compose receipt is prepended before the next state poll. It already
    // carries the new revision-wide digest, including same-ID spec edits.
    const snapshotPosterDigest = (state, revision) => (state.posters || []).find(p => p.revision === revision)?.posterDigest
    const snapshotPosterKey = (state, revision) => snapshotPosterDigest(state, revision) ||
      JSON.stringify((state.posters || []).filter(p => p.revision === revision).map(p => [p.posterId, p.sha256]).sort())
    const snapshotSameSelection = (entry, state) => {
      if (!entry?.handle || entry.revision !== entry.handle.revision || entry.videoJobId !== entry.handle.videoJobId) return false
      if (JSON.stringify(entry.imageJobIds || []) !== JSON.stringify(entry.handle.imageJobIds || [])) return false
      if (!sameSnapshotPreview(entry.preview, entry.handle.preview)) return false
      const entryMode = snapshotPosterMode(entry)
      const handleMode = snapshotPosterMode(entry.handle)
      if (entryMode !== handleMode) return false
      if (entryMode === 'selected') {
        return validPosterSelection(entry.posterSelection)
          && validPosterSelection(entry.handle.posterSelection)
          && samePosterSelection(entry.posterSelection, entry.handle.posterSelection)
      }
      if (entryMode === 'all') return entry.handle.posterKey === snapshotPosterKey(state, entry.revision)
      return true
    }
    const snapshotBytes = value => value >= 1048576 ? `${(value / 1048576).toFixed(1)} MiB` : value >= 1024 ? `${(value / 1024).toFixed(1)} KiB` : `${value} B`
    const snapshotExportId = async requestId => `snapshot-${(await imageByteHash(Uint8Array.from(requestId, char => char.charCodeAt(0)), undefined, true)).slice(0, 40)}`
    function validIncludedPosterItem(item, expected) {
      return Boolean(item && typeof item === 'object' && !Array.isArray(item)
        && item.posterId === expected.posterId
        && item.specDigest === expected.specDigest
        && item.sha256 === expected.sha256
        && typeof item.headline === 'string' && item.headline.length > 0
        && typeof item.sizePreset === 'string' && item.sizePreset.length > 0
        && Number.isSafeInteger(item.width) && item.width > 0
        && Number.isSafeInteger(item.height) && item.height > 0
        && typeof item.renderJobId === 'string' && item.renderJobId.length > 0
        && Number.isSafeInteger(item.frame) && item.frame >= 1)
    }
    function validSnapshotHandle(handle) {
      const hasSelection = Boolean(handle && Object.hasOwn(handle, 'posterSelection') && handle.posterSelection !== undefined)
      return Boolean(handle && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/.test(handle.requestId || '')
        && /^snapshot-[a-f0-9]{40}$/.test(handle.exportId || '') && /^[a-f0-9]{64}$/.test(handle.storeIdentity || '')
        && typeof handle.projectId === 'string' && handle.projectId.length > 0 && handle.projectId.length <= 200
        && /^r[0-9]+$/.test(handle.revision || '') && (handle.videoJobId === null || typeof handle.videoJobId === 'string' && handle.videoJobId.length > 0 && handle.videoJobId.length <= 200)
        && (handle.preview === undefined || validSnapshotPreview(handle.preview, handle.revision))
        && (handle.posterMode === undefined || ['none', 'all', 'selected'].includes(handle.posterMode))
        && (handle.includePosters === undefined || typeof handle.includePosters === 'boolean')
        && (handle.posterKey === undefined || handle.includePosters && typeof handle.posterKey === 'string')
        && (handle.posterDigest === undefined || /^[a-f0-9]{64}$/.test(handle.posterDigest) && handle.posterKey === handle.posterDigest)
        && (!hasSelection || validPosterSelection(handle.posterSelection)
          && handle.includePosters === undefined && handle.posterDigest === undefined && handle.posterKey === undefined
          && (handle.posterMode === undefined || handle.posterMode === 'selected'))
        && (handle.posterSelectionDigest === undefined || hasSelection && SNAPSHOT_SHA_RE.test(handle.posterSelectionDigest))
        && (handle.posterMode !== 'selected' || hasSelection)
        && (handle.posterMode !== 'all' || handle.includePosters === true && !hasSelection)
        && (handle.posterMode !== 'none' || !handle.includePosters && !hasSelection)
        && (handle.imageJobIds === undefined || Array.isArray(handle.imageJobIds) && handle.imageJobIds.length > 0 && handle.imageJobIds.length <= 16
          && handle.imageJobIds.every(id => typeof id === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/.test(id))
          && JSON.stringify([...new Set(handle.imageJobIds)].sort()) === JSON.stringify(handle.imageJobIds)))
    }
    function validSnapshotReply(value, handle) {
      const hasSelection = handle.posterSelection !== undefined
      if (!value || !['preparing', 'ready', 'failed', 'cancelled'].includes(value.state)
        || ['requestId', 'exportId', 'storeIdentity', 'projectId', 'revision', 'videoJobId'].some(key => value[key] !== handle[key])
        || value.preview !== undefined && !validSnapshotPreview(value.preview, handle.revision)
        || !sameSnapshotPreview(value.preview, handle.preview)
        || JSON.stringify(value.imageJobIds || []) !== JSON.stringify(handle.imageJobIds || [])) return false
      if (hasSelection) {
        if (value.includePosters !== undefined || value.posterDigest !== undefined
          || !validPosterSelection(value.posterSelection)
          || !samePosterSelection(value.posterSelection, handle.posterSelection)
          || typeof value.posterSelectionDigest !== 'string' || !SNAPSHOT_SHA_RE.test(value.posterSelectionDigest)
          || handle.posterSelectionDigest !== undefined && value.posterSelectionDigest !== handle.posterSelectionDigest) return false
      } else {
        if (value.posterSelection !== undefined || value.posterSelectionDigest !== undefined
          || Boolean(value.includePosters) !== Boolean(handle.includePosters)
          || value.posterDigest !== handle.posterDigest) return false
      }
      if (value.state === 'ready') {
        const expected = projectRoute(handle.projectId, `/editable-snapshots/${handle.exportId}/download?storeIdentity=${handle.storeIdentity}`)
        if (value.downloadUrl !== expected || !Number.isSafeInteger(value.archive?.bytes) || value.archive.bytes <= 0
          || !/^[a-f0-9]{64}$/.test(value.archive?.sha256 || '')) return false
        if (hasSelection) {
          if (!Array.isArray(value.includedPosters) || value.includedPosters.length !== handle.posterSelection.length) return false
          for (let i = 0; i < handle.posterSelection.length; i += 1) {
            if (!validIncludedPosterItem(value.includedPosters[i], handle.posterSelection[i])) return false
          }
        }
      }
      return true
    }
    function snapshotReceiptText(entry) {
      const handle = entry?.handle
      if (!handle) return ''
      const result = entry?.result
      const prev = entry?.previousReady?.result || entry?.previousReady?.handle || null
      return JSON.stringify({
        projectId: handle.projectId,
        revision: handle.revision,
        requestId: handle.requestId,
        exportId: handle.exportId,
        storeIdentity: handle.storeIdentity,
        posterMode: snapshotPosterMode(handle),
        ...(handle.posterSelectionDigest ? { posterSelectionDigest: handle.posterSelectionDigest } : {}),
        ...(result?.state ? { state: result.state } : {}),
        ...(result?.archive?.sha256 ? { archiveSha256: result.archive.sha256, archiveBytes: result.archive.bytes } : {}),
        ...(prev?.exportId && prev.exportId !== handle.exportId ? {
          previousExportId: prev.exportId,
          ...(prev.archive?.sha256 ? { previousArchiveSha256: prev.archive.sha256 } : {}),
        } : {}),
      }, null, 2)
    }

    /** A blank snapshot, so `getState()` always answers the same shape. */
    function emptySnapshot() {
      return {
        status: 'loading',
        fileChoiceGeneration: 0,
        error: null,
        hostApiVersion: null,
        projects: [],
        projectsRoot: null,
        storeIdentity: null,
        projectStorage: null,
        editableSnapshotProtocol: null,
        editableSnapshotAvailability: null,
        snapshotImagesSupported: false,
        snapshotPreviewsSupported: false,
        snapshotPosterSelectionSupported: false,
        renderVideoDownloadSupported: false,
        renderFrameDownloadSupported: false,
        stillDeliveryPresetSupported: false,
        videoDeliveryPresetSupported: false,
        deliveryAspectPresetSupported: false,
        stillImageDeliverySupported: false,
        posterComposeSupported: false,
        posters: [],
        posterDrafts: {},
        posterWork: {},
        editableSnapshots: {},
        recipeCatalog: { recipes: [], errors: [] },
        selected: null,
        currentRevision: null,
        jobs: [],
        unfinishedJobs: [],
        previews: null,
        artifactBase: '',
        previewContext: null,
        previewReadStatus: 'idle',
        view: 'projects',
        projectTask: 'brief',
        projectId: null,
        activeProjectId: null,
        compareLeft: null,
        compareRight: null,
        compareMode: 'result',
        lighttableSelection: null,
        diff: null,
        diffError: null,
        previewBusy: false,
        imageDownloads: {},
        creationWork: null,
        creationRequestProtocol: null,
        cameraTargetResetSupported: false,
        photographyBoundaryReuseSupported: false,
        creationDrafts: [],
        creationDraftStorageStatus: null,
        creationDraftMissingRecipe: null,
        inspectionForms: {},
        inspectionWork: {},
        inspectionRevisions: {},
        guideFocus: {},
        disclosures: {},
        assetLibraries: {},
        assetWork: {},
        assetDrafts: {},
        assetPreviews: {},
        assetLicenses: {},
        assetBundleSelections: {},
        briefDrafts: {},
        briefWork: {},
        visualRuns: {},
        visualIterations: {},
        reviewSelections: {},
        selectedReviewViewsSupported: false,
        photographyDrafts: {},
        photographyWork: {},
        photographyEdits: {},
        photographyReuse: {},
        editorEntityId: null,
        editorDrafts: {},
        halfLapPreviewSupported: false,
        halfLapPreview: null,
        timberUvPreviewSupported: false,
        timberUvPreview: null,
        geometryMeasurements: {},
        editorLastEdits: {},
        editorComparison: null,
        assemblyDrafts: {},
        placementDrafts: {},
        cameraFitDrafts: {},
        cameraFitWork: {},
        cameraFitSupported: false,
        motionDrafts: {},
        motionWork: {},
        motionPreviewSupported: false,
        imageInputProbeSupported: false,
        imageInputProbe: { busy: false, result: null },
        patchDrafts: {},
        recipeChoices: [],
        forms: { title: '', goal: '', recipe: null, recipeParameters: {}, previewCameraId: '', patch: null, frameStart: '', frameEnd: '', profile: 'preview', renderCamera: '', stillPreset: '', deliveryKind: '' },
        busy: { create: false, patch: false, editor: false, assembly: false, placement: false, render: false, restore: false },
        notices: { projects: null, scene: null, preview: null, jobs: null, revisions: null },
      }
    }

    /**
     * Build the workbench store.
     *
     * @param {{ fetch?: typeof fetch, pollLiveMs?: number, pollIdleMs?: number }} [options]
     */
    const APPEARANCE_KEY = 'deepblend.workbench.appearance'
    const APPEARANCES = ['system', 'light', 'dark']
    function appearanceStorage(settings) {
      try { return settings.preferenceStorage ?? globalThis.localStorage } catch { return undefined }
    }
    function savedAppearance(storage) {
      try { const value = storage?.getItem(APPEARANCE_KEY); return APPEARANCES.includes(value) ? value : 'system' } catch { return 'system' }
    }

    function previewRevisionPair(state) {
      const revisions = state.previews?.revisions || []
      const pick = wanted => revisions.some(entry => entry.revision === wanted) ? wanted : revisions.at(-1)?.revision || null
      return { left: pick(state.compareLeft || state.currentRevision), right: pick(state.compareRight || state.currentRevision) }
    }
    function revisionComparisonTarget(state, revision) {
      if (!state.activeProjectId) return null
      const saved = new Set((state.selected?.revisions || []).map(entry => entry.revision))
      const available = [...new Set((state.previews?.revisions || []).map(entry => entry.revision).filter(id => saved.has(id)))]
        .sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)))
      if (!available.includes(revision) || !available.includes(state.currentRevision)) return null
      const index = available.indexOf(revision)
      const left = revision === state.currentRevision ? available[index - 1] || available[index + 1] : revision
      return left ? { left, right: state.currentRevision } : null
    }

    function createWorkbenchStore(options) {
      const settings = options || {}
      const fetchImpl = settings.fetch ?? ((...args) => fetch(...args))
      const pollLiveMs = settings.pollLiveMs ?? POLL_LIVE_MS
      const pollIdleMs = settings.pollIdleMs ?? POLL_IDLE_MS
      const saveImage = settings.saveImage ?? savePngFile
      const imageDownloadTimeoutMs = settings.imageDownloadTimeoutMs ?? 30000
      if (!Number.isSafeInteger(imageDownloadTimeoutMs) || imageDownloadTimeoutMs <= 0 || imageDownloadTimeoutMs > 2147483647) throw new Error('Image download timeout must be a positive timer-safe integer')

      const snapshotTimeoutMs = settings.editableSnapshotTimeoutMs ?? 30000
      const snapshotPollMs = settings.editableSnapshotPollMs ?? 2000
      if (![snapshotTimeoutMs, snapshotPollMs].every(value => Number.isSafeInteger(value) && value > 0 && value <= 2147483647)) throw new Error('Snapshot timers must be positive timer-safe integers')
      const preferenceStorage = appearanceStorage(settings)
      let data = { ...emptySnapshot(), appearance: savedAppearance(preferenceStorage) }
      let snapshot = { ...data }
      const listeners = new Set()
      let timer = null
      let tick = 0
      let live = false
      let loadSequence = 0
      let diffSequence = 0
      let previewSourceGeneration = 0
      let creationAttempt = null
      const draftStorage = creationDraftStorage(settings)
      let creationDraftId = newCreationKey(), creationDraftRoot = null, persistedCreationSignature = null
      let restoredCreationSource = null, creationDraftWriting = false
      let creationDraftClosed = false
      const draftLifecycle = settings.creationDraftLifecycle ?? globalThis.window
      let fileChoiceSignature = null, fileChoicesStopped = false
      const snapshotStorage = settings.editableSnapshotStorage ?? preferenceStorage
      const snapshotControllers = new Set()
      let snapshotTimer = null, snapshotGeneration = 0, activeSnapshotContext = null
      let posterGeneration = 0
      const posterControllers = new Set()
      const photographyControllers = new Map()
      const placementControllers = new Map()
      const cameraFitControllers = new Map()
      const cameraFitStorage = settings.cameraFitStorage ?? preferenceStorage
      const motionControllers = new Map()
      let halfLapPreviewController
      let timberUvPreviewController
      let imageProbeController = null
      const motionStorage = settings.motionStorage ?? preferenceStorage
      const motionWork = (key, changes) => set({ motionWork: { ...data.motionWork, [key]: { ...data.motionWork[key], ...changes } } })
      const photographySourceControllers = new Map()
      let photographySourceSequence = 0
      const photographyWork = (projectId, changes) => set({ photographyWork: { ...data.photographyWork, [projectId]: { ...data.photographyWork[projectId], ...changes } } })
      const inspectionControllers = new Map()
      const geometryControllers = new Map()
      const imageDownloadControllers = new Map()
      const assetControllers = new Map()
      const assetListSequences = new Map()
      const bundleFiles = new Map(), bundleOperations = new Map()
      // Control requests are bounded and remain alive after a local cancel so a
      // late create response can still identify and remove its Host session.
      const bundleRequest = async (projectId, suffix, body, signal) => {
        const timeout = signal ? null : new AbortController()
        const deadline = timeout ? setTimeout(() => timeout.abort(), 30000) : null
        try {
          const response = await fetchImpl(projectRoute(projectId, `/asset-uploads${suffix}`), {
            method: body === undefined ? 'GET' : 'POST', headers: { accept: 'application/json', ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
            ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: signal || timeout.signal,
          })
          const result = await response.json()
          if (!response.ok || !result.ok) throw new Error(`${result.error?.code || 'UI_UPLOAD_FAILED'}: ${result.error?.message || response.status}`)
          if (result.projectId !== projectId || (suffix && result.uploadId !== suffix.split('/')[1])) throw new Error(t('assets.bundleInvalid'))
          return result
        } finally { if (deadline !== null) clearTimeout(deadline) }
      }
      const cancelBundle = async operation => {
        operation.cancelled = true; operation.controller.abort()
        if (!operation.uploadId) return null
        if (!operation.cancellation) operation.cancellation = bundleRequest(operation.projectId, `/${operation.uploadId}/cancel`, {}).then(result => {
          if (!['completed', 'cancelled', 'expired', 'failed', 'unavailable'].includes(result.status)
            || (result.status === 'unavailable' && result.reason !== 'unknown-session')
            || (result.status === 'completed' && (result.receipt?.projectId !== operation.projectId
              || result.receipt?.uploadId !== operation.uploadId || !result.receipt?.asset?.path))) throw new Error(t('assets.bundleInvalid'))
          return result
        }).catch(error => {
          operation.cancellation = null
          throw error
        })
        return operation.cancellation
      }
      const inspectionWork = (projectId, changes) => set({ inspectionWork: { ...data.inspectionWork, [projectId]: { ...data.inspectionWork[projectId], ...changes } } })
      const assetWork = (projectId, changes) => set({ assetWork: { ...data.assetWork, [projectId]: { ...data.assetWork[projectId], ...changes } } })

      const notify = () => {
        if (!creationDraftClosed) data.recipeChoices = rememberRecipeChoice(data.recipeChoices,
          data.forms.recipe || data.creationDraftMissingRecipe, data.forms.recipeParameters, data.forms.previewCameraId)
        persistCreationDraft()
        const signature = JSON.stringify([data.activeProjectId, data.selected?.scene?.revision, data.view, ...FILE_FIELDS.map(field => fileChoiceAllowed(data, field))])
        if (signature !== fileChoiceSignature) { data.fileChoiceGeneration += 1; fileChoiceSignature = signature }
        snapshot = { ...data, forms: { ...data.forms }, busy: { ...data.busy }, notices: { ...data.notices } }
        for (const listener of [...listeners]) listener(snapshot)
      }
      /** Change the snapshot and tell everyone. @param {object} patch */
      const set = (patch) => {
        if (Object.hasOwn(patch, 'view') && patch.view !== 'projects') patch = { ...patch, projectTask: 'brief' }
        if (['projectId', 'projectsRoot', 'activeProjectId']
          .some(key => Object.hasOwn(patch, key) && patch[key] !== data[key])) previewSourceGeneration += 1
        // Automatic edit images are source snapshots too. They cannot override
        // fresh rows from another store, even when its project/revision IDs match.
        if (Object.hasOwn(patch, 'projectsRoot') && patch.projectsRoot !== data.projectsRoot) {
          for (const controller of photographySourceControllers.values()) controller.abort()
          photographySourceControllers.clear()
          patch = { ...patch, editorComparison: null, photographyReuse: {} }
        }
        // Retire the old source before selection/creation navigation can expose
        // it with a new project. A load supplies the complete new source atomically.
        if (!Object.hasOwn(patch, 'previews') && ['projectId', 'projectsRoot', 'activeProjectId']
          .some(key => Object.hasOwn(patch, key) && patch[key] !== data[key])) {
          const requested = Object.hasOwn(patch, 'projectId') ? patch.projectId : data.projectId
          const active = Object.hasOwn(patch, 'activeProjectId') ? patch.activeProjectId : data.activeProjectId
          patch = { ...patch, previews: null, artifactBase: '', previewContext: null, previewReadStatus: requested || active ? 'loading' : 'idle' }
        }
        if (['projectsRoot', 'activeProjectId', 'currentRevision', 'view', 'compareMode', 'compareLeft', 'compareRight']
          .some(key => Object.hasOwn(patch, key) && patch[key] !== data[key])) {
          diffSequence += 1
          patch = { ...patch, diff: null, diffError: null }
        }
        if (['projectsRoot', 'storeIdentity', 'activeProjectId'].some(key => Object.hasOwn(patch, key) && patch[key] !== data[key])) { retireSnapshotContext(); retirePosterContext() }
        if (['projectsRoot', 'storeIdentity', 'activeProjectId', 'currentRevision'].some(key => Object.hasOwn(patch, key) && patch[key] !== data[key])
          || Object.hasOwn(patch, 'view') && patch.view !== 'preview') patch = { ...patch, lighttableSelection: null }
        const next = { ...data, ...patch }
        if (patch.currentRevision) {
          const key = snapshotContextKey(next), entry = next.editableSnapshots[key]
          if (entry?.followCurrentRevision && entry.revision !== patch.currentRevision) {
            next.editableSnapshots = { ...next.editableSnapshots, [key]: { ...entry, revision: patch.currentRevision } }
          }
        }
        if (next.halfLapPreview && halfLapPreviewIntent(next)?.key !== next.halfLapPreview.key) {
          halfLapPreviewController?.abort()
          halfLapPreviewController = undefined
          next.halfLapPreview = null
        }
        if (next.timberUvPreview) {
          const intent = next.timberUvPreview.kind === 'asset' ? assetTimberUvPreviewIntent(next) : timberUvPreviewIntent(next)
          if (intent?.key !== next.timberUvPreview.key) {
            timberUvPreviewController?.abort()
            timberUvPreviewController = undefined
            next.timberUvPreview = null
          }
        }
        data = next; notify()
      }

      async function renderTimberUvPreview(intent) {
        if (!intent || data.busy.editor || timberUvPreviewController || halfLapPreviewController) return
        const controller = new AbortController()
        timberUvPreviewController = controller
        const { kind, key, patch, expectedDigest, expectedStoreIdentity, cameraId } = intent
        const active = () => running && timberUvPreviewController === controller && !controller.signal.aborted
        set({ timberUvPreview: { kind, key, busy: true } })
        try {
          const response = await fetchImpl(projectRoute(patch.projectId, '/timber-uv-preview'), {
            method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, signal: controller.signal,
            body: JSON.stringify({ patch, expectedDigest, expectedStoreIdentity, cameraId }),
          })
          const payload = await response.json()
          if (!active()) return
          if (!response.ok || !payload.ok) throw new Error(payload.error?.message || response.status)
          if (!verifiedTimberUvPreview(payload.preview, intent)) throw new Error(t('inspection.mismatch'))
          set({ timberUvPreview: { kind, key, result: payload.preview } })
        } catch (error) {
          if (active()) set({ timberUvPreview: { kind, key, error: error.message || String(error) } })
        } finally {
          if (timberUvPreviewController === controller) timberUvPreviewController = undefined
        }
      }
      /** Change one nested table. @param {'forms'|'busy'|'notices'} table @param {string} key @param {any} value */
      const setIn = (table, key, value) => { data = { ...data, [table]: { ...data[table], [key]: value } }; notify() }

      function refreshCreationDrafts() {
        const reading = readCreationDrafts(draftStorage, creationDraftRoot)
        data.creationDrafts = reading.entries.filter(entry => entry.id !== creationDraftId).map(entry => ({ id: entry.id,
          title: entry.draft?.forms.title || t('projects.untitledDraft'), savedAt: entry.draft?.savedAt || null,
          uncertain: Boolean(entry.draft?.attempt), invalid: !entry.draft }))
        return reading
      }
      function persistCreationDraft() {
        if (creationDraftClosed || creationDraftWriting || !creationDraftRoot || data.projectsRoot !== creationDraftRoot) return
        creationDraftWriting = true
        try {
          const forms = { ...creationDraftForms(data.forms), recipe: creationRecipeReference(data.forms.recipe) || data.creationDraftMissingRecipe }
          creationDraftJson(data.recipeChoices)
          const signature = JSON.stringify([forms, creationAttempt, data.recipeChoices])
          if (signature === persistedCreationSignature) return
          const reading = refreshCreationDrafts()
          if (!reading.available) { data.creationDraftStorageStatus = 'unavailable'; return }
          const key = creationDraftPrefix(creationDraftRoot) + creationDraftId
          if (!forms.title && !forms.goal && !forms.recipe && !Object.keys(forms.recipeParameters).length && !creationAttempt && !data.recipeChoices.length) {
            draftStorage.removeItem(key); data.creationDraftStorageStatus = null
          } else {
            if (!reading.entries.some(entry => entry.id === creationDraftId) && reading.entries.length >= 20) {
              data.creationDraftStorageStatus = 'full'; return
            }
            const raw = JSON.stringify({ schemaVersion: CREATION_DRAFT_VERSION, projectsRoot: creationDraftRoot,
              id: creationDraftId, ownerActive: true, savedAt: new Date().toISOString(), forms, attempt: creationAttempt, recipeChoices: data.recipeChoices })
            if (new Blob([raw]).size > CREATION_DRAFT_BYTES) { data.creationDraftStorageStatus = 'tooLarge'; return }
            draftStorage.setItem(key, raw)
            if (draftStorage.getItem(key) !== raw) throw new Error('Draft write did not persist')
            data.creationDraftStorageStatus = 'saved'
          }
          persistedCreationSignature = signature
          refreshCreationDrafts()
        } catch { data.creationDraftStorageStatus = 'unavailable' }
        finally { creationDraftWriting = false }
      }
      function closeCreationDraft() {
        if (creationDraftClosed) return
        persistCreationDraft()
        creationDraftClosed = true
        if (!creationDraftRoot) return
        try {
          const key = creationDraftPrefix(creationDraftRoot) + creationDraftId
          const saved = parseCreationDraft(draftStorage?.getItem(key), creationDraftRoot, creationDraftId)
          if (saved) draftStorage.setItem(key, JSON.stringify({ ...saved, ownerActive: false }))
        } catch { /* Current inputs were already saved or visibly reported as unsaved. */ }
      }
      function reopenCreationDraft() {
        creationDraftClosed = false; persistedCreationSignature = null
        persistCreationDraft()
      }

      /** The project every per-project route is addressed to. */
      const target = () => data.projectId ?? data.projects.find(project => !project.creationPending)?.projectId ?? null

      /** Read everything the panel shows, in one pass. */
      const load = async () => {
        const sequence = ++loadSequence
        const projectId = target()
        const statePath = projectId === null ? ROUTES.state : `${ROUTES.state}?projectId=${encodeURIComponent(projectId)}`
        const stateResult = await readRoute(fetchImpl, `${statePath}${statePath.includes('?') ? '&' : '?'}t=${tick}`, 'state')
        if (stateResult.status !== 'ok') {
          if (sequence !== loadSequence || projectId !== target()) return
          set({ status: stateResult.status, error: stateResult.error, hostApiVersion: stateResult.payload ? stateResult.payload.hostApiVersion : null })
          return
        }
        const payload = stateResult.payload
        const pending = payload.projects?.some(project => project.projectId === projectId && project.creationPending)
        const active = pending ? null : projectId ?? payload.projects?.find(project => !project.creationPending)?.projectId ?? null
        const patch = {
          status: 'ok',
          error: null,
          hostApiVersion: payload.hostApiVersion ?? null,
          projects: payload.projects || [],
          recipeCatalog: payload.recipeCatalog ?? { recipes: [], errors: [] },
          projectsRoot: payload.projectsRoot ?? null,
          storeIdentity: payload.storeIdentity ?? null,
          projectStorage: payload.projectStorage ?? null,
          editableSnapshotProtocol: payload.editableSnapshotProtocol ?? null,
          editableSnapshotAvailability: payload.editableSnapshotAvailability ?? null,
          snapshotImagesSupported: payload.snapshotImagesSupported === true,
          snapshotPreviewsSupported: payload.snapshotPreviewsSupported === true,
          snapshotPosterSelectionSupported: payload.snapshotPosterSelectionSupported === true,
          renderVideoDownloadSupported: payload.renderVideoDownloadSupported === true,
          renderFrameDownloadSupported: payload.renderFrameDownloadSupported === true,
          stillDeliveryPresetSupported: payload.stillDeliveryPresetSupported === true,
          videoDeliveryPresetSupported: payload.videoDeliveryPresetSupported === true,
          deliveryAspectPresetSupported: payload.deliveryAspectPresetSupported === true,
          stillImageDeliverySupported: payload.stillImageDeliverySupported === true,
          posterComposeSupported: payload.posterComposeSupported === true,
          posters: Array.isArray(payload.selected?.posters) ? payload.selected.posters : [],
          motionPreviewSupported: payload.motionPreviewSupported === true,
          halfLapPreviewSupported: payload.halfLapPreviewSupported === true,
          timberUvPreviewSupported: payload.timberUvPreviewSupported === true,
          imageInputProbeSupported: payload.imageInputProbeSupported === true,
          previewCameraSelectionSupported: payload.previewCameraSelectionSupported === true,
          selectedReviewViewsSupported: payload.selectedReviewViewsSupported === true,
          creationRequestProtocol: payload.creationRequestProtocol ?? null,
          cameraTargetResetSupported: payload.cameraTargetResetSupported === true,
          photographyBoundaryReuseSupported: payload.photographyBoundaryReuseSupported === true,
          assemblyPlacementSupported: payload.assemblyPlacementSupported === true,
          cameraFitSupported: payload.cameraFitSupported === true,
          selected: payload.selected ?? null,
          activeProjectId: active,
          currentRevision: payload.selected ? payload.selected.currentRevision : null,
          jobs: payload.selected ? payload.selected.jobs || [] : [],
          unfinishedJobs: payload.selected ? payload.selected.unfinishedJobs || [] : [],
          previews: null, artifactBase: '', previewContext: null, previewReadStatus: active === null ? 'idle' : 'loading',
        }
        live = patch.unfinishedJobs.length > 0

        if (active !== null) {
          const jobsResult = await readRoute(fetchImpl, `${projectRoute(active, '/jobs')}?t=${tick}`, 'project.jobs')
          if (jobsResult.status === 'ok') {
            patch.jobs = jobsResult.payload.jobs || []
            patch.unfinishedJobs = jobsResult.payload.unfinished || []
            live = patch.unfinishedJobs.length > 0
          } else if (jobsResult.status === 'stale') {
            patch.status = 'stale'
            patch.error = jobsResult.error
          }
          const previewResult = await readRoute(fetchImpl, `${projectRoute(active, '/previews')}?t=${tick}`, 'project.previews')
          if (previewResult.status === 'ok') {
            const result = previewResult.payload
            if (result.previews?.projectId === active && Array.isArray(result.previews.revisions)
              && (result.projectId === undefined || result.projectId === active)
              && result.artifactBase === `/deepblend/artifacts/${encodeURIComponent(active)}/`) {
              patch.previews = result.previews
              patch.artifactBase = result.artifactBase
              patch.previewContext = { projectId: active, projectsRoot: patch.projectsRoot }
              patch.previewReadStatus = 'ok'
            } else {
              patch.previewReadStatus = 'error'
              patch.error = { code: 'UI_PREVIEW_MISMATCH', message: t('preview.sourceMismatch') }
            }
          } else {
            patch.previewReadStatus = 'error'
            patch.error = previewResult.error
            if (previewResult.status === 'stale') patch.status = 'stale'
          }
        } else {
          patch.previews = null
          patch.artifactBase = ''
        }
        if (sequence !== loadSequence || projectId !== target()) return
        if (active !== data.activeProjectId) patch.forms = { ...data.forms, patch: data.patchDrafts[active] ?? null }
        if (active !== data.activeProjectId || patch.projectsRoot !== data.projectsRoot || patch.storeIdentity !== data.storeIdentity)
          patch.forms = { ...(patch.forms || data.forms), renderCamera: '' }
        if (patch.selected?.scene && active) {
          const source = patch.selected.recipeParameters
          const motionContext = JSON.stringify([patch.projectsRoot, patch.storeIdentity, active])
          if (!data.motionDrafts[motionContext] && patch.storeIdentity) {
            const draft = createMotionDraft(patch.selected.scene, active, patch.projectsRoot, patch.storeIdentity, source)
            try {
              const raw = motionStorage?.getItem(motionStorageKey(patch.projectsRoot, patch.storeIdentity, active))
              if (raw && raw.length <= 8192) {
                const saved = JSON.parse(raw)
                const candidate = { ...draft, baseRevision: saved.baseRevision, cameraId: saved.sourceCameraId }
                if (validMotionReceipt(saved, candidate) && (saved.expiresAt > Date.now() || saved.saveAttempted === true)) Object.assign(draft, candidate, { result: saved })
              }
            } catch { draft.storageError = true }
            patch.motionDrafts = { ...data.motionDrafts, [motionContext]: draft }
          }
          const fitKey = JSON.stringify([patch.projectsRoot, active]), fitted = data.cameraFitDrafts[fitKey]
          if ((!fitted || !cameraFitDirty(fitted)) && !cameraFitControllers.has(fitKey)) {
            const next = createCameraFitDraft(patch.selected.scene, active, patch.projectsRoot, source)
            try {
              const attempt = readCameraFitAttempt(cameraFitStorage, patch.projectsRoot, active)
              if (attempt) Object.assign(next, { ...editorClone(attempt), marginPercent: attempt.margin * 100, attempt, touched: true })
            } catch { next.storageError = true }
            patch.cameraFitDrafts = { ...data.cameraFitDrafts, [fitKey]: next }
          }
          if (source?.available === true && source.projectId === active && source.revision === patch.selected.scene.revision) {
            const key = JSON.stringify([patch.projectsRoot, active])
            const draft = patch.storeIdentity === data.storeIdentity ? data.assemblyDrafts[key] : undefined
            if ((!draft || !assemblyDirty(draft)) && !data.busy.assembly) {
              const previewCameraId = draft?.baseRevision === source.revision ? draft.previewCameraId : savedAssemblyPreviewCamera(patch, source)
              patch.assemblyDrafts = { ...data.assemblyDrafts, [key]: createAssemblyDraft(source, patch.projectsRoot, previewCameraId) }
            }
            const placement = data.placementDrafts[key]
            if (source.placement?.available === true && (!placement || !placementDirty(placement)) && !data.busy.placement) {
              patch.placementDrafts = { ...data.placementDrafts, [key]: createPlacementDraft(source, patch.selected.scene, patch.projectsRoot) }
            }
          }
          const photography = data.photographyDrafts[active]
          if ((!photography || !photographyDirty(photography)) && !data.photographyWork[active]?.saving) {
            patch.photographyDrafts = { ...data.photographyDrafts, [active]: createPhotographyDraft(patch.selected.scene, active, photography, patch.projectsRoot) }
          }
          const draft = data.briefDrafts[active], work = data.briefWork[active]
          if (!draft || !briefDirty(draft) && !work?.uploading && !work?.saving) {
            patch.briefDrafts = { ...data.briefDrafts, [active]: createBriefDraft(patch.selected.scene, active) }
          }
        }
        const comparison = data.editorComparison
        if (comparison?.projectId === active && !comparison.resolved) {
          const afterPreviews = comparison.afterPreviews.length ? comparison.afterPreviews
            : patch.previews?.revisions?.find(item => item.revision === comparison.after)?.previews || []
          const next = { ...comparison, afterPreviews: editorClone(afterPreviews) }
          patch.editorComparison = { ...next, ...editorPreviewPair(next), resolved: afterPreviews.length > 0 }
        }
        if (patch.projectsRoot !== creationDraftRoot) {
          // Switching stores cannot carry an old store's request identity into a new one.
          if (creationDraftRoot !== null) {
            creationAttempt = null; restoredCreationSource = null; creationDraftId = newCreationKey()
            patch.creationWork = null; patch.creationDraftMissingRecipe = null; patch.recipeChoices = []
            patch.forms = { ...(patch.forms || data.forms), title: '', goal: '', recipe: null, recipeParameters: {}, previewCameraId: '' }
          }
          creationDraftRoot = typeof patch.projectsRoot === 'string' && patch.projectsRoot ? patch.projectsRoot : null
          persistedCreationSignature = null
        }
        refreshCreationDrafts()
        set(patch)
        syncSnapshotContext()
        arm()
      }

      /** Poll at the cadence the current state deserves. */
      const arm = () => {
        if (timer !== null) { clearInterval(timer); timer = null }
        if (!running) return
        timer = setInterval(() => { void load() }, live ? pollLiveMs : pollIdleMs)
      }

      let running = false

      /** A write just happened: re-run every read, including the view-specific ones. */
      const reload = () => { tick += 1; void load() }

      // A handle fixes the revision/video request while the Host plans its files.
      // The browser stores no scene content or archive bytes; download is a link.
      function retirePosterContext() {
        posterGeneration += 1
        for (const controller of posterControllers) controller.abort()
        posterControllers.clear()
      }
      function retireSnapshotContext() {
        snapshotGeneration += 1; activeSnapshotContext = null
        if (snapshotTimer !== null) { clearTimeout(snapshotTimer); snapshotTimer = null }
        for (const controller of snapshotControllers) controller.abort()
        snapshotControllers.clear()
      }
      function changeSnapshot(key, patch) {
        const entries = { ...data.editableSnapshots, [key]: { ...data.editableSnapshots[key], ...patch } }
        const keys = Object.keys(entries)
        for (const old of keys.slice(0, Math.max(0, keys.length - 20))) if (old !== key) delete entries[old]
        set({ editableSnapshots: entries })
      }
      function storedSnapshots() {
        if (!snapshotStorage) throw new Error('Storage is unavailable')
        const raw = snapshotStorage.getItem(SNAPSHOT_STORAGE_KEY)
        if (!raw) return []
        if (raw.length > 81920) throw new Error('Snapshot handles exceed their storage bound')
        const records = JSON.parse(raw)
        if (!Array.isArray(records) || records.length > 20) throw new Error('Invalid snapshot handle storage')
        return records.filter(record => typeof record.key === 'string' && record.key.length <= 4096 && validSnapshotHandle(record.handle))
          .map(record => ({
            ...record,
            previousHandle: validSnapshotHandle(record.previousHandle) && record.previousHandle.exportId !== record.handle.exportId
              ? record.previousHandle : undefined,
          }))
      }
      function rememberSnapshot(key, handle, previousHandle) {
        try {
          const existing = storedSnapshots().find(record => record.key === key)
          const nextPrevious = previousHandle === undefined ? existing?.previousHandle : previousHandle
          const savedPrevious = nextPrevious && validSnapshotHandle(nextPrevious) && nextPrevious.exportId !== handle.exportId
            ? nextPrevious : undefined
          const records = storedSnapshots().filter(record => record.key !== key).slice(-19)
          records.push({
            key, handle,
            ...(savedPrevious ? { previousHandle: savedPrevious } : {}),
            savedAt: new Date().toISOString(),
          })
          const raw = JSON.stringify(records)
          if (raw.length > 81920) throw new Error('Snapshot handles exceed their storage bound')
          snapshotStorage.setItem(SNAPSHOT_STORAGE_KEY, raw)
          if (snapshotStorage.getItem(SNAPSHOT_STORAGE_KEY) !== raw) throw new Error('Snapshot handle did not persist')
          changeSnapshot(key, { storageUnavailable: false })
        } catch { changeSnapshot(key, { storageUnavailable: true }) }
      }
      function syncSnapshotContext() {
        const key = snapshotContextKey(data)
        if (!key || key === activeSnapshotContext) return
        activeSnapshotContext = key
        let entry = data.editableSnapshots[key]
        if (!entry) {
          let handle = null, previousHandle = null, storageUnavailable = false
          try {
            const record = storedSnapshots().find(item => item.key === key)
            handle = record?.handle || null
            previousHandle = record?.previousHandle || null
          } catch { storageUnavailable = true }
          if (handle && (handle.storeIdentity !== data.storeIdentity || handle.projectId !== data.activeProjectId)) handle = null
          if (previousHandle && (previousHandle.storeIdentity !== data.storeIdentity || previousHandle.projectId !== data.activeProjectId || handle && previousHandle.exportId === handle.exportId)) previousHandle = null
          const mode = snapshotPosterMode(handle)
          entry = {
            revision: handle?.revision || data.currentRevision,
            followCurrentRevision: !handle,
            videoJobId: handle?.videoJobId || null,
            imageJobIds: handle?.imageJobIds || [],
            preview: handle?.preview || null,
            posterMode: mode,
            includePosters: mode === 'all',
            posterSelection: handle?.posterSelection ? normalizePosterSelection(handle.posterSelection) : [],
            handle,
            result: null,
            previousReady: previousHandle ? { handle: previousHandle, result: null } : null,
            previousIssue: null,
            previousAttempt: 0,
            issue: null,
            busy: {},
            attempt: 0,
            storageUnavailable,
            receiptNotice: null,
          }
        }
        changeSnapshot(key, { ...entry, busy: {} })
        if (entry.handle && running && snapshotSupported(data)) void snapshotRequest('check')
        if (entry.previousReady?.handle && !entry.previousReady?.result && running && snapshotSupported(data)) void checkPreviousSnapshot()
      }
      function armSnapshot(key) {
        if (snapshotTimer !== null) { clearTimeout(snapshotTimer); snapshotTimer = null }
        const entry = data.editableSnapshots[key]
        if (!running || key !== snapshotContextKey(data) || !snapshotSupported(data) || entry?.result?.state !== 'preparing' || entry.issue) return
        snapshotTimer = setTimeout(() => { snapshotTimer = null; void snapshotRequest('check') }, snapshotPollMs)
      }
      async function readSnapshotResponseJson(response) {
        if (typeof response.text === 'function') {
          const raw = await response.text()
          if (!raw) return null
          try { return JSON.parse(raw) } catch { return null }
        }
        try { return await response.json() } catch { return null }
      }
      async function snapshotControl(handle, kind, signal) {
        const isSelected = handle.posterSelection !== undefined
        const suffix = kind === 'prepare' ? (isSelected ? '/selected-posters' : '') : `/${handle.exportId}${kind === 'cancel' ? '/cancel' : ''}`
        const body = kind === 'prepare'
          ? (isSelected ? {
            requestId: handle.requestId,
            revision: handle.revision,
            ...(handle.videoJobId ? { videoJobId: handle.videoJobId } : {}),
            ...(handle.imageJobIds?.length ? { imageJobIds: handle.imageJobIds } : {}),
            ...(handle.preview ? { preview: handle.preview } : {}),
            posterSelection: normalizePosterSelection(handle.posterSelection),
            expectedStoreIdentity: handle.storeIdentity,
          } : {
            requestId: handle.requestId,
            revision: handle.revision,
            ...(handle.videoJobId ? { videoJobId: handle.videoJobId } : {}),
            ...(handle.imageJobIds?.length ? { imageJobIds: handle.imageJobIds } : {}),
            ...(handle.preview ? { preview: handle.preview } : {}),
            ...(handle.includePosters ? { includePosters: true } : {}),
            ...(handle.posterDigest ? { posterDigest: handle.posterDigest } : {}),
            expectedStoreIdentity: handle.storeIdentity,
          })
          : kind === 'cancel' ? { expectedStoreIdentity: handle.storeIdentity } : null
        const response = await fetchImpl(projectRoute(handle.projectId, `/editable-snapshots${suffix}`), {
          method: body ? 'POST' : 'GET', cache: 'no-store', headers: { accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}) },
          ...(body ? { body: JSON.stringify(body) } : {}), signal,
        })
        const result = await readSnapshotResponseJson(response)
        if (response.ok && result?.ok === true && kind === 'prepare' && isSelected
          && result.route !== undefined && result.route !== 'project.editableSnapshots.selectedPosters') {
          throw Object.assign(new Error(t('snapshot.selectionUpgrade')), { code: 'UI_HOST_API_STALE' })
        }
        if (!response.ok || result?.ok !== true) {
          const errorCode = result?.error?.code
          const staleSelected = kind === 'prepare' && isSelected
            && (errorCode === 'UI_ROUTE_NOT_FOUND' || (response.status === 404 && !errorCode) || (response.ok && result?.route === undefined))
          const code = staleSelected ? 'UI_HOST_API_STALE' : (errorCode || 'UI_SNAPSHOT_NETWORK')
          const message = result?.error?.message || (code === 'UI_HOST_API_STALE' ? t('snapshot.selectionUpgrade') : 'Snapshot request failed')
          throw Object.assign(new Error(message), { code })
        }
        if (!validSnapshotReply(result.snapshot, handle)) throw Object.assign(new Error('Snapshot identity mismatch'), { code: 'UI_SNAPSHOT_MISMATCH' })
        return result.snapshot
      }
      async function checkPreviousSnapshot() {
        const key = snapshotContextKey(data), entry = data.editableSnapshots[key]
        const prevHandle = entry?.previousReady?.handle
        if (!key || !prevHandle || !snapshotSupported(data) || entry.busy?.checkPrevious) return
        const generation = snapshotGeneration
        const previousAttempt = (entry.previousAttempt || 0) + 1
        changeSnapshot(key, { previousAttempt, previousIssue: null, busy: { ...entry.busy, checkPrevious: true } })
        const stillPrevious = () => generation === snapshotGeneration && key === snapshotContextKey(data)
          && data.editableSnapshots[key]?.previousAttempt === previousAttempt
          && data.editableSnapshots[key]?.previousReady?.handle?.exportId === prevHandle.exportId
        const controller = new AbortController(); snapshotControllers.add(controller)
        let deadline = null, abortListener = null
        try {
          if (await snapshotExportId(prevHandle.requestId) !== prevHandle.exportId) {
            throw Object.assign(new Error('Invalid remembered previous request'), { code: 'UI_SNAPSHOT_MISMATCH' })
          }
          if (!stillPrevious()) return
          const aborted = new Promise((_, reject) => {
            abortListener = () => reject(Object.assign(new Error('Snapshot request interrupted'), { code: 'UI_SNAPSHOT_NETWORK' }))
            controller.signal.addEventListener('abort', abortListener, { once: true })
            deadline = setTimeout(() => controller.abort(), snapshotTimeoutMs)
          })
          const result = await Promise.race([snapshotControl(prevHandle, 'check', controller.signal), aborted])
          if (!stillPrevious()) return
          if (result.state === 'ready') {
            const pinnedHandle = result.posterSelectionDigest && !prevHandle.posterSelectionDigest
              ? { ...prevHandle, posterSelectionDigest: result.posterSelectionDigest } : prevHandle
            changeSnapshot(key, { previousReady: { handle: pinnedHandle, result }, previousIssue: null })
          } else {
            changeSnapshot(key, { previousIssue: { code: 'SNAPSHOT_NOT_READY' } })
          }
        } catch (error) {
          if (stillPrevious()) changeSnapshot(key, { previousIssue: { code: error.code || 'UI_SNAPSHOT_NETWORK', message: error.message } })
        } finally {
          if (deadline !== null) clearTimeout(deadline)
          if (abortListener) controller.signal.removeEventListener('abort', abortListener)
          snapshotControllers.delete(controller)
          if (stillPrevious()) changeSnapshot(key, { busy: { ...data.editableSnapshots[key].busy, checkPrevious: false } })
        }
      }
      async function snapshotRequest(kind) {
        const key = snapshotContextKey(data), entry = data.editableSnapshots[key]
        if (!key || !entry || !snapshotSupported(data)) return
        if (entry.busy?.[kind] || kind === 'prepare' && Object.values(entry.busy || {}).some(Boolean)) return
        if (kind !== 'prepare' && !entry.handle) return
        if (kind === 'cancel' && entry.result?.state !== 'preparing') return
        const mode = snapshotPosterMode(entry)
        if (kind === 'prepare' && mode === 'selected' && data.snapshotPosterSelectionSupported !== true) {
          changeSnapshot(key, { issue: { code: 'UI_HOST_API_STALE', message: t('snapshot.selectionUpgrade') } })
          return
        }
        if (kind === 'prepare' && snapshotSameSelection(entry, data) && ['preparing', 'ready'].includes(entry.result?.state) && !entry.issue) return
        if (kind === 'prepare' && !entry.handle && !(data.selected?.revisions || []).some(item => item.revision === entry.revision)) return
        const generation = snapshotGeneration
        const attempt = (entry.attempt || 0) + (kind === 'prepare' ? 1 : 0)
        const expectedExportId = kind === 'prepare' && snapshotSameSelection(entry, data) ? entry.handle?.exportId
          : kind !== 'prepare' ? entry.handle?.exportId : null
        let handle = entry.handle
        let previousReady = entry.previousReady || null
        changeSnapshot(key, { busy: { ...entry.busy, [kind]: true }, issue: null, attempt,
          ...(kind === 'prepare' ? { result: null, followCurrentRevision: false } : {}) })
        const stillCurrent = () => generation === snapshotGeneration && key === snapshotContextKey(data)
          && data.editableSnapshots[key]?.attempt === attempt
          && (data.editableSnapshots[key]?.handle?.exportId || null) === (handle?.exportId || expectedExportId || null)
        const controller = new AbortController(); snapshotControllers.add(controller)
        let deadline = null, abortListener = null
        try {
          if (kind === 'prepare' && mode === 'selected') {
            if (!validPosterSelection(entry.posterSelection)) {
              throw Object.assign(new Error(t('snapshot.selectionEmpty')), { code: 'SNAPSHOT_REQUEST_INVALID' })
            }
            const statuses = snapshotSelectionStatuses(data, entry)
            const changed = statuses.find(item => item.status !== 'ok')
            if (changed) {
              const code = changed.status === 'stale' || changed.status === 'missing' ? 'SNAPSHOT_SOURCE_CHANGED' : 'SNAPSHOT_UNVERIFIED_SOURCE'
              throw Object.assign(new Error(changed.status === 'stale' ? t('snapshot.selectionStale', { posterId: changed.item.posterId })
                : changed.status === 'missing' ? t('snapshot.selectionMissing', { posterId: changed.item.posterId })
                : t('snapshot.selectionInvalidSelected', { posterId: changed.item.posterId })), { code })
            }
          }
          if (kind === 'prepare' && !snapshotSameSelection(entry, data)) {
            if (!(data.selected?.revisions || []).some(item => item.revision === entry.revision)
              || entry.videoJobId && !snapshotVideos(data, entry.revision).some(job => job.jobId === entry.videoJobId)
              || entry.preview && !snapshotPreviewArtifact(data, entry.revision, entry.preview)
              || entry.imageJobIds?.length && (!data.snapshotImagesSupported || entry.imageJobIds.some(id => !snapshotImages(data, entry.revision).some(job => job.jobId === id)))) {
              throw Object.assign(new Error('Saved source unavailable'), { code: 'UI_SNAPSHOT_MISMATCH' })
            }
            if (entry.handle && entry.result?.state === 'ready' && !entry.issue) {
              previousReady = { handle: entry.handle, result: entry.result }
            }
            const requestId = newCreationKey().replace(/^create-/, 'copy-')
            const posterIdentity = mode === 'selected'
              ? { posterMode: 'selected', posterSelection: normalizePosterSelection(entry.posterSelection) }
              : mode === 'all'
                ? { includePosters: true, posterKey: snapshotPosterKey(data, entry.revision), posterDigest: snapshotPosterDigest(data, entry.revision) }
                : {}
            const nextHandle = { requestId, exportId: await snapshotExportId(requestId), projectId: data.activeProjectId,
              revision: entry.revision, videoJobId: entry.videoJobId, ...(entry.imageJobIds?.length ? { imageJobIds: [...entry.imageJobIds] } : {}),
              ...(entry.preview ? { preview: entry.preview } : {}), ...posterIdentity, storeIdentity: data.storeIdentity }
            if (generation !== snapshotGeneration || key !== snapshotContextKey(data) || data.editableSnapshots[key]?.attempt !== attempt) return
            handle = nextHandle
            changeSnapshot(key, { handle, result: null, previousReady, previousIssue: previousReady === entry.previousReady ? entry.previousIssue : null })
            rememberSnapshot(key, handle, previousReady?.handle)
          }
          if (!handle || await snapshotExportId(handle.requestId) !== handle.exportId) throw Object.assign(new Error('Invalid remembered request'), { code: 'UI_SNAPSHOT_MISMATCH' })
          if (!stillCurrent()) return
          const aborted = new Promise((_, reject) => {
            abortListener = () => reject(Object.assign(new Error('Snapshot request interrupted'), { code: 'UI_SNAPSHOT_NETWORK' }))
            controller.signal.addEventListener('abort', abortListener, { once: true })
            deadline = setTimeout(() => controller.abort(), snapshotTimeoutMs)
          })
          const result = await Promise.race([snapshotControl(handle, kind, controller.signal), aborted])
          if (!stillCurrent()) return
          const current = data.editableSnapshots[key]
          // An attachment already finalized on the Host survives a late cancel.
          // A stale in-flight status read cannot undo any terminal response.
          if (current.result?.state === 'ready' || kind === 'check' && current.result && current.result.state !== 'preparing' && result.state === 'preparing') return
          if (result.posterSelectionDigest && !handle.posterSelectionDigest) {
            handle = { ...handle, posterSelectionDigest: result.posterSelectionDigest }
            changeSnapshot(key, { handle, result, issue: null })
            rememberSnapshot(key, handle, current.previousReady?.handle)
          } else {
            changeSnapshot(key, { result, issue: null })
          }
        } catch (error) {
          if (stillCurrent() && !(kind === 'cancel' && data.editableSnapshots[key]?.result?.state === 'ready')) {
            changeSnapshot(key, { issue: { code: error.code || 'UI_SNAPSHOT_NETWORK', message: error.message } })
          }
        } finally {
          if (deadline !== null) clearTimeout(deadline)
          if (abortListener) controller.signal.removeEventListener('abort', abortListener)
          snapshotControllers.delete(controller)
          if (stillCurrent()) {
            changeSnapshot(key, { busy: { ...data.editableSnapshots[key].busy, [kind]: false } })
            armSnapshot(key)
          }
        }
      }
      function setSnapshotSelection(field, value) {
        const key = snapshotContextKey(data), entry = data.editableSnapshots[key]
        if (!entry || snapshotWorking(entry)) return
        if (field === 'revision' && !(data.selected?.revisions || []).some(item => item.revision === value)) return
        if (field === 'videoJobId' && value && !snapshotVideos(data, entry.revision).some(job => job.jobId === value)) return
        changeSnapshot(key, { [field]: value || null, followCurrentRevision: false,
          ...(field === 'revision' ? { videoJobId: null, imageJobIds: [], preview: null, includePosters: false, posterMode: 'none', posterSelection: [] } : {}) })
      }
      function setSnapshotPosterMode(mode) {
        const key = snapshotContextKey(data), entry = data.editableSnapshots[key]
        if (!entry || snapshotWorking(entry)) return
        if (!['none', 'all', 'selected'].includes(mode)) return
        if (mode === 'selected' && data.snapshotPosterSelectionSupported !== true) return
        if (mode === 'selected') {
          const keepSelection = snapshotPosterMode(entry) === 'selected' ? normalizePosterSelection(entry.posterSelection || []) : []
          changeSnapshot(key, { posterMode: 'selected', includePosters: false, posterSelection: keepSelection, followCurrentRevision: false, issue: null })
        } else if (mode === 'all') {
          changeSnapshot(key, { posterMode: 'all', includePosters: true, posterSelection: [], followCurrentRevision: false, issue: null })
        } else {
          changeSnapshot(key, { posterMode: 'none', includePosters: false, posterSelection: [], followCurrentRevision: false, issue: null })
        }
      }
      function setSnapshotPosters(selected) {
        setSnapshotPosterMode(selected ? 'all' : 'none')
      }
      function toggleSnapshotPoster(posterId, selected) {
        const key = snapshotContextKey(data), entry = data.editableSnapshots[key]
        if (!entry || snapshotWorking(entry)) return
        const current = normalizePosterSelection(entry.posterSelection || [])
        if (!selected) {
          if (!current.some(item => item.posterId === posterId)) return
          changeSnapshot(key, { posterMode: 'selected', includePosters: false,
            posterSelection: current.filter(item => item.posterId !== posterId), followCurrentRevision: false, issue: null })
          return
        }
        if (data.snapshotPosterSelectionSupported !== true) return
        const poster = (data.posters || []).find(item => item.revision === entry.revision && item.posterId === posterId)
        if (!poster || !snapshotPosterEligibility(data, entry.revision, poster).ok) return
        const already = current.some(item => item.posterId === posterId)
        if (!already && current.length >= SNAPSHOT_POSTER_SELECTION_LIMIT) return
        const nextTriple = { posterId: poster.posterId, specDigest: poster.specDigest, sha256: poster.sha256 }
        const next = normalizePosterSelection([...current.filter(item => item.posterId !== posterId), nextTriple])
        changeSnapshot(key, { posterMode: 'selected', includePosters: false, posterSelection: next, followCurrentRevision: false, issue: null })
      }
      function setSnapshotImage(id, selected) {
        const key = snapshotContextKey(data), entry = data.editableSnapshots[key]
        if (!entry || !data.snapshotImagesSupported || snapshotWorking(entry)) return
        const ids = new Set(entry.imageJobIds || [])
        if (selected && !snapshotImages(data, entry.revision).some(job => job.jobId === id) || !selected && !ids.has(id)) return
        if (selected && ids.size >= 16 && !ids.has(id)) return
        if (selected) ids.add(id); else ids.delete(id)
        changeSnapshot(key, { imageJobIds: [...ids].sort(), followCurrentRevision: false })
      }

      const creationBody = () => creationRequestBody(data.forms)

      async function submitCreation(attempt) {
        if (data.creationRequestProtocol !== CREATION_REQUEST_PROTOCOL) {
          set({ creationWork: { status: 'error', title: attempt.body.title, code: 'UI_HOST_API_STALE' } })
          setIn('notices', 'projects', { kind: 'creation', ok: false, message: t('projects.hostNeedsRestart') })
          return
        }
        setIn('busy', 'create', true)
        const attemptRoot = creationDraftRoot
        set({ creationWork: { status: 'busy', title: attempt.body.title }, previewResult: null })
        setIn('notices', 'projects', null)
        setIn('notices', 'preview', null)
        const outcome = await postJson(fetchImpl, ROUTES.projects, { ...editorClone(attempt.body), creationKey: attempt.key })
        setIn('busy', 'create', false)
        if (attemptRoot !== creationDraftRoot) { reload(); return }
        if (outcome.ok) {
          const sameInputs = creationSignature(creationBody()) === attempt.signature
          if (attempt.body.recipe) data.recipeChoices = data.recipeChoices.filter(choice =>
            recipeChoiceIdentity(choice.recipe) !== recipeChoiceIdentity(attempt.body.recipe)
            || creationSignature(choice.parameters) !== creationSignature(attempt.body.recipe.parameters)
            || choice.previewCameraId !== attempt.body.previewCameraId)
          set({ ...(sameInputs ? { forms: { ...data.forms, title: '', goal: '', recipe: null, recipeParameters: {}, previewCameraId: '' } } : {}),
            creationWork: null, projectId: outcome.payload.project.projectId,
            ...(attempt.body.renderPreview ? { view: 'preview', compareMode: 'result' } : {}) })
          if (creationAttempt === attempt) creationAttempt = null
          if (restoredCreationSource && creationDraftRoot) {
            try {
              const sourceKey = creationDraftPrefix(creationDraftRoot) + restoredCreationSource.id
              const source = parseCreationDraft(restoredCreationSource.raw, creationDraftRoot, restoredCreationSource.id)
              if (source && creationSignature(creationRequestBody(source.forms)) === attempt.signature
                && draftStorage?.getItem(sourceKey) === restoredCreationSource.raw) {
                const remaining = (source.recipeChoices || []).filter(choice => !attempt.body.recipe
                  || recipeChoiceIdentity(choice.recipe) !== recipeChoiceIdentity(attempt.body.recipe)
                  || creationSignature(choice.parameters) !== creationSignature(attempt.body.recipe.parameters)
                  || choice.previewCameraId !== attempt.body.previewCameraId)
                if (remaining.length) {
                  const raw = JSON.stringify({ ...source, savedAt: new Date().toISOString(), attempt: null, recipeChoices: remaining,
                    forms: { title: '', goal: '', recipe: null, recipeParameters: {} } })
                  draftStorage.setItem(sourceKey, raw)
                  if (draftStorage.getItem(sourceKey) !== raw) throw new Error('Draft write did not persist')
                } else draftStorage.removeItem(sourceKey)
              }
            } catch { data.creationDraftStorageStatus = 'unavailable' }
          }
          restoredCreationSource = null
          persistedCreationSignature = null
          setIn('notices', attempt.body.renderPreview ? 'preview' : 'projects', { kind: 'creation', projectId: outcome.payload.project.projectId, ok: true, message: outcome.payload.project.creationReplayed
            ? t('projects.recovered', { id: outcome.payload.project.projectId })
            : t('projects.created', { id: outcome.payload.project.projectId }) })
        } else {
          set({ creationWork: { status: 'error', title: attempt.body.title, code: outcome.error.code } })
          setIn('notices', 'projects', { kind: 'creation', ok: false, message: creationErrorMessage(outcome.error.code),
            technicalDetails: `${outcome.error.code}: ${outcome.error.message}` })
        }
        // A failed response may follow a successful Host commit. Refreshing is
        // read-only; retries remain explicit and reuse the captured request key.
        reload()
      }

      /** Run one write, report it in this view's notice, then reload. */
      const write = async (view, path, body, describe) => {
        const outcome = await postJson(fetchImpl, path, body)
        setIn('notices', view, outcome.ok ? describe(outcome.payload) : { ok: false, message: `${outcome.error.code}: ${outcome.error.message}` })
        reload()
        return outcome
      }

      const previewPhotography = async projectId => {
        const edit = data.photographyEdits[projectId]
        if (!edit || photographyBusy(data.photographyWork[projectId])) return
        const request = { revision: edit.after, mode: 'beauty', views: [{ id: 'selected', cameraId: edit.cameraId, frame: edit.frame }], samples: edit.samples }
        const controller = new AbortController(); photographyControllers.set(projectId, controller)
        photographyWork(projectId, { previewing: true, error: null, artifact: null })
        try {
          const response = await fetchImpl(projectRoute(projectId, '/preview'), { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(request), signal: controller.signal })
          const payload = await response.json()
          if (controller.signal.aborted) throw new Error(t('inspection.cancelled'))
          if (!response.ok || !payload.ok) throw new Error(`${payload.error?.code || 'UI_PREVIEW_FAILED'}: ${payload.error?.message || response.status}`)
          if (!inspectionReceiptValid(payload.preview, request, edit.digest)) throw new Error(t('inspection.mismatch'))
          photographyWork(projectId, { artifact: editorClone(payload.preview.artifacts[0]) })
        } catch (error) {
          photographyWork(projectId, { error: t('photo.failed', { revision: edit.after, message: controller.signal.aborted ? t('inspection.cancelled') : error.message || String(error) }) })
        } finally { photographyControllers.delete(projectId); photographyWork(projectId, { previewing: false }); reload() }
      }

      const acceptsFileChoice = (source, field) => !fileChoicesStopped && typeof source === 'string'
        && FILE_FIELDS.includes(field) && source === fileChoiceKey(data, field) && fileChoiceAllowed(data, field)
      const loadPhotographySource = async requestedRevision => {
        const draft = photographyDraftFor(data), projectId = data.activeProjectId, selection = data.photographyReuse[projectId]
        if (!data.cameraTargetResetSupported || !draft || !selection?.sourceProjectId || photographyBusy(data.photographyWork[projectId])
          || draft.baseRevision !== data.selected?.scene?.revision || draft.projectsRoot !== data.projectsRoot) return
        photographySourceControllers.get(projectId)?.abort()
        const controller = new AbortController(), sequence = ++photographySourceSequence
        photographySourceControllers.set(projectId, controller)
        const root = data.projectsRoot, baseRevision = draft.baseRevision, sourceProjectId = selection.sourceProjectId, storeIdentity = data.storeIdentity
        const destinationEntityIds = photographyProductDefaults(data.selected?.scene, data.selected?.recipeParameters?.placement?.available ? data.selected.recipeParameters.placement.memberEntityIds : null)
        const alive = () => running && !controller.signal.aborted && photographySourceControllers.get(projectId) === controller && data.projectsRoot === root
        const update = changes => set({ photographyReuse: { ...data.photographyReuse, [projectId]: { ...data.photographyReuse[projectId], ...changes } } })
        update({ source: null, loading: true, error: null, applied: false, unchanged: false, replaceDraft: false, projectsRoot: root, storeIdentity, baseRevision, sequence })
        const deadline = setTimeout(() => controller.abort(), 30000)
        const read = (path, route) => readRoute((url, options) => fetchImpl(url, { ...options, signal: controller.signal }), path, route)
        try {
          const listed = await read(projectRoute(sourceProjectId, '/revisions'), 'project.revisions')
          if (!alive()) return
          const list = listed.payload
          if (listed.status !== 'ok' || list?.projectId !== sourceProjectId || !Array.isArray(list.revisions)
            || list.revisions.some(item => !/^r[0-9]{4,}$/.test(item.revision))) throw new Error(listed.error?.message || t('photo.reuseUnavailable'))
          const revision = requestedRevision || list.currentRevision, saved = list.revisions.find(item => item.revision === revision)
          if (!saved) throw new Error(t('photo.reuseUnavailable'))
          update({ revisions: editorClone(list.revisions), revision })
          const result = await read(`${projectRoute(sourceProjectId, '/scene')}?revision=${encodeURIComponent(revision)}`, 'project.scene')
          if (!alive()) return
          const payload = result.payload, scene = payload?.scene
          if (result.status !== 'ok' || payload?.projectId !== sourceProjectId || payload.revision !== revision
            || scene?.revision !== revision || scene?.project?.id !== sourceProjectId || scene.digest !== payload.digest
            || !/^[a-f0-9]{64}$/.test(payload.digest || '') || (saved.digest && saved.digest !== payload.digest)
            || !Array.isArray(scene.nodes?.cameras) || !Array.isArray(scene.nodes?.lights)) throw new Error(result.error?.message || t('photo.reuseUnavailable'))
          update({ source: editorClone(scene), cameraId: scene.nodes.cameras.find(item => item.id === scene.project.activeCamera)?.id || scene.nodes.cameras[0]?.id || '', targetEntityId: '', error: null, sourceFrame: scene.project.frameStart, sourceEntityIds: photographyProductDefaults(scene, payload.assemblyPlacement?.available ? payload.assemblyPlacement.memberEntityIds : null), destinationEntityIds })
        } catch (error) {
          if (alive()) update({ source: null, error: error.message || String(error) })
        } finally {
          clearTimeout(deadline)
          if (photographySourceControllers.get(projectId) === controller) {
            photographySourceControllers.delete(projectId)
            if (running && data.projectsRoot === root) update({ loading: false, ...(controller.signal.aborted ? { source: null, error: t('photo.reuseUnavailable') } : {}) })
          }
        }
      }
      const actions = {
        saveWideFrame: async () => {
          const projectId = data.activeProjectId, scene = data.selected?.scene, plan = wideFramePlan(scene)
          const key = motionKey(data), motion = motionDraftFor(data), motionBusy = data.motionWork[key]?.busy
          if (!projectId || !scene || scene.project?.id !== projectId || scene.revision !== data.currentRevision
            || !data.deliveryAspectPresetSupported || !/^[a-f0-9]{64}$/.test(data.storeIdentity || '')
            || !plan?.changed || projectHasUnsavedDrafts(data) || motion?.result || motion?.touched || motionBusy || Object.values(data.busy).some(Boolean)) return
          const root = data.projectsRoot, identity = data.storeIdentity, revision = scene.revision
          const operations = plan.profiles.filter(item => !editorEqual(item.before, item.after)).map(item => ({ op: 'render.profile.set', profileName: item.name, profile: { resolution: item.after } }))
          if (scene.project.aspectRatio !== '16:9') operations.push({ op: 'project.aspectRatio.set', aspectRatio: '16:9' })
          const patch = { projectId, baseRevision: revision, actor: 'ui', saveCheckpoint: true, renderPreview: true, operations }
          setIn('busy', 'patch', true)
          const outcome = await postJson(fetchImpl, projectRoute(projectId, '/patch'), { patch, expectedStoreIdentity: identity })
          setIn('busy', 'patch', false)
          if (outcome.ok && motion && data.motionDrafts[key] === motion) {
            const drafts = { ...data.motionDrafts }; delete drafts[key]; set({ motionDrafts: drafts })
          }
          if (data.activeProjectId === projectId && data.projectsRoot === root && data.storeIdentity === identity)
            setIn('notices', 'jobs', outcome.ok ? { ok: true, message: t('aspect.saved') } : { ok: false, message: `${outcome.error.code}: ${outcome.error.message}` })
          reload()
        },
        probeImageInput: async () => {
          if (imageProbeController || !data.imageInputProbeSupported || data.editableSnapshotAvailability?.available !== true) return
          const controller = new AbortController(); imageProbeController = controller
          const deadline = setTimeout(() => controller.abort(), 50000)
          set({ imageInputProbe: { busy: true, result: null } })
          try {
            const outcome = await postJson(fetchImpl, ROUTES.imageInputProbe, {}, controller.signal)
            const result = outcome.payload?.imageInput
            const statuses = ['pass', 'unavailable', 'unverified']
            const reasons = [null, 'authentication', 'credentials_missing', 'image_unsupported', 'provider_unavailable', 'model_unavailable', 'services_missing', 'route_missing', 'rate_limit', 'timeout', 'cancelled', 'busy', 'incorrect_response', 'incomplete_response', 'unreadable_response', 'response_limit', 'provider_error']
            if (!outcome.ok || !result || !statuses.includes(result.status) || !reasons.includes(result.reason)
              || result.status === 'pass' && result.reason !== null || result.status !== 'pass' && result.reason === null) throw Error('Invalid readiness result')
            if (running && imageProbeController === controller) set({ imageInputProbe: { busy: false, result: { status: result.status, reason: result.reason } } })
          } catch {
            if (running && imageProbeController === controller) set({ imageInputProbe: { busy: false, result: { status: 'unverified', reason: controller.signal.aborted ? 'timeout' : 'provider_error' } } })
          } finally { clearTimeout(deadline); if (imageProbeController === controller) imageProbeController = null }
        },
        setMotionValue: (field, value) => {
          const key = motionKey(data), draft = motionDraftFor(data), work = data.motionWork[key]
          if (!draft || draft.result || work?.busy || data.busy.patch || !['cameraId', 'entityIds', 'seconds', 'amount', 'direction', 'allowRangeExtension'].includes(field)) return
          if (field === 'cameraId' && (!draft.cameras.includes(value) || draft.cameraRestrictions?.[value])) return
          if (field === 'entityIds' && (!Array.isArray(value) || value.length > 128 || new Set(value).size !== value.length || value.some(id => !draft.entities.some(entity => entity.id === id && entity.visible !== false)))) return
          set({ motionDrafts: { ...data.motionDrafts, [key]: { ...draft, touched: true, [field]: field === 'entityIds' ? [...value].sort() : value } } })
        },
        cancelMotion: () => motionControllers.get(motionKey(data))?.abort(),
        previewMotion: async () => {
          const key = motionKey(data), draft = motionDraftFor(data), scene = data.selected?.scene
          if (!draft || draft.result || motionControllers.has(key) || !data.motionPreviewSupported || !data.editableSnapshotAvailability?.available
            || !validMotionDraft(draft) || draft.baseRevision !== data.currentRevision || draft.baseRevision !== scene?.revision || Object.values(data.busy).some(Boolean)) return
          const controller = new AbortController(); motionControllers.set(key, controller); motionWork(key, { busy: 'preview', error: null, message: null })
          const body = { baseRevision: draft.baseRevision, projectsRoot: draft.projectsRoot, sourceCameraId: draft.cameraId,
            seconds: Number(draft.seconds), fraction: Number(draft.amount) / 100, direction: draft.direction,
            entityIds: [...draft.entityIds].sort(), allowRangeExtension: draft.allowRangeExtension === true }
          try {
            const response = await fetchImpl(projectRoute(draft.projectId, '/motion-previews'), { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(body), signal: controller.signal })
            const payload = await response.json()
            if (!response.ok || !payload.ok) {
              if (payload.error?.code === 'MOTION_OUT_OF_FRAME') throw Object.assign(Error('MOTION_OUT_OF_FRAME'), { userMessage: t('motion.outOfFrame') })
              if (payload.error?.code === 'MOTION_FRAME_UNVERIFIABLE') throw Object.assign(Error('MOTION_FRAME_UNVERIFIABLE'), { userMessage: t('motion.unverifiable') })
              throw Error(`${payload.error?.code || 'MOTION_FAILED'}: ${payload.error?.message || response.status}`)
            }
            if (controller.signal.aborted || !validMotionReceipt(payload.preview, draft)) throw Error('MOTION_RECEIPT_MISMATCH')
            const receipt = { ...editorClone(payload.preview), saveAttempted: false }
            let storageError = false
            try { motionStorage.setItem(motionStorageKey(draft.projectsRoot, draft.storeIdentity, draft.projectId), JSON.stringify(receipt))
              if (motionStorage.getItem(motionStorageKey(draft.projectsRoot, draft.storeIdentity, draft.projectId)) !== JSON.stringify(receipt)) throw Error('storage mismatch')
            } catch { storageError = true }
            set({ motionDrafts: { ...data.motionDrafts, [key]: { ...draft, result: receipt, storageError } } })
            motionWork(key, { busy: null, error: storageError ? t('motion.storage') : null })
          } catch (error) { motionWork(key, { busy: null, error: controller.signal.aborted ? t('inspection.cancelled') : error.userMessage || t('motion.failed', { message: error.message || String(error) }) }) }
          finally { motionControllers.delete(key) }
        },
        discardMotion: async () => {
          const key = motionKey(data), draft = motionDraftFor(data), work = data.motionWork[key]
          if (!draft || work?.busy) return
          // An uncertain save may still be running; forget only the local handle.
          // Never ask the Host to remove a candidate while its commit is uncertain.
          if (draft.result && !draft.result.saveAttempted) {
            const outcome = await postJson(fetchImpl, projectRoute(draft.projectId, `/motion-previews/${draft.result.id}/discard`), {})
            if (!outcome.ok) { motionWork(key, { error: t('motion.failed', { message: outcome.error.message }) }); return }
          }
          try { motionStorage?.removeItem(motionStorageKey(draft.projectsRoot, draft.storeIdentity, draft.projectId)) } catch { motionWork(key, { error: t('motion.storage') }); return }
          const drafts = { ...data.motionDrafts }; delete drafts[key]; set({ motionDrafts: drafts, motionWork: { ...data.motionWork, [key]: {} } }); reload()
        },
        saveMotion: async () => {
          const key = motionKey(data), draft = motionDraftFor(data), result = draft?.result, work = data.motionWork[key]
          if (!draft || !result || work?.busy || draft.storageError || !validMotionReceipt(result, draft)
            || !result.saveAttempted && (draft.baseRevision !== data.currentRevision || result.expiresAt <= Date.now())) return
          const attempted = { ...result, saveAttempted: true }, storageKey = motionStorageKey(draft.projectsRoot, draft.storeIdentity, draft.projectId)
          try { motionStorage.setItem(storageKey, JSON.stringify(attempted)); if (motionStorage.getItem(storageKey) !== JSON.stringify(attempted)) throw Error('storage mismatch') }
          catch { motionWork(key, { error: t('motion.storage') }); return }
          set({ motionDrafts: { ...data.motionDrafts, [key]: { ...draft, result: attempted } } }); motionWork(key, { busy: 'save', error: null })
          const controller = new AbortController()
          const deadline = setTimeout(() => controller.abort(), 120000)
          let outcome
          try {
            outcome = await postJson(fetchImpl, projectRoute(draft.projectId, `/motion-previews/${result.id}/save`), { projectsRoot: draft.projectsRoot, intentSha256: result.intentSha256 }, controller.signal)
          } finally { clearTimeout(deadline) }
          const saved = outcome.payload?.saved
          if (outcome.ok && saved?.projectId === draft.projectId && saved?.sourceRevision === draft.baseRevision
            && saved?.cameraId === result.cameraId && /^r[0-9]{4,}$/.test(saved?.revision || '')) {
            try { motionStorage.removeItem(storageKey) } catch {}
            const drafts = { ...data.motionDrafts }; delete drafts[key]
            set({ motionDrafts: drafts, motionWork: { ...data.motionWork, [key]: { busy: null, message: t('motion.saved', { revision: saved.revision, camera: saved.cameraId }) } },
              ...(motionKey(data) === key ? { forms: { ...data.forms, renderCamera: saved.cameraId } } : {}) }); reload()
          } else motionWork(key, { busy: null, error: outcome.error?.code === 'MOTION_OUT_OF_FRAME' ? t('motion.savedOutOfFrame')
            : outcome.error?.code === 'MOTION_FRAME_UNVERIFIABLE' ? t('motion.savedUnverifiable') : t('motion.uncertain') })
        },
        setCameraFitValue: (field, value) => {
          const draft = cameraFitDraftFor(data), key = assemblyKey(data)
          if (!draft || draft.attempt || cameraFitControllers.has(key) || !['cameraId', 'frame', 'marginPercent', 'entityIds'].includes(field)) return
          if (field === 'entityIds' && (!Array.isArray(value) || value.length > 64 || new Set(value).size !== value.length || value.some(id => !draft.entities.some(entity => entity.id === id)))) return
          if (field === 'cameraId' && !draft.cameras.includes(value)) return
          set({ cameraFitDrafts: { ...data.cameraFitDrafts, [key]: { ...draft, [field]: field === 'entityIds' ? [...value].sort() : value, touched: true } } })
        },
        resetCameraFit: () => {
          const draft = cameraFitDraftFor(data), key = assemblyKey(data)
          if (!draft || draft.attempt || cameraFitControllers.has(key) || !data.selected?.scene) return
          try { cameraFitStorage?.removeItem(cameraFitStorageKey(draft.projectsRoot, draft.projectId)) } catch { return }
          set({ cameraFitDrafts: { ...data.cameraFitDrafts, [key]: createCameraFitDraft(data.selected.scene, data.activeProjectId, data.projectsRoot, data.selected.recipeParameters) },
            cameraFitWork: { ...data.cameraFitWork, [key]: {} } })
        },
        cancelCameraFit: () => cameraFitControllers.get(assemblyKey(data))?.abort(),
        saveCameraFit: async () => {
          const draft = cameraFitDraftFor(data), key = assemblyKey(data), identity = data.storeIdentity, sourceMotionKey = motionKey(data), sourceMotion = motionDraftFor(data)
          if (!draft || !data.cameraFitSupported || cameraFitControllers.has(key) || draft.storageError || Object.values(data.busy).some(Boolean)) return
          if (!draft.attempt && (cameraFitInvalid(draft) || draft.baseRevision !== data.currentRevision || draft.baseRevision !== data.selected?.scene?.revision
              || projectHasUnsavedDrafts({ ...data, cameraFitDrafts: {} }))) return
          const body = draft.attempt || { projectsRoot: draft.projectsRoot, baseRevision: draft.baseRevision, entityIds: [...draft.entityIds].sort(),
            cameraId: draft.cameraId, fittedCameraId: draft.fittedCameraId, frame: Number(draft.frame), margin: Number(draft.marginPercent) / 100, idempotencyKey: draft.idempotencyKey }
          // Persist before sending: a page refresh must recover the same new camera and request key.
          try {
            if (!cameraFitStorage?.setItem) throw Error('Complete-view recovery storage is unavailable')
            cameraFitStorage.setItem(cameraFitStorageKey(draft.projectsRoot, draft.projectId), JSON.stringify(body))
            if (!editorEqual(readCameraFitAttempt(cameraFitStorage, draft.projectsRoot, draft.projectId), body)) throw Error('Complete-view recovery storage did not retain the request')
          } catch {
            set({ cameraFitDrafts: { ...data.cameraFitDrafts, [key]: { ...draft, storageError: true } } }); return
          }
          const controller = new AbortController(); cameraFitControllers.set(key, controller)
          set({ cameraFitDrafts: { ...data.cameraFitDrafts, [key]: { ...draft, attempt: body } },
            cameraFitWork: { ...data.cameraFitWork, [key]: { busy: true } } })
          setIn('busy', 'editor', true)
          let outcome = await postJson((url, options) => fetchImpl(url, { ...options, signal: controller.signal }), projectRoute(draft.projectId, '/camera-fit'), body)
          const result = outcome.payload?.revision, receipt = result?.cameraFitReceipt, baseline = receipt?.baselineVerification
          if (outcome.ok && (!/^r[0-9]{4,}$/.test(result?.revision ?? '') || receipt?.schemaVersion !== 'deepblend.camera-fit-receipt/v1'
              || receipt.sourceRevision !== body.baseRevision || receipt.cameraId !== body.cameraId || receipt.fittedCameraId !== body.fittedCameraId
              || receipt.camera?.id !== body.fittedCameraId || receipt.frame !== body.frame || receipt.margin !== body.margin || !editorEqual(receipt.entityIds, body.entityIds)
              || !/^[a-f0-9]{64}$/.test(receipt.sourceCheckpointSha256 || '') || !/^[a-f0-9]{64}$/.test(receipt.resultCheckpointSha256 || '')
              || baseline?.checkpointSha256 !== receipt.sourceCheckpointSha256 || baseline?.checkpointUnchanged !== true
              || baseline?.selectedGeometryUnchanged !== true || baseline?.originalObjectsUnchanged !== true || baseline?.opticsAndRotationPreserved !== true
              || !Array.isArray(receipt.members) || !editorEqual(receipt.members.map(member => member.entityId), body.entityIds)
              || receipt.members.some(member => member.projection?.containedInFrame !== true || member.projection?.containedInClip !== true))) {
            outcome = { ok: false, error: { code: 'UI_CAMERA_FIT_MISMATCH', message: 'The complete-view response does not match the captured request.' } }
          }
          cameraFitControllers.delete(key); setIn('busy', 'editor', cameraFitControllers.size > 0)
          const sameProject = target() === draft.projectId && data.projectsRoot === draft.projectsRoot
          const uncertain = !outcome.ok && (['UI_FETCH_FAILED', 'UI_CAMERA_FIT_MISMATCH'].includes(outcome.error.code) || /^HTTP_5/.test(outcome.error.code))
          if (!uncertain) { try { cameraFitStorage.removeItem(cameraFitStorageKey(draft.projectsRoot, draft.projectId)) } catch {} }
          if (outcome.ok) {
            const drafts = { ...data.cameraFitDrafts }; delete drafts[key]
            set({ cameraFitDrafts: drafts, cameraFitWork: { ...data.cameraFitWork, [key]: { result } } })
            if (sameProject) {
              // Preserve a creator's edited motion intent. Only an untouched draft
              // bound to this exact source may follow the newly fitted camera.
              if (identity && data.storeIdentity === identity && data.motionDrafts[sourceMotionKey] === sourceMotion
                && sourceMotion && sourceMotion.baseRevision === body.baseRevision && !sourceMotion.touched && !sourceMotion.result
                && !data.motionWork[sourceMotionKey]?.busy && !motionControllers.has(sourceMotionKey)) {
                const entityIds = body.entityIds.every(id => sourceMotion.entities.some(entity => entity.id === id && entity.visible !== false))
                  ? [...body.entityIds] : sourceMotion.entityIds
                set({ motionDrafts: { ...data.motionDrafts, [sourceMotionKey]: { ...sourceMotion, baseRevision: result.revision,
                  cameras: [...new Set([...sourceMotion.cameras, body.fittedCameraId])], cameraId: body.fittedCameraId, entityIds } } })
              }
              const photography = data.photographyDrafts[draft.projectId]
              if (photography && photography.projectsRoot === draft.projectsRoot && !photographyDirty(photography)) set({ photographyDrafts: {
                ...data.photographyDrafts, [draft.projectId]: { ...photography, cameraId: body.fittedCameraId, frame: body.frame } } })
              const notice = { ok: true, kind: 'camera-fit', projectId: draft.projectId, projectsRoot: draft.projectsRoot, revision: result.revision,
                message: t('fit.saved', { count: body.entityIds.length, revision: result.revision, frame: body.frame }) }
              set({ view: 'preview', compareMode: 'result', notices: { ...data.notices, scene: notice, preview: notice } })
            }
          } else {
            set({ cameraFitDrafts: { ...data.cameraFitDrafts, [key]: { ...draft, attempt: uncertain ? body : null } },
              cameraFitWork: { ...data.cameraFitWork, [key]: { error: uncertain ? t('fit.unconfirmed')
                : outcome.error.code === 'REVISION_CONFLICT' ? t('fit.stale') : t('fit.failed'), technicalDetails: `${outcome.error.code}: ${outcome.error.message}` } } })
          }
          reload()
        },
        setPlacementValue: (id, value) => {
          const draft = placementDraftFor(data)
          if (!draft || data.busy.placement || draft.attempt || !Object.hasOwn(placementLimits, id)) return
          set({ placementDrafts: { ...data.placementDrafts, [assemblyKey(data)]: { ...draft, values: { ...draft.values, [id]: value } } } })
        },
        setPlacementSupport: value => {
          const draft = placementDraftFor(data)
          if (!draft || data.busy.placement || draft.attempt || value && !draft.supports.some(entity => entity.id === value)) return
          set({ placementDrafts: { ...data.placementDrafts, [assemblyKey(data)]: { ...draft, supportEntityId: value } } })
        },
        resetPlacement: () => {
          const source = data.selected?.recipeParameters
          if (!source?.placement?.available || data.busy.placement) return
          set({ placementDrafts: { ...data.placementDrafts, [assemblyKey(data)]: createPlacementDraft(source, data.selected.scene, data.projectsRoot) } })
          reload()
        },
        cancelPlacement: () => placementControllers.get(assemblyKey(data))?.abort(),
        savePlacement: async () => {
          const draft = placementDraftFor(data), source = data.selected?.recipeParameters
          if (!draft || data.busy.placement || placementInvalid(draft) || !placementDirty(draft) || !data.assemblyPlacementSupported) return
          if (!draft.attempt && (draft.baseRevision !== source?.revision || draft.baseRevision !== data.currentRevision || !source?.placement?.available
              || projectHasUnsavedDrafts({ ...data, placementDrafts: {} }))) return
          const key = assemblyKey(data), v = Object.fromEntries(Object.entries(draft.values).map(([id, value]) => [id, Number(value)]))
          const body = draft.attempt || { projectsRoot: draft.projectsRoot, baseRevision: draft.baseRevision, scope: 'recipe-assembly',
            subjectEntityId: draft.subjectEntityId, supportEntityId: draft.supportEntityId, frame: v.frame, clearanceMm: v.clearance,
            pose: { translationMm: [v.x, v.y, v.z], yawDegrees: v.yaw, pivotMm: [v.pivotX, v.pivotY, v.pivotZ] }, idempotencyKey: draft.idempotencyKey }
          const controller = new AbortController(); placementControllers.set(key, controller)
          set({ placementDrafts: { ...data.placementDrafts, [key]: { ...draft, attempt: body } } })
          setIn('busy', 'placement', true)
          let outcome = await postJson((url, options) => fetchImpl(url, { ...options, signal: controller.signal }),
            projectRoute(draft.projectId, '/surface-placement'), body)
          placementControllers.delete(key); setIn('busy', 'placement', false)
          const result = outcome.payload?.revision, receipt = result?.surfacePlacementReceipt
          if (outcome.ok && (!/^r[0-9]{4,}$/.test(result?.revision ?? '') || receipt?.schemaVersion !== 'deepblend.assembly-placement-receipt/v1'
              || receipt.sourceRevision !== body.baseRevision || receipt.subjectEntityId !== body.subjectEntityId
              || receipt.supportEntityId !== body.supportEntityId || receipt.frame !== body.frame || receipt.clearanceMm !== body.clearanceMm
              || !editorEqual(receipt.memberEntityIds, draft.memberEntityIds) || !editorEqual(receipt.pose, body.pose))) {
            outcome = { ok: false, error: { code: 'UI_PLACEMENT_MISMATCH', message: 'The placement response does not match the captured request.' } }
          }
          const sameProject = target() === draft.projectId && data.projectsRoot === draft.projectsRoot
          if (outcome.ok) {
            const drafts = { ...data.placementDrafts }; delete drafts[key]; set({ placementDrafts: drafts })
            if (sameProject) {
              const notice = { ok: true, kind: 'assembly-placement', projectId: draft.projectId, projectsRoot: draft.projectsRoot,
                message: t('placement.saved', { count: draft.memberEntityIds.length, revision: result.revision }) }
              set({ view: 'preview', compareMode: 'revisions', compareLeft: draft.baseRevision, compareRight: result.revision,
                notices: { ...data.notices, scene: notice, preview: notice } })
            }
          } else {
            const uncertain = ['UI_FETCH_FAILED', 'UI_PLACEMENT_MISMATCH'].includes(outcome.error.code) || /^HTTP_5/.test(outcome.error.code)
            set({ placementDrafts: { ...data.placementDrafts, [key]: { ...draft, attempt: uncertain ? body : null } } })
            if (sameProject) setIn('notices', 'scene', { ok: false,
              message: uncertain ? t('placement.unconfirmed') : outcome.error.code === 'REVISION_CONFLICT' ? t('assembly.stale')
                : outcome.error.code === 'RECIPE_PARAMETER_CONFLICT' ? t('placement.conflict') : t('placement.failed'),
              technicalDetails: `${outcome.error.code}: ${outcome.error.message}` })
          }
          reload()
        },
        setSnapshotRevision: value => setSnapshotSelection('revision', value),
        setSnapshotVideo: value => setSnapshotSelection('videoJobId', value),
        setSnapshotImage,
        setSnapshotPosters,
        setSnapshotPosterMode,
        toggleSnapshotPoster,
        checkPreviousSnapshot,
        copySnapshotReceipt: async () => {
          const key = snapshotContextKey(data), entry = data.editableSnapshots[key]
          if (!key || !entry?.handle) return
          const text = snapshotReceiptText(entry)
          try {
            if (!globalThis.navigator?.clipboard?.writeText) throw new Error('Clipboard unavailable')
            await globalThis.navigator.clipboard.writeText(text)
            if (key === snapshotContextKey(data)) changeSnapshot(key, { receiptNotice: { ok: true, message: t('snapshot.copiedReceipt') } })
          } catch {
            if (key === snapshotContextKey(data)) changeSnapshot(key, { receiptNotice: { ok: false, message: t('snapshot.copyFailed') } })
          }
        },
        setSnapshotPreview: (revision, preview, context) => {
          if (!context || context !== snapshotContextKey(data) || snapshotEntry(data)?.revision !== revision
            || preview && !snapshotPreviewArtifact(data, revision, preview)) return
          setSnapshotSelection('preview', preview)
        },
        includePreviewInSnapshot: (revision, preview, context) => {
          if (data.view !== 'preview' || !context || context !== snapshotContextKey(data) || !snapshotSupported(data)) return
          const entry = snapshotEntry(data), result = lighttableResult(data)
          if (!entry || snapshotWorking(entry) || result.revision !== revision || !sameSnapshotPreview(result.artifact, preview)
            || !snapshotPreviewArtifact(data, revision, preview)) return
          changeSnapshot(context, { revision, preview, followCurrentRevision: false,
            ...(entry.revision === revision ? {} : { videoJobId: null, imageJobIds: [] }) })
          actions.setView('revisions')
          return true
        },
        includeDeliveryInSnapshot: (jobId, revision, context) => {
          if (!context || context !== snapshotContextKey(data)) return
          const job = data.jobs.find(item => item.jobId === jobId && item.revisionId === revision)
          const copy = snapshotJobSelection(data, job)
          if (!copy || copy.disabled) return
          changeSnapshot(context, { ...copy.selection, followCurrentRevision: false })
          actions.setView('revisions')
          return true
        },
        prepareEditableSnapshot: () => snapshotRequest('prepare'),
        checkEditableSnapshot: () => snapshotRequest('check'),
        cancelEditableSnapshot: () => snapshotRequest('cancel'),
        setAssemblyValue: (id, value) => {
          const draft = assemblyDraftFor(data)
          if (!draft || data.busy.assembly || draft.attempt || !draft.parameters.some(parameter => parameter.id === id)) return
          set({ assemblyDrafts: { ...data.assemblyDrafts, [assemblyKey(data)]: { ...draft, values: { ...draft.values, [id]: value } } } })
        },
        setAssemblyPreviewCamera: value => {
          const draft = assemblyDraftFor(data), source = data.selected?.recipeParameters
          if (!draft || data.busy.assembly || draft.attempt || !previewCameraValid(data, source, value)) return
          set({ assemblyDrafts: { ...data.assemblyDrafts, [assemblyKey(data)]: { ...draft, previewCameraId: value } } })
        },
        resetAssembly: () => {
          const source = data.selected?.recipeParameters
          if (!source?.available || data.busy.assembly) return
          const previewCameraId = savedAssemblyPreviewCamera(data, source)
          set({ assemblyDrafts: { ...data.assemblyDrafts, [assemblyKey(data)]: createAssemblyDraft(source, data.projectsRoot, previewCameraId) } })
        },
        saveAssembly: async () => {
          const draft = assemblyDraftFor(data), source = data.selected?.recipeParameters
          if (!draft || data.busy.assembly || assemblyInvalid(draft) || !assemblyDirty(draft)) return
          if (!draft.attempt && (draft.baseRevision !== source?.revision || source?.conflicts?.length
              || !previewCameraValid(data, source, draft.previewCameraId)
              || projectHasUnsavedDrafts({ ...data, assemblyDrafts: {} }))) return
          const key = assemblyKey(data), body = draft.attempt || { baseRevision: draft.baseRevision,
            projectsRoot: draft.projectsRoot, idempotencyKey: draft.idempotencyKey,
            ...(draft.previewCameraId ? { previewCameraId: draft.previewCameraId } : {}),
            parameters: Object.fromEntries(Object.entries(draft.values).map(([id, value]) => [id, Number(value)])) }
          set({ assemblyDrafts: { ...data.assemblyDrafts, [key]: { ...draft, attempt: body } } })
          setIn('busy', 'assembly', true)
          const outcome = await postJson(fetchImpl, projectRoute(draft.projectId, '/recipe-parameters'), body)
          setIn('busy', 'assembly', false)
          if (outcome.ok) {
            const drafts = { ...data.assemblyDrafts }; delete drafts[key]
            set({ assemblyDrafts: drafts })
            if (target() === draft.projectId && data.projectsRoot === draft.projectsRoot) {
              const revision = outcome.payload.revision.revision
              const notice = { ok: true, kind: 'recipe-parameters', message: t('scene.committed', { revision,
                digest: shortDigest(outcome.payload.revision.digest) }) + (outcome.payload.revision.preservedCameraIds?.length ? ` ${t('assembly.photoKept')}` : '') }
              set({ view: 'preview', compareMode: 'revisions', compareLeft: draft.baseRevision, compareRight: revision,
                notices: { ...data.notices, scene: notice, preview: notice } })
            }
            reload()
          } else {
            const uncertain = outcome.error.code === 'UI_FETCH_FAILED' || /^HTTP_5/.test(outcome.error.code)
            set({ assemblyDrafts: { ...data.assemblyDrafts, [key]: { ...draft, attempt: uncertain ? body : null } } })
            if (target() === draft.projectId && data.projectsRoot === draft.projectsRoot) {
              setIn('notices', 'scene', { ok: false, message: `${outcome.error.code}: ${outcome.error.message}` })
              if (outcome.error.code === 'REVISION_CONFLICT') reload()
            }
          }
        },
        acceptsFileChoice,
        setAppearance: value => {
          if (!APPEARANCES.includes(value)) return
          try { preferenceStorage?.setItem(APPEARANCE_KEY, value) } catch { /* A blocked preference must not block a project. */ }
          set({ appearance: value })
        },
        /**
         * Switch tabs, and drop the notice the tab being ENTERED was carrying.
         *
         * The notice reports something that happened while a person was looking at
         * that view, and a view you left is not the view it happened in. In the
         * console this used to fall out of the view being a component that
         * unmounted; the store is shared by two faces now, so it has to be SAID
         * rather than inherited — and it is not cosmetic: a stale 「已提交 r0002」
         * still on screen after a tab round-trip reads as the result of the edit
         * you just made. Clicking the tab you are already on is not a re-entry, so
         * it clears nothing.
         */
        setView: (view) => (view === data.view ? undefined
          : set({ view, ...(view === 'projects' ? { projectTask: 'brief' } : {}), notices: { ...data.notices, [view]: null } })),
        beginNewWork: () => set({ view: 'projects', projectTask: 'new' }),
        selectProject: (projectId) => {
          if (projectId === data.activeProjectId) { reload(); return }
          motionControllers.get(motionKey(data))?.abort()
          const operation = bundleOperations.get(data.activeProjectId)
          if (operation && projectId !== data.activeProjectId) void cancelBundle(operation).catch(() => {})
          set({ projectId, selected: null, activeProjectId: null, editorEntityId: null, editorComparison: null, diff: null, diffError: null, compareLeft: null, compareRight: null,
            forms: { ...data.forms, renderCamera: '' } })
          reload()
        },
        reload,
        setForm: (field, value) => field === 'patch'
          ? set({ forms: { ...data.forms, patch: value }, patchDrafts: { ...data.patchDrafts, [data.activeProjectId]: value } })
          : setIn('forms', field, value),
        setDisclosure: (key, open) => {
          if (data.disclosures[key] !== open) set({ disclosures: { ...data.disclosures, [key]: open } })
        },
        loadAssets: async (requestedProjectId, requestedRevision) => {
          const projectId = requestedProjectId || data.activeProjectId
          const revision = requestedRevision || (data.activeProjectId === projectId ? data.selected?.scene?.revision : null)
          if (!projectId || !revision) return
          const sequence = (assetListSequences.get(projectId) || 0) + 1
          assetListSequences.set(projectId, sequence); assetWork(projectId, { loading: true, error: null })
          const result = await readRoute(fetchImpl, `${projectRoute(projectId, '/assets')}?revision=${encodeURIComponent(revision)}`, 'project.assets.list')
          if (sequence !== assetListSequences.get(projectId)) return
          if (result.status === 'ok') {
            const previews = { ...data.assetPreviews[projectId] }
            for (const entry of result.payload.assets || []) {
              if (entry.preview?.mime === 'image/png' && entry.inspection?.kind === assetKind(entry.asset)) previews[assetKey(entry.asset)] = {
                projectId, assetId: entry.asset.id, sha256: entry.asset.sha256, assetPath: entry.asset.path,
                inspection: editorClone(entry.inspection), preview: editorClone(entry.preview),
              }
            }
            set({ assetLibraries: { ...data.assetLibraries, [projectId]: editorClone(result.payload) }, assetPreviews: { ...data.assetPreviews, [projectId]: previews } })
          }
          assetWork(projectId, { loading: false, error: result.status === 'ok' ? null : `${result.error.code}: ${result.error.message}` })
        },
        setAssetLicense: value => set({ assetLicenses: { ...data.assetLicenses, [data.activeProjectId]: value } }),
        cancelAsset: async () => {
          const projectId = data.activeProjectId, current = assetControllers.get(projectId), operation = bundleOperations.get(projectId)
          // A failed old bundle cleanup may coexist with a newer single-file
          // upload or preview. Cancel belongs to the task currently running.
          if (current) { current.abort(); return }
          if (!operation || operation.committed) return
          try {
            const result = await cancelBundle(operation)
            if (bundleOperations.get(projectId) !== operation || operation.committed) return
            if (!data.assetWork[projectId]?.busy && result) {
              bundleOperations.delete(projectId)
              assetWork(projectId, { error: null, bundleCleanup: false, message: t(result.status === 'completed' ? 'assets.bundleSaved' : result.status === 'unavailable' ? 'assets.bundleUnavailable' : 'assets.cancelled') })
              if (result.status === 'completed') {
                if (bundleFiles.get(projectId) === operation.files) {
                  bundleFiles.delete(projectId)
                  set({ assetBundleSelections: { ...data.assetBundleSelections, [projectId]: null } })
                }
                await actions.loadAssets(projectId)
              }
            }
          } catch {
            if (bundleOperations.get(projectId) === operation && !operation.committed) assetWork(projectId, { error: t('assets.bundleCleanup'), bundleCleanup: true })
          }
        },
        selectAssetBundle: (files, mode, source) => {
          if (!acceptsFileChoice(source, mode === 'directory' ? 'asset-bundle-directory' : 'asset-bundle-files')) return
          const projectId = data.activeProjectId
          if (!projectId || data.assetWork[projectId]?.busy) return
          try {
            const selected = Array.from(files || []), selection = assetBundleSelection(selected, mode, data.assetLibraries[projectId]?.limits)
            bundleFiles.set(projectId, selected)
            set({ assetBundleSelections: { ...data.assetBundleSelections, [projectId]: selection } })
            assetWork(projectId, { error: null, message: null, bundleProgress: null })
          } catch (error) {
            bundleFiles.delete(projectId)
            set({ assetBundleSelections: { ...data.assetBundleSelections, [projectId]: null } })
            assetWork(projectId, { error: error.message })
          }
        },
        setAssetBundleEntry: entrypoint => {
          const projectId = data.activeProjectId, selection = data.assetBundleSelections[projectId]
          if (!selection || data.assetWork[projectId]?.busy || !selection.entrypoints.includes(entrypoint)) return
          set({ assetBundleSelections: { ...data.assetBundleSelections, [projectId]: { ...selection, entrypoint } } })
        },
        uploadAssetBundle: async () => {
          const projectId = data.activeProjectId, revision = data.selected?.scene?.revision, selection = data.assetBundleSelections[projectId], files = bundleFiles.get(projectId)
          if (!projectId || !revision || data.assetWork[projectId]?.busy || bundleOperations.has(projectId)) return
          if (!selection?.entrypoints.includes(selection.entrypoint) || !files) { assetWork(projectId, { error: t('assets.bundleInvalid') }); return }
          const license = (data.assetLicenses[projectId] || '').trim()
          if (license.length > 200) { assetWork(projectId, { error: t('assets.invalid', { field: 'license' }) }); return }
          const operation = { projectId, files, controller: new AbortController(), uploadId: null, cancelled: false, committed: false, cancellation: null }
          bundleOperations.set(projectId, operation)
          assetWork(projectId, { busy: 'uploading', error: null, message: null, bundleProgress: { totalBytes: selection.totalBytes, receivedBytes: 0, path: selection.entrypoint } })
          let poll = null, polling = false, committed = false
          const acceptReceipt = result => {
            if (result?.status !== 'completed' || result.receipt?.projectId !== projectId || result.receipt?.uploadId !== operation.uploadId || !result.receipt?.asset?.path) return false
            committed = true; operation.committed = true
            assetWork(projectId, { error: null, bundleCleanup: false, message: `${t('assets.bundleSaved')}${result.receipt.unusedFiles?.length ? ` ${t('assets.bundleUnused', { count: result.receipt.unusedFiles.length })}` : ''}` })
            return true
          }
          try {
            const created = await bundleRequest(projectId, '', { entrypoint: selection.entrypoint, files: selection.files, ...(license ? { license } : {}) })
            if (!/^upload-[a-f0-9-]{36}$/.test(created.uploadId || '')) throw new Error(t('assets.bundleInvalid'))
            operation.uploadId = created.uploadId
            // Use the same cleanup path as cancellation during file transfer so
            // an unavailable session is not presented as confirmed cancellation.
            if (operation.cancelled) throw new Error(t('assets.cancelled'))
            if (created.files?.length !== files.length || created.files.some((file, i) => file.path !== selection.files[i].path || file.bytes !== selection.files[i].bytes || file.id !== `file-${i}`)) throw new Error(t('assets.bundleInvalid'))
            poll = setInterval(async () => {
              if (polling || operation.cancelled || committed) return
              polling = true
              try {
                const status = await bundleRequest(projectId, `/${operation.uploadId}`, undefined, operation.controller.signal)
                if (bundleOperations.get(projectId) === operation && !operation.controller.signal.aborted && !operation.cancelled && !committed && status.status === 'receiving') assetWork(projectId, { bundleProgress: {
                  ...data.assetWork[projectId]?.bundleProgress, receivedBytes: (status.receivedBytes || 0) + (status.inFlightBytes || 0),
                } })
              } catch {} finally { polling = false }
            }, settings.bundlePollMs ?? 500)
            for (let i = 0; i < files.length; i++) {
              if (operation.cancelled) throw new Error(t('assets.cancelled'))
              assetWork(projectId, { bundleProgress: { ...data.assetWork[projectId]?.bundleProgress, path: selection.files[i].path } })
              const response = await fetchImpl(projectRoute(projectId, `/asset-uploads/${operation.uploadId}/files/${created.files[i].id}`), {
                method: 'POST', headers: { 'content-type': 'application/octet-stream', accept: 'application/json' }, body: files[i], signal: operation.controller.signal,
              })
              const result = await response.json()
              if (!response.ok || !result.ok) throw new Error(`${result.error?.code || 'UI_UPLOAD_FAILED'}: ${result.error?.message || response.status}`)
              if (result.projectId !== projectId || result.uploadId !== operation.uploadId) throw new Error(t('assets.bundleInvalid'))
              assetWork(projectId, { bundleProgress: { ...data.assetWork[projectId]?.bundleProgress, receivedBytes: result.receivedBytes } })
            }
            if (operation.cancelled) throw new Error(t('assets.cancelled'))
            clearInterval(poll); poll = null
            assetWork(projectId, { bundleProgress: { ...data.assetWork[projectId]?.bundleProgress, completing: true } })
            const completed = await bundleRequest(projectId, `/${operation.uploadId}/complete`, {}, operation.controller.signal)
            if (!acceptReceipt(completed)) throw new Error(t('assets.bundleInvalid'))
          } catch (error) {
            // Cancellation also recovers a published receipt if the complete
            // response was lost. A failed transfer never changes the scene.
            const userCancelled = operation.cancelled
            let resolved = !operation.uploadId, unavailable = false
            if (operation.uploadId) {
              try { const result = await cancelBundle(operation); resolved = true; unavailable = result.status === 'unavailable'; acceptReceipt(result) } catch {}
            }
            if (!committed) assetWork(projectId, { bundleCleanup: !resolved, error: !resolved ? t('assets.bundleCleanup') : unavailable ? t('assets.bundleUnavailable') : userCancelled ? t('assets.cancelled') : `${error.message || String(error)} ${t('assets.bundleDependency')}` })
          } finally {
            if (poll !== null) clearInterval(poll)
            operation.controller.abort()
            if (committed) {
              bundleFiles.delete(projectId)
              set({ assetBundleSelections: { ...data.assetBundleSelections, [projectId]: null } })
              assetWork(projectId, { busy: 'refreshing', bundleProgress: null })
              await actions.loadAssets(projectId, data.activeProjectId === projectId ? data.selected?.scene?.revision : revision)
            } else if (operation.cancelled && !data.assetWork[projectId]?.error) assetWork(projectId, { message: t('assets.cancelled') })
            // Keep a failed cleanup reachable through Cancel until it succeeds.
            if (!operation.uploadId || operation.cancellation || committed) bundleOperations.delete(projectId)
            assetWork(projectId, { busy: null, bundleProgress: null })
          }
        },
        uploadAsset: async (files, source) => {
          if (!acceptsFileChoice(source, 'asset-upload')) return
          const projectId = data.activeProjectId, revision = data.selected?.scene?.revision
          if (!projectId || !revision || data.assetWork[projectId]?.busy) return
          const limit = data.assetLibraries[projectId]?.limits?.maxBytes
          if (!Number.isFinite(limit) || limit <= 0) { assetWork(projectId, { error: t('assets.needLibrary') }); return }
          const selected = Array.from(files || [])
          if (selected.length !== 1 || !ASSET_TYPES.includes(selected[0].name?.split('.').at(-1)?.toLowerCase())
            || !Number.isInteger(selected[0].size) || selected[0].size <= 0 || selected[0].size > limit) {
            assetWork(projectId, { error: t('assets.invalidFile') }); return
          }
          const file = selected[0], license = (data.assetLicenses[projectId] || '').trim()
          if (license.length > 200) { assetWork(projectId, { error: t('assets.invalid', { field: 'license' }) }); return }
          const controller = new AbortController(); assetControllers.set(projectId, controller)
          assetWork(projectId, { busy: 'uploading', error: null, message: null })
          try {
            const response = await fetchImpl(`${projectRoute(projectId, '/assets')}?name=${encodeURIComponent(file.name)}${license ? `&license=${encodeURIComponent(license)}` : ''}`, {
              method: 'POST', headers: { 'content-type': file.type || 'application/octet-stream', accept: 'application/json' }, body: file, signal: controller.signal,
            })
            const result = await response.json()
            if (controller.signal.aborted) throw new Error(t('assets.cancelled'))
            if (!response.ok || !result.ok) throw new Error(`${result.error?.code || 'UI_UPLOAD_FAILED'}: ${result.error?.message || response.status}`)
            await actions.loadAssets(projectId, data.activeProjectId === projectId ? data.selected?.scene?.revision : revision)
          } catch (error) { assetWork(projectId, { error: controller.signal.aborted ? t('assets.cancelled') : error.message || String(error) }) }
          finally { assetControllers.delete(projectId); assetWork(projectId, { busy: null }) }
        },
        previewAsset: async key => {
          const projectId = data.activeProjectId, entry = data.assetLibraries[projectId]?.assets.find(item => assetKey(item.asset) === key)
          if (!entry || data.assetWork[projectId]?.busy) return
          const controller = new AbortController(); assetControllers.set(projectId, controller)
          const previews = { ...data.assetPreviews[projectId] }; delete previews[key]
          set({ assetPreviews: { ...data.assetPreviews, [projectId]: previews } })
          assetWork(projectId, { busy: 'inspecting', error: null, message: null })
          try {
            const response = await fetchImpl(projectRoute(projectId, `/assets/${encodeURIComponent(entry.asset.id)}/preview`), {
              method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' },
              body: JSON.stringify({ sha256: entry.asset.sha256, assetPath: entry.asset.path }), signal: controller.signal,
            })
            const result = await response.json()
            if (controller.signal.aborted) throw new Error(t('assets.cancelled'))
            if (!response.ok || !result.ok) throw new Error(`${result.error?.code || 'UI_PREVIEW_FAILED'}: ${result.error?.message || response.status}`)
            if (result.projectId !== projectId || result.assetId !== entry.asset.id || result.sha256 !== entry.asset.sha256
              || (result.assetPath !== entry.asset.path && !(result.assetPath === undefined
                && entry.asset.path === `assets/raw/${entry.asset.sha256}.${entry.asset.type}`))
              || result.inspection?.kind !== assetKind(entry.asset) || result.preview?.mime !== 'image/png') throw new Error(t('assets.needPreview'))
            set({ assetPreviews: { ...data.assetPreviews, [projectId]: { ...data.assetPreviews[projectId], [key]: editorClone(result) } } })
          } catch (error) { assetWork(projectId, { error: controller.signal.aborted ? t('assets.cancelled') : error.message || String(error) }) }
          finally { assetControllers.delete(projectId); assetWork(projectId, { busy: null }) }
        },
        chooseAsset: key => {
          const projectId = data.activeProjectId, scene = data.selected?.scene
          if (!scene || !projectId || data.assetWork[projectId]?.busy) return
          if (data.assetDrafts[projectId]) { assetWork(projectId, { error: t('assets.busyDraft') }); return }
          const entry = data.assetLibraries[projectId]?.assets.find(item => assetKey(item.asset) === key)
          const preview = data.assetPreviews[projectId]?.[key]
          if (!entry || !preview) { assetWork(projectId, { error: t('assets.needPreview') }); return }
          set({ assetDrafts: { ...data.assetDrafts, [projectId]: createAssetDraft(scene, projectId, entry, preview.inspection, data.editorEntityId) } })
          assetWork(projectId, { error: null, message: null })
        },
        updateAsset: (field, value) => {
          const projectId = data.activeProjectId, current = data.assetDrafts[projectId]
          if (!current || data.assetWork[projectId]?.busy) return
          const allowed = ['newEntityId', 'location', 'rotationEuler', 'scale', 'hideEntityId', 'makeSubject', 'entityId', 'target', 'partId', 'slotIndex', 'scope', 'newMaterial', 'channel', 'binding', 'replaceTexture', 'includeTimberPartner', 'uvProjection', 'strength', 'rotation']
          if (!allowed.includes(field)) return
          if (field === 'includeTimberPartner' && (typeof value !== 'boolean' || !pairedAssetEditor(current))) return
          if (field === 'uvProjection' && value && (!data.timberUvPreviewSupported || !current.includeTimberPartner || !pairedAssetEditor(current))) return
          const draft = editorClone(current); draft[field] = editorClone(value)
          if (field === 'includeTimberPartner') {
            draft.replaceTexture = false
            if (!value) draft.uvProjection = null
          }
          if (field === 'scope' && draft.includeTimberPartner && !pairedAssetEditor(draft)) {
            draft.includeTimberPartner = false
            draft.uvProjection = null
            draft.replaceTexture = false
          }
          if (['entityId', 'target'].includes(field)) { draft.partId = ''; draft.slotIndex = '' }
          if (field === 'partId') draft.slotIndex = ''
          if (['entityId', 'target', 'partId', 'slotIndex', 'channel', 'newMaterial'].includes(field)) resetAssetBinding(draft)
          set({ assetDrafts: { ...data.assetDrafts, [projectId]: draft } })
        },
        discardAsset: () => {
          const projectId = data.activeProjectId
          if (!projectId || data.assetWork[projectId]?.busy) return
          const drafts = { ...data.assetDrafts }; delete drafts[projectId]
          set({ assetDrafts: drafts }); assetWork(projectId, { error: null, message: null })
        },
        applyAsset: async () => {
          const projectId = data.activeProjectId, draft = data.assetDrafts[projectId]
          const texture = data.timberUvPreview
          if (!draft || data.assetWork[projectId]?.busy || data.busy.editor || data.busy.patch || data.busy.restore
            || (texture?.kind === 'asset' && texture.busy)
            || data.visualRuns[projectId]?.busy || draft.baseRevision !== data.selected?.scene?.revision) return
          let patch
          try {
            if (draft.uvProjection && !data.timberUvPreviewSupported) throw new Error(t('assets.rebuildUvUnavailable'))
            patch = buildAssetPatch(draft)
          } catch (error) { assetWork(projectId, { error: error.message }); return }
          const inspection = texture?.result && assetTimberUvPreviewIntent(data, draft, patch)?.key === texture.key ? texture.result : null
          const request = inspection ? { patch, expectedSpecHash: inspection.candidateSpecHash, expectedStoreIdentity: inspection.storeIdentity } : { patch }
          const beforePreviews = editorClone(data.previews?.revisions?.find(item => item.revision === draft.baseRevision)?.previews || [])
          assetWork(projectId, { busy: 'saving', error: null, message: null }); setIn('busy', 'editor', true)
          const outcome = await postJson(fetchImpl, projectRoute(projectId, '/patch'), request)
          setIn('busy', 'editor', false); assetWork(projectId, { busy: null })
          if (outcome.ok) {
            const revision = outcome.payload.revision.revision, drafts = { ...data.assetDrafts }; delete drafts[projectId]
            const lastEdit = { before: draft.baseRevision, after: revision }
            set({ assetDrafts: drafts, editorLastEdits: { ...data.editorLastEdits, [projectId]: lastEdit } })
            assetWork(projectId, { message: t('assets.saved', { revision }) })
            if (target() === projectId) set({ view: 'preview', compareMode: 'revisions', compareLeft: draft.baseRevision, compareRight: revision,
              editorComparison: { projectId, ...lastEdit, beforePreviews, afterPreviews: editorClone(outcome.payload.revision.previews || []) } })
            await actions.loadAssets(projectId, revision)
          } else assetWork(projectId, { error: `${outcome.error.code}: ${outcome.error.message}` })
          reload()
        },
        selectRecipe: recipe => {
          if (recipe && data.forms.recipe && recipeChoiceIdentity(recipe) === recipeChoiceIdentity(data.forms.recipe)) return
          const saved = recipe ? data.recipeChoices.find(choice => recipeChoiceIdentity(choice.recipe) === recipeChoiceIdentity(recipe)) : null
          if (saved && !recipeChoiceFits(recipe, saved.parameters)) { set({ creationDraftStorageStatus: 'invalid' }); return }
          set({ creationDraftMissingRecipe: null, disclosures: { ...data.disclosures, [disclosureKey(data, 'new:recipe-gallery')]: false }, forms: { ...data.forms, recipe,
            recipeParameters: recipe ? saved ? copyRecipeParameters(saved.parameters)
              : Object.fromEntries(recipe.parameters.map(parameter => [parameter.id, Array.isArray(parameter.default) ? [...parameter.default] : parameter.default])) : {},
            previewCameraId: saved?.previewCameraId ?? '',
            title: !data.forms.title || data.forms.title === data.forms.recipe?.title ? recipe?.title || '' : data.forms.title,
          } })
        },
        resetRecipe: () => {
          const recipe = data.forms.recipe
          if (recipe) set({ forms: { ...data.forms, previewCameraId: '', recipeParameters: Object.fromEntries(recipe.parameters.map(parameter =>
            [parameter.id, Array.isArray(parameter.default) ? [...parameter.default] : parameter.default])) } })
        },
        setRecipeParameter: (id, value) => setIn('forms', 'recipeParameters', { ...data.forms.recipeParameters, [id]: value }),
        setRecipePreviewCamera: value => {
          if (data.busy.create || !previewCameraValid(data, data.forms.recipe, value)) return
          setIn('forms', 'previewCameraId', value)
        },
        selectLighttableResult: revision => {
          const saved = data.selected?.revisions?.some(entry => entry.revision === revision)
          const available = data.previews?.revisions?.some(entry => entry.revision === revision)
          if (!data.activeProjectId || !saved || !available) return
          set({ view: 'preview', compareMode: 'result', lighttableSelection: {
            projectId: data.activeProjectId, projectsRoot: data.projectsRoot, storeIdentity: data.storeIdentity, anchorRevision: data.currentRevision, revision,
          } })
        },
        returnToCurrentResult: () => set({ view: 'preview', compareMode: 'result', lighttableSelection: null }),
        setCompareMode: (compareMode) => set({ compareMode }),
        pickCompare: (side, revision) => set(side === 'left'
          ? { compareLeft: revision, diff: null, diffError: null }
          : { compareRight: revision, diff: null, diffError: null }),
        /** View a saved version against the current one, without changing the project. */
        compareFrom: (revision) => {
          const pair = revisionComparisonTarget(data, revision)
          if (pair) {
            diffSequence += 1
            set({ compareLeft: pair.left, compareRight: pair.right, compareMode: 'revisions', view: 'preview',
              diff: null, diffError: null, editorComparison: null })
          }
        },

        updateBrief: (field, value, referenceId) => {
          const projectId = data.activeProjectId, current = data.briefDrafts[projectId]
          if (!current || data.briefWork[projectId]?.saving) return
          const draft = editorClone(current)
          if (field === 'goal') draft.goal = value
          else if (field === 'reviewSubjectId') {
            if (value !== null && !draft.entities.some(entity => entity.id === value && entity.visible !== false && entity.kind !== 'empty')) return
            draft.reviewSubjectId = value
          }
          else if (['label', 'notes', 'purposes'].includes(field)) {
            const reference = draft.referenceImages.find(item => item.id === referenceId)
            if (!reference) return
            reference[field] = editorClone(value)
          } else return
          set({ briefDrafts: { ...data.briefDrafts, [projectId]: draft } })
        },
        setReviewSubject: entityId => {
          const projectId = data.activeProjectId, draft = data.briefDrafts[projectId]
          if (!draft || data.briefWork[projectId]?.saving || data.visualRuns[projectId]?.busy
            || !draft.entities.some(entity => entity.id === entityId && entity.visible !== false && entity.kind !== 'empty')) return
          actions.updateBrief('reviewSubjectId', entityId)
          set({ view: 'projects', briefWork: { ...data.briefWork, [projectId]: { ...data.briefWork[projectId], message: t('brief.subjectShortcutHint') } } })
        },
        removeReference: referenceId => {
          const projectId = data.activeProjectId, current = data.briefDrafts[projectId]
          if (!current || data.briefWork[projectId]?.saving || data.briefWork[projectId]?.uploading) return
          set({ briefDrafts: { ...data.briefDrafts, [projectId]: { ...current, referenceImages: current.referenceImages.filter(item => item.id !== referenceId) } } })
        },
        resetBrief: () => {
          const projectId = data.activeProjectId
          if (!data.selected?.scene || data.briefWork[projectId]?.saving || data.briefWork[projectId]?.uploading) return
          set({ briefDrafts: { ...data.briefDrafts, [projectId]: createBriefDraft(data.selected.scene, projectId) },
            briefWork: { ...data.briefWork, [projectId]: {} } })
        },
        uploadReferences: async (files, source) => {
          if (!acceptsFileChoice(source, 'brief-upload')) return
          const projectId = data.activeProjectId, initial = data.briefDrafts[projectId]
          if (!initial || data.briefWork[projectId]?.uploading || data.briefWork[projectId]?.saving) return
          const selected = Array.from(files || [])
          const work = update => set({ briefWork: { ...data.briefWork, [projectId]: { ...data.briefWork[projectId], ...update } } })
          if (!selected.length) return
          if (selected.length + initial.referenceImages.length > 4) { work({ error: t('brief.limit') }); return }
          if (selected.some(file => !['image/png', 'image/jpeg'].includes(file.type) || !Number.isInteger(file.size) || file.size <= 0 || file.size > REFERENCE_MAX_BYTES)) {
            work({ error: t('brief.invalidFile') }); return
          }
          work({ uploading: true, error: null, message: null })
          try {
            for (const file of selected) {
              const response = await fetchImpl(`${projectRoute(projectId, '/reference-images')}?name=${encodeURIComponent(file.name)}`, {
                method: 'POST', headers: { 'content-type': file.type, accept: 'application/json' }, body: file,
              })
              const result = await response.json()
              if (!response.ok || !result.ok) throw new Error(`${result.error?.code || 'UI_UPLOAD_FAILED'}: ${result.error?.message || response.status}`)
              const draft = editorClone(data.briefDrafts[projectId])
              if (draft.referenceImages.some(reference => reference.sha256 === result.asset.sha256)) { work({ error: t('brief.duplicate') }); continue }
              draft.pendingAssets[result.asset.id] = editorClone(result.asset)
              draft.referenceImages.push({ id: `reference-${Date.now().toString(36)}-${++editorSequence}`, assetId: result.asset.id, sha256: result.asset.sha256,
                label: file.name.slice(0, 160), purposes: ['goalFit'] })
              set({ briefDrafts: { ...data.briefDrafts, [projectId]: draft } })
            }
          } catch (error) { work({ error: error.message || String(error) }) }
          finally { work({ uploading: false }) }
        },
        saveBrief: async () => {
          const projectId = data.activeProjectId, draft = data.briefDrafts[projectId]
          if (!draft || data.briefWork[projectId]?.saving || data.briefWork[projectId]?.uploading || data.visualRuns[projectId]?.busy
            || draft.baseRevision !== data.selected?.scene?.revision || !briefDirty(draft)) return
          let patch
          try { patch = buildBriefPatch(draft) } catch (error) { set({ briefWork: { ...data.briefWork, [projectId]: { error: error.message } } }); return }
          set({ briefWork: { ...data.briefWork, [projectId]: { saving: true, error: null } } })
          const outcome = await postJson(fetchImpl, projectRoute(projectId, '/patch'), { patch })
          if (outcome.ok) {
            const drafts = { ...data.briefDrafts }; delete drafts[projectId]
            set({ briefDrafts: drafts, briefWork: { ...data.briefWork, [projectId]: { saving: false, message: t('brief.saved', { revision: outcome.payload.revision.revision }) } } })
          } else set({ briefWork: { ...data.briefWork, [projectId]: { saving: false, error: `${outcome.error.code}: ${outcome.error.message}` } } })
          reload()
        },
        setVisualIterations: value => {
          if (Number.isInteger(value) && value >= 1 && value <= 3) set({ visualIterations: { ...data.visualIterations, [data.activeProjectId]: value } })
        },
        setReviewMode: mode => {
          const choice = reviewSelectionFor(data)
          if (!choice || data.visualRuns[data.activeProjectId]?.busy || !['selected', 'standard'].includes(mode)
            || mode === 'selected' && !data.selectedReviewViewsSupported) return
          set({ reviewSelections: { ...data.reviewSelections, [reviewSelectionKey(data)]: { ...editorClone(choice), mode } } })
        },
        resetReviewSelection: () => {
          if (data.visualRuns[data.activeProjectId]?.busy) return
          const choices = { ...data.reviewSelections }; delete choices[reviewSelectionKey(data)]; set({ reviewSelections: choices })
        },
        updateReviewView: (index, field, value) => {
          const choice = reviewSelectionFor(data)
          if (!choice || choice.baseRevision !== data.selected?.scene?.revision || data.visualRuns[data.activeProjectId]?.busy
            || !['cameraId', 'frame'].includes(field) || !choice.views[index]) return
          const next = editorClone(choice); next.views[index][field] = value
          set({ reviewSelections: { ...data.reviewSelections, [reviewSelectionKey(data)]: next } })
        },
        addReviewView: () => {
          const choice = reviewSelectionFor(data), scene = data.selected?.scene
          if (!choice || choice.baseRevision !== scene?.revision || choice.views.length >= 4 || data.visualRuns[data.activeProjectId]?.busy) return
          const next = editorClone(choice), camera = scene.nodes.cameras.find(camera => !choice.views.some(view => view.cameraId === camera.id)) || scene.nodes.cameras[0]
          next.views.push({ id: `review-${next.views.length + 1}`, cameraId: camera?.id || '', frame: scene.project.frameStart })
          next.views = next.views.map((view, i) => ({ ...view, id: `review-${i + 1}` }))
          set({ reviewSelections: { ...data.reviewSelections, [reviewSelectionKey(data)]: next } })
        },
        removeReviewView: index => {
          const choice = reviewSelectionFor(data)
          if (!choice || choice.views.length <= 1 || !choice.views[index] || data.visualRuns[data.activeProjectId]?.busy) return
          const next = editorClone(choice); next.views.splice(index, 1); next.views = next.views.map((view, i) => ({ ...view, id: `review-${i + 1}` }))
          set({ reviewSelections: { ...data.reviewSelections, [reviewSelectionKey(data)]: next } })
        },
        useCompletedReviewViews: () => {
          const scene = data.selected?.scene, views = completedReviewViews(data)
          if (!scene || !views.length || !data.selectedReviewViewsSupported || data.visualRuns[data.activeProjectId]?.busy) return
          set({ reviewSelections: { ...data.reviewSelections, [reviewSelectionKey(data)]: { mode: 'selected', baseRevision: scene.revision, views } } })
        },
        runVisual: async mode => {
          const projectId = data.activeProjectId, revision = data.selected?.scene?.revision
          if (!projectId || !revision || !data.briefDrafts[projectId] || !['review', 'autofix'].includes(mode) || data.visualRuns[projectId]?.busy
            || data.briefWork[projectId]?.saving || data.briefWork[projectId]?.uploading || projectHasUnsavedDrafts(data)
            || data.busy.editor || data.busy.patch || data.busy.restore) return
          const choice = reviewSelectionFor(data), selected = choice?.mode === 'selected'
          if (selected && (mode !== 'review' || !reviewSelectionValid(data, choice))) return
          const views = selected ? editorClone(choice.views) : null, expectedDigest = data.selected.scene.digest
          set({ visualRuns: { ...data.visualRuns, [projectId]: { busy: true, mode, revision } } })
          const outcome = await postJson(fetchImpl, projectRoute(projectId, `/${mode}`), { revision,
            ...(selected ? { views, expectedStoreIdentity: data.storeIdentity, expectedDigest } : {}),
            ...(mode === 'autofix' ? { maxIterations: data.visualIterations[projectId] || 1 } : {}) })
          const scope = outcome.payload?.review?.inputScope
          const sourceMismatch = selected && outcome.ok && (scope?.mode !== 'selected-views' || scope.sourceRevision !== revision || scope.sourceDigest !== expectedDigest
            || JSON.stringify(scope.views?.map(({ id, cameraId, frame }) => ({ id, cameraId, frame }))) !== JSON.stringify(views))
          const reviewerError = sourceMismatch ? t('reviewView.mismatch') : outcome.payload?.review?.reviewerError || outcome.payload?.review?.referenceInputError?.message
          const result = outcome.ok ? outcome.payload : null
          set({ visualRuns: { ...data.visualRuns, [projectId]: { busy: false, mode, revision, result,
            error: !outcome.ok ? `${outcome.error.code}: ${outcome.error.message}` : reviewerError || null } } })
          if (target() === projectId) set({ view: 'qa' })
          reload()
        },

        selectPhotography: (kind, id) => {
          const current = photographyDraftFor(data)
          if (!current || photographyBusy(data.photographyWork[current.projectId]) || !['camera', 'light'].includes(kind) || !current[`${kind}s`].some(item => item.id === id)) return
          set({ disclosures: { ...data.disclosures, [disclosureKey(data, 'photography')]: true },
            photographyDrafts: { ...data.photographyDrafts, [current.projectId]: { ...current, [`${kind}Id`]: id } } })
        },
        resetPhotography: () => {
          const projectId = data.activeProjectId, scene = data.selected?.scene
          if (!scene || photographyBusy(data.photographyWork[projectId])) return
          set({ photographyDrafts: { ...data.photographyDrafts, [projectId]: createPhotographyDraft(scene, projectId, photographyDraftFor(data), data.projectsRoot) },
            photographyReuse: { ...data.photographyReuse, ...(data.photographyReuse[projectId] ? { [projectId]: { ...data.photographyReuse[projectId], applied: false, unchanged: false, replaceDraft: false } } : {}) } })
        },
        setPhotographySource: (field, value) => {
          const projectId = data.activeProjectId, selection = data.photographyReuse[projectId] || {}
          if (!data.cameraTargetResetSupported || !photographyDraftFor(data) || photographyBusy(data.photographyWork[projectId])) return
          let changes, load = false, revision
          if (field === 'project') {
            if (value && !data.projects.some(item => item.projectId === value && !item.creationPending)) return
            changes = { sourceProjectId: value, source: null, revisions: [], revision: '', cameraId: '', targetEntityId: '', replaceDraft: false }; load = Boolean(value)
          } else if (field === 'revision' && selection.revisions?.some(item => item.revision === value)) {
            changes = {}; load = true; revision = value
          } else if (field === 'camera' && selection.source?.nodes.cameras.some(item => item.id === value)) changes = { cameraId: value, targetEntityId: '', applied: false, unchanged: false }
          else if (field === 'target' && (!value || photographyDraftFor(data).entities.some(item => item.id === value))) changes = { targetEntityId: value, applied: false, unchanged: false }
          else if (field === 'replace' && typeof value === 'boolean') changes = { replaceDraft: value }
          else if (field === 'mode' && ['absolute', 'bounds'].includes(value) && (value !== 'bounds' || data.photographyBoundaryReuseSupported)) changes = { mode: value, applied: false, unchanged: false }
          else if (field === 'sourceFrame') changes = { sourceFrame: value, applied: false, unchanged: false }
          else if (['sourceEntityIds', 'destinationEntityIds'].includes(field) && Array.isArray(value) && value.length <= 128 && new Set(value).size === value.length) {
            const scene = field === 'sourceEntityIds' ? selection.source : data.selected?.scene
            if (value.every(id => photographyProductEntities(scene).some(e => e.id === id))) changes = { [field]: [...value].sort(), applied: false, unchanged: false }
          }
          if (!changes) return
          photographySourceControllers.get(projectId)?.abort(); photographySourceControllers.delete(projectId)
          set({ photographyReuse: { ...data.photographyReuse, [projectId]: { ...selection, planning: false, loading: false, error: null, ...changes } } })
          if (load) return loadPhotographySource(revision)
        },
        reloadPhotographySource: () => loadPhotographySource(data.photographyReuse[data.activeProjectId]?.revision),
        cancelPhotographyReuse: () => {
          const projectId = data.activeProjectId
          photographySourceControllers.get(projectId)?.abort(); photographySourceControllers.delete(projectId)
          set({ photographyReuse: { ...data.photographyReuse, [projectId]: { ...data.photographyReuse[projectId], planning: false } } })
        },
        reusePhotography: async () => {
          const projectId = data.activeProjectId, selection = data.photographyReuse[projectId], draft = photographyDraftFor(data)
          if (!data.cameraTargetResetSupported || !draft || !selection?.source || selection.loading || selection.planning || photographyBusy(data.photographyWork[projectId])
            || selection.projectsRoot !== data.projectsRoot || draft.projectsRoot !== data.projectsRoot
            || selection.baseRevision !== draft.baseRevision || draft.baseRevision !== data.selected?.scene?.revision
            || (photographyDirty(draft) && !selection.replaceDraft)) return
          let controller
          try {
            let next
            if (selection.mode === 'bounds') {
              const request = photographyBoundaryRequest(data, selection, draft)
              if (!request) throw new Error(t('photo.boundsInvalid'))
              const signature = creationSignature(draft), root = data.projectsRoot
              controller = new AbortController(); photographySourceControllers.set(projectId, controller)
              set({ photographyReuse: { ...data.photographyReuse, [projectId]: { ...selection, planning: true, error: null } } })
              const outcome = await postJson(fetchImpl, projectRoute(projectId, '/photography-reuse'), request, controller.signal)
              if (!running || controller.signal.aborted || photographySourceControllers.get(projectId) !== controller) return
              const current = data.photographyReuse[projectId], currentDraft = photographyDraftFor(data)
              if (data.activeProjectId !== projectId || data.projectsRoot !== root
                || creationSignature(currentDraft) !== signature
                || creationSignature(photographyBoundaryRequest(data, current, currentDraft)) !== creationSignature(request)) {
                if (data.activeProjectId === projectId && data.projectsRoot === root) throw new Error(t('photo.boundsChanged'))
                return
              }
              if (!outcome.ok) throw new Error(`${outcome.error.code}: ${outcome.error.message}`)
              next = applyBoundaryPhotography(draft, selection.source, outcome.payload.plan, request)
            } else next = reusePhotography(draft, selection.source, selection.cameraId, selection.targetEntityId)
            set({ photographyDrafts: { ...data.photographyDrafts, [projectId]: next }, photographyReuse: {
              ...data.photographyReuse, [projectId]: { ...data.photographyReuse[projectId], replaceDraft: false, error: null, planning: false, applied: photographyDirty(next), unchanged: !photographyDirty(next) },
            } })
          } catch (error) {
            if (!controller || !controller.signal.aborted) set({ photographyReuse: { ...data.photographyReuse, [projectId]: { ...data.photographyReuse[projectId], applied: false, planning: false, error: error.message || String(error) } } })
          } finally {
            if (controller && photographySourceControllers.get(projectId) === controller) {
              photographySourceControllers.delete(projectId)
              if (running) set({ photographyReuse: { ...data.photographyReuse, [projectId]: { ...data.photographyReuse[projectId], planning: false } } })
            }
          }
        },
        updatePhotography: (kind, path, value) => {
          const current = photographyDraftFor(data)
          if (!current || photographyBusy(data.photographyWork[current.projectId]) || current.baseRevision !== data.selected?.scene?.revision) return
          const draft = editorClone(current)
          if (kind === 'inspection' && ['frame', 'samples'].includes(path)) draft[path] = value
          else {
            if (!['camera', 'light'].includes(kind) || !Array.isArray(path)) return
            const item = draft[`${kind}s`].find(item => item.id === draft[`${kind}Id`])
            if (!item) return
            if (path[0] === 'transform' && path.length === 3 && ['location', 'rotationEuler'].includes(path[1]) && [0, 1, 2].includes(path[2])) {
              if (editorTrackLocked(draft, kind, item.id, `${path[1]}.${EDITOR_AXES[path[2]]}`) || kind === 'camera' && path[1] === 'rotationEuler' && photographyAim(item) !== 'free') return
              item.transform ||= {}; item.transform[path[1]] ||= [0, 0, 0]; item.transform[path[1]][path[2]] = value
            } else if (kind === 'camera' && path.length === 1 && path[0] === 'aim') {
              if (!['free', 'entity', 'point'].includes(value) || photographyAimLocked(draft, item)) return
              const original = draft.original.cameras.find(camera => camera.id === item.id)
              if (value === 'free' && photographyAim(original) !== 'free' && !data.cameraTargetResetSupported) return
              delete item.targetEntityId; delete item.targetPoint
              if (value === 'entity') item.targetEntityId = draft.entities.find(entity => entity.id === data.editorEntityId)?.id || data.selected?.scene?.project?.reviewSubjectId || draft.entities[0]?.id || ''
              if (value === 'point') item.targetPoint = [0, 0, 0]
              if (value !== 'free' && !editorEqual(item.transform?.rotationEuler, original?.transform?.rotationEuler)) {
                if (original?.transform?.rotationEuler) item.transform.rotationEuler = editorClone(original.transform.rotationEuler)
                else delete item.transform.rotationEuler
              }
            } else if (kind === 'camera' && path.length === 1 && ['lens', 'targetEntityId'].includes(path[0])) {
              if (path[0] === 'targetEntityId' && (photographyAim(item) !== 'entity' || photographyAimLocked(draft, item))) return
              item[path[0]] = value
            } else if (kind === 'camera' && path[0] === 'targetPoint' && path.length === 2 && [0, 1, 2].includes(path[1]) && photographyAim(item) === 'point' && !photographyAimLocked(draft, item)) item.targetPoint[path[1]] = value
            else if (kind === 'light' && path.length === 1 && ['energy', 'size'].includes(path[0]) && !(item.type === 'sun' && path[0] === 'size')) item[path[0]] = value
            else if (kind === 'light' && path[0] === 'color' && path.length === 2 && [0, 1, 2].includes(path[1])) { item.color ||= [1, 1, 1]; item.color[path[1]] = value }
            else return
          }
          set({ photographyDrafts: { ...data.photographyDrafts, [current.projectId]: draft },
            photographyReuse: { ...data.photographyReuse, ...(data.photographyReuse[current.projectId] ? { [current.projectId]: { ...data.photographyReuse[current.projectId], unchanged: false } } : {}) } })
        },
        addPhotographyLight: () => {
          const current = photographyDraftFor(data)
          if (!current || photographyBusy(data.photographyWork[current.projectId]) || current.baseRevision !== data.selected?.scene?.revision) return
          const draft = editorClone(current)
          let id
          do { id = `ui-fill-${Date.now().toString(36)}-${++editorSequence}` } while (draft.lights.some(light => light.id === id))
          draft.lights.push({ id, type: 'area', energy: 100, color: [1, 1, 1], size: 1, transform: { location: [1, -1, 2], rotationEuler: [0, 0, 0] } })
          draft.lightId = id
          set({ photographyDrafts: { ...data.photographyDrafts, [current.projectId]: draft } })
        },
        savePhotography: async () => {
          const draft = photographyDraftFor(data), projectId = draft?.projectId, work = data.photographyWork[projectId]
          if (!draft || work?.saving || work?.previewing || work?.restoring || data.busy.editor || data.busy.patch || data.busy.restore
            || draft.baseRevision !== data.selected?.scene?.revision || !photographyDirty(draft)) return
          let patch
          try { patch = buildPhotographyPatch(draft) } catch (error) { photographyWork(projectId, { error: error.message }); return }
          if (!patch.operations.length) return
          photographyWork(projectId, { saving: true, error: null }); setIn('busy', 'editor', true)
          const outcome = await postJson(fetchImpl, projectRoute(projectId, '/patch'), { patch })
          setIn('busy', 'editor', false)
          if (outcome.ok) {
            const saved = outcome.payload.revision, drafts = { ...data.photographyDrafts, [projectId]: { ...editorClone(draft), baseRevision: outcome.payload.revision.revision, original: editorClone({ cameras: draft.cameras, lights: draft.lights }) } }
            set({ photographyDrafts: drafts,
              photographyReuse: { ...data.photographyReuse, ...(data.photographyReuse[projectId] ? { [projectId]: { ...data.photographyReuse[projectId], baseRevision: saved.revision, applied: false, unchanged: false, replaceDraft: false } } : {}) },
              photographyEdits: { ...data.photographyEdits, [projectId]: {
              before: draft.baseRevision, after: saved.revision, digest: saved.digest, cameraId: draft.cameraId, frame: draft.frame, samples: draft.samples,
              changes: [...new Set(patch.operations.map(operation => operation.op.split('.')[0]))] } } })
            photographyWork(projectId, { saving: false, error: null, artifact: null })
            reload()
            await previewPhotography(projectId)
          } else {
            photographyWork(projectId, { saving: false, error: `${outcome.error.code}: ${outcome.error.message}` }); reload()
          }
        },
        retryPhotography: () => previewPhotography(data.activeProjectId),
        cancelPhotography: () => photographyControllers.get(data.activeProjectId)?.abort(),
        restorePhotography: async () => {
          const projectId = data.activeProjectId, edit = data.photographyEdits[projectId], work = data.photographyWork[projectId]
          if (!edit || work?.saving || work?.previewing || work?.restoring || data.busy.editor || data.busy.patch || data.busy.restore || data.currentRevision !== edit.after) return
          photographyWork(projectId, { restoring: true, error: null }); setIn('busy', 'restore', true)
          const outcome = await postJson(fetchImpl, projectRoute(projectId, '/restore'), { revision: edit.before, expectedCurrentRevision: edit.after })
          setIn('busy', 'restore', false)
          if (outcome.ok) {
            const edits = { ...data.photographyEdits }; delete edits[projectId]
            // Unsaved drafts are retained. The next state read marks their base revision as stale.
            set({ photographyEdits: edits }); photographyWork(projectId, { restoring: false, artifact: null, error: null })
          } else photographyWork(projectId, { restoring: false, error: t('photo.restoreFailed', { message: `${outcome.error.code}: ${outcome.error.message}` }) })
          reload()
        },

        selectEditorEntity: entityId => {
          const scene = data.selected?.scene, projectId = data.activeProjectId
          if (!scene || !projectId) return
          const key = editorKey(projectId, entityId)
          const draft = data.editorDrafts[key] || createEditorDraft(scene, projectId, entityId)
          if (draft) set({ editorEntityId: entityId, editorDrafts: { ...data.editorDrafts, [key]: draft } })
        },
        setGeometryFrame: value => {
          const draft = editorDraftFor(data)
          if (!draft) return
          const key = editorKey(draft.projectId, draft.entityId), previous = data.geometryMeasurements[key]
          if (previous?.busy) return
          set({ geometryMeasurements: { ...data.geometryMeasurements, [key]: { ...previous, frame: value } } })
        },
        cancelGeometry: () => {
          const draft = editorDraftFor(data)
          if (draft) geometryControllers.get(editorKey(draft.projectId, draft.entityId))?.abort()
        },
        measureGeometry: async () => {
          const draft = editorDraftFor(data), scene = data.selected?.scene
          if (!draft || !scene || draft.baseRevision !== scene.revision || data.busy.editor) return
          const key = editorKey(draft.projectId, draft.entityId), previous = data.geometryMeasurements[key]
          const frame = previous && Object.hasOwn(previous, 'frame') ? previous.frame : scene.project.frameStart
          if (previous?.busy || !Number.isSafeInteger(frame) || frame < scene.project.frameStart || frame > scene.project.frameEnd) return
          const projectId = draft.projectId, entityId = draft.entityId, revision = scene.revision, digest = scene.digest, projectsRoot = data.projectsRoot
          const controller = new AbortController(); geometryControllers.set(key, controller)
          const update = changes => set({ geometryMeasurements: { ...data.geometryMeasurements,
            [key]: { ...data.geometryMeasurements[key], ...changes } } })
          update({ frame, projectsRoot, busy: true, error: null, receipt: null })
          try {
            const result = await readRoute((url, options) => fetchImpl(url, { ...options, signal: controller.signal }),
              `${projectRoute(projectId, '/scene')}?revision=${encodeURIComponent(revision)}&geometryEntityId=${encodeURIComponent(entityId)}&geometryFrame=${frame}`, 'project.scene')
            if (controller.signal.aborted) throw Error(t('geometry.cancelled'))
            if (data.projectsRoot !== projectsRoot) throw Error(t('geometry.stale'))
            if (result.status !== 'ok') throw Error(`${result.error?.code || 'UI_READ_FAILED'}: ${result.error?.message || t('geometry.invalid')}`)
            const receipt = result.payload.geometryInspection, object = receipt?.objects?.[0]
            if (result.payload.revision !== revision || result.payload.digest !== digest || receipt?.schemaVersion !== 'deepblend.scene-geometry/v1' ||
                receipt.projectId !== projectId || receipt.sourceRevision !== revision || receipt.sourceDigest !== digest || receipt.frame !== frame ||
                receipt.sourceUnchanged !== true || !/^[a-f0-9]{64}$/.test(receipt.sourceCheckpointSha256 || '') ||
                receipt.objects?.length !== 1 || object?.entityId !== entityId ||
                (object.available !== true && object.available !== false) ||
                (object.available === true && (!Array.isArray(object.worldAxisExtentMm) || object.worldAxisExtentMm.length !== 3 || !object.worldAxisExtentMm.every(x => Number.isFinite(x) && x >= 0)))) {
              throw Error(t('geometry.invalid'))
            }
            update({ receipt })
          } catch (error) { update({ error: controller.signal.aborted ? t('geometry.cancelled') : error.message || String(error) }) }
          finally { geometryControllers.delete(key); update({ busy: false }) }
        },
        resetEditor: () => {
          const current = editorDraftFor(data), scene = data.selected?.scene
          if (!current || !scene || data.busy.editor) return
          const draft = createEditorDraft(scene, current.projectId, current.entityId)
          set({ editorDrafts: { ...data.editorDrafts, [editorKey(current.projectId, current.entityId)]: draft }, notices: { ...data.notices, scene: null } })
        },
        setEditorHalfLap: (partner, role) => {
          const current = editorDraftFor(data)
          if (!current || data.busy.editor || current.baseRevision !== data.selected?.scene?.revision) return
          if (partner && !editorHalfLapPartners(current).some(entity => entity.id === partner)) return
          const { entityId } = current
          const halfLap = !partner ? null : role === 'upper'
            ? { lowerEntityId: partner, upperEntityId: entityId }
            : { lowerEntityId: entityId, upperEntityId: partner }
          if (halfLap && Object.hasOwn(current.halfLap || {}, 'edgeWidth')) halfLap.edgeWidth = current.halfLap.edgeWidth
          set({ editorDrafts: { ...data.editorDrafts, [editorKey(current.projectId, entityId)]: { ...current, halfLap } } })
        },
        setEditorHalfLapWidth: width => {
          const current = editorDraftFor(data)
          if (!current?.halfLap || data.busy.editor || current.baseRevision !== data.selected?.scene?.revision) return
          const halfLap = { ...current.halfLap }
          if (width === 0) delete halfLap.edgeWidth
          else halfLap.edgeWidth = width
          set({ editorDrafts: { ...data.editorDrafts, [editorKey(current.projectId, current.entityId)]: { ...current, halfLap } } })
        },
        cancelHalfLapPreview: () => {
          halfLapPreviewController?.abort()
          halfLapPreviewController = undefined
          set({ halfLapPreview: null })
        },
        previewHalfLap: async () => {
          const intent = halfLapPreviewIntent(data)
          if (!intent || data.busy.editor || halfLapPreviewController || timberUvPreviewController) return
          const controller = new AbortController()
          halfLapPreviewController = controller
          const { key, patch, expectedDigest, expectedStoreIdentity } = intent
          const active = () => running && halfLapPreviewController === controller && !controller.signal.aborted
          set({ halfLapPreview: { key, busy: true } })
          try {
            const response = await fetchImpl(projectRoute(patch.projectId, '/half-lap-preview'), {
              method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, signal: controller.signal,
              body: JSON.stringify({ patch, expectedDigest, expectedStoreIdentity }),
            })
            const payload = await response.json()
            if (!active()) return
            if (!response.ok || !payload.ok) throw new Error(payload.error?.message || response.status)
            if (!verifiedHalfLapPreview(payload.preview, intent)) throw new Error(t('inspection.mismatch'))
            set({ halfLapPreview: { key, result: payload.preview } })
          } catch (error) {
            if (active()) set({ halfLapPreview: { key, error: error.message || String(error) } })
          } finally {
            if (halfLapPreviewController === controller) halfLapPreviewController = undefined
          }
        },
        cancelTimberUvPreview: () => {
          timberUvPreviewController?.abort()
          timberUvPreviewController = undefined
          set({ timberUvPreview: null })
        },
        previewTimberUv: () => renderTimberUvPreview(timberUvPreviewIntent(data)),
        previewAssetTimberUv: () => !data.assetWork[data.activeProjectId]?.busy && renderTimberUvPreview(assetTimberUvPreviewIntent(data)),
        updateEditor: (section, path, value) => {
          const current = editorDraftFor(data)
          if (!current || data.busy.editor || !['transform', 'generator', 'modifiers', 'material', 'uvProjection'].includes(section)) return
          if (section === 'uvProjection' && (current.entity.kind !== 'generator' || current.entity.generator?.shape !== 'mesh')) return
          if (!Array.isArray(path) || path.some(key => ['__proto__', 'constructor', 'prototype'].includes(String(key)))) return
          if (section === 'generator' && path[0] === 'bevel' && path.length === 1 && value === undefined && current.entity.generator?.shape === 'rounded_box') return
          if (section === 'transform' && editorTrackLocked(current, 'entity', current.entityId, `${path[0]}.${EDITOR_AXES[path[1]]}`)) return
          if (section === 'material' && path[0] === 'definition' && path[1] === 'parameters' && editorMaterialLocked(current, path[2])) return
          if (section === 'material' && path[0] === 'definition' && path[1] === 'texture' && editorTextureLocked(current)) return
          const draft = editorClone(current)
          if (section === 'material' && path.length === 1 && path[0] === 'id') editorSelectMaterial(draft, value)
          else {
            const parent = ['material', 'uvProjection'].includes(section) ? draft : draft.entity
            if (path.length === 0) parent[section] = editorClone(value)
            else {
              let object = parent[section]
              for (const key of path.slice(0, -1)) { object[key] ??= {}; object = object[key] }
              if (value === undefined) delete object[path[path.length - 1]]
              else object[path[path.length - 1]] = editorClone(value)
            }
            if (section === 'material' && ['target', 'partId', 'slotIndex'].includes(path[0])) {
              if (path[0] === 'partId') draft.material.slotIndex = ''
              editorSelectMaterial(draft, editorEffectiveMaterialId(draft))
            }
          }
          set({ editorDrafts: { ...data.editorDrafts, [editorKey(draft.projectId, draft.entityId)]: draft } })
        },
        editEditorList: (kind, index, action, type) => {
          const current = editorDraftFor(data)
          if (!current || data.busy.editor) return
          const draft = editorClone(current)
          const list = kind === 'modifiers' ? draft.entity.modifiers : draft.entity.generator?.[kind]
          if (!Array.isArray(list)) return
          if (action === 'add') {
            if (list.length >= (kind === 'modifiers' ? 8 : 128)) return
            if (kind === 'modifiers') {
              const defaults = { bevel: { type, width: 0.001, segments: 3, angle: 30 }, solidify: { type, thickness: 0.002, offset: -1 },
                subdivision: { type, levels: 2, scheme: 'catmull-clark', boundaryMode: 'all' },
                surface_scatter: { type, targetEntityIds: [], count: 16, anchorVertexIndices: [], seed: 0, embedDepthMm: 5, scaleRange: [1, 1], upwardBias: 0 },
                array: { type, count: 2, offset: [0.02, 0, 0] }, mirror: { type, axis: 'x', merge: true },
                boolean: { type, operation: 'difference', targetEntityId: draft.entities.find(item => item.id !== draft.entityId && item.kind !== 'empty')?.id || '' } }
              if (!defaults[type]) return
              list.push(defaults[type])
            } else {
              const point = [...(list.at(-1) || (kind === 'profile' ? [0.01, 0] : [0, 0, 0]))]
              point[point.length - 1] += 0.001
              list.push(point)
            }
          } else if (action === 'remove') list.splice(index, 1)
          else {
            const next = index + (action === 'up' ? -1 : 1)
            if (next < 0 || next >= list.length) return
            ;[list[index], list[next]] = [list[next], list[index]]
          }
          set({ editorDrafts: { ...data.editorDrafts, [editorKey(draft.projectId, draft.entityId)]: draft } })
        },
        applyEditor: async () => {
          const draft = editorDraftFor(data)
          if (!draft || data.busy.editor || draft.baseRevision !== data.selected?.scene?.revision) return
          let patch
          try { patch = buildEditorPatch(draft) } catch (error) {
            setIn('notices', 'scene', { ok: false, message: error.message }); return
          }
          if (!patch.operations.length || data.halfLapPreview?.busy || data.timberUvPreview?.busy) return
          const slot = data.halfLapPreview, texture = data.timberUvPreview
          const inspection = texture?.result && timberUvPreviewIntent(data, draft, patch)?.key === texture.key
            ? texture.result : slot?.result && halfLapPreviewIntent(data, draft, patch)?.key === slot.key ? slot.result : null
          const request = inspection ? { patch, expectedSpecHash: inspection.candidateSpecHash, expectedStoreIdentity: inspection.storeIdentity } : { patch }
          const beforePreviews = editorClone(data.previews?.revisions?.find(item => item.revision === draft.baseRevision)?.previews || [])
          setIn('busy', 'editor', true)
          const outcome = await postJson(fetchImpl, projectRoute(draft.projectId, '/patch'), request)
          setIn('busy', 'editor', false)
          if (outcome.ok) {
            const revision = outcome.payload.revision.revision
            const drafts = { ...data.editorDrafts }; delete drafts[editorKey(draft.projectId, draft.entityId)]
            const lastEdit = { before: draft.baseRevision, after: revision }
            set({ editorDrafts: drafts, editorLastEdits: { ...data.editorLastEdits, [draft.projectId]: lastEdit } })
            if (target() === draft.projectId) set({ view: 'preview', compareMode: 'revisions', compareLeft: draft.baseRevision, compareRight: revision,
              editorComparison: { projectId: draft.projectId, ...lastEdit, beforePreviews,
                afterPreviews: editorClone(outcome.payload.revision.previews || []) },
              notices: { ...data.notices, scene: { ok: true, message: t('scene.committed', { revision, digest: shortDigest(outcome.payload.revision.digest) }) } } })
            reload()
          } else if (target() === draft.projectId) {
            setIn('notices', 'scene', { ok: false, message: `${outcome.error.code}: ${outcome.error.message}` })
            if (outcome.error.code === 'REVISION_CONFLICT') reload()
          }
        },
        restoreEditor: async () => {
          const projectId = data.activeProjectId, lastEdit = data.editorLastEdits[projectId]
          if (!lastEdit || data.busy.restore || data.currentRevision !== lastEdit.after) return
          setIn('busy', 'restore', true)
          const outcome = await postJson(fetchImpl, projectRoute(projectId, '/restore'), { revision: lastEdit.before, expectedCurrentRevision: lastEdit.after })
          setIn('busy', 'restore', false)
          if (outcome.ok) {
            const edits = { ...data.editorLastEdits }; delete edits[projectId]
            const drafts = Object.fromEntries(Object.entries(data.editorDrafts).filter(([, item]) => item?.projectId !== projectId))
            set({ editorDrafts: drafts, editorLastEdits: edits, ...(target() === projectId ? { editorEntityId: null, editorComparison: null } : {}) })
          }
          if (target() === projectId) setIn('notices', 'scene', outcome.ok
            ? { ok: true, message: t('revisions.restored', { from: lastEdit.after, to: lastEdit.before }) }
            : { ok: false, message: `${outcome.error.code}: ${outcome.error.message}` })
          reload()
        },

        diff: async (from, to) => {
          const projectId = data.activeProjectId, pair = previewRevisionPair(data)
          if (!running || !projectId || data.view !== 'preview' || data.compareMode !== 'revisions' || pair.left !== from || pair.right !== to) return
          const sequence = ++diffSequence
          const stamp = JSON.stringify([data.projectsRoot, projectId, data.currentRevision, from, to])
          const current = () => {
            const selected = previewRevisionPair(data)
            return running && sequence === diffSequence && data.view === 'preview' && data.compareMode === 'revisions'
              && selected.left === from && selected.right === to
              && JSON.stringify([data.projectsRoot, data.activeProjectId, data.currentRevision, from, to]) === stamp
          }
          set({ diff: null, diffError: null })
          try {
            const response = await fetchImpl(`${projectRoute(projectId, '/diff')}?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`, { headers: { accept: 'application/json' } })
            const parsed = await response.json()
            if (!current()) return
            if (response.ok && parsed?.ok) {
              if (parsed.projectId !== undefined && parsed.projectId !== projectId
                || parsed.diff?.projectId !== undefined && parsed.diff.projectId !== projectId
                || parsed.diff?.fromRevision !== from || parsed.diff?.toRevision !== to
                || parsed.fromRevision !== undefined && parsed.fromRevision !== from
                || parsed.toRevision !== undefined && parsed.toRevision !== to) {
                set({ diff: null, diffError: { code: 'UI_DIFF_MISMATCH', message: t('preview.diffFailed') } })
              } else set({ diff: parsed.diff })
            } else set({ diff: null, diffError: parsed?.error || { code: `HTTP_${response.status}`, message: t('preview.diffFailed') } })
          } catch (error) {
            if (current()) set({ diff: null, diffError: { code: 'UI_FETCH_FAILED', message: String((error && error.message) || error) } })
          }
        },

        downloadImage: async ({ projectId, artifactBase, artifact }) => {
          if (fileChoicesStopped || !projectId || typeof artifactBase !== 'string' || !artifactBase || !imageDownloadValid(artifact)) return
          const source = editorClone(artifact), key = imageDownloadKey(projectId, source)
          if (imageDownloadControllers.has(key)) return
          const controller = new AbortController(); imageDownloadControllers.set(key, controller)
          const work = changes => set({ imageDownloads: { ...data.imageDownloads, [key]: { ...data.imageDownloads[key], ...changes } } })
          work({ busy: true, status: 'preparing', messageKey: null, filename: null })
          const deadline = setTimeout(() => controller.abort('timeout'), imageDownloadTimeoutMs)
          try {
            const response = await fetchImpl(artifactUrl(artifactBase, source), { headers: { accept: 'image/png' }, cache: 'no-store', signal: controller.signal })
            const bytes = await verifiedPngBytes(response, source, controller.signal)
            if (controller.signal.aborted) throw Object.assign(new Error('cancelled'), { name: 'AbortError' })
            const filename = imageDownloadName(projectId, source)
            clearTimeout(deadline)
            await saveImage(bytes, filename)
            work({ status: 'ready', filename, messageKey: 'download.ready' })
          } catch (error) {
            work({ status: controller.signal.aborted ? 'cancelled' : 'error', messageKey: controller.signal.aborted
              ? controller.signal.reason === 'timeout' ? 'download.timeout' : 'download.cancelled'
              : error.messageKey || 'download.failed' })
          } finally { clearTimeout(deadline); imageDownloadControllers.delete(key); work({ busy: false }) }
        },
        cancelImageDownload: key => imageDownloadControllers.get(key)?.abort('cancelled'),

        createProject: async () => {
          if (data.busy.create) return
          if (data.creationDraftMissingRecipe) return
          if (!recipeSelectionCurrent(data) || !recipeValuesValid(data.forms.recipe, data.forms.recipeParameters)
            || !previewCameraValid(data, data.forms.recipe, data.forms.previewCameraId)) return
          const body = creationBody()
          const signature = creationSignature(body)
          if (!creationAttempt || creationAttempt.signature !== signature) creationAttempt = { body, signature, key: newCreationKey() }
          return submitCreation(creationAttempt)
        },
        retryCreation: () => data.busy.create || !creationAttempt ? undefined : submitCreation(creationAttempt),
        restoreCreationDraft: id => {
          if (data.busy.create || !creationDraftRoot) return
          const reading = readCreationDrafts(draftStorage, creationDraftRoot), source = reading.entries.find(entry => entry.id === id)
          if (!source?.draft) { set({ creationDraftStorageStatus: 'invalid' }); return }
          const saved = source.draft, ref = saved.forms.recipe
          if ((saved.recipeChoices || []).some(choice => {
            const available = data.recipeCatalog.recipes.find(recipe => recipeChoiceIdentity(recipe) === recipeChoiceIdentity(choice.recipe))
            return available && !recipeChoiceFits(available, choice.parameters)
          })) { set({ creationDraftStorageStatus: 'invalid' }); return }
          const recipe = ref ? data.recipeCatalog.recipes.find(recipe => recipe.id === ref.id && recipe.version === ref.version && recipe.digest === ref.digest) : null
          creationDraftId = newCreationKey(); restoredCreationSource = { id, raw: source.raw }; persistedCreationSignature = null
          creationAttempt = saved.attempt ? editorClone(saved.attempt) : null
          set({ view: 'projects', projectTask: 'new', recipeChoices: editorClone(saved.recipeChoices || []),
            forms: { ...data.forms, ...editorClone(saved.forms), recipe: recipe || null, previewCameraId: saved.forms.previewCameraId ?? '' },
            creationDraftMissingRecipe: ref && !recipe ? ref : null,
            creationWork: creationAttempt ? { status: 'error', title: creationAttempt.body.title, code: 'UI_FETCH_FAILED' } : null,
            notices: { ...data.notices, projects: { kind: 'creation', ok: true, message: t('projects.draftRestored') } } })
          // A closed page's unchanged record can be consumed after the copy
          // persisted. Live pages retain their independent saved record.
          if (saved.ownerActive === false && data.creationDraftStorageStatus === 'saved') {
            try {
              const sourceKey = creationDraftPrefix(creationDraftRoot) + id
              if (draftStorage.getItem(sourceKey) === source.raw) draftStorage.removeItem(sourceKey)
              refreshCreationDrafts(); notify()
            } catch { set({ creationDraftStorageStatus: 'unavailable' }) }
          }
        },
        deleteCreationDraft: id => {
          if (!creationDraftRoot || id === creationDraftId) return
          const entry = readCreationDrafts(draftStorage, creationDraftRoot).entries.find(entry => entry.id === id)
          if (!entry) return
          try { draftStorage.removeItem(creationDraftPrefix(creationDraftRoot) + id); refreshCreationDrafts(); notify() }
          catch { set({ creationDraftStorageStatus: 'unavailable' }) }
        },
        clearCreationDraft: () => {
          if (data.busy.create) return
          creationAttempt = null; restoredCreationSource = null; persistedCreationSignature = null
          set({ recipeChoices: [], forms: { ...data.forms, title: '', goal: '', recipe: null, recipeParameters: {}, previewCameraId: '' }, creationWork: null,
            creationDraftMissingRecipe: null, notices: { ...data.notices, projects: null } })
        },

        applyPatch: async () => {
          const projectId = data.activeProjectId
          if (!projectId || data.busy.patch) return
          const text = data.forms.patch
          let patch
          try {
            patch = JSON.parse(text)
          } catch (error) {
            setIn('notices', 'scene', { ok: false, message: t('scene.patchInvalidJson', { message: error.message }) })
            return
          }
          setIn('busy', 'patch', true)
          const outcome = await postJson(fetchImpl, projectRoute(projectId, '/patch'), { patch })
          setIn('busy', 'patch', false)
          if (outcome.ok) {
            set({ patchDrafts: { ...data.patchDrafts, [projectId]: null } })
            if (data.activeProjectId === projectId) {
              setIn('notices', 'scene', { ok: true, message: t('scene.committed', { revision: outcome.payload.revision.revision, digest: shortDigest(outcome.payload.revision.digest) }) })
              setIn('forms', 'patch', null)
            }
            reload()
          } else if (data.activeProjectId === projectId) {
            setIn('notices', 'scene', { ok: false, message: `${outcome.error.code}: ${outcome.error.message}` })
          }
        },

        setInspection: (field, value) => {
          const projectId = data.activeProjectId, current = inspectionForm(data)
          if (!projectId || !current || data.inspectionWork[projectId]?.busy || !['cameraId', 'frame', 'mode', 'samples'].includes(field)) return
          set({ inspectionForms: { ...data.inspectionForms, [projectId]: { ...current, [field]: value } } })
        },
        selectInspectionRevision: revision => {
          const projectId = data.activeProjectId
          if (!projectId || !data.previews?.revisions?.some(item => item.revision === revision)) return
          set({ inspectionRevisions: { ...data.inspectionRevisions, [projectId]: revision } })
        },
        openCreationStep: step => {
          const projectId = data.activeProjectId, destination = { goal: 'projects', route: 'projects', parts: 'scene', form: 'preview', detail: 'preview', appearance: 'scene', delivery: 'jobs' }[step]
          if (!destination) return
          if (projectId && ['form', 'detail'].includes(step)) actions.setInspection('mode', step === 'form' ? 'clay' : 'beauty')
          const targets = { route: ['new:recipe-gallery'], parts: ['scene-outline'], form: ['inspection'], detail: ['inspection'],
            appearance: ['scene-outline', 'photography', 'assets'] }[step] || []
          set({ view: destination, ...(destination === 'projects' ? { projectTask: step === 'route' ? 'new' : 'brief' } : {}),
            ...(['form', 'detail'].includes(step) ? { lighttableSelection: null, compareMode: 'result' } : {}),
            disclosures: { ...data.disclosures, ...Object.fromEntries(targets.map(id => [disclosureKey(data, id), true])) },
            guideFocus: { ...data.guideFocus, [projectId || 'new']: step } })
        },
        cancelInspection: () => inspectionControllers.get(data.activeProjectId)?.abort(),
        renderInspection: async () => {
          const projectId = data.activeProjectId, scene = data.selected?.scene, form = inspectionForm(data)
          if (!projectId || !scene || data.inspectionWork[projectId]?.busy || data.busy.editor || data.busy.patch || data.busy.restore || data.previewBusy || data.assetWork[projectId]?.busy || data.visualRuns[projectId]?.busy) return
          if (projectHasUnsavedDrafts(data)) { inspectionWork(projectId, { error: t('inspection.pending') }); return }
          if (!inspectionFormValid(form, scene)) { inspectionWork(projectId, { error: t('inspection.invalid') }); return }
          const request = { revision: scene.revision, mode: form.mode, views: [{ id: 'selected', cameraId: form.cameraId, frame: form.frame }], samples: form.samples }
          const controller = new AbortController(); inspectionControllers.set(projectId, controller)
          inspectionWork(projectId, { busy: true, error: null, result: null, request: editorClone(request) })
          try {
            const response = await fetchImpl(projectRoute(projectId, '/preview'), { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(request), signal: controller.signal })
            const payload = await response.json()
            if (controller.signal.aborted) throw new Error(t('inspection.cancelled'))
            if (!response.ok || !payload.ok) throw new Error(`${payload.error?.code || 'UI_PREVIEW_FAILED'}: ${payload.error?.message || response.status}`)
            if (!inspectionReceiptValid(payload.preview, request, scene.digest)) throw new Error(t('inspection.mismatch'))
            inspectionWork(projectId, { result: { revision: request.revision, mode: request.mode, message: t('inspection.saved', { revision: request.revision, camera: form.cameraId, frame: form.frame }) } })
            set({ inspectionRevisions: { ...data.inspectionRevisions, [projectId]: request.revision } })
          } catch (error) { inspectionWork(projectId, { error: controller.signal.aborted ? t('inspection.cancelled') : error.message || String(error) }) }
          finally { inspectionControllers.delete(projectId); inspectionWork(projectId, { busy: false }); reload() }
        },

        renderPreview: async () => {
          const projectId = data.activeProjectId, projectsRoot = data.projectsRoot, generation = previewSourceGeneration
          if (!projectId || data.previewBusy || data.busy.patch || data.busy.editor || data.busy.assembly || data.busy.restore) return
          setIn('notices', 'preview', null)
          set({ previewBusy: true, previewResult: null })
          // A save receipt can arrive before the asynchronous panel refresh.
          // Resolve the current revision from the Host instead of rendering the
          // cached scene. A failed read must never fall back to older geometry.
          const fresh = await readRoute(fetchImpl, `${ROUTES.state}?projectId=${encodeURIComponent(projectId)}&preview=${++tick}`, 'state')
          if (generation !== previewSourceGeneration || data.activeProjectId !== projectId || data.projectsRoot !== projectsRoot) {
            set({ previewBusy: false }); return
          }
          const selected = fresh.payload?.selected
          const coherent = fresh.status === 'ok' && fresh.payload.projectsRoot === projectsRoot
            && selected?.project?.projectId === projectId && selected?.scene?.revision
            && selected.currentRevision === selected.scene.revision
          const outcome = coherent
            ? await postJson(fetchImpl, projectRoute(projectId, '/preview'), { revision: selected.scene.revision })
            : { ok: false, error: fresh.error || { code: 'UI_PREVIEW_MISMATCH', message: t('preview.sourceMismatch') } }
          set({ previewBusy: false })
          if (generation !== previewSourceGeneration || data.activeProjectId !== projectId || data.projectsRoot !== projectsRoot) return
          if (outcome.ok) set({ compareMode: 'renders' })
          set({
            previewResult: outcome.ok
              ? {
                ok: true,
                message: t('preview.rendered', { views: outcome.payload.preview.views.length, revision: outcome.payload.preview.revision })
                  + (outcome.payload.preview.sheets && outcome.payload.preview.sheets.previous
                    ? t('preview.keptPrevious')
                    : t('preview.firstSheet'))
                  + t('preview.isArtifact'),
              }
              : { ok: false, message: `${outcome.error.code}: ${outcome.error.message}` },
          })
          reload()
        },

        startRender: async (resumeJobId) => {
          const projectId = data.activeProjectId, scene = data.selected?.scene
          if (!projectId || !scene?.revision || data.busy.render) return
          const cameraId = data.forms.renderCamera || ''
          if (resumeJobId === undefined && cameraId && !scene.nodes?.cameras?.some(camera => camera.id === cameraId)) {
            setIn('notices', 'jobs', { ok: false, message: t('jobs.cameraMissing') }); return
          }
          const selectedSize = data.forms.stillPreset || ''
          const videoPreset = selectedSize === 'video-1920x1080' ? selectedSize : ''
          const stillPreset = videoPreset ? '' : selectedSize
          if (resumeJobId === undefined && stillPreset && !data.stillDeliveryPresetSupported) {
            setIn('notices', 'jobs', { ok: false, message: t('jobs.stillUnsupported') }); return
          }
          const deliveryKind = data.forms.deliveryKind || ''
          if (resumeJobId === undefined && deliveryKind && !data.stillImageDeliverySupported) {
            setIn('notices', 'jobs', { ok: false, message: t('jobs.stillKindUnsupported') }); return
          }
          if (resumeJobId === undefined && videoPreset && !data.videoDeliveryPresetSupported) {
            setIn('notices', 'jobs', { ok: false, message: t('jobs.videoPresetUnsupported') }); return
          }
          if (resumeJobId === undefined && videoPreset && deliveryKind) {
            setIn('notices', 'jobs', { ok: false, message: t('jobs.videoPresetInvalid') }); return
          }
          const start = data.forms.frameStart === '' ? scene.project.frameStart : Number(data.forms.frameStart)
          const end = data.forms.frameEnd === '' ? scene.project.frameEnd : Number(data.forms.frameEnd)
          if (resumeJobId === undefined && (stillPreset || deliveryKind) && (!Number.isSafeInteger(start) || start !== end)) {
            setIn('notices', 'jobs', { ok: false, message: t('jobs.stillRange') }); return
          }
          // Snapshot before notifying subscribers: a project switch or a concurrent
          // save must not change the scene or settings this click asked to render.
          const request = resumeJobId === undefined ? {
            revision: scene.revision,
            frameStart: data.forms.frameStart === '' ? undefined : Number(data.forms.frameStart),
            frameEnd: data.forms.frameEnd === '' ? undefined : Number(data.forms.frameEnd),
            profile: data.forms.profile,
            ...(stillPreset ? { stillPreset } : {}),
            ...(videoPreset ? { videoPreset } : {}),
            ...(deliveryKind ? { deliveryKind } : {}),
            ...(cameraId ? { cameraId } : {}),
          } : { resumeJobId }
          setIn('busy', 'render', true)
          const outcome = await postJson(fetchImpl, projectRoute(projectId, '/render'), request)
          setIn('busy', 'render', false)
          if (target() === projectId) setIn('notices', 'jobs', outcome.ok
            ? { kind: 'render', ok: true, message: t('jobs.started', { jobId: outcome.payload.job.jobId, frames: outcome.payload.job.frames || '?' }) }
            : { kind: 'render', ok: false, message: `${outcome.error.code}: ${outcome.error.message}` })
          reload()
        },

        cancelJob: async (jobId) => {
          setIn('busy', 'render', true)
          const outcome = await postJson(fetchImpl, projectRoute(target(), `/jobs/${encodeURIComponent(jobId)}/cancel`), {})
          setIn('busy', 'render', false)
          setIn('notices', 'jobs', outcome.ok
            ? {
              kind: 'cancel',
              ok: outcome.payload.cancelled.processGone !== false,
              message: outcome.payload.cancelled.processGone === false
                ? t('jobs.cancelRequested')
                : t('jobs.cancelled', { jobId }),
            }
            : { kind: 'cancel', ok: false, message: `${outcome.error.code}: ${outcome.error.message}` })
          reload()
        },

        restoreRevision: async (revision) => {
          const projectId = data.activeProjectId, currentRevision = data.currentRevision
          if (!projectId || !currentRevision || data.busy.restore || data.busy.editor) return
          setIn('busy', 'restore', true)
          const outcome = await postJson(fetchImpl, projectRoute(projectId, '/restore'), { revision, expectedCurrentRevision: currentRevision })
          setIn('busy', 'restore', false)
          if (target() === projectId) setIn('notices', 'revisions', outcome.ok
            ? { ok: true, message: t('revisions.restored', { from: outcome.payload.revision.from || currentRevision, to: outcome.payload.revision.revision }) }
            : { ok: false, message: `${outcome.error.code}: ${outcome.error.message}` })
          reload()
        },

        setPosterField: (field, value) => {
          const projectId = data.activeProjectId
          const pKey = posterContextKey(data)
          if (!projectId || !pKey || data.posterWork[pKey]?.busy) return
          if (!['revision', 'sourcePath', 'sourceKey', 'posterId', 'sizePreset', 'template', 'themeMode', 'accentColor', 'scrimOpacity', 'imageFit', 'safeMargin', 'showSafeGuides', 'headline', 'subheadline', 'eyebrow', 'badgesText', 'footer'].includes(field)) return
          const current = posterDraftFor(data)
          const next = {
            ...current,
            [field]: value,
            ...(field === 'revision' ? { sourcePath: '', sourceKey: '' } : {}),
            ...(field === 'sourceKey' ? { sourcePath: '' } : {}),
            ...(field === 'sourcePath' ? { sourceKey: '' } : {}),
          }
          set({ posterDrafts: { ...data.posterDrafts, [pKey]: next } })
        },

        togglePosterBatchRatio: (preset, selected) => {
          const pKey = posterContextKey(data)
          if (!pKey || data.posterWork[pKey]?.busy) return
          if (!POSTER_RATIO_LABELS[preset]) return
          const current = posterDraftFor(data)
          const setIds = new Set(Array.isArray(current.batchPresets) ? current.batchPresets : ['poster-3x4', 'poster-16x9'])
          if (selected) setIds.add(preset); else setIds.delete(preset)
          const order = ['poster-3x4', 'poster-16x9', 'poster-9x16', 'poster-1x1']
          set({ posterDrafts: { ...data.posterDrafts, [pKey]: { ...current, batchPresets: order.filter(id => setIds.has(id)) } } })
        },

        openPosterStudio: (revision, sourcePath = '') => {
          const projectId = data.activeProjectId
          const pKey = posterContextKey(data)
          if (!projectId || !pKey) return
          const current = posterDraftFor(data)
          const targetRev = revision || data.currentRevision || current.revision
          const matched = sourcePath ? posterSourceOptions(data, targetRev).find(item => item.path === sourcePath || item.key === sourcePath) : null
          set({
            posterDrafts: { ...data.posterDrafts, [pKey]: { ...current, revision: targetRev, sourcePath: matched?.kind === 'preview' ? matched.path : (sourcePath || ''), sourceKey: matched?.key || '' } },
            view: 'jobs',
          })
        },

        saveAsPosterCopy: (poster) => {
          const projectId = data.activeProjectId
          const pKey = posterContextKey(data)
          if (!projectId || !pKey || !poster || data.posterWork[pKey]?.busy) return
          const current = posterDraftFor(data)
          const rev = poster.revision || data.currentRevision || current.revision
          const sources = posterSourceOptions(data, rev)
          const matched = poster.source?.kind === 'render-frame' && poster.source.renderJobId && Number.isSafeInteger(poster.source.frame)
            ? sources.find(item => item.kind === 'still' && item.renderJobId === poster.source.renderJobId && item.frame === poster.source.frame)
            : (poster.source?.path ? sources.find(item => item.path === poster.source.path) : null)
          const tpl = poster.template || current.template || 'editorial-minimal'
          const defaultScrim = POSTER_DEFAULT_SCRIM[tpl]
          const savedScrim = poster.theme?.scrimOpacity
          const explicitScrim = typeof savedScrim === 'number' && Number.isFinite(savedScrim) && Math.abs(savedScrim - (defaultScrim ?? savedScrim)) > 1e-6
            ? String(savedScrim)
            : ''
          const next = {
            ...current,
            revision: rev,
            sourceKey: matched?.key || '',
            sourcePath: matched ? '' : (poster.source?.kind === 'preview' ? (poster.source.path || '') : ''),
            posterId: '',
            sizePreset: poster.sizePreset || current.sizePreset || 'poster-3x4',
            template: tpl,
            themeMode: ['auto', 'dark', 'light'].includes(poster.theme?.mode) ? poster.theme.mode : 'auto',
            accentColor: poster.theme?.accentColor || '',
            scrimOpacity: explicitScrim,
            imageFit: ['cover', 'contain'].includes(poster.layout?.imageFit) ? poster.layout.imageFit : 'cover',
            safeMargin: typeof poster.layout?.safeMargin === 'number' && Number.isFinite(poster.layout.safeMargin) ? String(poster.layout.safeMargin) : '0.065',
            showSafeGuides: poster.layout?.showSafeGuides === true,
            headline: poster.content?.headline || '',
            subheadline: poster.content?.subheadline || '',
            eyebrow: poster.content?.eyebrow || '',
            badgesText: Array.isArray(poster.content?.badges) ? poster.content.badges.join(', ') : '',
            footer: poster.content?.footer || '',
          }
          set({
            posterDrafts: { ...data.posterDrafts, [pKey]: next },
            posterWork: {
              ...data.posterWork,
              [pKey]: {
                ...(data.posterWork[pKey] || {}),
                busy: false,
                notice: { ok: true, message: t('poster.saveAsNotice', { posterId: poster.posterId }) },
              },
            },
          })
        },

        composePoster: async () => {
          const projectId = data.activeProjectId
          const pKey = posterContextKey(data)
          if (!projectId || !pKey || data.posterWork[pKey]?.busy) return
          if (!data.posterComposeSupported) {
            set({ posterWork: { ...data.posterWork, [pKey]: { ...(data.posterWork[pKey] || {}), busy: false, notice: { ok: false, message: t('poster.unsupported') } } } })
            return
          }
          const draft = posterDraftFor(data)
          const body = buildPosterComposeBody(data, draft, draft.sizePreset || 'poster-3x4', { includePosterId: true })
          if (!body.ok) {
            if (body.error) {
              set({ posterWork: { ...data.posterWork, [pKey]: { ...(data.posterWork[pKey] || {}), busy: false, notice: { ok: false, message: body.error } } } })
            }
            return
          }
          const attemptGen = posterGeneration
          const controller = new AbortController()
          posterControllers.add(controller)
          set({ posterWork: { ...data.posterWork, [pKey]: { ...(data.posterWork[pKey] || {}), busy: true, notice: null } } })
          const outcome = await postJson(fetchImpl, projectRoute(projectId, '/posters'), body.value, controller.signal)
          posterControllers.delete(controller)
          if (attemptGen !== posterGeneration || posterContextKey(data) !== pKey) return
          if (outcome.ok && outcome.payload?.poster) {
            const created = outcome.payload.poster
            const warningsText = formatPosterWarnings(outcome.payload.warnings)
            const existing = (data.posters || []).filter(item => item.revision !== created.revision || item.posterId !== created.posterId)
            const baseMsg = t('poster.created', {
              preset: created.sizePreset,
              width: created.width,
              height: created.height,
              path: created.path,
            })
            set({
              posters: [created, ...existing],
              posterWork: {
                ...data.posterWork,
                [pKey]: {
                  ...(data.posterWork[pKey] || {}),
                  busy: false,
                  notice: {
                    ok: true,
                    message: warningsText ? `${baseMsg} ${t('poster.warningsLine', { items: warningsText })}` : baseMsg,
                  },
                },
              },
            })
            reload()
          } else {
            set({
              posterWork: {
                ...data.posterWork,
                [pKey]: {
                  ...(data.posterWork[pKey] || {}),
                  busy: false,
                  notice: {
                    ok: false,
                    message: `${outcome.error?.code || 'POSTER_COMPOSE_FAILED'}: ${outcome.error?.message || ''}`,
                  },
                },
              },
            })
          }
        },

        composePosterBatch: async () => {
          const projectId = data.activeProjectId
          const pKey = posterContextKey(data)
          if (!projectId || !pKey || data.posterWork[pKey]?.busy) return
          if (!data.posterComposeSupported) {
            set({ posterWork: { ...data.posterWork, [pKey]: { ...(data.posterWork[pKey] || {}), busy: false, notice: { ok: false, message: t('poster.unsupported') } } } })
            return
          }
          const draft = posterDraftFor(data)
          const presets = Array.isArray(draft.batchPresets) ? draft.batchPresets.filter(id => Boolean(POSTER_RATIO_LABELS[id])) : []
          if (presets.length === 0) {
            set({ posterWork: { ...data.posterWork, [pKey]: { ...(data.posterWork[pKey] || {}), busy: false, notice: { ok: false, message: t('poster.batchEmpty') } } } })
            return
          }
          const built = presets.map(sizePreset => ({ sizePreset, built: buildPosterComposeBody(data, draft, sizePreset, { includePosterId: false }) }))
          const firstBad = built.find(item => !item.built.ok)
          if (firstBad) {
            if (firstBad.built.error) {
              set({ posterWork: { ...data.posterWork, [pKey]: { ...(data.posterWork[pKey] || {}), busy: false, notice: { ok: false, message: firstBad.built.error } } } })
            }
            return
          }
          const attemptGen = posterGeneration
          const items = built.map(item => ({
            sizePreset: item.sizePreset,
            status: 'pending',
            request: item.built.value,
            posterId: null,
            width: null,
            height: null,
            error: null,
          }))
          const updateBatch = (busy, nextItems, notice) => {
            if (attemptGen !== posterGeneration || posterContextKey(data) !== pKey) return false
            set({ posterWork: { ...data.posterWork, [pKey]: { ...(data.posterWork[pKey] || {}), busy, batchItems: nextItems.map(entry => ({ ...entry })), ...(notice === undefined ? {} : { notice }) } } })
            return true
          }
          if (!updateBatch(true, items, null)) return
          let anyOk = false
          for (let i = 0; i < items.length; i += 1) {
            items[i] = { ...items[i], status: 'composing', error: null }
            if (!updateBatch(true, items)) return
            const controller = new AbortController()
            posterControllers.add(controller)
            const outcome = await postJson(fetchImpl, projectRoute(projectId, '/posters'), items[i].request, controller.signal)
            posterControllers.delete(controller)
            if (attemptGen !== posterGeneration || posterContextKey(data) !== pKey) return
            if (outcome.ok && outcome.payload?.poster) {
              const created = outcome.payload.poster
              anyOk = true
              const existing = (data.posters || []).filter(entry => entry.revision !== created.revision || entry.posterId !== created.posterId)
              set({ posters: [created, ...existing] })
              items[i] = {
                ...items[i],
                status: 'succeeded',
                posterId: created.posterId,
                width: created.width,
                height: created.height,
                warnings: Array.isArray(outcome.payload.warnings) ? outcome.payload.warnings : [],
                error: null,
              }
            } else {
              items[i] = {
                ...items[i],
                status: 'failed',
                error: `${outcome.error?.code || 'POSTER_COMPOSE_FAILED'}: ${outcome.error?.message || ''}`,
              }
            }
          }
          updateBatch(false, items, null)
          if (anyOk) reload()
        },

        retryPosterBatchItem: async (sizePreset) => {
          const projectId = data.activeProjectId
          const pKey = posterContextKey(data)
          const work = pKey ? data.posterWork[pKey] : null
          if (!projectId || !pKey || work?.busy) return
          const items = Array.isArray(work?.batchItems) ? work.batchItems.map(entry => ({ ...entry })) : []
          const index = items.findIndex(entry => entry.sizePreset === sizePreset && entry.status === 'failed')
          if (index === -1) return
          const attemptGen = posterGeneration
          items[index] = { ...items[index], status: 'composing', error: null }
          set({ posterWork: { ...data.posterWork, [pKey]: { ...work, busy: true, batchItems: items.map(entry => ({ ...entry })) } } })
          const controller = new AbortController()
          posterControllers.add(controller)
          const outcome = await postJson(fetchImpl, projectRoute(projectId, '/posters'), items[index].request, controller.signal)
          posterControllers.delete(controller)
          if (attemptGen !== posterGeneration || posterContextKey(data) !== pKey) return
          if (outcome.ok && outcome.payload?.poster) {
            const created = outcome.payload.poster
            const existing = (data.posters || []).filter(entry => entry.revision !== created.revision || entry.posterId !== created.posterId)
            items[index] = {
              ...items[index],
              status: 'succeeded',
              posterId: created.posterId,
              width: created.width,
              height: created.height,
              warnings: Array.isArray(outcome.payload.warnings) ? outcome.payload.warnings : [],
              error: null,
            }
            set({
              posters: [created, ...existing],
              posterWork: { ...data.posterWork, [pKey]: { ...work, busy: false, batchItems: items } },
            })
            reload()
          } else {
            items[index] = {
              ...items[index],
              status: 'failed',
              error: `${outcome.error?.code || 'POSTER_COMPOSE_FAILED'}: ${outcome.error?.message || ''}`,
            }
            set({ posterWork: { ...data.posterWork, [pKey]: { ...work, busy: false, batchItems: items } } })
          }
        },
      }

      return {
        getState: () => snapshot,
        subscribe(listener) {
          listeners.add(listener)
          return () => { listeners.delete(listener) }
        },
        /** Begin reading, and keep reading while something is live. */
        start() {
          if (running) return
          running = true
          reopenCreationDraft()
          draftLifecycle?.addEventListener?.('pagehide', closeCreationDraft)
          draftLifecycle?.addEventListener?.('pageshow', reopenCreationDraft)
          fileChoicesStopped = false
          void load()
        },
        stop() {
          retireSnapshotContext()
          retirePosterContext()
          previewSourceGeneration += 1
          loadSequence += 1
          diffSequence += 1
          closeCreationDraft()
          draftLifecycle?.removeEventListener?.('pagehide', closeCreationDraft)
          draftLifecycle?.removeEventListener?.('pageshow', reopenCreationDraft)
          fileChoicesStopped = true
          data = { ...data, fileChoiceGeneration: data.fileChoiceGeneration + 1 }
          running = false
          imageProbeController?.abort(); imageProbeController = null
          data = { ...data, imageInputProbe: { busy: false, result: null } }
          snapshot = { ...snapshot, imageInputProbe: data.imageInputProbe }
          if (timer !== null) { clearInterval(timer); timer = null }
          for (const controller of photographySourceControllers.values()) controller.abort()
          photographySourceControllers.clear()
          for (const controller of photographyControllers.values()) controller.abort()
          for (const controller of motionControllers.values()) controller.abort()
          motionControllers.clear()
          halfLapPreviewController?.abort()
          halfLapPreviewController = undefined
          timberUvPreviewController?.abort()
          timberUvPreviewController = undefined
          data = { ...data, timberUvPreview: null }
          snapshot = { ...snapshot, timberUvPreview: null }
          photographyControllers.clear()
          for (const controller of placementControllers.values()) controller.abort()
          placementControllers.clear()
          for (const controller of cameraFitControllers.values()) controller.abort()
          cameraFitControllers.clear()
          for (const controller of photographySourceControllers.values()) controller.abort()
          photographySourceControllers.clear()
          for (const controller of inspectionControllers.values()) controller.abort()
          inspectionControllers.clear()
          for (const controller of geometryControllers.values()) controller.abort()
          geometryControllers.clear()
          for (const controller of imageDownloadControllers.values()) controller.abort('stopped')
          for (const controller of assetControllers.values()) controller.abort()
          assetControllers.clear()
          for (const operation of bundleOperations.values()) void cancelBundle(operation).catch(() => {})
          bundleFiles.clear()
        },
        actions,
        /** The console's write helper, kept reachable for the tool cards. */
        readRoute: (path, route) => readRoute(fetchImpl, path, route),
      }
    }

    // =========================================================================
    // §H  The six tabs — THE implementation
    // =========================================================================
    //
    // Every function below is a pure function of the snapshot (plus the action
    // table), and every one of them returns a node. Nothing in this section
    // touches React, the DOM, or the network.

    /** 项目: the list, the create form, and the selected project's summary. */
    function CreationDraftsView({ state, actions }) {
      const messages = { saved: t('projects.draftSaved'), unavailable: t('projects.draftUnavailable'), full: t('projects.draftFull'),
        tooLarge: t('projects.draftTooLarge'), invalid: t('projects.draftInvalid') }
      const hasInputs = Boolean(state.forms.title || state.forms.goal || state.forms.recipe || state.creationWork || state.creationDraftMissingRecipe || state.recipeChoices.length || Object.keys(state.forms.recipeParameters).length)
      return el('div', { 'data-creation-drafts': true },
        el('p', { className: 'db-muted' }, t('projects.draftHint')),
        (hasInputs || state.creationDraftStorageStatus !== 'saved') && messages[state.creationDraftStorageStatus] ? el('p', {
          className: state.creationDraftStorageStatus === 'saved' ? 'db-muted' : 'db-error',
          'data-creation-draft-status': state.creationDraftStorageStatus,
        }, messages[state.creationDraftStorageStatus]) : null,
        state.creationDraftMissingRecipe ? el('div', { 'data-creation-draft-recipe-missing': true },
          el('p', { className: 'db-error' }, t('projects.draftMissingRecipe', state.creationDraftMissingRecipe)),
          el('details', null, el('summary', null, t('projects.draftOldParameters')),
            el('pre', { className: 'db-pre' }, JSON.stringify(state.forms.recipeParameters, null, 2)))) : null,
        hasInputs ? Button({ action: 'clear-creation-draft', disabled: state.busy.create, onClick: actions.clearCreationDraft, children: t('projects.draftClear') }) : null,
        state.creationDrafts.length ? el('div', { style: { marginTop: '8px' } },
          el('h5', null, t('projects.drafts')),
          ...state.creationDrafts.map(draft => el('div', { className: 'db-card', 'data-creation-draft': draft.id },
            el('strong', null, draft.invalid ? t('projects.damagedDraft') : draft.title),
            draft.savedAt ? el('span', { className: 'db-muted', style: { marginLeft: '8px' } }, formatTime(draft.savedAt)) : null,
            draft.uncertain ? el('p', { className: 'db-muted' }, t('projects.draftUncertain')) : null,
            el('div', { className: 'db-inline' },
              Button({ action: `restore-creation-draft:${draft.id}`, disabled: state.busy.create || draft.invalid,
                onClick: () => actions.restoreCreationDraft(draft.id), children: t('projects.draftRestore') }),
              Button({ action: `delete-creation-draft:${draft.id}`, onClick: () => actions.deleteCreationDraft(draft.id), children: t('projects.draftDelete') })),
          ))) : null,
      )
    }

    function PreviewCameraField({ state, source, field, value, disabled, onChange }) {
      const cameras = previewCameraOptions(state, source)
      if (cameras.length < 2 && !value) return null
      const invalid = !previewCameraValid(state, source, value), errorId = `${field}-error`
      return el('label', { className: 'db-field' }, t('recipes.previewCamera'),
        el('select', { className: 'db-input', 'data-field': field, value, disabled,
          'aria-invalid': invalid ? 'true' : undefined, 'aria-describedby': invalid ? errorId : undefined,
          onChange: event => onChange(event.currentTarget.value) },
          el('option', { value: '' }, t('recipes.defaultCamera')),
          invalid ? el('option', { value, disabled: true }, value) : null,
          cameras.map(id => el('option', { key: id, value: id }, id))),
        invalid ? el('span', { className: 'db-field-feedback', id: errorId }, t('recipes.previewCameraUnavailable')) : null)
    }

    function ProjectsView(ctx) {
      const state = ctx.state
      const actions = ctx.actions
      const setup = state.disclosures?.[disclosureKey(state, 'new:recipe-gallery')] === false
      const camera = PreviewCameraField({ state, source: state.forms.recipe, field: 'recipe-preview-camera',
        value: state.forms.previewCameraId, disabled: state.busy.create, onChange: actions.setRecipePreviewCamera })
      const create = Button({
        tone: 'primary',
        action: 'create-project',
        disabled: state.busy.create || Boolean(state.creationDraftMissingRecipe) || state.creationRequestProtocol !== CREATION_REQUEST_PROTOCOL
          || state.forms.title.trim().length === 0 || !recipeSelectionCurrent(state) || !recipeValuesValid(state.forms.recipe, state.forms.recipeParameters)
          || !previewCameraValid(state, state.forms.recipe, state.forms.previewCameraId),
        onClick: actions.createProject,
        children: state.busy.create ? (state.forms.recipe ? t('recipes.creatingPreview') : t('projects.creating')) : (state.forms.recipe ? t('recipes.createPreview') : t('projects.createButton')),
      })
      const createFields = el('div', { className: 'db-create-footer' },
            el('label', { className: 'db-field' }, t('projects.name'),
            el('input', {
              className: 'db-input',
              'data-field': 'project-title',
              'aria-label': t('projects.titlePlaceholder'),
              placeholder: t('projects.titlePlaceholder'),
              value: state.forms.title,
              onChange: event => actions.setForm('title', event.target.value),
            })),
            el('label', { className: 'db-field' }, t('projects.goal'), el('input', {
              className: 'db-input',
              'data-field': 'project-goal',
              'aria-label': t('projects.goal'),
              placeholder: t('projects.goal'),
              title: t('lighttable.goalHint'),
              value: state.forms.goal,
              onChange: event => actions.setForm('goal', event.target.value),
            })),
            camera ? el('div', { className: 'db-create-actions' }, camera, create) : create,
          )
      return el('div', { 'data-view': 'projects' },
        ErrorBox({ error: state.error }),
        ProjectStorageNotice(state),
        el('section', { className: 'db-card db-project-create', 'aria-label': t('projects.create') },
          el('h2', { className: 'db-start-title' }, t('lighttable.beginTitle')),
          el('p', { className: 'db-start-intro' }, t('lighttable.beginHint')),
          CreationDraftsView(ctx),
          !state.projects.length ? el('p', { className: 'db-muted' }, t('projects.startHint')) : null,
          setup ? createFields : null,
          RecipesView(ctx),
          setup ? null : createFields,
          state.notices.projects ? Notice(state.notices.projects, { marginTop: '8px' }) : null,
          state.status === 'ok' && state.creationRequestProtocol !== CREATION_REQUEST_PROTOCOL
            ? el('p', { className: 'db-muted', 'data-creation-host-stale': true }, t('projects.hostNeedsRestart')) : null,
          state.creationWork?.status === 'error' ? el('div', { 'data-creation-recovery': true, style: { marginTop: '8px' } },
            el('p', { className: 'db-muted' }, t('projects.originalTitle', { title: state.creationWork.title })),
            el('div', { className: 'db-inline' },
              Button({ action: 'retry-creation', disabled: state.busy.create, onClick: actions.retryCreation, children: t('projects.retryCreation') }),
              Button({ action: 'refresh-creation-projects', onClick: actions.reload, children: t('projects.refreshList') }),
              creationEnvironmentError(state.creationWork.code)
                ? el('a', { href: 'https://github.com/pearjelly/deep-blend/blob/main/deepblend/docs/environment-check.md', target: '_blank', rel: 'noreferrer' }, t('projects.environmentGuide')) : null),
            state.notices.projects?.technicalDetails ? el('details', { 'data-creation-diagnostics': true },
              el('summary', null, t('projects.creationDetails')), el('pre', { className: 'db-pre' }, state.notices.projects.technicalDetails)) : null,
          ) : null,
        ),
        Disclosure(ctx, 'global:storage', t('projects.storage'), { className: 'db-storage' },
          el('span', { className: 'db-muted db-mono' }, `projectsRoot: ${state.projectsRoot || '—'}`)),

        ctx.newWork ? null : BriefEditor({ state, actions }),
        state.selected && !ctx.newWork ? el('div', { className: 'db-card' },
          el('h4', null, t('projects.currentProject', { title: state.selected.project.title })),
          KeyValues({ entries: [
            { label: 'projectId', value: state.selected.project.projectId },
            { label: t('scene.currentRevision'), value: state.selected.currentRevision },
            { label: t('scene.revisionCount'), value: state.selected.project.revisionCount },
            { label: 'digest', value: shortDigest(state.selected.scene.digest) },
            { label: t('scene.frameRange'), value: `${state.selected.scene.project.frameStart}–${state.selected.scene.project.frameEnd} @ ${state.selected.scene.project.fps}fps` },
            { label: t('scene.activeCamera'), value: state.selected.scene.project.activeCamera },
            { label: t('scene.counts'), value: [
              state.selected.scene.counts.entities, state.selected.scene.counts.materials,
              state.selected.scene.counts.lights, state.selected.scene.counts.cameras,
            ].join(' / ') },
          ] }),
          el('div', { className: 'db-muted', style: { marginTop: '6px' } }, qaSummaryText(state.selected.qa)),
        ) : null,
        state.projects.length ? el('div', { className: 'db-card db-project-list' },
          el('h4', null, t('lighttable.projectList')),
          state.projects.length === 0
            ? el('div', { className: 'db-muted' }, t('projects.empty'))
            : el('ul', { className: 'db-list' }, state.projects.map(project => el('li', { key: project.projectId, 'data-project': project.projectId },
              el('div', { className: 'db-inline' },
                Button({
                  tone: project.projectId === state.activeProjectId ? 'primary' : undefined,
                  action: `select-project:${project.projectId}`,
                  disabled: project.creationPending,
                  onClick: () => { actions.selectProject(project.projectId); actions.setView('preview') },
                  children: project.title || project.projectId,
                }),
                el('span', { className: 'db-muted db-mono' }, project.projectId),
                project.creationPending ? Badge({ tone: 'live', name: 'creation-pending', children: t('projects.incomplete') }) : null,
                project.unfinishedJobs > 0 ? Badge({ tone: 'live', name: 'unfinished', children: t('projects.unfinishedJobs', { count: project.unfinishedJobs }) }) : null,
                el('span', { className: 'db-muted' }, t('projects.revisionCount', { count: project.revisionCount })),
              ),
              el('div', { className: 'db-muted db-mono' }, t('projects.updated', { revision: project.currentRevision || '—', when: formatTime(project.updatedAt) })),
              project.goal ? el('div', { className: 'db-muted' }, project.goal) : null,
            ))),
        ) : null,

      )
    }

    // HTML color controls use sRGB; SceneSpec stores scene-linear channels.
    function recipeColorHex(value) {
      return '#' + value.map(channel => {
        const linear = Math.max(0, Math.min(1, channel))
        const srgb = linear <= 0.0031308 ? 12.92 * linear : 1.055 * Math.pow(linear, 1 / 2.4) - 0.055
        return Math.round(srgb * 255).toString(16).padStart(2, '0')
      }).join('')
    }
    function recipeColorLinear(hex) {
      return [1, 3, 5].map(index => {
        const srgb = parseInt(hex.slice(index, index + 2), 16) / 255
        return srgb <= 0.04045 ? srgb / 12.92 : Math.pow((srgb + 0.055) / 1.055, 2.4)
      })
    }
    function recipeSelectionCurrent(state) {
      const recipe = state.forms.recipe
      return !recipe || state.recipeCatalog.recipes.some(item => item.id === recipe.id && item.version === recipe.version && item.digest === recipe.digest)
    }
    function recipeValuesValid(recipe, values) {
      return !recipe || recipe.parameters.every(parameter => {
        const value = values[parameter.id]
        return parameter.type === 'color' ? Array.isArray(value) && value.length === 3 && value.every(v => Number.isFinite(v) && v >= 0 && v <= 1)
          : Number.isFinite(value) && value >= parameter.minimum && value <= parameter.maximum
      })
    }
    function RecipesView({ state, actions }) {
      const catalog = state.recipeCatalog || { recipes: [], errors: [] }
      const selected = state.forms.recipe
      return el('section', { className: 'db-recipes', 'aria-label': t('recipes.heading') },
        el('h5', null, t('recipes.heading')),
        el('p', { className: 'db-muted' }, t('recipes.previewNote')),
        !recipeSelectionCurrent(state) ? el('p', { role: 'alert', className: 'db-error' }, t('recipes.stale')) : null,
        catalog.errors.length ? el('p', { className: 'db-error' }, t('recipes.unavailable')) : null,
        Disclosure({ state, actions }, 'new:recipe-gallery', selected ? recipeText(selected.id, selected.title) : t('recipes.heading'), { className: 'db-recipe-picker', defaultOpen: true },
        Button({ action: 'recipe-blank',
          onClick: () => actions.selectRecipe(null), children: t('recipes.blank') }),
        el('div', { className: 'db-recipe-grid' },
          catalog.recipes.map(recipe => {
            const chosen = selected?.id === recipe.id && selected?.version === recipe.version && selected?.digest === recipe.digest
            const title = recipeText(recipe.id, recipe.title)
            return el('article', { key: `${recipe.id}@${recipe.version}`, 'data-recipe': recipe.id, className: 'db-recipe', 'data-selected': String(chosen) },
              el('img', { src: recipe.previewUrl, alt: title, loading: 'lazy' }),
              el('h5', null, title),
              Disclosure({ state, actions }, `new:recipe-about:${recipe.id}@${recipe.version}`, t('recipes.about'), { className: 'db-recipe-about' },
                el('p', { className: 'db-muted db-recipe-description' }, recipeText(recipe.id, recipe.description)),
                el('p', { className: 'db-muted db-recipe-license' }, `${t('recipes.license')}: ${recipe.author.name} · ${recipe.license} · v${recipe.version}`)),
              Button({ action: `select-recipe:${recipe.id}@${recipe.version}`, tone: chosen ? 'primary' : undefined,
                onClick: () => actions.selectRecipe(recipe), children: chosen ? t('recipes.selected') : t('recipes.select') }),
            )
          }))),
        selected ? el('fieldset', { className: 'db-recipe-parameters' },
          el('legend', null, t('recipes.parameters')),
          Button({ action: 'reset-recipe', onClick: actions.resetRecipe, children: t('recipes.reset') }),
          el('div', { className: 'db-inline', style: { flexWrap: 'wrap' } }, selected.parameters.map(parameter => {
            const title = recipeText(selected.id, parameter.title)
            return el('label', { key: parameter.id, style: { display: 'flex', flexDirection: 'column', gap: '5px' } },
              title,
              parameter.description ? el('span', { className: 'db-muted', style: { maxWidth: '260px' } }, recipeText(selected.id, parameter.description)) : null,
              parameter.type !== 'color' ? el('span', { className: 'db-muted' }, t('recipes.range', { min: parameter.minimum, max: parameter.maximum })) : null,
              !recipeValuesValid({ parameters: [parameter] }, state.forms.recipeParameters) ? el('span', { className: 'db-error', role: 'alert' }, t('recipes.invalid')) : null,
              parameter.type === 'color' ? el('input', { type: 'color', 'data-field': `recipe-${parameter.id}`, 'aria-label': title,
                value: recipeColorHex(state.forms.recipeParameters[parameter.id]), onChange: event => actions.setRecipeParameter(parameter.id, recipeColorLinear(event.target.value)) })
                : el('input', { className: 'db-input', type: 'number', step: 'any', min: parameter.minimum, max: parameter.maximum,
                  'data-field': `recipe-${parameter.id}`, 'aria-label': title, value: state.forms.recipeParameters[parameter.id],
                  onChange: event => actions.setRecipeParameter(parameter.id, event.target.value === '' ? '' : Number(event.target.value)) }),
            )
          })),
        ) : null,
      )
    }

    function VisualActions({ state, actions }) {
      const projectId = state.activeProjectId, run = state.visualRuns[projectId], work = state.briefWork[projectId]
      const dirty = projectHasUnsavedDrafts(state), disabled = !projectId || !state.briefDrafts[projectId] || run?.busy || work?.saving || work?.uploading || dirty
        || state.busy.editor || state.busy.patch || state.busy.restore
      const choice = reviewSelectionFor(state), scene = state.selected?.scene, selected = choice?.mode === 'selected'
      const stale = choice && choice.baseRevision !== scene?.revision, invalid = selected && !reviewSelectionValid(state, choice)
      return el('div', { className: 'db-card', 'data-visual-actions': true, 'data-review-busy': String(Boolean(run?.busy)) },
        choice ? el('label', { className: 'db-row' }, t('reviewView.title'), el('select', { className: 'db-input', 'data-field': 'review-view-mode', value: choice.mode,
          disabled, onChange: event => actions.setReviewMode(event.target.value) },
          el('option', { value: 'selected', disabled: !state.selectedReviewViewsSupported }, t('reviewView.selected')),
          el('option', { value: 'standard' }, t('reviewView.standard')))) : null,
        selected ? el('div', { 'data-review-selection': choice.baseRevision },
          el('p', { className: 'db-muted' }, t('reviewView.help')),
          Button({ action: 'review-use-images', disabled: disabled || !completedReviewViews(state).length, onClick: actions.useCompletedReviewViews, children: t('reviewView.fromImages') }),
          choice.views.map((view, index) => el('div', { key: view.id, className: 'db-inline', style: { marginTop: '8px', flexWrap: 'wrap' } },
            el('label', { style: { minWidth: 0, flex: '1 1 220px', maxWidth: '100%' } }, t('inspection.camera'), el('select', { className: 'db-input', style: { width: '100%', maxWidth: '100%' }, 'data-field': `review-camera-${index}`, value: view.cameraId, disabled: disabled || stale,
              onChange: event => actions.updateReviewView(index, 'cameraId', event.target.value) },
              !scene.nodes.cameras.some(camera => camera.id === view.cameraId) ? el('option', { value: view.cameraId, disabled: true }, t('inspection.cameraUnavailable', { camera: view.cameraId })) : null,
              scene.nodes.cameras.map(camera => el('option', { key: camera.id, value: camera.id }, camera.id)))),
            el('label', null, t('inspection.frame'), el('input', { type: 'number', className: 'db-input', style: { width: '100px' }, 'data-field': `review-frame-${index}`,
              min: scene.project.frameStart, max: scene.project.frameEnd, step: 1, value: view.frame, disabled: disabled || stale,
              onChange: event => actions.updateReviewView(index, 'frame', event.target.value === '' ? '' : Number(event.target.value)) })),
            Button({ action: `review-remove-${index}`, disabled: disabled || choice.views.length <= 1 || stale, onClick: () => actions.removeReviewView(index), children: t('reviewView.remove') }))),
          el('div', { className: 'db-inline', style: { marginTop: '8px' } },
            Button({ action: 'review-add-view', disabled: disabled || choice.views.length >= 4 || stale, onClick: actions.addReviewView, children: t('reviewView.add') }),
            Button({ action: 'review-reset-views', disabled: Boolean(run?.busy), onClick: actions.resetReviewSelection, children: t('reviewView.reset') })),
          stale ? el('p', { className: 'db-error', role: 'status' }, t('reviewView.stale'))
            : invalid ? el('p', { className: 'db-error', role: 'status' }, t('reviewView.invalid')) : null,
          el('p', { className: 'db-muted' }, t('reviewView.noAutofix'))) : el('div', null,
            el('p', { className: 'db-muted' }, t('brief.reviewCost')), el('p', { className: 'db-muted' }, t('reviewView.standardHelp'))),
        dirty ? el('p', { className: 'db-muted' }, t('brief.pending')) : null,
        el('div', { className: 'db-inline' },
          Button({ action: 'project-review', disabled: disabled || invalid, onClick: () => actions.runVisual('review'), children: t('brief.review') }),
          el('label', null, t('brief.iterations'), el('select', { className: 'db-input', 'data-field': 'review-iterations', value: state.visualIterations[projectId] || 1,
            disabled: disabled || selected, onChange: event => actions.setVisualIterations(Number(event.target.value)) }, [1, 2, 3].map(value => el('option', { key: value, value }, String(value))))),
          Button({ action: 'project-autofix', disabled: disabled || selected, onClick: () => actions.runVisual('autofix'), children: t('brief.autofix') })),
        run?.busy ? el('p', { role: 'status' }, run.mode === 'review' ? t('brief.reviewing') : t('brief.fixing')) : null,
        run?.error ? el('p', { className: 'db-error', role: 'alert', 'data-review-error': true }, run.error) : null,
        run?.result && !run.error ? el('p', { 'data-review-result': run.mode, className: 'db-muted' }, run.mode === 'review'
          ? t('brief.reviewDone', { revision: run.result.revision })
          : t('brief.fixDone', { revision: run.result.run?.finalRevision || run.revision, reason: run.result.run?.stopReason || '—' })) : null)
    }

    function BriefEditor(ctx) {
      const { state, actions } = ctx, projectId = state.activeProjectId, draft = state.briefDrafts[projectId]
      if (!draft) return null
      const work = state.briefWork[projectId] || {}, conflict = draft.baseRevision !== state.selected?.scene?.revision
      const disabled = Boolean(work.saving || state.visualRuns[projectId]?.busy), dirty = briefDirty(draft)
      const assetOf = reference => draft.pendingAssets[reference.assetId] || draft.assets.find(asset => asset.id === reference.assetId)
      const subjects = draft.entities.filter(entity => entity.visible !== false && entity.kind !== 'empty')
      const selectedUnavailable = draft.reviewSubjectId !== null && !subjects.some(entity => entity.id === draft.reviewSubjectId)
      const resolved = draft.reviewSubject
      return el('section', { className: 'db-card', 'data-brief-project': projectId, 'data-brief-base-revision': draft.baseRevision,
        'data-brief-dirty': String(dirty), 'data-brief-conflict': String(conflict) },
        el('h4', null, t('brief.title')),
        el('label', null, t('brief.goal'), el('textarea', { className: 'db-area', 'data-field': 'brief-goal', maxLength: 2000,
          value: draft.goal, disabled, onChange: event => actions.updateBrief('goal', event.target.value) })),
        el('label', { className: 'db-row' }, t('brief.subject'), el('select', { className: 'db-input', 'data-field': 'brief-review-subject', value: draft.reviewSubjectId ?? '', disabled,
          onChange: event => actions.updateBrief('reviewSubjectId', event.target.value || null) },
          el('option', { value: '' }, t('brief.subjectAuto')),
          selectedUnavailable ? el('option', { value: draft.reviewSubjectId, disabled: true }, t('brief.subjectUnavailableOption', { id: draft.reviewSubjectId })) : null,
          subjects.map(entity => el('option', { key: entity.id, value: entity.id }, (entity.tags || []).includes('environment') ? t('brief.subjectEnvironment', { id: entity.id }) : entity.id)))),
        el('p', { className: 'db-muted' }, t('brief.subjectHelp')),
        el('div', { 'data-review-subject-resolution': true, 'data-review-subject-id': resolved?.id || '',
          'data-review-subject-mode': resolved?.mode || '', 'data-review-subject-available': String(resolved?.available === true) },
          el('p', { className: 'db-muted' }, `${t('brief.subjectSaved')}: ${resolved?.id || t('brief.subjectUnknown')}`),
          resolved?.source ? el('p', { className: 'db-muted' }, `${t('brief.subjectReason')}: ${resolved.source}`) : null,
          resolved?.available === false ? el('p', { className: 'db-error', role: 'status' }, t('brief.subjectUnavailable', { reason: resolved.reason || t('brief.subjectUnknown') })) : null),
        el('p', { className: conflict ? 'db-error' : 'db-muted' }, conflict ? t('brief.conflict') : dirty ? t('brief.pending') : t('brief.clean')),
        el('p', { className: 'db-muted' }, t('brief.uploadHelp')),
        el('label', null, t('brief.upload'), el('input', { type: 'file', accept: 'image/png,image/jpeg', multiple: true,
          ...fileChoiceProps(state, actions, 'brief-upload', (event, source) => actions.uploadReferences(event.target.files, source)) })),
        work.uploading ? el('p', { role: 'status' }, t('brief.uploading')) : null,
        el('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '12px', marginTop: '12px' } }, draft.referenceImages.map(reference => {
          const asset = assetOf(reference)
          return el('article', { key: reference.id, className: 'db-card', 'data-reference-id': reference.id, 'data-reference-sha256': reference.sha256 },
            asset?.path ? el('img', { alt: reference.label, src: artifactUrl(`/deepblend/artifacts/${encodeURIComponent(projectId)}/`, { path: asset.path, sha256: reference.sha256 }),
              style: { width: '100%', height: '150px', objectFit: 'contain' } }) : null,
            el('label', null, t('brief.label'), el('input', { className: 'db-input', 'data-field': `reference-${reference.id}-label`, value: reference.label, maxLength: 160, disabled,
              onChange: event => actions.updateBrief('label', event.target.value, reference.id) })),
            el('fieldset', { disabled }, el('legend', null, t('brief.purposes')), REFERENCE_PURPOSES.map(purpose =>
              el('label', { key: purpose, className: 'db-row' }, artisticDimensionLabel(purpose), el('input', { type: 'checkbox', 'data-field': `reference-${reference.id}-${purpose}`, checked: reference.purposes.includes(purpose),
                onChange: event => actions.updateBrief('purposes', event.target.checked ? [...reference.purposes, purpose] : reference.purposes.filter(item => item !== purpose), reference.id) })))),
            el('label', null, t('brief.notes'), el('textarea', { className: 'db-area', style: { minHeight: '64px' }, 'data-field': `reference-${reference.id}-notes`, value: reference.notes || '', maxLength: 1000, disabled,
              onChange: event => actions.updateBrief('notes', event.target.value, reference.id) })),
            Button({ action: `reference-remove:${reference.id}`, disabled: disabled || work.uploading, onClick: () => actions.removeReference(reference.id), children: t('brief.remove') }))
        })),
        dirty && !briefValid(draft) ? el('p', { className: 'db-error', role: 'alert' }, t('brief.invalid')) : null,
        work.error ? el('p', { className: 'db-error', role: 'alert', 'data-brief-error': true }, work.error) : null,
        work.message ? el('p', { role: 'status', 'data-brief-result': true }, work.message) : null,
        el('div', { className: 'db-inline' },
          Button({ action: 'brief-save', disabled: disabled || work.uploading || conflict || !dirty || !briefValid(draft), onClick: actions.saveBrief, children: work.saving ? t('brief.saving') : t('brief.save') }),
          Button({ action: 'brief-reset', disabled: disabled || work.uploading, onClick: actions.resetBrief, children: t('brief.reset') })),
        VisualActions(ctx))
    }

    /** A result line, in the two shapes the panel already used. */
    function placementPreviewNotice(state) {
      const notice = state.notices?.preview
      if (!['assembly-placement', 'camera-fit'].includes(notice?.kind) || notice.projectId !== state.activeProjectId
        || notice.projectsRoot !== state.projectsRoot) return null
      if (notice.kind === 'camera-fit' && notice.revision && lighttableResult(state).artifact?.sourceRevision !== notice.revision)
        return { ...notice, message: t('fit.savedOtherPreview', { revision: notice.revision }) }
      return notice
    }

    function Notice(result, style) {
      if (result === null || result === undefined) return null
      return el('div', {
        'data-result': result.ok ? 'ok' : 'error',
        'data-result-kind': result.kind || undefined,
        className: result.ok ? 'db-notice' : 'db-error',
        role: result.ok ? 'status' : 'alert',
        'aria-live': result.ok ? 'polite' : 'assertive',
        'aria-atomic': 'true',
        style: style || undefined,
      }, result.message)
    }

    function AssemblyEditor(ctx) {
      const { state, actions } = ctx, source = state.selected?.recipeParameters, draft = assemblyDraftFor(state)
      if (!source) return null
      if (source.error) return el('div', { className: 'db-card', 'data-assembly-editor': true },
        el('h4', null, t('assembly.title')), ErrorBox({ error: source.error }))
      if (!source.available || !draft) return null
      const stale = draft.baseRevision !== state.selected.scene.revision
      const otherDirty = projectHasUnsavedDrafts({ ...state, assemblyDrafts: {} })
      const blocked = state.busy.assembly || !draft.attempt && (stale || source.conflicts?.length || otherDirty
        || !previewCameraValid(state, source, draft.previewCameraId))
      return el('div', { className: 'db-card', 'data-assembly-editor': true,
        'data-assembly-base-revision': draft.baseRevision, 'data-assembly-dirty': String(assemblyDirty(draft)) },
        el('h4', null, t('assembly.title')), el('p', { className: 'db-muted' }, t('assembly.help')),
        source.conflicts?.length ? el('div', { className: 'db-error' }, t('assembly.conflict'),
          el('div', { className: 'db-inline' }, [...new Set(source.conflicts.map(conflict => conflict.entityId))].map(entityId =>
            Button({ key: entityId, action: `assembly-conflict:${entityId}`, onClick: () => actions.selectEditorEntity(entityId), children: entityId })))) : null,
        stale ? el('div', { className: 'db-error' }, t('assembly.stale')) : null,
        otherDirty ? el('div', { className: 'db-muted' }, t('assembly.otherDraft')) : null,
        el('div', { className: 'db-grid' }, draft.parameters.map(parameter => el('label', { key: parameter.id },
          recipeText(source.recipe?.id, parameter.title), el('input', { type: 'number', className: 'db-input', 'data-field': `assembly-${parameter.id}`,
            min: parameter.minimum, max: parameter.maximum, step: 'any', value: draft.values[parameter.id],
            disabled: state.busy.assembly || Boolean(draft.attempt), onInput: event => actions.setAssemblyValue(parameter.id, event.currentTarget.value) }))),
          PreviewCameraField({ state, source, field: 'assembly-preview-camera', value: draft.previewCameraId,
            disabled: state.busy.assembly || Boolean(draft.attempt), onChange: actions.setAssemblyPreviewCamera })),
        el('div', { className: 'db-inline db-assembly-actions' }, Button({ action: 'assembly-save', disabled: Boolean(blocked) || assemblyInvalid(draft) || !assemblyDirty(draft),
          onClick: actions.saveAssembly, children: state.busy.assembly ? t('assembly.saving') : draft.attempt ? t('assembly.retry') : t('assembly.save') }),
          Button({ action: 'assembly-reset', disabled: state.busy.assembly, onClick: actions.resetAssembly, children: t('editor.reset') })))
    }

    function AssemblyPlacementEditor(ctx) {
      const { state, actions } = ctx, source = state.selected?.recipeParameters?.placement, draft = placementDraftFor(state)
      if (!source || !state.assemblyPlacementSupported) return null
      if (!source.available) return el('section', { className: 'db-card', 'data-placement-editor': true },
        el('h4', null, t('placement.title')), el('p', { className: 'db-muted' }, t('placement.conflict')))
      if (!draft) return null
      const stale = draft.baseRevision !== state.selected.scene.revision || draft.baseRevision !== state.currentRevision
      const otherDirty = projectHasUnsavedDrafts({ ...state, placementDrafts: {} })
      const busy = state.busy.placement, locked = busy || Boolean(draft.attempt)
      const blocked = busy || !draft.attempt && (stale || otherDirty)
      const number = (id, label, integer = false) => {
        const invalid = placementFieldInvalid(draft, id), errorId = `placement-${draft.projectId}-${id}-error`
        return el('label', { className: 'db-field', key: id }, label,
          el('input', { type: 'number', className: 'db-input', 'data-field': `placement-${id}`, 'aria-label': label,
            value: draft.values[id], min: placementLimits[id][0], max: placementLimits[id][1], step: integer ? 1 : 'any',
            disabled: locked, 'aria-invalid': invalid ? 'true' : undefined, 'aria-describedby': invalid ? errorId : undefined,
            onInput: event => actions.setPlacementValue(id, event.currentTarget.value) }),
          invalid ? el('span', { className: 'db-field-feedback', id: errorId }, t('placement.invalid')) : null)
      }
      return el('section', { className: 'db-card db-placement-editor', 'data-placement-editor': true, 'data-placement-base-revision': draft.baseRevision,
        'aria-busy': busy ? 'true' : undefined },
        el('h4', null, t('placement.title')),
        el('p', { className: 'db-muted' }, t('placement.help', { count: draft.memberEntityIds.length })),
        stale ? el('p', { className: 'db-error' }, t('assembly.stale')) : null,
        otherDirty ? el('p', { className: 'db-muted' }, t('assembly.otherDraft')) : null,
        draft.attempt && !busy ? el('p', { className: 'db-muted', role: 'status' }, t('placement.unconfirmed')) : null,
        el('label', { className: 'db-field' }, t('placement.support'),
          el('select', { className: 'db-input', 'data-field': 'placement-support', 'aria-label': t('placement.support'),
            value: draft.supportEntityId, disabled: locked, onChange: event => actions.setPlacementSupport(event.currentTarget.value) },
            el('option', { value: '' }, t('placement.chooseSupport')), draft.supports.map(entity =>
              el('option', { key: entity.id, value: entity.id }, entity.id)))),
        el('div', { className: 'db-placement-grid' }, number('x', t('placement.x')), number('y', t('placement.y')),
          number('yaw', t('placement.yaw')), number('clearance', t('placement.clearance'))),
        Disclosure(ctx, 'placement-pivot', t('placement.more'), {},
          el('p', { className: 'db-muted' }, t('placement.pivotHelp')),
          el('div', { className: 'db-placement-grid' }, number('z', t('placement.z')),
            ...['X', 'Y', 'Z'].map(axis => number(`pivot${axis}`, t('placement.pivot', { axis }))), number('frame', t('placement.frame'), true))),
        el('p', { className: 'db-muted' }, t('placement.photo')),
        el('div', { className: 'db-inline' },
          Button({ tone: 'primary', action: 'placement-save', disabled: Boolean(blocked) || placementInvalid(draft) || !placementDirty(draft),
            onClick: actions.savePlacement, children: busy ? t('placement.saving') : draft.attempt ? t('placement.retry') : t('placement.save') }),
          busy ? Button({ action: 'placement-cancel', onClick: actions.cancelPlacement, children: t('placement.cancel') })
            : Button({ action: 'placement-reset', onClick: actions.resetPlacement, children: t('editor.reset') })))
    }

    function SceneEditor(ctx) {
      const { state, actions } = ctx, draft = editorDraftFor(state)
      const lastEdit = state.editorLastEdits?.[state.activeProjectId]
      const stackDisclosure = JSON.stringify([state.activeProjectId, draft?.entityId, 'modifiers'])
      const restore = lastEdit ? Button({ action: 'editor-restore', children: t('editor.restore'),
        disabled: state.busy.restore || state.busy.editor || state.currentRevision !== lastEdit.after, onClick: actions.restoreEditor }) : null
      if (!draft) return el('div', { className: 'db-card', 'data-scene-editor': true }, el('h4', null, t('editor.title')), t('editor.choose'), restore)
      const conflict = draft.baseRevision !== state.selected?.scene?.revision
      const disabled = state.busy.editor || conflict
      const dirty = editorDirty(draft), errors = editorErrors(draft)
      const labels = {
        wallThickness: t('editor.wallThickness'),
        baseThickness: t('editor.baseThickness'),
        footRound: t('editor.footRound'),
        handleRadius: t('editor.handleRadius'),
        handleLower: t('editor.handleLower'),
        handleUpper: t('editor.handleUpper'),
        rootRadius: t('editor.rootRadius'),
        rootLength: t('editor.rootLength'),
        rootTension: t('editor.rootTension'),
        sectionSegments: t('editor.sectionSegments'),
        handleSegments: t('editor.handleSegments'),
        rootSegments: t('editor.rootSegments'),
        wallRows: t('editor.wallRows'),
        height: t('editor.depth'), size: t('editor.size'), radius: t('editor.radius'), depth: t('editor.depth'), majorRadius: t('editor.majorRadius'), minorRadius: t('editor.minorRadius'),
        segments: t('editor.segments'), ringCount: t('editor.ringCount'), curveResolution: t('editor.curveResolution'), bevelResolution: t('editor.bevelResolution'),
      }
      const modifierNames = { bevel: t('editor.bevel'), solidify: t('editor.solidify'), array: t('editor.array'), mirror: t('editor.mirror'), boolean: t('editor.boolean'), subdivision: t('editor.subdivision'), surface_scatter: t('editor.surfaceScatter') }
      const numeric = (label, field, value, update, options = {}) => {
        const factor = options.factor ?? 1
        const displayed = Number.isFinite(value) ? Math.round(value * factor * 1e9) / 1e9 : ''
        const invalid = (options.invalid === true || !Number.isFinite(value)) && !disabled && options.disabled !== true
        const errorId = `${draft.projectId}-${draft.entityId}-${field}-error`
        return el('label', { className: 'db-row', key: field }, el('span', null, label), el('span', { className: 'db-number-control' }, el('input', {
          className: 'db-input', type: 'number', 'data-field': field, 'aria-label': label,
          'aria-invalid': invalid ? 'true' : undefined, 'aria-describedby': invalid ? errorId : undefined,
          value: displayed, step: options.step ?? (options.integer ? 1 : 'any'),
          min: options.min, max: options.max, disabled: disabled || options.disabled === true,
          style: { width: '125px' }, onChange: event => update(event.target.value === '' ? null : Number(event.target.value) / factor),
        }), invalid ? el('span', { className: 'db-field-feedback', id: errorId }, options.error || t('editor.invalid', { field: label })) : null))
      }
      const choose = (label, field, value, items, update, off = false) => el('label', { className: 'db-row', key: field }, el('span', null, label), el('select', {
        className: 'db-input', 'data-field': field, value, disabled: disabled || off, style: { maxWidth: '65%' }, onChange: event => update(event.target.value),
      }, items.map(([id, title]) => el('option', { key: id, value: id }, title))))
      const toggle = (label, field, value, update, off = false) => el('label', { className: 'db-row', key: field }, el('span', null, label), el('input', {
        type: 'checkbox', 'data-field': field, checked: value, disabled: disabled || off, onChange: event => update(event.target.checked),
      }))
      const vector = (title, prefix, value, update, factor = 1000, locks = []) => el('div', null, el('strong', null, title),
        EDITOR_AXES.map((axis, index) => numeric(axis.toUpperCase(), `${prefix}-${axis}`, value?.[index], next => update(index, next), { factor, disabled: locks[index] })))
      const geometry = draft.entity.generator
      const halfLapPartners = editorHalfLapPartners(draft)
      const halfLapPartner = editorHalfLapPartner(draft.halfLap, draft.entityId)
      const halfLapRole = draft.halfLap?.upperEntityId === draft.entityId ? 'upper' : 'lower'
      const halfLapEdgeWidth = Object.hasOwn(draft.halfLap || {}, 'edgeWidth') ? draft.halfLap.edgeWidth : 0
      const halfLapOptions = halfLapPartners.map(entity => [entity.id, entity.id])
      if (halfLapPartner && !halfLapPartners.some(entity => entity.id === halfLapPartner)) halfLapOptions.push([halfLapPartner, halfLapPartner])
      const slotIntent = halfLapPreviewIntent(state, draft)
      const slotWork = slotIntent && state.halfLapPreview?.key === slotIntent.key ? state.halfLapPreview : null
      const slotResult = slotWork?.result
      const uvPartner = state.timberUvPreviewSupported ? editorTimberUvPartner(draft) : null
      const uvScene = state.selected?.scene
      const uvIntent = timberUvPreviewIntent(state, draft)
      const uvWork = uvIntent && state.timberUvPreview?.key === uvIntent.key ? state.timberUvPreview : null
      const uvResult = uvWork?.result
      const apply = Button({ action: 'editor-apply', tone: 'primary',
        disabled: disabled || !dirty || errors.length > 0 || slotWork?.busy === true || uvWork?.busy === true, onClick: actions.applyEditor, children: t('editor.apply') })
      const geometryField = key => {
        const bounds = generatorIntegerBounds(geometry, key)
        if (key === 'rootTension') return numeric(labels[key], `editor-generator-${key}`, geometry[key],
          value => actions.updateEditor('generator', [key], value), { factor: 1, min: 1, max: 2.5, step: .05 })
        return numeric(labels[key], `editor-generator-${key}`, geometry[key], value => actions.updateEditor('generator', [key], value), {
          factor: bounds ? 1 : 1000, integer: Boolean(bounds), min: bounds?.[0], max: bounds?.[1], step: bounds?.[2],
        })
      }
      const points = (key, title) => {
        const rows = geometry[key].map((point, index) => {
          const cells = point.map((value, axis) => el('td', { key: axis }, numeric(
            key === 'profile' ? ['R', 'Z'][axis] : EDITOR_AXES[axis].toUpperCase(),
            `editor-generator-${key}-${index}-${axis}`, value,
            next => actions.updateEditor('generator', [key, index, axis], next), { factor: 1000 })))
          const controls = el('td', null,
            Button({ action: `editor-${key}-${index}-up`, disabled: disabled || index === 0, children: t('editor.up'), onClick: () => actions.editEditorList(key, index, 'up') }),
            Button({ action: `editor-${key}-${index}-down`, disabled: disabled || index === geometry[key].length - 1, children: t('editor.down'), onClick: () => actions.editEditorList(key, index, 'down') }),
            Button({ action: `editor-${key}-${index}-remove`, disabled: disabled || geometry[key].length <= (geometry.pathClosed || geometry.closedProfile ? 3 : 2), children: t('editor.remove'), onClick: () => actions.editEditorList(key, index, 'remove') }))
          return el('tr', { key: index }, el('td', null, String(index + 1)), cells, controls)
        })
        return el('div', { style: { overflowX: 'auto', maxHeight: '320px', overflowY: 'auto', marginTop: '10px' } },
          el('strong', null, title), el('table', { className: 'db-table', 'data-editor-points': key }, el('tbody', null, rows)),
          Button({ action: `editor-${key}-add`, disabled: disabled || geometry[key].length >= 128, children: t('editor.addPoint'), onClick: () => actions.editEditorList(key, 0, 'add') }))
      }
      const material = draft.material.definition, parameters = material?.parameters || {}
      const parts = draft.original.assetParts || [], part = parts.find(item => item.partId === draft.material.partId)
      const affected = draft.entities.filter(entity => entity.materialId === draft.material.id
        || entity.materialBindings?.some(binding => binding.materialId === draft.material.id)
        || entity.assetParts?.some(item => item.materialSlots?.some(slot => slot.materialId === draft.material.id))).map(entity => entity.id)
      const canModify = draft.entity.kind === 'generator' || (draft.entity.kind === 'asset-instance' && parts.length === 1)
      const measured = state.geometryMeasurements?.[editorKey(draft.projectId, draft.entityId)] || {}
      const frame = Object.hasOwn(measured, 'frame') ? measured.frame : state.selected.scene.project.frameStart, receipt = measured.receipt
      const measurementCurrent = measured.projectsRoot === state.projectsRoot && receipt?.sourceRevision === state.selected.scene.revision && receipt.sourceDigest === state.selected.scene.digest && receipt.frame === frame
      const object = measurementCurrent ? receipt.objects[0] : null
      const unavailableReason = { 'viewport-disabled': t('geometry.viewport-disabled'), 'not-mesh': t('geometry.not-mesh'),
        'empty-or-invalid-geometry': t('geometry.empty-or-invalid-geometry') }[object?.unavailableReason]
      return el('div', { className: 'db-card', 'data-scene-editor': true, 'data-editor-entity': draft.entityId, 'data-editor-project': draft.projectId,
        'data-editor-base-revision': draft.baseRevision, 'data-editor-dirty': String(dirty), 'data-editor-conflict': String(conflict) },
        el('h4', null, `${t('editor.title')} · ${draft.entityId}`),
        el('div', { className: conflict ? 'db-error' : 'db-muted' }, conflict ? t('editor.conflict') : dirty ? t('editor.pending') : t('editor.clean')),
        el('div', { className: 'db-card', 'data-native-geometry': true },
          el('h4', null, t('geometry.title')), el('p', { className: 'db-muted' }, t('geometry.help')),
          dirty ? el('p', { className: 'db-muted' }, t('geometry.draft')) : null,
          el('label', { className: 'db-row' }, t('geometry.frame'), el('input', { className: 'db-input', type: 'number',
            'data-field': 'geometry-frame', 'aria-label': t('geometry.frame'), value: frame ?? '', min: state.selected.scene.project.frameStart,
            max: state.selected.scene.project.frameEnd, step: 1, disabled: measured.busy, style: { width: '125px' },
            onChange: event => actions.setGeometryFrame(event.target.value === '' ? null : Number(event.target.value)) })),
          Button({ action: 'geometry-measure', children: measured.busy ? t('geometry.busy') : t('geometry.measure'),
            disabled: disabled || measured.busy || !Number.isSafeInteger(frame) || frame < state.selected.scene.project.frameStart || frame > state.selected.scene.project.frameEnd,
            onClick: actions.measureGeometry }),
          measured.busy ? Button({ action: 'geometry-cancel', children: t('geometry.cancel'), onClick: actions.cancelGeometry }) : null,
          measured.error ? el('div', { className: 'db-error', role: 'alert' }, measured.error) : null,
          receipt && !measurementCurrent ? el('p', { className: 'db-muted' }, t('geometry.stale')) : null,
          object ? el('div', { 'data-measured-revision': receipt.sourceRevision, 'data-measured-frame': receipt.frame },
            el('p', { className: 'db-muted' }, t('geometry.source', { revision: receipt.sourceRevision, frame: receipt.frame })),
            object.available ? [el('div', { className: 'db-inline', 'data-native-spans': true }, object.worldAxisExtentMm.map((value, axis) =>
              el('span', { key: axis }, `${['X','Y','Z'][axis]}: ${Number(value.toFixed(3))} mm`))),
              el('p', { className: 'db-muted' }, t('geometry.mesh', { vertices: object.vertexCount, faces: object.polygonCount }))]
              : el('p', null, t('geometry.unavailable', { reason: unavailableReason }))) : null),
        el('div', { className: 'db-grid', style: { marginTop: '12px' } },
          el('div', { className: 'db-card' },
            vector(t('editor.position'), 'editor-location', draft.entity.transform.location, (axis, value) => actions.updateEditor('transform', ['location', axis], value), 1000,
              EDITOR_AXES.map(axis => editorTrackLocked(draft, 'entity', draft.entityId, `location.${axis}`))),
            vector(t('editor.rotation'), 'editor-rotation', draft.entity.transform.rotationEuler, (axis, value) => actions.updateEditor('transform', ['rotationEuler', axis], value), 180 / Math.PI,
              EDITOR_AXES.map(axis => editorTrackLocked(draft, 'entity', draft.entityId, `rotationEuler.${axis}`))),
            draft.tracks.some(track => track.targetKind === 'entity' && track.targetId === draft.entityId) ? el('p', { className: 'db-muted' }, t('editor.animated')) : null),
          draft.entity.kind === 'generator' ? el('div', { className: 'db-card' }, el('h4', null, t('editor.geometry')),
            geometry ? [
              el('strong', { key: 'shape' }, geometry.shape === 'handled_cup' ? t('editor.handledCup') : geometry.shape === 'mesh' ? t('editor.mesh') : geometry.shape),
              geometry.shape === 'mesh' ? [el('p', { className: 'db-muted', key: 'mesh-counts' }, t('editor.meshCounts', { vertices: geometry.vertices?.length ?? 0, faces: geometry.faces?.length ?? 0 })),
                toggle(t('editor.smoothSurface'), 'editor-generator-smooth', Boolean(geometry.smooth), value => actions.updateEditor('generator', ['smooth'], value)),
                el('fieldset', { key: 'uv', 'data-uv-editor': true, disabled, style: { border: 0, padding: 0, margin: '16px 0' } },
                  el('legend', null, t('editor.uv.title')),
                  el('p', { className: 'db-muted' }, geometry.faceUvs ? t('editor.uv.saved') : t('editor.uv.automatic')),
                  toggle(t('editor.uv.project'), 'editor-uv-project', draft.uvProjection != null,
                    value => actions.updateEditor('uvProjection', [], value ? { quarterTurns: 0, scale: 1 } : null)),
                  draft.uvProjection ? [
                    uvPartner ? toggle(t('editor.uv.includePartner', { name: uvPartner.name || uvPartner.id }), 'editor-uv-partner',
                      draft.uvProjection.includePartner === true, value => actions.updateEditor('uvProjection', ['includePartner'], value)) : null,
                    el('p', { className: 'db-muted', key: 'uv-help' }, t('editor.uv.help')),
                    choose(t('editor.uv.direction'), 'editor-uv-quarterTurns', String(draft.uvProjection.quarterTurns),
                      [0, 1, 2, 3].map(turn => [String(turn), `${turn * 90}°`]), value => actions.updateEditor('uvProjection', ['quarterTurns'], Number(value))),
                    numeric(t('editor.uv.scale'), 'editor-uv-scale', draft.uvProjection.scale,
                      value => actions.updateEditor('uvProjection', ['scale'], value), { min: 0.0001, max: 10000, step: 0.1,
                        invalid: draft.uvProjection.scale < 0.0001 || draft.uvProjection.scale > 10000,
                        error: t('editor.uv.scaleInvalid') }),
                    el('p', { className: 'db-muted', key: 'uv-scale-help' }, t('editor.uv.scaleHelp')),
                    draft.uvProjection.includePartner && uvPartner ? [
                      uvScene?.nodes.cameras?.length > 1 ? choose(t('editor.uv.previewCamera'), 'editor-uv-camera',
                        timberUvPreviewCamera(uvScene, draft)?.id, uvScene.nodes.cameras.map(camera => [camera.id, camera.name || camera.id]),
                        value => actions.updateEditor('uvProjection', ['cameraId'], value)) : null,
                      TimberUvPreview({ work: uvWork, apply, disabled: disabled || !uvIntent || state.halfLapPreview?.busy === true
                        || (state.timberUvPreview?.kind === 'asset' && state.timberUvPreview.busy), actions }),
                    ] : null,
                  ] : null),
                halfLapOptions.length ? el('fieldset', { key: 'half-lap', 'data-half-lap-editor': true, disabled, style: { border: 0, padding: 0, margin: '16px 0' } },
                  el('legend', null, t('editor.halfLap.title')),
                  el('p', { className: 'db-muted' }, t('editor.halfLap.help')),
                  choose(t('editor.halfLap.partner'), 'editor-half-lap-partner', halfLapPartner,
                    [['', t('editor.halfLap.none')], ...halfLapOptions], partner => actions.setEditorHalfLap(partner, halfLapRole)),
                  halfLapPartner ? choose(t('editor.halfLap.role'), 'editor-half-lap-role', halfLapRole,
                    [['lower', t('editor.halfLap.lower')], ['upper', t('editor.halfLap.upper')]], role => actions.setEditorHalfLap(halfLapPartner, role)) : null,
                  halfLapPartner ? numeric(t('editor.halfLap.edgeWidth'), 'editor-half-lap-edge-width', halfLapEdgeWidth,
                    actions.setEditorHalfLapWidth, { factor: 1000, min: 0, max: 5, step: .05,
                      invalid: halfLapEdgeWidth < 0 || halfLapEdgeWidth > .005, error: t('editor.halfLap.edgeInvalid') }) : null,
                  halfLapPartner ? el('p', { className: 'db-muted', key: 'edge-width-help' }, t('editor.halfLap.edgeHelp')) : null,
                  slotIntent ? HalfLapPreview({ slotWork, apply: uvResult ? null : apply, disabled: disabled || state.timberUvPreview?.busy === true, actions }) : null) : null] : null,
              el('p', { className: 'db-muted', key: 'local-size' }, t('editor.localDimensions', { scale: (draft.entity.transform.scale || [1, 1, 1]).join(' × ') })),
              geometry.shape === 'rounded_box' ? el('p', { className: 'db-muted', key: 'rounded' }, t('editor.roundedRequired')) : null,
              geometry.shape === 'handled_cup' ? el('p', { className: 'db-muted', key: 'cup-help' }, t('editor.cupHelp')) : null,
              ...(GENERATOR_FIELDS[geometry.shape] || []).filter(key => !(key === 'size' && geometry.dimensions !== undefined)
                && (geometry.shape !== 'handled_cup' || !CUP_ADVANCED_FIELDS.includes(key))).map(geometryField),
              ...(geometry.dimensions !== undefined ? [t('editor.boxWidth'), t('editor.boxDepth'), t('editor.boxHeight')].map((label, index) => numeric(
                label, `editor-generator-dimensions-${EDITOR_AXES[index]}`, geometry.dimensions[index],
                value => actions.updateEditor('generator', ['dimensions', index], value), { factor: 1000, min: Number.MIN_VALUE })) : []),
              geometry.shape === 'handled_cup' ? el('details', { key: 'cup-advanced' },
                el('summary', null, t('editor.cupAdvanced')), ...CUP_ADVANCED_FIELDS.map(geometryField)) : null,
              toggle(t('editor.bevel'), 'editor-generator-bevel', Boolean(geometry.bevel), value => actions.updateEditor('generator', ['bevel'], value ? { width: 0.001, segments: 3 } : undefined), geometry.shape === 'rounded_box'),
              geometry.bevel ? numeric(t('editor.width'), 'editor-generator-bevel-width', editorNumberDefault(geometry.bevel.width, 0.01), value => actions.updateEditor('generator', ['bevel', 'width'], value), { factor: 1000, min: 0 }) : null,
              geometry.bevel ? numeric(t('editor.bevelSegments'), 'editor-generator-bevel-segments', editorNumberDefault(geometry.bevel.segments, 3), value => actions.updateEditor('generator', ['bevel', 'segments'], value), { integer: true, min: 1, max: 16 }) : null,
              geometry.shape === 'lathe' ? toggle(t('editor.closed'), 'editor-generator-closedProfile', geometry.closedProfile === true, value => actions.updateEditor('generator', ['closedProfile'], value)) : null,
              geometry.shape === 'curve' ? toggle(t('editor.closed'), 'editor-generator-pathClosed', geometry.pathClosed === true, value => actions.updateEditor('generator', ['pathClosed'], value)) : null,
              ['lathe', 'curve'].includes(geometry.shape) ? toggle(t('editor.cap'), 'editor-generator-capEnds', geometry.capEnds !== false, value => actions.updateEditor('generator', ['capEnds'], value)) : null,
              geometry.shape === 'curve' ? choose(t('editor.interpolation'), 'editor-generator-pathInterpolation', geometry.pathInterpolation || 'poly', [['poly', t('editor.poly')], ['bezier', t('editor.bezier')]], value => actions.updateEditor('generator', ['pathInterpolation'], value)) : null,
              geometry.profile ? points('profile', t('editor.profile')) : null,
              geometry.path ? points('path', t('editor.path')) : null,
            ] : t('editor.unavailable')) : null,
          draft.entity.kind !== 'empty' ? el('div', { className: 'db-card' }, el('h4', null, t('editor.material')),
            draft.entity.kind === 'asset-instance' ? [
              el('p', { className: 'db-muted', key: 'asset-notice' }, t('editor.assetNotice')),
              choose(t('editor.material'), 'editor-material-target', draft.material.target, [['entity', t('editor.assetWhole')], ...(parts.length ? [['part', t('editor.assetPart')], ['slot', t('editor.assetSlot')]] : [])], value => actions.updateEditor('material', ['target'], value)),
              parts.length === 0 ? el('p', { className: 'db-muted', key: 'missing-parts' }, t('editor.noParts')) : null,
              draft.material.target !== 'entity' ? choose(t('editor.part'), 'editor-material-part', draft.material.partId, [['', '—'], ...parts.map(item => [item.partId, item.partId])], value => actions.updateEditor('material', ['partId'], value)) : null,
              draft.material.target === 'slot' ? choose(t('editor.slot'), 'editor-material-slot', draft.material.slotIndex, [['', '—'], ...(part?.sourceMaterialSlots || []).map(slot => [String(slot.index), `${slot.index} · ${slot.materialName || '—'}`])], value => actions.updateEditor('material', ['slotIndex'], value)) : null,
            ] : null,
            choose(t('editor.material'), 'editor-material-id', draft.material.id, [['', t('editor.keepMaterial')], ...draft.materials.map(item => [item.id, item.id])], value => actions.updateEditor('material', ['id'], value)),
            material ? [
              choose(t('editor.material'), 'editor-material-scope', draft.material.scope, [['local', t('editor.local')], ['shared', t('editor.shared')]], value => actions.updateEditor('material', ['scope'], value)),
              draft.material.scope === 'shared' ? el('p', { className: 'db-muted', 'data-editor-affected': true, key: 'affected' }, t('editor.affected', { targets: affected.join(', ') || '—' })) : null,
              el('label', { className: 'db-row', key: 'color' }, t('editor.color'), el('input', { className: 'db-input', type: 'color', 'data-field': 'editor-material-color',
                disabled: disabled || editorMaterialLocked(draft, 'baseColor'), value: recipeColorHex((parameters.baseColor || [0.8, 0.8, 0.8]).slice(0, 3)),
                onChange: event => actions.updateEditor('material', ['definition', 'parameters', 'baseColor'], [...recipeColorLinear(event.target.value), parameters.baseColor?.[3] ?? 1]) })),
              numeric(t('editor.roughness'), 'editor-material-roughness', editorNumberDefault(parameters.roughness, material.shader === 'glass' ? 0.05 : 0.5), value => actions.updateEditor('material', ['definition', 'parameters', 'roughness'], value), { min: 0, max: 1, disabled: editorMaterialLocked(draft, 'roughness') }),
              el('fieldset', { className: 'db-card', 'data-texture-editor': true, disabled: disabled || editorTextureLocked(draft) },
                el('legend', null, t('editor.texture.surface')),
                choose(t('editor.texture.pattern'), 'editor-texture-type', material.texture?.type || '',
                  [['', t('editor.texture.noTexture')], ['noise', t('editor.texture.noise')], ['wave', t('editor.texture.wave')], ['voronoi', t('editor.texture.voronoi')]],
                  value => actions.updateEditor('material', ['definition', 'texture'], value ? { ...(material.texture || { scale: 20, bump: 0.01 }), type: value } : undefined)),
                material.texture ? [
                  choose(t('editor.texture.coordinates'), 'editor-texture-coordinates', material.texture.coordinates || 'object',
                    [['object', t('editor.texture.objectCoordinates')], ['uv', t('editor.texture.uvCoordinates')]], value => {
                      const texture = editorClone(material.texture); texture.coordinates = value
                      if (value !== 'uv') delete texture.uvMap
                      actions.updateEditor('material', ['definition', 'texture'], texture)
                    }),
                  material.texture.coordinates === 'uv' ? el('label', { className: 'db-row' }, el('span', null, t('editor.texture.uvMap')), el('input', {
                    className: 'db-input', type: 'text', style: { maxWidth: '65%' }, 'data-field': 'editor-texture-uvMap', value: material.texture.uvMap ?? '',
                    onChange: event => actions.updateEditor('material', ['definition', 'texture', 'uvMap'], event.target.value === '' ? undefined : event.target.value),
                  })) : null,
                  numeric(t('editor.texture.density'), 'editor-texture-scale', material.texture.scale,
                    value => actions.updateEditor('material', ['definition', 'texture', 'scale'], value), { min: Number.MIN_VALUE }),
                  el('div', null, el('strong', null, t('editor.texture.stretch')), EDITOR_AXES.map((axis, index) =>
                    numeric((material.texture.coordinates === 'uv' ? ['U', 'V', 'W'][index] : axis.toUpperCase()), 'editor-texture-stretch-' + axis, editorNumberDefault(material.texture.stretch?.[index], 1),
                      value => { const stretch = [...(material.texture.stretch || [1, 1, 1])]; stretch[index] = value; actions.updateEditor('material', ['definition', 'texture', 'stretch'], stretch) }, { min: Number.MIN_VALUE }))),
                  ...[['detail', t('editor.texture.detail'), 0, 16], ['distortion', t('editor.texture.distortion'), 0, undefined], ['bump', t('editor.texture.bump'), 0, 1], ['roughnessVariation', t('editor.texture.roughnessVariation'), 0, 1], ['colorVariation', t('editor.texture.colorVariation'), 0, 1]].map(([key, label, min, max]) =>
                    numeric(label, 'editor-texture-' + key, material.texture[key],
                      value => actions.updateEditor('material', ['definition', 'texture', key], value === null ? undefined : value), { min, max })),
                  el('p', { className: 'db-muted' }, t('editor.texture.textureHelp')),
                ] : null),
              editorTextureLocked(draft) ? el('p', { className: 'db-muted', 'data-texture-locked': true }, t('editor.texture.textureLocked')) : null,
              editorMaterialLocked(draft, 'baseColor') || editorMaterialLocked(draft, 'roughness') ? el('p', { className: 'db-muted', key: 'maps' }, t('editor.mapDriven')) : null,
            ] : null) : null),
        draft.entity.kind !== 'empty' ? el('details', { key: stackDisclosure, 'data-disclosure': stackDisclosure, open: state.disclosures?.[stackDisclosure] ?? true,
          onToggle: event => actions.setDisclosure(stackDisclosure, event.currentTarget.open), className: 'db-card' }, el('summary', null, t('editor.operations')),
          el('p', { className: 'db-muted' }, t('editor.stackNotice')),
          !canModify ? el('p', { className: 'db-muted' }, t('editor.unavailable')) : null,
          draft.entity.modifiers.map((modifier, index) => {
            const prefix = `editor-modifier-${index}`, update = (key, value) => actions.updateEditor('modifiers', [index, ...key], value)
            return el('fieldset', { key: index, disabled: disabled || !canModify, className: 'db-card', 'data-modifier-index': index },
              el('legend', null, `${index + 1}. ${modifierNames[modifier.type] || modifier.type}`),
              modifier.type === 'bevel' ? [numeric(t('editor.width'), `${prefix}-width`, modifier.width, value => update(['width'], value), { factor: 1000 }),
                numeric(t('editor.bevelSegments'), `${prefix}-segments`, editorNumberDefault(modifier.segments, 4), value => update(['segments'], value), { integer: true, min: 1, max: 16 }),
                numeric(t('editor.angle'), `${prefix}-angle`, editorNumberDefault(modifier.angle, 30), value => update(['angle'], value), { min: 0, max: 180 }),
                choose(t('editor.miterInner'), `${prefix}-miterInner`, modifier.miterInner ?? 'arc', [['arc', t('editor.miterArc')], ['sharp', t('editor.miterSharp')]], value => update(['miterInner'], value)),
                el('p', { className: 'db-muted', 'data-miter-help': true }, t('editor.miterHelp'))] : null,
              modifier.type === 'solidify' ? [numeric(t('editor.thickness'), `${prefix}-thickness`, modifier.thickness, value => update(['thickness'], value), { factor: 1000 }),
                numeric(t('editor.offset'), `${prefix}-offset`, editorNumberDefault(modifier.offset, -1), value => update(['offset'], value), { min: -1, max: 1 })] : null,
              modifier.type === 'array' ? [numeric(t('editor.count'), `${prefix}-count`, modifier.count, value => update(['count'], value), { integer: true, min: 2, max: 64 }),
                vector(t('editor.spacing'), `${prefix}-offset`, modifier.offset, (axis, value) => update(['offset', axis], value))] : null,
              modifier.type === 'mirror' ? [choose(t('editor.axis'), `${prefix}-axis`, modifier.axis, EDITOR_AXES.map(axis => [axis, axis.toUpperCase()]), value => update(['axis'], value)),
                toggle(t('editor.merge'), `${prefix}-merge`, modifier.merge !== false, value => update(['merge'], value))] : null,
              modifier.type === 'subdivision' ? [numeric(t('editor.subdivisionLevels'), `${prefix}-levels`, modifier.levels, value => update(['levels'], value), { integer: true, min: 1, max: 3 }),
                choose(t('editor.subdivisionScheme'), `${prefix}-scheme`, modifier.scheme ?? 'catmull-clark', [['catmull-clark', t('editor.roundSurface')], ['simple', t('editor.keepShape')]], value => update(['scheme'], value)),
                toggle(t('editor.keepCorners'), `${prefix}-boundaryMode`, modifier.boundaryMode === 'preserve-corners', value => update(['boundaryMode'], value ? 'preserve-corners' : 'all'))] : null,
              modifier.type === 'boolean' ? [choose(t('editor.boolean'), `${prefix}-operation`, modifier.operation, [['union', t('editor.union')], ['difference', t('editor.difference')], ['intersect', t('editor.intersect')]], value => update(['operation'], value)),
                choose(t('editor.operand'), `${prefix}-targetEntityId`, modifier.targetEntityId, [['', '—'], ...draft.entities.filter(item => item.id !== draft.entityId && item.kind !== 'empty').map(item => [item.id, item.id])], value => update(['targetEntityId'], value))] : null,
              modifier.type === 'surface_scatter' ? [
                ...[['targetEntityIds', t('editor.scatterTargets')], ['anchorVertexIndices', t('editor.scatterAnchors')]].map(([key, label]) => el('label', { className: 'db-row' }, el('span', null, label), el('input', {
                  className: 'db-input', type: 'text', 'data-field': `${prefix}-${key}`, value: (modifier[key] || []).join(', '),
                  onChange: event => update([key], event.target.value.trim() === '' ? [] : event.target.value.split(',').map(value => key === 'targetEntityIds' ? value.trim() : value.trim() === '' ? NaN : Number(value.trim()))),
                }))),
                numeric(t('editor.count'), `${prefix}-count`, modifier.count, value => update(['count'], value), { integer: true, min: 1, max: 512 }),
                numeric(t('editor.scatterSeed'), `${prefix}-seed`, modifier.seed ?? 0, value => update(['seed'], value), { integer: true, min: 0, max: 2147483647 }),
                numeric(t('editor.scatterDepth'), `${prefix}-embedDepthMm`, modifier.embedDepthMm ?? 5, value => update(['embedDepthMm'], value), { min: Number.MIN_VALUE, max: 100 }),
                ...[t('editor.scatterScaleMin'), t('editor.scatterScaleMax')].map((label, axis) => numeric(label, `${prefix}-scaleRange-${axis}`, modifier.scaleRange?.[axis] ?? 1,
                  value => { const range = [...(modifier.scaleRange || [1, 1])]; range[axis] = value; update(['scaleRange'], range) }, { min: .05, max: 20 })),
                numeric(t('editor.scatterUp'), `${prefix}-upwardBias`, modifier.upwardBias ?? 0, value => update(['upwardBias'], value), { min: 0, max: 1 }),
                el('p', { className: 'db-muted', 'data-scatter-help': true }, t('editor.scatterHelp'))] : null,
              el('div', { className: 'db-inline' },
                Button({ action: `${prefix}-up`, disabled: disabled || !canModify || index === 0, children: t('editor.up'), onClick: () => actions.editEditorList('modifiers', index, 'up') }),
                Button({ action: `${prefix}-down`, disabled: disabled || !canModify || index === draft.entity.modifiers.length - 1, children: t('editor.down'), onClick: () => actions.editEditorList('modifiers', index, 'down') }),
                Button({ action: `${prefix}-remove`, disabled: disabled || !canModify, children: t('editor.remove'), onClick: () => actions.editEditorList('modifiers', index, 'remove') })))
          }),
          el('div', { className: 'db-inline' }, Object.entries(modifierNames).map(([type, name]) => Button({ action: `editor-modifier-add-${type}`, disabled: disabled || !canModify || draft.entity.modifiers.length >= 8,
            children: t('editor.add', { name }), onClick: () => actions.editEditorList('modifiers', 0, 'add', type) })))) : null,
        errors.length ? el('div', { className: 'db-error', 'data-editor-errors': true }, errors.join(' ')) : null,
        el('div', { className: 'db-inline db-editor-actions' }, slotResult || uvResult ? null : apply,
          Button({ action: 'editor-reset', disabled: state.busy.editor, onClick: actions.resetEditor, children: t('editor.reset') }),
          Button({ action: 'editor-review-subject', disabled: disabled || draft.entity.visible === false || draft.entity.kind === 'empty'
            || state.briefWork[state.activeProjectId]?.saving || state.visualRuns[state.activeProjectId]?.busy,
            onClick: () => actions.setReviewSubject(draft.entityId), children: t('brief.subjectShortcut') }), restore))
    }

    function TimberUvPreview({ work, apply, disabled, actions, asset = false }) {
      const result = work?.result
      const action = asset ? 'asset-timber-uv-preview' : 'timber-uv-preview'
      return el('div', { key: 'uv-preview', [`data-${action}`]: result ? 'ready' : work?.busy ? 'loading' : work?.error ? 'error' : 'idle',
        'aria-busy': work?.busy === true },
        el('div', { className: 'db-inline' },
          Button({ action, disabled: disabled || work?.busy === true,
            children: work?.busy ? t('editor.uv.previewBusy') : t('editor.uv.preview'),
            onClick: asset ? actions.previewAssetTimberUv : actions.previewTimberUv }),
          work?.busy ? Button({ action: `${action}-cancel`, children: t('geometry.cancel'), onClick: actions.cancelTimberUvPreview }) : null),
        result ? el('figure', { style: { margin: '12px 0' } },
          el('img', { src: `data:image/png;base64,${result.image.pngBase64}`, alt: t('editor.uv.previewImage'),
            width: result.image.width, height: result.image.height, style: { display: 'block', width: '100%', height: 'auto' } }),
          el('figcaption', { className: 'db-muted', role: 'status', style: { overflowWrap: 'anywhere' } },
            t('editor.uv.previewCaption', { camera: result.cameraId, frame: result.frame }))) : null,
        result ? apply : null,
        work?.error ? el('p', { className: 'db-error', role: 'alert' }, t('editor.uv.previewError', { message: work.error })) : null)
    }

    function HalfLapPreview({ slotWork, apply, disabled, actions }) {
      const result = slotWork?.result
      const picture = (role, caption, label) => el('figure', { style: { margin: '12px 0' } },
        el('figcaption', { className: 'db-muted', style: { overflowWrap: 'anywhere' } }, caption),
        el('img', { src: `data:image/png;base64,${result[role].pngBase64}`, alt: label, width: 480, height: 320,
          'data-half-lap-slot': role, style: { display: 'block', width: '100%', height: 'auto', marginTop: '4px' } }))
      return el('div', { 'data-half-lap-inspection': result ? 'ready' : slotWork?.busy ? 'loading' : slotWork?.error ? 'error' : 'idle',
        'aria-busy': slotWork?.busy === true, style: { marginTop: '12px' } },
      result ? [
        el('p', { key: 'draft', className: 'db-muted', role: 'status' }, result.sample === 'partial' ? t('editor.halfLap.partial') : t('editor.halfLap.full')),
        el('p', { key: 'count', className: 'db-muted' }, t('editor.halfLap.count', { count: result.crossings, partial: result.partialCrossings })),
        el('div', { key: 'faces' },
          picture('lower', t('editor.halfLap.lowerPart', { name: result.joint.lowerEntityId }), t('editor.halfLap.lowerFace')),
          picture('upper', t('editor.halfLap.upperPart', { name: result.joint.upperEntityId }), t('editor.halfLap.upperFace'))),
        apply,
      ] : [
        el('div', { key: 'actions', className: 'db-inline' },
          Button({ action: 'half-lap-preview', disabled: disabled || slotWork?.busy === true,
            children: slotWork?.busy ? t('editor.halfLap.inspecting') : t('editor.halfLap.inspect'), onClick: actions.previewHalfLap }),
          slotWork?.busy ? Button({ action: 'half-lap-preview-cancel', children: t('geometry.cancel'), onClick: actions.cancelHalfLapPreview }) : null),
        slotWork?.error ? el('p', { key: 'error', className: 'db-error', role: 'alert' }, t('editor.halfLap.inspectError', { message: slotWork.error })) : null,
      ])
    }

    /** 场景树: the Scene Tree of the revision in view. */
    function AssetsView({ state, actions }) {
      const projectId = state.activeProjectId, library = state.assetLibraries?.[projectId], work = state.assetWork?.[projectId] || {}
      const draft = state.assetDrafts?.[projectId], busy = Boolean(work.busy), limits = library?.limits, bundle = state.assetBundleSelections?.[projectId]
      const conflict = Boolean(draft && draft.baseRevision !== state.selected?.scene?.revision)
      const sizeText = (dimensions, scale = 1) => Array.isArray(dimensions) && dimensions.length === 3 && Number.isFinite(scale) && scale > 0
        && dimensions.every(value => Number.isFinite(value) && value >= 0 && Number.isFinite(value * scale))
        ? dimensions.map(value => Number((value * scale).toPrecision(6))).join(' × ') : null
      const update = (field, value) => actions.updateAsset(field, value)
      const text = (label, field, value, change, extra = {}) => el('label', { className: 'db-row' }, label,
        el('input', { className: 'db-input', 'aria-label': label, 'data-field': field, value, disabled: busy, onChange: event => change(event.target.value), ...extra }))
      const number = (label, field, value, change, extra = {}) => text(label, field, value === null ? '' : value, value => change(value === '' ? null : Number(value)), { type: 'number', step: 'any', ...extra })
      const choose = (label, field, value, entries, change) => el('label', { className: 'db-row' }, label,
        el('select', { className: 'db-input', 'aria-label': label, 'data-field': field, value, disabled: busy, onChange: event => change(event.target.value) },
          entries.map(([id, name]) => el('option', { value: id, key: id }, name))))
      const check = (label, field, value, change, inline = false) => el('label', {
        className: 'db-row', ...(inline ? { style: { flexWrap: 'nowrap', overflowWrap: 'anywhere' } } : {}),
      }, el('input', { type: 'checkbox', 'data-field': field, checked: value, disabled: busy,
        onChange: event => change(event.target.checked) }), label)
      const vector = (name, field, values, factor) => el('div', { className: 'db-inline' }, EDITOR_AXES.map((axis, index) => number(`${name} ${axis}`, `asset-${field}-${axis}`,
        values[index] === null ? '' : values[index] * factor, value => { const next = [...values]; next[index] = value === null ? null : value / factor; update(field, next) })))
      let editor, material, partner, part, error, affected = []
      if (draft) {
        error = draft.uvProjection && !state.timberUvPreviewSupported ? t('assets.rebuildUvUnavailable') : assetDraftError(draft)
        if (draft.kind === 'image') {
          editor = assetEditor(draft); material = editor?.material.definition
          partner = pairedAssetEditor(draft, editor)
          part = editor?.original.assetParts?.find(item => item.partId === draft.partId)
          affected = draft.scene.nodes.entities.filter(entity => entity.materialId === material?.id
            || entity.materialBindings?.some(binding => binding.materialId === material?.id)
            || entity.assetParts?.some(item => item.materialSlots?.some(slot => slot.materialId === material?.id))).map(entity => entity.id)
        }
      }
      const paired = draft?.includeTimberPartner && partner
      const replaceTexture = !draft?.newMaterial && (material?.texture || (paired && partner.material.definition.texture))
      const canRebuildUvs = paired && state.timberUvPreviewSupported
      const uv = canRebuildUvs && draft.uvProjection
      const uvIntent = uv && assetTimberUvPreviewIntent(state, draft)
      const uvWork = uvIntent && state.timberUvPreview?.key === uvIntent.key ? state.timberUvPreview : null
      const cameraChoices = state.selected?.scene?.nodes?.cameras || []
      const sharesUv = uv && [material, partner.material.definition].some(item =>
        Object.entries(item.images || {}).some(([channel, binding]) => channel !== 'baseColor' && (!binding.uvMap || binding.uvMap === 'UVMap')))
      const mapSetting = (key, value) => { const binding = editorClone(draft.binding); if (value === undefined) delete binding[key]; else binding[key] = value; update('binding', binding) }
      return el('section', { className: 'db-card', 'data-assets-library': projectId, 'data-asset-base-revision': draft?.baseRevision || '', 'data-asset-conflict': String(conflict) },
        el('h4', null, t('assets.title')), el('p', { className: 'db-muted' }, t('assets.help')),
        Button({ action: 'assets-open', disabled: busy || work.loading, onClick: () => actions.loadAssets(), children: library ? t('assets.refresh') : t('assets.open') }),
        work.error ? el('p', { role: 'status', className: 'db-error' }, work.error) : null,
        work.message ? el('p', { role: 'status' }, work.message) : null,
        library ? el('div', null,
          el('p', { className: 'db-muted', 'data-asset-limits': true }, t('assets.limits', { bytes: assetBytes(limits?.maxBytes), pixels: limits?.maxImagePixels ?? '—', edge: limits?.maxImageEdge ?? '—', width: limits?.previewWidth ?? '—', height: limits?.previewHeight ?? '—' })),
          text(t('assets.license'), 'asset-license', state.assetLicenses?.[projectId] || '', actions.setAssetLicense, { maxLength: 200 }),
          el('label', null, t('assets.upload'), el('input', { type: 'file', accept: '.glb,.png,.jpg,.jpeg,.hdr,.exr',
            ...fileChoiceProps(state, actions, 'asset-upload', (event, source) => actions.uploadAsset(event.target.files, source)) })),
          limits?.bundleUpload ? el('div', { className: 'db-card', 'data-asset-bundle-picker': true },
            el('h5', null, t('assets.bundleTitle')), el('p', { className: 'db-muted' }, t('assets.bundleHelp')),
            el('p', { className: 'db-muted' }, t('assets.bundleLimits', { files: limits.bundleUpload.maxFiles, bytes: assetBytes(limits.maxBytes) })),
            el('label', { className: 'db-row' }, t('assets.bundleFiles'), el('input', { type: 'file', multiple: true,
              ...fileChoiceProps(state, actions, 'asset-bundle-files', (event, source) => { actions.selectAssetBundle(event.target.files, 'files', source); event.target.value = '' }) })),
            el('label', { className: 'db-row' }, t('assets.bundleDirectory'), el('input', { type: 'file', multiple: true, webkitdirectory: '',
              ...fileChoiceProps(state, actions, 'asset-bundle-directory', (event, source) => { actions.selectAssetBundle(event.target.files, 'directory', source); event.target.value = '' }) })),
            bundle ? el('div', null,
              el('p', null, t('assets.bundleSelection', { files: bundle.files.length, bytes: assetBytes(bundle.totalBytes) })),
              choose(t('assets.bundleEntry'), 'asset-bundle-entrypoint', bundle.entrypoint, [['', t('assets.bundleChooseEntry')], ...bundle.entrypoints.map(path => [path, path])], actions.setAssetBundleEntry),
              el('details', null, el('summary', null, t('assets.bundleFiles')), el('ul', { className: 'db-list' }, bundle.files.map(file => el('li', { key: file.path, style: { overflowWrap: 'anywhere' } }, `${file.path} · ${assetBytes(file.bytes)}`)))),
              Button({ action: 'asset-bundle-upload', disabled: busy || work.bundleCleanup || !bundle.entrypoint, onClick: actions.uploadAssetBundle, children: t('assets.bundleStart') })) : null,
            work.bundleProgress ? el('p', { role: 'status', 'data-asset-bundle-progress': true, style: { overflowWrap: 'anywhere' } }, work.bundleProgress.completing ? t('assets.bundleCompleting') : t('assets.bundleProgress', {
              received: assetBytes(work.bundleProgress.receivedBytes), total: assetBytes(work.bundleProgress.totalBytes), path: work.bundleProgress.path,
            })) : null) : null,
          (busy && !['saving', 'refreshing'].includes(work.busy)) || work.bundleCleanup ? el('div', { className: 'db-inline' }, busy ? el('span', { role: 'status' }, t('assets.working', { action: work.busy === 'uploading' ? t('assets.uploading') : t('assets.inspecting') })) : null,
            Button({ action: 'asset-cancel', onClick: actions.cancelAsset, children: t('assets.cancel') })) : null,
          el('div', { className: 'db-grid', style: { marginTop: '12px' } }, (library.assets || []).map(entry => {
            const key = assetKey(entry.asset), result = state.assetPreviews?.[projectId]?.[key]
            // Reserve the recorded PNG ratio before decoding, so controls below
            // thumbnails stay in place as the standalone view is rebuilt.
            const dimensions = Number.isSafeInteger(result?.preview?.width) && result.preview.width > 0
              && Number.isSafeInteger(result?.preview?.height) && result.preview.height > 0
              ? { width: result.preview.width, height: result.preview.height } : {}
            const declared = state.selected?.scene?.nodes.assets.some(asset => asset.id === entry.asset.id && asset.sha256 === entry.asset.sha256 && asset.path === entry.asset.path)
            return el('article', { className: 'db-card', key, 'data-asset-id': entry.asset.id, 'data-asset-sha256': entry.asset.sha256, 'data-asset-path': entry.asset.path },
              el('h4', null, entry.originalName || entry.asset.id), el('p', null, `${entry.asset.type.toUpperCase()} · ${assetBytes(entry.bytes)}`),
              entry.bundle ? el('p', null, t('assets.bundleSummary', { files: entry.bundle.files.length, bytes: assetBytes(entry.bundle.totalBytes) })) : null,
              el('p', { className: 'db-muted' }, declared ? t('assets.declared') : t('assets.staged')),
              el('p', { className: 'db-muted' }, entry.license || t('assets.noLicense')),
              el('p', { className: 'db-muted' }, result ? t('assets.inspected') : t('assets.pending')),
              result ? el('div', null, el('img', { 'data-asset-preview': entry.asset.id, alt: entry.originalName || entry.asset.id,
                ...dimensions, src: artifactUrl(`/deepblend/artifacts/${encodeURIComponent(projectId)}/`, result.preview), style: { width: '100%', height: 'auto', maxHeight: '240px', objectFit: 'contain' } }),
                result.inspection.kind === 'environment' && result.preview.toneMapped ? el('p', { className: 'db-muted' }, t('assets.toneMapped')) : null,
                sizeText(result.inspection.dimensions) !== null ? el('p', { 'data-asset-dimensions': true }, `${t('assets.dimensions')}: ${sizeText(result.inspection.dimensions)}`) : null,
                result.inspection.kind === 'model' ? el('p', { className: 'db-muted', 'data-asset-units': entry.asset.type }, entry.asset.type === 'obj' ? t('assets.unitsObj') : t('assets.unitsGltf')) : null,
                result.inspection.image ? el('p', null, `${result.inspection.image.width} × ${result.inspection.image.height}`) : null,
                result.inspection.warnings?.length ? el('h5', null, t('assets.inspectionWarnings')) : null,
                (result.inspection.warnings || []).map((warning, index) => el('p', { className: 'db-muted', key: index }, typeof warning === 'string' ? warning : warning.message || warning.code || '')),
                result.inspection.parts?.length ? el('ul', { className: 'db-list' }, result.inspection.parts.map(item => el('li', { key: item.partId },
                  item.partId, ' · ', (item.sourceMaterialSlots || []).map(slot => `${slot.index}: ${slot.materialName || '—'}`).join(', '),
                  ' · UV: ', (item.uvMaps || []).map(uv => typeof uv === 'string' ? uv : uv.name).join(', ') || '—'))) : null) : null,
              el('div', { className: 'db-inline' },
                Button({ action: `asset-preview:${entry.asset.id}`, disabled: busy, onClick: () => actions.previewAsset(key), children: t('assets.inspect') }),
                Button({ action: `asset-use:${entry.asset.id}`, disabled: busy || !result || Boolean(draft), onClick: () => actions.chooseAsset(key), children: t('assets.choose') })))
          }))) : null,
        draft ? el('div', { className: 'db-card', 'data-asset-draft': draft.kind },
          el('h4', null, `${{ model: t('assets.model'), image: t('assets.image'), environment: t('assets.environment') }[draft.kind]} · ${draft.entry.originalName || draft.entry.asset.id}`),
          conflict ? el('p', { className: 'db-error' }, t('assets.conflict')) : null,
          draft.kind === 'model' ? el('div', null,
            el('p', { className: 'db-muted' }, t('assets.modelHelp')),
            text(t('assets.entityId'), 'asset-entity-id', draft.newEntityId, value => update('newEntityId', value)),
            vector(t('editor.position'), 'location', draft.location, 1000), vector(t('editor.rotation'), 'rotationEuler', draft.rotationEuler, 180 / Math.PI),
            number(t('assets.scale'), 'asset-scale', draft.scale ?? '', value => update('scale', value), { min: 0.000001 }),
            sizeText(draft.inspection?.dimensions, draft.scale) !== null ? el('p', { 'data-asset-scaled-dimensions': true }, `${t('assets.scaledDimensions')}: ${sizeText(draft.inspection.dimensions, draft.scale)}`) : null,
            el('p', { className: 'db-muted' }, t('assets.hideHelp')),
            choose(t('assets.hideExisting'), 'asset-hide-existing', draft.hideEntityId, [['', t('assets.hideNone')],
              ...draft.scene.nodes.entities.filter(entity => entity.visible !== false && !entity.locked && entity.kind !== 'empty').map(entity => [entity.id, entity.id])], value => update('hideEntityId', value)),
            check(t('assets.makeSubject'), 'asset-make-subject', draft.makeSubject, value => update('makeSubject', value))) : null,
          draft.kind === 'environment' ? el('div', null,
            el('p', { className: 'db-muted' }, t('assets.environmentHelp')),
            number(t('assets.strength'), 'asset-world-strength', draft.strength ?? '', value => update('strength', value), { min: 0, max: 1000 }),
            number(t('assets.rotation'), 'asset-world-rotation', draft.rotation === null ? '' : draft.rotation * 180 / Math.PI, value => update('rotation', value === null ? null : value * Math.PI / 180))) : null,
          draft.kind === 'image' ? el('div', null,
            el('p', { className: 'db-muted' }, t('assets.imageHelp')),
            choose(t('assets.target'), 'asset-target-entity', draft.entityId, [['', '—'], ...draft.scene.nodes.entities.filter(entity => entity.kind !== 'empty').map(entity => [entity.id, entity.id])], value => update('entityId', value)),
            editor?.original.kind === 'asset-instance' ? el('div', null,
              choose(t('editor.material'), 'asset-material-target', draft.target, [['entity', t('editor.assetWhole')], ['part', t('assets.partDefault')], ['slot', t('editor.slot')]], value => update('target', value)),
              el('p', { className: 'db-muted' }, t('editor.assetNotice')),
              draft.target !== 'entity' ? choose(t('editor.part'), 'asset-material-part', draft.partId, [['', '—'], ...(editor.original.assetParts || []).map(item => [item.partId, item.partId])], value => update('partId', value)) : null,
              draft.target === 'slot' ? choose(t('editor.slot'), 'asset-material-slot', draft.slotIndex, [['', '—'], ...(part?.sourceMaterialSlots || []).map(slot => [String(slot.index), `${slot.index}: ${slot.materialName || '—'}`])], value => update('slotIndex', value)) : null) : null,
            el('p', null, `${t('assets.material')}: ${material?.id || '—'}`),
            !material || !['principled', 'glass'].includes(material.shader) ? el('p', { className: 'db-muted' }, t('assets.nativeHelp')) : null,
            check(t('assets.newMaterial'), 'asset-new-material', draft.newMaterial, value => update('newMaterial', value)),
            !draft.newMaterial && material ? choose(t('editor.material'), 'asset-material-scope', draft.scope, [['local', t('editor.local')], ['shared', t('editor.shared')]], value => update('scope', value)) : null,
            !draft.newMaterial && draft.scope === 'shared' ? el('p', { className: 'db-muted' }, t('editor.affected', { targets: affected.join(', ') || '—' })) : null,
            choose(t('assets.channel'), 'asset-map-channel', draft.channel, ASSET_CHANNELS.map(channel => [channel, { baseColor: t('assets.channel.baseColor'), roughness: t('assets.channel.roughness'), metallic: t('assets.channel.metallic'), normal: t('assets.channel.normal'), alpha: t('assets.channel.alpha'), emissionColor: t('assets.channel.emissionColor') }[channel]]), value => update('channel', value)),
            text(t('assets.uv'), 'asset-uv-map', draft.binding.uvMap || '', value => mapSetting('uvMap', value.trim() || undefined)),
            ...['scale', 'offset'].map(key => el('div', { className: 'db-inline', key }, ['u', 'v'].map((axis, index) => number(`${key === 'scale' ? t('assets.tile') : t('assets.offset')} ${axis}`, `asset-map-${key}-${axis}`, (draft.binding[key] || (key === 'scale' ? [1, 1, 1] : [0, 0, 0]))[index], value => {
              const values = [...(draft.binding[key] || (key === 'scale' ? [1, 1, 1] : [0, 0, 0]))]; values[index] = value; mapSetting(key, values)
            })))),
            ['roughness', 'metallic', 'alpha'].includes(draft.channel) ? choose(t('assets.scalarChannel'), 'asset-scalar-channel', draft.binding.channel || 'r', ['r', 'g', 'b', 'a'].map(value => [value, value]), value => mapSetting('channel', value)) : null,
            draft.channel === 'normal' ? number(t('assets.normalStrength'), 'asset-normal-strength', editorNumberDefault(draft.binding.strength, 1), value => mapSetting('strength', value), { min: 0, max: 10 }) : null,
            draft.channel === 'emissionColor' ? el('p', { className: 'db-muted' }, t('assets.emissionHelp')) : null,
            partner ? check(t('assets.applyToTimberPartner', { name: partner.original.name || partner.original.id }),
              'asset-include-timber-partner', Boolean(paired), value => update('includeTimberPartner', value), true) : null,
            replaceTexture ? check(paired ? t('assets.replaceTimberTexture') : t('assets.replaceTexture'),
              'asset-replace-texture', draft.replaceTexture, value => update('replaceTexture', value), Boolean(paired)) : null,
            canRebuildUvs || draft.uvProjection ? check(t('assets.rebuildTimberUvs'), 'asset-rebuild-timber-uvs', Boolean(draft.uvProjection),
              value => update('uvProjection', value ? { quarterTurns: 0, scale: 1 } : null), true) : null,
            uv ? [
              sharesUv ? el('p', { key: 'uv-help', className: 'db-muted' }, t('assets.rebuildTimberUvsHelp')) : null,
              choose(t('editor.uv.direction'), 'asset-uv-direction', String(uv.quarterTurns),
                [0, 1, 2, 3].map(turn => [String(turn), `${turn * 90}°`]), value => update('uvProjection', { ...uv, quarterTurns: Number(value) })),
              number(t('editor.uv.scale'), 'asset-uv-repeats', uv.scale, value => update('uvProjection', { ...uv, scale: value }),
                { min: 0.0001, max: 10000, 'aria-invalid': !Number.isFinite(uv.scale) || uv.scale < 0.0001 || uv.scale > 10000 }),
              cameraChoices.length > 1 ? choose(t('editor.uv.previewCamera'), 'asset-uv-camera',
                timberUvPreviewCamera(state.selected.scene, draft)?.id, cameraChoices.map(camera => [camera.id, camera.name || camera.id]),
                value => update('uvProjection', { ...uv, cameraId: value })) : null,
              TimberUvPreview({ work: uvWork, actions, asset: true,
                disabled: busy || conflict || !uvIntent || state.busy.editor || state.halfLapPreview?.busy === true
                  || (state.timberUvPreview?.kind === 'editor' && state.timberUvPreview.busy) }),
            ] : null) : null,
          error ? el('p', { className: 'db-error', role: 'alert' }, error) : null,
          el('div', { className: 'db-inline' }, Button({ action: 'asset-apply', tone: 'primary', disabled: busy || conflict || Boolean(error) || uvWork?.busy === true || state.busy.editor || state.busy.patch || state.busy.restore || state.visualRuns[projectId]?.busy,
            onClick: actions.applyAsset, children: paired ? t('assets.saveTimberPair') : t('assets.apply') }), Button({ action: 'asset-reset', disabled: busy, onClick: actions.discardAsset, children: t('assets.reset') }))) : null)
    }

    function CameraFitEditor(ctx) {
      const { state, actions } = ctx, draft = cameraFitDraftFor(state), work = state.cameraFitWork?.[assemblyKey(state)] || {}
      if (!draft) return null
      if (!state.cameraFitSupported) return el('p', { className: 'db-muted', 'data-camera-fit-unsupported': true }, t('fit.upgrade'))
      const busy = Boolean(work.busy), frozen = busy || Boolean(draft.attempt), stale = draft.baseRevision !== state.currentRevision
      const otherDirty = projectHasUnsavedDrafts({ ...state, cameraFitDrafts: {} })
      const invalid = cameraFitInvalid(draft), blocked = busy || draft.storageError || Object.values(state.busy).some(Boolean) || !draft.attempt && (stale || invalid || otherDirty)
      const number = (field, label, value, min, max, step) => el('label', { className: 'db-row' }, label, el('input', {
        className: 'db-input', type: 'number', 'data-field': `fit-${field}`, value, min, max, step, disabled: frozen,
        'aria-invalid': String(value === '' || !Number.isFinite(Number(value)) || Number(value) < min || Number(value) > max || step === 1 && !Number.isSafeInteger(Number(value))),
        onChange: event => actions.setCameraFitValue(field, event.target.value), style: { width: '125px' },
      }))
      return el('section', { 'data-camera-fit-editor': true },
        el('h4', null, t('fit.title')), el('p', { className: 'db-muted' }, t('fit.help')),
        el('p', { className: 'db-muted', 'data-camera-fit-base': draft.baseRevision }, t('fit.scope', { count: draft.entityIds.length, revision: draft.baseRevision })),
        el('label', { className: 'db-row' }, t('fit.camera'), el('select', { className: 'db-input', 'data-field': 'fit-cameraId', value: draft.cameraId, disabled: frozen,
          onChange: event => actions.setCameraFitValue('cameraId', event.target.value) }, draft.cameras.map(id => el('option', { value: id, key: id }, id)))),
        number('frame', t('fit.frame'), draft.frame, 0, 1e6, 1),
        Disclosure(ctx, 'camera-fit-parts', t('fit.parts'), {},
          draft.completeEntityIds?.length ? Button({ action: 'fit-whole-lamp', disabled: frozen, onClick: () => actions.setCameraFitValue('entityIds', draft.completeEntityIds), children: t('fit.wholeLamp') }) : null,
          el('div', { style: { maxHeight: '240px', overflowY: 'auto' } }, draft.entities.map(entity => el('label', { className: 'db-row', key: entity.id },
            el('input', { type: 'checkbox', 'data-field': 'fit-part', 'data-entity-id': entity.id, checked: draft.entityIds.includes(entity.id),
              disabled: frozen || !draft.entityIds.includes(entity.id) && draft.entityIds.length >= 64,
              onChange: event => actions.setCameraFitValue('entityIds', event.target.checked ? [...draft.entityIds, entity.id] : draft.entityIds.filter(id => id !== entity.id)) }), entity.label || entity.id))),
          number('marginPercent', t('fit.margin'), draft.marginPercent, 0, 25, .5)),
        draft.storageError ? el('p', { className: 'db-error', role: 'alert' }, t('fit.storage'))
          : draft.attempt && !busy ? el('p', { role: 'status' }, t('fit.unconfirmed'))
          : stale ? el('p', { className: 'db-error', role: 'status' }, t('fit.stale'))
          : otherDirty ? el('p', { className: 'db-muted' }, t('fit.unsaved'))
          : invalid ? el('p', { className: 'db-error', role: 'status' }, t('fit.invalid')) : null,
        el('div', { className: 'db-inline', style: { flexWrap: 'wrap' } },
          Button({ action: 'fit-save', tone: 'primary', disabled: blocked, onClick: actions.saveCameraFit, children: busy ? t('fit.saving') : draft.attempt ? t('fit.retry') : t('fit.save') }),
          busy ? Button({ action: 'fit-cancel', onClick: actions.cancelCameraFit, children: t('fit.cancel') })
            : !draft.attempt ? Button({ action: 'fit-reset', onClick: actions.resetCameraFit, children: t('fit.reset') }) : null),
        work.error ? el('p', { className: 'db-error', role: 'alert', 'data-camera-fit-error': true }, work.error) : null,
        el('p', { className: 'db-muted' }, t('fit.limit')),
        work.technicalDetails || work.result ? Disclosure(ctx, 'camera-fit-details', t('fit.details'), {},
          el('pre', { className: 'db-code' }, work.technicalDetails || JSON.stringify(work.result.cameraFitReceipt, null, 2))) : null)
    }

    function PhotographyEditor({ state, actions }) {
      const draft = photographyDraftFor(state), projectId = state.activeProjectId, work = state.photographyWork?.[projectId] || {}, edit = state.photographyEdits?.[projectId]
      const busy = photographyBusy(work)
      const conflict = draft && draft.baseRevision !== state.selected?.scene?.revision
      const disabled = busy || conflict || state.photographyReuse?.[projectId]?.planning, errors = draft ? photographyErrors(draft) : []
      const camera = draft?.cameras.find(item => item.id === draft.cameraId), light = draft?.lights.find(item => item.id === draft.lightId)
      const update = (kind, path) => value => actions.updatePhotography(kind, path, value)
      const numeric = (label, field, value, change, options = {}) => el('label', { className: 'db-row' }, label, el('input', {
        className: 'db-input', type: 'number', 'data-field': `photo-${field}`, value: Number.isFinite(value) ? Math.round(value * (options.factor || 1) * 1e9) / 1e9 : '',
        min: options.min, max: options.max, step: options.step || 'any', disabled: disabled || options.locked, style: { width: '125px' },
        onChange: event => change(event.target.value === '' ? null : Number(event.target.value) / (options.factor || 1)),
      }))
      const choose = (label, field, value, items, change, locked = false) => el('label', { className: 'db-row' }, label, el('select', {
        className: 'db-input', 'data-field': `photo-${field}`, value, disabled: disabled || locked,
        onChange: event => change(event.target.value),
      }, items.map(([id, title]) => el('option', { key: id, value: id }, title))))
      const vector = (kind, field, value, title, factor = 1, locked = false) => el('div', null, el('strong', null, title), EDITOR_AXES.map((axis, index) =>
        numeric(axis.toUpperCase(), `${kind}-${field}-${axis}`, editorNumberDefault(value?.[index], 0), update(kind, field === 'targetPoint' ? [field, index] : ['transform', field, index]),
          { factor, locked: locked || editorTrackLocked(draft, kind, kind === 'camera' ? camera.id : light.id, `${field}.${axis}`) })))
      const aim = photographyAim(camera), originalCamera = draft?.original.cameras.find(item => item.id === camera?.id)
      const aimLocked = camera && photographyAimLocked(draft, camera)
      const reuse = state.photographyReuse?.[projectId] || {}, sourceCamera = reuse.source?.nodes.cameras.find(item => item.id === reuse.cameraId)?.definition
      const reuseStale = reuse.source && (reuse.projectsRoot !== state.projectsRoot || reuse.baseRevision !== draft?.baseRevision || draft?.projectsRoot !== state.projectsRoot)
      const boundaryMode = reuse.mode === 'bounds', boundaryRequest = boundaryMode ? photographyBoundaryRequest(state, reuse, draft) : null
      const productMembers = (title, scene, field) => {
        const selected = reuse[field] || [], choices = photographyProductEntities(scene)
        const all = choices.filter(e => !e.tags?.includes('environment')).map(e => e.id)
        return Disclosure({ state, actions }, `photo-boundary:${field}`, title, { 'data-photography-members': field, style: { minWidth: 0 } },
          el('div', { className: 'db-inline' },
            Button({ action: `photo-members-all:${field}`, disabled: disabled || all.length > 128, onClick: () => actions.setPhotographySource(field, all), children: t('photo.boundsAll') }),
            Button({ action: `photo-members-clear:${field}`, disabled, onClick: () => actions.setPhotographySource(field, []), children: t('photo.boundsClear') })),
          el('div', { style: { maxHeight: '220px', overflowY: 'auto', minWidth: 0 } }, choices.map(e => el('label', { key: e.id, style: { display: 'flex', gap: '8px', margin: '6px 0', minWidth: 0 } },
            el('input', { type: 'checkbox', 'data-field': `photo-${field}:${e.id}`, checked: selected.includes(e.id), disabled: disabled || selected.length >= 128 && !selected.includes(e.id), style: { flex: 'none' },
              onChange: event => actions.setPhotographySource(field, event.target.checked ? [...selected, e.id] : selected.filter(id => id !== e.id)) }),
            el('span', { style: { overflowWrap: 'anywhere', minWidth: 0 } }, e.label || e.id)))))
      }

      return el('section', { className: 'db-card', 'data-photography-editor': projectId },
        CameraFitEditor({ state, actions }),
        el('h4', null, t('photo.title')), el('p', { className: 'db-muted' }, t('photo.help')),
        draft ? el('div', null,
          el('p', { className: 'db-muted', 'data-photography-base': draft.baseRevision }, t('photo.base', { revision: draft.baseRevision })),
          conflict ? el('p', { className: 'db-error', 'data-photography-conflict': true }, t('photo.conflict', { before: draft.baseRevision, current: state.selected?.scene?.revision })) : null,
          state.cameraTargetResetSupported ? el('div', { 'data-photography-reuse': true },
            el('h4', null, t('photo.reuseTitle')), el('p', { className: 'db-muted' }, boundaryMode ? t('photo.boundsHelp') : t('photo.reuseHelp')),
            state.photographyBoundaryReuseSupported ? choose(t('photo.reuseMode'), 'source-mode', reuse.mode || 'absolute', [['absolute', t('photo.reuseAbsolute')], ['bounds', t('photo.reuseBounds')]], value => actions.setPhotographySource('mode', value))
              : boundaryMode ? el('div', null, el('p', { className: 'db-error' }, t('photo.boundsUnavailable')), Button({ action: 'photo-use-absolute', onClick: () => actions.setPhotographySource('mode', 'absolute'), children: t('photo.reuseAbsolute') })) : null,
            choose(t('photo.reuseProject'), 'source-project', reuse.sourceProjectId || '', [['', '—'], ...state.projects.filter(item => !item.creationPending).map(item => [item.projectId, item.title || item.projectId])], value => actions.setPhotographySource('project', value)),
            choose(t('photo.reuseRevision'), 'source-revision', reuse.revision || '', [['', '—'], ...(reuse.revisions || []).map(item => [item.revision, item.revision])], value => actions.setPhotographySource('revision', value), reuse.loading || !reuse.revisions?.length),
            reuse.loading ? el('p', { role: 'status' }, t('photo.reuseReading')) : null,
            reuse.source ? el('div', { 'data-photography-source': `${reuse.sourceProjectId}:${reuse.revision}` },
              el('p', { className: 'db-muted' }, t('photo.reuseSource', { project: reuse.sourceProjectId, revision: reuse.revision, digest: shortDigest(reuse.source.digest), count: reuse.source.nodes.lights.length })),
              choose(t('photo.reuseCamera'), 'source-camera', reuse.cameraId, reuse.source.nodes.cameras.map(item => [item.id, item.id]), value => actions.setPhotographySource('camera', value)),
              !boundaryMode && photographyAim(sourceCamera) === 'entity' ? choose(t('photo.reuseTarget'), 'source-target', reuse.targetEntityId || '', [['', '—'], ...draft.entities.map(item => [item.id, item.id])], value => actions.setPhotographySource('target', value)) : null,
              boundaryMode ? el('div', null,
                numeric(t('photo.boundsFrame'), 'source-frame', reuse.sourceFrame, value => actions.setPhotographySource('sourceFrame', value), { min: reuse.source.project.frameStart, max: reuse.source.project.frameEnd, step: 1 }),
                el('p', { className: 'db-muted' }, t('photo.boundsPick')),
                productMembers(t('photo.boundsSource', { count: (reuse.sourceEntityIds || []).length }), reuse.source, 'sourceEntityIds'),
                productMembers(t('photo.boundsDestination', { count: (reuse.destinationEntityIds || []).length }), state.selected?.scene, 'destinationEntityIds'),
                !boundaryRequest ? el('p', { className: 'db-muted' }, t('photo.boundsInvalid')) : null) : null,
              photographyDirty(draft) ? el('label', { className: 'db-row' }, el('input', { type: 'checkbox', 'data-field': 'photo-source-replace', checked: Boolean(reuse.replaceDraft), disabled: disabled || reuse.loading,
                onChange: event => actions.setPhotographySource('replace', Boolean(event.target.checked)) }), t('photo.reuseReplace')) : null,
              reuseStale ? el('p', { className: 'db-error' }, t('photo.reuseStale')) : null,
              reuse.applied ? el('p', { role: 'status', 'data-photography-reused': true }, draft.boundaryReuse
                ? t('photo.boundsApplied', { scale: Number(draft.boundaryReuse.scale.toPrecision(5)), sourceCount: draft.boundaryReuse.sourceCount, destinationCount: draft.boundaryReuse.destinationCount, frame: draft.boundaryReuse.sourceFrame }) : t('photo.reuseApplied')) : null,

              reuse.unchanged ? el('p', { role: 'status', 'data-photography-reuse-unchanged': true }, t('photo.reuseSame')) : null) : null,
            reuse.planning ? el('div', { role: 'status' }, t('photo.boundsPlanning'), Button({ action: 'photo-cancel-adaptation', onClick: actions.cancelPhotographyReuse, children: t('photo.boundsCancel') })) : null,
            reuse.error ? el('p', { className: 'db-error', role: 'status', 'data-photography-source-error': true }, reuse.error) : null,
            el('div', { className: 'db-inline' },
              Button({ action: 'photo-source-reload', disabled: disabled || !reuse.sourceProjectId || reuse.loading, onClick: actions.reloadPhotographySource, children: t('photo.reuseReload') }),
              Button({ action: 'photo-reuse', disabled: disabled || reuse.loading || !reuse.source || reuseStale || (photographyDirty(draft) && !reuse.replaceDraft) || (boundaryMode ? !boundaryRequest : photographyAim(sourceCamera) === 'entity' && !reuse.targetEntityId), onClick: actions.reusePhotography, children: t('photo.reuseApply') }))) : el('p', { className: 'db-muted' }, t('photo.reuseUpgrade')),
          el('div', { className: 'db-grid' },
            el('div', null,
              choose(t('photo.camera'), 'camera', draft.cameraId, draft.cameras.map(item => [item.id, item.id]), id => actions.selectPhotography('camera', id)),
              camera ? el('div', null,
                numeric(t('photo.lens'), 'camera-lens', editorNumberDefault(camera.lens, 50), update('camera', ['lens']), { min: .001 }),
                vector('camera', 'location', camera.transform?.location, t('photo.position')),
                choose(t('photo.aim'), 'camera-aim', aim, [...(state.cameraTargetResetSupported || photographyAim(originalCamera) === 'free' ? [['free', t('photo.free')]] : []), ['entity', t('photo.entity')], ['point', t('photo.point')]], update('camera', ['aim']), aimLocked),
                aim === 'entity' ? choose(t('photo.target'), 'camera-target', camera.targetEntityId, draft.entities.map(item => [item.id, item.id]), update('camera', ['targetEntityId']), aimLocked) : null,
                aim === 'point' ? vector('camera', 'targetPoint', camera.targetPoint, t('photo.targetPoint'), 1, aimLocked) : null,
                vector('camera', 'rotationEuler', camera.transform?.rotationEuler, t('photo.rotation'), 180 / Math.PI, aim !== 'free'),
                aim !== 'free' ? el('p', { className: 'db-muted' }, t('photo.rotationLocked')) : null,
                aimLocked ? el('p', { className: 'db-muted' }, t('photo.aimLocked')) : null,
                el('p', { className: 'db-muted' }, t('photo.aimHelp'))) : null),
            el('div', null,
              choose(t('photo.light'), 'light', draft.lightId, draft.lights.map(item => [item.id, item.id]), id => actions.selectPhotography('light', id)),
              light ? el('div', null,
                el('p', null, light.type, !draft.original.lights.some(item => item.id === light.id) ? ` · ${t('photo.newLight')}` : ''),
                vector('light', 'location', light.transform?.location, t('photo.position')),
                vector('light', 'rotationEuler', light.transform?.rotationEuler, t('photo.rotation'), 180 / Math.PI),
                numeric(light.type === 'sun' ? t('photo.sunEnergy') : t('photo.power'), 'light-energy', editorNumberDefault(light.energy, 100), update('light', ['energy']), { min: 0 }),
                el('strong', null, t('photo.color')), ['R', 'G', 'B'].map((label, index) => numeric(label, `light-color-${label.toLowerCase()}`, editorNumberDefault(light.color?.[index], 1), update('light', ['color', index]), { min: 0, max: 1 })),
                light.type !== 'sun' ? numeric(light.type === 'area' ? t('photo.areaSize') : t('photo.softSize'), 'light-size', editorNumberDefault(light.size, light.type === 'area' ? 1 : .25), update('light', ['size']), { min: .000001 }) : null) : null,
              Button({ action: 'photo-add-light', disabled, onClick: actions.addPhotographyLight, children: t('photo.addLight') }))),
          el('div', { className: 'db-inline', style: { flexWrap: 'wrap' } },
            numeric(t('inspection.frame'), 'frame', draft.frame, update('inspection', 'frame'), { min: draft.frameStart, max: draft.frameEnd, step: 1 }),
            numeric(t('inspection.samples'), 'samples', draft.samples, update('inspection', 'samples'), { min: 1, max: 512, step: 1 })),
          errors.length ? el('p', { className: 'db-error' }, t('photo.invalid', { fields: errors.join(', ') })) : null,
          el('div', { className: 'db-inline' },
            Button({ action: 'photo-save', disabled: disabled || !photographyDirty(draft) || errors.length > 0 || state.busy.editor || state.busy.patch || state.busy.restore,
              onClick: actions.savePhotography, children: t('photo.save') }),
            Button({ action: 'photo-reset', disabled: busy, onClick: actions.resetPhotography, children: t('photo.reset') }))) : null,
        work.saving ? el('p', { role: 'status' }, t('photo.saving')) : null,
        work.previewing ? el('div', null, el('p', { role: 'status' }, t('photo.previewing')), Button({ action: 'photo-cancel', onClick: actions.cancelPhotography, children: t('inspection.cancel') })) : null,
        edit ? el('div', { 'data-photography-saved': edit.after },
          el('p', { role: 'status' }, t('photo.saved', { revision: edit.after })),
          el('p', { className: 'db-muted' }, t('photo.changes', { fields: edit.changes.map(kind => kind === 'camera' ? t('photo.cameraChanges') : t('photo.lightChanges')).join(' / ') })),
          el('div', { className: 'db-inline' },
            Button({ action: 'photo-retry', disabled: busy, onClick: actions.retryPhotography, children: t('photo.retry') }),
            Button({ action: 'photo-restore', disabled: busy || state.busy.editor || state.busy.patch || state.busy.restore || state.currentRevision !== edit.after,
              onClick: actions.restorePhotography, children: t('photo.restore') })),
          el('p', { className: 'db-muted' }, t('photo.restoreHelp', { revision: edit.after })),
          work.artifact ? el('figure', { 'data-photography-artifact': work.artifact.path },
            el('figcaption', null, t('photo.ready', { revision: edit.after, camera: edit.cameraId, frame: edit.frame })),
            el('img', { src: artifactUrl(state.artifactBase, work.artifact), alt: t('inspection.beauty'), style: { display: 'block', width: 'auto', maxWidth: '100%', height: 'auto', maxHeight: '640px', margin: '0 auto', objectFit: 'contain' } }),
            PreviewSettings(work.artifact), ImageDownload({ state, actions, artifact: work.artifact })) : null) : null,
        work.error ? el('p', { className: 'db-error', role: 'status', 'data-photography-error': true }, work.error) : null)
    }

    function SceneView(ctx) {
      const state = ctx.state
      const actions = ctx.actions
      const scene = state.selected ? state.selected.scene : null
      if (scene === null) return el('div', { 'data-view': 'scene', className: 'db-muted' }, t('common.noProject'))

      const template = JSON.stringify({
        baseRevision: state.selected.currentRevision,
        operations: [{
          op: 'entity.transform.update',
          entityId: (scene.nodes.entities[0] || {}).id || 'entity-id',
          rotationEuler: [0, 0, 0.12],
        }],
      }, null, 2)
      const text = state.forms.patch === null ? template : state.forms.patch
      const advancedDisclosure = JSON.stringify([state.activeProjectId, 'advanced-patch'])

      const section = (title, items, render) => el('div', { className: 'db-card', key: title },
        el('h4', null, `${title}（${items.length}）`),
        items.length === 0
          ? el('div', { className: 'db-muted' }, t('common.empty'))
          : el('ul', { className: 'db-list' }, items.map(item => el('li', { key: item.id }, render(item)))))

      return el('div', { 'data-view': 'scene', role: 'region', 'aria-label': t('tab.scene') },
        ErrorBox({ error: state.error }),
        Notice(state.notices.scene),
        Disclosure(ctx, 'scene-overview', t('lighttable.overview'), { className: 'db-scene-overview' },
          el('div', { className: 'db-inline' },
            el('strong', null, String(scene.project.title || scene.project.id || '')),
            Badge({ children: scene.revision }),
            el('span', { className: 'db-muted db-mono' }, `digest ${shortDigest(scene.digest)}`),
            Badge({ children: `world ${scene.world ? `${(scene.world.color || []).join(',')} × ${scene.world.strength}` : t('common.default')}` }),
          ),
        ),
        el('div', { className: 'db-scene-layout' },
        Disclosure(ctx, 'scene-outline', t('lighttable.outline'), { className: 'db-scene-outline', 'data-scroll-key': JSON.stringify([state.activeProjectId, 'scene-outline']), 'aria-label': t('scene.outline') },
        el('div', { className: 'db-grid' },
          section(t('scene.entities'), scene.nodes.entities, entity => el('div', null,
            el('button', { type: 'button', className: 'db-btn', 'data-action': `select-entity:${entity.id}`, 'data-entity-id': entity.id,
              'aria-pressed': String(state.editorEntityId === entity.id), onClick: () => actions.selectEditorEntity(entity.id) }, entity.id), ' ',
            el('span', { className: 'db-mono', 'data-node': `entity:${entity.id}` }, entity.id), ' ',
            el('span', { className: 'db-kind' }, entity.shape || entity.kind),
            entity.materialId ? el('span', { className: 'db-muted' }, t('scene.material', { id: entity.materialId })) : null,
            entity.locked ? Badge({ tone: 'warn', children: 'locked' }) : null,
            entity.tags.length > 0 ? el('span', { className: 'db-muted db-mono' }, ` tags=[${entity.tags.join(' ')}]`) : null,
            entity.transform ? el('div', { className: 'db-muted db-mono' }, `loc ${(entity.transform.location || []).map(value => Number(value).toFixed(3)).join(', ')}`) : null)),
          section(t('scene.materials'), scene.nodes.materials, material => el('div', null,
            el('span', { className: 'db-mono', 'data-node': `material:${material.id}` }, material.id), ' ',
            el('span', { className: 'db-kind' }, material.shader),
            material.parameters ? el('span', { className: 'db-muted db-mono' }, Object.entries(material.parameters).slice(0, 4).map(([key, value]) => `${key}=${Array.isArray(value) ? `[${value.join(',')}]` : value}`).join(' ')) : null)),
          section(t('scene.lights'), scene.nodes.lights, light => el('div', null,
            Button({ action: `select-light:${light.id}`, onClick: () => actions.selectPhotography('light', light.id), children: light.id }), ' ',
            el('span', { className: 'db-mono', 'data-node': `light:${light.id}` }, light.id), ' ',
            el('span', { className: 'db-kind' }, light.type),
            el('span', { className: 'db-muted' }, `energy ${light.energy}`))),
          section(t('scene.cameras'), scene.nodes.cameras, camera => el('div', null,
            Button({ action: `select-camera:${camera.id}`, onClick: () => actions.selectPhotography('camera', camera.id), children: camera.id }), ' ',
            el('span', { className: 'db-mono', 'data-node': `camera:${camera.id}` }, camera.id), ' ',
            camera.isActive ? Badge({ tone: 'ok', children: 'active' }) : null, ' ',
            el('span', { className: 'db-kind' }, camera.role || 'no role'),
            el('span', { className: 'db-muted' }, `lens ${camera.lens}`))),
          section(t('scene.shots'), scene.nodes.shots, shot => el('div', null,
            el('span', { className: 'db-mono', 'data-node': `shot:${shot.id}` }, shot.id), ' ',
            el('span', { className: 'db-muted' }, `${shot.cameraId} ${(shot.frameRange || []).join('–')}`))),
          section(t('scene.animationTracks'), scene.nodes.animationTracks, track => el('div', null,
            el('span', { className: 'db-mono', 'data-node': `track:${track.id}` }, track.id), ' ',
            el('span', { className: 'db-kind' }, track.targetKind),
            el('span', { className: 'db-muted' }, t('scene.track', { target: track.targetId, property: track.property, keys: track.keyframes })))),
          section(t('scene.assets'), scene.nodes.assets, asset => el('div', null,
            el('span', { className: 'db-mono', 'data-node': `asset:${asset.id}` }, asset.id), ' ',
            el('span', { className: 'db-kind' }, asset.type),
            el('span', { className: 'db-muted db-mono' }, String(asset.path || '')))),
        )),
        el('section', { className: 'db-scene-inspector', 'aria-label': t('scene.inspector') },
        AssemblyEditor(ctx), AssemblyPlacementEditor(ctx), SceneEditor(ctx),
        Disclosure(ctx, 'photography', t('lighttable.photography'), { className: 'db-tool-disclosure' }, PhotographyEditor(ctx)),
        Disclosure(ctx, 'assets', t('lighttable.assets'), { className: 'db-tool-disclosure' }, AssetsView(ctx)),
        el('details', { key: advancedDisclosure, 'data-disclosure': advancedDisclosure, open: state.disclosures?.[advancedDisclosure] ?? false,
          onToggle: event => actions.setDisclosure(advancedDisclosure, event.currentTarget.open), className: 'db-card' }, el('summary', null, t('editor.advanced')),
          el('h4', null, t('scene.patch')),
          el('textarea', {
            className: 'db-area',
            'data-field': 'scene-patch',
            value: text,
            spellCheck: false,
            onChange: event => actions.setForm('patch', event.target.value),
          }),
          el('div', { className: 'db-inline', style: { marginTop: '8px' } },
            Button({
              tone: 'primary',
              action: 'apply-patch',
              disabled: state.busy.patch || state.activeProjectId === null,
              onClick: actions.applyPatch,
              children: state.busy.patch ? t('scene.submitting') : t('scene.submit'),
            }),
            Button({ action: 'reset-patch', onClick: () => actions.setForm('patch', null), children: t('scene.resetTemplate') }),
          ),
        ))),
      )
    }

    /** Keep declared sources; derive a legacy source only from its own path. */
    function previewSource(entry, artifact) {
      const ownPath = typeof artifact.path === 'string'
        && [`revisions/${entry.revision}/previews/`, `revisions/${entry.revision}/contact-sheets/`].some(prefix => artifact.path.startsWith(prefix))
        && !artifact.path.split('/').some(part => part === '..' || part === '.')
      const sourceRevision = Object.hasOwn(artifact, 'sourceRevision') ? artifact.sourceRevision : ownPath ? entry.revision : null
      return { ...artifact, sourceRevision,
        sourceDigest: Object.hasOwn(artifact, 'sourceDigest') ? artifact.sourceDigest
          : sourceRevision === entry.revision ? entry.digest || null : null }
    }

    /** Single renders and the retained sheet generations, newest first. */
    function renderHistoryOf(entry) {
      if (!entry) return []
      const singles = (entry.previews || []).filter(item => item.path && item.kind === 'preview').slice().reverse()
      const sheets = entry.contactSheets || []
      // Undated legacy data retains the former sheet preference. An unknown
      // timestamp remains unknown; it is never replaced with revision creation.
      const candidates = [sheets.find(item => item.slot === 'preview-current'), ...singles,
        sheets.find(item => item.slot === 'preview-previous')].filter(item => item?.path)
      const time = item => { const value = Date.parse(item.at); return Number.isFinite(value) ? value : -Infinity }
      const seen = new Set()
      return candidates.filter(item => { if (seen.has(item.path)) return false; seen.add(item.path); return true })
        .map(item => previewSource(entry, item)).sort((left, right) => {
          const a = time(left), b = time(right)
          return a === b ? 0 : a > b ? -1 : 1
        })
    }

    /** Latest finished preview, with a review sheet as a display fallback. */
    function sheetOf(entry) {
      if (!entry) return null
      const latest = renderHistoryOf(entry)[0]
      if (latest) return { ...latest, label: latest.slot === 'preview-current' ? t('preview.thisRender') : latest.kind || 'preview' }
      const review = (entry.contactSheets || []).filter(item => item.path).at(-1)
      return review ? { ...previewSource(entry, review), label: 'contact sheet' } : null
    }

    /** Compare render generations, falling back to an older scene revision. */
    function renderPairOf(entry, allRevisions) {
      const history = renderHistoryOf(entry)
      const current = history[0] || null
      let previous = history[1] || null
      if (entry && !previous) {
        const index = allRevisions.findIndex(candidate => candidate.revision === entry.revision)
        for (const older of (index > 0 ? allRevisions.slice(0, index) : []).slice().reverse()) {
          previous = renderHistoryOf(older)[0] || null
          if (previous) break
        }
      }
      return { current, previous }
    }

    // Compare only recorded measurements; never fill a gap from today's profile.
    function previewViews(artifact) {
      if (!artifact) return []
      return artifact.kind === 'contact-sheet' ? (Array.isArray(artifact.viewSettings) ? artifact.viewSettings : []) : [artifact]
    }
    const previewPositive = value => Number.isInteger(value) && value > 0
    const previewText = value => typeof value === 'string' && value.length > 0
    const previewMatrix = value => Array.isArray(value) && value.length === 4 && value.every(row => Array.isArray(row) && row.length === 4 && row.every(Number.isFinite))
    const PREVIEW_CAMERA_FIELDS = ['matrixWorld', 'type', 'lens', 'orthoScale', 'sensorWidth', 'sensorHeight', 'sensorFit', 'shift', 'clip', 'dof']
    function previewCameraKnown(view) {
      const camera = view?.cameraFacts, dof = camera?.dof
      return Boolean(camera && camera.frame === view.frame && PREVIEW_CAMERA_FIELDS.every(key => Object.hasOwn(camera, key))
        && previewMatrix(camera.matrixWorld) && previewText(camera.type) && previewText(camera.sensorFit)
        && ['lens', 'orthoScale', 'sensorWidth', 'sensorHeight'].every(key => Number.isFinite(camera[key]) && camera[key] > 0)
        && Array.isArray(camera.shift) && camera.shift.length === 2 && camera.shift.every(Number.isFinite)
        && Array.isArray(camera.clip) && camera.clip.length === 2 && camera.clip.every(Number.isFinite) && camera.clip[0] > 0 && camera.clip[1] > camera.clip[0]
        && dof && typeof dof.enabled === 'boolean' && Number.isFinite(dof.focusDistance) && dof.focusDistance >= 0
        && Object.hasOwn(dof, 'focusObject') && (dof.focusObject === null || previewMatrix(dof.focusObject?.matrixWorld))
        && Object.hasOwn(dof, 'focusSubtarget') && ['apertureFstop', 'apertureRatio'].every(key => Number.isFinite(dof[key]) && dof[key] > 0)
        && Number.isInteger(dof.apertureBlades) && dof.apertureBlades >= 0 && Number.isFinite(dof.apertureRotation))
    }
    function previewConfigKnown(view) {
      const measured = view?.renderConfig
      return Boolean(view && previewText(view.cameraId) && Number.isInteger(view.frame) && previewPositive(view.width) && previewPositive(view.height)
        && measured && EDITOR_RENDER_FIELDS.every(key => Object.hasOwn(measured, key))
        && previewText(view.engine) && measured.engine === view.engine && previewPositive(measured.samples) && measured.samples === view.samples
        && Array.isArray(measured.resolution) && measured.resolution.length === 2 && measured.resolution.every(previewPositive)
        && previewPositive(measured.resolutionPercentage) && measured.resolutionPercentage <= 100
        && Math.floor(measured.resolution[0] * measured.resolutionPercentage / 100) === view.width
        && Math.floor(measured.resolution[1] * measured.resolutionPercentage / 100) === view.height
        && typeof measured.filmTransparent === 'boolean' && previewText(measured.viewTransform) && typeof measured.look === 'string'
        && Number.isFinite(measured.exposure) && previewPositive(measured.fps) && Number.isInteger(measured.frameStart) && Number.isInteger(measured.frameEnd) && measured.frameEnd >= measured.frameStart)
    }
    function previewCanonical(value) {
      if (Array.isArray(value)) return value.map(previewCanonical)
      if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(key => [key, previewCanonical(value[key])]))
      return value
    }
    function previewConditions(before, after) {
      if (!before || !after) return null
      const left = previewViews(before), right = previewViews(after), differences = new Set()
      let unknown = left.length === 0 || right.length === 0 || [...left, ...right].some(view => !previewConfigKnown(view) || !previewCameraKnown(view))
      if (before.kind === 'contact-sheet' && after.kind === 'contact-sheet') {
        if ([before.columns, before.rows, after.columns, after.rows].every(previewPositive)) {
          if (before.columns !== after.columns || before.rows !== after.rows) differences.add('layout')
        } else unknown = true
      }
      if ((before.kind === 'contact-sheet') !== (after.kind === 'contact-sheet') || left.length !== right.length
          || before.kind === 'contact-sheet' && after.kind === 'contact-sheet' && !editorEqual(left.map(view => view.viewId), right.map(view => view.viewId))) differences.add('layout')
      const compare = (a, b, key, valid) => { if (valid(a) && valid(b)) { if (!editorEqual(previewCanonical(a), previewCanonical(b))) differences.add(key) } else unknown = true }
      for (let index = 0; index < Math.min(left.length, right.length); index++) {
        const a = left[index], b = right[index]
        compare([a.width, a.height], [b.width, b.height], 'resolution', value => value.every(previewPositive))
        compare(a.cameraId, b.cameraId, 'camera', previewText)
        compare(a.frame, b.frame, 'frame', Number.isInteger)
        compare(a.renderConfig?.samples, b.renderConfig?.samples, 'samples', previewPositive)
        compare(a.engine, b.engine, 'engine', previewText)
        if (previewConfigKnown(a) && previewConfigKnown(b)) {
          compare([a.renderConfig.viewTransform, a.renderConfig.look, a.renderConfig.exposure], [b.renderConfig.viewTransform, b.renderConfig.look, b.renderConfig.exposure], 'color', () => true)
          compare(a.renderConfig.filmTransparent, b.renderConfig.filmTransparent, 'transparency', () => true)
          compare([a.renderConfig.fps, a.renderConfig.frameStart, a.renderConfig.frameEnd], [b.renderConfig.fps, b.renderConfig.frameStart, b.renderConfig.frameEnd], 'timing', () => true)
        } else unknown = true
        if (previewCameraKnown(a) && previewCameraKnown(b)) compare(Object.fromEntries(PREVIEW_CAMERA_FIELDS.map(key => [key, a.cameraFacts[key]])), Object.fromEntries(PREVIEW_CAMERA_FIELDS.map(key => [key, b.cameraFacts[key]])), 'camera', () => true)
        else unknown = true
      }
      return { status: differences.size ? 'different' : unknown ? 'unknown' : 'matching', differences: [...differences], unknown }
    }
    function PreviewConditions(before, after) {
      const conditions = previewConditions(before, after)
      if (!conditions) return null
      return el('p', { className: 'db-muted', role: 'status', 'data-preview-conditions': conditions.status, 'data-preview-conditions-incomplete': String(conditions.unknown), style: { margin: '8px 0' } },
        conditions.status === 'different' ? t('preview.conditionsDifferent', { fields: conditions.differences.map(key => ({ layout: t('preview.condition.layout'), resolution: t('preview.condition.resolution'), samples: t('preview.condition.samples'), engine: t('preview.condition.engine'), camera: t('preview.condition.camera'), frame: t('preview.condition.frame'), color: t('preview.condition.color'), transparency: t('preview.condition.transparency'), timing: t('preview.condition.timing') })[key]).join(' · ') })
          : conditions.status === 'matching' ? t('preview.conditionsMatching') : t('preview.conditionsUnknown'),
        conditions.status === 'different' && conditions.unknown ? ` ${t('preview.conditionsUnknown')}` : null)
    }
    function PreviewSettings(artifact) {
      if (!artifact) return null
      const views = previewViews(artifact), value = number => Number.isFinite(number) ? number : '—'
      return el('div', { 'data-preview-settings': artifact.path, style: { marginBottom: '6px', overflowWrap: 'anywhere' } },
        artifact.kind === 'contact-sheet' ? el('div', { className: 'db-muted' }, t('preview.sheetPixels', { width: value(artifact.width), height: value(artifact.height) })) : null,
        views.length === 0 ? el('div', { className: 'db-muted', 'data-render-settings-missing': true }, t('preview.settingsMissing')) : views.map((view, index) =>
          el('div', { 'data-render-view-id': view.viewId || 'single', key: view.viewId || index,
            'data-render-settings-known': String(previewConfigKnown(view) && previewCameraKnown(view)) },
            el('div', { className: 'db-muted' },
              view.viewId ? `${view.viewId} · ` : '',
              t('preview.actualPixels', { width: previewPositive(view.width) ? view.width : '—', height: previewPositive(view.height) ? view.height : '—',
                samples: previewPositive(view.renderConfig?.samples) ? view.renderConfig.samples : '—', engine: view.engine || '—' })),
            el('div', { className: 'db-muted' }, t('preview.actualCamera', { camera: view.cameraId || '—', frame: Number.isInteger(view.frame) ? view.frame : '—',
              lens: Number.isFinite(view.cameraFacts?.lens) ? Math.round(view.cameraFacts.lens * 1000) / 1000 : '—' }),
              view.renderConfig ? ` · ${t('preview.actualColor', { transform: view.renderConfig.viewTransform || '—', exposure: value(view.renderConfig.exposure) })}` : ''),
            !previewConfigKnown(view) || !previewCameraKnown(view) ? el('small', { className: 'db-muted' }, t('preview.settingsMissing')) : null)))
    }

    function CreationGuide({ state, actions }) {
      const projectId = state.activeProjectId, scene = state.selected?.scene, focus = state.guideFocus?.[projectId || 'new'] || 'goal'
      const evidence = state.previews?.revisions?.find(item => item.revision === scene?.revision)
      const steps = [
        { id: 'goal', label: t('guide.goal'), hint: t('guide.goalHint') },
        { id: 'route', label: t('guide.route'), hint: t('guide.routeHint') },
        { id: 'parts', label: t('guide.parts'), hint: t('guide.partsHint') },
        { id: 'form', label: t('guide.form'), hint: t('guide.formHint') },
        { id: 'detail', label: t('guide.detail'), hint: t('guide.detailHint') },
        { id: 'appearance', label: t('guide.appearance'), hint: t('guide.appearanceHint') },
        { id: 'delivery', label: t('guide.delivery'), hint: t('guide.deliveryHint') },
      ]
      const disclosure = JSON.stringify([projectId || 'new', 'guide-notes'])
      return Disclosure({ state, actions }, 'creation-guide', t('lighttable.guide'), { className: 'db-guide', 'data-creation-guide': projectId || 'new' },
        el('div', { className: 'db-guide-top' }, el('strong', null, t('guide.title')),
        el('div', { className: 'db-inline' }, steps.map(step =>
          Button({ action: `guide-${step.id}`, disabled: !projectId && !['goal', 'route'].includes(step.id), onClick: () => actions.openCreationStep(step.id), children: step.label })))),
        el('details', { className: 'db-guide-notes', 'data-disclosure': disclosure, open: state.disclosures?.[disclosure] ?? false,
          onToggle: event => actions.setDisclosure(disclosure, event.currentTarget.open) }, el('summary', null, t('guide.notes')),
        el('p', { className: 'db-muted', 'data-guide-hint': focus }, steps.find(step => step.id === focus)?.hint || steps[0].hint),
        el('p', { className: 'db-muted' }, scene ? t('guide.evidence', { revision: scene.revision,
          parts: scene.nodes.entities.filter(entity => entity.kind !== 'empty' && !entity.tags?.includes('environment')).length,
          references: scene.project.referenceImages?.length || 0, images: evidence?.diagnostics?.length || 0 }) : t('guide.noProject')),
        el('small', { className: 'db-muted' }, t('guide.help'))))
    }
    function ImageDownload({ state, actions, artifact }) {
      if (!artifact) return null
      const request = { projectId: state.activeProjectId, artifactBase: state.artifactBase, artifact }
      const key = imageDownloadKey(request.projectId, artifact), work = state.imageDownloads?.[key] || {}, valid = Boolean(imageDownloadValid(artifact) && request.projectId && request.artifactBase)
      return el('div', { className: 'db-inline', style: { flexWrap: 'wrap' }, 'data-image-download': artifact.path, 'data-image-download-digest': artifact.sha256 || '' },
        Button({ action: `download-image:${artifact.path}`, disabled: !valid || work.busy, title: t('download.help'), onClick: () => actions.downloadImage(request), children: work.busy ? t('download.loading') : t('download.png') }),
        work.busy ? Button({ action: `cancel-image-download:${artifact.path}`, onClick: () => actions.cancelImageDownload(key), children: t('inspection.cancel') }) : null,
        !valid ? el('small', { className: 'db-muted' }, t('download.source')) : null,
        work.messageKey ? el('small', { className: work.status === 'error' ? 'db-error' : 'db-muted', role: 'status', style: { overflowWrap: 'anywhere', maxWidth: '100%', minWidth: 0 }, 'data-image-download-status': work.status }, imageDownloadMessage(work)) : null)
    }
    function InspectionPanel({ state, actions }) {
      const projectId = state.activeProjectId, scene = state.selected?.scene, form = inspectionForm(state), work = state.inspectionWork?.[projectId] || {}
      if (!scene || !form) return null
      const dirty = projectHasUnsavedDrafts(state), valid = inspectionFormValid(form, scene), busy = Boolean(work.busy)
      const revisions = state.previews?.revisions || [], selectedRevision = state.inspectionRevisions?.[projectId] || scene.revision
      const entry = revisions.find(item => item.revision === selectedRevision)
      const artifacts = (entry?.diagnostics || []).filter(item => ['beauty', 'clay'].includes(item.mode) && item.path && item.sha256).sort((left, right) => String(right.at || '').localeCompare(String(left.at || '')))
      const choose = (label, key, options) => el('label', { className: 'db-row' }, label, el('select', { className: 'db-input', 'data-field': `inspection-${key}`, value: form[key], disabled: busy,
        onChange: event => actions.setInspection(key, event.target.value) }, options.map(([value, text]) => el('option', { value, key: value }, text))))
      return el('section', { className: 'db-card', 'data-inspection-panel': projectId, 'data-inspection-source-revision': scene.revision },
        el('h4', null, t('inspection.title')), el('p', { className: 'db-muted' }, t('inspection.help')),
        el('div', { className: 'db-inline', style: { flexWrap: 'wrap' } },
          choose(t('inspection.camera'), 'cameraId', [['', '—'], ...(!scene.nodes.cameras.some(camera => camera.id === form.cameraId) && form.cameraId ? [[form.cameraId, t('inspection.cameraUnavailable', { camera: form.cameraId })]] : []), ...scene.nodes.cameras.map(camera => [camera.id, camera.id])]),
          el('label', null, t('inspection.frame'), el('input', { className: 'db-input', type: 'number', step: 1, min: scene.project.frameStart, max: scene.project.frameEnd, 'data-field': 'inspection-frame', value: form.frame ?? '', disabled: busy,
            onChange: event => actions.setInspection('frame', event.target.value === '' ? null : Number(event.target.value)) })),
          choose(t('inspection.mode'), 'mode', [['beauty', t('inspection.beauty')], ['clay', t('inspection.clay')]]),
          el('label', null, t('inspection.samples'), el('input', { className: 'db-input', type: 'number', step: 1, min: 1, max: 512, 'data-field': 'inspection-samples', value: form.samples ?? '', disabled: busy,
            onChange: event => actions.setInspection('samples', event.target.value === '' ? null : Number(event.target.value)) }))),
        el('p', { className: 'db-muted' }, t('inspection.source', { revision: scene.revision, start: scene.project.frameStart, end: scene.project.frameEnd })),
        dirty ? el('p', { className: 'db-muted' }, t('inspection.pending')) : null,
        !valid ? el('p', { className: 'db-error' }, t('inspection.invalid')) : null,
        el('div', { className: 'db-inline' }, Button({ action: 'inspection-render', disabled: busy || dirty || !valid || state.previewBusy || state.busy.editor || state.busy.patch || state.busy.restore || state.assetWork?.[projectId]?.busy || state.visualRuns?.[projectId]?.busy,
          onClick: actions.renderInspection, children: busy ? t('inspection.rendering') : t('inspection.render') }),
          busy ? Button({ action: 'inspection-cancel', onClick: actions.cancelInspection, children: t('inspection.cancel') }) : null),
        work.error ? el('p', { className: 'db-error', 'data-inspection-error': true, role: 'status' }, work.error) : null,
        work.result && !work.error ? el('p', { 'data-inspection-result': work.result.revision }, work.result.message) : null,
        el('h4', null, t('inspection.gallery')),
        el('p', { className: 'db-muted' }, t('inspection.limit')),
        el('label', { className: 'db-row' }, t('inspection.revision'), el('select', { className: 'db-input', 'data-field': 'inspection-revision', value: selectedRevision,
          onChange: event => actions.selectInspectionRevision(event.target.value) }, revisions.map(item => el('option', { value: item.revision, key: item.revision }, item.revision)))),
        selectedRevision !== scene.revision ? el('p', { className: 'db-muted' }, t('inspection.history', { revision: selectedRevision, current: scene.revision })) : null,
        artifacts.length === 0 ? el('p', { className: 'db-muted' }, t('inspection.none')) : el('div', { className: 'db-grid' }, artifacts.map(artifact => el('article', { className: 'db-card', key: artifact.path,
          'data-inspection-artifact': artifact.path, 'data-inspection-mode': artifact.mode, 'data-inspection-revision': artifact.sourceRevision || selectedRevision },
          el('h5', null, t(`inspection.${artifact.mode}`)), ImageDownload({ state, actions, artifact }),
          el('p', null, t('inspection.identity', { revision: artifact.sourceRevision || selectedRevision, camera: artifact.cameraId || '—', frame: artifact.frame ?? '—' })),
          el('img', { src: artifactUrl(state.artifactBase, artifact), alt: t(`inspection.${artifact.mode}`), 'data-inspection-image': artifact.path, style: { width: '100%', objectFit: 'contain' } }),
          el('p', { className: 'db-muted' }, t('inspection.actual', { engine: artifact.engine || '—', width: artifact.width ?? '—', height: artifact.height ?? '—', samples: artifact.samples ?? '—' })),
          el('p', { className: 'db-muted db-mono' }, `${shortDigest(artifact.sha256)} · ${artifact.at || ''}`),
          el('a', { className: 'db-btn', href: artifactUrl(state.artifactBase, artifact), target: '_blank', rel: 'noopener noreferrer' }, t('inspection.open'))))))
    }

    /** 预览对比: two revisions' contact sheets side by side. */
    function PreviewView(ctx) {
      const state = ctx.state
      const actions = ctx.actions
      const previews = state.previews
      if (previews === null) {
        if (state.previewReadStatus === 'error') return el('div', { 'data-view': ctx.lighttable ? undefined : 'preview', 'data-preview-state': 'error', className: 'db-card' },
          el('div', { className: 'db-muted' }, t('preview.readFailed')),
          Button({ action: 'preview-reload', onClick: actions.reload, children: t('common.refresh') }))
        if (state.previewReadStatus === 'loading') return el('div', { 'data-view': ctx.lighttable ? undefined : 'preview', 'data-preview-state': 'loading', className: 'db-muted' }, t('preview.reading'))
        return el('div', { 'data-view': ctx.lighttable ? undefined : 'preview', className: 'db-muted' }, t('common.noProject'))
      }
      const revisions = previews.revisions
      const { left, right } = previewRevisionPair(state)
      const entryOf = id => revisions.find(entry => entry.revision === id) || null

      /** One image (or the reason there is none), with its digest and its time. */
      const imagePane = (side, title, artifact, missing) => {
        const when = artifactTime(artifact)
        // Keep controls below the current preview in place while its PNG loads.
        // Only recorded image dimensions can reserve its size and aspect ratio.
        const dimensions = side === 'current' && Number.isSafeInteger(artifact?.width) && artifact.width > 0
          && Number.isSafeInteger(artifact?.height) && artifact.height > 0
          ? { width: artifact.width, height: artifact.height } : {}
        return el('div', { className: 'db-shot', 'data-compare': side, 'data-compare-kind': artifact === null ? 'empty' : 'image' },
          el('div', { className: 'db-inline', style: { justifyContent: 'space-between', flexWrap: 'wrap' } }, el('h5', null, title), ImageDownload({ state, actions, artifact })),
          artifact === null
            ? el('div', { className: 'db-muted' }, missing)
            : [
              el('img', {
                key: 'img',
                'data-artifact': artifact.path,
                'data-artifact-digest': artifact.sha256 || '',
                'data-artifact-source-digest': artifact.sourceDigest || '',
                'data-artifact-slot': artifact.slot || '',
                'data-artifact-revision': artifact.sourceRevision || '',
                'data-artifact-at': artifact.at || '',
                ...dimensions,
                style: side === 'current' ? {
                  width: dimensions.width ? `min(${dimensions.width}px, 100%, calc((100vh - 300px) * ${dimensions.width / dimensions.height}))` : 'auto',
                  aspectRatio: dimensions.width ? `${dimensions.width} / ${dimensions.height}` : undefined,
                  maxWidth: '100%', height: 'auto', maxHeight: 'calc(100vh - 300px)', margin: '0 auto',
                } : undefined,
                alt: `${title} ${artifact.path}`,
                src: artifactUrl(state.artifactBase, artifact),
              }),
              PreviewSettings(artifact),
              el('div', { className: 'db-muted db-mono', key: 'meta' },
                `${artifact.sourceRevision ? `${artifact.sourceRevision} ` : ''}${artifact.slot ? artifact.slot : (artifact.kind || 'artifact')} · ${artifact.sha256 ? String(artifact.sha256).slice(0, 10) : '—'}${when === null ? '' : t('preview.renderedAt', { when })}`),
            ].filter(Boolean))
      }

      const revisionMeta = entry => el('div', { className: 'db-muted', key: 'meta' }, `${entry.summary || t('common.noNote')} · ${formatTime(entry.createdAt)}`)

      /** The revision axis: two revisions side by side, each one's newest image. */
      const revisionPane = (entry, side) => el('div', { className: 'db-shot', 'data-compare': side },
        el('div', { className: 'db-inline', style: { justifyContent: 'space-between', flexWrap: 'wrap' } }, el('h5', null, entry === null ? '—' : `${entry.revision}${entry.isCurrent ? t('revisions.currentSuffix') : ''}`), ImageDownload({ state, actions, artifact: entry ? sheetOf(entry) : null })),
        entry === null
          ? el('div', { className: 'db-muted' }, t('revisions.missing'))
          : [
            revisionMeta(entry),
            (() => {
              const sheet = sheetOf(entry)
              return sheet === null
                ? el('div', { className: 'db-muted', key: 'none' }, t('preview.noneForRevision'))
                : el('img', {
                  key: 'img',
                  'data-artifact': sheet.path,
                  'data-artifact-digest': sheet.sha256 || '',
                  'data-artifact-slot': sheet.slot || '',
                  'data-artifact-revision': sheet.sourceRevision || '',
                  'data-artifact-source-digest': sheet.sourceDigest || '',
                  'data-artifact-at': sheet.at || '',
                  alt: `${entry.revision} ${sheet.label}`,
                  src: artifactUrl(state.artifactBase, sheet),
                })
            })(),
            PreviewSettings(sheetOf(entry)),
            (() => {
              const sheet = sheetOf(entry)
              const when = artifactTime(sheet)
              return sheet === null ? null : el('div', { className: 'db-muted db-mono', key: 'sheet' },
                `${sheet.sourceRevision ? `${sheet.sourceRevision} ` : ''}${sheet.sha256 ? String(sheet.sha256).slice(0, 10) : '—'}${when === null ? '' : t('preview.renderedAt', { when })}`)
            })(),
            el('div', { className: 'db-muted db-mono', key: 'counts' }, `previews ${(entry.previews || []).length} · sheets ${(entry.contactSheets || []).length} · reviews ${(entry.reviews || []).length}`),
            (entry.reviews || []).length > 0
              ? el('div', { key: 'score' }, Badge({
                tone: entry.reviews[entry.reviews.length - 1].pass ? 'ok' : 'warn',
                children: t('preview.reviewScore', { score: entry.reviews[entry.reviews.length - 1].score === undefined ? '—' : entry.reviews[entry.reviews.length - 1].score }),
              }))
              : null,
          ].filter(Boolean))

      // Two axes, because two different questions get asked here:
      //
      //   renders   「我刚渲的这一张，和上一张比，变了什么？」 — same revision, one
      //             generation apart. This is the default, because it is the question
      //             a person has right after clicking render, and because a preview
      //             render does not create a revision, so the revision axis could not
      //             express it at all (§13.5B).
      //   revisions 「这个版本和那个版本比，变了什么？」 — the axis SPEC §14.2 and the
      //             M4 brief describe, kept because it is the one that survives a
      //             scene change.
      const pair = renderPairOf(entryOf(right), revisions)
      const resultMode = state.compareMode === 'result'
      const rendersMode = !resultMode && state.compareMode !== 'revisions'
      const editorComparison = state.editorComparison?.projectId === state.activeProjectId
        && state.editorComparison.before === left && state.editorComparison.after === right ? state.editorComparison : null
      const editPair = editorComparison ? (editorComparison.resolved ? editorComparison : editorPreviewPair(editorComparison)) : null
      const editMissing = editPair?.reason === 'unknown-settings' ? t('editor.unknownSettings') : t('editor.missingBaseline')
      const editorPanes = editPair ? [
        imagePane('left', left, editPair.beforeArtifact, editMissing),
        imagePane('right', right, editPair.afterArtifact, t('preview.noneForRevision')),
      ] : null
      const renderPairPanes = [
        imagePane('left', pair.previous === null ? t('preview.lastRender') : t('preview.lastRenderOf', { revision: pair.previous.sourceRevision || '—' }), pair.previous,
          t('preview.noPrevious')),
        imagePane('right', t('preview.thisRenderOf', { revision: pair.current ? pair.current.sourceRevision || '—' : right }), pair.current,
          t('preview.notRenderedHere')),
      ]

      return el('div', { 'data-view': ctx.lighttable ? undefined : 'preview' },
        ErrorBox({ error: state.error }),
        el('div', { className: 'db-tabs' },
          Button({
            tone: 'primary',
            action: 'render-preview',
            disabled: state.previewBusy || state.activeProjectId === null || state.busy?.patch || state.busy?.editor || state.busy?.assembly || state.busy?.restore,
            onClick: actions.renderPreview,
            children: state.previewBusy ? t('preview.rendering') : t('preview.render'),
          }),
          Notice(state.previewResult, { border: 0, padding: '0 6px', marginBottom: 0 }),
          state.notices.preview?.kind === 'creation' && state.notices.preview.projectId === state.activeProjectId
            ? Notice(state.notices.preview, { border: 0, padding: '0 6px', marginBottom: 0 })
            : Notice(placementPreviewNotice(state), { border: 0, padding: '0 6px', marginBottom: 0 }),
        ),
        el('div', { className: 'db-tabs' },
          el('span', { className: 'db-muted' }, t('preview.compare')),
          el('button', { type: 'button', className: 'db-btn', 'data-compare-mode': 'result', 'data-active': String(resultMode),
            onClick: () => actions.setCompareMode('result'),
          }, t('preview.latest')),
          el('button', {
            type: 'button', className: 'db-btn', 'data-compare-mode': 'renders', 'data-active': String(rendersMode),
            onClick: () => actions.setCompareMode('renders'),
          }, t('preview.lastVsThis')),
          el('button', {
            type: 'button', className: 'db-btn', 'data-compare-mode': 'revisions', 'data-active': String(!rendersMode && !resultMode),
            onClick: () => actions.setCompareMode('revisions'),
          }, t('preview.twoRevisions')),
          el('span', { style: { flex: 1 } }),
          resultMode ? null : rendersMode
            ? el('span', { className: 'db-inline' },
              el('span', { className: 'db-muted' }, t('tab.revisions')),
              el('select', {
                className: 'db-input', 'data-field': 'compare-revision', style: { width: 'auto' }, value: right || '',
                onChange: event => {
                  actions.pickCompare('left', event.target.value)
                  actions.pickCompare('right', event.target.value)
                },
              }, revisions.map(entry => el('option', { key: entry.revision, value: entry.revision }, entry.revision))))
            : el('span', { className: 'db-inline' },
              el('select', {
                className: 'db-input', 'data-field': 'compare-left', style: { width: 'auto' }, value: left || '',
                onChange: event => actions.pickCompare('left', event.target.value),
              }, revisions.map(entry => el('option', { key: entry.revision, value: entry.revision }, entry.revision))),
              el('span', { className: 'db-muted' }, '↔'),
              el('select', {
                className: 'db-input', 'data-field': 'compare-right', style: { width: 'auto' }, value: right || '',
                onChange: event => actions.pickCompare('right', event.target.value),
              }, revisions.map(entry => el('option', { key: entry.revision, value: entry.revision }, entry.revision))),
              state.activeProjectId ? Button({ action: 'diff', onClick: () => actions.diff(left, right), children: t('preview.structuralDiff') }) : null),
        ),
        el('div', { style: { paddingTop: '2px' } },
          resultMode ? null : rendersMode ? PreviewConditions(pair.previous, pair.current)
            : editPair ? PreviewConditions(editPair.beforeArtifact, editPair.afterArtifact) : PreviewConditions(sheetOf(entryOf(left)), sheetOf(entryOf(right))),
          resultMode
            ? ctx.lighttable ? null : el('div', { style: { maxWidth: '960px', margin: '0 auto' } }, imagePane('current', t('preview.latest'), sheetOf(entryOf(state.currentRevision)), t('preview.noneForRevision')))
            : el('div', { className: 'db-grid' }, rendersMode ? renderPairPanes : editorPanes || [revisionPane(entryOf(left), 'left'), revisionPane(entryOf(right), 'right')]),
          state.diff ? el('div', { className: 'db-card', 'data-diff': state.diff.identical ? 'identical' : 'changed' },
            el('h4', null, `${state.diff.fromRevision} → ${state.diff.toRevision}：${state.diff.identical ? t('preview.identical') : t('preview.changeCount', { count: state.diff.totalChanges })}`),
            state.diff.identical ? null : el('div', null,
              Object.entries(state.diff.collections)
                .filter(([, entry]) => entry.added.length + entry.removed.length + entry.changed.length > 0)
                .map(([kind, entry]) => el('div', { key: kind },
                  el('strong', null, kind === 'halfLaps' ? t('editor.halfLap.title') : kind),
                  entry.added.length > 0 ? el('div', { className: 'db-muted db-mono' }, `+ ${entry.added.join(', ')}`) : null,
                  entry.removed.length > 0 ? el('div', { className: 'db-muted db-mono' }, `- ${entry.removed.join(', ')}`) : null,
                  entry.changed.map(change => el('div', { key: change.id, className: 'db-muted db-mono' },
                    `~ ${change.id}: ${change.fields.map(field => `${field.field} ${JSON.stringify(field.from)} → ${JSON.stringify(field.to)}`).join('; ')}`)))),
              state.diff.project.length > 0 ? el('div', { className: 'db-muted db-mono' }, `project: ${state.diff.project.map(field => `${field.field} ${JSON.stringify(field.from)} → ${JSON.stringify(field.to)}`).join('; ')}`) : null,
              state.diff.world.length > 0 ? el('div', { className: 'db-muted db-mono' }, `world: ${state.diff.world.map(field => `${field.field} ${JSON.stringify(field.from)} → ${JSON.stringify(field.to)}`).join('; ')}`) : null,
            ),
          ) : null,
          state.diffError ? ErrorBox({ error: state.diffError }) : null,
        ),
        ctx.lighttable ? Disclosure(ctx, 'inspection', t('inspection.title'), { className: 'db-tool-disclosure' }, InspectionPanel(ctx)) : InspectionPanel(ctx),
      )
    }

    function MotionEditor(ctx) {
      const { state, actions } = ctx, draft = motionDraftFor(state), work = state.motionWork?.[motionKey(state)] || {}
      if (!draft) return null
      const available = state.motionPreviewSupported && state.editableSnapshotAvailability?.available === true
      const busy = Boolean(work.busy), frozen = busy || Boolean(draft.result) || state.busy.patch, stale = draft.baseRevision !== state.currentRevision
      const invalid = !validMotionDraft(draft), result = draft.result
      const fullFrameChecked = result?.frameAudit?.schemaVersion === 'deepblend.motion-frame-audit-summary/v1' && result.frameAudit.scope === 'evaluated-mesh-vertices'
        && result.frameAudit.frameStart === result.frameStart && result.frameAudit.frameEnd === result.frameEnd
        && result.frameAudit.frameCount === result.video?.frames && result.frameAudit.cameraId === result.cameraId
        && Array.isArray(result.frameAudit.entityIds) && editorEqual(result.frameAudit.entityIds, [...draft.entityIds].sort())
        && /^[a-f0-9]{64}$/.test(result.frameAudit.checkpointSha256 || '')
      const value = (field, label, min, max, step) => el('label', { className: 'db-row' }, label, el('input', {
        className: 'db-input', type: 'number', 'data-field': `motion-${field}`, value: draft[field], min, max, step, disabled: frozen,
        onChange: event => actions.setMotionValue(field, event.target.value), style: { width: '100px' } }))
      return el('section', { className: 'db-card', 'data-motion-editor': true },
        el('h4', null, t('motion.title')), el('p', { className: 'db-muted' }, t('motion.help')),
        !available ? el('p', { role: 'status', className: 'db-muted' }, t('motion.local')) : null,
        el('label', { className: 'db-row' }, t('motion.camera'), el('select', { className: 'db-input', 'data-field': 'motion-camera', value: draft.cameraId, disabled: frozen,
          onChange: event => actions.setMotionValue('cameraId', event.target.value) }, draft.cameras.map(id => el('option', { key: id, value: id, disabled: Boolean(draft.cameraRestrictions?.[id]) },
            draft.cameraRestrictions?.[id] === 'animated' ? t('motion.cameraAnimatedOption', { camera: id })
              : draft.cameraRestrictions?.[id] === 'targeted' ? t('motion.cameraTargetedOption', { camera: id }) : id)))),
        draft.cameraRestrictions?.[draft.cameraId] ? el('p', { className: 'db-muted', role: 'status', 'data-motion-camera-restriction': draft.cameraRestrictions[draft.cameraId] },
          draft.cameraRestrictions[draft.cameraId] === 'animated' ? t('motion.cameraAnimated') : t('motion.cameraTargeted')) : null,
        draft.taggedOverflow ? el('p', { className: 'db-error', role: 'status' }, t('motion.tooMany')) : null,
        Disclosure(ctx, 'motion-parts', t('motion.subject'), {},
          draft.completeEntityIds?.length ? Button({ action: 'motion-whole-lamp', disabled: frozen, onClick: () => actions.setMotionValue('entityIds', draft.completeEntityIds), children: t('motion.wholeLamp') }) : null,
          draft.taggedEntityIds?.length ? Button({ action: 'motion-tagged', disabled: frozen, onClick: () => actions.setMotionValue('entityIds', draft.taggedEntityIds), children: t('motion.tagged') }) : null,
          draft.taggedEntityIds?.length ? el('p', { className: 'db-muted' }, t('motion.taggedHint')) : null,
          el('div', { style: { maxHeight: '200px', overflowY: 'auto' } }, draft.entities.map(entity => el('label', { className: 'db-row', key: entity.id },
            el('input', { type: 'checkbox', 'data-field': 'motion-part', 'data-entity-id': entity.id, checked: draft.entityIds.includes(entity.id),
              disabled: frozen || entity.visible === false || !draft.entityIds.includes(entity.id) && draft.entityIds.length >= 128,
              onChange: event => actions.setMotionValue('entityIds', event.target.checked ? [...draft.entityIds, entity.id] : draft.entityIds.filter(id => id !== entity.id)) }), entity.id, entity.visible === false ? t('motion.hidden') : '')))),
        value('seconds', t('motion.duration'), 1, 10, 1), value('amount', t('motion.amount'), 1, 20, 1),
        el('label', { className: 'db-row' }, t('motion.direction'), el('select', { className: 'db-input', 'data-field': 'motion-direction', value: draft.direction, disabled: frozen,
          onChange: event => actions.setMotionValue('direction', event.target.value) },
          el('option', { value: 'forward' }, t('motion.forward')), el('option', { value: 'backward' }, t('motion.backward')))),
        el('label', { className: 'db-row' }, el('input', { type: 'checkbox', 'data-field': 'motion-extend', checked: draft.allowRangeExtension, disabled: frozen,
          onChange: event => actions.setMotionValue('allowRangeExtension', event.target.checked) }), t('motion.extend')),
        result?.saveAttempted && !work.error && !busy ? el('p', { role: 'status', className: 'db-muted' }, t('motion.uncertain'))
          : stale && !result?.saveAttempted ? el('p', { className: 'db-error', role: 'status' }, t('motion.stale'))
            : invalid && !result ? el('p', { className: 'db-muted' }, t('motion.invalid')) : null,
        el('p', { className: 'db-muted' }, t('motion.limit')),
        fullFrameChecked ? el('p', { className: 'db-muted', 'data-motion-full-frame-check': true }, t('motion.fullCheck')) : null,
        fullFrameChecked && result.frameAudit.savedAuditSupported === true ? el('p', { className: 'db-muted', 'data-motion-saved-frame-check': true }, t('motion.savedCheck')) : null,
        result?.saveAttempted && !busy ? el('p', { className: 'db-muted' }, t('motion.abandonHelp')) : null,
        result ? el('video', { controls: true, preload: 'metadata', 'data-motion-video': result.id, style: { display: 'block', width: '100%', maxWidth: '480px' },
          src: projectRoute(draft.projectId, `/motion-previews/${result.id}/video`) }) : null,
        el('div', { className: 'db-inline', style: { flexWrap: 'wrap' } },
          !result ? Button({ action: 'motion-preview', tone: 'primary', disabled: !available || busy || stale || invalid || Object.values(state.busy).some(Boolean), onClick: actions.previewMotion, children: work.busy === 'preview' ? t('motion.generating') : t('motion.preview') }) : null,
          work.busy === 'preview' ? Button({ action: 'motion-cancel', onClick: actions.cancelMotion, children: t('motion.cancel') }) : null,
          result ? Button({ action: 'motion-save', tone: 'primary', disabled: !available || busy || draft.storageError || stale && !result.saveAttempted || result.expiresAt <= Date.now() && !result.saveAttempted,
            onClick: actions.saveMotion, children: work.busy === 'save' ? t('motion.saving') : result.saveAttempted ? t('motion.retry') : t('motion.save') }) : null,
          !busy ? Button({ action: 'motion-discard', onClick: actions.discardMotion, children: result?.saveAttempted ? t('motion.abandon') : result ? t('motion.discard') : t('motion.reset') }) : null),
        work.error ? el('p', { className: 'db-error', role: 'alert', 'data-motion-error': true }, work.error) : null,
        work.message ? el('p', { role: 'status', 'data-motion-message': true }, work.message) : null)
    }

    function renderSingleFrameLink(state, job) {
      if (!state.renderFrameDownloadSupported || state.editableSnapshotAvailability?.available !== true
        || !/^[a-f0-9]{64}$/.test(state.storeIdentity || '') || job.status !== 'completed' || job.delivery?.verified !== true
        || !/^r[0-9]{4,}$/.test(job.revisionId || '') || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/.test(job.jobId || '')
        || !Number.isSafeInteger(job.frameStart) || job.frameStart < 1 || job.frameStart > 999999 || job.frameStart !== job.frameEnd) return null
      // A published still receipt already pins its frame and digest. Polling may
      // skip provenance for a busy project; do not hide a valid still in that case.
      const frames = job.delivery?.kind === 'still' ? [job.delivery.image].filter(frame => frame?.frame === job.frameStart)
        : Array.isArray(job.provenance?.frames) ? job.provenance.frames.filter(frame => frame?.frame === job.frameStart) : []
      if (frames.length !== 1 || !/^[a-f0-9]{64}$/.test(frames[0].sha256 || '')) return null
      const sha256 = frames[0].sha256
      return el('a', { className: 'db-btn', 'data-action': `download-frame:${job.jobId}`,
        href: projectRoute(state.activeProjectId, `/jobs/${encodeURIComponent(job.jobId)}/frames/${job.frameStart}?revision=${encodeURIComponent(job.revisionId)}&sha256=${sha256}&storeIdentity=${state.storeIdentity}`),
        download: true }, t('jobs.downloadFrame', { revision: job.revisionId, frame: job.frameStart }))
    }

    function WideFramePreparation({ state, actions }) {
      const plan = wideFramePlan(state.selected?.scene), motion = motionDraftFor(state)
      const available = state.deliveryAspectPresetSupported && /^[a-f0-9]{64}$/.test(state.storeIdentity || '') && plan
      const pending = available && (projectHasUnsavedDrafts(state) || Boolean(motion?.result || motion?.touched || state.motionWork[motionKey(state)]?.busy))
      return el('section', { className: 'db-card', 'data-wide-frame': available ? plan.changed ? 'change' : 'ready' : 'unavailable' },
        el('h4', null, t('aspect.title')),
        !available ? el('p', { className: 'db-muted' }, t('aspect.unavailable'))
          : !plan.changed ? el('p', { className: 'db-muted' }, t('aspect.done'))
            : el('div', null, el('p', { className: 'db-muted' }, t('aspect.help')),
              plan.profiles.map(item => el('p', { key: item.name, 'data-wide-profile': item.name }, t('aspect.change', { profile: item.name, before: item.before.join('×'), after: item.after.join('×') }))),
              pending ? el('p', { className: 'db-muted' }, t('aspect.pending')) : null,
              Button({ action: 'save-wide-frame', tone: 'primary', disabled: pending || Object.values(state.busy).some(Boolean), onClick: actions.saveWideFrame, children: t('aspect.apply') })))
    }

    function JobDeliveryActions(state, actions, job) {
      const frame = renderSingleFrameLink(state, job)
      const copy = snapshotJobSelection(state, job)
      const video = state.renderVideoDownloadSupported && state.editableSnapshotAvailability?.available === true
        && /^[a-f0-9]{64}$/.test(state.storeIdentity || '') && job.status === 'completed' && job.delivery?.verified === true
        && /^r[0-9]{4,}$/.test(job.revisionId || '') && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/.test(job.jobId || '')
        && /^[a-f0-9]{64}$/.test(job.delivery.sha256 || '')
        ? el('a', { className: 'db-btn', 'data-action': `download-video:${job.jobId}`,
          href: projectRoute(state.activeProjectId, `/jobs/${encodeURIComponent(job.jobId)}/video?revision=${encodeURIComponent(job.revisionId)}&sha256=${job.delivery.sha256}&storeIdentity=${state.storeIdentity}`),
          download: true }, t('jobs.downloadVideo', { revision: job.revisionId })) : null
      const path = !video && typeof job.delivery?.videoPath === 'string' && job.delivery.videoPath
      if (!frame && !video && !copy && !path) return null
      return el('div', { className: 'db-inline' }, frame, video,
        copy ? Button({ action: `snapshot-include-delivery:${job.jobId}`, disabled: copy.disabled,
          onClick: event => {
            const mount = event?.currentTarget?.closest('.db-root')?.parentElement
            if (actions.includeDeliveryInSnapshot(job.jobId, job.revisionId, snapshotContextKey(state))) {
              mount?.ownerDocument.defaultView?.requestAnimationFrame(() => mount.querySelector('[data-editable-snapshot]')?.focus())
            }
          },
          children: t('snapshot.includeJob') }) : null,
        path ? el('div', { className: 'db-muted db-mono' }, `video ${path}`) : null)
    }

    function buildPosterComposeBody(state, draft, sizePreset, { includePosterId = false } = {}) {
      const headline = String(draft.headline || '').trim()
      if (!headline) return { ok: false, error: null }
      const revision = draft.revision || state.currentRevision || ''
      const sources = posterSourceOptions(state, revision)
      let sourceFields = {}
      if (draft.sourceKey) {
        const chosen = sources.find(item => item.key === draft.sourceKey)
        if (!chosen) return { ok: false, error: t('poster.sourceUnknown') }
        sourceFields = chosen.kind === 'still'
          ? {
            renderJobId: chosen.renderJobId,
            frame: chosen.frame,
            ...(chosen.cameraId ? { cameraId: chosen.cameraId } : {}),
          }
          : { sourcePath: chosen.path }
      } else if (draft.sourcePath) {
        const chosen = sources.find(item => item.path === draft.sourcePath)
        sourceFields = chosen?.kind === 'still'
          ? {
            renderJobId: chosen.renderJobId,
            frame: chosen.frame,
            ...(chosen.cameraId ? { cameraId: chosen.cameraId } : {}),
          }
          : { sourcePath: draft.sourcePath }
      }
      const badges = String(draft.badgesText || '')
        .split(/[,，、]/)
        .map(item => item.trim())
        .filter(Boolean)
        .slice(0, 4)
      const accent = String(draft.accentColor || '').trim()
      const rawScrim = String(draft.scrimOpacity ?? '').trim()
      const parsedScrim = rawScrim === '' ? null : Number(rawScrim)
      const theme = {
        mode: ['auto', 'dark', 'light'].includes(draft.themeMode) ? draft.themeMode : 'auto',
        ...(/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(accent) ? { accentColor: accent } : {}),
        ...(parsedScrim !== null && Number.isFinite(parsedScrim) && parsedScrim >= 0 && parsedScrim <= 1 ? { scrimOpacity: parsedScrim } : {}),
      }
      const rawMargin = String(draft.safeMargin ?? '').trim()
      const parsedMargin = rawMargin === '' ? null : Number(rawMargin)
      const layout = {
        imageFit: ['cover', 'contain'].includes(draft.imageFit) ? draft.imageFit : 'cover',
        ...(parsedMargin !== null && Number.isFinite(parsedMargin) && parsedMargin >= 0.02 && parsedMargin <= 0.2 ? { safeMargin: parsedMargin } : {}),
        showSafeGuides: draft.showSafeGuides === true,
      }
      const posterId = includePosterId ? String(draft.posterId || '').trim() : ''
      return {
        ok: true,
        value: {
          ...(revision ? { revision } : {}),
          ...sourceFields,
          ...(posterId ? { posterId } : {}),
          sizePreset,
          template: draft.template || 'editorial-minimal',
          headline,
          ...(String(draft.subheadline || '').trim() ? { subheadline: String(draft.subheadline).trim() } : {}),
          ...(String(draft.eyebrow || '').trim() ? { eyebrow: String(draft.eyebrow).trim() } : {}),
          ...(badges.length ? { badges } : {}),
          ...(String(draft.footer || '').trim() ? { footer: String(draft.footer).trim() } : {}),
          theme,
          layout,
        },
      }
    }

    function posterDraftFor(state) {
      const projectId = state.activeProjectId
      const pKey = posterContextKey(state)
      const saved = pKey ? state.posterDrafts?.[pKey] : null
      const defaultRevision = state.currentRevision || state.selected?.revisions?.at(-1)?.revision || ''
      const defaultHeadline = state.selected?.project?.title || projectId || 'DeepBlend Studio'
      if (!saved) {
        return {
          revision: defaultRevision,
          sourceKey: '',
          sourcePath: '',
          posterId: '',
          batchPresets: ['poster-3x4', 'poster-16x9'],
          sizePreset: 'poster-3x4',
          template: 'editorial-minimal',
          themeMode: 'auto',
          accentColor: '',
          scrimOpacity: '',
          imageFit: 'cover',
          safeMargin: '0.065',
          showSafeGuides: false,
          headline: defaultHeadline,
          subheadline: '',
          eyebrow: '',
          badgesText: '',
          footer: '',
        }
      }
      return {
        sourceKey: '',
        sourcePath: '',
        posterId: '',
        batchPresets: ['poster-3x4', 'poster-16x9'],
        scrimOpacity: '',
        imageFit: 'cover',
        safeMargin: '0.065',
        showSafeGuides: false,
        ...saved,
        revision: saved.revision || defaultRevision,
      }
    }

    function posterSourceOptions(state, revision) {
      const targetRev = revision || state.currentRevision
      const options = []
      const seen = new Set()
      for (const job of state.jobs || []) {
        if (job.revisionId !== targetRev || !snapshotImageJob(job)) continue
        const frame = job.delivery.image.frame
        const width = job.delivery.image.width ?? job.renderConfig?.resolution?.[0] ?? '?'
        const height = job.delivery.image.height ?? job.renderConfig?.resolution?.[1] ?? '?'
        const camera = job.cameraId || '—'
        const path = `renders/${job.jobId}/frames/frame_${String(frame).padStart(4, '0')}.png`
        const key = `still:${job.jobId}:${frame}`
        if (seen.has(key)) continue
        seen.add(key)
        options.push({
          key,
          kind: 'still',
          verified: true,
          revision: targetRev,
          renderJobId: job.jobId,
          frame,
          cameraId: job.cameraId || null,
          width,
          height,
          sha256: job.delivery.image.sha256,
          path,
          label: t('poster.sourceStillOption', {
            jobId: job.jobId, revision: targetRev, camera, frame, width, height,
          }),
        })
      }
      const revEntry = (state.previews?.revisions || []).find(item => item.revision === targetRev)
      for (const item of revEntry?.previews || []) {
        if (!item?.path) continue
        const key = `preview:${item.path}`
        if (seen.has(key)) continue
        seen.add(key)
        const camera = item.cameraId || 'preview'
        const frame = item.frame ?? '?'
        const width = item.width ?? '?'
        const height = item.height ?? '?'
        options.push({
          key,
          kind: 'preview',
          verified: false,
          revision: targetRev,
          renderJobId: null,
          frame: item.frame ?? null,
          cameraId: item.cameraId || null,
          width,
          height,
          sha256: item.sha256 || null,
          path: item.path,
          label: t('poster.sourcePreviewOption', {
            revision: targetRev, camera, frame, width, height,
          }),
        })
      }
      return options
    }

    function posterRatioShortLabel(preset) {
      if (preset === 'poster-3x4') return t('snapshot.ratio3x4Short')
      if (preset === 'poster-9x16') return t('snapshot.ratio9x16Short')
      if (preset === 'poster-16x9') return t('snapshot.ratio16x9Short')
      if (preset === 'poster-1x1') return t('snapshot.ratio1x1Short')
      return preset || '—'
    }

    function posterSourceBadge(poster) {
      const source = poster?.source
      if (!source || typeof source !== 'object') return { tone: 'bad', text: t('poster.sourceBadgeMissing') }
      if (source.kind === 'render-frame' && source.renderJobId && Number.isSafeInteger(source.frame)) {
        return {
          tone: 'ok',
          text: t('poster.sourceBadgeStill', {
            jobId: source.renderJobId,
            camera: source.cameraId || '—',
            frame: source.frame,
            width: source.width ?? '?',
            height: source.height ?? '?',
          }),
        }
      }
      return { tone: 'warn', text: t('poster.sourceBadgePreview') }
    }

    function PosterStudioCard(ctx) {
      const { state, actions } = ctx
      const projectId = state.activeProjectId
      const pKey = posterContextKey(state)
      if (!projectId || !pKey) return null
      const supported = state.posterComposeSupported === true
      const draft = posterDraftFor(state)
      const work = state.posterWork?.[pKey] || {}
      const busy = Boolean(work.busy)
      const revisions = state.selected?.revisions || []
      const sources = posterSourceOptions(state, draft.revision)
      const selectedSource = draft.sourceKey
        ? sources.find(item => item.key === draft.sourceKey) || null
        : (draft.sourcePath ? sources.find(item => item.path === draft.sourcePath) || null : null)
      const selectValue = selectedSource ? selectedSource.key : (draft.sourceKey || draft.sourcePath || '')
      const posters = state.posters || []
      const headlineMissing = !String(draft.headline || '').trim()
      const typedPosterId = String(draft.posterId || '').trim()
      const overwriting = Boolean(typedPosterId && posters.some(item => item.revision === draft.revision && item.posterId === typedPosterId))
      const batchPresets = Array.isArray(draft.batchPresets) ? draft.batchPresets.filter(id => Boolean(POSTER_RATIO_LABELS[id])) : []
      const batchItems = Array.isArray(work.batchItems) ? work.batchItems : []
      const allRatioPresets = ['poster-3x4', 'poster-16x9', 'poster-9x16', 'poster-1x1']
      const imageFitValue = ['cover', 'contain'].includes(draft.imageFit) ? draft.imageFit : 'cover'
      const singleCropWarning = computePosterCropWarning(selectedSource, draft.sizePreset || 'poster-3x4', imageFitValue, draft.template || 'editorial-minimal')
      const batchCropWarnings = batchPresets
        .map(preset => computePosterCropWarning(selectedSource, preset, imageFitValue, draft.template || 'editorial-minimal'))
        .filter(Boolean)

      return el('section', { className: 'db-card', 'data-poster-studio': projectId },
        el('h4', null, t('poster.title')),
        el('p', { className: 'db-muted' }, t('poster.hint')),
        !supported ? el('p', { className: 'db-muted', 'data-poster-unsupported': true }, t('poster.unsupported')) : null,
        el('div', { className: 'db-inline', style: { flexWrap: 'wrap', alignItems: 'end', marginTop: '8px' } },
          el('label', { className: 'db-field', style: { flex: '1 1 160px' } }, t('poster.revision'),
            el('select', { className: 'db-input', 'data-field': 'poster-revision', value: draft.revision, disabled: !supported || busy,
              onChange: event => actions.setPosterField('revision', event.target.value) },
            revisions.map(item => el('option', { key: item.revision, value: item.revision },
              item.revision + (item.isCurrent ? ` · ${t('revisions.current')}` : ''))))),
          el('label', { className: 'db-field', style: { flex: '2 1 260px' } }, t('poster.source'),
            el('select', { className: 'db-input', 'data-field': 'poster-source', value: selectValue, disabled: !supported || busy,
              onChange: event => actions.setPosterField('sourceKey', event.target.value) },
            el('option', { value: '' }, t('poster.sourceAuto')),
            selectValue && !selectedSource
              ? el('option', { value: selectValue }, selectValue) : null,
            sources.map(item => el('option', { key: item.key, value: item.key }, item.label)))),
          el('label', { className: 'db-field', style: { flex: '1 1 200px' } }, t('poster.sizePreset'),
            el('select', { className: 'db-input', 'data-field': 'poster-size-preset', value: draft.sizePreset, disabled: !supported || busy,
              onChange: event => actions.setPosterField('sizePreset', event.target.value) },
            el('option', { value: 'poster-3x4' }, t('poster.ratio3x4')),
            el('option', { value: 'poster-9x16' }, t('poster.ratio9x16')),
            el('option', { value: 'poster-16x9' }, t('poster.ratio16x9')),
            el('option', { value: 'poster-1x1' }, t('poster.ratio1x1')))),
          el('label', { className: 'db-field', style: { flex: '1 1 200px' } }, t('poster.template'),
            el('select', { className: 'db-input', 'data-field': 'poster-template', value: draft.template, disabled: !supported || busy,
              onChange: event => actions.setPosterField('template', event.target.value) },
            el('option', { value: 'editorial-minimal' }, t('poster.tplEditorial')),
            el('option', { value: 'product-hero' }, t('poster.tplHero')),
            el('option', { value: 'architectural-split' }, t('poster.tplSplit')),
            el('option', { value: 'social-vertical' }, t('poster.tplSocial')))),
        ),
        el('div', { className: 'db-poster-source-note', 'data-poster-source-summary': selectedSource?.kind || (selectValue ? 'unknown' : 'auto') },
          selectedSource?.kind === 'still'
            ? el('span', null, Badge({ tone: 'ok', children: t('poster.stillVerifiedNote', {
              jobId: selectedSource.renderJobId, revision: selectedSource.revision,
              camera: selectedSource.cameraId || '—', frame: selectedSource.frame,
              width: selectedSource.width, height: selectedSource.height,
            }) }))
            : selectedSource?.kind === 'preview'
              ? el('span', { className: 'db-error' }, t('poster.previewTrialWarning'))
              : el('span', { className: 'db-muted' }, selectValue ? t('poster.sourceUnknown') : t('poster.sourceAutoNote'))),
        el('div', { className: 'db-inline', style: { flexWrap: 'wrap', alignItems: 'end', marginTop: '8px' } },
          el('label', { className: 'db-field', style: { flex: '2 1 260px' } }, t('poster.headline'),
            el('input', { className: 'db-input', 'data-field': 'poster-headline', value: draft.headline, maxLength: 120,
              placeholder: t('poster.headlinePlaceholder'), disabled: !supported || busy,
              onChange: event => actions.setPosterField('headline', event.target.value) })),
          el('label', { className: 'db-field', style: { flex: '2 1 260px' } }, t('poster.subheadline'),
            el('input', { className: 'db-input', 'data-field': 'poster-subheadline', value: draft.subheadline, maxLength: 240,
              placeholder: t('poster.subheadlinePlaceholder'), disabled: !supported || busy,
              onChange: event => actions.setPosterField('subheadline', event.target.value) })),
          el('label', { className: 'db-field', style: { flex: '1 1 180px' } }, t('poster.eyebrow'),
            el('input', { className: 'db-input', 'data-field': 'poster-eyebrow', value: draft.eyebrow, maxLength: 80,
              placeholder: t('poster.eyebrowPlaceholder'), disabled: !supported || busy,
              onChange: event => actions.setPosterField('eyebrow', event.target.value) })),
        ),
        el('div', { className: 'db-inline', style: { flexWrap: 'wrap', alignItems: 'end', marginTop: '8px' } },
          el('label', { className: 'db-field', style: { flex: '2 1 240px' } }, t('poster.badges'),
            el('input', { className: 'db-input', 'data-field': 'poster-badges', value: draft.badgesText, maxLength: 140,
              placeholder: t('poster.badgesPlaceholder'), disabled: !supported || busy,
              onChange: event => actions.setPosterField('badgesText', event.target.value) })),
          el('label', { className: 'db-field', style: { flex: '1 1 180px' } }, t('poster.footer'),
            el('input', { className: 'db-input', 'data-field': 'poster-footer', value: draft.footer, maxLength: 120,
              placeholder: t('poster.footerPlaceholder'), disabled: !supported || busy,
              onChange: event => actions.setPosterField('footer', event.target.value) })),
          el('label', { className: 'db-field', style: { flex: '1 1 180px' } }, t('poster.themeMode'),
            el('select', { className: 'db-input', 'data-field': 'poster-theme', value: draft.themeMode, disabled: !supported || busy,
              onChange: event => actions.setPosterField('themeMode', event.target.value) },
            el('option', { value: 'auto' }, t('poster.themeAuto')),
            el('option', { value: 'dark' }, t('poster.themeDark')),
            el('option', { value: 'light' }, t('poster.themeLight')))),
          el('label', { className: 'db-field', style: { flex: '0 1 130px' } }, t('poster.accentColor'),
            el('input', { className: 'db-input db-mono', 'data-field': 'poster-accent-color', value: draft.accentColor, maxLength: 7,
              placeholder: t('poster.accentPlaceholder'), disabled: !supported || busy,
              onChange: event => actions.setPosterField('accentColor', event.target.value) })),
          el('label', { className: 'db-field', style: { flex: '1 1 220px' } }, t('poster.posterId'),
            el('input', { className: 'db-input db-mono', 'data-field': 'poster-id', value: draft.posterId || '', maxLength: 64,
              placeholder: t('poster.posterIdPlaceholder'), disabled: !supported || busy,
              onChange: event => actions.setPosterField('posterId', event.target.value) })),
        ),
        el('div', { className: 'db-inline', style: { flexWrap: 'wrap', alignItems: 'end', marginTop: '8px' } },
          el('label', { className: 'db-field', style: { flex: '1 1 200px' } }, t('poster.imageFit'),
            el('select', { className: 'db-input', 'data-field': 'poster-image-fit', value: imageFitValue, disabled: !supported || busy,
              onChange: event => actions.setPosterField('imageFit', event.target.value) },
            el('option', { value: 'cover' }, t('poster.fitCover')),
            el('option', { value: 'contain' }, t('poster.fitContain')))),
          el('label', { className: 'db-field', style: { flex: '0 1 140px' } }, t('poster.safeMargin'),
            el('input', { className: 'db-input db-mono', type: 'number', min: '0.02', max: '0.2', step: '0.005',
              'data-field': 'poster-safe-margin', value: draft.safeMargin ?? '0.065', disabled: !supported || busy,
              onChange: event => actions.setPosterField('safeMargin', event.target.value) })),
          el('label', { className: 'db-field', style: { flex: '1 1 170px' } }, t('poster.scrimOpacity'),
            el('input', { className: 'db-input db-mono', type: 'number', min: '0', max: '1', step: '0.02',
              'data-field': 'poster-scrim-opacity', value: draft.scrimOpacity ?? '', placeholder: t('poster.scrimPlaceholder'),
              disabled: !supported || busy, onChange: event => actions.setPosterField('scrimOpacity', event.target.value) })),
          el('label', { className: 'db-inline', style: { flex: '1 1 180px', paddingBottom: '6px' } },
            el('input', { type: 'checkbox', 'data-field': 'poster-show-safe-guides', checked: draft.showSafeGuides === true,
              disabled: !supported || busy, onChange: event => actions.setPosterField('showSafeGuides', event.target.checked) }),
            el('span', null, t('poster.showSafeGuides'))),
        ),
        el('p', { className: 'db-muted', style: { marginTop: '4px', marginBottom: 0, fontSize: '12px' } }, t('poster.scrimExplicitHint')),
        singleCropWarning || batchCropWarnings.length > 0 ? el('div', {
          className: 'db-poster-source-note', 'data-poster-crop-warning': 'high', role: 'status',
          style: { borderLeft: '3px solid var(--db-warn, #d97706)' },
        },
        singleCropWarning ? el('p', { className: 'db-error', style: { margin: '0 0 4px' } }, t('poster.cropWarningSingle', {
          srcW: singleCropWarning.srcW,
          srcH: singleCropWarning.srcH,
          ratio: singleCropWarning.ratio,
          pct: singleCropWarning.croppedPercent,
          axis: singleCropWarning.axis === 'horizontal' ? t('poster.cropAxisHorizontal') : t('poster.cropAxisVertical'),
        })) : null,
        batchCropWarnings.length > 0 ? el('p', { className: 'db-error', style: { margin: '0 0 6px' } }, t('poster.cropWarningBatch', {
          items: batchCropWarnings.map(w => `${w.ratio} (-${w.croppedPercent}% ${w.axis === 'horizontal' ? t('poster.cropAxisHorizontal') : t('poster.cropAxisVertical')})`).join(', '),
        })) : null,
        Button({ action: 'poster-use-contain', disabled: !supported || busy,
          onClick: () => actions.setPosterField('imageFit', 'contain'), children: t('poster.useContain') })) : null,
        overwriting ? el('p', { className: 'db-error', 'data-poster-overwrite-warning': typedPosterId, style: { marginTop: '6px' } },
          t('poster.overwriteWarning', { posterId: typedPosterId })) : null,
        el('div', { className: 'db-inline', style: { marginTop: '10px', flexWrap: 'wrap' } },
          Button({ tone: 'primary', action: 'compose-poster', disabled: !supported || busy || headlineMissing || !draft.revision,
            onClick: actions.composePoster, children: busy ? t('poster.composing') : (work.notice && !work.notice.ok ? t('poster.retrySingle') : t('poster.compose')) }),
        ),
        el('div', { className: 'db-poster-batch', 'data-poster-batch': true },
          el('strong', null, t('poster.batchTitle')),
          el('p', { className: 'db-muted', style: { margin: 0 } }, t('poster.batchHint')),
          selectedSource?.kind !== 'still' ? el('p', { className: 'db-muted', style: { margin: 0 } }, t('poster.batchNoStillNote')) : null,
          el('div', { className: 'db-poster-batch-ratios' }, allRatioPresets.map(preset => el('label', { className: 'db-poster-batch-ratio', key: preset },
            el('input', { type: 'checkbox', 'data-field': 'poster-batch-ratio', 'data-ratio': preset,
              checked: batchPresets.includes(preset), disabled: !supported || busy,
              onChange: event => actions.togglePosterBatchRatio(preset, event.target.checked) }),
            el('span', null, posterRatioShortLabel(preset))))),
          el('div', { className: 'db-inline' },
            Button({ action: 'compose-poster-batch', disabled: !supported || busy || headlineMissing || !draft.revision || batchPresets.length === 0,
              onClick: actions.composePosterBatch, children: t('poster.batchCompose', { count: batchPresets.length }) })),
          batchItems.length > 0 ? el('div', { className: 'db-poster-batch-list', 'data-poster-batch-results': true }, batchItems.map(item => el('div', {
            className: 'db-poster-batch-row', key: item.sizePreset, 'data-poster-batch-item': item.sizePreset, 'data-status': item.status,
          },
          el('span', null, el('strong', null, posterRatioShortLabel(item.sizePreset)), ' · ',
            item.status === 'succeeded' ? Badge({ tone: 'ok', children: t('poster.batchSucceeded', { posterId: item.posterId, width: item.width, height: item.height }) })
              : item.status === 'failed' ? Badge({ tone: 'bad', children: t('poster.batchFailed', { error: item.error }) })
                : item.status === 'composing' ? t('poster.batchComposing') : t('poster.batchPending'),
            item.status === 'succeeded' && Array.isArray(item.warnings) && item.warnings.length > 0
              ? el('span', { className: 'db-muted', 'data-poster-batch-warnings': item.sizePreset, style: { display: 'block', fontSize: '11px', marginTop: '2px' } },
                t('poster.warningsLine', { items: formatPosterWarnings(item.warnings) }))
              : null),
          item.status === 'failed' ? Button({ action: `retry-poster-batch:${item.sizePreset}`, disabled: !supported || busy,
            onClick: () => actions.retryPosterBatchItem(item.sizePreset), children: t('poster.batchRetry') }) : null))) : null),
        work.notice ? Notice(work.notice, { marginTop: '8px' }) : null,
        el('h5', { style: { marginTop: '14px' } }, t('poster.gallery', { count: posters.length })),
        posters.length === 0
          ? el('p', { className: 'db-muted', 'data-poster-empty': true }, t('poster.empty'))
          : el('div', { className: 'db-grid', 'data-poster-gallery': true }, posters.map(poster => {
            const sourceBadge = posterSourceBadge(poster)
            return el('article', {
              className: 'db-card',
              key: `${poster.revision}-${poster.posterId}`,
              'data-poster-id': poster.posterId,
              'data-poster-preset': poster.sizePreset,
              'data-poster-source-kind': poster.source?.kind || 'unknown',
            },
            el('strong', null, poster.content?.headline || poster.posterId),
            el('p', { className: 'db-muted db-mono' }, t('poster.metaLine', {
              revision: poster.revision,
              template: poster.template,
              width: poster.width,
              height: poster.height,
              bytes: snapshotBytes(poster.bytes ?? poster.output?.bytes ?? 0),
            })),
            el('div', { className: 'db-inline', style: { flexWrap: 'wrap', marginBottom: '6px' } },
              Badge({ tone: sourceBadge.tone, name: 'poster-source-badge', children: sourceBadge.text })),
            el('p', { className: 'db-muted db-mono', style: { fontSize: '11px', margin: '0 0 8px' } },
              poster.specDigest ? t('poster.digestLine', {
                posterId: poster.posterId,
                spec: shortDigest(poster.specDigest),
                sha: shortDigest(poster.sha256 || poster.output?.sha256),
              }) : t('poster.missingDigest')),
            state.artifactBase && poster.path ? el('img', {
              src: artifactUrl(state.artifactBase, poster),
              alt: poster.content?.headline || poster.posterId,
              'data-poster-image': poster.path,
              style: { width: '100%', maxHeight: '320px', objectFit: 'contain', borderRadius: '6px', background: '#111827' },
            }) : null,
            el('div', { className: 'db-inline', style: { marginTop: '8px', flexWrap: 'wrap' } },
              poster.downloadUrl ? el('a', {
                className: 'db-btn',
                'data-tone': 'primary',
                href: poster.downloadUrl,
                download: true,
                'data-action': `download-poster:${poster.posterId}`,
              }, t('poster.download')) : null,
              Button({ action: `poster-save-as:${poster.revision}:${poster.posterId}`, disabled: !supported || busy,
                onClick: () => actions.saveAsPosterCopy(poster), children: t('poster.saveAs') }),
              state.snapshotPosterSelectionSupported ? Button({
                action: `poster-open-export:${poster.revision}:${poster.posterId}`,
                disabled: snapshotWorking(snapshotEntry(state)),
                onClick: () => { actions.setSnapshotRevision(poster.revision); actions.setSnapshotPosterMode('selected'); actions.setView('revisions') },
                children: t('poster.selectForExport'),
              }) : null,
            ))
          })),
      )
    }

    /** 任务: live progress, cancel, resume, and the approval threshold. */
    function JobsView(ctx) {
      const state = ctx.state
      const actions = ctx.actions
      if (state.activeProjectId === null) return el('div', { 'data-view': 'jobs', className: 'db-muted' }, t('common.noProject'))
      const jobs = state.jobs || []
      const scene = state.selected?.scene
      const frame = (value, fallback) => value === '' || value === undefined || value === null ? fallback : Number(value)
      const start = frame(state.forms.frameStart, scene?.project?.frameStart)
      const end = frame(state.forms.frameEnd, scene?.project?.frameEnd)
      const noDeclaredMotion = Array.isArray(scene?.nodes?.animationTracks) && scene.nodes.animationTracks.length === 0
        && Number.isSafeInteger(start) && Number.isSafeInteger(end) && end > start
      const wideOutput = ['still-2560x1440', 'video-1920x1080'].includes(state.forms.stillPreset)
      const profileSizes = ['preview', 'final'].map(name => scene?.renderProfiles?.[name]?.resolution)
      const sizeKnown = profileSizes.every(size => Array.isArray(size) && size.length === 2 && size.every(n => Number.isSafeInteger(n) && n > 0))
      const aspectWarning = !wideOutput ? null : !sizeKnown ? 'unknown' : profileSizes.some(([width, height]) => width * 9 !== height * 16) ? 'mismatch' : null

      return el('div', { 'data-view': 'jobs' },
        ErrorBox({ error: state.error }),
        ProjectStorageNotice(state),
        WideFramePreparation(ctx),
        MotionEditor(ctx),
        PosterStudioCard(ctx),
        el('div', { className: 'db-card' },
          el('h4', null, t('tab.jobs')),
          jobs.length === 0
            ? el('div', { className: 'db-muted' }, t('jobs.empty'))
            : el('ul', { className: 'db-list' }, jobs.map(job => el('li', { key: job.jobId, 'data-job': job.jobId },
              el('div', { className: 'db-inline' },
                el('span', { className: 'db-mono' }, job.jobId),
                Badge({ tone: statusTone(job.status), children: job.status }),
                el('span', { className: 'db-muted' }, job.type),
                job.cameraId ? el('span', { className: 'db-muted', 'data-job-camera': job.cameraId }, `${t('jobs.camera')}: ${job.cameraId}`) : null,
                el('span', { className: 'db-muted db-mono' }, t('jobs.frameRange', { start: job.frameStart, end: job.frameEnd })),
                job.approval && job.approval.required ? Badge({ tone: 'warn', name: 'approval', children: t('jobs.approval', { frames: job.approval.frames, threshold: job.approval.threshold }) }) : null,
                job.deliverable ? Badge({ tone: 'ok', children: t('jobs.deliveryVerified') }) : null,
                job.cancelable ? Button({ tone: 'danger', action: `cancel:${job.jobId}`, disabled: state.busy.render, onClick: () => actions.cancelJob(job.jobId), children: t('jobs.cancel') }) : null,
                job.resumable ? Button({ action: `resume:${job.jobId}`, disabled: state.busy.render, onClick: () => actions.startRender(job.jobId), children: t('jobs.resume') }) : null,
              ),
              ProgressBar({ percent: job.progress.percent }),
              el('div', { className: 'db-muted', 'data-job-detail': job.jobId }, t('jobs.progressLine', {
                detail: jobDetailText(job),
                percent: job.progress.percent,
                missing: job.progress.missing,
                corrupt: job.progress.corrupt,
              })),
              el('div', { className: 'db-muted', 'data-job-provenance': job.jobId }, jobProvenanceText(job)),
              job.errorCode ? el('div', { className: 'db-error', style: { marginTop: '4px' } }, `${job.errorCode}: ${job.message || ''}`) : null,
              JobDeliveryActions(state, actions, job),
            ))),
        ),

        el('div', { className: 'db-card' },
          el('h4', null, t('jobs.startDelivery')),
          noDeclaredMotion ? el('p', { className: 'db-muted', role: 'status', 'data-motion-warning': 'no-declared-tracks' }, t('jobs.noDeclaredMotion')) : null,
          el('div', { className: 'db-inline' },
            el('label', { className: 'db-muted' }, t('jobs.camera')),
            el('select', { className: 'db-input', 'data-field': 'render-camera', 'aria-label': t('jobs.camera'), style: { width: 'auto' }, value: state.forms.renderCamera || '',
              onChange: event => actions.setForm('renderCamera', event.target.value) },
              el('option', { value: '' }, t('jobs.cameraDefault')),
              state.forms.renderCamera && !scene?.nodes?.cameras?.some(camera => camera.id === state.forms.renderCamera)
                ? el('option', { value: state.forms.renderCamera }, state.forms.renderCamera) : null,
              (scene?.nodes?.cameras || []).map(camera => el('option', { key: camera.id, value: camera.id }, camera.id))),
            el('label', { className: 'db-muted' }, t('jobs.frameStart')),
            el('input', { className: 'db-input', 'data-field': 'frame-start', 'aria-label': t('jobs.frameStart'), style: { width: '90px' }, value: state.forms.frameStart, onChange: event => actions.setForm('frameStart', event.target.value) }),
            el('label', { className: 'db-muted' }, t('jobs.frameEnd')),
            el('input', { className: 'db-input', 'data-field': 'frame-end', 'aria-label': t('jobs.frameEnd'), style: { width: '90px' }, value: state.forms.frameEnd, onChange: event => actions.setForm('frameEnd', event.target.value) }),
            el('label', { className: 'db-muted' }, t('jobs.profile')),
            el('select', {
              className: 'db-input', 'data-field': 'render-profile', 'aria-label': t('jobs.profile'), style: { width: 'auto' }, value: state.forms.profile,
              onChange: event => actions.setForm('profile', event.target.value),
            },
              el('option', { value: 'preview' }, 'preview'),
              el('option', { value: 'final' }, 'final')),
            state.stillImageDeliverySupported ? el('label', { className: 'db-muted' }, t('jobs.deliveryKind')) : null,
            state.stillImageDeliverySupported ? el('select', { className: 'db-input', 'data-field': 'render-delivery-kind', 'aria-label': t('jobs.deliveryKind'), style: { width: 'auto' }, value: state.forms.deliveryKind || '', onChange: event => actions.setForm('deliveryKind', event.target.value) },
              el('option', { value: '' }, t('jobs.deliveryVideo')), el('option', { value: 'still' }, t('jobs.deliveryStill'))) : null,
            state.stillDeliveryPresetSupported || state.videoDeliveryPresetSupported ? el('label', { className: 'db-muted' }, t('jobs.stillPreset')) : null,
            state.stillDeliveryPresetSupported || state.videoDeliveryPresetSupported ? el('select', { className: 'db-input', 'data-field': 'render-still-preset', 'aria-label': t('jobs.stillPreset'), style: { width: 'auto' }, value: state.forms.stillPreset || '', onChange: event => actions.setForm('stillPreset', event.target.value) },
              el('option', { value: '' }, t('jobs.stillProfileSize')),
              state.stillDeliveryPresetSupported ? el('option', { value: 'still-2560x1440' }, t('jobs.still2560')) : null,
              state.videoDeliveryPresetSupported ? el('option', { value: 'video-1920x1080' }, t('jobs.video1080')) : null) : null,
            Button({ tone: 'primary', action: 'start-render', disabled: state.busy.render, onClick: () => actions.startRender(undefined), children: state.busy.render ? t('scene.submitting') : t('jobs.start') }),
          ),
          state.forms.stillPreset === 'video-1920x1080' ? el('p', { className: 'db-muted', role: 'status' }, t('jobs.videoPresetHelp', { fps: scene?.project?.fps ?? '—' }))
            : state.forms.stillPreset || state.forms.deliveryKind ? el('p', { className: 'db-muted', role: 'status' }, t('jobs.stillRange')) : null,
          aspectWarning ? el('p', { className: 'db-error', role: 'status', 'data-render-aspect-warning': aspectWarning }, aspectWarning === 'mismatch' ? t('aspect.outputMismatch') : t('aspect.outputUnknown')) : null,
          Notice(state.notices.jobs, { marginTop: '8px' }),
        ),
      )
    }

    function ReferenceEvidence(visual) {
      const references = visual.referenceImages || []
      return el('div', { 'data-reference-evidence': true, 'data-review-inputs-digest': visual.reviewInputsDigest || '' },
        el('strong', null, t('brief.actualReferences')),
        visual.referenceInputError ? el('p', { className: 'db-error', role: 'alert' },
          `${t('brief.referenceStatus')}: ${visual.referenceInputError.code || ''} ${visual.referenceInputError.message || ''}`) : null,
        references.length ? el('ul', { className: 'db-list' }, references.map(reference => el('li', { key: reference.id, 'data-reviewed-reference-id': reference.id },
          el('strong', null, reference.label || reference.id), ` · ${reference.id} · ${(reference.purposes || []).map(artisticDimensionLabel).join(', ')}`)))
          : el('p', { className: 'db-muted' }, t('brief.referenceUnknown')))
    }

    function ReviewSubjectEvidence(visual) {
      const subject = visual.subject, id = subject?.id ?? visual.subjectId
      return el('div', { 'data-reviewed-subject': id || '', 'data-reviewed-subject-mode': subject?.mode || 'legacy',
        'data-reviewed-subject-available': subject ? String(subject.available === true) : 'unknown' },
        KeyValues({ entries: [
          { label: t('visual.subjects'), value: id },
          ...(subject ? [{ label: t('brief.subjectMode'), value: subject.mode === 'explicit' ? t('brief.subjectExplicit')
            : subject.mode === 'fixed' ? t('brief.subjectFixed') : t('brief.subjectAuto') },
          { label: t('brief.subjectReason'), value: subject.source }] : []),
        ] }),
        !subject ? el('p', { className: 'db-muted' }, t('brief.subjectLegacy')) : null,
        subject?.available === false ? el('p', { className: 'db-error', role: 'status' }, t('brief.subjectUnavailable', { reason: subject.reason || t('brief.subjectUnknown') })) : null)
    }

    /** QA: technical validation and the visual review, never merged. */
    function QaView(ctx) {
      const state = ctx.state
      const qa = state.selected ? state.selected.qa : null
      if (qa === null || qa === undefined) return el('div', { 'data-view': 'qa', className: 'db-muted' }, t('common.noProject'))
      const issueList = (issues, keyPrefix) => el('ul', { className: 'db-list' }, issues.map((issue, index) => el('li', { key: `${keyPrefix}${index}` },
        el('div', { className: 'db-inline' },
          Badge({ tone: issue.severity === 'critical' ? 'bad' : issue.severity === 'major' ? 'warn' : 'muted', children: issue.severity || '—' }),
          el('span', { className: 'db-mono' }, issue.code || '—'),
          issue.category ? el('span', { className: 'db-muted' }, issue.category) : null,
          issue.viewId ? el('span', { className: 'db-muted db-mono' }, issue.viewId) : null,
        ),
        el('div', null, issue.evidence || ''))))

      return el('div', { 'data-view': 'qa' },
        ErrorBox({ error: state.error }),
        VisualActions(ctx),
        el('div', { className: 'db-card', 'data-qa-revision': qa.revision },
          el('div', { className: 'db-inline' },
            el('strong', null, `QA · ${qa.revision}`),
            Badge({ tone: qa.technical.ok ? 'ok' : 'bad', children: qa.technical.available ? (qa.technical.ok ? t('qa.passed') : t('qa.errorCount', { count: qa.technical.errorCount })) : t('qa.none') }),
            qa.visual.available ? Badge({ tone: qa.visual.pass ? 'ok' : 'warn', children: t('visual.scoreIs', { score: qa.visual.score }) }) : Badge({ children: t('visual.notRun') }),
            qa.semantic.noticeCount > 0 ? Badge({ tone: 'warn', children: t('qa.noticeCount', { count: qa.semantic.noticeCount }) }) : null,
          ),
          el('div', { className: 'db-muted', style: { marginTop: '4px' } }, qaSummaryText(qa)),
        ),

        el('div', { className: 'db-card' },
          el('h4', null, t('qa.title')),
          KeyValues({ entries: [
            { label: t('qa.engine'), value: qa.technical.engine },
            { label: t('scene.activeCamera'), value: qa.technical.activeCamera },
            { label: t('scene.frameRange'), value: qa.technical.frameRange ? qa.technical.frameRange.join('–') : null },
            { label: t('qa.objects'), value: qa.technical.counts ? qa.technical.counts.objects : null },
            { label: t('qa.materials'), value: qa.technical.counts ? qa.technical.counts.materials : null },
            { label: t('qa.cameras'), value: qa.technical.counts ? qa.technical.counts.cameraObjects : null },
          ] }),
          qa.technical.errors.length === 0
            ? el('div', { className: 'db-muted' }, t('qa.noErrors'))
            : issueList(qa.technical.errors, 'tech'),
          qa.semantic.notices.length === 0 ? null : el('div', { style: { marginTop: '8px' } },
            el('h4', null, t('qa.notices')),
            el('ul', { className: 'db-list' }, qa.semantic.notices.map((notice, index) => el('li', { key: `n${index}` },
              el('span', { className: 'db-mono' }, notice.code || ''), ' ', notice.message || '')))),
        ),

        el('div', { className: 'db-card' },
          el('h4', null, t('visual.title')),
          qa.visual.inputScope?.views?.length ? el('div', { 'data-review-input-scope': qa.visual.inputScope.mode },
            el('strong', null, t('reviewView.scope', { revision: qa.visual.inputScope.sourceRevision })),
            qa.visual.inputScope.views.map(view => el('p', { key: view.id, className: 'db-muted', style: { overflowWrap: 'anywhere' },
              'data-reviewed-camera': view.cameraId, 'data-reviewed-frame': view.frame }, t('reviewView.scopeItem', {
                camera: view.cameraId, frame: view.frame, resolution: (view.resolution || []).join('×'), samples: view.samples ?? '—' })))) : null,
          qa.visual.available
            ? el('div', null,
              KeyValues({ entries: [
                { label: t('visual.score'), value: qa.visual.score },
                { label: t('visual.artistic'), value: artisticStatusLabel(qa.visual.artistic?.status) },
                { label: t('common.yes'), value: qa.visual.pass ? t('common.yesShort') : t('common.noShort') },
                { label: t('visual.rounds'), value: qa.visual.iteration },
                { label: t('visual.views'), value: qa.visual.viewCount },
                { label: t('visual.reviewer'), value: qa.visual.reviewerError || qa.visual.referenceInputError ? t('visual.incomplete') : qa.visual.reviewerAvailable ? (qa.visual.reviewerModel || t('visual.called')) : t('visual.notCalled') },
              ] }),
              ReviewSubjectEvidence(qa.visual),
              ReferenceEvidence(qa.visual),
              qa.visual.reviewerError ? el('p', { className: 'db-error', role: 'alert' }, qa.visual.reviewerError) : null,
              Object.entries(qa.visual.artistic?.dimensions ?? {}).map(([dimension, assessment]) =>
                el('div', { className: 'db-muted' },
                  `${artisticDimensionLabel(dimension)}: ${artisticStatusLabel(assessment.status)} — ${assessment.evidence ?? t('visual.artistic.unassessable')}`)),
              qa.visual.measuredIssues.length === 0 ? el('div', { className: 'db-muted' }, t('visual.noFindings')) : issueList(qa.visual.measuredIssues, 'm'),
              qa.visual.findings.length === 0
                ? el('div', { className: 'db-muted' }, qa.visual.reviewerAvailable && !qa.visual.reviewerError && !qa.visual.referenceInputError ? t('visual.reviewerSilent') : t('visual.noSecondOpinion'))
                : issueList(qa.visual.findings, 'f'))
            : el('div', { className: 'db-muted' }, t('visual.none')),
        ),
      )
    }

    function snapshotIssueMessage(issue) {
      if (!issue) return ''
      switch (issue.code) {
        case 'UI_HOST_API_STALE': return t('snapshot.selectionUpgrade')
        case 'UI_SNAPSHOT_MISMATCH': return t('snapshot.invalid')
        case 'SNAPSHOT_SOURCE_CHANGED': return t('snapshot.sourceChanged')
        case 'SNAPSHOT_UNVERIFIED_SOURCE': return t('snapshot.unverifiedSource')
        case 'SNAPSHOT_METADATA_INVALID': return t('snapshot.metadataInvalid')
        case 'SNAPSHOT_REQUEST_CONFLICT': return t('snapshot.requestConflict')
        case 'SNAPSHOT_BUSY': return t('snapshot.busy')
        default: return t('snapshot.uncertain')
      }
    }

    function snapshotEligibilityText(reason) {
      switch (reason) {
        case 'preview-only': return t('snapshot.selectionReasonPreview')
        case 'missing-source': return t('snapshot.selectionReasonMissingSource')
        case 'unverified-source': return t('snapshot.selectionReasonUnverified')
        case 'missing-digest': return t('snapshot.selectionReasonMissingDigest')
        case 'invalid-id': return t('snapshot.selectionReasonInvalidId')
        default: return t('snapshot.selectionReasonWrongRevision')
      }
    }

    function EditableSnapshotView({ state, actions }) {
      const entry = snapshotEntry(state), result = entry?.result, busy = entry?.busy || {}
      const enabled = snapshotSupported(state), working = Object.values(busy).some(Boolean), preparing = result?.state === 'preparing'
      const same = snapshotSameSelection(entry, state), videos = snapshotVideos(state, entry?.revision), images = snapshotImages(state, entry?.revision)
      const missingImages = (entry?.imageJobIds || []).filter(id => !images.some(job => job.jobId === id))
      const previews = snapshotPreviewArtifacts(state, entry?.revision)
      const missingPreview = entry?.preview && !previews.some(artifact => sameSnapshotPreview(artifact, entry.preview))
      const revisions = state.selected?.revisions || []
      const revisionPosters = (state.posters || []).filter(item => item.revision === entry?.revision)
      const mode = snapshotPosterMode(entry)
      const selectionSupported = state.snapshotPosterSelectionSupported === true
      const selectionStatuses = snapshotSelectionStatuses(state, entry)
      const selectedIds = new Set((entry?.posterSelection || []).map(item => item.posterId))
      const hasInvalidSelected = selectionStatuses.some(item => item.status !== 'ok')
      const showPosterModes = Boolean(entry?.revision && (
        state.posterComposeSupported || selectionSupported || revisionPosters.length > 0
        || entry?.includePosters || (entry?.posterSelection || []).length > 0 || mode === 'selected'
      ))
      const selectionBlocked = mode === 'selected' && (!selectionSupported || (entry?.posterSelection || []).length === 0 || hasInvalidSelected)
      const previousFromCurrent = !same && entry?.handle && result?.state === 'ready' && !entry.issue ? { handle: entry.handle, result } : null
      const previousDisplay = previousFromCurrent || entry?.previousReady || null
      const showPrevious = Boolean(enabled && previousDisplay && previousDisplay.handle
        && !(same && result?.state === 'ready' && !entry.issue && previousDisplay.handle.exportId === result.exportId))
      const phases = { writing: t('snapshot.copying'), verifying: t('snapshot.verifying'), publishing: t('snapshot.publishing') }
      const done = result?.phase === 'verifying' ? result.verifiedBytes : result?.writtenBytes
      const measured = result?.phase === 'writing' && Number.isSafeInteger(done) && done >= 0 && Number.isSafeInteger(result?.totalBytes) && result.totalBytes > 0
      const receiptText = snapshotReceiptText(entry)

      return el('section', { className: 'db-card', 'data-editable-snapshot': result?.state || 'idle', 'aria-label': t('snapshot.title'), tabIndex: -1 },
        el('h4', null, t('snapshot.title')),
        el('p', { className: 'db-muted' }, t('snapshot.scope')),
        Disclosure({ state, actions }, 'snapshot-scope', t('snapshot.details'), {}, el('p', { className: 'db-muted', style: { maxWidth: '72ch' } }, t('snapshot.detailText'))),
        !enabled ? el('p', { className: 'db-muted', 'data-snapshot-unavailable': true }, state.editableSnapshotAvailability?.reason === 'local-only' ? t('snapshot.local') : t('snapshot.upgrade')) : null,
        el('div', { className: 'db-inline', style: { marginTop: '12px', alignItems: 'end' } },
          el('label', { className: 'db-field', style: { flex: '1 1 180px', maxWidth: '360px' } }, t('snapshot.revision'), el('select', { className: 'db-input', 'data-field': 'snapshot-revision', value: entry?.revision || '', disabled: !enabled || working || preparing,
            onChange: event => actions.setSnapshotRevision(event.target.value) }, revisions.map(item => el('option', { key: item.revision, value: item.revision }, item.revision + (item.isCurrent ? ` · ${t('revisions.current')}` : ''))))),
          el('label', { className: 'db-field', style: { flex: '1 1 180px', maxWidth: '360px' } }, t('snapshot.video'), el('select', { className: 'db-input', 'data-field': 'snapshot-video', value: entry?.videoJobId || '', disabled: !enabled || working || preparing,
            onChange: event => actions.setSnapshotVideo(event.target.value) }, el('option', { value: '' }, t('snapshot.noVideo')),
            entry?.videoJobId && !videos.some(job => job.jobId === entry.videoJobId) ? el('option', { value: entry.videoJobId }, entry.videoJobId) : null,
            videos.map(job => el('option', { key: job.jobId, value: job.jobId }, job.jobId))))),
        revisions.length === 0 ? el('p', { className: 'db-muted' }, t('snapshot.noRevision')) : null,
        previews.length || entry?.preview ? el('label', { className: 'db-field', style: { marginTop: '12px', maxWidth: '360px' } },
          t('snapshot.preview'),
          el('select', { className: 'db-input', 'data-field': 'snapshot-preview', value: snapshotPreviewKey(entry?.preview),
            disabled: !enabled || working || preparing, onChange: event => {
              const key = event.target.value, artifact = previews.find(item => snapshotPreviewKey(item) === key)
              if (!key || artifact) actions.setSnapshotPreview(entry.revision, artifact ? snapshotPreviewSelection(artifact) : null, snapshotContextKey(state))
            } },
          el('option', { value: '' }, t('snapshot.noPreview')),
          missingPreview ? el('option', { value: snapshotPreviewKey(entry.preview) }, t('snapshot.missingPreview')) : null,
          previews.map(artifact => el('option', { key: snapshotPreviewKey(artifact), value: snapshotPreviewKey(artifact) },
            t('snapshot.savedPreview', { camera: artifact.cameraId, frame: artifact.frame, width: artifact.width, height: artifact.height }))))) : null,
        state.snapshotImagesSupported ? el('fieldset', { className: 'db-field', style: { marginTop: '12px' }, 'data-snapshot-images': true, disabled: !enabled || working || preparing },
          el('legend', null, t('snapshot.images')),
          images.map(job => el('label', { className: 'db-inline', key: job.jobId },
            el('input', { type: 'checkbox', 'data-field': 'snapshot-image', 'data-job-id': job.jobId, checked: (entry?.imageJobIds || []).includes(job.jobId),
              disabled: !(entry?.imageJobIds || []).includes(job.jobId) && (entry?.imageJobIds || []).length >= 16,
              onChange: event => actions.setSnapshotImage(job.jobId, event.target.checked) }),
            el('span', null, `${job.jobId} · ${job.cameraId || '—'} · ${job.delivery.image.frame} · ${job.delivery.image.width}×${job.delivery.image.height}`))),
          missingImages.map(id => el('label', { className: 'db-inline db-error', key: id }, el('input', { type: 'checkbox', 'data-field': 'snapshot-image', 'data-job-id': id, checked: true,
            onChange: event => actions.setSnapshotImage(id, event.target.checked) }), el('span', null, t('snapshot.missingImage', { jobId: id })))),
          !images.length && !missingImages.length ? el('p', { className: 'db-muted' }, t('snapshot.noImages')) : null) : null,
        showPosterModes ? el('fieldset', { className: 'db-poster-modes', 'data-snapshot-poster-modes': mode, disabled: !enabled || working || preparing },
          el('legend', null, t('snapshot.posterModeLabel')),
          el('label', { className: 'db-poster-mode-option', 'data-active': String(mode === 'none') },
            el('input', { type: 'radio', name: 'snapshot-poster-mode', value: 'none', 'data-field': 'snapshot-poster-mode', 'data-poster-mode': 'none',
              checked: mode === 'none', disabled: !enabled || working || preparing,
              onChange: () => actions.setSnapshotPosterMode('none') }),
            el('span', null, t('snapshot.posterModeNone'))),
          el('label', { className: 'db-poster-mode-option', 'data-active': String(mode === 'all') },
            el('input', { type: 'radio', name: 'snapshot-poster-mode', value: 'all', 'data-field': 'snapshot-include-posters', 'data-poster-mode': 'all',
              checked: mode === 'all', disabled: !enabled || working || preparing,
              onChange: event => actions.setSnapshotPosters(event?.target?.checked !== false) }),
            el('span', null, t('snapshot.posterModeAll'))),
          el('label', { className: 'db-poster-mode-option', 'data-active': String(mode === 'selected'), 'data-disabled': String(!selectionSupported) },
            el('input', { type: 'radio', name: 'snapshot-poster-mode', value: 'selected', 'data-field': 'snapshot-poster-mode', 'data-poster-mode': 'selected',
              checked: mode === 'selected', disabled: !enabled || working || preparing || !selectionSupported,
              onChange: () => actions.setSnapshotPosterMode('selected') }),
            el('span', null, t('snapshot.posterModeSelected'))),
        ) : null,
        showPosterModes && !selectionSupported ? el('p', { className: 'db-muted', 'data-snapshot-selection-unavailable': true, style: { marginTop: '6px' } },
          t('snapshot.selectionUpgrade')) : null,
        showPosterModes && mode === 'all' ? el('p', { className: 'db-muted', 'data-snapshot-all-warning': true, style: { marginTop: '6px' } },
          t('snapshot.posterAllWarning')) : null,
        showPosterModes && mode === 'selected' ? el('div', { 'data-snapshot-poster-list': true, style: { marginTop: '10px' } },
          el('p', { className: 'db-muted', style: { margin: 0 } }, t('snapshot.selectionHint')),
          revisionPosters.length === 0 && selectionStatuses.length === 0
            ? el('p', { className: 'db-muted', style: { marginTop: '6px' } }, t('snapshot.selectionNoPosters'))
            : el('div', { className: 'db-poster-list' },
              revisionPosters.map(poster => {
                const eligibility = snapshotPosterEligibility(state, entry.revision, poster)
                const checked = selectedIds.has(poster.posterId)
                const statusInfo = checked ? selectionStatuses.find(item => item.item.posterId === poster.posterId) : null
                const rowState = statusInfo ? statusInfo.status : (eligibility.ok ? 'available' : 'ineligible')
                const limitReached = !checked && (entry?.posterSelection || []).length >= SNAPSHOT_POSTER_SELECTION_LIMIT
                return el('div', { className: 'db-poster-row', key: `${poster.revision}-${poster.posterId}`, 'data-snapshot-poster-row': poster.posterId, 'data-state': rowState },
                  el('input', { type: 'checkbox', 'data-field': 'snapshot-poster', 'data-poster-id': poster.posterId,
                    checked, disabled: !enabled || working || preparing || (!checked && (!selectionSupported || !eligibility.ok || limitReached)),
                    onChange: event => actions.toggleSnapshotPoster(poster.posterId, event.target.checked) }),
                  state.artifactBase && poster.path ? el('img', {
                    className: 'db-poster-thumb', src: artifactUrl(state.artifactBase, poster),
                    alt: poster.content?.headline || poster.posterId,
                  }) : null,
                  el('div', { className: 'db-poster-row-body' },
                    el('strong', null, poster.content?.headline || poster.posterId),
                    el('span', { className: 'db-muted db-mono', style: { fontSize: '12px' } }, t('snapshot.selectionItemMeta', {
                      posterId: poster.posterId,
                      ratio: posterRatioShortLabel(poster.sizePreset),
                      width: poster.width,
                      height: poster.height,
                      revision: poster.revision,
                    })),
                    eligibility.ok ? el('span', { className: 'db-muted', style: { fontSize: '12px' } }, t('snapshot.selectionItemSource', {
                      jobId: poster.source.renderJobId,
                      frame: poster.source.frame,
                      camera: poster.source.cameraId || '—',
                      width: poster.source.width ?? '?',
                      height: poster.source.height ?? '?',
                    })) : el('span', { className: 'db-error', style: { fontSize: '12px' } }, snapshotEligibilityText(eligibility.reason)),
                    poster.specDigest ? el('span', { className: 'db-muted db-mono', style: { fontSize: '11px' } }, t('snapshot.selectionItemDigests', {
                      spec: shortDigest(poster.specDigest),
                      sha: shortDigest(poster.sha256 || poster.output?.sha256),
                    })) : null,
                    statusInfo?.status === 'stale' ? el('div', { className: 'db-inline', style: { flexWrap: 'wrap', marginTop: '4px' } },
                      el('span', { className: 'db-error', 'data-snapshot-selection-stale': poster.posterId, style: { fontSize: '12px' } },
                        t('snapshot.selectionStale', { posterId: poster.posterId })),
                      eligibility.ok && selectionSupported ? Button({
                        action: `snapshot-refresh-poster:${poster.posterId}`,
                        disabled: !enabled || working || preparing,
                        onClick: () => actions.toggleSnapshotPoster(poster.posterId, true),
                        children: t('snapshot.selectionReplace'),
                      }) : null) : null,
                    statusInfo?.status === 'invalid-source' ? el('span', { className: 'db-error', 'data-snapshot-selection-invalid': poster.posterId, style: { fontSize: '12px' } },
                      t('snapshot.selectionInvalidSelected', { posterId: poster.posterId })) : null,
                  ))
              }),
              selectionStatuses.filter(item => item.status === 'missing').map(item => el('div', {
                className: 'db-poster-row', key: `missing-${item.item.posterId}`, 'data-snapshot-poster-row': item.item.posterId, 'data-state': 'missing',
              },
              el('input', { type: 'checkbox', 'data-field': 'snapshot-poster', 'data-poster-id': item.item.posterId,
                checked: true, disabled: !enabled || working || preparing,
                onChange: event => actions.toggleSnapshotPoster(item.item.posterId, event.target.checked) }),
              el('div', { className: 'db-poster-row-body' },
                el('span', { className: 'db-error', 'data-snapshot-selection-missing': item.item.posterId },
                  t('snapshot.selectionMissing', { posterId: item.item.posterId })),
                el('span', { className: 'db-muted db-mono', style: { fontSize: '11px' } }, t('snapshot.selectionItemDigests', {
                  spec: shortDigest(item.item.specDigest),
                  sha: shortDigest(item.item.sha256),
                }))))),
            ),
          (entry?.posterSelection || []).length >= SNAPSHOT_POSTER_SELECTION_LIMIT
            ? el('p', { className: 'db-muted', style: { marginTop: '6px' } }, t('snapshot.selectionLimit')) : null,
          el('div', { className: 'db-snapshot-confirm', 'data-snapshot-selection-summary': String(selectionStatuses.length) },
            el('strong', null, t('snapshot.selectionConfirmTitle', { count: selectionStatuses.length, revision: entry?.revision || '—' })),
            selectionStatuses.length === 0
              ? el('p', { className: 'db-muted', style: { margin: 0 } }, t('snapshot.selectionEmpty'))
              : el('div', { className: 'db-snapshot-confirm-grid' }, selectionStatuses.map(item => el('div', {
                className: 'db-snapshot-confirm-item', key: item.item.posterId, 'data-snapshot-confirm-poster': item.item.posterId,
              },
              state.artifactBase && item.live?.path ? el('img', {
                className: 'db-poster-thumb', src: artifactUrl(state.artifactBase, item.live),
                alt: item.live.content?.headline || item.item.posterId,
              }) : null,
              el('div', { style: { minWidth: 0, display: 'grid', gap: '2px' } },
                el('strong', null, item.live?.content?.headline || item.item.posterId),
                el('span', { className: 'db-muted db-mono', style: { fontSize: '11px' } },
                  `${item.item.posterId} · ${item.live ? posterRatioShortLabel(item.live.sizePreset) : '—'} · ${entry.revision}`),
                item.live?.source?.renderJobId ? el('span', { className: 'db-muted', style: { fontSize: '11px' } },
                  `${item.live.source.renderJobId} · f${item.live.source.frame}`) : null)))),
            hasInvalidSelected ? el('p', { className: 'db-error', style: { margin: 0 } }, t('snapshot.selectionBlocked')) : null),
        ) : null,
        el('div', { 'aria-live': 'polite', role: 'status', style: { marginTop: '12px' } },
          busy.cancel ? el('p', null, t('snapshot.cancelling')) : busy.check && !result ? el('p', null, t('snapshot.checking')) : busy.prepare || preparing ? el('p', null, phases[result?.phase] || t('snapshot.preparing')) : null,
          same && result?.state === 'ready' ? el('p', null, t('snapshot.ready', { revision: result.revision, bytes: snapshotBytes(result.archive.bytes) })) : null,
          same && result?.state === 'ready' && Array.isArray(result.includedPosters) ? el('div', {
            className: 'db-snapshot-confirm', 'data-snapshot-included-posters': String(result.includedPosters.length),
          },
          el('strong', null, t('snapshot.includedTitle', { count: result.includedPosters.length, exportId: result.exportId })),
          el('span', { className: 'db-muted db-mono', style: { fontSize: '11px' } }, t('snapshot.includedDigest', {
            digest: shortDigest(result.posterSelectionDigest), archive: shortDigest(result.archive?.sha256),
          })),
          el('ul', { className: 'db-list', style: { margin: 0 } }, result.includedPosters.map(item => el('li', { key: item.posterId, 'data-included-poster': item.posterId },
            el('span', { className: 'db-mono', style: { fontSize: '12px' } },
              `${item.posterId} · ${item.headline} · ${posterRatioShortLabel(item.sizePreset)} (${item.width}×${item.height}) · ${item.renderJobId} f${item.frame} · spec ${shortDigest(item.specDigest)} · png ${shortDigest(item.sha256)}`))))) : null,
          ['failed', 'cancelled'].includes(result?.state) ? el('p', { className: 'db-muted' }, result.error?.code === 'SNAPSHOT_INTERRUPTED' ? t('snapshot.interrupted') : result.state === 'failed' ? t('snapshot.failed') : t('snapshot.cancelled')) : null,
          result?.state === 'failed' && result.error?.code ? el('p', { className: 'db-error', 'data-snapshot-error-code': result.error.code },
            `${result.error.code}: ${result.error.message || ''}`) : null,
          (preparing || busy.prepare) && entry?.handle ? el('p', null, t('snapshot.saved', entry.handle)) : null,
          preparing && result.phase === 'verifying' && Number.isSafeInteger(result.verifiedBytes) && result.verifiedBytes >= 0 ? el('p', { className: 'db-muted' }, t('snapshot.verifiedBytes', { bytes: snapshotBytes(result.verifiedBytes) })) : null,
          preparing && measured ? el('div', null, ProgressBar({ percent: done / result.totalBytes * 100 }), el('p', { className: 'db-muted' }, t('snapshot.progress', { done: snapshotBytes(done), total: snapshotBytes(result.totalBytes) }))) : null,
          entry?.issue ? el('p', { className: 'db-error', 'data-snapshot-issue': entry.issue.code },
            `${snapshotIssueMessage(entry.issue)}${entry.issue.message ? ` (${entry.issue.code}: ${entry.issue.message})` : ''}`) : null),
        entry?.handle && !same ? el('p', { className: 'db-muted' }, t('snapshot.newSelection')) : null,
        showPrevious ? el('div', { className: 'db-snapshot-prev', 'data-snapshot-previous-ready': previousDisplay.handle.exportId },
          el('strong', null, t('snapshot.previousTitle')),
          previousDisplay.result?.state === 'ready' ? el('p', { className: 'db-muted db-mono', style: { margin: 0, fontSize: '12px' } }, t('snapshot.previousMeta', {
            exportId: previousDisplay.result.exportId,
            revision: previousDisplay.result.revision,
            bytes: snapshotBytes(previousDisplay.result.archive.bytes),
            sha: shortDigest(previousDisplay.result.archive.sha256),
          })) : el('p', { className: 'db-muted db-mono', style: { margin: 0, fontSize: '12px' } },
            `${previousDisplay.handle.exportId} · ${previousDisplay.handle.revision}`),
          Array.isArray(previousDisplay.result?.includedPosters) ? el('span', { className: 'db-muted db-mono', style: { fontSize: '11px' } },
            previousDisplay.result.includedPosters.map(item => `${item.posterId} (${item.headline})`).join(' · ')) : null,
          !previousFromCurrent && entry?.previousIssue ? el('p', { className: 'db-error', 'data-snapshot-previous-issue': entry.previousIssue.code, style: { margin: 0, fontSize: '12px' } },
            t('snapshot.previousCheckFailed', { exportId: previousDisplay.handle.exportId })) : null,
          el('div', { className: 'db-inline', style: { flexWrap: 'wrap' } },
            previousDisplay.result?.state === 'ready' && previousDisplay.result.downloadUrl ? el('a', {
              className: 'db-btn', href: previousDisplay.result.downloadUrl, download: true, 'data-action': 'snapshot-previous-download',
            }, t('snapshot.previousDownload')) : null,
            !previousFromCurrent ? Button({
              action: 'snapshot-check-previous', disabled: !enabled || Boolean(busy.checkPrevious),
              onClick: actions.checkPreviousSnapshot, children: t('snapshot.previousCheck'),
            }) : null)) : null,
        entry?.storageUnavailable && entry.handle ? el('p', { className: 'db-error', 'data-snapshot-storage-unavailable': true }, t('snapshot.storage')) : null,
        entry?.handle ? el('div', { className: 'db-snapshot-receipt', 'data-snapshot-receipt-copy': entry.handle.exportId },
          el('strong', null, t('snapshot.receiptTitle')),
          el('textarea', { className: 'db-input db-mono', readOnly: true, 'data-field': 'snapshot-receipt-text', value: receiptText }),
          el('div', { className: 'db-inline', style: { flexWrap: 'wrap' } },
            Button({ action: 'snapshot-copy-receipt', onClick: actions.copySnapshotReceipt, children: t('snapshot.copyReceipt') }),
            entry.receiptNotice ? el('span', { className: entry.receiptNotice.ok ? 'db-muted' : 'db-error', style: { fontSize: '12px' } }, entry.receiptNotice.message) : null)) : null,
        el('div', { className: 'db-inline', style: { marginTop: '12px', flexWrap: 'wrap' } },
          enabled && same && result?.state === 'ready' && !entry.issue ? el('a', { className: 'db-btn', 'data-tone': 'primary', href: result.downloadUrl, download: true, 'data-action': 'snapshot-download' }, t('snapshot.download')) : null,
          preparing ? Button({ action: 'snapshot-cancel', disabled: !enabled || busy.cancel || busy.prepare, onClick: actions.cancelEditableSnapshot, children: t('snapshot.cancel') }) : null,
          entry?.issue || entry?.handle && !result ? Button({ action: 'snapshot-check', disabled: !enabled || working, onClick: actions.checkEditableSnapshot, children: t('snapshot.check') }) : null,
          (!preparing || entry?.issue) && !(same && result?.state === 'ready' && !entry.issue) ? Button({ action: 'snapshot-prepare', tone: 'primary', disabled: !enabled || !entry?.revision || working || selectionBlocked,
            onClick: actions.prepareEditableSnapshot, children: entry?.handle && same ? t('snapshot.retry') : t('snapshot.prepare') }) : null))
    }

    /** 版本: the revision list, restore, and the hand-off to Preview Compare. */
    function RevisionsView(ctx) {
      const state = ctx.state
      const actions = ctx.actions
      if (state.activeProjectId === null) return el('div', { 'data-view': 'revisions', className: 'db-muted' }, t('common.noProject'))
      const revisions = (state.selected && state.selected.revisions) || []

      return el('div', { 'data-view': 'revisions' },
        ErrorBox({ error: state.error }),
        EditableSnapshotView(ctx),
        el('div', { className: 'db-card' },
          el('h4', null, t('revisions.title', { count: revisions.length })),
          el('p', { className: 'db-muted' }, t('revisions.compareHint')),
          el('ul', { className: 'db-list' }, [...revisions].reverse().map(entry => el('li', { key: entry.revision, 'data-revision': entry.revision },
            el('div', { className: 'db-inline' },
              el('span', { className: 'db-mono' }, entry.revision),
              entry.isCurrent ? Badge({ tone: 'ok', children: t('revisions.current') }) : null,
              el('span', { className: 'db-muted' }, entry.kind || '—'),
              el('span', { className: 'db-muted' }, formatTime(entry.createdAt)),
              el('span', { className: 'db-muted db-mono' }, `digest ${shortDigest(entry.digest)}`),
              Button({ action: `compare-from:${entry.revision}`, disabled: revisionComparisonTarget(state, entry.revision) === null,
                onClick: () => actions.compareFrom(entry.revision), children: entry.isCurrent ? t('revisions.compareCurrent') : t('revisions.compare') }),
              entry.isCurrent ? null : Button({ action: `restore:${entry.revision}`, disabled: state.busy.restore, onClick: () => actions.restoreRevision(entry.revision), children: t('revisions.restore') }),
            ),
            el('div', { className: 'db-muted' }, entry.summary || t('common.noNote')),
            el('div', { className: 'db-muted', 'data-spec-change-status':
              ['changed', 'unchanged'].includes(entry.specChangeStatus) ? entry.specChangeStatus : 'unknown' },
            entry.specChangeStatus === 'changed' ? t('revisions.sourceChanged')
              : entry.specChangeStatus === 'unchanged' ? t('revisions.sourceUnchanged') : t('revisions.sourceUnknown')),
            el('div', { className: 'db-muted db-mono' }, `previews ${(entry.previews || []).length} · validation ${entry.validation ? (entry.validation.ok ? 'ok' : `${entry.validation.errorCount} errors`) : '—'}`),
          ))),
          Notice(state.notices.revisions, { marginTop: '8px' }),
        ),
      )
    }

    /** The active view, and nothing else — the `.db-body` wrapper is the caller's. */
    function renderView(ctx) {
      switch (ctx.state.view) {
        case 'scene': return SceneView(ctx)
        case 'preview': return PreviewView(ctx)
        case 'jobs': return JobsView(ctx)
        case 'qa': return QaView(ctx)
        case 'revisions': return RevisionsView(ctx)
        default: return ProjectsView(ctx)
      }
    }

    /**
     * The whole workbench: header, the six-tab nav, and the active view.
     *
     * This is the function both faces call. The console hands its result to
     * `toReact`; the standalone page hands it to `toDom`. Neither of them decides
     * anything about what the workbench contains.
     *
     * @param {object} state - the store's snapshot
     * @param {object} actions - the store's action table
     */
    function lighttableResult(state) {
      const selection = state.lighttableSelection
      const selected = state.view === 'preview' && selection?.projectId === state.activeProjectId
        && selection.projectsRoot === state.projectsRoot && selection.storeIdentity === state.storeIdentity
        && selection.anchorRevision === state.currentRevision ? selection.revision : state.view === 'revisions' ? snapshotEntry(state)?.revision || state.currentRevision : state.currentRevision
      const entry = state.previews?.revisions?.find(item => item.revision === selected) || null
      return { revision: selected, entry, artifact: sheetOf(entry), historical: Boolean(selected && selected !== state.currentRevision) }
    }

    function LighttableStage({ state, actions }, { compact = false } = {}) {
      const result = lighttableResult(state), artifact = result.artifact
      const selection = artifact ? snapshotPreviewSelection(artifact) : null
      const includePreview = state.view === 'preview' && snapshotSupported(state)
        && snapshotPreviewArtifact(state, result.revision, selection)
      const dimensions = Number.isSafeInteger(artifact?.width) && artifact.width > 0
        && Number.isSafeInteger(artifact?.height) && artifact.height > 0 ? { width: artifact.width, height: artifact.height } : {}
      const recent = [...(state.previews?.revisions || [])].reverse().slice(0, 6)
      return el('section', { className: `db-lighttable-stage${compact ? ' db-lighttable-stage--compact' : ''}`, 'aria-label': t('tab.preview'), 'data-lighttable-revision': result.revision || '' },
        el('div', { className: 'db-result-heading' },
          el('div', null, el('h2', null, state.selected?.project?.title || t('lighttable.result')),
            el('span', { className: 'db-result-source' }, t('lighttable.saved', { revision: result.revision || '—' }))),
          result.historical ? Button({ action: 'lighttable-current', onClick: actions.returnToCurrentResult, children: t('lighttable.backCurrent') }) : null),
        compact ? null : el('div', { className: 'db-result-mat', 'data-compare': 'current', 'data-compare-kind': artifact ? 'image' : 'empty' },
          artifact ? el('img', {
            className: 'db-result-image', key: artifact.path,
            'data-artifact': artifact.path, 'data-artifact-digest': artifact.sha256 || '',
            'data-artifact-source-digest': artifact.sourceDigest || '', 'data-artifact-slot': artifact.slot || '',
            'data-artifact-revision': artifact.sourceRevision || '', 'data-artifact-at': artifact.at || '',
            ...dimensions,
            style: {
              width: dimensions.width ? `min(${dimensions.width}px, 100%, calc(min(calc(100vh - 300px), var(--db-result-image-height)) * ${dimensions.width / dimensions.height}))` : 'auto',
              aspectRatio: dimensions.width ? `${dimensions.width} / ${dimensions.height}` : undefined,
              height: 'auto', maxWidth: '100%', maxHeight: 'min(calc(100vh - 300px), var(--db-result-image-height))',
            },
            alt: `${state.selected?.project?.title || t('lighttable.result')} · ${artifact.sourceRevision || t('lighttable.sourceUnknown')}`,
            src: artifactUrl(state.artifactBase, artifact),
          }) : el('div', { className: 'db-result-empty' }, el('h3', null, state.previewReadStatus === 'error' ? t('preview.readFailed') : state.previewReadStatus === 'loading' ? t('preview.reading') : t('lighttable.noImage')),
            state.previewReadStatus === 'loading' ? null : el('p', null, t('lighttable.noImageHint')))),
        compact ? null : el('div', { className: 'db-result-caption' },
          el('span', { className: 'db-muted' }, artifact?.sourceRevision ? t('lighttable.imageSource', { revision: artifact.sourceRevision }) : t('lighttable.sourceUnknown')),
          el('div', { className: 'db-inline' }, ImageDownload({ state, actions, artifact }),
            state.posterComposeSupported && artifact && result.revision
              ? Button({ action: 'poster-from-lighttable',
                onClick: () => actions.openPosterStudio(result.revision, ''),
                children: t('poster.openStudio') })
              : null,
            includePreview ? Button({ action: 'snapshot-include-preview', disabled: snapshotWorking(snapshotEntry(state)),
              onClick: event => {
                const mount = event?.currentTarget?.closest('.db-root')?.parentElement
                if (actions.includePreviewInSnapshot(result.revision, selection, snapshotContextKey(state))) {
                  mount?.ownerDocument.defaultView?.requestAnimationFrame(() => mount.querySelector('[data-editable-snapshot]')?.focus())
                }
              }, children: t('snapshot.includePreview') }) : null)),
        artifact && !compact ? Disclosure({ state, actions }, `image-details:${result.revision}`, t('lighttable.details'), { className: 'db-image-details' }, PreviewSettings(artifact),
          el('code', null, artifact.sha256 || '—')) : null,
        compact ? null : el('div', { className: 'db-filmstrip-heading' }, el('h3', null, t('lighttable.recent')),
          Button({ action: 'lighttable-versions', onClick: () => actions.setView('revisions'), children: t('lighttable.allVersions') })),
        compact ? null : el('div', { className: 'db-filmstrip', 'aria-label': t('lighttable.recent') }, recent.map(entry => {
          const image = sheetOf(entry)
          return el('button', { type: 'button', key: entry.revision, className: 'db-film-frame',
            'data-action': `lighttable-result:${entry.revision}`, 'data-lighttable-thumb': entry.revision,
            'aria-pressed': String(result.revision === entry.revision), onClick: () => actions.selectLighttableResult(entry.revision) },
            image ? el('img', { src: artifactUrl(state.artifactBase, image), alt: '', loading: 'lazy' }) : el('span', { className: 'db-film-empty' }, t('lighttable.noImage')),
            el('span', { className: 'db-film-caption' }, entry.revision, entry.revision === state.currentRevision ? el('span', null, t('revisions.current')) : null))
        })))
    }

    function ProjectStorageNotice(state) {
      const storage = state.projectStorage
      const status = ['low', 'observed'].includes(storage?.status) && Number.isSafeInteger(storage.availableBytes) && storage.availableBytes >= 0
        ? storage.status : 'unknown'
      const space = status === 'unknown' ? null : assetBytes(storage.availableBytes)
      return el('section', { className: status === 'low' ? 'db-error' : 'db-muted', 'data-project-storage': status, role: 'status' },
        el('p', null, status === 'low' ? t('storage.low', { space }) : status === 'observed' ? t('storage.observed', { space }) : t('storage.unknown')), el('p', null, t('storage.limit')))
    }

    function ImageInputReadiness({ state, actions }) {
      const probe = state.imageInputProbe || { busy: false, result: null }
      const available = state.imageInputProbeSupported && state.editableSnapshotAvailability?.available === true
      const result = available ? probe.result : null
      const message = result?.status === 'pass' ? t('readiness.imagePass')
        : result?.reason === 'authentication' ? t('readiness.imageAuth')
          : result?.reason === 'credentials_missing' ? t('readiness.imageCredentials')
          : result?.reason === 'image_unsupported' ? t('readiness.imageUnsupported')
            : result?.reason === 'model_unavailable' ? t('readiness.imageModel')
              : ['provider_unavailable', 'services_missing', 'route_missing'].includes(result?.reason) ? t('readiness.imageRoute')
              : result?.reason === 'rate_limit' ? t('readiness.imageRate')
                : ['timeout', 'cancelled'].includes(result?.reason) ? t('readiness.imageTimeout')
                  : result?.reason === 'busy' ? t('readiness.imageBusy') : t('readiness.imageInconclusive')
      return el('section', { 'data-image-readiness': true },
        el('h4', null, t('readiness.imageTitle')),
        el('p', { className: 'db-muted' }, t('readiness.imageHelp')),
        !available ? el('p', { className: 'db-muted' }, t('readiness.imageLocal')) : null,
        Button({ action: 'probe-image-input', disabled: !available || probe.busy, onClick: actions.probeImageInput,
          children: probe.busy ? t('readiness.imageRunning') : t('readiness.imageRun') }),
        result ? el('p', { role: 'status', 'data-image-readiness-result': result.status, className: result.status === 'pass' ? 'db-muted' : 'db-error' }, message) : null)
    }

    function LighttableWorkspace(ctx) {
      const { state, actions } = ctx, result = lighttableResult(state)
      const comparison = state.view === 'preview' && state.compareMode !== 'result'
      const title = state.view === 'projects' ? t('lighttable.brief') : state.view === 'scene' ? t('lighttable.tools') : state.view === 'jobs' ? t('lighttable.deliveryTitle')
        : state.view === 'revisions' ? t('tab.revisions') : state.view === 'qa' ? 'QA' : result.historical && !comparison ? t('lighttable.historyTitle') : t('lighttable.previewTools')
      const hint = state.view === 'projects' ? t('lighttable.briefHint') : state.view === 'scene' ? t('lighttable.toolsHint') : state.view === 'jobs' ? t('lighttable.deliveryHint')
        : state.view === 'preview' && !result.historical ? t('lighttable.previewHint') : null
      let tools
      if (state.view === 'preview' && result.historical && !comparison) {
        const target = revisionComparisonTarget(state, result.revision)
        const snapshot = snapshotEntry(state), snapshotBusy = !snapshot || snapshot.result?.state === 'preparing' || Object.values(snapshot.busy || {}).some(Boolean)
        tools = el('div', { className: 'db-history-context' },
          el('p', { role: 'status' }, t('lighttable.history', { revision: result.revision, current: state.currentRevision })),
          target ? Button({ action: 'lighttable-compare-current', tone: 'primary', onClick: () => actions.compareFrom(result.revision), children: t('lighttable.compareCurrent') }) : null,
          Button({ action: 'lighttable-history-export', disabled: snapshotBusy, onClick: () => { actions.setSnapshotRevision(result.revision); actions.setView('revisions') }, children: t('lighttable.historyExport') }))
      } else tools = state.view === 'projects'
        ? [state.notices.projects?.projectId === state.activeProjectId ? Notice(state.notices.projects) : null, BriefEditor(ctx)]
        : state.view === 'preview' ? PreviewView({ ...ctx, lighttable: true }) : renderView(ctx)
      return el('div', { className: `db-lighttable${comparison ? ' db-lighttable--comparison' : ''}`, ...(state.view === 'preview' ? { 'data-view': 'preview' } : { 'data-view': state.view }) },
        LighttableStage(ctx, { compact: comparison }),
        el('section', { className: 'db-context-pane', 'data-scroll-key': JSON.stringify([state.activeProjectId, 'tools', state.view]), 'aria-label': title },
          el('div', { className: 'db-context-heading' }, el('h2', null, title), hint ? el('p', null, hint) : null),
          state.view === 'jobs' ? Button({ action: 'lighttable-editable', onClick: () => actions.setView('revisions'), children: t('lighttable.editable') }) : null,
          tools,
          CreationGuide(ctx)))
    }

    function buildWorkbenchView(state, actions) {
      const ctx = { state, actions }, stale = state.status === 'stale'
      const creationSetup = state.view === 'projects' && state.projectTask === 'new'
        && state.disclosures?.[disclosureKey(state, 'new:recipe-gallery')] === false
      const bodyKey = JSON.stringify([state.activeProjectId, state.view, creationSetup])
      const active = Boolean(state.activeProjectId)
      const pendingSelection = !active && Boolean(state.projectId) && state.view === 'preview' && state.previewReadStatus === 'loading'
      const primary = VIEWS.filter(entry => Number.isInteger(entry.stage)).sort((a, b) => a.stage - b.stage)
      const secondary = VIEWS.filter(entry => !Number.isInteger(entry.stage)).sort((a, b) => a.secondaryOrder - b.secondaryOrder)
      const nav = (id, label) => el('button', { key: id, type: 'button',
        'data-view-tab': id, 'data-active': String(state.view === id),
        'aria-current': state.view === id ? 'page' : undefined, 'data-field': `nav-${id}`,
        disabled: id !== 'projects' && !active, onClick: () => actions.setView(id),
      }, label)
      const body = stale ? el('div', { className: 'db-body' }, ErrorBox({ error: state.error }))
        : state.status === 'loading' || pendingSelection ? el('div', { className: 'db-body db-loading', 'aria-busy': 'true', 'data-preview-state': pendingSelection ? 'loading' : undefined },
          pendingSelection ? el('h2', null, state.projects.find(project => project.projectId === state.projectId)?.title || state.projectId) : null,
          el('p', null, t('lighttable.loading')), el('div', { className: 'db-loading-stage' }), el('div', { className: 'db-loading-line' }))
          : el('div', { className: 'db-body', key: bodyKey, 'data-scroll-key': bodyKey },
            active && (state.view !== 'projects' || state.projectTask !== 'new') ? LighttableWorkspace(ctx) : [
              state.view === 'preview' ? Notice(state.notices.preview?.kind === 'creation' ? state.notices.preview : placementPreviewNotice(state)) : null,
              ProjectsView({ ...ctx, newWork: true }), CreationGuide(ctx)])
      return el('div', { className: 'db-root', 'data-theme': state.appearance || 'system', 'data-deepblend-panel': PANEL_ID },
        el('header', { className: 'db-head' },
          el('div', { className: 'db-brand' }, el('img', { className: 'db-logo', src: BRAND_MARK, alt: '', width: 28, height: 28 }),
            el('h1', { className: 'db-title' }, 'DeepBlend Studio')),
          state.projects.length ? el('label', { className: 'db-project-switch' }, el('span', { className: 'db-sr-only' }, t('lighttable.project')),
            el('select', { className: 'db-input', 'data-field': 'lighttable-project', 'aria-label': t('tab.projects'), value: state.activeProjectId || (pendingSelection ? state.projectId : ''),
              onChange: event => { actions.selectProject(event.target.value); actions.setView('preview') } },
              !state.activeProjectId ? el('option', { value: '' }, t('lighttable.project')) : null,
              state.projects.map(project => el('option', { value: project.projectId, disabled: project.creationPending, key: project.projectId }, project.title || project.projectId)))) : null,
          projectHasUnsavedDrafts(state) ? Badge({ tone: 'warn', name: 'unsaved', children: t('workbench.unsaved') }) : null,
          state.unfinishedJobs.length ? Badge({ tone: 'live', name: 'unfinished', children: t('jobs.unfinished', { count: state.unfinishedJobs.length }) }) : null,
          el('div', { className: 'db-head-actions' },
            Button({ action: 'new-work', onClick: actions.beginNewWork, children: t('lighttable.new') }),
            Button({ action: 'reload', onClick: actions.reload, children: t('common.refresh') }),
            Disclosure(ctx, 'global:settings', t('lighttable.settings'), { className: 'db-utility-menu' },
              el('div', { className: 'db-utility-content' },
                el('label', { className: 'db-field' }, t('workbench.appearance'),
                  el('select', { className: 'db-input db-theme', 'data-field': 'workbench-appearance', value: state.appearance || 'system', onChange: event => actions.setAppearance(event.target.value) },
                    [['system', t('workbench.system')], ['light', t('workbench.light')], ['dark', t('workbench.dark')]].map(([theme, label]) => el('option', { value: theme }, label)))),
                el('a', { className: 'db-btn', href: ROUTES.diagnostics, download: 'deepblend-diagnostics.json', 'data-action': 'export-diagnostics', title: t('diagnostics.exportHint') }, t('diagnostics.export')),
                ImageInputReadiness(ctx))))),
        el('nav', { className: 'db-nav', 'aria-label': t('workbench.navigation') },
          el('div', { className: 'db-journey' }, primary.map(entry => nav(entry.id, entry.id === 'projects' && active && (state.view !== 'projects' || state.projectTask !== 'new') ? t('lighttable.brief') : entry.label))),
          el('div', { className: 'db-secondary-nav' }, secondary.map(entry => nav(entry.id, entry.label)))),
        typeof state.hostApiVersion === 'number' && state.hostApiVersion < EXPECTED_HOST_API
          ? el('p', { className: 'db-host-warning' }, t('projects.hostNeedsRestart')) : null,
        state.error && !stale ? ErrorBox({ error: state.error }) : null,
        body)
    }

    // =========================================================================
    // §I  The two bindings of a node — generic, and deliberately ignorant
    // =========================================================================

    /** A node is text, a list, or `{ tag, props, children }`; anything else is a bug. */
    function assertNode(node) {
      if (typeof node.tag !== 'string') {
        throw new Error(`workbench: a node's tag must be a string, got ${typeof node.tag} — a component must be CALLED, not used as a tag`)
      }
    }

    /**
     * Node → React element.
     *
     * The console's binding. It knows `createElement` and nothing else: no route,
     * no tab id, no field name.
     *
     * @param {any} node
     * @param {(type: any, props: any, ...children: any[]) => any} createElement
     */
    function toReact(node, createElement) {
      if (node === null || node === undefined || node === false || node === true) return null
      if (typeof node === 'string' || typeof node === 'number') return node
      if (Array.isArray(node)) return node.map(child => toReact(child, createElement))
      assertNode(node)
      return createElement(node.tag, node.props, ...node.children.map(child => toReact(child, createElement)))
    }

    /** Props that are listeners, spelled the way this vocabulary spells them. */
    const EVENT_NAMES = {
      onClick: 'click', onChange: 'input', onInput: 'input', onKeyDown: 'keydown',
      onSubmit: 'submit', onBlur: 'blur', onFocus: 'focus', onToggle: 'toggle',
    }

    /**
     * Apply one node's props to a DOM element.
     *
     * Generic by construction: `className`, `style`, `value`, `on*`, and
     * everything else as an attribute. Nothing here names a DeepBlend concept.
     */
    function applyProps(element, props) {
      for (const [key, value] of Object.entries(props)) {
        if (value === undefined || value === null || value === false) continue
        if (key === 'children' || key === 'key') continue
        if (key === 'className') { element.setAttribute('class', String(value)); continue }
        if (key === 'style') { Object.assign(element.style, value); continue }
        if (key === 'value') { element.value = String(value); continue }
        if (key === 'disabled') { element.disabled = value === true; continue }
        if (key === 'spellCheck') { element.setAttribute('spellcheck', String(value)); continue }
        if (EVENT_NAMES[key] !== undefined) { element.addEventListener(EVENT_NAMES[key], value); continue }
        element.setAttribute(key, value === true ? '' : String(value))
      }
    }

    /**
     * Node → DOM node.
     *
     * The standalone page's binding, and the same story as `toReact`: a generic
     * walk of the tree, with no idea what it is drawing.
     *
     * @param {any} node
     * @param {Document} doc
     * @returns {Node|null}
     */
    function toDom(node, doc) {
      if (node === null || node === undefined || node === false || node === true) return null
      if (typeof node === 'string' || typeof node === 'number') return doc.createTextNode(String(node))
      if (Array.isArray(node)) {
        const fragment = doc.createDocumentFragment()
        for (const child of node) {
          const built = toDom(child, doc)
          if (built !== null) fragment.appendChild(built)
        }
        return fragment
      }
      assertNode(node)
      const element = doc.createElement(node.tag)
      for (const child of node.children) {
        const built = toDom(child, doc)
        if (built !== null) element.appendChild(built)
      }
      // A select can only resolve its value after its option children exist.
      applyProps(element, node.props)
      return element
    }

    // =========================================================================
    // §J  The standalone face (SPEC §20 M6)
    // =========================================================================

    /**
     * Mount the whole workbench into a plain DOM element.
     *
     * This is the ONLY thing the standalone page adds, and it is the only place
     * in this file where the two faces differ: the console's `WorkbenchPanel`
     * (§K) subscribes to the same store and draws the same tree through
     * `toReact`; this draws it through `toDom`.
     *
     * It is deliberately NOT a second panel: no view is named here, no route is
     * spelled here, and there is no state of its own beyond the store both faces
     * share. `contract/workbench-page.test.mjs` asserts exactly that — that this
     * function and the two bindings contain no DeepBlend noun at all.
     *
     * @param {HTMLElement} root - the element the page reserves for the workbench
     * @param {{ fetch?: typeof fetch, pollLiveMs?: number, pollIdleMs?: number }} [options]
     * @returns {Promise<{ store: object, dispose: () => void }>}
     */
    async function mountStandalone(root, options) {
      const doc = root.ownerDocument
      injectStandaloneTokens(doc)
      injectStyles(doc)
      root.classList.add('db-standalone-root')

      const store = createWorkbenchStore(options)
      const pressed = new Set()
      let pendingDraw = false, releaseTimer = null, disposed = false, picker = null
      const samePickerIn = (node, choice) => {
        if (!node || typeof node !== 'object') return false
        if (Array.isArray(node)) return node.some(child => samePickerIn(child, choice))
        return node.tag === 'input' && node.props?.type === 'file' && !node.props.disabled
          && node.props['data-field'] === choice.field && node.props['data-file-context'] === choice.context
          || (node.children || []).some(child => samePickerIn(child, choice))
      }

      /**
       * Redraw from the snapshot.
       *
       * The tree is rebuilt wholesale, so a text field would lose its caret on
       * every keystroke. The focus and the selection are therefore carried across
       * the redraw by the field's own `data-field` marker. Generic scroll keys
       * preserve position on the same surface; active presses postpone drawing
       * so a native click can complete before its target is replaced.
       */
      const draw = () => {
        if (disposed) return
        // Replacing a pressed control prevents its native click from firing.
        // Keep it connected through pointerup and the ensuing click event.
        if (pressed.size > 0) { pendingDraw = true; return }
        const tree = buildWorkbenchView(store.getState(), store.actions)
        // Keep a native picker connected while its own context is still usable.
        // A disabled control or a different context must become visible at once.
        if (picker && samePickerIn(tree, picker)) { pendingDraw = true; return }
        picker = null
        pendingDraw = false
        const active = doc.activeElement
        const focused = active !== null && active !== doc.body && active.dataset ? active.dataset.field ?? null : null
        const caret = focused === null ? null : active.selectionStart
        const scrolls = [...(root.querySelectorAll?.('[data-scroll-key]') || [])].map(element => ({
          key: element.dataset.scrollKey, top: element.scrollTop, left: element.scrollLeft,
        }))

        const next = toDom(tree, doc)
        root.replaceChildren(...(next === null ? [] : [next]))
        for (const scroll of scrolls) {
          const restored = [...(root.querySelectorAll?.('[data-scroll-key]') || [])].find(element => element.dataset.scrollKey === scroll.key)
          if (restored) { restored.scrollTop = scroll.top; restored.scrollLeft = scroll.left }
        }

        if (focused !== null) {
          const restored = root.querySelector(`[data-field="${focused}"]`)
          if (restored !== null) {
            restored.focus({ preventScroll: true })
            if (caret !== null && typeof restored.setSelectionRange === 'function') restored.setSelectionRange(caret, caret)
          }
        }
      }

      const beginPress = event => { pressed.add(event.pointerId) }
      const finishPress = event => {
        pressed.delete(event.pointerId)
        if (pressed.size === 0 && pendingDraw && releaseTimer === null) {
          releaseTimer = setTimeout(() => { releaseTimer = null; draw() }, 0)
        }
      }
      const cancelPresses = () => {
        pressed.clear()
        finishPress({})
      }
      const beginPicker = event => {
        const node = event.target, context = node?.getAttribute?.('data-file-context')
        if (event.isTrusted !== true || node?.type !== 'file' || node.disabled || !context || !root.contains?.(node)) return
        picker = { node, context, field: node.getAttribute('data-field') }
      }
      const finishPicker = event => {
        const completing = picker
        if (!completing || event.target !== completing.node) return
        // Native input precedes the target handler and change. Keep the node
        // through both; a later terminal from another node cannot release it.
        Promise.resolve().then(() => {
          if (disposed || picker !== completing) return
          picker = null
          if (pendingDraw) draw()
        })
      }
      root.addEventListener?.('click', beginPicker, true)
      for (const type of ['input', 'change', 'cancel']) doc.addEventListener?.(type, finishPicker, true)
      root.addEventListener?.('pointerdown', beginPress, true)
      doc.addEventListener?.('pointerup', finishPress, true)
      doc.addEventListener?.('pointercancel', finishPress, true)
      doc.defaultView?.addEventListener('blur', cancelPresses)

      const unsubscribe = store.subscribe(draw)
      const unsubscribeLocale = subscribeLocale(draw)
      store.start()
      draw()

      return {
        store,
        dispose() {
          disposed = true
          picker = null
          root.removeEventListener?.('click', beginPicker, true)
          for (const type of ['input', 'change', 'cancel']) doc.removeEventListener?.(type, finishPicker, true)
          if (releaseTimer !== null) clearTimeout(releaseTimer)
          root.removeEventListener?.('pointerdown', beginPress, true)
          doc.removeEventListener?.('pointerup', finishPress, true)
          doc.removeEventListener?.('pointercancel', finishPress, true)
          doc.defaultView?.removeEventListener('blur', cancelPresses)
          pressed.clear()
          unsubscribe()
          unsubscribeLocale()
          store.stop()
          root.replaceChildren()
        },
      }
    }

    // =========================================================================
    // §K  The console face — React, and only React
    // =========================================================================

    /** Subscribe at mount, and close the render-to-effect language change window. */
    function useLocale() {
      const [, setLocale] = react().useState(readLocale)
      react().useEffect(() => {
        const refresh = () => setLocale(readLocale())
        const unsubscribe = subscribeLocale(refresh)
        refresh()
        return unsubscribe
      }, [])
    }

    /** One store per panel, started with the mount and stopped with it. */
    function useWorkbenchStore() {
      const ref = react().useRef(null)
      if (ref.current === null) ref.current = createWorkbenchStore({})
      react().useEffect(() => {
        ref.current.start()
        return () => ref.current.stop()
      }, [])
      return ref.current
    }

    /** Re-render on every store change. */
    function useSnapshot(store) {
      const [snapshot, setSnapshot] = react().useState(() => store.getState())
      react().useEffect(() => store.subscribe(setSnapshot), [store])
      return snapshot
    }

    /** React bindings for the shared pieces: one line each, no second implementation. */
    const RBadge = props => toReact(Badge(props), h)
    const RRow = props => toReact(Row(props), h)
    const RButton = props => toReact(Button(props), h)
    const RErrorBox = props => toReact(ErrorBox(props), h)
    const RProgressBar = props => toReact(ProgressBar(props), h)
    const RKeyValues = props => toReact(KeyValues(props), h)

    /**
     * The panel: the shared workbench tree, drawn by React.
     *
     * The selected project and the compare pair are LOCAL UI state (SPEC §14.3) —
     * they live in the store, which both faces share. Everything they point at is
     * read from the Host on every pass, so the mirror cannot outlive the truth.
     */
    function WorkbenchPanel() {
      useLocale()
      const store = useWorkbenchStore()
      const snapshot = useSnapshot(store)
      return toReact(buildWorkbenchView(snapshot, store.actions), h)
    }

    /** The settings page: the M0 card, now with a seat. */
    function BlenderSettingsPage() {
      useLocale()
      const [state, setState] = react().useState({ status: 'loading', payload: null, error: null })
      react().useEffect(() => {
        let live = true
        readRoute((...args) => fetch(...args), ROUTES.capabilities, 'capabilities').then(result => {
          if (live) setState(result)
        })
        return () => { live = false }
      }, [])
      const payload = state.payload
      const card = payload ? localizedSettingsCard(payload.card, payload.data) : null

      return h('div', { 'data-deepblend-settings': PANEL_ID, style: { padding: '4px 2px' } },
        state.error !== null && state.error !== undefined ? h(RErrorBox, { error: state.error }) : null,
        state.status === 'loading' ? h('div', { className: 'db-muted' }, t('blender.detecting')) : null,
        card === null ? null : h('div', null,
          h('div', { className: 'db-inline' },
            h('strong', null, card.title),
            h(RBadge, { tone: card.status === 'ready' ? 'ok' : 'bad' }, card.statusLabel),
            card.probedAt ? h('span', { className: 'db-muted' }, t('blender.probedAt', { when: formatTime(card.probedAt) })) : null,
          ),
          h('div', { className: 'db-card', style: { marginTop: '8px' } },
            card.rows.map(row => h(RRow, { key: row.label, label: row.label, value: row.value }))),
          card.warnings.length === 0 ? null : h('div', { className: 'db-card' },
            h('h4', null, t('common.warning')),
            h('ul', { className: 'db-list' }, card.warnings.map((entry, index) => h('li', { key: `w${index}` },
              h('span', { className: 'db-mono' }, entry.code || ''), ' ', entry.message || '')))),
          h('div', { className: 'db-muted db-mono' }, `hostApiVersion ${payload.hostApiVersion}`),
        ),
      )
    }

    // -------------------------------------------------------------------------
    // Tool cards (SPEC §14.2 "Tool Result Cards")
    // -------------------------------------------------------------------------

    /** The tool's own arguments — the harness records them verbatim. */
    function callArgs(block) {
      const settled = block !== null && block !== undefined && typeof block === 'object' && 'kind' in block
      return (settled ? (block.call && block.call.argsRaw) : (block && block.argsRaw)) || ''
    }

    function parseArgs(raw) {
      try {
        const parsed = typeof raw === 'string' && raw.length > 0 ? JSON.parse(raw) : null
        return parsed !== null && typeof parsed === 'object' ? parsed : {}
      } catch {
        return {}
      }
    }

    /** The settled result's text, for the expandable half of a card. */
    function resultText(block) {
      if (block === null || block === undefined) return ''
      if (!('kind' in block)) return ''
      const parts = (block.content || []).map(item => (item.type === 'text' ? item.text : `<${item.type}>`))
      const text = parts.join('\n')
      if (text.length > 0) return text
      return block.error ? `${block.error.name || 'error'}: ${block.error.code || ''}` : ''
    }

    /** Read one route for a card, once or on a cadence. */
    function useCardRoute(path, route, intervalMs) {
      const [state, setState] = react().useState({ status: 'loading', payload: null, error: null })
      react().useEffect(() => {
        let live = true
        const load = async () => {
          const result = await readRoute((...args) => fetch(...args), path, route)
          if (live) setState(result)
        }
        load()
        if (intervalMs <= 0) return () => { live = false }
        const timer = setInterval(load, intervalMs)
        return () => { live = false; clearInterval(timer) }
      }, [path, intervalMs, route])
      return state
    }

    /**
     * A DeepBlend tool card.
     *
     * It never parses prose for ids: `projectId` / `jobId` come from the call's own
     * JSON arguments, and everything shown beyond that is read back from the Host
     * — which is also why a card stays correct while the render it describes is
     * still running.
     */
    function BlenderToolCard(props) {
      useLocale()
      const toolName = props.toolName
      const args = parseArgs(callArgs(props.block))
      const projectId = typeof args.projectId === 'string' ? args.projectId : null
      const jobId = typeof args.jobId === 'string' ? args.jobId : (typeof args.resumeJobId === 'string' ? args.resumeJobId : null)
      const settled = props.block !== null && props.block !== undefined && 'kind' in props.block
      const [expanded, setExpanded] = react().useState(false)

      const jobShaped = ['blender_final_render', 'blender_export', 'blender_job_status', 'blender_job_cancel'].includes(toolName)
      const reviewShaped = ['blender_visual_review', 'blender_visual_autofix', 'blender_preview_views'].includes(toolName)
      const posterShaped = toolName === 'blender_poster_compose'
      const canReadJob = projectId !== null && jobId !== null
      const idle = `${ROUTES.state}?t=0`

      const jobState = useCardRoute(
        canReadJob ? projectRoute(projectId, `/jobs/${encodeURIComponent(jobId)}`) : idle,
        canReadJob ? 'project.job' : 'state',
        jobShaped && canReadJob ? POLL_LIVE_MS : 0,
      )
      const qaState = useCardRoute(
        projectId === null ? idle : projectRoute(projectId, '/qa'),
        projectId === null ? 'state' : 'project.qa',
        reviewShaped && projectId !== null ? POLL_IDLE_MS : 0,
      )
      const previewState = useCardRoute(
        projectId === null ? idle : projectRoute(projectId, '/previews'),
        projectId === null ? 'state' : 'project.previews',
        0,
      )

      const job = jobState.payload && jobState.payload.job ? jobState.payload.job : null
      const qa = projectId !== null && qaState.payload && qaState.payload.qa ? qaState.payload.qa : null
      const previews = projectId !== null && previewState.payload && previewState.payload.previews ? previewState.payload.previews : null
      const artifactBase = previewState.payload && previewState.payload.artifactBase ? previewState.payload.artifactBase : ''

      const sheet = (() => {
        if (previews === null) return null
        const revision = (qa && qa.revision) || args.baseRevision || null
        const entry = previews.revisions.find(candidate => candidate.revision === revision) || previews.revisions[previews.revisions.length - 1]
        if (entry === undefined) return null
        const sheets = entry.contactSheets || []
        const pick = sheets[sheets.length - 1] || (entry.previews || [])[(entry.previews || []).length - 1]
        return pick && pick.path ? pick : null
      })()

      return h('div', {
        className: 'db-card',
        'data-tool-card': toolName,
        'data-tool-state': settled ? (props.block.isError ? 'error' : 'ok') : 'running',
        style: { marginBottom: '6px' },
      },
        h('div', { className: 'db-inline' },
          h('span', { className: 'db-dot', 'data-tone': settled ? (props.block.isError ? 'bad' : 'ok') : 'live' }),
          h('strong', { className: 'db-mono' }, toolName),
          projectId ? h('span', { className: 'db-muted db-mono' }, projectId) : null,
          jobId ? h(RBadge, null, jobId) : null,
          Array.isArray(args.operations) ? h(RBadge, null, t('visual.operationCount', { count: args.operations.length })) : null,
          posterShaped && args.sizePreset ? h(RBadge, null, String(args.sizePreset)) : null,
          posterShaped && args.template ? h(RBadge, null, String(args.template)) : null,
          posterShaped && args.headline ? h('span', { className: 'db-muted' }, String(args.headline)) : null,
          job && job.approval && job.approval.required ? h(RBadge, { tone: 'warn', name: 'approval' }, t('jobs.approvalShort', { frames: job.approval.frames, threshold: job.approval.threshold })) : null,
          h('span', { style: { flex: 1 } }),
          settled ? h('button', { type: 'button', className: 'db-chip', 'data-action': 'toggle-card', onClick: () => setExpanded(value => !value) }, expanded ? t('common.collapse') : t('common.details')) : null,
        ),

        jobShaped && job !== null ? h('div', { 'data-tool-job': job.jobId },
          h('div', { className: 'db-inline' },
            h(RBadge, { tone: statusTone(job.status) }, job.status),
            h('span', { className: 'db-muted' }, t('jobs.frameProgress', { completed: job.progress.completed, expected: job.progress.expected, percent: job.progress.percent })),
            job.estimatedRemainingMs ? h('span', { className: 'db-muted' }, t('jobs.estimated', { seconds: Math.round(job.estimatedRemainingMs / 1000) })) : null,
          ),
          h(RProgressBar, { percent: job.progress.percent }),
          h('div', { className: 'db-muted' }, jobDetailText(job)),
          h('div', { className: 'db-muted', 'data-job-provenance': job.jobId }, jobProvenanceText(job)),
          job.delivery ? h('div', { className: 'db-muted db-mono' }, String(job.delivery.videoPath || '')) : null,
        ) : null,

        reviewShaped && qa !== null ? h('div', { 'data-tool-qa': qa.revision },
          h('div', { className: 'db-inline' },
            qa.visual.available ? h(RBadge, { tone: qa.visual.pass ? 'ok' : 'warn' }, t('visual.scoreIs', { score: qa.visual.score })) : h(RBadge, null, t('visual.notRun')),
            h(RBadge, { tone: qa.visual.artistic?.status === 'pass' ? 'ok' : 'warn' },
              `${t('visual.artistic')}: ${artisticStatusLabel(qa.visual.artistic?.status)}`),
            h(RBadge, { tone: qa.technical.ok ? 'ok' : 'bad' }, qa.technical.available ? (qa.technical.ok ? t('qa.passed') : t('qa.errorCount', { count: qa.technical.errorCount })) : t('common.noRecord')),
            h('span', { className: 'db-muted' }, t('visual.counts', { measured: qa.visual.measuredIssueCount, findings: qa.visual.findingCount })),
          ),
          qa.visual.measuredIssues.slice(0, 4).map((issue, index) => h('div', { key: `i${index}`, className: 'db-muted db-mono' },
            `[${issue.severity}] ${issue.code} ${issue.viewId || ''} :: ${issue.evidence || ''}`)),
          qa.visual.reviewerError ? h('div', { className: 'db-error' }, t('visual.reviewerFailed', { message: qa.visual.reviewerError })) : null,
        ) : null,

        reviewShaped && sheet !== null ? h('div', { style: { marginTop: '6px' } },
          h('img', {
            'data-tool-sheet': sheet.path,
            'data-artifact-digest': sheet.sha256 || '',
            alt: 'contact sheet',
            src: artifactUrl(artifactBase, sheet),
            style: { width: '100%', borderRadius: '6px', background: '#000' },
          }),
          h('div', { className: 'db-muted db-mono' }, `${sheet.sha256 ? String(sheet.sha256).slice(0, 10) : '—'}${artifactTime(sheet) === null ? '' : t('preview.renderedAt', { when: artifactTime(sheet) })}`)) : null,

        expanded || !settled ? h('pre', { className: 'db-pre' }, (resultText(props.block) || t('jobs.running')).slice(0, 4000)) : null,
      )
    }

    /** The session-header chip: how many renders are live, right now. */
    function SessionJobsChip() {
      useLocale()
      const state = useCardRoute(ROUTES.projects, 'projects.list', POLL_LIVE_MS)
      if (state.payload === null) return null
      const projects = state.payload.projects || []
      const unfinished = projects.reduce((sum, project) => sum + (project.unfinishedJobs || 0), 0)
      return h('span', {
        className: 'db-chip',
        'data-deepblend-chip': 'jobs',
        title: projects.map(project => `${project.projectId}: ${project.unfinishedJobs || 0}`).join('\n'),
      },
        h('span', { className: 'db-dot', 'data-tone': unfinished > 0 ? 'live' : 'ok' }),
        unfinished > 0 ? t('jobs.unfinishedShort', { count: unfinished }) : t('jobs.none'),
      )
    }

    // -------------------------------------------------------------------------
    // Registration
    // -------------------------------------------------------------------------

    /**
     * The sidebar glyph, drawn from the owner's `{ size, active }` and nothing else.
     *
     * An isometric cube rather than a brand mark: the owner renders it at 16–18 px
     * beside the console's own icons, where a cube still reads as "3D" and a logo
     * detail turns to mush. It inherits `currentColor`, so hover and selected
     * states are the shell's.
     */
    function PanelIcon(props) {
      const size = props && props.size ? props.size : 18
      const active = Boolean(props && props.active)
      return h('svg', {
        width: size,
        height: size,
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: active ? 1.9 : 1.5,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'data-deepblend-icon': 'blender',
      },
        h('path', { d: 'M12 2.7l8 4.6v9.4l-8 4.6-8-4.6V7.3z' }),
        h('path', { d: 'M4 7.3l8 4.6 8-4.6' }),
        h('path', { d: 'M12 11.9v9.4' }),
      )
    }

    /** Client services this plugin needs; `slots` is the Slot registry. */
    const inject = ['slots']

    /**
     * Register every seat this package owns.
     *
     * Each registration is additive: the sidebar list gains one entry, `main`
     * gains one key (`conversation` is untouched — it hosts the whole conversation
     * tree, tool cards included), the settings list gains one page, and each
     * `tool.call.toolview` key is unclaimed today.
     */
    function apply(ctx) {
      ctx.effect(() => injectStyles(), 'deepblend-ui: styles')

      ctx.slots.inject('sidebar.panellist', () => ctx.slots.register(
        { name: 'sidebar.panellist', id: PANEL_ID, order: 100, label: () => PANEL_LABEL },
        PanelIcon,
      ))

      ctx.slots.inject('main', () => ctx.slots.register(
        { name: 'main', key: PANEL_ID },
        WorkbenchPanel,
      ))

      ctx.slots.inject('settings.section', () => ctx.slots.register(
        { name: 'settings.section', id: PANEL_ID, order: 50, label: () => PANEL_LABEL },
        BlenderSettingsPage,
      ))

      ctx.slots.inject('conversation.session.header.utilities', () => ctx.slots.register(
        { name: 'conversation.session.header.utilities', id: PANEL_ID, order: 60, label: () => PANEL_LABEL },
        SessionJobsChip,
      ))

      ctx.slots.inject('tool.call.toolview', () => TOOL_CARD_KEYS.map(key => ctx.slots.register(
        { name: 'tool.call.toolview', key },
        BlenderToolCard,
      )))
    }

    exports.apply = apply
    exports.inject = inject

    /**
     * The standalone page's entry point, and the pieces a test can reach without
     * a browser. Exported from THIS bundle on purpose: the page imports this
     * module out of `window.__DSH_BOOT__`, so "the standalone workbench and the
     * console workbench are one implementation" is a fact about which file was
     * loaded, not a promise about two files staying in step.
     */
    exports.mountStandalone = mountStandalone
    exports.workbench = {
      PANEL_ID,
      VIEWS,
      CSS,
      ROUTES,
      projectRoute,
      artifactUrl,
      imageDownload: { key: imageDownloadKey, valid: imageDownloadValid, name: imageDownloadName, hash: imageByteHash },
      shortDigest,
      formatTime,
      statusTone,
      el,
      toReact,
      toDom,
      buildWorkbenchView,
      createWorkbenchStore,
      inspection: { form: inspectionForm, valid: inspectionFormValid },
      assetLibrary: { selection: assetBundleSelection, createDraft: createAssetDraft, buildPatch: buildAssetPatch, error: assetDraftError, key: assetKey },
      referenceBrief: { createDraft: createBriefDraft, buildPatch: buildBriefPatch, dirty: briefDirty, valid: briefValid },
      photographyEditor: { boundaryRequest: photographyBoundaryRequest, applyBoundary: applyBoundaryPhotography, createDraft: createPhotographyDraft, buildPatch: buildPhotographyPatch, errors: photographyErrors, dirty: photographyDirty, draftFor: photographyDraftFor, reuse: reusePhotography },
      sceneEditor: { createDraft: createEditorDraft, buildPatch: buildEditorPatch, errors: editorErrors, dirty: editorDirty, previewPair: editorPreviewPair, draftFor: editorDraftFor },
      poster: { draftFor: posterDraftFor, sourcesFor: posterSourceOptions },
      renderView,
      mountStandalone,
      injectStyles,
      injectStandaloneTokens,
    }
    return module.exports
  },
})
