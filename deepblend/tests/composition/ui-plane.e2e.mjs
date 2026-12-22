#!/usr/bin/env node
/**
 * The workbench UI's two planes, mounted and driven — no browser, no Blender.
 *
 * WHAT THIS SUITE UNIQUELY PROVES
 * -------------------------------
 *  1. **The route set is closed.** The Host half's handler table is exactly the
 *     route table in the contracts package, in both directions. A handler with no
 *     route would be a capability nobody listed; a route with no handler would be
 *     a promise the runtime cannot keep.
 *  2. **Every request goes through `blenderStudio`.** The handlers are driven
 *     against a recording stub of the facade, and each route's call is asserted
 *     against the method it is allowed to use — reads for GET, and exactly one
 *     named write for each POST. That is SPEC §20 M4's 「所有写操作经过 Host」 as a
 *     test rather than a sentence.
 *  3. **The module has no execution path.** The UI host source is asserted to
 *     import no filesystem and no process module, so 「浏览器不直接启动 Blender」
 *     cannot be broken by an edit that merely looks like a helper.
 *  4. **The client bundle registers a closed seat table** — loaded here for real,
 *     through the same `window.__ModuleLoader__.load` contract the browser uses,
 *     with a recording Slot registry. Every DeepBlend tool with a card is checked
 *     against the tools the preset actually registers, so the two lists cannot
 *     drift apart.
 *
 * The browser-side half of the acceptance (a real page, a real render, a real
 * refresh) is `deepblend/tests/e2e/ui.e2e.mjs`. This file is what runs everywhere,
 * including on a machine with no Blender.
 *
 * Run standalone: `node deepblend/tests/composition/ui-plane.e2e.mjs`
 * Run all:        `node deepblend/tests/run.mjs` (as a test) / `run-all.sh`
 */

import { ownerHttpContext } from '../lib/http-owner.mjs'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { Readable, Writable } from 'node:stream'

import {
  UI_PANEL_ID,
  HOST_API_VERSION,
  UI_ROUTES,
  UI_ROUTE_PREFIX,
  UI_TOOL_CARD_KEYS,
  buildSettingsCard,
} from '@deepblend/dsh-blender-contracts'
import { BlenderError, BlenderErrorCode } from '@deepblend/dsh-blender-contracts'

import { importDsh } from '../lib/dsh-deployment.mjs'
import { loadClientBundle as sharedLoadClientBundle, mountClient } from '../lib/client-bundle.mjs'

/** The harness's OWN lossless-JSON rule, imported rather than reimplemented (M2.2). */
const { isJsonValue } = await importDsh('dsh-util-values')

const HERE = import.meta.dirname
const PROJECT_ROOT = resolve(HERE, '..', '..', '..')
const UI_PACKAGE = join(PROJECT_ROOT, 'packages', 'deepblend', 'ui')
const RECIPE_DIGEST = 'a'.repeat(64)
const RECIPE_PREVIEW_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const RECIPE = {
  id: 'deepblend.example', version: '1.0.0', digest: RECIPE_DIGEST,
  title: 'Example product', description: 'A validated local product recipe',
  author: { name: 'Example author' }, license: 'MIT', source: { url: 'https://example.com/recipe' },
  previewUrl: `/deepblend/recipes/deepblend.example/1.0.0/preview?digest=${RECIPE_DIGEST}`,
  parameters: [
    { id: 'main-color', type: 'color', title: 'Color', default: [0.2, 0.3, 0.4], bindings: [{ kind: 'material', materialId: 'finish', property: 'baseColor' }] },
    { id: 'roughness', type: 'number', title: 'Roughness', default: 0.3, minimum: 0.1, maximum: 0.6, bindings: [{ kind: 'material', materialId: 'finish', property: 'roughness' }] },
  ],
}
const RECIPE_ERRORS = [{ package: 'invalid-example', code: 'RECIPE_HASH_MISMATCH', message: 'The local package changed' }]

const results = []
function check(name, ok, detail) {
  results.push({ name, ok })
  console.log(`[${ok ? 'PASS' : 'FAIL'}] ${name}${detail === undefined ? '' : ` — ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`}`)
}

// ---------------------------------------------------------------------------
// A recording stand-in for the authoritative facade
// ---------------------------------------------------------------------------

/** The methods a GET route may call. Reading is not writing, and both are named. */
const READ_METHODS = new Set([
  'describeCapabilities', 'listProjects', 'getProject', 'getScene', 'getRevisionDetail',
  'readRevisionPair', 'getQaRecord', 'listPreviewSets', 'readArtifact', 'listJobs', 'getJob',
  // Not studio state: the product's own version and its own configuration projection, both of which
  // the diagnostics route reports. The HOST reads the manifest and names the config keys because the
  // UI half may do neither (asserted further down this file, and by `config-surface.test.mjs`).
  'productVersion', 'describeConfiguration',
  'listRecipes', 'readRecipePreview', 'getRecipeParameters', 'listAssets', 'getAssetUpload',
  'getEditableSnapshot', 'openEditableSnapshot', 'openRenderVideo', 'openRenderFrame', 'openMotionPreview',
  'listPosters', 'openPoster',
])
/** The method each write route must call, and no other. */
const WRITE_METHOD = {
  'readiness.imageInput': 'probeImageInput',
  'projects.create': 'createProject',
  'project.preview': 'renderViews',
  'project.patch': 'applyScenePatch',
  'project.halfLap.preview': 'previewHalfLap',
  'project.timberUv.preview': 'previewTimberUv',
  'project.recipeParameters.update': 'updateRecipeParameters',
  'project.surfacePlacement': 'placeOnSurface',
  'project.cameraFit': 'fitCamera',
  'project.photographyReuse': 'planPhotographyReuse',
  'project.motionPreview.create': 'previewMotion',
  'project.motionPreview.save': 'saveMotionPreview',
  'project.motionPreview.discard': 'discardMotionPreview',
  'project.referenceImage.upload': 'uploadReferenceImage',
  'project.assets.upload': 'uploadAsset',
  'project.assetUploads.create': 'createAssetUpload',
  'project.assetUploads.file': 'uploadAssetFile',
  'project.assetUploads.complete': 'completeAssetUpload',
  'project.assetUploads.cancel': 'cancelAssetUpload',
  'project.assets.preview': 'previewAsset',
  'project.review': 'visualReview',
  'project.autofix': 'visualLoop',
  'project.restore': 'restoreRevision',
  'project.job.cancel': 'cancelJob',
  'project.render': 'startFinalRender',
  'project.editableSnapshots.create': 'exportEditableSnapshot',
  'project.editableSnapshots.selectedPosters': 'exportEditableSnapshot',
  'project.editableSnapshots.cancel': 'cancelEditableSnapshot',
  'project.posters.compose': 'composePoster',
}
/**
 * Every method that writes.
 *
 * `resumeRenderJob` is the second entry point behind one route (`project.render`
 * decides between starting and resuming), so it is allowed but is not any
 * route's single expected call — the resume case is asserted on its own below.
 */
const ALLOWED_WRITES = new Set([...Object.values(WRITE_METHOD), 'resumeRenderJob', 'visualReviewSelectedViews'])

/**
 * The facade stub: every call is recorded, and every answer looks like the real
 * one's shape (the view builders run on it, so the shapes matter).
 */
