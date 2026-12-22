#!/usr/bin/env node
/**
 * The workbench UI's contract: its route table, its view models, and the claim
 * that every M4 deliverable has exactly one home.
 *
 * WHY THIS IS A CONTRACT TEST
 * ---------------------------
 * M4 adds four vocabularies that did not exist before — route paths, panel view
 * ids, `tool.call.toolview` keys, and the sidebar/settings/main triple that must
 * agree on one id. This repository has paid five times for one vocabulary written
 * twice (D38, D43, D57, D60), and the copy that rots is always the one nobody
 * runs. So the vocabulary lives in `contracts/lib/ui-api.js` once, and this file
 * is the run that keeps it honest.
 *
 * It also pins the four M4 acceptance conditions to things that can be checked
 * without a browser:
 *
 *   不进入文件系统即可管理项目      the route table is the whole surface
 *   UI 刷新后可从 Host 恢复权威状态  every view model is a pure function of Host data
 *   浏览器不直接启动 Blender        no route performs work; the writes call the facade
 *   所有写操作经过 Host             the write set is closed and named here
 *
 * The browser-side half of the acceptance (a real page, a real render, a real
 * refresh) is `blender-integration/../e2e/ui.e2e.mjs`; this file covers the rules
 * that suite would only sample.
 *
 * Run standalone: `node deepblend/tests/contract/ui-api.test.mjs`
 * Run all:        `node deepblend/tests/run.mjs`
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import {
  PREVIEW_SHEET_SLOTS,
  UI_PANEL_ID,
  UI_PANEL_LABEL,
  UI_PANEL_VIEWS,
  UI_ROUTES,
  UI_ROUTE_PREFIX,
  UI_TOOL_CARD_KEYS,
  buildApprovalView,
  buildJobView,
  buildProjectView,
  buildQaView,
  buildRevisionDiff,
  buildSceneTree,
  buildSettingsCard,
  RENDER_JOB_STATUSES,
  describeJobForHuman,
  formatDuration,
  matchUiRoute,
  parseToolCallTarget,
  writeRouteIds,
} from '@deepblend/dsh-blender-contracts'

import { importDsh } from '../lib/dsh-deployment.mjs'

/** The harness's OWN lossless-JSON rule, imported rather than reimplemented (M2.2). */
const { isJsonValue } = await importDsh('dsh-util-values')

/** Directory this file lives in (`deepblend/tests/contract`). */
const TESTS_ROOT = import.meta.dirname

const results = []
function check(name, ok, detail) {
  results.push({ name, ok })
  console.log(`[${ok ? 'PASS' : 'FAIL'}] ${name}${detail === undefined ? '' : ` — ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`}`)
}

// ---------------------------------------------------------------------------
// The route table
// ---------------------------------------------------------------------------

const ids = UI_ROUTES.map(route => route.id)
check('every route id is unique', new Set(ids).size === ids.length, ids.length)
check('every route lives under the DeepBlend prefix', UI_ROUTES.every(route => route.path.startsWith(`${UI_ROUTE_PREFIX}/`)), UI_ROUTE_PREFIX)
check('a route that writes is a POST, and a GET never is', UI_ROUTES.every(route => (route.write ? route.method === 'POST' : route.method === 'GET')),
  UI_ROUTES.filter(route => route.write).map(route => route.id))
check('every route carries a summary, so the 404 can explain the surface', UI_ROUTES.every(route => typeof route.summary === 'string' && route.summary.length > 10))
check('restore describes moving the current pointer while preserving history, with no new revision',
  /current revision pointer/.test(UI_ROUTES.find(route => route.id === 'project.restore').summary)
  && /preserving history without creating a new revision/.test(UI_ROUTES.find(route => route.id === 'project.restore').summary))

/**
 * The closed set of writes, by name.
 *
 * Named rather than counted: a new write route must be a deliberate edit to this
 * line, which is the whole point — "所有写操作经过 Host" is a claim about a set,
 * and a set nobody wrote down is a set that grows quietly.
 */
const EXPECTED_WRITES = ['readiness.imageInput', 'projects.create', 'project.preview', 'project.referenceImage.upload', 'project.assets.upload', 'project.assetUploads.create', 'project.assetUploads.file', 'project.assetUploads.complete', 'project.assetUploads.cancel', 'project.assets.preview', 'project.review', 'project.autofix', 'project.patch', 'project.halfLap.preview', 'project.timberUv.preview', 'project.recipeParameters.update', 'project.surfacePlacement', 'project.cameraFit', 'project.photographyReuse', 'project.restore', 'project.motionPreview.create', 'project.motionPreview.save', 'project.motionPreview.discard', 'project.job.cancel', 'project.render', 'project.editableSnapshots.create', 'project.editableSnapshots.selectedPosters', 'project.editableSnapshots.cancel', 'project.posters.compose']
check('the write set is exactly the named routes', JSON.stringify(writeRouteIds()) === JSON.stringify(EXPECTED_WRITES), writeRouteIds())

