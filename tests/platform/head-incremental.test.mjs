import assert from 'node:assert/strict'
import test from 'node:test'
import {Group,Matrix4,Vector3} from 'three'
import {folded,step} from '../../src/precision/solve/step.js'
import {createRig} from '../../src/head/rig.js'
import {smoothingLayer} from '../../src/head/smoothing.js'
import {dentition} from '../../src/portrait/dentition.js'
import {jawMatrix} from '../../src/head/dental-frame.js'
import {HEAD,JOINTS} from '../../src/head/archive.js'

function random(seed){return ()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296)}

function flips(t,p,q,count){
  for(let i=0;i<t.length;i+=3){
    const a=3*t[i],b=3*t[i+1],c=3*t[i+2]
    if(a>=count*3)continue
    const n=v=>{
      const x=v[b]-v[a],y=v[b+1]-v[a+1],z=v[b+2]-v[a+2],u=v[c]-v[a],w=v[c+1]-v[a+1],s=v[c+2]-v[a+2]
      return [y*s-z*w,z*u-x*s,x*w-y*u]
    }
    const [x,y,z]=n(p),[u,v,w]=n(q),area=x*x+y*y+z*z
    if(area>1e-16&&x*u+y*v+z*w<.07*area)return true
  }
  return false
}

test('the fold guard agrees with a full triangle scan for sparse and dense edits',()=>{
  const n=60,m=50,V=n*m,t=[],r=random(3)
  for(let j=1;j<m;j++)for(let i=1;i<n;i++){const id=j*n+i;t.push(id-n-1,id-n,id,id-n-1,id,id-1)}
  const tri=new Uint32Array(t),p=new Float64Array(3*V)
  for(let i=0;i<V;i++)p.set([i%n*.001,Math.floor(i/n)*.001,0],3*i)
  let positive=0
  for(let k=0;k<120;k++){
    const share=[.002,.05,.6,1][k%4],amount=[.0004,.0008,.0003,.0009][k%4]
    const q=p.map(v=>r()<share?v+(r()-.5)*amount:v)
    const limit=[V,1200][k%2],expected=flips(tri,p,q,limit)
    assert.equal(folded(tri,p,q,limit),expected)
    if(expected)positive++
  }
  assert.ok(positive>10&&positive<110)
  assert.equal(folded(tri,p,p.slice()),false)
})

test('sparse normal equations match the dense products exactly',()=>{
  const r=random(5),rows=400
  const cols=Array.from({length:9},(_,j)=>Float64Array.from({length:rows},(_,i)=>Math.abs(i-40*j)<60?r()-.5:0))
  cols[3]=Array.from(cols[3])
  const rhs=Float64Array.from({length:rows},()=>r()-.5),x=Float64Array.from({length:9},()=>r()-.5)
  const params=cols.map(()=>({lo:-5,hi:5}))
  const dense=cols.map(c=>Float64Array.from(c))
  const dot=(a,b)=>{let v=0;for(let i=0;i<a.length;i++)v+=a[i]*b[i];return v}
  const H=dense.map((a,i)=>dense.map((b,j)=>dot(a,b)+(i===j?.013:0)))
  const d=step(cols,rhs,x,params,.01)
  const g=dense.map((c,i)=>dot(c,rhs)-.01*x[i]),e=new Float64Array(9)
  for(let k=0;k<56;k++)for(let i=0;i<9;i++){
    e[i]=Math.min(Math.min(24,5-x[i]),Math.max(Math.max(-24,-5-x[i]),e[i]+(g[i]-dot(H[i],e))/H[i][i]))
  }
  assert.deepEqual(Array.from(d),Array.from(e))
})

