import {localScope} from './tests/workspace.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {bookmarkAction} from './bookmarks.mjs'

const ROOT = '/work', BOOKMARK_FILE = ROOT + '/.dsh-reading-bookmarks.json'

function normalize(path) {
  const parts = []
  for (const part of String(path).replaceAll('\\', '/').split('/')) {
    if (!part || part === '.') continue
    if (part === '..') { parts.pop(); continue }
    parts.push(part)
  }
  return '/' + parts.join('/')
}

// Virtual workspace: PDFs live at fixed absolute paths, the bookmark file is an in-memory text file.
function fixture({pdfs = ['/work/book.pdf'], bookmarks, policy, conflictOnWrite = false} = {}) {
  const pdfSet = new Set(pdfs)
  let pdfVersion = 'pdf-v1', serial = 0
  const files = new Map(), writes = [], hooks = {}
  if (bookmarks !== undefined) {
    files.set(BOOKMARK_FILE, {text: typeof bookmarks === 'string' ? bookmarks : JSON.stringify(bookmarks, null, 2) + '\n', version: 'seed'})
  }
  const absolute = (path, cwd) => normalize(path.startsWith('/') ? path : (cwd ?? '') + '/' + path)
  const ctx = {
    workspaceFiles: {scopeOf: async sid => sid === 'missing' ? null : localScope(sid,ROOT)},
    sessions: {get: id => id === 'missing' ? undefined : {id}},
    fs: {
      resolve: async (path, options) => absolute(String(path), options?.cwd),
      contains: (root, target) => typeof target === 'string' && (target === root || target.startsWith(root + '/')),
      stat: async path => {
        path = String(path)
        if (path === BOOKMARK_FILE) {
          const entry = files.get(path)
          return entry && {type: 'file', version: entry.version, size: Buffer.byteLength(entry.text)}
        }
        if (pdfSet.has(path)) return {type: 'file', version: pdfVersion, size: 16, displayPath: path}
        return undefined
      },
      readBytes: async (path, _options, maxBytes) => {
        const entry = files.get(path)
        if (!entry) throw Object.assign(Error('not found'), {code: 'FS_NOT_FOUND'})
        if (maxBytes && Buffer.byteLength(entry.text) > maxBytes) throw Error('too large')
        const bytes = Buffer.from(entry.text, 'utf8')
        await hooks.afterBookmarkRead?.()
        return bytes
      },
      writeText: async (path, text, {createMode, expected:intent}, signal, boundPolicy) => {
        assert.equal(createMode,0o644)
        assert.equal(signal,undefined)
        writes.push({path, text, intent, policy: boundPolicy})
        if (conflictOnWrite) throw Error('conflict')
        const old = files.get(path)
        if (intent.kind === 'createIfAbsent' ? !!old : old?.version !== intent.version) throw Error('conflict')
        const version = String(++serial)
        files.set(path, {text, version})
        return {version}
      },
    },
  }
  if (policy !== undefined) {
    ctx.get = name => name === 'sandboxPolicy' ? {resolve: ({session}) => session ? policy : null} : undefined
  }
  return {
    ctx, files, writes, hooks,
    change() { pdfVersion = 'pdf-v2' },
    touchBookmark(version = 'external') { const entry = files.get(BOOKMARK_FILE); if (entry) entry.version = version },
  }
}

function seedItem(overrides = {}) {
  return {
    id: 'seed-1', path: 'book.pdf', page: 2, title: '旧书签', note: '', fileVersion: 'pdf-v1',
    createdAt: '2025-01-01T00:00:00.000Z', updatedAt: '2025-01-01T00:00:00.000Z', ...overrides,
  }
}

