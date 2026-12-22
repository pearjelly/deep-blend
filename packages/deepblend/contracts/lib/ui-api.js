/**
 * The workbench UI's contract: the HTTP route vocabulary and the view models
 * behind it (SPEC §14.2–§14.4).
 *
 * Why this lives in `contracts` and not in the UI package:
 *
 *  - **One place per word.** This repository has already paid five times for the
 *    same vocabulary written twice (D38, D43, D57, D60). M4 adds route paths,
 *    view ids, tool-card keys and the `dsh.client` id — so a path is spelled here
 *    once, and the Host router, the client plugin and the tests all read it.
 *  - **Testable without a browser.** Everything here is a pure function of Host
 *    data. The scene tree, the revision diff, the QA view and the approval badge
 *    are therefore covered by contract tests instead of by clicking.
 *  - **The browser holds no authority.** SPEC §14.3: the Host service owns the
 *    state; the client keeps a mirror and its own UI selections. A view model
 *    built here is built by the Host, per request, from `blenderStudio`.
 *
 * Plane: contracts (pure data and rules). No I/O, no Blender, no Cordis.
 */

import { RENDER_JOB_TERMINAL_STATUSES } from './render-job.js'
import { redactHome } from './redact.js'
import { resolveSubject } from './visual-composition.js'
import { resolveHandledCup } from './handled-cup.js'

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

/** Every UI route shares this prefix; the M0 settings route already did. */
export const UI_ROUTE_PREFIX = '/deepblend'

/** Marker in a `path` that captures the remainder of the request path. */
export const UI_REST_MARKER = '*'

/**
 * The complete route table.
 *
 * `write: true` marks a route that changes something on disk. Every one of them
 * is served by calling `blenderStudio` — the browser never touches a file, and
 * `deepblend/tests/contract/ui-api.test.mjs` asserts that the handler table has
 * exactly these ids and nothing else (a closed set, SPEC §20 M4 "所有写操作经过
 * Host").
 *
 * @type {ReadonlyArray<{ id: string, method: string, path: string, write: boolean, summary: string }>}
 */
