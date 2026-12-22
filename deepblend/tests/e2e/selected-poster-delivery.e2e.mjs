#!/usr/bin/env node
/**
 * DeepBlend v0.42.0 Phase 2 PR 4 — real selected-poster delivery acceptance.
 *
 * Drives both products (metal-lamp 2.3.0, modular-speaker 2.2.0) through both real
 * entry points (DSH tool definitions and real Chrome workbench: Chinese standalone
 * page + English DSH console panel) against real Host and real Blender 5.2.1.
 *
 * Produces 8 independent main ZIP deliveries (4 × A/B), plus non-counted controls
 * (reversed-order retry, full export, no-poster export), restarts Host to re-fetch
 * every A package, relocates all 4 B packages into fresh directories for independent
 * Blender reopen / light edit (1.1x) / save-as / second reopen verification, runs
 * legacy-upgrade & fault checks in an isolated store, and copies all 16 poster PNGs
 * into the evidence directory for visual review.
 *
 * Usage:
 *   DEEPBLEND_E2E_ARTIFACTS=/path/to/fresh/dir node deepblend/tests/e2e/selected-poster-delivery.e2e.mjs
 *
 * Optional flags:
 *   --groups lamp-dsh,lamp-ui,speaker-dsh,speaker-ui   (subset for diagnosis; exits non-zero unless all 4 + legacy pass)
 *   --skip-legacy                                      (diagnostic only; exits non-zero for incomplete release gate)
 */
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { join, resolve } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import LocalSubprocess from '@deepseek-ai/dsh-subprocess-local'
import { decodePng, sha256 } from '@deepblend/dsh-blender-contracts'
import { posterSpecDigest } from '../../../packages/deepblend/host/lib/editable-snapshot-plan.js'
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

const args = process.argv.slice(2)
const groupsArg = args.find(arg => arg.startsWith('--groups='))?.slice('--groups='.length)
const requestedGroups = groupsArg ? groupsArg.split(',').map(s => s.trim()).filter(Boolean) : ['lamp-dsh', 'lamp-ui', 'speaker-dsh', 'speaker-ui']
const skipLegacy = args.includes('--skip-legacy')
const ALL_GROUPS = ['lamp-dsh', 'lamp-ui', 'speaker-dsh', 'speaker-ui']

const runId = new Date().toISOString().replace(/[:.]/g, '-')
const outDir = resolve(process.env.DEEPBLEND_E2E_ARTIFACTS || join(REPO_ROOT, '.deepblend', 'quality', 'v042-selected', runId))
if (existsSync(outDir)) {
  console.error(`Refusing to overwrite existing evidence directory: ${outDir}`)
  process.exit(2)
}

for (const sub of ['stores', 'downloads', 'relocated', 'resaved', 'posters', 'screenshots', 'traces', 'reopen']) {
  mkdirSync(join(outDir, sub), { recursive: true })
}

const checks = []
const groupReports = {}
const controlReports = []
const metrics = {}
let legacyReport = null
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
    catch {
      try { return readJson(join(REPO_ROOT, '.tools/dsh/node_modules/sharp/package.json')).version }
      catch { return 'unknown' }
    }
  })()
  const fonts = execText('python3', ['-c', `
import os, json
dirs = ['/System/Library/Fonts', '/System/Library/Fonts/Supplemental', '/Library/Fonts']
found = []
for d in dirs:
    if os.path.isdir(d):
        for name in sorted(os.listdir(d)):
            if any(k in name.lower() for k in ['pingfang', 'hiragino', 'noto', 'helvetica', 'arial', 'songti', 'heiti', 'sfns', 'sfpro']):
                found.append(os.path.join(d, name))
print(json.dumps(found[:40]))
`])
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
    ffmpeg: execText(FFMPEG_PATH, ['-version']).split('\n')[0],
    recipes: {
      'deepblend.metal-lamp': { version: lampRecipe.version, inputSha256: lampRecipe.input.sha256, defaultShadeMm: lampRecipe.parameters.find(p => p.id === 'shade-diameter-mm')?.default },
      'deepblend.modular-speaker': { version: speakerRecipe.version, inputSha256: speakerRecipe.input.sha256, defaultWidthMm: speakerRecipe.parameters.find(p => p.id === 'cabinet-width-mm')?.default },
    },
    fontsDetected: (() => { try { return JSON.parse(fonts) } catch { return fonts } })(),
    scope: 'Automated real DSH tool definitions + real Chrome CDP + real Host + real Blender 5.2.1. No paid online LLM calls; two-human visual sign-off and independent user trials are tracked separately.',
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
    name: 'selected-poster-acceptance-harness',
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
              return {
                isError: true,
                error: { message: 'invalid output: value is not lossless JSON', info: { code: 'INVALID_OUTPUT' } },
                content: [],
              }
            }
            return { isError: false, value, content: definition.output.render(input.arguments ?? {}, value) }
          } catch (error) {
            return {
              isError: true,
              error: { message: error?.message ?? String(error), info: { code: error?.code ?? 'UNKNOWN' } },
              content: [],
            }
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
          return {
            attachmentId: `sha256:${digest}`,
            mediaType,
            bytes: buf.byteLength,
            width: decoded.width,
            height: decoded.height,
            name: name || 'image.png',
          }
        },
      })
    },
  }
}

