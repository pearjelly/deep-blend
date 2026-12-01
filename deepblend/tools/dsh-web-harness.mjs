/**
 * Boot a real `dsh web` for a test, in its own DSH home.
 *
 * Why an isolated home rather than the developer's:
 *
 *  - a test that creates projects must not leave them in the store a human is
 *    working in (`milestone-status.md` §12.9 drew that line for the probe's own
 *    residue, and it applies to test residue too);
 *  - the running GUI the user is looking at must keep running, and it holds the
 *    code it was started with;
 *  - the client half of the UI can only be tested in a process that was started
 *    *after* `package.json` declared `dsh.client` (see
 *    `docs/probe-m4-client-loop.log` §3.1).
 *
 * Ordinary UI tests use a fresh baseline profile plus this checkout's plugin.
 * Live model tests explicitly opt into the user's settings and credential links.
 *
 * Owner: DeepBlend Studio — M4
 * Plane: test tooling.
 */

import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import * as profileBoot from '@deepseek-ai/dsh-app-boot'
import { cpSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { buildStoreOverride } from './operator-layer.mjs'
import { localPackages } from './workspace-layout.mjs'
import { registerWebOwnerSession, forgetWebOwnerSession, fetchFromWebServer } from './web-owner-session.mjs'
export { authenticateWebPage, fetchFromWebServer } from './web-owner-session.mjs'

const { initProfile } = profileBoot
let { PROFILE_TEMPLATES } = profileBoot
if (!PROFILE_TEMPLATES) {
  const requireFromBoot = createRequire(import.meta.resolve('@deepseek-ai/dsh-app-boot'))
  const officialBundles = await import(pathToFileURL(requireFromBoot.resolve('@deepseek-ai/dsh-official-bundles')))
  PROFILE_TEMPLATES = officialBundles.PROFILE_TEMPLATES
}

/** Repository root, for locating the shipped bundle patch. */
export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')

/** The npm scope this repository's own packages live under. */
const LOCAL_SCOPE = '@deepblend'

/** The real home, which is where profiles, credentials and presets live. */
export const REAL_HOME = process.env.DEEPBLEND_DSH_HOME ?? join(homedir(), '.dsh')

/**
 * How long `stop()` waits for `dsh web` to finish its own shutdown before escalating to SIGKILL.
 *
 * MEASURED: 717 ms on this machine (round 29). Fifteen seconds is twenty times that, because the cost
 * of waiting is a slower teardown and the cost of not waiting is a killed process, no coverage report,
 * and — before this constant existed — a whole plane of the product reading as untested.
 */
export const SHUTDOWN_GRACE_MS = 15_000

function sleep(ms) {
  return new Promise(resolve => { setTimeout(resolve, ms) })
}

/** Copy one file, or fail loudly: a missing profile file is not a detail. */
function copyFile(from, to) {
  if (!existsSync(from)) throw new Error(`the profile is missing ${from}`)
  copyFileSync(from, to)
}

/** Symlink a directory that must stay single-instance on this machine. */
function linkDirectory(from, to) {
  if (!existsSync(from)) return false
  symlinkSync(from, to)
  return true
}

/**
 * Seed the workspace table so the shell opens with a workspace instead of the
 * "choose a workspace" hero.
 *
 * The shape is the one `$DSH_HOME/storages/workspace.json` really uses: `unit`
 * and `global` bookkeeping plus a `workspaces` table keyed by id. Without this,
 * the browser shows a modal welcome overlay, and a modal mask swallows every
 * click the test wants to make — which is a property of the empty deployment,
 * not of the UI under test.
 *
 * @param {string} home
 * @param {string} workspacePath
 * @param {{ title?: string }} [options]
 */
export function seedWorkspace(home, workspacePath, options = {}) {
  const id = `deepblend-test-${Math.random().toString(16).slice(2, 10)}`
  const now = new Date().toISOString()
  const storages = join(home, 'storages')
  mkdirSync(join(storages, 'session_projcache'), { recursive: true })
  writeFileSync(join(storages, 'workspace.json'), `${JSON.stringify({
    unit: { name: 'workspace', version: 2 },
    global: { initialized: true, workspaceIds: [id], archivedSessionIds: [] },
    tables: {
      workspaces: {
        [id]: {
          path: workspacePath,
          title: options.title ?? workspacePath.split('/').filter(Boolean).pop() ?? 'workspace',
          sessionIds: [],
          createdAt: now,
          updatedAt: now,
        },
      },
    },
  }, null, 2)}\n`)
  return id
}

/**
 * Build an isolated DSH home; user configuration requires an explicit opt-in.
 *
 * @param {{ home?: string, profile?: string, patch?: string, inheritUserConfig?: boolean }} [options]
 * @returns {string} the home directory
 */
export function createHome(options = {}) {
  const home = options.home ?? mkdtempSync(join(tmpdir(), 'deepblend-ui-home-'))
  const profile = options.profile ?? 'web'
  mkdirSync(join(home, 'profiles', profile), { recursive: true })

  // Machine-wide content is linked, never copied: the credential store and the
  // installed agent presets stay in one place, and the profile's node_modules
  // resolution keeps working exactly as it does for the real profile.
  //
  // `.credentials.yaml` is on this list for a reason worth stating: without it a
  // fresh home boots into the shell's "add an API key" onboarding dialog, whose
  // backdrop covers the whole viewport and swallows every click a UI test wants
  // to make. That dialog is a property of an unconfigured deployment, not of the
  // UI under test — and the alternative (clicking through it in every test)
  // would make every test depend on the dialog's own copy.
  for (const name of options.inheritUserConfig === true
    ? ['settings.yaml', '.credentials.yaml', '.anonymous-user-id', 'llm-deepseek', '.agent-presets', 'cordis.patch.yml'] : []) {
    const source = join(REAL_HOME, name)
    // Boot-time preset deployment and settings writes must stay inside this test home.
    if (existsSync(source)) cpSync(source, join(home, name), { recursive: true, dereference: true })
  }

  // The profile's `node_modules`, entry by entry rather than as one directory link.
  //
  // WHAT THE ONE-LINK VERSION GOT WRONG, MEASURED
  // --------------------------------------------
  // It linked the whole directory, which is right for the DEPLOYMENT's packages and
  // wrong for this repository's own. `$DSH_HOME/profiles/node_modules/@deepblend/*`
  // points at whichever checkout `install-plugin.mjs` was last run from — so running
  // the acceptance suite in a CLONE loaded the developer's packages, and the suite
  // went green against code that was not the code under test. It was visible in the
  // clone's own output: the workbench settings card named the developer's
  // `.tools/Blender.app`, because the provider that answered was the developer's.
  //
  // A verification that silently uses someone else's code is the exact defect this
  // repository keeps writing tests to avoid, so the scope is now split: everything
  // else comes from the real profile, and `@deepblend` is built from the repository
  // this harness lives in.
  const realProfilesNodeModules = join(REAL_HOME, 'profiles', 'node_modules')
  const testProfilesNodeModules = join(home, 'profiles', 'node_modules')
  mkdirSync(testProfilesNodeModules, { recursive: true })
  if (options.inheritUserConfig === true && existsSync(realProfilesNodeModules)) {
    for (const entry of readdirSync(realProfilesNodeModules)) {
      if (entry === LOCAL_SCOPE) continue
      symlinkSync(join(realProfilesNodeModules, entry), join(testProfilesNodeModules, entry))
    }
  }
  const localScope = join(testProfilesNodeModules, LOCAL_SCOPE)
  mkdirSync(localScope, { recursive: true })
  const packages = localPackages()
  for (const [name, directory] of packages) {
    symlinkSync(directory, join(localScope, name.split('/')[1]))
  }

  const realProfile = join(REAL_HOME, 'profiles', profile)
  for (const name of options.inheritUserConfig === true
    ? ['cordis.yml', 'cordis.patch.yml', 'package.json', 'pnpm-workspace.yaml'] : []) {
    const source = join(realProfile, name)
    if (existsSync(source)) copyFile(source, join(home, 'profiles', profile, name))
  }
  if (options.inheritUserConfig !== true) {
    const template = PROFILE_TEMPLATES[profile]
    if (!template) throw new Error(`Unknown DSH profile template: ${profile}`)
    // DSH resolves bundle names from its installation before the profile. A
    // deployment inside another checkout can therefore find that checkout's
    // bundle and refill this profile's nearer node_modules with its Host/UI.
    // Persist a private alias in this home's manifest so both the bundle and
    // its dependency fallback resolve from this checkout. The manifest and
    // link retain the selected source for inspection after startup.
    const bundleAlias = `@deepblend-harness/bundle-${randomUUID()}`
    const bundleLink = join(home, 'profiles', profile, 'node_modules', bundleAlias)
    mkdirSync(dirname(bundleLink), { recursive: true })
    symlinkSync(packages.get('@deepblend/dsh-blender-bundle'), bundleLink)
    initProfile(join(home, 'profiles', profile),
      [...template.bundles, bundleAlias], template.patchReload)
    const presets = join(home, '.agent-presets')
    mkdirSync(presets, { recursive: true })
    for (const name of ['deepblend', 'deepblend-dev']) {
      cpSync(join(REPO_ROOT, 'deepblend', 'presets', name), join(presets, name), { recursive: true, dereference: true })
    }
  }
  // An inherited test profile can itself have been generated by this harness.
  // Keep its manifest, while binding its private alias to the checkout under test.
  if (options.inheritUserConfig === true) {
    const manifestPath = join(home, 'profiles', profile, 'package.json')
    if (existsSync(manifestPath)) {
      const bundles = JSON.parse(readFileSync(manifestPath, 'utf8')).dsh?.profile?.bundles ?? []
      for (const alias of bundles.filter(name => name.startsWith('@deepblend-harness/bundle-'))) {
        const destination = join(home, 'profiles', profile, 'node_modules', alias)
        mkdirSync(dirname(destination), { recursive: true })
        if (!existsSync(destination)) symlinkSync(packages.get('@deepblend/dsh-blender-bundle'), destination)
      }
    }
  }
  // The operator layer is the test's own: it composes the same bundles and
  // redirects the DeepBlend store into scratch space.
  if (options.patch !== undefined) writeFileSync(join(home, 'profiles', profile, 'cordis.patch.yml'), options.patch)
  return home
}

/**
 * Wait for a freshly spawned server to print its URL.
 *
 * `dsh web` prints exactly one line with the token, and the token is the only
 * way in — which is why the test reads it from the process rather than
 * reconstructing it.
 *
 * @param {import('node:child_process').ChildProcess} child
 * @returns {Promise<{ url: string, token: string, port: number, output: string[] }>}
 */
export function readServerUrl(child, timeoutMs = 90000) {
  return new Promise((resolve, reject) => {
    const output = []
    const deadline = setTimeout(() => reject(new Error(`dsh web printed no URL within ${timeoutMs}ms:\n${output.join('')}`)), timeoutMs)
    const onData = (buffer) => {
      const text = String(buffer)
      output.push(text)
      const match = text.match(/http:\/\/127\.0\.0\.1:(\d+)\/\?token=([A-Za-z0-9_-]+)/)
      if (match === null) return
      clearTimeout(deadline)
      resolve({ url: match[0], token: match[2], port: Number(match[1]), output })
    }
    child.stdout.on('data', onData)
    child.stderr.on('data', onData)
    child.on('exit', (code) => {
      clearTimeout(deadline)
      reject(new Error(`dsh web exited with ${code} before printing a URL:\n${output.join('')}`))
    })
  })
}

/**
 * Start one `dsh web` and wait until it serves the DeepBlend route.
 *
 * @param {{ workspacePath: string, home?: string, port?: number, patch?: string, profile?: string, env?: Record<string, string>, keepHome?: boolean, inheritUserConfig?: boolean, trustedHosts?: string[] }} options
 * @returns {Promise<{ url: string, token: string, port: number, home: string, child: any, output: string[], stop: () => Promise<void> }>}
 */
export async function startWeb(options) {
  const home = createHome({ home: options.home, patch: options.patch, profile: options.profile,
    inheritUserConfig: options.inheritUserConfig })
  seedWorkspace(home, options.workspacePath)
  const port = options.port ?? 0
  const trustedHosts = (options.trustedHosts ?? []).flatMap(host => ['--trusted-host', host])
  const child = spawn('dsh', ['web', '--port', String(port), '--no-open', ...trustedHosts], {
    cwd: options.workspacePath,
    env: { ...process.env, ...options.env, DSH_HOME: home },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let info
  try {
    info = await readServerUrl(child)
    await registerWebOwnerSession(info)

    // The URL is printed before the first request is served; poll the DeepBlend
    // route so a test never races startup.
    const deadline = Date.now() + 60000
    for (;;) {
      try {
        const response = await fetchFromWebServer(`http://127.0.0.1:${info.port}/deepblend/capabilities`)
        if (response.ok) break
      } catch {
        // not listening yet
      }
      if (child.exitCode !== null || Date.now() > deadline) {
        const output = info.output.join('').replace(/token=[A-Za-z0-9_-]+/g, 'token=[redacted]')
        throw new Error(`dsh web never served /deepblend/capabilities on port ${info.port}:\n${output.slice(-6000)}`)
      }
      await sleep(200)
    }
  } catch (error) {
    await stop()
    throw error
  }

  /**
   * Stop the server, and let it stop ITSELF first.
   *
   * MEASURED, round 29: `dsh` installs a SIGTERM handler that disposes the app fiber and exits with
   * code 0 — and it takes about 700 ms. This function used to wait 300 ms and then SIGKILL, so the
   * process was killed in the middle of its own shutdown. The browser suite passed either way, which
   * is why nobody noticed: what was lost silently was the process's V8 COVERAGE REPORT. That single
   * number is the whole reason the UI plane reads as dark in `docs/probe-coverage.log` — zero reports
   * for the host package, measured twice — and it made four UI-only methods (`listProjects`,
   * `getRevisionDetail`, `readArtifact`, `getQaRecord`) look unreachable when the browser suite
   * exercises all four.
   *
   * Killing a server that is willing to stop is also just a worse test: it measures the kill path
   * instead of the shutdown path. The grace period is generous on purpose — a suite that goes red
   * because a shutdown got slower is telling us something real, and `via` says which path was taken.
   *
   * @returns {Promise<{via: 'already-exited'|'sigterm'|'sigkill', ms: number}>}
   */
  async function stop() {
    const startedAt = Date.now()
    const cleanup = () => {
      forgetWebOwnerSession(info)
      if (options.home === undefined && options.keepHome !== true) {
        rmSync(home, { recursive: true, force: true })
      }
    }
    if (child.exitCode !== null || child.signalCode !== null) {
      cleanup()
      return { via: 'already-exited', ms: 0 }
    }

    let exited = false
    const exitedOnce = new Promise(resolve => child.once('exit', () => { exited = true; resolve() }))
    child.kill('SIGTERM')
    const deadline = Date.now() + SHUTDOWN_GRACE_MS
    while (!exited && Date.now() < deadline) await sleep(50)

    const via = exited ? 'sigterm' : 'sigkill'
    if (!exited) {
      child.kill('SIGKILL')
      await exitedOnce
    }
    const ms = Date.now() - startedAt
    forgetWebOwnerSession(info)
    if (options.home === undefined && options.keepHome !== true) {
      try {
        rmSync(home, { recursive: true, force: true })
      } catch {
        // A locked temp home is not worth failing a test over.
      }
    }
    return { via, ms }
  }

  return { url: info.url, token: info.token, port: info.port, home, child, output: info.output, stop }
}

/** Where a symlinked file points, for a diagnostic. @param {string} path */
export function linkTarget(path) {
  try {
    return readlinkSync(path)
  } catch {
    return null
  }
}

/**
 * Dismiss the shell's first-run dialogs, if they are up.
 *
 * A deployment with no API key shows a blocking onboarding dialog whose backdrop
 * covers the viewport. The harness links the real credential store so it usually
 * does not appear; this is the belt-and-braces path for a machine where it does,
 * and it clicks the dialog's own "configure later" button rather than hiding the
 * element with CSS — the test should leave the shell in a state a user could
 * also reach.
 *
 * @param {import('./browser-driver.mjs').BrowserPage} page
 * @returns {Promise<boolean>} whether a dialog was dismissed
 */
export async function dismissFirstRunDialogs(page) {
  const labels = ['API 密钥稍后配置', '稍后配置', 'Skip for now', 'Configure later']
  let dismissed = false
  // A fresh profile first shows the testing notice, then the optional key dialog.
  // Wait for the first-run UI to mount instead of borrowing the user's settings.
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const clicked = await page.evaluate(`(() => {
    const wanted = ${JSON.stringify(labels)}
    if (/内测声明|预览版说明|Internal Testing Notice|Preview Notice/.test(document.body.innerText)) {
      wanted.push('继续', 'Continue')
    }
    const onboarding = Array.from(document.querySelectorAll('[role=dialog],[aria-modal=true]')).find(dialog => /开始使用|Get started/.test(dialog.textContent || ''))
    const close = onboarding?.querySelector('button[aria-label="关闭"],button[aria-label="Close"]')
    if (close) { close.click(); return true }
    const buttons = Array.from(document.querySelectorAll('button'))
    const match = buttons.find(button => button.getClientRects().length > 0 &&
      wanted.some(label => (button.textContent || '').trim() === label))
    if (!match) return false
    match.click()
    return true
  })()`)
    dismissed ||= clicked
    await sleep(250)
  }
  return dismissed
}

/**
 * Build the operator patch that redirects the DeepBlend store into scratch space.
 *
 * The values come from the SHIPPED bundle patch, parsed with the deployment's own
 * patch parser, and only the store roots are rewritten. Restating the whole
 * configuration here would create a second copy of it — the shape this repository
 * has paid for five times (D38, D43, D57, D60) — and the copy in a test is exactly
 * the one that would rot first.
 *
 * Since M5 that derivation lives in `operator-layer.mjs`, because the installer
 * needs the same thing for the opposite reason: a test redirects the store to a
 * scratch directory, and `install-plugin.mjs` pins it to the checkout. Both must
 * restate every key (a patch layer's `config` replaces the bundle's — D74) and
 * both must get that restatement from the bundle rather than from a table here.
 *
 * The `if ('projectsRoot' in config)` guards that used to be inline are now the
 * `STORE_ROOT_KEYS` table in that module: the bundle no longer carries the roots
 * at all, so a guard keyed on their presence would have produced an override with
 * NO roots in it — a test that silently stopped redirecting its store and started
 * writing into the developer's own. The patch is written as JSON; YAML accepts a
 * JSON document.
 *
 * @param {string} storeRoot - directory the test may write into
 * @param {{ bundlePatch?: string }} [options]
 * @returns {Promise<string>} the patch layer's text
 */
export async function storePatch(storeRoot, options = {}) {
  const bundlePatch = options.bundlePatch ?? join(REPO_ROOT, 'packages', 'deepblend', 'bundle', 'cordis.patch.yml')
  const overrides = await buildStoreOverride({ storeRoot, bundlePatch })
  return `${JSON.stringify(overrides, null, 2)}\n`
}
