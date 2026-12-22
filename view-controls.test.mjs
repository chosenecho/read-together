import test from 'node:test'
import assert from 'node:assert/strict'
import { DOCUMENT_ZOOM, resolveView, steppedZoom, wheelZoom, captureZoomAnchor, restoreZoomAnchor } from './view-controls.mjs'

test('DSH zoom constants and stepped controls', () => {
  assert.deepEqual(DOCUMENT_ZOOM, { minimum: .25, maximum: 4, step: .25, presets: [.25, .5, 1, 1.5, 2] })
  assert.equal(Object.isFrozen(DOCUMENT_ZOOM), true)
  assert.equal(steppedZoom(1, 1), 1.25)
  assert.equal(steppedZoom(wheelZoom(2,208), 1), 1.25)
  assert.equal(steppedZoom(1.001, -1), .75)
  assert.equal(steppedZoom(.98, 1), 1)
  assert.equal(steppedZoom(1, -1), .75)
  assert.equal(steppedZoom(.25, -1), .25)
  assert.equal(steppedZoom(4, 1), 4)
})

test('resolveView accepts fit or bounded zoom', () => {
  assert.deepEqual(resolveView({ fit: 'width' }), { fit: 'width', zoom: 1 })
  assert.deepEqual(resolveView({ fit: 'page' }), { fit: 'page', zoom: 1 })
  assert.deepEqual(resolveView({ zoom: 1.25 }), { fit: 'actual', zoom: 1.25 })
  for (const value of [null, {}, { fit: 'width', zoom: 1 }, { fit: 'x' }, { zoom: NaN }, { zoom: 0.1 }]) assert.throws(() => resolveView(value), /视图|fit|zoom/)
})

test('wheel zoom follows continuous deltaMode scaling and clamps', () => {
  assert.equal(wheelZoom(1, 0), 1)
  assert.equal(wheelZoom(1, -300), Math.E)
  assert.equal(wheelZoom(1, 1, 1), Math.exp(-16 / 300))
  assert.equal(wheelZoom(1, 1, 2, 600), .25)
  assert.equal(wheelZoom(4, -10000), 4)
  assert.equal(wheelZoom(.25, 10000), .25)
})

const makeView = () => ({ scrollLeft: 200, scrollTop: 300, clientWidth: 500, clientHeight: 400, getBoundingClientRect: () => ({ left: 10, top: 20 }) })
const makePage = (viewport, offset, width = 800, height = 1200) => ({
  width, height, offset,
  getBoundingClientRect() {
    const bounds = viewport.getBoundingClientRect()
    return {
      left: bounds.left + offset.x - viewport.scrollLeft,
      top: bounds.top + offset.y - viewport.scrollTop,
      width: this.width, height: this.height,
    }
  },
})

test('zoom anchor preserves the same page point', () => {
  const viewport = makeView(); const page = makePage(viewport, {x: 250, y: 350})
  const anchor = captureZoomAnchor(viewport, page, 260, 220)
  page.width = 1200; page.height = 1800
  restoreZoomAnchor(viewport, page, anchor)
  assert.equal(viewport.scrollLeft, 300)
  assert.equal(viewport.scrollTop, 375)
})

test('anchor restoration survives changed viewport and centered page layout', () => {
  const viewport = makeView(); const page = makePage(viewport, {x: 250, y: 350})
  const anchor = captureZoomAnchor(viewport, page, 310, 270)
  const nextViewport = {left: 40, top: 30}
  viewport.getBoundingClientRect = () => nextViewport
  viewport.scrollLeft = 0; viewport.scrollTop = 0
  page.offset.x = 400; page.offset.y = 300
  page.width = 1000; page.height = 1500
  restoreZoomAnchor(viewport, page, anchor)
  assert.equal(viewport.scrollLeft, 412.5)
  assert.equal(viewport.scrollTop, 300)
})
