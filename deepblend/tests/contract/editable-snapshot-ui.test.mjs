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

function selectedFixture(options = {}) {
  const storage = options.storage ?? memoryStorage(), calls = [], exports = new Map()
  let root = '/projects/a', storeIdentity = identityA, project = 'lamp-ui', revision = 'r0002', handler = options.handler
  let selectionSupported = options.selectionSupported !== false
  const specDigestFor = tag => createHash('sha256').update(`spec:${tag}`).digest('hex')
  const shaFor = tag => createHash('sha256').update(`png:${tag}`).digest('hex')
  const frameSha = shaFor('still-frame-1')
  const stillJob = {
    jobId: 'render-0002', revisionId: 'r0002', status: 'completed', cameraId: 'hero',
    type: 'final-render', frameStart: 1, frameEnd: 1,
    progress: { percent: 100, missing: 0, corrupt: 0 },
    delivery: { kind: 'still', verified: true, image: { frame: 1, width: 2560, height: 1440, sha256: frameSha } },
  }
  const makePoster = ({ posterId, rev = 'r0002', headline, sizePreset = 'poster-3x4', width = 1800, height = 2400, sourceKind = 'render-frame', jobId = 'render-0002', frame = 1, version = '1', includeSpecDigest = true }) => {
    const sha256 = shaFor(`${posterId}:${version}`)
    const specDigest = specDigestFor(`${posterId}:${version}`)
    const source = sourceKind === 'render-frame'
      ? { kind: 'render-frame', projectId: project, revision: rev, renderJobId: jobId, frame, cameraId: 'hero', width: 2560, height: 1440, sha256: frameSha, path: `renders/${jobId}/frames/frame_${String(frame).padStart(4, '0')}.png` }
      : { kind: 'preview', projectId: project, revision: rev, renderJobId: null, frame: 1, cameraId: 'hero', width: 720, height: 540, sha256: shaFor('preview'), path: `revisions/${rev}/previews/hero.png` }
    return {
      posterId, projectId: project, revision: rev, template: 'product-hero', sizePreset, width, height,
      content: { headline }, source, sha256, bytes: 12345, path: `revisions/${rev}/posters/${posterId}.png`,
      ...(includeSpecDigest ? { specDigest } : {}),
      posterDigest: identityA,
      downloadUrl: `/deepblend/projects/${encodeURIComponent(project)}/posters/${encodeURIComponent(posterId)}/download?revision=${rev}&sha256=${sha256}&storeIdentity=${storeIdentity}`,
    }
  }
  const posters = options.posters ?? [
    makePoster({ posterId: 'w', headline: 'Warm Glow', sizePreset: 'poster-16x9', width: 2560, height: 1440 }),
    makePoster({ posterId: 'v1', headline: 'Warm Glow', sizePreset: 'poster-3x4', width: 1800, height: 2400 }),
  ]
  const jobs = options.jobs ?? [stillJob]
  const previewRows = options.previewRows ?? [{
    revision: 'r0002', digest: 'e'.repeat(64),
    previews: [{ path: 'revisions/r0002/previews/hero.png', sha256: shaFor('preview'), kind: 'preview', mime: 'image/png', bytes: 100, width: 720, height: 540, cameraId: 'hero', frame: 1, sourceRevision: 'r0002', sourceDigest: 'e'.repeat(64) }],
  }]
  const makeSnapshot = (body, resultState = 'ready', routeUrl = '') => {
    const isSelected = routeUrl.endsWith('/selected-posters') || body.posterSelection !== undefined
    const selection = isSelected ? [...body.posterSelection].sort((a, b) => (a.posterId < b.posterId ? -1 : a.posterId > b.posterId ? 1 : 0)) : undefined
    const selectionDigest = isSelected ? createHash('sha256').update(JSON.stringify([project, body.revision, selection])).digest('hex') : undefined
    const handle = {
      requestId: body.requestId, exportId: exportId(body.requestId), projectId: project, revision: body.revision,
      videoJobId: body.videoJobId || null, storeIdentity: body.expectedStoreIdentity,
      ...(isSelected ? { posterSelection: selection, posterSelectionDigest: selectionDigest } : {}),
      ...(!isSelected && body.includePosters ? { includePosters: true, posterDigest: body.posterDigest } : {}),
    }
    const value = { ...handle, state: resultState, phase: resultState === 'ready' ? 'ready' : 'copying', writtenBytes: 100, totalBytes: 100 }
    if (resultState === 'ready') {
      value.downloadUrl = `/deepblend/projects/${encodeURIComponent(project)}/editable-snapshots/${handle.exportId}/download?storeIdentity=${handle.storeIdentity}`
      value.archive = { bytes: 4096, sha256: createHash('sha256').update(`zip:${handle.exportId}`).digest('hex') }
      if (isSelected) {
        value.includedPosters = selection.map(item => {
          const live = posters.find(p => p.posterId === item.posterId && p.revision === body.revision)
          return {
            posterId: item.posterId, headline: live?.content?.headline || item.posterId,
            sizePreset: live?.sizePreset || 'poster-3x4', width: live?.width || 1800, height: live?.height || 2400,
            sha256: item.sha256, specDigest: item.specDigest, renderJobId: live?.source?.renderJobId || 'render-0002',
            frame: live?.source?.frame || 1,
          }
        })
      }
    }
    return value
  }
  const fetch = async (input, init = {}) => {
    const url = String(input), method = init.method || 'GET', body = init.body ? JSON.parse(init.body) : null
    calls.push({ url, method, body, signal: init.signal })
    if (url.includes('/editable-snapshots')) {
      const custom = handler ? await handler({ url, method, body, signal: init.signal, makeSnapshot, exports, posters }) : null
      if (custom) return custom
      if (method === 'POST' && url.endsWith('/selected-posters')) {
        const value = makeSnapshot(body, 'ready', url)
        exports.set(value.exportId, value)
        return response({ ok: true, route: 'project.editableSnapshots.selectedPosters', snapshot: value })
      }
      if (method === 'POST' && url.endsWith('/editable-snapshots')) {
        const value = makeSnapshot(body, 'ready', url)
        exports.set(value.exportId, value)
        return response({ ok: true, route: 'project.editableSnapshots.create', snapshot: value })
      }
      const id = url.split('/editable-snapshots/')[1].split('/')[0]
      const value = exports.get(id)
      if (!value) return response({ ok: false, error: { code: 'SNAPSHOT_NOT_FOUND', message: 'not found' } }, 404)
      if (method === 'POST') { value.state = 'cancelled'; return response({ ok: true, snapshot: value }) }
      return response({ ok: true, snapshot: value })
    }
    if (url.includes('/posters') && method === 'POST') {
      const custom = handler ? await handler({ url, method, body, signal: init.signal, makeSnapshot, exports, posters }) : null
      if (custom) return custom
      const id = body.posterId || `poster-${body.sizePreset}-${calls.length}`
      const created = makePoster({
        posterId: id, rev: body.revision || 'r0002', headline: body.headline,
        sizePreset: body.sizePreset, width: body.sizePreset === 'poster-16x9' ? 2560 : 1800,
        height: body.sizePreset === 'poster-16x9' ? 1440 : 2400,
        sourceKind: body.renderJobId ? 'render-frame' : 'preview',
        jobId: body.renderJobId || 'render-0002', frame: body.frame || 1,
        version: `${calls.length}`,
      })
      posters.unshift(created)
      return response({ ok: true, route: 'project.posters.compose', projectId: project, revision: created.revision, poster: created })
    }
    if (url.startsWith('/deepblend/state')) {
      const query = new URL(url, 'http://localhost').searchParams
      project = query.get('projectId') || project
      return response({
        ok: true, route: 'state', hostApiVersion: 7, projectsRoot: root, storeIdentity,
        editableSnapshotProtocol: 1, editableSnapshotAvailability: { available: true },
        snapshotPosterSelectionSupported: selectionSupported, posterComposeSupported: true,
        projects: [{ projectId: 'lamp-ui' }, { projectId: 'other-project' }],
        selected: {
          project: { projectId: project, title: 'Lamp UI' }, currentRevision: revision,
          revisions: [{ revision: 'r0001', isCurrent: revision === 'r0001' }, { revision: 'r0002', isCurrent: revision === 'r0002' }],
          posters: project === 'lamp-ui' ? json(posters) : [],
          jobs: project === 'lamp-ui' ? jobs : [], unfinishedJobs: [],
        },
      })
    }
    if (url.includes('/jobs')) return response({ ok: true, route: 'project.jobs', jobs: project === 'lamp-ui' ? jobs : [], unfinished: [] })
    if (url.includes('/previews')) return response({ ok: true, route: 'project.previews', artifactBase: `/deepblend/artifacts/${project}/`, previews: { projectId: project, revisions: project === 'lamp-ui' ? previewRows : [] } })
    throw new Error(`Unexpected route ${url}`)
  }
  const store = core.createWorkbenchStore({
    fetch, editableSnapshotStorage: storage, preferenceStorage: storage, creationDraftStorage: storage,
    pollLiveMs: 100000, pollIdleMs: 100000, editableSnapshotPollMs: 100000, editableSnapshotTimeoutMs: 1000,
  })
  return {
    store, calls, exports, storage, posters, makePoster, stillJob,
    setSelectionSupported: value => { selectionSupported = value },
    setHandler: value => { handler = value },
    switchRoot: (back = false) => { root = back ? '/projects/a' : '/projects/b'; storeIdentity = back ? identityA : identityB },
    async start() { store.start(); try { await until(() => store.getState().status === 'ok' && store.getState().previews !== null, 'initial load'); return store } catch (error) { store.stop(); throw error } },
  }
}