test('bookmarks persist across sessions, stay per PDF and remove by id', async () => {
  const {ctx} = fixture({pdfs: ['/work/book.pdf', '/work/other.pdf']})
  const view = {path: 'book.pdf', page: 2, total: 3}
  const a = await bookmarkAction(ctx, 'one', {action: 'bookmark_add', title: '桥'}, view)
  await bookmarkAction(ctx, 'one', {action: 'bookmark_add', path: 'other.pdf', page: 1, title: '另一份'}, {path:'other.pdf',total:3})
  const listed = await bookmarkAction(ctx, 'two', {action: 'bookmark_list', path: 'book.pdf'})
  assert.equal(listed.path, 'book.pdf')
  assert.deepEqual(listed.bookmarks.map(b => b.title), ['桥'])
  assert.equal((await bookmarkAction(ctx, 'two', {action: 'bookmark_open', path: 'book.pdf', id: a.bookmark.id})).bookmark.page, 2)
  await bookmarkAction(ctx, 'two', {action: 'bookmark_remove', path: 'book.pdf', id: a.bookmark.id})
  assert.deepEqual((await bookmarkAction(ctx, 'one', {action: 'bookmark_list'}, view)).bookmarks, [])
  assert.deepEqual((await bookmarkAction(ctx, 'one', {action: 'bookmark_list', path: 'other.pdf'})).bookmarks.map(b => b.title), ['另一份'])
})

test('bookmark_open follows the current PDF and page after its version changes', async () => {
  const {ctx, change} = fixture()
  const view = {path: 'book.pdf', page: 2, total: 3}
  await bookmarkAction(ctx, 's', {action: 'bookmark_add', title: 'test'}, view)
  change()
  const opened = await bookmarkAction(ctx, 's', {action: 'bookmark_open', title: 'test'}, view)
  assert.equal(opened.path, 'book.pdf')
  assert.equal(opened.bookmark.page, 2)
  assert.equal((await bookmarkAction(ctx, 's', {action: 'bookmark_list'}, view)).bookmarks.length, 1)
})

test('duplicate titles require an explicit id and preserve other bookmarks', async () => {
  const {ctx} = fixture()
  const view = {path: 'book.pdf', page: 2, total: 3}
  const a = await bookmarkAction(ctx, 's', {action: 'bookmark_add', title: 'same'}, view)
  await bookmarkAction(ctx, 's', {action: 'bookmark_add', title: 'same'}, view)
  await assert.rejects(bookmarkAction(ctx, 's', {action: 'bookmark_remove', title: 'same'}, view), /同名/)
  await assert.rejects(bookmarkAction(ctx, 's', {action: 'bookmark_open', title: 'same'}, view), /同名/)
  assert.equal((await bookmarkAction(ctx, 's', {action: 'bookmark_open', id: a.bookmark.id}, view)).bookmark.page, 2)
  const untouched = await bookmarkAction(ctx, 's', {action: 'bookmark_remove'}, view)
  assert.equal(untouched.removed, false)
  assert.equal((await bookmarkAction(ctx, 's', {action: 'bookmark_list'}, view)).bookmarks.length, 2)
  await bookmarkAction(ctx, 's', {action: 'bookmark_remove', id: a.bookmark.id}, view)
  assert.equal((await bookmarkAction(ctx, 's', {action: 'bookmark_list'}, view)).bookmarks.length, 1)
  assert.equal((await bookmarkAction(ctx, 's', {action: 'bookmark_remove', id: 'missing'}, view)).removed, false)
})

test('edit preserves bookmark location, id and PDF version', async () => {
  const {ctx} = fixture()
  const view = {path: 'book.pdf', page: 2, total: 3}
  const {bookmark: a} = await bookmarkAction(ctx, 's', {action: 'bookmark_add', title: 'old', note: 'before'}, view)
  const {bookmark: b} = await bookmarkAction(ctx, 's', {action: 'bookmark_update', id: a.id, title: 'new', note: 'after'}, view)
  assert.equal(b.id, a.id)
  assert.equal(b.page, 2)
  assert.equal(b.fileVersion, a.fileVersion)
  assert.equal(b.title, 'new')
  assert.equal(b.note, 'after')
  assert.equal((await bookmarkAction(ctx, 's', {action: 'bookmark_list'}, view)).bookmarks[0].title, 'new')
  await assert.rejects(bookmarkAction(ctx, 's', {action: 'bookmark_update', id: 'missing', title: 'bad'}, view), /没有找到/)
})

test('adding a bookmark refuses a replaced PDF, even through an explicit path alias', async () => {
  const {ctx, change} = fixture()
  const view = {path: 'book.pdf', page: 2, total: 3, version: 'pdf-v1'}
  change()
  await assert.rejects(bookmarkAction(ctx, 's', {action: 'bookmark_add', title: 'x', path: './book.pdf'}, view), /版本已变化/)
  assert.deepEqual((await bookmarkAction(ctx, 's', {action: 'bookmark_list'}, view)).bookmarks, [])
})

