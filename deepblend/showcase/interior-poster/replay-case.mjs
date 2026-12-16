#!/usr/bin/env node
/**
 * End-to-end showcase runner for `interior-poster`:
 * 1. Generate or load original MIT reference interior photo (`reference-living-room.png`)
 * 2. Create Host project, ingest reference image (`layout` + `atmosphere`), set `reviewMode: "scene"`
 * 3. Run side-by-side reference comparison render (`compareReferenceId`, `compareGuides: true`)
 * 4. Run 3/4 clay diagnostic render (`mode: "clay"`)
 * 5. Run 2560x1440 Cycles AgX final still render (`startFinalRender`)
 * 6. Verify `shadowCatcher: true` + `filmTransparent: true` transparent shadow pass on floor
 * 7. Compose 3:4 & 16:9 posters via native `studio.composePoster` (`sharp@0.35.5 + SVG`)
 * 8. Export editable snapshot ZIP (`includePreview: true`, `includePosters: true`), extract,
 *    and reopen `.blend` in real Blender to confirm structural & asset integrity.
 */

import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import LocalSubprocess from '@deepseek-ai/dsh-subprocess-local'
import Provider, { ProviderConfig } from '@deepblend/dsh-blender-provider-local'
import Studio from '@deepblend/dsh-blender-host'
import { decodePng, sha256, validateSceneSpec } from '@deepblend/dsh-blender-contracts'
import yauzl from 'yauzl'

const ROOT = resolve(import.meta.dirname, '../../..')
const CASE_DIR = import.meta.dirname
const ASSETS_DIR = join(ROOT, 'deepblend/docs/assets/showcase/interior-poster')
const BLENDER = process.env.DEEPBLEND_BLENDER_PATH ?? '/Users/hxb/workspace/deep-blend/.tools/Blender.app/Contents/MacOS/Blender'
const PUBLISH = process.argv.includes('--publish')
const RENDER_REFERENCE = process.argv.includes('--render-reference')

function stripPngMetadata(bytes) {
  const chunks = [bytes.subarray(0, 8)]
  for (let offset = 8; offset < bytes.length;) {
    const end = offset + 12 + bytes.readUInt32BE(offset)
    assert(end <= bytes.length, 'Truncated PNG chunk')
    const kind = bytes.toString('ascii', offset + 4, offset + 8)
    if (!['tEXt', 'iTXt', 'zTXt', 'tIME', 'eXIf'].includes(kind)) {
      chunks.push(bytes.subarray(offset, end))
    }
    offset = end
  }
  return Buffer.concat(chunks)
}

function buildConceptReferenceScene() {
  const spec = JSON.parse(readFileSync(join(ROOT, 'deepblend/recipes/interior-living/scene-spec.json'), 'utf8'))
  spec.project = {
    id: 'concept-living-ref',
    title: 'Golden Hour Reference Study',
    goal: 'Original MIT procedural interior concept photograph used as layout and atmosphere reference.',
    units: 'metric',
    fps: 24,
    frameStart: 1,
    frameEnd: 3,
    aspectRatio: '4:3',
    activeCamera: 'ref-cam',
    reviewMode: 'scene',
  }
  // Distinct golden-hour palette & opposite-corner angle so reference != reconstructed camera/colors
  const mat = id => spec.materials.find(m => m.id === id)
  mat('sofa-linen').parameters.baseColor = [0.24, 0.28, 0.22, 1]
  mat('rug-boucle').parameters.baseColor = [0.68, 0.56, 0.44, 1]
  mat('wall-plaster').parameters.baseColor = [0.85, 0.78, 0.68, 1]
  mat('pillow-terracotta').parameters.baseColor = [0.65, 0.34, 0.2, 1]
  mat('pillow-sage').parameters.baseColor = [0.84, 0.78, 0.66, 1]
  spec.lights.find(l => l.id === 'window-sun').color = [1, 0.74, 0.45, 1]
  spec.lights.find(l => l.id === 'window-sun').energy = 19
  spec.lights.find(l => l.id === 'floor-lamp-glow').energy = 160
  spec.cameras = [
    {
      id: 'ref-cam',
      role: 'active-camera',
      lens: 34,
      sensorWidth: 36,
      clipping: [0.05, 50],
      transform: { location: [-0.95, -2.18, 1.34], scale: [1, 1, 1] },
      targetPoint: [0.28, 0.92, 0.68],
    },
  ]
  spec.shots = []
  spec.animationTracks = []
  spec.renderProfiles = {
    preview: {
      engine: 'cycles',
      resolution: [1280, 960],
      samples: 48,
      filmTransparent: false,
      colorManagement: { viewTransform: 'AgX', exposure: 0.05 },
      maxSamplesBudget: 128,
    },
    final: {
      engine: 'cycles',
      resolution: [1280, 960],
      samples: 48,
      filmTransparent: false,
      colorManagement: { viewTransform: 'AgX', exposure: 0.05 },
      maxSamplesBudget: 128,
    },
  }
  return spec
}

