/**
 * PosterSpec v1 contract — pure vocabulary, normalization, XML escaping and wrapping.
 *
 * Plane: contracts (pure data and rules). No Sharp, no I/O, no Cordis.
 */

import posterSchema from './schemas/poster-spec.schema.json' with { type: 'json' }
import { compileSchema, formatIssues } from './json-schema.js'

export const POSTER_SPEC_VERSION = 'deepblend.poster/v1'
export const POSTER_MANIFEST_VERSION = 'deepblend.poster-manifest/v1'

export const POSTER_TEMPLATES = Object.freeze([
  'editorial-minimal',
  'product-hero',
  'architectural-split',
  'social-vertical',
])

export const POSTER_SIZE_PRESETS = Object.freeze({
  'poster-3x4': Object.freeze({ id: 'poster-3x4', ratio: '3:4', width: 1800, height: 2400, label: '3:4 Poster (1800×2400)' }),
  'poster-9x16': Object.freeze({ id: 'poster-9x16', ratio: '9:16', width: 1440, height: 2560, label: '9:16 Vertical (1440×2560)' }),
  'poster-16x9': Object.freeze({ id: 'poster-16x9', ratio: '16:9', width: 2560, height: 1440, label: '16:9 Widescreen (2560×1440)' }),
  'poster-1x1': Object.freeze({ id: 'poster-1x1', ratio: '1:1', width: 2048, height: 2048, label: '1:1 Square (2048×2048)' }),
})

export const POSTER_THEME_MODES = Object.freeze(['auto', 'dark', 'light'])
export const POSTER_ALIGNMENTS = Object.freeze(['left', 'center', 'right'])
export const POSTER_IMAGE_FITS = Object.freeze(['cover', 'contain'])

export const POSTER_LIMITS = Object.freeze({
  maxIdChars: 64,
  maxHeadlineChars: 120,
  maxSubheadlineChars: 240,
  maxEyebrowChars: 80,
  maxBadges: 4,
  maxBadgeChars: 32,
  maxSpecs: 4,
  maxSpecLabelChars: 32,
  maxSpecValueChars: 64,
  maxFooterChars: 120,
})

const SIZE_ALIASES = Object.freeze({
  'poster-3x4': 'poster-3x4',
  '3:4': 'poster-3x4',
  '3x4': 'poster-3x4',
  'poster-9x16': 'poster-9x16',
  '9:16': 'poster-9x16',
  '9x16': 'poster-9x16',
  'poster-16x9': 'poster-16x9',
  '16:9': 'poster-16x9',
  '16x9': 'poster-16x9',
  'poster-1x1': 'poster-1x1',
  '1:1': 'poster-1x1',
  '1x1': 'poster-1x1',
})

const DEFAULT_ALIGN_BY_TEMPLATE = Object.freeze({
  'editorial-minimal': 'left',
  'product-hero': 'left',
  'architectural-split': 'left',
  'social-vertical': 'center',
})

const DEFAULT_SCRIM_BY_TEMPLATE = Object.freeze({
  'editorial-minimal': 0.52,
  'product-hero': 0.62,
  'architectural-split': 0.16,
  'social-vertical': 0.56,
})

const POSTER_ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/
const HEX_COLOR_PATTERN = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/
const XML_DISALLOWED_CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g

const validatePosterDocument = compileSchema(posterSchema, { id: 'poster-spec.schema.json' })

/**
 * Strip disallowed XML 1.0 control characters and escape XML/SVG special characters.
 * Guarantees injected markup or broken XML cannot pass into an SVG template.
 * @param {unknown} value
 * @returns {string}
 */
export function escapeXml(value) {
  return String(value ?? '')
    .replace(XML_DISALLOWED_CONTROL, '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;')
}

/**
 * Normalize a canonical poster size preset or ratio alias (`"3:4"`, `"poster-9x16"`, ...).
 * @param {unknown} value
 * @returns {keyof typeof POSTER_SIZE_PRESETS | null}
 */
