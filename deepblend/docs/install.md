# 安装与自检

> **正式包已发布。** 普通用户先看[快速开始](quick-start.md)：安装 npm 包、重启 DSH，再从配方创作。
> 本文保留源码部署、operator 配置和环境诊断细节，供贡献者和需要排错的用户查阅。
>
> 这份文档只回答一个问题：**从 clone 到「新建会话里能选到 DeepBlend Studio」，中间要做哪几步，
> 以及每一步怎么知道它成功了。**
> 想读「这个项目是什么、为什么这样设计」，看 `README.zh.md`；想读操作手法，看 `usage.md`；
> 出了故障，看 `recovery.md`。

---

## 0. 前提

| 项目 | 要求 | 怎么确认 |
|---|---|---|
| 操作系统 | **macOS arm64** | 受管 Blender 是一份 macOS 的 DMG（`tools/blender-release.json` 里的 `platform`）。别的平台要自己装 Blender 5.2.1，再把 `blenderPath` 设在 **operator layer**（`$DSH_HOME/profiles/<profile>/cordis.patch.yml` 的 `deepblend-blender-runtime` 行）。`npm run blender:check` 在没有受管 Blender 的平台上就是这么说的，并退出 2。**上游只发布 `linux-x64` 的 Blender**（5.2 / 5.1 / 4.5 / 4.2 四条线都只有它，见 `probe-cross-platform.log`），所以 Linux 上的实际要求是 **x86_64**：arm64 Linux 上没有任何上游构建可用，要用发行版包或自行构建。 |
| Node.js | 开发包 ≥ 24；运行 DSH `0.3.0-rc.2` CLI 需 **`^24.22.3 || >=26.13.1`** | `node --version` |
| DSH | **`0.3.0-rc.2`**，最低/基准钉住的版本 | `dsh --version`；它是兼容性锚点，旧版 `0.1.5-rc.2` / `0.2.x` 不再支持（见 §4） |
| git | 任意 | `git --version` |
| **一个已初始化的 profile** | 第 3 步会改它，所以它必须先存在 | `ls $DSH_HOME/profiles/web`。**profile 是 `dsh` 建的，不是这个安装器建的**，所以先跑一次 `dsh web`（或 `dsh --profile web --dump-config`）把它创建出来 |
| **ffmpeg 与 ffprobe** | 任意近期版本：macOS `brew install ffmpeg`；Debian/Ubuntu `sudo apt install ffmpeg`；Fedora `sudo dnf install ffmpeg`；Windows `winget install ffmpeg`。**这一步不装它**——渲染不需要它，只有把帧编成 MP4 的**交付**需要 | `ffmpeg -version` 与 `ffprobe -version`。缺了它渲染照跑、帧一帧不丢，编码会以 `ENCODER_NOT_FOUND` 失败并在消息里点名（`recovery.md` §3）；也可以在 operator layer 里把绝对路径写进 `ffmpegPath` / `ffprobePath` |

DSH 不在机器上时：

```bash
npm install -g @deepseek-ai/dsh@0.3.0-rc.2 \
  @deepseek-ai/dsh-subprocess-local@0.3.0-rc.2 @deepseek-ai/dsh-attachment-local@0.3.0-rc.2 sharp@0.35.5
dsh web                # 首次运行会创建 profile；装完之后再重启一次它
```

> **为什么多装两个包**：DSH 自己的清单**不带**它们 ✓，而本仓库的套件要用
> `dsh-subprocess-local`（每一个 Blender 与组合套件 ✓）、实拍视觉探针要用 `dsh-attachment-local` ✓。
> 一次全局安装会把部署**拆成两处** ✓（实测：harness 自己的依赖嵌在包内 ✓，另外装的落在上一层 ✓），
> `link-workspace.mjs` 两处都会找 ✓。少了它们，第 1 步会以「有包不在部署里」退出 2 ✓，
> 并点名是哪个包、谁要它 ✓。
> `sharp` 是参考图片解码库，由 Host 的 `dependencies` 显式声明；源码链接部署需要在同一部署安装它。
> 开发者也可运行 `npm run dev:setup`，按已提交的清单与锁文件安装到仓库内 `.tools/dsh`。
>
> **为什么 profile 必须是 `dsh` 建的**：一个 profile 是它自己的一目录文件
> （`cordis.yml`、`pnpm-workspace.yaml`、manifest），由 launcher 写入并组合。
> 手工拼半个出来会得到一个**启动方式与其它每个部署不同**的部署，所以
> `install-plugin.mjs` 在 profile 不存在时**拒绝并说明怎么创建**，而不是替你造一个。
> 这一条是**从一个全新 clone 加一个全新 `DSH_HOME` 走一遍**才发现的——
> 四步本身一直是好的，缺的是「第 3 步假设了一个前面没人创建的东西」。