test('selected-poster mode defaults unchecked, rejects missing capability, and never falls back to full export', async t => {
  const f = selectedFixture({ selectionSupported: false })
  const store = await f.start(); t.after(() => store.stop())
  const tree = render(store)
  const selectedRadio = nodes(tree).find(node => node.props?.['data-poster-mode'] === 'selected')
  assert.equal(selectedRadio.props.disabled, true)
  assert.ok(nodes(tree).find(node => node.props?.['data-snapshot-selection-unavailable']))
  store.actions.setSnapshotPosterMode('selected')
  assert.equal(selectedEntry(store).posterMode, 'none')

  // Simulate capability disappearing after a selected handle was already active.
  f.setSelectionSupported(true)
  store.actions.reload(); await until(() => store.getState().snapshotPosterSelectionSupported === true)
  store.actions.setSnapshotPosterMode('selected')
  assert.deepEqual(json(selectedEntry(store).posterSelection), [], 'selected mode never auto-checks all posters')
  assert.equal(action(store, 'snapshot-prepare').props.disabled, true, 'empty selection disables prepare')
  await store.actions.prepareEditableSnapshot()
  assert.equal(snapshotCalls(f).length, 0)

  store.actions.toggleSnapshotPoster('v1', true)
  store.actions.toggleSnapshotPoster('w', true)
  f.setSelectionSupported(false)
  store.actions.reload(); await until(() => store.getState().snapshotPosterSelectionSupported === false)
  assert.equal(action(store, 'snapshot-prepare').props.disabled, true)
  await store.actions.prepareEditableSnapshot()
  assert.equal(snapshotCalls(f).length, 0, 'missing capability must make zero snapshot POSTs')
  assert.equal(selectedEntry(store).issue?.code, 'UI_HOST_API_STALE')
})

