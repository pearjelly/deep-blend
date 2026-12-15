/**
 * M1 model-visible tools: the batch SceneSpec loop.
 *
 * Plane: Agent preset (SPEC §4.2, §4.3). This module registers tools and
 * publishes NOTHING — it consumes `blenderStudio` from the Host composition.
 *
 * WHICH TOOLS EXIST, AND WHY ONLY THESE
 * -------------------------------------
 * SPEC §11 lists twelve tools for the finished product. M1 registers six, plus
 * the M0 `blender_capabilities`, and the rule for the gap is the M0 rule:
 * **a tool the model can see is a promise the runtime must keep.** So
 * `blender_final_render`, `blender_export`, `blender_asset_ingest`,
 * `blender_job_status` and `blender_job_cancel` are deliberately absent rather
 * than registered-and-throwing: their host services arrive in M3, and a model
 * that can see `blender_final_render` would reasonably plan around it.
 *
 * WHAT THE TOOL DESCRIPTIONS ARE DOING
 * ------------------------------------
 * They are the API documentation the model actually reads, so they carry the
 * facts a caller cannot discover from the schema: that a write needs the current
 * `baseRevision`, that a stale one is refused rather than merged, that an
 * identical retry is safe, and — most importantly — that `preview_render` needs
 * a `.blend` checkpoint, which is why a patch that should be visible must set
 * `saveCheckpoint`.
 *
 * Owner: DeepBlend Studio — M1
 */

import { defineTool } from '@deepseek-ai/dsh-tools'
import { renderInspection } from './inspection.js'
import { imageForCallingModel } from './image-delivery.js'
import { attachCommittedPreview, attachVerifiedRenderedImage } from './committed-preview.js'

import {
  SCENE_OPERATION_NAMES,
  CAMERA_UPDATE_FIELDS,
  CAMERA_TARGET_UPDATE_HINT,
  BlenderError,
  BlenderErrorCode,
  CREATION_REQUEST_VERSION,
  BlenderWarningCode,
  warning,
  verifyGeometryReport,
  validateGeometrySelection,
} from '@deepblend/dsh-blender-contracts'

import {
  TOOL_OUTPUT,
  TOOL_OUTPUT_WITH_IMAGE,
  canonicalCall,
  definedFields,
  describeRevision,
  renderFailure,
  renderSuccess,
  requestApproval,
  resolveStudio,
} from './shared.js'
import { compareSurfaceReports } from './geometry-comparison.js'
import { readEntitySource } from './scene-source.js'
import { expandEntityCopies } from './entity-copies.js'
import { validateAssemblyPairs, readAssemblyOrigins, compareAssemblyOrigins, compareGeometryReports } from './assembly-origins.js'

/** A short parameter description of a SceneSpec engine key. */
const ENGINE_KEY_DESCRIPTION =
  'Render engine: "cycles" (path traced — correct metal, glass and shadows; the default), ' +
  '"eevee" (fast rasterised preview), or "workbench" (solid shading, no materials). ' +
  'If the installed Blender cannot run the requested engine it is downgraded and a warning is returned.'

/** Shared shape for the `sceneSpec` parameter of project_create. */
const SCENE_SPEC_PARAMETER = {
  type: 'object',
  additionalProperties: true,
  description:
    'A complete SceneSpec v1 document to seed the project with. Mutually exclusive with recipe. Omit both to start from a minimal, ' +
    'immediately renderable scaffold (one cube, one camera, one area light, both render profiles), ' +
    'then build the scene with blender_scene_patch — that route is usually better, because each patch ' +
    'is a reviewable revision instead of one large opaque document. ' +
    'Top-level keys: schemaVersion, project, assets[], materials[], entities[], lights[], cameras[], ' +
    'shots[], animationTracks[], renderProfiles{preview,final}. project.reviewSubjectId optionally selects an existing non-empty main review entity without moving cameras. ' +
    'A generator entity is `{id,type:"generator",generator:{shape,size|radius|depth|majorRadius|minorRadius,bevel?},' +
    'materialId,transform:{location,rotationEuler,scale}}` where shape is one of ' +
    'cube, rounded_box, uv_sphere, cylinder, cone, plane, torus, lathe, curve, handled_cup, mesh. ' +
    'Mesh builds authored control geometry from vertices:[[x,y,z],...] in object-local space and faces:[[vertexIndex,...],...] with 3-32 distinct in-range indices per face; winding is preserved. ' +
    'Limits: 32768 vertices, 32768 faces, 131072 total face corners, coordinates within +/-1000000. ' +
    'Optional faceUvs supplies one [u,v] pair per face corner; omitted uses planar UVs. smooth:true interpolates normals without changing geometry. ' +
    'Use mesh for asymmetric surfaces; it accepts data only, no formulas/scripts. Validate and inspect actual geometry, normals and renders; valid indices do not certify appearance or manifold topology. ' +
    'handled_cup builds one closed cup/handle mesh with flared shared-boundary roots. ' +
    'Defaults are radius 0.04, height 0.105, wallThickness 0.003, baseThickness 0.005; optional handleRadius, handleLower, handleUpper, rootRadius, rootLength and mesh segments obey coupled constraints. Inspect root highlights; mesh checks do not certify aesthetic quality. Curve sweeps a round section ' +
    'of radius (default 0.01) along path:[[x,y,z],…]; pathInterpolation is poly or bezier, pathClosed closes ' +
    'the loop, and capEnds seals open endpoints. Lathe uses profile:[[radius,height],…] ' +
    'around local Z, segments (default 96), capEnds (default true) and optional closedProfile for hollow ' +
    'sections. Use enough profile points to describe smooth shoulders and rounded lips; points form straight segments. ' +
    'Entity modifiers[] apply in order: {type:"solidify",thickness,offset?}, {type:"mirror",axis:"x"|"y"|"z",merge?}, ' +
    '{type:"array",count,offset:[x,y,z]}, {type:"boolean",operation:"union"|"difference"|"intersect",targetEntityId}, ' +
    '{type:"subdivision",levels:1|2|3,scheme?:"catmull-clark"|"simple",boundaryMode?:"all"|"preserve-corners"}, ' +
    'or {type:"bevel",width,segments?,angle?,miterInner?:"arc"|"sharp"}. Subdivision defaults to catmull-clark/all; simple refines without rounding. ' +
    'Static closed-surface placement: {type:"surface_scatter",targetEntityIds:[ids],count:1..512,anchorVertexIndices:[indices],seed?,embedDepthMm?,scaleRange?:[min,max],upwardBias?}. ' +
    'This must be last. Prototype and 1–8 targets must be static generated single meshes without rigs/physics/transform animation. Targets must be closed solids. ' +
    'Anchor indices select 1–8 actual prototype vertices AFTER preceding modifiers, not just generator control indices. Local +Z points out of the attachment. Every selected vertex of every instance must embed inside a target; insufficient placements fail atomically. ' +
    'Defaults seed=0, embedDepthMm=5 (0..100 exclusive zero), scaleRange=[1,1] (0.05..20 ordered), upwardBias=0 (0..1). Placement is deterministic and recomputed on rebuild, not live binding; it does not certify whole-mesh clearance or appearance. ' +
    'All modifiers are bounded to 500000 output polygons per entity, with subdivision refused before allocating an excessive result. ' +
    'Array offsets are object-local and are scaled/rotated with the object; a world displacement must use the full inverse transform, not just divide by scale. ' +
    'Place bevel after boolean to round its new edges; segments default 4, angle defaults 30 degrees, miterInner defaults arc for compatibility; sharp can avoid inner-corner artifacts around curved bores. ' +
    'Boolean operands must be separate single-mesh entities; visible:false hides an operand while preserving its geometry for the operation. ' +
    'Material parameters use Blender 5 socket ' +
    'names: baseColor [r,g,b,a], metallic, roughness, ior, alpha, emissionColor, emissionStrength, ' +
    'coatWeight, transmissionWeight. A camera aims itself at `targetEntityId` (or `targetPoint`) and needs ' +
    '`transform.location` for framing.',
}

/**
 * Register every M1 DeepBlend tool for the calling agent scope.
 *
 * Registration is fiber-scoped: Cordis disposes it when the preset's subtree
 * unmounts, so no manual teardown is needed — and adding one would risk
 * double-disposal on reload.
 *
 * @param {import('@deepseek-ai/cordis').Context} ctx
 */
export function apply(ctx) {
  ctx.tools.register(recipeList(ctx))
  ctx.tools.register(recipeParameters(ctx))
  ctx.tools.register(projectCreate(ctx))
  ctx.tools.register(projectGet(ctx))
  ctx.tools.register(sceneGet(ctx))
  ctx.tools.register(scenePatch(ctx))
  ctx.tools.register(placeOnSurface(ctx))
  ctx.tools.register(cameraFit(ctx))
  ctx.tools.register(previewRender(ctx))
  ctx.tools.register(sceneValidate(ctx))
  ctx.tools.register(revisionRestore(ctx))
  ctx.tools.register(assetIngest(ctx))
}

/** Fit complete evaluated meshes through the Host, keeping original photography. */
function cameraFit(ctx) {
  return defineTool({
    name: 'blender_camera_fit',
    description: 'Save a new static camera that frames all explicitly selected product meshes at one frame, with an editable Blender checkpoint and preview. ' +
      'Read blender_scene_get first for the current baseRevision, entity IDs and source camera; for a supported complete recipe use every scene.assemblyPlacement.memberEntityIds entry, including the cable. ' +
      'Pass an unused fittedCameraId. The source camera may be animated: its evaluated viewing direction and roll at frame are preserved in the static copy, together with its measured optics. ' +
      'Original cameras, camera order, animation tracks, shots, entities, materials and lights are retained. Depth of field focuses the new view at the selected product’s bounds center depth. ' +
      'The Host measures actual whole evaluated mesh sets and independently checks the compiled candidate’s frame margin and clipping before publication. ' +
      'Select 1–64 distinct generated entities or whole asset instances, within 128 mesh objects, two million evaluated vertices and two million polygons in total. Supports perspective cameras and matching viewport/render geometry; unsupported or hidden geometry is refused. ' +
      'margin is a fraction of each image edge (default 0.03). Evidence applies to this frame and the saved checkpoint’s preview render aspect; a different delivery aspect needs its own check. ' +
      'This proves framing and clipping of the selected vertices, not visibility through other objects, artistic quality, shader displacement, transparency or an animation range. ' +
      'Always saves one checkpoint; renderPreview defaults to true. Resolve returned relative artifact paths against projectDirectory. ' +
      'Reuse one idempotencyKey only for an identical request; a successful retry returns its earlier fitted view without creating another camera.',
    parameters: {
      projectId: { type: 'string', required: true, description: 'The existing project.' },
      baseRevision: { type: 'string', required: true, description: 'Current revision from blender_scene_get. A new stale request is refused.' },
      entityIds: { type: 'array', items: { type: 'string' }, required: true, description: '1–64 distinct complete mesh entity or asset-instance IDs. Include every part of the product; do not include an unrelated floor or support.' },
      cameraId: { type: 'string', required: true, description: 'Existing perspective camera whose evaluated viewing direction, roll and optics should be retained.' },
      fittedCameraId: { type: 'string', required: true, description: 'Unused ID for the new static fitted camera. Existing cameras are preserved.' },
      frame: { type: 'integer', required: true, description: 'Explicit integer frame from 0 to 1000000 to evaluate, fit, verify and preview.' },
      margin: { type: 'number', description: 'Fractional margin at each image edge, 0–0.25; default 0.03. The Host validates this range.' },
      framingMode: { type: 'string', enum: ['exterior', 'interior'], description: 'Framing mode: default "exterior" backs out outside the selected box; "interior" raycasts enclosing room walls during backoff, clamps camera distance inside walls, and widens focal length (down to 12mm) when needed to avoid wall clipping.' },
      renderPreview: { type: 'boolean', description: 'Attach the committed fitted view’s preview, default true. False still saves the checkpoint.' },
      idempotencyKey: { type: 'string', description: 'Unique logical fit request. Reuse only for an identical retry, including its original baseRevision.' },
    },
    output: TOOL_OUTPUT_WITH_IMAGE,
    async execute(args, exec) {
      const resolved = resolveStudio(ctx)
      if (resolved.unavailable !== undefined) return { ok: false, ...resolved.unavailable }
      try {
        if (resolved.studio.cameraFitSupported !== true || typeof resolved.studio.fitCamera !== 'function') {
          throw new BlenderError(BlenderErrorCode.RUNTIME_UNAVAILABLE,
            'This Host cannot save verified fitted views. Update the DeepBlend Host bundle and restart the profile before retrying.')
        }
        const { projectId, baseRevision, entityIds, cameraId, fittedCameraId, frame, margin, framingMode, renderPreview, idempotencyKey, ...extra } = args
        const { data, canonicalWarnings } = await canonicalCall(resolved.studio.fitCamera({
          ...extra, projectId, baseRevision, entityIds, cameraId, fittedCameraId, frame,
          ...(margin === undefined ? {} : { margin }),
          ...(framingMode === undefined ? {} : { framingMode }),
          ...(renderPreview === undefined ? {} : { renderPreview }),
          ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
          signal: exec?.signal,
        }), warning)
        const value = { ok: true,
          text: renderSuccess(`${data.idempotentReplay === true ? 'Reused' : 'Saved'} fitted view "${data.cameraFitReceipt?.fittedCameraId ?? args.fittedCameraId}" in revision ${data.revision}.`, data,
            { warnings: [...(data.warnings ?? []), ...canonicalWarnings] }), data }
        return args.renderPreview !== false
          ? await attachCommittedPreview(ctx, exec, resolved, value, { projectId: args.projectId, summary: data }) : value
      } catch (cause) {
        const failure = renderFailure(cause, 'CAMERA_FIT_FAILED')
        if (failure.data.errorCode === BlenderErrorCode.REVISION_CONFLICT) {
          failure.text += '\n\nRead blender_scene_get again, then retry blender_camera_fit with the new baseRevision and an unused fittedCameraId.'
        }
        return { ok: false, ...failure }
      }
    },
    presentCall: args => ({ card: 'generic', title: `Save complete view "${args?.fittedCameraId ?? ''}"`,
      kind: 'edit', projectId: args?.projectId }),
  })
}

