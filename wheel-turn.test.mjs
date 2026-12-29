import test from 'node:test'
import { strict as assert } from 'node:assert'
import { createWheelTurn } from './view-controls.mjs'
import { createReaderModel } from './navigation.mjs'

function fixture(viewport = {}, snapshot = {}) {
  let at = 1000
  const state = { visible: true, total: 4, page: 2, ...snapshot }
  const el = { scrollTop: 0, clientHeight: 500, scrollHeight: 1100, ...viewport }
  const target = { isContentEditable: false }
  el.contains = node => node === el || node === target
  const turn = createWheelTurn()
  const event = (deltaY, { gap = 200, ...extra } = {}) => {
    at += gap
    let prevented = false, count = 0
    return { deltaY, deltaX: 0, deltaMode: 0, target, timeStamp: at, ...extra,
      preventDefault() { this.defaultPrevented = prevented = true; count++ }, wasPrevented: () => prevented, countPrevented: () => count }
  }
  return { el, state, turn, event }
}

test('page edges turn one page; the body keeps native scrolling; pending turns do not queue', () => {
  const { el, state, turn, event } = fixture({ scrollTop: 250, scrollHeight: 900 })
  const body = event(40)
  assert.equal(turn(body, el, state), 0)
  assert.equal(body.countPrevented(), 0)
  el.scrollTop = 400
  const down = event(50)
  assert.equal(turn(down, el, state), 1)
  assert.equal(down.wasPrevented(), true)
  state.page = 3
  state.loading = true
  assert.equal(turn(event(50, { gap: 10 }), el, state), 0) // loading is not queued
  state.loading = false
  el.scrollTop = 400
  assert.equal(turn(event(50, { deltaMode: 1, gap: 300 }), el, state), 1)
  state.page = 3
  el.scrollTop = 0
  assert.equal(turn(event(-40, { deltaMode: 1, gap: 300 }), el, state), -1)
  state.page = 2
  state.pagePending = true
  assert.equal(turn(event(-1, { deltaMode: 1, gap: 10 }), el, state), 0)
  state.pagePending = false
  state.page = 4
  el.scrollTop = 400
  const last = event(100)
  assert.equal(turn(last, el, state), 0)
  assert.equal(last.countPrevented(), 1) // no host scroll past the last page
  state.page = 1
  el.scrollTop = 0
  assert.equal(turn(event(-50), el, state), 0)
})

test('whole visible pages turn per notch without a fit or delta-size gate', () => {
  for (const fit of ['page', 'width']) {
    const { el, state, turn, event } = fixture({ scrollHeight: 500 }, { fit })
    assert.equal(turn(event(32), el, state), 1)
    assert.equal(turn(event(32, { gap: 17 }), el, state), 0)
    state.page = 3
    assert.equal(turn(event(32, { gap: 290 }), el, state), 1)
  }
  const { el, state, turn, event } = fixture({ scrollTop: 500, scrollHeight: 1000 })
  assert.equal(turn(event(100, { deltaMode: 1 }), el, state), 1)
  el.scrollTop = 0
  state.page = 3
  assert.equal(turn(event(-100, { deltaMode: 1, gap: 280 }), el, state), -1)
})

test('trackpad coast after a peak cannot turn twice, even if the first page renders before the tail', () => {
  const { el, state, turn, event } = fixture({ scrollHeight: 500 })
  const samples = [15, 32, 47, 40, 24, 12, 5, 2, 1]
  const accepted = samples.map((delta, i) => {
    if (i === 3) { state.page = 3; el.scrollTop = 0 }
    return turn(event(delta, { gap: 17 }), el, state)
  })
  assert.deepEqual(accepted, [1, 0, 0, 0, 0, 0, 0, 0, 0])
  // The last rounded pixels can arrive farther apart than the earlier events.
  for (const gap of [50, 70, 95]) assert.equal(turn(event(1, { gap }), el, state), 0)
  state.page = 3
  assert.equal(turn(event(32, { gap: 290 }), el, state), 1)
})

test('a reverse gesture resets the coast; repeated deliberate notches still advance', () => {
  const { el, state, turn, event } = fixture({ scrollHeight: 500 })
  assert.equal(turn(event(120), el, state), 1)
  assert.equal(turn(event(120, { gap: 45 }), el, state), 1)
  assert.equal(turn(event(32, { gap: 200 }), el, state), 1)
  state.page = 3
  assert.equal(turn(event(-32, { gap: 17 }), el, state), -1)
  assert.equal(turn(event(32, { gap: 17 }), el, state), 1)
  state.page = 3
  assert.equal(turn(event(32, { gap: 500 }), el, state), 1)
  state.page = 4
  assert.equal(turn(event(32, { gap: 500 }), el, state), 0)
})

