#!/usr/bin/env node
/** Real fixed-view inspection UI. Generates isolated beauty/clay artifacts from a
 * public recipe and verifies they never replace the saved scene/product preview.
 * No model calls. No quality-pass claim. All outputs live in a fresh directory.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync, copyFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { decodePng } from '@deepblend/dsh-blender-contracts'
import { Browser } from '../../tools/browser-driver.mjs'
import { revealWorkbenchControl, clickWorkbenchControl } from './workbench-navigation.mjs'
import { REPO_ROOT, startWeb, storePatch, dismissFirstRunDialogs, fetchFromWebServer as fetch } from '../../tools/dsh-web-harness.mjs'
const directory = resolve(process.env.DEEPBLEND_E2E_ARTIFACTS || join(REPO_ROOT, '.deepblend/quality', `inspection-ui-${new Date().toISOString().replace(/[:.]/g, '-')}`))
if (existsSync(directory)) throw new Error(`Evidence directory already exists: ${directory}`)
mkdirSync(directory, { recursive: true })
const root = join(directory, 'store'), projectId = 'inspection-ui', results = [], startedAt = new Date().toISOString()
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const path = (...parts) => join(root, 'projects', projectId, ...parts)
const read = (...parts) => JSON.parse(readFileSync(path(...parts)))
const json = (name, value) => writeFileSync(join(directory, name), JSON.stringify(value, null, 2) + '\n')
function check(name, ok, detail) { results.push({ name, ok, ...(detail === undefined ? {} : { detail }) }); console.log(`[${ok ? 'PASS' : 'FAIL'}] ${name}${detail === undefined ? '' : ` — ${JSON.stringify(detail)}`}`); if (!ok) throw new Error(name) }
const sceneSpec = JSON.parse(readFileSync(join(REPO_ROOT, 'deepblend/recipes/glass-ceramic/scene-spec.json')))
sceneSpec.project.id = projectId; sceneSpec.project.title = 'Fixed-view inspections'
sceneSpec.renderProfiles.preview = { ...sceneSpec.renderProfiles.preview, resolution: [256, 192], samples: 8, maxSamplesBudget: 8 }
const field = name => `[data-field="inspection-${name}"]`
let server, browser, page, base, url, shutdown, heldProductImage, outcome = 'failed', originals = {}, artifacts = []
async function select(name, value) { await page.evaluate(`(() => {const el=document.querySelector(${JSON.stringify(field(name))});if(!el)throw Error('missing inspection field');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(el,${JSON.stringify(value)});el.dispatchEvent(new Event('input',{bubbles:true}));})()`) }
async function previewList() { const response = await fetch(`${base}/deepblend/projects/${projectId}/previews`); if (!response.ok) throw Error(await response.text()); return (await response.json()).previews }
async function firstInspectionClick() {
  const paused = await heldProductImage.promise
  const before = await page.evaluate(`(() => {
    const button=document.querySelector('[data-action="inspection-render"]'),image=document.querySelector('[data-compare="current"] img');
    button.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'});
    const rect=element=>{const r=element.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height}};
    return {button:rect(button),image:rect(image),decoded:image.complete&&image.naturalWidth>0};
  })()`)
  await page.send('Fetch.continueRequest', { requestId: paused.requestId })
  await page.send('Fetch.disable')
  const after = await page.evaluate(`(async () => {
    const image=document.querySelector('[data-compare="current"] img');await image.decode();
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    const rect=element=>{const r=element.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height}};
    return {button:rect(document.querySelector('[data-action="inspection-render"]')),image:rect(image),natural:[image.naturalWidth,image.naturalHeight]};
  })()`)
  // Keep the first measured position: retrying or re-aiming would hide a shift.
  const x = before.button.x + before.button.width / 2, y = before.button.y + before.button.height / 2
  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, buttons: 0 })
  for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: 1, clickCount: 1 })
  const observed = await page.evaluate('({events:window.__inspectionEvents,requests:window.__inspectionRequests})')
  const evidence = { before, after, x, y, ...observed }; json('first-inspection-click.json', evidence)
  const stable = ['button', 'image'].every(key => ['x', 'y', 'width', 'height'].every(axis => Math.abs(before[key][axis] - after[key][axis]) < .1))
  const pointer = observed.events.filter(event => event.type === 'click').at(-1)
  check('loading the measured product PNG preserves its size and the first inspection pointer target', !before.decoded && stable
    && before.image.width === 256 && before.image.height === 192 && pointer?.action === 'inspection-render'
    && observed.requests.filter(request => request.method === 'POST' && request.url.endsWith('/preview')).length === 1, evidence)
  return { via: 'pointer' }
}
async function checkPreviewScaling() {
  const measurements = []
  try {
    for (const [width, height] of [[1440, 1000], [240, 900], [1440, 380]]) {
      await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
      measurements.push(await page.evaluate(`(async()=>{
        await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
        const image=document.querySelector('[data-compare="current"] img'),rect=image.getBoundingClientRect(),parent=image.parentElement,style=getComputedStyle(parent);
        return {viewport:[innerWidth,innerHeight],natural:[image.naturalWidth,image.naturalHeight],actual:[rect.width,rect.height],availableWidth:parent.clientWidth-parseFloat(style.paddingLeft)-parseFloat(style.paddingRight),availableHeight:parent.clientHeight-parseFloat(style.paddingTop)-parseFloat(style.paddingBottom)};
      })()`))
    }
  } finally { await page.send('Emulation.clearDeviceMetricsOverride') }
  json('product-preview-scaling.json', measurements)
  check('current preview keeps its original size or scales proportionally to narrow and short viewports', measurements.every(row => {
    const scale = Math.min(1, row.availableWidth / row.natural[0], row.availableHeight / row.natural[1], (row.viewport[1] - 300) / row.natural[1])
    return row.actual.every((value, index) => Math.abs(value - row.natural[index] * scale) < .1)
  }), measurements)
}
async function inspect(mode, cameraId, frame) {
  await select('mode', mode); await select('cameraId', cameraId); await page.fill(field('frame'), String(frame)); await page.fill(field('samples'), '8')
  const count = artifacts.length, clicked = count === 0 ? await firstInspectionClick() : await page.click('[data-action="inspection-render"]')
  await page.waitFor(`document.querySelectorAll('[data-inspection-artifact]').length===${count + 1} && !document.querySelector('[data-action="inspection-cancel"]')`, 180000)
  const current = (await previewList()).revisions.find(revision => revision.revision === 'r0001'), added = current.diagnostics.filter(item => !artifacts.some(existing => existing.path === item.path))
  if (added.length !== 1) throw Error(`Expected one newly published diagnostic; found ${added.length}`)
  const artifact = added[0]
  check(`${mode} ${cameraId}@${frame}: actual artifact identity matches the selected source`, clicked.via === 'pointer' && artifact.kind === 'diagnostic' && artifact.mode === mode && artifact.sourceRevision === 'r0001' && artifact.cameraId === cameraId && artifact.frame === frame && artifact.sha256 === sha(readFileSync(path(artifact.path))), artifact)
  await page.waitFor(`Array.from(document.querySelectorAll('[data-inspection-image]')).every(image=>image.complete&&image.naturalWidth>0)`, 30000)
  copyFileSync(path(artifact.path), join(directory, `${mode}-${cameraId}-${frame}.png`)); artifacts.push(artifact)
  check(`${mode} inspection does not move the project revision`, read('project.json').currentRevision === 'r0001')
  if (count === 0) await checkPreviewScaling()
  return artifact
}
try {
  const blenderPath = process.env.DEEPBLEND_BLENDER_PATH ?? join(REPO_ROOT, '.tools/Blender.app/Contents/MacOS/Blender')
  if (!existsSync(blenderPath)) throw new Error(`Set DEEPBLEND_BLENDER_PATH; Blender not found at ${blenderPath}`)
  const rows = JSON.parse(await storePatch(root)); rows.find(row => row.id === 'deepblend-blender-runtime').config.blenderPath = blenderPath
  rows.find(row => row.id === 'deepblend-blender-host').config.maxPreviewSamples = 8
  server = await startWeb({ workspacePath: REPO_ROOT, patch: JSON.stringify(rows), keepHome: false }); base = `http://127.0.0.1:${server.port}`; url = `${base}/deepblend/workbench`
  json('server-info.json', { root, url, port: server.port })
  const created = await fetch(`${base}/deepblend/projects`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ projectId, title: sceneSpec.project.title, sceneSpec, renderPreview: true }), signal: AbortSignal.timeout(180000) })
  if (!created.ok) throw new Error(`Fixture creation ${created.status}: ${await created.text()}`)
  const before = (await previewList()).revisions.find(revision => revision.revision === 'r0001'), product = before.previews.at(-1)
  originals = Object.fromEntries(['revisions/r0001/scene-spec.json', 'revisions/r0001/scene.blend', product.path].map(file => [file, sha(readFileSync(path(file)))]))
  copyFileSync(path(product.path), join(directory, 'original-product-preview.png')); json('original-previews.json', before)
  browser = await Browser.launch({ args: ['--window-size=1440,1000'] }); page = await browser.newPage()
  // Verify selectable, successfully mounted product/dev presets before the
  // standalone workbench. This exercises directory discovery and declarations.
  await page.goto(server.url); await dismissFirstRunDialogs(page)
  if (process.env.DEEPBLEND_DSH_COMPAT_VERSION === '0.2.2-rc.5') {
    // The latest Harness hides broken presets in the picker. Its roster also
    // carries the activation problem, which a screenshot cannot show there.
    const method = 'agentPresets/list'
    const message = { type: 'client-request', rpcId: randomUUID(), method, payload: { args: {} } }
    const result = await page.evaluate(`(async () => {
      const response = await fetch('/api/${method}', {
        method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(15000),
        body: ${JSON.stringify(JSON.stringify(message))},
      });
      return { status: response.status, roster: await response.json().catch(() => null) };
    })()`)
    json('harness-preset-roster.json', result)
    const presets = result.roster?.result?.value?.presets
    check('the current Harness registry activates both shipped DeepBlend presets',
      result.status === 200 && result.roster?.result?.ok === true && Array.isArray(presets)
      && ['deepblend', 'deepblend-dev'].every(id => presets.some(preset => preset.id === id && preset.broken === undefined)),
      Array.isArray(presets) ? presets.map(({ id, broken }) => ({ id, broken })) : { status: result.status })
  }
  await page.waitFor(`[...document.querySelectorAll('button')].some(b => /^(标准模式|Standard mode)$/.test(b.textContent.trim()))`, 30000)
  await page.evaluate(`(() => {
    const b=[...document.querySelectorAll('button')].find(b=>/^(标准模式|Standard mode)$/.test(b.textContent.trim()));
    b.setAttribute('data-db-test-preset-trigger','')
  })()`)
  check('preset selection is reachable by a real pointer', (await page.click('[data-db-test-preset-trigger]')).via === 'pointer')
  const names = ['deepblend', 'deepblend-dev'].map(id => readFileSync(join(REPO_ROOT, 'deepblend/presets', id, 'preset.yml'), 'utf8').match(/^name:\s*(.+)$/m)[1].trim())
  for (const name of names) {
    await page.waitFor(`[...document.querySelectorAll('[role=menuitem]')].some(b=>b.textContent.trim().startsWith(${JSON.stringify(name)}))`, 20000)
    check(`the shipped ${name} preset is selectable rather than broken`, true)
  }
  await page.evaluate(`(() => {
    const b=[...document.querySelectorAll('[role=menuitem]')].find(b=>b.textContent.trim().startsWith(${JSON.stringify(names[0])}));b.setAttribute('data-db-test-product-preset','')
  })()`)
  check('the product mode is selected by a real pointer', (await page.click('[data-db-test-product-preset]')).via === 'pointer')
  await page.waitFor(`[...document.querySelectorAll('button')].some(b=>b.textContent.trim()===${JSON.stringify(names[0])})`, 20000)
  heldProductImage = page._waitForEvent('Fetch.requestPaused'); heldProductImage.promise.catch(() => {})
  await page.send('Fetch.enable', { patterns: [{ urlPattern: `*/deepblend/artifacts/${projectId}/${product.path}*`, requestStage: 'Response' }] })
  await page.addInitScript(`window.__inspectionRequests=[];window.__inspectionEvents=[];
    for(const type of ['pointerdown','pointerup','click'])document.addEventListener(type,event=>window.__inspectionEvents.push({type,at:performance.now(),action:event.target.closest?.('[data-action]')?.dataset.action||null,tag:event.target.tagName,x:event.clientX,y:event.clientY}),true);
    const original=window.fetch;window.fetch=(input,init)=>{let body;try{body=typeof init?.body==='string'?JSON.parse(init.body):undefined}catch{};
      const row={url:String(input),method:init?.method||'GET',body,startedAt:Date.now()};window.__inspectionRequests.push(row);
      return original(input,init).then(response=>{row.status=response.status;row.finishedAt=Date.now();return response},error=>{row.error=String(error);row.finishedAt=Date.now();throw error})}`)
  await page.goto(url); await page.waitFor('document.querySelector("[data-lighttable-revision=r0001]")!==null', 45000)
  await clickWorkbenchControl(page, '[data-action="guide-form"]'); await page.waitFor('document.querySelector("[data-inspection-panel]")!==null')
  check('the creation guide opens clay controls with correct native selection and no write', await page.evaluate('document.querySelector("[data-field=inspection-mode]").value==="clay" && window.__inspectionRequests.every(request=>request.method!=="POST")'))
  check('the guide and gray-mode note do not claim quality approval', (await page.text('[data-creation-guide]')).includes('不会自动提交') && (await page.text('[data-inspection-panel]')).includes('不证明壁厚'))
  const beauty = await inspect('beauty', 'hero', 24), clay = await inspect('clay', 'hero', 24)
  check('beauty and clay carry the same measured camera, frame and render settings', beauty.frame === clay.frame && beauty.cameraId === clay.cameraId && isDeepStrictEqual(beauty.cameraFacts, clay.cameraFacts) && isDeepStrictEqual(beauty.renderConfig, clay.renderConfig), { beauty: beauty.renderConfig, clay: clay.renderConfig })
  const a = decodePng(readFileSync(path(beauty.path))), b = decodePng(readFileSync(path(clay.path))); let changedPixels = 0
  for (let index = 0; index < a.data.length; index += 4) if ([0, 1, 2].some(channel => a.data[index + channel] !== b.data[index + channel])) changedPixels++
  check('neutral clay changes actual pixels while keeping dimensions', a.width === b.width && a.height === b.height && changedPixels > 0, { changedPixels })
  await inspect('clay', 'detail', 48)
  const after = (await previewList()).revisions.find(revision => revision.revision === 'r0001')
  check('inspection adds only diagnostic artifacts and preserves ordinary previews/contact sheets', after.diagnostics.length === 3 && isDeepStrictEqual(after.previews, before.previews) && isDeepStrictEqual(after.contactSheets, before.contactSheets))
  check('the latest product image still points to the original beauty preview', await page.evaluate(`document.querySelector('[data-compare="current"] img')?.dataset.artifact===${JSON.stringify(product.path)}`))
  check('saved SceneSpec, source checkpoint and original product PNG remain byte-identical', Object.entries(originals).every(([file, hash]) => sha(readFileSync(path(file))) === hash))
  await page.evaluate('document.querySelector("[data-inspection-artifact]").scrollIntoView({block:"start"})'); await page.screenshot(join(directory, '01-independent-inspections.png'))
  json('requests-before-refresh.json', await page.evaluate('window.__inspectionRequests'))
  await page.reload(); await page.waitFor('document.querySelector("[data-lighttable-revision=r0001]")!==null', 45000); await page.click('[data-view-tab="preview"]'); await revealWorkbenchControl(page, '[data-action="inspection-render"]'); await page.waitFor('document.querySelectorAll("[data-inspection-artifact]").length===3 && Array.from(document.querySelectorAll("[data-inspection-image]")).every(image=>image.naturalWidth>0)', 30000)
  check('refresh restores all actual diagnostic artifacts without a new render', await page.evaluate('window.__inspectionRequests.every(request=>request.method!=="POST")'))
  await clickWorkbenchControl(page, '[data-action="guide-goal"]'); await page.fill('[data-field="brief-goal"]', 'Unsaved inspection guard')
  await clickWorkbenchControl(page, '[data-action="guide-form"]')
  check('unsaved goal blocks inspection instead of silently ignoring the draft', await page.evaluate('document.querySelector("[data-action=inspection-render]").disabled'))
  await clickWorkbenchControl(page, '[data-action="guide-goal"]'); await page.click('[data-action="brief-reset"]'); await clickWorkbenchControl(page, '[data-action="guide-detail"]')
  await select('cameraId', 'detail'); await page.fill(field('frame'), '48')
  check('the details guide keeps the chosen camera/frame and leaves execution explicit', await page.evaluate('document.querySelector("[data-field=inspection-mode]").value==="beauty" && document.querySelector("[data-field=inspection-cameraId]").value==="detail" && document.querySelector("[data-field=inspection-frame]").value==="48"'))
  const peer = await fetch(`${base}/deepblend/projects/${projectId}/patch`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ patch: { projectId, baseRevision: 'r0001', saveCheckpoint: true, renderPreview: false, operations: [{ op: 'project.brief.set', goal: 'An explicit newer goal.', referenceImages: [] }] } }), signal: AbortSignal.timeout(180000) })
  if (!peer.ok) throw Error(await peer.text())
  await page.waitFor('document.querySelector("[data-inspection-panel]").dataset.inspectionSourceRevision==="r0002"', 30000)
  check('a newer revision does not overwrite inspection camera/frame inputs', await page.evaluate('document.querySelector("[data-field=inspection-cameraId]").value==="detail" && document.querySelector("[data-field=inspection-frame]").value==="48"'))
  await select('revision', 'r0001'); check('old inspection images keep their historical revision labels', await page.evaluate('Array.from(document.querySelectorAll("[data-inspection-artifact]")).every(card=>card.dataset.inspectionRevision==="r0001")') && (await page.text('[data-inspection-panel]')).includes('历史版本 r0001'))
  await select('mode', 'clay'); await page.click('[data-action="inspection-render"]'); await page.waitFor('document.querySelector("[data-action=inspection-cancel]")!==null'); await page.click('[data-action="inspection-cancel"]')
  await page.waitFor('document.querySelector("[data-inspection-error]")?.textContent.includes("取消")', 30000)
  check('browser cancellation remains an error result and creates no new diagnostic publication', (await previewList()).revisions.find(revision => revision.revision === 'r0002').diagnostics.length === 0 && await page.evaluate('document.querySelector("[data-inspection-result]")===null'))
  await page.evaluate('document.querySelector("[data-inspection-panel]").scrollIntoView({block:"start"})'); await page.screenshot(join(directory, '02-history-and-cancel.png'))
  check('the original saved scene/checkpoint/preview still remain unchanged after history and cancellation', Object.entries(originals).every(([file, hash]) => sha(readFileSync(path(file))) === hash))
  const requests = [...JSON.parse(readFileSync(join(directory, 'requests-before-refresh.json'))), ...await page.evaluate('window.__inspectionRequests')]
  check('all inspection writes pin revision/mode/camera/frame, without patches, final renders or model calls', requests.filter(request => request.method === 'POST').every(request => request.url.endsWith('/preview') && request.body.revision && ['beauty', 'clay'].includes(request.body.mode) && request.body.views.length === 1 && Number.isInteger(request.body.views[0].frame)))
  const nativeFiles = Object.fromEntries(['scene-spec.json', 'scene.blend', 'revision-manifest.json'].map(name =>
    [`revisions/r0002/${name}`, sha(readFileSync(path('revisions/r0002', name)))]))
  await page.click('[data-view-tab="scene"]'); await revealWorkbenchControl(page, '[data-action="select-entity:bottle"]'); await page.click('[data-action="select-entity:bottle"]')
  await page.waitFor('document.querySelector("[data-action=geometry-measure]")!==null')
  const nativeStart = Date.now()
  check('native dimensions start only through an explicit pointer click', (await page.click('[data-action="geometry-measure"]')).via === 'pointer')
  await page.waitFor('document.querySelector("[data-native-spans]")!==null', 60000)
  check('real native dimensions display their saved revision and explicit frame', await page.evaluate(`(()=>{
    const result=document.querySelector('[data-measured-revision]');return result?.dataset.measuredRevision==='r0002'&&result.dataset.measuredFrame==='1'
      &&document.querySelector('[data-native-spans]').textContent.includes('mm');})()`))
  const nativeRequests = await page.evaluate('window.__inspectionRequests.filter(request=>request.url.includes("geometryEntityId="))')
  check('one native inspection uses a GET and preserves every saved source file', nativeRequests.length === 1 && nativeRequests[0].method === 'GET'
    && Object.entries(nativeFiles).every(([file, hash]) => sha(readFileSync(path(file))) === hash))
  await page.evaluate('document.querySelector("[data-native-geometry]").scrollIntoView({block:"center"})')
  await page.screenshot(join(directory, '03-native-dimensions.png'))
  await page.fill('[data-field="geometry-frame"]', '24')
  check('changing native frame retires dimensions without implicitly measuring again', await page.evaluate('document.querySelector("[data-native-spans]")===null && window.__inspectionRequests.filter(request=>request.url.includes("geometryEntityId=")).length===1'))
  json('native-measurement.json', { elapsedMs: Date.now() - nativeStart, revision: 'r0002', entityId: 'bottle', frame: 1, requests: nativeRequests, protectedFiles: nativeFiles })
  json('requests.json', requests); json('artifacts.json', artifacts); outcome = 'passed'
} catch (error) { console.error(error); results.push({ name: 'unexpected failure', ok: false, detail: error.stack || String(error) }); if (page) await page.screenshot(join(directory, 'failure.png')).catch(() => {}) }
finally {
  heldProductImage?.cancel()
  if (page) {
    try { json('browser-state-before-close.json', { dom: await page.evaluate('document.documentElement.outerHTML'), requests: await page.evaluate('window.__inspectionRequests'), events: await page.evaluate('window.__inspectionEvents'), console: page.consoleLog }) }
    catch (error) { json('browser-state-capture-error.json', { message: String(error) }) }
  }
  for (const [name, close] of [['browser', () => browser?.close()], ['server', () => server?.stop()]]) {
    try { const result = await close(); if (name === 'server') shutdown = result } catch (error) { outcome = 'failed'; results.push({ name: `${name} shutdown`, ok: false, detail: String(error) }) }
  }
  if (server) writeFileSync(join(directory, 'server.log'), server.output.join('').replace(/token=[A-Za-z0-9_-]+/g, 'token=[redacted]'))
  json('process-exit.json', { server: server ? { pid: server.child.pid, exitCode: server.child.exitCode, signalCode: server.child.signalCode } : null,
    browser: browser ? { pid: browser.child.pid, exitCode: browser.child.exitCode, signalCode: browser.child.signalCode } : null })
  const report = { startedAt, completedAt: new Date().toISOString(), outcome, directory, root, url, projectId, shutdown, originals, artifacts, results, passed: results.filter(result => result.ok).length, total: results.length,
    scope: 'Real browser and isolated inspection render evidence; no online model calls, no aesthetic approval, no claim that clay proves thickness or manifold geometry. Cancellation covers browser/HTTP behavior; provider process cleanup has separate integration coverage.' }
  json('results.json', report); console.log(`Inspection UI: ${report.passed}/${report.total}; ${directory}`)
}
if (outcome !== 'passed') process.exitCode = 1
