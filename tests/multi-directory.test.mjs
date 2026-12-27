import test from 'node:test'
import assert from 'node:assert/strict'
import {join,resolve,sep,basename} from 'node:path'
import {createHost,postAction} from './host-fixture.mjs'
import {localScope} from './workspace.mjs'
import {toolPDF} from '../core.mjs'
import {readingContext} from '../context.mjs'
import {reader,A as first,B as second} from './product/reader.mjs'
import {draft} from './product/draft.mjs'
import {content,key,settle} from './product/components.mjs'
import {bindQuoteInput} from '../quote.mjs'

const A=resolve('a','资料'),B=resolve('b','资料'),privateDir=resolve('memory'),outer=resolve('a')
const store='.dsh-reading-bookmarks.json'
function setup(){
 const state={configured:[A,B],registered:[privateDir,B],mode:'workspace-write',live:true,listed:[],writes:[]}
 const data=new Map([[join(A,'same.pdf'),'%PDF-A'],[join(B,'same.pdf'),'%PDF-B']])
 const ctx={
  workspaceFiles:{scopeOf:async sid=>localScope(sid,A)},
  sessions:{get:id=>state.live?{id}:undefined},
  get:key=>({
   workspaceRegistry:{resolveBySession:()=>({defaultEnvironmentId:'env'}),
    environments:{get:()=>({resources:state.configured.map(path=>({kind:'dir',path}))})}},
   sandboxPolicy:{resolve:({session})=>({mode:state.mode,sessionId:session.id,workspaceRoot:A,additionalWritableRoots:state.registered})}
  })[key],
  fs:{
   resolve:(path,{cwd}={})=>resolve(cwd??A,path),
   contains:(dir,file)=>file.startsWith(dir+sep),
   processPath:path=>state.remap===path?privateDir:path,
   stat:async path=>data.has(path)?{type:'file',size:data.get(path).length,version:'same-version'}:
    [A,B,privateDir,outer].includes(path)&&path!==state.missing?{type:'directory'}:undefined,
   listDir:async dir=>{
    state.listed.push(dir)
    if(dir===outer)return [{name:'资料',target:A,type:'directory'}]
    return [{name:'same.pdf',target:join(dir,'same.pdf'),type:'file'}]
   },
   readBytes:async path=>{
    if(basename(path)===store)state.beforeSave?.()
    return Buffer.from(data.get(path))
   },
   writeText:async(file,text,intent,signal,policy)=>{
    assert.equal(policy.sessionId,'s')
    state.writes.push(file)
    data.set(file,text)
   }
  }
 }
 const host=createHost(ctx)
 const send=(action,args)=>postAction(host.handler,'s',action,args)
 return {state,ctx,data,send,list:async args=>(await send('list',args)).json,
  mark:async(path,action,extra={},view=path)=>(await send('bookmark',{args:{action,path,...extra},
   view:{path:view,page:2,total:4,version:'same-version'}})).json}
}

test('directory selection only enumerates the chosen root and never offers private grants',async()=>{
 const {state,list,send,ctx}=setup()
 const a=await list()
 assert.deepEqual(a.roots.map(r=>r.label),['资料','资料'])
 const b=await list({root:a.roots[1].key,currentPath:a.files[0].ref})
 assert.deepEqual(state.listed,[A,B])
 assert.equal(b.files[0].current,false)
 const ref=b.files[0].ref
 assert.notEqual(ref,a.files[0].ref)
 assert.equal((await send('load',{path:ref})).body,'%PDF-B')
 assert.equal((await send('load',{path:a.files[0].ref})).body,'%PDF-A')
 assert.equal(await toolPDF(ctx,'s',join(B,'same.pdf')),ref)
 assert.equal(await toolPDF(ctx,'s','same.pdf',B),ref)
 await assert.rejects(toolPDF(ctx,'s','same.pdf'),/明确/)
 await assert.rejects(toolPDF(ctx,'s',join(privateDir,'same.pdf')),/工作区/)
 await assert.rejects(toolPDF(ctx,'s','资料/same.pdf'),/目录名/)
 await assert.rejects(toolPDF(ctx,'s','same.pdf',privateDir),/不可用/)
 await assert.rejects(toolPDF(ctx,'s',ref,A),/不可用/)
 assert.ok((await send('load',{path:b.root+'/../same.pdf'})).json.error)
 state.configured.reverse()
 assert.equal((await list({currentPath:ref})).root,b.root)
 assert.equal((await list({currentPath:ref})).files[0].current,true)
 const quote=[]
 const m={}
 const dispose=bindQuoteInput(m,{insertQuote:(raw,preview)=>{quote.push({raw,preview});return true}})
 assert.ok(m.insertQuote({text:'原文',path:ref,page:2}))
 assert.equal(quote[0].preview.label,'资料 / same.pdf · 第 2 页')
 assert.equal(quote[0].raw,ref+' · 第 2 页\n原文')
 assert.equal(JSON.parse(readingContext({path:ref,page:2}).split('\n')[1])[0].path,ref)
 assert.ok(!ref.includes(B))
 dispose()
})

