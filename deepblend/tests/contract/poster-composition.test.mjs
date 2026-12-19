import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import yauzl from 'yauzl'
import sharp from 'sharp'

import {
  BlenderErrorCode,
  POSTER_SIZE_PRESETS,
  POSTER_TEMPLATES,
  escapeXml,
  normalizePosterSizePreset,
  sha256,
  validatePosterComposeRequest,
  wrapPosterText,
} from '@deepblend/dsh-blender-contracts'
import BlenderStudio, { StudioConfig } from '@deepblend/dsh-blender-host'
import { composePosterImage } from '../../../packages/deepblend/host/lib/poster-composer.js'
import { loadClientBundle } from '../lib/client-bundle.mjs'
import { ownerHttpContext } from '../lib/http-owner.mjs'
import { composeToolPlane } from '../lib/tool-plane-harness.mjs'

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
const core = loadClientBundle().exports.workbench
const nodes = tree => [tree, ...(tree?.children || []).flatMap(nodes)].filter(value => value && typeof value === 'object')

async function makeTestPng(width, height, rgba) {
  return sharp({
    create: {
      width,
      height,
      channels: 4,
      background: rgba,
    },
  }).png().toBuffer()
}

async function readZipEntries(zipPath) {
  return await new Promise((resolve, reject) => {
    const entries = new Map()
    yauzl.open(zipPath, { lazyEntries: true }, (openErr, zipFile) => {
      if (openErr) return reject(openErr)
      zipFile.on('entry', entry => {
        if (entry.fileName.endsWith('/')) {
          zipFile.readEntry()
          return
        }
        zipFile.openReadStream(entry, (streamErr, stream) => {
          if (streamErr) return reject(streamErr)
          const chunks = []
          stream.on('data', chunk => chunks.push(chunk))
          stream.on('error', reject)
          stream.on('end', () => {
            entries.set(entry.fileName, Buffer.concat(chunks))
            zipFile.readEntry()
          })
        })
      })
      zipFile.once('end', () => resolve(entries))
      zipFile.once('error', reject)
      zipFile.readEntry()
    })
  })
}

async function settleSnapshot(service, initial) {
  let current = initial
  const deadline = Date.now() + 5000
  while (current.state === 'preparing' && Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 15))
    current = await service.getEditableSnapshot(current)
  }
  return current
}

test('poster contract escapes XML entities, wraps CJK/Latin text, and validates requests', () => {
  assert.equal(escapeXml('A & B <script>"\'\u0007'), 'A &amp; B &lt;script&gt;&quot;&apos;')
  assert.equal(normalizePosterSizePreset('3:4'), 'poster-3x4')
  assert.equal(normalizePosterSizePreset('9x16'), 'poster-9x16')
  assert.equal(normalizePosterSizePreset('16:9'), 'poster-16x9')
  assert.equal(normalizePosterSizePreset('1:1'), 'poster-1x1')
  assert.equal(normalizePosterSizePreset('unknown-ratio'), null)

  const wrapped = wrapPosterText('北美黑胡桃木手工格栅护盘 2026 Limited Edition Series Collection', 16, 3)
  assert.ok(wrapped.length >= 2 && wrapped.length <= 3)

  const invalid = validatePosterComposeRequest({ headline: '   ' })
  assert.equal(invalid.ok, false)

  const valid = validatePosterComposeRequest({
    aspectRatio: '9:16',
    template: 'social-vertical',
    headline: '胡桃木桌面台灯 <Series II>',
    badges: ['实木底座', '2700K 暖光'],
    specs: [{ label: 'SIZE', value: '240 × 380 mm' }],
    theme: { mode: 'dark', accentColor: '#eab308' },
  })
  assert.equal(valid.ok, true)
  assert.equal(valid.value.sizePreset, 'poster-9x16')
  assert.equal(valid.value.width, 1440)
  assert.equal(valid.value.height, 2560)
  assert.equal(valid.value.theme.accentColor, '#EAB308')
})

