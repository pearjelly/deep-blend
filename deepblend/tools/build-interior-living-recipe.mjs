#!/usr/bin/env node
/**
 * Build (or verify with `--check`) the 6th built-in recipe: `deepblend.interior-living` (暖光客厅).
 *
 * Self-contained procedural interior scene using `reviewMode: "scene"`, window-lit
 * architecture, layered living-room furniture, warm floor-lamp practical lighting,
 * and linked parameters. When building from scratch or `--render-preview`, renders
 * `preview.png` via real Blender and strips ancillary PNG text/time metadata.
 */

import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import LocalSubprocess from '@deepseek-ai/dsh-subprocess-local'
import Provider, { ProviderConfig } from '@deepblend/dsh-blender-provider-local'
import Studio from '@deepblend/dsh-blender-host'
import {
  compileSceneSpec,
  decodePng,
  instantiateRecipe,
  recipeCapabilitiesForScene,
  validateRecipePackage,
  validateSceneSpec,
} from '@deepblend/dsh-blender-contracts'

const ROOT = resolve(import.meta.dirname, '../..')
const TARGET = join(ROOT, 'deepblend/recipes/interior-living')
const LICENSE_TEXT = readFileSync(join(ROOT, 'deepblend/recipes/glass-ceramic/LICENSE'), 'utf8')
const CHECK_MODE = process.argv.includes('--check')
const RENDER_PREVIEW = process.argv.includes('--render-preview')

const sha = bytes => createHash('sha256').update(bytes).digest('hex')

/** Strip PNG text/time/exif metadata chunks while keeping encoded image chunks intact. */
function stripPngMetadata(pngBytes) {
  const chunks = [pngBytes.subarray(0, 8)]
  for (let offset = 8; offset < pngBytes.length;) {
    const end = offset + 12 + pngBytes.readUInt32BE(offset)
    assert(end <= pngBytes.length, 'Truncated PNG chunk')
    const kind = pngBytes.toString('ascii', offset + 4, offset + 8)
    if (!['tEXt', 'iTXt', 'zTXt', 'tIME', 'eXIf'].includes(kind)) {
      chunks.push(pngBytes.subarray(offset, end))
    }
    offset = end
  }
  return Buffer.concat(chunks)
}

/** Compute XYZ Euler angles pointing local -Z from `from` toward `to` with +Z world up. */
function aimEuler(from, to) {
  const dx = to[0] - from[0]
  const dy = to[1] - from[1]
  const dz = to[2] - from[2]
  const len = Math.hypot(dx, dy, dz)
  const d = [dx / len, dy / len, dz / len]
  const z = [-d[0], -d[1], -d[2]]
  let x = [d[1], -d[0], 0]
  const xLen = Math.hypot(x[0], x[1], x[2])
  if (xLen < 1e-6) {
    x = [1, 0, 0]
  } else {
    x = [x[0] / xLen, x[1] / xLen, 0]
  }
  const y = [
    z[1] * x[2] - z[2] * x[1],
    z[2] * x[0] - z[0] * x[2],
    z[0] * x[1] - z[1] * x[0],
  ]
  const r20 = x[2]
  const cy = Math.hypot(x[0], x[1])
  const rx = Number(Math.atan2(y[2], z[2]).toFixed(6))
  const ry = Number(Math.atan2(-r20, cy).toFixed(6))
  const rz = Number(Math.atan2(x[1], x[0]).toFixed(6))
  return [rx, ry, rz]
}

const boxEntity = (id, dimensions, location, materialId, { bevel, rotationEuler = [0, 0, 0], tags = ['subject-part'] } = {}) => ({
  id,
  type: 'generator',
  generator: {
    shape: bevel ? 'rounded_box' : 'cube',
    dimensions,
    ...(bevel ? { bevel } : {}),
  },
  materialId,
  transform: {
    location,
    rotationEuler,
    scale: [1, 1, 1],
  },
  ...(tags ? { tags } : {}),
})

const cylEntity = (id, radius, depth, location, materialId, { segments = 32, bevel, rotationEuler = [0, 0, 0], tags = ['subject-part'] } = {}) => ({
  id,
  type: 'generator',
  generator: {
    shape: 'cylinder',
    radius,
    depth,
    segments,
    ...(bevel ? { bevel } : {}),
  },
  materialId,
  transform: {
    location,
    rotationEuler,
    scale: [1, 1, 1],
  },
  ...(tags ? { tags } : {}),
})