function createStudioStub() {
  const calls = []
  const record = (name, args) => {
    calls.push({ name, args })
    if (!READ_METHODS.has(name) && !ALLOWED_WRITES.has(name)) {
      throw new Error(`the UI called an unlisted facade method: ${name}`)
    }
  }
  const manifest = { revision: 'r0002', revisionNumber: 2, kind: 'scene_patch', digest: 'd2', baseRevision: 'r0001', createdAt: '2026-09-13T00:00:00.000Z', summary: 'x', previews: [], contactSheets: [], reviews: [] }
  const spec = {
    schemaVersion: 'deepblend.scene/v1',
    project: { id: 'demo', title: 'Demo', fps: 30, frameStart: 1, frameEnd: 60, activeCamera: 'camera-main' },
    entities: [{ id: 'body', type: 'generator', generator: { shape: 'rounded_box' }, transform: { location: [0, 0, 1], rotationEuler: [0, 0, 0], scale: [1, 1, 1] } }],
    materials: [], lights: [], cameras: [{ id: 'camera-main' }], shots: [], animationTracks: [],
  }
  return {
    calls,
    editableSnapshotProtocol: 1,
    snapshotPosterSelectionSupported: true,
    posterComposeSupported: true,
    async listPosters(request) { record('listPosters', request); return { projectId: request.projectId, posters: [] } },
    async composePoster(request) { record('composePoster', request); return { projectId: request.projectId, revision: request.revision ?? 'r0002', poster: { posterId: 'poster-demo', projectId: request.projectId, revision: request.revision ?? 'r0002', template: 'editorial-minimal', sizePreset: 'poster-3x4', width: 1800, height: 2400, path: 'revisions/r0002/posters/poster-demo.png', sha256: 'c'.repeat(64), bytes: 4 }, warnings: [] } },
    async openPoster(request) { record('openPoster', request); return { bytes: 4, filename: 'poster.png', contentType: 'image/png', stream: Readable.from([Buffer.from([0x89, 0x50, 0x4e, 0x47])]), close: async () => {} } },
    async exportEditableSnapshot(request) { record('exportEditableSnapshot', request); return { ...request, exportId: `snapshot-${'a'.repeat(40)}`, state: 'preparing' } },
    async getEditableSnapshot(request) { record('getEditableSnapshot', request); return { ...request, revision: 'r0001', state: 'preparing' } },
    async cancelEditableSnapshot(request) { record('cancelEditableSnapshot', request); return { ...request, revision: 'r0001', state: 'cancelled' } },
    async openEditableSnapshot(request) { record('openEditableSnapshot', request); return { bytes: 4, filename: 'snapshot.zip', contentType: 'application/zip', stream: Readable.from([Buffer.from('PK00')]), close: async () => {} } },
    async openRenderVideo(request) { record('openRenderVideo', request); return { bytes: 4, filename: 'video.mp4', contentType: 'video/mp4', stream: Readable.from([Buffer.from('MP40')]), close: async () => {} } },
    async openRenderFrame(request) { record('openRenderFrame', request); return { bytes: 4, filename: 'frame.png', contentType: 'image/png', stream: Readable.from([Buffer.from([0x89, 0x50, 0x4e, 0x47])]), close: async () => {} } },
    async openMotionPreview(request) { record('openMotionPreview', request); return { bytes: 4, filename: 'preview.mp4', contentType: 'video/mp4', stream: Readable.from([Buffer.from('MP40')]), close: async () => {} } },
    async previewMotion(request) { record('previewMotion', request); return { id: 'candidate' } },
    async previewHalfLap(request) { record('previewHalfLap', request); return { candidateSpecHash: 'b'.repeat(64) } },
    async previewTimberUv(request) { record('previewTimberUv', request); return { candidateSpecHash: 'd'.repeat(64) } },
    async probeImageInput(request) { record('probeImageInput', request); return { status: 'unavailable', reason: 'authentication' } },
    async saveMotionPreview(request) { record('saveMotionPreview', request); return { revision: 'r0003' } },
    async discardMotionPreview(request) { record('discardMotionPreview', request); return { discarded: true } },
    recipeParameterEditingSupported: true,
    assemblyPlacementSupported: true,
    cameraFitSupported: true,
    fitCamera(request) { record('fitCamera', request); return { revision: 'r0003' } },
    planPhotographyReuse(request) { record('planPhotographyReuse', request); return { scale: 2 } },
    placeOnSurface(request) { record('placeOnSurface', request); return { revision: 'r0003', unchanged: false } },
    getRecipeParameters(projectId, options) { record('getRecipeParameters', { projectId, options }); return { projectId, revision: options?.revision ?? 'r0002', available: false, parameters: [] } },
    updateRecipeParameters(request) { record('updateRecipeParameters', request); return { revision: 'r0003', unchanged: false, parameters: { available: false } } },
    config: { requireApprovalAboveFrames: 900 },
    methodsCalled: () => calls.map(call => call.name),
    productVersion() {
      record('productVersion')
      return '0.2.0'
    },
    describeConfiguration() {
      record('describeConfiguration')
      return { projectsRoot: '/store/projects', workspaceRoot: '/store', maxPreviewSamples: 512, requireApprovalAboveFrames: 900 }
    },
    async describeCapabilities() {
      record('describeCapabilities')
      return { installed: true, version: '5.2.1 LTS', engines: { CYCLES: { available: true } }, gpu: {}, formats: {}, warnings: [], executable: {}, probedAt: 'now' }
    },
    async listProjects() {
      record('listProjects')
      return { projects: [{ projectId: 'demo', title: 'Demo', currentRevision: 'r0002', revisionCount: 2, createdAt: null, updatedAt: null, goal: null, jobs: [{ jobId: 'render-0001', type: 'final-render', status: 'running', revisionId: 'r0002' }], scene: null }], count: 1, projectsRoot: '/tmp/projects' }
    },
    async listRecipes() {
      record('listRecipes')
      return { recipes: [structuredClone(RECIPE)], errors: structuredClone(RECIPE_ERRORS) }
    },
    async readRecipePreview(request) {
      record('readRecipePreview', request)
      if (request.id !== RECIPE.id || request.version !== RECIPE.version) throw new BlenderError('RECIPE_NOT_FOUND', 'No such local recipe')
      if (!request.digest) throw new BlenderError('RECIPE_REQUEST_INVALID', 'Select the recipe with its digest')
      if (request.digest !== RECIPE_DIGEST) throw new BlenderError('RECIPE_CHANGED', 'The recipe changed; refresh the catalog')
      return { bytes: Buffer.from(RECIPE_PREVIEW_BYTES), contentType: 'image/png', size: RECIPE_PREVIEW_BYTES.length }
    },
    async getProject() {
      record('getProject')
      return { projectId: 'demo', title: 'Demo', currentRevision: 'r0002', revisionCount: 2, revisions: [{ revision: 'r0002', isCurrent: true, digest: 'd2', previews: [], validation: null }] }
    },
    async getScene(_projectId, options) {
      record('getScene')
      // The digest path is what the Host returns when `full` is not asked for;
      // returning `spec` unconditionally here would hide the defect that made the
      // Scene Tree render empty, so the stub mirrors the real contract.
      return options?.full === true
        ? { revision: 'r0002', digest: 'd2', spec, compiledSpec: {} }
        : { revision: 'r0002', digest: 'd2' }
    },
    async getRevisionDetail() {
      record('getRevisionDetail')
      return { projectId: 'demo', revision: 'r0002', isCurrent: true, manifest, scene: {}, validation: null, operations: null, request: null, checkpoint: null, previews: [], contactSheets: [], reviews: [] }
    },
    async readRevisionPair() {
      record('readRevisionPair')
      return { projectId: 'demo', fromRevision: 'r0001', toRevision: 'r0002', from: spec, to: spec }
    },
    async getQaRecord() {
      record('getQaRecord')
      return { projectId: 'demo', revision: 'r0002', validation: null, review: null, reviewViews: [], reviewArtifact: null, reviewCount: 0 }
    },
    async listPreviewSets() {
      record('listPreviewSets')
      return { projectId: 'demo', currentRevision: 'r0002', revisions: [{ revision: 'r0002', isCurrent: true, previews: [], contactSheets: [], reviews: [] }] }
    },
    async readArtifact({ path }) {
      record('readArtifact', { path })
      // The REAL error class: the handler branches on `instanceof BlenderError`,
      // so a lookalike would test the wrapper's fallback path by accident.
      if (String(path).startsWith('/')) throw new BlenderError(BlenderErrorCode.PATH_OUTSIDE_WORKSPACE, 'absolute path')
      if (String(path).includes('..')) throw new BlenderError(BlenderErrorCode.PATH_OUTSIDE_WORKSPACE, 'outside the project')
      if (path !== 'revisions/r0002/contact-sheets/round-0.png') {
        throw new BlenderError(BlenderErrorCode.ARTIFACT_NOT_FOUND, `no artifact at ${path}`)
      }
      return { path, bytes: Buffer.from([0x89, 0x50, 0x4e, 0x47]), contentType: 'image/png', size: 4 }
    },
    async listJobs() {
      record('listJobs')
      return {
        projectId: 'demo',
        jobs: [{ jobId: 'render-0001', projectId: 'demo', type: 'final-render', status: 'running', expectedFrames: 60, completedFrames: 30, missingFrames: [31], corruptFrames: [], frameStart: 1, frameEnd: 60, delivery: null, warnings: [] }],
        unfinished: ['render-0001'],
        recovery: [],
      }
    },
    async getJob() {
      record('getJob')
      return { jobId: 'render-0001', renderJob: { jobId: 'render-0001', projectId: 'demo', status: 'running', expectedFrames: 60, completedFrames: 30, missingFrames: [], corruptFrames: [], frameStart: 1, frameEnd: 60, delivery: null, warnings: [] } }
    },
    async createProject(request) {
      record('createProject', request)
      return { projectId: 'demo', title: request.title, revision: { revision: 'r0001' } }
    },
    async uploadReferenceImage(request) {
      record('uploadReferenceImage', request)
      let bytes = 0
      for await (const chunk of request.stream) bytes += chunk.length
      return { asset: { id: 'reference-upload', type: 'png', path: `assets/raw/${'c'.repeat(64)}.png`, sha256: 'c'.repeat(64) },
        image: { mime: 'image/png', width: 8, height: 8, bytes, sha256: 'c'.repeat(64) } }
    },
    async listAssets(request) {
      record('listAssets', request)
      return { projectId: request.projectId, revision: request.revision ?? 'r0002', assets: [], limits: { maxBytes: 1073741824 } }
    },
    async uploadAsset(request) {
      record('uploadAsset', request)
      let bytes = 0
      for await (const chunk of request.stream) bytes += chunk.length
      return { projectId: request.projectId, currentRevision: 'r0002', bytes, originalName: request.name,
        license: request.license ?? null,
        asset: { id: 'asset-upload', type: 'glb', path: `assets/raw/${'c'.repeat(64)}.glb`, sha256: 'c'.repeat(64) } }
    },
    async createAssetUpload(request) {
      record('createAssetUpload', request)
      return { projectId: request.projectId, uploadId: 'upload-example', status: 'receiving', files: request.files }
    },
    async getAssetUpload(request) {
      record('getAssetUpload', request)
      return { projectId: request.projectId, uploadId: request.uploadId, status: 'receiving' }
    },
    async uploadAssetFile(request) {
      record('uploadAssetFile', request)
      let bytes = 0
      for await (const chunk of request.stream) bytes += chunk.length
      return { projectId: request.projectId, uploadId: request.uploadId, receivedBytes: bytes }
    },
    async completeAssetUpload(request) {
      record('completeAssetUpload', request)
      return { projectId: request.projectId, uploadId: request.uploadId, status: 'completed' }
    },
    async cancelAssetUpload(request) {
      record('cancelAssetUpload', request)
      return { projectId: request.projectId, uploadId: request.uploadId, status: 'cancelled' }
    },
    async previewAsset(request) {
      record('previewAsset', request)
      return { projectId: request.projectId, assetId: request.assetId, sha256: request.sha256,
        inspection: { kind: 'model', dimensions: [1, 2, 3], parts: [], warnings: [] },
        preview: { path: 'assets/previews/model.png', mime: 'image/png', width: 512, height: 384 } }
    },
    async visualReview(request) {
      record('visualReview', request)
      return { revision: request.revision, technicalPass: true, score: 100, pass: true,
        issues: [], perView: [], referenceImages: [], reviewInputsDigest: 'brief-digest', artistic: { status: 'unassessable' } }
    },
    async visualReviewSelectedViews(request) {
      record('visualReviewSelectedViews', request)
      return { revision: request.revision, score: 100, pass: true, issues: [], perView: [],
        inputScope: { mode: 'selected-views', sourceRevision: request.revision, sourceDigest: request.expectedDigest,
          views: request.views.map(view => ({ ...view, resolution: [640, 360], samples: 16 })) } }
    },
    async visualLoop(request) {
      record('visualLoop', request)
      return { projectId: request.projectId, revision: request.revision, status: 'handed_over', rounds: [], handover: { reason: 'unassessable' } }
    },
    async renderViews(request) {
      record('renderViews', request)
      return {
        revision: request.revision ?? 'r0002',
        digest: 'd2',
        profile: { engine: 'cycles' },
        artifacts: [],
        // The pair the panel compares, plus the buffers it must NOT receive: a JSON
        // response carrying PNG bytes is not lossless, and the browser displays them
        // through the artifact route instead.
        previewSheets: {
          current: { kind: 'contact-sheet', slot: 'preview-current', path: 'revisions/r0002/contact-sheets/preview-current.png', sha256: 'c0ffee', at: '2026-09-14T00:00:00.000Z' },
          previous: null,
        },
        views: [],
        warnings: [],
        durationMs: 1,
        pngs: { 'active-camera': Buffer.from([1, 2, 3]) },
      }
    },
    async applyScenePatch(request) {
      record('applyScenePatch', request)
      return { revision: 'r0003', digest: 'd3' }
    },
    async restoreRevision(request) {
      record('restoreRevision', request)
      return { revision: request.revision, from: 'r0002', restored: true }
    },
    async cancelJob(request) {
      record('cancelJob', request)
      return { jobId: request.jobId, status: 'cancelled', processGone: true }
    },
    async startFinalRender(request) {
      record('startFinalRender', request)
      return { jobId: 'render-0002', frames: Number(request.frameEnd ?? 3) - Number(request.frameStart ?? 1) + 1 }
    },
    async resumeRenderJob(request) {
      record('resumeRenderJob', request)
      return { jobId: request.jobId, resumed: true }
    },
  }
}