test('agent poster snapshots follow the whole set, reject planning races and preserve old receipts', async t => {
  const workspaceRoot = mkdtempSync(join(tmpdir(), 'poster-change-'))
  t.after(() => rmSync(workspaceRoot, { recursive: true, force: true }))
  const studio = new BlenderStudio(ownerHttpContext(), StudioConfig({
    workspaceRoot, projectsRoot: join(workspaceRoot, 'projects'), reconcileOnStart: false,
  }))
  const service = studio.editableSnapshots
  t.after(() => service.dispose())
  const sceneSpec = JSON.parse(readFileSync(new URL('../../fixtures/product-turntable/scene-spec.json', import.meta.url)))
  const { projectId, revision: { revision } } = await studio.transactions.createProject({ title: 'Archive', sceneSpec, saveCheckpoint: false })
  const base = { projectId, revision }
  const root = studio.store.projectDirectory(projectId)
  const manifest = studio.store.readRevisionManifest(projectId, revision)
  const path = 'revisions/r0001/previews/saved.png'
  const png = await makeTestPng(320, 240, 'green')
  mkdirSync(dirname(join(root, path)), { recursive: true })
  writeFileSync(join(root, path), png)
  const checkpoint = Buffer.from('fixed native content')
  writeFileSync(join(root, 'revisions/r0001/scene.blend'), checkpoint)
  manifest.checkpointBinding = { specHash: manifest.specHashAfter, sourceDigest: manifest.digest,
    sha256: sha256(checkpoint), bytes: checkpoint.length }
  manifest.previews = [{ kind: 'preview', cameraId: 'camera-main', frame: 1, path, mime: 'image/png',
    width: 320, height: 240, bytes: png.length, sha256: sha256(png) }]
  writeFileSync(join(root, 'revisions/r0001/revision-manifest.json'), JSON.stringify(manifest))
  const compose = (posterId, headline) => studio.composePoster({ ...base, posterId, headline })
  const exportCurrent = async () => settleSnapshot(studio, await service.createForAgent({ ...base, includePosters: true }))
  const read = async receipt => {
    const opened = await service.open({ ...receipt, expectedStoreIdentity: service.storeIdentity })
    const chunks = []
    try { for await (const chunk of opened.stream) chunks.push(chunk) } finally { await opened.close() }
    return sha256(Buffer.concat(chunks))
  }
  const contents = async receipt => {
    assert.equal(receipt.state, 'ready', JSON.stringify(receipt.error))
    const entries = await readZipEntries(join(root, 'exports', receipt.exportId, 'snapshot.zip'))
    return JSON.parse(entries.get('snapshot-manifest.json')).includedPosters.map(item => {
      assert.equal(sha256(entries.get(item.path)), item.sha256)
      return JSON.parse(entries.get(item.specPath)).content.headline
    }).sort()
  }
  await compose('a', 'First')
  const [original, duplicate] = await Promise.all([exportCurrent(), exportCurrent()])
  assert.equal(duplicate.exportId, original.exportId)
  assert.equal(duplicate.archive.sha256, original.archive.sha256)
  const oldHash = await read(original)
  await compose('b', 'Second')
  const added = await exportCurrent()
  assert.notEqual(added.exportId, original.exportId)
  assert.deepEqual(await contents(added), ['First', 'Second'])
  await compose('a', 'First')
  assert.equal((await exportCurrent()).exportId, added.exportId, 'same content, different timestamp and order')
  const { poster } = await compose('a', 'Changed')
  const changed = await exportCurrent()
  assert.notEqual(changed.exportId, added.exportId)
  assert.equal(changed.posterDigest, poster.posterDigest)
  assert.equal((await studio.listPosters(base)).posters[0].posterDigest, changed.posterDigest)
  assert.deepEqual(await contents(changed), ['Changed', 'Second'])
  assert.equal(await read(original), oldHash)
  assert.deepEqual(await contents(original), ['First'])
  // Old clients issued requests with no collection digest.
  const legacy = await settleSnapshot(studio, await service.create({ ...base, requestId: 'legacy', includePosters: true }))
  const legacyHash = await read(legacy)
  const specPath = join(root, 'revisions/r0001/posters/a.json')
  const spec = readFileSync(specPath)
  writeFileSync(specPath, JSON.stringify({ ...JSON.parse(spec), content: { headline: 'Forged' } }))
  await assert.rejects(exportCurrent(), { code: 'SNAPSHOT_METADATA_INVALID' })
  const visible = (await studio.listPosters(base)).posters
  assert.deepEqual(visible.map(item => item.posterId), ['b'])
  assert.notEqual(visible[0].posterDigest, changed.posterDigest)
  writeFileSync(specPath, spec)
  // Publish a new poster after the file list is assembled, before it freezes.
  const plan = service.planner
  service.planner = async input => {
    const result = await plan(input)
    await compose('d', 'During planning')
    return result
  }
  await compose('c', 'Before planning')
  const raced = await exportCurrent()
  assert.equal(raced.error?.code, 'SNAPSHOT_SOURCE_CHANGED')
  assert.equal(raced.planFrozen, false)
  service.planner = plan
  const next = await exportCurrent()
  assert.deepEqual(await contents(next), ['Before planning', 'Changed', 'During planning', 'Second'])
  assert.notEqual(next.exportId, raced.exportId)
  assert.equal(await read(legacy), legacyHash)
  const stale = await settleSnapshot(studio, await service.create({
    ...base, requestId: 'stale-view', includePosters: true, posterDigest: changed.posterDigest,
  }))
  assert.equal(stale.error?.code, 'SNAPSHOT_SOURCE_CHANGED')
  assert.equal(await read(original), oldHash)
})

