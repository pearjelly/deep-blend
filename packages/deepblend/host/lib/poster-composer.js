/**
 * Native Sharp + SVG poster composition engine (ADR-01, PR 4).
 *
 * Uses the Host's pinned `sharp@0.35.5` dependency and deterministic SVG templates.
 * No external browser, Photoshop, or shell script is used.
 *
 * Plane: Host composition.
 */

import { createHash } from 'node:crypto'
import {
  BlenderError,
  BlenderErrorCode,
  POSTER_SIZE_PRESETS,
  POSTER_SPEC_VERSION,
  escapeXml,
  validatePosterComposeRequest,
  wrapPosterText,
} from '@deepblend/dsh-blender-contracts'

let sharpLoader
async function loadSharp() {
  if (!sharpLoader) {
    sharpLoader = import('sharp').then(mod => mod.default)
  }
  return sharpLoader
}

export const POSTER_RENDERER_ID = 'sharp@0.35.5+svg'
export const POSTER_MAX_SOURCE_PIXELS = 64 * 1024 * 1024

const SANS_FONT = "'Noto Sans CJK SC', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', 'Noto Sans', 'Inter', 'Helvetica Neue', Arial, sans-serif"
const SERIF_FONT = "'Noto Serif CJK SC', 'Songti SC', 'STSong', 'SimSun', Georgia, 'Times New Roman', serif"
const MONO_FONT = "'JetBrains Mono', 'SF Mono', 'Noto Sans Mono CJK SC', Menlo, Consolas, monospace"

const THEME_PALETTES = Object.freeze({
  dark: Object.freeze({
    backgroundColor: '#0E1117',
    panelColor: '#131722',
    textColor: '#F7F6F2',
    mutedColor: '#C2C7D1',
    accentColor: '#D4A853',
    scrimColor: '#080A0F',
    badgeFill: 'rgba(255,255,255,0.12)',
    badgeStroke: 'rgba(255,255,255,0.28)',
    dividerColor: 'rgba(255,255,255,0.24)',
    cardFill: 'rgba(12,15,22,0.58)',
  }),
  light: Object.freeze({
    backgroundColor: '#F5F2EB',
    panelColor: '#F5F2EB',
    textColor: '#15171C',
    mutedColor: '#4E5460',
    accentColor: '#B45309',
    scrimColor: '#F5F2EB',
    badgeFill: 'rgba(21,23,28,0.07)',
    badgeStroke: 'rgba(21,23,28,0.22)',
    dividerColor: 'rgba(21,23,28,0.20)',
    cardFill: 'rgba(255,255,255,0.74)',
  }),
})

function charWidthUnits(ch) {
  const code = ch.codePointAt(0) ?? 0
  if (
    (code >= 0x1100 && code <= 0x11ff) ||
    (code >= 0x2e80 && code <= 0x9fff) ||
    (code >= 0xac00 && code <= 0xd7af) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0xfe10 && code <= 0xfe6f) ||
    (code >= 0xff00 && code <= 0xff60) ||
    (code >= 0xffe0 && code <= 0xffe6) ||
    (code >= 0x20000 && code <= 0x3ffff)
  ) {
    return 2
  }
  return 1
}

function displayUnits(text) {
  let sum = 0
  for (const ch of Array.from(String(text ?? ''))) sum += charWidthUnits(ch)
  return sum
}

function hexToRgb(hex) {
  const clean = hex.replace('#', '')
  const full = clean.length === 3
    ? clean.split('').map(c => c + c).join('')
    : clean
  const num = Number.parseInt(full, 16)
  return { r: (num >> 16) & 255, g: (num >> 8) & 255, b: num & 255 }
}

/**
 * Sample source render luminance across top/bottom/overall regions so `theme.mode: "auto"`
 * picks readable contrast deterministically.
 */
async function analyzeSourceImage(sourceBuffer) {
  const sharp = await loadSharp()
  let metadata
  try {
    metadata = await sharp(sourceBuffer, { failOn: 'warning', limitInputPixels: POSTER_MAX_SOURCE_PIXELS }).metadata()
  } catch (cause) {
    throw new BlenderError(BlenderErrorCode.POSTER_SOURCE_MISSING,
      `Source image could not be decoded: ${cause instanceof Error ? cause.message : String(cause)}`, { cause })
  }
  if (!['png', 'jpeg', 'webp'].includes(metadata.format ?? '') || !Number.isInteger(metadata.width) || !Number.isInteger(metadata.height)) {
    throw new BlenderError(BlenderErrorCode.POSTER_SOURCE_MISSING, 'Source image must be a valid PNG, JPEG or WebP raster.')
  }
  const sampleSize = 48
  const { data } = await sharp(sourceBuffer, { limitInputPixels: POSTER_MAX_SOURCE_PIXELS })
    .ensureAlpha()
    .resize(sampleSize, sampleSize, { fit: 'fill' })
    .raw()
    .toBuffer({ resolveWithObject: true })

  let topSum = 0, topCount = 0
  let bottomSum = 0, bottomCount = 0
  let allSum = 0, allCount = 0
  let opaqueCount = 0

  for (let y = 0; y < sampleSize; y++) {
    for (let x = 0; x < sampleSize; x++) {
      const idx = (y * sampleSize + x) * 4
      const alpha = data[idx + 3] / 255
      if (alpha > 0.05) opaqueCount += 1
      const lum = (0.2126 * data[idx] + 0.7152 * data[idx + 1] + 0.0722 * data[idx + 2]) * alpha
      allSum += lum
      allCount += 1
      if (y < sampleSize * 0.3) {
        topSum += lum
        topCount += 1
      } else if (y >= sampleSize * 0.7) {
        bottomSum += lum
        bottomCount += 1
      }
    }
  }

  return {
    width: metadata.width,
    height: metadata.height,
    hasAlpha: metadata.hasAlpha === true && opaqueCount < sampleSize * sampleSize * 0.98,
    topLuminance: topCount ? topSum / topCount : 0,
    bottomLuminance: bottomCount ? bottomSum / bottomCount : 0,
    meanLuminance: allCount ? allSum / allCount : 0,
  }
}

