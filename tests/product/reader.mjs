import {localScope} from '../workspace.mjs'
import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {posix} from 'node:path'
import {createHost, httpPost} from '../host-fixture.mjs'
import {pollReader} from '../../delivery.mjs'
import {mount, react, replaceGlobal} from './components.mjs'

export const A = '甲/book.pdf', B = 'Beta/book.pdf'
const storage = '/work/.dsh-reading-bookmarks.json'

// Simulate only the PDF.js boundary. Run the actual client factory, slots,
// navigation, detached canvas renderer, HTTP routes and bookmark storage.
let factory
async function client(t) {
  if (!factory) {
    replaceGlobal(t, 'window', {__ModuleLoader__: {load(entry) { factory = entry.factory }}})
    const stub = 'export const GlobalWorkerOptions={}, TextLayer=class {}, getDocument=o=>globalThis.testPdf(o)'
    const hook = registerHooks({
      resolve(name, context, next) {
        return name === 'pdfjs-dist'
          ? {shortCircuit:true, url:'data:text/javascript,' + encodeURIComponent(stub)}
          : next(name, context)
      }
    })
    try { await import('../../client.js') } finally { hook.deregister() }
  }
  return factory
}

export const formatQuoteText = raw => '> ' + raw.replaceAll('\n','\n> ') + '\n'
export async function reader(t) {
  const config = {
    language:'zh', files:new Map([[A,100],[B,8]]), writes:[], requests:[],
    draws:[], cancelled:[], destroyed:[], reads:[], shown:[], fullscreen:false
  }
  let saved
  const host = createHost({
    workspaceFiles:{scopeOf:async sid => localScope(sid)},
    fs:{
      resolve:(path, {cwd} = {}) => posix.resolve(cwd ?? '/work',path),
      contains:(root,file) => file.startsWith(root + '/'),
      stat(file) {
        if (file === storage) return saved && {type:'file', version:String(config.writes.length)}
        if (config.files.has(file.slice(6))) return {type:'file', version:'v1', size:32}
      },
      readBytes:file => Buffer.from(file === storage ? saved : '%PDF-' + file.slice(6)),
      writeText(file, text, {createMode,expected}) {
        assert.equal(createMode,0o644)
        assert.deepEqual(expected,saved?{kind:'replaceIfVersion',version:String(config.writes.length)}:{kind:'createIfAbsent'})
        config.writes.push(file)
        assert.equal(file, storage)
        if (config.deny) throw Error('write denied')
        saved = text
        return {version:String(config.writes.length)}
      }
    }
  })
  config.saved = () => JSON.parse(saved ?? '[]')
  replaceGlobal(t, 'fetch', async (url, {body}) => {
    assert.equal(url, '/ka-reading')
    const data = JSON.parse(body)
    config.requests.push(data)
    if (data.action === 'list') return Response.json(await config.list(data))
    if (data.action === 'view' && config.offline) throw Error('offline')
    const {raw, status, headers} = await httpPost(host.handler,data)
    return new Response(raw,{status,headers})
  })
  replaceGlobal(t, 'requestAnimationFrame', fn => fn())
  replaceGlobal(t, 'document', {createElement:() => ({getContext:() => ({})})})
  replaceGlobal(t, 'testPdf', ({data}) => {
    const path = new TextDecoder().decode(data).slice(5)
    const doc = {
      path, numPages:config.files.get(path),
      getPageLabels:() => ['i','ii','3'],
      getOutline:() => config.outline,
      destroy() { config.destroyed.push(path) },
      getPage:page => ({
        getViewport:({scale}) => ({scale,width:500*scale,height:700*scale}),
        render() {
          config.draws.push([path,page])
          return {promise:config.draw?.(path,page) ?? Promise.resolve(),
            cancel() { config.cancelled.push([path,page]) }}
        },
        async getTextContent() {
          config.reads.push([path,page])
          await config.extract?.(path,page)
          return {items:[{str:path + '#' + page}]}
        }
      })
    }
    return {promise:Promise.resolve(doc)}
  })
  const slots = new Map()
  const bindings=new Map()
  let strings
  const plugin = (await client(t))(name => name === 'react' ? react :
    {Button:'button', Input:'input', Modal:'modal', Menu:'menu', ZoomControls:'zoom',formatQuoteText})
  plugin.apply({
    sessions:{binding:id=>bindings.get(id)},
    effect:fn => fn(),
    locale:{
      register(_, values) { strings = config.strings = structuredClone(values) },
      bind:() => (key,args) => (strings[config.language]?.[key] ?? strings.en[key]).replace(/\{(\w+)\}/g,(_,k) => args[k]),
      getSnapshot:() => ({active:config.language})
    },
    sidebarRightTabs:{register(tab) { config.tab = tab }},
    sidebarRight:{
      registerCloseHandler(){},
      openTabIn(sid,kind) { config.shown.push([sid,kind]) },
      isFullscreen:() => config.fullscreen,
      isExpanded:() => config.fullscreen,
      toggleExpanded() { if (!config.blockReveal) config.fullscreen = !config.fullscreen }
    },
    slots:{inject:(_,fn) => fn(),register:({name},body) => slots.set(name,body)}
  })
  function session(sessionId) {
    let nextId,callbacks
    const face={beginSubmission(input){
      callbacks=input
      return {requestId:nextId,abandon(){input.onRetire?.({reason:'failed'})}}
    }}
    bindings.set(sessionId,{session:face})
    function begin(id){
      nextId=id
      const handle=face.beginSubmission({text:'private draft text',attachments:[{}],onAccept(){}})
      return {...handle,accept:callbacks.onAccept}
    }
    const agent = {session:{id:sessionId}}
    const slot = (name, props, effects) => mount(t,slots.get(name),{sessionId,...props},effects)
    const ui = slot('sidebar.right.pane.tab')
    const picker = () => ui.one(n => typeof n.props.choose === 'function')
    const m = picker().props.m
    let painted = 0
    // Acknowledge a simulated presentation once per visible revision.
    t.after(m.subscribe(() => {
      const s = m.snapshot()
      if (s.visible && s.viewRevision > painted) {
        painted = s.viewRevision
        m.painted(painted,config.paintError)
      }
    }))
    function insert(id,turn = 1) {
      const message = {id,source:{kind:'user'}}
      host.emit('agent/inbox/inserted',{agent,message})
      return () => host.emit('agent/inbox/claimed',{agent,message,turn})
    }
    async function execute(args) {
      const controller = new AbortController()
      const pending = host.tool.execute(args,{agent,signal:controller.signal})
      try {
        await pollReader(m.call,()=>true,j => m.run(j.args,j.turn,()=>{},()=>true,j.id))
      } finally { controller.abort() }
      return pending
    }
    return {
      m, ui, slot, begin, insert, execute, context:() => host.contextText(agent.session),
      picker() {
        const node = picker()
        return mount(t,node.type,node.props,['passive'])
      }
    }
  }
  return Object.assign(config,{session},session('main'))
}
