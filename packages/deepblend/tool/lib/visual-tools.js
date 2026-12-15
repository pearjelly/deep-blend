/**
 * M2 model-visible tools: the visual review loop.
 *
 * Plane: Agent preset (SPEC §4.2, §4.3). This module registers tools and publishes
 * NOTHING — it consumes `blenderStudio` from the Host composition.
 *
 * WHO OWNS THE LOOP, AND WHY IT IS SPLIT THIS WAY
 * -----------------------------------------------
 * Three tools, three different jobs, and the split is the design:
 *
 *  `blender_preview_views`  renders the multi-view plan and MEASURES it. No model
 *      call, no repair. This is the cheap observation, and it is what a model uses
 *      when it wants to look at something specific.
 *
 *  `blender_visual_review`  the same, PLUS it asks the vision model what the contact
 *      sheet shows. It returns the measured score, the measured issues, and the
 *      model's OWN findings side by side, with the sheet attached as an image. This
 *      is the tool that makes "the model really sees the preview" checkable: its
 *      `reported` findings are the model's words about pixels only it can read, and
 *      they are validated against the review they claim to describe.
 *
 *  `blender_visual_autofix`  the host-owned repair LOOP: propose, apply, re-render,
 *      re-score, and adopt supported artistic improvements without technical regression, bounded by the iteration cap
 *      and the repeated-issue rule. It returns a handover package when it stops short
 *      of passing.
 *
 * The alternative — one tool that does everything — was rejected because the score
 * has to stay a function of measurements (decision D30). If the repairing loop also
 * wrote the numbers it is judged by, "the score improved" would be a claim about the
 * model rather than a claim about the render.
 *
 * WHICH TOOLS EXIST, AND WHY ONLY THESE
 * -------------------------------------
 * SPEC §11's `blender_final_render`, `blender_export`, `blender_asset_ingest`,
 * `blender_job_status` and `blender_job_cancel` stay absent rather than
 * registered-and-throwing: a tool the model can see is a promise the runtime must
 * keep, and their host services arrive in M3.
 *
 * Owner: DeepBlend Studio — M2
 */

import { defineTool } from '@deepseek-ai/dsh-tools'
import { attachVerifiedRenderedImage } from './committed-preview.js'
import { imageForCallingModel } from './image-delivery.js'

import { BlenderError, BlenderErrorCode, BlenderWarningCode, warning } from '@deepblend/dsh-blender-contracts'

import {
  TOOL_OUTPUT,
  TOOL_OUTPUT_WITH_IMAGE,
  canonicalCall,
  definedFields,
  describeRevision,
  persistImage,
  renderFailure,
  renderSuccess,
  resolveStudio,
} from './shared.js'

/** A short reminder of what the measured facts mean, reused by both visual tools. */
const MEASUREMENT_GLOSSARY =
  'Measured facts per view: mean/p05/p95 display luminance with the clipped-dark and clipped-bright ' +
  'fractions, and per tracked object its silhouette pixel count (how large it would be with nothing in ' +
  'the way), its visible pixel count, the visible fraction (occlusion), its frame coverage, its bounding ' +
  'box and its centroid. These come from the rendered pixels, not from the SceneSpec.'

const PREVIEW_FRAMING_GLOSSARY =
  'frameBoundaryContacts names tracked silhouettes touching an image edge; that is a framing warning, ' +
  'not proof of how much geometry lies outside. No contacts proves nothing about untracked parts.'

/**
 * Register the M2 visual tools for the calling agent scope.
 *
 * Registration is fiber-scoped: Cordis disposes it when the preset's subtree
 * unmounts, so no manual teardown is needed.
 *
 * @param {import('@deepseek-ai/cordis').Context} ctx
 */
export function applyVisualTools(ctx) {
  ctx.tools.register(previewViews(ctx))
  ctx.tools.register(visualReview(ctx))
  ctx.tools.register(visualAutofix(ctx))
}

// ---------------------------------------------------------------------------
// preview_views
// ---------------------------------------------------------------------------

