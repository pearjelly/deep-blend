/** Real catalog, Host transactions and UI routes; no Blender needed for data-only commits. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import BlenderStudio, { StudioConfig } from '@deepblend/dsh-blender-host'
import { instantiateRecipeLock, requiredSceneFeatures, sha256, HOST_API_VERSION, CREATION_REQUEST_VERSION } from '@deepblend/dsh-blender-contracts'
import { RecipeCatalog, BUILTIN_RECIPES } from '../../../packages/deepblend/host/lib/recipe-catalog.js'
import { createHandlers, statusForError } from '@deepblend/dsh-blender-ui'
import { composeToolPlane } from '../lib/tool-plane-harness.mjs'
import { loadClientBundle } from '../lib/client-bundle.mjs'

function setup(t, recipeName = 'metal-lamp') {
  const root = mkdtempSync(join(tmpdir(), 'deepblend-recipes-'))
  const recipes = join(root, 'recipes'); mkdirSync(recipes)
  cpSync(join(BUILTIN_RECIPES, recipeName), join(recipes, 'lamp'), { recursive: true })
  const catalog = new RecipeCatalog({ builtinRoot: recipes })
  const { id, version, digest } = catalog.list().recipes[0]
  const request = { id, version, digest }
  const context = new Context(); context.provide('blenderRuntime', {})
  const studio = new BlenderStudio(context, StudioConfig({ workspaceRoot: root, projectsRoot: join(root, 'projects'), reconcileOnStart: false }))
  studio.recipes = catalog
  t.after(() => rmSync(root, { recursive: true, force: true }))
  return { root, recipes, catalog, request, studio }
}

test('trivet spacing survives creation, ordinary edits, replay and restore with immutable source files', async t => {
  const { studio, request, recipes } = setup(t, 'walnut-trivet')
  const made = await studio.createProject({ title: 'Centered trivet',
    recipe: { ...request, parameters: { 'slat-spacing': 64 } }, saveCheckpoint: false })
  const projectId = made.projectId, directory = studio.store.revisionDirectory(projectId, 'r0001')
  const original = Object.fromEntries(['scene-spec.json', 'recipe-lock.json'].map(name => [name, readFileSync(join(directory, name))]))
  const getSlats = revision => studio.store.readRevisionSpec(projectId, revision).entities.find(entity => entity.id === 'cross-slats')
  assert.equal(getSlats('r0001').modifiers[0].offset[0], .064)
  assert.ok(Math.abs(getSlats('r0001').transform.location[0] - .014) < 1e-12)
  assert.equal((await studio.getRecipeParameters(projectId)).parameters[0].value, 64)
  rmSync(recipes, { recursive: true })
  const intent = { projectId, baseRevision: 'r0001', parameters: { 'slat-spacing': 92 }, saveCheckpoint: false }
  const saved = await studio.updateRecipeParameters(intent)
  assert.equal(saved.revision, 'r0002')
  assert.equal((await studio.updateRecipeParameters(intent)).idempotentReplay, true)
  assert.equal(getSlats('r0002').modifiers[0].offset[0], .092)
  assert.ok(Math.abs(getSlats('r0002').transform.location[0] + .014) < 1e-12)
  const spec = studio.store.readRevisionSpec(projectId, 'r0002')
  await studio.applyScenePatch({ projectId, baseRevision: 'r0002', saveCheckpoint: false,
    operations: [{ op: 'material.parameter.update', materialId: spec.materials[0].id, parameter: 'roughness', value: .51 }] })
  assert.equal((await studio.getRecipeParameters(projectId)).parameters[0].value, 92)
  const back = await studio.updateRecipeParameters({ projectId, baseRevision: 'r0003', parameters: { 'slat-spacing': 78 }, saveCheckpoint: false })
  assert.equal(back.revision, 'r0004')
  assert.equal(getSlats('r0004').transform.location[0], 0)
  assert.equal(getSlats('r0004').modifiers[0].offset[0], .078)
  assert.equal(studio.store.readRevisionSpec(projectId, 'r0004').materials[0].parameters.roughness, .51)
  await studio.restoreRevision({ projectId, revision: 'r0001', expectedCurrentRevision: 'r0004' })
  assert.equal((await studio.getRecipeParameters(projectId)).parameters[0].value, 64)
  for (const [name, bytes] of Object.entries(original)) assert.deepEqual(readFileSync(join(directory, name)), bytes)
})

test('an existing original trivet keeps its exact lock after the gallery gains centered spacing', async t => {
  const { studio, recipes, catalog } = setup(t, 'walnut-trivet')
  cpSync(new URL('../fixtures/walnut-trivet-v1/', import.meta.url), join(recipes, 'lamp'), { recursive: true })
  const entry = catalog.list().recipes[0]
  assert.equal(entry.version, '1.0.0')
  const made = await studio.createProject({ title: 'Original trivet', recipe: { id: entry.id, version: entry.version, digest: entry.digest }, saveCheckpoint: false })
  const directory = studio.store.revisionDirectory(made.projectId, 'r0001')
  const original = Object.fromEntries(['scene-spec.json', 'recipe-lock.json'].map(name => [name, readFileSync(join(directory, name))]))
  cpSync(join(BUILTIN_RECIPES, 'walnut-trivet'), join(recipes, 'lamp'), { recursive: true })
  assert.equal(catalog.list().recipes[0].version, '1.3.0')
  const parameters = await studio.getRecipeParameters(made.projectId)
  assert.equal(parameters.available, false)
  await assert.rejects(studio.updateRecipeParameters({ projectId: made.projectId, baseRevision: 'r0001',
    parameters: { 'slat-spacing': 64 }, saveCheckpoint: false }))
  assert.equal(studio.store.readRecord(made.projectId).currentRevision, 'r0001')
  for (const [name, bytes] of Object.entries(original)) assert.deepEqual(readFileSync(join(directory, name)), bytes)
})

test('an existing 1.1 trivet keeps sharp edges and spacing controls after the gallery gains edge finishing', async t => {
  const {studio,recipes,catalog} = setup(t,'walnut-trivet')
  cpSync(new URL('../fixtures/walnut-trivet-v1.1/',import.meta.url),join(recipes,'lamp'),{recursive:true})
  const entry=catalog.list().recipes[0]
  assert.equal(entry.version,'1.1.0')
  const made=await studio.createProject({title:'Spacing-only trivet',recipe:{id:entry.id,version:entry.version,digest:entry.digest},saveCheckpoint:false})
  const directory=studio.store.revisionDirectory(made.projectId,'r0001')
  const original=Object.fromEntries(['scene-spec.json','recipe-lock.json'].map(name=>[name,readFileSync(join(directory,name))]))
  cpSync(join(BUILTIN_RECIPES,'walnut-trivet'),join(recipes,'lamp'),{recursive:true})
  assert.equal(catalog.list().recipes[0].version,'1.3.0')
  assert.deepEqual((await studio.getRecipeParameters(made.projectId)).parameters.map(p=>p.id),['slat-spacing'])
  await assert.rejects(studio.updateRecipeParameters({projectId:made.projectId,baseRevision:'r0001',parameters:{'edge-width':.5},saveCheckpoint:false}))
  assert.equal(studio.store.readRecord(made.projectId).currentRevision,'r0001')
  await studio.updateRecipeParameters({projectId:made.projectId,baseRevision:'r0001',parameters:{'slat-spacing':64},saveCheckpoint:false})
  assert.equal(studio.store.readRevisionSpec(made.projectId,'r0002').halfLaps[0].edgeWidth,undefined)
  for(const [name,bytes] of Object.entries(original))assert.deepEqual(readFileSync(join(directory,name)),bytes)
})

test('assembly parameters persist atomically, follow ordinary edit ancestry, replay once and restore with the selected revision', async t => {
  const { studio, request, recipes } = setup(t, 'modular-speaker')
  const made = await studio.createProject({ title: 'Resized assembly', recipe: request, saveCheckpoint: false })
  const projectId = made.projectId, origin = studio.store.revisionDirectory(projectId, 'r0001')
  const original = Object.fromEntries(['scene-spec.json', 'recipe-lock.json'].map(name => [name, readFileSync(join(origin, name))]))
  const first = await studio.getRecipeParameters(projectId)
  assert.equal(first.available, true); assert.equal(first.parameters.length, 3)
  assert.equal(first.parameters.find(parameter => parameter.id === 'cabinet-width-mm').value, 264)
  rmSync(recipes, { recursive: true })
  const intent = { projectId, baseRevision: 'r0001', parameters: { 'cabinet-width-mm': 300 }, saveCheckpoint: false }
  const resized = await studio.updateRecipeParameters(intent)
  assert.equal(resized.revision, 'r0002')
  assert.equal(resized.parameters.parameters.find(parameter => parameter.id === 'cabinet-width-mm').value, 300)
  const replay = await studio.updateRecipeParameters(intent)
  assert.equal(replay.idempotentReplay, true); assert.equal(replay.revision, 'r0002')
  const spec = studio.store.readRevisionSpec(projectId, 'r0002')
  const shell = spec.entities.find(item => item.id === 'cabinet-shell')
  assert.ok(Math.abs(shell.generator.dimensions[0] * shell.transform.scale[0] - .3) < 1e-9)
  await studio.applyScenePatch({ projectId, baseRevision: 'r0002', saveCheckpoint: false,
    operations: [{ op: 'material.parameter.update', materialId: spec.materials[0].id, parameter: 'roughness', value: .42 }] })
  const later = await studio.getRecipeParameters(projectId)
  assert.equal(later.revision, 'r0003'); assert.equal(later.parameters.find(parameter => parameter.id === 'cabinet-width-mm').value, 300)
  await studio.restoreRevision({ projectId, revision: 'r0001', expectedCurrentRevision: 'r0003' })
  assert.equal((await studio.getRecipeParameters(projectId)).parameters.find(parameter => parameter.id === 'cabinet-width-mm').value, 264)
  await studio.updateRecipeParameters({ projectId, baseRevision: 'r0001', parameters: { 'cabinet-height-mm': 200 }, saveCheckpoint: false })
  const restored = await studio.getRecipeParameters(projectId)
  assert.equal(restored.parameters.find(parameter => parameter.id === 'cabinet-width-mm').value, 264)
  assert.equal(restored.parameters.find(parameter => parameter.id === 'cabinet-height-mm').value, 200)
  for (const [name, bytes] of Object.entries(original)) assert.deepEqual(readFileSync(join(origin, name)), bytes)
})

test('an existing 2.0.0 speaker saves a resized revision after the catalog is upgraded', async t => {
  const { studio, recipes, catalog } = setup(t, 'modular-speaker')
  cpSync(new URL('../fixtures/modular-speaker-v2/', import.meta.url), join(recipes, 'lamp'), { recursive: true })
  const entry = catalog.list().recipes[0]
  const made = await studio.createProject({ title: 'Existing woven speaker', saveCheckpoint: false,
    recipe: { id: entry.id, version: entry.version, digest: entry.digest } })
  const origin = studio.store.revisionDirectory(made.projectId, 'r0001')
  const source = readFileSync(join(origin, 'scene-spec.json'))
  const lock = readFileSync(join(origin, 'recipe-lock.json'))
  cpSync(join(BUILTIN_RECIPES, 'modular-speaker'), join(recipes, 'lamp'), { recursive: true })
  assert.equal(catalog.list().recipes[0].version, '2.2.0')
  const intent = { projectId: made.projectId, baseRevision: 'r0001',
    parameters: { 'cabinet-width-mm': 300 }, saveCheckpoint: false }
  const saved = await studio.updateRecipeParameters(intent)
  assert.equal(saved.revision, 'r0002')
  const spec = studio.store.readRevisionSpec(made.projectId, 'r0002')
  assert.equal(spec.entities.find(entity => entity.id === 'grille-warp-0').generator.pathInterpolation, 'poly')
  const parameters = await studio.getRecipeParameters(made.projectId)
  assert.equal(parameters.recipe.version, '2.0.0')
  assert.equal(parameters.originRevision, 'r0001')
  assert.equal(parameters.parameters.find(parameter => parameter.id === 'cabinet-width-mm').value, 300)
  assert.equal((await studio.updateRecipeParameters(intent)).idempotentReplay, true)
  assert.deepEqual(readFileSync(join(origin, 'scene-spec.json')), source)
  assert.deepEqual(readFileSync(join(origin, 'recipe-lock.json')), lock)
})

test('stale, invalid and manually conflicting assembly edits leave current revisions and source files unchanged', async t => {
  const { studio, request } = setup(t, 'modular-speaker')
  const { projectId } = await studio.createProject({ title: 'Conflict assembly', recipe: request, saveCheckpoint: false })
  const directory = studio.store.revisionDirectory(projectId, 'r0001'), original = readFileSync(join(directory, 'scene-spec.json'))
  await assert.rejects(studio.updateRecipeParameters({ projectId, baseRevision: 'r0001', parameters: { 'cabinet-width-mm': 999 }, saveCheckpoint: false }))
  await assert.rejects(studio.updateRecipeParameters({ projectId, baseRevision: 'r0001', parameters: {}, saveCheckpoint: 'false' }), { code: 'RECIPE_PARAMETER_INVALID' })
  await studio.applyScenePatch({ projectId, baseRevision: 'r0001', saveCheckpoint: false,
    operations: [{ op: 'entity.transform.update', entityId: 'driver-cone', location: [0, 0, .1] }] })
  await assert.rejects(studio.updateRecipeParameters({ projectId, baseRevision: 'r0001', parameters: { 'cabinet-width-mm': 300 }, saveCheckpoint: false }), { code: 'REVISION_CONFLICT' })
  const read = await studio.getRecipeParameters(projectId)
  assert.ok(read.conflicts.length > 0)
  await assert.rejects(studio.updateRecipeParameters({ projectId, baseRevision: 'r0002', parameters: { 'cabinet-width-mm': 300 }, saveCheckpoint: false }), { code: 'RECIPE_PARAMETER_CONFLICT' })
  assert.equal(studio.store.readRecord(projectId).currentRevision, 'r0002')
  assert.deepEqual(readFileSync(join(directory, 'scene-spec.json')), original)
})

test('failed native compilation cannot publish recipe state or advance the current revision', async t => {
  const { studio, request } = setup(t, 'modular-speaker')
  const { projectId } = await studio.createProject({ title: 'Failed assembly save', recipe: request, saveCheckpoint: false })
  studio.transactions.runtime = {
    getCapabilities: async () => ({ installed: true, sceneFeatures: ['geometry.primitive.dimensions'] }),
    compileScene: async () => { throw new Error('controlled native compilation failure') },
  }
  const original = studio.store.readRecord(projectId)
  await assert.rejects(studio.updateRecipeParameters({ projectId, baseRevision: 'r0001',
    parameters: { 'cabinet-width-mm': 300 } }), /controlled native compilation failure/)
  assert.deepEqual(studio.store.readRecord(projectId), original)
  assert.equal(existsSync(studio.store.revisionDirectory(projectId, 'r0002')), false)
  assert.equal((await studio.getRecipeParameters(projectId)).parameters.find(parameter => parameter.id === 'cabinet-width-mm').value, 264)
})

test('the composed semantic tool saves real Host geometry, retries once, and starts a fresh edit after history restore', async t => {
  const { studio, request } = setup(t, 'modular-speaker')
  const { projectId } = await studio.createProject({ title: 'Semantic assembly', recipe: request, saveCheckpoint: false })
  const plane = await composeToolPlane({ studio, expectAtLeast: 18, label: 'real-recipe-parameters' })
  t.after(() => plane.ctx.stop?.())
  const tool = plane.registered.get('blender_recipe_parameters')
  const read = await tool.execute({ projectId })
  assert.equal(read.data.revision, 'r0001'); assert.equal(read.data.parameters.length, 3)
  const intent = { action: 'save', projectId, baseRevision: read.data.revision,
    parameters: { 'cabinet-width-mm': 300 }, saveCheckpoint: false, renderPreview: false, idempotencyKey: 'first-resize' }
  const saved = await tool.execute(intent), replay = await tool.execute(intent)
  assert.equal(saved.data.revision, 'r0002'); assert.equal(replay.data.idempotentReplay, true)
  assert.ok(Math.abs(studio.store.readRevisionSpec(projectId, 'r0002').entities.find(e => e.id === 'cabinet-shell').generator.dimensions[0] - .3) < 1e-9)
  await studio.restoreRevision({ projectId, revision: 'r0001', expectedCurrentRevision: 'r0002' })
  const fresh = await tool.execute({ ...intent, idempotencyKey: 'second-resize' })
  assert.equal(fresh.ok, true); assert.equal(fresh.data.revision, 'r0003')
  assert.equal(studio.store.readRecord(projectId).currentRevision, 'r0003')
})

test('corrupted saved assembly state and wrong stores fail before creating a new revision', async t => {
  const { studio, request } = setup(t, 'modular-speaker')
  const { projectId } = await studio.createProject({ title: 'Corrupt state', recipe: request, saveCheckpoint: false })
  await assert.rejects(studio.updateRecipeParameters({ projectId, baseRevision: 'r0001', parameters: {},
    projectsRoot: studio.store.projectsRoot + '-other', saveCheckpoint: false }), { code: 'REVISION_CONFLICT' })
  await studio.updateRecipeParameters({ projectId, baseRevision: 'r0001', parameters: { 'cabinet-width-mm': 300 }, saveCheckpoint: false })
  const statePath = join(studio.store.revisionDirectory(projectId, 'r0002'), 'recipe-parameters.json')
  const state = JSON.parse(readFileSync(statePath)); state.values['cabinet-width-mm'] = 340
  writeFileSync(statePath, JSON.stringify(state))
  await assert.rejects(studio.getRecipeParameters(projectId), { code: 'RECIPE_LOCK_INVALID' })
  await assert.rejects(studio.updateRecipeParameters({ projectId, baseRevision: 'r0002',
    parameters: { 'cabinet-height-mm': 200 }, saveCheckpoint: false }), { code: 'RECIPE_LOCK_INVALID' })
  assert.equal(studio.store.readRecord(projectId).currentRevision, 'r0002')
  assert.equal(existsSync(studio.store.revisionDirectory(projectId, 'r0003')), false)
})

test('the distributed Host carries the validated self-contained recipes', () => {
  const result = new RecipeCatalog().list()
  assert.deepEqual(result.errors, [])
  assert.deepEqual(Object.fromEntries(result.recipes.map(recipe => [recipe.id, recipe.parameters.length])), {
    'deepblend.glass-ceramic': 4,
    'deepblend.glazed-cup': 6,
    'deepblend.interior-living': 6,
    'deepblend.metal-lamp': 5,
    'deepblend.modular-speaker': 6,
    'deepblend.walnut-trivet': 4,
  })
  assert.ok(result.recipes.every(recipe => recipe.license === 'MIT'))
  for (const name of ['glass-ceramic', 'glazed-cup', 'interior-living', 'metal-lamp', 'modular-speaker', 'walnut-trivet']) {
    for (const file of ['recipe.json', 'scene-spec.json', 'preview.png', 'LICENSE']) {
      assert.ok(readFileSync(join(BUILTIN_RECIPES, name, file)).equals(
        readFileSync(new URL(`../../recipes/${name}/${file}`, import.meta.url))), `${name}/${file} differs from its reviewed source`)
    }
  }
})

test('recipe project persists selected parameters and verifiable source in the first atomic revision', async t => {
  const { studio, request, recipes } = setup(t)
  const created = await studio.createProject({ title: 'My lamp', recipe: { ...request, parameters: { exposure: 0.4 } }, saveCheckpoint: false })
  const spec = studio.store.readRevisionSpec(created.projectId, 'r0001')
  assert.equal(spec.renderProfiles.preview.colorManagement.exposure, 0.4)
  assert.equal(spec.renderProfiles.final.colorManagement.exposure, 0.4)
  const revision = studio.store.readRevisionManifest(created.projectId, 'r0001')
  const lock = JSON.parse(readFileSync(join(studio.store.revisionDirectory(created.projectId, 'r0001'), revision.recipe.lockPath)))
  assert.equal(lock.packageDigest, request.digest)
  assert.equal(sha256(lock.sceneSource), lock.inputSha256)
  assert.equal(lock.values.exposure, 0.4)
  rmSync(recipes, { recursive: true })
  // The original input remains usable after the registered package disappears.
  assert.equal(JSON.parse(lock.sceneSource).schemaVersion, spec.schemaVersion)
  assert.equal(studio.store.readRevisionManifest(created.projectId, 'r0001').recipe.id, request.id)
})

test('invalid recipe parameters allocate no project', async t => {
  const { studio, request, root } = setup(t)
  await assert.rejects(studio.createProject({ title: 'bad', recipe: { ...request, parameters: { exposure: 999 } }, saveCheckpoint: false }), { code: 'RECIPE_PARAMETER_INVALID' })
  assert.equal(existsSync(join(root, 'projects', 'bad')), false)
})

test('the Host rejects ambiguous initial sources and ignores caller-provided provenance', async t => {
  const { studio, request } = setup(t)
  await assert.rejects(studio.createProject({ title: 'bad', recipe: request, sceneSpec: {} }), { code: 'RECIPE_REQUEST_INVALID' })
  const made = await studio.createProject({ title: 'blank', recipeLock: { id: 'forged' }, saveCheckpoint: false })
  assert.equal(studio.store.readRevisionManifest(made.projectId, 'r0001').recipe, undefined)
})

test('changed manifest is rejected against the selection digest', t => {
  const { request, recipes, catalog } = setup(t)
  const path = join(recipes, 'lamp', 'recipe.json'), manifest = JSON.parse(readFileSync(path))
  manifest.description += ' Revised.'; writeFileSync(path, JSON.stringify(manifest))
  assert.throws(() => catalog.instantiate(request), { code: 'RECIPE_CHANGED' })
})

test('tampered SceneSpec or preview never reaches instantiation or preview response', t => {
  const { request, recipes, catalog } = setup(t)
  writeFileSync(join(recipes, 'lamp', 'scene-spec.json'), '{}')
  assert.equal(catalog.list().recipes.length, 0)
  assert.equal(catalog.list().errors[0].code, 'RECIPE_HASH_MISMATCH')
  assert.throws(() => catalog.preview(request), { code: 'RECIPE_NOT_FOUND' })
})

test('duplicate identities exclude every conflicting package', t => {
  const { recipes, catalog, request } = setup(t)
  cpSync(join(recipes, 'lamp'), join(recipes, 'lamp-copy'), { recursive: true })
  assert.equal(catalog.list().recipes.length, 0)
  assert.equal(catalog.list().errors[0].code, 'RECIPE_ID_CONFLICT')
  assert.throws(() => catalog.instantiate(request), { code: 'RECIPE_NOT_FOUND' })
})

test('symlinked package and files are rejected without reading outside the catalog', t => {
  const { recipes, catalog, root } = setup(t)
  cpSync(join(recipes, 'lamp'), join(root, 'outside'), { recursive: true })
  rmSync(join(recipes, 'lamp'), { recursive: true })
  symlinkSync(join(root, 'outside'), join(recipes, 'lamp'))
  assert.equal(catalog.list().errors[0].code, 'RECIPE_PATH_INVALID')
  unlinkSync(join(recipes, 'lamp')); mkdirSync(join(recipes, 'lamp'))
  for (const name of ['recipe.json', 'scene-spec.json', 'preview.png']) symlinkSync(join(root, 'outside', name), join(recipes, 'lamp', name))
  assert.equal(catalog.list().recipes.length, 0)
  assert.equal(catalog.list().errors[0].code, 'RECIPE_PATH_INVALID')
})

test('bad external package does not hide healthy packages; preview bytes remain exact', t => {
  const { recipes, catalog, request } = setup(t)
  mkdirSync(join(recipes, 'broken'))
  assert.equal(catalog.list().recipes.length, 1)
  assert.equal(catalog.list().errors.length, 1)
  const preview = catalog.preview(request)
  assert.ok(preview.bytes.equals(readFileSync(join(recipes, 'lamp', 'preview.png'))))
  assert.equal(preview.size, preview.bytes.length)
})

test('recipe read errors have stable HTTP statuses', () => {
  assert.equal(statusForError({ code: 'RECIPE_CHANGED' }), 409)
  assert.equal(statusForError({ code: 'RECIPE_NOT_FOUND' }), 404)
  assert.equal(statusForError({ code: 'RECIPE_PARAMETER_INVALID' }), 400)
})

test('UI discovery and creation use the authoritative Host methods', async t => {
  const { studio, request } = setup(t)
  const handlers = createHandlers({ blenderStudio: studio })
  assert.equal((await handlers['recipes.list']()).recipes[0].digest, request.digest)
  assert.equal((await handlers.state({ query: {} })).recipeCatalog.recipes.length, 1)
  const original = studio.createProject.bind(studio)
  studio.createProject = input => original({ ...input, saveCheckpoint: false })
  const outcome = await handlers['projects.create']({ body: { title: 'From UI', recipe: { ...request, parameters: { exposure: 0.2 } } } })
  assert.equal(studio.store.readRevisionSpec(outcome.project.projectId, 'r0001').renderProfiles.final.colorManagement.exposure, 0.2)
})

test('compiler failure leaves no published recipe revision', async t => {
  const { studio, request } = setup(t)
  studio.transactions.runtime = { compileScene: async () => { throw new Error('controlled compile failure') } }
  await assert.rejects(studio.createProject({ title: 'failed', recipe: request }), /controlled compile failure/)
  assert.equal(existsSync(join(studio.projectsRoot, 'failed', 'revisions', 'r0001', 'recipe-lock.json')), false)
  assert.equal((await studio.listProjects()).projects.length, 0)
})

test('a named preview is committed once with creation and dimension edits through public routes', async t => {
  const { studio, request } = setup(t, 'walnut-trivet')
  const handlers = createHandlers({ blenderStudio: studio })
  assert.deepEqual((await handlers['recipes.list']()).recipes[0].previewCameraIds, ['hero', 'detail'])
  const rendered = []
  let actualCamera
  studio.transactions.runtime = {
    getCapabilities: async () => ({ installed: true, sceneFeatures: requiredSceneFeatures(studio.recipes.instantiate(request).sceneSpec) }),
    compileScene: async input => {
      const directory = mkdtempSync(join(input.projectRoot, 'compiler-'))
      try {
        writeFileSync(join(directory, 'result.blend'), 'controlled compiler fixture')
        input.onWorkingDirectory({ directory })
        return { report: { validation: { ok: true }, sceneFingerprint: { totalPolygons: 12 }, objects: [] }, envelope: {} }
      } finally { rmSync(directory, { recursive: true, force: true }) }
    },
    resolveEngineKey: async () => ({ blenderEngine: 'CYCLES', warning: null }),
    renderPreview: async input => {
      rendered.push(input.cameraId)
      writeFileSync(input.outputPath, 'controlled preview fixture')
      return { report: { cameraId: actualCamera ?? input.cameraId, frame: 2, width: 720, height: 540 }, envelope: {} }
    },
  }
  const body = { title: 'Trivet detail', recipe: { ...request, parameters: { 'slat-spacing': 70, 'edge-width': .75 } },
    renderPreview: true, previewCameraId: 'detail', creationKey: 'create-trivet-detail' }
  const create = body => handlers['projects.create']({ body }).then(result => result.project)
  await assert.rejects(create({ ...body, previewCameraId: '../detail' }), { code: 'SCENE_CAMERA_MISSING' })
  await assert.rejects(create({ ...body, renderPreview: false }), { code: 'RECIPE_REQUEST_INVALID' })
  assert.deepEqual(studio.store.listProjectIds(), [])
  assert.deepEqual(rendered, [])

  const made = await create(body), projectId = made.projectId
  const controls = await handlers['project.recipeParameters']({ params: { projectId }, query: {} })
  assert.deepEqual(controls.previewCameraIds, ['hero', 'detail'])
  assert.equal(made.revision.previews[0].cameraId, 'detail')
  assert.equal(made.revision.previews[0].sourceRevision, 'r0001')
  assert.equal((await create(body)).creationReplayed, true)
  await assert.rejects(create({ ...body, previewCameraId: 'hero' }), { code: 'CREATION_REQUEST_CONFLICT' })
  const origin = studio.store.revisionDirectory(projectId, 'r0001')
  const original = ['scene.blend','scene-spec.json','revision-manifest.json','previews/detail.png']
    .map(name => [name, readFileSync(join(origin,name))])
  const saveBody = { baseRevision: 'r0001', parameters: { 'slat-spacing': 64 },
    previewCameraId: 'detail', idempotencyKey: 'resize-trivet-detail' }
  const save = body => handlers['project.recipeParameters.update']({ params: { projectId }, body }).then(result => result.revision)
  await assert.rejects(save({ ...saveBody, previewCameraId: 'missing' }), { code: 'SCENE_CAMERA_MISSING' })
  assert.deepEqual(studio.store.listRevisions(projectId), ['r0001'])
  const saved = await save(saveBody)
  assert.equal(saved.revision, 'r0002')
  assert.equal(saved.previews[0].cameraId, 'detail')
  assert.equal(saved.previews[0].sourceDigest, saved.digest)
  assert.equal((await save(saveBody)).idempotentReplay, true)
  await assert.rejects(save({ ...saveBody, previewCameraId: 'hero' }), { code: 'RECIPE_PARAMETER_CONFLICT' })
  await assert.rejects(save({ ...saveBody, previewCameraId: undefined }), { code: 'RECIPE_PARAMETER_CONFLICT' })
  assert.deepEqual(rendered, ['detail','detail'])
  for (const [name, bytes] of original) assert.deepEqual(readFileSync(join(origin, name)), bytes)
  assert.deepEqual(studio.store.readRevisionSpec(projectId, 'r0001').cameras, studio.store.readRevisionSpec(projectId, 'r0002').cameras)

  actualCamera = 'hero'
  await assert.rejects(save({ ...saveBody, baseRevision: 'r0002', parameters: { 'slat-spacing': 78 },
    idempotencyKey: 'mismatched-preview' }), /Blender did not confirm the selected preview camera/)
  assert.equal(studio.store.currentRevision(projectId), 'r0002')
  assert.deepEqual(studio.store.listRevisions(projectId), ['r0001','r0002'])
  actualCamera = undefined
  const defaultCreate = await create({ ...body, title: 'Trivet default', creationKey: 'create-trivet-default', previewCameraId: undefined })
  assert.equal(defaultCreate.revision.previews[0].cameraId, 'hero')
})

test('initial recipe preview respects the same sample ceiling as later previews', async t => {
  const { studio, request } = setup(t)
  studio.transactions.config.maxPreviewSamples = 8
  let usedSamples
  const actualRenderConfig = { engine: 'CYCLES', resolution: [768, 576], samples: 8,
    viewTransform: 'AgX', look: 'None', exposure: 0.2, filmTransparent: false }
  studio.transactions.runtime = {
    compileScene: async input => {
      const directory = mkdtempSync(join(input.projectRoot, 'compiler-'))
      try {
        writeFileSync(join(directory, 'result.blend'), 'controlled compiler fixture')
        input.onWorkingDirectory({ directory })
        return { report: { validation: { ok: true }, sceneFingerprint: { totalPolygons: 12 }, objects: [] }, envelope: {} }
      } finally { rmSync(directory, { recursive: true, force: true }) }
    },
    resolveEngineKey: async () => ({ blenderEngine: 'CYCLES', warning: null }),
    renderPreview: async input => {
      usedSamples = input.samples
      writeFileSync(input.outputPath, 'controlled preview fixture; not a real image')
      return { report: { cameraId: 'camera-measured', frame: 3, width: 768, height: 576,
        engine: 'CYCLES', renderConfig: actualRenderConfig }, envelope: { warnings: [], notices: [] } }
    },
  }
  const created = await studio.createProject({ title: 'bounded', recipe: request, renderPreview: true })
  assert.equal(usedSamples, 8)
  assert.equal(studio.store.readRevisionSpec(created.projectId, 'r0001').renderProfiles.preview.samples, 64)
  assert.ok(created.warnings.some(warning => warning.code === 'RENDER_SAMPLES_REDUCED'))
  const preview = studio.store.readRevisionManifest(created.projectId, 'r0001').previews[0]
  assert.equal(preview.samples, 8)
  assert.equal(preview.cameraId, 'camera-measured')
  assert.equal(preview.frame, 3)
  assert.equal(preview.engine, 'CYCLES')
  assert.deepEqual(preview.renderConfig, actualRenderConfig)
  studio.transactions.runtime.renderPreview = async input => {
    writeFileSync(input.outputPath, 'controlled preview fixture without measured metadata')
    return { report: {}, envelope: {} }
  }
  const legacy = await studio.createProject({ title: 'unknown renderer settings', recipe: request, renderPreview: true })
  const unknown = studio.store.readRevisionManifest(legacy.projectId, 'r0001').previews[0]
  for (const field of ['cameraId', 'frame', 'width', 'height', 'engine', 'samples', 'renderConfig']) {
    assert.equal(unknown[field], null, `${field} must not infer a measured value from a requested profile`)
  }
})

async function client(t) {
  const core = loadClientBundle().exports.workbench
  const calls = [], recipes = new RecipeCatalog().list()
  const store = core.createWorkbenchStore({ fetch: async (url, init = {}) => {
    let payload
    if (init.method === 'POST') {
      calls.push(JSON.parse(init.body))
      payload = { ok: false, error: { code: 'RECIPE_CHANGED', message: 'Refresh the catalog' } }
    } else payload = { ok: true, route: 'state', hostApiVersion: HOST_API_VERSION, creationRequestProtocol: CREATION_REQUEST_VERSION, projects: [], selected: null, recipeCatalog: recipes }
    return { ok: true, status: 200, text: async () => JSON.stringify(payload), json: async () => payload }
  } })
  t.after(() => store.stop())
  const loaded = new Promise(resolve => { const unsubscribe = store.subscribe(state => {
    if (state.status === 'ok') { unsubscribe(); resolve() }
  }) })
  store.start(); await loaded
  const nodes = () => {
    const flatten = node => node && typeof node === 'object' ? [node, ...(node.children ?? []).flatMap(flatten)] : []
    return flatten(core.buildWorkbenchView(store.getState(), store.actions))
  }
  return { store, nodes, calls, recipes: recipes.recipes }
}

test('UI offers the exact catalog, converts color input to linear RGB and blocks out-of-range values', async t => {
  const { store, nodes, recipes } = await client(t)
  assert.deepEqual(nodes().flatMap(node => node.props['data-recipe'] ?? []).sort(), recipes.map(recipe => recipe.id).sort())
  store.actions.selectRecipe(recipes[0])
  const color = nodes().find(node => node.props['data-field'] === 'recipe-main-color')
  color.props.onChange({ target: { value: '#808080' } })
  assert.ok(store.getState().forms.recipeParameters['main-color'].every(channel => Math.abs(channel - 0.21586) < 0.00001))
  store.actions.setRecipeParameter('exposure', 999)
  assert.equal(nodes().find(node => node.props['data-action'] === 'create-project').props.disabled, true)
  store.actions.setRecipeParameter('exposure', 0.2)
  assert.equal(nodes().find(node => node.props['data-action'] === 'create-project').props.disabled, false)
})

test('UI pins the selected package and preserves inputs when creation is rejected', async t => {
  const { store, calls, recipes } = await client(t)
  store.actions.selectRecipe(recipes[0]); store.actions.setForm('title', 'Recipe experiment')
  store.actions.setRecipeParameter('exposure', 0.2)
  await store.actions.createProject()
  assert.equal(calls[0].recipe.digest, recipes[0].digest)
  assert.equal(calls[0].recipe.parameters.exposure, 0.2)
  assert.equal(calls[0].renderPreview, true)
  assert.equal(store.getState().forms.title, 'Recipe experiment')
  assert.match(store.getState().notices.projects.technicalDetails, /RECIPE_CHANGED/)
  store.actions.selectRecipe(null)
  await store.actions.createProject()
  assert.equal(calls[1].recipe, undefined)
})

test('switching recipes updates automatic titles and preserves a user title', async t => {
  const { store, recipes } = await client(t)
  store.actions.selectRecipe(recipes[0]); store.actions.selectRecipe(recipes[1])
  assert.equal(store.getState().forms.title, recipes[1].title)
  store.actions.setForm('title', 'My design'); store.actions.selectRecipe(recipes[2])
  assert.equal(store.getState().forms.title, 'My design')
})

test('an updated catalog disables a stale selection until the recipe is selected again', async t => {
  const { store, nodes, recipes, calls } = await client(t)
  store.actions.selectRecipe(recipes[0])
  recipes[0] = { ...recipes[0], digest: 'f'.repeat(64) }
  await new Promise(resolve => {
    const unsubscribe = store.subscribe(state => { if (state.recipeCatalog.recipes[0].digest === recipes[0].digest) { unsubscribe(); resolve() } })
    store.actions.reload()
  })
  assert.equal(nodes().find(node => node.props['data-action'] === 'create-project').props.disabled, true)
  await store.actions.createProject(); assert.equal(calls.length, 0)
  store.actions.selectRecipe(recipes[0])
  assert.equal(nodes().find(node => node.props['data-action'] === 'create-project').props.disabled, false)
})

test('same recipe ID can expose distinct versions and removed v1 cannot silently select v2', async t => {
  const {root,recipes,catalog,studio,request}=setup(t)
  cpSync(new URL('../fixtures/metal-lamp-v1/',import.meta.url),join(recipes,'historical'),{recursive:true})
  cpSync(new URL('../fixtures/metal-lamp-v2/',import.meta.url),join(recipes,'middle'),{recursive:true})
  const items=catalog.list();assert.deepEqual(items.errors,[])
  assert.deepEqual(items.recipes.map(r=>r.version).sort(),['1.0.0','2.0.0','2.3.0'])
  const middle=items.recipes.find(r=>r.version==='2.0.0'),middleSelection={id:middle.id,version:middle.version,digest:middle.digest}
  const middleInstance=catalog.instantiate(middleSelection)
  assert.equal(middleInstance.lock.version,'2.0.0')
  assert.equal(sha256(middleInstance.lock.sceneSource),'4a9ea6e09e757acf23dc01593a94a3a51776ec697f15853b1ba62f0ed9515f1f')
  assert.throws(()=>catalog.instantiate({...middleSelection,parameters:{'shade-diameter-mm':230}}),{code:'RECIPE_PARAMETER_UNKNOWN'})
  const old=items.recipes.find(r=>r.version==='1.0.0'),selection={id:old.id,version:old.version,digest:old.digest,parameters:{'surface-roughness':.45}}
  assert(readFileSync(new URL('../fixtures/metal-lamp-v1/preview.png',import.meta.url)).equals(catalog.preview(selection).bytes))
  const made=await studio.createProject({title:'historical lamp',recipe:selection,saveCheckpoint:false})
  const directory=studio.store.revisionDirectory(made.projectId,'r0001')
  const manifest=studio.store.readRevisionManifest(made.projectId,'r0001'),lockPath=join(directory,manifest.recipe.lockPath)
  const before=readFileSync(lockPath),source=readFileSync(join(directory,'scene-spec.json'))
  const lock=JSON.parse(before);assert.equal(lock.version,'1.0.0');assert.equal(lock.values['surface-roughness'],.45)
  assert.equal(sha256(lock.sceneSource),'6896f467a2bea311f14435c5fd755a021867c686262ea71cac80d4198694d75d')
  rmSync(join(recipes,'historical'),{recursive:true})
  assert.throws(()=>catalog.instantiate(selection),{code:'RECIPE_NOT_FOUND'})
  rmSync(join(recipes,'middle'),{recursive:true})
  assert.throws(()=>catalog.instantiate(middleSelection),{code:'RECIPE_NOT_FOUND'})
  assert.equal(catalog.list().recipes[0].version,'2.3.0')
  assert(before.equals(readFileSync(lockPath)));assert(source.equals(readFileSync(join(directory,'scene-spec.json'))))
  const current=catalog.instantiate(request)
  assert.equal(current.lock.version,'2.3.0');assert.equal(current.lock.values['spun-roughness'],.28);assert.equal(current.lock.values['brushed-roughness'],.39)
})

test('cup versions keep distinct transition defaults and immutable historical source locks', async t => {
  const {recipes,catalog,studio}=setup(t)
  cpSync(join(BUILTIN_RECIPES,'glazed-cup'),join(recipes,'cup-current'),{recursive:true})
  cpSync(new URL('../fixtures/glazed-cup-v2/',import.meta.url),join(recipes,'cup-middle'),{recursive:true})
  cpSync(new URL('../fixtures/glazed-cup-v1/',import.meta.url),join(recipes,'cup-old'),{recursive:true})
  cpSync(new URL('../fixtures/glazed-cup-v3/',import.meta.url),join(recipes,'cup-previous'),{recursive:true})
  const entries=catalog.list().recipes.filter(r=>r.id==='deepblend.glazed-cup');assert.deepEqual(entries.map(r=>r.version).sort(),['1.0.0','2.0.0','3.0.0','3.2.0'])
  const select=version=>{const r=entries.find(r=>r.version===version);return {id:r.id,version:r.version,digest:r.digest}}
  const original=select('1.0.0'),middle=select('2.0.0'),current=select('3.2.0')
  assert.equal(catalog.instantiate(original).sceneSpec.entities.find(e=>e.id==='cup').generator.rootTension,1)
  assert.equal(catalog.instantiate(middle).sceneSpec.entities.find(e=>e.id==='cup').generator.rootTension,1.5)
  assert.equal(catalog.instantiate(current).sceneSpec.entities.find(e=>e.id==='cup').generator.rootTension,2.5)
  const middleMade=await studio.createProject({title:'historical cup v2',recipe:middle,saveCheckpoint:false}),middleDirectory=studio.store.revisionDirectory(middleMade.projectId,'r0001'),middleManifest=studio.store.readRevisionManifest(middleMade.projectId,'r0001')
  const middleBefore=Object.fromEntries(['scene-spec.json',middleManifest.recipe.lockPath].map(p=>[p,readFileSync(join(middleDirectory,p))]))
  const middleLock=JSON.parse(middleBefore[middleManifest.recipe.lockPath]);assert.equal(middleLock.version,'2.0.0')
  assert.equal(sha256(middleLock.sceneSource),'7bf69996931787262aa7a1155d80149c8e2e2ee7041fd771884070c032ef80ca')
  assert.equal(JSON.parse(middleLock.sceneSource).entities.find(e=>e.id==='cup').generator.rootTension,1.5)
  const made=await studio.createProject({title:'historical cup',recipe:original,saveCheckpoint:false}),directory=studio.store.revisionDirectory(made.projectId,'r0001'),manifest=studio.store.readRevisionManifest(made.projectId,'r0001')
  const before=Object.fromEntries(['scene-spec.json',manifest.recipe.lockPath].map(p=>[p,readFileSync(join(directory,p))]))
  const lock=JSON.parse(before[manifest.recipe.lockPath]);assert.equal(lock.version,'1.0.0');assert.equal(sha256(lock.sceneSource),'59e8d58c33bd4dfb16af906d894ffd12cd12c3b3a8395579c9ae0df7856b6b5c')
  assert.equal(JSON.parse(lock.sceneSource).entities.find(e=>e.id==='cup').generator.rootTension,undefined)
  rmSync(join(recipes,'cup-old'),{recursive:true});assert.throws(()=>catalog.instantiate(original),{code:'RECIPE_NOT_FOUND'})
  rmSync(join(recipes,'cup-middle'),{recursive:true});assert.throws(()=>catalog.instantiate(middle),{code:'RECIPE_NOT_FOUND'})
  assert.equal(catalog.instantiate(current).lock.version,'3.2.0')
  for(const [p,b]of Object.entries(before))assert(b.equals(readFileSync(join(directory,p))))
  for(const [p,b]of Object.entries(middleBefore))assert(b.equals(readFileSync(join(middleDirectory,p))))
})

test('a saved 2.0.0 speaker remains editable after the installed catalog advances to 2.2.0', t => {
  const root = mkdtempSync(join(tmpdir(), 'deepblend-speaker-upgrade-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  cpSync(new URL('../fixtures/modular-speaker-v2/', import.meta.url), join(root, 'speaker'), { recursive: true })
  const catalog = new RecipeCatalog({ builtinRoot: root }), entry = catalog.list().recipes[0]
  const request = { id: entry.id, version: entry.version, digest: entry.digest }
  const saved = catalog.instantiate(request), original = JSON.stringify(saved.lock)
  rmSync(join(root, 'speaker'), { recursive: true })
  cpSync(new URL('../../recipes/modular-speaker/', import.meta.url), join(root, 'speaker'), { recursive: true })
  assert.deepEqual(catalog.list().errors, [])
  assert.equal(catalog.list().recipes[0].version, '2.2.0')
  assert.throws(() => catalog.instantiate(request), { code: 'RECIPE_NOT_FOUND' })
  const replay = instantiateRecipeLock(saved.lock, { 'cabinet-width-mm': 300 })
  assert.equal(replay.recipe.version, '2.0.0')
  assert.equal(replay.spec.entities.find(entity => entity.id === 'grille-warp-0').generator.pathInterpolation, 'poly')
  assert.ok(Math.abs(replay.spec.entities.find(entity => entity.id === 'cabinet-shell').generator.dimensions[0] - .3) < 1e-10)
  assert.equal(JSON.stringify(saved.lock), original)
})

test('cup three-dimension creation and continued editing retain native intent, appearance and original lock bytes', async t => {
  const { studio, request } = setup(t, 'glazed-cup')
  const made = await studio.createProject({ title: 'Thick wall cup', recipe: { ...request,
    parameters: { 'cup-height-mm': 115, 'cup-outer-diameter-mm': 84, 'cup-wall-mm': 4 } }, saveCheckpoint: false })
  const projectId = made.projectId, origin = studio.store.revisionDirectory(projectId, 'r0001')
  const bytes = Object.fromEntries(['scene-spec.json','recipe-lock.json'].map(n=>[n,readFileSync(join(origin,n))]))
  const first = await studio.getRecipeParameters(projectId)
  assert.equal(first.available, true); assert.equal(first.parameters.length, 3)
  assert.deepEqual(Object.fromEntries(first.parameters.map(p=>[p.id,p.value])), { 'cup-height-mm':115,'cup-outer-diameter-mm':84,'cup-wall-mm':4 })
  const spec = JSON.parse(bytes['scene-spec.json']), cup = spec.entities.find(e=>e.id==='cup').generator
  assert.ok(Math.abs(cup.height-.115)<1e-12); assert.ok(Math.abs(cup.radius-.042)<1e-12); assert.ok(Math.abs(cup.wallThickness-.004)<1e-12)
  const resized = await studio.updateRecipeParameters({projectId,baseRevision:'r0001',parameters:{'cup-height-mm':125},saveCheckpoint:false,idempotencyKey:'cup-height-edit'})
  assert.equal(resized.revision,'r0002')
  const after = JSON.parse(readFileSync(join(studio.store.revisionDirectory(projectId,'r0002'),'scene-spec.json'))),g=after.entities.find(e=>e.id==='cup').generator
  assert.ok(Math.abs(g.height-.125)<1e-12); assert.equal(g.radius,cup.radius);assert.equal(g.wallThickness,cup.wallThickness)
  assert.deepEqual(after.materials,spec.materials)
  await assert.rejects(()=>studio.updateRecipeParameters({projectId,baseRevision:'r0002',parameters:{'cup-wall-mm':99},saveCheckpoint:false}),{code:'RECIPE_PARAMETER_INVALID'})
  for(const [n,b] of Object.entries(bytes))assert.ok(readFileSync(join(origin,n)).equals(b))
  assert.equal(studio.store.readRecord(projectId).currentRevision,'r0002')
})

test('legacy250mm repair persists across hand edits, retry and restore without changing historical lock bytes', async t => {
 const {studio,recipes,catalog}=setup(t)
 cpSync(new URL('../fixtures/metal-lamp-v2.2/',import.meta.url),join(recipes,'lamp'),{recursive:true})
 writeFileSync(join(recipes,'lamp','recipe.json'),readFileSync(new URL('../fixtures/metal-lamp-v21/recipe.json',import.meta.url)))
 const legacy=catalog.list().recipes[0],made=await studio.createProject({title:'Legacy250mm',saveCheckpoint:false,recipe:{id:legacy.id,version:legacy.version,digest:legacy.digest,parameters:{'shade-diameter-mm':250}}})
 const origin=studio.store.revisionDirectory(made.projectId,'r0001'),before=readFileSync(join(origin,'recipe-lock.json'))
 const intent={projectId:made.projectId,baseRevision:'r0001',parameters:{'shade-diameter-mm':250},saveCheckpoint:false}
 const repaired=await studio.updateRecipeParameters(intent)
 assert.equal(repaired.revision,'r0002');assert.equal(repaired.parameterState.assemblyRepair,'metal-lamp-clearance/v1')
 assert.equal((await studio.updateRecipeParameters(intent)).idempotentReplay,true)
 const spec=studio.store.readRevisionSpec(made.projectId,'r0002');assert.ok(Math.abs(spec.entities.find(e=>e.id==='upright-mast').transform.location[0]+.086)<1e-12)
 await studio.applyScenePatch({projectId:made.projectId,baseRevision:'r0002',saveCheckpoint:false,operations:[{op:'material.parameter.update',materialId:spec.materials[0].id,parameter:'roughness',value:.517}]})
 const resized=await studio.updateRecipeParameters({projectId:made.projectId,baseRevision:'r0003',parameters:{'shade-diameter-mm':230},saveCheckpoint:false})
 assert.equal(resized.revision,'r0004');assert.equal(studio.store.readRevisionSpec(made.projectId,'r0004').materials[0].parameters.roughness,.517)
 await studio.restoreRevision({projectId:made.projectId,revision:'r0001',expectedCurrentRevision:'r0004'})
 assert.equal((await studio.getRecipeParameters(made.projectId)).recipe.version,'2.1.0')
 assert.deepEqual(readFileSync(join(origin,'recipe-lock.json')),before)
})

function savedLampPlacement(spec) {
  const angle = 35*Math.PI/180, cosine = Math.cos(angle), sine = Math.sin(angle)
  const pivot = [.12, -.08, 0], offset = [.21, -.11, .02]
  return spec.entities.filter(entity => entity.id !== 'studio-floor').map(entity => {
    const [x, y, z] = entity.transform.location, [rx, ry, rz] = entity.transform.rotationEuler
    return { op: 'entity.transform.update', entityId: entity.id,
      location: [pivot[0] + cosine*(x-pivot[0]) - sine*(y-pivot[1]) + offset[0],
        pivot[1] + sine*(x-pivot[0]) + cosine*(y-pivot[1]) + offset[1], z + offset[2]],
      rotationEuler: [rx, ry, rz + angle] }
  })
}

test('a saved placed lamp continues250 then230, retries and restores with its pose, style and origin lock intact', async t => {
  const { studio, request, recipes } = setup(t)
  const { projectId } = await studio.createProject({ title: 'Placed lamp', recipe: request, saveCheckpoint: false })
  const origin = studio.store.revisionDirectory(projectId, 'r0001')
  const original = Object.fromEntries(['scene-spec.json', 'recipe-lock.json', 'revision-manifest.json']
    .map(name => [name, readFileSync(join(origin, name))]))
  const lock = JSON.parse(original['recipe-lock.json']), spec = studio.store.readRevisionSpec(projectId, 'r0001')
  const shade = structuredClone(spec.entities.find(entity => entity.id === 'shade-shell').generator); shade.segments = 160
  const operations = [...savedLampPlacement(spec),
    { op: 'material.parameter.update', materialId: spec.materials[0].id, parameter: 'roughness', value: .517 },
    { op: 'entity.generator.set', entityId: 'shade-shell', generator: shade },
    { op: 'camera.update', cameraId: 'hero', lens: 61 }]
  const placed = await studio.applyScenePatch({ projectId, baseRevision: 'r0001', operations, saveCheckpoint: false })
  assert.equal(placed.revision, 'r0002')
  const start = studio.store.readRevisionSpec(projectId, 'r0002'), placedDirectory = studio.store.revisionDirectory(projectId, 'r0002')
  const placedBytes = readFileSync(join(placedDirectory, 'scene-spec.json'))
  const controls = await studio.getRecipeParameters(projectId)
  assert.equal(controls.available, true); assert.deepEqual(controls.conflicts, [])
  assert.equal(controls.originRevision, 'r0001')
  // Continuation is from the saved lock even when the installed catalog is unavailable.
  rmSync(recipes, { recursive: true })
  let baseRevision = 'r0002'
  for (const diameter of [250, 230]) {
    const intent = { projectId, baseRevision, parameters: { 'shade-diameter-mm': diameter },
      saveCheckpoint: false, idempotencyKey: 'placed-lamp-' + diameter }
    const saved = await studio.updateRecipeParameters(intent)
    const expectedRevision = diameter === 250 ? 'r0003' : 'r0004'
    assert.equal(saved.revision, expectedRevision)
    const replay = await studio.updateRecipeParameters(intent)
    assert.equal(replay.idempotentReplay, true); assert.equal(replay.revision, expectedRevision)
    const current = studio.store.readRevisionSpec(projectId, expectedRevision)
    const expected = instantiateRecipeLock(lock, { 'shade-diameter-mm': diameter }).spec
    const targetLocations = new Map(savedLampPlacement(expected).map(operation => [operation.entityId, operation.location]))
    for (const entity of current.entities) {
      const prior = start.entities.find(item => item.id === entity.id)
      if (entity.id === 'studio-floor') { assert.deepEqual(entity, prior); continue }
      entity.transform.location.forEach((value, axis) => assert.ok(Math.abs(value - targetLocations.get(entity.id)[axis]) < 1e-12))
      assert.deepEqual(entity.transform.rotationEuler, prior.transform.rotationEuler)
      assert.deepEqual(entity.transform.scale, prior.transform.scale)
    }
    for (const id of ['shade-shell', 'shade-enamel-lining']) {
      assert.deepEqual(current.entities.find(entity => entity.id === id).generator.profile,
        expected.entities.find(entity => entity.id === id).generator.profile)
    }
    assert.deepEqual(current.entities.find(entity => entity.id === 'swept-upper-arm').generator.path,
      expected.entities.find(entity => entity.id === 'swept-upper-arm').generator.path)
    assert.equal(current.entities.find(entity => entity.id === 'shade-shell').generator.segments, 160)
    for (const field of ['materials', 'cameras', 'lights', 'world', 'animationTracks']) assert.deepEqual(current[field], start[field])
    assert.equal(saved.parameterState.values['shade-diameter-mm'], diameter)
    const read = await studio.getRecipeParameters(projectId)
    assert.equal(read.parameters.find(parameter => parameter.id === 'shade-diameter-mm').value, diameter)
    assert.equal(read.originRevision, 'r0001'); assert.deepEqual(read.conflicts, [])
    baseRevision = expectedRevision
  }
  await studio.restoreRevision({ projectId, revision: 'r0002', expectedCurrentRevision: 'r0004' })
  const restored = await studio.getRecipeParameters(projectId)
  assert.equal(restored.parameters.find(parameter => parameter.id === 'shade-diameter-mm').value, 209.8)
  assert.deepEqual(restored.conflicts, [])
  const again = await studio.updateRecipeParameters({ projectId, baseRevision: 'r0002',
    parameters: { 'shade-diameter-mm': 250 }, saveCheckpoint: false, idempotencyKey: 'placed-lamp-after-restore' })
  assert.equal(again.parameterState.values['shade-diameter-mm'], 250)
  for (const [name, bytes] of Object.entries(original)) assert.deepEqual(readFileSync(join(origin, name)), bytes)
  assert.deepEqual(readFileSync(join(placedDirectory, 'scene-spec.json')), placedBytes)
})

test('an independently moved unbound lamp part reports a conflict and cannot publish a parameter revision', async t => {
  const { studio, request } = setup(t)
  const { projectId } = await studio.createProject({ title: 'Detached bulb', recipe: request, saveCheckpoint: false })
  const spec = studio.store.readRevisionSpec(projectId, 'r0001')
  await studio.applyScenePatch({ projectId, baseRevision: 'r0001', saveCheckpoint: false, operations: savedLampPlacement(spec) })
  const bulb = studio.store.readRevisionSpec(projectId, 'r0002').entities.find(entity => entity.id === 'opal-bulb')
  const location = [...bulb.transform.location]; location[1] += .001
  await studio.applyScenePatch({ projectId, baseRevision: 'r0002', saveCheckpoint: false,
    operations: [{ op: 'entity.transform.update', entityId: bulb.id, location }] })
  const directory = studio.store.revisionDirectory(projectId, 'r0003'), source = readFileSync(join(directory, 'scene-spec.json'))
  const read = await studio.getRecipeParameters(projectId)
  assert.ok(read.conflicts.some(conflict => conflict.entityId === bulb.id && conflict.property === 'location'))
  for (const parameters of [{}, { 'shade-diameter-mm': 209.8 }, { 'shade-diameter-mm': 250 }]) {
    await assert.rejects(studio.updateRecipeParameters({ projectId, baseRevision: 'r0003', parameters, saveCheckpoint: false }),
      { code: 'RECIPE_PARAMETER_CONFLICT' })
    assert.equal(studio.store.readRecord(projectId).currentRevision, 'r0003')
    assert.equal(existsSync(studio.store.revisionDirectory(projectId, 'r0004')), false)
    assert.deepEqual(readFileSync(join(directory, 'scene-spec.json')), source)
  }
})

test('independently edited native checkpoint refuses resizing and preserves native bytes and revision pointer', async t => {
 const {studio,request}=setup(t)
 const made=await studio.createProject({title:'Native hand edits',saveCheckpoint:false,recipe:request})
 const rev=studio.store.revisionDirectory(made.projectId,'r0001'),path=join(rev,'scene.blend'),manifestPath=join(rev,'revision-manifest.json'),original=Buffer.from('original native bytes')
 writeFileSync(path,original);const manifest=JSON.parse(readFileSync(manifestPath));manifest.checkpoint='revisions/r0001/scene.blend';manifest.checkpointBinding={sha256:sha256(original),bytes:original.length};writeFileSync(manifestPath,JSON.stringify(manifest))
 const edited=Buffer.from('independent Blender mesh edit');writeFileSync(path,edited)
 await assert.rejects(studio.updateRecipeParameters({projectId:made.projectId,baseRevision:'r0001',parameters:{'shade-diameter-mm':250},saveCheckpoint:false}),{code:'RECIPE_PARAMETER_CONFLICT'})
 assert.equal(studio.store.readRecord(made.projectId).currentRevision,'r0001');assert.deepEqual(readFileSync(path),edited);assert.equal(existsSync(studio.store.revisionDirectory(made.projectId,'r0002')),false)
 writeFileSync(path,original)
 const saved=await studio.updateRecipeParameters({projectId:made.projectId,baseRevision:'r0001',parameters:{'shade-diameter-mm':250},saveCheckpoint:false});assert.equal(saved.revision,'r0002');assert.deepEqual(readFileSync(path),original)
})

test('a native edit arriving during compilation refuses publication and preserves the old revision', async t => {
 const {studio,request}=setup(t),{requiredSceneFeatures}=await import('@deepblend/dsh-blender-contracts')
 const made=await studio.createProject({title:'Native race',saveCheckpoint:false,recipe:request}),rev=studio.store.revisionDirectory(made.projectId,'r0001'),path=join(rev,'scene.blend'),manifestPath=join(rev,'revision-manifest.json'),original=Buffer.from('native producer bytes'),edited=Buffer.from('native edit during compilation')
 writeFileSync(path,original);const manifest=JSON.parse(readFileSync(manifestPath));manifest.checkpoint='revisions/r0001/scene.blend';manifest.checkpointBinding={sha256:sha256(original),bytes:original.length};writeFileSync(manifestPath,JSON.stringify(manifest));let calls=0
 studio.transactions.runtime={getCapabilities:async()=>({installed:true,sceneFeatures:requiredSceneFeatures(studio.store.readRevisionSpec(made.projectId,'r0001'))}),compileScene:async()=>{calls++;writeFileSync(path,edited);return {report:{validation:{ok:true},sceneFingerprint:{totalPolygons:24}},envelope:{warnings:[],notices:[]}}}}
 await assert.rejects(studio.updateRecipeParameters({projectId:made.projectId,baseRevision:'r0001',parameters:{'shade-diameter-mm':250},saveCheckpoint:true}),{code:'RECIPE_PARAMETER_CONFLICT'})
 assert.equal(calls,1);assert.equal(studio.store.readRecord(made.projectId).currentRevision,'r0001');assert.deepEqual(readFileSync(path),edited);assert.equal(existsSync(studio.store.revisionDirectory(made.projectId,'r0002')),false)
})


test('dimension receipts report actual custom button keys from the selected saved revision, including save and restore', async t => {
  const {studio,request}=setup(t,'modular-speaker')
  const {projectId}=await studio.createProject({title:'Custom button timing',recipe:request,saveCheckpoint:false})
  const track=structuredClone(studio.store.readRevisionSpec(projectId,'r0001').animationTracks[0]);track.keyframes[1].frame=26;track.keyframes[1].value-=.001
  await studio.applyScenePatch({projectId,baseRevision:'r0001',saveCheckpoint:false,operations:[{op:'animation.track.set',track}]})
  const read=await studio.getRecipeParameters(projectId)
  assert.equal(read.animationSource,'saved-scene-spec')
  assert.deepEqual(read.linkedAnimationTracks,[{id:track.id,targetEntityId:track.targetEntityId,property:track.property,keyframes:track.keyframes}])
  read.linkedAnimationTracks[0].keyframes[1].frame=99
  assert.equal((await studio.getRecipeParameters(projectId)).linkedAnimationTracks[0].keyframes[1].frame,26)
  const saved=await studio.updateRecipeParameters({projectId,baseRevision:'r0002',parameters:{'cabinet-height-mm':200},saveCheckpoint:false})
  const keys=saved.parameters.linkedAnimationTracks[0].keyframes
  assert.deepEqual(keys.map(k=>k.frame),[1,26,48])
  keys.forEach((k,i)=>assert.ok(Math.abs(k.value-track.keyframes[i].value-.038)<1e-12))
  await studio.restoreRevision({projectId,revision:'r0001',expectedCurrentRevision:'r0003'})
  assert.deepEqual((await studio.getRecipeParameters(projectId)).linkedAnimationTracks[0].keyframes.map(k=>k.frame),[1,24,48])
  assert.deepEqual((await studio.getRecipeParameters(projectId,{revision:'r0002'})).linkedAnimationTracks[0].keyframes,track.keyframes)
  const cup=setup(t,'glazed-cup'),made=await cup.studio.createProject({title:'No linked button',recipe:cup.request,saveCheckpoint:false})
  assert.deepEqual((await cup.studio.getRecipeParameters(made.projectId)).linkedAnimationTracks,[])
})


test('saved dimension receipts group actual front, rear, top and foot moves without treating origin deltas as clearances', async t => {
 const {studio,request}=setup(t,'modular-speaker');const made=await studio.createProject({title:'Movement receipt',recipe:request,saveCheckpoint:false})
 const intent={projectId:made.projectId,baseRevision:'r0001',parameters:{'cabinet-width-mm':300,'cabinet-depth-mm':150,'cabinet-height-mm':180},saveCheckpoint:false}
 const saved=await studio.updateRecipeParameters(intent),change=saved.placementChanges,group=id=>change.groups.find(g=>g.entityIds.includes(id))
 assert.deepEqual(change.generatorChangedEntityIds,['shell-cavity-tool','front-opening-tool','rear-service-tool','cabinet-shell','front-baffle','front-gasket','rear-panel-gasket','rear-service-panel']);assert.equal(change.source,'saved-scene-spec');assert.equal(change.coordinateField,'entity.transform.location');assert.equal(change.fromRevision,'r0001');assert.equal(change.toRevision,'r0002')
 assert.ok(group('volume-knob'),'Saved receipt includes the actual front-control move');assert.deepEqual(group('volume-knob').deltaMm,[18,-6,9]);assert.deepEqual(group('driver-cone').deltaMm,[-18,-6,9]);assert.deepEqual(group('power-plug').deltaMm,[0,6,0]);assert.deepEqual(group('power-cable').deltaMm,[0,6,0]);assert.deepEqual(group('top-button').deltaMm,[18,0,18]);assert.deepEqual(group('cabinet-shell').deltaMm,[0,0,9]);assert.deepEqual(group('foot-l-f').deltaMm,[-18,-6,0])
 const ids=change.groups.flatMap(g=>g.entityIds);assert.equal(new Set(ids).size,ids.length);assert.ok(!ids.includes('studio-floor'))
 const original=structuredClone(change);change.groups[0].deltaMm[0]=999;assert.deepEqual((await studio.updateRecipeParameters(intent)).placementChanges,original)
 const spec=studio.store.readRevisionSpec(made.projectId,'r0002'),knob=spec.entities.find(e=>e.id==='volume-knob')
 await studio.applyScenePatch({projectId:made.projectId,baseRevision:'r0002',saveCheckpoint:false,operations:[{op:'entity.transform.update',entityId:knob.id,location:[knob.transform.location[0]+.001,...knob.transform.location.slice(1)]}]})
 assert.deepEqual((await studio.updateRecipeParameters(intent)).placementChanges,original)
 assert.equal(studio.store.readRecord(made.projectId).currentRevision,'r0003')
})

test('unchanged dimensions have no fictitious moves; historical no-op receipt identifies the selected revision', async t => {
 const {studio,request}=setup(t,'modular-speaker');const made=await studio.createProject({title:'Same dimensions',recipe:request,saveCheckpoint:false})
 const result=await studio.updateRecipeParameters({projectId:made.projectId,baseRevision:'r0001',parameters:{'cabinet-width-mm':264},saveCheckpoint:false})
 assert.equal(result.unchanged,true);assert.deepEqual(result.placementChanges,{source:'saved-scene-spec',coordinateField:'entity.transform.location',fromRevision:'r0001',toRevision:'r0001',groups:[],generatorChangedEntityIds:[]})
})


test('a relocated old project reports its active directory and root without rewriting stored metadata or history', async t => {
 const {studio,request,root}=setup(t,'modular-speaker'),made=await studio.createProject({title:'Relocated speaker',recipe:request,saveCheckpoint:false})
 const original=studio.store.projectDirectory(made.projectId),targetRoot=join(root,'restored','projects'),target=join(targetRoot,made.projectId);mkdirSync(targetRoot,{recursive:true});cpSync(original,target,{recursive:true})
 const recordBefore=readFileSync(join(target,'project.json')),specBefore=readFileSync(join(target,'revisions','r0001','scene-spec.json')),context=new Context();context.provide('blenderRuntime',{})
 const restored=new BlenderStudio(context,StudioConfig({workspaceRoot:join(root,'restored'),projectsRoot:targetRoot,reconcileOnStart:false}))
 const project=await restored.getProject(made.projectId)
 assert.equal(project.projectsRoot,targetRoot);assert.equal(project.projectDirectory,realpathSync(target))
 assert.ok(existsSync(join(project.projectDirectory,'revisions','r0001','scene-spec.json')))
 assert.equal((await restored.listProjects()).projectsRoot,targetRoot)
 assert.equal((await restored.getProject(made.projectId,{revision:'r0001'})).projectDirectory,realpathSync(target))
 assert.deepEqual(readFileSync(join(target,'project.json')),recordBefore)
 assert.deepEqual(readFileSync(join(target,'revisions','r0001','scene-spec.json')),specBefore)
 assert.equal(JSON.parse(recordBefore).projectsRoot,realpathSync(studio.projectsRoot))
})

// These controlled compiler bytes test transaction atomicity, not native geometry.
function framingReportFixture(spec, backoffM = .03) {
  const camera=spec.cameras.find(c=>c.id==='hero')
  return {validation:{ok:true},sceneFingerprint:{totalPolygons:24},renderConfig:{resolution:[640,480],frameStart:1},
    cameraFraming:{schemaVersion:'deepblend.camera-framing/v1',entityId:'cup',cameraId:'hero',margin:.03,
      frame:1,resolution:[640,480],resolutionPercentage:100,pixelAspect:[1,1],cameraLocation:camera.transform.location,
      cameraType:'PERSP',lens:camera.lens,sensorWidth:camera.sensorWidth??36,backoffM,vertices:24,
      nearestDepthM:.3,farthestDepthM:.6,scope:'evaluated-cup-vertices-at-reported-frame-and-render-aspect'}}
}

test('missing or inconsistent native framing refuses publication and keeps the old native file, lock and pointer',async t=>{
  for(const damage of [
    r=>{delete r.cameraFraming},r=>{r.cameraFraming.frame=24},r=>{r.cameraFraming.cameraId='roots'},
    r=>{r.cameraFraming.backoffM=NaN},r=>{r.cameraFraming.pixelAspect=[2,1]},r=>{r.cameraFraming.scope='whole-model-certified'},
    r=>{r.cameraFraming.cameraLocation=[0,0,0]},r=>{r.cameraFraming.resolutionPercentage=50},
  ]){
    const {studio,request}=setup(t,'glazed-cup'),{requiredSceneFeatures}=await import('@deepblend/dsh-blender-contracts')
    const made=await studio.createProject({title:'Framing refusal',recipe:request,saveCheckpoint:false}),id=made.projectId,origin=studio.store.revisionDirectory(id,'r0001')
    const bytes=Buffer.from('controlled original native bytes; atomicity fixture only'),native=join(origin,'scene.blend'),manifestPath=join(origin,'revision-manifest.json')
    writeFileSync(native,bytes);const manifest=JSON.parse(readFileSync(manifestPath));manifest.checkpoint='revisions/r0001/scene.blend';manifest.checkpointBinding={sha256:sha256(bytes),bytes:bytes.length};writeFileSync(manifestPath,JSON.stringify(manifest))
    const pointer=readFileSync(join(studio.store.projectDirectory(id),'project.json')),lock=readFileSync(join(origin,'recipe-lock.json'));let calls=0
    studio.transactions.runtime={getCapabilities:async()=>({installed:true,sceneFeatures:requiredSceneFeatures(studio.store.readRevisionSpec(id,'r0001'))}),compileScene:async input=>{
      calls++;assert.equal(input.session,false);assert.deepEqual(input.cameraFraming,{entityId:'cup',cameraId:'hero',margin:.03})
      const report=framingReportFixture(JSON.parse(readFileSync(input.sceneSpecPath)));damage(report)
      const directory=mkdtempSync(join(input.projectRoot,'controlled-framing-'));try{writeFileSync(join(directory,'result.blend'),'unpublished controlled candidate');await input.onWorkingDirectory({directory});return{report,envelope:{warnings:[],notices:[]}}}finally{rmSync(directory,{recursive:true,force:true})}
    }}
    await assert.rejects(studio.updateRecipeParameters({projectId:id,baseRevision:'r0001',parameters:{'cup-height-mm':130},saveCheckpoint:true}),{code:'PROTOCOL_VERSION_MISMATCH'})
    assert.equal(calls,1);assert.deepEqual(readFileSync(native),bytes);assert.deepEqual(readFileSync(join(origin,'recipe-lock.json')),lock);assert.deepEqual(readFileSync(join(studio.store.projectDirectory(id),'project.json')),pointer)
    assert.equal(existsSync(studio.store.revisionDirectory(id,'r0002')),false)
  }
})

test('a failed second framing compile, residual crop or concurrent native edit cannot publish a partial revision',async t=>{
  for(const failure of ['second-compile','remaining-crop','native-edit']){
    const {studio,request}=setup(t,'glazed-cup'),{requiredSceneFeatures}=await import('@deepblend/dsh-blender-contracts')
    const made=await studio.createProject({title:'Framing second stage',recipe:request,saveCheckpoint:false}),id=made.projectId,origin=studio.store.revisionDirectory(id,'r0001'),native=join(origin,'scene.blend'),bytes=Buffer.from('original controlled native bytes')
    writeFileSync(native,bytes);const manifestPath=join(origin,'revision-manifest.json'),manifest=JSON.parse(readFileSync(manifestPath));manifest.checkpoint='revisions/r0001/scene.blend';manifest.checkpointBinding={sha256:sha256(bytes),bytes:bytes.length};writeFileSync(manifestPath,JSON.stringify(manifest))
    const pointer=readFileSync(join(studio.store.projectDirectory(id),'project.json'));let calls=0
    studio.transactions.runtime={getCapabilities:async()=>({installed:true,sceneFeatures:requiredSceneFeatures(studio.store.readRevisionSpec(id,'r0001'))}),compileScene:async input=>{
      calls++;assert.equal(input.session,false)
      if(calls===2&&failure==='second-compile')throw Error('controlled second framing compile failure')
      const spec=JSON.parse(readFileSync(input.sceneSpecPath)),report=framingReportFixture(spec,calls===1||failure==='remaining-crop'?.03:0)
      if(calls===2&&failure==='native-edit')writeFileSync(native,'independent native edit during second compile')
      const directory=mkdtempSync(join(input.projectRoot,'controlled-framing-'));try{writeFileSync(join(directory,'result.blend'),'controlled candidate bytes');await input.onWorkingDirectory({directory});return{report,envelope:{warnings:[],notices:[]}}}finally{rmSync(directory,{recursive:true,force:true})}
    }}
    await assert.rejects(studio.updateRecipeParameters({projectId:id,baseRevision:'r0001',parameters:{'cup-height-mm':130},saveCheckpoint:true}),failure==='second-compile'?/controlled second framing compile failure/:{code:failure==='remaining-crop'?'SCENE_VALIDATION_FAILED':'RECIPE_PARAMETER_CONFLICT'})
    assert.equal(calls,2);assert.deepEqual(readFileSync(join(studio.store.projectDirectory(id),'project.json')),pointer);assert.equal(existsSync(studio.store.revisionDirectory(id,'r0002')),false)
    assert.deepEqual(readFileSync(native),failure==='native-edit'?Buffer.from('independent native edit during second compile'):bytes)
  }
})

test('a corrected hero returns its measured frame/aspect receipt, retains first-stage notices and replays without compiling twice again',async t=>{
  const {studio,request}=setup(t,'glazed-cup'),{requiredSceneFeatures,sceneSpecDigest,specHash}=await import('@deepblend/dsh-blender-contracts')
  const made=await studio.createProject({title:'Framing receipt',recipe:request,saveCheckpoint:false}),id=made.projectId;let calls=0
  studio.transactions.runtime={getCapabilities:async()=>({installed:true,sceneFeatures:requiredSceneFeatures(studio.store.readRevisionSpec(id,'r0001'))}),compileScene:async input=>{
    calls++;assert.equal(input.session,false);const spec=JSON.parse(readFileSync(input.sceneSpecPath)),report=framingReportFixture(spec,calls===1?.03:0)
    const directory=mkdtempSync(join(input.projectRoot,'controlled-framing-'));try{writeFileSync(join(directory,'result.blend'),'controlled framing receipt bytes; not real geometry');await input.onWorkingDirectory({directory});return{report,envelope:{warnings:[],notices:calls===1?[{code:'CONTROLLED_FIRST_STAGE_NOTICE',message:'Keep the first compile observation'}]:[]}}}finally{rmSync(directory,{recursive:true,force:true})}
  }}
  const intent={projectId:id,baseRevision:'r0001',parameters:{'cup-height-mm':130},saveCheckpoint:true},saved=await studio.updateRecipeParameters(intent)
  assert.equal(calls,2);assert.equal(saved.cameraFraming.backoffM,0);assert.equal(saved.cameraFraming.appliedBackoffM,.03);assert.equal(saved.cameraFraming.frame,1);assert.deepEqual(saved.cameraFraming.resolution,[640,480])
  assert.ok(studio.store.readJob(id,saved.job.jobId).warnings.some(w=>w.message==='Keep the first compile observation'))
  const spec=studio.store.readRevisionSpec(id,saved.revision),manifest=studio.store.readRevisionManifest(id,saved.revision)
  assert.equal(manifest.digestAfter,sceneSpecDigest(spec));assert.equal(manifest.specHashAfter,specHash(spec))
  assert.deepEqual(saved.parameterState.cupCameraRig.camera,spec.cameras.find(c=>c.id==='hero'))
  saved.cameraFraming.cameraLocation[0]=999;assert.notEqual(studio.store.readRevisionManifest(id,saved.revision).cameraFraming.cameraLocation[0],999)
  const replay=await studio.updateRecipeParameters(intent);assert.equal(replay.idempotentReplay,true);assert.equal(calls,2);assert.equal(replay.cameraFraming.appliedBackoffM,.03)
})
