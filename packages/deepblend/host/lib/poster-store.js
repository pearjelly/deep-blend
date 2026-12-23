/**
 * Durable project poster storage, provenance resolution, and verified readback.
 *
 * Plane: Host composition.
 */

import { randomUUID } from 'node:crypto'
import { isAbsolute } from 'node:path'
import {
  BlenderError,
  BlenderErrorCode,
  POSTER_MANIFEST_VERSION,
  POSTER_SPEC_VERSION,
  buildPosterDownloadUrl,
  sceneSpecDigest,
  sha256Canonical,
  validatePosterSpec,
} from '@deepblend/dsh-blender-contracts'
import { DIAGNOSTIC_VERSION } from './diagnostic-preview.js'
import { posterSetDigest, posterSpecDigest, snapshotJson } from './editable-snapshot-plan.js'
import { openSnapshotFile, readSnapshotSource } from './editable-snapshot-archive.js'
import { parseRevisionId, revisionPreviewSource } from './project-store.js'
import {
  fileSha256,
  fileSize,
  isFile,
  readJson,
  readJsonSafe,
  requireSafeSegment,
  resolveInside,
  writeFileAtomic,
  writeJsonAtomic,
} from './paths.js'
import { POSTER_RENDERER_ID, composePosterImage } from './poster-composer.js'

const SHA256_RE = /^[a-f0-9]{64}$/
const POSTER_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/

function allocatePosterId() {
  const stamp = new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14)
  return `poster-${stamp}-${randomUUID().slice(0, 8)}`
}

const invalidSource = message => { throw new BlenderError(BlenderErrorCode.POSTER_REQUEST_INVALID, message) }
const missingSource = message => { throw new BlenderError(BlenderErrorCode.POSTER_SOURCE_MISSING, message) }

// Use the same provenance and same-file checks as original frame downloads.
// Job numbers are local to a project; a renders/ path alone is not provenance.
async function verifiedFrame({ snapshots, root, projectId, revision, digest, job, jobId, frame, cameraId, path, signal }) {
  if (job.projectId !== projectId || job.jobId !== jobId || job.revisionId !== revision || job.sceneSpecDigest !== digest)
    invalidSource('The render job does not belong to this project and saved scene.')
  const number = frame ?? job.delivery?.image?.frame ?? job.frameStart
  const relative = `renders/${jobId}/frames/frame_${String(number).padStart(4, '0')}.png`
  if (!Number.isSafeInteger(number) || number < job.frameStart || number > job.frameEnd ||
      (path && path !== relative) || (cameraId && cameraId !== job.cameraId))
    invalidSource('The frame path, camera or frame number conflicts with the render job.')
  if (job.status !== 'completed' || job.delivery?.verified !== true)
    missingSource('The selected render is not a completed, verified delivery.')
  try {
    const still = job.deliveryKind === 'still' || job.delivery.kind === 'still'
    const expected = still ? job.delivery.image?.sha256
      : (await snapshotJson(root, 'renders/' + jobId + '/frame-sources.json', 16 * 1024 ** 2, signal)).value.frames?.[number]?.sha256
    if (!SHA256_RE.test(expected ?? '') || (still && job.deliveryKind !== 'still'))
      missingSource('Missing frame identity.')
    const opened = await snapshots.openFrame({ projectId, revision, jobId, frame: number, sha256: expected,
      expectedStoreIdentity: snapshots.storeIdentity, signal })
    try {
      const chunks = []
      for await (const chunk of opened.stream) chunks.push(chunk)
      return { kind: 'render-frame', projectId, revision, path: relative, bytes: Buffer.concat(chunks), sha256: expected,
        cameraId: job.cameraId ?? null, frame: number, renderJobId: jobId, sceneSpecDigest: digest }
    } finally { await opened.close() }
  } catch {
    signal?.throwIfAborted()
    missingSource('The render frame no longer matches its verified delivery. Render it again.')
  }
}

