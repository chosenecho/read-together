// Keep the stable reference in quote text and the short folder name in the UI.
export function pdfLabel(path, source) {
  const folder = /^@([^/]+)~[a-f0-9]{12}:\//.exec(path)?.[1]
  const name = path.split('/').pop()
  return folder ? (source || folder) + ' / ' + name : name
}

export function pdfTitle(path, source) {
  return path.replace(/^@([^/]+)~[a-f0-9]{12}:\//, (_,folder)=>(source || folder)+' / ')
}

export const unavailableQuote = () => false

// The hero and session header can overlap during a view transition.
const bindings = new WeakMap()


function sameCaret(a,b) {
  return a && b && a.draftRev === b.draftRev && a.start === b.start && a.end === b.end
}

export function bindQuoteInput(model, inputActions) {
  const inputs = bindings.get(model) ?? []
  bindings.set(model, inputs)
  let translationEnd
  function insertQuote({text, path, page, translate = false} = {}) {
    if (model.insertQuote !== insertQuote || typeof text !== 'string' || !text.trim()) return false
    if (!Number.isSafeInteger(page) || page < 1 || typeof path !== 'string') return false
    const title = path.replaceAll('\\', '/')
    if (!/\.pdf$/i.test(title) || /^(?:\/|[a-z]:)|[\r\n]/i.test(title) || title.split('/').includes('..')) return false
    const prompt=model.t?.("prompt")??"翻译以下文字："
    const detail = model.t?.("page",{page})??`第 ${page} 页`
    const view = model.snapshot?.()
    const source = view?.path===title ? view.source : undefined
    const display = pdfTitle(title,source)
    const label = `${pdfLabel(title,source)} · ${detail}`
    try {
      // DSH focuses the session editor inside a successful insertQuote.
      const quote = () => {
        const raw = `${title} · ${detail}\n${text}`
        if(inputActions?.insertQuote?.(raw, {label, title:display, detail, body: text})!==true)return false
        // A presentation failure must never invite a second insertion.
        try { model.onQuoted?.({raw,path:title,title:display,page,detail}) } catch { model.set?.({feedback:'reveal'}) }
        return true
      }
      if (!translate) return quote()
      if (typeof inputActions?.insertText !== 'function' || typeof inputActions.insertQuote !== 'function') return false
      const before = inputActions.captureInsertion()
      // Collapse the span so a selection in an existing draft is never replaced.
      const at = before.end
      const prefix = at ? '\n' + prompt : prompt
      const reuse = translationEnd?.prompt===prompt && sameCaret(translationEnd,before)
      if (!reuse && !inputActions.insertText(prefix, {...before,start:at})) return false
      let accepted = false
      try {
        accepted = quote()
        return accepted
      } finally {
        if (accepted) {
          // A failure to capture the next caret must not invite duplicate insertion.
          translationEnd = undefined
          try { translationEnd = {...inputActions.captureInsertion(),prompt} } catch {}
        } else if (!reuse) {
          const end = at + prefix.length
          const written = {start:end,end,draftRev:before.draftRev+1}
          if (sameCaret(written,inputActions.captureInsertion())) {
            inputActions.insertText('', {...written,start:at})
          }
        }
      }
    } catch {
      return false
    }
  }
  inputs.push(insertQuote)
  model.insertQuote = insertQuote
  return () => {
    const index = inputs.indexOf(insertQuote)
    if (index < 0) return
    inputs.splice(index, 1)
    model.insertQuote = inputs.at(-1) ?? unavailableQuote
  }
}
