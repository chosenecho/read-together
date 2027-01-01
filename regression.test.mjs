import {localScope} from './tests/workspace.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {createHost,postAction} from './tests/host-fixture.mjs'
import {createReaderModel} from './navigation.mjs'
import {readingContext} from './context.mjs'
import {pollReader} from './delivery.mjs'

function bridge({beforeView=async()=>{},bookmark}={}){
 const session={id:'s'},agent={session}
 const host=createHost({workspaceFiles:{scopeOf:async sid => localScope(sid)}})
 const call=async(action,data)=>{
  if(action==='view')await beforeView(data)
  if(action==='bookmark')return bookmark(data)
  const result=(await postAction(host.handler,'s',action,data)).json
  if(result.error)throw Error(result.error)
  return result
 }
 const m=createReaderModel({call,render:async({page})=>({page}),load:async path=>({
  path,version:'v1',doc:{numPages:100,getPage:async n=>({getTextContent:async()=>({items:[{str:path+'#'+n}]})})}
 })})
 const insert=(id='m',turn=1)=>{
  const message={id,source:{kind:'user'}}
  host.emit('agent/inbox/inserted',{agent,message})
  return ()=>host.emit('agent/inbox/claimed',{agent,message,turn})
 }
 const execute=async args=>{
  const ctl=new AbortController()
  const pending=host.tool.execute(args,{agent,signal:ctl.signal})
  try{
   await pollReader(call,()=>true,j=>m.run(j.args,j.turn,()=>{},()=>true,j.id))
  }finally{ctl.abort()}
  return pending
 }
 const positions=()=>JSON.parse(host.contextText(session).split('\n')[1]||'[]')
 return {m,insert,execute,positions}
}

for(const before of [true,false])test('R-A speech '+(before?'before':'after')+' page display, claim after delayed sync',async()=>{
 const gate=Promise.withResolvers(),start=Promise.withResolvers()
 const {m,insert,execute,positions}=bridge({beforeView:async d=>{
  if(d.page===11){start.resolve();await gate.promise}
 }})
 await m.open('a.pdf',undefined,10)
 let claim=before?insert():null
 const flip=m.locate(11)
 await start.promise
 assert.equal(m.frame().page,11)
 claim??=insert()
 gate.resolve()
 await flip
 claim()
 const page=before?10:11
 assert.deepEqual(positions(),[{path:'a.pdf',page}])
 assert.deepEqual(await execute({action:'pages'}),{path:'a.pdf',page,text:'a.pdf#'+page})
 assert.equal(m.frame().page,11)
})

for(const change of ['switch','close'])test('R-E stale explicit bookmark cannot undo '+change+' but fresh request opens it',async()=>{
 let calls=0
 const {m,insert,execute}=bridge({bookmark:()=>{calls++;return {path:'a.pdf',bookmark:{page:3,title:'p3'}}}})
 await m.open('a.pdf')
 insert()()
 if(change==='switch')await m.open('b.pdf')
 else await m.close()
 const args={action:'bookmark_open',path:'a.pdf',title:'p3'}
 const result=await execute(args)
 assert.deepEqual([calls,m.snapshot().path,m.snapshot().visible,m.frame().page],[0,change==='switch'?'b.pdf':'a.pdf',change==='switch',1])
 assert.ok(result.error)
 insert('fresh',2)()
 assert.equal((await execute(args)).bookmark.page,3)
 assert.deepEqual([m.snapshot().path,m.snapshot().visible,m.frame().page],['a.pdf',true,3])
})

for(const messageIndex of [1,2])test('first open in a fresh batch binds only message '+messageIndex,async()=>{
 const {m,insert,execute,positions}=bridge()
 insert('one')();insert('two')()
 const args={action:'open',path:'a.pdf',page:12}
 assert.deepEqual(positions(),[])
 const missing=await execute(args)
 assert.match(missing.error,/messageIndex/)
 assert.doesNotMatch(missing.error,/重发|重新发送|重开/)
 assert.ok((await execute({...args,messageIndex:3})).error)
 assert.equal((await execute({action:'pages',messageIndex})).error,'指定消息没有有效的阅读位置。')
 assert.equal(m.snapshot().visible,false)
 assert.deepEqual(await execute({...args,messageIndex}),{path:'a.pdf',page:12})
 const expected=[null,null]
 expected[messageIndex-1]={path:'a.pdf',page:12}
 assert.deepEqual(positions(),expected)
 assert.equal((await execute({action:'pages',messageIndex})).text,'a.pdf#12')
 assert.ok((await execute({...args,path:'b.pdf',messageIndex:3-messageIndex})).error)
 assert.deepEqual([m.snapshot().path,m.frame().page],['a.pdf',12])
})

test('first open in a fresh batch respects manual takeover before view sync',async()=>{
 const gate=Promise.withResolvers(),start=Promise.withResolvers()
 const {m,insert,execute}=bridge({beforeView:async d=>{
  if(d.path==='b.pdf'){start.resolve();await gate.promise}
 }})
 insert('one')();insert('two')()
 const manual=m.open('b.pdf',undefined,7)
 await start.promise
 const args={action:'open',path:'a.pdf',page:12,messageIndex:1}
 try{assert.ok((await execute(args)).error)}
 finally{gate.resolve();await manual}
 assert.ok((await execute(args)).error)
 assert.deepEqual([m.snapshot().path,m.frame().page],['b.pdf',7])
})

for(const messageIndex of [2,3])test('open after close binds only new message '+messageIndex,async()=>{
 const {m,insert,execute,positions}=bridge()
 await m.open('a.pdf',undefined,8)
 insert('old')()
 await m.close()
 insert('one')();insert('two')()
 const args={action:'open',path:'a.pdf',page:12}
 assert.deepEqual(positions(),[])
 assert.match((await execute(args)).error,/messageIndex/)
 assert.ok((await execute({...args,messageIndex:1})).error)
 assert.ok((await execute({action:'pages',messageIndex})).error)
 assert.equal(m.snapshot().visible,false)
 assert.deepEqual(await execute({...args,messageIndex}),{path:'a.pdf',page:12})
 const expected=[null,null,null]
 expected[messageIndex-1]={path:'a.pdf',page:12}
 assert.deepEqual(positions(),expected)
 assert.equal((await execute({action:'pages',messageIndex})).text,'a.pdf#12')
})

