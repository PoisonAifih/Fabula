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

async function putGroupFile(
  provider: SyncProvider,
  database: FabulaDB,
  group: TableGroup,
  tables: SyncTable[],
) {
  const payload: Record<string, Row[]> = {}
  for (const table of tables) {
    const rows = await tableOf(database, table).toArray() as Row[]
    payload[table] = rows
  }
  await provider.putFile(groupFileKey(group), JSON.stringify(payload))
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
  const remoteChanged = !last || remote.updatedAt > last.updatedAt

  if (local && localChanged && remoteChanged && local.updatedAt !== remote.updatedAt) {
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
    await tableOf(database, table).put(newer as never)
    return
  }

  if (!local || remote.updatedAt > (local.updatedAt ?? 0)) {
    await tableOf(database, table).put(remote as never)
  }
}

const GROUP_PULL_ORDER: TableGroup[] = [
  'projects', 'timeline', 'cast', 'world', 'boards', 'refs', 'notes', 'alerts',
]

async function localLibraryEmpty(database: FabulaDB) {
  const chapters = await database.chapters.count()
  const projects = await database.projects.count()
  return chapters === 0 && projects === 0
}

async function doneCounts(database: FabulaDB) {
  const chapters = (await database.chapters.toArray()).filter((c) => !c.deletedAt).length
  const characters = (await database.characters.toArray()).filter((c) => !c.deletedAt).length
  const projects = (await database.projects.toArray()).filter((p) => !p.deletedAt).length
  return { chapters, characters, projects }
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
  const remoteChapters = Object.values(remoteMan.records).filter((e) => e.table === 'chapters').length

  if (remoteCount > 0) {
    opts.onProgress?.(
      drive
        ? `Found ${remoteChapters} chapters on Drive, restoring…`
        : `Found ${remoteChapters} chapters, restoring…`,
    )
  }

  opts.onApplying?.(true)
  try {
    // groups first so project rows exist before chapters
    const groupsNeeded = new Set<TableGroup>()
    for (const entry of Object.values(remoteMan.records)) {
      if (entry.table === 'chapters') continue
      groupsNeeded.add(TABLE_GROUP[entry.table])
    }
    for (const group of GROUP_PULL_ORDER) {
      if (!groupsNeeded.has(group)) continue
      const payload = await readGroupFile(provider, groupFileKey(group))
      if (!payload) throw new Error(`Remote file missing: ${groupFileKey(group)}`)
      for (const [tableName, rows] of Object.entries(payload)) {
        if (!SYNC_TABLES.includes(tableName as SyncTable)) continue
        const table = tableName as SyncTable
        for (const remote of rows) {
          const local = await tableOf(database, table).get(remote.id) as Row | undefined
          await applyRemoteRow(database, table, remote, ack, local)
        }
      }
    }

    const chapterEntries = Object.values(remoteMan.records).filter((e) => e.table === 'chapters')
    let restored = 0
    for (const entry of chapterEntries) {
      const file = await provider.getFile(entry.key)
      if (!file) {
        throw new Error(`Remote file missing: ${entry.key}`)
      }
      const remote = JSON.parse(file.body) as Row
      const local = await tableOf(database, 'chapters').get(entry.id) as Row | undefined
      await applyRemoteRow(database, 'chapters', remote, ack, local)
      restored += 1
      opts.onProgress?.(
        drive
          ? `Found ${chapterEntries.length} chapters on Drive, restoring ${restored}/${chapterEntries.length}`
          : `Restoring ${restored}/${chapterEntries.length}`,
      )
    }
  } finally {
    await new Promise<void>((r) => setTimeout(r, 0))
    opts.onApplying?.(false)
  }

  const emptyLocal = await localLibraryEmpty(database)
  if (emptyLocal) {
    await database.dirty.clear()
    if (remoteAbsent) {
      return { detail: drive ? "Nothing found on Drive for this account yet" : undefined }
    }
    return { detail: undefined }
  }

  const dirty = await database.dirty.toArray()
  const pushAll = dirty.length > 0 || remoteCount === 0

  if (pushAll) {
    const chapters = await tableOf(database, 'chapters').toArray() as Row[]
    const liveIds = new Set(chapters.map((c) => c.id))
    for (const row of chapters) {
      await provider.putFile(chapterFileKey(row.id), JSON.stringify(row))
    }
    for (const entry of Object.values(remoteMan.records)) {
      if (entry.table === 'chapters' && !liveIds.has(entry.id)) {
        await provider.deleteFile(chapterFileKey(entry.id)).catch(() => { /* */ })
      }
    }

    const byGroup: Record<TableGroup, SyncTable[]> = {
      projects: ['projects'],
      chapters: [],
      timeline: ['timelines', 'events'],
      cast: ['characters', 'relations', 'trees'],
      world: ['entities', 'timetables'],
      boards: ['boards'],
      refs: ['references'],
      notes: ['comments'],
      alerts: ['alerts'],
    }
    for (const [group, tables] of Object.entries(byGroup) as [TableGroup, SyncTable[]][]) {
      if (group === 'chapters') continue
      await putGroupFile(provider, database, group, tables)
    }
  }

  const localMan = await buildLocalManifest(database)
  await provider.putFile(MANIFEST_KEY, JSON.stringify(localMan))

  const nextAck: AckMap = {}
  for (const [k, e] of Object.entries(localMan.records)) {
    nextAck[k] = { updatedAt: e.updatedAt, hash: e.hash }
  }
  await saveAck(database, nextAck)
  await database.dirty.clear()

  const counts = await doneCounts(database)
  if (remoteAbsent && counts.chapters === 0 && counts.projects > 0) {
    return { detail: drive ? "Nothing found on Drive for this account yet" : undefined }
  }
  return {
    detail: `Done: ${counts.chapters} chapters, ${counts.characters} characters…`,
  }
}

export type { ManifestEntry, SyncManifest }