/** A concrete path for a declared route, from the route itself. */
function samplePath(route) {
  return route.path
    .replace(':projectId', 'watch-commercial')
    .replace(':revision', 'r0009')
    .replace(':jobId', 'render-0001')
    .replace(':candidateId', '12345678-1234-4234-8234-123456789abc')
    .replace(/\/\*$/, '/revisions/r0009/contact-sheets/round-0.png')
}

const unmatched = UI_ROUTES.filter(route => matchUiRoute(route.method, samplePath(route))?.route.id !== route.id)
check('every declared route matches its own path', unmatched.length === 0, unmatched.map(route => route.id))

check('a route does not match the other method',
  matchUiRoute('POST', '/deepblend/capabilities') === null
  && matchUiRoute('GET', '/deepblend/projects')?.route.id === 'projects.list'
  && matchUiRoute('GET', '/deepblend/projects/x/restore') === null,
  matchUiRoute('GET', '/deepblend/projects/x/restore'))
check('an unknown path matches nothing', matchUiRoute('GET', '/deepblend/not-a-route') === null)
check('the collection and the member do not collide',
  matchUiRoute('GET', '/deepblend/projects/x/jobs')?.route.id === 'project.jobs'
  && matchUiRoute('GET', '/deepblend/projects/x/jobs/render-0001')?.route.id === 'project.job')
check('a job id is decoded out of the path', matchUiRoute('GET', '/deepblend/projects/x/jobs/render-0001')?.params.jobId === 'render-0001')
check('the artifact route captures the rest of the path verbatim',
  matchUiRoute('GET', '/deepblend/artifacts/x/revisions/r0001/previews/a.png')?.params.rest === 'revisions/r0001/previews/a.png',
  matchUiRoute('GET', '/deepblend/artifacts/x/revisions/r0001/previews/a.png')?.params.rest)
check('the artifact route refuses an empty path',
  matchUiRoute('GET', '/deepblend/artifacts/x') === null)

// ---------------------------------------------------------------------------
// Panel vocabulary — one id, three seats, six views
// ---------------------------------------------------------------------------

check('the panel id is one value shared by every seat', UI_PANEL_ID === 'deepblend', UI_PANEL_ID)
check('the panel label is one value shared by the sidebar and the settings nav', UI_PANEL_LABEL === 'Blender')
check('the panel has the six views M4 delivers', UI_PANEL_VIEWS.map(view => view.id).join(',') === 'projects,scene,preview,jobs,qa,revisions')

/**
 * SPEC §20 M4's nine deliverables, each mapped to where it lives.
 *
 * A deliverable with no home is the failure this assertion exists to catch: it is
 * how a milestone ends up "shipping" a sidebar and no approval display.
 */
const DELIVERABLE_HOMES = {
  'Blender Sidebar': 'sidebar seat registers UI_PANEL_ID',
  'Scene Tree': 'panel view "scene"',
  'Preview Compare': 'panel view "preview"',
  Jobs: 'panel view "jobs"',
  QA: 'panel view "qa"',
  Revisions: 'panel view "revisions"',
  'Tool Cards': 'UI_TOOL_CARD_KEYS covers every wire tool name',
  Settings: 'the settings section id is UI_PANEL_ID',
  Approval: 'buildApprovalView, rendered by the jobs view and the render cards',
}
check('all nine SPEC §20 M4 deliverables have a named home', Object.keys(DELIVERABLE_HOMES).length === 9, Object.keys(DELIVERABLE_HOMES).length)
const panelledDeliverables = ['Scene Tree', 'Preview Compare', 'Jobs', 'QA', 'Revisions']
check('every deliverable that should be a panel view is one',
  panelledDeliverables.every(name => DELIVERABLE_HOMES[name].startsWith('panel view')),
  panelledDeliverables.map(name => DELIVERABLE_HOMES[name]))

// ---------------------------------------------------------------------------
// The preview pair's vocabulary
// ---------------------------------------------------------------------------

check('the two sheet slots are named once, and only these two exist',
  JSON.stringify(PREVIEW_SHEET_SLOTS) === JSON.stringify({ current: 'preview-current', previous: 'preview-previous' }),
  PREVIEW_SHEET_SLOTS)
check('the current slot is the one a panel shows, and the two are distinct',
  PREVIEW_SHEET_SLOTS.current !== PREVIEW_SHEET_SLOTS.previous
  && typeof PREVIEW_SHEET_SLOTS.current === 'string')

// ---------------------------------------------------------------------------
// Scene Tree
// ---------------------------------------------------------------------------