/** A measured placement is committed by the Host, not guessed as a transform patch. */
function placeOnSurface(ctx) {
  return defineTool({
    name: 'blender_place_on_surface',
    description: 'Place a saved entity or a complete saved lamp above a chosen support using actual evaluated meshes, then save one editable Blender revision and preview. ' +
      'Default entity scope moves only the selected subject’s world Z and keeps its XY, rotation and scale; supports generated meshes and whole imported asset instances. ' +
      'For the complete pinned metal-lamp2.2 assembly, use scope="recipe-assembly" and the subjectEntityId returned in scene.assemblyPlacement. ' +
      'This moves every lamp member, including the cable: optional pose applies relative world translation in mm and upright yaw in degrees, then the complete native mesh union settles vertically onto the selected support. ' +
      'pose.pivotMm defaults to the saved base origin; translation is applied after rotation. All camera/light settings are retained; after a large move use blender_camera_fit to save a complete fitted view or explicitly edit photography. ' +
      'Read blender_scene_get first and pass its current baseRevision, both entity IDs and an explicit frame. ' +
      'clearanceMm is a vertical gap, not distance along a surface normal. Requires static geometry without related cross-entity geometry dependencies. ' +
      'The receipt describes this selected pair at that frame; it does not certify physical stability, collisions with other objects or the movement path. ' +
      'For file delivery, resolve returned checkpoint and preview paths against the returned absolute projectDirectory. ' +
      'Always saves a checkpoint; renderPreview defaults to true. Use one idempotencyKey for an intent and reuse it only for an identical retry.',
    parameters: {
      projectId: { type: 'string', required: true, description: 'The existing project.' },
      baseRevision: { type: 'string', required: true, description: 'Current revision returned by blender_scene_get. Stale revisions are refused.' },
      subjectEntityId: { type: 'string', required: true, description: 'Entity to move vertically; use the whole entity ID for an imported asset instance.' },
      scope: { type: 'string', enum: ['entity', 'recipe-assembly'], description: 'Default entity preserves existing single-entity semantics. recipe-assembly explicitly selects every member of the supported saved complete metal lamp2.2.' },
      pose: { type: 'object', additionalProperties: false, description: 'For recipe-assembly only. Apply a relative world pose first, then settle the complete lamp in world Z; no scale or tilt.',
        properties: {
          translationMm: { type: 'array', items: { type: 'number' }, description: 'Relative world [dx,dy,dz] in mm, exactly3 finite numbers within ±1000000. Default[0,0,0]. The provisional Z is adjusted by surface settling.' },
          yawDegrees: { type: 'number', description: 'Relative rotation about world Z in degrees, ±360; default0. Positive is counter-clockwise viewed from above.' },
          pivotMm: { type: 'array', items: { type: 'number' }, description: 'World [x,y,z] rotation pivot in mm, exactly3 finite numbers within ±1000000. Default is the current saved base origin. Rotate first, then translate.' },
        } },
      supportEntityId: { type: 'string', required: true, description: 'Different entity whose evaluated surface should support the subject.' },
      frame: { type: 'integer', required: true, description: 'Explicit frame to measure and verify, from 0 to 1000000. The Host enforces this range.' },
      clearanceMm: { type: 'number', description: 'Required gap in millimetres, 0–1000; defaults to 0. Vertical gap for support-z, or wall gap for flush-wall. The Host enforces this range.' },
      alignMode: { type: 'string', enum: ['support-z', 'flush-wall'], description: 'Placement alignment mode: default "support-z" settles vertically onto supportEntityId; "flush-wall" translates along wallAxis so the subject meets the wall face without clipping.' },
      wallAxis: { type: 'string', enum: ['+x', '-x', '+y', '-y'], description: 'Required when alignMode is "flush-wall": signed world X/Y axis direction toward the wall face.' },
      renderPreview: { type: 'boolean', description: 'Render and attach the saved revision’s preview (default true). False still saves the Blender checkpoint.' },
      cameraId: { type: 'string', description: 'Optional saved camera for the preview; omitted uses the project’s default camera.' },
      idempotencyKey: { type: 'string', description: 'Unique placement intent; reuse only when retrying this exact request.' },
    },
    output: TOOL_OUTPUT_WITH_IMAGE,
    async execute(args, exec) {
      const resolved = resolveStudio(ctx)
      if (resolved.unavailable !== undefined) return { ok: false, ...resolved.unavailable }
      try {
        if (resolved.studio.surfacePlacementSupported !== true || typeof resolved.studio.placeOnSurface !== 'function') {
          throw new BlenderError(BlenderErrorCode.RUNTIME_UNAVAILABLE,
            'This Host cannot perform measured surface placement. Update the DeepBlend Host bundle and restart the profile before retrying.')
        }
        if (args.scope === 'recipe-assembly' && resolved.studio.assemblyPlacementSupported !== true) {
          throw new BlenderError(BlenderErrorCode.RUNTIME_UNAVAILABLE,
            'This Host cannot place the complete lamp assembly. Update the DeepBlend Host bundle and restart the profile before retrying.')
        }
        const { data, canonicalWarnings } = await canonicalCall(resolved.studio.placeOnSurface({
          // Preserve unknown fields so the Host can reject them rather than silently changing the intent.
          ...args,
          projectId: args.projectId, baseRevision: args.baseRevision,
          ...(args.scope === undefined ? {} : { scope: args.scope }),
          ...(args.pose === undefined ? {} : { pose: args.pose }),
          subjectEntityId: args.subjectEntityId, supportEntityId: args.supportEntityId, frame: args.frame,
          clearanceMm: args.clearanceMm ?? 0,
          ...(args.alignMode === undefined ? {} : { alignMode: args.alignMode }),
          ...(args.wallAxis === undefined ? {} : { wallAxis: args.wallAxis }),
          renderPreview: args.renderPreview ?? true,
          cameraId: args.cameraId, idempotencyKey: args.idempotencyKey, signal: exec?.signal,
        }), warning)
        const value = { ok: true,
          text: renderSuccess(`${data.idempotentReplay === true ? 'Reused' : 'Saved'} surface placement in revision ${data.revision}.`, data,
            { warnings: [...(data.warnings ?? []), ...canonicalWarnings] }), data }
        return args.renderPreview !== false
          ? await attachCommittedPreview(ctx, exec, resolved, value, { projectId: args.projectId, summary: data }) : value
      } catch (cause) {
        const failure = renderFailure(cause, 'SURFACE_PLACEMENT_FAILED')
        if (failure.data.errorCode === BlenderErrorCode.REVISION_CONFLICT) {
          failure.text = ['DeepBlend placement refused.', `errorCode: ${failure.data.errorCode}`,
            `message:   ${failure.data.message}`,
            ...(failure.data.detail == null ? [] : [`detail:    ${JSON.stringify(failure.data.detail)}`]),
            '', 'Read blender_scene_get again, then retry blender_place_on_surface with the new baseRevision.'].join('\n')
        }
        return { ok: false, ...failure }
      }
    },
    presentCall: args => ({ card: 'generic', title: args?.scope === 'recipe-assembly'
      ? `Place the complete lamp on "${args?.supportEntityId ?? ''}"`
      : `Place "${args?.subjectEntityId ?? ''}" on "${args?.supportEntityId ?? ''}"`,
      kind: 'move', projectId: args?.projectId }),
  })
}

/** Read verified local package metadata through the Host; never load a package in the tool plane. */
function recipeParameters(ctx) {
  return defineTool({
    name: 'blender_recipe_parameters',
    description: 'Read or update the saved geometry controls of an existing assembled recipe project. ' +
      'Read first to obtain current revision, parameter IDs, actual saved values and allowed ranges. ' +
      'Saving needs that exact baseRevision and numeric parameters. It updates the same project, preserves independent ' +
      'materials, bevels, photography and history, and refuses manually conflicting controlled geometry. ' +
      'Use read-only tools to verify saved values. Use save only for a dimension change requested by the user. ' +
      'A scene without declared assembly controls returns available:false; do not invent parameters or replace the project. ' +
      'Saving compiles a checkpoint and preview by default and can attach that existing preview for inspection. ' +
      'If the user wants a specific view, choose previewCameraId from the saved previewCameraIds returned by read. Explicit false flags can request a data-only revision. ' +
      'Use a unique idempotencyKey per user save and reuse it only when retrying the same intent.',
    parameters: {
      action: { type: 'string', enum: ['read', 'save'], description: 'read (default) is read-only; save creates one atomic revision.' },
      projectId: { type: 'string', required: true, description: 'The existing project to inspect or resize.' },
      revision: { type: 'string', description: 'Optional selected revision for read; defaults to the current version.' },
      baseRevision: { type: 'string', description: 'Required for save. Use the revision returned by read.' },
      parameters: { type: 'object', additionalProperties: true, description: 'For save, use only numeric parameter IDs/ranges returned by read. The Host validates every value before writing.' },
      idempotencyKey: { type: 'string', description: 'A unique save intent; reuse for its retry, not for a new edit after restoring history.' },
      saveCheckpoint: { type: 'boolean', description: 'Save a Blender checkpoint (default true).' },
      renderPreview: { type: 'boolean', description: 'Render an actual new preview (default true).' },
      previewCameraId: { type: 'string', description: 'Camera for the saved preview. Select an ID from the saved controls. Requires preview rendering and applies to save only.' },
    },
    output: TOOL_OUTPUT_WITH_IMAGE,
    async execute(args, exec) {
      const resolved = resolveStudio(ctx)
      if (resolved.unavailable !== undefined) return { ok: false, ...resolved.unavailable }
      try {
        if (resolved.studio.recipeParameterEditingSupported !== true) throw new BlenderError('RECIPE_PARAMETER_UNAVAILABLE', 'Update the Host to edit saved assembly dimensions')
        const action = args.action ?? 'read'
        if (!['read', 'save'].includes(action)) throw new BlenderError('RECIPE_PARAMETER_INVALID', 'Choose read or save')
        if (args.previewCameraId !== undefined) {
          if (action !== 'save') throw new BlenderError('RECIPE_PARAMETER_INVALID', 'A preview camera applies only when saving.')
          if (resolved.studio.previewCameraSelectionSupported !== true) {
            throw new BlenderError('UI_HOST_API_STALE', 'Update the Host to select a camera when saving a preview.')
          }
        }
        const result = action === 'read'
          ? resolved.studio.getRecipeParameters(args.projectId, { revision: args.revision })
          : resolved.studio.updateRecipeParameters({ projectId: args.projectId, baseRevision: args.baseRevision,
            parameters: args.parameters, idempotencyKey: args.idempotencyKey,
            saveCheckpoint: args.saveCheckpoint !== false, renderPreview: args.renderPreview !== false,
            ...definedFields({ previewCameraId: args.previewCameraId }), signal: exec?.signal })
        const { data, canonicalWarnings } = await canonicalCall(result, warning)
        const value = { ok: true, text: renderSuccess(action === 'read' ? 'Saved assembly controls.' : 'Assembly dimensions saved.', data, { warnings: canonicalWarnings }), data }
        return action === 'save' && args.renderPreview !== false
          ? await attachCommittedPreview(ctx, exec, resolved, value, { projectId: args.projectId, summary: data,
            cameraId: args.previewCameraId }) : value
      } catch (cause) { return { ok: false, ...renderFailure(cause, 'RECIPE_PARAMETER_FAILED') } }
    },
    presentCall: args => ({ card: 'generic', title: args?.action === 'save' ? 'Save assembly dimensions' : 'Read assembly dimensions',
      kind: args?.action === 'save' ? 'edit' : 'read', projectId: args?.projectId }),
  })
}

