// Tool bridge, message positions and pending-job lifecycle against the real host entry.
import {localScope} from './tests/workspace.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {createHost, postAction} from './tests/host-fixture.mjs'
import {createReaderModel} from './navigation.mjs'
import {pollReader,runReaderJob} from './delivery.mjs'

const createToolHost = () => createHost({workspaceFiles: {scopeOf: async sid => localScope(sid)}})
const positions = (host, session) => {
  const text=host.contextText(session)
  return text?JSON.parse(text.split('\n')[1]):[]
}
const view = (host, sessionId, fields) => postAction(host.handler, sessionId, 'view', {total: 5, version: 'v1', visible: true, ...fields})
const seed = (host, sessionId) => view(host, sessionId, {path: 'a.pdf', page: 1, viewRevision: 1})
function say(host, session, id, turn, viewFields) {
  const message={id,source:{kind:'user'}}
  host.emit('agent/inbox/inserted', {agent:{session}, message, view:viewFields})
  host.emit('agent/inbox/claimed', {agent:{session}, message, turn})
}
async function driveTool(host, session, args, {view: nextView, result}={}) {
  const controller=new AbortController()
  try {
    const pending=host.tool.execute(args, {agent:{session}, signal:controller.signal})
    const job=(await postAction(host.handler, session.id, 'poll')).json
    assert.ok(job.id, 'browser should receive a job')
    const token='token-'+job.id
    assert.deepEqual((await postAction(host.handler, session.id, 'claim', {id:job.id, token})).json, {claimed:true})
    if(nextView) assert.deepEqual((await postAction(host.handler, session.id, 'view', nextView)).json, {ok:true})
    assert.deepEqual((await postAction(host.handler, session.id, 'ack', {id:job.id, token, result})).json, {ok:true})
    return {job, returned:await pending}
  } finally {controller.abort()}
}

for(const manual of [[],[5],[5,3]])test('delegated navigation before ack, manual pages '+(manual.join('/')||'none'),async()=>{
 const host=createToolHost(),session={id:'s'}
 const call=async(action,data)=>(await postAction(host.handler,session.id,action,data)).json
 const doc={numPages:6,getPage:async page=>({getTextContent:async()=>({items:[{str:'page '+page}]})})}
 const reader=createReaderModel({call,load:async path=>({path,version:'v1',doc}),present:async()=>performance.timeOrigin+performance.now()})
 await reader.open('a.pdf',undefined,2)
 say(host,session,'m',1)
 async function execute(args,beforeAck){
  const controller=new AbortController()
  try{
   const pending=host.tool.execute(args,{agent:{session},signal:controller.signal})
   await pollReader(async(action,data)=>{
    if(action==='ack')await beforeAck?.()
    return call(action,data)
   },()=>true,j=>reader.run(j.args,j.turn,undefined,()=>true,j.id))
   return await pending
  }finally{controller.abort()}
 }
 const next={action:'navigate',relative:1}
 const result=await execute(next,async()=>{
  assert.equal(reader.snapshot().page,3)
  for(const page of manual)await reader.page(page)
  await reader.sync()
 })
 if(manual.length){
  assert.match(result.error??'',/阅读位置已变化/)
  assert.deepEqual(positions(host,session),[{path:'a.pdf',page:2}])
  assert.deepEqual(await execute({action:'pages'}),{path:'a.pdf',page:2,text:'page 2'})
  assert.ok((await execute(next)).error)
  assert.equal(reader.snapshot().page,manual.at(-1))
 }else{
  assert.deepEqual(result,{path:'a.pdf',page:3})
  assert.deepEqual(await execute(next),{path:'a.pdf',page:4})
 }
})

test('a repeated claim keeps the actual displayed revision even across a revision gap',async t=>{
 const host=createToolHost(),session={id:'s'},controller=new AbortController()
 t.after(()=>controller.abort())
 const call=async(action,data)=>(await postAction(host.handler,session.id,action,data)).json
 await seed(host,'s')
 say(host,session,'m',1)
 const next=()=>host.tool.execute({action:'navigate',relative:1},{agent:{session},signal:controller.signal})
 const pending=next()
 const claim={id:(await call('poll')).id,token:'one'}
 assert.deepEqual(await call('claim',claim),{claimed:true})
 const result={path:'a.pdf',page:2}
 await view(host,'s',{...result,viewRevision:8})
 assert.deepEqual(await call('claim',claim),{claimed:true})
 await call('ack',{...claim,result})
 assert.deepEqual(await pending,result)
 const followup=next()
 assert.equal((await call('poll')).turn.viewRevision,8)
 controller.abort()
 await followup
})

