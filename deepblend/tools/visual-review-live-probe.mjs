#!/usr/bin/env node
/**
 * M2 live probe — a direct, host-side multimodal model call and budget check.
 *
 * WHY THIS EXISTS
 * ---------------
 * The M2 acceptance criterion "自动修复后评分提高" needs a score that is
 * measured, not asserted. So the visual review loop is owned by the HOST: it
 * renders, measures, asks the model exactly one question, validates the answer
 * against the measurements, and applies a patch. That design only works if the
 * host can make its own model call — the Agent's model call belongs to the
 * Agent loop, and a tool cannot consume its own conversation.
 *
 * This script answers that question against the REAL provider stack, not a
 * mock: real credential store, real attachment store, real `@deepseek-ai/dsh-llm`
 * runtime and the real DeepSeek adapter (or explicit `DEEPBLEND_PROBE_PROVIDER`
 * `dsh-llm-pi-ai` route). It accepts one or more rendered PNGs (e.g. candidate
 * contact sheet + baseline + reference images) to probe multi-image review
 * token budgets under `StudioConfig({}).visualReviewMaxTokens` (or an explicit
 * bounded `DEEPBLEND_PROBE_REVIEW_MAX_TOKENS` override).
 *
 * Run: node deepblend/tools/visual-review-live-probe.mjs [image1.png ...]
 *
 * Owner: DeepBlend Studio — M2
 */

import { StudioConfig, VISUAL_REVIEW_TOKEN_BUDGET } from '@deepblend/dsh-blender-host'
import { Context } from '@deepseek-ai/cordis'

import { importDsh, resolveDeploymentNodeModules, resolveDshHome } from '../tests/lib/dsh-deployment.mjs'
import { devStoreRoot } from './operator-layer.mjs'

