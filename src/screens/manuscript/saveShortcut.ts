export type SaveShortcutKind = 'local' | 'everywhere'

export function saveShortcutKind(e: {
  ctrlKey: boolean
  metaKey: boolean
  shiftKey: boolean
  altKey?: boolean
  repeat?: boolean
  key: string
}): SaveShortcutKind | null {
  if (e.repeat) return null
  if (e.altKey) return null
  if (!(e.ctrlKey || e.metaKey)) return null
  if (e.key.toLowerCase() !== 's') return null
  return e.shiftKey ? 'everywhere' : 'local'
}