function resolvePalette(theme, template, stats) {
  let resolvedMode = theme.mode
  if (resolvedMode === 'auto') {
    if (template === 'architectural-split') {
      resolvedMode = 'light'
    } else {
      const textRegionLum = template === 'product-hero'
        ? (stats.topLuminance * 0.4 + stats.bottomLuminance * 0.6)
        : (stats.topLuminance * 0.55 + stats.bottomLuminance * 0.45)
      resolvedMode = textRegionLum > 152 ? 'light' : 'dark'
    }
  }
  const base = THEME_PALETTES[resolvedMode]
  const backgroundColor = theme.backgroundColor ?? base.backgroundColor
  const textColor = theme.textColor ?? base.textColor
  const accentColor = theme.accentColor ?? base.accentColor
  return {
    ...base,
    resolvedMode,
    backgroundColor,
    panelColor: theme.backgroundColor ?? base.panelColor,
    textColor,
    accentColor,
    scrimColor: theme.backgroundColor ?? base.scrimColor,
  }
}

function textAnchorForAlign(align) {
  if (align === 'center') return 'middle'
  if (align === 'right') return 'end'
  return 'start'
}

function anchorXForAlign(align, leftX, width) {
  if (align === 'center') return Math.round(leftX + width / 2)
  if (align === 'right') return Math.round(leftX + width)
  return Math.round(leftX)
}

function renderLinesSvg({ lines, x, y, fontSize, lineHeight, fill, fontFamily, fontWeight = '600', anchor = 'start', letterSpacing = '0', opacity = 1 }) {
  if (!lines.length) return ''
  const tspans = lines.map((line, index) => {
    const dy = index === 0 ? 0 : Math.round(fontSize * lineHeight)
    return `<tspan x="${x}" dy="${dy}">${escapeXml(line)}</tspan>`
  }).join('')
  return `<text x="${x}" y="${y}" fill="${escapeXml(fill)}" fill-opacity="${opacity}" font-family="${fontFamily}" font-size="${fontSize}" font-weight="${fontWeight}" text-anchor="${anchor}" letter-spacing="${letterSpacing}" dominant-baseline="hanging">${tspans}</text>`
}

function renderBadgesSvg({ badges, x, y, maxWidth, align, fontSize, palette, accentFirst = false }) {
  if (!badges.length) return { svg: '', height: 0 }
  const padX = Math.round(fontSize * 0.95)
  const pillH = Math.round(fontSize * 2.05)
  const gap = Math.round(fontSize * 0.65)
  const items = badges.map((badge, index) => {
    const w = Math.min(maxWidth, Math.round(displayUnits(badge) * fontSize * 0.56 + padX * 2))
    return { badge, w, index }
  })

  // Flow badges into rows so long CJK/English labels never overflow right margin.
  /** @type {Array<Array<{ badge: string, w: number, index: number }>>} */
  const rows = [[]]
  let rowWidth = 0
  for (const item of items) {
    const needed = rows[rows.length - 1].length === 0 ? item.w : item.w + gap
    if (rowWidth + needed > maxWidth && rows[rows.length - 1].length > 0) {
      rows.push([item])
      rowWidth = item.w
    } else {
      rows[rows.length - 1].push(item)
      rowWidth += needed
    }
  }

  const parts = []
  let curY = y
  for (const row of rows) {
    const totalW = row.reduce((sum, item, idx) => sum + item.w + (idx > 0 ? gap : 0), 0)
    let curX = align === 'center'
      ? Math.round(x + (maxWidth - totalW) / 2)
      : align === 'right'
        ? Math.round(x + maxWidth - totalW)
        : Math.round(x)

    for (const item of row) {
      const isAccent = accentFirst && item.index === 0
      const fill = isAccent ? palette.accentColor : palette.badgeFill
      const stroke = isAccent ? palette.accentColor : palette.badgeStroke
      const textFill = isAccent
        ? (palette.resolvedMode === 'dark' ? '#111216' : '#FFFFFF')
        : palette.textColor
      const rx = Math.round(pillH / 2)
      parts.push(
        `<rect x="${curX}" y="${curY}" width="${item.w}" height="${pillH}" rx="${rx}" fill="${fill}" stroke="${stroke}" stroke-width="1.5"/>` +
        `<text x="${Math.round(curX + item.w / 2)}" y="${Math.round(curY + pillH * 0.52)}" fill="${escapeXml(textFill)}" font-family="${SANS_FONT}" font-size="${fontSize}" font-weight="600" text-anchor="middle" dominant-baseline="central">${escapeXml(item.badge)}</text>`,
      )
      curX += item.w + gap
    }
    curY += pillH + Math.round(gap * 0.8)
  }
  return { svg: parts.join(''), height: curY - y }
}

