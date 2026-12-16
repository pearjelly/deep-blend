#!/usr/bin/env node
import {lampAssemblyBindings} from '../../packages/deepblend/contracts/lib/lamp-assembly-repair.js'
/** Package the native benchmark's exact source and preview with distinct finish controls. */
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync} from 'node:fs'
import {resolve,join} from 'node:path'
import {createHash} from 'node:crypto'
import {recipeCapabilitiesForScene,validateRecipePackage,instantiateRecipe} from '../../packages/deepblend/contracts/lib/recipe.js'
import {canonicalStringify} from '../../packages/deepblend/contracts/lib/canonical.js'
import {compileSceneSpec} from '../../packages/deepblend/contracts/lib/scene-spec.js'
const root=resolve(import.meta.dirname,'../..'),target=join(root,'deepblend/recipes/metal-lamp')
const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
const pinnedPreviewSha='e363d81213a5eb42fb61e0b4163fc0bb1300b916cbf1b8b7490e16d4903d9a77'
let sceneBytes=readFileSync(join(root,'deepblend/benchmarks/metal-lamp/scene-spec.json'))
const nativePreviewBytes=readFileSync(join(root,'deepblend/benchmarks/previews/metal-lamp-hero.png'))
const provenance=JSON.parse(readFileSync(join(root,'deepblend/benchmarks/previews/manifest.json'))).images.find(image=>image.caseId==='metal-lamp')
assert(provenance,'Missing native benchmark preview provenance')
assert.equal(sha(canonicalStringify(JSON.parse(sceneBytes))),provenance.candidateInputSha256,'Benchmark source changed; rerender and verify its preview before packaging')
assert.equal(sha(nativePreviewBytes),provenance.sha256,'Native benchmark preview bytes changed')
const previewBytes=readFileSync(join(target,'preview.png'))
assert.equal(sha(previewBytes),pinnedPreviewSha,'Metal-lamp 2.3.0 preview bytes changed; rerender via Blender before updating pin')
const scene=JSON.parse(sceneBytes),material=id=>scene.materials.find(m=>m.id===id)
// Keep the authored hero and base detail; assign a separate, explicit liner view.
delete scene.cameras.find(camera=>camera.id==='detail').role
scene.cameras.push({id:'liner-inspection',role:'detail',lens:50,clipping:[.005,250],
  targetPoint:[.045,0,.394],transform:{location:[.29,-.35,.205],scale:[1,1,1]}})
// Apply 2.3.0 lighting and material refinements while keeping 24 entities & 5 controls compatible with 2.2.0.
material('opal-warm').parameters.emissionStrength=3.6
material('opal-warm').parameters.emissionColor=[1,.82,.56,1]
material('warm-stone').texture={type:'noise',scale:260,detail:3,bump:.0008,roughnessVariation:.035,colorVariation:.015}
const light=id=>scene.lights.find(l=>l.id===id)
light('bulb-practical').energy=1.15
light('bulb-practical').color=[1,.72,.38,1]
light('rear-edge-softbox').energy=21
sceneBytes=Buffer.from(JSON.stringify(scene,null,2)+'\n')
assert.equal(material('champagne-spun').texture.coordinates,'uv')
assert.equal(material('champagne-spun').texture.uvMap,'UVMap')
const manifest={schemaVersion:'deepblend.recipe/v1',id:'deepblend.metal-lamp',version:'2.3.0',title:'香槟金属桌灯',
  description:'连续旋压灯罩、沿曲面延伸的金属细纹、暖白乳浊灯胆、石灰石肌理台面与贴地线缆；分别调整旋压与拉丝粗糙度、主金属色、灯罩外径及曝光，并兼容旧版 2.2.0 装配迁移。',
  author:{name:'DeepBlend contributors',url:'https://github.com/pearjelly/deep-blend'},license:'MIT',
  source:{url:'https://github.com/pearjelly/deep-blend',note:'Metal-lamp 2.3.0 upgrades opal-warm emission (3.6), warm bulb pool, rim highlight contrast, and micro-textured warm-stone tabletop while keeping all 24 entities and 5 controls compatible with 2.2.0.'},
  compatibility:{sceneSchemaVersion:'deepblend.scene/v1',capabilities:[...new Set([...recipeCapabilitiesForScene(scene),'recipe.geometry-bindings','recipe.lathe-shell-bindings','recipe.curve-point-bindings','recipe.threshold-bindings'])].sort()},
  input:{path:'scene-spec.json',sha256:sha(sceneBytes)},preview:{path:'preview.png',sha256:sha(previewBytes),mediaType:'image/png',alt:'香槟金属桌灯默认参数及曲面细纹的实际 Blender 渲染'},
  parameters:[
    {id:'shade-diameter-mm',title:'灯罩外径（毫米）',description:'调整实际灯罩外径，联动金属壁和内衬；超过230毫米时后移立柱与关节并调整弯臂起段，保持颈口和灯泡。',type:'number',default:209.8,minimum:180,maximum:250,
      bindings:[{kind:'lathe-shell',entityId:'shade-shell',linerEntityId:'shade-enamel-lining',outerPointCount:45,linerStart:3,linerPointCount:37,rimHeight:.008,neckAnchorHeight:.118,multiplier:.0005},...lampAssemblyBindings]},
    {id:'main-color',title:'主金属颜色',description:'同步调整旋压件和拉丝件的金属色调。',type:'color',default:material('champagne-spun').parameters.baseColor.slice(0,3),bindings:['champagne-spun','champagne-brushed'].map(materialId=>({kind:'material',materialId,property:'baseColor'}))},
    ...[['spun-roughness','旋压件粗糙度','灯罩、底座和旋钮的光泽。','champagne-spun'],['brushed-roughness','拉丝件粗糙度','支架与弯臂的光泽。','champagne-brushed']].map(([id,title,description,materialId])=>({id,title,description:description+'数值越小，反光越集中。',type:'number',default:material(materialId).parameters.roughness,minimum:.22,maximum:.6,bindings:[{kind:'material',materialId,property:'roughness'}]})),
    {id:'exposure',title:'摄影曝光',description:'调整整体画面的明暗，预览和成品同步生效。',type:'number',default:scene.renderProfiles.preview.colorManagement.exposure,minimum:-1,maximum:1,bindings:['preview','final'].map(profile=>({kind:'render-profile',profile,property:'exposure'}))},
  ]}
const bundle={manifest,sceneBytes,previewBytes},checked=validateRecipePackage(bundle)
assert(checked.ok,checked.summary)
assert.deepEqual(instantiateRecipe(bundle).spec,compileSceneSpec(scene).spec,'Default controls must preserve the exact authored scene')
const files={'recipe.json':Buffer.from(JSON.stringify(manifest,null,2)+'\n'),'scene-spec.json':sceneBytes,'preview.png':previewBytes}
for(const [name,bytes]of Object.entries(files)){
  if(process.argv.includes('--check'))assert.deepEqual(readFileSync(join(target,name)),bytes,`${name} differs from native benchmark recipe`)
  else writeFileSync(join(target,name),bytes)
}
console.log(`Metal lamp 2.3.0 ${process.argv.includes('--check')?'verified':'built'} from native benchmark source and pixels`)
