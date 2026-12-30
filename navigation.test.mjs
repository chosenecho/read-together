import {strict as assert} from 'node:assert'
import {test} from 'node:test'
import {createReaderModel,readPageText,withoutOverprint} from './navigation.mjs'

test('faux bold collapses for selection and reading without losing repeated words or line breaks',async()=>{
 const glyph=(x,y=100)=>({str:'人',fontName:'Song',width:14,height:14,transform:[14,0,0,14,x,y]})
 const items=[glyph(0),glyph(.21),glyph(.42),glyph(14),{...glyph(14.21),hasEOL:true},glyph(0,86)]
 const source={items,styles:{}}
 const layer=withoutOverprint(source)
 assert.equal(layer.styles,source.styles)
 assert.deepEqual(layer.items,[items[0],{...items[3],hasEOL:true},items[5]])
 assert.equal(items[3].hasEOL,undefined)
 const doc={getPage:async()=>({getTextContent:async()=>source})}
 assert.deepEqual(await readPageText(doc,1),{text:'人 人\n人',truncated:false})
 const distinct={items:[glyph(0),{...glyph(.2),fontName:'Other'},glyph(.4),glyph(.99),glyph(1,80),{str:'人'},{str:'人'}]}
 assert.equal(withoutOverprint(distinct),distinct)
})

test('joined overprint needs both flanking glyphs at matching coordinates',()=>{
 const glyph=(str,x,width=10)=>({str,width,height:10,dir:'ltr',fontName:'bold',transform:[10,0,0,10,x,12]})
 const a=glyph('明',0),pair=glyph('明明',.3,20),b=glyph('明',10.45)
 assert.deepEqual(withoutOverprint({items:[a,pair,b]}).items,[a,b])
 for(const items of [[a,pair],[a,pair,glyph('明',30)],[a,pair,glyph('天',10.45)]]){
  assert.deepEqual(withoutOverprint({items}).items,items)
 }
})

function makeDoc(numPages = 5, {labels = [], texts = []} = {}) {
  function page(n) {
    const value = texts[n - 1]
    const items = value === undefined ? [{str: 'Page ' + n + ' text'}]
      : typeof value === 'string' ? value.split('').map(ch => ch === '\n' ? {str: '', hasEOL: true} : {str: ch})
      : value
    return {async getTextContent() { return {items} }}
  }
  return {
    numPages, destroyCount: 0,
    async destroy() { this.destroyCount++ },
    async getPage(n) { if (!Number.isInteger(n) || n < 1 || n > numPages) throw Error('无效页码'); return page(n) },
    async getPageLabels() { return labels },
    async getOutline() { return [{title: 'Part', dest: [{ref: 1}], items: [{title: 'Sub', dest: 'later', items: []}]}] },
    async getDestination(name) { return name === 'later' ? [{ref: 2}] : null },
    async getPageIndex(ref) { return ref.ref === 1 ? 0 : ref.ref === 2 ? 2 : -1 },
  }
}

function setup({docs, call: caller, load: loader, render} = {}) {
  const calls = []
  const call = caller ? async (action, data) => { calls.push({action, data}); return caller(action, data) }
    : async (action, data) => { calls.push({action, data}); return {ok: true} }
  const load = loader || (async path => { const value = docs?.[path]; if (value instanceof Error) throw value; return {doc: value || makeDoc(5), version: path + 'v', path} })
  const m = createReaderModel({call, load, render})
  return {m, calls}
}
const views = calls => calls.filter(c => c.action === 'view').map(c => c.data)
const VIEW_KEYS = ['displayedAt', 'page', 'path', 'total', 'version', 'viewRevision', 'visible']

test('open: explicit page, same-path reopen keeps the current page, failures keep the old document', async () => {
  const a = makeDoc(5), b = makeDoc(5), docs = {'a.pdf': a, 'b.pdf': b}
  let fail = false, shown = 0
  const {m, calls} = setup({load: async path => { if (fail && path === 'b.pdf') throw Error('offline'); return {doc: docs[path], version: path + 'v', path} }})
  await m.open('a.pdf', () => shown++)
  assert.equal(m.snapshot().page, 1)
  assert.equal(m.snapshot().visible, true)
  assert.equal(m.snapshot().total, 5)
  assert.equal(m.snapshot().version, 'a.pdfv')
  assert.equal(shown, 1)
  const opened = await m.run({action: 'open', path: 'a.pdf', page: 4}, {}, () => shown++)
  assert.deepEqual(opened, {path: 'a.pdf', page: 4})
  assert.equal(m.snapshot().page, 4)
  assert.equal(shown, 2)
  await m.locate(2)
  await m.open('a.pdf', () => shown++)
  assert.equal(m.snapshot().page, 2)
  const before = m.doc()
  fail = true
  await assert.rejects(m.open('b.pdf'), /offline/)
  assert.equal(m.doc(), before)
  assert.equal(m.snapshot().path, 'a.pdf')
  assert.equal(m.snapshot().page, 2)
  assert.equal(m.snapshot().visible, true)
  assert.match(m.snapshot().status, /offline/)
  fail = false
  await assert.rejects(m.open('b.pdf', () => {}, 99, {strictPage: true}), /有效文件页序/)
  assert.equal(m.doc(), before)
  assert.equal(m.snapshot().path, 'a.pdf')
  assert.equal(m.snapshot().page, 2)
  assert.ok(views(calls).length >= 3)
  for (const view of views(calls)) assert.deepEqual(Object.keys(view).sort(), VIEW_KEYS)
})

test('opening B renders it offscreen while A stays navigable; success commits B at its target page', async () => {
  const a = makeDoc(12), b = makeDoc(5), docs = {'a.pdf': a, 'b.pdf': b}
  let release, startedResolve
  const started = new Promise(resolve => { startedResolve = resolve })
  const render = async request => {
    if (request.doc === b) { startedResolve(); await new Promise(resolve => { release = resolve }) }
    return {doc: request.doc, page: request.page}
  }
  const {m} = setup({docs, render})
  await m.open('a.pdf'); await m.locate(10)
  let shown = 0
  const opening = m.open('b.pdf', () => shown++)
  await started
  assert.equal(m.doc(), a)
  assert.equal(m.snapshot().path, 'a.pdf')
  assert.equal(m.snapshot().page, 10)
  await m.locate(11)
  assert.equal(m.snapshot().page, 11)
  assert.equal(m.snapshot().path, 'a.pdf')
  release()
  await opening
  assert.equal(m.doc(), b)
  assert.equal(m.snapshot().path, 'b.pdf')
  assert.equal(m.snapshot().page, 1)
  assert.equal(m.snapshot().loading, false)
  assert.equal(m.snapshot().visible, true)
  assert.equal(shown, 1)
})

test('cancelling a pending switch keeps the old document at the page reached meanwhile', async () => {
  const a = makeDoc(12), b = makeDoc(5), docs = {'a.pdf': a, 'b.pdf': b}
  let release, startedResolve
  const started = new Promise(resolve => { startedResolve = resolve })
  const render = async request => {
    if (request.doc === b) { startedResolve(); await new Promise(resolve => { release = resolve }) }
    return {doc: request.doc, page: request.page}
  }
  const {m} = setup({docs, render})
  await m.open('a.pdf'); await m.locate(10)
  const opening = m.open('b.pdf')
  await started
  await m.locate(11)
  m.cancelOpen()
  release()
  await assert.rejects(opening, /取消或目标已切换/)
  assert.equal(m.doc(), a)
  assert.equal(m.snapshot().path, 'a.pdf')
  assert.equal(m.snapshot().page, 11)
  assert.equal(m.snapshot().loading, false)
  assert.equal(m.snapshot().status, '')
  assert.equal(b.destroyCount, 1)
})

test('a failed target render keeps the old document and its latest page', async () => {
  const a = makeDoc(12), b = makeDoc(5), docs = {'a.pdf': a, 'b.pdf': b}
  let failResolve
  const reached = new Promise(resolve => { failResolve = resolve })
  const render = async request => {
    if (request.doc === b) { failResolve(); throw Error('render failed') }
    return {doc: request.doc, page: request.page}
  }
  const {m} = setup({docs, render})
  await m.open('a.pdf'); await m.locate(10)
  const opening = m.open('b.pdf')
  await reached
  await m.locate(11)
  await assert.rejects(opening, /render failed/)
  assert.equal(m.doc(), a)
  assert.equal(m.snapshot().path, 'a.pdf')
  assert.equal(m.snapshot().page, 11)
  assert.equal(m.snapshot().visible, true)
  assert.equal(m.snapshot().loading, false)
  assert.match(m.snapshot().status, /render failed/)
  assert.equal(b.destroyCount, 1)
})

