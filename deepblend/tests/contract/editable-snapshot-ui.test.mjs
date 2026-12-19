import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { loadClientBundle } from '../lib/client-bundle.mjs'

const core = loadClientBundle().exports.workbench
const identityA = 'a'.repeat(64), identityB = 'b'.repeat(64)
const json = value => JSON.parse(JSON.stringify(value))
const response = (payload, status = 200) => ({ ok: status < 400, status, json: async () => payload, text: async () => JSON.stringify(payload), arrayBuffer() { throw new Error('Archive bytes must not enter JavaScript') }, blob() { throw new Error('Archive bytes must not enter JavaScript') } })
const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no }); return { promise, resolve, reject } }
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
async function until(check, label = 'condition') { const end = Date.now() + 2000; while (!check()) { assert.ok(Date.now() < end, `timed out waiting for ${label}`); await wait(2) } }
function memoryStorage() {
  const values = new Map()
  return { values, getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key), key: index => [...values.keys()][index] ?? null, get length() { return values.size } }
}
const entry = store => Object.values(store.getState().editableSnapshots).find(item => item.handle?.storeIdentity === store.getState().storeIdentity && item.handle?.projectId === store.getState().activeProjectId)
const selectedEntry = store => store.getState().editableSnapshots[JSON.stringify([store.getState().projectsRoot, store.getState().storeIdentity, store.getState().activeProjectId])]
const nodes = tree => [tree, ...(tree?.children || []).flatMap(nodes)].filter(value => value && typeof value === 'object')
const render = store => { store.actions.setView('revisions'); return core.renderView({ state: store.getState(), actions: store.actions }) }
const action = (store, name) => nodes(render(store)).find(node => node.props?.['data-action'] === name)
const exportId = requestId => `snapshot-${createHash('sha256').update(requestId).digest('hex').slice(0, 40)}`
function fixture(options = {}) {
  const storage = options.storage ?? memoryStorage(), calls = [], exports = new Map()
  let root = '/projects/a', storeIdentity = identityA, project = 'demo', revision = 'r0002', handler = options.handler
  const jobs = [
    { jobId: 'old-movie', revisionId: 'r0001', status: 'completed', delivery: { videoPath: 'renders/old/video.mp4' } },
    { jobId: 'current-movie', revisionId: 'r0002', status: 'completed', delivery: { videoPath: 'renders/current/video.mp4' } },
    { jobId: 'running-movie', revisionId: 'r0001', status: 'running', delivery: { videoPath: 'renders/running/video.mp4' } },
    { jobId: 'still-frame', revisionId: 'r0001', status: 'completed', delivery: null },
    ...(options.images || []),
  ]
  const state = () => ({ ok: true, route: 'state', hostApiVersion: 6, projectsRoot: root, storeIdentity,
    editableSnapshotProtocol: options.protocol === undefined ? 1 : options.protocol,
    editableSnapshotAvailability: options.availability ?? { available: true },
    posterComposeSupported: Boolean(options.posters),
    snapshotImagesSupported: Boolean(options.images),
    snapshotPreviewsSupported: options.snapshotPreviewsSupported ?? Boolean(options.previewRows),
    projects: [{ projectId: 'demo' }, { projectId: 'other' }], selected: { project: { projectId: project, title: 'Test' }, currentRevision: revision,
      posters: json(options.posters || []),
      revisions: [{ revision: 'r0001', isCurrent: revision === 'r0001' }, { revision: 'r0002', isCurrent: revision === 'r0002' }], jobs, unfinishedJobs: [] } })
  const snapshot = (body, resultState = 'preparing') => {
    const handle = { requestId: body.requestId, exportId: exportId(body.requestId), projectId: project, revision: body.revision, videoJobId: body.videoJobId || null,
      ...(body.includePosters ? { includePosters: true, posterDigest: body.posterDigest } : {}),
      ...(body.imageJobIds?.length ? { imageJobIds: body.imageJobIds } : {}), ...(body.preview ? { preview: body.preview } : {}), storeIdentity: body.expectedStoreIdentity }
    const value = { ...handle, state: resultState, phase: 'copying', writtenBytes: 30, totalBytes: 100 }
    if (resultState === 'ready') Object.assign(value, { downloadUrl: `/deepblend/projects/${encodeURIComponent(project)}/editable-snapshots/${handle.exportId}/download?storeIdentity=${handle.storeIdentity}`, archive: { bytes: 100, sha256: 'd'.repeat(64) } })
    return value
  }
  const fetch = async (input, init = {}) => {
    const url = String(input), method = init.method || 'GET', body = init.body ? JSON.parse(init.body) : null
    calls.push({ url, method, body, signal: init.signal })
    if (url.includes('/editable-snapshots')) {
      assert.ok(!url.includes('/download'), 'binary download must use an anchor')
      const result = handler ? await handler({ url, method, body, signal: init.signal, snapshot, exports }) : null
      if (result) return result
      if (method === 'POST' && url.endsWith('/editable-snapshots')) { const value = snapshot(body); exports.set(value.exportId, value); return response({ ok: true, snapshot: value }) }
      const id = url.split('/editable-snapshots/')[1].split('/')[0], value = exports.get(id)
      if (!value) return response({ ok: false, error: { code: 'SNAPSHOT_NOT_FOUND' } }, 404)
      if (method === 'POST') { value.state = 'cancelled'; return response({ ok: true, snapshot: value }) }
      return response({ ok: true, snapshot: value })
    }
    if (url.startsWith('/deepblend/state')) { const query = new URL(url, 'http://localhost').searchParams; project = query.get('projectId') || project; return response(state()) }
    if (url.includes('/jobs')) return response({ ok: true, route: 'project.jobs', jobs, unfinished: [] })
    if (url.includes('/previews')) return response({ ok: true, route: 'project.previews', artifactBase: `/deepblend/artifacts/${project}/`, previews: { projectId: project, revisions: options.previewRows || [] } })
    throw new Error(`Unexpected route ${url}`)
  }
  const store = core.createWorkbenchStore({ fetch, editableSnapshotStorage: storage, preferenceStorage: storage, creationDraftStorage: storage,
    pollLiveMs: 100000, pollIdleMs: 100000, editableSnapshotPollMs: options.pollMs ?? 100000, editableSnapshotTimeoutMs: options.timeoutMs ?? 1000 })
  return { store, calls, exports, storage, snapshot, jobs, setHandler: value => { handler = value }, switchRoot: (back = false) => { root = back ? '/projects/a' : '/projects/b'; storeIdentity = back ? identityA : identityB }, switchRevision: (next = 'r0001') => { revision = next },
    async start() { store.start(); try { await until(() => store.getState().status === 'ok', 'initial load'); return store } catch (error) { store.stop(); throw error } } }
}
const snapshotCalls = f => f.calls.filter(call => call.url.includes('/editable-snapshots'))

