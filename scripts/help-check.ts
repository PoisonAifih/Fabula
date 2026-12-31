import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  APP_VERSION, collectHelpLinks, filterHelpSections, HELP_SECTIONS,
} from '../src/screens/help/content.ts'
import {
  chapterReorderShortcut, editorZoomShortcut, matchesAddComment,
  matchesCancelReorder, matchesSelectAll, matchesToggleNotes, matchesTreeCancelConnect,
  matchesTreeCardMenu, matchesTreeDeleteLine, matchesZoomWheel,
  SHORTCUT_BY_ID, SHORTCUTS,
} from '../src/lib/shortcuts.ts'
import { MADE_WITH } from '../src/lib/madeWith.ts'
import { saveShortcutKind } from '../src/screens/manuscript/saveShortcut.ts'
import { backLabelForPath, helpLinkState, resolveBackTarget } from '../src/lib/navBack.ts'

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

// 1. Help sections have unique ids, non-empty titles, and expected sections
{
  const seen = new Set<string>()
  for (const sec of HELP_SECTIONS) {
    assert.ok(sec.id.trim().length > 0, 'section id must be non-empty')
    assert.ok(!seen.has(sec.id), `duplicate help section id: ${sec.id}`)
    seen.add(sec.id)
    assert.ok(sec.title.trim().length > 0, `section ${sec.id} must have a title`)
    assert.ok(sec.blocks.length > 0, `section ${sec.id} must have content`)
  }
  for (const expected of [
    'getting-started',
    'saving-your-work',
    'editor',
    'ao3',
    'shortcuts',
    'google-docs',
    'troubleshooting',
    'about',
  ]) {
    assert.ok(seen.has(expected), `missing help section: ${expected}`)
  }
}

// 2. Every in-app link target in Help exists in App.tsx or public/
{
  const appSource = fs.readFileSync(path.join(rootDir, 'src/App.tsx'), 'utf8')
  const routePaths = new Set<string>()
  for (const m of appSource.matchAll(/<Route\s+path="([^"]+)"/g)) {
    routePaths.add(m[1])
  }
  assert.ok(routePaths.has('/help'), 'App.tsx must register /help route')

  const links = collectHelpLinks(HELP_SECTIONS)
  assert.ok(links.length > 0, 'Help should include in-app links')
  for (const link of links) {
    if (link.to.startsWith('./')) {
      const rel = link.to.slice(2)
      const full = path.join(rootDir, 'public', rel)
      assert.ok(fs.existsSync(full), `missing public file for help link: ${link.to}`)
    } else if (link.to.startsWith('/')) {
      const route = link.to.split(/[?#]/)[0]
      assert.ok(routePaths.has(route), `help link route not found in App.tsx: ${link.to}`)
    }
  }
}

// 3. Shortcut table matches handler constants and functions
{
  const ids = new Set<string>()
  for (const sc of SHORTCUTS) {
    assert.ok(!ids.has(sc.id), `duplicate shortcut id: ${sc.id}`)
    ids.add(sc.id)
    assert.ok(sc.keys.trim().length > 0)
    assert.ok(sc.description.trim().length > 0)
    assert.equal(SHORTCUT_BY_ID[sc.id], sc)
  }

  // Verify each handler matches its documented shortcut
  assert.equal(matchesSelectAll({ ctrlKey: true, metaKey: false, key: 'a' }), true)
  assert.equal(matchesSelectAll({ ctrlKey: false, metaKey: true, key: 'A' }), true)
  assert.equal(matchesSelectAll({ ctrlKey: true, metaKey: false, shiftKey: true, key: 'a' }), false)
  assert.equal(saveShortcutKind({ ctrlKey: true, metaKey: false, shiftKey: false, key: 's' }), 'local')
  assert.equal(saveShortcutKind({ ctrlKey: true, metaKey: false, shiftKey: true, key: 'S' }), 'everywhere')
  assert.equal(matchesAddComment({ ctrlKey: true, metaKey: false, altKey: true, key: 'm' }), true)
  assert.equal(matchesToggleNotes({ ctrlKey: true, metaKey: false, altKey: true, key: 'n', code: 'KeyN' }), true)
  assert.equal(editorZoomShortcut({ ctrlKey: true, metaKey: false, key: '+' }), 'in')
  assert.equal(editorZoomShortcut({ ctrlKey: true, metaKey: false, key: '=' }), 'in')
  assert.equal(editorZoomShortcut({ ctrlKey: true, metaKey: false, key: '-' }), 'out')
  assert.equal(editorZoomShortcut({ ctrlKey: true, metaKey: false, key: '0' }), 'reset')
  assert.equal(matchesZoomWheel({ ctrlKey: true, metaKey: false }), true)
  assert.equal(matchesZoomWheel({ ctrlKey: false, metaKey: true }), true)
  assert.equal(matchesZoomWheel({ ctrlKey: false, metaKey: false }), false)
  assert.equal(chapterReorderShortcut({ altKey: true, key: 'ArrowUp' }), -1)
  assert.equal(chapterReorderShortcut({ altKey: true, key: 'ArrowDown' }), 1)
  assert.equal(matchesCancelReorder({ key: 'Escape' }), true)
  assert.equal(matchesTreeDeleteLine({ key: 'Delete' }), true)
  assert.equal(matchesTreeDeleteLine({ key: 'Backspace' }), true)
  assert.equal(matchesTreeCardMenu({ key: 'F10', shiftKey: true }), true)
  assert.equal(matchesTreeCardMenu({ key: 'ContextMenu' }), true)
  assert.equal(matchesTreeCancelConnect({ key: 'Escape' }), true)
}

// 4. Version matches package.json
{
  const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8')) as { version: string }
  assert.equal(APP_VERSION, pkg.version)
}

// 5. Client-side search filtering
{
  assert.equal(filterHelpSections(HELP_SECTIONS, '').length, HELP_SECTIONS.length)
  const ao3 = filterHelpSections(HELP_SECTIONS, 'work skin')
  assert.ok(ao3.some((s) => s.id === 'ao3'))
  const sc = filterHelpSections(HELP_SECTIONS, 'Ctrl+Shift+S')
  assert.ok(sc.some((s) => s.id === 'shortcuts'))
  assert.equal(filterHelpSections(HELP_SECTIONS, 'zzzz-nonexistent-term').length, 0)
  assert.equal(MADE_WITH, 'Fabula was made with AI assistance in the coding process.')
  assert.ok(fs.readFileSync(path.join(rootDir, 'public/privacy.html'), 'utf8').includes(MADE_WITH))
  assert.ok(!fs.readFileSync(path.join(rootDir, 'src/screens/Library.tsx'), 'utf8').includes('MADE_WITH'))
  const made = filterHelpSections(HELP_SECTIONS, 'AI assistance')
  assert.ok(made.some((s) => s.id === 'about'))
  const about = HELP_SECTIONS.find((s) => s.id === 'about')
  assert.ok(about?.blocks.some((b) => b.kind === 'p' && b.text === MADE_WITH))
}

// 6. Help back navigation
{
  assert.equal(backLabelForPath('/settings'), 'Settings')
  assert.equal(backLabelForPath('/help'), 'Help')
  assert.deepEqual(helpLinkState('/help'), {})
  const fromSettings = helpLinkState('/settings')
  assert.equal(fromSettings.from, '/settings')
  const target = resolveBackTarget({ stateFrom: fromSettings.from, currentPath: '/help' })
  assert.equal(target.kind, 'path')
  if (target.kind === 'path') {
    assert.equal(target.path, '/settings')
    assert.equal(target.label, 'Settings')
  }
}

console.log('help-check: ok')
