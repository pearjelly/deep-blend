#!/usr/bin/env node
/**
 * The built-in vision reviewer: the prompt it sends, the answer it demands, and what it does when
 * the model says nothing.
 *
 * WHY THIS FILE EXISTS
 * --------------------
 * `createVisualReviewer()` is the product's own model-facing component — it is what turns "a contact
 * sheet exists" into "a second opinion about the render". Everything the score cannot say passes
 * through it, and 55 of its lines had never been executed by any suite, because the only way to reach
 * them was a real model call on a real render. The REVIEW it consumes can be built from measurements
 * (that is what `contract/visual-loop.test.mjs` does), but the CALL itself cannot.
 *
 * So the two services the reviewer resolves per call — `llm` and `attachments` — are stubs here. That
 * makes every guard reachable and deterministic, and the guards are the point:
 *
 *   - a missing `llm` or `attachments` service is a coded refusal, not a TypeError;
 *   - a model call that FAILS is reported with the provider's own message;
 *   - **an empty answer is a FAILURE, not a review with nothing to say** — the two are
 *     indistinguishable downstream (both yield zero findings), and reporting the second as the first
 *     would let a broken reviewer silently approve every scene it was shown. That is the single most
 *     valuable check in this file.
 *
 * The prompt itself is asserted too: it is the only place the product tells a vision model what it is
 * looking at, which measurements are FACTS, and which findings will be thrown away. Two of its
 * branches (a review WITH measured issues, and an answer that is not valid JSON) were dark as well.
 *
 * Run standalone: `node deepblend/tests/contract/visual-reviewer.test.mjs`
 * Run all:        `node deepblend/tests/run.mjs`
 */

import { Context } from '@deepseek-ai/cordis'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { BlenderError, BlenderErrorCode } from '@deepblend/dsh-blender-contracts'
import BlenderStudio, { StudioConfig, VISUAL_REVIEW_TOKEN_BUDGET, buildReviewerPrompt, parseReviewerAnswer } from '@deepblend/dsh-blender-host'

