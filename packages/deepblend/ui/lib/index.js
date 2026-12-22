/**
 * @deepblend/dsh-blender-ui
 *
 * The DeepBlend **Host half** of the workbench UI (SPEC §5.1, §14).
 *
 * It owns exactly one thing: the typed HTTP surface the browser half reads and
 * writes through. Every handler answers by calling the authoritative
 * `blenderStudio` Host service; nothing here reads a project file, starts a
 * process, or keeps a cache. That is what makes SPEC §14.3 and the M4 acceptance
 * conditions true by construction rather than by review:
 *
 *   不进入文件系统即可管理项目        the browser only ever calls these routes
 *   UI 刷新后可从 Host 恢复权威状态    every response is computed per request
 *   浏览器不直接启动 Blender          no route exposes an execution entry
 *   所有写操作经过 Host              the four write routes call blenderStudio
 *
 * The route table is `UI_ROUTES` in `@deepblend/dsh-blender-contracts`: a path is
 * spelled once, and the handler table below is asserted to be exactly that set —
 * a closed set, because a handler with no route in the table would be an
 * unlisted capability.
 *
 * Owner: DeepBlend Studio — M0 (settings card) / M4 (the workbench API)
 * Plane: Host composition (the Web Client half is `./client.js`)
 */

import { homedir } from 'node:os'
import { pipeline } from 'node:stream/promises'
import { isIP } from 'node:net'

import { Service } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'

import {
  BlenderError,
  BlenderErrorCode,
  HOST_API_VERSION,
  CREATION_REQUEST_VERSION,
  UI_PANEL_ID,
  UI_ROUTES,
  UI_ROUTE_PREFIX,
  buildJobView,
  buildProjectView,
  buildQaView,
  buildRevisionDiff,
  buildSceneTree,
  buildSettingsCard,
  buildDiagnosticsBundle,
  DIAGNOSTICS_JOB_LIMIT,
  DIAGNOSTICS_FAILURE_LIMIT,
  matchUiRoute,
  assertKnownConfigKeys,
  validateGeometrySelection,
  verifyGeometryReport,
} from '@deepblend/dsh-blender-contracts'

/** Route path serving the settings card document (M0's surface, kept verbatim). */
export const CAPABILITIES_ROUTE = '/deepblend/capabilities'

/** Route path serving the standalone fullscreen workbench document (SPEC §20 M6). */
export const WORKBENCH_PAGE_ROUTE = '/deepblend/workbench'

/**
 * The element the standalone page reserves for the workbench.
 *
 * Named once, and read by the page's own bootstrap below and by
 * `e2e/workbench-page.e2e.mjs`, so "the page mounted something" is answered by
 * the same string on both sides.
 */
export const WORKBENCH_PAGE_ROOT_ID = 'deepblend-workbench'

function workbenchLanguage(acceptLanguage) {
  let language = 'zh'
  let bestWeight = 0
  for (const preference of (acceptLanguage ?? '').split(',')) {
    const match = /^(en|zh)(?:-[a-z\d]{1,8})*(?:\s*;\s*q=(0(?:\.\d{0,3})?|1(?:\.0{0,3})?))?$/i.exec(preference.trim())
    if (!match) continue
    const weight = Number(match[2] ?? 1)
    if (weight > bestWeight) {
      language = match[1].toLowerCase()
      bestWeight = weight
    }
  }
  return language
}