/** A `webServer` that captures the one route the UI registers. */
function createWebServerStub() {
  const registered = []
  const rendered = []
  return {
    registered,
    rendered,
    register(entry) {
      registered.push(entry)
      return () => {
        const index = registered.indexOf(entry)
        if (index >= 0) registered.splice(index, 1)
      }
    },
    /**
     * The one method the page route calls.
     *
     * The real one splices the boot rows (`window.__ModuleLoader__`, the
     * `@deepseek-ai/dsh-client-modules` bootstrap, `window.__DSH_BOOT__`) into the
     * body. This records the call and leaves a marker, so the test can assert the
     * document went THROUGH the injection path rather than around it — which is
     * the difference between a page that can import the client bundle and a page
     * that merely looks like one.
     */
    renderIndex(html) {
      rendered.push(html)
      return html.replace('<head>', '<head>\n<!-- dsh index injections -->')
    },
  }
}

/** A Node-shaped request the handler can read the method, url and body from. */
function makeRequest({ method = 'GET', url, body }) {
  const chunks = body === undefined ? [] : [Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))]
  return {
    method,
    url,
    headers: { host: '127.0.0.1:3210', 'content-type': 'application/json' },
    socket: { remoteAddress: '127.0.0.1' },
    async *[Symbol.asyncIterator]() {
      for (const chunk of chunks) yield chunk
    },
  }
}

/** A Node-shaped response that records what was sent. */
function makeResponse() {
  const response = new Writable({ write(chunk, _encoding, callback) {
    response.body = response.body === null ? Buffer.from(chunk) : Buffer.concat([response.body, chunk]); callback()
  } })
  response.statusCode = 200; response.headers = {}; response.body = null
  response.setHeader = (name, value) => { response.headers[name.toLowerCase()] = value }
  return response
}

// ---------------------------------------------------------------------------
// Part 1 — the Host half
// ---------------------------------------------------------------------------

const root = ownerHttpContext()
const studio = createStudioStub()
const webServer = createWebServerStub()
root.provide('blenderStudio', studio)
root.provide('webServer', webServer)

const uiModule = await import('@deepblend/dsh-blender-ui')
const { BLENDER_UI_SERVICE, CAPABILITIES_ROUTE, WORKBENCH_PAGE_ROOT_ID } = uiModule
const ui = new uiModule.default(root, { serveRoute: true })
await new Promise(settle => setTimeout(settle, 50))

check('the UI service registers under its declared key',
  root.get(BLENDER_UI_SERVICE) !== undefined || ui.ctx !== undefined,
  { registered: root.get(BLENDER_UI_SERVICE) !== undefined, key: BLENDER_UI_SERVICE })
check('exactly one route is registered, at the DeepBlend prefix',
  webServer.registered.length === 1
  && webServer.registered[0].kind === 'prefix'
  && webServer.registered[0].path === UI_ROUTE_PREFIX,
  webServer.registered.map(entry => `${entry.kind}:${entry.path}`))
check('the M0 capabilities path is still the settings-card route', CAPABILITIES_ROUTE === '/deepblend/capabilities')