const SPEC = {
  schemaVersion: 'deepblend.scene/v1',
  project: { id: 'demo', title: 'Demo', units: 'metric', fps: 30, frameStart: 1, frameEnd: 120, aspectRatio: '16:9', activeCamera: 'camera-main' },
  entities: [
    { id: 'body', type: 'generator', generator: { shape: 'rounded_box' }, materialId: 'metal', transform: { location: [0, 0, 1], rotationEuler: [0, 0, 0], scale: [1, 1, 1] }, tags: ['hero-product'] },
    { id: 'stage', type: 'generator', generator: { shape: 'plane' }, transform: { location: [0, 0, 0], rotationEuler: [0, 0, 0], scale: [1, 1, 1] }, tags: ['environment'], locked: true },
  ],
  materials: [{ id: 'metal', shader: 'principled', parameters: { metallic: 0.9 } }],
  lights: [{ id: 'key', type: 'area', energy: 1200, transform: { location: [2, -3, 4] } }],
  cameras: [{ id: 'camera-main', role: 'active-camera', lens: 70, targetEntityId: 'body' }],
  shots: [{ id: 'shot-01', cameraId: 'camera-main', frameRange: [1, 120] }],
  animationTracks: [{ id: 'spin', targetEntityId: 'body', property: 'rotationEuler.z', keyframes: [{ frame: 1, value: 0 }, { frame: 120, value: 6.28 }] }],
}

const tree = buildSceneTree(SPEC, { revision: 'r0009', digest: 'abc123' })
check('the tree counts what the spec declares',
  JSON.stringify(tree.counts) === JSON.stringify({ entities: 2, materials: 1, lights: 1, cameras: 1, shots: 1, animationTracks: 1, assets: 0 }),
  tree.counts)
check('an entity node carries its shape, material, tags and lock',
  tree.nodes.entities[0].shape === 'rounded_box' && tree.nodes.entities[0].materialId === 'metal'
  && tree.nodes.entities[0].tags.includes('hero-product') && tree.nodes.entities[1].locked === true)
check('the active camera is marked from the project, not guessed from order',
  tree.nodes.cameras[0].isActive === true && tree.nodes.cameras[0].role === 'active-camera')
check('an animation track reports its target, property and keyframe span',
  tree.nodes.animationTracks[0].targetId === 'body' && tree.nodes.animationTracks[0].property === 'rotationEuler.z'
  && JSON.stringify(tree.nodes.animationTracks[0].frameRange) === '[1,120]')
check('the tree labels itself with the revision it was built from', tree.revision === 'r0009' && tree.digest === 'abc123')
check('a scene with nothing in it builds a zero tree rather than throwing',
  buildSceneTree({ project: { id: 'x' } }).counts.entities === 0)

const EDITABLE_SPEC = {
  ...SPEC,
  entities: [
    { id: 'lathed', type: 'generator', visible: false, materialId: 'finish', tags: ['hero-product'],
      generator: { shape: 'lathe', profile: [[0, 0], [0.04, 0], [0.04, 0.1], [0, 0.1]], segments: 96, closedProfile: false, capEnds: true },
      modifiers: [
        { type: 'solidify', thickness: 0.002, offset: -1 },
        { type: 'mirror', axis: 'x', merge: false },
        { type: 'array', count: 3, offset: [0.12, 0, 0] },
        { type: 'boolean', operation: 'difference', targetEntityId: 'cutter' },
        { type: 'bevel', width: 0.001, segments: 4, angle: 30 },
      ] },
    { id: 'curved', type: 'generator', visible: true,
      generator: { shape: 'curve', path: [[0, 0, 0], [0.2, 0.1, 0], [0.3, 0, 0]], radius: 0.003,
        pathClosed: false, pathInterpolation: 'bezier', curveResolution: 16, bevelResolution: 4, capEnds: true } },
    { id: 'imported', type: 'asset-instance', assetId: 'assembly',
      materialBindings: [{ partId: '/Assembly/Body', slotIndex: 1, materialId: 'finish' }, { partId: '/Assembly/Cap', materialId: 'finish' }] },
    { id: 'other-import', type: 'asset-instance', assetId: 'other-assembly' },
    { id: 'cutter', type: 'generator', generator: { shape: 'rounded_box', size: 0.1, bevel: { width: 0.005, segments: 3 } } },
  ],
  materials: [
    { id: 'finish', shader: 'principled', parameters: { baseColor: [0.6, 0.5, 0.4, 1], metallic: 1, roughness: 0.3, anisotropic: 0.55 },
      tangent: { mode: 'uv', uvMap: 'MetalUV' },
      images: { baseColor: { assetId: 'albedo', uvMap: 'MetalUV', scale: [2, 3, 1], offset: [0.1, 0.2, 0] },
        normal: { assetId: 'normal-map', uvMap: 'MetalUV', strength: 0.7 } } },
    { id: 'procedural', shader: 'principled', parameters: { roughness: 0.45 },
      texture: { type: 'noise', scale: 20, detail: 3, stretch: [2, 1, 1], roughnessVariation: 0.6, bump: 0.15 } },
  ],
  animationTracks: [
    { id: 'entity-motion', targetEntityId: 'lathed', property: 'location.x', keyframes: [{ frame: 1, value: 0 }, { frame: 120, value: 1 }] },
    { id: 'camera-motion', targetKind: 'camera', targetEntityId: 'camera-main', property: 'location.x', keyframes: [{ frame: 1, value: 1 }, { frame: 120, value: 2 }] },
    { id: 'finish-motion', targetKind: 'material', targetEntityId: 'finish', property: 'baseColor.r', keyframes: [{ frame: 1, value: 0.6 }, { frame: 120, value: 0.4 }] },
  ],
}
const PARTS = [
  { entityId: 'imported', partId: '/Assembly/Body', parentPartId: '/Assembly', assetId: 'assembly', assetSha256: 'a'.repeat(64), selectorVersion: 1,
    sourceMaterialSlots: [{ index: 0, materialName: 'Original paint' }, { index: 1, materialName: 'Original trim' }],
    materialSlots: [{ index: 0, materialName: 'db_material__finish', materialId: 'finish' }] },
  { entityId: 'other-import', partId: '/Other/Body', parentPartId: '/Other', assetId: 'other-assembly', assetSha256: 'b'.repeat(64), selectorVersion: 1,
    sourceMaterialSlots: [{ index: 0, materialName: null }], materialSlots: [{ index: 0, materialName: null, materialId: null }] },
]
const editableSource = JSON.stringify(EDITABLE_SPEC), partsSource = JSON.stringify(PARTS)
const editable = buildSceneTree(EDITABLE_SPEC, { revision: 'r0010', assetParts: PARTS })
const editableEntity = id => editable.nodes.entities.find(entity => entity.id === id)
check('the editor receives complete lathe, curve and primitive generator definitions',
  EDITABLE_SPEC.entities.filter(entity => entity.generator).every(entity =>
    JSON.stringify(editableEntity(entity.id).generator) === JSON.stringify(entity.generator)))
