#!/usr/bin/env node
/**
 * Independent v0.42 poster-quality acceptance re-test (8 main ZIP packages + controlled comparisons).
 *
 * Exercises both products (metal-lamp@2.3.0, modular-speaker@2.2.0) across both real
 * entry points (DSH tools and real Chrome CDP workbench: Chinese standalone page +
 * English DSH console) with real Host and real Blender 5.2.1.
 *
 * Key differences from the historical run-8 matrix (without touching built-in recipes
 * or selected-poster-delivery.e2e.mjs):
 *   - metal-lamp switches the project copy to 16:9 and runs real camera-fit (margin 0.14,
 *     all 23 non-floor lamp entities) so the source frame contains arm, neck, base and dial
 *     with clean top-left headline headroom, leaving original `hero` intact for reopen checks.
 *   - Verifies unified UI defaults (empty eyebrow/accentColor/scrimOpacity, cover fit,
 *     0.065 margin, guides off), live crop warnings (>25%), one-click switch to `contain`,
 *     narrow 390px layout, explicit scrim warning behavior, and adaptive local contrast.
 *   - Exports 8 verified main ZIPs (4 × A/B) with restart A refetch, cross-round W identity,
 *     zero V1 leakage, and relocated Blender light-edit/save-as/reopen verification.
 *   - Emits controlled `cover` + legacy eyebrow comparison PNGs alongside the 8-pack posters
 *     for exact same-methodology before/after WCAG 2.1 measurement against run-8.
 *
 * Usage:
 *   DEEPBLEND_E2E_ARTIFACTS=/path/to/fresh/dir node deepblend/tests/e2e/poster-quality-retest.e2e.mjs
 */
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from 'node:fs'
import { join, resolve } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import LocalSubprocess from '@deepseek-ai/dsh-subprocess-local'
import { decodePng, sha256 } from '@deepblend/dsh-blender-contracts'
import { Browser } from '../../tools/browser-driver.mjs'
import {
  REPO_ROOT,
  authenticateWebPage,
  dismissFirstRunDialogs,
  startWeb,
  storePatch,
} from '../../tools/dsh-web-harness.mjs'
import { importDsh } from '../lib/dsh-deployment.mjs'
import { clickWorkbenchControl } from './workbench-navigation.mjs'

const { isJsonValue } = await importDsh('dsh-util-values')
const { LocalJobRegistry } = await importDsh('dsh-jobs-local')
const [providerLocal, hostPlugin, toolPlugin] = await Promise.all([
  import('@deepblend/dsh-blender-provider-local'),
  import('@deepblend/dsh-blender-host'),
  import('@deepblend/dsh-blender-tool'),
])

const BLENDER_PATH = process.env.DEEPBLEND_BLENDER_PATH
  ?? join(REPO_ROOT, '.tools', 'Blender.app', 'Contents', 'MacOS', 'Blender')
const CHROME_PATH = process.env.DEEPBLEND_CHROME
  ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const FFMPEG_PATH = process.env.DEEPBLEND_FFMPEG_PATH ?? 'ffmpeg'
const FFPROBE_PATH = process.env.DEEPBLEND_FFPROBE_PATH ?? 'ffprobe'
const REOPEN_SCRIPT = join(REPO_ROOT, 'deepblend', 'tests', 'lib', 'verify-selected-poster-reopen.py')

if (!existsSync(BLENDER_PATH)) {
  console.error(`Blender not found at ${BLENDER_PATH}`)
  process.exit(2)
}
if (!existsSync(CHROME_PATH)) {
  console.error(`Chrome not found at ${CHROME_PATH}`)
  process.exit(2)
}

const outDir = resolve(process.env.DEEPBLEND_E2E_ARTIFACTS || join(REPO_ROOT, '.deepblend', 'quality', 'v042-poster-quality', 'retest-1'))
if (existsSync(outDir)) {
  console.error(`Refusing to overwrite existing evidence directory: ${outDir}`)
  process.exit(2)
}

for (const sub of ['stores', 'downloads', 'relocated', 'resaved', 'posters', 'comparisons', 'screenshots', 'traces', 'reopen']) {
  mkdirSync(join(outDir, sub), { recursive: true })
}

const checks = []
const groupReports = {}
const comparisonReports = {}
const metrics = {}
let failure = null

function record(name, ok, detail) {
  checks.push({ name, ok: Boolean(ok), detail: detail ?? null })
  console.log(`[${ok ? 'PASS' : 'FAIL'}] ${name}${detail !== undefined ? ` — ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : ''}`)
  if (!ok) throw new Error(`Assertion failed: ${name}${detail !== undefined ? ` (${typeof detail === 'string' ? detail : JSON.stringify(detail)})` : ''}`)
}

function saveJson(relPath, value) {
  const full = join(outDir, relPath)
  mkdirSync(resolve(full, '..'), { recursive: true })
  writeFileSync(full, JSON.stringify(value, null, 2) + '\n', 'utf8')
  return full
}

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'))
}

function fileSha256(path) {
  return sha256(readFileSync(path))
}

const sleep = ms => new Promise(res => setTimeout(res, ms))

async function waitFor(label, predicate, timeoutMs, intervalMs = 500) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await predicate()) return true
    await sleep(intervalMs)
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for: ${label}`)
}

async function streamToFile(stream, destPath) {
  const chunks = []
  for await (const chunk of stream) chunks.push(Buffer.from(chunk))
  const buffer = Buffer.concat(chunks)
  writeFileSync(destPath, buffer)
  return { bytes: buffer.byteLength, sha256: sha256(buffer) }
}

function captureEnvironment() {
  const execText = (cmd, cmdArgs) => {
    try { return execFileSync(cmd, cmdArgs, { encoding: 'utf8', timeout: 15000 }).trim() }
    catch (error) { return `unavailable: ${error.message}` }
  }
  const lampRecipe = readJson(join(REPO_ROOT, 'deepblend/recipes/metal-lamp/recipe.json'))
  const speakerRecipe = readJson(join(REPO_ROOT, 'deepblend/recipes/modular-speaker/recipe.json'))
  const dshVersion = readJson(join(REPO_ROOT, '.tools/dsh/node_modules/@deepseek-ai/dsh/package.json')).version
  const sharpVersion = (() => {
    try { return readJson(join(REPO_ROOT, 'node_modules/sharp/package.json')).version }
    catch { return 'unknown' }
  })()
  const envInfo = {
    capturedAt: new Date().toISOString(),
    gitHead: execText('git', ['rev-parse', 'HEAD']),
    gitBranch: execText('git', ['rev-parse', '--abbrev-ref', 'HEAD']),
    platform: `${process.platform}-${process.arch}`,
    node: process.version,
    dsh: dshVersion,
    sharp: sharpVersion,
    blenderPath: BLENDER_PATH,
    blenderVersion: execText(BLENDER_PATH, ['--version']).split('\n')[0],
    chromePath: CHROME_PATH,
    chromeVersion: execText(CHROME_PATH, ['--version']),
    python: execText('python3', ['--version']),
    recipes: {
      'deepblend.metal-lamp': { version: lampRecipe.version, inputSha256: lampRecipe.input.sha256 },
      'deepblend.modular-speaker': { version: speakerRecipe.version, inputSha256: speakerRecipe.input.sha256 },
    },
    scope: 'Independent v0.42 poster-quality re-test: real DSH tools + real Chrome CDP + real Host + real Blender 5.2.1. Isolated DSH_HOME/port/temp dir. No paid online models; does not replace two-human visual sign-off.',
  }
  saveJson('environment.json', envInfo)
  return envInfo
}

function makeToolHarness(attachmentsDir) {
  mkdirSync(attachmentsDir, { recursive: true })
  const registered = new Map()
  let seq = 0
  return {
    registered,
    name: 'poster-quality-retest-harness',
    apply(ctx) {
      ctx.provide('tools', {
        register(definition) {
          if (registered.has(definition.name)) throw new Error(`duplicate tool ${definition.name}`)
          registered.set(definition.name, definition)
          return () => registered.delete(definition.name)
        },
        get: name => registered.get(name),
        schemas: () => [...registered.values()].map(({ name, description, parameters }) => ({ name, description, parameters })),
        async execute(input) {
          const definition = registered.get(input.name)
          if (definition === undefined) throw new Error(`UNKNOWN_TOOL ${input.name}`)
          try {
            const value = await definition.execute(input.arguments ?? {}, {
              ...input,
              def: definition,
              deferContext() {},
              concludeTurn() {},
            })
            if (!isJsonValue(value)) {
              return { isError: true, error: { message: 'invalid output: not lossless JSON', info: { code: 'INVALID_OUTPUT' } }, content: [] }
            }
            return { isError: false, value, content: definition.output.render(input.arguments ?? {}, value) }
          } catch (error) {
            return { isError: true, error: { message: error?.message ?? String(error), info: { code: error?.code ?? 'UNKNOWN' } }, content: [] }
          }
        },
      })
      ctx.provide('attachments', {
        async saveImage({ data, mediaType, name }) {
          seq += 1
          const buf = Buffer.from(data)
          const digest = sha256(buf)
          const decoded = mediaType === 'image/png' ? decodePng(buf) : { width: 0, height: 0 }
          const file = join(attachmentsDir, `${String(seq).padStart(2, '0')}-${name || 'image.png'}`)
          writeFileSync(file, buf)
          return { attachmentId: `sha256:${digest}`, mediaType, bytes: buf.byteLength, width: decoded.width, height: decoded.height, name: name || 'image.png' }
        },
      })
    },
  }
}