test('the visible preview opens an editable copy for its historical revision and pins the image on reload', async t => {
  const digest = 'e'.repeat(64)
  const preview = { path: 'revisions/r0001/previews/detail.png', sha256: 'f'.repeat(64) }
  const artifact = { ...preview, kind: 'preview', mime: 'image/png', bytes: 100, width: 720, height: 540,
    cameraId: 'detail', frame: 2, sourceRevision: 'r0001', sourceDigest: digest }
  const previewRows = [{ revision: 'r0001', digest, previews: [artifact] }]
  const f = fixture({ previewRows })
  const store = await f.start(); t.after(() => store.stop())
  await until(() => store.getState().previews?.revisions?.length === 1)
  store.actions.setSnapshotVideo('current-movie')
  store.actions.setView('preview')
  store.actions.selectLighttableResult('r0001')
  const button = nodes(core.buildWorkbenchView(store.getState(), store.actions)).find(node => node.props?.['data-action'] === 'snapshot-include-preview')
  assert.ok(button)
  button.props.onClick()
  assert.equal(store.getState().view, 'revisions')
  assert.equal(selectedEntry(store).revision, 'r0001')
  assert.equal(selectedEntry(store).videoJobId, null)
  assert.deepEqual(json(selectedEntry(store).preview), preview)
  assert.equal(snapshotCalls(f).length, 0)
  await store.actions.prepareEditableSnapshot()
  const request = snapshotCalls(f)[0].body, ready = f.snapshot(request, 'ready')
  assert.deepEqual(request.preview, preview)
  assert.equal(request.revision, 'r0001')
  store.stop()

  const resumed = fixture({ previewRows, storage: f.storage, handler: ({ method }) => method === 'GET' ? response({ ok: true, snapshot: ready }) : null })
  const restored = await resumed.start(); t.after(() => restored.stop())
  await until(() => selectedEntry(restored)?.result?.state === 'ready')
  assert.deepEqual(json(selectedEntry(restored).preview), preview)
  assert.equal(selectedEntry(restored).revision, 'r0001')
  assert.ok(action(restored, 'snapshot-download'))
  const picker = nodes(render(restored)).find(node => node.props?.['data-field'] === 'snapshot-preview')
  picker.props.onChange({ target: { value: '' } })
  assert.equal(selectedEntry(restored).preview, null)
  assert.equal(action(restored, 'snapshot-download'), undefined)
})

test('poster snapshots retire stale links after addition, replacement and late completion', async t => {
  const posters = [{ posterId: 'a', revision: 'r0002', posterDigest: identityA }]
  let pending
  const f = fixture({ posters, handler: async ({ body, snapshot }) => {
    const value = snapshot(body, 'ready')
    if (pending) await pending.promise
    return response({ ok: true, snapshot: value })
  } })
  const store = await f.start()
  t.after(() => store.stop())
  const refresh = async digest => {
    posters[0] = { ...posters[0], posterDigest: digest }
    store.actions.reload()
    await until(() => store.getState().posters[0].posterDigest === digest)
  }
  store.actions.setSnapshotPosters(true)
  await store.actions.prepareEditableSnapshot()
  const old = action(store, 'snapshot-download').props.href
  await store.actions.prepareEditableSnapshot()
  assert.equal(snapshotCalls(f).length, 1)
  posters.push({ posterId: 'b', revision: 'r0002', posterDigest: identityB })
  await refresh(identityB)
  assert.equal(action(store, 'snapshot-download'), undefined)
  assert.equal(action(store, 'snapshot-previous-download').props.href, old)
  pending = deferred()
  const preparing = store.actions.prepareEditableSnapshot()
  await until(() => snapshotCalls(f).length === 2)
  const next = 'c'.repeat(64)
  await refresh(next)
  pending.resolve()
  await preparing
  assert.equal(action(store, 'snapshot-download'), undefined)
  assert.ok(action(store, 'snapshot-prepare'))
  await store.actions.prepareEditableSnapshot()
  assert.notEqual(action(store, 'snapshot-download').props.href, old)
  assert.equal(snapshotCalls(f).length, 3)
  assert.equal(entry(store).handle.posterDigest, next)
  // Version 1 persisted poster handles before the Host returned collection
  // digests. Recover their original URL without claiming it is up to date.
  store.stop()
  const key = 'deepblend.editable-snapshots/v1'
  const records = JSON.parse(f.storage.getItem(key))
  const handle = records.at(-1).handle
  delete handle.posterDigest
  delete handle.posterKey
  f.storage.setItem(key, JSON.stringify(records))
  const legacy = f.snapshot({ ...handle, expectedStoreIdentity: handle.storeIdentity }, 'ready')
  const resumed = fixture({ posters, storage: f.storage,
    handler: ({ method }) => method === 'GET' ? response({ ok: true, snapshot: legacy }) : null })
  const restored = await resumed.start()
  t.after(() => restored.stop())
  await until(() => entry(restored)?.result?.state === 'ready')
  assert.equal(action(restored, 'snapshot-download'), undefined)
  assert.equal(action(restored, 'snapshot-previous-download').props.href, legacy.downloadUrl)
  assert.ok(action(restored, 'snapshot-prepare'))
})

