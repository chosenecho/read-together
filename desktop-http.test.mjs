// HTTP contract of the real host entry, with only the DSH tool schema constructor substituted.
import {localScope} from './tests/workspace.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {createHost, fakeResponse, httpPost, postAction} from './tests/host-fixture.mjs'
import {readPDF} from './core.mjs'
import {bookmarkAction} from './bookmarks.mjs'
import {reader} from './tests/product/reader.mjs'
import {pollReader} from './delivery.mjs'

test('auth-required routes register the exact reader API and the shipped PDF.js worker', async () => {
  const host = createHost()
  assert.deepEqual(host.routeList.map(r => r.path).sort(), ['/ka-reading', '/ka-reading-cmap', '/ka-reading-worker'])
  for (const route of host.routeList) {
    assert.equal(route.kind, 'exact')
    assert.equal(route.auth, 'required')
    assert.equal(typeof route.handler, 'function')
  }
  const res = fakeResponse()
  await host.worker({method: 'GET', headers: {}}, res)
  assert.equal(res.status, 200)
  assert.equal(res.headers['content-type'], 'text/javascript')
  assert.equal(res.headers['cache-control'], 'private, max-age=3600')
  const shipped = await readFile(new URL('./pdf.worker.mjs', import.meta.url))
  assert.ok(res.raw.equals(shipped))
})

test('desktop forwarded POST works and cross-site or non-custom-header writes are rejected', async t => {
  const host = createHost({workspaceFiles: {scopeOf: async sid => localScope(sid)}})
  const server = createServer((req, res) => host.handler(req, res))
  t.after(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)) })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const port = server.address().port
  const origin = 'http://127.0.0.1:' + port
  const request = (headers = {}, method = 'POST') => {
    const merged = {'Content-Type': 'application/json', 'x-ka-reading': '1', ...headers}
    for (const name of Object.keys(merged)) if (merged[name] === undefined) delete merged[name]
    return fetch(origin + '/ka-reading', {
      method, headers: merged,
      ...(method === 'POST' ? {body: JSON.stringify({sessionId: 'synthetic', action: 'poll'})} : {}),
    })
  }
  let response = await request()
  assert.equal(response.status, 200, 'desktop forwarded POST without Origin/Fetch-Site')
  assert.deepEqual(await response.json(), {})
  for (const headers of [
    {origin},
    {origin, 'sec-fetch-site': 'same-origin'},
    {'sec-fetch-site': 'same-origin'},
    {origin: 'https://127.0.0.1:' + port},
  ]) {
    response = await request(headers)
    assert.equal(response.status, 200, JSON.stringify(headers))
    await response.arrayBuffer()
  }
  for (const headers of [
    {origin: 'https://foreign.invalid'},
    {origin: 'null'},
    {origin: origin + '.evil.invalid'},
    {origin: 'http://127.0.0.1:' + (port + 1)},
    {'sec-fetch-site': 'cross-site'},
    {'sec-fetch-site': 'same-site'},
    {'sec-fetch-site': 'none'},
    {'x-ka-reading': ''},
    {'x-ka-reading': '0'},
    {'x-ka-reading': 'true'},
    {'x-ka-reading': undefined},
  ]) {
    response = await request(headers)
    assert.equal(response.status, 403, JSON.stringify(headers))
    await response.arrayBuffer()
  }
  for (const method of ['GET', 'PUT', 'DELETE', 'OPTIONS']) {
    response = await request({}, method)
    assert.equal(response.status, 403, method)
    await response.arrayBuffer()
  }
})