export const UI_ROUTES = Object.freeze([
  { id: 'readiness.imageInput', method: 'POST', path: '/deepblend/readiness/image-input', write: true, summary: 'Explicitly test the configured review route with one randomized image input challenge.' },
  { id: 'capabilities', method: 'GET', path: '/deepblend/capabilities', write: false, summary: 'Blender capabilities and the settings card.' },
  // The first route this product serves FOR SOMEBODY ELSE TO READ. Everything else on this surface
  // exists so the workbench can render itself; this one exists so a user can hand a maintainer the
  // state of their machine. It is a READ route and it must stay one: an export that also changed
  // something would be a new write path wearing a diagnostic's name.
  { id: 'diagnostics', method: 'GET', path: '/deepblend/diagnostics', write: false, summary: 'A shareable diagnostic bundle: versions, configuration, store summary and recent failures.' },
  // The one route whose response is an HTML document rather than JSON: the
  // standalone fullscreen workbench (SPEC §20 M6). It is a READ route — it
  // answers with a page, and every write that page performs goes through the
  // routes below it. The page it serves loads this package's OWN client bundle
  // out of the boot graph, so the six tabs are rendered by one implementation
  // (`contract/workbench-page.test.mjs` is what holds that).
  { id: 'workbench.page', method: 'GET', path: '/deepblend/workbench', write: false, summary: 'The standalone fullscreen workbench document.' },
  { id: 'state', method: 'GET', path: '/deepblend/state', write: false, summary: 'Everything the panel needs to render itself from scratch.' },
  { id: 'recipes.list', method: 'GET', path: '/deepblend/recipes', write: false, summary: 'Validated local recipes and their editable parameters.' },
  { id: 'recipes.preview', method: 'GET', path: '/deepblend/recipes/:recipeId/:version/preview', write: false, summary: 'A hash-pinned recipe preview.' },
  { id: 'projects.list', method: 'GET', path: '/deepblend/projects', write: false, summary: 'Every project in the store.' },
  { id: 'projects.create', method: 'POST', path: '/deepblend/projects', write: true, summary: 'Create a project (title, optional seed scene).' },
  { id: 'project.overview', method: 'GET', path: '/deepblend/projects/:projectId', write: false, summary: 'One project: summary, revisions, current digest.' },
  { id: 'project.scene', method: 'GET', path: '/deepblend/projects/:projectId/scene', write: false, summary: 'The Scene Tree of a revision.' },
  { id: 'project.revisions', method: 'GET', path: '/deepblend/projects/:projectId/revisions', write: false, summary: 'Every revision with its manifest and QA verdict.' },
  { id: 'project.revision', method: 'GET', path: '/deepblend/projects/:projectId/revisions/:revision', write: false, summary: 'One revision in full: manifest, QA, previews, operations.' },
  { id: 'project.diff', method: 'GET', path: '/deepblend/projects/:projectId/diff', write: false, summary: 'Structural diff between two revisions (?from=&to=).' },
  { id: 'project.qa', method: 'GET', path: '/deepblend/projects/:projectId/qa', write: false, summary: 'The QA view of a revision (?revision=).' },
  { id: 'project.previews', method: 'GET', path: '/deepblend/projects/:projectId/previews', write: false, summary: 'Preview sets per revision, for Preview Compare.' },
  { id: 'project.preview', method: 'POST', path: '/deepblend/projects/:projectId/preview', write: true, summary: 'Render the low-cost multi-view preview (and its contact sheet).' },
  { id: 'project.referenceImage.upload', method: 'POST', path: '/deepblend/projects/:projectId/reference-images', write: true, summary: 'Upload a PNG or JPEG as a project asset; saving the brief creates its revision reference.' },
  { id: 'project.assets.list', method: 'GET', path: '/deepblend/projects/:projectId/assets', write: false, summary: 'List staged assets and the selected revision references, with current Host limits.' },
  { id: 'project.assets.upload', method: 'POST', path: '/deepblend/projects/:projectId/assets', write: true, summary: 'Upload local asset bytes into project storage without creating a scene revision.' },
  { id: 'project.assetUploads.create', method: 'POST', path: '/deepblend/projects/:projectId/asset-uploads', write: true, summary: 'Create a bounded model resource upload from a relative-path manifest.' },
  { id: 'project.assetUploads.get', method: 'GET', path: '/deepblend/projects/:projectId/asset-uploads/:uploadId', write: false, summary: 'Read received bytes or recover a completed asset upload receipt.' },
  { id: 'project.assetUploads.file', method: 'POST', path: '/deepblend/projects/:projectId/asset-uploads/:uploadId/files/:fileId', write: true, summary: 'Receive the original bytes of one declared upload member.' },
  { id: 'project.assetUploads.complete', method: 'POST', path: '/deepblend/projects/:projectId/asset-uploads/:uploadId/complete', write: true, summary: 'Register a complete model resource bundle without changing the scene revision.' },
  { id: 'project.assetUploads.cancel', method: 'POST', path: '/deepblend/projects/:projectId/asset-uploads/:uploadId/cancel', write: true, summary: 'Cancel private upload work, or return its already committed asset receipt.' },
  { id: 'project.assets.preview', method: 'POST', path: '/deepblend/projects/:projectId/assets/:assetId/preview', write: true, summary: 'Inspect and preview one hash-pinned asset in isolation without changing the scene.' },
  { id: 'project.review', method: 'POST', path: '/deepblend/projects/:projectId/review', write: true, summary: 'Explicitly render and consult the visual reviewer for one revision.' },
  { id: 'project.autofix', method: 'POST', path: '/deepblend/projects/:projectId/autofix', write: true, summary: 'Explicitly run a bounded visual correction loop for one revision.' },
  { id: 'project.patch', method: 'POST', path: '/deepblend/projects/:projectId/patch', write: true, summary: 'Apply a ScenePatch as one atomic revision.' },
  { id: 'project.halfLap.preview', method: 'POST', path: '/deepblend/projects/:projectId/half-lap-preview', write: true, summary: 'Render both slot faces of a draft timber joint without saving a revision.' },
  { id: 'project.timberUv.preview', method: 'POST', path: '/deepblend/projects/:projectId/timber-uv-preview', write: true, summary: 'Render a shared UV draft for a saved timber joint from a saved camera.' },
  { id: 'project.recipeParameters', method: 'GET', path: '/deepblend/projects/:projectId/recipe-parameters', write: false, summary: 'Read saved assembly controls at one revision.' },
  { id: 'project.recipeParameters.update', method: 'POST', path: '/deepblend/projects/:projectId/recipe-parameters', write: true, summary: 'Save bounded assembly dimensions as an atomic revision.' },
  { id: 'project.surfacePlacement', method: 'POST', path: '/deepblend/projects/:projectId/surface-placement', write: true, summary: 'Measure and save an explicit entity or complete supported lamp placement.' },
  { id: 'project.cameraFit', method: 'POST', path: '/deepblend/projects/:projectId/camera-fit', write: true, summary: 'Save a new static camera after independently verifying complete selected geometry fits the frame.' },
  { id: 'project.photographyReuse', method: 'POST', path: '/deepblend/projects/:projectId/photography-reuse', write: true, summary: 'Explicitly inspect saved product bounds and return an adapted photography draft without saving a scene.' },
  { id: 'project.restore', method: 'POST', path: '/deepblend/projects/:projectId/restore', write: true, summary: 'Move the current revision pointer to a saved revision, preserving history without creating a new revision.' },
  { id: 'project.jobs', method: 'GET', path: '/deepblend/projects/:projectId/jobs', write: false, summary: 'Render/export jobs of a project.' },
  { id: 'project.job', method: 'GET', path: '/deepblend/projects/:projectId/jobs/:jobId', write: false, summary: 'One job with its live progress.' },
  { id: 'project.job.video', method: 'GET', path: '/deepblend/projects/:projectId/jobs/:jobId/video', write: false, summary: 'Download the verified video for one explicit job and revision.' },
  { id: 'project.job.frame', method: 'GET', path: '/deepblend/projects/:projectId/jobs/:jobId/frames/:frame', write: false, summary: 'Download a provenance-bound frame from a completed render job.' },
  { id: 'project.motionPreview.create', method: 'POST', path: '/deepblend/projects/:projectId/motion-previews', write: true, summary: 'Render a private camera motion candidate without publishing a revision.' },
  { id: 'project.motionPreview.video', method: 'GET', path: '/deepblend/projects/:projectId/motion-previews/:candidateId/video', write: false, summary: 'Play a verified private camera motion preview.' },
  { id: 'project.motionPreview.save', method: 'POST', path: '/deepblend/projects/:projectId/motion-previews/:candidateId/save', write: true, summary: 'Save the explicitly accepted camera motion candidate.' },
  { id: 'project.motionPreview.discard', method: 'POST', path: '/deepblend/projects/:projectId/motion-previews/:candidateId/discard', write: true, summary: 'Discard an unpublished camera motion candidate.' },
  { id: 'project.job.cancel', method: 'POST', path: '/deepblend/projects/:projectId/jobs/:jobId/cancel', write: true, summary: 'Cancel a running job and verify the process is gone.' },
  { id: 'project.render', method: 'POST', path: '/deepblend/projects/:projectId/render', write: true, summary: 'Start a delivery render (or resume one).' },
  { id: 'project.editableSnapshots.create', method: 'POST', path: '/deepblend/projects/:projectId/editable-snapshots', write: true, summary: 'Prepare or resume an immutable editable snapshot of one explicit revision.' },
  { id: 'project.editableSnapshots.selectedPosters', method: 'POST', path: '/deepblend/projects/:projectId/editable-snapshots/selected-posters', write: true, summary: 'Prepare or resume an immutable editable snapshot containing only the explicitly confirmed posters of one revision.' },
  { id: 'project.editableSnapshots.get', method: 'GET', path: '/deepblend/projects/:projectId/editable-snapshots/:exportId', write: false, summary: 'Read the fixed snapshot request and preparation state.' },
  { id: 'project.editableSnapshots.cancel', method: 'POST', path: '/deepblend/projects/:projectId/editable-snapshots/:exportId/cancel', write: true, summary: 'Cancel unfinished snapshot preparation without removing a ready export.' },
  { id: 'project.editableSnapshots.download', method: 'GET', path: '/deepblend/projects/:projectId/editable-snapshots/:exportId/download', write: false, summary: 'Download a verified ready snapshot through a bounded stream.' },
  { id: 'project.posters.list', method: 'GET', path: '/deepblend/projects/:projectId/posters', write: false, summary: 'List composed PNG posters for a project.' },
  { id: 'project.posters.compose', method: 'POST', path: '/deepblend/projects/:projectId/posters', write: true, summary: 'Compose a PNG poster from a saved 3D render or preview using native sharp + SVG.' },
  { id: 'project.posters.download', method: 'GET', path: '/deepblend/projects/:projectId/posters/:posterId/download', write: false, summary: 'Download a verified composed poster PNG.' },
  { id: 'artifacts.open', method: 'GET', path: '/deepblend/artifacts/:projectId/*', write: false, summary: 'Serve one project-relative artifact (a preview PNG).' },
])

