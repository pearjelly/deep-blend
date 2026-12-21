import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { mkdir, mkdtemp, open, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import yauzl from 'yauzl'
import { ownerHttpContext } from '../lib/http-owner.mjs'
import { PROJECT_RECORD_VERSION, sceneSpecDigest, specHash, sha256 } from '@deepblend/dsh-blender-contracts'
import BlenderUi, { assertSnapshotHttpRequest } from '@deepblend/dsh-blender-ui'
import { ProjectStore } from '../../../packages/deepblend/host/lib/project-store.js'
import { EditableSnapshots } from '../../../packages/deepblend/host/lib/editable-snapshots.js'
import { buildEditableSnapshotPlan } from '../../../packages/deepblend/host/lib/editable-snapshot-plan.js'
import { createEditableSnapshotArchive, openSnapshotFile, SnapshotArchiveError } from '../../../packages/deepblend/host/lib/editable-snapshot-archive.js'

const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const bytesFor = value => Buffer.from(`${JSON.stringify(value, null, 2)}\n`)
const product = JSON.parse(await readFile(new URL('../../fixtures/product-turntable/scene-spec.json', import.meta.url)))
const code = expected => error => error.code === expected
async function put(root, path, bytes) {
  await mkdir(dirname(join(root, path)), { recursive: true })
  await writeFile(join(root, path), typeof bytes === 'object' && !Buffer.isBuffer(bytes) ? bytesFor(bytes) : bytes)
}
async function fixture(t, options = {}) {
  const workspace = await mkdtemp(join(tmpdir(), 'deepblend-editable-service-'))
  const projectsRoot = join(workspace, 'projects'), root = join(projectsRoot, 'demo')
  const store = new ProjectStore({ workspaceRoot: workspace, projectsRoot })
  const spec = structuredClone(product)
  spec.project.id = 'demo'; spec.assets = []
  const native = Buffer.alloc(options.nativeBytes ?? 1024 * 1024, 7)
  const writeRevision = async (revision = 'r0001') => {
    const specBytes = bytesFor(spec)
    await put(root, `revisions/${revision}/scene-spec.json`, specBytes)
    const manifest = { projectId: 'demo', revision, baseRevision: 'r0000', digest: sceneSpecDigest(spec), specHashAfter: specHash(spec),
      checkpoint: `revisions/${revision}/scene.blend`, checkpointBinding: { sourceDigest: sceneSpecDigest(spec), specHash: specHash(spec), bytes: native.length, sha256: hash(native) }, reviews: [] }
    await put(root, `revisions/${revision}/revision-manifest.json`, manifest)
    await put(root, `revisions/${revision}/validation.json`, { semantic: { ok: true }, technical: { ok: true } })
    await put(root, `revisions/${revision}/scene.blend`, native)
    return { manifest, specBytes }
  }
  await put(root, 'project.json', { schemaVersion: PROJECT_RECORD_VERSION, projectId: 'demo', currentRevision: 'r0001', revisionCount: 1, title: 'Snapshot fixture' })
  await writeRevision()
  const service = new EditableSnapshots(store, options.serviceOptions)
  t.after(async () => { await service.dispose(); await rm(workspace, { recursive: true, force: true }) })
  return { workspace, root, store, service, spec, native, writeRevision }
}
async function settle(service, result) {
  for (let count = 0; count < 2000; count++) {
    const status = await service.get({ projectId: result.projectId, exportId: result.exportId })
    if (status.state !== 'preparing') return status
    await new Promise(resolve => setTimeout(resolve, 5))
  }
  assert.fail('snapshot did not settle')
}
async function rejectsPreparation(service, request, expected) {
  const status = await settle(service, await service.create(request))
  assert.equal(status.state, 'failed', JSON.stringify(status))
  assert.equal(status.error?.code, expected, JSON.stringify(status))
}
async function unpack(path) {
  const zip = await yauzl.openPromise(path, { lazyEntries: true }), files = new Map()
  try {
    for await (const entry of zip.eachEntry()) {
      const chunks = []
      for await (const chunk of await zip.openReadStreamPromise(entry)) chunks.push(chunk)
      files.set(entry.fileName, Buffer.concat(chunks))
    }
  } finally { zip.close() }
  return files
}

test('freezes one explicit revision, original metadata and native bytes; retry/download do not retarget current', async t => {
  const f = await fixture(t)
  await put(f.root, 'chat-history.json', { secret: 'never included' })
  await put(f.root, 'revisions/r0001/request.json', { prompt: 'not included' })
  const result = await f.service.create({ projectId: 'demo', requestId: 'fixed-one', revision: 'r0001', expectedStoreIdentity: f.service.storeIdentity })
  const status = await settle(f.service, result)
  assert.equal(status.state, 'ready', JSON.stringify(status))
  assert.equal(status.revision, 'r0001')
  assert.match(status.downloadUrl, new RegExp(`storeIdentity=${f.service.storeIdentity}$`))
  const files = await unpack(join(f.root, 'exports', status.exportId, 'snapshot.zip'))
  assert.deepEqual(files.get('revisions/r0001/scene.blend'), f.native)
  assert.deepEqual(files.get('revisions/r0001/scene-spec.json'), bytesFor(f.spec))
  assert.equal(files.has('chat-history.json'), false); assert.equal(files.has('revisions/r0001/request.json'), false)
  assert.match(files.get('README.md').toString(), /not a complete project history/)
  const manifest = JSON.parse(files.get('snapshot-manifest.json'))
  assert.equal(manifest.guarantees.fullSelfContainmentVerified, false)
  assert.equal(manifest.guarantees.nativePackedImagesInspected, false)
  const before = await readFile(join(f.root, 'exports', status.exportId, 'snapshot.zip'))
  await f.writeRevision('r0002')
  await put(f.root, 'project.json', { ...f.store.readRecord('demo'), currentRevision: 'r0002', revisionCount: 2 })
  const resumed = new EditableSnapshots(f.store)
  assert.equal((await resumed.create({ projectId: 'demo', requestId: 'fixed-one', revision: 'r0001' })).state, 'ready')
  await assert.rejects(resumed.create({ projectId: 'demo', requestId: 'fixed-one', revision: 'r0002' }), code('SNAPSHOT_REQUEST_CONFLICT'))
  await assert.rejects(resumed.create({ projectId: 'demo', requestId: 'other', revision: 'r0001', expectedStoreIdentity: '0'.repeat(64) }), code('SNAPSHOT_STORE_CHANGED'))
  const download = await resumed.open({ projectId: 'demo', exportId: status.exportId, expectedStoreIdentity: status.storeIdentity })
  const received = []; for await (const chunk of download.stream) received.push(chunk)
  await download.close()
  assert.deepEqual(Buffer.concat(received), before)
  assert.equal((await resumed.cancel({ projectId: 'demo', exportId: status.exportId })).state, 'ready')
  await resumed.dispose()
})

test('bundles the explicitly selected saved preview without a render job and pins it on retry', async t => {
  const f = await fixture(t)
  const png = await readFile(new URL('../fixtures/glazed-cup-v1/preview.png', import.meta.url))
  const preview = { path: 'revisions/r0001/previews/camera-main.png', sha256: hash(png) }
  const artifact = { ...preview, kind: 'preview', mime: 'image/png', bytes: png.length,
    frame: f.spec.project.frameStart, cameraId: f.spec.cameras[0].id, width: png.readUInt32BE(16), height: png.readUInt32BE(20) }
  const { manifest } = await f.writeRevision('r0001')
  // An older manifest without explicit source fields still owns its own preview.
  await put(f.root, 'revisions/r0001/revision-manifest.json', { ...manifest, previews: [artifact] })
  await put(f.root, preview.path, png)
  await f.writeRevision('r0002')
  await put(f.root, 'project.json', { ...f.store.readRecord('demo'), currentRevision: 'r0002', revisionCount: 2 })

  const request = { projectId: 'demo', requestId: 'saved-preview', revision: 'r0001', preview }
  const status = await settle(f.service, await f.service.create(request))
  assert.equal(status.state, 'ready', JSON.stringify(status))
  assert.deepEqual(status.preview, preview)
  const files = await unpack(join(f.root, 'exports', status.exportId, 'snapshot.zip'))
  assert.deepEqual(files.get(preview.path), png)
  assert.deepEqual(files.get('revisions/r0001/scene.blend'), f.native)
  const copy = JSON.parse(files.get('snapshot-manifest.json'))
  assert.deepEqual(copy.selectedPreview, { ...preview, bytes: png.length, sourceRevision: 'r0001', cameraId: artifact.cameraId,
    frame: artifact.frame, width: artifact.width, height: artifact.height })
  assert.deepEqual(copy.selectedImages, [])
  assert.equal(files.has('delivery-summary.json'), false)
  assert.ok(files.get('README.md').toString().includes(preview.path))
  assert.equal(JSON.parse(files.get('file-manifest.json')).files.find(file => file.path === preview.path).sha256, preview.sha256)
  assert.equal(f.store.readRecord('demo').currentRevision, 'r0002')
  assert.equal((await readdir(f.root)).includes('renders'), false)
  await assert.rejects(f.service.create({ ...request, preview: { ...preview, sha256: '0'.repeat(64) } }), code('SNAPSHOT_REQUEST_CONFLICT'))

  await rejectsPreparation(f.service, { ...request, requestId: 'stale-preview', preview: { ...preview, sha256: '0'.repeat(64) } }, 'SNAPSHOT_PREVIEW_CONFLICT')
  await assert.rejects(f.service.create({ ...request, requestId: 'wrong-preview-revision', revision: 'r0002' }), code('SNAPSHOT_REQUEST_INVALID'))
  await assert.rejects(f.service.create({ ...request, requestId: 'unsafe-preview-path', preview: { ...preview, path: 'revisions/r0001/previews/../camera-main.png' } }), code('SNAPSHOT_REQUEST_INVALID'))
  await put(f.root, 'revisions/r0001/revision-manifest.json', { ...manifest, previews: [{ ...artifact, sourceRevision: 'r0002' }] })
  await rejectsPreparation(f.service, { ...request, requestId: 'foreign-preview-source' }, 'SNAPSHOT_PREVIEW_CONFLICT')
  await put(f.root, 'revisions/r0001/revision-manifest.json', { ...manifest, previews: [artifact] })
  const changed = Buffer.from(png); changed[changed.length - 1] ^= 1
  await put(f.root, preview.path, changed)
  await rejectsPreparation(f.service, { ...request, requestId: 'substituted-preview-bytes' }, 'SNAPSHOT_SOURCE_CHANGED')
  const restarted = new EditableSnapshots(f.store)
  t.after(() => restarted.dispose())
  assert.equal((await restarted.create(request)).archive.sha256, status.archive.sha256)
  assert.deepEqual((await restarted.get(status)).preview, preview)
})

test('agent snapshots select the latest matching saved PNG and bind retries to the same revision', async t => {
  const f = await fixture(t)
  const png = await readFile(new URL('../fixtures/glazed-cup-v1/preview.png', import.meta.url))
  const [firstCamera, lastCamera] = f.spec.cameras
  assert(firstCamera && lastCamera)
  const paths = [firstCamera, lastCamera].map(camera => `revisions/r0001/previews/${camera.id}.png`)
  const previews = paths.map((path, index) => ({
    path, kind: 'preview', mime: 'image/png', sha256: hash(png), bytes: png.length,
    frame: f.spec.project.frameStart, cameraId: [firstCamera, lastCamera][index].id,
    width: png.readUInt32BE(16), height: png.readUInt32BE(20),
  }))
  const { manifest } = await f.writeRevision('r0001')
  for (const path of paths) await put(f.root, path, png)
  await put(f.root, 'revisions/r0001/revision-manifest.json', { ...manifest, previews })

  const latest = await settle(f.service, await f.service.createForAgent({ projectId: 'demo', includePreview: true }))
  assert.equal(latest.state, 'ready')
  assert.deepEqual(latest.preview, { path: paths[1], sha256: hash(png) })
  assert.equal(latest.revision, 'r0001')
  await f.writeRevision('r0002')
  await put(f.root, 'project.json', { ...f.store.readRecord('demo'), currentRevision: 'r0002', revisionCount: 2 })
  await assert.rejects(f.service.createForAgent({ projectId: 'demo', includePreview: true }), code('SNAPSHOT_PREVIEW_CONFLICT'))
  const options = { projectId: 'demo', revision: 'r0001', cameraId: firstCamera.id }
  const requested = await settle(f.service, await f.service.createForAgent(options))
  assert.equal(requested.state, 'ready')
  assert.deepEqual(requested.preview, { path: paths[0], sha256: hash(png) })
  assert.equal((await f.service.createForAgent(options)).exportId, requested.exportId)
  const zip = await unpack(join(f.root, 'exports', requested.exportId, 'snapshot.zip'))
  assert.deepEqual(zip.get(paths[0]), png)
  assert.equal(zip.has(paths[1]), false)
  assert.deepEqual(zip.get('revisions/r0001/scene.blend'), f.native)
  assert.equal(f.store.currentRevision('demo'), 'r0002')
})

test('uses the selected asset versions, excludes only absent observation files and retains shared texture aliases', async t => {
  const f = await fixture(t), texture = Buffer.from('texture-original'), old = Buffer.from('old-unused-declaration')
  f.spec.assets = [
    { id: 'observation', type: 'png', path: 'assets/observation.png', sha256: hash('observation') },
    { id: 'shared-reference', type: 'png', path: 'assets/texture.png', sha256: hash(texture) },
    { id: 'texture', type: 'png', path: 'assets/texture.png', sha256: hash(texture), license: { source: 'declared' } },
    { id: 'old', type: 'png', path: 'assets/old.png', sha256: hash(old) },
  ]
  f.spec.project.referenceImages = [{ assetId: 'observation' }, { assetId: 'shared-reference' }]
  f.spec.materials[0].images = { baseColor: { assetId: 'texture' } }
  await put(f.root, 'assets/texture.png', texture); await put(f.root, 'assets/old.png', old)
  await put(f.root, 'assets/manifest.json', { schemaVersion: 'deepblend.assets/v1', versions: [
    { assetId: 'texture', path: 'assets/texture.png', sha256: hash(texture), bytes: texture.length, license: 'old-license', source: { kind: 'local', path: '/private/source.png' } },
  ], assets: [{ assetId: 'texture', path: 'assets/new.png', sha256: hash('new'), license: 'new-license' }] })
  await f.writeRevision()
  const ready = await settle(f.service, await f.service.create({ projectId: 'demo', requestId: 'assets', revision: 'r0001' }))
  assert.equal(ready.state, 'ready', JSON.stringify(ready))
  const files = await unpack(join(f.root, 'exports', ready.exportId, 'snapshot.zip'))
  assert.equal(files.has('assets/observation.png'), false)
  assert.deepEqual(files.get('assets/texture.png'), texture)
  assert.deepEqual(files.get('assets/old.png'), old)
  assert.equal(files.has('assets/manifest.json'), false)
  const manifest = JSON.parse(files.get('snapshot-manifest.json'))
  assert.deepEqual(manifest.excludedObservationAssets.map(a => a.assetId), ['observation'])
  assert.deepEqual(manifest.sharedObservationAssets.map(a => a.assetId), ['shared-reference'])
  const licenses = files.get('licenses.json').toString()
  assert.match(licenses, /old-license/); assert.doesNotMatch(licenses, /new-license|\/private\/source/)
})

test('includes locked glTF dependencies and rejects unlocked dependencies or changed lock members', async t => {
  const f = await fixture(t), image = Buffer.from('locked-image'), model = bytesFor({ asset: { version: '2.0' }, images: [{ uri: 'texture.png' }] })
  const lockBytes = bytesFor({ schemaVersion: 'deepblend.asset-bundle/v1', format: 'gltf', entrypoint: 'model.gltf',
    files: [{ path: 'model.gltf', bytes: model.length, sha256: hash(model) }, { path: 'texture.png', bytes: image.length, sha256: hash(image) }], totalBytes: model.length + image.length })
  const prefix = `assets/bundles/${hash(lockBytes)}`
  for (const [name, bytes] of [['model.gltf', model], ['texture.png', image], ['.deepblend-lock.json', lockBytes]]) await put(f.root, `${prefix}/${name}`, bytes)
  f.spec.assets = [{ id: 'model', type: 'gltf', path: `${prefix}/model.gltf`, sha256: hash(model) }]
  await f.writeRevision()
  const ready = await settle(f.service, await f.service.create({ projectId: 'demo', requestId: 'bundle', revision: 'r0001' }))
  assert.equal(ready.state, 'ready', JSON.stringify(ready))
  const files = await unpack(join(f.root, 'exports', ready.exportId, 'snapshot.zip'))
  assert.deepEqual(files.get(`${prefix}/texture.png`), image)
  await put(f.root, `${prefix}/texture.png`, 'changed')
  await rejectsPreparation(f.service, { projectId: 'demo', requestId: 'bundle-changed', revision: 'r0001' }, 'ASSET_HASH_MISMATCH')
  f.spec.assets[0].path = 'assets/model.gltf'
  await put(f.root, 'assets/model.gltf', model); await f.writeRevision()
  await rejectsPreparation(f.service, { projectId: 'demo', requestId: 'unlocked', revision: 'r0001' }, 'ASSET_REQUEST_INVALID')
})

test('native producer fallback requires the exact successful revision job; unknown or conflicting binding is refused', async t => {
  const f = await fixture(t), path = 'revisions/r0001/revision-manifest.json'
  const { manifest } = await f.writeRevision()
  delete manifest.checkpointBinding; manifest.jobId = 'compile-one'
  await put(f.root, path, manifest)
  const job = { jobId: 'compile-one', projectId: 'demo', revision: 'r0001', status: 'succeeded', action: 'compile_scene',
    artifacts: [{ kind: 'blend', path: 'revisions/r0001/scene.blend', bytes: f.native.length, sha256: hash(f.native) }] }
  await put(f.root, 'jobs/compile-one.json', job)
  assert.equal((await settle(f.service, await f.service.create({ projectId: 'demo', requestId: 'producer', revision: 'r0001' }))).state, 'ready')
  await put(f.root, 'jobs/compile-one.json', { ...job, revision: 'r0002' })
  await rejectsPreparation(f.service, { projectId: 'demo', requestId: 'bad-producer', revision: 'r0001' }, 'SNAPSHOT_NATIVE_CONFLICT')
  await f.writeRevision()
  const current = JSON.parse(await readFile(join(f.root, path))); current.checkpointBinding.specHash = hash('different')
  await put(f.root, path, current)
  await rejectsPreparation(f.service, { projectId: 'demo', requestId: 'bad-binding', revision: 'r0001' }, 'SNAPSHOT_NATIVE_CONFLICT')
})

test('selected video must match completed job, exact original spec/native and immutable encoded bytes', async t => {
  const f = await fixture(t), video = Buffer.from('selected-mp4'), videoPath = 'renders/render-0001/encoded/render-0001.mp4'
  const { specBytes } = await f.writeRevision()
  const delivery = { jobId: 'render-0001', projectId: 'demo', revisionId: 'r0001', source: {
    sceneSpecDigest: sceneSpecDigest(f.spec), sceneSpec: { bytes: specBytes.length, sha256: hash(specBytes) }, checkpoint: { bytes: f.native.length, sha256: hash(f.native) } },
    video: { bytes: video.length, sha256: hash(video), verified: true, path: 'output/final.mp4' } }
  const cameraId = f.spec.cameras[0].id
  const job = { jobId: 'render-0001', projectId: 'demo', revisionId: 'r0001', status: 'completed', sceneSpecDigest: sceneSpecDigest(f.spec), delivery: delivery.video,
    cameraId, frameStart: 1, frameEnd: 144, fps: 24, renderConfig: { resolution: [1920, 1080], samples: 128 } }
  await put(f.root, videoPath, video); await put(f.root, 'renders/render-0001/job.json', job)
  await put(f.root, 'renders/render-0001/manifest.json', delivery); await put(f.root, 'output/final.mp4', 'newer-video')
  const ready = await settle(f.service, await f.service.create({ projectId: 'demo', requestId: 'video', revision: 'r0001', videoJobId: 'render-0001' }))
  assert.equal(ready.state, 'ready', JSON.stringify(ready))
  const videoArchive = await unpack(join(f.root, 'exports', ready.exportId, 'snapshot.zip'))
  assert.deepEqual(videoArchive.get(videoPath), video)
  const readme = videoArchive.get('README.md').toString()
  assert.ok(readme.includes(`camera=db_camera__${cameraId}`)); assert.match(readme, /resolution=1920×1080; samples=128; frames=1–144; fps=24/)
  assert.match(readme, /active camera, resolution and samples can differ/); assert.match(readme, /not a guarantee that every frame has the same source/)
  await put(f.root, 'renders/render-0001/job.json', { ...job, cameraId: 'missing-camera', renderConfig: { resolution: ['bad\nvalue', 1080], samples: -1 } })
  const uncertain = await settle(f.service, await f.service.create({ projectId: 'demo', requestId: 'uncertain-video-settings', revision: 'r0001', videoJobId: 'render-0001' }))
  assert.equal(uncertain.state, 'ready', JSON.stringify(uncertain))
  const uncertainReadme = (await unpack(join(f.root, 'exports', uncertain.exportId, 'snapshot.zip'))).get('README.md').toString()
  assert.match(uncertainReadme, /camera=not recorded/); assert.doesNotMatch(uncertainReadme, /db_camera__missing-camera|bad\nvalue|samples=-1/)
  await put(f.root, 'renders/render-0001/job.json', job)
  const request = { projectId: 'demo', jobId: 'render-0001', revision: 'r0001', sha256: hash(video), expectedStoreIdentity: f.service.storeIdentity }
  const download = await f.service.openVideo(request), chunks = []
  for await (const chunk of download.stream) chunks.push(chunk)
  await download.close()
  assert.deepEqual(Buffer.concat(chunks), video, 'the fixed job video is used, not the newer mutable output/final.mp4')
  assert.match(download.filename, /^deepblend-r0001-render-0001-/)
  await assert.rejects(f.service.openVideo({ ...request, revision: 'r0002' }), code('SNAPSHOT_VIDEO_CONFLICT'))
  await assert.rejects(f.service.openVideo({ ...request, sha256: hash('other') }), code('SNAPSHOT_VIDEO_CONFLICT'))
  await assert.rejects(f.service.openVideo({ ...request, expectedStoreIdentity: '0'.repeat(64) }), code('SNAPSHOT_STORE_CHANGED'))
  await assert.rejects(f.service.openVideo({ ...request, jobId: '../other' }), code('SNAPSHOT_REQUEST_INVALID'))
  await put(f.root, videoPath, Buffer.alloc(video.length, 3))
  await assert.rejects(f.service.openVideo(request), code('SNAPSHOT_ARCHIVE_MISMATCH'))
  await put(f.root, videoPath, video)
  delivery.source.sceneSpec.sha256 = hash('another spec with same projected digest')
  await put(f.root, 'renders/render-0001/manifest.json', delivery)
  await rejectsPreparation(f.service, { projectId: 'demo', requestId: 'wrong-video', revision: 'r0001', videoJobId: 'render-0001' }, 'SNAPSHOT_VIDEO_CONFLICT')
})

test('selected images and video are pinned to the same revision, checkpoint and fixed request', async t => {
  const f = await fixture(t), specBytes = bytesFor(f.spec), specDigest = sceneSpecDigest(f.spec), video = Buffer.from('video'), videoId = 'render-0001'
  const videoInfo = { bytes: video.length, sha256: hash(video), verified: true }
  await put(f.root, `renders/${videoId}/job.json`, { jobId: videoId, projectId: 'demo', revisionId: 'r0001', status: 'completed', sceneSpecDigest: specDigest, delivery: videoInfo })
  await put(f.root, `renders/${videoId}/manifest.json`, { jobId: videoId, projectId: 'demo', revisionId: 'r0001', source: { sceneSpecDigest: specDigest,
    sceneSpec: { bytes: specBytes.length, sha256: hash(specBytes) }, checkpoint: { bytes: f.native.length, sha256: hash(f.native) } }, video: videoInfo })
  await put(f.root, `renders/${videoId}/encoded/${videoId}.mp4`, video)
  const createImage = async (jobId, text) => {
    const png = Buffer.from(text), image = { frame: 7, bytes: png.length, sha256: hash(png), width: 2560, height: 1440 }, sourceId = `source-${jobId}`
    const job = { jobId, projectId: 'demo', revisionId: 'r0001', status: 'completed', deliveryKind: 'still', cameraId: 'hero', frameStart: 7, frameEnd: 7,
      filePrefix: 'frame_', filePadding: 4, sceneSpecDigest: specDigest, renderConfig: { resolution: [2560, 1440] }, delivery: { kind: 'still', verified: true, image } }
    const manifest = { schemaVersion: 'deepblend.still-delivery/v1', jobId, projectId: 'demo', revisionId: 'r0001', source: { sceneSpecDigest: specDigest }, image,
      render: { provenance: { coverage: 'complete', frames: [{ frame: 7, sourceId, sha256: image.sha256 }], sources: [{ id: sourceId, revisionId: 'r0001', cameraId: 'hero', checkpointSha256: hash(f.native) }] } } }
    await put(f.root, `renders/${jobId}/job.json`, job); await put(f.root, `renders/${jobId}/manifest.json`, manifest)
    await put(f.root, `renders/${jobId}/frames/frame_0007.png`, png)
    return { png, manifest }
  }
  const a = await createImage('render-0002', 'image-one'), b = await createImage('render-0003', 'image-two'), c = await createImage('render-0004', 'image-three')
  const request = { projectId: 'demo', requestId: 'images-and-video', revision: 'r0001', videoJobId: videoId, imageJobIds: ['render-0004', 'render-0002', 'render-0003'] }
  const ready = await settle(f.service, await f.service.create(request)); assert.equal(ready.state, 'ready', JSON.stringify(ready))
  assert.deepEqual(ready.imageJobIds, ['render-0002', 'render-0003', 'render-0004'])
  const zip = await unpack(join(f.root, 'exports', ready.exportId, 'snapshot.zip'))
  for (const [id, expected] of [['render-0002', a.png], ['render-0003', b.png], ['render-0004', c.png]])
    assert.deepEqual(zip.get(`renders/${id}/frames/frame_0007.png`), expected)
  assert.deepEqual(zip.get(`renders/${videoId}/encoded/${videoId}.mp4`), video)
  assert.deepEqual(zip.get('revisions/r0001/scene.blend'), f.native)
  const readme = zip.get('README.md').toString()
  assert.match(readme, /camera=not recorded/)
  assert.match(readme, /frame=7; resolution=2560×1440/)
  assert.equal(JSON.parse(zip.get('snapshot-manifest.json')).selectedImages.length, 3)
  assert.equal((await f.service.create({ ...request, imageJobIds: ['render-0003', 'render-0004', 'render-0002'] })).exportId, ready.exportId)
  await assert.rejects(f.service.create({ ...request, imageJobIds: ['render-0002'] }), code('SNAPSHOT_REQUEST_CONFLICT'))
  await assert.rejects(f.service.create({ ...request, requestId: 'duplicate', imageJobIds: ['render-0002', 'render-0002'] }), code('SNAPSHOT_REQUEST_INVALID'))
  a.manifest.render.provenance.sources[0].checkpointSha256 = hash('different native file')
  await put(f.root, 'renders/render-0002/manifest.json', a.manifest)
  await rejectsPreparation(f.service, { ...request, requestId: 'wrong-native', imageJobIds: ['render-0002'] }, 'SNAPSHOT_IMAGE_CONFLICT')
  b.manifest.revisionId = 'r0002'; await put(f.root, 'renders/render-0003/manifest.json', b.manifest)
  await rejectsPreparation(f.service, { ...request, requestId: 'wrong-revision', imageJobIds: ['render-0003'] }, 'SNAPSHOT_IMAGE_CONFLICT')
  await put(f.root, 'renders/render-0004/frames/frame_0007.png', Buffer.from('changed'))
  await rejectsPreparation(f.service, { ...request, requestId: 'changed-image', imageJobIds: ['render-0004'] }, 'SNAPSHOT_SOURCE_CHANGED')
  assert.deepEqual((await unpack(join(f.root, 'exports', ready.exportId, 'snapshot.zip'))).get('renders/render-0004/frames/frame_0007.png'), c.png)
})

test('cancel closes payloads, preserves only small failure evidence and repeats the same fixed plan', async t => {
  let cancelOnce = true
  const f = await fixture(t, { serviceOptions: { archive: async options => {
    const controller = new AbortController()
    return createEditableSnapshotArchive({ ...options, signal: AbortSignal.any([options.signal, controller.signal]), onProgress(p) {
      options.onProgress(p)
      if (cancelOnce && p.phase === 'writing' && p.writtenBytes > 200000) { cancelOnce = false; controller.abort() }
    } })
  } } })
  const request = { projectId: 'demo', requestId: 'cancel-retry', revision: 'r0001' }
  const cancelled = await settle(f.service, await f.service.create(request))
  assert.equal(cancelled.state, 'cancelled', JSON.stringify(cancelled))
  assert.equal(cancelled.partialPayloadRemoved, true)
  assert.deepEqual(await readdir(join(f.root, cancelled.failureDirectory)), ['failed.json'])
  const originalManifest = await readFile(join(f.root, 'revisions/r0001/revision-manifest.json'))
  await put(f.root, 'revisions/r0001/revision-manifest.json', { changedIndexAfterPlan: true })
  const ready = await settle(f.service, await f.service.create(request))
  assert.equal(ready.state, 'ready', JSON.stringify(ready))
  assert.equal(ready.exportId, cancelled.exportId)
  const files = await unpack(join(f.root, 'exports', ready.exportId, 'snapshot.zip'))
  assert.deepEqual(files.get('revisions/r0001/revision-manifest.json'), originalManifest)
})

test('persisted status cannot override fixed request identity; sources/paths remain guarded', async t => {
  const f = await fixture(t, { serviceOptions: { archive: async () => { throw new SnapshotArchiveError('SNAPSHOT_IO', 'fixture failure') } } })
  const result = await settle(f.service, await f.service.create({ projectId: 'demo', requestId: 'status', revision: 'r0001' }))
  const path = `export-requests/${result.exportId}/status.json`
  await put(f.root, path, { ...result, projectId: 'other-project' })
  await assert.rejects(f.service.get({ projectId: 'demo', exportId: result.exportId }), code('SNAPSHOT_METADATA_INVALID'))
  await assert.rejects(f.service.create({ projectId: 'demo', requestId: 'bad', revision: 'current' }), code('SNAPSHOT_REQUEST_INVALID'))
  await assert.rejects(f.service.get({ projectId: 'demo', exportId: '../escape' }), code('SNAPSHOT_REQUEST_INVALID'))
  await rm(join(f.root, 'revisions/r0001/scene.blend'))
  await put(f.root, 'inside-native', f.native); await symlink('../../inside-native', join(f.root, 'revisions/r0001/scene.blend'))
  await rejectsPreparation(f.service, { projectId: 'demo', requestId: 'symlink', revision: 'r0001' }, 'SNAPSHOT_PATH_INVALID')
})

test('download verifies same FD, withholds final bytes on replacement, cancels prehash, and permits archive sizes beyond 16 GiB', async t => {
  const f = await fixture(t), bytes = Buffer.alloc(4 * 1024 ** 2, 3), path = 'download-fixture.zip'
  await put(f.root, path, bytes)
  const expected = { bytes: bytes.length, sha256: hash(bytes) }
  const download = await openSnapshotFile(f.root, path, expected)
  let received = 0, changed = false
  await assert.rejects(async () => {
    for await (const chunk of download.stream) {
      received += chunk.length
      if (!changed) { changed = true; const fd = await open(join(f.root, path), 'r+'); await fd.write(Buffer.from('x'), 0, 1, bytes.length - 1); await fd.close() }
    }
  }, code('SNAPSHOT_ARCHIVE_MISMATCH'))
  assert.ok(received < bytes.length)
  await download.close()
  await put(f.root, path, bytes)
  const controller = new AbortController(), opening = openSnapshotFile(f.root, path, expected, { signal: controller.signal })
  controller.abort()
  await assert.rejects(opening, code('SNAPSHOT_CANCELLED'))
  await assert.rejects(openSnapshotFile(f.root, path, { bytes: 17 * 1024 ** 3, sha256: expected.sha256 }), code('SNAPSHOT_ARCHIVE_MISMATCH'))
})

test('request-scoped owner lease blocks another process, recovers only a dead owner, and does not claim project revision lock', async t => {
  const f = await fixture(t)
  const storeUrl = new URL('../../../packages/deepblend/host/lib/project-store.js', import.meta.url).href
  const serviceUrl = new URL('../../../packages/deepblend/host/lib/editable-snapshots.js', import.meta.url).href
  const script = `import { ProjectStore } from ${JSON.stringify(storeUrl)}; import { EditableSnapshots } from ${JSON.stringify(serviceUrl)};
    const store = new ProjectStore(JSON.parse(process.env.SNAPSHOT_STORE));
    const service = new EditableSnapshots(store, {archive: async () => { await new Promise(() => {}) }});
    const result = await service.create({projectId:'demo', requestId:'cross-process', revision:'r0001'});
    process.send(result); setInterval(() => {}, 1000);`
  const child = spawn(process.execPath, ['--input-type=module', '-e', script], { stdio: ['ignore', 'pipe', 'pipe', 'ipc'], env: {
    ...process.env, SNAPSHOT_STORE: JSON.stringify({ projectsRoot: f.store.projectsRoot, workspaceRoot: f.store.workspaceRoot }) } })
  t.after(() => child.kill('SIGKILL'))
  const [result] = await once(child, 'message')
  await assert.rejects(f.service.create({ projectId: 'demo', requestId: 'cross-process', revision: 'r0001' }), code('SNAPSHOT_BUSY'))
  assert.equal((await f.service.get({ projectId: 'demo', exportId: result.exportId })).state, 'preparing')
  await assert.rejects(f.service.cancel({ projectId: 'demo', exportId: result.exportId }), code('SNAPSHOT_BUSY'))
  let revisionWriterEntered = false
  await f.store.withProjectWrite('demo', () => { revisionWriterEntered = true })
  assert.equal(revisionWriterEntered, true)
  child.kill('SIGKILL'); await once(child, 'exit')
  assert.equal((await f.service.get({ projectId: 'demo', exportId: result.exportId })).error.code, 'SNAPSHOT_INTERRUPTED')
  const ready = await settle(f.service, await f.service.create({ projectId: 'demo', requestId: 'cross-process', revision: 'r0001' }))
  assert.equal(ready.state, 'ready', JSON.stringify(ready))
})

test('unknown writer ownership fails closed and stopping one facade does not cancel another owner', async t => {
  const f = await fixture(t, { serviceOptions: { archive: async () => { throw new SnapshotArchiveError('SNAPSHOT_IO', 'fixture failure') } } })
  const result = await settle(f.service, await f.service.create({ projectId: 'demo', requestId: 'unknown-owner', revision: 'r0001' }))
  const directory = join(f.store.projectDirectory('demo'), 'export-requests', result.exportId)
  await put(f.workspace, `.revision-writers/${sha256(directory)}/owner.json`, { pid: process.pid, token: 'unknown-host', hostname: 'not-this-host' })
  assert.equal((await f.service.get({ projectId: 'demo', exportId: result.exportId })).error.code, 'SNAPSHOT_OWNER_UNVERIFIED')
  await assert.rejects(f.service.create({ projectId: 'demo', requestId: 'unknown-owner', revision: 'r0001' }), code('SNAPSHOT_BUSY'))
  let release
  const owner = new EditableSnapshots(f.store, { archive: options => new Promise((resolve, reject) => {
    release = () => reject(new SnapshotArchiveError('SNAPSHOT_CANCELLED', 'fixture complete'))
    options.signal.addEventListener('abort', release, { once: true })
  }) })
  t.after(() => owner.dispose())
  const started = await owner.create({ projectId: 'demo', requestId: 'other-owner', revision: 'r0001' })
  await f.service.dispose()
  assert.equal((await owner.get({ projectId: 'demo', exportId: started.exportId })).state, 'preparing')
  assert.equal((await owner.cancel({ projectId: 'demo', exportId: started.exportId })).state, 'cancelled')
})

test('new HTTP surface enforces local Host/Origin/JSON boundaries and streams an attachment; ranges do not open files', async t => {
  const f = await fixture(t), ready = await settle(f.service, await f.service.create({ projectId: 'demo', requestId: 'http', revision: 'r0001' }))
  const allowed = (remoteAddress, host, extra = {}) => ({ method: 'POST', socket: { remoteAddress }, headers: { host, 'content-type': 'application/json', ...extra } })
  for (const request of [allowed('127.0.0.1', 'localhost:3210'), allowed('::1', '[::1]:3210'), allowed('::ffff:127.0.0.1', '127.0.0.1:3210'),
    allowed('::ffff:7f00:1', '127.0.0.1:3210'), allowed('127.0.0.2', '127.0.0.2:3210', { origin: 'http://127.0.0.2:3210', 'sec-fetch-site': 'same-origin' })]) assert.doesNotThrow(() => assertSnapshotHttpRequest(request))
  for (const request of [allowed('10.1.2.3', '127.0.0.1:3210'), allowed('127.0.0.1', 'rebind.example:3210'),
    allowed('127.0.0.1', 'localhost:3210', { origin: 'https://localhost:3210' }), allowed('127.0.0.1', 'localhost:3210', { origin: 'http://localhost:9999' }),
    allowed('127.0.0.1', 'localhost:3210', { 'sec-fetch-site': 'cross-site' }), allowed('127.0.0.1', 'localhost:3210', { 'content-type': 'text/plain' })])
    assert.throws(() => assertSnapshotHttpRequest(request), code('SNAPSHOT_LOCAL_ONLY'))
  let opened = 0
  const ctx = ownerHttpContext()
  ctx.provide('blenderStudio', {
    openEditableSnapshot: request => { opened++; return f.service.open(request) }, getEditableSnapshot: request => f.service.get(request),
    openRenderVideo: request => { opened++; return f.service.openVideo(request) },
    openRenderFrame: request => { opened++; return f.service.openFrame(request) },
    exportEditableSnapshot: request => f.service.create(request), cancelEditableSnapshot: request => f.service.cancel(request),
  })
  const ui = new BlenderUi(ctx, { serveRoute: false }), server = createServer((request, response) => ui._handle(request, response))
  server.listen(0, '127.0.0.1'); await once(server, 'listening')
  t.after(() => { server.closeAllConnections(); server.close() })
  const base = `http://127.0.0.1:${server.address().port}`, url = `${base}${ready.downloadUrl}`
  const range = await fetch(url, { headers: { range: 'bytes=0-10' } })
  assert.equal(range.status, 416); assert.equal(opened, 0)
  const cross = await fetch(`${base}/deepblend/projects/demo/editable-snapshots`, { method: 'POST', headers: { origin: 'http://evil.example', 'content-type': 'application/json' }, body: JSON.stringify({ requestId: 'cross', revision: 'r0001' }) })
  assert.equal(cross.status, 403)
  const response = await fetch(url)
  assert.equal(response.status, 200); assert.match(response.headers.get('content-disposition'), /^attachment; filename="snapshot-/)
  assert.equal(response.headers.get('content-type'), 'application/zip')
  const received = Buffer.from(await response.arrayBuffer())
  assert.equal(received.length, ready.archive.bytes); assert.equal(hash(received), ready.archive.sha256)
  const stale = await fetch(url.replace(ready.storeIdentity, '0'.repeat(64)))
  assert.equal(stale.status, 409); assert.equal((await stale.json()).error.code, 'SNAPSHOT_STORE_CHANGED')
  const video = Buffer.from('actual fixture video'), sha = hash(video)
  const job = { jobId: 'render-0001', projectId: 'demo', revisionId: 'r0001', status: 'completed', sceneSpecDigest: sceneSpecDigest(f.spec),
    delivery: { bytes: video.length, sha256: sha, verified: true } }
  await put(f.root, 'renders/render-0001/job.json', job)
  await put(f.root, 'renders/render-0001/manifest.json', { ...job, source: { sceneSpecDigest: job.sceneSpecDigest }, video: job.delivery })
  await put(f.root, 'renders/render-0001/encoded/render-0001.mp4', video)
  const videoUrl = `${base}/deepblend/projects/demo/jobs/render-0001/video?revision=r0001&sha256=${sha}&storeIdentity=${f.service.storeIdentity}`
  const videoResponse = await fetch(videoUrl)
  assert.equal(videoResponse.status, 200); assert.equal(videoResponse.headers.get('content-type'), 'video/mp4')
  assert.match(videoResponse.headers.get('content-disposition'), /^attachment; filename="deepblend-r0001-render-0001-/)
  assert.deepEqual(Buffer.from(await videoResponse.arrayBuffer()), video)
  assert.equal((await fetch(videoUrl, { headers: { origin: 'http://evil.example' } })).status, 403)
  assert.equal((await fetch(videoUrl, { headers: { range: 'bytes=0-10' } })).status, 416)
  const wrong = await fetch(videoUrl.replace('revision=r0001', 'revision=r0002'))
  assert.equal(wrong.status, 409); assert.equal((await wrong.json()).error.code, 'SNAPSHOT_VIDEO_CONFLICT')
  const png = Buffer.from('fixture frame bytes'), pngHash = hash(png), sourceId = '7b3ddad6-655a-4138-bdb4-ef7638768499'
  Object.assign(job, { frameStart: 7, frameEnd: 7, filePrefix: 'frame_', filePadding: 4 })
  const binding = { sourceId, sha256: pngHash, stat: { bytes: png.length } }
  const sources = { schemaVersion: 'deepblend.frame-sources/v1', projectId: 'demo', jobId: job.jobId, revisionId: job.revisionId,
    sources: { [sourceId]: { id: sourceId, revisionId: 'r0001' } }, frames: { 7: binding } }
  const manifest = { ...job, source: { sceneSpecDigest: job.sceneSpecDigest }, video: job.delivery,
    render: { provenance: { frames: [{ frame: 7, sourceId, sha256: pngHash }] } } }
  await put(f.root, 'renders/render-0001/job.json', job); await put(f.root, 'renders/render-0001/manifest.json', manifest)
  await put(f.root, 'renders/render-0001/frame-sources.json', sources); await put(f.root, 'renders/render-0001/frames/frame_0007.png', png)
  const frameUrl = `${base}/deepblend/projects/demo/jobs/render-0001/frames/7?revision=r0001&sha256=${pngHash}&storeIdentity=${f.service.storeIdentity}`
  const frame = await fetch(frameUrl)
  assert.equal(frame.status, 200); assert.equal(frame.headers.get('content-type'), 'image/png')
  assert.match(frame.headers.get('content-disposition'), /^attachment; filename="deepblend-r0001-render-0001-frame-7-/)
  assert.deepEqual(Buffer.from(await frame.arrayBuffer()), png)
  assert.equal((await fetch(frameUrl, { headers: { origin: 'http://evil.example' } })).status, 403)
  assert.equal((await fetch(frameUrl, { headers: { range: 'bytes=0-10' } })).status, 416)
  assert.equal((await fetch(frameUrl.replace('revision=r0001', 'revision=r0002'))).status, 409)
  assert.equal((await fetch(frameUrl.replace('/frames/7?', '/frames/8?'))).status, 409)
  assert.equal((await fetch(frameUrl.replace(f.service.storeIdentity, '0'.repeat(64)))).status, 409)
  await put(f.root, 'renders/render-0001/frames/frame_0007.png', Buffer.alloc(png.length, 3))
  assert.notEqual((await fetch(frameUrl)).status, 200, 'changed bytes are refused before streaming')
  await put(f.root, 'renders/render-0001/frames/frame_0007.png', png)
  sources.frames[7].sourceId = 'other'; await put(f.root, 'renders/render-0001/frame-sources.json', sources)
  assert.equal((await fetch(frameUrl)).status, 409, 'changed source binding is refused')
  sources.frames[7].sourceId = sourceId; await put(f.root, 'renders/render-0001/frame-sources.json', sources)
  const image = { frame: 7, bytes: png.length, sha256: pngHash, width: 2560, height: 1440 }
  job.deliveryKind = 'still'; job.renderConfig = { resolution: [2560, 1440] }; job.delivery = { kind: 'still', verified: true, image }
  manifest.schemaVersion = 'deepblend.still-delivery/v1'; manifest.image = image
  await put(f.root, 'renders/render-0001/job.json', job); await put(f.root, 'renders/render-0001/manifest.json', manifest)
  assert.deepEqual(Buffer.from(await (await fetch(frameUrl)).arrayBuffer()), png, 'image-only delivery downloads without a video')
  manifest.image.sha256 = '0'.repeat(64); await put(f.root, 'renders/render-0001/manifest.json', manifest)
  assert.equal((await fetch(frameUrl)).status, 409, 'image receipt must match the downloaded PNG')
})

test('returns a durable planning handle before asset work; duplicate controls, cancel and dispose cover planning', async t => {
  let entered, calls = 0, block = true
  const began = new Promise(resolve => { entered = resolve })
  const f = await fixture(t, { serviceOptions: { planner: async options => {
    calls++
    if (!block) return buildEditableSnapshotPlan(options)
    await put(options.store.projectDirectory('demo'), `${options.temporaryDirectory}/0.json`, { partial: true })
    entered()
    await new Promise((resolve, reject) => {
      const abort = () => reject(new SnapshotArchiveError('SNAPSHOT_CANCELLED', 'planning cancelled'))
      options.signal.addEventListener('abort', abort, { once: true }); if (options.signal.aborted) abort()
    })
  } } })
  const request = { projectId: 'demo', requestId: 'planning-control', revision: 'r0001' }
  const first = await f.service.create(request)
  assert.equal(first.state, 'preparing'); assert.equal(first.phase, 'planning'); assert.equal(first.planFrozen, false)
  await began
  assert.equal((await f.service.create(request)).exportId, first.exportId); assert.equal(calls, 1)
  await assert.rejects(f.service.create({ ...request, revision: 'r0002' }), code('SNAPSHOT_REQUEST_CONFLICT'))
  const cancelled = await f.service.cancel({ projectId: 'demo', exportId: first.exportId })
  assert.equal(cancelled.state, 'cancelled'); assert.equal(cancelled.planFrozen, false)
  const pendingFiles = await readdir(join(f.root, 'export-requests', first.exportId))
  assert.deepEqual(pendingFiles.sort(), ['request.json', 'status.json'])
  block = false
  const ready = await settle(f.service, await f.service.create(request))
  assert.equal(ready.state, 'ready'); assert.equal(ready.planFrozen, true); assert.equal(calls, 2)

  let disposalEntered
  const disposalStarted = new Promise(resolve => { disposalEntered = resolve })
  const stopping = new EditableSnapshots(f.store, { planner: async ({ signal }) => {
    disposalEntered()
    await new Promise((resolve, reject) => {
      const abort = () => reject(new SnapshotArchiveError('SNAPSHOT_CANCELLED', 'disposed planner'))
      signal.addEventListener('abort', abort, { once: true }); if (signal.aborted) abort()
    })
  }, archive: () => assert.fail('disposed planning must not launch an archive') })
  const started = await stopping.create({ ...request, requestId: 'dispose-planning' })
  await disposalStarted; await stopping.dispose()
  assert.equal((await stopping.get({ projectId: 'demo', exportId: started.exportId })).state, 'cancelled')
})

test('acquiring a lease rereads a plan frozen by a previous owner; repeated review metadata is copied once', async t => {
  const f = await fixture(t)
  const path = 'revisions/r0001/visual-reviews/review.json'
  await put(f.root, path, { pass: true })
  const manifestPath = 'revisions/r0001/revision-manifest.json', manifest = JSON.parse(await readFile(join(f.root, manifestPath)))
  manifest.reviews = Array.from({ length: 20 }, () => ({ path }))
  await put(f.root, manifestPath, manifest)
  const request = { projectId: 'demo', requestId: 'stale-read', revision: 'r0001' }
  const ready = await settle(f.service, await f.service.create(request))
  const planPath = join(f.root, 'export-requests', ready.exportId, 'plan.json'), original = await readFile(planPath)
  const plan = JSON.parse(original)
  assert.equal(plan.files.filter(file => file.path === path).length, 1)
  assert.equal(plan.summary.sources.filter(file => file.path === path).length, 1)
  assert.ok(plan.generated.length < 10)
  const pending = JSON.parse(await readFile(join(f.root, 'export-requests', ready.exportId, 'request.json')))
  let replanned = 0, rearchived = 0, stale = true
  const resumed = new EditableSnapshots(f.store, { planner: () => { replanned++; assert.fail('must not replan') }, archive: () => { rearchived++; assert.fail('must not rearchive') } })
  const readPlan = resumed.readPlan.bind(resumed)
  resumed.readPlan = async (...args) => {
    if (stale) { stale = false; return { root: f.store.projectDirectory('demo'), plan: pending } }
    return readPlan(...args)
  }
  assert.equal((await settle(resumed, await resumed.create(request))).state, 'ready')
  await resumed.dispose()
  assert.equal(replanned, 0); assert.equal(rearchived, 0); assert.deepEqual(await readFile(planPath), original)
})

test('dependency parsing rejects pathname replacement after payload hash and honors locked implicit OBJ materials', async t => {
  const f = await fixture(t)
  const bundleUrl = new URL('../../../packages/deepblend/host/lib/asset-bundle.js', import.meta.url).href
  const verify = (asset, target, replacement, mode = 'replace') => {
    const script = `import fs from 'node:fs'; import {syncBuiltinESMExports} from 'node:module';
      const root=process.argv[1], asset=JSON.parse(process.argv[2]), target=fs.realpathSync(process.argv[3]), replacement=process.argv[4], mode=process.argv[5];
      const opens=new Map(), open=fs.openSync, close=fs.closeSync, exists=fs.existsSync; let changed=false;
      fs.openSync=(path,...args)=>{const fd=open(path,...args);opens.set(fd,String(path));return fd};
      fs.closeSync=fd=>{const path=opens.get(fd);opens.delete(fd);close(fd);if(path===target&&!changed){changed=true;if(mode==='replace'){fs.renameSync(target,target+'.saved');fs.writeFileSync(target,Buffer.from(replacement,'base64'));}}};
      fs.existsSync=path=>mode==='implicit'&&changed&&String(path)===target?false:exists(path);
      syncBuiltinESMExports(); const {verifyAssetBundle}=await import(${JSON.stringify(bundleUrl)});
      try{verifyAssetBundle(root,asset,{verifyGraphBytes:true});console.log('UNSAFE_SUCCESS')}catch(error){console.log(error.code)}
      finally{if(changed&&mode==='replace'){fs.unlinkSync(target);fs.renameSync(target+'.saved',target)}}`
    const child = spawnSync(process.execPath, ['--input-type=module', '-e', script, f.root, JSON.stringify(asset), target, replacement.toString('base64'), mode], { encoding: 'utf8' })
    assert.equal(child.status, 0, child.stderr); return child.stdout.trim()
  }
  const gltf = bytesFor({ asset: { version: '2.0' }, images: [{ uri: 'missing.png' }] })
  const lock = bytesFor({ schemaVersion: 'deepblend.asset-bundle/v1', format: 'gltf', entrypoint: 'model.gltf', files: [{ path: 'model.gltf', bytes: gltf.length, sha256: hash(gltf) }], totalBytes: gltf.length })
  const prefix = `assets/bundles/${hash(lock)}`
  await put(f.root, `${prefix}/.deepblend-lock.json`, lock); await put(f.root, `${prefix}/model.gltf`, gltf)
  assert.equal(verify({ type: 'gltf', path: `${prefix}/model.gltf`, sha256: hash(gltf) }, join(f.root, prefix, 'model.gltf'), bytesFor({ asset: { version: '2.0' } })), 'ASSET_HASH_MISMATCH')
  const obj = Buffer.from('v 0 0 0\n'), mtl = Buffer.from('newmtl paint\nmap_Kd missing.png\n')
  const objLock = bytesFor({ schemaVersion: 'deepblend.asset-bundle/v1', format: 'obj', entrypoint: 'model.obj', files: [
    { path: 'model.obj', bytes: obj.length, sha256: hash(obj) }, { path: 'model.mtl', bytes: mtl.length, sha256: hash(mtl) }], totalBytes: obj.length + mtl.length })
  const objPrefix = `assets/bundles/${hash(objLock)}`
  for (const [name, bytes] of [['.deepblend-lock.json', objLock], ['model.obj', obj], ['model.mtl', mtl]]) await put(f.root, `${objPrefix}/${name}`, bytes)
  const asset = { type: 'obj', path: `${objPrefix}/model.obj`, sha256: hash(obj) }
  assert.equal(verify(asset, join(f.root, objPrefix, 'model.mtl'), Buffer.from('newmtl paint\n')), 'ASSET_HASH_MISMATCH')
  assert.equal(verify(asset, join(f.root, objPrefix, 'model.mtl'), Buffer.alloc(0), 'implicit'), 'ASSET_MISSING')
})

async function createSelectedPosterFixture(f, revision = 'r0001', jobId = 'render-0001', posterIds = ['v1', 'w']) {
  const { sha256Canonical } = await import('@deepblend/dsh-blender-contracts')
  const specBytes = await readFile(join(f.root, `revisions/${revision}/scene-spec.json`))
  const specDigest = sceneSpecDigest(JSON.parse(specBytes))
  const nativeBytes = await readFile(join(f.root, `revisions/${revision}/scene.blend`))
  const nativeSha256 = hash(nativeBytes)
  const frameBytes = Buffer.from('verified-still-frame-bytes')
  const sourceId = '22222222-2222-4222-8222-222222222222'
  const image = { frame: 1, bytes: frameBytes.length, sha256: hash(frameBytes), width: 640, height: 480 }
  const sourceRecord = { id: sourceId, revisionId: revision, cameraId: 'camera-main', checkpointSha256: nativeSha256,
    renderConfig: { engine: 'CYCLES', resolution: [640, 480], samples: 16 } }
  await put(f.root, `renders/${jobId}/frames/frame_0001.png`, frameBytes)
  await put(f.root, `renders/${jobId}/job.json`, {
    projectId: 'demo', jobId, revisionId: revision, sceneSpecDigest: specDigest, cameraId: 'camera-main',
    status: 'completed', filePrefix: 'frame_', filePadding: 4, frameStart: 1, frameEnd: 1,
    renderConfig: { engine: 'CYCLES', resolution: [640, 480], samples: 16 },
    deliveryKind: 'still', delivery: { kind: 'still', status: 'published', verified: true, image },
  })
  await put(f.root, `renders/${jobId}/manifest.json`, {
    schemaVersion: 'deepblend.still-delivery/v1', projectId: 'demo', jobId, revisionId: revision,
    source: { sceneSpecDigest: specDigest }, image,
    render: { cameraId: 'camera-main', provenance: { coverage: 'complete', configuration: 'uniform',
      frames: [{ frame: 1, sourceId, sha256: image.sha256 }], sources: [sourceRecord] } },
  })
  await put(f.root, `renders/${jobId}/frame-sources.json`, {
    schemaVersion: 'deepblend.frame-sources/v1', projectId: 'demo', jobId, revisionId: revision,
    sources: { [sourceId]: sourceRecord }, frames: { 1: { frame: 1, sourceId, sha256: image.sha256, stat: { bytes: frameBytes.length, mtimeMs: 1, ctimeMs: 1 } } },
  })
  const prefix = `revisions/${revision}/posters`
  const manifestPath = `${prefix}/poster-manifest.json`
  const existing = await readFile(join(f.root, manifestPath), 'utf8').then(JSON.parse).catch(() => null)
  const posters = existing?.posters ? [...existing.posters] : []
  const refs = {}
  const revManifestPath = `revisions/${revision}/revision-manifest.json`
  const revManifest = JSON.parse(await readFile(join(f.root, revManifestPath), 'utf8'))
  const revPosters = Array.isArray(revManifest.posters) ? [...revManifest.posters] : []
  const addPoster = async (posterId, headline = posterId, { sizePreset = 'poster-3x4', width = 1800, height = 2400 } = {}) => {
    const png = Buffer.from(`png-for-${posterId}-${headline}`)
    const pngPath = `${prefix}/${posterId}.png`, specPath = `${prefix}/${posterId}.json`
    const posterSpec = {
      schemaVersion: 'deepblend.poster/v1', posterId, projectId: 'demo', revision,
      template: 'product-hero', sizePreset, width, height,
      source: { kind: 'render-frame', projectId: 'demo', revision, path: `renders/${jobId}/frames/frame_0001.png`,
        sha256: image.sha256, width: 640, height: 480, cameraId: 'camera-main', frame: 1, renderJobId: jobId, sceneSpecDigest: specDigest },
      content: { headline, subheadline: null, eyebrow: null, badges: [], specs: [], footer: null },
      theme: { mode: 'dark', resolvedMode: 'dark', accentColor: '#EAB308', textColor: '#FFFFFF', backgroundColor: '#111111', scrimOpacity: 0.6 },
      layout: { align: 'left', imageFit: 'cover', safeMargin: 0.065, showSafeGuides: false },
      output: { path: pngPath, manifestPath, specPath, mime: 'image/png', sha256: hash(png), bytes: png.length, width, height, renderer: 'sharp-svg-v1' },
      createdAt: new Date().toISOString(),
    }
    await put(f.root, pngPath, png)
    await put(f.root, specPath, posterSpec)
    const nextList = [...posters.filter(item => item.posterId !== posterId), posterSpec]
    posters.splice(0, posters.length, ...nextList)
    await put(f.root, manifestPath, { schemaVersion: 'deepblend.poster-manifest/v1', projectId: 'demo', revision, updatedAt: posterSpec.createdAt, posters })
    const revEntry = { kind: 'poster', posterId, path: pngPath, specPath, mime: 'image/png', width, height, bytes: png.length, sha256: hash(png),
      template: 'product-hero', sizePreset, sourceRevision: revision, sourceDigest: specDigest, sourcePath: posterSpec.source.path, createdAt: posterSpec.createdAt }
    const nextRev = [...revPosters.filter(item => item.posterId !== posterId), revEntry]
    revPosters.splice(0, revPosters.length, ...nextRev)
    await put(f.root, revManifestPath, { ...revManifest, posters: revPosters })
    const { createdAt: _ts, ...substantive } = posterSpec
    const ref = { posterId, specDigest: sha256Canonical(substantive), sha256: hash(png) }
    refs[posterId] = ref
    return { ref, png, posterSpec }
  }
  for (const id of posterIds) await addPoster(id, id)
  return { refs, addPoster, frameBytes, image, sourceRecord, manifestPath, revManifestPath, jobId }
}

test('posterSelection strictly validates request shapes, bounds (1/16/17), exclusivity and legacy compatibility', async t => {
  const f = await fixture(t)
  const ids = Array.from({ length: 17 }, (_, i) => `p${String(i + 1).padStart(2, '0')}`)
  const p = await createSelectedPosterFixture(f, 'r0001', 'render-0001', ids)
  const one = [p.refs.p01]
  const sixteen = ids.slice(0, 16).map(id => p.refs[id])
  const seventeen = ids.map(id => p.refs[id])
  const invalidCases = [
    { posterSelection: [] },
    { posterSelection: null },
    { posterSelection: undefined },
    { posterSelection: seventeen },
    { posterSelection: [p.refs.p01, p.refs.p01] },
    { posterSelection: one, includePosters: false },
    { posterSelection: one, includePosters: true },
    { posterSelection: one, includePosters: undefined },
    { posterSelection: one, posterDigest: 'a'.repeat(64) },
    { posterSelection: one, posterDigest: undefined },
    { posterSelection: [{ ...p.refs.p01, path: 'revisions/r0001/posters/p01.png' }] },
    { posterSelection: [{ posterId: 'p01', sha256: p.refs.p01.sha256 }] },
    { posterSelection: [{ posterId: 'p01', specDigest: p.refs.p01.specDigest.toUpperCase(), sha256: p.refs.p01.sha256 }] },
    { posterSelection: [{ ...p.refs.p01, posterId: '../escape' }] },
    { posterSelection: [{ ...p.refs.p01, posterId: '.hidden' }] },
    { posterSelection: [{ ...p.refs.p01, posterId: 'CON' }] },
    { posterSelection: [{ ...p.refs.p01, posterId: 'aux.' }] },
  ]
  for (let i = 0; i < invalidCases.length; i++) {
    await assert.rejects(f.service.create({ projectId: 'demo', requestId: `bad-${i}`, revision: 'r0001', ...invalidCases[i] }), code('SNAPSHOT_REQUEST_INVALID'), JSON.stringify(invalidCases[i]))
  }
  await assert.rejects(f.service.createForAgent({ projectId: 'demo', posterSelection: one }), code('SNAPSHOT_REQUEST_INVALID'))
  await assert.rejects(f.service.createForAgent({ projectId: 'demo', revision: 'r0001', posterSelection: one, includePosters: false }), code('SNAPSHOT_REQUEST_INVALID'))
  assert.equal((await readdir(f.root)).includes('export-requests'), false, 'rejected requests must not create plans')

  // Boundary: 1 and 16 distinct posters succeed.
  const ready1 = await settle(f.service, await f.service.create({ projectId: 'demo', requestId: 'one-ok', revision: 'r0001', posterSelection: one }))
  assert.equal(ready1.state, 'ready', JSON.stringify(ready1))
  assert.equal(ready1.includedPosters.length, 1)
  const ready16 = await settle(f.service, await f.service.create({ projectId: 'demo', requestId: 'sixteen-ok', revision: 'r0001', posterSelection: sixteen }))
  assert.equal(ready16.state, 'ready', JSON.stringify(ready16))
  assert.equal(ready16.includedPosters.length, 16)

  // Tampered status/plan metadata is refused while legacy plans without selection fields remain valid.
  await put(f.root, `export-requests/${ready1.exportId}/status.json`, { ...ready1, posterSelectionDigest: '0'.repeat(64) })
  await f.service.create({ projectId: 'demo', requestId: 'legacy-no-sel', revision: 'r0001' }).then(r => settle(f.service, r))
  const planPath = join(f.root, `export-requests/${ready1.exportId}/plan.json`)
  const plan = JSON.parse(await readFile(planPath))
  await put(f.root, `export-requests/${ready1.exportId}/plan.json`, { ...plan, summary: { ...plan.summary, includedPosters: [] } })
  await assert.rejects(f.service.get({ projectId: 'demo', exportId: ready1.exportId }), code('SNAPSHOT_METADATA_INVALID'))
})

test('posterSelection handles planning races, freeze critical section, post-freeze mutation, cache freshness and cross-process contention', async t => {
  const f = await fixture(t)
  const p = await createSelectedPosterFixture(f, 'r0001', 'render-0001', ['v1', 'w'])

  // 1) Unselected addition during planning does not block posterSelection and is excluded.
  const origPlanner = f.service.planner
  let injected = false
  f.service.planner = async options => {
    const prepared = await origPlanner(options)
    if (!injected) { injected = true; await p.addPoster('extra', 'Extra') }
    return prepared
  }
  const req = { projectId: 'demo', requestId: 'race-unselected', revision: 'r0001', posterSelection: [p.refs.w, p.refs.v1] }
  const [dup1, dup2] = await Promise.all([f.service.create(req), f.service.create({ ...req, posterSelection: [p.refs.v1, p.refs.w] })])
  assert.equal(dup1.exportId, dup2.exportId)
  const ready = await settle(f.service, dup1)
  assert.equal(ready.state, 'ready', JSON.stringify(ready))
  assert.deepEqual(ready.includedPosters.map(item => item.posterId), ['v1', 'w'])
  await assert.rejects(f.service.create({ ...req, posterSelection: [p.refs.v1] }), code('SNAPSHOT_REQUEST_CONFLICT'))
  await assert.rejects(f.service.create({ ...req, requestId: 'wrong-store', expectedStoreIdentity: '0'.repeat(64) }), code('SNAPSHOT_STORE_CHANGED'))

  // 2) Overwriting a selected poster after planning and before freeze fails with planFrozen:false and cleans temp files.
  f.service.planner = async options => {
    const prepared = await origPlanner(options)
    await p.addPoster('v1', 'Overwritten')
    return prepared
  }
  const staleFreeze = await settle(f.service, await f.service.create({
    projectId: 'demo', requestId: 'freeze-overwrite', revision: 'r0001', posterSelection: [p.refs.v1, p.refs.w],
  }))
  assert.equal(staleFreeze.state, 'failed')
  assert.equal(staleFreeze.planFrozen, false)
  assert.equal(staleFreeze.error?.code, 'SNAPSHOT_SOURCE_CHANGED')
  assert.deepEqual((await readdir(join(f.root, 'export-requests', staleFreeze.exportId))).sort(), ['request.json', 'status.json'])

  // 3) Archiving does NOT hold the revision artifact lock; concurrent poster publication finishes immediately.
  f.service.planner = origPlanner
  let archiveEntered, releaseArchive
  const entered = new Promise(resolve => { archiveEntered = resolve })
  const gatedService = new EditableSnapshots(f.store, {
    archive: async options => {
      archiveEntered()
      await new Promise(resolve => { releaseArchive = resolve })
      return createEditableSnapshotArchive(options)
    },
  })
  t.after(() => gatedService.dispose())
  const latestV1 = (await p.addPoster('v1', 'Latest V1')).ref
  const archiving = await gatedService.create({
    projectId: 'demo', requestId: 'no-gallery-lock', revision: 'r0001', posterSelection: [latestV1, p.refs.w],
  })
  await entered
  let lockAcquired = false
  await f.store.withRevisionArtifacts('demo', 'r0001', () => { lockAcquired = true }, { timeoutMs: 250 })
  assert.equal(lockAcquired, true, 'archiving must not hold withRevisionArtifacts')
  releaseArchive()
  const archived = await settle(gatedService, archiving)
  assert.equal(archived.state, 'ready', JSON.stringify(archived))

  // 4) Post-freeze selected PNG mutation fails cleanly, never replans, and leaves old ready ZIPs intact.
  let freezeHook
  const freezeService = new EditableSnapshots(f.store, {
    archive: async options => {
      if (freezeHook) { const fn = freezeHook; freezeHook = null; await fn() }
      return createEditableSnapshotArchive(options)
    },
  })
  t.after(() => freezeService.dispose())
  const v2 = await p.addPoster('v2', 'V2')
  const v2PngPath = join(f.root, 'revisions/r0001/posters/v2.png')
  freezeHook = async () => { await writeFile(v2PngPath, Buffer.from('mutated-after-freeze')) }
  const postFreeze = await settle(freezeService, await freezeService.create({
    projectId: 'demo', requestId: 'post-freeze-mut', revision: 'r0001', posterSelection: [v2.ref],
  }))
  assert.equal(postFreeze.state, 'failed')
  assert.equal(postFreeze.planFrozen, true)
  assert.equal(postFreeze.error?.code, 'SNAPSHOT_SOURCE_CHANGED')
  assert.equal(postFreeze.downloadUrl, undefined)
  assert.equal(postFreeze.partialPayloadRemoved, true)

  // 5) Ready cache freshness rejects corrupted selected files in fresh processes while get/open still serve original ZIP.
  const v3 = await p.addPoster('v3', 'V3')
  const readyV3 = await settle(f.service, await f.service.create({
    projectId: 'demo', requestId: 'cache-v3', revision: 'r0001', posterSelection: [v3.ref],
  }))
  assert.equal(readyV3.state, 'ready')
  const originalZip = await readFile(join(f.root, 'exports', readyV3.exportId, 'snapshot.zip'))
  await writeFile(join(f.root, 'revisions/r0001/posters/v3.png'), Buffer.from('corrupt'))
  const fresh = new EditableSnapshots(f.store)
  t.after(() => fresh.dispose())
  await assert.rejects(fresh.create({ projectId: 'demo', requestId: 'cache-v3', revision: 'r0001', posterSelection: [v3.ref] }), code('SNAPSHOT_SOURCE_CHANGED'))
  assert.equal((await fresh.get({ projectId: 'demo', exportId: readyV3.exportId })).state, 'ready')
  const dl = await fresh.open({ projectId: 'demo', exportId: readyV3.exportId, expectedStoreIdentity: fresh.storeIdentity })
  const dlChunks = []; for await (const c of dl.stream) dlChunks.push(c); await dl.close()
  assert.deepEqual(Buffer.concat(dlChunks), originalZip)

  // Race-hit-ready branch in launch() also enforces selected-poster freshness without hiding the error.
  let raceInjected = false
  const raceService = new EditableSnapshots(f.store)
  t.after(() => raceService.dispose())
  const origReady = raceService.ready.bind(raceService)
  raceService.ready = async (...args) => {
    if (!raceInjected) { raceInjected = true; return null }
    return origReady(...args)
  }
  const racedStatus = await settle(raceService, await raceService.create({
    projectId: 'demo', requestId: 'cache-v3', revision: 'r0001', posterSelection: [v3.ref],
  }))
  // get() sees ready.json first (original package stays retrievable), while launch's status.json records the freshness rejection.
  assert.equal(racedStatus.state, 'ready')
  let racedDiskStatus
  for (let i = 0; i < 400; i++) {
    racedDiskStatus = JSON.parse(await readFile(join(f.root, 'export-requests', racedStatus.exportId, 'status.json'), 'utf8'))
    if (racedDiskStatus.state === 'failed') break
    await new Promise(resolve => setTimeout(resolve, 5))
  }
  assert.equal(racedDiskStatus.state, 'failed')
  assert.equal(racedDiskStatus.error?.code, 'SNAPSHOT_SOURCE_CHANGED')
  await assert.rejects(fresh.create({ projectId: 'demo', requestId: 'cache-v3', revision: 'r0001', posterSelection: [v3.ref] }), code('SNAPSHOT_SOURCE_CHANGED'))

  // 6) Cross-process writer lease blocks duplicate selected-poster launch with SNAPSHOT_BUSY and recovers cleanly.
  const v4 = await p.addPoster('v4', 'V4')
  const storeUrl = new URL('../../../packages/deepblend/host/lib/project-store.js', import.meta.url).href
  const serviceUrl = new URL('../../../packages/deepblend/host/lib/editable-snapshots.js', import.meta.url).href
  const script = `import { ProjectStore } from ${JSON.stringify(storeUrl)}; import { EditableSnapshots } from ${JSON.stringify(serviceUrl)};
    const store = new ProjectStore(JSON.parse(process.env.SNAPSHOT_STORE));
    const service = new EditableSnapshots(store, {archive: async () => { await new Promise(() => {}) }});
    const result = await service.create({projectId:'demo', requestId:'cross-sel', revision:'r0001', posterSelection: JSON.parse(process.env.SEL)});
    process.send(result); setInterval(() => {}, 1000);`
  const child = spawn(process.execPath, ['--input-type=module', '-e', script], { stdio: ['ignore', 'pipe', 'pipe', 'ipc'], env: {
    ...process.env, SNAPSHOT_STORE: JSON.stringify({ projectsRoot: f.store.projectsRoot, workspaceRoot: f.store.workspaceRoot }),
    SEL: JSON.stringify([v4.ref]),
  } })
  t.after(() => child.kill('SIGKILL'))
  const [childResult] = await once(child, 'message')
  await assert.rejects(f.service.create({ projectId: 'demo', requestId: 'cross-sel', revision: 'r0001', posterSelection: [v4.ref] }), code('SNAPSHOT_BUSY'))
  assert.equal((await f.service.get({ projectId: 'demo', exportId: childResult.exportId })).state, 'preparing')
  child.kill('SIGKILL'); await once(child, 'exit')
  const recovered = await settle(f.service, await f.service.create({ projectId: 'demo', requestId: 'cross-sel', revision: 'r0001', posterSelection: [v4.ref] }))
  assert.equal(recovered.state, 'ready', JSON.stringify(recovered))
  assert.equal((await f.service.cancel({ projectId: 'demo', exportId: recovered.exportId })).state, 'ready')

  // 7) Combining posterSelection with saved preview validates both independently.
  const png = await readFile(new URL('../fixtures/glazed-cup-v1/preview.png', import.meta.url))
  const preview = { path: 'revisions/r0001/previews/cam.png', sha256: hash(png) }
  await put(f.root, preview.path, png)
  const rmPath = 'revisions/r0001/revision-manifest.json'
  const rm = JSON.parse(await readFile(join(f.root, rmPath), 'utf8'))
  rm.previews = [{ ...preview, kind: 'preview', mime: 'image/png', bytes: png.length, frame: 1, cameraId: f.spec.cameras[0].id,
    width: png.readUInt32BE(16), height: png.readUInt32BE(20), sourceRevision: 'r0001', sourceDigest: sceneSpecDigest(f.spec) }]
  await put(f.root, rmPath, rm)
  const withPreview = await settle(f.service, await f.service.create({
    projectId: 'demo', requestId: 'sel-with-preview', revision: 'r0001', preview, posterSelection: [v4.ref],
  }))
  assert.equal(withPreview.state, 'ready', JSON.stringify(withPreview))
  const zip = await unpack(join(f.root, 'exports', withPreview.exportId, 'snapshot.zip'))
  assert.deepEqual(zip.get(preview.path), png)
  assert.deepEqual(zip.get('revisions/r0001/posters/v4.png'), v4.png)
})