import { existsSync, readFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const PROJECT_ROOT = resolve(import.meta.dirname, '..', '..')
const DSH_HOME = resolveDshHome()
const DEFAULT_PNG = join(
  devStoreRoot(PROJECT_ROOT), 'projects', 'watch-commercial',
  'revisions', 'r0002', 'previews', 'frame22-camera-top.png',
)
const IMAGE_PATHS = process.argv.length > 2 ? process.argv.slice(2) : [DEFAULT_PNG]

// THE PRODUCT'S OWN ROUTE, not a second copy of it. MEASURED: this probe used to name the model
// itself, so when the shipped default stopped being served the probe kept asking for the dead name —
// it reported the 404 the product was getting, and the fix to the product changed nothing here. A
// probe whose subject is "can the vision reviewer see" has to ask the same question the reviewer does.
const PROVIDER = process.env.DEEPBLEND_PROBE_PROVIDER ?? StudioConfig({}).visualReviewProvider
const MODEL = process.env.DEEPBLEND_PROBE_MODEL ?? StudioConfig({}).visualReviewModel
const REVIEW_MAX_TOKENS = process.env.DEEPBLEND_PROBE_REVIEW_MAX_TOKENS === undefined
  ? StudioConfig({}).visualReviewMaxTokens
  : Number(process.env.DEEPBLEND_PROBE_REVIEW_MAX_TOKENS)

if (
  !Number.isSafeInteger(REVIEW_MAX_TOKENS) ||
  REVIEW_MAX_TOKENS < VISUAL_REVIEW_TOKEN_BUDGET.min ||
  REVIEW_MAX_TOKENS > VISUAL_REVIEW_TOKEN_BUDGET.max
) {
  console.error(
    `DEEPBLEND_PROBE_REVIEW_MAX_TOKENS must be an integer from ${VISUAL_REVIEW_TOKEN_BUDGET.min} to ${VISUAL_REVIEW_TOKEN_BUDGET.max}.`,
  )
  process.exit(2)
}

for (const png of IMAGE_PATHS) {
  if (!existsSync(png)) {
    console.error(`No PNG at ${png}. Render a preview first, or pass valid image path(s).`)
    process.exit(2)
  }
}

const llmModule = await importDsh('dsh-llm')
const LlmRuntime = llmModule.default
const { createMessage } = llmModule
const LocalCredentialProvider = (await importDsh('dsh-credentials-local')).default
const LocalAttachmentStore = (await importDsh('dsh-attachment-local')).default

const root = new Context()
root.plugin(LocalCredentialProvider, { path: join(DSH_HOME, '.credentials.yaml'), dshHome: DSH_HOME })
root.plugin(LocalAttachmentStore, {
  dshHome: DSH_HOME,
  normalizedImageMaxBytes: 4 * 1024 * 1024,
  normalizedImageMaxPixels: 4_000_000,
})
root.plugin(LlmRuntime)

const deepSeekAuth = await importDsh('dsh-deepseek-auth')
root.plugin(deepSeekAuth.default)
const deepSeekApiKey = await importDsh('dsh-llm-deepseek-api-key')
// The API key is deliberately NOT inlined: only the credential reference is
// passed, exactly as a profile row resolves it from `.credentials.yaml` or env.
root.plugin(
  { apply: deepSeekApiKey.apply, inject: deepSeekApiKey.inject, Config: deepSeekApiKey.Config },
  { apiKeyEnv: 'DEEPSEEK_API_KEY' },
)

if (PROVIDER !== 'deepseek-official') {
  const profile = process.env.DEEPBLEND_PROBE_PROFILE ?? 'web'
  if (!/^[a-z0-9-]+$/.test(profile)) {
    console.error('Invalid DEEPBLEND_PROBE_PROFILE name.')
    process.exit(2)
  }
  const yaml = await import(pathToFileURL(join(resolveDeploymentNodeModules(), 'js-yaml', 'index.js')).href)
  const rows = yaml.load(readFileSync(join(DSH_HOME, 'profiles', profile, 'cordis.patch.yml'), 'utf8'))
  const adapter = Array.isArray(rows) && rows.find(row => row.id === 'llm-pi-ai' && row.config?.providers?.[PROVIDER])
  if (!adapter) {
    console.error(`Requested probe provider "${PROVIDER}" has no configured llm-pi-ai adapter in profile "${profile}".`)
    process.exit(2)
  }
  const pi = await importDsh('dsh-llm-pi-ai')
  root.plugin({ apply: pi.apply, inject: pi.inject, Config: pi.Config }, adapter.config)
}

await new Promise(settle => setTimeout(settle, 400))

const llm = root.get('llm')
const attachments = root.get('attachments')
if (llm === undefined || attachments === undefined) {
  console.error('llm or attachments service did not mount')
  process.exit(2)
}

console.log('providers:', JSON.stringify(llm.listProviders()))
const catalog = await llm.listModels(PROVIDER)
console.log('catalog:', JSON.stringify(catalog.map(m => ({ id: m.id, modalities: m.inputModalities }))))
const info = await llm.resolveModelInfo(PROVIDER, MODEL)
console.log('resolved route:', JSON.stringify({
  provider: PROVIDER, model: info.id, name: info.name,
  inputModalities: info.inputModalities, context: info.context,
  configuredMaxTokens: REVIEW_MAX_TOKENS,
  imageCount: IMAGE_PATHS.length,
}))

const content = [
  {
    type: 'text',
    text: IMAGE_PATHS.length === 1
      ? 'This is a rendered preview frame of a 3D scene. Answer in one short line, no preamble: ' +
        'what object is shown, what colour is its main body, and roughly where does it sit in the frame?'
      : `These are ${IMAGE_PATHS.length} rendered preview/reference images of a 3D scene. Answer in one short line per image, no preamble: ` +
        'what object is shown, what colour is its main body, and how do the images compare?',
  },
]

for (const [index, png] of IMAGE_PATHS.entries()) {
  const bytes = readFileSync(png)
  const ref = await attachments.saveImage({
    data: bytes,
    mediaType: 'image/png',
    name: `probe-${index + 1}-${basename(png)}`,
  })
  console.log(`saved attachment[${index}]:`, JSON.stringify(ref))
  const request = await attachments.readImageRequest(ref, { maxPixels: 640_000, maxBytes: 1024 * 1024 })
  console.log(`request version[${index}]:`, JSON.stringify({
    variantId: String(request.variantId), mediaType: request.mediaType, bytes: request.bytes,
    width: request.width, height: request.height,
  }))
  content.push({ type: 'image', attachment: ref })
}

const message = createMessage({ role: 'user', content })

const started = Date.now()
const chunks = []
for await (const chunk of llm.stream({
  provider: PROVIDER,
  model: MODEL,
  messages: [message],
  maxTokens: REVIEW_MAX_TOKENS,
})) {
  chunks.push(chunk)
}
const finish = chunks.find(chunk => chunk.type === 'finish')
const usage = chunks.find(chunk => chunk.type === 'usage')?.usage ?? null
const text = chunks.filter(chunk => chunk.type === 'text-delta').map(chunk => chunk.text).join('')
const reasoningTokens = usage?.reasoningTokens ?? null
const outputTokens = usage?.outputTokens ?? null

console.log('elapsedMs:', Date.now() - started)
console.log('finish:', JSON.stringify(finish?.reason ?? null))
console.log('usage:', JSON.stringify(usage))
console.log('budgetSummary:', JSON.stringify({
  configuredMaxTokens: REVIEW_MAX_TOKENS,
  budgetCeiling: VISUAL_REVIEW_TOKEN_BUDGET.max,
  imageCount: IMAGE_PATHS.length,
  inputTokens: usage?.inputTokens ?? null,
  outputTokens,
  reasoningTokens,
  budgetRemaining: typeof outputTokens === 'number' ? REVIEW_MAX_TOKENS - outputTokens : null,
  emptyAnswer: text.trim().length === 0,
}))
console.log('MODEL SAID:')
console.log(text)
if (text.trim().length === 0) process.exit(1)
process.exit(0)