test('bookmark paths are workspace-relative, legacy paths are normalized, and outside paths are refused', async () => {
  const {ctx, files} = fixture({pdfs: ['/work/book.pdf', '/work/sub/other.pdf'], bookmarks: [seedItem({id: 'legacy', path: '/work/book.pdf'})]})
  const listed = await bookmarkAction(ctx, 's', {action: 'bookmark_list', path: 'book.pdf'})
  assert.equal(listed.path, 'book.pdf')
  assert.equal(listed.bookmarks[0].path, 'book.pdf')

  const sub = await bookmarkAction(ctx, 's', {action: 'bookmark_add', path: 'sub/other.pdf', page: 1, title: 'sub'}, {path:'sub/other.pdf',total:3})
  assert.equal(sub.path, 'sub/other.pdf')
  assert.equal(sub.bookmark.path, 'sub/other.pdf')
  const absolute = await bookmarkAction(ctx, 's', {action: 'bookmark_add', path: '/work/book.pdf', page: 1, title: 'abs'}, {path: '/work/book.pdf', version: 'pdf-v1', page: 1, total: 3})
  assert.equal(absolute.path, 'book.pdf')
  assert.deepEqual((await bookmarkAction(ctx, 's', {action: 'bookmark_list', path: 'book.pdf'})).bookmarks.map(b => b.title).sort(), ['abs', '旧书签'])
  const saved = JSON.parse(files.get(BOOKMARK_FILE).text)
  assert.deepEqual(saved.map(item => item.path), ['book.pdf', 'sub/other.pdf', 'book.pdf'])

  for (const path of ['../bad.pdf', '..\\bad.pdf', '/outside/bad.pdf', 'a.txt', 'bad\u0000.pdf', 42]) {
    await assert.rejects(bookmarkAction(ctx, 's', {action: 'bookmark_list', path}, {}), /PDF/, String(path))
  }
  await assert.rejects(bookmarkAction(ctx, 'missing', {action: 'bookmark_list', path: 'book.pdf'}), /PDF/)
  await assert.rejects(bookmarkAction(ctx, 's', {action: 'bookmark_list', path: 'missing.pdf'}), /不存在/)
})

test('corrupt or changing bookmark files are reported without being overwritten', async () => {
  const view = {path: 'book.pdf', page: 2, total: 3}
  for (const raw of ['not json', '{"bookmarks":[]}']) {
    const {ctx, writes} = fixture({bookmarks: raw})
    await assert.rejects(bookmarkAction(ctx, 's', {action: 'bookmark_list'}, view), /书签文件损坏/)
    await assert.rejects(bookmarkAction(ctx, 's', {action: 'bookmark_add', title: 'x'}, view), /书签文件损坏/)
    assert.equal(writes.length, 0)
  }
  const {ctx, writes, files, hooks, touchBookmark} = fixture({bookmarks: [seedItem()]})
  hooks.afterBookmarkRead = () => touchBookmark('external')
  await assert.rejects(bookmarkAction(ctx, 's', {action: 'bookmark_add', title: 'x'}, view), /书签文件损坏/)
  assert.equal(writes.length, 0)
  assert.equal(JSON.parse(files.get(BOOKMARK_FILE).text).length, 1)
})

test('bookmark writes are optimistic, byte-limited and bound to the session write policy', async () => {
  const policy = {kind: 'test-policy'}
  const {ctx, writes, files} = fixture({policy})
  const view = {path: 'book.pdf', page: 2, total: 3}
  await bookmarkAction(ctx, 's', {action: 'bookmark_add', title: 'first'}, view)
  assert.equal(writes.length, 1)
  assert.deepEqual(writes[0].intent, {kind: 'createIfAbsent'})
  assert.equal(writes[0].policy, policy)
  assert.ok(writes[0].text.endsWith('\n'))
  await bookmarkAction(ctx, 's', {action: 'bookmark_add', title: 'second'}, view)
  assert.deepEqual(writes[1].intent, {kind: 'replaceIfVersion', version: '1'})
  assert.equal(JSON.parse(files.get(BOOKMARK_FILE).text).length, 2)

  const huge = fixture()
  await assert.rejects(bookmarkAction(huge.ctx, 's', {action: 'bookmark_add', title: 'big', note: '中'.repeat(310000)}, view), /书签文件已满/)
  assert.equal(huge.writes.length, 0)
  assert.equal(huge.files.has(BOOKMARK_FILE), false)

  const conflict = fixture({conflictOnWrite: true})
  await assert.rejects(bookmarkAction(conflict.ctx, 's', {action: 'bookmark_add', title: 'x'}, view), /conflict/)
  assert.equal(conflict.files.has(BOOKMARK_FILE), false)
  assert.equal(conflict.writes.length, 1)
})