function previewViews(ctx) {
  return defineTool({
    name: 'blender_preview_views',
    description:
      'Render a MULTI-VIEW preview of a revision in one go: the active camera, a three-quarter angle, a ' +
      'top-down view and a subject close-up, all from one Blender process, and measure each one. Returns ' +
      'the saved images, a verified contact sheet attached for the calling model, and per-view measurements. Rendering does NOT create a ' +
      'revision — a preview observes a scene rather than changing it — so this is always safe to call and ' +
      'never needs a baseRevision. Use it to look at a scene; use blender_visual_review when you also want a ' +
      'score and a judgment.\n\n' + MEASUREMENT_GLOSSARY + '\n\n' + PREVIEW_FRAMING_GLOSSARY,
    parameters: {
      projectId: { type: 'string', required: true, description: 'The project id.' },
      revision: { type: 'string', description: 'Revision to render. Defaults to the current one.' },
      subjectId: { type: 'string', description: 'Optional explicit entity to measure as the subject of this call (for example the cabinet shell instead of an automatically selected cable). Does not edit saved tags or the project subject.' },
      track: { type: 'array', items: { type: 'string' }, description: 'Optional 1–8 distinct entity IDs to measure by pixel isolation; the selected subject is always included. These selected silhouettes are not whole-assembly framing certification.' },
      roles: {
        type: 'array',
        items: { type: 'string' },
        description:
          'Which of the standard views to render, in reading order: "active-camera", "three-quarter", ' +
          '"top", "detail". Omit for the project default. A role with no camera assigned to it is skipped.',
      },
      frame: {
        type: 'integer',
        description:
          'Frame for every view. Defaults to the MIDDLE of the frame range, which for a turntable is far ' +
          'more informative than the first frame. All views share one frame so they can be compared.',
      },
      width: { type: 'integer', description: 'Override the preview width in pixels.' },
      height: { type: 'integer', description: 'Override the preview height in pixels.' },
      samples: {
        type: 'integer',
        description: 'Override the preview profile\'s sample count; a value above the configured budget is reduced and reported.',
      },
      compareReferenceId: {
        type: 'string',
        description: 'Optional declared reference image ID from project.referenceImages to compose side-by-side (left: reference photo, right: matching rendered view) and attach as the returned comparison sheet.',
      },
      compareGuides: {
        type: 'boolean',
        description: 'Optional toggle (default true) for rule-of-thirds and horizon overlay guides on the side-by-side reference comparison sheet. Requires compareReferenceId.',
      },
    },
    output: TOOL_OUTPUT_WITH_IMAGE,
    async execute(args, exec) {
      const resolved = resolveStudio(ctx)
      if (resolved.unavailable !== undefined) return { ok: false, ...resolved.unavailable }
      try {
        if (args.subjectId !== undefined && (typeof args.subjectId !== 'string' || !args.subjectId.trim())) {
          throw new BlenderError(BlenderErrorCode.SCRIPT_ERROR, 'subjectId must be a non-empty entity ID.')
        }
        if (args.track !== undefined && (!Array.isArray(args.track) || args.track.length < 1 || args.track.length > 8 ||
            new Set(args.track).size !== args.track.length || args.track.some(id => typeof id !== 'string' || !id.trim()))) {
          throw new BlenderError(BlenderErrorCode.SCRIPT_ERROR, 'track must contain 1–8 distinct non-empty entity IDs.')
        }
        if (args.compareGuides !== undefined && args.compareReferenceId === undefined) {
          throw new BlenderError(BlenderErrorCode.SCRIPT_ERROR, 'compareGuides requires compareReferenceId.')
        }
        const { data, canonicalWarnings } = await canonicalCall(Promise.resolve(resolved.studio.renderViews({
          ...definedFields({
            projectId: args.projectId,
            revision: args.revision,
            subjectId: args.subjectId,
            track: args.track,
            roles: args.roles,
            frame: args.frame,
            width: args.width,
            height: args.height,
            samples: args.samples,
            compareReferenceId: args.compareReferenceId,
            compareGuides: args.compareGuides,
          }),
          signal: exec?.signal,
        })).then(({ pngs, ...metadata }) => metadata), warning)
        const scored = resolved.studio.scoreVisualViews({ views: data.views, subjectId: data.subjectId, reviewMode: data.reviewMode })
        // Isolation masks are clipped to the image. Edge contact cannot establish how
        // much is missing, but must not disappear behind the primary subject's score.
        const frameBoundaryContacts = []
        for (const view of data.views ?? []) for (const object of view.metrics?.objects ?? []) {
          const box = object.bbox
          if (object.inFrame !== false || !(object.silhouettePixels > 0) || !Array.isArray(box) || box.length !== 4 ||
              !box.every(n => Number.isFinite(n) && n >= 0 && n <= 1) || box[0] > box[2] || box[1] > box[3]) continue
          const edges = [['left', box[0] === 0], ['top', box[1] === 0], ['right', box[2] === 1], ['bottom', box[3] === 1]]
            .filter(([, touches]) => touches).map(([edge]) => edge)
          if (edges.length) frameBoundaryContacts.push(definedFields({ viewId: view.viewId, cameraId: view.cameraId,
            frame: view.frame, entityId: object.id, bbox: box, edges }))
        }
        const framingScope = 'Tracked isolated silhouettes at each returned camera/frame/resolution only. Edge contact means complete framing is unverified; no contacts cannot certify untracked parts, depth clipping, occlusion or aesthetic quality.'

        const notes = [
          `Revision: ${data.revision}`,
          `Review mode: ${data.reviewMode ?? 'product'}`,
          `Subject:  ${data.subjectId ?? '(none tagged)'}`,
          `Engine:   ${data.profile?.blenderEngine ?? data.profile?.engine}`,
          `Measured score: ${scored.score}/100`,
          '',
          'Views:',
        ]
        for (const view of data.views ?? []) {
          notes.push(
            `  ${String(view.viewId).padEnd(15)} ${view.path}  (camera ${view.cameraId}, frame ${view.frame}, ` +
              `${view.width}x${view.height}) — ${view.purpose ?? ''}`,
          )
        }
        if (data.comparisonSheet) {
          notes.push('', `Comparison sheet: ${data.comparisonSheet.path} (reference ${data.comparisonSheet.referenceId}, camera ${data.comparisonSheet.comparedCameraId ?? 'default'})`)
        }
        notes.push('', 'Frame boundary contacts (including tracked objects other than the selected subject):')
        for (const contact of frameBoundaryContacts) notes.push(
          `  ${contact.viewId}: ${contact.entityId} touches ${contact.edges.join(', ')} — complete framing is unverified.`)
        if (!frameBoundaryContacts.length) notes.push('  No reported edge contacts; this is not a complete assembly framing certificate.')
        notes.push(framingScope)
        const sheet = (data.revisionPreviews ?? data.contactSheets ?? [])
        notes.push('')
        notes.push('The paths are relative to the project directory. The measured score is what the automated')
        notes.push('scorer makes of these pixels. Inspect the attached sheet directly; use blender_visual_review')
        notes.push('when you need a separate vision reviewer judgement, not just to obtain these images.')
        return await attachVerifiedRenderedImage(ctx, exec, resolved, {
          ok: true,
          text: renderSuccess(`Rendered ${data.views.length} view(s) of ${data.revision}.`, { ...data, score: scored.score, issues: scored.issues, frameBoundaryContacts, framingScope }, { notes, warnings: [...(data.warnings ?? []), ...canonicalWarnings] }),
          data: { ...data, score: scored.score, issues: scored.issues, frameBoundaryContacts, framingScope, sheet },
        }, { projectId: args.projectId, revision: data.revision, digest: data.digest,
          artifact: data.comparisonSheet ?? data.previewSheets?.current, kind: 'contact-sheet' })

      } catch (cause) {
        const failure = renderFailure(cause, 'PREVIEW_VIEWS_FAILED')
        return { ok: false, ...failure }
      }
    },
    presentCall: args => ({
      card: 'generic',
      title: `Render ${Array.isArray(args?.roles) ? args.roles.length : 'the standard'} views of "${args?.projectId ?? ''}"`,
      kind: 'other',
    }),
  })
}