test('a stale preview selection cannot prepare a different saved PNG', async t => {
  const digest = 'e'.repeat(64)
  const path = 'revisions/r0002/previews/hero.png'
  const artifact = { path, sha256: 'f'.repeat(64), kind: 'preview', mime: 'image/png', bytes: 100,
    width: 720, height: 540, cameraId: 'hero', frame: 2, sourceRevision: 'r0002', sourceDigest: digest }
  const previewRows = [{ revision: 'r0002', digest, previews: [artifact] }]
  const f = fixture({ previewRows, handler: ({ body, snapshot }) => body?.requestId
    ? response({ ok: true, snapshot: { ...snapshot(body, 'ready'), preview: { path, sha256: '1'.repeat(64) } } }) : null })
  const store = await f.start(); t.after(() => store.stop())
  await until(() => store.getState().previews?.revisions?.length === 1)
  const picker = () => nodes(render(store)).find(node => node.props?.['data-field'] === 'snapshot-preview')
  picker().props.onChange({ target: { value: JSON.stringify([path, artifact.sha256]) } })
  const replacement = { ...artifact, sha256: '0'.repeat(64) }
  previewRows[0] = { ...previewRows[0], previews: [replacement] }
  store.actions.reload()
  await until(() => store.getState().previews?.revisions[0]?.previews[0].sha256 === replacement.sha256)
  await store.actions.prepareEditableSnapshot()
  assert.equal(snapshotCalls(f).length, 0)
  assert.equal(selectedEntry(store).issue.code, 'UI_SNAPSHOT_MISMATCH')
  picker().props.onChange({ target: { value: JSON.stringify([path, replacement.sha256]) } })
  await store.actions.prepareEditableSnapshot()
  assert.deepEqual(snapshotCalls(f)[0].body.preview, { path, sha256: replacement.sha256 })
  assert.equal(selectedEntry(store).issue.code, 'UI_SNAPSHOT_MISMATCH')
  assert.equal(action(store, 'snapshot-download'), undefined)
})

test('image selection is revision-scoped and cannot expose a stale ready archive', async t => {
  const image = (jobId, revisionId) => ({ jobId, revisionId, status: 'completed', cameraId: 'hero', delivery: { kind: 'still', verified: true, image: { frame: 7, width: 2560, height: 1440, sha256: 'c'.repeat(64) } } })
  const f = fixture({ images: [image('still-b', 'r0002'), image('still-a', 'r0002'), image('old-still', 'r0001')],
    handler: ({ body, snapshot }) => body?.requestId ? response({ ok: true, snapshot: snapshot(body, 'ready') }) : null })
  const store = await f.start(); t.after(() => store.stop())
  store.actions.setSnapshotImage('old-still', true); assert.deepEqual(json(selectedEntry(store).imageJobIds), [])
  store.actions.setSnapshotImage('still-b', true); store.actions.setSnapshotImage('still-a', true)
  await store.actions.prepareEditableSnapshot()
  assert.deepEqual(snapshotCalls(f)[0].body.imageJobIds, ['still-a', 'still-b']); assert.ok(action(store, 'snapshot-download'))
  store.actions.setSnapshotImage('still-a', false)
  assert.equal(action(store, 'snapshot-download'), undefined, 'a ready archive for the previous selection is not offered as the new selection')
  await store.actions.prepareEditableSnapshot()
  assert.deepEqual(snapshotCalls(f).at(-1).body.imageJobIds, ['still-b']); assert.ok(action(store, 'snapshot-download'))
  store.actions.setSnapshotRevision('r0001'); assert.deepEqual(json(selectedEntry(store).imageJobIds), [])
  assert.equal(action(store, 'snapshot-download'), undefined, 'switching revision cannot offer the prior archive')
})

