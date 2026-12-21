import {facePlayer} from '../motion/face-player.js'
import {HEAD} from '../head/archive.js'
import {eyeChannels} from './eye-motion.js'

const fround=Math.fround
const rings=new WeakMap()
function headRing(t){
  let ring=rings.get(t)
  if(ring)return ring
  const offsets=new Uint32Array(HEAD+1)
  for(let i=0;i<t.length;i++)if(t[i]<HEAD)offsets[t[i]+1]++
  for(let v=0;v<HEAD;v++)offsets[v+1]+=offsets[v]
  const faces=new Uint32Array(offsets[HEAD]),fill=offsets.slice(0,-1)
  for(let i=0;i<t.length;i+=3)for(let c=0;c<3;c++){
    const v=t[i+c]
    if(v<HEAD)faces[fill[v]++]=i
  }
  ring={offsets,faces}
  rings.set(t,ring)
  return ring
}

// The editor may be displaying a posed body, a blend of several scanned
// heads or a free-standing face. Apply only the change from its edited eye
// pose, in its own head frame. Never use project or solver arrays as scratch.
export function eyePreview(body,geometry,portrait,model,settings){
  const {position,normal,pigment}=geometry.attributes
  const original=position.array,normals=normal.array
  const shading=normals.slice()
  const channels=eyeChannels(body.head.rawControls,model.head.raw)
  const pose=facePlayer(body,model,settings)
  const triangles=geometry.index.array,{offsets,faces}=headRing(triangles)
  const previous=new Float32Array(3*HEAD),stamp=new Uint32Array(HEAD)
  const moved=new Uint32Array(HEAD),touched=new Uint32Array(HEAD)
  let source=null,mark=0
  const changes={vertices:touched,count:0,full:true,versions:null}
  function shade(p,v){
    let x=0,y=0,z=0
    for(let k=offsets[v];k<offsets[v+1];k++){
      const f=faces[k],i=3*triangles[f],j=3*triangles[f+1],l=3*triangles[f+2]
      const ax=p[j]-p[i],ay=p[j+1]-p[i+1],az=p[j+2]-p[i+2]
      const bx=p[l]-p[i],by=p[l+1]-p[i+1],bz=p[l+2]-p[i+2]
      x=fround(x+(ay*bz-az*by));y=fround(y+(az*bx-ax*bz));z=fround(z+(ax*by-ay*bx))
    }
    const inv=1/(Math.sqrt(x*x+y*y+z*z)||1),o=3*v
    shading[o]=x*inv;shading[o+1]=y*inv;shading[o+2]=z*inv
  }
  function relight(p){
    if(++mark===0xffffffff){stamp.fill(0);mark=1}
    let changed=0,count=0
    for(let v=0;v<HEAD;v++){
      const o=3*v
      if(p[o]===previous[o]&&p[o+1]===previous[o+1]&&p[o+2]===previous[o+2]&&
        !(Number.isNaN(p[o])||Number.isNaN(p[o+1])||Number.isNaN(p[o+2])))continue
      moved[changed++]=v
    }
    for(let n=0;n<changed;n++){
      const v=moved[n]
      for(let k=offsets[v];k<offsets[v+1];k++){
        const f=faces[k]
        for(let c=0;c<3;c++){
          const u=triangles[f+c]
          if(u<HEAD&&stamp[u]!==mark){stamp[u]=mark;touched[count++]=u}
        }
      }
    }
    for(let n=0;n<count;n++)shade(p,touched[n])
    return count
  }
  function draw(frame,pupil){
    portrait.moveEyes(frame,position.array,pupil)
    const before={position:position.version,normal:normal.version,pigment:pigment.version}
    pigment.array.set(portrait.tint.subarray(0,3*HEAD))
    pigment.needsUpdate=true
    position.needsUpdate=true
    normal.needsUpdate=true
    changes.versions={before,after:{position:position.version,normal:normal.version,pigment:pigment.version}}
  }
  function update(sample){
    const {head,positions}=pose(channels(sample))
    const swapped=position.array!==positions||normal.array!==shading||source!==positions
    position.array=positions;normal.array=shading
    shading.set(normals.subarray(3*HEAD),3*HEAD)
    if(swapped){
      for(let v=0;v<HEAD;v++){touched[v]=v;shade(positions,v)}
      changes.count=HEAD
    }else changes.count=relight(positions)
    previous.set(positions.subarray(0,3*HEAD))
    source=positions
    changes.full=swapped
    draw(head,sample.pupil)
    return head.raw
  }
  function restore(){
    position.array=original;normal.array=normals
    source=null
    changes.full=true
    draw(model.head,0)
  }
  return {update,restore,changes}
}
