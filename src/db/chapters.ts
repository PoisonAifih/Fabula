import { db, newId } from './db'
import type { Chapter, ID } from './schema'

const now = () => Date.now()

export async function createChapter(projectId: ID, title: string) {
  const existing = await listChapters(projectId)
  const t = now()
  const row: Chapter = {
    id: newId(),
    projectId,
    title: title.trim() || 'Untitled chapter',
    order: existing.length,
    content: JSON.stringify({ type: 'doc', content: [{ type: 'paragraph' }] }),
    createdAt: t,
    updatedAt: t,
  }
  await db.chapters.add(row)
  return row
}

export async function updateChapter(
  id: ID,
  changes: Partial<Omit<Chapter, 'id' | 'projectId' | 'createdAt'>>,
) {
  const t = now()
  const unset: (keyof Chapter)[] = []
  const patch: Partial<Chapter> = { updatedAt: t }
  for (const key of Object.keys(changes) as (keyof typeof changes)[]) {
    const v = changes[key]
    if (v === undefined) unset.push(key as keyof Chapter)
    else (patch as Record<string, unknown>)[key as string] = v
  }
  await db.chapters.update(id, patch)
  if (unset.length) {
    await db.chapters.where('id').equals(id).modify((row) => {
      for (const k of unset) delete (row as unknown as Record<string, unknown>)[k]
    })
  }
}

export function addIgnoredMarks(id: ID, keys: string[]) {
  const t = now()
  return db.chapters.where('id').equals(id).modify((row) => {
    row.ignoredMarks = [...new Set([...(row.ignoredMarks ?? []), ...keys])]
    row.updatedAt = t
  })
}

export function deleteChapter(id: ID) {
  const t = now()
  return db.chapters.update(id, { deletedAt: t, updatedAt: t })
}

export function listChapters(projectId: ID) {
  return db.chapters
    .where('projectId').equals(projectId)
    .filter((c) => !c.deletedAt)
    .sortBy('order')
}

/** Reorder live chapters to match `orderedIds`. Missing ids keep relative tail order. */
export async function reorderChapters(projectId: ID, orderedIds: ID[]) {
  return db.transaction('rw', db.chapters, async () => {
    const live = await listChapters(projectId)
    const byId = new Map(live.map((c) => [c.id, c]))
    const seen = new Set<ID>()
    const next: Chapter[] = []
    for (const id of orderedIds) {
      const c = byId.get(id)
      if (!c || seen.has(id)) continue
      seen.add(id)
      next.push(c)
    }
    for (const c of live) {
      if (!seen.has(c.id)) next.push(c)
    }
    const t = now()
    await Promise.all(next.map((c, order) => {
      if (c.order === order) return Promise.resolve(0)
      return db.chapters.update(c.id, { order, updatedAt: t })
    }))
    return next.map((c, order) => ({ ...c, order }))
  })
}

export function tipTapToPlain(raw: string) {
  try {
    const doc = JSON.parse(raw) as { content?: unknown }
    const parts: string[] = []
    const walk = (node: unknown) => {
      if (!node || typeof node !== 'object') return
      const n = node as {
        type?: string; text?: string; content?: unknown[]
        attrs?: { id?: string; label?: string; alt?: string }
      }
      if (n.type === 'hardBreak') { parts.push('\n'); return }
      if (n.type === 'horizontalRule') { parts.push('\n❦\n'); return }
      if (n.type === 'image') {
        const alt = typeof n.attrs?.alt === 'string' ? n.attrs.alt.trim() : ''
        if (alt) parts.push(alt)
        return
      }
      if (n.type === 'mention') {
        parts.push(`@${n.attrs?.label ?? n.attrs?.id ?? ''}`)
        return
      }
      if (typeof n.text === 'string') parts.push(n.text)
      if (Array.isArray(n.content)) {
        for (const c of n.content) walk(c)
        if (n.type === 'paragraph' || n.type === 'heading' || n.type === 'blockquote'
          || n.type === 'listItem' || n.type === 'detailsSummary') {
          parts.push('\n')
        }
      }
    }
    walk(doc)
    return parts.join('').replace(/\n{3,}/g, '\n\n').trim()
  } catch {
    return ''
  }
}

export function countWordsFromTipTapJson(raw: string) {
  const joined = tipTapToPlain(raw).replace(/\s+/g, ' ').trim()
  if (!joined) return 0
  return joined.split(' ').filter(Boolean).length
}

export function countChapterWords(ch: { content: string; gdocText?: string }) {
  if (ch.gdocText?.trim()) {
    const joined = ch.gdocText.replace(/\s+/g, ' ').trim()
    if (!joined) return 0
    return joined.split(' ').filter(Boolean).length
  }
  return countWordsFromTipTapJson(ch.content)
}

export function chapterPlainText(ch: { content: string; gdocText?: string }) {
  if (ch.gdocText?.trim()) return ch.gdocText.trim()
  return tipTapToPlain(ch.content)
}

export { extractGoogleDocId, parseGoogleDocUrl } from '../gdocs/url'