---

## 1. 四步

四步各有一条命令和一个 `--check`。**`--check` 从不改动任何东西**，退出码区分
「漂移」（1）与「根本没有可用的东西」（2），所以它可以安全地放进任何脚本。

```bash
git clone https://github.com/pearjelly/deep-blend.git
cd deep-blend

npm run setup            # 1. 把 node_modules 链接到本机那个 DSH 部署
npm run blender:install  # 2. 下载、校验并安装受管 Blender 到 .tools/
npm run plugin:install   # 3. 装配 profile：包链接 + bundle 注册 + 存储位置
npm run presets:install  # 4. 部署 agent preset 与它自带的 skill
```

> **第 3 步有两条路，先确认你走的是哪条。** 上面这条是**改代码的人**走的路：
> 它多做的唯一一件事是把项目存储钉在 `<repo>/.deepblend`，因为本仓库的工具全都
> 工作在那里，而部署的默认值是 `<DSH_HOME>/deepblend`——不钉的话，磁盘上明明有项目、
> 面板里却是空列表。
>
> **只想把它跑起来的用户**走 DSH 自己的那条：
>
> ```bash
> dsh plugin --profile web add \
>   /path/to/deep-blend/packages/deepblend/{contracts,provider-local,host,ui,tool,bundle}
> ```
>
> 它需要 **pnpm 在 PATH 上**（`dsh plugin` 不内置它，缺了会退出 127 并直说），
> 会把 bundle 自动加进 `dsh.profile.bundles`，装完一样能服务
> （实测：`/deepblend/capabilities` HTTP 200 / `hostApiVersion 4`，
> 见 `probe-dsh-plugin-install.log`）。正式 npm 包现已发布，普通用户直接运行
> `dsh plugin --profile web add @deepblend/dsh-blender-bundle`，无需 clone 或手动链接内部包。

每一步的期望输出：

```
$ npm run setup:check
result: the workspace resolves all 18 package(s) from the deployment

$ npm run blender:check
result: the pinned Blender 5.2.1 is installed

$ npm run plugin:check
result: DeepBlend is installed in the "web" profile at /Users/<you>/.dsh

$ npm run presets:check
result: the installed presets match the repository
# 本机没装过 preset 时它会说：
# result: the presets are not installed on this machine, so there is nothing to drift
# 退出码仍是 0 —— 「没装」是一个状态，「装了但对不上」才是漂移（§25）
```

四条全绿之后**重启 `dsh web`**，然后新建一个会话，在模式里选 **DeepBlend Studio**。

**拉了新代码之后先跑 `npm run plugin:check`。** profile 里那一层 operator layer 是从 bundle **推导生成**的
（`plugin:install` 生成它，patch 层的 `config` 是整体替换而不是合并，D74），所以**bundle 改了、那一层就旧了**——
而它的表现是**下一次重启时插件装不起来**，离你改的那一行很远 ✓。实测过一次：bundle 里删掉一个配置键之后，
已装的那层还带着它，新加的配置检查在重启时拒绝装载，而**只有手动跑一次 `plugin:check` 才会说出来** ✓。
`plugin:check` 的 `DRIFTED` 行会直接给修复命令；照它跑一次、再重启即可。

> **为什么必须重启**：bundle 是**进程级**组合——`dsh web` 在启动时读一次 profile 的
> bundle 列表，之后磁盘上的包再新也不会被它发现（`milestone-status.md` §13.1 记了这件事
> 的真实代价）。preset 同理，它在 profile 启动时被挂载一次。

