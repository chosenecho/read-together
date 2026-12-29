import test from 'node:test'
import assert from 'node:assert/strict'
import {reader,A} from './tests/product/reader.mjs'
import {mount,react,replaceGlobal,settle} from './tests/product/components.mjs'
import {createReaderUI} from './ui.mjs'

// Bind the actual reader to the product fixture, with controllable wheel timing.
async function setup(t) {
  const r=await reader(t)
  await r.m.open(A,undefined,3)
  t.mock.timers.enable({apis:['setTimeout']})
  let wheel,resize,paints=0
  const paper={scrollTop:0,scrollLeft:0,clientHeight:1000,
    addEventListener(name,fn){if(name==='wheel')wheel=fn},removeEventListener(){}}
  const canvas={style:{},getContext:()=>({drawImage(){paints++}}),
    get offsetWidth(){return parseFloat(this.style.width)},get offsetHeight(){return parseFloat(this.style.height)}}
  replaceGlobal(t,'ResizeObserver',class {
    constructor(fn){resize=fn}
    observe(){} disconnect(){}
  })
  const ui=createReaderUI({...react,createElement(type,props,...children){
    if(props?.className==='rd-paper')props.ref.current=paper
    if(type==='canvas')props.ref.current=canvas
    return react.createElement(type,props,...children)
  }},'zoom',()=>r.m)
  const pane=mount(t,ui,{sessionId:'main'},['passive'])
  resize([{target:paper,contentRect:{width:800,height:1000}}])
  pane.render();await settle()
  assert.equal(paints,1)
  function roll(deltaY){
    let prevented=false
    wheel({ctrlKey:true,deltaY,deltaMode:0,clientX:150,clientY:90,preventDefault(){prevented=true},stopPropagation(){}})
    assert.equal(prevented,true)
    pane.render()
  }
  return {r,pane,roll,canvas,paints:()=>paints}
}

test('Ctrl wheel previews at once, keeps controls stable and paints once after the last event',async t=>{
  const {r,pane,roll,canvas,paints}=await setup(t)
  const base=canvas.offsetWidth, gate=Promise.withResolvers()
  r.draw=()=>gate.promise
  for(let i=0;i<8;i++){
    roll(-24)
    pane.one(n=>n.props.className==='rd-paper').props.onPointerMove({clientY:90})
    const controls=pane.one(n=>n.type==='zoom').props
    assert.ok(controls.visible)
    assert.ok(Math.abs(canvas.offsetWidth-500*controls.zoom)<.01)
    t.mock.timers.tick(30)
  }
  assert.ok(canvas.offsetWidth>base*1.8)
  assert.equal(paints(),1)
  assert.equal(r.draws.length,1)
  t.mock.timers.tick(150);pane.render();await settle()
  assert.equal(r.draws.length,2)
  assert.equal(pane.all(n=>n.type==='footer').length,0)
  gate.resolve();await settle();pane.render()
  assert.equal(paints(),2)
  assert.equal(r.m.snapshot().page,3)
  assert.equal(canvas.width,Math.ceil(canvas.offsetWidth))
})

test('a sync failure after a successful wheel zoom only offers sync retry',async t=>{
  const {r,pane,roll,paints}=await setup(t)
  r.offline=true
  roll(-30);t.mock.timers.tick(160);pane.render();await settle();pane.render()
  assert.equal(paints(),2)
  assert.equal(r.m.snapshot().syncStatus,'error')
  assert.equal(pane.all(n=>n.props['aria-label']==='重试同步').length,1)
  assert.equal(pane.all(n=>n.props['aria-label']==='重试渲染').length,0)
  r.offline=false
  await r.m.retrySync()
  assert.equal(pane.all(n=>n.type==='footer').length,0)
})

test('page navigation supersedes a queued wheel preview without a late zoom or error',async t=>{
  const {r,pane,roll}=await setup(t)
  roll(-30)
  await r.m.locate(4);pane.render()
  t.mock.timers.tick(500);await settle();pane.render()
  assert.equal(r.m.snapshot().fit,'width')
  assert.equal(r.m.snapshot().page,4)
  assert.equal(r.draws.length,2)
  assert.equal(pane.all(n=>n.type==='footer').length,0)
})
