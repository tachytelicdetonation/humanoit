import {shapeContour} from './contour.js'
import {shapeProportions} from './proportions.js'
import {displacement,poseTorso,shapeTorso} from './torso.js'
import {updateHelpers} from './bind.js'
import {fitSections} from '../survey/sections.js'
import {applySurveyCorrection} from "../survey/correct.js"
import {createExtremities} from '../extremities/index.js'
import {footResidualRevision} from '../extremities/foot-residual.js'
import {controlsFor} from '../extremities/controls.js'
import {createRanges,bodyGroups} from './ranges.js'
import {identityMixer} from './blend.js'
import {readEpic} from './archive.js'
import {shinGain} from './shin.js'
import {createSculptor} from './sculpt.js'
import {createShape} from './shape.js'
import {createPoser,loadPoseSkin,createBindCleanup} from '../posing/index.js'
import {normals} from '../math/mesh.js'

import {asianPreset} from '../survey/asian.js'
import {designInputs} from './design.js'
export const presets=Object.freeze(designInputs({asian:asianPreset}))
export {referenceAngles} from './stance.js'
import {stanceSolver} from './stance.js'
import {templates} from '../posing/templates.js'
export const poses={study:'Studio',relaxed:'Relaxed',a:'A-pose',t:'T-pose',contrapposto:'Contrapposto',stride:'Stride',squat:'Squat',reach:'Reach',
  ...Object.fromEntries(Object.entries(templates).map(([id,v])=>[id,v.label]))}
