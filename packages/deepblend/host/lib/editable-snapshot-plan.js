/** Resolve one explicit revision into a bounded, byte-preserving allowlist. */
import { createHash } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  BlenderError,
  POSTER_MANIFEST_VERSION,
  redactUrl,
  sceneSpecDigest,
  sha256Canonical,
  shotCameraForFrame,
  specHash,
  validatePosterSpec,
} from '@deepblend/dsh-blender-contracts'
import {
  openSnapshotFile,
  pinSnapshotSource,
  readSnapshotSource,
  snapshotRelativePath,
  SNAPSHOT_ARCHIVE_LIMITS,
} from './editable-snapshot-archive.js'
import { snapshotAssetBundle } from './editable-snapshot-assets.js'
import { readRecipeContext } from './recipe-state.js'
import { revisionPreviewSource } from './project-store.js'

const SHA = /^[a-f0-9]{64}$/
const POSTER_ID = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/
const RESERVED_NAME = /^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/iu
const JOB_ID = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/
const META_LIMIT = 8 * 1024 ** 2
export const SNAPSHOT_POSTER_SELECTION_VERSION = 'deepblend.snapshot-poster-selection/v1'
export const SNAPSHOT_POSTER_SELECTION_LIMIT = 16
const fail = (code, message) => { throw new BlenderError(code, message) }
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const compareCodeUnits = (left, right) => (left < right ? -1 : left > right ? 1 : 0)
function snapshotPreviewSelection(value, revision) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== 2
    || typeof value.sha256 !== 'string' || !SHA.test(value.sha256)
    || typeof value.path !== 'string' || !value.path.startsWith(`revisions/${revision}/previews/`)
    || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,250}\.png$/.test(value.path.split('/').at(-1))
    || value.path.split('/').length !== 4)
    fail('SNAPSHOT_REQUEST_INVALID', 'Choose a saved PNG path and SHA256 for the selected revision.')
  return { path: snapshotRelativePath(value.path), sha256: value.sha256 }
}
export function normalizePosterSelection(selection) {
  return selection
    .map(({ posterId, specDigest, sha256 }) => ({ posterId, specDigest, sha256 }))
    .sort((left, right) => compareCodeUnits(left.posterId, right.posterId))
}
export function posterSelectionDigest({ projectId, revision, posterSelection }) {
  return sha256Canonical({
    mode: SNAPSHOT_POSTER_SELECTION_VERSION,
    projectId,
    revision,
    posterSelection: normalizePosterSelection(posterSelection),
  })
}
export function validatePosterSelection(value, revision) {
  if (!Array.isArray(value) || value.length < 1 || value.length > SNAPSHOT_POSTER_SELECTION_LIMIT)
    fail('SNAPSHOT_REQUEST_INVALID', `Select between 1 and ${SNAPSHOT_POSTER_SELECTION_LIMIT} distinct posters for posterSelection.`)
  const seen = new Set()
  const items = []
  for (const item of value) {
    if (!item || typeof item !== 'object' || Array.isArray(item))
      fail('SNAPSHOT_REQUEST_INVALID', 'Each selected poster must be an object with posterId, specDigest and sha256.')
    const keys = Object.keys(item)
    if (keys.length !== 3 || keys.some(key => !['posterId', 'specDigest', 'sha256'].includes(key))
      || !Object.hasOwn(item, 'posterId') || !Object.hasOwn(item, 'specDigest') || !Object.hasOwn(item, 'sha256'))
      fail('SNAPSHOT_REQUEST_INVALID', 'Each selected poster must declare only posterId, specDigest and sha256.')
    const { posterId, specDigest, sha256 } = item
    if (typeof posterId !== 'string' || !POSTER_ID.test(posterId) || RESERVED_NAME.test(posterId) || /[ .]$/.test(posterId))
      fail('SNAPSHOT_REQUEST_INVALID', 'Invalid posterId in posterSelection.')
    if (seen.has(posterId))
      fail('SNAPSHOT_REQUEST_INVALID', `Duplicate posterId "${posterId}" in posterSelection.`)
    if (typeof specDigest !== 'string' || !SHA.test(specDigest) || typeof sha256 !== 'string' || !SHA.test(sha256))
      fail('SNAPSHOT_REQUEST_INVALID', `Selected poster "${posterId}" requires 64-character lowercase SHA256 specDigest and sha256 values.`)
    try { snapshotRelativePath(`revisions/${revision}/posters/${posterId}.png`) }
    catch { fail('SNAPSHOT_REQUEST_INVALID', 'Invalid posterId path segment in posterSelection.') }
    seen.add(posterId)
    items.push({ posterId, specDigest, sha256 })
  }
  return items.sort((left, right) => compareCodeUnits(left.posterId, right.posterId))
}
export function snapshotRequest(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)
    || Object.keys(input).some(key => !['projectId', 'requestId', 'revision', 'videoJobId', 'imageJobIds', 'preview', 'includePosters', 'posterDigest', 'posterSelection', 'expectedStoreIdentity'].includes(key)))
    fail('SNAPSHOT_REQUEST_INVALID', 'Choose an explicit revision, a safe request id and up to 16 distinct image jobs.')
  const hasPosterSelection = Object.hasOwn(input, 'posterSelection')
  const hasIncludePosters = Object.hasOwn(input, 'includePosters')
  const hasPosterDigest = Object.hasOwn(input, 'posterDigest')
  if (hasPosterSelection && (hasIncludePosters || hasPosterDigest))
    fail('SNAPSHOT_REQUEST_INVALID', 'posterSelection cannot be combined with includePosters or posterDigest.')
  if (input.expectedStoreIdentity !== undefined && !SHA.test(input.expectedStoreIdentity)
    || !hasPosterSelection && input.posterDigest !== undefined && (input.includePosters !== true || typeof input.posterDigest !== 'string' || !SHA.test(input.posterDigest))
    || !hasPosterSelection && input.includePosters !== undefined && typeof input.includePosters !== 'boolean'
    || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/.test(input.requestId ?? '')
    || !/^r[0-9]{4,}$/.test(input.revision ?? '') || Number(input.revision.slice(1)) < 1
    || hasPosterSelection && (typeof input.projectId !== 'string' || input.projectId.length === 0)
    || input.videoJobId !== undefined && input.videoJobId !== null && !JOB_ID.test(input.videoJobId)
    || input.imageJobIds !== undefined && (!Array.isArray(input.imageJobIds) || input.imageJobIds.length > 16
      || input.imageJobIds.some(id => typeof id !== 'string' || !JOB_ID.test(id))
      || new Set(input.imageJobIds).size !== input.imageJobIds.length))
    fail('SNAPSHOT_REQUEST_INVALID', 'Choose an explicit revision, a safe request id and up to 16 distinct image jobs.')
  const posterSelection = hasPosterSelection ? validatePosterSelection(input.posterSelection, input.revision) : undefined
  const images = (input.imageJobIds ?? []).slice().sort()
  return { projectId: input.projectId, requestId: input.requestId, revision: input.revision, videoJobId: input.videoJobId ?? null,
    ...(images.length ? { imageJobIds: images } : {}),
    ...(input.preview === undefined ? {} : { preview: snapshotPreviewSelection(input.preview, input.revision) }),
    ...(posterSelection ? { posterSelection } : {}),
    ...(!posterSelection && input.includePosters === true ? { includePosters: true } : {}),
    ...(!posterSelection && input.posterDigest ? { posterDigest: input.posterDigest } : {}) }
}
export const snapshotExportId = requestId => `snapshot-${digest(Buffer.from(requestId)).slice(0, 40)}`
export function parseSnapshotJson(source) {
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(source.contents)) }
  catch { fail('SNAPSHOT_METADATA_INVALID', `Snapshot metadata ${source.sourcePath} is not valid UTF-8 JSON.`) }
}
export const snapshotJson = async (root, path, maxBytes = META_LIMIT, signal) => {
  const file = await readSnapshotSource(root, path, { collect: true, maxBytes, signal })
  return { file, value: parseSnapshotJson(file) }
}
function identity(expected, label) {
  if (!SHA.test(expected?.sha256 ?? '') || !Number.isSafeInteger(expected?.bytes) || expected.bytes < 0)
    fail('SNAPSHOT_UNVERIFIED_SOURCE', `${label} has no recorded byte size and SHA256.`)
  return expected
}
/** Verify a single published render frame and return its guarded stream. */
export async function openVerifiedFrame(root, { projectId, jobId, frame, revision, sha256, signal }) {
  if (!SHA.test(sha256 ?? '') || !/^r[0-9]{4,}$/.test(revision ?? '') || !JOB_ID.test(jobId ?? '')
    || !/^[1-9][0-9]{0,5}$/.test(String(frame ?? '')))
    fail('SNAPSHOT_REQUEST_INVALID', 'A frame download requires the displayed store, revision, job, frame and SHA256.')
  const number = Number(frame)
  const job = (await snapshotJson(root, `renders/${jobId}/job.json`, META_LIMIT, signal)).value
  const manifest = (await snapshotJson(root, `renders/${jobId}/manifest.json`, META_LIMIT, signal)).value
  const sources = (await snapshotJson(root, `renders/${jobId}/frame-sources.json`, 16 * 1024 ** 2, signal)).value
  const frames = manifest.render?.provenance?.frames
  const matches = Array.isArray(frames) ? frames.filter(item => item?.frame === number) : []
  const binding = sources.frames?.[String(number)]
  if (job.projectId !== projectId || job.jobId !== jobId || job.revisionId !== revision || job.status !== 'completed'
    || job.filePrefix !== 'frame_' || job.filePadding !== 4 || !Number.isSafeInteger(job.frameStart) || !Number.isSafeInteger(job.frameEnd)
    || number < job.frameStart || number > job.frameEnd || job.delivery?.verified !== true
    || manifest.projectId !== projectId || manifest.jobId !== jobId || manifest.revisionId !== revision
    || !SHA.test(job.sceneSpecDigest ?? '') || manifest.source?.sceneSpecDigest !== job.sceneSpecDigest
    || sources.schemaVersion !== 'deepblend.frame-sources/v1' || sources.projectId !== projectId || sources.jobId !== jobId || sources.revisionId !== revision
    || matches.length !== 1 || matches[0].sha256 !== sha256 || matches[0].sourceId !== binding?.sourceId
    || binding?.sha256 !== sha256 || sources.sources?.[binding.sourceId]?.id !== binding.sourceId
    || sources.sources?.[binding.sourceId]?.revisionId !== revision || !Number.isSafeInteger(binding.stat?.bytes) || binding.stat.bytes < 1
    || (job.deliveryKind === 'still' && (job.frameStart !== job.frameEnd || job.delivery?.kind !== 'still'
      || manifest.schemaVersion !== 'deepblend.still-delivery/v1' || manifest.image?.frame !== number
      || manifest.image?.sha256 !== sha256 || manifest.image?.bytes !== binding.stat.bytes
      || manifest.image?.width !== job.renderConfig?.resolution?.[0] || manifest.image?.height !== job.renderConfig?.resolution?.[1]
      || job.delivery.image?.frame !== number || job.delivery.image?.sha256 !== sha256 || job.delivery.image?.bytes !== binding.stat.bytes
      || job.delivery.image?.width !== manifest.image?.width || job.delivery.image?.height !== manifest.image?.height)))
    fail('SNAPSHOT_FRAME_CONFLICT', 'The frame no longer matches the selected project, revision and render. Refresh the workbench.')
  const file = await openSnapshotFile(root, `renders/${jobId}/frames/frame_${String(number).padStart(4, '0')}.png`, { bytes: binding.stat.bytes, sha256 }, { signal })
  return { ...file, filename: `deepblend-${revision}-${jobId}-frame-${number}-${sha256.slice(0, 12)}.png`, contentType: 'image/png' }
}

