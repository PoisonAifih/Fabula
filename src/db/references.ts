import { db, newId } from './db'
import { removeRefFromAllBoards } from './boards'
import type { ID, Reference } from './schema'

const now = () => Date.now()

/** Only http(s). Rejects javascript:/data:/etc. */
export function parseSafeHttpUrl(raw: string): URL | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  let u: URL
  try {
    u = new URL(trimmed)
  } catch {
    try {
      u = new URL(`https://${trimmed}`)
    } catch {
      return null
    }
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
  return u
}

export function defaultTitleFromUrl(url: URL) {
  const path = url.pathname === '/' ? '' : url.pathname
  return `${url.hostname}${path}`.replace(/\/$/, '') || url.hostname
}

export function faviconUrl(url: URL) {
  return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(url.hostname)}&sz=32`
}

export async function createReference(
  projectId: ID,
  input: {
    url?: string; title?: string; note?: string; tags?: string[]; linkedIds?: ID[]; chapterId?: ID
  },
) {
  const link = input.url?.trim() ?? ''
  const parsed = parseSafeHttpUrl(link)
  if (link && !parsed) throw new Error('Only http(s) URLs are allowed')
  const title = input.title?.trim() || (parsed ? defaultTitleFromUrl(parsed) : '')
  if (!title && !input.note?.trim()) throw new Error('Add a header, body or link')
  const t = now()
  const row: Reference = {
    id: newId(),
    projectId,
    url: parsed?.toString() ?? '',
    title,
    note: input.note ?? '',
    tags: input.tags ?? [],
    linkedIds: input.linkedIds ?? [],
    createdAt: t,
    updatedAt: t,
  }
  if (input.chapterId) row.chapterId = input.chapterId
  await db.references.add(row)
  return row
}

export function updateReference(
  id: ID,
  changes: Partial<Omit<Reference, 'id' | 'projectId' | 'createdAt'>>,
) {
  const patch: Partial<Reference> = { ...changes, updatedAt: now() }
  if (changes.url != null) {
    const link = changes.url.trim()
    const parsed = parseSafeHttpUrl(link)
    if (link && !parsed) throw new Error('Only http(s) URLs are allowed')
    patch.url = parsed?.toString() ?? ''
  }
  return db.references.update(id, patch)
}

export async function deleteReference(id: ID) {
  const existing = await db.references.get(id)
  if (!existing || existing.deletedAt) return 0
  const t = now()
  await removeRefFromAllBoards(existing.projectId, id)
  return db.references.update(id, { deletedAt: t, updatedAt: t })
}

export function listReferences(projectId: ID) {
  return db.references
    .where('projectId').equals(projectId)
    .filter((r) => !r.deletedAt)
    .sortBy('title')
}
