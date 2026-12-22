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

function srgbToLinear(channel) {
  const v = channel / 255
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
}

function relativeLuminanceRgb(r, g, b) {
  return 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b)
}

function wcagContrastLum(l1, l2) {
  const hi = Math.max(l1, l2)
  const lo = Math.min(l1, l2)
  return (hi + 0.05) / (lo + 0.05)
}

function blendRgb(bgR, bgG, bgB, scrimRgb, alpha) {
  const inv = 1 - alpha
  return [
    bgR * inv + scrimRgb.r * alpha,
    bgG * inv + scrimRgb.g * alpha,
    bgB * inv + scrimRgb.b * alpha,
  ]
}

function computeCropMetrics(sourceWidth, sourceHeight, boxWidth, boxHeight, imageFit) {
  if (imageFit !== 'cover' || !sourceWidth || !sourceHeight || !boxWidth || !boxHeight) {
    return { imageFit, axis: null, croppedFraction: 0, croppedPercent: 0, retainedPercent: 100 }
  }
  const srcAspect = sourceWidth / sourceHeight
  const dstAspect = boxWidth / boxHeight
  if (Math.abs(srcAspect - dstAspect) < 1e-6) {
    return { imageFit, axis: null, croppedFraction: 0, croppedPercent: 0, retainedPercent: 100 }
  }
  if (srcAspect > dstAspect) {
    const croppedFraction = Math.max(0, 1 - dstAspect / srcAspect)
    return {
      imageFit,
      axis: 'horizontal',
      croppedFraction,
      croppedPercent: Math.round(croppedFraction * 1000) / 10,
      retainedPercent: Math.round((1 - croppedFraction) * 1000) / 10,
    }
  }
  const croppedFraction = Math.max(0, 1 - srcAspect / dstAspect)
  return {
    imageFit,
    axis: 'vertical',
    croppedFraction,
    croppedPercent: Math.round(croppedFraction * 1000) / 10,
    retainedPercent: Math.round((1 - croppedFraction) * 1000) / 10,
  }
}

/**
 * Use SVG's universal alphabetic baseline with measured ascent offsets so CJK ideographs,
 * uppercase Latin letters and accented capitals stay strictly inside the declared safe margin
 * on both macOS and Linux librsvg builds.
 */
function topBaselineY(targetTopY, fontSize, kind = 'sans') {
  const ratio = kind === 'mono' ? 0.88 : 0.96
  return Math.round(targetTopY + Math.ceil(fontSize * ratio))
}

function bottomBaselineY(targetBottomY, fontSize) {
  return Math.round(targetBottomY - Math.ceil(fontSize * 0.24))
}

function estimateTextRect({ lines, fontSize, lineHeight, topY, padX, innerW, align, width, height, letterSpacing = 0 }) {
  if (!lines.length) return null
  const maxUnits = Math.max(...lines.map(displayUnits), 4)
  const maxChars = Math.max(...lines.map(line => Array.from(String(line ?? '')).length), 1)
  const estW = Math.min(
    innerW,
    Math.ceil(maxUnits * fontSize * 0.68 + maxChars * Math.max(0, letterSpacing) + fontSize * 0.9),
  )
  const hPad = Math.round(fontSize * 0.35)
  let x0
  if (align === 'center') x0 = Math.round(padX + (innerW - estW) / 2) - hPad
  else if (align === 'right') x0 = Math.round(padX + innerW - estW) - hPad
  else x0 = Math.round(padX) - hPad
  const x1 = x0 + estW + hPad * 2
  const y0 = Math.max(0, Math.floor(topY - 4))
  const y1 = Math.min(height, Math.ceil(topY + lines.length * Math.round(fontSize * lineHeight) + Math.ceil(fontSize * 0.22)))
  const left = Math.max(0, Math.min(width - 1, x0))
  const top = Math.max(0, Math.min(height - 1, y0))
  const right = Math.max(left + 1, Math.min(width, x1))
  const bottom = Math.max(top + 1, Math.min(height, y1))
  return { left, top, width: right - left, height: bottom - top, y0: top, y1: bottom }
}

function computeTopScrimAlphaAtY(y, scrimConfig) {
  if (!scrimConfig || scrimConfig.opacity <= 0 || scrimConfig.rectHeight <= 0) return 0
  if (y <= 0) return scrimConfig.opacity
  if (y >= scrimConfig.rectHeight) return 0
  if (scrimConfig.plateauFrac !== null) {
    const t = y / scrimConfig.rectHeight
    if (t <= scrimConfig.plateauFrac) return scrimConfig.opacity
    if (t <= scrimConfig.midFrac) {
      const k = (t - scrimConfig.plateauFrac) / Math.max(1e-6, scrimConfig.midFrac - scrimConfig.plateauFrac)
      return scrimConfig.opacity * (1 - k) + scrimConfig.opacity * 0.45 * k
    }
    const k = (t - scrimConfig.midFrac) / Math.max(1e-6, 1 - scrimConfig.midFrac)
    return scrimConfig.opacity * 0.45 * (1 - k)
  }
  const t = y / scrimConfig.rectHeight
  if (scrimConfig.midFrac !== null) {
    if (t <= scrimConfig.midFrac) {
      const k = t / Math.max(1e-6, scrimConfig.midFrac)
      return scrimConfig.opacity * (1 - k) + scrimConfig.opacity * scrimConfig.midOpacityScale * k
    }
    const k = (t - scrimConfig.midFrac) / Math.max(1e-6, 1 - scrimConfig.midFrac)
    return scrimConfig.opacity * scrimConfig.midOpacityScale * (1 - k)
  }
  return scrimConfig.opacity * (1 - t)
}

