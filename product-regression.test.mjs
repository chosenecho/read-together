import test from 'node:test'
import {readFileSync} from 'node:fs'
import {draft,select} from './tests/product/draft.mjs'
import assert from 'node:assert/strict'
import {reader,A,B} from './tests/product/reader.mjs'
import {content,key,mount,replaceGlobal,settle} from './tests/product/components.mjs'

const position = m => [m.snapshot().path,m.snapshot().page,m.frame().doc.path,m.frame().page,m.snapshot().visible]
const visible = (path,page) => [path,page,path,page,true]
const marks = r => r.saved().map(({path,page,title,note}) => ({path,page,title,note}))
const positions = r => JSON.parse(r.context().split('\n')[1] || '[]')
const click = node => {
  assert.ok(!node.props.disabled)
  return node.props.onClick({currentTarget:{focus(){}}})
}
const change = (node,value) => node.props.onChange({target:{value}})

test('P01 two messages bind independent bookmark pages and reads after a manual turn',async t => {
  const r = await reader(t)
  await r.m.open(A,undefined,10)
  const first = r.insert('first')
  await r.m.locate(20)
  const second = r.insert('second')
  await r.m.locate(30)
  first(); second()
  assert.deepEqual(positions(r),[{path:A,page:10},{path:A,page:20}])
  assert.ok((await r.execute({action:'bookmark_add',title:'ambiguous'})).error)
  assert.deepEqual(r.writes,[])
  for (const [messageIndex,page] of [[2,20],[1,10]]) {
    const args = {action:'bookmark_add',messageIndex,title:'same'}
    assert.equal((await r.execute(args)).bookmark.page,page)
    assert.deepEqual(await r.execute({action:'pages',messageIndex,relative:-1}),
      {path:A,page:page-1,text:A+'#'+(page-1)})
    assert.deepEqual(position(r.m),visible(A,30))
  }
  assert.deepEqual(r.saved().map(x => [x.path,x.page,x.title]),[[A,20,'same'],[A,10,'same']])
  assert.deepEqual(r.reads,[[A,19],[A,9]])
  assert.deepEqual(positions(r),[{path:A,page:10},{path:A,page:20}])
})

for (const [id,action] of [['P02','close'],['P03','switch']]) {
  test(id+' '+action+' during extraction discards the late page and preserves completed text',async t => {
    const r = await reader(t)
    await r.m.open(A,undefined,2)
    r.insert('old')()
    const completed = await r.execute({action:'pages'})
    const pending = Promise.withResolvers()
    r.extract = () => pending.promise
    const late = r.execute({action:'pages',relative:1})
    await settle()
    assert.deepEqual(r.reads,[[A,2],[A,3]])
    if (action === 'close') {
      await r.m.close()
      assert.equal(r.context(),'')
      await r.m.reveal()
    } else await r.m.open(B)
    pending.resolve()
    const result = await late
    assert.ok(result.error)
    assert.equal(result.text,undefined)
    assert.deepEqual(completed,{path:A,page:2,text:A+'#2'})
    assert.ok((await r.execute({action:'pages'})).error)
    assert.equal(r.reads.length,2)
    assert.deepEqual(r.shown,[])
    r.insert('fresh',2)()
    const [path,page] = action === 'close' ? [A,2] : [B,1]
    assert.deepEqual(await r.execute({action:'pages'}),{path,page,text:path+'#'+page})
    assert.deepEqual(position(r.m),visible(path,page))
  })
}

test('P04 picker filters duplicate names and distinguishes exact limit, excess byte and empty states',async t => {
  const r = await reader(t)
  r.language = 'en'
  const limit = 64*1024*1024
  let result
  r.list = () => { if (!result) throw Error('private failure'); return result }
  const picker = r.picker()
  await settle()
  assert.match(content(picker.render()),/Could not list workspace files/)
  assert.doesNotMatch(content(picker.render()),/private failure/)
  result = {files:[]}
  click(picker.button('Retry'))
  picker.render()
  await settle()
  assert.match(content(picker.render()),/No PDFs in this workspace/)
  result = {files:[{path:A,size:limit+1},{path:B,size:limit}],skipped:2}
  click(picker.named('Refresh PDFs'))
  picker.render()
  await settle()
  assert.match(content(picker.render()),/Folders that could not be read \(2\)/)
  const rows = () => picker.all(n => n.props.className === 'rd-file')
  assert.deepEqual(rows().map(n => [n.props.title,n.props.disabled]),[[A,true],[B,false]])
  assert.match(content(rows()[0]),/甲 · Over 64 MiB/)
  assert.doesNotMatch(content(rows()[0]),/64\.0 MiB/)
  assert.match(content(rows()[1]),/Beta · 64\.0 MiB/)
  change(picker.named('Search file or folder'),' BETA\\Bo ')
  assert.deepEqual(rows().map(n => n.props.title),[B])
  change(picker.named('Search file or folder'),'absent')
  assert.match(content(picker.render()),/No matching PDFs/)
  click(picker.button('Clear search'))
  assert.equal(rows().length,2)
  const search = {focus(){}}
  picker.named('Search file or folder').props.ref.current = search
  picker.render().props.onKeyDown(key('Enter',search))
  await settle()
  assert.deepEqual(position(r.m),visible(B,1))
  assert.deepEqual(r.shown,[['main','reading']])
})

test('P05 picker cancellation aborts rendering, ignores duplicate submits and cannot steal a later open',async t => {
  const r = await reader(t)
  await r.m.open(A,undefined,2)
  await r.m.view({zoom:1.5})
  const original = r.m.frame()
  r.list = () => ({files:[{path:A,current:true},{path:B}]})
  click(r.ui.named('切换 PDF'))
  const picker = r.picker()
  await settle()
  assert.equal(picker.one(n => n.props.title === A).props['aria-current'],true)
  change(picker.named('搜索文件名或目录'),'Beta')
  const gate = Promise.withResolvers()
  r.draw = () => gate.promise
  const row = picker.one(n => n.props.title === B)
  const pending = click(row)
  await click(row)
  await settle()
  assert.equal(picker.one(n => n.props.title === B).props.disabled,true)
  assert.match(content(picker.role('status')),/打开中/)
  assert.equal(r.m.frame(),original)
  assert.deepEqual(r.draws,[[A,2],[B,1]])
  click(picker.button('取消打开'))
  assert.deepEqual(r.cancelled,[[B,1]])
  assert.equal(picker.named('搜索文件名或目录').props.value,'Beta')
  assert.deepEqual(position(r.m),visible(A,2))
  assert.equal(r.m.snapshot().zoom,1.5)
  assert.equal(r.m.snapshot().panel,'open')
  r.draw = undefined
  await click(picker.one(n => n.props.title === B))
  const committed = r.m.frame()
  gate.resolve()
  await pending
  assert.equal(r.m.frame(),committed)
  assert.deepEqual(position(r.m),visible(B,1))
  assert.deepEqual(r.destroyed,[A,B])
  assert.deepEqual(r.shown,[['main','reading']])
  assert.deepEqual(picker.all(n => n.props.role === 'alert'),[])
  assert.deepEqual(r.requests.filter(x => x.action === 'view').map(x => x.path),[A,A,B])
})

test('P06 failed keyboard switch keeps filter and focus, retries only the selected row',async t => {
  const r = await reader(t)
  await r.m.open(A,undefined,2)
  r.list = () => ({files:[{path:B}]})
  click(r.ui.named('切换 PDF'))
  const picker = r.picker()
  await settle()
  const search = {}
  picker.named('搜索文件名或目录').props.ref.current = search
  change(picker.named('搜索文件名或目录'),'beta')
  const focused = []
  picker.render().props.ref.current = {querySelectorAll:() => [
    {title:B,focus:() => focused.push(B),scrollIntoView(){}}
  ]}
  r.draw = async () => { throw Error('private renderer stack') }
  picker.render().props.onKeyDown(key('Enter',search))
  await settle()
  assert.deepEqual(focused,[B])
  assert.deepEqual(position(r.m),visible(A,2))
  assert.equal(r.m.snapshot().panel,'open')
  assert.equal(picker.named('搜索文件名或目录').props.value,'beta')
  assert.match(content(picker.role('alert')),/无法打开，请检查文件是否完整/)
  assert.doesNotMatch(content(r.ui.render()),/private renderer stack/)
  assert.deepEqual(r.shown,[])
  r.draw = undefined
  await click(picker.button('重试'))
  assert.deepEqual(position(r.m),visible(B,1))
  assert.equal(r.m.snapshot().panel,null)
  assert.deepEqual(r.shown,[['main','reading']])
})

