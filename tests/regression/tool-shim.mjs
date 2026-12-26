// Isolate the same tool constructor as tests/host-fixture.mjs. All plugin modules
// and route registrations come from the extracted npm package.
import { registerHooks } from 'node:module'
registerHooks({
  resolve(specifier, context, next) {
    if (specifier !== '@deepseek-ai/dsh-tools') return next(specifier, context)
    return { url: 'data:text/javascript,export const defineTool = x => x', shortCircuit: true }
  }
})