function recipeList(ctx) {
  return defineTool({
    name: 'blender_recipe_list',
    description:
      'List locally available, validated product recipes without launching Blender or creating a project. ' +
      'Returns recipes with id, version, digest, title, author, declared license, source, preview URL and ' +
      'parameter IDs, types, defaults and allowed ranges, previewCameraIds and errors for packages that could not be accepted. ' +
      'Internal geometry binding maps stay in the Host and saved recipe source. Content hashes ' +
      'check loaded bytes; they do not certify authorship or artistic quality. Use the returned id, version ' +
      'and digest together in blender_project_create.recipe. Only pass parameter IDs and ranges declared ' +
      'by that recipe. This tool never downloads or installs anything.',
    parameters: {},
    output: TOOL_OUTPUT,
    async execute() {
      const resolved = resolveStudio(ctx)
      if (resolved.unavailable !== undefined) return { ok: false, ...resolved.unavailable }
      try {
        const { data, canonicalWarnings } = await canonicalCall(resolved.studio.listRecipes(), warning)
        const catalog = { ...data, recipes: data.recipes.map(recipe => ({ ...recipe,
          parameters: recipe.parameters.map(({ bindings, ...parameter }) => parameter),
        })) }
        return { ok: true, text: renderSuccess('Available product recipes.', catalog, { warnings: canonicalWarnings }), data: catalog }
      } catch (cause) {
        return { ok: false, ...renderFailure(cause, 'RECIPE_LIST_FAILED') }
      }
    },
    presentCall: () => ({ card: 'generic', title: 'List product recipes', kind: 'read' }),
  })
}

// ---------------------------------------------------------------------------
// project_create
// ---------------------------------------------------------------------------

function projectCreate(ctx) {
  return defineTool({
    name: 'blender_project_create',
    description:
      'Create a DeepBlend 3D project and commit its first revision. Returns the projectId and the initial ' +
      'revision id — keep BOTH, because every later write must name the project and the revision it read. ' +
      'Give it the operator\'s brief as `goal`: it is stored with the project and never parsed, so write it ' +
      'in full. For an existing product design, call blender_recipe_list and pass its id/version/digest ' +
      'as recipe, with only its declared parameter overrides. recipe and sceneSpec are mutually exclusive. ' +
      'When the brief asks for an editable Blender file and a preview, set saveCheckpoint:true and ' +
      'renderPreview:true together to save both in this creation. For a requested view, choose previewCameraId from the recipe previewCameraIds or the supplied SceneSpec. ' +
      'The saved preview can be attached in this result. Inspect the returned receipts before ' +
      'reading a full scene or starting another render. ' +
      'Omit both to start from a minimal renderable scaffold and build up with ' +
      'blender_scene_patch; pass one only when you already know the whole scene. ' +
      'Set saveCheckpoint:false to skip the Blender compile and store the SceneSpec alone. The revision then ' +
      'has no .blend of its own, and the first render of it compiles one from the spec — which costs a few ' +
      'extra seconds on that render instead of on the commit, and is exactly why the SceneSpec, not the ' +
      '.blend, is the source of truth.',
    parameters: {
      title: {
        type: 'string',
        required: true,
        description:
          'Human-readable project title. Also the source of the project id (slugified), so keep it short ' +
          'and distinctive — "watch commercial" becomes projectId "watch-commercial".',
      },
      goal: {
        type: 'string',
        description:
          'The operator\'s natural-language brief, stored verbatim for audit. It never affects compilation.',
      },
      sceneSpec: SCENE_SPEC_PARAMETER,
      recipe: {
        type: 'object', additionalProperties: false,
        description: 'An exact local recipe selection returned by blender_recipe_list. The Host rechecks package bytes before creating the project; do not combine with sceneSpec.',
        properties: {
          id: { type: 'string', required: true, description: 'Recipe id from the catalog.' },
          version: { type: 'string', required: true, description: 'Recipe version from the catalog.' },
          digest: { type: 'string', required: true, description: 'Exact current catalog digest; refresh the catalog if the package changed.' },
          parameters: { type: 'object', additionalProperties: true, description: 'Optional parameter-ID/value overrides from this recipe. Unknown keys or invalid ranges are refused by the Host; omitted values use defaults. Color values are three scene-linear RGB numbers.' },
        },
      },
      projectId: {
        type: 'string',
        description:
          'Optional explicit project id (lowercase letters, digits, dashes). Omit to derive it from the title; ' +
          'a collision gets a numeric suffix rather than an error.',
      },
      saveCheckpoint: {
        type: 'boolean',
        description:
          'Compile the scene in Blender and store `<revision>/scene.blend` as a checkpoint. Default true. ' +
          'If false, the first preview compiles this revision lazily before rendering.',
      },
      renderPreview: {
        type: 'boolean',
        description:
          'Also render the preview profile now, so the first revision already has a viewable image. Default false.',
      },
      previewCameraId: { type: 'string', description: 'Camera for the first saved preview. Omit to use the default camera. Requires renderPreview:true.' },
      creationKey: {
        type: 'string',
        description: 'Optional stable key for this creation intent (1–128 characters, no control characters). Reuse it with the same inputs when retrying an uncertain result. A completed request opens the same project without another compile or render; a new project needs a new key. Recovery returns its current saved revision.',
      },
    },
    output: TOOL_OUTPUT_WITH_IMAGE,
    async execute(args, exec) {
      const resolved = resolveStudio(ctx)
      if (resolved.unavailable !== undefined) return { ok: false, ...resolved.unavailable }
      try {
        if (args.recipe !== undefined && args.sceneSpec !== undefined) throw new BlenderError('RECIPE_REQUEST_INVALID', 'Pass either recipe or sceneSpec, not both')
        if (args.creationKey !== undefined && resolved.studio.creationRequestProtocol !== CREATION_REQUEST_VERSION) {
          throw new BlenderError('UI_HOST_API_STALE', 'The running Host cannot recover keyed creation requests. Update DeepBlend and restart the profile before retrying.')
        }
        if (args.previewCameraId !== undefined && resolved.studio.previewCameraSelectionSupported !== true) {
          throw new BlenderError('UI_HOST_API_STALE', 'Update the Host to select a camera when saving a preview.')
        }
        const { data, canonicalWarnings } = await canonicalCall(resolved.studio.createProject({
          ...definedFields({
            title: args.title,
            goal: args.goal,
            sceneSpec: args.sceneSpec,
            recipe: args.recipe,
            projectId: args.projectId,
            creationKey: args.creationKey,
            saveCheckpoint: args.saveCheckpoint,
            previewCameraId: args.previewCameraId,
          }),
          renderPreview: args.renderPreview === true,
          signal: exec.signal,
        }), warning)
        const notes = [
          `Project:  ${data.projectId}  "${data.title}"`,
          `Revision: ${describeRevision(data.revision)}`,
          `Digest:   ${data.revision.digest}`,
        ]
        if (data.creationReplayed) notes.push('Recovered the existing creation; no new project, compile or render was started. This is the current saved revision.')
        if (data.revision.checkpoint === null) {
          notes.push('No checkpoint was saved. The first preview will compile this revision lazily.')
        }
        if (Array.isArray(data.warnings) && data.warnings.length > 0) {
          notes.push('')
          notes.push('Compiler notes (these describe decisions made on your behalf):')
          for (const entry of data.warnings) notes.push(`  - ${entry.message}`)
        }
        const value = {
          ok: true,
          text: renderSuccess(`Created project "${data.projectId}" at revision ${data.revision.revision}.`, data, {
            notes,
            warnings: canonicalWarnings,
          }),
          data,
        }
        return args.renderPreview === true
          ? await attachCommittedPreview(ctx, exec, resolved, value, { projectId: data.projectId, summary: data.revision,
            cameraId: args.previewCameraId }) : value
      } catch (cause) {
        const failure = renderFailure(cause, 'PROJECT_CREATE_FAILED')
        return { ok: false, ...failure }
      }
    },
    presentCall: args => ({
      card: 'generic',
      title: `Create project "${args?.title ?? 'project'}"`,
      kind: 'edit',
    }),
  })
}

// ---------------------------------------------------------------------------
// project_get
// ---------------------------------------------------------------------------

function projectGet(ctx) {
  return defineTool({
    name: 'blender_project_get',
    description:
      'Read a project: its current revision, the scene digest, and the full revision history with each ' +
      'revision\'s summary, digest, checkpoint and previews. Use this to see how a scene evolved, and to ' +
      'find a revision id you want to restore. It returns digests and summaries, not full SceneSpecs — ' +
      'call blender_scene_get with full:true when you need the document itself.',
    parameters: {
      projectId: { type: 'string', required: true, description: 'The project id returned by blender_project_create.' },
      revision: {
        type: 'string',
        description: 'Read a specific revision (e.g. "r0003") instead of the current one. Read-only; ' +
          'the project\'s current revision does not change.',
      },
    },
    output: TOOL_OUTPUT,
    async execute(args, exec) {
      const resolved = resolveStudio(ctx)
      if (resolved.unavailable !== undefined) return { ok: false, ...resolved.unavailable }
      try {
        const { data, canonicalWarnings } = await canonicalCall(
          resolved.studio.getProject(args.projectId, definedFields({ revision: args.revision })), warning,
        )
        const scene = data.scene ?? {}
        const notes = [
          `Project:  ${data.projectId}  "${data.title}"`,
          `Current:  ${data.currentRevision}  (${data.revisionCount} revision${data.revisionCount === 1 ? '' : 's'})`,
          `Scene:    ${JSON.stringify(scene.counts ?? {})}`,
          `Frame range: ${scene.project?.frameStart}..${scene.project?.frameEnd} at ${scene.project?.fps} fps`,
          '',
          'Revisions:',
        ]
        for (const entry of data.revisions ?? []) {
          const marker = entry.isCurrent ? ' <- current' : ''
          notes.push(
            `  ${entry.revision}  ${entry.kind ?? '?'}${entry.checkpoint === null ? ' (no checkpoint)' : ''}` +
              `${(entry.previews ?? []).length > 0 ? ` (${entry.previews.length} preview)` : ''}${marker}`,
          )
          if (entry.summary) notes.push(`        ${entry.summary}`)
        }
        if (args.revision !== undefined && args.revision !== data.currentRevision) {
          notes.push('')
          notes.push(`Read revision ${args.revision}; the project still points at ${data.currentRevision}.`)
        }
        return {
          ok: true,
          text: renderSuccess(`Project "${data.projectId}" at ${data.currentRevision}.`, data, { notes, warnings: canonicalWarnings }),
          data,
        }
      } catch (cause) {
        const failure = renderFailure(cause, 'PROJECT_READ_FAILED')
        return { ok: false, ...failure }
      }
    },
    presentCall: args => ({ card: 'generic', title: `Read project "${args?.projectId ?? ''}"`, kind: 'read' }),
  })
}