function loopbackAddress(value) {
  const address = String(value ?? '').toLowerCase().replace(/^\[|\]$/g, '')
  if (isIP(address) === 4) return address.split('.')[0] === '127'
  if (isIP(address) !== 6) return false
  const canonical = new URL(`http://[${address}]`).hostname
  return canonical === '[::1]' || /^\[::ffff:7f[0-9a-f]{2}:[0-9a-f]{1,4}\]$/.test(canonical)
}
/** This first snapshot surface is local-only: the existing carrier has no auth. */
export function assertSnapshotHttpRequest(request, feature = 'Editable snapshots') {
  const reject = () => { throw new BlenderError('SNAPSHOT_LOCAL_ONLY', `${feature} require a direct same-origin connection to the local Host. Remote proxies are not supported.`) }
  if (!loopbackAddress(request.socket?.remoteAddress)) reject()
  const host = request.headers?.host
  if (typeof host !== 'string' || /[\s\\/@?#]/.test(host)) reject()
  let target
  try { target = new URL(`${request.socket?.encrypted ? 'https' : 'http'}://${host}`) } catch { reject() }
  if (target.hostname !== 'localhost' && !loopbackAddress(target.hostname)) reject()
  const origin = request.headers?.origin, site = request.headers?.['sec-fetch-site']
  if (site !== undefined && !['same-origin', 'none'].includes(site)) reject()
  if (origin !== undefined) {
    try { if (new URL(origin).origin !== target.origin) reject() } catch { reject() }
  }
  if (request.method === 'POST' && !/^application\/json(?:\s*;|\s*$)/i.test(request.headers?.['content-type'] ?? '')) reject()
}

/**
 * The bootstrap the standalone page runs.
 *
 * Twelve lines, and every one of them is about ARRIVING at the bundle rather
 * than about the workbench:
 *
 *   1. `__DSH_BOOT_READY__` — the tail injection, resolved once the boot rows
 *      have run. Awaiting it is what makes this script safe wherever the
 *      injection table happens to be spliced.
 *   2. `create({ boot: __DSH_BOOT__, staticModules: [] })` — the SAME module
 *      system the console builds, over the SAME graph global. The seed is empty
 *      because this page supplies no platform modules: React is a console seed
 *      word, the workbench core does not use it, and `client.js` reads it lazily
 *      precisely so that this call can pass `{}`.
 *   3. Import the mounted bundle client, or the independently installed UI client — the console's own graph row,
 *      fetched from the console's own bundle route. There is no second copy of
 *      the workbench anywhere for this to find.
 *   4. `mountStandalone(root)` — the one function that differs between the faces.
 *
 * A failure is reported INTO the page rather than only to the console, because a
 * blank full-screen page is indistinguishable from a page that never booted.
 *
 * @param {string} rootId
 * @param {'zh'|'en'} [language]
 * @returns {string}
 */
export function workbenchPageBootstrap(rootId, language = 'zh') {
  const failurePrefix = language === 'en' ? 'DeepBlend Workbench could not start. ' : 'DeepBlend 工作台未能启动：'
  return `<script>(async () => {
  const root = document.getElementById(${JSON.stringify(rootId)})
  try {
    await globalThis.__DSH_BOOT_READY__?.promise
    const modules = window.__ModuleLoader__.create({ boot: window.__DSH_BOOT__, staticModules: [] })
    const ownsBundleClient = (window.__DSH_BOOT__.entries || []).some(entry => entry.id === '@deepblend/dsh-blender-bundle')
    const bundle = ownsBundleClient
      ? await modules.import('@deepblend/dsh-blender-bundle')
      : await modules.import('@deepblend/dsh-blender-ui')
    await bundle.mountStandalone(root)
    root.dataset.deepblendStandalone = 'ready'
  } catch (error) {
    root.dataset.deepblendStandalone = 'failed'
    root.textContent = ${JSON.stringify(failurePrefix)} + String((error && error.message) || error)
  }
})()</script>`
}

/**
 * The standalone workbench document.
 *
 * Deliberately minimal, and deliberately NOT the console: no shell bundle, no
 * sidebar, no conversation — one root element and the bootstrap. Everything the
 * page shows arrives from the bundle the bootstrap imports and from the Host
 * routes that bundle reads.
 *
 * `<head>` and `<body>` are present because `webServer.renderIndex` splices the
 * boot injections into them; without the tags the rows would be prepended to the
 * document instead, and the bootstrap script would run before the module loader
 * existed.
 *
 * @param {string} rootId
 * @param {{ title?: string, language?: 'zh'|'en' }} [options]
 * @returns {string}
 */
export function workbenchPageDocument(rootId, options = {}) {
  const language = options.language === 'en' ? 'en' : 'zh'
  const title = options.title ?? (language === 'en' ? 'DeepBlend Workbench' : 'DeepBlend 工作台')
  return [
    '<!doctype html>',
    `<html lang="${language}">`,
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    `<title>${title}</title>`,
    '</head>',
    `<body style="margin:0;height:100vh">`,
    `<div id="${rootId}" data-deepblend-standalone="loading" style="height:100vh"></div>`,
    workbenchPageBootstrap(rootId, language),
    '</body>',
    '</html>',
    '',
  ].join('\n')
}

/** Service key for the UI-facing host controller. */
export const BLENDER_UI_SERVICE = 'blenderUi'

/**
 * Configuration schema.
 *
 * Named `UiConfig`, NOT `Config`: the class below declares `static Config`, so a
 * module-scope `Config` would be shadowed inside the class body and
 * `static Config = Config` would throw a temporal-dead-zone ReferenceError at
 * module evaluation.
 */
export const UiConfig = z.object({
  /** Register the HTTP routes on the composed web server. */
  serveRoute: z.boolean().default(true),
})

/** Body ceiling for a POSTed document (a ScenePatch is small; a whole spec is not huge). */
const MAX_BODY_BYTES = 4 * 1024 * 1024

export default class BlenderUiHost extends Service {
  /**
   * `blenderStudio` is a hard dependency: the API has no authority without it.
   *
   * `webServer` is deliberately NOT declared here. It is optional (a headless
   * profile composes none), and it is not guaranteed to be up when this row
   * activates — the UI row necessarily activates *after* `blenderStudio`, which
   * activates after `blenderRuntime` waits on `subprocess`, so the order is not
   * ours to fix. Reading it once in the constructor silently registered no route
   * whenever the server had not started yet, which is why the endpoint answered
   * 404 on a real boot while every service still resolved.
   *
   * `ctx.inject` below is the correct seam: it runs the callback now if the
   * service is already present, and otherwise re-runs it when `webServer`
   * arrives.
   */
  static inject = ['blenderStudio']

  static Config = UiConfig

  /**
   * @param {import('@deepseek-ai/cordis').Context} ctx
   * @param {import('z').infer<typeof UiConfig>} config
   */
  constructor(ctx, config) {
    super(ctx, BLENDER_UI_SERVICE)
    // Same rule as the other two rows (SPEC §17's nested shape is accepted by the schema and read by
    // nobody): a key this row does not read stops the composition instead of doing nothing.
    assertKnownConfigKeys(UiConfig, config, 'deepblend-blender-ui')
    this.config = config
    this._routeDisposer = null
    this._connection = null
    // Kept for ONE reason: the standalone page document has to be rendered
    // through `webServer.renderIndex`, which is what splices the boot injections
    // (`window.__ModuleLoader__`, `window.__DSH_BOOT__`, the bootstrap batch) into
    // a body. That is the whole of this row's dependence on the server object —
    // no file, no process, no path.
    this._webServer = null

    // One handler per route id, and no other way in. A test asserts the key set
    // equals UI_ROUTES exactly, in both directions.
    this._handlers = createHandlers(this.ctx)

    if (!config.serveRoute) return

    ctx.inject(['webServer', 'connection'], (serverCtx) => {
      this._webServer = serverCtx.webServer
      this._connection = serverCtx.connection
      // DSH 0.3 HostConnectionService.admit reads `this.authentication`, which
      // Cordis's traceable service proxy gates on `connection.authentication`.
      // Bind it when present (real DSH 0.3) without blocking stub-connection tests.
      const releaseAuth = serverCtx.inject(['connection.authentication'], (authCtx) => {
        this._connection = authCtx.connection
        return () => {
          if (this._connection === authCtx.connection) this._connection = serverCtx.connection
        }
      })
      // Route registration belongs to this fiber, so unmounting the row removes
      // the route (SPEC §4.4 / lifecycle: every side effect is reversible).
      // WebServer 0.3 defaults to plain-text 401 before handler execution;
      // keeping route auth at 'anonymous' preserves Host/Origin checks while
      // letting _allowHttp admit owner Peers and emit DeepBlend's JSON errors.
      const dispose = serverCtx.webServer.register({
        kind: 'prefix',
        path: UI_ROUTE_PREFIX,
        auth: 'anonymous',
        handler: (request, response, peer) => this._handle(request, response, peer),
      })
      this._routeDisposer = dispose
      return () => {
        this._routeDisposer = null
        this._connection = null
        this._webServer = null
        releaseAuth()
        dispose()
      }
    })
  }

  /** The handler table, exposed for the closed-set assertion. */
  get handlers() {
    return this._handlers
  }

  /** Use DSH's own authority/session checks before any Host, body or byte access. */
  _allowHttp(request, response, page, preadmittedPeer) {
    let rejection = 503
    let peer
    try {
      const connection = this._connection ?? this.ctx.get('connection')
      if (typeof connection?.admit === 'function') {
        const admission = connection.admit(request)
        peer = admission?.peer
        rejection = admission?.rejection !== undefined ? admission.rejection
          : peer?.principal?.kind === 'owner' ? undefined : 403
        if (page && rejection !== 403 && rejection !== 503 && typeof connection?.authorizeIndex === 'function') {
          const allowed = connection.authorizeIndex(request, response)
          // DSH owns the response after false, including asynchronous compression.
          if (allowed === false) return false
          if (allowed !== true) rejection = 503
        }
      } else if (preadmittedPeer !== undefined) {
        peer = preadmittedPeer
        rejection = peer?.principal?.kind === 'owner' ? undefined : 403
      } else if (typeof connection?.requestRejection === 'function') {
        // The supported legacy host admits only its signed owner-browser cookie.
        rejection = connection.requestRejection(request)
        if (rejection !== undefined && rejection !== 401 && rejection !== 403) rejection = 503
        if (page && rejection !== 403 && rejection !== 503) {
          if (typeof connection?.authorizeIndex !== 'function') rejection = 503
          else {
            const allowed = connection.authorizeIndex(request, response)
            // DSH owns the response after false, including asynchronous compression.
            if (allowed === false) return false
            if (allowed !== true) rejection = 503
          }
        }
      }
      if (rejection !== undefined && rejection !== 401 && rejection !== 403) rejection = 503
    } catch {
      // Authentication failures must not disclose provider messages or credentials.
      rejection = 503
    }
    if (rejection === undefined) return { peer }
    if (response.headersSent || response.writableEnded) { response.destroy?.(); return false }
    const errors = {
      401: ['UI_HTTP_AUTH_REQUIRED', 'Open the authenticated DSH launch URL in this browser before opening DeepBlend.'],
      403: ['UI_HTTP_ACCESS_DENIED', 'This request is not permitted by the DSH web access policy.'],
      503: ['UI_HTTP_AUTH_UNAVAILABLE', 'DeepBlend HTTP access requires the DSH Connection service. Restart or update the web profile.'],
    }
    const [code, message] = errors[rejection]
    this._sendJson(response, rejection, { ok: false, error: { code, message } })
    return false
  }

  /**
   * Serve one UI request.
   *
   * Always answers with a structured JSON body: a failure the UI can render
   * (`{ ok: false, error: { code, message } }`) is worth more than a transport
   * error, and the browser half has no other source of truth to fall back on.
   *
   * @param {import('node:http').IncomingMessage} request
   * @param {import('node:http').ServerResponse} response
   * @returns {Promise<void>}
   */
  async _handle(request, response, peer) {
    const url = new URL(request.url ?? '/', 'http://localhost')
    const method = request.method ?? 'GET'
    const access = this._allowHttp(request, response, method === 'GET' && url.pathname === WORKBENCH_PAGE_ROUTE, peer)
    if (!access) return

    const matched = matchUiRoute(method, url.pathname)
    if (matched === null) {
      this._sendJson(response, 404, {
        ok: false,
        error: {
          code: BlenderErrorCode.UI_ROUTE_NOT_FOUND,
          message: `${request.method} ${url.pathname} is not a DeepBlend route.`,
          detail: { routes: UI_ROUTES.map(route => `${route.method} ${route.path}`) },
        },
      })
      return
    }

    let releaseSignal = () => {}
    try {
      if (matched.route.id.startsWith('project.editableSnapshots.') || matched.route.id.startsWith('project.motionPreview.') || matched.route.id === 'project.job.video' || matched.route.id === 'project.job.frame' || matched.route.id === 'project.posters.download' || matched.route.id === 'readiness.imageInput') assertSnapshotHttpRequest(request)
      if (matched.route.id === 'project.halfLap.preview') assertSnapshotHttpRequest(request, 'Slot previews')
      if (matched.route.id === 'project.timberUv.preview') assertSnapshotHttpRequest(request, 'Timber UV previews')
      if (matched.route.id === 'project.editableSnapshots.download' || matched.route.id === 'project.job.video' || matched.route.id === 'project.job.frame' || matched.route.id === 'project.posters.download' || matched.route.id === 'project.motionPreview.video') {
        if (request.headers?.range && matched.route.id !== 'project.motionPreview.video') {
          response.setHeader('accept-ranges', 'none')
          this._sendJson(response, 416, { ok: false, error: { code: 'SNAPSHOT_RANGE_UNSUPPORTED', message: 'Snapshot downloads require a complete transfer.' } })
          return
        }
        const controller = new AbortController()
        const abort = () => controller.abort()
        const closed = () => { if (!response.writableEnded) abort() }
        request.once?.('aborted', abort); response.once?.('close', closed)
        releaseSignal = () => { request.off?.('aborted', abort); response.off?.('close', closed) }
        if (request.aborted) abort()
        const download = await this._handlers[matched.route.id]({ params: matched.params, query: Object.fromEntries(url.searchParams.entries()), signal: controller.signal })
        try {
          response.setHeader('content-type', download.contentType)
          response.setHeader('content-length', String(download.bytes))
          response.setHeader('content-disposition', `${matched.route.id === 'project.motionPreview.video' ? 'inline' : 'attachment'}; filename="${download.filename}"`)
          response.setHeader('x-content-type-options', 'nosniff')
          response.setHeader('cache-control', 'no-store')
          response.setHeader('accept-ranges', 'none')
          await pipeline(download.stream, response, { signal: controller.signal })
        } finally { download.stream.destroy(); await download.close() }
        return
      }
      if (matched.route.id === 'recipes.preview') {
        const preview = await this.ctx.blenderStudio.readRecipePreview({ id: matched.params.recipeId, version: matched.params.version, digest: url.searchParams.get('digest') })
        response.setHeader('content-type', preview.contentType)
        response.setHeader('x-content-type-options', 'nosniff')
        response.setHeader('cache-control', 'no-store')
        response.setHeader('content-length', String(preview.size))
        response.end(request.method === 'HEAD' ? undefined : preview.bytes)
        return
      }
      if (matched.route.id === 'artifacts.open') {
        await this._sendArtifact(request, response, matched.params)
        return
      }
      // The second response that is not JSON, and the only one that is a
      // document: the standalone workbench. It reads nothing from the request —
      // no query, no body, no parameter — so there is no input here to validate.
      if (matched.route.id === 'workbench.page') {
        this._sendWorkbenchPage(request, response, access.peer)
        return
      }
      const cancellable = ['project.assets.upload', 'project.assets.preview', 'project.preview',
        'project.assetUploads.create', 'project.assetUploads.file', 'project.assetUploads.complete', 'project.motionPreview.create', 'project.halfLap.preview', 'project.timberUv.preview', 'project.posters.compose', 'readiness.imageInput'].includes(matched.route.id)
      let signal
      if (cancellable) {
        const controller = new AbortController()
        const abort = () => controller.abort()
        const closed = () => { if (!response.writableEnded) abort() }
        request.once?.('aborted', abort)
        response.once?.('close', closed)
        if (request.aborted) abort()
        releaseSignal = () => { request.off?.('aborted', abort); response.off?.('close', closed) }
        signal = controller.signal
      }
      const body = ['project.referenceImage.upload', 'project.assets.upload', 'project.assetUploads.file'].includes(matched.route.id) ? {} : await readRequestBody(request)
      const result = await this._handlers[matched.route.id]({
        params: matched.params,
        query: Object.fromEntries(url.searchParams.entries()),
        body,
        request,
        signal,
      })
      this._sendJson(response, 200, { ok: true, route: matched.route.id, hostApiVersion: HOST_API_VERSION, ...result })
    } catch (cause) {
      if (response.headersSent || response.destroyed) { response.destroy?.(cause); return }
      const error = cause instanceof BlenderError
        ? cause
        : new BlenderError(
          BlenderErrorCode.UI_REQUEST_FAILED,
          cause instanceof Error ? cause.message : String(cause),
        )
      this._sendJson(response, statusForError(error), {
        ok: false,
        route: matched.route.id,
        hostApiVersion: HOST_API_VERSION,
        error: error.toJSON(),
      })
    } finally {
      releaseSignal()
    }
  }

  /**
   * Serve one artifact as bytes.
   *
   * The only route whose response is not JSON, and the only one where a URL
   * parameter reaches the filesystem — so the project id and the path are both
   * handed to `blenderStudio.readArtifact`, which resolves them inside the
   * project directory and refuses anything else (SPEC §15.2).
   *
   * @param {import('node:http').IncomingMessage} request
   * @param {import('node:http').ServerResponse} response
   * @param {Record<string, string>} params
   */
  async _sendArtifact(request, response, params) {
    const artifact = await this.ctx.blenderStudio.readArtifact({ projectId: params.projectId, path: params.rest })
    response.setHeader('content-type', artifact.contentType)
    // A re-rendered view must never be shown from a cache: the sheet for a
    // revision that was re-reviewed is a different file with the same path.
    response.setHeader('cache-control', 'no-store')
    response.setHeader('content-length', String(artifact.size))
    response.end(request.method === 'HEAD' ? undefined : artifact.bytes)
  }

  /**
   * Serve the standalone fullscreen workbench document (SPEC §20 M6).
   *
   * This is the only route that answers with HTML, and the only place in this
   * package that asks the web server for anything other than a route seat. It
   * uses the browser's language preferences for the document and leaves the
   * mounted workbench to the composition's own index injections.
   *
   * `renderIndex` is what makes the page a real client surface rather than a
   * static one — it splices in the boot rows (`window.__ModuleLoader__`, the
   * `@deepseek-ai/dsh-client-modules` bootstrap, `window.__DSH_BOOT__`) that the
   * console's own index.html gets, so the page can import this package's client
   * bundle out of the graph instead of being handed a copy of it.
   *
   * When there is no web server there is no route either (the row only registers
   * one inside `ctx.inject(['webServer'])`), so the fallback below is unreachable
   * in a composed deployment; it exists so that driving `_handle` against a stub
   * server in a test cannot throw on a missing method.
   *
   * @param {import('node:http').IncomingMessage} request
   * @param {import('node:http').ServerResponse} response
   */
  _sendWorkbenchPage(request, response, peer) {
    const language = workbenchLanguage(request.headers?.['accept-language'])
    const document = workbenchPageDocument(WORKBENCH_PAGE_ROOT_ID, { language })
    const server = this._webServer
    const rendered = server !== null && typeof server.renderIndex === 'function'
      ? server.renderIndex(document, peer)
      : document
    // The host's module graph now uses relative URLs. Set the base before its
    // injected scripts execute, including when this route is proxy-prefixed.
    const html = rendered.replace(/<head(?:\s[^>]*)?>/i, open => `${open}<base href="../">`)
    const bytes = Buffer.from(html, 'utf8')
    response.setHeader('content-type', 'text/html; charset=utf-8')
    response.setHeader('vary', 'Accept-Language')
    // Never cached, for the same reason the JSON routes are not: this document
    // names the bundle revision it will load, and a cached copy would pin a page
    // to a revision the process no longer serves.
    response.setHeader('cache-control', 'no-store')
    response.setHeader('content-length', String(bytes.length))
    response.statusCode = 200
    response.end(request.method === 'HEAD' ? undefined : bytes)
  }

  /**
   * @param {import('node:http').ServerResponse} response
   * @param {number} status
   * @param {Record<string, unknown>} payload
   */
  _sendJson(response, status, payload) {
    const body = JSON.stringify(payload)
    response.setHeader('content-type', 'application/json; charset=utf-8')
    // Nothing here may be cached: every value is a live read of Host state, and a
    // cached copy would let the UI disagree with the tool after a write
    // (SPEC §14.3 「刷新后可从 Host 恢复权威状态」).
    response.setHeader('cache-control', 'no-store')
    response.statusCode = status
    response.end(body)
  }

  /**
   * The settings-card view model.
   *
   * Kept server-side so the browser holds no derivation logic and the card can
   * never drift from what the tool reports (SPEC §14.3).
   *
   * @param {Record<string, any>} data - canonical capabilities
   * @returns {Record<string, unknown>}
   */
  static buildCard(data) {
    return buildSettingsCard(data)
  }
}

/**
 * Where a coded failure lands on the wire.
 *
 * A missing project or revision is a 404 — the UI has to tell "not there" from
 * "the Host refused", and both are normal answers rather than crashes.
 *
 * @param {BlenderError} error
 * @returns {number}
 */
export function statusForError(error) {
  if (error?.code === 'UI_HOST_API_STALE') return 503
  if (error?.code === 'SNAPSHOT_LOCAL_ONLY') return 403
  if (['SNAPSHOT_NOT_FOUND', 'SNAPSHOT_SOURCE_MISSING'].includes(error?.code)) return 404
  if (['SNAPSHOT_REQUEST_INVALID', 'SNAPSHOT_PATH_INVALID', 'SNAPSHOT_PATH_CONFLICT', 'SNAPSHOT_IDENTITY_INVALID'].includes(error?.code)) return 400
  if (error?.code === 'SNAPSHOT_LIMIT') return 413
  if (error?.code === 'SNAPSHOT_SPACE') return 507
  if (error?.code?.startsWith('SNAPSHOT_') && error.code !== 'SNAPSHOT_IO') return 409
  const referenceStatuses = { ASSET_REQUEST_INVALID: 400, ASSET_CONTENT_MISMATCH: 415, ASSET_TOO_LARGE: 413,
    CREATION_REQUEST_INVALID: 400, CREATION_REQUEST_CONFLICT: 409, PROJECT_ID_INVALID: 400,
    ASSET_FORMAT_UNAVAILABLE: 415, SCENE_VALIDATION_FAILED: 422, SCENE_SPEC_INVALID: 422, SCENE_CAMERA_MISSING: 422, PATCH_TARGET_MISSING: 422,
    PATH_SEGMENT_INVALID: 400, ASSET_HASH_MISMATCH: 409, ASSET_SOURCE_NOT_FOUND: 404,
    POSTER_REQUEST_INVALID: 400, POSTER_SOURCE_MISSING: 404, POSTER_NOT_FOUND: 404, POSTER_COMPOSE_FAILED: 500 }
  if (referenceStatuses[error.code]) return referenceStatuses[error.code]
  if (error.code === 'RECIPE_NOT_FOUND') return 404
  if (error.code === 'RECIPE_CHANGED' || error.code === 'RECIPE_ID_CONFLICT') return 409
  if (error.code === 'RECIPE_PARAMETER_CONFLICT') return 409
  if (error.code?.startsWith('RECIPE_')) return 400
  switch (error.code) {
    case BlenderErrorCode.PROJECT_NOT_FOUND:
    case BlenderErrorCode.REVISION_NOT_FOUND:
    case BlenderErrorCode.RENDER_JOB_NOT_FOUND:
    case BlenderErrorCode.ARTIFACT_NOT_FOUND:
    case BlenderErrorCode.UI_ROUTE_NOT_FOUND:
      return 404
    case BlenderErrorCode.PATH_OUTSIDE_WORKSPACE:
    case BlenderErrorCode.SCENE_PATCH_INVALID:
      return 400
    case BlenderErrorCode.RENDER_JOB_CONFLICT:
    case BlenderErrorCode.REVISION_CONFLICT:
    case BlenderErrorCode.SCENE_FEATURE_UNSUPPORTED:
      return 409
    default:
      return 500
  }
}

/**
 * Read a request body as JSON.
 *
 * @param {import('node:http').IncomingMessage} request
 * @returns {Promise<Record<string, unknown>>}
 */
async function readRequestBody(request) {
  if (request.method === 'GET' || request.method === 'HEAD') return {}
  const chunks = []
  let size = 0
  for await (const chunk of request) {
    size += chunk.length
    if (size > MAX_BODY_BYTES) {
      throw new BlenderError(
        BlenderErrorCode.SCENE_PATCH_INVALID,
        `The request body exceeded ${MAX_BODY_BYTES} bytes.`,
      )
    }
    chunks.push(chunk)
  }
  if (size === 0) return {}
  const text = Buffer.concat(chunks).toString('utf8')
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch (cause) {
    throw new BlenderError(
      BlenderErrorCode.SCENE_PATCH_INVALID,
      `The request body is not JSON: ${cause instanceof Error ? cause.message : String(cause)}`,
    )
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new BlenderError(BlenderErrorCode.SCENE_PATCH_INVALID, 'The request body is not a JSON object.')
  }
  return parsed
}

/**
 * The handler table: one function per route id.
 *
 * Every entry calls `blenderStudio` and projects its answer with a pure builder
 * from the contracts package. There is no filesystem call, no process spawn and
 * no `eval` anywhere in this file — which is what the M4 acceptance condition
 * 「浏览器不直接启动 Blender」 means when it is written as a test rather than as
 * a sentence.
 *
 * @param {import('@deepseek-ai/cordis').Context} ctx
 * @returns {Record<string, (input: { params: Record<string, string>, query: Record<string, string>, body: Record<string, unknown> }) => Promise<Record<string, unknown>> | Record<string, unknown>>}
 */
export function createHandlers(ctx) {
  const studio = () => ctx.blenderStudio
  const snapshotStudio = method => {
    if (typeof studio()?.[method] !== 'function') throw new BlenderError('UI_HOST_API_STALE', 'The running Blender Host does not support editable snapshots. Restart the Host.')
    return studio()
  }
  const assetStudio = method => {
    const service = studio(), version = service?.hostApiVersion?.()
    if (typeof service?.[method] !== 'function' || typeof version === 'number' && version < 5) {
      throw new BlenderError('UI_HOST_API_STALE', 'The running Blender Host does not support the asset library. Restart with Host API 5 or newer.')
    }
    return service
  }
  const approvalThreshold = () => studio().config?.requireApprovalAboveFrames ?? Number.POSITIVE_INFINITY

  return {
    'readiness.imageInput': async ({ signal }) => {
      const service = studio()
      if (typeof service?.probeImageInput !== 'function') throw new BlenderError('UI_HOST_API_STALE', 'The running Blender Host does not support the image-input probe. Restart the Host.')
      return { imageInput: await service.probeImageInput({ signal }) }
    },
    'project.editableSnapshots.create': async ({ params, body }) => {
      if (Object.hasOwn(body, 'posterSelection')) {
        throw new BlenderError('SNAPSHOT_REQUEST_INVALID', 'Selected-poster snapshots must use the dedicated selected-posters route; no snapshot was prepared.')
      }
      if (body.imageJobIds !== undefined && studio().snapshotImagesSupported !== true)
        throw new BlenderError('UI_HOST_API_STALE', 'Update the Host to include still images; no snapshot was prepared.')
      if (body.preview !== undefined && studio().snapshotPreviewsSupported !== true)
        throw new BlenderError('UI_HOST_API_STALE', 'Update the Host to include a saved preview.')
      return { snapshot: await snapshotStudio('exportEditableSnapshot').exportEditableSnapshot({
        projectId: params.projectId, requestId: body.requestId, revision: body.revision, ...(body.videoJobId == null ? {} : { videoJobId: body.videoJobId }),
        ...(body.imageJobIds === undefined ? {} : { imageJobIds: body.imageJobIds }),
        ...(body.preview === undefined ? {} : { preview: body.preview }),
        ...(body.includePosters === undefined ? {} : { includePosters: body.includePosters }),
        ...(body.posterDigest === undefined ? {} : { posterDigest: body.posterDigest }),
        ...(body.expectedStoreIdentity === undefined ? {} : { expectedStoreIdentity: body.expectedStoreIdentity }),
      }) }
    },
    'project.editableSnapshots.selectedPosters': async ({ params, body }) => {
      if (studio()?.snapshotPosterSelectionSupported !== true) {
        throw new BlenderError('UI_HOST_API_STALE', 'Update and restart the Host to export selected posters; no snapshot was prepared.')
      }
      if (body.imageJobIds !== undefined && studio().snapshotImagesSupported !== true)
        throw new BlenderError('UI_HOST_API_STALE', 'Update the Host to include still images; no snapshot was prepared.')
      if (body.preview !== undefined && studio().snapshotPreviewsSupported !== true)
        throw new BlenderError('UI_HOST_API_STALE', 'Update the Host to include a saved preview.')
      if (Object.hasOwn(body, 'includePosters') || Object.hasOwn(body, 'posterDigest')) {
        throw new BlenderError('SNAPSHOT_REQUEST_INVALID', 'posterSelection cannot be combined with includePosters or posterDigest.')
      }
      if (!Object.hasOwn(body, 'posterSelection')) {
        throw new BlenderError('SNAPSHOT_REQUEST_INVALID', 'The selected-posters route requires posterSelection.')
      }
      const allowed = new Set(['requestId', 'revision', 'videoJobId', 'imageJobIds', 'preview', 'posterSelection', 'expectedStoreIdentity'])
      const unexpected = Object.keys(body).find(key => !allowed.has(key))
      if (unexpected !== undefined) {
        throw new BlenderError('SNAPSHOT_REQUEST_INVALID', `Unexpected field "${unexpected}" in selected-posters request.`)
      }
      return { snapshot: await snapshotStudio('exportEditableSnapshot').exportEditableSnapshot({
        projectId: params.projectId, requestId: body.requestId, revision: body.revision,
        posterSelection: body.posterSelection,
        ...(body.videoJobId == null ? {} : { videoJobId: body.videoJobId }),
        ...(body.imageJobIds === undefined ? {} : { imageJobIds: body.imageJobIds }),
        ...(body.preview === undefined ? {} : { preview: body.preview }),
        ...(body.expectedStoreIdentity === undefined ? {} : { expectedStoreIdentity: body.expectedStoreIdentity }),
      }) }
    },
    'project.editableSnapshots.get': async ({ params }) => ({ snapshot: await snapshotStudio('getEditableSnapshot').getEditableSnapshot(params) }),
    'project.editableSnapshots.cancel': async ({ params, body }) => ({ snapshot: await snapshotStudio('cancelEditableSnapshot').cancelEditableSnapshot({ ...params,
      ...(body.expectedStoreIdentity === undefined ? {} : { expectedStoreIdentity: body.expectedStoreIdentity }) }) }),
    'project.editableSnapshots.download': async ({ params, query, signal }) => snapshotStudio('openEditableSnapshot').openEditableSnapshot({ ...params, signal,
      ...(query?.storeIdentity === undefined ? {} : { expectedStoreIdentity: query.storeIdentity }) }),
    'project.job.video': async ({ params, query, signal }) => snapshotStudio('openRenderVideo').openRenderVideo({ ...params, signal,
      revision: query.revision, sha256: query.sha256, expectedStoreIdentity: query.storeIdentity }),
    'project.job.frame': async ({ params, query, signal }) => snapshotStudio('openRenderFrame').openRenderFrame({ ...params, signal,
      revision: query.revision, sha256: query.sha256, expectedStoreIdentity: query.storeIdentity }),
    'project.posters.list': async ({ params, query }) => snapshotStudio('listPosters').listPosters({
      projectId: params.projectId,
      ...(query?.revision ? { revision: query.revision } : {}),
    }),
    'project.posters.compose': async ({ params, body, signal }) => {
      if (studio()?.posterComposeSupported !== true || typeof studio()?.composePoster !== 'function') {
        throw new BlenderError('UI_HOST_API_STALE', 'Update the Host to compose posters.')
      }
      return studio().composePoster({ ...(body ?? {}), projectId: params.projectId }, { signal })
    },
    'project.posters.download': async ({ params, query, signal }) => snapshotStudio('openPoster').openPoster({
      projectId: params.projectId,
      posterId: params.posterId,
      revision: query?.revision,
      sha256: query?.sha256,
      expectedStoreIdentity: query?.storeIdentity,
      signal,
    }),
    'project.motionPreview.create': async ({ params, body, signal }) => ({ preview: await snapshotStudio('previewMotion').previewMotion({
      projectId: params.projectId, baseRevision: body.baseRevision, projectsRoot: body.projectsRoot, sourceCameraId: body.sourceCameraId,
      seconds: body.seconds, fraction: body.fraction, direction: body.direction, entityIds: body.entityIds,
      allowRangeExtension: body.allowRangeExtension, signal }) }),
    'project.motionPreview.video': async ({ params, signal }) => snapshotStudio('openMotionPreview').openMotionPreview({ projectId: params.projectId, id: params.candidateId, signal }),
    'project.motionPreview.save': async ({ params, body }) => ({ saved: await snapshotStudio('saveMotionPreview').saveMotionPreview({
      projectId: params.projectId, id: params.candidateId, intentSha256: body.intentSha256, projectsRoot: body.projectsRoot }) }),
    'project.motionPreview.discard': async ({ params }) => snapshotStudio('discardMotionPreview').discardMotionPreview({ projectId: params.projectId, id: params.candidateId }),
    /** SPEC §14.4 `blenderSettings.getCapabilities`; M0's route, unchanged in shape. */
    capabilities: async ({ query }) => {
      const refresh = query.refresh === '1'
      try {
        const data = await studio().describeCapabilities({ refresh })
        return { card: buildSettingsCard(data), data }
      } catch (cause) {
        // A probe failure is still structured, so the card renders the reason
        // instead of the browser showing a transport error. M0 behaviour, kept:
        // a Blender-less machine is a normal state, not an error page.
        const error = cause instanceof BlenderError
          ? cause
          : new BlenderError(
            BlenderErrorCode.CAPABILITY_PROBE_FAILED,
            cause instanceof Error ? cause.message : String(cause),
          )
        return { card: null, data: null, error: error.toJSON() }
      }
    },

    /**
     * The shareable diagnostic bundle (ledger C10).
     *
     * IT PROBES BLENDER, AND THAT IS THE POINT. The first question a maintainer asks about a report is
     * "does Blender work on that machine", and a bundle that answered "not probed" would send the
     * conversation back to the user. The probe is the same one the settings card already makes
     * (coalesced, cached for `capabilitiesCacheMs`), and a FAILED probe is a structured value here
     * rather than an error page — a machine without Blender is exactly the machine whose bundle
     * somebody is about to send.
     *
     * `config` IS AN ALLOWLIST. Every key below is named on purpose. A spread would publish whatever
     * configuration key is added next, and a diagnostic bundle is the last place that should happen.
     */
    diagnostics: async () => {
      let capabilities = null
      let probeError = null
      try {
        capabilities = await studio().describeCapabilities({})
      } catch (cause) {
        const error = cause instanceof BlenderError
          ? cause
          : new BlenderError(
            BlenderErrorCode.CAPABILITY_PROBE_FAILED,
            cause instanceof Error ? cause.message : String(cause),
          )
        probeError = { code: error.code ?? BlenderErrorCode.CAPABILITY_PROBE_FAILED, message: error.message ?? '' }
      }

      const listed = await studio().listProjects()
      const projects = []
      const failures = []
      for (const record of listed.projects) {
        const jobs = await studio().listJobs({ projectId: record.projectId })
        const byStatus = {}
        for (const job of jobs.jobs) byStatus[job.status] = (byStatus[job.status] ?? 0) + 1
        const failed = jobs.jobs.filter(job => job.status === 'failed').slice(-DIAGNOSTICS_JOB_LIMIT)
        for (const job of failed) {
          failures.push({
            projectId: record.projectId,
            jobId: job.jobId,
            type: job.type ?? null,
            errorCode: job.errorCode ?? null,
            message: job.error ?? null,
            frames: job.frames ?? null,
            updatedAt: job.updatedAt ?? null,
          })
        }
        projects.push({
          projectId: record.projectId,
          title: record.title ?? null,
          currentRevision: record.currentRevision ?? null,
          revisionCount: record.revisionCount ?? 0,
          updatedAt: record.updatedAt ?? null,
          jobs: {
            total: jobs.jobs.length,
            byStatus,
            unfinished: jobs.unfinished?.length ?? 0,
            recoveryFindings: jobs.recovery?.length ?? 0,
            recent: jobs.jobs.slice(-DIAGNOSTICS_JOB_LIMIT).map(job => ({
              jobId: job.jobId,
              type: job.type ?? null,
              status: job.status,
              revision: job.revision ?? null,
              frames: job.frames ?? null,
              errorCode: job.errorCode ?? null,
              updatedAt: job.updatedAt ?? null,
            })),
          },
        })
      }

      // The Host projects its own configuration (the keys are declared there, and this half's schema
      // declares none of them), and the same projection supplies the workspace root below — one read,
      // so the two fields cannot disagree about where this deployment keeps its state.
      const projected = studio().describeConfiguration?.() ?? {}

      return buildDiagnosticsBundle({
        generatedAt: new Date().toISOString(),
        product: { name: 'DeepBlend Studio', version: studio().productVersion?.() ?? null, hostApiVersion: HOST_API_VERSION },
        environment: { node: process.version, platform: process.platform, arch: process.arch, home: homedir() },
        blender: {
          probed: true,
          note: 'Blender was probed for this export (the same probe the settings card makes).',
          capabilities,
          error: probeError,
        },
        config: projected,
        store: { projectsRoot: listed.projectsRoot ?? null, workspaceRoot: projected.workspaceRoot ?? null, projects },
        failures,
        notes: [
          `jobs per project are capped at ${DIAGNOSTICS_JOB_LIMIT}`,
          `failures are capped at ${DIAGNOSTICS_FAILURE_LIMIT}`,
        ],
      })
    },

    /** Everything the panel needs to render itself from scratch, in one request. */
    state: async ({ query, request }) => {
      const listed = await studio().listProjects()
      let editableSnapshotAvailability = { available: true }
      try { assertSnapshotHttpRequest(request ?? {}) } catch { editableSnapshotAvailability = { available: false, reason: 'local-only' } }
      const projectId = query.projectId ?? listed.projects.find(project => !project.creationPending)?.projectId ?? null
      const creationPending = listed.projects.some(project => project.projectId === projectId && project.creationPending)
      return {
        panelId: UI_PANEL_ID,
        recipeCatalog: studio().listRecipes?.() ?? { recipes: [], errors: [] },
        projects: listed.projects.map(record => buildProjectView(record)),
        projectsRoot: listed.projectsRoot,
        storeIdentity: listed.storeIdentity ?? null,
        projectStorage: typeof studio().getProjectStorage === 'function' ? studio().getProjectStorage() : null,
        editableSnapshotProtocol: studio().editableSnapshotProtocol === 1 && typeof studio().exportEditableSnapshot === 'function'
          && typeof studio().getEditableSnapshot === 'function' && typeof studio().cancelEditableSnapshot === 'function'
          && typeof studio().openEditableSnapshot === 'function' ? 1 : null,
        editableSnapshotAvailability,
        snapshotImagesSupported: studio().snapshotImagesSupported === true,
        snapshotPreviewsSupported: studio().snapshotPreviewsSupported === true,
        snapshotPosterSelectionSupported: studio().snapshotPosterSelectionSupported === true
          && typeof studio().exportEditableSnapshot === 'function'
          && typeof studio().getEditableSnapshot === 'function'
          && typeof studio().cancelEditableSnapshot === 'function'
          && typeof studio().openEditableSnapshot === 'function',
        renderVideoDownloadSupported: typeof studio().openRenderVideo === 'function',
        renderFrameDownloadSupported: typeof studio().openRenderFrame === 'function',
        selectedReviewViewsSupported: typeof studio().visualReviewSelectedViews === 'function',
        photographyBoundaryReuseSupported: typeof studio().planPhotographyReuse === 'function',
        stillDeliveryPresetSupported: studio().stillDeliveryPresetSupported === true,
        videoDeliveryPresetSupported: studio().videoDeliveryPresetSupported === true,
        deliveryAspectPresetSupported: studio().deliveryAspectPresetSupported === true,
        stillImageDeliverySupported: studio().stillImageDeliverySupported === true,
        posterComposeSupported: studio().posterComposeSupported === true && typeof studio().composePoster === 'function',
        motionPreviewSupported: typeof studio().previewMotion === 'function' && typeof studio().openMotionPreview === 'function'
          && typeof studio().saveMotionPreview === 'function' && typeof studio().discardMotionPreview === 'function',
        imageInputProbeSupported: typeof studio().probeImageInput === 'function',
        creationRequestProtocol: studio().creationRequestProtocol ?? null,
        previewCameraSelectionSupported: studio().previewCameraSelectionSupported === true,
        cameraTargetResetSupported: studio().cameraTargetResetSupported === true,
        assemblyPlacementSupported: studio().assemblyPlacementSupported === true,
        cameraFitSupported: studio().cameraFitSupported === true && typeof studio().fitCamera === 'function',
        halfLapPreviewSupported: editableSnapshotAvailability.available && studio().halfLapPreviewSupported === true
          && typeof studio().previewHalfLap === 'function',
        timberUvPreviewSupported: editableSnapshotAvailability.available && studio().timberUvPreviewSupported === true
          && typeof studio().previewTimberUv === 'function',
        selected: projectId === null || creationPending
          ? null
          : await buildProjectState(studio(), projectId, query.revision ?? undefined, approvalThreshold()),
      }
    },

    'recipes.list': async () => studio().listRecipes(),
    'recipes.preview': async ({ params, query }) => studio().readRecipePreview({ id: params.recipeId, version: params.version, digest: query.digest }),

    'projects.list': async () => {
      const listed = await studio().listProjects()
      return { projects: listed.projects.map(record => buildProjectView(record)), projectsRoot: listed.projectsRoot, storeIdentity: listed.storeIdentity ?? null }
    },

    'projects.create': async ({ body }) => {
      if (body.creationKey !== undefined && studio().creationRequestProtocol !== CREATION_REQUEST_VERSION) {
        throw new BlenderError('UI_HOST_API_STALE', 'The running Host does not support creation recovery. Restart the profile with the updated DeepBlend packages before retrying.')
      }
      if (body.previewCameraId !== undefined && studio().previewCameraSelectionSupported !== true) {
        throw new BlenderError('UI_HOST_API_STALE', 'Update the Host to select a camera when saving a preview.')
      }
      const created = await studio().createProject({
        title: body.title,
        goal: body.goal,
        sceneSpec: body.sceneSpec,
        recipe: body.recipe,
        projectId: body.projectId,
        creationKey: body.creationKey,
        ...(body.previewCameraId === undefined ? {} : { previewCameraId: body.previewCameraId }),
        saveCheckpoint: true,
        renderPreview: body.renderPreview === true,
      })
      return { project: created }
    },

    'project.overview': async ({ params, query }) => buildProjectState(studio(), params.projectId, query.revision, approvalThreshold()),

    'project.scene': async ({ params, query, signal }) => {
      let geometry
      if (query.geometryEntityId !== undefined || query.geometryFrame !== undefined) {
        if (typeof query.revision !== 'string' || !query.revision || !/^\d+$/.test(query.geometryFrame ?? '')) {
          throw new BlenderError(BlenderErrorCode.SCRIPT_ERROR, 'Native measurement requires a saved revision, one entity and an explicit integer frame.')
        }
        geometry = { entityIds: [query.geometryEntityId], frame: Number(query.geometryFrame) }
        validateGeometrySelection({ ...geometry, checkpointSha256: '0'.repeat(64) })
      }
      const detail = await studio().getScene(params.projectId, { revision: query.revision, full: true,
        ...(geometry ? { geometry, signal } : {}) })
      if (geometry) {
        const receipt = detail.geometryInspection
        if (!receipt || receipt.schemaVersion !== 'deepblend.scene-geometry/v1' || receipt.projectId !== params.projectId ||
            receipt.sourceRevision !== query.revision || receipt.sourceRevision !== detail.revision || receipt.sourceDigest !== detail.digest || receipt.sourceUnchanged !== true) {
          throw new BlenderError('UI_HOST_API_STALE', 'The Host did not return native measurements for this saved source. Update DeepBlend before measuring.')
        }
        verifyGeometryReport({ frame: receipt.frame, blenderVersion: receipt.blenderVersion, objects: receipt.objects, schemaVersion: 'deepblend.geometry-inspection/v1',
          checkpointSha256: receipt.sourceCheckpointSha256, checkpointUnchanged: receipt.sourceUnchanged },
          { ...geometry, checkpointSha256: receipt.sourceCheckpointSha256 })
      }
      return {
        projectId: params.projectId,
        revision: detail.revision,
        digest: detail.digest,
        assemblyPlacement: detail.assemblyPlacement ?? null,
        ...(geometry ? { geometryInspection: detail.geometryInspection } : {}),
        scene: buildSceneTree(detail.spec, {
          revision: detail.revision,
          digest: detail.digest,
          compiled: detail.compiledSpec ?? null,
          assetParts: detail.assetParts ?? [],
        }),
      }
    },

    'project.revisions': async ({ params }) => {
      const project = await studio().getProject(params.projectId)
      return { projectId: params.projectId, currentRevision: project.currentRevision ?? null, revisions: project.revisions }
    },

    'project.revision': async ({ params }) => {
      const detail = await studio().getRevisionDetail({ projectId: params.projectId, revision: params.revision })
      return { detail }
    },

    'project.diff': async ({ params, query }) => {
      const pair = await studio().readRevisionPair({ projectId: params.projectId, from: query.from, to: query.to })
      return {
        fromRevision: pair.fromRevision,
        toRevision: pair.toRevision,
        diff: buildRevisionDiff(pair.from, pair.to, { fromRevision: pair.fromRevision, toRevision: pair.toRevision }),
      }
    },

    'project.qa': async ({ params, query }) => {
      const record = await studio().getQaRecord({ projectId: params.projectId, revision: query.revision })
      return {
        qa: buildQaView({
          projectId: record.projectId,
          revision: record.revision,
          validation: record.validation,
          review: record.review,
        }),
        reviewCount: record.reviewCount,
        reviewArtifact: record.reviewArtifact,
      }
    },

    'project.previews': async ({ params }) => {
      const sets = await studio().listPreviewSets({ projectId: params.projectId })
      return { previews: sets, artifactBase: `${UI_ROUTE_PREFIX}/artifacts/${encodeURIComponent(params.projectId)}/` }
    },

    'project.preview': async ({ params, body, signal }) => {
      if (body.mode !== undefined) {
        const version = studio()?.hostApiVersion?.()
        if (!Number.isFinite(version) || version < 6) throw new BlenderError('UI_HOST_API_STALE', 'Fixed-view inspections require Blender Host API 6 or newer. Restart the Host.')
        if (!['beauty', 'clay'].includes(body.mode)) throw new BlenderError(BlenderErrorCode.SCENE_PATCH_INVALID, 'Unknown inspection mode.')
        requiredRevision(body.revision)
      }
      // `renderViews` answers with the rendered PNG bytes in `pngs`, which is not
      // lossless JSON and is not what the browser needs: the panel displays the
      // images through the artifact route, so the response carries the paths,
      // the measurements and the warnings — never the buffers.
      const result = await studio().renderViews({
        projectId: params.projectId,
        revision: body.revision,
        ...(body.mode === undefined ? {} : { mode: body.mode }),
        ...(body.views === undefined ? {} : { views: Array.isArray(body.views) ? body.views.map(view => ({ id: view?.id, cameraId: view?.cameraId, frame: view?.frame })) : body.views }),
        signal,
        samples: numberOrUndefined(body.samples),
        maxViews: numberOrUndefined(body.maxViews),
        reason: body.reason ?? 'preview rendered from the workbench UI',
      })
      return {
        preview: {
          projectId: params.projectId,
          ...(result.mode ? { mode: result.mode } : {}),
          ...(result.sourceRevision ? { sourceRevision: result.sourceRevision } : {}),
          ...(result.sourceDigest ? { sourceDigest: result.sourceDigest } : {}),
          revision: result.revision ?? body.revision ?? null,
          digest: result.digest ?? null,
          profile: result.profile ?? null,
          artifacts: result.artifacts ?? [],
          // The pair the panel compares: the sheet this render composed and the one
          // the previous render left behind (no `pngs` — the browser displays images
          // through the artifact route, never as a JSON body).
          sheets: result.previewSheets ?? null,
          views: (result.views ?? []).map(view => ({
            viewId: view.viewId,
            role: view.role ?? null,
            cameraId: view.cameraId ?? null,
            frame: view.frame ?? null,
            path: view.path ?? null,
            caption: view.caption ?? null,
          })),
          warnings: result.warnings ?? [],
          durationMs: result.durationMs ?? null,
        },
      }
    },

    'project.referenceImage.upload': async ({ params, query, request }) => studio().uploadReferenceImage({
      projectId: params.projectId, name: query.name, mediaType: request?.headers?.['content-type'], stream: request,
    }),

    'project.assets.list': async ({ params, query }) => assetStudio('listAssets').listAssets({
      projectId: params.projectId, ...(query.revision ? { revision: requiredRevision(query.revision) } : {}),
    }),
    'project.assets.upload': async ({ params, query, request, signal }) => assetStudio('uploadAsset').uploadAsset({
      projectId: params.projectId, name: query.name, mediaType: request?.headers?.['content-type'],
      ...(query.license === undefined ? {} : { license: query.license }), stream: request, signal,
    }),
    'project.assetUploads.create': async ({ params, body, signal }) => assetStudio('createAssetUpload').createAssetUpload({
      projectId: params.projectId, entrypoint: body.entrypoint,
      files: Array.isArray(body.files) ? body.files.map(file => ({ path: file?.path, bytes: file?.bytes })) : body.files,
      ...(body.license === undefined ? {} : { license: body.license }), signal,
    }),
    'project.assetUploads.get': async ({ params }) => assetStudio('getAssetUpload').getAssetUpload({
      projectId: params.projectId, uploadId: params.uploadId,
    }),
    'project.assetUploads.file': async ({ params, request, signal }) => assetStudio('uploadAssetFile').uploadAssetFile({
      projectId: params.projectId, uploadId: params.uploadId, fileId: params.fileId, stream: request, signal,
    }),
    'project.assetUploads.complete': async ({ params, signal }) => assetStudio('completeAssetUpload').completeAssetUpload({
      projectId: params.projectId, uploadId: params.uploadId, signal,
    }),
    'project.assetUploads.cancel': async ({ params }) => assetStudio('cancelAssetUpload').cancelAssetUpload({
      projectId: params.projectId, uploadId: params.uploadId,
    }),
    'project.assets.preview': async ({ params, body, signal }) => assetStudio('previewAsset').previewAsset({
      projectId: params.projectId, assetId: params.assetId, sha256: body.sha256, assetPath: body.assetPath, signal,
    }),

    'project.photographyReuse': async ({ params, body, signal }) => {
      const plan = await snapshotStudio('planPhotographyReuse').planPhotographyReuse({ ...body, projectId: params.projectId, signal })
      return { plan }
    },

    'project.review': async ({ params, body }) => {
      const revision = requiredRevision(body.revision)
      if (body.views !== undefined && (!/^[a-f0-9]{64}$/.test(body.expectedStoreIdentity ?? '') || !/^[a-f0-9]{64}$/.test(body.expectedDigest ?? ''))) {
        throw new BlenderError(BlenderErrorCode.REVISION_CONFLICT, 'Refresh the saved project source before reviewing selected cameras.')
      }
      const result = body.views === undefined
        ? await studio().visualReview({ projectId: params.projectId, revision, consultReviewer: true, width: 640, height: 480, samples: 16 })
        : await snapshotStudio('visualReviewSelectedViews').visualReviewSelectedViews({ projectId: params.projectId, revision, views: body.views,
          expectedStoreIdentity: body.expectedStoreIdentity, expectedDigest: body.expectedDigest, consultReviewer: true })
      return { revision: result.revision ?? revision,
        review: buildQaView({ projectId: params.projectId, revision, review: result }).visual }
    },

    'project.autofix': async ({ params, body }) => {
      const revision = requiredRevision(body.revision)
      const maxIterations = body.maxIterations ?? 1
      if (!Number.isInteger(maxIterations) || maxIterations < 1 || maxIterations > 3) {
        throw new BlenderError(BlenderErrorCode.SCENE_PATCH_INVALID, 'maxIterations must be an integer from 1 to 3.')
      }
      return { run: await studio().visualLoop({ projectId: params.projectId, revision, autoFix: true,
        maxIterations, width: 640, height: 480, samples: 16 }) }
    },

    'project.patch': async ({ params, body }) => {
      // The patch is passed through verbatim: the Host validates it against the
      // ScenePatch schema and the base revision, and it is the only writer.
      const host = studio()
      if (body.expectedStoreIdentity !== undefined) {
        const listed = await host.listProjects()
        if (!/^[a-f0-9]{64}$/.test(body.expectedStoreIdentity) || body.expectedStoreIdentity !== listed.storeIdentity)
          throw new BlenderError(BlenderErrorCode.REVISION_CONFLICT, 'The active project store changed; no patch was applied.')
      }
      const patch = { ...(body.patch ?? body), projectId: params.projectId }
      const expectedSpecHash = body.patch === undefined ? undefined : body.expectedSpecHash
      if (expectedSpecHash !== undefined && (typeof expectedSpecHash !== 'string' || !/^[a-f0-9]{64}$/.test(expectedSpecHash))) {
        throw new BlenderError(BlenderErrorCode.SCENE_PATCH_INVALID, 'The draft inspection hash is invalid.')
      }
      const result = await host.applyScenePatch({ ...patch, ...(expectedSpecHash === undefined ? {} : { expectedSpecHash }) })
      return { revision: result }
    },

    'project.halfLap.preview': async ({ params, body, signal }) => ({
      preview: await snapshotStudio('previewHalfLap').previewHalfLap({
        patch: { ...body.patch, projectId: params.projectId }, expectedDigest: body.expectedDigest,
        expectedStoreIdentity: body.expectedStoreIdentity, signal,
      }),
    }),

    'project.timberUv.preview': async ({ params, body, signal }) => ({
      preview: await snapshotStudio('previewTimberUv').previewTimberUv({
        patch: { ...body.patch, projectId: params.projectId }, cameraId: body.cameraId,
        expectedDigest: body.expectedDigest, expectedStoreIdentity: body.expectedStoreIdentity, signal,
      }),
    }),

    'project.recipeParameters': async ({ params, query }) => {
      if (studio().recipeParameterEditingSupported !== true) throw new BlenderError('UI_HOST_API_STALE', 'Update the Host to edit assembly dimensions')
      return studio().getRecipeParameters(params.projectId, { revision: query.revision })
    },
    'project.recipeParameters.update': async ({ params, body }) => {
      if (studio().recipeParameterEditingSupported !== true) throw new BlenderError('UI_HOST_API_STALE', 'Update the Host to edit assembly dimensions')
      if (body.previewCameraId !== undefined && studio().previewCameraSelectionSupported !== true) {
        throw new BlenderError('UI_HOST_API_STALE', 'Update the Host to select a camera when saving a preview.')
      }
      return { revision: await studio().updateRecipeParameters({ ...body, projectId: params.projectId,
        saveCheckpoint: true, renderPreview: true }) }
    },
    'project.surfacePlacement': async ({ params, body, signal }) => {
      if (studio().assemblyPlacementSupported !== true || typeof studio().placeOnSurface !== 'function') throw new BlenderError('UI_HOST_API_STALE', 'Update the Host to place the complete lamp')
      return { revision: await studio().placeOnSurface({ ...body, projectId: params.projectId, renderPreview: true, signal }) }
    },
    'project.cameraFit': async ({ params, body, signal }) => {
      if (studio().cameraFitSupported !== true || typeof studio().fitCamera !== 'function') throw new BlenderError('UI_HOST_API_STALE', 'Update the Host to save a complete view')
      return { revision: await studio().fitCamera({ ...body, projectId: params.projectId, renderPreview: true, signal }) }
    },

    'project.restore': async ({ params, body }) => {
      const result = await studio().restoreRevision({
        projectId: params.projectId,
        revision: body.revision,
        expectedCurrentRevision: body.expectedCurrentRevision,
        reason: body.reason ?? 'restored from the workbench UI',
        actor: body.actor ?? 'ui',
      })
      return { revision: result }
    },

    'project.jobs': async ({ params }) => {
      const jobs = await studio().listJobs({ projectId: params.projectId })
      return {
        projectId: params.projectId,
        jobs: jobs.jobs.map(job => buildJobView(job, { threshold: approvalThreshold() })),
        unfinished: jobs.unfinished,
        recovery: jobs.recovery,
      }
    },

    'project.job': async ({ params }) => {
      const job = await studio().getJob({ projectId: params.projectId, jobId: params.jobId })
      return { job: buildJobView(job.renderJob ?? job, { threshold: approvalThreshold() }) }
    },

    'project.job.cancel': async ({ params, body }) => {
      const result = await studio().cancelJob({
        projectId: params.projectId,
        jobId: params.jobId,
        reason: body.reason ?? 'cancelled from the workbench UI',
      })
      return { cancelled: result }
    },

    'project.render': async ({ params, body }) => {
      const resumeJobId = typeof body.resumeJobId === 'string' && body.resumeJobId.length > 0 ? body.resumeJobId : null
      if (resumeJobId === null && body.stillPreset !== undefined && studio().stillDeliveryPresetSupported !== true)
        throw new BlenderError('UI_HOST_API_STALE', 'Update the Host to render with a still preset; nothing was started.')
      if (resumeJobId === null && body.videoPreset !== undefined && studio().videoDeliveryPresetSupported !== true)
        throw new BlenderError('UI_HOST_API_STALE', 'Update the Host to render with a video size preset; nothing was started.')
      if (resumeJobId === null && body.deliveryKind !== undefined && studio().stillImageDeliverySupported !== true)
        throw new BlenderError('UI_HOST_API_STALE', 'Update the Host to deliver a still image; nothing was started.')
      const request = {
        projectId: params.projectId,
        revision: body.revision,
        frameStart: numberOrUndefined(body.frameStart),
        frameEnd: numberOrUndefined(body.frameEnd),
        samples: numberOrUndefined(body.samples),
        // Keep the HTTP field stable while using the Host's actual parameter.
        profileName: body.profile,
        ...(body.stillPreset === undefined ? {} : { stillPreset: body.stillPreset }),
        ...(body.videoPreset === undefined ? {} : { videoPreset: body.videoPreset }),
        ...(body.deliveryKind === undefined ? {} : { deliveryKind: body.deliveryKind }),
        ...(body.cameraId === undefined ? {} : { cameraId: body.cameraId }),
        reason: body.reason ?? 'started from the workbench UI',
      }
      // A resume is a different host entry point, and the UI must not have to
      // know which one to call: `resumeJobId` is the caller's whole intent.
      //
      // The parameter names differ on purpose on the two sides of the boundary —
      // the tool/UI vocabulary says `resumeJobId` because that is what it MEANS,
      // while `resumeRenderJob` takes `jobId` because that is what it USES. The
      // mapping is therefore here, in one place, and asserted by the plane suite:
      // passing `resumeJobId` straight through reads as a missing job id at the
      // host, which a user would see as "RENDER_JOB_NOT_FOUND" on a job that is
      // sitting right there in the panel.
      const result = resumeJobId === null
        ? await studio().startFinalRender(request)
        : await studio().resumeRenderJob({ projectId: params.projectId, jobId: resumeJobId })
      return { job: result, resumed: resumeJobId !== null }
    },
  }
}

/**
 * One project's whole panel state: summary, scene, revisions, jobs and QA.
 *
 * Assembled from separate Host reads rather than from a Host-side aggregate, so
 * each answer is the same one the corresponding tool would get.
 *
 * @param {any} studio
 * @param {string} projectId
 * @param {string|undefined} revision
 * @param {number} threshold
 * @returns {Promise<Record<string, unknown>>}
 */
async function buildProjectState(studio, projectId, revision, threshold) {
  const overview = await studio.getProject(projectId, revision === undefined ? {} : { revision })
  const listed = await studio.listProjects()
  const record = listed.projects.find(entry => entry.projectId === projectId) ?? null
  const requested = revision ?? overview.currentRevision
  // `full: true` is load-bearing. `getScene` returns a DIGEST by default (the
  // model-facing rule: do not spend context on a document nobody asked for), and
  // buildSceneTree fed with a digest renders an empty tree — a silent wrong
  // answer, "this project has 0 entities", for a project with 17 of them. The
  // workbench asks for the document because the Scene Tree IS the document.
  const scene = await studio.getScene(projectId, { revision: requested, full: true })
  const jobs = await studio.listJobs({ projectId })
  const qa = await studio.getQaRecord({ projectId, revision: scene.revision })
  let recipeParameters = null
  if (studio.recipeParameterEditingSupported === true) {
    try { recipeParameters = await studio.getRecipeParameters(projectId, { revision: scene.revision }) }
    catch (error) { recipeParameters = { projectId, revision: scene.revision, available: false,
      error: { code: error.code ?? 'RECIPE_LOCK_INVALID', message: error.message } } }
  }
  return {
    recipeParameters,
    project: buildProjectView({
      projectId,
      title: overview.title,
      goal: scene.spec?.project?.goal ?? '',
      currentRevision: overview.currentRevision,
      revisionCount: overview.revisionCount,
      createdAt: record?.createdAt ?? null,
      updatedAt: record?.updatedAt ?? null,
    }, { sceneSummary: overview.scene ?? null, jobs: jobs.jobs }),
    // The revision everything below was read at: the scene's own answer, so the
    // panel can never label one revision's tree with another revision's id.
    currentRevision: scene.revision,
    scene: buildSceneTree(scene.spec, {
      revision: scene.revision,
      digest: scene.digest,
      compiled: scene.compiledSpec ?? null,
      assetParts: scene.assetParts ?? [],
    }),
    revisions: overview.revisions ?? [],
    posters: typeof studio.listPosters === 'function' ? (await studio.listPosters({ projectId })).posters : [],
    jobs: jobs.jobs.map(job => buildJobView(job, { threshold })),
    unfinishedJobs: jobs.unfinished,
    qa: buildQaView({
      projectId,
      revision: qa.revision,
      validation: qa.validation,
      review: qa.review,
    }),
  }
}

/** A query/body value that is a finite number, or undefined. @param {unknown} value */
function numberOrUndefined(value) {
  if (value === undefined || value === null || value === '') return undefined
  const parsed = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(parsed) ? parsed : undefined
}

/**
 * Build the settings-card view model from canonical capabilities.
 *
 * Re-exported from the contracts package because the card is a view model, and
 * this repository has paid five times for one vocabulary written twice (D38,
 * D43, D57, D60) — the sixth copy is the one nobody runs.
 *
 * @param {Record<string, any>} data
 * @returns {Record<string, unknown>}
 */
export { buildSettingsCard }

function requiredRevision(value) {
  if (typeof value !== 'string' || !/^r[0-9]+$/.test(value)) {
    throw new BlenderError(BlenderErrorCode.SCENE_PATCH_INVALID, 'Select a saved revision before reviewing it.')
  }
  return value
}
