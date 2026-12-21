import type { FabulaDB } from '../db/db'
import {
  chapterFileKey, emptyManifest, groupFileKey, hashPayload, MANIFEST_KEY,
  parseManifestStrict, TABLE_GROUP, type ManifestEntry, type SyncManifest,
  type TableGroup,
} from './manifest'
import type { SyncProvider } from './provider'
import { SYNC_TABLES, type SyncTable } from './tables'

type Row = {
  id: string
  projectId?: string
  updatedAt: number
  deletedAt?: number
  title?: string
  name?: string
  [k: string]: unknown
}

type AckMap = Record<string, { updatedAt: number; hash: string }>

const ACK_KEY = 'fileSyncAck'

function tableOf(database: FabulaDB, name: SyncTable) {
  return database.table(name)
}

async function loadAck(database: FabulaDB): Promise<AckMap> {
  const raw = await database.sync_state.get(ACK_KEY)
  try {
    if (raw?.payload) return JSON.parse(raw.payload) as AckMap
  } catch { /* */ }
  return {}
}

async function saveAck(database: FabulaDB, ack: AckMap) {
  await database.sync_state.put({
    key: ACK_KEY,
    rev: Date.now(),
    payload: JSON.stringify(ack),
  })
}

function deviceLabel() {
  try {
    return localStorage.getItem('fabula.deviceName')?.trim() || 'other device'
  } catch {
    return 'other device'
  }
}

function conflictTitle(base: string, when: number) {
  const t = new Date(when)
  const hh = String(t.getHours()).padStart(2, '0')
  const mm = String(t.getMinutes()).padStart(2, '0')
  return `Conflict: ${base} (${deviceLabel()}, ${hh}:${mm})`
}

export const remoteWrites = new WeakSet<object>()

async function pool<T>(items: T[], work: (item: T) => Promise<void>) {
  let cursor = 0
  let failed = false
  async function worker() {
    while (!failed && cursor < items.length) {
      try { await work(items[cursor++]) }
      catch (error) { failed = true; throw error }
    }
  }
  const results = await Promise.allSettled(Array.from({ length: Math.min(4, items.length) }, worker))
  for (const result of results) if (result.status === 'rejected') throw result.reason
}

async function readGroupFile(provider: SyncProvider, key: string) {
  const file = await provider.getFile(key)
  if (!file) return null
  try {
    return JSON.parse(file.body) as Record<string, Row[]>
  } catch {
    throw new Error(`Remote file unreadable: ${key}`)
  }
}

export async function buildLocalManifest(database: FabulaDB): Promise<SyncManifest> {
  const man = emptyManifest()
  for (const table of SYNC_TABLES) {
    const rows = await tableOf(database, table).toArray() as Row[]
    for (const row of rows) {
      const hash = await hashPayload(row)
      man.records[`${table}:${row.id}`] = {
        id: row.id,
        table,
        updatedAt: row.updatedAt ?? 0,
        deleted: !!row.deletedAt,
        hash,
        key: table === 'chapters' ? chapterFileKey(row.id) : groupFileKey(TABLE_GROUP[table]),
      }
    }
  }
  return man
}