---

## 2. 每一步到底做了什么

### `npm run setup` — 工作区依赖链接

`node_modules/` **不在版本控制里**：它没有任何内容，只有 18 个指向**已安装的 DSH 部署**、
普通运行依赖与本仓库 `packages/` 的绝对符号链接。要链接哪些包**不是写死的清单**，而是从源码里的
真实 import 读出来的；普通 npm 库还必须由使用它的包显式声明依赖。当前链接包含参考图片解码库 `sharp@0.35.5` 以及可编辑副本使用的 ZIP 库 `yazl` 与 `yauzl`。

它建完链接后会**逐个真的 `import()` 一遍**再报成功——符号链接存在不等于能解析，
而那正是套件失败时的状态。

#### 参考图片解码依赖

Host 将 `sharp@0.35.5` 作为普通 npm 依赖发布。通过 Git 或 npm 安装 Host 时，包管理器负责安装
`sharp` 及适合当前系统的 `@img/sharp-*`、libvips 可选依赖；请保留可选依赖安装。
源码开发使用 `deepblend/development/runtime/package.json` 和锁文件里的相同精确版本，
`npm run dev:setup` 安装后由工作区链接器连接。单独导入 Host 不加载原生图片库，实际上传或读取参考图时才加载。
CI 也显式安装该版本，不依赖 DSH 的传递依赖碰巧提供它。连接外部部署时，若找不到声明的精确版本，
`setup` 和 `setup:check` 会报告 `VERSION MISMATCH`（含所需版本、实际版本和路径）并退出 2，保持现有链接。
参见 [sharp 安装说明](https://sharp.pixelplumbing.com/install/)。

当前真实解码验证在 macOS arm64 上完成。Release tarball 会打包 Host 的传递依赖；它携带的原生库受构建平台影响，
本轮尚未验证跨平台 tarball 安装，发布前需在目标平台检查参考图上传与读取，不能把源码测试通过视为跨平台成品验证。

### `npm run blender:install` — 受管 Blender

下载 `tools/blender-release.json` 里钉住的那份 DMG（346 MB），校验字节数、算 `sha256`、
**挂载点在 `.tools/` 内**（不写 `/Volumes`、不要 sudo）、复制、最后**真的跑一次
`--version`**。

### `npm run plugin:install` — profile 装配

在 `$DSH_HOME/profiles/node_modules/@deepblend/` 建立指向本仓库六个包的链接，把
`@deepblend/dsh-blender-bundle` 加进 profile 的 `dsh.profile.bundles`，并写一层
**operator layer** 把存储钉在 `<repo>/.deepblend`（见 §3）。

### `npm run presets:install` — preset 与 skill

把 `deepblend/presets/` 下的**整个目录**（包含 `skills/`）部署到 `$DSH_HOME/.agent-presets/`。
它还会**报告并清除**已安装但源里已经没有的文件——一个改名后的 skill 会永远留在那里，
而唯一会读它的东西正是模型。

---

## 3. 数据放在哪里

| | 位置 | 谁能改 |
|---|---|---|
| 项目与 revision | `<repo>/.deepblend/projects/` | operator layer（由 `plugin:install` 推导生成） |
| Blender 临时目录 | `<repo>/.deepblend/tmp/` | 同上 |
| 受管 Blender | `<repo>/.tools/` | `blender:install` |
| preset 与 skill | `$DSH_HOME/.agent-presets/` | `presets:install` |
| profile 装配 | `$DSH_HOME/profiles/` | `plugin:install` |

**bundle 里没有任何绝对路径。** 不配置时产品把项目存在 `$DSH_HOME/deepblend`
（SPEC §17）。这对一次安装是对的，对一个 checkout 是错的——本仓库的工具全部在
`<repo>/.deepblend` 上工作，产品若去读 `~/.dsh/deepblend`，工作台会对着一个明明存在
于磁盘上的项目显示空列表。所以 `plugin:install` 默认写那一层 operator layer；
`npm run plugin:install -- --portable` 则跳过它，让部署留在产品默认值上。

那一层是**每次从 bundle patch 推导出来的**，不是手抄的（patch 层的 `config` 是整体替换
而不是合并，实测见 D74）。`--check` 会重新推导并逐字节比对。


---

## 3.1 配置键：SPEC §17 的名字 → 这一版真正读的名字

SPEC §17 把配置画成**分组**的（`finalRender.requireApprovalAboveFrames`、`security.assetMaxBytes`、
`jobs.*`、`agent.*`），而实现读的是**平铺**的键——每个键属于**执行它的那个包**，而不是属于一个分组。
两种写法都合理，但不能两种都当真：**schema 会接受分组写法、把它当成一个不认识的属性留下、并且一声不吭**
（实测）。也就是说照 SPEC 抄一份配置，你得到的是一个「审批阈值还是默认值」的部署，而没有任何地方报错。

从 M5 起这是**启动错误**：三个 row 在构造时检查自己的配置，读到不认识的键就拒绝并**列出它真正读的键**。
下表是 SPEC §17 的每个键落到哪里（「未实现」的那些在 `milestone-status.md` §7 里有编号）。

| SPEC §17 | 这一版实际读的 | 说明 |
|---|---|---|
| `blenderPath` | `blenderPath` | 同一个名字（provider row）。`'auto'` = 受管安装，否则 PATH |
| `workspaceRoot` | `workspaceRoot` | 同一个名字；空值 = `$DSH_HOME/deepblend` |
| `executionMode` | —— | 只有 `batch` 一种执行方式，没有可选项 |
| `preview.engine` / `width` / `height` / `samples` | —— | 预览规格来自 **SceneSpec 的 `render.profiles`**，不是部署配置：同一个项目在不同机器上应该渲出同一张图 |
| `preview.views` | `visualReviewViews` | 视觉审查用哪几个视角（host row） |
| `finalRender.engine` | —— | 同上，来自 SceneSpec 的 profile |
| `finalRender.requireApprovalAboveFrames` | `requireApprovalAboveFrames` | host row |
| `finalRender.renderFramesFirst` / `resumeExistingFrames` | —— | 这两件事**总是**做：先渲帧再编码、续渲复用已有帧，没有开关 |
| `finalRender.requireApprovalAboveResolution` | —— | 阈值只有**帧数**一个维度（§7 #13） |
| `jobs.previewTimeoutSeconds` / `finalRenderTimeoutSeconds` | `timeoutMs` | provider row：**一次 Blender 调用**的上限，不分预览/正式 |
| `jobs.maxConcurrentPreview` / `maxConcurrentFinalRender` | —— | 并发由**项目**决定：一个项目同时只能有一个交付渲染（`RENDER_JOB_CONFLICT`），预览不排队 |
| `security.workspaceOnly` | —— | 不是开关：路径检查**总是**执行（`PATH_OUTSIDE_WORKSPACE`） |
| `security.allowNetworkInBlender` / `allowArbitraryPython` / `allowAddonInstall` | —— | 不是开关：这三件事**从不**发生（`--factory-startup`，argv 数组，见 `security.md`） |
| `security.assetMaxBytes` | `assetMaxBytes` | host row |
| —— | `assetFetchTimeoutMs` | host row：远程素材下载超时，默认 120000 毫秒，范围 1–3600000 |
| `security.textureMaxDimension` | —— | 尚非配置项：图片 PBR 在 Blender 解码后执行固定的 8192 单边上限，解码前预算未完成 |
| `agent.maxVisualIterations` | `maxVisualIterations` | host row |
| `agent.minVisualConfidenceForAutoFix` | `minVisualConfidenceForAutoFix` | host row |
| `agent.stopOnRepeatedIssueCount` | `stopOnRepeatedIssueCount` | host row |

**为什么这些键是平铺的**：一个键只有放在**执行它的那个包**里，才可能被那个包自己校验、自己用；
分组会把这个事实藏起来（`security.*` 里一半的键根本没有实现者，因为那些「开关」对应的是**从不发生的事**）。
`contract/config-surface.test.mjs` 盯着这张表的两头：schema 里声明了却没人读的键（一个骗人的旋钮）、
以及代码里读了却没声明的键（一个永远到不了的值）。

---

## 4. 每一步**不**验证什么

这一节和上面同样重要。四条 `--check` 全绿**不等于**产品能渲染。

| 步骤 | 它不验证的 |
|---|---|
| `setup` | 只验证**能解析**，不验证那个部署能用。`blender:check` 与真实渲染才是 |
| `blender:install` | 当前固定摘要与 [Blender 5.2.1 官方版本校验清单](https://download.blender.org/release/Blender5.2/blender-5.2.1.sha256) 一致。`--record` 只记录实际字节供审阅；升级时需再与官方清单核对，不能把自行重算摘要当成来源证明 |
| `plugin:install` | 遇到**不是自己写的** operator layer 会拒绝覆盖并退出 2。它的输出会说明存储将回落到产品默认值，而不是悄悄改掉你的配置 |
| `presets:install` | 不验证 preset **能挂载**。挂载验证是 `agentPresets.standingKeyFor(id)`，需要一次真实运行（SPEC §6.2） |

DSH 版本也是：`toolchain-pins.test.mjs` 会断言**链接到的那个部署本身**就是钉住的
版本——四处（pin 文件、基线文档、CI、实际部署）不一致时它会失败，而不是让套件对着
一份产品并不加载的 harness 变绿。

---

## 5. 验收：怎么知道整套东西是好的

### 先确认「文档里的这条路」本身能走通

```bash
npm run verify:clone                 # clone 到临时目录 + 全新 DSH_HOME，走完上面四步
npm run verify:clone -- --with-blender   # 连 Blender 一起（346 MB）
```

它做的是一件**四步各自被证明过、但没人按顺序走过**的事：一个全新的 `git clone`
加一个全新的 `DSH_HOME`，按本文的顺序执行，最后在**那个 clone 里**跑契约层。
它**绝不碰你自己的 `$DSH_HOME`**——每一步都跑在临时目录里，所以一次运行不可能把
一个正在用的部署重新指向一个用完就删的 clone。失败时它会**保留**那个临时目录，
因为失败的意义就是有人要去看那个装了一半的状态。

> 这条命令是被一次真的走查逼出来的：四步都好的，缺的是**它们之间的那个前提**——
> profile 是 `dsh` 建的，不是安装器建的，而本文之前没写。见 `milestone-status.md` §21。

### 再跑完整的验收

```bash
node deepblend/tools/development.mjs sdk  # 开发验收需要；产品安装本身不需要编译器
node deepblend/tests/run.mjs        # 契约层，不需要 Blender
bash deepblend/tests/run-all.sh     # 完整验收，需要 Blender；耗时取决于渲染与本机条件
```

完整验收里 M3 与 M4 的两个套件会**真的渲 1080p、真的编码、真的开一个 Chrome**，
所以它们是整个 run 里最慢的。预期收尾行：

```
DeepBlend acceptance suite: ALL SUITES PASSED
```

---

## 6. 卸载与回退

先停止正在使用目标 profile 的 DSH 进程，再按安装方式选择卸载入口。

通过 `dsh plugin add` 安装的包，由 DSH 管理包与 pnpm 链接：

```bash
dsh plugin --profile web remove @deepblend/dsh-blender-bundle
```

通过仓库安装器装配的开发环境，使用以下命令；它也可清理之前由仓库安装器留下的配置：

```bash
npm run plugin:uninstall -- --profile web
```

`plugin:uninstall` 删除目标 profile 的 bundle 登记与 dependency 键，只移除生成层里的
DeepBlend 配置行，并保留其他插件的配置行。其他 profile，或当前 profile 的独立依赖，
仍引用 DeepBlend 包时，共享包链接会保留。指向其他安装位置的链接不由它删除。
依赖检查包括 `dependencies`、`devDependencies`、`optionalDependencies` 和 `peerDependencies`。
如果 DeepBlend 自有行里有用户追加配置，无法安全拆分时会退出 2，列出相关配置并保持原状。

所有 profile 都不再使用 DeepBlend 后，再清理共享 preset：

```bash
npm run presets:uninstall
```

`presets:uninstall` 检查所有 profile 的 bundle、依赖和显式 preset 配置引用；仍有引用时
退出 2，点名相应 profile，保留全部文件。它不会修改 profile 清单、operator layer 或包链接。
这项检查读取本地声明，不会启动 profile，也不判断未声明的动态引用。

卸载 preset 前会核对安装记录中的文件摘要。用户修改过的文件、额外文件、同名外来目录或
符号链接都会阻止删除；未记录归属的旧安装只允许删除与当前发布源码一致的文件。
保留或移走自己的改动后可以重试。其他 preset 和共享 preset 根目录始终保留。

`presets:install` 重装时同样保护本地修改：只有文件仍与上次安装记录一致，或已经与当前发布源码
一致，才可替换。缺失文件会补回；已被用户修改的同名文件会使整次安装退出 2，并保持原状。

两种仓库安装器共用互斥锁及恢复日志：先检查完整变更，再原子替换文件；普通写入失败回滚，
进程中断后由下一次写操作恢复。`--check` 遇到未完成事务只报告问题，不执行恢复。
恢复发现中断后的人工编辑时会保留日志并拒绝覆盖；原生 DSH/pnpm 命令不使用这个锁。

`--portable` 仍是安装选项：它移除 DeepBlend 的存储覆盖并保留其他插件配置，不用于卸载。

每一步之后怎么知道它真的没了：

```bash
npm run plugin:check      # 退出 1：这个 profile 不再组合 DeepBlend（「没装」是漂移，不是健康）
npm run presets:check     # 全部卸载后退出 0，并说「not installed on this machine」；其他 profile 仍使用时应保持已安装
```

`contract/install-plugin-modes.test.mjs` 与 `contract/uninstall-residue.test.mjs` 覆盖混合配置、
双 profile 共享、preset 归属以及失败恢复；其中双 profile 测试使用真实 DSH 配置组合。
历史的单 profile 走查保存在 `probe-uninstall-residue.log`，不替代这些当前回归检查。

### 在你自己的 Blender 里干活（Live Bridge / Add-on）

批处理渲染是默认形态 ✓，但你可以让 DeepBlend 直接在**你正看着的那个 Blender** 里干活 ✓——
这一半叫 Add-on ✓，它与会话传输合起来就是 `SPEC.md` §20 的 **Blender Live Bridge** ✓。

**装上它** ✓（Blender 4.0 及以上 ✓）：

1. Blender → `Edit` → `Preferences` → `Add-ons` → `Install…` ✓；
2. 选 `packages/deepblend/provider-local/python/deepblend_bridge.py` ✓；
3. 勾上 **DeepBlend Studio Bridge** ✓。

**装完还要告诉它 `bootstrap.py` 在哪** ✓——**因为 Blender 会把插件文件复制到它自己的目录里** ✓，
于是 `deepblend_bridge.py` 落地时是**孤零零一个文件** ✓，它旁边的 `bootstrap.py` 不在那里 ✓。
两种给法 ✓：

* 在插件的偏好设置里填 `bootstrap.py directory` ✓（就是 `…/provider-local/python` ✓）；
* 或者设环境变量 `DEEPBLEND_BOOTSTRAP_DIR` ✓。

**没给会怎样** ✓：不会抛一个看不见的 `ImportError` ✓，面板上写「bootstrap.py not found」 ✓、
并且告诉你要设什么 ✓——那一条是被断言的 ✓（`live-session.e2e.mjs` 真的把一个孤立的副本喂给 Blender ✓）。

**装上之后** ✓：`View3D` → 侧栏 → **DeepBlend** 面板 ✓ 会显示它监听在哪 ✓、服务过多少次操作 ✓、
最后一次是什么 ✓。产品连上来之后 ✓，你就能在视口里看着操作发生 ✓。

**产品怎么连** ✓：在 operator layer 里把 `sessionSocket` 设成那个 socket 的路径 ✓
（默认 `~/.deepblend-bridge.sock` ✓，可用 `DEEPBLEND_BRIDGE_SOCKET` 改 ✓），
再在 `sessionActions` 里点名哪些动作走它 ✓——**两个键都要** ✓，因为快的路是**显式打开**的 ✓
（见 `milestone-status.md` §212.5 ✓：保活的会话**承诺得更少** ✓）。

```yaml
# 在 operator layer 的 deepblend-blender-runtime 那一行
sessionSocket: ~/.deepblend-bridge.sock
sessionActions: [get_capabilities, compile_scene]
```

**它通常自己就知道在哪儿监听** ✓：知道了工作区之后 ✓，它默认监听
**`<工作区>/.deepblend/bridge.sock`** ✓——**每个工作区一个 socket** ✓，
于是**两个工作区根本不会撞** ✓（那个路径在 `.deepblend/` 里 ✓，那是 store 目录 ✓、**不入版本库** ✓）。
不知道工作区时它退回机器级的默认值 ✓（`~/.deepblend-bridge.sock` ✓），
而显式设的 `DEEPBLEND_BRIDGE_SOCKET` **永远优先** ✓。

**产品会自己去那个约定位置找它** ✓（`sessionActions` 一开 ✓）：那儿**有东西应答**就用它 ✓，
**没有就照旧自己起一个** ✓——**这不是猜** ✓：猜是**断言**然后失败 ✗，
而这是**先看再退** ✓。所以**你不需要把这个路径写进配置** ✓；
写了 `sessionSocket` 的话 ✓，**你写的那个永远优先** ✓。

**一个平台限制要知道** ✓：Unix socket 路径按**实际字节长度**受限 ✓（macOS / BSD 上为 `103` 字节，Linux / Windows `AF_UNIX` 上为 `107` 字节；中文、Emoji 等多字节字符会占更多字节）✓。
路径未超限时，`<工作区>/.deepblend/bridge.sock` 与显式短路径保持原样不变 ✓。
路径超限时，桥与产品会按当前用户、完整规范化路径的 SHA-256 哈希，自动映射到当前用户私有运行目录下的短 `.sock` 路径（Linux 优先使用安全校验通过的 `$XDG_RUNTIME_DIR/db`，其余 POSIX 使用 `/tmp/db-<uid>`，目录 `0700`、socket `0600`）✓，并在握手 `ready` 事件与报错详情中同时保留原请求路径与实际运行路径 ✓。若仍需固定物理路径，可显式设一个短的 `DEEPBLEND_BRIDGE_SOCKET` / `sessionSocket` ✓。

**它通常自己就知道服务哪个工作区** ✓：如果你在这个 Blender 里**打开着这个产品写的 checkpoint** ✓
（`<工作区>/.deepblend/projects/…/scene.blend` ✓），它从**那个路径**读出工作区 ✓，
你什么都不用设 ✓。**路径不像这个布局时它什么都不说** ✓——而**猜错比不说更糟** ✓：
说错会被产品拒绝 ✓，而用户会以为是自己配置错了 ✓。

**如果这台机器上有两个工作区** ✓：**给每个 Blender 说清它服务哪一个** ✓——
设 `DEEPBLEND_BRIDGE_WORKSPACE`（或启动参数 `--workspace <路径>` ✓）——**你设的那个永远优先** ✓，
它只用来填补沉默 ✓。
产品会核对这件事 ✓：**一个自称服务别的工作区的桥会被拒绝** ✓，并点名**两个路径** ✓。
**为什么值得设** ✓：socket 路径有全局默认值 ✓，于是两个工作区**可以指向同一个 Blender** ✓——
不设的话 ✓，B 工作区的产品会去驱动 **A 工作区的用户正在看的那个窗口** ✓，
而操作会落进一个谁都没打算改的场景里 ✓，**两边都觉得自己没错** ✓。
**不设也不会坏** ✓：桥不声明工作区时 ✓，产品照旧用它 ✓（这是这一条出现之前所有部署的行为 ✓）。

**设了 socket 而没人应答时** ✓：**报错** ✓，**不会**悄悄改成自己起一个 ✓——
你要的是**你自己那个 Blender** ✓，而「做到了别的事还报成功」正是这个仓库反复付代价的那种失败 ✓。
报错消息会点名**要开哪个插件** ✓。

**渲染不走这条路** ✓（`sessionActions` 里别写它们 ✓）：取消一次渲染必须能**恰好杀掉那一次** ✓，
而这个 provider 唯一能做到的方式是结束进程 ✓——**在一个被附着的 Blender 上，那就是你自己的会话** ✓。

**不想开 GUI 也能试** ✓：

```bash
blender --background --python packages/deepblend/provider-local/python/deepblend_bridge.py -- --socket /tmp/deepblend.sock
```

### 升级到新版本

**两条命令，顺序不能反** ✓：

```bash
dsh plugin --profile web remove @deepblend/dsh-blender-bundle
dsh plugin --profile web add @deepblend/dsh-blender-bundle
```

**为什么不能只跑第二条** ✓：实测（`probe-upgrade-path.log` ✓）——
生态的 `add` **不会动一个已经存在的依赖的 spec** ✓。
npm 路线上从一个精确的 `0.2.1` 重新 `add` 裸包名 ✓，记录下来的 spec **还是 `0.2.1`** ✓、
装着的版本**还是 `0.2.1`** ✓；先 `remove` 再 `add` 之后 ✓，spec 变成 `^0.2.2` ✓、版本变成 `0.2.2` ✓。
**tarball 路线不一样** ✓：它的 spec 是那个不带版本号的 URL ✓，
从 `…/download/v0.2.1/…` 换成 `…/latest/download/…` **就是换了一个 spec** ✓，所以重新 `add` 就够 ✓。

**源码路线没有「旧版本」可升** ✓：它跟的是默认分支 ✓，spec 前后是同一个字符串 ✓——
按上面那个机制推 ✓，它也需要 `remove` + `add` ✓。这是**推断**，不是读数 ✓（写在这里是因为它是有依据的推断 ✓）。

**升级之后怎么知道它真的换了** ✓：

```bash
dsh plugin --profile web list | grep deepblend     # 看装着的版本
npm run release:parity                             # 看三条路线服务的是不是同一个版本
```

剩下两件是这个仓库自己留下的：

```bash
rm -rf .tools       # 受管 Blender（约 1.4 GB 下载 + 346 MB 镜像）
rm -rf .deepblend   # 生成状态；重建方式是提交在仓库里的 fixture 加两个生成器（见 .gitignore）
```

`node_modules/` 也可以直接删：它由 `npm run setup` 重建。

### 0.9.0 公开安装验证条件

一个整轮源码/npm/latest-tarball读回通过0.9.0、工作台200、双预设、取包13/13/1。使用配对DSH0.1.5-rc.2/pnpm9.15；临时profile通过 `npm_config_ignore_workspace_root_check=true` 明确允许其工作区根安装，并用 `npm_config_auto_install_peers=false` 使用已安装DSH提供的核心peer，避免自动补装较新peer时的dsh-type-meta获取失败。设置只作用于命令环境，不写个人部署配置。预构建包已独立安装、完整匿名下载及macOS arm64 PNG/JPEG解码验证；其他原生目标的文件/摘要已核验，不代表四平台执行过。原失败完整保留。


### 复杂场景的贴图预算

本地受管 Blender 进程可在 `deepblend-blender-runtime` 的 operator 配置中显式设置 `maxSceneImageMiB`（默认1024，整数16–8192，单位MiB）。它用于创建或重建场景前的累计解码图像预检；单张图像、元数据、格式和每次模型导入的原有检查继续生效，重复导入仍保守计数。配置写入实际编译回执，超限在重置现有场景前拒绝。工具参数和SceneSpec不能调高此值，继承的同名进程环境也不能覆盖operator配置。

受管批处理、保留进程及需要重建场景的预览均使用此设置。它不是实际进程内存上限；直接渲染已保存检查点沿用该工程编译时的资源量，降低配置不会自动简化旧工程。使用非默认值连接用户已有Blender会明确拒绝；改用受管进程（`sessionSocket` 留空），或连接时保留默认1024。面数上限仍是 `deepblend-blender-host` 的独立 `maxMeshPolygons` 配置，默认200万面；两项按各自实际回执核对。修改后的候选必须完成新验收和正式发布，源码能力不代表旧已发布包具备此选项。