test('a page turn publishes only after its render succeeds, and failure keeps the frame and page', async () => {
  let release, startedResolve
  const started = new Promise(resolve => { startedResolve = resolve })
  const render = async request => {
    if (request.page === 2) { startedResolve(); await new Promise(resolve => { release = resolve }) }
    if (request.page === 3) throw Error('page render failed')
    return {doc: request.doc, page: request.page, marker: request.page}
  }
  const {m} = setup({render})
  await m.open('a.pdf')
  const firstFrame = m.frame()
  const turning = m.locate(2)
  await started
  assert.equal(m.snapshot().page, 1)
  assert.equal(m.snapshot().pagePending, true)
  assert.equal(m.frame(), firstFrame)
  assert.equal(m.frame().page, 1)
  assert.equal(m.frame().marker, 1)
  release()
  await turning
  assert.equal(m.snapshot().page, 2)
  assert.equal(m.snapshot().pagePending, false)
  const secondFrame = m.frame()
  await assert.rejects(m.locate(3), /page render failed/)
  assert.equal(m.snapshot().page, 2)
  assert.equal(m.snapshot().pagePending, false)
  assert.equal(m.frame(), secondFrame)
  assert.equal(m.frame().page, 2)
  assert.equal(m.frame().marker, 2)
})

test('a late render of the old document cannot overwrite a newly opened document', async () => {
  const a = makeDoc(5), b = makeDoc(5), docs = {'a.pdf': a, 'b.pdf': b}
  let release, startedResolve
  const started = new Promise(resolve => { startedResolve = resolve })
  const render = async request => {
    if (request.doc === a && request.page === 2) { startedResolve(); await new Promise(resolve => { release = resolve }) }
    return {doc: request.doc, page: request.page}
  }
  const {m} = setup({docs, render})
  await m.open('a.pdf')
  const turning = m.locate(2)
  await started
  await m.open('b.pdf')
  release()
  await assert.rejects(turning, /取消或目标已切换/)
  assert.equal(m.doc(), b)
  assert.equal(m.snapshot().path, 'b.pdf')
  assert.equal(m.snapshot().page, 1)
})

test('pages reads the page the user was on when speaking, resolves relative from it, and never moves the view', async () => {
  const {m, calls} = setup()
  await m.open('a.pdf'); await m.locate(2)
  const turn = m.snapshot()
  await m.locate(3)
  const revision = m.snapshot().viewRevision, syncs = views(calls).length
  const result = await m.run({action: 'pages'}, turn, () => {}, () => true, 'job-1')
  assert.deepEqual(result, {path: 'a.pdf', page: 2, text: 'Page 2 text'})
  assert.deepEqual(Object.keys(result).sort(), ['page', 'path', 'text'])
  assert.equal(m.snapshot().page, 3)
  assert.equal(m.snapshot().viewRevision, revision)
  assert.equal(views(calls).length, syncs)
  assert.equal((await m.run({action: 'pages', relative: 1}, turn)).page, 3)
  assert.equal((await m.run({action: 'pages', relative: -1}, turn)).page, 1)
  assert.equal((await m.run({action: 'pages', page: 4}, turn)).page, 4)
  assert.equal((await m.run({action: 'pages', path: 'a.pdf', page: 1}, turn)).page, 1)
  assert.equal(m.snapshot().page, 3)
  await assert.rejects(m.run({action: 'pages', page: 2, relative: 1}, turn), /不能同时/)
  await assert.rejects(m.run({action: 'pages', relative: -5}, turn), e => { assert.match(e.message, /前面没有更多页/); assert.doesNotMatch(e.message, /5/); return true })
  await assert.rejects(m.run({action: 'pages', relative: 10}, turn), e => { assert.match(e.message, /后面没有更多页/); assert.doesNotMatch(e.message, /5/); return true })
  await assert.rejects(m.run({action: 'pages', page: 99}, turn), e => { assert.match(e.message, /这一页不存在/); assert.doesNotMatch(e.message, /5/); return true })
  assert.equal(m.snapshot().page, 3)
})

test('pages and navigate refuse a path naming another document', async () => {
  const {m, calls} = setup()
  await m.open('a.pdf'); await m.locate(2)
  const turn = m.snapshot()
  const syncs = views(calls).length
  await assert.rejects(m.run({action: 'pages', path: 'b.pdf', page: 1}, turn, () => {}, () => true, 'job-p'), /目标已切换/)
  await assert.rejects(m.run({action: 'navigate', path: 'b.pdf', relative: 1}, turn, () => {}, () => true, 'job-n'), /目标已切换/)
  assert.equal(m.snapshot().page, 2)
  assert.equal(m.snapshot().path, 'a.pdf')
  assert.equal(views(calls).length, syncs)
  const moved = await m.run({action: 'navigate', path: 'a.pdf', relative: 1}, turn)
  assert.equal(moved.page, 3)
  assert.equal(m.snapshot().page, 3)
})

test('pages and navigate reject stale turn paths/versions and invalid page arguments', async () => {
  const {m} = setup()
  await m.open('a.pdf'); await m.locate(2)
  const good = m.snapshot()
  for (const bad of [{...good, path: 'b.pdf'}, {...good, version: 'old'}]) {
    await assert.rejects(m.run({action: 'pages'}, bad), /目标已切换/)
    await assert.rejects(m.run({action: 'navigate', relative: 1}, bad), /目标已切换/)
  }
  for (const [args, pattern] of [
    [{page: 0}, /这一页不存在/], [{page: 6}, /这一页不存在/], [{page: 1.5}, /有效的文件页序/],
    [{relative: 0.5}, /relative 必须是整数/], [{relative: -2}, /前面没有更多页/], [{relative: 10}, /后面没有更多页/],
  ]) {
    await assert.rejects(m.run({action: 'pages', ...args}, good), pattern, JSON.stringify(args))
  }
  for (const [args, pattern] of [
    [{}, /请指定/], [{page: 1, relative: 1}, /不能同时/], [{page: 1.5}, /有效的文件页序/],
    [{relative: 0.5}, /relative 必须是整数/],
    [{page: 0}, /这一页不存在/], [{page: 6}, /这一页不存在/],
  ]) {
    await assert.rejects(m.run({action: 'navigate', ...args}, good), pattern, JSON.stringify(args))
  }
  assert.equal(m.snapshot().page, 2)
  await m.locate(5)
  assert.deepEqual(await m.run({action: 'navigate', relative: 1}, m.snapshot()), {path: 'a.pdf', page: 5})
  assert.equal(m.snapshot().page, 5)
})

test('pages extracts plain text only: EOL handling, 20000-char cap and an empty-layer error', async () => {
  const doc = makeDoc(5, {texts: [[], [{str: 'Hello'}, {str: 'world', hasEOL: true}, {str: 'next'}], [{str: 'a'.repeat(20010)}]]})
  const {m} = setup({load: async () => ({doc, version: 'v', path: 'a.pdf'})})
  await m.open('a.pdf')
  assert.deepEqual(await m.run({action: 'pages', page: 2}, m.snapshot()), {path: 'a.pdf', page: 2, text: 'Hello world\nnext'})
  const long = await m.run({action: 'pages', page: 3}, m.snapshot())
  assert.equal(long.truncated, true)
  assert.equal(long.text.length, 20000)
  assert.equal(long.text, 'a'.repeat(20000))
  assert.deepEqual(Object.keys(long).sort(), ['page', 'path', 'text', 'truncated'])
  await assert.rejects(m.run({action: 'pages', page: 1}, m.snapshot()), /只支持文字型 PDF/)
  await assert.rejects(readPageText(doc, 1), /只支持文字型 PDF/)
})

test('readPageText only flags truncation past the limit, trims whitespace, and rejects whitespace-only pages', async () => {
  const doc = makeDoc(4, {texts: [
    [{str: 'a'.repeat(19999)}],
    [{str: 'b'.repeat(20000)}],
    [{str: 'c'.repeat(19998) + '   '}, {str: 'tail'}],
    [{str: '  \n\t '}],
  ]})
  assert.deepEqual(await readPageText(doc, 1), {text: 'a'.repeat(19999), truncated: false})
  assert.deepEqual(await readPageText(doc, 2), {text: 'b'.repeat(20000), truncated: false})
  assert.deepEqual(await readPageText(doc, 3), {text: 'c'.repeat(19998), truncated: true})
  await assert.rejects(readPageText(doc, 4), /只支持文字型 PDF/)
})