/**
 * Decode the tail a `*` captured.
 *
 * The tail is the ONE route parameter that is handed to a path guard
 * (`readArtifact` → `resolveInside`), and a guard that receives `%2e%2e%2f` text
 * cannot recognize it as `..` — it would look for a file literally named that.
 * Decoding here means the guard sees the path the request actually names, which
 * is the only form in which refusing it is meaningful. A malformed escape is
 * kept verbatim: it names no file either way, and the guard answers 404 rather
 * than the router throwing before a response exists.
 *
 * @param {string[]} segments
 * @returns {string}
 */
function decodePathTail(segments) {
  const raw = segments.join('/')
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}

/**
 * Compile one route path into a matcher.
 *
 * Small on purpose: segment-wise, `:name` captures one segment, `*` captures the
 * rest. A hand-written router keeps the route table the single source of truth
 * (a framework would want its own spelling of the same paths).
 *
 * @param {string} path
 * @returns {(segments: string[]) => Record<string, string> | null}
 */
function compilePath(path) {
  const parts = path.split('/').filter(part => part.length > 0)
  return (segments) => {
    /** @type {Record<string, string>} */
    const params = {}
    for (let index = 0; index < parts.length; index += 1) {
      const part = parts[index]
      if (part === UI_REST_MARKER) {
        if (index >= segments.length) return null
        params.rest = decodePathTail(segments.slice(index))
        return params
      }
      const segment = segments[index]
      if (segment === undefined) return null
      if (part.startsWith(':')) params[part.slice(1)] = decodeURIComponent(segment)
      else if (part !== segment) return null
    }
    return segments.length === parts.length ? params : null
  }
}

const COMPILED_ROUTES = UI_ROUTES.map(route => ({ route, match: compilePath(route.path) }))

/**
 * Resolve a request to a route.
 *
 * @param {string} method - HTTP method; only the table's own methods match.
 * @param {string} pathname - request path without the query string.
 * @returns {{ route: object, params: Record<string, string> } | null}
 * @throws {Error} when the table contains two routes with one id (a programming error).
 */
export function matchUiRoute(method, pathname) {
  const segments = String(pathname ?? '').split('/').filter(part => part.length > 0)
  for (const entry of COMPILED_ROUTES) {
    if (entry.route.method !== method) continue
    const params = entry.match(segments)
    if (params !== null) return { route: entry.route, params }
  }
  return null
}

/** The routes a browser may POST to. Used by the acceptance test as a closed set. */
export function writeRouteIds() {
  return UI_ROUTES.filter(route => route.write).map(route => route.id)
}

// ---------------------------------------------------------------------------
// Panel vocabulary
// ---------------------------------------------------------------------------

/**
 * The M4 deliverables, as the panel's own navigation.
 *
 * SPEC §20 M4 lists nine items; the sidebar entry, the tool cards, the settings
 * page and the approval display are seats elsewhere (they are not panel views).
 * The panel therefore renders these six, and `deepblend/tests/contract/ui-api.test.mjs`
 * asserts that every deliverable is reachable from exactly one of the two lists.
 */
export const UI_PANEL_VIEWS = Object.freeze([
  { id: 'projects', label: '项目', summary: 'Projects and the create form (SPEC §20 M4 "不进入文件系统即可管理项目").' },
  { id: 'scene', label: '场景树', summary: 'Scene Tree of a revision.' },
  { id: 'preview', label: '预览对比', summary: 'Preview Compare: two revisions side by side.' },
  { id: 'jobs', label: '任务', summary: 'Jobs with live progress, cancel and the approval threshold.' },
  { id: 'qa', label: 'QA', summary: 'Technical and measured issues of a revision.' },
  { id: 'revisions', label: '版本', summary: 'Revisions, their diffs and restore.' },
])

/**
 * The two slots a preview render writes its contact sheet into.
 *
 * A preview render REPLACES its own image (D28/D69), so on its own it can only ever
 * show you the present. Keeping one generation back is what makes SPEC §14.2's
 * 「Preview 前后对比」 mean something for a change you just made: the pair is
 * *上一次渲染 / 本次渲染* of one revision — a different axis from comparing two
 * revisions, and the one a person reaches for right after clicking render.
 *
 * One spelling, read by the Host (which writes the slots), the client (which
 * displays them) and the suite that asserts the pair exists.
 */
export const PREVIEW_SHEET_SLOTS = Object.freeze({
  /** The sheet this render just composed. */
  current: 'preview-current',
  /** The sheet the previous render composed, kept for comparison. */
  previous: 'preview-previous',
})

/** The sidebar entry id — also the `main` panel key it selects. */
export const UI_PANEL_ID = 'deepblend'

/** Label of the sidebar entry, the settings page and the panel itself. */
export const UI_PANEL_LABEL = 'Blender'

// ---------------------------------------------------------------------------
// View models
// ---------------------------------------------------------------------------

/** Deep-clone through JSON so a view model never shares a live object. */
function clone(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value))
}

/** Stable stringify with sorted keys, for comparing two items field by field. */
function canonical(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value ?? null)
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  const keys = Object.keys(value).sort()
  return `{${keys.map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`
}

/** The fields of two objects that differ, as `{ field, from, to }`. */
function changedFields(before, after) {
  const keys = [...new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])].sort()
  const changes = []
  for (const key of keys) {
    const from = before?.[key]
    const to = after?.[key]
    if (canonical(from) === canonical(to)) continue
    changes.push({ field: key, from: clone(from) ?? null, to: clone(to) ?? null })
  }
  return changes
}

/**
 * One comparable collection in a SceneSpec: how the diff addresses it.
 *
 * The key is the entity kind from the document, so a diff of two revisions says
 * `entities/watch-body` rather than "item 4".
 */
const DIFF_COLLECTIONS = Object.freeze([
  { key: 'entities', idField: 'id' },
  { key: 'materials', idField: 'id' },
  { key: 'lights', idField: 'id' },
  { key: 'cameras', idField: 'id' },
  { key: 'shots', idField: 'id' },
  { key: 'animationTracks', idField: 'id' },
  { key: 'assets', idField: 'id' },
])