test('request bodies survive multibyte UTF-8 split across chunks', async () => {
  const host = createHost({workspaceFiles: {scopeOf: async sid => localScope(sid)}})
  const path = '书/渡口与桥.pdf'
  const payload = {sessionId: 'synthetic', action: 'view', path, page: 2, total: 5, version: 'v1', visible: true, viewRevision: 1}
  const bytes = Buffer.from(JSON.stringify(payload), 'utf8')
  const split = bytes.findIndex(byte => byte >= 0x80)
  assert.ok(split > 0)
  // The three chunks cut through the three bytes of the first CJK character.
  const res = await httpPost(host.handler, null, {chunks: [bytes.subarray(0, split + 1), bytes.subarray(split + 1, split + 2), bytes.subarray(split + 2)]})
  assert.equal(res.status, 200)
  assert.deepEqual(res.json, {ok: true})
  const session={id:'synthetic'},message={id:'m',source:{kind:'user'}}
  host.emit('agent/inbox/inserted',{agent:{session},message})
  host.emit('agent/inbox/claimed',{agent:{session},message,turn:1})
  assert.deepEqual(JSON.parse(host.contextText(session).split('\n')[1]), [{path,page:2}])
})

test('request bodies are limited to 14,000,000 UTF-8 bytes across chunks', async () => {
  const limit = 14_000_000
  const host = createHost({workspaceFiles: {scopeOf: async sid => localScope(sid)}})
  const body = pad => {
    const text = JSON.stringify({sessionId: 'synthetic', action: 'view', path: 'a.pdf', page: 1, total: 1, version: 'v1', visible: true, viewRevision: 1, pad})
    return {text, bytes: Buffer.byteLength(text)}
  }
  const prefix = body('').bytes
  const exact = body('x'.repeat(limit - prefix))
  assert.equal(exact.bytes, limit)
  const over = body('x'.repeat(limit - prefix + 1))
  assert.equal(over.bytes, limit + 1)

  let res = await httpPost(host.handler, null, {chunks: [Buffer.from(exact.text, 'utf8')]})
  assert.equal(res.status, 200)
  assert.deepEqual(res.json, {ok: true})
  res = await httpPost(host.handler, null, {chunks: [Buffer.from(over.text, 'utf8')]})
  assert.equal(res.status, 413)
  assert.equal(res.body, '')
  res = await httpPost(host.handler, null, {chunks: [Buffer.from(exact.text.slice(0, 7_000_000)), Buffer.from(exact.text.slice(7_000_000) + 'x')]})
  assert.equal(res.status, 413)

  const multibyte = body('中'.repeat(Math.ceil((limit - prefix + 1) / 3)))
  assert.ok(multibyte.text.length < limit, 'UTF-16 length stays under the limit')
  assert.ok(multibyte.bytes > limit, 'UTF-8 size exceeds the limit')
  res = await httpPost(host.handler, null, {chunks: [Buffer.from(multibyte.text, 'utf8')]})
  assert.equal(res.status, 413)
})

test('malformed requests, unknown actions and stale job ids return JSON errors', async () => {
  const noScope = createHost()
  let res = await httpPost(noScope.handler, null, {chunks: [Buffer.from('{', 'utf8')]})
  assert.equal(res.status, 200)
  assert.equal(res.headers['content-type'], 'application/json')
  assert.equal(typeof res.json.error, 'string')
  res = await postAction(noScope.handler, 'synthetic', 'poll')
  assert.deepEqual(res.json, {error: '工作区不可用'})

  const host = createHost({workspaceFiles: {scopeOf: async sid => localScope(sid)}})
  for (const action of ['progress', 'annotations', 'import_marks', 'mark', 'export', 'export_status', 'unknown']) {
    assert.deepEqual((await postAction(host.handler, 'synthetic', action)).json, {error: '未知操作'}, action)
  }
  assert.deepEqual((await postAction(host.handler, 'synthetic', 'poll')).json, {})
  assert.deepEqual((await postAction(host.handler, 'synthetic', 'claim', {id: 'job', token: 'token'})).json, {claimed: false})
  assert.deepEqual((await postAction(host.handler, 'synthetic', 'ack', {id: 'job', token: 'token', result: {}})).json, {ok: true})
  assert.deepEqual((await postAction(host.handler, 'synthetic', 'active', {jobId: 'job'})).json, {active: false})
  assert.deepEqual((await postAction(host.handler, 'synthetic', 'bookmark', {jobId: 'stale', args: {action: 'bookmark_list'}, view: {path: 'book.pdf'}})).json, {error: '操作已过期'})
})

