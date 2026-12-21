import 'fake-indexeddb/auto'
import { createFabulaDb } from '../src/db/db'
import { syncViaFiles } from '../src/sync/fileSync'
import assert from 'node:assert/strict'
import {
  createGoogleDriveProvider, driveFlatName, driveSyncToken, inspectGoogleDriveSync, setDriveTestHooks,
} from '../src/sync/gdriveProvider'
import { emptyManifest, recordFileKey, MANIFEST_KEY } from '../src/sync/manifest'

type Store = Map<string, string>

function makeStorage(map: Store): Storage {
  return {
    get length() { return map.size },
    clear() { map.clear() },
    getItem(key: string) { return map.has(key) ? map.get(key)! : null },
    key(i: number) { return [...map.keys()][i] ?? null },
    removeItem(key: string) { map.delete(key) },
    setItem(key: string, value: string) { map.set(key, String(value)) },
  }
}

const localMap: Store = new Map()
const sessionMap: Store = new Map()
;(globalThis as { localStorage: Storage }).localStorage = makeStorage(localMap)
;(globalThis as { sessionStorage: Storage }).sessionStorage = makeStorage(sessionMap)
;(globalThis as { window?: unknown }).window = globalThis
localMap.set('fabula.googleClientId', 'test-client.apps.googleusercontent.com')

type DriveRow = {
  parents?: string[]
  id: string
  name: string
  body: string
  modifiedTime: string
  md5Checksum: string
}

const files = new Map<string, DriveRow>()
let idSeq = 1
let interactiveCalls = 0
let silentCalls = 0

function md5(body: string) {
  return `m${body.length}`
}

function fakeFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = String(input)
  const method = (init?.method ?? 'GET').toUpperCase()
  const u = new URL(url)

  if (u.pathname === '/drive/v3/files' && method === 'GET') {
    const list = [...files.values()].map((f) => ({
      id: f.id, name: f.name, parents: f.parents, md5Checksum: f.md5Checksum, modifiedTime: f.modifiedTime,
    }))
    return Promise.resolve(new Response(JSON.stringify({ files: list }), { status: 200 }))
  }

  const media = u.pathname.match(/^\/drive\/v3\/files\/([^/]+)$/)
  if (media && method === 'GET') {
    const row = files.get(media[1])
    if (!row) return Promise.resolve(new Response('missing', { status: 404 }))
    if (u.searchParams.get('alt') === 'media') {
      return Promise.resolve(new Response(row.body, { status: 200 }))
    }
    return Promise.resolve(new Response(JSON.stringify({
      id: row.id, md5Checksum: row.md5Checksum,
    }), { status: 200 }))
  }

  if (media && method === 'DELETE') {
    if (!files.has(media[1])) return Promise.resolve(new Response('', { status: 404 }))
    files.delete(media[1])
    return Promise.resolve(new Response('', { status: 204 }))
  }

  if (u.pathname === '/upload/drive/v3/files' && method === 'POST') {
    const raw = String(init?.body ?? '')
    const nameMatch = raw.match(/"name":"([^"]+)"/)
    const name = nameMatch?.[1] ?? 'unknown'
    const parts = raw.split('\r\n\r\n')
    const body = parts[2]?.replace(/\r\n--[\s\S]*$/, '') ?? ''
    const id = `f${idSeq++}`
    files.set(id, {
      id, name, body, modifiedTime: new Date().toISOString(), md5Checksum: md5(body),
    })
    return Promise.resolve(new Response(JSON.stringify({
      id, md5Checksum: md5(body),
    }), { status: 200 }))
  }

  const patch = u.pathname.match(/^\/upload\/drive\/v3\/files\/([^/]+)$/)
  if (patch && method === 'PATCH') {
    const row = files.get(patch[1])
    if (!row) return Promise.resolve(new Response('missing', { status: 404 }))
    row.body = String(init?.body ?? '')
    row.md5Checksum = md5(row.body)
    row.modifiedTime = new Date().toISOString()
    return Promise.resolve(new Response(JSON.stringify({
      id: row.id, md5Checksum: row.md5Checksum,
    }), { status: 200 }))
  }

  return Promise.resolve(new Response(`unhandled ${method} ${u.pathname}`, { status: 500 }))
}

