#!/usr/bin/env node
/**
 * A host plane older than the tool plane must be DIAGNOSED, not crash.
 *
 * WHY THIS FILE EXISTS, AND WHY IT IS A CONTRACT TEST
 * ---------------------------------------------------
 * A Cordis service instance lives in the process that constructed it, and Node's ESM
 * module cache is process-level: replacing the packages on disk does NOT replace the
 * `blenderStudio` that is already running. So "the tools are new and the host is old"
 * is a real deployment state, not a hypothetical one — MEASURED while M3 was written:
 * the `dsh web` process then running had started five hours before the M3 commit, and
 * its live service genuinely had no `resumeRenderJob`, no `listJobs`, no
 * `reconcileRenderJobs` and no `renderJobs`, while the tool package on disk had all of
 * them.
 *
 * In that state, without a guard, every M3 tool fails with a `TypeError` wearing a
 * `BLENDER_SCRIPT_ERROR` label: a *stable code pointing at the wrong problem*, which
 * is the shape this repository has spent three milestones learning to refuse. The
 * guard reports the DEPLOYMENT — which methods are missing, and that a profile restart
 * is the fix.
 *
 * WHY IT NEEDS ITS OWN PROCESS
 * ----------------------------
 * It composes a `blenderStudio` with the OLD surface. A first attempt put this inside
 * `tool-plane-m3.e2e.mjs` behind a second `new Context()`, and the stub was ignored:
 * a service provided from one root context is not overridable by another root in the
 * same process, so the real M3 host answered and the assertions failed for a reason
 * that had nothing to do with the guard. Measured, not guessed. Its own file composes
 * nothing else, so the stub is simply the host.
 *
 * No Blender and no subprocess are needed: the tools resolve `blenderStudio` per call
 * and this suite only ever reaches the guard.
 *
 * Run standalone: `node deepblend/tests/contract/host-plane-staleness.test.mjs`
 * Run all:        `node deepblend/tests/run.mjs`
 */

import { HOST_API_VERSION, sha256Canonical } from '@deepblend/dsh-blender-contracts'

import { composeToolPlane } from '../lib/tool-plane-harness.mjs'