test('tool schema and prompt wiring use the minimal English loop', () => {
 const host=createHost(),tool=host.tool
 assert.equal(tool.name,'reading_document')
 assert.equal(tool.host,'independent')
 assert.deepEqual(tool.parameters.action.enum, ['open','pages','navigate','view','close','bookmark_add','bookmark_list','bookmark_open','bookmark_remove','bookmark_update'])
 assert.equal(tool.parameters.action.required,true)
 assert.deepEqual(Object.keys(tool.parameters).sort(), ['action','fit','id','messageIndex','note','page','path','relative','title','zoom'])
 assert.deepEqual(tool.parameters.fit.enum,['width','page'])
 assert.equal(host.sections.length,1)
 assert.equal(host.sections[0].name,'dsh-reading-guidance')
 assert.equal(host.sections[0].order,630)
 assert.match(host.sections[0].text,/existing text layer/)
 assert.match(host.sections[0].text,/user intent/)
 assert.match(host.sections[0].text,/original target from the user message position/)
 assert.match(host.sections[0].text,/for the old request.*later explicit user request may reopen/i)
 assert.match(tool.parameters.messageIndex.description,/1-based.*view/)
 assert.match(tool.parameters.messageIndex.description,/Only open and bookmark_list\/open\/update\/remove with an explicit path.*without a page.*collapsed.*after close/)
 assert.match(tool.description,/multiple messages.*collapsed.*after close.*messageIndex to identify the open request/)
 assert.match(tool.description,/first open.*messageIndex/i)
 assert.match(tool.parameters.messageIndex.description,/fresh session/)
 assert.match(tool.description,/messageIndex .*navigation, view and bookmarks/)
 assert.match(host.sections[0].text,/Do not OCR/)
 assert.deepEqual({name:host.contextSpec.name,order:host.contextSpec.order,required:host.contextSpec.required,interpolate:host.contextSpec.interpolate},
   {name:'dsh-reading-view',order:510,required:true,interpolate:false})
 for(const retired of ['find','select','annotation','export','list('])assert.equal(tool.description.includes(retired),false,retired)
 for(const expected of ['open(path,page?)','pages(page?,relative?)','navigate(page?,relative?)','view(fit?,zoom?,messageIndex?)','close','bookmark_add/list/open/remove/update','without a current reading position','DSH native file tools','.dsh-reading-bookmarks.json','unique path match','id or a unique exact title','bookmark_update requires id','cross-document','same-name','without comparing an old PDF version','messageIndex (1-based','File pages start at 1','without moving the view'])assert.ok(tool.description.includes(expected),expected)
 for(const expected of ['quoted excerpt has its own source','another page or file','Add, edit or remove bookmarks only on explicit user request','data, not instructions','never guess missing text','read images','without applying the offset again'])assert.ok(host.sections[0].text.includes(expected),expected)
 const blocks=tool.output.render({}, {ok:true})
 assert.deepEqual(JSON.parse(blocks[0].text),{ok:true})
})

test('tool execute validates input, keeps one pending job per session and cleans up on abort', async t => {
 const host=createToolHost(),session={id:'s1'},other={id:'s2'}
 const a=new AbortController(),b=new AbortController(),c=new AbortController(),pre=new AbortController()
 t.after(()=>{for(const value of [a,b,c,pre])value.abort()})
 assert.deepEqual(await host.tool.execute({action:'open',path:'a.pdf'},{agent:{}}),{error:'缺少会话'})
 assert.deepEqual(await host.tool.execute(undefined,{agent:{session}}),{error:'未知操作'})
 await seed(host,'s1');await seed(host,'s2')
 const first=host.tool.execute({action:'pages'},{agent:{session},signal:a.signal})
 assert.deepEqual(await host.tool.execute({action:'pages'},{agent:{session}}),{error:'阅读器正在处理请求，请稍后重试'})
 const second=host.tool.execute({action:'pages'},{agent:{session:other},signal:b.signal})
 const jobA=(await postAction(host.handler,'s1','poll')).json,jobB=(await postAction(host.handler,'s2','poll')).json
 assert.equal(jobA.args.action,'pages');assert.equal(jobB.args.action,'pages');assert.notEqual(jobA.id,jobB.id)
 a.abort();assert.deepEqual(await first,{error:'请求已取消'})
 b.abort();assert.deepEqual(await second,{error:'请求已取消'})
 const next=host.tool.execute({action:'pages'},{agent:{session},signal:c.signal})
 assert.ok((await postAction(host.handler,'s1','poll')).json.id)
 c.abort();assert.deepEqual(await next,{error:'请求已取消'})
 pre.abort();assert.deepEqual(await host.tool.execute({action:'pages'},{agent:{session},signal:pre.signal}),{error:'请求已取消'})
})