setDriveTestHooks({
  fetch: fakeFetch as typeof fetch,
  token: async () => 'tok',
  timeoutMs: 5_000,
})

assert.equal(driveFlatName('manifest.json'), 'fabula-sync__manifest.json')
assert.equal(driveFlatName('chapters/abc.json'), 'fabula-sync__chapters__abc.json')
assert.equal(driveFlatName('groups/cast.json'), 'fabula-sync__groups__cast.json')

const provider = createGoogleDriveProvider()

await provider.putFile('chapters/c1.json', JSON.stringify({ id: 'c1', title: 'One' }))
await provider.putFile(MANIFEST_KEY, JSON.stringify({ schemaVersion: 1, records: {} }))
const names = [...files.values()].map((f) => f.name).sort()
assert.deepEqual(names, ['fabula-sync__chapters__c1.json', 'fabula-sync__manifest.json'])
assert.ok(!names.some((n) => n.includes('/')))

const got = await provider.getFile('chapters/c1.json')
assert.equal(JSON.parse(got!.body).title, 'One')

// stale cache 404 falls back to lookup
localStorage.setItem('fabula.gdrive.chapters/c1.json', JSON.stringify({ id: 'gone' }))
const afterStale = await provider.getFile('chapters/c1.json')
assert.equal(JSON.parse(afterStale!.body).title, 'One')

// duplicates: newest wins, older removed
files.set('dup-old', {
  id: 'dup-old',
  name: 'fabula-sync__chapters__c1.json',
  body: JSON.stringify({ id: 'c1', title: 'Old' }),
  modifiedTime: '2020-01-01T00:00:00.000Z',
  md5Checksum: 'old',
})
files.set('dup-new', {
  id: 'dup-new',
  name: 'fabula-sync__chapters__c1.json',
  body: JSON.stringify({ id: 'c1', title: 'Newest' }),
  modifiedTime: '2099-01-01T00:00:00.000Z',
  md5Checksum: 'new',
})
localStorage.removeItem('fabula.gdrive.chapters/c1.json')
await provider.listManifest()
const namesAfter = [...files.values()].filter((f) => f.name === 'fabula-sync__chapters__c1.json')
assert.equal(namesAfter.length, 1, `duplicates left: ${namesAfter.map((f) => f.id)}`)
assert.equal(JSON.parse(namesAfter[0].body).title, 'Newest')