test('concurrent sessions cannot overwrite each other from the same bookmark version', async () => {
  const {ctx, files, writes, hooks} = fixture()
  const view = {path: 'book.pdf', page: 2, total: 3}
  let reads = 0, release
  const bothRead = new Promise(resolve => { release = resolve })
  hooks.afterBookmarkRead = async () => {
    if (++reads === 2) release()
    await bothRead
  }
  const results = await Promise.allSettled([
    bookmarkAction(ctx, 'one', {action: 'bookmark_add', title: 'from one'}, view),
    bookmarkAction(ctx, 'two', {action: 'bookmark_add', title: 'from two'}, view),
  ])
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1)
  assert.equal(results.filter(result => result.status === 'rejected').length, 1)
  assert.match(results.find(result => result.status === 'rejected').reason.message, /conflict/)
  assert.equal(writes.length, 2)
  assert.equal(JSON.parse(files.get(BOOKMARK_FILE).text).length, 1)
})

test('bookmark_add only borrows the turn page for the viewed PDF and validates pages', async () => {
  const {ctx} = fixture({pdfs: ['/work/book.pdf', '/work/other.pdf']})
  const view = {path: 'book.pdf', page: 2, total: 3, version: 'pdf-v1'}
  await assert.rejects(bookmarkAction(ctx, 's', {action: 'bookmark_add', path: 'other.pdf', title: 'other'}, view), /有效页码/)
  const added = await bookmarkAction(ctx, 's', {action: 'bookmark_add', path: 'other.pdf', page: 1, title: 'other'}, {path:'other.pdf',total:3})
  assert.equal(added.path, 'other.pdf')
  assert.equal(added.bookmark.page, 1)
  assert.deepEqual((await bookmarkAction(ctx, 's', {action: 'bookmark_list', path: 'book.pdf'})).bookmarks, [])
  assert.equal((await bookmarkAction(ctx, 's', {action: 'bookmark_list', path: 'other.pdf'})).bookmarks.length, 1)
  for (const page of [0, 1.5, 4]) {
    await assert.rejects(bookmarkAction(ctx, 's', {action: 'bookmark_add', title: 'bad', page}, view), /有效页码/)
  }
})

test('R-C out of range bookmark writes nothing for both turn and panel',async()=>{
 for(const total of [undefined,100]){
  const {ctx,writes}=fixture()
  await assert.rejects(bookmarkAction(ctx,'s',{action:'bookmark_add',page:101},{path:'book.pdf',page:10,total}),/页/)
  assert.deepEqual(writes,[])
 }
})

test('async workspace containment rejection prevents bookmark writes',async()=>{
 const {ctx,writes}=fixture()
 ctx.fs.contains=async()=>false
 await assert.rejects(bookmarkAction(ctx,'s',{action:'bookmark_add',page:1},{path:'book.pdf',page:1,total:2}),/工作区/)
 assert.deepEqual(writes,[])
})

test('stale edit form cannot overwrite a newer bookmark',async()=>{
 const initial=seedItem()
 const {ctx,writes}=fixture({bookmarks:[initial]})
 await bookmarkAction(ctx,'one',{action:'bookmark_update',path:initial.path,id:initial.id,note:'new'})
 await assert.rejects(bookmarkAction(ctx,'two',{action:'bookmark_update',path:initial.path,id:initial.id,expected:initial,note:'old'}),/变化/)
 assert.equal(writes.length,1)
})