async function waitForFinalJob(studio, projectId, jobId) {
  const deadline = Date.now() + 600_000
  while (Date.now() < deadline) {
    const job = studio.renderJobs.read(projectId, jobId)
    if (job.status === 'completed') return job
    if (job.status === 'failed' || job.status === 'cancelled') {
      throw new Error(`Render job ${jobId} ${job.status}: ${job.error?.message ?? 'unknown error'}`)
    }
    await new Promise(resolveDelay => setTimeout(resolveDelay, 1000))
  }
  throw new Error(`Render job ${jobId} timed out`)
}

async function waitForSnapshotReady(studio, handle) {
  const deadline = Date.now() + 120_000
  while (Date.now() < deadline) {
    const status = await studio.editableSnapshots.get({ projectId: handle.projectId, exportId: handle.exportId })
    if (status.state === 'ready') return status
    if (status.state === 'failed' || status.state === 'cancelled') {
      throw new Error(`Editable snapshot ${handle.exportId} failed: ${status.error?.message ?? status.state}`)
    }
    await new Promise(resolveDelay => setTimeout(resolveDelay, 300))
  }
  throw new Error('Editable snapshot timed out')
}

function extractZip(zipBytes, destDir) {
  return new Promise((resolvePromise, reject) => {
    const entries = []
    yauzl.fromBuffer(zipBytes, { lazyEntries: true }, (err, zip) => {
      if (err) return reject(err)
      zip.readEntry()
      zip.on('entry', entry => {
        entries.push(entry.fileName)
        if (/\/$/.test(entry.fileName)) {
          mkdirSync(join(destDir, entry.fileName), { recursive: true })
          zip.readEntry()
          return
        }
        zip.openReadStream(entry, (streamErr, stream) => {
          if (streamErr) return reject(streamErr)
          const chunks = []
          stream.on('data', chunk => chunks.push(chunk))
          stream.on('end', () => {
            const outPath = join(destDir, entry.fileName)
            mkdirSync(dirname(outPath), { recursive: true })
            writeFileSync(outPath, Buffer.concat(chunks))
            zip.readEntry()
          })
          stream.on('error', reject)
        })
      })
      zip.on('end', () => resolvePromise(entries))
      zip.on('error', reject)
    })
  })
}