export function buildInteriorLivingSceneSpec() {
  const materials = [
    {
      id: 'floor-oak',
      shader: 'principled',
      parameters: {
        baseColor: [0.27, 0.165, 0.095, 1],
        roughness: 0.42,
        metallic: 0,
        coatWeight: 0.16,
      },
      texture: {
        type: 'noise',
        scale: 32,
        detail: 3,
        stretch: [0.14, 3.2, 1],
        bump: 0.018,
        colorVariation: 0.24,
        roughnessVariation: 0.08,
      },
    },
    {
      id: 'wall-plaster',
      shader: 'principled',
      parameters: {
        baseColor: [0.81, 0.77, 0.7, 1],
        roughness: 0.88,
        metallic: 0,
      },
      texture: {
        type: 'noise',
        scale: 35,
        detail: 2,
        bump: 0.005,
        colorVariation: 0.025,
        roughnessVariation: 0.04,
      },
    },
    {
      id: 'rug-boucle',
      shader: 'principled',
      parameters: {
        baseColor: [0.71, 0.67, 0.6, 1],
        roughness: 0.95,
        metallic: 0,
      },
      texture: {
        type: 'noise',
        scale: 240,
        detail: 4,
        bump: 0.032,
        colorVariation: 0.09,
        roughnessVariation: 0.06,
      },
    },
    {
      id: 'sofa-linen',
      shader: 'principled',
      parameters: {
        baseColor: [0.64, 0.59, 0.52, 1],
        roughness: 0.88,
        metallic: 0,
      },
      texture: {
        type: 'noise',
        scale: 260,
        detail: 3,
        bump: 0.018,
        colorVariation: 0.048,
        roughnessVariation: 0.05,
      },
    },
    {
      id: 'pillow-terracotta',
      shader: 'principled',
      parameters: {
        baseColor: [0.54, 0.21, 0.12, 1],
        roughness: 0.86,
        metallic: 0,
      },
      texture: {
        type: 'noise',
        scale: 240,
        detail: 3,
        bump: 0.015,
        colorVariation: 0.04,
      },
    },
    {
      id: 'pillow-sage',
      shader: 'principled',
      parameters: {
        baseColor: [0.22, 0.31, 0.22, 1],
        roughness: 0.86,
        metallic: 0,
      },
      texture: {
        type: 'noise',
        scale: 240,
        detail: 3,
        bump: 0.015,
        colorVariation: 0.04,
      },
    },
    {
      id: 'walnut-wood',
      shader: 'principled',
      parameters: {
        baseColor: [0.125, 0.056, 0.025, 1],
        roughness: 0.36,
        metallic: 0,
        coatWeight: 0.2,
      },
      texture: {
        type: 'noise',
        scale: 72,
        detail: 2.5,
        stretch: [0.14, 2.5, 1.5],
        bump: 0.022,
        colorVariation: 0.32,
        roughnessVariation: 0.07,
      },
    },
    {
      id: 'brushed-brass',
      shader: 'principled',
      parameters: {
        baseColor: [0.76, 0.57, 0.27, 1],
        metallic: 0.96,
        roughness: 0.24,
      },
      texture: {
        type: 'noise',
        scale: 420,
        detail: 2,
        bump: 0.002,
        roughnessVariation: 0.04,
      },
    },
    {
      id: 'dark-bronze',
      shader: 'principled',
      parameters: {
        baseColor: [0.055, 0.048, 0.044, 1],
        metallic: 0.85,
        roughness: 0.36,
      },
    },
    {
      id: 'lamp-shade-linen',
      shader: 'principled',
      parameters: {
        baseColor: [0.92, 0.83, 0.67, 1],
        roughness: 0.75,
        metallic: 0,
        emissionColor: [1, 0.74, 0.4, 1],
        emissionStrength: 1.8,
      },
    },
    {
      id: 'opal-warm',
      shader: 'emission',
      parameters: {
        emissionColor: [1, 0.76, 0.42, 1],
        emissionStrength: 14,
      },
    },
    {
      id: 'ceramic-cream',
      shader: 'principled',
      parameters: {
        baseColor: [0.78, 0.74, 0.66, 1],
        roughness: 0.24,
        metallic: 0,
        coatWeight: 0.38,
      },
      texture: {
        type: 'noise',
        scale: 500,
        detail: 2,
        bump: 0.002,
        colorVariation: 0.02,
      },
    },
    {
      id: 'foliage-olive',
      shader: 'principled',
      parameters: {
        baseColor: [0.14, 0.28, 0.12, 1],
        roughness: 0.44,
        metallic: 0,
        coatWeight: 0.14,
      },
    },
    {
      id: 'book-cloth',
      shader: 'principled',
      parameters: {
        baseColor: [0.19, 0.23, 0.27, 1],
        roughness: 0.75,
        metallic: 0,
      },
    },
    {
      id: 'art-canvas',
      shader: 'principled',
      parameters: {
        baseColor: [0.79, 0.75, 0.68, 1],
        roughness: 0.84,
        metallic: 0,
      },
    },
    {
      id: 'art-ochre',
      shader: 'principled',
      parameters: {
        baseColor: [0.62, 0.34, 0.16, 1],
        roughness: 0.72,
        metallic: 0,
      },
    },
    {
      id: 'sky-courtyard',
      shader: 'emission',
      parameters: {
        emissionColor: [0.96, 0.91, 0.82, 1],
        emissionStrength: 1.65,
      },
    },
  ]

  // Room architecture and enclosure
  const architecture = [
    {
      id: 'floor',
      type: 'generator',
      generator: { shape: 'plane', size: 12 },
      materialId: 'floor-oak',
      transform: { location: [0, 0, 0], rotationEuler: [0, 0, 0], scale: [1, 1, 1] },
      tags: ['environment'],
    },
    boxEntity('back-wall', [6.8, 0.16, 3.1], [0, 2.38, 1.55], 'wall-plaster', { tags: ['environment'] }),
    boxEntity('right-wall', [0.16, 5.4, 3.1], [3.32, -0.24, 1.55], 'wall-plaster', { tags: ['environment'] }),
    boxEntity('ceiling', [6.8, 5.4, 0.12], [0, -0.24, 3.16], 'wall-plaster', { tags: ['environment'] }),
    boxEntity('baseboard-back', [6.48, 0.018, 0.1], [0, 2.291, 0.05], 'walnut-wood', { tags: ['environment'] }),
    boxEntity('baseboard-left', [0.018, 4.9, 0.1], [-2.391, -0.15, 0.05], 'walnut-wood', { tags: ['environment'] }),
    // Left wall around window opening: x = -2.48, opening y in [-0.75, 1.45], z in [0.36, 2.46]
    boxEntity('wall-left-sill', [0.16, 5.2, 0.36], [-2.48, -0.22, 0.18], 'wall-plaster', { tags: ['environment'] }),
    boxEntity('wall-left-header', [0.16, 5.2, 0.64], [-2.48, -0.22, 2.78], 'wall-plaster', { tags: ['environment'] }),
    boxEntity('wall-left-front', [0.16, 2.07, 2.1], [-2.48, -1.785, 1.41], 'wall-plaster', { tags: ['environment'] }),
    boxEntity('wall-left-rear', [0.16, 0.93, 2.1], [-2.48, 1.915, 1.41], 'wall-plaster', { tags: ['environment'] }),
    boxEntity('window-sill', [0.24, 2.28, 0.032], [-2.44, 0.35, 0.36], 'walnut-wood', { bevel: { width: 0.005, segments: 2 }, tags: ['environment'] }),
    boxEntity('window-frame-top', [0.05, 2.2, 0.045], [-2.48, 0.35, 2.4375], 'dark-bronze', { tags: ['environment'] }),
    boxEntity('window-frame-bottom', [0.05, 2.2, 0.045], [-2.48, 0.35, 0.398], 'dark-bronze', { tags: ['environment'] }),
    boxEntity('window-frame-front', [0.05, 0.045, 2.085], [-2.48, -0.7275, 1.4175], 'dark-bronze', { tags: ['environment'] }),
    boxEntity('window-frame-rear', [0.05, 0.045, 2.085], [-2.48, 1.4275, 1.4175], 'dark-bronze', { tags: ['environment'] }),
    boxEntity('window-mullion-center', [0.045, 0.04, 2.04], [-2.48, 0.35, 1.4175], 'dark-bronze', { tags: ['environment'] }),
    boxEntity('window-transom', [0.045, 2.155, 0.036], [-2.48, 0.35, 1.88], 'dark-bronze', { tags: ['environment'] }),
    // Low sunlit courtyard garden parapet outside window so infinite sun rays pass cleanly overhead
    boxEntity('exterior-courtyard-wall', [0.18, 6.0, 0.9], [-4.4, 0.6, 0.45], 'wall-plaster', { tags: ['environment'] }),
    boxEntity('exterior-garden-hedge', [0.45, 5.2, 0.45], [-4.05, 0.6, 0.68], 'foliage-olive', { bevel: { width: 0.08, segments: 2 }, tags: ['environment'] }),
  ]

  // Woven rug resting flush on z = 0
  const rug = [
    boxEntity('area-rug', [2.75, 2.1, 0.014], [0.15, 0.45, 0.007], 'rug-boucle', {
      bevel: { width: 0.005, segments: 2 },
      tags: ['subject-part'],
    }),
  ]

  // Hero 3-seat linen sofa resting at y = 1.52; non-overlapping base and arms
  const sofaX = 0.08
  const sofaY = 1.52
  const sofa = [
    cylEntity('sofa-leg-fl', 0.022, 0.14, [sofaX - 0.96, sofaY - 0.34, 0.07], 'walnut-wood', { bevel: { width: 0.003, segments: 2 } }),
    cylEntity('sofa-leg-fr', 0.022, 0.14, [sofaX + 0.96, sofaY - 0.34, 0.07], 'walnut-wood', { bevel: { width: 0.003, segments: 2 } }),
    cylEntity('sofa-leg-bl', 0.022, 0.14, [sofaX - 0.96, sofaY + 0.34, 0.07], 'walnut-wood', { bevel: { width: 0.003, segments: 2 } }),
    cylEntity('sofa-leg-br', 0.022, 0.14, [sofaX + 0.96, sofaY + 0.34, 0.07], 'walnut-wood', { bevel: { width: 0.003, segments: 2 } }),
    boxEntity('sofa-plinth', [2.14, 0.86, 0.055], [sofaX, sofaY, 0.1675], 'walnut-wood', { bevel: { width: 0.006, segments: 2 } }),
    boxEntity('sofa-base', [1.8, 0.84, 0.12], [sofaX, sofaY, 0.255], 'sofa-linen', { bevel: { width: 0.016, segments: 3 } }),
    boxEntity('sofa-seat-left', [0.89, 0.78, 0.145], [sofaX - 0.452, sofaY - 0.03, 0.385], 'sofa-linen', {
      bevel: { width: 0.032, segments: 4 },
      tags: ['hero-product', 'subject-part'],
    }),
    boxEntity('sofa-seat-right', [0.89, 0.78, 0.145], [sofaX + 0.452, sofaY - 0.03, 0.385], 'sofa-linen', {
      bevel: { width: 0.032, segments: 4 },
      tags: ['hero-product', 'subject-part'],
    }),
    boxEntity('sofa-back', [1.78, 0.22, 0.48], [sofaX, sofaY + 0.31, 0.555], 'sofa-linen', {
      bevel: { width: 0.038, segments: 4 },
      tags: ['hero-product', 'subject-part'],
    }),
    boxEntity('sofa-arm-left', [0.16, 0.84, 0.36], [sofaX - 0.985, sofaY, 0.375], 'sofa-linen', { bevel: { width: 0.026, segments: 3 } }),
    boxEntity('sofa-arm-right', [0.16, 0.84, 0.36], [sofaX + 0.985, sofaY, 0.375], 'sofa-linen', { bevel: { width: 0.026, segments: 3 } }),
    boxEntity('sofa-cushion-left', [0.42, 0.15, 0.4], [sofaX - 0.64, sofaY + 0.12, 0.63], 'pillow-terracotta', {
      bevel: { width: 0.045, segments: 4 },
      rotationEuler: [-0.24, 0.06, 0.28],
    }),
    boxEntity('sofa-cushion-right', [0.42, 0.15, 0.4], [sofaX + 0.64, sofaY + 0.12, 0.63], 'pillow-sage', {
      bevel: { width: 0.045, segments: 4 },
      rotationEuler: [-0.24, -0.05, -0.26],
    }),
  ]

  // Walnut coffee table resting on area-rug (top z = 0.014); tabletop at z = 0.400
  const tableX = 0.15
  const tableY = 0.25
  const coffeeTable = [
    cylEntity('coffee-table-leg-fl', 0.021, 0.35, [tableX - 0.46, tableY - 0.22, 0.189], 'walnut-wood', { bevel: { width: 0.003, segments: 2 } }),
    cylEntity('coffee-table-leg-fr', 0.021, 0.35, [tableX + 0.46, tableY - 0.22, 0.189], 'walnut-wood', { bevel: { width: 0.003, segments: 2 } }),
    cylEntity('coffee-table-leg-bl', 0.021, 0.35, [tableX - 0.46, tableY + 0.22, 0.189], 'walnut-wood', { bevel: { width: 0.003, segments: 2 } }),
    cylEntity('coffee-table-leg-br', 0.021, 0.35, [tableX + 0.46, tableY + 0.22, 0.189], 'walnut-wood', { bevel: { width: 0.003, segments: 2 } }),
    boxEntity('coffee-table-top', [1.14, 0.62, 0.036], [tableX, tableY, 0.382], 'walnut-wood', {
      bevel: { width: 0.009, segments: 3 },
      tags: ['hero-product', 'subject-part'],
    }),
    cylEntity('table-tray', 0.145, 0.014, [tableX - 0.18, tableY + 0.03, 0.407], 'walnut-wood', { segments: 48, bevel: { width: 0.002, segments: 2 } }),
    {
      id: 'ceramic-vase',
      type: 'generator',
      generator: {
        shape: 'lathe',
        segments: 48,
        profile: [
          [0, 0],
          [0.048, 0],
          [0.068, 0.038],
          [0.072, 0.088],
          [0.056, 0.14],
          [0.034, 0.182],
          [0.036, 0.205],
          [0.03, 0.205],
          [0.028, 0.175],
          [0.044, 0.135],
          [0.048, 0.02],
          [0, 0.012],
        ],
      },
      materialId: 'ceramic-cream',
      transform: { location: [tableX - 0.18, tableY + 0.03, 0.414], rotationEuler: [0, 0, 0], scale: [1, 1, 1] },
      tags: ['detail', 'subject-part'],
    },
    {
      id: 'vase-stem-1',
      type: 'generator',
      generator: {
        shape: 'curve',
        path: [
          [0, 0, 0.16],
          [0.015, 0.008, 0.25],
          [0.052, 0.02, 0.34],
          [0.085, 0.025, 0.41],
        ],
        radius: 0.003,
        pathInterpolation: 'bezier',
        curveResolution: 12,
        capEnds: true,
      },
      materialId: 'foliage-olive',
      transform: { location: [tableX - 0.18, tableY + 0.03, 0.414], rotationEuler: [0, 0, 0], scale: [1, 1, 1] },
      tags: ['subject-part'],
    },
    {
      id: 'vase-stem-2',
      type: 'generator',
      generator: {
        shape: 'curve',
        path: [
          [0, 0, 0.16],
          [-0.018, -0.01, 0.24],
          [-0.048, -0.022, 0.32],
          [-0.072, -0.015, 0.38],
        ],
        radius: 0.0028,
        pathInterpolation: 'bezier',
        curveResolution: 12,
        capEnds: true,
      },
      materialId: 'foliage-olive',
      transform: { location: [tableX - 0.18, tableY + 0.03, 0.414], rotationEuler: [0, 0, 0], scale: [1, 1, 1] },
      tags: ['subject-part'],
    },
    boxEntity('art-book-bottom', [0.28, 0.21, 0.024], [tableX + 0.22, tableY - 0.04, 0.412], 'book-cloth', {
      bevel: { width: 0.002, segments: 2 },
      rotationEuler: [0, 0, 0.08],
    }),
    boxEntity('art-book-top', [0.24, 0.18, 0.018], [tableX + 0.23, tableY - 0.035, 0.433], 'ceramic-cream', {
      bevel: { width: 0.002, segments: 2 },
      rotationEuler: [0, 0, -0.12],
    }),
  ]

  // Brass + linen floor lamp in reading corner (x = -1.36, y = 1.50)
  const lampX = -1.36
  const lampY = 1.5
  const floorLamp = [
    cylEntity('floor-lamp-base', 0.15, 0.026, [lampX, lampY, 0.013], 'dark-bronze', { segments: 48, bevel: { width: 0.004, segments: 2 } }),
    cylEntity('floor-lamp-stem', 0.012, 1.38, [lampX, lampY, 0.716], 'brushed-brass', { segments: 24 }),
    {
      id: 'floor-lamp-arm',
      type: 'generator',
      generator: {
        shape: 'curve',
        path: [
          [lampX, lampY, 1.4],
          [lampX + 0.04, lampY - 0.02, 1.55],
          [lampX + 0.14, lampY - 0.06, 1.59],
          [lampX + 0.22, lampY - 0.08, 1.49],
        ],
        radius: 0.009,
        pathInterpolation: 'bezier',
        curveResolution: 14,
        capEnds: true,
      },
      materialId: 'brushed-brass',
      transform: { location: [0, 0, 0], rotationEuler: [0, 0, 0], scale: [1, 1, 1] },
      tags: ['subject-part'],
    },
    {
      id: 'floor-lamp-shade',
      type: 'generator',
      generator: {
        shape: 'lathe',
        segments: 48,
        closedProfile: true,
        profile: [
          [0.19, 0],
          [0.185, 0],
          [0.15, 0.26],
          [0.155, 0.26],
        ],
      },
      materialId: 'lamp-shade-linen',
      transform: { location: [lampX + 0.22, lampY - 0.08, 1.25], rotationEuler: [0, 0, 0], scale: [1, 1, 1] },
      tags: ['subject-part'],
    },
    {
      id: 'floor-lamp-bulb',
      type: 'generator',
      generator: { shape: 'uv_sphere', radius: 0.036, segments: 20, ringCount: 12 },
      materialId: 'opal-warm',
      transform: { location: [lampX + 0.22, lampY - 0.08, 1.38], rotationEuler: [0, 0, 0], scale: [1, 1, 1] },
      tags: ['subject-part'],
    },
  ]

  // Wall framed artwork + side table + ceramic cup + indoor potted plant
  const wallAndCorner = [
    boxEntity('art-frame', [1.18, 0.04, 0.84], [sofaX, 2.28, 1.56], 'walnut-wood', { bevel: { width: 0.004, segments: 2 } }),
    boxEntity('art-mat', [1.1, 0.025, 0.76], [sofaX, 2.27, 1.56], 'art-canvas'),
    boxEntity('art-relief-1', [0.38, 0.018, 0.46], [sofaX - 0.16, 2.256, 1.59], 'art-ochre', { bevel: { width: 0.003, segments: 2 } }),
    cylEntity('art-relief-2', 0.16, 0.018, [sofaX + 0.19, 2.256, 1.48], 'pillow-sage', { segments: 40, rotationEuler: [Math.PI / 2, 0, 0] }),
    // Right-side walnut side table & accent cup
    cylEntity('side-table-top', 0.23, 0.024, [1.5, 1.46, 0.52], 'walnut-wood', { segments: 48, bevel: { width: 0.005, segments: 2 } }),
    cylEntity('side-table-stem', 0.025, 0.49, [1.5, 1.46, 0.263], 'dark-bronze', { segments: 24 }),
    cylEntity('side-table-base', 0.145, 0.018, [1.5, 1.46, 0.009], 'dark-bronze', { segments: 36, bevel: { width: 0.003, segments: 2 } }),
    cylEntity('side-table-cup', 0.04, 0.075, [1.46, 1.44, 0.5695], 'ceramic-cream', { segments: 32, bevel: { width: 0.003, segments: 2 } }),
    // Corner potted plant at [1.82, 1.64, 0]
    {
      id: 'planter-pot',
      type: 'generator',
      generator: {
        shape: 'lathe',
        segments: 40,
        profile: [
          [0, 0],
          [0.14, 0],
          [0.19, 0.3],
          [0.182, 0.34],
          [0.164, 0.34],
          [0.17, 0.28],
          [0, 0.28],
        ],
      },
      materialId: 'ceramic-cream',
      transform: { location: [1.82, 1.64, 0], rotationEuler: [0, 0, 0], scale: [1, 1, 1] },
      tags: ['subject-part'],
    },
    {
      id: 'plant-stem-main',
      type: 'generator',
      generator: {
        shape: 'curve',
        path: [
          [1.82, 1.64, 0.26],
          [1.79, 1.61, 0.62],
          [1.72, 1.57, 0.96],
          [1.66, 1.52, 1.24],
        ],
        radius: 0.012,
        pathInterpolation: 'bezier',
        curveResolution: 12,
        capEnds: true,
      },
      materialId: 'walnut-wood',
      transform: { location: [0, 0, 0], rotationEuler: [0, 0, 0], scale: [1, 1, 1] },
      tags: ['subject-part'],
    },
    {
      id: 'plant-stem-side',
      type: 'generator',
      generator: {
        shape: 'curve',
        path: [
          [1.82, 1.64, 0.26],
          [1.87, 1.58, 0.56],
          [1.95, 1.5, 0.84],
        ],
        radius: 0.009,
        pathInterpolation: 'bezier',
        curveResolution: 12,
        capEnds: true,
      },
      materialId: 'walnut-wood',
      transform: { location: [0, 0, 0], rotationEuler: [0, 0, 0], scale: [1, 1, 1] },
      tags: ['subject-part'],
    },
    ...[
      ['plant-leaf-1', [1.65, 1.5, 1.24], [0.42, 0.2, -0.6], [0.11, 0.18, 0.01]],
      ['plant-leaf-2', [1.74, 1.58, 1.08], [-0.35, -0.3, 0.5], [0.1, 0.16, 0.01]],
      ['plant-leaf-3', [1.68, 1.67, 0.96], [0.3, -0.25, 1.2], [0.1, 0.16, 0.01]],
      ['plant-leaf-4', [1.96, 1.48, 0.86], [0.48, -0.2, -1.1], [0.095, 0.15, 0.01]],
      ['plant-leaf-5', [1.88, 1.53, 0.72], [-0.3, 0.28, -0.4], [0.09, 0.145, 0.01]],
    ].map(([id, location, rotationEuler, scale]) => ({
      id,
      type: 'generator',
      generator: { shape: 'uv_sphere', radius: 1, segments: 18, ringCount: 10 },
      materialId: 'foliage-olive',
      transform: { location, rotationEuler, scale },
      tags: ['subject-part'],
    })),
  ]

  return {
    schemaVersion: 'deepblend.scene/v1',
    project: {
      id: 'interior-living',
      title: '暖光客厅',
      goal: 'Warm sunlit architectural living room with a windowed wall, oak flooring, boucle rug, linen sofa, walnut coffee table, brass floor lamp, framed relief art and indoor foliage, authored with multi-subject scene review.',
      units: 'metric',
      fps: 24,
      frameStart: 1,
      frameEnd: 48,
      aspectRatio: '16:9',
      activeCamera: 'hero',
      reviewMode: 'scene',
    },
    materials,
    entities: [...architecture, ...rug, ...sofa, ...coffeeTable, ...floorLamp, ...wallAndCorner],
    lights: [
      {
        id: 'window-sun',
        type: 'sun',
        energy: 15,
        angle: 0.035,
        color: [1, 0.85, 0.62, 1],
        transform: {
          location: [-4.2, -0.9, 3.0],
          rotationEuler: aimEuler([-4.2, -0.9, 3.0], [0.5, 0.75, 0.2]),
          scale: [1, 1, 1],
        },
      },
      {
        id: 'window-sky-fill',
        type: 'area',
        energy: 52,
        size: 1.9,
        color: [0.84, 0.91, 1, 1],
        transform: {
          location: [-2.35, 0.35, 1.45],
          rotationEuler: aimEuler([-2.35, 0.35, 1.45], [0.6, 0.65, 0.55]),
          scale: [1, 1, 1],
        },
      },
      {
        id: 'floor-lamp-glow',
        type: 'point',
        energy: 110,
        size: 0.14,
        color: [1, 0.7, 0.32, 1],
        transform: {
          location: [lampX + 0.22, lampY - 0.08, 1.32],
          rotationEuler: [0, 0, 0],
          scale: [1, 1, 1],
        },
      },
      {
        id: 'room-bounce-fill',
        type: 'area',
        energy: 28,
        size: 2.8,
        color: [0.98, 0.95, 0.9, 1],
        transform: {
          location: [1.85, -1.65, 2.65],
          rotationEuler: aimEuler([1.85, -1.65, 2.65], [0.05, 0.9, 0.6]),
          scale: [1, 1, 1],
        },
      },
    ],
    cameras: [
      {
        id: 'hero',
        role: 'active-camera',
        lens: 28,
        sensorWidth: 36,
        clipping: [0.05, 50],
        transform: { location: [2.02, -2.28, 1.24], scale: [1, 1, 1] },
        targetPoint: [-0.08, 0.9, 0.68],
      },
      {
        id: 'sofa-nook',
        role: 'three-quarter',
        lens: 38,
        sensorWidth: 36,
        clipping: [0.05, 50],
        transform: { location: [0.92, -1.42, 1.06], scale: [1, 1, 1] },
        targetPoint: [-0.62, 1.35, 0.76],
      },
      {
        id: 'table-detail',
        role: 'detail',
        lens: 65,
        sensorWidth: 36,
        clipping: [0.05, 50],
        transform: { location: [0.9, -0.78, 0.78], scale: [1, 1, 1] },
        targetPoint: [0.12, 0.25, 0.43],
      },
      {
        id: 'overview',
        role: 'top',
        lens: 26,
        sensorWidth: 36,
        clipping: [0.05, 50],
        transform: { location: [0.22, -1.75, 2.55], scale: [1, 1, 1] },
        targetPoint: [0.05, 0.88, 0.45],
      },
    ],
    shots: [
      {
        id: 'living-hero',
        cameraId: 'hero',
        frameRange: [1, 48],
        description: 'Warm afternoon sunlight across the oak floor, linen sofa, coffee table and brass floor lamp.',
      },
    ],
    animationTracks: [],
    renderProfiles: {
      preview: {
        engine: 'cycles',
        resolution: [960, 540],
        samples: 48,
        filmTransparent: false,
        colorManagement: {
          viewTransform: 'AgX',
          exposure: 0,
        },
        maxSamplesBudget: 128,
      },
      final: {
        engine: 'cycles',
        resolution: [2560, 1440],
        samples: 128,
        filmTransparent: false,
        colorManagement: {
          viewTransform: 'AgX',
          exposure: 0,
        },
        maxSamplesBudget: 256,
      },
    },
    assets: [],
    world: {
      color: [0.86, 0.89, 0.95, 1],
      strength: 0.38,
    },
  }
}