export function normalizePosterSizePreset(value) {
  if (typeof value !== 'string') return null
  const normalized = value.trim().toLowerCase()
  return SIZE_ALIASES[normalized] ?? null
}

/**
 * Approximate display width unit of a single Unicode code point (CJK/fullwidth = 2, Latin = 1).
 * @param {string} ch
 * @returns {number}
 */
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

/**
 * Deterministically wrap text for SVG `<text>` lines using display-width units.
 * Respects explicit newlines, prefers word boundaries for Latin text, and appends `…` if truncated.
 * @param {string} text
 * @param {number} maxUnits
 * @param {number} maxLines
 * @returns {string[]}
 */
export function wrapPosterText(text, maxUnits = 24, maxLines = 2) {
  const cleaned = String(text ?? '')
    .replace(XML_DISALLOWED_CONTROL, '')
    .replace(/\r\n?/g, '\n')
    .trim()
  if (!cleaned || maxUnits <= 0 || maxLines <= 0) return []

  const paragraphs = cleaned.split('\n')
  /** @type {string[]} */
  const lines = []
  let truncated = false

  for (let pIndex = 0; pIndex < paragraphs.length; pIndex++) {
    const paragraph = paragraphs[pIndex].trim()
    if (!paragraph) continue
    const chars = Array.from(paragraph)
    let current = ''
    let units = 0
    let lastBreakIndex = -1
    let lastBreakUnits = 0

    for (let i = 0; i < chars.length; i++) {
      const ch = chars[i]
      const w = charWidthUnits(ch)
      if (units + w > maxUnits && current.length > 0) {
        if (lastBreakIndex > 0 && units - lastBreakUnits <= maxUnits * 0.45) {
          const head = current.slice(0, lastBreakIndex).trimEnd()
          const tail = current.slice(lastBreakIndex).trimStart()
          lines.push(head)
          current = tail + ch
          units = Array.from(current).reduce((sum, c) => sum + charWidthUnits(c), 0)
        } else {
          lines.push(current.trimEnd())
          current = ch === ' ' ? '' : ch
          units = ch === ' ' ? 0 : w
        }
        lastBreakIndex = -1
        lastBreakUnits = 0
        if (lines.length >= maxLines) {
          truncated = i < chars.length - 1 || current.length > 0 || pIndex < paragraphs.length - 1
          break
        }
      } else {
        current += ch
        units += w
        if (ch === ' ' || ch === '-' || ch === '/' || ch === '·' || ch === '，' || ch === '。' || ch === '、') {
          lastBreakIndex = current.length
          lastBreakUnits = units
        }
      }
    }

    if (lines.length >= maxLines) break
    if (current.trim().length > 0) {
      lines.push(current.trim())
      if (lines.length >= maxLines && pIndex < paragraphs.length - 1) {
        truncated = true
        break
      }
    }
  }

  if (truncated && lines.length > 0) {
    const last = Array.from(lines[lines.length - 1])
    while (last.length > 1) {
      const total = last.reduce((sum, c) => sum + charWidthUnits(c), 0)
      if (total + 2 <= maxUnits) break
      last.pop()
    }
    lines[lines.length - 1] = `${last.join('').trimEnd()}…`
  }

  return lines.slice(0, maxLines)
}

function cleanOptionalText(value, field, maxChars, errors) {
  if (value === undefined || value === null) return null
  if (typeof value !== 'string') {
    errors.push({ path: field, keyword: 'type', message: `${field} must be a string.` })
    return null
  }
  const trimmed = value.replace(XML_DISALLOWED_CONTROL, '').trim()
  if (trimmed.length === 0) return null
  if (trimmed.length > maxChars) {
    errors.push({ path: field, keyword: 'maxLength', message: `${field} must be at most ${maxChars} characters.` })
    return null
  }
  return trimmed
}