/** Drive one request through the registered handler. */
async function request(method, url, body) {
  const response = makeResponse()
  await webServer.registered[0].handler(makeRequest({ method, url, body }), response)
  let parsed = null
  try {
    parsed = response.body === null ? null : JSON.parse(response.body)
  } catch {
    parsed = null
  }
  return { response, json: parsed }
}

// --- the handler table is exactly the route table ---------------------------

const routeIds = UI_ROUTES.map(route => route.id).sort()
// These two dispatch branches have no entry in the JSON handler table. Recipe
// previews do have a registered handler, but HTTP dispatch sends their bytes
// directly; that binary exception is asserted independently below.
const ROUTES_WITHOUT_TABLE_HANDLERS = ['artifacts.open', 'workbench.page']
const BINARY_RESPONSE_ROUTES = ['artifacts.open', 'recipes.preview', 'project.editableSnapshots.download', 'project.job.video', 'project.job.frame', 'project.posters.download', 'project.motionPreview.video']
const expectedHandlerIds = routeIds.filter(id => !ROUTES_WITHOUT_TABLE_HANDLERS.includes(id))
const handlerIds = Object.keys(ui.handlers).sort()
check('the handler table is exactly the route table, minus the two dedicated dispatch methods',
  JSON.stringify(handlerIds) === JSON.stringify(expectedHandlerIds),
  { handlers: handlerIds, routes: routeIds })
check('and those two are the only handler-table exceptions, so a third one cannot hide',
  JSON.stringify(routeIds.filter(id => !handlerIds.includes(id))) === JSON.stringify([...ROUTES_WITHOUT_TABLE_HANDLERS].sort()),
  routeIds.filter(id => !handlerIds.includes(id)))

// A raw image reaches the upload port byte-for-byte; it never passes the JSON reader.
{
  studio.calls.length = 0
  const raw = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0xff, 0, 1])
  const { response, json } = await request('POST', '/deepblend/projects/demo/reference-images?name=study.png', raw)
  check('reference upload forwards the raw stream and reports its exact byte count', response.statusCode === 200
    && json?.image?.bytes === raw.length && studio.calls.length === 1 && studio.calls[0].name === 'uploadReferenceImage')
  check('reference upload forwards the project and image name separately from bytes',
    studio.calls[0]?.args?.projectId === 'demo' && studio.calls[0]?.args?.name === 'study.png')
}

// --- every GET route answers from the facade, with a body the client can place

/** A request for a declared route, built from the route's own path. */
function sampleUrl(route) {
  const path = route.path
    .replace(':projectId', 'demo')
    .replace(':revision', 'r0002')
    .replace(':jobId', 'render-0001')
    .replace(':posterId', 'poster-demo')
    .replace(':frame', '72')
    .replace(':candidateId', '12345678-1234-4234-8234-123456789abc')
    .replace(':exportId', `snapshot-${'a'.repeat(40)}`)
    .replace(':assetId', 'asset-upload')
    .replace(':uploadId', 'upload-example')
    .replace(':fileId', 'file-0')
    .replace(':recipeId', RECIPE.id)
    .replace(':version', RECIPE.version)
    .replace(/\/\*$/, '/revisions/r0002/contact-sheets/round-0.png')
  return route.id === 'recipes.preview' ? `${path}?digest=${RECIPE_DIGEST}`
    : ['project.job.video', 'project.job.frame', 'project.posters.download'].includes(route.id) ? `${path}?revision=r0002&sha256=${'c'.repeat(64)}&storeIdentity=${'a'.repeat(64)}`
    : route.id === 'project.referenceImage.upload' ? `${path}?name=study.png`
    : route.id === 'project.assets.upload' ? `${path}?name=model.glb&license=MIT` : path
}

const halfLapDraft = {
  patch: { baseRevision: 'r0002', operations: [{ op: 'joint.halfLap.set', lowerEntityId: 'timber-x', upperEntityId: 'timber-y' }] },
  expectedDigest: 'a'.repeat(64),
  expectedStoreIdentity: 'c'.repeat(64),
}
const timberUvDraft = {
  patch: { projectId: 'another-project', baseRevision: 'r0002', operations: [
    { op: 'entity.uv.project', entityId: 'timber-x', quarterTurns: 1, scale: 2 },
    { op: 'entity.uv.project', entityId: 'timber-y', quarterTurns: 1, scale: 2 },
  ] },
  cameraId: 'detail',
  expectedDigest: 'a'.repeat(64),
  expectedStoreIdentity: 'c'.repeat(64),
}
const selectedPostersDraft = {
  requestId: 'copy-selected-route-test',
  revision: 'r0002',
  posterSelection: [
    { posterId: 'poster-v2', specDigest: 'b'.repeat(64), sha256: 'c'.repeat(64) },
  ],
  expectedStoreIdentity: 'a'.repeat(64),
}
const previewBodies = {
  'project.halfLap.preview': halfLapDraft,
  'project.timberUv.preview': timberUvDraft,
  'project.editableSnapshots.selectedPosters': selectedPostersDraft,
}