// ---------------------------------------------------------------------------
// scene_get
// ---------------------------------------------------------------------------

function sceneGet(ctx) {
  return defineTool({
    name: 'blender_scene_get',
    description:
      'Read a project\'s scene. By default this returns a compact SceneDigest — the revision and digest, ' +
      'frame range and fps, entity/material/light/camera counts, every entity with its shape, material ' +
      'location and visibility, camera parameters, animation tracks and the render profiles. That is ' +
      'usually everything you need to decide what to change. Pass full:true to also get the complete ' +
      'SceneSpec document, which you should do only when you actually need exact field values. ' +
      'For exact control vertices or other entity fields in a large scene, use sourceEntityId instead: bounded compact JSON chunks avoid output spill. ' +
      'Continue with the returned revision and nextOffset, check entityJsonSha256 stays identical, concatenate sourceText in order, then parse JSON. The preset does not provide a generic read tool. ' +
      'To measure saved native parts, pass geometryEntityIds (1–8 IDs from this scene) and an explicit geometryFrame. ' +
      'This returns source-verified world-axis spans in millimeters and transforms without rendering or creating a revision. ' +
      'Spans include rotation, handles and protrusions; they are not body diameter, wall thickness, clearance or quality approval. ' +
      'Do not subtract shell/liner spans or radii to claim a gap, or use unchanged height/scale to certify wall thickness. ' +
      'Optional geometrySurfaceSamples measures 1–8 explicit local surface chords and pair separations on the same saved source. ' +
      'The chord runs from source entry to exit; separation runs from source EXIT to target entry and excludes that chord. ' +
      'Use geometryObjectAxes:true for measured scaled object-axis extents. Do not invert a world AABB into local dimensions. Use geometryOnly:true for a compact verified measurement receipt without the scene catalogue. ' +
      'Add geometryAssemblyPairs to measure explicit ordered object-origin offsets in world XYZ, not surface clearances. When comparing revisions, geometryCompareRevision computes current-minus-reference native spans and origin moves; if surface samples are supplied, their existing local comparison is used. ' +
      'Choose outside world seeds and directions from the actual scene/bounds; missed or unsupported samples remain unavailable. ' +
      'Local samples do not prove full-surface minimum wall thickness, whole-assembly clearance, no collision or quality approval. ' +
      'ALWAYS use the revision this returns as `baseRevision` for your next blender_scene_patch.',
    parameters: {
      projectId: { type: 'string', required: true, description: 'The project id.' },
      revision: { type: 'string', description: 'Read a specific revision instead of the current one.' },
      sourceEntityId: { type: 'string', description: 'Read exact saved JSON for one entity (1–64 character ID), without the scene catalogue. This is an entity ID, not an animation-track, camera or asset-descriptor ID; use the scene catalogue/full:true to read those instead, without sourceEntityId. Cannot combine with full:true or geometry options.' },
      sourceOffset: { type: 'integer', description: 'UTF-16 character offset in compact entity JSON, default 0. Requires sourceEntityId; offsets above zero require the revision returned by the first chunk.' },
      sourceLimit: { type: 'integer', description: 'Maximum source characters in this chunk, 1–2048 (default 2048). Escaped text may return fewer. Requires sourceEntityId.' },
      geometryEntityIds: { type: 'array', items: { type: 'string' },
        description: 'Optional: measure 1–8 distinct saved native entity IDs. Requires geometryFrame. Hidden viewport objects and non-mesh roots are explicitly unavailable.' },
      geometryFrame: { type: 'integer',
        description: 'Explicit integer frame from 0 to 1000000 for native geometry measurement. Use the frame of the preview being checked. Requires geometryEntityIds.' },
      geometryCameraId: { type: 'string', description: 'Optional saved perspective camera ID: project selected actual vertices into its frame using native camera shift and render aspect. Returns normalized image bounds, containedInFrame (default 3% margin), depth/clip evidence, and cameraSpatialSummary (screen centers, inFrontOfCamera, heightAboveLowestMm, and front-to-back order across all selected entities) at geometryFrame only. Combine with geometryAssetInstanceIds for entire imported subjects. Does not certify occlusion, collision or an animation path; inspect pixels and every shot. Cannot combine with geometryObjectAxes or geometrySurfaceSamples. No camera is changed.' },
      geometryCameraMargin: { type: 'number', description: 'Optional normalized border margin 0..0.25 (default 0.03); requires geometryCameraId.' },
      geometryAssetInstanceIds: { type: 'array', items: { type: 'string' }, description: 'Optional distinct imported asset-instance IDs, also in geometryEntityIds. Measures the WHOLE evaluated mesh hierarchy as ASSET_MESH_SET, not the empty container origin. Requires geometryFrame. Up to 128 meshes and 2M vertices/polygons per instance; hidden/unsupported/empty hierarchies are unavailable as a whole. Cannot combine with geometryObjectAxes or geometrySurfaceSamples. Use world min Z/max Z to check a horizontal pedestal, then inspect pixels; bounds do not certify contact or clearance. Does not modify assets or transforms.' },
      geometryObjectAxes: { type: 'boolean', description: 'Optional true: also measure actual evaluated vertices in physical orthogonal axes of each selected object, including native scale. Requires geometryEntityIds and geometryFrame; do not combine with geometryAssetInstanceIds or geometryCameraId. Returns objectAxisBoundsMeters/objectAxisExtentMm/objectAxisWorldMatrix and an explicit basis, separate from world-axis spans. Sheared/degenerate bases are unavailable. Never invert a world AABB to recover local extents.' },
      geometryOnly: { type: 'boolean', description: 'Return only source identity and verified geometry evidence, without the scene catalogue. Requires geometryEntityIds and geometryFrame; cannot be combined with full:true. Ordinary reads keep their existing shape.' },
      geometryCompareRevision: { type: 'string', description: 'Optional explicit reference revision (e.g. r0004). Requires geometryEntityIds and geometryFrame. Re-measures identical selected parts/frame and computes current-minus-reference native world-axis spans and origin moves. If geometrySurfaceSamples is supplied, compares those same local samples instead. Requested geometryAssemblyPairs also return origin-offset changes. Unavailable evidence stays unavailable; no clearance, global minima or change cause is established.' },
      geometryAssemblyPairs: { type: 'array', description: 'Optional 1–8 ordered native object-origin pairs. Requires geometryEntityIds containing both ends and geometryFrame. Offsets use world XYZ in millimeters; they are not surface protrusion, contact, clearance or whole-assembly certification.',
        items: { type: 'object', additionalProperties: false, properties: {
          pairId: { type: 'string', required: true, description: 'Distinct letters/numbers/underscore/hyphen identifier (1–64 characters).' },
          entityId: { type: 'string', required: true, description: 'Selected native mesh whose object origin is measured.' },
          anchorEntityId: { type: 'string', required: true, description: 'Different selected mesh origin used as anchor; offset is entity minus anchor in world XYZ.' },
        } } },
      geometrySurfaceSamples: { type: 'array', description: 'Optional 1–8 local surface samples. Requires geometryEntityIds including every source/target and geometryFrame. Numeric results are local evidence only.',
        items: { type: 'object', additionalProperties: false, properties: {
          sampleId: { type: 'string', required: true, description: 'Distinct short letters/numbers/underscore/hyphen identifier (1–64 characters).' },
          entityId: { type: 'string', required: true, description: 'Source mesh ID in geometryEntityIds.' },
          targetEntityId: { type: 'string', description: 'Optional distinct selected mesh for separation after the source exit.' },
          originMeters: { type: 'array', items: { type: 'number' }, required: true, description: 'Three finite world metre coordinates outside the source. Do not use declared wall or gap values as measurements.' },
          direction: { type: 'array', items: { type: 'number' }, required: true, description: 'Three finite non-zero direction components toward the source; normalized by the runtime.' },
          searchDistanceMm: { type: 'number', required: true, description: 'Explicit seed search limit from 0.01 to 500 mm. Normal chord and target searches are separately limited to 100 mm.' },
        } } },
      full: {
        type: 'boolean',
        description: 'Also return the complete SceneSpec and its compiled form. Costs a lot of context — ' +
          'use it when you need exact values, not to browse.',
      },
    },
    output: TOOL_OUTPUT,
    async execute(args, exec) {
      const resolved = resolveStudio(ctx)
      if (resolved.unavailable !== undefined) return { ok: false, ...resolved.unavailable }
      try {
        if (args.sourceEntityId !== undefined || args.sourceOffset !== undefined || args.sourceLimit !== undefined) {
          const receipt = await readEntitySource(resolved.studio, args)
          return { ok: true, text: renderSuccess('Saved entity source chunk. Continue at nextOffset using this revision; verify entityJsonSha256 before concatenating.', receipt, { compact: true }), data: receipt }
        }
        if ((args.geometryCameraId !== undefined || args.geometryCameraMargin !== undefined) && args.geometryEntityIds === undefined) throw new BlenderError(BlenderErrorCode.SCRIPT_ERROR, 'Camera framing requires geometryEntityIds and geometryFrame.')
        if (args.geometryAssetInstanceIds !== undefined && args.geometryEntityIds === undefined) throw new BlenderError(BlenderErrorCode.SCRIPT_ERROR, 'Asset bounds require geometryEntityIds and geometryFrame.')
        if (args.geometryObjectAxes !== undefined && typeof args.geometryObjectAxes !== 'boolean') throw new BlenderError(BlenderErrorCode.SCRIPT_ERROR, 'geometryObjectAxes must be boolean.')
        if (args.geometryObjectAxes === true && args.geometryEntityIds === undefined) throw new BlenderError(BlenderErrorCode.SCRIPT_ERROR, 'Object-local bounds require geometryEntityIds and geometryFrame.')
        if (args.geometryOnly !== undefined && typeof args.geometryOnly !== 'boolean') {
          throw new BlenderError(BlenderErrorCode.SCRIPT_ERROR, 'geometryOnly must be boolean.')
        }
        if (args.geometryOnly === true && (args.geometryEntityIds === undefined || args.full === true)) {
          throw new BlenderError(BlenderErrorCode.SCRIPT_ERROR, 'geometryOnly requires a native measurement selection and cannot be combined with full:true.')
        }
        if ((args.geometryEntityIds === undefined) !== (args.geometryFrame === undefined)) {
          throw new BlenderError(BlenderErrorCode.SCRIPT_ERROR, 'Native measurements require both geometryEntityIds and geometryFrame.')
        }
        if (args.geometrySurfaceSamples !== undefined && args.geometryEntityIds === undefined) {
          throw new BlenderError(BlenderErrorCode.SCRIPT_ERROR, 'Surface samples require geometryEntityIds and geometryFrame.')
        }
        if (args.geometryCompareRevision !== undefined && (typeof args.geometryCompareRevision !== 'string' ||
            !/^r\d{4,}$/.test(args.geometryCompareRevision) || args.geometryEntityIds === undefined)) {
          throw new BlenderError(BlenderErrorCode.SCRIPT_ERROR, 'geometryCompareRevision requires an explicit saved revision, geometryEntityIds and geometryFrame.')
        }
        if (args.geometryAssemblyPairs !== undefined) validateAssemblyPairs(args.geometryAssemblyPairs, args.geometryEntityIds)
        if (args.geometryEntityIds !== undefined) validateGeometrySelection({ entityIds: args.geometryEntityIds,
          frame: args.geometryFrame, checkpointSha256: '0'.repeat(64), ...(args.geometryAssetInstanceIds === undefined ? {} : { assetInstanceIds: args.geometryAssetInstanceIds }), ...(args.geometryCameraId === undefined ? {} : { cameraId: args.geometryCameraId }), ...(args.geometryCameraMargin === undefined ? {} : { cameraMargin: args.geometryCameraMargin }), ...(args.geometryObjectAxes === true ? { objectAxes: true } : {}), ...(args.geometrySurfaceSamples === undefined ? {} : { surfaceSamples: args.geometrySurfaceSamples }) })
        const { data, canonicalWarnings } = await canonicalCall(resolved.studio.getScene(args.projectId, {
          ...definedFields({ revision: args.revision }),
          full: args.full === true,
          ...(args.geometryEntityIds === undefined ? {} : { geometry: { entityIds: args.geometryEntityIds, frame: args.geometryFrame,
            ...(args.geometryAssetInstanceIds === undefined ? {} : { assetInstanceIds: args.geometryAssetInstanceIds }), ...(args.geometryCameraId === undefined ? {} : { cameraId: args.geometryCameraId }), ...(args.geometryCameraMargin === undefined ? {} : { cameraMargin: args.geometryCameraMargin }),
            ...(args.geometryObjectAxes === true ? { objectAxes: true } : {}), ...(args.geometrySurfaceSamples === undefined ? {} : { surfaceSamples: args.geometrySurfaceSamples }) }, signal: exec?.signal }),
        }), warning)
        const hasSamples = args.geometrySurfaceSamples !== undefined, hasObjectAxes = args.geometryObjectAxes === true, hasV4Evidence = args.geometryAssetInstanceIds !== undefined || args.geometryCameraId !== undefined
        const verifyScene = (data, expectedRevision) => {
          if (expectedRevision !== undefined && data.revision !== expectedRevision) {
            throw new BlenderError(BlenderErrorCode.RUNTIME_UNAVAILABLE, 'The Host returned a different saved revision than requested.')
          }
          if (args.geometryEntityIds !== undefined && (!data.geometryInspection || data.geometryInspection.schemaVersion !== (hasV4Evidence ? 'deepblend.scene-geometry/v4' : hasObjectAxes ? 'deepblend.scene-geometry/v3' : hasSamples ? 'deepblend.scene-geometry/v2' : 'deepblend.scene-geometry/v1') ||
              data.geometryInspection.projectId !== args.projectId || data.geometryInspection.sourceRevision !== data.revision ||
              data.geometryInspection.sourceDigest !== data.digest || data.geometryInspection.sourceUnchanged !== true || data.geometryInspection.frame !== args.geometryFrame ||
              !Array.isArray(data.geometryInspection.limitations) ||
              JSON.stringify(data.geometryInspection.objects?.map(o => o.entityId)) !== JSON.stringify(args.geometryEntityIds))) {
            throw new BlenderError(BlenderErrorCode.RUNTIME_UNAVAILABLE, 'The Host did not return measurements for the requested source and frame. Upgrade DeepBlend before measuring; ordinary scene reads remain available.')
          }
          if (data.geometryInspection) verifyGeometryReport({ frame: data.geometryInspection.frame, blenderVersion: data.geometryInspection.blenderVersion, objects: data.geometryInspection.objects,
            schemaVersion: hasV4Evidence ? 'deepblend.geometry-inspection/v4' : hasObjectAxes ? 'deepblend.geometry-inspection/v3' : hasSamples ? 'deepblend.geometry-inspection/v2' : 'deepblend.geometry-inspection/v1',
            ...(args.geometryCameraId === undefined ? {} : { camera: data.geometryInspection.camera }),
            ...(hasObjectAxes ? { objectAxisBasis: data.geometryInspection.objectAxisBasis } : {}),
            ...(hasSamples ? { surfaceSamples: data.geometryInspection.surfaceSamples } : {}), checkpointSha256: data.geometryInspection.sourceCheckpointSha256,
            checkpointUnchanged: data.geometryInspection.sourceUnchanged }, { entityIds: args.geometryEntityIds, frame: args.geometryFrame,
            checkpointSha256: data.geometryInspection.sourceCheckpointSha256, ...(args.geometryAssetInstanceIds === undefined ? {} : { assetInstanceIds: args.geometryAssetInstanceIds }), ...(args.geometryCameraId === undefined ? {} : { cameraId: args.geometryCameraId }), ...(args.geometryCameraMargin === undefined ? {} : { cameraMargin: args.geometryCameraMargin }), ...(hasObjectAxes ? { objectAxes: true } : {}), ...(hasSamples ? { surfaceSamples: args.geometrySurfaceSamples } : {}) })
        }
        verifyScene(data, args.revision)
        if (args.geometryAssemblyPairs !== undefined) data.geometryAssemblyOrigins = readAssemblyOrigins(data.geometryInspection, args.geometryAssemblyPairs)
        if (args.geometryCompareRevision !== undefined) {
          const reference = await canonicalCall(resolved.studio.getScene(args.projectId, { revision: args.geometryCompareRevision,
            full: false, geometry: { entityIds: args.geometryEntityIds, frame: args.geometryFrame,
            ...(args.geometryAssetInstanceIds === undefined ? {} : { assetInstanceIds: args.geometryAssetInstanceIds }), ...(args.geometryCameraId === undefined ? {} : { cameraId: args.geometryCameraId }), ...(args.geometryCameraMargin === undefined ? {} : { cameraMargin: args.geometryCameraMargin }), ...(hasObjectAxes ? { objectAxes: true } : {}), ...(hasSamples ? { surfaceSamples: args.geometrySurfaceSamples } : {}) }, signal: exec?.signal }), warning)
          verifyScene(reference.data, args.geometryCompareRevision)
          canonicalWarnings.push(...reference.canonicalWarnings)
          data.geometryComparison = hasSamples ? compareSurfaceReports(reference.data.geometryInspection, data.geometryInspection) : compareGeometryReports(reference.data.geometryInspection, data.geometryInspection)
          if (args.geometryAssemblyPairs !== undefined) data.geometryComparison.assemblyOriginComparison = compareAssemblyOrigins(
            readAssemblyOrigins(reference.data.geometryInspection, args.geometryAssemblyPairs), data.geometryAssemblyOrigins)
        }
        if (args.geometryOnly === true) {
          const receipt = { projectId: args.projectId, revision: data.revision, digest: data.digest,
            isCurrent: data.isCurrent, geometryInspection: data.geometryInspection,
            ...(data.geometryAssemblyOrigins ? { geometryAssemblyOrigins: data.geometryAssemblyOrigins } : {}),
            ...(data.geometryComparison ? { geometryComparison: data.geometryComparison } : {}) }
          return { ok: true, text: renderSuccess(`Saved native measurement receipt for "${args.projectId}" at ${data.revision}.`, receipt,
            { warnings: canonicalWarnings, compact: true }), data: receipt }
        }
        const counts = data.counts ?? {}
        const notes = [
          `Revision ${data.revision}${data.isCurrent ? ' (current)' : ' (NOT current — patches against it will be refused)'}`,
          `Digest:  ${data.digest}`,
          `Title:   ${data.project?.title}`,
          `Frame range: ${data.project?.frameStart}..${data.project?.frameEnd} at ${data.project?.fps} fps, ${data.project?.aspectRatio}`,
          `Counts:  ${JSON.stringify(counts)}`,
          '',
          'Entities:',
        ]
        if (data.geometryInspection) notes.splice(notes.length - 2, 0,
          `Measured saved native geometry at frame ${data.geometryInspection.frame}; source SHA256 ${data.geometryInspection.sourceCheckpointSha256}.`,
          ...(data.geometryInspection.cameraSpatialSummary ? [`Camera spatial summary (${data.geometryInspection.cameraSpatialSummary.cameraId}): front-to-back ${JSON.stringify(data.geometryInspection.cameraSpatialSummary.frontToBackEntityIds)}.`] : []),
          ...data.geometryInspection.limitations)
        for (const entity of data.entities ?? []) {
          notes.push(
            `  ${entity.id.padEnd(22)} ${String(entity.type).padEnd(15)} ${String(entity.shape ?? '-').padEnd(12)}` +
              ` material=${entity.materialId ?? '<default>'} at [${entity.location.join(', ')}]` +
              `${entity.visible === false ? ' HIDDEN' : ''}${entity.locked ? ' locked' : ''}`,
          )
        }
        notes.push('')
        if (data.assetParts?.length) notes.push(`Imported mesh parts (use sourceMaterialSlots indices for binding; materialSlots are the current result): ${JSON.stringify(data.assetParts)}`, '')
        notes.push('Cameras:')
        for (const camera of data.cameras ?? []) {
          notes.push(
            `  ${camera.id.padEnd(18)} ${camera.lens}mm at [${camera.location.join(', ')}]` +
              ` aiming at ${camera.targetEntityId ?? (camera.targetPoint ? `point [${camera.targetPoint.join(', ')}]` : 'authored rotation')}`,
          )
        }
        notes.push('')
        notes.push('Lights:')
        for (const light of data.lights ?? []) {
          notes.push(`  ${light.id.padEnd(18)} ${light.type.padEnd(8)} energy=${light.energy} at [${light.location.join(', ')}]`)
        }
        if ((data.animationTracks ?? []).length > 0) {
          notes.push('')
          notes.push('Animation:')
          for (const track of data.animationTracks) {
            notes.push(
              `  ${track.id.padEnd(20)} ${track.targetEntityId}.${track.property}  ` +
                `${track.keyframeCount} keyframes over frames ${track.frameRange?.[0]}..${track.frameRange?.[1]}`,
            )
          }
        }
        notes.push('')
        notes.push(`Render profiles: ${JSON.stringify(data.renderProfiles)}`)
        if ((data.previews ?? []).length > 0) {
          notes.push(`Previews: ${data.previews.map(entry => `${entry.path} (camera ${entry.cameraId}, frame ${entry.frame})`).join('; ')}`)
        }
        if (data.checkpoint !== null) notes.push(`Checkpoint: ${data.checkpoint}`)
        return {
          ok: true,
          text: renderSuccess(`Scene ${data.revision} of project "${args.projectId}".`, data, { notes, warnings: canonicalWarnings }),
          data,
        }
      } catch (cause) {
        const failure = renderFailure(cause, 'SCENE_READ_FAILED')
        return { ok: false, ...failure }
      }
    },
    presentCall: args => ({
      card: 'generic',
      title: args?.sourceEntityId !== undefined ? `Read saved entity "${args.sourceEntityId}"` : args?.full === true ? `Read full scene of "${args?.projectId ?? ''}"` : `Read scene of "${args?.projectId ?? ''}"`,
      kind: 'read',
    }),
  })
}