function normalizeHexColor(value, field, errors) {
  if (value === undefined || value === null || value === '') return undefined
  if (typeof value !== 'string' || !HEX_COLOR_PATTERN.test(value.trim())) {
    errors.push({ path: field, keyword: 'pattern', message: `${field} must be a hex color such as #18181B.` })
    return undefined
  }
  const trimmed = value.trim()
  if (trimmed.length === 4) {
    const [, r, g, b] = trimmed
    return `#${r}${r}${g}${g}${b}${b}`.toUpperCase()
  }
  return trimmed.toUpperCase()
}

function normalizeSpecs(rawSpecs, errors) {
  if (rawSpecs === undefined || rawSpecs === null) return []
  if (!Array.isArray(rawSpecs)) {
    errors.push({ path: 'specs', keyword: 'type', message: 'specs must be an array.' })
    return []
  }
  if (rawSpecs.length > POSTER_LIMITS.maxSpecs) {
    errors.push({ path: 'specs', keyword: 'maxItems', message: `specs accepts at most ${POSTER_LIMITS.maxSpecs} items.` })
    return []
  }
  /** @type {Array<{ label: string, value: string }>} */
  const items = []
  for (let index = 0; index < rawSpecs.length; index++) {
    const item = rawSpecs[index]
    if (typeof item === 'string') {
      const cleaned = item.replace(XML_DISALLOWED_CONTROL, '').trim()
      if (!cleaned) continue
      const colonAt = cleaned.search(/[:：]/)
      const label = colonAt > 0 ? cleaned.slice(0, colonAt).trim() : `0${index + 1}`
      const value = colonAt > 0 ? cleaned.slice(colonAt + 1).trim() : cleaned
      if (!label || !value || label.length > POSTER_LIMITS.maxSpecLabelChars || value.length > POSTER_LIMITS.maxSpecValueChars) {
        errors.push({ path: `specs[${index}]`, keyword: 'maxLength', message: `specs[${index}] exceeds label/value length bounds.` })
        continue
      }
      items.push({ label, value })
    } else if (item && typeof item === 'object' && !Array.isArray(item)) {
      const label = typeof item.label === 'string' ? item.label.replace(XML_DISALLOWED_CONTROL, '').trim() : ''
      const value = typeof item.value === 'string' ? item.value.replace(XML_DISALLOWED_CONTROL, '').trim() : ''
      if (!label || !value) {
        errors.push({ path: `specs[${index}]`, keyword: 'required', message: `specs[${index}] requires non-empty label and value.` })
        continue
      }
      if (label.length > POSTER_LIMITS.maxSpecLabelChars || value.length > POSTER_LIMITS.maxSpecValueChars) {
        errors.push({ path: `specs[${index}]`, keyword: 'maxLength', message: `specs[${index}] exceeds label/value length bounds.` })
        continue
      }
      items.push({ label, value })
    } else {
      errors.push({ path: `specs[${index}]`, keyword: 'type', message: `specs[${index}] must be a string or { label, value }.` })
    }
  }
  return items
}

/**
 * Validate and normalize a poster composition request from Tool or UI.
 * @param {unknown} input
 * @returns {{ ok: boolean, value: object|null, errors: Array<{ path: string, keyword: string, message: string }>, summary: string }}
 */