for (const route of UI_ROUTES) {
  studio.calls.length = 0
  const placement = route.id === 'project.surfacePlacement' ? { baseRevision: 'r0002', scope: 'recipe-assembly',
    subjectEntityId: 'weighted-base', supportEntityId: 'task-ramp', frame: 24, clearanceMm: 1.5,
    pose: { translationMm: [200, -100, 150], yawDegrees: 35, pivotMm: [80, -30, 0] } } : null
  const sampleBody = previewBodies[route.id] ?? placement
  const { response, json } = await request(route.method, sampleUrl(route), sampleBody ?? (route.method === 'POST' ? { title: 'Demo', patch: {}, revision: 'r0001', frameStart: 1, frameEnd: 3, jobId: 'render-0001', sha256: 'c'.repeat(64), entrypoint: 'model.glb', files: [{ path: 'model.glb', bytes: 3 }] } : undefined))
  if (route.id === 'project.preview') {
    // The pair reaches the browser; the PNG buffers do not (a JSON body of image
    // bytes is not lossless, and the panel displays images through the artifact
    // route).
    check('the preview route reports the pair the panel compares', json?.preview?.sheets?.current?.slot === 'preview-current', json?.preview?.sheets)
    check('and it carries no image bytes', JSON.stringify(json).includes('pngs') === false
      && json?.preview?.pngs === undefined
      && Object.keys(json?.preview ?? {}).every(key => key !== 'pngs'))
  }

  if (BINARY_RESPONSE_ROUTES.includes(route.id)) {
    const snapshot = route.id === 'project.editableSnapshots.download'
    const motionVideo = route.id === 'project.motionPreview.video'
    const video = route.id === 'project.job.video' || motionVideo
    const frame = route.id === 'project.job.frame'
    const posterDownload = route.id === 'project.posters.download'
    const expectedMethod = snapshot ? 'openEditableSnapshot' : motionVideo ? 'openMotionPreview' : video ? 'openRenderVideo' : frame ? 'openRenderFrame' : posterDownload ? 'openPoster' : route.id === 'recipes.preview' ? 'readRecipePreview' : 'readArtifact'
    const expectedBytes = snapshot ? Buffer.from('PK00') : video ? Buffer.from('MP40') : route.id === 'recipes.preview' ? RECIPE_PREVIEW_BYTES : Buffer.from([0x89, 0x50, 0x4e, 0x47])
    check(`${route.id} serves bytes, not JSON`,
      response.statusCode === 200 && response.headers['content-type'] === (snapshot ? 'application/zip' : video ? 'video/mp4' : 'image/png') && response.headers['cache-control'] === 'no-store'
      && Buffer.isBuffer(response.body) && response.body.equals(expectedBytes) && json === null,
      { status: response.statusCode, type: response.headers['content-type'] })
    check(`${route.id} reads exactly once through its facade method and performs no write`,
      studio.calls.length === 1 && studio.calls[0].name === expectedMethod && READ_METHODS.has(expectedMethod), studio.methodsCalled())
    if (route.id === 'project.job.video') check('video download forwards its exact job, revision, store and content identity',
      studio.calls[0]?.args?.projectId === 'demo' && studio.calls[0]?.args?.jobId === 'render-0001'
      && studio.calls[0]?.args?.revision === 'r0002' && studio.calls[0]?.args?.sha256 === 'c'.repeat(64)
      && studio.calls[0]?.args?.expectedStoreIdentity === 'a'.repeat(64), studio.calls[0]?.args)
    if (frame) check('image download forwards its exact frame, job, revision, store and content identity',
      studio.calls[0]?.args?.projectId === 'demo' && studio.calls[0]?.args?.jobId === 'render-0001'
      && String(studio.calls[0]?.args?.frame) === '72' && studio.calls[0]?.args?.revision === 'r0002'
      && studio.calls[0]?.args?.sha256 === 'c'.repeat(64) && studio.calls[0]?.args?.expectedStoreIdentity === 'a'.repeat(64), studio.calls[0]?.args)
    if (route.id === 'recipes.preview') {
      check('recipe preview forwards the exact id, version and digest from the URL',
        JSON.stringify(studio.calls[0].args) === JSON.stringify({ id: RECIPE.id, version: RECIPE.version, digest: RECIPE_DIGEST }), studio.calls[0].args)
      check('recipe preview declares its byte length and forbids content sniffing',
        response.headers['content-length'] === String(expectedBytes.length) && response.headers['x-content-type-options'] === 'nosniff', response.headers)
    }
    continue
  }

  if (route.id === 'workbench.page') {
    // The standalone workbench document (SPEC §20 M6). What matters here is not
    // that HTML comes back — it is that the HTML is BOOT-CAPABLE: it went through
    // the composition's index injections, and its bootstrap builds the module
    // system out of the graph so it can import this package's own client bundle
    // instead of being handed a copy of the workbench.
    const html = String(response.body)
    check(`${route.id} serves an HTML document, not the JSON envelope`,
      response.statusCode === 200
      && response.headers['content-type'] === 'text/html; charset=utf-8'
      && response.headers['cache-control'] === 'no-store'
      && json === null,
      { status: response.statusCode, type: response.headers['content-type'] })
    check(`${route.id} reserves the element the bundle mounts into`,
      html.includes(`id="${WORKBENCH_PAGE_ROOT_ID}"`) && html.includes('data-deepblend-standalone'),
      html.slice(0, 160))
    check(`${route.id} is rendered through the composition's index injections, so the boot protocol is in the page`,
      webServer.rendered.length === 1 && html.includes('<!-- dsh index injections -->'),
      { rendered: webServer.rendered.length })
    check(`${route.id} has head and body for those injections to be spliced into`,
      html.includes('<head>') && html.includes('<body'))
    check(`${route.id} builds the module system from the graph and imports THIS package`,
      html.includes('window.__ModuleLoader__.create({ boot: window.__DSH_BOOT__, staticModules: [] })')
      && html.includes("modules.import('@deepblend/dsh-blender-bundle')")
      && html.includes('bundle.mountStandalone(root)'))
    check(`${route.id} is not the console: no shell bundle, no sidebar, no conversation`,
      !/dsh-web-frontend|\/assets\/index-|sidebar|conversation/.test(html))
    check(`${route.id} reads nothing through the facade: a page is not a project read`,
      studio.calls.length === 0, studio.methodsCalled())
    continue
  }

  check(`${route.id} answers 200 with ok:true`, response.statusCode === 200 && json?.ok === true, { status: response.statusCode, code: json?.error?.code })
  check(`${route.id} reports the route that served it, so a stale Host is detectable`, json?.route === route.id, json?.route)
  check(`${route.id} reports the host API version`, json?.hostApiVersion === HOST_API_VERSION, json?.hostApiVersion)
  check(`${route.id} answers with lossless JSON`, isJsonValue(json), route.id)

  const called = studio.methodsCalled()
  if (placement) {
    const forwarded = studio.calls[0]?.args
    check('whole-placement forwards the complete intent through the guarded Host writer',
      forwarded?.projectId === 'demo' && forwarded.renderPreview === true
      && Object.entries(placement).every(([key, value]) => JSON.stringify(forwarded[key]) === JSON.stringify(value)), forwarded)
  }
  if (route.id === 'project.halfLap.preview') {
    const forwarded = studio.calls[0]?.args
    check('half-lap preview forwards the saved scene identity and a cancellable draft',
      forwarded?.expectedDigest === halfLapDraft.expectedDigest && forwarded.expectedStoreIdentity === halfLapDraft.expectedStoreIdentity
      && forwarded.signal instanceof AbortSignal && forwarded.patch?.projectId === 'demo'
      && forwarded.patch.baseRevision === halfLapDraft.patch.baseRevision
      && JSON.stringify(forwarded.patch.operations) === JSON.stringify(halfLapDraft.patch.operations)
      && json?.preview?.candidateSpecHash === 'b'.repeat(64))
  }
  if (route.id === 'project.timberUv.preview') {
    const forwarded = studio.calls[0]?.args
    check('timber UV preview forwards both projections, the saved camera and the cancellable source identity',
      forwarded?.expectedDigest === timberUvDraft.expectedDigest && forwarded.expectedStoreIdentity === timberUvDraft.expectedStoreIdentity
      && forwarded.cameraId === timberUvDraft.cameraId && forwarded.signal instanceof AbortSignal
      && forwarded.patch?.projectId === 'demo' && forwarded.patch.baseRevision === timberUvDraft.patch.baseRevision
      && JSON.stringify(forwarded.patch.operations) === JSON.stringify(timberUvDraft.patch.operations)
      && json?.preview?.candidateSpecHash === 'd'.repeat(64))
  }
  if (route.write === true) {
    check(`${route.id} is a write, and calls exactly ${WRITE_METHOD[route.id]} once`,
      called.length === 1 && called[0] === WRITE_METHOD[route.id], called)
  } else {
    check(`${route.id} reads through the facade only`, called.every(name => READ_METHODS.has(name)), called)
    check(`${route.id} performs no write`, called.every(name => !ALLOWED_WRITES.has(name)), called)
  }
}

// --- selected review cannot silently fall back to the standard camera roles
{
  const views = [{ id: 'delivered', cameraId: 'camera-main', frame: 24 }]
  const body = { revision: 'r0002', views, expectedStoreIdentity: 'a'.repeat(64), expectedDigest: 'd'.repeat(64) }
  studio.calls.length = 0
  const answer = await request('POST', '/deepblend/projects/demo/review', body)
  check('selected review forwards saved camera/frame and source identity through its dedicated Host method',
    answer.response.statusCode === 200 && studio.calls.length === 1 && studio.calls[0].name === 'visualReviewSelectedViews'
    && JSON.stringify(studio.calls[0].args.views) === JSON.stringify(views)
    && studio.calls[0].args.expectedStoreIdentity === body.expectedStoreIdentity && studio.calls[0].args.expectedDigest === body.expectedDigest)
  check('the returned QA projection retains the actual selected view sources',
    answer.json?.review?.inputScope?.mode === 'selected-views'
    && answer.json.review.inputScope.views[0].cameraId === 'camera-main' && answer.json.review.inputScope.views[0].frame === 24)
  const original = studio.visualReviewSelectedViews
  delete studio.visualReviewSelectedViews; studio.calls.length = 0
  try {
    const stale = await request('POST', '/deepblend/projects/demo/review', body)
    check('an older Host refuses selected review without starting an unrelated default review',
      stale.response.statusCode === 503 && stale.json?.error?.code === 'UI_HOST_API_STALE' && studio.calls.length === 0)
  } finally { studio.visualReviewSelectedViews = original }
  studio.calls.length = 0
  const unbound = await request('POST', '/deepblend/projects/demo/review', { revision: 'r0002', views })
  check('selected HTTP review requires a saved source identity before any facade call',
    unbound.json?.error?.code === 'REVISION_CONFLICT' && studio.calls.length === 0)
}

// --- edit controls receive compiled selectors and guarded restore semantics