/** Normalized digest of one on-disk PosterSpec, excluding top-level createdAt. */
export function posterSpecDigest(spec) {
  const { createdAt, ...substantive } = spec
  return sha256Canonical(substantive)
}

// Publication order and timestamps can change on an identical recompose.
// Bind everything substantive, including ID, source, content and output SHA.
export function posterSetDigest(posters) {
  return sha256Canonical(posters.map(spec => posterSpecDigest(spec)).sort())
}

export async function readPosterSet(root, { projectId, revision, posterDigest }, signal) {
  const prefix = `revisions/${revision}/posters`
  let source
  try { source = await snapshotJson(root, prefix + '/poster-manifest.json', META_LIMIT, signal) }
  catch (error) {
    if (error.code !== 'ENOENT') throw error
    const manifest = await snapshotJson(root, `revisions/${revision}/revision-manifest.json`, META_LIMIT, signal)
    if (manifest.value.posters?.length) fail('SNAPSHOT_SOURCE_CHANGED', 'The saved poster index is missing.')
  }
  const index = source?.value
  if (source && (index?.schemaVersion !== POSTER_MANIFEST_VERSION || index.projectId !== projectId ||
      index.revision !== revision || !Array.isArray(index.posters))) {
    fail('SNAPSHOT_METADATA_INVALID', 'Saved poster manifest does not match the selected revision.')
  }
  const posters = index?.posters ?? []
  const seen = new Set()
  for (const item of posters) {
    if (item?.projectId !== projectId || item.revision !== revision ||
        typeof item.posterId !== 'string' || !POSTER_ID.test(item.posterId) ||
        seen.has(item.posterId) || item.output?.path !== `${prefix}/${item.posterId}.png`) {
      fail('SNAPSHOT_METADATA_INVALID', 'Invalid or duplicate poster in the selected revision.')
    }
    seen.add(item.posterId)
    identity(item.output, 'Poster ' + item.posterId)
  }
  const digest = posterSetDigest(posters)
  if (posterDigest && posterDigest !== digest) fail('SNAPSHOT_SOURCE_CHANGED', 'Posters changed. Refresh and prepare a new snapshot.')
  return { source, posters, digest }
}

export async function readPosterSpec(root, entry, signal) {
  const path = `revisions/${entry.revision}/posters/${entry.posterId}.json`
  const spec = await snapshotJson(root, path, META_LIMIT, signal)
  if (sha256Canonical(spec.value) !== sha256Canonical(entry))
    fail('SNAPSHOT_METADATA_INVALID', `Saved poster spec ${entry.posterId} differs from the poster index.`)
  return spec
}

async function readRequiredJson(root, path, maxBytes, signal, missingMessage) {
  try { return await snapshotJson(root, path, maxBytes, signal) }
  catch (error) {
    if (error.code === 'ENOENT') fail('SNAPSHOT_UNVERIFIED_SOURCE', missingMessage)
    throw error
  }
}

