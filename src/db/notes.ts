import { db } from './db'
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

export async function saveNote(input: {
  id: ID
  projectId: ID
  chapterId?: ID
  text: string
}) {
  const t = now()
  const existing = await db.notes.get(input.id)
  const row: StoryNote = existing
    ? {
        ...existing,
        projectId: input.projectId,
        chapterId: input.chapterId,
        text: input.text,
        updatedAt: t,
      }
    : {
        id: input.id,
        projectId: input.projectId,
        chapterId: input.chapterId,
        text: input.text,
        createdAt: t,
        updatedAt: t,
      }
  if (!input.chapterId) delete row.chapterId
  delete row.deletedAt
  await db.notes.put(row)
  return row
}