/**
 * Structural diff of two SceneSpec documents (SPEC §14.4 `diffRevisions`).
 *
 * Deliberately structural rather than textual: "r0020 added 7 animation tracks"
 * is what a human comparing revisions needs, while a text diff of two 400-line
 * JSON documents is unreadable and reorders on every write.
 *
 * @param {object} from - the older spec
 * @param {object} to - the newer spec
 * @param {{ fromRevision?: string, toRevision?: string }} [context]
 * @returns {Record<string, unknown>}
 */
export function buildRevisionDiff(from, to, context = {}) {
  /** @type {Record<string, unknown>} */
  const collections = {}
  const comparable = DIFF_COLLECTIONS.map(({ key, idField }) => ({ key, identify: item => item[idField] }))
  if (from?.halfLaps?.length || to?.halfLaps?.length) {
    comparable.push({ key: 'halfLaps', identify: joint => [joint.lowerEntityId, joint.upperEntityId].sort().join(' / ') })
  }
  for (const { key, identify } of comparable) {
    const before = new Map((from?.[key] ?? []).map(item => [identify(item), item]))
    const after = new Map((to?.[key] ?? []).map(item => [identify(item), item]))
    const added = [...after.keys()].filter(id => !before.has(id)).sort()
    const removed = [...before.keys()].filter(id => !after.has(id)).sort()
    const changed = []
    for (const id of [...after.keys()].filter(candidate => before.has(candidate)).sort()) {
      const fields = changedFields(before.get(id), after.get(id))
      if (fields.length > 0) changed.push({ id, fields })
    }
    collections[key] = { added, removed, changed }
  }

  const projectChanges = changedFields(from?.project, to?.project)
  const worldChanges = changedFields(from?.world ?? null, to?.world ?? null)
  const renderProfileChanges = changedFields(from?.renderProfiles, to?.renderProfiles)

  const totalChanges = Object.values(collections)
    .reduce((sum, entry) => sum + entry.added.length + entry.removed.length + entry.changed.length, 0)
    + projectChanges.length + worldChanges.length + renderProfileChanges.length

  return {
    fromRevision: context.fromRevision ?? null,
    toRevision: context.toRevision ?? null,
    identical: totalChanges === 0,
    totalChanges,
    collections,
    project: projectChanges,
    world: worldChanges,
    renderProfiles: renderProfileChanges,
  }
}

/**
 * The Scene Tree (SPEC §14.2 "Scene Tree").
 *
 * One tree of the SceneSpec's own collections under their Blender collection
 * names, because those names are what the compiled `.blend` actually contains
 * (`collectionNameForKind`). A tree that invented its own grouping would send a
 * human looking for a collection that does not exist in the outliner.
 *
 * @param {object} spec - a SceneSpec document
 * @param {{ revision?: string, digest?: string, compiled?: object|null, assetParts?: object[] }} [context]
 * @returns {Record<string, unknown>}
 */
export function buildSceneTree(spec, context = {}) {
  const entities = spec?.entities ?? []
  const lights = spec?.lights ?? []
  const cameras = spec?.cameras ?? []
  const materials = spec?.materials ?? []
  const shots = spec?.shots ?? []
  const tracks = spec?.animationTracks ?? []
  const assets = spec?.assets ?? []
  // Only the compiled revision knows imported part selectors and original slots.
  // A spec alone cannot supply an inventory, even when it declares bindings.
  const assetParts = context.assetParts ?? []

  /** @type {Record<string, unknown[]>} */
  const nodes = {
    entities: entities.map(entity => ({
      id: entity.id,
      kind: entity.type,
      shape: entity.generator?.shape ?? null,
      generator: clone(entity.generator?.shape === 'handled_cup'
        ? resolveHandledCup(entity.generator) : entity.generator ?? null),
      modifiers: clone(entity.modifiers ?? []),
      assetId: entity.assetId ?? null,
      materialId: entity.materialId ?? null,
      materialBindings: clone(entity.materialBindings ?? []),
      assetParts: clone(assetParts.filter(part => part.entityId === entity.id)),
      visible: entity.visible ?? true,
      tags: clone(entity.tags ?? []),
      locked: entity.locked === true,
      transform: clone(entity.transform ?? null),
      detail: entity.detail ?? null,
    })),
    materials: materials.map(material => ({
      id: material.id,
      shader: material.shader ?? null,
      parameters: clone(material.parameters ?? null),
      definition: clone(material),
    })),
    lights: lights.map(light => ({
      id: light.id,
      type: light.type ?? null,
      energy: light.energy ?? null,
      definition: clone(light),
      transform: clone(light.transform ?? null),
    })),
    cameras: cameras.map(camera => ({
      id: camera.id,
      role: camera.role ?? null,
      lens: camera.lens ?? null,
      definition: clone(camera),
      targetEntityId: camera.targetEntityId ?? null,
      isActive: (spec?.project?.activeCamera ?? null) === camera.id,
    })),
    shots: shots.map(shot => ({ id: shot.id, cameraId: shot.cameraId ?? null, frameRange: clone(shot.frameRange ?? null), description: shot.description ?? null })),
    animationTracks: tracks.map(track => ({
      id: track.id,
      targetKind: track.targetKind ?? 'entity',
      targetId: track.targetEntityId ?? track.targetCameraId ?? track.targetMaterialId ?? null,
      property: track.property ?? null,
      keyframes: (track.keyframes ?? []).length,
      frameRange: (track.keyframes ?? []).length === 0
        ? null
        : [track.keyframes[0].frame, track.keyframes[track.keyframes.length - 1].frame],
    })),
    assets: assets.map(asset => ({ id: asset.id, type: asset.type ?? null, path: asset.path ?? null, sha256: asset.sha256 ?? null })),
  }

  return {
    revision: context.revision ?? null,
    digest: context.digest ?? null,
    project: {
      id: spec?.project?.id ?? null,
      title: spec?.project?.title ?? null,
      goal: spec?.project?.goal ?? '',
      referenceImages: clone(spec?.project?.referenceImages ?? []),
      reviewSubjectId: spec?.project?.reviewSubjectId ?? null,
      fps: spec?.project?.fps ?? null,
      frameStart: spec?.project?.frameStart ?? null,
      frameEnd: spec?.project?.frameEnd ?? null,
      aspectRatio: spec?.project?.aspectRatio ?? null,
      activeCamera: spec?.project?.activeCamera ?? null,
    },
    renderProfiles: clone(spec?.renderProfiles ?? null),
    world: clone(spec?.world ?? null),
    ...(spec?.halfLaps?.length ? { halfLaps: clone(spec.halfLaps) } : {}),
    reviewSubject: clone(resolveSubject(spec)),
    assetParts: clone(assetParts),
    counts: {
      entities: nodes.entities.length,
      materials: nodes.materials.length,
      lights: nodes.lights.length,
      cameras: nodes.cameras.length,
      shots: nodes.shots.length,
      animationTracks: nodes.animationTracks.length,
      assets: nodes.assets.length,
    },
    nodes,
    compiledAvailable: context.compiled !== undefined && context.compiled !== null,
  }
}