async function run() {
  assert(existsSync(BLENDER), `Blender binary not found at ${BLENDER}`)
  const scratch = mkdtempSync(join(tmpdir(), 'deepblend-interior-poster-'))
  const ctx = new Context()
  try {
    ctx.plugin(LocalSubprocess)
    ctx.plugin(Provider, ProviderConfig({ blenderPath: BLENDER, workspaceRoot: scratch, timeoutMs: 360_000 }))
    ctx.plugin(Studio, {
      workspaceRoot: scratch,
      projectsRoot: join(scratch, 'projects'),
      maxPreviewSamples: 128,
      reconcileOnStart: false,
    })
    await new Promise(resolveDelay => setTimeout(resolveDelay, 300))
    const studio = ctx.get('blenderStudio')

    // Step 1: Reference interior image (generate fresh MIT Cycles render when publishing or requested)
    const repoRefPath = join(ASSETS_DIR, 'reference-living-room.png')
    let refBytes
    if (PUBLISH || RENDER_REFERENCE || !existsSync(repoRefPath)) {
      console.log('1/8 Rendering MIT procedural reference photo (1280x960 Cycles AgX)...')
      const refSpec = buildConceptReferenceScene()
      const refChecked = validateSceneSpec(refSpec)
      assert.equal(refChecked.ok, true, refChecked.summary)
      const refProject = await studio.createProject({
        title: 'ref-photo-study',
        sceneSpec: refSpec,
        saveCheckpoint: true,
        renderPreview: true,
        previewCameraId: 'ref-cam',
      })
      const refArt = await studio.readArtifact({ projectId: refProject.projectId, path: refProject.revision.previews.at(-1).path })
      refBytes = stripPngMetadata(refArt.bytes)
    } else {
      refBytes = readFileSync(repoRefPath)
    }
    const stagedRefPath = join(scratch, 'reference-living-room.png')
    writeFileSync(stagedRefPath, refBytes)

    // Step 2: Create main interior reconstruction project
    console.log('2/8 Creating main interior project & ingesting reference photo...')
    const sceneSpec = JSON.parse(readFileSync(join(CASE_DIR, 'scene-spec.json'), 'utf8'))
    assert.equal(validateSceneSpec(sceneSpec).ok, true)
    const created = await studio.createProject({
      title: sceneSpec.project.title,
      sceneSpec,
      saveCheckpoint: true,
      renderPreview: false,
    })
    const projectId = created.projectId

    const ingested = await studio.ingestAsset({
      projectId,
      sourcePath: stagedRefPath,
      type: 'png',
    })
    const patched = await studio.applyScenePatch({
      projectId,
      baseRevision: created.revision.revision,
      saveCheckpoint: true,
      renderPreview: false,
      operations: [
        {
          op: 'asset.add',
          asset: {
            id: 'room-ref-asset',
            type: 'png',
            path: ingested.path,
            sha256: ingested.sha256,
          },
        },
        {
          op: 'project.reviewMode.set',
          reviewMode: 'scene',
        },
        {
          op: 'project.brief.set',
          goal: sceneSpec.project.goal,
          referenceImages: [
            {
              id: 'living-room-ref',
              assetId: 'room-ref-asset',
              sha256: ingested.sha256,
              label: 'Golden Hour Reference Lounge',
              purposes: ['layout', 'atmosphere'],
              targetCameraId: 'hero',
            },
          ],
        },
      ],
    })
    const mainRevision = typeof patched.revision === 'string' ? patched.revision : patched.revision.revision
    assert(typeof mainRevision === 'string' && mainRevision.startsWith('r'), `Unexpected revision: ${JSON.stringify(patched)}`)

    // Step 3: Hero preview + side-by-side reference comparison sheet via renderPreview + compareReferenceId
    console.log('3/8 Rendering hero preview & side-by-side reference comparison (compareGuides: true)...')
    const compareRun = await studio.renderPreview({
      projectId,
      revision: mainRevision,
      cameraId: 'hero',
      compareReferenceId: 'living-room-ref',
      compareGuides: true,
    })
    assert(compareRun.comparisonSheet?.path, 'Expected side-by-side comparisonSheet')
    const compareBytes = stripPngMetadata((await studio.readArtifact({ projectId, path: compareRun.comparisonSheet.path })).bytes)

    // Step 4: 3/4 Clay white-model diagnostic render
    console.log('4/8 Rendering 3/4 clay structural review pass...')
    const clayRun = await studio.renderViews({
      projectId,
      revision: mainRevision,
      mode: 'clay',
      width: 1280,
      height: 720,
      samples: 32,
      views: [{ id: 'clay-3quarter', cameraId: 'sofa-nook', frame: 1 }],
    })
    const clayBytes = stripPngMetadata((await studio.readArtifact({ projectId, path: clayRun.artifacts[0].path })).bytes)

    // Step 5: 2560x1440 Cycles AgX Final Still Render
    console.log('5/8 Rendering 2560x1440 Cycles AgX final hero image (128 samples)...')
    const started = await studio.startFinalRender({
      projectId,
      revision: mainRevision,
      cameraId: 'hero',
      deliveryKind: 'still',
      frameStart: 1,
      frameEnd: 1,
    })
    const finalJob = await waitForFinalJob(studio, projectId, started.jobId)
    const heroFramePath = `renders/${finalJob.jobId}/frames/frame_0001.png`
    const heroBytes = stripPngMetadata((await studio.readArtifact({ projectId, path: heroFramePath })).bytes)
    const heroDecoded = decodePng(heroBytes)
    assert.equal(heroDecoded.width, 2560)
    assert.equal(heroDecoded.height, 1440)

    // Step 6: Verify shadowCatcher + filmTransparent floor shadow pass on revision variant r0003
    console.log('6/8 Verifying shadowCatcher + filmTransparent transparent floor shadow pass...')
    const floorEntity = structuredClone(sceneSpec.entities.find(entity => entity.id === 'floor'))
    const shadowPatch = await studio.applyScenePatch({
      projectId,
      baseRevision: mainRevision,
      saveCheckpoint: true,
      renderPreview: false,
      operations: [
        { op: 'entity.remove', entityId: 'floor' },
        { op: 'entity.add', entity: { ...floorEntity, shadowCatcher: true } },
        {
          op: 'render.profile.set',
          profileName: 'preview',
          profile: {
            resolution: [640, 360],
            samples: 24,
            filmTransparent: true,
          },
        },
      ],
    })
    const shadowRevision = typeof shadowPatch.revision === 'string' ? shadowPatch.revision : shadowPatch.revision.revision
    const shadowPreview = await studio.renderPreview({
      projectId,
      revision: shadowRevision,
      cameraId: 'hero',
    })
    assert.equal(shadowPreview.profile?.filmTransparent, true, 'Expected filmTransparent: true on shadowCatcher pass')
    const shadowBlend = join(studio.store.revisionDirectory(projectId, shadowRevision), 'scene.blend')
    const shadowVerifyOut = execFileSync(
      BLENDER,
      [
        '-b',
        shadowBlend,
        '--python-expr',
        'import bpy, json; floor = next(o for o in bpy.data.objects if o.get("deepblend_id") == "floor" and o.type == "MESH"); print("SHADOW_CHECK:" + json.dumps({"filmTransparent": bpy.context.scene.render.film_transparent, "isShadowCatcher": floor.is_shadow_catcher}))',
      ],
      { encoding: 'utf8', timeout: 60_000 },
    )
    const shadowMatch = shadowVerifyOut.match(/SHADOW_CHECK:(\{[^\n]+\})/)
    assert(shadowMatch, 'Blender failed to verify shadowCatcher pass')
    const shadowFacts = JSON.parse(shadowMatch[1])
    assert.equal(shadowFacts.filmTransparent, true)
    assert.equal(shadowFacts.isShadowCatcher, true)
    const shadowBytes = (await studio.readArtifact({ projectId, path: shadowPreview.artifacts[0].path })).bytes
    const shadowDecoded = decodePng(shadowBytes)
    assert.equal(shadowDecoded.width, 640)
    assert.equal(shadowDecoded.height, 360)

    // Step 7: Compose 3:4 & 16:9 posters via native Host composePoster (sharp@0.35.5 + SVG)
    console.log('7/8 Composing 3:4 vertical & 16:9 wide posters with sharp + SVG...')
    const posterConfig = JSON.parse(readFileSync(join(CASE_DIR, 'poster-spec.json'), 'utf8'))
    const posterOutputs = new Map()
    for (const entry of posterConfig.posters) {
      const result = await studio.composePoster({
        projectId,
        revision: mainRevision,
        renderJobId: finalJob.jobId,
        frame: 1,
        ...entry.request,
      })
      const pngBytes = stripPngMetadata((await studio.readArtifact({ projectId, path: result.poster.path })).bytes)
      posterOutputs.set(entry.file, { meta: result.poster, bytes: pngBytes })
    }

    // Step 8: Export editable ZIP (with preview + posters) and reopen `.blend` in real Blender
    console.log('8/8 Exporting editable ZIP (includePreview + includePosters) and reopening in Blender...')
    const exportHandle = await studio.editableSnapshots.createForAgent({
      projectId,
      revision: mainRevision,
      includePreview: true,
      cameraId: 'hero',
      includePosters: true,
    })
    const ready = await waitForSnapshotReady(studio, exportHandle)
    const openedZip = await studio.editableSnapshots.open({
      projectId,
      exportId: exportHandle.exportId,
      expectedStoreIdentity: studio.editableSnapshots.storeIdentity,
    })
    const zipChunks = []
    for await (const chunk of openedZip.stream) zipChunks.push(chunk)
    await openedZip.close?.()
    const zipBytes = Buffer.concat(zipChunks)
    const extractDir = join(scratch, 'extracted-editable-zip')
    const zipEntries = await extractZip(zipBytes, extractDir)
    const zipBlendPath = `revisions/${mainRevision}/scene.blend`
    assert(zipEntries.includes(zipBlendPath), `Editable ZIP must contain ${zipBlendPath}`)
    assert(zipEntries.some(name => name.includes('posters/') && name.endsWith('.png')), 'Editable ZIP must contain composed posters')

    const blenderCheckOut = execFileSync(
      BLENDER,
      [
        '-b',
        join(extractDir, zipBlendPath),
        '--python-expr',
        'import bpy, json; print("BLEND_CHECK:" + json.dumps({"objects": len(bpy.data.objects), "cameras": len(bpy.data.cameras), "materials": len(bpy.data.materials)}))',
      ],
      { encoding: 'utf8', timeout: 60_000 },
    )
    const checkMatch = blenderCheckOut.match(/BLEND_CHECK:(\{[^\n]+\})/)
    assert(checkMatch, 'Blender failed to verify extracted scene.blend')
    const blendStats = JSON.parse(checkMatch[1])
    assert.ok(blendStats.objects >= 65, `Expected >=65 Blender objects, got ${blendStats.objects}`)

    const filesToWrite = {
      'reference-living-room.png': refBytes,
      'reference-vs-render.png': compareBytes,
      'clay-3quarter.png': clayBytes,
      'hero-2560x1440.png': heroBytes,
      'poster-vertical-3x4.png': posterOutputs.get('poster-vertical-3x4.png').bytes,
      'poster-wide-16x9.png': posterOutputs.get('poster-wide-16x9.png').bytes,
    }

    const imageRecords = Object.entries(filesToWrite).map(([file, bytes]) => {
      const img = decodePng(bytes)
      return {
        file,
        path: `deepblend/docs/assets/showcase/interior-poster/${file}`,
        sha256: sha256(bytes),
        bytes: bytes.length,
        width: img.width,
        height: img.height,
        license: 'MIT',
        author: 'DeepBlend contributors',
      }
    })

    if (PUBLISH) {
      mkdirSync(ASSETS_DIR, { recursive: true })
      for (const [file, bytes] of Object.entries(filesToWrite)) {
        writeFileSync(join(ASSETS_DIR, file), bytes)
      }
      const manifest = {
        schemaVersion: 'deepblend.interior-showcase/v1',
        caseId: 'interior-poster',
        title: sceneSpec.project.title,
        recipeOrigin: 'deepblend.interior-living@1.0.0',
        reviewMode: 'scene',
        license: 'MIT',
        author: 'DeepBlend contributors',
        original: true,
        sourceRepository: 'https://github.com/pearjelly/deep-blend',
        sceneSpecSha256: sha256(readFileSync(join(CASE_DIR, 'scene-spec.json'))),
        posterSpecSha256: sha256(readFileSync(join(CASE_DIR, 'poster-spec.json'))),
        verification: {
          blenderVersion: '5.2.1 LTS',
          posterRenderer: 'deepblend.sharp-svg/v1',
          referenceComparisonGuides: true,
          shadowCatcherPass: {
            revision: shadowRevision,
            filmTransparent: shadowFacts.filmTransparent,
            isShadowCatcher: shadowFacts.isShadowCatcher,
          },
          editableSnapshot: {
            archiveBytes: zipBytes.length,
            archiveSha256: sha256(zipBytes),
            includePosters: true,
            entryCount: zipEntries.length,
            blenderReopenObjects: blendStats.objects,
            blenderReopenCameras: blendStats.cameras,
            blenderReopenMaterials: blendStats.materials,
            readyState: ready.state,
          },
        },
        images: imageRecords,
      }
      writeFileSync(join(CASE_DIR, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n')
      console.log('Published showcase PNGs & manifest.json successfully.')
    } else {
      console.log('Verified interior-poster showcase end-to-end:', JSON.stringify({
        images: imageRecords.map(r => ({ file: r.file, width: r.width, height: r.height, bytes: r.bytes })),
        shadowFacts,
        blendStats,
      }))
    }
  } finally {
    await ctx.fiber.dispose().catch(() => {})
    rmSync(scratch, { recursive: true, force: true })
  }
}

run().catch(error => {
  console.error(error)
  process.exitCode = 1
})