export async function resolvePosterSource({ store, renderJobs, snapshots, projectId, revision, sourcePath, renderJobId, cameraId, frame, signal }) {
  const record = store.readRecord(projectId)
  const root = store.projectDirectory(projectId)
  if (record.projectId !== projectId) invalidSource('The project record does not match the requested project.')
  if (sourcePath && (typeof sourcePath !== 'string' || isAbsolute(sourcePath)))
    throw new BlenderError(BlenderErrorCode.PATH_OUTSIDE_WORKSPACE, 'sourcePath must be project-relative.')
  const path = sourcePath?.replace(/\\/g, '/')
  const match = path?.match(/^renders\/([a-zA-Z0-9][a-zA-Z0-9_-]{0,95})\/frames\/frame_(\d{4,6})\.png$/)
  if (renderJobId && path && match?.[1] !== renderJobId) invalidSource('Conflicting poster source selectors.')
  const jobId = renderJobId || match?.[1]
  const job = jobId ? renderJobs.read(projectId, jobId) : null
  // Both selectors default to the current revision. Historical use is explicit.
  revision ??= record.currentRevision
  if (parseRevisionId(revision) === null) throw new BlenderError(BlenderErrorCode.REVISION_NOT_FOUND, 'Select a saved revision.')
  const digest = sceneSpecDigest(store.readRevisionSpec(projectId, revision))
  const manifest = store.readRevisionManifest(projectId, revision)
  if (manifest?.projectId !== projectId || manifest.revision !== revision || manifest.digest !== digest)
    invalidSource('The revision manifest does not match the selected project and scene.')
  const context = { snapshots, projectId, root, revision, digest, cameraId, frame, signal }
  if (job) return verifiedFrame({ ...context, job, jobId, path, frame: frame ?? (match ? Number(match[2]) : undefined) })

  const previews = manifest.previews ?? []
  const sheets = manifest.contactSheets ?? []
  const prefix = 'revisions/' + revision + '/'
  let artifact
  if (path) {
    if (!path.startsWith(prefix)) invalidSource('Select an image from the requested revision.')
    let candidates = [...previews, ...sheets]
    if (path.startsWith(prefix + 'diagnostics/')) {
      const parts = path.split('/')
      if (parts.length !== 5) invalidSource('Invalid diagnostic path.')
      const result = (await snapshotJson(root, parts.slice(0, 4).join('/') + '/result.json', undefined, signal)).value
      if (result.schemaVersion !== DIAGNOSTIC_VERSION || result.projectId !== projectId || result.sourceRevision !== revision ||
          result.revision !== revision || result.sourceDigest !== digest) invalidSource('The diagnostic belongs to another scene.')
      candidates = result.artifacts
    }
    const matches = candidates.filter(item => item.path === path)
    if (matches.length !== 1) invalidSource('Choose an indexed PNG from this revision.')
    artifact = matches[0]
  } else {
    // Preserve camera-preview preference. Once selected, a damaged source is an
    // error, never permission to substitute another still, preview or sheet.
    const preview = previews.findLast(item => item.kind === 'preview' && (!cameraId || item.cameraId === cameraId)
      && (frame === undefined || item.frame === frame))
    if (!cameraId || !preview) {
      const latest = renderJobs.list(projectId).findLast(item => item.revisionId === revision && item.status === 'completed'
        && (item.deliveryKind === 'still' || item.delivery?.kind === 'still') && (!cameraId || item.cameraId === cameraId)
        && (frame === undefined || item.frameStart === frame))
      if (latest) return verifiedFrame({ ...context, job: latest, jobId: latest.jobId })
    }
    artifact = preview ?? (!cameraId && frame === undefined ? sheets.at(-1) : null)
  }
  if (!artifact) missingSource('Render a preview or still image for the selected revision first.')
  const item = revisionPreviewSource(artifact, revision, digest)
  const folder = { preview: 'previews', diagnostic: 'diagnostics', 'contact-sheet': 'contact-sheets' }[item.kind]
  if (!folder || !item.path?.startsWith(prefix + folder + '/') || !item.path.endsWith('.png') ||
      item.sourceRevision !== revision || item.sourceDigest !== digest || (item.projectId !== undefined && item.projectId !== projectId) ||
      (cameraId && item.cameraId !== cameraId) || (frame !== undefined && item.frame !== frame))
    invalidSource('The image does not belong to the selected scene, camera or frame.')
  if (!SHA256_RE.test(item.sha256 ?? '') || !Number.isSafeInteger(item.bytes) || item.bytes <= 0)
    missingSource('The image has no saved byte identity. Render it again.')
  try {
    const file = await readSnapshotSource(root, item.path, { collect: true, expected: item, maxBytes: item.bytes, signal })
    return { kind: item.kind, projectId, revision, path: item.path, bytes: file.contents, sha256: file.sha256,
      cameraId: item.cameraId ?? null, frame: item.frame ?? null, renderJobId: null, sceneSpecDigest: digest }
  } catch {
    signal?.throwIfAborted()
    missingSource('The saved image no longer matches its revision. Render it again.')
  }
}

