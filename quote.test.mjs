import test from 'node:test'
import assert from 'node:assert/strict'
import {bindQuoteInput, unavailableQuote} from './quote.mjs'

const selection = {text: '  第一段\n\n第二段。 ', path: '甲/逻辑学.pdf', page: 10}

function composer() {
  const draft = {question: '两段有何联系？', attachments: ['image'], quotes: [{text: '已有引用'}]}
  const events = []
  const actions = {
    insertQuote(text, summary) {
      draft.quotes.push({text, summary})
      events.push('insert', 'focus')
      return true
    },
    setDraft() { events.push('replace') },
    submit() { events.push('submit') },
  }
  return {draft, events, actions}
}

test('native quotes preserve the draft, distinguish same-named files and retain full selections', () => {
  const a = composer(), b = composer(), reader = {}, other = {}
  const untouched = structuredClone(b.draft)
  bindQuoteInput(reader, a.actions)
  bindQuoteInput(other, b.actions)
  const second = {text: '文'.repeat(20001) + '\n末尾', path: '乙/逻辑学.pdf', page: 12}
  assert.equal(reader.insertQuote(selection), true)
  assert.equal(reader.insertQuote(second), true)
  assert.deepEqual(a.events, ['insert', 'focus', 'insert', 'focus'])
  assert.deepEqual(a.draft, {...untouched, quotes: [
    {text: '已有引用'},
    {text: '甲/逻辑学.pdf · 第 10 页\n' + selection.text,
      summary: {label: '逻辑学.pdf · 第 10 页', title: selection.path, detail: '第 10 页', body: selection.text}},
    {text: '乙/逻辑学.pdf · 第 12 页\n' + second.text,
      summary: {label: '逻辑学.pdf · 第 12 页', title: second.path, detail: '第 12 页', body: second.text}},
  ]})
  assert.deepEqual(b.draft, untouched)
  assert.deepEqual(b.events, [])
})

test('missing, refused, throwing or non-boolean actions fail synchronously without fallback', () => {
  for (const result of [undefined, false, 1, Promise.resolve(true), Error('locked')]) {
    const reader = {insertQuote: unavailableQuote}
    const {actions, events} = composer()
    assert.equal(reader.insertQuote(selection), false)
    bindQuoteInput(reader, undefined)
    assert.equal(reader.insertQuote(selection), false)
    actions.insertQuote = () => {
      events.push('attempt')
      if (result instanceof Error) throw result
      return result
    }
    bindQuoteInput(reader, actions)
    assert.equal(reader.insertQuote(selection), false)
    assert.deepEqual(events, ['attempt'])
  }
})

test('unmount and late cleanup invalidate saved callbacks without detaching a newer input', () => {
  const reader = {}, a = composer(), b = composer()
  const releaseA = bindQuoteInput(reader, a.actions)
  const old = reader.insertQuote
  const releaseB = bindQuoteInput(reader, b.actions)
  assert.equal(old(selection), false)
  releaseA()
  const current = reader.insertQuote
  assert.equal(current(selection), true)
  releaseB()
  assert.equal(current(selection), false)
  assert.equal(reader.insertQuote(selection), false)
  bindQuoteInput(reader, a.actions)
  assert.equal(old(selection), false)
  assert.deepEqual(a.events, [])
  assert.deepEqual(b.events, ['insert', 'focus'])
})

test('overlapping slots release independently and invalid selections never reach DSH', () => {
  const reader = {}, a = composer()
  const release = bindQuoteInput(reader, a.actions)
  const close = bindQuoteInput(reader, a.actions)
  close()
  for (const invalid of [{text: ' \n\t'}, {page: 0}, {page: 1.5}, {path: '../书.pdf'},
    {path: 'C:\\书.pdf'}, {path: '/书.pdf'}, {path: '甲\n乙.pdf'}]) {
    assert.equal(reader.insertQuote({...selection, ...invalid}), false)
  }
  assert.deepEqual(a.events, [])
  assert.equal(reader.insertQuote(selection), true)
  release()
  assert.equal(reader.insertQuote(selection), false)
})

function translationComposer() {
  const reader = {translation:()=>({language:'zh',prompt:'请将以下文字翻译成简体中文：'})}, events = []
  let caret = {start:0,end:3,draftRev:4}
  const actions = {
    captureInsertion:()=>({...caret}),
    insertText(value,span) {
      assert.equal(span.draftRev,caret.draftRev)
      events.push([value,span.start,span.end])
      const end=span.start+value.length
      caret={start:end,end,draftRev:caret.draftRev+1}
      return true
    },
    insertQuote(value) {
      events.push(value)
      caret={start:caret.end+2,end:caret.end+2,draftRev:caret.draftRev+1}
      return true
    },
    submit:()=>events.push('sent')
  }
  bindQuoteInput(reader,actions)
  return {actions,events,translate:()=>reader.insertQuote({...selection,translate:true})}
}

test('translation adds editable prompt once per unchanged group without replacing selected draft text',()=>{
  const {actions,events,translate}=translationComposer()
  assert.ok(translate())
  assert.ok(translate())
  assert.deepEqual(events,[['\n请将以下文字翻译成简体中文：',3,3],...Array(2).fill('甲/逻辑学.pdf · 第 10 页\n'+selection.text)])
  actions.insertText('补充',actions.captureInsertion())
  assert.ok(translate())
  assert.equal(events.at(-2)[0],'\n请将以下文字翻译成简体中文：')
})

test('translation removes only its own prompt on rejection or exception',()=>{
  for(const reject of [()=>false,()=>{throw Error()}]){
    const {actions,events,translate}=translationComposer()
    actions.insertQuote=reject
    assert.equal(translate(),false)
    assert.deepEqual(events,[['\n请将以下文字翻译成简体中文：',3,3],['',3,3+'\n请将以下文字翻译成简体中文：'.length]])
  }
})

test('translation respects rejected insertions and never undoes concurrent edits',()=>{
  const {actions,events,translate}=translationComposer()
  actions.insertQuote=()=>{actions.insertText('user',actions.captureInsertion());return false}
  assert.equal(translate(),false)
  assert.equal(events.at(-1)[0],'user')
  actions.insertText=()=>false
  assert.equal(translate(),false)
  assert.equal(events.length,2)
})