test('retired and unknown actions are rejected without touching the view', async () => {
  const {m, calls} = setup()
  await m.open('a.pdf'); await m.locate(2)
  const before = m.snapshot(), syncs = views(calls).length
  for (const args of [{action: 'find', query: 'x'}, {action: 'annotation_add', note: 'x'}, {action: 'export_status'}, {action: 'unknown'}]) {
    await assert.rejects(m.run(args, before), /未知的阅读操作/, args.action)
  }
  assert.equal(m.snapshot().page, 2)
  assert.equal(m.snapshot().viewRevision, before.viewRevision)
  assert.equal(views(calls).length, syncs)
})

test('navigate moves and clamps relative out-of-range targets while explicit pages still fail', async () => {
  const {m, calls} = setup()
  await m.open('a.pdf')
  const moved = await m.run({action: 'navigate', relative: 1}, m.snapshot())
  assert.deepEqual(moved, {path: 'a.pdf', page: 2})
  assert.equal(m.snapshot().page, 2)
  assert.deepEqual(views(calls).at(-1), {displayedAt: m.snapshot().displayedAt, path: 'a.pdf', page: 2, total: 5, version: 'a.pdfv', visible: true, viewRevision: m.snapshot().viewRevision})
  const last = await m.run({action: 'navigate', relative: 10}, m.snapshot())
  assert.deepEqual(last, {path: 'a.pdf', page: 5})
  assert.equal(m.snapshot().page, 5)
  const first = await m.run({action: 'navigate', relative: -10}, m.snapshot())
  assert.deepEqual(first, {path: 'a.pdf', page: 1})
  assert.equal(m.snapshot().page, 1)
  await assert.rejects(m.run({action: 'navigate', page: 99}, m.snapshot()), /这一页不存在/)
  assert.equal(m.snapshot().page, 1)
  await assert.rejects(m.run({action: 'navigate'}, m.snapshot()), /请指定/)
})

test('100-page boundaries clamp relative navigation and reject explicit out-of-range pages', async () => {
  const {m} = setup({docs: {'a.pdf': makeDoc(100)}})
  await m.open('a.pdf')
  await m.locate(98)
  assert.deepEqual(await m.run({action: 'navigate', relative: 5}, m.snapshot()), {path: 'a.pdf', page: 100})
  await assert.rejects(m.run({action: 'pages', relative: 1}, m.snapshot()), /后面没有更多页/)
  await assert.rejects(m.run({action: 'navigate', page: 101}, m.snapshot()), /这一页不存在/)
  assert.equal(m.snapshot().page, 100)
  await m.locate(3)
  assert.deepEqual(await m.run({action: 'navigate', relative: -5}, m.snapshot()), {path: 'a.pdf', page: 1})
  assert.equal(m.snapshot().page, 1)
})

test('view changes fit or zoom through one path, keeps the page and updates the view revision', async () => {
  const {m, calls} = setup()
  await m.open('a.pdf'); await m.locate(2)
  const before = m.snapshot()
  assert.equal(before.page, 2)
  assert.equal(before.fit, 'width')
  assert.equal(before.zoom, 1)
  assert.deepEqual(await m.view({fit: 'page'}), {path: 'a.pdf', page: 2, fit: 'page', zoom: 1})
  assert.equal(m.snapshot().page, 2)
  assert.equal(m.snapshot().fit, 'page')
  assert.equal(m.snapshot().zoom, 1)
  assert.ok(m.snapshot().viewRevision > before.viewRevision)
  const fitRevision = m.snapshot().viewRevision
  assert.deepEqual(await m.run({action: 'view', zoom: 1.5}, m.snapshot()), {path: 'a.pdf', page: 2, fit: 'actual', zoom: 1.5})
  assert.equal(m.snapshot().page, 2)
  assert.equal(m.snapshot().fit, 'actual')
  assert.equal(m.snapshot().zoom, 1.5)
  assert.ok(m.snapshot().viewRevision > fitRevision)
  for (const options of [{}, {fit: 'width', zoom: 1}, {fit: 'actual'}, {zoom: 0.2}, {zoom: 4.25}, {zoom: Number.NaN}]) {
    await assert.rejects(m.view(options))
  }
  const state = m.snapshot(), syncs = views(calls).length
  assert.equal(state.page, 2)
  assert.equal(state.fit, 'actual')
  assert.equal(state.zoom, 1.5)
  assert.equal(views(calls).length, syncs)
  for (const value of views(calls)) assert.deepEqual(Object.keys(value).sort(), VIEW_KEYS)
})

test('view works only on the current visible document and respects a stale delegated revision', async () => {
  const {m} = setup()
  await assert.rejects(m.view({fit: 'width'}), /请先打开 PDF/)
  await m.open('a.pdf'); await m.locate(2)
  const stale = m.snapshot()
  await assert.rejects(m.run({action: 'view', fit: 'page'}, {...stale, path: 'b.pdf'}), /目标已切换/)
  await assert.rejects(m.run({action: 'view', fit: 'page'}, {...stale, version: 'old'}), /目标已切换/)
  await m.view({zoom: 1.25})
  await assert.rejects(m.run({action: 'view', fit: 'page'}, stale, () => {}, () => true, 'job-view'), /阅读位置已变化/)
  assert.equal(m.snapshot().page, 2)
  assert.equal(m.snapshot().zoom, 1.25)
  await m.close()
  await assert.rejects(m.view({fit: 'width'}), /请先打开 PDF/)
})

test('delegated page snapshots validate their page and close invalidates pending reads', async () => {
  let release, startedResolve
  const started = new Promise(resolve => { startedResolve = resolve })
  const doc = makeDoc(5)
  const {m} = setup({load: async () => ({doc, version: 'v', path: 'a.pdf'})})
  await m.open('a.pdf'); await m.locate(2)
  const turn = m.snapshot()
  await assert.rejects(m.run({action: 'pages'}, {...turn, page: 0}), /有效文件页序/)
  await assert.rejects(m.run({action: 'pages'}, {...turn, page: 6}), /有效文件页序/)
  const original = doc.getPage.bind(doc)
  doc.getPage = async page => { startedResolve(); await new Promise(resolve => { release = resolve }); return original(page) }
  const pending = m.run({action: 'pages'}, turn)
  await started
  await m.close()
  release()
  await assert.rejects(pending, /取消或目标已切换/)
  assert.equal(m.snapshot().visible, false)
})

test('the tool revision guard rejects view-changing actions but exempts pages, bookmark_add and bookmark_list', async () => {
  const {m, calls} = setup()
  await m.open('a.pdf'); await m.locate(2)
  const stale = {...m.snapshot()}
  await m.locate(3)
  const before = m.snapshot(), syncs = views(calls).length
  for (const args of [
    {action: 'open', path: 'a.pdf', page: 1}, {action: 'close'}, {action: 'navigate', relative: -1},
    {action: 'view', fit: 'page'},
    {action: 'bookmark_open', id: 'x'}, {action: 'bookmark_remove', id: 'x'}, {action: 'bookmark_update', id: 'x', title: 't'},
  ]) {
    await assert.rejects(m.run(args, stale, () => {}, () => true, 'job-stale'), /阅读位置已变化/, args.action)
  }
  assert.equal(m.snapshot().page, 3)
  assert.equal(m.snapshot().visible, true)
  assert.equal(m.snapshot().viewRevision, before.viewRevision)
  assert.equal(views(calls).length, syncs)
  assert.equal(calls.filter(c => c.action === 'bookmark').length, 0)

  const fromTurn = await m.run({action: 'pages'}, stale, () => {}, () => true, 'job-pages')
  assert.equal(fromTurn.page, 2)
  assert.equal(m.snapshot().page, 3)
  assert.deepEqual(await m.run({action: 'bookmark_add', title: 'saved'}, stale, () => {}, () => true, 'job-add'), {ok: true})
  assert.deepEqual(await m.run({action: 'bookmark_list'}, stale, () => {}, () => true, 'job-list'), {ok: true})
  const requests = calls.filter(c => c.action === 'bookmark')
  assert.equal(requests[0].data.args.action, 'bookmark_add')
  assert.equal(requests[0].data.view.page, 2)
  assert.equal(requests[0].data.jobId, 'job-add')
  assert.equal(requests[1].data.args.action, 'bookmark_list')
  assert.equal(requests[1].data.view.page, 2)
  assert.equal(requests[1].data.jobId, undefined)
  assert.equal(requests.at(-1).data.args.action, 'bookmark_list')
  assert.equal(m.snapshot().page, 3)
})