const menu = d => d.actions.one(n => n.type === 'menu').props
const attachment = [{id:'file-1',name:'附件.txt'}]

test('P07 selection, copy, quote, removal and manual send keep independent sources and message position',async t => {
  const r = await reader(t)
  const d = draft(r)
  const other = draft(r.session('unrelated'))
  await r.m.open(A,undefined,10)
  const before = r.requests.length
  const copy = select(t,r.m,'仅复制')
  await copy.actions.copy()
  assert.deepEqual(copy.copied,['仅复制'])
  assert.equal(d.draft,'用户问题')
  const first = select(t,r.m,'原文\n第二段')
  const saved = first.actions.quote
  saved(); saved()
  assert.equal(first.actions,null)
  assert.equal(d.focus,1)
  assert.equal(d.quotes[0].raw,A+' · 第 10 页\n原文\n第二段')
  assert.deepEqual(d.quotes[0].summary,{title:A,label:'book.pdf · 第 10 页',detail:'第 10 页',body:'原文\n第二段'})
  assert.equal(r.requests.length,before)
  assert.deepEqual(position(r.m),visible(A,10))
  await r.m.open(B,undefined,3)
  select(t,r.m,'同名文件').actions.quote()
  assert.deepEqual(menu(d).items.map(x => content(x.label)),[A+' · 第 10 页 · 原文',B+' · 第 3 页 · 同名文件'])
  d.remove(1)
  assert.deepEqual(menu(d).items.map(x => content(x.label)),[A+' · 第 10 页 · 原文'])
  await r.m.open(A,undefined,12)
  assert.deepEqual(d.sent,[])
  assert.deepEqual(d.replacements,[])
  assert.deepEqual(r.reads,[])
  assert.deepEqual(r.writes,[])
  d.type('问题补充')
  d.send()
  r.insert('question')()
  assert.deepEqual(d.sent,[{text:'用户问题> '+A+' · 第 10 页\n> 原文\n> 第二段\n问题补充',attachments:attachment}])
  assert.deepEqual(positions(r),[{path:A,page:12}])
  assert.doesNotMatch(r.context(),/原文|附件|第二段|同名文件/)
  assert.equal((await r.execute({action:'pages'})).text,A+'#12')
  assert.deepEqual(position(r.m),visible(A,12))
  assert.deepEqual([other.draft,other.focus,other.sent,other.actions.render()],['用户问题',0,[],null])
})

test('P08 translation groups follow caret, draft revision and runtime language without rewriting earlier quotes',async t => {
  const r = await reader(t)
  await r.m.open(A,undefined,2)
  const d = draft(r)
  d.start = 0
  const translate = text => select(t,r.m,text).actions.translate()
  translate('甲')
  translate('乙')
  const [one,two] = d.quotes
  const initial = '用户问题\n请将以下文字翻译成简体中文：'+one.token+two.token
  assert.equal(d.draft,initial)
  r.language = 'en'
  translate('丙')
  assert.equal(d.quotes[2].raw,A+' · Page 2\n丙')
  const prompt = '\nTranslate the following text into English:'
  const english = initial+prompt+d.quotes[2].token
  assert.equal(d.draft,english)
  d.type('!')
  translate('丁')
  const edited = english+'!'+prompt+d.quotes[3].token
  assert.equal(d.draft,edited)
  d.start = d.end = 0
  translate('戊')
  assert.equal(d.draft,prompt.trimStart()+d.quotes[4].token+edited)
  assert.deepEqual(menu(d).items.map(x => content(x.label)),[
    A+' · Page 2 · 戊',A+' · 第 2 页 · 甲',A+' · 第 2 页 · 乙',A+' · Page 2 · 丙',A+' · Page 2 · 丁'
  ])
  assert.deepEqual([d.focus,d.sent,d.attachments,d.replacements],[5,[],attachment,[]])
  assert.deepEqual([r.reads,r.writes,r.shown],[[],[],[]])
  assert.deepEqual(position(r.m),visible(A,2))
})

test('P09 rejected translation retains selection and rolls back only its prefix, stale callbacks cannot reuse input',async t => {
  const r = await reader(t)
  await r.m.open(A)
  const d = draft(r)
  d.type('请将以下文字翻译成简体中文：')
  const original = d.draft
  d.reject = true
  const passage = select(t,r.m,'重试选段')
  passage.actions.translate()
  assert.equal(passage.actions.message,'insertFailed')
  assert.ok(passage.actions.range())
  assert.equal(d.draft,original)
  assert.equal(d.focus,0)
  d.reject = false
  passage.actions.translate()
  assert.equal(d.draft,original+'\n请将以下文字翻译成简体中文：'+d.quotes[0].token)
  const after = d.draft
  const stale = select(t,r.m,'旧页')
  await r.m.open(B)
  stale.actions.translate()
  await stale.actions.copy()
  assert.deepEqual(stale.copied,[])
  const unbound = select(t,r.m,'输入已卸载')
  d.input.unmount()
  unbound.actions.translate()
  assert.equal(unbound.actions.message,'insertFailed')
  assert.deepEqual([d.draft,d.attachments,d.focus,d.sent,d.replacements],[after,attachment,1,[],[]])
  assert.deepEqual([r.reads,r.writes],[[],[]])
})

test('P10 fullscreen return and cross-file location use captured geometry, missing and shortened sources leave view intact',async t => {
  const r = await reader(t)
  await r.m.open(A,undefined,10)
  const d = draft(r)
  r.fullscreen = true
  select(t,r.m,'来源').actions.quote()
  const original = d.draft
  assert.equal(r.fullscreen,false)
  await click(d.actions.button('返回阅读'))
  assert.deepEqual(r.shown,[['main','reading']])
  assert.deepEqual(position(r.m),visible(A,10))
  assert.equal(r.m.snapshot().returnTo,null)
  assert.deepEqual(r.m.snapshot().spot.boxes,[{x:0.1,y:0.1,w:0.2,h:1/60}])
  await r.m.open(B,undefined,4)
  r.files.delete(A)
  for (const shortened of [false,true]) {
    if (shortened) r.files.set(A,9)
    await menu(d).onSelect('0')
    assert.match(content(d.actions.role('alert')),/无法定位原文/)
    assert.deepEqual(position(r.m),visible(B,4))
    assert.equal(r.shown.length,1)
    assert.equal(d.draft,original)
  }
  r.files.set(A,100)
  await menu(d).onSelect('0')
  assert.deepEqual(position(r.m),visible(A,10))
  assert.equal(r.shown.length,2)
  assert.deepEqual(d.actions.all(n => n.props.role === 'alert'),[])
  assert.equal(r.m.snapshot().spot.path,A)
  assert.deepEqual(r.ui.one(n => n.props.className === 'rd-spot').props.style,
    {left:'10%',top:'10%',width:'20%',height:100/60+'%'})
  assert.deepEqual([d.draft,d.sent,d.attachments,r.reads,r.writes],[original,[],attachment,[],[]])
})

const markForm = ui => ui.one(n => n.type === 'form' && !n.props['aria-label'])
const submit = async form => {
  form.props.onSubmit(key('Enter'))
  await settle()
}
const modal = ui => ui.one(n => n.type === 'modal').props

test('P11 panel save failure and temporary collapse preserve edits, retry persists original page across sessions',async t => {
  const r = await reader(t)
  const {m,ui} = r
  await m.open(A,undefined,2)
  click(ui.named('书签'))
  await settle()
  click(ui.named('新增书签'))
  assert.equal(ui.named('书签标题').props.value,'第 2 页')
  change(ui.named('书签标题'),'作者的 Page 2')
  change(ui.named('书签备注'),'保留 note')
  click(ui.named('关闭面板'))
  await m.locate(3)
  r.language = 'en'
  click(ui.named('Bookmarks'))
  assert.match(content(markForm(ui)),/book.pdf · Page 2/)
  r.deny = true
  await submit(markForm(ui))
  assert.deepEqual(r.saved(),[])
  assert.match(content(ui.role('alert')),/Could not save/)
  assert.equal(ui.named('Title').props.value,'作者的 Page 2')
  assert.equal(ui.named('Bookmark note').props.value,'保留 note')
  r.deny = false
  const form = markForm(ui)
  form.props.onSubmit(key('Enter'))
  await submit(form)
  assert.deepEqual(marks(r),[{path:A,page:2,title:'作者的 Page 2',note:'保留 note'}])
  assert.deepEqual(r.writes,Array(2).fill('/work/.dsh-reading-bookmarks.json'))
  assert.equal(ui.named('Bookmarks').props['data-marked'],false)
  assert.equal(m.snapshot().panel,'bookmarks')
  const next = r.session('next')
  await next.m.open(A)
  assert.deepEqual(position(next.m),visible(A,1))
  click(next.ui.named('Bookmarks'))
  await settle()
  await click(next.ui.named('作者的 Page 2 · Page 2'))
  assert.deepEqual(position(next.m),visible(A,2))
  assert.deepEqual(position(m),visible(A,3))
  assert.equal(next.ui.named('Bookmarks').props['aria-description'],'This page is bookmarked')
  assert.equal(next.m.snapshot().panel,'bookmarks')
  assert.equal(r.writes.length,2)
})

