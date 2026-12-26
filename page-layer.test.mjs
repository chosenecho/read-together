import test from 'node:test'
import assert from 'node:assert/strict'
import {layerCSS, makePanels} from './page-layer.mjs'

const flush = () => new Promise(resolve => setImmediate(resolve))

function reactHarness() {
  const effects = []
  return {
    effects,
    React: {
      createElement: (type, props, ...children) => ({type, props: props ?? {}, children}),
      useRef: value => ({current: value}),
      useEffect: (fn, deps) => effects.push({fn, deps}),
    },
  }
}

function createDocumentFragment() {
  return {children:[],appendChild(child){this.children.push(child);child.parent.children.shift()}}
}

function textNode() {
  return {
    children: ['stale'],
    ownerDocument:{createDocumentFragment},
    dataset:{},
    get firstChild(){return this.children[0]},
    cloneNode(){const clone=textNode();clone.replaceChildren();return clone},
    style: {values: {}, setProperty(name, value) { this.values[name] = value },
      get cssText(){return [this.width,this.height,this.values]},
      set cssText(value){[this.width,this.height,this.values]=value}},
    replaceChildren(fragment) { this.children = fragment?.children??[] },
  }
}

function build(TextLayer) {
  const react = reactHarness()
  const {Layer} = makePanels(react.React, TextLayer)
  return {Layer, react}
}

test('Layer renders PDF.js text into the text container and releases resources on unmount', async () => {
  const content = {items: [{str: 'hi'}]}
  const instances = []
  let cleanups = 0
  class FakeTextLayer {
    constructor(options) { this.options = options; this.cancelled = 0; this.rendered = false; instances.push(this) }
    async render() { this.rendered = true }
    cancel() { this.cancelled++ }
    static cleanup() { cleanups++ }
  }
  const {Layer, react} = build(FakeTextLayer)
  const patches = []
  const frame = {view: {scale: 1.5, userUnit: 2}, pdfPage: {async getTextContent() { return content }}}
  const m = {set: patch => patches.push(patch)}
  const tree = Layer({m, s: {focusId: 7}, frame})
  const node = textNode()
  tree.children[0].props.ref.current = node
  assert.equal(tree.children[0].props.className, 'rd-text')
  assert.equal(react.effects.length, 1)
  assert.deepEqual(react.effects[0].deps, [frame, 7])
  const cleanup = react.effects[0].fn()
  assert.deepEqual(node.children, [])
  await flush()
  assert.equal(node.style.values['--total-scale-factor'], '3')
  assert.equal(instances.length, 1)
  assert.equal(instances[0].options.textContentSource, content)
  assert.notEqual(instances[0].options.container, node)
  assert.equal(instances[0].options.viewport, frame.view)
  assert.equal(instances[0].rendered, true)
  assert.deepEqual(patches, [])
  assert.equal(instances[0].cancelled, 0)
  assert.equal(cleanups, 0)
  cleanup()
  assert.equal(instances[0].cancelled, 1)
  assert.equal(cleanups, 0, 'TextLayer.cleanup runs in a microtask')
  await flush()
  assert.equal(cleanups, 1)
})

