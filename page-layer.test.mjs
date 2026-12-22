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

function textNode() {
  return {
    children: ['stale'],
    style: {values: {}, setProperty(name, value) { this.values[name] = value }},
    replaceChildren() { this.children = [] },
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
  assert.equal(node.style.values['--total-scale-factor'], '3')
  await flush()
  assert.equal(instances.length, 1)
  assert.equal(instances[0].options.textContentSource, content)
  assert.equal(instances[0].options.container, node)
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
  assert.deepEqual(patches, [{status: '文字层不可用。'}])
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