test('selected-poster eligibility filters trial previews, missing digests, unverified stills and external overwrites', async t => {
  const f = selectedFixture()
  f.posters.push(
    f.makePoster({ posterId: 'trial-preview', headline: 'Preview', sourceKind: 'preview' }),
    f.makePoster({ posterId: 'no-digest', headline: 'No Digest', includeSpecDigest: false }),
    f.makePoster({ posterId: 'missing-job', headline: 'Missing Job', jobId: 'render-gone' }),
  )
  const store = await f.start(); t.after(() => store.stop())
  store.actions.setSnapshotPosterMode('selected')
  const checkbox = id => nodes(render(store)).find(node => node.props?.['data-field'] === 'snapshot-poster' && node.props?.['data-poster-id'] === id)
  assert.equal(checkbox('trial-preview').props.disabled, true)
  assert.equal(checkbox('no-digest').props.disabled, true)
  assert.equal(checkbox('missing-job').props.disabled, true)
  assert.equal(checkbox('v1').props.disabled, false)
  store.actions.toggleSnapshotPoster('trial-preview', true)
  store.actions.toggleSnapshotPoster('no-digest', true)
  store.actions.toggleSnapshotPoster('missing-job', true)
  assert.deepEqual(json(selectedEntry(store).posterSelection), [])

  // Valid selection, then external overwrite of v1 changes its specDigest.
  store.actions.toggleSnapshotPoster('v1', true)
  store.actions.toggleSnapshotPoster('w', true)
  f.posters[1] = f.makePoster({ posterId: 'v1', headline: 'Updated V1', version: '2' })
  store.actions.reload(); await until(() => store.getState().posters.find(p => p.posterId === 'v1')?.content?.headline === 'Updated V1')
  assert.ok(nodes(render(store)).find(node => node.props?.['data-snapshot-selection-stale'] === 'v1'))
  assert.equal(action(store, 'snapshot-prepare').props.disabled, true)
  await store.actions.prepareEditableSnapshot()
  assert.equal(snapshotCalls(f).length, 0)
  // Explicit replace updates the confirmed triple.
  const replace = nodes(render(store)).find(node => node.props?.['data-action'] === 'snapshot-refresh-poster:v1')
  assert.ok(replace)
  replace.props.onClick()
  assert.equal(action(store, 'snapshot-prepare').props.disabled, false)
})