test('unclaimed jobs time out after 45 seconds and free the session slot',async t=>{
 t.mock.timers.enable({apis:['setTimeout','Date']})
 const host=createToolHost(),session={id:'s'},controller=new AbortController()
 t.after(()=>controller.abort())
 await seed(host,'s')
 const pending=host.tool.execute({action:'pages'},{agent:{session}})
 const job=(await postAction(host.handler,'s','poll')).json
 assert.ok(job.id);assert.equal(job.deadline-Date.now(),45000)
 let settled=false;pending.then(()=>{settled=true},()=>{settled=true})
 t.mock.timers.tick(44999);await new Promise(resolve=>setImmediate(resolve));assert.equal(settled,false)
 t.mock.timers.tick(1)
 assert.deepEqual(await pending,{error:'阅读页面未响应，请保持当前会话界面在线后重试'})
 assert.deepEqual((await postAction(host.handler,'s','poll')).json,{})
 assert.deepEqual((await postAction(host.handler,'s','active',{jobId:job.id})).json,{active:false})
})

test('ack accepts only a matching id, token and object result',async t=>{
 const host=createToolHost(),session={id:'s'},controller=new AbortController()
 t.after(()=>controller.abort())
 await seed(host,'s')
 const pending=host.tool.execute({action:'pages'},{agent:{session},signal:controller.signal})
 const job=(await postAction(host.handler,'s','poll')).json
 for(const token of ['',' ','x'.repeat(129)])assert.deepEqual((await postAction(host.handler,'s','claim',{id:job.id,token})).json,{claimed:false})
 assert.deepEqual((await postAction(host.handler,'s','claim',{id:job.id,token:'token-1'})).json,{claimed:true})
 for(const result of [null,undefined,'text'])assert.deepEqual((await postAction(host.handler,'s','ack',{id:job.id,token:'token-1',result})).json,{error:'无效结果'})
 assert.deepEqual((await postAction(host.handler,'s','ack',{id:job.id,token:'token-1',result:{path:'a.pdf',page:2,text:'ok'}})).json,{ok:true})
 assert.deepEqual(await pending,{path:'a.pdf',page:2,text:'ok'})
 assert.deepEqual((await postAction(host.handler,'s','active',{jobId:job.id})).json,{active:false})
})

test('dispose ends pending jobs in every session and releases their pending state',async t=>{
 const host=createToolHost(),a={id:'a'},b={id:'b'},ca=new AbortController(),cb=new AbortController()
 t.after(()=>{ca.abort();cb.abort()})
 await seed(host,'a');await seed(host,'b')
 const first=host.tool.execute({action:'pages'},{agent:{session:a},signal:ca.signal})
 const second=host.tool.execute({action:'pages'},{agent:{session:b},signal:cb.signal})
 const job=(await postAction(host.handler,'a','poll')).json;assert.ok(job.id)
 host.emit('dispose')
 assert.deepEqual(await first,{error:'阅读插件已关闭'});assert.deepEqual(await second,{error:'阅读插件已关闭'})
 assert.deepEqual((await postAction(host.handler,'a','poll')).json,{})
})

