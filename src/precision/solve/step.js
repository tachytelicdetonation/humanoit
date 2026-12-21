const clamp=(v,l,h)=>Math.min(h,Math.max(l,v))
function support(col){
  const ids=[]
  for(let k=0;k<col.length;k++)if(col[k]!==0)ids.push(k)
  return ids
}
function sparseDot(a,ids,b){
  let v=0
  for(let k=0;k<ids.length;k++){
    const r=ids[k],y=b[r]
    if(y!==0)v+=a[r]*y
  }
  return v
}
// Box-constrained damped least squares. Gauss-Seidel in the small normal
// system lets the other sliders compensate when one hits a limit.
export function step(cols,rhs,x,params,penalty){
  const n=x.length,d=new Float64Array(n),g=new Float64Array(n)
  const H=Array.from(x,()=>new Float64Array(n))
  const dot=(a,b)=>{let v=0;for(let i=0;i<a.length;i++)v+=a[i]*b[i];return v}
  const nonzero=cols.map(support)
  const dense=Array.from(cols,col=>col.every(Number.isFinite))
  for(let i=0;i<n;i++){
    g[i]=dot(cols[i],rhs)-penalty*x[i]
    for(let j=0;j<=i;j++){
      H[i][j]=H[j][i]=!dense[i]||!dense[j]?dot(cols[i],cols[j]):
        nonzero[i].length<=nonzero[j].length?sparseDot(cols[i],nonzero[i],cols[j]):sparseDot(cols[j],nonzero[j],cols[i])
    }
    H[i][i]+=penalty+.003
  }
  for(let k=0;k<56;k++)for(let i=0;i<n;i++){
    const {lo,hi}=params[i]
    d[i]=clamp(d[i]+(g[i]-dot(H[i],d))/H[i][i],Math.max(-24,lo-x[i]),Math.min(24,hi-x[i]))
  }
  return d
}

const layouts=new WeakMap()
function layout(t,vertexCount){
  let byCount=layouts.get(t)
  if(!byCount)layouts.set(t,byCount=new Map())
  let found=byCount.get(vertexCount)
  if(found)return found
  const faces=[]
  for(let i=0;i<t.length;i+=3)if(3*t[i]<vertexCount*3)faces.push(i)
  const local=new Map(),vertices=[]
  for(const f of faces)for(let c=0;c<3;c++){
    const v=t[f+c]
    if(!local.has(v)){local.set(v,vertices.length);vertices.push(v)}
  }
  const offsets=new Uint32Array(vertices.length+1)
  for(const f of faces)for(let c=0;c<3;c++)offsets[local.get(t[f+c])+1]++
  for(let i=0;i<vertices.length;i++)offsets[i+1]+=offsets[i]
  const fill=offsets.slice(0,-1),incident=new Uint32Array(offsets[vertices.length])
  for(const f of faces)for(let c=0;c<3;c++)incident[fill[local.get(t[f+c])]++]=f
  const local3=new Uint32Array(faces.length*3)
  faces.forEach((f,n)=>{for(let c=0;c<3;c++)local3[3*n+c]=local.get(t[f+c])})
  found={vertices:Uint32Array.from(vertices),offsets,incident,stamp:new Uint32Array(t.length/3),mark:0,
    faces:Uint32Array.from(faces),local:local3,moved:new Uint8Array(vertices.length)}
  byCount.set(vertexCount,found)
  return found
}
function flipped(t,p,q,f){
  const a=3*t[f],b=3*t[f+1],c=3*t[f+2]
  const ax=p[a],ay=p[a+1],az=p[a+2]
  const x0=p[b]-ax,y0=p[b+1]-ay,z0=p[b+2]-az
  const u0=p[c]-ax,v0=p[c+1]-ay,w0=p[c+2]-az
  const x=y0*w0-z0*v0,y=z0*u0-x0*w0,z=x0*v0-y0*u0
  const bx=q[a],by=q[a+1],bz=q[a+2]
  const x1=q[b]-bx,y1=q[b+1]-by,z1=q[b+2]-bz
  const u1=q[c]-bx,v1=q[c+1]-by,w1=q[c+2]-bz
  const u=y1*w1-z1*v1,v=z1*u1-x1*w1,w=x1*v1-y1*u1
  const area=x*x+y*y+z*z
  return area>1e-16&&x*u+y*v+z*w<.07*area
}
export function folded(t,p,q,vertexCount=24049){
  const found=layout(t,vertexCount),{vertices,offsets,incident,stamp,faces,moved}=found
  let count=0
  for(let i=0;i<vertices.length;i++){
    const k=3*vertices[i]
    const same=p[k]===q[k]&&p[k+1]===q[k+1]&&p[k+2]===q[k+2]
    moved[i]=same?0:1
    if(!same)count++
  }
  if(!count)return false
  if(4*count>vertices.length){
    const local=found.local
    for(let n=0;n<faces.length;n++){
      const f=faces[n]
      if(!moved[local[3*n]]&&!moved[local[3*n+1]]&&!moved[local[3*n+2]])continue
      if(flipped(t,p,q,f))return true
    }
    return false
  }
  if(++found.mark===0xffffffff){stamp.fill(0);found.mark=1}
  const mark=found.mark
  for(let i=0;i<vertices.length;i++){
    if(!moved[i])continue
    for(let j=offsets[i];j<offsets[i+1];j++){
      const f=incident[j],id=f/3
      if(stamp[id]===mark)continue
      stamp[id]=mark
      if(flipped(t,p,q,f))return true
    }
  }
  return false
}