function renderSpecsGridSvg({ specs, x, y, width, fontSize, palette, columns }) {
  if (!specs.length) return ''
  const cols = columns ?? Math.min(specs.length, width < 1100 ? 2 : 4)
  const colGap = Math.round(fontSize * 1.4)
  const colW = Math.floor((width - colGap * (cols - 1)) / cols)
  const rowH = Math.round(fontSize * 3.1)
  const labelSize = Math.max(14, Math.round(fontSize * 0.72))

  return specs.map((spec, index) => {
    const col = index % cols
    const row = Math.floor(index / cols)
    const cx = Math.round(x + col * (colW + colGap))
    const cy = Math.round(y + row * rowH)
    const maxValueUnits = Math.max(8, Math.floor(colW / (fontSize * 0.56)))
    const valLines = wrapPosterText(spec.value, maxValueUnits, 1)
    return (
      `<line x1="${cx}" y1="${cy}" x2="${cx + Math.min(colW, 44)}" y2="${cy}" stroke="${escapeXml(palette.accentColor)}" stroke-width="2.5"/>` +
      `<text x="${cx}" y="${cy + Math.round(labelSize * 0.75)}" fill="${escapeXml(palette.mutedColor)}" font-family="${MONO_FONT}" font-size="${labelSize}" font-weight="500" letter-spacing="1.2" dominant-baseline="hanging">${escapeXml(spec.label)}</text>` +
      `<text x="${cx}" y="${cy + Math.round(labelSize * 2.15)}" fill="${escapeXml(palette.textColor)}" font-family="${SANS_FONT}" font-size="${fontSize}" font-weight="600" dominant-baseline="hanging">${escapeXml(valLines[0] ?? spec.value)}</text>`
    )
  }).join('')
}

function computeTemplateRegion(template, width, height) {
  const minDim = Math.min(width, height)
  if (template === 'architectural-split') {
    if (width > height) {
      const splitX = Math.round(width * 0.62)
      const framePad = Math.round(minDim * 0.036)
      return {
        imageBox: {
          left: framePad,
          top: framePad,
          width: splitX - framePad * 2,
          height: height - framePad * 2,
        },
        panelBox: { left: splitX, top: 0, width: width - splitX, height },
        orientation: 'horizontal',
      }
    }
    const splitY = Math.round(height * 0.70)
    const framePad = Math.round(minDim * 0.034)
    return {
      imageBox: {
        left: framePad,
        top: framePad,
        width: width - framePad * 2,
        height: splitY - framePad * 2,
      },
      panelBox: { left: 0, top: splitY, width, height: height - splitY },
      orientation: 'vertical',
    }
  }
  return {
    imageBox: { left: 0, top: 0, width, height },
    panelBox: { left: 0, top: 0, width, height },
    orientation: width > height ? 'horizontal' : 'vertical',
  }
}