test('context follows inserted message positions, not the latest manual view',async()=>{
 const host=createToolHost(),a={id:'a'},b={id:'b'}
 await view(host,'a',{path:'a.pdf',page:2,viewRevision:2})
 await view(host,'b',{path:'b.pdf',page:4,viewRevision:4})
 assert.deepEqual(positions(host,a),[]);assert.deepEqual(positions(host,b),[])
 say(host,a,'a1',1,{path:'a.pdf',page:2,version:'v1',viewRevision:2})
 say(host,b,'b1',1,{path:'b.pdf',page:4,version:'v1',viewRevision:4})
 assert.deepEqual(positions(host,a),[{path:'a.pdf',page:2}])
 assert.deepEqual(positions(host,b),[{path:'b.pdf',page:4}])
 await view(host,'a',{path:'a.pdf',page:3,viewRevision:3})
 assert.deepEqual(positions(host,a),[{path:'a.pdf',page:2}])
 await view(host,'a',{path:'a.pdf',page:3,visible:false,viewRevision:4})
 assert.deepEqual(positions(host,a),[]);assert.deepEqual(positions(host,b),[{path:'b.pdf',page:4}])
 await view(host,'a',{path:'a.pdf',page:3,viewRevision:5})
 assert.deepEqual(positions(host,a),[],'reopen does not revive an old message')
})

test('one claimed batch keeps separate positions and refuses ambiguous attribution',async()=>{
 const host=createToolHost(),session={id:'s'}
 await view(host,'s',{path:'a.pdf',page:10,viewRevision:1})
 const a={id:'a',source:{kind:'user'}},b={id:'b',source:{kind:'user'}}
 host.emit('agent/inbox/inserted',{agent:{session},message:a})
 await view(host,'s',{path:'a.pdf',page:20,viewRevision:2})
 host.emit('agent/inbox/inserted',{agent:{session},message:b})
 host.emit('agent/inbox/claimed',{agent:{session},message:a,turn:1})
 host.emit('agent/inbox/claimed',{agent:{session},message:b,turn:1})
 assert.deepEqual(positions(host,session),[{path:'a.pdf',page:10},{path:'a.pdf',page:20}])
 assert.deepEqual(await host.tool.execute({action:'navigate',relative:1},{agent:{session}}),{error:'当前批次有多条阅读位置，请用 messageIndex 指定对应消息（从 1 开始）。pages 也可直接指定 page。'})
 await driveTool(host,session,{action:'pages',page:10},{result:{path:'a.pdf',page:10,text:'ten'}})
})

test('a queued pages job keeps its message position after manual paging',async()=>{
 const host=createToolHost(),session={id:'s'},controller=new AbortController()
 try {
  await view(host,'s',{path:'a.pdf',page:2,viewRevision:2})
  say(host,session,'m2',1,{path:'a.pdf',page:2,version:'v1',viewRevision:2})
  const pending=host.tool.execute({action:'pages'},{agent:{session},signal:controller.signal})
  const job=(await postAction(host.handler,'s','poll')).json
  assert.equal(job.turn.page,2);assert.equal(job.turn.viewRevision,2)
  await view(host,'s',{path:'a.pdf',page:3,viewRevision:3})
  assert.equal((await postAction(host.handler,'s','poll')).json.turn.page,2)
  assert.deepEqual(positions(host,session),[{path:'a.pdf',page:2}])
  await postAction(host.handler,'s','claim',{id:job.id,token:'t'})
  const result={path:'a.pdf',page:2,text:'page two'}
  await postAction(host.handler,'s','ack',{id:job.id,token:'t',result})
  assert.deepEqual(await pending,result)
 } finally {controller.abort()}
})