async function composeRealHostAndTools(storeRoot, attachmentsDir) {
  const ctx = new Context()
  ctx.plugin(makeToolHarness(attachmentsDir))
  ctx.plugin(LocalSubprocess)
  ctx.plugin(LocalJobRegistry)
  ctx.plugin(providerLocal.default, {
    blenderPath: BLENDER_PATH,
    bootstrapPath: join(REPO_ROOT, 'packages', 'deepblend', 'provider-local', 'python', 'bootstrap.py'),
    workspaceRoot: storeRoot,
    timeoutMs: 1_800_000,
    capabilitiesCacheMs: 60_000,
  })
  ctx.plugin(hostPlugin.default, {
    projectsRoot: join(storeRoot, 'projects'),
    workspaceRoot: storeRoot,
    maxPreviewSamples: 64,
    ffmpegPath: FFMPEG_PATH,
    ffprobePath: FFPROBE_PATH,
    progressPollMs: 250,
    encodePreset: 'ultrafast',
  })
  ctx.plugin(toolPlugin)
  await waitFor('tool registry ready (21 tools)', () => ctx.get('tools')?.schemas?.().length === 21 && Boolean(ctx.get('blenderStudio')), 15000, 100)
  return ctx
}

function verifyZipWithPython({ zipPath, expectedBytes, expectedSha256, projectDir, revision, expectedPosterCount, expectedPosters, expectedRenderJobId, expectedFrame, expectedCameraId, expectedFrameSha256, extractTo }) {
  const py = `
import hashlib, json, sys, zipfile
from pathlib import Path
cfg = json.loads(sys.argv[1])
zip_path = Path(cfg['zipPath'])
raw = zip_path.read_bytes()
zip_sha = hashlib.sha256(raw).hexdigest()
assert len(raw) == cfg['expectedBytes'], f"ZIP bytes {len(raw)} != {cfg['expectedBytes']}"
assert zip_sha == cfg['expectedSha256'], f"ZIP sha256 {zip_sha} != {cfg['expectedSha256']}"
with zipfile.ZipFile(zip_path, 'r') as z:
    bad_crc = z.testzip()
    assert bad_crc is None, f"CRC failure at {bad_crc}"
    infos = z.infolist()
    names = [info.filename for info in infos]
    assert len(names) == len(set(names)), f"Duplicate entries: {names}"
    for name in names:
        assert not name.startswith('/') and '\\\\' not in name and '..' not in Path(name).parts, f"Unsafe entry: {name}"
    fm = json.loads(z.read('file-manifest.json'))
    mpaths = [row['path'] for row in fm['files']]
    assert len(mpaths) == len(set(mpaths))
    assert set(names) == set(mpaths) | {'file-manifest.json'}
    for row in fm['files']:
        data = z.read(row['path'])
        assert len(data) == row['bytes']
        assert hashlib.sha256(data).hexdigest() == row['sha256']
    rev = cfg['revision']
    project_dir = Path(cfg['projectDir'])
    assert z.read(f'revisions/{rev}/scene.blend') == (project_dir / 'revisions' / rev / 'scene.blend').read_bytes()
    assert z.read(f'revisions/{rev}/scene-spec.json') == (project_dir / 'revisions' / rev / 'scene-spec.json').read_bytes()
    sm = json.loads(z.read('snapshot-manifest.json'))
    assert sm.get('posterSelectionMode') == 'deepblend.snapshot-poster-selection/v1'
    assert sm['guarantees']['originalSourceBytesPreserved'] is False
    assert sm['guarantees']['selectedSourceBytesPreserved'] is True
    poster_prefix = f'revisions/{rev}/posters/'
    poster_entries = sorted(n for n in names if n.startswith(poster_prefix))
    poster_pngs = sorted(n for n in poster_entries if n.endswith('.png'))
    assert len(poster_pngs) == cfg['expectedPosterCount']
    assert len(poster_entries) == cfg['expectedPosterCount'] * 2 + 1
    poster_details = []
    for png_name in poster_pngs:
        pid = Path(png_name).stem
        spec_name = poster_prefix + pid + '.json'
        png_bytes = z.read(png_name)
        spec_bytes = z.read(spec_name)
        spec_obj = json.loads(spec_bytes)
        assert spec_obj['posterId'] == pid and spec_obj['revision'] == rev
        assert 'warnings' not in spec_obj and 'diagnostics' not in spec_obj
        assert spec_obj['schemaVersion'] == 'deepblend.poster/v1'
        png_sha = hashlib.sha256(png_bytes).hexdigest()
        assert spec_obj['output']['sha256'] == png_sha
        assert spec_obj['source']['renderJobId'] == cfg['expectedRenderJobId']
        assert spec_obj['source']['frame'] == cfg['expectedFrame']
        assert spec_obj['source']['cameraId'] == cfg['expectedCameraId']
        assert spec_obj['source']['sha256'] == cfg['expectedFrameSha256']
        assert spec_obj['source']['kind'] == 'render-frame'
        poster_details.append({
            'posterId': pid, 'headline': spec_obj['content']['headline'],
            'sizePreset': spec_obj['sizePreset'], 'width': spec_obj['output']['width'], 'height': spec_obj['output']['height'],
            'imageFit': spec_obj['layout']['imageFit'], 'eyebrow': spec_obj['content']['eyebrow'],
            'accentColor': spec_obj['theme']['accentColor'], 'scrimOpacity': spec_obj['theme']['scrimOpacity'],
            'pngSha256': png_sha, 'specSha256': hashlib.sha256(spec_bytes).hexdigest(),
            'pngPath': png_name, 'specPath': spec_name,
        })
    for ep in cfg['expectedPosters']:
        ap = next(p for p in poster_details if p['posterId'] == ep['posterId'])
        assert ap['pngSha256'] == ep['sha256']
        assert ap['headline'] == ep['headline']
    if cfg.get('extractTo'):
        target = Path(cfg['extractTo'])
        assert not target.exists()
        z.extractall(target)
    print(json.dumps({'zipBytes': len(raw), 'zipSha256': zip_sha, 'entryCount': len(names), 'posters': poster_details}))
`
  const stdout = execFileSync('python3', ['-c', py, JSON.stringify({
    zipPath, expectedBytes, expectedSha256, projectDir, revision,
    expectedPosterCount, expectedPosters, expectedRenderJobId, expectedFrame,
    expectedCameraId, expectedFrameSha256, extractTo,
  })], { encoding: 'utf8', timeout: 60000 })
  const result = JSON.parse(stdout)
  const extractCheck = execFileSync('python3', ['-c', `
import base64, json, sys, zipfile
with zipfile.ZipFile(sys.argv[1], 'r') as z:
    print(json.dumps({p: base64.b64encode(z.read(p)).decode('ascii') for p in json.loads(sys.argv[2])}))
`, zipPath, JSON.stringify(result.posters.map(p => p.pngPath))], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 60000 })
  const pngMap = JSON.parse(extractCheck)
  for (const poster of result.posters) {
    const decoded = decodePng(Buffer.from(pngMap[poster.pngPath], 'base64'))
    assert.equal(decoded.width, poster.width)
    assert.equal(decoded.height, poster.height)
    poster.decodedPixelsVerified = true
  }
  return result
}

function verifyCrossRoundBvsA({ group, pkgA, pkgB, v1, w, v2, zipAPath, zipBPath }) {
  const wA = pkgA.posters.find(p => p.posterId === w.posterId)
  const wB = pkgB.posters.find(p => p.posterId === w.posterId)
  assert(wA && wB)
  assert.equal(wA.pngSha256, wB.pngSha256)
  assert.equal(wA.specSha256, wB.specSha256)
  const leakPy = `
import json, sys, zipfile
zip_path, needles = sys.argv[1], json.loads(sys.argv[2])
leaks = []
with zipfile.ZipFile(zip_path, 'r') as z:
    for name in z.namelist():
        for n in needles:
            if n and n in name: leaks.append({'where': f'entry:{name}', 'needle': n})
        if name.endswith(('.json', '.md', '.txt')):
            text = z.read(name).decode('utf-8', errors='replace')
            for n in needles:
                if n and n in text: leaks.append({'where': name, 'needle': n})
print(json.dumps(leaks))
`
  const needles = [v1.posterId, v1.specDigest, v1.sha256, `posters/${v1.posterId}.png`, `posters/${v1.posterId}.json`]
  const leaks = JSON.parse(execFileSync('python3', ['-c', leakPy, zipBPath, JSON.stringify(needles)], { encoding: 'utf8', timeout: 30000 }))
  assert.equal(leaks.length, 0, `${group}: V1 leaked: ${JSON.stringify(leaks)}`)
  assert.notEqual(fileSha256(zipAPath), fileSha256(zipBPath))
  return { wIdentical: true, v1LeakCount: 0 }
}