const desktopRoot = process.platform === 'win32' ? 'C:\\work' : '/work'

test('view snapshots feed context and load follows the minimal closed loop', async () => {
  const root = {displayPath: 'C:\\work'}, pdf = Buffer.from('%PDF-1.7\nbody')
  const resolved = {'book.pdf': {displayPath: 'C:\\work\\book.pdf'}, [desktopRoot]: root}
  const pdfFs = {
    resolve: async (p, o) => resolved[p] ?? (o?.cwd ? {displayPath: o.cwd + '\\' + p} : {displayPath: String(p)}),
    contains: (_, file) => String(file.displayPath ?? file).startsWith('C:\\work\\'),
    stat: async file => String(file.displayPath ?? file) === 'C:\\work\\book.pdf' ? {type: 'file', version: 'v1', size: pdf.length} : undefined,
    readBytes: async () => pdf,
  }
  const host = createHost({
    workspaceFiles: {scopeOf: async sid => sid === 'synthetic' ? localScope(sid,desktopRoot) : null},
    fs: pdfFs, sessions: {get() {}},
  })
  const send = data => httpPost(host.handler, {sessionId: 'synthetic', ...data})
  const session = {id: 'synthetic'}
  let res = await send({action: 'view', path: 'book.pdf', page: 2, total: 5, version: 'v1', visible: true, viewRevision: 4, selection: {page: 2, kind: 'text'}, activeMark: 'mark-1', junk: 'ignored'})
  assert.deepEqual(res.json, {ok: true})
  assert.equal(res.headers['cache-control'], 'no-store')
  assert.equal(host.contextText(session),'')
  const message={id:'m',source:{kind:'user'}}
  host.emit('agent/inbox/inserted', {agent: {session}, message})
  host.emit('agent/inbox/claimed', {agent: {session}, message, turn:1})
  assert.deepEqual(JSON.parse(host.contextText(session).split('\n')[1]), [{path: 'book.pdf', page: 2}])
  await send({action: 'view', path: 'book.pdf', page: 3, total: 5, version: 'v1', visible: false, viewRevision: 5, selection: {page: 3, kind: 'area'}})
  assert.equal(host.contextText(session),'')
  assert.equal(host.contextText({id: 'other'}), '')

  const loaded = await send({action: 'load', path: 'book.pdf'})
  assert.equal(loaded.headers['content-type'], 'application/pdf')
  assert.equal(Number(loaded.headers['content-length']), pdf.length)
  assert.equal(decodeURIComponent(loaded.headers['x-ka-reading-path']), 'book.pdf')
  assert.equal(decodeURIComponent(loaded.headers['x-ka-reading-version']), 'v1')
  assert.deepEqual(loaded.raw, pdf)
  assert.match((await send({action: 'load', path: '..\\secret.pdf'})).json.error, /PDF/)
  assert.deepEqual((await httpPost(host.handler, {sessionId: 'other', action: 'load', path: 'book.pdf'})).json, {error: '工作区不可用'})
})