export function buildInteriorLivingManifest(sceneBytes, previewBytes, scene) {
  const material = id => scene.materials.find(item => item.id === id)
  const coffeeTableGroup = [
    'coffee-table-leg-fl',
    'coffee-table-leg-fr',
    'coffee-table-leg-bl',
    'coffee-table-leg-br',
    'coffee-table-top',
    'table-tray',
    'ceramic-vase',
    'vase-stem-1',
    'vase-stem-2',
    'art-book-bottom',
    'art-book-top',
  ]
  return {
    schemaVersion: 'deepblend.recipe/v1',
    id: 'deepblend.interior-living',
    version: '1.0.0',
    title: '暖光客厅',
    description: '带开窗墙体、橡木地板、编织地毯、亚麻沙发、胡桃木茶几、黄铜落地灯与绿植的多主体室内空间配方；默认开启 scene 多主体视觉评审，支持沙发面料、胡桃木色、墙面色调、茶几横向位置与曝光调节。',
    author: {
      name: 'DeepBlend contributors',
      url: 'https://github.com/pearjelly/deep-blend',
    },
    license: 'MIT',
    source: {
      url: 'https://github.com/pearjelly/deep-blend',
      note: 'Original self-contained procedural warm living-room recipe using reviewMode "scene" and multi-camera interior framing. SceneSpec bytes and native Blender Cycles preview are pinned by SHA-256.',
    },
    compatibility: {
      sceneSchemaVersion: 'deepblend.scene/v1',
      capabilities: [...recipeCapabilitiesForScene(scene), 'recipe.geometry-bindings'].sort(),
    },
    input: {
      path: 'scene-spec.json',
      sha256: sha(sceneBytes),
    },
    preview: {
      path: 'preview.png',
      sha256: sha(previewBytes),
      mediaType: 'image/png',
      alt: '暖光客厅默认参数的实际 Blender Cycles 主视角渲染',
    },
    parameters: [
      {
        id: 'sofa-color',
        title: '沙发面料色',
        description: '调整主沙发亚麻织物与底座包布颜色。',
        type: 'color',
        default: material('sofa-linen').parameters.baseColor.slice(0, 3),
        bindings: [{ kind: 'material', materialId: 'sofa-linen', property: 'baseColor' }],
      },
      {
        id: 'wood-tone',
        title: '胡桃木色',
        description: '同步调整茶几、托盘、踢脚线、沙发底座木框与画框木色。',
        type: 'color',
        default: material('walnut-wood').parameters.baseColor.slice(0, 3),
        bindings: [{ kind: 'material', materialId: 'walnut-wood', property: 'baseColor' }],
      },
      {
        id: 'wall-tone',
        title: '墙面漆色',
        description: '调整客厅主墙面与建筑立面的暖调涂料颜色。',
        type: 'color',
        default: material('wall-plaster').parameters.baseColor.slice(0, 3),
        bindings: [{ kind: 'material', materialId: 'wall-plaster', property: 'baseColor' }],
      },
      {
        id: 'table-offset-x-mm',
        title: '茶几横向位移（mm）',
        description: '沿客厅横向同步移动胡桃木茶几及桌面花瓶、画册摆件，保持全部摆件与桌面接触。',
        type: 'number',
        default: 0,
        minimum: -220,
        maximum: 220,
        bindings: coffeeTableGroup.map(entityId => ({
          kind: 'entity',
          entityId,
          property: 'location',
          axis: 'x',
          multiplier: 0.001,
        })),
      },
      {
        id: 'wood-roughness',
        title: '木作光泽粗糙度',
        description: '调整胡桃木茶几与木作表面的哑光程度；数值越小越亮。',
        type: 'number',
        default: material('walnut-wood').parameters.roughness,
        minimum: 0.2,
        maximum: 0.55,
        bindings: [{ kind: 'material', materialId: 'walnut-wood', property: 'roughness' }],
      },
      {
        id: 'exposure',
        title: '摄影曝光',
        description: '调整整体室内画面的明暗，预览和成品同步生效。',
        type: 'number',
        default: scene.renderProfiles.preview.colorManagement.exposure,
        minimum: -1,
        maximum: 1,
        bindings: ['preview', 'final'].map(profile => ({
          kind: 'render-profile',
          profile,
          property: 'exposure',
        })),
      },
    ],
  }
}