function faceRig(){
  const r=random(9),V=6000
  const parents=Int32Array.from({length:JOINTS},(_,i)=>i?(i<8?i-1:Math.floor(r()*8)):0)
  const bindLocal=Float32Array.from({length:JOINTS*9},(_,k)=>k%9<3?r()-.5:k%9<6?(r()-.5)*30:0)
  const bindRot=new Float32Array(JOINTS*9)
  for(let i=0;i<JOINTS;i++){const a=r()*6,c=Math.cos(a),s=Math.sin(a);bindRot.set([c,s,0,-s,c,0,0,0,1],9*i)}
  const skinOffsets=new Uint32Array(V+1),skinIds=[],skinWeights=[]
  for(let v=0;v<V;v++){
    const base=Math.floor(r()*JOINTS)
    for(let k=0;k<4;k++){skinIds.push((base+k)%JOINTS);skinWeights.push(.25)}
    skinOffsets[v+1]=skinIds.length
  }
  const jointControlOffsets=new Uint32Array(809),jointChannels=[],jointValues=[]
  for(let c=0;c<808;c++){
    for(let k=0;k<(c<263?3:1);k++){jointChannels.push(Math.floor(r()*JOINTS*9));jointValues.push(r()-.5)}
    jointControlOffsets[c+1]=jointChannels.length
  }
  return {parents,bindLocal,bindRot,bindOrigin:Float32Array.from({length:JOINTS*3},()=>r()*10),skinOffsets,
    skinIds:Uint16Array.from(skinIds),skinWeights:Float32Array.from(skinWeights),raw:Array.from({length:263},(_,i)=>'c'+i),
    jointControlOffsets,jointChannels:Uint32Array.from(jointChannels),jointValues:Float32Array.from(jointValues),
    psdRows:Uint16Array.from({length:545},(_,i)=>263+i),psdCols:Uint16Array.from({length:545},(_,i)=>i%263),
    psdValues:new Float32Array(545).fill(1),native:Float32Array.from({length:V*3},()=>r()*10),fit:[1,0,0,0,0,1,0,0,0,0,1,0]}
}

test('sparse expressions skin only moved joints and still match a fresh rig after in-place edits',()=>{
  const db=faceRig(),anchor=new Float32Array(54412*3).fill(1.6)
  const warm=createRig(db,anchor),r=random(4)
  const native=db.native.slice(),delta=Float32Array.from({length:3*(JOINTS+HEAD)},()=>(r()-.5)*.2)
  const raws=[[4],[4,9],[4,9,100],Array.from({length:263},(_,i)=>i)].map(ids=>{
    const raw=new Float32Array(263)
    for(const i of ids)raw[i]=.4+.5*r()
    return raw
  })
  for(const [k,raw] of [...raws,...raws].entries()){
    if(k===3)for(let i=0;i<native.length;i+=7)native[i]+=.1
    if(k===5)for(let i=0;i<JOINTS*3;i+=11)delta[i]+=.02
    const expected=createRig(db,anchor)(native,delta,raw)
    assert.deepEqual(warm(native,delta,raw),expected)
  }
  assert.equal(warm(native,delta,new Float32Array(263)),native)
})

function sphere(){
  const n=157,m=153,anchor=new Float32Array(HEAD*3),t=[]
  for(let j=0;j<m;j++)for(let i=0;i<n;i++){
    const th=Math.PI*(j+.5)/m,ph=2*Math.PI*i/n
    anchor.set([.08*Math.sin(th)*Math.sin(ph),1.6+.11*Math.cos(th),.095*Math.sin(th)*Math.cos(ph)],3*(j*n+i))
    if(j)t.push((j-1)*n+i,(j-1)*n+(i+1)%n,j*n+i,(j-1)*n+(i+1)%n,j*n+(i+1)%n,j*n+i)
  }
  for(let i=n*m;i<HEAD;i++)anchor.set([0,1.45,0],3*i)
  return {anchor,triangles:new Uint32Array(t)}
}

