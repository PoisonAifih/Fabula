import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { createFabulaDb, db, projectCounts } from '../src/db/db'
import {
  deleteNote, getNoteItem, listNotes, listNotesForLinked, saveNote, updateNote,
} from '../src/db/notes'
import { belongsLabel, filterNotes, noteLabel } from '../src/db/noteView'
import { createReference, deleteReference, updateReference } from '../src/db/references'
import { deleteChapter, listChapters } from '../src/db/chapters'
import { exportProject, importBackup } from '../src/lib/backup'
import { buildHtmlExport } from '../src/export/htmlExport'
import { buildTxtExport } from '../src/export/txtExport'
import { syncViaFiles } from '../src/sync/fileSync'
import { createMemoryProvider } from '../src/sync/memoryProvider'
import type { Chapter, Project, Reference, StoryNote } from '../src/db/schema'

const project: Project = {
  id: 'p1', createdAt: 1, updatedAt: 1, title: 'Story', cover: 'oxblood',
  anchorLabel: 'Now', presentTime: 0,
}
const chapter = (id: string, title: string, order: number): Chapter => ({
  id, projectId: 'p1', createdAt: 1, updatedAt: 1, title, order,
  content: JSON.stringify({ type: 'doc', content: [{ type: 'paragraph' }] }),
})
await db.projects.put(project)
await db.chapters.bulkPut([chapter('ch1', 'One', 0), chapter('ch2', 'Two', 1)])

// Rows exactly as the earlier version wrote them.
const oldReference: Reference = {
  id: 'old-ref', projectId: 'p1', url: 'https://example.com/a', title: 'Old clipping',
  note: 'kept', tags: ['sea'], linkedIds: ['char1'], createdAt: 1, updatedAt: 1,
}
const oldPanel: StoryNote = {
  id: 'ch1', projectId: 'p1', chapterId: 'ch1', text: 'PRIVATE panel line\nsecond',
  createdAt: 1, updatedAt: 1,
}
await db.references.put(oldReference)
await db.notes.put(oldPanel)
await db.notes.put({ id: 'project:p1', projectId: 'p1', text: '   ', createdAt: 1, updatedAt: 1 })

// Joining: both kinds, empty side panel notes left out, old rows untouched.
{
  const list = await listNotes('p1')
  assert.deepEqual(list.map((n) => n.id).sort(), ['ch1', 'old-ref'])
  const panel = list.find((n) => n.id === 'ch1')!
  assert.equal(panel.source, 'panel')
  assert.equal(noteLabel(panel), 'PRIVATE panel line')
  assert.equal(belongsLabel(list.find((n) => n.id === 'old-ref')!.chapterId, []), 'Whole story')
  assert.deepEqual(await db.references.get('old-ref'), oldReference)
  assert.deepEqual(await db.notes.get('ch1'), oldPanel)
  assert.equal((await projectCounts('p1')).notes, 2)
  // Still reachable while open, even when emptied.
  assert.equal((await getNoteItem('p1', 'project:p1'))?.source, 'panel')
  assert.equal(await getNoteItem('other', 'old-ref'), null)
}

// Notes without a link, and clearing a link.
const plain = await createReference('p1', { title: 'Header only', chapterId: 'ch2' })
assert.equal(plain.url, '')
assert.equal(plain.chapterId, 'ch2')
const bodyOnly = await createReference('p1', { note: 'Just a body' })
assert.equal(bodyOnly.title, '')
assert.equal(noteLabel((await getNoteItem('p1', bodyOnly.id))!), 'Just a body')
const linkOnly = await createReference('p1', { url: 'example.org/path' })
assert.equal(linkOnly.url, 'https://example.org/path')
assert.equal(linkOnly.title, 'example.org/path')
await assert.rejects(createReference('p1', { url: 'javascript:alert(1)', title: 'x' }))
await assert.rejects(createReference('p1', {}))
await updateReference(linkOnly.id, { url: '' })
assert.equal((await db.references.get(linkOnly.id))?.url, '')
assert.throws(() => updateReference(linkOnly.id, { url: 'data:text/html,x' }))

// Side panel and page each write only their own fields.
await updateNote('ch1', { title: 'Ferry', url: 'example.com/ferry', tags: ['boat'], linkedIds: ['char1'] })
await saveNote({ id: 'ch1', projectId: 'p1', chapterId: 'ch1', text: 'PRIVATE typed in panel' })
{
  const row = (await db.notes.get('ch1'))!
  assert.equal(row.title, 'Ferry')
  assert.equal(row.url, 'https://example.com/ferry')
  assert.deepEqual(row.tags, ['boat'])
  assert.deepEqual(row.linkedIds, ['char1'])
  assert.equal(row.createdAt, 1)
}
await updateNote('ch1', { tags: ['boat', 'bell'] })
assert.equal((await db.notes.get('ch1'))?.text, 'PRIVATE typed in panel')
await assert.rejects(updateNote('ch1', { url: 'javascript:1' }))
await updateNote('ch1', { url: '' })
assert.equal('url' in (await db.notes.get('ch1'))!, false)
assert.deepEqual((await listNotesForLinked('p1', 'char1')).map((n) => n.id).sort(), ['ch1', 'old-ref'])