test('a user page change during an in-flight navigate rejects the stale tool result', async () => {
  let gateNext = false, release, reachedResolve
  const reached = new Promise(resolve => { reachedResolve = resolve })
  const call = async action => {
    if (action === 'view' && gateNext) {
      gateNext = false
      reachedResolve()
      await new Promise(resolve => { release = resolve })
    }
    return {ok: true}
  }
  const {m} = setup({call})
  await m.open('a.pdf'); await m.locate(2)
  gateNext = true
  const pending = m.run({action: 'navigate', relative: 1}, m.snapshot(), () => {}, () => true, 'job-nav')
  await reached
  const userMove = m.locate(4)
  release()
  await assert.rejects(pending, /目标已切换/)
  await userMove
  assert.equal(m.snapshot().page, 4)
  assert.equal(m.snapshot().syncStatus, 'saved')
})

test('close hides the view without destroying the document; reveal returns to the same page', async () => {
  const {m} = setup()
  await m.open('a.pdf'); await m.locate(3)
  const doc = m.doc(), turn = m.snapshot(), revision = m.snapshot().viewRevision
  await m.close()
  assert.equal(m.snapshot().visible, false)
  assert.equal(m.snapshot().page, 3)
  assert.equal(m.doc(), doc)
  assert.equal(doc.destroyCount, 0)
  assert.ok(m.snapshot().viewRevision > revision)
  await assert.rejects(m.run({action: 'pages'}, turn, () => {}, () => true, 'job-5'), /请先打开 PDF/)
  await assert.rejects(m.run({action: 'navigate', relative: 1}, turn), /请先打开 PDF/)
  await m.reveal()
  assert.equal(m.snapshot().visible, true)
  assert.equal(m.snapshot().page, 3)
  assert.equal(m.doc(), doc)
  const reopened = m.snapshot().viewRevision
  const result = await m.run({action: 'close'})
  assert.deepEqual(result, {visible: false})
  assert.equal(m.snapshot().visible, false)
  assert.ok(m.snapshot().viewRevision > reopened)
  await m.reveal()
  assert.equal(m.snapshot().visible, true)
  assert.equal(m.snapshot().page, 3)
  assert.equal(m.doc(), doc)
})

test('a newer open cancels and disposes the stale load without replacing the active view', async () => {
  let release
  const oldDoc = makeDoc(2), newDoc = makeDoc(2)
  const load = path => path === 'old.pdf' ? new Promise(resolve => { release = () => resolve({doc: oldDoc, version: '1', path}) }) : Promise.resolve({doc: newDoc, version: '2', path})
  const {m} = setup({load})
  const pending = m.open('old.pdf')
  await new Promise(resolve => setTimeout(resolve, 0))
  await m.open('new.pdf')
  release()
  await assert.rejects(pending, /取消或目标已切换/)
  assert.equal(m.snapshot().path, 'new.pdf')
  assert.equal(m.doc(), newDoc)
  assert.equal(oldDoc.destroyCount, 1)
})

test('an expired job or cancelOpen discards a late open without revealing or replacing the active document', async () => {
  let release, current = true, shown = 0
  const late = makeDoc(2), active = makeDoc(2)
  const {m} = setup({load: path => path === 'late.pdf'
    ? new Promise(resolve => { release = () => resolve({doc: late, version: '2', path}) })
    : Promise.resolve({doc: active, version: '1', path})})
  await m.open('a.pdf')
  const pending = m.run({action: 'open', path: 'late.pdf'}, {}, () => shown++, () => current)
  current = false
  release()
  await assert.rejects(pending, /取消或目标已切换/)
  assert.equal(m.doc(), active)
  assert.equal(m.snapshot().path, 'a.pdf')
  assert.equal(m.snapshot().page, 1)
  assert.equal(m.snapshot().visible, true)
  assert.equal(shown, 0)
  assert.equal(late.destroyCount, 1)

  let releaseSlow
  const slow = makeDoc(2)
  const second = setup({load: path => path === 'slow.pdf'
    ? new Promise(resolve => { releaseSlow = () => resolve({doc: slow, version: '2', path}) })
    : Promise.resolve({doc: active, version: '1', path})})
  await second.m.open('a.pdf')
  const old = second.m.doc()
  const opening = second.m.open('slow.pdf')
  second.m.cancelOpen()
  assert.equal(second.m.snapshot().loading, false)
  assert.equal(second.m.snapshot().status, '')
  releaseSlow()
  await assert.rejects(opening, /取消或目标已切换/)
  assert.equal(second.m.doc(), old)
  assert.equal(second.m.snapshot().path, 'a.pdf')
  assert.equal(second.m.snapshot().visible, true)
  assert.equal(second.m.snapshot().loading, false)
  assert.equal(slow.destroyCount, 1)
})

test('bookmarks: add uses the turn page and refreshes the list; open can jump to another file', async () => {
  const docs = {'a.pdf': makeDoc(5), 'b.pdf': makeDoc(5)}, requests = []
  const call = async (action, data) => {
    requests.push({action, data})
    if (action !== 'bookmark') return {ok: true}
    if (data.args.action === 'bookmark_add') return {path: 'a.pdf', bookmark: {id: 'x', path: 'a.pdf', page: data.view.page, title: 'saved'}}
    if (data.args.action === 'bookmark_list') return {path: data.args.path, bookmarks: [{id: 'x', page: data.view.page, title: 'saved'}]}
    if (data.args.action === 'bookmark_open') return {path: 'b.pdf', bookmark: {id: 'y', path: 'b.pdf', page: 4, title: 'other'}}
    return {path: data.args.path}
  }
  const {m} = setup({docs, call})
  await m.open('a.pdf'); await m.locate(2)
  const turn = m.snapshot()
  await m.locate(3)
  const added = await m.run({action: 'bookmark_add', title: 'saved'}, turn, () => {}, () => true, 'job-6')
  assert.equal(added.bookmark.page, 2)
  const add = requests.find(r => r.data?.args?.action === 'bookmark_add')
  assert.equal(add.data.view.page, 2)
  assert.equal(add.data.jobId, 'job-6')
  assert.equal(requests.find(r => r.data?.args?.action === 'bookmark_list').data.view.page, 2)
  assert.equal(m.snapshot().page, 3)
  assert.equal(m.snapshot().bookmarks[0].page, 2)
  let shown = 0
  const opened = await m.run({action: 'bookmark_open', id: 'y'}, m.snapshot(), () => shown++)
  assert.equal(opened.bookmark.page, 4)
  assert.equal(m.snapshot().path, 'b.pdf')
  assert.equal(m.snapshot().page, 4)
  assert.equal(m.snapshot().visible, true)
  assert.equal(shown, 1)
})

test('bookmark_open locates within the same document without reloading it', async () => {
  const docs = {'a.pdf': makeDoc(5)}, requests = []
  let loads = 0, shown = 0
  const call = async (action, data) => {
    requests.push({action, data})
    if (action !== 'bookmark') return {ok: true}
    if (data.args.action === 'bookmark_open') return {path: 'a.pdf', bookmark: {id: 'x', path: 'a.pdf', page: 4, title: 'saved'}}
    return {ok: true}
  }
  const load = async path => { loads++; return {doc: docs[path], version: path + 'v', path} }
  const {m} = setup({call, load})
  await m.open('a.pdf'); await m.locate(2)
  const doc = m.doc(), before = m.snapshot().viewRevision
  const result = await m.run({action: 'bookmark_open', id: 'x'}, m.snapshot(), () => shown++)
  assert.equal(result.bookmark.page, 4)
  assert.equal(m.snapshot().page, 4)
  assert.equal(m.snapshot().visible, true)
  assert.equal(m.doc(), doc)
  assert.equal(loads, 1)
  assert.equal(shown, 0)
  assert.ok(m.snapshot().viewRevision > before)
  assert.match(m.snapshot().locationNotice, /已定位到书签 saved/)
  assert.equal(views(requests).at(-1).page, 4)
  assert.equal(requests.filter(r => r.action === 'bookmark').length, 1)
})

