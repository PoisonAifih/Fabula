import { matchesSaveEverywhere, matchesSaveLocal, type KeyEventLike } from '../../lib/shortcuts'

export type SaveShortcutKind = 'local' | 'everywhere'

export function saveShortcutKind(e: KeyEventLike & { shiftKey: boolean }): SaveShortcutKind | null {
  if (matchesSaveEverywhere(e)) return 'everywhere'
  if (matchesSaveLocal(e)) return 'local'
  return null
}
