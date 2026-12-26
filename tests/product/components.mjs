import assert from 'node:assert/strict'
import {setImmediate} from 'node:timers/promises'

// Shallow rendering only. Each component owns its hook slots. Child components,
// refs and effects are mounted explicitly so no browser or polling loop runs.
let current
export const react = {
  createElement: (type, props, ...children) => ({type, props: props ?? {}, children}),
  useSyncExternalStore: (_, read) => read(),
  useRef: value => current.slot(() => ({current: value})),
  useState(value) {
    const state = current.slot(() => ({value}))
    return [state.value, next => { state.value = typeof next === 'function' ? next(state.value) : next }]
  },
  useEffect: (fn, deps) => current.effect('passive', fn, deps),
  useLayoutEffect: (fn, deps) => current.effect('layout', fn, deps)
}

function* walk(node) {
  if (Array.isArray(node)) {
    for (const child of node) yield* walk(child)
  } else if (node?.props) {
    yield node
    yield* walk(node.children)
  }
}
export function content(node) {
  if (Array.isArray(node)) return node.map(content).join('')
  if (node?.props) return content(node.children)
  return typeof node === 'string' || typeof node === 'number' ? String(node) : ''
}

export function mount(t, component, props, effects = []) {
  const slots = []
  let index, pending, root
  const instance = {
    slot(init) { return slots[index++] ??= init() },
    effect(kind, fn, deps) {
      const slot = instance.slot(() => ({}))
      if (!effects.includes(kind)) return
      if (deps && slot.deps?.length === deps.length && deps.every((d,i) => Object.is(d,slot.deps[i]))) return
      pending.push(() => {
        slot.cleanup?.()
        slot.deps = deps
        slot.cleanup = fn()
      })
    },
    render(next = props) {
      props = next
      current = instance
      index = 0
      pending = []
      try { root = component(props) } finally { current = null }
      for (const run of pending) run()
      return root
    },
    all(predicate) { return [...walk(instance.render())].filter(predicate) },
    one(predicate, label = 'component') {
      const nodes = instance.all(predicate)
      assert.equal(nodes.length, 1, label)
      return nodes[0]
    },
    named(label) { return instance.one(n => n.props['aria-label'] === label, label) },
    button(label) {
      return instance.one(n => n.type === 'button' && content(n) === label, label)
    },
    role(role) { return instance.one(n => n.props.role === role, role) },
    unmount() { for (const slot of slots.splice(0)) slot.cleanup?.() }
  }
  t.after(instance.unmount)
  instance.render()
  return instance
}

export function key(key, target = {}, extra = {}) {
  return {
    key, target, nativeEvent: {}, defaultPrevented: false, stopped: false,
    preventDefault() { this.defaultPrevented = true },
    stopPropagation() { this.stopped = true }, ...extra
  }
}

export const settle = () => setImmediate()
export function replaceGlobal(t, name, value) {
  const original = Object.getOwnPropertyDescriptor(globalThis, name)
  Object.defineProperty(globalThis, name, {value, configurable:true, writable:true})
  t.after(() => {
    if (original) Object.defineProperty(globalThis, name, original)
    else delete globalThis[name]
  })
}
