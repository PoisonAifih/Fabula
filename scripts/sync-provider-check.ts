import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { createFabulaDb } from '../src/db/db'
import { createSyncEngine, registerSyncProvider } from '../src/sync/engine'
import { syncViaFiles } from '../src/sync/fileSync'
import { createMemoryProvider } from '../src/sync/memoryProvider'
import { hashPayload, parseManifest } from '../src/sync/manifest'

const store = new Map<string, { body: string; etag: string }>()
const remote = createMemoryProvider({ store })
registerSyncProvider(remote)

const dbA = createFabulaDb('fabula-sync-a')
const dbB = createFabulaDb('fabula-sync-b')

async function seedChapter(
  database: ReturnType<typeof createFabulaDb>,
  id: string,
  title: string,
  content: string,
  updatedAt: number,
) {
  await database.projects.put({
    id: 'p1',
    title: 'Story',
    cover: 'oxblood',
    anchorLabel: 'Year 0',
    presentTime: 0,
    createdAt: 1,
    updatedAt: 1,
  })
  await database.chapters.put({
    id,
    projectId: 'p1',
    title,
    order: 0,
    content,
    createdAt: 1,
    updatedAt,
  })
  await database.dirty.put({ id: `chapters:${id}`, table: 'chapters', rowId: id })
}

// Different chapters merge cleanly
{
  await seedChapter(dbA, 'c1', 'Chapter 1', '{"a":1}', 100)
  await seedChapter(dbB, 'c2', 'Chapter 2', '{"b":2}', 100)

  await syncViaFiles({ provider: remote, database: dbA })
  await syncViaFiles({ provider: remote, database: dbB })
  await syncViaFiles({ provider: remote, database: dbA })

  const titlesA = (await dbA.chapters.toArray()).map((c) => c.title).sort()
  assert.deepEqual(titlesA, ['Chapter 1', 'Chapter 2'])
}

// Same chapter edited on both → conflict copy, no lost text
{
  store.clear()
  await dbA.chapters.clear()
  await dbB.chapters.clear()
  await dbA.dirty.clear()
  await dbB.dirty.clear()
  await dbA.sync_state.clear()
  await dbB.sync_state.clear()

  await seedChapter(dbA, 'c3', 'Chapter 3', 'laptop-text', 200)
  await syncViaFiles({ provider: remote, database: dbA })

  // B pulls, then both edit
  await syncViaFiles({ provider: remote, database: dbB })
  await dbA.chapters.update('c3', { content: 'from-laptop', updatedAt: 300, title: 'Chapter 3' })
  await dbA.dirty.put({ id: 'chapters:c3', table: 'chapters', rowId: 'c3' })
  await dbB.chapters.update('c3', { content: 'from-phone', updatedAt: 400, title: 'Chapter 3' })
  await dbB.dirty.put({ id: 'chapters:c3', table: 'chapters', rowId: 'c3' })

  // Clear ack on B so remote laptop change looks concurrent — simulate by setting ack to pre-edit
  await dbB.sync_state.put({
    key: 'fileSyncAck',
    rev: 1,
    payload: JSON.stringify({ 'chapters:c3': { updatedAt: 200, hash: 'x' } }),
  })
  await dbA.sync_state.put({
    key: 'fileSyncAck',
    rev: 1,
    payload: JSON.stringify({ 'chapters:c3': { updatedAt: 200, hash: 'x' } }),
  })

  await syncViaFiles({ provider: remote, database: dbA })
  await syncViaFiles({ provider: remote, database: dbB })

  const rows = await dbB.chapters.toArray()
  const texts = rows.map((c) => c.content)
  assert.ok(texts.includes('from-laptop'), `lost laptop text: ${JSON.stringify(rows)}`)
  assert.ok(texts.includes('from-phone'), `lost phone text: ${JSON.stringify(rows)}`)
  assert.ok(rows.length >= 2, `expected conflict copy, got ${rows.length}`)
  assert.ok(rows.some((c) => c.title.startsWith('Conflict:')), 'missing conflict title')
}

// Tombstone propagates
{
  store.clear()
  await dbA.chapters.clear()
  await dbB.chapters.clear()
  await dbA.dirty.clear()
  await dbB.dirty.clear()
  await dbA.sync_state.clear()
  await dbB.sync_state.clear()

  await seedChapter(dbA, 'c4', 'Gone', 'x', 10)
  await syncViaFiles({ provider: remote, database: dbA })
  await syncViaFiles({ provider: remote, database: dbB })

  await dbA.chapters.update('c4', { deletedAt: 50, updatedAt: 50 })
  await dbA.dirty.put({ id: 'chapters:c4', table: 'chapters', rowId: 'c4' })
  await syncViaFiles({ provider: remote, database: dbA })
  await syncViaFiles({ provider: remote, database: dbB })

  const b = await dbB.chapters.get('c4')
  assert.ok(b?.deletedAt, 'tombstone missing on B')
}

// Dirty queue survives "reload" (Dexie persistence in same DB)
{
  const engDb = createFabulaDb('fabula-sync-queue')
  await engDb.dirty.put({ id: 'chapters:qx', table: 'chapters', rowId: 'qx' })
  const eng = createSyncEngine({
    database: engDb,
    getProvider: () => remote,
  })
  eng.installHooks()
  const before = await engDb.dirty.count()
  assert.equal(before, 1)
  // Simulated reload: new engine, same DB
  const eng2 = createSyncEngine({ database: engDb, getProvider: () => remote })
  void eng2
  assert.equal(await engDb.dirty.count(), 1)
}

// Manifest hash stable
{
  const h1 = await hashPayload({ a: 1, b: 'x' })
  const h2 = await hashPayload({ a: 1, b: 'x' })
  assert.equal(h1, h2)
  const man = parseManifest(null)
  assert.equal(man.schemaVersion, 1)
}

console.log('sync-provider-check: ok')
