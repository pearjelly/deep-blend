# DeepBlend v0.42.0 运行时 AF_UNIX 套接字路径安全缩短与独立回归报告

- **日期**：2026-12-23（Asia/Shanghai）
- **基线提交**：`origin/main` = `76817cc915ac2e52bfad12858d0609f67ac1b190`（`CONTAINS_76817cc9=YES`）
- **分支 / 工作区**：`pearjelly/deepblend-v042-socket-fix`（`/Users/hxb/orca/workspaces/deep-blend/deepblend-v042-socket-fix`）
- **只读参考**：`/Users/hxb/orca/workspaces/deep-blend/deepblend-v042-release-rehearsal/deepblend/docs/2026-12-22-v042-release-rehearsal.md`
- **隔离边界**：全程使用独立 `DSH_HOME`、独立 `TMPDIR`（`/private/tmp/deepblend-v042-socket-*`）及 `NPM_CONFIG_USERCONFIG=/dev/null`；只读引用 Blender 5.2.1 与 DSH `0.3.0-rc.2`；未改动 `cup-framing-session.mjs`、其他组测试、其他工作区及原始锁文件；未合并、未升版、未发布、未调用付费在线模型。

---

## 1. 故障复现（修复前）

### 1.1 实测平台 `AF_UNIX` `sun_path` 字节上限（macOS arm64）

| 运行时 | `102 B` | `103 B` | `104 B` | `105 B` |
| --- | --- | --- | --- | --- |
| Python `3.14.2` (`socket.bind`) | OK | OK | `FAIL: AF_UNIX path too long` | FAIL |
| Blender `5.2.1 LTS` 内置 Python `3.13.13` (`socket.bind`) | OK | OK | `FAIL: AF_UNIX path too long` | — |
| Node.js `v26.11.1` (`net.createServer().listen`) | OK | OK | OK | `FAIL: EINVAL` |

因 Python 在 `len(os.fsencode(path)) >= sizeof(sun_path)` 时直接拒绝，macOS / BSD 统一取安全可用上限 **`103` 字节**（Linux / Android / Windows `AF_UNIX` 取 **`107` 字节**；其他 POSIX 保守取 **`103` 字节**；Windows 命名管道 `\\.\pipe\...` 跳过缩短）。

### 1.2 118 字节 `derived.sock` 真实 Blender 复现

使用 Blender `5.2.1 LTS` 启动 `packages/deepblend/provider-local/python/deepblend_bridge.py`：

- 请求路径：`/private/tmp/db-repro-ec511kgp/xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx/derived.sock`
- 字符数 / 实际字节数：`char_len=118`、`byte_len=118`
- 退出码：`2`
- 标准输出：`{"kind": "error", "message": "OSError: AF_UNIX path too long"}`
- 磁盘结果：`sock_exists: False`（因此在 `live-session.e2e.mjs` 长路径复测中，Node 侧 `attachSession` 最终抛出 `BLENDER_RUNTIME_UNAVAILABLE: Nothing is listening at ...derived.sock`）。

### 1.3 短 `TMPDIR` 下 `live-session.e2e.mjs:382` 未构造超限路径

在短 `TMPDIR`（如测试组报告的 98 字节或本机 `/tmp/db-s` 下的 66 字节）下，原 `deepWorkspace = mkdtempSync(join(workspace, 'deep-'))` 生成的 `<workspace>/.deepblend/bridge.sock` 实际并未超过平台 `AF_UNIX` 上限，导致断言 `tooLong.length > 100` 失真。

---

## 2. 方案设计与改动摘要

### 2.1 Python 端与 Node.js 端字节级一致的路径缩短规则（`deepblend.bridge.socket/v1`）

- 改动文件：
  - [`packages/deepblend/provider-local/python/deepblend_bridge.py`](../../packages/deepblend/provider-local/python/deepblend_bridge.py)（保持单文件自包含，仅依赖 Python 标准库，确保 Blender 独立复制插件文件时仍无缺包报错）
  - [`packages/deepblend/provider-local/lib/index.js`](../../packages/deepblend/provider-local/lib/index.js)（导出 `unixSocketPathMaxBytes` 与 `resolveBridgeSocketPath`，供 `attachSession`、`_keptSession` 发现及契约测试共用）
  - [`deepblend/docs/install.md`](install.md)（更新平台字节长度上限与自动映射说明，保留 `<工作区>/.deepblend/bridge.sock` 约定原文）
