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

// Fresh device B pulls A's library (projects before chapters)
{
  store.clear()
  await dbA.chapters.clear()
  await dbA.projects.clear()
  await dbA.characters.clear()
  await dbA.dirty.clear()
  await dbA.sync_state.clear()

  await seedChapter(dbA, 'c-new', 'Restored', '{"ok":true}', 50)
  await dbA.characters.put({
    id: 'ch1',
    projectId: 'p1',
    name: 'Ada',
    aliases: [],
    bio: '',
    fields: {},
    createdAt: 1,
    updatedAt: 1,
  })
  await dbA.dirty.put({ id: 'characters:ch1', table: 'characters', rowId: 'ch1' })
  await dbA.dirty.put({ id: 'projects:p1', table: 'projects', rowId: 'p1' })
  await syncViaFiles({ provider: remote, database: dbA })

  const dbFresh = createFabulaDb('fabula-sync-fresh-b')
  assert.equal(await dbFresh.chapters.count(), 0)
  assert.equal(await dbFresh.projects.count(), 0)
  await syncViaFiles({ provider: remote, database: dbFresh })
  const proj = await dbFresh.projects.get('p1')
  const chap = await dbFresh.chapters.get('c-new')
  const cast = await dbFresh.characters.get('ch1')
  assert.ok(proj, 'project missing on fresh B')
  assert.equal(chap?.title, 'Restored')
  assert.equal(cast?.name, 'Ada')
  await dbFresh.delete()
}

// Failed manifest read: B pushes nothing
{
  const beforeKeys = [...store.keys()].sort()
  const beforeBodies = new Map([...store.entries()].map(([k, v]) => [k, v.body]))
  const dbFail = createFabulaDb('fabula-sync-fail-read')
  const throwing = {
    ...remote,
    async listManifest() {
      throw new Error('Drive list failed (500)')
    },
    async putFile() {
      throw new Error('put should not run')
    },
  }
  let threw = false
  try {
    await syncViaFiles({ provider: throwing, database: dbFail })
  } catch (e) {
    threw = true
    assert.match(String(e), /Drive list failed/)
  }
  assert.equal(threw, true)
  assert.deepEqual([...store.keys()].sort(), beforeKeys)
  for (const [k, body] of beforeBodies) {
    assert.equal(store.get(k)?.body, body)
  }
  await dbFail.delete()
}

// Empty local never pushes over a non-empty remote
{
  const remoteBodies = new Map([...store.entries()].map(([k, v]) => [k, v.body]))
  const blind = {
    ...remote,
    async listManifest() { return null },
  }
  const dbBlind = createFabulaDb('fabula-sync-blind-empty')
  await syncViaFiles({ provider: blind, database: dbBlind })
  assert.equal(await dbBlind.projects.count(), 0)
  for (const [k, body] of remoteBodies) {
    assert.equal(store.get(k)?.body, body, `remote changed for ${k}`)
  }
  await dbBlind.delete()

  const emptyPuts: string[] = []
  const store2 = new Map<string, { body: string; etag: string }>()
  store2.set('manifest.json', {
    body: JSON.stringify({
      schemaVersion: 1,
      records: {
        'chapters:keep': {
          id: 'keep', table: 'chapters', updatedAt: 1, hash: 'h', key: 'chapters/keep.json',
        },
        'projects:pkeep': {
          id: 'pkeep', table: 'projects', updatedAt: 1, hash: 'h', key: 'groups/projects.json',
        },
      },
    }),
    etag: '1',
  })
  const remote2 = createMemoryProvider({ store: store2 })
  const dbStayEmpty = createFabulaDb('fabula-sync-stay-empty')
  const remoteMissingFiles = {
    ...remote2,
    async getFile() { return null },
    async putFile(key: string, data: string | Uint8Array) {
      emptyPuts.push(key)
      return remote2.putFile(key, data)
    },
  }
  let missingThrew = false
  try {
    await syncViaFiles({ provider: remoteMissingFiles, database: dbStayEmpty })
  } catch {
    missingThrew = true
  }
  assert.equal(missingThrew, true, 'missing remote files must throw')
  assert.equal(emptyPuts.length, 0)

  const emptyStore = new Map<string, { body: string; etag: string }>()
  const emptyRemote = createMemoryProvider({ store: emptyStore })
  const dbVacant = createFabulaDb('fabula-sync-vacant')
  await syncViaFiles({ provider: emptyRemote, database: dbVacant })
  assert.equal(emptyStore.size, 0, 'empty local must not push over empty remote')

  await dbStayEmpty.delete()
  await dbVacant.delete()
}

// Count provider operations separately from transport retries.
{
  const source = createFabulaDb('count-source')
  const fresh = createFabulaDb('count-fresh')
  const base = createMemoryProvider()
  const calls: string[] = []
  let active = 0
  let peak = 0
  async function track<T>(key: string, fn: () => Promise<T>) {
    calls.push(key)
    peak = Math.max(peak, ++active)
    try {
      await new Promise(resolve => setTimeout(resolve, 2))
      return await fn()
    } finally { active-- }
  }
  const provider = {
    ...base,
    listManifest: () => track('list', () => base.listManifest()),
    getFile: (key: string) => track('get ' + key, () => base.getFile(key)),
    putFile: (key: string, data: string | Uint8Array) => track('put ' + key, () => base.putFile(key, data)),
  }
  async function run(database: typeof source) {
    calls.length = peak = 0
    await syncViaFiles({ provider, database })
    console.log('requests', calls.length, 'peak', peak)
  }
  for (let i = 0; i < 30; i++) await seedChapter(source, String(i), 'Chapter', 'old', 1)
  await run(source)
  assert.equal(peak, 4)
  await run(source)
  assert.deepEqual(calls, ['list'])
  await seedChapter(source, '1', 'Chapter', 'edited', 2)
  await run(source)
  assert.deepEqual(calls, ['list', 'put chapters/1.json', 'put manifest.json'])
  await run(fresh)
  assert.equal(calls.length, 32)
  assert.equal(peak, 4)
  assert.equal(calls[1], 'get groups/projects.json')
  for (let i = 0; i < 6; i++) {
    await seedChapter(source, String(i), 'Chapter', 'laptop', 3)
    await seedChapter(fresh, String(i), 'Chapter', 'phone', 4)
  }
  await run(source)
  await run(fresh)
  await run(source)
  for (const db of [source, fresh]) {
    const rows = await db.chapters.toArray()
    assert.equal(rows.filter(row => row.content === 'laptop').length, 6)
    assert.equal(rows.filter(row => row.content === 'phone').length, 6)
    assert.equal(rows.length, 36)
  }
  await source.projects.update('p1', { title: 'Updated', updatedAt: 5 })
  await source.dirty.put({ id: 'projects:p1', table: 'projects', rowId: 'p1' })
  await run(source)
  assert.deepEqual(calls, ['list', 'put groups/projects.json', 'put manifest.json'])
  await run(fresh)
  assert.deepEqual(calls, ['list', 'get groups/projects.json'])
  assert.equal((await fresh.projects.get('p1'))?.title, 'Updated')
  await source.delete()
  await fresh.delete()
}

console.log('sync-provider-check: ok')
