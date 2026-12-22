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
  HOST_API_VERSION,
  POSTER_SIZE_PRESETS,
  POSTER_TEMPLATES,
  escapeXml,
  normalizePosterSizePreset,
  sceneSpecDigest,
  sha256,
  sha256Canonical,
  specHash,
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

function writeVerifiedStillJob(projectDir, {
  projectId, revision, specDigest, nativeSha256, jobId, cameraId = 'camera-main', frame = 1, png,
}) {
  const width = png.readUInt32BE(16)
  const height = png.readUInt32BE(20)
  const pngSha = sha256(png)
  const framePath = `renders/${jobId}/frames/frame_${String(frame).padStart(4, '0')}.png`
  const sourceId = `11111111-1111-4111-8111-${String(jobId.replace(/\D/g, '') || '1').padStart(12, '0').slice(-12)}`
  const image = { frame, bytes: png.length, sha256: pngSha, width, height }
  const renderConfig = { engine: 'CYCLES', resolution: [width, height], samples: 16 }
  const sourceRecord = {
    id: sourceId,
    revisionId: revision,
    cameraId,
    checkpointSha256: nativeSha256,
    renderConfig,
  }
  const binding = { frame, sourceId, sha256: pngSha, stat: { bytes: png.length, mtimeMs: 1, ctimeMs: 1 } }
  const write = (rel, value) => {
    mkdirSync(dirname(join(projectDir, rel)), { recursive: true })
    writeFileSync(join(projectDir, rel), Buffer.isBuffer(value) ? value : `${JSON.stringify(value, null, 2)}\n`)
  }
  write(framePath, png)
  write(`renders/${jobId}/job.json`, {
    projectId,
    jobId,
    revisionId: revision,
    sceneSpecDigest: specDigest,
    cameraId,
    status: 'completed',
    filePrefix: 'frame_',
    filePadding: 4,
    frameStart: frame,
    frameEnd: frame,
    renderConfig,
    deliveryKind: 'still',
    delivery: { kind: 'still', status: 'published', verified: true, image },
  })
  write(`renders/${jobId}/manifest.json`, {
    schemaVersion: 'deepblend.still-delivery/v1',
    projectId,
    jobId,
    revisionId: revision,
    source: { sceneSpecDigest: specDigest },
    image,
    render: {
      cameraId,
      provenance: {
        coverage: 'complete',
        configuration: 'uniform',
        frames: [{ frame, sourceId, sha256: pngSha }],
        sources: [sourceRecord],
      },
    },
  })
  write(`renders/${jobId}/frame-sources.json`, {
    schemaVersion: 'deepblend.frame-sources/v1',
    projectId,
    jobId,
    revisionId: revision,
    sources: { [sourceId]: sourceRecord },
    frames: { [String(frame)]: binding },
  })
  return { jobId, frame, cameraId, framePath, image, sourceRecord, binding }
}