test('poster paths, jobs and automatic candidates must match the saved revision and original PNG bytes', async t => {
  const workspaceRoot = mkdtempSync(join(tmpdir(), 'poster-origin-'))
  t.after(() => rmSync(workspaceRoot, { recursive: true, force: true }))
  const studio = new BlenderStudio(ownerHttpContext(), StudioConfig({
    workspaceRoot, projectsRoot: join(workspaceRoot, 'projects'), reconcileOnStart: false,
  }))
  t.after(() => studio.editableSnapshots.dispose())
  const sceneSpec = JSON.parse(readFileSync(new URL('../../fixtures/product-turntable/scene-spec.json', import.meta.url)))
  const { projectId, revision: { revision } } = await studio.transactions.createProject({ title: 'Source', sceneSpec, saveCheckpoint: false })
  const dir = studio.store.projectDirectory(projectId)
  const put = (path, value) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), Buffer.isBuffer(value) ? value : JSON.stringify(value))
  }
  const manifest = studio.store.readRevisionManifest(projectId, revision)
  const sourcePath = 'renders/render-0001/frames/frame_0001.png'
  const preview = 'revisions/r0001/previews/one.png'
  const png = await makeTestPng(320, 240, 'blue')
  const alternate = await makeTestPng(320, 240, 'red')
  const image = { frame: 1, width: 320, height: 240, bytes: png.length, sha256: sha256(png) }
  const cameraId = 'camera-main'
  const entry = { ...image, cameraId, kind: 'preview', path: preview, mime: 'image/png' }
  const save = patch => put('revisions/r0001/revision-manifest.json', { ...manifest, previews: [{ ...entry, ...patch }] })
  put(preview, png)
  save({})
  const request = args => studio.composePoster({ projectId, revision, headline: 'First', posterId: 'proof', ...args })
  const reject = args => assert.rejects(request(args), err => ['POSTER_SOURCE_MISSING', 'POSTER_REQUEST_INVALID'].includes(err.code))
  // Historical own-path previews without explicit source labels remain valid.
  assert.equal((await request({})).poster.source.sha256, image.sha256)
  for (const patch of [{ sourceRevision: 'r0002' }, { projectId: 'another' }, { sourceDigest: '0'.repeat(64) }, { sha256: null }]) {
    save(patch)
    await reject({ sourcePath: preview })
    await reject({ cameraId })
    await reject({})
  }
  save({})
  put(preview, alternate)
  await reject({ sourcePath: preview })
  await reject({ cameraId })
  await reject({})
  put(preview, png)
  put(sourcePath, png)
  const renderJobId = 'render-0001'
  const key = { projectId, jobId: renderJobId, revisionId: revision }
  const job = { ...key, sceneSpecDigest: manifest.digest, cameraId, status: 'completed', filePrefix: 'frame_', filePadding: 4,
    frameStart: 1, frameEnd: 1, renderConfig: { resolution: [320, 240] }, deliveryKind: 'still',
    delivery: { kind: 'still', verified: true, image } }
  const binding = { frame: 1, sourceId: 'source', sha256: image.sha256, stat: { bytes: image.bytes } }
  put('renders/render-0001/manifest.json', { ...key, schemaVersion: 'deepblend.still-delivery/v1',
    image, source: { sceneSpecDigest: manifest.digest }, render: { provenance: { frames: [binding] } } })
  put('renders/render-0001/frame-sources.json', { ...key, schemaVersion: 'deepblend.frame-sources/v1',
    frames: { 1: binding }, sources: { source: { id: 'source', revisionId: revision } } })
  const saveJob = patch => put('renders/render-0001/job.json', { ...job, ...patch })
  for (const patch of [{ revisionId: 'r0002' }, { projectId: 'another' }, { sceneSpecDigest: 'a'.repeat(64) },
    { status: 'running' }, { delivery: { ...job.delivery, verified: false } }]) {
    saveJob(patch)
    await reject({ sourcePath })
    await reject({ renderJobId })
  }
  saveJob({})
  await reject({ sourcePath, frame: 2 })
  await reject({ sourcePath: preview, renderJobId })
  for (const input of [{ sourcePath }, { renderJobId }, {}]) {
    const { poster } = await request(input)
    assert.equal(poster.source.renderJobId, renderJobId)
    assert.equal(poster.source.frame, 1)
    assert.equal(poster.source.cameraId, cameraId)
  }
  assert.equal((await request({ cameraId })).poster.source.kind, 'preview')
  const before = readFileSync(join(dir, 'revisions/r0001/posters/poster-manifest.json'))
  put(sourcePath, alternate)
  for (const input of [{ sourcePath }, { renderJobId }, {}]) await reject(input)
  assert.deepEqual(readFileSync(join(dir, 'revisions/r0001/posters/poster-manifest.json')), before)
})