function computeBottomScrimAlphaAtY(y, height, scrimConfig) {
  if (!scrimConfig || scrimConfig.opacity <= 0 || scrimConfig.rectHeight <= 0) return 0
  const rectTop = height - scrimConfig.rectHeight
  if (y <= rectTop) return 0
  if (y >= height) return scrimConfig.opacity
  const t = (y - rectTop) / scrimConfig.rectHeight
  if (scrimConfig.plateauStartFrac !== null) {
    if (t >= scrimConfig.plateauStartFrac) return scrimConfig.opacity
    if (t >= scrimConfig.midFrac) {
      const k = (t - scrimConfig.midFrac) / Math.max(1e-6, scrimConfig.plateauStartFrac - scrimConfig.midFrac)
      return scrimConfig.opacity * 0.45 * (1 - k) + scrimConfig.opacity * k
    }
    const k = t / Math.max(1e-6, scrimConfig.midFrac)
    return scrimConfig.opacity * 0.45 * k
  }
  if (t <= scrimConfig.midFrac) {
    const k = t / Math.max(1e-6, scrimConfig.midFrac)
    return scrimConfig.opacity * scrimConfig.midOpacityScale * k
  }
  const k = (t - scrimConfig.midFrac) / Math.max(1e-6, 1 - scrimConfig.midFrac)
  return scrimConfig.opacity * scrimConfig.midOpacityScale * (1 - k) + scrimConfig.opacity * k
}

function renderTopGradientStops(scrimColor, scrimConfig) {
  const op = scrimConfig.opacity.toFixed(2)
  const color = escapeXml(scrimColor)
  if (scrimConfig.plateauFrac !== null) {
    const pPct = Math.round(scrimConfig.plateauFrac * 100)
    const mPct = Math.round(scrimConfig.midFrac * 100)
    return `<stop offset="0%" stop-color="${color}" stop-opacity="${op}"/>
      <stop offset="${pPct}%" stop-color="${color}" stop-opacity="${op}"/>
      <stop offset="${mPct}%" stop-color="${color}" stop-opacity="${(scrimConfig.opacity * 0.45).toFixed(2)}"/>
      <stop offset="100%" stop-color="${color}" stop-opacity="0"/>`
  }
  if (scrimConfig.midFrac !== null) {
    const mPct = Math.round(scrimConfig.midFrac * 100)
    return `<stop offset="0%" stop-color="${color}" stop-opacity="${op}"/>
      <stop offset="${mPct}%" stop-color="${color}" stop-opacity="${(scrimConfig.opacity * scrimConfig.midOpacityScale).toFixed(2)}"/>
      <stop offset="100%" stop-color="${color}" stop-opacity="0"/>`
  }
  return `<stop offset="0%" stop-color="${color}" stop-opacity="${op}"/>
      <stop offset="100%" stop-color="${color}" stop-opacity="0"/>`
}

function renderBottomGradientStops(scrimColor, scrimConfig) {
  const op = scrimConfig.opacity.toFixed(2)
  const color = escapeXml(scrimColor)
  if (scrimConfig.plateauStartFrac !== null) {
    const mPct = Math.round(scrimConfig.midFrac * 100)
    const pPct = Math.round(scrimConfig.plateauStartFrac * 100)
    return `<stop offset="0%" stop-color="${color}" stop-opacity="0"/>
      <stop offset="${mPct}%" stop-color="${color}" stop-opacity="${(scrimConfig.opacity * 0.45).toFixed(2)}"/>
      <stop offset="${pPct}%" stop-color="${color}" stop-opacity="${op}"/>
      <stop offset="100%" stop-color="${color}" stop-opacity="${op}"/>`
  }
  const mPct = Math.round(scrimConfig.midFrac * 100)
  return `<stop offset="0%" stop-color="${color}" stop-opacity="0"/>
      <stop offset="${mPct}%" stop-color="${color}" stop-opacity="${(scrimConfig.opacity * scrimConfig.midOpacityScale).toFixed(2)}"/>
      <stop offset="100%" stop-color="${color}" stop-opacity="${op}"/>`
}