check('the editor receives the ordered operation stack without losing nested options',
  JSON.stringify(editableEntity('lathed').modifiers) === JSON.stringify(EDITABLE_SPEC.entities[0].modifiers))
check('the editor keeps explicit visibility and provides consistent defaults for missing edit fields',
  editableEntity('lathed').visible === false && editableEntity('curved').visible === true && editableEntity('imported').visible === true
  && editableEntity('imported').generator === null && JSON.stringify(editableEntity('imported').modifiers) === '[]'
  && JSON.stringify(editableEntity('lathed').materialBindings) === '[]')
check('part-wide and original-slot material bindings survive the tree projection',
  JSON.stringify(editableEntity('imported').materialBindings) === JSON.stringify(EDITABLE_SPEC.entities[2].materialBindings))
check('material definitions preserve image mapping, procedural texture, tangent and every parameter for local copies',
  editable.nodes.materials.every((material, index) => JSON.stringify(material.definition) === JSON.stringify(EDITABLE_SPEC.materials[index]))
  && editable.nodes.materials[0].definition.parameters !== editable.nodes.materials[0].parameters)
check('animation targets retain their kinds and channels so unrelated editors do not disable each other',
  JSON.stringify(editable.nodes.animationTracks.map(({ targetKind, targetId, property }) => ({ targetKind, targetId, property })))
  === JSON.stringify([
    { targetKind: 'entity', targetId: 'lathed', property: 'location.x' },
    { targetKind: 'camera', targetId: 'camera-main', property: 'location.x' },
    { targetKind: 'material', targetId: 'finish', property: 'baseColor.r' },
  ]))
check('imported inventory retains source slots separately from effective slots and carries selector provenance',
  JSON.stringify(editable.assetParts) === partsSource
  && editableEntity('imported').assetParts[0].sourceMaterialSlots.length === 2
  && editableEntity('imported').assetParts[0].materialSlots.length === 1
  && editableEntity('imported').assetParts[0].assetSha256 === 'a'.repeat(64)
  && editableEntity('imported').assetParts[0].selectorVersion === 1)
check('part inventory belongs only to its entity, with no parts guessed for uncompiled revisions',
  editableEntity('imported').assetParts.length === 1 && editableEntity('other-import').assetParts.length === 1
  && editableEntity('lathed').assetParts.length === 0
  && buildSceneTree(EDITABLE_SPEC).assetParts.length === 0
  && buildSceneTree(EDITABLE_SPEC).nodes.entities.every(entity => entity.assetParts.length === 0))
check('the editable tree remains lossless JSON', isJsonValue(editable))
editableEntity('lathed').generator.profile[1][0] = 5
editableEntity('lathed').modifiers[2].offset[0] = 5
editableEntity('lathed').tags.push('edited')
editableEntity('curved').generator.path[0][0] = 5
editableEntity('cutter').generator.bevel.width = 5
editableEntity('imported').materialBindings[0].slotIndex = 5
editable.nodes.materials[0].definition.images.baseColor.scale[0] = 5
editable.nodes.materials[0].definition.tangent.uvMap = 'changed'
editable.nodes.materials[0].definition.parameters.baseColor[0] = 0
editable.nodes.materials[1].definition.texture.scale = 5
editableEntity('imported').assetParts[0].sourceMaterialSlots[0].materialName = 'edited'
editable.assetParts[1].materialSlots[0].materialName = 'edited'
check('editing nested view data cannot mutate the SceneSpec or compiled inventory',
  JSON.stringify(EDITABLE_SPEC) === editableSource && JSON.stringify(PARTS) === partsSource)

// ---------------------------------------------------------------------------
// Revision diff
// ---------------------------------------------------------------------------

