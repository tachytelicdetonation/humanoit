import {test} from 'node:test'
import assert from 'node:assert/strict'
import {meshSpan,meshSpansHorizontal} from '../../src/app/auto-align/geometry.js'
import {footRows} from '../../src/app/auto-align/drawing-feet.js'

function random(seed){
  return ()=>{
    seed=(seed*1664525+1013904223)>>>0
    return seed/2**32
  }
}

function grid(n,next){
  const xy=new Float32Array(2*n*n),triangles=[]
  for(let i=0;i<n;i++)for(let j=0;j<n;j++){
    const k=2*(i*n+j)
    xy[k]=(j/(n-1)-.5)*.6+(next()-.5)*.01
    xy[k+1]=i/(n-1)*1.8+(next()-.5)*.01
  }
  for(let i=0;i+1<n;i++)for(let j=0;j+1<n;j++){
    const a=i*n+j,b=a+1,c=a+n,d=c+1
    triangles.push(a,c,b,b,c,d)
  }
  return {xy,triangles:Uint32Array.from(triangles)}
}

test('batched horizontal spans match one meshSpan per row, including fallbacks',()=>{
  const next=random(7),{xy,triangles}=grid(60,next)
  const lines=[]
  for(let i=0;i<40;i++)lines.push({x:(next()-.5)*.2,y:next()*1.9-.05,nx:1,ny:0,station:i})
  lines.push({x:0,y:xy[2*61+1],nx:1,ny:0},{x:0,y:.9,nx:.6,ny:.8},{x:NaN,y:.5,nx:1,ny:0},{x:0,y:3,nx:1,ny:0})
  const spans=meshSpansHorizontal(lines,xy,triangles)
  assert.equal(spans.length,lines.length)
  lines.forEach((line,i)=>assert.deepEqual(spans[i],meshSpan(line,xy,triangles),'row '+i))
  assert.ok(spans.filter(Boolean).length>35)
  const broken=xy.slice()
  broken[11]=NaN
  lines.forEach((line,i)=>assert.deepEqual(meshSpansHorizontal(lines,broken,triangles)[i],meshSpan(line,broken,triangles)))
})

test('foot rows use the anchor prefilter only when every other vertex stays above the rows',()=>{
  const next=random(11),n=24,anchor=[],triangles=[]
  for(let i=0;i<n;i++)for(let j=0;j<n;j++)anchor.push((j/(n-1)-.5)*.3,i/(n-1)*.6,(next()-.5)*.2)
  for(let i=0;i+1<n;i++)for(let j=0;j+1<n;j++){
    const a=i*n+j,b=a+1,c=a+n,d=c+1
    triangles.push(a,c,b,b,c,d)
  }
  const body={anchor:Float32Array.from(anchor),triangles:Uint32Array.from(triangles)}
  const plain={triangles:body.triangles}
  const posed=body.anchor.map((v,k)=>k%3===1?v*.5:v+(next()-.5)*.002)
  assert.deepEqual(footRows(body,posed,1.7),footRows(plain,posed,1.7))
  const lowered=posed.slice()
  lowered[3*(n*n-3)+1]=.01
  assert.deepEqual(footRows(body,lowered,1.7),footRows(plain,lowered,1.7))
  assert.notDeepEqual(footRows(body,lowered,1.7),footRows(body,posed,1.7))
})