test('list and bookmark actions use the session workspace', async () => {
  const bookmarksFile = desktopRoot + '\\.dsh-reading-bookmarks.json'
  let bookmarksText = null
  const fs = {
    resolve: async (path, options) => {
      const full = String(path).includes(':') ? String(path) : (options?.cwd ? options.cwd + '\\' + path : String(path))
      return {displayPath: full, targetKey: full}
    },
    contains: (root, target) => {
      const r = String(root.displayPath ?? root.targetKey ?? root).replaceAll('/', '\\').replace(/\\$/, '')
      const f = String(target.displayPath ?? target.targetKey ?? target).replaceAll('/', '\\')
      return f === r || f.startsWith(r + '\\')
    },
    listDir: async target => [{name: 'book.pdf', type: 'file', target: {targetKey: target.targetKey + '\\book.pdf'}, size: 16, mtimeMs: 10}],
    stat: async file => {
      const key = String(file.displayPath ?? file)
      if (key === desktopRoot + '\\book.pdf') return {type: 'file', version: 'v1', size: 16}
      if (key === bookmarksFile && bookmarksText !== null) return {type: 'file', version: 'b1', size: Buffer.byteLength(bookmarksText)}
      return undefined
    },
    readBytes: async file => {
      const key = String(file.displayPath ?? file)
      if (key === bookmarksFile && bookmarksText !== null) return Buffer.from(bookmarksText, 'utf8')
      return Buffer.from('%PDF-1.7\nbody')
    },
    writeText: async (file, text, {createMode,expected:intent}) => {
      assert.equal(createMode,0o644)
      if (intent.kind === 'createIfAbsent' ? bookmarksText !== null : intent.version !== 'b1') throw Error('conflict')
      bookmarksText = text
      return {version: 'b1'}
    },
  }
  const host = createHost({
    workspaceFiles: {scopeOf: async sid => sid === 'synthetic' ? localScope(sid,desktopRoot) : null},
    fs, sessions: {get() {}},
  })
  const listed = (await postAction(host.handler, 'synthetic', 'list', {currentPath: 'book.pdf'})).json
  assert.deepEqual(listed.files.map(file => [file.path, file.current, file.tooLarge]), [['book.pdf', true, false]])
  assert.equal(listed.skipped, 0)
  const added = (await postAction(host.handler, 'synthetic', 'bookmark', {args: {action: 'bookmark_add', title: '渡口'}, view: {path: 'book.pdf', page: 2, total: 5, version: 'v1'}})).json
  assert.equal(added.path, 'book.pdf')
  assert.equal(added.bookmark.page, 2)
  assert.equal(added.bookmark.title, '渡口')
  assert.ok(bookmarksText.includes('渡口'))
  const bookmarks = (await postAction(host.handler, 'synthetic', 'bookmark', {args: {action: 'bookmark_list'}, view: {path: 'book.pdf'}})).json
  assert.deepEqual(bookmarks.bookmarks.map(b => b.title), ['渡口'])
  assert.deepEqual((await postAction(host.handler, 'other', 'list', {})).json, {error: '工作区不可用'})
})

test('lost poll, claim and ack responses do not lose or replay a reading operation', async t => {
  const host = createHost({workspaceFiles: {scopeOf: async sid => localScope(sid)}})
  const sessionId = 'synthetic', controller = new AbortController()
  t.after(() => controller.abort())
  await postAction(host.handler,sessionId,'view',{path:'book.pdf',page:2,total:5,version:'v1',visible:true,viewRevision:1})
  const session={id:sessionId},message={id:'m',source:{kind:'user'}}
  host.emit('agent/inbox/inserted',{agent:{session},message})
  host.emit('agent/inbox/claimed',{agent:{session},message,turn:1})
  const pending = host.tool.execute({action: 'bookmark_add'}, {agent: {session: {id: sessionId}}, signal: controller.signal})
  const post = async (action, data = {}) => (await postAction(host.handler, sessionId, action, data)).json
  const job = await post('poll'), id = job.id
  assert.ok(id)
  await post('ack', {id, result: {wrong: true}})
  assert.deepEqual(await post('poll'), job)
  assert.equal((await post('claim', {id, token: ''})).claimed, false)
  let claims = 0, acks = 0, runs = 0
  const call = async (action, data) => {
    if (action === 'ack' && ++acks === 1) throw Error('request lost')
    const response = await post(action, data)
    if (action === 'claim' && ++claims === 1) throw Error('response lost')
    if (action === 'ack' && acks === 2) throw Error('response lost')
    return response
  }
  await pollReader(call, () => true, async current => {
    runs++
    assert.deepEqual(current, job)
    assert.deepEqual(await post('poll'), {})
    assert.equal((await post('claim', {id, token: 'other'})).claimed, false)
    await post('ack', {id, token: 'other', result: {wrong: true}})
    return {saved: true}
  })
  assert.deepEqual([claims, acks, runs], [2, 3, 1])
  controller.abort()
  assert.deepEqual(await pending, {saved: true})
})