test('open after close respects manual takeover even before view sync',async()=>{
 const gate=Promise.withResolvers(),start=Promise.withResolvers()
 const {m,insert,execute}=bridge({beforeView:async d=>{
  if(d.path==='b.pdf'){start.resolve();await gate.promise}
 }})
 await m.open('a.pdf')
 await m.close()
 insert('one')();insert('two')()
 const manual=m.open('b.pdf',undefined,7)
 await start.promise
 const args={action:'open',path:'a.pdf',page:12,messageIndex:1}
 try{assert.match((await execute(args)).error,/阅读位置已变化/)}
 finally{gate.resolve();await manual}
 assert.ok((await execute(args)).error)
 assert.deepEqual([m.snapshot().path,m.frame().page],['b.pdf',7])
})

for(const messageIndex of [1,2])test('collapsed batch reopens only the selected request '+messageIndex,async()=>{
 const {m,insert,execute,positions}=bridge()
 await m.open('a.pdf',undefined,12)
 await m.panelVisibility(false)
 insert('one')();insert('two')()
 assert.deepEqual(positions(),[])
 const request={action:'open',path:'a.pdf'}
 const missing=await execute(request)
 assert.match(missing.error,/messageIndex/)
 assert.doesNotMatch(missing.error,/重发|重新发送/)
 for(const index of [0,3,1.5,'1'])assert.ok((await execute({...request,messageIndex:index})).error)
 for(const action of ['pages','view','navigate','bookmark_add','close']){
  const result=await execute({action,messageIndex,...(action==='view'?{zoom:2}:{})})
  assert.equal(result.error,'指定消息没有有效的阅读位置。')
 }
 assert.equal(m.snapshot().visible,false)
 assert.equal((await execute({...request,messageIndex})).page,12)
 assert.equal(m.snapshot().visible,true)
 const expected=[null,null]
 expected[messageIndex-1]={path:'a.pdf',page:12}
 assert.deepEqual(positions(),expected)
 await m.locate(18)
 await m.panelVisibility(false)
 assert.ok((await execute({...request,messageIndex:3-messageIndex})).error)
 assert.deepEqual([m.snapshot().visible,m.frame().page],[false,18])
})

test('batch reads both pages through tool, view adjustments and navigation use actual model results',async()=>{
 const {m,insert,execute,positions}=bridge()
 await m.open('a.pdf',undefined,10)
 const first=insert('one')
 await m.locate(20)
 const second=insert('two')
 first();second()
 for(const page of [10,20]){
  assert.equal((await execute({action:'pages',page})).text,'a.pdf#'+page)
  assert.equal(m.frame().page,20)
 }
 const request={action:'view',zoom:1.75}
 const missing=await execute(request)
 assert.match(missing.error,/messageIndex/)
 assert.doesNotMatch(missing.error,/重发|分条|重新发送/)
 assert.ok((await execute({...request,messageIndex:1})).error)
 assert.equal(m.snapshot().zoom,1)
 assert.equal((await execute({...request,messageIndex:2})).zoom,1.75)
 assert.equal(m.snapshot().zoom,1.75)
 assert.equal((await execute({action:'view',fit:'page',messageIndex:2})).fit,'page')
 assert.equal(m.snapshot().fit,'page')
 assert.equal(m.frame().page,20)
 assert.deepEqual(positions(),[{path:'a.pdf',page:10},{path:'a.pdf',page:20}])
 insert('third',2)()
 assert.equal((await execute({action:'view',zoom:1.5})).zoom,1.5)
 assert.equal(m.snapshot().zoom,1.5)
 assert.equal((await execute({action:'navigate',relative:1})).page,21)
 assert.deepEqual(positions(),[{path:'a.pdf',page:21}])
 assert.equal((await execute({action:'pages'})).text,'a.pdf#21')
})

test('fresh explicit open without message metadata starts at page one',async()=>{
 const {execute,m}=bridge()
 assert.deepEqual(await execute({action:'open',path:'a.pdf'}),{path:'a.pdf',page:1})
 assert.equal(m.frame().page,1)
})

test('R-A claimed message corrected when its already visible page arrives late',async()=>{
 const gate=Promise.withResolvers(),start=Promise.withResolvers()
 const {m,insert,execute,positions}=bridge({beforeView:async d=>{
  if(d.page===11){start.resolve();await gate.promise}
 }})
 await m.open('a.pdf',undefined,10)
 const flip=m.locate(11)
 await start.promise
 insert()()
 gate.resolve()
 await flip
 assert.deepEqual(positions(),[{path:'a.pdf',page:11}])
 assert.equal((await execute({action:'pages'})).text,'a.pdf#11')
})

test('mixed messages retain an empty slot for the one sent without a document',async()=>{
 const {m,insert,positions}=bridge()
 const first=insert('one')
 await m.open('a.pdf')
 const second=insert('two')
 first();second()
 assert.deepEqual(positions(),[null,{path:'a.pdf',page:1}])
})

test('guidance permits readable OCR layers and autonomous presentation while honoring instructions',()=>{
 const host=createHost()
 const guidance=host.sections[0].text
 assert.match(guidance,/existing OCR/i)
 assert.match(guidance,/explicit display/i)
 for(const text of [guidance,host.tool.description]){
  assert.doesNotMatch(text,/(navigate|change pages|changes pages|changes fit or zoom) only (when the user explicitly asks|on explicit user request)|native text (layer )?only/i)
 }
})

test('reading choices follow the conversation without a prescribed quote workflow',()=>{
 const host=createHost()
 const guidance=host.sections[0].text,description=host.tool.description
 assert.match(guidance,/choose material and how to answer based on user intent, the conversation/)
 assert.doesNotMatch(description,/explicit display|choose material|data, not instructions/i)
 assert.doesNotMatch(guidance,/bookmark_update|messageIndex|bookmark_list/)
 for(const text of [guidance,description,readingContext({path:'a.pdf',page:2})]){
  assert.doesNotMatch(text,/read its source page|adjacent pages|quote only that page|when asked about both|before explaining|read (?:the )?(?:whole|entire|full) page/i)
 }
})

test('mixed batch with one valid position can navigate that message only',async()=>{
 const {m,insert,execute,positions}=bridge()
 const first=insert('one')
 await m.open('a.pdf')
 const second=insert('two')
 first();second()
 assert.equal((await execute({action:'navigate',relative:1})).page,2)
 assert.deepEqual(positions(),[null,{path:'a.pdf',page:2}])
})