test('verified delivery actions select the exact revision and output without creating an archive', async t => {
  const image = (jobId, revisionId, verified = true) => ({ jobId, revisionId, status: 'completed',
    delivery: { kind: 'still', verified, image: { frame: 1, width: 2560, height: 1440, sha256: 'c'.repeat(64) } } })
  const images = Array.from({ length: 16 }, (_, index) => image(`image-${index}`, 'r0002'))
  const f = fixture({ images: [...images, image('other-image', 'r0002'), image('old-image', 'r0001'), image('unchecked-image', 'r0001', false)] })
  for (const job of f.jobs) {
    Object.assign(job, { type: 'final-render', frameStart: 1, frameEnd: 1, progress: { percent: 100, missing: 0, corrupt: 0 } })
    if (job.delivery?.videoPath) Object.assign(job.delivery, { verified: true, sha256: 'd'.repeat(64) })
  }
  const store = await f.start(); t.after(() => store.stop())
  const copyFrom = id => {
    store.actions.setView('jobs')
    return nodes(core.renderView({ state: store.getState(), actions: store.actions }))
      .find(node => node.props?.['data-action'] === `snapshot-include-delivery:${id}`)
  }
  assert.equal(copyFrom('unchecked-image'), undefined)
  assert.equal(copyFrom('running-movie'), undefined)
  store.actions.setSnapshotVideo('current-movie')
  store.actions.setSnapshotImage('image-0', true)
  copyFrom('image-1').props.onClick()
  assert.equal(store.getState().view, 'revisions')
  assert.equal(selectedEntry(store).videoJobId, 'current-movie')
  assert.deepEqual(json(selectedEntry(store).imageJobIds), ['image-0', 'image-1'])
  for (const job of images) store.actions.setSnapshotImage(job.jobId, true)
  const full = copyFrom('other-image')
  assert.equal(full.props.disabled, true)
  full.props.onClick()
  assert.equal(store.getState().view, 'jobs')
  assert.equal(selectedEntry(store).imageJobIds.length, 16)
  copyFrom('old-movie').props.onClick()
  assert.equal(selectedEntry(store).revision, 'r0001')
  assert.equal(selectedEntry(store).videoJobId, 'old-movie')
  assert.deepEqual(json(selectedEntry(store).imageJobIds), [])
  copyFrom('old-image').props.onClick()
  assert.deepEqual(json(selectedEntry(store).imageJobIds), ['old-image'])
  assert.equal(snapshotCalls(f).length, 0)
  const previous = copyFrom('old-image')
  f.switchRoot(); store.actions.reload()
  await until(() => store.getState().storeIdentity === identityB && selectedEntry(store))
  previous.props.onClick()
  assert.equal(store.getState().view, 'jobs')
  assert.equal(selectedEntry(store).revision, 'r0002')
  assert.deepEqual(json(selectedEntry(store).imageJobIds), [])
})

test('selected image identities survive a context change and mismatched replies are rejected', async t => {
  const image = { jobId: 'still-a', revisionId: 'r0002', status: 'completed', cameraId: 'hero', delivery: { kind: 'still', verified: true, image: { frame: 7, width: 2560, height: 1440, sha256: 'c'.repeat(64) } } }
  const f = fixture({ images: [image] }), store = await f.start(); t.after(() => store.stop())
  store.actions.setSnapshotImage('still-a', true); await store.actions.prepareEditableSnapshot()
  const handle = json(entry(store).handle); assert.deepEqual(handle.imageJobIds, ['still-a'])
  store.actions.selectProject('other'); await until(() => store.getState().activeProjectId === 'other')
  store.actions.selectProject('demo'); await until(() => store.getState().activeProjectId === 'demo' && entry(store)?.result)
  assert.deepEqual(json(selectedEntry(store).imageJobIds), ['still-a']); assert.deepEqual(json(entry(store).handle), handle)
  f.setHandler(({ method }) => method === 'GET' ? response({ ok: true, snapshot: { ...handle, imageJobIds: ['other'], state: 'ready', archive: { bytes: 100, sha256: 'd'.repeat(64) } } }) : null)
  await store.actions.checkEditableSnapshot()
  assert.equal(entry(store).issue.code, 'UI_SNAPSHOT_MISMATCH'); assert.equal(action(store, 'snapshot-download'), undefined)
})

test('an unavailable selected image remains visible and can be removed without silently changing the request', async t => {
  const image = { jobId: 'still-a', revisionId: 'r0002', status: 'completed', cameraId: 'hero', delivery: { kind: 'still', verified: true, image: { frame: 7, width: 2560, height: 1440, sha256: 'c'.repeat(64) } } }
  const f = fixture({ images: [image] }), store = await f.start(); t.after(() => store.stop())
  store.actions.setSnapshotImage('still-a', true); f.jobs.splice(f.jobs.findIndex(job => job.jobId === 'still-a'), 1)
  store.actions.reload(); await until(() => !store.getState().jobs.some(job => job.jobId === 'still-a'))
  const missing = nodes(render(store)).find(node => node.props?.['data-field'] === 'snapshot-image' && node.props?.['data-job-id'] === 'still-a')
  assert.ok(missing); assert.equal(missing.props.checked, true)
  await store.actions.prepareEditableSnapshot(); assert.equal(snapshotCalls(f).length, 0); assert.equal(selectedEntry(store).issue.code, 'UI_SNAPSHOT_MISMATCH')
  store.actions.setSnapshotImage('still-a', false); assert.deepEqual(json(selectedEntry(store).imageJobIds), [])
})

test('job video link identifies the displayed project, revision, store and verified bytes', async t => {
  const f = fixture(), store = await f.start(); t.after(() => store.stop())
  store.actions.setView('jobs')
  const job = { jobId: 'render-0001', revisionId: 'r0001', status: 'completed', type: 'render', frameStart: 1, frameEnd: 144,
    progress: { percent: 100, missing: 0, corrupt: 0 }, delivery: { verified: true, sha256: 'c'.repeat(64) } }
  const base = { ...store.getState(), renderVideoDownloadSupported: true, jobs: [job] }
  const links = state => nodes(core.renderView({ state, actions: store.actions })).filter(node => node.props?.['data-action'] === 'download-video:render-0001')
  const link = links(base)[0]
  assert.ok(link)
  const url = new URL(link.props.href, 'http://localhost')
  assert.equal(url.pathname, '/deepblend/projects/demo/jobs/render-0001/video')
  assert.equal(url.searchParams.get('revision'), 'r0001'); assert.equal(url.searchParams.get('sha256'), job.delivery.sha256)
  assert.equal(url.searchParams.get('storeIdentity'), identityA)
  for (const changed of [
    { renderVideoDownloadSupported: false }, { editableSnapshotAvailability: { available: false } }, { storeIdentity: null },
    { jobs: [{ ...job, status: 'running' }] }, { jobs: [{ ...job, delivery: { ...job.delivery, verified: false } }] },
    { jobs: [{ ...job, revisionId: 'r0002/escape' }] }, { jobs: [{ ...job, delivery: { verified: true } }] },
  ]) assert.equal(links({ ...base, ...changed }).length, 0)
})