- 核心机制：
  1. **按实际编码字节长度判定**：Python 使用 `len(os.fsencode(path))`，Node.js 使用 `Buffer.byteLength(path, 'utf8')`；未超限路径（含 `<工作区>/.deepblend/bridge.sock`、`~/.deepblend-bridge.sock`、短 `--socket` 以及 Windows `\\.\pipe\...`）原样返回，零变更。
  2. **跨进程一致的用户私有运行目录**：
     - 非 darwin / 非 win32（如 Linux）：优先使用通过安全校验（非符号链接、真实目录、属主为当前 uid、权限 `0700` 无组/其他访问位）且拼接后不超限的 `$XDG_RUNTIME_DIR/db`；否则使用 `/tmp/db-<uid>`。
     - macOS（darwin）：统一使用 `/tmp/db-<uid>`，避免 Finder 启动的 Blender GUI（`TMPDIR=/var/folders/.../T/`）与 Shell/Node（`TMPDIR=/tmp/...`）算出不同目录而失联。
     - Windows（win32）：使用 `<TEMP|TMP|tmpdir>/db-<sha256(username)[:12]>`，不调用不存在的 `getuid()`；跨平台单测模拟 `win32` 时使用 `ntpath` / `path.win32`。
  3. **用户 / 项目 / 会话隔离**：规范化绝对路径（Node 使用 `realpathSync` 而非 `.native`，确保 macOS 下 NFC/NFD 拼写与 Python `os.path.realpath` 完全一致；`/tmp` 与 `/private/tmp`、`./`/`../` 映射到同一目标）。哈希输入为：
     ```text
     deepblend.bridge.socket/v1\n<uid:N 或 user:hash>\n<canonical_path>
     ```
     取 SHA-256 前 32 位十六进制（128 bit），生成 `s-<32hex>.sock`（39 字节 ASCII，保留 `.sock` 后缀以兼容面板显示与既有断言）。
  4. **权限与安全拒绝**：
     - 运行目录以 `0700` 创建（并在刚创建后显式 `chmod 0700` 以防过严 `umask`），每次使用均以 `lstat` 校验非符号链接、真实目录、属主匹配及 `(mode & 0o077) === 0`；不合规直接拒绝报错。
     - 拒绝包含 `\0` 的套接字路径；运行目录内的套接字文件若为符号链接、目录或属主不符均直接拒绝。
     - 绑定后、`listen(4)` 前将套接字文件设为 `0600`。
     - Node `attachSession` 侧绝不创建运行目录，仅做只读 `lstat` 安全校验；报错与 `detail` 同时保留原请求路径 `socketPath`、`runtimeSocketPath`、`requestedByteLength` 与 `maxBytes`。
     - 握手 `ready` 事件（stdout 与 socket 首行）保持 `socket` 为实际绑定路径，并在发生缩短时补充 `requestedSocket`。
  5. **并发安全与退出清理**：
     - `_Bridge.start()` 在 POSIX 下通过 `fcntl.flock(LOCK_EX)` 加锁（带 `O_NOFOLLOW`、`lstat` inode 校验及 `finally` 精确 unlink），消除“检查陈旧文件 → unlink → bind”的并发竞态且不遗留 `.lock` 文件；`EADDRINUSE` 映射为可读的 `already serving` 错误。
     - `_someone_is_listening()` 先以 `lstat` 判断文件类型（普通陈旧文件直接判死），探测时仅将 `ECONNREFUSED` / `ENOENT` / `ENOTSOCK` 判为陈旧，对超时 / `EAGAIN` / 权限拒绝等 fail-closed 避免误删活桥。
     - 记录 `_owns_socket` 与 `_socket_identity = (st_dev, st_ino)`：`start()` 失败后的 `stop()` 绝不删除他人活桥；退出时若套接字已被替换成不同 inode，绝不误删新文件。
     - 无头 `main()` 注册主线程 `SIGTERM` 处理器（退出前恢复），收到 `SIGTERM` 后正常退出主循环并执行 `_BRIDGE.stop()` 删除套接字。

### 2.2 独立回归与 `live-session.e2e.mjs` 适配

- 新增 [`deepblend/tests/contract/bridge-socket-path.test.mjs`](../tests/contract/bridge-socket-path.test.mjs)（7 个 `node:test` 用例，无 Blender 依赖，纳入 CI `contract` 作业）。
- 新增 [`deepblend/tests/blender-integration/bridge-socket-path.e2e.mjs`](../tests/blender-integration/bridge-socket-path.e2e.mjs)（74 项真实 Blender `5.2.1 LTS` 检查，覆盖短路径、临界长度、118/185 字节、CJK/Emoji 多字节、深工作区自动发现、断线重连、尾部差异隔离与跨工作区拒绝、并发启动竞态、权限、SIGTERM 清理及独立复制插件检查）。
- 按协调者要求调整 [`deepblend/tests/blender-integration/live-session.e2e.mjs`](../tests/blender-integration/live-session.e2e.mjs)（未动 `cup-framing-session.mjs`）：
  - `deepWorkspace` 按 UTF-8 实际字节长度填充至 `maxSocketBytes + 16`（同时保留 `tooLong.length > 100`，并补充 `shortened === true` 及解析后长度 `<= maxSocketBytes` 断言）。
  - `conventionalPath` 补充短路径不缩短（`shortened === false`）断言。
  - 将 `askBridge`、陈旧文件写入与 `silentPath` 以及 [`deepblend/tests/lib/bridge-panel-probe.py`](../tests/lib/bridge-panel-probe.py) 适配解析后的真实运行路径。