// ---------------------------------------------------------------------------
// visual_review
// ---------------------------------------------------------------------------

function visualReview(ctx) {
  return defineTool({
    name: 'blender_visual_review',
    description:
      'Render the multi-view plan for a revision, measure it, and SHOW IT TO A VISION MODEL. The contact ' +
      'sheet is attached to this result, so you see the same image the reviewer saw. Returns three separate ' +
      'things, and keeping them separate is the point:\n' +
      '  score    — computed by the flight recorder from the pixels. Reproducible. Not an opinion.\n' +
      '  issues   — the measured problems behind that score, each with the number that caused it.\n' +
      '  reported — what the vision model says it SEES on the sheet, in its own words. The model does not ' +
      'control the score; its findings are validated against the review (an unknown view or a missing ' +
      'evidence string is discarded and listed under "rejected").\n' +
      'If the model proposed a ScenePatch, it comes back as `suggestedOperations` for you to review and ' +
      'apply with blender_scene_patch. Nothing is committed by this call. To inspect delivery cameras, provide ' +
      '`views` and an explicit saved revision: 1–4 camera/frame pairs use the saved project aspect, a 640-pixel ' +
      'long-edge budget and at most 16 samples. This preview inspection is not final-media acceptance. ' +
      'Without views, the standard role-based cameras are used and need not match the delivery cameras.',
    parameters: {
      projectId: { type: 'string', required: true, description: 'The project id.' },
      revision: { type: 'string', description: 'Revision to review. Defaults to the current one.' },
      views: { type: 'array', description: 'Explicit 1–4 saved camera/frame pairs, bounded by the Host. Requires revision; do not combine with roles, frame, width or height.',
        items: { type: 'object', additionalProperties: false, properties: {
          id: { type: 'string', required: true }, cameraId: { type: 'string', required: true }, frame: { type: 'integer', required: true },
        } } },
      expectedStoreIdentity: { type: 'string', description: 'For selected views, optional project-store identity returned by project listing; refuse if that store changed.' },
      expectedDigest: { type: 'string', description: 'For selected views, optional saved scene digest returned by the scene read; refuse if that source changed.' },
      roles: {
        type: 'array',
        items: { type: 'string' },
        description: 'Which standard views to render, in reading order. Omit for the project default.',
      },
      frame: { type: 'integer', description: 'Frame for every view. Defaults to the middle of the frame range.' },
      width: { type: 'integer', description: 'Override the preview width.' },
      height: { type: 'integer', description: 'Override the preview height.' },
    },
    output: TOOL_OUTPUT_WITH_IMAGE,
    async execute(args, exec) {
      const resolved = resolveStudio(ctx)
      if (resolved.unavailable !== undefined) return { ok: false, ...resolved.unavailable, image: null }
      try {
        const selected = args.views !== undefined
        if (!selected && (args.expectedStoreIdentity !== undefined || args.expectedDigest !== undefined)) {
          throw new BlenderError(BlenderErrorCode.SCENE_PATCH_INVALID, 'Source identity guards require an explicit selected-view review.')
        }
        if (selected && (args.revision === undefined || ['roles', 'frame', 'width', 'height'].some(key => args[key] !== undefined))) {
          throw new BlenderError(BlenderErrorCode.SCENE_PATCH_INVALID, 'Selected review needs an explicit revision and camera/frame pairs; do not mix standard view overrides.')
        }
        if (selected && typeof resolved.studio.visualReviewSelectedViews !== 'function') {
          throw new BlenderError(BlenderErrorCode.RUNTIME_UNAVAILABLE, 'This Host cannot review selected camera/frame pairs. Update or restart the Host; no default-camera review was started.')
        }
        const call = selected ? resolved.studio.visualReviewSelectedViews({ ...definedFields({ projectId: args.projectId, revision: args.revision,
          views: args.views, expectedStoreIdentity: args.expectedStoreIdentity, expectedDigest: args.expectedDigest }), consultReviewer: true, signal: exec.signal }) : resolved.studio.visualReview({
          ...definedFields({
            projectId: args.projectId,
            revision: args.revision,
            roles: args.roles,
            frame: args.frame,
            width: args.width,
            height: args.height,
          }),
          consultReviewer: true,
          signal: exec.signal,
        })
        const { data, canonicalWarnings } = await canonicalCall(call, warning)

        const sheetPath = data.sheetArtifact?.path
        const bytes = await resolved.studio.readSheetPng(args.projectId, data)
        const persisted = await persistImage(resolved.attachments, bytes, `contact-sheet-${data.revision}.png`)

        const notes = describeReviewNotes(data)
        notes.push('')
        notes.push(MEASUREMENT_GLOSSARY)
        notes.push(
          `Contact sheet: ${sheetPath ?? '(not recorded)'}` +
          `${persisted.image !== null ? ' — also attached to this result as an image.' : '.'}`,
        )
        if (persisted.note !== null) notes.push(persisted.note)

        return await imageForCallingModel(ctx, exec, {
          ok: true,
          text: renderSuccess(`Visual review of ${data.revision}: ${data.score}/100.`, data, { notes, warnings: [...(data.warnings ?? []), ...canonicalWarnings] }),
          data,
          image: persisted.image,
        })
      } catch (cause) {
        const failure = renderFailure(cause, 'VISUAL_REVIEW_FAILED')
        return { ok: false, ...failure, image: null }
      }
    },
    presentCall: args => ({ card: 'generic', title: `Review "${args?.projectId ?? ''}" visually`, kind: 'read' }),
  })
}