test('sharp + SVG poster composer renders all 4 aspect presets and templates with deterministic PNG output', async () => {
  const darkSource = await makeTestPng(800, 600, { r: 24, g: 28, b: 36, alpha: 1 })
  const lightSource = await makeTestPng(640, 480, { r: 238, g: 240, b: 244, alpha: 1 })
  const transparentSource = await makeTestPng(400, 400, { r: 196, g: 132, b: 64, alpha: 0.5 })

  const pairs = [
    ['poster-3x4', 'editorial-minimal'],
    ['poster-9x16', 'social-vertical'],
    ['poster-16x9', 'architectural-split'],
    ['poster-1x1', 'product-hero'],
  ]

  for (const [sizePreset, template] of pairs) {
    const expected = POSTER_SIZE_PRESETS[sizePreset]
    const result = await composePosterImage({
      sourceBuffer: darkSource,
      request: {
        sizePreset,
        template,
        headline: '深海蓝调 · Nordic Edition & <Studio>',
        subheadline: 'Handcrafted ceramic vessel finished with tactile satin glaze.',
        eyebrow: 'DEEPBLEND 2026 & ARCHIVE',
        badges: ['3D Render', '北美胡桃木', 'Edition 01'],
        specs: [
          { label: 'DIMENSION', value: '240 mm' },
          { label: 'FINISH', value: 'Matte Satin' },
        ],
        footer: 'PEARJELLY / STUDIO ARCHIVE',
        layout: { showSafeGuides: template === 'editorial-minimal' },
      },
    })

    assert.equal(result.width, expected.width)
    assert.equal(result.height, expected.height)
    assert.ok(result.pngBuffer.subarray(0, 8).equals(PNG_SIGNATURE))
    const meta = await sharp(result.pngBuffer).metadata()
    assert.equal(meta.format, 'png')
    assert.equal(meta.width, expected.width)
    assert.equal(meta.height, expected.height)
    assert.equal(result.resolvedTheme.mode, 'auto')
    assert.equal(result.resolvedTheme.resolvedMode, template === 'architectural-split' ? 'light' : 'dark')
  }

  // Luminance-adaptive auto theme flips cleanly to light ink/surface treatment on bright renders.
  const brightPoster = await composePosterImage({
    sourceBuffer: lightSource,
    request: { sizePreset: 'poster-1x1', template: 'editorial-minimal', headline: 'Ivory Ceramic Cup' },
  })
  assert.equal(brightPoster.resolvedTheme.mode, 'auto')
  assert.equal(brightPoster.resolvedTheme.resolvedMode, 'light')

  // Transparent RGBA renders flatten onto configured backdrop cleanly without transparent black fringes.
  const alphaPoster = await composePosterImage({
    sourceBuffer: transparentSource,
    request: {
      sizePreset: 'poster-3x4',
      template: 'product-hero',
      headline: 'Translucent Study',
      theme: { mode: 'dark', backgroundColor: '#1E293B' },
      layout: { imageFit: 'contain' },
    },
  })
  const alphaMeta = await sharp(alphaPoster.pngBuffer).metadata()
  assert.equal(alphaMeta.width, 1800)
  assert.equal(alphaMeta.height, 2400)

  // Deterministic output for identical inputs.
  const first = await composePosterImage({
    sourceBuffer: darkSource,
    request: { sizePreset: 'poster-1x1', template: 'product-hero', headline: 'Determinism Check' },
  })
  const second = await composePosterImage({
    sourceBuffer: darkSource,
    request: { sizePreset: 'poster-1x1', template: 'product-hero', headline: 'Determinism Check' },
  })
  assert.equal(first.sha256, second.sha256)
})

