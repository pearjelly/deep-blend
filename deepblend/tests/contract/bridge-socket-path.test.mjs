#!/usr/bin/env node
/**
 * Runtime AF_UNIX socket path shortening, cross-language parity, isolation, permissions,
 * concurrency, and cleanup contract tests (no Blender required).
 *
 * Run: `node deepblend/tests/contract/bridge-socket-path.test.mjs`
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import {
  chmodSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import net from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

import { Context } from '@deepseek-ai/cordis'
import LocalSubprocess from '@deepseek-ai/dsh-subprocess-local'
import { BlenderError, BlenderErrorCode } from '@deepblend/dsh-blender-contracts'
import LocalBlenderRuntime, {
  ProviderConfig,
  resolveBridgeSocketPath,
  unixSocketPathMaxBytes,
} from '@deepblend/dsh-blender-provider-local'

const ROOT = resolve(import.meta.dirname, '..', '..', '..')
const BRIDGE_PY = join(ROOT, 'packages', 'deepblend', 'provider-local', 'python', 'deepblend_bridge.py')
const BOOTSTRAP_PY = join(ROOT, 'packages', 'deepblend', 'provider-local', 'python', 'bootstrap.py')

function findPython() {
  const candidates = [process.env.DEEPBLEND_PYTHON, 'python3', 'python'].filter(Boolean)
  for (const command of candidates) {
    const probe = spawnSync(command, ['-c', 'import sys; assert sys.version_info.major == 3'], { stdio: 'ignore' })
    if (probe.status === 0) return command
  }
  return null
}

const PYTHON = findPython()
assert.ok(PYTHON !== null, 'Python 3 is required for bridge socket contract tests')

function loadBridgePython(script, payload, env = process.env) {
  const prelude = `
import importlib.util, json, os, sys, types
sys.modules.setdefault("bpy", types.SimpleNamespace(
    app=types.SimpleNamespace(background=True, timers=types.SimpleNamespace(is_registered=lambda fn: False, register=lambda *a, **k: None, unregister=lambda fn: None)),
    types=types.SimpleNamespace(AddonPreferences=object, Panel=object),
    props=types.SimpleNamespace(StringProperty=lambda **k: None),
    utils=types.SimpleNamespace(register_class=lambda c: None, unregister_class=lambda c: None),
    data=types.SimpleNamespace(filepath=""),
    context=None,
))
spec = importlib.util.spec_from_file_location("deepblend_bridge", ${JSON.stringify(BRIDGE_PY)})
bridge = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bridge)
data = json.loads(sys.stdin.read())
`
  const result = spawnSync(PYTHON, ['-c', prelude + script], {
    input: JSON.stringify(payload),
    encoding: 'utf8',
    timeout: 15_000,
    env,
  })
  assert.equal(result.status, 0, `python helper failed:\nSTDOUT:\n${result.stdout}\nSTDERR:\n${result.stderr}`)
  return JSON.parse(result.stdout.trim().split('\n').pop())
}

function padPathToBytes(prefix, suffix, targetBytes) {
  const fixed = Buffer.byteLength(join(prefix, suffix), 'utf8')
  const need = targetBytes - fixed
  assert.ok(need >= 1, `cannot pad ${prefix} + ${suffix} to ${targetBytes} bytes (fixed=${fixed})`)
  return join(prefix, 'p'.repeat(need - 1), suffix)
}

function startFakeBridgeSubprocess(socketPath, { runtimeDir, workspace = '', env = process.env } = {}) {
  const code = `
import importlib.util, json, os, signal, sys, threading, types
sys.modules["bpy"] = types.SimpleNamespace(
    app=types.SimpleNamespace(background=True, timers=types.SimpleNamespace(is_registered=lambda fn: False, register=lambda *a, **k: None, unregister=lambda fn: None)),
    types=types.SimpleNamespace(AddonPreferences=object, Panel=object),
    props=types.SimpleNamespace(StringProperty=lambda **k: None),
    utils=types.SimpleNamespace(register_class=lambda c: None, unregister_class=lambda c: None),
    data=types.SimpleNamespace(filepath=""),
    context=None,
)
sys.modules["bootstrap"] = types.SimpleNamespace(
    _session_dispatch=lambda req, opts: {"protocolVersion": "deepblend.blender/v1", "jobId": req.get("jobId"), "action": req.get("action"), "status": "success", "result": {"ok": True}},
    build_envelope=lambda *a: {"status": "error"},
    error_text=lambda exc: str(exc),
)
spec = importlib.util.spec_from_file_location("deepblend_bridge", sys.argv[1])
bridge = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bridge)
opts = {"workspace": sys.argv[3]}
if sys.argv[4]:
    opts["runtime_dir"] = sys.argv[4]
b = bridge._Bridge(sys.argv[2], opts)
try:
    b.start()
except Exception as exc:
    print(json.dumps({"kind": "error", "message": str(exc)}), flush=True)
    sys.exit(2)
stop = threading.Event()
def _stop(_signum, _frame):
    stop.set()
signal.signal(signal.SIGTERM, _stop)
print(json.dumps(b._ready_payload()), flush=True)
try:
    while not stop.is_set() and b.thread.is_alive():
        b._dispatch_pending(timeout=0.05)
finally:
    b.stop()
`
  const child = spawn(PYTHON, ['-c', code, BRIDGE_PY, socketPath, workspace, runtimeDir ?? ''], {
    stdio: ['ignore', 'pipe', 'pipe'],
    env,
  })
  let stdout = ''
  let stderr = ''
  child.stdout.on('data', chunk => { stdout += chunk.toString('utf8') })
  child.stderr.on('data', chunk => { stderr += chunk.toString('utf8') })
  const exitPromise = new Promise(resolveExit => child.once('exit', (code, signal) => resolveExit({ code, signal })))
  return { child, stdout: () => stdout, stderr: () => stderr, exitPromise }
}

async function waitForJsonLine(getText, predicate, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    for (const line of getText().split('\n')) {
      const trimmed = line.trim()
      if (!trimmed.startsWith('{')) continue
      try {
        const doc = JSON.parse(trimmed)
        if (predicate(doc)) return doc
      } catch { /* ignore */ }
    }
    if (Date.now() >= deadline) return null
    await new Promise(settle => setTimeout(settle, 40))
  }
}

