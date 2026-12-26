import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp, mkdir, writeFile, readFile, readdir, stat, rm} from 'node:fs/promises'
import {join,resolve,sep} from 'node:path'
import {tmpdir} from 'node:os'
import {createHost,postAction} from './host-fixture.mjs'
import {localScope} from './workspace.mjs'
import {draft,select} from './product/draft.mjs'
import {reader,A} from './product/reader.mjs'
import {readPDF} from '../core.mjs'
import {bookmarkAction} from '../bookmarks.mjs'

test('alpha.2 rejects remote, ambiguous, stale and malformed scopes before any local file access',async()=>{
  const local=localScope('s').roots[0], remote={host:{kind:'exec-host',id:'server'},rootDir:'/work'}
  const invalid=[[],[remote],[remote,local],[local,remote],[local,{...local,rootDir:'/other'}],
    [{}],[{rootDir:'/work'}],[{host:{},rootDir:'/work'}],
    ...[undefined,'','relative','C:work','\\work','/work\0bad',1].map(rootDir=>[{...local,rootDir}])]
  const scopes=[{sessionId:'s'},localScope('wrong'),...invalid.map(roots=>({sessionId:'s',roots}))]
  let calls=0
  for(const scope of scopes){
    const ctx={workspaceFiles:{scopeOf:async()=>({...scope,workspaceRoot:'/work'})},
      fs:{resolve(){calls++;throw Error('unexpected local access')}}}
    const {handler}=createHost(ctx)
    const path='book.pdf',view={path,page:1,total:3},args={action:'bookmark_add'}
    for(const action of ['list','load','bookmark']){
      const {json}=await postAction(handler,'s',action,{path,view,args})
      assert.match(json.error,/本机工作区/)
    }
    await assert.rejects(readPDF(ctx,'s',path),/本机工作区/)
    await assert.rejects(bookmarkAction(ctx,'s',args,view),/本机工作区/)
  }
  assert.equal(calls,0)
})

test('alpha.2 lists and reads the bound PDF and preserves existing on-disk bookmarks across sessions',async t=>{
  const home=await mkdtemp(join(tmpdir(),'reading-'))
  t.after(()=>rm(home,{recursive:true,force:true}))
  const root=join(home,'books'),other=join(home,'other'),store='.dsh-reading-bookmarks.json'
  const path='中文/book.pdf',legacy={path,id:'old',page:1,title:'旧书签',note:'保留'}
  for(const dir of [root,other]){
    await mkdir(join(dir,'中文'),{recursive:true})
    await writeFile(join(dir,path),dir===root?'%PDF-local':'%PDF-other')
    await writeFile(join(dir,store),JSON.stringify([legacy]))
  }
  let lookups=0
  const {handler}=createHost({
    workspaceFiles:{scopeOf:async sid=>{lookups++;return {...localScope(sid,root),workspaceRoot:other}}},
    fs:{
      resolve:(path,{cwd}={})=>resolve(cwd??home,path),
      contains:(dir,file)=>file.startsWith(dir+sep),
      listDir:async dir=>(await readdir(dir,{withFileTypes:true})).map(e=>({
        name:e.name,type:e.isDirectory()?'directory':'file',target:join(dir,e.name)})),
      stat:async file=>{const info=await stat(file);return {type:'file',version:String(info.size),size:info.size}},
      readBytes:file=>readFile(file),
      writeText:async(file,text,intent)=>{
        assert.equal(file,join(root,store))
        assert.deepEqual(intent,{kind:'replaceIfVersion',version:String((await stat(file)).size)})
        await writeFile(file,text)
      }
    }
  })
  const send=async(action,data={},sid='s')=>{
    const before=lookups
    const result=await postAction(handler,sid,action,data)
    assert.equal(lookups,before+1)
    return result
  }
  assert.deepEqual((await send('list')).json.files.map(f=>f.path),[path])
  const loaded=await send('load',{path:join(root,path)})
  assert.equal(loaded.body,'%PDF-local')
  assert.equal(decodeURIComponent(loaded.headers['x-ka-reading-path']),path)
  assert.match((await send('load',{path:join(other,path)})).json.error,/工作区/)
  const view={path,page:2,total:4,version:decodeURIComponent(loaded.headers['x-ka-reading-version'])}
  const added=(await send('bookmark',{view,args:{action:'bookmark_add',title:'新书签'}})).json.bookmark
  assert.equal(added.page,2)
  assert.equal(added.path,path)
  const list=await send('bookmark',{args:{action:'bookmark_list',path}},'next')
  assert.deepEqual(list.json.bookmarks,[legacy,added])
  assert.deepEqual(JSON.parse(await readFile(join(root,store),'utf8')),[legacy,added])
  assert.deepEqual(JSON.parse(await readFile(join(other,store),'utf8')),[legacy])
})

test('alpha.2 document preview offers reading only for local PDFs',async t=>{
  const r=await reader(t)
  const preview=props=>r.slot('sidebar.right.tab.document.actions',{absolutePath:'/work/a.pdf',...props}).render()
  assert.equal(preview({}).props.absolutePath,'/work/a.pdf')
  assert.equal(preview({hostId:'server'}),null)
  assert.equal(preview({absolutePath:'/work/a.txt'}),null)
})

test('alpha.2 native quote spacing keeps translation sources distinct from the claimed message page',async t=>{
  const r=await reader(t)
  await r.m.open(A,undefined,2)
  const d=draft(r,' ')
  select(t,r.m,'第一行\n第二行').actions.translate()
  assert.equal(d.draft,'用户问题\n翻译以下文字：> '+A+' · 第 2 页\n> 第一行\n> 第二行 ')
  assert.equal(d.actions.one(n=>n.type==='menu').props.items.length,1)
  assert.equal(d.sent.length,0)
  await r.m.locate(4)
  const claim=r.insert('translated')
  await r.m.locate(6)
  claim()
  assert.deepEqual(JSON.parse(r.context().split('\n')[1]),[{path:A,page:4}])
  assert.equal((await r.execute({action:'pages'})).text,A+'#4')
  assert.equal(d.quotes[0].summary.detail,'第 2 页')
  assert.equal(r.m.snapshot().page,6)
})
