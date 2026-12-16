import assert from 'node:assert/strict'
import { backLabelForPath, resolveBackTarget, settingsLinkState } from '../src/lib/navBack'

{
  assert.equal(backLabelForPath('/'), 'Library')
  assert.equal(backLabelForPath('/p/abc/editor/ch1'), 'Manuscript')
  assert.equal(backLabelForPath('/p/abc/manuscript'), 'Manuscript')
  assert.equal(backLabelForPath('/p/abc/overview'), 'Overview')
  assert.equal(backLabelForPath('/weird'), 'Back')
}

{
  const withFrom = resolveBackTarget({ stateFrom: '/p/x/editor/c1' })
  assert.equal(withFrom.kind, 'path')
  if (withFrom.kind === 'path') {
    assert.equal(withFrom.path, '/p/x/editor/c1')
    assert.equal(withFrom.label, 'Manuscript')
  }
}

{
  const ignoreSettings = resolveBackTarget({ stateFrom: '/settings', historyLength: 3 })
  assert.equal(ignoreSettings.kind, 'history')
}

{
  const hist = resolveBackTarget({ historyIndex: 2 })
  assert.equal(hist.kind, 'history')
  assert.equal(hist.label, 'Back')
}

{
  const lib = resolveBackTarget({ historyLength: 1, historyIndex: 0 })
  assert.equal(lib.kind, 'path')
  if (lib.kind === 'path') assert.equal(lib.path, '/')
}

{
  const st = settingsLinkState('/p/a/editor/b', '?x=1')
  assert.equal(st.from, '/p/a/editor/b?x=1')
  assert.deepEqual(settingsLinkState('/settings'), {})
}

console.log('nav-check: ok')