function copyPosterPngsFromZip(zipPath, prefix, posters) {
  for (const poster of posters) {
    const dest = join(outDir, 'posters', `${prefix}-${poster.posterId}.png`)
    const b64 = execFileSync('python3', ['-c', `
import base64, sys, zipfile
with zipfile.ZipFile(sys.argv[1], 'r') as z:
    sys.stdout.write(base64.b64encode(z.read(sys.argv[2])).decode('ascii'))
`, zipPath, poster.pngPath], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 30000 })
    writeFileSync(dest, Buffer.from(b64, 'base64'))
  }
}

function verifyRelocatedBReopen({ group, kind, revision, zipBPath, extractDir, beforeBlendPath, expectedDimMm }) {
  const zipShaBefore = fileSha256(zipBPath)
  const extractedBlend = join(extractDir, 'revisions', revision, 'scene.blend')
  const extractedBlendShaBefore = fileSha256(extractedBlend)
  const resavedBlend = join(outDir, 'resaved', group, `${group}-edited.blend`)
  mkdirSync(resolve(resavedBlend, '..'), { recursive: true })
  const editOut = join(outDir, 'reopen', `${group}-edit.json`)
  const verifyOut = join(outDir, 'reopen', `${group}-verify-resaved.json`)
  const editRun = spawnSync(BLENDER_PATH, [
    '--background', '--factory-startup', '--disable-autoexec', '--python-exit-code', '1',
    '--python', REOPEN_SCRIPT, '--',
    '--mode', 'edit-light', '--kind', kind, '--blend', extractedBlend,
    '--before-blend', beforeBlendPath, '--resaved', resavedBlend,
    '--output', editOut, '--expected-dim-mm', String(expectedDimMm), '--light-factor', '1.1',
  ], { encoding: 'utf8', timeout: 180000, maxBuffer: 16 * 1024 * 1024 })
  writeFileSync(join(outDir, 'reopen', `${group}-edit.log`), (editRun.stdout ?? '') + (editRun.stderr ?? ''))
  record(`${group}: relocated B opens, passes geometry/camera checks, edits light 1.1x and saves new file`,
    editRun.status === 0, { status: editRun.status, stderr: editRun.status !== 0 ? editRun.stderr?.slice(-400) : undefined })
  const verifyRun = spawnSync(BLENDER_PATH, [
    '--background', '--factory-startup', '--disable-autoexec', '--python-exit-code', '1',
    '--python', REOPEN_SCRIPT, '--',
    '--mode', 'verify-resaved', '--kind', kind, '--blend', resavedBlend,
    '--edit-report', editOut, '--output', verifyOut, '--expected-dim-mm', String(expectedDimMm),
  ], { encoding: 'utf8', timeout: 180000, maxBuffer: 16 * 1024 * 1024 })
  writeFileSync(join(outDir, 'reopen', `${group}-verify-resaved.log`), (verifyRun.stdout ?? '') + (verifyRun.stderr ?? ''))
  record(`${group}: second independent Blender process reopens resaved file with 1.1x light`, verifyRun.status === 0)
  record(`${group}: original B ZIP and extracted .blend remain byte-identical`,
    fileSha256(zipBPath) === zipShaBefore && fileSha256(extractedBlend) === extractedBlendShaBefore)
  return { editReport: readJson(editOut), verifyReport: readJson(verifyOut) }
}

function restartRefetchA({ group, storeRoot, workspaceRoot, projectId, exportIdA, expectedBytesA, expectedSha256A }) {
  const refetchPath = join(outDir, 'downloads', `${group}-A-restarted-refetch.zip`)
  const script = `
import { Context } from '@deepseek-ai/cordis'
import LocalSubprocess from '@deepseek-ai/dsh-subprocess-local'
import { createHash } from 'node:crypto'
import { writeFileSync } from 'node:fs'
const [providerLocal, hostPlugin, toolPlugin] = await Promise.all([
  import('@deepblend/dsh-blender-provider-local'),
  import('@deepblend/dsh-blender-host'),
  import('@deepblend/dsh-blender-tool'),
])
const { LocalJobRegistry } = await import(${JSON.stringify(join(REPO_ROOT, '.tools/dsh/node_modules/@deepseek-ai/dsh-jobs-local/lib/index.js'))})
const [storeRoot, workspaceRoot, projectId, exportId, dest, blenderPath] = process.argv.slice(1)
const ctx = new Context()
const tools = new Map()
ctx.plugin({ name: 'restarted-harness', apply(c) {
  c.provide('tools', { register(def) { tools.set(def.name, def); return () => tools.delete(def.name) }, get: n => tools.get(n), schemas: () => [] })
} })
ctx.plugin(LocalSubprocess)
ctx.plugin(LocalJobRegistry)
ctx.plugin(providerLocal.default, { blenderPath, bootstrapPath: ${JSON.stringify(join(REPO_ROOT, 'packages/deepblend/provider-local/python/bootstrap.py'))}, workspaceRoot })
ctx.plugin(hostPlugin.default, { projectsRoot: storeRoot + '/projects', workspaceRoot })
ctx.plugin(toolPlugin)
const deadline = Date.now() + 10000
while ((!tools.has('blender_job_status') || !ctx.get('blenderStudio')) && Date.now() < deadline) await new Promise(r => setTimeout(r, 50))
const status = await tools.get('blender_job_status').execute({ projectId, exportId }, { callId: 'restart-status', def: tools.get('blender_job_status'), deferContext() {}, concludeTurn() {} })
const studio = ctx.get('blenderStudio')
const opened = await studio.openEditableSnapshot({ projectId, exportId, expectedStoreIdentity: studio.editableSnapshots.storeIdentity })
const chunks = []
for await (const chunk of opened.stream) chunks.push(Buffer.from(chunk))
const buf = Buffer.concat(chunks)
writeFileSync(dest, buf)
console.log(JSON.stringify({ statusOk: status.ok, state: status.data?.state, bytes: buf.byteLength, sha256: createHash('sha256').update(buf).digest('hex'), receiptSha256: status.data?.archive?.sha256 }))
await ctx.fiber.dispose()
`
  const run = spawnSync(process.execPath, ['--input-type=module', '-e', script, storeRoot, workspaceRoot, projectId, exportIdA, refetchPath, BLENDER_PATH], {
    cwd: REPO_ROOT, encoding: 'utf8', timeout: 60000,
    env: { ...process.env, DEEPBLEND_DSH_ROOT: join(REPO_ROOT, '.tools/dsh') },
  })
  if (run.status !== 0) throw new Error(`${group}: restarted refetch failed: ${run.stderr || run.stdout}`)
  const parsed = JSON.parse(run.stdout.trim().split('\n').at(-1))
  record(`${group}: restarted fresh Host process re-fetches A with identical SHA-256`,
    parsed.statusOk && parsed.state === 'ready' && parsed.bytes === expectedBytesA && parsed.sha256 === expectedSha256A && parsed.receiptSha256 === expectedSha256A,
    parsed)
  return parsed
}

async function renderControlledComparisons({ group, kind, sourceFramePath, sharedHeadline, revisedHeadline }) {
  const { composePosterImage } = await import('../../../packages/deepblend/host/lib/poster-composer.js')
  const sourceBuffer = readFileSync(sourceFramePath)
  const items = {}
  const variants = [
    ['cover-noeb-v1', { sizePreset: 'poster-3x4', template: 'product-hero', headline: sharedHeadline, layout: { imageFit: 'cover' } }],
    ['cover-noeb-w', { sizePreset: 'poster-16x9', template: 'product-hero', headline: sharedHeadline, layout: { imageFit: 'cover' } }],
    ['cover-noeb-v2', { sizePreset: 'poster-3x4', template: 'product-hero', headline: revisedHeadline, layout: { imageFit: 'cover' } }],
    ['cover-eb-v1', { sizePreset: 'poster-3x4', template: 'product-hero', eyebrow: 'DEEPBLEND STUDIO', headline: sharedHeadline, theme: { mode: 'auto', accentColor: '#EAB308' }, layout: { imageFit: 'cover' } }],
    ['cover-eb-w', { sizePreset: 'poster-16x9', template: 'product-hero', eyebrow: 'DEEPBLEND STUDIO', headline: sharedHeadline, theme: { mode: 'auto', accentColor: '#EAB308' }, layout: { imageFit: 'cover' } }],
    ['cover-eb-v2', { sizePreset: 'poster-3x4', template: 'product-hero', eyebrow: 'DEEPBLEND STUDIO', headline: revisedHeadline, theme: { mode: 'auto', accentColor: '#EAB308' }, layout: { imageFit: 'cover' } }],
    ['contain-noeb-v1', { sizePreset: 'poster-3x4', template: 'product-hero', headline: sharedHeadline, layout: { imageFit: 'contain' } }],
    ['contain-noeb-v2', { sizePreset: 'poster-3x4', template: 'product-hero', headline: revisedHeadline, layout: { imageFit: 'contain' } }],
  ]
  for (const [label, req] of variants) {
    const res = await composePosterImage({ sourceBuffer, request: req })
    const pngPath = join(outDir, 'comparisons', `${group}-${label}.png`)
    const svgPath = join(outDir, 'comparisons', `${group}-${label}.svg`)
    writeFileSync(pngPath, res.pngBuffer)
    writeFileSync(svgPath, res.svgText, 'utf8')
    items[label] = {
      pngPath,
      svgPath,
      sha256: res.sha256,
      bytes: res.bytes,
      width: res.width,
      height: res.height,
      warnings: res.warnings,
      resolvedTheme: res.resolvedTheme,
      layout: res.normalized.layout,
      eyebrow: res.normalized.content.eyebrow,
      headline: res.normalized.content.headline,
      diagnostics: res.diagnostics,
    }
    if (req.sizePreset === 'poster-3x4' && req.layout.imageFit === 'cover') {
      assert.ok(res.warnings.some(w => w.code === 'POSTER_IMAGE_CROP_HIGH'), `${group}/${label} must warn high crop`)
    }
    if (req.layout.imageFit === 'contain') {
      assert.equal(res.warnings.some(w => w.code === 'POSTER_IMAGE_CROP_HIGH'), false, `${group}/${label} must not warn crop`)
    }
  }
  // Verify explicit scrimOpacity: 0 preserves setting and emits low-contrast warning on speaker!
  if (kind === 'speaker') {
    const zero = await composePosterImage({
      sourceBuffer,
      request: {
        sizePreset: 'poster-3x4', template: 'product-hero',
        eyebrow: 'DEEPBLEND STUDIO', headline: sharedHeadline,
        theme: { mode: 'dark', scrimOpacity: 0, accentColor: '#EAB308' },
        layout: { imageFit: 'cover' },
      },
    })
    record(`${group}: explicit scrimOpacity=0 preserved and warns POSTER_TEXT_CONTRAST_LOW + POSTER_IMAGE_CROP_HIGH`,
      zero.resolvedTheme.scrimOpacity === 0
      && zero.diagnostics.adaptiveTopBoosted === false
      && zero.warnings.some(w => w.code === 'POSTER_TEXT_CONTRAST_LOW')
      && zero.warnings.some(w => w.code === 'POSTER_IMAGE_CROP_HIGH'),
      zero.warnings.map(w => w.code))
  }
  comparisonReports[group] = items
}

