import type { Chapter } from '../db/schema'
import type { ExportScope } from './types'

export function chaptersForScope(opts: {
  chapters: Chapter[]
  chapter?: Chapter | null
  selectedIds?: string[]
  scope: ExportScope
}): Chapter[] {
  const ordered = [...opts.chapters].sort((a, b) => a.order - b.order)
  if (opts.scope === 'chapter') {
    if (!opts.chapter) return []
    return [opts.chapter]
  }
  if (opts.scope === 'selected') {
    const set = new Set(opts.selectedIds ?? [])
    return ordered.filter((c) => set.has(c.id))
  }
  return ordered
}

export { sanitizeFilename } from '../gdocs/txt'
