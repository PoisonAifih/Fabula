import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import Dexie from 'dexie'
import { inflateRawSync } from 'node:zlib'
import { createFabulaDb } from '../src/db/db'
import { tipTapToHtml } from '../src/manuscript/html'
import { buildPublishedSrcdoc } from '../src/manuscript/published'
import { buildHtmlExport } from '../src/export/htmlExport'
import { buildTxtExport } from '../src/export/txtExport'
import { buildDocxBlob } from '../src/export/docxExport'
import { chapterToPlainTxt } from '../src/gdocs/txt'
import { stripCommentJson, collectCommentIds } from '../src/manuscript/commentMark'
import { SYNC_TABLES } from '../src/sync/tables'
import { TABLE_GROUP } from '../src/sync/manifest'
import { exportAll, importBackup } from '../src/lib/backup'
import { db } from '../src/db/db'
import type { Chapter, Project } from '../src/db/schema'

const commented = JSON.stringify({
  type: 'doc',
  content: [{
    type: 'paragraph',
    content: [
      { type: 'text', text: 'Keep this ' },
      {
        type: 'text',
        text: 'secret',
        marks: [{ type: 'comment', attrs: { commentId: 'cmt1', resolved: false } }],
      },
      { type: 'text', text: ' line.' },
    ],
  }],
})

const project: Project = {
  id: 'p1', createdAt: 1, updatedAt: 1, title: 'Story', cover: 'oxblood',
  anchorLabel: 'Now', presentTime: 0,
}
const chapter: Chapter = {
  id: 'ch1', projectId: 'p1', createdAt: 1, updatedAt: 1,
  title: 'One', order: 0, content: commented,
}

{
  const html = tipTapToHtml(commented)
  assert.ok(html.includes('secret'))
  assert.equal(html.includes('data-comment-id'), false)
  assert.equal(html.includes('comment'), false)
  const published = buildPublishedSrcdoc({ title: 'One', chapterHtml: html, theme: 'light' })
  assert.equal(published.srcdoc.includes('data-comment-id'), false)
  const exported = buildHtmlExport({ project, chapters: [chapter] })
  assert.equal(exported.html.includes('data-comment-id'), false)
  const txt = buildTxtExport({ project, chapters: [chapter], titlePage: false })
  assert.ok(txt.text.includes('secret'))
  assert.equal(txt.text.includes('cmt1'), false)
  assert.equal(chapterToPlainTxt(chapter).includes('cmt1'), false)
  const stripped = stripCommentJson(commented)
  assert.equal(stripped.includes('comment'), false)
  assert.deepEqual([...collectCommentIds(commented)], ['cmt1'])
}

{
  const blob = await buildDocxBlob({ project, chapters: [chapter], titlePage: false })
  const view = new DataView(blob.bytes.buffer, blob.bytes.byteOffset, blob.bytes.byteLength)
  let i = 0
  let xml = ''
  while (i + 4 <= blob.bytes.length && view.getUint32(i, true) === 0x04034b50) {
    const method = view.getUint16(i + 8, true)
    const comp = view.getUint32(i + 18, true)
    const nameLen = view.getUint16(i + 26, true)
    const extraLen = view.getUint16(i + 28, true)
    const nameStart = i + 30
    const name = new TextDecoder().decode(blob.bytes.subarray(nameStart, nameStart + nameLen))
    const dataStart = nameStart + nameLen + extraLen
    const compressed = blob.bytes.subarray(dataStart, dataStart + comp)
    const data = method === 0 ? compressed : new Uint8Array(inflateRawSync(compressed))
    if (name === 'word/document.xml') xml = new TextDecoder().decode(data)
    i = dataStart + comp
  }
  assert.ok(xml.includes('secret'))
  assert.equal(xml.includes('cmt1'), false)
  assert.equal(xml.includes('commentId'), false)
}

{
  assert.ok(SYNC_TABLES.includes('comments'))
  assert.equal(TABLE_GROUP.comments, 'notes')
}

{
  const name = 'fabula-upgrade-comments'
  const old = new Dexie(name)
  old.version(3).stores({
    projects: 'id, updatedAt',
    timelines: 'id, projectId, updatedAt',
    events: 'id, projectId, updatedAt, timelineId, storyTime',
    characters: 'id, projectId, updatedAt, name',
    relations: 'id, projectId, updatedAt, fromId, toId',
    trees: 'id, projectId, updatedAt',
    timetables: 'id, projectId, updatedAt',
    entities: 'id, projectId, updatedAt, kind',
    boards: 'id, projectId, updatedAt',
    references: 'id, projectId, updatedAt',
    chapters: 'id, projectId, updatedAt, order',
    alerts: 'id, projectId, updatedAt, status',
    sync_state: 'key',
    dirty: 'id, table',
  })
  await old.open()
  await old.table('projects').put(project)
  await old.table('chapters').put(chapter)
  old.close()
  const next = createFabulaDb(name)
  await next.open()
  assert.equal(next.verno, 4)
  const kept = await next.chapters.get('ch1')
  assert.equal(kept?.title, 'One')
  assert.equal(await next.comments.count(), 0)
  next.close()
}

{
  await db.projects.put(project)
  await db.chapters.put(chapter)
  await db.comments.put({
    id: 'cmt1', projectId: 'p1', chapterId: 'ch1', text: 'Note this',
    resolved: false, createdAt: 1, updatedAt: 1,
  })
  const backup = await exportAll()
  assert.equal(backup.tables.comments?.length, 1)
  await db.comments.clear()
  await importBackup(JSON.stringify(backup), 'merge')
  const restored = await db.comments.get('cmt1')
  assert.equal(restored?.text, 'Note this')
}

console.log('comments-check: ok')