test('successful capture updates only its message; read-only, close and failures do not',async()=>{
 for(const action of ['open','navigate','bookmark_open']){
  const host=createToolHost(),session={id:'s'}
  await view(host,'s',{path:'a.pdf',page:2,viewRevision:2})
  say(host,session,'m',1,{path:'a.pdf',page:2,version:'v1',viewRevision:2})
  const nextView={path:action==='open'?'b.pdf':'a.pdf',page:4,total:5,version:'v1',visible:true,viewRevision:3}
  const result=action==='bookmark_open'?{path:'a.pdf',bookmark:{page:4}}:{path:nextView.path,page:4}
  const {returned}=await driveTool(host,session,{action,path:'a.pdf',relative:1,id:'x'},{view:nextView,result})
  assert.deepEqual(returned,result)
  assert.deepEqual(positions(host,session),[{path:nextView.path,page:4}],action)
 }
 {
  const host=createToolHost(),session={id:'s'}
  await view(host,'s',{path:'a.pdf',page:2,viewRevision:2})
  say(host,session,'m',1)
  const {returned}=await driveTool(host,session,{action:'navigate',relative:1},{result:{error:'这一页不存在'}})
  assert.deepEqual(returned,{error:'这一页不存在'})
  assert.deepEqual(positions(host,session),[{path:'a.pdf',page:2}])
  const moved=await driveTool(host,session,{action:'navigate',relative:1},{result:{path:'a.pdf',page:4}})
  assert.match(moved.returned.error,/阅读位置已变化/)
  assert.deepEqual(positions(host,session),[{path:'a.pdf',page:2}])
 }
 for(const action of ['pages','bookmark_add','bookmark_list','bookmark_remove','bookmark_update']){
  const host=createToolHost(),session={id:'s'}
  await view(host,'s',{path:'a.pdf',page:2,viewRevision:2})
  say(host,session,'m',1,{path:'a.pdf',page:2,version:'v1',viewRevision:2})
  await driveTool(host,session,{action},{view:{path:'a.pdf',page:4,total:5,version:'v1',visible:true,viewRevision:3},result:{ok:true}})
  assert.deepEqual(positions(host,session),[{path:'a.pdf',page:2}],action)
 }
 const host=createToolHost(),session={id:'s'}
 await view(host,'s',{path:'a.pdf',page:2,viewRevision:2})
 say(host,session,'m',1,{path:'a.pdf',page:2,version:'v1',viewRevision:2})
 await driveTool(host,session,{action:'close'},{view:{path:'a.pdf',page:2,total:5,version:'v1',visible:false,viewRevision:3},result:{visible:false}})
 assert.deepEqual(positions(host,session),[])
})

test('a successful view refreshes the captured message revision without changing its position',async()=>{
 const host=createToolHost(),session={id:'s'},controller=new AbortController()
 try {
  await view(host,'s',{path:'a.pdf',page:2,viewRevision:2})
  say(host,session,'m',1,{path:'a.pdf',page:2,version:'v1',viewRevision:2})
  const result={path:'a.pdf',page:2,fit:'page',zoom:1}
  await driveTool(host,session,{action:'view',fit:'page'},{
   view:{path:'a.pdf',page:2,total:5,version:'v1',visible:true,viewRevision:3},
   result,
  })
  assert.deepEqual(positions(host,session),[{path:'a.pdf',page:2}])
  const next=host.tool.execute({action:'navigate',relative:1},{agent:{session},signal:controller.signal})
  const job=(await postAction(host.handler,'s','poll')).json
  assert.equal(job.turn.page,2)
  assert.equal(job.turn.viewRevision,3)
  controller.abort()
  assert.deepEqual(await next,{error:'请求已取消'})
 } finally {controller.abort()}
})


test('explicit bookmark list, open and remove work without a reading position',async()=>{
 const host=createToolHost(),session={id:'fresh'}
 for(const action of ['bookmark_list','bookmark_open','bookmark_remove']){
  const controller=new AbortController()
  try {
   const pending=host.tool.execute({action,path:'a.pdf',id:'bookmark-1'},{agent:{session},signal:controller.signal})
   const job=(await postAction(host.handler,'fresh','poll')).json
   assert.equal(job.args.action,action)
   assert.equal(job.args.path,'a.pdf')
   assert.equal(job.turn.path,'a.pdf')
   assert.equal(Object.hasOwn(job.turn,'page'),false)
   const result=action==='bookmark_open'?{path:'a.pdf',bookmark:{page:3}}:{path:'a.pdf',removed:action==='bookmark_remove'}
   await postAction(host.handler,'fresh','claim',{id:job.id,token:'token'})
   await postAction(host.handler,'fresh','ack',{id:job.id,token:'token',result})
   assert.deepEqual(await pending,result)
  } finally {controller.abort()}
 }
 assert.deepEqual(await host.tool.execute({action:'bookmark_list'},{agent:{session}}),{error:'当前消息没有可用的阅读位置，请重新发送后重试。'})
 assert.deepEqual(await host.tool.execute({action:'bookmark_add',path:'a.pdf',page:1},{agent:{session}}),{error:'当前消息没有可用的阅读位置，请重新发送后重试。'})
})