async function createSelectedPosterHarness(t) {
  const workspaceRoot = mkdtempSync(join(tmpdir(), 'poster-selection-'))
  t.after(() => rmSync(workspaceRoot, { recursive: true, force: true }))
  const createStudio = () => new BlenderStudio(ownerHttpContext(), StudioConfig({
    workspaceRoot, projectsRoot: join(workspaceRoot, 'projects'), reconcileOnStart: false,
  }))
  const studio = createStudio()
  t.after(() => studio.editableSnapshots.dispose())
  const sceneSpec = JSON.parse(readFileSync(new URL('../../fixtures/product-turntable/scene-spec.json', import.meta.url), 'utf8'))
  const created = await studio.transactions.createProject({ title: 'Selection Demo', sceneSpec, saveCheckpoint: false })
  const projectId = created.projectId
  const dir = studio.store.projectDirectory(projectId)
  const checkpointBytes = Buffer.alloc(1024, 9)
  const writeRev = (revision, mutateManifest) => {
    const revDir = join(dir, `revisions/${revision}`)
    mkdirSync(revDir, { recursive: true })
    if (revision !== 'r0001') {
      const r1Spec = JSON.parse(readFileSync(join(dir, 'revisions/r0001/scene-spec.json'), 'utf8'))
      r1Spec.project.title = `Selection Demo ${revision}`
      writeFileSync(join(revDir, 'scene-spec.json'), `${JSON.stringify(r1Spec, null, 2)}\n`)
      const r1Manifest = JSON.parse(readFileSync(join(dir, 'revisions/r0001/revision-manifest.json'), 'utf8'))
      const nextManifest = {
        ...r1Manifest,
        revision,
        baseRevision: 'r0001',
        digest: sceneSpecDigest(r1Spec),
        specHashAfter: specHash(r1Spec),
        previews: [],
        contactSheets: [],
        posters: [],
      }
      writeFileSync(join(revDir, 'revision-manifest.json'), `${JSON.stringify(nextManifest, null, 2)}\n`)
      writeFileSync(join(revDir, 'validation.json'), `${JSON.stringify({ semantic: { ok: true }, technical: { ok: true } }, null, 2)}\n`)
      const record = studio.store.readRecord(projectId)
      studio.store.writeRecord(projectId, { ...record, currentRevision: revision, revisionCount: 2 })
    }
    const checkpoint = Buffer.from(checkpointBytes)
    if (revision !== 'r0001') checkpoint[0] = 42
    writeFileSync(join(revDir, 'scene.blend'), checkpoint)
    const spec = studio.store.readRevisionSpec(projectId, revision)
    const manifest = studio.store.readRevisionManifest(projectId, revision)
    const specBytes = readFileSync(join(revDir, 'scene-spec.json'))
    const updatedDigest = createHash('sha256').update(JSON.stringify(spec)).digest('hex')
    manifest.checkpoint = `revisions/${revision}/scene.blend`
    manifest.checkpointBinding = {
      sourceDigest: manifest.digest,
      specHash: manifest.specHashAfter,
      bytes: checkpoint.length,
      sha256: sha256(checkpoint),
    }
    if (mutateManifest) mutateManifest(manifest)
    writeFileSync(join(revDir, 'revision-manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`)
    return { manifest, specDigest: manifest.digest, nativeSha256: sha256(checkpoint), specBytes, updatedDigest }
  }
  const r1 = writeRev('r0001')
  const r1Png = await makeTestPng(640, 480, { r: 32, g: 48, b: 84, alpha: 1 })
  const r1Job = writeVerifiedStillJob(dir, {
    projectId, revision: 'r0001', specDigest: r1.specDigest, nativeSha256: r1.nativeSha256,
    jobId: 'render-0001', cameraId: 'camera-main', frame: 1, png: r1Png,
  })
  const r2 = writeRev('r0002')
  const r2Png = await makeTestPng(640, 480, { r: 72, g: 42, b: 28, alpha: 1 })
  const r2Job = writeVerifiedStillJob(dir, {
    projectId, revision: 'r0002', specDigest: r2.specDigest, nativeSha256: r2.nativeSha256,
    jobId: 'render-0002', cameraId: 'camera-main', frame: 1, png: r2Png,
  })
  const readZip = async receipt => {
    const opened = await studio.openEditableSnapshot({
      projectId, exportId: receipt.exportId, expectedStoreIdentity: studio.editableSnapshots.storeIdentity,
    })
    const chunks = []
    try { for await (const chunk of opened.stream) chunks.push(chunk) } finally { await opened.close() }
    return Buffer.concat(chunks)
  }
  const ref = poster => ({ posterId: poster.posterId, specDigest: poster.specDigest, sha256: poster.sha256 })
  return { workspaceRoot, createStudio, studio, projectId, dir, r1, r1Job, r2, r2Job, r1Png, r2Png, readZip, ref }
}

test('selected-poster Host packaging delivers exact A/B subsets with derived manifests and preserves legacy modes', async t => {
  const h = await createSelectedPosterHarness(t)
  assert.equal(h.studio.snapshotPosterSelectionSupported, true)
  assert.equal(h.studio.editableSnapshotProtocol, 1)

  const composeR2 = (posterId, sizePreset, headline) => h.studio.composePoster({
    projectId: h.projectId, revision: 'r0002', renderJobId: 'render-0002', frame: 1,
    posterId, template: 'product-hero', sizePreset, headline,
  })
  const v1 = (await composeR2('v1', 'poster-3x4', '暖光')).poster
  const w = (await composeR2('w', 'poster-16x9', '暖光')).poster

  // specDigest binds on-disk PosterSpec minus createdAt and ignores receipt fields / unrelated posters.
  const wDiskSpec = JSON.parse(readFileSync(join(h.dir, 'revisions/r0002/posters/w.json'), 'utf8'))
  assert.equal('specDigest' in wDiskSpec, false)
  const { createdAt: _ignored, ...wSubstantive } = wDiskSpec
  const expectedCanonical = sha256Canonical(wSubstantive)
  assert.equal(w.specDigest, expectedCanonical)
  const listedBefore = (await h.studio.listPosters({ projectId: h.projectId, revision: 'r0002' })).posters
  const wBefore = listedBefore.find(item => item.posterId === 'w')
  assert.equal(wBefore.specDigest, w.specDigest)
  assert.equal(wBefore.sha256, w.sha256)

  // Re-composing identical content changes createdAt only, preserving specDigest and sha256.
  await new Promise(resolve => setTimeout(resolve, 15))
  const wAgain = (await composeR2('w', 'poster-16x9', '暖光')).poster
  assert.equal(wAgain.specDigest, w.specDigest)
  assert.equal(wAgain.sha256, w.sha256)

  // Export A (V1 + W).
  const reqA = {
    projectId: h.projectId, revision: 'r0002', requestId: 'copy-lamp-a',
    expectedStoreIdentity: h.studio.editableSnapshots.storeIdentity,
    posterSelection: [h.ref(v1), h.ref(w)],
  }
  const readyA = await settleSnapshot(h.studio, await h.studio.exportEditableSnapshot(reqA))
  assert.equal(readyA.state, 'ready', JSON.stringify(readyA))
  assert.deepEqual(readyA.posterSelection, [h.ref(v1), h.ref(w)])
  assert.match(readyA.posterSelectionDigest, /^[a-f0-9]{64}$/)
  assert.deepEqual(readyA.includedPosters, [
    { posterId: 'v1', headline: '暖光', sizePreset: 'poster-3x4', width: 1800, height: 2400,
      sha256: v1.sha256, specDigest: v1.specDigest, renderJobId: 'render-0002', frame: 1 },
    { posterId: 'w', headline: '暖光', sizePreset: 'poster-16x9', width: 2560, height: 1440,
      sha256: w.sha256, specDigest: w.specDigest, renderJobId: 'render-0002', frame: 1 },
  ])
  const zipABytes = await h.readZip(readyA)
  assert.equal(sha256(zipABytes), readyA.archive.sha256)

  // Save V2 while keeping V1 and W in the gallery (3 total).
  const v2 = (await composeR2('v2', 'poster-3x4', '夜读')).poster
  const listedAfter = (await h.studio.listPosters({ projectId: h.projectId, revision: 'r0002' })).posters
  assert.deepEqual(listedAfter.map(item => item.posterId).sort(), ['v1', 'v2', 'w'])
  const wAfter = listedAfter.find(item => item.posterId === 'w')
  assert.equal(wAfter.specDigest, w.specDigest, 'adding V2 must not change W specDigest')
  assert.equal(wAfter.sha256, w.sha256, 'adding V2 must not change W PNG digest')

  const originalPosterManifest = readFileSync(join(h.dir, 'revisions/r0002/posters/poster-manifest.json'))
  const originalRevisionManifest = readFileSync(join(h.dir, 'revisions/r0002/revision-manifest.json'))

  // Export B (V2 + W) with reversed input order; retry in canonical order yields identical receipt and ZIP.
  const reqB = {
    projectId: h.projectId, revision: 'r0002', requestId: 'copy-lamp-b',
    expectedStoreIdentity: h.studio.editableSnapshots.storeIdentity,
    posterSelection: [h.ref(w), h.ref(v2)],
  }
  const readyB = await settleSnapshot(h.studio, await h.studio.exportEditableSnapshot(reqB))
  assert.equal(readyB.state, 'ready', JSON.stringify(readyB))
  assert.deepEqual(readyB.posterSelection, [h.ref(v2), h.ref(w)])
  const retryB = await h.studio.exportEditableSnapshot({ ...reqB, posterSelection: [h.ref(v2), h.ref(w)] })
  assert.equal(retryB.exportId, readyB.exportId)
  assert.equal(retryB.archive.sha256, readyB.archive.sha256)

  const zipBBytes = await h.readZip(readyB)
  assert.equal(sha256(zipBBytes), readyB.archive.sha256)
  assert.deepEqual(readFileSync(join(h.dir, 'revisions/r0002/posters/poster-manifest.json')), originalPosterManifest)
  assert.deepEqual(readFileSync(join(h.dir, 'revisions/r0002/revision-manifest.json')), originalRevisionManifest)

  // Verify A and B ZIP contents independently.
  const entriesA = await readZipEntries(join(h.dir, 'exports', readyA.exportId, 'snapshot.zip'))
  const entriesB = await readZipEntries(join(h.dir, 'exports', readyB.exportId, 'snapshot.zip'))
  const posterFilesB = [...entriesB.keys()].filter(name => name.startsWith('revisions/r0002/posters/')).sort()
  assert.deepEqual(posterFilesB, [
    'revisions/r0002/posters/poster-manifest.json',
    'revisions/r0002/posters/v2.json',
    'revisions/r0002/posters/v2.png',
    'revisions/r0002/posters/w.json',
    'revisions/r0002/posters/w.png',
  ])
  assert.deepEqual(entriesB.get('revisions/r0002/posters/w.png'), entriesA.get('revisions/r0002/posters/w.png'))
  assert.deepEqual(entriesB.get('revisions/r0002/posters/w.json'), entriesA.get('revisions/r0002/posters/w.json'))
  assert.notEqual(sha256(entriesB.get('revisions/r0002/posters/v2.png')), sha256(entriesA.get('revisions/r0002/posters/v1.png')))
  assert.deepEqual(entriesB.get('revisions/r0002/scene.blend'), readFileSync(join(h.dir, 'revisions/r0002/scene.blend')))
  assert.deepEqual(entriesB.get('revisions/r0002/scene-spec.json'), readFileSync(join(h.dir, 'revisions/r0002/scene-spec.json')))

  const fileManifestB = JSON.parse(entriesB.get('file-manifest.json').toString('utf8'))
  for (const item of fileManifestB.files) {
    assert.equal(entriesB.get(item.path).length, item.bytes)
    assert.equal(sha256(entriesB.get(item.path)), item.sha256)
  }
  const snapManifestB = JSON.parse(entriesB.get('snapshot-manifest.json').toString('utf8'))
  assert.equal(snapManifestB.includePosters, undefined)
  assert.equal(snapManifestB.posterSelectionMode, 'deepblend.snapshot-poster-selection/v1')
  assert.equal(snapManifestB.posterSelectionDigest, readyB.posterSelectionDigest)
  assert.equal(snapManifestB.guarantees.originalSourceBytesPreserved, false)
  assert.equal(snapManifestB.guarantees.selectedSourceBytesPreserved, true)
  assert.deepEqual(snapManifestB.includedPosters.map(item => item.posterId), ['v2', 'w'])
  assert.equal(snapManifestB.sources.find(item => item.path === 'revisions/r0002/posters/poster-manifest.json').derived, true)
  assert.equal(snapManifestB.sources.find(item => item.path === 'revisions/r0002/posters/poster-manifest.json').originalSha256, sha256(originalPosterManifest))
  assert.equal(snapManifestB.sources.find(item => item.path === 'revisions/r0002/revision-manifest.json').derived, true)
  assert.equal(snapManifestB.sources.find(item => item.path === 'revisions/r0002/revision-manifest.json').originalSha256, sha256(originalRevisionManifest))

  const derivedPosterManifestB = JSON.parse(entriesB.get('revisions/r0002/posters/poster-manifest.json').toString('utf8'))
  assert.deepEqual(derivedPosterManifestB.posters.map(item => item.posterId), ['v2', 'w'])
  assert.equal(derivedPosterManifestB.derivedFrom.originalSha256, sha256(originalPosterManifest))
  const derivedRevManifestB = JSON.parse(entriesB.get('revisions/r0002/revision-manifest.json').toString('utf8'))
  assert.deepEqual(derivedRevManifestB.posters.map(item => item.posterId), ['v2', 'w'])
  assert.equal(derivedRevManifestB.derivedFrom.originalSha256, sha256(originalRevisionManifest))
  for (const name of ['revisions/r0002/posters/poster-manifest.json', 'revisions/r0002/revision-manifest.json', 'snapshot-manifest.json', 'file-manifest.json', 'README.md']) {
    const text = entriesB.get(name).toString('utf8')
    assert.equal(text.includes('"v1"'), false, `${name} must not leak unselected v1`)
    assert.equal(text.includes('posters/v1.'), false, `${name} must not reference unselected v1 path`)
    assert.equal(text.includes('v1 (暖光)'), false, `${name} must not list unselected v1 in README`)
  }

  // Agent branch produces distinct deterministic identity independent of input order and unrelated posters.
  const agentB1 = await settleSnapshot(h.studio, await h.studio.exportAgentEditableSnapshot({
    projectId: h.projectId, revision: 'r0002', posterSelection: [h.ref(w), h.ref(v2)],
  }))
  const agentB2 = await h.studio.exportAgentEditableSnapshot({
    projectId: h.projectId, revision: 'r0002', posterSelection: [h.ref(v2), h.ref(w)],
  })
  assert.equal(agentB1.state, 'ready')
  assert.equal(agentB2.exportId, agentB1.exportId)
  assert.equal(agentB2.archive.sha256, agentB1.archive.sha256)

  // Legacy agent branches preserve exact historical requestId formulas.
  const agentNoPoster = await settleSnapshot(h.studio, await h.studio.exportAgentEditableSnapshot({
    projectId: h.projectId, revision: 'r0002',
  }))
  const expectedNoPosterId = `agent-${sha256(JSON.stringify(['r0002', undefined]))}`
  assert.equal(agentNoPoster.requestId, expectedNoPosterId)
  const noPosterEntries = await readZipEntries(join(h.dir, 'exports', agentNoPoster.exportId, 'snapshot.zip'))
  assert.equal([...noPosterEntries.keys()].some(name => name.includes('/posters/')), false)
  assert.equal(JSON.parse(noPosterEntries.get('snapshot-manifest.json')).guarantees.originalSourceBytesPreserved, true)

  const agentAll = await settleSnapshot(h.studio, await h.studio.exportAgentEditableSnapshot({
    projectId: h.projectId, revision: 'r0002', includePosters: true,
  }))
  assert.equal(agentAll.state, 'ready')
  const allEntries = await readZipEntries(join(h.dir, 'exports', agentAll.exportId, 'snapshot.zip'))
  assert.deepEqual(JSON.parse(allEntries.get('snapshot-manifest.json')).includedPosters.map(item => item.posterId).sort(), ['v1', 'v2', 'w'])
  assert.equal(JSON.parse(allEntries.get('snapshot-manifest.json')).guarantees.originalSourceBytesPreserved, true)
  assert.deepEqual(allEntries.get('revisions/r0002/posters/poster-manifest.json'), originalPosterManifest)
  assert.deepEqual(allEntries.get('revisions/r0002/revision-manifest.json'), originalRevisionManifest)

  // Overwriting V1 and restarting Host still serves original A byte-for-byte via get/open.
  await composeR2('v1', 'poster-3x4', '覆写标题')
  const restarted = h.createStudio()
  t.after(() => restarted.editableSnapshots.dispose())
  const fetchedA = await restarted.getEditableSnapshot({ projectId: h.projectId, exportId: readyA.exportId })
  assert.equal(fetchedA.state, 'ready')
  assert.deepEqual(fetchedA.includedPosters, readyA.includedPosters)
  const openedA = await restarted.openEditableSnapshot({
    projectId: h.projectId, exportId: readyA.exportId, expectedStoreIdentity: restarted.editableSnapshots.storeIdentity,
  })
  const chunksA = []
  try { for await (const chunk of openedA.stream) chunksA.push(chunk) } finally { await openedA.close() }
  assert.equal(sha256(Buffer.concat(chunksA)), sha256(zipABytes))
})

test('selected-poster upgrade fixture blocks wrong-path and changed-* sources while keeping trusted posters and old ZIPs', async t => {
  const h = await createSelectedPosterHarness(t)
  const composeR2 = (posterId, sizePreset, headline) => h.studio.composePoster({
    projectId: h.projectId, revision: 'r0002', renderJobId: 'render-0002', frame: 1,
    posterId, template: 'product-hero', sizePreset, headline,
  })
  const trustedV = (await composeR2('trusted-v', 'poster-3x4', '可信竖稿')).poster
  const trustedW = (await composeR2('trusted-w', 'poster-16x9', '可信横稿')).poster

  // Baseline legacy ZIP before bad historical entries exist.
  const oldA = await settleSnapshot(h.studio, await h.studio.exportEditableSnapshot({
    projectId: h.projectId, revision: 'r0002', requestId: 'legacy-a', includePosters: true,
  }))
  assert.equal(oldA.state, 'ready')
  const oldABytes = await h.readZip(oldA)

  // Add separate still jobs to mutate individually without harming trusted-v / trusted-w.
  const frameAlt = await makeTestPng(640, 480, { r: 100, g: 120, b: 140, alpha: 1 })
  const jobChangedFrame = writeVerifiedStillJob(h.dir, {
    projectId: h.projectId, revision: 'r0002', specDigest: h.r2.specDigest, nativeSha256: h.r2.nativeSha256,
    jobId: 'render-0003', cameraId: 'camera-main', frame: 1, png: h.r2Png,
  })
  const jobChangedMeta = writeVerifiedStillJob(h.dir, {
    projectId: h.projectId, revision: 'r0002', specDigest: h.r2.specDigest, nativeSha256: h.r2.nativeSha256,
    jobId: 'render-0004', cameraId: 'camera-main', frame: 1, png: h.r2Png,
  })
  const composeFrom = (posterId, renderJobId) => h.studio.composePoster({
    projectId: h.projectId, revision: 'r0002', renderJobId, frame: 1,
    posterId, template: 'product-hero', sizePreset: 'poster-3x4', headline: posterId,
  })

  const wrongPath = (await composeR2('wrong-path', 'poster-3x4', 'wrong-path')).poster
  const changedFrame = (await composeFrom('changed-frame', jobChangedFrame.jobId)).poster
  const changedPng = (await composeR2('changed-poster-png', 'poster-3x4', 'changed-png')).poster
  const changedSpec = (await composeR2('changed-poster-spec', 'poster-3x4', 'changed-spec')).poster
  const changedJob = (await composeFrom('changed-job', jobChangedMeta.jobId)).poster

  // Inject wrong-path (claims r0001 path inside poster-manifest & spec) and 4 changed-* faults.
  const pmPath = join(h.dir, 'revisions/r0002/posters/poster-manifest.json')
  const pm = JSON.parse(readFileSync(pmPath, 'utf8'))
  const wpEntry = pm.posters.find(item => item.posterId === 'wrong-path')
  wpEntry.source.path = h.r1Job.framePath
  const { createdAt: _wpTs, ...wpRest } = wpEntry
  const wpDigest = sha256Canonical(wpRest)
  writeFileSync(join(h.dir, 'revisions/r0002/posters/wrong-path.json'), `${JSON.stringify(wpEntry, null, 2)}\n`)
  writeFileSync(pmPath, `${JSON.stringify(pm, null, 2)}\n`)

  writeFileSync(join(h.dir, jobChangedFrame.framePath), frameAlt)
  writeFileSync(join(h.dir, 'revisions/r0002/posters/changed-poster-png.png'), Buffer.from('corrupted-poster-bytes'))
  const csSpecPath = join(h.dir, 'revisions/r0002/posters/changed-poster-spec.json')
  const csSpec = JSON.parse(readFileSync(csSpecPath, 'utf8'))
  csSpec.content.headline = 'tampered-after-index'
  writeFileSync(csSpecPath, `${JSON.stringify(csSpec, null, 2)}\n`)
  const cjManifestPath = join(h.dir, `renders/${jobChangedMeta.jobId}/manifest.json`)
  const cjManifest = JSON.parse(readFileSync(cjManifestPath, 'utf8'))
  cjManifest.source.sceneSpecDigest = '0'.repeat(64)
  writeFileSync(cjManifestPath, `${JSON.stringify(cjManifest, null, 2)}\n`)

  // Additional provenance faults: preview, same PNG SHA across mismatched job/path, missing renderJobId.
  const previewPath = 'revisions/r0002/previews/saved.png'
  mkdirSync(dirname(join(h.dir, previewPath)), { recursive: true })
  writeFileSync(join(h.dir, previewPath), h.r2Png)
  const r2ManifestPath = join(h.dir, 'revisions/r0002/revision-manifest.json')
  const r2Manifest = JSON.parse(readFileSync(r2ManifestPath, 'utf8'))
  r2Manifest.previews = [{
    kind: 'preview', path: previewPath, mime: 'image/png', width: 640, height: 480,
    bytes: h.r2Png.length, sha256: sha256(h.r2Png), cameraId: 'camera-main', frame: 1,
    sourceRevision: 'r0002', sourceDigest: h.r2.specDigest,
  }]
  writeFileSync(r2ManifestPath, `${JSON.stringify(r2Manifest, null, 2)}\n`)
  const fromPreview = (await h.studio.composePoster({
    projectId: h.projectId, revision: 'r0002', sourcePath: previewPath,
    posterId: 'from-preview', template: 'product-hero', sizePreset: 'poster-3x4', headline: 'preview',
  })).poster

  const pm2 = JSON.parse(readFileSync(pmPath, 'utf8'))
  const mismatchedJob = (await composeFrom('mismatched-job', 'render-0002')).poster
  const mjPmEntry = JSON.parse(readFileSync(pmPath, 'utf8')).posters.find(item => item.posterId === 'mismatched-job')
  // render-0004 has the exact same PNG SHA as render-0002.
  mjPmEntry.source.path = `renders/${jobChangedMeta.jobId}/frames/frame_0001.png`
  const { createdAt: _mjTs, ...mjRest } = mjPmEntry
  const mjDigest = sha256Canonical(mjRest)
  const pm3 = JSON.parse(readFileSync(pmPath, 'utf8'))
  pm3.posters[pm3.posters.findIndex(item => item.posterId === 'mismatched-job')] = mjPmEntry
  writeFileSync(join(h.dir, 'revisions/r0002/posters/mismatched-job.json'), `${JSON.stringify(mjPmEntry, null, 2)}\n`)
  writeFileSync(pmPath, `${JSON.stringify(pm3, null, 2)}\n`)

  // Old project stays readable, old A ZIP downloads unchanged, and trusted old posters remain selectable.
  assert.ok((await h.studio.listPosters({ projectId: h.projectId, revision: 'r0002' })).posters.length >= 2)
  assert.deepEqual(await h.readZip(oldA), oldABytes)
  const trustedReady = await settleSnapshot(h.studio, await h.studio.exportEditableSnapshot({
    projectId: h.projectId, revision: 'r0002', requestId: 'trusted-only',
    posterSelection: [h.ref(trustedV), h.ref(trustedW)],
  }))
  assert.equal(trustedReady.state, 'ready', JSON.stringify(trustedReady))
  assert.deepEqual(trustedReady.includedPosters.map(item => item.posterId), ['trusted-v', 'trusted-w'])

  const expectRejected = async (requestId, posterRef, expectedCode) => {
    const status = await settleSnapshot(h.studio, await h.studio.exportEditableSnapshot({
      projectId: h.projectId, revision: 'r0002', requestId, posterSelection: [posterRef],
    }))
    assert.equal(status.state, 'failed', `${requestId}: ${JSON.stringify(status)}`)
    assert.equal(status.planFrozen, false, `${requestId} must not freeze`)
    assert.equal(status.error?.code, expectedCode, `${requestId}: ${JSON.stringify(status)}`)
  }
  await expectRejected('bad-wrong-path', { ...h.ref(wrongPath), specDigest: wpDigest }, 'SNAPSHOT_UNVERIFIED_SOURCE')
  await expectRejected('bad-changed-frame', h.ref(changedFrame), 'SNAPSHOT_SOURCE_CHANGED')
  await expectRejected('bad-changed-png', h.ref(changedPng), 'SNAPSHOT_SOURCE_CHANGED')
  await expectRejected('bad-changed-spec', h.ref(changedSpec), 'SNAPSHOT_METADATA_INVALID')
  await expectRejected('bad-changed-job', h.ref(changedJob), 'SNAPSHOT_UNVERIFIED_SOURCE')
  await expectRejected('bad-preview', h.ref(fromPreview), 'SNAPSHOT_UNVERIFIED_SOURCE')
  await expectRejected('bad-mismatched-job', { ...h.ref(mismatchedJob), specDigest: mjDigest }, 'SNAPSHOT_UNVERIFIED_SOURCE')

  // Additional provenance gates: video job, unverified still, missing renderJobId, camera mismatch, checkpoint mismatch.
  const writeTamperedPoster = (posterId, mutateSpec, mutateJob, mutateFrameSources) => {
    const baseSpec = JSON.parse(readFileSync(join(h.dir, 'revisions/r0002/posters/trusted-v.json'), 'utf8'))
    const pngBytes = readFileSync(join(h.dir, 'revisions/r0002/posters/trusted-v.png'))
    const jobId = `render-t-${posterId}`
    writeVerifiedStillJob(h.dir, {
      projectId: h.projectId, revision: 'r0002', specDigest: h.r2.specDigest, nativeSha256: h.r2.nativeSha256,
      jobId, cameraId: 'camera-main', frame: 1, png: h.r2Png,
    })
    if (mutateJob) {
      const jp = join(h.dir, `renders/${jobId}/job.json`)
      const jd = JSON.parse(readFileSync(jp, 'utf8'))
      mutateJob(jd)
      writeFileSync(jp, `${JSON.stringify(jd, null, 2)}\n`)
    }
    if (mutateFrameSources) {
      const fsp = join(h.dir, `renders/${jobId}/frame-sources.json`)
      const fsd = JSON.parse(readFileSync(fsp, 'utf8'))
      mutateFrameSources(fsd)
      writeFileSync(fsp, `${JSON.stringify(fsd, null, 2)}\n`)
    }
    const spec = {
      ...baseSpec,
      posterId,
      source: { ...baseSpec.source, renderJobId: jobId, path: `renders/${jobId}/frames/frame_0001.png` },
      output: {
        ...baseSpec.output,
        path: `revisions/r0002/posters/${posterId}.png`,
        specPath: `revisions/r0002/posters/${posterId}.json`,
      },
    }
    if (mutateSpec) mutateSpec(spec)
    writeFileSync(join(h.dir, spec.output.path), pngBytes)
    writeFileSync(join(h.dir, spec.output.specPath), `${JSON.stringify(spec, null, 2)}\n`)
    const curPm = JSON.parse(readFileSync(pmPath, 'utf8'))
    curPm.posters = [...curPm.posters.filter(item => item.posterId !== posterId), spec]
    writeFileSync(pmPath, `${JSON.stringify(curPm, null, 2)}\n`)
    const { createdAt: _ts, ...rest } = spec
    return { posterId, specDigest: sha256Canonical(rest), sha256: spec.output.sha256 }
  }
  const refVideo = writeTamperedPoster('t-video', null, job => { job.deliveryKind = 'video' })
  const refUnverified = writeTamperedPoster('t-unver', null, job => { job.delivery.verified = false })
  const refMissingJob = writeTamperedPoster('t-nojob', spec => { spec.source.renderJobId = null })
  const refCamera = writeTamperedPoster('t-cam', spec => { spec.source.cameraId = 'other-cam' })
  const refCheckpoint = writeTamperedPoster('t-ckpt', null, null, fs => {
    const first = Object.keys(fs.sources)[0]
    fs.sources[first].checkpointSha256 = 'f'.repeat(64)
  })
  await expectRejected('bad-video', refVideo, 'SNAPSHOT_UNVERIFIED_SOURCE')
  await expectRejected('bad-unverified', refUnverified, 'SNAPSHOT_UNVERIFIED_SOURCE')
  await expectRejected('bad-missing-job', refMissingJob, 'SNAPSHOT_UNVERIFIED_SOURCE')
  await expectRejected('bad-camera', refCamera, 'SNAPSHOT_UNVERIFIED_SOURCE')
  await expectRejected('bad-checkpoint', refCheckpoint, 'SNAPSHOT_UNVERIFIED_SOURCE')

  // Duplicate poster in poster-manifest.json invalidates the whole index even if unselected.
  const validPmBytes = readFileSync(pmPath)
  const dupPm = JSON.parse(validPmBytes.toString('utf8'))
  dupPm.posters.push(dupPm.posters.find(item => item.posterId === 'trusted-v'))
  writeFileSync(pmPath, `${JSON.stringify(dupPm, null, 2)}\n`)
  await expectRejected('bad-dup-index', h.ref(trustedW), 'SNAPSHOT_METADATA_INVALID')
  writeFileSync(pmPath, validPmBytes)

  // Conflicting revision-manifest entry for a selected poster is refused.
  const validRmBytes = readFileSync(r2ManifestPath)
  const badRm = JSON.parse(validRmBytes.toString('utf8'))
  badRm.posters.find(item => item.posterId === 'trusted-v').sha256 = '0'.repeat(64)
  writeFileSync(r2ManifestPath, `${JSON.stringify(badRm, null, 2)}\n`)
  await expectRejected('bad-rev-manifest', h.ref(trustedV), 'SNAPSHOT_METADATA_INVALID')
  writeFileSync(r2ManifestPath, validRmBytes)
})

test('DSH tool plane (real Host, no Blender/LLM) runs verified still status, shared-copy compose, partial retry, A/B selection, polling, and restart retrieval', async t => {
  const h = await createSelectedPosterHarness(t)
  const plane = await composeToolPlane({
    studio: h.studio,
    services: {
      attachments: {
        async saveImage(input) {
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
    label: 'pr2-real-host-tool-plane',
    expectAtLeast: 21,
  })
  const execTool = (name, args) => plane.registered.get(name).execute(args, {})
  const pollUntilSettled = async (exportId, activeExec = execTool) => {
    for (let i = 0; i < 120; i++) {
      const polled = await activeExec('blender_job_status', { projectId: h.projectId, exportId })
      if (polled.data?.state !== 'preparing') return polled
      assert.ok(!/Download editable ZIP/.test(polled.text), 'preparing status must not surface a download link')
      await new Promise(resolve => setTimeout(resolve, 25))
    }
    throw new Error(`Timed out waiting for snapshot ${exportId}`)
  }

  // 1. Poll the verified still render job produced for r0002 (populate timestamps required by getJob).
  const jobJsonPath = join(h.dir, 'renders/render-0002/job.json')
  const jobJson = JSON.parse(readFileSync(jobJsonPath, 'utf8'))
  writeFileSync(jobJsonPath, `${JSON.stringify({
    ...jobJson,
    type: 'final-render',
    attempt: 1,
    expectedFrames: 1,
    completedFrames: [1],
    fps: 24,
    createdAt: 1734825600000,
    updatedAt: 1734825605000,
    finishedAt: 1734825605000,
  }, null, 2)}\n`)
  const stillStatus = await execTool('blender_job_status', { projectId: h.projectId, jobId: 'render-0002' })
  assert.equal(stillStatus.ok, true, JSON.stringify(stillStatus.data))
  assert.match(stillStatus.text, /delivery: still \(published, verified: yes\)/)
  assert.match(stillStatus.text, /still:\s+640x480, frame 1, camera camera-main, \d+ bytes, sha256 [a-f0-9]{64}/)

  // 2. Shared copy: two calls differing only in sizePreset (and posterId).
  const shared = {
    projectId: h.projectId,
    revision: 'r0002',
    renderJobId: 'render-0002',
    frame: 1,
    template: 'product-hero',
    headline: '暖光',
  }
  const v1Res = await execTool('blender_poster_compose', { ...shared, posterId: 'v1', sizePreset: 'poster-3x4' })
  const wRes = await execTool('blender_poster_compose', { ...shared, posterId: 'w', sizePreset: 'poster-16x9' })
  assert.equal(v1Res.ok, true)
  assert.equal(wRes.ok, true)
  const v1 = v1Res.data.poster
  const w = wRes.data.poster
  assert.match(v1.specDigest, /^[a-f0-9]{64}$/)
  assert.match(w.specDigest, /^[a-f0-9]{64}$/)
  assert.equal(v1Res.imageSource?.specDigest, v1.specDigest)
  assert.equal(wRes.imageSource?.specDigest, w.specDigest)
  assert.equal(v1.source?.kind, 'render-frame')
  assert.match(v1Res.text, new RegExp(`specDigest: ${v1.specDigest}`))
  assert.match(v1Res.text, /selection triple:/)
  assert.match(wRes.text, /source: render-frame render-0002 frame 1/)

  // 3. Export A (V1 + W), verify preparing hides link, poll to ready.
  const expARes = await execTool('blender_export', {
    projectId: h.projectId,
    revision: 'r0002',
    editable: { posterSelection: [h.ref(v1), h.ref(w)] },
  })
  assert.equal(expARes.ok, true)
  if (expARes.data.state === 'preparing') {
    assert.ok(!/Download editable ZIP/.test(expARes.text))
  }
  const readyA = expARes.data.state === 'ready' ? expARes : await pollUntilSettled(expARes.data.exportId)
  assert.equal(readyA.ok, true)
  assert.equal(readyA.data.state, 'ready')
  assert.deepEqual(readyA.data.includedPosters.map(item => item.posterId), ['v1', 'w'])
  assert.match(readyA.text, /Download editable ZIP/)
  assert.match(readyA.text, new RegExp(v1.specDigest))
  assert.match(readyA.text, new RegExp(w.specDigest))

  // 4. Simulate partial failure when saving V2, then retry only V2 without touching W.
  const failedV2 = await execTool('blender_poster_compose', {
    projectId: h.projectId,
    revision: 'r0002',
    renderJobId: 'render-0002',
    frame: 1,
    posterId: 'v2',
    template: 'product-hero',
    sizePreset: 'poster-3x4',
    headline: '   ',
  })
  assert.equal(failedV2.ok, false)
  const v2Res = await execTool('blender_poster_compose', { ...shared, posterId: 'v2', sizePreset: 'poster-3x4', headline: '夜读' })
  assert.equal(v2Res.ok, true)
  const v2 = v2Res.data.poster
  const listed = (await h.studio.listPosters({ projectId: h.projectId, revision: 'r0002' })).posters
  const wAfter = listed.find(item => item.posterId === 'w')
  assert.equal(wAfter.specDigest, w.specDigest)
  assert.equal(wAfter.sha256, w.sha256)

  // 5. Export B (V2 + W) in reverse order; retry in sorted order matches exportId and ZIP SHA.
  const expBRes = await execTool('blender_export', {
    projectId: h.projectId,
    revision: 'r0002',
    editable: { posterSelection: [h.ref(w), h.ref(v2)] },
  })
  assert.equal(expBRes.ok, true)
  const readyB = expBRes.data.state === 'ready' ? expBRes : await pollUntilSettled(expBRes.data.exportId)
  assert.equal(readyB.ok, true)
  assert.equal(readyB.data.state, 'ready')
  assert.deepEqual(readyB.data.posterSelection, [h.ref(v2), h.ref(w)])
  assert.deepEqual(readyB.data.includedPosters.map(item => item.posterId), ['v2', 'w'])
  const retryB = await execTool('blender_export', {
    projectId: h.projectId,
    revision: 'r0002',
    editable: { posterSelection: [h.ref(v2), h.ref(w)] },
  })
  assert.equal(retryB.ok, true)
  assert.equal(retryB.data.exportId, readyB.data.exportId)
  assert.equal(retryB.data.archive.sha256, readyB.data.archive.sha256)

  const entriesA = await readZipEntries(join(h.dir, 'exports', readyA.data.exportId, 'snapshot.zip'))
  const entriesB = await readZipEntries(join(h.dir, 'exports', readyB.data.exportId, 'snapshot.zip'))
  assert.deepEqual(
    [...entriesB.keys()].filter(name => name.startsWith('revisions/r0002/posters/')).sort(),
    [
      'revisions/r0002/posters/poster-manifest.json',
      'revisions/r0002/posters/v2.json',
      'revisions/r0002/posters/v2.png',
      'revisions/r0002/posters/w.json',
      'revisions/r0002/posters/w.png',
    ],
  )
  assert.deepEqual(entriesB.get('revisions/r0002/posters/w.png'), entriesA.get('revisions/r0002/posters/w.png'))
  assert.deepEqual(entriesB.get('revisions/r0002/posters/w.json'), entriesA.get('revisions/r0002/posters/w.json'))

  // 6. Legacy all-posters and no-poster flows remain intact through the tool plane.
  const allRes = await execTool('blender_export', {
    projectId: h.projectId,
    revision: 'r0002',
    editable: { includePosters: true },
  })
  const readyAll = allRes.data.state === 'ready' ? allRes : await pollUntilSettled(allRes.data.exportId)
  assert.equal(readyAll.ok, true)
  assert.match(readyAll.text, /not re-verified per poster/)
  const noneRes = await execTool('blender_export', {
    projectId: h.projectId,
    revision: 'r0002',
    editable: {},
  })
  const readyNone = noneRes.data.state === 'ready' ? noneRes : await pollUntilSettled(noneRes.data.exportId)
  assert.equal(readyNone.ok, true)
  const noneEntries = await readZipEntries(join(h.dir, 'exports', readyNone.data.exportId, 'snapshot.zip'))
  assert.equal([...noneEntries.keys()].some(name => name.includes('/posters/')), false)

  // 7. Overwriting V1 and restarting Host still retrieves historical A intact via blender_job_status.
  const overwrittenV1 = await execTool('blender_poster_compose', { ...shared, posterId: 'v1', sizePreset: 'poster-3x4', headline: '覆写标题' })
  assert.equal(overwrittenV1.ok, true)
  await assert.rejects(
    () => h.studio.openPoster({ projectId: h.projectId, posterId: 'v1', revision: 'r0002', sha256: v1.sha256 }),
    error => error.code === BlenderErrorCode.POSTER_NOT_FOUND,
  )
  const restarted = h.createStudio()
  t.after(() => restarted.editableSnapshots.dispose())
  const restartedPlane = await composeToolPlane({ studio: restarted, label: 'pr2-restarted-tool-plane', expectAtLeast: 21 })
  const fetchedA = await restartedPlane.registered.get('blender_job_status').execute({
    projectId: h.projectId,
    exportId: readyA.data.exportId,
  }, {})
  assert.equal(fetchedA.ok, true)
  assert.equal(fetchedA.data.state, 'ready')
  assert.deepEqual(fetchedA.data.includedPosters, readyA.data.includedPosters)
  assert.equal(fetchedA.data.archive.sha256, readyA.data.archive.sha256)

  // 8. Missing or malformed specDigest on older composePoster responses produces an explicit warning.
  const tinyPng = await makeTestPng(2, 2, { r: 20, g: 30, b: 40, alpha: 1 })
  const tinySha = sha256(tinyPng)
  for (const [label, extra] of [['missing', {}], ['malformed', { specDigest: 'NOT-HEX' }]]) {
    const mockPlane = await composeToolPlane({
      studio: {
        hostApiVersion: () => HOST_API_VERSION,
        composePoster: async req => ({
          projectId: req.projectId,
          revision: 'r0002',
          poster: {
            posterId: `legacy-${label}`,
            sizePreset: 'poster-3x4',
            width: 2,
            height: 2,
            path: `revisions/r0002/posters/legacy-${label}.png`,
            sha256: tinySha,
            bytes: tinyPng.length,
            source: { kind: 'preview', path: 'revisions/r0002/previews/p.png' },
            ...extra,
          },
          warnings: [],
        }),
        readArtifact: async ({ path }) => ({ path, contentType: 'image/png', bytes: tinyPng, size: tinyPng.length }),
      },
      services: {
        attachments: {
          async saveImage(input) {
            return { attachmentId: `att-${label}`, mediaType: 'image/png', bytes: input.data.byteLength, width: 2, height: 2, name: input.name }
          },
        },
      },
      label: `pr2-compose-digest-${label}`,
      expectAtLeast: 21,
    })
    const out = await mockPlane.registered.get('blender_poster_compose').execute({
      projectId: h.projectId, posterId: `legacy-${label}`, sizePreset: 'poster-3x4', headline: 'Test',
    }, {})
    assert.equal(out.ok, true)
    assert.equal(out.imageSource?.specDigest, undefined)
    assert.match(out.text, label === 'missing' ? /did not return a per-poster specDigest/ : /invalid specDigest/)
    assert.match(out.text, /editable\.posterSelection requires a verified still render-frame/)
  }
})
