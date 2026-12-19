import { db, newId } from './db'
import type { ChapterComment, ID } from './schema'

const now = () => Date.now()

export async function listChapterComments(chapterId: ID) {
  const rows = await db.comments.where('chapterId').equals(chapterId).toArray()
  return rows.filter((r) => !r.deletedAt).sort((a, b) => a.createdAt - b.createdAt)
}

export async function createComment(input: {
  projectId: ID
  chapterId: ID
  text: string
}) {
  const t = now()
  const row: ChapterComment = {
    id: newId(),
    projectId: input.projectId,
    chapterId: input.chapterId,
    text: input.text.trim(),
    resolved: false,
    createdAt: t,
    updatedAt: t,
  }
  await db.comments.add(row)
  return row
}

export async function updateComment(
  id: ID,
  changes: Partial<Pick<ChapterComment, 'text' | 'resolved'>>,
) {
  await db.comments.update(id, { ...changes, updatedAt: now() })
}

export function deleteComment(id: ID) {
  const t = now()
  return db.comments.update(id, { deletedAt: t, updatedAt: t })
}