test('selected-poster A/B lifecycle preserves A across B failure, B success, refresh, unselected additions and late A replies', async t => {
  const f = selectedFixture()
  const store = await f.start(); t.after(() => store.stop())
  store.actions.setSnapshotPosterMode('selected')
  // Check in reverse order (w then v1); handle must normalize to [v1, w].
  store.actions.toggleSnapshotPoster('w', true)
  store.actions.toggleSnapshotPoster('v1', true)
  await store.actions.prepareEditableSnapshot()
  const callA = snapshotCalls(f)[0]
  assert.ok(callA.url.endsWith('/editable-snapshots/selected-posters'))
  assert.deepEqual(callA.body.posterSelection.map(i => i.posterId), ['v1', 'w'])
  assert.equal(Object.hasOwn(callA.body, 'includePosters'), false)
  assert.equal(Object.hasOwn(callA.body, 'posterDigest'), false)
  assert.equal(Object.hasOwn(callA.body, 'projectId'), false)
  const urlA = action(store, 'snapshot-download').props.href
  const exportIdA = entry(store).handle.exportId

  // Duplicate click reuses ready A without a second POST.
  await store.actions.prepareEditableSnapshot()
  assert.equal(snapshotCalls(f).length, 1)

  // Adding unselected V2 does NOT invalidate ready A!
  const v2 = f.makePoster({ posterId: 'v2', headline: 'Night Reading', version: '2' })
  f.posters.unshift(v2)
  store.actions.reload(); await until(() => store.getState().posters.some(p => p.posterId === 'v2'))
  assert.equal(action(store, 'snapshot-download').props.href, urlA)

  // Switch selection to B (v2 + w); A stays downloadable as previous package.
  store.actions.toggleSnapshotPoster('v1', false)
  store.actions.toggleSnapshotPoster('v2', true)
  assert.equal(action(store, 'snapshot-download'), undefined)
  assert.equal(action(store, 'snapshot-previous-download').props.href, urlA)

  // B fails with SNAPSHOT_SOURCE_CHANGED; A stays downloadable and retry reuses B's requestId.
  f.setHandler(({ url, method }) => method === 'POST' && url.endsWith('/selected-posters')
    ? response({ ok: false, error: { code: 'SNAPSHOT_SOURCE_CHANGED', message: 'selected poster changed' } }, 409) : null)
  await store.actions.prepareEditableSnapshot()
  const reqB = snapshotCalls(f)[1].body.requestId
  assert.equal(selectedEntry(store).issue?.code, 'SNAPSHOT_SOURCE_CHANGED')
  assert.equal(action(store, 'snapshot-previous-download').props.href, urlA)
  assert.equal(action(store, 'snapshot-download'), undefined)

  // Retry B succeeds; both B (primary) and A (previous) remain downloadable with distinct receipts!
  f.setHandler(null)
  await store.actions.prepareEditableSnapshot()
  assert.equal(snapshotCalls(f)[2].body.requestId, reqB)
  assert.deepEqual(snapshotCalls(f)[2].body.posterSelection.map(i => i.posterId), ['v2', 'w'])
  const urlB = action(store, 'snapshot-download').props.href
  assert.notEqual(urlB, urlA)
  assert.equal(action(store, 'snapshot-previous-download').props.href, urlA)
  const includedB = nodes(render(store)).find(node => node.props?.['data-snapshot-included-posters'])
  assert.equal(includedB.props['data-snapshot-included-posters'], '2')
  const prevCard = nodes(render(store)).find(node => node.props?.['data-snapshot-previous-ready'])
  assert.equal(prevCard.props['data-snapshot-previous-ready'], exportIdA)

  // Refresh restores both B and A through GET.
  store.stop()
  const resumed = selectedFixture({ storage: f.storage, posters: f.posters, handler: ({ url, method }) => {
    if (method === 'GET' && url.includes('/editable-snapshots/')) {
      const id = url.split('/editable-snapshots/')[1]
      const saved = f.exports.get(id)
      return saved ? response({ ok: true, snapshot: saved }) : null
    }
    return null
  } })
  const restored = await resumed.start(); t.after(() => restored.stop())
  await until(() => selectedEntry(restored)?.result?.state === 'ready' && selectedEntry(restored)?.previousReady?.result?.state === 'ready')
  assert.equal(action(restored, 'snapshot-download').props.href, urlB)
  assert.equal(action(restored, 'snapshot-previous-download').props.href, urlA)

  // Late A check reply cannot overwrite current B!
  const lateA = deferred()
  resumed.setHandler(({ url, method }) => method === 'GET' && url.includes(exportIdA) ? lateA.promise : null)
  const checkingPrev = restored.actions.checkPreviousSnapshot()
  await until(() => snapshotCalls(resumed).some(call => call.url.includes(exportIdA)))
  lateA.resolve(response({ ok: true, snapshot: f.exports.get(exportIdA) }))
  await checkingPrev
  assert.equal(selectedEntry(restored).result.exportId, snapshotCalls(f)[2].body && exportId(reqB))
})