const results = []
function check(name, ok, detail) {
  results.push({ name, ok })
  console.log(`[${ok ? 'PASS' : 'FAIL'}] ${name}${detail !== undefined ? ` — ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : ''}`)
}

function code(name) {
  const value = BlenderErrorCode[name]
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`BlenderErrorCode.${name} is not a code this build defines — the expectation would be undefined`)
  }
  return value
}

// ---------------------------------------------------------------------------
// The host, with only the two seams the reviewer uses
// ---------------------------------------------------------------------------

const workspaceRoot = mkdtempSync(join(tmpdir(), 'deepblend-reviewer-'))
const savedImages = []
const streamed = []

/** An `llm` service whose chunks the test dictates. */
function llmService(chunks) {
  return {
    stream(input) {
      streamed.push(input)
      return (async function* generate() {
        for (const chunk of chunks) yield chunk
      })()
    },
  }
}

const attachmentsService = {
  async saveImage(input) {
    savedImages.push(input)
    return { id: 'attachment-1', mediaType: input.mediaType, name: input.name }
  },
}

function studioWith({ llm = llmService([]), attachments = attachmentsService, config = {} } = {}) {
  const ctx = new Context()
  ctx.provide('blenderRuntime', {})
  if (llm !== null) ctx.provide('llm', llm)
  if (attachments !== null) ctx.provide('attachments', attachments)
  return new BlenderStudio(ctx, StudioConfig({ workspaceRoot, projectsRoot: join(workspaceRoot, 'projects'), ...config }))
}

// ---------------------------------------------------------------------------
// The review and the sheet the reviewer is handed
// ---------------------------------------------------------------------------

const sheetPng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

const issues = [
  {
    id: 'measured-1', category: 'occlusion', code: 'SUBJECT_OCCLUDED', severity: 'critical', viewId: 'three-quarter',
    objectId: 'watch-body', evidence: 'only 0.200 of "watch-body"\'s own silhouette survives in this view',
    measurements: {}, confidence: 1, suggestedOperations: [],
  },
  {
    id: 'measured-2', category: 'exposure', code: 'FRAME_UNDEREXPOSED', severity: 'major', viewId: 'front',
    objectId: null, evidence: 'the frame reads dark against the exposure floor', measurements: {}, confidence: 1,
    suggestedOperations: [],
  },
]

const review = {
  schemaVersion: 'deepblend.visual-review/v1',
  projectId: 'watch-commercial',
  revision: 'r0002',
  digest: 'sha256:2222',
  iteration: 1,
  score: 82,
  pass: false,
  perView: [{ viewId: 'three-quarter', score: 82 }, { viewId: 'front', score: 82 }],
  issues,
  viewCount: 2,
  subjectId: 'watch-body',
  sheet: {
    path: 'revisions/r0002/contact-sheets/round-1.png',
    width: 1280, height: 720, columns: 2, rows: 1,
    placements: [{ viewId: 'three-quarter', row: 0, column: 0 }, { viewId: 'front', row: 0, column: 1 }],
  },
}

const views = [
  {
    viewId: 'three-quarter', cameraId: 'camera-main', frame: 60, purpose: 'a 45-degree reading of the subject',
    luminance: { mean: 0.4, p05: 0.1, p95: 0.8, clippedDarkFraction: 0.01, clippedBrightFraction: 0.02 },
    objects: [{ id: 'watch-body', visiblePixels: 4000, silhouettePixels: 20000, bbox: [0.2, 0.2, 0.8, 0.8], centroid: [0.5, 0.5], inFrame: true }],
  },
  {
    viewId: 'front', cameraId: 'camera-front', frame: 60,
    luminance: { mean: 0.08, p05: 0.02, p95: 0.2, clippedDarkFraction: 0.3, clippedBrightFraction: 0 },
    objects: [],
  },
]

// ---------------------------------------------------------------------------
// The prompt: the only place the product teaches the model what it is looking at
// ---------------------------------------------------------------------------

const prompt = buildReviewerPrompt(review, views)
check('the reviewer can propose generator and ordered-stack repairs while preserving existing operations',
  prompt.includes('entity.generator.set') && prompt.includes('entity.modifiers.set') &&
  prompt.includes('Preserve existing operations') && /place after boolean/i.test(prompt) &&
  prompt.includes('miterInner?:"arc"|"sharp"') && prompt.includes('omitted miterInner preserves arc') &&
  prompt.includes('does not create a smooth organic union'))
check('the prompt places every view on the sheet, by cell, so a finding can name one',
  prompt.includes('cell (row 1, column 1) = view "three-quarter", camera camera-main, frame 60 — a 45-degree reading of the subject') &&
  prompt.includes('cell (row 1, column 2) = view "front", camera camera-front, frame 60'),
  prompt.split('\n').filter(line => line.startsWith('  cell ')))
check('the prompt labels the measurements as FACTS, per view and per object',
  prompt.includes('Measurements taken from the rendered pixels (these are facts, not estimates):') &&
  prompt.includes('view "three-quarter": mean luminance 0.4, p05 0.1, p95 0.8, clipped dark 0.01, clipped bright 0.02') &&
  prompt.includes('object "watch-body": 4000 visible px of 20000 silhouette px, bbox [0.2,0.2,0.8,0.8], centroid [0.5,0.5], fully inside frame: true'))
check('a view with no tracked object contributes its luminance and nothing invented',
  prompt.includes('view "front": mean luminance 0.08') &&
  !prompt.includes('object "undefined"'))
check('the prompt tells the model that a finding naming an unknown view is DISCARDED',
  prompt.includes('A finding whose viewId is not one of the views above is DISCARDED, so name a real view.'))
check('occlusion findings identify the blocked subject and keep blockers as evidence or repair targets',
  prompt.includes('For occlusion findings, "objectId" identifies the object whose visibility is blocked, not the object blocking it.') &&
  prompt.includes('Name the blocking object in "evidence" and use its id only as the target of a repair operation.'))
check('the prompt lists the operations it may propose, and says an empty list is valid',
  prompt.includes('      camera.update {cameraId, lens?, transform?, targetEntityId?, targetPoint?}') &&
  prompt.includes('An empty list is a valid answer.'))
check('with measured issues the prompt lists them with their severity, view, object and evidence',
  prompt.includes('An automated scorer measured 2 problem(s) and scored this 82/100:') &&
  prompt.includes('  [critical] SUBJECT_OCCLUDED in view "three-quarter" on "watch-body": only 0.200 of "watch-body"\'s own silhouette survives in this view') &&
  prompt.includes('  [major] FRAME_UNDEREXPOSED in view "front": the frame reads dark against the exposure floor'),
  prompt.split('\n').filter(line => line.startsWith('  [')).slice(0, 3))
check('a clean review says "(none)" instead of printing an empty list',
  buildReviewerPrompt({ ...review, issues: [], score: 100 }, views).includes('An automated scorer measured 0 problem(s) and scored this 100/100:\n  (none)'))
// Null is intentional for nullable object ids and clearing image bindings.
const nullLines = prompt.split('\n').filter(line => /null/.test(line))
check('the prompt leaks no JavaScript value; null appears only in documented nullable fields',
  !/undefined|NaN|\[object Object\]/.test(prompt) &&
  nullLines.length === 2 && nullLines.every(line => line.includes('"objectId": "<object id or null>"') ||
    line.includes('material.images.set {materialId, images} — replace image map bindings or null to remove.')),
  nullLines)

// ---------------------------------------------------------------------------
// The parser: models wrap JSON in prose and fences even when told not to
// ---------------------------------------------------------------------------

check('parseReviewerAnswer extracts JSON out of the prose and fences a model adds anyway',
  JSON.stringify(parseReviewerAnswer('Sure! Here it is:\n```json\n{"findings":[{"category":"occlusion"}],"operations":[],"note":"moved it"}\n```\nHope that helps.')) ===
  JSON.stringify({ findings: [{ category: 'occlusion' }], operations: [], note: 'moved it' }))
check('a reply with braces that are not valid JSON yields an empty review rather than a crash',
  JSON.stringify(parseReviewerAnswer('{"findings": [ {oops} ]}')) ===
  JSON.stringify({ findings: [], operations: [], note: null }))
check('a reply with no JSON at all yields an empty review, which the loop reads as "nothing to do"',
  JSON.stringify(parseReviewerAnswer('I could not see the sheet.')) ===
  JSON.stringify({ findings: [], operations: [], note: null }))
check('a JSON reply of the wrong shape still yields arrays and a null note',
  JSON.stringify(parseReviewerAnswer('{"findings": "lots", "operations": 3, "note": 7}')) ===
  JSON.stringify({ findings: [], operations: [], note: null }))

// ---------------------------------------------------------------------------
// The call: every guard, with the two services stubbed
// ---------------------------------------------------------------------------

const reviewerRequest = { review, sheetPng, views, iteration: 1, signal: undefined }

async function refusalFrom(studio) {
  try {
    await studio.createVisualReviewer()(reviewerRequest)
    return null
  } catch (cause) {
    return cause
  }
}

const noLlm = await refusalFrom(studioWith({ llm: null }))
const noAttachments = await refusalFrom(studioWith({ attachments: null }))
check('a reviewer composed without `llm` refuses with a stable code, naming which service is missing',
  noLlm instanceof BlenderError && noLlm.code === code('RUNTIME_UNAVAILABLE') &&
  noLlm.detail?.llm === false && noLlm.detail?.attachments === true,
  noLlm?.detail ?? noLlm?.message)
check('and so does one composed without `attachments`',
  noAttachments instanceof BlenderError && noAttachments.code === code('RUNTIME_UNAVAILABLE') &&
  noAttachments.detail?.llm === true && noAttachments.detail?.attachments === false,
  noAttachments?.detail ?? noAttachments?.message)

// ---- the happy path, and what it hands the model --------------------------
savedImages.length = 0
streamed.length = 0
const answer = '{"findings":[{"category":"occlusion","viewId":"three-quarter","objectId":"watch-body","severity":"critical","confidence":0.9,"evidence":"the dial is behind the case"}],"operations":[{"op":"entity.transform.update","entityId":"watch-body","location":[0,0,0]}],"note":"moved the body forward"}'
const success = await studioWith({
  llm: llmService([
    { type: 'text-delta', text: answer.slice(0, 40) },
    { type: 'text-delta', text: answer.slice(40) },
    { type: 'usage', usage: { inputTokens: 1200, outputTokens: 300 } },
    { type: 'finish', reason: { kind: 'stop' } },
  ]),
}).createVisualReviewer()(reviewerRequest)

check('a normal answer comes back as findings, operations and a note, with the model that produced it',
  success.findings.length === 1 && success.findings[0].category === 'occlusion' &&
  success.operations.length === 1 && success.operations[0].entityId === 'watch-body' &&
  // The model reported back is the one the config named — read from the config rather than typed, for
  // the same reason the route check above is: a default that stops existing must not be what this
  // assertion is about.
  success.note === 'moved the body forward' &&
  success.model === StudioConfig({ workspaceRoot }).visualReviewModel &&
  success.provider === StudioConfig({ workspaceRoot }).visualReviewProvider,
  { findings: success.findings.length, operations: success.operations.length, note: success.note })
check('the raw answer is kept, so a review can be audited after the fact',
  success.raw === answer)
check('the sheet is persisted BEFORE the model is asked, at a name carrying the revision and the round',
  savedImages.length === 1 && savedImages[0].mediaType === 'image/png' &&
  savedImages[0].name === 'contact-sheet-r0002-r1.png' && Buffer.compare(savedImages[0].data, sheetPng) === 0,
  savedImages.map(entry => entry.name))
check('the model is sent one message holding the prompt AND the sheet, not the prompt alone',
  streamed.length === 1 && streamed[0].messages.length === 1 &&
  streamed[0].messages[0].content[0].type === 'text' &&
  streamed[0].messages[0].content[0].text === prompt &&
  streamed[0].messages[0].content[1].type === 'image' &&
  streamed[0].messages[0].content[1].attachment?.id === 'attachment-1',
  streamed[0]?.messages?.[0]?.content?.map(part => part.type))
// THE ROUTE COMES FROM CONFIG, and the assertion drives it from config rather than from the shipped
// default. MEASURED reason: this check used to name `deepseek-flash`, which the provider stopped
// serving — so it was asserting a route that could not work, and it kept passing while every review
// in the store was recording "no second opinion". A default is a value; what the reviewer must do is
// USE what it was given.
{
  const routed = await studioWith({ llm: llmService([{ type: 'text-delta', text: '{"findings":[],"operations":[],"note":null}' }, { type: 'finish', reason: { kind: 'stop' } }]), config: { visualReviewProvider: 'some-provider', visualReviewModel: 'some-vision-model', visualReviewMaxTokens: 4096 } }).createVisualReviewer()({ review, views, sheetPng, iteration: 0, signal: undefined })
  const sent = streamed[streamed.length - 1]
  check('the call carries the configured provider, model and token budget — not a default of its own',
    sent.provider === 'some-provider' && sent.model === 'some-vision-model' && sent.maxTokens === 4096 &&
    routed.model === 'some-vision-model' && routed.provider === 'some-provider',
    { provider: sent.provider, model: sent.model, maxTokens: sent.maxTokens })
}

// AND THE SHIPPED DEFAULT IS NAMED HERE, so a change to it is a visible edit rather than a silent
// one — the value itself is checked against a live catalog by `visual-review-live-probe.mjs`, which
// is the only place that can know what the provider serves today.
check('the shipped default names a model and 256K multi-image review token budget with safe bounds',
  typeof StudioConfig({ workspaceRoot }).visualReviewModel === 'string' &&
  StudioConfig({ workspaceRoot }).visualReviewModel.length > 0 &&
  StudioConfig({ workspaceRoot }).visualReviewMaxTokens === VISUAL_REVIEW_TOKEN_BUDGET.default &&
  VISUAL_REVIEW_TOKEN_BUDGET.default === 256_000 &&
  VISUAL_REVIEW_TOKEN_BUDGET.max === 393_216,
  { model: StudioConfig({ workspaceRoot }).visualReviewModel, maxTokens: StudioConfig({ workspaceRoot }).visualReviewMaxTokens })

// Safe boundary checks: non-positive, fractional or over-ceiling budgets must be rejected.
for (const invalidBudget of [0, -1, 1.5, VISUAL_REVIEW_TOKEN_BUDGET.max + 1]) {
  let rejected = false
  try { StudioConfig({ workspaceRoot, visualReviewMaxTokens: invalidBudget }) } catch { rejected = true }
  check(`rejects out-of-range visualReviewMaxTokens (${invalidBudget})`, rejected)
}
check('accepts explicit visualReviewMaxTokens within safe bounds (1 and ceiling)',
  StudioConfig({ workspaceRoot, visualReviewMaxTokens: VISUAL_REVIEW_TOKEN_BUDGET.min }).visualReviewMaxTokens === 1 &&
  StudioConfig({ workspaceRoot, visualReviewMaxTokens: VISUAL_REVIEW_TOKEN_BUDGET.max }).visualReviewMaxTokens === VISUAL_REVIEW_TOKEN_BUDGET.max)

// ---------------------------------------------------------------------------
// The route is checked BEFORE anything is spent
//
// MEASURED, and it is why this block exists: the shipped default named a model the provider had
// stopped serving, so every review ended in an HTTP 404 from inside the stream — after the sheet had
// been uploaded — and the loop recorded "no second opinion" in a note nobody read. A day of reviews
// ran that way while every suite stayed green.
// ---------------------------------------------------------------------------

/** An `llm` service that also exposes a catalog, which is what makes the pre-flight possible. */
function catalogLlm(catalog, providers = ['deepseek-official']) {
  return {
    listProviders: () => providers.map(id => ({ id, name: id })),
    listModels: async () => catalog,
    stream() {
      streamed.push({ reachedTheModel: true })
      // A real answer, because a stub that yields no text trips the empty-answer guard — which is a
      // different rule, and this block is about the route check.
      return (async function* generate() {
        yield { type: 'text-delta', text: '{"findings":[],"operations":[],"note":null}' }
        yield { type: 'finish', reason: { kind: 'stop' } }
      })()
    },
  }
}

const beforeRoute = savedImages.length

const unknownModel = await refusalFrom(studioWith({
  llm: catalogLlm([{ id: 'a-vision-model', inputModalities: ['text', 'image'] }]),
  config: { visualReviewModel: 'a-model-that-was-removed' },
}))
check('a model the provider does not serve is refused with its own code, before anything is spent',
  unknownModel instanceof BlenderError && unknownModel.code === code('VISUAL_REVIEW_MODEL_UNAVAILABLE'),
  unknownModel?.code ?? unknownModel?.message)
check('and the refusal names what the catalog DOES offer, so the reader can fix the config',
  /a-vision-model/.test(unknownModel.message) && unknownModel.detail?.models?.includes('a-vision-model'),
  unknownModel?.message)
check('nothing was uploaded and no model call was made for a route that cannot work',
  savedImages.length === beforeRoute && !streamed.some(entry => entry.reachedTheModel === true),
  { uploads: savedImages.length - beforeRoute, calls: streamed.filter(entry => entry.reachedTheModel).length })

const textOnly = await refusalFrom(studioWith({
  llm: catalogLlm([{ id: 'text-only', inputModalities: ['text'] }, { id: 'sees-images', inputModalities: ['text', 'image'] }]),
  config: { visualReviewModel: 'text-only' },
}))
check('a model that cannot see images is refused too — the quiet half of the same failure',
  textOnly instanceof BlenderError && textOnly.code === code('VISUAL_REVIEW_MODEL_UNAVAILABLE') &&
  /does not accept images/.test(textOnly.message),
  textOnly?.message)
check('and it points at the models that CAN see one',
  textOnly.detail?.imageCapable?.includes('sees-images') && /sees-images/.test(textOnly.message),
  textOnly?.detail?.imageCapable)

const wrongProvider = await refusalFrom(studioWith({
  llm: catalogLlm([{ id: 'a-vision-model', inputModalities: ['text', 'image'] }], ['some-other-provider']),
  config: { visualReviewProvider: 'deepseek-official' },
}))
check('a provider this deployment does not offer is refused, naming the ones it does',
  wrongProvider instanceof BlenderError && wrongProvider.code === code('VISUAL_REVIEW_MODEL_UNAVAILABLE') &&
  /some-other-provider/.test(wrongProvider.message),
  wrongProvider?.message)

// THE HAPPY PATH, so the refusal is not simply refusing everything.
const goodRoute = await studioWith({
  llm: catalogLlm([{ id: 'sees-images', inputModalities: ['text', 'image'] }]),
  config: { visualReviewModel: 'sees-images' },
}).createVisualReviewer()(reviewerRequest)
check('a route the catalog does serve goes through — the check is a gate, not a wall',
  goodRoute.model === 'sees-images' && streamed.some(entry => entry.reachedTheModel === true),
  goodRoute?.model)

// BEST-EFFORT BY DESIGN: a harness without a catalog still gets the model call, because the check is
// an improvement on the failure, not a replacement for the call.
const noCatalog = await studioWith({
  llm: llmService([
    { type: 'text-delta', text: '{"findings":[],"operations":[],"note":null}' },
    { type: 'finish', reason: { kind: 'stop' } },
  ]),
}).createVisualReviewer()(reviewerRequest).then(
  answer => answer,
  error => error,
)
check('a harness that exposes no catalog is not treated as a bad route',
  !(noCatalog instanceof BlenderError) && noCatalog?.model === StudioConfig({ workspaceRoot }).visualReviewModel,
  noCatalog?.code ?? noCatalog?.message ?? noCatalog?.model)

// ---- the two failures the loop must never mistake for a quiet scene -------
const errored = await refusalFrom(studioWith({
  llm: llmService([{ type: 'finish', reason: { kind: 'error', failure: { code: 'RATE_LIMIT', message: 'the provider refused the request' } } }]),
}))
check('a model call that FAILS is reported with the provider\'s own message and a stable code',
  errored instanceof BlenderError && errored.code === code('RUNTIME_UNAVAILABLE') &&
  errored.message.includes('the provider refused the request') && errored.detail?.code === 'RATE_LIMIT',
  errored?.message)

const empty = await refusalFrom(studioWith({
  llm: llmService([{ type: 'usage', usage: { inputTokens: 1200, outputTokens: VISUAL_REVIEW_TOKEN_BUDGET.default } }, { type: 'finish', reason: { kind: 'length' } }]),
}))
check('an EMPTY answer is a failure, not a review with nothing to say',
  empty instanceof BlenderError && empty.code === code('RUNTIME_UNAVAILABLE') &&
  empty.message.includes('returned an empty answer, so no review took place'),
  empty?.message)
check('and the empty-answer failure carries what the model route actually did, so it can be diagnosed',
  empty.detail?.finish === 'length' && empty.detail?.chunkCount === 2 &&
  empty.detail?.usage?.outputTokens === VISUAL_REVIEW_TOKEN_BUDGET.default && empty.message.includes('finish=length, chunks=2, types=usage/finish'),
  empty?.detail)
check('whitespace is as empty as nothing: a reply of spaces does not become an approval',
  (await refusalFrom(studioWith({ llm: llmService([{ type: 'text-delta', text: '   \n  ' }, { type: 'finish', reason: { kind: 'stop' } }]) }))) !== null)

rmSync(workspaceRoot, { recursive: true, force: true })

// ---------------------------------------------------------------------------
// Summary
// ---------------------------------------------------------------------------

const authoredContext = { project: { goal: 'Ceramic cup with a rounded handle and visible wall thickness' },
  entities: [{ id: 'cup-body', generator: { shape: 'lathe' } }], materials: [{ id: 'glaze' }] }
const contextualPrompt = buildReviewerPrompt({ ...review, sceneContext: authoredContext }, views, { revision: 'r0001' })
check('the reviewer receives the authored goal and parts, and must review artistic quality even at high technical scores',
  contextualPrompt.includes(authoredContext.project.goal) && contextualPrompt.includes('cup-body') &&
  contextualPrompt.includes('even at 100/100') && contextualPrompt.includes('"geometry"') &&
  contextualPrompt.includes('"materials"') && contextualPrompt.includes('"lighting"') && contextualPrompt.includes('"goalFit"'))
check('comparison instructions identify candidate and baseline and do not invent supplied references',
  contextualPrompt.includes('candidate r0002 (first image) with baseline r0001 (second image)') &&
  contextualPrompt.includes('Reference images have not been supplied'))
{
  const beforeImages = savedImages.length
  const baselinePng = Buffer.from(sheetPng)
  const artistic = { dimensions: { geometry: { status: 'needs_work', viewId: 'three-quarter', confidence: 0.95,
    evidence: 'The handle join has a visible sharp ridge' } } }
  const result = await studioWith({ llm: llmService([
    { type: 'text-delta', text: JSON.stringify({ findings: [], operations: [], artistic }) },
    { type: 'finish', reason: { kind: 'stop' } },
  ]) }).createVisualReviewer()({ ...reviewerRequest, baselineReview: { revision: 'r0001' }, baselineSheetPng: baselinePng })
  const content = streamed.at(-1).messages[0].content
  check('a comparison uploads both real sheets in documented order and forwards the 256K budget',
    savedImages.length === beforeImages + 2 && savedImages.at(-1).name === 'baseline-r0001.png' &&
    content.filter(part => part.type === 'image').length === 2 &&
    streamed.at(-1).maxTokens === VISUAL_REVIEW_TOKEN_BUDGET.default &&
    Buffer.compare(savedImages.at(-1).data, baselinePng) === 0)
  check('the artistic assessment survives the model response parser',
    result.artistic.dimensions.geometry.evidence === artistic.dimensions.geometry.evidence)
}

const passed = results.filter(entry => entry.ok).length
console.log(`\nVisual reviewer contract: ${passed}/${results.length} check(s) passed`)
if (passed !== results.length) {
  console.log('Failures:')
  for (const entry of results.filter(row => !row.ok)) console.log(`  - ${entry.name}`)
  process.exit(1)
}