async function runDshGroup(spec) {
  const { group, kind, recipeId, recipeVersion, initialParamKey, initialValue, updatedValue, sharedHeadline, revisedHeadline } = spec
  console.log(`\n══════ Running DSH group: ${group} ══════`)
  const startedAt = Date.now()
  const storeRoot = join(outDir, 'stores', group)
  const attachDir = join(outDir, 'traces', `${group}-attachments`)
  mkdirSync(storeRoot, { recursive: true })
  const ctx = await composeRealHostAndTools(storeRoot, attachDir)
  const toolLog = []
  async function callTool(name, toolArgs) {
    const t0 = Date.now()
    const res = await ctx.get('tools').execute({ name, arguments: toolArgs, callId: `${group}-${toolLog.length + 1}-${name}` })
    toolLog.push({ seq: toolLog.length + 1, name, durationMs: Date.now() - t0, isError: res.isError, ok: res.value?.ok ?? null, text: res.value?.text ?? res.error?.message ?? '' })
    return res
  }
  try {
    const listRes = await callTool('blender_recipe_list', {})
    const recipe = listRes.value.data.recipes.find(r => r.id === recipeId && r.version === recipeVersion)
    record(`${group}: found ${recipeId}@${recipeVersion}`, Boolean(recipe))

    const createRes = await callTool('blender_project_create', {
      title: group, goal: `v0.42 poster-quality retest for ${group}`,
      recipe: { id: recipe.id, version: recipe.version, digest: recipe.digest, parameters: { [initialParamKey]: initialValue } },
      saveCheckpoint: true, renderPreview: true, previewCameraId: 'hero',
    })
    record(`${group}: created r0001 with ${initialParamKey}=${initialValue}`, createRes.value?.ok === true)
    const projectId = createRes.value.data.projectId
    const projectDir = join(storeRoot, 'projects', projectId)
    const r1BlendSha = fileSha256(join(projectDir, 'revisions/r0001/scene.blend'))

    const saveParam = await callTool('blender_recipe_parameters', {
      action: 'save', projectId, baseRevision: 'r0001',
      parameters: { [initialParamKey]: updatedValue },
      idempotencyKey: `${group}-resize-r0002`,
      saveCheckpoint: true, renderPreview: true, previewCameraId: 'hero',
    })
    record(`${group}: saved r0002 (${initialValue} -> ${updatedValue})`, saveParam.value?.ok === true && saveParam.value.data.revision === 'r0002')
    record(`${group}: r0001 immutable after r0002`, fileSha256(join(projectDir, 'revisions/r0001/scene.blend')) === r1BlendSha)

    const studio = ctx.get('blenderStudio')
    let targetRev = 'r0002'
    let renderCamera = 'hero'

    if (kind === 'lamp') {
      const r2Spec = studio.store.readRevisionSpec(projectId, 'r0002')
      const lampIds = r2Spec.entities.filter(e => e.id !== 'studio-floor' && e.visible !== false).map(e => e.id)
      const widePatch = await studio.applyScenePatch({
        projectId, baseRevision: 'r0002',
        operations: [
          { op: 'project.aspectRatio.set', aspectRatio: '16:9' },
          { op: 'render.profile.set', profileName: 'preview', profile: { resolution: [640, 360], samples: 16 } },
          { op: 'render.profile.set', profileName: 'final', profile: { resolution: [1280, 720], samples: 32 } },
        ],
        saveCheckpoint: true, renderPreview: false,
      })
      const revWide = typeof widePatch.revision === 'string' ? widePatch.revision : widePatch.revision.revision
      const fitRes = await callTool('blender_camera_fit', {
        projectId, baseRevision: revWide, entityIds: lampIds,
        cameraId: 'hero', fittedCameraId: 'poster-fit-all',
        frame: 1, margin: 0.14, renderPreview: true,
      })
      record(`${group}: blender_camera_fit creates 16:9 poster-fit-all containing all 23/23 lamp meshes`,
        fitRes.value?.ok === true
        && fitRes.value.data.cameraFitReceipt?.members?.length === 23
        && fitRes.value.data.cameraFitReceipt.members.every(m => m.projection.containedInFrame && m.projection.containedInClip),
        { rev: fitRes.value?.data?.revision })
      targetRev = fitRes.value.data.revision
      renderCamera = 'poster-fit-all'
      const fitMan = readJson(join(projectDir, `revisions/${targetRev}/revision-manifest.json`))
      copyFileSync(join(projectDir, fitMan.previews.at(-1).path), join(outDir, 'screenshots', `${group}-fit-preview-16x9.png`))
    }

    const renderRes = await callTool('blender_final_render', {
      projectId, revision: targetRev, cameraId: renderCamera,
      frameStart: 1, frameEnd: 1, deliveryKind: 'still', stillPreset: 'still-2560x1440',
    })
    record(`${group}: started verified still-2560x1440 on ${targetRev} (${renderCamera})`, renderRes.value?.ok === true)
    const renderJobId = renderRes.value.data.jobId
    let renderJob = null
    await waitFor(`${group} still render`, async () => {
      const st = await callTool('blender_job_status', { projectId, jobId: renderJobId })
      renderJob = st.value?.data?.renderJob
      return ['completed', 'failed', 'cancelled'].includes(renderJob?.status)
    }, 600_000, 1500)
    record(`${group}: verified 2560x1440 still frame completes`,
      renderJob?.status === 'completed' && renderJob.delivery?.verified === true
      && renderJob.delivery?.image?.width === 2560 && renderJob.delivery?.image?.height === 1440)
    const framePath = join(projectDir, 'renders', renderJobId, 'frames', 'frame_0001.png')
    const frameSha = fileSha256(framePath)
    copyFileSync(framePath, join(outDir, 'screenshots', `${group}-source-2560x1440.png`))

    // Compose main V1 (3:4 contain — 0% crop loss) & W (16:9 cover — 0% crop loss).
    const v1Res = await callTool('blender_poster_compose', {
      projectId, revision: targetRev, renderJobId, frame: 1, posterId: `${group}-v1`,
      template: 'product-hero', sizePreset: 'poster-3x4', headline: sharedHeadline,
      layout: { imageFit: 'contain' },
    })
    record(`${group}: V1 (3:4 contain) composed with zero crop warning`,
      v1Res.value?.ok === true && !(v1Res.value.data.warnings || []).some(w => w.code === 'POSTER_IMAGE_CROP_HIGH'))
    const v1 = { posterId: v1Res.value.data.poster.posterId, headline: sharedHeadline, specDigest: v1Res.value.data.poster.specDigest, sha256: v1Res.value.data.poster.sha256 }

    const wRes = await callTool('blender_poster_compose', {
      projectId, revision: targetRev, renderJobId, frame: 1, posterId: `${group}-w`,
      template: 'product-hero', sizePreset: 'poster-16x9', headline: sharedHeadline,
      layout: { imageFit: 'cover' },
    })
    record(`${group}: W (16:9 cover) composed cleanly`, wRes.value?.ok === true && (wRes.value.data.warnings || []).length === 0)
    const w = { posterId: wRes.value.data.poster.posterId, headline: sharedHeadline, specDigest: wRes.value.data.poster.specDigest, sha256: wRes.value.data.poster.sha256 }

    async function exportAndVerify(label, posterSelection, expectedPosters, extractTo) {
      const exRes = await callTool('blender_export', { projectId, revision: targetRev, editable: { posterSelection } })
      const exportId = exRes.value.data.exportId
      let receipt = exRes.value.data
      await waitFor(`${group} export ${label}`, async () => {
        const st = await callTool('blender_job_status', { projectId, exportId })
        receipt = st.value?.data
        return ['ready', 'failed', 'cancelled'].includes(receipt?.state)
      }, 120_000, 300)
      record(`${group}: export ${label} ready`, receipt?.state === 'ready')
      const opened = await studio.openEditableSnapshot({ projectId, exportId, expectedStoreIdentity: studio.editableSnapshots.storeIdentity })
      const zipPath = join(outDir, 'downloads', `${group}-${label}.zip`)
      const downloaded = await streamToFile(opened.stream, zipPath)
      const verified = verifyZipWithPython({
        zipPath, expectedBytes: receipt.archive.bytes, expectedSha256: receipt.archive.sha256,
        projectDir, revision: targetRev, expectedPosterCount: 2, expectedPosters,
        expectedRenderJobId: renderJobId, expectedFrame: 1, expectedCameraId: renderCamera,
        expectedFrameSha256: frameSha, extractTo,
      })
      record(`${group}: ZIP ${label} passed CRC/manifest/schema/PNG/source verification`, true, { exportId, sha256: downloaded.sha256.slice(0, 12) })
      return { exportId, zipPath, downloaded, verified }
    }

    const pkgA = await exportAndVerify('A', [
      { posterId: v1.posterId, specDigest: v1.specDigest, sha256: v1.sha256 },
      { posterId: w.posterId, specDigest: w.specDigest, sha256: w.sha256 },
    ], [v1, w])
    copyPosterPngsFromZip(pkgA.zipPath, `${group}-A`, pkgA.verified.posters)

    const v2Res = await callTool('blender_poster_compose', {
      projectId, revision: targetRev, renderJobId, frame: 1, posterId: `${group}-v2`,
      template: 'product-hero', sizePreset: 'poster-3x4', headline: revisedHeadline,
      layout: { imageFit: 'contain' },
    })
    record(`${group}: V2 (3:4 contain) saved-as keeping V1 and W`, v2Res.value?.ok === true)
    const v2 = { posterId: v2Res.value.data.poster.posterId, headline: revisedHeadline, specDigest: v2Res.value.data.poster.specDigest, sha256: v2Res.value.data.poster.sha256 }

    const pkgB = await exportAndVerify('B', [
      { posterId: w.posterId, specDigest: w.specDigest, sha256: w.sha256 },
      { posterId: v2.posterId, specDigest: v2.specDigest, sha256: v2.sha256 },
    ], [v2, w], join(outDir, 'relocated', group))
    copyPosterPngsFromZip(pkgB.zipPath, `${group}-B`, pkgB.verified.posters)

    const cross = verifyCrossRoundBvsA({ group, pkgA: pkgA.verified, pkgB: pkgB.verified, v1, w, v2, zipAPath: pkgA.zipPath, zipBPath: pkgB.zipPath })
    record(`${group}: B vs A verified (W byte-identical, zero V1 leak)`, cross.wIdentical && cross.v1LeakCount === 0)

    // Controlled comparison renders (not packed into the 8 main ZIPs)
    await renderControlledComparisons({ group, kind, sourceFramePath: framePath, sharedHeadline, revisedHeadline })

    // Verify tool-plane warning surfacing for cover 3:4
    const warnCheck = await callTool('blender_poster_compose', {
      projectId, revision: targetRev, renderJobId, frame: 1, posterId: `${group}-ctrl-cover`,
      template: 'product-hero', sizePreset: 'poster-3x4', headline: sharedHeadline,
      layout: { imageFit: 'cover' },
    })
    record(`${group}: tool-plane blender_poster_compose surfaces POSTER_IMAGE_CROP_HIGH warning`,
      warnCheck.value?.ok === true && /POSTER_IMAGE_CROP_HIGH/.test(warnCheck.value.text))

    await ctx.fiber.dispose()

    const restartedA = restartRefetchA({ group, storeRoot, workspaceRoot: storeRoot, projectId, exportIdA: pkgA.exportId, expectedBytesA: pkgA.downloaded.bytes, expectedSha256A: pkgA.downloaded.sha256 })
    const reopen = verifyRelocatedBReopen({ group, kind, revision: targetRev, zipBPath: pkgB.zipPath, extractDir: join(outDir, 'relocated', group), beforeBlendPath: join(projectDir, 'revisions/r0001/scene.blend'), expectedDimMm: updatedValue })

    metrics[group] = { entry: 'DSH tools', totalMs: Date.now() - startedAt, targetRev, renderCamera }
    groupReports[group] = {
      entry: 'dsh', projectId, revision: targetRev, renderJobId, renderCamera, framePath, frameSha256: frameSha,
      v1, w, v2,
      packageA: { exportId: pkgA.exportId, bytes: pkgA.downloaded.bytes, sha256: pkgA.downloaded.sha256, entries: pkgA.verified.entryCount, restartedRefetch: restartedA },
      packageB: { exportId: pkgB.exportId, bytes: pkgB.downloaded.bytes, sha256: pkgB.downloaded.sha256, entries: pkgB.verified.entryCount },
      crossRound: cross, reopenOk: reopen.editReport.ok && reopen.verifyReport.ok,
    }
    saveJson(`traces/${group}-tools.json`, toolLog)
  } finally {
    saveJson(`traces/${group}-tools.json`, toolLog)
    await ctx.fiber?.dispose?.().catch(() => {})
  }
}