function buildEditorialSvg({ spec, palette, region }) {
  const { width, height, content, theme, layout } = spec
  const minDim = Math.min(width, height)
  const padX = Math.round(width * layout.safeMargin)
  const padY = Math.round(height * layout.safeMargin)
  const innerW = width - padX * 2
  const align = layout.align
  const anchor = textAnchorForAlign(align)
  const textX = anchorXForAlign(align, padX, innerW)

  const eyebrowSize = Math.max(18, Math.round(minDim * 0.019))
  const headlineSize = Math.max(42, Math.round(minDim * 0.068))
  const subSize = Math.max(22, Math.round(minDim * 0.026))
  const badgeSize = Math.max(16, Math.round(minDim * 0.017))
  const specSize = Math.max(18, Math.round(minDim * 0.020))
  const footerSize = Math.max(16, Math.round(minDim * 0.017))

  const headlineUnits = Math.max(10, Math.floor(innerW / (headlineSize * 0.56)))
  const headlineLines = wrapPosterText(content.headline, headlineUnits, width > height ? 2 : 3)
  const subUnits = Math.max(16, Math.floor(innerW / (subSize * 0.55)))
  const subLines = content.subheadline ? wrapPosterText(content.subheadline, subUnits, 2) : []

  const topScrim = Math.min(0.85, theme.scrimOpacity * 0.92)
  const bottomScrim = Math.min(0.9, theme.scrimOpacity * 1.05)

  let cursorY = padY
  const parts = []

  parts.push(`<defs>
    <linearGradient id="edTopScrim" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="${escapeXml(palette.scrimColor)}" stop-opacity="${topScrim.toFixed(2)}"/>
      <stop offset="65%" stop-color="${escapeXml(palette.scrimColor)}" stop-opacity="${(topScrim * 0.35).toFixed(2)}"/>
      <stop offset="100%" stop-color="${escapeXml(palette.scrimColor)}" stop-opacity="0"/>
    </linearGradient>
    <linearGradient id="edBottomScrim" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="${escapeXml(palette.scrimColor)}" stop-opacity="0"/>
      <stop offset="45%" stop-color="${escapeXml(palette.scrimColor)}" stop-opacity="${(bottomScrim * 0.45).toFixed(2)}"/>
      <stop offset="100%" stop-color="${escapeXml(palette.scrimColor)}" stop-opacity="${bottomScrim.toFixed(2)}"/>
    </linearGradient>
  </defs>`)

  parts.push(`<rect x="0" y="0" width="${width}" height="${Math.round(height * 0.42)}" fill="url(#edTopScrim)"/>`)
  parts.push(`<rect x="0" y="${Math.round(height * 0.54)}" width="${width}" height="${Math.round(height * 0.46)}" fill="url(#edBottomScrim)"/>`)

  const accentBarW = Math.round(minDim * 0.045)
  const accentX = align === 'center' ? Math.round(padX + (innerW - accentBarW) / 2)
    : align === 'right' ? Math.round(padX + innerW - accentBarW) : padX
  parts.push(`<rect x="${accentX}" y="${cursorY}" width="${accentBarW}" height="4" fill="${escapeXml(palette.accentColor)}"/>`)
  cursorY += Math.round(eyebrowSize * 0.95)

  if (content.eyebrow) {
    parts.push(`<text x="${textX}" y="${cursorY}" fill="${escapeXml(palette.accentColor)}" font-family="${MONO_FONT}" font-size="${eyebrowSize}" font-weight="600" text-anchor="${anchor}" letter-spacing="3.5" dominant-baseline="hanging">${escapeXml(content.eyebrow.toUpperCase())}</text>`)
    cursorY += Math.round(eyebrowSize * 1.85)
  }

  parts.push(renderLinesSvg({
    lines: headlineLines,
    x: textX,
    y: cursorY,
    fontSize: headlineSize,
    lineHeight: 1.15,
    fill: palette.textColor,
    fontFamily: SERIF_FONT,
    fontWeight: '700',
    anchor,
    letterSpacing: '-0.5',
  }))
  cursorY += headlineLines.length * Math.round(headlineSize * 1.15) + Math.round(subSize * 0.7)

  if (subLines.length) {
    parts.push(renderLinesSvg({
      lines: subLines,
      x: textX,
      y: cursorY,
      fontSize: subSize,
      lineHeight: 1.38,
      fill: palette.mutedColor,
      fontFamily: SANS_FONT,
      fontWeight: '400',
      anchor,
    }))
    cursorY += subLines.length * Math.round(subSize * 1.38) + Math.round(subSize * 0.8)
  }

  parts.push(`<line x1="${padX}" y1="${cursorY}" x2="${width - padX}" y2="${cursorY}" stroke="${palette.dividerColor}" stroke-width="1.5"/>`)

  // Bottom editorial band
  let bottomY = height - padY
  if (content.footer) {
    parts.push(`<text x="${width - padX}" y="${bottomY}" fill="${escapeXml(palette.mutedColor)}" font-family="${MONO_FONT}" font-size="${footerSize}" font-weight="500" text-anchor="end" letter-spacing="1.2" dominant-baseline="ideographic">${escapeXml(content.footer)}</text>`)
    bottomY -= Math.round(footerSize * 2.1)
  }
  if (content.specs.length) {
    const specRows = Math.ceil(content.specs.length / Math.min(content.specs.length, width < 1100 ? 2 : 4))
    const specBlockH = specRows * Math.round(specSize * 3.1)
    bottomY -= specBlockH
    parts.push(renderSpecsGridSvg({
      specs: content.specs,
      x: padX,
      y: bottomY,
      width: innerW,
      fontSize: specSize,
      palette,
    }))
    bottomY -= Math.round(badgeSize * 1.4)
  }
  if (content.badges.length) {
    const estRows = Math.ceil(content.badges.length / 2)
    const badgeY = Math.max(cursorY + 24, bottomY - estRows * Math.round(badgeSize * 2.8))
    const badgesOut = renderBadgesSvg({
      badges: content.badges,
      x: padX,
      y: badgeY,
      maxWidth: innerW,
      align,
      fontSize: badgeSize,
      palette,
    })
    parts.push(badgesOut.svg)
  }

  return parts.join('\n')
}