test('local CMap route serves packed CJK mappings and rejects other paths',async()=>{
  const serve=createHost().route('/ka-reading-cmap').handler
  for(const file of ['/UniGB-UCS2-H.bcmap','/Adobe-GB1-UCS2.bcmap','/../package.json','/other.bcmap','/x/y.bcmap']){
    const res=fakeResponse()
    await serve({method:'GET',url:'/ka-reading-cmap?file='+encodeURIComponent(file)},res)
    if(file.startsWith('/UniGB')||file.startsWith('/Adobe')){
      assert.equal(res.status,200)
      assert.ok(res.raw.equals(await readFile(new URL(import.meta.resolve('pdfjs-dist/cmaps'+file)))))
    }else assert.equal(res.status,404)
  }
})

test('list uses the single local root verbatim for the session', async () => {
  const rootDir = '/work/甲 乙 ', calls = []
  const host = createHost({
    workspaceFiles: {scopeOf: async sid => localScope(sid, rootDir)},
    fs: {
      resolve(path, options) { calls.push([path, options?.cwd]); return path },
      listDir() { return [] },
    },
  })
  const result = await postAction(host.handler, 's', 'list', {currentPath: 'book.pdf'})
  assert.deepEqual(result.json, {files: [], skipped: 0})
  assert.deepEqual(calls, [[rootDir, undefined], ['book.pdf', rootDir]])
})

test('invalid session roots fail before any PDF or bookmark file access', async () => {
  const [local] = localScope('s').roots
  const remote = {host: {kind: 'exec-host', id: 'remote'}, rootDir: '/work'}
  const args = {action: 'bookmark_list', path: 'book.pdf'}
  const remoteHost = createHost({workspaceFiles: {scopeOf: async () => ({sessionId:'s',roots:[remote]})}})
  for (const action of ['view','poll','ack']) {
    const result = await postAction(remoteHost.handler, 's', action, {})
    assert.deepEqual(result.json, action==='poll' ? {} : {ok:true})
  }
  for (const scope of [
    undefined, {sessionId: 's', workspaceRoot: '/work'}, localScope('other'),
    {roots: [local]}, {sessionId: 's', roots: {}},
    ...[[], [null], [{}], [remote], [remote, local]].map(roots => ({sessionId: 's', roots})),
    ...['', null, 42, 'relative', '/work\0bad'].map(path => localScope('s', path)),
  ]) {
    let calls = 0
    const ctx = {
      workspaceFiles: {scopeOf: async () => scope},
      fs: {resolve() { calls++; throw Error('unexpected file access') }},
    }
    const host = createHost(ctx)
    for (const action of ['list', 'load', 'bookmark']) {
      const res = await postAction(host.handler, 's', action, {path: args.path, args})
      assert.deepEqual(res.json, {error: '工作区不可用'})
    }
    await assert.rejects(readPDF(ctx, 's', args.path), {message: '请选择当前工作区内的 PDF。'})
    await assert.rejects(bookmarkAction(ctx, 's', args), {message: '请选择当前工作区内的 PDF。'})
    assert.equal(calls, 0)
  }
})

test('document preview slot mounts only for PDFs and forwards the absolute path unchanged', async t => {
  const r = await reader(t)
  const action = props => r.slot('sidebar.right.tab.document.actions', props).render()
  for (const absolutePath of ['/work/甲/book.pdf', '/work/甲/BOOK.PDF', '/work/甲/Book.PdF']) {
    for (const extra of [{}, {hostId:'remote'}]) {
      const entry = action({absolutePath, ...extra})
      assert.ok(entry, absolutePath)
      assert.equal(entry.props.absolutePath, absolutePath)
    }
  }
  for (const absolutePath of ['/work/notes.txt', '/work/book.pdf.bak', '/work/bookpdf', ''])
    assert.equal(action({absolutePath}), null, absolutePath)
})