test('old server 404/misroute, bad selected-poster replies and blocked storage fail closed with copyable receipts', async t => {
  // Old server returns 404 UI_ROUTE_NOT_FOUND -> UI_HOST_API_STALE, zero fallback to legacy POST.
  const stale = selectedFixture({ handler: ({ url, method }) => method === 'POST' && url.endsWith('/selected-posters')
    ? response({ ok: false, error: { code: 'UI_ROUTE_NOT_FOUND', message: 'not a route' } }, 404) : null })
  const s1 = await stale.start(); t.after(() => s1.stop())
  s1.actions.setSnapshotPosterMode('selected'); s1.actions.toggleSnapshotPoster('v1', true)
  await s1.actions.prepareEditableSnapshot()
  assert.equal(selectedEntry(s1).issue?.code, 'UI_HOST_API_STALE')
  assert.equal(snapshotCalls(stale).filter(call => call.url.endsWith('/editable-snapshots')).length, 0)

  // Misrouted 200 claiming legacy route -> UI_HOST_API_STALE.
  const misroute = selectedFixture({ handler: ({ url, method, body, makeSnapshot }) => method === 'POST' && url.endsWith('/selected-posters')
    ? response({ ok: true, route: 'project.editableSnapshots.create', snapshot: makeSnapshot(body, 'ready', url) }) : null })
  const s2 = await misroute.start(); t.after(() => s2.stop())
  s2.actions.setSnapshotPosterMode('selected'); s2.actions.toggleSnapshotPoster('v1', true)
  await s2.actions.prepareEditableSnapshot()
  assert.equal(selectedEntry(s2).issue?.code, 'UI_HOST_API_STALE')
  assert.equal(action(s2, 'snapshot-download'), undefined)

  // Mismatched replies (echoed includePosters, missing includedPosters, altered digest).
  for (const mutate of [
    value => ({ ...value, includePosters: true }),
    value => ({ ...value, posterSelectionDigest: 'bad' }),
    value => ({ ...value, includedPosters: [] }),
    value => ({ ...value, includedPosters: [{ ...value.includedPosters[0], specDigest: '0'.repeat(64) }] }),
  ]) {
    const f = selectedFixture({ handler: ({ url, method, body, makeSnapshot }) => method === 'POST' && url.endsWith('/selected-posters')
      ? response({ ok: true, route: 'project.editableSnapshots.selectedPosters', snapshot: mutate(makeSnapshot(body, 'ready', url)) }) : null })
    const s = await f.start(); t.after(() => s.stop())
    s.actions.setSnapshotPosterMode('selected'); s.actions.toggleSnapshotPoster('v1', true)
    await s.actions.prepareEditableSnapshot()
    assert.equal(selectedEntry(s).issue?.code, 'UI_SNAPSHOT_MISMATCH')
    assert.equal(action(s, 'snapshot-download'), undefined)
  }

  // Blocked storage exposes copyable receipt and warning.
  const blocked = { getItem() { throw new Error('blocked') }, setItem() { throw new Error('blocked') }, removeItem() {} }
  const fBlocked = selectedFixture({ storage: blocked })
  const s3 = await fBlocked.start(); t.after(() => s3.stop())
  s3.actions.setSnapshotPosterMode('selected'); s3.actions.toggleSnapshotPoster('v1', true)
  await s3.actions.prepareEditableSnapshot()
  const tree = render(s3)
  assert.ok(nodes(tree).find(node => node.props?.['data-snapshot-storage-unavailable']))
  const receiptBox = nodes(tree).find(node => node.props?.['data-field'] === 'snapshot-receipt-text')
  assert.ok(receiptBox && receiptBox.props.value.includes(selectedEntry(s3).handle.exportId))
})