import {createReaderModel} from './navigation.mjs'
for(const pages of [4,1,0])test('same-path bookmark resolves against updated PDF with '+pages+' pages',async()=>{
 const {ctx,change}=fixture({bookmarks:[seedItem()]})
 let version='pdf-v1',count=3
 const m=createReaderModel({
  load:async path=>{
   if(!count)throw Error('PDF 不存在')
   const marker=version
   return {path,version,doc:{numPages:count,getPage:async n=>({getTextContent:async()=>({items:[{str:marker+'#'+n}]})})}}
  },
  render:async({page})=>({page,version}),
  call:async(a,d)=>a==='bookmark'?bookmarkAction(ctx,'s',d.args,d.view):{ok:true}
 })
 await m.open('book.pdf')
 const frame=m.frame(),doc=m.doc()
 change();version='pdf-v2';count=pages
 if(!pages)ctx.fs.stat=async()=>undefined
 const pending=m.run({action:'bookmark_open',title:'旧书签'},m.snapshot())
 if(pages>=2){
  await pending
  assert.deepEqual(m.frame(),{page:2,version})
  assert.equal((await m.run({action:'pages'},m.snapshot())).text,'pdf-v2#2')
 }else{
  await assert.rejects(pending,pages?/页/:/不存在/)
  assert.equal(m.doc(),doc)
  assert.equal(m.frame(),frame)
  assert.deepEqual(m.frame(),{page:1,version:'pdf-v1'})
  assert.equal(m.snapshot().page,1)
 }
})

test('orphaned bookmarks remain manageable but cannot reopen missing documents',async()=>{
 const {ctx}=fixture({pdfs:[],bookmarks:[seedItem()]})
 const target={path:'book.pdf',id:'seed-1'}
 const run=action=>bookmarkAction(ctx,'s',{action,...target})
 assert.equal((await run('bookmark_list')).bookmarks.length,1)
 await assert.rejects(run('bookmark_open'),/不存在/)
 assert.equal((await run('bookmark_remove')).removed,true)
})

test('malformed bookmark rows are not silently dropped by a later save',async()=>{
 for(const bad of [null,seedItem({page:0}),seedItem({id:''}),seedItem({path:'../book.pdf'})]){
  const {ctx,writes}=fixture({bookmarks:[bad]})
  await assert.rejects(bookmarkAction(ctx,'s',{action:'bookmark_add'},{path:'book.pdf',page:1,total:3}),/损坏/)
  assert.equal(writes.length,0)
 }
})

test('storage refuses additions without matching target bounds',async()=>{
  const {ctx,writes}=fixture({pdfs:['/work/book.pdf','/work/other.pdf']})
  await assert.rejects(bookmarkAction(ctx,'s',{action:'bookmark_add',path:'other.pdf',page:101},{path:'book.pdf',page:2,total:300}),/有效页码/)
  assert.equal(writes.length,0)
})

test('same-title bookmarks in different PDFs stay independent for open and removal',async()=>{
  const {ctx,files}=fixture({pdfs:['/work/book.pdf','/work/other.pdf']})
  const view={path:'book.pdf',page:2,total:3,version:'pdf-v1'}
  const a=await bookmarkAction(ctx,'s',{action:'bookmark_add',title:'同名'},view)
  const b=await bookmarkAction(ctx,'s',{action:'bookmark_add',path:'other.pdf',page:1,title:'同名'},{path:'other.pdf',total:3,version:'pdf-v1'})
  assert.notEqual(a.bookmark.id,b.bookmark.id)
  assert.equal((await bookmarkAction(ctx,'s',{action:'bookmark_open',path:'other.pdf',title:'同名'})).bookmark.id,b.bookmark.id)
  assert.equal((await bookmarkAction(ctx,'s',{action:'bookmark_open',path:'book.pdf',title:'同名'})).bookmark.id,a.bookmark.id)
  assert.equal((await bookmarkAction(ctx,'s',{action:'bookmark_remove',path:'book.pdf',title:'同名'})).removed,true)
  assert.deepEqual((await bookmarkAction(ctx,'s',{action:'bookmark_list',path:'other.pdf'})).bookmarks.map(x=>x.id),[b.bookmark.id])
  assert.deepEqual((await bookmarkAction(ctx,'s',{action:'bookmark_list',path:'book.pdf'})).bookmarks,[])
  await assert.rejects(bookmarkAction(ctx,'s',{action:'bookmark_update',path:'book.pdf',id:b.bookmark.id,title:'越界'}),/没有找到/)
  assert.equal((await bookmarkAction(ctx,'s',{action:'bookmark_list',path:'other.pdf'})).bookmarks[0].title,'同名')
  assert.deepEqual(JSON.parse(files.get(BOOKMARK_FILE).text).map(x=>[x.path,x.page,x.title]),[['other.pdf',1,'同名']])
})