/**
 * The two lines that describe ONE measured issue: the finding, then the number behind it.
 *
 * Extracted (round 40) because this pair was written out TWICE — in the review's issue list and in the
 * open-issue list of `blender_visual_autofix` — and a format with two copies drifts silently: the day
 * one gains a clause, the two tools describe the same measurement differently and nothing fails. The
 * mutation run that found it is recorded in `docs/architecture-decisions.md` (D126).
 *
 * @param {{severity: string, code: string, viewId: string, objectId?: string|null, evidence: string}} issue
 * @returns {string[]} the two lines, in reading order
 */
export function describeIssueLines(issue) {
  return [
    `  [${issue.severity}] ${issue.code} in view "${issue.viewId}"${issue.objectId ? ` on "${issue.objectId}"` : ''}`,
    `      ${issue.evidence}`,
  ]
}

/**
 * The block a model reads after a review: the measurement, the measured issues, and what the vision
 * model claimed — with the claims that were DISCARDED named as such.
 *
 * Exported and pure (round 40) for the same reason `describeJobLines` is: this is the text a model
 * acts on, and the coverage reading showed every branch that needs a review WITH findings to be
 * dark, because no suite had ever composed one. A rule reachable only through a real render PLUS a
 * real model call is a rule nobody has checked.
 *
 * @param {object} data - the canonical review result
 * @returns {string[]} the note lines, in reading order
 */
