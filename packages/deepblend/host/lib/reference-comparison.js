/** Side-by-side Reference vs Render comparison PNG composer backed by sharp + SVG. */
import { createHash } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import {
  BlenderError,
  BlenderErrorCode,
  REFERENCE_COMPARISON_VERSION,
  computeReferenceComparisonLayout,
} from '@deepblend/dsh-blender-contracts'
import { ASSET_LIBRARY_LIMITS } from './asset-library.js'

const ESCAPED = Object.freeze({
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&apos;',
})

export function escapeComparisonXml(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ESCAPED[ch])
}

function truncateLabel(value, maxChars = 48) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim()
  if (text.length <= maxChars) return text
  return `${text.slice(0, Math.max(1, maxChars - 3))}...`
}

function effectiveDimensions(metadata) {
  const swapped = (metadata.orientation ?? 1) >= 5
  return {
    width: swapped ? metadata.height : metadata.width,
    height: swapped ? metadata.width : metadata.height,
  }
}

async function decodeAndResizePanel(sharp, path, fitBox, label, signal) {
  signal?.throwIfAborted()
  const source = sharp(path, {
    failOn: 'warning',
    limitInputPixels: ASSET_LIBRARY_LIMITS.maxImagePixels,
    sequentialRead: true,
  })
  source.on('error', () => {})
  const abort = () => source.destroy(signal.reason instanceof Error ? signal.reason : new Error(`${label} decode cancelled.`))
  signal?.addEventListener('abort', abort, { once: true })
  try {
    const metadata = await source.metadata()
    if (!Number.isInteger(metadata.width) || !Number.isInteger(metadata.height) || metadata.width < 1 || metadata.height < 1) {
      throw new BlenderError(BlenderErrorCode.ASSET_CONTENT_MISMATCH, `The ${label} image has invalid dimensions.`)
    }
    const oriented = effectiveDimensions(metadata)
    signal?.throwIfAborted()
    const buffer = await source
      .rotate()
      .resize(fitBox.width, fitBox.height, { fit: 'fill' })
      .png()
      .toBuffer()
    return { buffer, oriented }
  } catch (cause) {
    signal?.throwIfAborted()
    if (cause instanceof BlenderError) throw cause
    throw new BlenderError(BlenderErrorCode.ASSET_CONTENT_MISMATCH, `The ${label} image could not be decoded for comparison.`, { cause })
  } finally {
    signal?.removeEventListener('abort', abort)
  }
}

async function inspectImageDimensions(sharp, path, label, signal) {
  signal?.throwIfAborted()
  const source = sharp(path, {
    failOn: 'warning',
    limitInputPixels: ASSET_LIBRARY_LIMITS.maxImagePixels,
    sequentialRead: true,
  })
  source.on('error', () => {})
  const abort = () => source.destroy(signal.reason instanceof Error ? signal.reason : new Error(`${label} metadata cancelled.`))
  signal?.addEventListener('abort', abort, { once: true })
  try {
    const metadata = await source.metadata()
    if (!Number.isInteger(metadata.width) || !Number.isInteger(metadata.height) || metadata.width < 1 || metadata.height < 1) {
      throw new BlenderError(BlenderErrorCode.ASSET_CONTENT_MISMATCH, `The ${label} image has invalid dimensions.`)
    }
    return effectiveDimensions(metadata)
  } catch (cause) {
    signal?.throwIfAborted()
    if (cause instanceof BlenderError) throw cause
    throw new BlenderError(BlenderErrorCode.ASSET_CONTENT_MISMATCH, `The ${label} image metadata could not be read.`, { cause })
  } finally {
    signal?.removeEventListener('abort', abort)
  }
}

