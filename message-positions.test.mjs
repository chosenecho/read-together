import test from 'node:test'
import assert from 'node:assert/strict'
import {createMessagePositions} from './message-positions.mjs'

const view=(path,page,extra={})=>({path,page,visible:true,version:path+'v',...extra})
const event=(id,extra={})=>({sessionId:'s',message:{id},...extra})
function claimed(p,id,turn=1) {
 p.claimed(event(id,{turn}))
}

test('inserted position survives manual page turns and is published only after claim',()=>{
 const p=createMessagePositions()
 assert.equal(p.inserted(event('a'),view('a.pdf',3)),true)
 p.observeView('s',view('a.pdf',7))
 assert.deepEqual(p.context('s'),[])
 claimed(p,'a')
 assert.deepEqual(p.context('s'),[{path:'a.pdf',page:3}])
 assert.deepEqual({...p.source('s')},{messageId:'a',path:'a.pdf',page:3,version:'a.pdfv'})
})

test('individual claimed events accumulate in order and keep separate positions',()=>{
 const p=createMessagePositions()
 p.inserted(event('a'),view('a.pdf',2))
 p.inserted(event('b'),view('a.pdf',8))
 claimed(p,'a',4);claimed(p,'b',4)
 assert.deepEqual(p.context('s'),[{path:'a.pdf',page:2},{path:'a.pdf',page:8}])
 assert.equal(p.source('s'),null,'multiple locations require an internal source')
 assert.deepEqual({...p.source('s','b')},{messageId:'b',path:'a.pdf',page:8,version:'a.pdfv'})
})

test('a successful position updates only its message',()=>{
 const p=createMessagePositions()
 p.inserted(event('a'),view('a.pdf',2))
 p.inserted(event('b'),view('a.pdf',8))
 claimed(p,'a',4);claimed(p,'b',4)
 const source=p.source('s','a')
 assert.equal(p.commit(source,view('a.pdf',4)),true)
 assert.deepEqual(p.context('s'),[{path:'a.pdf',page:4},{path:'a.pdf',page:8}])
})

test('closing or switching invalidates queued and active old positions',()=>{
 const p=createMessagePositions()
 p.inserted(event('old'),view('a.pdf',2))
 p.inserted(event('claimed'),view('a.pdf',3))
 claimed(p,'claimed');p.inserted(event('queued'),view('a.pdf',4))
 p.observeView('s',view('b.pdf',1))
 assert.deepEqual(p.context('s'),[])
 assert.equal(p.source('s','claimed'),null)
 assert.equal(p.commit(null,view('b.pdf',1)),false)
 claimed(p,'old',2);claimed(p,'queued',2)
 assert.deepEqual(p.context('s'),[])
})

test('a committed successful AI capture can publish the new view',()=>{
 const p=createMessagePositions()
 p.inserted(event('a'),view('a.pdf',2))
 claimed(p,'a')
 const source=p.source('s')
 p.observeView('s',view('b.pdf',1))
 assert.deepEqual(p.context('s'),[])
 assert.equal(p.commit(source,view('b.pdf',1)),true)
 assert.deepEqual(p.context('s'),[{path:'b.pdf',page:1}])
})

test('new turns retire old context and clear releases state',()=>{
 const p=createMessagePositions()
 p.inserted(event('a'),view('a.pdf',1));claimed(p,'a',1)
 p.inserted(event('b'),view('a.pdf',5));claimed(p,'b',2)
 assert.deepEqual(p.context('s'),[{path:'a.pdf',page:5}])
 p.clear('s')
 assert.deepEqual(p.size(),{pending:0,sessions:0})
})

test('an initial open keeps message identity before a reader position exists',()=>{
 const p=createMessagePositions()
 assert.equal(p.inserted(event('a')),true)
 claimed(p,'a')
 assert.deepEqual(p.context('s'),[])
 assert.deepEqual(configurableSource(p.source('s')),{messageId:'a'})
 const source=p.source('s')
 p.observeView('s',view('a.pdf',2))
 assert.equal(p.commit(source,view('a.pdf',2)),true)
 assert.deepEqual(p.context('s'),[{path:'a.pdf',page:2}])
})

function configurableSource(source) {
 return {...source}
}