async function verifySelectedPosterSource(root, entry, { projectId, revision, specDigest, nativeSha256, snapshots, signal }) {
  const source = entry.source
  const label = `Selected poster "${entry.posterId}"`
  if (!source || typeof source !== 'object' || Array.isArray(source))
    fail('SNAPSHOT_UNVERIFIED_SOURCE', `${label} has no source provenance. Re-compose from a verified still render.`)
  if (source.kind !== 'render-frame')
    fail('SNAPSHOT_UNVERIFIED_SOURCE', `${label} must come from a verified still render frame, not "${source.kind ?? 'unknown'}". Re-compose from a verified still or re-render.`)
  const renderJobId = source.renderJobId
  if (typeof renderJobId !== 'string' || !JOB_ID.test(renderJobId))
    fail('SNAPSHOT_UNVERIFIED_SOURCE', `${label} is missing a verified renderJobId binding. Re-compose from a verified still or re-render.`)
  const frame = source.frame
  if (!Number.isSafeInteger(frame) || frame < 1 || frame > 999999)
    fail('SNAPSHOT_UNVERIFIED_SOURCE', `${label} has an invalid source frame number. Re-compose from a verified still.`)
  if (!SHA.test(source.sha256 ?? '') || !SHA.test(source.sceneSpecDigest ?? '')
    || !Number.isSafeInteger(source.width) || source.width <= 0
    || !Number.isSafeInteger(source.height) || source.height <= 0)
    fail('SNAPSHOT_UNVERIFIED_SOURCE', `${label} is missing source frame dimensions or digests. Re-compose from a verified still.`)
  const expectedPath = `renders/${renderJobId}/frames/frame_${String(frame).padStart(4, '0')}.png`
  if (source.projectId !== projectId || source.revision !== revision || source.sceneSpecDigest !== specDigest || source.path !== expectedPath)
    fail('SNAPSHOT_UNVERIFIED_SOURCE', `${label} does not match the selected project, revision, scene or frame path. Re-compose from the current revision's verified still.`)

  const job = (await readRequiredJson(root, `renders/${renderJobId}/job.json`, META_LIMIT, signal,
    `${label} is missing render job record ${renderJobId}. Re-render or re-compose from a verified still.`)).value
  const manifest = (await readRequiredJson(root, `renders/${renderJobId}/manifest.json`, META_LIMIT, signal,
    `${label} is missing delivery manifest for ${renderJobId}. Re-render or re-compose from a verified still.`)).value
  const frameSources = (await readRequiredJson(root, `renders/${renderJobId}/frame-sources.json`, 16 * 1024 ** 2, signal,
    `${label} is missing frame provenance for ${renderJobId}. Re-render or re-compose from a verified still.`)).value

  const jobCameraId = job.cameraId ?? null
  if (job.projectId !== projectId || job.jobId !== renderJobId || job.revisionId !== revision || job.sceneSpecDigest !== specDigest
    || job.status !== 'completed' || job.deliveryKind !== 'still' || job.delivery?.kind !== 'still' || job.delivery?.verified !== true
    || job.filePrefix !== 'frame_' || job.filePadding !== 4
    || !Number.isSafeInteger(job.frameStart) || job.frameStart !== job.frameEnd || job.frameStart !== frame
    || (source.cameraId ?? null) !== jobCameraId)
    fail('SNAPSHOT_UNVERIFIED_SOURCE', `${label} does not reference a completed, verified still render matching this revision and camera.`)

  const image = manifest.image
  const jobImage = job.delivery.image
  if (manifest.schemaVersion !== 'deepblend.still-delivery/v1'
    || manifest.projectId !== projectId || manifest.jobId !== renderJobId || manifest.revisionId !== revision
    || manifest.source?.sceneSpecDigest !== specDigest
    || (manifest.render?.cameraId !== undefined && manifest.render.cameraId !== jobCameraId)
    || image?.frame !== frame || image.sha256 !== source.sha256
    || !Number.isSafeInteger(image.bytes) || image.bytes < 1
    || image.width !== source.width || image.height !== source.height
    || jobImage?.frame !== frame || jobImage.sha256 !== source.sha256 || jobImage.bytes !== image.bytes
    || jobImage.width !== source.width || jobImage.height !== source.height
    || job.renderConfig?.resolution?.[0] !== source.width || job.renderConfig?.resolution?.[1] !== source.height)
    fail('SNAPSHOT_UNVERIFIED_SOURCE', `${label} disagrees with the still delivery manifest dimensions, bytes or digest.`)

  const provenance = manifest.render?.provenance
  const frames = provenance?.frames
  const provSources = provenance?.sources
  const frameEntry = Array.isArray(frames) && frames.length === 1 ? frames[0] : null
  const binding = frameSources.frames?.[String(frame)]
  const provSource = Array.isArray(provSources) ? provSources.find(item => item?.id === binding?.sourceId) : null
  const fsSource = binding?.sourceId ? frameSources.sources?.[binding.sourceId] : null
  if (frameSources.schemaVersion !== 'deepblend.frame-sources/v1'
    || frameSources.projectId !== projectId || frameSources.jobId !== renderJobId || frameSources.revisionId !== revision
    || provenance?.coverage !== 'complete' || !frameEntry || !binding || !provSource || !fsSource
    || frameEntry.frame !== frame || frameEntry.sha256 !== source.sha256 || frameEntry.sourceId !== binding.sourceId
    || binding.sha256 !== source.sha256 || binding.stat?.bytes !== image.bytes
    || provSource.id !== binding.sourceId || provSource.revisionId !== revision || provSource.checkpointSha256 !== nativeSha256
    || fsSource.id !== binding.sourceId || fsSource.revisionId !== revision || fsSource.checkpointSha256 !== nativeSha256)
    fail('SNAPSHOT_UNVERIFIED_SOURCE', `${label} lacks complete frame provenance binding to this revision's native checkpoint.`)

  if (job.cameraSelection === undefined) {
    if (provSource.cameraId !== jobCameraId || fsSource.cameraId !== jobCameraId)
      fail('SNAPSHOT_UNVERIFIED_SOURCE', `${label} camera provenance does not match the render job.`)
  } else {
    let expectedShot
    try { expectedShot = shotCameraForFrame(job.cameraSelection, frame) }
    catch { fail('SNAPSHOT_UNVERIFIED_SOURCE', `${label} has an invalid shot camera selection.`) }
    if (binding.cameraId !== expectedShot.cameraId || binding.shotId !== expectedShot.shotId
      || frameEntry.cameraId !== expectedShot.cameraId || frameEntry.shotId !== expectedShot.shotId)
      fail('SNAPSHOT_UNVERIFIED_SOURCE', `${label} shot camera provenance does not match the render job.`)
  }

  let opened
  try {
    opened = snapshots?.openFrame
      ? await snapshots.openFrame({
        projectId, revision, jobId: renderJobId, frame, sha256: source.sha256,
        expectedStoreIdentity: snapshots.storeIdentity, signal,
      })
      : await openVerifiedFrame(root, { projectId, revision, jobId: renderJobId, frame, sha256: source.sha256, signal })
    const hash = createHash('sha256')
    let bytes = 0
    try {
      for await (const chunk of opened.stream) {
        signal?.throwIfAborted()
        bytes += chunk.length
        hash.update(chunk)
      }
    } finally {
      await opened.close()
    }
    if (bytes !== image.bytes || opened.bytes !== image.bytes || hash.digest('hex') !== source.sha256 || opened.sha256 !== source.sha256)
      fail('SNAPSHOT_SOURCE_CHANGED', `${label} base render frame bytes changed. Re-render or re-compose from a verified still and re-select.`)
  } catch (error) {
    if (signal?.aborted || error.code === 'SNAPSHOT_CANCELLED')
      fail('SNAPSHOT_CANCELLED', 'Snapshot verification was cancelled.')
    if (error.code === 'SNAPSHOT_ARCHIVE_MISMATCH' || error.code === 'SNAPSHOT_SOURCE_CHANGED')
      fail('SNAPSHOT_SOURCE_CHANGED', `${label} base render frame bytes changed. Re-render or re-compose from a verified still and re-select.`)
    if (error.code === 'SNAPSHOT_PATH_INVALID') throw error
    if (error.code === 'SNAPSHOT_UNVERIFIED_SOURCE') throw error
    fail('SNAPSHOT_UNVERIFIED_SOURCE', `${label} base render frame could not be verified. Re-render or re-compose from a verified still.`)
  }
  return { renderJobId, frame, cameraId: jobCameraId, path: expectedPath, sha256: source.sha256 }
}

