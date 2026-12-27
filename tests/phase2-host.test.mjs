import {localScope} from './workspace.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {createHost,postAction} from './host-fixture.mjs'

const host=()=>createHost({workspaceFiles:{scopeOf:async sid => localScope(sid)}})
const session=id=>({id})
const message=id=>({id,source:{kind:'user'}})
const view=(h,id,page,extra={})=>postAction(h.handler,id,'view',{path:'a.pdf',page,total:100,version:'v1',visible:true,viewRevision:page,...extra})
const positions=(h,id)=>JSON.parse(h.contextText(session(id)).split('\n')[1])
function insert(h,id,msg){h.emit('agent/inbox/inserted',{agent:{session:session(id)},message:msg})}
function claim(h,id,msg,turn=1){h.emit('agent/inbox/claimed',{agent:{session:session(id)},message:msg,turn})}

test('claimed messages expose their inserted positions in order',async()=>{
 const h=host(),a=message('a'),b=message('b')
 await view(h,'s',10);insert(h,'s',a)
 await view(h,'s',20);insert(h,'s',b)
 claim(h,'s',a,1)
 assert.deepEqual(positions(h,'s'),[{path:'a.pdf',page:10}])
 claim(h,'s',b,1)
 assert.deepEqual(positions(h,'s'),[{path:'a.pdf',page:10},{path:'a.pdf',page:20}])
})

test('manual paging leaves a message position and queued text read alone',async()=>{
 const h=host(),m=message('m'),controller=new AbortController()
 try {
  await view(h,'s',10);insert(h,'s',m);claim(h,'s',m)
  const pending=h.tool.execute({action:'pages'},{agent:{session:session('s')},signal:controller.signal})
  const job=(await postAction(h.handler,'s','poll')).json
  await view(h,'s',20)
  assert.equal(job.turn.page,10)
  assert.deepEqual(positions(h,'s'),[{path:'a.pdf',page:10}])
  await postAction(h.handler,'s','claim',{id:job.id,token:'t'})
  await postAction(h.handler,'s','ack',{id:job.id,token:'t',result:{path:'a.pdf',page:10,text:'ten'}})
  assert.deepEqual(await pending,{path:'a.pdf',page:10,text:'ten'})
 } finally {controller.abort()}
})

test('a successful navigation updates the captured message only',async()=>{
 const h=host(),m=message('m'),controller=new AbortController()
 try {
  await view(h,'s',10);insert(h,'s',m);claim(h,'s',m)
  const pending=h.tool.execute({action:'navigate',relative:1},{agent:{session:session('s')},signal:controller.signal})
  const job=(await postAction(h.handler,'s','poll')).json
  await postAction(h.handler,'s','claim',{id:job.id,token:'t'})
  await view(h,'s',11,{viewRevision:11})
  await postAction(h.handler,'s','ack',{id:job.id,token:'t',result:{path:'a.pdf',page:11}})
  assert.deepEqual(await pending,{path:'a.pdf',page:11})
  assert.deepEqual(positions(h,'s'),[{path:'a.pdf',page:11}])
 } finally {controller.abort()}
})

test('close and document switch stop old positions; reopen does not revive them',async()=>{
 for(const next of [{path:'a.pdf',page:10,visible:false},{path:'b.pdf',page:1,visible:true}]){
  const h=host(),m=message('m')
  await view(h,'s',10);insert(h,'s',m);claim(h,'s',m)
  await view(h,'s',next.page,{...next,viewRevision:11})
  assert.equal(h.contextText(session('s')),'')
  await view(h,'s',4,{viewRevision:12})
  assert.equal(h.contextText(session('s')),'')
 }
})
