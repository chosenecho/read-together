import test from 'node:test'
import assert from 'node:assert/strict'
import {pollReader,runReaderJob} from './delivery.mjs'
import {createReaderModel} from './navigation.mjs'
import {setImmediate as flush} from 'node:timers/promises'

for(const mode of ['deadline','inactive','session','unmount','manual','switch','zoom','blocked poll']){
  test('stalled display confirmation: '+mode,async t=>{
    const clock=t.mock.timers
    clock.enable({apis:['Date','setTimeout','setInterval'],now:10000})
    const stalled=Promise.withResolvers(),next=Promise.withResolvers(),signals=[],views=[]
    const session=new AbortController()
    let active=true
    const reader=createReaderModel({
      load:async path=>({path,doc:{numPages:6}}),
      call:async(action,data,signal)=>{
        if(action==='view')views.push(data.page)
        if(action!=='active')return {}
        if(data.jobId==='next')return next.promise
        signals.push(signal)
        if(signals.length===1||mode==='blocked poll')return stalled.promise
        return {active:mode!=='inactive'}
      }
    })
    await reader.open('a.pdf',undefined,2)
    const run=(id,args,ttl)=>runReaderJob(reader,{id,args,turn:reader.snapshot(),deadline:Date.now()+ttl},
      ()=>active,undefined,id==='old'?session.signal:undefined)
    const args=mode==='manual'?{action:'open',path:'b.pdf',page:3}:{action:'navigate',page:3}
    const result=assert.rejects(run('old',args,mode==='deadline'?100:45000),/取消/)
    await flush()
    assert.equal(signals.length,1)
    if(mode==='manual')await reader.page(5)
    if(mode==='switch')await reader.open('c.pdf',undefined,5)
    if(mode==='zoom')await reader.view({zoom:1.5})
    if(mode==='session')active=false
    if(mode==='unmount')session.abort()
    if(mode==='blocked poll'){
      for(let i=0;i<5;i++){clock.tick(1000);await flush()}
      assert.equal(signals.length,2)
      await reader.page(5)
    }
    if(mode!=='unmount')clock.tick(mode==='deadline'?101:1000)
    await Promise.race([result,flush().then(()=>{throw Error('old job still waiting')})])
    assert.ok(signals.every(signal=>signal.aborted))
    assert.equal(reader.snapshot().loading,false)
    assert.equal(reader.snapshot().pagePending,false)
    assert.equal(reader.snapshot().page,['manual','switch','blocked poll'].includes(mode)?5:2)
    active=true
    const count=signals.length
    const following=run('next',{action:'navigate',page:6},45000)
    await flush()
    stalled.resolve({active:mode!=='unmount'})
    await flush()
    assert.equal(reader.snapshot().pagePending,true)
    next.resolve({active:true})
    assert.equal((await following).page,6)
    clock.tick(50000)
    await flush()
    assert.equal(signals.length,count)
    assert.equal(reader.snapshot().page,6)
    assert.ok(!views.includes(3))
  })
}

test('inactive or empty polls never claim, run or acknowledge', async () => {
  const calls = []
  let runs = 0
  await pollReader(async action => {
    calls.push(action)
    return action === 'poll' ? {id: 'job-1'} : {claimed: true}
  }, () => false, () => { runs++ })
  assert.deepEqual(calls, ['poll'])
  assert.equal(runs, 0)

  calls.length = 0
  await pollReader(async action => {
    calls.push(action)
    return {}
  }, () => true, () => { runs++ })
  assert.deepEqual(calls, ['poll'])
  assert.equal(runs, 0)
})

test('a rejected claim stops the delivery without executing or acknowledging', async () => {
  const calls = []
  let runs = 0
  await pollReader(async (action, data) => {
    calls.push([action, data])
    if (action === 'poll') return {id: 'job-1'}
    if (action === 'claim') return {claimed: false}
    return {ok: true}
  }, () => true, () => { runs++ })
  assert.deepEqual(calls.map(([action]) => action), ['poll', 'claim'])
  assert.equal(runs, 0)
})

test('execute errors are acknowledged once as an error result', async () => {
  const calls = []
  let runs = 0
  await pollReader(async (action, data) => {
    calls.push([action, data])
    if (action === 'poll') return {id: 'job-1'}
    if (action === 'claim') return {claimed: true}
    return {ok: true}
  }, () => true, async job => {
    runs++
    assert.equal(job.id, 'job-1')
    throw Error('没有可提取的文字')
  })
  const claim = calls.find(([action]) => action === 'claim')[1]
  const ack = calls.find(([action]) => action === 'ack')[1]
  assert.equal(runs, 1)
  assert.equal(claim.id, 'job-1')
  assert.ok(claim.token)
  assert.equal(ack.id, 'job-1')
  assert.equal(ack.token, claim.token)
  assert.deepEqual(ack.result, {error: '没有可提取的文字'})
  assert.deepEqual(calls.map(([action]) => action), ['poll', 'claim', 'ack'])
})

test('each delivery attempt uses a fresh token shared by its claim and ack', async () => {
  let ids = 0
  const claims = [], acks = []
  const call = async (action, data) => {
    if (action === 'poll') return {id: 'job-' + (++ids)}
    if (action === 'claim') { claims.push(data.token); return {claimed: true} }
    acks.push(data.token)
    return {ok: true}
  }
  await pollReader(call, () => true, async () => ({}))
  await pollReader(call, () => true, async () => ({}))
  assert.equal(claims.length, 2)
  assert.equal(new Set(claims).size, 2)
  assert.deepEqual(acks, claims)
})

test('a failed claim is retried three times with one token and never executes', async () => {
  const tokens = []
  let runs = 0, acks = 0
  await assert.rejects(pollReader(async (action, data) => {
    if (action === 'poll') return {id: 'job-1'}
    if (action === 'claim') { tokens.push(data.token); throw Error('claim offline') }
    acks++
    return {ok: true}
  }, () => true, () => { runs++ }), /claim offline/)
  assert.equal(tokens.length, 3)
  assert.equal(new Set(tokens).size, 1)
  assert.ok(tokens[0])
  assert.equal(runs, 0)
  assert.equal(acks, 0)
})

test('persistent ack failure stops after three attempts without rerunning the action', async () => {
  const claims = [], acks = []
  let runs = 0
  await assert.rejects(pollReader(async (action, data) => {
    if (action === 'poll') return {id: 'job'}
    if (action === 'claim') { claims.push(data.token); return {claimed: true} }
    acks.push(data.token)
    throw Error('offline')
  }, () => true, () => { runs++; return {saved: true} }), /offline/)
  assert.equal(runs, 1)
  assert.equal(claims.length, 1)
  assert.equal(acks.length, 3)
  assert.deepEqual(acks, [claims[0], claims[0], claims[0]])
})