test('a failed bookmark list refresh keeps the saved result and reports a visible status', async () => {
  let listFails = false
  const call = async (action, data) => {
    if (action !== 'bookmark') return {ok: true}
    if (data.args.action === 'bookmark_add') return {path: 'a.pdf', bookmark: {id: 'x', path: 'a.pdf', page: data.view.page, title: 'saved'}}
    if (data.args.action === 'bookmark_list') {
      if (listFails) throw Error('list offline')
      return {path: 'a.pdf', bookmarks: [{id: 'x', path: 'a.pdf', page: data.view.page, title: 'saved'}]}
    }
    return {ok: true}
  }
  const {m} = setup({call})
  await m.open('a.pdf'); await m.locate(2)
  const turn = m.snapshot()
  const first = await m.run({action: 'bookmark_add', title: 'saved'}, turn)
  assert.equal(first.bookmark.id, 'x')
  assert.equal(m.snapshot().bookmarks[0].title, 'saved')
  listFails = true
  const saved = await m.run({action: 'bookmark_add', title: 'again'}, turn)
  assert.equal(saved.bookmark.id, 'x')
  assert.equal(m.snapshot().status, '书签已保存，列表刷新失败，请重新打开书签面板。')
  assert.equal(m.snapshot().page, 2)
  assert.equal(m.snapshot().visible, true)
})

test('bookmark_open is rejected when the user moves pages while the request is pending', async () => {
  let release, enteredResolve
  const entered = new Promise(resolve => { enteredResolve = resolve })
  const call = async (action, data) => {
    if (action === 'bookmark' && data.args.action === 'bookmark_open') {
      enteredResolve()
      await new Promise(resolve => { release = resolve })
      return {path: 'a.pdf', bookmark: {id: 'x', path: 'a.pdf', page: 4, title: 'saved'}}
    }
    return {ok: true}
  }
  const {m} = setup({call})
  await m.open('a.pdf'); await m.locate(2)
  const pending = m.run({action: 'bookmark_open', id: 'x'}, m.snapshot(), () => {}, () => true, 'job-b')
  await entered
  const userMove = m.locate(3)
  release()
  await assert.rejects(pending, /目标已切换/)
  await userMove
  assert.equal(m.snapshot().page, 3)
})

test('sync sends only whitelisted view fields, keeps local state on failure and retry recovers', async () => {
  let fail = true
  const sent = []
  const call = async (action, data) => {
    if (action === 'view') { sent.push(data); if (fail) throw Error('offline') }
    return {ok: true}
  }
  const {m} = setup({call})
  await assert.rejects(m.open('a.pdf'), /宿主视图同步失败/)
  assert.equal(m.snapshot().syncStatus, 'error')
  assert.equal(m.snapshot().syncError, '宿主视图同步失败（offline）')
  assert.equal(m.snapshot().status, '宿主视图同步失败（offline）')
  assert.equal(m.snapshot().visible, true)
  assert.equal(m.snapshot().path, 'a.pdf')
  assert.equal(m.snapshot().page, 1)
  const doc = m.doc()
  assert.ok(doc)
  assert.deepEqual(Object.keys(sent[0]).sort(), VIEW_KEYS)
  fail = false
  await m.retrySync()
  assert.equal(m.snapshot().syncStatus, 'saved')
  assert.equal(m.snapshot().syncError, '')
  assert.equal(m.snapshot().status, '')
  assert.equal(m.snapshot().page, 1)
  assert.equal(m.snapshot().visible, true)
  assert.equal(m.doc(), doc)
  assert.deepEqual(Object.keys(sent.at(-1)).sort(), VIEW_KEYS)
})

test('view syncs are serialized and obsolete queued views are skipped', async () => {
  let hold = true, release, reachedResolve
  const reached = new Promise(resolve => { reachedResolve = resolve })
  const sent = []
  const call = async (action, data) => {
    if (action === 'view') {
      sent.push(data)
      if (hold) { hold = false; reachedResolve(); await new Promise(resolve => { release = resolve }) }
    }
    return {ok: true}
  }
  const {m} = setup({call})
  const opening = m.open('a.pdf')
  await reached
  const second = m.locate(2)
  const third = m.locate(3)
  assert.deepEqual(sent.map(v => v.page), [1])
  release()
  const results = await Promise.allSettled([opening, second, third])
  assert.equal(results[0].status, 'fulfilled')
  assert.equal(results[1].status, 'rejected')
  assert.match(results[1].reason.message, /取消或目标已切换/)
  assert.equal(results[2].status, 'fulfilled')
  assert.deepEqual(sent.map(v => v.page), [1, 3])
  assert.equal(m.snapshot().page, 3)
  assert.equal(m.snapshot().syncStatus, 'saved')
  assert.equal(sent.at(-1).viewRevision, m.snapshot().viewRevision)
})

test('a superseded in-flight sync failure does not become the current error', async () => {
  let rejectFirst, startedResolve
  const started = new Promise(resolve => { startedResolve = resolve })
  let first = true
  const sent = []
  const call = async (action, data) => {
    if (action === 'view') {
      sent.push(data)
      if (first) { first = false; startedResolve(); await new Promise((resolve, reject) => { rejectFirst = reject }) }
    }
    return {ok: true}
  }
  const {m} = setup({call})
  const opening = m.open('a.pdf')
  await started
  const moved = m.locate(2)
  rejectFirst(Error('offline'))
  await opening
  await moved
  assert.equal(m.snapshot().page, 2)
  assert.equal(m.snapshot().syncStatus, 'saved')
  assert.equal(m.snapshot().status, '')
  assert.equal(m.snapshot().syncError, '')
  assert.deepEqual(sent.map(v => v.page), [1, 2])
})

test('open loads page labels; outline resolves nested destinations and ignores missing targets', async () => {
  const doc = makeDoc(5, {labels: ['i', 'ii', '1', '2', '3']})
  const {m} = setup({load: async () => ({doc, version: 'v', path: 'a.pdf'})})
  await m.open('a.pdf')
  assert.deepEqual(m.snapshot().pageLabels, ['i', 'ii', '1', '2', '3'])
  const items = await m.outline()
  assert.deepEqual(items.map(x => [x.title, x.page, x.items[0].page]), [['Part', 1, 3]])
  assert.deepEqual(m.snapshot().outline, items)
  doc.getOutline = async () => [{title: 'group', dest: null, items: [{title: 'bad', dest: [99]}]}]
  const x = await m.outline()
  assert.equal(x[0].page, undefined)
  assert.equal(x[0].items[0].page, undefined)
})

test('open tolerates missing or failing page labels and a PDF without an outline', async () => {
  const doc = makeDoc(3)
  doc.getPageLabels = async () => { throw Error('labels unavailable') }
  delete doc.getOutline
  const {m} = setup({load: async () => ({doc, version: 'v', path: 'a.pdf'})})
  await m.open('a.pdf')
  assert.deepEqual(m.snapshot().pageLabels, [])
  assert.equal(m.snapshot().page, 1)
  assert.equal(m.snapshot().visible, true)
  assert.deepEqual(await m.outline(), [])
  assert.deepEqual(m.snapshot().outline, [])
})

test('R-D counts trimmed characters across items and preserves supplementary characters',async()=>{
 for(const [items,expected,truncated] of [
  [['x'.repeat(20001)],'x'.repeat(20000),true],
  [['x'.repeat(9999),'y'.repeat(10000)],'x'.repeat(9999)+' '+'y'.repeat(10000),false],
  [['  '+'x'.repeat(19999)+'𠀀z'],'x'.repeat(19999)+'𠀀',true],
 ]){
  const doc=makeDoc(1,{texts:[items.map(str=>({str}))]})
  assert.deepEqual(await readPageText(doc,1),{text:expected,truncated})
 }
})

test('R-B closed document bookmark reveals the rendered page once',async()=>{
 const {m}=setup({call:async a=>a==='bookmark'?{path:'a.pdf',bookmark:{page:3,title:'p3'}}:{ok:true},
  render:async({page})=>({page})})
 await m.open('a.pdf')
 await m.close()
 const shown=[]
 await m.run({action:'bookmark_open',path:'a.pdf',title:'p3'},{path:'a.pdf'},()=>shown.push(m.frame().page))
 assert.deepEqual([m.snapshot().visible,m.snapshot().page,shown],[true,3,[3]])
})