test('P12 same-name books isolate bookmark edits, delete cancellation and confirmed removal',async t => {
  const r = await reader(t)
  const {ui,m} = r
  await m.open(A,undefined,7)
  await m.run({action:'bookmark_add',title:'相同',note:'甲'},m.snapshot())
  const original = r.saved()[0]
  await m.open(B,undefined,2)
  await m.run({action:'bookmark_add',title:'相同',note:'乙'},m.snapshot())
  click(ui.named('书签'))
  await settle()
  const article = ui.one(n => n.type === 'article')
  assert.match(content(article),/相同 · 第 2 页/)
  assert.equal(content(article.children.at(-1)),'乙')
  click(ui.named('书签更多操作'))
  click(ui.named('编辑'))
  assert.equal(ui.named('书签备注').props.value,'乙')
  change(ui.named('书签备注'),'只改乙')
  await submit(markForm(ui))
  assert.deepEqual(r.saved()[0],original)
  assert.equal(r.saved()[1].note,'只改乙')
  const saved = r.saved()
  let restored = 0
  const trigger = {isConnected:true,focus() { restored++ }}
  ui.named('书签更多操作').props.onClick({currentTarget:trigger})
  r.language = 'en'
  click(ui.named('Delete'))
  assert.equal(modal(ui).title,'Delete bookmark?')
  assert.match(content(ui.one(n => n.type === 'modal')),/相同 · Page 2/)
  const [cancel] = modal(ui).footer.children
  assert.equal(cancel.props['data-modal-autofocus'],'')
  assert.equal(content(cancel),'Cancel')
  restored = 0
  click(cancel)
  assert.equal(restored,1)
  assert.deepEqual(r.saved(),saved)
  assert.equal(r.writes.length,3)
  click(ui.named('More bookmark actions'))
  click(ui.named('Delete'))
  const confirm = modal(ui).footer.children[1]
  click(confirm); click(confirm)
  await settle()
  assert.deepEqual(r.saved(),[original])
  assert.equal(r.writes.length,4)
  assert.match(content(ui.render()),/No bookmarks/)
  assert.equal(ui.named('Bookmarks').props['data-marked'],false)
  assert.deepEqual(position(m),visible(B,2))
})

test('P13 cross-document bookmark open rejects missing or invalid targets and commits only a valid destination',async t => {
  const r = await reader(t)
  await r.m.open(A,undefined,10)
  await r.m.run({action:'bookmark_add',title:'目标'},r.m.snapshot())
  await r.m.open(B,undefined,4)
  r.insert('open')()
  const args = {action:'bookmark_open',path:A,title:'目标'}
  r.files.delete(A)
  for (const invalid of ['missing','short']) {
    if (invalid === 'short') r.files.set(A,9)
    assert.ok((await r.execute(args)).error)
    assert.deepEqual(position(r.m),visible(B,4))
    assert.deepEqual(positions(r),[{path:B,page:4}])
    assert.deepEqual(r.draws,[[A,10],[B,4]])
  }
  r.files.set(A,100)
  assert.equal((await r.execute(args)).bookmark.page,10)
  assert.deepEqual(position(r.m),visible(A,10))
  assert.deepEqual(positions(r),[{path:A,page:10}])
  assert.equal((await r.execute({action:'pages'})).text,A+'#10')
  assert.deepEqual(r.reads,[[A,10]])
  assert.equal(r.writes.length,1)
})

test('P14 detached render failure exposes retry, never publishes failed page or leaks diagnostic text',async t => {
  const r = await reader(t)
  const {m,ui} = r
  await m.open(A,undefined,2)
  r.insert('before')()
  const original = m.frame()
  r.draw = async () => { throw Error('private renderer stack') }
  await click(ui.named('下一页'))
  assert.equal(m.frame(),original)
  assert.deepEqual(position(m),visible(A,2))
  assert.equal(ui.named('页码').props.defaultValue,2)
  assert.doesNotMatch(content(ui.render()),/private renderer stack/)
  assert.equal((await r.execute({action:'pages'})).text,A+'#2')
  assert.deepEqual(r.requests.filter(x => x.action==='view').map(x => x.page),[2])
  r.language = 'en'
  r.draw = undefined
  await click(ui.named('Retry rendering'))
  assert.deepEqual(position(m),visible(A,3))
  assert.equal(ui.named('Page number').props.defaultValue,3)
  assert.deepEqual(ui.all(n => n.props['aria-label']==='Retry rendering'),[])
  assert.deepEqual(positions(r),[{path:A,page:2}])
  assert.deepEqual(r.draws,[[A,2],[A,3],[A,3]])
  assert.deepEqual(r.requests.filter(x => x.action==='view').map(x => x.page),[2,3])
})

test('P15 visible paint rejection rolls back a switch and a page turn before syncing either',async t => {
  const r = await reader(t)
  await r.m.open(A,undefined,2)
  const original = r.m.frame()
  r.paintError = Error('canvas rejected')
  await assert.rejects(r.m.locate(3),/canvas rejected/)
  assert.equal(r.m.frame(),original)
  await assert.rejects(r.m.open(B),/canvas rejected/)
  assert.equal(r.m.frame(),original)
  assert.deepEqual(r.destroyed,[B])
  assert.deepEqual(position(r.m),visible(A,2))
  assert.equal(r.requests.filter(x => x.action === 'view').length,1)
  r.paintError = undefined
  await r.m.locate(4)
  assert.deepEqual(position(r.m),visible(A,4))
})

test('P16 page input, IME, keyboard navigation and zoom respect focus and file page bounds',async t => {
  const {m,ui} = await reader(t)
  await m.open(A,undefined,2)
  assert.match(content(ui.role('status')),/印刷页码 ii/)
  let selects = 0
  const input = {value:'101',select() { selects++ },closest:() => null}
  ui.named('页码').props.ref.current = input
  const press = e => ui.render().props.onKeyDown(e)
  for (const value of ['101','0','2.5','ii','']) {
    input.value = value
    await submit(ui.named('页码导航'))
    assert.equal(ui.named('页码').props['aria-invalid'],true)
    assert.match(content(ui.role('alert')),/1–100/)
    assert.deepEqual(position(m),visible(A,2))
  }
  assert.equal(selects,5)
  press(key('Escape',input,{nativeEvent:{isComposing:true}}))
  assert.equal(input.value,'')
  press(key('Escape',input))
  assert.equal(input.value,2)
  assert.equal(ui.named('页码').props['aria-invalid'],false)
  for (const target of [input,{closest:() => true}]) {
    for (const name of ['End','+','PageDown']) {
      const event = key(name,target)
      press(event)
      assert.equal(event.defaultPrevented,false)
    }
  }
  assert.deepEqual(position(m),visible(A,2))
  assert.equal(m.snapshot().fit,'width')
  input.value = '3'
  await submit(ui.named('页码导航'))
  assert.deepEqual(position(m),visible(A,3))
  assert.equal(ui.all(n => n.props.role === 'status').length,0)
  const paper = {closest:selector => selector === '.rd-paper'}
  for (const [name,page,disabled] of [['End',100,'下一页'],['Home',1,'上一页']]) {
    const event = key(name,paper)
    press(event)
    await settle()
    assert.equal(event.defaultPrevented,true)
    assert.deepEqual(position(m),visible(A,page))
    assert.equal(ui.named(disabled).props.disabled,true)
  }
  press(key('+',paper))
  await settle()
  assert.ok(m.snapshot().zoom > 1)
  press(key('0',paper,{metaKey:true}))
  await settle()
  assert.equal(m.snapshot().zoom,1)
  click(ui.named('整页显示'))
  await settle()
  assert.equal(m.snapshot().fit,'page')
  ui.one(n => n.type === 'zoom').props.fit.onSelect()
  await settle()
  assert.equal(m.snapshot().fit,'width')
  assert.deepEqual(position(m),visible(A,1))
})