test('single-frame delivery links pin the measured image and do not label unverified jobs', async t => {
  const f = fixture(), store = await f.start(); t.after(() => store.stop())
  store.actions.setView('jobs')
  const job = { jobId: 'render-0001', revisionId: 'r0001', status: 'completed', type: 'render', frameStart: 7, frameEnd: 7,
    progress: { percent: 100, missing: 0, corrupt: 0 }, delivery: { verified: true }, provenance: { frames: [{ frame: 7, sha256: 'b'.repeat(64) }] } }
  const base = { ...store.getState(), renderFrameDownloadSupported: true, jobs: [job] }
  const links = state => nodes(core.renderView({ state, actions: store.actions })).filter(node => node.props?.['data-action'] === 'download-frame:render-0001')
  const link = links(base)[0]; assert.ok(link)
  const url = new URL(link.props.href, 'http://localhost')
  assert.equal(url.pathname, '/deepblend/projects/demo/jobs/render-0001/frames/7')
  assert.equal(url.searchParams.get('revision'), 'r0001'); assert.equal(url.searchParams.get('sha256'), 'b'.repeat(64)); assert.equal(url.searchParams.get('storeIdentity'), identityA)
  const publishedStill = { ...job, delivery: { kind: 'still', verified: true, image: { frame: 7, sha256: 'a'.repeat(64) } }, provenance: { limited: true } }
  assert.equal(new URL(links({ ...base, jobs: [publishedStill] })[0].props.href, 'http://localhost').searchParams.get('sha256'), 'a'.repeat(64))
  assert.equal(links({ ...base, jobs: [{ ...publishedStill, delivery: { ...publishedStill.delivery, image: { frame: 8, sha256: 'a'.repeat(64) } } }] }).length, 0)
  for (const changed of [
    { renderFrameDownloadSupported: false }, { editableSnapshotAvailability: { available: false } }, { storeIdentity: null },
    { jobs: [{ ...job, status: 'running' }] }, { jobs: [{ ...job, frameEnd: 8 }] }, { jobs: [{ ...job, delivery: { verified: false } }] },
    { jobs: [{ ...job, provenance: { frames: [] } }] }, { jobs: [{ ...job, provenance: { frames: [{ frame: 7, sha256: 'bad' }] } }] },
  ]) assert.equal(links({ ...base, ...changed }).length, 0)
})

test('the copy defaults to the current revision until an explicit selection, which survives refresh', async t => {
  const f = fixture(), store = await f.start(); t.after(() => store.stop())
  assert.equal(selectedEntry(store).revision, 'r0002')
  f.switchRevision(); store.actions.reload()
  await until(() => store.getState().currentRevision === 'r0001')
  assert.equal(selectedEntry(store).revision, 'r0001')
  store.actions.setForm('title', 'unsaved title'); store.actions.setForm('patch', '{"unsaved":true}')
  store.actions.setSnapshotRevision('r0001'); store.actions.setSnapshotVideo('running-movie')
  f.switchRevision('r0002'); store.actions.reload()
  await until(() => store.getState().currentRevision === 'r0002')
  assert.equal(selectedEntry(store).revision, 'r0001', 'an explicitly selected revision stays pinned')
  assert.equal(selectedEntry(store).videoJobId, null)
  const options = nodes(render(store)).find(node => node.props?.['data-field'] === 'snapshot-video').children.map(node => node.props.value)
  assert.deepEqual(json(options), ['', 'old-movie'])
  store.actions.setSnapshotVideo('old-movie'); f.switchRevision(); store.actions.reload(); await wait(10)
  assert.equal(selectedEntry(store).revision, 'r0001'); assert.equal(selectedEntry(store).videoJobId, 'old-movie')
  await store.actions.prepareEditableSnapshot()
  assert.equal(snapshotCalls(f)[0].body.revision, 'r0001'); assert.equal(snapshotCalls(f)[0].body.videoJobId, 'old-movie')
  assert.equal(store.getState().forms.title, 'unsaved title'); assert.equal(store.getState().forms.patch, '{"unsaved":true}')
})

test('double clicks create once; failed and cancelled retries reuse exactly the frozen request', async t => {
  let count = 0
  const f = fixture({ handler: ({ method, body, snapshot }) => method === 'POST' && body.requestId ? response({ ok: true, snapshot: snapshot(body, ++count === 1 ? 'failed' : 'cancelled') }) : null })
  const store = await f.start(); t.after(() => store.stop())
  await Promise.all([store.actions.prepareEditableSnapshot(), store.actions.prepareEditableSnapshot()])
  assert.equal(count, 1)
  const first = json(snapshotCalls(f)[0].body), handle = json(entry(store).handle)
  await store.actions.prepareEditableSnapshot(); await store.actions.prepareEditableSnapshot()
  assert.equal(count, 3); assert.deepEqual(snapshotCalls(f).map(call => call.body), [first, first, first]); assert.deepEqual(json(entry(store).handle), handle)
  store.actions.setSnapshotRevision('r0001'); assert.equal(count, 3)
  await store.actions.prepareEditableSnapshot()
  assert.equal(count, 4); assert.notEqual(snapshotCalls(f)[3].body.requestId, first.requestId)
})

