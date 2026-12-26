import {bindSelection} from '../../selection-ui.mjs'
import {formatQuoteText} from './reader.mjs'

// Model native input revisions and an opaque attachment. Only the host can
// remove a projected quote or submit a draft.
export function draft(session,separator='\n') {
  const state = {
    draft:'用户问题', attachments:[{id:'file-1',name:'附件.txt'}], quotes:[],
    sent:[], replacements:[], focus:0, start:4, end:4, draftRev:0
  }
  function edit(text, start, end) {
    state.draft = state.draft.slice(0,start) + text + state.draft.slice(end)
    state.start = state.end = start + text.length
    state.draftRev++
  }
  const inputActions = {
    captureInsertion:() => ({start:state.start,end:state.end,draftRev:state.draftRev}),
    insertText(text,{start,end,draftRev}) {
      if (draftRev !== state.draftRev) return false
      edit(text,start,end)
      return true
    },
    insertQuote(raw,summary) {
      if (state.reject) return false
      const token = formatQuoteText(raw) + separator
      edit(token,state.end,state.end)
      state.quotes.push({raw,summary,token})
      state.focus++
      return true
    },
    setDraft(value) { state.replacements.push(value) },
    submit() { state.sent.push({text:state.draft,attachments:structuredClone(state.attachments)}) }
  }
  const input = session.slot('conversation.session.header.actions',{inputActions},['layout'])
  const actions = session.slot('conversation.input.left',{useInput:select => select(state)},['passive','layout'])
  return Object.assign(state,{
    input,actions,send:inputActions.submit,
    type:text => edit(text,state.start,state.end),
    remove(i) {
      const [{token}] = state.quotes.splice(i,1)
      const offset = state.draft.indexOf(token)
      edit('',offset,offset+token.length)
    }
  })
}

export function select(t,m,text) {
  const doc = new EventTarget(), win = new EventTarget()
  const node = {}
  const range = {
    startContainer:node,startOffset:0,endContainer:node,endOffset:text.length,
    getClientRects:() => [{left:60,top:70,width:80,height:10}]
  }
  const selection = {anchorNode:node,focusNode:node,rangeCount:1,toString:() => text,getRangeAt:() => range}
  doc.defaultView = win
  doc.getSelection = () => selection
  const layer = {
    ownerDocument:doc,isConnected:true,contains:n => n===node,
    getBoundingClientRect:() => ({left:20,top:10,width:400,height:600})
  }
  const paper = {ownerDocument:doc,querySelector:name => name === '.rd-text' ? layer : null}
  const result = {copied:[]}
  win.navigator = {clipboard:{writeText:value => result.copied.push(value)}}
  const frame = {...m.frame(),viewRevision:m.snapshot().viewRevision}
  t.after(bindSelection(paper,m,frame,actions => { result.actions = actions }))
  doc.dispatchEvent(new Event('selectionchange'))
  return result
}
