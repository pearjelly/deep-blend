#!/usr/bin/env node
/**
 * Independent real-Blender regression suite for AF_UNIX runtime socket paths.
 *
 * Covers:
 *   - short path (unchanged in-place binding)
 *   - exact boundary lengths (limit - 1, limit, limit + 1 bytes)
 *   - 118-byte derived.sock and >180-byte deep path
 *   - multibyte UTF-8 (Chinese + emoji) where char count <= limit and byte length > limit
 *   - deep workspace auto-discovery (`_sessionOrigin === 'discovered'`)
 *   - disconnect & reconnect against the same live Blender PID
 *   - project/session isolation & cross-workspace refusal on long paths differing only at tail
 *   - concurrent startup race on one long path (1 winner, 1 clean refusal, no leftover locks)
 *   - runtime dir 0700 / socket 0600 permissions & SIGTERM exit cleanup
 *   - standalone copied deepblend_bridge.py add-on check (no missing local helper imports)
 *
 * Run: `DEEPBLEND_BLENDER_PATH=/path/to/Blender node deepblend/tests/blender-integration/bridge-socket-path.e2e.mjs`
 */

import { Context } from '@deepseek-ai/cordis'
import LocalSubprocess from '@deepseek-ai/dsh-subprocess-local'
import { execFileSync, spawn } from 'node:child_process'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
} from 'node:fs'
import { dirname, join, resolve } from 'node:path'

const ROOT = resolve(import.meta.dirname, '..', '..', '..')
const BRIDGE_PY = join(ROOT, 'packages', 'deepblend', 'provider-local', 'python', 'deepblend_bridge.py')
const BOOTSTRAP_PY = join(ROOT, 'packages', 'deepblend', 'provider-local', 'python', 'bootstrap.py')
const BLENDER = process.env.DEEPBLEND_BLENDER_PATH
  ?? join(ROOT, '.tools', 'Blender.app', 'Contents', 'MacOS', 'Blender')

if (!existsSync(BLENDER)) {
  console.error(`Blender not found at ${BLENDER}. Set DEEPBLEND_BLENDER_PATH.`)
  process.exit(2)
}

const {
  default: Provider,
  ProviderConfig,
  resolveBridgeSocketPath,
  unixSocketPathMaxBytes,
} = await import('@deepblend/dsh-blender-provider-local')

const MAX_BYTES = unixSocketPathMaxBytes()

let passed = 0
let failed = 0
function check(label, condition, detail) {
  if (condition) {
    passed += 1
    console.log(`[PASS] ${label}`)
  } else {
    failed += 1
    console.log(`[FAIL] ${label} — ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`)
  }
}

function alive(pid) {
  try {
    return execFileSync('ps', ['-o', 'pid=', '-p', String(pid)], { encoding: 'utf8' }).trim().length > 0
  } catch {
    return false
  }
}

function padSocketPath(root, leaf, targetBytes) {
  const fixed = Buffer.byteLength(join(root, leaf), 'utf8')
  const need = targetBytes - fixed
  if (need < 1) throw new Error(`Cannot pad ${join(root, leaf)} (${fixed} B) to ${targetBytes} B`)
  const dir = join(root, 'x'.repeat(need - 1))
  mkdirSync(dir, { recursive: true })
  return join(dir, leaf)
}

function spawnBridge({ socketPath = null, workspace = null, bridgeFile = BRIDGE_PY } = {}) {
  const args = ['--background', '--factory-startup', '--python', bridgeFile, '--']
  if (socketPath !== null) args.push('--socket', socketPath)
  if (workspace !== null) args.push('--workspace', workspace)
  const child = spawn(BLENDER, args, { stdio: ['ignore', 'pipe', 'pipe'] })
  let stdout = ''
  let stderr = ''
  child.stdout.on('data', chunk => { stdout += chunk.toString('utf8') })
  child.stderr.on('data', chunk => { stderr += chunk.toString('utf8') })
  const exited = new Promise(resolveExit => child.once('exit', (code, signal) => resolveExit({ code, signal })))
  return { child, stdout: () => stdout, stderr: () => stderr, exited }
}

async function waitForDocument(proc, predicate, timeoutMs = 45_000) {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    for (const line of proc.stdout().split('\n')) {
      const trimmed = line.trim()
      if (!trimmed.startsWith('{')) continue
      try {
        const doc = JSON.parse(trimmed)
        if (predicate(doc)) return doc
      } catch { /* Blender stdout chatter */ }
    }
    if (Date.now() >= deadline) return null
    await new Promise(settle => setTimeout(settle, 150))
  }
}

async function stopBridge(proc) {
  if (proc.child.exitCode === null && proc.child.signalCode === null) {
    proc.child.kill('SIGTERM')
  }
  await proc.exited
}