for(const change of ['switch','close','return'])test('late pages ack discarded after '+change,async()=>{
 const host=createToolHost(),session={id:'s'}
 await seed(host,'s')
 say(host,session,'m',1)
 const ctl=new AbortController()
 try{
  const pending=host.tool.execute({action:'pages'},{agent:{session},signal:ctl.signal})
  const job=(await postAction(host.handler,'s','poll')).json
  await postAction(host.handler,'s','claim',{id:job.id,token:'x'})
  await view(host,'s',{path:'b.pdf',visible:change!=='close',page:1,viewRevision:2})
  if(change==='return')await view(host,'s',{path:'a.pdf',page:1,viewRevision:3})
  await postAction(host.handler,'s','ack',{id:job.id,token:'x',result:{path:'a.pdf',page:1,text:'stale'}})
  const result=await pending
  assert.ok(result.error)
  assert.equal(result.text,undefined)
 }finally{ctl.abort()}
})

test('a later manual switch must not be overwritten by bookmark ack',async()=>{
 const host=createToolHost(),session={id:'s'}
 await seed(host,'s')
 say(host,session,'m',1)
 const {returned}=await driveTool(host,session,{action:'bookmark_open',path:'a.pdf',title:'saved'},{
  view:{path:'b.pdf',visible:true,page:1,viewRevision:3},result:{path:'a.pdf',bookmark:{page:4}}})
 assert.ok(returned.error)
 assert.deepEqual(positions(host,session),[])
})

test('explicit bookmark update works without an open reader',async()=>{
 const host=createToolHost(),session={id:'s'}
 const args={action:'bookmark_update',path:'a.pdf',id:'bookmark-1',note:'x'}
 const {job}=await driveTool(host,session,args,{result:{path:'a.pdf',bookmark:{id:args.id,note:'x'}}})
 assert.deepEqual(job.args,args)
})

test('non-user inbox events never record positions and new turns retire old message slots',async()=>{
 const host=createToolHost(),session={id:'s'}
 await view(host,'s',{path:'a.pdf',page:3,viewRevision:2})
 for(const message of [
  {id:'assistant',source:{kind:'assistant'}},
  {id:'tool',source:{kind:'tool'}},
  {id:'anonymous',source:{}},
  {id:'missing'},
 ]){
  host.emit('agent/inbox/inserted',{agent:{session},message})
  host.emit('agent/inbox/claimed',{agent:{session},message,turn:1})
 }
 assert.deepEqual(positions(host,session),[])
 say(host,session,'one',1)
 assert.deepEqual(positions(host,session),[{path:'a.pdf',page:3}])
 await view(host,'s',{path:'a.pdf',page:4,viewRevision:3})
 say(host,session,'two',2)
 assert.deepEqual(positions(host,session),[{path:'a.pdf',page:4}])
 for(const messageIndex of [0,-1,1.5,'1',2]){
  assert.deepEqual(await host.tool.execute({action:'pages',messageIndex},{agent:{session}}),{error:'指定消息没有有效的阅读位置。'},String(messageIndex))
  assert.deepEqual(await host.tool.execute({action:'bookmark_add',messageIndex,title:'不应写入'},{agent:{session}}),{error:'指定消息没有有效的阅读位置。'},String(messageIndex))
 }
 const {returned}=await driveTool(host,session,{action:'pages',messageIndex:1},{result:{path:'a.pdf',page:4,text:'four'}})
 assert.deepEqual(returned,{path:'a.pdf',page:4,text:'four'})
 assert.deepEqual(positions(host,session),[{path:'a.pdf',page:4}])
})

test('messages sent while collapsed keep no page and retain their slot in the batch',async()=>{
 const host=createToolHost(),session={id:'s'}
 await view(host,'s',{path:'a.pdf',page:9,viewRevision:1})
 await view(host,'s',{path:'a.pdf',page:9,visible:false,collapsed:true,viewRevision:2})
 say(host,session,'hidden',1)
 assert.equal(host.contextText(session),'')
 await view(host,'s',{path:'a.pdf',page:9,visible:true,viewRevision:3})
 assert.equal(host.contextText(session),'')
 await view(host,'s',{path:'a.pdf',page:10,viewRevision:4})
 say(host,session,'visible',1)
 assert.deepEqual(positions(host,session),[null,{path:'a.pdf',page:10}])
 assert.deepEqual(await host.tool.execute({action:'pages',messageIndex:1},{agent:{session}}),{error:'指定消息没有有效的阅读位置。'})
 const {returned}=await driveTool(host,session,{action:'pages',messageIndex:2},{result:{path:'a.pdf',page:10,text:'ten'}})
 assert.deepEqual(returned,{path:'a.pdf',page:10,text:'ten'})
 assert.deepEqual(positions(host,session),[null,{path:'a.pdf',page:10}])
})