test('a cancelled render never creates a layer and a mounted render failure is reported', async () => {
  const instances = []
  let cleanups = 0
  class FakeTextLayer {
    constructor(options) { this.options = options; instances.push(this) }
    async render() {}
    cancel() {}
    static cleanup() { cleanups++ }
  }
  let resolveLate
  const lateContent = new Promise(resolve => { resolveLate = resolve })
  const {Layer, react} = build(FakeTextLayer)
  const patches = []
  const tree = Layer({m: {set: p => patches.push(p)}, s: {focusId: 1}, frame: {view: {scale: 1}, pdfPage: {getTextContent: () => lateContent}}})
  tree.children[0].props.ref.current = textNode()
  const cleanup = react.effects[0].fn()
  cleanup()
  resolveLate({items: [{str: 'late'}]})
  await flush()
  assert.equal(instances.length, 0)
  assert.equal(cleanups, 1)
  assert.deepEqual(patches, [])

  const failures = []
  let failureCleanups = 0
  class FailingTextLayer {
    constructor() { failures.push(this) }
    async render() { throw Error('bad text layer') }
    cancel() { this.cancelled = true }
    static cleanup() { failureCleanups++ }
  }
  const failing = build(FailingTextLayer)
  const failingTree = failing.Layer({m: {set: p => patches.push(p)}, s: {focusId: 2}, frame: {view: {scale: 1}, pdfPage: {async getTextContent() { return {items: [{str: 'render me'}]} }}}})
  failingTree.children[0].props.ref.current = textNode()
  const cleanupFailure = failing.react.effects[0].fn()
  await flush()
  assert.equal(failures.length, 1)
  assert.deepEqual(patches, [{textIssue: true, status: '文字层不可用。'}])
  cleanupFailure()
  await flush()
  assert.equal(failureCleanups, 1)
})

test('a render that fails after unmount does not write status and still releases the layer', async () => {
  let instance, cleanups = 0
  class DeferredFailureLayer {
    constructor() { instance = this; this.cancelled = false }
    render() { return new Promise((resolve, reject) => { this.reject = reject }) }
    cancel() { this.cancelled = true }
    static cleanup() { cleanups++ }
  }
  const {Layer, react} = build(DeferredFailureLayer)
  const patches = []
  const tree = Layer({m: {set: p => patches.push(p)}, s: {focusId: 3}, frame: {view: {scale: 1}, pdfPage: {async getTextContent() { return {items: [{str: 'render me'}]} }}}})
  tree.children[0].props.ref.current = textNode()
  const cleanup = react.effects[0].fn()
  await flush()
  assert.ok(instance)
  cleanup()
  assert.equal(instance.cancelled, true)
  instance.reject(Error('late failure'))
  await flush()
  assert.deepEqual(patches, [])
  assert.equal(cleanups, 1)
})

test('layerCSS keeps PDF.js hidden measurement canvases out of layout', () => {
  assert.match(layerCSS, /canvas\.hiddenCanvasElement\s*\{[^}]*display\s*:\s*none\s*!important/)
})

function mountedPage({rotation=0,ready=Promise.resolve(),lang=null,paper,frames}={}) {
  const listeners = new Map()
  const events = {
    requestAnimationFrame(fn) { frames.set(1,fn); return 1 },
    cancelAnimationFrame(id) { frames.delete(id) },
    addEventListener(type, fn) { listeners.set(type, fn) },
    removeEventListener(type, fn) { if (listeners.get(type) === fn) listeners.delete(type) },
  }
  const selection = {
    collapse(node, offset) { this.setBaseAndExtent(node, offset, node, offset) },
    setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset) {
      Object.assign(this, {anchorNode, anchorOffset, focusNode, focusOffset})
    },
  }
  const rect = (left,top,width,height) => ({left,top,width,height,right:left+width,bottom:top+height})
  const spans = [rect(10,10,100,10),rect(10,26,50,10),rect(10,200,100,10)].map((box,i) => ({
    firstChild: {nodeType:3, line:i},
    style: {
      values: {'--scale-x':'1.5'},
      getPropertyValue(key) { return this.values[key] },
      setProperty(key,value) { this.values[key]=value },
    },
    getBoundingClientRect: () => box,
  }))
  const node = Object.assign(textNode(), events, {
    closest:()=>paper,
    getBoundingClientRect: () => rect(0,-(paper?.scrollTop||0),300,300),
    contains: child => spans.some(s=>s.firstChild===child),
    ownerDocument: {
      createDocumentFragment,
      fonts:{ready}, defaultView:events, getSelection:()=>selection,
      caretPositionFromPoint(x,y) {
        y+=paper?.scrollTop||0
        for(const span of spans){
          const r=span.getBoundingClientRect()
          if(x>=r.left&&x<=r.right&&y>=r.top&&y<=r.bottom)
            return {offsetNode:span.firstChild,offset:Math.round((x-r.left)/10)}
        }
        return {offsetNode:{nodeType:3},offset:0}
      },
    },
  })
  const content={lang,items:[{str:'abcdefghij',width:30},{str:''},{type:'endMarkedContent'},
    {str:'short',width:20},{str:'distant',width:25}]}
  class TextLayer {
    textDivs=[spans[0],{},...spans.slice(1)]
    async render() {}
    cancel() {}
    static cleanup() {}
  }
  const {Layer,react}=build(TextLayer)
  const view={scale:1.5,userUnit:2,rotation,rawDims:{pageWidth:100,pageHeight:150}}
  const frame={view,pdfPage:{getTextContent:async()=>content}}
  const tree=Layer({m:{set:assert.fail},s:{focusId:1},frame})
  tree.children[0].props.ref.current=node
  const cleanup=react.effects[0].fn()
  function mouse(type,clientX,clientY,detail=1) {
    let prevented=false
    listeners.get(type)?.({clientX,clientY,button:0,buttons:1,detail,preventDefault(){prevented=true}})
    return prevented
  }
  const offsets=()=>[selection.anchorNode.line,selection.anchorOffset,selection.focusNode.line,selection.focusOffset]
  return {node,spans,listeners,selection,offsets,mouse,cleanup}
}