test('Host poster persistence, readback verification, tool invocation, and editable ZIP inclusion work end-to-end', async t => {
  const workspaceRoot = mkdtempSync(join(tmpdir(), 'deepblend-poster-host-'))
  t.after(() => rmSync(workspaceRoot, { recursive: true, force: true }))

  const projectsRoot = join(workspaceRoot, 'projects')
  const ctx = ownerHttpContext()
  const studio = new BlenderStudio(ctx, StudioConfig({ workspaceRoot, projectsRoot, reconcileOnStart: false }))
  t.after(() => studio.editableSnapshots.dispose())

  const sceneSpec = JSON.parse(readFileSync(new URL('../../fixtures/product-turntable/scene-spec.json', import.meta.url), 'utf8'))
  const created = await studio.transactions.createProject({ title: 'Poster Watch Demo', sceneSpec, saveCheckpoint: false })
  const projectId = created.projectId
  const revision = created.revision.revision
  const projectDir = studio.store.projectDirectory(projectId)

  // Write a valid checkpoint + saved preview PNG onto r0001 so poster source & editable snapshot ZIP can resolve them.
  const checkpointAbs = join(projectDir, `revisions/${revision}/scene.blend`)
  const checkpointBytes = Buffer.alloc(1024, 5)
  writeFileSync(checkpointAbs, checkpointBytes)

  const previewRel = `revisions/${revision}/previews/camera-main.png`
  const previewAbs = join(projectDir, previewRel)
  mkdirSync(dirname(previewAbs), { recursive: true })
  const previewBytes = await makeTestPng(800, 600, { r: 30, g: 41, b: 59, alpha: 1 })
  writeFileSync(previewAbs, previewBytes)

  const revManifest = studio.store.readRevisionManifest(projectId, revision)
  revManifest.checkpoint = `revisions/${revision}/scene.blend`
  revManifest.checkpointBinding = {
    sourceDigest: revManifest.digest,
    specHash: revManifest.specHashAfter,
    bytes: checkpointBytes.length,
    sha256: sha256(checkpointBytes),
  }
  revManifest.previews = [{
    path: previewRel,
    kind: 'preview',
    mime: 'image/png',
    sha256: sha256(previewBytes),
    bytes: previewBytes.length,
    width: 800,
    height: 600,
    cameraId: 'camera-main',
    frame: 1,
    sourceRevision: revision,
    sourceDigest: revManifest.digest,
  }]
  writeFileSync(join(projectDir, `revisions/${revision}/revision-manifest.json`), `${JSON.stringify(revManifest, null, 2)}\n`)

  // Compose via declarative tool plane with verified attachment return.
  const savedImages = []
  const plane = await composeToolPlane({
    studio,
    services: {
      attachments: {
        async saveImage(input) {
          savedImages.push(input)
          const meta = await sharp(input.data).metadata()
          return {
            attachmentId: `sha256:${createHash('sha256').update(input.data).digest('hex')}`,
            mediaType: 'image/png',
            bytes: input.data.byteLength,
            width: meta.width,
            height: meta.height,
            name: input.name,
          }
        },
      },
    },
    label: 'poster-host-e2e',
    expectAtLeast: 21,
  })

  const toolResult = await plane.registered.get('blender_poster_compose').execute({
    projectId,
    posterId: 'launch-3x4',
    sizePreset: 'poster-3x4',
    template: 'editorial-minimal',
    headline: '机械腕表 · Heritage Chrono',
    subheadline: 'Titanium case · sapphire crystal · studio render',
    badges: ['316L / Titanium', '自动机械'],
    footer: 'DEEPBLEND STUDIO',
  }, {})

  assert.equal(toolResult.ok, true)
  const poster = toolResult.data.poster
  assert.equal(poster.posterId, 'launch-3x4')
  assert.equal(poster.width, 1800)
  assert.equal(poster.height, 2400)
  assert.equal(poster.path, `revisions/${revision}/posters/launch-3x4.png`)
  assert.equal(savedImages.length, 1)
  assert.equal(toolResult.image?.width, 1800)
  assert.equal(toolResult.image?.height, 2400)

  // Listing and verified openPoster stream work, while wrong digest or wrong storeIdentity reject.
  const listed = await studio.listPosters({ projectId })
  assert.equal(listed.posters.length, 1)
  assert.equal(listed.posters[0].posterId, 'launch-3x4')
  assert.ok(listed.posters[0].downloadUrl.includes(`sha256=${poster.sha256}`))

  const opened = await studio.openPoster({
    projectId,
    posterId: 'launch-3x4',
    revision,
    sha256: poster.sha256,
    expectedStoreIdentity: studio.editableSnapshots.storeIdentity,
  })
  const streamedChunks = []
  for await (const chunk of opened.stream) streamedChunks.push(chunk)
  await opened.close()
  assert.equal(sha256(Buffer.concat(streamedChunks)), poster.sha256)

  await assert.rejects(
    () => studio.openPoster({ projectId, posterId: 'launch-3x4', revision, sha256: '0'.repeat(64) }),
    error => error.code === BlenderErrorCode.POSTER_NOT_FOUND,
  )
  await assert.rejects(
    () => studio.openPoster({
      projectId,
      posterId: 'launch-3x4',
      revision,
      sha256: poster.sha256,
      expectedStoreIdentity: 'f'.repeat(64),
    }),
    error => error.code === 'SNAPSHOT_STORE_CHANGED',
  )

  // Editable export with includePosters: true packages posters into the verified ZIP.
  const exportToolOut = await plane.registered.get('blender_export').execute({
    projectId,
    editable: { includePreview: true, includePosters: true },
  }, {})
  assert.equal(exportToolOut.ok, true)
  const ready = await settleSnapshot(studio, exportToolOut.data)
  assert.equal(ready.state, 'ready')

  const archivePath = join(projectDir, `exports/${ready.exportId}/snapshot.zip`)
  const entries = await readZipEntries(archivePath)
  assert.ok(entries.has(poster.path))
  assert.ok(entries.has(`revisions/${revision}/posters/launch-3x4.json`))
  assert.ok(entries.has(`revisions/${revision}/posters/poster-manifest.json`))
  assert.ok(entries.has(previewRel))
  const snapshotManifest = JSON.parse(entries.get('snapshot-manifest.json').toString('utf8'))
  assert.equal(snapshotManifest.includePosters, true)
  assert.equal(snapshotManifest.includedPosters.length, 1)
  assert.equal(snapshotManifest.includedPosters[0].sha256, poster.sha256)
})

