import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import BlenderStudio, { StudioConfig, buildReviewerPrompt, composeReferenceComparisonPng } from '@deepblend/dsh-blender-host'
import {
  ASSET_BOUNDS_INSPECTION_VERSION,
  BlenderErrorCode,
  CAMERA_FIT_LIMITS,
  REFERENCE_COMPARISON_VERSION,
  SURFACE_PLACEMENT_LIMITS,
  applyPatchToSpec,
  validateArtisticReview,
  buildVisualReview,
  computeReferenceComparisonLayout,
  encodePng,
  reviewInputsDigest,
  scoreReview,
  validateCameraFitSelection,
  validateSceneSpec,
  validateSurfacePlacementSelection,
  verifyCameraFitReport,
  verifySurfacePlacementReport,
} from '@deepblend/dsh-blender-contracts'
import { composeToolPlane } from '../lib/tool-plane-harness.mjs'
import { nativeFitReport } from '../lib/camera-fit-fixture.mjs'

const productFixture = new URL('../../fixtures/product-turntable/scene-spec.json', import.meta.url)
const interiorFixture = new URL('../../fixtures/interior-room/scene-spec.json', import.meta.url)
const identityMatrix = location => [
  [1, 0, 0, location[0]],
  [0, 1, 0, location[1]],
  [0, 0, 1, location[2]],
  [0, 0, 0, 1],
]

test('reviewMode "scene" adapts multi-subject framing thresholds while keeping "product" backward-compatible', () => {
  const sofaView = [{
    viewId: 'active-camera',
    cameraId: 'cam-room',
    frame: 1,
    width: 1280,
    height: 720,
    metrics: {
      luminance: { mean: 0.42, p05: 0.08, p95: 0.88, clippedDarkFraction: 0.03, clippedBrightFraction: 0.01 },
      objects: [
        {
          id: 'sofa-seat',
          silhouettePixels: 110592,
          visiblePixels: 110592,
          visibleFraction: 1,
          silhouetteCoverage: 0.12,
          frameCoverage: 0.12,
          bbox: [0.58, 0.45, 0.92, 0.82],
          centroid: [0.75, 0.635],
          inFrame: true,
        },
        {
          id: 'coffee-table',
          silhouettePixels: 32000,
          visiblePixels: 32000,
          visibleFraction: 1,
          silhouetteCoverage: 0.035,
          frameCoverage: 0.035,
          bbox: [0.22, 0.55, 0.52, 0.78],
          centroid: [0.37, 0.665],
          inFrame: true,
        },
      ],
    },
  }]

  const productScored = scoreReview(sofaView, { subjectId: 'sofa-seat', reviewMode: 'product' })
  assert.ok(productScored.issues.some(issue => issue.code === 'SUBJECT_OFF_CENTER'))

  const wideRoomView = [{
    ...sofaView[0],
    metrics: {
      luminance: sofaView[0].metrics.luminance,
      objects: [{
        id: 'sofa-seat',
        silhouettePixels: 663552,
        visiblePixels: 663552,
        visibleFraction: 1,
        silhouetteCoverage: 0.72,
        frameCoverage: 0.72,
        bbox: [0.1, 0.1, 0.9, 0.9],
        centroid: [0.5, 0.5],
        inFrame: true,
      }],
    },
  }]
  const productTooLarge = scoreReview(wideRoomView, { subjectId: 'sofa-seat', reviewMode: 'product' })
  assert.ok(productTooLarge.issues.some(issue => issue.code === 'SUBJECT_FILLS_FRAME'))
  const sceneWideOk = scoreReview(wideRoomView, { subjectId: 'sofa-seat', reviewMode: 'scene' })
  assert.equal(sceneWideOk.issues.length, 0)
  assert.equal(sceneWideOk.score, 100)

  const sceneScored = scoreReview(sofaView, { subjectId: 'sofa-seat', reviewMode: 'scene' })
  assert.equal(sceneScored.issues.length, 0)
  assert.equal(sceneScored.score, 100)

  // Empty/nearly invisible views and broken dark exposures still fail in scene mode
  const brokenScene = scoreReview([{
    ...sofaView[0],
    metrics: {
      luminance: { mean: 0.02, p05: 0.0, p95: 0.08, clippedDarkFraction: 0.85, clippedBrightFraction: 0.0 },
      objects: [{ ...sofaView[0].metrics.objects[0], silhouetteCoverage: 0.01, frameCoverage: 0.01 }],
    },
  }], { subjectId: 'sofa-seat', reviewMode: 'scene' })
  assert.ok(brokenScene.issues.some(issue => issue.code === 'SUBJECT_TOO_SMALL'))
  assert.ok(brokenScene.issues.some(issue => issue.code === 'FRAME_UNDEREXPOSED'))

  const outOfFrameScene = scoreReview([{
    ...sofaView[0],
    metrics: {
      luminance: sofaView[0].metrics.luminance,
      objects: [{ ...sofaView[0].metrics.objects[0], silhouettePixels: 0, visiblePixels: 0, silhouetteCoverage: 0, frameCoverage: 0, inFrame: false }],
    },
  }], { subjectId: 'sofa-seat', reviewMode: 'scene' })
  assert.ok(outOfFrameScene.issues.some(issue => issue.code === 'SUBJECT_OUT_OF_FRAME'))

  // buildVisualReview preserves reviewMode and buildReviewerPrompt adds scene guidance without introducing new `null` literals
  const built = buildVisualReview({
    projectId: 'living-room',
    revision: 'r0002',
    digest: 'a'.repeat(64),
    views: sofaView,
    pngs: { 'active-camera': encodePng({ width: 64, height: 64, data: new Uint8Array(64 * 64 * 4).fill(180) }) },
    subjectId: 'sofa-seat',
    reviewMode: 'scene',
    iteration: 0,
    sheetPath: 'revisions/r0002/contact-sheets/review-0.png',
  })
  assert.equal(built.review.reviewMode, 'scene')
  const prompt = buildReviewerPrompt({ ...built.review, referenceImages: [] }, sofaView, null)
  assert.match(prompt, /Review mode: "scene"/)
  assert.match(prompt, /project\.reviewMode\.set/)
  const nullLines = prompt.split('\n').filter(line => /null/.test(line))
  assert.equal(nullLines.length, 2)
})