test('poster studio separates still vs preview sources, supports paired batch retry, save-as, and context isolation', async t => {
  let failPortrait = true
  const f = selectedFixture({ handler: ({ url, method, body }) => {
    if (method === 'POST' && url.endsWith('/posters') && body.sizePreset === 'poster-3x4' && failPortrait) {
      return response({ ok: false, error: { code: 'POSTER_COMPOSE_FAILED', message: 'transient font error' } }, 500)
    }
    return null
  } })
  const store = await f.start(); t.after(() => store.stop())
  const sources = core.poster.sourcesFor(store.getState(), 'r0002')
  assert.equal(sources[0].kind, 'still')
  assert.equal(sources[0].renderJobId, 'render-0002')
  assert.equal(sources[0].frame, 1)
  assert.match(sources[0].label, /render-0002.*r0002.*hero.*f1.*2560×1440/)
  assert.equal(sources[1].kind, 'preview')
  assert.match(sources[1].label, /Trial only|仅试排/)

  // Shared copy batch: 16:9 succeeds while 3:4 fails; retry retries only 3:4 with renderJobId & frame.
  store.actions.setPosterField('sourceKey', sources[0].key)
  store.actions.setPosterField('headline', 'Shared Warm Glow')
  await store.actions.composePosterBatch()
  const posterCalls = f.calls.filter(call => call.url.endsWith('/posters') && call.method === 'POST')
  assert.equal(posterCalls.length, 2)
  assert.equal(posterCalls[0].body.renderJobId, 'render-0002')
  assert.equal(posterCalls[0].body.frame, 1)
  assert.equal(posterCalls[0].body.sourcePath, undefined)
  store.actions.setView('jobs')
  let jobsTree = core.renderView({ state: store.getState(), actions: store.actions })
  assert.equal(nodes(jobsTree).find(n => n.props?.['data-poster-batch-item'] === 'poster-16x9').props['data-status'], 'succeeded')
  assert.equal(nodes(jobsTree).find(n => n.props?.['data-poster-batch-item'] === 'poster-3x4').props['data-status'], 'failed')
  failPortrait = false
  await store.actions.retryPosterBatchItem('poster-3x4')
  assert.equal(f.calls.filter(call => call.url.endsWith('/posters') && call.method === 'POST').length, 3)
  jobsTree = core.renderView({ state: store.getState(), actions: store.actions })
  assert.equal(nodes(jobsTree).find(n => n.props?.['data-poster-batch-item'] === 'poster-3x4').props['data-status'], 'succeeded')

  // Save-as clears posterId while keeping original copy and source.
  const v1 = store.getState().posters.find(p => p.posterId === 'v1')
  store.actions.saveAsPosterCopy(v1)
  assert.equal(core.poster.draftFor(store.getState()).posterId, '')
  assert.equal(core.poster.draftFor(store.getState()).headline, v1.content.headline)
  assert.equal(core.poster.draftFor(store.getState()).sourceKey, sources[0].key)

  // Overwrite warning when typing an existing posterId on same revision.
  store.actions.setPosterField('posterId', 'v1')
  jobsTree = core.renderView({ state: store.getState(), actions: store.actions })
  assert.ok(nodes(jobsTree).find(n => n.props?.['data-poster-overwrite-warning'] === 'v1'))

  // Project and revision switches isolate both poster drafts and snapshot poster selections.
  store.actions.setSnapshotPosterMode('selected')
  store.actions.toggleSnapshotPoster('v1', true)
  store.actions.setSnapshotRevision('r0001')
  assert.equal(selectedEntry(store).posterMode, 'none')
  assert.deepEqual(json(selectedEntry(store).posterSelection), [])
  store.actions.setSnapshotRevision('r0002')
  store.actions.setSnapshotPosterMode('selected')
  store.actions.toggleSnapshotPoster('v1', true)
  store.actions.selectProject('other-project')
  await until(() => store.getState().activeProjectId === 'other-project')
  assert.equal(selectedEntry(store).posterMode, 'none')
  assert.deepEqual(json(selectedEntry(store).posterSelection), [])
  assert.equal(core.poster.draftFor(store.getState()).posterId, '')
  f.switchRoot(); store.actions.reload()
  await until(() => store.getState().storeIdentity === identityB)
  assert.equal(selectedEntry(store).posterMode, 'none')
})

