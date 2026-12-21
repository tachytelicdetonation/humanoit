import {Euler,Quaternion,Vector3} from 'three'
import {HEAD} from '../../head/archive.js'
import {sliders,step,folded} from './fit.js'
import {skinSamples,point} from './surface.js'

// Probe the projected mesh at strokes traced on a photograph. Each probe
// starts on the target and points into empty space. Intersect projected
// edges, including triangle interiors on either side of a silhouette switch.
export function contourProbe(data,views,marks){
  const t=data.triangles
  function visibleEdges(front){
    // Exclude shoulders. In front the neck sits behind the chin, so
    // measure the lower boundary of a fixed chin patch as a proxy.
    const edges=[],minZ=front ? .096 : .02
    for(let j=0;j<t.length;j+=3){
      if(Math.max(t[j],t[j+1],t[j+2])>=HEAD)continue
      for(let k=0;k<3;k++){
        const a=t[j+k],b=t[j+(k+1)%3]
        if(a<b&&data.anchor[3*a+1]>1.44&&data.anchor[3*a+2]>minZ)edges.push(a,b)
      }
    }
    return edges
  }
  const xy=new Float64Array(HEAD*2),v=new Vector3()
  const probes=views.map(({yaw,pitch,roll,x,y,height},index)=>{
    const edges=visibleEdges(Math.abs(yaw)<.5)
    const rot=new Quaternion().setFromEuler(new Euler(pitch,yaw,roll,'YXZ')).invert()
    const scale=636/height
    const list=marks.filter(m=>m.view===index)
    const lines=edgeLines(edges)
    return (p,errors)=>{
      for(let i=0;i<HEAD;i++){
        v.fromArray(p,3*i).multiplyScalar(1000)
        v.y-=1602;v.z-=55
        v.applyQuaternion(rot)
        xy[2*i]=310+(v.x+x)*scale
        xy[2*i+1]=318-(v.y+y)*scale
      }
      if(list.length)lines.index(xy)
      for(const m of list)errors.push(lines.farthest(xy,m))
    }
  })
  return p=>{const errors=[];for(const probe of probes)probe(p,errors);return errors}
}

function edgeLines(edges){
  const count=edges.length/2,size=64,pad=1e-6
  const stamp=new Uint32Array(count),starts=new Int32Array(size*size+1),fill=new Int32Array(size*size)
  let items=new Int32Array(count*4),mark=0,x0=0,y0=0,cell=1
  const first=(lo,origin)=>Math.max(0,Math.floor((lo-origin)/cell-pad))
  const last=(hi,origin)=>Math.min(size-1,Math.floor((hi-origin)/cell+pad))
  function cover(xy,j,visit){
    const a=2*edges[j],b=2*edges[j+1]
    const i0=first(Math.min(xy[a],xy[b]),x0),i1=last(Math.max(xy[a],xy[b]),x0)
    const k0=first(Math.min(xy[a+1],xy[b+1]),y0),k1=last(Math.max(xy[a+1],xy[b+1]),y0)
    for(let k=k0;k<=k1;k++)for(let i=i0;i<=i1;i++)visit(k*size+i)
  }
  function index(xy){
    let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity
    for(let j=0;j<edges.length;j++){
      const a=2*edges[j],px=xy[a],py=xy[a+1]
      if(px<minX)minX=px;if(px>maxX)maxX=px
      if(py<minY)minY=py;if(py>maxY)maxY=py
    }
    x0=minX;y0=minY;cell=Math.max(maxX-minX,maxY-minY,1e-9)/size
    starts.fill(0)
    for(let j=0;j<edges.length;j+=2)cover(xy,j,c=>starts[c+1]++)
    for(let c=0;c<size*size;c++)starts[c+1]+=starts[c]
    if(items.length<starts[size*size])items=new Int32Array(starts[size*size])
    fill.set(starts.subarray(0,size*size))
    for(let j=0;j<edges.length;j+=2)cover(xy,j,c=>{items[fill[c]++]=j})
  }
  function farthest(xy,{x,y,nx,ny}){
    if(++mark===0xffffffff){stamp.fill(0);mark=1}
    let best=-Infinity
    function test(c){
      for(let q=starts[c];q<starts[c+1];q++){
        const j=items[q],id=j>>1
        if(stamp[id]===mark)continue
        stamp[id]=mark
        const a=2*edges[j],b=2*edges[j+1]
        const u=xy[a]-x,v=xy[a+1]-y,s=xy[b]-x,t=xy[b+1]-y
        const l=v*nx-u*ny,r=t*nx-s*ny
        if((l<0)===(r<0))continue
        const f=l/(l-r),d=(u+(s-u)*f)*nx+(v+(t-v)*f)*ny
        if(d>best)best=d
      }
    }
    if(!nx&&!ny||!edges.length)return best
    const flat=Math.abs(nx)>=Math.abs(ny)
    const slope=flat?ny/nx:nx/ny
    for(let i=0;i<size;i++){
      const lo=(flat?x0:y0)+i*cell,hi=lo+cell
      const a=(flat?y:x)+(lo-(flat?x:y))*slope,b=(flat?y:x)+(hi-(flat?x:y))*slope
      const origin=flat?y0:x0,k0=first(Math.min(a,b),origin),k1=last(Math.max(a,b),origin)
      for(let k=k0;k<=k1;k++)test(flat?k*size+i:i*size+k)
    }
    return best
  }
  return {index,farthest}
}