async function waitForNewZip(dir, priorNames, timeoutMs = 60000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const entries = readdirSync(dir)
    const found = entries.find(name => name.endsWith('.zip') && !priorNames.has(name) && !entries.includes(name + '.crdownload'))
    if (found) return join(dir, found)
    await sleep(150)
  }
  throw new Error(`Timed out waiting for ZIP download in ${dir}`)
}

async function setSelectValue(page, selector, value) {
  await page.waitFor(`document.querySelector(${JSON.stringify(selector)}) !== null`, 30000)
  const ok = await page.evaluate(`(() => {
    const e = document.querySelector(${JSON.stringify(selector)})
    if (!e) return false
    if (![...e.options].some(o => o.value === ${JSON.stringify(value)})) return { ok: false, options: [...e.options].map(o => o.value) }
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(e, ${JSON.stringify(value)})
    e.dispatchEvent(new Event('input', { bubbles: true }))
    e.dispatchEvent(new Event('change', { bubbles: true }))
    return { ok: true }
  })()`)
  if (!ok?.ok) throw new Error(`Could not set ${selector}=${value}: ${JSON.stringify(ok)}`)
}

async function setCheckbox(page, selector, desired) {
  await page.waitFor(`document.querySelector(${JSON.stringify(selector)}) !== null`, 30000)
  const current = await page.evaluate(`Boolean(document.querySelector(${JSON.stringify(selector)}).checked)`)
  if (current !== desired) {
    await clickWorkbenchControl(page, selector)
    await page.waitFor(`Boolean(document.querySelector(${JSON.stringify(selector)})?.checked) === ${JSON.stringify(desired)}`, 10000)
  }
}

async function switchConsoleToEnglish(page) {
  const curLang = await page.evaluate(`document.documentElement.lang || ''`)
  if (curLang.toLowerCase().startsWith('en')) return
  const hasDirectSettings = await page.evaluate(`Boolean(document.querySelector('button[aria-label="设置"], button[aria-label="Settings"]'))`)
  if (!hasDirectSettings) {
    await page.waitFor(`document.querySelector('button[aria-label="账号菜单"], button[aria-label="Account menu"]') !== null`, 30000)
    await page.click('button[aria-label="账号菜单"], button[aria-label="Account menu"]')
    await page.waitFor(`[...document.querySelectorAll('[role="menuitem"]')].some(b => /^(设置|Settings)/.test(b.textContent.trim()))`, 15000)
    await page.evaluate(`[...document.querySelectorAll('[role="menuitem"]')].find(b => /^(设置|Settings)/.test(b.textContent.trim())).click()`)
  } else {
    await page.click('button[aria-label="设置"], button[aria-label="Settings"]')
  }
  await page.waitFor(`[...document.querySelectorAll('[role="dialog"] button')].some(b => /^(简体中文|中文)$/.test(b.textContent.trim())) || document.querySelector('[role="dialog"] select') !== null`, 15000)
  const usedSelect = await page.evaluate(`(() => {
    for (const s of document.querySelectorAll('[role="dialog"] select')) {
      const enOpt = [...s.options].find(o => o.value === 'en' || /English/i.test(o.textContent))
      if (enOpt) {
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, enOpt.value)
        s.dispatchEvent(new Event('change', { bubbles: true }))
        return true
      }
    }
    return false
  })()`)
  if (!usedSelect) {
    await page.evaluate(`[...document.querySelectorAll('[role="dialog"] button')].find(b => /^(简体中文|中文)$/.test(b.textContent.trim()))?.click()`)
    await page.waitFor(`[...document.querySelectorAll('[role="option"],[role="menuitem"]')].some(el => /^English$/i.test(el.textContent.trim()))`, 10000)
    await page.evaluate(`[...document.querySelectorAll('[role="option"],[role="menuitem"]')].find(el => /^English$/i.test(el.textContent.trim()))?.click()`)
  }
  await page.waitFor(`(document.documentElement.lang || '').toLowerCase().startsWith('en')`, 15000)
  await page.evaluate(`[...document.querySelectorAll('[role="dialog"] button')].find(b => /^(Close|关闭)$/.test(b.textContent.trim()) || /^(Close|关闭)$/.test(b.getAttribute('aria-label') || ''))?.click()`)
  await sleep(300)
}

