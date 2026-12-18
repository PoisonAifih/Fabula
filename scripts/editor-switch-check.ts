import assert from 'node:assert/strict'

type FakeEditor = {
  isDestroyed: boolean
  view?: { dom: { setAttribute: (k: string, v: string) => void } }
}

function editorIsLive(editor: FakeEditor | null | undefined): editor is FakeEditor {
  if (!editor || editor.isDestroyed) return false
  try {
    if (!editor.view) throw new Error("The editor view is not available. Cannot access view['dom'].")
    void editor.view
    return true
  } catch {
    return false
  }
}

function withLiveEditor(editor: FakeEditor | null | undefined, fn: (ed: FakeEditor) => void) {
  if (!editorIsLive(editor)) return
  fn(editor)
}

{
  let ran = false
  withLiveEditor(null, () => { ran = true })
  assert.equal(ran, false)
}

{
  let ran = false
  withLiveEditor({ isDestroyed: true, view: { dom: { setAttribute() {} } } }, () => { ran = true })
  assert.equal(ran, false)
}

{
  let ran = false
  withLiveEditor({ isDestroyed: false }, () => { ran = true })
  assert.equal(ran, false)
}

{
  let attr: string | null = null
  const ed: FakeEditor = {
    isDestroyed: false,
    view: { dom: { setAttribute(_k, v) { attr = v } } },
  }
  withLiveEditor(ed, (live) => {
    live.view!.dom.setAttribute('spellcheck', 'false')
  })
  assert.equal(attr, 'false')
}

{
  const ed: FakeEditor = {
    isDestroyed: false,
    get view() {
      throw new Error("The editor view is not available. Cannot access view['dom'].")
    },
  }
  assert.equal(editorIsLive(ed), false)
  let ran = false
  withLiveEditor(ed, () => { ran = true })
  assert.equal(ran, false)
}

console.log('editor-switch-check: ok')