{
  studio.calls.length = 0
  const { response, json } = await request('POST', '/deepblend/projects/demo/restore', {
    revision: 'r0001', expectedCurrentRevision: 'r0002', reason: 'Undo one reviewed edit',
  })
  check('conditional restore forwards the exact current-revision guard to the sole Host writer',
    response.statusCode === 200 && json?.ok === true && studio.calls.length === 1
    && studio.calls[0].name === 'restoreRevision'
    && studio.calls[0].args.expectedCurrentRevision === 'r0002'
    && studio.calls[0].args.revision === 'r0001' && studio.calls[0].args.projectId === 'demo', studio.calls)
  check('restore reports the selected historical revision, without inventing a new revision',
    json?.revision?.revision === 'r0001' && json.revision.from === 'r0002' && json.revision.restored === true,
    json?.revision)
}
{
  const original = studio.restoreRevision
  try {
    studio.restoreRevision = async ({ expectedCurrentRevision }) => {
      if (expectedCurrentRevision !== 'r0002') throw new Error('UI discarded the restore guard')
      throw new BlenderError(BlenderErrorCode.REVISION_CONFLICT, 'Another editor published r0003', {
        detail: { expectedCurrentRevision, currentRevision: 'r0003' },
      })
    }
    const { response, json } = await request('POST', '/deepblend/projects/demo/restore', {
      revision: 'r0001', expectedCurrentRevision: 'r0002',
    })
    check('a stale restore remains a structured conflict visible to the editor',
      response.statusCode === 409 && json?.ok === false && json?.error?.code === 'REVISION_CONFLICT'
      && json.error.detail.expectedCurrentRevision === 'r0002' && json.error.detail.currentRevision === 'r0003'
      && json.revision === undefined, { status: response.statusCode, body: json })
  } finally {
    studio.restoreRevision = original
  }
}
{
  const original = studio.getScene
  const inventory = [{ entityId: 'imported', partId: '/Body/Panel', assetId: 'model',
    assetSha256: 'c'.repeat(64), selectorVersion: 1,
    sourceMaterialSlots: [{ index: 0, materialName: 'Paint' }],
    materialSlots: [{ index: 0, materialName: 'Coating' }] }]
  try {
    studio.getScene = async (...args) => {
      const result = await original(...args)
      if (!result.spec) return result
      const spec = structuredClone(result.spec)
      spec.entities.push({ id: 'imported', type: 'asset-instance', assetId: 'model',
        materialBindings: [{ partId: '/Body/Panel', materialId: 'finish', slotIndex: 0 }] })
      spec.materials.push({ id: 'finish', shader: 'principled', parameters: { roughness: 0.31 },
        images: { baseColor: { assetId: 'paint-map' } }, tangent: { mode: 'radial', axis: 'z' } })
      return { ...result, spec, assetParts: structuredClone(inventory) }
    }
    for (const suffix of ['/scene', '']) {
      const { response, json } = await request('GET', `/deepblend/projects/demo${suffix}`)
      check(`the ${suffix || 'overview'} route preserves actual compiled part and source-slot selectors`,
        response.statusCode === 200 && json?.ok === true
        && JSON.stringify(json.scene?.assetParts) === JSON.stringify(inventory)
        && JSON.stringify(json.scene?.nodes?.entities.find(entity => entity.id === 'imported')?.assetParts) === JSON.stringify(inventory),
        json?.scene?.assetParts)
      const material = json?.scene?.nodes?.materials.find(item => item.id === 'finish')?.definition
      check(`the ${suffix || 'overview'} route provides complete material data for lossless local edits`,
        material?.parameters?.roughness === 0.31 && material.images?.baseColor?.assetId === 'paint-map'
        && material.tangent?.axis === 'z', material)
    }
  } finally {
    studio.getScene = original
  }
}

// --- recipes keep metadata in JSON, image content in bytes, and writes in Host

{
  studio.calls.length = 0
  const { response, json } = await request('GET', '/deepblend/recipes')
  check('recipe listing preserves validated metadata, finite parameter definitions and per-package errors',
    response.statusCode === 200 && json?.ok === true
    && JSON.stringify(json.recipes) === JSON.stringify([RECIPE])
    && JSON.stringify(json.errors) === JSON.stringify(RECIPE_ERRORS),
    { recipes: json?.recipes?.length, errors: json?.errors?.length })
  check('recipe listing calls only listRecipes, without loading images or probing Blender',
    JSON.stringify(studio.methodsCalled()) === JSON.stringify(['listRecipes']), studio.methodsCalled())
  check('recipe listing exposes a preview URL but contains no binary image payload',
    isJsonValue(json) && json.recipes[0].previewUrl === RECIPE.previewUrl
    && !JSON.stringify(json).includes('"bytes"') && !JSON.stringify(json).includes('"type":"Buffer"'))
}
{
  studio.calls.length = 0
  const selection = { id: RECIPE.id, version: RECIPE.version, digest: RECIPE_DIGEST,
    parameters: { 'main-color': [0.025, 0.25, 0.6], roughness: 0.45 } }
  const { response, json } = await request('POST', '/deepblend/projects', {
    title: 'Selected product', goal: 'Keep the authored assembly', recipe: selection, renderPreview: true,
  })
  const call = studio.calls[0]
  check('recipe project creation uses exactly the existing Host createProject write',
    response.statusCode === 200 && json?.ok === true && studio.calls.length === 1 && call?.name === 'createProject', studio.methodsCalled())
  check('recipe project creation forwards pinned identity and parameters without converting or omitting values',
    JSON.stringify(call?.args?.recipe) === JSON.stringify(selection), call?.args?.recipe)
  check('recipe project creation preserves requested preview and checkpoint behavior',
    call?.args?.renderPreview === true && call?.args?.saveCheckpoint === true && call?.args?.sceneSpec === undefined
    && call?.args?.title === 'Selected product' && call?.args?.goal === 'Keep the authored assembly')
}
for (const [suffix, status, code] of [
  ['', 400, 'RECIPE_REQUEST_INVALID'],
  [`?digest=${'b'.repeat(64)}`, 409, 'RECIPE_CHANGED'],
]) {
  studio.calls.length = 0
  const { response, json } = await request('GET', `/deepblend/recipes/${RECIPE.id}/${RECIPE.version}/preview${suffix}`)
  check(`recipe preview ${code} returns structured JSON instead of image bytes`,
    response.statusCode === status && json?.ok === false && json?.error?.code === code
    && json.route === 'recipes.preview' && isJsonValue(json)
    && response.headers['content-type'] === 'application/json; charset=utf-8'
    && studio.calls.length === 1 && studio.calls[0].name === 'readRecipePreview',
    { status: response.statusCode, code: json?.error?.code, methods: studio.methodsCalled() })
}
{
  studio.calls.length = 0
  const { response, json } = await request('GET', `/deepblend/recipes/missing/1.0.0/preview?digest=${RECIPE_DIGEST}`)
  check('an unavailable recipe preview is a named 404 through the recipe facade, never an artifact filesystem read',
    response.statusCode === 404 && json?.error?.code === 'RECIPE_NOT_FOUND' && isJsonValue(json)
    && JSON.stringify(studio.methodsCalled()) === JSON.stringify(['readRecipePreview']),
    { status: response.statusCode, code: json?.error?.code, methods: studio.methodsCalled() })
}

// --- the M0 payload shape is unchanged -------------------------------------

{
  studio.calls.length = 0
  const { json } = await request('GET', CAPABILITIES_ROUTE)
  check('the capabilities route still answers with { ok, card, data }',
    json.ok === true && json.card !== null && json.data !== null && json.card.title === 'Blender', Object.keys(json))
  check('the card is built by the one builder the contracts package owns',
    uiModule.buildSettingsCard === buildSettingsCard)
}

// --- failures are structured, and they name the right problem ---------------