// ---------------------------------------------------------------------------
// scene_patch
// ---------------------------------------------------------------------------

const OPERATION_SUMMARY = [
  'entity.transform.update      {entityId, location?, rotationEuler?, scale?}  — only supplied components change',
  'entity.visibility.set        {entityId, visible}',
  'entity.tags.set              {entityId, tags}                                    — replaces the whole tag list; [] clears it',
  'entity.add                   {entity}                                       — full entity object',
  'entity.remove                {entityId}',
  'entity.material.set          {entityId, materialId|null}                    — null restores the default material',
  'material.add                 {material}                                     — {id, shader, parameters?, tangent?}',
  'material.parameter.update    {materialId, parameter, value}                  — SceneSpec camelCase parameter; anisotropic and anisotropicRotation use [0,1], rotation is turns; nonzero values/animation require explicit tangent and active anisotropy requires Cycles',
  'light.add                    {light}',
  'light.update                 {lightId, energy?, color?, size?, transform?, spotSize?, spotBlend?, angle?}',
  'light.remove                 {lightId}',
  'camera.add                   {camera}',
  `camera.update                {cameraId, ${CAMERA_UPDATE_FIELDS.map(field => `${field}?`).join(', ')}}`,
  'camera.remove                {cameraId}',
  'animation.track.set          {track}                                        — {id, targetEntityId, targetKind?, property, keyframes[]}',
  'animation.track.remove       {trackId}',
  'shot.set                     {shot}                                         — {id, cameraId, frameRange?, description?}',
  'shot.remove                  {shotId}',
  'project.frameRange.set       {frameStart, frameEnd, fps?}',
  'render.profile.set           {profileName, profile}                         — profileName is "preview" or "final"',
  'world.set                    {world}                                        — {color?, strength?, environment?:{assetId,rotation?}}; rotation is world-Z radians; environment uses a declared image',
  'asset.add                    {asset}                                        — {id, type, path, sha256, license?}; the file must be ingested first',
  'asset.remove                 {assetId}                                      — removing the last one makes the key disappear, not an empty list',
  'material.texture.set         {materialId, texture}                          — {type: noise|wave|voronoi, scale, …}, or null to remove it',
  'entity.generator.set         {entityId, generator}                          — replace generator geometry; preserve identity, material and animation',
  'entity.modifiers.set         {entityId, modifiers}                          — replace the ordered modeling stack; [] removes it',
  'material.images.set          {materialId, images}                           — replace PBR image maps, or null to remove; baseColor/roughness/metallic/normal/alpha/emissionColor bindings name assetId with optional scale, offset, uvMap; scalar maps support channel r/g/b/a, normals support strength',
  'entity.materialBindings.set  {entityId, materialBindings}                   — replace imported mesh bindings; copy partId and sourceMaterialSlots index from scene_get.assetParts; each {partId,materialId,slotIndex?}; [] clears; whole-part then slot override',
  'material.tangent.set         {materialId, tangent}                          — {mode:uv,uvMap:UVMap} uses named mesh UVs; {mode:radial,axis:x|y|z} uses object-local cylindrical tangent; null clears after disabling anisotropy and rotation/animation',
  'project.brief.set            {goal, referenceImages}                         — replace written goal and reference bindings; each {id,assetId,sha256,label,purposes,targetCameraId?,notes?}, purposes geometry/materials/lighting/goalFit/layout/atmosphere; bind immutable ingested PNG/JPEG assets; empty goal and [] clear',
  'project.reviewSubject.set    {entityId}                                     — save the main review entity; null restores automatic selection; entity must exist and be non-empty; does not move any camera',
  'entity.uv.project            {entityId, quarterTurns?, scale?}               — replace only mesh faceUvs for repeating textures. U follows each planar face\'s longest local boundary edge; V is perpendicular within that face. quarterTurns 0–3 rotates projected UV coordinates counterclockwise in 90-degree steps; default 0 keeps the long edge along U. One mesh-wide local extent divisor preserves face proportions and relative density; scale 0.0001–10000 is repetitions across the longest control-mesh extent, default 1. Projection happens before modifiers and object transform, so rotated copies can use the same options. Geometry, modifiers, materials and cameras stay unchanged. Refuses nonplanar faces; islands overlap, no atlas packing or seamless-unwrap guarantee',
  'project.aspectRatio.set     {aspectRatio}                                   — update informational project aspect metadata; actual rendering dimensions remain controlled by the render profiles',
  'joint.halfLap.set           {lowerEntityId, upperEntityId, enabled?}      — cut complementary half-depth recesses where two static rectangular timber meshes cross at right angles with matching top and bottom heights. The first group retains the lower half. Array and mirror modifiers remain editable. Use enabled:false to remove the joint. Save a checkpoint and preview to inspect the result',
  'project.reviewMode.set      {reviewMode}                                    — set "product" (centered hero object) or "scene" (multi-subject interior room layout, perspective and atmosphere review)',
].join('\n  ')