// Keep the 3D fit as a prior. Reproject after every trial, since the
// visible edge under the chin changes as the throat moves.
export function fitContours({data,pose,head,views,marks,include,iterations=10,penalty=.004}){
  const params=sliders(head,false).filter(c=>include(c.key))
  const start=pose(head),samples=skinSamples(data).filter((s,i)=>i%3===0)
  const ordered=marks.slice().sort((a,b)=>a.view-b.view)
  const probe=contourProbe(data,views,ordered)
  // Discourage corners in each arc by penalizing changes in the unit
  // tangent. End before the lip seam so the lip opening stays independent.
  const curves=[
    [2915,15206,2914,15208,2913,15210,2912,15212,2911,13051,2910,12104,2909,12207,2908,12407,2907,12409,2906],
    [12689,2882,12687,2881,12685,2880,12177,2879,12071,2878,13023,2966,13080,2967,15046,2968,17279,2969,13345,2970,17441]
  ]
  function evaluate(x){
    const h=structuredClone(head)
    x.forEach((v,i)=>{if(v)params[i].set(h,v)})
    const p=pose(h),error=probe(p)
    const residual=error.map((v,i)=>v*ordered[i].weight)
    for(const curve of curves){
      let prev
      for(let i=1;i<curve.length;i++){
        const tangent=point(p,curve[i]).sub(point(p,curve[i-1])).normalize()
        if(prev)residual.push(14*(tangent.z-prev.z),14*(tangent.y-prev.y))
        prev=tangent
      }
    }
    for(const {i,name} of samples){
      const d=point(p,i).sub(point(start,i))
      const w=['Throat','Jaw','Under chin','Chin'].includes(name) ? .27 : .65
      residual.push(d.x*w,d.y*w,d.z*w)
    }
    return {head:h,p,error,residual,loss:residual.reduce((a,b)=>a+b*b,0)+penalty*x.reduce((a,b)=>a+b*b,0)}
  }
  let x=new Float64Array(params.length),state=evaluate(x)
  if(!Number.isFinite(state.loss))throw Error('A contour probe missed the head')
  const initial=state.error,history=[state.loss]
  for(let i=0;i<iterations;i++){
    const cols=params.map(({hi},j)=>{
      const y=x.slice(),d=x[j]+1>hi?-1:1
      y[j]+=d
      return evaluate(y).residual.map((v,k)=>(v-state.residual[k])/d)
    })
    const dx=step(cols,state.residual.map(v=>-v),x,params,penalty)
    let accepted=false
    for(const amount of [1,.5,.25,.125,.0625]){
      const y=x.map((v,j)=>Math.min(params[j].hi,Math.max(params[j].lo,Math.round(2*(v+dx[j]*amount))/2)))
      const next=evaluate(y)
      if(!(next.loss<state.loss)||folded(data.triangles,start,next.p))continue
      x=y;state=next;accepted=true;history.push(state.loss);break
    }
    if(!accepted)break
  }
  const changes=Object.fromEntries(params.map((v,i)=>[v.key,x[i]]))
  return {head:state.head,history,changes,probes:ordered.map((m,i)=>({...m,before:initial[i],after:state.error[i]}))}
}