test('fit zoom follows the painted viewport scale',async()=>{
 const {createReaderUI}=await import('./ui.mjs')
 const {createReaderModel}=await import('./navigation.mjs')
 const m=createReaderModel({call:async()=>({}),load:async path=>({path,doc:{numPages:1}})})
 await m.open('a.pdf')
 const Zoom=()=>null
 let control
 let hook=0
 const react={createElement:(type,props)=>{if(type===Zoom)control=props;return {}},
  useState:v=>[hook++===0?{view:{scale:0.68}}:v,()=>{}],useRef:()=>({}),useEffect:()=>{},useSyncExternalStore:(_,snapshot)=>snapshot()}
 createReaderUI(react,Zoom,()=>m,()=>{},null)({sessionId:'s'})
 assert.equal(control.zoom,0.68)
})

test('paint monitor correlates canvas success, failure and cancellation by revision',async()=>{
 const {createPaintMonitor}=await import('./page-render.mjs')
 const monitor=createPaintMonitor()
 monitor.report(1)
 assert.ok(Number.isFinite(await monitor.wait(1)))
 const next=monitor.wait(2)
 monitor.report(1)
 monitor.report(2,Error('draw failed'))
 await assert.rejects(next,/draw failed/)
 const closed=monitor.wait(3)
 monitor.invalidate(4)
 await assert.rejects(closed,/取消/)
})

test('same-path hidden bookmark display failure restores hidden frame and reading position',async()=>{
 const m=createReaderModel({call:async action=>action==='bookmark'?{path:'a.pdf',bookmark:{page:3}}:{ok:true},
  load:async path=>({path,doc:{numPages:3}}),render:async({page})=>({page})})
 await m.open('a.pdf')
 await m.close()
 await assert.rejects(m.run({action:'bookmark_open',path:'a.pdf'},{path:'a.pdf'},()=>{throw Error('cannot show')}),/cannot show/)
 assert.deepEqual([m.snapshot().visible,m.frame().page,m.snapshot().page],[false,1,1])
})

test('manual page render in progress has priority over late navigation',async()=>{
 const gate=Promise.withResolvers()
 const m=createReaderModel({call:async()=>({ok:true}),load:async path=>({path,doc:{numPages:3}}),
  render:async({page})=>{if(page===3)await gate.promise;return {page}}})
 await m.open('a.pdf')
 const turn=m.snapshot(),manual=m.locate(3)
 const late=m.run({action:'navigate',page:2},turn,undefined,()=>true,'job')
 const check=assert.rejects(late)
 gate.resolve()
 await Promise.all([manual,check])
 assert.equal(m.frame().page,3)
})

test('R-A pages can execute while view synchronization is still blocked',async()=>{
 const gate=Promise.withResolvers(),start=Promise.withResolvers()
 const {m,insert,execute}=bridge({beforeView:async d=>{
  if(d.page===11){start.resolve();await gate.promise}
 }})
 await m.open('a.pdf',undefined,10)
 const flip=m.locate(11)
 await start.promise
 insert()()
 try{assert.equal((await execute({action:'pages'})).text,'a.pdf#11')}
 finally{gate.resolve();await flip}
})

test('batch navigation selects by message order without exposing internal identifiers',async()=>{
 const {m,insert,execute,positions}=bridge()
 await m.open('a.pdf',undefined,10)
 const first=insert('one')
 await m.locate(20)
 const second=insert('two')
 first();second()
 assert.ok((await execute({action:'navigate',relative:1})).error)
 assert.ok((await execute({action:'navigate',relative:1,messageIndex:3})).error)
 assert.equal((await execute({action:'navigate',relative:1,messageIndex:2})).page,21)
 assert.deepEqual(positions(),[{path:'a.pdf',page:10},{path:'a.pdf',page:21}])
 assert.equal((await execute({action:'pages',page:10})).text,'a.pdf#10')
 assert.equal((await execute({action:'pages',messageIndex:2})).text,'a.pdf#21')
})

test('open cannot silently ignore relative alongside an explicit page',async()=>{
 const {m,insert,execute}=bridge()
 await m.open('a.pdf')
 insert()()
 assert.ok((await execute({action:'open',path:'b.pdf',page:2,relative:1})).error)
 assert.equal(m.snapshot().path,'a.pdf')
})

test('bookmark add cannot bypass page limits by naming another PDF',async()=>{
 let writes=0
 const {m,insert,execute}=bridge({bookmark:()=>{writes++;return {}}})
 await m.open('a.pdf')
 insert()()
 assert.ok((await execute({action:'bookmark_add',path:'b.pdf',page:101})).error)
 assert.equal(writes,0)
 assert.equal(m.snapshot().path,'a.pdf')
})

test('new bookmark keeps the page at form creation and a refresh failure does not invite duplicate saves',async()=>{
 const {createReaderUI}=await import('./ui.mjs')
 const values=[],writes=[]
 let hook=0,nodes=[]
 const m=createReaderModel({call:async(a,d)=>{
  if(a==='bookmark'){
   if(d.args.action==='bookmark_list')throw Error('refresh failed')
   writes.push(d.args.page??d.view.page)
  }
  return {}
 },load:async path=>({path,doc:{numPages:5}})})
 const react={createElement:(type,props,...children)=>{const node={type,props,children};nodes.push(node);return node},
  useState:v=>{const i=hook++;if(!(i in values))values[i]=v;return [values[i],next=>values[i]=next]},
  useRef:()=>({}),useEffect:()=>{},useSyncExternalStore:(_,snapshot)=>snapshot()}
 const Reader=createReaderUI(react,()=>null,()=>m,()=>{},null)
 function render(){nodes=[];hook=0;Reader({sessionId:'s'})}
 await m.open('a.pdf')
 m.set({panel:'bookmarks'})
 render()
 nodes.find(x=>x.props?.['aria-label']==='新增书签').props.onClick()
 await m.locate(3)
 render()
 assert.ok(nodes.some(n=>n.type==='h3'&&n.children.includes('新增书签')))
 nodes.find(x=>x.type==='form'&&x.children.some(y=>y?.type==='label')).props.onSubmit({preventDefault(){}})
 await new Promise(resolve=>setImmediate(resolve))
 assert.deepEqual(writes,[1])
 assert.equal(m.snapshot().panel,'bookmarks')
 assert.match(m.snapshot().status,/已保存.*刷新失败/)
})