test('refresh restores the stored handle with GET, including the fixed historical selection', async t => {
  const f = fixture(), first = await f.start(); first.actions.setSnapshotRevision('r0001'); first.actions.setSnapshotVideo('old-movie'); await first.actions.prepareEditableSnapshot(); const handle = json(entry(first).handle); first.stop()
  const second = fixture({ storage: f.storage, handler: ({ method }) => method === 'GET' ? response({ ok: true, snapshot: { ...handle, state: 'failed', error: { code: 'SNAPSHOT_INTERRUPTED' } } }) : null })
  const store = await second.start(); t.after(() => store.stop()); await until(() => entry(store)?.result?.state === 'failed')
  assert.equal(snapshotCalls(second).length, 1); assert.equal(snapshotCalls(second)[0].method, 'GET'); assert.equal(selectedEntry(store).revision, 'r0001')
  await store.actions.prepareEditableSnapshot(); assert.equal(snapshotCalls(second)[1].body.requestId, handle.requestId)
  const persisted = f.storage.getItem('deepblend.editable-snapshots/v1'); assert.ok(persisted.length < 4096); assert.ok(!persisted.includes('scene'))
})

test('a failed status read preserves the handle, stops polling, and explicit check recovers it', async t => {
  let failCheck = true
  const f = fixture({ pollMs: 10, handler: ({ method }) => { if (method === 'GET' && failCheck) throw new Error('offline'); return null } })
  const store = await f.start(); t.after(() => store.stop()); await store.actions.prepareEditableSnapshot(); const handle = json(entry(store).handle)
  await until(() => entry(store)?.issue); const count = snapshotCalls(f).length; await wait(35); assert.equal(snapshotCalls(f).length, count)
  assert.deepEqual(json(entry(store).handle), handle); assert.ok(action(store, 'snapshot-check'))
  failCheck = false; f.exports.get(handle.exportId).state = 'failed'; await store.actions.checkEditableSnapshot()
  assert.equal(entry(store).issue, null); assert.equal(entry(store).result.state, 'failed')
})

test('unknown POST outcome keeps its handle before fetching and can retry the same POST after a missing GET', async t => {
  const f = fixture({ handler: ({ method }) => { if (method === 'POST') throw new Error('connection lost'); return null } })
  const store = await f.start(); t.after(() => store.stop()); await store.actions.prepareEditableSnapshot(); const first = json(snapshotCalls(f)[0].body)
  assert.ok(f.storage.getItem('deepblend.editable-snapshots/v1')?.includes(first.requestId))
  await store.actions.checkEditableSnapshot(); assert.equal(entry(store).issue?.code, 'SNAPSHOT_NOT_FOUND')
  f.setHandler(null); await store.actions.prepareEditableSnapshot(); assert.deepEqual(snapshotCalls(f).at(-1).body, first)
})

test('hung fetch and hung JSON bodies are bounded, aborted, and retain a retry handle', async t => {
  for (const stage of ['fetch', 'body']) {
    const f = fixture({ timeoutMs: 20, handler: () => stage === 'fetch' ? new Promise(() => {}) : { ok: true, json: () => new Promise(() => {}) } })
    const store = await f.start(); t.after(() => store.stop()); const begin = Date.now(); const completed = await Promise.race([store.actions.prepareEditableSnapshot().then(() => true), wait(200).then(() => false)]); assert.equal(completed, true, 'control request must finish within its deadline')
    assert.ok(Date.now() - begin < 500); assert.equal(snapshotCalls(f)[0].signal.aborted, true); assert.ok(entry(store).issue); assert.ok(entry(store).handle); assert.equal(entry(store).busy.prepare, false)
  }
})

test('project and store switches ignore late replies and abort their local request without server cancellation', async t => {
  for (const switchKind of ['project', 'root']) {
    const pending = deferred(); let captured
    const f = fixture({ handler: request => { if (request.method === 'POST') { captured = request.snapshot(request.body, 'ready'); return pending.promise } return null } })
    const store = await f.start(); t.after(() => store.stop()); const preparing = store.actions.prepareEditableSnapshot(); await until(() => captured)
    if (switchKind === 'project') store.actions.selectProject('other'); else { f.switchRoot(); store.actions.reload() }
    await until(() => switchKind === 'project' ? store.getState().activeProjectId === 'other' : store.getState().storeIdentity === identityB)
    pending.resolve(response({ ok: true, snapshot: captured })); await preparing
    assert.equal(selectedEntry(store).handle, null); assert.equal(snapshotCalls(f)[0].signal.aborted, true)
    assert.ok(!snapshotCalls(f).some(call => call.url.endsWith('/cancel'))); assert.equal(action(store, 'snapshot-download'), undefined)
  }
})