function buildProductHeroSvg({ spec, palette }) {
  const { width, height, content, theme, layout } = spec
  const minDim = Math.min(width, height)
  const padX = Math.round(width * layout.safeMargin)
  const padY = Math.round(height * layout.safeMargin)
  const innerW = width - padX * 2
  const align = layout.align
  const anchor = textAnchorForAlign(align)
  const textX = anchorXForAlign(align, padX, innerW)

  const eyebrowSize = Math.max(18, Math.round(minDim * 0.018))
  const headlineSize = Math.max(42, Math.round(minDim * 0.065))
  const subSize = Math.max(22, Math.round(minDim * 0.025))
  const badgeSize = Math.max(16, Math.round(minDim * 0.017))
  const specSize = Math.max(18, Math.round(minDim * 0.019))
  const footerSize = Math.max(15, Math.round(minDim * 0.016))

  const headlineUnits = Math.max(10, Math.floor(innerW / (headlineSize * 0.56)))
  const headlineLines = wrapPosterText(content.headline, headlineUnits, 2)
  const subUnits = Math.max(16, Math.floor(innerW / (subSize * 0.55)))
  const subLines = content.subheadline ? wrapPosterText(content.subheadline, subUnits, 2) : []

  const topScrim = Math.min(0.8, theme.scrimOpacity * 0.78)
  const bottomScrim = Math.min(0.94, theme.scrimOpacity * 1.15)

  const parts = []
  parts.push(`<defs>
    <linearGradient id="phTop" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="${escapeXml(palette.scrimColor)}" stop-opacity="${topScrim.toFixed(2)}"/>
      <stop offset="100%" stop-color="${escapeXml(palette.scrimColor)}" stop-opacity="0"/>
    </linearGradient>
    <linearGradient id="phBottom" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="${escapeXml(palette.scrimColor)}" stop-opacity="0"/>
      <stop offset="40%" stop-color="${escapeXml(palette.scrimColor)}" stop-opacity="${(bottomScrim * 0.58).toFixed(2)}"/>
      <stop offset="100%" stop-color="${escapeXml(palette.scrimColor)}" stop-opacity="${bottomScrim.toFixed(2)}"/>
    </linearGradient>
  </defs>`)
  parts.push(`<rect x="0" y="0" width="${width}" height="${Math.round(height * 0.36)}" fill="url(#phTop)"/>`)
  parts.push(`<rect x="0" y="${Math.round(height * 0.48)}" width="${width}" height="${Math.round(height * 0.52)}" fill="url(#phBottom)"/>`)

  // Top hero headline + badges
  let topY = padY
  if (content.eyebrow) {
    parts.push(`<text x="${textX}" y="${topY}" fill="${escapeXml(palette.accentColor)}" font-family="${MONO_FONT}" font-size="${eyebrowSize}" font-weight="700" text-anchor="${anchor}" letter-spacing="3" dominant-baseline="hanging">${escapeXml(content.eyebrow.toUpperCase())}</text>`)
    topY += Math.round(eyebrowSize * 1.75)
  }

  parts.push(renderLinesSvg({
    lines: headlineLines,
    x: textX,
    y: topY,
    fontSize: headlineSize,
    lineHeight: 1.12,
    fill: palette.textColor,
    fontFamily: SANS_FONT,
    fontWeight: '800',
    anchor,
    letterSpacing: '-1',
  }))
  topY += headlineLines.length * Math.round(headlineSize * 1.12) + Math.round(badgeSize * 0.9)

  if (content.badges.length) {
    const badgesOut = renderBadgesSvg({
      badges: content.badges,
      x: padX,
      y: topY,
      maxWidth: innerW,
      align,
      fontSize: badgeSize,
      palette,
      accentFirst: true,
    })
    parts.push(badgesOut.svg)
  }

  // Bottom product spec bar + subtitle + footer
  let bottomY = height - padY
  if (content.footer) {
    parts.push(`<text x="${width - padX}" y="${bottomY}" fill="${escapeXml(palette.mutedColor)}" font-family="${MONO_FONT}" font-size="${footerSize}" font-weight="500" text-anchor="end" dominant-baseline="ideographic">${escapeXml(content.footer)}</text>`)
    bottomY -= Math.round(footerSize * 2.0)
  }

  if (content.specs.length) {
    const cols = Math.min(content.specs.length, width < 1100 ? 2 : 4)
    const specRows = Math.ceil(content.specs.length / cols)
    const specBoxPad = Math.round(specSize * 1.15)
    const specBoxH = specRows * Math.round(specSize * 3.1) + specBoxPad * 1.6
    bottomY -= specBoxH
    parts.push(`<rect x="${padX}" y="${bottomY}" width="${innerW}" height="${specBoxH}" rx="18" fill="${palette.cardFill}" stroke="${palette.badgeStroke}" stroke-width="1.5"/>`)
    parts.push(renderSpecsGridSvg({
      specs: content.specs,
      x: padX + specBoxPad,
      y: bottomY + specBoxPad,
      width: innerW - specBoxPad * 2,
      fontSize: specSize,
      palette,
      columns: cols,
    }))
    bottomY -= Math.round(subSize * 1.1)
  }

  if (subLines.length) {
    const subH = subLines.length * Math.round(subSize * 1.35)
    parts.push(renderLinesSvg({
      lines: subLines,
      x: textX,
      y: bottomY - subH,
      fontSize: subSize,
      lineHeight: 1.35,
      fill: palette.mutedColor,
      fontFamily: SANS_FONT,
      fontWeight: '500',
      anchor,
    }))
  }

  return parts.join('\n')
}