test('R-C explicit external book page validated using its own page count without moving view',async()=>{
 let writes=0,destroyed=0;const calls=[]
 const m=createReaderModel({load:async path=>({path,doc:{path,numPages:path==='a.pdf'?4:2,destroy(){destroyed++}}}),
  render:async({doc,page})=>({doc,page}),
  call:async(a,d)=>{
   calls.push([a,d])
   if(a==='bookmark'&&d.args.action==='bookmark_add'){
    writes++
    assert.equal(d.view.path,'b.pdf')
    assert.equal(d.view.total,2)
   }
   return {}
  }})
 await m.open('a.pdf')
 const doc=m.doc(),views=calls.filter(([a])=>a==='view').length,revision=m.snapshot().viewRevision
 const state=()=>{
  const s=m.snapshot(),f=m.frame()
  return {path:s.path,page:s.page,total:s.total,version:s.version,visible:s.visible,
   zoom:s.zoom,fit:s.fit,viewRevision:s.viewRevision,
   framePage:f.page,framePath:f.doc.path,frameDoc:f.doc===doc}
 }
 const original={path:'a.pdf',page:1,total:4,version:'',visible:true,
  zoom:1,fit:'width',viewRevision:revision,framePage:1,framePath:'a.pdf',frameDoc:true}
 assert.deepEqual(state(),original)
 await assert.rejects(m.run({action:'bookmark_add',path:'b.pdf',page:3},m.snapshot()),/页/)
 assert.equal(writes,0)
 await m.run({action:'bookmark_add',path:'b.pdf',page:2},m.snapshot())
 assert.equal(writes,1)
 assert.equal(destroyed,2)
 assert.deepEqual(state(),original)
 assert.equal(m.doc(),doc)
 assert.equal(calls.filter(([a])=>a==='view').length,views)
 assert.deepEqual(m.snapshot().bookmarks,[])
 assert.deepEqual(calls.filter(([a,d])=>a==='bookmark'&&d.args.action==='bookmark_list').map(([,d])=>d.view.path),['b.pdf'])
})

test('fresh message without a displayed page cannot borrow a later manual opening',async()=>{
 const {m,insert,execute}=bridge()
 insert()()
 await m.open('b.pdf')
 assert.ok((await execute({action:'pages'})).error)
 assert.ok((await execute({action:'open',path:'a.pdf'})).error)
 assert.equal(m.snapshot().path,'b.pdf')
})

test('reader exposes pending page state and retains status with a page label',async()=>{
 const {createReaderUI}=await import('./ui.mjs')
 const {m}=bridge()
 await m.open('a.pdf')
 m.set({pagePending:true,status:'正在加载',pageLabels:['iii']})
 const nodes=[]
 const react={createElement:(type,props,...children)=>{nodes.push({type,props,children});return {}},
  useState:v=>[v,()=>{}],useRef:()=>({}),useEffect:()=>{},useSyncExternalStore:(_,snapshot)=>snapshot()}
 createReaderUI(react,()=>null,()=>m,()=>{},null)({sessionId:'s'})
 assert.equal(nodes.find(x=>x.props?.className==='rd-paper').props['aria-busy'],true)
 assert.match(nodes.find(x=>x.props?.className?.startsWith('rd-status ')).children.join(''),/iii/)
})

test('an empty text layer reports missing text without disturbing the page',async()=>{
 const {makePanels}=await import('./page-layer.mjs')
 let status=''
 const react={createElement:()=>null,useRef:()=>({current:{replaceChildren(){},style:{setProperty(){}}}}),useEffect:fn=>fn()}
 const {Layer}=makePanels(react,class{async render(){}})
 Layer({m:{set:patch=>{status=patch.status}},s:{},frame:{view:{scale:1},pdfPage:{getTextContent:async()=>({items:[{str:'  '}]})}}})
 await new Promise(resolve=>setImmediate(resolve))
 assert.match(status,/没有可提取/)
})

test('sidebar collapse during an in-flight AI open cannot steal focus on completion',async()=>{
 const gate=Promise.withResolvers()
 let show=0
 const m=createReaderModel({call:async()=>({ok:true}),load:async path=>({path,doc:{numPages:2}}),
   render:async({page})=>{if(page===2)await gate.promise;return {page}}})
 await m.open('a.pdf')
 const open=m.run({action:'open',path:'b.pdf',page:2},m.snapshot(),()=>show++,()=>true,'job')
 await new Promise(resolve=>setImmediate(resolve))
 await m.panelVisibility(false)
 gate.resolve()
 await assert.rejects(open)
 assert.equal(show,0)
 assert.equal(m.snapshot().visible,false)
})

test('Esc from a bookmark form returns to its list before dismissing the sidebar',async()=>{
 const {createReaderUI}=await import('./ui.mjs')
 const {m}=bridge()
 await m.open('a.pdf')
 m.set({panel:'save'})
 let root
 const react={createElement:(type,props)=>{if(type==='section')root=props;return {}},
  useState:v=>[v,()=>{}],useRef:()=>({}),useEffect:()=>{},useSyncExternalStore:(_,snapshot)=>snapshot()}
 createReaderUI(react,()=>null,()=>m,()=>{},null)({sessionId:'s'})
 root.onKeyDown({key:'Escape',preventDefault(){},stopPropagation(){}})
 assert.equal(m.snapshot().panel,'bookmarks')
})

// Small, valid, uncompressed PDF files make extraction and file replacement
// reproducible without an OCR service or a browser canvas.
function samplePDF(lines){
 const objects=['<< /Type /Catalog /Pages 2 0 R >>',
  '<< /Type /Pages /Count '+lines.length+' /Kids ['+lines.map((_,i)=>(4+2*i)+' 0 R').join(' ')+'] >>',
  '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>']
 for(const line of lines){
  const stream='BT /F1 10 Tf 12 100 Td ('+line+') Tj ET'
  objects.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300000 200] /Resources << /Font << /F1 3 0 R >> >> /Contents '+(objects.length+2)+' 0 R >>',
   '<< /Length '+stream.length+' >>\nstream\n'+stream+'\nendstream')
 }
 let pdf='%PDF-1.7\n'
 const offsets=[]
 for(const object of objects){
  offsets.push(String(pdf.length).padStart(10,'0')+' 00000 n \n')
  pdf+=offsets.length+' 0 obj\n'+object+'\nendobj\n'
 }
 const start=pdf.length
 pdf+='xref\n0 '+(objects.length+1)+'\n0000000000 65535 f \n'+offsets.join('')+
  'trailer\n<< /Size '+(objects.length+1)+' /Root 1 0 R >>\nstartxref\n'+start+'\n%%EOF\n'
 return new TextEncoder().encode(pdf)
}