/** Verify the exact selected posters, their specs, PNG bytes and base still frames. */
export async function readSelectedPosters(root, request, { specDigest, nativeSha256, revisionManifest, snapshots, signal }) {
  const { projectId, revision, posterSelection } = request
  const { source, posters } = await readPosterSet(root, { projectId, revision }, signal)
  if (!source) fail('SNAPSHOT_SOURCE_CHANGED', 'The saved poster index is missing. Refresh and re-select posters.')
  const byId = new Map(posters.map(entry => [entry.posterId, entry]))
  const prefix = `revisions/${revision}/posters`
  const revPosters = revisionManifest?.posters
  if (revPosters !== undefined && !Array.isArray(revPosters))
    fail('SNAPSHOT_METADATA_INVALID', 'The revision manifest posters field is invalid.')
  const selected = []
  const filteredRevisionPosters = []
  for (const selection of posterSelection) {
    if (signal?.aborted) fail('SNAPSHOT_CANCELLED', 'Snapshot planning was cancelled.')
    const entry = byId.get(selection.posterId)
    if (!entry)
      fail('SNAPSHOT_SOURCE_CHANGED', `Selected poster "${selection.posterId}" is missing from revision ${revision}. Re-select or re-compose.`)
    const checked = validatePosterSpec(entry)
    if (!checked.ok
      || entry.output?.mime !== 'image/png'
      || entry.output?.specPath !== `${prefix}/${entry.posterId}.json`
      || entry.output?.manifestPath !== `${prefix}/poster-manifest.json`
      || entry.output?.width !== entry.width || entry.output?.height !== entry.height)
      fail('SNAPSHOT_METADATA_INVALID', `Selected poster "${entry.posterId}" metadata is invalid.`)
    snapshotRelativePath(entry.output.path)
    snapshotRelativePath(entry.output.specPath)
    let spec
    try { spec = await readPosterSpec(root, entry, signal) }
    catch (error) {
      if (error.code === 'ENOENT') fail('SNAPSHOT_SOURCE_CHANGED', `Selected poster spec "${entry.posterId}" is missing. Re-select or re-compose.`)
      throw error
    }
    const specDigestValue = posterSpecDigest(entry)
    if (specDigestValue !== selection.specDigest || entry.output.sha256 !== selection.sha256)
      fail('SNAPSHOT_SOURCE_CHANGED', `Selected poster "${entry.posterId}" changed or was overwritten. Re-select and start a new request.`)
    try { await readSnapshotSource(root, entry.output.path, { expected: entry.output, signal }) }
    catch (error) {
      if (error.code === 'ENOENT') fail('SNAPSHOT_SOURCE_CHANGED', `Selected poster image "${entry.posterId}" is missing. Re-select or re-compose.`)
      throw error
    }
    const verifiedSource = await verifySelectedPosterSource(root, entry, {
      projectId, revision, specDigest, nativeSha256, snapshots, signal,
    })
    let revisionArtifact
    if (Array.isArray(revPosters)) {
      const matches = revPosters.filter(item =>
        item?.posterId === entry.posterId || item?.path === entry.output.path || item?.specPath === entry.output.specPath)
      if (matches.length > 1)
        fail('SNAPSHOT_METADATA_INVALID', `Revision manifest contains duplicate entries for selected poster "${entry.posterId}".`)
      if (matches.length === 1) {
        const record = matches[0]
        if (record.posterId !== entry.posterId
          || record.path !== entry.output.path
          || record.specPath !== entry.output.specPath
          || record.sha256 !== entry.output.sha256
          || record.bytes !== entry.output.bytes
          || (record.sourceRevision !== undefined && record.sourceRevision !== revision)
          || (record.sourceDigest !== undefined && record.sourceDigest !== null && record.sourceDigest !== specDigest))
          fail('SNAPSHOT_METADATA_INVALID', `Revision manifest entry for selected poster "${entry.posterId}" disagrees with the poster index.`)
        revisionArtifact = record
      }
    }
    revisionArtifact ??= {
      kind: 'poster',
      posterId: entry.posterId,
      path: entry.output.path,
      specPath: entry.output.specPath,
      mime: 'image/png',
      width: entry.output.width,
      height: entry.output.height,
      bytes: entry.output.bytes,
      sha256: entry.output.sha256,
      template: entry.template,
      sizePreset: entry.sizePreset,
      sourceRevision: revision,
      sourceDigest: specDigest,
      sourcePath: entry.source.path,
      createdAt: entry.createdAt,
    }
    selected.push({ entry, spec, specDigest: specDigestValue, verifiedSource, revisionArtifact })
    filteredRevisionPosters.push(revisionArtifact)
  }
  return { source, selected, filteredRevisionPosters }
}

function sourceDeclaration(source) {
  if (source?.kind === 'url') return { kind: 'url', url: redactUrl(source.url ?? ''), ...(source.resolvedUrl ? { resolvedUrl: redactUrl(source.resolvedUrl) } : {}) }
  return source?.kind ? { kind: source.kind, localPathsOmitted: true } : null
}

