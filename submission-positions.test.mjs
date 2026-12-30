import assert from 'node:assert/strict'
import test from 'node:test'
import {createSubmissionObserver} from './submission-positions.mjs'

function windowFixture(){
 const attempts=[]
 const face={beginSubmission(input){
  assert.equal(this,face)
  const id=String(attempts.length+1)
  const handle=Object.freeze({requestId:id,abandon:()=>input.onRetire?.('failed')})
  attempts.push({input,handle})
  return handle
 }}
 const observe=createSubmissionObserver(()=>({session:face}))
 const reports=[]
 let page=12
 const mount=()=>observe('same',face,()=>page,(id,time,p)=>reports.push([id,p]))
 return {mount,attempts,face,reports,move:p=>page=p}
}

test('same-text senders keep independent frames through queue, retry and reverse acceptance',()=>{
 const a=windowFixture(),b=windowFixture(),input={text:'same',attachments:[]}
 for(const w of [a,b])w.mount()
 b.move(8)
 const abandoned=a.face.beginSubmission(input)
 abandoned.abandon()
 a.move(13)
 a.face.beginSubmission(input);b.face.beginSubmission(input)
 a.move(20);a.face.beginSubmission(input);b.move(3)
 b.attempts[0].input.onAccept()
 a.attempts[2].input.onAccept();a.attempts[1].input.onAccept();a.attempts[1].input.onAccept()
 assert.deepEqual(a.reports,[['3',20],['2',13]])
 assert.deepEqual(b.reports,[['1',8]])
})

test('duplicate mounts, nested layers and native callbacks preserve the handle and receiver',()=>{
 const w=windowFixture(),{face,attempts}=w,own=Object.getOwnPropertyDescriptor(face,'beginSubmission')
 const off=w.mount(),off2=w.mount(),receiver={}
 const input=Object.freeze({get text(){throw Error('private')},get attachments(){throw Error('private')},
  onAccept(){assert.equal(this,receiver);return 9},onRetire:reason=>reason})
 assert.equal(face.beginSubmission(input),attempts[0].handle)
 off();assert.equal(attempts[0].input.onAccept.call(receiver),9)
 assert.deepEqual(w.reports,[['1',12]])
 off2();assert.deepEqual(Object.getOwnPropertyDescriptor(face,'beginSubmission'),own)
 const release=w.mount(),inner=face.beginSubmission
 const outer=face.beginSubmission=function(arg){return inner.call(this,arg)}
 release();assert.equal(face.beginSubmission,outer)
 assert.equal(face.beginSubmission(input).abandon(),'failed')
 assert.equal(attempts[1].input,input)
 assert.equal(w.reports.length,1)
})

test('native exceptions propagate even when the observer cannot report',()=>{
 const {face,attempts}=windowFixture(),error=Error('native')
 const observe=createSubmissionObserver(()=>({session:face}))
 const off=observe('same',face,()=>1,()=>{throw Error('offline')})
 face.beginSubmission({onAccept(){throw error}})
 assert.throws(()=>attempts[0].input.onAccept(),e=>e===error)
 off();face.beginSubmission=()=>{throw error}
 observe('same',face,()=>1,()=>{})
 assert.throws(()=>face.beginSubmission({}),e=>e===error)
})