test('shadowCatcher, reviewMode patch, layout/atmosphere purposes, targetCameraId and digest validation', () => {
  const interior = JSON.parse(readFileSync(interiorFixture, 'utf8'))
  assert.equal(validateSceneSpec(interior).ok, true)

  const switched = applyPatchToSpec(interior, {
    baseRevision: 'r0001',
    operations: [{ op: 'project.reviewMode.set', reviewMode: 'scene' }],
  })
  assert.equal(switched.spec.project.reviewMode, 'scene')
  assert.equal(validateSceneSpec(switched.spec).ok, true)
  assert.notEqual(reviewInputsDigest(interior), reviewInputsDigest(switched.spec))

  // shadowCatcher allowed on mesh/generator entity, rejected on empty
  const validFloorCatcher = applyPatchToSpec(switched.spec, {
    baseRevision: 'r0002',
    operations: [{
      op: 'entity.add',
      entity: {
        id: 'studio-catcher',
        type: 'generator',
        generator: { shape: 'plane', size: 4 },
        transform: { location: [0, 0, 0], rotationEuler: [0, 0, 0], scale: [1, 1, 1] },
        shadowCatcher: true,
        tags: ['environment'],
      },
    }],
  })
  assert.equal(validateSceneSpec(validFloorCatcher.spec).ok, true)
  assert.equal(validFloorCatcher.spec.entities.find(e => e.id === 'studio-catcher').shadowCatcher, true)

  assert.throws(() => applyPatchToSpec(switched.spec, {
    baseRevision: 'r0002',
    operations: [{
      op: 'entity.add',
      entity: {
        id: 'empty-catcher',
        type: 'empty',
        transform: { location: [0, 0, 0], rotationEuler: [0, 0, 0], scale: [1, 1, 1] },
        shadowCatcher: true,
      },
    }],
  }), /PATCH_OPERATION_INVALID/)

  // referenceImage layout & atmosphere purposes + targetCameraId validation & camera.remove guard
  const hashHex = 'c'.repeat(64)
  const withPhotoAsset = {
    ...validFloorCatcher.spec,
    assets: [{ id: 'room-photo', type: 'jpg', sha256: hashHex, path: `assets/raw/${hashHex}.jpg` }],
  }
  const badCameraRefSpec = {
    ...withPhotoAsset,
    project: {
      ...withPhotoAsset.project,
      referenceImages: [{ id: 'room-ref', assetId: 'room-photo', sha256: hashHex, label: 'Living room photo', purposes: ['layout', 'atmosphere'], targetCameraId: 'nonexistent-cam' }],
    },
  }
  assert.equal(validateSceneSpec(badCameraRefSpec).ok, false)

  const goodCameraId = withPhotoAsset.cameras[0].id
  const goodCameraRefSpec = {
    ...withPhotoAsset,
    project: {
      ...withPhotoAsset.project,
      referenceImages: [{ id: 'room-ref', assetId: 'room-photo', sha256: hashHex, label: 'Living room photo', purposes: ['layout', 'atmosphere'], targetCameraId: goodCameraId }],
    },
  }
  assert.equal(validateSceneSpec(goodCameraRefSpec).ok, true)
  assert.throws(() => applyPatchToSpec(goodCameraRefSpec, {
    baseRevision: 'r0003',
    operations: [{ op: 'camera.remove', cameraId: goodCameraId }],
  }))

  const mapped = validateArtisticReview({
    dimensions: {
      geometry: { status: 'pass', viewId: 'active-camera', confidence: 0.9, evidence: 'matched sofa spacing', referenceIds: ['room-ref'] },
      materials: { status: 'pass', viewId: 'active-camera', confidence: 0.9, evidence: 'matched fabric albedo', referenceIds: ['room-ref'] },
      lighting: { status: 'pass', viewId: 'active-camera', confidence: 0.9, evidence: 'matched soft window light', referenceIds: ['room-ref'] },
      goalFit: { status: 'pass', viewId: 'active-camera', confidence: 0.9, evidence: 'matched room layout and atmosphere', referenceIds: ['room-ref'] },
    },
    comparison: { verdict: 'equivalent', viewId: 'active-camera', confidence: 0.8, evidence: 'no baseline' },
  }, new Set(['active-camera']), 0.8, {
    referenceImages: [{ id: 'room-ref', purposes: ['layout', 'atmosphere'] }],
  })
  assert.equal(mapped.status, 'pass')
  assert.equal(mapped.problems.length, 0)
})