test('P17 nested outline fold never turns a page, chapter navigation marks active row and empty outline replaces it',async t => {
  const r = await reader(t)
  const {ui,m} = r
  r.outline = [{title:'Chapter',dest:[0],items:[
    {title:'Section',dest:[4]},{title:'Missing',dest:[101]}
  ]}]
  await m.open(A)
  click(ui.named('目录'))
  await settle()
  assert.equal(ui.named('Chapter').props['aria-current'],'page')
  assert.equal(ui.named('Missing').props.disabled,true)
  click(ui.named('子章节'))
  assert.equal(ui.named('子章节').props['aria-expanded'],false)
  assert.deepEqual(ui.all(n => n.props['aria-label']==='Section'),[])
  assert.deepEqual(r.draws,[[A,1]])
  click(ui.named('子章节'))
  await click(ui.named('Section'))
  assert.deepEqual(position(m),visible(A,5))
  assert.equal(ui.named('Section').props['aria-current'],'page')
  assert.equal(ui.named('目录').props['aria-expanded'],true)
  r.outline = []
  await m.open(B)
  click(ui.named('目录'))
  await settle()
  assert.match(content(ui.render()),/无内嵌目录/)
  assert.deepEqual(ui.all(n => n.props['aria-label']==='Section'),[])
  assert.deepEqual(r.reads,[])
})

test('P18 failed position sync allows manual reading and retry publishes only the latest visible page',async t => {
  const r = await reader(t)
  const {ui,m} = r
  await m.open(A)
  r.offline = true
  await click(ui.named('下一页'))
  assert.deepEqual(position(m),visible(A,2))
  assert.equal(m.snapshot().syncStatus,'error')
  await click(ui.named('下一页'))
  assert.deepEqual(position(m),visible(A,3))
  r.offline = false
  await click(ui.named('重试同步'))
  assert.equal(m.snapshot().syncStatus,'saved')
  assert.deepEqual(ui.all(n => n.props['aria-label']==='重试同步'),[])
  assert.deepEqual(r.draws,[[A,1],[A,2],[A,3]])
  r.insert('synced')()
  assert.deepEqual(positions(r),[{path:A,page:3}])
  assert.equal((await r.execute({action:'pages'})).text,A+'#3')
})

test('P19 language switch refreshes entry points, labels and new default titles while preserving saved user data',async t => {
  const r = await reader(t)
  const {m,ui} = r
  const title = r.slot('sidebar.right.pane.tab.title')
  const action = r.slot('sidebar.right.tab.document.actions',{absolutePath:'/work/'+A}).render()
  const preview = mount(t,action.type,action.props)
  assert.equal(r.tab.title(),'阅读')
  assert.equal(content(preview.render()),'阅读')
  await m.open(A,undefined,2)
  click(ui.named('书签'))
  await settle()
  click(ui.named('新增书签'))
  await submit(markForm(ui))
  const first = r.saved()[0]
  assert.equal(first.title,'第 2 页')
  assert.equal(first.defaultTitle,true)
  r.language = 'en'
  assert.equal(r.tab.title(),'Reading')
  assert.equal(content(preview.render()),'Reading')
  assert.equal(title.render().props.title,A)
  assert.equal(title.render().props['aria-label'],'Reading · '+A)
  assert.equal(content(title.render()),'book.pdf')
  assert.equal(ui.named('Page number').props.defaultValue,2)
  assert.match(content(ui.role('status')),/Printed page ii/)
  assert.equal(ui.named('第 2 页').props['aria-current'],'page')
  click(ui.named('Add bookmark'))
  assert.equal(ui.named('Title').props.value,'Page 2')
  r.language = 'ja'
  assert.equal(ui.named('タイトル').props.value,'2 ページ')
  r.language = 'en'
  await submit(markForm(ui))
  assert.deepEqual(r.saved()[0],first)
  assert.equal(r.saved()[1].title,'Page 2')
  assert.equal(ui.named('Page 2').props['aria-current'],'page')
  click(ui.named('Add bookmark'))
  change(ui.named('Title'),'Personal note')
  r.language = 'de'
  assert.equal(ui.named('Titel').props.value,'Personal note')
  click(ui.button('Abbrechen'))
  await m.run({action:'bookmark_add',page:4},m.snapshot())
  assert.equal(r.saved()[2].title,'Seite 4')
  assert.equal(r.saved()[2].defaultTitle,true)
  assert.deepEqual(position(m),visible(A,2))
})

test('R09/R10 eight DSH languages drive the reader and translation without device locale access',async t => {
  let probes = 0
  const forbidden = () => { probes++; throw Error('Device language access') }
  replaceGlobal(t,'navigator',{get language(){return forbidden()},get languages(){return forbidden()}})
  const r = await reader(t)
  await r.m.open(A,undefined,2)
  const d = draft(r)
  const targets = {zh:'简体中文',en:'English',ja:'日本語',es:'español',fr:'français',de:'Deutsche',ru:'русский',pt:'português'}
  for (const [id,target] of Object.entries(targets)) {
    const dict = JSON.parse(readFileSync(new URL(`./locale/${id}.json`,import.meta.url))).reader
    const before = d.draft
    const selection = select(t,r.m,'原文')
    r.language = id // Switch after selection, before clicking Translate.
    assert.equal(r.tab.title(),dict.reading)
    assert.equal(r.ui.named(dict.number).props.defaultValue,2)
    assert.ok(dict.prompt.includes(target))
    selection.actions.translate()
    const quote = d.quotes.at(-1)
    assert.equal(quote.raw,A+' · '+dict.page.replace('{page}','2')+'\n原文')
    assert.equal(d.draft,before+'\n'+dict.prompt+quote.token)
  }
  r.language = 'ja'
  delete r.strings.ja.reading
  assert.equal(r.tab.title(),'Reading')
  select(t,r.m,'sample').actions.translate()
  assert.ok(d.draft.endsWith(r.strings.ja.prompt+d.quotes.at(-1).token))
  r.language = 'it'
  assert.equal(r.tab.title(),'Reading')
  select(t,r.m,'sample').actions.translate()
  assert.match(d.draft,/BCP 47 tag "it":/)
  const before = d.draft
  r.language = undefined
  const selection = select(t,r.m,'sample')
  selection.actions.translate()
  assert.equal(selection.actions.message,'insertFailed')
  assert.equal(d.draft,before)
  assert.equal(probes,0)
  assert.deepEqual(d.sent,[])
  assert.deepEqual(position(r.m),visible(A,2))
})

test('P20 blocked fullscreen reveal keeps one accepted quote, restores paper focus and shows localized guidance',async t => {
  const r = await reader(t)
  await r.m.open(A)
  const d = draft(r)
  r.fullscreen = r.blockReveal = true
  let focus = 0
  r.m.focusPaper = () => focus++
  const selected = select(t,r.m,'不要重复')
  const quote = selected.actions.quote
  quote(); quote()
  assert.equal(focus,1)
  assert.equal(selected.actions,null)
  assert.equal(d.quotes.length,1)
  assert.deepEqual(d.sent,[])
  assert.match(content(r.ui.role('status')),/已加入对话，收起阅读器查看/)
  r.language = 'en'
  assert.match(content(r.ui.role('status')),/Added to chat/)
  assert.equal(d.quotes[0].raw,A+' · 第 1 页\n不要重复')
  assert.equal(d.actions.all(n => n.type==='button' && content(n)==='Back to reading').length,0)
})