export const groups=bodyGroups
const restKeys=new Set(['source','prior','sourceRaw','blend','solved','detail','head'])
function poseKey(poseId,options){
  if(options.previewSkin)return
  const plain={}
  let valid=true
  for(const k in options)if(!restKeys.has(k))plain[k]=options[k]
  const key=JSON.stringify([poseId,plain],(k,v)=>{
    if(typeof v==='function'||typeof v==='bigint'||typeof v==='symbol'||v instanceof Map||v instanceof Set||typeof v==='number'&&!Number.isFinite(v))valid=false
    return v
  })
  return valid?key:undefined
}
const posedBuffers=['positions','joints','rotations','normals','localTRS','skinMatrices']
function lazyNormals(rest,source,triangles){
  const out={...rest}
  let value
  Object.defineProperty(out,'normals',{enumerable:true,configurable:true,
    get:()=>value??=normals(source,triangles),
    set:v=>{Object.defineProperty(out,'normals',{value:v,writable:true,enumerable:true,configurable:true})}})
  return out
}
function snapshot(frame){
  return posedBuffers.map(k=>{
    const v=frame[k]
    return ArrayBuffer.isView(v)?[v,v.slice()]:[v,v]
  })
}
function unchanged(posed){
  for(let j=0;j<posedBuffers.length;j++){
    const [v,copy]=posed.buffers[j]
    if(posed.frame[posedBuffers[j]]!==v)return false
    if(v===copy)continue
    if(v.length!==copy.length)return false
    for(let i=0;i<v.length;i++)if(v[i]!==copy[i])return false
  }
  return true
}
export async function loadEpic(options={}){
  const [data,poseSkin]=await Promise.all([
    readEpic({...options,onProgress:f=>options.onProgress?.(f*.8)}),
    options.poseSkin || (!options.bytes?loadPoseSkin():null)
  ])
  data.poseSkin=poseSkin
  const fitter=createShape(data),pose=stanceSolver(data,createPoser(data)),refine=createSculptor(data),clean=createBindCleanup(data)
  const {ranges,controls,rangeTable}=createRanges(data,fitter)
  const digits=createExtremities(data)
  const solve=identityMixer(data,fitter,presets)
  const normal=new Float32Array(data.base.length)
  let key='',rest,head,loadingHead,fitKey='',base,anatomyKey='',anatomy,digitKey,digitRest,contourKey,contourRest
  let native,loadingNative,posed,anatomySource,digitSource,contourSource
  async function enableReference(){
    if(native)return native
    loadingNative??=import('./native.js').then(mod=>mod.createNativeBody(data,{shape:fitter,rangeFor:ranges})).then(mod=>{
      native=mod;key=fitKey=anatomyKey=digitKey=contourKey='';return mod
    }).catch(err=>{loadingNative=null;throw err})
    return loadingNative
  }
  async function enableHead(config={}){
    if(head)return head
    loadingHead??=import('../head/index.js').then(mod=>mod.loadHead(data,config)).then(h=>{
      head=h;key='';return h
    }).catch(err=>{loadingHead=null;throw err})
    return loadingHead
  }
  // Blending only needs the neutral fields of a Studio design. In particular
  // don't pose a donor into the live editor's reusable skin and vertex arrays.
  function designRest(source,sourceRaw){
    return solve({},{source,sourceRaw,reference:true,native})
  }
  function evaluate(values,poseId='relaxed',options={}){
    const {reference=false}=options
    const identity=JSON.stringify([values,reference,options.source,options.prior,options.sourceRaw,options.blend,options.solved,options.creatorFit===true])
    if(fitKey!==identity){
      base=solve(values,{...options,native})
      fitKey=identity
    }
    // Release may repeat the last target. Reuse its exact native solve,
    // but rebuild the sculpt and pose without the temporary equilibrium.
    const preview=options.measurementPreview
    const neckFit=options.head?.neckFit
    const {proportions,proportionVersion=1,localContours,...sculpt}=options.detail??{}
    const shapeKey=JSON.stringify([identity,sculpt,options.clean,!!preview,neckFit])
    if(anatomyKey!==shapeKey){
      const {breasts,glutes,...detail}=sculpt
      // A measurement changes the native shape under a fixed sculpt. Keep
      // offsets relative to that shape, never to the previous drag sample.
      const direct=preview&&!detail.sections&&!(options.clean??!reference)&&(breasts||glutes)
      if(direct&&preview.sculpt){
        const positions=base.positions.slice(),joints=base.joints.slice()
        preview.sculpt.surface(positions)
        preview.sculpt.skeleton(joints)
        anatomy={...base,positions,joints,surveyCorrection:preview.sculpt.surveyCorrection}
      }else{
        anatomy=refine(base,detail,null,!direct)
        if(detail.survey||neckFit)anatomy=applySurveyCorrection(data,anatomy,detail,!direct,neckFit)
        if(direct&&preview.fixedSculpt)preview.sculpt={
          surface:displacement(base.positions,anatomy.positions),
          skeleton:displacement(base.joints,anatomy.joints),
          surveyCorrection:anatomy.surveyCorrection
        }
      }
      if(options.detail?.sections)anatomy=fitSections(data,anatomy,options.detail)
      anatomySource=null
      if(options.clean??!reference){
        anatomy=clean(anatomy,{sectionFolds:!!options.detail?.sections,shade:false})
        anatomySource=anatomy.positions
      }
      // Section edits move surface anchors. The survey's profile pass
      // preserves them and only core-driven twist joints need updating.
      if(options.detail?.sections||anatomy.surveyCorrection){
        const {positions,joints}=anatomy
        const solved=options.detail?.sections?joints:joints.slice()
        if(reference&&native?.updateBind)native.updateBind(positions,solved)
        else updateHelpers(data,positions,solved)
        if(solved!==joints)for(const [id] of data.dependent)
          joints.set(solved.subarray(id*3,id*3+3),id*3)
      }
      const unshaped=anatomy
      anatomy=shapeTorso(data,anatomy,breasts,glutes,native,preview)
      if(anatomy.normals!==unshaped.normals)anatomySource=null
      anatomyKey=shapeKey
    }
    // Match the effective controls read by the rest sculpt, including local
    // overrides of mirrored values. Gestures and raised nail plates use the
    // current settings below without invalidating the fitted skin.
    const digitShape=['left','right'].map(side=>controlsFor(options.digits,side,'shape'))
    const residual=digitShape.some(c=>c?.footResidual)?footResidualRevision:0
    const sculptKey=JSON.stringify([shapeKey,digitShape,proportions,proportionVersion,residual])
    if(sculptKey!==digitKey){
      digitRest=options.digits?digits.sculpt(anatomy,options.digits):anatomy
      digitRest=shapeProportions(data,digitRest,proportions,proportionVersion)
      digitSource=digitRest===anatomy?anatomySource:digitRest.positions
      digitKey=sculptKey
    }
    const profileKey=JSON.stringify([sculptKey,localContours])
    if(profileKey!==contourKey){
      contourRest=shapeContour(data,digitRest,localContours)
      contourSource=contourRest===digitRest?digitSource:null
      contourKey=profileKey
    }
    const facePreview=options.posePreview?.face
    const cache=JSON.stringify([profileKey,options.head,!!options.inspectTeeth,!!facePreview])
    if(cache!==key){
      rest=contourRest
      if(head&&options.head)rest=head.apply(rest,options.head,!!options.inspectTeeth,facePreview)
      if(contourSource)rest=lazyNormals(rest,contourSource,data.triangles)
      key=cache
    }
    const memo=!preview&&!options.posePreview?poseKey(poseId,options):undefined
    if(memo!==undefined&&posed?.key===memo&&posed.rest===rest&&posed.contourRest===contourRest&&posed.base===base&&unchanged(posed))return {...posed.frame}
    posed=undefined
    const opts=options.digits?{...options,angles:digits.angles(options.digits,options.angles,poseId,options.amount)}:options
    if(preview?.skin)opts.previewSkin=preview.skin
    const out=digits.finish(pose(rest,poseId,opts),options.digits,{rest,ground:options.ground!==false,footContact:options.footContact})
    if(preview)preview.skin=out.skin
    poseTorso(data,rest,out,preview??options.posePreview)
    const n=normals(out.positions,data.triangles,normal)
    const frame={...out,seated:poseId==='sitting'&&(options.amount??1)>.99,digits:options.digits,head:rest.head,normals:n,restPositions:rest.positions,restBodyPositions:contourRest.positions,restJoints:rest.joints,restRotations:rest.rotations,
      shinDefinition:shinGain(options.detail),creatorValues:base.values,creatorSamples:base.samples,values:rest.values,samples:rest.samples,stature:rest.stature,raw:rest.raw,globals:rest.globals,rest}
    if(memo!==undefined)posed={key:memo,rest,contourRest,base,frame:{...frame},buffers:snapshot(frame)}
    return frame
  }
  if(options.native??(!options.bytes&&typeof window!=='undefined'))await enableReference()
  options.onProgress?.(1)
  return {...data,engine:'epic',presets,poses,controls,evaluate,designRest,fitter,ranges,rangeTable,enableHead,enableReference,get native(){return native},get nailMask(){return digits.nailMask},
    get head(){return head}}
}