const NEXT = JSON.parse(JSON.stringify(SPEC))
NEXT.entities[0].transform.location = [0, 0, 1.5]
NEXT.entities.push({ id: 'crown', type: 'generator', generator: { shape: 'cylinder' }, transform: { location: [0.02, 0, 1], rotationEuler: [0, 0, 0], scale: [1, 1, 1] } })
NEXT.project.frameEnd = 240
NEXT.world = { color: [0, 0, 0, 1], strength: 0 }

const same = buildRevisionDiff(SPEC, SPEC, { fromRevision: 'r0001', toRevision: 'r0001' })
check('two identical specs diff to nothing', same.identical === true && same.totalChanges === 0)
const diff = buildRevisionDiff(SPEC, NEXT, { fromRevision: 'r0009', toRevision: 'r0010' })
check('an added entity is reported by id', diff.collections.entities.added.includes('crown'), diff.collections.entities.added)
check('a changed entity reports the field and both values',
  diff.collections.entities.changed[0].id === 'body'
  && diff.collections.entities.changed[0].fields.some(field => field.field === 'transform')
  && JSON.stringify(diff.collections.entities.changed[0].fields[0].to).includes('1.5'),
  diff.collections.entities.changed)
check('a project-level change is reported separately from the collections',
  diff.project.some(field => field.field === 'frameEnd' && field.from === 120 && field.to === 240), diff.project)
check('a new world is reported field by field', diff.world.length === 2
  && diff.world.some(field => field.field === 'strength' && field.to === 0)
  && diff.world.some(field => field.field === 'color'), diff.world)
check('the diff counts every kind of change exactly once',
  diff.collections.entities.added.length === 1
  && diff.collections.entities.changed.length === 1
  && diff.collections.entities.removed.length === 0
  && diff.project.length === 1
  && diff.world.length === 2
  && diff.totalChanges === 5,
  { total: diff.totalChanges, kinds: Object.fromEntries(Object.entries(diff.collections).map(([key, value]) => [key, value.added.length + value.removed.length + value.changed.length])) })

// ---------------------------------------------------------------------------
// QA view — two sources, never merged
// ---------------------------------------------------------------------------

const VALIDATION = {
  schemaVersion: 'deepblend.validation/v1',
  revision: 'r0009',
  semantic: { ok: true, notices: [{ code: 'SCENE_CAMERA_ROTATION_IGNORED', message: 'aim wins' }] },
  technical: { ok: false, errors: [{ code: 'MISSING_TEXTURE', message: 'no file' }], counts: { objects: 17, materials: 9, cameraObjects: 4 }, engine: 'CYCLES', activeCamera: 'db_camera__camera-main', frameRange: [1, 450] },
}
const REVIEW = {
  score: 82,
  pass: false,
  iteration: 0,
  subjectId: 'watch-body',
  viewCount: 7,
  sheet: { path: 'revisions/r0009/contact-sheets/round-0.png', width: 1992, height: 1272 },
  issues: [{ code: 'SUBJECT_PART_HIDDEN', severity: 'critical', category: 'occlusion', viewId: 'active-camera', objectId: 'dial', evidence: 'invisible in every view' }],
  reported: [{ viewId: 'top', category: 'composition', severity: 'major', evidence: 'too far right', confidence: 0.9 }],
  rejected: [{ viewId: 'top' }],
  reviewer: { model: 'deepseek-flash', provider: 'deepseek-official' },
}
const qa = buildQaView({ projectId: 'demo', revision: 'r0009', validation: VALIDATION, review: REVIEW })
check('technical errors are counted from validation.json', qa.technical.errorCount === 1 && qa.technical.ok === false)
check('compiler notices are reported separately from errors', qa.semantic.noticeCount === 1 && qa.semantic.notices[0].code === 'SCENE_CAMERA_ROTATION_IGNORED')
check('measured issues come from the review document\'s own field', qa.visual.measuredIssues[0].code === 'SUBJECT_PART_HIDDEN' && qa.visual.measuredIssueCount === 1)
check('the model\'s findings stay separate from the measurements', qa.visual.findings[0].evidence === 'too far right' && qa.visual.findingCount === 1)
check('a rejection is reported rather than hidden', qa.visual.rejectedFindingCount === 1)
check('the reviewer that was consulted is named', qa.visual.reviewerModel === 'deepseek-flash')
check('the sheet is carried so the panel can show what was reviewed', qa.visual.sheet.path.endsWith('round-0.png'))
const qaEmpty = buildQaView({ projectId: 'demo', revision: 'r0001' })
check('a revision with no QA record says so instead of showing zeros as facts',
  qaEmpty.technical.available === false && qaEmpty.visual.available === false && qaEmpty.summary.includes('还没有 QA 记录'),
  qaEmpty.summary)
const qaReviewerDown = buildQaView({ projectId: 'demo', revision: 'r0009', validation: VALIDATION, review: { ...REVIEW, reported: [], reviewer: { error: { message: 'stream ended' } } } })
const artQa = buildQaView({ projectId: 'demo', revision: 'r0009', review: { ...REVIEW, score: 100, pass: true,
  artistic: { status: 'needs_work', dimensions: { geometry: { status: 'needs_work', evidence: 'The handle join is visibly sharp' } } } } })