function buildArchitecturalSplitSvg({ spec, palette, region }) {
  const { width, height, content, layout } = spec
  const minDim = Math.min(width, height)
  const { imageBox, panelBox, orientation } = region
  const align = layout.align

  const parts = []
  // Clean gallery mat border around 3D render
  parts.push(`<rect x="${imageBox.left}" y="${imageBox.top}" width="${imageBox.width}" height="${imageBox.height}" fill="none" stroke="${palette.dividerColor}" stroke-width="2"/>`)
  parts.push(`<rect x="${panelBox.left}" y="${panelBox.top}" width="${panelBox.width}" height="${panelBox.height}" fill="${escapeXml(palette.panelColor)}"/>`)

  if (orientation === 'horizontal') {
    parts.push(`<line x1="${panelBox.left}" y1="0" x2="${panelBox.left}" y2="${height}" stroke="${palette.dividerColor}" stroke-width="2"/>`)
  } else {
    parts.push(`<line x1="0" y1="${panelBox.top}" x2="${width}" y2="${panelBox.top}" stroke="${palette.dividerColor}" stroke-width="2"/>`)
  }

  const innerPadX = Math.round(panelBox.width * (orientation === 'horizontal' ? 0.08 : layout.safeMargin))
  const innerPadY = Math.round(panelBox.height * (orientation === 'horizontal' ? layout.safeMargin : 0.09))
  const textBoxX = panelBox.left + innerPadX
  const textBoxW = panelBox.width - innerPadX * 2
  const anchor = textAnchorForAlign(align)
  const textX = anchorXForAlign(align, textBoxX, textBoxW)

  const eyebrowSize = Math.max(16, Math.round(minDim * 0.017))
  const headlineSize = Math.max(34, Math.round(minDim * (orientation === 'horizontal' ? 0.048 : 0.052)))
  const subSize = Math.max(18, Math.round(minDim * 0.021))
  const badgeSize = Math.max(14, Math.round(minDim * 0.015))
  const specSize = Math.max(16, Math.round(minDim * 0.017))
  const footerSize = Math.max(14, Math.round(minDim * 0.015))

  let cursorY = panelBox.top + innerPadY
  parts.push(`<rect x="${textBoxX}" y="${cursorY}" width="${Math.round(minDim * 0.04)}" height="4" fill="${escapeXml(palette.accentColor)}"/>`)
  cursorY += Math.round(eyebrowSize * 0.9)

  if (content.eyebrow) {
    parts.push(`<text x="${textX}" y="${cursorY}" fill="${escapeXml(palette.accentColor)}" font-family="${MONO_FONT}" font-size="${eyebrowSize}" font-weight="700" text-anchor="${anchor}" letter-spacing="2.8" dominant-baseline="hanging">${escapeXml(content.eyebrow.toUpperCase())}</text>`)
    cursorY += Math.round(eyebrowSize * 1.7)
  }

  const headlineUnits = Math.max(8, Math.floor(textBoxW / (headlineSize * 0.56)))
  const headlineLines = wrapPosterText(content.headline, headlineUnits, orientation === 'horizontal' ? 3 : 2)
  parts.push(renderLinesSvg({
    lines: headlineLines,
    x: textX,
    y: cursorY,
    fontSize: headlineSize,
    lineHeight: 1.15,
    fill: palette.textColor,
    fontFamily: SERIF_FONT,
    fontWeight: '700',
    anchor,
  }))
  cursorY += headlineLines.length * Math.round(headlineSize * 1.15) + Math.round(subSize * 0.65)

  if (content.subheadline) {
    const subUnits = Math.max(12, Math.floor(textBoxW / (subSize * 0.55)))
    const subLines = wrapPosterText(content.subheadline, subUnits, orientation === 'horizontal' ? 3 : 2)
    parts.push(renderLinesSvg({
      lines: subLines,
      x: textX,
      y: cursorY,
      fontSize: subSize,
      lineHeight: 1.35,
      fill: palette.mutedColor,
      fontFamily: SANS_FONT,
      fontWeight: '400',
      anchor,
    }))
    cursorY += subLines.length * Math.round(subSize * 1.35) + Math.round(badgeSize * 0.9)
  }

  if (content.badges.length) {
    const badgesOut = renderBadgesSvg({
      badges: content.badges,
      x: textBoxX,
      y: cursorY,
      maxWidth: textBoxW,
      align,
      fontSize: badgeSize,
      palette,
    })
    parts.push(badgesOut.svg)
  }

  let bottomY = panelBox.top + panelBox.height - innerPadY
  if (content.footer) {
    parts.push(`<text x="${textBoxX + textBoxW}" y="${bottomY}" fill="${escapeXml(palette.mutedColor)}" font-family="${MONO_FONT}" font-size="${footerSize}" font-weight="500" text-anchor="end" dominant-baseline="ideographic">${escapeXml(content.footer)}</text>`)
    bottomY -= Math.round(footerSize * 2.0)
  }

  if (content.specs.length) {
    const cols = orientation === 'horizontal' ? Math.min(content.specs.length, 2) : Math.min(content.specs.length, 4)
    const specRows = Math.ceil(content.specs.length / cols)
    const specBlockH = specRows * Math.round(specSize * 3.0)
    parts.push(renderSpecsGridSvg({
      specs: content.specs,
      x: textBoxX,
      y: Math.max(cursorY + 12, bottomY - specBlockH),
      width: textBoxW,
      fontSize: specSize,
      palette,
      columns: cols,
    }))
  }

  return parts.join('\n')
}

