import {test} from 'node:test'
import assert from 'node:assert/strict'
import {rig} from '../../scripts/qa/shape.mjs'
import {calculate,project} from '../../src/app/models.js'
import {keepFrame} from '../../src/studio/stage.js'
import {normals} from '../../src/math/mesh.js'

const body=await rig()
const relaxed={...project('asian'),pose:'relaxed'}
const reach={...relaxed,angles:{upperarm_l:[0,0,-14]}}
const fresh=s=>keepFrame(calculate(body,structuredClone(s)))
const buffers=['positions','joints','rotations','normals','restPositions']
const same=(a,b)=>{for(const k of buffers)assert.deepEqual(a[k],b[k],k)}

test('an unchanged pose returns the same frame and interleaved poses never leak buffers',()=>{
  const first=fresh(relaxed)
  same(fresh(relaxed),first)
  const other=fresh(reach)
  assert.notDeepEqual(other.positions,first.positions)
  same(fresh(relaxed),first)
  same(fresh(reach),other)
})

test('a caller editing the shared buffers in place forces a fresh pose',()=>{
  const first=fresh(relaxed)
  const m=calculate(body,structuredClone(relaxed))
  for(let i=1;i<m.positions.length;i+=3)m.positions[i]+=.01
  m.joints[1]+=.01
  same(fresh(relaxed),first)
})

test('rest normals still describe the last sculpted surface when no definition normals exist',()=>{
  for(const s of [{...relaxed,custom:true,clean:true},{...relaxed,digits:{left:{toePacking:40},right:{}}},
    {...relaxed,detail:{proportions:{arm:12},proportionVersion:2}}]){
    const m=calculate(body,structuredClone(s))
    assert.equal(m.rest.definitionNormals,undefined)
    assert.deepEqual(m.rest.normals,normals(m.restBodyPositions,body.triangles))
    assert.deepEqual({...m.rest}.normals,m.rest.normals)
  }
})