test('three smaller mouse notches still advance three whole pages', () => {
  const {el,state,turn,event}=fixture({scrollHeight:500},{page:1})
  for(let i=0;i<3;i++)state.page+=turn(event(66,{gap:85}),el,state)
  assert.equal(state.page,4)
})

test('a wheel turn takes priority over delegated navigation and document opens', async () => {
  for(const action of ['navigate','open']){
    const gate=Promise.withResolvers(), started=Promise.withResolvers()
    const m=createReaderModel({
      load:async path=>({path,doc:{numPages:5}}),call:async()=>({}),
      render:async ({page})=>{
        if(page===5){started.resolve();await gate.promise}
        return {page}
      },
    })
    await m.open('a.pdf',undefined,2)
    const job=m.run({action,page:5,path:action==='open'?'b.pdf':'a.pdf'})
    await started.promise
    const {el,turn,event}=fixture({scrollHeight:500})
    const direction=turn(event(120),el,m.snapshot())
    assert.equal(direction,1)
    await m.locate(m.snapshot().page+direction,{source:'wheel'})
    gate.resolve()
    await assert.rejects(job,/取消/)
    assert.equal(m.snapshot().page,3)
    assert.equal(m.snapshot().path,'a.pdf')
  }
})

test('zoom shortcuts, editable targets, overlays and sideways wheels stay outside the reader', () => {
  const { el, state, turn, event } = fixture({ scrollHeight: 500 })
  for (const key of ['ctrlKey', 'metaKey', 'altKey', 'shiftKey', 'defaultPrevented', 'isComposing']) {
    const ignored = event(100, { [key]: true, gap: 360 })
    assert.equal(turn(ignored, el, state), 0, key)
    assert.equal(ignored.wasPrevented(), false, key)
  }
  const horizontal = event(0, { deltaX: 40, gap: 360 })
  assert.equal(turn(horizontal, el, state), 0)
  assert.equal(horizontal.wasPrevented(), false)
  const diagonal = event(100, { deltaX: 15, gap: 500 })
  assert.equal(turn(diagonal, el, state), 1)
  assert.equal(diagonal.wasPrevented(), true)
  state.page = 2
  assert.equal(turn(diagonal, el, state), 0) // same DOM event, no replay
  assert.equal(diagonal.countPrevented(), 1)
  const outside = event(100, { gap: 360 })
  el.contains = () => false
  assert.equal(turn(outside, el, state), 0)
  const editable = { isContentEditable: true }
  el.contains = node => node === editable
  assert.equal(turn(event(100, { target: editable, gap: 360 }), el, state), 0)
  assert.equal(turn(event(100, { gap: 360 }), el, { ...state, visible: false }), 0)
})

test('wheel-up marks only the successful new frame for bottom placement; render errors preserve state', async () => {
  let fail = false
  const m = createReaderModel({
    load: async () => ({ doc: { numPages: 4 }, version: 'v', path: 'a.pdf' }),
    call: async () => ({ ok: true }),
    render: async request => {
      if (fail) throw Error('failed to render')
      return { page: request.page }
    },
  })
  await m.open('a.pdf', undefined, 3)
  await m.view({ zoom: 1.25 })
  const before = m.frame()
  await m.locate(2, { source: 'wheel' })
  assert.equal(m.frame().page, 2)
  assert.notEqual(m.frame(), before)
  assert.equal(m.frame().wheelBottom, true)
  assert.equal(before.wheelBottom, undefined)
  assert.equal(m.snapshot().zoom, 1.25)
  assert.equal(m.snapshot().fit, 'actual')
  assert.match(m.snapshot().locationNotice, /第 2 页/)
  for (const [target, source] of [[3, 'wheel'], [4, 'wheel'], [3, 'toolbar'], [1, undefined]]) {
    await m.locate(target, { source })
    assert.equal(m.frame().wheelBottom, undefined)
  }
  fail = true
  const original = m.frame()
  await assert.rejects(m.locate(2, {source:'wheel'}), /failed to render/)
  assert.equal(m.frame(), original)
  assert.equal(m.snapshot().canRetryRender, true)
})