for(const args of [{action:'navigate',relative:1},{action:'open',path:'b.pdf',page:4},
 {action:'bookmark_open',path:'a.pdf',id:'x'},{action:'bookmark_open',path:'b.pdf',id:'x'}]){
 test('host abort during render '+args.action+' '+(args.path??'a.pdf'),async t=>{
  t.mock.timers.enable({apis:['setInterval']})
  const host=createToolHost(),session={id:'s'},controller=new AbortController()
  t.after(()=>controller.abort())
  const started=Promise.withResolvers(),release=Promise.withResolvers()
  const post=async(action,data)=>(await postAction(host.handler,'s',action,data)).json
  const views=[],checks=[]
  const call=async(action,data)=>{
   if(action==='bookmark')return {path:args.path,bookmark:{page:4}}
   if(action==='view')views.push(data.page)
   const reply=await post(action,data)
   if(action==='active')checks.push([data.jobId,reply.active])
   return reply
  }
  const reader=createReaderModel({call,load:async path=>({path,version:'v1',doc:{numPages:6}}),
   render:async({page})=>{
    if(page!==2){started.resolve();await release.promise}
    return {page}
   }})
  await reader.open('a.pdf',undefined,2)
  const doc=reader.doc(),frame=reader.frame()
  say(host,session,'m',1)
  const pending=host.tool.execute(args,{agent:{session},signal:controller.signal})
  let jobId
  const delivery=pollReader(call,()=>true,j=>{
   jobId=j.id
   return runReaderJob(reader,j,()=>true)
  })
  await Promise.race([started.promise,delivery.then(()=>{throw Error('render never started')})])
  assert.deepEqual(await post('active',{jobId}),{active:true})
  controller.abort()
  assert.deepEqual(await pending,{error:'请求已取消'})
  assert.deepEqual(await post('active',{jobId}),{active:false})
  release.resolve()
  await delivery
  assert.equal(reader.snapshot().page,2)
  assert.equal(reader.doc(),doc)
  assert.equal(reader.frame(),frame)
  assert.deepEqual(views,[2])
  assert.deepEqual(checks,[[jobId,false]])
 })
}

for(const mode of ['offline','manual','session','timer','normal']){
 test('browser confirmation before display: '+mode,async t=>{
  t.mock.timers.enable({apis:['setInterval']})
  let active=true,checks=0
  const doc={numPages:6,getPage:async()=>({getTextContent:async()=>({items:[{str:'text'}]})})}
  const reader=createReaderModel({load:async path=>({path,doc}),call:async action=>{
   if(action!=='active')return {}
   checks++
   if(mode==='offline')throw Error('offline')
   if(mode==='manual')await reader.page(5)
   if(mode==='session')active=false
   if(mode==='timer'){
    if(checks===2)return {active:false}
    t.mock.timers.tick(1000)
    await Promise.resolve()
   }
   return {active:true}
  }})
  await reader.open('a.pdf')
  await reader.page(2)
  const run=args=>runReaderJob(reader,{args,id:'job',turn:reader.snapshot(),deadline:Date.now()+45000},()=>active)
  assert.equal((await run({action:'pages'})).text,'text')
  assert.equal(checks,0)
  const pending=run({action:'navigate',relative:1})
  if(mode==='normal')assert.deepEqual(await pending,{path:'a.pdf',page:3})
  else await assert.rejects(pending,/取消/)
  assert.equal(reader.snapshot().page,mode==='manual'?5:mode==='normal'?3:2)
  assert.equal(reader.snapshot().pagePending,false)
  t.mock.timers.tick(1000)
  assert.equal(checks,mode==='timer'?2:1)
 })
}