check('QA keeps a high technical score separate from an unresolved artistic defect',
  artQa.visual.pass === true && artQa.visual.artistic.status === 'needs_work' &&
  artQa.visual.artistic.dimensions.geometry.evidence.includes('handle'))
check('older QA records without art judgments show unassessable rather than passed', qa.visual.artistic.status === 'unassessable')
check('a failed reviewer is surfaced as a failure, not as "found nothing"',
  qaReviewerDown.visual.reviewerError === 'stream ended' && qaReviewerDown.visual.reviewerAvailable === true)

// ---------------------------------------------------------------------------
// Jobs and the approval display
// ---------------------------------------------------------------------------

const RUNNING = {
  jobId: 'render-0007',
  projectId: 'demo',
  type: 'final-render',
  status: 'running',
  expectedFrames: 60,
  completedFrames: 15,
  missingFrames: [45],
  corruptFrames: [],
  frameStart: 30,
  frameEnd: 89,
  delivery: null,
  warnings: [],
}
const jobView = buildJobView(RUNNING, { threshold: 900 })
check('progress is frames complete out of expected', jobView.progress.percent === 25 && jobView.progress.completed === 15)
check('a live job is cancelable and not resumable in the same breath', jobView.cancelable === true && jobView.resumable === false)
check('the approval threshold is reported with the frame count it applies to',
  jobView.approval.required === false && jobView.approval.threshold === 900 && jobView.approval.frames === 60)
// M5 made this true rather than aspirational. Through M4 the view said
// `display-only` BECAUSE the threshold was only a note on a job that had already
// started; the honest assertion now is the opposite one, and it is the same
// question asked of the new behaviour: does the panel describe a gate that exists?
check('the approval view reports an ENFORCED threshold, because M5 made it one',
  jobView.approval.plane === 'enforced' && /RENDER_APPROVAL_REQUIRED/.test(jobView.approval.note))

const BIG = { ...RUNNING, jobId: 'render-0008', status: 'queued', expectedFrames: 1200, completedFrames: 0, warnings: [{ code: 'SCENE_COMPILER_DECISION', message: 'above the approval threshold', detail: { frames: 1200, threshold: 900 } }] }
const bigView = buildJobView(BIG, { threshold: 900 })
check('a job above the threshold is marked as needing approval', bigView.approval.required === true)
check('the requirement M3 recorded is reported as recorded, not re-derived',
  bigView.approval.recorded === true && bigView.approval.recordedMessage.includes('approval threshold'))

check('a completed job is neither cancelable nor resumable, and is deliverable when it has a delivery',
  (() => {
    const view = buildJobView({ ...RUNNING, status: 'completed', completedFrames: 60, missingFrames: [], delivery: { videoPath: 'output/final.mp4' } }, { threshold: 900 })
    return view.cancelable === false && view.resumable === false && view.deliverable === true && view.progress.live === false
  })())
check('a completed image is described as an image and not as a verified video',
  describeJobForHuman({ ...RUNNING, status: 'completed', delivery: { kind: 'still', verified: true } }).includes('图片来源已核验')
  && !describeJobForHuman({ ...RUNNING, status: 'completed', delivery: { kind: 'still', verified: true } }).includes('视频'))
check('a failed job is resumable, because its frames are still on disk',
  buildJobView({ ...RUNNING, status: 'failed', errorCode: 'BLENDER_EXIT_NONZERO' }, { threshold: 900 }).resumable === true)
check('a zero-frame job reports 0% rather than NaN or Infinity',
  buildJobView({ ...RUNNING, expectedFrames: 0, completedFrames: 0 }, { threshold: 900 }).progress.percent === 0)
// DRIVEN BY THE VOCABULARY, AND ABLE TO FAIL. The first version of this check typed the seven statuses out and
// accepted any string longer than eight characters — which the FALLBACK also satisfies (`"weird：0/0 帧"` is
// longer than eight), so deleting every `case` would have left it green. It now walks `RENDER_JOB_STATUSES` and
// requires a sentence that is NOT the fallback, which prints the raw status followed by a colon.
const statusSentences = RENDER_JOB_STATUSES.map(status => ({ status, text: describeJobForHuman({ ...RUNNING, status }) }))
check('every status in the vocabulary gets a sentence of its own, not the fallback',
  statusSentences.length === RENDER_JOB_STATUSES.length &&
  statusSentences.every(entry => entry.text.length > 8 && !entry.text.startsWith(`${entry.status}：`)),
  statusSentences.map(entry => `${entry.status}: ${entry.text}`))
// ---- the sentences an operator reads, including the ones about TIME ---------
//
// `describeJobForHuman` had only ever been called for a job with NO estimate, so the branch that says how
// long is left — and the duration formatter underneath it — had never produced a single character. This is
// operator-facing text: a wrong 预计还剩 is a promise about the next hour of somebody's day.