function scenePatch(ctx) {
  return defineTool({
    name: 'blender_scene_patch',
    description:
      'Modify a scene with explicit operations and commit the result as one new immutable revision. ' +
      'For measured vertical placement use blender_place_on_surface; for saved assembly dimensions use blender_recipe_parameters. ' +
      'Read the scene first with blender_scene_get and pass the revision ' +
      'it returned as `baseRevision`; if the project has moved on since, the patch is REFUSED rather than ' +
      'merged, and you should re-read and re-apply. Operations apply in order and all-or-nothing: if any one ' +
      'fails, no revision is created and the current revision is untouched, so a failed patch is always safe ' +
      'to correct and retry. Retrying an identical patch is also safe — it returns the original outcome ' +
      'instead of committing twice.\n\n' +
      'For complex authored geometry, prefer 1–6 coherent operations per call and reuse entityCopies instead of repeating long vertex arrays. This is guidance, not a transaction limit: keep dependent changes atomic. Send strict JSON with complete arrays/objects; never execute a truncated or repaired argument. Read returned validation paths before retrying. ' +
      'asset.add.asset.license is an object {source,commercialUse,attribution}, unlike the ingestion tool license string. A cube generator size is one scalar, not a three-component vector; use dimensions/transform according to its declared schema.\n\n' +
      CAMERA_TARGET_UPDATE_HINT + '\n\n' +
      'Optional entityCopies creates 1–16 explicit copies of single saved entities from baseRevision, before operations. ' +
      'Use {sourceEntityId,newEntityId,transform?} to reuse exact geometry and manual details without repeating vertices; operations may then be []. ' +
      'Transform components are absolute overrides. All other entity fields and external references are preserved; animation tracks, child assemblies and reference remapping are NOT copied. ' +
      'New IDs must be absent from the saved scene; sources must exist in baseRevision (not earlier copies in this request). Inspect real placement/contact and renders.\n\n' +
      'entityCopyOffset:[dx,dy,dz] optionally translates all selected copies by the same world-metre offset, preserving their relative positions. ' +
      'Do not combine it with any copy transform.location; rotation/scale overrides remain absolute per entity. References and unselected dependencies do not move automatically.\n\n' +
      'saveCheckpoint (default true) compiles this revision now. If false, the first preview compiles ' +
      'the revision lazily before rendering.\n\n' +
      'Operations (each object needs an "op" key):\n  ' + OPERATION_SUMMARY,
    parameters: {
      projectId: { type: 'string', required: true, description: 'The project id.' },
      baseRevision: {
        type: 'string',
        required: true,
        description:
          'The revision you read before computing this patch, e.g. "r0002". A stale value is refused — ' +
          'this is what stops a concurrent edit from silently discarding your work, and it is also how ' +
          'you find out that you need to re-read.',
      },
      operations: {
        type: 'array',
        required: true,
        items: { type: 'object', additionalProperties: true },
        description:
          'Ordered list of operations. Each needs an "op" key naming the operation (see the tool description). ' +
          'Later operations see the result of earlier ones: remove or retarget every shot that uses a camera ' +
          'before removing that camera. May be [] only when entityCopies supplies additions first.',
      },
      entityCopies: { type: 'array', description: 'Optional 1–16 copies from baseRevision, expanded to entity.add before operations. Existing IDs cannot be overwritten; all non-transform entity details and references are preserved. No automatic assembly/animation copying or placement.',
        items: { type: 'object', additionalProperties: false, properties: {
          sourceEntityId: { type: 'string', required: true, description: 'Existing single entity in baseRevision.' },
          newEntityId: { type: 'string', required: true, description: 'Distinct new entity ID, 1–64 characters.' },
          transform: { type: 'object', additionalProperties: false, description: 'Optional absolute overrides; omitted components retain source values.', properties: {
            location: { type: 'array', items: { type: 'number' } },
            rotationEuler: { type: 'array', items: { type: 'number' } },
            scale: { type: 'array', items: { type: 'number' } },
          } },
        } } },
      entityCopyOffset: { type: 'array', items: { type: 'number' }, description: 'Optional common world translation [dx,dy,dz] in metres for entityCopies. Requires three finite numbers and entityCopies. Preserves selected source relative positions; cannot combine with any copy absolute transform.location. Does not move referenced/unselected objects or copy animations.' },
      note: {
        type: 'string',
        description:
          'One line explaining WHY this change was made. It is stored in the revision history and is what a ' +
          'human reads when reviewing how the scene evolved — write it as prose, not as a repeat of the operations.',
      },
      actor: { type: 'string', description: 'Who asked for this change, for the audit trail (a session id, a stage name).' },
      stage: {
        type: 'string',
        description: 'The orchestrator stage that produced this patch (BRIEF, BUILD, VISUAL_REVIEW, PATCH, ...).',
      },
      idempotencyKey: {
        type: 'string',
        description:
          'Optional. Identifies THIS logical intent. Leave it unset and one is derived from the project, the ' +
          'base revision and the operations — so an accidental retry is already safe. Set it explicitly only ' +
          'when you deliberately want to apply the same operations again as a new revision.',
      },
      saveCheckpoint: {
        type: 'boolean',
        description:
          'Compile the patched scene in Blender and store `<revision>/scene.blend`. Default true. ' +
          'Turn it off only for a spec-only change you do not intend to look at.',
      },
      renderPreview: {
        type: 'boolean',
        description: 'Also render the preview profile as part of this commit, so the revision arrives with an image. Default false.',
      },
    },
    output: TOOL_OUTPUT_WITH_IMAGE,
    async execute(args, exec) {
      const resolved = resolveStudio(ctx)
      if (resolved.unavailable !== undefined) return { ok: false, ...resolved.unavailable }
      if (!Array.isArray(args.operations) || (args.operations.length === 0 && args.entityCopies === undefined)) {
        return {
          ok: false,
          text:
            'DeepBlend call failed.\nerrorCode: SCENE_PATCH_INVALID\n' +
            'message:   a ScenePatch needs at least one operation.\n' +
            `supported operations:\n  ${SCENE_OPERATION_NAMES.join('\n  ')}`,
          data: { ok: false, errorCode: 'SCENE_PATCH_INVALID', message: 'operations must be a non-empty array', detail: null },
        }
      }
      try {
        const expanded = await expandEntityCopies(resolved.studio, args)
        // `definedFields` is load-bearing here, not tidiness: forwarding
        // `note: undefined` puts an own `note` key on the patch document, and the
        // host's schema validation rejects that as a wrong TYPE. A correct call
        // with an omitted optional argument was being refused for exactly this.
        const { data, canonicalWarnings } = await canonicalCall(resolved.studio.applyScenePatch({
          ...definedFields({
            projectId: args.projectId,
            baseRevision: args.baseRevision,
            operations: expanded.operations,
            note: args.note,
            actor: args.actor,
            stage: args.stage,
            idempotencyKey: args.idempotencyKey,
            saveCheckpoint: args.saveCheckpoint,
          }),
          renderPreview: args.renderPreview === true,
          signal: exec.signal,
        }), warning)
        if (expanded.copies.length) data.entityCopies = expanded.copies
        if (args.entityCopyOffset !== undefined) data.entityCopyOffset = [...args.entityCopyOffset]
        const notes = [
          `Revision: ${describeRevision(data)}`,
          `Digest:   ${data.revision ? data.revision : data.digest}`,
          `Summary:  ${data.summary ?? '(none)'}`,
        ]
        if (data.idempotentReplay === true) {
          notes.unshift(
            'This exact patch had already been applied, so the original outcome was returned and nothing was ' +
              'committed again. This is the idempotency guard working, not an error.',
          )
        }
        if (data.checkpoint !== null && data.checkpoint !== undefined) {
          notes.push(`Checkpoint: ${data.checkpoint}`)
        } else {
          notes.push('No checkpoint was saved. The first preview will compile this revision lazily.')
        }
        if ((data.previews ?? []).length > 0) {
          for (const preview of data.previews) {
            notes.push(`Preview:   ${preview.path}  (camera ${preview.cameraId}, frame ${preview.frame}, ${preview.width}x${preview.height})`)
          }
        }
        const scene = data.scene ?? {}
        if (scene.counts) notes.push(`Scene now: ${JSON.stringify(scene.counts)}`)
        const value = {
          ok: true,
          text: renderSuccess(
            `${data.idempotentReplay === true ? 'Reused' : 'Committed'} revision ${data.revision}.`,
            data,
            { notes, warnings: [...(data.warnings ?? []), ...canonicalWarnings] },
          ),
          data,
        }
        return args.renderPreview === true
          ? await attachCommittedPreview(ctx, exec, resolved, value, { projectId: args.projectId, summary: data }) : value
      } catch (cause) {
        const failure = renderFailure(cause, 'SCENE_PATCH_FAILED')
        return { ok: false, ...failure }
      }
    },
    presentCall: args => ({
      card: 'generic',
      title: `Patch scene of "${args?.projectId ?? ''}" (${(Array.isArray(args?.operations) ? args.operations.length : 0) + (Array.isArray(args?.entityCopies) ? args.entityCopies.length : 0)} ops)`,
      kind: 'edit',
    }),
  })
}