async function makeRuntime(workspaceRoot, extra = {}) {
  const ctx = new Context()
  ctx.plugin(LocalSubprocess)
  ctx.plugin(Provider, ProviderConfig({
    blenderPath: BLENDER,
    bootstrapPath: BOOTSTRAP_PY,
    workspaceRoot,
    sessionActions: ['get_capabilities'],
    ...extra,
  }))
  await new Promise(settle => setTimeout(settle, 200))
  return { ctx, runtime: ctx.get('blenderRuntime') }
}

async function verifyRoundTripAndReconnect({ label, socketPath, workspace, expectShortened }) {
  const info = resolveBridgeSocketPath(socketPath)
  check(`${label}: shortening decision matches byte length (${info.byteLength}/${MAX_BYTES} B)`,
    info.shortened === expectShortened && Buffer.byteLength(info.resolvedPath, 'utf8') <= MAX_BYTES,
    { charLen: socketPath.length, byteLen: info.byteLength, maxBytes: MAX_BYTES, shortened: info.shortened, resolvedBytes: Buffer.byteLength(info.resolvedPath, 'utf8') })

  const proc = spawnBridge({ socketPath, workspace })
  const { ctx, runtime } = await makeRuntime(workspace, { sessionSocket: socketPath })
  try {
    const ready = await waitForDocument(proc, doc => doc.kind === 'ready' || doc.kind === 'error')
    check(`${label}: real Blender bridge starts ready`, ready?.kind === 'ready', ready ?? proc.stdout().slice(-240))
    if (ready?.kind !== 'ready') return
    check(`${label}: handshake reports actual socket and requestedSocket when shortened`,
      ready.socket === info.resolvedPath &&
      (expectShortened ? ready.requestedSocket === socketPath : !('requestedSocket' in ready)),
      ready)
    if (expectShortened && process.platform !== 'win32') {
      check(`${label}: runtime dir is 0700 and socket inode is 0600`,
        (statSync(info.runtimeDir).mode & 0o777) === 0o700 &&
        (statSync(info.resolvedPath).mode & 0o777) === 0o600,
        { dirMode: statSync(info.runtimeDir).mode & 0o777, sockMode: statSync(info.resolvedPath).mode & 0o777 })
    }

    const first = await runtime.runBootstrap({ action: 'get_capabilities' })
    const pid = runtime._session?.pid
    check(`${label}: first request succeeds on real Blender`,
      first.envelope.status === 'success' && pid === ready.pid && runtime._sessionOrigin === 'configured',
      { status: first.envelope.status, pid, readyPid: ready.pid, origin: runtime._sessionOrigin })

    await runtime.closeSession()
    await new Promise(settle => setTimeout(settle, 200))
    check(`${label}: closing client leaves real Blender alive`, alive(ready.pid), { pid: ready.pid })

    const second = await runtime.runBootstrap({ action: 'get_capabilities' })
    check(`${label}: reconnect reaches the exact same Blender PID`,
      second.envelope.status === 'success' && runtime._session?.pid === ready.pid,
      { status: second.envelope.status, pid: runtime._session?.pid, readyPid: ready.pid })
    await runtime.closeSession()
  } finally {
    await ctx.fiber.dispose()
    await stopBridge(proc)
  }
  check(`${label}: SIGTERM cleans up bound socket file`,
    !existsSync(info.resolvedPath),
    { resolvedPath: info.resolvedPath })
}