test('ready wins both cancel/status reply orders, with the cancel request pinned to the store identity', async t => {
  for (const readyFirst of [true, false]) {
    const get = deferred(), cancel = deferred()
    const f = fixture(), store = await f.start(); t.after(() => store.stop()); await store.actions.prepareEditableSnapshot(); const handle = json(entry(store).handle)
    const ready = f.snapshot(snapshotCalls(f)[0].body, 'ready'), cancelled = { ...handle, state: 'cancelled' }
    f.setHandler(({ method }) => method === 'GET' ? get.promise : cancel.promise)
    const checking = store.actions.checkEditableSnapshot(), cancelling = store.actions.cancelEditableSnapshot()
    await until(() => snapshotCalls(f).length === 3)
    assert.deepEqual(snapshotCalls(f)[2].body, { expectedStoreIdentity: identityA })
    if (readyFirst) { get.resolve(response({ ok: true, snapshot: ready })); await checking; cancel.resolve(response({ ok: true, snapshot: cancelled })); await cancelling }
    else { cancel.resolve(response({ ok: true, snapshot: cancelled })); await cancelling; get.resolve(response({ ok: true, snapshot: ready })); await checking }
    assert.equal(entry(store).result.state, 'ready'); assert.equal(action(store, 'snapshot-download').props.href, ready.downloadUrl)
  }
})

test('wrong identity, external URL, unbound store URL, query injection and invalid archive metadata never produce a download link', async t => {
  const mutations = [value => ({ ...value, projectId: 'other' }), value => ({ ...value, revision: 'r0999' }), value => ({ ...value, videoJobId: 'wrong' }),
    value => ({ ...value, exportId: 'snapshot-'+ 'f'.repeat(40) }), value => ({ ...value, requestId: 'wrong' }), value => ({ ...value, storeIdentity: identityB }),
    value => ({ ...value, downloadUrl: 'https://example.com/file.zip' }), value => ({ ...value, downloadUrl: value.downloadUrl.split('?')[0] }),
    value => ({ ...value, downloadUrl: value.downloadUrl + '&extra=1' }), value => ({ ...value, archive: { bytes: -1, sha256: 'bad' } })]
  for (const mutate of mutations) {
    const f = fixture({ handler: ({ body, snapshot }) => response({ ok: true, snapshot: mutate(snapshot(body, 'ready')) }) })
    const store = await f.start(); t.after(() => store.stop()); await store.actions.prepareEditableSnapshot()
    assert.equal(entry(store).issue?.code, 'UI_SNAPSHOT_MISMATCH'); assert.equal(action(store, 'snapshot-download'), undefined)
  }
})

test('ready offers a plain attachment link; terminal states stop polling and clicking cannot claim completion', async t => {
  const f = fixture({ pollMs: 10, handler: ({ body, snapshot }) => response({ ok: true, snapshot: snapshot(body, 'ready') }) })
  const store = await f.start(); t.after(() => store.stop()); await store.actions.prepareEditableSnapshot(); const download = action(store, 'snapshot-download')
  assert.equal(download.tag, 'a'); assert.equal(download.props.download, true); assert.equal(download.props.onClick, undefined)
  assert.match(download.props.href, /\/download\?storeIdentity=a{64}$/); await wait(35); assert.equal(snapshotCalls(f).length, 1)
  await store.actions.prepareEditableSnapshot(); assert.equal(snapshotCalls(f).length, 1)
})

test('stop aborts control and polling but does not cancel the Host preparation', async () => {
  const pending = deferred(); let began = false
  const f = fixture({ handler: () => { began = true; return pending.promise } }), store = await f.start()
  const preparing = store.actions.prepareEditableSnapshot(); await until(() => began); store.stop(); await preparing
  assert.equal(snapshotCalls(f)[0].signal.aborted, true); assert.equal(snapshotCalls(f).length, 1)
})

test('unavailable storage falls back in memory, while unavailable capability prevents requests and explains recovery', async t => {
  const blocked = { getItem() { throw new Error('blocked') }, setItem() { throw new Error('blocked') }, removeItem() {} }
  const f = fixture({ storage: blocked }), store = await f.start(); t.after(() => store.stop()); await store.actions.prepareEditableSnapshot()
  assert.equal(entry(store).storageUnavailable, true); assert.ok(entry(store).handle)
  for (const options of [{ protocol: null }, { availability: { available: false, reason: 'local-only' } }]) {
    const f = fixture(options), store = await f.start(); t.after(() => store.stop()); await store.actions.prepareEditableSnapshot()
    assert.equal(snapshotCalls(f).length, 0); assert.equal(action(store, 'snapshot-prepare').props.disabled, true)
    assert.ok(nodes(render(store)).find(node => node.props?.['data-snapshot-unavailable']))
  }
})


test('returning to the same store cannot admit a reply from an earlier visit', async t => {
  const pending = deferred(); let late
  const f = fixture({ handler: ({ method, body, snapshot }) => { if (method === 'POST') { late = snapshot(body, 'ready'); return pending.promise } return null } })
  const store = await f.start(); t.after(() => store.stop()); const preparing = store.actions.prepareEditableSnapshot(); await until(() => late)
  f.switchRoot(); store.actions.reload(); await until(() => store.getState().storeIdentity === identityB)
  f.switchRoot(true); store.actions.reload(); await until(() => store.getState().storeIdentity === identityA && entry(store)?.issue)
  pending.resolve(response({ ok: true, snapshot: late })); await preparing
  assert.equal(action(store, 'snapshot-download'), undefined); assert.equal(entry(store).result, null)
})