test('bookmark files stay root-relative across duplicate names, updates and read-only sessions',async()=>{
 const {list,mark,data,state}=setup()
 const a=await list(),b=await list({root:a.roots[1].key})
 const [x,y]=[a,b].map(r=>r.files[0].ref)
 assert.ok((await mark(y,'bookmark_add',{},x)).error)
 assert.equal((await mark(x,'bookmark_add',{title:'A'})).path,x)
 const added=await mark(y,'bookmark_add',{title:'B'})
 assert.equal(added.path,y)
 assert.deepEqual(state.writes,[join(A,store),join(B,store)])
 assert.equal(JSON.parse(data.get(join(B,store)))[0].path,'same.pdf')
 const id=added.bookmark.id
 assert.equal((await mark(y,'bookmark_update',{id,title:'乙'})).bookmark.title,'乙')
 assert.equal((await mark(y,'bookmark_open',{id},x)).path,y)
 assert.equal((await mark(x,'bookmark_list')).bookmarks[0].title,'A')
 state.mode='read-only'
 assert.equal((await mark(y,'bookmark_remove',{id})).readerCode,'readOnly')
 assert.equal((await mark(y,'bookmark_list')).bookmarks.length,1)
 state.mode='workspace-write'
 state.beforeSave=()=>{state.configured=[A]}
 assert.equal((await mark(y,'bookmark_remove',{id})).readerCode,'rootLost')
 assert.equal(state.writes.length,3)
 assert.equal(JSON.parse(data.get(join(B,store)))[0].title,'乙')
})

test('revoked, remapped, missing and cold roots cannot redirect old references to the session folder',async()=>{
 for(const change of [{registered:[privateDir]},{configured:[A]},{live:false},{remap:B},{missing:B}]){
  const {list,send,mark,state}=setup()
  const a=await list(),key=a.roots[1].key
  const ref=(await list({root:key})).files[0].ref
  Object.assign(state,change)
  const refreshed=await list({currentPath:ref})
  assert.equal(refreshed.roots.length,1)
  assert.equal(refreshed.unavailable,true)
  assert.equal(refreshed.files[0].current,false)
  assert.equal((await send('load',{path:ref})).json.readerCode,'rootLost')
  assert.equal((await mark(ref,'bookmark_add')).readerCode,'rootLost')
  assert.deepEqual(state.writes,[])
 }
 const {state,mark}=setup()
 state.configured=[B]
 assert.equal((await mark('same.pdf','bookmark_add')).readerCode,'rootLost')
 assert.deepEqual(state.writes,[])
})

test('folder picker switches only its list until the qualified file opens',async t=>{
 const r=await reader(t)
 await r.m.open(first,undefined,2)
 const roots=[{label:'甲',key:'a'},{label:'乙',key:'b'}]
 r.list=({root='a'})=>({roots,root,files:[{path:'book.pdf',ref:root==='a'?first:second}]})
 r.ui.named('切换 PDF').props.onClick({currentTarget:{focus(){}}})
 const picker=r.picker()
 await settle()
 const select=picker.named('工作目录')
 assert.equal(select.props.value,'a')
 select.props.onChange({target:{value:'b'}})
 picker.render()
 await settle()
 assert.equal(picker.named('工作目录').props.value,'b')
 assert.equal(r.m.snapshot().path,first)
 assert.equal(r.m.snapshot().page,2)
 await picker.one(n=>n.props.className==='rd-file').props.onClick()
 await settle()
 assert.equal(r.m.snapshot().path,second)
 assert.equal(r.m.snapshot().page,1)
})