// A newer folder may still have an older copy of an individual record.
{
  files.clear()
  const db = createFabulaDb('drive-legacy')
  const drive = createGoogleDriveProvider()
  const sync = () => syncViaFiles({ provider: drive, database: db })
  assert.match((await sync()).detail!, /Nothing on Drive.*Sync now/)
  function seed(root: string, version: number) {
    const manifest = emptyManifest()
    function add(id: string, name: string, parent: string, data: unknown = {}) {
      const body = JSON.stringify(data)
      files.set(id, { id, name, parents: [parent], body, modifiedTime: new Date(version).toISOString(), md5Checksum: md5(body) })
    }
    add(root, 'fabula-sync', 'appDataFolder')
    add(root + 'g', 'groups', root)
    add(root + 'c', 'chapters', root)
    const projects = [{ id: 'shared', updatedAt: version, title: root }, { id: root, updatedAt: 1, title: root }]
    add(root + 'projects', 'projects.json', root + 'g', { projects })
    for (const table of ['projects', 'chapters'] as const) {
      const rows = table === 'projects' ? projects : [
        { id: 'shared', updatedAt: 10 - version, title: root, projectId: 'shared' },
        { id: root, updatedAt: 1, title: root, projectId: root },
      ]
      for (const row of rows) {
        const key = recordFileKey(table, row.id)
        manifest.records[table + ':' + row.id] = {
          id: row.id, table, key, updatedAt: row.updatedAt, hash: md5(JSON.stringify(row)),
        }
        if (table === 'chapters') add(root + 'c' + row.id, row.id + '.json', root + 'c', row)
      }
    }
    add(root + 'm', MANIFEST_KEY, root, manifest)
  }
  seed('older', 1)
  seed('newer', 2)
  // One chapter was stored under a third, manifest-less folder.
  files.set('split', { ...files.get('older')!, id: 'split' })
  files.set('splitc', { ...files.get('olderc')!, id: 'splitc', parents: ['split'] })
  files.get('oldercolder')!.parents = ['splitc']
  const original = structuredClone(files)
  const report = await inspectGoogleDriveSync()
  assert.match(report.text, /fabula-sync\/groups\/projects.json/)
  assert.equal(report.recordsByTable.chapters, 3)
  assert.match((await sync()).detail!, /Found 3 chapters on Drive.*restored/)
  assert.equal(await db.projects.count(), 3)
  assert.equal(await db.chapters.count(), 3)
  assert.equal((await db.projects.get('shared'))?.title, 'newer')
  assert.equal((await db.chapters.get('shared'))?.title, 'older')
  assert.deepEqual(files, original)

  await db.chapters.update('older', { title: 'Edited', updatedAt: 11 })
  await db.dirty.put({ id: 'chapters:older', table: 'chapters', rowId: 'older' })
  await sync()
  for (const [id, row] of original) assert.deepEqual(files.get(id), row)
  for (const [id, row] of files) if (!original.has(id)) assert.ok(row.name.startsWith('fabula-sync__'))
  // A broken old manifest must be ignored once the flat copy is published.
  files.get('newerm')!.body = 'broken'
  const fresh = createFabulaDb('drive-flat')
  await syncViaFiles({ provider: createGoogleDriveProvider(), database: fresh })
  assert.equal(await fresh.chapters.count(), 3)
  assert.equal((await fresh.chapters.get('older'))?.title, 'Edited')
  assert.equal(await fresh.projects.count(), 3)
  await fresh.delete()
  await db.delete()
}

// 403 permanent is not retried as a hang
{
  let hits = 0
  setDriveTestHooks({
    fetch: (async () => {
      hits += 1
      return new Response(JSON.stringify({
        error: { errors: [{ reason: 'accessNotConfigured' }], message: 'Drive API has not been used' },
      }), { status: 403 })
    }) as typeof fetch,
    token: async () => 'tok',
    timeoutMs: 5_000,
  })
  const p2 = createGoogleDriveProvider()
  let msg = ''
  try {
    await p2.listManifest()
  } catch (e) {
    msg = e instanceof Error ? e.message : String(e)
  }
  assert.equal(msg, 'Drive API not enabled')
  assert.ok(hits <= 2, `permanent 403 retried too much: ${hits}`)
}

// background token: silent failure rejects, no interactive
{
  ;(globalThis as { google?: unknown }).google = {
    accounts: {
      oauth2: {
        initTokenClient(cfg: {
          callback: (resp: { error?: string }) => void
        }) {
          return {
            requestAccessToken(override?: { prompt?: string }) {
              if (!override?.prompt) silentCalls += 1
              else interactiveCalls += 1
              cfg.callback({ error: 'interaction_required' })
            },
          }
        },
      },
    },
  }
  setDriveTestHooks({})
  let rejected = false
  try {
    await driveSyncToken()
  } catch (e) {
    rejected = true
    assert.match(String(e), /sign-in required/i)
  }
  assert.equal(rejected, true)
  assert.ok(silentCalls >= 1, 'silent auth was not attempted')
  assert.equal(interactiveCalls, 0, 'background token opened interactive auth')
}

console.log('drive-layout-check: ok')
process.exit(0)