test('remembered requests stay within twenty bounded identity records without retaining scene content', async t => {
  const storage = memoryStorage(), records = []
  for (let i = 0; i < 20; i++) {
    const requestId = `old-${i}`
    records.push({ key: JSON.stringify(['/other-root', identityA, `project-${i}`]), handle: { requestId, exportId: exportId(requestId), projectId: `project-${i}`, revision: 'r0001', videoJobId: null, storeIdentity: identityA }, savedAt: '2026-10-22T00:00:00Z' })
  }
  storage.setItem('deepblend.editable-snapshots/v1', JSON.stringify(records))
  const f = fixture({ storage }), store = await f.start(); t.after(() => store.stop()); store.actions.setForm('patch', '{"privateSceneDraft":true}'); await store.actions.prepareEditableSnapshot()
  const raw = storage.getItem('deepblend.editable-snapshots/v1'), saved = JSON.parse(raw)
  assert.equal(saved.length, 20); assert.equal(saved.at(-1).handle.projectId, 'demo'); assert.equal(saved.some(record => record.handle.requestId === 'old-0'), false)
  assert.ok(raw.length < 81920); assert.ok(!raw.includes('privateSceneDraft'))
})

test('tampered remembered export identifiers are rejected before any control request', async t => {
  const storage = memoryStorage(), requestId = 'remembered-copy'
  storage.setItem('deepblend.editable-snapshots/v1', JSON.stringify([{ key: JSON.stringify(['/projects/a', identityA, 'demo']), handle: {
    requestId, exportId: 'snapshot-' + 'e'.repeat(40), projectId: 'demo', revision: 'r0001', videoJobId: null, storeIdentity: identityA } }]))
  const f = fixture({ storage }), store = await f.start(); t.after(() => store.stop()); await until(() => entry(store)?.issue)
  assert.equal(entry(store).issue?.code, 'UI_SNAPSHOT_MISMATCH'); assert.equal(snapshotCalls(f).length, 0)
})

test('a stale preparing read cannot restart polling after cancellation', async t => {
  const get = deferred(), f = fixture(), store = await f.start(); t.after(() => store.stop()); await store.actions.prepareEditableSnapshot()
  const handle = json(entry(store).handle)
  f.setHandler(({ method }) => method === 'GET' ? get.promise : response({ ok: true, snapshot: { ...handle, state: 'cancelled' } }))
  const checking = store.actions.checkEditableSnapshot(); await store.actions.cancelEditableSnapshot()
  get.resolve(response({ ok: true, snapshot: { ...handle, state: 'preparing' } })); await checking
  assert.equal(entry(store).result.state, 'cancelled')
})


test('verification bytes include manifest overhead and are not presented as a source-byte percentage', async t => {
  const f = fixture({ handler: ({ body, snapshot }) => response({ ok: true, snapshot: { ...snapshot(body), phase: 'verifying', verifiedBytes: 120, totalBytes: 100 } }) })
  const store = await f.start(); t.after(() => store.stop()); await store.actions.prepareEditableSnapshot()
  const card = nodes(render(store)).find(node => node.props?.['data-editable-snapshot'])
  assert.equal(nodes(card).some(node => node.props?.['data-progress']), false)
  assert.ok(JSON.stringify(card).includes('Verified 120 B'))
  assert.equal(action(store, 'snapshot-download'), undefined)
})


test('an uncertain recheck of a remembered ready copy can retry the same request', async t => {
  const f = fixture({ handler: ({ body, snapshot }) => response({ ok: true, snapshot: snapshot(body, 'ready') }) }), store = await f.start()
  t.after(() => store.stop()); await store.actions.prepareEditableSnapshot(); const first = json(snapshotCalls(f)[0].body)
  f.setHandler(({ method }) => { if (method === 'GET') throw new Error('lost connection'); return null })
  store.actions.selectProject('other'); await until(() => store.getState().activeProjectId === 'other')
  store.actions.selectProject('demo'); await until(() => store.getState().activeProjectId === 'demo' && entry(store)?.issue)
  assert.equal(action(store, 'snapshot-download'), undefined); assert.equal(action(store, 'snapshot-prepare').props.disabled, false)
  await store.actions.prepareEditableSnapshot()
  assert.deepEqual(snapshotCalls(f).at(-1).body, first); assert.equal(entry(store).result.state, 'preparing')
})


test('historical export keeps the stage, PNG and ZIP selection on one saved revision while current authoring remains unchanged', async t => {
  const previewRows = ['r0001', 'r0002'].map(revision => ({ revision, previews: [{ kind: 'preview', path: `revisions/${revision}/previews/hero.png`, sha256: 'e'.repeat(64), sourceRevision: revision, slot: 'hero', width: 640, height: 480 }], contactSheets: [], reviews: [] }))
  const f = fixture({ previewRows }), store = await f.start(); t.after(() => store.stop())
  await until(() => store.getState().previews?.revisions.length === 2)
  store.actions.selectLighttableResult('r0001')
  const build = () => nodes(core.buildWorkbenchView(store.getState(), store.actions))
  build().find(node => node.props?.['data-action'] === 'lighttable-history-export').props.onClick()
  assert.equal(store.getState().view, 'revisions')
  assert.equal(store.getState().currentRevision, 'r0002')
  assert.equal(selectedEntry(store).revision, 'r0001')
  assert.equal(build().find(node => node.props?.['data-lighttable-revision'])?.props['data-lighttable-revision'], 'r0001')
  assert.equal(build().find(node => node.props?.className === 'db-result-image')?.props['data-artifact-revision'], 'r0001')
  await store.actions.prepareEditableSnapshot()
  assert.equal(snapshotCalls(f)[0].body.revision, 'r0001')
  store.actions.selectLighttableResult('r0002')
  assert.equal(build().find(node => node.props?.['data-action'] === 'lighttable-history-export'), undefined)
  store.actions.selectLighttableResult('r0001')
  assert.equal(build().find(node => node.props?.['data-action'] === 'lighttable-history-export').props.disabled, true, 'an active preparation cannot silently change the export selection')
})
