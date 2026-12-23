// Shared L1 host-entry test harness: loads the real host entry with only the DSH tool schema
// constructor substituted, and drives its registrations without a real DSH process.
import {readFile} from 'node:fs/promises'

const repo = new URL('../', import.meta.url)
let source = await readFile(new URL('../index.mjs', import.meta.url), 'utf8')
source = source.replace("import {defineTool} from '@deepseek-ai/dsh-tools'", 'const defineTool=x=>x')
source = source.replace(/from '([.][/][^']+)'/g, (_, path) => 'from ' + JSON.stringify(new URL(path, repo).href))
source = source.replace("new URL('./pdf.worker.mjs',import.meta.url)", 'new URL(' + JSON.stringify(new URL('./pdf.worker.mjs', repo).href) + ')')
source = source.replace("import.meta.resolve('pdfjs-dist/cmaps'+file)", JSON.stringify(new URL('./cmaps',import.meta.resolve('pdfjs-dist/package.json')).href) + '+file')
const {apply} = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'))

export {apply}

// Applies the plugin against a recording host and returns everything it registered.
export function createHost(overrides = {}) {
  const state = {
    tools: [], sections: [], contexts: [], routes: [], routeList: [], events: new Map(), effects: [],
  }
  const ctx = {
    on(event, fn) { state.events.set(event, [...(state.events.get(event) ?? []), fn]); return () => {} },
    effect(fn) { state.effects.push(fn()); return () => {} },
    tools: { register(tool) { state.tools.push(tool); return () => {} }, include() {} },
    systemPrompt: {
      section(section) { state.sections.push(section); return () => {} },
      context(context) { state.contexts.push(context); return () => {} },
    },
    webServer: {
      register(route) { state.routeList.push(route); state.routes.push(route); return () => {} },
    },
    workspaceFiles: { scopeOf: async () => null },
    fs: {},
    sessions: { get: () => undefined },
    ...overrides,
  }
  apply(ctx)
  state.tool = state.tools[0]
  state.route = path => state.routes.find(r => r.path === path)
  state.handler = state.route('/ka-reading')?.handler
  state.worker = state.route('/ka-reading-worker')?.handler
  state.contextSpec = state.contexts[0]
  state.contextText = session => state.contextSpec.text({session})
  state.emit = (event, payload) => (state.events.get(event) ?? []).forEach(fn => fn(payload))
  return state
}

// Minimal HTTP response double that records headers and body bytes.
export function fakeResponse() {
  const res = {
    status: 200, headers: {}, chunks: [], body: '', listeners: {},
    setHeader(name, value) { res.headers[name.toLowerCase()] = value },
    writeHead(status, headers) {
      res.status = status
      for (const [name, value] of Object.entries(headers ?? {})) res.headers[name.toLowerCase()] = value
      return res
    },
    end(chunk) {
      if (chunk !== undefined) res.chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)))
      res.body = Buffer.concat(res.chunks).toString('utf8')
      return res
    },
    once(event, fn) { (res.listeners[event] ??= []).push(fn); return res },
    emit(event, ...args) { for (const fn of res.listeners[event] ?? []) fn(...args) },
    get raw() { return Buffer.concat(res.chunks) },
  }
  return res
}

// Sends one fake request through a route handler. `chunks` may hold Buffers split at any boundary.
export async function httpPost(handler, payload, {headers = {}, chunks, method = 'POST'} = {}) {
  const body = chunks ?? [JSON.stringify(payload)]
  const req = {
    method,
    headers: {'x-ka-reading': '1', ...headers},
    async *[Symbol.asyncIterator]() { for (const chunk of body) yield chunk },
  }
  const res = fakeResponse()
  await handler(req, res)
  let json
  try { json = JSON.parse(res.body) } catch {}
  return {status: res.status, headers: res.headers, body: res.body, raw: res.raw, json, res}
}

// Posts one JSON action to the synthetic session.
export async function postAction(handler, sessionId, action, data = {}) {
  return httpPost(handler, {sessionId, action, ...data})
}