test('interior camera-fit and flush-wall surface-placement contracts + host + tools', async t => {
  // Contract selection validation
  validateCameraFitSelection({
    entityIds: ['sofa-seat', 'coffee-table'],
    assetInstanceIds: [],
    frame: 1,
    cameraId: 'cam-main',
    fittedCameraId: 'cam-interior-fit',
    margin: 0.05,
    framingMode: 'interior',
    checkpointSha256: 'a'.repeat(64),
  })
  assert.throws(() => validateCameraFitSelection({
    entityIds: ['sofa-seat'],
    assetInstanceIds: [],
    frame: 1,
    cameraId: 'cam-main',
    fittedCameraId: 'cam-bad',
    framingMode: 'panoramic',
    checkpointSha256: 'a'.repeat(64),
  }))

  validateSurfacePlacementSelection({
    subjectEntityId: 'sofa-seat',
    supportEntityId: 'back-wall',
    frame: 1,
    clearanceMm: 20,
    alignMode: 'flush-wall',
    wallAxis: '+y',
    checkpointSha256: 'a'.repeat(64),
  })
  assert.throws(() => validateSurfacePlacementSelection({
    subjectEntityId: 'sofa-seat',
    supportEntityId: 'back-wall',
    frame: 1,
    clearanceMm: 0,
    alignMode: 'flush-wall',
    checkpointSha256: 'a'.repeat(64),
  }))
  assert.throws(() => validateSurfacePlacementSelection({
    subjectEntityId: 'sofa-seat',
    supportEntityId: 'floor',
    frame: 1,
    clearanceMm: 0,
    alignMode: 'support-z',
    wallAxis: '+y',
    checkpointSha256: 'a'.repeat(64),
  }))

  const root = mkdtempSync(join(tmpdir(), 'deepblend-interior-host-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const recordedFitInputs = []
  const recordedPlacementInputs = []
  const interior = JSON.parse(readFileSync(interiorFixture, 'utf8'))
  const interiorCamId = interior.cameras[0].id
  const samplePng = encodePng({ width: 128, height: 96, data: new Uint8Array(128 * 96 * 4).fill(210) })

  const runtime = {
    getCapabilities: async () => ({
      installed: true,
      sceneFeatures: ['geometry.primitive.dimensions', 'geometry.modifier.subdivision'],
    }),
    compileScene: async input => {
      const spec = JSON.parse(readFileSync(input.sceneSpecPath, 'utf8'))
      const dir = join(dirname(input.sceneSpecPath), 'compiled')
      mkdirSync(dir, { recursive: true })
      writeFileSync(join(dir, 'result.blend'), JSON.stringify({ spec }))
      input.onWorkingDirectory({ directory: dir })
      return { report: { sceneFingerprint: { totalPolygons: 128 }, validation: { ok: true } }, envelope: {} }
    },
    inspectCameraFit: async input => {
      recordedFitInputs.push({ framingMode: input.framingMode, hasBaseline: Boolean(input.baselineCheckpointPath) })
      const report = nativeFitReport(input)
      if (input.framingMode === 'interior') {
        report.framingMode = 'interior'
        if (input.baselineCheckpointPath) {
          const spec = JSON.parse(readFileSync(input.checkpointPath, 'utf8')).spec
          const fitted = spec.cameras.find(c => c.id === input.fittedCameraId)
          if (fitted) report.camera.lens = fitted.lens
        } else {
          report.proposal.lens = 21.5
          report.interiorConstraint = {
            wallClamped: true,
            wallHitEntityId: 'back-wall',
            wallDistanceMeters: 3.3,
            originalLens: 50,
            adjustedLens: 21.5,
          }
        }
      }
      return { envelope: {}, report }
    },
    inspectSurfacePlacement: async input => {
      recordedPlacementInputs.push({ alignMode: input.alignMode, wallAxis: input.wallAxis })
      const spec = JSON.parse(readFileSync(input.checkpointPath, 'utf8')).spec
      const subjectLoc = spec.entities.find(e => e.id === input.subjectEntityId).transform.location
      const wallY = 2.4
      const subjectBackY = subjectLoc[1] + 0.45
      const deltaY = wallY - input.clearanceMm / 1000 - subjectBackY
      const objBox = (loc, yMin, yMax) => ({
        meshObjectCount: 1,
        vertexCount: 8,
        triangleCount: 12,
        rootWorldMatrix: identityMatrix(loc),
        worldBoundsMeters: { min: [-1, yMin, 0], max: [1, yMax, 0.9] },
      })
      return {
        envelope: {},
        report: verifySurfacePlacementReport({
          schemaVersion: 'deepblend.surface-placement/v1',
          axis: 'world-y',
          alignMode: input.alignMode,
          wallAxis: input.wallAxis,
          checkpointSha256: input.checkpointSha256,
          checkpointUnchanged: true,
          frame: input.frame,
          blenderVersion: '5.2.1',
          subjectEntityId: input.subjectEntityId,
          supportEntityId: input.supportEntityId,
          clearanceMm: input.clearanceMm,
          translationMeters: [0, deltaY, 0],
          subjectContactMeters: [0, subjectBackY, 0.4],
          supportContactMeters: [0, wallY, 0.4],
          placedSubjectContactMeters: [0, subjectBackY + deltaY, 0.4],
          subjectTriangleIndex: 0,
          supportTriangleIndex: 0,
          statistics: { candidatePairs: 4 },
          subject: objBox(subjectLoc, subjectBackY - 0.9, subjectBackY),
          support: objBox([0, wallY, 0], wallY, wallY + 0.15),
          ...(input.baselineCheckpointPath ? {
            baselineVerification: {
              checkpointSha256: input.baselineCheckpointSha256,
              checkpointUnchanged: true,
              translationMeters: input.expectedTranslationMeters,
              subjectRigidTranslation: true,
              supportUnchanged: true,
              subjectMaxErrorMeters: 0,
              supportMaxErrorMeters: 0,
              toleranceMeters: SURFACE_PLACEMENT_LIMITS.toleranceMeters,
            },
          } : {}),
        }, input),
      }
    },
    inspectGeometry: async input => ({
      envelope: {},
      report: {
        schemaVersion: ASSET_BOUNDS_INSPECTION_VERSION,
        checkpointSha256: input.checkpointSha256,
        checkpointUnchanged: true,
        frame: input.frame,
        blenderVersion: '5.2.1',
        camera: {
          id: input.cameraId,
          type: 'PERSP',
          margin: input.cameraMargin ?? 0.03,
          clipStartMeters: 0.1,
          clipEndMeters: 100,
        },
        objects: [
          {
            entityId: 'coffee-table',
            type: 'MESH',
            available: true,
            worldBoundsMeters: { min: [-0.6, -0.4, 0], max: [0.6, 0.4, 0.45] },
            worldAxisExtentMm: [1200, 800, 450],
            worldMatrix: identityMatrix([0, 0, 0]),
            scale: [1, 1, 1],
            vertexCount: 8,
            polygonCount: 6,
            cameraProjection: {
              status: 'measured',
              nearestDepthMeters: 2.0,
              farthestDepthMeters: 2.9,
              containedInClip: true,
              normalizedBounds: { min: [0.3, 0.25], max: [0.7, 0.55] },
              containedInFrame: true,
            },
          },
          {
            entityId: 'sofa-seat',
            type: 'MESH',
            available: true,
            worldBoundsMeters: { min: [-1.1, 1.4, 0], max: [1.1, 2.38, 0.85] },
            worldAxisExtentMm: [2200, 980, 850],
            worldMatrix: identityMatrix([0, 1.9, 0]),
            scale: [1, 1, 1],
            vertexCount: 24,
            polygonCount: 12,
            cameraProjection: {
              status: 'measured',
              nearestDepthMeters: 3.4,
              farthestDepthMeters: 4.6,
              containedInClip: true,
              normalizedBounds: { min: [0.15, 0.2], max: [0.85, 0.72] },
              containedInFrame: true,
            },
          },
          {
            entityId: 'back-wall',
            type: 'MESH',
            available: true,
            worldBoundsMeters: { min: [-3, 2.4, 0], max: [3, 2.55, 2.8] },
            worldAxisExtentMm: [6000, 150, 2800],
            worldMatrix: identityMatrix([0, 2.475, 1.4]),
            scale: [1, 1, 1],
            vertexCount: 8,
            polygonCount: 6,
            cameraProjection: {
              status: 'not-fully-in-front',
              nearestDepthMeters: -0.2,
              farthestDepthMeters: 5.5,
              containedInClip: false,
            },
          },
        ],
      },
    }),
    resolveEngineKey: async () => ({ blenderEngine: 'CYCLES', warning: null }),
    renderPreview: async input => {
      mkdirSync(dirname(input.outputPath), { recursive: true })
      writeFileSync(input.outputPath, samplePng)
      return {
        report: {
          frame: input.frame ?? 1,
          width: 128,
          height: 96,
          engine: 'CYCLES',
          cameraId: input.cameraId ?? 'cam-main',
          renderConfig: { samples: 16 },
          cameraFacts: { lensMm: 21.5 },
        },
        envelope: {},
      }
    },
  }

  const ctx = new Context()
  ctx.provide('blenderRuntime', runtime)
  const studio = new BlenderStudio(ctx, StudioConfig({
    workspaceRoot: root,
    projectsRoot: join(root, 'projects'),
    reconcileOnStart: false,
  }))
  const created = await studio.createProject({
    title: 'Interior Room Test',
    sceneSpec: interior,
    saveCheckpoint: true,
    renderPreview: false,
  })
  const projectId = created.projectId

  // Multi-entity cameraSpatialSummary via getScene + blender_scene_get
  const sceneWithGeom = await studio.getScene(projectId, {
    revision: 'r0001',
    geometry: {
      entityIds: ['coffee-table', 'sofa-seat', 'back-wall'],
      frame: 1,
      cameraId: interiorCamId,
    },
  })
  const geom = sceneWithGeom.geometryInspection
  assert.equal(geom.cameraSpatialSummary.cameraId, interiorCamId)
  assert.equal(geom.cameraSpatialSummary.lowestMinZMeters, 0)
  assert.deepEqual(geom.cameraSpatialSummary.frontToBackEntityIds, ['back-wall', 'coffee-table', 'sofa-seat'])
  const sofaSummary = geom.cameraSpatialSummary.entities.find(e => e.entityId === 'sofa-seat')
  assert.equal(sofaSummary.inFrontOfCamera, true)
  assert.equal(sofaSummary.containedInFrame, true)
  assert.deepEqual(sofaSummary.screenCenter, [0.5, 0.46])
  assert.equal(sofaSummary.heightAboveLowestMm, 0)
  const wallSummary = geom.cameraSpatialSummary.entities.find(e => e.entityId === 'back-wall')
  assert.equal(wallSummary.inFrontOfCamera, false)

  // Wire tool plane for blender_camera_fit + blender_place_on_surface + blender_scene_get
  const plane = await composeToolPlane({ studio, services: { blenderRuntime: runtime }, expectAtLeast: 18, label: 'interior-tools' })
  t.after(() => plane.ctx.fiber.dispose())

  const fitRes = await plane.registered.get('blender_camera_fit').execute({
    projectId,
    baseRevision: 'r0001',
    entityIds: ['coffee-table', 'sofa-seat'],
    cameraId: interiorCamId,
    fittedCameraId: 'cam-interior-fit',
    frame: 1,
    margin: 0.05,
    framingMode: 'interior',
    renderPreview: false,
  })
  assert.equal(fitRes.ok, true, fitRes.text)
  assert.equal(fitRes.data.cameraFitReceipt.framingMode, 'interior')
  assert.equal(fitRes.data.cameraFitReceipt.interiorConstraint.wallClamped, true)
  assert.equal(fitRes.data.cameraFitReceipt.interiorConstraint.adjustedLens, 21.5)
  assert.ok(recordedFitInputs.every(item => item.framingMode === 'interior'))

  const placeRes = await plane.registered.get('blender_place_on_surface').execute({
    projectId,
    baseRevision: fitRes.data.revision,
    subjectEntityId: 'sofa-seat',
    supportEntityId: 'back-wall',
    frame: 1,
    clearanceMm: 20,
    alignMode: 'flush-wall',
    wallAxis: '+y',
    renderPreview: false,
  })
  assert.equal(placeRes.ok, true, placeRes.text)
  assert.equal(placeRes.data.surfacePlacementReceipt.alignMode, 'flush-wall')
  assert.equal(placeRes.data.surfacePlacementReceipt.wallAxis, '+y')
  assert.equal(placeRes.data.surfacePlacementReceipt.axis, 'world-y')
  assert.ok(recordedPlacementInputs.every(item => item.alignMode === 'flush-wall' && item.wallAxis === '+y'))

  const sceneGetRes = await plane.registered.get('blender_scene_get').execute({
    projectId,
    geometryEntityIds: ['coffee-table', 'sofa-seat', 'back-wall'],
    geometryFrame: 1,
    geometryCameraId: interiorCamId,
    geometryOnly: true,
  })
  assert.equal(sceneGetRes.ok, true)
  assert.equal(sceneGetRes.data.geometryInspection.cameraSpatialSummary.cameraId, interiorCamId)
})

test('sharp side-by-side reference comparison sheet on renderPreview and renderViews + tools', async t => {
  const root = mkdtempSync(join(tmpdir(), 'deepblend-ref-compare-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const product = JSON.parse(readFileSync(productFixture, 'utf8'))

  const { default: sharp } = await import('sharp')
  const refJpeg = await sharp({
    create: { width: 320, height: 240, channels: 3, background: { r: 64, g: 130, b: 196 } },
  }).jpeg({ quality: 90 }).toBuffer()
  const refPng = encodePng({ width: 320, height: 180, data: new Uint8Array(320 * 180 * 4).fill(120) })
  const renderPng = encodePng({ width: 640, height: 360, data: new Uint8Array(640 * 360 * 4).fill(200) })

  // Direct sharp composer check with XML special characters in label
  const refFile = join(root, 'ref.jpg')
  const renderFile = join(root, 'render.png')
  writeFileSync(refFile, refJpeg)
  writeFileSync(renderFile, renderPng)
  const direct = await composeReferenceComparisonPng({
    referencePath: refFile,
    renderPath: renderFile,
    reference: {
      id: 'photo-living-room',
      role: 'layout-reference',
      label: 'Modern Studio & Sofa <Draft #1>',
      purposes: ['layout', 'atmosphere'],
      targetCameraId: 'cam-hero',
    },
    render: {
      revision: 'r0002',
      cameraId: 'cam-hero',
      frame: 12,
      lensMm: 28,
      engine: 'CYCLES',
      sha256: createHash('sha256').update(renderPng).digest('hex'),
    },
    showGuides: true,
  })
  assert.equal(direct.schemaVersion, REFERENCE_COMPARISON_VERSION)
  const expectedLayout = computeReferenceComparisonLayout({
    referenceWidth: 320,
    referenceHeight: 240,
    renderWidth: 640,
    renderHeight: 360,
    showGuides: true,
  })
  assert.equal(direct.width, expectedLayout.width)
  assert.equal(direct.height, expectedLayout.height)
  const directMeta = await sharp(direct.buffer).metadata()
  assert.equal(directMeta.format, 'png')
  assert.equal(directMeta.width, direct.width)
  assert.equal(directMeta.height, direct.height)

  // Full Host + Tool Plane integration (ingest PNG reference -> bind targetCameraId -> renderPreview/renderViews compareReferenceId)
  const savedAttachments = []
  const runtime = {
    getCapabilities: async () => ({ installed: true, sceneFeatures: [] }),
    compileScene: async input => {
      const dir = join(dirname(input.sceneSpecPath), 'compiled')
      mkdirSync(dir, { recursive: true })
      writeFileSync(join(dir, 'result.blend'), 'ok')
      input.onWorkingDirectory({ directory: dir })
      return { report: { sceneFingerprint: { totalPolygons: 24 }, validation: { ok: true } }, envelope: {} }
    },
    resolveEngineKey: async () => ({ blenderEngine: 'CYCLES', warning: null }),
    renderPreview: async input => {
      mkdirSync(dirname(input.outputPath), { recursive: true })
      writeFileSync(input.outputPath, renderPng)
      return {
        report: {
          frame: input.frame ?? 1,
          width: 640,
          height: 360,
          engine: 'CYCLES',
          cameraId: input.cameraId ?? product.cameras[0].id,
          renderConfig: { samples: 16 },
          cameraFacts: { lensMm: 50 },
        },
        envelope: {},
      }
    },
    renderViews: async input => {
      const pngs = {}
      const views = input.views.map(view => {
        pngs[view.id] = renderPng
        return {
          viewId: view.id,
          role: view.role,
          cameraId: view.cameraId,
          frame: view.frame,
          width: 640,
          height: 360,
          engine: 'CYCLES',
          outputPath: `${view.id}.png`,
          renderConfig: { samples: 16 },
          cameraFacts: { lensMm: 50 },
          metrics: {
            luminance: { mean: 0.45, p05: 0.1, p95: 0.9, clippedDarkFraction: 0.01, clippedBrightFraction: 0.01 },
            objects: [{ id: 'watch-body', silhouettePixels: 18000, visiblePixels: 18000, visibleFraction: 1, coverage: 0.08, bbox: [0.35, 0.35, 0.65, 0.65], centroid: [0.5, 0.5], inFrame: true }],
          },
        }
      })
      return {
        report: { views, blenderVersion: '5.2.1' },
        pngs,
        durationMs: 12,
        envelope: {},
      }
    },
  }

  const ctx = new Context()
  ctx.provide('blenderRuntime', runtime)
  const studio = new BlenderStudio(ctx, StudioConfig({
    workspaceRoot: root,
    projectsRoot: join(root, 'projects'),
    reconcileOnStart: false,
  }))

  const refInputFile = join(root, 'room-ref.png')
  writeFileSync(refInputFile, refPng)
  const created = await studio.createProject({ title: 'Compare Room', sceneSpec: product, saveCheckpoint: false, renderPreview: false })
  const ingested = await studio.ingestAsset({ projectId: created.projectId, sourcePath: refInputFile, assetId: 'room-ref-asset' })
  const targetCameraId = product.cameras[0].id
  const patched = await studio.applyScenePatch({
    projectId: created.projectId,
    baseRevision: created.revision.revision,
    operations: [
      { op: 'asset.add', asset: { id: 'room-ref-asset', type: 'png', path: ingested.path, sha256: ingested.sha256 } },
      { op: 'project.reviewMode.set', reviewMode: 'scene' },
      {
        op: 'project.brief.set',
        goal: 'Match the room photo perspective and atmosphere.',
        referenceImages: [{
          id: 'room-photo-ref',
          assetId: 'room-ref-asset',
          sha256: ingested.sha256,
          label: 'Reference room',
          purposes: ['layout', 'atmosphere'],
          targetCameraId,
        }],
      },
    ],
    saveCheckpoint: true,
    renderPreview: false,
  })
  const patchedScene = await studio.getScene(created.projectId, { revision: patched.revision })
  assert.equal(patchedScene.project.reviewMode, 'scene')

  const previewCompared = await studio.renderPreview({
    projectId: created.projectId,
    revision: patched.revision,
    cameraId: targetCameraId,
    compareReferenceId: 'room-photo-ref',
    compareGuides: true,
  })
  assert.equal(previewCompared.comparisonSheet.slot, 'reference-comparison')
  assert.equal(previewCompared.comparisonSheet.referenceId, 'room-photo-ref')
  assert.equal(previewCompared.comparisonSheet.targetCameraId, targetCameraId)
  assert.equal(previewCompared.comparisonSheet.comparedCameraId, targetCameraId)

  const attachments = {
    saveImage: async input => {
      const ref = {
        attachmentId: 'sha256:' + createHash('sha256').update(input.data).digest('hex'),
        mediaType: 'image/png',
        bytes: input.data.length,
      }
      savedAttachments.push(ref)
      return ref
    },
    readImage: async ref => ({ ref, data: Buffer.alloc(0) }),
  }
  const plane = await composeToolPlane({ studio, services: { attachments, blenderRuntime: runtime }, expectAtLeast: 18, label: 'compare-tools' })
  t.after(() => plane.ctx.fiber.dispose())

  const toolPreview = await plane.registered.get('blender_preview_render').execute({
    projectId: created.projectId,
    revision: patched.revision,
    cameraId: targetCameraId,
    compareReferenceId: 'room-photo-ref',
    compareGuides: false,
  })
  assert.equal(toolPreview.ok, true, toolPreview.text)
  assert.equal(toolPreview.data.comparisonSheet.slot, 'reference-comparison')
  assert.equal(toolPreview.data.comparisonSheet.showGuides, false)
  assert.ok(toolPreview.image?.attachmentId || savedAttachments.length >= 1)

  const toolViews = await plane.registered.get('blender_preview_views').execute({
    projectId: created.projectId,
    revision: patched.revision,
    compareReferenceId: 'room-photo-ref',
    compareGuides: true,
  })
  assert.equal(toolViews.ok, true, toolViews.text)
  assert.equal(toolViews.data.reviewMode, 'scene')
  assert.equal(toolViews.data.comparisonSheet.slot, 'reference-comparison')
  assert.equal(toolViews.data.comparisonSheet.comparedCameraId, targetCameraId)
})