test('packed PDF.js keeps page bounds local across a cancelled switch and concurrent readers',async t=>{
 // Use the built client and its worker. Legacy initialization supplies Node's DOM classes.
 await import('pdfjs-dist/legacy/build/pdf.mjs')
 const {readFile}=await import('node:fs/promises')
 const bundle=await readFile(new URL('./bundle.js',import.meta.url),'utf8')
 const capture={__ModuleLoader__:{load(){}}}
 const mount='window.__ModuleLoader__.load('
 // Capture only the local copy in this test. No test hook in the installed plugin.
 Function('window',bundle.replace(mount,'window.pdf={getDocument,GlobalWorkerOptions};'+mount))(capture)
 const {getDocument,GlobalWorkerOptions}=capture.pdf
 GlobalWorkerOptions.workerSrc=new URL('./pdf.worker.mjs',import.meta.url).href
 const {readPageText}=await import('./navigation.mjs')
 const load=lines=>getDocument({data:samplePDF(lines),isEvalSupported:false,verbosity:0}).promise
 const long=await load(['one','two','three','four','five'])
 t.after(()=>long.destroy())
 assert.equal((await readPageText(long,4)).text,'four')
 const cancelled=await load(['temporary'])
 await cancelled.destroy()
 assert.equal((await readPageText(long,4)).text,'four')
 assert.equal((await readPageText(long,5)).text,'five')
 const short=await load(['single'])
 t.after(()=>short.destroy())
 const other=await load(['a','b','c'])
 t.after(()=>other.destroy())
 const readings=await Promise.all([readPageText(long,5),readPageText(short,1),readPageText(other,2)])
 assert.deepEqual(readings.map(v=>v.text),['five','single','b'])
 for(const n of [0,1.5,2])await assert.rejects(short.getPage(n),/Invalid page request/)
 await assert.rejects(long.getPage(6),/Invalid page request/)
})

test('PDF.js extracts real limit pages and resolves replaced book bytes at the same path',async()=>{
 const {getDocument}=await import('pdfjs-dist/legacy/build/pdf.mjs')
 const {createReaderModel,readPageText}=await import('./navigation.mjs')
 const {fileURLToPath}=await import('node:url')
 const standardFontDataUrl=fileURLToPath(new URL('./node_modules/pdfjs-dist/standard_fonts/',import.meta.url)).replaceAll('\\','/')
 const loadPDF=lines=>getDocument({data:samplePDF(lines),standardFontDataUrl,isEvalSupported:false}).promise
 const pdf=await loadPDF(['x'.repeat(19999),'y'.repeat(20000),'z'.repeat(20001),''])
 try{
  for(const [i,c] of ['x','y','z'].entries()){
   const value=await readPageText(pdf,i+1)
   assert.equal(value.text.length,Math.min(19999+i,20000))
   assert.ok(value.text===c.repeat(value.text.length))
   assert.equal(value.truncated,i===2)
  }
  await assert.rejects(readPageText(pdf,4),/没有可提取/)
 }finally{await pdf.destroy()}

 let lines=['old one','old two'],version='v1'
 const m=createReaderModel({load:async path=>({doc:await loadPDF(lines),version,path}),
  call:async(action,data)=>action==='bookmark'?{path:'book.pdf',bookmark:{page:2},reload:version!==data.view.version}:{ok:true},
  render:async({doc,page})=>readPageText(doc,page)})
 await m.open('book.pdf')
 try{
  const open=()=>m.run({action:'bookmark_open',id:'saved'},m.snapshot())
  lines=['new one','new two'];version='v2'
  await open()
  assert.equal(m.frame().text,'new two')
  assert.equal((await m.run({action:'pages'},m.snapshot())).text,'new two')
  lines=['short'];version='v3'
  await assert.rejects(open(),/有效文件页序/)
  assert.equal(m.frame().text,'new two')
 }finally{await m.doc().destroy()}
})

test('rejected relative navigation gives the exact original text target without moving the page',async()=>{
 const {m,insert,execute,positions}=bridge()
 await m.open('a.pdf',undefined,10)
 insert()()
 await m.locate(20)
 const result=await execute({action:'navigate',relative:1})
 assert.match(result.error,/阅读位置已变化/)
 assert.match(result.error,/pages\(page=11\)/)
 assert.doesNotMatch(result.error,/100/)
 assert.deepEqual(positions(),[{path:'a.pdf',page:10}])
 assert.equal((await execute({action:'pages',relative:1})).text,'a.pdf#11')
 assert.equal(m.frame().page,20)
})

for(const early of [true,false])test('manual switch preserves message slots, first claimed '+(early?'before':'after')+' switch',async()=>{
 const {m,insert,execute,positions}=bridge()
 await m.open('a.pdf')
 const first=insert('one')
 if(early)first()
 await m.open('b.pdf',undefined,7)
 if(!early)first()
 insert('two')()
 assert.deepEqual(positions(),[null,{path:'b.pdf',page:7}])
 assert.ok((await execute({action:'navigate',messageIndex:1,relative:1})).error)
 assert.equal((await execute({action:'navigate',messageIndex:2,relative:1})).page,8)
 assert.deepEqual(positions(),[null,{path:'b.pdf',page:8}])
})

test('delegated document switch retains the originating message slot',async()=>{
 const {m,insert,execute,positions}=bridge()
 await m.open('a.pdf')
 insert('one')()
 insert('two')()
 assert.equal((await execute({action:'open',messageIndex:2,path:'b.pdf',page:5})).page,5)
 assert.deepEqual(positions(),[null,{path:'b.pdf',page:5}])
 assert.ok((await execute({action:'pages',messageIndex:1})).error)
 assert.equal((await execute({action:'pages',messageIndex:2})).text,'b.pdf#5')
})

