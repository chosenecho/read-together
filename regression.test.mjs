import {localScope} from './tests/workspace.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {createHost,postAction} from './tests/host-fixture.mjs'
import {createReaderModel} from './navigation.mjs'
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
 for(const text of [host.sections[0].text,host.tool.description]){
  assert.match(text,/existing OCR/i)
  assert.match(text,/explicit display/i)
  assert.doesNotMatch(text,/(navigate|change pages|changes pages|changes fit or zoom) only (when the user explicitly asks|on explicit user request)|native text (layer )?only/i)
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

test('title tooltip includes the workspace path',async t=>{
 const {reader,A}=await import('./tests/product/reader.mjs')
 const {content}=await import('./tests/product/components.mjs')
 const r=await reader(t)
 const tab=r.slot('sidebar.right.pane.tab.title')
 await r.m.open(A,undefined,2)
 const single=tab.render()
 assert.equal(single.props.title,'甲/book.pdf')
 assert.equal(single.props['aria-label'],'阅读 · 甲/book.pdf')
 assert.equal(content(single),'book.pdf')

 r.language='en'
 for(const [id,group] of [['0123456789ab','小说'],['abcdef012345','剧本']]){
  const path='@资料~'+id+':/章节/book.pdf'
  const source=group+' / 资料'
  r.m.set({path,source})
  const multi=tab.render()
  assert.equal(multi.props.title,source+' / 章节/book.pdf')
  assert.equal(multi.props['aria-label'],'Reading · '+source+' / 章节/book.pdf')
  assert.equal(content(multi),source+' / book.pdf')
  assert.equal(r.m.snapshot().path,path)
 }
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

test('failed detached page rendering offers retry without changing current page',async()=>{
 let fail=true
 const m=createReaderModel({call:async()=>({ok:true}),load:async path=>({path,doc:{numPages:3}}),
  render:async({page})=>{if(fail&&page===3)throw Error('bad render');return {page}}})
 await m.open('a.pdf')
 await assert.rejects(m.locate(3),/bad render/)
 assert.equal(m.frame().page,1)
 fail=false
 await m.retryRender()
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
 let writes=0,destroyed=0
 const m=createReaderModel({load:async path=>({path,doc:{numPages:path==='a.pdf'?4:2,destroy(){destroyed++}}}),
  call:async(a,d)=>{
   if(a==='bookmark'&&d.args.action==='bookmark_add'){
    writes++
    assert.equal(d.view.path,'b.pdf')
    assert.equal(d.view.total,2)
   }
   return {}
  }})
 await m.open('a.pdf')
 await assert.rejects(m.run({action:'bookmark_add',path:'b.pdf',page:3},m.snapshot()),/页/)
 assert.equal(writes,0)
 await m.run({action:'bookmark_add',path:'b.pdf',page:2},m.snapshot())
 assert.equal(writes,1)
 assert.equal(destroyed,2)
 assert.equal(m.snapshot().path,'a.pdf')
})

test('fresh message without a displayed page cannot borrow a later manual opening',async()=>{
 const {m,insert,execute}=bridge()
 insert()()
 await m.open('b.pdf')
 assert.ok((await execute({action:'pages'})).error)
 assert.ok((await execute({action:'open',path:'a.pdf'})).error)
 assert.equal(m.snapshot().path,'b.pdf')
})

test('preview action requires PDF extension and communicates failed opens',async()=>{
 const {readFile}=await import('node:fs/promises')
 const source=await readFile(new URL('./client.js',import.meta.url),'utf8')
 const matcher=source.match(/absolutePath,hostId\}\)=>hostId===undefined&&\/(.*?)\/i\.test\(absolutePath\)/)
 assert.ok(matcher)
 const isPDF=new RegExp(matcher[1],'i')
 assert.ok(isPDF.test('a.PDF'))
 assert.equal(isPDF.test('notpdf'),false)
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