function buildSocialVerticalSvg({ spec, palette }) {
  const { width, height, content, theme, layout } = spec
  const minDim = Math.min(width, height)
  const padX = Math.round(width * layout.safeMargin)
  const padY = Math.round(height * layout.safeMargin)
  const innerW = width - padX * 2
  const align = layout.align
  const anchor = textAnchorForAlign(align)
  const textX = anchorXForAlign(align, padX, innerW)

  const eyebrowSize = Math.max(18, Math.round(minDim * 0.019))
  const headlineSize = Math.max(44, Math.round(minDim * 0.072))
  const subSize = Math.max(22, Math.round(minDim * 0.026))
  const badgeSize = Math.max(18, Math.round(minDim * 0.019))
  const specSize = Math.max(18, Math.round(minDim * 0.020))
  const footerSize = Math.max(16, Math.round(minDim * 0.017))

  const topScrim = Math.min(0.88, theme.scrimOpacity * 0.98)
  const bottomScrim = Math.min(0.92, theme.scrimOpacity * 1.1)

  const parts = []
  parts.push(`<defs>
    <linearGradient id="svTop" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="${escapeXml(palette.scrimColor)}" stop-opacity="${topScrim.toFixed(2)}"/>
      <stop offset="62%" stop-color="${escapeXml(palette.scrimColor)}" stop-opacity="${(topScrim * 0.35).toFixed(2)}"/>
      <stop offset="100%" stop-color="${escapeXml(palette.scrimColor)}" stop-opacity="0"/>
    </linearGradient>
    <linearGradient id="svBottom" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="${escapeXml(palette.scrimColor)}" stop-opacity="0"/>
      <stop offset="52%" stop-color="${escapeXml(palette.scrimColor)}" stop-opacity="${(bottomScrim * 0.5).toFixed(2)}"/>
      <stop offset="100%" stop-color="${escapeXml(palette.scrimColor)}" stop-opacity="${bottomScrim.toFixed(2)}"/>
    </linearGradient>
  </defs>`)
  parts.push(`<rect x="0" y="0" width="${width}" height="${Math.round(height * 0.44)}" fill="url(#svTop)"/>`)
  parts.push(`<rect x="0" y="${Math.round(height * 0.56)}" width="${width}" height="${Math.round(height * 0.44)}" fill="url(#svBottom)"/>`)

  let topY = padY
  if (content.eyebrow) {
    const eyOut = renderBadgesSvg({
      badges: [content.eyebrow],
      x: padX,
      y: topY,
      maxWidth: innerW,
      align,
      fontSize: eyebrowSize,
      palette,
      accentFirst: true,
    })
    parts.push(eyOut.svg)
    topY += eyOut.height + Math.round(headlineSize * 0.35)
  }

  const headlineUnits = Math.max(9, Math.floor(innerW / (headlineSize * 0.56)))
  const headlineLines = wrapPosterText(content.headline, headlineUnits, 2)
  parts.push(renderLinesSvg({
    lines: headlineLines,
    x: textX,
    y: topY,
    fontSize: headlineSize,
    lineHeight: 1.12,
    fill: palette.textColor,
    fontFamily: SANS_FONT,
    fontWeight: '800',
    anchor,
  }))
  topY += headlineLines.length * Math.round(headlineSize * 1.12) + Math.round(subSize * 0.6)

  if (content.subheadline) {
    const subUnits = Math.max(14, Math.floor(innerW / (subSize * 0.55)))
    const subLines = wrapPosterText(content.subheadline, subUnits, 2)
    parts.push(renderLinesSvg({
      lines: subLines,
      x: textX,
      y: topY,
      fontSize: subSize,
      lineHeight: 1.35,
      fill: palette.mutedColor,
      fontFamily: SANS_FONT,
      fontWeight: '500',
      anchor,
    }))
  }

  let bottomY = height - padY
  if (content.footer) {
    parts.push(`<text x="${textX}" y="${bottomY}" fill="${escapeXml(palette.mutedColor)}" font-family="${MONO_FONT}" font-size="${footerSize}" font-weight="500" text-anchor="${anchor}" dominant-baseline="ideographic">${escapeXml(content.footer)}</text>`)
    bottomY -= Math.round(footerSize * 2.2)
  }
  if (content.specs.length) {
    const cols = Math.min(content.specs.length, 2)
    const specRows = Math.ceil(content.specs.length / cols)
    const specBlockH = specRows * Math.round(specSize * 3.0)
    bottomY -= specBlockH
    parts.push(renderSpecsGridSvg({
      specs: content.specs,
      x: padX,
      y: bottomY,
      width: innerW,
      fontSize: specSize,
      palette,
      columns: cols,
    }))
    bottomY -= Math.round(badgeSize * 1.0)
  }
  if (content.badges.length) {
    const badgesOut = renderBadgesSvg({
      badges: content.badges,
      x: padX,
      y: bottomY - Math.round(badgeSize * 2.4),
      maxWidth: innerW,
      align,
      fontSize: badgeSize,
      palette,
      accentFirst: true,
    })
    parts.push(badgesOut.svg)
  }

  return parts.join('\n')
}

function buildOverlaySvg(spec, palette, region) {
  const { width, height, template, layout } = spec
  let body
  switch (template) {
    case 'product-hero':
      body = buildProductHeroSvg({ spec, palette, region })
      break
    case 'architectural-split':
      body = buildArchitecturalSplitSvg({ spec, palette, region })
      break
    case 'social-vertical':
      body = buildSocialVerticalSvg({ spec, palette, region })
      break
    case 'editorial-minimal':
    default:
      body = buildEditorialSvg({ spec, palette, region })
      break
  }

  const safeGuides = layout.showSafeGuides
    ? (() => {
        const mx = Math.round(width * layout.safeMargin)
        const my = Math.round(height * layout.safeMargin)
        const thirdX1 = Math.round(width / 3), thirdX2 = Math.round((width * 2) / 3)
        const thirdY1 = Math.round(height / 3), thirdY2 = Math.round((height * 2) / 3)
        return `<g stroke="#38BDF8" stroke-opacity="0.45" stroke-width="2" stroke-dasharray="10 8" fill="none">
          <rect x="${mx}" y="${my}" width="${width - mx * 2}" height="${height - my * 2}"/>
          <line x1="${thirdX1}" y1="0" x2="${thirdX1}" y2="${height}"/>
          <line x1="${thirdX2}" y1="0" x2="${thirdX2}" y2="${height}"/>
          <line x1="0" y1="${thirdY1}" x2="${width}" y2="${thirdY1}"/>
          <line x1="0" y1="${thirdY2}" x2="${width}" y2="${thirdY2}"/>
        </g>`
      })()
    : ''

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    body,
    safeGuides,
    '</svg>',
  ].join('\n')
}