async function applyRemoteRow(
  database: FabulaDB,
  table: SyncTable,
  remote: Row,
  ack: AckMap,
  local: Row | undefined,
): Promise<void> {
  const recKey = `${table}:${remote.id}`
  const last = ack[recKey]
  const localChanged = local && last && local.updatedAt > last.updatedAt
  // Only entries that differ from the acknowledged manifest reach this merge.
  const different = local && JSON.stringify(local) !== JSON.stringify(remote)

  if (local && localChanged && different) {
    const older = local.updatedAt <= remote.updatedAt ? local : remote
    const newer = local.updatedAt > remote.updatedAt ? local : remote
    if (table === 'chapters') {
      const copy = {
        ...older,
        id: crypto.randomUUID(),
        title: conflictTitle(
          String(older.title || 'Untitled'),
          older.updatedAt,
        ),
        updatedAt: Date.now(),
        createdAt: Date.now(),
      }
      await tableOf(database, 'chapters').put(copy as never)
      await database.dirty.put({ id: table + ':' + copy.id, table, rowId: copy.id })
      await tableOf(database, table).put(newer as never)
      return
    }
    const copy = {
      ...older,
      id: crypto.randomUUID(),
      name: older.name
        ? conflictTitle(String(older.name), older.updatedAt)
        : older.name,
      title: older.title
        ? conflictTitle(String(older.title), older.updatedAt)
        : older.title,
      updatedAt: Date.now(),
      createdAt: Date.now(),
    }
    await tableOf(database, table).put(copy as never)
    await database.dirty.put({ id: table + ':' + copy.id, table, rowId: copy.id })
    await tableOf(database, table).put(newer as never)
    return
  }

  if (!local || (different && remote.updatedAt >= (local.updatedAt ?? 0))) {
    await tableOf(database, table).put(remote as never)
  }
}

async function localLibraryEmpty(database: FabulaDB) {
  const chapters = await database.chapters.count()
  const projects = await database.projects.count()
  return chapters === 0 && projects === 0
}