test('font-ready correction uses PDF advances, user units and the displayed axis', async () => {
  let resolve
  const page=mountedPage({ready:new Promise(done=>{resolve=done})})
  await flush()
  const scales=()=>page.spans.map(s=>Number(s.style.values['--scale-x']))
  assert.deepEqual(scales(),[1.5,1.5,1.5])
  resolve()
  await flush()
  assert.equal(page.node.lang,'')
  assert.equal(page.node.style.width,'300px')
  assert.equal(page.node.style.height,'450px')
  assert.deepEqual(scales(),[1.35,1.8,1.125])
  page.cleanup()
  const rotated=mountedPage({rotation:90,lang:'zh-CN'})
  await flush()
  assert.equal(rotated.node.lang,'zh-CN')
  assert.equal(rotated.spans[0].style.values['--scale-x'],'13.5')
  rotated.cleanup()
})

test('drag keeps its anchor across gaps, short lines, reversal and trailing whitespace', async () => {
  const {mouse,offsets,listeners,cleanup}=mountedPage()
  await flush()
  assert.equal(mouse('mousedown',30,15,2),false)
  assert.equal(mouse('mousedown',30,15),true)
  mouse('mousemove',90,21)
  assert.deepEqual(offsets(),[0,2,0,8])
  mouse('mousemove',95,30)
  assert.deepEqual(offsets(),[0,2,1,5])
  mouse('mousemove',10,15)
  assert.deepEqual(offsets(),[0,2,0,0])
  mouse('mouseup')
  assert.equal(listeners.size,1)
  mouse('mousedown',105,30)
  mouse('mousemove',30,23)
  assert.deepEqual(offsets(),[1,5,1,2])
  mouse('mousemove',60,15)
  assert.deepEqual(offsets(),[1,5,0,5])
  cleanup()
  assert.equal(listeners.size,0)
})

test('a changed external selection and late font completion are left alone', async () => {
  const page=mountedPage()
  await flush()
  page.mouse('mousedown',30,15)
  const external={}
  page.selection.focusNode=external
  page.mouse('mousemove',50,15)
  assert.equal(page.selection.focusNode,external)
  assert.equal(page.listeners.size,1)
  page.cleanup()
  let resolve
  const late=mountedPage({ready:new Promise(done=>{resolve=done})})
  await flush()
  late.cleanup()
  resolve()
  await flush()
  assert.equal(late.listeners.size,0)
  assert.equal(late.spans[0].style.values['--scale-x'],'1.5')
})