/**
 * The QA view (SPEC §14.2 "QA Issues").
 *
 * Two independent sources, reported side by side and never merged: the technical
 * validation stored with the revision, and the measured issues of the most recent
 * visual review. Merging them would hide which one said what — and M2's whole
 * argument is that they are separate evidence. The field names are the ones the
 * producers actually write (`validation.json`: `{ semantic, technical }`; the
 * review document: `issues` measured here, `reported` authored by the model).
 *
 * @param {object} input
 * @param {string} input.projectId
 * @param {string} input.revision
 * @param {object|null} [input.validation] - `revisions/<r>/validation.json`
 * @param {object|null} [input.review] - the latest recorded review document
 * @returns {Record<string, unknown>}
 */
export function buildQaView({ projectId, revision, validation = null, review = null, locale = 'zh' }) {
  const en = String(locale || '').toLowerCase().startsWith('en')
  const technical = validation?.technical ?? null
  const semantic = validation?.semantic ?? null
  const errors = technical?.errors ?? []
  const notices = semantic?.notices ?? []
  const measured = review?.issues ?? []
  const reported = review?.reported ?? []
  const rejected = review?.rejected ?? []
  const reviewer = review?.reviewer ?? null

  return {
    projectId,
    revision,
    technical: {
      available: technical !== null,
      ok: technical?.ok !== false,
      errorCount: errors.length,
      errors: errors.map(entry => ({
        code: entry.code ?? null,
        message: entry.message ?? null,
        detail: clone(entry.detail ?? null),
      })),
      counts: clone(technical?.counts ?? null),
      frameRange: clone(technical?.frameRange ?? null),
      engine: technical?.engine ?? null,
      activeCamera: technical?.activeCamera ?? null,
    },
    semantic: {
      ok: semantic?.ok !== false,
      noticeCount: notices.length,
      notices: notices.map(entry => ({ code: entry.code ?? null, message: entry.message ?? null })),
    },
    visual: {
      available: review !== null,
      score: review?.score ?? null,
      pass: review?.pass ?? null,
      artistic: clone(review?.referenceInputError ? { status: 'unassessable', dimensions: {} } : review?.artistic ?? { status: 'unassessable', dimensions: {} }),
      referenceImages: clone(review?.referenceImages ?? []),
      reviewInputsDigest: review?.reviewInputsDigest ?? null,
      inputScope: clone(review?.inputScope ?? null),
      referenceInputError: clone(review?.referenceInputError ?? null),
      iteration: review?.iteration ?? null,
      subjectId: review?.subjectId ?? null,
      subject: clone(review?.subject ?? null),
      viewCount: review?.viewCount ?? null,
      sheet: clone(review?.sheet ?? null),
      measuredIssueCount: measured.length,
      measuredIssues: measured.map(issue => ({
        code: issue.code ?? null,
        severity: issue.severity ?? null,
        category: issue.category ?? null,
        viewId: issue.viewId ?? null,
        objectIds: issue.objectIds ?? (issue.objectId ? [issue.objectId] : []),
        evidence: issue.evidence ?? null,
      })),
      reviewerAvailable: reviewer !== null,
      reviewerError: reviewer?.error ? String(reviewer.error.message ?? reviewer.error) : null,
      reviewerModel: reviewer?.model ?? null,
      findingCount: reported.length,
      findings: reported.map(finding => ({
        viewId: finding.viewId ?? null,
        category: finding.category ?? null,
        severity: finding.severity ?? null,
        evidence: finding.evidence ?? null,
        confidence: finding.confidence ?? null,
      })),
      rejectedFindingCount: rejected.length,
    },
    issueCount: errors.length + measured.length + reported.length,
    summary: validation === null && review === null
      ? (en
        ? 'No QA records for this revision yet: technical validation runs on save, and visual review runs on demand.'
        : '这个 revision 还没有 QA 记录：技术校验随 revision 一起写入，视觉评审需要显式运行。')
      : (en
        ? `${errors.length} technical error(s); ${measured.length} measured issue(s); ${reported.length} reviewer finding(s).`
        : `技术错误 ${errors.length} 条；测量问题 ${measured.length} 条；审查器 finding ${reported.length} 条。`),
  }
}

/**
 * The approval display (SPEC §14.2 "Approval", §15.1).
 *
 * M3 already records the cost threshold on a delivery job; M4 shows it. Nothing
 * here gates anything — the plane that can block a start belongs to the harness
 * approval prompt, which is M5 — and saying so in the payload is the point: a UI
 * that implied it had blocked a render would be lying.
 *
 * @param {object} input
 * @param {object} input.record - the stored render-job record
 * @param {number} input.threshold - `requireApprovalAboveFrames`
 * @returns {Record<string, unknown>}
 */
export function buildApprovalView({ record, threshold, locale = 'zh' }) {
  const en = String(locale || '').toLowerCase().startsWith('en')
  const frames = record?.expectedFrames ?? 0
  const required = typeof threshold === 'number' && frames > threshold
  const recorded = (record?.warnings ?? []).find(entry => entry?.detail?.threshold === threshold) ?? null
  return {
    required,
    threshold,
    frames,
    // The warning M3 wrote is the record that the requirement was noticed; the
    // UI reports the same fact rather than recomputing an opinion about it.
    recorded: recorded !== null,
    recordedMessage: recorded?.message ?? null,
    // M5 changed what this word means. Through M4 the threshold was a NOTE attached
    // to a job that had already started, and the view said `display-only` so that a
    // panel could not imply it had gated anything. The gate now exists and lives in
    // the host: an over-threshold render that arrives without a grant is refused with
    // `RENDER_APPROVAL_REQUIRED` before a job is allocated, and the model obtains the
    // grant through the harness's own approval plane.
    plane: 'enforced',
    note: en
      ? 'Above the threshold, the Host rejects unapproved renders (RENDER_APPROVAL_REQUIRED, allocating no job); ' +
        'the agent resubmits after obtaining approval through the harness approval plane.'
      : '阈值以上，Host 会拒绝没有授权的渲染（RENDER_APPROVAL_REQUIRED，且不分配任何 job）；' +
        '模型侧经 harness 审批平面取得授权后才会重提。',
  }
}

