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

for(const early of [false,true])test('R1/R2 restored paint binds just the '+(early?'claimed':'queued')+' message before delayed reveal',async()=>{
 const p=createMessagePositions(),now=()=>performance.timeOrigin+performance.now()
 const a=view('a.pdf',9,{viewRevision:1,displayedAt:now()})
 p.observeView('s',a)
 p.inserted(event('one'),a)
 await new Promise(setImmediate)
 const hidden={...a,visible:false,collapsed:true,viewRevision:2,displayedAt:now()}
 p.observeView('s',hidden)
 const reveal={...a,viewRevision:3,displayedAt:now()}
 const paint={...a,page:12,viewRevision:4,displayedAt:now(),requestId:'second',time:now()}
 p.inserted(event('two',{message:{id:'two',source:{rpcId:'second'}}}),hidden)
 const claim=()=>{claimed(p,'one');claimed(p,'two')}
 if(early)claim()
 p.bindSubmission('s',paint)
 assert.deepEqual(p.context('s'),[])
 p.observeView('s',reveal)
 p.observeView('s',{...a,page:20,viewRevision:5,displayedAt:now()})
 if(!early)claim()
 assert.deepEqual(p.context('s'),[{path:'a.pdf',page:9},{path:'a.pdf',page:12}])
 assert.equal(p.sourceAt('s',2).viewRevision,4)
 assert.equal(p.bindSubmission('s',{...paint,page:14,viewRevision:6}),false)
})

test('R1/R2 a collapsed message rejects stale, unrelated and retired visible snapshots',()=>{
 const p=createMessagePositions(),at=Date.now()-1000
 const hidden=view('a.pdf',9,{visible:false,collapsed:true,viewRevision:4,displayedAt:at})
 p.observeView('s',hidden)
 p.inserted(event('two',{message:{id:'two',source:{rpcId:'second'}}}),hidden)
 claimed(p,'two')
 const newer=view('a.pdf',12,{viewRevision:6,displayedAt:at+2,time:at+3,requestId:'second'})
 for(const bad of [{version:'old'},{path:'b.pdf'},{requestId:'other'},{viewRevision:4},
                   {displayedAt:at-1},{displayedAt:at+4},{visible:false,collapsed:true}]){
  assert.equal(p.bindSubmission('s',{...newer,...bad}),false)
 }
 assert.equal(p.source('s').collapsedRevision,4)
 p.observeView('s',{...hidden,viewRevision:7,displayedAt:Date.now()+100})
 assert.equal(p.bindSubmission('s',newer),false)
 assert.equal(p.source('s').page,undefined)
 p.observeView('s',{...hidden,collapsed:false,viewRevision:8,displayedAt:Date.now()+200})
 assert.equal(p.bindSubmission('s',newer),false)
 assert.equal(p.source('s'),null)
})

test('R1/R2 send binds the right revision per message without rolling back a committed turn',()=>{
 const p=createMessagePositions(),at=Date.now()-1000
 const frame=(page,rev)=>view('a.pdf',page,{displayedAt:at+rev*10,viewRevision:rev})
 const insert=(id,rpcId)=>{
  p.inserted(event(id,{message:{id,source:{rpcId}}}),frame(20,4))
  claimed(p,id)
 }
 p.observeView('s',frame(12,1))
 p.observeView('s',frame(12,2))
 p.observeView('s',frame(14,3))
 p.observeView('s',frame(20,4))
 insert('one','r1')
 insert('two','r2')
 insert('three','r3')
 const a={...frame(12,2),time:at+25,requestId:'r1'}
 assert.equal(p.bindSubmission('other',a),false)
 for(const bad of [{requestId:'absent'},{version:'old'},{path:'b.pdf'},{time:at+45},{time:at+15}]){
  assert.equal(p.bindSubmission('s',{...a,...bad}),false)
 }
 assert.equal(p.bindSubmission('s',{...frame(14,3),time:at+35,requestId:'r2'}),true)
 assert.equal(p.bindSubmission('s',a),true)
 assert.equal(p.bindSubmission('s',{...a,...frame(12,1)}),false)
 assert.equal(p.source('s','one').viewRevision,2)
 assert.equal(p.commit(p.source('s','three'),frame(21,5)),true)
 assert.equal(p.bindSubmission('s',{...a,requestId:'r3'}),false)
 assert.deepEqual(p.context('s').map(x=>x.page),[12,14,21])
})
