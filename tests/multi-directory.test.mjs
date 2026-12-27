import test from 'node:test'
import assert from 'node:assert/strict'
import {join,resolve,sep,basename} from 'node:path'
import {createHost,postAction} from './host-fixture.mjs'
import {localScope} from './workspace.mjs'
import {toolPDF} from '../core.mjs'
import {readingContext} from '../context.mjs'
import {reader,A as first,B as second} from './product/reader.mjs'
import {settle} from './product/components.mjs'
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