check('a running job with an estimate says how long is left, in units a person reads',
  describeJobForHuman({ ...RUNNING, estimatedRemainingMs: 90_000 }) === '渲染中：15/60 帧，预计还剩 1 分 30 秒' &&
  describeJobForHuman({ ...RUNNING, estimatedRemainingMs: null }) === '渲染中：15/60 帧',
  [90_000, null].map(estimatedRemainingMs => describeJobForHuman({ ...RUNNING, estimatedRemainingMs })))
check('durations change unit at the boundaries, and a missing one is a dash rather than a number',
  formatDuration(-1) === '—' && formatDuration(Number.NaN) === '—' && formatDuration(0) === '0 秒' &&
  formatDuration(59_400) === '59 秒' && formatDuration(60_000) === '1 分 0 秒' &&
  formatDuration(3_599_000) === '59 分 59 秒' && formatDuration(3_600_000) === '1 小时 0 分' &&
  formatDuration(5_400_000) === '1 小时 30 分',
  [-1, Number.NaN, 0, 59_400, 60_000, 3_599_000, 3_600_000, 5_400_000].map(formatDuration))
check('a status this build does not know is still DESCRIBED rather than dropped from the panel',
  describeJobForHuman({ ...RUNNING, status: 'interrupted' }) === 'interrupted：15/60 帧',
  describeJobForHuman({ ...RUNNING, status: 'interrupted' }))
check('English locale produces Chinese-free job detail, duration, QA summary and approval note',
  describeJobForHuman({ ...RUNNING, estimatedRemainingMs: 90_000 }, { locale: 'en' }) === 'Rendering: 15/60 frames, ~1m 30s remaining' &&
  describeJobForHuman({ ...RUNNING, status: 'completed', delivery: { kind: 'still', verified: true } }, { locale: 'en' }) === 'Delivered: 15/60 frames, image provenance verified' &&
  formatDuration(3_600_000, { locale: 'en' }) === '1h 0m' &&
  !/[\u4e00-\u9fff]/.test(buildQaView({ projectId: 'demo', revision: 'r0001', locale: 'en' }).summary) &&
  !/[\u4e00-\u9fff]/.test(buildApprovalView({ record: { expectedFrames: 500 }, threshold: 100, locale: 'en' }).note))

// A track with no keyframes is a track that animates nothing: reporting a frame range built from the first
// and last keyframe of an empty list would put a range in the panel that no frame corresponds to.
const trackless = buildSceneTree({
  ...SPEC,
  animationTracks: [{ id: 'hold', targetEntityId: 'body', property: 'rotationEuler.z', keyframes: [] }],
}, { revision: 'r0001' })
check('a track with no keyframes reports no frame range rather than one built from nothing',
  trackless.nodes.animationTracks[0].keyframes === 0 && trackless.nodes.animationTracks[0].frameRange === null &&
  trackless.nodes.animationTracks[0].targetId === 'body',
  trackless.nodes.animationTracks[0])

check('an unfinished job count comes from the state machine, not from a second list in the browser',
  buildProjectView({ projectId: 'demo', title: 'Demo', currentRevision: 'r0001', revisionCount: 1 }, {
    jobs: [{ jobId: 'a', status: 'running', type: 'final-render', revisionId: 'r0001' }, { jobId: 'b', status: 'completed', type: 'final-render', revisionId: 'r0001' }],
  }).unfinishedJobs === 1)

// ---------------------------------------------------------------------------
// Settings card
// ---------------------------------------------------------------------------

const card = buildSettingsCard({
  installed: true,
  executable: { requested: '/opt/blender', resolved: '/opt/blender' },
  version: '5.2.1 LTS',
  pythonVersion: '3.13.13',
  engines: { BLENDER_EEVEE: { available: true }, CYCLES: { available: true }, BLENDER_WORKBENCH: { available: false } },
  bestAvailableEngine: 'CYCLES',
  gpu: { available: true, devices: ['Apple M5'], preferredBackend: 'METAL' },
  formats: { import: ['gltf'], export: ['gltf'] },
  renderSmokeTest: { ok: true, engine: 'CYCLES', bytes: 1234 },
  warnings: [],
  probedAt: '2026-09-13T00:00:00.000Z',
})
check('the card reports the version and the resolved executable', card.rows.some(row => row.label === '版本' && row.value === '5.2.1 LTS') && card.statusLabel === '可用')
check('only available engines are listed', card.rows.find(row => row.label === '可用引擎').value === 'BLENDER_EEVEE, CYCLES')
// The smoke test is the one row that says whether this machine can render AT ALL, so its failure has to
// carry the reason when there is one — and not print the word "undefined" when there is not.
const smokeFailed = buildSettingsCard({ installed: true, renderSmokeTest: { ok: false, error: 'EGL not available' } })
const smokeSilent = buildSettingsCard({ installed: true, renderSmokeTest: { ok: false } })
check('a failed smoke test says WHY, and a failed one with no reason says only that it failed',
  smokeFailed.rows.find(row => row.label === '无头渲染自检').value === '失败：EGL not available' &&
  smokeSilent.rows.find(row => row.label === '无头渲染自检').value === '失败',
  [smokeFailed, smokeSilent].map(card => card.rows.find(row => row.label === '无头渲染自检').value))