// ---------------------------------------------------------------------------
// preview_render
// ---------------------------------------------------------------------------

function previewRender(ctx) {
  return defineTool({
    name: 'blender_preview_render',
    description:
      'Render one preview frame of a revision from a camera, and store the PNG inside that revision. ' +
      'Rendering does NOT create a revision — a preview observes a scene, it does not change it — so it is ' +
      'always safe to call. A preview needs a .blend checkpoint: if the revision has one it is opened ' +
      'directly; if it does not, the revision is compiled from its SceneSpec into a scratch directory first ' +
      '(slower, and reported as a warning). Prefer committing patches with saveCheckpoint:true so previews ' +
      'stay cheap. Returns the project-relative path of the image, its dimensions, the engine actually used, ' +
      'and the frame that was rendered. Set mode beauty or clay for an independent inspection rebuilt from ' +
      'SceneSpec with an image attachment; this requires Host API 6 and explicit revision, cameraId and frame. ' +
      'Clay replaces subject surface materials with gray, removing transparency, emission and textures; ' +
      'imported shader displacement may change the rendered shape. It does not approve technical or artistic quality.',
    parameters: {
      projectId: { type: 'string', required: true, description: 'The project id.' },
      mode: { type: 'string', enum: ['beauty', 'clay'],
        description: 'Independent fixed-view inspection with an image attachment. Requires explicit revision, cameraId and frame. Omit for normal checkpoint preview.' },
      revision: { type: 'string', description: 'Revision to render. Defaults to the current one.' },
      cameraId: {
        type: 'string',
        description: 'Camera to render from. Defaults to the project\'s first camera — name one when the scene has several.',
      },
      frame: {
        type: 'integer',
        description:
          'Frame to render. Defaults to the MIDDLE of the project\'s frame range, which is usually more ' +
          'informative than frame 1 for an animated scene.',
      },
      samples: {
        type: 'integer',
        description:
          'Override the preview profile\'s sample count. Lower is faster and noisier. A value above the ' +
          'profile\'s maxSamplesBudget is reduced and reported rather than honoured.',
      },
      width: { type: 'integer', description: 'Override preview width in pixels.' },
      height: { type: 'integer', description: 'Override preview height in pixels.' },
      compareReferenceId: { type: 'string', description: 'Optional declared reference image ID from project.referenceImages to compose side-by-side (left: reference photo, right: rendered view) and attach as a verification comparison sheet.' },
      compareGuides: { type: 'boolean', description: 'Optional toggle (default true) for rule-of-thirds and horizon overlay guides on the side-by-side reference comparison sheet. Requires compareReferenceId.' },
    },
    output: TOOL_OUTPUT_WITH_IMAGE,
    async execute(args, exec) {
      const resolved = resolveStudio(ctx)
      if (resolved.unavailable !== undefined) return { ok: false, ...resolved.unavailable }
      try {
        if (args.compareGuides !== undefined && args.compareReferenceId === undefined) {
          throw new BlenderError(BlenderErrorCode.SCRIPT_ERROR, 'compareGuides requires compareReferenceId.')
        }
        if (args.mode !== undefined) return await imageForCallingModel(ctx, exec, await renderInspection(resolved, {
          projectId: args.projectId, revision: args.revision, mode: args.mode,
          cameraId: args.cameraId, frame: args.frame, width: args.width, height: args.height,
          samples: args.samples, compareReferenceId: args.compareReferenceId, compareGuides: args.compareGuides,
          signal: exec?.signal,
        }))
        const { data, canonicalWarnings } = await canonicalCall(resolved.studio.renderPreview({
          ...definedFields({
            projectId: args.projectId,
            revision: args.revision,
            cameraId: args.cameraId,
            frame: args.frame,
            samples: args.samples,
            width: args.width,
            height: args.height,
            compareReferenceId: args.compareReferenceId,
            compareGuides: args.compareGuides,
          }),
          signal: exec?.signal,
        }), warning)
        const notes = [
          `Revision: ${data.revision}`,
          `Engine:   ${data.profile?.blenderEngine ?? data.profile?.engine}`,
          `Samples:  ${data.profile?.samples ?? 'engine default'}`,
        ]
        for (const artifact of data.artifacts ?? []) {
          notes.push(
            `Image:    ${artifact.path}  (camera ${artifact.cameraId ?? artifact.comparedCameraId ?? '?'}, frame ${artifact.frame ?? artifact.comparedFrame ?? '?'}, ` +
              `${artifact.width}x${artifact.height}, ${artifact.bytes} bytes, sha256 ${String(artifact.sha256).slice(0, 16)}…)`,
          )
        }
        notes.push('')
        notes.push('The path is relative to the project directory. Open it to see what the scene actually looks like.')
        const value = {
          ok: true,
          text: renderSuccess(`Rendered a preview of ${data.revision}.`, data, { notes, warnings: [...(data.warnings ?? []), ...canonicalWarnings] }),
          data,
        }
        return data.comparisonSheet
          ? await attachVerifiedRenderedImage(ctx, exec, resolved, value, {
            projectId: args.projectId, revision: data.revision, digest: data.digest,
            artifact: data.comparisonSheet, kind: 'contact-sheet',
          })
          : value
      } catch (cause) {
        const failure = renderFailure(cause, 'PREVIEW_RENDER_FAILED')
        return { ok: false, ...failure }
      }
    },
    presentCall: args => ({
      card: 'generic',
      title: args?.mode
        ? `Render ${args.mode} inspection of "${args.projectId}" · ${args.revision ?? '?'} · ${args.cameraId ?? '?'} · frame ${args.frame ?? '?'}`
        : `Render preview of "${args?.projectId ?? ''}"${args?.cameraId ? ` from ${args.cameraId}` : ''}`,
      kind: 'other',
    }),
  })
}

// ---------------------------------------------------------------------------
// scene_validate
// ---------------------------------------------------------------------------

function sceneValidate(ctx) {
  return defineTool({
    name: 'blender_scene_validate',
    description:
      'Check a revision for problems BEFORE you spend a revision on a change. Reports structural and semantic ' +
      'errors (dangling references, duplicate ids, an unrenderable scene), the technical report Blender ' +
      'produced when the revision was compiled (object and geometry counts, camera framing, whether the ' +
      'subject is inside the frame), and the decisions the compiler made on your behalf. ' +
      'Pass `patch` to ALSO dry-run a ScenePatch: it is applied to an in-memory copy and validated without ' +
      'committing anything, which is the cheapest way to find out whether a patch will be accepted. ' +
      'ok:true means there are no errors — notices are expected and are listed so you can see what the ' +
      'compiler decided.',
    parameters: {
      projectId: { type: 'string', required: true, description: 'The project id.' },
      revision: { type: 'string', description: 'Revision to validate. Defaults to the current one.' },
      patch: {
        type: 'object',
        additionalProperties: true,
        description:
          'Optional ScenePatch to dry-run against the validated revision: ' +
          '{baseRevision, operations:[...], plus optional projectId}. Nothing is committed. ' +
          'Its baseRevision should equal the revision being validated.',
      },
    },
    output: TOOL_OUTPUT,
    async execute(args, exec) {
      const resolved = resolveStudio(ctx)
      if (resolved.unavailable !== undefined) return { ok: false, ...resolved.unavailable }
      try {
        const { data, canonicalWarnings } = await canonicalCall(resolved.studio.validateScene({
          projectId: args.projectId,
          revision: args.revision,
          patch: args.patch === undefined ? undefined : { projectId: args.projectId, ...args.patch },
          signal: exec.signal,
        }), warning)
        const notes = [
          `Revision: ${data.revision}`,
          `Result:   ${data.ok ? 'VALID' : `INVALID — ${data.errorCount} error(s)`}`,
          `Digest:   ${data.digest}`,
        ]
        if (data.technical !== null && data.technical !== undefined) {
          const technical = data.technical
          notes.push(
            `Technical: engine ${technical.engine}, frames ${technical.frameRange?.[0]}..${technical.frameRange?.[1]} ` +
              `at ${technical.fps} fps, active camera ${technical.activeCamera}`,
          )
          if (technical.counts) notes.push(`Counts:   ${JSON.stringify(technical.counts)}`)
          if (technical.geometry) {
            notes.push(
              `Geometry: ${technical.geometry.totalVertices} vertices, ${technical.geometry.totalPolygons} polygons` +
                `${(technical.geometry.degenerateObjects ?? []).length > 0 ? `, DEGENERATE: ${technical.geometry.degenerateObjects.join(', ')}` : ''}`,
            )
          }
        } else {
          notes.push('Technical: this revision has no recorded technical report (it was committed without a checkpoint).')
        }
        if (data.errorCount > 0) {
          notes.push('')
          notes.push('Errors:')
          for (const issue of data.errors) notes.push(`  - [${issue.code}] ${issue.path ?? ''} ${issue.message}`)
        }
        if (data.noticeCount > 0) {
          notes.push('')
          notes.push('Notices (decisions the compiler made):')
          for (const issue of data.notices) notes.push(`  - [${issue.code}] ${issue.message}`)
        }
        return {
          ok: true,
          text: renderSuccess(
            data.ok
              ? `Revision ${data.revision} validates.`
              : `Revision ${data.revision} has ${data.errorCount} error(s).`,
            data,
            { notes, warnings: canonicalWarnings },
          ),
          data,
        }
      } catch (cause) {
        const failure = renderFailure(cause, 'SCENE_VALIDATE_FAILED')
        return { ok: false, ...failure }
      }
    },
    presentCall: args => ({
      card: 'generic',
      title: args?.patch === undefined
        ? `Validate "${args?.projectId ?? ''}"`
        : `Dry-run a patch against "${args?.projectId ?? ''}"`,
      kind: 'read',
    }),
  })
}

// ---------------------------------------------------------------------------
// revision_restore
// ---------------------------------------------------------------------------

/**
 * Put the project back on an earlier revision.
 *
 * WHY THIS TOOL EXISTS, AND WHY IT WAS MISSING
 * --------------------------------------------
 * SPEC §11 lists `blender_revision_restore` among the model-visible tools, with
 * "需确认" as its permission. It was never implemented — while two of this
 * repository's own documents told a user to call it:
 * `README.md` ("可直接重放或 `blender_revision_restore` 回退") and
 * `milestone-status.md` §10B ("需要回退时：`blender_revision_restore {…}`").
 * Both were written by an earlier session that assumed the tool followed from the
 * facade method. The facade method did exist and did work — the workbench's own
 * Revisions panel calls it — so nothing failed, and nothing noticed.
 *
 * That is the whole shape of the defect: a promise in prose, a working
 * implementation one layer down, and no line of code that had to agree with
 * either. `composition/tool-plane-m3.e2e.mjs` now calls this tool, which is the
 * line of code that would have caught it.
 *
 * WHAT IT IS NOT
 * --------------
 * It is not destructive. Restore MOVES THE POINTER to a revision that already
 * exists; every later revision stays in the history, and the revision it left is
 * still there to come back to. That is why the guard below is an explicit
 * `confirm` rather than an approval prompt: the expensive and irreversible
 * operations are the renders, and SPEC's approval plane (§15.1, Q7) is about
 * those. A caller who has to write `confirm: true` has stated an intent; a caller
 * who forgot to read the history has not.
 *
 * @param {import('@deepseek-ai/cordis').Context} ctx
 */