test('Workbench UI renders Poster Studio, Lighttable shortcut, and snapshot includePosters toggle', async t => {
  const storeIdentity = 'a'.repeat(64)
  const posterCalls = []
  const snapshotCalls = []
  const posterEntry = {
    posterId: 'poster-ui-1',
    revision: 'r0001',
    template: 'product-hero',
    sizePreset: 'poster-16x9',
    width: 2560,
    height: 1440,
    path: 'revisions/r0001/posters/poster-ui-1.png',
    sha256: 'b'.repeat(64),
    bytes: 4096,
    downloadUrl: `/deepblend/projects/demo/posters/poster-ui-1/download?revision=r0001&sha256=${'b'.repeat(64)}&storeIdentity=${storeIdentity}`,
    content: { headline: 'Desktop Speaker' },
  }

  const fetch = async (input, init = {}) => {
    const url = String(input)
    const method = init.method || 'GET'
    const body = init.body ? JSON.parse(init.body) : null
    const okJson = payload => ({
      ok: true,
      status: 200,
      json: async () => payload,
      text: async () => JSON.stringify(payload),
    })

    if (url.startsWith('/deepblend/state')) {
      return okJson({
        ok: true,
        route: 'state',
        hostApiVersion: 7,
        projectsRoot: '/tmp/posters-ui',
        storeIdentity,
        editableSnapshotProtocol: 1,
        editableSnapshotAvailability: { available: true },
        posterComposeSupported: true,
        projects: [{ projectId: 'demo', title: 'Demo Project' }],
        selected: {
          project: { projectId: 'demo', title: 'Demo Project' },
          currentRevision: 'r0001',
          revisions: [{ revision: 'r0001', isCurrent: true }],
          posters: posterCalls.length ? [posterEntry] : [],
          jobs: [],
          unfinishedJobs: [],
        },
      })
    }
    if (url.includes('/jobs')) return okJson({ ok: true, route: 'project.jobs', jobs: [], unfinished: [] })
    if (url.includes('/previews')) {
      return okJson({
        ok: true,
        route: 'project.previews',
        artifactBase: '/deepblend/artifacts/demo/',
        previews: {
          projectId: 'demo',
          revisions: [{
            revision: 'r0001',
            digest: 'd'.repeat(64),
            contactSheets: [{
              kind: 'contact-sheet',
              slot: 'preview-current',
              path: 'revisions/r0001/contact-sheets/preview-current.png',
              sha256: 'c'.repeat(64),
              width: 800,
              height: 600,
              sourceRevision: 'r0001',
              sourceDigest: 'd'.repeat(64),
            }],
            previews: [],
          }],
        },
      })
    }
    if (method === 'POST' && url.endsWith('/posters')) {
      posterCalls.push(body)
      return okJson({ ok: true, route: 'project.posters.compose', projectId: 'demo', revision: 'r0001', poster: posterEntry })
    }
    if (method === 'POST' && url.endsWith('/editable-snapshots')) {
      snapshotCalls.push(body)
      return okJson({
        ok: true,
        snapshot: {
          requestId: body.requestId,
          exportId: `snapshot-${createHash('sha256').update(body.requestId).digest('hex').slice(0, 40)}`,
          projectId: 'demo',
          revision: body.revision,
          videoJobId: null,
          includePosters: body.includePosters === true,
          storeIdentity,
          state: 'preparing',
        },
      })
    }
    throw new Error(`Unexpected fetch ${method} ${url}`)
  }

  const store = core.createWorkbenchStore({
    fetch,
    pollLiveMs: 100000,
    pollIdleMs: 100000,
  })
  store.start()
  t.after(() => store.stop())

  const deadline = Date.now() + 2000
  while ((store.getState().status !== 'ok' || !store.getState().previews) && Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 5))
  }
  assert.equal(store.getState().posterComposeSupported, true)

  // Lighttable shortcut navigates into Jobs/Poster Studio.
  store.actions.setView('preview')
  const previewTree = core.buildWorkbenchView(store.getState(), store.actions)
  const openBtn = nodes(previewTree).find(n => n.props?.['data-action'] === 'poster-from-lighttable')
  assert.ok(openBtn)
  openBtn.props.onClick()
  assert.equal(store.getState().view, 'jobs')

  // Compose a 16:9 poster via store actions and verify rendered gallery + download link.
  store.actions.setPosterField('sizePreset', 'poster-16x9')
  store.actions.setPosterField('template', 'product-hero')
  store.actions.setPosterField('headline', 'Desktop Speaker')
  store.actions.setPosterField('badgesText', 'Walnut, Studio')
  await store.actions.composePoster()

  assert.equal(posterCalls.length, 1)
  assert.equal(posterCalls[0].sizePreset, 'poster-16x9')
  assert.deepEqual(posterCalls[0].badges, ['Walnut', 'Studio'])

  const jobsTree = core.renderView({ state: store.getState(), actions: store.actions })
  const dlLink = nodes(jobsTree).find(n => n.props?.['data-action'] === 'download-poster:poster-ui-1')
  assert.ok(dlLink)
  assert.equal(dlLink.props.href, posterEntry.downloadUrl)

  // Revisions view offers snapshot-include-posters checkbox when posters exist on revision.
  store.actions.setView('revisions')
  const revTree = core.renderView({ state: store.getState(), actions: store.actions })
  const includeToggle = nodes(revTree).find(n => n.props?.['data-field'] === 'snapshot-include-posters')
  assert.ok(includeToggle)
  includeToggle.props.onChange({ target: { checked: true } })
  await store.actions.prepareEditableSnapshot()
  assert.equal(snapshotCalls.length, 1)
  assert.equal(snapshotCalls[0].includePosters, true)
})