/** Pull remote files then push local dirty; last-write-wins with conflict copies. */
export async function syncViaFiles(opts: {
  provider: SyncProvider
  database: FabulaDB
  onApplying?: (v: boolean) => void
  onProgress?: (detail: string) => void
}): Promise<{ detail?: string }> {
  const { provider, database } = opts
  const drive = provider.id === 'gdrive'
  const ack = await loadAck(database)
  opts.onProgress?.(drive ? 'Reading Drive…' : 'Reading remote…')

  const rawMan = await provider.listManifest()
  const remoteAbsent = rawMan == null
  const remoteMan = remoteAbsent ? emptyManifest() : parseManifestStrict(rawMan)
  const remoteCount = Object.keys(remoteMan.records).length

  const empty = await localLibraryEmpty(database)
  const found = Object.values(remoteMan.records).filter(e => e.table === 'chapters' && !e.deleted).length
  const noStories = 'Nothing on Drive for this account yet. If your story is on another device, open Fabula there and press Sync now.'
  let restoredChapters = 0
  const entries = Object.entries(remoteMan.records)
    .filter(([key, row]) => empty || ack[key]?.hash !== row.hash || ack[key]?.updatedAt !== row.updatedAt)
    .map(([, row]) => row)
  const changed = new Set(entries.map(row => row.table + ':' + row.id))

  async function merge(table: SyncTable, remote: Row) {
    if (!changed.has(table + ':' + remote.id)) return
    const target = tableOf(database, table)
    await database.transaction('rw', target, database.dirty, async tx => {
      remoteWrites.add(tx)
      const local = await target.get(remote.id) as Row | undefined
      await applyRemoteRow(database, table, remote, ack, local)
      if (table === 'chapters' && !remote.deletedAt && (!local || remote.updatedAt > local.updatedAt)) restoredChapters++
      if (local && local.updatedAt > remote.updatedAt) {
        await database.dirty.put({ id: table + ':' + local.id, table, rowId: local.id })
      }
    })
  }

  const keys = new Set(entries.map(e => e.key))
  let restored = 0
  async function pull(key: string) {
    if (key.startsWith('chapters/')) {
      const file = await provider.getFile(key)
      if (!file) throw new Error('Remote file missing: ' + key)
      await merge('chapters', JSON.parse(file.body))
    } else {
      const payload = await readGroupFile(provider, key)
      if (!payload) throw new Error('Remote file missing: ' + key)
      for (const table of SYNC_TABLES) {
        for (const row of payload[table] ?? []) await merge(table, row)
      }
    }
    opts.onProgress?.('Restoring ' + ++restored + '/' + keys.size)
  }
  if (keys.size) {
    opts.onApplying?.(true)
    try {
      const projects = groupFileKey('projects')
      if (keys.has(projects)) await pull(projects)
      await pool([...keys].filter(key => key !== projects), pull)
    } finally { opts.onApplying?.(false) }
  }

  if (await localLibraryEmpty(database)) {
    return { detail: drive ? noStories : undefined }
  }

  const dirty = await database.dirty.toArray()
  // A flat manifest must never point at files that exist only in an older folder.
  const full = !remoteCount || (!empty && !Object.keys(ack).length)
    || (dirty.length > 0 && provider.needsFullUpload?.())
  const chapters = new Set<string>()
  const groups = new Set<TableGroup>()
  for (const row of dirty) {
    if (row.table === 'chapters') chapters.add(row.rowId)
    else if (SYNC_TABLES.includes(row.table as SyncTable)) groups.add(TABLE_GROUP[row.table as SyncTable])
  }
  if (full) {
    for (const id of await database.chapters.toCollection().primaryKeys()) chapters.add(String(id))
    for (const table of SYNC_TABLES) if (table !== 'chapters') groups.add(TABLE_GROUP[table])
  }

  // Hash exactly the snapshot sent, leaving unrelated manifest entries intact.
  const files = [...chapters].map(chapterFileKey).concat([...groups].map(groupFileKey))
  if (files.length) {
    for (const [name, entry] of Object.entries(remoteMan.records)) {
      if (entry.table !== 'chapters' && groups.has(TABLE_GROUP[entry.table])) delete remoteMan.records[name]
    }
    let sent = 0
    const progress = () => {
      const left = files.length - sent
      opts.onProgress?.('Uploading ' + left + (left === 1 ? ' change...' : ' changes...'))
    }
    progress()
    await pool(files, async key => {
      async function record(table: SyncTable, row: Row) {
        remoteMan.records[table + ':' + row.id] = {
          table, id: row.id, key, hash: await hashPayload(row),
          updatedAt: row.updatedAt ?? 0, deleted: !!row.deletedAt,
        }
      }
      if (key.startsWith('chapters/')) {
        const id = key.slice('chapters/'.length, -5)
        const row = await tableOf(database, 'chapters').get(id) as Row | undefined
        if (!row) {
          delete remoteMan.records['chapters:' + id]
          await provider.deleteFile(key)
        } else {
          await record('chapters', row)
          await provider.putFile(key, JSON.stringify(row))
        }
      } else {
        const payload: Record<string, Row[]> = {}
        for (const table of SYNC_TABLES) {
          if (groupFileKey(TABLE_GROUP[table]) !== key) continue
          payload[table] = await tableOf(database, table).toArray() as Row[]
          for (const row of payload[table]) await record(table, row)
        }
        await provider.putFile(key, JSON.stringify(payload))
      }
      if (++sent < files.length) progress()
    })
    await provider.putFile(MANIFEST_KEY, JSON.stringify(remoteMan))
  }

  if (files.length || entries.length) {
    const next: AckMap = {}
    for (const [k, e] of Object.entries(remoteMan.records)) next[k] = { updatedAt: e.updatedAt, hash: e.hash }
    await database.transaction('rw', database.sync_state, database.dirty, async () => {
      await saveAck(database, next)
      for (const row of dirty) {
        const current = await database.dirty.get(row.id)
        if (current && current.revision === row.revision) await database.dirty.delete(row.id)
      }
    })
  }
  if (drive) {
    if (!remoteCount) return { detail: noStories }
    const count = found + (found === 1 ? ' chapter' : ' chapters')
    const outcome = found > 0 && restoredChapters === found ? 'restored'
      : restoredChapters ? 'restored ' + restoredChapters : 'up to date'
    return { detail: 'Found ' + count + ' on Drive — ' + outcome }
  }
  return { detail: 'Up to date' }
}

export type { ManifestEntry, SyncManifest }