/** temporaryDirectory is a Host-created private directory below the project. */
export async function buildEditableSnapshotPlan({ store, request, temporaryDirectory, exportId, signal, snapshots }) {
  const { projectId, revision, videoJobId } = request
  const isPosterSelection = Array.isArray(request.posterSelection)
  const root = store.projectDirectory(projectId), prefix = `revisions/${revision}`
  const json = (path, maxBytes) => snapshotJson(root, path, maxBytes, signal)
  const checkAbort = () => { if (signal?.aborted) fail('SNAPSHOT_CANCELLED', 'Snapshot planning was cancelled.') }
  checkAbort()
  store.readRecord(projectId)
  // Resolve through the store as well as through the same-FD metadata guard.
  store.revisionDirectory(projectId, revision)
  const specSource = await json(`${prefix}/scene-spec.json`)
  const revisionSource = await json(`${prefix}/revision-manifest.json`)
  const spec = specSource.value, manifest = revisionSource.value, specDigest = sceneSpecDigest(spec)
  if (manifest.projectId !== projectId || manifest.revision !== revision || manifest.digest !== specDigest
    || manifest.specHashAfter && manifest.specHashAfter !== specHash(spec))
    fail('SNAPSHOT_REVISION_MISMATCH', 'The revision manifest does not identify the selected SceneSpec.')
  const files = new Map(), originals = [], generated = []
  let sourceBytes = 0
  const add = (file, path, sourceType, originalPath = file.sourcePath, metadata = null) => {
    snapshotRelativePath(path)
    const { contents, ...pinned } = file
    const prior = files.get(path)
    if (prior && (prior.sha256 !== file.sha256 || prior.bytes !== file.bytes)) fail('SNAPSHOT_PATH_CONFLICT', `Conflicting sources for ${path}.`)
    if (!prior) {
      sourceBytes += file.bytes
      if (files.size + 1 > SNAPSHOT_ARCHIVE_LIMITS.files || sourceBytes > SNAPSHOT_ARCHIVE_LIMITS.totalBytes)
        fail('SNAPSHOT_LIMIT', 'The snapshot plan exceeds 10000 files or 64 GiB of source bytes.')
    }
    files.set(path, { ...pinned, path, sourceType })
    if (!prior) originals.push({ path, originalPath, bytes: file.bytes, sha256: file.sha256, ...(metadata ?? {}) })
  }
  const addPinned = async (sourcePath, expected, sourceType, path = sourcePath) => {
    checkAbort()
    add(await pinSnapshotSource(root, sourcePath, identity(expected, sourcePath)), path, sourceType)
  }
  // Small mutable artifact indices are copied byte-for-byte now. Their later
  // append-only updates cannot retarget a previously accepted request.
  const copyMetadata = async (source, path, sourceType) => {
    checkAbort()
    if (files.has(path)) {
      if (files.get(path).sha256 !== source.file.sha256) fail('SNAPSHOT_SOURCE_CHANGED', `Repeated metadata ${path} changed while planning.`)
      return
    }
    const name = `${generated.length}.json`, sourcePath = `${temporaryDirectory}/${name}`
    await writeFile(join(root, sourcePath), source.file.contents, { flag: 'wx', mode: 0o600 })
    generated.push(name)
    add(await pinSnapshotSource(root, sourcePath, source.file), path, sourceType, source.file.sourcePath)
  }
  const writeDerivedMetadata = async (source, path, sourceType, value) => {
    checkAbort()
    const bytes = Buffer.from(`${JSON.stringify(value, null, 2)}\n`)
    if (bytes.length > META_LIMIT) fail('SNAPSHOT_LIMIT', `Derived snapshot metadata ${path} exceeds 8 MiB.`)
    const name = `${generated.length}.json`, sourcePath = `${temporaryDirectory}/${name}`
    await writeFile(join(root, sourcePath), bytes, { flag: 'wx', mode: 0o600 })
    generated.push(name)
    add(await pinSnapshotSource(root, sourcePath, { bytes: bytes.length, sha256: digest(bytes) }), path, sourceType, source.file.sourcePath, {
      derived: true,
      originalBytes: source.file.bytes,
      originalSha256: source.file.sha256,
    })
  }
  add(specSource.file, `${prefix}/scene-spec.json`, 'scene-spec')
  if (!isPosterSelection) await copyMetadata(revisionSource, `${prefix}/revision-manifest.json`, 'revision-manifest')
  for (const [name, type] of [['validation.json', 'validation'], ['operation-manifest.json', 'operation-manifest']]) {
    try { await copyMetadata(await json(`${prefix}/${name}`), `${prefix}/${name}`, type) }
    catch (error) { if (error.code !== 'ENOENT' || name === 'validation.json') throw error }
  }
  let nativeBinding = manifest.checkpointBinding, nativeProducer = 'checkpoint-binding'
  if (nativeBinding) {
    identity(nativeBinding, 'Native checkpoint')
    if (nativeBinding.sourceDigest !== specDigest || nativeBinding.specHash !== specHash(spec))
      fail('SNAPSHOT_NATIVE_CONFLICT', 'The native checkpoint binding belongs to different SceneSpec bytes.')
  } else {
    nativeProducer = 'producer-job'
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/.test(manifest.jobId ?? ''))
      fail('SNAPSHOT_UNVERIFIED_SOURCE', 'The selected revision has no verified native checkpoint producer.')
    const producer = await json(`jobs/${manifest.jobId}.json`), job = producer.value
    const matches = (job.artifacts ?? []).filter(a => a.kind === 'blend' && a.path === `${prefix}/scene.blend`)
    if (job.jobId !== manifest.jobId || job.projectId !== projectId || job.revision !== revision || job.status !== 'succeeded'
      || !['compile_scene', 'apply_scene_patch'].includes(job.action) || matches.length !== 1)
      fail('SNAPSHOT_NATIVE_CONFLICT', 'The native checkpoint producer does not belong to this revision.')
    nativeBinding = identity(matches[0], 'Native checkpoint producer')
    await copyMetadata(producer, `provenance/native-producer.json`, 'native-producer')
  }
  if (manifest.checkpoint && manifest.checkpoint !== `${prefix}/scene.blend` && manifest.checkpoint !== 'scene.blend')
    fail('SNAPSHOT_NATIVE_CONFLICT', 'The selected revision has an unexpected native checkpoint path.')
  await addPinned(`${prefix}/scene.blend`, nativeBinding, 'native-checkpoint')

  const references = new Set((spec.project?.referenceImages ?? []).map(item => item.assetId))
  const used = new Set((spec.entities ?? []).map(item => item.assetId).filter(Boolean))
  for (const material of spec.materials ?? []) for (const image of Object.values(material.images ?? {})) if (image?.assetId) used.add(image.assetId)
  if (spec.world?.environment?.assetId) used.add(spec.world.environment.assetId)
  let ledger = { assets: [], versions: [] }
  try { ledger = (await json('assets/manifest.json')).value }
  catch (error) { if (error.code !== 'ENOENT') throw error }
  const assetSources = [], excluded = []
  const assets = spec.assets ?? [], ids = new Set(assets.map(asset => asset.id))
  if (assets.length > 10000 || ids.size !== assets.length || [...used].some(id => !ids.has(id)))
    fail('SNAPSHOT_METADATA_INVALID', 'Scene asset declarations do not match the selected revision usage.')
  for (const asset of assets) {
    checkAbort()
    if (references.has(asset.id) && !used.has(asset.id)) {
      excluded.push({ assetId: asset.id, path: asset.path, reason: 'observation-only-external-file', originalSceneSpecReferenceRetained: true })
      continue
    }
    if (!['png', 'jpg', 'jpeg', 'hdr', 'exr', 'gltf', 'glb', 'obj'].includes(asset.type))
      fail('SNAPSHOT_ASSET_UNSUPPORTED', `Asset ${asset.id} uses a dependency format not supported by editable snapshots.`)
    if (!asset.path?.startsWith('assets/')) fail('SNAPSHOT_PATH_INVALID', 'Editable snapshot assets must use managed project-relative paths.')
    snapshotRelativePath(asset.path)
    if (!SHA.test(asset.sha256 ?? '')) fail('SNAPSHOT_UNVERIFIED_SOURCE', `Asset ${asset.id} has no revision-pinned SHA256.`)
    const matches = [...(ledger.versions ?? []), ...(ledger.assets ?? [])].filter(entry => entry.assetId === asset.id && entry.path === asset.path && entry.sha256 === asset.sha256)
    const provenance = [...new Map(matches.map(entry => [JSON.stringify(entry), entry])).values()]
    // This reuses the importer's dependency profile: the lock identity is in
    // the managed path, and every model URI must be covered by that lock.
    const bundle = await snapshotAssetBundle(root, asset, signal)
    if (bundle) {
      const bundleRoot = asset.path.split('/').slice(0, 3).join('/')
      const lock = await json(`${bundleRoot}/.deepblend-lock.json`, 1024 ** 2)
      if (lock.file.sha256 !== bundleRoot.split('/')[2] || JSON.stringify(lock.value) !== JSON.stringify(bundle))
        fail('SNAPSHOT_SOURCE_CHANGED', 'The asset bundle lock changed while planning the export.')
      add(lock.file, lock.file.sourcePath, 'asset-lock')
      for (const member of bundle.files) await addPinned(`${bundleRoot}/${member.path}`, member, 'asset-resource')
    } else {
      // Standalone legacy models are allowed only when their supported core
      // resource profile has no external dependencies.
      const source = await readSnapshotSource(root, asset.path, { signal })
      if (source.sha256 !== asset.sha256) fail('SNAPSHOT_SOURCE_CHANGED', `Asset ${asset.id} differs from this revision.`)
      add(source, asset.path, 'asset')
    }
    assetSources.push({ assetId: asset.id, type: asset.type, path: asset.path, sha256: asset.sha256,
      bundleLockSha256: /^assets\/bundles\/([a-f0-9]{64})\//.exec(asset.path)?.[1] ?? null,
      revisionLicenseDeclaration: asset.license ?? null, licenseVerified: false,
      provenance: provenance.map(entry => ({ ingestId: entry.ingestId ?? null, source: sourceDeclaration(entry.source), licenseDeclaration: entry.license ?? null })) })
  }
  const recipe = readRecipeContext(store, projectId, revision)
  if (recipe) {
    const lock = await json(`revisions/${recipe.originRevision}/recipe-lock.json`)
    if (sha256Canonical(lock.value) !== sha256Canonical(recipe.lock)) fail('SNAPSHOT_SOURCE_CHANGED', 'Recipe lock changed while planning.')
    add(lock.file, lock.file.sourcePath, 'recipe-lock')
    if (recipe.state) {
      const state = await json(`revisions/${recipe.stateRevision}/recipe-parameters.json`, 65536)
      if (sha256Canonical(state.value) !== sha256Canonical(recipe.state)) fail('SNAPSHOT_SOURCE_CHANGED', 'Recipe parameters changed while planning.')
      add(state.file, state.file.sourcePath, 'recipe-parameters')
    }
  }
  if (manifest.reviews !== undefined && (!Array.isArray(manifest.reviews) || manifest.reviews.length > SNAPSHOT_ARCHIVE_LIMITS.files))
    fail('SNAPSHOT_LIMIT', 'The revision review index exceeds the snapshot file limit.')
  for (const review of manifest.reviews ?? []) {
    if (typeof review.path !== 'string' || !review.path.startsWith(`${prefix}/visual-reviews/`) || !review.path.endsWith('.json'))
      fail('SNAPSHOT_METADATA_INVALID', 'A revision review has an unexpected path.')
    await copyMetadata(await json(review.path), review.path, 'visual-review')
  }
  let selectedPreview
  if (request.preview) {
    const matches = Array.isArray(manifest.previews) ? manifest.previews.filter(item => item?.path === request.preview.path) : []
    if (matches.length !== 1) fail('SNAPSHOT_PREVIEW_CONFLICT', 'Choose a verified saved preview for this exact revision.')
    const preview = revisionPreviewSource(matches[0], revision, specDigest)
    if (preview.kind !== 'preview' || preview.mime !== 'image/png'
      || preview.sha256 !== request.preview.sha256 || preview.sourceRevision !== revision || preview.sourceDigest !== specDigest
      || !Number.isSafeInteger(preview.frame) || preview.frame < spec.project.frameStart || preview.frame > spec.project.frameEnd
      || !Array.isArray(spec.cameras) || !spec.cameras.some(camera => camera.id === preview.cameraId)
      || ![preview.bytes, preview.width, preview.height].every(value => Number.isSafeInteger(value) && value > 0))
      fail('SNAPSHOT_PREVIEW_CONFLICT', 'Choose a verified saved preview for this exact revision.')
    await addPinned(preview.path, preview, 'selected-preview')
    selectedPreview = { path: preview.path, sha256: preview.sha256, bytes: preview.bytes, sourceRevision: revision,
      cameraId: preview.cameraId, frame: preview.frame, width: preview.width, height: preview.height }
  }
  let video = null, videoJob = null
  if (videoJobId) {
    const jobSource = await json(`renders/${videoJobId}/job.json`)
    const deliverySource = await json(`renders/${videoJobId}/manifest.json`)
    const job = jobSource.value, delivery = deliverySource.value
    if (job.jobId !== videoJobId || job.projectId !== projectId || job.revisionId !== revision || job.status !== 'completed'
      || job.delivery?.verified !== true || job.sceneSpecDigest !== specDigest
      || delivery.jobId !== videoJobId || delivery.projectId !== projectId || delivery.revisionId !== revision
      || delivery.source?.sceneSpecDigest !== specDigest || delivery.video?.verified !== true
      || delivery.source?.sceneSpec?.sha256 !== specSource.file.sha256 || delivery.source?.sceneSpec?.bytes !== specSource.file.bytes
      || delivery.source?.checkpoint?.sha256 !== nativeBinding.sha256 || delivery.source?.checkpoint?.bytes !== nativeBinding.bytes
      || job.delivery?.sha256 !== delivery.video?.sha256 || job.delivery?.bytes !== delivery.video?.bytes)
      fail('SNAPSHOT_VIDEO_CONFLICT', 'Choose a verified completed video job for this exact revision.')
    identity(delivery.video, 'Selected video')
    const videoPath = `renders/${videoJobId}/encoded/${videoJobId}.mp4`
    await addPinned(videoPath, delivery.video, 'selected-video')
    await copyMetadata(jobSource, `renders/${videoJobId}/job.json`, 'video-job')
    await copyMetadata(deliverySource, `renders/${videoJobId}/manifest.json`, 'delivery-manifest')
    video = { jobId: videoJobId, path: videoPath, bytes: delivery.video.bytes, sha256: delivery.video.sha256 }
    videoJob = job
  }
  const images = []
  for (const imageJobId of request.imageJobIds ?? []) {
    checkAbort()
    const jobSource = await json(`renders/${imageJobId}/job.json`), deliverySource = await json(`renders/${imageJobId}/manifest.json`)
    const job = jobSource.value, delivery = deliverySource.value, image = delivery.image
    const frames = delivery.render?.provenance?.frames, sources = delivery.render?.provenance?.sources
    const frame = Array.isArray(frames) && frames.length === 1 ? frames[0] : null
    const source = Array.isArray(sources) ? sources.find(item => item.id === frame?.sourceId) : null
    if (job.jobId !== imageJobId || job.projectId !== projectId || job.revisionId !== revision || job.status !== 'completed'
      || job.deliveryKind !== 'still' || job.delivery?.kind !== 'still' || job.delivery.verified !== true || job.sceneSpecDigest !== specDigest
      || job.frameStart !== job.frameEnd || !Number.isSafeInteger(job.frameStart) || job.frameStart < 1 || job.frameStart > 999999
      || job.filePrefix !== 'frame_' || job.filePadding !== 4 || delivery.schemaVersion !== 'deepblend.still-delivery/v1'
      || delivery.jobId !== imageJobId || delivery.projectId !== projectId || delivery.revisionId !== revision || delivery.source?.sceneSpecDigest !== specDigest
      || delivery.render?.provenance?.coverage !== 'complete' || frame?.frame !== job.frameStart || frame.sha256 !== image?.sha256
      || source?.revisionId !== revision || source.checkpointSha256 !== nativeBinding.sha256
      || job.cameraSelection === undefined && source.cameraId !== job.cameraId
      || image?.frame !== job.frameStart || image.sha256 !== job.delivery.image?.sha256 || image.bytes !== job.delivery.image?.bytes
      || image.width !== job.renderConfig?.resolution?.[0] || image.height !== job.renderConfig?.resolution?.[1]
      || image.width !== job.delivery.image?.width || image.height !== job.delivery.image?.height)
      fail('SNAPSHOT_IMAGE_CONFLICT', `Image ${imageJobId} does not identify the selected version and native checkpoint.`)
    identity(image, 'Selected image')
    const imagePath = `renders/${imageJobId}/frames/frame_${String(job.frameStart).padStart(4, '0')}.png`
    await addPinned(imagePath, image, 'selected-image')
    await copyMetadata(jobSource, `renders/${imageJobId}/job.json`, 'image-job')
    await copyMetadata(deliverySource, `renders/${imageJobId}/manifest.json`, 'image-delivery-manifest')
    images.push({ jobId: imageJobId, frame: image.frame, cameraId: job.cameraId ?? null, path: imagePath,
      bytes: image.bytes, sha256: image.sha256, width: image.width, height: image.height })
  }
  const includedPosters = []
  let selectionDigest = null
  if (isPosterSelection) {
    selectionDigest = posterSelectionDigest(request)
    const { source, selected, filteredRevisionPosters } = await readSelectedPosters(root, request, {
      specDigest, nativeSha256: nativeBinding.sha256, revisionManifest: manifest, snapshots, signal,
    })
    const derivedFrom = sourceFile => ({
      kind: 'poster-selection',
      sourcePath: sourceFile.sourcePath,
      originalBytes: sourceFile.bytes,
      originalSha256: sourceFile.sha256,
      posterSelectionDigest: selectionDigest,
    })
    await writeDerivedMetadata(revisionSource, `${prefix}/revision-manifest.json`, 'derived-revision-manifest', {
      ...manifest,
      posters: filteredRevisionPosters,
      derivedFrom: derivedFrom(revisionSource.file),
    })
    await writeDerivedMetadata(source, source.file.sourcePath, 'derived-poster-manifest', {
      schemaVersion: POSTER_MANIFEST_VERSION,
      projectId,
      revision,
      ...(source.value.updatedAt !== undefined ? { updatedAt: source.value.updatedAt } : {}),
      posters: selected.map(item => item.entry),
      derivedFrom: derivedFrom(source.file),
    })
    const allowedPosterPaths = new Set([`${prefix}/posters/poster-manifest.json`])
    for (const item of selected) {
      checkAbort()
      const { entry, spec: posterSpecFile, specDigest: itemSpecDigest, verifiedSource } = item
      allowedPosterPaths.add(entry.output.path)
      allowedPosterPaths.add(posterSpecFile.file.sourcePath)
      await addPinned(entry.output.path, entry.output, 'poster-image')
      await copyMetadata(posterSpecFile, posterSpecFile.file.sourcePath, 'poster-spec')
      includedPosters.push({
        posterId: entry.posterId,
        path: entry.output.path,
        specPath: posterSpecFile.file.sourcePath,
        template: entry.template,
        headline: entry.content.headline,
        sizePreset: entry.sizePreset,
        width: entry.output.width,
        height: entry.output.height,
        bytes: entry.output.bytes,
        sha256: entry.output.sha256,
        specDigest: itemSpecDigest,
        renderJobId: verifiedSource.renderJobId,
        frame: verifiedSource.frame,
        cameraId: verifiedSource.cameraId,
      })
    }
    for (const memberPath of files.keys()) {
      if (memberPath.startsWith(`${prefix}/posters/`) && !allowedPosterPaths.has(memberPath))
        fail('SNAPSHOT_PATH_CONFLICT', `Unexpected poster member ${memberPath} in selected-poster snapshot plan.`)
    }
  } else if (request.includePosters === true) {
    const { source, posters } = await readPosterSet(root, request, signal)
    if (source) await copyMetadata(source, source.file.sourcePath, 'poster-manifest')
    for (const entry of posters) {
      checkAbort()
      const spec = await readPosterSpec(root, entry, signal)
      await addPinned(entry.output.path, entry.output, 'poster-image')
      await copyMetadata(spec, spec.file.sourcePath, 'poster-spec')
      includedPosters.push({
        posterId: entry.posterId, path: entry.output.path, specPath: spec.file.sourcePath,
        template: entry.template, sizePreset: entry.sizePreset, width: entry.output.width,
        height: entry.output.height, bytes: entry.output.bytes, sha256: entry.output.sha256,
      })
    }
  }
  const sharedObservationAssets = excluded.filter(asset => files.has(asset.path)).map(asset => ({
    assetId: asset.assetId, path: asset.path, reason: 'shared-with-retained-scene-asset', sha256: files.get(asset.path).sha256,
  }))
  const excludedObservationAssets = excluded.filter(asset => !files.has(asset.path))
  const snapshotManifest = {
    schemaVersion: 'deepblend.editable-snapshot/v1', exportId, projectId, revision, sceneSpecDigest: specDigest,
    sceneSpecSha256: specSource.file.sha256, native: { path: `${prefix}/scene.blend`, producer: nativeProducer, bytes: nativeBinding.bytes, sha256: nativeBinding.sha256 },
    selectedVideo: video, selectedImages: images, ...(selectedPreview ? { selectedPreview } : {}),
    ...(isPosterSelection ? {
      posterSelectionMode: SNAPSHOT_POSTER_SELECTION_VERSION,
      posterSelection: request.posterSelection,
      posterSelectionDigest: selectionDigest,
      includedPosters,
    } : request.includePosters === true ? { includePosters: true, includedPosters } : {}),
    assets: assetSources, excludedObservationAssets, sharedObservationAssets,
    guarantees: {
      originalSourceBytesPreserved: !isPosterSelection,
      ...(isPosterSelection ? {
        selectedSourceBytesPreserved: true,
        originalSourceBytesPreservedScope: 'scene-spec.json, scene.blend, retained assets, selected media and selected poster files preserve original bytes; revision-manifest.json and posters/poster-manifest.json are derived filtered manifests.',
        derivedFilteredManifests: [`${prefix}/revision-manifest.json`, `${prefix}/posters/poster-manifest.json`],
      } : {}),
      externalAssetProfile: 'managed-raster-or-locked-gltf-glb-obj',
      assetSelection: 'all-revision-declarations-except-observation-only',
      nativePackedImagesInspected: false, nativeExternalReferencesInspected: false, relocatedReopenVerified: false, licensesVerified: false,
      fullSelfContainmentVerified: false, historicalMetadataMayContainAbsolutePaths: true,
    },
    notes: [
      'Observation-only external reference files are omitted; their original SceneSpec references remain unchanged.',
      'The native file is preserved byte-for-byte. Embedded or packed images, materials, fonts and external native links are not inspected or removed.',
      'Asset license fields are declarations, not clearance. No copyright or complete portability guarantee is made.',
      'Original revision, QA, recipe and delivery metadata is historical evidence; paths in those files are not download or execution instructions.',
      'Native animation and camera behavior is unchanged. Plugin-controlled shot switching is not converted into native camera markers; opening the native file does not promise identical multi-shot rerendering.',
      'This is one selected revision, not an importable copy of the complete project revision history.',
      ...(isPosterSelection ? [
        'For posterSelection exports, revisions/<revision>/revision-manifest.json and revisions/<revision>/posters/poster-manifest.json inside this archive are derived filtered indices containing only the selected posters. Their original project digests are recorded in sources[].originalSha256 and derivedFrom; the source project was not modified. Other historical records, reference paths and embedded resources may still carry project details and are not sanitized.',
      ] : []),
    ], sources: [...originals],
  }
  const licenses = { schemaVersion: 'deepblend.snapshot-licenses/v1', verified: false, assets: assetSources, excludedObservationAssets, sharedObservationAssets }
  const knownCamera = id => typeof id === 'string' && /^[a-zA-Z][a-zA-Z0-9._-]{0,127}$/.test(id)
    && (spec.cameras ?? []).some(camera => camera.id === id) ? `db_camera__${id}` : null
  const integer = (value, min, max) => Number.isSafeInteger(value) && value >= min && value <= max ? value : null
  const resolution = value => Array.isArray(value) && value.length === 2 && value.every(n => integer(n, 1, 16384)) ? `${value[0]}×${value[1]}` : null
  const recordedVideo = videoJob ? [knownCamera(videoJob.cameraId) ? `camera=${knownCamera(videoJob.cameraId)}` : 'camera=not recorded',
    resolution(videoJob.renderConfig?.resolution) ? `resolution=${resolution(videoJob.renderConfig.resolution)}` : null,
    integer(videoJob.renderConfig?.samples, 1, 1000000) ? `samples=${videoJob.renderConfig.samples}` : null,
    integer(videoJob.frameStart, 0, 1000000) !== null && integer(videoJob.frameEnd, 0, 1000000) !== null ? `frames=${videoJob.frameStart}–${videoJob.frameEnd}` : null,
    integer(videoJob.fps, 1, 1000) ? `fps=${videoJob.fps}` : null].filter(Boolean).join('; ') : null
  const imageLines = images.map(image => `- ${image.path} — camera=${knownCamera(image.cameraId) || 'not recorded'}; frame=${image.frame}; resolution=${resolution([image.width, image.height]) || 'not recorded'}`).join('\n')
  const readme = `# 可编辑工程副本 / Editable snapshot\n\n解压整个 ZIP 并保留目录结构，然后在 Blender 中打开 revisions/${revision}/scene.blend。\n这是所选版本的原生工程与源文件副本，不是完整历史工程的导入包。\n${video ? `所选影片：${video.path}\n影片任务记录：${recordedVideo}` : '本副本未附带视频。'}\n${images.length ? `所选图片及任务记录：\n${imageLines}` : '本副本未附带图片。'}\n\n工程默认相机、分辨率和采样可能与上述交付任务不同。若要继续编辑或尝试重渲染，请在 Blender 中选择相应的 db_camera__ 相机并核对输出尺寸、帧范围、帧率、采样及颜色设置；相机名可能被 Blender 截短，请在工程中核对。未记录的相机请查对应任务与交付清单，不要猜测。以上为任务记录，不保证所有帧的实际来源一致；如有分镜、混合来源或恢复渲染，请查看 renders 下对应的 job.json 和 manifest.json。直接重渲染不保证与已交付媒体完全一致。\n\nProject: ${projectId}\nRevision: ${revision}\n\nExtract the complete ZIP, keeping its directory layout. Open revisions/${revision}/scene.blend in Blender to edit the preserved native scene. The original SceneSpec and selected revision evidence are alongside it; retained assets keep their project-relative paths. See snapshot-manifest.json and file-manifest.json for exact source identities.\n\nThe native scene's active camera, resolution and samples can differ from the delivery job. To edit or attempt a rerender, select the relevant db_camera__ camera in Blender and check output size, frame range, frame rate, samples and color settings. Blender may shorten long camera names; confirm them in the project. If the camera is not recorded, inspect the included job and delivery manifest rather than guessing. The settings listed above are job records, not a guarantee that every frame has the same source; consult the included manifests for shot changes, mixed sources or resumed renders. A rerender is not guaranteed to match the delivered media exactly.\n\nThe native file, animation and cameras were not rewritten. Shot switching performed by the plugin from the SceneSpec has not been converted into Blender camera markers, so opening the native file alone does not promise an identical multi-shot render. This archive contains one revision; it is not a complete project history or a supported project reimport package.\n\nObservation-only external reference files may be omitted while their original SceneSpec references remain. Shared texture/resource files stay included. Packed images, native external links, fonts and license clearance were not inspected. Complete self-containment and reopening after relocation have not been verified by this export operation. License fields are recorded declarations, not a copyright guarantee.\n\nHistorical manifests may contain paths from the source computer. Do not treat them as executable instructions or current download paths.\n`
  const previewNote = selectedPreview
    ? `\n附带的已保存预览位于 ${selectedPreview.path}。机位、帧和 SHA256 见 snapshot-manifest.json。\n\nThe saved preview is included at ${selectedPreview.path}. Its camera, frame and SHA256 are recorded in snapshot-manifest.json.\n`
    : ''
  const posterLines = isPosterSelection
    ? includedPosters.map(item => `- ${item.posterId} (${item.headline}) — ${item.sizePreset} ${item.width}×${item.height}; path=${item.path}; sha256=${item.sha256}; source=${item.renderJobId}#${item.frame}`).join('\n')
    : ''
  const posterNote = isPosterSelection
    ? `\n本副本按选稿模式打包（posterSelectionDigest=${selectionDigest}），revisions/${revision}/posters/ 仅包含所选的 ${includedPosters.length} 张海报及对应规格与派生清单；包内 revision-manifest.json 与 posters/poster-manifest.json 为派生筛选文件（原件未改）：\n${posterLines}\n\nThis archive uses selected-poster mode (posterSelectionDigest=${selectionDigest}) and includes only the ${includedPosters.length} confirmed poster(s) under revisions/${revision}/posters/. Package revision-manifest.json and posters/poster-manifest.json are derived filtered indices; the source project was not modified.\n`
    : includedPosters.length
      ? `\n附带的已合成海报位于 revisions/${revision}/posters/（共 ${includedPosters.length} 张）。尺寸、模板与 SHA256 见 snapshot-manifest.json。\n\nIncluded composed posters are saved under revisions/${revision}/posters/ (${includedPosters.length} file(s)); see snapshot-manifest.json for dimensions, templates and SHA256.\n`
      : ''
  for (const [path, value, sourceType] of [['snapshot-manifest.json', snapshotManifest, 'snapshot-manifest'], ['licenses.json', licenses, 'license-declarations'], ['README.md', readme + previewNote + posterNote, 'readme']]) {
    const bytes = Buffer.from(typeof value === 'string' ? value : `${JSON.stringify(value, null, 2)}\n`), name = `${generated.length}.json`
    if (bytes.length > META_LIMIT) fail('SNAPSHOT_LIMIT', 'Generated snapshot metadata exceeds 8 MiB.')
    const sourcePath = `${temporaryDirectory}/${name}`
    await writeFile(join(root, sourcePath), bytes, { flag: 'wx', mode: 0o600 }); generated.push(name)
    add(await pinSnapshotSource(root, sourcePath, { bytes: bytes.length, sha256: digest(bytes) }), path, sourceType)
  }
  return { schemaVersion: 'deepblend.snapshot-plan/v1', request, exportId, createdAt: new Date().toISOString(), files: [...files.values()], generated, summary: snapshotManifest }
}