/**
 * Compose a deterministic PNG poster from a verified source render buffer.
 *
 * @param {{
 *   sourceBuffer: Buffer,
 *   request: Record<string, unknown>,
 *   signal?: AbortSignal,
 * }} input
 * @returns {Promise<{
 *   pngBuffer: Buffer,
 *   svgText: string,
 *   width: number,
 *   height: number,
 *   sha256: string,
 *   bytes: number,
 *   sourceMetadata: { width: number, height: number, hasAlpha: boolean },
 *   normalized: object,
 *   resolvedTheme: object,
 * }>}
 */
export async function composePosterImage({ sourceBuffer, request, signal }) {
  if (!Buffer.isBuffer(sourceBuffer) || sourceBuffer.length < 8) {
    throw new BlenderError(BlenderErrorCode.POSTER_SOURCE_MISSING, 'Source render buffer is empty or unreadable.')
  }
  signal?.throwIfAborted()

  const validated = validatePosterComposeRequest(request)
  if (!validated.ok || !validated.value) {
    throw new BlenderError(BlenderErrorCode.POSTER_REQUEST_INVALID, validated.summary, {
      detail: { errors: validated.errors },
    })
  }
  const normalized = validated.value
  const preset = POSTER_SIZE_PRESETS[normalized.sizePreset]
  const width = preset.width
  const height = preset.height

  const sourceMetadata = await analyzeSourceImage(sourceBuffer)
  signal?.throwIfAborted()

  const palette = resolvePalette(normalized.theme, normalized.template, sourceMetadata)
  const region = computeTemplateRegion(normalized.template, width, height)
  const specForSvg = { ...normalized, width, height }
  const svgText = buildOverlaySvg(specForSvg, palette, region)

  const bgRgb = hexToRgb(palette.backgroundColor)
  const fitMode = normalized.layout.imageFit === 'contain' ? 'contain' : 'cover'

  try {
    const sharp = await loadSharp()
    const fittedSource = await sharp(sourceBuffer, { limitInputPixels: POSTER_MAX_SOURCE_PIXELS })
      .ensureAlpha()
      .resize(region.imageBox.width, region.imageBox.height, {
        fit: fitMode,
        position: 'centre',
        background: { r: bgRgb.r, g: bgRgb.g, b: bgRgb.b, alpha: fitMode === 'contain' ? 1 : 0 },
      })
      .png()
      .toBuffer()

    signal?.throwIfAborted()

    const pngBuffer = await sharp({
      create: {
        width,
        height,
        channels: 4,
        background: { r: bgRgb.r, g: bgRgb.g, b: bgRgb.b, alpha: 1 },
      },
    })
      .composite([
        { input: fittedSource, top: region.imageBox.top, left: region.imageBox.left },
        { input: Buffer.from(svgText, 'utf8'), top: 0, left: 0 },
      ])
      .png({ compressionLevel: 9 })
      .toBuffer()

    signal?.throwIfAborted()

    const outMeta = await sharp(pngBuffer, { failOn: 'warning', limitInputPixels: POSTER_MAX_SOURCE_PIXELS }).metadata()
    if (outMeta.format !== 'png' || outMeta.width !== width || outMeta.height !== height) {
      throw new BlenderError(BlenderErrorCode.POSTER_COMPOSE_FAILED,
        `Composed poster metadata (${outMeta.width}x${outMeta.height}) differs from expected ${width}x${height}.`)
    }

    return {
      pngBuffer,
      svgText,
      width,
      height,
      sha256: createHash('sha256').update(pngBuffer).digest('hex'),
      bytes: pngBuffer.length,
      sourceMetadata: {
        width: sourceMetadata.width,
        height: sourceMetadata.height,
        hasAlpha: sourceMetadata.hasAlpha,
      },
      normalized,
      resolvedTheme: {
        mode: normalized.theme.mode,
        resolvedMode: palette.resolvedMode,
        accentColor: palette.accentColor,
        textColor: palette.textColor,
        backgroundColor: palette.backgroundColor,
        scrimOpacity: normalized.theme.scrimOpacity,
      },
    }
  } catch (cause) {
    if (cause instanceof BlenderError) throw cause
    if (signal?.aborted) throw new BlenderError(BlenderErrorCode.ABORTED, 'Poster composition was cancelled.', { cause })
    throw new BlenderError(BlenderErrorCode.POSTER_COMPOSE_FAILED,
      `Poster composition failed: ${cause instanceof Error ? cause.message : String(cause)}`, { cause })
  }
}