const root = mkdtempSync(join('/private/tmp', 'db-e2e-'))
try {
  // 1. Short path (unchanged)
  const shortWs = join(root, 'short')
  mkdirSync(shortWs, { recursive: true })
  await verifyRoundTripAndReconnect({
    label: 'short path',
    socketPath: join(shortWs, 'derived.sock'),
    workspace: shortWs,
    expectShortened: false,
  })

  // 2. Exact byte-length boundaries: MAX_BYTES - 1, MAX_BYTES, MAX_BYTES + 1
  for (const [tag, targetBytes, expectShortened] of [
    ['boundary limit-1', MAX_BYTES - 1, false],
    ['boundary limit', MAX_BYTES, false],
    ['boundary limit+1', MAX_BYTES + 1, true],
  ]) {
    const sock = padSocketPath(root, 'derived.sock', targetBytes)
    await verifyRoundTripAndReconnect({
      label: `${tag} (${targetBytes} B)`,
      socketPath: sock,
      workspace: dirname(sock),
      expectShortened,
    })
  }

  // 3. Exact 118-byte derived.sock reproduction + very deep 185-byte path
  const derived118 = padSocketPath(root, 'derived.sock', 118)
  await verifyRoundTripAndReconnect({
    label: 'repro 118-byte derived.sock',
    socketPath: derived118,
    workspace: dirname(derived118),
    expectShortened: true,
  })
  const deep185 = padSocketPath(root, 'derived.sock', 185)
  await verifyRoundTripAndReconnect({
    label: 'deep 185-byte derived.sock',
    socketPath: deep185,
    workspace: dirname(deep185),
    expectShortened: true,
  })

  // 4. Multibyte CJK + emoji paths where char length <= MAX_BYTES but UTF-8 byte length > MAX_BYTES
  const cjkDir = join(root, '客厅茶几杯子'.repeat(5))
  mkdirSync(cjkDir, { recursive: true })
  const cjkSock = join(cjkDir, 'derived.sock')
  check('multibyte CJK fixture has charLen <= limit and byteLen > limit',
    cjkSock.length <= MAX_BYTES && Buffer.byteLength(cjkSock, 'utf8') > MAX_BYTES,
    { charLen: cjkSock.length, byteLen: Buffer.byteLength(cjkSock, 'utf8'), maxBytes: MAX_BYTES })
  await verifyRoundTripAndReconnect({
    label: 'multibyte CJK path',
    socketPath: cjkSock,
    workspace: cjkDir,
    expectShortened: true,
  })

  const emojiDir = join(root, '🎨'.repeat(24))
  mkdirSync(emojiDir, { recursive: true })
  const emojiSock = join(emojiDir, 'derived.sock')
  check('multibyte emoji fixture has charLen <= limit and byteLen > limit',
    emojiSock.length <= MAX_BYTES && Buffer.byteLength(emojiSock, 'utf8') > MAX_BYTES,
    { charLen: emojiSock.length, byteLen: Buffer.byteLength(emojiSock, 'utf8'), maxBytes: MAX_BYTES })
  await verifyRoundTripAndReconnect({
    label: 'multibyte emoji path',
    socketPath: emojiSock,
    workspace: emojiDir,
    expectShortened: true,
  })

  // 5. Deep workspace auto-discovery (`--workspace <deepDir>` with no `--socket`)
  const discoverBase = padSocketPath(root, '.deepblend/bridge.sock', 132)
  const discoverWs = dirname(dirname(discoverBase))
  mkdirSync(join(discoverWs, '.deepblend'), { recursive: true })
  const discoverInfo = resolveBridgeSocketPath(discoverBase)
  const discoverProc = spawnBridge({ workspace: discoverWs })
  const { ctx: discCtx, runtime: discRuntime } = await makeRuntime(discoverWs)
  try {
    const ready = await waitForDocument(discoverProc, doc => doc.kind === 'ready' || doc.kind === 'error')
    check('deep workspace discovery: bridge starts on shortened path',
      ready?.kind === 'ready' && ready.socket === discoverInfo.resolvedPath && ready.requestedSocket === discoverBase,
      ready ?? discoverProc.stdout().slice(-240))
    const run = await discRuntime.runBootstrap({ action: 'get_capabilities' })
    check('deep workspace discovery: runtime discovers bridge automatically',
      run.envelope.status === 'success' && discRuntime._sessionOrigin === 'discovered' && discRuntime._session?.pid === ready.pid,
      { status: run.envelope.status, origin: discRuntime._sessionOrigin, servedBy: discRuntime._session?.pid, bridgePid: ready?.pid })
    await discRuntime.closeSession()
  } finally {
    await discCtx.fiber.dispose()
    await stopBridge(discoverProc)
  }
  check('deep workspace discovery: SIGTERM cleans up runtime socket', !existsSync(discoverInfo.resolvedPath))

  // 6. Tail-differing long paths isolate two live Blender bridges & cross-workspace attach is refused
  const isoA = padSocketPath(root, 'a.sock', 170)
  const isoB = padSocketPath(root, 'b.sock', 170)
  const wsA = join(root, 'ws-a')
  const wsB = join(root, 'ws-b')
  mkdirSync(wsA, { recursive: true })
  mkdirSync(wsB, { recursive: true })
  const procA = spawnBridge({ socketPath: isoA, workspace: wsA })
  const procB = spawnBridge({ socketPath: isoB, workspace: wsB })
  const { ctx: ctxA, runtime: rtA } = await makeRuntime(wsA, { sessionSocket: isoA })
  const { ctx: ctxB, runtime: rtB } = await makeRuntime(wsB, { sessionSocket: isoB })
  const { ctx: ctxCross, runtime: rtCross } = await makeRuntime(wsB, { sessionSocket: isoA })
  try {
    const [readyA, readyB] = await Promise.all([
      waitForDocument(procA, doc => doc.kind === 'ready' || doc.kind === 'error'),
      waitForDocument(procB, doc => doc.kind === 'ready' || doc.kind === 'error'),
    ])
    check('isolation: both tail-differing bridges start concurrently with distinct sockets and pids',
      readyA?.kind === 'ready' && readyB?.kind === 'ready' && readyA.socket !== readyB.socket && readyA.pid !== readyB.pid,
      { readyA, readyB })
    const [resA, resB] = await Promise.all([
      rtA.runBootstrap({ action: 'get_capabilities' }),
      rtB.runBootstrap({ action: 'get_capabilities' }),
    ])
    check('isolation: each runtime reaches its own Blender PID',
      resA.envelope.status === 'success' && resB.envelope.status === 'success' &&
      rtA._session?.pid === readyA.pid && rtB._session?.pid === readyB.pid,
      { pidA: rtA._session?.pid, readyPidA: readyA?.pid, pidB: rtB._session?.pid, readyPidB: readyB?.pid })
    // The bridge serves one attached connection at a time; release rtA/rtB before testing cross-workspace refusal.
    await rtA.closeSession()
    await rtB.closeSession()
    const crossErr = await rtCross.runBootstrap({ action: 'get_capabilities' }).then(() => null, err => err)
    check('isolation: cross-workspace attach is refused on shortened socket',
      crossErr?.code === 'BLENDER_RUNTIME_UNAVAILABLE' &&
      crossErr.detail?.socketPath === isoA &&
      crossErr.detail?.runtimeSocketPath === readyA?.socket,
      { code: crossErr?.code, detail: crossErr?.detail })
  } finally {
    await ctxCross.fiber.dispose()
    await ctxA.fiber.dispose()
    await ctxB.fiber.dispose()
    await Promise.all([stopBridge(procA), stopBridge(procB)])
  }

  // 7. Concurrent race on the exact same 128-byte socket path
  const raceSock = padSocketPath(root, 'race.sock', 128)
  const raceInfo = resolveBridgeSocketPath(raceSock)
  const racer1 = spawnBridge({ socketPath: raceSock })
  const racer2 = spawnBridge({ socketPath: raceSock })
  try {
    const [doc1, doc2] = await Promise.all([
      waitForDocument(racer1, doc => doc.kind === 'ready' || doc.kind === 'error'),
      waitForDocument(racer2, doc => doc.kind === 'ready' || doc.kind === 'error'),
    ])
    const docs = [doc1, doc2]
    const winners = docs.filter(d => d?.kind === 'ready')
    const losers = docs.filter(d => d?.kind === 'error')
    check('concurrency: exactly one real Blender wins and one refuses cleanly',
      winners.length === 1 && losers.length === 1 && /already serving/.test(losers[0].message),
      { doc1, doc2 })
    check('concurrency: no leftover .lock files in runtime dir',
      readdirSync(raceInfo.runtimeDir).filter(name => name.endsWith('.lock')).length === 0)
    const { ctx: rCtx, runtime: rRt } = await makeRuntime(root, { sessionSocket: raceSock })
    try {
      const winnerRun = await rRt.runBootstrap({ action: 'get_capabilities' })
      check('concurrency: winner continues serving after rival exits',
        winnerRun.envelope.status === 'success' && rRt._session?.pid === winners[0]?.pid,
        { status: winnerRun.envelope.status, servedBy: rRt._session?.pid, winnerPid: winners[0]?.pid })
    } finally {
      await rCtx.fiber.dispose()
    }
  } finally {
    await Promise.all([stopBridge(racer1), stopBridge(racer2)])
  }
  check('concurrency: winner socket cleaned up on SIGTERM', !existsSync(raceInfo.resolvedPath))

  // 8. Standalone copied deepblend_bridge.py (add-on copy case) still resolves cleanly
  const aloneDir = join(root, 'alone-addon')
  mkdirSync(aloneDir, { recursive: true })
  const aloneBridge = join(aloneDir, 'deepblend_bridge.py')
  copyFileSync(BRIDGE_PY, aloneBridge)
  const aloneSock = padSocketPath(root, 'alone.sock', 120)
  const aloneProc = spawnBridge({ socketPath: aloneSock, bridgeFile: aloneBridge })
  try {
    const aloneDoc = await waitForDocument(aloneProc, doc => doc.kind === 'ready' || doc.kind === 'error')
    check('standalone add-on copy reports missing bootstrap.py instead of ImportError',
      aloneDoc?.kind === 'error' && /bootstrap\.py was not found/.test(aloneDoc.message) && /DEEPBLEND_BOOTSTRAP_DIR/.test(aloneDoc.message),
      aloneDoc ?? aloneProc.stderr().slice(-200))
  } finally {
    await stopBridge(aloneProc)
  }
} finally {
  rmSync(root, { recursive: true, force: true })
}

console.log(`\nBridge socket path (real Blender): ${passed}/${passed + failed} check(s) passed`)
process.exit(failed === 0 ? 0 : 1)
