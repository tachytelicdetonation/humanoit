import assert from 'node:assert/strict'
import test from 'node:test'

function fakeIndexedDB(stores,version){
  const opened=[]
  function transaction(names,mode){
    let pending=0,done=false
    const t={mode,objectStore,oncomplete:null,onabort:null,onerror:null}
    const settle=()=>queueMicrotask(()=>{if(!pending&&!done){done=true;t.oncomplete?.()}})
    function request(run){
      const req={}
      pending++
      queueMicrotask(()=>{req.result=run();pending--;req.onsuccess?.();settle()})
      return req
    }
    function objectStore(name){
      assert.ok(names.includes(name),'store '+name+' outside the transaction')
      const data=stores.get(name)
      const write=()=>assert.ok(mode!=='readonly','write in a readonly transaction')
      return {
        get:key=>request(()=>structuredClone(data.get(key))),
        getAll:()=>request(()=>[...data.values()].map(v=>structuredClone(v))),
        put(value,key){write();return request(()=>{data.set(key,structuredClone(value));return key})},
        delete(key){write();return request(()=>{data.delete(key)})},
        openCursor(){
          const keys=[...data.keys()]
          const req={}
          const step=()=>request(()=>{
            const key=keys.shift()
            return key===undefined?null:{key,value:structuredClone(data.get(key)),continue(){forward()}}
          })
          const forward=()=>{const inner=step();inner.onsuccess=()=>{req.result=inner.result;req.onsuccess?.()}}
          forward()
          return req
        }
      }
    }
    settle()
    return t
  }
  const db={
    objectStoreNames:{contains:name=>stores.has(name)},
    createObjectStore(name){stores.set(name,new Map());return db.upgrade.objectStore(name)},
    transaction(names,mode='readonly'){return transaction([names].flat(),mode)}
  }
  return {opened,api:{open(name,next){
    opened.push([name,next])
    const req={result:db}
    queueMicrotask(()=>{
      if(next>version.current){
        req.transaction=db.upgrade=transaction(['projects','assets','projectIndex'],'versionchange')
        const old=version.current
        version.current=next
        req.onupgradeneeded({oldVersion:old})
        req.transaction.oncomplete=()=>req.onsuccess()
      }else req.onsuccess()
    })
    return req
  }}}
}

async function library(t,stores,version){
  const fake=fakeIndexedDB(stores,version)
  globalThis.indexedDB=fake.api
  t.after(()=>{delete globalThis.indexedDB})
  const module=await import('../../src/app/project-library.js?'+Math.random())
  return {...module,opened:fake.opened}
}

const heavy=(id,name,updated)=>({id,updated,thumb:'data:'+id,cloth:[{id:'shirt',preview:{positions:[1,2,3]}}],
  state:{name,engine:'epic',hairHistoryId:'h-'+id,wardrobe:{maps:{a:'x'.repeat(1000)}},look:{faceMap:'y'.repeat(1000)}}})

test('a version 1 library gains a summary index without losing saved projects',async t=>{
  const projects=new Map([['a',heavy('a','Ada',10)],['b',heavy('b','Bo',30)]])
  const assets=new Map([['face:1',{id:'1'}]])
  const stores=new Map([['projects',projects],['assets',assets]])
  const lib=await library(t,stores,{current:1})
  const rows=await lib.listProjects()
  assert.deepEqual(lib.opened,[['forma.library',2]])
  assert.deepEqual(rows,[
    {id:'b',updated:30,thumb:'data:b',state:{name:'Bo',engine:'epic',hairHistoryId:'h-b'}},
    {id:'a',updated:10,thumb:'data:a',state:{name:'Ada',engine:'epic',hairHistoryId:'h-a'}}
  ])
  assert.equal(stores.get('projects').size,2)
  assert.deepEqual(stores.get('projects').get('a'),heavy('a','Ada',10))
  assert.deepEqual(stores.get('assets').get('face:1'),{id:'1'})
})

test('listing can include the full record of the open project',async t=>{
  const stores=new Map([['projects',new Map([['a',heavy('a','Ada',10)],['b',heavy('b','Bo',30)]])],['assets',new Map()]])
  const lib=await library(t,stores,{current:1})
  const rows=await lib.listProjects('a')
  assert.deepEqual(rows.map(r=>r.id),['b','a'])
  assert.deepEqual(rows[1],heavy('a','Ada',10))
  assert.equal(rows[0].cloth,undefined)
  assert.deepEqual(await lib.readSavedProject('b'),heavy('b','Bo',30))
  assert.deepEqual((await lib.listProjects('missing')).map(r=>r.id),['b','a'])
})

test('a missing library starts empty with every store',async t=>{
  const stores=new Map()
  const lib=await library(t,stores,{current:0})
  assert.deepEqual(await lib.listProjects(),[])
  assert.deepEqual([...stores.keys()].sort(),['assets','projectIndex','projects'])
})

test('summaries keep only listing metadata',async t=>{
  const {projectSummary}=await import('../../src/app/project-library.js')
  const row=heavy('a','Ada',10)
  assert.deepEqual(projectSummary(row),{id:'a',updated:10,thumb:'data:a',state:{name:'Ada',engine:'epic',hairHistoryId:'h-a'}})
  assert.deepEqual(projectSummary({id:'c',updated:1,thumb:null,state:{name:'C',engine:'momentum'}}),
    {id:'c',updated:1,thumb:null,state:{name:'C',engine:'momentum',hairHistoryId:undefined}})
})

test('an older tab holding the library cannot stall startup',async t=>{
  const stores=new Map([['projects',new Map([['a',heavy('a','Ada',10)]])],['assets',new Map()]])
  const fake=fakeIndexedDB(stores,{current:1})
  let closed=0,release
  const open=fake.api.open
  globalThis.indexedDB={open(name,version){
    const req=open(name,version),success=()=>req.onsuccess()
    const later=new Promise(resolve=>{release=resolve})
    queueMicrotask(()=>{
      const run=req.onsuccess
      req.onsuccess=()=>{req.onsuccess=run;later.then(()=>{req.result.close=()=>closed++;success()})}
      req.onblocked()
    })
    return req
  }}
  t.after(()=>{delete globalThis.indexedDB})
  const lib=await import('../../src/app/project-library.js?'+Math.random())
  await assert.rejects(lib.listProjects(),/Close other Humanoit tabs/)
  release()
  await new Promise(resolve=>setTimeout(resolve,0))
  assert.equal(closed,1)
  globalThis.indexedDB=fake.api
  assert.deepEqual((await lib.listProjects()).map(r=>r.id),['a'])
})
