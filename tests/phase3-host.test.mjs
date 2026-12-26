import {localScope} from './workspace.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {createHost,postAction} from './host-fixture.mjs'

const host=()=>createHost({workspaceFiles:{scopeOf:async sid => localScope(sid)}})
const session=id=>({id})
const current={path:'a.pdf',page:7,total:20,version:'v1',visible:true,viewRevision:7}
const agent={agent:{session:session('s')}}

async function completeView(h,args,result={path:'a.pdf',page:7,fit:'width',zoom:1}) {
  const pending=h.tool.execute({action:'view',...args},agent)
  const job=(await postAction(h.handler,'s','poll')).json
  assert.equal(job.turn.page,7)
  assert.equal(job.args.action,'view')
  await postAction(h.handler,'s','claim',{id:job.id,token:'t'})
  await postAction(h.handler,'s','ack',{id:job.id,token:'t',result})
  return pending
}

test('view declares fit and zoom controls and forwards a fit without changing page',async()=>{
  const h=host(), declaration=h.tool
  assert.deepEqual(declaration.parameters.fit.enum,['width','page'])
  assert.equal(declaration.parameters.zoom.type,'number')
  await postAction(h.handler,'s','view',current)
  const pending=await completeView(h,{fit:'page'},{path:'a.pdf',page:7,fit:'page',zoom:1})
  assert.deepEqual(await pending,{path:'a.pdf',page:7,fit:'page',zoom:1})
})

test('view forwards a numeric zoom and keeps the current page',async()=>{
  const h=host()
  await postAction(h.handler,'s','view',current)
  const pending=await completeView(h,{zoom:2.5},{path:'a.pdf',page:7,fit:'width',zoom:2.5})
  assert.deepEqual(await pending,{path:'a.pdf',page:7,fit:'width',zoom:2.5})
})

test('view rejects invalid or combined controls before creating a host job',async()=>{
  const h=host()
  await postAction(h.handler,'s','view',current)
  for (const args of [{fit:'bad'},{zoom:.2},{zoom:4.1},{fit:'page',zoom:2}]) {
    const controller=new AbortController()
    const request=h.tool.execute({action:'view',...args},{...agent,signal:controller.signal})
    const result=await Promise.race([
      request,
      new Promise(resolve=>setTimeout(()=>resolve({error:'validation timeout'}),250))
    ])
    controller.abort()
    assert.match(result.error,/view|fit|zoom|范围|同时/i)
    assert.deepEqual((await postAction(h.handler,'s','poll')).json,{})
  }
})