async function renderNativePreview(sceneBytes) {
  const blender = process.env.DEEPBLEND_BLENDER_PATH ?? join(ROOT, '.tools/Blender.app/Contents/MacOS/Blender')
  if (!existsSync(blender)) throw new Error(`Blender executable not found at ${blender}`)
  const scratch = mkdtempSync(join(tmpdir(), 'deepblend-interior-living-'))
  const ctx = new Context()
  try {
    ctx.plugin(LocalSubprocess)
    ctx.plugin(Provider, ProviderConfig({ blenderPath: blender, workspaceRoot: scratch, timeoutMs: 240_000 }))
    ctx.plugin(Studio, { workspaceRoot: scratch, projectsRoot: join(scratch, 'projects'), maxPreviewSamples: 64 })
    await new Promise(resolveDelay => setTimeout(resolveDelay, 250))
    const studio = ctx.get('blenderStudio')
    const sceneSpec = JSON.parse(sceneBytes)
    const created = await studio.createProject({
      title: 'interior-living-preview-build',
      sceneSpec,
      saveCheckpoint: true,
      renderPreview: true,
      previewCameraId: 'hero',
    })
    const preview = created.revision.previews.at(-1)
    const artifact = await studio.readArtifact({ projectId: created.projectId, path: preview.path })
    const stripped = stripPngMetadata(artifact.bytes)
    assert.equal(decodePng(stripped).width, sceneSpec.renderProfiles.preview.resolution[0])
    return stripped
  } finally {
    await ctx.fiber.dispose().catch(() => {})
    rmSync(scratch, { recursive: true, force: true })
  }
}