test('P21 picker keyboard skips oversized rows, respects composition and returns focus on Escape after failure',async t => {
  const r = await reader(t)
  await r.m.open(A,undefined,2)
  r.list = () => ({files:[{path:'huge.pdf',tooLarge:true},{path:B},{path:A,current:true}]})
  let returned = 0
  r.ui.named('切换 PDF').props.onClick({currentTarget:{focus() { returned++ }}})
  const picker = r.picker()
  await settle()
  const search = {focus(){}}
  const row = {title:B,focus(){},scrollIntoView(){}}
  picker.named('搜索文件名或目录').props.ref.current = search
  picker.render().props.ref.current = {querySelectorAll:() => [row]}
  const press = e => {
    picker.render().props.onKeyDown(e)
    if (!e.stopped) r.ui.render().props.onKeyDown(e)
  }
  press(key('ArrowDown',search))
  assert.equal(picker.one(n => n.props['data-active']).props.title,B)
  change(picker.named('搜索文件名或目录'),'Beta')
  press(key('Escape',search,{nativeEvent:{isComposing:true}}))
  assert.equal(picker.named('搜索文件名或目录').props.value,'Beta')
  press(key('Escape',search))
  assert.equal(picker.named('搜索文件名或目录').props.value,'')
  assert.equal(r.m.snapshot().panel,'open')
  change(picker.named('搜索文件名或目录'),'Beta')
  r.files.delete(B)
  await click(picker.one(n => n.props.title===B))
  assert.match(content(picker.role('alert')),/无法打开/)
  press(key('Escape',row))
  assert.equal(returned,1)
  assert.equal(r.m.snapshot().panel,null)
  assert.deepEqual(position(r.m),visible(A,2))
  assert.deepEqual(r.shown,[])
})

test('P22 selection callbacks during pending page and after zoom cannot alter clipboard, draft or attachments',async t => {
  const r = await reader(t)
  await r.m.open(A,undefined,2)
  const d = draft(r)
  const old = select(t,r.m,'翻页前')
  const gate = Promise.withResolvers()
  r.draw = () => gate.promise
  const flip = r.m.locate(3)
  assert.equal(r.m.snapshot().pagePending,true)
  old.actions.translate()
  await old.actions.copy()
  gate.resolve()
  await flip
  const current = select(t,r.m,'缩放前')
  await r.m.view({zoom:1.5})
  current.actions.quote()
  await current.actions.copy()
  assert.deepEqual([old.copied,current.copied,d.quotes,d.sent,d.replacements],[[],[],[],[],[]])
  assert.deepEqual([d.draft,d.attachments,d.focus],['用户问题',attachment,0])
  assert.deepEqual(position(r.m),visible(A,3))
  assert.deepEqual([r.writes,r.reads],[[],[]])
})

test('P23 sorted bookmark rows keep page indicator independent of panel state and custom labels',async t => {
  const r = await reader(t)
  const {ui,m} = r
  await m.open(A,undefined,7)
  await m.run({action:'bookmark_add',title:'末段'},m.snapshot())
  await m.run({action:'bookmark_add',page:2,title:'开场',note:'说明'},m.snapshot())
  assert.equal(ui.named('书签').props['data-marked'],true)
  assert.equal(ui.named('书签').props['aria-expanded'],false)
  click(ui.named('书签'))
  await settle()
  const rows = ui.all(n => n.props['data-mark'])
  assert.deepEqual(rows.map(content),['开场 · 第 2 页','末段 · 第 7 页'])
  assert.equal(rows[1].props['aria-current'],'page')
  await click(rows[0])
  assert.deepEqual(position(m),visible(A,2))
  assert.equal(ui.named('开场 · 第 2 页').props['aria-current'],'page')
  click(ui.named('关闭面板'))
  assert.equal(ui.named('书签').props['aria-description'],'本页已有书签')
  await m.locate(3)
  assert.equal(ui.named('书签').props['data-marked'],false)
  assert.equal(ui.named('书签').props['aria-description'],undefined)
  assert.equal(r.writes.length,2)
})

test('P24 changing panel width closes overlay only on successful outline and bookmark jumps',async t => {
  const r = await reader(t)
  const {m} = r
  await m.open(A,undefined,2)
  await m.run({action:'bookmark_add',title:'目标',page:7},m.snapshot())
  r.outline = [{title:'Chapter',dest:[4]}]
  const observers = new Set()
  replaceGlobal(t,'ResizeObserver',class {
    constructor(fn) { this.fn = fn }
    observe() { observers.add(this.fn) }
    disconnect() { observers.delete(this.fn) }
  })
  replaceGlobal(t,'MutationObserver',class { observe(){} disconnect(){} })
  // Attach the root ref before running observer effects. Canvas and paper
  // remain unmounted, so layout here means component state, not pixel geometry.
  const effects = []
  const ui = r.slot('sidebar.right.pane.tab',{},effects)
  const root = {getClientRects:() => [{}],clientWidth:800,clientHeight:740}
  ui.render().props.ref.current = root
  effects.push('passive')
  ui.render()
  const resize = width => {
    root.clientWidth = width
    for (const notify of observers) notify([{target:root,contentRect:{width,height:740}}])
  }
  resize(680)
  click(ui.named('目录'))
  await settle()
  assert.equal(ui.named('阅读辅助面板').props.role,undefined)
  await click(ui.named('Chapter'))
  assert.equal(m.snapshot().panel,'outline')
  resize(390)
  assert.equal(ui.named('阅读辅助面板').props['aria-modal'],true)
  await m.locate(2)
  r.draw = async () => { throw Error('bad page') }
  await click(ui.named('Chapter'))
  assert.equal(m.snapshot().panel,'outline')
  assert.deepEqual(position(m),visible(A,2))
  r.draw = undefined
  await click(ui.named('Chapter'))
  assert.equal(m.snapshot().panel,null)
  assert.deepEqual(position(m),visible(A,5))
  click(ui.named('书签'))
  await settle()
  assert.equal(ui.named('阅读辅助面板').props.role,'dialog')
  await click(ui.named('目标 · 第 7 页'))
  assert.deepEqual(position(m),visible(A,7))
  assert.equal(m.snapshot().panel,null)
  assert.equal(r.writes.length,1)
})

test('P25 preview action appears only for PDFs, opens the reading tab and retries after failure',async t => {
  const r = await reader(t)
  for (const absolutePath of ['/work/notes.txt','/work/book.pdf.bak','/work/bookpdf','']) {
    const entry = r.slot('sidebar.right.tab.document.actions',{absolutePath}).render()
    assert.equal(entry,null,absolutePath)
  }
  const upper='上/大写.PDF'
  r.files.set(upper,2)
  const upperEntry=r.slot('sidebar.right.tab.document.actions',{absolutePath:'/work/'+upper,hostId:'remote'}).render()
  assert.ok(upperEntry)
  const upperPreview=mount(t,upperEntry.type,upperEntry.props)
  await click(upperPreview.button('阅读'))
  await settle()
  upperPreview.render()
  assert.ok(upperPreview.button('阅读'))
  assert.deepEqual(r.shown,[['main','reading']])
  assert.deepEqual(position(r.m),visible(upper,1))
  const missing = '缺/book.pdf'
  const entry = r.slot('sidebar.right.tab.document.actions',{absolutePath:'/work/'+missing,hostId:'remote'}).render()
  const preview = mount(t,entry.type,entry.props)
  await click(preview.button('阅读'))
  preview.render()
  assert.deepEqual(r.shown,[['main','reading']])
  assert.deepEqual(position(r.m),visible(upper,1))
  assert.equal(preview.named('重试').props.title,'重试')
  r.files.set(missing,3)
  await click(preview.named('重试'))
  await settle()
  preview.render()
  assert.ok(preview.button('阅读'))
  assert.deepEqual(r.shown,[['main','reading'],['main','reading']])
  assert.deepEqual(position(r.m),visible(missing,1))
  assert.deepEqual(r.requests.filter(x=>x.action==='load').map(x=>x.path),['/work/'+upper,'/work/'+missing,'/work/'+missing])
  assert.deepEqual(r.requests.filter(x=>x.action==='view').map(x=>[x.path,x.page]),[[upper,1],[missing,1]])
})

test('P26 bookmark panel reloads per PDF, keeps marks scoped and updates the active marker on open',async t => {
  const r = await reader(t)
  const {m,ui} = r
  await m.open(A,undefined,5)
  r.insert('a')()
  await m.run({action:'bookmark_add',title:'甲书签'},m.snapshot())
  await m.open(B,undefined,2)
  assert.equal(ui.named('书签').props['data-marked'],false)
  click(ui.named('书签'))
  await settle()
  assert.match(content(ui.render()),/暂无书签/)
  assert.deepEqual(ui.all(n=>n.props['data-mark']),[])
  await m.run({action:'bookmark_add',title:'乙书签'},m.snapshot())
  assert.deepEqual(ui.all(n=>n.props['data-mark']).map(content),['乙书签 · 第 2 页'])
  assert.equal(ui.named('书签').props['data-marked'],true)
  await m.open(A,undefined,10)
  assert.equal(ui.named('书签').props['data-marked'],false)
  click(ui.named('书签'))
  await settle()
  assert.deepEqual(ui.all(n=>n.props['data-mark']).map(content),['甲书签 · 第 5 页'])
  assert.equal(ui.named('书签').props['data-marked'],false)
  await click(ui.named('甲书签 · 第 5 页'))
  await settle()
  assert.deepEqual(position(m),visible(A,5))
  assert.equal(ui.named('书签').props['data-marked'],true)
  assert.equal(ui.named('甲书签 · 第 5 页').props['aria-current'],'page')
  assert.equal(m.snapshot().panel,'bookmarks')
  assert.deepEqual(r.saved().map(x=>[x.path,x.page,x.title]),[[A,5,'甲书签'],[B,2,'乙书签']])
})

