import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import sharp from 'sharp'

import {
  HOST_API_VERSION,
  validatePosterSpec,
} from '@deepblend/dsh-blender-contracts'
import BlenderStudio, { StudioConfig } from '@deepblend/dsh-blender-host'
import { composePosterImage } from '../../../packages/deepblend/host/lib/poster-composer.js'
import { loadClientBundle } from '../lib/client-bundle.mjs'
import { ownerHttpContext } from '../lib/http-owner.mjs'
import { composeToolPlane } from '../lib/tool-plane-harness.mjs'

const core = loadClientBundle().exports.workbench
const nodes = tree => [tree, ...(tree?.children || []).flatMap(nodes)].filter(value => value && typeof value === 'object')

function srgbToLinear(channel) {
  const v = channel / 255
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
}

function relativeLuminance(r, g, b) {
  return 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b)
}

function wcagContrast(rgb1, rgb2) {
  const l1 = relativeLuminance(...rgb1)
  const l2 = relativeLuminance(...rgb2)
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
}

function hexRgb(hex) {
  const clean = hex.replace('#', '')
  const full = clean.length === 3 ? clean.split('').map(c => c + c).join('') : clean
  const n = Number.parseInt(full, 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

async function stripTextAndMeasure({ sourceBuffer, result, imageFit = 'cover' }) {
  // Remove text/tspan elements from the exact generated SVG to produce a zero-drift scrim reference.
  const scrimOnlySvg = result.svgText.replace(/<text\b[\s\S]*?<\/text>/g, '')
  const bgRgb = hexRgb(result.resolvedTheme.backgroundColor)
  const fitted = await sharp(sourceBuffer)
    .ensureAlpha()
    .resize(result.width, result.height, {
      fit: imageFit,
      position: 'centre',
      background: { r: bgRgb[0], g: bgRgb[1], b: bgRgb[2], alpha: imageFit === 'contain' ? 1 : 0 },
    })
    .png()
    .toBuffer()
  const scrimRef = await sharp({
    create: { width: result.width, height: result.height, channels: 4, background: { r: bgRgb[0], g: bgRgb[1], b: bgRgb[2], alpha: 1 } },
  })
    .composite([
      { input: fitted, top: 0, left: 0 },
      { input: Buffer.from(scrimOnlySvg, 'utf8'), top: 0, left: 0 },
    ])
    .raw()
    .toBuffer({ resolveWithObject: true })
  const composed = await sharp(result.pngBuffer).ensureAlpha().raw().toBuffer({ resolveWithObject: true })

  const { width, height, channels } = composed.info
  const p = composed.data
  const s = scrimRef.data

  const changedRows = []
  for (let y = 0; y < height; y++) {
    let minX = width
    let maxX = -1
    let count = 0
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * channels
      const d = Math.max(Math.abs(p[idx] - s[idx]), Math.abs(p[idx + 1] - s[idx + 1]), Math.abs(p[idx + 2] - s[idx + 2]))
      if (d > 18) {
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        count += 1
      }
    }
    if (count > 0) changedRows.push({ y, minX, maxX, count })
  }

  const bands = []
  for (const row of changedRows) {
    const last = bands.at(-1)
    if (!last || row.y > last.y1 + 12) {
      bands.push({ x0: row.minX, y0: row.y, x1: row.maxX, y1: row.y, pixels: row.count })
    } else {
      last.y1 = row.y
      last.x0 = Math.min(last.x0, row.minX)
      last.x1 = Math.max(last.x1, row.maxX)
      last.pixels += row.count
    }
  }

  const measureBand = (band, fgHex) => {
    const fg = hexRgb(fgHex)
    const contrasts = []
    for (let y = band.y0; y <= band.y1; y += 2) {
      for (let x = band.x0; x <= band.x1; x += 2) {
        const idx = (y * width + x) * channels
        const d = Math.max(Math.abs(p[idx] - s[idx]), Math.abs(p[idx + 1] - s[idx + 1]), Math.abs(p[idx + 2] - s[idx + 2]))
        if (d > 18) contrasts.push(wcagContrast(fg, [s[idx], s[idx + 1], s[idx + 2]]))
      }
    }
    contrasts.sort((a, b) => a - b)
    return {
      bbox: [band.x0, band.y0, band.x1, band.y1],
      min: contrasts[0] ?? null,
      median: contrasts[Math.floor(contrasts.length / 2)] ?? null,
      below3: contrasts.filter(v => v < 3).length,
      below45: contrasts.filter(v => v < 4.5).length,
    }
  }

  return { bands, measureBand }
}

async function makeBrightPatchSource(width, height, bg, patch, patchRect) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    <rect x="0" y="0" width="${width}" height="${height}" fill="${bg}"/>
    <rect x="${patchRect.x}" y="${patchRect.y}" width="${patchRect.w}" height="${patchRect.h}" fill="${patch}"/>
  </svg>`
  return sharp(Buffer.from(svg)).png().toBuffer()
}

test('adaptive local scrim raises contrast over bright title patch while keeping dark-studio default gentle', async () => {
  // Mirror speaker-ui failure: mostly dark studio frame with a bright porcelain rectangle under eyebrow/headline.
  const brightPatchSource = await makeBrightPatchSource(
    2560,
    1440,
    '#1A1E24',
    '#ECE6DA',
    { x: 0, y: 110, w: 1200, h: 360 },
  )

  // Both 16:9 (no crop) and 3:4 (57.8% horizontal crop) with eyebrow + headline.
  const res16x9 = await composePosterImage({
    sourceBuffer: brightPatchSource,
    request: {
      sizePreset: 'poster-16x9',
      template: 'product-hero',
      eyebrow: 'DEEPBLEND STUDIO',
      headline: 'Studio Sound',
    },
  })
  assert.equal(res16x9.resolvedTheme.resolvedMode, 'dark')
  assert.equal(res16x9.diagnostics.adaptiveTopBoosted, true)
  assert.equal(res16x9.warnings.length, 0, JSON.stringify(res16x9.warnings))

  const m16 = await stripTextAndMeasure({ sourceBuffer: brightPatchSource, result: res16x9, imageFit: 'cover' })
  assert.ok(m16.bands.length >= 2, `expected eyebrow + headline bands, got ${m16.bands.length}`)
  const eb16 = m16.measureBand(m16.bands[0], res16x9.resolvedTheme.accentColor)
  const hl16 = m16.measureBand(m16.bands[1], res16x9.resolvedTheme.textColor)
  assert.ok(eb16.min >= 4.5, `eyebrow min contrast ${eb16.min} < 4.5`)
  assert.ok(hl16.min >= 4.5, `headline min contrast ${hl16.min} < 4.5`)

  // Pure white patch behind dark-text light mode (symmetric check: dark patch inside bright studio frame).
  const darkPatchLightSource = await makeBrightPatchSource(
    1800,
    2400,
    '#F2EFE9',
    '#181A1F',
    { x: 80, y: 150, w: 900, h: 320 },
  )
  const resLight = await composePosterImage({
    sourceBuffer: darkPatchLightSource,
    request: {
      sizePreset: 'poster-3x4',
      template: 'product-hero',
      theme: { mode: 'light' },
      eyebrow: 'STUDIO EDITION',
      headline: 'Room Sound',
    },
  })
  assert.equal(resLight.resolvedTheme.resolvedMode, 'light')
  assert.equal(resLight.diagnostics.adaptiveTopBoosted, true)
  const mLight = await stripTextAndMeasure({ sourceBuffer: darkPatchLightSource, result: resLight, imageFit: 'cover' })
  assert.ok(mLight.bands.length >= 2)
  const hlLight = mLight.measureBand(mLight.bands[1], resLight.resolvedTheme.textColor)
  assert.ok(hlLight.min >= 4.5, `light mode headline min contrast ${hlLight.min} < 4.5`)

  // Uniform dark frame does NOT unnecessarily boost top scrim.
  const darkOnly = await sharp({
    create: { width: 1800, height: 2400, channels: 4, background: { r: 22, g: 24, b: 30, alpha: 1 } },
  }).png().toBuffer()
  const resDark = await composePosterImage({
    sourceBuffer: darkOnly,
    request: { sizePreset: 'poster-3x4', template: 'product-hero', headline: '暖光' },
  })
  assert.equal(resDark.diagnostics.adaptiveTopBoosted, false)
  assert.equal(resDark.warnings.length, 0)

  // Editorial-minimal and social-vertical also adapt over bright top patches.
  for (const template of ['editorial-minimal', 'social-vertical']) {
    const res = await composePosterImage({
      sourceBuffer: brightPatchSource,
      request: { sizePreset: 'poster-16x9', template, headline: 'Studio Sound' },
    })
    assert.equal(res.diagnostics.adaptiveTopBoosted, true, `${template} should boost top scrim`)
    const m = await stripTextAndMeasure({ sourceBuffer: brightPatchSource, result: res, imageFit: 'cover' })
    const hl = m.measureBand(m.bands[0], res.resolvedTheme.textColor)
    assert.ok(hl.min >= 3.0, `${template} headline contrast ${hl.min} < 3.0`)
  }
})

test('explicit scrimOpacity, mode, colors and crop warnings behave deterministically without mutating PosterSpec v1', async () => {
  const brightPatchSource = await makeBrightPatchSource(
    2560,
    1440,
    '#1A1E24',
    '#ECE6DA',
    { x: 0, y: 110, w: 2560, h: 420 },
  )

  // Explicit scrimOpacity: 0 MUST be preserved (no silent override) and emit POSTER_TEXT_CONTRAST_LOW.
  const zeroScrim = await composePosterImage({
    sourceBuffer: brightPatchSource,
    request: {
      sizePreset: 'poster-3x4',
      template: 'product-hero',
      eyebrow: 'EXPLICIT',
      headline: 'Studio Sound',
      theme: { mode: 'dark', scrimOpacity: 0, textColor: '#F7F6F2', accentColor: '#EAB308' },
      layout: { imageFit: 'cover' },
    },
  })
  assert.equal(zeroScrim.resolvedTheme.scrimOpacity, 0)
  assert.equal(zeroScrim.resolvedTheme.textColor, '#F7F6F2')
  assert.equal(zeroScrim.resolvedTheme.accentColor, '#EAB308')
  assert.equal(zeroScrim.diagnostics.adaptiveTopBoosted, false)
  assert.ok(zeroScrim.svgText.includes('stop-opacity="0.00"'))
  const cropWarn = zeroScrim.warnings.find(w => w.code === 'POSTER_IMAGE_CROP_HIGH')
  assert.ok(cropWarn, 'cover 16:9 -> 3:4 must emit POSTER_IMAGE_CROP_HIGH')
  assert.equal(cropWarn.axis, 'horizontal')
  assert.equal(cropWarn.croppedPercent, 57.8)
  assert.ok(zeroScrim.warnings.some(w => w.code === 'POSTER_TEXT_CONTRAST_LOW'), 'explicit zero scrim over bright patch must warn low contrast')

  // Explicit imageFit: contain emits zero crop warning.
  const contained = await composePosterImage({
    sourceBuffer: brightPatchSource,
    request: {
      sizePreset: 'poster-3x4',
      template: 'product-hero',
      headline: 'Studio Sound',
      layout: { imageFit: 'contain' },
    },
  })
  assert.equal(contained.warnings.some(w => w.code === 'POSTER_IMAGE_CROP_HIGH'), false)
  assert.equal(contained.diagnostics.crop.croppedPercent, 0)

  // Persisted PosterSpec v1 through Host + tool plane passes strict schema and prints warnings in tool text.
  const workspaceRoot = mkdtempSync(join(tmpdir(), 'poster-quality-host-'))
  try {
    const studio = new BlenderStudio(ownerHttpContext(), StudioConfig({
      workspaceRoot, projectsRoot: join(workspaceRoot, 'projects'), reconcileOnStart: false,
    }))
    const sceneSpec = JSON.parse(readFileSync(new URL('../../fixtures/product-turntable/scene-spec.json', import.meta.url), 'utf8'))
    const created = await studio.transactions.createProject({ title: 'Warn Demo', sceneSpec, saveCheckpoint: false })
    const projectId = created.projectId
    const revision = created.revision.revision
    const projectDir = studio.store.projectDirectory(projectId)
    const previewRel = `revisions/${revision}/previews/wide.png`
    mkdirSync(dirname(join(projectDir, previewRel)), { recursive: true })
    writeFileSync(join(projectDir, previewRel), brightPatchSource)
    const { sha256 } = await import('@deepblend/dsh-blender-contracts')
    const manifest = studio.store.readRevisionManifest(projectId, revision)
    manifest.previews = [{
      kind: 'preview', path: previewRel, mime: 'image/png', width: 2560, height: 1440,
      bytes: brightPatchSource.length, sha256: sha256(brightPatchSource), cameraId: 'camera-main', frame: 1,
      sourceRevision: revision, sourceDigest: manifest.digest,
    }]
    writeFileSync(join(projectDir, `revisions/${revision}/revision-manifest.json`), `${JSON.stringify(manifest, null, 2)}\n`)

    const plane = await composeToolPlane({
      studio,
      services: {
        attachments: {
          async saveImage(input) {
            return { attachmentId: 'att-warn', mediaType: 'image/png', bytes: input.data.byteLength, width: 1800, height: 2400, name: input.name }
          },
        },
      },
      label: 'poster-quality-tool-warnings',
      expectAtLeast: 21,
    })
    const out = await plane.registered.get('blender_poster_compose').execute({
      projectId,
      revision,
      sourcePath: previewRel,
      posterId: 'warn-crop-3x4',
      template: 'product-hero',
      sizePreset: 'poster-3x4',
      headline: 'Studio Sound',
      theme: { mode: 'dark', scrimOpacity: 0.1 },
    }, {})
    assert.equal(out.ok, true)
    assert.ok(out.data.warnings.some(w => w.code === 'POSTER_IMAGE_CROP_HIGH'))
    assert.ok(out.data.warnings.some(w => w.code === 'POSTER_TEXT_CONTRAST_LOW'))
    assert.match(out.text, /POSTER_IMAGE_CROP_HIGH/)
    assert.match(out.text, /POSTER_TEXT_CONTRAST_LOW/)
    const diskSpec = JSON.parse(readFileSync(join(projectDir, `revisions/${revision}/posters/warn-crop-3x4.json`), 'utf8'))
    assert.equal(validatePosterSpec(diskSpec).ok, true, JSON.stringify(validatePosterSpec(diskSpec).errors))
    assert.equal('warnings' in diskSpec, false)
    assert.equal('diagnostics' in diskSpec, false)
    studio.editableSnapshots.dispose()
  } finally {
    rmSync(workspaceRoot, { recursive: true, force: true })
  }
})

test('CJK, accented Latin eyebrow/headline and descender footer stay strictly within declared safeMargin', async () => {
  const darkSource = await sharp({
    create: { width: 1800, height: 2400, channels: 4, background: { r: 20, g: 24, b: 30, alpha: 1 } },
  }).png().toBuffer()

  const cases = [
    { sizePreset: 'poster-3x4', template: 'product-hero', eyebrow: null, headline: '暖光', footer: 'Pearjelly gjpqy' },
    { sizePreset: 'poster-16x9', template: 'product-hero', eyebrow: null, headline: '夜读', footer: 'Pearjelly gjpqy' },
    { sizePreset: 'poster-3x4', template: 'product-hero', eyebrow: 'DEEPBLEND STUDIO', headline: 'Élan Studio', footer: 'Design gjpqy' },
    { sizePreset: 'poster-16x9', template: 'product-hero', eyebrow: 'DEEPBLEND STUDIO', headline: '暖光 · Élan', footer: 'Design gjpqy' },
    { sizePreset: 'poster-3x4', template: 'editorial-minimal', eyebrow: 'ARCHIVE 2026', headline: '暖光夜读', footer: 'Studio gjpqy' },
    { sizePreset: 'poster-3x4', template: 'social-vertical', eyebrow: 'NEW DROP', headline: 'Élan Sound', footer: 'Studio gjpqy' },
  ]

  for (const cfg of cases) {
    const safeMargin = 0.065
    const result = await composePosterImage({
      sourceBuffer: darkSource,
      request: { ...cfg, layout: { safeMargin } },
    })
    const padX = Math.round(result.width * safeMargin)
    const padY = Math.round(result.height * safeMargin)
    const { bands } = await stripTextAndMeasure({ sourceBuffer: darkSource, result })
    assert.ok(bands.length >= 2, `${cfg.template}/${cfg.sizePreset}/${cfg.headline}: expected top + footer bands`)
    const topMost = Math.min(...bands.map(b => b.y0))
    const leftMost = Math.min(...bands.map(b => b.x0))
    const rightMost = Math.max(...bands.map(b => b.x1))
    const bottomMost = Math.max(...bands.map(b => b.y1))
    assert.ok(topMost >= padY, `${cfg.template}/${cfg.sizePreset}/${cfg.headline}: topMost ${topMost} < safeMarginY ${padY}`)
    assert.ok(leftMost >= padX, `${cfg.template}/${cfg.sizePreset}/${cfg.headline}: leftMost ${leftMost} < safeMarginX ${padX}`)
    assert.ok(rightMost <= result.width - padX, `${cfg.template}/${cfg.sizePreset}/${cfg.headline}: rightMost ${rightMost} > ${result.width - padX}`)
    assert.ok(bottomMost <= result.height - padY, `${cfg.template}/${cfg.sizePreset}/${cfg.headline}: bottomMost ${bottomMost} > ${result.height - padY}`)
  }
})

test('workbench Poster Studio aligns defaults, exposes layout/scrim controls, shows live crop warning and preserves custom save-as settings', async t => {
  const storeIdentity = 'a'.repeat(64)
  const posterCalls = []
  const fakeWarnings = [{ code: 'POSTER_IMAGE_CROP_HIGH', message: 'cover crops 57.8% width' }]
  const makeResp = body => ({
    posterId: body.posterId || `p-${posterCalls.length}`,
    revision: 'r0001',
    template: body.template || 'product-hero',
    sizePreset: body.sizePreset || 'poster-3x4',
    width: body.sizePreset === 'poster-16x9' ? 2560 : 1800,
    height: body.sizePreset === 'poster-16x9' ? 1440 : 2400,
    path: `revisions/r0001/posters/${body.posterId || `p-${posterCalls.length}`}.png`,
    sha256: 'b'.repeat(64),
    bytes: 4096,
    specDigest: 'c'.repeat(64),
    source: { kind: 'render-frame', renderJobId: 'render-0001', frame: 1, cameraId: 'hero', width: 2560, height: 1440 },
    content: { headline: body.headline, eyebrow: body.eyebrow ?? null, badges: body.badges ?? [], specs: [], footer: body.footer ?? null },
    theme: {
      mode: body.theme?.mode || 'auto',
      resolvedMode: 'dark',
      accentColor: body.theme?.accentColor || '#D4A853',
      textColor: '#F7F6F2',
      backgroundColor: '#0E1117',
      scrimOpacity: body.theme?.scrimOpacity ?? 0.62,
    },
    layout: {
      align: 'left',
      imageFit: body.layout?.imageFit || 'cover',
      safeMargin: body.layout?.safeMargin ?? 0.065,
      showSafeGuides: body.layout?.showSafeGuides === true,
    },
  })

  const fetch = async (input, init = {}) => {
    const url = String(input)
    const method = init.method || 'GET'
    const body = init.body ? JSON.parse(init.body) : null
    const okJson = payload => ({ ok: true, status: 200, json: async () => payload, text: async () => JSON.stringify(payload) })
    if (url.startsWith('/deepblend/state')) {
      return okJson({
        ok: true,
        route: 'state',
        hostApiVersion: HOST_API_VERSION,
        projectsRoot: '/tmp/poster-ui-quality',
        storeIdentity,
        editableSnapshotProtocol: 1,
        editableSnapshotAvailability: { available: true },
        snapshotPosterSelectionSupported: true,
        posterComposeSupported: true,
        projects: [{ projectId: 'demo', title: 'Demo' }],
        selected: {
          project: { projectId: 'demo', title: 'Demo' },
          currentRevision: 'r0001',
          revisions: [{ revision: 'r0001', isCurrent: true }],
          posters: [],
          jobs: [],
          unfinishedJobs: [],
        },
      })
    }
    if (url.includes('/jobs')) {
      return okJson({
        ok: true,
        route: 'project.jobs',
        jobs: [{
          jobId: 'render-0001',
          revisionId: 'r0001',
          cameraId: 'hero',
          status: 'completed',
          deliveryKind: 'still',
          renderConfig: { resolution: [2560, 1440] },
          delivery: { kind: 'still', verified: true, image: { frame: 1, width: 2560, height: 1440, bytes: 1234, sha256: 'd'.repeat(64) } },
          frameStart: 1,
          frameEnd: 1,
          progress: { percent: 100, missing: 0, corrupt: 0 },
        }],
        unfinished: [],
      })
    }
    if (url.includes('/previews')) {
      return okJson({ ok: true, route: 'project.previews', artifactBase: '/deepblend/artifacts/demo/', previews: { projectId: 'demo', revisions: [] } })
    }
    if (method === 'POST' && url.endsWith('/posters')) {
      posterCalls.push(body)
      return okJson({
        ok: true,
        route: 'project.posters.compose',
        projectId: 'demo',
        revision: 'r0001',
        poster: makeResp(body),
        warnings: body.layout?.imageFit === 'cover' && body.sizePreset === 'poster-3x4' ? fakeWarnings : [],
      })
    }
    throw new Error(`Unexpected fetch ${method} ${url}`)
  }

  const store = core.createWorkbenchStore({ fetch, pollLiveMs: 100000, pollIdleMs: 100000 })
  store.start()
  t.after(() => store.stop())
  const deadline = Date.now() + 2000
  while ((store.getState().status !== 'ok' || store.getState().jobs.length === 0) && Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 5))
  }

  // Unified defaults: empty eyebrow, empty accentColor, blank scrimOpacity (auto), cover, 0.065, guides off.
  const initialDraft = core.poster.draftFor(store.getState())
  assert.equal(initialDraft.eyebrow, '')
  assert.equal(initialDraft.accentColor, '')
  assert.equal(initialDraft.scrimOpacity, '')
  assert.equal(initialDraft.imageFit, 'cover')
  assert.equal(initialDraft.safeMargin, '0.065')
  assert.equal(initialDraft.showSafeGuides, false)

  store.actions.setView('jobs')
  const sources = core.poster.sourcesFor(store.getState(), 'r0001')
  store.actions.setPosterField('sourceKey', sources[0].key)
  store.actions.setPosterField('sizePreset', 'poster-3x4')
  store.actions.setPosterField('template', 'product-hero')
  store.actions.setPosterField('headline', 'Studio Sound')

  // Live crop warning shows for 16:9 -> 3:4 cover fit and exposes all four controls.
  let tree = core.renderView({ state: store.getState(), actions: store.actions })
  assert.ok(nodes(tree).find(n => n.props?.['data-poster-crop-warning'] === 'high'))
  assert.ok(nodes(tree).find(n => n.props?.['data-field'] === 'poster-image-fit'))
  assert.ok(nodes(tree).find(n => n.props?.['data-field'] === 'poster-safe-margin'))
  assert.ok(nodes(tree).find(n => n.props?.['data-field'] === 'poster-scrim-opacity'))
  assert.ok(nodes(tree).find(n => n.props?.['data-field'] === 'poster-show-safe-guides'))

  // Compose under cover with blank scrimOpacity -> omits eyebrow/accentColor/scrimOpacity, surfaces Host warning.
  await store.actions.composePoster()
  assert.equal(posterCalls[0].eyebrow, undefined)
  assert.equal(posterCalls[0].theme.accentColor, undefined)
  assert.equal(posterCalls[0].theme.scrimOpacity, undefined)
  assert.deepEqual(posterCalls[0].layout, { imageFit: 'cover', safeMargin: 0.065, showSafeGuides: false })
  tree = core.renderView({ state: store.getState(), actions: store.actions })
  const noticeNode = nodes(tree).find(n => typeof n.children?.[0] === 'string' && n.children[0].includes('POSTER_IMAGE_CROP_HIGH'))
  assert.ok(noticeNode, 'Host warning must surface in Poster Studio notice')

  // Click quick "Switch to contain" button -> warning clears and next request sends contain + explicit scrim/guides.
  const useContainBtn = nodes(tree).find(n => n.props?.['data-action'] === 'poster-use-contain')
  assert.ok(useContainBtn)
  useContainBtn.props.onClick()
  store.actions.setPosterField('scrimOpacity', '0.35')
  store.actions.setPosterField('safeMargin', '0.08')
  store.actions.setPosterField('showSafeGuides', true)
  tree = core.renderView({ state: store.getState(), actions: store.actions })
  assert.equal(nodes(tree).find(n => n.props?.['data-poster-crop-warning']), undefined)
  await store.actions.composePoster()
  assert.equal(posterCalls[1].theme.scrimOpacity, 0.35)
  assert.deepEqual(posterCalls[1].layout, { imageFit: 'contain', safeMargin: 0.08, showSafeGuides: true })

  // saveAsPosterCopy preserves custom scrim (0.35 != 0.62) and layout fields; resets default 0.62 back to auto ('').
  store.actions.saveAsPosterCopy(store.getState().posters[0])
  const copiedCustom = core.poster.draftFor(store.getState())
  assert.equal(copiedCustom.scrimOpacity, '0.35')
  assert.equal(copiedCustom.imageFit, 'contain')
  assert.equal(copiedCustom.safeMargin, '0.08')
  assert.equal(copiedCustom.showSafeGuides, true)

  const oldDefaultPoster = { ...store.getState().posters[0], theme: { ...store.getState().posters[0].theme, scrimOpacity: 0.62 } }
  store.actions.saveAsPosterCopy(oldDefaultPoster)
  assert.equal(core.poster.draftFor(store.getState()).scrimOpacity, '')
})
