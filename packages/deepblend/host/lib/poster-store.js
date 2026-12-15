/**
 * Durable project poster storage, provenance resolution, and verified readback.
 *
 * Plane: Host composition.
 */

import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import {
  BlenderError,
  BlenderErrorCode,
  POSTER_MANIFEST_VERSION,
  POSTER_SPEC_VERSION,
  buildPosterDownloadUrl,
  sha256,
  validatePosterSpec,
} from '@deepblend/dsh-blender-contracts'
import { openSnapshotFile } from './editable-snapshot-archive.js'
import { parseRevisionId, revisionPreviewSource } from './project-store.js'
import {
  fileSha256,
  fileSize,
  isFile,
  readJson,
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

function readSafePng(projectDir, relativePath, label = 'poster source') {
  if (typeof relativePath !== 'string' || relativePath.length === 0 || isAbsolute(relativePath)) {
    throw new BlenderError(BlenderErrorCode.PATH_OUTSIDE_WORKSPACE, `${label} must be a project-relative path.`)
  }
  const resolved = resolveInside(projectDir, relativePath, label)
  if (!isFile(resolved)) {
    throw new BlenderError(BlenderErrorCode.POSTER_SOURCE_MISSING, `Source image "${relativePath}" does not exist.`)
  }
  const bytes = readFileSync(resolved)
  return { resolved, bytes, sha256: sha256(bytes) }
}

function resolveJobFrameSource({ store, renderJobs, projectId, revision, jobId, requestedFrame }) {
  const projectDir = store.projectDirectory(projectId)
  const job = renderJobs.read(projectId, jobId)
  if (revision && job.revisionId !== revision) {
    throw new BlenderError(BlenderErrorCode.POSTER_REQUEST_INVALID,
      `Render job "${jobId}" belongs to revision ${job.revisionId}, not ${revision}.`)
  }
  if (job.status !== 'completed' || job.delivery?.verified !== true) {
    throw new BlenderError(BlenderErrorCode.POSTER_SOURCE_MISSING,
      `Render job "${jobId}" is not a completed, verified delivery yet (status: ${job.status}).`)
  }
  const frame = requestedFrame ?? job.delivery?.image?.frame ?? job.frameStart
  if (!Number.isInteger(frame) || frame < job.frameStart || frame > job.frameEnd) {
    throw new BlenderError(BlenderErrorCode.POSTER_REQUEST_INVALID,
      `Frame ${String(frame)} is outside render job "${jobId}" range (${job.frameStart}..${job.frameEnd}).`)
  }
  const framePath = `renders/${job.jobId}/frames/frame_${String(frame).padStart(4, '0')}.png`
  const file = readSafePng(projectDir, framePath, 'render frame')
  if (job.delivery?.kind === 'still' && job.delivery?.image?.sha256 && file.sha256 !== job.delivery.image.sha256) {
    throw new BlenderError(BlenderErrorCode.POSTER_SOURCE_MISSING,
      `Render frame "${framePath}" digest differs from its verified delivery manifest.`)
  }
  return {
    kind: 'render-frame',
    projectId,
    revision: job.revisionId,
    path: framePath,
    bytes: file.bytes,
    sha256: file.sha256,
    cameraId: job.cameraId ?? null,
    frame,
    renderJobId: job.jobId,
  }
}

export function resolvePosterSource({ store, renderJobs, projectId, revision, sourcePath, renderJobId, cameraId, frame }) {
  const record = store.readRecord(projectId)
  const projectDir = store.projectDirectory(projectId)

  if (renderJobId !== undefined && renderJobId !== null && renderJobId !== '') {
    const resolved = resolveJobFrameSource({
      store,
      renderJobs,
      projectId,
      revision: revision ?? null,
      jobId: renderJobId,
      requestedFrame: frame,
    })
    const manifest = store.readRevisionManifest(projectId, resolved.revision)
    return { ...resolved, sceneSpecDigest: manifest?.digest ?? null }
  }

  const targetRevision = revision ?? record.currentRevision
  if (!targetRevision || parseRevisionId(targetRevision) === null) {
    throw new BlenderError(BlenderErrorCode.REVISION_NOT_FOUND, `Project "${projectId}" has no saved revision.`)
  }
  store.readRevisionSpec(projectId, targetRevision)
  const manifest = store.readRevisionManifest(projectId, targetRevision)
  if (!manifest) {
    throw new BlenderError(BlenderErrorCode.REVISION_NOT_FOUND, `Project "${projectId}" has no revision "${targetRevision}".`)
  }
  const sceneSpecDigest = manifest.digest ?? null

  if (sourcePath !== undefined && sourcePath !== null && sourcePath !== '') {
    if (isAbsolute(sourcePath)) {
      throw new BlenderError(BlenderErrorCode.PATH_OUTSIDE_WORKSPACE, 'sourcePath must be project-relative.')
    }
    const normalizedPath = sourcePath.replace(/\\/g, '/')
    if (normalizedPath.startsWith('revisions/')) {
      const parts = normalizedPath.split('/')
      if (parts[1] !== targetRevision) {
        throw new BlenderError(BlenderErrorCode.POSTER_REQUEST_INVALID,
          `sourcePath "${normalizedPath}" does not belong to revision ${targetRevision}.`)
      }
    } else if (!normalizedPath.startsWith('renders/')) {
      throw new BlenderError(BlenderErrorCode.POSTER_REQUEST_INVALID,
        'sourcePath must reference a saved preview, diagnostic, contact-sheet or render frame.')
    }
    const file = readSafePng(projectDir, normalizedPath, 'poster sourcePath')
    const kind = normalizedPath.includes('/previews/') ? 'preview'
      : normalizedPath.includes('/diagnostics/') ? 'diagnostic'
        : normalizedPath.includes('/contact-sheets/') ? 'contact-sheet'
          : 'render-frame'
    const matchedPreview = (manifest.previews ?? []).find(item => item?.path === normalizedPath)
    return {
      kind,
      projectId,
      revision: targetRevision,
      path: normalizedPath,
      bytes: file.bytes,
      sha256: file.sha256,
      cameraId: matchedPreview?.cameraId ?? cameraId ?? null,
      frame: matchedPreview?.frame ?? (Number.isInteger(frame) ? frame : null),
      renderJobId: null,
      sceneSpecDigest,
    }
  }

  const previews = (Array.isArray(manifest.previews) ? manifest.previews : [])
    .map(item => revisionPreviewSource(item, targetRevision, sceneSpecDigest))
    .filter(item => item?.kind === 'preview' && item.mime === 'image/png' && typeof item.path === 'string')

  if (cameraId !== undefined && cameraId !== null && cameraId !== '') {
    const match = previews.findLast(item => item.cameraId === cameraId && (frame === undefined || item.frame === frame))
    if (match) {
      const file = readSafePng(projectDir, match.path, 'saved camera preview')
      return {
        kind: 'preview',
        projectId,
        revision: targetRevision,
        path: match.path,
        bytes: file.bytes,
        sha256: file.sha256,
        cameraId: match.cameraId ?? cameraId,
        frame: match.frame ?? null,
        renderJobId: null,
        sceneSpecDigest,
      }
    }
    // Fall back to completed still delivery jobs for that revision & cameraId.
    const jobs = renderJobs.list(projectId)
      .filter(job => job.revisionId === targetRevision && job.status === 'completed' && job.delivery?.verified === true
        && job.delivery?.kind === 'still' && job.cameraId === cameraId)
    const latestJob = jobs.at(-1)
    if (latestJob) {
      const resolved = resolveJobFrameSource({
        store,
        renderJobs,
        projectId,
        revision: targetRevision,
        jobId: latestJob.jobId,
        requestedFrame: frame,
      })
      return { ...resolved, sceneSpecDigest }
    }
    throw new BlenderError(BlenderErrorCode.POSTER_SOURCE_MISSING,
      `Revision ${targetRevision} has no saved PNG for camera "${cameraId}". Render a preview or still image for that camera first.`)
  }

  // Auto-select: prefer completed still delivery render on this revision, then latest preview PNG.
  const completedStills = renderJobs.list(projectId)
    .filter(job => job.revisionId === targetRevision && job.status === 'completed' && job.delivery?.verified === true && job.delivery?.kind === 'still')
  for (let i = completedStills.length - 1; i >= 0; i--) {
    const job = completedStills[i]
    try {
      const resolved = resolveJobFrameSource({
        store,
        renderJobs,
        projectId,
        revision: targetRevision,
        jobId: job.jobId,
        requestedFrame: frame,
      })
      return { ...resolved, sceneSpecDigest }
    } catch {
      // Try next candidate
    }
  }

  for (let i = previews.length - 1; i >= 0; i--) {
    const item = previews[i]
    if (frame !== undefined && item.frame !== frame) continue
    try {
      const file = readSafePng(projectDir, item.path, 'revision preview')
      return {
        kind: 'preview',
        projectId,
        revision: targetRevision,
        path: item.path,
        bytes: file.bytes,
        sha256: file.sha256,
        cameraId: item.cameraId ?? null,
        frame: item.frame ?? null,
        renderJobId: null,
        sceneSpecDigest,
      }
    } catch {
      // Try earlier preview
    }
  }

  const sheets = Array.isArray(manifest.contactSheets) ? manifest.contactSheets : []
  for (let i = sheets.length - 1; i >= 0; i--) {
    const item = sheets[i]
    if (typeof item?.path !== 'string') continue
    try {
      const file = readSafePng(projectDir, item.path, 'revision contact sheet')
      return {
        kind: 'contact-sheet',
        projectId,
        revision: targetRevision,
        path: item.path,
        bytes: file.bytes,
        sha256: file.sha256,
        cameraId: null,
        frame: null,
        renderJobId: null,
        sceneSpecDigest,
      }
    } catch {
      // Try earlier sheet
    }
  }

  throw new BlenderError(BlenderErrorCode.POSTER_SOURCE_MISSING,
    `Revision ${targetRevision} of "${projectId}" has no saved PNG preview or completed render frame. Render a preview first.`)
}

export async function composeAndPersistPoster({ store, renderJobs, storeIdentity, request, signal }) {
  const projectId = request?.projectId
  if (typeof projectId !== 'string' || projectId.length === 0) {
    throw new BlenderError(BlenderErrorCode.POSTER_REQUEST_INVALID, 'projectId is required.')
  }

  const source = resolvePosterSource({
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

  await store.withRevisionArtifacts(projectId, revision, () => {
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
  }, { signal })

  return {
    projectId,
    revision,
    poster: {
      ...posterSpec,
      path: pngPath,
      artifactPath: pngPath,
      sha256: composed.sha256,
      bytes: composed.bytes,
      downloadUrl,
    },
    warnings: [],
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
    if (!manifest || manifest.schemaVersion !== POSTER_MANIFEST_VERSION || !Array.isArray(manifest.posters)) continue
    for (const item of [...manifest.posters].reverse()) {
      if (!item || typeof item.posterId !== 'string' || typeof item.output?.path !== 'string') continue
      let resolvedPng
      try {
        resolvedPng = resolveInside(projectDir, item.output.path, 'poster png')
      } catch {
        continue
      }
      if (!isFile(resolvedPng)) continue
      const actualBytes = fileSize(resolvedPng)
      const actualSha = fileSha256(resolvedPng)
      if (actualBytes !== item.output.bytes || actualSha !== item.output.sha256) continue
      posters.push({
        ...item,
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
