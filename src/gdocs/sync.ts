import { listChapters, updateChapter } from '../db/chapters'
import { updateProject } from '../db/db'
import type { Chapter, Project } from '../db/schema'
import { fetchGoogleDocument, gdocsUserMessage } from './api'
import { syncChapterText } from './import'
import { parseGoogleDocUrl } from './url'

export { gdocsUserMessage }

export function chapterDocId(ch: Chapter): string | null {
  if (ch.googleDocId) return ch.googleDocId
  if (ch.googleDocUrl) return parseGoogleDocUrl(ch.googleDocUrl)?.docId ?? null
  return null
}

export function formatSyncedAgo(at: number | undefined, now = Date.now()): string | null {
  if (!at) return null
  const sec = Math.max(0, Math.floor((now - at) / 1000))
  if (sec < 60) return 'Synced just now'
  const min = Math.floor(sec / 60)
  if (min < 60) return `Synced ${min} min ago`
  const hr = Math.floor(min / 60)
  if (hr < 48) return `Synced ${hr}h ago`
  const days = Math.floor(hr / 24)
  return `Synced ${days}d ago`
}

export async function refreshChapterFromGdoc(chapter: Chapter) {
  const docId = chapterDocId(chapter)
  if (!docId) throw new Error('Chapter is not linked to a Google Doc.')
  const tabId = chapter.googleDocTabId
  const fetched = await fetchGoogleDocument(docId)
  if (tabId) {
    const tab = fetched.tabs.find((t) => t.tabId === tabId)
    if (!tab) {
      await updateChapter(chapter.id, { googleDocTabMissing: true })
      throw new Error('Tab missing in Google Doc.')
    }
    await syncChapterText({ chapterId: chapter.id, text: tab.text })
    return tab.text
  }
  const text = fetched.tabs[0]?.text ?? ''
  await syncChapterText({ chapterId: chapter.id, text })
  return text
}

export async function refreshProjectFromGdoc(project: Project) {
  const docId = project.googleDoc?.id
  if (!docId) throw new Error('No Google Doc linked to this manuscript.')
  const fetched = await fetchGoogleDocument(docId, project.googleDoc?.tabs)
  const chapters = await listChapters(project.id)
  const byTab = new Map(fetched.tabs.map((t) => [t.tabId, t]))
  for (const ch of chapters) {
    if (ch.googleDocId && ch.googleDocId !== docId) continue
    if (!ch.googleDocTabId) continue
    const tab = byTab.get(ch.googleDocTabId)
    if (!tab) {
      await updateChapter(ch.id, { googleDocTabMissing: true })
      continue
    }
    await syncChapterText({ chapterId: ch.id, text: tab.text })
  }
  await updateProject(project.id, {
    googleDoc: {
      id: docId,
      tabs: project.googleDoc?.tabs ?? fetched.tabs.map((t) => ({
        tabId: t.tabId,
        title: t.title,
        role: t.defaultRole,
      })),
      syncedAt: Date.now(),
    },
  })
}