/**
 * One job, as the Jobs view renders it.
 *
 * @param {object} job - canonical job from `blenderStudio`
 * @param {{ threshold: number }} options
 * @returns {Record<string, unknown>}
 */
export function buildJobView(job, options) {
  const expected = job.expectedFrames ?? 0
  const completed = job.completedFrames ?? 0
  const live = !RENDER_JOB_TERMINAL_STATUSES.includes(job.status)
  return {
    ...clone(job),
    progress: {
      completed,
      expected,
      percent: expected === 0 ? 0 : Math.round((completed / expected) * 1000) / 10,
      missing: (job.missingFrames ?? []).length,
      corrupt: (job.corruptFrames ?? []).length,
      live,
    },
    // Both answers come from the state machine in `render-job.js` rather than
    // from a list written here: a second opinion about which statuses are
    // terminal is exactly the copy that rots (D38, D43, D57, D60).
    cancelable: live,
    resumable: job.persistencePending !== true && ['failed', 'cancelled', 'recovering'].includes(job.status),
    deliverable: job.status === 'completed' && job.delivery !== null,
    approval: buildApprovalView({
      record: { expectedFrames: expected, warnings: job.warnings ?? [] },
      threshold: options?.threshold ?? Number.POSITIVE_INFINITY,
      locale: options?.locale,
    }),
    detail: describeJobForHuman(job, { locale: options?.locale }),
    provenanceDisplay: describeFrameProvenance(job.provenance),
  }
}

/** Bounded display facts from the same source summary; the client localizes labels. */
function describeFrameProvenance(provenance) {
  if (!provenance) return null
  const groups = provenance.groups ?? []
  const framesLabel = frames => {
    const ranges = []
    for (let i = 0; i < frames.length;) {
      const start = frames[i]; let end = start
      while (frames[++i] === end + 1) end = frames[i]
      ranges.push(start === end ? String(start) : `${start}–${end}`)
    }
    return ranges.slice(0, 8).join(', ') + (ranges.length > 8 ? '…' : '')
  }
  return {
    mixed: provenance.configuration === 'mixed',
    uncheckedCount: provenance.uncheckedFrameCount ?? 0,
    groups: groups.slice(0, 8).map(group => ({
      engine: group.renderConfig.engine, resolution: group.renderConfig.resolution?.join('×'),
      samples: group.renderConfig.samples, frames: framesLabel(group.frames), frameCount: group.frames.length,
    })),
    moreGroups: Math.max(0, groups.length - 8),
    unknownCount: provenance.unknownFrameCount ?? provenance.unknownFrames?.length ?? 0,
    missingCount: provenance.missingFrameCount ?? provenance.missingFrames?.length ?? 0,
  }
}

/**
 * One line a human can read without knowing the state machine.
 *
 * @param {object} job
 * @returns {string}
 */
export function describeJobForHuman(job, options = {}) {
  const en = String(options?.locale || '').toLowerCase().startsWith('en')
  const frames = en
    ? `${job.completedFrames ?? 0}/${job.expectedFrames ?? 0} frames`
    : `${job.completedFrames ?? 0}/${job.expectedFrames ?? 0} 帧`
  if (job.persistencePending === true) {
    return en
      ? `Job stopped before results could be saved: ${frames}. Check disk space and write permissions, refresh, then resume.`
      : `任务已停止，但结果尚未保存：${frames}。请检查磁盘空间及写入权限后刷新，再继续任务。`
  }
  switch (job.status) {
    case 'queued': return en ? `Queued: ${frames}` : `排队中：${frames}`
    case 'running': return job.estimatedRemainingMs === null || job.estimatedRemainingMs === undefined
      ? (en ? `Rendering: ${frames}` : `渲染中：${frames}`)
      : (en
        ? `Rendering: ${frames}, ~${formatDuration(job.estimatedRemainingMs, { locale: 'en' })} remaining`
        : `渲染中：${frames}，预计还剩 ${formatDuration(job.estimatedRemainingMs)}`)
    case 'stopping': return en ? `Stopping: ${frames}` : `正在停止：${frames}`
    case 'recovering': return en ? `Process exited; resume from missing frames: ${frames}` : `进程已消失，可从缺失帧继续：${frames}`
    case 'completed': return job.delivery === null
      ? (en ? `Completed: ${frames}` : `已完成：${frames}`)
      : job.delivery?.kind === 'still'
        ? (en ? `Delivered: ${frames}, image provenance verified` : `已交付：${frames}，图片来源已核验`)
        : (en ? `Delivered: ${frames}, video verified` : `已交付：${frames}，视频已校验`)
    case 'failed': return en
      ? `Failed (${job.errorCode ?? 'unclassified'}): ${frames}, resumable`
      : `失败（${job.errorCode ?? '未分类'}）：${frames}，可继续渲染`
    case 'cancelled': return en ? `Cancelled: ${frames}, resumable` : `已取消：${frames}，可继续渲染`
    default: return en ? `${job.status}: ${frames}` : `${job.status}：${frames}`
  }
}

/** Human duration from milliseconds. @param {number} ms */
export function formatDuration(ms, options = {}) {
  if (!Number.isFinite(ms) || ms < 0) return '—'
  const en = String(options?.locale || '').toLowerCase().startsWith('en')
  const seconds = Math.round(ms / 1000)
  if (seconds < 60) return en ? `${seconds}s` : `${seconds} 秒`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return en ? `${minutes}m ${seconds % 60}s` : `${minutes} 分 ${seconds % 60} 秒`
  return en ? `${Math.floor(minutes / 60)}h ${minutes % 60}m` : `${Math.floor(minutes / 60)} 小时 ${minutes % 60} 分`
}

/**
 * The settings card (SPEC §14.2 "Blender 能力设置卡").
 *
 * Built from canonical capabilities and nothing else, so the card can never
 * disagree with what `blender_capabilities` reports to the model.
 *
 * @param {Record<string, any>} data - canonical capabilities
 * @returns {Record<string, unknown>}
 */