function buildChromeSvg(layout, meta) {
  const { width, height, headerBox, footerBox, panels } = layout
  const [refPanel, renderPanel] = panels
  const purposes = Array.isArray(meta.reference?.purposes) && meta.reference.purposes.length > 0
    ? meta.reference.purposes.join(', ')
    : 'general'
  const headerTitle = `REFERENCE VS RENDER · ${truncateLabel(meta.reference?.id ?? 'ref', 28)}`
  const headerSub = truncateLabel(
    `Role: ${meta.reference?.role ?? 'unknown'} · Targets: ${purposes}${meta.reference?.targetCameraId ? ` · Target Cam: ${meta.reference.targetCameraId}` : ''}`,
    84,
  )
  const refCaption = truncateLabel(
    `REFERENCE · ${meta.reference?.label || meta.reference?.id || 'photo'} (${meta.refDimensions.width}x${meta.refDimensions.height})`,
    58,
  )
  const renderCaption = truncateLabel(
    `CURRENT RENDER · ${meta.render?.cameraId || 'camera'}${meta.render?.frame !== undefined && meta.render?.frame !== null ? ` F${meta.render.frame}` : ''} (${meta.renderDimensions.width}x${meta.renderDimensions.height})`,
    58,
  )
  const footerParts = [
    `Rev: ${meta.render?.revision ?? 'unknown'}`,
    `Camera: ${meta.render?.cameraId ?? 'active'}${Number.isFinite(meta.render?.lensMm) ? ` (${meta.render.lensMm}mm)` : ''}`,
    `Engine: ${meta.render?.engine ?? 'render'}`,
    meta.render?.sha256 ? `Render SHA: ${String(meta.render.sha256).slice(0, 12)}` : null,
  ].filter(Boolean)
  const footerText = truncateLabel(footerParts.join('  |  '), 130)

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <rect x="0" y="0" width="${width}" height="${height}" fill="#121417"/>
  <rect x="${headerBox.x}" y="${headerBox.y}" width="${headerBox.width}" height="${headerBox.height}" rx="4" fill="#181c22" stroke="#2c333f" stroke-width="1"/>
  <text x="${headerBox.x + 12}" y="${headerBox.y + 15}" fill="#e6edf3" font-family="sans-serif" font-size="13" font-weight="700">${escapeComparisonXml(headerTitle)}</text>
  <text x="${headerBox.x + 12}" y="${headerBox.y + 29}" fill="#9ba7b4" font-family="sans-serif" font-size="11">${escapeComparisonXml(headerSub)}</text>

  <rect x="${refPanel.captionBox.x}" y="${refPanel.captionBox.y}" width="${refPanel.captionBox.width}" height="${refPanel.captionBox.height}" fill="#1f2937"/>
  <text x="${refPanel.captionBox.x + 10}" y="${refPanel.captionBox.y + 15}" fill="#93c5fd" font-family="sans-serif" font-size="11" font-weight="700">${escapeComparisonXml(refCaption)}</text>
  <rect x="${refPanel.panelBox.x}" y="${refPanel.panelBox.y}" width="${refPanel.panelBox.width}" height="${refPanel.panelBox.height}" fill="#0d0f12" stroke="#3b4554" stroke-width="2"/>

  <rect x="${renderPanel.captionBox.x}" y="${renderPanel.captionBox.y}" width="${renderPanel.captionBox.width}" height="${renderPanel.captionBox.height}" fill="#1f2937"/>
  <text x="${renderPanel.captionBox.x + 10}" y="${renderPanel.captionBox.y + 15}" fill="#86efac" font-family="sans-serif" font-size="11" font-weight="700">${escapeComparisonXml(renderCaption)}</text>
  <rect x="${renderPanel.panelBox.x}" y="${renderPanel.panelBox.y}" width="${renderPanel.panelBox.width}" height="${renderPanel.panelBox.height}" fill="#0d0f12" stroke="#3b4554" stroke-width="2"/>

  <rect x="${footerBox.x}" y="${footerBox.y}" width="${footerBox.width}" height="${footerBox.height}" rx="4" fill="#161a20" stroke="#282f3a" stroke-width="1"/>
  <text x="${footerBox.x + 12}" y="${footerBox.y + 20}" fill="#9ba7b4" font-family="monospace" font-size="11">${escapeComparisonXml(footerText)}</text>
</svg>`
}

function buildGuidesOverlaySvg(layout) {
  const lines = []
  for (const panel of layout.panels) {
    if (!panel.guides) continue
    const { fitBox, guides } = panel
    for (const vx of guides.verticals) {
      lines.push(`<line x1="${vx}" y1="${fitBox.y}" x2="${vx}" y2="${fitBox.y + fitBox.height}" stroke="rgba(255,255,255,0.22)" stroke-width="1" stroke-dasharray="4 4"/>`)
    }
    for (const hy of guides.horizontals) {
      lines.push(`<line x1="${fitBox.x}" y1="${hy}" x2="${fitBox.x + fitBox.width}" y2="${hy}" stroke="rgba(255,255,255,0.22)" stroke-width="1" stroke-dasharray="4 4"/>`)
    }
    lines.push(`<line x1="${fitBox.x}" y1="${guides.horizonY}" x2="${fitBox.x + fitBox.width}" y2="${guides.horizonY}" stroke="rgba(251,191,36,0.28)" stroke-width="1" stroke-dasharray="6 4"/>`)
  }
  if (lines.length === 0) return null
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${layout.width}" height="${layout.height}" viewBox="0 0 ${layout.width} ${layout.height}">${lines.join('')}</svg>`
}