async function main() {
  const scene = buildInteriorLivingSceneSpec()
  const checkedSpec = validateSceneSpec(scene)
  assert.equal(checkedSpec.ok, true, checkedSpec.summary)
  const sceneBytes = Buffer.from(JSON.stringify(scene, null, 2) + '\n')

  if (CHECK_MODE) {
    const manifest = JSON.parse(readFileSync(join(TARGET, 'recipe.json'), 'utf8'))
    const diskScene = readFileSync(join(TARGET, 'scene-spec.json'))
    const diskPreview = readFileSync(join(TARGET, 'preview.png'))
    const diskLicense = readFileSync(join(TARGET, 'LICENSE'), 'utf8')
    assert.deepEqual(diskScene, sceneBytes, 'interior-living/scene-spec.json differs from builder')
    assert.equal(diskLicense, LICENSE_TEXT, 'interior-living/LICENSE differs')
    const expectedManifest = buildInteriorLivingManifest(sceneBytes, diskPreview, scene)
    assert.deepEqual(manifest, expectedManifest, 'interior-living/recipe.json differs from builder')
    const bundle = { manifest, sceneBytes: diskScene, previewBytes: diskPreview }
    const verdict = validateRecipePackage(bundle)
    assert.equal(verdict.ok, true, verdict.summary)
    assert.deepEqual(instantiateRecipe(bundle).spec, compileSceneSpec(scene).spec)
    console.log('Interior living 1.0.0 verified against builder and pinned preview.')
    return
  }

  mkdirSync(TARGET, { recursive: true })
  const previewPath = join(TARGET, 'preview.png')
  const previewBytes = RENDER_PREVIEW || !existsSync(previewPath)
    ? await renderNativePreview(sceneBytes)
    : stripPngMetadata(readFileSync(previewPath))
  const manifest = buildInteriorLivingManifest(sceneBytes, previewBytes, scene)
  const bundle = { manifest, sceneBytes, previewBytes }
  const verdict = validateRecipePackage(bundle)
  assert.equal(verdict.ok, true, verdict.summary)
  assert.deepEqual(instantiateRecipe(bundle).spec, compileSceneSpec(scene).spec)

  writeFileSync(join(TARGET, 'scene-spec.json'), sceneBytes)
  writeFileSync(join(TARGET, 'preview.png'), previewBytes)
  writeFileSync(join(TARGET, 'recipe.json'), JSON.stringify(manifest, null, 2) + '\n')
  writeFileSync(join(TARGET, 'LICENSE'), LICENSE_TEXT)
  console.log(`Interior living 1.0.0 built (${sceneBytes.length} B spec, ${previewBytes.length} B preview).`)
}

main().catch(error => {
  console.error(error)
  process.exitCode = 1
})
