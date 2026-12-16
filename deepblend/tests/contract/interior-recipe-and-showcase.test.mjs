import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { sha256 } from '../../../packages/deepblend/contracts/lib/canonical.js'
import { compileSceneSpec, validateSceneSpec } from '../../../packages/deepblend/contracts/lib/scene-spec.js'
import {
  instantiateRecipe,
  instantiateRecipeLock,
  validateRecipePackage,
} from '../../../packages/deepblend/contracts/lib/recipe.js'
import { planRecipeGeometryEdit } from '../../../packages/deepblend/contracts/lib/recipe-parameters.js'
import { applyPatchToSpec } from '../../../packages/deepblend/contracts/lib/scene-patch.js'
import { validatePosterComposeRequest } from '../../../packages/deepblend/contracts/lib/poster-spec.js'
import { RecipeCatalog } from '../../../packages/deepblend/host/lib/recipe-catalog.js'

const ROOT = resolve(import.meta.dirname, '../../..')

function loadBundle(dir) {
  return {
    manifest: JSON.parse(readFileSync(join(dir, 'recipe.json'), 'utf8')),
    sceneBytes: readFileSync(join(dir, 'scene-spec.json')),
    previewBytes: readFileSync(join(dir, 'preview.png')),
  }
}

function lockOf(bundle, parameters = {}) {
  const instance = instantiateRecipe(bundle, parameters)
  const lock = {
    schemaVersion: 'deepblend.recipe-lock/v1',
    id: instance.recipe.id,
    version: instance.recipe.version,
    manifestSha256: instance.recipe.manifestSha256,
    inputSha256: instance.recipe.inputSha256,
    previewSha256: instance.recipe.previewSha256,
    valuesSha256: instance.recipe.valuesSha256,
    packageDigest: instance.recipe.manifestSha256,
    manifest: structuredClone(bundle.manifest),
    values: structuredClone(instance.values),
    sceneSource: bundle.sceneBytes.toString('utf8'),
  }
  return { lock, spec: instance.spec }
}

function applyPlan(spec, plan) {
  return applyPatchToSpec(spec, { baseRevision: 'r0001', operations: plan.operations }).spec
}

test('the 6th built-in recipe interior-living validates, moves coffee-table props coherently, and roundtrips locks', () => {
  const catalog = new RecipeCatalog()
  const list = catalog.list()
  assert.deepEqual(list.errors, [])
  const entry = list.recipes.find(item => item.id === 'deepblend.interior-living')
  assert.ok(entry, 'deepblend.interior-living must be listed by RecipeCatalog')
  assert.equal(entry.version, '1.0.0')
  assert.equal(entry.license, 'MIT')
  assert.equal(entry.parameters.length, 6)

  const bundle = loadBundle(join(ROOT, 'deepblend/recipes/interior-living'))
  assert.equal(validateRecipePackage(bundle).ok, true)
  const { lock, spec } = lockOf(bundle)
  assert.equal(spec.project.reviewMode, 'scene')
  assert.equal(spec.entities.length, 65)

  const tableParts = ['coffee-table-top', 'coffee-table-leg-fl', 'table-tray', 'ceramic-vase', 'art-book-bottom', 'art-book-top']
  const shifted = instantiateRecipe(bundle, { 'table-offset-x-mm': 220 }).spec
  for (const id of tableParts) {
    const before = spec.entities.find(entity => entity.id === id)
    const after = shifted.entities.find(entity => entity.id === id)
    assert.ok(Math.abs((after.transform.location[0] - before.transform.location[0]) - 0.22) < 1e-9,
      `${id} must shift +0.22 m on X`)
    assert.equal(after.transform.location[2], before.transform.location[2], `${id} Z height must stay grounded`)
  }

  // Geometric parameter edit + return to origin
  const planForward = planRecipeGeometryEdit(lock, spec, undefined, { 'table-offset-x-mm': -180 })
  const edited = applyPlan(spec, planForward)
  const planBack = planRecipeGeometryEdit(lock, edited, planForward.parameterState, { 'table-offset-x-mm': 0 })
  const restored = applyPlan(edited, planBack)
  assert.deepEqual(restored, spec)

  assert.throws(() => instantiateRecipe(bundle, { 'table-offset-x-mm': 999 }), { code: 'RECIPE_PARAMETER_INVALID' })
  assert.match(execFileSync(process.execPath, [join(ROOT, 'deepblend/tools/build-interior-living-recipe.mjs'), '--check'], { encoding: 'utf8' }), /verified/)
})

