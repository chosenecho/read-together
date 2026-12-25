import test from 'node:test'
import assert from 'node:assert/strict'
import {bindSelection,selectionPosition} from './selection-ui.mjs'

function fixture(){
 const doc=new EventTarget(),node={},end={},other={},pdf={},quotes=[],copies=[]
 const range={startContainer:node,startOffset:1,endContainer:end,endOffset:9}
 const sel={rangeCount:1,anchorNode:node,focusNode:end,text:' first\n第二行 ',toString(){return this.text},getRangeAt:()=>range}
 const clipboard={writeText:async text=>{copies.push(text)}}
 doc.defaultView=Object.assign(new EventTarget(),{navigator:{clipboard}})
 doc.getSelection=()=>sel
 const layer={isConnected:true,contains:n=>n===node||n===end,ownerDocument:doc}
 const popup={style:{},contains:()=>false}
 const paper={ownerDocument:doc,querySelector:()=>layer,contains:n=>n===doc,parentElement:{querySelector:()=>popup}}
 const state={path:'a/book.pdf',page:10,focusId:1,viewRevision:3,visible:true,version:'v1'}
 const m={snapshot:()=>state,doc:()=>pdf,insertQuote:q=>{quotes.push(q);return true}}
 let actions=null
 const dispose=bindSelection(paper,m,{doc:pdf,page:10,viewRevision:3},a=>{actions=a})
 const fire=(type,props={})=>doc.dispatchEvent(Object.assign(new Event(type,{cancelable:true}),props))
 const select=()=>fire('selectionchange')
 return {get actions(){return actions},dispose,select,fire,sel,range,m,state,layer,paper,other,quotes,copies,clipboard}
}

test('losing focus during a drag does not block the next selection',()=>{
 const f=fixture()
 f.fire('pointerdown',{button:0,pointerId:1})
 f.paper.ownerDocument.defaultView.dispatchEvent(new Event('blur'))
 f.select()
 assert.ok(f.actions)
 f.dispose()
})

test('drag waits for release, preserves reverse selection text and source, and inserts once',async()=>{
 const f=fixture()
 f.sel.anchorNode=f.range.endContainer
 f.sel.focusNode=f.range.startContainer
 f.fire('pointerdown',{button:0,pointerId:1})
 f.select()
 assert.equal(f.actions,null)
 f.fire('pointerup',{pointerId:1})
 await Promise.resolve()
 const old=f.actions
 old.quote()
 old.quote()
 f.select()
 assert.equal(f.actions,null)
 assert.deepEqual(f.quotes,[{text:' first\n第二行 ',path:'a/book.pdf',page:10}])
 assert.deepEqual(f.copies,[])
})

test('rejects whitespace, collapsed, cross-panel and multiple ranges',()=>{
 for(const patch of [{text:' \n '},{isCollapsed:true},{anchorNode:{}},{focusNode:{}},{rangeCount:2}]){
  const f=fixture()
  Object.assign(f.sel,patch)
  f.select()
  assert.equal(f.actions,null)
 }
})

test('stale session, document, render and selection callbacks cannot quote or copy',async()=>{
 for(const change of [
  f=>f.dispose(),f=>f.layer.isConnected=false,f=>f.paper.querySelector=()=>({}),
  f=>f.m.doc=()=>({}),f=>f.state.path='b/book.pdf',f=>f.state.focusId++,
  f=>f.state.page++,f=>f.state.viewRevision++,f=>f.state.pagePending=true,
  f=>f.state.visible=false,f=>f.range.endOffset++,f=>f.sel.text='other',f=>f.sel.focusNode=f.other,
 ]){
  const f=fixture()
  f.select()
  const old=f.actions
  change(f)
  old.quote()
  await old.copy()
  assert.equal(old.range(),null)
  assert.deepEqual([f.quotes,f.copies],[[],[]])
 }
})

test('only literal true succeeds, failure retains retry and copy',async()=>{
 for(const insert of [undefined,()=>false,()=>1,()=>{throw Error()}]){
  const f=fixture()
  f.select()
  const success=f.m.insertQuote
  f.m.insertQuote=insert
  f.actions.quote()
  assert.equal(f.actions.message,'未能加入对话，请重试或复制选文')
  assert.equal(f.actions.range(),f.range)
  f.m.insertQuote=success
  f.actions.quote()
  assert.equal(f.quotes.length,1)
  assert.equal(f.actions,null)
 }
 const f=fixture()
 f.select()
 f.m.insertQuote=()=>false
 f.actions.quote()
 await f.actions.copy()
 assert.deepEqual(f.copies,[f.sel.text])
 assert.equal(f.actions,null)
})

test('clipboard failure allows retry and late completion leaves newer selection alone',async()=>{
 const f=fixture()
 f.select()
 f.clipboard.writeText=async()=>{throw Error()}
 await f.actions.copy()
 assert.match(f.actions.message,/快捷键/)
 let finish
 f.clipboard.writeText=()=>new Promise(resolve=>{finish=resolve})
 const pending=f.actions.copy()
 f.range.startOffset++
 f.select()
 const next=f.actions
 finish()
 await pending
 assert.equal(f.actions,next)
 assert.equal(next.message,undefined)
})

test('Escape dismisses only current popup and leaves native copy alone',()=>{
 const f=fixture()
 f.select()
 assert.equal(f.fire('keydown',{key:'c',ctrlKey:true}),true)
 assert.equal(f.fire('keydown',{key:'Escape'}),false)
 f.select()
 assert.equal(f.actions,null)
 assert.equal(f.fire('keydown',{key:'Escape'}),true)
 f.range.startOffset++
 f.select()
 assert.ok(f.actions)
 f.sel.isCollapsed=true
 f.select()
 assert.equal(f.actions,null)
 f.dispose()
 f.sel.isCollapsed=false
 f.select()
 assert.equal(f.actions,null)
})

test('positions against visible fragments, flips, avoids zoom and hides offscreen',()=>{
 const box={left:100,right:400,top:10,bottom:310}
 const line=(top,left=105)=>({left,right:left+30,top,bottom:top+15})
 const pos=(rects,zoom)=>selectionPosition(rects,box,120,40,zoom)
 assert.deepEqual(pos([line(-50),line(120)]),{x:104,y:74})
 assert.deepEqual(pos([line(12,380)]),{x:276,y:33})
 assert.deepEqual(pos([line(280)],{top:220,bottom:260}),{x:104,y:174})
 assert.equal(pos([line(350),line(65,420)]),null)
})