export function validatePosterComposeRequest(input) {
  /** @type {Array<{ path: string, keyword: string, message: string }>} */
  const errors = []
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return {
      ok: false,
      value: null,
      errors: [{ path: '<root>', keyword: 'type', message: 'Poster request must be an object.' }],
      summary: 'Poster request must be an object.',
    }
  }

  const template = input.template === undefined ? 'editorial-minimal' : input.template
  if (typeof template !== 'string' || !POSTER_TEMPLATES.includes(template)) {
    errors.push({
      path: 'template',
      keyword: 'enum',
      message: `template must be one of ${POSTER_TEMPLATES.join(', ')}.`,
    })
  }

  const rawSize = input.sizePreset ?? input.aspectRatio ?? 'poster-3x4'
  const sizePreset = normalizePosterSizePreset(rawSize)
  if (sizePreset === null) {
    errors.push({
      path: 'sizePreset',
      keyword: 'enum',
      message: `sizePreset must be one of ${Object.keys(POSTER_SIZE_PRESETS).join(', ')} (or 3:4, 9:16, 16:9, 1:1).`,
    })
  }

  let posterId = null
  if (input.posterId !== undefined && input.posterId !== null && input.posterId !== '') {
    if (typeof input.posterId !== 'string' || !POSTER_ID_PATTERN.test(input.posterId)) {
      errors.push({
        path: 'posterId',
        keyword: 'pattern',
        message: 'posterId must start with a letter or digit and use only letters, digits, ., _ or - (max 64 chars).',
      })
    } else {
      posterId = input.posterId
    }
  }

  const contentInput = input.content && typeof input.content === 'object' && !Array.isArray(input.content)
    ? input.content
    : input
  const rawHeadline = contentInput.headline ?? input.headline
  const headline = typeof rawHeadline === 'string'
    ? rawHeadline.replace(XML_DISALLOWED_CONTROL, '').trim()
    : ''
  if (!headline) {
    errors.push({ path: 'headline', keyword: 'required', message: 'headline is required and must be non-empty.' })
  } else if (headline.length > POSTER_LIMITS.maxHeadlineChars) {
    errors.push({ path: 'headline', keyword: 'maxLength', message: `headline must be at most ${POSTER_LIMITS.maxHeadlineChars} characters.` })
  }

  const subheadline = cleanOptionalText(contentInput.subheadline ?? input.subheadline, 'subheadline', POSTER_LIMITS.maxSubheadlineChars, errors)
  const eyebrow = cleanOptionalText(contentInput.eyebrow ?? input.eyebrow, 'eyebrow', POSTER_LIMITS.maxEyebrowChars, errors)
  const footer = cleanOptionalText(contentInput.footer ?? input.footer, 'footer', POSTER_LIMITS.maxFooterChars, errors)

  const rawBadges = contentInput.badges ?? input.badges
  /** @type {string[]} */
  const badges = []
  if (rawBadges !== undefined && rawBadges !== null) {
    if (!Array.isArray(rawBadges)) {
      errors.push({ path: 'badges', keyword: 'type', message: 'badges must be an array of strings.' })
    } else if (rawBadges.length > POSTER_LIMITS.maxBadges) {
      errors.push({ path: 'badges', keyword: 'maxItems', message: `badges accepts at most ${POSTER_LIMITS.maxBadges} items.` })
    } else {
      for (let i = 0; i < rawBadges.length; i++) {
        if (typeof rawBadges[i] !== 'string') {
          errors.push({ path: `badges[${i}]`, keyword: 'type', message: `badges[${i}] must be a string.` })
          continue
        }
        const cleaned = rawBadges[i].replace(XML_DISALLOWED_CONTROL, '').trim()
        if (!cleaned) continue
        if (cleaned.length > POSTER_LIMITS.maxBadgeChars) {
          errors.push({ path: `badges[${i}]`, keyword: 'maxLength', message: `badges[${i}] must be at most ${POSTER_LIMITS.maxBadgeChars} characters.` })
          continue
        }
        badges.push(cleaned)
      }
    }
  }

  const specs = normalizeSpecs(contentInput.specs ?? input.specs, errors)

  const themeInput = input.theme && typeof input.theme === 'object' && !Array.isArray(input.theme) ? input.theme : {}
  const mode = themeInput.mode === undefined ? 'auto' : themeInput.mode
  if (typeof mode !== 'string' || !POSTER_THEME_MODES.includes(mode)) {
    errors.push({ path: 'theme.mode', keyword: 'enum', message: `theme.mode must be one of ${POSTER_THEME_MODES.join(', ')}.` })
  }
  const accentColor = normalizeHexColor(themeInput.accentColor, 'theme.accentColor', errors)
  const textColor = normalizeHexColor(themeInput.textColor, 'theme.textColor', errors)
  const backgroundColor = normalizeHexColor(themeInput.backgroundColor, 'theme.backgroundColor', errors)
  let scrimOpacity = DEFAULT_SCRIM_BY_TEMPLATE[template] ?? 0.54
  if (themeInput.scrimOpacity !== undefined && themeInput.scrimOpacity !== null) {
    if (typeof themeInput.scrimOpacity !== 'number' || !Number.isFinite(themeInput.scrimOpacity) || themeInput.scrimOpacity < 0 || themeInput.scrimOpacity > 1) {
      errors.push({ path: 'theme.scrimOpacity', keyword: 'minimum', message: 'theme.scrimOpacity must be between 0 and 1.' })
    } else {
      scrimOpacity = themeInput.scrimOpacity
    }
  }

  const layoutInput = input.layout && typeof input.layout === 'object' && !Array.isArray(input.layout) ? input.layout : {}
  const align = layoutInput.align === undefined ? (DEFAULT_ALIGN_BY_TEMPLATE[template] ?? 'left') : layoutInput.align
  if (typeof align !== 'string' || !POSTER_ALIGNMENTS.includes(align)) {
    errors.push({ path: 'layout.align', keyword: 'enum', message: `layout.align must be one of ${POSTER_ALIGNMENTS.join(', ')}.` })
  }
  const imageFit = layoutInput.imageFit === undefined ? 'cover' : layoutInput.imageFit
  if (typeof imageFit !== 'string' || !POSTER_IMAGE_FITS.includes(imageFit)) {
    errors.push({ path: 'layout.imageFit', keyword: 'enum', message: `layout.imageFit must be one of ${POSTER_IMAGE_FITS.join(', ')}.` })
  }
  let safeMargin = 0.065
  if (layoutInput.safeMargin !== undefined && layoutInput.safeMargin !== null) {
    if (typeof layoutInput.safeMargin !== 'number' || !Number.isFinite(layoutInput.safeMargin) || layoutInput.safeMargin < 0.02 || layoutInput.safeMargin > 0.2) {
      errors.push({ path: 'layout.safeMargin', keyword: 'minimum', message: 'layout.safeMargin must be between 0.02 and 0.2.' })
    } else {
      safeMargin = layoutInput.safeMargin
    }
  }
  const showSafeGuides = layoutInput.showSafeGuides === true

  if (errors.length > 0) {
    return { ok: false, value: null, errors, summary: formatIssues(errors) }
  }

  const preset = POSTER_SIZE_PRESETS[sizePreset]
  return {
    ok: true,
    value: {
      posterId,
      template,
      sizePreset,
      width: preset.width,
      height: preset.height,
      content: { headline, subheadline, eyebrow, badges, specs, footer },
      theme: {
        mode,
        ...(accentColor ? { accentColor } : {}),
        ...(textColor ? { textColor } : {}),
        ...(backgroundColor ? { backgroundColor } : {}),
        scrimOpacity,
      },
      layout: { align, imageFit, safeMargin, showSafeGuides },
    },
    errors: [],
    summary: 'Poster request is valid.',
  }
}

/**
 * Validate a persisted PosterSpec v1 document against `poster-spec.schema.json`.
 * @param {unknown} doc
 * @returns {{ ok: boolean, errors: Array<{ path: string, keyword: string, message: string }>, summary: string }}
 */
export function validatePosterSpec(doc) {
  const issues = validatePosterDocument(doc)
  return {
    ok: issues.length === 0,
    errors: issues,
    summary: issues.length === 0 ? 'PosterSpec v1 is valid.' : formatIssues(issues),
  }
}

/**
 * Build the deterministic Host download route path for a composed poster.
 * @param {string} projectId
 * @param {string} posterId
 * @param {string} revision
 * @param {string} sha256
 * @param {string} [storeIdentity]
 * @returns {string}
 */
export function buildPosterDownloadUrl(projectId, posterId, revision, sha256, storeIdentity) {
  const params = new URLSearchParams({ revision, sha256 })
  if (typeof storeIdentity === 'string' && storeIdentity.length > 0) {
    params.set('storeIdentity', storeIdentity)
  }
  return `/deepblend/projects/${encodeURIComponent(projectId)}/posters/${encodeURIComponent(posterId)}/download?${params.toString()}`
}