async function sendBridgeRequest(socketPath, action = 'get_capabilities') {
  return new Promise((resolveReq, rejectReq) => {
    const socket = net.connect(socketPath)
    let buf = ''
    let ready = null
    const timer = setTimeout(() => { socket.destroy(); rejectReq(new Error('timeout')) }, 5000)
    socket.on('error', err => { clearTimeout(timer); rejectReq(err) })
    socket.on('connect', () => {
      socket.write(`${JSON.stringify({ protocolVersion: 'deepblend.blender/v1', jobId: 'test', action })}\n`)
    })
    socket.on('data', chunk => {
      buf += chunk.toString('utf8')
      let idx = buf.indexOf('\n')
      while (idx >= 0) {
        const line = buf.slice(0, idx).trim()
        buf = buf.slice(idx + 1)
        if (line) {
          const doc = JSON.parse(line)
          if (doc.kind === 'ready') ready = doc
          if (doc.kind === 'result') {
            clearTimeout(timer)
            socket.end()
            resolveReq({ ready, result: doc })
            return
          }
        }
        idx = buf.indexOf('\n')
      }
    })
  })
}

test('JS and Python share platform limits and keep short, exact-limit, and named-pipe paths unchanged', () => {
  const base = mkdtempSync(join('/tmp', 'dbs-'))
  try {
    const exact102 = padPathToBytes(base, 'a.sock', 102)
    const exact103 = padPathToBytes(base, 'a.sock', 103)
    const over104 = padPathToBytes(base, 'a.sock', 104)
    const exact107 = padPathToBytes(base, 'a.sock', 107)
    const over108 = padPathToBytes(base, 'a.sock', 108)
    const derived118 = padPathToBytes(base, 'derived.sock', 118)
    const pipe = '\\\\.\\pipe\\' + 'p'.repeat(140)
    const xdgDir = join(base, 'xdg')
    mkdirSync(xdgDir, { mode: 0o700 })
    chmodSync(xdgDir, 0o700)

    const cases = [
      { path: join(base, 's.sock'), platform: 'darwin' },
      { path: exact102, platform: 'darwin' },
      { path: exact103, platform: 'darwin' },
      { path: over104, platform: 'darwin' },
      { path: derived118, platform: 'darwin' },
      { path: exact103, platform: 'freebsd' },
      { path: over104, platform: 'freebsd' },
      { path: over104, platform: 'linux', env: { XDG_RUNTIME_DIR: xdgDir } },
      { path: exact107, platform: 'linux', env: { XDG_RUNTIME_DIR: xdgDir } },
      { path: over108, platform: 'linux', env: { XDG_RUNTIME_DIR: xdgDir } },
      { path: over108, platform: 'linux', env: { XDG_RUNTIME_DIR: '' } },
      { path: pipe, platform: 'win32', env: { USERNAME: 'Tester' } },
      { path: 'C:\\' + 'w'.repeat(120) + '\\derived.sock', platform: 'win32', env: { USERNAME: 'Tester', TEMP: 'C:\\Temp' } },
    ]

    const pyResults = loadBridgePython(`
out = []
for item in data["cases"]:
    plat = item["platform"]
    env = item.get("env", {})
    out.append({
        "maxBytes": bridge.unix_socket_path_max_bytes(plat),
        "resolved": bridge.resolve_socket_path(item["path"], platform=plat, env=env),
        "byteLength": bridge.socket_path_byte_length(item["path"]),
    })
print(json.dumps(out))
`, { cases })

    for (let i = 0; i < cases.length; i += 1) {
      const item = cases[i]
      const js = resolveBridgeSocketPath(item.path, { platform: item.platform, env: item.env ?? {} })
      const py = pyResults[i]
      assert.equal(unixSocketPathMaxBytes(item.platform), py.maxBytes, `maxBytes mismatch on ${item.platform}`)
      assert.equal(js.byteLength, py.byteLength, `byteLength mismatch for ${item.path}`)
      // Windows path join uses POSIX separator on macOS host, so compare normalized separators.
      assert.equal(js.resolvedPath.replace(/\\/g, '/'), py.resolved.replace(/\\/g, '/'), `resolved mismatch for case ${i}`)
      if (item.platform === 'win32' && item.path.startsWith('\\\\.\\pipe\\')) {
        assert.equal(js.shortened, false)
        assert.equal(js.resolvedPath, item.path)
      } else if (js.byteLength <= js.maxBytes) {
        assert.equal(js.shortened, false, `case ${i} should stay unshortened (${js.byteLength} <= ${js.maxBytes})`)
        assert.equal(js.resolvedPath, item.path)
      } else {
        assert.equal(js.shortened, true, `case ${i} should shorten (${js.byteLength} > ${js.maxBytes})`)
        assert.ok(Buffer.byteLength(js.resolvedPath, 'utf8') <= js.maxBytes)
        assert.match(js.resolvedPath, /s-[0-9a-f]{32}\.sock$/)
      }
    }

    // Linux XDG_RUNTIME_DIR is preferred when safe and short, and skipped when loose/unsafe.
    const xdgResolved = resolveBridgeSocketPath(over108, { platform: 'linux', env: { XDG_RUNTIME_DIR: xdgDir } })
    assert.equal(xdgResolved.runtimeDir, join(xdgDir, 'db'))
    chmodSync(xdgDir, 0o755)
    const unsafeXdgResolved = resolveBridgeSocketPath(over108, { platform: 'linux', env: { XDG_RUNTIME_DIR: xdgDir } })
    assert.equal(unsafeXdgResolved.runtimeDir, join('/tmp', `db-${process.getuid()}`))
    // Too-long XDG_RUNTIME_DIR falls back to /tmp/db-<uid>.
    const longXdg = join(base, 'x'.repeat(85))
    mkdirSync(longXdg, { mode: 0o700 })
    chmodSync(longXdg, 0o700)
    const longXdgResolved = resolveBridgeSocketPath(over108, { platform: 'linux', env: { XDG_RUNTIME_DIR: longXdg } })
    assert.equal(longXdgResolved.runtimeDir, join('/tmp', `db-${process.getuid()}`))
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

test('byte-length shortening handles multibyte UTF-8, emoji, canonicalization, NFC/NFD, and NUL refusal', () => {
  const base = mkdtempSync(join('/tmp', 'dbm-'))
  try {
    // 25 CJK characters = 25 UTF-16 code units, 75 UTF-8 bytes; total bytes > 103 while JS `.length` <= 103!
    const cjkSegment = '客厅茶几杯子'.repeat(5)
    const cjkPath = join(base, cjkSegment, 'derived.sock')
    assert.ok(cjkPath.length <= 103, `expected UTF-16 length <= 103, got ${cjkPath.length}`)
    assert.ok(Buffer.byteLength(cjkPath, 'utf8') > 103, `expected UTF-8 bytes > 103, got ${Buffer.byteLength(cjkPath, 'utf8')}`)

    const emojiPath = join(base, '🎨'.repeat(22), 'derived.sock')
    assert.ok(emojiPath.length <= 103, `expected emoji UTF-16 length <= 103, got ${emojiPath.length}`)
    assert.ok(Buffer.byteLength(emojiPath, 'utf8') > 103)

    // NFC vs NFD directory parity between JS and Python.
    const nfcDir = join(base, 'caf\u00e9-' + '长'.repeat(24))
    mkdirSync(nfcDir, { recursive: true })
    const nfcPath = join(nfcDir, 'derived.sock')
    const nfdPath = join(base, 'cafe\u0301-' + '长'.repeat(24), 'derived.sock')

    // Canonicalization: real symlink directory alias, /tmp vs /private/tmp (only when aliased), and /../
    const rawLong = padPathToBytes(base, 'derived.sock', 118)
    const rawParent = dirname(rawLong)
    mkdirSync(rawParent, { recursive: true })
    const aliasDir = join(base, 'alias-' + 'a'.repeat(90))
    symlinkSync(rawParent, aliasDir)
    const aliasedLong = join(aliasDir, 'derived.sock')
    const privateLong = rawLong.replace(/^\/tmp\//, '/private/tmp/')
    const dottedLong = join(rawParent, 'skip', '..', 'derived.sock')
    const relativeLong = resolve(rawLong)

    const paths = [cjkPath, emojiPath, nfcPath, nfdPath, rawLong, aliasedLong, dottedLong, relativeLong, privateLong]
    const pyOut = loadBridgePython(`
print(json.dumps([bridge.resolve_socket_path(p, platform="darwin") for p in data["paths"]]))
`, { paths })
    const jsOut = paths.map(p => resolveBridgeSocketPath(p, { platform: 'darwin' }))

    for (let i = 0; i < paths.length; i += 1) {
      assert.equal(jsOut[i].shortened, true)
      assert.equal(jsOut[i].resolvedPath, pyOut[i], `JS/Python mismatch for ${paths[i]}`)
      assert.ok(Buffer.byteLength(jsOut[i].resolvedPath, 'utf8') <= 103)
    }

    assert.equal(jsOut[4].resolvedPath, jsOut[5].resolvedPath, 'symlink directory alias must share one socket')
    assert.equal(jsOut[4].resolvedPath, jsOut[6].resolvedPath, 'dot-dot path must canonicalize to the same socket')
    if (realpathSync('/tmp') === '/private/tmp') {
      assert.equal(jsOut[4].resolvedPath, jsOut[8].resolvedPath, '/tmp and /private/tmp must share one socket on macOS')
    } else {
      assert.notEqual(jsOut[4].resolvedPath, jsOut[8].resolvedPath, 'distinct /tmp and /private/tmp must stay isolated on this OS')
    }

    // NUL byte rejected on both sides.
    assert.throws(() => resolveBridgeSocketPath('/tmp/bad\0.sock'), BlenderError)
    const pyNul = loadBridgePython(`
try:
    bridge.resolve_socket_path("/tmp/bad\\0.sock")
    print(json.dumps({"ok": False}))
except ValueError:
    print(json.dumps({"ok": True}))
`, {})
    assert.equal(pyNul.ok, true)
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

test('user, project, and session isolation produce distinct shortened sockets', () => {
  const base = mkdtempSync(join('/tmp', 'dbi-'))
  try {
    const projectA = padPathToBytes(base, 'proj-a/.deepblend/bridge.sock', 140)
    const projectB = padPathToBytes(base, 'proj-b/.deepblend/bridge.sock', 140)
    const session1 = padPathToBytes(base, 'proj-a/session-1/derived.sock', 140)
    const session2 = padPathToBytes(base, 'proj-a/session-2/derived.sock', 140)
    // Two 200-byte paths differing only in the final character before `.sock`.
    const tailA = padPathToBytes(base, 'a.sock', 200)
    const tailB = padPathToBytes(base, 'b.sock', 200)

    const user1A = resolveBridgeSocketPath(projectA, { platform: 'darwin', uid: 501 })
    const user2A = resolveBridgeSocketPath(projectA, { platform: 'darwin', uid: 502 })
    assert.notEqual(user1A.resolvedPath, user2A.resolvedPath)
    assert.notEqual(user1A.runtimeDir, user2A.runtimeDir)

    const set = new Set([
      user1A.resolvedPath,
      resolveBridgeSocketPath(projectB, { platform: 'darwin', uid: 501 }).resolvedPath,
      resolveBridgeSocketPath(session1, { platform: 'darwin', uid: 501 }).resolvedPath,
      resolveBridgeSocketPath(session2, { platform: 'darwin', uid: 501 }).resolvedPath,
      resolveBridgeSocketPath(tailA, { platform: 'darwin', uid: 501 }).resolvedPath,
      resolveBridgeSocketPath(tailB, { platform: 'darwin', uid: 501 }).resolvedPath,
    ])
    assert.equal(set.size, 6, 'all project, session, and tail-differing paths must map to distinct sockets')

    // Python agrees on uid-scoped isolation too.
    const pyCheck = loadBridgePython(`
print(json.dumps({
    "u1": bridge.resolve_socket_path(data["a"], platform="darwin", uid=501),
    "u2": bridge.resolve_socket_path(data["a"], platform="darwin", uid=502),
    "defaultShort": bridge.default_socket_for(data["shortWs"]),
    "defaultLong": bridge.default_socket_for(data["longWs"]),
}))
`, { a: projectA, shortWs: base, longWs: dirname(dirname(projectA)) })
    assert.equal(pyCheck.u1, user1A.resolvedPath)
    assert.equal(pyCheck.u2, user2A.resolvedPath)
    assert.equal(pyCheck.defaultShort, join(base, '.deepblend', 'bridge.sock'))
    assert.ok(Buffer.byteLength(pyCheck.defaultLong, 'utf8') <= unixSocketPathMaxBytes())
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

test('runtime dir security checks refuse symlinks and loose permissions in both Python and Node', async () => {
  const base = mkdtempSync(join('/tmp', 'dbp-'))
  try {
    const longSock = padPathToBytes(base, 'derived.sock', 120)
    const realTarget = join(base, 'real-dir')
    mkdirSync(realTarget, { mode: 0o700 })
    const symlinkDir = join(base, 'sym-rt')
    symlinkSync(realTarget, symlinkDir)

    const looseDir = join(base, 'loose-rt')
    mkdirSync(looseDir, { mode: 0o755 })
    chmodSync(looseDir, 0o755)

    for (const [label, dir] of [['symlink', symlinkDir], ['loose 0755', looseDir]]) {
      const result = loadBridgePython(`
try:
    b = bridge._Bridge(data["sock"], {"runtime_dir": data["dir"]})
    b.start()
    b.stop()
    print(json.dumps({"refused": False}))
except RuntimeError as exc:
    print(json.dumps({"refused": True, "message": str(exc)}))
`, { sock: longSock, dir })
      assert.equal(result.refused, true, `Python must refuse ${label} runtime dir`)
      assert.match(result.message, /unsafe DeepBlend runtime socket directory/i)
    }

    // Valid runtime dir gets 0700 and bound socket gets 0600; symlink at socket path is refused.
    const safeDir = join(base, 'rt')
    const socketPath = resolveBridgeSocketPath(longSock, { runtimeDir: safeDir }).resolvedPath
    const bridgeProc = startFakeBridgeSubprocess(longSock, { runtimeDir: safeDir })
    try {
      const ready = await waitForJsonLine(bridgeProc.stdout, doc => doc.kind === 'ready')
      assert.ok(ready !== null, `bridge failed to start: ${bridgeProc.stdout()} ${bridgeProc.stderr()}`)
      assert.equal(ready.socket, socketPath)
      assert.equal(ready.requestedSocket, longSock)
      assert.equal(statSync(safeDir).mode & 0o777, 0o700)
      assert.equal(statSync(socketPath).mode & 0o777, 0o600)
      assert.deepEqual(readdirSync(safeDir).filter(name => name.endsWith('.lock')), [])
    } finally {
      bridgeProc.child.kill('SIGTERM')
      await bridgeProc.exitPromise
    }
    assert.equal(existsSync(socketPath), false, 'SIGTERM must unlink the runtime socket')

    // Symlink at socket path inside runtime dir must be refused without touching target.
    const targetFile = join(base, 'keep-me')
    writeFileSync(targetFile, 'important')
    symlinkSync(targetFile, socketPath)
    const symResult = loadBridgePython(`
try:
    b = bridge._Bridge(data["sock"], {"runtime_dir": data["dir"]})
    b.start()
    print(json.dumps({"refused": False}))
except RuntimeError as exc:
    print(json.dumps({"refused": True, "message": str(exc)}))
`, { sock: longSock, dir: safeDir })
    assert.equal(symResult.refused, true)
    assert.match(symResult.message, /symlink/i)
    assert.equal(existsSync(targetFile), true)
    rmSync(socketPath, { force: true })

    // Node attachSession refuses unsafe default runtime dir when mocked via direct lstat check:
    // verify non-existent runtime socket returns coded error with both requested and runtime paths.
    const ctx = new Context()
    ctx.plugin(LocalSubprocess)
    const runtime = new LocalBlenderRuntime(ctx, ProviderConfig({ workspaceRoot: base }))
    try {
      const missing = await runtime.attachSession(longSock).then(() => null, err => err)
      assert.ok(missing instanceof BlenderError)
      assert.equal(missing.code, BlenderErrorCode.RUNTIME_UNAVAILABLE)
      assert.ok(missing.message.includes(longSock))
      assert.ok(missing.message.includes(missing.detail.runtimeSocketPath))
      assert.equal(missing.detail.requestedByteLength, Buffer.byteLength(longSock, 'utf8'))
    } finally {
      await ctx.fiber.dispose()
    }
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

test('concurrent starts on one long path allow exactly one bridge and keep winner alive across failed stop', async () => {
  const base = mkdtempSync(join('/tmp', 'dbc-'))
  const safeDir = join(base, 'rt')
  try {
    const longSock = padPathToBytes(base, 'race/derived.sock', 124)
    const expectedPath = resolveBridgeSocketPath(longSock, { runtimeDir: safeDir }).resolvedPath

    const procs = [
      startFakeBridgeSubprocess(longSock, { runtimeDir: safeDir }),
      startFakeBridgeSubprocess(longSock, { runtimeDir: safeDir }),
      startFakeBridgeSubprocess(longSock, { runtimeDir: safeDir }),
    ]
    let winner = null
    try {
      const outcomes = await Promise.all(procs.map(async proc => {
        const doc = await waitForJsonLine(proc.stdout, d => d.kind === 'ready' || d.kind === 'error')
        return { proc, doc }
      }))
      const winners = outcomes.filter(item => item.doc?.kind === 'ready')
      const losers = outcomes.filter(item => item.doc?.kind === 'error')
      assert.equal(winners.length, 1, `expected 1 winner, got ${JSON.stringify(outcomes.map(o => o.doc))}`)
      assert.equal(losers.length, 2, `expected 2 refusals, got ${JSON.stringify(outcomes.map(o => o.doc))}`)
      for (const loser of losers) {
        assert.match(loser.doc.message, /already serving/)
        assert.match(loser.doc.message, /DEEPBLEND_BRIDGE_SOCKET/)
        const exit = await loser.proc.exitPromise
        assert.equal(exit.code, 2)
      }
      winner = winners[0].proc

      // Failed start followed by stop() must NOT unlink the live winner's socket!
      const failedStop = loadBridgePython(`
b = bridge._Bridge(data["sock"], {"runtime_dir": data["dir"]})
try:
    b.start()
    refused = False
except RuntimeError:
    refused = True
b.stop()
print(json.dumps({"refused": refused, "stillExists": os.path.exists(b.socket_path)}))
`, { sock: longSock, dir: safeDir })
      assert.equal(failedStop.refused, true)
      assert.equal(failedStop.stillExists, true, 'stop() on a failed _Bridge must not unlink the live bridge socket')

      // Winner still answers requests and no lock files remain.
      const answer = await sendBridgeRequest(expectedPath)
      assert.equal(answer.result.status, 'success')
      assert.equal(answer.ready.requestedSocket, longSock)
      assert.deepEqual(readdirSync(safeDir).filter(name => name.endsWith('.lock')), [])
    } finally {
      for (const proc of procs) proc.child.kill('SIGTERM')
      await Promise.all(procs.map(proc => proc.exitPromise))
    }
    assert.equal(existsSync(expectedPath), false, 'winner must remove its socket on exit')

    // Stale regular file is replaced cleanly and stop() respects replaced inode ownership.
    mkdirSync(safeDir, { recursive: true, mode: 0o700 })
    writeFileSync(expectedPath, 'stale')
    const afterStale = startFakeBridgeSubprocess(longSock, { runtimeDir: safeDir })
    try {
      const ready = await waitForJsonLine(afterStale.stdout, doc => doc.kind === 'ready')
      assert.ok(ready !== null)
      const answer = await sendBridgeRequest(expectedPath)
      assert.equal(answer.result.status, 'success')
    } finally {
      afterStale.child.kill('SIGTERM')
      await afterStale.exitPromise
    }
    assert.equal(existsSync(expectedPath), false)

    // Inode-mismatch protection: replacing the socket file must prevent stop() from deleting replacement.
    const inodeGuard = loadBridgePython(`
b = bridge._Bridge(data["sock"], {"runtime_dir": data["dir"]})
b.start()
os.unlink(b.socket_path)
with open(b.socket_path, "w") as handle:
    handle.write("replacement")
b.stop()
exists_after = os.path.exists(b.socket_path)
os.unlink(b.socket_path)
print(json.dumps({"existsAfter": exists_after}))
`, { sock: longSock, dir: safeDir })
    assert.equal(inodeGuard.existsAfter, true)
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

test('attachSession and _keptSession discovery connect, reconnect, and isolate long paths', async () => {
  const base = mkdtempSync(join('/tmp', 'dba-'))
  const deepWs = padPathToBytes(base, 'workspace', 120)
  const conventional = join(deepWs, '.deepblend', 'bridge.sock')
  const longResolved = resolveBridgeSocketPath(conventional)
  const proc = startFakeBridgeSubprocess(conventional, { workspace: deepWs })
  const ctx = new Context()
  ctx.plugin(LocalSubprocess)
  const runtime = new LocalBlenderRuntime(ctx, ProviderConfig({
    workspaceRoot: deepWs,
    bootstrapPath: BOOTSTRAP_PY,
    sessionActions: ['get_capabilities'],
  }))
  try {
    const ready = await waitForJsonLine(proc.stdout, doc => doc.kind === 'ready')
    assert.ok(ready !== null, `bridge failed: ${proc.stdout()} ${proc.stderr()}`)
    assert.equal(ready.socket, longResolved.resolvedPath)

    // Auto-discovery finds the deep workspace bridge.
    const first = await runtime.runBootstrap({ action: 'get_capabilities' })
    assert.equal(first.envelope.status, 'success')
    assert.equal(runtime._sessionOrigin, 'discovered')
    const pid = runtime._session.pid
    await runtime.closeSession()

    // Reconnect via explicit long sessionSocket hits the exact same bridge PID.
    const reattached = await runtime.attachSession(conventional)
    assert.equal(reattached.pid, pid)
    const second = await reattached.run({ action: 'get_capabilities' })
    assert.equal(second.status, 'success')
    await reattached.close()

    // Wrong workspace is refused cleanly with both requested and runtime socket details.
    const wrongCtx = new Context()
    wrongCtx.plugin(LocalSubprocess)
    const wrongRuntime = new LocalBlenderRuntime(wrongCtx, ProviderConfig({
      workspaceRoot: join(base, 'other-workspace'),
      bootstrapPath: BOOTSTRAP_PY,
      sessionActions: ['get_capabilities'],
      sessionSocket: conventional,
    }))
    try {
      const refusal = await wrongRuntime.runBootstrap({ action: 'get_capabilities' }).then(() => null, err => err)
      assert.ok(refusal instanceof BlenderError)
      assert.equal(refusal.code, BlenderErrorCode.RUNTIME_UNAVAILABLE)
      assert.equal(refusal.detail.runtimeSocketPath, longResolved.resolvedPath)
      assert.equal(refusal.detail.socketPath, conventional)
    } finally {
      await wrongCtx.fiber.dispose()
    }
  } finally {
    await ctx.fiber.dispose()
    proc.child.kill('SIGTERM')
    await proc.exitPromise
    rmSync(base, { recursive: true, force: true })
  }
  assert.equal(existsSync(longResolved.resolvedPath), false)
})

test('deepblend_bridge.py stays self-contained when copied alone to a separate directory', () => {
  const base = mkdtempSync(join('/tmp', 'dbalone-'))
  try {
    const alonePy = join(base, 'deepblend_bridge.py')
    copyFileSync(BRIDGE_PY, alonePy)
    const longSock = padPathToBytes(base, 'alone/derived.sock', 122)
    const result = spawnSync(PYTHON, ['-c', `
import importlib.util, json, sys, types
sys.modules["bpy"] = types.SimpleNamespace(
    app=types.SimpleNamespace(background=True, timers=types.SimpleNamespace(is_registered=lambda fn: False, register=lambda *a, **k: None, unregister=lambda fn: None)),
    types=types.SimpleNamespace(AddonPreferences=object, Panel=object),
    props=types.SimpleNamespace(StringProperty=lambda **k: None),
    utils=types.SimpleNamespace(register_class=lambda c: None, unregister_class=lambda c: None),
    data=types.SimpleNamespace(filepath=""),
    context=None,
)
spec = importlib.util.spec_from_file_location("deepblend_bridge", sys.argv[1])
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)
resolved = mod.resolve_socket_path(sys.argv[2])
print(json.dumps({"resolved": resolved, "bytes": mod.socket_path_byte_length(resolved), "limit": mod.unix_socket_path_max_bytes()}))
`, alonePy, longSock], { encoding: 'utf8', timeout: 10_000 })
    assert.equal(result.status, 0, result.stderr)
    const parsed = JSON.parse(result.stdout.trim())
    assert.ok(parsed.bytes <= parsed.limit)
    assert.equal(parsed.resolved, resolveBridgeSocketPath(longSock).resolvedPath)
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})
