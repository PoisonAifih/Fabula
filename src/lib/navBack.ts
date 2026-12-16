export type BackLocationState = {
  from?: string
}

/** Label a pathname for the Settings/extra back control. */
export function backLabelForPath(path: string | null | undefined): string {
  if (!path || path === '/') return 'Library'
  const m = path.match(/^\/p\/[^/]+\/([^/?#]+)/)
  if (!m) return 'Back'
  const tab = m[1]
  const labels: Record<string, string> = {
    overview: 'Overview',
    characters: 'Characters',
    trees: 'Trees',
    timelines: 'Timelines',
    timetables: 'Timetables',
    map: 'Map',
    references: 'References',
    manuscript: 'Manuscript',
    editor: 'Manuscript',
    archivist: 'Archivist',
  }
  return labels[tab] ?? 'Back'
}

/**
 * Resolve where a full-page route should go when the user hits Back.
 * Prefer explicit `state.from`, else history index > 0 → use history (-1 sentinel), else library.
 */
export function resolveBackTarget(opts: {
  stateFrom?: string | null
  historyLength?: number
  historyIndex?: number
}): { kind: 'path'; path: string; label: string } | { kind: 'history'; label: string } {
  const from = opts.stateFrom?.trim()
  if (from && from !== '/settings' && !from.startsWith('/settings?')) {
    return { kind: 'path', path: from, label: backLabelForPath(from) }
  }
  // HashRouter / Browser: if we can go back in session history
  const idx = opts.historyIndex
  if (typeof idx === 'number' && idx > 0) {
    return { kind: 'history', label: 'Back' }
  }
  const len = opts.historyLength ?? 0
  if (len > 1 && idx == null) {
    return { kind: 'history', label: 'Back' }
  }
  return { kind: 'path', path: '/', label: 'Library' }
}

export function settingsLinkState(pathname: string, search = ''): BackLocationState {
  const from = `${pathname}${search}`
  if (!from || from === '/settings') return {}
  return { from }
}