// Filters.
{
  const list = await listNotes('p1')
  assert.deepEqual(filterNotes(list, { scope: 'ch2' }).map((n) => n.id), [plain.id])
  assert.equal(filterNotes(list, { scope: 'story' }).some((n) => n.chapterId), false)
  assert.deepEqual(filterNotes(list, { q: 'ferry' }).map((n) => n.id), ['ch1'])
  assert.deepEqual(filterNotes(list, { q: 'example.com/a' }).map((n) => n.id), ['old-ref'])
  assert.deepEqual(filterNotes(list, { tag: 'bell', linked: 'char1' }).map((n) => n.id), ['ch1'])
}

// Deleting a side panel note; typing afterwards starts a fresh one.
await saveNote({ id: 'project:p1', projectId: 'p1', text: 'story note' })
await updateNote('project:p1', { title: 'Old header', tags: ['old'] })
await deleteNote('project:p1')
assert.ok((await db.notes.get('project:p1'))?.deletedAt)
assert.equal((await listNotes('p1')).some((n) => n.id === 'project:p1'), false)
await updateNote('project:p1', { title: 'ignored' })
assert.ok((await db.notes.get('project:p1'))?.deletedAt)
await saveNote({ id: 'project:p1', projectId: 'p1', text: 'PRIVATE fresh' })
{
  const row = (await db.notes.get('project:p1'))!
  assert.equal(row.deletedAt, undefined)
  assert.equal(row.title, undefined)
  assert.equal(row.tags, undefined)
  assert.equal(row.text, 'PRIVATE fresh')
}
await deleteReference(bodyOnly.id)
assert.equal(await getNoteItem('p1', bodyOnly.id), null)

// A deleted chapter never hides or removes its notes.
await deleteChapter('ch2')
{
  const live = await listChapters('p1')
  const item = (await listNotes('p1')).find((n) => n.id === plain.id)!
  assert.equal(belongsLabel(item.chapterId, live), 'Deleted chapter')
  await updateReference(plain.id, { chapterId: undefined })
  assert.equal('chapterId' in (await db.references.get(plain.id))!, false)
  await updateReference(plain.id, { chapterId: 'ch1' })
}

// Notes stay out of story files.
{
  await createReference('p1', { title: 'PRIVATE header', note: 'PRIVATE body', chapterId: 'ch1' })
  const chapters = await listChapters('p1')
  assert.equal(buildTxtExport({ project, chapters, titlePage: false }).text.includes('PRIVATE'), false)
  assert.equal(buildHtmlExport({ project, chapters }).html.includes('PRIVATE'), false)
}

const sortById = <T extends { id: string }>(rows: T[]) => [...rows].sort((a, b) => a.id.localeCompare(b.id))

// Backup: merge keeps every field, copy remaps the ids.
{
  const backup = await exportProject('p1')
  const references = sortById(await db.references.filter((r) => !r.deletedAt).toArray())
  const notes = sortById(await db.notes.toArray())
  await db.references.clear()
  await db.notes.clear()
  await importBackup(JSON.stringify(backup), 'merge')
  assert.deepEqual(sortById(await db.references.toArray()), references)
  assert.deepEqual(sortById(await db.notes.toArray()), notes)

  const copied = await importBackup(JSON.stringify(backup), 'copy')
  const map = copied.idMap!
  const copyProject = map.get('p1')!
  const copyRef = (await db.references.get(map.get(plain.id)!))!
  assert.equal(copyRef.chapterId, map.get('ch1'))
  const copyNote = (await db.notes.get(map.get('ch1')!))!
  assert.equal(copyNote.title, 'Ferry')
  assert.equal(copyNote.projectId, copyProject)
  assert.deepEqual(copyNote.linkedIds, [map.get('char1')])
  assert.notEqual(copyNote.linkedIds![0], 'char1')
  assert.deepEqual(copyNote.tags, ['boat', 'bell'])
}

// A backup from the earlier version still imports.
{
  const older = {
    fabula: 1,
    exportedAt: 1,
    project: { ...project, id: 'p9' },
    tables: {
      references: [{ ...oldReference, id: 'r9', projectId: 'p9' }],
      notes: [{ ...oldPanel, id: 'c9', chapterId: 'c9', projectId: 'p9' }],
    },
  }
  await importBackup(JSON.stringify(older), 'merge')
  assert.deepEqual((await listNotes('p9')).map((n) => n.id).sort(), ['c9', 'r9'])
  const bad = { ...older, tables: { notes: [{ ...oldPanel, projectId: 'p9', tags: 'x' }] } }
  await assert.rejects(importBackup(JSON.stringify(bad), 'merge'))
}

// Sync round trip carries the new fields.
{
  const store = new Map<string, { body: string; etag: string }>()
  const remote = createMemoryProvider({ store })
  const a = createFabulaDb('notes-page-sync-a')
  const b = createFabulaDb('notes-page-sync-b')
  await a.projects.put(project)
  await a.references.put({ ...oldReference, url: '', chapterId: 'ch1' })
  await a.notes.put({
    ...oldPanel, title: 'T', url: 'https://example.com/', tags: ['t'], linkedIds: ['char1'],
  })
  await syncViaFiles({ provider: remote, database: a })
  await syncViaFiles({ provider: remote, database: b })
  assert.deepEqual(await b.references.get('old-ref'), await a.references.get('old-ref'))
  assert.deepEqual(await b.notes.get('ch1'), await a.notes.get('ch1'))
  a.close()
  b.close()
}

console.log('notes-page-check: ok')