test('R-C dialog bookmark uses document bounds even when turn omits total',async()=>{
 let writes=0
 const {m}=setup({docs:{'a.pdf':makeDoc(100)},call:async(a,d)=>{
  if(a==='bookmark'&&d.args.action==='bookmark_add')writes++
  return {ok:true}
 }})
 await m.open('a.pdf',undefined,10)
 for(const turn of [{path:'a.pdf',page:10},m.snapshot()]){
  await assert.rejects(m.run({action:'bookmark_add',page:101},turn),/页/)
  assert.equal(writes,0)
 }
 await assert.rejects(m.run({action:'navigate',page:101},m.snapshot()),/不存在/)
 assert.equal(m.snapshot().page,10)
})

test('sync failure on a document switch retains the old frame and position',async()=>{
 const {m}=setup({call:async(a,d)=>{if(d.path==='b.pdf')throw Error('offline')},render:async({page})=>({page})})
 await m.open('a.pdf',undefined,3)
 const doc=m.doc(),frame=m.frame()
  await assert.rejects(m.open('b.pdf'),/同步失败/)
  assert.deepEqual([m.snapshot().path,m.snapshot().page,doc.destroyCount],['a.pdf',3,0])
  assert.equal(m.frame(),frame)
  assert.deepEqual(m.frame(),{page:3})
})

test('late AI render cannot replace a manual page or commit after cancellation',async()=>{
 for(const manual of [true,false]){
  const gate=Promise.withResolvers(),start=Promise.withResolvers()
  const {m}=setup({render:async({page})=>{if(page===2){start.resolve();await gate.promise}}})
  await m.open('a.pdf')
  let live=true
  const pending=m.run({action:manual?'open':'navigate',path:manual?'b.pdf':'a.pdf',page:2},m.snapshot(),undefined,()=>live,'job')
  await start.promise
  if(manual)await m.locate(4)
  else live=false
  gate.resolve()
  await assert.rejects(pending)
  assert.deepEqual([m.snapshot().path,m.snapshot().page],['a.pdf',manual?4:1])
 }
})

test('show failure cannot report success or discard a previously displayed document',async()=>{
 const {m}=setup()
 await m.open('a.pdf',undefined,3)
 await assert.rejects(m.open('b.pdf',()=>{throw Error('display failed')}),/display failed/)
 assert.deepEqual([m.snapshot().path,m.snapshot().page],['a.pdf',3])
})

test('sidebar collapse cancels a pending open and preserves the current page on reveal',async()=>{
 const gate=Promise.withResolvers()
 const {m}=setup({load:async path=>{if(path==='b.pdf')await gate.promise;return {path,doc:makeDoc()}}})
 await m.open('a.pdf',undefined,3)
 let shown=0
 const opening=m.run({action:'open',path:'b.pdf'},m.snapshot(),()=>shown++,()=>true,'job')
 await m.panelVisibility(false)
 gate.resolve()
 await assert.rejects(opening)
 assert.equal(shown,0)
 assert.equal(m.snapshot().visible,false)
 await m.panelVisibility(true)
 assert.deepEqual([m.snapshot().path,m.snapshot().page,m.snapshot().visible],['a.pdf',3,true])
})

test('outline highlights the latest applicable nested chapter between destinations',async()=>{
 const {m}=setup()
 await m.open('a.pdf')
 const outline=await m.outline()
 await m.locate(4)
 assert.equal(m.activeChapter(),outline[0].items[0])
})

test('tool waits for the visible canvas and propagates paint failure',async()=>{
 const ready=Promise.withResolvers();ready.promise.catch(()=>{})
 const m=createReaderModel({load:async path=>({path,doc:makeDoc()}),call:async()=>({ok:true}),
  present:async()=>ready.promise})
 const opening=m.open('a.pdf')
 const rejected=assert.rejects(opening,/paint failed/);rejected.catch(()=>{})
 await new Promise(resolve=>setImmediate(resolve))
 ready.reject(Error('paint failed'))
 await rejected
})

test('in-flight AI open yields while a manual page is still rendering',async()=>{
 const ai=Promise.withResolvers(),manual=Promise.withResolvers(),started=Promise.withResolvers()
 const {m}=setup({render:async({page})=>{
  if(page===2){started.resolve();await ai.promise}
  if(page===4)await manual.promise
 }})
 await m.open('a.pdf')
 const opening=m.run({action:'open',path:'b.pdf',page:2},m.snapshot(),undefined,()=>true,'job')
 await started.promise
 const paging=m.locate(4)
 ai.resolve()
 const [result]=await Promise.allSettled([opening])
 const interim=m.snapshot()
 manual.resolve()
 const [turn]=await Promise.allSettled([paging])
 assert.deepEqual([result.status,interim.path,interim.page,interim.pagePending,turn.status,m.snapshot().page],
  ['rejected','a.pdf',1,true,'fulfilled',4])
 assert.equal(m.snapshot().canRetryRender,false)
})

test('late bookmark lookup cannot cancel a manual page being prepared',async()=>{
 const lookup=Promise.withResolvers(),manual=Promise.withResolvers()
 const {m}=setup({call:async action=>action==='bookmark'?lookup.promise:{ok:true},
  render:async({page})=>{if(page===4)await manual.promise}})
 await m.open('a.pdf')
 const opening=m.run({action:'bookmark_open',id:'x'},m.snapshot(),undefined,()=>true,'job')
 const paging=m.locate(4)
 lookup.resolve({path:'a.pdf',bookmark:{page:2}})
 const [result]=await Promise.allSettled([opening])
 manual.resolve()
 const [turn]=await Promise.allSettled([paging])
 assert.deepEqual([result.status,turn.status,m.snapshot().page],['rejected','fulfilled',4])
})

// —— TST-02: seeded property checks and boundary regressions for reading turns ——
const DEFAULT_PROPERTY_SEED=20261230

function propertySeed(){
 const raw=process.env.TEST_SEED
 if(raw===undefined)return DEFAULT_PROPERTY_SEED
 if(!/^[0-9]+$/.test(raw)||Number(raw)>0xffffffff)throw Error('TEST_SEED 必须是十进制 uint32（0–4294967295）：'+raw)
 return Number(raw)
}

function seededRandom(seed){
 let state=seed>>>0
 const next=()=>{
  state=(state+0x6d2b79f5)>>>0
  let t=state
  t=Math.imul(t^(t>>>15),t|1)
  t^=t+Math.imul(t^(t>>>7),t|61)
  return ((t^(t>>>14))>>>0)/4294967296
 }
 return {
  next,
  int:(lo,hi)=>lo+Math.floor(next()*(hi-lo+1)),
  pick:list=>list[Math.floor(next()*list.length)]
 }
}

async function captured(promise){
 try{return {value:await promise}}
 catch(error){return {error:error?.message??String(error)}}
}

async function inSample(seed,sample,check){
 try{await check()}
 catch(error){
  if(error&&typeof error.message==='string')error.message='seed='+seed+' sample='+JSON.stringify(sample)+'\n'+error.message
  throw error
 }
}

// Independent boundary expectations, deliberately not reusing navigation.mjs helpers.
function expectedPagesRead(total,turnPage,args){
 if(args.page!==undefined&&args.relative!==undefined)return {error:'page 和 relative 不能同时指定。'}
 let target
 if(args.page!==undefined){
  if(!Number.isInteger(args.page))return {error:'请指定有效的文件页序。'}
  target=args.page
 }else if(args.relative!==undefined){
  if(!Number.isInteger(args.relative))return {error:'relative 必须是整数。'}
  target=turnPage+args.relative
 }else target=turnPage
 if(target<1)return {error:args.relative!==undefined?'前面没有更多页了。':'这一页不存在。'}
 if(target>total)return {error:args.relative!==undefined?'后面没有更多页了。':'这一页不存在。'}
 return {page:target,text:'Page '+target+' text'}
}

function expectedNavigateTarget(total,turnPage,args){
 if(args.page===undefined&&args.relative===undefined)return {error:'请指定要前往的文件页序。'}
 if(args.page!==undefined&&args.relative!==undefined)return {error:'page 和 relative 不能同时指定。'}
 if(args.page!==undefined){
  if(!Number.isInteger(args.page))return {error:'请指定有效的文件页序。'}
  if(args.page<1||args.page>total)return {error:'这一页不存在。'}
  return {page:args.page}
 }
 if(!Number.isInteger(args.relative))return {error:'relative 必须是整数。'}
 return {page:Math.max(1,Math.min(turnPage+args.relative,total))}
}