/**
 * Compose a side-by-side PNG contrasting a stored reference image (left)
 * and the current render image (right) using sharp + SVG.
 */
export async function composeReferenceComparisonPng({
  referencePath,
  renderPath,
  reference,
  render,
  showGuides = true,
  panelWidth,
  panelHeight,
  outputPath,
  signal,
}) {
  signal?.throwIfAborted()
  const { default: sharp } = await import('sharp')
  const [refDimensions, renderDimensions] = await Promise.all([
    inspectImageDimensions(sharp, referencePath, 'reference', signal),
    inspectImageDimensions(sharp, renderPath, 'render', signal),
  ])

  const layout = computeReferenceComparisonLayout({
    referenceWidth: refDimensions.width,
    referenceHeight: refDimensions.height,
    renderWidth: renderDimensions.width,
    renderHeight: renderDimensions.height,
    panelWidth,
    panelHeight,
    showGuides,
  })
  const [refPanel, renderPanel] = layout.panels

  const [refDecoded, renderDecoded] = await Promise.all([
    decodeAndResizePanel(sharp, referencePath, refPanel.fitBox, 'reference', signal),
    decodeAndResizePanel(sharp, renderPath, renderPanel.fitBox, 'render', signal),
  ])

  const chromeSvg = Buffer.from(buildChromeSvg(layout, {
    reference,
    render,
    refDimensions,
    renderDimensions,
  }), 'utf8')
  const guidesSvg = showGuides ? buildGuidesOverlaySvg(layout) : null

  const compositeLayers = [
    { input: chromeSvg, top: 0, left: 0 },
    { input: refDecoded.buffer, top: refPanel.fitBox.y, left: refPanel.fitBox.x },
    { input: renderDecoded.buffer, top: renderPanel.fitBox.y, left: renderPanel.fitBox.x },
    ...(guidesSvg ? [{ input: Buffer.from(guidesSvg, 'utf8'), top: 0, left: 0 }] : []),
  ]

  signal?.throwIfAborted()
  const canvas = sharp({
    create: {
      width: layout.width,
      height: layout.height,
      channels: 4,
      background: { r: 18, g: 20, b: 23, alpha: 1 },
    },
  })
  const buffer = await canvas.composite(compositeLayers).png({ compressionLevel: 6 }).toBuffer()
  const sha256 = createHash('sha256').update(buffer).digest('hex')
  if (outputPath) {
    writeFileSync(outputPath, buffer)
  }
  return {
    schemaVersion: REFERENCE_COMPARISON_VERSION,
    buffer,
    width: layout.width,
    height: layout.height,
    bytes: buffer.length,
    sha256,
    mime: 'image/png',
    layout,
  }
}
