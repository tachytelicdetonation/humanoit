// The launcher reads browser saves before loading the character engine.
let dbPromise
export const projectSummary=({id,updated,thumb,state})=>({id,updated,thumb,
  state:{name:state?.name,engine:state?.engine,hairHistoryId:state?.hairHistoryId}})
function upgrade(db,t,from){
  for(const key of ['projects','assets'])if(!db.objectStoreNames.contains(key))db.createObjectStore(key)
  if(from>=2)return
  const index=db.createObjectStore('projectIndex')
  if(!from)return
  const rows=t.objectStore('projects').openCursor()
  rows.onsuccess=()=>{
    const cursor=rows.result
    if(!cursor)return
    index.put(projectSummary(cursor.value),cursor.key)
    cursor.continue()
  }
}
function database(){
  if(dbPromise)return dbPromise
  const pending=dbPromise=new Promise((resolve,reject)=>{
    const q=indexedDB.open('forma.library',2)
    q.onupgradeneeded=e=>upgrade(q.result,q.transaction,e.oldVersion)
    q.onblocked=()=>{
      if(dbPromise===pending)dbPromise=null
      reject(Error('Close other Humanoit tabs to update browser saves.'))
    }
    q.onsuccess=()=>{
      const db=q.result
      if(dbPromise!==pending){db.close();return}
      db.onversionchange=()=>{db.close();if(dbPromise===pending)dbPromise=null}
      resolve(db)
    }
    q.onerror=()=>reject(q.error)
  })
  return pending
}
export async function tx(table,mode,fn,extra=[]){
  const db=await database()
  return new Promise((resolve,reject)=>{
    const t=db.transaction([table,...extra],mode),q=fn(t.objectStore(table),t)
    t.oncomplete=()=>resolve(q.result)
    t.onabort=t.onerror=()=>reject(t.error||Error('Cannot access the project library'))
  })
}
const newest=rows=>rows.sort((a,b)=>b.updated-a.updated)
export async function listProjects(full){
  if(!full)return newest(await tx('projectIndex','readonly',t=>t.getAll()))
  let record
  const rows=await tx('projectIndex','readonly',(index,t)=>{
    const read=t.objectStore('projects').get(full)
    read.onsuccess=()=>{record=read.result}
    return index.getAll()
  },['projects'])
  return newest(rows.flatMap(row=>row.id!==full?[row]:record?[record]:[]))
}
export const readSavedProject=id=>tx('projects','readonly',t=>t.get(id))