export function describeReviewNotes(data) {
  const reviewerError = data.reviewer?.error
  const reviewerUnavailable = reviewerError !== null && reviewerError !== undefined
  const notes = [
    `Revision: ${data.revision}  (rendered from ${data.checkpointRevision})`,
    `Score:    ${data.score}/100 — ${data.pass ? 'PASSES' : 'does NOT pass'} the technical threshold`,
    `Artistic: ${data.artistic?.status ?? 'unassessable'} — geometry, materials, lighting and goal fit`,
    `Subject:  ${data.subjectId ?? '(none tagged)'}`,
    `Parts:    ${(data.parts ?? []).length > 0 ? data.parts.join(', ') + '  (declared subject-part: they ARE the subject, so they cannot be in its way)' : '(none declared; only the subject is judged for occlusion)'}`,
    ...(data.inputScope?.views?.length ? [`Review input scope: ${data.inputScope.mode}; preview images, not final-media acceptance.`,
      ...data.inputScope.views.map(view => `  camera ${view.cameraId}, frame ${view.frame}, ${(view.resolution || []).join('x')}, samples ${view.samples ?? 'unrecorded'}`)] : []),
    '',
    'Measured issues:',
  ]
  if (data.issues.length === 0) {
    notes.push('  (none)')
  } else {
    for (const issue of data.issues) notes.push(...describeIssueLines(issue))
  }
  notes.push('')
  if (reviewerUnavailable) {
    notes.push('The vision reviewer could NOT be consulted, so this result has the measurements and the')
    notes.push(`sheet but no second opinion: [${reviewerError.code}] ${reviewerError.message}`)
    notes.push('')
  }
  notes.push('What the vision model reported seeing on the sheet:')
  if ((data.reported ?? []).length === 0) {
    notes.push(reviewerUnavailable ? '  (no reviewer was available)' : '  (nothing that survived validation)')
  } else {
    for (const finding of data.reported) {
      notes.push(
        `  [${finding.severity}] ${finding.category} in view "${finding.viewId}"` +
        `${finding.objectId ? ` on "${finding.objectId}"` : ''} (confidence ${finding.confidence})`,
      )
      notes.push(`      ${finding.evidence}`)
    }
  }
  if ((data.rejected ?? []).length > 0) {
    notes.push('')
    notes.push(`Discarded findings (${data.rejected.length}) — they named something the review does not contain:`)
    for (const entry of data.rejected) notes.push(`  - ${entry.reason}`)
  }
  if ((data.suggestedOperations ?? []).length > 0) {
    notes.push('')
    notes.push(`The reviewer proposed ${data.suggestedOperations.length} ScenePatch operation(s); apply them with`)
    notes.push('blender_scene_patch if you agree, or run blender_visual_autofix to let the host try them.')
  }
  for (const [dimension, assessment] of Object.entries(data.artistic?.dimensions ?? {})) {
    notes.push(`Artistic ${dimension}: ${assessment.status} — ${assessment.evidence ?? 'insufficient evidence'}`)
  }
  return notes
}