test('all 5 upgraded built-in recipes meet PR 5 specs while keeping historical saved locks compatible', () => {
  const catalog = new RecipeCatalog().list()
  const versions = Object.fromEntries(catalog.recipes.map(item => [item.id, item.version]))
  assert.deepEqual(versions, {
    'deepblend.glass-ceramic': '1.1.0',
    'deepblend.glazed-cup': '3.2.0',
    'deepblend.interior-living': '1.0.0',
    'deepblend.metal-lamp': '2.3.0',
    'deepblend.modular-speaker': '2.2.0',
    'deepblend.walnut-trivet': '1.3.0',
  })

  // 1. glass-ceramic 1.1.0: cap-offset-x-mm + coatWeight + 1600x1200 final profile
  const gc = loadBundle(join(ROOT, 'deepblend/recipes/glass-ceramic'))
  const gcDefault = instantiateRecipe(gc).spec
  const gcMoved = instantiateRecipe(gc, { 'cap-offset-x-mm': 51 }).spec
  assert.deepEqual(gcDefault.renderProfiles.final.resolution, [1600, 1200])
  assert.equal(gcDefault.materials.find(m => m.id === 'celadon-glaze').parameters.coatWeight, 0.42)
  assert.ok(Math.abs(gcMoved.entities.find(e => e.id === 'cap').transform.location[0] - 0.051) < 1e-12)
  assert.ok(Math.abs(gcMoved.entities.find(e => e.id === 'cap-inset').transform.location[0] - 0.051) < 1e-12)
  assert.deepEqual(gcMoved.entities.find(e => e.id === 'bottle'), gcDefault.entities.find(e => e.id === 'bottle'))

  // 2. glazed-cup 3.2.0: coaster below z=-0.0002 + camera placement works + v3.1 stays intact
  const cup = loadBundle(join(ROOT, 'deepblend/recipes/glazed-cup'))
  const cupDefault = instantiateRecipe(cup).spec
  const coaster = cupDefault.entities.find(e => e.id === 'coaster')
  assert.ok(coaster, 'glazed-cup 3.2.0 must include coaster entity')
  assert.ok(coaster.transform.location[2] + coaster.generator.depth / 2 <= -0.0002 + 1e-9)
  assert.equal(cupDefault.materials.find(m => m.id === 'glaze').parameters.coatWeight, 0.45)
  const cupTall = instantiateRecipe(cup, { 'cup-height-mm': 125 }).spec
  assert.notDeepEqual(cupTall.cameras.find(c => c.id === 'hero'), cupDefault.cameras.find(c => c.id === 'hero'))

  // 3. walnut-trivet 1.3.0: 16:9, 2560x1440, 48-frame orbit, bump 0.036, coatWeight 0.14
  const trivet = loadBundle(join(ROOT, 'deepblend/recipes/walnut-trivet'))
  const trivetDefault = instantiateRecipe(trivet).spec
  assert.equal(trivetDefault.project.aspectRatio, '16:9')
  assert.deepEqual(trivetDefault.renderProfiles.final.resolution, [2560, 1440])
  assert.equal(trivetDefault.shots?.[0]?.frameRange?.[1], 48)
  assert.equal(trivetDefault.animationTracks?.length, 2)
  assert.equal(trivetDefault.materials.find(m => m.id === 'walnut-lengthwise').texture.bump, 0.036)
  assert.equal(trivetDefault.materials.find(m => m.id === 'walnut-lengthwise').parameters.coatWeight, 0.14)

  // Historical saved locks from prior versions continue to instantiate and resize cleanly
  for (const [fixture, paramEdit] of [
    ['glass-ceramic-v1', { 'surface-roughness': 0.3 }],
    ['glazed-cup-v3.1', { 'cup-height-mm': 120 }],
    ['metal-lamp-v2.2', { 'shade-diameter-mm': 240 }],
    ['modular-speaker-v2.1', { 'cabinet-width-mm': 290 }],
    ['walnut-trivet-v1.2', { 'slat-spacing': 66 }],
  ]) {
    const oldBundle = loadBundle(join(ROOT, 'deepblend/tests/fixtures', fixture))
    const { lock, spec } = lockOf(oldBundle)
    const updated = instantiateRecipeLock(lock, paramEdit).spec
    assert.notDeepEqual(updated, spec, `${fixture} lock continuation must apply ${JSON.stringify(paramEdit)}`)
  }
})

test('interior-poster showcase manifest, scene, poster requests and outputs are valid and complete', () => {
  const caseDir = join(ROOT, 'deepblend/showcase/interior-poster')
  for (const required of ['README.md', 'BRIEF.md', 'CREDITS.md', 'agent-prompt.zh.txt', 'agent-prompt.en.txt', 'scene-spec.json', 'poster-spec.json', 'replay-case.mjs', 'manifest.json']) {
    assert.equal(existsSync(join(caseDir, required)), true, `missing showcase file ${required}`)
  }

  const sceneSpec = JSON.parse(readFileSync(join(caseDir, 'scene-spec.json'), 'utf8'))
  assert.equal(validateSceneSpec(sceneSpec).ok, true)
  assert.equal(sceneSpec.project.reviewMode, 'scene')
  assert.deepEqual(sceneSpec.renderProfiles.final.resolution, [2560, 1440])
  assert.ok(compileSceneSpec(sceneSpec).spec.entities.some(entity => entity.tags?.includes('subject-part')))

  const posterSpec = JSON.parse(readFileSync(join(caseDir, 'poster-spec.json'), 'utf8'))
  assert.equal(posterSpec.posters.length, 2)
  for (const item of posterSpec.posters) {
    const verdict = validatePosterComposeRequest(item.request)
    assert.equal(verdict.ok, true, verdict.summary)
  }

  const manifest = JSON.parse(readFileSync(join(caseDir, 'manifest.json'), 'utf8'))
  assert.equal(manifest.verification.shadowCatcherPass.filmTransparent, true)
  assert.equal(manifest.verification.shadowCatcherPass.isShadowCatcher, true)
  assert.equal(manifest.verification.editableSnapshot.includePosters, true)
  assert.ok(manifest.verification.editableSnapshot.blenderReopenObjects >= 65)
  assert.equal(manifest.images.length, 6)
  for (const image of manifest.images) {
    const abs = join(ROOT, image.path)
    assert.equal(existsSync(abs), true, `missing showcase image ${image.path}`)
    const bytes = readFileSync(abs)
    assert.equal(sha256(bytes), image.sha256)
  }
})