test('bookmark storage stays inside each session workspace and does not leak across workspaces',async()=>{
  const ROOTS={a:'/work-a',b:'/work-b'},pdfs=new Map(),files=new Map(),writes=[]
  for(const root of Object.values(ROOTS))pdfs.set(root+'/book.pdf',{version:'pdf-v1'})
  const resolve=async(path,{cwd}={})=>String(path).startsWith('/')?path:(cwd??'')+'/'+path
  const ctx={
    workspaceFiles:{scopeOf:async sid=>sid==='a'?localScope(sid,ROOTS.a):sid==='b'?localScope(sid,ROOTS.b):null},
    sessions:{get:id=>({id})},
    fs:{
      resolve,
      contains:(root,target)=>target===root||target.startsWith(root+'/'),
      stat:async path=>{
        if(files.has(path)){const file=files.get(path);return {type:'file',version:file.version,size:Buffer.byteLength(file.text)}}
        const pdf=pdfs.get(path)
        return pdf&&{type:'file',version:pdf.version,size:16}
      },
      readBytes:async path=>{
        const file=files.get(path)
        if(!file)throw Object.assign(Error('not found'),{code:'FS_NOT_FOUND'})
        return Buffer.from(file.text,'utf8')
      },
      writeText:async(path,text,{createMode,expected:intent})=>{
        assert.equal(createMode,0o644)
        writes.push(path)
        const old=files.get(path)
        if(intent.kind==='createIfAbsent'?!!old:old?.version!==intent.version)throw Error('conflict')
        const version='v'+writes.length
        files.set(path,{text,version})
        return {version}
      },
    },
  }
  const view={path:'book.pdf',page:2,total:3,version:'pdf-v1'}
  const a=await bookmarkAction(ctx,'a',{action:'bookmark_add',title:'甲的书签'},view)
  const b=await bookmarkAction(ctx,'b',{action:'bookmark_add',title:'乙的书签'},view)
  assert.deepEqual([a.path,b.path],['book.pdf','book.pdf'])
  assert.notEqual(a.bookmark.id,b.bookmark.id)
  assert.deepEqual([...files.keys()].sort(),[ROOTS.a+'/.dsh-reading-bookmarks.json',ROOTS.b+'/.dsh-reading-bookmarks.json'])
  assert.deepEqual(JSON.parse(files.get(ROOTS.a+'/.dsh-reading-bookmarks.json').text).map(x=>x.title),['甲的书签'])
  assert.deepEqual(JSON.parse(files.get(ROOTS.b+'/.dsh-reading-bookmarks.json').text).map(x=>x.title),['乙的书签'])
  assert.deepEqual((await bookmarkAction(ctx,'a',{action:'bookmark_list'},view)).bookmarks.map(x=>x.title),['甲的书签'])
  assert.deepEqual((await bookmarkAction(ctx,'b',{action:'bookmark_list'},view)).bookmarks.map(x=>x.title),['乙的书签'])
  for(const args of [
    {action:'bookmark_list',path:ROOTS.b+'/book.pdf'},
    {action:'bookmark_remove',path:ROOTS.b+'/book.pdf',id:b.bookmark.id},
    {action:'bookmark_update',path:ROOTS.b+'/book.pdf',id:b.bookmark.id,title:'越界'},
    {action:'bookmark_add',path:ROOTS.b+'/book.pdf',page:1,title:'越界'},
  ]){
    await assert.rejects(bookmarkAction(ctx,'a',args,{path:ROOTS.b+'/book.pdf',page:1,total:3,version:'pdf-v1'}),/PDF 必须位于当前工作区/,JSON.stringify(args))
  }
  await assert.rejects(bookmarkAction(ctx,'missing',{action:'bookmark_list',path:'book.pdf'}),/PDF/)
  assert.equal(JSON.parse(files.get(ROOTS.b+'/.dsh-reading-bookmarks.json').text).length,1)
})