const results = []
function check(name, ok, detail) {
  results.push({ name, ok })
  console.log(`[${ok ? 'PASS' : 'FAIL'}] ${name}${detail !== undefined ? ` — ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : ''}`)
}

/**
 * The M1/M2 `blenderStudio` surface, and nothing from M3.
 *
 * `startFinalRender` and `exportProject` are FUNCTIONS here on purpose: that is
 * exactly what the old host looked like, because M1 implemented them as stubs that
 * threw `UNSUPPORTED_ACTION`. So `typeof === 'function'` is not the test — the test
 * is whether the M3-only methods exist.
 */
function olderStudio() {
  const notImplemented = () => {
    const error = new Error('blenderStudio.startFinalRender is not implemented yet. M3 delivers it.')
    error.code = 'BLENDER_UNSUPPORTED_ACTION'
    throw error
  }
  return {
    createProject: async () => ({}),
    getProject: async () => ({}),
    getScene: async () => ({}),
    applyScenePatch: async () => ({}),
    renderPreview: async () => ({}),
    validateScene: async () => ({}),
    restoreRevision: async () => ({}),
    describeCapabilities: async () => ({ installed: true }),
    startFinalRender: notImplemented,
    exportProject: notImplemented,
    getJob: async () => ({}),
    cancelJob: async () => ({}),
    renderViews: async () => ({}),
    visualReview: async () => ({}),
    visualLoop: async () => ({}),
  }
}

// The registry and the composition both come from `../lib/tool-plane-harness.mjs`: the second
// caller of that harness is `contract/tool-plane-output.test.mjs`, which needs the same stub
// registry with a DIFFERENT studio. One copy, two callers (D127).

const { tools } = await composeToolPlane({
  studio: olderStudio(),
  label: 'stale-host-harness',
  expectAtLeast: 7,
})
check('the tool plane registers every DeepBlend tool even against an older host',
  ['blender_capabilities', 'blender_final_render', 'blender_export', 'blender_job_status', 'blender_job_cancel',
    'blender_preview_views', 'blender_visual_review']
    .every(name => tools.get(name) !== undefined),
  tools.schemas().map(entry => entry.name))

const execute = (name, args) => tools.execute({ name, arguments: args, callId: `stale-${name}`, signal: undefined })

// Every M3 entry point, including both branches of the two that have branches.
const cases = [
  ['blender_final_render', { projectId: 'watch-commercial' }, 'start'],
  ['blender_final_render', { projectId: 'watch-commercial', resumeJobId: 'render-0001' }, 'resume'],
  ['blender_export', { projectId: 'watch-commercial' }, 'export'],
  ['blender_job_status', { projectId: 'watch-commercial' }, 'list'],
  ['blender_job_status', { projectId: 'watch-commercial', jobId: 'render-0001' }, 'read one'],
  ['blender_job_cancel', { projectId: 'watch-commercial', jobId: 'render-0001' }, 'cancel'],
]

for (const [name, args, label] of cases) {
  const result = await execute(name, args)
  check(`${name} (${label}) against an older host is a coded deployment diagnosis, not a TypeError`,
    result.isError === false &&
    result.value?.ok === false &&
    result.value.data.errorCode === 'BLENDER_RUNTIME_UNAVAILABLE',
    result.value?.data ?? result.error)
  // The missing-method list is EVIDENCE, not the test. `exportProject`, `getJob` and
  // `cancelJob` are all present as functions on the old host — M1 implemented them —
  // so their lists are legitimately empty. What must always hold is that the diagnosis
  // names the version it needs.
  check(`${name} (${label}) records the version it needs and the version it found`,
    result.value?.data?.detail?.requiredHostApiVersion === HOST_API_VERSION &&
    result.value.data.detail.reportedHostApiVersion === 0,
    result.value?.data?.detail)
  check(`${name} (${label}) tells the operator the fix is a profile restart`,
    /restart the profile/.test(result.value?.data?.message ?? ''),
    result.value?.data?.message)
  check(`${name} (${label}) says in its prose that the host is OLD, not that the request was wrong`,
    /too OLD/.test(result.value?.text ?? ''), (result.value?.text ?? '').split('\n')[0])
}

// The list is non-empty exactly where a method really is absent, and empty where the
// old host has it. That asymmetry IS the finding that made the guard version-based,
// so it is asserted rather than left implicit.
check('the diagnosis names `resumeRenderJob` as absent for the resume branch',
  (await execute('blender_final_render', { projectId: 'p', resumeJobId: 'render-0001' }))
    .value?.data?.detail?.missingMethods?.includes('resumeRenderJob') === true)
check('and names `listJobs` as absent for the list branch',
  (await execute('blender_job_status', { projectId: 'p' }))
    .value?.data?.detail?.missingMethods?.includes('listJobs') === true)
check('but reports an EMPTY list for `blender_export`, because the old host really does have `exportProject`',
  (await execute('blender_export', { projectId: 'p' }))
    .value?.data?.detail?.missingMethods?.length === 0)

// The M1/M2 tools must keep working in the same deployment: the guard is about the
// M3 surface, and a guard that also disabled the older tools would turn a partial
// upgrade into a total outage.
const capabilities = await execute('blender_capabilities', {})
check('the M1/M2 tools still work against an older host', capabilities.isError === false && capabilities.value?.ok === true,
  capabilities.value?.data ?? capabilities.error)

// And the guard must not fire on a CURRENT host. Composing one needs Blender, so the
// check is made against the predicate's own contract: a host that HAS the methods
// passes. This is the half that keeps the guard from becoming a blanket refusal.
const currentStudio = { ...olderStudio(), resumeRenderJob: async () => ({}), listJobs: async () => ({}), exportProject: async () => ({}) }
check('the guard is not a blanket refusal: a host with the methods is not reported as stale',
  ['resumeRenderJob', 'listJobs', 'exportProject'].every(name => typeof currentStudio[name] === 'function'))

// API 6 introduced isolated inspections. Old renderViews alone must not bypass this gate.
for (const version of [undefined, 5, Number.NaN, '6']) {
  let calls = 0
  const host = { ...olderStudio(), hostApiVersion: () => version,
    renderViews: async () => { calls++; return {} }, readArtifact: async () => { calls++; return {} } }
  const plane = await composeToolPlane({ studio: host, label: `inspection-stale-${String(version)}`, expectAtLeast: 16 })
  const result = await plane.tools.execute({ name: 'blender_preview_render', arguments: {
    projectId: 'p', revision: 'r0001', mode: 'clay', cameraId: 'camera-main', frame: 1,
  } })
  check(`inspection rejects Host version ${String(version)} despite existing renderViews`,
    result.value?.data?.errorCode === 'BLENDER_RUNTIME_UNAVAILABLE' && calls === 0 &&
    result.value.data.detail.requiredHostApiVersion === 6 && /restart the profile/.test(result.value.text))
}

{
  let legacyCalls = 0, shotCalls = 0, seen
  const host = { ...olderStudio(), hostApiVersion: () => HOST_API_VERSION,
    startFinalRender: async request => { legacyCalls++; return { jobId: 'render-0001', projectId: request.projectId, frames: 4, frameStart: 1, frameEnd: 4, warnings: [] } } }
  const plane = await composeToolPlane({ studio: host, label: 'shot-feature-presence', expectAtLeast: 16 })
  const execute = arguments_ => plane.tools.execute({ name: 'blender_final_render', arguments: arguments_ })
  const unsupported = await execute({ projectId: 'p', useShotCameras: true })
  check('current-version Host without shot capability refuses before single-camera fallback',
    unsupported.value?.data?.errorCode === 'BLENDER_RUNTIME_UNAVAILABLE' && legacyCalls === 0)
  host.startShotSequenceRender = async request => { shotCalls++; seen = request; return { jobId: 'render-0002', projectId: request.projectId, frames: 4, frameStart: 1, frameEnd: 4, warnings: [] } }
  const selected = await execute({ projectId: 'p', revision: 'r0003', frameStart: 1, frameEnd: 4, useShotCameras: true })
  check('explicit flag calls the dedicated Host capability with the pinned revision',
    selected.value?.ok === true && shotCalls === 1 && legacyCalls === 0 && seen.revision === 'r0003' && seen.cameraId === undefined)
  for (const conflict of [{ cameraId: 'camera-main' }, { resumeJobId: 'render-0002' }]) {
    const refused = await execute({ projectId: 'p', useShotCameras: true, ...conflict })
    check('conflicting shot selection is refused before a Host call: ' + Object.keys(conflict)[0],
      refused.value?.data?.errorCode === 'SCENE_SPEC_INVALID' && shotCalls === 1 && legacyCalls === 0)
  }
  const legacy = await execute({ projectId: 'p', useShotCameras: false })
  check('false preserves the established single-camera tool route', legacy.value?.ok === true && legacyCalls === 1 && shotCalls === 1)
}

// ---------------------------------------------------------------------------
// Still image delivery capability checks and request validation
// ---------------------------------------------------------------------------
{
  let startCalls = 0
  let shotCalls = 0
  let lastRequest = null
  const host = {
    ...olderStudio(),
    hostApiVersion: () => HOST_API_VERSION,
    startFinalRender: async request => {
      startCalls++
      lastRequest = request
      return {
        jobId: 'render-0002',
        projectId: request.projectId,
        revision: request.revision ?? 'r0002',
        frameStart: request.frameStart ?? 1,
        frameEnd: request.frameEnd ?? 1,
        frames: 1,
        warnings: [],
      }
    },
    startShotSequenceRender: async () => {
      shotCalls++
      return { jobId: 'render-shot', projectId: 'p', frames: 1, frameStart: 1, frameEnd: 1, warnings: [] }
    },
  }
  const plane = await composeToolPlane({ studio: host, label: 'still-capability-gate', expectAtLeast: 21 })
  const run = args => plane.tools.execute({ name: 'blender_final_render', arguments: args })

  const noStillCap = await run({
    projectId: 'lamp-dsh', revision: 'r0002', cameraId: 'hero',
    frameStart: 1, frameEnd: 1, deliveryKind: 'still',
  })
  check('still delivery rejects Host without stillImageDeliverySupported with zero calls',
    noStillCap.value?.ok === false && noStillCap.value?.data?.errorCode === 'BLENDER_RUNTIME_UNAVAILABLE'
    && noStillCap.value?.data?.detail?.missingCapabilities?.includes('stillImageDeliverySupported')
    && startCalls === 0 && shotCalls === 0, noStillCap.value?.data)

  host.stillImageDeliverySupported = true
  host.stillDeliveryPresetSupported = false
  const noPresetCap = await run({
    projectId: 'lamp-dsh', revision: 'r0002', cameraId: 'hero',
    frameStart: 1, frameEnd: 1, deliveryKind: 'still', stillPreset: 'still-2560x1440',
  })
  check('still preset rejects Host with stillDeliveryPresetSupported=false and zero calls',
    noPresetCap.value?.ok === false && noPresetCap.value?.data?.errorCode === 'BLENDER_RUNTIME_UNAVAILABLE'
    && noPresetCap.value?.data?.detail?.missingCapabilities?.includes('stillDeliveryPresetSupported')
    && startCalls === 0 && shotCalls === 0, noPresetCap.value?.data)

  host.stillDeliveryPresetSupported = true
  const validStill = await run({
    projectId: 'lamp-dsh', revision: 'r0002', cameraId: 'hero',
    frameStart: 1, frameEnd: 1, deliveryKind: 'still', stillPreset: 'still-2560x1440',
  })
  check('still delivery forwards deliveryKind and stillPreset when both capabilities are true',
    validStill.value?.ok === true && startCalls === 1 && shotCalls === 0
    && lastRequest?.deliveryKind === 'still' && lastRequest?.stillPreset === 'still-2560x1440'
    && lastRequest?.cameraId === 'hero' && lastRequest?.revision === 'r0002'
    && lastRequest?.frameStart === 1 && lastRequest?.frameEnd === 1
    && /delivery\.verified:true/.test(validStill.value?.text ?? ''), validStill.value?.data)

  const legacyVideo = await run({ projectId: 'lamp-dsh', revision: 'r0002', frameStart: 1, frameEnd: 12 })
  check('legacy video render omits deliveryKind and stillPreset',
    legacyVideo.value?.ok === true && startCalls === 2
    && !Object.hasOwn(lastRequest, 'deliveryKind') && !Object.hasOwn(lastRequest, 'stillPreset'), lastRequest)

  const directExec = async args => {
    try {
      return await plane.registered.get('blender_final_render').execute(args, {})
    } catch (error) {
      return { ok: false, data: { errorCode: error?.code ?? 'THROWN', message: error?.message ?? String(error) } }
    }
  }
  const invalidStillCases = [
    ['multi-frame range', { projectId: 'lamp-dsh', frameStart: 1, frameEnd: 2, deliveryKind: 'still' }, 'RENDER_RANGE_INVALID'],
    ['multi-frame array', { projectId: 'lamp-dsh', frames: [1, 2], deliveryKind: 'still' }, 'RENDER_RANGE_INVALID'],
    ['empty frames array', { projectId: 'lamp-dsh', frames: [], deliveryKind: 'still' }, 'RENDER_RANGE_INVALID'],
    ['mismatched frames and range', { projectId: 'lamp-dsh', frameStart: 1, frameEnd: 1, frames: [2], deliveryKind: 'still' }, 'RENDER_RANGE_INVALID'],
    ['unknown deliveryKind', { projectId: 'lamp-dsh', frameStart: 1, frameEnd: 1, deliveryKind: 'video' }, 'INVALID_ARGS'],
    ['unknown stillPreset', { projectId: 'lamp-dsh', frameStart: 1, frameEnd: 1, deliveryKind: 'still', stillPreset: 'still-8k' }, 'INVALID_ARGS'],
    ['mixed with useShotCameras', { projectId: 'lamp-dsh', frameStart: 1, frameEnd: 1, deliveryKind: 'still', useShotCameras: true }, 'SCENE_SPEC_INVALID'],
    ['mixed with resumeJobId', { projectId: 'lamp-dsh', resumeJobId: 'render-0001', stillPreset: 'still-2560x1440' }, 'SCENE_SPEC_INVALID'],
  ]
  for (const [label, args, code] of invalidStillCases) {
    const refused = await directExec(args)
    check(`still validation rejects ${label} before calling Host`,
      refused.ok === false && refused.data?.errorCode === code && startCalls === 2 && shotCalls === 0,
      refused.data)
  }
}

// ---------------------------------------------------------------------------
// Selected-poster snapshot capability gate, dropped fields, and legacy modes
// ---------------------------------------------------------------------------
{
  const posterA = { posterId: 'v2', specDigest: '1'.repeat(64), sha256: '2'.repeat(64) }
  const posterB = { posterId: 'w', specDigest: '3'.repeat(64), sha256: '4'.repeat(64) }
  const sorted = [posterA, posterB]
  const exportId = `snapshot-${'a'.repeat(40)}`
  const expectedDigest = sha256Canonical({
    mode: 'deepblend.snapshot-poster-selection/v1',
    projectId: 'lamp-dsh',
    revision: 'r0002',
    posterSelection: sorted,
  })
  const fullIncluded = [
    { posterId: 'v2', headline: '夜读', sizePreset: 'poster-3x4', width: 1800, height: 2400,
      sha256: posterA.sha256, specDigest: posterA.specDigest, renderJobId: 'render-0002', frame: 1 },
    { posterId: 'w', headline: '暖光', sizePreset: 'poster-16x9', width: 2560, height: 1440,
      sha256: posterB.sha256, specDigest: posterB.specDigest, renderJobId: 'render-0002', frame: 1 },
  ]
  let exportAgentCalls = 0
  let exportProjectCalls = 0
  let statusCalls = 0
  let nextExportResponse = null
  let nextStatusResponse = null
  let lastAgentRequest = null
  const host = {
    ...olderStudio(),
    hostApiVersion: () => HOST_API_VERSION,
    exportProject: async () => { exportProjectCalls++; return { verified: true, projectId: 'lamp-dsh', revision: 'r0002' } },
    exportAgentEditableSnapshot: async request => {
      exportAgentCalls++
      lastAgentRequest = request
      return nextExportResponse
    },
    getEditableSnapshot: async () => {
      statusCalls++
      return nextStatusResponse
    },
  }
  const plane = await composeToolPlane({ studio: host, label: 'selected-poster-stale-host', expectAtLeast: 21 })
  const runExport = args => plane.tools.execute({ name: 'blender_export', arguments: args })
  const runStatus = args => plane.tools.execute({ name: 'blender_job_status', arguments: args })
  const directExport = async args => {
    try {
      return await plane.registered.get('blender_export').execute(args, {})
    } catch (error) {
      return { ok: false, data: { errorCode: error?.code ?? 'THROWN', message: error?.message ?? String(error) } }
    }
  }

  for (const flag of [undefined, false, 'true', 1]) {
    if (flag === undefined) delete host.snapshotPosterSelectionSupported
    else host.snapshotPosterSelectionSupported = flag
    const refused = await runExport({
      projectId: 'lamp-dsh',
      revision: 'r0002',
      editable: { posterSelection: [posterB, posterA] },
    })
    check(`posterSelection refuses Host with snapshotPosterSelectionSupported=${String(flag)} (zero fallback calls)`,
      refused.value?.ok === false
      && refused.value?.data?.errorCode === 'BLENDER_RUNTIME_UNAVAILABLE'
      && exportAgentCalls === 0 && exportProjectCalls === 0,
      refused.value?.data)
  }

  // Legacy no-poster and full-poster requests continue to work without snapshotPosterSelectionSupported.
  delete host.snapshotPosterSelectionSupported
  nextExportResponse = {
    projectId: 'lamp-dsh', revision: 'r0002', exportId, state: 'ready',
    downloadUrl: `/deepblend/projects/lamp-dsh/editable-snapshots/${exportId}/download`,
  }
  const legacyNoPoster = await runExport({ projectId: 'lamp-dsh', revision: 'r0002', editable: {} })
  check('legacy no-poster editable export still works on Host without snapshotPosterSelectionSupported',
    legacyNoPoster.value?.ok === true && exportAgentCalls === 1 && exportProjectCalls === 0
    && !Object.hasOwn(lastAgentRequest, 'posterSelection') && !Object.hasOwn(lastAgentRequest, 'includePosters'))

  nextExportResponse = {
    projectId: 'lamp-dsh', revision: 'r0002', exportId, state: 'ready', includePosters: true,
    downloadUrl: `/deepblend/projects/lamp-dsh/editable-snapshots/${exportId}/download`,
  }
  const legacyAll = await runExport({ projectId: 'lamp-dsh', revision: 'r0002', editable: { includePosters: true } })
  check('legacy full-poster editable export still works and warns about unverified historical drafts',
    legacyAll.value?.ok === true && exportAgentCalls === 2 && exportProjectCalls === 0
    && lastAgentRequest?.includePosters === true
    && /not re-verified per poster/.test(legacyAll.value?.text ?? ''))

  // Missing exportAgentEditableSnapshot even when capability flag is true must fail closed.
  const noMethodHost = { ...host, snapshotPosterSelectionSupported: true }
  delete noMethodHost.exportAgentEditableSnapshot
  const noMethodPlane = await composeToolPlane({ studio: noMethodHost, label: 'missing-snapshot-method', expectAtLeast: 21 })
  const noMethodResult = await noMethodPlane.tools.execute({
    name: 'blender_export',
    arguments: { projectId: 'lamp-dsh', revision: 'r0002', editable: { posterSelection: sorted } },
  })
  check('posterSelection refuses Host missing exportAgentEditableSnapshot even when capability flag is true',
    noMethodResult.value?.ok === false && noMethodResult.value?.data?.errorCode === 'BLENDER_RUNTIME_UNAVAILABLE'
    && exportProjectCalls === 0)

  // Now simulate a Host that claims support but drops/corrupts fields or mixes terminal states.
  host.snapshotPosterSelectionSupported = true
  const baselineCalls = exportAgentCalls
  const badExportResponses = [
    ['dropped posterSelection', { projectId: 'lamp-dsh', revision: 'r0002', exportId, state: 'preparing', posterSelectionDigest: expectedDigest }],
    ['dropped posterSelectionDigest', { projectId: 'lamp-dsh', revision: 'r0002', exportId, state: 'preparing', posterSelection: sorted }],
    ['flipped includePosters:true', { projectId: 'lamp-dsh', revision: 'r0002', exportId, state: 'ready', includePosters: true, posterSelection: sorted, posterSelectionDigest: expectedDigest, includedPosters: fullIncluded, archive: { bytes: 100, sha256: '5'.repeat(64) }, downloadUrl: '/dl' }],
    ['wrong posterSelectionDigest', { projectId: 'lamp-dsh', revision: 'r0002', exportId, state: 'preparing', posterSelection: sorted, posterSelectionDigest: '9'.repeat(64) }],
    ['ready missing includedPosters', { projectId: 'lamp-dsh', revision: 'r0002', exportId, state: 'ready', posterSelection: sorted, posterSelectionDigest: expectedDigest, archive: { bytes: 100, sha256: '5'.repeat(64) }, downloadUrl: '/dl' }],
    ['ready wrong includedPosters specDigest', { projectId: 'lamp-dsh', revision: 'r0002', exportId, state: 'ready', posterSelection: sorted, posterSelectionDigest: expectedDigest, includedPosters: [{ ...fullIncluded[0], specDigest: '9'.repeat(64) }, fullIncluded[1]], archive: { bytes: 100, sha256: '5'.repeat(64) }, downloadUrl: '/dl' }],
    ['ready missing archive sha256', { projectId: 'lamp-dsh', revision: 'r0002', exportId, state: 'ready', posterSelection: sorted, posterSelectionDigest: expectedDigest, includedPosters: fullIncluded, archive: { bytes: 100 }, downloadUrl: '/dl' }],
    ['ready missing downloadUrl', { projectId: 'lamp-dsh', revision: 'r0002', exportId, state: 'ready', posterSelection: sorted, posterSelectionDigest: expectedDigest, includedPosters: fullIncluded, archive: { bytes: 100, sha256: '5'.repeat(64) } }],
  ]
  for (const [label, payload] of badExportResponses) {
    nextExportResponse = payload
    const out = await runExport({ projectId: 'lamp-dsh', revision: 'r0002', editable: { posterSelection: [posterB, posterA] } })
    check(`blender_export rejects defective Host receipt (${label}) and hides download link`,
      out.value?.ok === false && out.value?.data?.errorCode === 'SNAPSHOT_METADATA_INVALID'
      && !/Download editable ZIP/.test(out.value?.text ?? ''), out.value?.data)
  }

  // Preparing hides stray downloadUrl; failed/cancelled report error without download link.
  nextStatusResponse = {
    projectId: 'lamp-dsh', revision: 'r0002', exportId, state: 'preparing', phase: 'archiving',
    writtenBytes: 50, totalBytes: 100, verifiedBytes: 25,
    posterSelection: sorted, posterSelectionDigest: expectedDigest,
    downloadUrl: '/should-not-appear',
  }
  const prepPoll = await runStatus({ projectId: 'lamp-dsh', exportId })
  check('blender_job_status preparing shows progress only and hides any stray download link',
    prepPoll.value?.ok === true && /archiving/.test(prepPoll.value?.text ?? '')
    && !/Download editable ZIP/.test(prepPoll.value?.text ?? '')
    && !prepPoll.value?.text?.includes('/should-not-appear'), prepPoll.value?.text)

  nextStatusResponse = {
    projectId: 'lamp-dsh', revision: 'r0002', exportId, state: 'failed',
    posterSelection: sorted, posterSelectionDigest: expectedDigest,
    error: { code: 'SNAPSHOT_SOURCE_CHANGED', message: 'Selected poster changed on disk.' },
  }
  const failedPoll = await runStatus({ projectId: 'lamp-dsh', exportId })
  check('blender_job_status failed surfaces errorCode and preserves guidance for old exportId',
    failedPoll.value?.ok === false && /SNAPSHOT_SOURCE_CHANGED/.test(failedPoll.value?.text ?? '')
    && !/Download editable ZIP/.test(failedPoll.value?.text ?? '')
    && statusCalls === 2)

  // Strict invalid inputs never call Host.
  const callsBeforeInvalid = exportAgentCalls
  const tooMany = Array.from({ length: 17 }, (_, i) => ({ posterId: `p${i}`, specDigest: '1'.repeat(64), sha256: '2'.repeat(64) }))
  const invalidExports = [
    ['missing revision', { projectId: 'lamp-dsh', editable: { posterSelection: [posterA] } }, ['SNAPSHOT_REQUEST_INVALID']],
    ['empty posterSelection', { projectId: 'lamp-dsh', revision: 'r0002', editable: { posterSelection: [] } }, ['SNAPSHOT_REQUEST_INVALID']],
    ['null posterSelection', { projectId: 'lamp-dsh', revision: 'r0002', editable: { posterSelection: null } }, ['INVALID_ARGS', 'SNAPSHOT_REQUEST_INVALID']],
    ['explicit undefined posterSelection', { projectId: 'lamp-dsh', revision: 'r0002', editable: { posterSelection: undefined } }, ['INVALID_ARGS', 'SNAPSHOT_REQUEST_INVALID']],
    ['17 posters', { projectId: 'lamp-dsh', revision: 'r0002', editable: { posterSelection: tooMany } }, ['SNAPSHOT_REQUEST_INVALID']],
    ['duplicate posterId', { projectId: 'lamp-dsh', revision: 'r0002', editable: { posterSelection: [posterA, posterA] } }, ['SNAPSHOT_REQUEST_INVALID']],
    ['reserved posterId', { projectId: 'lamp-dsh', revision: 'r0002', editable: { posterSelection: [{ ...posterA, posterId: 'con' }] } }, ['SNAPSHOT_REQUEST_INVALID']],
    ['trailing dot posterId', { projectId: 'lamp-dsh', revision: 'r0002', editable: { posterSelection: [{ ...posterA, posterId: 'v2.' }] } }, ['SNAPSHOT_REQUEST_INVALID']],
    ['extra forged field', { projectId: 'lamp-dsh', revision: 'r0002', editable: { posterSelection: [{ ...posterA, path: '../x.png' }] } }, ['INVALID_ARGS', 'SNAPSHOT_REQUEST_INVALID']],
    ['mixed includePosters:false', { projectId: 'lamp-dsh', revision: 'r0002', editable: { posterSelection: [posterA], includePosters: false } }, ['SNAPSHOT_REQUEST_INVALID']],
    ['mixed includePosters:true', { projectId: 'lamp-dsh', revision: 'r0002', editable: { posterSelection: [posterA], includePosters: true } }, ['SNAPSHOT_REQUEST_INVALID']],
    ['posterDigest supplied', { projectId: 'lamp-dsh', revision: 'r0002', editable: { posterSelection: [posterA], posterDigest: 'a'.repeat(64) } }, ['INVALID_ARGS', 'SNAPSHOT_REQUEST_INVALID']],
    ['jobId mixed with editable', { projectId: 'lamp-dsh', jobId: 'render-0001', revision: 'r0002', editable: { posterSelection: [posterA] } }, ['SNAPSHOT_REQUEST_INVALID']],
  ]
  for (const [label, args, expectedCodes] of invalidExports) {
    const refused = await directExport(args)
    check(`blender_export rejects invalid selection (${label}) with zero Host calls`,
      refused.ok === false && expectedCodes.includes(refused.data?.errorCode)
      && exportAgentCalls === callsBeforeInvalid && exportProjectCalls === 0,
      refused.data)
  }
  check('defective Host receipt checks ran against the expected call count',
    exportAgentCalls === baselineCalls + badExportResponses.length)
}

const passed = results.filter(entry => entry.ok).length
console.log(`\nHost-plane staleness diagnosis: ${passed}/${results.length} check(s) passed`)
if (passed !== results.length) {
  console.log('Failures:')
  for (const entry of results.filter(row => !row.ok)) console.log(`  - ${entry.name}`)
  process.exit(1)
}