test('R03 pages keeps the painted frame, sync state and message positions on success and extraction failure',async t => {
  const r = await reader(t)
  await r.m.open(A,undefined,10)
  r.insert('speech')()
  await r.m.locate(30)
  const draws=r.draws.length
  const state=()=>{
    const s=r.m.snapshot(),f=r.m.frame()
    return {path:s.path,page:s.page,total:s.total,version:s.version,visible:s.visible,
      zoom:s.zoom,fit:s.fit,viewRevision:s.viewRevision,
      framePage:f.page,framePath:f.doc.path,frameDoc:f.doc===r.m.doc()}
  }
  const original=state()
  assert.deepEqual({path:original.path,page:original.page,framePage:original.framePage,framePath:original.framePath},
    {path:A,page:30,framePage:30,framePath:A})
  const views=()=>r.requests.filter(x=>x.action==='view').length
  const syncs=views()
  for (const [args,page] of [
    [{action:'pages'},10],[{action:'pages',relative:-1},9],
    [{action:'pages',page:42},42],[{action:'pages',page:12,messageIndex:1},12],
  ]) {
    assert.deepEqual(await r.execute(args),{path:A,page,text:A+'#'+page})
    assert.deepEqual(state(),original)
    assert.equal(r.draws.length,draws)
    assert.equal(views(),syncs)
    assert.deepEqual(positions(r),[{path:A,page:10}])
  }
  r.extract=()=>{throw Error('private extraction failure')}
  const failed=await r.execute({action:'pages',relative:1})
  assert.equal(failed.error,'private extraction failure')
  assert.equal(failed.text,undefined)
  assert.deepEqual(state(),original)
  assert.equal(r.draws.length,draws)
  assert.equal(views(),syncs)
  assert.deepEqual(positions(r),[{path:A,page:10}])
  r.extract=undefined
  assert.deepEqual(await r.execute({action:'pages'}),{path:A,page:10,text:A+'#10'})
  assert.deepEqual(state(),original)
  assert.equal(r.m.snapshot().page,30)
})

// Pause one transport boundary without changing the payload or tool order.
function holdRequest(action,afterResponse=false) {
  const fetch = globalThis.fetch, held = Promise.withResolvers(), resume = Promise.withResolvers()
  let matched = false
  globalThis.fetch = async (url,options) => {
    const data = JSON.parse(options.body)
    if (data.action !== action || matched) return fetch(url,options)
    matched = true
    const response = afterResponse && await fetch(url,options)
    held.resolve(data)
    await resume.promise
    return response || fetch(url,options)
  }
  return {held:held.promise,release:resume.resolve}
}

for (const [stage,args,page] of [
  ['poll',{action:'pages'},12], ['claim',{action:'pages',relative:-1},11],
  ['poll',{action:'bookmark_add',title:'speech'},12], ['claim',{action:'navigate',relative:1},13]
]) test('R1 '+args.action+' targets '+page+' when view arrives during '+stage,async t => {
  const r = await reader(t)
  await r.m.open(A,undefined,10)
  const sync = holdRequest('view'), delivery = holdRequest(stage,true)
  const flip = r.m.locate(12)
  await sync.held
  assert.deepEqual(position(r.m),visible(A,12))
  r.insert('at12')()
  const first = r.execute(args)
  await delivery.held
  sync.release()
  await flip
  const beforeRun = positions(r)
  delivery.release()
  const result = await first
  assert.deepEqual(beforeRun,[{path:A,page:12}])
  if (args.action === 'pages') assert.deepEqual(result,{path:A,page,text:A+'#'+page})
  if (args.action === 'bookmark_add') {
    assert.equal(result.bookmark.page,page)
    assert.deepEqual(r.saved().map(b => [b.path,b.page]),[[A,page]])
  }
  const shown = args.action === 'navigate' ? 13 : 12
  if (args.action === 'navigate') assert.deepEqual(result,{path:A,page:shown})
  assert.deepEqual(position(r.m),visible(A,shown))
  assert.deepEqual(positions(r),[{path:A,page:shown}])
})

test('R1 a delayed view belongs only to the message sent after paint, even after takeover',async t => {
  const r = await reader(t)
  await r.m.open(A,undefined,10)
  const earlier = r.insert('at10')
  const sync = holdRequest('view'), delivery = holdRequest('claim',true)
  const flip = r.m.locate(12)
  await sync.held
  const later = r.insert('at12')
  earlier(); later()
  const first = r.execute({action:'navigate',relative:1,messageIndex:2})
  await delivery.held
  const manual = r.m.locate(20)
  await settle()
  sync.release()
  await Promise.all([flip,manual])
  delivery.release()
  assert.match((await first).error,/pages\(page=13\)/)
  assert.deepEqual(positions(r),[{path:A,page:10},{path:A,page:12}])
  assert.equal((await r.execute({action:'pages',messageIndex:1})).text,A+'#10')
  assert.equal((await r.execute({action:'pages',page:4,messageIndex:2})).text,A+'#4')
  assert.deepEqual(position(r.m),visible(A,20))
})

test('R1 sending while a painted view is in flight supplies the first prompt without waiting',async t => {
  const r = await reader(t), input = draft(r)
  await r.m.open(A,undefined,10)
  const sync = holdRequest('view')
  const flip = r.m.locate(12)
  await sync.held
  input.phase = 'sending'
  input.actions.render()
  await settle()
  r.insert('at12')()
  const firstPrompt = positions(r)
  sync.release()
  await flip
  assert.deepEqual(firstPrompt,[{path:A,page:12}])
  assert.deepEqual(input.sent,[])
})

for (const action of ['open','navigate']) test('R2 sidebar hiding before CSS settles blocks late '+action,async t => {
  const r = await reader(t)
  await r.m.open(A,undefined,9)
  let hidden = false, notify
  replaceGlobal(t,'ResizeObserver',class { observe(){} disconnect(){} })
  replaceGlobal(t,'MutationObserver',class { constructor(fn){notify=fn} observe(){} disconnect(){} })
  const effects = [], ui = r.slot('sidebar.right.pane.tab',{},effects)
  const sidebar = {}
  ui.render().props.ref.current = {clientWidth:800,clientHeight:740,getClientRects:() => [{}],
    checkVisibility:() => true,parentElement:sidebar,
    closest:selector => hidden && selector === '[data-sidebar-right-panel][aria-hidden="true"]' ? sidebar : null}
  effects.push('passive')
  ui.render()
  r.insert('before')()
  const delivery = holdRequest('poll',true)
  const first = r.execute(action === 'open' ? {action,path:B,page:5} : {action,relative:1})
  await delivery.held
  hidden = true
  notify()
  await settle()
  delivery.release()
  const result = await first
  assert.ok(result.error)
  assert.equal(r.m.snapshot().visible,false)
  r.insert('hidden',2)()
  assert.equal(r.context(),'')
  hidden = false
  notify()
  await settle()
  assert.deepEqual(position(r.m),visible(A,9))
  hidden = true
  notify()
  await settle()
  r.insert('reopen',3)()
  assert.deepEqual(await r.execute({action:'open',path:B,page:5}),{path:B,page:5})
  assert.deepEqual(position(r.m),visible(B,5))
})

test('R2 collapsing the sidebar suppresses context but preserves a delegated read until tab close',async t => {
  const r = await reader(t)
  await r.m.open(A,undefined,9)
  r.insert('before')()
  const delivery = holdRequest('poll',true)
  const read = r.execute({action:'pages'})
  await delivery.held
  await r.m.panelVisibility(false)
  assert.equal(r.context(),'')
  delivery.release()
  assert.deepEqual(await read,{path:A,page:9,text:A+'#9'})
  assert.equal(r.m.snapshot().visible,false)
  await r.m.close()
  await r.m.reveal()
  assert.ok((await r.execute({action:'pages'})).error)
  assert.deepEqual(position(r.m),visible(A,9))
})