{
  const { response, json } = await request('GET', '/deepblend/no-such-route')
  check('an unknown route is a 404 that lists the surface',
    response.statusCode === 404 && json.error.code === 'UI_ROUTE_NOT_FOUND' && Array.isArray(json.error.detail?.routes),
    { status: response.statusCode, body: json.error })
}
{
  const { response, json } = await request('POST', '/deepblend/projects', '{not json')
  check('a malformed body is a 400 with a patch-schema code, not a crash',
    response.statusCode === 400 && json.error.code === 'SCENE_PATCH_INVALID', json.error.code)
}
{
  // A missing project must read as "not there" rather than "the Host broke".
  const failing = ownerHttpContext()
  const brokenStudio = createStudioStub()
  brokenStudio.getQaRecord = async () => {
    throw new BlenderError(BlenderErrorCode.PROJECT_NOT_FOUND, 'no such project')
  }
  const server = createWebServerStub()
  failing.provide('blenderStudio', brokenStudio)
  failing.provide('webServer', server)
  new (await import('@deepblend/dsh-blender-ui')).default(failing, { serveRoute: true })
  await new Promise(settle => setTimeout(settle, 20))
  const response = makeResponse()
  await server.registered[0].handler(makeRequest({ method: 'GET', url: '/deepblend/projects/nope/qa' }), response)
  const json = JSON.parse(response.body)
  check('a missing project is a 404 with its own code', response.statusCode === 404 && json.error.code === 'PROJECT_NOT_FOUND', json.error.code)
}
{
  // The one URL parameter that reaches the filesystem, in the three shapes an
  // attacker would try. Two of them never reach the facade at all, and saying so
  // is the point: `..` segments are normalized away by the URL parser, so the
  // request is answered "there is no such route" rather than being handed to a
  // path resolver that has to be right. The encoded form DOES reach it, and the
  // facade's own guard (`resolveInside`, SPEC §15.2) is what refuses it.
  const plain = await request('GET', '/deepblend/artifacts/demo/../../../etc/passwd')
  check('a plain ../ escape is normalized away before any handler sees it',
    plain.response.statusCode === 404 && plain.json.error.code === 'UI_ROUTE_NOT_FOUND',
    { status: plain.response.statusCode, code: plain.json.error.code })
  const encoded = await request('GET', '/deepblend/artifacts/demo/%2e%2e%2f%2e%2e%2fetc%2fpasswd')
  check('an encoded ../ escape reaches the facade and is refused by the path guard',
    encoded.response.statusCode === 400 && encoded.json.error.code === 'PATH_OUTSIDE_WORKSPACE',
    { status: encoded.response.statusCode, code: encoded.json.error.code })
  const absolute = await request('GET', '/deepblend/artifacts/demo//etc/passwd')
  const pathSeen = studio.calls.filter(call => call.name === 'readArtifact').pop()?.args?.path
  check('a URL cannot smuggle an absolute artifact path into the facade',
    absolute.response.statusCode === 404 && typeof pathSeen === 'string' && !pathSeen.startsWith('/'),
    { status: absolute.response.statusCode, pathSeen })
  const missing = await request('GET', '/deepblend/artifacts/demo/revisions/r0002/previews/nope.png')
  check('an artifact that does not exist is a 404 with its own code, not a blank page',
    missing.response.statusCode === 404 && missing.json?.error?.code === 'ARTIFACT_NOT_FOUND',
    { status: missing.response.statusCode, code: missing.json?.error?.code })
}
{
  studio.calls.length = 0
  const { json } = await request('POST', '/deepblend/projects/demo/render', { resumeJobId: 'render-0001' })
  check('a resume is routed to the resume entry point, not to a fresh start',
    studio.methodsCalled().includes('resumeRenderJob') && !studio.methodsCalled().includes('startFinalRender'),
    studio.methodsCalled())
  check('the resume answers with the job it continued',
    json.ok === true && json.job.jobId === 'render-0001',
    { ok: json.ok, job: json.job, code: json.error?.code })
  check('the resume hands the host the job id it actually reads',
    studio.calls.some(call => call.name === 'resumeRenderJob' && call.args?.jobId === 'render-0001'),
    studio.calls.map(call => `${call.name}(${JSON.stringify(call.args ?? {})})`))
}

// --- selected-poster snapshot route boundaries -----------------------------

{
  studio.calls.length = 0
  const stateResp = await request('GET', '/deepblend/state')
  check('state exposes snapshotPosterSelectionSupported independently of editableSnapshotProtocol',
    stateResp.response.statusCode === 200 && stateResp.json?.editableSnapshotProtocol === 1
    && stateResp.json?.snapshotPosterSelectionSupported === true,
    { protocol: stateResp.json?.editableSnapshotProtocol, selected: stateResp.json?.snapshotPosterSelectionSupported })

  // Forwarded selected-poster request must strip no required field and inject projectId from route only.
  studio.calls.length = 0
  const okSel = await request('POST', '/deepblend/projects/demo/editable-snapshots/selected-posters', selectedPostersDraft)
  check('selected-posters route forwards exact posterSelection and route projectId',
    okSel.response.statusCode === 200 && studio.calls.length === 1 && studio.calls[0].name === 'exportEditableSnapshot'
    && studio.calls[0].args.projectId === 'demo'
    && JSON.stringify(studio.calls[0].args.posterSelection) === JSON.stringify(selectedPostersDraft.posterSelection)
    && !Object.hasOwn(studio.calls[0].args, 'includePosters')
    && !Object.hasOwn(studio.calls[0].args, 'posterDigest'),
    studio.calls[0]?.args)

  // Misrouted posterSelection on the legacy route must be rejected with zero Host calls.
  for (const badBody of [
    { requestId: 'copy-legacy-1', revision: 'r0002', posterSelection: selectedPostersDraft.posterSelection },
    { requestId: 'copy-legacy-2', revision: 'r0002', posterSelection: [] },
    { requestId: 'copy-legacy-3', revision: 'r0002', posterSelection: null },
  ]) {
    studio.calls.length = 0
    const refused = await request('POST', '/deepblend/projects/demo/editable-snapshots', badBody)
    check('legacy editable-snapshots route rejects posterSelection without calling Host',
      refused.response.statusCode === 400 && refused.json?.error?.code === 'SNAPSHOT_REQUEST_INVALID' && studio.calls.length === 0,
      { status: refused.response.statusCode, code: refused.json?.error?.code, calls: studio.calls.length })
  }

  // Selected-posters route rejects missing posterSelection, includePosters (even false), posterDigest, and extra projectId.
  for (const badBody of [
    { requestId: 'copy-sel-bad-1', revision: 'r0002' },
    { ...selectedPostersDraft, includePosters: false },
    { ...selectedPostersDraft, includePosters: true },
    { ...selectedPostersDraft, posterDigest: 'd'.repeat(64) },
    { ...selectedPostersDraft, projectId: 'other-project' },
  ]) {
    studio.calls.length = 0
    const refused = await request('POST', '/deepblend/projects/demo/editable-snapshots/selected-posters', badBody)
    check('selected-posters route rejects mixed or malformed fields before calling Host',
      refused.response.statusCode === 400 && refused.json?.error?.code === 'SNAPSHOT_REQUEST_INVALID' && studio.calls.length === 0,
      { status: refused.response.statusCode, code: refused.json?.error?.code, calls: studio.calls.length })
  }

  // Capability absent (even with editableSnapshotProtocol === 1 and method present) returns UI_HOST_API_STALE with zero fallback.
  studio.snapshotPosterSelectionSupported = false
  studio.calls.length = 0
  const staleState = await request('GET', '/deepblend/state')
  const staleSel = await request('POST', '/deepblend/projects/demo/editable-snapshots/selected-posters', selectedPostersDraft)
  studio.snapshotPosterSelectionSupported = true
  check('missing snapshotPosterSelectionSupported refuses selected-posters route with UI_HOST_API_STALE and zero Host calls',
    staleState.json?.editableSnapshotProtocol === 1 && staleState.json?.snapshotPosterSelectionSupported === false
    && staleSel.response.statusCode === 503 && staleSel.json?.error?.code === 'UI_HOST_API_STALE'
    && !studio.calls.some(call => call.name === 'exportEditableSnapshot'),
    { stateFlag: staleState.json?.snapshotPosterSelectionSupported, status: staleSel.response.statusCode, code: staleSel.json?.error?.code, calls: studio.methodsCalled() })
}

// --- the module cannot execute anything -------------------------------------

{
  const source = readFileSync(join(UI_PACKAGE, 'lib', 'index.js'), 'utf8')
  const forbidden = ['node:child_process', 'node:fs', 'child_process', "from 'node:fs'", 'spawn(', 'execFile', 'eval(', 'new Function']
  const found = forbidden.filter(token => source.includes(token))
  check('the UI host imports no filesystem and no process module, so the browser cannot start Blender',
    found.length === 0, found)
  check('the UI host is a Host-plane module (it may import cordis, schemastery and the contracts)',
    /from '@deepseek-ai\/cordis'/.test(source) && /from '@deepblend\/dsh-blender-contracts'/.test(source))
}

// ---------------------------------------------------------------------------
// Part 2 — the client bundle, loaded the way the browser loads it
// ---------------------------------------------------------------------------

/**
 * Load `lib/client.js` through its real entry point, with this suite's two source-shape
 * checks in front of it.
 *
 * The loading itself lives in `tests/lib/client-bundle.mjs`, because a second caller appeared
 * in M5: `contract/ui-cards.test.mjs` RENDERS the sixteen tool cards, which needs the same fake
 * module loader and the same React stand-in. Two copies of "how do you load this bundle" is the
 * defect this repository has paid for repeatedly (D38/D43/D57/D60).
 */