export function buildSettingsCard(data, options = {}) {
  const en = String(options?.locale || '').toLowerCase().startsWith('en')
  const engines = Object.entries(data?.engines ?? {})
    .filter(([, probe]) => probe?.available)
    .map(([id]) => id)

  return {
    title: 'Blender',
    status: data?.installed ? 'ready' : 'missing',
    statusLabel: data?.installed ? (en ? 'Ready' : '可用') : (en ? 'Not installed' : '未安装'),
    rows: [
      { label: en ? 'Executable' : '可执行文件', value: data?.executable?.resolved ?? (en ? 'Not resolved' : '未解析到') },
      { label: en ? 'Configured path' : '配置路径', value: data?.executable?.requested ?? '—' },
      // What to do about it, when the host has something to say. It is omitted rather than rendered
      // empty when there is no advice, because a blank row in a status card reads as a missing field.
      ...(typeof data?.executable?.advice === 'string' && data.executable.advice.length > 0
        ? [{ label: en ? 'Next step' : '下一步', value: data.executable.advice }]
        : []),
      { label: en ? 'Version' : '版本', value: data?.version ?? '—' },
      { label: en ? 'Bundled Python' : '内嵌 Python', value: data?.pythonVersion ?? '—' },
      { label: en ? 'Available engines' : '可用引擎', value: engines.length > 0 ? engines.join(', ') : (en ? 'None' : '无') },
      { label: en ? 'Preferred engine' : '首选引擎', value: data?.bestAvailableEngine ?? '—' },
      {
        label: 'GPU',
        value: data?.gpu?.available
          ? `${(data.gpu.devices ?? []).join(', ')}${data.gpu.preferredBackend ? ` (${data.gpu.preferredBackend})` : ''}`
          : (en ? 'Not detected (CPU rendering)' : '未检测到（CPU 渲染）'),
      },
      { label: en ? 'Import formats' : '导入格式', value: (data?.formats?.import ?? []).join(', ') || (en ? 'None' : '无') },
      { label: en ? 'Export formats' : '导出格式', value: (data?.formats?.export ?? []).join(', ') || (en ? 'None' : '无') },
      {
        label: en ? 'Headless render self-test' : '无头渲染自检',
        value: data?.renderSmokeTest
          ? (data.renderSmokeTest.ok
            ? (en
              ? `Passed (${data.renderSmokeTest.engine}, ${data.renderSmokeTest.bytes} bytes)`
              : `通过（${data.renderSmokeTest.engine}，${data.renderSmokeTest.bytes} 字节）`)
            : (en
              ? `Failed${data.renderSmokeTest.error ? `: ${data.renderSmokeTest.error}` : ''}`
              : `失败${data.renderSmokeTest.error ? `：${data.renderSmokeTest.error}` : ''}`))
          : '—',
      },
    ],
    warnings: (data?.warnings ?? []).map(entry => ({ code: entry.code, message: entry.message })),
    probedAt: data?.probedAt ?? null,
  }
}

// ---------------------------------------------------------------------------
// The diagnostic bundle
// ---------------------------------------------------------------------------

/** What this document is. A reader who is handed one file needs to know before parsing it. */
export const DIAGNOSTICS_FORMAT = 'deepblend-diagnostics'

/**
 * The bundle's own version, bumped when a reader would have to change.
 *
 * NOT the product's version. The two move for different reasons: this one changes when the SHAPE of
 * the document changes, and the product's changes when anything ships. A maintainer reading a bundle
 * from an older release needs the first number to be meaningful on its own.
 */
export const DIAGNOSTICS_FORMAT_VERSION = 1

/** How many jobs per project the bundle carries. A cap, and the bundle says it was applied. */
export const DIAGNOSTICS_JOB_LIMIT = 20

/** How many failures the bundle carries in total. */
export const DIAGNOSTICS_FAILURE_LIMIT = 50

/**
 * Every string in a value, with the home prefix replaced. Keys are left alone: a key is this
 * product's own vocabulary, and a path can never be one.
 *
 * @param {unknown} value
 * @param {string|null} home
 * @returns {unknown}
 */
function redactHomeDeep(value, home) {
  if (typeof value === 'string') return redactHome(value, home)
  if (Array.isArray(value)) return value.map(entry => redactHomeDeep(entry, home))
  if (value !== null && typeof value === 'object') {
    /** @type {Record<string, unknown>} */
    const out = {}
    for (const [key, entry] of Object.entries(value)) out[key] = redactHomeDeep(entry, home)
    return out
  }
  return value
}

/**
 * The shareable diagnostic bundle (ledger C10).
 *
 * WHY IT IS A PURE BUILDER IN THIS PACKAGE
 * ----------------------------------------
 * The same reason `buildSettingsCard` is: what a user sends to somebody else is a contract, and a
 * contract that is assembled inline in an HTTP handler can only be tested through a running server.
 * Everything here is passed IN — including `generatedAt`, because a builder that read the clock would
 * make its own test non-deterministic.
 *
 * WHAT IT CARRIES, AND WHAT IT REFUSES TO
 * ---------------------------------------
 * Versions, configuration, a store summary, recent failures with their error codes, and the route
 * table. What it does NOT carry, and says so in `redaction.excluded`: scene documents, artifact
 * bytes, model prompts and replies, environment variables, and credentials. The rule for the last
 * one is not a filter applied here — asset URLs were already quoted through `redactUrl` at the
 * source, so a bundle cannot leak what no record ever held.
 *
 * `config` IS AN ALLOWLIST, NOT A SPREAD. The caller names the keys it means; a future configuration
 * key is then absent by default rather than published by accident, which is the direction this
 * decision has to fail in.
 *
 * @param {{
 *   generatedAt: string,
 *   product: { name: string, version: string|null, hostApiVersion: number|null },
 *   environment: { node: string|null, platform: string|null, arch: string|null, home: string|null },
 *   blender: { probed: boolean, note: string, capabilities?: Record<string, any>|null, error?: { code: string, message: string }|null },
 *   config: Record<string, unknown>,
 *   store: { projectsRoot: string|null, workspaceRoot: string|null, projects: Array<Record<string, unknown>> },
 *   failures: Array<Record<string, unknown>>,
 *   notes?: string[],
 * }} input
 * @returns {Record<string, unknown>}
 */