test('pages rejects out-of-range targets at both ends without moving the view',async()=>{
 const doc=makeDoc(100)
 let extractions=0
 const original=doc.getPage.bind(doc)
 doc.getPage=async n=>{extractions++;return original(n)}
 const {m,calls}=setup({docs:{'a.pdf':doc},render:async({doc,page})=>({doc,page})})
 await m.open('a.pdf',undefined,10)
 const turn={...m.snapshot()},frame=m.frame(),revision=turn.viewRevision,syncs=views(calls).length
 const read=args=>captured(m.run({action:'pages',...args},turn))
 assert.deepEqual(await read({}),{value:{path:'a.pdf',page:10,text:'Page 10 text'}})
 assert.deepEqual(await read({page:1}),{value:{path:'a.pdf',page:1,text:'Page 1 text'}})
 assert.deepEqual(await read({page:100}),{value:{path:'a.pdf',page:100,text:'Page 100 text'}})
 assert.deepEqual(await read({relative:-9}),{value:{path:'a.pdf',page:1,text:'Page 1 text'}})
 assert.deepEqual(await read({relative:90}),{value:{path:'a.pdf',page:100,text:'Page 100 text'}})
 assert.equal(extractions,5)
 for(const [args,message] of [
  [{relative:-10},'前面没有更多页了。'],[{relative:91},'后面没有更多页了。'],
  [{page:0},'这一页不存在。'],[{page:101},'这一页不存在。'],
  [{page:1.5},'请指定有效的文件页序。'],[{relative:0.5},'relative 必须是整数。'],
  [{page:1,relative:1},'page 和 relative 不能同时指定。']
 ]){
  assert.deepEqual(await read(args),{error:message},JSON.stringify(args))
 }
 assert.equal(extractions,5)
 assert.equal(m.snapshot().page,10)
 assert.equal(m.snapshot().visible,true)
 assert.equal(m.frame(),frame)
 assert.equal(m.frame().page,10)
 assert.equal(m.snapshot().viewRevision,revision)
 assert.equal(views(calls).length,syncs)
})

test('pages reads the speaking page after the view moves and leaves that view untouched',async()=>{
 const {m,calls}=setup({docs:{'a.pdf':makeDoc(100)},render:async({doc,page})=>({doc,page})})
 await m.open('a.pdf',undefined,10)
 const at10={...m.snapshot()}
 await m.locate(20)
 const at20={...m.snapshot()}
 await m.locate(30)
 const state30={...m.snapshot()},frame30=m.frame(),syncs30=views(calls).length
 const read=(turn,args={})=>captured(m.run({action:'pages',...args},turn))
 assert.deepEqual(await read(at10),{value:{path:'a.pdf',page:10,text:'Page 10 text'}})
 assert.deepEqual(await read(at10,{relative:1}),{value:{path:'a.pdf',page:11,text:'Page 11 text'}})
 assert.deepEqual(await read(at10,{relative:-1}),{value:{path:'a.pdf',page:9,text:'Page 9 text'}})
 assert.deepEqual(await read(at20),{value:{path:'a.pdf',page:20,text:'Page 20 text'}})
 assert.deepEqual(await read(at20,{relative:1}),{value:{path:'a.pdf',page:21,text:'Page 21 text'}})
 assert.deepEqual(await read(at10,{page:5}),{value:{path:'a.pdf',page:5,text:'Page 5 text'}})
 assert.equal(m.snapshot().page,30)
 assert.equal(m.frame(),frame30)
 assert.equal(m.frame().page,30)
 assert.equal(m.snapshot().viewRevision,state30.viewRevision)
 assert.equal(views(calls).length,syncs30)
 assert.deepEqual(await captured(m.run({action:'navigate',relative:1},{...m.snapshot()},undefined,()=>true,'job-speak')),{value:{path:'a.pdf',page:31}})
 const state31={...m.snapshot()},frame31=m.frame(),syncs31=views(calls).length
 assert.equal(state31.page,31)
 assert.equal(frame31.page,31)
 assert.deepEqual(await read(at10),{value:{path:'a.pdf',page:10,text:'Page 10 text'}})
 assert.deepEqual(await read(at10,{relative:2}),{value:{path:'a.pdf',page:12,text:'Page 12 text'}})
 assert.deepEqual(await read(at20),{value:{path:'a.pdf',page:20,text:'Page 20 text'}})
 assert.equal(m.snapshot().page,31)
 assert.equal(m.frame(),frame31)
 assert.equal(m.snapshot().viewRevision,state31.viewRevision)
 assert.equal(views(calls).length,syncs31)
})

test('navigate clamps relative targets to both ends while explicit out-of-range pages leave the view untouched',async()=>{
 const {m,calls}=setup({docs:{'a.pdf':makeDoc(100)},render:async({doc,page})=>({doc,page})})
 await m.open('a.pdf',undefined,10)
 const go=(args,job)=>captured(m.run({action:'navigate',...args},{...m.snapshot()},undefined,()=>true,job))
 let state={...m.snapshot()},frame=m.frame(),syncs=views(calls).length
 for(const [args,message] of [
  [{},'请指定要前往的文件页序。'],
  [{page:0},'这一页不存在。'],[{page:101},'这一页不存在。'],
  [{page:2.5},'请指定有效的文件页序。'],
  [{page:1,relative:1},'page 和 relative 不能同时指定。']
 ]){
  assert.deepEqual(await go(args,'job-reject-'+JSON.stringify(args)),{error:message},JSON.stringify(args))
  assert.equal(m.snapshot().page,10)
  assert.equal(m.frame(),frame)
  assert.equal(m.snapshot().viewRevision,state.viewRevision)
  assert.equal(views(calls).length,syncs)
 }
 assert.deepEqual(await go({relative:91},'job-end'),{value:{path:'a.pdf',page:100}})
 assert.equal(m.snapshot().page,100)
 assert.equal(m.frame().page,100)
 assert.ok(m.snapshot().viewRevision>state.viewRevision)
 assert.equal(views(calls).length,syncs+1)
 assert.equal(views(calls).at(-1).page,100)
 state={...m.snapshot()};frame=m.frame();syncs=views(calls).length
 assert.deepEqual(await go({relative:1},'job-end-again'),{value:{path:'a.pdf',page:100}})
 assert.equal(m.snapshot().page,100)
 assert.equal(m.frame().page,100)
 assert.ok(m.snapshot().viewRevision>state.viewRevision)
 assert.equal(views(calls).length,syncs+1)
 assert.equal(views(calls).at(-1).page,100)
 state={...m.snapshot()};frame=m.frame();syncs=views(calls).length
 assert.deepEqual(await go({relative:-5},'job-middle'),{value:{path:'a.pdf',page:95}})
 assert.equal(m.snapshot().page,95)
 assert.equal(m.frame().page,95)
 assert.equal(views(calls).length,syncs+1)
 state={...m.snapshot()};frame=m.frame();syncs=views(calls).length
 assert.deepEqual(await go({relative:-200},'job-start'),{value:{path:'a.pdf',page:1}})
 assert.equal(m.snapshot().page,1)
 assert.equal(m.frame().page,1)
 assert.equal(views(calls).length,syncs+1)
 state={...m.snapshot()};frame=m.frame();syncs=views(calls).length
 assert.deepEqual(await go({relative:-1},'job-start-again'),{value:{path:'a.pdf',page:1}})
 assert.equal(m.snapshot().page,1)
 assert.equal(m.frame().page,1)
 assert.ok(m.snapshot().viewRevision>state.viewRevision)
 assert.equal(views(calls).length,syncs+1)
 assert.equal(views(calls).at(-1).page,1)
})

