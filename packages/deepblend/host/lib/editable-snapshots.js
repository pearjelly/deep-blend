/** Durable request/retry boundary for fixed-revision editable snapshots. */
import { createHash, randomUUID } from 'node:crypto'
import { lstat, mkdir, open, readdir, rename, rmdir, unlink } from 'node:fs/promises'
import { constants } from 'node:fs'
import { join } from 'node:path'
import { BlenderError, sceneSpecDigest } from '@deepblend/dsh-blender-contracts'
import { createEditableSnapshotArchive, openSnapshotFile, readSnapshotSource, snapshotRelativePath } from './editable-snapshot-archive.js'
import {
  SNAPSHOT_POSTER_SELECTION_VERSION,
  buildEditableSnapshotPlan,
  openVerifiedFrame,
  posterSelectionDigest,
  readPosterSet,
  readPosterSpec,
  readSelectedPosters,
  snapshotExportId,
  snapshotJson,
  snapshotRequest,
  validatePosterSelection,
} from './editable-snapshot-plan.js'
import { revisionPreviewSource } from './project-store.js'
import { assertProjectWriter, projectWriterState, withProjectWriter } from './project-writer.js'

// Shared across facade instances within a Host. Durable plans and publication
// remain authoritative across processes; request leases use fail-closed ownership recovery.
const active = new Map(), planning = new Map()
const fail = (code, message) => { throw new BlenderError(code, message) }
const keyFor = (root, exportId) => `${root}/${exportId}`
function errorFor(cause) {
  if (cause instanceof BlenderError) return cause
  const code = cause.code === 'ENOENT' ? 'SNAPSHOT_SOURCE_MISSING'
    : cause.code?.startsWith('SNAPSHOT_') ? cause.code : 'SNAPSHOT_IO'
  return new BlenderError(code, cause.message ?? 'Editable snapshot preparation failed.')
}
function exportIdentifier(value) {
  if (!/^snapshot-[a-f0-9]{40}$/.test(value ?? '')) fail('SNAPSHOT_REQUEST_INVALID', 'Invalid editable snapshot id.')
  return value
}
async function directory(root, relative, create = false) {
  let path = root
  for (const part of snapshotRelativePath(relative).split('/')) {
    path = join(path, part)
    if (create) await mkdir(path, { mode: 0o700 }).catch(error => { if (error.code !== 'EEXIST') throw error })
    const stat = await lstat(path)
    if (!stat.isDirectory() || stat.isSymbolicLink()) fail('SNAPSHOT_PATH_INVALID', 'Export storage must contain only real project directories.')
  }
  return path
}
async function writeJson(root, relative, value, beforeCommit) {
  const parts = snapshotRelativePath(relative).split('/'), name = parts.pop(), parent = await directory(root, parts.join('/'))
  const temporary = join(parent, `.write-${randomUUID()}`)
  const handle = await open(temporary, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0), 0o600)
  let identity, committed = false, closed = false
  try {
    identity = await handle.stat({ bigint: true })
    await handle.writeFile(`${JSON.stringify(value, null, 2)}\n`); await handle.sync()
    await handle.close(); closed = true
    await directory(root, parts.join('/'))
    beforeCommit?.()
    await rename(temporary, join(parent, name)); committed = true
  } finally {
    if (!closed) await handle.close().catch(() => {})
    if (!committed && identity) await (async () => {
      await directory(root, parts.join('/'))
      const current = await lstat(temporary, { bigint: true })
      if (current.isFile() && !current.isSymbolicLink() && current.dev === identity.dev && current.ino === identity.ino) await unlink(temporary)
    })().catch(() => {})
  }
}
const requestPath = exportId => `export-requests/${exportId}`
async function cleanFailedPayload(root, exportId, cause) {
  if (typeof cause?.failureDirectory !== 'string'
    || !new RegExp(`^exports/\\.preparing-${exportId}-[a-f0-9-]{36}$`).test(cause.failureDirectory)) return
  const matches = (stat, expected) => stat.isDirectory() && !stat.isSymbolicLink() && expected
    && String(stat.dev) === expected.dev && String(stat.ino) === expected.ino
  const check = async () => {
    if (!matches(await lstat(root, { bigint: true }), cause.failureRootIdentity)) return false
    await directory(root, cause.failureDirectory)
    return matches(await lstat(join(root, cause.failureDirectory), { bigint: true }), cause.failureIdentity)
  }
  if (!await check()) return
  let failed
  try { failed = (await snapshotJson(root, `${cause.failureDirectory}/failed.json`, 65536)).value }
  catch (error) { if (error.code !== 'ENOENT') return }
  // ENOSPC may have prevented the small failure receipt. The current thrown
  // error still carries the identities of this owned attempt, after FD close.
  if (failed && (failed.state !== 'failed' || failed.exportId !== exportId || failed.code !== cause.code)) return
  try { await lstat(join(root, cause.failureDirectory, 'ready.json')); return } catch (error) { if (error.code !== 'ENOENT') return }
  for (const name of ['snapshot.zip', 'file-manifest.json']) {
    if (!await check()) return
    const path = join(root, cause.failureDirectory, name)
    const stat = await lstat(path).catch(error => { if (error.code === 'ENOENT') return null; throw error })
    if (stat && (!stat.isFile() || stat.isSymbolicLink())) return false
    if (stat) await unlink(path)
  }
  if (!failed && await check()) await writeJson(root, `${cause.failureDirectory}/failed.json`, {
    state: 'failed', exportId, code: cause.code, message: cause.message, partialPayloadRemoved: true,
  }).catch(() => {})
  return true
}
const identityKeys = ['dev', 'ino', 'size', 'mtimeNs', 'ctimeNs']
const SHA_RE = /^[a-f0-9]{64}$/
const selectedPosterReceiptItem = item => ({
  posterId: item.posterId,
  headline: item.headline,
  sizePreset: item.sizePreset,
  width: item.width,
  height: item.height,
  sha256: item.sha256,
  specDigest: item.specDigest,
  renderJobId: item.renderJobId,
  frame: item.frame,
})
function assertPlanPosterSelection(plan) {
  const selection = plan.request.posterSelection
  if (!selection) {
    if (plan.posterSelectionDigest !== undefined
      || plan.summary?.posterSelection !== undefined
      || plan.summary?.posterSelectionDigest !== undefined
      || plan.summary?.posterSelectionMode !== undefined)
      fail('SNAPSHOT_METADATA_INVALID', 'The saved snapshot plan contains unexpected poster selection metadata.')
    return
  }
  const expectedDigest = posterSelectionDigest(plan.request)
  if (plan.posterSelectionDigest !== undefined && plan.posterSelectionDigest !== expectedDigest)
    fail('SNAPSHOT_METADATA_INVALID', 'The saved snapshot plan posterSelectionDigest does not match its request.')
  if (plan.schemaVersion !== 'deepblend.snapshot-plan/v1') return
  const summary = plan.summary
  const included = summary?.includedPosters
  if (summary?.posterSelectionMode !== SNAPSHOT_POSTER_SELECTION_VERSION
    || summary?.posterSelectionDigest !== expectedDigest
    || JSON.stringify(summary?.posterSelection) !== JSON.stringify(selection)
    || !Array.isArray(included) || included.length !== selection.length)
    fail('SNAPSHOT_METADATA_INVALID', 'The frozen snapshot plan does not match the selected poster request.')
  const prefix = `revisions/${plan.request.revision}/posters`
  const byPath = new Map(plan.files.map(file => [file.path, file]))
  const posterManifestPath = `${prefix}/poster-manifest.json`
  const allowedPaths = new Set([posterManifestPath])
  if (byPath.get(posterManifestPath)?.sourceType !== 'derived-poster-manifest')
    fail('SNAPSHOT_METADATA_INVALID', 'The frozen selected-poster plan is missing its derived poster manifest.')
  for (let index = 0; index < selection.length; index++) {
    const wanted = selection[index]
    const item = included[index]
    const pngPath = `${prefix}/${wanted.posterId}.png`
    const specPath = `${prefix}/${wanted.posterId}.json`
    const pngFile = byPath.get(pngPath)
    const specFile = byPath.get(specPath)
    if (!item || item.posterId !== wanted.posterId || item.specDigest !== wanted.specDigest || item.sha256 !== wanted.sha256
      || item.path !== pngPath || item.specPath !== specPath
      || typeof item.headline !== 'string' || !item.headline.length
      || typeof item.sizePreset !== 'string' || !item.sizePreset.length
      || !Number.isSafeInteger(item.width) || item.width <= 0
      || !Number.isSafeInteger(item.height) || item.height <= 0
      || typeof item.renderJobId !== 'string' || !item.renderJobId.length
      || !Number.isSafeInteger(item.frame) || item.frame < 1
      || pngFile?.sourceType !== 'poster-image' || pngFile?.sha256 !== wanted.sha256
      || specFile?.sourceType !== 'poster-spec')
      fail('SNAPSHOT_METADATA_INVALID', 'The frozen selected-poster inventory does not match the request plan.')
    allowedPaths.add(pngPath)
    allowedPaths.add(specPath)
  }
  for (const memberPath of byPath.keys()) {
    if (memberPath.startsWith(`${prefix}/`) && !allowedPaths.has(memberPath))
      fail('SNAPSHOT_METADATA_INVALID', 'The frozen selected-poster plan contains unexpected poster files.')
  }
}
async function assertPinnedFilesUnchanged(root, files, signal) {
  for (const file of files) {
    if (signal?.aborted) fail('SNAPSHOT_CANCELLED', 'Snapshot planning was cancelled.')
    const parts = snapshotRelativePath(file.sourcePath).split('/')
    let current = root
    for (let index = 0; index < parts.length; index++) {
      current = join(current, parts[index])
      const stats = await lstat(current, { bigint: true })
      const isDir = index < parts.length - 1
      if (stats.isSymbolicLink() || (isDir ? !stats.isDirectory() : !stats.isFile()))
        fail('SNAPSHOT_PATH_INVALID', `Snapshot path ${file.sourcePath} must not contain links or special files.`)
      if (!isDir && !identityKeys.every(key => String(stats[key]) === file.identity?.[key]))
        fail('SNAPSHOT_SOURCE_CHANGED', `Selected source ${file.sourcePath} changed before freezing the snapshot plan.`)
    }
  }
}
const statusBase = plan => ({ exportId: plan.exportId, projectId: plan.request.projectId, revision: plan.request.revision,
  storeIdentity: plan.storeIdentity,
  planFrozen: plan.schemaVersion === 'deepblend.snapshot-plan/v1',
  videoJobId: plan.request.videoJobId, requestId: plan.request.requestId, createdAt: plan.createdAt,
  ...(plan.request.imageJobIds?.length ? { imageJobIds: plan.request.imageJobIds } : {}),
  ...(plan.request.preview ? { preview: plan.request.preview } : {}),
  ...(plan.request.posterSelection ? {
    posterSelection: plan.request.posterSelection,
    posterSelectionDigest: posterSelectionDigest(plan.request),
  } : {}),
  ...(plan.request.includePosters ? { includePosters: true } : {}),
  ...(plan.request.posterDigest ? { posterDigest: plan.request.posterDigest } : {}),
  totalBytes: plan.files.reduce((sum, file) => sum + file.bytes, 0) })

