import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import Dexie from 'dexie'
import { createFabulaDb, db } from '../src/db/db'
import { chapterNoteId, getNote, projectNoteId, saveNote } from '../src/db/notes'
import { SYNC_TABLES } from '../src/sync/tables'
import { TABLE_GROUP, recordFileKey } from '../src/sync/manifest'
import { syncViaFiles } from '../src/sync/fileSync'
import { createMemoryProvider } from '../src/sync/memoryProvider'
import { exportAll, importBackup, exportProject } from '../src/lib/backup'
import { buildTxtExport } from '../src/export/txtExport'
import { buildHtmlExport } from '../src/export/htmlExport'
import type { Chapter, Project } from '../src/db/schema'
import { readFileSync } from 'node:fs'

const project: Project = {
  id: 'p1', createdAt: 1, updatedAt: 1, title: 'Story', cover: 'oxblood',
  anchorLabel: 'Now', presentTime: 0,
}
const chapter: Chapter = {
  id: 'ch1', projectId: 'p1', createdAt: 1, updatedAt: 1,
  title: 'One', order: 0,
  content: JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Chapter text' }] }] }),
}

assert.equal(chapterNoteId('ch1'), 'ch1')
assert.equal(projectNoteId('p1'), 'project:p1')

{
  assert.ok((SYNC_TABLES as readonly string[]).includes('notes'))
  assert.ok((SYNC_TABLES as readonly string[]).includes('comments'))
  assert.equal(TABLE_GROUP.notes, 'notes')
  assert.equal(TABLE_GROUP.comments, 'notes')
  assert.equal(recordFileKey('notes', 'ch1'), 'groups/notes.json')
  const server = readFileSync(new URL('../server/src/sync.ts', import.meta.url), 'utf8')
  assert.match(server, /'notes'/)
}

{
  const name = 'fabula-upgrade-notes'
  const old = new Dexie(name)
  const scoped = 'id, projectId, updatedAt'
  old.version(4).stores({
    projects: 'id, updatedAt',
    timelines: scoped,
    events: `${scoped}, timelineId, storyTime`,
    characters: `${scoped}, name`,
    relations: `${scoped}, fromId, toId`,
    trees: scoped,
    timetables: scoped,
    entities: `${scoped}, kind`,
    boards: scoped,
    references: scoped,
    chapters: `${scoped}, order`,
    comments: `${scoped}, chapterId`,
    alerts: `${scoped}, status`,
    sync_state: 'key',
    dirty: 'id, table',
  })
  await old.open()
  await old.table('projects').put(project)
  await old.table('chapters').put(chapter)
  await old.table('comments').put({
    id: 'cmt1', projectId: 'p1', chapterId: 'ch1', text: 'Kept comment',
    resolved: false, createdAt: 1, updatedAt: 1,
  })
  old.close()
  const next = createFabulaDb(name)
  await next.open()
  assert.equal(next.verno, 5)
  assert.equal((await next.chapters.get('ch1'))?.title, 'One')
  assert.equal((await next.comments.get('cmt1'))?.text, 'Kept comment')
  assert.equal(await next.notes.count(), 0)
  await next.notes.put({
    id: 'ch1', projectId: 'p1', chapterId: 'ch1', text: 'After upgrade', createdAt: 2, updatedAt: 2,
  })
  assert.equal((await next.notes.get('ch1'))?.text, 'After upgrade')
  next.close()
}

await db.projects.put(project)
await db.chapters.put(chapter)
await saveNote({ id: 'ch1', projectId: 'p1', chapterId: 'ch1', text: 'PRIVATE CHAPTER NOTE' })
await saveNote({ id: 'project:p1', projectId: 'p1', text: 'PRIVATE STORY NOTE' })
await saveNote({ id: 'ch1', projectId: 'p1', chapterId: 'ch1', text: 'PRIVATE CHAPTER NOTE edited' })
assert.equal((await getNote('ch1'))?.text, 'PRIVATE CHAPTER NOTE edited')
assert.equal((await getNote('project:p1'))?.chapterId, undefined)
await db.comments.put({
  id: 'cmt1', projectId: 'p1', chapterId: 'ch1', text: 'Synced comment',
  resolved: false, createdAt: 1, updatedAt: 1,
})

{
  const txt = buildTxtExport({ project, chapters: [chapter], titlePage: false })
  assert.equal(txt.text.includes('PRIVATE'), false)
  const html = buildHtmlExport({ project, chapters: [chapter] })
  assert.equal(html.html.includes('PRIVATE'), false)
}

{
  const store = new Map<string, { body: string; etag: string }>()
  const remote = createMemoryProvider({ store })
  const a = createFabulaDb('fabula-notes-sync-a')
  const b = createFabulaDb('fabula-notes-sync-b')
  await a.projects.put(project)
  await a.chapters.put(chapter)
  await a.notes.put({
    id: 'ch1', projectId: 'p1', chapterId: 'ch1', text: 'chapter sync', createdAt: 1, updatedAt: 5,
  })
  await a.notes.put({
    id: 'project:p1', projectId: 'p1', text: 'story sync', createdAt: 1, updatedAt: 5,
  })
  await a.comments.put({
    id: 'cmt1', projectId: 'p1', chapterId: 'ch1', text: 'Synced comment',
    resolved: false, createdAt: 1, updatedAt: 5,
  })
  await syncViaFiles({ provider: remote, database: a })
  const group = [...store.keys()].find((k) => k.includes('groups/notes.json'))
  assert.ok(group, 'notes group file written')
  await syncViaFiles({ provider: remote, database: b })
  assert.equal((await b.notes.get('ch1'))?.text, 'chapter sync')
  assert.equal((await b.notes.get('project:p1'))?.text, 'story sync')
  assert.equal((await b.comments.get('cmt1'))?.text, 'Synced comment')

  await b.notes.update('ch1', { text: 'chapter sync from b', updatedAt: 50 })
  await b.dirty.put({ id: 'notes:ch1', table: 'notes', rowId: 'ch1' })
  await syncViaFiles({ provider: remote, database: b })
  await syncViaFiles({ provider: remote, database: a })
  assert.equal((await a.notes.get('ch1'))?.text, 'chapter sync from b')
  a.close()
  b.close()
}

{
  const backup = await exportAll()
  assert.equal(backup.tables.notes?.length, 2)
  assert.equal(backup.tables.comments?.length, 1)
  const one = await exportProject('p1')
  assert.equal(one.tables.notes?.length, 2)
  await db.notes.clear()
  await db.comments.clear()
  await importBackup(JSON.stringify(backup), 'merge')
  assert.equal((await db.notes.get('ch1'))?.text, 'PRIVATE CHAPTER NOTE edited')
  assert.equal((await db.notes.get('project:p1'))?.text, 'PRIVATE STORY NOTE')
  assert.equal((await db.comments.get('cmt1'))?.text, 'Synced comment')

  const copied = await importBackup(JSON.stringify(backup), 'copy')
  assert.ok(copied.idMap)
  const newProject = copied.idMap.get('p1')!
  const newChapter = copied.idMap.get('ch1')!
  assert.notEqual(newProject, 'p1')
  assert.equal((await db.notes.get(newChapter))?.text, 'PRIVATE CHAPTER NOTE edited')
  assert.equal((await db.notes.get(newChapter))?.projectId, newProject)
  assert.equal((await db.notes.get(newChapter))?.chapterId, newChapter)
  assert.equal((await db.notes.get(`project:${newProject}`))?.text, 'PRIVATE STORY NOTE')
  assert.equal((await db.notes.get(`project:${newProject}`))?.projectId, newProject)
}

console.log('notes-check: ok')
