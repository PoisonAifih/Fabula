import { db } from './db'
import { fromReference, fromStoryNote, joinNotes, type NoteItem } from './noteView'
import { parseSafeHttpUrl } from './references'
import type { ID, StoryNote } from './schema'

const now = () => Date.now()

export function chapterNoteId(chapterId: ID) {
  return chapterId
}

export function projectNoteId(projectId: ID) {
  return `project:${projectId}`
}

export async function getNote(id: ID) {
  const row = await db.notes.get(id)
  if (!row || row.deletedAt) return undefined
  return row
}

/** Side panel save. Writes the text only, so fields set on the Notes page stay. */
export async function saveNote(input: {
  id: ID
  projectId: ID
  chapterId?: ID
  text: string
}) {
  await db.transaction('rw', db.notes, async () => {
    const t = now()
    const existing = await db.notes.get(input.id)
    if (existing && !existing.deletedAt) {
      await db.notes.update(input.id, { text: input.text, updatedAt: t })
      return
    }
    // New, or deleted earlier: a fresh note that carries nothing over.
    const row: StoryNote = {
      id: input.id,
      projectId: input.projectId,
      text: input.text,
      createdAt: t,
      updatedAt: t,
    }
    if (input.chapterId) row.chapterId = input.chapterId
    await db.notes.put(row)
  })
}

/** Notes page save: only the fields passed in are written. */
export async function updateNote(
  id: ID,
  changes: Partial<Pick<StoryNote, 'text' | 'title' | 'url' | 'tags' | 'linkedIds'>>,
) {
  const patch: Partial<StoryNote> = { ...changes, updatedAt: now() }
  // Dexie removes a property that is updated to undefined.
  if (changes.title !== undefined) patch.title = changes.title || undefined
  if (changes.url !== undefined) {
    const raw = changes.url.trim()
    const parsed = parseSafeHttpUrl(raw)
    if (raw && !parsed) throw new Error('Only http(s) URLs are allowed')
    patch.url = parsed?.toString()
  }
  await db.transaction('rw', db.notes, async () => {
    if (await getNote(id)) await db.notes.update(id, patch)
  })
}

export async function deleteNote(id: ID) {
  const t = now()
  await db.transaction('rw', db.notes, async () => {
    if (await getNote(id)) await db.notes.update(id, { deletedAt: t, updatedAt: t })
  })
}

export async function listNotes(projectId: ID) {
  const [references, notes] = await Promise.all([
    db.references.where('projectId').equals(projectId).toArray(),
    db.notes.where('projectId').equals(projectId).toArray(),
  ])
  return joinNotes(references, notes)
}

export async function listNotesForLinked(projectId: ID, linkedId: ID) {
  return (await listNotes(projectId)).filter((n) => n.linkedIds.includes(linkedId))
}

/** One note by id, including an emptied side panel note that is still open. */
export async function getNoteItem(projectId: ID, id: ID): Promise<NoteItem | null> {
  const reference = await db.references.get(id)
  const row = reference ?? await db.notes.get(id)
  if (!row || row.deletedAt || row.projectId !== projectId) return null
  return reference ? fromReference(reference) : fromStoryNote(row as StoryNote)
}