for(const claimed of [false,true])test('R1 submission snapshot binds only its own '+(claimed?'claimed':'queued')+' message',async()=>{
 const host=createHost({workspaceFiles:{scopeOf:async sid=>localScope(sid)}})
 const at=Date.now()-1000
 const view=(page,extra={})=>({path:'a.pdf',version:'v1',page,visible:true,viewRevision:page,displayedAt:at+page,...extra})
 const post=(sid,action,data)=>postAction(host.handler,sid,action,data)
 const bind=(sid,requestId,page,extra={})=>post(sid,'submission',{requestId,time:at+15,...view(page,extra)})
 const positions=sid=>JSON.parse(host.contextText({id:sid}).split('\n')[1]||'[]').map(p=>p?.page)
 const insert=(sid,id,rpcId,turn=1)=>{
  const e={agent:{session:{id:sid}},message:{id,source:{kind:'user',rpcId}},turn}
  host.emit('agent/inbox/inserted',e)
  return ()=>host.emit('agent/inbox/claimed',e)
 }
 for(const sid of ['s','other'])await post(sid,'view',view(10))
 const a=insert('s','a','req-a'),b=insert('s','b','req-b')
 insert('other','c','req-a')()
 if(claimed){a();b()}
 await bind('s','wrong',13)
 await bind('s','req-a',12,{version:'old'})
 await bind('s','req-a',18) // painted after this submission
 await bind('s','req-b',14)
 await bind('s','req-a',12)
 if(!claimed){a();b()}
 assert.deepEqual(positions('s'),[12,14])
 assert.deepEqual(positions('other'),[10])
 assert.doesNotMatch(host.contextText({id:'s'}),/req-|rpcId|requestId|displayedAt|viewRevision/)
 await post('s','view',view(11))
 await bind('s','req-b',11)
 assert.deepEqual(positions('s'),[12,14])
 insert('s','fresh','fresh',2)()
 assert.deepEqual(positions('s'),[11])
 await bind('s','req-a',12)
 assert.deepEqual(positions('s'),[11])
 await post('s','view',view(20,{displayedAt:Date.now()+100}))
 await bind('s','fresh',12)
 insert('s','latest','latest',3)()
 assert.deepEqual(positions('s'),[20])
})

for(const claimed of [false,true])test('R2 hidden submission binds only its '+(claimed?'claimed':'queued')+' message and permits a fresh open',async()=>{
 const host=createHost({workspaceFiles:{scopeOf:async sid=>localScope(sid)}})
 const session={id:'s'},agent={session},at=Date.now()-1000
 const post=async(action,data)=>(await postAction(host.handler,session.id,action,data)).json
 const visible={path:'a.pdf',version:'v1',page:9,visible:true,displayedAt:at,viewRevision:1}
 const hidden={path:'a.pdf',version:'v1',visible:false,collapsed:true,displayedAt:at+1,viewRevision:2,requestId:'fold',time:at+2}
 const insert=(id,turn)=>{
  const event={agent,message:{id,source:{kind:'user',rpcId:id}},turn}
  host.emit('agent/inbox/inserted',event)
  return ()=>host.emit('agent/inbox/claimed',event)
 }
 await post('view',visible)
 insert('visible',1)()
 const claim=insert('fold',1)
 if(claimed)claim()
 await post('submission',{...hidden,version:'old'})
 await post('submission',{...hidden,displayedAt:at+3})
 await post('submission',hidden)
 if(!claimed)claim()
 const slots=()=>JSON.parse(host.contextText(session).split('\n')[1]||'[]')
 assert.deepEqual(slots(),[{path:'a.pdf',page:9},null])
 insert('fresh',2)()
 assert.deepEqual(slots(),[{path:'a.pdf',page:9}])
 const second=insert('renewed',3)
 second()
 await post('submission',{...hidden,requestId:'renewed'})
 assert.equal(host.contextText(session),'')
 await post('submission',{...visible,page:12,viewRevision:3,requestId:'renewed',time:at+3})
 assert.equal(host.contextText(session),'')
 const ctl=new AbortController()
 const pending=host.tool.execute({action:'open',path:'b.pdf',page:5},{agent,signal:ctl.signal})
 try{
  const job=await post('poll',{})
  assert.equal(job.turn?.viewRevision,2)
  assert.equal(job.turn.page,undefined)
  assert.equal(job.turn.path,undefined)
 }finally{ctl.abort();await pending}
})

// Exercise the queued turn, a polled copy and a claimed copy. For pages,
// also deliver a finished job's response after the current correction.
for(const [stage,action] of [
 ['pre-poll','bookmark_add'], ['poll','navigate'], ['pre-poll','open'], ['claim','open']
])test('R1/R2 delivery '+stage+' corrects the pending '+action+' before execution',()=>verifyDelivery(stage,action))

test('R1/R2 delivery claim ignores an older job response arriving last',()=>verifyDelivery('claim','pages',true))

async function verifyDelivery(stage,action,prior=false){
 const hidden=action==='open',agent={session:{id:'s'}}
 const host=createHost({workspaceFiles:{scopeOf:async sid=>localScope(sid)}})
 const post=async(action,data)=>(await postAction(host.handler,'s',action,data)).json
 const first=Promise.withResolvers(),resend=Promise.withResolvers(),bound=Promise.withResolvers()
 const older=Promise.withResolvers(),answered=Promise.withResolvers(),previous=Promise.withResolvers()
 const saved=[]
 let writes=0,copy,priming=prior
 const call=async(kind,data)=>{
  if(kind==='bookmark'){
   if(data.args.action==='bookmark_list')return {bookmarks:saved}
   const bookmark={page:data.view.page}
   saved.push(bookmark)
   return {path:data.view.path,bookmark}
  }
  if(kind==='view'&&++writes===2)await (priming?previous:first).promise
  else if(kind==='view'&&writes===3)await resend.promise
  const reply=await post(kind,data)
  if(kind==='submission'&&data.requestId==='prior'){
   answered.resolve()
   await older.promise
  }else if(kind==='submission')bound.resolve()
  return reply
 }
 const m=createReaderModel({call,render:async({page})=>({page}),load:async path=>({
  path,version:'v1',doc:{numPages:24,getPage:async page=>({getTextContent:async()=>({items:[{str:path+'#'+page}]})})}
 })})
 const settle=()=>new Promise(resolve=>setImmediate(resolve))
 const insert=(id,turn)=>{
  const event={agent,turn,message:{id,source:{kind:'user',rpcId:id}}}
  host.emit('agent/inbox/inserted',event)
  host.emit('agent/inbox/claimed',event)
 }
 await m.open('a.pdf',undefined,hidden||prior?9:10)
 if(prior){
  const paint=m.locate(10)
  await settle()
  const sent=performance.timeOrigin+performance.now()
  insert('prior',1)
  const old=host.tool.execute({action:'pages'},{agent})
   m.syncSubmission('prior',sent,m.captureSubmission())
  await answered.promise // The host already corrected this job. Delay only the response.
  await pollReader(call,()=>true,j=>m.run(j.args,j.turn,()=>{},()=>true,j.id))
  assert.equal((await old).page,10)
  previous.resolve()
  await paint
  priming=false
  writes=1
 }
 const slow=hidden?m.panelVisibility(false):m.locate(11)
 await settle()
 const painted=hidden?slow:m.locate(12)
 await settle()
 assert.deepEqual([m.snapshot().visible,m.frame().page],[!hidden,hidden?9:12])
 const time=performance.timeOrigin+performance.now()
  m.syncOnSend()
  const frame=m.captureSubmission()
  insert('own',2)
 const args=hidden?{action,path:'b.pdf',page:5}:action==='navigate'?{action,relative:1}:{action}
 const ctl=new AbortController(),job=host.tool.execute(args,{agent,signal:ctl.signal})
 async function correct(){
   m.syncSubmission('own',time,frame)
  await bound.promise
  await settle()
  const manual=hidden?null:m.locate(20)
  await settle()
  first.resolve()
  await Promise.all([slow,painted,manual])
  resend.resolve()
  await settle()
  older.resolve()
  await settle()
 }
 try{
  if(stage==='pre-poll')await correct()
  await pollReader(async(kind,data)=>{
   const reply=await call(kind,data)
   if(kind==='poll')copy=reply.turn
   if(kind===stage)await correct()
   return reply
  },()=>true,j=>m.run(j.args,j.turn,()=>{},()=>true,j.id))
  const out=await job
  assert.doesNotMatch(JSON.stringify(copy),/rpcId|requestId|messageId/)
  if(hidden)assert.deepEqual([out.path,out.page,m.snapshot().visible,m.snapshot().path,m.frame().page],['b.pdf',5,true,'b.pdf',5])
  else{
   assert.equal(m.frame().page,20)
   assert.deepEqual(JSON.parse(host.contextText(agent.session).split('\n')[1]),[{path:'a.pdf',page:12}])
   if(action==='pages')assert.deepEqual([out.page,out.text],[12,'a.pdf#12'])
   if(action==='bookmark_add')assert.deepEqual([out.bookmark?.page,saved],[12,[{page:12}]])
   if(action==='navigate')assert.match(out.error,/pages\(page=13\)/)
  }
 }finally{ctl.abort();first.resolve();resend.resolve();older.resolve()}
}

