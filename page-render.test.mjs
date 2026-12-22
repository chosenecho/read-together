import assert from 'node:assert/strict'
import {test} from 'node:test'
import {renderPDFPage} from './page-render.mjs'

function fixture() {
  let resolve,reject,startedResolve,cancelCount=0
  const started=new Promise(value=>{startedResolve=value})
  const task={promise:new Promise((ok,no)=>{resolve=ok;reject=no}),cancel(){cancelCount++}}
  const page={
    getViewport({scale}){return {scale,width:600*scale,height:800*scale}},
    render(){
      startedResolve()
      return task
    },
  }
  return {doc:{getPage:async()=>page},started,resolve,reject,cancelCount:()=>cancelCount}
}

const canvas=()=>({width:0,height:0,getContext:()=>({})})

test('page rendering stays pending until PDF.js finishes and returns a detached frame', async () => {
  const value=fixture()
  let settled=false
  const rendering=renderPDFPage({doc:value.doc,page:2,width:800,height:1000,createCanvas:canvas}).then(frame=>{settled=true;return frame})
  await value.started
  assert.equal(settled,false)
  value.resolve()
  const frame=await rendering
  assert.equal(frame.doc,value.doc)
  assert.equal(frame.page,2)
  assert.equal(frame.viewport.width,768)
  assert.equal(frame.canvas.width,768)
  assert.equal(frame.canvas.height,1024)
})

test('page rendering forwards render failures without producing a frame', async () => {
  const value=fixture()
  const rendering=renderPDFPage({doc:value.doc,page:1,createCanvas:canvas})
  await value.started
  value.reject(Error('render failed'))
  await assert.rejects(rendering,/render failed/)
})

test('aborting a page render cancels the PDF.js task', async () => {
  const value=fixture(),controller=new AbortController()
  const rendering=renderPDFPage({doc:value.doc,page:1,signal:controller.signal,createCanvas:canvas})
  await value.started
  const stopped=Error('stopped')
  controller.abort(stopped)
  value.reject(stopped)
  await assert.rejects(rendering,/stopped/)
  assert.equal(value.cancelCount(),1)
})