function revisionRestore(ctx) {
  return defineTool({
    name: 'blender_revision_restore',
    description:
      'Move a project back to an earlier revision. Read blender_project_get first and pass the exact ' +
      'revision id from its history — this does not take an index, a timestamp or "the previous one". ' +
      'Pass the currentRevision you just read as expectedCurrentRevision so the Host refuses the restore ' +
      'if another edit changed the current revision. ' +
      'Nothing is deleted: the revisions after the target stay in the history, and the revision you ' +
      'leave is still there to restore again. Requires confirm:true, because the scene the model is ' +
      'reasoning about changes underneath it — after a restore, re-read with blender_scene_get before ' +
      'proposing any further patch, or the baseRevision you pass will be a conflict.',
    parameters: {
      projectId: { type: 'string', required: true, description: 'The project id.' },
      revision: {
        type: 'string',
        required: true,
        description: 'The revision to move the project to, exactly as blender_project_get reports it (e.g. "r0003").',
      },
      expectedCurrentRevision: {
        type: 'string',
        description: 'The currentRevision just read from blender_project_get. If the current pointer changed, ' +
          'the Host refuses with REVISION_CONFLICT before moving it. Optional for older callers; supply it to protect other edits.',
      },
      confirm: {
        type: 'boolean',
        required: true,
        description: 'Must be true. A restore changes which revision later patches must be based on, so it is ' +
          'never something to do as a side effect of another call.',
      },
    },
    output: TOOL_OUTPUT,
    async execute(args, exec) {
      const resolved = resolveStudio(ctx)
      if (resolved.unavailable !== undefined) return { ok: false, ...resolved.unavailable }

      try {
        // A required boolean still accepts false. Refuse it before calling the Host.
        if (args.confirm !== true) {
          throw new BlenderError('REVISION_RESTORE_CONFIRMATION_REQUIRED',
            'Restore requires confirm:true. No revision was changed.')
        }
        const { data, canonicalWarnings } = await canonicalCall(
          resolved.studio.restoreRevision(definedFields({
            projectId: args.projectId,
            revision: args.revision,
            expectedCurrentRevision: args.expectedCurrentRevision,
          })),
          warning,
        )

        // `restored:false` is a success, not a no-op to hide: the target was
        // already current, and saying so beats reporting a change that did not
        // happen (D54's rule, one layer down).
        const alreadyThere = data.restored !== true
        const notes = alreadyThere
          ? [`${args.revision} was already the current revision; nothing moved.`]
          : [
              `Moved  ${data.from}  ->  ${data.revision}`,
              'The revisions in between are still in the history — this only moved the pointer.',
              'Re-read with blender_scene_get before the next patch: its baseRevision must now be ' +
                `${data.revision}.`,
            ]

        return {
          ok: true,
          text: renderSuccess(
            alreadyThere
              ? `Project "${data.projectId}" is already on ${data.revision}.`
              : `Project "${data.projectId}" is now on ${data.revision} (was ${data.from}).`,
            data,
            { notes, warnings: canonicalWarnings },
          ),
          data,
        }
      } catch (cause) {
        const failure = renderFailure(cause, 'REVISION_RESTORE_FAILED')
        if (failure.data.errorCode === BlenderErrorCode.REVISION_CONFLICT) {
          failure.text = [
            'DeepBlend restore refused.',
            `errorCode: ${failure.data.errorCode}`,
            `message:   ${failure.data.message}`,
            ...(failure.data.detail == null ? [] : [`detail:    ${JSON.stringify(failure.data.detail)}`]),
            '',
            'Read blender_project_get again and review the intervening changes before deciding whether to restore. ' +
              'If restoring is still intended, pass its currentRevision as expectedCurrentRevision.',
          ].join('\n')
        }
        return { ok: false, ...failure }
      }
    },
    presentCall: args => ({
      card: 'generic',
      title: `Restore "${args?.projectId ?? ''}" to ${args?.revision ?? '?'}`,
      kind: 'edit',
    }),
  })
}

// ---------------------------------------------------------------------------
// asset_ingest
// ---------------------------------------------------------------------------

/**
 * Bring a model file into a project so a scene can declare it.
 *
 * THE LAST SPEC §11 TOOL, AND WHY IT NEEDED TWO HALVES
 * ----------------------------------------------------
 * SPEC §11 lists `blender_asset_ingest` with the permission "本地自动，网络需审批", and
 * SPEC §13's project tree has carried `assets/{raw,normalized,textures,manifest.json}`
 * since M1. The CONSUMER half was built then: the SceneSpec validates an `asset`
 * (id, type, project-relative path, sha256), `asset-instance` entities reference one,
 * and the compiler imports each with the right operator and classifies the result
 * behaviourally (D10).
 *
 * What was missing was the producer, and the reason it could not have been written
 * earlier is worth stating: `assets` had no patch operation. A scene could declare
 * assets only if the document that CREATED the project already had them, so an ingest
 * would have had nothing to attach its result to. M5 added `asset.add` and
 * `asset.remove` to the vocabulary, and this tool is the other half of that feature.
 *
 * WHY IT DOES NOT COMMIT A REVISION
 * ---------------------------------
 * It puts bytes on disk and returns the descriptor; the model then declares that
 * descriptor with `blender_scene_patch {op: "asset.add", …}`. Keeping those separate
 * means the scene still changes through exactly one path — so an ingest that is never
 * declared leaves an unreferenced file rather than a scene nobody validated.
 *
 * @param {import('@deepseek-ai/cordis').Context} ctx
 */
function assetIngest(ctx) {
  return defineTool({
    name: 'blender_asset_ingest',
    description:
      'Bring a 3D model file into a project, so a scene can instantiate it. Give EITHER sourcePath (a ' +
      'file already on this machine) OR sourceUrl (an http/https address); a local file is imported ' +
      'directly, a remote one needs the operator\'s approval first, so it will pause and ask. ' +
      '\n\nThis does NOT change the scene. It copies the bytes into assets/raw/ or a locked glTF resource bundle, records ' +
      'them in assets/manifest.json, and returns an assetId, a project-relative path and a sha256. ' +
      'Declare it with blender_scene_patch {op: "asset.add", asset: {...}} and then add an entity of ' +
      'type "asset-instance" with that assetId — those two steps are what put it in the scene, and ' +
      'blender_scene_validate will tell you if the format cannot be imported by this Blender build. ' +
      '\n\nSupported formats: glb, gltf, fbx, obj, usd, blend, png, jpg, jpeg, hdr, exr. The size ceiling is the deployment\'s ' +
      'assetMaxBytes (SPEC §15). Local glTF/GLB includes buffers/images; OBJ includes MTL files and referenced textures. sourceRoot selects their containing directory. Remote external dependencies are refused.',
    parameters: {
      projectId: { type: 'string', required: true, description: 'The project to bring the asset into.' },
      sourcePath: {
        type: 'string',
        description: 'Absolute path to a local file. No approval needed. Use this whenever the file is ' +
          'already on the machine — it is faster and it does not leave the machine.',
      },
      sourceRoot: { type: 'string', description: 'Optional local glTF/GLB/OBJ resource root containing the model and all relative buffer, material and image files. Defaults to its directory; files outside this root are refused.' },
      sourceUrl: {
        type: 'string',
        description: 'An http or https URL. Requires the operator\'s approval, which this tool asks for ' +
          'automatically; the call pauses until they answer.',
      },
      assetId: {
        type: 'string',
        description: 'Id to record the asset under. Defaults to a slug of the file name. Must start with a ' +
          'letter and use only letters, digits, ".", "_" and "-".',
      },
      type: {
        type: 'string',
        description: 'Asset type, when the file extension does not say it. One of glb, gltf, fbx, obj, usd, blend, png, jpg, jpeg, hdr, exr.',
      },
      license: {
        type: 'string',
        description: 'Ingestion licence string (for example CC0). In a later asset.add patch, asset.license must instead be an object with source/commercialUse/attribution; retain the returned descriptor. Worth setting for anything downloaded: an ' +
          'asset whose provenance is unrecorded is one nobody can safely ship.',
      },
    },
    output: TOOL_OUTPUT,
    async execute(args, exec) {
      const resolved = resolveStudio(ctx)
      if (resolved.unavailable !== undefined) return { ok: false, ...resolved.unavailable }

      const ingestRequest = {
        projectId: args.projectId,
        sourcePath: args.sourcePath,
        sourceRoot: args.sourceRoot,
        sourceUrl: args.sourceUrl,
        assetId: args.assetId,
        type: args.type,
        // PASSED THROUGH, because the parameter exists and its description promises it is recorded. It used
        // to be declared here and dropped on the floor: the model set a licence, the manifest had none, and
        // nothing anywhere said so.
        license: args.license,
      }
      if (ingestRequest.sourcePath === undefined && ingestRequest.sourceUrl === undefined) {
        return {
          ok: false,
          text: 'Give either sourcePath (a local file) or sourceUrl (a remote one); neither was supplied.',
          data: { errorCode: 'ASSET_REQUEST_INVALID' },
        }
      }

      try {
        let result
        try {
          result = await canonicalCall(resolved.studio.ingestAsset(definedFields(ingestRequest)), warning)
        } catch (cause) {
          // The same split the render gate uses, for the same reason: the HOST decides
          // whether a grant is needed, because every caller passes through it, and the
          // TOOL is the only place that can ask — `ctx.approval.request` needs a live
          // agent and an open turn.
          if (cause?.code !== BlenderErrorCode.ASSET_APPROVAL_REQUIRED) throw cause

          const approval = await requestApproval(ctx, exec, {
            toolName: 'blender_asset_ingest',
            refusalCode: 'ASSET_APPROVAL_REFUSED',
            detail: { sourceUrl: cause.detail?.sourceUrl ?? null },
            reason:
              `Download ${cause.detail?.sourceUrl ?? 'a remote file'} into a DeepBlend project. ` +
              `This reaches off this machine and may write up to ${cause.detail?.maxBytes ?? '?'} bytes ` +
              'into the project\'s assets/.',
            refusal:
              'Nothing was downloaded and nothing was written. Options: ask the operator again, or use ' +
              'sourcePath with a file that is already on this machine, which needs no approval.',
          })
          if (approval.granted !== true) return { ok: false, ...approval.refusal }

          result = await canonicalCall(
            resolved.studio.ingestAsset(definedFields({ ...ingestRequest, approved: true })),
            warning,
          )
        }

        const { data, canonicalWarnings } = result
        return {
          ok: true,
          text: renderSuccess(
            `Ingested ${data.type} asset "${data.assetId}" (${data.bytes} bytes) at ${data.path}.`,
            data,
            {
              notes: [
                data.source?.kind === 'url'
                  ? `Downloaded from ${data.source.url}`
                  : `Copied from ${data.source?.path}`,
                `sha256: ${data.sha256}`,
                '',
                'The scene has NOT changed. Declare it, then instantiate it:',
                `  1. blender_scene_patch {op: "asset.add", asset: {id: "${data.assetId}", type: "${data.type}", ` +
                  `path: "${data.path}", sha256: "${data.sha256}"}}`,
                `  2. blender_scene_patch {op: "entity.add", entity: {id: "<a name>", type: "asset-instance", ` +
                  `assetId: "${data.assetId}", transform: {…}}}`,
                'blender_scene_validate then reports whether this Blender build can import it.',
              ],
              warnings: canonicalWarnings,
            },
          ),
          data,
        }
      } catch (cause) {
        const failure = renderFailure(cause, 'ASSET_INGEST_FAILED')
        return { ok: false, ...failure }
      }
    },
    presentCall: args => ({
      card: 'generic',
      title: args?.sourceUrl !== undefined
        ? `Ingest asset from ${args.sourceUrl}`
        : `Ingest asset "${args?.sourcePath ?? ''}"`,
      kind: 'edit',
    }),
  })
}
