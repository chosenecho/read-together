import {localScope} from './tests/workspace.mjs'
import assert from 'node:assert/strict'
import {test} from 'node:test'
import {listPDFs,readPDF,relativeName,writePolicy} from './core.mjs'

test('workspace picker lists metadata, sorts by modification time and distinguishes duplicate names',async()=>{
 const root={targetKey:'/work'},visited=[]
 const dir=(name,targetKey='/work/'+name)=>({name,type:'directory',target:{targetKey}})
 const pdf=(name,key,props={})=>({name,type:'file',target:{targetKey:key},size:5,...props})
 const fs={
  resolve:async path=>({targetKey:path}),contains:(_,child)=>child.targetKey.startsWith('/work/')||child.targetKey===root.targetKey,
  async listDir(target){
   visited.push(target.targetKey)
   if(target.targetKey==='/work/locked')throw Error('unreadable')
   if(target.targetKey==='/work/books')return [dir('loop','/work'),pdf('a.PDF','/work/books/a.PDF',{version:'1:2:5:3000000:0'})]
   return [dir('books'),dir('locked'),dir('.git'),dir('node_modules'),dir('alias','/elsewhere'),
    pdf('a.PDF','/work/a.PDF',{mtimeMs:1}),pdf('outside.pdf','/elsewhere/a.pdf'),pdf('notes.txt','/work/notes.txt'),
    pdf('large.pdf','/work/large.pdf',{size:64*1024*1024+1})]
  }
 }
 const {files,skipped}=await listPDFs(fs,'/work','/work/books/a.PDF')
 assert.deepEqual(visited,['/work','/work/books','/work/locked'])
 assert.equal(skipped,1)
 assert.deepEqual(files.map(f=>f.path),['books/a.PDF','a.PDF','large.pdf'])
 assert.equal(files[0].modified,3)
 assert.deepEqual(files.map(f=>f.current),[true,false,false])
 assert.deepEqual(files.map(f=>f.tooLarge),[false,false,true])
})

test('listing reports root failures and honours cancellation',async()=>{
 const fs={resolve:async p=>p,listDir:async()=>{throw Error('unavailable')}}
 await assert.rejects(listPDFs(fs,'/work'),/unavailable/)
 await assert.rejects(listPDFs(fs,'/work','',AbortSignal.abort()),{name:'AbortError'})
})

test('relativeName returns workspace-relative paths and normalizes separators',()=>{
 assert.equal(relativeName('/work','/work/books/a.pdf'),'books/a.pdf')
 assert.equal(relativeName({displayPath:'C:\\work'},{displayPath:'C:\\work\\books\\a.pdf'}),'books/a.pdf')
 assert.equal(relativeName('/work/',{displayPath:'/work/a.pdf'}),'a.pdf')
 assert.throws(()=>relativeName('/work',{displayPath:'/elsewhere/a.pdf'}),/工作区/)
})

test('writePolicy resolves the session sandbox policy when present',()=>{
 const session={id:'s'},policy={kind:'test'}
 assert.equal(writePolicy({sessions:{get:()=>session}},'s'),undefined)
 assert.equal(writePolicy({get:n=>n==='sandboxPolicy'?{resolve:x=>x.session===session?policy:null}:undefined,sessions:{get:id=>id==='s'?session:undefined}},'s'),policy)
 assert.throws(()=>writePolicy({get:()=>({resolve(){}}),sessions:{get:()=>undefined}},'missing'),/会话不可用/)
})

function pdfFixture(entries){
 const root={displayPath:'/work'},files=new Map(Object.entries(entries))
 return {
  resolve:async(p,o)=>{const full=o?.cwd?o.cwd+'/'+p:p;return full==='/work'?root:{displayPath:full}},
  contains:(r,f)=>{const inWork=x=>{const p=String(x.displayPath??x);return p==='/work'||p.startsWith('/work/')};return inWork(r)&&inWork(f)},
  stat:async f=>{const file=files.get(String(f.displayPath??f));return file&&{type:file.type??'file',version:file.version??'v1',size:file.size??Buffer.byteLength(file.bytes??'')}},
  readBytes:async f=>Buffer.from(files.get(String(f.displayPath??f)).bytes)
 }
}

test('readPDF returns binary bytes and version for a workspace PDF',async()=>{
 const ctx={workspaceFiles:{scopeOf:async sid => localScope(sid)},fs:pdfFixture({'/work/book.pdf':{bytes:Buffer.from('%PDF-1.7\nbody'),version:'v1'}})}
 const out=await readPDF(ctx,'s','book.pdf')
 assert.equal(out.version,'v1')
 assert.ok(Buffer.isBuffer(out.data))
 assert.deepEqual(out.data,Buffer.from('%PDF-1.7\nbody'))
})

test('readPDF enforces the workspace boundary and the 64 MiB limit',async()=>{
 const ctx={workspaceFiles:{scopeOf:async sid => localScope(sid)},fs:pdfFixture({'/elsewhere/a.pdf':{bytes:Buffer.from('%PDF-1.7\n')},'/work/large.pdf':{bytes:Buffer.from('%PDF-1.7\n'),size:64*1024*1024+1}})}
 for(const path of ['../secret.pdf','a.txt','/elsewhere/a.pdf','bad\u0000.pdf'])await assert.rejects(readPDF(ctx,'s',path),/PDF/)
 await assert.rejects(readPDF(ctx,'s','large.pdf'),/64 MiB/)
})

test('readPDF rejects non-PDF bytes and files that change while reading',async()=>{
 let reads=0
 const fs=pdfFixture({'/work/bad.pdf':{bytes:Buffer.from('not a pdf')},'/work/book.pdf':{bytes:Buffer.from('%PDF-1.7\n')}})
 const stat=fs.stat;fs.stat=async f=>{const out=await stat(f);if(String(f.displayPath).endsWith('book.pdf')){reads++;return {...out,version:reads===1?'v1':'v2'}}return out}
 const ctx={workspaceFiles:{scopeOf:async sid => localScope(sid)},fs}
 await assert.rejects(readPDF(ctx,'s','bad.pdf'),/PDF 无效或读取时已变化/)
 await assert.rejects(readPDF(ctx,'s','book.pdf'),/PDF 无效或读取时已变化/)
})

test('missing file returns clear error',async()=>{const ctx={workspaceFiles:{scopeOf:async sid => localScope(sid)},fs:pdfFixture({})};await assert.rejects(readPDF(ctx,'s','missing.pdf'),/找不到 PDF/)});

test('readPDF requires a workspace file and accepts the exact 64 MiB limit',async()=>{
 const bytes=Buffer.alloc(64*1024*1024);bytes.write('%PDF-1.7');bytes[bytes.length-1]=42; const fs=pdfFixture({'/work/folder.pdf':{type:'directory',bytes:Buffer.from('%PDF-1.7\n')},'/work/limit.pdf':{bytes,size:bytes.length}})
 const ctx={workspaceFiles:{scopeOf:async sid => localScope(sid)},fs}
 await assert.rejects(readPDF(ctx,'s','folder.pdf'),/PDF/)
 const limited=await readPDF(ctx,'s','limit.pdf')
 assert.equal(limited.data.length,bytes.length); assert.equal(limited.data.at(-1),42)
 const noScope={workspaceFiles:{scopeOf:async()=>null},fs}
 await assert.rejects(readPDF(noScope,'s','limit.pdf'),/PDF/)
})