export function buildDiagnosticsBundle(input) {
  const home = typeof input?.environment?.home === 'string' && input.environment.home.length > 0
    ? input.environment.home
    : null
  const projects = (input?.store?.projects ?? []).slice(0, undefined)
  const failures = (input?.failures ?? []).slice(0, DIAGNOSTICS_FAILURE_LIMIT)
  const capabilities = input?.blender?.capabilities ?? null
  const probeError = input?.blender?.error ?? null

  return {
    format: DIAGNOSTICS_FORMAT,
    formatVersion: DIAGNOSTICS_FORMAT_VERSION,
    generatedAt: input?.generatedAt ?? null,
    product: {
      name: input?.product?.name ?? 'DeepBlend Studio',
      version: input?.product?.version ?? null,
      hostApiVersion: input?.product?.hostApiVersion ?? null,
    },
    environment: {
      node: input?.environment?.node ?? null,
      platform: input?.environment?.platform ?? null,
      arch: input?.environment?.arch ?? null,
    },
    // A PROJECTION, not the canonical blob: the canonical answer carries per-engine probe details
    // that a reader of a shared file does not need, and every field kept here is one a maintainer
    // would otherwise have to ask for in a follow-up message.
    blender: {
      probed: input?.blender?.probed === true,
      note: input?.blender?.note ?? null,
      error: probeError === null ? null : { code: probeError.code ?? null, message: redactHome(probeError.message ?? '', home) },
      installed: capabilities?.installed === true,
      version: capabilities?.version ?? null,
      pythonVersion: capabilities?.pythonVersion ?? null,
      executable: {
        requested: redactHome(capabilities?.executable?.requested ?? null, home),
        resolved: redactHome(capabilities?.executable?.resolved ?? null, home),
        advice: redactHome(capabilities?.executable?.advice ?? null, home),
      },
      engines: Object.entries(capabilities?.engines ?? {}).filter(([, probe]) => probe?.available).map(([id]) => id),
      bestAvailableEngine: capabilities?.bestAvailableEngine ?? null,
      gpu: {
        available: capabilities?.gpu?.available === true,
        devices: capabilities?.gpu?.devices ?? [],
        preferredBackend: capabilities?.gpu?.preferredBackend ?? null,
      },
      renderSmokeTest: capabilities?.renderSmokeTest === null || capabilities?.renderSmokeTest === undefined
        ? null
        : {
            ok: capabilities.renderSmokeTest.ok === true,
            engine: capabilities.renderSmokeTest.engine ?? null,
            bytes: capabilities.renderSmokeTest.bytes ?? null,
            error: capabilities.renderSmokeTest.error ?? null,
          },
      warnings: (capabilities?.warnings ?? []).map(entry => ({ code: entry.code ?? null, message: redactHome(entry.message ?? '', home) })),
      probedAt: capabilities?.probedAt ?? null,
    },
    config: redactHomeDeep(input?.config ?? {}, home),
    store: {
      projectsRoot: redactHome(input?.store?.projectsRoot ?? null, home),
      workspaceRoot: redactHome(input?.store?.workspaceRoot ?? null, home),
      projectCount: projects.length,
      projects: redactHomeDeep(projects, home),
    },
    failures: redactHomeDeep(failures, home),
    failuresTruncated: (input?.failures ?? []).length > failures.length,
    routes: UI_ROUTES.map(route => `${route.method} ${route.path}`),
    redaction: {
      homePrefix: '~',
      replaced: [
        'every path under the home directory is written with ~ in place of the home prefix',
      ],
      excluded: [
        'scene documents and SceneSpec contents',
        'artifact bytes (previews, contact sheets, rendered frames, videos)',
        'model prompts and model replies',
        'environment variables',
        'credentials and tokens (asset URLs are quoted through redactUrl where they are recorded)',
      ],
    },
    notes: input?.notes ?? [],
  }
}

/**
 * The project list entry.
 *
 * @param {object} record - the stored project record
 * @param {{ sceneSummary?: object|null, jobs?: object[] }} [extra]
 * @returns {Record<string, unknown>}
 */
export function buildProjectView(record, extra = {}) {
  const jobs = extra.jobs ?? []
  return {
    projectId: record.projectId ?? record.id ?? null,
    title: record.title ?? null,
    currentRevision: record.currentRevision ?? null,
    revisionCount: record.revisionCount ?? 0,
    creationPending: record.creationPending === true,
    createdAt: record.createdAt ?? null,
    updatedAt: record.updatedAt ?? null,
    goal: record.goal ?? null,
    scene: clone(extra.sceneSummary ?? null),
    jobs: jobs.map(job => ({ jobId: job.jobId, status: job.status, type: job.type, revisionId: job.revisionId })),
    // Counted here, from the state machine, so a status chip in the UI is a
    // number the Host computed rather than a second list of "live" statuses in
    // the browser.
    unfinishedJobs: jobs.filter(job => !RENDER_JOB_TERMINAL_STATUSES.includes(job.status)).length,
  }
}

/**
 * The tool-card contract (SPEC §14.2 "Tool Result Cards").
 *
 * A card never parses prose out of a tool result: it reads the tool's own JSON
 * arguments (which the harness records verbatim) for the ids, and then asks the
 * Host for the authoritative state. `deepblend/tests/contract/ui-api.test.mjs`
 * covers the extraction, because a card that silently rendered nothing is exactly
 * the failure mode that looks like "the tool returned nothing interesting".
 *
 * @param {string} argsRaw - the JSON string the model sent for the call
 * @returns {{ projectId: string|null, jobId: string|null, revision: string|null, operationCount: number|null }}
 */
export function parseToolCallTarget(argsRaw) {
  let args = null
  try {
    args = typeof argsRaw === 'string' && argsRaw.length > 0 ? JSON.parse(argsRaw) : null
  } catch {
    args = null
  }
  if (args === null || typeof args !== 'object') return { projectId: null, jobId: null, revision: null, operationCount: null }
  return {
    projectId: typeof args.projectId === 'string' ? args.projectId : null,
    jobId: typeof args.jobId === 'string' ? args.jobId : (typeof args.resumeJobId === 'string' ? args.resumeJobId : null),
    revision: typeof args.baseRevision === 'string' ? args.baseRevision : (typeof args.revision === 'string' ? args.revision : null),
    operationCount: Array.isArray(args.operations) ? args.operations.length : null,
  }
}

/**
 * The wire tool names this package renders a card for.
 *
 * One list, read by the client plugin (registration keys) and by the tests. It is
 * every DeepBlend tool that exists: a card for a tool that does not exist would
 * never render, and a tool without a card falls back to the generic row (which is
 * what the shipped console does for unknown tools).
 */
export const UI_TOOL_CARD_KEYS = Object.freeze([
  'blender_capabilities',
  'blender_recipe_list',
  'blender_project_create',
  'blender_project_get',
  'blender_scene_get',
  'blender_scene_patch',
  'blender_place_on_surface',
  'blender_camera_fit',
  'blender_preview_render',
  'blender_scene_validate',
  'blender_revision_restore',
  'blender_asset_ingest',
  'blender_preview_views',
  'blender_visual_review',
  'blender_visual_autofix',
  'blender_final_render',
  'blender_export',
  'blender_job_status',
  'blender_job_cancel',
  'blender_recipe_parameters',
  'blender_poster_compose',
])
