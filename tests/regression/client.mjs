// Verify the artifact a loader receives, not the source used to build it.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const pkg = JSON.parse(readFileSync('package.json', 'utf8'))
assert.equal(pkg.engines.dsh, '>=0.4.0-rc.1 <=0.4.0-rc.2')
for (const [name, version] of Object.entries(pkg.peerDependencies)) {
  if (name.startsWith('@deepseek-ai/dsh-')) assert.equal(version, pkg.engines.dsh, name)
}
assert.equal(pkg.name, 'dsh-reading-together')
assert.equal(pkg.exports['.'], './index.mjs')
assert.equal(pkg.exports['./client'], './bundle.js')
assert.deepEqual(pkg.dsh.client, {
  "platform": "web",
  "immediately": true,
  "inject": [
    "@deepseek-ai/dsh-client-locale",
    "@deepseek-ai/dsh-client-ui-sidebar-right",
    "@deepseek-ai/dsh-client-ui-conversation"
  ]
})
const seen = []
globalThis.window = { __ModuleLoader__: { load: module => seen.push(module) } }
globalThis.DOMMatrix = class {} // PDF.js initialization only
await import(pathToFileURL(resolve(pkg.exports['./client'])))
assert.deepEqual(seen.map(m => [m.id, typeof m.factory]), [[pkg.name, 'function']])
