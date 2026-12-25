/** One list for the Notes page: `references` rows and the side panel's `notes` rows. */
import type { ID, Reference, StoryNote } from './schema'

export type NoteItem = {
  id: ID
  /** `panel` rows are the side panel's quick notes: one per chapter and one per story. */
  source: 'reference' | 'panel'
  projectId: ID
  chapterId?: ID
  title: string
  body: string
  url: string
  tags: string[]
  linkedIds: ID[]
}

export function fromReference(r: Reference): NoteItem {
  return {
    id: r.id,
    source: 'reference',
    projectId: r.projectId,
    chapterId: r.chapterId,
    title: r.title ?? '',
    body: r.note ?? '',
    url: r.url ?? '',
    tags: r.tags ?? [],
    linkedIds: r.linkedIds ?? [],
  }
}

export function fromStoryNote(n: StoryNote): NoteItem {
  return {
    id: n.id,
    source: 'panel',
    projectId: n.projectId,
    chapterId: n.chapterId,
    title: n.title ?? '',
    body: n.text ?? '',
    url: n.url ?? '',
    tags: n.tags ?? [],
    linkedIds: n.linkedIds ?? [],
  }
}

export function isBlankNote(item: NoteItem) {
  return !item.title.trim() && !item.body.trim() && !item.url
    && item.tags.length === 0 && item.linkedIds.length === 0
}

/** Name for lists, pins and links: header, else link, else the first written line. */
export function noteLabel(item: Pick<NoteItem, 'title' | 'url' | 'body'>) {
  return item.title.trim()
    || item.url.replace(/^https?:\/\//, '').replace(/\/$/, '')
    || item.body.split('\n').find((l) => l.trim())?.trim().slice(0, 80)
    || 'Untitled note'
}

export function joinNotes(references: Reference[], notes: StoryNote[]): NoteItem[] {
  return [
    ...references.filter((r) => !r.deletedAt).map(fromReference),
    ...notes.filter((n) => !n.deletedAt).map(fromStoryNote).filter((n) => !isBlankNote(n)),
  ].sort((a, b) => noteLabel(a).localeCompare(noteLabel(b)))
}

/** `scope` is '' for all, 'story' for whole-story notes, otherwise a chapter id. */
export function filterNotes(
  items: NoteItem[],
  { q = '', tag = '', linked = '', scope = '' }: { q?: string; tag?: string; linked?: ID; scope?: string },
) {
  const needle = q.trim().toLowerCase()
  return items.filter((n) => {
    if (scope === 'story' && n.chapterId) return false
    if (scope && scope !== 'story' && n.chapterId !== scope) return false
    if (tag && !n.tags.includes(tag)) return false
    if (linked && !n.linkedIds.includes(linked)) return false
    if (!needle) return true
    return [n.title, n.body, n.url, ...n.tags].some((s) => s.toLowerCase().includes(needle))
  })
}

export function belongsLabel(chapterId: ID | undefined, chapters: { id: ID; title: string }[]) {
  if (!chapterId) return 'Whole story'
  const chapter = chapters.find((c) => c.id === chapterId)
  return chapter ? chapter.title || 'Untitled chapter' : 'Deleted chapter'
}

export function parseTags(text: string) {
  return text.split(',').map((s) => s.trim()).filter(Boolean)
}