/**
 * The block a model reads after `blender_visual_autofix`: what each round did, what is still open,
 * and — when the loop stopped short — the handover it must work from.
 *
 * Extracted and exported (round 40) for the same reason as `describeReviewNotes`: it is the text a
 * model acts on, it has six branches (a round with and without a new revision, a round with and
 * without a reason, rounds that saw findings, open issues, and a handover with and without tried
 * revisions), and before this extraction no suite could reach one of them without a real repair loop,
 * a real render per round, and a real model call per round.
 *
 * @param {object} data - the canonical loop result
 * @returns {string[]} the note lines, in reading order
 */
export function describeLoopNotes(data) {
  const notes = [
    `Score:    ${data.startScore} -> ${data.finalScore}  (${data.passed ? 'PASSES technical and artistic review' : 'review incomplete or needs work'})`,
    `Artistic: ${data.artistic?.status ?? 'unassessable'}`,
    `Revision: ${data.startRevision} -> ${data.finalRevision}`,
    `Rounds:   ${data.iterations} of ${data.maxIterations} used`,
    `Stopped:  ${data.stopReason}`,
    '',
    'Round log:',
  ]
  for (const round of data.rounds) {
    const detail = round.newRevision !== null ? ` -> ${round.newRevision}` : ''
    notes.push(
      `  round ${round.round}: ${round.outcome}${detail} — score ${round.score}` +
      `${round.reason !== null ? `, ${round.reason}` : ''}`,
    )
    for (const finding of round.reported ?? []) {
      notes.push(`      saw: [${finding.category}] ${finding.evidence}`)
    }
  }
  for (const [dimension, assessment] of Object.entries(data.artistic?.dimensions ?? {})) {
    notes.push(`Artistic ${dimension}: ${assessment.status} — ${assessment.evidence ?? 'insufficient evidence'}`)
  }
  if ((data.openIssues ?? []).length > 0) {
    notes.push('')
    notes.push('Still open:')
    for (const issue of data.openIssues) notes.push(...describeIssueLines(issue))
  }
  if (data.handover !== null) {
    notes.push('')
    notes.push('HUMAN/SESSION HANDOVER — the loop stopped short of passing:')
    notes.push(`  reason:   ${data.handover.reason}`)
    notes.push(`  work from: ${data.handover.revision}`)
    if ((data.handover.attemptedRevisions ?? []).length > 0) {
      notes.push(`  tried:     ${data.handover.attemptedRevisions.join(', ')} (kept in the history, not adopted)`)
    }
    notes.push('  next steps:')
    for (const suggestion of data.handover.suggestions) notes.push(`    - ${suggestion}`)
  }
  return notes
}