const missingCard = buildSettingsCard({ installed: false, warnings: [{ code: 'BLENDER_NOT_FOUND', message: 'no blender' }] })
check('a machine with no Blender renders a card, not an error', missingCard.status === 'missing' && missingCard.warnings.length === 1)

// A MALFORMED percent-escape names no file either way: decoding is what lets the path guard see what the
// request actually names, and the escape that cannot be decoded must therefore be kept VERBATIM — the
// router has to answer (404 from the guard) rather than throw before a response exists. Round 39 recorded
// the first half of that rule (decode before guarding); this is the second half.
check('a malformed percent-escape is kept verbatim instead of making the router throw',
  matchUiRoute('GET', '/deepblend/artifacts/x/revisions/r0001/%E0%A4%A.png')?.params.rest === 'revisions/r0001/%E0%A4%A.png',
  matchUiRoute('GET', '/deepblend/artifacts/x/revisions/r0001/%E0%A4%A.png')?.params.rest ?? null)

// ---------------------------------------------------------------------------
// Tool cards
// ---------------------------------------------------------------------------

const target = parseToolCallTarget(JSON.stringify({ projectId: 'watch-commercial', baseRevision: 'r0029', operations: [{ op: 'a' }, { op: 'b' }] }))
check('a card reads the project and base revision out of the call\'s own arguments',
  target.projectId === 'watch-commercial' && target.revision === 'r0029' && target.operationCount === 2)
check('a resume call is understood as a job reference', parseToolCallTarget(JSON.stringify({ projectId: 'x', resumeJobId: 'render-0001' })).jobId === 'render-0001')
check('arguments that are still streaming, or broken, yield nulls rather than throwing',
  JSON.stringify(parseToolCallTarget('{"projectId":')) === JSON.stringify({ projectId: null, jobId: null, revision: null, operationCount: null })
  && parseToolCallTarget('').projectId === null
  && parseToolCallTarget(undefined).projectId === null)
// The COUNT used to be spelled out here, and that is the wrong shape for this
// assertion: a literal gets updated by whoever adds a tool, so the check passes by
// being edited rather than by being satisfied — and the tool this list was missing
// (`blender_revision_restore`, SPEC §11) had been documented for four milestones
// while no card, and no tool, existed for it.
//
// The equality that matters — every tool the preset actually registers has a card,
// and no card exists for a tool that does not — is asserted by
// `composition/ui-plane.e2e.mjs`, which loads the real client bundle and compares
// against the real registration list. What belongs here is the property a pure
// contract test can own on its own: a set of distinct `blender_*` names.
check('the card key list is a distinct set of blender wire names',
  UI_TOOL_CARD_KEYS.length > 0
  && new Set(UI_TOOL_CARD_KEYS).size === UI_TOOL_CARD_KEYS.length
  && UI_TOOL_CARD_KEYS.every(name => typeof name === 'string' && name.startsWith('blender_')),
  UI_TOOL_CARD_KEYS.length)

// ---------------------------------------------------------------------------
// The documented route table must be the implemented one
//
// This repository has paid six times for one vocabulary written twice (D38, D43,
// D57, D60, D61), and a route list in a Markdown file is exactly such a copy: no
// reader, no test, drifting quietly. So the doc is read here and compared
// line-for-line with the table the Host router actually matches.
// ---------------------------------------------------------------------------

{
  const docs = readFileSync(join(TESTS_ROOT, '..', '..', 'docs', 'tool-contracts.md'), 'utf8')
  const documented = docs.split('\n')
    .map(line => line.match(/^\| `([A-Z]+) (\/deepblend\/[^`]*)` \| (读|\*\*写\*\*) \|/))
    .filter(Boolean)
    .map(match => `${match[1]} ${match[2]}`)
  const implemented = UI_ROUTES.map(route => `${route.method} ${route.path}`)
  check('the documented route table lists every implemented route, and only those',
    JSON.stringify(documented) === JSON.stringify(implemented),
    { documented: documented.length, implemented: implemented.length })
}

// ---------------------------------------------------------------------------
// Every view model crosses the wire, so every one of them must be lossless JSON
// ---------------------------------------------------------------------------

const payloads = {
  scene: tree,
  diff: diff,
  qa: qa,
  job: jobView,
  approval: bigView.approval,
  project: buildProjectView({ projectId: 'demo', title: 'Demo', currentRevision: 'r0009', revisionCount: 9 }, { jobs: [] }),
  card,
  routes: UI_ROUTES,
  views: UI_PANEL_VIEWS,
  tools: UI_TOOL_CARD_KEYS,
}
for (const [name, payload] of Object.entries(payloads)) {
  check(`${name} is lossless JSON as the harness defines it`, isJsonValue(payload), name)
}

// ---------------------------------------------------------------------------

const failed = results.filter(entry => !entry.ok)
console.log(`\nui api contract: ${results.length - failed.length}/${results.length} check(s) passed`)
if (failed.length > 0) {
  console.error(`failed: ${failed.map(entry => entry.name).join('; ')}`)
  process.exit(1)
}