test('a small run stays reachable below its bottom beside larger type', async () => {
  const {spans,mouse,offsets,cleanup}=mountedPage()
  Object.assign(spans[0].getBoundingClientRect(),{left:0,right:50,width:50,top:5,height:20,bottom:25})
  Object.assign(spans[1].getBoundingClientRect(),{left:50,right:100,width:50,top:10,height:10,bottom:20})
  await flush()
  mouse('mousedown',20,15)
  mouse('mousemove',80,22)
  assert.deepEqual(offsets(),[0,2,1,3])
  cleanup()
})

test('edge scrolling follows a stationary pointer and stops on release', async () => {
  const frames=new Map()
  const paper={
    scrollTop:0,scrollLeft:0,
    getBoundingClientRect:()=>({left:0,top:0,width:150,height:20}),
    scrollBy(x,y){this.scrollTop+=y},
  }
  const {mouse,offsets,cleanup}=mountedPage({paper,frames})
  await flush()
  mouse('mousedown',20,15)
  mouse('mousemove',40,50)
  frames.get(1)()
  assert.ok(paper.scrollTop>0)
  assert.deepEqual(offsets(),[0,1,1,3])
  assert.equal(frames.size,1)
  mouse('mouseup')
  assert.equal(frames.size,0)
  cleanup()
})

test('justified text uses matching glyph advances and preserves original spaces and EOL', async () => {
  const item={str:'Hi fi',dir:'ltr',transform:[10,0,0,10,20,40],width:15,hasEOL:true}
  const unmatched={...item,str:'No match'}
  const content={items:[item,unmatched]}
  const glyphs=[{unicode:'H',width:500},20,{unicode:'i',width:220},-300,{unicode:'ﬁ',width:500}]
  const pdfPage={
    getTextContent:async()=>content,
    getOperatorList:async()=>({fnArray:[44],argsArray:[[glyphs]]}),
  }
  let items
  const {Layer,react}=build(class {
    constructor({textContentSource}){items=textContentSource.items}
    async render(){}
    cancel(){}
    static cleanup(){}
  })
  const tree=Layer({m:{set:assert.fail},s:{},frame:{view:{scale:1},pdfPage}})
  tree.children[0].props.ref.current=textNode()
  const cleanup=react.effects[0].fn()
  await flush()
  assert.deepEqual(items.slice(0,3).map(i=>[i.str,i.width,i.transform[4],i.hasEOL]),
    [['Hi',7,20,false],[' ',3,27,false],['fi',5,30,true]])
  assert.equal(items[3],unmatched)
  assert.deepEqual(content.items,[item,unmatched])
  cleanup()
})

test('dense text layers publish in one batch only while the frame is current',async()=>{
  for(const obsolete of [false,true]){
    let finish
    const host=textNode(),writes=[]
    host.replaceChildren=function(fragment){
      this.children=fragment?.children??[]
      if(fragment)writes.push(this.children.length)
    }
    const {Layer,react}=build(class {
      constructor({container}){
        assert.notEqual(container,host)
        this.node=container
      }
      async render(){
        for(let i=0;i<1200;i++)this.node.children.push({parent:this.node,i})
        await new Promise(done=>{finish=done})
      }
      cancel(){}
      static cleanup(){}
    })
    const frame={view:{scale:1},pdfPage:{async getTextContent(){return {items:[{str:'text'}]}}}}
    const tree=Layer({m:{set:assert.fail},s:{focusId:1},frame})
    tree.children[0].props.ref.current=host
    const cleanup=react.effects[0].fn()
    await flush()
    assert.deepEqual(host.children,[])
    if(obsolete)cleanup()
    finish()
    await flush()
    assert.deepEqual(writes,obsolete?[]:[1200])
    if(!obsolete){
      assert.equal(host.children.at(-1).i,1199)
      cleanup()
    }
  }
})