test('Property 随机页序取文与导航遵守边界且取文不移动视图',async()=>{
 const seed=propertySeed()
 const random=seededRandom(seed)
 for(let sample=0;sample<6;sample++){
  const total=random.int(1,120)
  const start=random.next()<0.3?random.pick([1,total]):random.int(1,total)
  const doc=makeDoc(total)
  let extractions=0
  const original=doc.getPage.bind(doc)
  doc.getPage=async n=>{extractions++;return original(n)}
  const {m,calls}=setup({docs:{'a.pdf':doc},render:async({doc,page})=>({doc,page})})
  await m.open('a.pdf',undefined,start)
  const turns=[]
  for(let step=0;step<32;step++){
   turns.push({...m.snapshot()})
   const baseSample={sample,step,total,start}
   if(random.next()<0.55){
    let index=random.int(0,turns.length-1)
    if(turns.length>2&&random.next()<0.6)index=random.int(0,turns.length-2)
    const turn=turns[index],args={}
    switch(random.int(0,6)){
     case 0:args.page=random.int(1,total);break
     case 1:args.page=random.pick([0,total+1,total+5]);break
     case 2:args.page=random.int(-3,total+3);break
     case 3:args.relative=random.int(-5,5);break
     case 4:args.relative=random.pick([-1,1])*random.int(Math.max(1,total),total+4);break
     case 5:args.page=random.int(1,total);args.relative=random.pick([-1,1]);break
     case 6:break
    }
    const expected=expectedPagesRead(total,turn.page,args)
    const before={snapshot:{...m.snapshot()},frame:m.frame(),syncs:views(calls).length,extractions}
    const outcome=await captured(m.run({action:'pages',...args},turn,undefined,()=>true,'job-'+sample+'-'+step))
    await inSample(seed,{...baseSample,turnPage:turn.page,args},async()=>{
     if('error' in expected){
      assert.deepEqual(outcome,{error:expected.error})
      assert.equal(extractions,before.extractions)
     }else{
      assert.deepEqual(outcome,{value:{path:'a.pdf',page:expected.page,text:expected.text}})
      assert.equal(extractions,before.extractions+1)
     }
     assert.equal(m.snapshot().path,before.snapshot.path)
     assert.equal(m.snapshot().page,before.snapshot.page)
     assert.equal(m.snapshot().visible,before.snapshot.visible)
     assert.equal(m.snapshot().viewRevision,before.snapshot.viewRevision)
     assert.equal(m.frame(),before.frame)
     assert.equal(views(calls).length,before.syncs)
    })
   }else{
    const turn={...m.snapshot()},args={}
    switch(random.int(0,5)){
     case 0:args.page=random.int(1,total);break
     case 1:args.page=random.int(-2,total+2);break
     case 2:args.relative=random.int(-Math.min(total,6),Math.min(total,6));break
     case 3:args.relative=random.pick([-1,1])*random.int(Math.max(1,total-1),total+4);break
     case 4:args.page=random.int(1,total);args.relative=random.pick([-1,1]);break
     case 5:break
    }
    const expected=expectedNavigateTarget(total,turn.page,args)
    const before={snapshot:{...m.snapshot()},frame:m.frame(),syncs:views(calls).length}
    const outcome=await captured(m.run({action:'navigate',...args},turn,undefined,()=>true,'job-'+sample+'-'+step))
    await inSample(seed,{...baseSample,turnPage:turn.page,args},async()=>{
     if('error' in expected){
      assert.deepEqual(outcome,{error:expected.error})
      assert.equal(m.snapshot().path,before.snapshot.path)
      assert.equal(m.snapshot().page,before.snapshot.page)
      assert.equal(m.snapshot().viewRevision,before.snapshot.viewRevision)
      assert.equal(m.frame(),before.frame)
      assert.equal(views(calls).length,before.syncs)
     }else{
      assert.deepEqual(outcome,{value:{path:'a.pdf',page:expected.page}})
      assert.equal(m.snapshot().path,'a.pdf')
      assert.equal(m.snapshot().page,expected.page)
      assert.equal(m.frame().page,expected.page)
      assert.equal(m.frame().doc,doc)
      assert.ok(m.snapshot().viewRevision>before.snapshot.viewRevision)
      assert.equal(views(calls).length,before.syncs+1)
      assert.equal(views(calls).at(-1).page,expected.page)
     }
    })
   }
  }
 }
})

test('Property 随机迟到取文与导航在接手后失效且不污染当前视图',async()=>{
 const seed=propertySeed()
 const random=seededRandom(seed)
 for(let trial=0;trial<24;trial++){
  const kind=random.pick(['pages-manual','pages-switch','pages-close','navigate-manual','navigate-switch','navigate-close'])
  const totalA=random.int(8,100),startA=random.int(1,totalA),totalB=random.int(2,40)
  const sample={trial,kind,totalA,startA,totalB}
  if(kind.startsWith('pages')){
   let readPage=random.int(1,totalA)
   while(readPage===startA)readPage=random.int(1,totalA)
   let takeoverPage=random.int(1,totalA)
   while(takeoverPage===startA)takeoverPage=random.int(1,totalA)
   const bPage=random.int(1,totalB)
   const docA=makeDoc(totalA),docB=makeDoc(totalB)
   let release,startedResolve
   const started=new Promise(resolve=>{startedResolve=resolve})
   const original=docA.getPage.bind(docA)
   let hold=false
   docA.getPage=async n=>{
    if(hold){hold=false;startedResolve();await new Promise(resolve=>{release=resolve})}
    return original(n)
   }
   const {m,calls}=setup({docs:{'a.pdf':docA,'b.pdf':docB},render:async({doc,page})=>({doc,page})})
   await m.open('a.pdf',undefined,startA)
   hold=true
   const turn={...m.snapshot()}
   const pending=m.run({action:'pages',page:readPage},turn)
   await started
   if(kind==='pages-manual')await m.locate(takeoverPage)
   else if(kind==='pages-switch')await m.open('b.pdf',undefined,bPage)
   else await m.close()
   const after={...m.snapshot()},frame=m.frame(),syncs=views(calls).length
   release()
   const outcome=await captured(pending)
   await inSample(seed,{...sample,readPage,takeoverPage,bPage},async()=>{
    if(kind==='pages-manual'){
     assert.deepEqual(outcome,{value:{path:'a.pdf',page:readPage,text:'Page '+readPage+' text'}})
     assert.deepEqual([after.path,after.page],['a.pdf',takeoverPage])
    }else{
     assert.deepEqual(outcome,{error:'阅读任务已取消或目标已切换，请重试。'})
     if(kind==='pages-switch')assert.deepEqual([after.path,after.page],['b.pdf',bPage])
    }
    assert.equal(m.snapshot().path,after.path)
    assert.equal(m.snapshot().page,after.page)
    assert.equal(m.snapshot().visible,after.visible)
    assert.equal(m.snapshot().viewRevision,after.viewRevision)
    assert.equal(m.frame(),frame)
    assert.equal(views(calls).length,syncs)
    if(kind==='pages-close'){
     await m.reveal()
     assert.deepEqual([m.snapshot().path,m.snapshot().page,m.snapshot().visible],['a.pdf',startA,true])
    }
   })
  }else{
   const delta=(random.next()<0.5?-1:1)*random.int(1,Math.max(1,totalA-1))
   const target=Math.max(1,Math.min(startA+delta,totalA))
   let takeoverPage=random.int(1,totalA)
   while(takeoverPage===target||takeoverPage===startA)takeoverPage=random.int(1,totalA)
   const bPage=random.int(1,totalB)
   const docA=makeDoc(totalA),docB=makeDoc(totalB)
   let release,startedResolve
   const started=new Promise(resolve=>{startedResolve=resolve})
   let hold=false
   const render=async({doc,page})=>{
    if(hold&&doc===docA&&page===target){hold=false;startedResolve();await new Promise(resolve=>{release=resolve})}
    return {doc,page}
   }
   const {m,calls}=setup({docs:{'a.pdf':docA,'b.pdf':docB},render})
   await m.open('a.pdf',undefined,startA)
   hold=true
   const turn={...m.snapshot()}
   const pending=m.run({action:'navigate',relative:delta},turn,undefined,()=>true,'job-late')
   await started
   if(kind==='navigate-manual')await m.locate(takeoverPage)
   else if(kind==='navigate-switch')await m.open('b.pdf',undefined,bPage)
   else await m.close()
   const after={...m.snapshot()},frame=m.frame(),syncs=views(calls).length
   release()
   const outcome=await captured(pending)
   await inSample(seed,{...sample,delta,target,takeoverPage,bPage},async()=>{
    assert.deepEqual(outcome,{error:'阅读任务已取消或目标已切换，请重试。'})
    assert.equal(m.snapshot().path,after.path)
    assert.equal(m.snapshot().page,after.page)
    assert.equal(m.snapshot().visible,after.visible)
    assert.equal(m.snapshot().viewRevision,after.viewRevision)
    assert.equal(m.frame(),frame)
    assert.equal(views(calls).length,syncs)
    if(kind==='navigate-manual')assert.deepEqual([m.snapshot().path,m.snapshot().page],['a.pdf',takeoverPage])
    if(kind==='navigate-switch')assert.deepEqual([m.snapshot().path,m.snapshot().page],['b.pdf',bPage])
    if(kind==='navigate-close')assert.equal(m.snapshot().visible,false)
   })
  }
 }
})