test('R1/R2 delivery does not give another message the corrected position',async()=>{
 const agent={session:{id:'s'}},host=createHost({workspaceFiles:{scopeOf:async sid=>localScope(sid)}})
 const post=async(kind,data)=>(await postAction(host.handler,'s',kind,data)).json
 const view={path:'a.pdf',version:'v1',visible:true,page:10,viewRevision:1,displayedAt:Date.now()-100}
 await post('view',view)
 for(const id of ['one','two']){
  const event={agent,turn:1,message:{id,source:{kind:'user',rpcId:id}}}
  host.emit('agent/inbox/inserted',event)
  host.emit('agent/inbox/claimed',event)
 }
 const ctl=new AbortController(),job=host.tool.execute({action:'pages',messageIndex:1},{agent,signal:ctl.signal})
 try{
  const reply=await post('submission',{...view,page:12,viewRevision:2,requestId:'two',time:view.displayedAt+10})
  assert.equal(reply.jobId,undefined)
  assert.equal((await post('poll')).turn.page,10)
  assert.deepEqual(JSON.parse(host.contextText(agent.session).split('\n')[1]).map(p=>p.page),[10,12])
 }finally{ctl.abort();await job}
})

// The user's takeover reaches the host before the prompt. Each first tool
// has a different observable result. Use navigation for the reverse order.
for(const action of ['current','previous','bookmark','next'])
 test('R1/R2 send '+action+' with manual turn first',()=>speechRace({action}))
test('R1/R2 send next with inbox first',()=>speechRace({action:'next',late:false}))

for(const takeover of ['turn','switch','refold','close'])
 test('R1/R2 send hidden open with user first and '+takeover,()=>speechRace({action:'open',takeover}))
test('R1/R2 send hidden open with inbox first and turn',()=>speechRace({action:'open',late:false}))
test('R1/R2 send hidden open with inbox first and none',()=>speechRace({action:'open',late:false,takeover:'none'}))

// The accepted echo itself arrives after task creation.
for(const [stage,action] of [['pre-poll','current'],['poll','next'],['claim','open']])
 test('R1/R2 send corrects an already created '+action+' at '+stage,()=>speechRace({action,stage}))

for(const takeover of ['version','switch','reopen','switch back'])
 test('R1/R2 send cannot read a different document after '+takeover,()=>speechRace({takeover,action:'invalid'}))
test('R1/R2 send retires an already claimed open after close',
 ()=>speechRace({takeover:'close',action:'open',stage:'claim'}))

test('R1/R2 send repeated paint of the same page does not authorize the old navigation',
 ()=>speechRace({action:'next',takeover:'same'}))
test('R1/R2 send uses an explicit page even after the user takes over',()=>speechRace({action:'explicit'}))

for(const action of ['current','open']){
 test('R1/R2 send pins a matching '+action+' revision before the takeover report arrives',
  ()=>speechRace({action,holdView:true}))
 test('R1/R2 send recovers a painted '+action+' after the ordinary report failed',
  ()=>speechRace({action,failedView:true,takeover:'none'}))
}