async function runUiGroup(spec) {
  const { group, kind, surface, locale, recipeId, recipeVersion, initialParamKey, initialValue, updatedValue, sharedHeadline, revisedHeadline } = spec
  console.log(`\n══════ Running Chrome UI group: ${group} (${surface}, ${locale}) ══════`)
  const startedAt = Date.now()
  const storeRoot = join(outDir, 'stores', group)
  const dlDir = join(outDir, 'downloads', group)
  mkdirSync(storeRoot, { recursive: true })
  mkdirSync(dlDir, { recursive: true })

  const rows = JSON.parse(await storePatch(storeRoot))
  rows.find(r => r.id === 'deepblend-blender-runtime').config.blenderPath = BLENDER_PATH
  const hostCfg = rows.find(r => r.id === 'deepblend-blender-host').config
  hostCfg.maxPreviewSamples = 64
  hostCfg.ffmpegPath = FFMPEG_PATH
  hostCfg.ffprobePath = FFPROBE_PATH
  const hostWorkspaceRoot = hostCfg.workspaceRoot ?? REPO_ROOT

  let server, browser, page, smokePage
  const consoleErrors = []
  try {
    server = await startWeb({ workspacePath: REPO_ROOT, patch: JSON.stringify(rows), keepHome: false })
    const base = `http://127.0.0.1:${server.port}`
    browser = await Browser.launch({ args: ['--window-size=1440,1100', `--lang=${locale === 'en' ? 'en-US' : 'zh-CN'}`] })
    page = await browser.newPage('about:blank', {
      onConsole: (type, text) => { if (type === 'error' || type === 'exception') consoleErrors.push(`${type}: ${text}`) },
    })
    await page.send('Network.enable')
    await page.send('Network.setExtraHTTPHeaders', { headers: { 'Accept-Language': locale === 'en' ? 'en-US,en;q=0.9' : 'zh-CN,zh;q=0.9' } })
    await page.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dlDir, eventsEnabled: true })
    await page.addInitScript(`
      window.__accRequests = window.__accRequests || [];
      const origFetch = window.fetch;
      window.fetch = async (input, init) => {
        const url = String(input);
        const method = (init && init.method) || 'GET';
        let body = null;
        if (init && typeof init.body === 'string') { try { body = JSON.parse(init.body) } catch {} }
        const rec = { url, method, body, at: Date.now() };
        if (url.includes('/deepblend/')) window.__accRequests.push(rec);
        const res = await origFetch(input, init);
        rec.status = res.status;
        if (method === 'POST' && url.includes('/deepblend/')) { try { rec.response = await res.clone().json() } catch {} }
        return res;
      };
    `)

    if (surface === 'standalone') {
      await authenticateWebPage(page, server)
      await page.goto(`${base}/deepblend/workbench`)
    } else {
      await page.goto(server.url)
      await dismissFirstRunDialogs(page)
      if (locale === 'en') await switchConsoleToEnglish(page)
      await page.waitFor(`document.querySelector('button[aria-label="Blender"]') !== null`, 30000)
      await page.click('button[aria-label="Blender"]')
      await page.waitFor(`document.querySelector('[data-deepblend-panel="deepblend"]') !== null`, 20000)
    }

    const recipeSel = `[data-action="select-recipe:${recipeId}@${recipeVersion}"]`
    await page.waitFor(`document.querySelector(${JSON.stringify(recipeSel)}) !== null`, 45000)
    await clickWorkbenchControl(page, recipeSel)
    await page.fill('[data-field="project-title"]', group)
    await page.fill(`[data-field="recipe-${initialParamKey}"]`, String(initialValue))
    await clickWorkbenchControl(page, '[data-action="create-project"]')
    await page.waitFor(`document.querySelector('[data-compare="current"] img')?.complete && document.querySelector('[data-compare="current"] img')?.naturalWidth > 0`, 180_000)
    const projectId = group
    const projectDir = join(storeRoot, 'projects', projectId)
    record(`${group}: UI created r0001 (${initialParamKey}=${initialValue})`, readJson(join(projectDir, 'project.json')).currentRevision === 'r0001')

    await clickWorkbenchControl(page, '[data-view-tab="scene"]')
    await page.waitFor(`document.querySelector(${JSON.stringify(`[data-field="assembly-${initialParamKey}"]`)}) !== null`, 45000)
    await page.fill(`[data-field="assembly-${initialParamKey}"]`, String(updatedValue))
    await clickWorkbenchControl(page, '[data-action="assembly-save"]')
    await page.waitFor(`document.querySelector('[data-field="compare-right"]')?.value === 'r0002'`, 180_000)
    record(`${group}: UI saved r0002 (${initialValue} -> ${updatedValue})`, readJson(join(projectDir, 'project.json')).currentRevision === 'r0002')

    let targetRev = 'r0002'
    let renderCamera = 'hero'

    if (kind === 'lamp') {
      // Switch project copy to 16:9 via real UI button, then fit complete lamp via real camera-fit UI!
      await clickWorkbenchControl(page, '[data-view-tab="jobs"]')
      await page.waitFor(`document.querySelector('[data-action="save-wide-frame"]') !== null`, 30000)
      await clickWorkbenchControl(page, '[data-action="save-wide-frame"]')
      await page.waitFor(`document.querySelector('[data-wide-frame="ready"]') !== null`, 180_000)
      record(`${group}: UI switched project copy to 16:9 wide frame (r0003)`, readJson(join(projectDir, 'project.json')).currentRevision === 'r0003')

      await clickWorkbenchControl(page, '[data-view-tab="scene"]')
      await page.waitFor(`document.querySelector('[data-camera-fit-editor]') !== null`, 30000)
      await page.fill('[data-field="fit-frame"]', '1')
      // Expand camera-fit-parts disclosure to set marginPercent=14
      await page.evaluate(`(() => {
        const d = [...document.querySelectorAll('[data-camera-fit-editor] details')].find(el => el.querySelector('[data-field="fit-marginPercent"]'))
        if (d) d.open = true
      })()`)
      await page.waitFor(`document.querySelector('[data-field="fit-marginPercent"]') !== null`, 10000)
      await page.fill('[data-field="fit-marginPercent"]', '14')
      await clickWorkbenchControl(page, '[data-action="fit-save"]')
      await page.waitFor(`document.querySelector('[data-camera-fit-base="r0004"]') !== null || document.querySelector('[data-result-kind="camera-fit"]') !== null`, 240_000)
      await waitFor('lamp-ui r0004 committed', () => readJson(join(projectDir, 'project.json')).currentRevision === 'r0004', 60_000, 500)
      const r4Manifest = readJson(join(projectDir, 'revisions/r0004/revision-manifest.json'))
      renderCamera = r4Manifest.cameraFitReceipt.fittedCameraId
      targetRev = 'r0004'
      record(`${group}: UI camera-fit created 16:9 ${renderCamera} (23/23 lamp meshes inFrame)`,
        r4Manifest.cameraFitReceipt.members.length === 23 && r4Manifest.cameraFitReceipt.members.every(m => m.projection.containedInFrame))
      copyFileSync(join(projectDir, r4Manifest.previews.at(-1).path), join(outDir, 'screenshots', `${group}-fit-preview-16x9.png`))
    }

    await clickWorkbenchControl(page, '[data-view-tab="jobs"]')
    await page.waitFor(`document.querySelector('[data-field="render-delivery-kind"]') !== null`, 45000)
    await clickWorkbenchControl(page, '[data-action="reload"]')
    await page.waitFor(`[...document.querySelectorAll('[data-field="render-camera"] option')].some(o => o.value === ${JSON.stringify(renderCamera)})`, 30000)
    await setSelectValue(page, '[data-field="render-camera"]', renderCamera)
    await page.fill('[data-field="frame-start"]', '1')
    await page.fill('[data-field="frame-end"]', '1')
    await setSelectValue(page, '[data-field="render-delivery-kind"]', 'still')
    await setSelectValue(page, '[data-field="render-profile"]', 'final')
    await setSelectValue(page, '[data-field="render-still-preset"]', 'still-2560x1440')
    const renderCountBefore = await page.evaluate(`window.__accRequests.filter(r => r.method === 'POST' && r.url.endsWith('/render')).length`)
    await clickWorkbenchControl(page, '[data-action="start-render"]')
    await page.waitFor(`window.__accRequests.filter(r => r.method === 'POST' && r.url.endsWith('/render') && r.response !== undefined).length > ${renderCountBefore}`, 120000)
    const renderPost = await page.evaluate(`window.__accRequests.filter(r => r.method === 'POST' && r.url.endsWith('/render')).at(-1)`)
    const renderJobId = renderPost.response?.job?.jobId
    let renderJob = null
    await waitFor(`${group} UI still render`, () => {
      renderJob = readJson(join(projectDir, 'renders', renderJobId, 'job.json'))
      return ['completed', 'failed', 'cancelled'].includes(renderJob.status)
    }, 600_000, 1000)
    record(`${group}: UI verified 2560x1440 still completed (${targetRev}/${renderCamera})`,
      renderJob.status === 'completed' && renderJob.delivery?.verified === true
      && renderJob.delivery?.image?.width === 2560 && renderJob.delivery?.image?.height === 1440)
    const framePath = join(projectDir, 'renders', renderJobId, 'frames', 'frame_0001.png')
    const frameSha = fileSha256(framePath)
    copyFileSync(framePath, join(outDir, 'screenshots', `${group}-source-2560x1440.png`))

    await clickWorkbenchControl(page, '[data-action="reload"]')
    const stillSourceKey = `still:${renderJobId}:1`
    await page.waitFor(`[...document.querySelectorAll('[data-field="poster-source"] option')].some(o => o.value === ${JSON.stringify(stillSourceKey)})`, 45000)

    // Verify unified UI defaults!
    const defaults = await page.evaluate(`({
      eyebrow: document.querySelector('[data-field="poster-eyebrow"]')?.value,
      accent: document.querySelector('[data-field="poster-accent-color"]')?.value,
      scrim: document.querySelector('[data-field="poster-scrim-opacity"]')?.value,
      imageFit: document.querySelector('[data-field="poster-image-fit"]')?.value,
      safeMargin: document.querySelector('[data-field="poster-safe-margin"]')?.value,
      showSafeGuides: document.querySelector('[data-field="poster-show-safe-guides"]')?.checked,
    })`)
    record(`${group}: Poster Studio unified defaults (empty eyebrow/accent/scrim, cover, 0.065, guides off)`,
      defaults.eyebrow === '' && defaults.accent === '' && defaults.scrim === ''
      && defaults.imageFit === 'cover' && defaults.safeMargin === '0.065' && defaults.showSafeGuides === false,
      defaults)

    await setSelectValue(page, '[data-field="poster-revision"]', targetRev)
    await setSelectValue(page, '[data-field="poster-source"]', stillSourceKey)
    await setSelectValue(page, '[data-field="poster-template"]', 'product-hero')
    await setSelectValue(page, '[data-field="poster-size-preset"]', 'poster-3x4')
    await page.fill('[data-field="poster-headline"]', sharedHeadline)
    await setCheckbox(page, '[data-field="poster-batch-ratio"][data-ratio="poster-3x4"]', true)
    await setCheckbox(page, '[data-field="poster-batch-ratio"][data-ratio="poster-16x9"]', true)
    await setCheckbox(page, '[data-field="poster-batch-ratio"][data-ratio="poster-9x16"]', false)
    await setCheckbox(page, '[data-field="poster-batch-ratio"][data-ratio="poster-1x1"]', false)

    // Verify live crop warning shows under cover (16:9 -> 3:4 crops 57.8%!)
    await page.waitFor(`document.querySelector('[data-poster-crop-warning="high"]') !== null`, 10000)
    const cropWarnText = await page.evaluate(`document.querySelector('[data-poster-crop-warning="high"]')?.innerText || ''`)
    record(`${group}: live crop warning displays 57.8% under cover`, cropWarnText.includes('57.8%'), cropWarnText.slice(0, 140))
    await page.screenshot(join(outDir, 'screenshots', `${group}-01-crop-warning-desktop.png`))

    // Check 390px narrow viewport has zero horizontal overflow!
    if (surface === 'standalone') {
      await page.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true })
      await page.evaluate(`document.querySelector('[data-poster-studio]')?.scrollIntoView({block:'start',behavior:'instant'})`)
      await sleep(250)
      const narrow = await page.evaluate(`({ innerWidth: window.innerWidth, scrollWidth: document.documentElement.scrollWidth })`)
      record(`${group}: 390px narrow Poster Studio has zero horizontal overflow`, narrow.scrollWidth <= narrow.innerWidth + 1, narrow)
      await page.screenshot(join(outDir, 'screenshots', `${group}-02-narrow-390px.png`))
      await page.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1100, deviceScaleFactor: 1, mobile: false })
      await sleep(150)
    }

    // One-click switch to `contain` clears warning!
    await clickWorkbenchControl(page, '[data-action="poster-use-contain"]')
    await page.waitFor(`document.querySelector('[data-field="poster-image-fit"]').value === 'contain' && document.querySelector('[data-poster-crop-warning]') === null`, 10000)
    record(`${group}: one-click Switch to contain updates field and clears crop warning`, true)

    await clickWorkbenchControl(page, '[data-action="compose-poster-batch"]')
    await page.waitFor(`document.querySelector('[data-poster-batch-item="poster-3x4"]')?.dataset.status === 'succeeded' && document.querySelector('[data-poster-batch-item="poster-16x9"]')?.dataset.status === 'succeeded'`, 90000)
    await page.waitFor(`window.__accRequests.filter(r => r.method === 'POST' && r.url.endsWith('/posters') && r.response !== undefined).length >= 2`, 30000)
    const posterPostsA = await page.evaluate(`window.__accRequests.filter(r => r.method === 'POST' && r.url.endsWith('/posters')).slice(-2)`)
    const v1Resp = posterPostsA.find(p => p.response?.poster?.sizePreset === 'poster-3x4')?.response?.poster
    const wResp = posterPostsA.find(p => p.response?.poster?.sizePreset === 'poster-16x9')?.response?.poster
    record(`${group}: paired batch composed V1 & W with contain & empty eyebrow`,
      Boolean(v1Resp && wResp) && v1Resp.layout?.imageFit === 'contain' && v1Resp.content?.eyebrow === null
      && wResp.content?.eyebrow === null && v1Resp.source?.cameraId === renderCamera)
    const v1 = { posterId: v1Resp.posterId, headline: sharedHeadline, specDigest: v1Resp.specDigest, sha256: v1Resp.sha256 }
    const w = { posterId: wResp.posterId, headline: sharedHeadline, specDigest: wResp.specDigest, sha256: wResp.sha256 }
    await page.screenshot(join(outDir, 'screenshots', `${group}-03-posters-A.png`))

    // Export A via selected-posters route
    await clickWorkbenchControl(page, '[data-view-tab="revisions"]')
    await page.waitFor(`document.querySelector('[data-field="snapshot-poster-mode"][data-poster-mode="selected"]') !== null`, 30000)
    await clickWorkbenchControl(page, '[data-field="snapshot-poster-mode"][data-poster-mode="selected"]')
    await page.waitFor(`document.querySelector('[data-snapshot-poster-list]') !== null`, 30000)
    record(`${group}: selected-poster mode starts with 0 checked`, await page.evaluate(`document.querySelectorAll('[data-field="snapshot-poster"]:checked').length`) === 0)
    await setCheckbox(page, `[data-field="snapshot-poster"][data-poster-id="${v1.posterId}"]`, true)
    await setCheckbox(page, `[data-field="snapshot-poster"][data-poster-id="${w.posterId}"]`, true)
    await clickWorkbenchControl(page, '[data-action="snapshot-prepare"]')
    await page.waitFor(`document.querySelector('[data-action="snapshot-download"]') !== null || document.querySelector('[data-editable-snapshot="failed"]') !== null`, 120_000)
    const dlDirA = join(dlDir, 'A'), dlDirB = join(dlDir, 'B'), dlDirPrevA = join(dlDir, 'previous-A')
    mkdirSync(dlDirA, { recursive: true }); mkdirSync(dlDirB, { recursive: true }); mkdirSync(dlDirPrevA, { recursive: true })
    await page.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dlDirA, eventsEnabled: true })
    const priorsA = new Set(readdirSync(dlDirA))
    await clickWorkbenchControl(page, '[data-action="snapshot-download"]')
    const zipAPath = await waitForNewZip(dlDirA, priorsA)
    const exportPostA = await page.evaluate(`window.__accRequests.filter(r => r.method === 'POST' && r.url.includes('/editable-snapshots')).at(-1)`)
    const exportIdA = exportPostA.response?.snapshot?.exportId
    const statusA = readJson(join(projectDir, 'export-requests', exportIdA, 'status.json'))
    const verifiedA = verifyZipWithPython({
      zipPath: zipAPath, expectedBytes: statusA.archive.bytes, expectedSha256: statusA.archive.sha256,
      projectDir, revision: targetRev, expectedPosterCount: 2, expectedPosters: [v1, w],
      expectedRenderJobId: renderJobId, expectedFrame: 1, expectedCameraId: renderCamera, expectedFrameSha256: frameSha,
    })
    copyFileSync(zipAPath, join(outDir, 'downloads', `${group}-A.zip`))
    copyPosterPngsFromZip(zipAPath, `${group}-A`, verifiedA.posters)
    record(`${group}: browser ZIP A verified`, true, { exportIdA, sha256: verifiedA.zipSha256.slice(0, 12) })

    // Save-as V2 keeping V1 & W
    await clickWorkbenchControl(page, '[data-view-tab="jobs"]')
    await page.waitFor(`document.querySelector(${JSON.stringify(`[data-action="poster-save-as:${targetRev}:${v1.posterId}"]`)}) !== null`, 30000)
    await clickWorkbenchControl(page, `[data-action="poster-save-as:${targetRev}:${v1.posterId}"]`)
    await page.waitFor(`document.querySelector('[data-field="poster-id"]').value === ''`, 10000)
    const copiedFit = await page.evaluate(`document.querySelector('[data-field="poster-image-fit"]').value`)
    record(`${group}: save-as preserved imageFit=contain and cleared posterId`, copiedFit === 'contain')
    await page.fill('[data-field="poster-headline"]', revisedHeadline)
    const pCountBefore = await page.evaluate(`window.__accRequests.filter(r => r.method === 'POST' && r.url.endsWith('/posters')).length`)
    await clickWorkbenchControl(page, '[data-action="compose-poster"]')
    await page.waitFor(`window.__accRequests.filter(r => r.method === 'POST' && r.url.endsWith('/posters') && r.response !== undefined).length > ${pCountBefore}`, 60000)
    const v2Resp = (await page.evaluate(`window.__accRequests.filter(r => r.method === 'POST' && r.url.endsWith('/posters')).at(-1)`)).response.poster
    const v2 = { posterId: v2Resp.posterId, headline: revisedHeadline, specDigest: v2Resp.specDigest, sha256: v2Resp.sha256 }

    // Export B (V2 + W)
    await clickWorkbenchControl(page, '[data-view-tab="revisions"]')
    await page.waitFor(`document.querySelector('[data-field="snapshot-poster"][data-poster-id="${v2.posterId}"]') !== null`, 30000)
    await setCheckbox(page, `[data-field="snapshot-poster"][data-poster-id="${v1.posterId}"]`, false)
    await setCheckbox(page, `[data-field="snapshot-poster"][data-poster-id="${v2.posterId}"]`, true)
    await setCheckbox(page, `[data-field="snapshot-poster"][data-poster-id="${w.posterId}"]`, true)
    await clickWorkbenchControl(page, '[data-action="snapshot-prepare"]')
    await page.waitFor(`document.querySelector('[data-action="snapshot-download"]') !== null || document.querySelector('[data-editable-snapshot="failed"]') !== null`, 120_000)
    await page.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dlDirB, eventsEnabled: true })
    const priorsB = new Set(readdirSync(dlDirB))
    await clickWorkbenchControl(page, '[data-action="snapshot-download"]')
    const zipBPath = await waitForNewZip(dlDirB, priorsB)
    const exportPostB = await page.evaluate(`window.__accRequests.filter(r => r.method === 'POST' && r.url.includes('/editable-snapshots')).at(-1)`)
    const exportIdB = exportPostB.response?.snapshot?.exportId
    const statusB = readJson(join(projectDir, 'export-requests', exportIdB, 'status.json'))
    const verifiedB = verifyZipWithPython({
      zipPath: zipBPath, expectedBytes: statusB.archive.bytes, expectedSha256: statusB.archive.sha256,
      projectDir, revision: targetRev, expectedPosterCount: 2, expectedPosters: [v2, w],
      expectedRenderJobId: renderJobId, expectedFrame: 1, expectedCameraId: renderCamera, expectedFrameSha256: frameSha,
      extractTo: join(outDir, 'relocated', group),
    })
    copyFileSync(zipBPath, join(outDir, 'downloads', `${group}-B.zip`))
    copyPosterPngsFromZip(zipBPath, `${group}-B`, verifiedB.posters)

    const cross = verifyCrossRoundBvsA({ group, pkgA: verifiedA, pkgB: verifiedB, v1, w, v2, zipAPath, zipBPath })
    record(`${group}: B vs A verified (W byte-identical, zero V1 leak)`, cross.wIdentical && cross.v1LeakCount === 0)

    // Previous-ready A check + zero fallback POSTs + reload recovery
    const prevOk = await page.evaluate(`document.querySelector('[data-snapshot-previous-ready]')?.dataset.snapshotPreviousReady === ${JSON.stringify(exportIdA)}`)
    record(`${group}: previous-ready A visible after B succeeds`, prevOk)
    await page.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dlDirPrevA, eventsEnabled: true })
    const priorsPrev = new Set(readdirSync(dlDirPrevA))
    await clickWorkbenchControl(page, '[data-action="snapshot-previous-download"]')
    record(`${group}: re-downloading A matches exact SHA-256`, fileSha256(await waitForNewZip(dlDirPrevA, priorsPrev)) === verifiedA.zipSha256)
    const badPosts = await page.evaluate(`window.__accRequests.filter(r => r.method === 'POST' && r.url.includes('/editable-snapshots') && !r.url.endsWith('/selected-posters')).length`)
    record(`${group}: zero fallback POSTs to legacy route`, badPosts === 0)
    record(`${group}: browser console recorded zero errors`, consoleErrors.length === 0, consoleErrors)

    await page.reload()
    if (surface === 'console') {
      await dismissFirstRunDialogs(page)
      await page.waitFor(`document.querySelector('button[aria-label="Blender"]') !== null`, 30000)
      await page.click('button[aria-label="Blender"]')
    }
    await page.waitFor(`(() => { const el = document.querySelector('[data-view-tab="revisions"]'); if (!el || el.disabled) return false; const r = el.getBoundingClientRect(); return r.width > 0 && Boolean(el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2))); })()`, 30000)
    await clickWorkbenchControl(page, '[data-view-tab="revisions"]')
    await page.waitFor(`document.querySelector('[data-snapshot-previous-ready]') !== null && document.querySelector('[data-action="snapshot-download"]') !== null`, 45000)
    record(`${group}: reload recovers both B and previous-ready A`, true)

    await renderControlledComparisons({ group, kind, sourceFramePath: framePath, sharedHeadline, revisedHeadline })

    await browser.close(); browser = null
    await server.stop(); server = null

    const restartedA = restartRefetchA({ group, storeRoot, workspaceRoot: hostWorkspaceRoot, projectId, exportIdA, expectedBytesA: verifiedA.zipBytes, expectedSha256A: verifiedA.zipSha256 })
    const reopen = verifyRelocatedBReopen({ group, kind, revision: targetRev, zipBPath: join(outDir, 'downloads', `${group}-B.zip`), extractDir: join(outDir, 'relocated', group), beforeBlendPath: join(projectDir, 'revisions/r0001/scene.blend'), expectedDimMm: updatedValue })

    metrics[group] = { entry: `Chrome ${surface} (${locale})`, totalMs: Date.now() - startedAt, targetRev, renderCamera, consoleErrors: consoleErrors.length }
    groupReports[group] = {
      entry: 'ui', surface, locale, projectId, revision: targetRev, renderJobId, renderCamera, framePath, frameSha256: frameSha,
      v1, w, v2,
      packageA: { exportId: exportIdA, bytes: verifiedA.zipBytes, sha256: verifiedA.zipSha256, entries: verifiedA.entryCount, restartedRefetch: restartedA },
      packageB: { exportId: exportIdB, bytes: verifiedB.zipBytes, sha256: verifiedB.zipSha256, entries: verifiedB.entryCount },
      crossRound: cross, reopenOk: reopen.editReport.ok && reopen.verifyReport.ok,
    }
  } finally {
    await smokePage?.close().catch(() => {})
    await browser?.close().catch(() => {})
    await server?.stop().catch(() => {})
  }
}