test('selected-poster caps selection at 16 and ignores late composePoster replies after root switch', async t => {
  const f = selectedFixture({ posters: [] })
  for (let i = 1; i <= 17; i += 1) {
    f.posters.push(f.makePoster({ posterId: `p${String(i).padStart(2, '0')}`, headline: `Poster ${i}`, version: `${i}` }))
  }
  const store = await f.start(); t.after(() => store.stop())
  store.actions.setSnapshotPosterMode('selected')
  for (let i = 1; i <= 17; i += 1) {
    store.actions.toggleSnapshotPoster(`p${String(i).padStart(2, '0')}`, true)
  }
  assert.equal(selectedEntry(store).posterSelection.length, 16)
  const seventeenth = nodes(render(store)).find(n => n.props?.['data-field'] === 'snapshot-poster' && n.props?.['data-poster-id'] === 'p17')
  assert.equal(seventeenth.props.disabled, true)

  // Late composePoster reply from store A must not land in store A after leaving and returning.
  const pendingCompose = deferred()
  f.setHandler(({ url, method }) => method === 'POST' && url.endsWith('/posters') ? pendingCompose.promise : null)
  store.actions.setPosterField('headline', 'Late Poster')
  const composing = store.actions.composePoster()
  await until(() => f.calls.some(call => call.method === 'POST' && call.url.endsWith('/posters')))
  f.switchRoot(); store.actions.reload()
  await until(() => store.getState().storeIdentity === identityB)
  f.switchRoot(true); store.actions.reload()
  await until(() => store.getState().storeIdentity === identityA)
  const beforeCount = store.getState().posters.length
  pendingCompose.resolve(response({
    ok: true, route: 'project.posters.compose', projectId: 'lamp-ui', revision: 'r0002',
    poster: f.makePoster({ posterId: 'late-ghost', headline: 'Late Ghost', version: 'late' }),
  }))
  await composing
  assert.equal(store.getState().posters.length, beforeCount)
  assert.equal(store.getState().posters.some(p => p.posterId === 'late-ghost'), false)
})