async function analyzeRegionContrast(preScrimBuffer, rect, fgRgb, scrimRgb, alphaAtY, targetContrast) {
  if (!rect) return null
  const sharp = await loadSharp()
  const { data, info } = await sharp(preScrimBuffer, { limitInputPixels: POSTER_MAX_SOURCE_PIXELS })
    .extract({ left: rect.left, top: rect.top, width: rect.width, height: rect.height })
    .raw()
    .toBuffer({ resolveWithObject: true })
  const fgLum = relativeLuminanceRgb(fgRgb.r, fgRgb.g, fgRgb.b)
  const channels = info.channels
  const step = Math.max(1, info.width * info.height > 200_000 ? 2 : 1)
  let minRawContrast = Infinity
  let minScrimContrast = Infinity
  let neededAlpha = 0
  let brightCount = 0
  let sampleCount = 0

  for (let y = 0; y < info.height; y += step) {
    const absY = rect.top + y
    const curAlpha = alphaAtY(absY)
    for (let x = 0; x < info.width; x += step) {
      const idx = (y * info.width + x) * channels
      const r = data[idx]
      const g = data[idx + 1]
      const b = data[idx + 2]
      sampleCount += 1
      const rawLum = relativeLuminanceRgb(r, g, b)
      if (rawLum > 0.25) brightCount += 1
      const rawContrast = wcagContrastLum(fgLum, rawLum)
      if (rawContrast < minRawContrast) minRawContrast = rawContrast

      const [br, bg, bb] = blendRgb(r, g, b, scrimRgb, curAlpha)
      const scContrast = wcagContrastLum(fgLum, relativeLuminanceRgb(br, bg, bb))
      if (scContrast < minScrimContrast) minScrimContrast = scContrast

      if (rawContrast < targetContrast) {
        // Solve smallest alpha rounded up to 0.01 that meets targetContrast (capped at 0.94).
        let a = neededAlpha
        while (a <= 0.94) {
          const [tr, tg, tb] = blendRgb(r, g, b, scrimRgb, a)
          if (wcagContrastLum(fgLum, relativeLuminanceRgb(tr, tg, tb)) >= targetContrast) break
          a = Math.round((a + 0.01) * 100) / 100
        }
        neededAlpha = Math.max(neededAlpha, Math.min(0.94, a))
      }
    }
  }

  return {
    rect,
    samples: sampleCount,
    brightRawSharePct: sampleCount ? Math.round((brightCount / sampleCount) * 1000) / 10 : 0,
    minRawContrast: Number.isFinite(minRawContrast) ? Math.round(minRawContrast * 100) / 100 : null,
    minScrimContrast: Number.isFinite(minScrimContrast) ? Math.round(minScrimContrast * 100) / 100 : null,
    neededAlpha: Math.ceil(neededAlpha * 100) / 100,
    targetContrast,
  }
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

function renderLinesSvg({ lines, x, y, fontSize, lineHeight, fill, fontFamily, fontWeight = '600', anchor = 'start', letterSpacing = '0', opacity = 1, baselineKind = 'sans' }) {
  if (!lines.length) return ''
  const firstY = topBaselineY(y, fontSize, baselineKind)
  const tspans = lines.map((line, index) => {
    const dy = index === 0 ? 0 : Math.round(fontSize * lineHeight)
    return `<tspan x="${x}" dy="${dy}">${escapeXml(line)}</tspan>`
  }).join('')
  return `<text x="${x}" y="${firstY}" fill="${escapeXml(fill)}" fill-opacity="${opacity}" font-family="${fontFamily}" font-size="${fontSize}" font-weight="${fontWeight}" text-anchor="${anchor}" letter-spacing="${letterSpacing}" dominant-baseline="alphabetic">${tspans}</text>`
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
      `<text x="${cx}" y="${topBaselineY(cy + Math.round(labelSize * 0.65), labelSize, 'mono')}" fill="${escapeXml(palette.mutedColor)}" font-family="${MONO_FONT}" font-size="${labelSize}" font-weight="500" letter-spacing="1.2" dominant-baseline="alphabetic">${escapeXml(spec.label)}</text>` +
      `<text x="${cx}" y="${topBaselineY(cy + Math.round(labelSize * 2.0), fontSize, 'sans')}" fill="${escapeXml(palette.textColor)}" font-family="${SANS_FONT}" font-size="${fontSize}" font-weight="600" dominant-baseline="alphabetic">${escapeXml(valLines[0] ?? spec.value)}</text>`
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

function buildEditorialSvg({ spec, palette, scrimPlan }) {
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

  const topScrimCfg = scrimPlan?.top ?? {
    opacity: Math.min(0.85, theme.scrimOpacity * 0.92),
    rectHeight: Math.round(height * 0.42),
    plateauFrac: null,
    midFrac: 0.65,
    midOpacityScale: 0.35,
  }
  const bottomScrimCfg = scrimPlan?.bottom ?? {
    opacity: Math.min(0.9, theme.scrimOpacity * 1.05),
    rectHeight: Math.round(height * 0.46),
    plateauStartFrac: null,
    midFrac: 0.45,
    midOpacityScale: 0.45,
  }

  let cursorY = padY
  const parts = []

  parts.push(`<defs>
    <linearGradient id="edTopScrim" x1="0" y1="0" x2="0" y2="1">
      ${renderTopGradientStops(palette.scrimColor, topScrimCfg)}
    </linearGradient>
    <linearGradient id="edBottomScrim" x1="0" y1="0" x2="0" y2="1">
      ${renderBottomGradientStops(palette.scrimColor, bottomScrimCfg)}
    </linearGradient>
  </defs>`)

  parts.push(`<rect x="0" y="0" width="${width}" height="${topScrimCfg.rectHeight}" fill="url(#edTopScrim)"/>`)
  parts.push(`<rect x="0" y="${height - bottomScrimCfg.rectHeight}" width="${width}" height="${bottomScrimCfg.rectHeight}" fill="url(#edBottomScrim)"/>`)

  const accentBarW = Math.round(minDim * 0.045)
  const accentX = align === 'center' ? Math.round(padX + (innerW - accentBarW) / 2)
    : align === 'right' ? Math.round(padX + innerW - accentBarW) : padX
  parts.push(`<rect x="${accentX}" y="${cursorY}" width="${accentBarW}" height="4" fill="${escapeXml(palette.accentColor)}"/>`)
  cursorY += Math.round(eyebrowSize * 0.95)

  if (content.eyebrow) {
    parts.push(`<text x="${textX}" y="${topBaselineY(cursorY, eyebrowSize, 'mono')}" fill="${escapeXml(palette.accentColor)}" font-family="${MONO_FONT}" font-size="${eyebrowSize}" font-weight="600" text-anchor="${anchor}" letter-spacing="3.5" dominant-baseline="alphabetic">${escapeXml(content.eyebrow.toUpperCase())}</text>`)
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
    baselineKind: 'serif',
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
    parts.push(`<text x="${width - padX}" y="${bottomBaselineY(bottomY, footerSize)}" fill="${escapeXml(palette.mutedColor)}" font-family="${MONO_FONT}" font-size="${footerSize}" font-weight="500" text-anchor="end" letter-spacing="1.2" dominant-baseline="alphabetic">${escapeXml(content.footer)}</text>`)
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

function buildProductHeroSvg({ spec, palette, scrimPlan }) {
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

  const topScrimCfg = scrimPlan?.top ?? {
    opacity: Math.min(0.8, theme.scrimOpacity * 0.78),
    rectHeight: Math.round(height * 0.36),
    plateauFrac: null,
    midFrac: null,
    midOpacityScale: 0,
  }
  const bottomScrimCfg = scrimPlan?.bottom ?? {
    opacity: Math.min(0.94, theme.scrimOpacity * 1.15),
    rectHeight: Math.round(height * 0.52),
    plateauStartFrac: null,
    midFrac: 0.4,
    midOpacityScale: 0.58,
  }

  const parts = []
  parts.push(`<defs>
    <linearGradient id="phTop" x1="0" y1="0" x2="0" y2="1">
      ${renderTopGradientStops(palette.scrimColor, topScrimCfg)}
    </linearGradient>
    <linearGradient id="phBottom" x1="0" y1="0" x2="0" y2="1">
      ${renderBottomGradientStops(palette.scrimColor, bottomScrimCfg)}
    </linearGradient>
  </defs>`)
  parts.push(`<rect x="0" y="0" width="${width}" height="${topScrimCfg.rectHeight}" fill="url(#phTop)"/>`)
  parts.push(`<rect x="0" y="${height - bottomScrimCfg.rectHeight}" width="${width}" height="${bottomScrimCfg.rectHeight}" fill="url(#phBottom)"/>`)

  // Top hero headline + badges
  let topY = padY
  if (content.eyebrow) {
    parts.push(`<text x="${textX}" y="${topBaselineY(topY, eyebrowSize, 'mono')}" fill="${escapeXml(palette.accentColor)}" font-family="${MONO_FONT}" font-size="${eyebrowSize}" font-weight="700" text-anchor="${anchor}" letter-spacing="3" dominant-baseline="alphabetic">${escapeXml(content.eyebrow.toUpperCase())}</text>`)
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
    parts.push(`<text x="${width - padX}" y="${bottomBaselineY(bottomY, footerSize)}" fill="${escapeXml(palette.mutedColor)}" font-family="${MONO_FONT}" font-size="${footerSize}" font-weight="500" text-anchor="end" dominant-baseline="alphabetic">${escapeXml(content.footer)}</text>`)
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
    parts.push(`<text x="${textX}" y="${topBaselineY(cursorY, eyebrowSize, 'mono')}" fill="${escapeXml(palette.accentColor)}" font-family="${MONO_FONT}" font-size="${eyebrowSize}" font-weight="700" text-anchor="${anchor}" letter-spacing="2.8" dominant-baseline="alphabetic">${escapeXml(content.eyebrow.toUpperCase())}</text>`)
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
    baselineKind: 'serif',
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
    parts.push(`<text x="${textBoxX + textBoxW}" y="${bottomBaselineY(bottomY, footerSize)}" fill="${escapeXml(palette.mutedColor)}" font-family="${MONO_FONT}" font-size="${footerSize}" font-weight="500" text-anchor="end" dominant-baseline="alphabetic">${escapeXml(content.footer)}</text>`)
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

function buildSocialVerticalSvg({ spec, palette, scrimPlan }) {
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

  const topScrimCfg = scrimPlan?.top ?? {
    opacity: Math.min(0.88, theme.scrimOpacity * 0.98),
    rectHeight: Math.round(height * 0.44),
    plateauFrac: null,
    midFrac: 0.62,
    midOpacityScale: 0.35,
  }
  const bottomScrimCfg = scrimPlan?.bottom ?? {
    opacity: Math.min(0.92, theme.scrimOpacity * 1.1),
    rectHeight: Math.round(height * 0.44),
    plateauStartFrac: null,
    midFrac: 0.52,
    midOpacityScale: 0.5,
  }

  const parts = []
  parts.push(`<defs>
    <linearGradient id="svTop" x1="0" y1="0" x2="0" y2="1">
      ${renderTopGradientStops(palette.scrimColor, topScrimCfg)}
    </linearGradient>
    <linearGradient id="svBottom" x1="0" y1="0" x2="0" y2="1">
      ${renderBottomGradientStops(palette.scrimColor, bottomScrimCfg)}
    </linearGradient>
  </defs>`)
  parts.push(`<rect x="0" y="0" width="${width}" height="${topScrimCfg.rectHeight}" fill="url(#svTop)"/>`)
  parts.push(`<rect x="0" y="${height - bottomScrimCfg.rectHeight}" width="${width}" height="${bottomScrimCfg.rectHeight}" fill="url(#svBottom)"/>`)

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
    parts.push(`<text x="${textX}" y="${bottomBaselineY(bottomY, footerSize)}" fill="${escapeXml(palette.mutedColor)}" font-family="${MONO_FONT}" font-size="${footerSize}" font-weight="500" text-anchor="${anchor}" dominant-baseline="alphabetic">${escapeXml(content.footer)}</text>`)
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

async function computeOverlayScrimPlan({ preScrimBuffer, spec, palette, scrimOpacityExplicit }) {
  const { width, height, template, content, theme, layout } = spec
  if (template === 'architectural-split') {
    return { top: null, bottom: null, contrastWarnings: [], diagnostics: { adaptiveTopBoosted: false, adaptiveBottomBoosted: false } }
  }
  const minDim = Math.min(width, height)
  const padX = Math.round(width * layout.safeMargin)
  const padY = Math.round(height * layout.safeMargin)
  const innerW = width - padX * 2
  const align = layout.align
  const scrimRgb = hexToRgb(palette.scrimColor)
  const textRgb = hexToRgb(palette.textColor)
  const accentRgb = hexToRgb(palette.accentColor)
  const mutedRgb = hexToRgb(palette.mutedColor)

  let baseTop
  let baseBottom
  let eyebrowRect = null
  let headlineRect = null
  let topSubRect = null
  let bottomSubRect = null
  let footerRect = null
  let titleBottomY = padY
  let bottomContentTopY = height - padY

  if (template === 'product-hero') {
    const eyebrowSize = Math.max(18, Math.round(minDim * 0.018))
    const headlineSize = Math.max(42, Math.round(minDim * 0.065))
    const subSize = Math.max(22, Math.round(minDim * 0.025))
    const specSize = Math.max(18, Math.round(minDim * 0.019))
    const footerSize = Math.max(15, Math.round(minDim * 0.016))
    const headlineUnits = Math.max(10, Math.floor(innerW / (headlineSize * 0.56)))
    const headlineLines = wrapPosterText(content.headline, headlineUnits, 2)
    const subUnits = Math.max(16, Math.floor(innerW / (subSize * 0.55)))
    const subLines = content.subheadline ? wrapPosterText(content.subheadline, subUnits, 2) : []

    baseTop = {
      opacity: Math.min(0.8, theme.scrimOpacity * 0.78),
      rectHeight: Math.round(height * 0.36),
      plateauFrac: null,
      midFrac: null,
      midOpacityScale: 0,
    }
    baseBottom = {
      opacity: Math.min(0.94, theme.scrimOpacity * 1.15),
      rectHeight: Math.round(height * 0.52),
      plateauStartFrac: null,
      midFrac: 0.4,
      midOpacityScale: 0.58,
    }

    let topY = padY
    if (content.eyebrow) {
      eyebrowRect = estimateTextRect({
        lines: [content.eyebrow.toUpperCase()], fontSize: eyebrowSize, lineHeight: 1.25,
        topY, padX, innerW, align, width, height, letterSpacing: 3,
      })
      topY += Math.round(eyebrowSize * 1.75)
    }
    headlineRect = estimateTextRect({
      lines: headlineLines, fontSize: headlineSize, lineHeight: 1.12,
      topY, padX, innerW, align, width, height,
    })
    titleBottomY = headlineRect ? headlineRect.y1 : topY

    let bottomY = height - padY
    if (content.footer) {
      footerRect = estimateTextRect({
        lines: [content.footer], fontSize: footerSize, lineHeight: 1.2,
        topY: bottomY - Math.round(footerSize * 1.3), padX, innerW, align: 'right', width, height,
      })
      bottomContentTopY = Math.min(bottomContentTopY, footerRect ? footerRect.y0 : bottomY)
      bottomY -= Math.round(footerSize * 2.0)
    }
    if (content.specs.length) {
      const cols = Math.min(content.specs.length, width < 1100 ? 2 : 4)
      const specRows = Math.ceil(content.specs.length / cols)
      const specBoxPad = Math.round(specSize * 1.15)
      const specBoxH = specRows * Math.round(specSize * 3.1) + specBoxPad * 1.6
      bottomY -= specBoxH + Math.round(subSize * 1.1)
    }
    if (subLines.length) {
      const subH = subLines.length * Math.round(subSize * 1.35)
      bottomSubRect = estimateTextRect({
        lines: subLines, fontSize: subSize, lineHeight: 1.35,
        topY: bottomY - subH, padX, innerW, align, width, height,
      })
      bottomContentTopY = Math.min(bottomContentTopY, bottomSubRect ? bottomSubRect.y0 : bottomY - subH)
    }
  } else if (template === 'social-vertical') {
    const eyebrowSize = Math.max(18, Math.round(minDim * 0.019))
    const headlineSize = Math.max(44, Math.round(minDim * 0.072))
    const subSize = Math.max(22, Math.round(minDim * 0.026))
    const footerSize = Math.max(16, Math.round(minDim * 0.017))
    baseTop = {
      opacity: Math.min(0.88, theme.scrimOpacity * 0.98),
      rectHeight: Math.round(height * 0.44),
      plateauFrac: null,
      midFrac: 0.62,
      midOpacityScale: 0.35,
    }
    baseBottom = {
      opacity: Math.min(0.92, theme.scrimOpacity * 1.1),
      rectHeight: Math.round(height * 0.44),
      plateauStartFrac: null,
      midFrac: 0.52,
      midOpacityScale: 0.5,
    }
    let topY = padY
    if (content.eyebrow) topY += Math.round(eyebrowSize * 2.05) + Math.round(eyebrowSize * 0.52) + Math.round(headlineSize * 0.35)
    const headlineUnits = Math.max(9, Math.floor(innerW / (headlineSize * 0.56)))
    const headlineLines = wrapPosterText(content.headline, headlineUnits, 2)
    headlineRect = estimateTextRect({
      lines: headlineLines, fontSize: headlineSize, lineHeight: 1.12,
      topY, padX, innerW, align, width, height,
    })
    topY += headlineLines.length * Math.round(headlineSize * 1.12) + Math.round(subSize * 0.6)
    titleBottomY = headlineRect ? headlineRect.y1 : topY
    if (content.subheadline) {
      const subUnits = Math.max(14, Math.floor(innerW / (subSize * 0.55)))
      const subLines = wrapPosterText(content.subheadline, subUnits, 2)
      topSubRect = estimateTextRect({
        lines: subLines, fontSize: subSize, lineHeight: 1.35,
        topY, padX, innerW, align, width, height,
      })
      titleBottomY = Math.max(titleBottomY, topSubRect ? topSubRect.y1 : topY)
    }
    if (content.footer) {
      footerRect = estimateTextRect({
        lines: [content.footer], fontSize: footerSize, lineHeight: 1.2,
        topY: height - padY - Math.round(footerSize * 1.3), padX, innerW, align, width, height,
      })
      bottomContentTopY = Math.min(bottomContentTopY, footerRect ? footerRect.y0 : height - padY)
    }
  } else {
    // editorial-minimal
    const eyebrowSize = Math.max(18, Math.round(minDim * 0.019))
    const headlineSize = Math.max(42, Math.round(minDim * 0.068))
    const subSize = Math.max(22, Math.round(minDim * 0.026))
    const footerSize = Math.max(16, Math.round(minDim * 0.017))
    baseTop = {
      opacity: Math.min(0.85, theme.scrimOpacity * 0.92),
      rectHeight: Math.round(height * 0.42),
      plateauFrac: null,
      midFrac: 0.65,
      midOpacityScale: 0.35,
    }
    baseBottom = {
      opacity: Math.min(0.9, theme.scrimOpacity * 1.05),
      rectHeight: Math.round(height * 0.46),
      plateauStartFrac: null,
      midFrac: 0.45,
      midOpacityScale: 0.45,
    }
    let topY = padY + Math.round(eyebrowSize * 0.95)
    if (content.eyebrow) {
      eyebrowRect = estimateTextRect({
        lines: [content.eyebrow.toUpperCase()], fontSize: eyebrowSize, lineHeight: 1.25,
        topY, padX, innerW, align, width, height, letterSpacing: 3.5,
      })
      topY += Math.round(eyebrowSize * 1.85)
    }
    const headlineUnits = Math.max(10, Math.floor(innerW / (headlineSize * 0.56)))
    const headlineLines = wrapPosterText(content.headline, headlineUnits, width > height ? 2 : 3)
    headlineRect = estimateTextRect({
      lines: headlineLines, fontSize: headlineSize, lineHeight: 1.15,
      topY, padX, innerW, align, width, height,
    })
    topY += headlineLines.length * Math.round(headlineSize * 1.15) + Math.round(subSize * 0.7)
    titleBottomY = headlineRect ? headlineRect.y1 : topY
    if (content.subheadline) {
      const subUnits = Math.max(16, Math.floor(innerW / (subSize * 0.55)))
      const subLines = wrapPosterText(content.subheadline, subUnits, 2)
      topSubRect = estimateTextRect({
        lines: subLines, fontSize: subSize, lineHeight: 1.38,
        topY, padX, innerW, align, width, height,
      })
      titleBottomY = Math.max(titleBottomY, topSubRect ? topSubRect.y1 : topY)
    }
    if (content.footer) {
      footerRect = estimateTextRect({
        lines: [content.footer], fontSize: footerSize, lineHeight: 1.2,
        topY: height - padY - Math.round(footerSize * 1.3), padX, innerW, align: 'right', width, height, letterSpacing: 1.2,
      })
      bottomContentTopY = Math.min(bottomContentTopY, footerRect ? footerRect.y0 : height - padY)
    }
  }

  const evalTopAlpha = cfg => y => computeTopScrimAlphaAtY(y, cfg)
  const evalBotAlpha = cfg => y => computeBottomScrimAlphaAtY(y, height, cfg)

  let topEyebrow = await analyzeRegionContrast(preScrimBuffer, eyebrowRect, accentRgb, scrimRgb, evalTopAlpha(baseTop), 4.5)
  let topHeadline = await analyzeRegionContrast(preScrimBuffer, headlineRect, textRgb, scrimRgb, evalTopAlpha(baseTop), 4.5)
  let topSub = await analyzeRegionContrast(preScrimBuffer, topSubRect, mutedRgb, scrimRgb, evalTopAlpha(baseTop), 4.5)

  let topCfg = baseTop
  let adaptiveTopBoosted = false
  const topNeeded = Math.max(topEyebrow?.neededAlpha ?? 0, topHeadline?.neededAlpha ?? 0, topSub?.neededAlpha ?? 0)
  const topBasePasses = (topEyebrow ? topEyebrow.minScrimContrast >= 4.5 : true)
    && (topHeadline ? topHeadline.minScrimContrast >= 4.5 : true)
    && (topSub ? topSub.minScrimContrast >= 4.5 : true)

  if (!scrimOpacityExplicit && !topBasePasses && topNeeded > 0) {
    const effectiveOpacity = Math.min(0.94, Math.max(baseTop.opacity, topNeeded))
    const plateauPx = Math.min(Math.round(height * 0.50), titleBottomY + Math.round(minDim * 0.015))
    const rectHeight = Math.max(baseTop.rectHeight, Math.min(Math.round(height * 0.72), plateauPx + Math.round(height * 0.22)))
    const plateauFrac = Math.min(0.82, Math.max(0.18, plateauPx / rectHeight))
    const midFrac = Math.min(0.92, plateauFrac + (1 - plateauFrac) * 0.48)
    topCfg = {
      opacity: Math.ceil(effectiveOpacity * 100) / 100,
      rectHeight,
      plateauFrac,
      midFrac,
      midOpacityScale: 0.45,
    }
    adaptiveTopBoosted = true
    topEyebrow = await analyzeRegionContrast(preScrimBuffer, eyebrowRect, accentRgb, scrimRgb, evalTopAlpha(topCfg), 4.5)
    topHeadline = await analyzeRegionContrast(preScrimBuffer, headlineRect, textRgb, scrimRgb, evalTopAlpha(topCfg), 4.5)
    topSub = await analyzeRegionContrast(preScrimBuffer, topSubRect, mutedRgb, scrimRgb, evalTopAlpha(topCfg), 4.5)
  }

  let botSub = await analyzeRegionContrast(preScrimBuffer, bottomSubRect, mutedRgb, scrimRgb, evalBotAlpha(baseBottom), 4.5)
  let botFooter = await analyzeRegionContrast(preScrimBuffer, footerRect, mutedRgb, scrimRgb, evalBotAlpha(baseBottom), 4.5)
  let bottomCfg = baseBottom
  let adaptiveBottomBoosted = false
  const botNeeded = Math.max(botSub?.neededAlpha ?? 0, botFooter?.neededAlpha ?? 0)
  const botBasePasses = (botSub ? botSub.minScrimContrast >= 4.5 : true)
    && (botFooter ? botFooter.minScrimContrast >= 4.5 : true)

  if (!scrimOpacityExplicit && !botBasePasses && botNeeded > 0) {
    const effectiveOpacity = Math.min(0.94, Math.max(baseBottom.opacity, botNeeded))
    const plateauPx = Math.min(Math.round(height * 0.50), (height - bottomContentTopY) + Math.round(minDim * 0.015))
    const rectHeight = Math.max(baseBottom.rectHeight, Math.min(Math.round(height * 0.72), plateauPx + Math.round(height * 0.22)))
    const plateauStartFrac = Math.max(0.18, Math.min(0.82, 1 - plateauPx / rectHeight))
    const midFrac = Math.max(0.08, plateauStartFrac * 0.52)
    bottomCfg = {
      opacity: Math.ceil(effectiveOpacity * 100) / 100,
      rectHeight,
      plateauStartFrac,
      midFrac,
      midOpacityScale: 0.45,
    }
    adaptiveBottomBoosted = true
    botSub = await analyzeRegionContrast(preScrimBuffer, bottomSubRect, mutedRgb, scrimRgb, evalBotAlpha(bottomCfg), 4.5)
    botFooter = await analyzeRegionContrast(preScrimBuffer, footerRect, mutedRgb, scrimRgb, evalBotAlpha(bottomCfg), 4.5)
  }

  const contrastWarnings = []
  if (topHeadline && topHeadline.minScrimContrast < 3.0) {
    contrastWarnings.push({
      code: 'POSTER_TEXT_CONTRAST_LOW',
      message: `Headline minimum local contrast is ${topHeadline.minScrimContrast}:1 (below WCAG AA large 3.0:1). Increase theme.scrimOpacity or adjust theme.textColor/mode.`,
      region: 'headline',
      minContrast: topHeadline.minScrimContrast,
      threshold: 3.0,
    })
  }
  if (topEyebrow && topEyebrow.minScrimContrast < 4.5) {
    contrastWarnings.push({
      code: 'POSTER_TEXT_CONTRAST_LOW',
      message: `Eyebrow minimum local contrast is ${topEyebrow.minScrimContrast}:1 (below WCAG AA normal 4.5:1). Increase theme.scrimOpacity or adjust theme.accentColor/mode.`,
      region: 'eyebrow',
      minContrast: topEyebrow.minScrimContrast,
      threshold: 4.5,
    })
  }
  if (topSub && topSub.minScrimContrast < 4.5) {
    contrastWarnings.push({
      code: 'POSTER_TEXT_CONTRAST_LOW',
      message: `Subheadline minimum local contrast is ${topSub.minScrimContrast}:1 (below WCAG AA normal 4.5:1).`,
      region: 'subheadline',
      minContrast: topSub.minScrimContrast,
      threshold: 4.5,
    })
  }

  return {
    top: topCfg,
    bottom: bottomCfg,
    contrastWarnings,
    diagnostics: {
      scrimOpacityExplicit,
      adaptiveTopBoosted,
      adaptiveBottomBoosted,
      topScrimBaseOpacity: baseTop.opacity,
      topScrimEffectiveOpacity: topCfg.opacity,
      topScrimRectHeight: topCfg.rectHeight,
      topScrimPlateauFrac: topCfg.plateauFrac,
      eyebrow: topEyebrow,
      headline: topHeadline,
      subheadline: topSub ?? botSub,
      footer: botFooter,
    },
  }
}

function buildOverlaySvg(spec, palette, region, scrimPlan) {
  const { width, height, template, layout } = spec
  let body
  switch (template) {
    case 'product-hero':
      body = buildProductHeroSvg({ spec, palette, region, scrimPlan })
      break
    case 'architectural-split':
      body = buildArchitecturalSplitSvg({ spec, palette, region })
      break
    case 'social-vertical':
      body = buildSocialVerticalSvg({ spec, palette, region, scrimPlan })
      break
    case 'editorial-minimal':
    default:
      body = buildEditorialSvg({ spec, palette, region, scrimPlan })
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
 *   warnings: Array<{ code: string, message: string, [key: string]: unknown }>,
 *   diagnostics: object,
 * }>}
 */
export async function composePosterImage({ sourceBuffer, request, signal }) {
  if (!Buffer.isBuffer(sourceBuffer) || sourceBuffer.length < 8) {
    throw new BlenderError(BlenderErrorCode.POSTER_SOURCE_MISSING, 'Source render buffer is empty or unreadable.')
  }
  signal?.throwIfAborted()

  const rawTheme = request?.theme && typeof request.theme === 'object' && !Array.isArray(request.theme)
    ? request.theme
    : {}
  const scrimOpacityExplicit = rawTheme.scrimOpacity !== undefined && rawTheme.scrimOpacity !== null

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

  const bgRgb = hexToRgb(palette.backgroundColor)
  const fitMode = normalized.layout.imageFit === 'contain' ? 'contain' : 'cover'
  const crop = computeCropMetrics(
    sourceMetadata.width,
    sourceMetadata.height,
    region.imageBox.width,
    region.imageBox.height,
    fitMode,
  )
  const warnings = []
  if (fitMode === 'cover' && crop.croppedFraction > 0.25) {
    warnings.push({
      code: 'POSTER_IMAGE_CROP_HIGH',
      message: `imageFit "cover" crops ${crop.croppedPercent}% of the source ${crop.axis === 'horizontal' ? 'width' : 'height'} (${sourceMetadata.width}×${sourceMetadata.height} -> ${region.imageBox.width}×${region.imageBox.height}). Consider layout.imageFit="contain" or rendering a matching aspect ratio.`,
      axis: crop.axis,
      croppedPercent: crop.croppedPercent,
      retainedPercent: crop.retainedPercent,
    })
  }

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

    // Flatten the fitted source onto the resolved background before analyzing title-region luminance
    // so transparent renders and letterboxed areas match what sits behind the SVG scrim.
    const preScrimBuffer = await sharp({
      create: {
        width,
        height,
        channels: 4,
        background: { r: bgRgb.r, g: bgRgb.g, b: bgRgb.b, alpha: 1 },
      },
    })
      .composite([{ input: fittedSource, top: region.imageBox.top, left: region.imageBox.left }])
      .png()
      .toBuffer()

    signal?.throwIfAborted()

    const scrimPlan = await computeOverlayScrimPlan({
      preScrimBuffer,
      spec: specForSvg,
      palette,
      scrimOpacityExplicit,
    })
    warnings.push(...scrimPlan.contrastWarnings)
    const svgText = buildOverlaySvg(specForSvg, palette, region, scrimPlan)

    const pngBuffer = await sharp(preScrimBuffer, { limitInputPixels: POSTER_MAX_SOURCE_PIXELS })
      .composite([{ input: Buffer.from(svgText, 'utf8'), top: 0, left: 0 }])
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
      warnings,
      diagnostics: {
        crop,
        ...scrimPlan.diagnostics,
      },
    }
  } catch (cause) {
    if (cause instanceof BlenderError) throw cause
    if (signal?.aborted) throw new BlenderError(BlenderErrorCode.ABORTED, 'Poster composition was cancelled.', { cause })
    throw new BlenderError(BlenderErrorCode.POSTER_COMPOSE_FAILED,
      `Poster composition failed: ${cause instanceof Error ? cause.message : String(cause)}`, { cause })
  }
}