test('regional smoothing derives deeper levels on demand with the same result',()=>{
  const {anchor,triangles}=sphere(),r=random(6)
  const db={fit:[100,0,0,0,0,100,0,-160,0,0,100,0],mask:new Float32Array(HEAD).fill(1)}
  const delta=Float32Array.from({length:3*(JOINTS+HEAD)},()=>(r()-.5)*.01),pins=new Set()
  const strong={cheeks:100,chin:70,forehead:80}
  const state={}
  const gentle=smoothingLayer(db,anchor,triangles)
  const light=gentle(delta,{cheeks:20},pins,state)
  assert.equal(state.levels.length,2)
  assert.notDeepEqual(light,delta)
  const deep=gentle(delta,strong,pins,state)
  assert.equal(state.levels.length,4)
  assert.deepEqual(deep,smoothingLayer(db,anchor,triangles)(delta,strong,pins,{}))
})

function mouth(){
  const n=24,m=18,count=n*m+6,base=new Float32Array(3*count),uv=new Float32Array(2*count),faces=[]
  for(let j=0;j<m;j++)for(let i=0;i<n;i++){
    const id=j*n+i,u=i/(n-1),v=j/(m-1)
    base.set([(u-.5)*.034,1.512+.022*v,.04+.05*v],3*id)
    uv[2*id+1]=.2+.55*v
    if(i&&j)faces.push(id-n-1,id-n,id,id-n-1,id,id-1)
  }
  const at=n*m
  for(const [k,p] of [[-.024,1.55,.079],[.024,1.55,.079],[0,1.55,.114],[-.024,1.526,.079],[.024,1.526,.079],[0,1.526,.114]].entries()){
    base.set(p,3*(at+k));uv[2*(at+k)+1]=.9
  }
  faces.push(at,at+1,at+2,at+3,at+4,at+5)
  const jaws=[0,3].map(o=>{
    const [a,b,c]=[0,1,2].map(k=>new Vector3().fromArray(base,3*(at+o+k)))
    const x=b.clone().sub(a),forward=c.clone().sub(a.clone().lerp(b,.5)),width=x.length(),depth=forward.length()
    x.normalize()
    const y=forward.cross(x).normalize(),z=x.clone().cross(y)
    return {ids:[at+o,at+o+1,at+o+2],inverse:new Matrix4().makeBasis(x,y,z).setPosition(c).invert().elements,width,depth}
  })
  const layout={teeth:new Uint32Array(faces),toothUV:uv,jaws,teethBase:base}
  const [upper,lower]=jaws.map(j=>jawMatrix(j,base))
  const closedFrame=upper.invert().multiply(lower).elements,anchor=new Float32Array(12200*3).fill(.01)
  return open=>{
    const teeth=base.slice(),turn=new Matrix4().makeRotationX(open),v=new Vector3()
    for(let i=0;i<count;i++)if(i>=at+3||i<at&&base[3*i+1]<1.524)v.fromArray(base,3*i).sub({x:0,y:1.53,z:.02}).applyMatrix4(turn).add({x:0,y:1.53,z:.02}).toArray(teeth,3*i)
    return {layout,teeth,dentition:{closedFrame},anchor}
  }
}

test('teeth skip unchanged mouth frames and repose only the moving arch',()=>{
  const frame=mouth(),group=new Group(),part=dentition(group,frame(0))
  const geometry=()=>group.getObjectByName('Teeth').geometry
  part.update(frame(.1),{})
  const {position,normal}=geometry().attributes
  const version=position.version,upper=position.array.slice(0,3*geometry().userData.dental.arches[0].end)
  part.update({...frame(.1),teeth:frame(.1).teeth.slice()},{})
  assert.equal(position.version,version)
  part.update(frame(.25),{})
  assert.ok(position.version>version)
  assert.deepEqual(position.array.slice(0,upper.length),upper)
  const fresh=new Group(),other=dentition(fresh,frame(0))
  other.update(frame(.25),{})
  const reference=fresh.getObjectByName('Teeth').geometry
  assert.deepEqual(position.array,reference.attributes.position.array)
  assert.deepEqual(normal.array,reference.attributes.normal.array)
  assert.deepEqual(geometry().boundingSphere,reference.boundingSphere)
  part.dispose();other.dispose()
})
