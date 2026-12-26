// L2 host contract: node testkit/contract.mjs <installed plugin dir>
// Loads the plugin's main export against a recording fake host and checks what it registers.
import {readFileSync} from 'node:fs'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {join, resolve} from 'node:path'
import {pathToFileURL} from 'node:url'

const dir = resolve(process.argv[2] ?? '.')
const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
const failures = []
const fail = message => failures.push(message)

const tools = [], routes = [], contexts = [], sections = [], handlers = new Map()
const recorded = {
  effect: fn => fn(),
  on: (event, fn) => { handlers.set(event, [...(handlers.get(event) ?? []), fn]); return () => {} },
  tools: {register: tool => { tools.push(tool); return () => {} }, include: () => {}},
  webServer: {register: route => { routes.push(route); return () => {} }},
  systemPrompt: {section: s => { sections.push(s); return () => {} },
    context: c => { contexts.push(c); return () => {} }, variable: () => () => {}},
  workspaceFiles: {scopeOf: async () => null},
}
const ctx = Object.freeze(recorded)

// Every entry of this package that the bundle patch loads.
const patch = pkg.dsh?.bundle?.patch ? readFileSync(join(dir, pkg.dsh.bundle.patch), 'utf8') : ''
const entries = new Set(['.'])
for (const [, ref] of patch.matchAll(/name:\s*['"]?([@\w./-]+)['"]?\s*$/gm)) {
  if (ref === pkg.name) entries.add('.')
  else if (ref.startsWith(pkg.name + '/')) entries.add('./' + ref.slice(pkg.name.length + 1))
}
for (const entry of entries) {
  const target = typeof pkg.exports === 'string' && entry === '.' ? pkg.exports : pkg.exports?.[entry] ?? (entry === '.' ? pkg.main ?? 'index.mjs' : null)
  if (!target) { fail(`patch loads ${entry} but package.json exports no such entry`); continue }
  let plugin
  try { plugin = await import(pathToFileURL(join(dir, target)).href) }
  catch (error) { fail(`${entry} failed to load: ${error.message}`); continue }
  if (typeof plugin.apply !== 'function') { fail(`${entry} has no apply(ctx)`); continue }
  if (typeof plugin.name !== 'string' || !plugin.name) fail(`${entry} has no name`)
  if (plugin.inject !== undefined && !Array.isArray(plugin.inject)) fail(`${entry}: inject must be an array`)
  try { await plugin.apply(ctx, {}) }
  catch (error) { fail(`${entry}: apply(ctx) threw: ${error.message}`) }
}

if (pkg.name === 'dsh-reading-together') {
  for (const [label, actual, expected] of [
    ['tools', tools.map(t=>t.name), ['reading_document']],
    ['routes', routes.map(r=>r.path), ['/ka-reading', '/ka-reading-cmap', '/ka-reading-worker']],
    ['contexts', contexts.map(c=>c.name), ['dsh-reading-view']],
  ]) if (JSON.stringify(actual.sort()) !== JSON.stringify(expected)) fail('unexpected ' + label + ': ' + actual)
  for (const event of ['agent/inbox/inserted','agent/inbox/claimed','dispose'])
    if (!handlers.get(event)?.length) fail('missing handler: ' + event)
  const rules = sections.filter(s => s.name === 'dsh-reading-guidance')
  if (rules.length !== 1 || rules[0].complete || !rules[0].text) fail('missing or invalid domain guidance')
}
const names = new Set()
for (const tool of tools) {
  if (!/^[a-z][a-z0-9_]{0,63}$/.test(tool?.name ?? '')) fail('tool name not snake_case: ' + tool?.name)
  if (names.has(tool.name)) fail('duplicate tool ' + tool.name)
  names.add(tool.name)
  if (typeof tool.description !== 'string' || tool.description.length < 20) fail(tool.name + ': description too short')
  if (!tool.parameters || typeof tool.parameters !== 'object') fail(tool.name + ': parameters missing')
  if (typeof tool.execute !== 'function') fail(tool.name + ': execute missing')
}

for (const route of routes) {
  if (route.auth !== 'required') fail(`route ${route.path}: auth must be required`)
  if (typeof route.handler !== 'function') { fail(`route ${route.path}: handler missing`); continue }
  const server = createServer((req, res) => Promise.resolve(route.handler(req, res)).catch(() => res.writeHead(500).end()))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${route.path}`, {
      method: 'POST', headers: {'Content-Type': 'application/json', Origin: 'https://foreign.invalid', 'Sec-Fetch-Site': 'cross-site'},
      body: JSON.stringify({sessionId: 'contract', action: 'poll'}), signal: AbortSignal.timeout(5000)})
    const json = (response.headers.get('content-type') ?? '').includes('json')
    if (response.ok && json) fail(`route ${route.path}: accepted a cross-site POST (${response.status})`)
  } catch (error) {
    fail(`route ${route.path}: cross-site POST failed: ${error.message}`)
  } finally {
    server.closeAllConnections()
    server.close()
  }
}

for (const fn of handlers.get('dispose') ?? []) {
  try { await fn() } catch (error) { fail('dispose handler threw: ' + error.message) }
}

const result = {plugin: pkg.name, pass: failures.length === 0, failures,
  sections: sections.map(s => s.name),
  tools: tools.map(t => t?.name), routes: routes.map(r => r.path), contexts: contexts.map(c => c?.name)}
console.log(JSON.stringify(result))
process.exitCode = result.pass ? 0 : 1