const envInfo = captureEnvironment()
console.log(`DeepBlend v0.42 poster-quality re-test output: ${outDir}`)

const GROUP_DEFS = [
  { group: 'lamp-dsh', kind: 'lamp', entry: 'dsh', recipeId: 'deepblend.metal-lamp', recipeVersion: '2.3.0', initialParamKey: 'shade-diameter-mm', initialValue: 230, updatedValue: 220, sharedHeadline: '暖光', revisedHeadline: '夜读' },
  { group: 'lamp-ui', kind: 'lamp', entry: 'ui', surface: 'standalone', locale: 'zh', recipeId: 'deepblend.metal-lamp', recipeVersion: '2.3.0', initialParamKey: 'shade-diameter-mm', initialValue: 230, updatedValue: 220, sharedHeadline: '暖光', revisedHeadline: '夜读' },
  { group: 'speaker-dsh', kind: 'speaker', entry: 'dsh', recipeId: 'deepblend.modular-speaker', recipeVersion: '2.2.0', initialParamKey: 'cabinet-width-mm', initialValue: 264, updatedValue: 300, sharedHeadline: 'Studio Sound', revisedHeadline: 'Room Sound' },
  { group: 'speaker-ui', kind: 'speaker', entry: 'ui', surface: 'console', locale: 'en', recipeId: 'deepblend.modular-speaker', recipeVersion: '2.2.0', initialParamKey: 'cabinet-width-mm', initialValue: 264, updatedValue: 300, sharedHeadline: 'Studio Sound', revisedHeadline: 'Room Sound' },
]

try {
  for (const spec of GROUP_DEFS) {
    if (spec.entry === 'dsh') await runDshGroup(spec)
    else await runUiGroup(spec)
  }
} catch (error) {
  failure = error
  console.error(error.stack || String(error))
} finally {
  const passed = checks.filter(c => c.ok).length
  const summary = {
    passed: !failure && passed === checks.length && Object.keys(groupReports).length === 4,
    outDir,
    environment: envInfo,
    checksPassed: passed,
    checksTotal: checks.length,
    failedChecks: checks.filter(c => !c.ok),
    error: failure ? (failure.stack || String(failure)) : null,
    groups: groupReports,
    comparisons: comparisonReports,
    metrics,
  }
  saveJson('summary.json', summary)
  console.log(`\nPoster-quality re-test: ${passed}/${checks.length} checks passed; groups=${Object.keys(groupReports).length}/4`)
  console.log(`Evidence directory: ${outDir}`)
  if (!summary.passed) process.exitCode = 1
}
