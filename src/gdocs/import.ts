import { createChapter, listChapters, updateChapter } from '../db/chapters'
import { updateProject } from '../db/db'
import { createEntity, listEntities, updateEntity } from '../db/entities'
import type { Chapter, ID, Project } from '../db/schema'
import { googleDocEditUrl } from './url'
import type { GDocTabRole } from './tabs'

export type TabChoice = {
  tabId: string
  title: string
  role: GDocTabRole
  text?: string
}

export async function applyTabImport(opts: {
  project: Project
  docId: string
  choices: TabChoice[]
}) {
  const { project, docId, choices } = opts
  const chapters = await listChapters(project.id)
  const byTab = new Map(
    chapters.filter((c) => c.googleDocTabId).map((c) => [c.googleDocTabId!, c]),
  )
  const byTitle = new Map(chapters.map((c) => [c.title.trim().toLowerCase(), c]))
  const allFetched = new Set(choices.map((c) => c.tabId))

  const chapterChoices = choices.filter((c) => c.role === 'chapter')

  let order = 0
  for (const choice of chapterChoices) {
    const url = googleDocEditUrl(docId, choice.tabId)
    const existing = byTab.get(choice.tabId)
      ?? byTitle.get(choice.title.trim().toLowerCase())
    const patch: Partial<Omit<Chapter, 'id' | 'projectId' | 'createdAt'>> = {
      title: choice.title,
      order,
      googleDocId: docId,
      googleDocTabId: choice.tabId,
      googleDocUrl: url,
      googleDocTabMissing: false,
    }
    if (choice.text != null) {
      patch.gdocText = choice.text
      patch.gdocSyncedAt = Date.now()
    }
    if (existing) {
      await updateChapter(existing.id, patch)
    } else {
      const row = await createChapter(project.id, choice.title)
      await updateChapter(row.id, patch)
    }
    order++
  }

  for (const ch of await listChapters(project.id)) {
    if (ch.googleDocId !== docId || !ch.googleDocTabId) continue
    if (!allFetched.has(ch.googleDocTabId)) {
      await updateChapter(ch.id, { googleDocTabMissing: true })
    }
  }

  const notes = choices.filter((c) => c.role === 'notes')
  const entities = await listEntities(project.id)
  for (const n of notes) {
    const title = n.title
    const body = n.text ?? ''
    const existing = entities.find(
      (e) => e.kind === 'note' && e.name === title && !e.deletedAt,
    )
    if (existing) await updateEntity(existing.id, { body })
    else await createEntity(project.id, 'note', title, body)
  }

  await updateProject(project.id, {
    googleDoc: {
      id: docId,
      tabs: choices.map((c) => ({ tabId: c.tabId, title: c.title, role: c.role })),
      syncedAt: Date.now(),
    },
  })
}

export async function syncChapterText(opts: { chapterId: ID; text: string }) {
  await updateChapter(opts.chapterId, {
    gdocText: opts.text,
    gdocSyncedAt: Date.now(),
    googleDocTabMissing: false,
  })
}