async function speechRace({action,late=true,takeover='turn',stage,holdView,failedView}){
 const agent={session:{id:'s'}},hidden=action==='open'
 const storage='/work/.dsh-reading-bookmarks.json'
 let saved,version='v1'
 const host=createHost({workspaceFiles:{scopeOf:async sid=>localScope(sid)},fs:{
  resolve:(path,{cwd}={})=>cwd?cwd+'/'+path:path,
  contains:(root,path)=>path.startsWith(root+'/'),
  stat:file=>file===storage?saved&&{type:'file',version:'1'}:{type:'file',version},
  readBytes:file=>{assert.equal(file,storage);return Buffer.from(saved)},
  writeText(file,text){assert.equal(file,storage);saved=text;return {version:'1'}}
 }})
 const gate=Promise.withResolvers()
 let holding=false,fail=false
 const call=async(kind,data)=>{
  if(kind==='view'&&fail)throw Error('offline')
  if(kind==='view'&&holding)await gate.promise
  const result=(await postAction(host.handler,'s',kind,data)).json
  if(result.error)throw Error(result.error)
  return result
 }
 const m=createReaderModel({call,render:async({page})=>({page}),load:async path=>({
  path,version,doc:{numPages:24,getPage:async page=>({getTextContent:async()=>({items:[{str:path+'#'+page}]})})}
 })})
 const event={agent,turn:1,message:{id:'message',source:{kind:'user',rpcId:'accepted'}}}
 const insert=()=>host.emit('agent/inbox/inserted',event)
 const echo=async()=>{
  m.syncSubmission('accepted',time,frame)
  await new Promise(setImmediate)
 }
 await m.open('a.pdf',undefined,hidden?9:failedView?10:12)
 if(failedView){
  fail=true
  await assert.rejects(hidden?m.panelVisibility(false):m.locate(12),/同步失败/)
  fail=false
 }else if(hidden)await m.panelVisibility(false)
 assert.equal(m.snapshot().syncStatus,failedView?'error':'saved')
 const time=performance.timeOrigin+performance.now()
 m.syncOnSend()
 const frame=m.captureSubmission()
 if(!late)insert()
 holding=holdView
 const changes=[]
 if(hidden&&takeover!=='none')changes.push(m.panelVisibility(true))
 if(takeover==='turn'||takeover==='same')changes.push(m.locate(takeover==='same'?12:20))
 if(holding)await new Promise(setImmediate)
 else await Promise.all(changes)
 if(takeover==='switch'||takeover==='switch back')await m.open('b.pdf',undefined,1)
 if(takeover==='close'||takeover==='reopen')await m.close()
 if(takeover==='reopen')await m.reveal()
 if(takeover==='switch back')await m.open('a.pdf',undefined,1)
 if(takeover==='refold')await m.panelVisibility(false)
 if(takeover==='version'){version='v2';await m.open('a.pdf',undefined,1)}
 const state=()=>[m.snapshot().path,m.frame().page,m.snapshot().visible,m.snapshot().collapsed,m.snapshot().viewRevision]
 const before=state()
 if(late)insert()
 host.emit('agent/inbox/claimed',event)
 const pages=()=>JSON.parse(host.contextText(agent.session).split('\n')[1]||'[]').map(p=>p?.page)
 if(!stage)await echo()
 gate.resolve()
 await Promise.all(changes)
 const first=pages()
 const args={
  current:{action:'pages'},previous:{action:'pages',relative:-1},explicit:{action:'pages',page:4},invalid:{action:'pages'},
  next:{action:'navigate',relative:1},bookmark:{action:'bookmark_add'},open:{action:'open',path:'b.pdf',page:5}
 }[action]
 const ctl=new AbortController(),job=host.tool.execute(args,{agent,signal:ctl.signal})
 let delivered=false
 try{
  if(stage==='pre-poll')await echo()
  await pollReader(async(kind,data)=>{
   const reply=await call(kind,data)
   if(kind===stage){
    delivered=kind==='poll'?!!reply.id:reply.claimed
    await echo()
   }
   return reply
  },()=>true,j=>m.run(j.args,j.turn,()=>{},()=>true,j.id))
 }finally{ctl.abort()}
 if(stage==='poll'||stage==='claim')assert.ok(delivered,'missing '+stage+' before the echo')
 const result=await job
 if(hidden&&takeover==='none'){
  assert.deepEqual(result,{path:'b.pdf',page:5})
  assert.deepEqual(state().slice(0,3),['b.pdf',5,true])
  assert.deepEqual(pages(),[5])
 }else{
  if(action==='invalid'||hidden)assert.ok(result.error,JSON.stringify(result))
  if(action==='next')assert.match(result.error??'',/pages\(page=13\)/)
  if(action==='bookmark')assert.deepEqual([result.bookmark?.page,JSON.parse(saved).map(b=>[b.path,b.page])],[12,[['a.pdf',12]]])
  if(['current','previous','explicit'].includes(action)){
   const page=action==='previous'?11:action==='explicit'?4:12
   assert.deepEqual(result,{path:'a.pdf',page,text:'a.pdf#'+page})
  }
  assert.deepEqual(state(),before)
  assert.deepEqual(pages(),hidden||action==='invalid'?[]:[12])
 }
 if(!stage)assert.deepEqual(first,hidden||action==='invalid'?[]:[12])
}

for(const state of ['fresh','collapsed','closed'])test('explicit bookmarks without pages in a '+state+' batch',async()=>{
 const calls=[]
 const {m,insert,execute,positions}=bridge({bookmark:({args})=>{
  calls.push([args.action,args.path])
  return {path:args.path,bookmark:{page:3,title:'saved'},bookmarks:[]}
 }})
 if(state!=='fresh'){
  await m.open('b.pdf',undefined,7)
  if(state==='closed')await m.close()
  else await m.panelVisibility(false)
 }
 insert('one')();insert('two')()
 const target={path:'a.pdf',id:'saved'}
 for(const action of ['bookmark_list','bookmark_update','bookmark_remove','bookmark_open']){
  assert.ok((await execute({...target,action,messageIndex:3})).error)
  assert.ok((await execute({action,messageIndex:2})).error)
 }
 assert.ok((await execute({...target,action:'bookmark_add',page:3,messageIndex:1})).error)
 assert.match((await execute({...target,action:'bookmark_open'})).error,/messageIndex/)
 assert.deepEqual(calls,[])
 for(const action of ['bookmark_list','bookmark_update','bookmark_remove']){
  for(const messageIndex of [undefined,2]){
   const before=calls.length
   assert.equal((await execute({...target,action,messageIndex})).path,'a.pdf')
   assert.deepEqual(calls[before],[action,'a.pdf'])
  }
 }
 assert.equal(m.snapshot().visible,false)
 assert.deepEqual(positions(),[])
 assert.equal((await execute({...target,action:'bookmark_open',messageIndex:2})).bookmark.page,3)
 assert.deepEqual(positions(),[null,{path:'a.pdf',page:3}])
})

test('page-less bookmark jobs respect manual takeover and retired slots',async()=>{
 const gate=Promise.withResolvers(),start=Promise.withResolvers()
 let calls=0
 const {m,insert,execute}=bridge({bookmark:()=>{calls++},beforeView:async d=>{
  if(d.path==='b.pdf'){start.resolve();await gate.promise}
 }})
 insert('one')();insert('two')()
 const manual=m.open('b.pdf',undefined,7)
 await start.promise
 try{
  for(const action of ['bookmark_open','bookmark_remove','bookmark_update']){
   assert.match((await execute({action,path:'a.pdf',id:'saved',messageIndex:2})).error,/阅读位置已变化/)
  }
 }finally{gate.resolve();await manual}
 await m.close()
 for(const action of ['bookmark_list','bookmark_open','bookmark_remove','bookmark_update']){
  for(const messageIndex of [undefined,1])assert.ok((await execute({action,path:'a.pdf',messageIndex})).error)
 }
 assert.equal(calls,0)
})