export async function composeAndPersistPoster({ store, renderJobs, snapshots, storeIdentity, request, signal }) {
  const projectId = request?.projectId
  if (typeof projectId !== 'string' || projectId.length === 0) {
    throw new BlenderError(BlenderErrorCode.POSTER_REQUEST_INVALID, 'projectId is required.')
  }

  const source = await resolvePosterSource({
    snapshots,
    signal,
    store,
    renderJobs,
    projectId,
    revision: request?.revision,
    sourcePath: request?.sourcePath,
    renderJobId: request?.renderJobId,
    cameraId: request?.cameraId,
    frame: request?.frame,
  })

  const composed = await composePosterImage({
    sourceBuffer: source.bytes,
    request,
    signal,
  })

  const revision = source.revision
  const posterId = composed.normalized.posterId ?? allocatePosterId()
  requireSafeSegment(posterId, 'poster id')
  if (!POSTER_ID_RE.test(posterId)) {
    throw new BlenderError(BlenderErrorCode.POSTER_REQUEST_INVALID, 'Invalid posterId.')
  }

  const projectDir = store.projectDirectory(projectId)
  const prefix = `revisions/${revision}/posters`
  const pngPath = `${prefix}/${posterId}.png`
  const specPath = `${prefix}/${posterId}.json`
  const manifestPath = `${prefix}/poster-manifest.json`
  const createdAt = new Date().toISOString()

  const posterSpec = {
    schemaVersion: POSTER_SPEC_VERSION,
    posterId,
    projectId,
    revision,
    template: composed.normalized.template,
    sizePreset: composed.normalized.sizePreset,
    width: composed.width,
    height: composed.height,
    source: {
      kind: source.kind,
      projectId,
      revision: source.revision,
      path: source.path,
      sha256: source.sha256,
      width: composed.sourceMetadata.width,
      height: composed.sourceMetadata.height,
      cameraId: source.cameraId ?? null,
      frame: source.frame ?? null,
      renderJobId: source.renderJobId ?? null,
      sceneSpecDigest: source.sceneSpecDigest ?? null,
    },
    content: composed.normalized.content,
    theme: composed.resolvedTheme,
    layout: composed.normalized.layout,
    output: {
      path: pngPath,
      manifestPath,
      specPath,
      mime: 'image/png',
      sha256: composed.sha256,
      bytes: composed.bytes,
      width: composed.width,
      height: composed.height,
      renderer: POSTER_RENDERER_ID,
    },
    createdAt,
  }

  const checked = validatePosterSpec(posterSpec)
  if (!checked.ok) {
    throw new BlenderError(BlenderErrorCode.POSTER_COMPOSE_FAILED,
      `Generated PosterSpec failed validation: ${checked.summary}`, { detail: { errors: checked.errors } })
  }

  const downloadUrl = buildPosterDownloadUrl(projectId, posterId, revision, composed.sha256, storeIdentity)

  const posterDigest = await store.withRevisionArtifacts(projectId, revision, () => {
    signal?.throwIfAborted()
    const absPng = resolveInside(projectDir, pngPath, 'poster png')
    const absSpec = resolveInside(projectDir, specPath, 'poster spec')
    const absManifest = resolveInside(projectDir, manifestPath, 'poster manifest')

    writeFileAtomic(absPng, composed.pngBuffer)
    writeJsonAtomic(absSpec, posterSpec)

    const existingManifest = readJson(absManifest)
    const existingList = existingManifest?.schemaVersion === POSTER_MANIFEST_VERSION && Array.isArray(existingManifest.posters)
      ? existingManifest.posters
      : []
    const nextPosters = [
      ...existingList.filter(item => item?.posterId !== posterId),
      posterSpec,
    ]
    writeJsonAtomic(absManifest, {
      schemaVersion: POSTER_MANIFEST_VERSION,
      projectId,
      revision,
      updatedAt: createdAt,
      posters: nextPosters,
    })

    store.recordRevisionArtifact(projectId, revision, 'posters', {
      kind: 'poster',
      posterId,
      path: pngPath,
      specPath,
      mime: 'image/png',
      width: composed.width,
      height: composed.height,
      bytes: composed.bytes,
      sha256: composed.sha256,
      template: posterSpec.template,
      sizePreset: posterSpec.sizePreset,
      sourceRevision: revision,
      sourceDigest: source.sceneSpecDigest ?? null,
      sourcePath: source.path,
      createdAt,
    })
    return posterSetDigest(nextPosters)
  }, { signal })

  const specDigest = posterSpecDigest(posterSpec)

  return {
    projectId,
    revision,
    poster: {
      ...posterSpec,
      posterDigest,
      specDigest,
      path: pngPath,
      artifactPath: pngPath,
      sha256: composed.sha256,
      bytes: composed.bytes,
      downloadUrl,
    },
    warnings: composed.warnings ?? [],
  }
}