// ---------------------------------------------------------------------------
// visual_autofix
// ---------------------------------------------------------------------------

function visualAutofix(ctx) {
  return defineTool({
    name: 'blender_visual_autofix',
    description:
      'Run the automated visual repair loop on a revision: review, propose a ScenePatch, commit it, render ' +
      'and measure again. Keep technical improvements without artistic regression, or evidenced artistic ' +
      'improvements with no technical regression. Passing requires both the technical threshold and ' +
      'an evidenced artistic review. Stops at the iteration cap or repeated unresolved findings. ' +
      'Because it stops on its own, a handover package comes back whenever it stopped short of passing: the ' +
      'revision to work from (never a polluted one), the open issues with their measurements, and concrete ' +
      'next steps.\n\n' +
      'A round that improves neither technical nor artistic quality is rolled back — the revision stays in the history, but the ' +
      'project does not move to a worse one. Every round is reported, including the ones that failed, so you ' +
      'can see what was already tried before proposing another change yourself.\n\n' +
      MEASUREMENT_GLOSSARY,
    parameters: {
      projectId: { type: 'string', required: true, description: 'The project id.' },
      revision: { type: 'string', description: 'Revision to start from. Defaults to the current one.' },
      maxIterations: {
        type: 'integer',
        description: 'Cap on repair rounds. Defaults to the configured maximum (5, per SPEC).',
      },
      minConfidenceForAutoFix: {
        type: 'number',
        description:
          'Findings below this confidence are reported but never auto-applied. Defaults to the configured ' +
          'value (0.8). Raise it to make the loop more conservative.',
      },
    },
    output: TOOL_OUTPUT,
    async execute(args, exec) {
      const resolved = resolveStudio(ctx)
      if (resolved.unavailable !== undefined) return { ok: false, ...resolved.unavailable }
      try {
        const { data, canonicalWarnings } = await canonicalCall(resolved.studio.visualLoop({
          ...definedFields({
            projectId: args.projectId,
            revision: args.revision,
            maxIterations: args.maxIterations,
            minConfidenceForAutoFix: args.minConfidenceForAutoFix,
          }),
          signal: exec.signal,
        }), warning)
        const notes = describeLoopNotes(data)
        return {
          ok: true,
          text: renderSuccess(
            data.passed
              ? `Visual repair reached ${data.finalScore}/100 on ${data.finalRevision}.`
              : `Visual repair stopped at ${data.finalScore}/100 on ${data.finalRevision}; it needs a human decision.`,
            data,
            { notes, warnings: canonicalWarnings },
          ),
          data,
        }
      } catch (cause) {
        const failure = renderFailure(cause, 'VISUAL_AUTOFIX_FAILED')
        return { ok: false, ...failure }
      }
    },
    presentCall: args => ({
      card: 'generic',
      title: `Auto-fix visuals of "${args?.projectId ?? ''}"`,
      kind: 'edit',
    }),
  })
}