function loadClientBundle() {
  const source = readFileSync(join(UI_PACKAGE, 'lib', 'client.js'), 'utf8')
  check('the client bundle has no top-level ESM syntax',
    !/^\s*import\s/m.test(source) && !/^\s*export\s/m.test(source))
  check('the client bundle registers itself through the module loader',
    source.includes('window.__ModuleLoader__.load(') && source.includes("id: '@deepblend/dsh-blender-ui'"))

  const { moduleId, exports } = sharedLoadClientBundle()
  check('loading the bundle registers exactly one module', typeof exports.apply === 'function' && typeof exports.inject !== 'undefined')
  check('the module id is the package name, which is what the graph dispatches on',
    moduleId === '@deepblend/dsh-blender-ui', moduleId)
  return exports
}
const clientExports = loadClientBundle()
check('the client half exports apply and inject (CJS shape, not export default)',
  typeof clientExports.apply === 'function' && Array.isArray(clientExports.inject), Object.keys(clientExports))
check('the client half declares the Slot registry as its one hard dependency',
  clientExports.inject.includes('slots') && clientExports.inject.length === 1, clientExports.inject)

/** Run `apply` against a recording Slot registry — the shared one, so the seat table is read
 * the same way in both callers. */
function applyClient() {
  return mountClient(clientExports)
}
const client = applyClient()
const seats = client.registrations.map(entry => entry.options)
const seat = (name, key) => seats.find(entry => entry.name === name && (key === undefined || (key === 'key' ? entry.key !== undefined : entry[key] !== undefined)))

check('the client touches exactly five slots — every one of them additive',
  JSON.stringify([...new Set(seats.map(entry => entry.name))].sort()) === JSON.stringify([
    'conversation.session.header.utilities', 'main', 'settings.section', 'sidebar.panellist', 'tool.call.toolview',
  ]),
  [...new Set(seats.map(entry => entry.name))])
check('the registrations are one per seat plus one per tool card',
  client.registrations.length === 4 + UI_TOOL_CARD_KEYS.length, client.registrations.length)
check('the sidebar entry uses the panel id as its cell key and carries a label',
  client.injected.includes('sidebar.panellist')
  && seats.some(entry => entry.name === 'sidebar.panellist' && entry.id === UI_PANEL_ID && typeof entry.label === 'function'),
  seats.filter(entry => entry.name === 'sidebar.panellist'))
check('the main panel is registered under the same id the sidebar dispatches',
  seats.some(entry => entry.name === 'main' && entry.key === UI_PANEL_ID), seats.filter(entry => entry.name === 'main'))
check('the settings page and the session chip are additive seats with the same id',
  seats.some(entry => entry.name === 'settings.section' && entry.id === UI_PANEL_ID)
  && seats.some(entry => entry.name === 'conversation.session.header.utilities' && entry.id === UI_PANEL_ID))
check('the shipped conversation panel is never replaced (main is keyed, and only our key is taken)',
  seats.filter(entry => entry.name === 'main').length === 1)
check('the styles are installed as a reversible effect', client.effects.length === 1 && /style/i.test(client.effects[0]), client.effects)

const cardKeys = seats.filter(entry => entry.name === 'tool.call.toolview').map(entry => entry.key)
check('a card is registered for every DeepBlend tool name, and for nothing else',
  JSON.stringify([...cardKeys].sort()) === JSON.stringify([...UI_TOOL_CARD_KEYS].sort()),
  { registered: cardKeys.length, expected: UI_TOOL_CARD_KEYS.length })
check('every card registration has a component, so keying it cannot silently render nothing',
  seats.filter(entry => entry.name === 'tool.call.toolview').every(entry => typeof client.registrations.find(r => r.options === entry).component === 'function'))

// --- the card keys must cover the tools the preset really registers ---------

{
  const toolRoot = ownerHttpContext()
  const registered = new Map()
  toolRoot.plugin({
    name: 'ui-plane-tool-harness',
    apply(ctx) {
      ctx.provide('blenderStudio', {
        config: {},
        async describeCapabilities() { return {} },
        async listProjects() { return { projects: [] } },
      })
      ctx.provide('tools', {
        register(definition) {
          registered.set(definition.name, definition)
          return () => registered.delete(definition.name)
        },
        get: name => registered.get(name),
        schemas: () => [...registered.values()].map(({ name, description, parameters }) => ({ name, description, parameters })),
      })
      ctx.provide('attachments', { async saveImage() { return { attachmentId: 'x' } } })
    },
  })
  toolRoot.plugin(await import('@deepblend/dsh-blender-tool'))
  await new Promise(settle => setTimeout(settle, 300))

  const wireNames = toolRoot.get('tools').schemas().map(entry => entry.name)
  const missing = wireNames.filter(name => !cardKeys.includes(name))
  check('every tool the preset registers has a card in the UI', wireNames.length > 0 && missing.length === 0, { tools: wireNames.length, missing })
  const orphan = cardKeys.filter(key => !wireNames.includes(key))
  check('the UI draws no card for a tool that does not exist', orphan.length === 0, orphan)
}

// ---------------------------------------------------------------------------
// The failure paths of the HTTP dispatch itself
// ---------------------------------------------------------------------------
//
// Round 54 recorded three branches as "behind the HTTP dispatch, which only the browser suite can reach".
// That was a statement about the SUITE, not about the code: this file already drives the registered handler
// with Node-shaped requests and responses, so the dispatch's own failure paths have always been reachable
// here. What they cover is the difference between a UI that can render a failure and a browser that gets a
// transport error: a handler that throws something unclassified, a body that is too large, and a body that is
// JSON but not an object.

// An unclassified throw becomes UI_REQUEST_FAILED with the message carried through: the panel needs
// something to show, and "the route blew up in a way nobody named" is a fact a reader can act on (restart,
// report) where a stack is not.
const unclassifiedStudio = studio.getProject
studio.getProject = async () => {
  throw new Error('the store answered with a shape nobody expected')
}
const unclassified = await request('GET', '/deepblend/projects/demo')
studio.getProject = unclassifiedStudio
check('a handler that throws an unclassified error answers UI_REQUEST_FAILED with the message, not a stack',
  unclassified.response.statusCode === 500 && unclassified.json?.ok === false &&
  unclassified.json?.error?.code === BlenderErrorCode.UI_REQUEST_FAILED &&
  unclassified.json.error.message === 'the store answered with a shape nobody expected' &&
  unclassified.json.route === 'project.overview',
  unclassified.json ?? unclassified.response.body)

// The body cap is a real refusal with its own code (not a 500): a request the server will not read is the
// caller's problem, and a panel that retries a 500 forever would never learn that.
const oversized = await request('POST', '/deepblend/projects/demo/patch', `"${'x'.repeat(4 * 1024 * 1024 + 16)}"`)
check('a body over the cap is refused as SCENE_PATCH_INVALID, naming the limit it crossed',
  oversized.response.statusCode >= 400 && oversized.response.statusCode < 500 &&
  oversized.json?.error?.code === BlenderErrorCode.SCENE_PATCH_INVALID &&
  oversized.json.error.message === `The request body exceeded ${4 * 1024 * 1024} bytes.`,
  { status: oversized.response.statusCode, message: oversized.json?.error?.message })

// JSON that is not an object: `[]` parses, and would reach a handler that destructures fields off an array.
const arrayBody = await request('POST', '/deepblend/projects/demo/patch', '[]')
check('a body that is JSON but not an object is refused by name before any handler sees it',
  arrayBody.json?.error?.code === BlenderErrorCode.SCENE_PATCH_INVALID &&
  arrayBody.json.error.message === 'The request body is not a JSON object.',
  arrayBody.json ?? arrayBody.response.body)

// The settings card has ONE implementation: the class delegates to the contracts builder, so the panel and
// the model's `blender_capabilities` text cannot drift into two different stories about one machine.
const cardData = { installed: true, version: '5.2.1 LTS', gpu: { available: false, devices: [] }, renderSmokeTest: null, warnings: [] }
check('the UI class builds its settings card with the contracts builder, not a second copy',
  JSON.stringify(uiModule.default.buildCard(cardData)) === JSON.stringify(buildSettingsCard(cardData)),
  uiModule.default.buildCard(cardData))

// ---------------------------------------------------------------------------

const failed = results.filter(entry => !entry.ok)
console.log(`\nui plane: ${results.length - failed.length}/${results.length} check(s) passed`)
if (failed.length > 0) {
  console.error(`failed: ${failed.map(entry => entry.name).join('; ')}`)
  process.exit(1)
}