export function listProjectPosters({ store, storeIdentity, projectId, revision }) {
  store.readRecord(projectId)
  const projectDir = store.projectDirectory(projectId)
  const revisions = revision ? [revision] : store.listRevisions(projectId).slice().reverse()
  const posters = []

  for (const rev of revisions) {
    if (parseRevisionId(rev) === null) continue
    const manifestPath = resolveInside(projectDir, `revisions/${rev}/posters/poster-manifest.json`, 'poster manifest')
    const manifest = readJson(manifestPath)
    if (manifest?.schemaVersion !== POSTER_MANIFEST_VERSION || manifest.projectId !== projectId ||
        manifest.revision !== rev || !Array.isArray(manifest.posters)) continue
    const verified = []
    for (const item of [...manifest.posters].reverse()) {
      if (item?.projectId !== projectId || item.revision !== rev || !POSTER_ID_RE.test(item.posterId ?? '') ||
          item.output?.path !== `revisions/${rev}/posters/${item.posterId}.png`) continue
      let resolvedPng
      try {
        const spec = readJsonSafe(resolveInside(projectDir, `revisions/${rev}/posters/${item.posterId}.json`, 'poster spec'))
        if (!spec || sha256Canonical(spec) !== sha256Canonical(item)) continue
        resolvedPng = resolveInside(projectDir, item.output.path, 'poster png')
      } catch {
        continue
      }
      if (!isFile(resolvedPng)) continue
      const actualBytes = fileSize(resolvedPng)
      const actualSha = fileSha256(resolvedPng)
      if (actualBytes !== item.output.bytes || actualSha !== item.output.sha256) continue
      verified.push(item)
    }
    // A damaged entry must also invalidate the last ready download in the UI.
    // Preparing a partial set will be refused against the full saved index.
    const posterDigest = posterSetDigest(verified)
    for (const item of verified) {
      posters.push({
        ...item,
        posterDigest,
        specDigest: posterSpecDigest(item),
        path: item.output.path,
        artifactPath: item.output.path,
        sha256: item.output.sha256,
        bytes: item.output.bytes,
        downloadUrl: buildPosterDownloadUrl(projectId, item.posterId, rev, item.output.sha256, storeIdentity),
      })
    }
  }

  return { projectId, ...(revision ? { revision } : {}), posters }
}

export async function openProjectPoster({ store, storeIdentity, projectId, posterId, revision, sha256: expectedSha, expectedStoreIdentity, signal }) {
  if (expectedStoreIdentity !== undefined && expectedStoreIdentity !== storeIdentity) {
    throw new BlenderError('SNAPSHOT_STORE_CHANGED', 'The project store changed. Refresh the workbench before downloading a poster.')
  }
  if (!POSTER_ID_RE.test(posterId ?? '') || parseRevisionId(revision) === null || !SHA256_RE.test(expectedSha ?? '')) {
    throw new BlenderError(BlenderErrorCode.POSTER_REQUEST_INVALID, 'A poster download requires valid projectId, revision, posterId and sha256.')
  }
  store.readRecord(projectId)
  const projectDir = store.projectDirectory(projectId)
  const specRel = `revisions/${revision}/posters/${posterId}.json`
  const specAbs = resolveInside(projectDir, specRel, 'poster spec')
  const spec = readJson(specAbs)
  if (!spec || spec.schemaVersion !== POSTER_SPEC_VERSION || spec.projectId !== projectId
    || spec.revision !== revision || spec.posterId !== posterId
    || spec.output?.sha256 !== expectedSha || typeof spec.output?.path !== 'string') {
    throw new BlenderError(BlenderErrorCode.POSTER_NOT_FOUND, `Poster "${posterId}" was not found for ${projectId}/${revision}.`)
  }
  const file = await openSnapshotFile(projectDir, spec.output.path, { bytes: spec.output.bytes, sha256: expectedSha }, { signal })
  return {
    ...file,
    filename: `deepblend-${projectId}-${revision}-${posterId}-${expectedSha.slice(0, 12)}.png`,
    contentType: 'image/png',
  }
}