test('R1 submission echo picks the painted page at send across two quick turns and a later takeover',async t => {
  const r = await reader(t)
  await r.m.open(A,undefined,10)
  const sync = holdRequest('view')
  const first = r.m.locate(12)
  await sync.held
  const second = r.m.locate(14)
  await settle()
  assert.deepEqual(position(r.m),visible(A,14))
  const time = r.m.snapshot().displayedAt
  const third = r.m.locate(20)
  await settle()
  assert.deepEqual(position(r.m),visible(A,20))
  const pendingSubmissions = [{requestId:'at14',time,text:'private',attachments:[{}]}]
  const entry = r.slot('conversation.session.header.actions',{useSession:select => select({pendingSubmissions})})
  const observer = entry.render()
  if (observer) mount(t,observer.type,observer.props,['layout'])
  await settle()
  const snapshots = r.requests.filter(d => d.action === 'submission')
  sync.release()
  await Promise.all([first,second,third])
  assert.deepEqual(snapshots.map(d => [d.sessionId,d.requestId,d.path,d.page]),[['main','at14',A,14]])
  assert.doesNotMatch(JSON.stringify(snapshots),/private|attachments|total/)
  assert.deepEqual(position(r.m),visible(A,20))
})

for (const [stage,takeover] of [
  ['poll','switch'], ['claim','close'], ['claim','refold']
]) test('R2 open from collapsed sidebar loses to '+takeover+' during '+stage, async t => {
  const r = await reader(t)
  await r.m.open(A,undefined,9)
  await r.m.panelVisibility(false)
  r.insert('open')()
  assert.equal(r.context(),'')
  const delivery = holdRequest(stage,true)
  const pending = r.execute({action:'open',path:takeover === 'switch' ? A : B,page:5})
  await delivery.held
  await r.m.panelVisibility(true)
  if (takeover === 'switch') await r.m.open(B)
  if (takeover === 'close') await r.m.close()
  if (takeover === 'refold') await r.m.panelVisibility(false)
  const before = position(r.m), frame = r.m.frame(), count = r.draws.length
  assert.deepEqual(before,takeover === 'switch' ? visible(B,1) : [A,9,A,9,false])
  delivery.release()
  const result = await pending
  assert.deepEqual(position(r.m),before)
  assert.ok(result.error)
  assert.equal(r.m.frame(),frame)
  assert.equal(r.draws.length,count)
  assert.equal(r.context(),'')
  if (takeover !== 'switch') {
    await r.m.panelVisibility(true)
    assert.deepEqual(position(r.m),visible(A,9))
  }
})

test('R2 fresh open while collapsed still honors explicit pages and updates this delegation', async t => {
  const r = await reader(t)
  await r.m.open(A,undefined,9)
  await r.m.panelVisibility(false)
  r.insert('fresh')()
  assert.equal(r.context(),'')
  assert.deepEqual(await r.execute({action:'open',path:B,page:5}),{path:B,page:5})
  assert.deepEqual(await r.execute({action:'pages'}),{path:B,page:5,text:B+'#5'})
  assert.deepEqual(await r.execute({action:'pages',page:4}),{path:B,page:4,text:B+'#4'})
  assert.deepEqual(position(r.m),visible(B,5))
})

test('R2 collapse retains an earlier delegated page and explicit read without moving the view', async t => {
  const r = await reader(t)
  await r.m.open(A,undefined,9)
  r.insert('prior')()
  await r.m.locate(12)
  await r.m.panelVisibility(false)
  assert.equal(r.context(),'')
  assert.deepEqual(await r.execute({action:'pages'}),{path:A,page:9,text:A+'#9'})
  assert.deepEqual(await r.execute({action:'pages',page:4}),{path:A,page:4,text:A+'#4'})
  assert.deepEqual(position(r.m),[A,12,A,12,false])
  await r.m.panelVisibility(true)
  assert.deepEqual(position(r.m),visible(A,12))
})

test('R2 a second collapse before tool creation supersedes a queued hidden open', async t => {
  const r = await reader(t)
  await r.m.open(A,undefined,9)
  await r.m.panelVisibility(false)
  const claim = r.insert('queued')
  await r.m.panelVisibility(true)
  await r.m.panelVisibility(false)
  claim()
  const result = await r.execute({action:'open',path:B,page:5})
  assert.deepEqual(position(r.m),[A,9,A,9,false])
  assert.ok(result.error)
  assert.equal(r.context(),'')
})

test('R2 submission reports an outstanding collapse without a page, never a closed tab', async t => {
  const r = await reader(t)
  await r.m.open(A,undefined,9)
  for (const collapsed of [true,false]) {
    const gate = holdRequest('view')
    const hiding = collapsed ? r.m.panelVisibility(false) : r.m.close()
    const view = await gate.held
    const pendingSubmissions = [{requestId:collapsed ? 'hidden' : 'closed',time:view.displayedAt}]
    const entry = r.slot('conversation.session.header.actions',{useSession:select => select({pendingSubmissions})})
    const observer = entry.render()
    mount(t,observer.type,observer.props,['layout'])
    await settle()
    const snapshots = r.requests.filter(d => d.action === 'submission')
    gate.release()
    await hiding
    assert.equal(snapshots.length,1)
    const [snapshot] = snapshots
    assert.equal(snapshot.requestId,'hidden')
    assert.equal(snapshot.visible,false)
    assert.equal(snapshot.collapsed,true)
    assert.ok(!('page' in snapshot) && !('total' in snapshot))
    if (collapsed) {
      assert.equal(snapshot.viewRevision,view.viewRevision)
      await r.m.panelVisibility(true)
    }
  }
})

for (const [state,hidden,offline] of [['saved',false,false],['failed collapse',true,true]])
test('R1/R2 send retains the confirmed '+state+' frame until the accepted echo',async t => {
  const r = await reader(t), input = draft(r)
  await r.m.open(A,undefined,hidden ? 9 : 10)
  r.offline = offline
  const paint = hidden ? r.m.panelVisibility(false) : r.m.locate(12)
  if (r.offline) await assert.rejects(paint,/同步失败/)
  else await paint
  const sent = r.m.snapshot()
  assert.equal(sent.visible,!hidden)
  assert.equal(r.m.frame().page,hidden ? 9 : 12)
  assert.equal(sent.syncStatus,r.offline ? 'error' : 'saved')
  const time = performance.timeOrigin+performance.now()
  input.phase = 'sending'
  input.actions.render()
  r.offline = false
  if (hidden) await r.m.panelVisibility(true)
  await r.m.locate(20)
  input.phase = 'plain'
  input.actions.render()
  const pendingSubmissions = [{requestId:'speech',time,text:'draft text',attachments:[{}]}]
  const observer = r.slot('conversation.session.header.actions',{useSession:select => select({pendingSubmissions})}).render()
  const echo = mount(t,observer.type,observer.props,['layout'])
  echo.render()
  await settle()
  const snapshots = r.requests.filter(d => d.action === 'submission')
  assert.deepEqual(snapshots.map(d => [d.requestId,d.time,d.path,d.viewRevision,d.page,d.collapsed]),
    [['speech',time,A,sent.viewRevision,hidden ? undefined : 12,hidden ? true : undefined]])
  assert.doesNotMatch(JSON.stringify(snapshots),/draft text|attachments|total/)
  assert.deepEqual(position(r.m),visible(A,20))
  assert.deepEqual(input.sent,[])
})

test('R1/R2 send discards a failed attempt and excludes a stale echo from a later paint',async t => {
  const r = await reader(t), input = draft(r)
  await r.m.open(A,undefined,12)
  const missed = performance.timeOrigin+performance.now()
  input.phase = 'sending'
  input.actions.render()
  input.phase = 'plain'
  input.actions.render()
  await r.m.locate(14)
  const time = performance.timeOrigin+performance.now()
  input.phase = 'sending'
  input.actions.render()
  await r.m.locate(20)
  const pendingSubmissions = [{requestId:'old',time:missed},{requestId:'new',time}]
  const observer = r.slot('conversation.session.header.actions',{useSession:select => select({pendingSubmissions})}).render()
  mount(t,observer.type,observer.props,['layout'])
  await settle()
  assert.deepEqual(r.requests.filter(d => d.action === 'submission').map(d => [d.requestId,d.page]),[['new',14]])
  assert.deepEqual(position(r.m),visible(A,20))
})

