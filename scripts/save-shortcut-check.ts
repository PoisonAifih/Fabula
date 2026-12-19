import assert from 'node:assert/strict'
import { saveShortcutKind } from '../src/screens/manuscript/saveShortcut.ts'

{
  assert.equal(saveShortcutKind({
    ctrlKey: true, metaKey: false, shiftKey: false, key: 's',
  }), 'local')
  assert.equal(saveShortcutKind({
    ctrlKey: false, metaKey: true, shiftKey: false, key: 'S',
  }), 'local')
}

{
  assert.equal(saveShortcutKind({
    ctrlKey: true, metaKey: false, shiftKey: true, key: 's',
  }), 'everywhere')
  assert.equal(saveShortcutKind({
    ctrlKey: false, metaKey: true, shiftKey: true, key: 'S',
  }), 'everywhere')
}

{
  assert.equal(saveShortcutKind({
    ctrlKey: false, metaKey: false, shiftKey: false, key: 's',
  }), null)
  assert.equal(saveShortcutKind({
    ctrlKey: true, metaKey: false, shiftKey: false, key: 'a',
  }), null)
  assert.equal(saveShortcutKind({
    ctrlKey: true, metaKey: false, shiftKey: true, altKey: true, key: 's',
  }), null)
  assert.equal(saveShortcutKind({
    ctrlKey: true, metaKey: false, shiftKey: false, repeat: true, key: 's',
  }), null)
}

console.log('save-shortcut-check: ok')
