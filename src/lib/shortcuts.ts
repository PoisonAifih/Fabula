export type ShortcutId =
  | 'selectAll'
  | 'saveLocal'
  | 'saveEverywhere'
  | 'addComment'
  | 'toggleNotes'
  | 'zoomIn'
  | 'zoomOut'
  | 'zoomReset'
  | 'zoomWheel'
  | 'reorderChapterUp'
  | 'reorderChapterDown'
  | 'cancelReorder'
  | 'treeDeleteLine'
  | 'treeCardMenu'
  | 'treeCancelConnect'

export type ShortcutDef = {
  id: ShortcutId
  keys: string
  macKeys?: string
  scope: 'Editor' | 'Chapter list' | 'Family Trees'
  description: string
}

export const SHORTCUTS: readonly ShortcutDef[] = [
  {
    id: 'selectAll',
    keys: 'Ctrl+A',
    macKeys: '⌘A',
    scope: 'Editor',
    description: 'Select all text inside the Editor',
  },
  {
    id: 'saveLocal',
    keys: 'Ctrl+S',
    macKeys: '⌘S',
    scope: 'Editor',
    description: 'Save the current chapter on this device',
  },
  {
    id: 'saveEverywhere',
    keys: 'Ctrl+Shift+S',
    macKeys: '⌘⇧S',
    scope: 'Editor',
    description: 'Save locally and sync or export to your connected storage',
  },
  {
    id: 'addComment',
    keys: 'Ctrl+Alt+M',
    macKeys: '⌘⌥M',
    scope: 'Editor',
    description: 'Add a comment on the selected text',
  },
  {
    id: 'toggleNotes',
    keys: 'Ctrl+Alt+N',
    macKeys: '⌘⌥N',
    scope: 'Editor',
    description: 'Open or close the Notes panel',
  },
  {
    id: 'zoomIn',
    keys: 'Ctrl++ / Ctrl+=',
    macKeys: '⌘+',
    scope: 'Editor',
    description: 'Zoom in on the page',
  },
  {
    id: 'zoomOut',
    keys: 'Ctrl+-',
    macKeys: '⌘-',
    scope: 'Editor',
    description: 'Zoom out on the page',
  },
  {
    id: 'zoomReset',
    keys: 'Ctrl+0',
    macKeys: '⌘0',
    scope: 'Editor',
    description: 'Reset Editor zoom to 100%',
  },
  {
    id: 'zoomWheel',
    keys: 'Ctrl+Scroll',
    macKeys: '⌘+Scroll',
    scope: 'Editor',
    description: 'Zoom in or out with the mouse wheel',
  },
  {
    id: 'reorderChapterUp',
    keys: 'Alt+↑',
    macKeys: '⌥↑',
    scope: 'Chapter list',
    description: 'Move the focused chapter up',
  },
  {
    id: 'reorderChapterDown',
    keys: 'Alt+↓',
    macKeys: '⌥↓',
    scope: 'Chapter list',
    description: 'Move the focused chapter down',
  },
  {
    id: 'cancelReorder',
    keys: 'Escape',
    scope: 'Chapter list',
    description: 'Cancel chapter drag-and-drop reorder',
  },
  {
    id: 'treeDeleteLine',
    keys: 'Delete / Backspace',
    scope: 'Family Trees',
    description: 'Delete the selected family line, or choose when two parent lines share it',
  },
  {
    id: 'treeCardMenu',
    keys: 'Shift+F10',
    macKeys: '⇧F10',
    scope: 'Family Trees',
    description: 'Open the menu on the focused character card',
  },
  {
    id: 'treeCancelConnect',
    keys: 'Escape',
    scope: 'Family Trees',
    description: 'Cancel connecting two characters',
  },
] as const

export const SHORTCUT_BY_ID: Record<ShortcutId, ShortcutDef> = Object.fromEntries(
  SHORTCUTS.map((s) => [s.id, s]),
) as Record<ShortcutId, ShortcutDef>

export type KeyEventLike = {
  ctrlKey: boolean
  metaKey: boolean
  shiftKey?: boolean
  altKey?: boolean
  repeat?: boolean
  key: string
  code?: string
}

export function matchesSelectAll(e: KeyEventLike): boolean {
  if (e.altKey || e.shiftKey) return false
  if (!(e.ctrlKey || e.metaKey)) return false
  return e.key.toLowerCase() === 'a'
}

export function matchesSaveLocal(e: KeyEventLike): boolean {
  if (e.repeat || e.altKey || e.shiftKey) return false
  if (!(e.ctrlKey || e.metaKey)) return false
  return e.key.toLowerCase() === 's'
}

export function matchesSaveEverywhere(e: KeyEventLike): boolean {
  if (e.repeat || e.altKey || !e.shiftKey) return false
  if (!(e.ctrlKey || e.metaKey)) return false
  return e.key.toLowerCase() === 's'
}

export function matchesAddComment(e: KeyEventLike): boolean {
  return (e.ctrlKey || e.metaKey) && !!e.altKey && e.key.toLowerCase() === 'm'
}

export function matchesToggleNotes(e: KeyEventLike): boolean {
  return (e.ctrlKey || e.metaKey) && !!e.altKey && (e.code === 'KeyN' || e.key.toLowerCase() === 'n')
}

export function editorZoomShortcut(e: KeyEventLike): 'in' | 'out' | 'reset' | null {
  if (!(e.ctrlKey || e.metaKey)) return null
  if (e.key === '=' || e.key === '+') return 'in'
  if (e.key === '-' || e.key === '_') return 'out'
  if (e.key === '0') return 'reset'
  return null
}

export function matchesZoomWheel(e: { ctrlKey: boolean; metaKey: boolean }): boolean {
  return e.ctrlKey || e.metaKey
}

export function chapterReorderShortcut(e: { altKey?: boolean; key: string }): -1 | 1 | null {
  if (!e.altKey) return null
  if (e.key === 'ArrowUp') return -1
  if (e.key === 'ArrowDown') return 1
  return null
}

export function matchesCancelReorder(e: { key: string }): boolean {
  return e.key === 'Escape'
}

export function matchesTreeDeleteLine(e: { key: string }): boolean {
  return e.key === 'Delete' || e.key === 'Backspace'
}

export function matchesTreeCardMenu(e: { key: string; shiftKey?: boolean }): boolean {
  return e.key === 'ContextMenu' || (e.key === 'F10' && !!e.shiftKey)
}

export function matchesTreeCancelConnect(e: { key: string }): boolean {
  return e.key === 'Escape'
}