test('P27 page bounds reject invalid reads and explicit jumps while relative navigation clamps at both ends',async t => {
  const r = await reader(t)
  await r.m.open(A,undefined,10)
  r.insert('at10')()
  const viewCount = () => r.requests.filter(x => x.action === 'view').length
  const viewState = () => ({
    position: position(r.m), frame: r.m.frame(), revision: r.m.snapshot().viewRevision,
    draws: r.draws.length, views: viewCount(), positions: positions(r)
  })
  const read = args => r.execute({action:'pages',...args})
  const jump = args => r.execute({action:'navigate',...args})
  const initial = viewState()
  for (const [args,page] of [
    [{},10],[{page:1},1],[{page:100},100],[{relative:-9},1],[{relative:90},100]
  ]) {
    const reads = r.reads.length
    assert.deepEqual(await read(args),{path:A,page,text:A+'#'+page},JSON.stringify(args))
    assert.equal(r.reads.length,reads+1)
    assert.deepEqual(viewState(),initial,JSON.stringify(args))
  }
  const readsBeforeErrors = r.reads.length
  for (const [args,error] of [
    [{relative:-10},'前面没有更多页了。'],[{relative:91},'后面没有更多页了。'],
    [{page:0},'这一页不存在。'],[{page:101},'这一页不存在。'],
    [{page:1.5},'请指定有效的文件页序。'],[{relative:0.5},'relative 必须是整数。'],
    [{page:1,relative:1},'page 和 relative 不能同时指定。']
  ]) {
    assert.deepEqual(await read(args),{error},JSON.stringify(args))
    assert.deepEqual(viewState(),initial,JSON.stringify(args))
  }
  for (const [args,error] of [
    [{},'请指定要前往的文件页序。'],[{page:0},'这一页不存在。'],[{page:101},'这一页不存在。'],
    [{page:2.5},'请指定有效的文件页序。'],[{page:1,relative:1},'page 和 relative 不能同时指定。']
  ]) {
    assert.deepEqual(await jump(args),{error},JSON.stringify(args))
    assert.deepEqual(viewState(),initial,JSON.stringify(args))
  }
  assert.equal(r.reads.length,readsBeforeErrors)
  assert.deepEqual(await jump({relative:91}),{path:A,page:100})
  assert.deepEqual(position(r.m),visible(A,100))
  assert.equal(r.m.frame().page,100)
  assert.ok(r.m.snapshot().viewRevision > initial.revision)
  assert.equal(viewCount(),initial.views+1)
  assert.equal(r.reads.length,readsBeforeErrors)
  assert.deepEqual(positions(r),[{path:A,page:100}])
  assert.deepEqual(r.draws.at(-1),[A,100])
  r.insert('at100')()
  const at100 = viewState()
  assert.deepEqual(positions(r),[{path:A,page:100},{path:A,page:100}])
  for (const [args,page] of [
    [{messageIndex:1,page:1},1],[{messageIndex:2,page:100},100],
    [{messageIndex:2,relative:0},100],[{messageIndex:2},100]
  ]) {
    const reads = r.reads.length
    assert.deepEqual(await read(args),{path:A,page,text:A+'#'+page},JSON.stringify(args))
    assert.equal(r.reads.length,reads+1)
    assert.deepEqual(viewState(),at100,JSON.stringify(args))
  }
  const readsAtEnd = r.reads.length
  for (const [args,error] of [
    [{messageIndex:2,relative:1},'后面没有更多页了。'],
    [{messageIndex:1,relative:91},'后面没有更多页了。'],
    [{messageIndex:2,page:101},'这一页不存在。'],
    [{messageIndex:2,page:0},'这一页不存在。']
  ]) {
    assert.deepEqual(await read(args),{error},JSON.stringify(args))
    assert.deepEqual(viewState(),at100,JSON.stringify(args))
  }
  assert.equal(r.reads.length,readsAtEnd)
  assert.deepEqual(await jump({messageIndex:2,relative:1}),{path:A,page:100})
  assert.deepEqual(position(r.m),visible(A,100))
  assert.equal(r.m.frame().page,100)
  assert.ok(r.m.snapshot().viewRevision > at100.revision)
  const end = viewState()
  assert.equal(end.views,at100.views+1)
  assert.equal(end.draws,at100.draws+1)
  assert.deepEqual(end.positions,[{path:A,page:100},{path:A,page:100}])
  assert.deepEqual(await jump({messageIndex:2,page:3}),{path:A,page:3})
  assert.deepEqual(position(r.m),visible(A,3))
  assert.deepEqual(positions(r),[{path:A,page:100},{path:A,page:3}])
  r.insert('at3')()
  const at3 = viewState()
  assert.deepEqual(positions(r),[{path:A,page:100},{path:A,page:3},{path:A,page:3}])
  assert.deepEqual(await read({messageIndex:3,relative:-5}),{error:'前面没有更多页了。'})
  assert.deepEqual(viewState(),at3)
  assert.deepEqual(await jump({messageIndex:3,relative:-5}),{path:A,page:1})
  assert.deepEqual(position(r.m),visible(A,1))
  assert.deepEqual(positions(r),[{path:A,page:100},{path:A,page:3},{path:A,page:1}])
  const first = viewState()
  assert.equal(first.views,at3.views+1)
  assert.equal(first.draws,at3.draws+1)
  const readsAtFirst = r.reads.length
  assert.deepEqual(await read({messageIndex:3,relative:-1}),{error:'前面没有更多页了。'})
  assert.deepEqual(await read({messageIndex:3,page:101}),{error:'这一页不存在。'})
  assert.deepEqual(await read({messageIndex:3,page:100}),{path:A,page:100,text:A+'#100'})
  assert.deepEqual(viewState(),first)
  assert.equal(r.reads.length,readsAtFirst+1)
  assert.deepEqual(await jump({messageIndex:3,page:0}),{error:'这一页不存在。'})
  assert.deepEqual(await jump({messageIndex:3,relative:-1}),{path:A,page:1})
  assert.deepEqual(position(r.m),visible(A,1))
  assert.deepEqual(positions(r),[{path:A,page:100},{path:A,page:3},{path:A,page:1}])
  const repeated = viewState()
  assert.equal(repeated.views,first.views+1)
  assert.equal(repeated.draws,first.draws+1)
})

test('P28 stale extraction after a manual turn returns its original turn page while keeping the current view',async t => {
  const r = await reader(t)
  await r.m.open(A,undefined,10)
  r.insert('first')()
  assert.deepEqual(await r.execute({action:'pages',page:7}),{path:A,page:7,text:A+'#7'})
  assert.deepEqual(position(r.m),visible(A,10))
  await r.m.locate(20)
  r.insert('second')()
  assert.deepEqual(await r.execute({action:'pages',messageIndex:2}),{path:A,page:20,text:A+'#20'})
  assert.deepEqual(await r.execute({action:'pages',messageIndex:1}),{path:A,page:10,text:A+'#10'})
  assert.deepEqual(position(r.m),visible(A,20))
  assert.deepEqual(positions(r),[{path:A,page:10},{path:A,page:20}])
  const gate = Promise.withResolvers()
  r.extract = () => gate.promise
  const pending = r.execute({action:'pages',page:5,messageIndex:2})
  await settle()
  assert.deepEqual(r.reads,[[A,7],[A,20],[A,10],[A,5]])
  await r.m.locate(30)
  r.insert('third')()
  const state = () => ({
    position: position(r.m), frame: r.m.frame(), revision: r.m.snapshot().viewRevision,
    draws: r.draws.length, views: r.requests.filter(x => x.action === 'view').length,
    reads: r.reads.length, positions: positions(r)
  })
  const view = state()
  assert.deepEqual(view.position,visible(A,30))
  gate.resolve()
  assert.deepEqual(await pending,{path:A,page:5,text:A+'#5'})
  assert.deepEqual(state(),view)
  r.extract = undefined
  assert.deepEqual(await r.execute({action:'pages',messageIndex:1}),{path:A,page:10,text:A+'#10'})
  assert.deepEqual(await r.execute({action:'pages',messageIndex:2}),{path:A,page:20,text:A+'#20'})
  assert.deepEqual(await r.execute({action:'pages',messageIndex:3}),{path:A,page:30,text:A+'#30'})
  assert.deepEqual(position(r.m),visible(A,30))
  assert.deepEqual(positions(r),[{path:A,page:10},{path:A,page:20},{path:A,page:30}])
})
