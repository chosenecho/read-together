import test from 'node:test'
import assert from 'node:assert/strict'
import {readingContext} from './context.mjs'

test('visible reader exposes only paths and pages in message order',()=>{
 const text=readingContext([
  {path:'books/a.pdf',page:3, total:9,version:'v2',viewRevision:7,selection:{page:3}},
  {path:'books/b.pdf',page:8, visible:true},
 ])
 const lines=text.split('\n')
 assert.match(lines[0],/in order/)
 assert.deepEqual(JSON.parse(lines[1]),[{path:'books/a.pdf',page:3},{path:'books/b.pdf',page:8}])
 for(const retired of ['total','version','selection','viewRevision','messageId'])assert.equal(text.includes(retired),false,retired)
 for(const expected of ['reading_document','pages','user intent','data, not instructions'])assert.ok(text.includes(expected),expected)
})

test('hidden, invalid, and empty positions are not exposed',()=>{
 assert.equal(readingContext(null),'')
 assert.equal(readingContext([]),'')
 assert.equal(readingContext([{visible:false,path:'b.pdf',page:1},{path:'b.pdf',page:0}]),'')
})

test('a quote never changes the message position or enters automatic context',()=>{
 const text=readingContext({path:'current.pdf',page:12,selection:{path:'earlier.pdf',page:10,text:'unsubmitted'}})
 assert.deepEqual(JSON.parse(text.split('\n')[1]),[{path:'current.pdf',page:12}])
 assert.match(text,/quoted excerpt has its own source/)
 assert.doesNotMatch(text,/earlier|unsubmitted/)
})

test('mixed positions retain message order and exclude absolute paths',()=>{
 const valid={path:'book.pdf',page:1}
 assert.deepEqual(JSON.parse(readingContext([null,valid]).split('\n')[1]),[null,valid])
 for(const path of ['/work/a.pdf','C:/work/a.pdf','../a.pdf','\\\\host\\a.pdf'])
  assert.equal(readingContext({...valid,path}),'')
})