- 同步 [`README.zh.md`](../../README.zh.md) 中由 `documented-counts.test.mjs` 与 `readme-fresh-clone.test.mjs` 守卫的契约计数（`165 -> 166`、`225 -> 226`、`131 -> 132`、`2518 -> 2525`、`32/165 -> 32/166`）。

---

## 3. 验证证据

| 测试 / 校验项 | 结果 | 关键实测摘要 |
| --- | --- | --- |
| `deepblend/tests/contract/bridge-socket-path.test.mjs` | **7/7 通过**（EXIT 0） | JS/Python 跨平台上限与哈希一致；CJK/Emoji/NFC/NFD/规范化/NUL 拒绝；用户/项目/会话与尾部差异隔离；符号链接与宽松权限 `0755` 拒绝；3 进程并发仅 1 胜 2 拒且无 `.lock` 残留；失败 `stop()` 不删活桥与 inode 保护；自动发现/重连/跨工作区拒绝；独立复制 `deepblend_bridge.py` 自包含 |
| `deepblend/tests/blender-integration/bridge-socket-path.e2e.mjs`（真实 Blender 5.2.1） | **74/74 通过**（EXIT 0） | `short (45 B)`、`102 B`、`103 B` 不缩短；`104 B`、`118 B`、`185 B`、`CJK 130 B`（UTF-16 `<= 103`）、`Emoji 136 B`（UTF-16 `<= 103`）自动缩短至 `0700`/`0600` 运行路径；全部完成请求、断开不杀桥、重连命中同一 PID、`SIGTERM` 删除套接字；深工作区 `--workspace` 自动发现 `_sessionOrigin === 'discovered'`；尾部差异并发隔离与跨工作区拒绝；并发竞态 1 胜 1 拒无 `.lock`；单文件复制插件报告缺 `bootstrap.py` |
| `live-session.e2e.mjs`（短 `TMPDIR`，真实 Blender 5.2.1） | **68/68 通过**（其后在未归属本组的 `cup-framing-session.mjs:10` 抛既有 `TypeError`） | `tooLong` 稳定超限并验证 `shortened === true` + 回退 `spawned`；短 `conventionalPath` 验证 `shortened === false`；0 项 `[FAIL]` |
| `live-session.e2e.mjs`（长 `TMPDIR`，`derived.sock >= 118 B`，真实 Blender 5.2.1） | **68/68 通过**（其后在未归属本组的 `cup-framing-session.mjs:10` 抛既有 `TypeError`） | 修复前在 `:298` 报 `Nothing is listening at ...derived.sock` 崩溃；修复后 `derived.sock`、`foreign`、`shared`、面板探针、`silent` 与单文件插件全部通过，0 项 `[FAIL]` |
| `node deepblend/tests/run.mjs`（166 个契约文件） | **164/166 首次通过**；更新 `README.zh.md` 计数后复跑 `documented-counts`、`docs-consistency`、`readme-fresh-clone` 核验通过（完整状态以 PR CI 为准） | 仅有的 2 项首跑失败为新增 `bridge-socket-path.test.mjs` 引发的 `README.zh.md` 计数滞后；`count-assertions.mjs` 实测 `total=2218, printing=34` 不变 |
| 原始锁文件 SHA-256 | **前后完全一致** | `package-lock.json`：`90316f0f...`（未跟踪，未暂存未修改）；`deepblend/development/runtime/package-lock.json`：`47ca67f1...` |

---

## 4. 未验项与已知限制

1. **Linux / Windows 实机运行时验证**：本机为 macOS arm64；`linux` 的 `107 B` 上限、`XDG_RUNTIME_DIR` 行为以及 `win32` 的 `107 B`/命名管道与无 `getuid()` 回退已在契约层完成参数化模拟校验，Linux 实机契约测试将由 GitHub CI `ubuntu-24.04`（Node 24）复核；Windows 实机尚未执行。
2. **Linux 下 `XDG_RUNTIME_DIR` 不一致边界**：若同一用户在 Linux 上让 Blender 桥与 Node 宿主分别以“设置/未设置 `$XDG_RUNTIME_DIR`”的环境变量启动，两者会分别选择 `$XDG_RUNTIME_DIR/db` 与 `/tmp/db-<uid>`。为避免跨目录隔离边界失效，本次不做跨目录回退探测；两侧需保持相同的 `$XDG_RUNTIME_DIR` 或显式设置 `DEEPBLEND_BRIDGE_SOCKET` / `sessionSocket`。
3. **跨用户实机权限测试**：因无第二操作系统账户，属主不符拒绝分支仅通过参数化/单测覆盖，未用双 OS 用户实测。
4. **Blender GUI 模式（含 `bpy.app.timers` 与真实窗口重连）**：本次实测为 `--background` 无头真实 Blender `5.2.1 LTS`，GUI 插件安装后的视口面板与 `register()/unregister()` 交互待人工 GUI 复核（面板文案逻辑已通过 `bridge-panel-probe.py` 实测）。
5. **`live-session.e2e.mjs` 末尾 `cup-framing-session.mjs:10`**：按分工不属于本组范围，保持原样未修改，由测试修复组处理。
6. **正式发版、升版与付费在线模型**：均按任务边界未执行。