test('an enclosing resource never duplicates a nested session PDF or its bookmark store',async()=>{
 const {state,list,ctx}=setup()
 state.configured=[outer,A]
 state.registered=[outer]
 const a=await list(),key=a.roots[1].key
 assert.equal((await list({root:key})).files.length,0)
 assert.deepEqual(state.listed,[A,outer])
 assert.equal(await toolPDF(ctx,'s',join(A,'same.pdf')),a.files[0].ref)
 await assert.rejects(toolPDF(ctx,'s','资料/same.pdf',key),/不可用/)
})

test('identical folder names have readable previews and stable quote and bookmark targets',async t=>{
 const {list,send,state}=setup()
 const a=await list(),b=await list({root:a.roots[1].key})
 assert.deepEqual(a.roots.map(r=>r.source),['a / 资料','b / 资料'])
 state.configured.reverse()
 assert.deepEqual((await list()).roots,a.roots)
 const r=await reader(t),d=draft(r),tab=r.slot('sidebar.right.pane.tab.title')
 for(const [i,catalog] of [a,b].entries()){
  const path=catalog.files[0].ref,page=i+2
  const {headers}=await send('load',{path})
  const source=decodeURIComponent(headers['x-ka-reading-source'])
  assert.equal(source,a.roots[i].source)
  assert.equal(decodeURIComponent(headers['x-ka-reading-path']),path)
  const title=source+' / same.pdf'
  r.m.set({path,source,page,total:5,visible:true,panel:'bookmarks'})
  assert.equal(content(tab.render()),title)
  assert.equal(tab.render().props.title,title)
  const mark=()=>content(r.ui.one(n=>n.props.className==='rd-source'))
  assert.equal(mark(),title)
  r.ui.named('新增书签').props.onClick()
  assert.ok(mark().includes(title))
  assert.ok(mark().includes('第 '+page+' 页'))
  assert.ok(r.m.insertQuote({path,page,text:'正文'}))
  assert.equal(d.quotes[i].summary.title,title)
  assert.equal(d.quotes[i].summary.label,title+' · 第 '+page+' 页')
  assert.equal(d.quotes[i].raw,path+' · 第 '+page+' 页\n正文')
  assert.equal(r.m.sources[i].path,path)
 }
 const menu=d.actions.one(n=>n.type==='menu').props
 assert.deepEqual(menu.items.map(item=>content(item.label)),[
  'a / 资料 / same.pdf · 第 2 页 · 正文','b / 资料 / same.pdf · 第 3 页 · 正文'])
 const opened=[]
 r.m.open=async(path,show,page)=>opened.push([path,page])
 await menu.onSelect('0')
 assert.deepEqual(opened,[[a.files[0].ref,2]])
})

test('revoked picker selection stays empty until explicit reselection, even with one remaining root',async t=>{
 const {list,state}=setup()
 const r=await reader(t)
 await r.m.open(first,undefined,2)
 r.list=list
 r.ui.named('切换 PDF').props.onClick({})
 const picker=r.picker()
 await settle()
 const select=()=>picker.named('工作目录')
 assert.equal(content(select()),'a / 资料b / 资料')
 const down=key('ArrowDown',{tagName:'SELECT'})
 picker.render().props.onKeyDown(down)
 assert.equal(down.defaultPrevented,false)
 assert.equal(down.stopped,true)
 const [a,b]=select().children.flat().filter(n=>n?.type==='option')
 select().props.onChange({target:{value:b.props.value}})
 picker.render()
 await settle()
 assert.match(content(picker.one(n=>n.props.className==='rd-file')),/b \/ 资料/)
 state.configured=[A]
 r.language='en'
 picker.named('Refresh PDFs').props.onClick()
 picker.render()
 await settle()
 assert.equal(picker.named('Folder').props.value,'')
 assert.match(content(picker.role('alert')),/unavailable/)
 assert.equal(picker.all(n=>n.props.className==='rd-file').length,0)
 assert.deepEqual(state.listed,[A,B])
 picker.named('Folder').props.onChange({target:{value:a.props.value}})
 picker.render()
 await settle()
 assert.equal(picker.all(n=>n.type==='select').length,0)
 assert.deepEqual(state.listed,[A,B,A])
 assert.equal(r.m.snapshot().path,first)
 assert.equal(r.m.snapshot().page,2)
})