async function composeRealHostAndTools(storeRoot, runtimeRoot, attachmentsDir) {
  const ctx = new Context()
  ctx.plugin(makeToolHarness(attachmentsDir))
  ctx.plugin(LocalSubprocess)
  ctx.plugin(LocalJobRegistry)
  ctx.plugin(providerLocal.default, {
    blenderPath: BLENDER_PATH,
    bootstrapPath: join(REPO_ROOT, 'packages', 'deepblend', 'provider-local', 'python', 'bootstrap.py'),
    workspaceRoot: runtimeRoot,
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

function verifyZipWithPython({ zipPath, expectedBytes, expectedSha256, projectDir, revision, mode, expectedPosterCount, expectedPosters, expectedRenderJobId, expectedFrame, expectedCameraId, expectedFrameSha256, extractTo }) {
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
    assert len(names) == len(set(names)), f"Duplicate ZIP entries detected: {names}"
    for name in names:
        assert not name.startswith('/') and '\\\\' not in name and '..' not in Path(name).parts, f"Unsafe entry path: {name}"
    file_manifest = json.loads(z.read('file-manifest.json'))
    manifest_files = file_manifest['files']
    manifest_paths = [row['path'] for row in manifest_files]
    assert len(manifest_paths) == len(set(manifest_paths)), "Duplicate paths in file-manifest.json"
    assert set(names) == set(manifest_paths) | {'file-manifest.json'}, f"ZIP entries mismatch file-manifest: {sorted(set(names) ^ (set(manifest_paths) | {'file-manifest.json'}))}"
    for row in manifest_files:
        data = z.read(row['path'])
        assert len(data) == row['bytes'], f"Entry size mismatch for {row['path']}: {len(data)} != {row['bytes']}"
        actual_sha = hashlib.sha256(data).hexdigest()
        assert actual_sha == row['sha256'], f"Entry sha256 mismatch for {row['path']}: {actual_sha} != {row['sha256']}"

    rev = cfg['revision']
    project_dir = Path(cfg['projectDir'])
    source_blend = (project_dir / 'revisions' / rev / 'scene.blend').read_bytes()
    source_spec = (project_dir / 'revisions' / rev / 'scene-spec.json').read_bytes()
    assert z.read(f'revisions/{rev}/scene.blend') == source_blend, "scene.blend bytes differ from source revision"
    assert z.read(f'revisions/{rev}/scene-spec.json') == source_spec, "scene-spec.json bytes differ from source revision"

    snapshot_manifest = json.loads(z.read('snapshot-manifest.json'))
    readme_text = z.read('README.md').decode('utf-8')
    assert snapshot_manifest['revision'] == rev
    assert snapshot_manifest['projectId'] == project_dir.name
    rev_manifest = json.loads(z.read(f'revisions/{rev}/revision-manifest.json'))
    source_rev_manifest = json.loads((project_dir / 'revisions' / rev / 'revision-manifest.json').read_text(encoding='utf-8'))
    assert rev_manifest['digest'] == source_rev_manifest['digest'], "Canonical revision digest differs"

    poster_prefix = f'revisions/{rev}/posters/'
    poster_entries = sorted(name for name in names if name.startswith(poster_prefix))
    poster_pngs = sorted(name for name in poster_entries if name.endswith('.png'))
    poster_specs = sorted(name for name in poster_entries if name.endswith('.json') and not name.endswith('/poster-manifest.json'))
    has_poster_manifest = (poster_prefix + 'poster-manifest.json') in poster_entries

    assert len(poster_pngs) == cfg['expectedPosterCount'], f"Poster PNG count {len(poster_pngs)} != {cfg['expectedPosterCount']}: {poster_pngs}"
    assert len(poster_specs) == cfg['expectedPosterCount'], f"Poster spec count {len(poster_specs)} != {cfg['expectedPosterCount']}: {poster_specs}"

    poster_details = []
    if cfg['mode'] == 'none':
        assert len(poster_entries) == 0, f"No-poster package leaked poster entries: {poster_entries}"
    else:
        assert has_poster_manifest, "Missing poster-manifest.json"
        pm = json.loads(z.read(poster_prefix + 'poster-manifest.json'))
        assert len(pm['posters']) == cfg['expectedPosterCount'], f"poster-manifest count {len(pm['posters'])} != {cfg['expectedPosterCount']}"
        if cfg['mode'] == 'selected':
            assert len(poster_entries) == cfg['expectedPosterCount'] * 2 + 1, f"Unexpected poster dir entries: {poster_entries}"
            assert snapshot_manifest.get('posterSelectionMode') == 'deepblend.snapshot-poster-selection/v1'
            assert snapshot_manifest.get('includePosters') is not True
            assert len(snapshot_manifest.get('includedPosters', [])) == cfg['expectedPosterCount']
            assert len(rev_manifest.get('posters', [])) == cfg['expectedPosterCount']
            assert snapshot_manifest['guarantees']['originalSourceBytesPreserved'] is False
            assert snapshot_manifest['guarantees']['selectedSourceBytesPreserved'] is True
            derived_sources = [s for s in snapshot_manifest.get('sources', []) if s.get('derived') is True]
            derived_paths = {s['path'] for s in derived_sources}
            assert poster_prefix + 'poster-manifest.json' in derived_paths
            assert f'revisions/{rev}/revision-manifest.json' in derived_paths
            for s in derived_sources:
                assert s.get('originalBytes') and s.get('originalSha256')
            assert str(cfg['expectedPosterCount']) in readme_text

        for png_name in poster_pngs:
            pid = Path(png_name).stem
            spec_name = poster_prefix + pid + '.json'
            assert spec_name in poster_specs, f"Missing spec for {pid}"
            png_bytes = z.read(png_name)
            spec_bytes = z.read(spec_name)
            spec_obj = json.loads(spec_bytes)
            assert spec_obj['posterId'] == pid
            assert spec_obj['revision'] == rev
            png_sha = hashlib.sha256(png_bytes).hexdigest()
            assert spec_obj['output']['sha256'] == png_sha
            assert spec_obj['source']['renderJobId'] == cfg['expectedRenderJobId']
            assert spec_obj['source']['frame'] == cfg['expectedFrame']
            assert spec_obj['source']['cameraId'] == cfg['expectedCameraId']
            assert spec_obj['source']['sha256'] == cfg['expectedFrameSha256']
            assert spec_obj['source']['kind'] == 'render-frame'
            poster_details.append({
                'posterId': pid,
                'headline': spec_obj['content']['headline'],
                'sizePreset': spec_obj['sizePreset'],
                'width': spec_obj['output']['width'],
                'height': spec_obj['output']['height'],
                'pngSha256': png_sha,
                'pngBytes': len(png_bytes),
                'specSha256': hashlib.sha256(spec_bytes).hexdigest(),
                'specPath': spec_name,
                'pngPath': png_name,
                'renderJobId': spec_obj['source']['renderJobId'],
                'frame': spec_obj['source']['frame'],
                'cameraId': spec_obj['source']['cameraId'],
                'sourceFrameSha256': spec_obj['source']['sha256'],
                'pngHex': None,
            })

    if cfg.get('expectedPosters'):
        expected_ids = sorted(p['posterId'] for p in cfg['expectedPosters'])
        actual_ids = sorted(p['posterId'] for p in poster_details)
        assert actual_ids == expected_ids, f"Included poster IDs {actual_ids} != expected {expected_ids}"
        for ep in cfg['expectedPosters']:
            ap = next(p for p in poster_details if p['posterId'] == ep['posterId'])
            assert ap['pngSha256'] == ep['sha256'], f"Poster {ep['posterId']} PNG SHA mismatch"
            assert ap['headline'] == ep['headline'], f"Poster {ep['posterId']} headline mismatch"
            assert ap['width'] == ep['width'] and ap['height'] == ep['height']

    if cfg.get('extractTo'):
        target = Path(cfg['extractTo'])
        assert not target.exists(), f"Extract dir already exists: {target}"
        z.extractall(target)

    print(json.dumps({
        'zipBytes': len(raw),
        'zipSha256': zip_sha,
        'entryCount': len(names),
        'fileManifestCount': len(manifest_files),
        'sourceDigestCanonical': rev_manifest['digest'],
        'sourceBlendSha256': hashlib.sha256(source_blend).hexdigest(),
        'sourceSpecSha256': hashlib.sha256(source_spec).hexdigest(),
        'posterEntries': poster_entries,
        'posters': poster_details,
        'posterSelectionMode': snapshot_manifest.get('posterSelectionMode'),
        'posterSelectionDigest': snapshot_manifest.get('posterSelectionDigest'),
        'includePosters': snapshot_manifest.get('includePosters'),
        'guarantees': snapshot_manifest.get('guarantees'),
        'allTextEntriesCheck': True,
    }))
`
  const payload = JSON.stringify({
    zipPath,
    expectedBytes,
    expectedSha256,
    projectDir,
    revision,
    mode,
    expectedPosterCount,
    expectedPosters,
    expectedRenderJobId,
    expectedFrame,
    expectedCameraId,
    expectedFrameSha256,
    extractTo,
  })
  const stdout = execFileSync('python3', ['-c', py, payload], { encoding: 'utf8', timeout: 60000 })
  const result = JSON.parse(stdout)

  // Decode every poster PNG in Node using the repository contract decoder to prove pixels & dimensions.
  const extractCheck = execFileSync('python3', ['-c', `
import base64, json, sys, zipfile
zip_path, paths = sys.argv[1], json.loads(sys.argv[2])
with zipfile.ZipFile(zip_path, 'r') as z:
    print(json.dumps({p: base64.b64encode(z.read(p)).decode('ascii') for p in paths}))
`, zipPath, JSON.stringify(result.posters.map(p => p.pngPath))], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 60000 })
  const pngMap = JSON.parse(extractCheck)
  for (const poster of result.posters) {
    const bytes = Buffer.from(pngMap[poster.pngPath], 'base64')
    const decoded = decodePng(bytes)
    assert.equal(decoded.width, poster.width, `${poster.posterId} decoded width`)
    assert.equal(decoded.height, poster.height, `${poster.posterId} decoded height`)
    assert.equal(decoded.data.length, decoded.width * decoded.height * 4, `${poster.posterId} RGBA byte count`)
    poster.decodedPixelsVerified = true
  }
  return result
}

function verifyCrossRoundBvsA({ group, pkgA, pkgB, v1, w, v2, zipAPath, zipBPath }) {
  assert.notEqual(v2.posterId, v1.posterId, `${group}: V2 posterId must differ from V1`)
  assert.notEqual(v2.headline, v1.headline, `${group}: V2 headline must differ from V1`)
  assert.notEqual(v2.specDigest, v1.specDigest, `${group}: V2 specDigest must differ from V1`)
  assert.notEqual(v2.sha256, v1.sha256, `${group}: V2 PNG sha256 must differ from V1`)

  const wA = pkgA.posters.find(p => p.posterId === w.posterId)
  const wB = pkgB.posters.find(p => p.posterId === w.posterId)
  assert(wA && wB, `${group}: W must exist in both A and B`)
  assert.equal(wA.pngSha256, wB.pngSha256, `${group}: W PNG bytes must stay identical`)
  assert.equal(wA.specSha256, wB.specSha256, `${group}: W PosterSpec bytes must stay identical`)

  // Scan every text/JSON file and entry name inside B for zero V1 leakage.
  const leakPy = `
import json, sys, zipfile
zip_path, needles = sys.argv[1], json.loads(sys.argv[2])
leaks = []
with zipfile.ZipFile(zip_path, 'r') as z:
    for name in z.namelist():
        for n in needles:
            if n and n in name:
                leaks.append({'where': f'entry:{name}', 'needle': n})
        if name.endswith(('.json', '.md', '.txt')):
            text = z.read(name).decode('utf-8', errors='replace')
            for n in needles:
                if n and n in text:
                    leaks.append({'where': name, 'needle': n})
print(json.dumps(leaks))
`
  const needles = [v1.posterId, v1.specDigest, v1.sha256, `posters/${v1.posterId}.png`, `posters/${v1.posterId}.json`]
  const leaks = JSON.parse(execFileSync('python3', ['-c', leakPy, zipBPath, JSON.stringify(needles)], { encoding: 'utf8', timeout: 30000 }))
  assert.equal(leaks.length, 0, `${group}: V1 leaked into B: ${JSON.stringify(leaks)}`)
  assert.notEqual(fileSha256(zipAPath), fileSha256(zipBPath), `${group}: A and B ZIPs must differ`)
  return { wIdentical: true, v1LeakCount: leaks.length, needlesChecked: needles }
}

function copyPosterPngsFromZip(zipPath, prefix, posters) {
  const saved = []
  for (const poster of posters) {
    const dest = join(outDir, 'posters', `${prefix}-${poster.posterId}.png`)
    const b64 = execFileSync('python3', ['-c', `
import base64, sys, zipfile
with zipfile.ZipFile(sys.argv[1], 'r') as z:
    sys.stdout.write(base64.b64encode(z.read(sys.argv[2])).decode('ascii'))
`, zipPath, poster.pngPath], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 30000 })
    writeFileSync(dest, Buffer.from(b64, 'base64'))
    saved.push(dest)
  }
  return saved
}

function verifyRelocatedBReopen({ group, kind, zipBPath, extractDir, beforeBlendPath, expectedDimMm }) {
  const zipShaBefore = fileSha256(zipBPath)
  const extractedBlend = join(extractDir, 'revisions', 'r0002', 'scene.blend')
  const extractedBlendShaBefore = fileSha256(extractedBlend)
  const resavedBlend = join(outDir, 'resaved', group, `${group}-edited.blend`)
  mkdirSync(resolve(resavedBlend, '..'), { recursive: true })
  const editOut = join(outDir, 'reopen', `${group}-edit.json`)
  const verifyOut = join(outDir, 'reopen', `${group}-verify-resaved.json`)

  const editRun = spawnSync(BLENDER_PATH, [
    '--background', '--factory-startup', '--disable-autoexec', '--python-exit-code', '1',
    '--python', REOPEN_SCRIPT, '--',
    '--mode', 'edit-light',
    '--kind', kind,
    '--blend', extractedBlend,
    '--before-blend', beforeBlendPath,
    '--resaved', resavedBlend,
    '--output', editOut,
    '--expected-dim-mm', String(expectedDimMm),
    '--light-factor', '1.1',
  ], { encoding: 'utf8', timeout: 180000, maxBuffer: 16 * 1024 * 1024 })
  writeFileSync(join(outDir, 'reopen', `${group}-edit.log`), (editRun.stdout ?? '') + (editRun.stderr ?? ''))
  record(`${group}: relocated B package opens, passes geometry/assembly/camera checks, edits light 1.1x and saves new file`,
    editRun.status === 0, { status: editRun.status, stderr: editRun.status !== 0 ? editRun.stderr?.slice(-400) : undefined })

  const verifyRun = spawnSync(BLENDER_PATH, [
    '--background', '--factory-startup', '--disable-autoexec', '--python-exit-code', '1',
    '--python', REOPEN_SCRIPT, '--',
    '--mode', 'verify-resaved',
    '--kind', kind,
    '--blend', resavedBlend,
    '--edit-report', editOut,
    '--output', verifyOut,
    '--expected-dim-mm', String(expectedDimMm),
  ], { encoding: 'utf8', timeout: 180000, maxBuffer: 16 * 1024 * 1024 })
  writeFileSync(join(outDir, 'reopen', `${group}-verify-resaved.log`), (verifyRun.stdout ?? '') + (verifyRun.stderr ?? ''))
  record(`${group}: second independent Blender process reopens resaved file with 1.1x light energy and intact geometry`,
    verifyRun.status === 0, { status: verifyRun.status, stderr: verifyRun.status !== 0 ? verifyRun.stderr?.slice(-400) : undefined })

  const zipShaAfter = fileSha256(zipBPath)
  const extractedBlendShaAfter = fileSha256(extractedBlend)
  record(`${group}: original B ZIP and extracted source .blend remain byte-identical after light edit and reopen`,
    zipShaAfter === zipShaBefore && extractedBlendShaAfter === extractedBlendShaBefore,
    { zipShaAfter: zipShaAfter.slice(0, 12), extractedBlendShaAfter: extractedBlendShaAfter.slice(0, 12) })

  return {
    editReport: readJson(editOut),
    verifyReport: readJson(verifyOut),
    zipShaUnchanged: zipShaAfter === zipShaBefore,
    extractedBlendShaUnchanged: extractedBlendShaAfter === extractedBlendShaBefore,
  }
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
const [storeRoot, workspaceRoot, runtimeRoot, projectId, exportId, dest, blenderPath] = process.argv.slice(1)
const ctx = new Context()
const tools = new Map()
ctx.plugin({ name: 'restarted-harness', apply(c) {
  c.provide('tools', { register(def) { tools.set(def.name, def); return () => tools.delete(def.name) }, get: n => tools.get(n), schemas: () => [] })
} })
ctx.plugin(LocalSubprocess)
ctx.plugin(LocalJobRegistry)
ctx.plugin(providerLocal.default, { blenderPath, bootstrapPath: ${JSON.stringify(join(REPO_ROOT, 'packages/deepblend/provider-local/python/bootstrap.py'))}, workspaceRoot: runtimeRoot })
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
console.log(JSON.stringify({ statusOk: status.ok, state: status.data?.state, exportId: status.data?.exportId, bytes: buf.byteLength, sha256: createHash('sha256').update(buf).digest('hex'), receiptSha256: status.data?.archive?.sha256, includedCount: status.data?.includedPosters?.length ?? null }))
await ctx.fiber.dispose()
`
  const runtimeRoot = join(outDir, 'traces', `${group}-restart-runtime`)
  mkdirSync(runtimeRoot, { recursive: true })
  const run = spawnSync(process.execPath, ['--input-type=module', '-e', script, storeRoot, workspaceRoot, runtimeRoot, projectId, exportIdA, refetchPath, BLENDER_PATH], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    timeout: 60000,
    env: { ...process.env, DEEPBLEND_DSH_ROOT: join(REPO_ROOT, '.tools/dsh') },
  })
  if (run.status !== 0) {
    throw new Error(`${group}: restarted refetch failed: ${run.stderr || run.stdout}`)
  }
  const parsed = JSON.parse(run.stdout.trim().split('\n').at(-1))
  record(`${group}: restarted fresh Host process re-fetches A by original exportId with identical ZIP SHA-256`,
    parsed.statusOk && parsed.state === 'ready' && parsed.bytes === expectedBytesA && parsed.sha256 === expectedSha256A && parsed.receiptSha256 === expectedSha256A,
    parsed)
  return parsed
}

async function runDshGroup(spec) {
  const { group, kind, recipeId, recipeVersion, initialParamKey, initialValue, updatedValue, sharedHeadline, revisedHeadline } = spec
  console.log(`\n══════ Running DSH group: ${group} ══════`)
  const startedAt = Date.now()
  const storeRoot = join(outDir, 'stores', group)
  const runtimeRoot = join(outDir, 'traces', `${group}-runtime`)
  const attachDir = join(outDir, 'traces', `${group}-attachments`)
  mkdirSync(storeRoot, { recursive: true })
  mkdirSync(runtimeRoot, { recursive: true })

  const ctx = await composeRealHostAndTools(storeRoot, runtimeRoot, attachDir)
  const toolLog = []
  let activeMs = 0
  let waitMs = 0

  async function callTool(name, toolArgs) {
    const t0 = Date.now()
    const res = await ctx.get('tools').execute({ name, arguments: toolArgs, callId: `${group}-${toolLog.length + 1}-${name}`, signal: undefined })
    const dt = Date.now() - t0
    activeMs += dt
    const imageCount = (res.content ?? []).filter(item => item.type === 'image').length
    toolLog.push({
      seq: toolLog.length + 1,
      name,
      arguments: toolArgs,
      durationMs: dt,
      isError: res.isError,
      ok: res.value?.ok ?? null,
      errorCode: res.value?.data?.errorCode ?? res.error?.info?.code ?? null,
      imageCount,
      text: res.value?.text ?? res.error?.message ?? '',
      data: res.value?.data ?? null,
    })
    return res
  }

  try {
    const listRes = await callTool('blender_recipe_list', {})
    record(`${group}: blender_recipe_list returns target recipe`, listRes.value?.ok === true)
    const recipe = listRes.value.data.recipes.find(r => r.id === recipeId && r.version === recipeVersion)
    record(`${group}: found ${recipeId}@${recipeVersion}`, Boolean(recipe), recipe?.digest?.slice(0, 12))

    const createRes = await callTool('blender_project_create', {
      title: group,
      goal: `v0.42 PR 4 acceptance for ${group}`,
      recipe: { id: recipe.id, version: recipe.version, digest: recipe.digest, parameters: { [initialParamKey]: initialValue } },
      saveCheckpoint: true,
      renderPreview: true,
      previewCameraId: 'hero',
    })
    record(`${group}: blender_project_create saves r0001 with explicit ${initialParamKey}=${initialValue}`,
      createRes.value?.ok === true && createRes.value.data.revision?.revision === 'r0001',
      createRes.value?.ok ? createRes.value?.data?.projectId : (createRes.value?.data ?? createRes.error))
    const projectId = createRes.value.data.projectId
    const projectDir = join(storeRoot, 'projects', projectId)
    const r1BlendSha = fileSha256(join(projectDir, 'revisions/r0001/scene.blend'))

    const readParam = await callTool('blender_recipe_parameters', { action: 'read', projectId })
    const readParamEntry = readParam.value?.data?.parameters?.find(p => p.id === initialParamKey)
    record(`${group}: blender_recipe_parameters read reports ${initialValue}`,
      readParam.value?.ok === true && readParam.value.data.available === true && readParamEntry?.value === initialValue,
      readParam.value?.data?.parameters)

    const saveParam = await callTool('blender_recipe_parameters', {
      action: 'save',
      projectId,
      baseRevision: 'r0001',
      parameters: { [initialParamKey]: updatedValue },
      idempotencyKey: `${group}-resize-r0002`,
      saveCheckpoint: true,
      renderPreview: true,
      previewCameraId: 'hero',
    })
    record(`${group}: blender_recipe_parameters save commits r0002 (${initialValue} -> ${updatedValue})`,
      saveParam.value?.ok === true && saveParam.value.data.revision === 'r0002',
      saveParam.value?.ok ? saveParam.value.data.revision : (saveParam.value?.data ?? saveParam.error))

    // Verify r0002 preview matches same camera and r0001 stayed immutable
    const r1Manifest = readJson(join(projectDir, 'revisions/r0001/revision-manifest.json'))
    const r2Manifest = readJson(join(projectDir, 'revisions/r0002/revision-manifest.json'))
    copyFileSync(join(projectDir, r1Manifest.previews.at(-1).path), join(outDir, 'screenshots', `${group}-r0001-preview.png`))
    copyFileSync(join(projectDir, r2Manifest.previews.at(-1).path), join(outDir, 'screenshots', `${group}-r0002-preview.png`))
    record(`${group}: r0001 checkpoint stayed immutable after r0002 save`, fileSha256(join(projectDir, 'revisions/r0001/scene.blend')) === r1BlendSha)

    const renderRes = await callTool('blender_final_render', {
      projectId,
      revision: 'r0002',
      cameraId: 'hero',
      frameStart: 1,
      frameEnd: 1,
      deliveryKind: 'still',
      stillPreset: 'still-2560x1440',
    })
    record(`${group}: blender_final_render starts still-2560x1440 job on r0002`,
      renderRes.value?.ok === true && typeof renderRes.value.data.jobId === 'string',
      renderRes.value?.data?.jobId)
    const renderJobId = renderRes.value.data.jobId

    const waitRenderStart = Date.now()
    let renderJob = null
    await waitFor(`${group} still render`, async () => {
      const st = await callTool('blender_job_status', { projectId, jobId: renderJobId })
      renderJob = st.value?.data?.renderJob
      return ['completed', 'failed', 'cancelled'].includes(renderJob?.status)
    }, 600_000, 1500)
    waitMs += Date.now() - waitRenderStart
    record(`${group}: verified 2560x1440 still frame completes`,
      renderJob?.status === 'completed' && renderJob.delivery?.kind === 'still' && renderJob.delivery?.verified === true
      && renderJob.delivery?.image?.width === 2560 && renderJob.delivery?.image?.height === 1440,
      { status: renderJob?.status, image: renderJob?.delivery?.image, errorCode: renderJob?.errorCode })
    const framePath = join(projectDir, 'renders', renderJobId, 'frames', 'frame_0001.png')
    const frameSha = fileSha256(framePath)
    const r2BlendShaBefore = fileSha256(join(projectDir, 'revisions/r0002/scene.blend'))
    const r2SpecShaBefore = fileSha256(join(projectDir, 'revisions/r0002/scene-spec.json'))

    // Compose V1 and W from the exact shared copy (only sizePreset & posterId change).
    const v1Id = `${group}-v1`
    const wId = `${group}-w`
    const v1Res = await callTool('blender_poster_compose', {
      projectId, revision: 'r0002', renderJobId, frame: 1, posterId: v1Id,
      template: 'product-hero', sizePreset: 'poster-3x4', headline: sharedHeadline,
    })
    record(`${group}: V1 poster composed (${v1Id}, 1800x2400)`,
      v1Res.value?.ok === true && v1Res.value.data.poster?.width === 1800 && v1Res.value.data.poster?.height === 2400
      && /^[0-9a-f]{64}$/.test(v1Res.value.data.poster?.specDigest ?? ''),
      { posterId: v1Id, specDigest: v1Res.value?.data?.poster?.specDigest?.slice(0, 12), sha256: v1Res.value?.data?.poster?.sha256?.slice(0, 12) })
    const v1 = {
      posterId: v1Res.value.data.poster.posterId,
      headline: sharedHeadline,
      width: 1800,
      height: 2400,
      specDigest: v1Res.value.data.poster.specDigest,
      sha256: v1Res.value.data.poster.sha256,
    }

    const wRes = await callTool('blender_poster_compose', {
      projectId, revision: 'r0002', renderJobId, frame: 1, posterId: wId,
      template: 'product-hero', sizePreset: 'poster-16x9', headline: sharedHeadline,
    })
    record(`${group}: W poster composed (${wId}, 2560x1440)`,
      wRes.value?.ok === true && wRes.value.data.poster?.width === 2560 && wRes.value.data.poster?.height === 1440
      && /^[0-9a-f]{64}$/.test(wRes.value.data.poster?.specDigest ?? ''),
      { posterId: wId, specDigest: wRes.value?.data?.poster?.specDigest?.slice(0, 12), sha256: wRes.value?.data?.poster?.sha256?.slice(0, 12) })
    const w = {
      posterId: wRes.value.data.poster.posterId,
      headline: sharedHeadline,
      width: 2560,
      height: 1440,
      specDigest: wRes.value.data.poster.specDigest,
      sha256: wRes.value.data.poster.sha256,
    }

    const studio = ctx.get('blenderStudio')
    async function exportAndDownload(label, exportArgs, expectedMode, expectedPosters, expectedCount, extractTo) {
      const exRes = await callTool('blender_export', exportArgs)
      record(`${group}: blender_export (${label}) accepted`, exRes.value?.ok === true && typeof exRes.value.data?.exportId === 'string', exRes.value?.data?.exportId ?? exRes.value?.data)
      const exportId = exRes.value.data.exportId
      const tWait = Date.now()
      let receipt = exRes.value.data
      await waitFor(`${group} export ${label}`, async () => {
        const st = await callTool('blender_job_status', { projectId, exportId })
        receipt = st.value?.data
        return ['ready', 'failed', 'cancelled'].includes(receipt?.state)
      }, 120_000, 300)
      waitMs += Date.now() - tWait
      record(`${group}: export ${label} reaches ready`, receipt?.state === 'ready' && Boolean(receipt?.archive?.sha256), receipt?.error ?? receipt?.archive)
      const opened = await studio.openEditableSnapshot({ projectId, exportId, expectedStoreIdentity: studio.editableSnapshots.storeIdentity })
      const zipPath = join(outDir, 'downloads', `${group}-${label}.zip`)
      const downloaded = await streamToFile(opened.stream, zipPath)
      const verified = verifyZipWithPython({
        zipPath,
        expectedBytes: receipt.archive.bytes,
        expectedSha256: receipt.archive.sha256,
        projectDir,
        revision: 'r0002',
        mode: expectedMode,
        expectedPosterCount: expectedCount,
        expectedPosters,
        expectedRenderJobId: renderJobId,
        expectedFrame: 1,
        expectedCameraId: 'hero',
        expectedFrameSha256: frameSha,
        extractTo,
      })
      record(`${group}: ZIP ${label} passed full manifest/CRC/PNG/source verification`,
        downloaded.bytes === receipt.archive.bytes && downloaded.sha256 === receipt.archive.sha256,
        { exportId, bytes: downloaded.bytes, sha256: downloaded.sha256.slice(0, 12), entries: verified.entryCount })
      return { exportId, receipt, zipPath, downloaded, verified }
    }

    const pkgA = await exportAndDownload('A', {
      projectId,
      revision: 'r0002',
      editable: { posterSelection: [{ posterId: v1.posterId, specDigest: v1.specDigest, sha256: v1.sha256 }, { posterId: w.posterId, specDigest: w.specDigest, sha256: w.sha256 }] },
    }, 'selected', [v1, w], 2)
    copyPosterPngsFromZip(pkgA.zipPath, `${group}-A`, pkgA.verified.posters)

    // Save-as V2 without touching V1 or W, and without saving a new scene revision!
    const v2Id = `${group}-v2`
    const v2Res = await callTool('blender_poster_compose', {
      projectId, revision: 'r0002', renderJobId, frame: 1, posterId: v2Id,
      template: 'product-hero', sizePreset: 'poster-3x4', headline: revisedHeadline,
    })
    record(`${group}: V2 poster saved-as (${v2Id}, keeping V1 and W)`,
      v2Res.value?.ok === true && v2Res.value.data.poster?.posterId === v2Id
      && v2Res.value.data.poster?.specDigest !== v1.specDigest && v2Res.value.data.poster?.sha256 !== v1.sha256)
    const v2 = {
      posterId: v2Res.value.data.poster.posterId,
      headline: revisedHeadline,
      width: 1800,
      height: 2400,
      specDigest: v2Res.value.data.poster.specDigest,
      sha256: v2Res.value.data.poster.sha256,
    }

    // Export B with reversed selection order [W, V2]
    const pkgB = await exportAndDownload('B', {
      projectId,
      revision: 'r0002',
      editable: { posterSelection: [{ posterId: w.posterId, specDigest: w.specDigest, sha256: w.sha256 }, { posterId: v2.posterId, specDigest: v2.specDigest, sha256: v2.sha256 }] },
    }, 'selected', [v2, w], 2, join(outDir, 'relocated', group))
    copyPosterPngsFromZip(pkgB.zipPath, `${group}-B`, pkgB.verified.posters)

    const cross = verifyCrossRoundBvsA({ group, pkgA: pkgA.verified, pkgB: pkgB.verified, v1, w, v2, zipAPath: pkgA.zipPath, zipBPath: pkgB.zipPath })
    record(`${group}: B vs A cross-round verified (W identical, zero V1 leak)`, cross.wIdentical && cross.v1LeakCount === 0, cross)

    // Non-counted controls: reversed-order retry, full (3), none (0)
    const retryB = await exportAndDownload('control-retry-B', {
      projectId,
      revision: 'r0002',
      editable: { posterSelection: [{ posterId: v2.posterId, specDigest: v2.specDigest, sha256: v2.sha256 }, { posterId: w.posterId, specDigest: w.specDigest, sha256: w.sha256 }] },
    }, 'selected', [v2, w], 2)
    record(`${group}: reversed-order retry matches B exportId and exact ZIP SHA-256`,
      retryB.exportId === pkgB.exportId && retryB.downloaded.sha256 === pkgB.downloaded.sha256,
      { exportId: retryB.exportId, sha256: retryB.downloaded.sha256.slice(0, 12) })
    controlReports.push({ group, kind: 'reversed-retry', exportId: retryB.exportId, sha256: retryB.downloaded.sha256, matchesB: retryB.downloaded.sha256 === pkgB.downloaded.sha256 })

    const fullCtrl = await exportAndDownload('control-full-3', {
      projectId,
      revision: 'r0002',
      editable: { includePosters: true },
    }, 'all', [v1, w, v2], 3)
    controlReports.push({ group, kind: 'full-3', exportId: fullCtrl.exportId, sha256: fullCtrl.downloaded.sha256, posterCount: fullCtrl.verified.posters.length })

    const noneCtrl = await exportAndDownload('control-none-0', {
      projectId,
      revision: 'r0002',
      editable: { includePosters: false },
    }, 'none', [], 0)
    controlReports.push({ group, kind: 'none-0', exportId: noneCtrl.exportId, sha256: noneCtrl.downloaded.sha256, posterCount: noneCtrl.verified.posters.length })

    // Verify no extra revision was created between A and B and original source files untouched
    const projGet = await callTool('blender_project_get', { projectId })
    record(`${group}: currentRevision stayed r0002 and source bytes stayed untouched`,
      projGet.value?.data?.currentRevision === 'r0002'
      && fileSha256(join(projectDir, 'revisions/r0002/scene.blend')) === r2BlendShaBefore
      && fileSha256(join(projectDir, 'revisions/r0002/scene-spec.json')) === r2SpecShaBefore
      && fileSha256(framePath) === frameSha)

    await ctx.fiber.dispose()

    // Restarted fresh Host process re-fetches A!
    const restartedA = restartRefetchA({
      group,
      storeRoot,
      workspaceRoot: storeRoot,
      projectId,
      exportIdA: pkgA.exportId,
      expectedBytesA: pkgA.downloaded.bytes,
      expectedSha256A: pkgA.downloaded.sha256,
    })

    // Relocate B & edit light 1.1x & second independent Blender reopen
    const reopen = verifyRelocatedBReopen({
      group,
      kind,
      zipBPath: pkgB.zipPath,
      extractDir: join(outDir, 'relocated', group),
      beforeBlendPath: join(projectDir, 'revisions/r0001/scene.blend'),
      expectedDimMm: updatedValue,
    })

    metrics[group] = {
      entry: 'DSH tools',
      recipe: `${recipeId}@${recipeVersion}`,
      sharedCopyInputs: 1,
      successfulComposes: '2+1',
      landscapeRework: 0,
      toolCallCount: toolLog.length,
      manualInterventions: 0,
      retries: 0,
      waitMs,
      activeMs,
      totalMs: Date.now() - startedAt,
    }
    groupReports[group] = {
      entry: 'dsh',
      projectId,
      revision: 'r0002',
      renderJobId,
      frameSha256: frameSha,
      v1,
      w,
      v2,
      packageA: { exportId: pkgA.exportId, bytes: pkgA.downloaded.bytes, sha256: pkgA.downloaded.sha256, entries: pkgA.verified.entryCount, zipPath: pkgA.zipPath, restartedRefetch: restartedA },
      packageB: { exportId: pkgB.exportId, bytes: pkgB.downloaded.bytes, sha256: pkgB.downloaded.sha256, entries: pkgB.verified.entryCount, zipPath: pkgB.zipPath },
      crossRound: cross,
      reopen: {
        ok: reopen.editReport.ok && reopen.verifyReport.ok,
        beforeComparison: reopen.editReport.beforeComparison,
        lightEdit: reopen.editReport.lightEdit,
        verifyResaved: reopen.verifyReport.verifyResaved,
      },
      metrics: metrics[group],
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
  throw new Error(`Timed out waiting for browser ZIP download in ${dir}`)
}

async function setSelectValue(page, selector, value) {
  await page.waitFor(`document.querySelector(${JSON.stringify(selector)}) !== null`, 30000)
  const ok = await page.evaluate(`(() => {
    const e = document.querySelector(${JSON.stringify(selector)})
    if (!e) return false
    const optionExists = [...e.options].some(o => o.value === ${JSON.stringify(value)})
    if (!optionExists) return { ok: false, options: [...e.options].map(o => o.value) }
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(e, ${JSON.stringify(value)})
    e.dispatchEvent(new Event('input', { bubbles: true }))
    e.dispatchEvent(new Event('change', { bubbles: true }))
    return { ok: true, value: e.value }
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
  if (curLang.toLowerCase().startsWith('en')) return { switched: false, lang: curLang }
  // Open DSH account menu -> Settings -> Language -> English via real UI controls.
  const hasDirectSettings = await page.evaluate(`Boolean(document.querySelector('button[aria-label="设置"], button[aria-label="Settings"]'))`)
  if (!hasDirectSettings) {
    await page.waitFor(`document.querySelector('button[aria-label="账号菜单"], button[aria-label="Account menu"]') !== null`, 30000)
    await page.click('button[aria-label="账号菜单"], button[aria-label="Account menu"]')
    await page.waitFor(`[...document.querySelectorAll('[role="menuitem"]')].some(b => /^(设置|Settings)/.test(b.textContent.trim()))`, 15000)
    await page.evaluate(`(() => {
      const item = [...document.querySelectorAll('[role="menuitem"]')].find(b => /^(设置|Settings)/.test(b.textContent.trim()))
      item.click()
    })()`)
  } else {
    await page.click('button[aria-label="设置"], button[aria-label="Settings"]')
  }
  await page.waitFor(`[...document.querySelectorAll('[role="dialog"] button')].some(b => /^(简体中文|中文)$/.test(b.textContent.trim())) || document.querySelector('[role="dialog"] select') !== null`, 15000)
  const usedSelect = await page.evaluate(`(() => {
    const selects = [...document.querySelectorAll('[role="dialog"] select')]
    for (const s of selects) {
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
    await page.evaluate(`(() => {
      const trigger = [...document.querySelectorAll('[role="dialog"] button')].find(b => /^(简体中文|中文)$/.test(b.textContent.trim()))
      if (trigger) trigger.click()
    })()`)
    await page.waitFor(`[...document.querySelectorAll('[role="option"],[role="menuitem"]')].some(el => /^English$/i.test(el.textContent.trim()))`, 10000)
    await page.evaluate(`(() => {
      const en = [...document.querySelectorAll('[role="option"],[role="menuitem"]')].find(el => /^English$/i.test(el.textContent.trim()))
      if (en) en.click()
    })()`)
  }
  await page.waitFor(`(document.documentElement.lang || '').toLowerCase().startsWith('en')`, 15000)
  // Close settings modal
  await page.evaluate(`(() => {
    const close = [...document.querySelectorAll('[role="dialog"] button')].find(b => /^(Close|关闭)$/.test(b.textContent.trim()) || /^(Close|关闭)$/.test(b.getAttribute('aria-label') || ''))
    if (close) close.click()
  })()`)
  await sleep(300)
  return { switched: true, lang: await page.evaluate(`document.documentElement.lang || ''`) }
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
  let activeMs = 0
  let waitMs = 0

  try {
    server = await startWeb({ workspacePath: REPO_ROOT, patch: JSON.stringify(rows), keepHome: false })
    const base = `http://127.0.0.1:${server.port}`
    const chromeArgs = ['--window-size=1440,1100', `--lang=${locale === 'en' ? 'en-US' : 'zh-CN'}`]
    browser = await Browser.launch({ args: chromeArgs })
    page = await browser.newPage('about:blank', {
      onConsole: (type, text) => {
        if (type === 'error' || type === 'exception') consoleErrors.push(`${type}: ${text}`)
      },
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
        if (method === 'POST' && url.includes('/deepblend/')) {
          try { rec.response = await res.clone().json() } catch {}
        }
        return res;
      };
    `)

    if (surface === 'standalone') {
      await authenticateWebPage(page, server)
      await page.goto(`${base}/deepblend/workbench`)
    } else {
      await page.goto(server.url)
      await dismissFirstRunDialogs(page)
      if (locale === 'en') {
        const sw = await switchConsoleToEnglish(page)
        console.log(`[INFO] ${group} console locale check:`, JSON.stringify(sw))
      }
      await page.waitFor(`document.querySelector('button[aria-label="Blender"]') !== null`, 30000)
      await page.click('button[aria-label="Blender"]')
      await page.waitFor(`document.querySelector('[data-deepblend-panel="deepblend"]') !== null`, 20000)
    }

    const docLang = await page.evaluate(`document.documentElement.lang || ''`)
    record(`${group}: browser page loaded in expected locale (${locale})`,
      locale === 'en' ? docLang.toLowerCase().startsWith('en') : docLang.toLowerCase().startsWith('zh'),
      { docLang, surface })

    const recipeSel = `[data-action="select-recipe:${recipeId}@${recipeVersion}"]`
    await page.waitFor(`document.querySelector(${JSON.stringify(recipeSel)}) !== null`, 45000)
    await clickWorkbenchControl(page, recipeSel)
    await page.fill('[data-field="project-title"]', group)
    await page.fill(`[data-field="recipe-${initialParamKey}"]`, String(initialValue))
    await clickWorkbenchControl(page, '[data-action="create-project"]')
    const tCreate = Date.now()
    await page.waitFor(`document.querySelector('[data-compare="current"] img')?.complete && document.querySelector('[data-compare="current"] img')?.naturalWidth > 0`, 180_000)
    waitMs += Date.now() - tCreate
    const projectId = group
    const projectDir = join(storeRoot, 'projects', projectId)
    record(`${group}: UI created r0001 with explicit ${initialParamKey}=${initialValue}`,
      readJson(join(projectDir, 'project.json')).currentRevision === 'r0001'
      && readJson(join(projectDir, 'revisions/r0001/recipe-lock.json')).values[initialParamKey] === initialValue)
    const r1BlendSha = fileSha256(join(projectDir, 'revisions/r0001/scene.blend'))
    await page.screenshot(join(outDir, 'screenshots', `${group}-01-created.png`))

    // Edit parameter on scene tab to save r0002
    await clickWorkbenchControl(page, '[data-view-tab="scene"]')
    await page.waitFor(`document.querySelector(${JSON.stringify(`[data-field="assembly-${initialParamKey}"]`)}) !== null`, 45000)
    await page.fill(`[data-field="assembly-${initialParamKey}"]`, String(updatedValue))
    await clickWorkbenchControl(page, '[data-action="assembly-save"]')
    const tSave = Date.now()
    await page.waitFor(`document.querySelector('[data-field="compare-right"]')?.value === 'r0002'`, 180_000)
    waitMs += Date.now() - tSave
    record(`${group}: UI saved r0002 (${initialValue} -> ${updatedValue}) and kept r0001 immutable`,
      readJson(join(projectDir, 'project.json')).currentRevision === 'r0002'
      && fileSha256(join(projectDir, 'revisions/r0001/scene.blend')) === r1BlendSha)
    await page.screenshot(join(outDir, 'screenshots', `${group}-02-edited.png`))

    // Render verified still-2560x1440 on Jobs tab
    await clickWorkbenchControl(page, '[data-view-tab="jobs"]')
    await page.waitFor(`document.querySelector('[data-field="render-delivery-kind"]') !== null`, 45000)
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
    record(`${group}: UI started verified still render job`, Boolean(renderJobId) && renderPost.body.deliveryKind === 'still' && renderPost.body.stillPreset === 'still-2560x1440' && renderPost.body.revision === 'r0002', { body: renderPost.body, status: renderPost.status, response: renderPost.response })

    const tRender = Date.now()
    let renderJob = null
    await waitFor(`${group} UI still render`, () => {
      renderJob = readJson(join(projectDir, 'renders', renderJobId, 'job.json'))
      return ['completed', 'failed', 'cancelled'].includes(renderJob.status)
    }, 600_000, 1000)
    waitMs += Date.now() - tRender
    record(`${group}: UI still render completed & verified at 2560x1440`,
      renderJob.status === 'completed' && renderJob.delivery?.kind === 'still' && renderJob.delivery?.verified === true
      && renderJob.delivery?.image?.width === 2560 && renderJob.delivery?.image?.height === 1440,
      renderJob.delivery?.image)
    const framePath = join(projectDir, 'renders', renderJobId, 'frames', 'frame_0001.png')
    const frameSha = fileSha256(framePath)
    const r2BlendShaBefore = fileSha256(join(projectDir, 'revisions/r0002/scene.blend'))
    const r2SpecShaBefore = fileSha256(join(projectDir, 'revisions/r0002/scene-spec.json'))

    // Reload jobs list in UI so Poster Studio sees the completed still source!
    await clickWorkbenchControl(page, '[data-action="reload"]')
    const stillSourceKey = `still:${renderJobId}:1`
    await page.waitFor(`[...document.querySelectorAll('[data-field="poster-source"] option')].some(o => o.value === ${JSON.stringify(stillSourceKey)})`, 45000)

    // Compose V1 & W with shared copy typed ONCE via paired batch!
    await setSelectValue(page, '[data-field="poster-revision"]', 'r0002')
    await setSelectValue(page, '[data-field="poster-source"]', stillSourceKey)
    await setSelectValue(page, '[data-field="poster-template"]', 'product-hero')
    await page.fill('[data-field="poster-headline"]', sharedHeadline)
    await setCheckbox(page, '[data-field="poster-batch-ratio"][data-ratio="poster-3x4"]', true)
    await setCheckbox(page, '[data-field="poster-batch-ratio"][data-ratio="poster-16x9"]', true)
    await setCheckbox(page, '[data-field="poster-batch-ratio"][data-ratio="poster-9x16"]', false)
    await setCheckbox(page, '[data-field="poster-batch-ratio"][data-ratio="poster-1x1"]', false)
    await clickWorkbenchControl(page, '[data-action="compose-poster-batch"]')
    await page.waitFor(`document.querySelector('[data-poster-batch-item="poster-3x4"]')?.dataset.status === 'succeeded' && document.querySelector('[data-poster-batch-item="poster-16x9"]')?.dataset.status === 'succeeded'`, 90000)
    await page.waitFor(`document.querySelectorAll('[data-poster-gallery] [data-poster-id]').length >= 2`, 30000)
    await page.screenshot(join(outDir, 'screenshots', `${group}-03-posters-A.png`))

    await page.waitFor(`window.__accRequests.filter(r => r.method === 'POST' && r.url.endsWith('/posters') && r.response !== undefined).length >= 2`, 30000)
    const posterPostsA = await page.evaluate(`window.__accRequests.filter(r => r.method === 'POST' && r.url.endsWith('/posters')).slice(-2)`)
    const v1Resp = posterPostsA.find(p => p.response?.poster?.sizePreset === 'poster-3x4')?.response?.poster
    const wResp = posterPostsA.find(p => p.response?.poster?.sizePreset === 'poster-16x9')?.response?.poster
    record(`${group}: paired batch composed V1 & W from verified still source`,
      Boolean(v1Resp && wResp) && v1Resp.source?.renderJobId === renderJobId && wResp.source?.renderJobId === renderJobId
      && v1Resp.width === 1800 && v1Resp.height === 2400 && wResp.width === 2560 && wResp.height === 1440,
      { v1: v1Resp?.posterId, w: wResp?.posterId })
    const v1 = { posterId: v1Resp.posterId, headline: sharedHeadline, width: 1800, height: 2400, specDigest: v1Resp.specDigest, sha256: v1Resp.sha256 }
    const w = { posterId: wResp.posterId, headline: sharedHeadline, width: 2560, height: 1440, specDigest: wResp.specDigest, sha256: wResp.sha256 }

    // Go to Revisions tab, select "selected" mode, confirm default 0 checked, check V1 & W, prepare & download A
    await clickWorkbenchControl(page, '[data-view-tab="revisions"]')
    await page.waitFor(`document.querySelector('[data-field="snapshot-poster-mode"][data-poster-mode="selected"]') !== null`, 30000)
    await clickWorkbenchControl(page, '[data-field="snapshot-poster-mode"][data-poster-mode="selected"]')
    await page.waitFor(`document.querySelector('[data-snapshot-poster-list]') !== null`, 30000)
    const defaultCheckedCount = await page.evaluate(`document.querySelectorAll('[data-field="snapshot-poster"]:checked').length`)
    record(`${group}: selected-poster mode starts with 0 posters checked`, defaultCheckedCount === 0, defaultCheckedCount)
    await setCheckbox(page, `[data-field="snapshot-poster"][data-poster-id="${v1.posterId}"]`, true)
    await setCheckbox(page, `[data-field="snapshot-poster"][data-poster-id="${w.posterId}"]`, true)
    await clickWorkbenchControl(page, '[data-action="snapshot-prepare"]')
    await page.waitFor(`document.querySelector('[data-action="snapshot-download"]') !== null || document.querySelector('[data-editable-snapshot="failed"]') !== null`, 120_000)
    const errA = await page.evaluate(`document.querySelector('[data-editable-snapshot="failed"]')?.innerText || null`)
    record(`${group}: package A prepared cleanly in browser`, !errA, errA)
    await page.screenshot(join(outDir, 'screenshots', `${group}-04-export-A.png`))

    const dlDirA = join(dlDir, 'A'), dlDirB = join(dlDir, 'B'), dlDirPrevA = join(dlDir, 'previous-A')
    mkdirSync(dlDirA, { recursive: true }); mkdirSync(dlDirB, { recursive: true }); mkdirSync(dlDirPrevA, { recursive: true })
    await page.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dlDirA, eventsEnabled: true })
    const priorsA = new Set(readdirSync(dlDirA))
    await clickWorkbenchControl(page, '[data-action="snapshot-download"]')
    const zipAPath = await waitForNewZip(dlDirA, priorsA)
    await page.waitFor(`window.__accRequests.filter(r => r.method === 'POST' && r.url.includes('/editable-snapshots') && r.response !== undefined).length >= 1`, 30000)
    const exportPostA = await page.evaluate(`window.__accRequests.filter(r => r.method === 'POST' && r.url.includes('/editable-snapshots')).at(-1)`)
    const exportIdA = exportPostA.response?.snapshot?.exportId
    record(`${group}: package A used dedicated /selected-posters route without includePosters/posterDigest`,
      exportPostA.url.endsWith('/editable-snapshots/selected-posters')
      && !('includePosters' in (exportPostA.body || {}))
      && !('posterDigest' in (exportPostA.body || {})),
      { url: exportPostA.url, exportIdA })

    const statusAPath = join(projectDir, 'export-requests', exportIdA, 'status.json')
    const statusA = existsSync(statusAPath) ? readJson(statusAPath) : (await page.evaluate(`(async () => (await fetch('/deepblend/projects/${projectId}/editable-snapshots/${exportIdA}')).json())()`)).snapshot
    const verifiedA = verifyZipWithPython({
      zipPath: zipAPath,
      expectedBytes: statusA.archive.bytes,
      expectedSha256: statusA.archive.sha256,
      projectDir,
      revision: 'r0002',
      mode: 'selected',
      expectedPosterCount: 2,
      expectedPosters: [v1, w],
      expectedRenderJobId: renderJobId,
      expectedFrame: 1,
      expectedCameraId: 'hero',
      expectedFrameSha256: frameSha,
    })
    copyFileSync(zipAPath, join(outDir, 'downloads', `${group}-A.zip`))
    copyPosterPngsFromZip(zipAPath, `${group}-A`, verifiedA.posters)
    record(`${group}: browser-downloaded ZIP A passed full verification`, true, { exportIdA, sha256: verifiedA.zipSha256.slice(0, 12), entries: verifiedA.entryCount })

    // Return to Jobs tab -> Poster Studio -> click Save-as on V1 -> change headline -> compose V2!
    await clickWorkbenchControl(page, '[data-view-tab="jobs"]')
    await page.waitFor(`document.querySelector(${JSON.stringify(`[data-action="poster-save-as:r0002:${v1.posterId}"]`)}) !== null`, 30000)
    await clickWorkbenchControl(page, `[data-action="poster-save-as:r0002:${v1.posterId}"]`)
    await page.waitFor(`document.querySelector('[data-field="poster-id"]').value === ''`, 10000)
    await page.fill('[data-field="poster-headline"]', revisedHeadline)
    const posterCountBeforeV2 = await page.evaluate(`window.__accRequests.filter(r => r.method === 'POST' && r.url.endsWith('/posters')).length`)
    await clickWorkbenchControl(page, '[data-action="compose-poster"]')
    await page.waitFor(`window.__accRequests.filter(r => r.method === 'POST' && r.url.endsWith('/posters') && r.response !== undefined).length > ${posterCountBeforeV2}`, 60000)
    await page.waitFor(`document.querySelectorAll('[data-poster-gallery] [data-poster-id]').length >= 3`, 30000)
    const v2Post = await page.evaluate(`window.__accRequests.filter(r => r.method === 'POST' && r.url.endsWith('/posters')).at(-1)`)
    const v2Resp = v2Post.response?.poster
    record(`${group}: save-as composed V2 keeping V1 and W in gallery`,
      Boolean(v2Resp) && v2Resp.posterId !== v1.posterId && v2Resp.posterId !== w.posterId
      && v2Resp.width === 1800 && v2Resp.height === 2400 && v2Resp.source?.renderJobId === renderJobId,
      { v2: v2Resp?.posterId })
    const v2 = { posterId: v2Resp.posterId, headline: revisedHeadline, width: 1800, height: 2400, specDigest: v2Resp.specDigest, sha256: v2Resp.sha256 }
    await page.screenshot(join(outDir, 'screenshots', `${group}-05-posters-B.png`))

    // Go to Revisions tab -> uncheck V1 -> check V2 & W -> prepare & download B!
    await clickWorkbenchControl(page, '[data-view-tab="revisions"]')
    await page.waitFor(`document.querySelector('[data-field="snapshot-poster"][data-poster-id="${v2.posterId}"]') !== null`, 30000)
    await setCheckbox(page, `[data-field="snapshot-poster"][data-poster-id="${v1.posterId}"]`, false)
    await setCheckbox(page, `[data-field="snapshot-poster"][data-poster-id="${v2.posterId}"]`, true)
    await setCheckbox(page, `[data-field="snapshot-poster"][data-poster-id="${w.posterId}"]`, true)
    await clickWorkbenchControl(page, '[data-action="snapshot-prepare"]')
    await page.waitFor(`document.querySelector('[data-action="snapshot-download"]') !== null || document.querySelector('[data-editable-snapshot="failed"]') !== null`, 120_000)
    const errB = await page.evaluate(`document.querySelector('[data-editable-snapshot="failed"]')?.innerText || null`)
    record(`${group}: package B prepared cleanly in browser`, !errB, errB)
    await page.screenshot(join(outDir, 'screenshots', `${group}-06-export-B.png`))

    await page.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dlDirB, eventsEnabled: true })
    const priorsB = new Set(readdirSync(dlDirB))
    await clickWorkbenchControl(page, '[data-action="snapshot-download"]')
    const zipBPath = await waitForNewZip(dlDirB, priorsB)
    await page.waitFor(`window.__accRequests.filter(r => r.method === 'POST' && r.url.includes('/editable-snapshots') && r.response !== undefined).length >= 2`, 30000)
    const exportPostB = await page.evaluate(`window.__accRequests.filter(r => r.method === 'POST' && r.url.includes('/editable-snapshots')).at(-1)`)
    const exportIdB = exportPostB.response?.snapshot?.exportId
    record(`${group}: package B used dedicated /selected-posters route without includePosters/posterDigest`,
      exportPostB.url.endsWith('/editable-snapshots/selected-posters')
      && !('includePosters' in (exportPostB.body || {}))
      && !('posterDigest' in (exportPostB.body || {})),
      { url: exportPostB.url, exportIdB })

    const statusBPath = join(projectDir, 'export-requests', exportIdB, 'status.json')
    const statusB = existsSync(statusBPath) ? readJson(statusBPath) : (await page.evaluate(`(async () => (await fetch('/deepblend/projects/${projectId}/editable-snapshots/${exportIdB}')).json())()`)).snapshot
    const verifiedB = verifyZipWithPython({
      zipPath: zipBPath,
      expectedBytes: statusB.archive.bytes,
      expectedSha256: statusB.archive.sha256,
      projectDir,
      revision: 'r0002',
      mode: 'selected',
      expectedPosterCount: 2,
      expectedPosters: [v2, w],
      expectedRenderJobId: renderJobId,
      expectedFrame: 1,
      expectedCameraId: 'hero',
      expectedFrameSha256: frameSha,
      extractTo: join(outDir, 'relocated', group),
    })
    copyFileSync(zipBPath, join(outDir, 'downloads', `${group}-B.zip`))
    copyPosterPngsFromZip(zipBPath, `${group}-B`, verifiedB.posters)

    const cross = verifyCrossRoundBvsA({ group, pkgA: verifiedA, pkgB: verifiedB, v1, w, v2, zipAPath, zipBPath })
    record(`${group}: B vs A cross-round verified (W identical, zero V1 leak)`, cross.wIdentical && cross.v1LeakCount === 0, cross)

    // Verify previous-ready A is still visible and downloadable after B succeeds!
    const prevLinkExists = await page.evaluate(`document.querySelector('[data-action="snapshot-previous-download"]') !== null && document.querySelector('[data-snapshot-previous-ready]')?.dataset.snapshotPreviousReady === ${JSON.stringify(exportIdA)}`)
    record(`${group}: previous-ready A remains visible after B succeeds`, prevLinkExists, { exportIdA })
    await page.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dlDirPrevA, eventsEnabled: true })
    const priorsPrev = new Set(readdirSync(dlDirPrevA))
    await clickWorkbenchControl(page, '[data-action="snapshot-previous-download"]')
    const prevZipPath = await waitForNewZip(dlDirPrevA, priorsPrev)
    record(`${group}: re-downloading A from previous-ready control matches exact SHA-256`,
      fileSha256(prevZipPath) === verifiedA.zipSha256)

    // Check zero fallback POSTs BEFORE reload clears window.__accRequests
    const allPosts = await page.evaluate(`window.__accRequests.filter(r => r.method === 'POST' && r.url.includes('/editable-snapshots'))`)
    const badPosts = allPosts.filter(p => !p.url.endsWith('/selected-posters'))
    record(`${group}: zero fallback POSTs to legacy /editable-snapshots route`, badPosts.length === 0, { totalPosts: allPosts.length, badPosts: badPosts.length })

    // Reload recovery check (B current + A previous)
    await page.reload()
    if (surface === 'console') {
      await dismissFirstRunDialogs(page)
      await page.waitFor(`document.querySelector('button[aria-label="Blender"]') !== null`, 30000)
      await page.click('button[aria-label="Blender"]')
    }
    await page.waitFor(`(() => {
      const el = document.querySelector('[data-view-tab="revisions"]')
      if (!el || el.disabled) return false
      const r = el.getBoundingClientRect()
      if (r.width <= 0 || r.height <= 0) return false
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
      return Boolean(hit && el.contains(hit))
    })()`, 30000)
    await clickWorkbenchControl(page, '[data-view-tab="revisions"]')
    await page.waitFor(`document.querySelector('[data-snapshot-previous-ready]') !== null && document.querySelector('[data-action="snapshot-download"]') !== null`, 45000)
    const recoveredAfterReload = await page.evaluate(`({
      prevId: document.querySelector('[data-snapshot-previous-ready]')?.dataset.snapshotPreviousReady,
      hasDownload: Boolean(document.querySelector('[data-action="snapshot-download"]')),
      hasPrevDownload: Boolean(document.querySelector('[data-action="snapshot-previous-download"]')),
    })`)
    record(`${group}: reload recovers both current B and previous-ready A`,
      recoveredAfterReload.prevId === exportIdA && recoveredAfterReload.hasDownload && recoveredAfterReload.hasPrevDownload,
      recoveredAfterReload)
    await page.screenshot(join(outDir, 'screenshots', `${group}-07-reload-recovery.png`))

    record(`${group}: browser console recorded zero errors`, consoleErrors.length === 0, consoleErrors)

    // Opposite language/page recovery download smoke check!
    const smokeLocale = locale === 'zh' ? 'en' : 'zh'
    const smokeSurface = surface === 'standalone' ? 'console' : 'standalone'
    smokePage = await browser.newPage('about:blank')
    await smokePage.send('Network.enable')
    await smokePage.send('Network.setExtraHTTPHeaders', { headers: { 'Accept-Language': smokeLocale === 'en' ? 'en-US,en;q=0.9' : 'zh-CN,zh;q=0.9' } })
    const smokeDlDir = join(outDir, 'downloads', `${group}-smoke-${smokeSurface}-${smokeLocale}`)
    mkdirSync(smokeDlDir, { recursive: true })
    await smokePage.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: smokeDlDir, eventsEnabled: true })
    if (smokeSurface === 'standalone') {
      await authenticateWebPage(smokePage, server)
      await smokePage.goto(`${base}/deepblend/workbench`)
    } else {
      await smokePage.goto(server.url)
      await dismissFirstRunDialogs(smokePage)
      if (smokeLocale === 'en') await switchConsoleToEnglish(smokePage)
      await smokePage.waitFor(`document.querySelector('button[aria-label="Blender"]') !== null`, 30000)
      await smokePage.click('button[aria-label="Blender"]')
    }
    await smokePage.waitFor(`document.querySelector('[data-view-tab="revisions"]')?.disabled === false`, 30000)
    await clickWorkbenchControl(smokePage, '[data-view-tab="revisions"]')
    // Verify opposite page loads the project and A's direct verified download link works in the browser.
    const smokeLang = await smokePage.evaluate(`document.documentElement.lang || ''`)
    const storeId = (await smokePage.evaluate(`(async () => (await fetch('/deepblend/state')).json())()`)).storeIdentity
    const smokeStatus = await smokePage.evaluate(`(async () => (await fetch('/deepblend/projects/${projectId}/editable-snapshots/${exportIdA}')).json())()`)
    const smokeUrl = `${base}${smokeStatus.snapshot.downloadUrl}`
    await smokePage.evaluate(`(() => { const a = document.createElement('a'); a.href = ${JSON.stringify(smokeStatus.snapshot.downloadUrl)}; a.download = 'smoke-A.zip'; a.id = 'db-smoke-a'; document.body.appendChild(a); a.click(); })()`)
    const smokeZip = await waitForNewZip(smokeDlDir, new Set())
    await smokePage.screenshot(join(outDir, 'screenshots', `${group}-08-smoke-${smokeSurface}-${smokeLocale}.png`))
    record(`${group}: opposite surface/locale smoke (${smokeSurface}/${smokeLocale}) verifies A download`,
      (smokeLocale === 'en' ? smokeLang.toLowerCase().startsWith('en') : smokeLang.toLowerCase().startsWith('zh'))
      && Boolean(storeId) && fileSha256(smokeZip) === verifiedA.zipSha256,
      { smokeLang, smokeUrl: smokeUrl.split('?')[0] })
    await smokePage.close().catch(() => {})

    // Verify original project bytes untouched
    record(`${group}: currentRevision stayed r0002 and source bytes stayed untouched`,
      readJson(join(projectDir, 'project.json')).currentRevision === 'r0002'
      && fileSha256(join(projectDir, 'revisions/r0002/scene.blend')) === r2BlendShaBefore
      && fileSha256(join(projectDir, 'revisions/r0002/scene-spec.json')) === r2SpecShaBefore
      && fileSha256(framePath) === frameSha)

    await browser.close(); browser = null
    await server.stop(); server = null

    // Fresh restarted Host process re-fetch A!
    const restartedA = restartRefetchA({
      group,
      storeRoot,
      workspaceRoot: hostWorkspaceRoot,
      projectId,
      exportIdA,
      expectedBytesA: verifiedA.zipBytes,
      expectedSha256A: verifiedA.zipSha256,
    })

    // Relocate B & edit light 1.1x & second independent Blender reopen
    const reopen = verifyRelocatedBReopen({
      group,
      kind,
      zipBPath: join(outDir, 'downloads', `${group}-B.zip`),
      extractDir: join(outDir, 'relocated', group),
      beforeBlendPath: join(projectDir, 'revisions/r0001/scene.blend'),
      expectedDimMm: updatedValue,
    })

    metrics[group] = {
      entry: `Chrome ${surface} (${locale})`,
      recipe: `${recipeId}@${recipeVersion}`,
      sharedCopyInputs: 1,
      successfulComposes: '2+1',
      landscapeRework: 0,
      manualInterventions: 0,
      retries: 0,
      waitMs,
      activeMs: Date.now() - startedAt - waitMs,
      totalMs: Date.now() - startedAt,
      consoleErrors: consoleErrors.length,
    }
    groupReports[group] = {
      entry: 'ui',
      surface,
      locale,
      projectId,
      revision: 'r0002',
      renderJobId,
      frameSha256: frameSha,
      v1,
      w,
      v2,
      packageA: { exportId: exportIdA, bytes: verifiedA.zipBytes, sha256: verifiedA.zipSha256, entries: verifiedA.entryCount, zipPath: join(outDir, 'downloads', `${group}-A.zip`), restartedRefetch: restartedA },
      packageB: { exportId: exportIdB, bytes: verifiedB.zipBytes, sha256: verifiedB.zipSha256, entries: verifiedB.entryCount, zipPath: join(outDir, 'downloads', `${group}-B.zip`) },
      crossRound: cross,
      reopen: {
        ok: reopen.editReport.ok && reopen.verifyReport.ok,
        beforeComparison: reopen.editReport.beforeComparison,
        lightEdit: reopen.editReport.lightEdit,
        verifyResaved: reopen.verifyReport.verifyResaved,
      },
      metrics: metrics[group],
    }
    saveJson(`traces/${group}-ui.json`, { surface, locale, consoleErrors, smokeSurface, smokeLocale, allPostsCount: allPosts.length })
  } finally {
    await smokePage?.close().catch(() => {})
    await browser?.close().catch(() => {})
    await server?.stop().catch(() => {})
  }
}

async function runLegacyUpgradeAndFaults() {
  console.log('\n══════ Running legacy-upgrade & fault matrix (isolated store) ══════')
  const storeRoot = join(outDir, 'stores', 'legacy-upgrade')
  const runtimeRoot = join(outDir, 'traces', 'legacy-runtime')
  const attachDir = join(outDir, 'traces', 'legacy-attachments')
  mkdirSync(storeRoot, { recursive: true })
  mkdirSync(runtimeRoot, { recursive: true })

  const ctx = await composeRealHostAndTools(storeRoot, runtimeRoot, attachDir)
  const studio = ctx.get('blenderStudio')
  const results = []
  try {
    // Seed a real lamp project using r0001 + r0002 via real Host & Blender? Use minimal spec + real sharp posters + verified still PNG
    const lampSpec = readJson(join(REPO_ROOT, 'deepblend/recipes/metal-lamp/scene-spec.json'))
    lampSpec.renderProfiles.preview = { ...lampSpec.renderProfiles.preview, resolution: [160, 120], samples: 2, maxSamplesBudget: 2 }
    lampSpec.renderProfiles.final = { ...lampSpec.renderProfiles.final, resolution: [240, 180], samples: 2, maxSamplesBudget: 2 }
    const created = await studio.createProject({ projectId: 'legacy-proj', title: 'Legacy Upgrade Fixture', sceneSpec: lampSpec, saveCheckpoint: true, renderPreview: true })
    const projectId = created.projectId
    const projectDir = join(storeRoot, 'projects', projectId)

    // Render a real still frame on r0001 so trusted poster is 100% real.
    const started = await studio.startFinalRender({ projectId, revision: 'r0001', cameraId: 'hero', frameStart: 1, frameEnd: 1, deliveryKind: 'still', stillPreset: 'still-2560x1440' })
    let job
    await waitFor('legacy still render r0001', async () => {
      const res = await studio.getJob({ projectId, jobId: started.jobId })
      job = res?.renderJob
      return ['completed', 'failed', 'cancelled'].includes(job?.status)
    }, 300_000, 500)
    assert.equal(job.status, 'completed')

    // Render a real preview on r0001 for wrong-source check.
    const previewRes = await studio.renderPreview({ projectId, revision: 'r0001', cameraId: 'hero', frame: 1, width: 320, height: 240, samples: 2 })
    const previewPath = previewRes.artifacts[0].path

    // Compose trusted-w and v1 (to be overwritten later)
    const trustedW = (await studio.composePoster({ projectId, revision: 'r0001', renderJobId: job.jobId, frame: 1, posterId: 'trusted-w', template: 'product-hero', sizePreset: 'poster-16x9', headline: 'Legacy W' })).poster
    const oldV1 = (await studio.composePoster({ projectId, revision: 'r0001', renderJobId: job.jobId, frame: 1, posterId: 'old-v1', template: 'product-hero', sizePreset: 'poster-3x4', headline: 'Old V1' })).poster
    const trialPreview = (await studio.composePoster({ projectId, revision: 'r0001', sourcePath: previewPath, posterId: 'trial-preview', template: 'product-hero', sizePreset: 'poster-3x4', headline: 'Preview Only' })).poster

    // Create a legacy-style full export (no posterSelection, no posterDigest) as our "old A ZIP"
    const storeIdentity = studio.editableSnapshots.storeIdentity
    const legacyA = await studio.exportEditableSnapshot({ projectId, revision: 'r0001', requestId: 'legacy-a-old', expectedStoreIdentity: storeIdentity, includePosters: true })
    let legacyStatus = legacyA
    await waitFor('legacy A export', async () => {
      legacyStatus = await studio.getEditableSnapshot({ projectId, exportId: legacyA.exportId })
      return ['ready', 'failed'].includes(legacyStatus.state)
    }, 120_000, 250)
    record('legacy: pre-upgrade-style full export succeeds', legacyStatus.state === 'ready')
    const legacyAPath = join(outDir, 'downloads', 'legacy-A.zip')
    const legacyAOpened = await studio.openEditableSnapshot({ projectId, exportId: legacyA.exportId, expectedStoreIdentity: storeIdentity })
    const legacyADownloaded = await streamToFile(legacyAOpened.stream, legacyAPath)
    results.push({ case: 'legacy-A-archive', sha256: legacyADownloaded.sha256, bytes: legacyADownloaded.bytes })

    // Helper for expected rejection codes (supports both sync throw and async failed plan status).
    async function expectReject(label, fn, expectedCode, activeStudio = studio) {
      let code = null
      let message = null
      let planFrozen = null
      try {
        const res = await fn()
        if (res?.exportId) {
          let st = res
          await waitFor(`fault status ${label}`, async () => {
            st = await activeStudio.getEditableSnapshot({ projectId, exportId: res.exportId })
            return ['ready', 'failed', 'cancelled'].includes(st.state)
          }, 60000, 200)
          if (st.state === 'failed') {
            code = st.error?.code ?? null
            message = st.error?.message ?? null
            planFrozen = st.planFrozen ?? null
          } else {
            code = `UNEXPECTED_${st.state.toUpperCase()}`
          }
        } else {
          code = 'UNEXPECTED_SUCCESS'
        }
      } catch (error) {
        code = error?.code ?? null
        message = error?.message ?? null
      }
      record(`legacy fault: ${label} -> ${expectedCode}`, code === expectedCode, { got: code, planFrozen, message })
      results.push({ case: label, expectedCode, actualCode: code, planFrozen, message })
    }

    // 1. Trusted old poster can still be selected!
    const trustedExport = await studio.exportEditableSnapshot({
      projectId, revision: 'r0001', requestId: 'legacy-trusted-only', expectedStoreIdentity: storeIdentity,
      posterSelection: [{ posterId: trustedW.posterId, specDigest: trustedW.specDigest, sha256: trustedW.sha256 }],
    })
    let trustedStatus = trustedExport
    await waitFor('legacy trusted export', async () => {
      trustedStatus = await studio.getEditableSnapshot({ projectId, exportId: trustedExport.exportId })
      return ['ready', 'failed'].includes(trustedStatus.state)
    }, 60000, 250)
    record('legacy: trusted old still poster remains selectable', trustedStatus.state === 'ready', trustedStatus.error ?? trustedStatus.includedPosters?.length)

    // 2. Preview-sourced poster rejected -> SNAPSHOT_UNVERIFIED_SOURCE
    await expectReject('preview-source', () => studio.exportEditableSnapshot({
      projectId, revision: 'r0001', requestId: 'legacy-preview-reject', expectedStoreIdentity: storeIdentity,
      posterSelection: [{ posterId: trialPreview.posterId, specDigest: trialPreview.specDigest, sha256: trialPreview.sha256 }],
    }), 'SNAPSHOT_UNVERIFIED_SOURCE')

    // 3. Wrong expectedStoreIdentity rejected -> SNAPSHOT_STORE_CHANGED
    await expectReject('wrong-store-identity', () => studio.exportEditableSnapshot({
      projectId, revision: 'r0001', requestId: 'legacy-wrong-store', expectedStoreIdentity: '0'.repeat(64),
      posterSelection: [{ posterId: trustedW.posterId, specDigest: trustedW.specDigest, sha256: trustedW.sha256 }],
    }), 'SNAPSHOT_STORE_CHANGED')

    // 4. Overwrite old-v1 -> old single-image digest lookup returns POSTER_NOT_FOUND, old A ZIP intact!
    await studio.composePoster({ projectId, revision: 'r0001', renderJobId: job.jobId, frame: 1, posterId: 'old-v1', template: 'product-hero', sizePreset: 'poster-3x4', headline: 'Overwritten V1' })
    await expectReject('overwritten-single-poster-link', () => studio.openPoster({
      projectId, posterId: 'old-v1', revision: 'r0001', sha256: oldV1.sha256, expectedStoreIdentity: storeIdentity,
    }), 'POSTER_NOT_FOUND')
    const reopenedLegacyA = await studio.openEditableSnapshot({ projectId, exportId: legacyA.exportId, expectedStoreIdentity: storeIdentity })
    const recheckA = await streamToFile(reopenedLegacyA.stream, join(outDir, 'downloads', 'legacy-A-recheck.zip'))
    record('legacy: old A ZIP stream SHA-256 unchanged after overwriting old-v1', recheckA.sha256 === legacyADownloaded.sha256)

    // 5. Inject wrong-path & missing-job & corrupted-spec & changed-png in isolated clone of projectDir
    const cloneFault = async (name, mutateFn, targetPosterId, expectedCode, expectedSpecDigest, expectedPngSha) => {
      const faultStore = join(outDir, 'stores', `fault-${name}`)
      cpSync(storeRoot, faultStore, { recursive: true })
      const faultRuntime = join(outDir, 'traces', `fault-${name}-runtime`)
      mkdirSync(faultRuntime, { recursive: true })
      const fDir = join(faultStore, 'projects', projectId)
      mutateFn(fDir)
      const fCtx = await composeRealHostAndTools(faultStore, faultRuntime, join(outDir, 'traces', `fault-${name}-attach`))
      try {
        const fStudio = fCtx.get('blenderStudio')
        const fId = fStudio.editableSnapshots.storeIdentity
        const resolvedSpecDigest = typeof expectedSpecDigest === 'function' ? expectedSpecDigest(fDir) : expectedSpecDigest
        await expectReject(name, () => fStudio.exportEditableSnapshot({
          projectId, revision: 'r0001', requestId: `fault-${name}`, expectedStoreIdentity: fId,
          posterSelection: [{ posterId: targetPosterId, specDigest: resolvedSpecDigest, sha256: expectedPngSha }],
        }), expectedCode, fStudio)
      } finally {
        await fCtx.fiber?.dispose?.().catch(() => {})
      }
    }

    const posterDir = dir => join(dir, 'revisions/r0001/posters')
    const writeSpecAndManifest = (dir, posterId, mutator) => {
      const sp = join(posterDir(dir), `${posterId}.json`)
      const spec = readJson(sp)
      mutator(spec)
      writeFileSync(sp, JSON.stringify(spec, null, 2) + '\n')
    }

    await cloneFault('changed-png', dir => {
      writeFileSync(join(posterDir(dir), 'trusted-w.png'), Buffer.from('corrupted-png-bytes'))
    }, trustedW.posterId, 'SNAPSHOT_SOURCE_CHANGED', trustedW.specDigest, trustedW.sha256)

    await cloneFault('wrong-path', dir => {
      const specPath = join(posterDir(dir), 'trusted-w.json')
      const spec = readJson(specPath)
      spec.source.path = 'revisions/r0000/renders/render-9999/frames/frame_0001.png'
      writeFileSync(specPath, JSON.stringify(spec, null, 2) + '\n')
      // Update manifest only? Leaving manifest mismatched triggers SNAPSHOT_METADATA_INVALID; test both!
    }, trustedW.posterId, 'SNAPSHOT_METADATA_INVALID', trustedW.specDigest, trustedW.sha256)

    await cloneFault('changed-spec-corrupt-manifest', dir => {
      writeFileSync(join(posterDir(dir), 'poster-manifest.json'), '{not-valid-json')
    }, trustedW.posterId, 'SNAPSHOT_METADATA_INVALID', trustedW.specDigest, trustedW.sha256)

    await cloneFault('changed-job-binding', dir => {
      const jobPath = join(dir, 'renders', job.jobId, 'job.json')
      const j = readJson(jobPath)
      j.delivery.verified = false
      writeFileSync(jobPath, JSON.stringify(j, null, 2) + '\n')
    }, trustedW.posterId, 'SNAPSHOT_UNVERIFIED_SOURCE', trustedW.specDigest, trustedW.sha256)

    // Aligned mutated spec with OLD digest -> SNAPSHOT_SOURCE_CHANGED (spec drift caught!)
    await cloneFault('wrong-path-stale-digest', dir => {
      const specPath = join(posterDir(dir), 'trusted-w.json')
      const spec = readJson(specPath)
      spec.source.path = 'renders/render-9999/frames/frame_0001.png'
      writeFileSync(specPath, JSON.stringify(spec, null, 2) + '\n')
      const pmPath = join(posterDir(dir), 'poster-manifest.json')
      const pm = readJson(pmPath)
      const entry = pm.posters.find(p => p.posterId === 'trusted-w')
      if (entry) entry.source.path = 'renders/render-9999/frames/frame_0001.png'
      writeFileSync(pmPath, JSON.stringify(pm, null, 2) + '\n')
    }, trustedW.posterId, 'SNAPSHOT_SOURCE_CHANGED', trustedW.specDigest, trustedW.sha256)

    // Real wrong-path poster whose manifest entry and requested specDigest match the forged path (simulating legacy pre-fix bad poster)
    await cloneFault('wrong-path-aligned-manifest', dir => {
      const specPath = join(posterDir(dir), 'trusted-w.json')
      const spec = readJson(specPath)
      spec.source.path = 'renders/render-9999/frames/frame_0001.png'
      writeFileSync(specPath, JSON.stringify(spec, null, 2) + '\n')
      const pmPath = join(posterDir(dir), 'poster-manifest.json')
      const pm = readJson(pmPath)
      const entry = pm.posters.find(p => p.posterId === 'trusted-w')
      if (entry) entry.source.path = 'renders/render-9999/frames/frame_0001.png'
      writeFileSync(pmPath, JSON.stringify(pm, null, 2) + '\n')
    }, trustedW.posterId, 'SNAPSHOT_UNVERIFIED_SOURCE', dir => posterSpecDigest(readJson(join(posterDir(dir), 'trusted-w.json'))), trustedW.sha256)

    // Verify full export (includePosters: true) still succeeds on project with preview-source poster (documented contract!)
    const fullAfter = await studio.exportEditableSnapshot({ projectId, revision: 'r0001', requestId: 'legacy-full-after', expectedStoreIdentity: storeIdentity, includePosters: true })
    let fullAfterStatus = fullAfter
    await waitFor('legacy full export after overwrite', async () => {
      fullAfterStatus = await studio.getEditableSnapshot({ projectId, exportId: fullAfter.exportId })
      return ['ready', 'failed'].includes(fullAfterStatus.state)
    }, 60000, 250)
    record('legacy: full includePosters:true export still succeeds (includes old/preview drafts per documented contract)', fullAfterStatus.state === 'ready')

    // Avoid unused warning
    void writeSpecAndManifest
    legacyReport = { passed: true, projectId, oldAZipSha256: legacyADownloaded.sha256, faultResults: results, scope: 'Isolated Host + real Blender r0001 still + fault injection for pre-v0.42 legacy cases' }
  } finally {
    await ctx.fiber?.dispose?.().catch(() => {})
  }
}

const envInfo = captureEnvironment()
console.log(`DeepBlend v0.42 PR 4 acceptance output: ${outDir}`)
console.log(`Git HEAD: ${envInfo.gitHead} | Blender: ${envInfo.blenderVersion} | Node: ${envInfo.node} | DSH: ${envInfo.dsh}`)

const GROUP_DEFS = [
  {
    group: 'lamp-dsh', kind: 'lamp', entry: 'dsh',
    recipeId: 'deepblend.metal-lamp', recipeVersion: '2.3.0',
    initialParamKey: 'shade-diameter-mm', initialValue: 230, updatedValue: 220,
    sharedHeadline: '暖光', revisedHeadline: '夜读',
  },
  {
    group: 'lamp-ui', kind: 'lamp', entry: 'ui', surface: 'standalone', locale: 'zh',
    recipeId: 'deepblend.metal-lamp', recipeVersion: '2.3.0',
    initialParamKey: 'shade-diameter-mm', initialValue: 230, updatedValue: 220,
    sharedHeadline: '暖光', revisedHeadline: '夜读',
  },
  {
    group: 'speaker-dsh', kind: 'speaker', entry: 'dsh',
    recipeId: 'deepblend.modular-speaker', recipeVersion: '2.2.0',
    initialParamKey: 'cabinet-width-mm', initialValue: 264, updatedValue: 300,
    sharedHeadline: 'Studio Sound', revisedHeadline: 'Room Sound',
  },
  {
    group: 'speaker-ui', kind: 'speaker', entry: 'ui', surface: 'console', locale: 'en',
    recipeId: 'deepblend.modular-speaker', recipeVersion: '2.2.0',
    initialParamKey: 'cabinet-width-mm', initialValue: 264, updatedValue: 300,
    sharedHeadline: 'Studio Sound', revisedHeadline: 'Room Sound',
  },
]

try {
  for (const spec of GROUP_DEFS) {
    if (!requestedGroups.includes(spec.group)) continue
    if (spec.entry === 'dsh') await runDshGroup(spec)
    else await runUiGroup(spec)
  }
  if (!skipLegacy) await runLegacyUpgradeAndFaults()

  const missingGroups = ALL_GROUPS.filter(g => !groupReports[g])
  if (missingGroups.length > 0) throw new Error(`Incomplete matrix: missing groups ${missingGroups.join(', ')}`)
  if (!legacyReport) throw new Error('Incomplete acceptance: legacy upgrade & fault matrix was skipped')
} catch (error) {
  failure = error
  console.error(error.stack || String(error))
} finally {
  const passed = checks.filter(c => c.ok).length
  const summary = {
    passed: !failure && passed === checks.length && ALL_GROUPS.every(g => Boolean(groupReports[g])) && Boolean(legacyReport),
    outDir,
    environment: envInfo,
    checksPassed: passed,
    checksTotal: checks.length,
    failedChecks: checks.filter(c => !c.ok),
    error: failure ? (failure.stack || String(failure)) : null,
    groups: groupReports,
    controls: controlReports,
    metrics,
    legacy: legacyReport,
  }
  saveJson('summary.json', summary)
  console.log(`\nSelected poster delivery acceptance: ${passed}/${checks.length} checks passed; groups=${Object.keys(groupReports).length}/4; legacy=${legacyReport ? 'done' : 'missing'}`)
  console.log(`Evidence directory: ${outDir}`)
  if (!summary.passed) process.exitCode = 1
}