export class EditableSnapshots {
  constructor(store, { archive = createEditableSnapshotArchive, planner = buildEditableSnapshotPlan } = {}) {
    this.store = store; this.archive = archive; this.planner = planner
    this.storeIdentity = createHash('sha256').update(JSON.stringify([store.projectsRoot, store.workspaceRoot])).digest('hex')
    this.disposed = false; this.pending = new Set(); this.controller = new AbortController()
  }
  assertStore(expected) {
    if (expected !== undefined && expected !== this.storeIdentity) fail('SNAPSHOT_STORE_CHANGED', 'The project store changed. Refresh the workbench before preparing or downloading a snapshot.')
  }
  root(projectId) { this.store.readRecord(projectId); return this.store.projectDirectory(projectId) }
  async readPlan(projectId, exportId) {
    exportIdentifier(exportId)
    const root = this.root(projectId)
    let plan
    try {
      try { plan = (await snapshotJson(root, `${requestPath(exportId)}/plan.json`, 32 * 1024 ** 2)).value }
      catch (error) {
        if (error.code !== 'ENOENT') throw error
        plan = (await snapshotJson(root, `${requestPath(exportId)}/request.json`, 65536)).value
      }
    }
    catch (error) { if (error.code === 'ENOENT') fail('SNAPSHOT_NOT_FOUND', 'This project has no such editable snapshot request.'); throw errorFor(error) }
    if (!['deepblend.snapshot-plan/v1', 'deepblend.snapshot-request/v1'].includes(plan.schemaVersion) || plan.exportId !== exportId || plan.request?.projectId !== projectId
      || snapshotExportId(plan.request.requestId) !== exportId || !Array.isArray(plan.files)
      || plan.schemaVersion === 'deepblend.snapshot-plan/v1' && !plan.files.length)
      fail('SNAPSHOT_METADATA_INVALID', 'The saved snapshot plan is invalid.')
    snapshotRequest(plan.request)
    assertPlanPosterSelection(plan)
    plan.storeIdentity = this.storeIdentity
    return { root, plan }
  }
  async verifySelectedPosterFreshness(root, plan, signal, { checkPinnedImages = false } = {}) {
    try {
      const revision = plan.request.revision
      const spec = (await snapshotJson(root, `revisions/${revision}/scene-spec.json`, 8 * 1024 ** 2, signal)).value
      const revisionManifest = (await snapshotJson(root, `revisions/${revision}/revision-manifest.json`, 8 * 1024 ** 2, signal)).value
      const specDigest = sceneSpecDigest(spec)
      const nativeSha256 = plan.summary?.native?.sha256
      if (plan.summary?.sceneSpecDigest !== specDigest || !SHA_RE.test(nativeSha256 ?? ''))
        fail('SNAPSHOT_REVISION_MISMATCH', 'The saved revision no longer matches the selected snapshot scene.')
      await readSelectedPosters(root, plan.request, {
        specDigest, nativeSha256, revisionManifest, snapshots: this, signal,
      })
      if (checkPinnedImages) {
        const imageFiles = plan.files.filter(file => file.sourceType === 'poster-image')
        await assertPinnedFilesUnchanged(root, imageFiles, signal)
      }
    } catch (error) { throw errorFor(error) }
  }
  async verifyPosterSetFreshness(root, request, signal) {
    try {
      const { posters } = await readPosterSet(root, request, signal)
      for (const item of posters) {
        await readPosterSpec(root, item, signal)
        await readSnapshotSource(root, item.output.path, { expected: item.output, signal })
      }
      await readPosterSet(root, request, signal)
    } catch (error) { throw errorFor(error) }
  }
  async ready(root, plan) {
    if (plan.schemaVersion !== 'deepblend.snapshot-plan/v1') return null
    let receipt
    try { receipt = (await snapshotJson(root, `exports/${plan.exportId}/ready.json`, 65536)).value }
    catch (error) { if (error.code === 'ENOENT') return null; throw errorFor(error) }
    if (receipt.schemaVersion !== 'deepblend.snapshot-archive/v1' || receipt.state !== 'ready' || receipt.exportId !== plan.exportId
      || receipt.archive?.path !== `exports/${plan.exportId}/snapshot.zip`
      || !/^[a-f0-9]{64}$/.test(receipt.archive?.sha256 ?? '') || !Number.isSafeInteger(receipt.archive?.bytes) || receipt.archive.bytes < 1
      || receipt.manifest?.path !== 'file-manifest.json' || receipt.fileCount !== plan.files.length)
      fail('SNAPSHOT_METADATA_INVALID', 'The published snapshot receipt is invalid.')
    const manifest = await readSnapshotSource(root, `exports/${plan.exportId}/file-manifest.json`, { collect: true, maxBytes: 8 * 1024 ** 2, expected: receipt.manifest })
    const files = JSON.parse(manifest.contents.toString('utf8'))
    const expected = plan.files.map(file => ({ path: file.path, bytes: file.bytes, sha256: file.sha256, source: { type: file.sourceType, path: file.sourcePath } }))
    if (JSON.stringify(files.files) !== JSON.stringify(expected) || files.totalBytes !== statusBase(plan).totalBytes)
      fail('SNAPSHOT_METADATA_INVALID', 'The published snapshot does not match the saved request plan.')
    return { ...statusBase(plan), state: 'ready', phase: 'ready', writtenBytes: files.totalBytes, verifiedBytes: files.totalBytes,
      ...(plan.request.posterSelection ? { includedPosters: plan.summary.includedPosters.map(selectedPosterReceiptItem) } : {}),
      archive: { bytes: receipt.archive.bytes, sha256: receipt.archive.sha256 },
      downloadUrl: `/deepblend/projects/${encodeURIComponent(plan.request.projectId)}/editable-snapshots/${plan.exportId}/download?storeIdentity=${this.storeIdentity}` }
  }
  async get({ projectId, exportId }) {
    const { root, plan } = await this.readPlan(projectId, exportId)
    const ready = await this.ready(root, plan)
    if (ready) return ready
    const running = active.get(keyFor(root, exportId))
    if (running) {
      if (running.status.state !== 'preparing') { await running.promise; return this.get({ projectId, exportId }) }
      return { ...running.status }
    }
    let receipt
    try { receipt = (await snapshotJson(root, `${requestPath(exportId)}/status.json`, 65536)).value }
    catch (error) { if (error.code !== 'ENOENT') throw errorFor(error) }
    if (receipt && ['exportId', 'projectId', 'revision', 'videoJobId', 'requestId'].some(field => receipt[field] !== statusBase(plan)[field]))
      fail('SNAPSHOT_METADATA_INVALID', 'The saved preparation status does not match its fixed plan.')
    if (receipt && JSON.stringify(receipt.imageJobIds ?? []) !== JSON.stringify(plan.request.imageJobIds ?? []))
      fail('SNAPSHOT_METADATA_INVALID', 'The saved image selection does not match its fixed plan.')
    if (receipt && JSON.stringify(receipt.preview) !== JSON.stringify(plan.request.preview))
      fail('SNAPSHOT_METADATA_INVALID', 'The saved preview selection does not match its fixed plan.')
    if (receipt && Boolean(receipt.includePosters) !== Boolean(plan.request.includePosters))
      fail('SNAPSHOT_METADATA_INVALID', 'The saved poster selection does not match its fixed plan.')
    const expectedSelection = plan.request.posterSelection
    const expectedSelectionDigest = expectedSelection ? posterSelectionDigest(plan.request) : undefined
    if (receipt && (receipt.posterSelection !== undefined || expectedSelection !== undefined)
      && JSON.stringify(receipt.posterSelection) !== JSON.stringify(expectedSelection))
      fail('SNAPSHOT_METADATA_INVALID', 'The saved posterSelection does not match its fixed plan.')
    if (receipt && (receipt.posterSelectionDigest !== undefined || expectedSelectionDigest !== undefined)
      && receipt.posterSelectionDigest !== expectedSelectionDigest)
      fail('SNAPSHOT_METADATA_INVALID', 'The saved posterSelectionDigest does not match its fixed plan.')
    const progress = receipt ? { phase: receipt.phase, writtenBytes: receipt.writtenBytes, verifiedBytes: receipt.verifiedBytes,
      ...(receipt.failureDirectory ? { failureDirectory: receipt.failureDirectory, partialPayloadRemoved: receipt.partialPayloadRemoved === true } : {}) } : {}
    const ownership = projectWriterState(join(root, requestPath(exportId)), this.store.workspaceRoot)
    if (ownership === 'held') return { ...statusBase(plan), ...progress, state: 'preparing' }
    if (ownership === 'unknown') return { ...statusBase(plan), ...progress, state: 'failed', error: {
      code: 'SNAPSHOT_OWNER_UNVERIFIED', message: 'Snapshot writer ownership cannot be verified. Inspect its writer lease only after all Hosts have stopped.' } }
    if (['failed', 'cancelled'].includes(receipt?.state)) return { ...statusBase(plan), ...progress, state: receipt.state, error: receipt.error }
    return { ...statusBase(plan), state: 'failed', phase: 'interrupted', error: {
      code: 'SNAPSHOT_INTERRUPTED', message: 'Preparation stopped before publication. Repeat the original request to resume the fixed plan.' } }
  }
  async createForAgent(options) {
    const input = options ?? {}
    const { projectId, revision, includePreview = false, cameraId, includePosters, posterSelection } = input
    const hasPosterSelection = Object.hasOwn(input, 'posterSelection')
    const hasIncludePosters = Object.hasOwn(input, 'includePosters')
    const hasPosterDigest = Object.hasOwn(input, 'posterDigest')
    if (hasPosterSelection) {
      if (hasIncludePosters || hasPosterDigest)
        fail('SNAPSHOT_REQUEST_INVALID', 'posterSelection cannot be combined with includePosters or posterDigest.')
      if (typeof revision !== 'string' || !/^r[0-9]{4,}$/.test(revision) || Number(revision.slice(1)) < 1)
        fail('SNAPSHOT_REQUEST_INVALID', 'Select an explicit saved revision for posterSelection.')
      if (typeof projectId !== 'string' || projectId.length === 0)
        fail('SNAPSHOT_REQUEST_INVALID', 'projectId is required.')
      const normalizedSelection = validatePosterSelection(posterSelection, revision)
      let preview
      if (includePreview || cameraId !== undefined) {
        const manifest = this.store.readRevisionManifest(projectId, revision)
        const saved = Array.isArray(manifest?.previews) ? manifest.previews : []
        const asset = saved.findLast(item => {
          if (item?.kind !== 'preview' || item.mime !== 'image/png'
            || typeof item.path !== 'string' || !item.path.startsWith(`revisions/${revision}/previews/`)
            || !SHA_RE.test(item.sha256 ?? '')
            || (cameraId !== undefined && item.cameraId !== cameraId)) return false
          const source = revisionPreviewSource(item, revision, manifest.digest)
          return source.sourceRevision === revision && source.sourceDigest === manifest.digest
        })
        if (!asset) fail('SNAPSHOT_PREVIEW_CONFLICT', 'There is no matching saved PNG for the selected revision.')
        preview = { path: asset.path, sha256: asset.sha256 }
      }
      const selectionDigest = posterSelectionDigest({ projectId, revision, posterSelection: normalizedSelection })
      const identity = JSON.stringify([SNAPSHOT_POSTER_SELECTION_VERSION, revision, selectionDigest, preview ?? null])
      const requestId = `agent-${createHash('sha256').update(identity).digest('hex')}`
      return this.create({
        projectId,
        requestId,
        revision,
        ...(preview ? { preview } : {}),
        posterSelection: normalizedSelection,
      })
    }
    const useAllPosters = includePosters === true
    const selectedRevision = revision ?? this.store.currentRevision(projectId)
    let preview
    if (includePreview || cameraId !== undefined) {
      const manifest = this.store.readRevisionManifest(projectId, selectedRevision)
      const saved = Array.isArray(manifest?.previews) ? manifest.previews : []
      const asset = saved.findLast(item => {
        if (item?.kind !== 'preview' || item.mime !== 'image/png'
          || typeof item.path !== 'string' || !item.path.startsWith(`revisions/${selectedRevision}/previews/`)
          || !SHA_RE.test(item.sha256 ?? '')
          || (cameraId !== undefined && item.cameraId !== cameraId)) return false
        const source = revisionPreviewSource(item, selectedRevision, manifest.digest)
        return source.sourceRevision === selectedRevision && source.sourceDigest === manifest.digest
      })
      if (!asset) fail('SNAPSHOT_PREVIEW_CONFLICT', 'There is no matching saved PNG for the selected revision.')
      preview = { path: asset.path, sha256: asset.sha256 }
    }
    let posterDigest
    if (useAllPosters) {
      this.store.revisionDirectory(projectId, selectedRevision)
      try {
        posterDigest = (await readPosterSet(this.root(projectId), { projectId, revision: selectedRevision })).digest
      } catch (error) { throw errorFor(error) }
    }
    const identity = useAllPosters ? JSON.stringify([selectedRevision, preview, true, posterDigest]) : JSON.stringify([selectedRevision, preview])
    const requestId = `agent-${createHash('sha256').update(identity).digest('hex')}`
    return this.create({
      projectId,
      requestId,
      revision: selectedRevision,
      ...(preview ? { preview } : {}),
      ...(useAllPosters ? { includePosters: true, posterDigest } : {}),
    })
  }
  async create(input) {
    this.assertStore(input?.expectedStoreIdentity)
    if (this.disposed) fail('SNAPSHOT_CANCELLED', 'The snapshot Host is stopping.')
    const request = snapshotRequest(input), root = this.root(request.projectId), exportId = snapshotExportId(request.requestId)
    const key = keyFor(root, exportId)
    if (!planning.has(key)) {
      const operation = this.prepare(root, request, exportId)
      planning.set(key, operation)
      this.pending.add(operation)
      operation.finally(() => this.pending.delete(operation)).catch(() => {})
      operation.finally(() => { if (planning.get(key) === operation) planning.delete(key) }).catch(() => {})
    }
    const plan = await planning.get(key)
    if (this.disposed) fail('SNAPSHOT_CANCELLED', 'The snapshot Host stopped before preparation could start.')
    if (JSON.stringify(plan.request) !== JSON.stringify(request)) fail('SNAPSHOT_REQUEST_CONFLICT', 'This request id already names a different revision or media selection.')
    const ready = await this.ready(root, plan)
    if (ready) {
      // New export intents must still describe the current files. Explicit
      // receipt reads (get/open) deliberately never touch mutable project data.
      if (request.posterSelection) await this.verifySelectedPosterFreshness(root, plan)
      else if (request.posterDigest) await this.verifyPosterSetFreshness(root, request)
      return ready
    }
    if (!active.has(key)) this.launch(root, plan)
    return { ...active.get(key).status }
  }
  async prepare(root, request, exportId) {
    try { return (await this.readPlan(request.projectId, exportId)).plan }
    catch (error) { if (error.code !== 'SNAPSHOT_NOT_FOUND') throw error }
    await directory(root, 'export-requests', true)
    const temporary = `export-requests/.planning-${exportId}-${randomUUID()}`
    await directory(root, temporary, true)
    try {
      const plan = { schemaVersion: 'deepblend.snapshot-request/v1', request, exportId, createdAt: new Date().toISOString(),
        storeIdentity: this.storeIdentity, files: [] }
      await writeJson(root, `${temporary}/request.json`, plan)
      await directory(root, temporary)
      try { await rename(join(root, temporary), join(root, requestPath(exportId))) }
      catch (error) {
        if (!['EEXIST', 'ENOTEMPTY', 'EPERM'].includes(error.code)) throw error
        return (await this.readPlan(request.projectId, exportId)).plan
      }
      return plan
    } catch (cause) {
      const error = errorFor(cause)
      await writeJson(root, `${temporary}/failure.json`, { code: error.code, message: error.message }).catch(() => {})
      throw error
    }
  }
  launch(root, plan) {
    const key = keyFor(root, plan.exportId), controller = new AbortController()
    const running = { owner: this, controller, status: { ...statusBase(plan), state: 'preparing',
      phase: plan.schemaVersion === 'deepblend.snapshot-plan/v1' ? 'preparing' : 'planning', writtenBytes: 0, verifiedBytes: 0 }, promise: null }
    const leaseDirectory = join(root, requestPath(plan.exportId))
    const writeStatus = value => { assertProjectWriter(leaseDirectory); return writeJson(root, `${requestPath(plan.exportId)}/status.json`, value, () => assertProjectWriter(leaseDirectory)) }
    try { running.promise = withProjectWriter(leaseDirectory, this.store.workspaceRoot, () => {
      active.set(key, running)
      return (async () => {
      let checkpoint = Promise.resolve(), lastCheckpoint = 0, planningDirectory = null, planningIdentity = null, frozen = plan.schemaVersion === 'deepblend.snapshot-plan/v1', readyFreshnessFailed = false
      try {
        // The lease-free read in create() may have raced a previous owner.
        // Re-read after acquisition: a frozen plan can never be replanned.
        const latest = (await this.readPlan(plan.request.projectId, plan.exportId)).plan
        if (JSON.stringify(latest.request) !== JSON.stringify(plan.request)) fail('SNAPSHOT_REQUEST_CONFLICT', 'The saved snapshot request changed before its writer was acquired.')
        plan = latest; frozen = plan.schemaVersion === 'deepblend.snapshot-plan/v1'
        const alreadyReady = await this.ready(root, plan)
        if (alreadyReady) {
          if (plan.request.posterSelection) {
            try { await this.verifySelectedPosterFreshness(root, plan, controller.signal) }
            catch (error) { readyFreshnessFailed = true; throw error }
          } else if (plan.request.posterDigest) {
            try { await this.verifyPosterSetFreshness(root, plan.request, controller.signal) }
            catch (error) { readyFreshnessFailed = true; throw error }
          }
          running.status = alreadyReady; return
        }
        running.status = { ...statusBase(plan), state: 'preparing', phase: frozen ? 'preparing' : 'planning', writtenBytes: 0, verifiedBytes: 0 }
        await writeStatus({ ...running.status, updatedAt: Date.now() })
        if (!frozen) {
          planningDirectory = `${requestPath(plan.exportId)}/.planning-${randomUUID()}`
          await directory(root, planningDirectory, true)
          planningIdentity = await lstat(join(root, planningDirectory), { bigint: true })
          const prepared = await this.planner({ store: this.store, request: plan.request, exportId: plan.exportId,
            temporaryDirectory: planningDirectory, signal: controller.signal, snapshots: this })
          prepared.createdAt = plan.createdAt; prepared.storeIdentity = this.storeIdentity
          if (plan.request.posterSelection) {
            // Re-verify selected records and commit the frozen plan inside a
            // short revision artifact critical section so archiving never blocks the gallery.
            try {
              await this.store.withRevisionArtifacts(plan.request.projectId, plan.request.revision, async () => {
                await this.verifySelectedPosterFreshness(root, prepared, controller.signal, { checkPinnedImages: true })
                if (controller.signal.aborted) throw new BlenderError('SNAPSHOT_CANCELLED', 'Snapshot planning was cancelled.')
                assertProjectWriter(leaseDirectory)
                await writeJson(root, `${requestPath(plan.exportId)}/plan.json`, prepared, () => assertProjectWriter(leaseDirectory))
                plan = prepared; frozen = true
              }, { signal: controller.signal })
            } catch (cause) {
              if (cause.code === 'BLENDER_ABORTED' && controller.signal.aborted)
                fail('SNAPSHOT_CANCELLED', 'Snapshot planning was cancelled.')
              if (cause.code === 'REVISION_CONFLICT')
                fail('SNAPSHOT_BUSY', 'Revision artifacts are busy; retry this snapshot request after publication finishes.')
              throw cause
            }
          } else {
            // The planner may have awaited large assets while posters changed.
            // Refuse a stale set before freezing the immutable request.
            if (plan.request.posterDigest) await readPosterSet(root, plan.request, controller.signal)
            if (controller.signal.aborted) throw new BlenderError('SNAPSHOT_CANCELLED', 'Snapshot planning was cancelled.')
            assertProjectWriter(leaseDirectory)
            await writeJson(root, `${requestPath(plan.exportId)}/plan.json`, prepared, () => assertProjectWriter(leaseDirectory))
            plan = prepared; frozen = true
          }
          running.status = { ...statusBase(plan), state: 'preparing', phase: 'preparing', writtenBytes: 0, verifiedBytes: 0 }
        }
        await this.archive({ projectRoot: root, exportId: plan.exportId, files: plan.files, signal: controller.signal,
          onProgress: progress => {
            assertProjectWriter(leaseDirectory)
            running.status = { ...running.status, ...progress }
            if (Date.now() - lastCheckpoint > 2000) {
              lastCheckpoint = Date.now()
              const receipt = { ...running.status, updatedAt: lastCheckpoint }
              checkpoint = checkpoint.then(() => writeStatus(receipt)).catch(() => {})
            }
          } })
        running.status = await this.ready(root, plan)
      } catch (cause) {
        // The archive promise closes all its FDs before rejecting. Delete only
        // this attempt's known payload, after matching the retained directory
        // and root identities; never scan or remove crash/unknown attempts.
        const partialPayloadRemoved = await cleanFailedPayload(root, plan.exportId, cause).catch(() => false)
        // Another process may have won the non-overwriting publication race.
        const ready = readyFreshnessFailed ? null : await this.ready(root, plan).catch(() => null)
        if (ready && plan.request.posterSelection) {
          try { await this.verifySelectedPosterFreshness(root, plan, controller.signal); running.status = ready }
          catch (freshnessError) {
            const error = errorFor(freshnessError)
            running.status = { ...running.status, state: error.code === 'SNAPSHOT_CANCELLED' ? 'cancelled' : 'failed',
              error: { code: error.code, message: error.message } }
          }
        } else if (ready && plan.request.posterDigest) {
          try { await this.verifyPosterSetFreshness(root, plan.request, controller.signal); running.status = ready }
          catch (freshnessError) {
            const error = errorFor(freshnessError)
            running.status = { ...running.status, state: error.code === 'SNAPSHOT_CANCELLED' ? 'cancelled' : 'failed',
              error: { code: error.code, message: error.message } }
          }
        } else if (ready) running.status = ready
        else {
          const error = errorFor(cause)
          running.status = { ...running.status, state: error.code === 'SNAPSHOT_CANCELLED' ? 'cancelled' : 'failed',
            error: { code: error.code, message: error.message }, ...(cause.failureDirectory ? {
              failureDirectory: cause.failureDirectory, partialPayloadRemoved: partialPayloadRemoved === true,
            } : {}) }
        }
      } finally {
        await checkpoint
        if (planningDirectory && !frozen) {
          // Only this attempt's flat metadata directory is disposable. A
          // committed plan keeps its pinned generated sources for every retry.
          await (async () => {
            assertProjectWriter(leaseDirectory)
            await directory(root, planningDirectory)
            const stat = await lstat(join(root, planningDirectory), { bigint: true })
            if (stat.dev !== planningIdentity.dev || stat.ino !== planningIdentity.ino) return
            const children = []
            for (const name of await readdir(join(root, planningDirectory))) {
              if (!/^\d+\.json$/.test(name)) return
              const child = await lstat(join(root, planningDirectory, name), { bigint: true })
              if (!child.isFile() || child.isSymbolicLink()) return
              children.push({ name, dev: child.dev, ino: child.ino })
            }
            for (const child of children) {
              const current = await lstat(join(root, planningDirectory, child.name), { bigint: true })
              const parent = await lstat(join(root, planningDirectory), { bigint: true })
              if (parent.dev !== planningIdentity.dev || parent.ino !== planningIdentity.ino || current.dev !== child.dev || current.ino !== child.ino || !current.isFile()) return
              await unlink(join(root, planningDirectory, child.name))
            }
            await rmdir(join(root, planningDirectory))
          })().catch(() => {})
        }
        await Promise.resolve().then(() => writeStatus(running.status)).catch(() => {})
        if (active.get(key) === running) active.delete(key)
      }
      })()
    }); running.promise.catch(() => {}) } catch (cause) {
      if (cause.code === 'REVISION_CONFLICT') fail('SNAPSHOT_BUSY', 'Another Host owns this snapshot request, or its writer ownership requires inspection. Retry after that writer finishes.')
      throw errorFor(cause)
    }
  }
  async cancel({ projectId, exportId, expectedStoreIdentity }) {
    this.assertStore(expectedStoreIdentity)
    const { root, plan } = await this.readPlan(projectId, exportId)
    const ready = await this.ready(root, plan)
    if (ready) return ready
    const running = active.get(keyFor(root, exportId))
    if (running) { running.controller.abort(); await running.promise }
    else {
      try {
        await withProjectWriter(join(root, requestPath(exportId)), this.store.workspaceRoot, async () => {
          const status = await this.get({ projectId, exportId })
          await writeJson(root, `${requestPath(exportId)}/status.json`, { ...status, state: 'cancelled', error: { code: 'SNAPSHOT_CANCELLED', message: 'Snapshot preparation was cancelled.' } },
            () => assertProjectWriter(join(root, requestPath(exportId))))
        })
      } catch (cause) {
        if (cause.code === 'REVISION_CONFLICT') fail('SNAPSHOT_BUSY', 'Another Host owns this request; cancel it from that Host, or retry after it finishes.')
        throw errorFor(cause)
      }
    }
    return this.get({ projectId, exportId })
  }
  async open({ projectId, exportId, signal, expectedStoreIdentity }) {
    this.assertStore(expectedStoreIdentity)
    const { root, plan } = await this.readPlan(projectId, exportId), status = await this.ready(root, plan)
    if (!status) fail('SNAPSHOT_NOT_READY', 'This snapshot is not ready to download.')
    try {
      const file = await openSnapshotFile(root, `exports/${exportId}/snapshot.zip`, status.archive, { signal })
      return { ...file, filename: `${exportId}.zip`, contentType: 'application/zip' }
    } catch (error) { throw errorFor(error) }
  }
  /** Open the immutable, job-specific video, never the mutable output/final.mp4. */
  async openVideo({ projectId, jobId, revision, sha256, expectedStoreIdentity, signal }) {
    if (!/^[a-f0-9]{64}$/.test(expectedStoreIdentity ?? '') || !/^[a-f0-9]{64}$/.test(sha256 ?? '')
      || !/^r[0-9]{4,}$/.test(revision ?? '') || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/.test(jobId ?? ''))
      fail('SNAPSHOT_REQUEST_INVALID', 'A video download requires the displayed project store, revision, job and SHA256.')
    this.assertStore(expectedStoreIdentity)
    const root = this.root(projectId)
    try {
      const job = (await snapshotJson(root, `renders/${jobId}/job.json`, 8 * 1024 ** 2, signal)).value
      const manifest = (await snapshotJson(root, `renders/${jobId}/manifest.json`, 8 * 1024 ** 2, signal)).value
      if (job.projectId !== projectId || job.jobId !== jobId || job.revisionId !== revision || job.status !== 'completed'
        || job.delivery?.verified !== true || job.delivery?.sha256 !== sha256
        || manifest.projectId !== projectId || manifest.jobId !== jobId || manifest.revisionId !== revision
        || !/^[a-f0-9]{64}$/.test(job.sceneSpecDigest ?? '') || manifest.source?.sceneSpecDigest !== job.sceneSpecDigest
        || manifest.video?.verified !== true || manifest.video?.sha256 !== sha256
        || !Number.isSafeInteger(manifest.video?.bytes) || manifest.video.bytes < 1 || job.delivery?.bytes !== manifest.video.bytes)
        fail('SNAPSHOT_VIDEO_CONFLICT', 'The completed video no longer matches the selected project, revision and job. Refresh the workbench.')
      const file = await openSnapshotFile(root, `renders/${jobId}/encoded/${jobId}.mp4`, manifest.video, { signal })
      return { ...file, filename: `deepblend-${revision}-${jobId}-${sha256.slice(0, 12)}.mp4`, contentType: 'video/mp4' }
    } catch (error) { throw errorFor(error) }
  }
  /** Download only the exact frame recorded at publication, never a mutable output alias. */
  async openFrame({ projectId, jobId, frame, revision, sha256, expectedStoreIdentity, signal }) {
    if (!SHA_RE.test(expectedStoreIdentity ?? ''))
      fail('SNAPSHOT_REQUEST_INVALID', 'A frame download requires the displayed store, revision, job, frame and SHA256.')
    this.assertStore(expectedStoreIdentity)
    const root = this.root(projectId)
    try { return await openVerifiedFrame(root, { projectId, jobId, frame, revision, sha256, signal }) }
    catch (error) { throw errorFor(error) }
  }
  async dispose() {
    this.disposed = true; this.controller.abort()
    await Promise.allSettled([...this.pending])
    const pending = [...active.values()].filter(running => running.owner === this).map(running => {
      running.controller.abort(); return running.promise
    })
    await Promise.allSettled(pending)
  }
}
